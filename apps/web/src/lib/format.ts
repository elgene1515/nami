// Display helpers: pesos from the shared money code, dates as words.
import { formatMoney } from '@nami/shared';
import type { EntryKind, LoanDirection, WalletKind } from './forms';

export const peso = (minor: number): string => formatMoney(minor);

/** "2026-12-22" -> "Dec 22, 2026" (read as a calendar day, no time zone shift). */
export function day(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** First and last day of a month input value "2026-12". */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const last = new Date(y, mo, 0).getDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` };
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

/** A sum that stays exact, or null when it would pass the safe-integer range (shown as "too large"). */
export function safeSum(values: number[]): number | null {
  let sum = 0;
  for (const v of values) {
    sum += v;
    if (!Number.isSafeInteger(sum)) return null;
  }
  return sum;
}

/** A color the page may put into a style: #rrggbb only (garp-stage2-web N2). */
export const isHexColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c);

/** Progress toward a stash target, 0..1 (null without a target). */
export function progress(saved: number, target: number | null): number | null {
  if (!target || target <= 0) return null;
  return Math.max(0, Math.min(1, saved / target));
}
