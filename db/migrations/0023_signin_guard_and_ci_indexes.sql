CREATE TABLE "otp_send" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"ip" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_otp_send_email_createdAt" ON "otp_send" USING btree ("email","created_at");--> statement-breakpoint
CREATE INDEX "idx_otp_send_ip_createdAt" ON "otp_send" USING btree ("ip","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_cache_file_meta_owner_repo_branch_path_context_ci" ON "cache_file_meta" USING btree (lower("owner"),lower("repo"),"branch","path","context");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_config_owner_repo_branch_ci" ON "config" USING btree (lower("owner"),lower("repo"),"branch");--> statement-breakpoint
-- Webstudio: keep the new table closed to the Supabase Data API, like all others (see 0022).
ALTER TABLE "otp_send" ENABLE ROW LEVEL SECURITY;
