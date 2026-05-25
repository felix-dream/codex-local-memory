#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const outDir = path.join(os.homedir(), ".codex", "local-memory-hook-payloads");
fs.mkdirSync(outDir, { recursive: true });

const raw = fs.readFileSync(0, "utf8");
let parsed = null;
try {
  parsed = raw.trim() ? JSON.parse(raw) : {};
} catch {
  parsed = { parse_error: true, raw };
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = path.join(outDir, `payload-${stamp}-${process.pid}.json`);
fs.writeFileSync(
  file,
  JSON.stringify(
    {
      captured_at: new Date().toISOString(),
      argv: process.argv.slice(2),
      env_hint: {
        cwd: process.cwd(),
        CODEX_HOME: process.env.CODEX_HOME,
      },
      payload: parsed,
      raw,
    },
    null,
    2,
  ),
);

if (process.argv.includes("--print-path")) console.log(file);
