// Balances come from the SQL views; they must equal the shared ledger.ts
// formulas (02-schema.md, section 6), in any order of entries.
import {
  buildCreate,
  buildDelete,
  loanOutstanding,
  stashSaved,
  walletSummaries,
  type LedgerInput,
  type MutationBody,
  type ServerRow,
} from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, create, later, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

/** Small fixed pseudo-random generator, so a failing run can be repeated. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function randomLedger(seed: number) {
  const rand = rng(seed);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)]!;
  const amount = () => 1 + Math.floor(rand() * 500000);
  const user = await signIn(server);
  const d = new Device(server, user);
  const u = user.userId;

  const wallets: ServerRow[] = [];
  for (const kind of ['cash', 'bank', 'ewallet', 'credit']) {
    wallets.push(await create(d, 'wallets', rows.wallet(u, { name: kind, kind, opening_balance_minor: Math.floor(rand() * 2000000) - 500000 })));
  }
  const exp = await create(d, 'categories', rows.category(u, { kind: 'expense' }));
  const inc = await create(d, 'categories', rows.category(u, { name: 'Pay', kind: 'income' }));
  const stashes = [await create(d, 'stashes', rows.stash(u)), await create(d, 'stashes', rows.stash(u, { name: 'Trip' }))];
  const loans = [
    await create(d, 'loans', rows.loan(u, { direction: 'lent', wallet_id: pick(wallets).id, principal_minor: amount() })),
    await create(d, 'loans', rows.loan(u, { direction: 'borrowed', wallet_id: pick(wallets).id, principal_minor: amount() })),
    await create(d, 'loans', rows.loan(u, { direction: 'lent', wallet_id: null, principal_minor: amount() })),
  ];

  const batch: MutationBody[] = [];
  for (let i = 0; i < 60; i++) {
    const r = rand();
    if (r < 0.35) {
      batch.push(buildCreate('transactions', rows.transaction(u, pick(wallets).id, { kind: 'expense', category_id: pick([exp.id, null]), amount_minor: amount() })));
    } else if (r < 0.55) {
      batch.push(buildCreate('transactions', rows.transaction(u, pick(wallets).id, { kind: 'income', category_id: pick([inc.id, null]), amount_minor: amount() })));
    } else if (r < 0.7) {
      const [a, b] = [...wallets].sort(() => rand() - 0.5);
      batch.push(buildCreate('transactions', rows.transaction(u, a!.id, { kind: 'transfer', to_wallet_id: b!.id, amount_minor: amount() })));
    } else if (r < 0.85) {
      batch.push(buildCreate('stash_movements', rows.stashMovement(u, pick(stashes).id, pick(wallets).id, { kind: pick(['allocate', 'withdraw']), amount_minor: amount() })));
    } else {
      const kind = pick(['payment', 'charge', 'writeoff']);
      batch.push(buildCreate('loan_entries', rows.loanEntry(u, pick(loans).id, { kind, amount_minor: amount(), wallet_id: kind === 'payment' ? pick([...wallets.map((w) => w.id), null]) : null })));
    }
  }
  const results = await d.pushOk(...batch);
  expect(results.every((r) => r.status === 'applied'), JSON.stringify(results.find((r) => r.status !== 'applied'))).toBe(true);

  // Delete a few entries, and one whole stash.
  for (const r of results.filter((_, i) => i % 7 === 0)) {
    expect((await d.pushOne(buildDelete(batch[results.indexOf(r)]!.entity, r.row!, later()))).status).toBe('applied');
  }
  // A stash with live movements is not deleted on its own (rule 9): its movements go first, in the same push.
  const moves = (await d.get(`/api/stashes/${stashes[1]!.id}/movements`)).body.movements as ServerRow[];
  const gone = await d.pushOk(...moves.map((m) => buildDelete('stash_movements', m, later())), buildDelete('stashes', stashes[1]!, later()));
  expect(gone.every((r) => r.status === 'applied')).toBe(true);
  return d;
}

/** The same rows as the server has them, in the given order. */
async function ledgerFromPull(d: Device, shuffle: (a: ServerRow[]) => ServerRow[]): Promise<LedgerInput> {
  const all = await d.pullAll();
  const of = (e: string) => shuffle(all.changes.filter((c) => c.entity === e).map((c) => c.row));
  return {
    wallets: of('wallets'),
    transactions: of('transactions'),
    loans: of('loans'),
    loan_entries: of('loan_entries'),
    stashes: of('stashes'),
    stash_movements: of('stash_movements'),
  } as unknown as LedgerInput;
}

