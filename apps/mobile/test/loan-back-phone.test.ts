// A loan's screen on the phone (2026-12-29). Back already goes to the person's
// screen it was opened from (unchanged). After Delete: back to that person's
// screen while they still have loans on that side, else the Loans list, never
// an empty person screen. The same rule as the web (afterLoanDelete). No phone
// here: the rule is run on this phone's own store (in memory), the navigation
// step on a stand-in for useNav(), and the screen's source is checked for the rest.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterLoanDelete, newId, type LoanItem } from '@nami/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/types';
import { deleteLoanWithEntries } from '../src/repo/actions';
import { createLocal } from '../src/repo/outbox';
import { loansView } from '../src/repo/queries';
import { leaveDeletedLoan, type PersonRoute } from '../src/state/loanNav';
import { now } from './phone';
import { openTestDb } from './sqlite-node';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('src/screens/Loans.tsx');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};

/** A stand-in for useNav(): the stack, and every call made. */
function fakeNav(stack: Array<{ name: string }>) {
  const calls: string[] = [];
  return {
    calls,
    stack,
    back: () => {
      calls.push('back');
      return true;
    },
    setTab: (t: 'loans') => void calls.push(`setTab:${t}`),
    push: (r: PersonRoute) => void calls.push(`push:${JSON.stringify(r)}`),
  };
}
const onLoan = (direction: 'lent' | 'borrowed', counterparty: string): Array<PersonRoute | { name: 'loan'; id: string }> => [
  { name: 'loanPerson', direction, counterparty },
  { name: 'loan', id: 'l-1' },
];

