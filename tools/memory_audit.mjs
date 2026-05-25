#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import {
  candidatesPath,
  inferMemoryClaim,
  memoriesPath,
  parseArgs,
  readJsonl,
  scoreRecord,
  sqlitePath,
  tokenize,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const memories = readJsonl(memoriesPath);
const candidates = readJsonl(candidatesPath);
const activeMemories = memories.filter((memory) => (memory.status || "active") === "active");
const now = Date.now();

function similarity(a, b) {
  const claimA = a.claim_key ? a : { ...a, ...inferMemoryClaim(a.text || a.claim || "", { tags: a.tags || [] }) };
  const claimB = b.claim_key ? b : { ...b, ...inferMemoryClaim(b.text || b.claim || "", { tags: b.tags || [] }) };
  const lexicalSimilarity = () => {
    const aTokens = new Set(tokenize(a.text || a.claim || ""));
    const bTokens = tokenize(b.text || b.claim || "");
    const overlap = bTokens.filter((token) => aTokens.has(token)).length;
    return bTokens.length ? overlap / bTokens.length : 0;
  };
  if (claimA.claim_key && claimB.claim_key && claimA.claim_key === claimB.claim_key) {
    const genericPredicate =
      claimA.predicate === "next_optimization_step" ||
      claimA.predicate === "fact" ||
      String(claimA.predicate || "").startsWith("project_rule:");
    if (genericPredicate) {
      const lexical = lexicalSimilarity();
      return lexical >= 0.85 ? lexical : Math.min(lexical, 0.71);
    }
    return claimA.polarity === claimB.polarity ? 1 : 0;
  }
  const aTokens = new Set(tokenize(a.text || a.claim || ""));
  const bTokens = tokenize(b.text || b.claim || "");
  const overlap = bTokens.filter((token) => aTokens.has(token)).length;
  const overlapScore = bTokens.length ? overlap / bTokens.length : 0;
  const score = scoreRecord(a, b.text || b.claim || "");
  const sameScope = a.scope && a.scope === b.scope ? 0.12 : 0;
  const sameType = a.type && a.type === b.type ? 0.08 : 0;
  return Math.min(1, Math.max(score, overlapScore) + sameScope + sameType);
}

function findDuplicates() {
  const duplicates = [];
  for (let i = 0; i < activeMemories.length; i += 1) {
    for (let j = i + 1; j < activeMemories.length; j += 1) {
      const left = activeMemories[i];
      const right = activeMemories[j];
      const score = similarity(left, right);
      if (score >= Number(args["duplicate-threshold"] || 0.72)) {
        duplicates.push({ left, right, score });
      }
    }
  }
  return duplicates.sort((a, b) => b.score - a.score);
}

function daysSince(value) {
  const stamp = Date.parse(value || "");
  if (!Number.isFinite(stamp)) return null;
  return Math.floor((now - stamp) / 86_400_000);
}

function lowConfidence() {
  const threshold = Number(args["confidence-threshold"] || 0.6);
  return activeMemories
    .filter((memory) => Number(memory.confidence ?? 0.7) < threshold)
    .sort((a, b) => Number(a.confidence ?? 0) - Number(b.confidence ?? 0));
}

function staleMemories() {
  const days = Number(args["stale-days"] || 180);
  return activeMemories
    .map((memory) => ({
      ...memory,
      age_days: daysSince(memory.last_used_at || memory.updated_at || memory.created_at),
    }))
    .filter((memory) => memory.age_days !== null && memory.age_days >= days)
    .sort((a, b) => b.age_days - a.age_days);
}

function consistencyIssues() {
  const issues = [];
  for (const memory of activeMemories) {
    const claimKey = String(memory.claim_key || "");
    const predicate = String(memory.predicate || "");
    if (memory.type !== "procedural" && claimKey.includes(":procedural:")) {
      issues.push({
        id: memory.id,
        issue: "non_procedural_with_procedural_claim_key",
        type: memory.type,
        claim_key: memory.claim_key,
        predicate: memory.predicate,
        text: memory.text,
      });
    }
    if (memory.type === "procedural" && !claimKey.includes(":procedural:")) {
      issues.push({
        id: memory.id,
        issue: "procedural_without_procedural_claim_key",
        type: memory.type,
        claim_key: memory.claim_key,
        predicate: memory.predicate,
        text: memory.text,
      });
    }
    if (memory.type !== "procedural" && predicate.startsWith("procedure:")) {
      issues.push({
        id: memory.id,
        issue: "non_procedural_with_procedure_predicate",
        type: memory.type,
        claim_key: memory.claim_key,
        predicate: memory.predicate,
        text: memory.text,
      });
    }
  }
  return issues;
}

