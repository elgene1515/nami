// 03-sync.md, section 15: two simulated phones of one user make random edits,
// often offline, sync at random moments and pick random answers to sync
// issues. After both settle, both phones equal the server (seen by a third,
// fresh phone) and every total matches the API's own numbers.
// Stage 5 (garp-stage5 M3): transactions get random costs (on create, on an
// edit and in a sheet left open), and spending limits are created, edited and
// deleted next to the category deletes; the balances (cost included) and the
// limits' spending are checked against the API too.
// Real API in-process on in-memory PGlite; phones on the in-memory test SQLite.
import { loanOutstanding, stashSaved, walletSummaries, ENTITIES, type Entity } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { wireOf } from '../src/db/rows';
import { deleteCategoryWithMove, deleteLoanWithEntries } from '../src/repo/actions';
import { SaveError, updateLocal } from '../src/repo/outbox';
import type { LocalRow } from '../src/db/types';
import { transactionToForm, transactionValues } from '@nami/shared/forms';
import { ledgerInput, limitsView } from '../src/repo/queries';
import { resolveConflict } from '../src/sync/resolve';
import { Phone, now, wallet } from './phone';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

/** Small seeded random numbers, so a failing run can be repeated. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T>(xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(next() * xs.length)] : undefined),
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof rng>;

const day = (r: Rng) => `2026-12-${String(10 + r.int(12)).padStart(2, '0')}`;
/** A random cost: none most of the time, else a few pesos (stage 5). */
const cost = (r: Rng) => (r.chance(0.6) ? 0 : 25 * (1 + r.int(20)));
/** The day the limits are counted for: a Tuesday inside the random days, so a week window holds some of them. */
const TODAY = '2026-12-15';

/** A transaction sheet left open on a phone (Garp's stage 3 review, M1): saved later, maybe after syncs. */
const openSheets = new WeakMap<Phone, LocalRow>();

