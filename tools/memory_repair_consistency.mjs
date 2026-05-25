#!/usr/bin/env node
import cp from "node:child_process";
import {
  inferMemoryClaim,
  memoriesPath,
  nowIso,
  parseArgs,
  readJsonl,
  rewriteJsonl,
  splitList,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const apply = Boolean(args.apply);
const memories = readJsonl(memoriesPath);

function finalClaimFor(memory) {
  const tags = splitList(memory.tags).filter((tag) => memory.type === "procedural" || tag !== "procedural");
  const inferred = inferMemoryClaim(memory.text || memory.source_text || "", { tags });
  if (memory.type === "procedural") return inferred;

  const scope = memory.scope || (/(local_memory|memory_|mcp|sqlite|fts|jsonl|cli|本项目|这个项目|当前项目|AGENTS|规则|约定|测试命令|部署|架构|依赖|脚本|工具)/i.test(memory.text || "")
    ? "current_project"
    : inferred.scope);
  const subject = memory.subject || (scope === "current_project" ? "local_memory" : "user");
  const predicate = String(inferred.predicate || memory.predicate || "fact").startsWith("procedure:")
    ? `${memory.type === "insight" ? "project_rule" : memory.type}:${String(inferred.predicate || memory.predicate).replace(/^procedure:/, "")}`
    : (memory.predicate && !String(memory.predicate).startsWith("procedure:") ? memory.predicate : inferred.predicate);
  return {
    ...inferred,
    type: memory.type,
    scope,
    subject,
    predicate,
    value: memory.value ?? inferred.normalized_text,
    claim_key: `${scope}:${memory.type}:${subject}:${predicate}`,
  };
}

function issueFor(memory) {
  if ((memory.status || "active") !== "active") return null;
  const claimKey = String(memory.claim_key || "");
  const predicate = String(memory.predicate || "");
  if (memory.type !== "procedural" && claimKey.includes(":procedural:")) return "non_procedural_with_procedural_claim_key";
  if (memory.type === "procedural" && !claimKey.includes(":procedural:")) return "procedural_without_procedural_claim_key";
  if (memory.type !== "procedural" && predicate.startsWith("procedure:")) return "non_procedural_with_procedure_predicate";
  return null;
}

const actions = memories.map((memory) => {
  const issue = issueFor(memory);
  if (!issue) return null;
  const claim = finalClaimFor(memory);
  const patch = {
    claim_key: claim.claim_key,
    subject: claim.subject,
    predicate: claim.predicate,
    value: claim.value,
    polarity: claim.polarity,
    tags: memory.type === "procedural" ? memory.tags || [] : splitList(memory.tags).filter((tag) => tag !== "procedural"),
  };
  return {
    id: memory.id,
    issue,
    old: {
      type: memory.type,
      claim_key: memory.claim_key,
      subject: memory.subject,
      predicate: memory.predicate,
      value: memory.value,
      tags: memory.tags || [],
    },
    patch,
    text: memory.text,
  };
}).filter(Boolean);

if (apply && actions.length) {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const updatedAt = nowIso();
  const updated = memories.map((memory) => {
    const action = byId.get(memory.id);
    if (!action) return memory;
    return { ...memory, ...action.patch, repaired_at: updatedAt, repair_reason: action.issue, updated_at: updatedAt };
  });
  rewriteJsonl(memoriesPath, updated);
  if (!args["no-reindex"]) {
    cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
      cwd: new URL("..", import.meta.url).pathname,
      stdio: "pipe",
    });
  }
}

const report = { applied: apply, action_count: actions.length, actions };

if (args.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`## Memory Consistency Repair ${apply ? "(applied)" : "(dry-run)"}`);
  if (!actions.length) console.log("- No consistency repairs needed.");
  for (const action of actions) {
    console.log(`- ${action.id} ${action.issue}`);
    console.log(`  claim_key: ${action.old.claim_key || ""} -> ${action.patch.claim_key || ""}`);
    console.log(`  predicate: ${action.old.predicate || ""} -> ${action.patch.predicate || ""}`);
  }
  if (!apply) console.log("\nRun with `--apply` to write repairs.");
}
