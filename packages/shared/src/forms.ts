// Form text <-> row values, per table. Pure functions (tested), no React.
// Money is typed as text ("1,234.50", "₱500") and stored as whole centavos.
// Shared by the web app and the phone app (moved here from apps/web/src/lib/forms.ts
// in stage 3, no change in logic). Imported as @nami/shared/forms.
import { isCalendarDate } from './dates';
import {
  ACCOUNT_NUMBER_MAX,
  ACCOUNT_NUMBER_RE,
  ITEM_NAME_MAX,
  MAX_ITEMS,
  NUMBERED_WALLET_KINDS,
  TITLE_MAX,
  itemsTotal,
  type TransactionItem,
  type CATEGORY_KINDS,
  type LOAN_DIRECTIONS,
  type LOAN_ENTRY_KINDS,
  type SPENDING_PERIODS,
  type STASH_MOVEMENT_KINDS,
  type TRANSACTION_KINDS,
  type WALLET_KINDS,
} from './entities';
import { MAX_MINOR, MoneyError, parseMoney } from './money';

export type WalletKind = (typeof WALLET_KINDS)[number];
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
export type TransactionKind = (typeof TRANSACTION_KINDS)[number];
export type MovementKind = (typeof STASH_MOVEMENT_KINDS)[number];
export type LoanDirection = (typeof LOAN_DIRECTIONS)[number];
export type EntryKind = (typeof LOAN_ENTRY_KINDS)[number];
export type LimitPeriod = (typeof SPENDING_PERIODS)[number];

export type FieldErrors = Record<string, string>;
export type Values = Record<string, unknown>;
export type FormResult = { ok: true; values: Values } | { ok: false; errors: FieldErrors };

/** Whole centavos to the text a money field shows when editing: 123450 -> "1234.50". */
export function minorToInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return '';
  const sign = minor < 0 ? '-' : '';
  const digits = String(Math.abs(minor)).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** zero-or-more: an optional cost (stage 5): empty is 0, never below 0. */
type MoneyRule = 'positive' | 'any' | 'optional-positive' | 'zero-or-more';

function money(text: string, field: string, rule: MoneyRule, errors: FieldErrors): number | null | undefined {
  const t = text.trim();
  if (t === '') {
    if (rule === 'optional-positive') return null;
    if (rule === 'any' || rule === 'zero-or-more') return 0;
    errors[field] = 'Enter an amount';
    return undefined;
  }
  let n: number;
  try {
    n = parseMoney(t);
  } catch (e) {
    errors[field] = e instanceof MoneyError ? e.message : 'Not a valid amount';
    return undefined;
  }
  if (rule === 'zero-or-more') {
    if (n < 0) {
      errors[field] = 'The cost cannot be below 0';
      return undefined;
    }
    return n;
  }
  if (rule !== 'any' && n <= 0) {
    errors[field] = 'The amount must be more than 0';
    return undefined;
  }
  return n;
}

const text = (s: string): string | null => (s.trim() === '' ? null : s.trim());
const id = (s: string): string | null => (s === '' ? null : s);

function name(value: string, field: string, errors: FieldErrors, label = 'a name'): string {
  const v = value.trim();
  if (!v) errors[field] = `Enter ${label}`;
  else if (v.length > 100) errors[field] = 'At most 100 characters';
  return v;
}

function date(value: string, field: string, errors: FieldErrors, optional = false): string | null {
  if (value === '' && optional) return null;
  if (!isCalendarDate(value)) errors[field] = 'Pick a date';
  return value;
}

const done = (values: Values, errors: FieldErrors): FormResult =>
  Object.keys(errors).length ? { ok: false, errors } : { ok: true, values };

// ---- wallets ----------------------------------------------------------------

export interface WalletForm {
  name: string;
  kind: WalletKind;
  opening: string;
  color: string;
  /** Account, e-wallet or card number (bank, ewallet and credit wallets). */
  number?: string;
}

