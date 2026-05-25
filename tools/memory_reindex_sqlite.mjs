#!/usr/bin/env node
import cp from "node:child_process";
import fs from "node:fs";
import {
  eventsPath,
  memoriesPath,
  parseArgs,
  readJsonl,
  searchableText,
  sqlitePath,
} from "../lib/memory_lib.mjs";

const args = parseArgs(process.argv.slice(2));

function sqlString(value) {
  if (value === undefined || value === null) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlNumber(value, fallback) {
  const number = Number(value ?? fallback);
  return Number.isFinite(number) ? String(number) : String(fallback);
}

function recordRows() {
  const memories = readJsonl(memoriesPath)
    .filter((memory) => (memory.status || "active") === "active")
    .map((memory) => ({
      ...memory,
      kind: "memory",
      search_text: searchableText(memory),
    }));
  const events = readJsonl(eventsPath).map((event) => ({
    id: event.id,
    kind: "event",
    type: event.type || "utterance",
    scope: event.project_id || "event",
    text: event.text,
    tags: event.tags || [],
    status: "active",
    confidence: 0.6,
    strength: 0.3,
    source: event.speaker,
    created_at: event.created_at,
    updated_at: event.created_at,
    search_text: searchableText({
      ...event,
      scope: event.project_id || "event",
      tags: [event.speaker, ...(event.tags || [])],
    }),
  }));
  return Boolean(args.events) ? memories.concat(events) : memories;
}

const rows = recordRows();
const sql = [
  "PRAGMA journal_mode=WAL;",
  "DROP TABLE IF EXISTS records;",
  "DROP TABLE IF EXISTS memory_fts;",
  `CREATE TABLE records (
    rowid INTEGER PRIMARY KEY,
    id TEXT UNIQUE NOT NULL,
    kind TEXT NOT NULL,
    type TEXT,
    scope TEXT,
    text TEXT,
    tags TEXT,
    status TEXT,
    confidence REAL,
    strength REAL,
    source TEXT,
    created_at TEXT,
    updated_at TEXT
  );`,
  "CREATE VIRTUAL TABLE memory_fts USING fts5(id UNINDEXED, kind UNINDEXED, type, scope, text, tags, tokenize='unicode61');",
];

rows.forEach((row, index) => {
  const rowid = index + 1;
  const tags = Array.isArray(row.tags) ? row.tags.join(",") : String(row.tags || "");
  sql.push(
    `INSERT INTO records(rowid,id,kind,type,scope,text,tags,status,confidence,strength,source,created_at,updated_at) VALUES (` +
      [
        rowid,
        sqlString(row.id),
        sqlString(row.kind),
        sqlString(row.type),
        sqlString(row.scope),
        sqlString(row.text),
        sqlString(tags),
        sqlString(row.status || "active"),
        sqlNumber(row.confidence, 0.7),
        sqlNumber(row.strength, 0.5),
        sqlString(row.source),
        sqlString(row.created_at),
        sqlString(row.updated_at),
      ].join(",") +
      ");",
  );
  sql.push(
    `INSERT INTO memory_fts(rowid,id,kind,type,scope,text,tags) VALUES (` +
      [
        rowid,
        sqlString(row.id),
        sqlString(row.kind),
        sqlString(row.type),
        sqlString(row.scope),
        sqlString(row.search_text || row.text),
        sqlString(tags),
      ].join(",") +
      ");",
  );
});

const sqlPath = `${sqlitePath}.reindex.sql`;
fs.writeFileSync(sqlPath, `${sql.join("\n")}\n`);
cp.execFileSync("sqlite3", [sqlitePath, `.read ${sqlPath}`], { stdio: "pipe" });
fs.rmSync(sqlPath, { force: true });

if (args.json) {
  console.log(JSON.stringify({ sqlitePath, indexed: rows.length }, null, 2));
} else {
  console.log(`Indexed ${rows.length} records into ${sqlitePath}`);
}
