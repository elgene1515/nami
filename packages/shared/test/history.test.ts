// History by day (2026-12-26): the day key, the labels, the day totals, the
// open days, and the latest-20 cut with "View all", shared by both apps.
import { describe, expect, it } from 'vitest';
import { DAYS_OPEN_BY_DEFAULT, DayFolds, HISTORY_LATEST, addDays, dayCountText, dayGroups, dayLabel, dayNet, recentDays, showsViewAll, type DayEntry } from '../src';

const TODAY = '2026-12-26';
let n = 0;
function tx(occurred_on: string, kind: string, amount_minor: number, cost_minor = 0, wallet_id = 'cash'): DayEntry {
  return { id: `t${++n}`, occurred_on, kind, wallet_id, amount_minor, cost_minor };
}

describe('the day key and labels', () => {
  it('days are counted on the calendar, across months, years and leap days, whatever the time zone', () => {
    expect(addDays('2026-12-26', -1)).toBe('2026-12-25');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    // The key is the entry's own calendar date: no Date parsing that a time zone could shift.
    const groups = dayGroups([tx('2026-12-24', 'expense', 100)], [tx('2026-12-24', 'expense', 100)], TODAY);
    expect(groups[0]!.date).toBe('2026-12-24');
  });

  it('"Today", "Yesterday", then a short date, with the year only when it is not this year', () => {
    expect(dayLabel('2026-12-26', TODAY)).toBe('Today');
    expect(dayLabel('2026-12-25', TODAY)).toBe('Yesterday');
    expect(dayLabel('2026-12-24', TODAY)).toBe('Thu, Dec 24');
    expect(dayLabel('2026-01-05', TODAY)).toBe('Mon, Jan 5');
    expect(dayLabel('2025-12-31', TODAY)).toBe('Wed, Dec 31, 2025');
    // On New Year's Day, Dec 31 is still "Yesterday".
    expect(dayLabel('2025-12-31', '2026-01-01')).toBe('Yesterday');
  });
});

describe('the day totals', () => {
  it('income in, spending and costs out; a transfer counts only its cost', () => {
    const rows = [tx(TODAY, 'income', 100000, 1500), tx(TODAY, 'expense', 25000, 500), tx(TODAY, 'transfer', 50000, 1000)];
    // +1,000.00 - 15.00 - 250.00 - 5.00 + 0 - 10.00 = 720.00
    expect(dayNet(rows)).toBe(72000);
  });

  it('with a wallet picked, only the costs that wallet paid count (as the History totals)', () => {
    const rows = [tx(TODAY, 'transfer', 50000, 1000, 'bank'), tx(TODAY, 'expense', 2000, 0, 'cash')];
    expect(dayNet(rows, 'cash')).toBe(-2000);
    expect(dayNet(rows, 'bank')).toBe(-3000);
  });

  it('a sum too large to show exactly is null, not a wrong number', () => {
    expect(dayNet([tx(TODAY, 'income', Number.MAX_SAFE_INTEGER), tx(TODAY, 'income', Number.MAX_SAFE_INTEGER)])).toBeNull();
  });

  it('"1 transaction", "5 transactions", "3 of 5 transactions"', () => {
    expect(dayCountText(1, 1)).toBe('1 transaction');
    expect(dayCountText(5, 5)).toBe('5 transactions');
    expect(dayCountText(3, 5)).toBe('3 of 5 transactions');
  });
});

