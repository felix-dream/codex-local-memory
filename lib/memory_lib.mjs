import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const rootDir = path.resolve(__dirname, "..");
export const memoryDir = path.join(rootDir, ".memory");
export const eventsPath = path.join(memoryDir, "events.jsonl");
export const memoriesPath = path.join(memoryDir, "memories.jsonl");
export const candidatesPath = path.join(memoryDir, "candidates.jsonl");
export const sqlitePath = path.join(memoryDir, "memory.sqlite");

export function ensureMemoryFiles() {
  fs.mkdirSync(memoryDir, { recursive: true });
  for (const file of [eventsPath, memoriesPath, candidatesPath]) {
    if (!fs.existsSync(file)) fs.writeFileSync(file, "");
  }
}

export function nowIso() {
  return new Date().toISOString();
}

export function makeId(prefix) {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${stamp}_${random}`;
}

export function readJsonl(file) {
  ensureMemoryFiles();
  const raw = fs.readFileSync(file, "utf8").trim();
  if (!raw) return [];
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`Invalid JSONL in ${file}:${index + 1}: ${error.message}`);
      }
    });
}

export function appendJsonl(file, item) {
  ensureMemoryFiles();
  fs.appendFileSync(file, `${JSON.stringify(item)}\n`);
}

export function rewriteJsonl(file, items) {
  ensureMemoryFiles();
  fs.writeFileSync(file, items.map((item) => JSON.stringify(item)).join("\n") + (items.length ? "\n" : ""));
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export function readStdinIfPiped() {
  if (process.stdin.isTTY) return "";
  try {
    return fs.readFileSync(0, "utf8").trim();
  } catch (error) {
    if (error.code === "EAGAIN") return "";
    throw error;
  }
}

export function splitList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return String(value)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function normalizeText(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const parts = normalized.split(/\s+/).filter(Boolean);
  const cjk = [...normalized.matchAll(/[\p{Script=Han}]{2,}/gu)]
    .flatMap((match) => {
      const s = match[0];
      const grams = [];
      for (let i = 0; i < s.length - 1; i += 1) grams.push(s.slice(i, i + 2));
      return grams;
    });
  return [...new Set([...parts, ...cjk])];
}

export function searchableText(record) {
  const base = [
    record.text,
    record.claim,
    record.normalized_text,
    record.claim_key,
    record.subject,
    record.predicate,
    record.summary,
    record.type,
    record.scope,
    ...(record.tags || []),
  ].join(" ");
  return `${base} ${tokenize(base).join(" ")}`.trim();
}

export function sourceSpanFromEvents(events) {
  const clean = events.filter(Boolean);
  if (!clean.length) return null;
  return {
    thread_id: clean[0].thread_id || "local",
    project_id: clean[0].project_id || "new-chat",
    start_event_id: clean[0].id,
    end_event_id: clean[clean.length - 1].id,
    event_count: clean.length,
    started_at: clean[0].created_at,
    ended_at: clean[clean.length - 1].created_at,
  };
}

export function stripMemoryDirective(text) {
  return String(text || "")
    .trim()
    .replace(/^(记住|请记住|remember)\s*[：:，,]?\s*/i, "")
    .replace(/^(以后都|以后请|以后回答|以后)\s*[：:，,]?\s*/i, "")
    .trim();
}

export function isProceduralMemoryText(text) {
  return /流程|步骤|做法|方法|策略|套路|经验|验证|排查|调试|实现.*时|修复.*时|接入.*时|遇到.*先|先.*再|应该先|如何|怎么做|workflow|procedure|playbook|runbook|debug|verify/i.test(
    String(text || ""),
  );
}

export function inferProceduralPredicate(text) {
  const normalized = normalizeText(text);
  const lower = String(text || "").toLowerCase();
  const script = lower.match(/memory_[a-z_]+\.mjs/)?.[0];
  if (script) return `procedure:${script}`;
  if (/(hook|payload|stop hook|transcript_path|last_assistant_message)/i.test(text)) return "procedure:hook_debugging";
  if (/(recall|回忆|召回|plan_recall|interpret_recall|judge|类比)/i.test(text)) return "procedure:memory_recall_reasoning";
  if (/(distill|distiller|提炼|摘要|summary)/i.test(text)) return "procedure:memory_distillation";
  if (/(decay|stale|降权|维护|遗忘)/i.test(text)) return "procedure:memory_maintenance";
  if (/(mcp|server|tools\/list|tools\/call)/i.test(text)) return "procedure:mcp_integration";
  if (/(test|测试|验证|audit|dry-run|dry run)/i.test(text)) return "procedure:verification";
  return `procedure:${tokenize(normalized).slice(0, 4).join("_") || "general"}`;
}

export function inferMemoryClaim(text, options = {}) {
  const sourceText = String(text || "").trim();
  const normalizedText = stripMemoryDirective(sourceText);
  const haystack = `${sourceText} ${normalizedText} ${(options.tags || []).join(" ")}`;
  const lower = haystack.toLowerCase();

  const projectLike = /(local_memory|memory_|mcp|sqlite|fts|jsonl|cli|procedural|procedure|playbook|runbook|本项目|这个项目|当前项目|AGENTS|规则|约定|测试命令|部署|架构|依赖|脚本|工具|下一步|优化)/i.test(haystack);
  let scope = projectLike ? "current_project" : "global_user";
  let type = projectLike ? "project_rule" : "fact";
  let subject = scope === "current_project" ? "local_memory" : "user";
  let predicate = "fact";
  let value = normalizedText;
  let polarity = true;

  if (/^(next-step|下一步|TODO|todo)|^(next-step|下一步|TODO|todo)[：:]/i.test(normalizedText) && projectLike) {
    type = "task_state";
    scope = "current_project";
    subject = "local_memory";
    const script = lower.match(/memory_[a-z_]+\.mjs/)?.[0];
    predicate = script ? `task_state:${script}` : "next_optimization_step";
    value = normalizedText;
    polarity = true;
  } else if (/(主人)/.test(haystack)) {
    type = "relationship";
    scope = "global_user";
    subject = "user";
    predicate = "is_owner_of_assistant";
    polarity = !/(不是|不再是|并非|not)/i.test(haystack);
    value = polarity ? "owner" : "not_owner";
  } else if (/(回答|中文|英文|简洁|直接|少废话|啰嗦|详细|prefer)/i.test(haystack) && !projectLike) {
    type = "preference";
    subject = "user";
    if (/(中文|英文|language)/i.test(haystack)) {
      predicate = "response_language";
      value = /英文/i.test(haystack) ? "english" : "chinese";
      polarity = !/(不要|不再|别|never|not)/i.test(haystack);
    } else {
      predicate = "response_style";
      value = /(简洁|直接|少废话)/i.test(haystack) ? "concise_direct" : normalizedText;
      polarity = !/(不要|不再|别|never|not)/i.test(haystack);
    }
  } else if (isProceduralMemoryText(haystack) && projectLike) {
    type = "procedural";
    scope = "current_project";
    subject = "local_memory";
    predicate = inferProceduralPredicate(haystack);
    value = normalizedText;
    polarity = true;
  } else if (/(下一步|先做|而不是先做|优化)/i.test(haystack) && projectLike) {
    type = "project_rule";
    subject = "local_memory";
    predicate = "next_optimization_step";
    value = normalizedText;
    polarity = true;
  } else if (projectLike) {
    type = "project_rule";
    subject = "local_memory";
    predicate =
      lower.match(/memory_[a-z_]+\.mjs/)?.[0] ||
      (/(stop hook|hook|turn logging|last_assistant_message|transcript_path|distill-auto|post_turn|自动 turn logging|自动写入|原文写入 events)/i.test(
        haystack,
      )
        ? "turn_logging_hook"
        : null) ||
      (/(jsonl|cli|外部依赖|dependency)/i.test(haystack) ? "storage_policy" : null) ||
      (/(config\.toml|接入|mcp server|mcp 配置)/i.test(haystack) ? "mcp_config" : null) ||
      (/(下一步|先做|优化)/i.test(haystack) ? "next_optimization_step" : null) ||
      `project_rule:${tokenize(normalizedText).slice(0, 4).join("_")}`;
    value = normalizedText;
  }

  const explicitCorrection = /(纠正|改成|改为|以后不要|不再是|不是你的主人|instead|change to|rather than)/i.test(haystack);
  const correction = explicitCorrection && !/(而不是先做|不是先做|rather than first)/i.test(haystack);
  const claimKey = `${scope}:${type}:${subject}:${predicate}`;

  return {
    normalized_text: normalizedText || sourceText,
    type,
    scope,
    subject,
    predicate,
    value,
    polarity,
    correction,
    claim_key: claimKey,
  };
}

export function scoreRecord(record, query, options = {}) {
  const qTokens = tokenize(query);
  if (!qTokens.length) return 0;

  const haystack = [
    record.text,
    record.claim,
    record.summary,
    record.type,
    record.scope,
    ...(record.tags || []),
  ].join(" ");
  const h = normalizeText(haystack);
  const hTokens = new Set(tokenize(haystack));

  let hits = 0;
  for (const token of qTokens) {
    if (hTokens.has(token) || h.includes(token)) hits += 1;
  }

  const textScore = hits / qTokens.length;
  const confidence = Number(record.confidence ?? 0.7);
  const strength = Number(record.strength ?? 0.5);
  const statusPenalty = record.status && record.status !== "active" && record.status !== "pending" ? 0.2 : 1;
  const scopeBoost = options.scopes?.includes(record.scope) ? 0.15 : 0;
  return (textScore * 0.7 + confidence * 0.15 + strength * 0.15 + scopeBoost) * statusPenalty;
}

export function updateById(file, id, patch) {
  const items = readJsonl(file);
  let found = false;
  const updated = items.map((item) => {
    if (item.id !== id) return item;
    found = true;
    return { ...item, ...patch, updated_at: nowIso() };
  });
  if (!found) throw new Error(`No record found with id ${id}`);
  rewriteJsonl(file, updated);
  return updated.find((item) => item.id === id);
}

export function printResult(value, json = false) {
  if (json) {
    console.log(JSON.stringify(value, null, 2));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const score = item.score == null ? "" : ` score=${item.score.toFixed(3)}`;
      console.log(`${item.id || "(no id)"}${score} [${item.scope || item.type || "record"}] ${item.text || item.claim || ""}`);
    }
    return;
  }
  console.log(JSON.stringify(value, null, 2));
}
