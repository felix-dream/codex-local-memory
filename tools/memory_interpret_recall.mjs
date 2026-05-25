#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import { parseArgs, readStdinIfPiped } from "../lib/memory_lib.mjs";
import { makeJudgeInput, makeJudgePrompt, parseJsonObject, validateJudge } from "../lib/memory_judge.mjs";
import {
  compareRecallItemsForPlan,
  fitsRecallTarget,
  isToolRuleMemory,
  recallRoleTopic,
  scoreForRecallTarget,
} from "../lib/memory_recall_roles.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

function readInput() {
  const stdin = readStdinIfPiped();
  if (stdin) {
    const parsed = JSON.parse(stdin);
    if (parsed.plan && parsed.result_groups) return parsed;
    if (parsed.query || parsed.working_memory?.current_request) {
      const nextQuery = parsed.query || parsed.working_memory.current_request;
      const argv = [nextQuery, "--json"];
      if (args.context) argv.push("--context", args.context);
      if (args.limit) argv.push("--limit", args.limit);
      if (args["per-target"]) argv.push("--per-target", args["per-target"]);
      if (args["no-source"]) argv.push("--no-source");
      return JSON.parse(run("memory_plan_recall.mjs", argv));
    }
    throw new Error("stdin must be memory_plan_recall JSON or include a query field");
  }
  if (!query) {
    console.error("Usage: node tools/memory_interpret_recall.mjs \"current request\" [--json]");
    process.exit(1);
  }
  const argv = [query, "--json"];
  if (args.context) argv.push("--context", args.context);
  if (args.limit) argv.push("--limit", args.limit);
  if (args["per-target"]) argv.push("--per-target", args["per-target"]);
  if (args["no-source"]) argv.push("--no-source");
  return JSON.parse(run("memory_plan_recall.mjs", argv));
}

