// The sync contract: one zod schema per synced table, using the column names
// (the wire format). Phone, web and server all validate against these.
import { z } from 'zod';
import { isCalendarDate, isIsoTimestamp } from './dates';
import { SAFE_TEXT_MESSAGE, isSafeText } from './text';
import { UUID_RE } from './ids';
import { MAX_MINOR, SUPPORTED_CURRENCIES } from './money';

export const ENTITIES = [
  'wallets',
  'categories',
  'transactions',
  'stashes',
  'stash_movements',
  'loans',
  'loan_entries',
  // Stage 5 (SCHEMA_VERSION 3): optional spending limits.
  'spending_limits',
] as const;
export type Entity = (typeof ENTITIES)[number];

export function isEntity(value: unknown): value is Entity {
  return typeof value === 'string' && (ENTITIES as readonly string[]).includes(value);
}

export const WALLET_KINDS = ['cash', 'bank', 'ewallet', 'credit', 'other'] as const;
export const CATEGORY_KINDS = ['expense', 'income'] as const;
export const TRANSACTION_KINDS = ['expense', 'income', 'transfer'] as const;
export const STASH_MOVEMENT_KINDS = ['allocate', 'withdraw'] as const;
export const LOAN_DIRECTIONS = ['lent', 'borrowed'] as const;
export const LOAN_ENTRY_KINDS = ['payment', 'charge', 'writeoff'] as const;
/** Stage 5: how long a spending limit's window is. Weeks run Monday to Sunday. */
export const SPENDING_PERIODS = ['day', 'week', 'month', 'year', 'range'] as const;

// ---- primitives ----------------------------------------------------------

export const zUuid = z.string().regex(UUID_RE, { message: 'must be a lowercase UUID' });
export const zIsoTime = z
  .string()
  .refine(isIsoTimestamp, { message: 'must be an ISO-8601 UTC timestamp ending in Z' });
export const zCalendarDate = z
  .string()
  .refine(isCalendarDate, { message: 'must be a calendar date like 2026-12-22' });
export const zMinorAmount = z.number().int().min(1).max(MAX_MINOR);
/** Stage 5: a transaction's optional cost (fee): 0 or more, 0 when there is none. */
export const zCostMinor = z.number().int().min(0).max(MAX_MINOR);
export const zSignedMinor = z.number().int().min(-MAX_MINOR).max(MAX_MINOR);
export const zCurrency = z.enum(SUPPORTED_CURRENCIES);
/** A trimmed, non-empty name of at most `max` characters. */
const zNameOf = (max: number) => z.string().trim().min(1).max(max).refine(isSafeText, { message: SAFE_TEXT_MESSAGE });
const zName = zNameOf(100);
const zOptName = zName.nullable();
const zOptText = (max: number) => z.string().max(max).refine(isSafeText, { message: SAFE_TEXT_MESSAGE }).nullable();
const zSortOrder = z.number().int().min(-1_000_000).max(1_000_000);
/** #rrggbb only (garp-stage2-web N2: the web puts it into a style). */
/**
 * A bank account, e-wallet or card number (stage 4): kept in full, shown
 * masked. Letters, digits, spaces and dashes (IBANs have letters), 1 to 40.
 */
export const ACCOUNT_NUMBER_MAX = 40;
export const ACCOUNT_NUMBER_RE = /^[0-9A-Za-z](?:[0-9A-Za-z -]*[0-9A-Za-z])?$/;
/** The wallet kinds that can carry a number. */
export const NUMBERED_WALLET_KINDS: readonly string[] = ['bank', 'ewallet', 'credit'];
const zAccountNumber = z
  .string()
  .trim()
  .min(1)
  .max(ACCOUNT_NUMBER_MAX)
  .regex(ACCOUNT_NUMBER_RE, { message: 'use letters, digits, spaces or dashes' })
  .nullable();
const zColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, { message: 'must be a color like #0f766e' }).nullable();

/**
 * SCHEMA_VERSION 4: a transaction's optional title and item rows (expense and
 * income only). The items are kept on the transaction itself, so they always
 * sync together with its amount, which is exactly their total.
 */
export const TITLE_MAX = 100;
export const ITEM_NAME_MAX = 100;
export const MAX_ITEMS = 50;

/** One item row: what it was for (1 to 100 characters, trimmed) and its amount (more than 0). */
export interface TransactionItem {
  name: string;
  amount_minor: number;
}

