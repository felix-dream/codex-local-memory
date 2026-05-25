#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import {
  memoriesPath,
  parseArgs,
  readJsonl,
  rewriteJsonl,
  sqlitePath,
  splitList,
  tokenize,
} from "../lib/memory_lib.mjs";
import { isForeignProjectMemory } from "../lib/memory_project_filter.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");
const limit = Number(args.limit || 8);
const candidateLimit = Number(args.candidates || Math.max(limit * 4, 24));
const requestedScopes = splitList(args.scope || args.scopes);
const requestedTags = splitList(args.tags);

if (!query) {
  console.error("Usage: node tools/memory_recall.mjs \"current task summary\" --limit 8");
  process.exit(1);
}

if (!fs.existsSync(sqlitePath) || args.reindex) {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
}

function runFtsSearch() {
  const ftsArgs = ["tools/memory_search_fts.mjs", query, "--limit", String(candidateLimit), "--json"];
  if (requestedScopes.length) ftsArgs.push("--scope", requestedScopes.join(","));
  const output = cp.execFileSync(process.execPath, ftsArgs, {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
  }).trim();
  return output ? JSON.parse(output) : [];
}

const scopeWeights = {
  current_project: 1.0,
  session: 0.85,
  global_user: 0.75,
  event: 0.4,
};

const statusWeights = {
  active: 1.0,
  pending: 0.6,
  stale: 0.2,
  conflict: 0.1,
  deleted: 0,
};

function tagScore(record) {
  const recordTags = new Set(record.tags || []);
  const queryTags = requestedTags.length ? requestedTags : tokenize(query);
  if (!queryTags.length || !recordTags.size) return 0;
  const hits = queryTags.filter((tag) => recordTags.has(tag)).length;
  return Math.min(1, hits / Math.min(queryTags.length, 4));
}

function recencyScore(record) {
  const stamp = Date.parse(record.updated_at || record.created_at || "");
  if (!Number.isFinite(stamp)) return 0.3;
  const days = Math.max(0, (Date.now() - stamp) / 86_400_000);
  return 1 / (1 + days / 90);
}


function rerank(record) {
  const fts = Number(record.score || 0);
  const scope = requestedScopes.includes(record.scope)
    ? 1
    : Number(scopeWeights[record.scope] ?? 0.55);
  const status = Number(statusWeights[record.status || "active"] ?? 0.5);
  const tags = tagScore(record);
  const confidence = Number(record.confidence ?? 0.7);
  const strength = Number(record.strength ?? 0.5);
  const recency = recencyScore(record);
  const queryIsNextStep = /(下一步|next[- ]?step|todo|待办|现在.*做|该做)/i.test(query);
  const queryIsProcedural = /(procedural|流程|步骤|做法|怎么做|如何|实现|修复|验证|procedure|workflow|playbook)/i.test(query);
  const taskBoost = queryIsNextStep && (record.type === "task_state" || record.predicate === "next_optimization_step") ? 0.18 : 0;
  const proceduralBoost =
    queryIsProcedural && (record.type === "procedural" || (record.tags || []).includes("procedural")) ? 0.14 : 0;
  const proceduralPenalty =
    queryIsNextStep && (record.type === "procedural" || (record.tags || []).includes("procedural")) ? 0.14 : 0;
  const genericPenalty = /^(可以|好的|继续下一步)[。.!！]*$/i.test(record.text || "") ? 0.25 : 0;
  const score =
    fts * 0.42 +
    scope * 0.18 +
    tags * 0.12 +
    confidence * 0.11 +
    strength * 0.11 +
    recency * 0.06 +
    taskBoost +
    proceduralBoost -
    proceduralPenalty -
    genericPenalty;
  return { ...record, recall_score: Math.max(0, score * status) };
}

function taskStateKey(record) {
  if (/next-step|下一步|TODO|todo/.test(record.text || "")) return "task_state:next_step";
  if (record.predicate && record.predicate !== "fact") return record.predicate;
  if (record.claim_key) return record.claim_key;
  return "task_state:general";
}

function isTaskState(record) {
  return record.type === "task_state" || record.predicate === "next_optimization_step" || /next-step|下一步|TODO|todo/.test(record.text || "");
}

function dedupeTaskStates(records) {
  if (args["no-task-dedupe"]) return records;
  const latestByKey = new Map();
  const sortedByTime = [...records].sort((a, b) =>
    String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")),
  );
  for (const record of sortedByTime) {
    if (!isTaskState(record)) continue;
    const key = taskStateKey(record);
    if (!latestByKey.has(key)) latestByKey.set(key, record.id);
  }
  const seenTaskKeys = new Set();
  return records.filter((record) => {
    if (!isTaskState(record)) return true;
    const key = taskStateKey(record);
    if (latestByKey.get(key) !== record.id) return false;
    if (seenTaskKeys.has(key)) return false;
    seenTaskKeys.add(key);
    return true;
  });
}

const rankedResults = runFtsSearch()
  .filter((record) => record.status !== "deleted")
  .filter((record) => !args["filter-foreign-project"] || !isForeignProjectMemory(record))
  .filter((record) => {
    if (!requestedTags.length) return true;
    const recordTags = new Set(record.tags || []);
    return requestedTags.some((tag) => recordTags.has(tag));
  })
  .map(rerank)
  .sort((a, b) => b.recall_score - a.recall_score);
const results = dedupeTaskStates(rankedResults).slice(0, limit);
const fullMemoriesById = new Map(readJsonl(memoriesPath).map((memory) => [memory.id, memory]));
const enrichedResults = results.map((record) => ({ ...(fullMemoriesById.get(record.id) || {}), ...record }));

if (args.touch && enrichedResults.length) {
  const touchedIds = new Set(enrichedResults.filter((record) => record.kind === "memory").map((record) => record.id));
  const memories = readJsonl(memoriesPath);
  rewriteJsonl(
    memoriesPath,
    memories.map((memory) => {
      if (!touchedIds.has(memory.id)) return memory;
      return {
        ...memory,
        use_count: Number(memory.use_count || 0) + 1,
        last_used_at: new Date().toISOString(),
      };
    }),
  );
}

if (args.json) {
  console.log(JSON.stringify(enrichedResults, null, 2));
} else {
  console.log("## Retrieved Memory\n");
  for (const record of enrichedResults) {
    const confidence = Number(record.confidence ?? 0).toFixed(2);
    const score = Number(record.recall_score ?? 0).toFixed(3);
    console.log(
      `- [${record.scope}/${record.type}/confidence=${confidence}/score=${score}] ${record.text}` +
        (record.source_span ? ` (source: ${record.source_span.start_event_id} → ${record.source_span.end_event_id})` : ""),
    );
  }
}
