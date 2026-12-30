// Garp's stage 3 review (docs/reviews/garp-stage3.md): M1, S1 and S2, each
// against the real API in-process (in-memory PGlite, no port) and the
// in-memory test SQLite. Each test fails on the code before the fix.
import { transactionToForm, transactionValues } from '@nami/shared/forms';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import type { LocalRow } from '../src/db/types';
import { deleteCategoryWithMove } from '../src/repo/actions';
import { updateLocal } from '../src/repo/outbox';
import { PhoneSession } from '../src/state/session';
import type { FetchLike } from '../src/sync/api';
import { Phone, inProcessFetch, now, wallet } from './phone';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
const email = () => `review3-${++n}@nami.local`;

/** One user with two phones, both synced, sharing one expense T of 100.00 with note "lunch". */
async function pair() {
  const mail = email();
  const a = await Phone.signIn(server, mail);
  const w = a.add('wallets', wallet('Cash', 100000));
  const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 10000, occurred_on: '2026-12-21', note: 'lunch' });
  await a.sync();
  const b = await Phone.signIn(server, mail);
  await b.sync();
  return { a, b, w, t, mail };
}

/** What the transaction sheet saves: the whole form built from the row it opened with, with the user's edits. */
function sheetValues(opened: LocalRow, edits: Record<string, string>): Record<string, unknown> {
  const form = { ...transactionToForm(opened as unknown as Parameters<typeof transactionToForm>[0]), ...edits };
  const r = transactionValues(form);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.values;
}

describe('M1: an edit sheet opened before a sync', () => {
  it('sends only what the user changed; the other device\'s change pulled meanwhile stays, with no conflict', async () => {
    const { a, b, t } = await pair();
    const opened = a.row('transactions', t)!; // the sheet opens on 100.00
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync(); // a sync while the sheet is open pulls 130.00
    expect(a.row('transactions', t)!.amount_minor).toBe(13000);

    // The user only edits the note; the form still holds 100.00.
    updateLocal(a.db, 'transactions', t, sheetValues(opened, { note: 'receipt checked' }), now(), opened);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 13000, note: 'receipt checked' });
    expect(a.outbox().map((e) => [e.fields, e.expect])).toEqual([[['note'], { note: 'lunch' }]]);
    await a.sync();
    await b.sync();
    expect(a.conflicts()).toHaveLength(0);
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 13000, note: 'receipt checked' });
  });

  it('a field changed in the form and on the other device: the server answers edit_edit (a sync issue, nothing lost)', async () => {
    const { a, b, t } = await pair();
    const opened = a.row('transactions', t)!;
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    updateLocal(a.db, 'transactions', t, sheetValues(opened, { amount: '120.00' }), now(), opened);
    // 2026-12-28: the amount's group (the items, none here) goes out with it.
    expect(a.outbox()[0]).toMatchObject({ fields: ['amount_minor', 'items'], expect: { amount_minor: 10000, items: null } });
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['amount_minor'], mine: { amount_minor: 12000 }, theirs: { amount_minor: 13000 } });
    await b.sync();
    expect(b.row('transactions', t)!.amount_minor).toBe(13000); // not overwritten without a choice
  });
});

describe('M1, linked fields: a sheet that changes the kind or a wallet sends the linked fields as it shows them', () => {
  it('another device moved the expense to W2; the stale sheet makes it a transfer to W2: saved, then edit_edit (not a refused save)', async () => {
    const { a, b, w, t } = await pair();
    const w2 = a.add('wallets', wallet('W2', 5000));
    await a.sync();
    await b.sync();
    const opened = a.row('transactions', t)!; // the sheet opens: an expense from Cash
    b.edit('transactions', t, { wallet_id: w2 });
    await b.sync();
    await a.sync(); // pulled while the sheet is open: the expense is now from W2
    const values = sheetValues(opened, { kind: 'transfer', to_wallet_id: w2, category_id: '' });
    expect(() => updateLocal(a.db, 'transactions', t, values, now(), opened)).not.toThrow();
    expect(a.row('transactions', t)).toMatchObject({ kind: 'transfer', wallet_id: w, to_wallet_id: w2 }); // what the sheet showed
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', theirs: { wallet_id: w2, kind: 'expense' } });
    expect(c!.fields).toContain('wallet_id');
  });
});