/** A transaction's title: like a name, at most TITLE_MAX characters; null when there is none. */
const zTitle = zNameOf(TITLE_MAX).nullable();
const zItem = z.object({ name: zNameOf(ITEM_NAME_MAX), amount_minor: zMinorAmount }).strict();
/** 1 to 50 rows; null when the transaction has none. */
const zItems = z.array(zItem).min(1).max(MAX_ITEMS).nullable();

const baseShape = {
  id: zUuid,
  user_id: zUuid,
  created_at: zIsoTime,
  updated_at: zIsoTime,
  deleted_at: zIsoTime.nullable(),
};

// ---- tables ----------------------------------------------------------------

const walletShape = {
  ...baseShape,
  name: zName,
  kind: z.enum(WALLET_KINDS),
  currency_code: zCurrency,
  opening_balance_minor: zSignedMinor,
  // Stage 4, SCHEMA_VERSION 2. An M field; not tied to the kind on the server, so two
  // devices changing the kind and the number at once are never refused (the forms clear it).
  account_number: zAccountNumber,
  icon: zOptText(50),
  color: zColor,
  sort_order: zSortOrder,
  archived_at: zIsoTime.nullable(),
};

const categoryShape = {
  ...baseShape,
  name: zName,
  kind: z.enum(CATEGORY_KINDS),
  icon: zOptText(50),
  color: zColor,
  sort_order: zSortOrder,
  archived_at: zIsoTime.nullable(),
};

const transactionShape = {
  ...baseShape,
  kind: z.enum(TRANSACTION_KINDS),
  wallet_id: zUuid,
  to_wallet_id: zUuid.nullable(),
  category_id: zUuid.nullable(),
  amount_minor: zMinorAmount,
  // Stage 5, SCHEMA_VERSION 3. An M field: a fee paid on top (expense,
  // transfer) or taken off (income) by the paying wallet. 0 = no cost.
  cost_minor: zCostMinor,
  occurred_on: zCalendarDate,
  note: zOptText(1000),
  // SCHEMA_VERSION 4. Both M fields, like every transaction field. A title
  // behaves like the note; items are checked together with the amount
  // (FIELD_GROUPS in sync/fields.ts). Neither is allowed on a transfer.
  // Null or absent means none (every row the server or the phone stores has
  // both, null until set; a create gets null from CREATE_DEFAULTS).
  title: zTitle.optional(),
  items: zItems.optional(),
};

const stashShape = {
  ...baseShape,
  name: zName,
  currency_code: zCurrency,
  target_minor: zMinorAmount.nullable(),
  target_on: zCalendarDate.nullable(),
  note: zOptText(1000),
  icon: zOptText(50),
  color: zColor,
  sort_order: zSortOrder,
  archived_at: zIsoTime.nullable(),
};

const stashMovementShape = {
  ...baseShape,
  stash_id: zUuid,
  wallet_id: zUuid,
  kind: z.enum(STASH_MOVEMENT_KINDS),
  amount_minor: zMinorAmount,
  occurred_on: zCalendarDate,
  note: zOptText(1000),
};

const loanShape = {
  ...baseShape,
  direction: z.enum(LOAN_DIRECTIONS),
  counterparty_name: zName,
  principal_minor: zMinorAmount,
  currency_code: zCurrency,
  wallet_id: zUuid.nullable(),
  started_on: zCalendarDate,
  due_on: zCalendarDate.nullable(),
  terms_note: zOptText(1000),
  archived_at: zIsoTime.nullable(),
};

const loanEntryShape = {
  ...baseShape,
  loan_id: zUuid,
  kind: z.enum(LOAN_ENTRY_KINDS),
  amount_minor: zMinorAmount,
  wallet_id: zUuid.nullable(),
  occurred_on: zCalendarDate,
  note: zOptText(1000),
};

/**
 * Stage 5: a spending limit. Spending counted in its window = expense amounts
 * plus every cost (all kinds), only in category_id when one is set
 * (packages/shared/src/limits.ts). No sort order or archive: a limit is
 * deleted when it is no longer wanted.
 */
const spendingLimitShape = {
  ...baseShape,
  name: zOptName,
  period: z.enum(SPENDING_PERIODS),
  amount_minor: zMinorAmount,
  currency_code: zCurrency,
  category_id: zUuid.nullable(),
  starts_on: zCalendarDate.nullable(),
  ends_on: zCalendarDate.nullable(),
};

