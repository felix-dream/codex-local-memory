#!/usr/bin/env node
import cp from "node:child_process";
import {
  appendJsonl,
  candidatesPath,
  inferMemoryClaim,
  makeId,
  memoriesPath,
  nowIso,
  parseArgs,
  readJsonl,
  rewriteJsonl,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
const id = args._[1] || args.id;

if (!command || !id) {
  console.error(`Usage:
  node tools/memory_resolve.mjs accept <candidate_id>
  node tools/memory_resolve.mjs replace <candidate_id> --memory <memory_id>
  node tools/memory_resolve.mjs reject <candidate_id>
  node tools/memory_resolve.mjs stale <memory_id>
  node tools/memory_resolve.mjs merge <memory_id> --into <memory_id>`);
  process.exit(1);
}

function load() {
  return {
    memories: readJsonl(memoriesPath),
    candidates: readJsonl(candidatesPath),
  };
}

function save({ memories, candidates }) {
  rewriteJsonl(memoriesPath, memories);
  rewriteJsonl(candidatesPath, candidates);
}

function findById(items, recordId, label) {
  const item = items.find((record) => record.id === recordId);
  if (!item) throw new Error(`${label} not found: ${recordId}`);
  return item;
}

function candidateToMemory(candidate, patch = {}) {
  const inferred = inferMemoryClaim(candidate.claim || candidate.text || "", { tags: candidate.tags || [] });
  return {
    id: makeId("mem"),
    type: candidate.type === "correction" ? inferred.type : candidate.type || inferred.type || "fact",
    scope: candidate.scope || inferred.scope || "global_user",
    text: inferred.normalized_text || candidate.claim || candidate.text,
    source_text: candidate.source_text,
    claim_key: candidate.claim_key || inferred.claim_key,
    subject: candidate.subject || inferred.subject,
    predicate: candidate.predicate || inferred.predicate,
    value: candidate.value ?? inferred.value,
    polarity: candidate.polarity ?? inferred.polarity,
    tags: candidate.tags || [],
    source: "resolve_candidate",
    confidence: Number(candidate.confidence ?? 0.85),
    strength: 0.72,
    status: "active",
    source_events: candidate.source_events || [],
    seen_count: 1,
    use_count: 0,
    last_seen_at: nowIso(),
    last_used_at: null,
    supersedes: [],
    conflicts_with: candidate.conflicts_with || [],
    created_at: nowIso(),
    updated_at: nowIso(),
    ...patch,
  };
}

function reindex() {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
}

function accept(candidateId) {
  const state = load();
  const candidate = findById(state.candidates, candidateId, "candidate");
  const memory = candidateToMemory(candidate);
  state.memories.push(memory);
  state.candidates = state.candidates.map((item) =>
    item.id === candidateId
      ? { ...item, status: "accepted", promoted_memory_id: memory.id, updated_at: nowIso() }
      : item,
  );
  save(state);
  return { action: "accept", candidate_id: candidateId, memory };
}

function replace(candidateId, memoryId) {
  if (!memoryId) throw new Error("replace requires --memory <memory_id>");
  const state = load();
  const candidate = findById(state.candidates, candidateId, "candidate");
  const oldMemory = findById(state.memories, memoryId, "memory");
  const memory = candidateToMemory(candidate, {
    scope: candidate.scope || oldMemory.scope,
    type: candidate.type === "correction" ? inferMemoryClaim(candidate.claim || candidate.text || "", { tags: candidate.tags || [] }).type : candidate.type || oldMemory.type,
    supersedes: [oldMemory.id, ...(oldMemory.supersedes || [])],
    conflicts_with: [],
  });
  state.memories = state.memories.map((item) =>
    item.id === memoryId
      ? { ...item, status: "stale", superseded_by: memory.id, updated_at: nowIso() }
      : item,
  );
  state.memories.push(memory);
  state.candidates = state.candidates.map((item) =>
    item.id === candidateId
      ? { ...item, status: "accepted", promoted_memory_id: memory.id, resolved_memory_id: memoryId, updated_at: nowIso() }
      : item,
  );
  save(state);
  return { action: "replace", candidate_id: candidateId, stale_memory_id: memoryId, memory };
}

function reject(candidateId) {
  const state = load();
  findById(state.candidates, candidateId, "candidate");
  state.candidates = state.candidates.map((item) =>
    item.id === candidateId ? { ...item, status: "rejected", updated_at: nowIso() } : item,
  );
  save(state);
  return { action: "reject", candidate_id: candidateId };
}

function stale(memoryId) {
  const state = load();
  findById(state.memories, memoryId, "memory");
  state.memories = state.memories.map((item) =>
    item.id === memoryId ? { ...item, status: "stale", updated_at: nowIso() } : item,
  );
  save(state);
  return { action: "stale", memory_id: memoryId };
}

function merge(sourceId, targetId) {
  if (!targetId) throw new Error("merge requires --into <memory_id>");
  if (sourceId === targetId) throw new Error("merge source and target must differ");
  const state = load();
  const source = findById(state.memories, sourceId, "source memory");
  const target = findById(state.memories, targetId, "target memory");
  state.memories = state.memories.map((item) => {
    if (item.id === sourceId) {
      return { ...item, status: "stale", merged_into: targetId, updated_at: nowIso() };
    }
    if (item.id === targetId) {
      return {
        ...item,
        strength: Math.min(1, Number(item.strength ?? 0.5) + Number(source.strength ?? 0.5) * 0.2),
        seen_count: Number(item.seen_count || 1) + Number(source.seen_count || 1),
        source_events: [...new Set([...(item.source_events || []), ...(source.source_events || [])])],
        merged_from: [...new Set([...(item.merged_from || []), sourceId, ...(source.merged_from || [])])],
        updated_at: nowIso(),
      };
    }
    return item;
  });
  save(state);
  return { action: "merge", source_memory_id: sourceId, target_memory_id: target.id };
}

let result;
try {
  if (command === "accept") result = accept(id);
  else if (command === "replace") result = replace(id, args.memory);
  else if (command === "reject") result = reject(id);
  else if (command === "stale") result = stale(id);
  else if (command === "merge") result = merge(id, args.into);
  else throw new Error(`Unknown command: ${command}`);

  reindex();
  result.reindexed = true;
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`${result.action} ok`);
  if (result.memory) console.log(`${result.memory.id} [${result.memory.scope}/${result.memory.type}] ${result.memory.text}`);
}
