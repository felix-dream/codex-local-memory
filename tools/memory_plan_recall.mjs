#!/usr/bin/env node
import cp from "node:child_process";
import { parseArgs } from "../lib/memory_lib.mjs";
import { inferTaskType, matchesRecallTarget } from "../lib/memory_recall_roles.mjs";

const args = parseArgs(process.argv.slice(2));
const input = args.query || args._.join(" ");
const context = args.context || "";
const limit = Number(args.limit || 4);
const perTarget = Number(args["per-target"] || 4);

if (!input) {
  console.error("Usage: node tools/memory_plan_recall.mjs \"current user request\" [--context \"short working memory\"]");
  process.exit(1);
}

const text = `${input}\n${context}`;

function has(pattern) {
  return pattern.test(text);
}

function uniqBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function addTarget(targets, target) {
  if (!target.query) return;
  targets.push({
    kind: target.kind,
    query: target.query,
    reason: target.reason,
    scope: target.scope || "",
    tags: target.tags || "",
    need_source_backtracking: Boolean(target.need_source_backtracking),
  });
}


function buildPlan() {
  const taskType = inferTaskType(text);
  const targets = [];

  addTarget(targets, {
    kind: "current_project_state",
    query: `${input} local_memory 当前状态 已实现 下一步`,
    reason: "先回忆当前项目状态，避免重复设计或覆盖已有能力。",
    scope: "current_project",
  });

  if (taskType === "next_step") {
    addTarget(targets, {
      kind: "task_state",
      query: `${input} next-step TODO task_state 当前下一步`,
      reason: "用户在问下一步时，应优先召回最新 active task_state。",
      scope: "current_project",
      tags: "next-step",
    });
  }

  if (taskType === "implementation_or_design" || taskType === "recall_planning") {
    addTarget(targets, {
      kind: "procedural_memory",
      query: `${input} procedural 流程 步骤 验证方式 工具 维护策略 程序记忆`,
      reason: "实现/设计任务需要召回程序记忆：之前类似功能怎么拆、怎么验证。",
      scope: "current_project",
      tags: "procedural",
      need_source_backtracking: true,
    });
  }

  if (taskType === "recall_planning") {
    addTarget(targets, {
      kind: "memory_policy",
      query: `${input} LLM 逻辑大脑 短时记忆 长期记忆 主动规划 回忆 判断 类比`,
      reason: "用户在设计 LLM 作为逻辑大脑时，需要召回自然记忆目标和主动回忆策略。",
      scope: "current_project",
      need_source_backtracking: true,
    });
  }

  if (taskType === "source_context_question") {
    addTarget(targets, {
      kind: "source_backtracking",
      query: `${input} source_events source_span 原文 上下文`,
      reason: "用户在问依据或上下文时，需要先召回摘要，再回溯原文。",
      scope: "current_project",
      need_source_backtracking: true,
    });
  }

  if (taskType === "analogy_or_comparison" || taskType === "recall_planning") {
    addTarget(targets, {
      kind: "analogy_memory",
      query: `${input} 类似 类比 做法 架构 经验`,
      reason: "类比问题需要召回相似经验和可迁移结构，可按需允许跨项目经验。",
      scope: "current_project,event",
      need_source_backtracking: true,
    });
  }

  if (taskType === "user_preference") {
    addTarget(targets, {
      kind: "user_memory",
      query: `${input} 用户 偏好 长期记忆 关系`,
      reason: "涉及用户身份、偏好或长期约定时，优先召回 global_user。",
      scope: "global_user",
    });
  } else {
    addTarget(targets, {
      kind: "user_intent",
      query: `${input} 用户目标 用户偏好 自然记忆`,
      reason: "确认用户对记忆系统的长期目标和表达偏好。",
      scope: "current_project,global_user",
    });
  }

  addTarget(targets, {
    kind: "rules_and_constraints",
    query: `${input} 规则 约束 不引入外部依赖 安全 小步验证`,
    reason: "召回项目规则和约束，避免做过度设计或违反当前边界。",
    scope: "current_project",
  });

  return {
    task_type: taskType,
    working_memory: {
      current_request: input,
      short_context: context,
      inferred_need: "LLM should plan what to recall, inspect retrieved memories, then decide whether to backtrack to full source context.",
    },
    recall_targets: uniqBy(targets, (target) => `${target.kind}:${target.query}:${target.scope}`).slice(
      0,
      Number(args["target-limit"] || 6),
    ),
  };
}

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}


function recall(target) {
  const argv = [target.query, "--limit", String(perTarget), "--json"];
  if (target.scope) argv.push("--scope", target.scope);
  if (target.tags) argv.push("--tags", target.tags);
  const raw = run("memory_recall.mjs", argv);
  const rawMemories = raw ? JSON.parse(raw) : [];
  const memories = dedupeForTarget(rerankForTarget(rawMemories.filter((memory) => matchesRecallTarget(memory, target, plan)), target), target).slice(0, perTarget);
  const contexts = [];
  if (target.need_source_backtracking && !args["no-source"]) {
    for (const memory of memories.filter((item) => item.source_span || (item.source_events || []).length).slice(0, 2)) {
      try {
        contexts.push({ memory_id: memory.id, source: run("memory_show_source.mjs", [memory.id]) });
      } catch (error) {
        contexts.push({ memory_id: memory.id, source: `(source unavailable: ${error.message})` });
      }
    }
  }
  return { target, memories, contexts };
}