/** Same rule as the CHECK `tx_shape_chk` in both databases. */
export function transferShapeOk(r: {
  kind: string;
  wallet_id: string;
  to_wallet_id: string | null;
  category_id: string | null;
}): boolean {
  if (r.kind === 'transfer') {
    return r.to_wallet_id !== null && r.to_wallet_id !== r.wallet_id && r.category_id === null;
  }
  return r.to_wallet_id === null;
}

/** Stage 5: amount and cost together stay within the safe range (the paying wallet loses both). */
export function costTotalOk(r: { amount_minor: number; cost_minor: number }): boolean {
  return Number.isSafeInteger(r.amount_minor + r.cost_minor);
}

/**
 * The total of item rows, or null when it goes past MAX_MINOR (no amount can
 * be that large, so such a list never matches). Each row is at most MAX_MINOR,
 * so a running total just past MAX_MINOR is still clearly past it.
 */
export function itemsTotal(items: ReadonlyArray<{ amount_minor: number }>): number | null {
  let total = 0;
  for (const i of items) {
    total += i.amount_minor;
    if (!(total <= MAX_MINOR)) return null;
  }
  return total;
}

/** SCHEMA_VERSION 4, same rule as the CHECK `tx_detail_chk`: a transfer has no title and no items. */
export function transferDetailsOk(r: { kind: string; title?: unknown; items?: unknown }): boolean {
  return r.kind !== 'transfer' || ((r.title ?? null) === null && (r.items ?? null) === null);
}

/** SCHEMA_VERSION 4: with items, the amount is exactly their total (without items it is typed). */
export function itemsMatchAmount(r: { amount_minor: unknown; items?: unknown }): boolean {
  if (r.items === null || r.items === undefined || !Array.isArray(r.items)) return true; // a broken list fails on its own field
  return itemsTotal(r.items as ReadonlyArray<{ amount_minor: number }>) === r.amount_minor;
}

/**
 * Stage 5, same rule as the CHECK `sl_period_chk`: a date range has both
 * ends (the start not after the end); the other periods have none.
 */
export function limitPeriodOk(r: { period: string; starts_on: string | null; ends_on: string | null }): boolean {
  if (r.period === 'range') return r.starts_on !== null && r.ends_on !== null && r.starts_on <= r.ends_on;
  return r.starts_on === null && r.ends_on === null;
}

/** Same rule as the CHECK `le_wallet_chk`: only payments move money through a wallet. */
export function loanEntryWalletOk(r: { kind: string; wallet_id: string | null }): boolean {
  return r.kind === 'payment' || r.wallet_id === null;
}

export const WalletRowSchema = z.object(walletShape).strict();
export const CategoryRowSchema = z.object(categoryShape).strict();
export const TransactionRowSchema = z
  .object(transactionShape)
  .strict()
  .refine(transferShapeOk, {
    message:
      'a transfer needs to_wallet_id (not the same wallet) and no category; other kinds have no to_wallet_id',
    path: ['kind'],
  })
  .refine(costTotalOk, { message: 'the amount and the cost together are too large', path: ['cost_minor'] })
  .refine(transferDetailsOk, { message: 'a transfer has no title and no items', path: ['kind'] })
  .refine(itemsMatchAmount, { message: 'the item amounts must add up to the amount', path: ['amount_minor'] });
export const StashRowSchema = z.object(stashShape).strict();
export const StashMovementRowSchema = z.object(stashMovementShape).strict();
export const LoanRowSchema = z.object(loanShape).strict();
export const SpendingLimitRowSchema = z
  .object(spendingLimitShape)
  .strict()
  .refine(limitPeriodOk, {
    message: 'a date range needs starts_on and ends_on (the start not after the end); other periods have neither',
    path: ['period'],
  });
export const LoanEntryRowSchema = z
  .object(loanEntryShape)
  .strict()
  .refine(loanEntryWalletOk, {
    message: 'only a payment can have a wallet_id',
    path: ['wallet_id'],
  });

export type WalletRow = z.infer<typeof WalletRowSchema>;
export type CategoryRow = z.infer<typeof CategoryRowSchema>;
export type TransactionRow = z.infer<typeof TransactionRowSchema>;
export type StashRow = z.infer<typeof StashRowSchema>;
export type StashMovementRow = z.infer<typeof StashMovementRowSchema>;
export type LoanRow = z.infer<typeof LoanRowSchema>;
export type LoanEntryRow = z.infer<typeof LoanEntryRowSchema>;
export type SpendingLimitRow = z.infer<typeof SpendingLimitRowSchema>;

