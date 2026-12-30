// The Loans list on the web (2026-12-28): the search and filters (kept for
// the browser session), the list grouped by person within Lent and Borrowed,
// the person's page (#/loans/person/<side>/<name>) and "Add loan" with the
// person and side filled in. The finishing round (2026-12-29): one badge
// rule (Settled teal, Archived grey, Overdue amber), a loan's page with the
// person page's badge and no "Add loan", archived rows that fade all but the
// badge, and every badge at one size. No browser here: the helpers are run,
// and the page source and styles.css are checked for what the user sees.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOAN_STATUS_LABEL, defaultLoanFilters, loanStatus } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import type { FilterStore } from '../src/lib/historyFilters';
import { loanFiltersFromText, loanFiltersToText, rememberLoanFilters, rememberedLoanFilters } from '../src/lib/loanFilters';
import { TABS } from '../src/lib/menu';
import { loanPersonHref, parseRoute } from '../src/lib/route';

const SRC = join(__dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const css = read('styles.css');
const loans = code('screens/Loans.tsx');
const TODAY = '2026-12-28';
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};
/** Every rule in styles.css as [its selectors, its body], comments left out (the rules inside a media query too). */
const RULES = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
  (m) => [m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), m[2]!] as const,
);
/** The values a property gets in every rule that names this exact selector. */
const decl = (selector: string, prop: string) =>
  RULES.filter(([sels]) => sels.includes(selector)).flatMap(([, body]) => {
    const m = new RegExp(`(?:^|[;{\\s])${prop}:\\s*([^;]+);`).exec(body);
    return m ? [m[1]!.trim()] : [];
  });

const memoryStore = (): FilterStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('the person\x27s page route', () => {
  it('#/loans/person/<side>/<name> opens their page; the Loans tab stays lit', () => {
    expect(parseRoute('#/loans/person/lent/Ana%20S.')).toMatchObject({ name: 'loanPerson', id: 'Ana S.', direction: 'lent' });
    expect(parseRoute('#/loans/person/borrowed/Ben')).toMatchObject({ name: 'loanPerson', id: 'Ben', direction: 'borrowed' });
    expect(TABS.find((t) => t.href === '#/loans')!.match).toEqual(['loans', 'loan', 'loanPerson']);
  });

  it('any name goes there and back unchanged (a "/", "?", "#" or "%" stays part of the name)', () => {
    for (const name of ['Ana S.', 'A/B', 'Who? #1', '100% Juan', 'Niño Dela Cruz', 'x&y=z']) {
      const href = loanPersonHref('lent', name);
      expect(parseRoute(href), name).toMatchObject({ name: 'loanPerson', id: name, direction: 'lent' });
    }
  });

  it('a wrong side, a missing name or a broken encoding opens the Loans list; a loan id still opens the loan', () => {
    for (const hash of ['#/loans/person/gift/Ana', '#/loans/person/lent/', '#/loans/person/lent', '#/loans/person', '#/loans/person/lent/%E0%A4%A']) {
      expect(parseRoute(hash), hash).toMatchObject({ name: 'loans' });
    }
    expect(parseRoute('#/loans/6e1d8b2f-2c3d-4e4f-9a51-6b7c8d9e0f1a')).toMatchObject({ name: 'loan', id: '6e1d8b2f-2c3d-4e4f-9a51-6b7c8d9e0f1a' });
    expect(parseRoute('#/loans')).toMatchObject({ name: 'loans' });
  });

  it('the app draws the page, keyed by side and name', () => {
    const app = code('App.tsx');
    expect(app).toContain('<LoanPersonScreen key={`${route.direction}/${route.id}`} direction={route.direction} name={route.id} />');
    expect(app).toContain("{route.name === 'loanPerson' && route.id && route.direction ? (");
    // A page that failed starts again on another person, also one with the same name on the other side.
    expect(app).toContain('<ErrorBoundary key={`${route.name}/${route.direction ?? \x27\x27}/${route.id ?? \x27\x27}?${route.params.toString()}`}>');
  });
});

