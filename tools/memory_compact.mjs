#!/usr/bin/env node
import cp from "node:child_process";
import {
  inferMemoryClaim,
  makeId,
  memoriesPath,
  nowIso,
  parseArgs,
  readJsonl,
  rewriteJsonl,
  splitList,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const ids = splitList(args.ids || args._.join(","));
const text = args.text || args.summary;

if (ids.length < 2 || !text) {
  console.error("Usage: node tools/memory_compact.mjs --ids mem_a,mem_b --text \"compact summary\"");
  process.exit(1);
}

const memories = readJsonl(memoriesPath);
const selected = ids.map((id) => {
  const memory = memories.find((item) => item.id === id);
  if (!memory) throw new Error(`Memory not found: ${id}`);
  return memory;
});

const inferred = inferMemoryClaim(text, { tags: splitList(args.tags || "memory,compact") });
const sourceEvents = [...new Set(selected.flatMap((memory) => memory.source_events || []))];
const sourceSpans = selected.map((memory) => memory.source_span).filter(Boolean);

const compacted = {
  id: makeId("mem"),
  type: args.type || inferred.type || "project_rule",
  scope: args.scope || inferred.scope || selected[0].scope || "current_project",
  text: inferred.normalized_text,
  source_text: text,
  claim_key: args["claim-key"] || inferred.claim_key,
  subject: args.subject || inferred.subject,
  predicate: args.predicate || inferred.predicate,
  value: args.value || inferred.value,
  polarity: inferred.polarity,
  tags: [...new Set([...splitList(args.tags || "memory,compact"), "compacted"])],
  source: "memory_compact",
  confidence: Number(args.confidence || 0.9),
  strength: Number(args.strength || 0.86),
  status: "active",
  source_memory_ids: ids,
  source_events: sourceEvents,
  source_spans: sourceSpans,
  supersedes: ids,
  created_at: nowIso(),
  updated_at: nowIso(),
};

const updated = memories.map((memory) => {
  if (!ids.includes(memory.id)) return memory;
  return {
    ...memory,
    status: args["keep-active"] ? memory.status : "stale",
    compacted_into: compacted.id,
    updated_at: nowIso(),
  };
});
updated.push(compacted);

if (args["dry-run"]) {
  console.log(JSON.stringify({ compacted, stale_ids: args["keep-active"] ? [] : ids }, null, 2));
  process.exit(0);
}

rewriteJsonl(memoriesPath, updated);
cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdio: "pipe",
});

if (args.json) {
  console.log(JSON.stringify({ compacted, stale_ids: args["keep-active"] ? [] : ids }, null, 2));
} else {
  console.log(`compacted ${ids.length} memories into ${compacted.id}`);
  console.log(`${compacted.scope}/${compacted.type}: ${compacted.text}`);
}
