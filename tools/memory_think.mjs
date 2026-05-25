#!/usr/bin/env node
import cp from "node:child_process";
import { parseArgs } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");

if (!query) {
  console.error("Usage: node tools/memory_think.mjs \"current user request\" [--json]");
  process.exit(1);
}

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

const argv = [query, "--json"];
if (args.context) argv.push("--context", args.context);
if (args.limit) argv.push("--limit", args.limit);
if (args["per-target"]) argv.push("--per-target", args["per-target"]);
if (args["no-source"]) argv.push("--no-source");
if (args.llm) argv.push("--llm");
if (args["llm-command"]) argv.push("--llm-command", args["llm-command"]);
if (args["llm-json"]) argv.push("--llm-json", args["llm-json"]);
if (args["include-fallback"]) argv.push("--include-fallback");

const interpreted = JSON.parse(run("memory_interpret_recall.mjs", argv));

function byRole(role) {
  return (interpreted.usable_memories || []).filter((item) => item.role === role).slice(0, 3);
}

function compact(items) {
  return items.map((item) => ({ id: item.id, score: item.score, text: item.text }));
}

const workingMemory = {
  request: interpreted.query,
  task_type: interpreted.task_type,
  current_project_state: compact([...byRole("task_state"), ...byRole("current_project_state")]),
  user_intent: compact(byRole("user_intent")),
  rules_and_constraints: compact(byRole("rules_and_constraints")),
  procedural_or_analogy_hints: compact([...byRole("procedural_memory"), ...byRole("analogy_memory"), ...byRole("memory_policy")]),
  need_source_backtracking: interpreted.need_source_backtracking || [],
  analogies: interpreted.analogies || [],
  suggested_action: interpreted.action_decision,
  judge_mode: interpreted.judge_mode,
};

if (args.json) {
  console.log(JSON.stringify(workingMemory, null, 2));
} else {
  console.log("# Working Memory\n");
  console.log(`task_type: ${workingMemory.task_type}`);
  console.log(`judge_mode: ${workingMemory.judge_mode}`);
  console.log("\n## Current project state");
  for (const item of workingMemory.current_project_state) console.log(`- ${item.text}`);
  console.log("\n## User intent");
  for (const item of workingMemory.user_intent) console.log(`- ${item.text}`);
  console.log("\n## Rules and constraints");
  for (const item of workingMemory.rules_and_constraints) console.log(`- ${item.text}`);
  console.log("\n## Procedural / analogy hints");
  for (const item of workingMemory.procedural_or_analogy_hints) console.log(`- ${item.text}`);
  console.log("\n## Need source backtracking");
  for (const item of workingMemory.need_source_backtracking) console.log(`- ${item.memory_id}: ${item.reason}`);
  console.log("\n## Suggested action");
  console.log(`${workingMemory.suggested_action.answer_strategy}: ${workingMemory.suggested_action.next_action}`);
}