describe('the groups', () => {
  // Newest first, as the lists come: 3 today, 2 yesterday, 4 on Dec 22.
  const all = [
    tx('2026-12-26', 'expense', 100),
    tx('2026-12-26', 'expense', 200),
    tx('2026-12-26', 'income', 1000),
    tx('2026-12-25', 'expense', 50),
    tx('2026-12-25', 'transfer', 500, 10),
    tx('2026-12-22', 'expense', 1),
    tx('2026-12-22', 'expense', 2),
    tx('2026-12-22', 'expense', 3),
    tx('2026-12-22', 'expense', 4),
  ];

  it('one group per day, in order, with the day\'s count and net', () => {
    const g = dayGroups(all, all, TODAY);
    expect(g.map((d) => [d.label, d.count, d.net, d.rows.length, d.continued])).toEqual([
      ['Today', 3, 700, 3, false],
      ['Yesterday', 2, -60, 2, false],
      ['Tue, Dec 22', 4, -10, 4, false],
    ]);
  });

  it('a day split by a page keeps its whole-day count and net, and the later page marks it "continued"', () => {
    const page1 = all.slice(0, 7);
    const page2 = all.slice(7);
    const g1 = dayGroups(all, page1, TODAY);
    const g2 = dayGroups(all, page2, TODAY);
    expect(g1[2]).toMatchObject({ date: '2026-12-22', count: 4, net: -10, continued: false });
    expect(g1[2]!.rows.length).toBe(2);
    expect(g2).toHaveLength(1);
    expect(g2[0]).toMatchObject({ date: '2026-12-22', count: 4, net: -10, continued: true });
    expect(g2[0]!.rows.length).toBe(2);
    // Every row shows exactly once across the pages.
    expect([...g1, ...g2].flatMap((d) => d.rows)).toEqual(all);
  });

  it('copied rows (new objects with the same ids) give the same groups: "continued" is decided by id, not by object (garp N2)', () => {
    const copy = all.map((t) => ({ ...t }));
    const g1 = dayGroups(all, copy.slice(0, 7), TODAY);
    expect(g1.map((d) => d.continued)).toEqual([false, false, false]);
    const g2 = dayGroups(copy, all.slice(7).map((t) => ({ ...t })), TODAY);
    expect(g2.map((d) => [d.date, d.count, d.continued])).toEqual([['2026-12-22', 4, true]]);
  });

  it('the 3 most recent days with entries are open at first', () => {
    expect(DAYS_OPEN_BY_DEFAULT).toBe(3);
    const more = [...all, tx('2026-12-20', 'expense', 9)];
    expect([...recentDays(more)]).toEqual(['2026-12-26', '2026-12-25', '2026-12-22']);
    expect(recentDays([]).size).toBe(0);
  });

  it('a day folds and opens on a tap, remembered while the app runs, and tells the screens', () => {
    const folds = new DayFolds();
    let calls = 0;
    const stop = folds.subscribe(() => calls++);
    expect(folds.isOpen('2026-12-26', true)).toBe(true);
    expect(folds.isOpen('2026-12-20', false)).toBe(false);
    folds.toggle('2026-12-26', true);
    expect(folds.isOpen('2026-12-26', true)).toBe(false);
    folds.toggle('2026-12-20', false);
    expect(folds.isOpen('2026-12-20', false)).toBe(true);
    folds.toggle('2026-12-20', false);
    expect(folds.isOpen('2026-12-20', false)).toBe(false);
    expect(calls).toBe(3);
    expect(folds.version()).toBe(3);
    stop();
    folds.toggle('2026-12-26', true);
    expect(calls).toBe(3);
  });

  it('the tab shows the latest 20; "View all" only when more than 20 match', () => {
    expect(HISTORY_LATEST).toBe(20);
    expect(showsViewAll(0)).toBe(false);
    expect(showsViewAll(20)).toBe(false);
    expect(showsViewAll(21)).toBe(true);
    const many = Array.from({ length: 23 }, (_, i) => tx(addDays(TODAY, -Math.floor(i / 3)), 'expense', 100 + i));
    const shown = many.slice(0, HISTORY_LATEST);
    const g = dayGroups(many, shown, TODAY);
    expect(g.flatMap((d) => d.rows)).toHaveLength(20);
    // The last day shown is cut: its header still counts the whole day.
    const last = g[g.length - 1]!;
    expect(last.rows.length).toBeLessThan(last.count);
    expect(dayCountText(last.rows.length, last.count)).toMatch(/of/);
  });
});
