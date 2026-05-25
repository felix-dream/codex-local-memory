#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import {
  appendJsonl,
  eventsPath,
  inferMemoryClaim,
  inferProceduralPredicate,
  isProceduralMemoryText,
  makeId,
  memoriesPath,
  nowIso,
  parseArgs,
  readJsonl,
  scoreRecord,
  sourceSpanFromEvents,
  stripMemoryDirective,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const allEvents = readJsonl(eventsPath);
const last = Number(args.last || 20);
const eventIds = args["event-ids"] ? String(args["event-ids"]).split(",").map((id) => id.trim()).filter(Boolean) : [];
const providedText = args.text || "";
const providedEvent = providedText
  ? {
      id: makeId("evt"),
      type: "selected_context",
      speaker: args.speaker || "context",
      text: providedText,
      thread_id: args.thread || "local",
      project_id: args.project || "new-chat",
      tags: ["selected-context", "distill"],
      created_at: nowIso(),
    }
  : null;
const selectedEvents = providedEvent
  ? [providedEvent]
  : eventIds.length
  ? allEvents.filter((event) => eventIds.includes(event.id))
  : allEvents.slice(-last);

if (!selectedEvents.length) {
  console.error("No events selected.");
  process.exit(1);
}

const sourceSpan = sourceSpanFromEvents(selectedEvents);
const sourceEventIds = selectedEvents.map((event) => event.id);
const textBlob = selectedEvents.map((event) => `${event.speaker}: ${event.text}`).join("\n");
const existingMemories = readJsonl(memoriesPath).filter((memory) => memory.status === "active");

function cleanSentence(text) {
  return stripMemoryDirective(String(text || ""))
    .replace(/\s+/g, " ")
    .trim();
}

function candidateTexts() {
  const texts = [];
  for (const event of selectedEvents) {
    const text = cleanSentence(event.text);
    if (!text) continue;
    if (/^(好的|好|明白|收到|可以|ok|OK)[。.!！]*$/.test(text)) continue;
    if (event.speaker === "assistant" && text.length < 24) continue;
    if (event.speaker === "assistant" && /^(好的[，,。]\s*)?我会/.test(text)) continue;
    const important =
      /(建议|下一步|应该|关键|目标|问题|缺|已实现|新增|优化|总结|结论|不是.*而是|先.*再|记忆|source_events|source_span|回溯|重点|完整)/i.test(text) ||
      event.tags?.includes("next-step");
    if (important) texts.push(text);
  }

  if (/重点|完整|source_events|source_span|回溯|节省时间|算力/.test(textBlob)) {
    texts.push("local_memory 应从用户和助手双方对话中提取重点摘要，并通过 source_events / source_span 回溯完整原文；先快速回忆重点，再按需查看完整上下文，以节省时间和算力。");
  }
  if (/记忆内容没有标准化|类型\/范围分类偏粗|项目记忆和全局记忆|decay|压缩|FTS 语义/.test(textBlob)) {
    texts.push("local_memory 的已知改进点包括：记忆内容标准化不足、type/scope 分类偏粗、项目记忆和全局记忆偶尔混淆、长期维护缺 decay/压缩、FTS 语义召回能力有限。");
  }
  if (/llm|逻辑大脑|judge|usable|ignored|analogies|类比|该回忆|短时记忆|长记忆/i.test(textBlob)) {
    texts.push("procedural：设计 LLM-driven memory judge 时，应先生成 recall plan，再召回候选记忆，让 LLM 判断 usable/ignored、是否需要 source backtracking、可迁移类比和 action_decision；无 LLM 时保留 rules fallback。");
  }
  if (/procedural|流程|步骤|做法|验证方式|怎么做|如何|先.*再|dry-run|apply|audit|测试/i.test(textBlob)) {
    const proceduralSummary = proceduralSummaryFromEvents(selectedEvents);
    if (proceduralSummary) texts.push(proceduralSummary);
  }
  return [...new Set(texts)].slice(0, Number(args.limit || 8));
}

function proceduralSummaryFromEvents(events) {
  const userText = events.filter((event) => event.speaker === "user").map((event) => event.text).join(" ");
  const assistantText = events.filter((event) => event.speaker === "assistant").map((event) => event.text).join(" ");
  const topic = inferProceduralPredicate(`${userText}\n${assistantText}`).replace(/^procedure:/, "");
  if (topic === "general" || topic === "memory_distillation") return null;
  const steps = [];
  if (/回忆|recall|planner|plan_recall/i.test(assistantText + userText)) steps.push("先根据当前请求生成多路 recall target");
  if (/judge|usable|ignored|analogies|类比/i.test(assistantText + userText)) steps.push("再让 judge 判断 usable/ignored、source_backtracking、analogies 和 action_decision");
  if (/dry-run|preview|预览/i.test(assistantText + userText)) steps.push("高风险修改先 dry-run/preview");
  if (/apply|写入|实现|新增|修改/i.test(assistantText + userText)) steps.push("确认后做最小实现并写入");
  if (/audit|测试|验证|MCP|json/i.test(assistantText + userText)) steps.push("最后运行 JSON/MCP/audit 等验证");
  const finalSteps = steps.length ? steps : ["先明确目标", "再做最小实现", "最后运行相关验证"];
  if (finalSteps.length < 2) return null;
  return `procedural：处理 ${topic} 类任务时，${finalSteps.join("，")}。`;
}

