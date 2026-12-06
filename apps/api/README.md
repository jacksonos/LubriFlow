# @lubriflow/api

## Platform CLI: create a tenant

Creates a tenant, its first branch and the owner user (with the `owner` role) in a single
transaction. Uses the migrator connection (`DATABASE_MIGRATOR_URL`; with `--test`,
`TEST_DATABASE_MIGRATOR_URL`).

```sh
pnpm --filter @lubriflow/api tenant:create -- \
  --legal-name "Lubricentro Andino SAC" \
  --trade-name "Lubri Andino" \
  --ruc 20123456789 \
  --branch-name "Principal" \
  --branch-address "Av. Lima 123" \
  --owner-name "Maria Quispe" \
  --owner-email maria@example.com
```

- `--branch-address` is optional.
- The password comes from `--owner-password` or, if omitted, from a hidden interactive prompt
  (requires a TTY). The password policy applies (min 10 characters). Prefer the prompt: flags
  end up in shell history.
- RUC must be 11 digits and unique; the owner email is normalized (trimmed, lowercased) and unique.
- Output: the created `tenant_id`, `branch_id` and `owner_user_id`. Exits non-zero on error.
