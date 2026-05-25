# Codex Natural Memory Iteration Plan

## Goal

Build a local memory layer that is more human-like and more suitable for Codex than a generic RAG or memory SaaS.

The system should help Codex work like this:

1. Experience the conversation by recording raw user/assistant turns.
2. Distill important impressions from those raw events.
3. Recall a few relevant memories before answering or editing code.
4. Backtrack to full source context when summaries are not enough.
5. Use analogy memories and procedural memories to transfer prior experience.
6. Maintain memory quality through audit, decay, compaction, and repair.

## Design Principles

### 1. Episodic first

Every important conversation turn should be recoverable as an event, not only as an extracted fact.

Current mechanism:

- `.memory/events.jsonl` stores raw user/assistant events.
- `source_events` and `source_span` connect distilled memories back to original turns.

Why it matters:

- Human memory often starts from an impression, then reconstructs surrounding context.
- Codex context compression means the current model cannot rely on chat history always being present.

### 2. Summary first, source backtracking second

Recall should first return compact memories, then inspect original events only when needed.

Target flow:

```text
user request
→ recall relevant memory summaries
→ judge usable / ignored / analogy / needs source
→ inspect source_events/source_span only for uncertain or high-risk details
→ answer or edit code
```

### 3. Typed memory, not one flat vector store

Important memory roles:

- `task_state`: current progress, next-step, unfinished work.
- `current_project_state`: what exists in this local memory project.
- `user_intent`: what the user wants the system to become.
- `rules_and_constraints`: project rules and safety boundaries.
- `procedural`: reusable ways to implement, validate, or maintain tools.
- `analogy_memory`: prior similar cases, including cross-project references when useful.
- `source_backtracking`: memories useful mainly because they point to original context.

### 4. Codex-specific usefulness

This is not meant to become a generic memory product first. It should serve Codex coding work:

- remember what was implemented
- remember why decisions were made
- remember exact next steps
- recall previous verification patterns
- keep cross-project memories separate unless used as analogy/procedural reference
- expose everything through CLI and MCP so behavior is inspectable

## Current Architecture

### Storage

- `.memory/events.jsonl`: raw episodic events.
- `.memory/memories.jsonl`: long-term distilled memories.
- `.memory/candidates.jsonl`: pending extracted candidates/conflicts.
- `.memory/memory.sqlite`: FTS/search index.

### Main tools

- `tools/memory_record_turn.mjs`: record raw turn events.
- `tools/memory_post_turn.mjs`: record turn and optionally distill.
- `tools/memory_ingest_turn.mjs`: guarded write with dedupe/conflict checks.
- `tools/memory_distill_span.mjs`: distill important memories from recent events.
- `tools/memory_recall.mjs`: ranked memory recall.
- `tools/memory_plan_recall.mjs`: choose recall targets for a request.
- `tools/memory_interpret_recall.mjs`: judge usable/ignored/source/analogy/action.
- `tools/memory_find_context.mjs`: recall summary then expand source context.
- `tools/memory_audit.mjs`: inspect duplicates, conflicts, stale records, index health.
- `tools/memory_maintenance.mjs`: maintenance entry point.
- `mcp/memory_server.mjs`: MCP wrapper for Codex/tool use.

## Recent Decisions

### Cross-project filtering

Default recall for normal project work should avoid foreign project memories.

Implemented behavior:

- Prefer `source_span.project_id`, `source_spans[].project_id`, or `record.project_id`.
- Use keyword fallback only when project metadata is missing.
- Allow cross-project memory for `analogy_memory` and `procedural_memory`.

### Analogy priority

Analogy/comparison queries should rank `analogy_memory` before `user_intent` and `current_project_state`.

Implemented behavior:

- `memory_interpret_recall.mjs` uses role ordering for `analogy_or_comparison`:
  1. `analogy_memory`
  2. `procedural_memory`
  3. `memory_policy`
  4. `user_intent`
  5. `current_project_state`
  6. `rules_and_constraints`

### Long-term product goal

The system should become more human-like and more Codex-suitable, not just more complex.

Desired mental model:

```text
raw experience → distilled impression → typed recall → LLM/judge reasoning → source backtracking → updated memory
```

## Code Review Focus

The next phase should be a review and cleanup phase before adding more features.

### Main concern

The current system grew quickly. Several files now contain mixed responsibilities and duplicated logic. Before adding `memory_think.mjs` or deeper LLM behavior, reduce the code smell.

### High-priority review targets

#### 1. `mcp/memory_server.mjs`

Current size: about 610 lines.

Likely problems:

- MCP schema definitions, argument parsing, subprocess dispatch, and tool routing live in one file.
- Adding more tools will make it harder to safely modify.

Possible cleanup:

- Move tool definitions into a small registry module.
- Keep MCP server focused on protocol handling.
- Keep subprocess command construction in one helper.

#### 2. `tools/memory_interpret_recall.mjs`

Current size: about 536 lines.

Likely problems:

- Recall interpretation, role filtering, scoring, judge prompt generation, LLM JSON validation, and CLI output are mixed.
- Cross-project filtering logic is duplicated with `memory_plan_recall.mjs` and `memory_recall.mjs`.

Possible cleanup:

