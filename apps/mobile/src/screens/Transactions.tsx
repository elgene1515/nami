// Activity: expenses, income and transfers, newest first; add, edit, delete.
// Stage 4: dates by year, month, day or range, search, and charts.
// Stage 5: an optional cost (fee) per entry, spending limits, and the Charts
// and History sections fold away (remembered on this phone).
// History by day (2026-12-26): the entries are grouped by day, each day with
// a header (Today, Yesterday, "Thu, Dec 24", its number of entries and its
// net) that folds on a tap; the 3 most recent days start open. Activity shows
// the latest 20 matches and "View all transactions (N)", which opens All
// transactions with the same dates and search; that screen loads more as you
// scroll (no cap). Totals, search and charts always cover every match.
// Layout (2026-12-28): the totals, with the dates they cover, sit in their own
// card under the filters (on both screens), and the spending limits come
// first inside Charts.
// Title and items (2026-12-28): an expense or income may have a title and
// item rows; with items, Amount shows their total and cannot be typed. The
// list shows the title (else the category) on top, the note below.
// Filters (2026-12-29): the web's Wallet and Type (a wallet matches the one an
// entry leaves or a transfer goes into; with a wallet picked the totals count
// only the costs it paid), carried to All transactions and remembered, and
// "Clear filters" while they differ from the start. The charts cover the
// chosen dates and every wallet, as on the web.
import {
  ALL_WALLETS,
  DayFolds,
  FOLD_IDS,
  HISTORY_LATEST,
  ITEM_NAME_MAX,
  LIMITS_OWN_WINDOW_TEXT,
  MAX_ITEMS,
  TITLE_MAX,
  TRANSACTION_TYPE_OPTIONS,
  costCounts,
  dayCountText,
  dayGroups,
  defaultTransactionFilters,
  entryLine,
  exactSum,
  flowRows,
  loadMore,
  lastMonths,
  matchesSearch,
  matchesWalletAndType,
  monthlyFlow,
  periodEndMonth,
  periodRange,
  recentDays,
  showsViewAll,
  todayLocal,
  topCategories,
  transactionFiltersChanged,
  type DayEntry,
  type Period,
  type PeriodMode,
  type TransactionItem,
  type TransactionTypeFilter,
} from '@nami/shared';
import { sql } from 'drizzle-orm';
import {
  ITEMS_TOTAL_HINT,
  addItem,
  amountShown,
  costHint,
  emptyTransactionForm,
  hasItems,
  removeItem,
  removeItemErrors,
  setItem,
  transactionKindChange,
  transactionToForm,
  transactionValues,
  type TransactionForm,
  type TransactionKind,
} from '@nami/shared/forms';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { listRows } from '../db/rows';
import { BarList, ChartCard, FlowColumns, Icon } from '../ui/charts';
import { useTheme } from '../ui/theme';
import { useApp, useData, usePhone } from '../state/AppContext';
import { keepActivity, rememberedActivity, type ActivityChoice } from '../state/activityMemory';
import { useNav } from '../state/nav';
import type { LocalRow } from '../db/types';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { categoriesView, walletsView } from '../repo/queries';
import { peso, periodTitle, totalsDates } from '../ui/format';
import { Actions, Button, Card, Choice, Empty, Field, FoldTitle, Gap, Money, Notice, Row, Screen, Sheet, SyncBadge, T, useFold } from '../ui/kit';
import { RowPicker, useOpened, useSaver } from './common';
import { LimitsCard } from './Limits';

const KINDS: ReadonlyArray<{ value: TransactionKind; label: string }> = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

const PERIODS: ReadonlyArray<{ value: PeriodMode; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'year', label: 'Year' },
  { value: 'month', label: 'Month' },
  { value: 'day', label: 'Day' },
  { value: 'range', label: 'Range' },
];

/** Rows drawn at first on All transactions and added each time it is scrolled near its end (no cap). */
export const HISTORY_STEP = 50;