function uniqueBy(items, keyFn) {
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


function reasonFor(memory, targetKind, plan) {
  if (targetKind === "task_state" || memory.type === "task_state") return "用于判断当前下一步或未完成事项。";
  if (targetKind === "procedural_memory") return "可迁移为当前任务的执行流程和验证方式。";
  if (targetKind === "memory_policy") return "表达了记忆系统的核心原则，可作为逻辑判断依据。";
  if (targetKind === "analogy_memory") return "可作为相似经验，用来做类比映射。";
  if (memory.source_span || (memory.source_events || []).length) return "摘要相关，且可回溯原文确认细节。";
  if (plan.task_type === "user_preference") return "涉及用户长期偏好或身份约定。";
  return "可作为当前回答的软上下文。";
}

function ignoreReason(memory, targetKind) {
  if (memory.status && memory.status !== "active") return "非 active 记忆，默认只作历史参考。";
  if (targetKind === "rules_and_constraints" && memory.type === "task_state") return "规则查询中召回到任务状态，优先级较低。";
  if (Number(memory.planner_score ?? memory.recall_score ?? memory.score ?? 0) < 0.48) return "相关性分数较低。";
  return "被更高分或更新的同类记忆覆盖。";
}

function buildAnalogies(usable, plan) {
  const analogies = [];
  const hasDecay = usable.find((item) => /decay|降权|stale|维护/.test(item.memory.text || ""));
  const hasSource = usable.find((item) => /source_span|source_events|原文|回溯/.test(item.memory.text || ""));
  const hasPlanner = usable.find((item) => /plan_recall|recall planner|逻辑大脑|主动规划|该回忆/.test(item.memory.text || ""));

  if (hasDecay) {
    analogies.push({
      from_memory_id: hasDecay.memory.id,
      from: "memory_decay 的保守维护模式",
      to: "新的记忆判断模块",
      mapping: "先预览/解释，再应用变更；避免自动误伤长期记忆。",
    });
  }
  if (hasSource) {
    analogies.push({
      from_memory_id: hasSource.memory.id,
      from: "summary-first/source-backtracking",
      to: "LLM 判断该回忆哪些长记忆",
      mapping: "先用摘要做快速判断；不确定或高风险时再回溯完整原文。",
    });
  }
  if (hasPlanner || plan.task_type === "recall_planning") {
    analogies.push({
      from_memory_id: hasPlanner?.memory.id || null,
      from: "recall planner",
      to: "LLM 逻辑大脑",
      mapping: "把用户请求先拆成回忆目标，再让模型解释哪些记忆可用、哪些应忽略、如何迁移经验。",
    });
  }
  return analogies;
}

function decideAction(plan, usable, sourceBacktracking) {
  const taskType = plan.task_type;
  if (taskType === "next_step") {
    return {
      answer_strategy: "answer_next_step_from_latest_task_state",
      next_action: "优先根据最新 task_state 给出下一步，并在执行后写入新的 next-step。",
      should_write_memory: true,
    };
  }
  if (taskType === "implementation_or_design" || taskType === "recall_planning") {
    return {
      answer_strategy: "explain_then_implement_small_step",
      next_action: "先说明采用的记忆依据和类比，再做最小可验证实现。",
      should_write_memory: true,
    };
  }
  if (sourceBacktracking.length) {
    return {
      answer_strategy: "use_summary_then_check_sources",
      next_action: "先回答摘要判断；若用户要求精确依据，展示或检查 source context。",
      should_write_memory: false,
    };
  }
  return {
    answer_strategy: usable.length ? "answer_with_relevant_memory" : "answer_from_current_context",
    next_action: usable.length ? "使用可用记忆作为软上下文回答。" : "当前召回不足，主要依赖当前上下文。",
    should_write_memory: false,
  };
}

function compactMemory(item) {
  const maxTextLength = Number(args["judge-text-max"] || 360);
  const text = item.memory.text || "";
  return {
    id: item.memory.id,
    target_kind: item.target.kind,
    type: item.memory.type,
    scope: item.memory.scope,
    status: item.memory.status || "active",
    score: Number(item.score.toFixed(3)),
    text: text.length > maxTextLength ? `${text.slice(0, maxTextLength)}…` : text,
    tags: item.memory.tags || [],
    has_source: Boolean(item.memory.source_span || (item.memory.source_events || []).length),
    source_events: item.memory.source_events || [],
    source_span: item.memory.source_span || null,
  };
}



function readJudgeJson() {
  const file = args["llm-json"] || args["judge-json"];
  if (!file) return null;
  if (file === "-") return parseJsonObject(readStdinIfPiped());
  return parseJsonObject(fs.readFileSync(file, "utf8"));
}

function runLlmJudge(prompt) {
  const command = args["llm-command"] || process.env.MEMORY_LLM_JUDGE_CMD;
  if (!command) return null;
  const result = cp.spawnSync(command, {
    input: prompt,
    shell: true,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `LLM judge command failed: ${command}`);
  }
  return parseJsonObject(result.stdout);
}

function maxPerRoleFor(plan, role) {
  if (plan.task_type === "next_step" && ["user_intent", "rules_and_constraints"].includes(role)) return 1;
  return Infinity;
}

function selectUsable(items, plan, maxItems) {
  const counts = new Map();
  const seenTopics = new Set();
  const selected = [];
  const skipped = [];
  for (const item of items) {
    const role = item.target.kind;
    const used = counts.get(role) || 0;
    const topic = recallRoleTopic(item);
    if (!seenTopics.has(topic) && used < maxPerRoleFor(plan, role) && selected.length < maxItems) {
      selected.push(item);
      seenTopics.add(topic);
      counts.set(role, used + 1);
    } else {
      skipped.push(item);
    }
  }
  return { selected, skipped: skipped.concat(items.slice(selected.length + skipped.length)) };
}

const planned = readInput();
const plan = planned.plan;
const flattened = planned.result_groups.flatMap((group) =>
  group.memories
    .filter((memory) => fitsRecallTarget(memory, group.target.kind, plan))
    .map((memory) => ({
      target: group.target,
      memory,
      score: scoreForRecallTarget(memory, group.target.kind, plan),
    })),
);
const ranked = uniqueBy(
  flattened.sort(compareRecallItemsForPlan(plan)),
  (item) => item.memory.id,
);
const selection = selectUsable(ranked, plan, Number(args.limit || 6));
const usable = selection.selected;
const ignored = selection.skipped.slice(0, Number(args["ignored-limit"] || 8));
const sourceBacktracking = usable
  .filter((item) => item.target.need_source_backtracking || item.memory.source_span || (item.memory.source_events || []).length)
  .slice(0, Number(args["source-limit"] || 3))
  .map((item) => ({
    memory_id: item.memory.id,
    reason: item.target.need_source_backtracking
      ? "该 recall target 明确需要回溯原文。"
      : "该记忆带 source_span/source_events，可用于验证细节。",
  }));

const ruleOutput = {
  query: plan.working_memory?.current_request || query,
  task_type: plan.task_type,
  working_memory: plan.working_memory,
  usable_memories: usable.map((item) => ({
    id: item.memory.id,
    role: item.target.kind,
    score: Number(item.score.toFixed(3)),
    text: item.memory.text,
    reason: reasonFor(item.memory, item.target.kind, plan),
  })),
  ignored_memories: ignored.map((item) => ({
    id: item.memory.id,
    role: item.target.kind,
    score: Number(item.score.toFixed(3)),
    text: item.memory.text,
    reason: ignoreReason(item.memory, item.target.kind),
  })),
  need_source_backtracking: sourceBacktracking,
  analogies: buildAnalogies(usable, plan),
  action_decision: decideAction(plan, usable, sourceBacktracking),
};

const judgeInput = makeJudgeInput({
  planned,
  request: plan.working_memory?.current_request || query,
  candidateMemories: selectUsable(ranked, planned.plan, Number(args["judge-candidates"] || 16)).selected.map(compactMemory),
});
const judgePrompt = makeJudgePrompt(judgeInput);

if (args["llm-prompt"]) {
  if (args.json) console.log(JSON.stringify({ judge_input: judgeInput, prompt: judgePrompt }, null, 2));
  else console.log(judgePrompt);
  process.exit(0);
}

let output = { ...ruleOutput, judge_mode: "rules" };
const providedJudge = readJudgeJson();
const commandJudge = !providedJudge && (args.llm || args["llm-command"] || process.env.MEMORY_LLM_JUDGE_CMD)
  ? runLlmJudge(judgePrompt)
  : null;
const llmJudge = providedJudge || commandJudge;
if (llmJudge) {
  const candidateIds = judgeInput.candidate_memories.map((memory) => memory.id);
  const judged = validateJudge(llmJudge, candidateIds);
  output = {
    query: ruleOutput.query,
    task_type: ruleOutput.task_type,
    working_memory: ruleOutput.working_memory,
    ...judged,
    judge_mode: providedJudge ? "provided_llm_json" : "command_llm_json",
    fallback_rules: args["include-fallback"] ? ruleOutput : undefined,
  };
} else if (args.llm) {
  output = {
    ...ruleOutput,
    judge_mode: "llm_prompt_required",
    judge_input: args["include-prompt"] ? judgeInput : undefined,
    llm_prompt: args["include-prompt"] ? judgePrompt : undefined,
    note: "No --llm-command or MEMORY_LLM_JUDGE_CMD was provided, so rules output is returned as fallback. Use --llm-prompt to get the prompt, or --llm-json <file> to merge a judge response.",
  };
}

if (args.json) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log("# Memory Interpretation\n");
  console.log(`task_type: ${output.task_type}`);
  console.log("\n## Usable memories");
  for (const item of output.usable_memories) {
    console.log(`- ${item.id} [${item.role}] score=${item.score}: ${item.reason}`);
    console.log(`  ${item.text}`);
  }
  console.log("\n## Analogies");
  for (const analogy of output.analogies) {
    console.log(`- ${analogy.from} → ${analogy.to}: ${analogy.mapping}`);
  }
  console.log("\n## Action decision");
  console.log(`${output.action_decision.answer_strategy}: ${output.action_decision.next_action}`);
}
