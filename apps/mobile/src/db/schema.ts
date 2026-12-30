// The phone's SQLite tables (02-schema.md, sections 3 to 5.1), Drizzle sqlite-core.
// Property names are the column names (snake_case), so a row read from SQLite
// has the same field names as the sync contract in packages/shared.
// No foreign keys on the phone: a pulled child can arrive before its parent
// (03-sync.md, section 11). Migrations: `npm run db:generate -w apps/mobile`.
import { sql } from 'drizzle-orm';
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

const money = (name: string) => integer(name, { mode: 'number' });

/** Columns every synced table starts with; the last two are phone only. */
const synced = () => ({
  id: text('id').primaryKey(), // UUID v7 made on the device (fixed v5 for default categories)
  user_id: text('user_id').notNull(),
  created_at: text('created_at').notNull(), // ISO UTC, device clock, display only
  updated_at: text('updated_at').notNull(),
  deleted_at: text('deleted_at'), // soft delete; null = live
  sync_status: text('sync_status', { enum: ['pending', 'synced', 'conflict'] })
    .notNull()
    .default('pending'),
  synced_seq: integer('synced_seq'), // server_seq last applied here
});

export const wallets = sqliteTable(
  'wallets',
  {
    ...synced(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['cash', 'bank', 'ewallet', 'credit', 'other'] }).notNull(),
    currency_code: text('currency_code').notNull().default('PHP'),
    opening_balance_minor: money('opening_balance_minor').notNull().default(0),
    icon: text('icon'),
    color: text('color'),
    sort_order: integer('sort_order').notNull().default(0),
    archived_at: text('archived_at'),
    // Stage 4: bank, e-wallet or card number (checked by the shared contract before saving).
    account_number: text('account_number'),
  },
  (t) => [check('wallets_kind_chk', sql`${t.kind} in ('cash','bank','ewallet','credit','other')`)],
);

export const categories = sqliteTable(
  'categories',
  {
    ...synced(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['expense', 'income'] }).notNull(),
    icon: text('icon'),
    color: text('color'),
    sort_order: integer('sort_order').notNull().default(0),
    archived_at: text('archived_at'),
  },
  (t) => [check('categories_kind_chk', sql`${t.kind} in ('expense','income')`)],
);

export const transactions = sqliteTable(
  'transactions',
  {
    ...synced(),
    kind: text('kind', { enum: ['expense', 'income', 'transfer'] }).notNull(),
    wallet_id: text('wallet_id').notNull(),
    to_wallet_id: text('to_wallet_id'),
    category_id: text('category_id'),
    amount_minor: money('amount_minor').notNull(),
    occurred_on: text('occurred_on').notNull(), // 'YYYY-MM-DD'
    note: text('note'),
    // Stage 5 (phone migration 0002): an optional cost (fee); 0 = none. No
    // CHECK here: SQLite can only add one by copying the whole table, so the
    // migration stays a plain ADD COLUMN; the shared row schema keeps it at 0
    // or more on this phone, and the server's tx_cost_chk checks every push.
    cost_minor: money('cost_minor').notNull().default(0),
    // SCHEMA_VERSION 4 (phone migration 0003): an optional title, and the item
    // rows as JSON text ([{ name, amount_minor }], null = none). Plain ADD
    // COLUMNs again, no CHECKs (see cost_minor); the shared row schema keeps the
    // rules on this phone (expense and income only, items add up to the
    // amount), and the server's CHECKs and contract check every push.
    title: text('title'),
    items: text('items', { mode: 'json' }).$type<Array<{ name: string; amount_minor: number }> | null>(),
  },
  (t) => [
    check('tx_kind_chk', sql`${t.kind} in ('expense','income','transfer')`),
    check('tx_amount_chk', sql`${t.amount_minor} > 0`),
    check(
      'tx_shape_chk',
      sql`(${t.kind} = 'transfer' and ${t.to_wallet_id} is not null and ${t.to_wallet_id} <> ${t.wallet_id} and ${t.category_id} is null) or (${t.kind} <> 'transfer' and ${t.to_wallet_id} is null)`,
    ),
    index('tx_wallet_day_idx').on(t.wallet_id, t.occurred_on),
    index('tx_to_wallet_idx').on(t.to_wallet_id),
    index('tx_day_idx').on(t.occurred_on),
    index('tx_category_idx').on(t.category_id),
  ],
);

export const stashes = sqliteTable('stashes', {
  ...synced(),
  name: text('name').notNull(),
  currency_code: text('currency_code').notNull().default('PHP'),
  target_minor: money('target_minor'),
  target_on: text('target_on'),
  note: text('note'),
  icon: text('icon'),
  color: text('color'),
  sort_order: integer('sort_order').notNull().default(0),
  archived_at: text('archived_at'),
});