- Extract shared project filtering into `lib/memory_project_filter.mjs` or `lib/memory_ranking.mjs`.
- Extract judge prompt/schema into `lib/memory_judge.mjs`.
- Keep CLI script as orchestration only.

#### 3. `tools/memory_plan_recall.mjs`

Current size: about 353 lines.

Likely problems:

- Planning, target matching, reranking, source context expansion, and presentation live together.
- It duplicates target matching and foreign-project checks with interpreter.

Possible cleanup:

- Extract task type inference and recall target building.
- Share role matching logic with interpreter.

#### 4. `tools/memory_distill_span.mjs`

Current size: about 330 lines.

Likely problems:

- Event selection, distill rules, candidate creation, LLM distill integration, and output formatting are mixed.

Possible cleanup:

- Separate event loading/windowing from extraction rules.
- Keep LLM distill prompt/schema separate.

#### 5. `lib/memory_lib.mjs`

Current size: about 309 lines.

Likely problems:

- It is becoming a broad common module.
- Risk of turning into a catch-all `utils` file.

Possible cleanup:

- Keep only core storage/JSONL/normalization helpers.
- Move specialized ranking/filtering/audit logic into domain-specific libs.

## Proposed Refactor Order

Follow small, verifiable steps.

### Step 1: Extract project/source filtering

Reason:

- `sourceProjectId`, `isForeignProjectMemory`, and role cross-project rules are now repeated.
- This logic affects recall quality and should be centralized.

Candidate module:

```text
lib/memory_project_filter.mjs
```

Candidate exports:

```js
sourceProjectId(record)
isForeignProjectMemory(record, options)
allowCrossProjectRole(role)
```

Verification:

```bash
node --check lib/memory_project_filter.mjs
node --check tools/memory_recall.mjs
node --check tools/memory_plan_recall.mjs
node --check tools/memory_interpret_recall.mjs
node tools/memory_interpret_recall.mjs "有没有类似的 smoke 测试经验可以参考" --json
node tools/memory_recall.mjs "下一步" --limit 8 --filter-foreign-project
```

### Step 2: Extract recall role matching/ranking

Candidate module:

```text
lib/memory_recall_roles.mjs
```

Candidate exports:

```js
inferTaskType(text)
buildRecallTargets(input, context, options)
matchesTarget(memory, target, plan)
scoreForTarget(memory, target, plan)
roleRankForPlan(plan, role)
```

Verification:

- same top-level recall outputs should keep the same ordering for known smoke/next-step examples.

### Step 3: Extract LLM judge schema/prompt/validation

Candidate module:

```text
lib/memory_judge.mjs
```

Candidate exports:

```js
judgeSchema
makeJudgeInput(planned, ranked, options)
makeJudgePrompt(judgeInput)
parseJudgeJson(text)
validateJudge(judge, candidateIds)
```

Verification:

```bash
node tools/memory_interpret_recall.mjs "下一步做什么" --llm-prompt
node tools/memory_interpret_recall.mjs "有没有类似经验" --json
```

### Step 4: Split MCP tool registry

Candidate files:

```text
mcp/memory_tools_registry.mjs
mcp/memory_server.mjs
```

Goal:

- Tool list and schema live in registry.
- Protocol read/write and dispatch stay in server.

Verification:

```bash
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | node mcp/memory_server.mjs
```

### Step 5: Add `memory_think.mjs` only after cleanup

Do this after the core files are easier to maintain.

Intended behavior:

```bash
node tools/memory_think.mjs "<current user request>"
```

Output a short working-memory block:

```text
Relevant intent:
- ...
Current project state:
- ...
Procedural/analogy hints:
- ...
Need source check:
- ...
Suggested action:
- ...
```

## Review Checklist for Cleanup

Before each refactor is accepted:

- Did behavior stay the same for key recall examples?
- Did cross-project filtering still use source metadata before keyword fallback?
- Did analogy queries still place `analogy_memory` first?
- Did normal next-step queries avoid foreign project memories?
- Did MCP schema still expose the same tools?
- Did we avoid adding new external dependencies?
- Did we avoid large unrelated formatting changes?

## Immediate Next Step

Start with Step 1: extract project/source filtering.

This is the smallest cleanup with the highest leverage because it removes duplicated logic from recall, plan, and interpret paths while protecting the most recent behavior change.

## Refactor Update: Natural Working-Memory Entry

Implemented cleanup and the first natural-memory entry point:

- Extracted project/source filtering into `lib/memory_project_filter.mjs`.
- Extracted recall role matching/ranking helpers into `lib/memory_recall_roles.mjs`.
- Extracted LLM judge schema/prompt/validation into `lib/memory_judge.mjs`.
- Split MCP tool schema registry into `mcp/memory_tools_registry.mjs`.
- Added `tools/memory_think.mjs` as a concise pre-answer working-memory wrapper around `memory_interpret_recall.mjs`.

`memory_think.mjs` is intended to be the human-like recall entry point for Codex:

```bash
node tools/memory_think.mjs "<current user request>"
node tools/memory_think.mjs "<current user request>" --json
```

It outputs grouped working memory:

- current project state
- user intent
- rules and constraints
- procedural / analogy hints
- source backtracking needs
- suggested action

This should become the preferred pre-answer recall interface after behavior stabilizes.