describe('after Delete: the person\x27s screen while they still have loans on that side, else the Loans list', () => {
  it('others left: Back, to the person\x27s screen it was opened from (as before)', () => {
    const nav = fakeNav(onLoan('lent', 'Ana'));
    leaveDeletedLoan(nav, { to: 'person', direction: 'lent', name: 'Ana' }, 'l-1');
    expect(nav.calls).toEqual(['back']);
    // Their screen matches names as the list does: spaces and case do not matter.
    const nav2 = fakeNav(onLoan('lent', ' ana  '));
    leaveDeletedLoan(nav2, { to: 'person', direction: 'lent', name: 'ANA' }, 'l-1');
    expect(nav2.calls).toEqual(['back']);
  });

  it('their last loan there: the Loans list (the stack cleared, so no empty person screen in between)', () => {
    const nav = fakeNav(onLoan('lent', 'Ana'));
    leaveDeletedLoan(nav, { to: 'list' }, 'l-1');
    expect(nav.calls).toEqual(['setTab:loans']);
    // setTab clears the stack: the list is drawn anew and starts from its remembered filters, as after any Back.
    expect(code('src/state/nav.tsx')).toMatch(/const setTab = useCallback\(\(t: Tab\) => \{\s*setTabState\(t\);\s*setStack\(\[\]\);\s*\}, \[\]\);/);
    expect(screen).toContain('const [start] = useState(() => rememberedLoanFilters(userId) ?? defaultLoanFilters(todayLocal()));');
  });

  it('a loan moved to another person or side before it was deleted: the list with their screen on top, not the old screen underneath', () => {
    for (const next of [
      { to: 'person' as const, direction: 'lent' as const, name: 'Carla' },
      { to: 'person' as const, direction: 'borrowed' as const, name: 'Ana' },
    ]) {
      const nav = fakeNav(onLoan('lent', 'Ana'));
      leaveDeletedLoan(nav, next, 'l-1');
      expect(nav.calls).toEqual(['setTab:loans', `push:${JSON.stringify({ name: 'loanPerson', direction: next.direction, counterparty: next.name })}`]);
    }
  });

  it('Back only from the deleted loan\x27s own screen: from anywhere else their screen is drawn anew (never a Back that closes the wrong screen)', () => {
    const next = { to: 'person' as const, direction: 'lent' as const, name: 'Ana' };
    const push = `push:${JSON.stringify({ name: 'loanPerson', direction: 'lent', counterparty: 'Ana' })}`;
    // Their screen on top (no loan screen): not Back.
    const onPerson = fakeNav([{ name: 'loanPerson', direction: 'lent', counterparty: 'Ana' } as PersonRoute]);
    leaveDeletedLoan(onPerson, next, 'l-1');
    expect(onPerson.calls).toEqual(['setTab:loans', push]);
    // A loan screen with nothing under it.
    const alone = fakeNav([{ name: 'loan', id: 'l-1' } as { name: string }]);
    leaveDeletedLoan(alone, next, 'l-1');
    expect(alone.calls).toEqual(['setTab:loans', push]);
    // Another loan's screen on top (not the deleted one), even with their screen under it.
    const other = fakeNav(onLoan('lent', 'Ana'));
    leaveDeletedLoan(other, next, 'l-2');
    expect(other.calls).toEqual(['setTab:loans', push]);
  });

  it('the rule, run on this phone\x27s own store after the real delete: others left, then the last one', async () => {
    const db: Db = await openTestDb();
    const user = newId();
    const add = (direction: 'lent' | 'borrowed', counterparty_name: string, started_on: string) =>
      createLocal(db, 'loans', user, { direction, counterparty_name, principal_minor: 5000, started_on }, now());
    const first = add('lent', 'Ana Santos', '2026-12-01');
    const second = add('lent', 'ana santos ', '2026-12-10');
    add('borrowed', 'Ana Santos', '2026-12-05');
    add('lent', 'Ben', '2026-12-06');
    // What the sheet does: delete, then read the loans left and decide (afterLoanDelete).
    const items = (): LoanItem[] =>
      loansView(db, true).map((l) => ({
        id: l.id,
        direction: l.direction as LoanItem['direction'],
        counterparty_name: String(l.counterparty_name),
        principal_minor: Number(l.principal_minor),
        outstanding_minor: l.outstanding_minor,
        started_on: String(l.started_on),
        due_on: null,
        terms_note: null,
        archived_at: l.archived_at ? String(l.archived_at) : null,
        created_at: String(l.created_at),
      }));
    // The loans as the sheet has them before the delete (their side and name).
    const before = items();
    const ref = (id: string) => before.find((l) => l.id === id)!;
    deleteLoanWithEntries(db, second.id, now());
    expect(afterLoanDelete(items(), ref(second.id))).toEqual({ to: 'person', direction: 'lent', name: 'Ana Santos' });
    deleteLoanWithEntries(db, first.id, now());
    // Their borrowed loan and Ben's do not count: the Loans list.
    expect(afterLoanDelete(items(), ref(first.id))).toEqual({ to: 'list' });
  });

  it('the sheet deletes, closes, then decides from the loans left on this phone, with the loan\x27s current name and side; no plain Back any more', () => {
    const sheet = fn(screen, 'LoanSheet');
    expect(sheet).toMatch(
      /const current = shown \?\? loan;\s*if \(saver\.run\(\(\) => deleteLoanWithEntries\(db, loan\.id, now\(\)\), 'Loan deleted\.'\)\) \{\s*onClose\(\);\s*const deleted = \{ id: loan\.id, direction: current\.direction as LoanDirection, counterparty_name: String\(current\.counterparty_name\) \};\s*leaveDeletedLoan\(nav, afterLoanDelete\(loansView\(db, true\)\.map\(toItem\), deleted\), loan\.id\);\s*\}/,
    );
    expect(sheet).not.toContain('nav.back();');
    // shown is the screen's loan as it is now (the prop); loan is the copy kept when the sheet opened.
    expect(sheet).toContain('function LoanSheet({ loan: shown, start, onClose }: { loan: LocalRow | null; start?: LoanStart; onClose: () => void }) {');
    expect(sheet).toContain('const loan = useOpened(shown);');
  });
});

describe('Back from a loan\x27s screen (unchanged): the person\x27s screen it was opened from', () => {
  it('loanNav.ts\x27s person route is nav.tsx\x27s own (same name and fields)', () => {
    expect(code('src/state/nav.tsx')).toContain("| { name: 'loanPerson'; direction: 'lent' | 'borrowed'; counterparty: string }");
    expect(code('src/state/loanNav.ts')).toMatch(/export interface PersonRoute \{\s*name: 'loanPerson';\s*direction: 'lent' \| 'borrowed';\s*counterparty: string;\s*\}/);
  });

  it('a loan opens only from its person\x27s screen, and Back closes it', () => {
    expect(screen.match(/nav\.push\(\{ name: 'loan', id: /g)).toHaveLength(1);
    expect(fn(screen, 'LoanPersonScreen')).toContain("onPress={() => nav.push({ name: 'loan', id: l.id })}");
    const detail = fn(screen, 'LoanDetailScreen');
    expect(detail.match(/<Button title="Back" kind="ghost" small onPress=\{nav\.back\} \/>/g)).toHaveLength(2);
  });
});
