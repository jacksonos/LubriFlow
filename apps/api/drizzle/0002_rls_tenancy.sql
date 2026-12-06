-- Row level security for tenancy tables (OpenSpec task 2.3).
--
-- Tenant context: the API sets `app.tenant_id` per transaction (SET LOCAL).
-- nullif() is required: after a transaction that used SET LOCAL the GUC can read
-- as '' on a reused connection, and a bare ''::uuid cast would raise an error.
-- With no context the function returns NULL, so every policy matches nothing.
CREATE OR REPLACE FUNCTION "app_current_tenant_id"() RETURNS uuid
  LANGUAGE sql STABLE
  SET search_path = pg_catalog
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app_current_tenant_id"() TO lubriflow_app;--> statement-breakpoint

-- FORCE makes the table owner (lubriflow_migrator) subject to the policies too.
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Tenant-owned tables: rows visible/writable only for the current tenant.
CREATE POLICY "tenant_isolation" ON "branches" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "users" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_roles" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint

-- tenants: the app role sees/updates only its own row and can never INSERT or
-- DELETE (enforced by REVOKE below). Tenant provisioning is done by the platform
-- CLI as lubriflow_migrator, which gets a dedicated all-rows policy on tenants
-- only (permissive policies are OR-ed). The migrator remains subject to the
-- tenant_id policies on all other tables and must set app.tenant_id when seeding.
CREATE POLICY "tenant_self" ON "tenants" FOR SELECT TO lubriflow_app
  USING ("id" = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_self_update" ON "tenants" FOR UPDATE TO lubriflow_app
  USING ("id" = app_current_tenant_id())
  WITH CHECK ("id" = app_current_tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_platform_admin" ON "tenants" FOR ALL TO lubriflow_migrator
  USING (true) WITH CHECK (true);--> statement-breakpoint

-- Explicit grants for the runtime role (not relying on default privileges).
REVOKE ALL ON "tenants", "branches", "users", "user_roles" FROM lubriflow_app;--> statement-breakpoint
GRANT SELECT, UPDATE ON "tenants" TO lubriflow_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "branches", "users", "user_roles" TO lubriflow_app;
