#!/usr/bin/env node
import cp from "node:child_process";
import { memoriesPath, nowIso, parseArgs, readJsonl, rewriteJsonl } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const memories = readJsonl(memoriesPath);
const now = args["as-of"] ? Date.parse(args["as-of"]) : Date.now();

if (!Number.isFinite(now)) {
  console.error(`Invalid --as-of date: ${args["as-of"]}`);
  process.exit(1);
}

const apply = Boolean(args.apply);
const json = Boolean(args.json);
const latestTaskKeep = Number(args["latest-task-keep"] ?? 2);
const staleBelow = Number(args["stale-below"] ?? 0.25);
const minStrength = Number(args["min-strength"] ?? 0.1);
const taskDecay = Number(args["task-decay"] ?? 0.18);
const unusedDecay = Number(args["unused-decay"] ?? 0.08);
const implementationDecay = Number(args["implementation-decay"] ?? 0.08);
const staleTaskDays = Number(args["stale-task-days"] ?? 30);
const unusedDays = Number(args["unused-days"] ?? 120);
const implementationDays = Number(args["implementation-days"] ?? 90);

function daysSince(value) {
  const stamp = Date.parse(value || "");
  if (!Number.isFinite(stamp)) return null;
  return Math.floor((now - stamp) / 86_400_000);
}

function sameUtcDate(left, right) {
  const a = Date.parse(left || "");
  if (!Number.isFinite(a)) return false;
  return new Date(a).toISOString().slice(0, 10) === new Date(right).toISOString().slice(0, 10);
}

function isActive(memory) {
  return (memory.status || "active") === "active";
}

function isProtected(memory) {
  if (args["no-protect"]) return false;
  if (memory.scope === "global_user" && ["preference", "relationship"].includes(memory.type)) return true;
  if ((memory.tags || []).includes("pinned")) return true;
  return false;
}

function isTaskLike(memory) {
  return (
    memory.type === "task_state" ||
    memory.predicate === "next_optimization_step" ||
    (memory.tags || []).includes("next-step")
  );
}

function isImplementationDetail(memory) {
  const text = memory.text || "";
  return (
    memory.scope === "current_project" &&
    /已实现|已新增|已修复|已安装|hook|payload_probe|dry-run|reindex|sqlite|mcp|\.mjs|配置块|备份文件/.test(text)
  );
}

const activeTaskIdsNewestFirst = memories
  .filter((memory) => isActive(memory) && isTaskLike(memory))
  .sort((a, b) => Date.parse(b.created_at || b.updated_at || 0) - Date.parse(a.created_at || a.updated_at || 0))
  .map((memory) => memory.id);
const keptTaskIds = new Set(activeTaskIdsNewestFirst.slice(0, latestTaskKeep));

function analyze(memory) {
  if (!isActive(memory)) return null;
  if (isProtected(memory)) return null;

  const reasons = [];
  const alreadyDecayedReasons = sameUtcDate(memory.decayed_at, now)
    ? new Set(memory.decay_reasons || [])
    : new Set();
  let strength = Number(memory.strength ?? 0.5);
  let status = memory.status || "active";
  const ageDays = daysSince(memory.created_at);
  const lastUsedDays = daysSince(memory.last_used_at || memory.created_at);

  if (memory.compacted_into) {
    status = "stale";
    reasons.push("compacted_into");
  }

  if (isTaskLike(memory) && !keptTaskIds.has(memory.id)) {
    reasons.push("superseded_task_state");
    if (!alreadyDecayedReasons.has("superseded_task_state")) {
      strength = Math.max(minStrength, strength - taskDecay);
    }
    if (
      ageDays === null ||
      ageDays >= staleTaskDays ||
      (args["stale-superseded-tasks"] && memory.type === "task_state")
    ) {
      status = "stale";
    }
  }

  if (isImplementationDetail(memory) && ageDays !== null && ageDays >= implementationDays) {
    reasons.push("old_implementation_detail");
    if (!alreadyDecayedReasons.has("old_implementation_detail")) {
      strength = Math.max(minStrength, strength - implementationDecay);
    }
  }

  if (lastUsedDays !== null && lastUsedDays >= unusedDays && Number(memory.use_count || 0) === 0) {
    reasons.push("unused");
    if (!alreadyDecayedReasons.has("unused")) {
      strength = Math.max(minStrength, strength - unusedDecay);
    }
  }

  if (strength <= staleBelow) {
    status = "stale";
    reasons.push("below_strength_threshold");
  }

  strength = Number(strength.toFixed(3));
  if (status === (memory.status || "active") && strength === Number(memory.strength ?? 0.5)) return null;

  return {
    id: memory.id,
    type: memory.type,
    scope: memory.scope,
    text: memory.text,
    old_status: memory.status || "active",
    new_status: status,
    old_strength: Number(memory.strength ?? 0.5),
    new_strength: strength,
    age_days: ageDays,
    last_used_days: lastUsedDays,
    reasons,
  };
}

const actions = memories.map(analyze).filter(Boolean);

if (apply) {
  const byId = new Map(actions.map((action) => [action.id, action]));
  const updatedAt = nowIso();
  const updated = memories.map((memory) => {
    const action = byId.get(memory.id);
    if (!action) return memory;
    return {
      ...memory,
      status: action.new_status,
      strength: action.new_strength,
      decay_reasons: action.reasons,
      decayed_at: updatedAt,
      updated_at: updatedAt,
    };
  });
  rewriteJsonl(memoriesPath, updated);
  if (!args["no-reindex"]) {
    cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
      cwd: new URL("..", import.meta.url).pathname,
      stdio: "pipe",
    });
  }
}

const report = {
  applied: apply,
  active_before: memories.filter(isActive).length,
  action_count: actions.length,
  stale_count: actions.filter((action) => action.new_status === "stale" && action.old_status !== "stale").length,
  decayed_count: actions.filter((action) => action.new_strength < action.old_strength).length,
  protected_count: memories.filter((memory) => isActive(memory) && isProtected(memory)).length,
  latest_task_keep: latestTaskKeep,
  actions,
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`## Memory Decay ${apply ? "(applied)" : "(dry-run)"}`);
  console.log(
    `active=${report.active_before}, actions=${report.action_count}, stale=${report.stale_count}, decayed=${report.decayed_count}, protected=${report.protected_count}`,
  );
  if (!actions.length) {
    console.log("- No changes.");
  } else {
    for (const action of actions) {
      const status = action.old_status === action.new_status ? action.new_status : `${action.old_status}→${action.new_status}`;
      console.log(
        `- ${action.id} ${status} strength=${action.old_strength}→${action.new_strength} reasons=${action.reasons.join(",")}`,
      );
      console.log(`  ${action.text}`);
    }
  }
  if (!apply) console.log("\nRun with `--apply` to write these changes.");
}
