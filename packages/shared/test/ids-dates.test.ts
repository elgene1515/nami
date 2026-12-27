import { describe, expect, it } from 'vitest';
import {
  defaultCategoryId,
  defaultCategoryRows,
  devUserId,
  isCalendarDate,
  isIsoTimestamp,
  isUuid,
  newId,
  normalizeTimestamp,
  todayLocal,
  validateRow,
} from '../src';

describe('ids', () => {
  it('makes lowercase v7 ids that are unique', () => {
    const a = newId();
    const b = newId();
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('7');
    expect(a).not.toBe(b);
  });

  it('derives the same dev user id from the same email, whatever the case or spaces', () => {
    const id = devUserId('demo@nami.local');
    expect(devUserId('  Demo@Nami.Local ')).toBe(id);
    expect(devUserId('other@nami.local')).not.toBe(id);
    expect(id[14]).toBe('5');
  });

  it('gives default categories fixed ids per user', () => {
    const u1 = devUserId('a@nami.local');
    const u2 = devUserId('b@nami.local');
    expect(defaultCategoryId(u1, 'food')).toBe(defaultCategoryId(u1, 'food'));
    expect(defaultCategoryId(u1, 'food')).not.toBe(defaultCategoryId(u2, 'food'));
  });

  it('produces valid default category rows', () => {
    const rows = defaultCategoryRows(devUserId('a@nami.local'), '2026-12-22T05:00:00.000Z');
    expect(rows.length).toBeGreaterThan(5);
    for (const r of rows) expect(validateRow('categories', r).ok).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });
});

describe('dates', () => {
  it.each([
    ['2026-12-22', true],
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2026-13-01', false],
    ['2026-1-01', false],
    ['20261222', false],
  ])('isCalendarDate(%s) = %s', (v, ok) => {
    expect(isCalendarDate(v)).toBe(ok);
  });

  it('gives today by the local clock', () => {
    expect(todayLocal(new Date(2026, 11, 22, 23, 30))).toBe('2026-12-22');
  });

  it('accepts only UTC ISO timestamps on the wire', () => {
    expect(isIsoTimestamp('2026-12-22T05:11:00.123Z')).toBe(true);
    expect(isIsoTimestamp('2026-12-22T05:11:00Z')).toBe(true);
    expect(isIsoTimestamp('2026-12-22 05:11:00+00')).toBe(false);
    expect(isIsoTimestamp('2026-12-22T05:11:00+08:00')).toBe(false);
  });

  it.each([
    ['2026-12-22 05:11:00.123456+00', '2026-12-22T05:11:00.123Z'],
    ['2026-12-22 05:11:00+00', '2026-12-22T05:11:00.000Z'],
    ['2026-12-22T05:11:00.1+00:00', '2026-12-22T05:11:00.100Z'],
    ['2026-12-22T13:11:00+08:00', '2026-12-22T05:11:00.000Z'],
    ['2026-12-22T13:11:00+0800', '2026-12-22T05:11:00.000Z'],
    ['2026-12-22T05:11:00.123Z', '2026-12-22T05:11:00.123Z'],
  ])('normalizes %s', (input, out) => {
    expect(normalizeTimestamp(input)).toBe(out);
  });

  it('keeps null and rejects garbage', () => {
    expect(normalizeTimestamp(null)).toBeNull();
    expect(() => normalizeTimestamp('yesterday')).toThrow();
  });
});
