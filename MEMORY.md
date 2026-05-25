# Codex Natural Memory MVP

This workspace implements a small local memory mechanism with no external dependencies.

## Daily Use

### 1. Recall before non-trivial work

Use the simple recall path when you only need likely relevant memories:

```bash
node tools/memory_recall.mjs "当前任务描述" --limit 8
node tools/memory_recall.mjs "当前任务描述" --scope current_project,global_user --tags memory
node tools/memory_recall.mjs "当前任务描述" --filter-foreign-project
node tools/memory_recall.mjs "当前任务描述" --limit 8 --reindex
```

Use the natural-memory planning path when the answer/action depends on task state, procedures, user intent, source context, or analogies:

```bash
node tools/memory_plan_recall.mjs "当前用户请求" --json
node tools/memory_interpret_recall.mjs "当前用户请求" --json
```

Use LLM judge modes when a model should decide usable/ignored memories:

```bash
node tools/memory_interpret_recall.mjs "当前用户请求" --llm-prompt
node tools/memory_interpret_recall.mjs "当前用户请求" --llm-json judge.json --json
node tools/memory_llm_json_command.mjs
node tools/memory_llm_manual_judge.mjs judge "当前用户请求"
node tools/memory_llm_manual_judge.mjs apply --bundle /tmp/local-memory-manual-judge/manual_xxx.bundle.json
```

If memories were just added or updated outside the standard tools, rebuild the SQLite FTS index:

```bash
node tools/memory_reindex_sqlite.mjs
```

### 2. Record / ingest turns

```bash
node tools/memory_record_turn.mjs --user "..." --assistant "..."
node tools/memory_post_turn.mjs --user "..." --assistant "..." --distill
node tools/memory_post_turn.mjs --user "..." --assistant "..." --distill-auto
printf '%s\n' '{"user":"hello","assistant":"hi"}' | node hooks/local_memory_post_turn.mjs --dry-run --distill --json
```

Legacy simple utterance recorder:

```bash
node tools/memory_record.mjs --speaker user --text "以后回答我尽量用中文，直接一点。"
```

### 3. Add / update / resolve long-term memories

Add a confirmed long-term memory:

```bash
node tools/memory_add.mjs --type preference --scope global_user --text "用户偏好中文、直接、少废话的回答。" --source user_explicit
node tools/memory_add.mjs --text "procedural：处理某类任务时，先明确目标，再做最小实现，最后运行验证。" --tags procedural,memory
```

Update, stale, or resolve memories/candidates:

```bash
node tools/memory_update.mjs mem_xxx --status stale
node tools/memory_update.mjs mem_xxx --text "更新后的记忆内容"
node tools/memory_resolve.mjs accept cand_x
node tools/memory_resolve.mjs replace cand_x --memory mem_y
node tools/memory_resolve.mjs reject cand_x
node tools/memory_resolve.mjs stale mem_y
node tools/memory_resolve.mjs merge mem_old --into mem_kept
```

Older candidate pipeline:

```bash
node tools/memory_extract_candidates.mjs --limit 20
node tools/memory_consolidate.mjs --threshold 0.85
```

Write-guard ingest path:

```bash
node tools/memory_ingest_turn.mjs --user "记住我喜欢中文回答" --assistant "好的，我会记住。"
node tools/memory_ingest_turn.mjs --user "记住..." --assistant "好的。" --dry-run --json
```

### 4. Normalize, distill, and backtrack sources

```bash
node tools/memory_normalize.mjs "记住：我不是你的主人" --json
node tools/memory_distill_span.mjs --last 20 --dry-run
node tools/memory_distill_span.mjs --last 20 --llm-prompt
node tools/memory_distill_span.mjs --last 20 --llm-json distill.json --dry-run --json
node tools/memory_distill_span.mjs --last 20
node tools/memory_distill_span.mjs --text "选中的完整文本" --dry-run
node tools/memory_show_source.mjs mem_xxx
node tools/memory_find_context.mjs "为什么要做 memory_normalize"
node tools/memory_compact.mjs --ids mem_a,mem_b --text "合并后的概括记忆"
```

### 5. Audit / maintenance / repair

Audit is read-only:

```bash
node tools/memory_audit.mjs
node tools/memory_audit.mjs --json
```

