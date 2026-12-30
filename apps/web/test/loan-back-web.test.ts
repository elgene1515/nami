// A loan's page on the web (2026-12-29): its back link opens the person's
// page that lists the loan ("← <name>", their current side and name), not the
// Loans list; after Delete, the person's page while they still have loans on
// that side, else the Loans list. The deleted-loan page and the person's page
// keep "← Loans". Fixes from the check (2026-12-29): no back link while the
// list reloads after a save (an Edit may have renamed the person), and after
// Delete the address changes only while the user is still on the loan's page.
// No browser here: the helpers and the page addresses are run, the back link
// is drawn to markup, and the page source is checked for the wiring.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterLoanDelete, loanPersonOf, personLoans, type LoanItem } from '@nami/shared';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { loanPersonHref, parseRoute } from '../src/lib/route';
import { LoanBackLink, hashAfterLoanDelete } from '../src/screens/Loans';

const code = (rel: string) =>
  readFileSync(join(__dirname, '..', 'src', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const loansPage = code('screens/Loans.tsx');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};
const detail = fn(loansPage, 'LoanDetailScreen');
const sheet = fn(loansPage, 'LoanSheet');

let n = 0;
const L = (patch: Partial<LoanItem> = {}): LoanItem => ({
  id: `w-${++n}`,
  direction: 'lent',
  counterparty_name: 'Ana',
  principal_minor: 10000,
  outstanding_minor: 10000,
  started_on: '2026-12-01',
  due_on: null,
  terms_note: null,
  archived_at: null,
  created_at: `2026-12-01T00:00:0${n % 10}Z`,
  ...patch,
});

/** What the loan's page shows as its back link, and the page that address opens (the router's own reading). */
function backLink(loans: LoanItem[], loan: LoanItem) {
  const person = loanPersonOf(loans, loan);
  const href = loanPersonHref(person.direction, person.name);
  const route = parseRoute(href);
  return { text: `← ${person.name}`, href, route, listed: route.name === 'loanPerson' ? personLoans(loans, route.direction!, route.id!).map((l) => l.id) : [] };
}

/** The address Delete goes to from the loan's own page, as LoanSheet's remove() builds it. */
function afterDelete(loans: LoanItem[], loan: LoanItem): string | null {
  return hashAfterLoanDelete(`#/loans/${loan.id}`, loan.id, afterLoanDelete(loans, loan));
}

/** The back link as the loan's page draws it. */
const drawn = (props: { loan: LoanItem | undefined; loans: LoanItem[]; loading: boolean; failed: boolean }) =>
  renderToStaticMarkup(createElement(LoanBackLink, props));
/** The placeholder that keeps the link's line while the list reloads: no text, no link, hidden from screen readers. */
const placeholder = `<span aria-hidden="true">${String.fromCharCode(160)}</span>`;

describe('a loan\x27s page: "← <name>" opens the person\x27s page that lists it', () => {
  it('the text is the person\x27s name as their page shows it; the address opens their page on that side, which lists this loan', () => {
    const older = L({ counterparty_name: 'ana  santos', started_on: '2026-11-01' });
    const newer = L({ counterparty_name: 'Ana Santos', started_on: '2026-12-10' });
    const loans = [older, newer, L({ counterparty_name: 'Ben' }), L({ counterparty_name: 'Ana Santos', direction: 'borrowed' })];
    const link = backLink(loans, older);
    expect(link.text).toBe('← Ana Santos');
    expect(link.href).toBe('#/loans/person/lent/Ana%20Santos');
    expect(link.route).toMatchObject({ name: 'loanPerson', direction: 'lent', id: 'Ana Santos' });
    expect(link.listed.sort()).toEqual([older.id, newer.id].sort());
  });

  it('after an Edit that renames the person or changes the side, the link follows the loan\x27s current name and side', () => {
    const other = L();
    const loan = L();
    for (const now of [{ ...loan, counterparty_name: 'Carla / Reyes #2' }, { ...loan, direction: 'borrowed' as const }, { ...loan, counterparty_name: '  ANA ' }]) {
      const loans = [other, now];
      const link = backLink(loans, now);
      expect(link.route).toMatchObject({ name: 'loanPerson', direction: now.direction });
      expect(link.listed, now.counterparty_name).toContain(now.id);
    }
    expect(backLink([other, { ...loan, counterparty_name: 'Carla / Reyes #2' }], { ...loan, counterparty_name: 'Carla / Reyes #2' }).text).toBe('← Carla / Reyes #2');
  });

  it('the page draws it from the current loan, while the list is not loading; "← Loans" only when the list cannot load or the loan has no name', () => {
    expect(detail).toContain('<LoanBackLink loan={loan} loans={loans} loading={lists.loading} failed={!!lists.error} />');
    // The loan is the one in the list (its current name and side), not a copy kept from earlier.
    expect(detail).toContain('const loan = loans.find((l) => l.id === id);');
    const loan = L({ counterparty_name: 'Dina' });
    expect(drawn({ loan, loans: [loan], loading: false, failed: false })).toBe('<a href="#/loans/person/lent/Dina">← Dina</a>');
    // A loan with no name (old data) would give "← " and an address that opens the list: "← Loans" instead.
    expect(parseRoute(loanPersonHref('lent', ''))).toMatchObject({ name: 'loans' });
    const nameless = L({ counterparty_name: '  ' });
    expect(drawn({ loan: nameless, loans: [nameless], loading: false, failed: false })).toBe('<a href="#/loans">← Loans</a>');
    // The list cannot load: no loan to name, so the Loans list.
    expect(drawn({ loan: undefined, loans: [], loading: false, failed: true })).toBe('<a href="#/loans">← Loans</a>');
  });

  it('first load: nothing at all until the list is in, then the link (no placeholder, no "← Loans" first)', () => {
    const loan = L({ counterparty_name: 'Elle' });
    // While the page first loads it has no list, so no loan yet: nothing is drawn.
    expect(drawn({ loan: undefined, loans: [], loading: true, failed: false })).toBe('');
    expect(drawn({ loan, loans: [loan], loading: false, failed: false })).toBe('<a href="#/loans/person/lent/Elle">← Elle</a>');
    // A retry after a failed first load keeps "← Loans" (the error stays while it retries), so it does not blink.
    expect(drawn({ loan: undefined, loans: [], loading: true, failed: true })).toBe('<a href="#/loans">← Loans</a>');
  });

  it('after an Edit that renames the person or changes the side: no link while the list reloads, then the new name and side', () => {
    const before = L({ counterparty_name: 'Fe' });
    const other = L({ counterparty_name: 'Fe', started_on: '2026-11-20' });
    // Saved, list reloading: the page still holds the old list (old name), so no link to click, only the held line.
    const reloading = drawn({ loan: before, loans: [before, other], loading: true, failed: false });
    expect(reloading).toBe(placeholder);
    expect(reloading).not.toContain('<a');
    expect(reloading).not.toContain('Fe');
    // The reload is in: the renamed loan's page, and its link opens a page that lists it.
    for (const after of [{ ...before, counterparty_name: 'Gia' }, { ...before, direction: 'borrowed' as const }]) {
      const html = drawn({ loan: after, loans: [after, other], loading: false, failed: false });
      expect(html).toBe(`<a href="${loanPersonHref(after.direction, after.counterparty_name)}">← ${after.counterparty_name}</a>`);
      const route = parseRoute(loanPersonHref(after.direction, after.counterparty_name));
      expect(personLoans([after, other], route.direction!, route.id!).map((l) => l.id)).toContain(after.id);
    }
    // The reload fails: the page keeps the old list (old name), so "← Loans", never the old person's page.
    expect(drawn({ loan: before, loans: [before, other], loading: false, failed: true })).toBe('<a href="#/loans">← Loans</a>');
    // Every save reloads the lists (the app's version), and a reload with the same deps keeps the old list on screen
    // with loading on, which is what hides the link here.
    const context = code('context.ts');
    expect(context).toMatch(/s\.key === key \? \{ \.\.\.s, loading: true \}/);
    expect(context).toMatch(/\[version, tick, key\]/);
  });

  it('the deleted-loan page and the person\x27s page keep "← Loans"', () => {
    expect(detail).toMatch(/if \(lists\.data && !loan\) \{\s*return \(\s*<section>\s*<a href="#\/loans">← Loans<\/a>\s*<Empty>This loan was deleted or is not on the server\.<\/Empty>/);
    expect(fn(loansPage, 'LoanPersonScreen')).toMatch(/<section>\s*<a href="#\/loans">← Loans<\/a>/);
    // On the loan's page "← Loans" is left only for the deleted page and the back link's fallback (load error, no name).
    expect(detail.match(/<a href="#\/loans">← Loans<\/a>/g)).toHaveLength(1);
    expect(fn(loansPage, 'LoanBackLink').match(/<a href="#\/loans">← Loans<\/a>/g)).toHaveLength(1);
  });
});

describe('after Delete on the web: the person\x27s page while they still have loans on that side, else the Loans list', () => {
  it('others left: their page, which lists what is left; their last loan there: the Loans list', () => {
    const gone = L();
    const left = L({ counterparty_name: 'ANA', archived_at: '2026-12-02T00:00:00Z' });
    // The server's list read after the delete (the deleted loan is no longer in it).
    const to = afterDelete([left, L({ direction: 'borrowed' })], gone);
    expect(to).toBe('#/loans/person/lent/ANA');
    const route = parseRoute(to ?? '');
    expect(personLoans([left], route.direction!, route.id!).map((l) => l.id)).toEqual([left.id]);
    // Last one on that side (the other side and other people do not count).
    expect(afterDelete([L({ direction: 'borrowed' }), L({ counterparty_name: 'Ben' })], gone)).toBe('#/loans');
    // The Loans list's own address, with no filters in it: the list keeps its remembered filters, as before.
    expect(parseRoute('#/loans')).toMatchObject({ name: 'loans' });
  });

  it('decided from the list as it is after the delete: a loan of theirs another device deleted meanwhile does not count', () => {
    const gone = L();
    const elsewhere = L();
    // The page still showed both; the server, read after the delete, has neither: the Loans list, not an empty page.
    expect(afterDelete([], gone)).toBe('#/loans');
    expect(afterDelete([elsewhere], gone)).toBe('#/loans/person/lent/Ana');
    // A loan with no name (old data): the Loans list.
    expect(afterDelete([L({ counterparty_name: '' })], L({ counterparty_name: '  ' }))).toBe('#/loans');
  });

  it('the sheet deletes, then reads the server\x27s list; the Loans list if that read fails', () => {
    expect(sheet).toMatch(
      /let next: AfterLoanDelete = \{ to: 'list' \};\s*await task\(\s*async \(\) => \{\s*const out = await deleteLoan\(api, loan, entries\);\s*if \(out\.kind !== 'deleted'\) return out\.message;\s*try \{\s*next = afterLoanDelete\(await api\.loans\(\), loan\);\s*\} catch \{\s*next = \{ to: 'list' \};\s*\}\s*return null;\s*\},\s*\(\) => \{\s*const to = hashAfterLoanDelete\(window\.location\.hash, loan\.id, next\);\s*if \(to\) window\.location\.hash = to;\s*\},\s*\);/,
    );
    // That is the sheet's only change of address.
    expect(sheet.match(/window\.location\.hash =/g)).toHaveLength(1);
    expect(loansPage).not.toContain("window.location.hash = '#/loans';");
    // The sheet's loan has the current name and side whenever the delete goes through: the delete refuses a loan
    // changed on the server since the sheet opened.
    expect(code('lib/parentDelete.ts')).toContain('was changed on another device');
    expect(detail).toContain('<LoanSheet loan={loan} wallets={wallets} entries={entries.data && !entries.error ? entries.data : null} onClose={() => setSheet(null)} />');
  });
});

describe('after Delete on the web: the address changes only while the user is still on the loan\x27s page', () => {
  const loan = L({ id: '0b6f2a1e-7c4d-4e2a-9f10-3a5b6c7d8e9f', counterparty_name: 'Hana' });
  const toPerson = { to: 'person', direction: 'lent', name: 'Hana' } as const;
  const toList = { to: 'list' } as const;

  it('still on the loan\x27s page: the person\x27s page or the Loans list', () => {
    expect(hashAfterLoanDelete(`#/loans/${loan.id}`, loan.id, toPerson)).toBe('#/loans/person/lent/Hana');
    expect(hashAfterLoanDelete(`#/loans/${loan.id}`, loan.id, toList)).toBe('#/loans');
  });

  it('the page is compared the way the router reads it: a query, a trailing slash or a missing slash is still this loan', () => {
    for (const here of [`#/loans/${loan.id}?from=list`, `#/loans/${loan.id}/`, `#loans/${loan.id}`]) {
      expect(parseRoute(here), here).toMatchObject({ name: 'loan', id: loan.id });
      expect(hashAfterLoanDelete(here, loan.id, toPerson), here).toBe('#/loans/person/lent/Hana');
    }
  });

  it('left meanwhile (the browser\x27s Back, a link): no change, they stay where they went', () => {
    const elsewhere = [
      '#/loans/person/lent/Hana', // Back to the person's page
      '#/loans', // the Loans list
      '#/loans/1d2e3f40-0000-4000-8000-000000000000', // another loan
      '#/home',
      '#/transactions?wallet=w1',
      '', // the start page
      `#/stashes/${loan.id}`, // the same id elsewhere is not the loan's page
    ];
    for (const here of elsewhere) {
      expect(hashAfterLoanDelete(here, loan.id, toPerson), here).toBeNull();
      expect(hashAfterLoanDelete(here, loan.id, toList), here).toBeNull();
    }
  });
});