export const emptyWalletForm = (): WalletForm => ({ name: '', kind: 'cash', opening: '', color: '', number: '' });

export function walletToForm(w: {
  name: string;
  kind: WalletKind;
  opening_balance_minor: number;
  color: string | null;
  account_number?: string | null;
}): WalletForm {
  return { name: w.name, kind: w.kind, opening: minorToInput(w.opening_balance_minor), color: w.color ?? '', number: w.account_number ?? '' };
}

/** Whether a wallet kind has a number field (bank, e-wallet, credit card). */
export const kindHasNumber = (kind: string): boolean => NUMBERED_WALLET_KINDS.includes(kind);

/** The form after picking another kind: a cash or "other" wallet has no number, so it is cleared. */
export function walletKindChange(f: WalletForm, kind: WalletKind): WalletForm {
  return { ...f, kind, number: kindHasNumber(kind) ? f.number : '' };
}

function accountNumber(value: string, errors: FieldErrors): string | null {
  const v = value.trim().replace(/\s+/g, ' ');
  if (v === '') return null;
  if (v.length > ACCOUNT_NUMBER_MAX) errors.number = `At most ${ACCOUNT_NUMBER_MAX} characters`;
  else if (!ACCOUNT_NUMBER_RE.test(v)) errors.number = 'Use letters, digits, spaces or dashes';
  return v;
}

export function walletValues(f: WalletForm): FormResult {
  const errors: FieldErrors = {};
  const values = {
    name: name(f.name, 'name', errors),
    kind: f.kind,
    opening_balance_minor: money(f.opening, 'opening', 'any', errors),
    account_number: accountNumber(f.number ?? '', errors),
    color: text(f.color),
  };
  return done(values, errors);
}

/**
 * A wallet number as the lists show it: "•••• 4321" (the last 4 letters or
 * digits). Four or fewer show as dots only, so nothing is given away.
 */
export function maskAccountNumber(n: string | null | undefined): string {
  if (!n) return '';
  const plain = n.replace(/[\s-]/g, '');
  return plain.length > 4 ? `•••• ${plain.slice(-4)}` : '••••';
}

// ---- categories ---------------------------------------------------------------

export interface CategoryForm {
  name: string;
  kind: CategoryKind;
}

export const emptyCategoryForm = (kind: CategoryKind = 'expense'): CategoryForm => ({ name: '', kind });

export function categoryValues(f: CategoryForm): FormResult {
  const errors: FieldErrors = {};
  return done({ name: name(f.name, 'name', errors), kind: f.kind }, errors);
}

// ---- transactions ---------------------------------------------------------------

/** SCHEMA_VERSION 4: one item row as typed: what it was for, and its amount ("150", "25.50"). */
export interface ItemForm {
  name: string;
  amount: string;
}

export interface TransactionForm {
  kind: TransactionKind;
  wallet_id: string;
  to_wallet_id: string;
  category_id: string;
  amount: string;
  /** Stage 5: optional cost (a fee); empty means none. */
  cost?: string;
  occurred_on: string;
  note: string;
  /** SCHEMA_VERSION 4: an optional title (expense and income; a transfer has none). */
  title?: string;
  /** SCHEMA_VERSION 4: item rows (expense and income). With any, the amount is their total and is not typed. */
  items?: ItemForm[];
}

export const emptyTransactionForm = (today: string, walletId = ''): TransactionForm => ({
  kind: 'expense',
  wallet_id: walletId,
  to_wallet_id: '',
  category_id: '',
  amount: '',
  cost: '',
  occurred_on: today,
  note: '',
  title: '',
  items: [],
});

