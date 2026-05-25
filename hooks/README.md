# Local Memory Hook Adapter

`local_memory_post_turn.mjs` is a safe hook adapter for recording raw user/assistant turns into local memory events.

It reads a JSON payload from stdin, tries to extract user and assistant text, then calls:

```bash
node tools/memory_post_turn.mjs --user "..." --assistant "..." --distill
```

When used through this adapter, `--distill` is mapped to `memory_post_turn --distill-auto`: every turn is recorded, but only turns with important memory signals are distilled. Use `--force-distill` to distill every turn.

## Test without writing

```bash
printf '%s\n' '{"user":"hello","assistant":"hi","thread_id":"test","cwd":"/path/to/codex-local-memory"}' \
  | node hooks/local_memory_post_turn.mjs --dry-run --distill --json
```

## Suggested hook command

Do not enable globally until the Codex hook payload is confirmed to include complete assistant text.

```json
{
  "command": "node /path/to/codex-local-memory/hooks/local_memory_post_turn.mjs --distill",
  "type": "command"
}
```

If the Stop hook does not include complete assistant output, keep this disabled and use the MCP/CLI `memory_post_turn` tool explicitly.

## Install real local-memory Stop hook

After confirming the Stop payload includes `last_assistant_message` and `transcript_path`, switch from probe to real memory logging:

```bash
node hooks/local_memory_hook_install.mjs
```

Uninstall:

```bash
node hooks/local_memory_hook_uninstall.mjs
```

## Payload probe

Before enabling automatic memory logging, inspect the real Codex hook payload:

```bash
node hooks/payload_probe.mjs --print-path <<<'{"hello":"world"}'
```

To temporarily install the probe on the Codex `Stop` hook:

```bash
node hooks/payload_probe_install.mjs
```

Payload files are written to:

```text
~/.codex/local-memory-hook-payloads/
```

After one or two turns, inspect the newest payload:

```bash
ls -t ~/.codex/local-memory-hook-payloads | head
```

Remove the probe:

```bash
node hooks/payload_probe_uninstall.mjs
```
