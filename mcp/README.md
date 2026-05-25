# Local Memory MCP Server

This directory contains a lightweight MCP-style stdio server that wraps the local memory CLI tools.

Server:

```bash
node /path/to/codex-local-memory/mcp/memory_server.mjs
```

Suggested MCP client config:

```json
{
  "mcpServers": {
    "local-memory": {
      "command": "node",
      "args": [
        "/path/to/codex-local-memory/mcp/memory_server.mjs"
      ]
    }
  }
}
```

Exposed tools:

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
- `memory_llm_manual_judge`
- `memory_show_source`
- `memory_find_context`
- `memory_compact`
- `memory_repair_consistency`
- `memory_maintenance`
- `memory_decay`
- `memory_record_turn`
- `memory_post_turn`

`memory_recall` supports `filter_foreign_project=true` for local/current-project recall. This suppresses obvious foreign-project game/Cocos memories while leaving normal recall behavior unchanged by default.

`memory_interpret_recall` can run in rules mode, return an LLM judge prompt, or merge a JSON judge response. If `MEMORY_LLM_JUDGE_CMD` is set in the MCP server environment, the tool can call that command as an external LLM JSON judge.

`memory_distill_span` can run in rules mode, return an LLM distiller prompt, or merge a JSON distiller response. If `MEMORY_LLM_DISTILL_CMD` is set in the MCP server environment, the tool can call that command as an external LLM JSON distiller.

`memory_llm_manual_judge` creates or applies manual judge/distill bundles. Use `mode=judge` or `mode=distill` to generate prompt/template/answer/bundle files, ask the current Codex chat/model to fill `answer.json`, then call `mode=apply` with the bundle path. Create results include `instruction_for_current_chat`, shell commands, and a prompt preview.

`memory_audit` is read-only. In JSON mode it returns `consistency`, an array of active memories whose `type`, `claim_key`, and `predicate` disagree. The current consistency checks flag:

- non-`procedural` memories with `:procedural:` in `claim_key`
- `procedural` memories without `:procedural:` in `claim_key`
- non-`procedural` memories with a `procedure:*` predicate

`memory_maintenance` includes `summary.consistency_issues` and embeds the full before/after audit reports when `json=true`.

`memory_repair_consistency` previews or applies automatic repairs for consistency issues reported by `memory_audit`. It is dry-run by default; pass `apply=true` to rewrite JSONL and reindex. It repairs claim metadata only, such as rebuilding non-procedural `claim_key` / `predicate` values that accidentally contain procedural markers.

`memory_maintenance` can run this repair step with `repair_consistency=true`. It still only writes when `apply=true`; without apply it previews repair actions and includes `repair_consistency` in the JSON result.

The bundled command adapter is:

```bash
node /path/to/codex-local-memory/tools/memory_llm_json_command.mjs
```

It reads a prompt from stdin and calls an OpenAI-compatible `/chat/completions` endpoint. Configure with `MEMORY_LLM_BASE_URL`, `MEMORY_LLM_API_KEY`, `MEMORY_LLM_MODEL` or the `OPENAI_*` equivalents, then set `MEMORY_LLM_JUDGE_CMD` and/or `MEMORY_LLM_DISTILL_CMD` to the command above.

This file does not modify Codex global MCP configuration. Add the config manually only if you want this server enabled globally.
