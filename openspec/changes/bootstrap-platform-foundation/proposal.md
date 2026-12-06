# Proposal

## Why

LubriFlow is a multi-tenant SaaS to run car wash + quick-lube/workshop businesses in Peru (work orders, cash register, operator commissions, SUNAT electronic invoicing). The first pilot is the founder's own business (8-10 operators, one cash register). Every later module (orders, cash, commissions, invoicing) depends on a shared foundation that does not exist yet: the repository has no application stack, no tenant model, no authentication and no notion of who is allowed to do what. This change establishes that foundation so feature changes can be built on top of it safely.

## What Changes

- Bootstrap a pnpm monorepo: `apps/api` (NestJS), `apps/web` (React + Vite PWA shell), `packages/shared` (shared types, DTOs, validation schemas).
- Provision PostgreSQL (self-managed) with migrations, and a tenant isolation model: every tenant-owned row carries `tenant_id`, enforced by Postgres Row Level Security in addition to application filters.
- Introduce tenants (a business with its own RUC) and branches (physical locations of a tenant).
- Introduce user accounts with email + password login, short-lived access tokens and rotating refresh tokens.
- Introduce role-based access control scoped per branch, with the initial roles: `owner`, `admin`, `cashier`, `technician`, `washer`.
- Introduce operator identification by a 4-digit PIN on an already-authenticated shared device (e.g. the operators' board), so operators can act without holding their own login session.
- Provide an installable PWA shell with login, branch selection and a placeholder home, wired to the API.
- Fill in the TBD commands in `AGENTS.md` (test, lint, typecheck, build) for the chosen stack.

## Capabilities

### New Capabilities

- `tenancy`: Tenants and their branches, tenant onboarding, and the guarantee that data of one tenant is never visible to another.
- `user-auth`: User accounts, email/password login, session lifecycle (access and refresh tokens, rotation, logout, revocation).
- `access-control`: Roles assigned to users per branch and the permission checks that gate every API operation.
- `operator-identification`: Operator PIN management and PIN-based identification of an operator on a shared, authenticated device.

### Modified Capabilities

_None. There are no existing specs._

## Out of Scope

- Customers, vehicles and the service/product catalog (change `customers-vehicles-catalog`).
- Work orders and the live operators' board (change `work-orders-board`).
- Cash register, payments, Yape/Plin confirmation, blind close (change `cash-register`).
- Operator commissions and settlements (change `operator-commissions`).
- SUNAT electronic invoicing via a PSE, DNI/RUC lookup (change `electronic-invoicing`).
- Reports (change `reports-mvp`).
- Offline data sync. This change only ships the PWA shell (installable, cached assets); offline queuing of business operations arrives with the modules that need it.
- SaaS billing, subscription plans and self-service public sign-up. Tenants are created by a platform operator in this change.
- Social login, 2FA and password reset by email (may follow later).
- Production hosting and CI/CD pipelines beyond local development and automated tests.

## Impact

- **New code**: entire `apps/api`, `apps/web`, `packages/shared`; root workspace config.
- **Dependencies**: NestJS, PostgreSQL, Drizzle ORM (proposed; see design), React, Vite, vite-plugin-pwa, Tailwind CSS, shadcn/ui, TanStack Query, a password hashing library (argon2), a JWT library.
- **Infrastructure**: local PostgreSQL via Docker Compose for development and tests.
- **Docs**: `AGENTS.md` commands table and layout section updated.
- **Downstream**: all later changes rely on the tenant context, the auth guard, the permission model and the operator PIN flow defined here.
