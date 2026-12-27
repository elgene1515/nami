// The phone's sync against the real API (in-process, in-memory PGlite, no port):
// push, pull, conflicts and their choices, retries, deferred and refused
// changes, device and dataset errors (03-sync.md, sections 2 to 14).
import { newId, type PullResponse } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { getRow, updateRow } from '../src/db/rows';
import { outbox } from '../src/db/schema';
import { getState, setState } from '../src/db/state';
import { deleteLoanWithEntries } from '../src/repo/actions';
import { createLocal, updateLocal } from '../src/repo/outbox';
import { applyPullPage } from '../src/sync/pull';
import { resolveConflict } from '../src/sync/resolve';
import { ApiError } from '../src/sync/api';
import { SyncEngine } from '../src/sync/engine';
import { Phone, now, wallet } from './phone';
import { openTestDb } from './sqlite-node';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
const email = () => `phone${++n}@nami.local`;

/** One user with two phones, both synced, sharing one expense T of 100.00 with note "lunch". */
async function pair() {
  const mail = email();
  const a = await Phone.signIn(server, mail);
  const w = a.add('wallets', wallet('Cash', 100000));
  const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 10000, occurred_on: '2026-12-21', note: 'lunch' });
  await a.sync();
  const b = await Phone.signIn(server, mail);
  await b.sync();
  return { a, b, w, t };
}

describe('push and pull', () => {
  it('offline saves go up on the next sync; the rows become synced; the other phone gets them', async () => {
    const { a, b, w, t } = await pair();
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('transactions', t)).toMatchObject({ sync_status: 'synced', amount_minor: 10000 });
    expect(a.row('transactions', t)!.synced_seq).toBeGreaterThan(0);
    expect(b.row('wallets', w)).toMatchObject({ name: 'Cash', sync_status: 'synced' });
    expect(b.row('transactions', t)).toMatchObject({ note: 'lunch', amount_minor: 10000 });
    // The default categories: the same 13 rows (same IDs) on both phones, all synced.
    expect(b.rows('categories').map((c) => c.id).sort()).toEqual(a.rows('categories').map((c) => c.id).sort());
    expect(a.rows('categories')).toHaveLength(13);
    expect(a.rows('categories').every((c) => c.sync_status === 'synced' && c.synced_seq !== null)).toBe(true);
    expect(getState(a.db, 'dataset_id')).toBe(server.datasetId);
    expect(getState(a.db, 'last_sync_ok_at')).not.toBeNull();
    expect(a.engine.status).toMatchObject({ running: false, problem: null, pending: 0, conflicts: 0 });
  });

  it('a pull page keeps the fields this phone still has pending, skips revisions it already has, and saves the cursor', async () => {
    const db = await openTestDb();
    const w = createLocal(db, 'wallets', newId(), wallet('Cash'), now());
    db.delete(outbox).run(); // as if its create was confirmed (seq 10)
    updateRow(db, 'wallets', w.id, { synced_seq: 10, sync_status: 'synced' });
    updateLocal(db, 'wallets', w.id, { name: 'Pocket' }, now()); // pending: name
    const serverRow = { ...w, name: 'Wallet', opening_balance_minor: 700, server_seq: 12 };
    const page = (rows: Array<typeof serverRow>, cursor: number): PullResponse => ({
      changes: rows.map((row) => ({ entity: 'wallets', row })),
      cursor,
      has_more: false,
      server_time: now(),
      dataset_id: 'ds-1',
    });
    expect(applyPullPage(db, page([serverRow], 12))).toBe(1);
    expect(getRow(db, 'wallets', w.id)).toMatchObject({ name: 'Pocket', opening_balance_minor: 700, synced_seq: 12, sync_status: 'pending' });
    expect(applyPullPage(db, page([{ ...serverRow, opening_balance_minor: 1, server_seq: 11 }], 13))).toBe(0);
    expect(getRow(db, 'wallets', w.id)!.opening_balance_minor).toBe(700);
    expect(getState(db, 'pull_cursor')).toBe('13');
    expect(getState(db, 'dataset_id')).toBe('ds-1');
  });

  it('paging: a small page size still brings every row', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash'));
    for (let i = 1; i <= 7; i++) a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: i * 100, occurred_on: '2026-12-20' });
    await a.sync();
    const b = await Phone.signIn(server, mail);
    b.engine = new SyncEngine({ db: b.db, api: b.api, platform: 'android', pullLimit: 2 });
    await b.sync();
    expect(b.rows('transactions')).toHaveLength(7);
    expect(b.calls.filter((c) => c === 'GET /sync/pull').length).toBeGreaterThanOrEqual(10);
  });

  it('a save made while a sync runs is sent by that same sync call (it runs once more)', async () => {
    const { a, w } = await pair();
    const running = a.sync();
    const id = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 300, occurred_on: '2026-12-22' });
    const second = a.engine.sync();
    expect(second).toBe(running);
    await running;
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('transactions', id)!.sync_status).toBe('synced');
  });
});