export function transactionToForm(t: {
  kind: TransactionKind;
  wallet_id: string;
  to_wallet_id: string | null;
  category_id: string | null;
  amount_minor: number;
  cost_minor?: number | null;
  occurred_on: string;
  note: string | null;
  title?: string | null;
  items?: ReadonlyArray<TransactionItem> | null;
}): TransactionForm {
  return {
    kind: t.kind,
    wallet_id: t.wallet_id,
    to_wallet_id: t.to_wallet_id ?? '',
    category_id: t.category_id ?? '',
    amount: minorToInput(t.amount_minor),
    cost: t.cost_minor ? minorToInput(t.cost_minor) : '',
    occurred_on: t.occurred_on,
    // An older entry opens with its note as before; nothing moves into the title.
    note: t.note ?? '',
    title: t.title ?? '',
    // Only a list opens as rows (defensive: a phone row's items are parsed JSON text).
    items: (Array.isArray(t.items) ? t.items : []).map((i) => ({ name: i.name, amount: minorToInput(i.amount_minor) })),
  };
}

/** Whether the form has item rows: then Amount shows their total and cannot be typed. */
export const hasItems = (f: Pick<TransactionForm, 'items'>): boolean => (f.items?.length ?? 0) > 0;

/** What the Amount field says while it shows the items' total (web and phone). */
export const ITEMS_TOTAL_HINT = 'The total of the items. Remove every item to type the amount yourself.';

/**
 * The items' total as the Amount field shows it ("550.00"): every row whose
 * amount reads as more than 0 (Save marks the others). '' when none reads or
 * the total is too large.
 */
export function itemsTotalText(items: readonly ItemForm[]): string {
  const amounts: Array<{ amount_minor: number }> = [];
  for (const i of items) {
    try {
      const n = parseMoney(i.amount);
      if (n > 0) amounts.push({ amount_minor: n });
    } catch {
      // not an amount yet: marked on Save
    }
  }
  if (!amounts.length) return '';
  const total = itemsTotal(amounts);
  return total === null ? '' : minorToInput(total);
}

/** The text the Amount field shows: the items' total while there are items, else what was typed. */
export const amountShown = (f: TransactionForm): string => (hasItems(f) ? itemsTotalText(f.items ?? []) : f.amount);

/** Adds an empty item row at the end ("+ Add item"); at most MAX_ITEMS rows. */
export function addItem(f: TransactionForm): TransactionForm {
  const items = f.items ?? [];
  return items.length >= MAX_ITEMS ? f : { ...f, items: [...items, { name: '', amount: '' }] };
}

/** Changes item row `i`. */
export function setItem(f: TransactionForm, i: number, patch: Partial<ItemForm>): TransactionForm {
  return { ...f, items: (f.items ?? []).map((row, j) => (j === i ? { ...row, ...patch } : row)) };
}

/**
 * Removes item row `i`. Removing the last one makes Amount typeable again with
 * the items' total still in it (or what it had, when no row's amount read).
 */
export function removeItem(f: TransactionForm, i: number): TransactionForm {
  const items = (f.items ?? []).filter((_, j) => j !== i);
  if (items.length) return { ...f, items };
  return { ...f, items: [], amount: itemsTotalText(f.items ?? []) || f.amount };
}

/**
 * The form's messages after item row `i` is removed (with removeItem): that
 * row's messages go, the later rows' move up with their rows, and the list's
 * own message ("At most 50 items", "add up to too much") goes until the next
 * Save checks again. So no message stays under a row it is not about
 * (Garp's check, N1). Returns a copy.
 */
export function removeItemErrors(errors: Readonly<FieldErrors>, i: number): FieldErrors {
  const out: FieldErrors = {};
  for (const [key, message] of Object.entries(errors)) {
    const row = /^items\.(\d+)\.(.+)$/.exec(key);
    if (!row) {
      if (key !== 'items') out[key] = message;
      continue;
    }
    const j = Number(row[1]);
    if (j < i) out[key] = message;
    else if (j > i) out[`items.${j - 1}.${row[2]}`] = message;
  }
  return out;
}