function projectStateTopic(memory) {
  const text = memory.text || "";
  if (/next-step|下一步|TODO|todo/.test(text) || memory.type === "task_state") return "task_state";
  if (/hook|Stop hook|turn logging|post_turn|record_turn|events|source_events|source_span|raw-events|原文/.test(text)) return "events_and_sources";
  if (/MCP|memory_server|tools\/list|tools\/call/i.test(text)) return "mcp";
  if (/audit|resolve|candidate|conflict|duplicate|stale/i.test(text)) return "maintenance";
  if (/memory_recall|FTS|SQLite|reindex|memory_search_fts|scope|tags|rerank|重排/i.test(text)) return "search_and_ranking";
  const script = text.match(/memory_[a-z_]+\.mjs/)?.[0];
  if (script) return script;
  return memory.predicate || memory.claim_key || memory.id;
}

function dedupeForTarget(memories, target) {
  if (target.kind !== "current_project_state") return memories;
  const latestByTopic = new Map();
  const newestFirst = [...memories].sort((a, b) =>
    String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || "")),
  );
  for (const memory of newestFirst) {
    const topic = projectStateTopic(memory);
    if (!latestByTopic.has(topic)) latestByTopic.set(topic, memory.id);
  }
  const seen = new Set();
  return memories.filter((memory) => {
    const topic = projectStateTopic(memory);
    if (latestByTopic.get(topic) !== memory.id) return false;
    if (seen.has(topic)) return false;
    seen.add(topic);
    return true;
  });
}

function rerankForTarget(memories, target) {
  return memories
    .map((memory) => {
      let boost = 0;
      const tags = new Set(memory.tags || []);
      if (target.kind === "task_state" && (memory.type === "task_state" || memory.predicate === "next_optimization_step")) {
        boost += 0.22;
      }
      if (target.kind === "current_project_state" && ["project_rule", "task_state"].includes(memory.type)) {
        boost += 0.1;
      }
      if (target.kind === "procedural_memory" && /步骤|验证|工具|实现|修复|接入|流程|策略/.test(memory.text || "")) {
        boost += 0.12;
      }
      if (target.kind === "memory_policy" && /自然记忆|逻辑大脑|短时|长期|回忆|source_span|source_events/.test(memory.text || "")) {
        boost += 0.14;
      }
      if (target.kind === "user_intent") {
        boost += 0.1;
      }
      if (target.kind === "analogy_memory") {
        boost += 0.18;
      }
      if (target.kind === "rules_and_constraints") {
        boost += 0.08;
      }
      if (target.tags && [...tags].some((tag) => target.tags.split(",").includes(tag))) boost += 0.08;
      const stamp = Date.parse(memory.updated_at || memory.created_at || "");
      const recencyBoost = Number.isFinite(stamp) ? Math.max(0, 0.06 / (1 + (Date.now() - stamp) / 86_400_000 / 7)) : 0;
      return { ...memory, planner_score: Number(memory.recall_score ?? memory.score ?? 0) + boost + recencyBoost };
    })
    .sort((a, b) => b.planner_score - a.planner_score);
}

function interpret(resultGroups) {
  const all = resultGroups.flatMap((group) =>
    group.memories.map((memory) => ({
      id: memory.id,
      kind: group.target.kind,
      text: memory.text,
      score: memory.recall_score ?? memory.score ?? 0,
      type: memory.type,
      scope: memory.scope,
      has_source: Boolean(memory.source_span || (memory.source_events || []).length),
    })),
  );
  const unique = uniqBy(all.sort((a, b) => b.score - a.score), (item) => item.id).slice(0, limit);
  return {
    usable_memory_ids: unique.map((item) => item.id),
    notes: unique.map((item) => ({
      id: item.id,
      role: item.kind,
      why_useful:
        item.kind === "task_state"
          ? "用于判断当前下一步。"
          : item.kind === "procedural_memory"
          ? "用于类比之前的实现/验证流程。"
          : item.has_source
          ? "可先用摘要判断，必要时回溯原文。"
          : "可作为软上下文参考。",
    })),
  };
}

const plan = buildPlan();
const resultGroups = args["plan-only"] ? [] : plan.recall_targets.map(recall);
const interpretation = args["plan-only"] ? null : interpret(resultGroups);
const output = { plan, result_groups: resultGroups, interpretation };

if (args.json) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log("# Memory Recall Plan\n");
  console.log(`task_type: ${plan.task_type}`);
  console.log(`request: ${input}\n`);
  for (const [index, target] of plan.recall_targets.entries()) {
    console.log(`${index + 1}. [${target.kind}] ${target.query}`);
    console.log(`   reason: ${target.reason}`);
  }
  if (!args["plan-only"]) {
    console.log("\n# Selected Memories\n");
    for (const note of interpretation.notes) {
      console.log(`- ${note.id}: ${note.why_useful}`);
    }
  }
}
