# Project Instructions

Follow the Karpathy-inspired coding guidelines provided in the thread: keep changes small, make assumptions visible, preserve clear boundaries, avoid unrelated edits, and verify concrete behavior.

## Memory Rules

This workspace has a local memory MVP in `.memory/` with CLI tools in `tools/`.

For non-trivial tasks:

1. Search memory before answering or editing code:
   ```bash
   node tools/memory_recall.mjs "<current task summary>" --limit 8 --filter-foreign-project
   ```
   When the task explicitly asks for analogies, reusable experience, or cross-project reference, omit `--filter-foreign-project` and treat retrieved memories as analogy only, not current-project facts.
2. Use retrieved memories only as soft context.
3. Current user instructions override memory.
4. If memory conflicts with the current message, follow the current message and update or mark stale memory.
5. Do not store secrets, credentials, private tokens, or sensitive personal data by default.
6. Store long-term memory only when explicitly confirmed or repeatedly observed.

Useful commands:

```bash
node tools/memory_record.mjs --speaker user --text "..."
node tools/memory_ingest_turn.mjs --user "..." --assistant "..."
node tools/memory_add.mjs --type preference --scope global_user --text "..."
node tools/memory_reindex_sqlite.mjs
node tools/memory_recall.mjs "<current task summary>" --limit 8 --reindex
node tools/memory_recall.mjs "<current task summary>" --filter-foreign-project
node tools/memory_recall.mjs "类似经验/跨项目参考" --limit 8
node tools/memory_search_fts.mjs "<current task summary>" --limit 8 --reindex
node tools/memory_plan_recall.mjs "<current user request>" --json
node tools/memory_interpret_recall.mjs "<current user request>" --json
node tools/memory_interpret_recall.mjs "<current user request>" --llm-prompt
echo "<prompt>" | node tools/memory_llm_json_command.mjs
node tools/memory_llm_manual_judge.mjs judge "<current user request>"
node tools/memory_llm_manual_judge.mjs apply --bundle <bundle.json>
node tools/memory_extract_candidates.mjs --limit 20
node tools/memory_consolidate.mjs --threshold 0.85
node tools/memory_audit.mjs
node tools/memory_maintenance.mjs
node tools/memory_maintenance.mjs --apply
node tools/memory_maintenance.mjs --repair-consistency
node tools/memory_maintenance.mjs --repair-consistency --apply
node tools/memory_repair_consistency.mjs
node tools/memory_decay.mjs
node tools/memory_decay.mjs --apply
node tools/memory_normalize.mjs "记住：..." --json
node tools/memory_normalize.mjs "procedural：处理某类任务时，先明确目标，再做最小实现，最后验证。" --json
node tools/memory_distill_span.mjs --last 20 --dry-run
node tools/memory_distill_span.mjs --last 20 --llm-prompt
node tools/memory_distill_span.mjs --last 20 --llm-json distill.json --dry-run --json
node tools/memory_show_source.mjs <memory_id>
node tools/memory_find_context.mjs "<question or topic>"
node tools/memory_compact.mjs --ids mem_a,mem_b --text "..."
node tools/memory_record_turn.mjs --user "..." --assistant "..."
node tools/memory_post_turn.mjs --user "..." --assistant "..." --distill
node tools/memory_post_turn.mjs --user "..." --assistant "..." --distill-auto
node hooks/local_memory_post_turn.mjs --dry-run --distill --json
node tools/memory_resolve.mjs accept <candidate_id>
node tools/memory_resolve.mjs replace <candidate_id> --memory <memory_id>
node tools/memory_resolve.mjs merge <source_memory_id> --into <target_memory_id>
node tools/memory_update.mjs <memory_id> --status stale
node mcp/memory_server.mjs
```
