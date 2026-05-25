#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const hooksPath = path.join(os.homedir(), ".codex", "hooks.json");
const command = `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "payload_probe.mjs")}`;
const raw = fs.readFileSync(hooksPath, "utf8");
const config = JSON.parse(raw);
const before = JSON.stringify(config);

for (const hookName of Object.keys(config.hooks || {})) {
  config.hooks[hookName] = (config.hooks[hookName] || [])
    .map((entry) => ({
      ...entry,
      hooks: (entry.hooks || []).filter((hook) => hook.command !== command),
    }))
    .filter((entry) => (entry.hooks || []).length > 0);
}

if (JSON.stringify(config) === before) {
  console.log("payload probe not installed");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backup = `${hooksPath}.pre-local-memory-payload-probe-uninstall-${stamp}.bak`;
fs.copyFileSync(hooksPath, backup);
fs.writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`backup=${backup}`);
console.log("uninstalled payload probe");
