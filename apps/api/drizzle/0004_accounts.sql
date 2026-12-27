CREATE TABLE "auth_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"code_hash" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "auth_codes_purpose_chk" CHECK ("auth_codes"."purpose" in ('verify', 'reset')),
	CONSTRAINT "auth_codes_tries_chk" CHECK ("auth_codes"."tries" >= 0)
);
--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "password_hash" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "pin_hash" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "password_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "password_locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "pin_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "pin_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "first_name" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "middle_name" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "last_name" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "suffix" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "birth_date" date;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "mobile_number" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "app_users" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "auth_codes" ADD CONSTRAINT "auth_codes_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_codes_user_purpose_idx" ON "auth_codes" USING btree ("user_id","purpose");--> statement-breakpoint
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_username_unique" UNIQUE("username");--> statement-breakpoint
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_username_chk" CHECK ("app_users"."username" is null or (char_length("app_users"."username") between 3 and 30 and "app_users"."username" ~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'));--> statement-breakpoint
ALTER TABLE "app_users" ADD CONSTRAINT "app_users_counts_chk" CHECK ("app_users"."session_version" >= 0 and "app_users"."password_failures" >= 0 and "app_users"."pin_failures" >= 0);