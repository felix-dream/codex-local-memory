export const judgeSchema = {
  usable_memories: [
    {
      id: "mem_...",
      role: "design_principle | task_state | procedural_memory | user_preference | source_context | constraint | analogy_source",
      confidence: 0.0,
      reason: "Why this memory should influence the answer/action.",
    },
  ],
  ignored_memories: [
    {
      id: "mem_...",
      reason: "Why this memory should not influence the answer/action.",
    },
  ],
  need_source_backtracking: [
    {
      memory_id: "mem_...",
      reason: "Why the original source should be inspected before relying on this memory.",
    },
  ],
  analogies: [
    {
      from_memory_id: "mem_...",
      from: "Prior pattern/experience.",
      to: "Current task.",
      mapping: "How the prior pattern transfers to the current task.",
    },
  ],
  action_decision: {
    answer_strategy: "short snake_case strategy",
    next_action: "Concrete next action.",
    should_write_memory: true,
  },
};

export function makeJudgeInput({ planned, candidateMemories, request }) {
  return {
    instruction:
      "You are the memory judge for a Codex local memory system. Use logic, not keyword matching. Decide which memories are usable, which to ignore, whether to inspect original sources, what analogies transfer, and what action strategy to follow. Current user instructions override memory. Treat memory as soft context. Return JSON only, matching the schema.",
    schema: judgeSchema,
    request: request || planned.plan.working_memory?.current_request || "",
    task_type: planned.plan.task_type,
    working_memory: planned.plan.working_memory,
    recall_targets: planned.plan.recall_targets,
    candidate_memories: candidateMemories,
  };
}

export function makeJudgePrompt(judgeInput) {
  return [
    judgeInput.instruction,
    "",
    "Rules:",
    "- Use only memory ids present in candidate_memories.",
    "- Prefer recent active task_state for next-step questions.",
    "- Prefer memories with source links when factual precision matters.",
    "- Ignore stale, superseded, weak, or off-topic memories.",
    "- Create analogies only when a prior pattern genuinely transfers.",
    "- Return JSON only. Do not wrap in markdown.",
    "",
    "JSON schema:",
    JSON.stringify(judgeInput.schema, null, 2),
    "",
    "Judge input:",
    JSON.stringify(
      {
        request: judgeInput.request,
        task_type: judgeInput.task_type,
        working_memory: judgeInput.working_memory,
        recall_targets: judgeInput.recall_targets,
        candidate_memories: judgeInput.candidate_memories,
      },
      null,
      2,
    ),
  ].join("\n");
}

export function parseJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) throw new Error("Empty LLM judge output");
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM judge output did not contain a JSON object");
    return JSON.parse(match[0]);
  }
}

export function validateJudge(judge, candidateIds) {
  const ids = new Set(candidateIds);
  function filterById(items, key = "id") {
    return Array.isArray(items) ? items.filter((item) => item && ids.has(item[key])) : [];
  }
  const usable = filterById(judge.usable_memories);
  const ignored = filterById(judge.ignored_memories);
  const source = filterById(judge.need_source_backtracking, "memory_id");
  const analogies = Array.isArray(judge.analogies)
    ? judge.analogies.filter((item) => !item.from_memory_id || ids.has(item.from_memory_id))
    : [];
  const action = judge.action_decision && typeof judge.action_decision === "object" ? judge.action_decision : {};
  return {
    usable_memories: usable,
    ignored_memories: ignored,
    need_source_backtracking: source,
    analogies,
    action_decision: {
      answer_strategy: action.answer_strategy || "answer_with_llm_judged_memory",
      next_action: action.next_action || "Use the LLM-judged memories as soft context.",
      should_write_memory: Boolean(action.should_write_memory),
    },
  };
}
