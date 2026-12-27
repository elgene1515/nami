CREATE TABLE `spending_limits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`sync_status` text DEFAULT 'pending' NOT NULL,
	`synced_seq` integer,
	`name` text,
	`period` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency_code` text DEFAULT 'PHP' NOT NULL,
	`category_id` text,
	`starts_on` text,
	`ends_on` text,
	CONSTRAINT "sl_period_chk" CHECK("spending_limits"."period" in ('day','week','month','year','range')),
	CONSTRAINT "sl_amount_chk" CHECK("spending_limits"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE INDEX `sl_category_idx` ON `spending_limits` (`category_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `cost_minor` integer DEFAULT 0 NOT NULL;