/**
 * The form after picking another kind. A transfer has no title and no items:
 * both are cleared (Amount keeps the items' total), as the category is. Each
 * screen still clears the category its own way, as before.
 */
export function transactionKindChange(f: TransactionForm, kind: TransactionKind): TransactionForm {
  if (kind !== 'transfer') return { ...f, kind };
  return { ...f, kind, title: '', items: [], amount: amountShown(f) || f.amount };
}

function optionalTitle(value: string | undefined, errors: FieldErrors): string | null {
  const v = (value ?? '').trim();
  if (v.length > TITLE_MAX) errors.title = `At most ${TITLE_MAX} characters`;
  return v === '' ? null : v;
}

/**
 * Item rows to values (null without rows). A problem is marked on its row
 * (`items.<n>.name`, `items.<n>.amount`) or on the whole list (`items`).
 * `total` is undefined while any row is wrong.
 */
function itemValues(rows: readonly ItemForm[], errors: FieldErrors): { items: TransactionItem[]; total: number | undefined } | null {
  if (rows.length === 0) return null;
  if (rows.length > MAX_ITEMS) errors.items = `At most ${MAX_ITEMS} items`;
  let ok = rows.length <= MAX_ITEMS;
  const items = rows.map((r, i) => {
    const itemName = r.name.trim();
    if (!itemName) errors[`items.${i}.name`] = 'Enter what it was for';
    else if (itemName.length > ITEM_NAME_MAX) errors[`items.${i}.name`] = `At most ${ITEM_NAME_MAX} characters`;
    if (!itemName || itemName.length > ITEM_NAME_MAX) ok = false;
    let amount: number | null | undefined = undefined;
    if (r.amount.includes('-')) errors[`items.${i}.amount`] = 'No minus sign: Expense or Income decides it';
    else amount = money(r.amount, `items.${i}.amount`, 'positive', errors);
    if (typeof amount !== 'number') ok = false;
    return { name: itemName, amount_minor: amount as number };
  });
  if (!ok) return { items, total: undefined };
  const total = itemsTotal(items);
  if (total === null) errors.items = 'The items add up to too much';
  return { items, total: total ?? undefined };
}

/**
 * @param categoryKind kind of each category, to catch a mismatch before sending
 */
export function transactionValues(f: TransactionForm, categoryKind: (id: string) => string | undefined = () => undefined): FormResult {
  const errors: FieldErrors = {};
  if (!f.wallet_id) errors.wallet_id = f.kind === 'transfer' ? 'Pick the wallet the money leaves' : 'Pick a wallet';
  const transfer = f.kind === 'transfer';
  if (transfer) {
    if (!f.to_wallet_id) errors.to_wallet_id = 'Pick the wallet the money goes to';
    else if (f.to_wallet_id === f.wallet_id) errors.to_wallet_id = 'Pick a different wallet';
  } else if (f.category_id) {
    const k = categoryKind(f.category_id);
    if (k && k !== f.kind) errors.category_id = `This category is for ${k}`;
  }
  // SCHEMA_VERSION 4: with item rows the amount is their total (the typed Amount is not used).
  const rows = transfer ? null : itemValues(f.items ?? [], errors);
  const values = {
    kind: f.kind,
    wallet_id: f.wallet_id,
    to_wallet_id: transfer ? id(f.to_wallet_id) : null,
    category_id: transfer ? null : id(f.category_id),
    amount_minor: rows ? rows.total : money(f.amount, 'amount', 'positive', errors),
    cost_minor: money(f.cost ?? '', 'cost', 'zero-or-more', errors),
    occurred_on: date(f.occurred_on, 'occurred_on', errors),
    note: text(f.note),
    title: transfer ? null : optionalTitle(f.title, errors),
    items: rows ? rows.items : null,
  };
  const a = values.amount_minor;
  const c = values.cost_minor;
  if (typeof a === 'number' && typeof c === 'number' && a + c > MAX_MINOR) errors.cost = 'The amount and the cost together are too large';
  return done(values, errors);
}