/** One random action on one phone. Refusals the app would show (SaveError) are fine. */
function act(p: Phone, r: Rng): void {
  const wallets = p.rows('wallets').filter((w) => !w.archived_at);
  const txs = p.rows('transactions');
  const loans = p.rows('loans');
  const stashes = p.rows('stashes');
  const actions: Array<() => void> = [
    () => wallets.length < 4 && p.add('wallets', wallet(`W${r.int(100)}`, r.int(5) * 1000)),
    () => {
      const w = r.pick(wallets);
      if (!w) return;
      const kind = r.pick(['expense', 'income', 'transfer'] as const)!;
      const to = kind === 'transfer' ? r.pick(wallets.filter((x) => x.id !== w.id)) : undefined;
      if (kind === 'transfer' && !to) return;
      const cat = kind === 'transfer' ? undefined : r.pick(p.rows('categories').filter((c) => c.kind === kind && !c.archived_at));
      p.add('transactions', {
        kind,
        wallet_id: w.id,
        to_wallet_id: to?.id ?? null,
        category_id: cat && r.chance(0.7) ? cat.id : null,
        amount_minor: 100 + r.int(50) * 100,
        cost_minor: cost(r),
        occurred_on: day(r),
        note: r.chance(0.3) ? `n${r.int(9)}` : null,
      });
    },
    () => {
      const t = r.pick(txs);
      if (!t) return;
      const roll = r.int(3);
      p.edit('transactions', t.id, roll === 0 ? { amount_minor: 100 + r.int(50) * 100 } : roll === 1 ? { cost_minor: cost(r) } : { note: `e${r.int(9)}` });
    },
    () => {
      const t = r.pick(txs);
      if (t) p.remove('transactions', t.id);
    },
    () => {
      const t = r.pick(txs);
      if (t) openSheets.set(p, t); // the sheet opens
    },
    () => {
      // The sheet is saved: the whole form from the row it opened with, one field edited.
      const opened = openSheets.get(p);
      if (!opened) return;
      openSheets.delete(p);
      const form = transactionToForm(opened as unknown as Parameters<typeof transactionToForm>[0]);
      const pick = r.int(3);
      const edit = pick === 0 ? { amount: String(1 + r.int(50)) } : pick === 1 ? { cost: String(r.int(5)) } : { note: `f${r.int(9)}` };
      const v = transactionValues({ ...form, ...edit });
      if (!v.ok) return;
      const before = p.row('transactions', opened.id);
      updateLocal(p.db, 'transactions', opened.id, v.values, now(), opened);
      // M1: a field the sheet did not edit keeps the value it has now (maybe pulled while the sheet was open).
      const after = p.row('transactions', opened.id);
      const edited = 'amount' in edit ? 'amount_minor' : 'cost' in edit ? 'cost_minor' : 'note';
      for (const f of ['kind', 'wallet_id', 'to_wallet_id', 'category_id', 'amount_minor', 'cost_minor', 'occurred_on', 'note']) {
        if (f !== edited && before && after && after[f] !== before[f]) {
          throw new Error(`a stale sheet wrote back ${f}: ${String(before[f])} -> ${String(after[f])}`);
        }
      }
    },
    () => {
      const t = r.pick(p.rows('transactions', false).filter((x) => x.deleted_at));
      if (t) p.restore('transactions', t.id);
    },
    () => {
      const w = r.pick(wallets);
      if (w) p.edit('wallets', w.id, r.chance(0.5) ? { name: `R${r.int(100)}` } : { opening_balance_minor: r.int(9) * 500 });
    },
    () => {
      const w = r.pick(p.rows('wallets'));
      if (w) p.edit('wallets', w.id, { archived_at: w.archived_at ? null : now(), color: r.chance(0.5) ? '#0f766e' : null });
    },
    () => {
      const w = r.pick(p.rows('wallets'));
      if (w) p.remove('wallets', w.id);
    },
    () => {
      const w = r.pick(wallets);
      p.add('loans', {
        direction: r.pick(['lent', 'borrowed'] as const),
        counterparty_name: `P${r.int(9)}`,
        principal_minor: 1000 + r.int(20) * 100,
        wallet_id: w && r.chance(0.6) ? w.id : null,
        started_on: day(r),
      });
    },
    () => {
      const l = r.pick(loans);
      if (!l) return;
      const kind = r.pick(['payment', 'charge', 'writeoff'] as const)!;
      const w = kind === 'payment' ? r.pick(wallets) : undefined;
      p.add('loan_entries', { loan_id: l.id, kind, amount_minor: 100 + r.int(10) * 100, wallet_id: w?.id ?? null, occurred_on: day(r) });
    },
    () => {
      const l = r.pick(loans);
      if (l) deleteLoanWithEntries(p.db, l.id, now());
    },
    () => {
      const l = r.pick(loans);
      if (l) p.edit('loans', l.id, { principal_minor: 1000 + r.int(20) * 100 });
    },
    () => stashes.length < 3 && p.add('stashes', { name: `S${r.int(100)}` }),
    () => {
      const s = r.pick(stashes);
      const w = r.pick(wallets);
      if (s && w) p.add('stash_movements', { stash_id: s.id, wallet_id: w.id, kind: r.chance(0.7) ? 'allocate' : 'withdraw', amount_minor: 100 + r.int(10) * 100, occurred_on: day(r) });
    },
    () => {
      // Stage 5: a spending limit, sometimes on one expense category, sometimes for dates.
      if (p.rows('spending_limits').length >= 4) return;
      const cat = r.chance(0.5) ? r.pick(p.rows('categories').filter((c) => c.kind === 'expense' && !c.archived_at)) : undefined;
      const period = r.pick(['day', 'week', 'month', 'year', 'range'] as const)!;
      const [from, to] = [day(r), day(r)].sort();
      p.add('spending_limits', {
        period,
        amount_minor: 500 + r.int(40) * 250,
        category_id: cat?.id ?? null,
        name: r.chance(0.3) ? `L${r.int(9)}` : null,
        starts_on: period === 'range' ? from : null,
        ends_on: period === 'range' ? to : null,
      });
    },
    () => {
      const l = r.pick(p.rows('spending_limits'));
      if (!l) return;
      const roll = r.int(4);
      if (roll === 0) p.edit('spending_limits', l.id, { amount_minor: 500 + r.int(40) * 250 });
      else if (roll === 1) {
        const cat = r.pick(p.rows('categories').filter((c) => c.kind === 'expense' && !c.archived_at));
        p.edit('spending_limits', l.id, { category_id: r.chance(0.5) && cat ? cat.id : null });
      } else if (roll === 2) {
        const period = r.pick(['day', 'week', 'month', 'year', 'range'] as const)!;
        const [from, to] = [day(r), day(r)].sort();
        p.edit('spending_limits', l.id, { period, starts_on: period === 'range' ? from : null, ends_on: period === 'range' ? to : null });
      } else p.edit('spending_limits', l.id, { name: r.chance(0.5) ? `M${r.int(9)}` : null });
    },
    () => {
      const l = r.pick(p.rows('spending_limits'));
      if (l) p.remove('spending_limits', l.id);
    },
    () => {
      const cats = p.rows('categories').filter((c) => !c.archived_at);
      const c = r.pick(cats);
      if (!c || cats.length < 6) return;
      const target = r.chance(0.5) ? r.pick(cats.filter((x) => x.kind === c.kind && x.id !== c.id)) : undefined;
      deleteCategoryWithMove(p.db, c.id, target?.id ?? null, now());
    },
  ];
  try {
    actions[r.int(actions.length)]!();
  } catch (e) {
    if (!(e instanceof SaveError)) throw e;
  }
}

