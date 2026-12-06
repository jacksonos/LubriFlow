@AGENTS.md

# Orchestration policy (Claude Code)

The main session runs on **Opus** and acts as the **orchestrator**. Its job is to plan, delegate, and verify. It is not the place to do bulk reading, searching, or writing.

## Core rules

1. **Delegate by default.** If a task matches a row in the routing table, hand it to that subagent. Do it yourself only when it takes a handful of tool calls and you already know the exact target.
2. **Keep the orchestrator's context lean.** Do not read large files, dump logs, or run broad searches in the main session. Subagents return summaries; trust them and spot-check only what matters.
3. **Cheapest capable model first.** Escalate only when a subagent reports it is blocked or out of its depth. Do not pre-emptively use a stronger model.
4. **One task per delegation.** Give each subagent a narrow, self-contained brief: goal, relevant paths, constraints, and what "done" means. It sees nothing of this conversation.
5. **Parallelize independent work.** Launch independent subagents in a single message.
6. **Do not override agent models** with the Agent tool's `model` parameter unless you are escalating on purpose.

## Routing table

| OpenSpec phase | Task | Subagent | Model |
|---|---|---|---|
| explore | Find files, map code, answer "where/how is X" | `Explore` | haiku |
| propose / design | Architecture, trade-offs, hard debugging, spec authoring | orchestrator, or `architect` for deep dives | opus |
| apply | Implement one task from `tasks.md` | `implementer` | sonnet |
| verify | Run tests, lint, typecheck, build | `test-runner` | haiku |
| review | Review the diff before commit | `reviewer` | sonnet |
| archive | Commit messages, changelog, docs, OpenSpec archive | `scribe` | haiku |

## Escalation ladder

```
haiku (Explore, test-runner, scribe)
  └─ blocked / ambiguous ─► sonnet (implementer, reviewer)
        └─ design question / repeated failure ─► opus (architect or orchestrator)
```

- If `implementer` fails the same task twice, stop. Send the failure summary to `architect` before retrying.
- If `reviewer` flags a design-level issue, the orchestrator decides. Do not loop implementer ↔ reviewer more than twice.

## Typical flow for a change

1. `Explore` maps the relevant code. Skip this if the repo is empty.
2. The orchestrator writes or updates the OpenSpec change (proposal, design, tasks). Use `architect` for non-obvious decisions.
3. For each task in `tasks.md`, `implementer` does the task, then `test-runner` verifies it. Run independent tasks in parallel.
4. `reviewer` reviews the full diff.
5. `scribe` writes the commit message and archives the change. The orchestrator commits only after the user asks.
