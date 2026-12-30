// Transactions. Stage 5: an optional cost (fee) per entry, spending limits,
// and the Charts and History sections fold away (remembered on this browser).
// History by day (2026-12-26): the entries are grouped by day, each day with
// a header (Today, Yesterday, "Wed, Dec 24", its number of entries and its
// net) that folds; the 3 most recent days start open. The tab's History shows
// the latest 20 matches and "View all transactions (N)", which opens the All
// transactions page (#/transactions/all) with the same filters, in pages of
// 50. The filters, the search, the totals and the charts cover every match.
// Layout (2026-12-28): the totals sit in their own box under the filters (on
// both pages), and the spending limits come first inside Charts.
// Title and items (2026-12-28): an expense or income may have a title and
// item rows; with items, Amount shows their total and cannot be typed. A row
// shows the title (else the category) on top.
// The finishing round (2026-12-29): the filter row ends with "Clear filters"
// while the filters differ from the start (the focus then goes to the search
// box), and the dates over the totals and Top spending show only while they
// can be used.
import {
  ALL_WALLETS,
  FOLD_IDS,
  DayFolds,
  HISTORY_LATEST,
  ITEM_NAME_MAX,
  LIMITS_OWN_WINDOW_TEXT,
  MAX_ITEMS,
  TITLE_MAX,
  TRANSACTION_TYPE_OPTIONS,
  dayCountText,
  dayGroups,
  defaultTransactionFilters,
  entryLine,
  exactSum,
  lastMonths,
  matchesSearch,
  monthlyFlow,
  periodEndMonth,
  periodRange,
  recentDays,
  showsViewAll,
  todayLocal,
  topCategories,
  transactionFiltersChanged,
  type MonthFlow,
  type Part,
  type Period,
} from '@nami/shared';
import { BarList, ChartCard, FlowColumns, Icon } from '../charts';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type FormEvent,
  type Ref,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { Category, Transaction, Wallet } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { Fold } from '../fold';
import { day, peso } from '../lib/format';
import {
  ITEMS_TOTAL_HINT,
  addItem,
  amountShown,
  costHint,
  emptyTransactionForm,
  hasItems,
  payingChange,
  removeItem,
  removeItemErrors,
  setItem,
  transactionKindChange,
  transactionToForm,
  transactionValues,
  type FieldErrors,
  type TransactionForm,
} from '../lib/forms';
import {
  allTransactionsHref,
  debounced,
  entryWithFilters,
  plainClick,
  safeReplaceState,
  rememberLast,
  sessionFilterStore,
  startFilters,
  transactionsHref,
  type HistoryFilters,
  type TypeFilter,
} from '../lib/historyFilters';
import { createMutation, deleteMutation, updateMutation } from '../lib/mutations';
import { historyTotals, pageOf } from '../lib/paging';
import { Empty, Field, FormButtons, Loading, Money, Notice, Problems, ScrollX, Segmented, Sheet } from '../ui';
import { LimitsSection } from './Limits';

const KINDS = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
] as const;

/** The date choices (Transactions, and the Loans list on the start date). */
export const PERIODS = [
  { value: 'all', label: 'All' },
  { value: 'year', label: 'Year' },
  { value: 'month', label: 'Month' },
  { value: 'day', label: 'Day' },
  { value: 'range', label: 'Range' },
] as const;

/** The days folded or opened on this page while it is open (not saved; a reload starts again). Shared by the tab and All transactions. */
export const dayFolds = new DayFolds();

/** The last filters of this browser session (option A: the menu or tab link brings them back; they clear when the tab closes). */
const filterStore = sessionFilterStore();

/**
 * Leaving with "View all" or "Back to Transactions" (garp S1): this page's
 * address gets its filters first, so the address matches the entry when the
 * browser comes back to it. Only on a plain click that really leaves (a
 * Ctrl-click opens a new tab and stays here), and never on each change: a
 * new address on every keystroke would rebuild the page.
 */
function leaving(e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, here: string, flushEntry: () => void): void {
  if (!plainClick(e)) return;
  flushEntry(); // the newest filters into this entry first (they wait ~300 ms otherwise)
  safeReplaceState(window.history.state, here);
}