Maintenance is dry-run by default:

```bash
node tools/memory_maintenance.mjs
node tools/memory_maintenance.mjs --apply
node tools/memory_maintenance.mjs --repair-consistency
node tools/memory_maintenance.mjs --repair-consistency --apply
```

Focused repair / decay commands:

```bash
node tools/memory_repair_consistency.mjs
node tools/memory_repair_consistency.mjs --apply
node tools/memory_decay.mjs
node tools/memory_decay.mjs --apply
node tools/memory_decay.mjs --stale-superseded-tasks --apply
```

## Manual Judge / Distill Roundtrip

Use this when you want the current Codex chat/model to do the LLM judgment or distillation, but you do not want to rely on `codex exec` or an API key.

### Judge current request

```bash
node tools/memory_llm_manual_judge.mjs judge "我现在该回忆哪些记忆？" --json > /tmp/memory_judge_bundle.json
```

The output contains:

- `prompt_file`: prompt for the current Codex chat/model.
- `answer_file`: where to save the JSON answer.
- `bundle_file`: file used by `apply`.
- `instruction_for_current_chat`: copy/paste instruction for the current chat.

Ask the current Codex chat/model to read `prompt_file` and write JSON to `answer_file`, then apply:

```bash
node tools/memory_llm_manual_judge.mjs apply --bundle "$(node -e "console.log(require('/tmp/memory_judge_bundle.json').bundle_file)")"
```

### Distill recent events

```bash
node tools/memory_llm_manual_judge.mjs distill --last 20 --json > /tmp/memory_distill_bundle.json
```

Ask the current Codex chat/model to fill the generated `answer_file`, then apply:

```bash
node tools/memory_llm_manual_judge.mjs apply --bundle "$(node -e "console.log(require('/tmp/memory_distill_bundle.json').bundle_file)")"
```

For a one-off selected text:

```bash
node tools/memory_llm_manual_judge.mjs distill --text "要提炼的上下文"
```

The non-JSON output prints a prompt preview and exact next-step commands.

Run the local MCP wrapper server:

```bash
node mcp/memory_server.mjs
```

See `mcp/README.md` for client configuration.

## Memory Rules

1. Current user instruction always overrides stored memory.
2. Search memory before non-trivial coding, architecture, product, or project-context work.
3. Treat retrieved memories as soft context.
4. Store long-term memory only when explicitly confirmed or repeatedly observed.
5. Keep source and scope visible: `global_user`, `current_project`, or `session`.
6. Do not store secrets, credentials, private tokens, or sensitive personal data by default.
7. If a new instruction conflicts with an old memory, update or mark the old memory stale instead of creating duplicate contradictory memories.

## Retrieval Backends

- `memory_recall.mjs`: preferred recall entrypoint. It searches SQLite FTS5 candidates, then reranks by scope, tags, confidence, strength, status, and recency.
  Use `--filter-foreign-project` when asking about local_memory/current-project state and you want to suppress obvious cross-project game/Cocos memories.
