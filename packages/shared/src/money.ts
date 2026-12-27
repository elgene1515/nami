// Money is always an integer number of minor units (centavos for PHP).
// Never a float. Every amount stays within Number.MAX_SAFE_INTEGER so a plain
// JS number (and JSON) is exact.

/** Largest amount any column may hold (also enforced by database CHECKs). */
export const MAX_MINOR = Number.MAX_SAFE_INTEGER;

/** Decision D11: pesos only in v1. Add a currency here (and its exponent) later. */
export const SUPPORTED_CURRENCIES = ['PHP'] as const;
export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];
export const DEFAULT_CURRENCY: CurrencyCode = 'PHP';

const EXPONENTS: Record<CurrencyCode, number> = { PHP: 2 };
const SYMBOLS: Record<CurrencyCode, string> = { PHP: '₱' };

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function currencyExponent(currency: CurrencyCode): number {
  return EXPONENTS[currency];
}

/** True for a whole number that JS can represent exactly. */
export function isSafeMinor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/** True for an entry amount: a safe whole number of at least 1. */
export function isPositiveMinor(value: unknown): value is number {
  return isSafeMinor(value) && value >= 1;
}

/**
 * Parses what a person types ("1,234.50", "₱ 20", "-5.5", ".75") into minor units.
 * Works on the digits as text, so no floating-point rounding can happen.
 */
export function parseMoney(input: string, currency: CurrencyCode = DEFAULT_CURRENCY): number {
  const exp = currencyExponent(currency);
  const compact = input.trim().replace(/\s/g, '');
  const withoutSymbol = compact.replace(/^(-?)(₱|PHP)/i, '$1');
  // A comma only as a thousands separator ("1,234,567.50"). "12,50" (a
  // decimal comma) or "1,2,3" would otherwise become a 100 times larger amount.
  const match = /^(-)?(\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d*))?$/.exec(withoutSymbol);
  if (!match) throw new MoneyError(`Not a valid amount: "${input}"`);
  const [, minus, grouped = '', frac = ''] = match;
  const whole = grouped.replace(/,/g, '');
  if (whole === '' && frac === '') throw new MoneyError(`Not a valid amount: "${input}"`);
  if (frac.length > exp) throw new MoneyError(`Use at most ${exp} decimal places`);
  const digits = `${whole}${frac.padEnd(exp, '0')}`.replace(/^0+(?=\d)/, '');
  const value = Number(digits);
  if (!Number.isSafeInteger(value)) throw new MoneyError('Amount is too large');
  if (value === 0) return 0;
  return minus ? -value : value;
}

/** Formats minor units for display: 123450 -> "₱1,234.50", -500 -> "-₱5.00". */
export function formatMoney(minor: number, currency: CurrencyCode = DEFAULT_CURRENCY): string {
  if (!isSafeMinor(minor)) throw new MoneyError('Not a whole, safe amount');
  const exp = currencyExponent(currency);
  const digits = String(Math.abs(minor)).padStart(exp + 1, '0');
  const whole = digits.slice(0, digits.length - exp);
  const frac = digits.slice(digits.length - exp);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = minor < 0 ? '-' : '';
  return `${sign}${SYMBOLS[currency]}${grouped}${exp > 0 ? `.${frac}` : ''}`;
}

/** Adds amounts, refusing to leave the safe-integer range. */
export function sumMinor(values: Iterable<number>): number {
  let total = 0;
  for (const v of values) {
    if (!isSafeMinor(v)) throw new MoneyError('Not a whole, safe amount');
    total += v;
    if (!Number.isSafeInteger(total)) throw new MoneyError('Total is too large');
  }
  return total;
}
