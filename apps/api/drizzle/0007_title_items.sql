ALTER TABLE "transactions" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "items" jsonb;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_title_chk" CHECK (char_length("transactions"."title") between 1 and 100);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_items_chk" CHECK ("transactions"."items" is null or case when jsonb_typeof("transactions"."items") = 'array' then jsonb_array_length("transactions"."items") between 1 and 50 else false end);--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_detail_chk" CHECK ("transactions"."kind" <> 'transfer' or ("transactions"."title" is null and "transactions"."items" is null));