/**
 * What the paying wallet loses (expense, transfer: amount + cost) or gains
 * (income: amount - cost), for the form's "below zero" warning. Null while
 * the amount or cost cannot be read.
 */
export function payingChange(values: Values): number | null {
  const a = values.amount_minor;
  const c = values.cost_minor ?? 0;
  if (typeof a !== 'number' || typeof c !== 'number') return null;
  return values.kind === 'income' ? a - c : -(a + c);
}

/** Stage 5: what a cost does, said under the cost field (web and phone). */
export function costHint(kind: TransactionKind): string {
  if (kind === 'income') return 'A fee taken off what you receive: the wallet gets the amount minus the cost.';
  if (kind === 'transfer') return 'A fee for the transfer: the "from" wallet pays the amount plus the cost; the other wallet gets the amount.';
  return 'A fee on top, such as a card or delivery fee: the wallet pays the amount plus the cost.';
}

// ---- spending limits (stage 5) ------------------------------------------------------

export interface LimitForm {
  name: string;
  period: LimitPeriod;
  amount: string;
  /** An expense category, or '' for all spending. */
  category_id: string;
  starts_on: string;
  ends_on: string;
}

export const emptyLimitForm = (): LimitForm => ({ name: '', period: 'month', amount: '', category_id: '', starts_on: '', ends_on: '' });

export function limitToForm(l: {
  name: string | null;
  period: LimitPeriod;
  amount_minor: number;
  category_id: string | null;
  starts_on: string | null;
  ends_on: string | null;
}): LimitForm {
  return {
    name: l.name ?? '',
    period: l.period,
    amount: minorToInput(l.amount_minor),
    category_id: l.category_id ?? '',
    starts_on: l.starts_on ?? '',
    ends_on: l.ends_on ?? '',
  };
}

/**
 * @param categoryKind kind of each category: a limit's category must be an expense category
 */
export function limitValues(f: LimitForm, categoryKind: (id: string) => string | undefined = () => undefined): FormResult {
  const errors: FieldErrors = {};
  const n = f.name.trim();
  if (n.length > 100) errors.name = 'At most 100 characters';
  if (f.category_id && categoryKind(f.category_id) && categoryKind(f.category_id) !== 'expense') {
    errors.category_id = 'Pick an expense category, or all spending';
  }
  const range = f.period === 'range';
  const values: Values = {
    name: n === '' ? null : n,
    period: f.period,
    amount_minor: money(f.amount, 'amount', 'positive', errors),
    category_id: id(f.category_id),
    starts_on: range ? date(f.starts_on, 'starts_on', errors) : null,
    ends_on: range ? date(f.ends_on, 'ends_on', errors) : null,
  };
  if (range && !errors.starts_on && !errors.ends_on && (values.ends_on as string) < (values.starts_on as string)) {
    errors.ends_on = 'The end is before the start';
  }
  return done(values, errors);
}

// ---- stashes ---------------------------------------------------------------------

export interface StashForm {
  name: string;
  target: string;
  target_on: string;
  note: string;
}

export const emptyStashForm = (): StashForm => ({ name: '', target: '', target_on: '', note: '' });

export function stashToForm(s: { name: string; target_minor: number | null; target_on: string | null; note: string | null }): StashForm {
  return { name: s.name, target: minorToInput(s.target_minor), target_on: s.target_on ?? '', note: s.note ?? '' };
}

export function stashValues(f: StashForm): FormResult {
  const errors: FieldErrors = {};
  const values = {
    name: name(f.name, 'name', errors),
    target_minor: money(f.target, 'target', 'optional-positive', errors),
    target_on: date(f.target_on, 'target_on', errors, true),
    note: text(f.note),
  };
  return done(values, errors);
}

export interface MovementForm {
  stash_id: string;
  wallet_id: string;
  kind: MovementKind;
  amount: string;
  occurred_on: string;
  note: string;
}

