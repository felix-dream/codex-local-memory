#!/usr/bin/env node
import {
  eventsPath,
  memoriesPath,
  parseArgs,
  printResult,
  readJsonl,
  scoreRecord,
  splitList,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");
const limit = Number(args.limit || 8);
const scopes = splitList(args.scope || args.scopes);

if (!query) {
  console.error("Usage: node tools/memory_search.mjs \"current task summary\" --limit 8");
  process.exit(1);
}

const memories = readJsonl(memoriesPath)
  .filter((item) => item.status !== "deleted")
  .filter((item) => !scopes.length || scopes.includes(item.scope));

const records = Boolean(args.events)
  ? memories.concat(readJsonl(eventsPath).map((event) => ({ ...event, scope: event.project_id || "event" })))
  : memories;

const results = records
  .map((record) => ({ ...record, score: scoreRecord(record, query, { scopes }) }))
  .filter((record) => record.score > 0)
  .sort((a, b) => b.score - a.score)
  .slice(0, limit);

printResult(results, Boolean(args.json));
