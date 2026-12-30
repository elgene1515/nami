// The Loans list on the phone (2026-12-28): the search and filters (kept
// while the app runs), open loans at first (settled ones no longer show
// unless picked), Lent and Borrowed as on the web, one row per person, the
// person's screen on top (Android back returns), and "Add loan" with the
// person and side filled in. The finishing round (2026-12-29): the web's
// badge rule (Settled teal, Archived grey, Overdue amber), a loan's screen
// with the person screen's badge and no "Add loan", and "Bring back" on the
// edit sheets. No phone here: the helpers are run and the screens' source is
// checked for what the user sees.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultLoanFilters, type LoanFilters } from '@nami/shared';
import { DARK, LIGHT } from '@nami/shared/design';
import { describe, expect, it } from 'vitest';
import { rememberLoanFilters, rememberedLoanFilters } from '../src/state/loanFiltersMemory';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('src/screens/Loans.tsx');
const webCss = readFileSync(join(ROOT, '..', 'web', 'src', 'styles.css'), 'utf8');
/** A function's source, up to its closing brace at the start of a line (LF or CRLF). */
const fn = (src: string, name: string) => {
  const m = new RegExp(`function ${name}\\([\\s\\S]*?\\r?\\n\\}\\r?\\n`).exec(src);
  if (!m) throw new Error(`function ${name} not found in the source`);
  return m[0];
};

describe('the filters while the app runs', () => {
  it('the list remembers them per user; Back from a person or a loan starts from them', () => {
    const f: LoanFilters = { ...defaultLoanFilters('2026-12-28'), query: 'ana', type: 'borrowed', status: 'settled' };
    expect(rememberedLoanFilters('u-loans')).toBeNull();
    rememberLoanFilters('u-loans', f);
    expect(rememberedLoanFilters('u-loans')).toEqual(f);
    expect(rememberedLoanFilters('u-other')).toBeNull();
  });

  it('the screen starts from them (else open loans, every date) and keeps them up to date', () => {
    expect(screen).toContain('const [start] = useState(() => rememberedLoanFilters(userId) ?? defaultLoanFilters(todayLocal()));');
    expect(screen).toContain('rememberLoanFilters(userId, { query, period, type, status });');
    expect(defaultLoanFilters('2026-12-28')).toMatchObject({ status: 'open', type: '', query: '', period: { mode: 'all' } });
  });
});

