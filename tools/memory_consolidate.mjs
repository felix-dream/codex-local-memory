#!/usr/bin/env node
import {
  appendJsonl,
  candidatesPath,
  makeId,
  memoriesPath,
  normalizeText,
  nowIso,
  parseArgs,
  printResult,
  readJsonl,
  rewriteJsonl,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const threshold = Number(args.threshold || 0.8);
const candidates = readJsonl(candidatesPath);
const memories = readJsonl(memoriesPath);
const activeKeys = new Set(memories.filter((m) => m.status !== "deleted").map((m) => normalizeText(m.text)));

const promoted = [];
const updatedCandidates = candidates.map((candidate) => {
  if (candidate.status !== "pending") return candidate;
  if (Number(candidate.confidence || 0) < threshold) return candidate;

  const text = candidate.claim || candidate.text;
  const key = normalizeText(text);
  if (!text || activeKeys.has(key)) {
    return { ...candidate, status: "duplicate", updated_at: nowIso() };
  }

  const memory = {
    id: makeId("mem"),
    type: candidate.type || "fact",
    scope: candidate.scope || "global_user",
    text,
    tags: candidate.tags || [],
    source: "candidate_consolidation",
    confidence: Number(candidate.confidence || 0.8),
    strength: 0.7,
    status: "active",
    source_events: candidate.source_events || [],
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  appendJsonl(memoriesPath, memory);
  activeKeys.add(key);
  promoted.push(memory);
  return { ...candidate, status: "promoted", promoted_memory_id: memory.id, updated_at: nowIso() };
});

rewriteJsonl(candidatesPath, updatedCandidates);
printResult(promoted, Boolean(args.json));
