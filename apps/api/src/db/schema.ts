// Server schema (PostgreSQL, Drizzle pg-core), see docs/design/02-schema.md.
// Property names are the column names (snake_case), which are also the wire
// names, so rows go to and from JSON without any renaming.
//
// This file imports nothing from @nami/shared on purpose: drizzle-kit loads it
// on its own. test/config-schema.test.ts checks that the lists below match the shared
// contract.
import { type SQL, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const WALLET_KINDS = ['cash', 'bank', 'ewallet', 'credit', 'other'] as const;
/** Longest wallet number (same as ACCOUNT_NUMBER_MAX in the shared contract). */
export const ACCOUNT_NUMBER_MAX = 40;
export const CATEGORY_KINDS = ['expense', 'income'] as const;
export const TRANSACTION_KINDS = ['expense', 'income', 'transfer'] as const;
/** Migration 0007: longest transaction title and most item rows (same as TITLE_MAX and MAX_ITEMS in the shared contract). */
export const TITLE_MAX = 100;
export const MAX_ITEMS = 50;
export const STASH_MOVEMENT_KINDS = ['allocate', 'withdraw'] as const;
export const LOAN_DIRECTIONS = ['lent', 'borrowed'] as const;
export const LOAN_ENTRY_KINDS = ['payment', 'charge', 'writeoff'] as const;
/** Stage 5: spending limit periods (weeks run Monday to Sunday). */
export const SPENDING_PERIODS = ['day', 'week', 'month', 'year', 'range'] as const;
export const PLATFORMS = ['android', 'ios', 'web'] as const;
export const OUTCOMES = ['applied', 'unchanged', 'conflict', 'rejected'] as const;
/** Stage 4 part B: what an email code is for (same as the API's auth/codes.ts). */
export const AUTH_CODE_PURPOSES = ['verify', 'reset'] as const;
/** Usernames: lower case, 3 to 30 (same rule as USERNAME_MIN/MAX and checkUsername in the shared contract). */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const USERNAME_PATTERN = '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$';

const MAX_MINOR = '9007199254740991';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const money = (name: string) => bigint(name, { mode: 'number' });
const inList = (col: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${col} in (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`;
const amountCheck = (col: AnyPgColumn): SQL => sql`${col} between 1 and ${sql.raw(MAX_MINOR)}`;

export const app_users = pgTable(
  'app_users',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull().unique(),
    display_name: text('display_name'),
    created_at: ts('created_at').notNull().defaultNow(),
    // Stage 4 part B (migration 0004): accounts. Users from before (dev
    // sign-in) have none of these; they sign up with the same email, verify
    // it, and keep their data (same id).
    username: text('username').unique(),
    /** scrypt hash (auth/passwords.ts); null = never signed up (a dev sign-in user from before) */
    password_hash: text('password_hash'),
    pin_hash: text('pin_hash'),
    /** null until the email code was entered: no sign-in before that */
    email_verified_at: ts('email_verified_at'),
    /** in every token; a password reset raises it, so tokens issued before stop working */
    session_version: integer('session_version').notNull().default(0),
    password_failures: integer('password_failures').notNull().default(0),
    password_locked_until: ts('password_locked_until'),
    pin_failures: integer('pin_failures').notNull().default(0),
    /** set after too many wrong PINs; cleared by the next password sign-in */
    pin_locked_at: ts('pin_locked_at'),
    first_name: text('first_name'),
    middle_name: text('middle_name'),
    last_name: text('last_name'),
    suffix: text('suffix'),
    birth_date: date('birth_date', { mode: 'string' }),
    mobile_number: text('mobile_number'),
    address: text('address'),
    updated_at: ts('updated_at'),
  },
  (t) => [
    check(
      'app_users_username_chk',
      sql`${t.username} is null or (char_length(${t.username}) between ${sql.raw(String(USERNAME_MIN))} and ${sql.raw(String(USERNAME_MAX))} and ${t.username} ~ '${sql.raw(USERNAME_PATTERN)}')`,
    ),
    check('app_users_counts_chk', sql`${t.session_version} >= 0 and ${t.password_failures} >= 0 and ${t.pin_failures} >= 0`),
  ],
);

/** One-time email codes (sign-up verification, password reset), stored hashed. Server only. */
export const auth_codes = pgTable(
  'auth_codes',
  {
    id: uuid('id').primaryKey(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => app_users.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: AUTH_CODE_PURPOSES }).notNull(),
    code_hash: text('code_hash').notNull(),
    created_at: ts('created_at').notNull(),
    expires_at: ts('expires_at').notNull(),
    tries: integer('tries').notNull().default(0),
    used_at: ts('used_at'),
  },
  (t) => [
    index('auth_codes_user_purpose_idx').on(t.user_id, t.purpose),
    check('auth_codes_purpose_chk', inList(t.purpose, AUTH_CODE_PURPOSES)),
    check('auth_codes_tries_chk', sql`${t.tries} >= 0`),
  ],
);

/** Columns every synced table starts with. server_seq and server_updated_at are set by the trigger. */
const synced = () => ({
  id: uuid('id').primaryKey(),
  user_id: uuid('user_id')
    .notNull()
    .references(() => app_users.id),
  created_at: ts('created_at').notNull(),
  updated_at: ts('updated_at').notNull(),
  deleted_at: ts('deleted_at'),
  server_seq: bigint('server_seq', { mode: 'number' }).notNull().default(0),
  server_updated_at: ts('server_updated_at').notNull().defaultNow(),
  last_device_id: uuid('last_device_id'),
});

export const wallets = pgTable(
  'wallets',
  {
    ...synced(),
    name: text('name').notNull(),
    kind: text('kind', { enum: WALLET_KINDS }).notNull(),
    currency_code: char('currency_code', { length: 3 }).notNull().default('PHP'),
    opening_balance_minor: money('opening_balance_minor').notNull().default(0),
    icon: text('icon'),
    color: text('color'),
    sort_order: integer('sort_order').notNull().default(0),
    archived_at: ts('archived_at'),
    // Stage 4 (migration 0003): bank, e-wallet or card number, kept in full, shown masked.
    account_number: text('account_number'),
  },
  (t) => [
    unique('wallets_user_id_id_uq').on(t.user_id, t.id),
    uniqueIndex('wallets_user_seq_uq').on(t.user_id, t.server_seq),
    check('wallets_kind_chk', inList(t.kind, WALLET_KINDS)),
    check('wallets_opening_chk', sql`abs(${t.opening_balance_minor}) <= ${sql.raw(MAX_MINOR)}`),
    check('wallets_account_number_chk', sql`char_length(${t.account_number}) between 1 and ${sql.raw(String(ACCOUNT_NUMBER_MAX))}`),
  ],
);

export const categories = pgTable(
  'categories',
  {
    ...synced(),
    name: text('name').notNull(),
    kind: text('kind', { enum: CATEGORY_KINDS }).notNull(),
    icon: text('icon'),
    color: text('color'),
    sort_order: integer('sort_order').notNull().default(0),
    archived_at: ts('archived_at'),
  },
  (t) => [
    unique('categories_user_id_id_uq').on(t.user_id, t.id),
    uniqueIndex('categories_user_seq_uq').on(t.user_id, t.server_seq),
    check('categories_kind_chk', inList(t.kind, CATEGORY_KINDS)),
  ],
);

export const transactions = pgTable(
  'transactions',
  {
    ...synced(),
    kind: text('kind', { enum: TRANSACTION_KINDS }).notNull(),
    wallet_id: uuid('wallet_id').notNull(),
    to_wallet_id: uuid('to_wallet_id'),
    category_id: uuid('category_id'),
    amount_minor: money('amount_minor').notNull(),
    occurred_on: date('occurred_on', { mode: 'string' }).notNull(),
    note: text('note'),
    // Stage 5 (migration 0006): an optional cost (fee); 0 = none. See wallet_entries.
    cost_minor: money('cost_minor').notNull().default(0),
    // Migration 0007 (SCHEMA_VERSION 4): an optional title, and optional item
    // rows [{ name, amount_minor }] whose total is the amount (checked by the
    // shared contract before a row is written). Expense and income only.
    title: text('title'),
    items: jsonb('items'),
  },
  (t) => [
    uniqueIndex('tx_user_seq_uq').on(t.user_id, t.server_seq),
    index('tx_user_date_idx').on(t.user_id, t.occurred_on),
    index('tx_wallet_idx').on(t.wallet_id),
    index('tx_to_wallet_idx').on(t.to_wallet_id),
    index('tx_category_idx').on(t.category_id),
    foreignKey({
      name: 'tx_wallet_fk',
      columns: [t.user_id, t.wallet_id],
      foreignColumns: [wallets.user_id, wallets.id],
    }),
    foreignKey({
      name: 'tx_to_wallet_fk',
      columns: [t.user_id, t.to_wallet_id],
      foreignColumns: [wallets.user_id, wallets.id],
    }),
    foreignKey({
      name: 'tx_category_fk',
      columns: [t.user_id, t.category_id],
      foreignColumns: [categories.user_id, categories.id],
    }),
    check('tx_kind_chk', inList(t.kind, TRANSACTION_KINDS)),
    check('tx_amount_chk', amountCheck(t.amount_minor)),
    check('tx_cost_chk', sql`${t.cost_minor} between 0 and ${sql.raw(MAX_MINOR)} and ${t.amount_minor} + ${t.cost_minor} <= ${sql.raw(MAX_MINOR)}`),
    check(
      'tx_shape_chk',
      sql`(${t.kind} = 'transfer' and ${t.to_wallet_id} is not null and ${t.to_wallet_id} <> ${t.wallet_id} and ${t.category_id} is null) or (${t.kind} <> 'transfer' and ${t.to_wallet_id} is null)`,
    ),
    check('tx_title_chk', sql`char_length(${t.title}) between 1 and ${sql.raw(String(TITLE_MAX))}`),
    check(
      'tx_items_chk',
      sql`${t.items} is null or case when jsonb_typeof(${t.items}) = 'array' then jsonb_array_length(${t.items}) between 1 and ${sql.raw(String(MAX_ITEMS))} else false end`,
    ),
    check('tx_detail_chk', sql`${t.kind} <> 'transfer' or (${t.title} is null and ${t.items} is null)`),
  ],
);

export const stashes = pgTable(
  'stashes',
  {
    ...synced(),
    name: text('name').notNull(),
    currency_code: char('currency_code', { length: 3 }).notNull().default('PHP'),
    target_minor: money('target_minor'),
    target_on: date('target_on', { mode: 'string' }),
    note: text('note'),
    icon: text('icon'),
    color: text('color'),
    sort_order: integer('sort_order').notNull().default(0),
    archived_at: ts('archived_at'),
  },
  (t) => [
    unique('stashes_user_id_id_uq').on(t.user_id, t.id),
    uniqueIndex('stashes_user_seq_uq').on(t.user_id, t.server_seq),
    check('stashes_target_chk', sql`${t.target_minor} is null or ${amountCheck(t.target_minor)}`),
  ],
);

export const stash_movements = pgTable(
  'stash_movements',
  {
    ...synced(),
    stash_id: uuid('stash_id').notNull(),
    wallet_id: uuid('wallet_id').notNull(),
    kind: text('kind', { enum: STASH_MOVEMENT_KINDS }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    occurred_on: date('occurred_on', { mode: 'string' }).notNull(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('sm_user_seq_uq').on(t.user_id, t.server_seq),
    index('sm_stash_idx').on(t.stash_id),
    index('sm_wallet_idx').on(t.wallet_id),
    foreignKey({
      name: 'sm_stash_fk',
      columns: [t.user_id, t.stash_id],
      foreignColumns: [stashes.user_id, stashes.id],
    }),
    foreignKey({
      name: 'sm_wallet_fk',
      columns: [t.user_id, t.wallet_id],
      foreignColumns: [wallets.user_id, wallets.id],
    }),
    check('sm_kind_chk', inList(t.kind, STASH_MOVEMENT_KINDS)),
    check('sm_amount_chk', amountCheck(t.amount_minor)),
  ],
);

export const loans = pgTable(
  'loans',
  {
    ...synced(),
    direction: text('direction', { enum: LOAN_DIRECTIONS }).notNull(),
    counterparty_name: text('counterparty_name').notNull(),
    principal_minor: money('principal_minor').notNull(),
    currency_code: char('currency_code', { length: 3 }).notNull().default('PHP'),
    wallet_id: uuid('wallet_id'),
    started_on: date('started_on', { mode: 'string' }).notNull(),
    due_on: date('due_on', { mode: 'string' }),
    terms_note: text('terms_note'),
    archived_at: ts('archived_at'),
  },
  (t) => [
    unique('loans_user_id_id_uq').on(t.user_id, t.id),
    uniqueIndex('loans_user_seq_uq').on(t.user_id, t.server_seq),
    index('loans_wallet_idx').on(t.wallet_id),
    foreignKey({
      name: 'loans_wallet_fk',
      columns: [t.user_id, t.wallet_id],
      foreignColumns: [wallets.user_id, wallets.id],
    }),
    check('loans_direction_chk', inList(t.direction, LOAN_DIRECTIONS)),
    check('loans_principal_chk', amountCheck(t.principal_minor)),
  ],
);

export const loan_entries = pgTable(
  'loan_entries',
  {
    ...synced(),
    loan_id: uuid('loan_id').notNull(),
    kind: text('kind', { enum: LOAN_ENTRY_KINDS }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    wallet_id: uuid('wallet_id'),
    occurred_on: date('occurred_on', { mode: 'string' }).notNull(),
    note: text('note'),
  },
  (t) => [
    uniqueIndex('le_user_seq_uq').on(t.user_id, t.server_seq),
    index('le_loan_idx').on(t.loan_id),
    index('le_wallet_idx').on(t.wallet_id),
    foreignKey({
      name: 'le_loan_fk',
      columns: [t.user_id, t.loan_id],
      foreignColumns: [loans.user_id, loans.id],
    }),
    foreignKey({
      name: 'le_wallet_fk',
      columns: [t.user_id, t.wallet_id],
      foreignColumns: [wallets.user_id, wallets.id],
    }),
    check('le_kind_chk', inList(t.kind, LOAN_ENTRY_KINDS)),
    check('le_amount_chk', amountCheck(t.amount_minor)),
    check('le_wallet_chk', sql`${t.kind} = 'payment' or ${t.wallet_id} is null`),
  ],
);

// ---- server-only sync tables ------------------------------------------------

/**
 * Stage 5 (migration 0006): optional spending limits. Spending counted =
 * expense amounts plus every cost in the window, in category_id when set
 * (packages/shared/src/limits.ts; GET /api/spending-limits).
 */
export const spending_limits = pgTable(
  'spending_limits',
  {
    ...synced(),
    name: text('name'),
    period: text('period', { enum: SPENDING_PERIODS }).notNull(),
    amount_minor: money('amount_minor').notNull(),
    currency_code: char('currency_code', { length: 3 }).notNull().default('PHP'),
    category_id: uuid('category_id'),
    starts_on: date('starts_on', { mode: 'string' }),
    ends_on: date('ends_on', { mode: 'string' }),
  },
  (t) => [
    uniqueIndex('sl_user_seq_uq').on(t.user_id, t.server_seq),
    index('sl_category_idx').on(t.category_id),
    foreignKey({
      name: 'sl_category_fk',
      columns: [t.user_id, t.category_id],
      foreignColumns: [categories.user_id, categories.id],
    }),
    check('sl_period_chk', inList(t.period, SPENDING_PERIODS)),
    check('sl_amount_chk', amountCheck(t.amount_minor)),
    check(
      'sl_range_chk',
      sql`(${t.period} = 'range' and ${t.starts_on} is not null and ${t.ends_on} is not null and ${t.starts_on} <= ${t.ends_on}) or (${t.period} <> 'range' and ${t.starts_on} is null and ${t.ends_on} is null)`,
    ),
  ],
);

export const user_sync_counters = pgTable('user_sync_counters', {
  user_id: uuid('user_id')
    .primaryKey()
    .references(() => app_users.id),
  last_seq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
});

export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey(),
    user_id: uuid('user_id')
      .notNull()
      .references(() => app_users.id),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    label: text('label'),
    created_at: ts('created_at').notNull().defaultNow(),
    last_push_at: ts('last_push_at'),
    last_pull_at: ts('last_pull_at'),
    last_pull_cursor: bigint('last_pull_cursor', { mode: 'number' }),
  },
  (t) => [index('devices_user_idx').on(t.user_id), check('devices_platform_chk', inList(t.platform, PLATFORMS))],
);

/** The retry log: one line per processed mutation, written in the same transaction as the change. */
export const sync_mutations = pgTable(
  'sync_mutations',
  {
    user_id: uuid('user_id').notNull(),
    mutation_id: uuid('mutation_id').notNull(),
    device_id: uuid('device_id').notNull(),
    entity: text('entity').notNull(),
    row_id: uuid('row_id').notNull(),
    outcome: text('outcome', { enum: OUTCOMES }).notNull(),
    result_seq: bigint('result_seq', { mode: 'number' }),
    /** reason, fields, message and restored parents, so a replay gives the same answer */
    detail: jsonb('detail').$type<{
      reason?: string;
      fields?: string[];
      message?: string;
      restored?: Array<{ entity: string; id: string }>;
    }>(),
    received_at: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'sync_mutations_pk', columns: [t.user_id, t.mutation_id] }),
    index('sync_mutations_received_idx').on(t.received_at),
    check('sync_mutations_outcome_chk', inList(t.outcome, OUTCOMES)),
  ],
);

export const server_meta = pgTable('server_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** The eight synced tables by entity name (spending_limits: stage 5). */
export const SYNCED_TABLES = {
  wallets,
  categories,
  transactions,
  stashes,
  stash_movements,
  loans,
  loan_entries,
  spending_limits,
} as const;