describe('views equal the shared ledger formulas', () => {
  for (const seed of [1, 42, 2026]) {
    it(`random ledger, seed ${seed}`, async () => {
      const d = await randomLedger(seed);
      const rand = rng(seed + 1);
      const input = await ledgerFromPull(d, (a) => [...a].sort(() => rand() - 0.5));

      const wallets = (await d.get('/api/wallets')).body.wallets as Array<Record<string, number | string>>;
      const expected = new Map(walletSummaries(input).map((s) => [s.wallet_id, s]));
      expect(wallets).toHaveLength(expected.size);
      for (const w of wallets) {
        const e = expected.get(w.id as string)!;
        expect({ b: w.balance_minor, s: w.stashed_minor, a: w.available_minor }, String(w.name)).toEqual({
          b: e.balance_minor,
          s: e.stashed_minor,
          a: e.available_minor,
        });
      }

      const saved = stashSaved(input);
      const stashes = (await d.get('/api/stashes')).body.stashes as Array<{ id: string; saved_minor: number; by_wallet: unknown[] }>;
      expect(stashes).toHaveLength(1); // the deleted stash is gone
      for (const s of stashes) expect(s.saved_minor).toBe(saved.get(s.id) ?? 0);

      const outstanding = loanOutstanding(input);
      const loans = (await d.get('/api/loans')).body.loans as Array<{ id: string; outstanding_minor: number; settled: boolean }>;
      expect(loans).toHaveLength(3);
      for (const l of loans) {
        expect(l.outstanding_minor).toBe(outstanding.get(l.id));
        expect(l.settled).toBe(l.outstanding_minor <= 0);
      }
    });
  }
});

describe('read endpoints', () => {
  it('stash: earmark inside a wallet (decision D9) changes available, not balance', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const w = await create(d, 'wallets', rows.wallet(user.userId, { opening_balance_minor: 100000 }));
    const s = await create(d, 'stashes', rows.stash(user.userId, { target_minor: 50000 }));
    await create(d, 'stash_movements', rows.stashMovement(user.userId, s.id, w.id, { kind: 'allocate', amount_minor: 30000 }));
    await create(d, 'stash_movements', rows.stashMovement(user.userId, s.id, w.id, { kind: 'withdraw', amount_minor: 5000 }));
    const wallet = (await d.get('/api/wallets')).body.wallets[0];
    expect(wallet).toMatchObject({ balance_minor: 100000, stashed_minor: 25000, available_minor: 75000 });
    const stash = (await d.get('/api/stashes')).body.stashes[0];
    expect(stash).toMatchObject({ id: s.id, saved_minor: 25000, by_wallet: [{ wallet_id: w.id, saved_minor: 25000 }] });
    const movements = (await d.get(`/api/stashes/${s.id}/movements`)).body.movements;
    expect(movements).toHaveLength(2);
  });

  it('transactions: filters by date, wallet (both sides of a transfer), category and kind', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const u = user.userId;
    const a = await create(d, 'wallets', rows.wallet(u, { name: 'A' }));
    const b = await create(d, 'wallets', rows.wallet(u, { name: 'B' }));
    const cat = await create(d, 'categories', rows.category(u));
    const t1 = await create(d, 'transactions', rows.transaction(u, a.id, { occurred_on: '2026-12-01', category_id: cat.id }));
    const t2 = await create(d, 'transactions', rows.transaction(u, b.id, { occurred_on: '2026-12-10', kind: 'income' }));
    const t3 = await create(d, 'transactions', rows.transaction(u, b.id, { occurred_on: '2026-12-20', kind: 'transfer', to_wallet_id: a.id }));
    const ids = async (q: string) => ((await d.get(`/api/transactions${q}`)).body.transactions as ServerRow[]).map((t) => t.id);
    expect(await ids('')).toEqual([t3.id, t2.id, t1.id]);
    expect(await ids('?from=2026-12-05&to=2026-12-15')).toEqual([t2.id]);
    expect(await ids(`?wallet_id=${a.id}`)).toEqual([t3.id, t1.id]);
    expect(await ids(`?category_id=${cat.id}`)).toEqual([t1.id]);
    expect(await ids('?kind=transfer')).toEqual([t3.id]);
    expect(await ids('?limit=1')).toEqual([t3.id]);
    for (const bad of ['?from=12/01/2026', '?wallet_id=x', '?kind=gift', '?limit=0']) {
      expect((await d.get(`/api/transactions${bad}`)).status, bad).toBe(400);
    }
  });

  it('categories by kind; loan entries of one loan; deleted rows are left out', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const u = user.userId;
    const income = (await d.get('/api/categories?kind=income')).body.categories as ServerRow[];
    expect(income.length).toBeGreaterThan(0);
    expect(income.every((c) => c.kind === 'income')).toBe(true);
    const loan = await create(d, 'loans', rows.loan(u));
    const e1 = await create(d, 'loan_entries', rows.loanEntry(u, loan.id));
    const e2 = await create(d, 'loan_entries', rows.loanEntry(u, loan.id, { kind: 'charge', amount_minor: 2000 }));
    await d.pushOne(buildDelete('loan_entries', e1, later()));
    const entries = (await d.get(`/api/loans/${loan.id}/entries`)).body.entries as ServerRow[];
    expect(entries.map((e) => e.id)).toEqual([e2.id]);
    expect((await d.get('/api/loans/not-a-uuid/entries')).status).toBe(400);
  });
});