export function movementToForm(m: {
  stash_id: string;
  wallet_id: string;
  kind: MovementKind;
  amount_minor: number;
  occurred_on: string;
  note: string | null;
}): MovementForm {
  return {
    stash_id: m.stash_id,
    wallet_id: m.wallet_id,
    kind: m.kind,
    amount: minorToInput(m.amount_minor),
    occurred_on: m.occurred_on,
    note: m.note ?? '',
  };
}

export function movementValues(f: MovementForm): FormResult {
  const errors: FieldErrors = {};
  if (!f.wallet_id) errors.wallet_id = 'Pick the wallet that holds the money';
  const values = {
    stash_id: f.stash_id,
    wallet_id: f.wallet_id,
    kind: f.kind,
    amount_minor: money(f.amount, 'amount', 'positive', errors),
    occurred_on: date(f.occurred_on, 'occurred_on', errors),
    note: text(f.note),
  };
  return done(values, errors);
}

// ---- loans -----------------------------------------------------------------------

export interface LoanForm {
  direction: LoanDirection;
  counterparty_name: string;
  principal: string;
  wallet_id: string;
  started_on: string;
  due_on: string;
  terms_note: string;
}

export const emptyLoanForm = (today: string): LoanForm => ({
  direction: 'lent',
  counterparty_name: '',
  principal: '',
  wallet_id: '',
  started_on: today,
  due_on: '',
  terms_note: '',
});

export function loanToForm(l: {
  direction: LoanDirection;
  counterparty_name: string;
  principal_minor: number;
  wallet_id: string | null;
  started_on: string;
  due_on: string | null;
  terms_note: string | null;
}): LoanForm {
  return {
    direction: l.direction,
    counterparty_name: l.counterparty_name,
    principal: minorToInput(l.principal_minor),
    wallet_id: l.wallet_id ?? '',
    started_on: l.started_on,
    due_on: l.due_on ?? '',
    terms_note: l.terms_note ?? '',
  };
}

export function loanValues(f: LoanForm): FormResult {
  const errors: FieldErrors = {};
  const values: Values = {
    direction: f.direction,
    counterparty_name: name(f.counterparty_name, 'counterparty_name', errors, 'who it is with'),
    principal_minor: money(f.principal, 'principal', 'positive', errors),
    wallet_id: id(f.wallet_id),
    started_on: date(f.started_on, 'started_on', errors),
    due_on: date(f.due_on, 'due_on', errors, true),
    terms_note: text(f.terms_note),
  };
  if (!errors.started_on && !errors.due_on && values.due_on && (values.due_on as string) < (values.started_on as string)) {
    errors.due_on = 'The due date is before the start date';
  }
  return done(values, errors);
}

export interface EntryForm {
  loan_id: string;
  kind: EntryKind;
  amount: string;
  wallet_id: string;
  occurred_on: string;
  note: string;
}

export function entryToForm(e: {
  loan_id: string;
  kind: EntryKind;
  amount_minor: number;
  wallet_id: string | null;
  occurred_on: string;
  note: string | null;
}): EntryForm {
  return {
    loan_id: e.loan_id,
    kind: e.kind,
    amount: minorToInput(e.amount_minor),
    wallet_id: e.wallet_id ?? '',
    occurred_on: e.occurred_on,
    note: e.note ?? '',
  };
}

export function entryValues(f: EntryForm): FormResult {
  const errors: FieldErrors = {};
  const values = {
    loan_id: f.loan_id,
    kind: f.kind,
    amount_minor: money(f.amount, 'amount', 'positive', errors),
    // Only a payment moves money in or out of a wallet (charges and write-offs never do).
    wallet_id: f.kind === 'payment' ? id(f.wallet_id) : null,
    occurred_on: date(f.occurred_on, 'occurred_on', errors),
    note: text(f.note),
  };
  return done(values, errors);
}
