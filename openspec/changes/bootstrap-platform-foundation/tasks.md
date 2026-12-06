# Tasks

Legend: **[P]** = can run in parallel with the other [P] tasks of the same group once the group's non-[P] prerequisites are done.

## 1. Workspace scaffolding

- [x] 1.1 Create pnpm workspace (`pnpm-workspace.yaml`, root `package.json` scripts `build`/`lint`/`typecheck`/`test` fanning out with `pnpm -r`, `.nvmrc` Node 24, `.gitignore` incl. `.env*`, base `tsconfig.base.json` strict). Verify: `pnpm install` succeeds and `pnpm -r exec node -v` lists packages.
- [x] 1.2 Add root ESLint flat config + Prettier shared by all packages. Verify: `pnpm lint` runs (no packages yet may warn, must not error).
- [x] 1.3 [P] Scaffold `packages/shared` (`@lubriflow/shared`, TS build, zod dependency, Vitest) with one sample schema and test. Verify: `pnpm --filter @lubriflow/shared test` and `typecheck` pass.
- [x] 1.4 [P] Scaffold `apps/api` (`@lubriflow/api`, NestJS, Vitest with SWC, global prefix `/api/v1`, `GET /api/v1/health` marked public, zod-validated env config with `.env.example`). Verify: health e2e test passes and app boots with `pnpm --filter @lubriflow/api dev`.
- [x] 1.5 [P] Scaffold `apps/web` (`@lubriflow/web`, React + Vite + TS, React Router, TanStack Query, Tailwind + shadcn/ui init, `vite-plugin-pwa` precaching the shell, Vitest + Testing Library) with a placeholder page. Verify: `pnpm --filter @lubriflow/web build` produces a manifest + service worker and one render test passes.
- [x] 1.6 Add `docker-compose.yml` with PostgreSQL (dev db + test db) and an init script creating roles `lubriflow_migrator` and `lubriflow_app` (no `BYPASSRLS`). Verify: `docker compose up -d` then `psql` as each role connects; `lubriflow_app` has `rolbypassrls = false`.

## 2. Database layer and tenant isolation

- [x] 2.1 Add Drizzle + drizzle-kit to `apps/api`, migration scripts (`db:generate`, `db:migrate`, `db:migrate:test`) running as `lubriflow_migrator`, and a runtime pool connecting as `lubriflow_app`. Verify: an empty migration applies to the test db.
- [x] 2.2 Define schema + migration for `tenants`, `branches`, `users`, `user_roles` per design Decision 6 (UUIDv7 ids generated in app, unique RUC, unique nullable email, owner ⇒ `branch_id IS NULL` check). Verify: migration applies; a schema test inserts valid rows and rejects a non-owner role without branch.
- [x] 2.3 Hand-written SQL migration enabling + forcing RLS with `app.tenant_id` policies on all tenant-owned tables, and grants for `lubriflow_app`. Verify: integration test as `lubriflow_app` shows (a) only own-tenant rows with context set, (b) zero rows and failed insert with no context, (c) insert with foreign `tenant_id` rejected.
- [x] 2.4 Implement request-scoped tenant transaction: `AsyncLocalStorage` context, interceptor that begins a transaction, runs `SET LOCAL app.tenant_id`, commits/rolls back; data module exports only the context-bound handle. Verify: integration test proves two concurrent requests of different tenants never see each other's rows, and an exception rolls back writes.
- [x] 2.5 Add a reusable test helper that creates isolated tenants/branches/users for integration tests and a "every RLS table is isolated" test that iterates all tenant-owned tables. Verify: test suite passes and fails if a new table lacks a policy (check by temporarily removing one).

## 3. Platform tenant provisioning (spec: tenancy)

- [x] 3.1 Implement CLI command `tenant:create` (migrator connection) creating tenant + first branch + owner user with a password set from a prompt or flag; RUC validated as 11 digits and unique. Verify: integration tests for success, invalid RUC, duplicate RUC; command documented in `apps/api/README.md`.
- [x] 3.2 Implement branch endpoints (create, rename, deactivate, list) owner-only, with deactivated branches readable but not selectable. Verify: e2e tests for tenancy spec scenarios "Owner creates a branch", "Deactivated branch rejects new operations", "Cross-tenant read by identifier is denied", "Listing only returns own tenant data". (Depends on 4.x and 5.1-5.3.)

## 4. Authentication (spec: user-auth)