/** The days folded or opened while the app runs (not saved). Shared by Activity and All transactions. */
export const dayFolds = new DayFolds();

/** "2026-12" one month on or back; "2026" one year; "2026-12-22" one day. */
function shift(p: Period, by: number): Period {
  if (p.mode === 'year' && p.year) return { ...p, year: String(Number(p.year) + by) };
  if (p.mode === 'month' && p.month) {
    const [y, m] = p.month.split('-').map(Number) as [number, number];
    const i = y * 12 + (m - 1) + by;
    return { ...p, month: `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}` };
  }
  if (p.mode === 'day' && p.day) {
    const d = new Date(`${p.day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + by);
    return { ...p, day: d.toISOString().slice(0, 10) };
  }
  return p;
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));
/** A stored row's item rows (read back from JSON by db/rows), or null. */
const itemsOf = (t: LocalRow): TransactionItem[] | null => (Array.isArray(t.items) ? (t.items as TransactionItem[]) : null);
const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A stored row with the fields a day header needs (the row itself kept for drawing and editing). */
type Entry = DayEntry & { row: LocalRow };
const toEntry = (t: LocalRow): Entry => ({
  id: t.id,
  occurred_on: String(t.occurred_on),
  kind: String(t.kind),
  wallet_id: String(t.wallet_id),
  amount_minor: num(t.amount_minor),
  cost_minor: num(t.cost_minor),
  row: t,
});

/**
 * Today's date, read again when the app comes back to the front and just
 * after midnight, so "Today" and "Yesterday" move on when a screen stays open
 * overnight (garp-history-by-day). The Loans screens use it for "Overdue"
 * (2026-12-28).
 */
export function useToday(): string {
  const [today, setToday] = useState(() => todayLocal());
  useEffect(() => {
    const refresh = () => setToday(todayLocal());
    const now = new Date();
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(refresh, nextDay.getTime() - now.getTime());
    const sub = AppState.addEventListener('change', (state) => state === 'active' && refresh());
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [today]);
  return today;
}

/**
 * The filters (dates, search, and since 2026-12-29 the web's wallet and type),
 * every matching entry of this phone, and their totals (Activity and All
 * transactions).
 */
function useActivity(start: ActivityChoice) {
  const today = useToday();
  const [period, setPeriod] = useState<Period>(start.period);
  const [query, setQuery] = useState(start.query);
  const [walletId, setWalletId] = useState(start.walletId);
  const [kind, setKind] = useState<TransactionTypeFilter>(start.kind);
  const range = periodRange(period);
  const from = range.ok ? range.from : undefined;
  const to = range.ok ? range.to : undefined;
  // The wallet filter's choices: every wallet, archived ones too, as the web's list. Read once: the names come from it.
  const wallets = useData((db) => walletsView(db, true));
  const categories = useData((db) => categoriesView(db, undefined, true));
  const names = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of wallets) m.set(w.id, String(w.name));
    for (const cat of categories) m.set(cat.id, String(cat.name));
    return m;
  }, [wallets, categories]);
  // A wallet this phone no longer has (deleted meanwhile): all wallets, as the web does with an unknown one.
  useEffect(() => {
    if (walletId && !wallets.some((w) => w.id === walletId)) setWalletId('');
  }, [walletId, wallets]);
  const inRange = useData(
    (db) =>
      range.ok
        ? listRows(
            db,
            'transactions',
            sql`deleted_at IS NULL${from ? sql` AND occurred_on >= ${from}` : sql``}${to ? sql` AND occurred_on <= ${to}` : sql``}`,
            sql`occurred_on DESC, created_at DESC, id DESC`,
          )
        : [],
    [range.ok, from, to],
  );
  const found = useMemo(
    () =>
      inRange
        .filter(
          (t) =>
            // The wallet (the one an entry leaves, or a transfer goes into) and the type, as the server's list.
            matchesWalletAndType(
              { kind: String(t.kind), wallet_id: String(t.wallet_id), to_wallet_id: textOrNull(t.to_wallet_id), cost_minor: num(t.cost_minor) },
              walletId,
              kind,
            ) &&
            matchesSearch(
              {
                kind: String(t.kind),
                amount_minor: num(t.amount_minor),
                cost_minor: num(t.cost_minor),
                occurred_on: String(t.occurred_on),
                note: t.note === null ? null : String(t.note),
                title: textOrNull(t.title),
                items: itemsOf(t),
              },
              query,
              {
                wallet: names.get(String(t.wallet_id)),
                toWallet: t.to_wallet_id ? names.get(String(t.to_wallet_id)) : undefined,
                category: t.category_id ? names.get(String(t.category_id)) : undefined,
              },
            ),
        )
        .map(toEntry),
    [inRange, query, names, walletId, kind],
  );
  let income = 0;
  let expense = 0;
  let costs = 0;
  let tooLarge = false;
  try {
    income = exactSum(found.filter((t) => t.kind === 'income').map((t) => t.amount_minor));
    expense = exactSum(found.filter((t) => t.kind === 'expense').map((t) => t.amount_minor));
    // With a wallet picked, only the costs that wallet paid (the web's History totals, progress 2026-12-23).
    costs = exactSum(found.filter((t) => costCounts(t, walletId)).map((t) => t.cost_minor));
  } catch {
    tooLarge = true;
  }
  const filters: ActivityChoice = { walletId, kind, period, query };
  // "Clear filters" (2026-12-29): shown while the filters differ from the start; clearing goes back to it.
  const changed = transactionFiltersChanged(filters, today);
  const clearFilters = () => {
    const first = defaultTransactionFilters(today);
    setWalletId(first.walletId);
    setKind(first.kind);
    setPeriod(first.period);
    setQuery(first.query);
  };
  return {
    today,
    period,
    setPeriod,
    query,
    setQuery,
    walletId,
    setWalletId,
    kind,
    setKind,
    wallets,
    filters,
    changed,
    clearFilters,
    range,
    from,
    to,
    names,
    inRange,
    found,
    income,
    expense,
    costs,
    tooLarge,
  };
}

type Activity = ReturnType<typeof useActivity>;

/**
 * Activity's memory follows what the user changes, on Activity and on All transactions (P14, 2026-12-29): Back from
 * All transactions (its Back button or Android's back button) draws Activity anew from that memory, so it shows the
 * filters as they were on All transactions, as the web's "Back to Transactions" link does. Back at the start ("Clear
 * filters", or put back by hand): nothing kept, so the next Activity follows today again (keepActivity).
 * Only what the user changed: the first drawing writes nothing, so an untouched Activity keeps following today.
 */
function useKeepActivity(userId: string, a: Activity) {
  const periodKey = JSON.stringify(a.period);
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    keepActivity(userId, a.filters, a.today);
    // periodKey stands for a.period (a new object on every change). a.today is read, not watched: a new day
    // alone must not pin the old month into the memory.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, periodKey, a.query, a.walletId, a.kind]);
}

/** A list's search box (Activity, and the Loans list since 2026-12-28). */
export function SearchBox({ label, placeholder, value, onChangeText }: { label: string; placeholder: string; value: string; onChangeText: (text: string) => void }) {
  const { c } = useTheme();
  return (
    <View style={[styles.search, { backgroundColor: c.panel2, borderColor: c.lineStrong }]}>
      <Icon name="search" size={18} color={c.muted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.muted}
        autoCorrect={false}
        autoCapitalize="none"
        accessibilityLabel={label}
        style={{ flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 }}
      />
    </View>
  );
}

/**
 * The dates: All, Year, Month, Day or Range, with ‹ and › to step a year,
 * month or day (Activity, and the Loans list on the start date since
 * 2026-12-28).
 */
export function PeriodPicker({ label, period, setPeriod }: { label?: string; period: Period; setPeriod: Dispatch<SetStateAction<Period>> }) {
  const stepper = period.mode === 'year' || period.mode === 'month' || period.mode === 'day';
  return (
    <>
      <Choice label={label} options={PERIODS} value={period.mode} onChange={(mode) => setPeriod((p) => ({ ...p, mode }))} />
      {stepper ? (
        <View style={styles.stepper}>
          <Button title="‹" kind="secondary" small onPress={() => setPeriod((p) => shift(p, -1))} />
          <T bold style={{ flex: 1, textAlign: 'center' }}>
            {periodTitle(period)}
          </T>
          <Button title="›" kind="secondary" small onPress={() => setPeriod((p) => shift(p, 1))} />
        </View>
      ) : null}
      {period.mode === 'range' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Field label="From (YYYY-MM-DD)" value={period.from ?? ''} onChangeText={(v) => setPeriod((p) => ({ ...p, from: v.trim() }))} keyboardType="numbers-and-punctuation" autoCapitalize="none" placeholder="2026-12-01" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="To (YYYY-MM-DD)" value={period.to ?? ''} onChangeText={(v) => setPeriod((p) => ({ ...p, to: v.trim() }))} keyboardType="numbers-and-punctuation" autoCapitalize="none" placeholder="2026-12-31" />
          </View>
        </View>
      ) : null}
    </>
  );
}

/**
 * "Clear filters" at the bottom right of a filter card (2026-12-29; Activity,
 * All transactions and the Loans list): only while the filters differ from
 * the start.
 */
export function ClearFilters({ shown, onClear }: { shown: boolean; onClear: () => void }) {
  if (!shown) return null;
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <Button title="Clear filters" kind="ghost" small onPress={onClear} />
    </View>
  );
}

/** The search, the dates, the wallet and the type, then "Clear filters" (Activity and All transactions). */
function ActivityFilters({ a }: { a: Activity }) {
  const { period, setPeriod } = a;
  return (
    <Card style={{ padding: 12 }}>
      <SearchBox label="Search transactions" placeholder="Search title, item, note, amount, cost, date, category, wallet" value={a.query} onChangeText={a.setQuery} />
      <Gap size={10} />
      <PeriodPicker period={period} setPeriod={setPeriod} />
      {a.range.ok ? null : <Notice kind="warn">{a.range.error}</Notice>}
      {/* The web's Wallet and Type, with the same choices and words (2026-12-29). */}
      <RowPicker label="Wallet" rows={a.wallets} none={ALL_WALLETS} value={a.walletId} onChange={a.setWalletId} />
      <Choice label="Type" options={TRANSACTION_TYPE_OPTIONS} value={a.kind} onChange={a.setKind} />
      <ClearFilters shown={a.changed} onClear={a.clearFilters} />
    </Card>
  );
}

/**
 * The totals of every match in their own card under the filters, on one line
 * (it wraps on a narrow screen, the dates first): the dates (totalsDates),
 * "N found" while searching, In, Out and Costs, or the too-large message
 * (Activity and All transactions).
 */
function ActivityTotals({ a }: { a: Activity }) {
  const { c } = useTheme();
  const dates = totalsDates(a.period);
  return (
    <Card style={{ padding: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>
        {dates ? (
          <T muted style={{ flexShrink: 1 }}>
            {dates}
          </T>
        ) : null}
        {a.query.trim() ? <T muted>{`${a.found.length} found`}</T> : null}
        {a.tooLarge ? (
          <T style={{ color: c.err, flexShrink: 1 }}>A total is too large to show exactly.</T>
        ) : (
          <>
            <T>
              {'In '}
              <Money minor={a.income} sign="pos" />
            </T>
            <T>
              {'Out '}
              <Money minor={a.expense} sign="neg" />
            </T>
            <T>
              {'Costs '}
              <Money minor={a.costs} sign="neg" />
            </T>
          </>
        )}
      </View>
    </Card>
  );
}

/** The minimum height of a day header, so it is easy to tap. */
export const DAY_HEAD_MIN_HEIGHT = 48;

/**
 * An entry's two lines in the list (2026-12-28, as on the web): an expense or
 * an income shows its title, else its category, else "Expense" or "Income",
 * over wallet · category · "N items" · cost · note (entryLine in the shared
 * code; the note no longer takes the top line). A transfer keeps its lines.
 */
function rowText(t: LocalRow, names: ReadonlyMap<string, string>): { title: string; subtitle: string } {
  const wallet = names.get(String(t.wallet_id)) ?? 'Syncing...';
  const cost = num(t.cost_minor);
  if (t.kind === 'transfer') {
    return {
      title: t.note ? String(t.note) : 'Transfer',
      subtitle: `${wallet} → ${names.get(String(t.to_wallet_id)) ?? 'Syncing...'}${cost > 0 ? ` · cost ${peso(cost)}` : ''}`,
    };
  }
  const line = entryLine(
    { kind: String(t.kind), title: textOrNull(t.title), items: itemsOf(t), cost_minor: cost, note: textOrNull(t.note) },
    { wallet, category: t.category_id ? names.get(String(t.category_id)) : undefined },
  );
  return { title: line.title, subtitle: line.details.join(' · ') };
}

/**
 * The shown entries in day groups. A day's header folds or opens it on a tap;
 * its number of entries and its net cover the whole day among every match.
 */
function DayList({ a, shown, onEdit }: { a: Activity; shown: readonly Entry[]; onEdit: (t: LocalRow) => void }) {
  const { c } = useTheme();
  const { userId } = usePhone();
  useSyncExternalStore(dayFolds.subscribe, dayFolds.version);
  const recent = useMemo(() => recentDays(a.found), [a.found]);
  // With a wallet picked, a day's net counts only the costs that wallet paid, as on the web.
  const groups = dayGroups(a.found, shown, a.today, a.walletId || undefined);
  return (
    <>
      {groups.map((g) => {
        const openByDefault = recent.has(g.date);
        // Per user: another user signing in on this phone starts with the default (code review).
        const foldKey = `${userId} ${g.date}`;
        const open = dayFolds.isOpen(foldKey, openByDefault);
        const label = `${g.label}${g.continued ? ' (continued)' : ''}`;
        const count = dayCountText(g.rows.length, g.count);
        return (
          <View key={g.date}>
            <Pressable
              onPress={() => dayFolds.toggle(foldKey, openByDefault)}
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={`${label}, ${count}, net ${g.net === null ? 'too large to show' : peso(g.net)}`}
              style={({ pressed }) => [styles.dayHead, { borderBottomColor: c.line, backgroundColor: pressed ? c.panel2 : 'transparent' }]}
            >
              <Text style={{ color: c.muted, fontSize: 18, width: 16, transform: [{ rotate: open ? '90deg' : '0deg' }] }}>›</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 15 }}>{label}</Text>
                <Text style={{ color: c.muted, fontSize: 12 }}>{count}</Text>
              </View>
              {/* A flow figure, not a balance: income minus spending and costs; transfers only their cost. */}
              {g.net === null ? <Text style={{ color: c.err, fontSize: 13 }}>Too large</Text> : <Money minor={g.net} sign={g.net > 0 ? 'pos' : g.net < 0 ? 'neg' : undefined} />}
            </Pressable>
            {open
              ? g.rows.map(({ row: t }) => {
                  const { title, subtitle } = rowText(t, a.names);
                  return (
                    <Row
                      key={t.id}
                      title={title}
                      subtitle={subtitle}
                      onPress={() => onEdit(t)}
                      badge={<SyncBadge status={t.sync_status} />}
                      right={<Money minor={num(t.amount_minor)} sign={t.kind === 'income' ? 'pos' : t.kind === 'expense' ? 'neg' : undefined} />}
                    />
                  );
                })
              : null}
          </View>
        );
      })}
    </>
  );
}

export function TransactionsScreen() {
  const app = useApp();
  const nav = useNav();
  const { userId } = usePhone();
  // Back from All transactions draws Activity again: it starts from the filters kept there or here (garp S2, P14), else
  // this month, every wallet and type.
  const [start] = useState(() => rememberedActivity(userId) ?? defaultTransactionFilters(todayLocal()));
  const a = useActivity(start);
  useKeepActivity(userId, a);
  const { period, today, inRange, names } = a;
  const [chartsOpen, setChartsOpen] = useFold(FOLD_IDS.transactionsCharts);
  const [historyOpen, setHistoryOpen] = useFold(FOLD_IDS.transactionsHistory);
  const months = lastMonths(periodEndMonth(period, today), 6);
  const chartData = useData(
    (db) => {
      if (!chartsOpen) return null;
      try {
        const lastMonth = periodRange({ mode: 'month', month: months[months.length - 1] });
        const recent = flowRows(listRows(db, 'transactions', sql`deleted_at IS NULL AND occurred_on >= ${`${months[0]}-01`}`) as never, {
          from: `${months[0]}-01`,
          to: lastMonth.ok ? lastMonth.to : undefined,
        });
        const top = topCategories(flowRows(inRange as never), 'expense', (id) => names.get(id));
        return { perMonth: monthlyFlow(recent, months), top, topTotal: exactSum(top.map((p) => p.minor)) };
      } catch {
        return 'too large' as const;
      }
    },
    [chartsOpen, months[0], inRange, names],
  );
  const [editing, setEditing] = useState<LocalRow | 'new' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // History by day: the latest matches only; every match is on All transactions.
  const latest = a.found.slice(0, HISTORY_LATEST);

  return (
    <Screen
      title="Activity"
      right={<Button title="Add" small onPress={() => setEditing('new')} />}
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await app.syncNow();
        setRefreshing(false);
      }}
    >
      <ActivityFilters a={a} />
      <ActivityTotals a={a} />

      <FoldTitle title="Charts" open={chartsOpen} onToggle={setChartsOpen} />
      {/* First whenever Charts is open, whatever the chart data does: the limits read their own figures. */}
      {chartsOpen ? <LimitsCard editable note={LIMITS_OWN_WINDOW_TEXT} /> : null}
      {chartsOpen && chartData === 'too large' ? <Notice kind="err">A total is too large to show exactly.</Notice> : null}
      {chartsOpen && chartData && chartData !== 'too large' ? (
        <>
          <ChartCard title="Income, expenses and costs" note="Six months up to the period's end, all wallets. Transfers are not counted; their costs are.">
            <FlowColumns months={chartData.perMonth} />
          </ChartCard>
          <ChartCard title="Top spending" note="Expense categories and costs (fees), in the chosen dates, all wallets.">
            <BarList parts={chartData.top} total={chartData.topTotal} empty="No spending in these dates." />
          </ChartCard>
        </>
      ) : null}

      <FoldTitle title={`History (${a.found.length})`} open={historyOpen} onToggle={setHistoryOpen} />
      {historyOpen ? (
        <Card>
          {a.found.length === 0 ? <Empty>{a.query.trim() ? 'Nothing matches this search.' : 'No transactions for this choice.'}</Empty> : null}
          <DayList a={a} shown={latest} onEdit={setEditing} />
          {showsViewAll(a.found.length) ? (
            <View style={{ padding: 12 }}>
              <Button
                title={`View all transactions (${a.found.length})`}
                kind="secondary"
                onPress={() => nav.push({ name: 'allTransactions', period: a.period, query: a.query, walletId: a.walletId, kind: a.kind })}
              />
            </View>
          ) : null}
        </Card>
      ) : null}
      {editing ? <TransactionSheet tx={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}

/**
 * All transactions (2026-12-26): every match of the filters that "View all"
 * carried over (the dates and the search; the wallet and the type since
 * 2026-12-29), in day groups; more load as you scroll, no cap. Back (or
 * Android's back button) returns to Activity, with the filters as they are
 * here (P14: this screen keeps Activity's memory too). A day the loaded part
 * splits shows its whole-day number and net, with "3 of 5".
 */
export function AllTransactionsScreen({ period, query, walletId, kind }: ActivityChoice) {
  const nav = useNav();
  const { userId } = usePhone();
  const [start] = useState<ActivityChoice>(() => ({ period, query, walletId, kind }));
  const a = useActivity(start);
  useKeepActivity(userId, a);
  const [editing, setEditing] = useState<LocalRow | null>(null);
  const [shown, setShown] = useState(HISTORY_STEP);
  // A new choice starts again at the top.
  const choice = `${a.period.mode}|${a.from ?? ''}|${a.to ?? ''}|${a.query}|${a.walletId}|${a.kind}`;
  const [lastChoice, setLastChoice] = useState(choice);
  // One step per drawing: scroll events that arrive before the list re-draws do not add more (code review).
  const stepping = useRef(false);
  if (choice !== lastChoice) {
    setLastChoice(choice);
    setShown(HISTORY_STEP);
    stepping.current = false; // a new choice always loads again, even if shown ends where it was
  }
  useEffect(() => {
    stepping.current = false;
  }, [shown]);
  const more = () => {
    if (stepping.current || shown >= a.found.length) return;
    stepping.current = true;
    setShown((n) => loadMore(n, a.found.length, HISTORY_STEP));
  };

  return (
    <Screen title="All transactions" right={<Button title="Back" kind="ghost" small onPress={nav.back} />} onEndReached={more}>
      <ActivityFilters a={a} />
      <ActivityTotals a={a} />
      <Card>
        {a.found.length === 0 ? <Empty>{a.query.trim() ? 'Nothing matches this search.' : 'No transactions for this choice.'}</Empty> : null}
        <DayList a={a} shown={a.found.slice(0, shown)} onEdit={setEditing} />
        {a.found.length > shown ? (
          <View style={{ padding: 12, gap: 8 }}>
            <T muted style={{ fontSize: 13 }}>{`Showing ${shown} of ${a.found.length}. Scroll down for more.`}</T>
            <Button title="Show more" kind="ghost" small onPress={more} />
          </View>
        ) : null}
      </Card>
      {editing ? <TransactionSheet tx={editing} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  // A day's header: at least DAY_HEAD_MIN_HEIGHT tall, the whole row is the tap target.
  dayHead: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: DAY_HEAD_MIN_HEIGHT, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  // A transaction's item rows (2026-12-28): what it was for, its amount, and Remove (at least 44 points tall).
  items: { marginBottom: 12 },
  itemsLabel: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  itemRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  itemRemove: { minHeight: 44, justifyContent: 'center', marginTop: 20 },
});

function TransactionSheet({ tx: shown, onClose }: { tx: LocalRow | null; onClose: () => void }) {
  const tx = useOpened(shown);
  const { db, userId, now } = usePhone();
  // Archived wallets and categories are hidden from the pickers, except the ones this entry already uses.
  const wallets = useData((d) => walletsView(d, true).filter((w) => !w.archived_at || w.id === tx?.wallet_id || w.id === tx?.to_wallet_id));
  const categories = useData((d) => categoriesView(d, undefined, true).filter((c) => !c.archived_at || c.id === tx?.category_id));
  const [form, setForm] = useState<TransactionForm>(() =>
    tx ? transactionToForm(tx as unknown as Parameters<typeof transactionToForm>[0]) : emptyTransactionForm(todayLocal(), wallets[0]?.id ?? ''),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const colors = useTheme().c;
  const set = (patch: Partial<TransactionForm>) => setForm((f) => ({ ...f, ...patch }));
  const kindOf = (id: string) => categories.find((c) => c.id === id)?.kind as string | undefined;

  function save() {
    const r = transactionValues(form, kindOf);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (tx ? updateLocal(db, 'transactions', tx.id, r.values, now(), tx) : createLocal(db, 'transactions', userId, r.values, now())))) onClose();
  }

  function remove() {
    if (!tx) return;
    Alert.alert('Delete this entry?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => saver.run(() => deleteLocal(db, 'transactions', tx.id, now()), 'Entry deleted.') && onClose() },
    ]);
  }

  const sameKind = categories.filter((c) => c.kind === form.kind);
  const transfer = form.kind === 'transfer';
  const withItems = hasItems(form);
  const items = form.items ?? [];
  // Its messages go with the row, so none stays under the row that moves up.
  const removeRow = (i: number) => {
    setForm((f) => removeItem(f, i));
    setErrors((e) => removeItemErrors(e, i));
  };
  return (
    <Sheet visible title={tx ? 'Edit entry' : 'Add entry'} onClose={onClose}>
      {/* A transfer has no title and no items: picking it clears them, as the category. */}
      <Choice label="Kind" options={KINDS} value={form.kind} onChange={(kind) => setForm((f) => ({ ...transactionKindChange(f, kind), category_id: '', to_wallet_id: '' }))} />
      {transfer ? null : (
        <Field label="Title (optional)" value={form.title ?? ''} onChangeText={(title) => set({ title })} placeholder="Camping Adventure" maxLength={TITLE_MAX} error={errors.title} />
      )}
      <RowPicker label={transfer ? 'From wallet' : 'Wallet'} rows={wallets} value={form.wallet_id} onChange={(wallet_id) => set({ wallet_id })} error={errors.wallet_id} />
      {transfer ? (
        <RowPicker label="To wallet" rows={wallets.filter((w) => w.id !== form.wallet_id)} value={form.to_wallet_id} onChange={(to_wallet_id) => set({ to_wallet_id })} error={errors.to_wallet_id} />
      ) : (
        <RowPicker label="Category" rows={sameKind} none="No category" value={form.category_id} onChange={(category_id) => set({ category_id })} error={errors.category_id} />
      )}
      {transfer ? null : (
        <View style={styles.items}>
          <Text style={[styles.itemsLabel, { color: colors.muted }]}>Items (optional)</Text>
          {items.map((item, i) => (
            // Rows are keyed by place: every input shows the form's value, so removing one cannot mix them up.
            <View key={i} style={styles.itemRow}>
              <View style={{ flex: 3 }}>
                <Field label={`Item ${i + 1}`} value={item.name} onChangeText={(name) => setForm((f) => setItem(f, i, { name }))} placeholder="What it was for" maxLength={ITEM_NAME_MAX} error={errors[`items.${i}.name`]} />
              </View>
              <View style={{ flex: 2 }}>
                <Field label={`Item ${i + 1} amount`} value={item.amount} onChangeText={(amount) => setForm((f) => setItem(f, i, { amount }))} keyboardType="decimal-pad" placeholder="0.00" error={errors[`items.${i}.amount`]} />
              </View>
              <Pressable onPress={() => removeRow(i)} accessibilityRole="button" accessibilityLabel={`Remove item ${i + 1}`} hitSlop={6} style={styles.itemRemove}>
                <Text style={{ color: colors.err, fontWeight: '600' }}>Remove</Text>
              </Pressable>
            </View>
          ))}
          {errors.items ? <Text style={{ color: colors.err, fontSize: 13, marginBottom: 6 }}>{errors.items}</Text> : null}
          <Button title="+ Add item" kind="secondary" small disabled={items.length >= MAX_ITEMS} onPress={() => setForm(addItem)} />
        </View>
      )}
      <Field
        label="Amount"
        value={amountShown(form)}
        onChangeText={(amount) => set({ amount })}
        readOnly={withItems}
        keyboardType="decimal-pad"
        placeholder="0.00"
        hint={withItems ? ITEMS_TOTAL_HINT : undefined}
        error={errors.amount}
      />
      <Field label="Cost (optional)" value={form.cost ?? ''} onChangeText={(cost) => set({ cost })} keyboardType="decimal-pad" placeholder="0.00" hint={costHint(form.kind)} error={errors.cost} />
      <Field label="Date" value={form.occurred_on} onChangeText={(occurred_on) => set({ occurred_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.occurred_on} />
      <Field label="Note" value={form.note} onChangeText={(note) => set({ note })} error={errors.note} />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {tx ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}

