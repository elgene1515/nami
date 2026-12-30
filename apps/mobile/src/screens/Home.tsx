// Home (stage 4): where your money is (a donut of wallets, stashes and money
// lent out; debts listed apart), this month's income and expenses, the last
// six months, and the latest activity. The same numbers as the web's Home
// (packages/shared/src/analytics.ts), read from this phone's database.
// 2026-12-26: each part of "Where your money is" can be switched off to see
// the money without it, and the top card's Have and Net worth follow (approved
// 14:18; Owe and the other figures stay real; packages/shared/src/donut.ts).
import { FOLD_IDS, allocation, canForgetSwitches, donutView, flowRows, flowTotals, greeting, heroFigures, lastMonths, monthLabel, monthlyFlow, periodRange, todayLocal, type Allocation, type MonthFlow } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentRef } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';
import { listRows } from '../db/rows';
import { categoriesView, loansView, transactionsView, walletsView } from '../repo/queries';
import { useApp, useData, usePhone } from '../state/AppContext';
import { hiddenParts } from '../state/donutMemory';
import { useNav } from '../state/nav';
import { ChartCard, FlowColumns, ToggleDonut } from '../ui/charts';
import { day, peso } from '../ui/format';
import { Button, Card, Empty, Money, Notice, Row, Screen, T, useFold } from '../ui/kit';
import { useTheme } from '../ui/theme';
import { SyncBanner, syncLine } from './common';
import { LimitsCard } from './Limits';

interface HomeData {
  alloc: Allocation;
  now: { income_minor: number; expense_minor: number; cost_minor: number };
  perMonth: MonthFlow[];
}

