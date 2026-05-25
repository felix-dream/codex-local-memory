#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function readPayload() {
  const raw = fs.readFileSync(0, "utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function findStringByKey(obj, keyPattern, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 5) return "";
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findStringByKey(item, keyPattern, depth + 1);
      if (found) return found;
    }
    return "";
  }
  for (const [key, value] of Object.entries(obj)) {
    if (keyPattern.test(key) && typeof value === "string" && value.trim()) return value.trim();
  }
  for (const value of Object.values(obj)) {
    const found = findStringByKey(value, keyPattern, depth + 1);
    if (found) return found;
  }
  return "";
}

function readTranscriptUserMessage(transcriptPath, turnId) {
  if (!transcriptPath || !turnId || !fs.existsSync(transcriptPath)) return "";
  const lines = fs.readFileSync(transcriptPath, "utf8").trim().split("\n").filter(Boolean);
  let inTurn = false;
  let fallback = "";
  for (const line of lines) {
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = item.payload || {};
    if (payload.turn_id === turnId) inTurn = true;
    if (payload.type === "task_started" && payload.turn_id && payload.turn_id !== turnId && inTurn) {
      inTurn = false;
    }
    const isUserResponseItem =
      item.type === "response_item" &&
      payload.type === "message" &&
      payload.role === "user";
    const responseText = isUserResponseItem
      ? (payload.content || []).map((part) => part.text || "").join("\n").trim()
      : "";
    const eventText = item.type === "event_msg" && payload.type === "user_message" ? payload.message || "" : "";
    const text = firstString(responseText, eventText);
    if (text) {
      fallback = text;
      if (inTurn) return text;
    }
  }
  return fallback;
}

function extract(payload) {
  const transcriptUser = readTranscriptUserMessage(payload.transcript_path, payload.turn_id);
  const user = firstString(
    payload.user,
    payload.user_text,
    payload.userText,
    payload.prompt,
    payload.user_prompt,
    payload.userPrompt,
    payload.input?.user,
    payload.input?.prompt,
    transcriptUser,
    findStringByKey(payload, /^(user|prompt|user_?prompt|user_?text)$/i),
  );
  const assistant = firstString(
    payload.assistant,
    payload.assistant_text,
    payload.assistantText,
    payload.response,
    payload.assistant_response,
    payload.last_assistant_message,
    payload.last_agent_message,
    payload.output,
    payload.output?.text,
    findStringByKey(payload, /^(assistant|assistant_?text|assistant_?response|response|output_text)$/i),
  );
  return {
    user,
    assistant,
    thread: firstString(payload.thread, payload.thread_id, payload.session_id, payload.conversation_id, "local"),
    project: firstString(payload.project, payload.project_id, payload.cwd && path.basename(payload.cwd), "new-chat"),
    turn_id: firstString(payload.turn_id),
    transcript_path: firstString(payload.transcript_path),
  };
}

const payload = readPayload();
const extracted = extract(payload);
const dryRun = process.argv.includes("--dry-run");
const distill = process.argv.includes("--distill");
const forceDistill = process.argv.includes("--force-distill");
const json = process.argv.includes("--json") || dryRun;

if (!extracted.user && !extracted.assistant) {
  const result = { skipped: true, reason: "no user/assistant text found", payload_keys: Object.keys(payload) };
  if (json) console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const argv = [
  "tools/memory_post_turn.mjs",
  "--user",
  extracted.user,
  "--assistant",
  extracted.assistant,
  "--thread",
  extracted.thread,
  "--project",
  extracted.project,
  "--tags",
  "hook,post-turn",
  "--json",
];
if (extracted.turn_id) argv.push("--turn-id", extracted.turn_id);
if (forceDistill) argv.push("--distill");
else if (distill) argv.push("--distill-auto");
if (dryRun) argv.push("--dry-run");

const result = cp.spawnSync(process.execPath, argv, {
  cwd: rootDir,
  encoding: "utf8",
  maxBuffer: 10 * 1024 * 1024,
});

if (result.status !== 0) {
  console.error(result.stderr || result.stdout);
  process.exit(result.status || 1);
}

if (json) {
  console.log(JSON.stringify({ extracted, memory_post_turn: JSON.parse(result.stdout) }, null, 2));
}
