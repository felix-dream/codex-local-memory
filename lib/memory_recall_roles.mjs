import { allowCrossProjectRole, allowCrossProjectTarget, isForeignProjectMemory } from "./memory_project_filter.mjs";

export function inferTaskType(text) {
  if (/下一步|继续|现在.*做|该做|next/i.test(text)) return "next_step";
  if (/逻辑大脑|短时记忆|长记忆|该回忆|回忆哪些|recall planner|planning/i.test(text)) return "recall_planning";
  if (/类似|类比|参考|有没有.*项目|开源|做法|对比/i.test(text)) return "analogy_or_comparison";
  if (/怎么做|实现|开发|写代码|修复|接入|设计|架构|方案|build|implement/i.test(text)) return "implementation_or_design";
  if (/为什么|原因|依据|source|原文|上下文|回忆|之前|当时/i.test(text)) return "source_context_question";
  if (/我|用户|偏好|主人|习惯|喜欢|以后/i.test(text)) return "user_preference";
  return "general";
}

export function addRecallTarget(targets, target) {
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

export function isToolRuleMemory(memory) {
  return /memory_(add|audit|decay|maintenance|resolve|reindex|recall|ingest|update|compact|distill|show_source|find_context)\.mjs/.test(
    memory.text || "",
  );
}

export function matchesRecallTarget(memory, target, plan = {}) {
  const text = memory.text || "";
  const tags = memory.tags || [];
  if (!allowCrossProjectTarget(target) && isForeignProjectMemory(memory)) return false;
  if (target.kind === "current_project_state") {
    if (memory.scope !== "current_project") return false;
    if (memory.type === "procedural" || tags.includes("procedural") || /^procedural：/.test(text)) return false;
    return /local_memory|memory_|SQLite|FTS|MCP|hook|events|JSONL|CLI|已实现|已新增|已接入|当前|阶段|默认写入|能力|维护方向/.test(text);
  }
  if (target.kind === "task_state") {
    return memory.type === "task_state" || memory.predicate === "next_optimization_step";
  }
  if (target.kind === "procedural_memory") {
    return memory.type === "procedural" && tags.includes("procedural");
  }
  if (target.kind === "user_intent") {
    if (memory.type === "task_state") return false;
    if (memory.scope === "global_user" && ["preference", "relationship"].includes(memory.type)) return true;
    return /用户(指出|目标|想|希望|偏好|要求)|自然记忆|人类.*记忆|逻辑大脑|短时记忆|长期记忆|原文写入|raw-events|context-compression/.test(text);
  }
  if (target.kind === "rules_and_constraints") {
    if (memory.type === "task_state" || memory.type === "procedural") return false;
    if (plan.task_type === "next_step" && isToolRuleMemory(memory)) return false;
    if (/规则|约束|必须|不要|不能|不引入|安全|小步|验证|当前指令|覆盖 memory/.test(text)) return true;
    if (isToolRuleMemory(memory) && plan.task_type !== "next_step") return true;
    return false;
  }
  if (target.kind === "analogy_memory") {
    if (memory.type === "task_state") return false;
    return isForeignProjectMemory(memory) || /类似|类比|参考|经验|做法|smoke|测试|验证|debug|排查|可迁移/.test(text);
  }
  return true;
}

export function fitsRecallTarget(memory, targetKind, plan = {}) {
  return matchesRecallTarget(memory, { kind: targetKind }, plan);
}

export function scoreForRecallTarget(memory, targetKind, plan = {}) {
  let score = Number(memory.planner_score ?? memory.recall_score ?? memory.score ?? 0);
  if (targetKind === "task_state" && memory.type === "task_state") score += 0.18;
  if (targetKind === "procedural_memory" && /步骤|验证|工具|实现|修复|接入|流程|策略|先.*再/.test(memory.text || "")) score += 0.14;
  if (targetKind === "memory_policy" && /自然记忆|逻辑大脑|短时|长期|回忆|source_span|source_events|类比/.test(memory.text || "")) score += 0.16;
  if (plan.task_type === "analogy_or_comparison" && targetKind === "analogy_memory") score += 0.35;
  if (plan.task_type === "analogy_or_comparison" && ["user_intent", "current_project_state", "rules_and_constraints"].includes(targetKind)) score -= 0.16;
  if (targetKind === "analogy_memory" && /类似|类比|架构|做法|经验|实现|维护|smoke|测试|验证/.test(memory.text || "")) score += 0.16;
  if (targetKind === "analogy_memory" && isForeignProjectMemory(memory)) score += 0.1;
  if (targetKind === "user_intent" && /用户(指出|目标|想|希望|偏好|要求)|自然记忆|人类.*记忆|逻辑大脑|原文写入/.test(memory.text || "")) score += 0.1;
  if (targetKind === "rules_and_constraints" && /规则|约束|必须|不要|不能|不引入|安全|小步|验证|当前指令/.test(memory.text || "")) score += 0.08;
  if (targetKind === "rules_and_constraints" && memory.type === "procedural") score -= 0.25;
  if (targetKind === "user_intent" && isToolRuleMemory(memory)) score -= 0.2;
  if (plan.task_type === "next_step" && ["user_intent", "rules_and_constraints"].includes(targetKind)) score -= 0.08;
  if (plan.task_type === "next_step" && memory.predicate === "next_optimization_step") score += 0.16;
  if (memory.status && memory.status !== "active") score -= 0.5;
  return score;
}

export function recallRoleTopic(item) {
  const role = item.target.kind;
  const memory = item.memory;
  const text = memory.text || "";
  if (role === "current_project_state") {
    if (/next-step|下一步|TODO|todo/.test(text) || memory.type === "task_state") return `${role}:task_state`;
    if (/hook|Stop hook|turn logging|post_turn|record_turn|events|source_events|source_span|raw-events|原文/.test(text)) {
      return `${role}:events_and_sources`;
    }
    if (/MCP|memory_server|tools\/list|tools\/call/i.test(text)) return `${role}:mcp`;
    if (/audit|resolve|candidate|conflict|duplicate|stale/i.test(text)) return `${role}:maintenance`;
    if (/memory_recall|FTS|SQLite|reindex|memory_search_fts|scope|tags|rerank|重排/i.test(text)) {
      return `${role}:search_and_ranking`;
    }
    return `${role}:${memory.predicate || memory.claim_key || memory.id}`;
  }
  if (role === "procedural_memory") return `${role}:${memory.predicate || memory.claim_key || memory.id}`;
  if (role === "user_intent") return `${role}:${memory.scope === "global_user" ? memory.claim_key || memory.id : "natural_memory_goal"}`;
  if (role === "rules_and_constraints") return `${role}:${memory.predicate || memory.claim_key || "constraint"}`;
  return `${role}:${memory.id}`;
}

export function roleRankForPlan(plan, role) {
  if (plan.task_type === "analogy_or_comparison") {
    if (role === "analogy_memory") return 0;
    if (role === "procedural_memory") return 1;
    if (role === "memory_policy") return 2;
    if (role === "user_intent") return 3;
    if (role === "current_project_state") return 4;
    if (role === "rules_and_constraints") return 5;
  }
  return 0;
}

export function compareRecallItemsForPlan(plan) {
  return (a, b) => {
    const roleDelta = roleRankForPlan(plan, a.target.kind) - roleRankForPlan(plan, b.target.kind);
    if (roleDelta) return roleDelta;
    return b.score - a.score;
  };
}

export { allowCrossProjectRole, allowCrossProjectTarget, isForeignProjectMemory };
