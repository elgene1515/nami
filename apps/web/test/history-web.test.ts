// History by day on the web (2026-12-26): the route of All transactions and
// the way back, the filters carried over, the tab's latest 20 with "View
// all transactions (N)", the All page's pages covering every match, and the
// day headers as real, visible, clickable buttons. No browser here: the
// helpers are run, and the page source and styles.css are checked for what
// the user sees (this morning's lesson: a rule elsewhere can cover or undo it).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { dayGroups, type DayEntry } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import {
  allTransactionsHref,
  defaultFilters,
  filtersFromParams,
  filtersToParams,
  ENTRY_WRITE_MS,
  debounced,
  entryWithFilters,
  filtersInEntry,
  lastFilters,
  namesFilters,
  plainClick,
  rememberLast,
  startFilters,
  transactionsHref,
  type FilterStore,
  type HistoryFilters,
} from '../src/lib/historyFilters';
import { TABS } from '../src/lib/menu';
import { PAGE_SIZE, pageOf } from '../src/lib/paging';
import { parseRoute } from '../src/lib/route';

const SRC = join(__dirname, '..', 'src');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');
const code = (rel: string) =>
  read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const css = read('styles.css');
const TODAY = '2026-12-26';

describe('the route and the way back', () => {
  it('#/transactions/all is the All transactions page; #/transactions stays the tab', () => {
    expect(parseRoute('#/transactions/all?mode=month&month=2026-12').name).toBe('transactionsAll');
    expect(parseRoute('#/transactions').name).toBe('transactions');
    expect(parseRoute('#/transactions?wallet=4d5e6f70-8192-4dae-bfc0-3b4c5d6e7f80').params.get('wallet')).toBe('4d5e6f70-8192-4dae-bfc0-3b4c5d6e7f80');
    // The Transactions tab stays marked on the All page.
    expect(TABS.find((t) => t.href === '#/transactions')!.match).toEqual(['transactions', 'transactionsAll']);
  });

  it('the app shows the All page on its route', () => {
    expect(code('App.tsx')).toContain("{route.name === 'transactionsAll' ? <AllTransactionsScreen key={route.params.toString()} params={route.params} /> : null}");
  });
});

/** A browser session's storage (a new one is a new session: the tab was closed). */
function sessionStore(): FilterStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/**
 * A small stand-in for one browser tab: history entries with an address and
 * a state, a link that adds an entry (no state), Back and Forward, its
 * session storage, and what the screens do: on opening, startFilters (the
 * entry's filters, else what the address names, else this session's last
 * for the user); on each change, the entry's state and the session's last;
 * on a plain click of "View all" or "Back to Transactions", the address of
 * the entry left behind gets its filters (leaving).
 */
function browser(userId = 'u1', session: FilterStore = sessionStore()) {
  const entries: Array<{ href: string; state: unknown }> = [];
  let at = -1;
  let user = userId;
  return {
    session,
    signIn(other: string) {
      user = other;
    },
    get address() {
      return entries[at]!.href;
    },
    open(href: string) {
      entries.splice(at + 1);
      entries.push({ href, state: null });
      at = entries.length - 1;
    },
    back() {
      at--;
    },
    forward() {
      at++;
    },
    /** The filters a page shows when it opens on the current entry. */
    mount(): HistoryFilters {
      return startFilters({ state: entries[at]!.state, params: parseRoute(entries[at]!.href).params, store: session, userId: user, today: TODAY });
    },
    /** The user changes the filters on the open page. */
    choose(f: HistoryFilters) {
      entries[at]!.state = entryWithFilters(entries[at]!.state, user, f);
      rememberLast(session, user, f);
    },
    /** A plain click on "View all" or "Back to Transactions". */
    follow(here: string, there: string) {
      entries[at]!.href = here;
      this.open(there);
    },
  };
}

