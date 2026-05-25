#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeId, parseArgs } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const mode = args.mode || args._[0] || "judge";
const query = args.query || args._.slice(1).join(" ");
const outDir = path.resolve(args.out || args["out-dir"] || path.join(os.tmpdir(), "local-memory-manual-judge"));
const rootDir = new URL("..", import.meta.url).pathname;

function usage() {
  console.error(`Usage:
  node tools/memory_llm_manual_judge.mjs judge "current request" [--out-dir /tmp/memory]
  node tools/memory_llm_manual_judge.mjs distill --last 20 [--out-dir /tmp/memory]
  node tools/memory_llm_manual_judge.mjs apply --bundle /tmp/memory/<id>.bundle.json`);
  process.exit(1);
}

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function extractTemplate(promptJson) {
  if (promptJson.judge_input?.schema) return promptJson.judge_input.schema;
  if (promptJson.distill_input?.schema) return promptJson.distill_input.schema;
  return {};
}

function previewText(file, lines = Number(args["preview-lines"] || 24)) {
  if (args["no-preview"]) return "";
  return fs.readFileSync(file, "utf8").split("\n").slice(0, lines).join("\n");
}

function fillInstruction(bundle) {
  return [
    `请读取这个 prompt 文件，并只输出符合要求的 JSON：`,
    bundle.prompt_file,
    "",
    `然后把 JSON 保存到：`,
    bundle.answer_file,
    "",
    `保存后执行：`,
    `node tools/memory_llm_manual_judge.mjs apply --bundle ${bundle.bundle_file}`,
  ].join("\n");
}

function shellCommands(bundle) {
  return {
    show_prompt: `sed -n '1,220p' ${JSON.stringify(bundle.prompt_file)}`,
    edit_answer: `${process.env.EDITOR || "vi"} ${JSON.stringify(bundle.answer_file)}`,
    apply: `node tools/memory_llm_manual_judge.mjs apply --bundle ${JSON.stringify(bundle.bundle_file)}`,
  };
}

function createJudge() {
  if (!query) usage();
  const raw = run("memory_interpret_recall.mjs", [
    query,
    "--llm-prompt",
    "--json",
    ...(args.context ? ["--context", args.context] : []),
    ...(args.limit ? ["--limit", args.limit] : []),
    ...(args["per-target"] ? ["--per-target", args["per-target"]] : []),
  ]);
  return { kind: "judge", request: query, promptJson: JSON.parse(raw) };
}

function createDistill() {
  const argv = ["--llm-prompt", "--json"];
  const replayArgs = [];
  for (const [flag, value] of [
    ["--last", args.last],
    ["--event-ids", args["event-ids"]],
    ["--text", args.text || query],
    ["--speaker", args.speaker],
    ["--project", args.project],
    ["--thread", args.thread],
    ["--limit", args.limit],
  ]) {
    if (value) {
      argv.push(flag, String(value));
      replayArgs.push(flag, String(value));
    }
  }
  const raw = run("memory_distill_span.mjs", argv);
  return {
    kind: "distill",
    request: query || args.text || `last ${args.last || 20} events`,
    replayArgs: replayArgs.length ? replayArgs : ["--last", String(args.last || 20)],
    promptJson: JSON.parse(raw),
  };
}

function createBundle() {
  const created = mode === "judge" ? createJudge() : mode === "distill" ? createDistill() : null;
  if (!created) usage();
  fs.mkdirSync(outDir, { recursive: true });
  const id = makeId(`manual_${created.kind}`);
  const promptFile = path.join(outDir, `${id}.prompt.txt`);
  const templateFile = path.join(outDir, `${id}.answer.template.json`);
  const answerFile = path.join(outDir, `${id}.answer.json`);
  const bundleFile = path.join(outDir, `${id}.bundle.json`);

  fs.writeFileSync(promptFile, created.promptJson.prompt);
  writeJson(templateFile, extractTemplate(created.promptJson));
  if (!fs.existsSync(answerFile)) writeJson(answerFile, extractTemplate(created.promptJson));
  const bundle = {
    id,
    kind: created.kind,
    request: created.request,
    prompt_file: promptFile,
    answer_template_file: templateFile,
    answer_file: answerFile,
    replay_args: created.replayArgs,
    created_at: new Date().toISOString(),
  };
  writeJson(bundleFile, bundle);
  const result = { ...bundle, bundle_file: bundleFile };
  return {
    ...result,
    instruction_for_current_chat: fillInstruction(result),
    shell_commands: shellCommands(result),
    prompt_preview: previewText(promptFile),
  };
}

function applyBundle() {
  const bundleFile = args.bundle || args._[1];
  if (!bundleFile) usage();
  const bundle = JSON.parse(fs.readFileSync(bundleFile, "utf8"));
  if (!fs.existsSync(bundle.answer_file)) {
    throw new Error(`Answer file not found: ${bundle.answer_file}`);
  }
  const answer = JSON.parse(fs.readFileSync(bundle.answer_file, "utf8"));
  if (bundle.kind === "judge") {
    const raw = run("memory_interpret_recall.mjs", [bundle.request, "--llm-json", bundle.answer_file, "--json"]);
    return { applied: true, kind: bundle.kind, bundle, result: JSON.parse(raw), answer };
  }
  if (bundle.kind === "distill") {
    const argv = [...(bundle.replay_args || ["--text", bundle.request || "manual distill"]), "--llm-json", bundle.answer_file, "--json"];
    const raw = run("memory_distill_span.mjs", argv);
    return { applied: true, kind: bundle.kind, bundle, result: JSON.parse(raw), answer };
  }
  throw new Error(`Unknown bundle kind: ${bundle.kind}`);
}

let result;
if (mode === "apply") result = applyBundle();
else result = createBundle();

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else if (mode === "apply") {
  console.log(`applied ${result.kind} bundle`);
  console.log(JSON.stringify(result.result, null, 2));
} else {
  console.log(`# Manual ${result.kind} bundle`);
  console.log(`bundle: ${result.bundle_file}`);
  console.log(`prompt: ${result.prompt_file}`);
  console.log(`answer template: ${result.answer_template_file}`);
  console.log(`answer file: ${result.answer_file}`);
  if (result.prompt_preview) {
    console.log("\nPrompt preview:");
    console.log("```text");
    console.log(result.prompt_preview);
    console.log("```");
  }
  console.log("\nInstruction for current Codex chat:");
  console.log(result.instruction_for_current_chat);
  console.log("\nNext:");
  console.log(`1. Ask the current Codex chat/model to answer the prompt file as JSON only.`);
  console.log(`2. Save that JSON to: ${result.answer_file}`);
  console.log(`3. Apply it with: node tools/memory_llm_manual_judge.mjs apply --bundle ${result.bundle_file}`);
}
