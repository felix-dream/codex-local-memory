#!/usr/bin/env node
import { candidatesPath, eventsPath, memoriesPath, parseArgs, readJsonl } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const id = args.id || args._[0];

if (!id) {
  console.error("Usage: node tools/memory_show_source.mjs <memory_or_candidate_id>");
  process.exit(1);
}

const memories = readJsonl(memoriesPath);
const candidates = readJsonl(candidatesPath);
const events = readJsonl(eventsPath);
const record = memories.find((item) => item.id === id) || candidates.find((item) => item.id === id);

if (!record) {
  console.error(`No memory or candidate found with id ${id}`);
  process.exit(1);
}

function eventsForRecord(item) {
  if (item.source_span?.start_event_id && item.source_span?.end_event_id) {
    const start = events.findIndex((event) => event.id === item.source_span.start_event_id);
    const end = events.findIndex((event) => event.id === item.source_span.end_event_id);
    if (start >= 0 && end >= start) return events.slice(start, end + 1);
  }
  const ids = new Set(item.source_events || []);
  return events.filter((event) => ids.has(event.id));
}

const sourceEvents = eventsForRecord(record);

if (args.json) {
  console.log(JSON.stringify({ record, events: sourceEvents }, null, 2));
} else {
  console.log(`# Source for ${record.id}\n`);
  console.log(`${record.type || "record"} [${record.scope || "unknown"}]: ${record.text || record.claim}\n`);
  if (record.source_span) console.log(`span: ${record.source_span.start_event_id} → ${record.source_span.end_event_id}\n`);
  if (record.source_events?.length) console.log(`source_events: ${record.source_events.join(", ")}\n`);
  if (!sourceEvents.length) {
    console.log("(No source events found.)");
  } else {
    for (const event of sourceEvents) {
      console.log(`## ${event.speaker} ${event.id} ${event.created_at}`);
      console.log(event.text);
      console.log("");
    }
  }
}
