#!/usr/bin/env node
import cp from "node:child_process";
import { parseArgs } from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const apply = Boolean(args.apply);
const json = Boolean(args.json);

function run(script, argv = [], options = {}) {
  const output = cp.execFileSync(process.execPath, [`tools/${script}`, ...argv], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (options.json) return JSON.parse(output);
  return output.trim();
}

function addFlag(argv, flag, value) {
  if (value === undefined || value === null || value === false) return;
  argv.push(flag);
  if (value !== true) argv.push(String(value));
}

function audit(label) {
  const argv = ["--json"];
  addFlag(argv, "--stale-days", args["stale-days"]);
  addFlag(argv, "--confidence-threshold", args["confidence-threshold"]);
  addFlag(argv, "--duplicate-threshold", args["duplicate-threshold"]);
  return { label, report: run("memory_audit.mjs", argv, { json: true }) };
}

function decay() {
  if (args["no-decay"]) return null;
  const argv = ["--json"];
  addFlag(argv, "--latest-task-keep", args["latest-task-keep"]);
  addFlag(argv, "--stale-task-days", args["stale-task-days"]);
  addFlag(argv, "--unused-days", args["unused-days"]);
  addFlag(argv, "--implementation-days", args["implementation-days"]);
  if (!args["keep-task-history"]) argv.push("--stale-superseded-tasks");
  if (apply) argv.push("--apply", "--no-reindex");
  return run("memory_decay.mjs", argv, { json: true });
}

function repairConsistency() {
  if (!args["repair-consistency"]) return null;
  const argv = ["--json"];
  if (apply) argv.push("--apply", "--no-reindex");
  return run("memory_repair_consistency.mjs", argv, { json: true });
}

function reindex() {
  if (args["no-reindex"]) return null;
  if (!apply && !args.reindex) return null;
  const argv = ["--json"];
  if (!args["no-events"]) argv.push("--events");
  return run("memory_reindex_sqlite.mjs", argv, { json: true });
}

const before = audit("before");
const decayReport = decay();
const repairReport = repairConsistency();
const reindexReport = reindex();
const after = apply || reindexReport || repairReport ? audit("after") : null;

const summary = {
  applied: apply,
  reindexed: Boolean(reindexReport),
  decay_actions: decayReport?.action_count ?? 0,
  decay_stale: decayReport?.stale_count ?? 0,
  decay_decayed: decayReport?.decayed_count ?? 0,
  consistency_repair_actions: repairReport?.action_count ?? 0,
  duplicates: (after || before).report.duplicates.length,
  conflicts: (after || before).report.conflicts.length,
  blocked: (after || before).report.blocked.length,
  consistency_issues: (after || before).report.consistency?.length ?? 0,
  sqlite_ok: Boolean((after || before).report.sqlite?.exists && !(after || before).report.sqlite?.needsReindex),
};

const output = {
  summary,
  before: before.report,
  decay: decayReport,
  repair_consistency: repairReport,
  reindex: reindexReport,
  after: after?.report ?? null,
};

if (json) {
  console.log(JSON.stringify(output, null, 2));
} else {
  console.log(`## Memory Maintenance ${apply ? "(applied)" : "(dry-run)"}`);
  console.log(
    `decay_actions=${summary.decay_actions}, stale=${summary.decay_stale}, decayed=${summary.decay_decayed}, ` +
      `consistency_repair_actions=${summary.consistency_repair_actions}, ` +
      `reindexed=${summary.reindexed}, sqlite_ok=${summary.sqlite_ok}`,
  );
  console.log(
    `duplicates=${summary.duplicates}, conflicts=${summary.conflicts}, blocked=${summary.blocked}, ` +
      `consistency_issues=${summary.consistency_issues}`,
  );
  if (decayReport?.actions?.length) {
    console.log("\n### Decay actions");
    for (const action of decayReport.actions) {
      const status = action.old_status === action.new_status ? action.new_status : `${action.old_status}→${action.new_status}`;
      console.log(`- ${action.id} ${status} strength=${action.old_strength}→${action.new_strength} reasons=${action.reasons.join(",")}`);
      console.log(`  ${action.text}`);
    }
  } else if (!args["no-decay"]) {
    console.log("\n### Decay actions\n- None");
  }
  if (repairReport) {
    console.log("\n### Consistency repair actions");
    if (!repairReport.actions.length) console.log("- None");
    for (const action of repairReport.actions) {
      console.log(`- ${action.id} ${action.issue}`);
      console.log(`  claim_key: ${action.old.claim_key || ""} -> ${action.patch.claim_key || ""}`);
    }
  }
  if (!apply) {
    console.log("\nDry-run only. Run with `--apply` to write decay/stale changes and reindex.");
    if (args.reindex) console.log("Note: `--reindex` was requested, so SQLite reindex was written even without `--apply`.");
  }
}
