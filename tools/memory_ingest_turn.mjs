#!/usr/bin/env node
import cp from "node:child_process";
import {
  appendJsonl,
  candidatesPath,
  eventsPath,
  makeId,
  memoriesPath,
  inferMemoryClaim,
  normalizeText,
  nowIso,
  parseArgs,
  readJsonl,
  rewriteJsonl,
  scoreRecord,
  splitList,
  tokenize,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const userText = args.user || "";
const assistantText = args.assistant || "";
const projectId = args["project-id"] || args.project || "new-chat";
const threadId = args["thread-id"] || args.thread || "local";
const dryRun = Boolean(args["dry-run"]);

if (!userText && !assistantText) {
  console.error("Usage: node tools/memory_ingest_turn.mjs --user \"...\" --assistant \"...\"");
  process.exit(1);
}

const explicitMemoryPattern = /(记住|以后都|以后请|以后回答|我的偏好|我喜欢|我不喜欢|remember|always|never|prefer)/i;
const projectPattern = /(本项目|这个项目|当前项目|AGENTS|规则|约定|测试命令|部署|架构|依赖|脚本|工具)/i;
const correctionPattern = /(不是|不再|不要|别|纠正|改成|改为|而是|以后不要|instead|not|rather than|change to)/i;
const sensitivePattern = /(api[_-]?key|token|password|secret|密钥|密码|凭证|私钥)/i;

function eventFor(speaker, text) {
  return {
    id: makeId("evt"),
    type: "utterance",
    speaker,
    text,
    thread_id: threadId,
    project_id: projectId,
    tags: splitList(args.tags),
    created_at: nowIso(),
  };
}

function candidateFromUserText(text, sourceEventId) {
  const explicit = explicitMemoryPattern.test(text);
  const sensitive = sensitivePattern.test(text);
  const claim = inferMemoryClaim(text, { tags: splitList(args.tags) });
  const project = claim.scope === "current_project" || claim.type === "procedural" || projectPattern.test(text);
  const correction = claim.correction || (correctionPattern.test(text) && !/(而不是先做|不是先做)/i.test(text));
  if (sensitive) {
    return {
      id: makeId("cand"),
      type: "blocked_sensitive",
      scope: "session",
      claim: text,
      source_events: [sourceEventId],
      confidence: 0,
      status: "blocked",
      reason: "sensitive_pattern",
      created_at: nowIso(),
      updated_at: nowIso(),
    };
  }
  if (!explicit && !project && claim.type !== "procedural") return null;

  return {
    id: makeId("cand"),
    type: correction ? "correction" : claim.type,
    scope: project ? "current_project" : claim.scope,
    claim: claim.normalized_text,
    source_text: text,
    claim_key: claim.claim_key,
    subject: claim.subject,
    predicate: claim.predicate,
    value: claim.value,
    polarity: claim.polarity,
    tags: splitList(args.tags),
    source_events: [sourceEventId],
    confidence: explicit ? 0.9 : 0.7,
    status: "pending",
    correction,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

function duplicateScore(memory, candidate) {
  const memoryClaim = memory.claim_key ? memory : { ...memory, ...inferMemoryClaim(memory.text || memory.claim || "", { tags: memory.tags || [] }) };
  if (memoryClaim.claim_key && candidate.claim_key && memoryClaim.claim_key === candidate.claim_key) {
    return memoryClaim.polarity === candidate.polarity ? 1 : 0.6;
  }
  if (memoryClaim.claim_key && candidate.claim_key && memoryClaim.claim_key !== candidate.claim_key) {
    return 0;
  }
  const textScore = scoreRecord(memory, candidate.claim);
  const memoryTokens = new Set(tokenize(memory.text));
  const candidateTokens = tokenize(candidate.claim);
  const overlap = candidateTokens.filter((token) => memoryTokens.has(token)).length;
  const overlapScore = candidateTokens.length ? overlap / candidateTokens.length : 0;
  const sameScope = memory.scope === candidate.scope ? 0.2 : 0;
  const sameType = memory.type === candidate.type ? 0.1 : 0;
  const importantOverlap = ["中文", "直接", "简洁", "少废话", "回答", "偏好", "JSONL", "CLI", "SQLite", "FTS"]
    .filter((token) => memory.text.includes(token) && candidate.claim.includes(token)).length;
  const importantBoost = importantOverlap >= 2 && sameScope && sameType ? 0.35 : 0;
  return Math.min(1, Math.max(textScore, overlapScore) + sameScope + sameType + importantBoost);
}

function findRelated(candidate, memories) {
  return memories
    .filter((memory) => memory.status !== "deleted")
    .map((memory) => ({ ...memory, duplicate_score: duplicateScore(memory, candidate) }))
    .filter((memory) => memory.duplicate_score >= 0.42)
    .sort((a, b) => b.duplicate_score - a.duplicate_score);
}

function hasTextConflict(candidate, memory) {
  const memoryClaim = memory.claim_key ? memory : { ...memory, ...inferMemoryClaim(memory.text || memory.claim || "", { tags: memory.tags || [] }) };
  if (candidate.claim_key && memoryClaim.claim_key && candidate.claim_key === memoryClaim.claim_key) {
    return candidate.polarity !== memoryClaim.polarity;
  }
  if (candidate.claim_key && memoryClaim.claim_key && candidate.claim_key !== memoryClaim.claim_key) {
    return false;
  }
  const c = normalizeText(candidate.claim);
  const m = normalizeText(memory.text);
  if (!candidate.correction) return false;
  const sharedEnough = duplicateScore(memory, candidate) >= 0.42;
  const negates = /(不要|不再|不是|别|never|not)/i.test(candidate.claim);
  return sharedEnough || (negates && (c.includes(m.slice(0, 8)) || m.includes(c.slice(0, 8))));
}

function memoryFromCandidate(candidate, patch = {}) {
  return {
    id: makeId("mem"),
    type: candidate.type,
    scope: candidate.scope,
    text: candidate.claim,
    source_text: candidate.source_text,
    claim_key: candidate.claim_key,
    subject: candidate.subject,
    predicate: candidate.predicate,
    value: candidate.value,
    polarity: candidate.polarity,
    tags: candidate.tags || [],
    source: "ingest_turn",
    confidence: candidate.confidence,
    strength: 0.72,
    status: "active",
    source_events: candidate.source_events,
    seen_count: 1,
    use_count: 0,
    last_seen_at: nowIso(),
    last_used_at: null,
    supersedes: [],
    conflicts_with: [],
    created_at: nowIso(),
    updated_at: nowIso(),
    ...patch,
  };
}

function taskMemoryFromCandidate(candidate) {
  const text = `TODO / next-step：${candidate.claim}`;
  const claim = inferMemoryClaim(text, { tags: ["memory", "todo", "next-step"] });
  return {
    id: makeId("mem"),
    type: "task_state",
    scope: candidate.scope,
    text,
    source_text: candidate.source_text,
    claim_key: claim.claim_key,
    subject: claim.subject,
    predicate: claim.predicate,
    value: claim.value,
    polarity: claim.polarity,
    tags: [...new Set([...(candidate.tags || []), "todo", "next-step"])],
    source: "ingest_turn_task",
    confidence: candidate.confidence,
    strength: 0.74,
    status: "active",
    source_events: candidate.source_events,
    related_memory_id: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

function shouldDoubleWriteTask(candidate) {
  return candidate.scope === "current_project" && /(下一步|TODO|todo|实现|先做|继续做|计划|next-step|next step)/i.test(candidate.claim);
}

const events = [];
if (userText) events.push(eventFor("user", userText));
if (assistantText) events.push(eventFor("assistant", assistantText));

const userEvent = events.find((event) => event.speaker === "user");
const candidate = userEvent ? candidateFromUserText(userText, userEvent.id) : null;
const memories = readJsonl(memoriesPath);
const actions = [];

if (!dryRun) {
  for (const event of events) appendJsonl(eventsPath, event);
}
actions.push(...events.map((event) => ({ action: "record_event", id: event.id, speaker: event.speaker })));

if (candidate) {
  const related = findRelated(candidate, memories);
  const duplicate = related[0]?.duplicate_score >= 0.72 ? related[0] : null;
  const conflicts = related.filter((memory) => hasTextConflict(candidate, memory));

  if (candidate.status === "blocked") {
    actions.push({ action: "block_candidate", reason: candidate.reason, candidate });
    if (!dryRun) appendJsonl(candidatesPath, candidate);
  } else if (conflicts.length) {
    const conflictCandidate = {
      ...candidate,
      status: "conflict",
      conflicts_with: conflicts.map((memory) => memory.id),
      updated_at: nowIso(),
    };
    actions.push({
      action: "mark_conflict",
      candidate: conflictCandidate,
      conflicts_with: conflictCandidate.conflicts_with,
    });
    if (!dryRun) appendJsonl(candidatesPath, conflictCandidate);
  } else if (duplicate) {
    const updated = memories.map((memory) => {
      if (memory.id !== duplicate.id) return memory;
      return {
        ...memory,
        strength: Math.min(1, Number(memory.strength ?? 0.5) + 0.08),
        seen_count: Number(memory.seen_count || 1) + 1,
        last_seen_at: nowIso(),
        source_events: [...new Set([...(memory.source_events || []), ...(candidate.source_events || [])])],
        updated_at: nowIso(),
      };
    });
    actions.push({ action: "strengthen_duplicate", memory_id: duplicate.id, duplicate_score: duplicate.duplicate_score });
    if (!dryRun) rewriteJsonl(memoriesPath, updated);
  } else if (candidate.confidence >= 0.85) {
    const memory = memoryFromCandidate(candidate);
    actions.push({ action: "add_memory", memory });
    if (!dryRun) appendJsonl(memoriesPath, memory);
    if (shouldDoubleWriteTask(candidate)) {
      const taskMemory = taskMemoryFromCandidate(candidate);
      taskMemory.related_memory_id = memory.id;
      actions.push({ action: "add_task_memory", memory: taskMemory });
      if (!dryRun) appendJsonl(memoriesPath, taskMemory);
    }
  } else {
    actions.push({ action: "store_candidate", candidate });
    if (!dryRun) appendJsonl(candidatesPath, candidate);
  }
} else if (userText) {
  actions.push({ action: "no_long_term_candidate", reason: "no explicit memory or project rule pattern" });
}

if (!dryRun && actions.some((action) => ["add_memory", "strengthen_duplicate"].includes(action.action))) {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
  actions.push({ action: "reindex_sqlite" });
}

if (args.json) {
  console.log(JSON.stringify({ dry_run: dryRun, actions }, null, 2));
} else {
  for (const action of actions) {
    if (action.action === "record_event") {
      console.log(`record_event ${action.id} speaker=${action.speaker}`);
  } else if (action.action === "add_memory" || action.action === "add_task_memory") {
      console.log(`add_memory ${action.memory.id} [${action.memory.scope}/${action.memory.type}] ${action.memory.text}`);
    } else if (action.action === "strengthen_duplicate") {
      console.log(`strengthen_duplicate ${action.memory_id} score=${action.duplicate_score.toFixed(3)}`);
    } else if (action.action === "mark_conflict") {
      console.log(`mark_conflict ${action.candidate.id} conflicts_with=${action.conflicts_with.join(",")}`);
    } else if (action.action === "block_candidate") {
      console.log(`block_candidate reason=${action.reason}`);
    } else {
      console.log(action.action + (action.reason ? ` reason=${action.reason}` : ""));
    }
  }
}