describe('the Loans list', () => {
  it('the search, the start dates (as on Activity), the type and the status', () => {
    expect(screen).toContain('<SearchBox label="Search loans" placeholder="Search name, terms, amount, date" value={query} onChangeText={setQuery} />');
    expect(screen).toContain('<PeriodPicker label="Start date" period={period} setPeriod={setPeriod} />');
    expect(screen).toContain('<Choice label="Type" options={TYPES} value={type} onChange={setType} />');
    expect(screen).toContain('<Choice label="Status" options={STATUSES} value={status} onChange={setStatus} />');
    expect(screen).toContain('{range.ok ? null : <Notice kind="warn">{range.error}</Notice>}');
  });

  it('reads archived loans too, so the Archived and All statuses can show them; the filters decide', () => {
    expect(screen).toContain('const loans = useData((db) => loansView(db, true).map(toItem));');
    expect(screen).toContain('() => filterLoans(loans, { query, period, type, status }, today),');
  });

  it('the totals and the charts follow the filters and count the loans not archived (2026-12-28)', () => {
    expect(screen).toContain('const counted = useMemo(() => countedLoans(found), [found]);');
    expect(screen).toMatch(/const split = useMemo\(\(\) => \{\s*if \(!counted\.length\) return null;[\s\S]*?loanSplit\(\s*counted\.map\([\s\S]*?\}, \[counted, figures\]\);/);
    expect(screen).toContain("{split && split !== 'too large' ? <LoanCharts split={split} /> : null}");
    expect(screen).toContain('note="The loans that match the filters, archived ones not counted. Settled = payments and write-offs so far, out of the amount plus charges."');
  });

  it('split into Lent and Borrowed (Type shows one), one row per person that opens their screen', () => {
    expect(screen).toContain('const sides = type ? [type] : LOAN_DIRECTIONS;');
    // A side's total leaves archived loans out (loansOwed); a side whose matches are all archived says "Archived".
    expect(screen).toContain('const onSide = found.filter((l) => l.direction === dir);');
    expect(screen).toContain('{allArchived(onSide) ? <Badge kind="muted">Archived</Badge> : <Owed minor={loansOwed(onSide)} />}');
    expect(screen).toContain('subtitle={loanCountText(p.loans.length)}');
    expect(screen).toContain("onPress={() => nav.push({ name: 'loanPerson', direction: dir, counterparty: p.name })}");
    // All the row's matches archived: "Archived" instead of an amount (a 0 would read as settled). Settled is teal (2026-12-29).
    expect(screen).toContain('right={p.archived ? <Badge kind="muted">Archived</Badge> : p.settled ? <Badge kind="teal">Settled</Badge> : <Owed minor={p.owed_minor} />}');
  });

  it('a person\x27s sync badge comes from all their loans on that side, so the filters never hide a sync problem (code review)', () => {
    expect(screen).toContain('const sync = useMemo(() => syncByPerson(loans), [loans]);');
    expect(screen).toContain('badge={<SyncBadge status={sync.get(p.key)} />}');
    expect(screen).toMatch(/const key = personKey\(l\.direction, l\.counterparty_name\);\s*const s = l\.row\.sync_status;\s*if \(s === 'conflict' \|\| \(s === 'pending' && out\.get\(key\) !== 'conflict'\)\) out\.set\(key, s\);/);
  });

  it('says whether there are no loans at all or none match', () => {
    expect(screen).toContain('<Empty>No loans yet.</Empty>');
    expect(screen).toContain('{loans.length > 0 && found.length === 0 ? (');
    expect(screen).toContain('<Empty>No loans match these filters.</Empty>');
  });
});

describe('the person\x27s screen', () => {
  it('is a screen on the stack: Back and Android\x27s back button close it', () => {
    expect(code('src/state/nav.tsx')).toContain("{ name: 'loanPerson'; direction: 'lent' | 'borrowed'; counterparty: string }");
    expect(code('App.tsx')).toMatch(/case 'loanPerson':\s*return <LoanPersonScreen direction=\{top\.direction\} counterparty=\{top\.counterparty\} \/>;/);
    expect(screen).toContain('<Screen title={name} right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>');
  });

  it('every loan with them on that side, whatever the filters, with its badges; a loan opens the loan', () => {
    expect(screen).toContain('const theirs = personLoans(loans, direction, counterparty);');
    expect(screen).toContain('badge={<LoanBadges status={loanStatus(l, today)} sync={l.row.sync_status} />}');
    expect(fn(screen, 'LoanBadges')).toMatch(/<LoanStatusBadge status=\{status\} \/>\s*<SyncBadge status=\{sync\} \/>/);
    expect(screen).toContain("onPress={() => nav.push({ name: 'loan', id: l.id })}");
    // Archived loans are listed (badged "Archived, not counted") and left out of the total by loansOwed, as on the list (2026-12-28).
    expect(screen).toContain('<Owed minor={loansOwed(theirs)} style={{ fontSize: 26, marginTop: 4 }} />');
    // Every loan of theirs archived: "Archived", as on their list row, not a 0 that reads as settled (code review).
    expect(screen).toMatch(
      /\{allArchived\(theirs\) \? \(\s*<Badge kind="muted" style=\{\{ alignSelf: 'flex-start', marginTop: 6 \}\}>\s*Archived\s*<\/Badge>\s*\) : \(\s*<Owed minor=\{loansOwed\(theirs\)\} style=\{\{ fontSize: 26, marginTop: 4 \}\} \/>\s*\)\}/,
    );
    // The long badge and a sync badge wrap onto two lines on a narrow screen.
    expect(screen).toContain("<View style={{ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 6 }}>");
  });

  it('the overdue badge has the warning colours', () => {
    expect(code('src/ui/kit.tsx')).toContain("kind === 'warn' ? [c.warnBg, c.warn]");
  });
});

describe('one badge rule on every Loans screen, as on the web (2026-12-29)', () => {
  const kit = code('src/ui/kit.tsx');

  it('the Badge has a teal kind in the theme\x27s accent colours, the colours of the web\x27s plain badge', () => {
    expect(kit).toContain("kind: 'review' | 'pending' | 'muted' | 'warn' | 'teal';");
    expect(kit).toContain("kind === 'teal' ? [c.accentSoft, c.accent]");
    expect(kit).toContain(': [c.panel2, c.muted];');
    // The same tokens on both: the web's plain badge is accent-soft on accent, its grey one panel-2 on muted, its amber one warn-bg on warn.
    for (const t of [LIGHT, DARK]) {
      for (const k of ['accentSoft', 'accent', 'panel2', 'muted', 'warnBg', 'warn'] as const) expect(t[k]).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(webCss).toMatch(/\.badge \{\s*background: var\(--accent-soft\);\s*color: var\(--accent\);/);
    expect(webCss).toMatch(/\.badge\.muted,\s*\.badge\.archived \{\s*background: var\(--panel-2\);\s*color: var\(--muted\);\s*\}/);
    expect(webCss).toMatch(/\.badge\.overdue \{\s*background: var\(--warn-bg\);\s*color: var\(--warn\);\s*\}/);
  });

  it('Settled teal, Overdue amber, Archived and "Archived, not counted" grey: person rows, a person\x27s loans and a loan\x27s screen', () => {
    expect(screen).toContain("const STATUS_BADGE = { overdue: 'warn', settled: 'teal', archived: 'muted' } as const;");
    expect(fn(screen, 'LoanStatusBadge')).toMatch(
      /return status === 'open' \? null : \(\s*<Badge kind=\{STATUS_BADGE\[status\]\} style=\{style\}>\s*\{LOAN_STATUS_LABEL\[status\]\}\s*<\/Badge>\s*\);/,
    );
    // Every Settled is teal and every Archived grey; no grey Settled is left.
    expect(screen).not.toContain('<Badge kind="muted">Settled</Badge>');
    expect(screen).not.toMatch(/kind="muted"[^>]*>\s*Settled/);
    expect(screen.match(/<Badge kind="muted"[^>]*>\s*Archived\s*<\/Badge>/g)).toHaveLength(3);
    expect(screen.match(/<Badge kind="teal">Settled<\/Badge>/g)).toHaveLength(1);
  });

  it('a loan\x27s own screen shows the person screen\x27s badge from loanStatus and the same today (archived wins), and keeps "Overpaid by"', () => {
    const detail = fn(screen, 'LoanDetailScreen');
    expect(detail).toContain('const today = useToday();');
    // Before the early return, so the hooks keep their order.
    expect(detail.indexOf('const today = useToday();')).toBeLessThan(detail.indexOf('if (!loan) {'));
    expect(detail).toContain("<LoanStatusBadge status={loanStatus(toItem(loan), today)} style={{ alignSelf: 'flex-start', marginTop: 6 }} />");
    expect(detail).not.toContain('outstanding_minor <= 0 ?');
    expect(detail).not.toContain('Settled');
    expect(detail).toContain('{loan.outstanding_minor < 0 ? <Notice kind="warn">{`Overpaid by ${peso(-loan.outstanding_minor)}.`}</Notice> : null}');
    expect(fn(screen, 'LoanPersonScreen')).toContain('const today = useToday();');
  });
});

describe('"Add loan" fills in the person and the side', () => {
  it('is on the person\x27s screen and not on a loan\x27s screen (2026-12-29)', () => {
    const person = fn(screen, 'LoanPersonScreen');
    expect(person).toContain('<Button title="Add loan" onPress={() => setAdding(true)} />');
    expect(person).toContain('{adding ? <LoanSheet loan={null} start={{ direction, counterparty_name: name }} onClose={() => setAdding(false)} /> : null}');
    // A loan's screen: "Add entry" and "Edit loan" only; no button, state or sheet for a new loan.
    const detail = fn(screen, 'LoanDetailScreen');
    expect(detail).toMatch(
      /<Actions>\s*<Button title="Add entry" onPress=\{\(\) => setEntry\('new'\)\} \/>\s*<Button title="Edit loan" kind="secondary" onPress=\{\(\) => setEditing\(true\)\} \/>\s*<\/Actions>/,
    );
    expect(detail).not.toContain('Add loan');
    expect(detail).not.toMatch(/\badding\b|setAdding/);
    expect(detail).not.toContain('start=');
    expect(screen.match(/title="Add loan"/g)).toHaveLength(1);
    // Only the name and the side: the date is today's and the rest empty, as for any new loan.
    expect(screen).toContain('{ ...emptyLoanForm(todayLocal()), ...start }');
  });

  it('the list\x27s own "Add" still opens an empty new loan', () => {
    expect(screen).toContain('{adding ? <LoanSheet loan={null} onClose={() => setAdding(false)} /> : null}');
  });
});

describe('"Bring back", as on the web (2026-12-29)', () => {
  it('an archived category, loan, stash or wallet\x27s sheet says "Bring back"; the toast still says it is back', () => {
    const sheets = [
      ['Categories', 'category', 'Category'],
      ['Loans', 'loan', 'Loan'],
      ['Stashes', 'stash', 'Stash'],
      ['Wallets', 'wallet', 'Wallet'],
    ] as const;
    for (const [file, row, name] of sheets) {
      const src = code(`src/screens/${file}.tsx`);
      expect(src).toContain(`<Button title={${row}.archived_at ? 'Bring back' : 'Archive'} kind="secondary" onPress={archive} />`);
      expect(src).not.toContain('Unarchive');
      expect(src).toContain(`${row}.archived_at ? '${name} is back.' : '${name} archived.'`);
      // The web says the same.
      expect(readFileSync(join(ROOT, '..', 'web', 'src', 'screens', `${file}.tsx`), 'utf8')).toContain(`${row}.archived_at ? 'Bring back' : 'Archive'`);
    }
  });
});
