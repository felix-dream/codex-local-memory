#!/usr/bin/env node
import cp from "node:child_process";
import {
  appendJsonl,
  inferMemoryClaim,
  makeId,
  memoriesPath,
  nowIso,
  parseArgs,
  printResult,
  readStdinIfPiped,
  splitList,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const text = args.text || args._.join(" ") || readStdinIfPiped();

if (!text) {
  console.error("Usage: node tools/memory_add.mjs --type preference --scope global_user --text \"...\"");
  process.exit(1);
}

const inferred = inferMemoryClaim(text, { tags: splitList(args.tags) });
const memory = {
  id: makeId("mem"),
  type: args.type || inferred.type || "fact",
  scope: args.scope || inferred.scope || "global_user",
  text: args["raw-text"] ? text : inferred.normalized_text,
  source_text: text,
  claim_key: args["claim-key"] || inferred.claim_key,
  subject: args.subject || inferred.subject,
  predicate: args.predicate || inferred.predicate,
  value: args.value || inferred.value,
  polarity: args.polarity === undefined ? inferred.polarity : args.polarity !== "false",
  tags: splitList(args.tags),
  source: args.source || "manual",
  confidence: Number(args.confidence ?? 0.9),
  strength: Number(args.strength ?? 0.8),
  status: args.status || "active",
  source_events: splitList(args["source-events"]),
  created_at: nowIso(),
  updated_at: nowIso(),
};

appendJsonl(memoriesPath, memory);
if (!args["no-reindex"]) {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
}
printResult(memory, Boolean(args.json));
