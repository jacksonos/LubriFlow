-- A SET clause (search_path) prevents SQL-function inlining, making RLS evaluate
-- app_current_tenant_id() per row. The body only uses schema-qualified pg_catalog
-- functions, so the SET is unnecessary. ALTER ... RESET removes it; the EXECUTE
-- grant is preserved.
CREATE OR REPLACE FUNCTION "app_current_tenant_id"() RETURNS uuid
  LANGUAGE sql STABLE
AS $$ SELECT NULLIF(pg_catalog.current_setting('app.tenant_id', true), '')::uuid $$;--> statement-breakpoint
ALTER FUNCTION "app_current_tenant_id"() RESET search_path;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app_current_tenant_id"() TO lubriflow_app;
