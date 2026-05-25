#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const hooksPath = path.join(os.homedir(), ".codex", "hooks.json");
const probeCommand = `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "payload_probe.mjs")}`;
const memoryCommand = `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "local_memory_post_turn.mjs")} --distill`;

const raw = fs.readFileSync(hooksPath, "utf8");
const config = JSON.parse(raw);
config.hooks ||= {};
config.hooks.Stop ||= [];

for (const hookName of Object.keys(config.hooks)) {
  config.hooks[hookName] = (config.hooks[hookName] || [])
    .map((entry) => ({
      ...entry,
      hooks: (entry.hooks || []).filter((hook) => hook.command !== probeCommand),
    }))
    .filter((entry) => (entry.hooks || []).length > 0);
}

const exists = config.hooks.Stop.some((entry) =>
  (entry.hooks || []).some((hook) => hook.command === memoryCommand),
);

if (!exists) {
  config.hooks.Stop.push({
    matcher: "*",
    hooks: [
      {
        type: "command",
        command: memoryCommand,
      },
    ],
  });
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backup = `${hooksPath}.pre-local-memory-real-hook-${stamp}.bak`;
fs.copyFileSync(hooksPath, backup);
fs.writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`backup=${backup}`);
console.log("installed local memory Stop hook and removed payload probe");
