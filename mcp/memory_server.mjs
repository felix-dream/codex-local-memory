#!/usr/bin/env node
import cp from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

import { tools } from "./memory_tools_registry.mjs";

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function textContent(text) {
  return { content: [{ type: "text", text }] };
}

function runScript(script, args) {
  const result = cp.spawnSync(process.execPath, [`tools/${script}`, ...args], {
    cwd: rootDir,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || `Script failed: ${script}`).trim());
  }
  return result.stdout.trim();
}

function addFlag(argv, flag, value) {
  if (value === undefined || value === null || value === false) return;
  argv.push(flag);
  if (value !== true) argv.push(String(value));
}

function callTool(name, input = {}) {
  if (name === "memory_recall") {
    const argv = [input.query, "--limit", String(input.limit || 8)];
    addFlag(argv, "--scope", input.scope);
    addFlag(argv, "--tags", input.tags);
    if (input.reindex) argv.push("--reindex");
    if (input.filter_foreign_project) argv.push("--filter-foreign-project");
    if (input.json) argv.push("--json");
    return runScript("memory_recall.mjs", argv);
  }
  if (name === "memory_plan_recall") {
    const argv = [input.query];
    addFlag(argv, "--context", input.context);
    addFlag(argv, "--limit", input.limit);
    addFlag(argv, "--per-target", input.per_target);
    addFlag(argv, "--target-limit", input.target_limit);
    if (input.plan_only) argv.push("--plan-only");
    if (input.no_source) argv.push("--no-source");
    if (input.json) argv.push("--json");
    return runScript("memory_plan_recall.mjs", argv);
  }
  if (name === "memory_interpret_recall") {
    const argv = [input.query];
    addFlag(argv, "--context", input.context);
    addFlag(argv, "--limit", input.limit);
    addFlag(argv, "--ignored-limit", input.ignored_limit);
    addFlag(argv, "--source-limit", input.source_limit);
    addFlag(argv, "--per-target", input.per_target);
    addFlag(argv, "--llm-command", input.llm_command);
    addFlag(argv, "--llm-json", input.llm_json);
    if (input.no_source) argv.push("--no-source");
    if (input.llm) argv.push("--llm");
    if (input.llm_prompt) argv.push("--llm-prompt");
    if (input.include_prompt) argv.push("--include-prompt");
    if (input.include_fallback) argv.push("--include-fallback");
    if (input.json) argv.push("--json");
    return runScript("memory_interpret_recall.mjs", argv);
  }
  if (name === "memory_think") {
    const argv = [input.query];
    addFlag(argv, "--context", input.context);
    addFlag(argv, "--limit", input.limit);
    addFlag(argv, "--per-target", input.per_target);
    addFlag(argv, "--llm-command", input.llm_command);
    addFlag(argv, "--llm-json", input.llm_json);
    if (input.no_source) argv.push("--no-source");
    if (input.llm) argv.push("--llm");
    if (input.include_fallback) argv.push("--include-fallback");
    if (input.json) argv.push("--json");
    return runScript("memory_think.mjs", argv);
  }
  if (name === "memory_ingest_turn") {
    const argv = [];
    addFlag(argv, "--user", input.user);
    addFlag(argv, "--assistant", input.assistant);
    addFlag(argv, "--project", input.project);
    addFlag(argv, "--thread", input.thread);
    addFlag(argv, "--tags", input.tags);
    if (input.dry_run) argv.push("--dry-run");
    argv.push("--json");
    return runScript("memory_ingest_turn.mjs", argv);
  }
  if (name === "memory_audit") {
    const argv = [];
    addFlag(argv, "--stale-days", input.stale_days);
    addFlag(argv, "--confidence-threshold", input.confidence_threshold);
    addFlag(argv, "--duplicate-threshold", input.duplicate_threshold);
    if (input.json) argv.push("--json");
    return runScript("memory_audit.mjs", argv);
  }
  if (name === "memory_resolve") {
    const argv = [input.command, input.id];
    addFlag(argv, "--memory", input.memory);
    addFlag(argv, "--into", input.into);
    if (input.json) argv.push("--json");
    return runScript("memory_resolve.mjs", argv);
  }
  if (name === "memory_add") {
    const argv = ["--text", input.text, "--type", input.type || "fact", "--scope", input.scope || "global_user", "--json"];
    addFlag(argv, "--tags", input.tags);
    addFlag(argv, "--source", input.source);
    addFlag(argv, "--confidence", input.confidence);
    addFlag(argv, "--strength", input.strength);
    return runScript("memory_add.mjs", argv);
  }
  if (name === "memory_update") {
    const argv = [input.id, "--json"];
    addFlag(argv, "--text", input.text);
    addFlag(argv, "--type", input.type);
    addFlag(argv, "--scope", input.scope);
    addFlag(argv, "--tags", input.tags);
    addFlag(argv, "--status", input.status);
    addFlag(argv, "--confidence", input.confidence);
    addFlag(argv, "--strength", input.strength);
    return runScript("memory_update.mjs", argv);
  }
  if (name === "memory_normalize") {
    const argv = [input.text, "--json"];
    addFlag(argv, "--tags", input.tags);
    return runScript("memory_normalize.mjs", argv);
  }
  if (name === "memory_distill_span") {
    const argv = [];
    addFlag(argv, "--last", input.last);
    addFlag(argv, "--event-ids", input.event_ids);
    addFlag(argv, "--text", input.text);
    addFlag(argv, "--speaker", input.speaker);
    addFlag(argv, "--project", input.project);
    addFlag(argv, "--thread", input.thread);
    addFlag(argv, "--limit", input.limit);
    addFlag(argv, "--llm-command", input.llm_command);
    addFlag(argv, "--llm-json", input.llm_json);
    if (input.dry_run) argv.push("--dry-run");
    if (input.allow_duplicates) argv.push("--allow-duplicates");
    if (input.llm) argv.push("--llm");
    if (input.llm_prompt) argv.push("--llm-prompt");
    if (input.json) argv.push("--json");
    return runScript("memory_distill_span.mjs", argv);
  }
  if (name === "memory_show_source") {
    const argv = [input.id];
    if (input.json) argv.push("--json");
    return runScript("memory_show_source.mjs", argv);
  }
  if (name === "memory_find_context") {
    const argv = [input.query, "--limit", String(input.limit || 3), "--candidates", String(input.candidates || 12)];
    if (input.json) argv.push("--json");
    return runScript("memory_find_context.mjs", argv);
  }
  if (name === "memory_compact") {
    const argv = ["--ids", input.ids, "--text", input.text];
    addFlag(argv, "--tags", input.tags);
    addFlag(argv, "--type", input.type);
    addFlag(argv, "--scope", input.scope);
    if (input.keep_active) argv.push("--keep-active");
    if (input.dry_run) argv.push("--dry-run");
    if (input.json) argv.push("--json");
    return runScript("memory_compact.mjs", argv);
  }
  if (name === "memory_decay") {
    const argv = [];
    addFlag(argv, "--latest-task-keep", input.latest_task_keep);
    addFlag(argv, "--stale-task-days", input.stale_task_days);
    addFlag(argv, "--unused-days", input.unused_days);
    addFlag(argv, "--implementation-days", input.implementation_days);
    if (input.stale_superseded_tasks) argv.push("--stale-superseded-tasks");
    if (input.apply) argv.push("--apply");
    if (input.json) argv.push("--json");
    return runScript("memory_decay.mjs", argv);
  }
  if (name === "memory_repair_consistency") {
    const argv = [];
    if (input.apply) argv.push("--apply");
    if (input.json) argv.push("--json");
    if (input.no_reindex) argv.push("--no-reindex");
    return runScript("memory_repair_consistency.mjs", argv);
  }
  if (name === "memory_maintenance") {
    const argv = [];
    addFlag(argv, "--latest-task-keep", input.latest_task_keep);
    addFlag(argv, "--stale-task-days", input.stale_task_days);
    addFlag(argv, "--unused-days", input.unused_days);
    addFlag(argv, "--implementation-days", input.implementation_days);
    if (input.apply) argv.push("--apply");
    if (input.json) argv.push("--json");
    if (input.reindex) argv.push("--reindex");
    if (input.no_reindex) argv.push("--no-reindex");
    if (input.no_events) argv.push("--no-events");
    if (input.no_decay) argv.push("--no-decay");
    if (input.repair_consistency) argv.push("--repair-consistency");
    if (input.keep_task_history) argv.push("--keep-task-history");
    return runScript("memory_maintenance.mjs", argv);
  }
  if (name === "memory_llm_manual_judge") {
    const mode = input.mode || "judge";
    const argv = [mode];
    if (mode === "apply") addFlag(argv, "--bundle", input.bundle);
    else if (input.query) argv.push(input.query);
    addFlag(argv, "--text", input.text);
    addFlag(argv, "--last", input.last);
    addFlag(argv, "--event-ids", input.event_ids);
    addFlag(argv, "--out-dir", input.out_dir);
    addFlag(argv, "--context", input.context);
    addFlag(argv, "--limit", input.limit);
    addFlag(argv, "--per-target", input.per_target);
    addFlag(argv, "--project", input.project);
    addFlag(argv, "--thread", input.thread);
    if (input.json) argv.push("--json");
    return runScript("memory_llm_manual_judge.mjs", argv);
  }
  if (name === "memory_record_turn" || name === "memory_post_turn") {
    const argv = ["--json"];
    addFlag(argv, "--user", input.user);
    addFlag(argv, "--assistant", input.assistant);
    addFlag(argv, "--project", input.project);
    addFlag(argv, "--thread", input.thread);
    addFlag(argv, "--tags", input.tags);
    addFlag(argv, "--turn-id", input.turn_id);
    if (input.distill) argv.push("--distill");
    if (input.dry_run) argv.push("--dry-run");
    return runScript(name === "memory_record_turn" ? "memory_record_turn.mjs" : "memory_post_turn.mjs", argv);
  }
  throw new Error(`Unknown tool: ${name}`);
}

function handle(request) {
  const { id, method, params = {} } = request;
  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "local-memory", version: "0.1.0" },
        },
      };
    }
    if (method === "notifications/initialized") return null;
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools } };
    }
    if (method === "tools/call") {
      const output = callTool(params.name, params.arguments || {});
      return { jsonrpc: "2.0", id, result: textContent(output) };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (error) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: error.message },
    };
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch (error) {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: error.message } });
    return;
  }
  const response = handle(request);
  if (response) send(response);
});