function isCleanProceduralMemory(text) {
  const normalized = cleanSentence(text);
  if (!normalized.startsWith("procedural：")) return false;
  if (normalized.length > 220) return false;
  if (/已完成|改动在|验证结果|下一步可以|Duplicate:|Conflict:|SQLite:/i.test(normalized)) return false;
  return /处理|设计|改进|实现|修复|接入|排查/.test(normalized) && /先|再|最后|然后/.test(normalized);
}

function normalizeDistilledScope(inferred, text) {
  if (inferred.type === "procedural") return "current_project";
  if (inferred.scope === "global_user" && /local_memory|记忆|source_|FTS|decay|type\/scope/i.test(text)) {
    return "current_project";
  }
  return inferred.scope;
}

function normalizeDistillItem(item) {
  if (!item || typeof item !== "object") return null;
  const text = cleanSentence(item.text || item.memory || item.claim || "");
  if (!text) return null;
  const inferred = inferMemoryClaim(text, { tags: ["memory", "distilled", ...(item.tags || [])] });
  const requestedProcedural = item.type === "procedural" || inferred.type === "procedural" || isProceduralMemoryText(text);
  const procedural = requestedProcedural && isCleanProceduralMemory(text);
  if (requestedProcedural && !procedural && item.type === "procedural") return null;
  const type = procedural ? "procedural" : item.type && item.type !== "procedural" ? item.type : inferred.type === "fact" ? "insight" : inferred.type;
  return {
    text,
    type: type === "procedural" && !procedural ? "insight" : type,
    scope: item.scope || normalizeDistilledScope(inferred, text),
    tags: [...new Set([...(item.tags || []), ...(procedural ? ["procedural"] : [])])],
    confidence: Number(item.confidence ?? (procedural ? 0.84 : 0.82)),
    strength: Number(item.strength ?? 0.72),
  };
}

function claimForType(text, type, tags = []) {
  if (type === "procedural") return inferMemoryClaim(text, { tags: ["memory", "distilled", "procedural", ...tags] });
  const inferred = inferMemoryClaim(text, { tags: ["memory", "distilled", ...tags].filter((tag) => tag !== "procedural") });
  if (inferred.type !== "procedural") return inferred;
  const scope = /local_memory|memory_|mcp|sqlite|fts|jsonl|cli|本项目|这个项目|当前项目|AGENTS|规则|约定|测试命令|部署|架构|依赖|脚本|工具/i.test(text)
    ? "current_project"
    : "global_user";
  const subject = scope === "current_project" ? "local_memory" : "user";
  const normalized = cleanSentence(text);
  const predicate =
    scope === "current_project"
      ? `project_rule:${String(inferred.predicate || "summary").replace(/^procedure:/, "")}`
      : "fact";
  return {
    ...inferred,
    normalized_text: normalized,
    type,
    scope,
    subject,
    predicate,
    value: normalized,
    claim_key: `${scope}:${type}:${subject}:${predicate}`,
  };
}

const distillSchema = {
  memories: [
    {
      type: "project_rule | procedural | task_state | insight | preference | fact",
      scope: "current_project | global_user | session",
      text: "Clean long-term memory text. Use procedural：... for reusable workflows.",
      tags: ["memory", "procedural"],
      confidence: 0.0,
      strength: 0.0,
      reason: "Why this should be remembered.",
    },
  ],
};

function makeDistillInput() {
  return {
    instruction:
      "You are a memory distiller for a Codex local memory system. Extract only durable, useful memories from the selected user/assistant events. Prefer clean summaries over raw transcript. Include procedural memories when the conversation contains reusable workflow, debugging, implementation, verification, or decision patterns. Return JSON only.",
    schema: distillSchema,
    source_span: sourceSpan,
    events: selectedEvents.map((event) => ({
      id: event.id,
      speaker: event.speaker,
      text: event.text,
      tags: event.tags || [],
      created_at: event.created_at,
    })),
  };
}

function makeDistillPrompt(input) {
  return [
    input.instruction,
    "",
    "Rules:",
    "- Do not store secrets, tokens, credentials, or sensitive personal data.",
    "- Do not store trivial acknowledgements.",
    "- For procedural memory, write a reusable workflow beginning with `procedural：`.",
    "- Keep each memory short but specific.",
    "- Return JSON only. Do not wrap in markdown.",
    "",
    "JSON schema:",
    JSON.stringify(input.schema, null, 2),
    "",
    "Selected events:",
    JSON.stringify({ source_span: input.source_span, events: input.events }, null, 2),
  ].join("\n");
}

function parseJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) throw new Error("Empty LLM distiller output");
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("LLM distiller output did not contain a JSON object");
    return JSON.parse(match[0]);
  }
}

function readLlmMemories() {
  const file = args["llm-json"] || args["distill-json"];
  if (!file) return null;
  const parsed = parseJsonObject(file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8"));
  return Array.isArray(parsed.memories) ? parsed.memories.map(normalizeDistillItem).filter(Boolean) : [];
}

function runLlmDistiller(prompt) {
  const command = args["llm-command"] || process.env.MEMORY_LLM_DISTILL_CMD;
  if (!command) return null;
  const result = cp.spawnSync(command, {
    input: prompt,
    shell: true,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `LLM distiller command failed: ${command}`);
  }
  const parsed = parseJsonObject(result.stdout);
  return Array.isArray(parsed.memories) ? parsed.memories.map(normalizeDistillItem).filter(Boolean) : [];
}

const distillInput = makeDistillInput();
const distillPrompt = makeDistillPrompt(distillInput);

if (args["llm-prompt"]) {
  if (args.json) console.log(JSON.stringify({ distill_input: distillInput, prompt: distillPrompt }, null, 2));
  else console.log(distillPrompt);
  process.exit(0);
}

const seenKeys = new Set(
  existingMemories
    .map((memory) => `${memory.claim_key || inferMemoryClaim(memory.text || "", { tags: memory.tags || [] }).claim_key}:${memory.polarity ?? true}`)
);

const llmMemories = readLlmMemories() || (args.llm || args["llm-command"] || process.env.MEMORY_LLM_DISTILL_CMD
  ? runLlmDistiller(distillPrompt)
  : null);
const distillItems = llmMemories || candidateTexts().map((text) => normalizeDistillItem({ text })).filter(Boolean);
const distillMode = llmMemories ? "llm_json" : args.llm ? "rules_fallback_no_llm_command" : "rules";

const distilled = distillItems.map((item) => {
  const text = item.text;
  const inferred = inferMemoryClaim(text, { tags: ["memory", "distilled", ...(item.tags || [])] });
  const procedural = (item.type === "procedural" || inferred.type === "procedural" || isProceduralMemoryText(text)) && isCleanProceduralMemory(text);
  const type = procedural ? "procedural" : item.type && item.type !== "procedural" ? item.type : inferred.type === "fact" ? "insight" : inferred.type;
  const finalType = type === "procedural" && !procedural ? "insight" : type;
  const finalClaim = claimForType(text, finalType, item.tags || []);
  return {
    id: makeId("mem"),
    type: finalType,
    scope: item.scope || normalizeDistilledScope(finalClaim, text),
    text: finalClaim.normalized_text,
    source_text: text,
    claim_key: finalClaim.claim_key,
    subject: finalClaim.subject,
    predicate: finalClaim.predicate,
    value: finalClaim.value,
    polarity: finalClaim.polarity,
    tags: [...new Set(["memory", "distilled", "conversation-span", ...(item.tags || []), ...(procedural ? ["procedural"] : [])])],
    source: llmMemories ? "llm_distilled_span" : "distilled_span",
    confidence: item.confidence ?? 0.82,
    strength: item.strength ?? 0.7,
    status: "active",
    source_events: sourceEventIds,
    source_span: sourceSpan,
    evidence_count: selectedEvents.length,
    recall_strategy: procedural ? "procedure_first_then_analogy" : "summary_first_then_source",
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}).filter((memory) => {
  const key = `${memory.claim_key}:${memory.polarity}`;
  if (args["allow-duplicates"]) return true;
  if (seenKeys.has(key)) return false;
  const nearDuplicate = existingMemories.some((existing) => {
    if (existing.status !== "active") return false;
    if (existing.subject && existing.predicate && existing.subject === memory.subject && existing.predicate === memory.predicate) return true;
    return scoreRecord(existing, memory.text) >= 0.78;
  });
  if (nearDuplicate) return false;
  seenKeys.add(key);
  return true;
});

if (args["dry-run"]) {
  console.log(JSON.stringify({ source_span: sourceSpan, distill_mode: distillMode, memories: distilled }, null, 2));
  process.exit(0);
}

if (providedEvent) appendJsonl(eventsPath, providedEvent);
for (const memory of distilled) appendJsonl(memoriesPath, memory);
cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdio: "pipe",
});

if (args.json) {
  console.log(JSON.stringify({ source_span: sourceSpan, distill_mode: distillMode, memories: distilled }, null, 2));
} else {
  console.log(`distilled ${distilled.length} memories from ${selectedEvents.length} events mode=${distillMode}`);
  for (const memory of distilled) console.log(`${memory.id} [${memory.scope}/${memory.type}] ${memory.text}`);
}