describe('conflicts (section 14, E1 and E2) and their choices', () => {
  it('E1a: different fields on two devices: both edits kept, no conflict', async () => {
    const { a, b, t } = await pair();
    a.edit('transactions', t, { note: 'lunch + coffee' });
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 13000, note: 'lunch + coffee', sync_status: 'synced' });
    expect(a.conflicts()).toHaveLength(0);
  });

  it('E1b: the same field: the later phone gets edit_edit, shows the winner, and "Keep this phone\'s" applies', async () => {
    const { a, b, t } = await pair();
    a.edit('transactions', t, { amount_minor: 12000 });
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['amount_minor'], mine: { amount_minor: 12000 }, theirs: { amount_minor: 13000 } });
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 13000, sync_status: 'conflict' });
    expect(a.outbox()).toHaveLength(0);
    expect(a.engine.status.conflicts).toBe(1);

    resolveConflict(a.db, c!.id, 'mine', now());
    expect(a.row('transactions', t)!.amount_minor).toBe(12000);
    await a.sync();
    await b.sync();
    expect(a.conflicts()).toHaveLength(0);
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 12000, sync_status: 'synced' });
  });

  it('"Keep the other" just closes the conflict', async () => {
    const { a, b, t } = await pair();
    a.edit('transactions', t, { amount_minor: 12000 });
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    resolveConflict(a.db, a.conflicts()[0]!.id, 'theirs', now());
    expect(a.conflicts()).toHaveLength(0);
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 13000, sync_status: 'synced' });
  });

  it('E2a: deleted here, edited there: delete_edited; the row comes back; "Delete anyway" deletes it everywhere', async () => {
    const { a, b, t } = await pair();
    a.remove('transactions', t);
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'delete_edited', fields: ['amount_minor'] });
    expect(a.row('transactions', t)).toMatchObject({ deleted_at: null, amount_minor: 13000 });
    resolveConflict(a.db, c!.id, 'mine', now());
    await a.sync();
    await b.sync();
    expect(a.conflicts()).toHaveLength(0);
    for (const p of [a, b]) expect(p.row('transactions', t)!.deleted_at).not.toBeNull();
  });

  it('E2b: deleted there, edited here: edit_deleted; "Restore with my changes" brings it back with the edit', async () => {
    const { a, b, t } = await pair();
    b.remove('transactions', t);
    a.edit('transactions', t, { amount_minor: 12000 });
    await b.sync();
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_deleted', mine: { amount_minor: 12000 } });
    expect(a.row('transactions', t)!.deleted_at).not.toBeNull();
    resolveConflict(a.db, c!.id, 'mine', now());
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ deleted_at: null, amount_minor: 12000 });
  });

  it('E2c: both delete: no conflict', async () => {
    const { a, b, t } = await pair();
    a.remove('transactions', t);
    b.remove('transactions', t);
    await b.sync();
    await a.sync();
    expect(a.conflicts()).toHaveLength(0);
    expect(a.row('transactions', t)!.deleted_at).not.toBeNull();
  });

  it('rule 9: a wallet deleted here while the other phone added a transaction: has_children; "Archive it instead"', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Spare'));
    await a.sync();
    const b = await Phone.signIn(server, mail);
    await b.sync();
    b.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 100, occurred_on: '2026-12-22' });
    a.remove('wallets', w);
    await b.sync();
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'has_children' });
    expect(c!.message).toMatch(/still has 1/);
    expect(a.row('wallets', w)!.deleted_at).toBeNull();
    resolveConflict(a.db, c!.id, 'mine', now());
    await a.sync();
    await b.sync();
    expect(b.row('wallets', w)!.archived_at).not.toBeNull();
  });
});

