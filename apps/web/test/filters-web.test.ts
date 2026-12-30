// The finishing round's filters on the web (2026-12-29): "Clear filters" at
// the end of the Transactions and Loans filter rows, only while the filters
// differ from the start, putting them back (the session's filters and the
// history entry follow, as for any change) and moving the focus to the search
// box; the Type and Wallet choices from the shared code the phone uses; the
// History totals' cost rule; and the Top spending note without dates that
// cannot be used (P12). No browser here: the button and the note are drawn or
// run, and the page source is checked for the rest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_WALLETS, TRANSACTION_TYPE_OPTIONS, costCounts, defaultTransactionFilters, periodRange } from '@nami/shared';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { defaultFilters } from '../src/lib/historyFilters';
import { historyTotals } from '../src/lib/paging';
import { ClearFilters, topSpendingNote } from '../src/screens/Transactions';

const SRC = join(__dirname, '..', 'src');
const code = (rel: string) =>
  readFileSync(join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const tx = code('screens/Transactions.tsx');
const loans = code('screens/Loans.tsx');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};

describe('"Clear filters"', () => {
  it('is drawn only while the filters differ from the start', () => {
    const search = { current: null };
    expect(renderToStaticMarkup(createElement(ClearFilters, { shown: false, onClear: () => undefined, search }))).toBe('');
    expect(renderToStaticMarkup(createElement(ClearFilters, { shown: true, onClear: () => undefined, search }))).toBe(
      '<button type="button" class="ghost clear-filters">Clear filters</button>',
    );
  });

  it('puts the filters back first, then moves the focus to the search box (the button then goes away)', () => {
    const steps: string[] = [];
    const search = { current: { focus: () => steps.push('focus the search box') } as unknown as HTMLInputElement };
    const button = ClearFilters({ shown: true, onClear: () => steps.push('clear'), search }) as ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    expect(steps).toEqual(['clear', 'focus the search box']);
    // No search box (not drawn yet): clearing still works.
    const none = ClearFilters({ shown: true, onClear: () => steps.push('clear again'), search: { current: null } }) as ReactElement<{ onClick: () => void }>;
    expect(() => none.props.onClick()).not.toThrow();
    expect(steps.at(-1)).toBe('clear again');
  });

  it('Transactions and All transactions: at the end of the filter row, back to this month, every wallet and type, no search', () => {
    const bar = fn(tx, 'HistoryFiltersBar');
    expect(bar).toMatch(/inputRef=\{search\}/);
    expect(bar).toMatch(/<ClearFilters shown=\{h\.changed\} onClear=\{h\.clearFilters\} search=\{search\} \/>\s*<\/div>\s*<\/div>/);
    expect(tx.match(/<HistoryFiltersBar h=\{h\} \/>/g)).toHaveLength(2);
    const history = fn(tx, 'useHistory');
    expect(history).toContain('const changed = transactionFiltersChanged(filters, today);');
    expect(history).toMatch(
      /const clearFilters = \(\) => \{\s*const start = defaultTransactionFilters\(today\);\s*setWalletId\(start\.walletId\);\s*setKind\(start\.kind\);\s*setPeriod\(start\.period\);\s*setQuery\(start\.query\);\s*\};/,
    );
    // The history entry and the session's last filters follow every change of the four, a clear included.
    expect(history).toMatch(/entryWriter\.push\(\{ walletId, kind, period, query \}\);\s*rememberLast\(filterStore, user\.id, \{ walletId, kind, period, query \}\);/);
    expect(history).toContain('}, [entryWriter, user.id, walletId, kind, periodKey, query]);');
    // The start the tab opens with and the start "Clear filters" goes back to are the same.
    expect(defaultFilters('2026-12-29')).toEqual(defaultTransactionFilters('2026-12-29'));
  });

  it('the Loans list: at the end of its filter row, back to open loans, every date, both sides, no search', () => {
    const list = fn(loans, 'LoansScreen');
    expect(list).toContain('inputRef={search}');
    expect(list).toMatch(/<ClearFilters shown=\{changed\} onClear=\{clearFilters\} search=\{search\} \/>\s*<\/div>\s*<\/div>/);
    expect(list).toContain('const changed = loanFiltersChanged({ query, period, type, status }, today);');
    expect(list).toMatch(
      /const clearFilters = \(\) => \{\s*const first = defaultLoanFilters\(today\);\s*setQuery\(first\.query\);\s*setPeriod\(first\.period\);\s*setType\(first\.type\);\s*setStatus\(first\.status\);\s*\};/,
    );
    // The session's filters follow, as for any change.
    expect(list).toContain('rememberLoanFilters(filterStore, user.id, { query, period, type, status });');
  });

  it('the search box takes the ref on its input', () => {
    expect(fn(tx, 'SearchBox')).toContain('<input ref={inputRef} type="search" aria-label={label}');
  });
});