- [x] 4.1 Add zod schemas for login/refresh/logout requests and error shapes to `packages/shared`. Verify: shared unit tests for valid/invalid payloads.
- [x] 4.2 Migration for `auth_sessions`, `refresh_tokens`, `login_attempts` and `SECURITY DEFINER` functions `auth_lookup_user(email)` and `auth_lookup_refresh(token_hash)` with fixed `search_path`. Verify: integration test that functions return only the documented columns and that `lubriflow_app` cannot read the underlying tables without tenant context.
- [x] 4.3 Implement login (argon2id verify, generic error, deactivated user rejected, access JWT 15 min with `sub`/`tid`/`sid`, refresh cookie `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`). Verify: e2e tests for "Valid credentials", "Wrong credentials give a generic error", "Deactivated user cannot log in".
- [x] 4.4 Implement login throttling by email and IP over 15 min via `login_attempts`. Verify: e2e test "Too many failures are throttled".
- [x] 4.5 Implement global JWT guard (deny by default, `@Public()` opt-out) that sets tenant context from `tid`. Verify: e2e tests "Expired access token" and "Session carries tenant context".
- [x] 4.6 Implement refresh with rotation and reuse detection (revoke whole session), requiring `X-Requested-With`. Verify: e2e tests "Successful refresh" and "Refresh token reuse revokes the session".
- [x] 4.7 Implement logout and revoke-all-sessions on user deactivation. Verify: e2e tests "Refresh after logout fails" and "Deactivated user loses sessions".

## 5. Authorization (spec: access-control)

- [x] 5.1 Add role enum and role-assignment schemas to `packages/shared`. Verify: shared unit test rejects unknown role.
- [x] 5.2 Implement working-branch resolution from `X-Branch-Id` (validated per request against `user_roles`, owner tenant-wide, inactive branch rejected) plus `GET /me` returning user, tenant and selectable branches. Verify: e2e tests "User with one branch" (client auto-select contract via `/me`), "Selecting a branch without a role is denied", "Owner covers new branches", "Role in one branch only".
- [x] 5.3 Implement `@Roles()` decorator + global roles guard (403 when not allowed). Verify: e2e test "Cashier cannot manage users".
- [x] 5.4 Implement user management endpoints (create with/without email, assign/remove role, deactivate) with escalation and last-owner rules. Verify: e2e tests "Admin manages users of their branch", "Admin tries to grant admin", "Unknown role is rejected", "Last owner cannot be removed", "Washer created without email".

## 6. Operator identification (spec: operator-identification)

- [x] 6.1 Migration for PIN columns usage and `operator_assertions`; add PIN schemas (4 digits, reject repeated digits and straight sequences) to `packages/shared`. Verify: shared unit tests for "Non-numeric or wrong-length PIN is rejected" and "Trivial PINs are rejected".
- [x] 6.2 Implement set/reset PIN and unlock endpoints (owner/admin, operator must hold a role in the branch, argon2id hash, never returned). Verify: e2e tests "Admin sets a PIN" and "Admin unlocks".
- [x] 6.3 Implement shared device mode: enable (creates `shared_device` session bound to branch, restricted scope) and leave (requires owner/admin password of that branch); restricted-scope tokens rejected on management endpoints. Verify: e2e tests "Enabling shared mode" (operator list only) and "Leaving shared mode requires password".
- [x] 6.4 Implement `GET /operator-auth/operators` (active operators of the device branch) and `POST /operator-auth/identify` (name + PIN, lockout 5 → 15 min, issues 60 s single-use assertion). Verify: e2e tests "Successful identification", "Wrong PIN", "Operator is locked out", "Operator from another branch", "Deactivated operator".
- [x] 6.5 Implement operator-assertion guard/decorator that consumes the assertion in the request transaction and puts `operatorId` in the request context; add a test-only demo endpoint to exercise it. Verify: e2e tests "Identification expires" and that a second use of the same assertion is rejected.

## 7. Web app shell (screens per design Decision 10)

- [x] 7.1 Implement API client (access token in memory, silent refresh on 401 with `X-Requested-With`, `X-Branch-Id` injection) using shared schemas. Verify: unit tests with mocked fetch for refresh-and-retry and logout-on-refresh-failure.
- [x] 7.2 [P] Implement login page and branch picker (auto-select when only one branch). Verify: component tests for error display and auto-select.
- [x] 7.3 [P] Implement user and role management screens (owner/admin only, hidden otherwise). Verify: component tests for role-based visibility and form validation.
- [x] 7.4 [P] Implement operator PIN management screen (set/reset/unlock). Verify: component test rejects trivial PIN client-side.
- [x] 7.5 [P] Implement shared mode: enable action, operator picker, large-touch PIN pad, exit with password. Verify: component tests for PIN entry flow and exit prompt; manual check on a tablet-sized viewport.

## 8. Integration and docs

- [ ] 8.1 Update `AGENTS.md` commands table (install, dev, test, lint, typecheck, build, db migrate, docker compose) and layout section. Verify: each documented command runs successfully from a clean clone.
- [ ] 8.2 End-to-end smoke check: `docker compose up`, migrate, `tenant:create`, start api + web, log in as owner, create a washer with PIN, enable shared mode, identify the washer. Verify: manual run following the documented steps, plus `pnpm build && pnpm lint && pnpm typecheck && pnpm test` all green.

## Workflow follow-up

- Run `reviewer` on the full diff before committing.
- Archive the change after review and user approval.