export const stash_movements = sqliteTable(
  'stash_movements',
  {
    ...synced(),
    stash_id: text('stash_id').notNull(),
    wallet_id: text('wallet_id').notNull(),
    kind: text('kind', { enum: ['allocate', 'withdraw'] }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    occurred_on: text('occurred_on').notNull(),
    note: text('note'),
  },
  (t) => [
    check('sm_kind_chk', sql`${t.kind} in ('allocate','withdraw')`),
    check('sm_amount_chk', sql`${t.amount_minor} > 0`),
    index('sm_stash_idx').on(t.stash_id),
    index('sm_wallet_idx').on(t.wallet_id),
  ],
);

export const loans = sqliteTable(
  'loans',
  {
    ...synced(),
    direction: text('direction', { enum: ['lent', 'borrowed'] }).notNull(),
    counterparty_name: text('counterparty_name').notNull(),
    principal_minor: money('principal_minor').notNull(),
    currency_code: text('currency_code').notNull().default('PHP'),
    wallet_id: text('wallet_id'),
    started_on: text('started_on').notNull(),
    due_on: text('due_on'),
    terms_note: text('terms_note'),
    archived_at: text('archived_at'),
  },
  (t) => [
    check('loans_direction_chk', sql`${t.direction} in ('lent','borrowed')`),
    check('loans_principal_chk', sql`${t.principal_minor} > 0`),
    index('loans_wallet_idx').on(t.wallet_id),
  ],
);

export const loan_entries = sqliteTable(
  'loan_entries',
  {
    ...synced(),
    loan_id: text('loan_id').notNull(),
    kind: text('kind', { enum: ['payment', 'charge', 'writeoff'] }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    wallet_id: text('wallet_id'),
    occurred_on: text('occurred_on').notNull(),
    note: text('note'),
  },
  (t) => [
    check('le_kind_chk', sql`${t.kind} in ('payment','charge','writeoff')`),
    check('le_amount_chk', sql`${t.amount_minor} > 0`),
    check('le_wallet_chk', sql`${t.kind} = 'payment' or ${t.wallet_id} is null`),
    index('le_loan_idx').on(t.loan_id),
    index('le_wallet_idx').on(t.wallet_id),
  ],
);

/** Stage 5: optional spending limits (packages/shared/src/limits.ts). */
export const spending_limits = sqliteTable(
  'spending_limits',
  {
    ...synced(),
    name: text('name'),
    period: text('period', { enum: ['day', 'week', 'month', 'year', 'range'] }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    currency_code: text('currency_code').notNull().default('PHP'),
    category_id: text('category_id'),
    starts_on: text('starts_on'),
    ends_on: text('ends_on'),
  },
  (t) => [
    check('sl_period_chk', sql`${t.period} in ('day','week','month','year','range')`),
    check('sl_amount_chk', sql`${t.amount_minor} > 0`),
    index('sl_category_idx').on(t.category_id),
  ],
);

// ---- phone-only sync tables (02-schema.md, section 5.1) ----------------------

/** The queue of local changes the server has not confirmed yet. */
export const outbox = sqliteTable(
  'outbox',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }), // order of the user's actions
    mutation_id: text('mutation_id').notNull().unique(), // the idempotency key
    entity: text('entity').notNull(),
    row_id: text('row_id').notNull(),
    op: text('op', { enum: ['create', 'update', 'delete'] }).notNull(),
    fields: text('fields', { mode: 'json' }).$type<string[]>().notNull(),
    expect: text('expect', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    sent_body: text('sent_body', { mode: 'json' }).$type<Record<string, unknown> | null>(), // frozen at first send
    attempts: integer('attempts').notNull().default(0),
    state: text('state', { enum: ['queued', 'deferred'] }).notNull().default('queued'),
    last_error: text('last_error'),
    created_at: text('created_at').notNull(),
  },
  (t) => [index('outbox_row_idx').on(t.row_id)],
);

/** One removed outbox entry, kept in a conflict so "Discard" and "Try again" can use it. */
export interface KeptEntry {
  entity: string;
  row_id: string;
  op: 'create' | 'update' | 'delete';
  fields: string[];
  expect: Record<string, unknown> | null;
}

/** Changes the server did not accept, for the user to decide. Never synced. */
export const sync_conflicts = sqliteTable(
  'sync_conflicts',
  {
    id: text('id').primaryKey(),
    entity: text('entity').notNull(),
    row_id: text('row_id').notNull(),
    reason: text('reason', { enum: ['edit_edit', 'edit_deleted', 'delete_edited', 'has_children', 'rejected'] }).notNull(),
    fields: text('fields', { mode: 'json' }).$type<string[]>().notNull(),
    mine: text('mine', { mode: 'json' }).$type<Record<string, unknown>>().notNull(), // what this phone tried to save
    theirs: text('theirs', { mode: 'json' }).$type<Record<string, unknown> | null>(), // the server's row, if any
    message: text('message'),
    mutation_ids: text('mutation_ids', { mode: 'json' }).$type<string[]>().notNull(),
    entries: text('entries', { mode: 'json' }).$type<KeptEntry[]>().notNull(), // the outbox entries it took out
    detected_at: text('detected_at').notNull(),
    resolved_at: text('resolved_at'),
    resolution: text('resolution', { enum: ['kept_mine', 'kept_theirs', 'discarded'] }),
  },
  (t) => [index('conflicts_row_idx').on(t.row_id)],
);

/** Small key/value table: device_id, user_id, dataset_id, pull_cursor, ... */
export const sync_state = sqliteTable('sync_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const SYNCED_TABLES = { wallets, categories, transactions, stashes, stash_movements, loans, loan_entries, spending_limits } as const;