describe('S1: a link to a new parent never goes out ahead of that parent\'s create', () => {
  it('Garp\'s case: note edit, new category B, delete A moving into B, one sync: A deleted, T in B, no sync issue', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 100000));
    const catA = a.add('categories', { name: 'Old', kind: 'expense' });
    const t = a.add('transactions', { kind: 'expense', wallet_id: w, category_id: catA, amount_minor: 500, occurred_on: '2026-12-22' });
    await a.sync();

    a.edit('transactions', t, { note: 'lunch' }); // outbox 1: update T
    const catB = a.add('categories', { name: 'New', kind: 'expense' }); // outbox 2: create B
    deleteCategoryWithMove(a.db, catA, catB, now()); // T's move folds into outbox 1; outbox 3: delete A
    expect(a.outbox().map((e) => `${e.entity}:${e.op}`)).toEqual(['transactions:update', 'categories:create', 'categories:delete']);
    await a.sync();
    expect(a.conflicts()).toHaveLength(0);
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('categories', catA)!.deleted_at).not.toBeNull();

    const b = await Phone.signIn(server, mail);
    await b.sync();
    expect(b.row('transactions', t)).toMatchObject({ category_id: catB, note: 'lunch' });
    expect(b.row('categories', catA)!.deleted_at).not.toBeNull();
  });

  it('an unsent expense moved to a wallet added after it goes up in the same sync, not deferred', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w1 = a.add('wallets', wallet('W1', 100000));
    await a.sync();
    const t = a.add('transactions', { kind: 'expense', wallet_id: w1, amount_minor: 700, occurred_on: '2026-12-22' });
    const w2 = a.add('wallets', wallet('W2', 5000));
    a.edit('transactions', t, { wallet_id: w2 }); // folded into the unsent create
    expect(a.outbox().map((e) => `${e.entity}:${e.op}`)).toEqual(['transactions:create', 'wallets:create']);
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    const b = await Phone.signIn(server, mail);
    await b.sync();
    expect(b.row('transactions', t)!.wallet_id).toBe(w2);
  });
});

describe('S2: a stopped session (sign-out, another user, a new address) ends for good', () => {
  it('sends nothing more, drops a late answer, signs nobody out; the next session replays the change', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 100));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const seen: Array<{ path: string; auth: string | null }> = [];
    const slowPush: FetchLike = async (url, init) => {
      seen.push({ path: new URL(url).pathname, auth: new Headers(init?.headers).get('authorization') });
      if (url.includes('/sync/push')) await gate; // the push is on its way when the user signs out
      return inProcessFetch(server)(url, init);
    };
    let expired = 0;
    const old = new PhoneSession({ db: a.db, baseUrl: 'http://192.168.1.20:8787', token: a.token, platform: 'android', onExpired: () => expired++, fetch: slowPush });
    const running = old.engine.sync({ force: true });
    for (let i = 0; i < 100 && seen.length === 0; i++) await new Promise((r) => setTimeout(r, 1));
    expect(seen.map((s) => s.path)).toEqual(['/sync/push']);

    old.stop(); // sign-out
    release();
    await running;
    await old.engine.sync({ force: true }); // nothing starts any more
    expect(seen.map((s) => s.path)).toEqual(['/sync/push']); // no pull, no request without a token
    expect(seen.every((s) => s.auth === `Bearer ${a.token}`)).toBe(true);
    expect(expired).toBe(0); // no "sign-in expired" after a sign-out
    expect(a.outbox()).toMatchObject([{ row_id: w, op: 'create', attempts: 1 }]); // the late answer was dropped

    // Signed in again: the new session sends the same frozen change (a replay), once.
    const next = new PhoneSession({ db: a.db, baseUrl: 'http://192.168.1.20:8787', token: a.token, platform: 'android', onExpired: () => expired++, fetch: inProcessFetch(server) });
    await next.engine.sync({ force: true });
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('wallets', w)!.sync_status).toBe('synced');
    const b = await Phone.signIn(server, mail);
    await b.sync();
    expect(b.rows('wallets').filter((x) => x.id === w)).toHaveLength(1);
    expect(expired).toBe(0);
  });
});

describe('RN1 (re-check): a two-level chain of new parents goes up in order', () => {
  it('a loan entry moved to a new loan on a new wallet: wallet, loan and entry go up in one sync', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w1 = a.add('wallets', wallet('W1', 100000));
    const l1 = a.add('loans', { direction: 'lent', counterparty_name: 'Ana', principal_minor: 5000, wallet_id: w1, started_on: '2026-12-20' });
    const e = a.add('loan_entries', { loan_id: l1, kind: 'charge', amount_minor: 100, occurred_on: '2026-12-21' });
    await a.sync();

    a.edit('loan_entries', e, { note: 'fee' }); // outbox 1: update E
    const w2 = a.add('wallets', wallet('W2', 50000)); // outbox 2: create W2
    const l2 = a.add('loans', { direction: 'lent', counterparty_name: 'Ben', principal_minor: 3000, wallet_id: w2, started_on: '2026-12-21' }); // outbox 3
    a.edit('loan_entries', e, { loan_id: l2 }); // folds into outbox 1
    expect(a.outbox().map((x) => `${x.entity}:${x.op}`)).toEqual(['loan_entries:update', 'wallets:create', 'loans:create']);
    await a.sync();
    expect(a.conflicts()).toHaveLength(0);
    expect(a.outbox()).toHaveLength(0);
    const b = await Phone.signIn(server, mail);
    await b.sync();
    expect(b.row('loan_entries', e)).toMatchObject({ loan_id: l2, note: 'fee' });
    expect(b.row('loans', l2)!.wallet_id).toBe(w2);
  });
});
