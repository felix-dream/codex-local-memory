#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import {
  parseArgs,
  printResult,
  sqlitePath,
  splitList,
  tokenize,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));
const query = args.query || args._.join(" ");
const limit = Number(args.limit || 8);
const scopes = splitList(args.scope || args.scopes);

if (!query) {
  console.error("Usage: node tools/memory_search_fts.mjs \"current task summary\" --limit 8");
  process.exit(1);
}

if (!fs.existsSync(sqlitePath) || args.reindex) {
  cp.execFileSync(process.execPath, ["tools/memory_reindex_sqlite.mjs", ...(args.events ? ["--events"] : [])], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
}

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function ftsPhrase(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

const terms = tokenize(query).slice(0, 24);
if (!terms.length) {
  printResult([], Boolean(args.json));
  process.exit(0);
}

const match = terms.map(ftsPhrase).join(" OR ");
const scopeClause = scopes.length ? `AND r.scope IN (${scopes.map(sqlString).join(",")})` : "";
const kindClause = args.events ? "" : "AND r.kind = 'memory'";

const sql = `
SELECT
  r.id,
  r.kind,
  r.type,
  r.scope,
  r.text,
  r.tags,
  r.status,
  r.confidence,
  r.strength,
  r.source,
  r.created_at,
  r.updated_at,
  bm25(memory_fts) AS bm25
FROM memory_fts
JOIN records r ON r.rowid = memory_fts.rowid
WHERE memory_fts MATCH ${sqlString(match)}
  AND COALESCE(r.status, 'active') = 'active'
  ${kindClause}
  ${scopeClause}
ORDER BY bm25 ASC
LIMIT ${Number.isFinite(limit) ? limit : 8};
`;

const output = cp.execFileSync("sqlite3", ["-json", sqlitePath, sql], { encoding: "utf8" }).trim();
const rows = output ? JSON.parse(output) : [];
const results = rows.map((row) => ({
  ...row,
  tags: row.tags ? String(row.tags).split(",").filter(Boolean) : [],
  score: 1 / (1 + Math.abs(Number(row.bm25 || 0))),
}));

printResult(results, Boolean(args.json));