- `memory_plan_recall.mjs`: rule-based recall planner. It infers the current task type, builds multiple recall targets, executes recall, optionally backtracks sources, and returns a plan + interpreted memory set for LLM-driven reasoning.
- `memory_interpret_recall.mjs`: memory interpreter. It consumes a recall plan/result, selects usable memories, marks ignored memories, recommends source backtracking, builds analogy mappings, and returns an action decision. It supports rules fallback, `--llm-prompt`, `--llm-json <file>`, and optional `--llm-command` / `MEMORY_LLM_JUDGE_CMD` for an external JSON judge.
- `memory_search_fts.mjs`: preferred SQLite FTS5 retrieval. Low local resource usage, no external dependency, better ranking.
- `memory_search.mjs`: fallback JSONL keyword retrieval.
- `memory_reindex_sqlite.mjs`: rebuilds `.memory/memory.sqlite` from JSONL files.
- `memory_audit.mjs`: read-only health report for duplicates, conflicts, low confidence, stale memories, claim_key/type consistency issues, and SQLite index consistency.
- `memory_maintenance.mjs`: one-command maintenance wrapper. Dry-run by default; with `--apply`, runs decay/stale cleanup, optionally runs consistency repair with `--repair-consistency`, reindexes SQLite with events, then audits again.
- `memory_repair_consistency.mjs`: dry-run/apply repair for claim_key/type/predicate consistency issues reported by audit.
- `memory_decay.mjs`: conservative maintenance pass that lowers strength for superseded task/implementation memories and can mark old or explicitly superseded task state stale.
- `memory_resolve.mjs`: explicit candidate and memory resolution actions: accept, replace, reject, stale, and merge.
- `memory_normalize.mjs`: strips instruction prefixes and infers type, scope, claim key, subject, predicate, value, and polarity.
- `memory_distill_span.mjs`: extracts key memories from recent user/assistant events and stores `source_events` / `source_span` for backtracking. It can also distill `procedural` memories from workflow/verification language. Supports rules fallback, `--llm-prompt`, `--llm-json <file>`, and optional `--llm-command` / `MEMORY_LLM_DISTILL_CMD` for an external JSON distiller.
- `memory_show_source.mjs`: displays the original events behind a memory or candidate.
- `memory_find_context.mjs`: one-step context lookup: recall relevant memories, then expand their source events/spans.
- `memory_compact.mjs`: compacts same-topic memories into one summary and marks sources stale unless `--keep-active` is set.
- `memory_record_turn.mjs`: append raw user/assistant turn text to events without interpreting it.
- `memory_post_turn.mjs`: record a full turn and optionally distill that turn into summary memories; `--distill-auto` records every turn but distills only important turns.
- `hooks/local_memory_post_turn.mjs`: hook adapter that parses a JSON payload from stdin and calls `memory_post_turn.mjs`.
- `memory_llm_json_command.mjs`: OpenAI-compatible command adapter for LLM judge/distiller prompts. It reads a prompt from stdin, calls `/chat/completions`, and prints one JSON object. Configure with `MEMORY_LLM_BASE_URL`, `MEMORY_LLM_API_KEY`, and `MEMORY_LLM_MODEL` or the `OPENAI_*` equivalents.
- `memory_llm_manual_judge.mjs`: manual bridge for using the current Codex chat/model without `codex exec`. It writes a prompt file, answer template, answer file, and bundle file; after the model fills the answer JSON, `apply` merges it through the normal judge/distiller path.
  Generated bundles also include `instruction_for_current_chat`, shell commands, and a prompt preview to make the manual current-chat workflow easier.

Example external LLM command wiring:

```bash
export MEMORY_LLM_BASE_URL="https://api.openai.com/v1"
export MEMORY_LLM_API_KEY="..."
export MEMORY_LLM_MODEL="gpt-4.1-mini"
export MEMORY_LLM_JUDGE_CMD="node tools/memory_llm_json_command.mjs"
export MEMORY_LLM_DISTILL_CMD="node tools/memory_llm_json_command.mjs"
```

## MCP Wrapper

`mcp/memory_server.mjs` exposes these tools over a lightweight stdio JSON-RPC MCP interface:

- `memory_recall`
- `memory_plan_recall`
- `memory_interpret_recall`
- `memory_ingest_turn`
- `memory_audit`
- `memory_resolve`
- `memory_add`
- `memory_update`
- `memory_normalize`
- `memory_distill_span`
- `memory_show_source`
- `memory_find_context`
- `memory_compact`
- `memory_repair_consistency`
- `memory_maintenance`
- `memory_decay`
- `memory_record_turn`
- `memory_post_turn`

It wraps the existing CLI tools and does not change global Codex configuration.

Useful recall options:

```bash
node tools/memory_recall.mjs "当前任务描述" --scope current_project,global_user --tags memory,sqlite
node tools/memory_recall.mjs "当前任务描述" --json
node tools/memory_recall.mjs "当前任务描述" --touch
```

`--touch` updates `use_count` and `last_used_at` for recalled long-term memories.

## Data Model

Long-term memories contain:

```json
{
  "id": "mem_...",
  "type": "preference | project_rule | procedural | decision | fact | task_state",
  "scope": "global_user | current_project | session",
  "text": "Memory content",
  "source": "manual | user_explicit | candidate_consolidation",
  "confidence": 0.95,
  "strength": 0.8,
  "status": "active",
  "source_events": ["evt_..."],
  "created_at": "ISO time",
  "updated_at": "ISO time"
}
```