describe('retries, deferred and refused changes', () => {
  it('E3: the answer is lost; the retry is the same frozen change (replayed); a later edit goes after it; one row', async () => {
    const { a, b, w } = await pair();
    const e = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 25000, occurred_on: '2026-12-22' });
    a.loseNextPushAnswer = true;
    await a.sync();
    expect(a.engine.status.problem?.kind).toBe('offline');
    expect(a.outbox()[0]).toMatchObject({ op: 'create', attempts: 1 });
    a.edit('transactions', e, { note: 'dinner' });
    expect(a.outbox()).toHaveLength(2);
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    await b.sync();
    expect(b.rows('transactions').filter((r) => r.id === e)).toHaveLength(1);
    expect(b.row('transactions', e)).toMatchObject({ note: 'dinner', amount_minor: 25000 });
  });

  it('a loan deleted after an entry whose create is unconfirmed: the entry goes first, no false "still has entries"', async () => {
    const { a, b, w } = await pair();
    const loan = a.add('loans', { direction: 'lent', counterparty_name: 'Friend', principal_minor: 5000, wallet_id: w, started_on: '2026-12-20' });
    await a.sync();
    const e = a.add('loan_entries', { loan_id: loan, kind: 'charge', amount_minor: 100, occurred_on: '2026-12-21' });
    a.online = false;
    await a.sync(); // the entry's create is frozen; no answer came
    a.online = true;
    expect(a.outbox()[0]).toMatchObject({ row_id: e, op: 'create', attempts: 1 });
    expect(deleteLoanWithEntries(a.db, loan, now())).toBe(1);
    await a.sync();
    expect(a.conflicts()).toHaveLength(0);
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('loans', loan)!.deleted_at).not.toBeNull();
    await b.sync();
    expect(b.row('loans', loan)!.deleted_at).not.toBeNull();
    expect(b.row('loan_entries', e)!.deleted_at).not.toBeNull();
  });

  it('a change whose parent the server does not have yet is deferred, then goes once the parent arrives', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const b = await Phone.signIn(server, mail);
    const walletId = newId();
    b.add('wallets', { id: walletId, ...wallet('From B') }); // not synced yet
    const t = a.add('transactions', { kind: 'expense', wallet_id: walletId, amount_minor: 100, occurred_on: '2026-12-22' });
    await a.sync();
    expect(a.outbox()[0]).toMatchObject({ row_id: t, state: 'deferred' });
    expect(a.outbox()[0]!.last_error).toMatch(/parent_missing/);
    expect(a.engine.status.problem).toBeNull();
    await b.sync();
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('wallets', walletId)).toMatchObject({ name: 'From B' });
  });

  it('a refused update: the reason is kept, the row shows the server version; "Discard" closes it', async () => {
    const { a, t } = await pair();
    const income = a.rows('categories').find((c) => c.kind === 'income')!;
    a.edit('transactions', t, { category_id: income.id }); // an expense in an income category
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'rejected', mine: { category_id: income.id } });
    expect(c!.message).toMatch(/is for income, not expense/);
    expect(a.row('transactions', t)).toMatchObject({ category_id: null, sync_status: 'conflict' });
    resolveConflict(a.db, c!.id, 'theirs', now());
    expect(a.row('transactions', t)).toMatchObject({ category_id: null, sync_status: 'synced' });
    expect(a.outbox()).toHaveLength(0);
  });

  it('a refused create takes its children into the same conflict; "Discard" removes them all', async () => {
    const other = await Phone.signIn(server, email());
    const taken = other.add('wallets', wallet('Not yours'));
    await other.sync();
    const a = await Phone.signIn(server, email());
    a.add('wallets', { id: taken, ...wallet('Mine') }); // the ID belongs to another user
    const t = a.add('transactions', { kind: 'expense', wallet_id: taken, amount_minor: 100, occurred_on: '2026-12-22' });
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'rejected', row_id: taken, theirs: null });
    expect(c!.entries.map((e) => `${e.entity}:${e.op}`)).toEqual(['wallets:create', 'transactions:create']);
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('transactions', t)!.sync_status).toBe('conflict');
    // An edit of a held row is not queued (the create will send the row as it is).
    a.edit('transactions', t, { note: 'fixed' });
    expect(a.outbox()).toHaveLength(0);
    resolveConflict(a.db, c!.id, 'theirs', now());
    expect(a.row('wallets', taken)).toBeUndefined();
    expect(a.row('transactions', t)).toBeUndefined();
    expect(a.conflicts()).toHaveLength(0);
  });

  it('nothing new can be linked to a refused create until the issue is resolved', async () => {
    const other = await Phone.signIn(server, email());
    const taken = other.add('wallets', wallet('Not yours'));
    await other.sync();
    const a = await Phone.signIn(server, email());
    const cash = a.add('wallets', wallet('Cash'));
    const t = a.add('transactions', { kind: 'expense', wallet_id: cash, amount_minor: 100, occurred_on: '2026-12-22' });
    a.add('wallets', { id: taken, ...wallet('Mine') }); // refused: the ID belongs to another user
    await a.sync();
    expect(a.conflicts()).toHaveLength(1);
    expect(() => a.add('transactions', { kind: 'expense', wallet_id: taken, amount_minor: 50, occurred_on: '2026-12-22' })).toThrow(/server refused/);
    expect(() => a.edit('transactions', t, { wallet_id: taken })).toThrow(/server refused/);
    expect(a.row('transactions', t)!.wallet_id).toBe(cash);
    expect(a.outbox()).toHaveLength(0);
    resolveConflict(a.db, a.conflicts()[0]!.id, 'theirs', now());
    expect(a.row('wallets', taken)).toBeUndefined();
    expect(a.rows('transactions').map((r) => r.wallet_id)).toEqual([cash]);
  });

  it('"Try again" on a refused create queues the held rows again, parent first', async () => {
    const other = await Phone.signIn(server, email());
    const taken = other.add('wallets', wallet('Not yours'));
    await other.sync();
    const a = await Phone.signIn(server, email());
    a.add('wallets', { id: taken, ...wallet('Mine') });
    a.add('transactions', { kind: 'expense', wallet_id: taken, amount_minor: 100, occurred_on: '2026-12-22' });
    await a.sync();
    resolveConflict(a.db, a.conflicts()[0]!.id, 'mine', now());
    expect(a.outbox().map((e) => `${e.entity}:${e.op}`)).toEqual(['wallets:create', 'transactions:create']);
    await a.sync();
    expect(a.conflicts()).toHaveLength(1); // still refused: the ID is someone else's
  });
});