/** Stage 5: what the runs really did with costs and limits (each must happen). */
const exercised = { costs: 0, limits: 0, limitsDeleted: 0 };

/** Sync issues met over all runs, by reason (the simulation must really make some). */
const issues = new Map<string, number>();

function resolveAll(p: Phone, r: Rng | null): void {
  for (const c of p.conflicts()) {
    issues.set(c.reason, (issues.get(c.reason) ?? 0) + 1);
    try {
      resolveConflict(p.db, c.id, r && r.chance(0.5) ? 'mine' : 'theirs', now());
    } catch (e) {
      if (!(e instanceof SaveError)) throw e;
      resolveConflict(p.db, c.id, 'theirs', now());
    }
  }
}

const snapshot = (p: Phone, e: Entity) =>
  p
    .rows(e, false)
    .map((row) => wireOf(e, row))
    .sort((x, y) => x.id.localeCompare(y.id));

/** Field-by-field differences between two snapshots, readable in a failure. */
function differences(x: ReturnType<typeof snapshot>, y: ReturnType<typeof snapshot>): string[] {
  const out: string[] = [];
  const ys = new Map(y.map((row) => [row.id, row]));
  const xs = new Map(x.map((row) => [row.id, row]));
  for (const row of x) {
    const other = ys.get(row.id);
    if (!other) out.push(`${row.id}: only here`);
    else for (const k of Object.keys(row)) if (row[k] !== other[k]) out.push(`${row.id}.${k}: ${String(row[k])} vs ${String(other[k])}`);
  }
  for (const row of y) if (!xs.has(row.id)) out.push(`${row.id}: missing here`);
  return out;
}

function totals(p: Phone) {
  const input = ledgerInput(p.db);
  return {
    wallets: walletSummaries(input).sort((x, y) => x.wallet_id.localeCompare(y.wallet_id)),
    stashes: [...stashSaved(input)].sort(),
    loans: [...loanOutstanding(input)].sort(),
    limits: limitsView(p.db, TODAY)
      .map((x) => [x.limit.id, x.spent_minor, x.level] as const)
      .sort((x, y) => x[0].localeCompare(y[0])),
  };
}

