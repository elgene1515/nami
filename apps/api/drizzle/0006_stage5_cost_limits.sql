CREATE TABLE "spending_limits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT 0 NOT NULL,
	"server_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_device_id" uuid,
	"name" text,
	"period" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) DEFAULT 'PHP' NOT NULL,
	"category_id" uuid,
	"starts_on" date,
	"ends_on" date,
	CONSTRAINT "sl_period_chk" CHECK ("spending_limits"."period" in ('day', 'week', 'month', 'year', 'range')),
	CONSTRAINT "sl_amount_chk" CHECK ("spending_limits"."amount_minor" between 1 and 9007199254740991),
	CONSTRAINT "sl_range_chk" CHECK (("spending_limits"."period" = 'range' and "spending_limits"."starts_on" is not null and "spending_limits"."ends_on" is not null and "spending_limits"."starts_on" <= "spending_limits"."ends_on") or ("spending_limits"."period" <> 'range' and "spending_limits"."starts_on" is null and "spending_limits"."ends_on" is null))
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "cost_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "spending_limits" ADD CONSTRAINT "spending_limits_user_id_app_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spending_limits" ADD CONSTRAINT "sl_category_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sl_user_seq_uq" ON "spending_limits" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "sl_category_idx" ON "spending_limits" USING btree ("category_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "tx_cost_chk" CHECK ("transactions"."cost_minor" between 0 and 9007199254740991 and "transactions"."amount_minor" + "transactions"."cost_minor" <= 9007199254740991);--> statement-breakpoint

-- Custom part (written by hand, additive), like 0001:
-- 1. The sequence trigger for the new synced table.
-- 2. Balances count the cost (stage 5): an expense or a transfer takes
--    amount + cost from its wallet, an income brings amount - cost; a transfer
--    still brings the amount to the other wallet. Same columns as before, so
--    wallet_balances keeps working unchanged.
-- 3. Row-level security on, no policies, like every other table (0001, 0005).
CREATE TRIGGER spending_limits_stamp BEFORE INSERT OR UPDATE ON spending_limits
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE OR REPLACE VIEW wallet_entries WITH (security_invoker = true) AS
  SELECT t.user_id, t.wallet_id,
         CASE t.kind WHEN 'income' THEN t.amount_minor - t.cost_minor ELSE -(t.amount_minor + t.cost_minor) END AS delta_minor,
         t.occurred_on, 'transaction'::text AS source, t.id AS source_id
    FROM transactions t
   WHERE t.deleted_at IS NULL
  UNION ALL
  SELECT t.user_id, t.to_wallet_id, t.amount_minor,
         t.occurred_on, 'transfer_in', t.id
    FROM transactions t
   WHERE t.kind = 'transfer' AND t.deleted_at IS NULL
  UNION ALL
  SELECT l.user_id, l.wallet_id,
         CASE l.direction WHEN 'lent' THEN -l.principal_minor ELSE l.principal_minor END,
         l.started_on, 'loan', l.id
    FROM loans l
   WHERE l.wallet_id IS NOT NULL AND l.deleted_at IS NULL
  UNION ALL
  SELECT e.user_id, e.wallet_id,
         CASE l.direction WHEN 'lent' THEN e.amount_minor ELSE -e.amount_minor END,
         e.occurred_on, 'loan_entry', e.id
    FROM loan_entries e
    JOIN loans l ON l.id = e.loan_id
   WHERE e.kind = 'payment' AND e.wallet_id IS NOT NULL
     AND e.deleted_at IS NULL AND l.deleted_at IS NULL;
--> statement-breakpoint
ALTER TABLE "spending_limits" ENABLE ROW LEVEL SECURITY;