export function HomeScreen() {
  const app = useApp();
  const nav = useNav();
  const { c } = useTheme();
  const { userId } = usePhone();
  // A tap on a limit opens Activity with its Charts open, where the limits are (2026-12-28).
  const [, setChartsOpen] = useFold(FOLD_IDS.transactionsCharts);
  const openLimits = () => {
    setChartsOpen(true);
    nav.setTab('activity');
  };
  const [refreshing, setRefreshing] = useState(false);
  // "Where your money is": the parts this user switched off (nothing is saved;
  // the line under What you owe and this month's figures keep reading data.alloc).
  const hidden = useSyncExternalStore(hiddenParts.subscribe, () => hiddenParts.forUser(userId));
  const today = todayLocal();
  const month = today.slice(0, 7);
  const months = lastMonths(month, 6);
  const data = useData(
    (db): HomeData | 'too large' => {
      try {
        // Archived wallets and loans are left out, as in the Wallets and Loans totals.
        const wallets = walletsView(db).map((w) => ({ id: w.id, name: String(w.name), balance_minor: w.balance_minor, stashed_minor: w.stashed_minor }));
        const loans = loansView(db).map((l) => ({
          id: l.id,
          direction: l.direction as 'lent' | 'borrowed',
          counterparty_name: String(l.counterparty_name),
          outstanding_minor: l.outstanding_minor,
        }));
        const end = periodRange({ mode: 'month', month });
        const rows = flowRows(listRows(db, 'transactions', sql`deleted_at IS NULL AND occurred_on >= ${`${months[0]}-01`}`) as never, {
          from: `${months[0]}-01`,
          to: end.ok ? end.to : undefined,
        });
        return {
          alloc: allocation(wallets, loans),
          now: flowTotals(rows.filter((r) => r.month === month)),
          perMonth: monthlyFlow(rows, months),
        };
      } catch {
        return 'too large';
      }
    },
    [month],
  );
  const view = data === 'too large' ? null : donutView(data.alloc.parts, hidden, data.alloc.debts_minor);
  // A switch for a part that left the legend (a wallet folded into "Other", a
  // loan paid off) is forgotten, so nothing switched off stays out of sight.
  const legendKeys = view ? view.items.map((i) => i.key).join(' ') : null;
  // Not while a sync is bringing pages in, and only after a full pull: after
  // "Download fresh" the database fills page by page (garp N1).
  const mayForget = canForgetSwitches({ loaded: view !== null, syncing: app.status?.running === true, pulledOnce: Boolean(app.status?.lastOkAt) });
  useEffect(() => {
    if (mayForget && legendKeys !== null) hiddenParts.keepOnly(userId, legendKeys.split(' '));
  }, [userId, legendKeys, mayForget]);
  // The top card: as before when nothing is off; with a part off, Have and Net worth follow the donut, marked.
  const hero = data === 'too large' ? null : heroFigures(data.alloc, view);
  const heroNet = useRef<ComponentRef<typeof Text>>(null);
  const recent = useData((db) => transactionsView(db, 6));
  const names = useData((db) => {
    const m = new Map<string, string>();
    for (const w of walletsView(db, true)) m.set(w.id, String(w.name));
    for (const cat of categoriesView(db, undefined, true)) m.set(cat.id, String(cat.name));
    return m;
  });

  // Stage 5: "Hi, <first name>!" (else the username, else the email before the @).
  const user = app.session?.user;
  return (
    <Screen
      title={user ? greeting(user) : 'Home'}
      onRefresh={async () => {
        setRefreshing(true);
        await app.syncNow();
        setRefreshing(false);
      }}
      refreshing={refreshing}
    >
      <SyncBanner />
      {data === 'too large' ? <Notice kind="err">A total is too large to show exactly. Check the amounts of your wallets, stashes and loans.</Notice> : null}
      {data !== 'too large' && hero ? (
        <>
          <View style={{ backgroundColor: c.accent, borderRadius: 14, padding: 16, gap: 2 }}>
            <Text style={{ color: c.onAccent, fontSize: 14, ...(hero.filtered ? { fontWeight: '700' as const } : null) }}>{hero.label}</Text>
            <Text ref={heroNet} style={{ color: c.onAccent, fontSize: 30, fontWeight: '700', fontVariant: ['tabular-nums'] }}>
              {peso(hero.net_minor)}
            </Text>
            <Text style={{ color: c.onAccent, fontSize: 14 }}>{`Have ${peso(hero.have_minor)} · Owe ${peso(hero.owe_minor)}`}</Text>
            <Text style={{ color: c.onAccent, fontSize: 14 }}>
              {`${monthLabel(month, true)}: in ${peso(data.now.income_minor)} · out ${peso(data.now.expense_minor)} · costs ${peso(data.now.cost_minor)}`}
            </Text>
            <Text style={{ color: c.onAccent, fontSize: 12, marginTop: 4, opacity: 0.9 }}>{syncLine(app.status)}</Text>
            {hero.filtered ? (
              <Pressable
                onPress={() => {
                  // The same memory as the card's Show all, so both stay in step.
                  const next = heroFigures(data.alloc, donutView(data.alloc.parts, hiddenParts.showAll(userId), data.alloc.debts_minor));
                  // The button goes away: the screen reader moves to the net worth first, then the
                  // real figures are said, queued behind what the focus reads (iOS).
                  if (heroNet.current) AccessibilityInfo.sendAccessibilityEvent(heroNet.current, 'focus');
                  AccessibilityInfo.announceForAccessibilityWithOptions(next.spoken, { queue: true });
                }}
                accessibilityRole="button"
                accessibilityHint="Shows every part of Where your money is again."
                hitSlop={4}
                style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', opacity: pressed ? 0.7 : 1 })}
              >
                <Text style={{ color: c.onAccent, fontSize: 14, fontWeight: '600', textDecorationLine: 'underline' }}>Show all</Text>
              </Pressable>
            ) : null}
          </View>

          <ChartCard title="Where your money is" note="Free money per wallet, money set aside in stashes, and money lent out. Tap a part to leave it out of the chart.">
            {view && view.items.length ? (
              <ToggleDonut
                view={view}
                label="Where your money is"
                onToggle={(key) => donutView(data.alloc.parts, hiddenParts.toggle(userId, key), data.alloc.debts_minor)}
                onShowAll={() => donutView(data.alloc.parts, hiddenParts.showAll(userId), data.alloc.debts_minor)}
              />
            ) : (
              <Empty>No money in wallets yet. Add a wallet with its balance.</Empty>
            )}
          </ChartCard>

          <ChartCard title="What you owe" note="Wallets below zero (such as credit cards) and money still owed on loans you borrowed.">
            {data.alloc.debts.length ? (
              <View style={{ gap: 6 }}>
                {data.alloc.debts.map((d) => (
                  <View key={d.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <T style={{ flex: 1 }}>{d.label}</T>
                    <Money minor={d.minor} sign="neg" />
                  </View>
                ))}
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <T bold>Total</T>
                  <Money minor={data.alloc.debts_minor} sign="neg" />
                </View>
              </View>
            ) : (
              <T muted>Nothing owed.</T>
            )}
            <T muted style={{ fontSize: 13, marginTop: 10 }}>
              {`Free in wallets ${peso(data.alloc.available_minor)} · In stashes ${peso(data.alloc.stashed_minor)} · Lent out ${peso(data.alloc.lent_minor)}`}
            </T>
          </ChartCard>

          <LimitsCard onOpen={openLimits} />

          <ChartCard title="Income, expenses and costs" note="The last six months. Transfers between your own wallets are not counted; their costs are.">
            <FlowColumns months={data.perMonth} />
          </ChartCard>
        </>
      ) : null}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 12 }}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }} accessibilityRole="header">
            Recent activity
          </Text>
          <Button title="All" kind="ghost" small onPress={() => nav.setTab('activity')} />
        </View>
        {recent.length === 0 ? <Empty>No transactions yet.</Empty> : null}
        {recent.map((t) => {
          const wallet = names.get(String(t.wallet_id)) ?? 'Syncing...';
          const title = t.note ? String(t.note) : t.kind === 'transfer' ? 'Transfer' : t.category_id ? (names.get(String(t.category_id)) ?? 'Entry') : t.kind === 'income' ? 'Income' : 'Expense';
          return (
            <Row
              key={t.id}
              title={title}
              subtitle={`${day(String(t.occurred_on))} · ${t.kind === 'transfer' ? `${wallet} → ${names.get(String(t.to_wallet_id)) ?? 'Syncing...'}` : wallet}`}
              right={<Money minor={Number(t.amount_minor)} sign={t.kind === 'income' ? 'pos' : t.kind === 'expense' ? 'neg' : undefined} />}
            />
          );
        })}
      </Card>
    </Screen>
  );
}
