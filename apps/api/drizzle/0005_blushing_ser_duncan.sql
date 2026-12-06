ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE TABLE "operator_assertions" (
	"jti" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"device_session_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "operator_assertions" ADD CONSTRAINT "operator_assertions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_assertions" ADD CONSTRAINT "operator_assertions_user_fk" FOREIGN KEY ("tenant_id","user_id") REFERENCES "public"."users"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operator_assertions" ADD CONSTRAINT "operator_assertions_device_session_fk" FOREIGN KEY ("tenant_id","device_session_id") REFERENCES "public"."auth_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "operator_assertions_expires_at_idx" ON "operator_assertions" USING btree ("expires_at");