describe('device, dataset and server errors (section 13)', () => {
  it('403: the device ID belongs to another user: a new one is made and the push goes through', async () => {
    const other = await Phone.signIn(server, email());
    await other.sync();
    const a = await Phone.signIn(server, email());
    setState(a.db, 'device_id', getState(other.db, 'device_id')!);
    a.add('wallets', wallet('Cash'));
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    expect(getState(a.db, 'device_id')).not.toBe(getState(other.db, 'device_id'));
  });

  it('401: sync stops and asks to sign in again; the outbox stays', async () => {
    const a = await Phone.signIn(server, email());
    let told = 0;
    a.engine = new SyncEngine({ db: a.db, api: a.api, platform: 'android', onSignedOut: () => told++ });
    a.add('wallets', wallet('Cash'));
    a.token = 'not-a-token';
    await a.sync();
    expect(told).toBe(1);
    expect(a.engine.status.problem?.kind).toBe('signed_out');
    expect(a.outbox()).toHaveLength(1);
    const calls = a.calls.length;
    await a.engine.sync(); // not forced: waits for the sign-in
    expect(a.calls.length).toBe(calls);
  });

  it('no network: back-off (5 s first), a normal sync waits, the Sync button tries at once', async () => {
    const a = await Phone.signIn(server, email());
    let clock = 0;
    const waits: number[] = [];
    a.engine = new SyncEngine({ db: a.db, api: a.api, platform: 'android', elapsed: () => clock, random: () => 0.5, onRetry: (ms) => waits.push(ms) });
    a.add('wallets', wallet('Cash'));
    a.online = false;
    await a.engine.sync();
    await a.engine.sync({ force: true });
    expect(waits).toEqual([5000, 15000]);
    expect(a.engine.status.problem?.kind).toBe('offline');
    a.online = true;
    clock = 1000;
    await a.engine.sync(); // still inside the wait
    expect(a.outbox()).toHaveLength(1);
    clock = 20_000;
    await a.engine.sync();
    expect(a.outbox()).toHaveLength(0);
    expect(a.engine.status).toMatchObject({ problem: null, retryAt: null });
  });

  it('426 and server_too_old: sync waits, saving keeps working', async () => {
    for (const code of ['upgrade_required', 'server_too_old'] as const) {
      const db = await openTestDb();
      let calls = 0;
      const api = {
        push: async () => {
          calls++;
          throw new ApiError(code === 'upgrade_required' ? 426 : 409, code, 'no');
        },
        pull: async () => {
          throw new Error('not reached');
        },
      };
      const engine = new SyncEngine({ db, api, platform: 'android' });
      createLocal(db, 'wallets', newId(), wallet('Cash'), now());
      await engine.sync();
      await engine.sync();
      expect(calls).toBe(1);
      expect(engine.status.problem?.kind).toBe(code);
      expect(engine.blockedOn).toBe(code);
    }
  });

  it('409 resync_required with an empty outbox: downloads everything again on its own', async () => {
    const { a, t } = await pair();
    setState(a.db, 'pull_cursor', '999999');
    await a.sync();
    expect(a.engine.status.problem).toBeNull();
    expect(a.row('transactions', t)).toMatchObject({ note: 'lunch', sync_status: 'synced' });
    expect(Number(getState(a.db, 'pull_cursor'))).toBeLessThan(999999);
  });

  it('409 resync_required downloads fresh on its own: the status forgets the last full sync at once, even if the next page fails', async () => {
    const db = await openTestDb();
    setState(db, 'last_sync_ok_at', '2026-12-25T08:00:00.000Z');
    let pulls = 0;
    const api = {
      push: async () => {
        throw new Error('not reached: nothing to send');
      },
      pull: async () => {
        pulls++;
        if (pulls === 1) throw new ApiError(409, 'resync_required', 'start again');
        throw new ApiError(0, 'offline', 'No connection');
      },
    };
    const engine = new SyncEngine({ db, api, platform: 'android', random: () => 0.5 });
    expect(engine.status.lastOkAt).toBe('2026-12-25T08:00:00.000Z');
    await engine.sync();
    expect(pulls).toBe(2);
    expect(engine.status).toMatchObject({ running: false, lastOkAt: null });
    expect(engine.status.problem?.kind).toBe('offline');
    expect(getState(db, 'last_sync_ok_at')).toBeNull();
    engine.stop();
  });

  it('409 resync_required with an open sync issue: nothing is wiped; once it is resolved, Sync now sends it and downloads fresh', async () => {
    const { a, b, t } = await pair();
    a.edit('transactions', t, { amount_minor: 12000 });
    b.edit('transactions', t, { amount_minor: 13000 });
    await b.sync();
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', mine: { amount_minor: 12000 } });
    setState(a.db, 'pull_cursor', '999999');
    await a.sync();
    expect(a.engine.status.problem?.kind).toBe('resync_required');
    expect(a.conflicts()).toHaveLength(1); // the held edit is still there
    expect(a.row('transactions', t)).toBeDefined();
    const calls = a.calls.length;
    await a.engine.sync(); // a normal sync waits for the user
    expect(a.calls.length).toBe(calls);

    resolveConflict(a.db, c!.id, 'mine', now());
    await a.sync(); // the Sync button: sends the kept edit, then downloads fresh on its own
    expect(a.engine.status.problem).toBeNull();
    expect(getState(a.db, 'blocked')).toBeNull();
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 12000, sync_status: 'synced' });
    await b.sync();
    expect(b.row('transactions', t)!.amount_minor).toBe(12000);
  });

  it('"Upload this phone\'s data" keeps this phone\'s changes to the default categories (the new server has the defaults)', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const [c1, c2, c3] = a.rows('categories').map((c) => c.id).sort();
    a.edit('categories', c1!, { name: 'Renamed here' });
    a.edit('categories', c2!, { archived_at: now() });
    a.remove('categories', c3!);
    await a.sync();
    const fresh = await startTestServer();
    try {
      await a.connect(fresh, mail); // the new server made this user's default categories at sign-in
      await a.sync();
      expect(a.engine.status.problem?.kind).toBe('dataset_changed');
      await a.engine.uploadThisPhone();
      expect(a.engine.status.problem).toBeNull();
      expect(a.conflicts()).toHaveLength(0);
      expect(a.outbox()).toHaveLength(0);
      expect(a.row('categories', c1!)!.name).toBe('Renamed here');
      expect(a.row('categories', c2!)!.archived_at).not.toBeNull();
      expect(a.row('categories', c3!)!.deleted_at).not.toBeNull();
      const b = await Phone.signIn(fresh, mail);
      await b.sync();
      expect(b.row('categories', c1!)!.name).toBe('Renamed here');
      expect(b.row('categories', c2!)!.archived_at).not.toBeNull();
      expect(b.row('categories', c3!)!.deleted_at).not.toBeNull();
      expect(b.rows('categories')).toHaveLength(12);
    } finally {
      await fresh.close();
    }
  });

  it('409 dataset_changed: sync stops for the choice; "Upload this phone\'s data" fills the new server', async () => {
    const mail = email();
    const { a, t, w } = await (async () => {
      const p = await Phone.signIn(server, mail);
      const wid = p.add('wallets', wallet('Cash', 5000));
      const tid = p.add('transactions', { kind: 'expense', wallet_id: wid, amount_minor: 700, occurred_on: '2026-12-21' });
      await p.sync();
      return { a: p, t: tid, w: wid };
    })();
    const fresh = await startTestServer();
    try {
      await a.connect(fresh, mail); // the API now runs on a new, empty database
      a.add('transactions', { kind: 'income', wallet_id: w, amount_minor: 50, occurred_on: '2026-12-22' });
      await a.sync();
      expect(a.engine.status.problem?.kind).toBe('dataset_changed');
      expect(getState(a.db, 'blocked')).toBe('dataset_changed');
      const calls = a.calls.length;
      await a.engine.sync({ force: true }); // waits for the choice, even when forced
      expect(a.calls.length).toBe(calls);

      await a.engine.uploadThisPhone();
      expect(a.engine.status.problem).toBeNull();
      expect(getState(a.db, 'dataset_id')).toBe(fresh.datasetId);
      const b = await Phone.signIn(fresh, mail);
      await b.sync();
      expect(b.row('transactions', t)).toMatchObject({ amount_minor: 700 });
      expect(b.rows('transactions')).toHaveLength(2);
      expect(b.rows('categories')).toHaveLength(13);
    } finally {
      await fresh.close();
    }
  });

  it('409 dataset_changed: "Download fresh" wipes this phone and pulls the new server', async () => {
    const { a, t } = await pair();
    const mail = (await a.api.me()).user.email;
    const fresh = await startTestServer();
    try {
      await a.connect(fresh, mail);
      await a.sync();
      expect(a.engine.status.problem?.kind).toBe('dataset_changed');
      await a.engine.downloadFresh();
      expect(a.row('transactions', t)).toBeUndefined();
      expect(a.rows('categories')).toHaveLength(13);
      expect(getState(a.db, 'dataset_id')).toBe(fresh.datasetId);
      expect(a.engine.status.problem).toBeNull();
    } finally {
      await fresh.close();
    }
  });
});