function conflictCandidates() {
  return candidates.filter((candidate) => candidate.status === "conflict");
}

function blockedCandidates() {
  return candidates.filter((candidate) => candidate.status === "blocked");
}

function pendingCandidates() {
  return candidates.filter((candidate) => candidate.status === "pending");
}

function sqliteStats() {
  if (!fs.existsSync(sqlitePath)) {
    return { exists: false, activeMemoryCount: activeMemories.length };
  }
  const sql = `
    SELECT
      (SELECT COUNT(*) FROM records) AS records_count,
      (SELECT COUNT(*) FROM records WHERE kind='memory' AND COALESCE(status,'active') = 'active') AS indexed_active_memories,
      (SELECT COUNT(*) FROM records WHERE COALESCE(status,'active') != 'active') AS indexed_inactive
  `;
  try {
    const output = cp.execFileSync("sqlite3", ["-json", sqlitePath, sql], { encoding: "utf8" }).trim();
    const row = output ? JSON.parse(output)[0] : {};
    return {
      exists: true,
      activeMemoryCount: activeMemories.length,
      ...row,
      needsReindex:
        Number(row.indexed_active_memories || 0) !== activeMemories.length ||
        Number(row.indexed_inactive || 0) > 0,
    };
  } catch (error) {
    return { exists: true, error: error.message, activeMemoryCount: activeMemories.length };
  }
}

const report = {
  summary: {
    memories_total: memories.length,
    memories_active: activeMemories.length,
    candidates_total: candidates.length,
    candidates_pending: pendingCandidates().length,
    candidates_conflict: conflictCandidates().length,
    candidates_blocked: blockedCandidates().length,
  },
  duplicates: findDuplicates(),
  conflicts: conflictCandidates(),
  blocked: blockedCandidates(),
  pending: pendingCandidates(),
  low_confidence: lowConfidence(),
  stale: staleMemories(),
  consistency: consistencyIssues(),
  sqlite: sqliteStats(),
};

if (args.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("## Memory Audit\n");
  console.log(
    `Summary: ${report.summary.memories_active}/${report.summary.memories_total} active memories, ` +
      `${report.summary.candidates_total} candidates ` +
      `(${report.summary.candidates_pending} pending, ${report.summary.candidates_conflict} conflict, ${report.summary.candidates_blocked} blocked).\n`,
  );

  console.log("### Duplicate candidates");
  if (!report.duplicates.length) console.log("- None");
  for (const item of report.duplicates) {
    console.log(`- score=${item.score.toFixed(3)} ${item.left.id} ↔ ${item.right.id}`);
    console.log(`  - ${item.left.text}`);
    console.log(`  - ${item.right.text}`);
  }

  console.log("\n### Conflict candidates");
  if (!report.conflicts.length) console.log("- None");
  for (const candidate of report.conflicts) {
    console.log(`- ${candidate.id} conflicts_with=${(candidate.conflicts_with || []).join(",")}`);
    console.log(`  - ${candidate.claim}`);
  }

  console.log("\n### Blocked sensitive candidates");
  if (!report.blocked.length) console.log("- None");
  for (const candidate of report.blocked) {
    console.log(`- ${candidate.id} reason=${candidate.reason}`);
  }

  console.log("\n### Low confidence memories");
  if (!report.low_confidence.length) console.log("- None");
  for (const memory of report.low_confidence) {
    console.log(`- ${memory.id} confidence=${memory.confidence} ${memory.text}`);
  }

  console.log("\n### Stale memories");
  if (!report.stale.length) console.log("- None");
  for (const memory of report.stale) {
    console.log(`- ${memory.id} age_days=${memory.age_days} ${memory.text}`);
  }

  console.log("\n### Consistency issues");
  if (!report.consistency.length) console.log("- None");
  for (const issue of report.consistency) {
    console.log(`- ${issue.id} ${issue.issue} type=${issue.type} claim_key=${issue.claim_key || ""} predicate=${issue.predicate || ""}`);
    console.log(`  ${issue.text}`);
  }

  console.log("\n### SQLite index");
  if (!report.sqlite.exists) {
    console.log("- Missing. Run `node tools/memory_reindex_sqlite.mjs`.");
  } else if (report.sqlite.error) {
    console.log(`- Error: ${report.sqlite.error}`);
  } else {
    console.log(
      `- records=${report.sqlite.records_count}, indexed_active_memories=${report.sqlite.indexed_active_memories}, ` +
        `active_jsonl_memories=${report.sqlite.activeMemoryCount}, indexed_inactive=${report.sqlite.indexed_inactive}`,
    );
    if (report.sqlite.needsReindex) console.log("- Needs reindex: run `node tools/memory_reindex_sqlite.mjs --events`.");
    else console.log("- OK");
  }
}
