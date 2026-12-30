// Home (stage 4): where your money is (a donut of wallets, stashes and money
// lent out; debts listed apart), this month's income and expenses, the last
// six months, and the latest activity. The same numbers as the phone's Home
// (packages/shared/src/analytics.ts). Stage 5: "Hi, <first name>!" as the
// title, the costs of the month, and the spending limits (when there are any).
// 2026-12-26: each part of "Where your money is" can be switched off to see
// the money without it, and the hero's Have and Net worth follow (approved
// 14:18; Owe and the other figures stay real; packages/shared/src/donut.ts).
import {
  FOLD_IDS,
  allocation,
  canForgetSwitches,
  donutView,
  flowTotals,
  greeting,
  heroFigures,
  lastMonths,
  monthLabel,
  monthlyFlow,
  periodRange,
  todayLocal,
  type Allocation,
} from '@nami/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { ChartCard, FlowColumns, ToggleDonut } from '../charts';
import { useApp, useLoad } from '../context';
import { useFold } from '../fold';
import { hiddenParts } from '../lib/donutMemory';
import { day, peso } from '../lib/format';
import { Empty, Loading, Money, Notice, ScrollX } from '../ui';
import { HomeHero } from './HomeHero';
import { LimitsSection } from './Limits';

function safely<T>(f: () => T): { value: T | null; tooLarge: boolean } {
  try {
    return { value: f(), tooLarge: false };
  } catch {
    return { value: null, tooLarge: true };
  }
}