describe('the filters are kept for the browser session', () => {
  it('opening a person or a loan and coming back finds the same search and filters', () => {
    const store = memoryStore();
    const f = { query: 'ana', period: { mode: 'month' as const, month: '2026-11', year: '2026', day: TODAY, from: '', to: '' }, type: 'lent' as const, status: 'overdue' as const };
    rememberLoanFilters(store, 'u1', f);
    expect(rememberedLoanFilters(store, 'u1', TODAY)).toEqual(f);
    // Another user on this browser starts with the default.
    expect(rememberedLoanFilters(store, 'u2', TODAY)).toEqual(defaultLoanFilters(TODAY));
  });

  it('the default is open loans, every start date, both sides; nonsense falls back to it', () => {
    expect(loanFiltersFromText(null, TODAY)).toEqual(defaultLoanFilters(TODAY));
    const odd = loanFiltersFromText('mode=week&type=gift&status=lost&q=ben', TODAY);
    expect(odd).toMatchObject({ query: 'ben', type: '', status: 'open', period: { mode: 'all' } });
    for (const status of ['open', 'overdue', 'settled', 'archived', 'all'] as const) {
      expect(loanFiltersFromText(loanFiltersToText({ ...defaultLoanFilters(TODAY), status }), TODAY).status).toBe(status);
    }
  });

  it('a range keeps both ends; switching the dates back finds the last pick', () => {
    const f = { ...defaultLoanFilters(TODAY), period: { mode: 'range' as const, year: '2025', month: '2026-12', day: TODAY, from: '2026-01-01', to: '' } };
    expect(loanFiltersFromText(loanFiltersToText(f), TODAY).period).toEqual(f.period);
  });

  it('a blocked store never breaks the page', () => {
    const blocked: FilterStore = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => rememberLoanFilters(blocked, 'u1', defaultLoanFilters(TODAY))).not.toThrow();
    expect(rememberedLoanFilters(blocked, 'u1', TODAY)).toEqual(defaultLoanFilters(TODAY));
  });

  it('the list starts from them and keeps them up to date', () => {
    expect(loans).toContain('const filterStore = sessionFilterStore();');
    expect(loans).toContain('const [start] = useState(() => rememberedLoanFilters(filterStore, user.id, today));');
    expect(loans).toContain('rememberLoanFilters(filterStore, user.id, { query, period, type, status });');
  });
});

describe('the Loans list', () => {
  it('has a search, the start dates, the type and the status (no more "Show settled and archived" box)', () => {
    expect(loans).not.toContain('Show settled and archived');
    expect(loans).not.toContain('showSettled');
    // inputRef (2026-12-29): "Clear filters" moves the focus to the search box.
    expect(loans).toContain('<SearchBox label="Search loans" placeholder="Search name, terms, amount or date" value={query} onChange={setQuery} inputRef={search} />');
    expect(loans).toContain('<Segmented label="Start date" value={period.mode} options={PERIODS} onChange={(mode) => setPeriod((p) => ({ ...p, mode }))} />');
    expect(loans).toContain('<PeriodInputs period={period} setPeriod={setPeriod} />');
    expect(loans).toContain('<select aria-label="Type" value={type}');
    expect(loans).toContain('<select aria-label="Status" value={status}');
    expect(loans).toContain('{range.ok ? null : <Notice kind="warn">{range.error}</Notice>}');
  });

  it('the list shows the loans that match; the totals and the charts count the ones not archived (2026-12-28)', () => {
    expect(loans).toContain('() => filterLoans(loans, { query, period, type, status }, today),');
    expect(loans).toContain('const counted = useMemo(() => countedLoans(found), [found]);');
    expect(loans).toContain('{lists.data ? <LoanCharts loans={counted} /> : null}');
    expect(loans).toContain('const people = useMemo(() => loanPeople(found, loans), [found, loans]);');
    // A side's total leaves archived loans out (loansOwed); a side whose matches are all archived says "Archived".
    expect(loans).toContain('const onSide = found.filter((l) => l.direction === dir);');
    expect(loans).toContain('{allArchived(onSide) ? <span className="badge muted">Archived</span> : <Money minor={loansOwed(onSide)} />}');
    expect(loans).toContain('note="The loans that match the filters, archived ones not counted. Settled = payments and write-offs so far, out of the amount plus charges."');
  });

  it('Lent and Borrowed, one row per person: name, how many loans, still owed, Settled or Archived; a row opens the person', () => {
    expect(loans).toContain("const sides = type ? [type] : (['lent', 'borrowed'] as const);");
    expect(loans).toContain('<a className="card-main" href={loanPersonHref(dir, p.name)}>');
    expect(loans).toContain('<small className="muted">{loanCountText(p.loans.length)}</small>');
    // All the row's matches archived: a grey "Archived" instead of an amount (a 0 would read as settled).
    expect(loans).toMatch(
      /\{p\.archived \? \(\s*<span className="badge muted">Archived<\/span>\s*\) : p\.settled \? \(\s*<span className="badge">Settled<\/span>\s*\) : \(\s*<Money minor=\{p\.owed_minor\} className="big" \/>\s*\)\}/,
    );
    expect(loans).toContain("<li key={p.key} className={`card loan-card ${p.archived ? 'archived' : ''}`}>");
    expect(decl('.badge.muted', 'background')).toEqual(['var(--panel-2)']);
    expect(decl('.badge.muted', 'color')).toEqual(['var(--muted)']);
  });

  it('says whether there are no loans at all or none match', () => {
    expect(loans).toContain('{lists.data && loans.length === 0 ? <Empty>No loans yet.</Empty> : null}');
    expect(loans).toContain('{lists.data && loans.length > 0 && found.length === 0 ? <Empty>No loans match these filters.</Empty> : null}');
  });

  it('the top "Add loan" still opens an empty new loan', () => {
    expect(loans).toContain('{adding ? <LoanSheet loan={null} wallets={wallets} onClose={() => setAdding(false)} /> : null}');
  });
});