/**
 * Today's date, read again when the page comes back into view or gets focus,
 * and just after midnight, so "Today" and "Yesterday" move on when the page
 * stays open overnight (garp-history-by-day). The Loans pages use it for
 * "Overdue" (2026-12-28).
 */
export function useToday(): string {
  const [today, setToday] = useState(() => todayLocal());
  useEffect(() => {
    const refresh = () => setToday(todayLocal());
    const now = new Date();
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = window.setTimeout(refresh, nextDay.getTime() - now.getTime());
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [today]);
  return today;
}

/**
 * The filters (from the page address, so "View all" carries them over) and
 * every matching entry, read page by page from the API (stage 5: no cap),
 * with the search applied. Used by the tab and by All transactions.
 */
function useHistory(params: URLSearchParams) {
  const { api, user } = useApp();
  const today = useToday();
  // Back, Forward or a reload: the entry's filters; a link that names filters: those; the menu or tab link: this session's last (option A).
  const [start] = useState(() => startFilters({ state: window.history.state, params, store: filterStore, userId: user.id, today }));
  const [walletId, setWalletId] = useState(start.walletId);
  const [kind, setKind] = useState<TypeFilter>(start.kind);
  const [period, setPeriod] = useState<Period>(start.period);
  const [query, setQuery] = useState(start.query);
  const range = periodRange(period);
  const from = range.ok ? range.from : undefined;
  const to = range.ok ? range.to : undefined;
  const lists = useLoad(() => Promise.all([api.wallets(), api.categories()]), []);
  const [wallets, categories] = lists.data ?? [[], []];
  // With a wallet picked, the list waits until that wallet is known (an unknown one becomes all wallets below).
  const walletReady = !walletId || wallets.some((w) => w.id === walletId);
  const txs = useLoad(
    () =>
      !walletReady
        ? new Promise<Transaction[]>(() => {})
        : range.ok
        ? api.allTransactions({
            wallet_id: walletId || undefined,
            kind: kind === 'cost' || kind === '' ? undefined : kind,
            has_cost: kind === 'cost' ? '1' : undefined,
            from,
            to,
          })
        : Promise.resolve([]),
    [walletId, walletReady, kind, range.ok, from, to],
  );
  const walletName = useMemo(() => new Map(wallets.map((w) => [w.id, w.name])), [wallets]);
  const categoryName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const found = useMemo(
    () =>
      (txs.data ?? []).filter((t) =>
        matchesSearch(t, query, {
          wallet: walletName.get(t.wallet_id),
          toWallet: t.to_wallet_id ? walletName.get(t.to_wallet_id) : undefined,
          category: t.category_id ? categoryName.get(t.category_id) : undefined,
        }),
      ),
    [txs.data, query, walletName, categoryName],
  );
  const totals = useMemo(() => historyTotals(found, walletId || undefined), [found, walletId]);
  const filters: HistoryFilters = { walletId, kind, period, query };
  // "Clear filters" (2026-12-29): shown while the filters differ from the start; clearing goes back to it, and this
  // history entry and the session's last filters follow, as for any filter change (the effect below).
  const changed = transactionFiltersChanged(filters, today);
  const clearFilters = () => {
    const start = defaultTransactionFilters(today);
    setWalletId(start.walletId);
    setKind(start.kind);
    setPeriod(start.period);
    setQuery(start.query);
  };
  const periodKey = JSON.stringify(period);
  // The filters into this history entry, ~300 ms after the last change (garp M3: browsers limit history writes).
  // The same address, only the entry's state: no new address, so the page is not rebuilt.
  const entryWriter = useMemo(
    () => debounced<HistoryFilters>((f) => safeReplaceState(entryWithFilters(window.history.state, user.id, f), window.location.href)),
    [user.id],
  );
  useEffect(() => {
    entryWriter.push({ walletId, kind, period, query });
    // And this session's last filters at once, for the next time Transactions opens from the menu (option A).
    rememberLast(filterStore, user.id, { walletId, kind, period, query });
    // periodKey stands for period (a new object on every change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryWriter, user.id, walletId, kind, periodKey, query]);
  useEffect(() => {
    // Before a reload the entry is still this page's: write now. When the page goes away the browser may already
    // be on another entry, so a waiting write is dropped there, never written into the wrong entry.
    const beforeReload = () => entryWriter.flush();
    window.addEventListener('beforeunload', beforeReload);
    return () => {
      window.removeEventListener('beforeunload', beforeReload);
      entryWriter.cancel();
    };
  }, [entryWriter]);
  // A wallet id the wallet list does not have (a deleted wallet, an old address): all wallets, as the dropdown shows.
  useEffect(() => {
    if (lists.data && walletId && !wallets.some((w) => w.id === walletId)) setWalletId('');
    // Checked when the wallets load, not on every pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists.data]);
  /** The signed-in user's id (day folds and saved filters are kept per user). */
  const userId = user.id;
  return {
    today,
    userId,
    flushEntry: entryWriter.flush,
    filters,
    walletId,
    setWalletId,
    kind,
    setKind,
    period,
    setPeriod,
    query,
    setQuery,
    range,
    from,
    to,
    lists,
    txs,
    wallets,
    categories,
    walletName,
    categoryName,
    found,
    totals,
    changed,
    clearFilters,
  };
}

type History = ReturnType<typeof useHistory>;

/** A list's search box (Transactions, and the Loans list since 2026-12-28). `inputRef`: "Clear filters" moves the focus here. */
export function SearchBox({
  label,
  placeholder,
  value,
  onChange,
  inputRef,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (text: string) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="search">
      <Icon name="search" size={18} />
      <input ref={inputRef} type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/**
 * "Clear filters" at the end of a filter row (2026-12-29; Transactions, All
 * transactions and the Loans list): only while the filters differ from the
 * start. It puts them back, then the focus goes to the search box, as the
 * button goes away.
 */
export function ClearFilters({ shown, onClear, search }: { shown: boolean; onClear: () => void; search: RefObject<HTMLInputElement | null> }) {
  if (!shown) return null;
  return (
    <button
      type="button"
      className="ghost clear-filters"
      onClick={() => {
        onClear();
        search.current?.focus();
      }}
    >
      Clear filters
    </button>
  );
}

/** The year, month, day or from and to of the chosen dates (Transactions, and the Loans list since 2026-12-28). */
export function PeriodInputs({ period, setPeriod }: { period: Period; setPeriod: Dispatch<SetStateAction<Period>> }) {
  return (
    <>
      {period.mode === 'year' ? (
        <input
          aria-label="Year"
          type="number"
          min={1900}
          max={2999}
          value={period.year ?? ''}
          onChange={(e) => setPeriod((p) => ({ ...p, year: e.target.value }))}
        />
      ) : null}
      {period.mode === 'month' ? (
        <input aria-label="Month" type="month" value={period.month ?? ''} onChange={(e) => setPeriod((p) => ({ ...p, month: e.target.value }))} />
      ) : null}
      {period.mode === 'day' ? (
        <input aria-label="Day" type="date" value={period.day ?? ''} onChange={(e) => setPeriod((p) => ({ ...p, day: e.target.value }))} />
      ) : null}
      {period.mode === 'range' ? (
        <>
          <input aria-label="From" type="date" value={period.from ?? ''} onChange={(e) => setPeriod((p) => ({ ...p, from: e.target.value }))} />
          <input aria-label="To" type="date" value={period.to ?? ''} onChange={(e) => setPeriod((p) => ({ ...p, to: e.target.value }))} />
        </>
      ) : null}
    </>
  );
}

/** The search, the dates, the wallet and the type, then "Clear filters" (the same on the tab and on All transactions). */
function HistoryFiltersBar({ h }: { h: History }) {
  const { period, setPeriod } = h;
  const search = useRef<HTMLInputElement>(null);
  return (
    <>
      <SearchBox
        label="Search transactions"
        placeholder="Search title, item, note, amount, cost, date, category or wallet"
        value={h.query}
        onChange={h.setQuery}
        inputRef={search}
      />
      <div className="period">
        <Segmented label="Dates" value={period.mode} options={PERIODS} onChange={(mode) => setPeriod((p) => ({ ...p, mode }))} />
        <div className="period-fields">
          <PeriodInputs period={period} setPeriod={setPeriod} />
          <select aria-label="Wallet" value={h.walletId} onChange={(e) => h.setWalletId(e.target.value)}>
            <option value="">{ALL_WALLETS}</option>
            {h.wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          {/* The same choices and words as the phone's Type (TRANSACTION_TYPE_OPTIONS, 2026-12-29). */}
          <select aria-label="Type" value={h.kind} onChange={(e) => h.setKind(e.target.value as TypeFilter)}>
            {TRANSACTION_TYPE_OPTIONS.map((k) => (
              <option key={k.value || 'all'} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
          <ClearFilters shown={h.changed} onClear={h.clearFilters} search={search} />
        </div>
      </div>
      {h.range.ok ? null : <Notice kind="warn">{h.range.error}</Notice>}
    </>
  );
}

/**
 * The dates, the number found and the In / Out / Costs totals of every match,
 * in their own box under the filters, on one line (it wraps on a narrow
 * screen, the dates first). The tab and All transactions both show it. The
 * dates (the range in words, or "All time") show only while the chosen dates
 * can be used, as on the phone (totalsDates): never "All time" beside the
 * zeros of a range that is still missing a date or is wrong (2026-12-29).
 */
export function HistoryTotals({ h }: { h: Pick<History, 'range' | 'from' | 'to' | 'query' | 'found' | 'totals'> }) {
  return (
    <div className="totals-box">
      {h.range.ok ? <span className="muted">{describeRange(h.from, h.to)}</span> : null}
      {h.query.trim() ? <span className="muted total">{`${h.found.length} found`}</span> : null}
      <span className="total">
        In <Money minor={h.totals.income} className="pos" />
      </span>
      <span className="total">
        Out <Money minor={h.totals.expense} className="neg" />
      </span>
      <span className="total">
        Costs <Money minor={h.totals.cost} className="neg" />
      </span>
    </div>
  );
}

/**
 * The shown entries in day groups. Each day's header is a button that folds
 * or opens the day (aria-expanded); its number of entries and its net cover
 * the whole day among every match, also when only part of it is shown here.
 */
function DayList({ h, shown, onEdit }: { h: History; shown: readonly Transaction[]; onEdit: (t: Transaction) => void }) {
  useSyncExternalStore(dayFolds.subscribe, dayFolds.version);
  const recent = useMemo(() => recentDays(h.found), [h.found]);
  const groups = dayGroups(h.found, shown, h.today, h.walletId || undefined);
  return (
    <>
      {groups.map((g) => {
        const openByDefault = recent.has(g.date);
        // Per user: another user signing in on this browser starts with the default (code review).
        const foldKey = `${h.userId} ${g.date}`;
        const open = dayFolds.isOpen(foldKey, openByDefault);
        const listId = `day-${g.date}`;
        return (
          <div key={g.date} className="group day-group">
            <h3 className="day">
              <button type="button" className="day-head" aria-expanded={open} aria-controls={listId} onClick={() => dayFolds.toggle(foldKey, openByDefault)}>
                <span className="chev" aria-hidden="true">
                  ›
                </span>
                <span className="day-label">
                  {g.label}
                  {g.continued ? ' (continued)' : ''}
                </span>
                <span className="day-count">{dayCountText(g.rows.length, g.count)}</span>
                <span className="grow" />
                {/* A flow figure, not a balance (also with a wallet picked): income minus spending and costs; transfers only their cost. */}
                <span className="day-net" title="The day's net: income minus spending and costs (a transfer counts only its cost)">
                  <Money minor={g.net} sign />
                </span>
              </button>
            </h3>
            {/* Narrow screens: only the rows scroll sideways; the header above stays in place. Folded, the box goes too. */}
            <ScrollX label={`${g.label} entries`} room hidden={!open}>
              <ul id={listId} className="rows" hidden={!open}>
                {g.rows.map((t) => (
                  <li key={t.id}>
                    <TxRow h={h} t={t} onEdit={onEdit} />
                  </li>
                ))}
              </ul>
            </ScrollX>
          </div>
        );
      })}
    </>
  );
}

/**
 * A row's two lines (2026-12-28, as on the phone): an expense or an income
 * shows its title, else its category, else "Expense" or "Income", over
 * wallet · category · "N items" · cost · note (entryLine in the shared code).
 * A transfer keeps its lines.
 */
function txRowText(h: Pick<History, 'walletName' | 'categoryName'>, t: Transaction): { top: string; small: string } {
  if (t.kind === 'transfer') {
    return {
      top: `${h.walletName.get(t.wallet_id) ?? 'Wallet'} → ${h.walletName.get(t.to_wallet_id ?? '') ?? 'Wallet'}`,
      small: `Transfer${t.cost_minor > 0 ? ` · cost ${peso(t.cost_minor)}` : ''}${t.note ? ` · ${t.note}` : ''}`,
    };
  }
  const line = entryLine(t, { wallet: h.walletName.get(t.wallet_id), category: t.category_id ? h.categoryName.get(t.category_id) : undefined });
  return { top: line.title, small: line.details.join(' · ') };
}

function TxRow({ h, t, onEdit }: { h: History; t: Transaction; onEdit: (t: Transaction) => void }) {
  const { top, small } = txRowText(h, t);
  return (
    <button className="row" onClick={() => onEdit(t)}>
      <span className="row-main">
        {top}
        <small className="muted">{small}</small>
      </span>
      {t.kind === 'transfer' ? <span className="money">{peso(t.amount_minor)}</span> : <Money minor={t.kind === 'income' ? t.amount_minor : -t.amount_minor} sign />}
    </button>
  );
}

function HistoryEmpty({ h }: { h: History }) {
  return (
    <>
      <Loading error={h.txs.error ?? h.lists.error} loading={(h.txs.loading && !h.txs.data) || (h.lists.loading && !h.lists.data)} />
      {h.txs.data && h.found.length === 0 ? <Empty>{h.query.trim() ? 'Nothing matches this search.' : 'No transactions for this choice.'}</Empty> : null}
    </>
  );
}

export function TransactionsScreen({ params }: { params: URLSearchParams }) {
  const { api } = useApp();
  const h = useHistory(params);
  const { period, today, range, from, to, categoryName } = h;
  // Charts: the six months up to the period's end, and the period's top spending (all wallets).
  const months = lastMonths(periodEndMonth(period, today), 6);
  const lastOfMonths = periodRange({ mode: 'month', month: months[months.length - 1] });
  const flow = useLoad(
    () =>
      Promise.all([
        api.summary({ from: `${months[0]}-01`, to: lastOfMonths.ok ? lastOfMonths.to : undefined }),
        range.ok ? api.summary({ from, to }) : Promise.resolve([]),
      ]),
    [months[0], range.ok, from, to],
  );
  const [editing, setEditing] = useState<Transaction | 'new' | null>(null);

  let charts: { perMonth: MonthFlow[]; top: Part[]; topTotal: number } | null = null;
  let chartsTooLarge = false;
  if (flow.data) {
    try {
      const top = topCategories(flow.data[1], 'expense', (id) => categoryName.get(id));
      charts = { perMonth: monthlyFlow(flow.data[0], months), top, topTotal: exactSum(top.map((p) => p.minor)) };
    } catch {
      chartsTooLarge = true;
    }
  }

  // History by day: the latest matches only; every match is on All transactions.
  const latest = h.found.slice(0, HISTORY_LATEST);

  return (
    <section>
      <div className="screen-head">
        <h1>Transactions</h1>
        <button className="primary" onClick={() => setEditing('new')} disabled={h.wallets.length === 0}>
          Add
        </button>
      </div>
      {h.lists.data && h.wallets.length === 0 ? <Notice kind="info">Add a wallet first (Wallets tab).</Notice> : null}
      <HistoryFiltersBar h={h} />
      <HistoryTotals h={h} />
      <Fold id={FOLD_IDS.transactionsCharts} className="section-fold" title={<h2>Charts</h2>}>
        {/* First, full width, whatever the chart data does: the limits load their own figures. */}
        <LimitsSection editable note={LIMITS_OWN_WINDOW_TEXT} />
        {chartsTooLarge ? <Notice kind="error">A total is too large to show exactly.</Notice> : null}
        <Loading error={flow.error} loading={flow.loading && !flow.data} />
        {charts ? (
          <div className="dash two">
            <ChartCard title="Income, expenses and costs" note="Six months up to the period's end, all wallets. Transfers are not counted; their costs are.">
              <FlowColumns months={charts.perMonth} />
            </ChartCard>
            <ChartCard title="Top spending" note={topSpendingNote(range)}>
              <BarList parts={charts.top} total={charts.topTotal} empty="No spending in this period." />
            </ChartCard>
          </div>
        ) : null}
      </Fold>
      <Fold
        id={FOLD_IDS.transactionsHistory}
        className="section-fold"
        title={<h2>History</h2>}
        extra={h.txs.data ? `${h.found.length} ${h.found.length === 1 ? 'entry' : 'entries'}` : undefined}
      >
        <HistoryEmpty h={h} />
        <DayList h={h} shown={latest} onEdit={setEditing} />
        {showsViewAll(h.found.length) ? (
          <a className="view-all" href={allTransactionsHref(h.filters)} onClick={(e) => leaving(e, transactionsHref(h.filters), h.flushEntry)}>
            {`View all transactions (${h.found.length})`}
          </a>
        ) : null}
      </Fold>
      {editing ? (
        <TransactionSheet
          tx={editing === 'new' ? null : editing}
          wallets={h.wallets}
          categories={h.categories}
          defaultWallet={h.walletId}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

/**
 * All transactions (2026-12-26): every match of the filters, in day groups,
 * 50 to a page (Prev / Next). It starts from the filters "View all" carried
 * over; "Back to Transactions" (or the browser's Back) returns to the tab.
 * A day that a page splits shows its whole-day number and net on both
 * pages; the later page marks it "(continued)".
 */
export function AllTransactionsScreen({ params }: { params: URLSearchParams }) {
  const h = useHistory(params);
  const [editing, setEditing] = useState<Transaction | null>(null);
  // The page goes back to 1 whenever the choice or the search changes.
  const choice = JSON.stringify([h.walletId, h.kind, h.from, h.to, h.query.trim()]);
  const [paging, setPaging] = useState({ choice, page: 1 });
  // Every new choice starts again at page 1, also when it changes back to an earlier one (code review).
  if (paging.choice !== choice) setPaging({ choice, page: 1 });
  const paged = pageOf(h.found, paging.choice === choice ? paging.page : 1);
  // After Prev or Next (garp M1): the list's top comes into view, with focus on its first day header.
  const listTop = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const goTo = (page: number) => {
    moved.current = true;
    setPaging({ choice, page });
  };
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const first = listTop.current?.querySelector<HTMLElement>('.day-head');
    listTop.current?.scrollIntoView({ block: 'start' });
    first?.focus({ preventScroll: true });
  }, [paged.page]);

  return (
    <section>
      <a className="back-link" href={transactionsHref(h.filters)} onClick={(e) => leaving(e, allTransactionsHref(h.filters), h.flushEntry)}>
        ← Back to Transactions
      </a>
      <div className="screen-head">
        <h1>All transactions</h1>
        {h.txs.data ? <span className="muted small">{`${h.found.length} ${h.found.length === 1 ? 'entry' : 'entries'}`}</span> : null}
      </div>
      <HistoryFiltersBar h={h} />
      <HistoryTotals h={h} />
      <HistoryEmpty h={h} />
      <div ref={listTop} className="list-top">
        <DayList h={h} shown={paged.rows} onEdit={setEditing} />
      </div>
      {paged.pages > 1 ? (
        <nav className="pager" aria-label="Pages of transactions">
          <button type="button" className="ghost small" onClick={() => goTo(paged.page - 1)} disabled={paged.page <= 1}>
            Prev
          </button>
          <span className="small" aria-live="polite">
            {`Page ${paged.page} of ${paged.pages}`}
            <span className="muted">{` · ${paged.first} to ${paged.last} of ${paged.total}`}</span>
          </span>
          <button type="button" className="ghost small" onClick={() => goTo(paged.page + 1)} disabled={paged.page >= paged.pages}>
            Next
          </button>
        </nav>
      ) : null}
      {editing ? (
        <TransactionSheet tx={editing} wallets={h.wallets} categories={h.categories} defaultWallet={h.walletId} onClose={() => setEditing(null)} />
      ) : null}
    </section>
  );
}

/**
 * The Top spending note: the dates in words, or "All time", then the rest.
 * Like the totals box (P1), the dates show only while they can be used
 * (2026-12-29): never "All time" over the empty chart of an unfinished range.
 */
export function topSpendingNote(range: ReturnType<typeof periodRange>): string {
  const rest = 'Expense categories and costs (fees).';
  return range.ok ? `${describeRange(range.from, range.to)}, all wallets. ${rest}` : `All wallets. ${rest}`;
}

/** "Dec 1, 2026 to Dec 31, 2026", "From Dec 1, 2026", "Dec 22, 2026" */
function describeRange(from: string | undefined, to: string | undefined): string {
  if (from && to) return from === to ? day(from) : `${day(from)} to ${day(to)}`;
  if (from) return `From ${day(from)}`;
  if (to) return `Up to ${day(to)}`;
  return 'All time';
}

function TransactionSheet({
  tx,
  wallets,
  categories,
  defaultWallet,
  onClose,
}: {
  tx: Transaction | null;
  wallets: Wallet[];
  categories: Category[];
  defaultWallet: string;
  onClose: () => void;
}) {
  const { user } = useApp();
  const { busy, error, run } = useSaver();
  const [form, setForm] = useState<TransactionForm>(() =>
    tx ? transactionToForm(tx) : emptyTransactionForm(todayLocal(), defaultWallet || wallets.find((w) => !w.archived_at)?.id || ''),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<TransactionForm>) => setForm((f) => ({ ...f, ...patch }));
  const transfer = form.kind === 'transfer';
  const withItems = hasItems(form);
  const items = form.items ?? [];
  // Its messages go with the row, so none stays under the row that moves up.
  const removeRow = (i: number) => {
    setForm((f) => removeItem(f, i));
    setErrors((e) => removeItemErrors(e, i));
  };

  const usable = wallets.filter((w) => !w.archived_at || w.id === form.wallet_id || w.id === form.to_wallet_id);
  const cats = categories.filter((c) => c.kind === form.kind && (!c.archived_at || c.id === form.category_id));
  const kindOf = (id: string) => categories.find((c) => c.id === id)?.kind;

  // A warning, never a block (02-schema.md, "Warnings, not blocks"). Stage 5:
  // what the wallet pays includes the cost (an income's cost can exceed it).
  const from = wallets.find((w) => w.id === form.wallet_id);
  let warning: string | null = null;
  const typed = transactionValues(form, kindOf);
  const change = typed.ok ? payingChange(typed.values) : null;
  if (!tx && change !== null && change < 0 && from && from.kind !== 'credit') {
    const after = from.balance_minor + change;
    if (after < 0) warning = `${from.name} would go below zero (${peso(after)}).`;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = transactionValues(form, kindOf);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = tx ? updateMutation('transactions', tx, r.values) : createMutation('transactions', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function remove() {
    if (!tx || !window.confirm('Delete this transaction?')) return;
    await run([deleteMutation('transactions', tx)], onClose);
  }

  return (
    <Sheet busy={busy} title={tx ? 'Edit transaction' : 'New transaction'} onClose={onClose}>
      <form onSubmit={submit}>
        {/* A transfer has no title and no items: picking it clears them, as the category. */}
        <Segmented
          label="Type"
          value={form.kind}
          options={KINDS}
          onChange={(k) => setForm((f) => ({ ...transactionKindChange(f, k), category_id: kindOf(f.category_id) === k ? f.category_id : '' }))}
        />
        {transfer ? null : (
          <Field label="Title (optional)" error={errors.title}>
            {(id) => <input id={id} value={form.title ?? ''} placeholder="Camping Adventure" onChange={(e) => set({ title: e.target.value })} maxLength={TITLE_MAX} />}
          </Field>
        )}
        {transfer ? null : (
          <fieldset className="items">
            <legend>Items (optional)</legend>
            {items.map((item, i) => (
              // Rows are keyed by place: every input shows the form's value, so removing one cannot mix them up.
              <div className="item-row" key={i}>
                <Field label={`Item ${i + 1}`} error={errors[`items.${i}.name`]}>
                  {(id) => (
                    <input
                      id={id}
                      value={item.name}
                      placeholder="What it was for"
                      maxLength={ITEM_NAME_MAX}
                      onChange={(e) => {
                        const name = e.target.value;
                        setForm((f) => setItem(f, i, { name }));
                      }}
                    />
                  )}
                </Field>
                <Field label={`Item ${i + 1} amount (₱)`} error={errors[`items.${i}.amount`]}>
                  {(id) => (
                    <input
                      id={id}
                      inputMode="decimal"
                      placeholder="0.00"
                      value={item.amount}
                      onChange={(e) => {
                        const amount = e.target.value;
                        setForm((f) => setItem(f, i, { amount }));
                      }}
                    />
                  )}
                </Field>
                <button type="button" className="ghost small" aria-label={`Remove item ${i + 1}`} onClick={() => removeRow(i)}>
                  Remove
                </button>
              </div>
            ))}
            {errors.items ? <div className="field-error">{errors.items}</div> : null}
            <button type="button" className="ghost small" onClick={() => setForm(addItem)} disabled={items.length >= MAX_ITEMS}>
              + Add item
            </button>
          </fieldset>
        )}
        <Field label="Amount (₱)" error={errors.amount} hint={withItems ? ITEMS_TOTAL_HINT : undefined}>
          {(id) => (
            <input
              id={id}
              inputMode="decimal"
              placeholder="0.00"
              value={amountShown(form)}
              readOnly={withItems}
              onChange={(e) => set({ amount: e.target.value })}
              autoFocus={!withItems}
            />
          )}
        </Field>
        <Field label="Cost (₱, optional)" error={errors.cost} hint={costHint(form.kind)}>
          {(id) => <input id={id} inputMode="decimal" placeholder="0.00" value={form.cost ?? ''} onChange={(e) => set({ cost: e.target.value })} />}
        </Field>
        <Field label={form.kind === 'transfer' ? 'From wallet' : 'Wallet'} error={errors.wallet_id}>
          {(id) => (
            <select id={id} value={form.wallet_id} onChange={(e) => set({ wallet_id: e.target.value })}>
              <option value="">Pick a wallet</option>
              {usable.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({peso(w.balance_minor)})
                </option>
              ))}
            </select>
          )}
        </Field>
        {form.kind === 'transfer' ? (
          <Field label="To wallet" error={errors.to_wallet_id}>
            {(id) => (
              <select id={id} value={form.to_wallet_id} onChange={(e) => set({ to_wallet_id: e.target.value })}>
                <option value="">Pick a wallet</option>
                {usable
                  .filter((w) => w.id !== form.wallet_id)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        ) : (
          <Field label="Category (optional)" error={errors.category_id}>
            {(id) => (
              <select id={id} value={form.category_id} onChange={(e) => set({ category_id: e.target.value })}>
                <option value="">No category</option>
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label="Date" error={errors.occurred_on}>
          {(id) => <input id={id} type="date" value={form.occurred_on} onChange={(e) => set({ occurred_on: e.target.value })} />}
        </Field>
        <Field label="Note (optional)">
          {(id) => <input id={id} value={form.note} onChange={(e) => set({ note: e.target.value })} maxLength={1000} />}
        </Field>
        {warning ? <Notice kind="warn">{warning}</Notice> : null}
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {tx ? (
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}
