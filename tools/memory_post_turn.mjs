#!/usr/bin/env node
import cp from "node:child_process";
import { parseArgs, readStdinIfPiped } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
let userText = args.user || "";
let assistantText = args.assistant || "";

if (!userText && !assistantText) {
  const stdin = readStdinIfPiped();
  if (stdin) {
    const parsed = JSON.parse(stdin);
    userText = parsed.user || parsed.user_text || "";
    assistantText = parsed.assistant || parsed.assistant_text || "";
  }
}

if (!userText && !assistantText) {
  console.error("Usage: node tools/memory_post_turn.mjs --user \"...\" --assistant \"...\" [--distill]");
  process.exit(1);
}

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

const recordArgs = ["--json"];
for (const [flag, value] of [
  ["--user", userText],
  ["--assistant", assistantText],
  ["--thread", args.thread],
  ["--project", args.project],
  ["--tags", args.tags],
  ["--turn-id", args["turn-id"]],
]) {
  if (value) recordArgs.push(flag, String(value));
}
if (args["dry-run"]) recordArgs.push("--dry-run");

const record = JSON.parse(run("memory_record_turn.mjs", recordArgs));
const result = { record };

function shouldDistillTurn() {
  if (args.distill && !args["distill-auto"]) return true;
  const text = `${userText}\n${assistantText}`;
  return /(记住|总结|结论|下一步|TODO|todo|已实现|新增|修复|关键|目标|问题|缺|优化|决策|应该|source_events|source_span|回溯|完整原文|上下文|memory_|local_memory)/i.test(text);
}

const shouldDistill = shouldDistillTurn();
if (record.skipped_existing) {
  result.distill_skipped = "turn_already_recorded";
} else if ((args.distill || args["distill-auto"]) && args["dry-run"]) {
  result.distill_would_run = shouldDistill;
} else if ((args.distill || args["distill-auto"]) && shouldDistill) {
  const eventIds = record.events.map((event) => event.id).join(",");
  const distillArgs = ["--event-ids", eventIds, "--json"];
  if (args["allow-duplicates"]) distillArgs.push("--allow-duplicates");
  result.distill = JSON.parse(run("memory_distill_span.mjs", distillArgs));
} else if (args["distill-auto"]) {
  result.distill_skipped = "auto_filter_no_important_signal";
}

if (!args["dry-run"]) {
  run("memory_reindex_sqlite.mjs", ["--events"]);
  result.reindexed = true;
}

if (args.json) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`post_turn recorded ${record.events.length} events`);
  if (result.distill) console.log(`distilled ${result.distill.memories.length} memories`);
}
