// Display helpers, the same words as the web (apps/web/src/lib/format.ts).
import { formatMoney } from '@nami/shared';
import type { EntryKind, LoanDirection, WalletKind } from '@nami/shared/forms';

export const peso = (minor: number): string => formatMoney(minor);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-22" -> "Dec 22, 2026" (a calendar day, no time zone shift). */
export function day(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d || m > 12) return iso;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** An ISO time as local "Dec 22, 2026 1:05 PM". */
export function when(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const h = t.getHours();
  const mm = String(t.getMinutes()).padStart(2, '0');
  return `${MONTHS[t.getMonth()]} ${t.getDate()}, ${t.getFullYear()} ${h % 12 || 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`;
}

export const WALLET_KIND_LABEL: Record<WalletKind, string> = {
  cash: 'Cash',
  bank: 'Bank',
  ewallet: 'E-wallet',
  credit: 'Credit card',
  other: 'Other',
};

export const DIRECTION_LABEL: Record<LoanDirection, string> = {
  lent: 'Lent (they owe me)',
  borrowed: 'Borrowed (I owe)',
};

/** A payment is a collection on money lent and a repayment on money borrowed. */
export function entryKindLabel(kind: EntryKind, direction: LoanDirection): string {
  if (kind === 'payment') return direction === 'lent' ? 'Collection' : 'Repayment';
  if (kind === 'charge') return 'Charge (interest or fee)';
  return 'Write-off';
}

/** A color the app may use in a style: #rrggbb only. */
export const isHexColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);

/** Progress toward a stash target, 0..1 (null without a target). */
export function progress(saved: number, target: number | null | undefined): number | null {
  if (!target || target <= 0) return null;
  return Math.max(0, Math.min(1, saved / target));
}

export const ENTITY_LABEL: Record<string, string> = {
  wallets: 'Wallet',
  categories: 'Category',
  transactions: 'Transaction',
  stashes: 'Stash',
  stash_movements: 'Stash entry',
  loans: 'Loan',
  loan_entries: 'Loan entry',
  spending_limits: 'Spending limit',
};

export const fieldLabel = (f: string): string =>
  f.replace(/_minor$/, '').replace(/_id$/, '').replace(/_on$/, ' date').replace(/_/g, ' ');

/** A field value in plain words (pesos for amounts, days for dates, names for links). */
export function showValue(field: string, value: unknown, names?: ReadonlyMap<string, string>): string {
  if (value === null || value === undefined || value === '') return '(empty)';
  if (typeof value === 'string' && field.endsWith('_id')) return names?.get(value) ?? '(another record)';
  if (typeof value === 'number' && field.endsWith('_minor')) return peso(value);
  if (field === 'deleted_at' || field === 'archived_at') return 'yes';
  if (typeof value === 'string' && /_on$/.test(field)) return day(value);
  return String(value);
}

/** The message of any thrown value. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
