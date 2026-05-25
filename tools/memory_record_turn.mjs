#!/usr/bin/env node
import {
  appendJsonl,
  eventsPath,
  makeId,
  nowIso,
  parseArgs,
  readJsonl,
  readStdinIfPiped,
  splitList,
  sourceSpanFromEvents,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
let userText = args.user || "";
let assistantText = args.assistant || "";

if (!userText && !assistantText) {
  const stdin = readStdinIfPiped();
  if (stdin) {
    try {
      const parsed = JSON.parse(stdin);
      userText = parsed.user || parsed.user_text || "";
      assistantText = parsed.assistant || parsed.assistant_text || "";
    } catch {
      userText = stdin;
    }
  }
}

if (!userText && !assistantText) {
  console.error("Usage: node tools/memory_record_turn.mjs --user \"...\" --assistant \"...\"");
  process.exit(1);
}

const turnId = args["turn-id"] || makeId("turn");
const threadId = args.thread || args["thread-id"] || "local";
const projectId = args.project || args["project-id"] || "new-chat";
const tags = splitList(args.tags);
const existingEvents = readJsonl(eventsPath).filter(
  (event) => event.type === "turn_utterance" && event.turn_id === turnId,
);

function eventFor(speaker, text) {
  return {
    id: makeId("evt"),
    type: "turn_utterance",
    turn_id: turnId,
    speaker,
    text,
    thread_id: threadId,
    project_id: projectId,
    tags,
    created_at: nowIso(),
  };
}

let events = [];
let skippedExisting = false;
if (existingEvents.length && !args["allow-duplicate-turn"]) {
  events = existingEvents;
  skippedExisting = true;
} else {
  if (userText) events.push(eventFor("user", userText));
  if (assistantText) events.push(eventFor("assistant", assistantText));
}

if (!args["dry-run"] && !skippedExisting) {
  for (const event of events) appendJsonl(eventsPath, event);
}

const result = {
  dry_run: Boolean(args["dry-run"]),
  skipped_existing: skippedExisting,
  turn_id: turnId,
  events,
  source_span: sourceSpanFromEvents(events),
};

if (args.json) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`recorded turn ${turnId} with ${events.length} events`);
  for (const event of events) console.log(`${event.id} ${event.speaker}: ${event.text.slice(0, 120)}`);
}
