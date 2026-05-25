#!/usr/bin/env node
import {
  appendJsonl,
  eventsPath,
  makeId,
  nowIso,
  parseArgs,
  printResult,
  readStdinIfPiped,
  splitList,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const text = args.text || args._.join(" ") || readStdinIfPiped();

if (!text) {
  console.error("Usage: node tools/memory_record.mjs --speaker user --text \"...\"");
  process.exit(1);
}

const event = {
  id: makeId("evt"),
  type: args.type || "utterance",
  speaker: args.speaker || "user",
  text,
  thread_id: args["thread-id"] || args.thread || "local",
  project_id: args["project-id"] || args.project || "new-chat",
  tags: splitList(args.tags),
  created_at: nowIso(),
};

appendJsonl(eventsPath, event);
printResult(event, Boolean(args.json));