describe('the person\x27s page and "Add loan"', () => {
  it('every loan with them on that side, whatever the filters, with its status badge and what is still owed', () => {
    expect(loans).toContain('const theirs = personLoans(loans, direction, name);');
    expect(loans).toContain('const status = loanStatus(l, today);');
    expect(loans).toContain("{status === 'open' ? null : <span className={`badge ${status}`}>{LOAN_STATUS_LABEL[status]}</span>}");
    expect(loans).toContain('<a className="card-main" href={`#/loans/${l.id}`}>');
    // Archived loans are listed (badged "Archived, not counted") and left out of the total by loansOwed, as on the list (2026-12-28).
    expect(loans).toContain('<Money minor={loansOwed(theirs)} className="big" />');
    expect(loans).toContain('{theirs.map((l) => {');
    // Every loan of theirs archived: "Archived" in grey, as on their list row, not a 0 that reads as settled (code review).
    expect(loans).toContain('{allArchived(theirs) ? <span className="badge muted">Archived</span> : <Money minor={loansOwed(theirs)} className="big" />}');
    expect(css).toMatch(/\.totals > div > \.badge \{\s*align-self: flex-start;\s*\}/);
    // On a narrow screen the long badge takes two lines, so the date and the amount keep their room. (A loan's page has its
    // badge inside the box since 2026-12-29, on its own line there, so it needs no wrap rule.)
    expect(css).toMatch(/@media \(max-width: 639px\) \{\s*\.card-main > \.badge\.archived \{\s*white-space: normal;\s*max-width: 8em;/);
  });

  it('"Add loan" is on the person\x27s page, filling in the person and the side, and not on a loan\x27s page (2026-12-29)', () => {
    const person = fn(loans, 'LoanPersonScreen');
    expect(person).toMatch(/<button className="primary" onClick=\{\(\) => setAdding\(true\)\}>\s*Add loan\s*<\/button>/);
    expect(person).toContain('<LoanSheet loan={null} start={{ direction, counterparty_name: shownName }} wallets={wallets} onClose={() => setAdding(false)} />');
    // Only the name and the side: the date is today's and the rest empty, as for any new loan.
    expect(loans).toContain('(loan ? loanToForm(loan) : { ...emptyLoanForm(todayLocal()), ...start })');
    // A loan's page: Collection or Payment, Charge and Write-off, and no "Add loan" (no button, no sheet, no start).
    const detail = fn(loans, 'LoanDetailScreen');
    expect(detail).toMatch(
      /<div className="actions">\s*<button className="primary" onClick=\{\(\) => setSheet\('payment'\)\}>\s*\{entryKindLabel\('payment', loan\.direction\)\}\s*<\/button>\s*<button className="ghost" onClick=\{\(\) => setSheet\('charge'\)\}>\s*Charge\s*<\/button>\s*<button className="ghost" onClick=\{\(\) => setSheet\('writeoff'\)\}>\s*Write-off\s*<\/button>\s*<\/div>/,
    );
    expect(detail).not.toContain('Add loan');
    expect(detail).not.toContain("'add'");
    expect(detail).not.toContain('start=');
    expect(detail).toContain("const [sheet, setSheet] = useState<'edit' | EntryKind | LoanEntry | null>(null);");
    expect(detail).toContain("{loan && sheet && sheet !== 'edit' ? (");
    // Exactly two "Add loan" buttons left: the list's and the person's.
    expect(loans.match(/>\s*Add loan\s*<\/button>/g)).toHaveLength(2);
  });
});

describe('one badge rule on every Loans screen (2026-12-29)', () => {
  it('Settled teal (the plain badge), Overdue amber, Archived and "Archived, not counted" grey', () => {
    expect([decl('.badge', 'background'), decl('.badge', 'color')]).toEqual([['var(--accent-soft)'], ['var(--accent)']]);
    // Settled has no colours of its own: the plain teal badge, on a person's row ("badge"), a person's loan and a loan's page ("badge settled").
    expect(RULES.some(([sels]) => sels.some((s) => s.includes('.badge.settled')))).toBe(false);
    expect(loans).toContain('<span className="badge">Settled</span>');
    expect([decl('.badge.overdue', 'background'), decl('.badge.overdue', 'color')]).toEqual([['var(--warn-bg)'], ['var(--warn)']]);
    // An archived loan's own badge ("badge archived") is grey, the same as the "Archived" one ("badge muted").
    expect(decl('.badge.archived', 'background')).toEqual(decl('.badge.muted', 'background'));
    expect(decl('.badge.archived', 'color')).toEqual(decl('.badge.muted', 'color'));
    expect(decl('.badge.archived', 'background')).toEqual(['var(--panel-2)']);
    // The status badges come from loanStatus with these class names.
    expect(LOAN_STATUS_LABEL).toEqual({ open: 'Open', overdue: 'Overdue', settled: 'Settled', archived: 'Archived, not counted' });
  });

  it('a loan\x27s own page shows the person page\x27s badge from loanStatus and the same today: Overdue, Settled, "Archived, not counted", none while open', () => {
    const detail = fn(loans, 'LoanDetailScreen');
    expect(detail).toContain('const today = useToday();');
    expect(detail).toContain("const status = loan ? loanStatus(loan, today) : 'open';");
    expect(detail).toContain("{status === 'open' ? null : <span className={`badge ${status}`}>{LOAN_STATUS_LABEL[status]}</span>}");
    // Inside the "still owe" box, right after the amount (see the next describe); "Overpaid by" stays.
    expect(detail).not.toContain('loan.settled');
    expect(detail).toContain('{loan.outstanding_minor < 0 ? <Notice kind="warn">Overpaid by {peso(-loan.outstanding_minor)}.</Notice> : null}');
    // The person's page uses the same today source.
    expect(fn(loans, 'LoanPersonScreen')).toContain('const today = useToday();');
    // The rule itself: archived wins over settled, settled over overdue.
    const loan = { outstanding_minor: 0, due_on: '2026-12-01', archived_at: null as string | null };
    expect(loanStatus(loan, TODAY)).toBe('settled');
    expect(loanStatus({ ...loan, archived_at: '2026-12-20T00:00:00Z' }, TODAY)).toBe('archived');
    expect(loanStatus({ ...loan, outstanding_minor: 500 }, TODAY)).toBe('overdue');
    expect(loanStatus({ ...loan, outstanding_minor: 500, due_on: null }, TODAY)).toBe('open');
  });

  it('an archived loan\x27s row fades its words and amount, never its badge, on Loans only (wallets, stashes and categories fade whole)', () => {
    // Both Loans rows (the list and a person's page) carry loan-card.
    expect(loans.match(/className=\{`card loan-card \$\{(p\.archived|l\.archived_at) \? 'archived' : ''\}`\}/g)).toHaveLength(2);
    expect(loans).not.toMatch(/className=\{`card \$\{/);
    expect(decl('.card.loan-card.archived', 'opacity')).toEqual(['1']);
    expect(decl('.card.loan-card.archived > .card-main > :not(.badge)', 'opacity')).toEqual(['0.6']);
    // Everything else archived still fades as a whole, and nothing else is a loan-card.
    expect(decl('.card.archived', 'opacity')).toEqual(['0.6']);
    expect(decl('.row.archived', 'opacity')).toEqual(['0.6']);
    for (const screen of ['Wallets', 'Stashes', 'Categories']) expect(code(`screens/${screen}.tsx`)).not.toContain('loan-card');
    expect(code('screens/Wallets.tsx')).toContain("className={`card ${w.archived_at ? 'archived' : ''}`}");
    expect(code('screens/Stashes.tsx')).toContain("className={`card ${s.archived_at ? 'archived' : ''}`}");
    expect(code('screens/Categories.tsx')).toContain("className={`row ${c.archived_at ? 'archived' : ''}`}");
  });

  it('every badge is 0.78rem: a tile\x27s small words rule leaves badges alone', () => {
    expect(decl('.badge', 'font-size')).toEqual(['0.78rem']);
    expect(decl('.totals > div > .muted:not(.badge)', 'font-size')).toEqual(['0.8rem']);
    expect(RULES.some(([sels]) => sels.includes('.totals > div > .muted'))).toBe(false);
    // No rule that sets a size can reach a badge: its last part names only badge classes, and does not leave badges out.
    const BADGE_CLASSES = new Set(['badge', 'muted', 'archived', 'overdue', 'settled', 'open']);
    const reaching = RULES.flatMap(([sels, body]) => (/(^|;|\s)font-size:/.test(body) ? sels : [])).filter((s) => {
      if (s === '.badge' || s.includes(':not(.badge)')) return false;
      const last = s.split(/[\s>+~]+/).pop()!;
      if (/^[a-z]/i.test(last) && !last.startsWith('span')) return false; // p.muted, button.small, ...: never a badge (a span)
      const classes = [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!);
      return classes.length > 0 && classes.every((c) => BADGE_CLASSES.has(c));
    });
    expect(reaching).toEqual([]);
  });
});

describe('a loan\x27s page: the status badge inside the "still owe" box (2026-12-29)', () => {
  const detail = fn(loans, 'LoanDetailScreen');
  /** The rule bodies for this exact selector inside `@media (<query>)`, or outside any media query when query is null. */
  const rulesFor = (selector: string, query: string | null) => {
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const out: string[] = [];
    const media = /@media ([^{]+)\{((?:[^{}]*\{[^{}]*\})*\s*)\}/g;
    const outside = plain.replace(media, (_all, q: string, inner: string) => {
      if (query !== null && q.trim() === query) {
        for (const m of inner.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1]!.split(',').map((s) => s.trim()).includes(selector)) out.push(m[2]!);
      }
      return '';
    });
    // Every media block must have been taken out; otherwise its rules would count as rules for every width.
    if (/@media/.test(outside)) throw new Error('a @media block in styles.css did not split as expected; this helper needs a look');
    if (query === null) {
      for (const m of outside.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1]!.split(',').map((s) => s.trim()).includes(selector)) out.push(m[2]!);
    }
    return out.map((b) => b.replace(/\s+/g, ' ').trim());
  };

  it('the badge sits inside the box, beside the words and the amount (stacked together); none while open; "Overpaid by" stays under the box', () => {
    // ({} is what code() leaves of the JSX comment above the box.)
    expect(detail).toMatch(
      /<div className="totals">\s*(\{\}\s*)?<div className="loan-owed">\s*<div className="loan-owed-text">\s*<span className="muted">\{loan\.direction === 'lent' \? 'They still owe' : 'I still owe'\}<\/span>\s*<Money minor=\{Math\.max\(0, loan\.outstanding_minor\)\} className="big" \/>\s*<\/div>\s*\{status === 'open' \? null : <span className=\{`badge \$\{status\}`\}>\{LOAN_STATUS_LABEL\[status\]\}<\/span>\}\s*<\/div>\s*<\/div>\s*\{loan\.outstanding_minor < 0 \? <Notice kind="warn">Overpaid by/,
    );
    // One badge on the page, and no longer a sibling of the box in the tile grid (the box is the grid's only tile).
    expect(detail.match(/className=\{`badge /g)).toHaveLength(1);
    expect(detail).not.toMatch(/<\/div>\s*<\/div>\s*\{status === 'open' \? null : <span className=\{`badge/);
  });

  /**
   * A plain selector's specificity: [ids, classes + attributes + pseudo-classes, tags + "::" pseudo-elements].
   * Plain selectors only: anything with brackets (:not(), :nth-child(), ::part(), ...) or an old one-colon
   * pseudo-element (:before, :after, :first-line, :first-letter) follows other rules, so it refuses those.
   */
  const specificity = (s: string): [number, number, number] => {
    if (/\(|(?<!:):(before|after|first-line|first-letter)\b/.test(s)) throw new Error(`specificity() does not handle ${s}`);
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):[\w-]+/g) ?? []).length;
    const tags = (s.replace(/[.#][\w-]+|\[[^\]]*\]|::?[\w-]+/g, ' ').match(/[a-z][\w-]*/gi) ?? []).length + (s.match(/::[\w-]+/g) ?? []).length;
    return [ids, classes, tags];
  };
  /** Whether rule a wins over rule b by specificity alone (compared ids first, then classes, then tags). */
  const outranks = (a: string, b: string) => {
    const [x, y] = [specificity(a), specificity(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i >= 0 && x[i]! > y[i]!;
  };

  it('the rules (no browser here, so the rules are checked, not the drawing): from 640px a row box with the badge at the right end and align-self: center; up to 639px its own line under the amount, on the left; never wider than the box', () => {
    // The helper itself: the full specificity, not just the classes.
    expect(specificity('.totals > .loan-owed > .badge')).toEqual([0, 3, 0]);
    expect(specificity('.totals > div > .badge')).toEqual([0, 2, 1]);
    expect(specificity('#x a.b:hover::before')).toEqual([1, 2, 2]);
    expect(() => specificity('li:nth-child(odd)')).toThrow();
    expect(() => specificity('a:before')).toThrow();
    expect(outranks('.totals > div > .badge', '.totals > .loan-owed > .badge')).toBe(false);
    // Narrow first (every width), then the 640px and up override: the split is exactly the app's 639/640 breakpoint.
    expect(rulesFor('.loan-owed-text', null)).toEqual(['display: flex; flex-direction: column; gap: 0.15rem;']);
    expect(rulesFor('.totals > .loan-owed', null)).toEqual(['gap: 0.35rem;']);
    // Narrow: the box stays the tiles' column (.totals > div), and the badge takes the tile rule: on the left, its own size.
    expect(decl('.totals > div', 'flex-direction')).toEqual(['column']);
    expect(rulesFor('.totals > div > .badge', null)).toEqual(['align-self: flex-start;']);
    // Wide: the box becomes a row (its rule outranks the tiles' column), the words and amount on the left, the badge
    // at the right end with align-self: center, which outranks the tile rule's flex-start. The box's height is the
    // stacked words and amount, so the browser draws the badge halfway between the box's top and bottom; that
    // last step needs a browser and is not checked here.
    expect(rulesFor('.totals > .loan-owed', '(min-width: 640px)')).toEqual(['flex-direction: row; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.35rem 0.75rem;']);
    expect(rulesFor('.totals > .loan-owed > .badge', '(min-width: 640px)')).toEqual(['align-self: center;']);
    expect(outranks('.totals > .loan-owed', '.totals > div')).toBe(true);
    expect(outranks('.totals > .loan-owed > .badge', '.totals > div > .badge')).toBe(true);
    // A wrapped wide row (very large text only) puts the badge as close under the words as a narrow screen does:
    // the wide row gap is the narrow gap; the column gap stays 0.75rem.
    const wideGap = rulesFor('.totals > .loan-owed', '(min-width: 640px)')[0]!.match(/gap: ([^;]+);/)![1]!.split(' ');
    expect(wideGap).toEqual(['0.35rem', '0.75rem']);
    expect(rulesFor('.totals > .loan-owed', null)[0]).toBe(`gap: ${wideGap[0]};`);
    // Never wider than the box, at every width: a long badge ("Archived, not counted") may break onto two lines,
    // centred like a person's loan's badge. Its own size is untouched: the box rule sets no size or padding.
    // It stays as wide as its words, so it breaks only when it is wider than the box: up to 639px because of the
    // tile rule's align-self: flex-start (asserted above); from 640px because flex-shrink 0 with the row's
    // flex-wrap moves it to its own line before it is squeezed. That it stays one line at a normal text size is
    // the browser's drawing and is not checked here.
    expect(rulesFor('.totals > .loan-owed > .badge', null)).toEqual(['max-width: 100%; white-space: normal; text-align: center;']);
    expect(outranks('.totals > .loan-owed > .badge', '.badge')).toBe(true);
    expect(decl('.badge', 'flex-shrink')).toEqual(['0']);
    // The base badge rule stays nowrap. Every rule that lets a badge break: this one, and a person's loan's
    // "Archived, not counted" on a narrow screen (its own older rule).
    expect(decl('.badge', 'white-space')).toEqual(['nowrap']);
    expect(
      RULES.filter(([sels, body]) => /white-space:\s*normal/.test(body) && sels.some((s) => /\.badge\b/.test(s))).map(([sels]) => sels),
    ).toEqual([['.card-main > .badge.archived'], ['.totals > .loan-owed > .badge']]);
    expect(rulesFor('.card-main > .badge.archived', '(max-width: 639px)')).toHaveLength(1);
    // Nothing else places it: these are every rule that names the box.
    expect(RULES.filter(([sels]) => sels.some((s) => s.includes('loan-owed'))).map(([sels]) => sels)).toEqual([
      ['.totals > div > .muted:not(.badge)', '.loan-owed-text > .muted:not(.badge)'],
      ['.loan-owed-text'],
      ['.totals > .loan-owed'],
      ['.totals > .loan-owed > .badge'],
      ['.totals > .loan-owed'],
      ['.totals > .loan-owed > .badge'],
    ]);
    // No other rule under .totals reaches a badge (pseudo-classes and attributes included): the person page's tile rule
    // and the loan box's two only. A rule that leaves badges out (":not(.badge)") cannot reach one.
    expect(
      RULES.flatMap(([sels]) => sels).filter((s) => s.startsWith('.totals') && /\.badge\b/.test(s.replace(/:not\(\.badge\)/g, ''))),
    ).toEqual(['.totals > div > .badge', '.totals > .loan-owed > .badge', '.totals > .loan-owed > .badge']);
    // The badge keeps its own size and colours: still the plain badge rules, 0.78rem, theme variables only.
    expect(decl('.badge', 'font-size')).toEqual(['0.78rem']);
    // The words keep the tiles' small size one level in; that rule leaves badges out.
    expect(decl('.loan-owed-text > .muted:not(.badge)', 'font-size')).toEqual(['0.8rem']);
  });

  it('the rules for the old place beside the box are gone; the person page keeps its own', () => {
    expect(RULES.some(([sels]) => sels.some((s) => s.startsWith('.totals > .badge')))).toBe(false);
    expect(css).not.toMatch(/\.totals > \.badge/);
    // The narrow-screen wrap stays for a person's loan rows only.
    expect(RULES.filter(([sels]) => sels.some((s) => s.endsWith('.badge.archived') && s !== '.badge.archived')).map(([sels]) => sels)).toEqual([['.card-main > .badge.archived']]);
    // The person page's "Archived" inside its tile, unchanged.
    expect(decl('.totals > div > .badge', 'align-self')).toEqual(['flex-start']);
    expect(fn(loans, 'LoanPersonScreen')).toContain('{allArchived(theirs) ? <span className="badge muted">Archived</span> : <Money minor={loansOwed(theirs)} className="big" />}');
    // The tile's small-words rule leaves badges out, so it cannot reach the loan page's badge either.
    expect(decl('.totals > div > .muted:not(.badge)', 'font-size')).toEqual(['0.8rem']);
  });
});
