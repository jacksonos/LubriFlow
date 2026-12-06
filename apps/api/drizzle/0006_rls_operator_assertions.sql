-- RLS and grants for operator_assertions (OpenSpec task 6.1).
ALTER TABLE "operator_assertions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "operator_assertions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "operator_assertions" FOR ALL
  USING ("tenant_id" = app_current_tenant_id())
  WITH CHECK ("tenant_id" = app_current_tenant_id());--> statement-breakpoint
REVOKE ALL ON "operator_assertions" FROM lubriflow_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "operator_assertions" TO lubriflow_app;