describe('the Type and Wallet choices come from the shared code the phone uses', () => {
  it('the web\x27s Type select lists TRANSACTION_TYPE_OPTIONS and the Wallet select starts with "All wallets"', () => {
    const bar = fn(tx, 'HistoryFiltersBar');
    expect(bar).toMatch(/\{TRANSACTION_TYPE_OPTIONS\.map\(\(k\) => \(\s*<option key=\{k\.value \|\| 'all'\} value=\{k\.value\}>\s*\{k\.label\}\s*<\/option>\s*\)\)\}/);
    expect(bar).toContain('<option value="">{ALL_WALLETS}</option>');
    expect(TRANSACTION_TYPE_OPTIONS.map((o) => o.label)).toEqual(['All types', 'Expense', 'Income', 'Transfer', 'With a cost']);
    expect(ALL_WALLETS).toBe('All wallets');
  });

  it('the History totals count costs by the shared rule the phone uses (costCounts)', () => {
    const rows = [
      { kind: 'expense', wallet_id: 'A', amount_minor: 10000, cost_minor: 1500 },
      { kind: 'income', wallet_id: 'B', amount_minor: 30000, cost_minor: 0 },
      { kind: 'transfer', wallet_id: 'A', amount_minor: 20000, cost_minor: 2500 },
      { kind: 'transfer', wallet_id: 'B', amount_minor: 5000, cost_minor: 700 },
    ];
    for (const walletId of ['', 'A', 'B']) {
      const shared = rows.filter((t) => costCounts(t, walletId)).reduce((s, t) => s + t.cost_minor, 0);
      expect(historyTotals(rows, walletId || undefined).cost).toBe(shared);
    }
  });
});

describe('P12: the Top spending note shows the dates only while they can be used', () => {
  it('no dates and no "All time" while a day or month is not picked or a range is wrong; the rest of the note stays', () => {
    for (const range of [periodRange({ mode: 'day', day: '' }), periodRange({ mode: 'month', month: '' }), periodRange({ mode: 'range', from: '2026-12-20', to: '2026-12-10' })]) {
      expect(range.ok).toBe(false);
      expect(topSpendingNote(range)).toBe('All wallets. Expense categories and costs (fees).');
    }
  });

  it('the dates in words, or "All time", while they can be used (as before)', () => {
    expect(topSpendingNote(periodRange({ mode: 'all' }))).toBe('All time, all wallets. Expense categories and costs (fees).');
    expect(topSpendingNote(periodRange({ mode: 'month', month: '2026-12' }))).toBe('Dec 1, 2026 to Dec 31, 2026, all wallets. Expense categories and costs (fees).');
    expect(topSpendingNote(periodRange({ mode: 'day', day: '2026-12-22' }))).toBe('Dec 22, 2026, all wallets. Expense categories and costs (fees).');
    expect(topSpendingNote(periodRange({ mode: 'range', from: '2026-12-10', to: '' }))).toBe('From Dec 10, 2026, all wallets. Expense categories and costs (fees).');
  });

  it('the chart uses it', () => {
    expect(tx).toContain('<ChartCard title="Top spending" note={topSpendingNote(range)}>');
    expect(tx).not.toContain("describeRange(from, to) : 'All time'");
  });
});