export interface RowByEntity {
  wallets: WalletRow;
  categories: CategoryRow;
  transactions: TransactionRow;
  stashes: StashRow;
  stash_movements: StashMovementRow;
  loans: LoanRow;
  loan_entries: LoanEntryRow;
  spending_limits: SpendingLimitRow;
}

/** A row in wire form, as plain data (used where the table is only known at run time). */
export type WireRow = Record<string, unknown> & { id: string; user_id: string };

export const ROW_SCHEMAS: Record<Entity, z.ZodType<Record<string, unknown>>> = {
  wallets: WalletRowSchema,
  categories: CategoryRowSchema,
  transactions: TransactionRowSchema,
  stashes: StashRowSchema,
  stash_movements: StashMovementRowSchema,
  loans: LoanRowSchema,
  loan_entries: LoanEntryRowSchema,
  spending_limits: SpendingLimitRowSchema,
};

/** The field schemas of each table (for checking single fields of an update). */
export const ROW_SHAPES: Record<Entity, Readonly<Record<string, z.ZodType>>> = {
  wallets: walletShape,
  categories: categoryShape,
  transactions: transactionShape,
  stashes: stashShape,
  stash_movements: stashMovementShape,
  loans: loanShape,
  loan_entries: loanEntryShape,
  spending_limits: spendingLimitShape,
};

/** Every wire field of each table, in column order. */
export const ROW_FIELDS: Record<Entity, readonly string[]> = {
  wallets: Object.keys(walletShape),
  categories: Object.keys(categoryShape),
  transactions: Object.keys(transactionShape),
  stashes: Object.keys(stashShape),
  stash_movements: Object.keys(stashMovementShape),
  loans: Object.keys(loanShape),
  loan_entries: Object.keys(loanEntryShape),
  spending_limits: Object.keys(spendingLimitShape),
};

/**
 * SCHEMA_VERSION 4: fields that hold a list (a transaction's items). They are
 * jsonb on the server and JSON text on the phone, so the two databases'
 * row code turns them into JSON on the way in (and back on the phone).
 */
export const JSON_FIELDS: Partial<Record<Entity, readonly string[]>> = {
  transactions: ['items'],
};

export function isJsonField(entity: Entity, field: string): boolean {
  return JSON_FIELDS[entity]?.includes(field) ?? false;
}

/** Checks one field value; returns the cleaned value or an error message. */
export function validateField(
  entity: Entity,
  field: string,
  value: unknown,
): { ok: true; value: unknown } | { ok: false; error: string } {
  const schema = ROW_SHAPES[entity][field];
  if (!schema) return { ok: false, error: `${field}: unknown field` };
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, value: result.data };
  return { ok: false, error: `${field}: ${result.error.issues.map((i) => i.message).join(', ')}` };
}

/** Values a create may leave out; everything else must be sent. */
export const CREATE_DEFAULTS: Record<Entity, Record<string, unknown>> = {
  wallets: {
    currency_code: 'PHP',
    opening_balance_minor: 0,
    account_number: null,
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    deleted_at: null,
  },
  categories: { icon: null, color: null, sort_order: 0, archived_at: null, deleted_at: null },
  transactions: { to_wallet_id: null, category_id: null, cost_minor: 0, note: null, title: null, items: null, deleted_at: null },
  stashes: {
    currency_code: 'PHP',
    target_minor: null,
    target_on: null,
    note: null,
    icon: null,
    color: null,
    sort_order: 0,
    archived_at: null,
    deleted_at: null,
  },
  stash_movements: { note: null, deleted_at: null },
  loans: {
    currency_code: 'PHP',
    wallet_id: null,
    due_on: null,
    terms_note: null,
    archived_at: null,
    deleted_at: null,
  },
  loan_entries: { wallet_id: null, note: null, deleted_at: null },
  spending_limits: {
    name: null,
    currency_code: 'PHP',
    category_id: null,
    starts_on: null,
    ends_on: null,
    deleted_at: null,
  },
};

export interface ValidationResult {
  ok: boolean;
  /** The checked row (strings trimmed where the schema trims). */
  row?: Record<string, unknown>;
  errors?: string[];
}

/** Validates a full row of one table; returns readable messages on failure. */
export function validateRow(entity: Entity, row: Record<string, unknown>): ValidationResult {
  const result = ROW_SCHEMAS[entity].safeParse(row);
  if (result.success) return { ok: true, row: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((i) => `${i.path.join('.') || entity}: ${i.message}`),
  };
}
