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
import {
  DayFolds,
  FOLD_IDS,
  HISTORY_LATEST,
  dayCountText,
  dayGroups,
  exactSum,
  flowRows,
  loadMore,
  lastMonths,
  matchesSearch,
  monthLabel,
  monthlyFlow,
  periodEndMonth,
  periodRange,
  recentDays,
  showsViewAll,
  todayLocal,
  topCategories,
  type DayEntry,
  type Period,
  type PeriodMode,
} from '@nami/shared';
import { sql } from 'drizzle-orm';
import { costHint, emptyTransactionForm, transactionToForm, transactionValues, type TransactionForm, type TransactionKind } from '@nami/shared/forms';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { listRows } from '../db/rows';
import { BarList, ChartCard, FlowColumns, Icon } from '../ui/charts';
import { useTheme } from '../ui/theme';
import { useApp, useData, usePhone } from '../state/AppContext';
import { rememberActivity, rememberedActivity } from '../state/activityMemory';
import { useNav } from '../state/nav';
import type { LocalRow } from '../db/types';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { categoriesView, walletsView } from '../repo/queries';
import { day, peso } from '../ui/format';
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

function periodTitle(p: Period): string {
  if (p.mode === 'year') return p.year ?? '';
  if (p.mode === 'month' && p.month) return monthLabel(p.month, true);
  if (p.mode === 'day') return day(p.day ?? '');
  return '';
}

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0));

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
 * overnight (garp-history-by-day).
 */
