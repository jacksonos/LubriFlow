# AGENTS.md

Vendor-neutral context for AI coding agents working on LubriFlow.
Keep it short and factual: only what an agent cannot infer from the code.

## Project

- **Name:** LubriFlow
- **Status:** bootstrapping. No application stack chosen yet.
- **Workflow:** spec-driven with [OpenSpec](https://github.com/Fission-AI/OpenSpec). Every non-trivial change starts as an OpenSpec change in `openspec/changes/<name>/` (proposal → design → specs → tasks), is implemented task by task, then archived.

## Commands

| Purpose | Command |
|---|---|
| Install deps | `pnpm install` |
| OpenSpec CLI | `pnpm exec openspec <command>` |
| Test | _TBD: define when the stack is chosen_ |
| Lint / typecheck | _TBD_ |
| Build | _TBD_ |

> When the stack is chosen, fill in the TBD rows. Agents rely on them.

## Conventions

- Language for code, comments, commits and docs: **English**.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
- Package manager: **pnpm**. Do not use npm or yarn.
- Never commit secrets (`.env*`, credentials).
- Small, focused changes: one OpenSpec task ≈ one commit.

## Layout

```
openspec/            # specs (source of truth) and changes
  specs/             # current behaviour, by capability
  changes/           # in-flight changes; archive/ for done
.claude/             # Claude Code config: subagents and settings
AGENTS.md            # this file
CLAUDE.md            # Claude-specific orchestration policy (imports this file)
```
