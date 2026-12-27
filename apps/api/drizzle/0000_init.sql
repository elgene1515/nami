CREATE TABLE "app_users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"icon" text,
	"color" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "categories_user_id_id_uq" UNIQUE("user_id","id"),
	CONSTRAINT "categories_kind_chk" CHECK ("categories"."kind" in ('expense', 'income'))
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_push_at" timestamp with time zone,
	"last_pull_at" timestamp with time zone,
	"last_pull_cursor" bigint,
	CONSTRAINT "devices_platform_chk" CHECK ("devices"."platform" in ('android', 'ios', 'web'))
);
--> statement-breakpoint
CREATE TABLE "loan_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"loan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"wallet_id" uuid,
	"occurred_on" date NOT NULL,
	"note" text,
	CONSTRAINT "le_kind_chk" CHECK ("loan_entries"."kind" in ('payment', 'charge', 'writeoff')),
	CONSTRAINT "le_amount_chk" CHECK ("loan_entries"."amount_minor" between 1 and 9007199254740991),
	CONSTRAINT "le_wallet_chk" CHECK ("loan_entries"."kind" = 'payment' or "loan_entries"."wallet_id" is null)
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"direction" text NOT NULL,
	"counterparty_name" text NOT NULL,
	"principal_minor" bigint NOT NULL,
	"currency_code" char(3) DEFAULT 'PHP' NOT NULL,
	"wallet_id" uuid,
	"started_on" date NOT NULL,
	"due_on" date,
	"terms_note" text,
	"archived_at" timestamp with time zone,
	CONSTRAINT "loans_user_id_id_uq" UNIQUE("user_id","id"),
	CONSTRAINT "loans_direction_chk" CHECK ("loans"."direction" in ('lent', 'borrowed')),
	CONSTRAINT "loans_principal_chk" CHECK ("loans"."principal_minor" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "server_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stash_movements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"stash_id" uuid NOT NULL,
	"wallet_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"occurred_on" date NOT NULL,
	"note" text,
	CONSTRAINT "sm_kind_chk" CHECK ("stash_movements"."kind" in ('allocate', 'withdraw')),
	CONSTRAINT "sm_amount_chk" CHECK ("stash_movements"."amount_minor" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "stashes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"name" text NOT NULL,
	"currency_code" char(3) DEFAULT 'PHP' NOT NULL,
	"target_minor" bigint,
	"target_on" date,
	"note" text,
	"icon" text,
	"color" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "stashes_user_id_id_uq" UNIQUE("user_id","id"),
	CONSTRAINT "stashes_target_chk" CHECK ("stashes"."target_minor" is null or "stashes"."target_minor" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "sync_mutations" (
	"user_id" uuid NOT NULL,
	"mutation_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"row_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"result_seq" bigint,
	"detail" jsonb,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_mutations_pk" PRIMARY KEY("user_id","mutation_id"),
	CONSTRAINT "sync_mutations_outcome_chk" CHECK ("sync_mutations"."outcome" in ('applied', 'unchanged', 'conflict', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"kind" text NOT NULL,
	"wallet_id" uuid NOT NULL,
	"to_wallet_id" uuid,
	"category_id" uuid,
	"amount_minor" bigint NOT NULL,
	"occurred_on" date NOT NULL,
	"note" text,
	CONSTRAINT "tx_kind_chk" CHECK ("transactions"."kind" in ('expense', 'income', 'transfer')),
	CONSTRAINT "tx_amount_chk" CHECK ("transactions"."amount_minor" between 1 and 9007199254740991),
	CONSTRAINT "tx_shape_chk" CHECK (("transactions"."kind" = 'transfer' and "transactions"."to_wallet_id" is not null and "transactions"."to_wallet_id" <> "transactions"."wallet_id" and "transactions"."category_id" is null) or ("transactions"."kind" <> 'transfer' and "transactions"."to_wallet_id" is null))
);
--> statement-breakpoint
CREATE TABLE "user_sync_counters" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"last_seq" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"currency_code" char(3) DEFAULT 'PHP' NOT NULL,
	"opening_balance_minor" bigint DEFAULT 0 NOT NULL,
	"icon" text,
	"color" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "wallets_user_id_id_uq" UNIQUE("user_id","id"),
	CONSTRAINT "wallets_kind_chk" CHECK ("wallets"."kind" in ('cash', 'bank', 'ewallet', 'credit', 'other')),
	CONSTRAINT "wallets_opening_chk" CHECK (abs("wallets"."opening_balance_minor") <= 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_entries" ADD CONSTRAINT "loan_entries_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_entries" ADD CONSTRAINT "le_loan_fk" FOREIGN KEY ("user_id","loan_id") REFERENCES "public"."loans"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_entries" ADD CONSTRAINT "le_wallet_fk" FOREIGN KEY ("user_id","wallet_id") REFERENCES "public"."wallets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_wallet_fk" FOREIGN KEY ("user_id","wallet_id") REFERENCES "public"."wallets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stash_movements" ADD CONSTRAINT "stash_movements_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stash_movements" ADD CONSTRAINT "sm_stash_fk" FOREIGN KEY ("user_id","stash_id") REFERENCES "public"."stashes"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stash_movements" ADD CONSTRAINT "sm_wallet_fk" FOREIGN KEY ("user_id","wallet_id") REFERENCES "public"."wallets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stashes" ADD CONSTRAINT "stashes_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_wallet_fk" FOREIGN KEY ("user_id","wallet_id") REFERENCES "public"."wallets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_to_wallet_fk" FOREIGN KEY ("user_id","to_wallet_id") REFERENCES "public"."wallets"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_sync_counters" ADD CONSTRAINT "user_sync_counters_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_user_seq_uq" ON "categories" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "devices_user_idx" ON "devices" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "le_user_seq_uq" ON "loan_entries" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "le_loan_idx" ON "loan_entries" USING btree ("loan_id");--> statement-breakpoint
CREATE INDEX "le_wallet_idx" ON "loan_entries" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "loans_user_seq_uq" ON "loans" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "loans_wallet_idx" ON "loans" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sm_user_seq_uq" ON "stash_movements" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "sm_stash_idx" ON "stash_movements" USING btree ("stash_id");--> statement-breakpoint
CREATE INDEX "sm_wallet_idx" ON "stash_movements" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stashes_user_seq_uq" ON "stashes" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "sync_mutations_received_idx" ON "sync_mutations" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tx_user_seq_uq" ON "transactions" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "tx_user_date_idx" ON "transactions" USING btree ("user_id","occurred_on");--> statement-breakpoint
CREATE INDEX "tx_wallet_idx" ON "transactions" USING btree ("wallet_id");--> statement-breakpoint
CREATE INDEX "tx_to_wallet_idx" ON "transactions" USING btree ("to_wallet_id");--> statement-breakpoint
CREATE INDEX "tx_category_idx" ON "transactions" USING btree ("category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_user_seq_uq" ON "wallets" USING btree ("user_id","server_seq");