describe('the filters (option A, the user\'s choice): Back, Forward and reload keep each page\'s; the menu link brings back the session\'s last', () => {
  const onTab: HistoryFilters = { walletId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', kind: 'expense', period: { mode: 'month', month: '2026-11' }, query: 'load' };
  const onAll: HistoryFilters = { walletId: '', kind: 'cost', period: { mode: 'year', year: '2026' }, query: '' };

  it('tab filters, "View all", then the browser Back: the tab comes back with its filters (garp S1)', () => {
    const b = browser();
    b.open('#/transactions');
    expect(b.mount().query).toBe('');
    b.choose(onTab);
    b.follow(transactionsHref(onTab), allTransactionsHref(onTab));
    expect(b.mount()).toMatchObject({ walletId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', kind: 'expense', query: 'load', period: { mode: 'month', month: '2026-11' } });
    b.back();
    expect(b.mount()).toMatchObject({ walletId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', kind: 'expense', query: 'load', period: { mode: 'month', month: '2026-11' } });
  });

  it('filters changed on All, the browser Back, then Forward (or a reload): All comes back with its own filters', () => {
    const b = browser();
    b.open('#/transactions');
    b.choose(onTab);
    b.follow(transactionsHref(onTab), allTransactionsHref(onTab));
    b.choose(onAll);
    b.back();
    expect(b.mount().query).toBe('load');
    b.forward();
    expect(b.mount()).toMatchObject({ kind: 'cost', walletId: '', period: { mode: 'year', year: '2026' } });
    expect(b.mount()).toMatchObject({ kind: 'cost', period: { mode: 'year', year: '2026' } });
  });

  it('A: Transactions from the menu or tab link (no filter in the address) brings back the filters and search last used in this session', () => {
    const b = browser();
    b.open('#/transactions');
    b.choose(onTab);
    b.open('#/wallets');
    b.open('#/transactions');
    expect(b.mount()).toMatchObject({ walletId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', kind: 'expense', query: 'load', period: { mode: 'month', month: '2026-11' } });
    // The last used anywhere counts, also on All transactions.
    b.follow(transactionsHref(onTab), allTransactionsHref(onTab));
    b.choose(onAll);
    b.open('#/home');
    b.open('#/transactions');
    expect(b.mount()).toMatchObject({ kind: 'cost', period: { mode: 'year', year: '2026' } });
  });

  it('A: a new session (the tab was closed) or another user starts fresh, on this month', () => {
    const first = browser('u1');
    first.open('#/transactions');
    first.choose(onTab);
    // A new tab: a new session store.
    const fresh = browser('u1');
    fresh.open('#/transactions');
    expect(fresh.mount()).toMatchObject({ walletId: '', kind: '', query: '', period: { mode: 'month', month: '2026-12' } });
    // Another user signing in on the same tab.
    first.signIn('u2');
    first.open('#/transactions');
    expect(first.mount()).toMatchObject({ walletId: '', kind: '', query: '', period: { mode: 'month', month: '2026-12' } });
    expect(lastFilters(first.session, 'u2')).toBeNull();
  });

  it('a link that names a filter opens with what it names (Wallets\' "Transactions" for one wallet)', () => {
    const b = browser();
    b.open('#/transactions');
    b.choose(onTab);
    b.open('#/wallets');
    b.open('#/transactions?wallet=2b3c4d5e-6f70-4b8c-9dae-1f2a3b4c5d6e');
    expect(b.mount()).toMatchObject({ walletId: '2b3c4d5e-6f70-4b8c-9dae-1f2a3b4c5d6e', query: '', period: { mode: 'month', month: '2026-12' } });
    expect(namesFilters(new URLSearchParams('wallet=x'))).toBe(true);
    expect(namesFilters(new URLSearchParams(''))).toBe(false);
  });

  it("another user's filters in a history entry are never used", () => {
    const b = browser('u1');
    b.open('#/transactions?wallet=3c4d5e6f-7081-4c9d-aebf-2a3b4c5d6e7f');
    b.choose(onTab);
    b.signIn('u2');
    expect(b.mount().walletId).toBe('3c4d5e6f-7081-4c9d-aebf-2a3b4c5d6e7f');
    expect(filtersInEntry(null, 'u1')).toBeNull();
    expect(filtersInEntry({ other: 1 }, 'u1')).toBeNull();
    expect(entryWithFilters({ other: 1 }, 'u1', onTab)).toMatchObject({ other: 1 });
  });

  it('only a plain left click writes the address (a Ctrl-click opens a new tab and stays here)', () => {
    const click = { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(plainClick(click)).toBe(true);
    expect(plainClick({ ...click, ctrlKey: true })).toBe(false);
    expect(plainClick({ ...click, metaKey: true })).toBe(false);
    expect(plainClick({ ...click, shiftKey: true })).toBe(false);
    expect(plainClick({ ...click, button: 1 })).toBe(false);
  });

  it('the screens do exactly that', () => {
    const t = code('screens/Transactions.tsx');
    expect(t).toContain('const filterStore = sessionFilterStore();');
    expect(t).toContain('const [start] = useState(() => startFilters({ state: window.history.state, params, store: filterStore, userId: user.id, today }));');
    // The entry's filters go through the debounced writer (garp M3); the session's last are written at once (option A).
    expect(t).toContain('() => debounced<HistoryFilters>((f) => safeReplaceState(entryWithFilters(window.history.state, user.id, f), window.location.href)),');
    expect(t).toContain('entryWriter.push({ walletId, kind, period, query });');
    expect(t).toContain('rememberLast(filterStore, user.id, { walletId, kind, period, query });');
    // Written before a reload; on going away a waiting write is dropped (the browser may be on another entry by then).
    expect(t).toMatch(/const beforeReload = \(\) => entryWriter\.flush\(\);\s*window\.addEventListener\('beforeunload', beforeReload\);/);
    expect(t).toMatch(/window\.removeEventListener\('beforeunload', beforeReload\);\s*entryWriter\.cancel\(\);/);
    // Leaving with a plain click: the waiting filters first, then this entry's address; never a throw.
    expect(t).toMatch(/if \(!plainClick\(e\)\) return;\s*flushEntry\(\);[^\n]*\n\s*safeReplaceState\(window\.history\.state, here\);/);
    expect(t).toContain('<a className="view-all" href={allTransactionsHref(h.filters)} onClick={(e) => leaving(e, transactionsHref(h.filters), h.flushEntry)}>');
    expect(t).toMatch(/<a className="back-link" href=\{transactionsHref\(h\.filters\)\} onClick=\{\(e\) => leaving\(e, allTransactionsHref\(h\.filters\), h\.flushEntry\)\}>\s*← Back to Transactions/);
    // No direct history write left in the screen: all go through safeReplaceState.
    expect(t).not.toMatch(/window\.history\.replaceState\(/);
    expect(code('lib/historyFilters.ts')).toMatch(/try \{\s*window\.history\.replaceState\(state, '', href\);\s*\} catch \{/);
  });

  it('history writes wait ~300 ms after the last change, flush and cancel work, and a refused write never throws (garp M3)', () => {
    let now = 0;
    const queue: Array<{ at: number; run: () => void; id: number }> = [];
    let next = 0;
    const timers = {
      set: (run: () => void, ms: number) => {
        const id = ++next;
        queue.push({ at: now + ms, run, id });
        return id;
      },
      clear: (id: unknown) => {
        const i = queue.findIndex((q) => q.id === id);
        if (i >= 0) queue.splice(i, 1);
      },
    };
    const tick = (ms: number) => {
      now += ms;
      for (const q of queue.filter((x) => x.at <= now)) {
        timers.clear(q.id);
        q.run();
      }
    };
    const written: string[] = [];
    const w = debounced<string>((v) => written.push(v), ENTRY_WRITE_MS, timers);
    expect(ENTRY_WRITE_MS).toBe(300);
    // Typing "load": four changes 100 ms apart, one write 300 ms after the last.
    for (const v of ['l', 'lo', 'loa', 'load']) {
      w.push(v);
      tick(100);
    }
    expect(written).toEqual([]);
    tick(200);
    expect(written).toEqual(['load']);
    // flush writes at once (leaving, a reload); nothing waits after it.
    w.push('gcash');
    w.flush();
    expect(written).toEqual(['load', 'gcash']);
    tick(500);
    expect(written).toEqual(['load', 'gcash']);
    // cancel drops a waiting write (the page went away).
    w.push('dropped');
    w.cancel();
    tick(500);
    expect(written).toEqual(['load', 'gcash']);
    // A browser that refuses (too many history writes) never breaks the page.
    const refusing = debounced<string>(() => {
      throw new Error('SecurityError: too many calls to the History API');
    }, ENTRY_WRITE_MS, timers);
    refusing.push('x');
    expect(() => refusing.flush()).not.toThrow();
    refusing.push('y');
    expect(() => tick(300)).not.toThrow();
  });
});

describe('the filters carried over', () => {
  const chosen: HistoryFilters = { walletId: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', kind: 'cost', period: { mode: 'range', from: '2026-12-01', to: '2026-12-20' }, query: 'load' };

  it('"View all" puts the filters in the address and the All page starts from them', () => {
    const href = allTransactionsHref(chosen);
    const back = filtersFromParams(parseRoute(href).params, TODAY);
    expect(back.walletId).toBe('1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d');
    expect(back.kind).toBe('cost');
    expect(back.query).toBe('load');
    expect(back.period).toMatchObject({ mode: 'range', from: '2026-12-01', to: '2026-12-20' });
  });

  it('a month, a year or a day go over too; an old link with only ?wallet= keeps this month', () => {
    for (const period of [
      { mode: 'month' as const, month: '2026-11' },
      { mode: 'year' as const, year: '2025' },
      { mode: 'day' as const, day: '2026-12-24' },
      { mode: 'all' as const },
    ]) {
      const f = filtersFromParams(filtersToParams({ ...defaultFilters(TODAY), period }), TODAY);
      expect(f.period, period.mode).toMatchObject(period);
    }
    const fromWallets = filtersFromParams(new URLSearchParams('wallet=4d5e6f70-8192-4dae-bfc0-3b4c5d6e7f80'), TODAY);
    expect(fromWallets).toMatchObject({ walletId: '4d5e6f70-8192-4dae-bfc0-3b4c5d6e7f80', kind: '', query: '', period: { mode: 'month', month: '2026-12' } });
  });

  it('nonsense in the address falls back to the defaults', () => {
    const f = filtersFromParams(new URLSearchParams('mode=week&type=gift'), TODAY);
    expect(f.period.mode).toBe('month');
    expect(f.kind).toBe('');
  });

  it('both pages read the filters from the address (useHistory), not from a fixed start', () => {
    const t = code('screens/Transactions.tsx');
    expect(t).toContain('const [start] = useState(() => startFilters({ state: window.history.state, params, store: filterStore, userId: user.id, today }));');
    expect(t.match(/const h = useHistory\(params\);/g)?.length).toBe(2);
  });
});

describe('the tab: the latest 20 and "View all transactions (N)"', () => {
  const t = code('screens/Transactions.tsx');

  it('lists the latest 20 matches in day groups and links to All only when more match', () => {
    expect(t).toContain('const latest = h.found.slice(0, HISTORY_LATEST);');
    expect(t).toContain('<DayList h={h} shown={latest} onEdit={setEditing} />');
    expect(t).toMatch(/\{showsViewAll\(h\.found\.length\) \? \(\s*<a className="view-all" href=\{allTransactionsHref\(h\.filters\)\} onClick=\{\(e\) => leaving\(e, transactionsHref\(h\.filters\), h\.flushEntry\)\}>\s*\{`View all transactions \(\$\{h\.found\.length\}\)`\}/);
  });

  it('the totals and the charts still cover every match', () => {
    expect(t).toContain('const totals = useMemo(() => historyTotals(found, walletId || undefined), [found, walletId]);');
    expect(t).toContain('<HistoryTotals h={h} />');
  });
});

describe('the All page: every match, 50 to a page', () => {
  let n = 0;
  const rows: DayEntry[] = Array.from({ length: 123 }, (_, i) => ({
    id: `t${++n}`,
    occurred_on: `2026-12-${String(26 - Math.floor(i / 7)).padStart(2, '0')}`,
    kind: 'expense',
    wallet_id: 'cash',
    amount_minor: 100,
    cost_minor: 0,
  }));

  it('the pages together hold every match once, and a day a page splits is marked "continued" on the next', () => {
    expect(PAGE_SIZE).toBe(50);
    const pages = [1, 2, 3].map((p) => pageOf(rows, p));
    expect(pages[0]!.pages).toBe(3);
    expect(pages.flatMap((p) => p.rows)).toEqual(rows);
    const groups = pages.map((p) => dayGroups(rows, p.rows, TODAY));
    // Row 50 starts page 2 in the middle of a day of 7 (rows 49 to 55).
    expect(groups[1]![0]!.continued).toBe(true);
    expect(groups[1]![0]!.count).toBe(7);
    expect(groups[0]![0]!.continued).toBe(false);
  });

  it('the page uses that paging and the same day groups; every new choice starts at page 1', () => {
    const t = code('screens/Transactions.tsx');
    expect(t).toContain('if (paging.choice !== choice) setPaging({ choice, page: 1 });');
    // A wallet the list does not have is dropped once the wallets load, so the dropdown and the list agree.
    expect(t).toContain("if (lists.data && walletId && !wallets.some((w) => w.id === walletId)) setWalletId('');");
    // With a wallet picked, the list waits for the wallet list (no API error for an unknown one), and spaces around the search do not reset the page.
    expect(t).toContain('const walletReady = !walletId || wallets.some((w) => w.id === walletId);');
    expect(t).toContain('!walletReady\n        ? new Promise<Transaction[]>(() => {})');
    expect(t).toContain('const choice = JSON.stringify([h.walletId, h.kind, h.from, h.to, h.query.trim()]);');
    // A wallet id that is not a UUID never reaches the API.
    expect(filtersFromParams(new URLSearchParams('wallet=abc'), TODAY).walletId).toBe('');
    expect(filtersFromParams(new URLSearchParams('wallet=6e1d8b2f-2c3d-4e4f-9a51-6b7c8d9e0f1a'), TODAY).walletId).toBe('6e1d8b2f-2c3d-4e4f-9a51-6b7c8d9e0f1a');
    expect(t).toContain('const paged = pageOf(h.found, paging.choice === choice ? paging.page : 1);');
    expect(t).toContain('<DayList h={h} shown={paged.rows} onEdit={setEditing} />');
  });

  it('after Prev or Next the list top comes into view, with focus on its first day header (garp M1)', () => {
    const t = code('screens/Transactions.tsx');
    expect(t).toMatch(/const goTo = \(page: number\) => \{\s*moved\.current = true;\s*setPaging\(\{ choice, page \}\);/);
    expect(t).toContain("const first = listTop.current?.querySelector<HTMLElement>('.day-head');");
    expect(t).toContain("listTop.current?.scrollIntoView({ block: 'start' });");
    expect(t).toContain('first?.focus({ preventScroll: true });');
    expect(t).toMatch(/<div ref=\{listTop\} className="list-top">\s*<DayList h=\{h\} shown=\{paged\.rows\}/);
  });
});

describe('the day headers: real buttons the user can see and use', () => {
  const t = code('screens/Transactions.tsx');

  it('a header is a button with aria-expanded that folds or opens its day', () => {
    expect(t).toMatch(/<button type="button" className="day-head" aria-expanded=\{open\} aria-controls=\{listId\} onClick=\{\(\) => dayFolds\.toggle\(foldKey, openByDefault\)\}>/);
    // Folds are kept per signed-in user (another user on this browser starts with the default).
    expect(t).toContain('const foldKey = `${h.userId} ${g.date}`;');
    expect(t).toContain('<ul id={listId} className="rows" hidden={!open}>');
    expect(t).toContain('const open = dayFolds.isOpen(foldKey, openByDefault);');
    expect(t).toContain('const recent = useMemo(() => recentDays(h.found), [h.found]);');
  });

  it('a folded day really hides its rows (ul.rows sets display: grid, which would beat the hidden attribute)', () => {
    expect(css).toMatch(/ul\.rows\[hidden\] \{\s*display: none;/);
    expect(css).toMatch(/ul\.rows \{[^}]*display: grid;/);
  });

  it('the header is at least 44px tall and nothing is laid on top of it', () => {
    const at = css.indexOf('\n.day-head {');
    const rule = css.slice(at, css.indexOf('}', at));
    expect(rule).toMatch(/min-height: 44px;/);
    expect(rule).toMatch(/width: 100%;/);
    // The history block adds no layers (no z-index or positioning that could cover the header).
    const block = css.slice(css.indexOf('/* ---- history by day (2026-12-26) ---- */'));
    expect(block.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/z-index|position:\s*(absolute|fixed)/);
  });

  it('"Today" and "Yesterday" move on when the page stays open overnight', () => {
    expect(t).toContain('const today = useToday();');
    expect(t).toMatch(/window\.addEventListener\('focus', refresh\);\s*document\.addEventListener\('visibilitychange', refresh\);/);
  });
});
