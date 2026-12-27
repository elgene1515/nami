CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`icon` text,
	`color` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	CONSTRAINT "categories_kind_chk" CHECK("categories"."kind" in ('expense','income'))
);
--> statement-breakpoint
CREATE TABLE `loan_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`loan_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`wallet_id` text,
	`occurred_on` text NOT NULL,
	`note` text,
	CONSTRAINT "le_kind_chk" CHECK("loan_entries"."kind" in ('payment','charge','writeoff')),
	CONSTRAINT "le_amount_chk" CHECK("loan_entries"."amount_minor" > 0),
	CONSTRAINT "le_wallet_chk" CHECK("loan_entries"."kind" = 'payment' or "loan_entries"."wallet_id" is null)
);
--> statement-breakpoint
CREATE INDEX `le_loan_idx` ON `loan_entries` (`loan_id`);--> statement-breakpoint
CREATE INDEX `le_wallet_idx` ON `loan_entries` (`wallet_id`);--> statement-breakpoint
CREATE TABLE `loans` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`direction` text NOT NULL,
	`counterparty_name` text NOT NULL,
	`principal_minor` integer NOT NULL,
	`currency_code` text DEFAULT 'PHP' NOT NULL,
	`wallet_id` text,
	`started_on` text NOT NULL,
	`due_on` text,
	`terms_note` text,
	`archived_at` text,
	CONSTRAINT "loans_direction_chk" CHECK("loans"."direction" in ('lent','borrowed')),
	CONSTRAINT "loans_principal_chk" CHECK("loans"."principal_minor" > 0)
);
--> statement-breakpoint
CREATE INDEX `loans_wallet_idx` ON `loans` (`wallet_id`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mutation_id` text NOT NULL,
	`entity` text NOT NULL,
	`row_id` text NOT NULL,
	`op` text NOT NULL,
	`fields` text NOT NULL,
	`expect` text,
	`sent_body` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'queued' NOT NULL,
	`last_error` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `outbox_mutation_id_unique` ON `outbox` (`mutation_id`);--> statement-breakpoint
CREATE INDEX `outbox_row_idx` ON `outbox` (`row_id`);--> statement-breakpoint
CREATE TABLE `stash_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`stash_id` text NOT NULL,
	`wallet_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`note` text,
	CONSTRAINT "sm_kind_chk" CHECK("stash_movements"."kind" in ('allocate','withdraw')),
	CONSTRAINT "sm_amount_chk" CHECK("stash_movements"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE INDEX `sm_stash_idx` ON `stash_movements` (`stash_id`);--> statement-breakpoint
CREATE INDEX `sm_wallet_idx` ON `stash_movements` (`wallet_id`);--> statement-breakpoint
CREATE TABLE `stashes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`name` text NOT NULL,
	`currency_code` text DEFAULT 'PHP' NOT NULL,
	`target_minor` integer,
	`target_on` text,
	`note` text,
	`icon` text,
	`color` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text
);
--> statement-breakpoint
CREATE TABLE `sync_conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`entity` text NOT NULL,
	`row_id` text NOT NULL,
	`reason` text NOT NULL,
	`fields` text NOT NULL,
	`mine` text NOT NULL,
	`theirs` text,
	`message` text,
	`mutation_ids` text NOT NULL,
	`entries` text NOT NULL,
	`detected_at` text NOT NULL,
	`resolved_at` text,
	`resolution` text
);
--> statement-breakpoint
CREATE INDEX `conflicts_row_idx` ON `sync_conflicts` (`row_id`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`kind` text NOT NULL,
	`wallet_id` text NOT NULL,
	`to_wallet_id` text,
	`category_id` text,
	`amount_minor` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`note` text,
	CONSTRAINT "tx_kind_chk" CHECK("transactions"."kind" in ('expense','income','transfer')),
	CONSTRAINT "tx_amount_chk" CHECK("transactions"."amount_minor" > 0),
	CONSTRAINT "tx_shape_chk" CHECK(("transactions"."kind" = 'transfer' and "transactions"."to_wallet_id" is not null and "transactions"."to_wallet_id" <> "transactions"."wallet_id" and "transactions"."category_id" is null) or ("transactions"."kind" <> 'transfer' and "transactions"."to_wallet_id" is null))
);
--> statement-breakpoint
CREATE INDEX `tx_wallet_day_idx` ON `transactions` (`wallet_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `tx_to_wallet_idx` ON `transactions` (`to_wallet_id`);--> statement-breakpoint
CREATE INDEX `tx_day_idx` ON `transactions` (`occurred_on`);--> statement-breakpoint
CREATE INDEX `tx_category_idx` ON `transactions` (`category_id`);--> statement-breakpoint
CREATE TABLE `wallets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`currency_code` text DEFAULT 'PHP' NOT NULL,
	`opening_balance_minor` integer DEFAULT 0 NOT NULL,
	`icon` text,
	`color` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	CONSTRAINT "wallets_kind_chk" CHECK("wallets"."kind" in ('cash','bank','ewallet','credit','other'))
);
