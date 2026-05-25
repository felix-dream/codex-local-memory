#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { parseArgs } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const user = args.user;
const assistant = args.assistant;

function run(script, scriptArgs) {
  const result = spawnSync(process.execPath, [`tools/${script}`, ...scriptArgs], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    process.exit(result.status || 1);
  }
  process.stdout.write(result.stdout);
}

if (!user && !assistant) {
  console.error("Usage: node tools/memory_remember_turn.mjs --user \"...\" --assistant \"...\"");
  process.exit(1);
}

if (user) run("memory_record.mjs", ["--speaker", "user", "--text", user]);
if (assistant) run("memory_record.mjs", ["--speaker", "assistant", "--text", assistant]);
run("memory_extract_candidates.mjs", ["--limit", "8"]);
run("memory_consolidate.mjs", ["--threshold", "0.85"]);
