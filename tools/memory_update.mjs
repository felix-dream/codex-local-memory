#!/usr/bin/env node
import cp from "node:child_process";
import { memoriesPath, parseArgs, printResult, splitList, updateById } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const id = args.id || args._[0];

if (!id) {
  console.error("Usage: node tools/memory_update.mjs <memory_id> --text \"...\" --status active");
  process.exit(1);
}

const patch = {};
for (const key of ["text", "type", "scope", "source", "status"]) {
  if (args[key] !== undefined) patch[key] = args[key];
}
if (args.tags !== undefined) patch.tags = splitList(args.tags);
if (args.confidence !== undefined) patch.confidence = Number(args.confidence);
if (args.strength !== undefined) patch.strength = Number(args.strength);

if (!Object.keys(patch).length) {
  console.error("Nothing to update. Pass --text, --status, --confidence, --strength, --tags, --type, or --scope.");
  process.exit(1);
}

const updated = updateById(memoriesPath, id, patch);
if (!args["no-reindex"]) {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", "--events"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
}
printResult(updated, Boolean(args.json));