export function HomeScreen() {
  const { api, user } = useApp();
  // A click on a limit opens Transactions with its Charts open, where the limits are (2026-12-28).
  const [, setChartsOpen] = useFold(FOLD_IDS.transactionsCharts);
  const openLimits = () => {
    setChartsOpen(true);
    window.location.hash = '#/transactions';
  };
  const today = todayLocal();
  const month = today.slice(0, 7);
  const months = lastMonths(month, 6);
  const thisMonth = periodRange({ mode: 'month', month });
  const sixMonths = periodRange({ mode: 'range', from: `${months[0]}-01`, to: thisMonth.ok ? thisMonth.to : undefined });
  const data = useLoad(
    () =>
      Promise.all([
        api.wallets(),
        api.loans(),
        api.summary(sixMonths.ok ? { from: sixMonths.from, to: sixMonths.to } : {}),
        api.transactions({ limit: 6 }),
        api.categories(),
      ]),
    [month],
  );
  const [wallets, loans, flow, recent, categories] = data.data ?? [[], [], [], [], []];
  // Archived wallets and loans are left out, as in the Wallets and Loans totals.
  const alloc = safely<Allocation>(() => allocation(wallets.filter((w) => !w.archived_at), loans.filter((l) => !l.archived_at)));
  const flowNow = safely(() => flowTotals(flow.filter((r) => r.month === month)));
  const perMonth = safely(() => monthlyFlow(flow, months));
  const walletName = new Map(wallets.map((w) => [w.id, w.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const a = alloc.value;
  // "Where your money is": the parts this user switched off (nothing is saved;
  // the line under What you owe and this month's figures keep reading `a`).
  const hidden = useSyncExternalStore(hiddenParts.subscribe, () => hiddenParts.forUser(user.id));
  // Only once the data is loaded (an empty list while loading would forget every switch).
  const view = data.data && a ? donutView(a.parts, hidden, a.debts_minor) : null;
  // A switch for a part that left the legend (a wallet folded into "Other", a
  // loan paid off) is forgotten, so nothing switched off stays out of sight.
  const legendKeys = view ? view.items.map((i) => i.key).join(' ') : null;
  const mayForget = canForgetSwitches({ loaded: view !== null });
  useEffect(() => {
    if (mayForget && legendKeys !== null) hiddenParts.keepOnly(user.id, legendKeys.split(' '));
  }, [user.id, legendKeys, mayForget]);
  // The hero: as before when nothing is off; with a part off, Have and Net worth follow the donut, marked.
  const hero = a ? heroFigures(a, view) : null;

  return (
    <section>
      <div className="screen-head">
        <h1>{greeting(user)}</h1>
        <a className="header-link" href="#/transactions">
          All transactions
        </a>
      </div>
      <Loading error={data.error} loading={data.loading && !data.data} />
      {alloc.tooLarge || flowNow.tooLarge || perMonth.tooLarge ? (
        <Notice kind="error">A total is too large to show exactly. Check the amounts of your wallets, stashes and loans.</Notice>
      ) : null}
      {data.data && a && hero ? (
        <>
          <div className="dash two">
            <HomeHero
              hero={hero}
              monthName={monthLabel(month, true)}
              flow={flowNow.value}
              onShowAll={() => heroFigures(a, donutView(a.parts, hiddenParts.showAll(user.id), a.debts_minor))}
            />

            <ChartCard title="Where your money is" note="Free money per wallet, money set aside in stashes, and money lent out. Click a part to leave it out of the chart.">
              {view && view.items.length ? (
                <ToggleDonut
                  view={view}
                  label="Where your money is"
                  onToggle={(key) => donutView(a.parts, hiddenParts.toggle(user.id, key), a.debts_minor)}
                  onShowAll={() => donutView(a.parts, hiddenParts.showAll(user.id), a.debts_minor)}
                />
              ) : (
                <Empty>No money in wallets yet. Add a wallet with its balance.</Empty>
              )}
            </ChartCard>

            <ChartCard title="What you owe" note="Wallets below zero (such as credit cards) and money still owed on loans you borrowed.">
              {a.debts.length ? (
                <ul className="debts">
                  {a.debts.map((d) => (
                    <li key={d.key}>
                      <span>{d.label}</span>
                      <span className="money">{peso(d.minor)}</span>
                    </li>
                  ))}
                  <li>
                    <strong>Total</strong>
                    <strong className="money">{peso(a.debts_minor)}</strong>
                  </li>
                </ul>
              ) : (
                <p className="muted">Nothing owed.</p>
              )}
              <p className="muted small" style={{ marginTop: '0.8rem' }}>
                Free in wallets {peso(a.available_minor)} · In stashes {peso(a.stashed_minor)} · Lent out {peso(a.lent_minor)}
              </p>
            </ChartCard>

            <LimitsSection className="span-2" onOpen={openLimits} />

            <ChartCard title="Income, expenses and costs" note="The last six months. Transfers between your own wallets are not counted; their costs are.">
              {perMonth.value ? <FlowColumns months={perMonth.value} /> : null}
            </ChartCard>

            <ChartCard title="Recent activity">
              {recent.length ? (
                <ScrollX label="Recent activity" room>
                  <ul className="rows">
                    {recent.map((t) => (
                      <li key={t.id}>
                        <a className="row" href={`#/transactions?wallet=${t.wallet_id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
                          <span className="row-main">
                            {t.kind === 'transfer'
                              ? `${walletName.get(t.wallet_id) ?? 'Wallet'} → ${walletName.get(t.to_wallet_id ?? '') ?? 'Wallet'}`
                              : (t.category_id && categoryName.get(t.category_id)) || (t.kind === 'income' ? 'Income' : 'Expense')}
                            <small className="muted">
                              {day(t.occurred_on)}
                              {t.note ? ` · ${t.note}` : ''}
                            </small>
                          </span>
                          {t.kind === 'transfer' ? (
                            <span className="money">{peso(t.amount_minor)}</span>
                          ) : (
                            <Money minor={t.kind === 'income' ? t.amount_minor : -t.amount_minor} sign />
                          )}
                        </a>
                      </li>
                    ))}
                  </ul>
                </ScrollX>
              ) : (
                <Empty>No transactions yet.</Empty>
              )}
            </ChartCard>
          </div>
        </>
      ) : null}
    </section>
  );
}
