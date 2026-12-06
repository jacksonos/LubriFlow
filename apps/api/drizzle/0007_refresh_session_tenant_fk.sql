ALTER TABLE "refresh_tokens" DROP CONSTRAINT "refresh_tokens_session_id_auth_sessions_id_fk";
--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."auth_sessions"("tenant_id","id") ON DELETE no action ON UPDATE no action;