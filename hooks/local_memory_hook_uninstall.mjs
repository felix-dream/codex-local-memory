#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const hooksPath = path.join(os.homedir(), ".codex", "hooks.json");
const memoryCommand = `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "local_memory_post_turn.mjs")} --distill`;
const raw = fs.readFileSync(hooksPath, "utf8");
const config = JSON.parse(raw);
let changed = false;

for (const hookName of Object.keys(config.hooks || {})) {
  const next = (config.hooks[hookName] || [])
    .map((entry) => {
      const hooks = (entry.hooks || []).filter((hook) => hook.command !== memoryCommand);
      if (hooks.length !== (entry.hooks || []).length) changed = true;
      return { ...entry, hooks };
    })
    .filter((entry) => (entry.hooks || []).length > 0);
  config.hooks[hookName] = next;
}

if (!changed) {
  console.log("local memory hook not installed");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backup = `${hooksPath}.pre-local-memory-real-hook-uninstall-${stamp}.bak`;
fs.copyFileSync(hooksPath, backup);
fs.writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`backup=${backup}`);
console.log("uninstalled local memory Stop hook");
