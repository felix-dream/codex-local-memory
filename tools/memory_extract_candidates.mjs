#!/usr/bin/env node
import {
  appendJsonl,
  candidatesPath,
  eventsPath,
  makeId,
  nowIso,
  parseArgs,
  printResult,
  readJsonl,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const limit = Number(args.limit || 20);
const events = readJsonl(eventsPath).slice(-limit);

function candidateFromEvent(event) {
  if (event.speaker !== "user") return null;
  const text = event.text.trim();
  const explicit = /(记住|以后都|以后请|我的偏好|我喜欢|我不喜欢|prefer|remember|always|never)/i.test(text);
  const projectRule = /(本项目|这个项目|AGENTS|规则|约定|测试命令|部署|架构)/i.test(text);
  if (!explicit && !projectRule) return null;

  let type = "fact";
  if (/(偏好|喜欢|不喜欢|prefer)/i.test(text)) type = "preference";
  if (projectRule) type = "project_rule";

  return {
    id: makeId("cand"),
    type,
    scope: projectRule ? "current_project" : "global_user",
    claim: text,
    source_events: [event.id],
    confidence: explicit ? 0.85 : 0.65,
    status: "pending",
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

const existingEventIds = new Set(
  readJsonl(candidatesPath).flatMap((candidate) => candidate.source_events || []),
);

const candidates = events
  .filter((event) => !existingEventIds.has(event.id))
  .map(candidateFromEvent)
  .filter(Boolean);

for (const candidate of candidates) appendJsonl(candidatesPath, candidate);
printResult(candidates, Boolean(args.json));
