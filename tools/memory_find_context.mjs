#!/usr/bin/env node
import cp from "node:child_process";
import { parseArgs } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");
const limit = Number(args.limit || 3);
const candidateLimit = Number(args.candidates || Math.max(limit * 4, 12));

if (!query) {
  console.error("Usage: node tools/memory_find_context.mjs \"question or topic\" --limit 3");
  process.exit(1);
}

function run(script, argv) {
  return cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

const recallRaw = run("memory_recall.mjs", [query, "--limit", String(candidateLimit), "--json"]);
const recalled = recallRaw ? JSON.parse(recallRaw) : [];
const withContext = recalled
  .filter((item) => item.source_span || (item.source_events || []).length)
  .slice(0, limit);
const selected = withContext.length ? withContext : recalled.slice(0, limit);

const contexts = selected.map((memory) => {
  let source = "";
  try {
    source = run("memory_show_source.mjs", [memory.id]);
  } catch (error) {
    source = `(source unavailable: ${error.message})`;
  }
  return { memory, source };
});

if (args.json) {
  console.log(JSON.stringify({ query, contexts }, null, 2));
} else {
  console.log(`# Memory Context Search\n`);
  console.log(`query: ${query}\n`);
  if (!contexts.length) {
    console.log("No relevant memory context found.");
  }
  for (const { memory, source } of contexts) {
    const score = Number(memory.recall_score ?? memory.score ?? 0).toFixed(3);
    console.log(`## ${memory.id} score=${score}`);
    console.log(`${memory.type || "memory"} [${memory.scope || "unknown"}]: ${memory.text}\n`);
    console.log(source);
    console.log("\n---\n");
  }
}
