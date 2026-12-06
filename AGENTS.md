# AGENTS.md

Vendor-neutral context for AI coding agents working on LubriFlow.
Keep it short and factual: only what an agent cannot infer from the code.

## Project

- **Name:** LubriFlow
- **Status:** bootstrapping. Platform foundation in progress.
- **Stack:** pnpm monorepo, Node >= 24.
  - `apps/api`: NestJS 11, ESM (NodeNext). Relative imports end in `.js`.
    Drizzle ORM on PostgreSQL 17 with Row Level Security.
  - `apps/web`: React 19, Vite (PWA via vite-plugin-pwa), TanStack Query, Tailwind v4.
  - `packages/shared`: zod schemas and types shared by api and web. Built to `dist/`
    before api and web typecheck, lint, test and dev.
- **Workflow:** spec-driven with [OpenSpec](https://github.com/Fission-AI/OpenSpec). Every non-trivial change starts as an OpenSpec change in `openspec/changes/<name>/` (proposal → design → specs → tasks), is implemented task by task, then archived.

## Commands

Run from the repo root. Package-scoped commands use `pnpm --filter @lubriflow/<pkg>`.

| Purpose | Command |
|---|---|
| Install deps | `pnpm install` |
| Start PostgreSQL 17 | `docker compose up -d` (host port from `POSTGRES_PORT`, default 5432) |
| Stop PostgreSQL | `docker compose down` (add `-v` to wipe data) |
| Migrate dev DB | `pnpm --filter @lubriflow/api db:migrate` |
| Migrate test DB | `pnpm --filter @lubriflow/api db:migrate:test` |
| Generate migration | `pnpm --filter @lubriflow/api db:generate` |
| Generate custom (SQL) migration | `pnpm --filter @lubriflow/api exec drizzle-kit generate --custom --name=<name>` |
| Run API (dev) | `pnpm --filter @lubriflow/api dev` |
| Run web (dev) | `pnpm --filter @lubriflow/web dev` |
| Create tenant | `pnpm --filter @lubriflow/api tenant:create -- <flags>` (see `apps/api/README.md`) |
| Test | `pnpm test` (API tests need the DB: `docker compose up -d` and `db:migrate:test`) |
| Lint | `pnpm lint` |
| Typecheck | `pnpm typecheck` |
| Build | `pnpm build` |
| Format | `pnpm format` (check only: `pnpm format:check`) |
| OpenSpec CLI | `pnpm exec openspec <command>` |

## Key conventions

- **Tenant isolation:** every tenant-owned table has a `tenant_id` column, `ENABLE` and `FORCE` RLS, and a `tenant_isolation` policy. A coverage test enforces this.
- **DB roles:** the runtime role `lubriflow_app` has no `BYPASSRLS`. Migrations run as `lubriflow_migrator` (owner).
- **Authorization:** every non-public API route must declare `@Roles`. A route-scan test enforces this.
- **API tests** are integration tests against the real test database (`lubriflow_test`).
- **API config:** env vars are documented in `apps/api/.env.example`. `JWT_SECRET` (at least 32 characters) is required to boot the API.
- Language for code, comments, commits and docs: **English**.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).
- Package manager: **pnpm**. Do not use npm or yarn.
- Never commit secrets (`.env*`, credentials).
- Small, focused changes: one OpenSpec task ≈ one commit.

## Layout

```
apps/
  api/               # NestJS API (Drizzle, PostgreSQL); scripts/ holds migrate and tenant CLI
  web/               # React + Vite PWA
packages/
  shared/            # zod schemas and types shared by api and web
docker/
  postgres/init/     # DB init: creates databases and roles on first volume start
openspec/            # specs (source of truth) and changes
  specs/             # current behaviour, by capability
  changes/           # in-flight changes; archive/ for done
.claude/             # Claude Code config: subagents and settings
docker-compose.yml   # local PostgreSQL 17
AGENTS.md            # this file
CLAUDE.md            # Claude-specific orchestration policy (imports this file)
```
