// Display helpers, the same words as the web (apps/web/src/lib/format.ts).
import { formatMoney, itemsText, monthLabel, periodRange, type Period } from '@nami/shared';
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

/** The date stepper's title (Activity, the Loans list): "2026", "December 2026", "Dec 22, 2026"; '' for All and Range. */
export function periodTitle(p: Period): string {
  if (p.mode === 'year') return p.year ?? '';
  if (p.mode === 'month' && p.month) return monthLabel(p.month, true);
  if (p.mode === 'day') return day(p.day ?? '');
  return '';
}

/**
 * The dates Activity's totals cover (2026-12-28), in the stepper's words: a
 * year, month or day as periodTitle says it; a range as "Dec 1, 2026 to
 * Dec 31, 2026", "From Dec 1, 2026" or "Up to Dec 31, 2026"; else "All time".
 * '' while the dates are wrong (the filter card says why).
 */
export function totalsDates(p: Period): string {
  const range = periodRange(p);
  if (!range.ok) return '';
  if (p.mode === 'all') return 'All time';
  if (p.mode !== 'range') return periodTitle(p);
  const { from, to } = range;
  if (from && to) return from === to ? day(from) : `${day(from)} to ${day(to)}`;
  if (from) return `From ${day(from)}`;
  if (to) return `Up to ${day(to)}`;
  return 'All time';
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
  if (field === 'items') return itemsText(value); // a transaction's item rows (2026-12-28)
  return String(value);
}

/** The message of any thrown value. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
