export const DEFAULT_CURRENT_PROJECT_ID = "new-chat";

export const FOREIGN_PROJECT_FALLBACK_PATTERN =
  /Cocos|cocos|Zombie|zombie|塔防|僵尸|主城|Weapon Parts|Research Data|localhost:8091|smoke_home|ZombieBase|v2\.\d|游戏/;

export const LOCAL_MEMORY_PATTERN = /local_memory|memory_|\.memory|MCP|SQLite|FTS|JSONL|source_events|source_span/;

export function sourceProjectId(record) {
  if (record?.source_span?.project_id) return record.source_span.project_id;
  if (Array.isArray(record?.source_spans)) {
    const span = record.source_spans.find((item) => item?.project_id);
    if (span) return span.project_id;
  }
  if (record?.project_id) return record.project_id;
  return "";
}

export function isForeignProjectMemory(record, options = {}) {
  const currentProjectId = options.currentProjectId || DEFAULT_CURRENT_PROJECT_ID;
  const projectId = sourceProjectId(record);
  if (projectId) return projectId !== currentProjectId;
  const text = record?.text || "";
  if (LOCAL_MEMORY_PATTERN.test(text)) return false;
  const pattern = options.fallbackPattern || FOREIGN_PROJECT_FALLBACK_PATTERN;
  return pattern.test(text);
}

export function allowCrossProjectRole(role) {
  return ["analogy_memory", "procedural_memory"].includes(role);
}

export function allowCrossProjectTarget(target) {
  return allowCrossProjectRole(target?.kind || target);
}
