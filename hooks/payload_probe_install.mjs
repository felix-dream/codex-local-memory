#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const hooksPath = path.join(os.homedir(), ".codex", "hooks.json");
const command = `node ${path.join(path.dirname(new URL(import.meta.url).pathname), "payload_probe.mjs")}`;
const raw = fs.readFileSync(hooksPath, "utf8");
const config = JSON.parse(raw);
config.hooks ||= {};
config.hooks.Stop ||= [];

const exists = config.hooks.Stop.some((entry) =>
  (entry.hooks || []).some((hook) => hook.command === command),
);

if (exists) {
  console.log("payload probe already installed");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backup = `${hooksPath}.pre-local-memory-payload-probe-${stamp}.bak`;
fs.copyFileSync(hooksPath, backup);

config.hooks.Stop.push({
  matcher: "*",
  hooks: [
    {
      type: "command",
      command,
    },
  ],
});

fs.writeFileSync(hooksPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`backup=${backup}`);
console.log("installed payload probe on Stop hook");