function useToday(): string {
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

/** The dates and the search, every matching entry of this phone, and their totals (Activity and All transactions). */
function useActivity(start: { period: Period; query: string }) {
  const today = useToday();
  const [period, setPeriod] = useState<Period>(start.period);
  const [query, setQuery] = useState(start.query);
  const range = periodRange(period);
  const from = range.ok ? range.from : undefined;
  const to = range.ok ? range.to : undefined;
  const names = useData((db) => {
    const m = new Map<string, string>();
    for (const w of walletsView(db, true)) m.set(w.id, String(w.name));
    for (const cat of categoriesView(db, undefined, true)) m.set(cat.id, String(cat.name));
    return m;
  });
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
        .filter((t) =>
          matchesSearch(
            {
              kind: String(t.kind),
              amount_minor: num(t.amount_minor),
              cost_minor: num(t.cost_minor),
              occurred_on: String(t.occurred_on),
              note: t.note === null ? null : String(t.note),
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
    [inRange, query, names],
  );
  let income = 0;
  let expense = 0;
  let costs = 0;
  let tooLarge = false;
  try {
    income = exactSum(found.filter((t) => t.kind === 'income').map((t) => t.amount_minor));
    expense = exactSum(found.filter((t) => t.kind === 'expense').map((t) => t.amount_minor));
    costs = exactSum(found.map((t) => t.cost_minor));
  } catch {
    tooLarge = true;
  }
  return { today, period, setPeriod, query, setQuery, range, from, to, names, inRange, found, income, expense, costs, tooLarge };
}

type Activity = ReturnType<typeof useActivity>;

/** The search, the dates and the totals of every match (Activity and All transactions). */
function ActivityFilters({ a }: { a: Activity }) {
  const { c } = useTheme();
  const { period, setPeriod } = a;
  const stepper = period.mode === 'year' || period.mode === 'month' || period.mode === 'day';
  return (
    <Card style={{ padding: 12 }}>
      <View style={[styles.search, { backgroundColor: c.panel2, borderColor: c.lineStrong }]}>
        <Icon name="search" size={18} color={c.muted} />
        <TextInput
          value={a.query}
          onChangeText={a.setQuery}
          placeholder="Search note, amount, cost, date, category, wallet"
          placeholderTextColor={c.muted}
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Search transactions"
          style={{ flex: 1, color: c.text, fontSize: 15, paddingVertical: 8 }}
        />
      </View>
      <Gap size={10} />
      <Choice options={PERIODS} value={period.mode} onChange={(mode) => setPeriod((p) => ({ ...p, mode }))} />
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
      {a.range.ok ? null : <Notice kind="warn">{a.range.error}</Notice>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4 }}>
        {a.query.trim() ? <T muted>{`${a.found.length} found`}</T> : null}
        {a.tooLarge ? (
          <T style={{ color: c.err }}>A total is too large to show exactly.</T>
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
 * The shown entries in day groups. A day's header folds or opens it on a tap;
 * its number of entries and its net cover the whole day among every match.
 */
function DayList({ a, shown, onEdit }: { a: Activity; shown: readonly Entry[]; onEdit: (t: LocalRow) => void }) {
  const { c } = useTheme();
  const { userId } = usePhone();
  useSyncExternalStore(dayFolds.subscribe, dayFolds.version);
  const recent = useMemo(() => recentDays(a.found), [a.found]);
  const groups = dayGroups(a.found, shown, a.today);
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
                  const wallet = a.names.get(String(t.wallet_id)) ?? 'Syncing...';
                  const where =
                    t.kind === 'transfer'
                      ? `${wallet} → ${a.names.get(String(t.to_wallet_id)) ?? 'Syncing...'}`
                      : `${wallet}${t.category_id ? ` · ${a.names.get(String(t.category_id)) ?? ''}` : ''}`;
                  const title = t.note
                    ? String(t.note)
                    : t.kind === 'transfer'
                      ? 'Transfer'
                      : t.category_id
                        ? (a.names.get(String(t.category_id)) ?? 'Entry')
                        : t.kind === 'income'
                          ? 'Income'
                          : 'Expense';
                  const cost = num(t.cost_minor);
                  return (
                    <Row
                      key={t.id}
                      title={title}
                      subtitle={`${where}${cost > 0 ? ` · cost ${peso(cost)}` : ''}`}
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
  // Back from All transactions draws Activity again: it starts from the dates and search it had (garp S2).
  const [start] = useState(() => {
    const today = todayLocal();
    return rememberedActivity(userId) ?? { period: { mode: 'month', month: today.slice(0, 7), year: today.slice(0, 4), day: today, from: '', to: '' } as Period, query: '' };
  });
  const a = useActivity(start);
  const periodKey = JSON.stringify(a.period);
  // Only what the user changed: an untouched Activity keeps following today ("this month" moves on with the calendar).
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    rememberActivity(userId, { period: a.period, query: a.query });
    // periodKey stands for a.period (a new object on every change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, periodKey, a.query]);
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

      <LimitsCard editable />

      <FoldTitle title="Charts" open={chartsOpen} onToggle={setChartsOpen} />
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
          {a.found.length === 0 ? <Empty>{a.query.trim() ? 'Nothing matches this search.' : 'No entries for these dates.'}</Empty> : null}
          <DayList a={a} shown={latest} onEdit={setEditing} />
          {showsViewAll(a.found.length) ? (
            <View style={{ padding: 12 }}>
              <Button
                title={`View all transactions (${a.found.length})`}
                kind="secondary"
                onPress={() => nav.push({ name: 'allTransactions', period: a.period, query: a.query })}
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
 * All transactions (2026-12-26): every match of the dates and the search
 * that "View all" carried over, in day groups; more load as you scroll, no
 * cap. Back (or Android's back button) returns to Activity. A day the
 * loaded part splits shows its whole-day number and net, with "3 of 5".
 */
export function AllTransactionsScreen({ period, query }: { period: Period; query: string }) {
  const nav = useNav();
  const [start] = useState(() => ({ period, query }));
  const a = useActivity(start);
  const [editing, setEditing] = useState<LocalRow | null>(null);
  const [shown, setShown] = useState(HISTORY_STEP);
  // A new choice starts again at the top.
  const choice = `${a.period.mode}|${a.from ?? ''}|${a.to ?? ''}|${a.query}`;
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
      <Card>
        {a.found.length === 0 ? <Empty>{a.query.trim() ? 'Nothing matches this search.' : 'No entries for these dates.'}</Empty> : null}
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
  return (
    <Sheet visible title={tx ? 'Edit entry' : 'Add entry'} onClose={onClose}>
      <Choice label="Kind" options={KINDS} value={form.kind} onChange={(kind) => set({ kind, category_id: '', to_wallet_id: '' })} />
      <RowPicker label={form.kind === 'transfer' ? 'From wallet' : 'Wallet'} rows={wallets} value={form.wallet_id} onChange={(wallet_id) => set({ wallet_id })} error={errors.wallet_id} />
      {form.kind === 'transfer' ? (
        <RowPicker label="To wallet" rows={wallets.filter((w) => w.id !== form.wallet_id)} value={form.to_wallet_id} onChange={(to_wallet_id) => set({ to_wallet_id })} error={errors.to_wallet_id} />
      ) : (
        <RowPicker label="Category" rows={sameKind} none="No category" value={form.category_id} onChange={(category_id) => set({ category_id })} error={errors.category_id} />
      )}
      <Field label="Amount" value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" placeholder="0.00" error={errors.amount} />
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

