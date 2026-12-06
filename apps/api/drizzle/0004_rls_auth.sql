-- RLS, grants and pre-tenant lookup functions for auth (OpenSpec task 4.2).

-- Tenant-owned auth tables: same FORCE RLS + tenant_isolation pattern as tenancy.
ALTER TABLE "auth_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "auth_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refresh_tokens" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "auth_sessions" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "refresh_tokens" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint

-- login_attempts is intentionally NOT tenant-scoped and has no RLS: rows are
-- written before a tenant is known (and for unknown emails) and contain only
-- email, ip and outcome, no tenant data. The app role may only INSERT and SELECT
-- (rate limiting reads recent attempts); it cannot update or delete them.
REVOKE ALL ON "auth_sessions", "refresh_tokens", "login_attempts" FROM lubriflow_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "auth_sessions", "refresh_tokens" TO lubriflow_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "login_attempts" TO lubriflow_app;--> statement-breakpoint

-- Pre-tenant lookups (login by email, refresh by token hash) must read across
-- tenants. Privilege approach (least privilege that works without superuser):
--   * The functions are SECURITY DEFINER, owned by lubriflow_migrator (the role
--     running this migration), with a pinned search_path and schema-qualified names.
--   * FORCE RLS applies to the owner as well, so the owner needs a policy. We add
--     SELECT-only policies scoped TO lubriflow_migrator (USING true) on exactly the
--     tables the functions read: users, auth_sessions, refresh_tokens. The migrator
--     is not superuser and cannot grant itself BYPASSRLS, and a policy is narrower
--     than BYPASSRLS (read-only, three tables, one role).
--   * The policies do not apply to lubriflow_app, so app isolation is unchanged;
--     the app can only reach cross-tenant rows through the two functions, which
--     return the minimum columns. Writes by the migrator stay tenant-scoped.
CREATE POLICY "auth_lookup_definer" ON "users" FOR SELECT TO lubriflow_migrator
  USING (true);--> statement-breakpoint
CREATE POLICY "auth_lookup_definer" ON "auth_sessions" FOR SELECT TO lubriflow_migrator
  USING (true);--> statement-breakpoint
CREATE POLICY "auth_lookup_definer" ON "refresh_tokens" FOR SELECT TO lubriflow_migrator
  USING (true);--> statement-breakpoint

CREATE FUNCTION "auth_lookup_user"(p_email text)
  RETURNS TABLE (id uuid, tenant_id uuid, password_hash text, status public.status)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
AS $$
  SELECT u.id, u.tenant_id, u.password_hash, u.status
  FROM public.users u
  WHERE pg_catalog.lower(u.email) = pg_catalog.lower(p_email)
$$;--> statement-breakpoint

CREATE FUNCTION "auth_lookup_refresh"(p_token_hash text)
  RETURNS TABLE (
    token_id uuid, session_id uuid, tenant_id uuid, user_id uuid,
    expires_at timestamptz, used_at timestamptz,
    session_revoked_at timestamptz, session_kind public.session_kind, session_branch_id uuid
  )
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, public
AS $$
  SELECT t.id, t.session_id, t.tenant_id, s.user_id,
         t.expires_at, t.used_at, s.revoked_at, s.kind, s.branch_id
  FROM public.refresh_tokens t
  JOIN public.auth_sessions s ON s.id = t.session_id
  WHERE t.token_hash = p_token_hash
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION "auth_lookup_user"(text) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "auth_lookup_refresh"(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "auth_lookup_user"(text) TO lubriflow_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "auth_lookup_refresh"(text) TO lubriflow_app;
