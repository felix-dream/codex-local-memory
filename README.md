# Codex Local Memory

A local, inspectable, human-like memory layer for Codex-style coding agents.

This project is an experimental memory system focused on Codex workflows rather than a generic hosted memory service. It records raw conversation events, distills important long-term memories, recalls typed memory before answering, and can backtrack from summaries to original source events when details matter.

## Goals

- Keep raw episodic conversation history locally.
- Distill important user intent, task state, project rules, procedures, and analogy memories.
- Recall summaries first, then inspect source context only when needed.
- Support Codex through CLI tools and an MCP server.
- Keep memory transparent, auditable, and repairable.

## Features

- JSONL event and memory storage.
- SQLite FTS search index.
- Typed memories: `task_state`, `current_project_state`, `user_intent`, `rules_and_constraints`, `procedural`, `analogy_memory`.
- Source backtracking through `source_events` and `source_span`.
- Recall planning and interpretation.
- Optional LLM judge JSON workflow.
- Maintenance tools for audit, decay, compaction, repair, and reindexing.
- MCP server wrapper for Codex/tool integrations.

## Repository Layout

```text
.memory/                  Runtime memory directory. Real data is ignored by git.
hooks/                    Optional Codex hook helpers.
lib/                      Shared memory modules.
mcp/                      Local MCP server and tool registry.
tools/                    CLI memory tools.
docs/                     Design and iteration notes.
AGENTS.md                 Agent instructions for this workspace.
MEMORY.md                 Detailed command/workflow reference.
```

## Quick Start

Requirements:

- Node.js with ESM support.
- `sqlite3` CLI available on PATH for SQLite index operations.

Run a basic syntax check:

```bash
node --check tools/memory_recall.mjs
node --check tools/memory_think.mjs
node --check mcp/memory_server.mjs
```

Initialize or rebuild the SQLite index:

```bash
node tools/memory_reindex_sqlite.mjs
```

Add a manual memory:

```bash
node tools/memory_add.mjs --type project_rule --scope current_project --text "This project keeps memory data local." --json
```

Recall memory:

```bash
node tools/memory_recall.mjs "current task summary" --limit 8 --filter-foreign-project
```

Use the natural working-memory entry point:

```bash
node tools/memory_think.mjs "review the memory system code" --json
```

Audit memory health:

```bash
node tools/memory_audit.mjs
```

Run the MCP server:

```bash
node mcp/memory_server.mjs
```

## Important Privacy Note

The runtime `.memory/*.jsonl` and `.memory/*.sqlite*` files may contain raw user/assistant turns, local project details, absolute paths, and other sensitive context. They are intentionally ignored by git.

Before publishing a fork or package, verify that no real memory data, secrets, tokens, or private local paths are committed.

## Design Notes

See:

- [`MEMORY.md`](MEMORY.md)
- [`docs/natural-memory-iteration.md`](docs/natural-memory-iteration.md)
- [`mcp/README.md`](mcp/README.md)
- [`hooks/README.md`](hooks/README.md)

## Status

Experimental local MVP. APIs, schemas, and commands may change.

## License

MIT. See [`LICENSE`](LICENSE).