describe('two phones, random offline edits, then sync both (section 15)', () => {
  // NAMI_SIM_SEEDS=50 runs seeds 1 to 50 instead of the three fixed ones (a longer local check).
  const extra = Number(process.env.NAMI_SIM_SEEDS ?? 0);
  const seeds = extra > 0 ? Array.from({ length: extra }, (_, i) => i + 1) : [7, 2026, 31337];
  for (const seed of seeds) {
    it(`seed ${seed}: both phones equal the server and every total matches`, async () => {
      const r = rng(seed);
      const mail = `sim${seed}@nami.local`;
      const a = await Phone.signIn(server, mail);
      a.add('wallets', wallet('Cash', 50000));
      a.add('wallets', wallet('Bank', 90000));
      await a.sync();
      const b = await Phone.signIn(server, mail);
      await b.sync();
      const phones = [a, b];
      for (let step = 0; step < 250; step++) {
        const p = r.pick(phones)!;
        const roll = r.next();
        if (roll < 0.08) p.online = !p.online;
        else if (roll < 0.2) await p.sync();
        else if (roll < 0.24) resolveAll(p, r);
        else act(p, r);
      }

      // Settle: both online, open issues answered, synced until nothing is left.
      for (const p of phones) p.online = true;
      for (let round = 0; round < 8; round++) {
        for (const p of phones) {
          resolveAll(p, round < 2 ? r : null);
          await p.sync();
        }
        if (phones.every((p) => p.outbox().length === 0 && p.conflicts().length === 0)) break;
      }
      for (const p of phones) await p.sync();
      for (const p of phones) {
        expect(p.outbox(), 'outbox').toHaveLength(0);
        expect(p.conflicts(), 'conflicts').toHaveLength(0);
        expect(p.engine.status.problem).toBeNull();
      }

      const c = await Phone.signIn(server, mail);
      await c.sync();
      for (const e of ENTITIES) {
        expect(differences(snapshot(a, e), snapshot(c, e)), `${e} on phone A`).toEqual([]);
        expect(differences(snapshot(b, e), snapshot(c, e)), `${e} on phone B`).toEqual([]);
      }
      expect(totals(a)).toEqual(totals(c));
      expect(totals(b)).toEqual(totals(c));
      expect(c.rows('transactions', false).length).toBeGreaterThan(0);

      // The API's own SQL totals agree with the phones' ledger.
      const api = (await (await server.app.request('/api/wallets', { headers: { Authorization: `Bearer ${c.token}` } })).json()) as {
        wallets: Array<{ id: string; balance_minor: number; stashed_minor: number }>;
      };
      const byId = new Map(totals(c).wallets.map((w) => [w.wallet_id, w]));
      for (const w of api.wallets) {
        expect(byId.get(w.id), `wallet ${w.id}`).toMatchObject({ balance_minor: w.balance_minor, stashed_minor: w.stashed_minor });
      }
      // Stage 5: the API counts the same spending for every limit.
      const limits = (await (await server.app.request(`/api/spending-limits?today=${TODAY}`, { headers: { Authorization: `Bearer ${c.token}` } })).json()) as {
        limits: Array<{ id: string; spent_minor: number }>;
      };
      expect(limits.limits.map((l) => [l.id, l.spent_minor]).sort((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual(
        totals(c).limits.map(([id, spent]) => [id, spent]),
      );
      exercised.costs += c.rows('transactions').filter((t) => Number(t.cost_minor) > 0).length;
      exercised.limits += c.rows('spending_limits', false).length;
      exercised.limitsDeleted += c.rows('spending_limits', false).filter((l) => l.deleted_at).length;
    });
  }

  it('the runs above really set costs and created and deleted spending limits (stage 5)', () => {
    expect(exercised.costs, JSON.stringify(exercised)).toBeGreaterThan(0);
    expect(exercised.limits, JSON.stringify(exercised)).toBeGreaterThan(0);
    expect(exercised.limitsDeleted, JSON.stringify(exercised)).toBeGreaterThan(0);
  });

  it('the runs above really met sync issues', () => {
    const total = [...issues.values()].reduce((x, y) => x + y, 0);
    expect(total, JSON.stringify(Object.fromEntries(issues))).toBeGreaterThan(3);
  });
});
