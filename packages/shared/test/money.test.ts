import { describe, expect, it } from 'vitest';
import { MAX_MINOR, MoneyError, formatMoney, isPositiveMinor, parseMoney, sumMinor } from '../src';

describe('parseMoney', () => {
  it.each([
    ['1,234.50', 123450],
    ['₱1,234.50', 123450],
    ['PHP 20', 2000],
    ['20', 2000],
    ['0.1', 10],
    ['.75', 75],
    ['5.', 500],
    ['-5.5', -550],
    ['-₱5', -500],
    ['0', 0],
    ['-0', 0],
    ['  1 000.05 ', 100005],
    ['0.29', 29], // 0.29 * 100 is 28.999999999999996 in floating point; text parsing is exact
    ['1.13', 113],
  ])('parses %s as %i', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each(['', 'abc', '1.234', '1.2.3', '--5', '₱', '.', '1e5'])('rejects %j', (input) => {
    expect(() => parseMoney(input)).toThrow(MoneyError);
  });

  it('rejects amounts beyond the safe range', () => {
    expect(() => parseMoney('90071992547409.92')).toThrow(MoneyError);
    expect(parseMoney('90071992547409.91')).toBe(MAX_MINOR);
  });
});

describe('formatMoney', () => {
  it.each([
    [123450, '₱1,234.50'],
    [5, '₱0.05'],
    [0, '₱0.00'],
    [-500, '-₱5.00'],
    [100000000, '₱1,000,000.00'],
  ])('formats %i as %s', (minor, text) => {
    expect(formatMoney(minor)).toBe(text);
  });

  it('round-trips with parseMoney', () => {
    for (const v of [0, 1, 99, 100, 123456789, -42, MAX_MINOR]) {
      expect(parseMoney(formatMoney(v))).toBe(v);
    }
  });

  it('refuses non-integers', () => {
    expect(() => formatMoney(1.5)).toThrow(MoneyError);
  });
});

describe('sumMinor and isPositiveMinor', () => {
  it('adds exactly', () => {
    expect(sumMinor([10, 20, -5])).toBe(25);
  });
  it('refuses to overflow', () => {
    expect(() => sumMinor([MAX_MINOR, 1])).toThrow(MoneyError);
  });
  it('knows entry amounts', () => {
    expect(isPositiveMinor(1)).toBe(true);
    expect(isPositiveMinor(0)).toBe(false);
    expect(isPositiveMinor(1.5)).toBe(false);
    expect(isPositiveMinor(MAX_MINOR + 1)).toBe(false);
  });
});
