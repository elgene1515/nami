-- Custom migration (written by hand; drizzle-kit does not generate these).
-- 1. The sequence trigger: every insert/update of a synced row takes the next
--    number from the user's own counter row, which locks that row until commit.
--    So for one user, server_seq order = commit order (docs/03-sync.md, section 8).
-- 2. Balance views (docs/02-schema.md, section 6).
-- 3. Row-level security on, no policies (closes Supabase's public REST access later).
-- 4. dataset_id: a random ID for this database; phones notice a reset or a move.

CREATE FUNCTION nami_stamp_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'user_id cannot change';
  END IF;

  UPDATE user_sync_counters
     SET last_seq = last_seq + 1
   WHERE user_id = NEW.user_id
  RETURNING last_seq INTO NEW.server_seq;

  IF NEW.server_seq IS NULL THEN
    RAISE EXCEPTION 'no sync counter for user %', NEW.user_id;
  END IF;

  NEW.server_updated_at := now();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER wallets_stamp BEFORE INSERT OR UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER categories_stamp BEFORE INSERT OR UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER transactions_stamp BEFORE INSERT OR UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER stashes_stamp BEFORE INSERT OR UPDATE ON stashes
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER stash_movements_stamp BEFORE INSERT OR UPDATE ON stash_movements
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER loans_stamp BEFORE INSERT OR UPDATE ON loans
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint
CREATE TRIGGER loan_entries_stamp BEFORE INSERT OR UPDATE ON loan_entries
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
--> statement-breakpoint

-- security_invoker: the view runs with the caller's rights, so row-level
-- security still applies through it (matters on Supabase).
CREATE VIEW wallet_entries WITH (security_invoker = true) AS
  SELECT t.user_id, t.wallet_id,
         CASE t.kind WHEN 'income' THEN t.amount_minor ELSE -t.amount_minor END AS delta_minor,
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
CREATE VIEW wallet_balances WITH (security_invoker = true) AS
  SELECT w.user_id, w.id AS wallet_id,
         (w.opening_balance_minor + COALESCE(SUM(e.delta_minor), 0))::bigint AS balance_minor
    FROM wallets w
    LEFT JOIN wallet_entries e ON e.wallet_id = w.id
   WHERE w.deleted_at IS NULL
   GROUP BY w.user_id, w.id, w.opening_balance_minor;
--> statement-breakpoint
CREATE VIEW stash_wallet_totals WITH (security_invoker = true) AS
  SELECT m.user_id, m.stash_id, m.wallet_id,
         SUM(CASE m.kind WHEN 'allocate' THEN m.amount_minor ELSE -m.amount_minor END)::bigint AS saved_minor
    FROM stash_movements m
    JOIN stashes s ON s.id = m.stash_id
   WHERE m.deleted_at IS NULL AND s.deleted_at IS NULL
   GROUP BY m.user_id, m.stash_id, m.wallet_id;
--> statement-breakpoint
CREATE VIEW loan_balances WITH (security_invoker = true) AS
  SELECT l.user_id, l.id AS loan_id,
         (l.principal_minor
          + COALESCE(SUM(CASE e.kind WHEN 'charge' THEN e.amount_minor ELSE -e.amount_minor END), 0))::bigint
           AS outstanding_minor
    FROM loans l
    LEFT JOIN loan_entries e ON e.loan_id = l.id AND e.deleted_at IS NULL
   WHERE l.deleted_at IS NULL
   GROUP BY l.user_id, l.id, l.principal_minor;
--> statement-breakpoint

ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE wallets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE stashes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE stash_movements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE loans ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE loan_entries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE user_sync_counters ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE sync_mutations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE server_meta ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

INSERT INTO server_meta (key, value)
VALUES ('dataset_id', gen_random_uuid()::text)
ON CONFLICT (key) DO NOTHING;
