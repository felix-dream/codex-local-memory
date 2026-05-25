# Local Memory Store

This directory stores the local natural-memory MVP for Codex.

- `events.jsonl`: raw utterances and task events.
- `candidates.jsonl`: extracted candidate memories waiting for consolidation.
- `memories.jsonl`: active long-term memories used for retrieval.
- `memory.sqlite`: generated SQLite FTS5 index. Rebuild with `node tools/memory_reindex_sqlite.mjs`.

Current user instructions override memory. Memory is soft context, not a rule source.
