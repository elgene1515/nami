// The worked examples of 03-sync.md, section 14, end to end through the API.
// "Phone" and "web" are two devices of the same user.
import { buildCreate, buildDelete, buildRestore, buildUpdate, type ServerRow } from '@nami/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Device, create, later, rows, signIn, startTestServer, type TestServer } from './helpers';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let phone: Device;
let web: Device;
let wallet: ServerRow;
/** Transaction T: an expense of 100.00, note "lunch", synced on both devices. */
let T: ServerRow;

beforeEach(async () => {
  const user = await signIn(server);
  phone = new Device(server, user, 'android');
  web = new Device(server, user, 'web');
  wallet = await create(phone, 'wallets', rows.wallet(user.userId, { name: 'GCash', opening_balance_minor: 100000 }));
  T = await create(phone, 'transactions', rows.transaction(user.userId, wallet.id, { amount_minor: 10000, note: 'lunch' }));
});

const balance = async (d: Device) => (await d.get('/api/wallets')).body.wallets[0].balance_minor as number;

describe('E1 the same transaction edited on the phone and on the web', () => {
  it('(a) different fields: both edits kept, no conflict', async () => {
    const offlineEdit = buildUpdate('transactions', T, { note: 'lunch + coffee' }, later())!;
    const w = await web.pushOne(buildUpdate('transactions', T, { amount_minor: 13000 }, later())!);
    expect(w.status).toBe('applied');
    const p = await phone.pushOne(offlineEdit);
    expect(p.status).toBe('applied');
    expect(p.row).toMatchObject({ amount_minor: 13000, note: 'lunch + coffee' });
    expect(p.row!.server_seq).toBeGreaterThan(w.row!.server_seq);
    expect(await balance(web)).toBe(100000 - 13000);
  });

  it('(b) same field: the later change is a conflict and nothing is written', async () => {
    const offlineEdit = buildUpdate('transactions', T, { amount_minor: 12000 }, later())!;
    await web.pushOne(buildUpdate('transactions', T, { amount_minor: 13000 }, later())!);
    const p = await phone.pushOne(offlineEdit);
    expect(p).toMatchObject({ status: 'conflict', reason: 'edit_edit', fields: ['amount_minor'] });
    expect(p.row!.amount_minor).toBe(13000);
    expect(await balance(phone)).toBe(100000 - 13000);

    // "Keep this phone's": a new update expecting the server's current value.
    const keep = await phone.pushOne(buildUpdate('transactions', p.row!, { amount_minor: 12000 }, later())!);
    expect(keep.status).toBe('applied');
    expect(await balance(web)).toBe(100000 - 12000);
  });

  it('(b) both typed the same amount: unchanged, no conflict', async () => {
    const offlineEdit = buildUpdate('transactions', T, { amount_minor: 12000 }, later())!;
    await web.pushOne(buildUpdate('transactions', T, { amount_minor: 12000 }, later())!);
    expect((await phone.pushOne(offlineEdit)).status).toBe('unchanged');
  });
});

describe('E2 delete on one device, edit on the other', () => {
  it('(a) phone deletes offline, web edited first: delete_edited, then "Delete anyway"', async () => {
    const offlineDelete = buildDelete('transactions', T, later());
    const w = await web.pushOne(buildUpdate('transactions', T, { amount_minor: 13000 }, later())!);
    const p = await phone.pushOne(offlineDelete);
    expect(p).toMatchObject({ status: 'conflict', reason: 'delete_edited', fields: ['amount_minor'] });
    expect(p.row!.deleted_at).toBeNull();
    const again = await phone.pushOne(buildDelete('transactions', w.row!, later()));
    expect(again.status).toBe('applied');
    expect(await balance(web)).toBe(100000);
  });

  it('(b) web deletes first, phone edited offline: edit_deleted, then "Restore with my changes"', async () => {
    const offlineEdit = buildUpdate('transactions', T, { amount_minor: 12000 }, later())!;
    const del = await web.pushOne(buildDelete('transactions', T, later()));
    const p = await phone.pushOne(offlineEdit);
    expect(p).toMatchObject({ status: 'conflict', reason: 'edit_deleted', fields: ['amount_minor'] });
    const restore = await phone.pushOne(buildRestore('transactions', del.row!, later(), { amount_minor: 12000 }));
    expect(restore.status).toBe('applied');
    expect(restore.row).toMatchObject({ deleted_at: null, amount_minor: 12000 });
  });

  it('(c) both delete: the second delete is unchanged', async () => {
    const a = buildDelete('transactions', T, later());
    const b = buildDelete('transactions', T, later(2));
    expect((await web.pushOne(a)).status).toBe('applied');
    expect((await phone.pushOne(b)).status).toBe('unchanged');
  });
});

describe('E3 a push retried after a timeout', () => {
  it('one row, then the later note edit applies', async () => {
    const E = rows.transaction(phone.user.userId, wallet.id, { amount_minor: 25000 });
    const M1 = buildCreate('transactions', E);
    const first = await phone.pushOne(M1); // the answer is "lost"
    const M2 = buildUpdate('transactions', first.row!, { note: 'with receipt' }, later())!;
    const retry = await phone.pushOne(M1);
    expect(retry).toMatchObject({ status: 'applied', replayed: true });
    expect(retry.row!.server_seq).toBe(first.row!.server_seq);
    const m2 = await phone.pushOne(M2);
    expect(m2.status).toBe('applied');
    const list = (await web.get('/api/transactions')).body.transactions as ServerRow[];
    expect(list.filter((t) => t.id === E.id)).toHaveLength(1);
  });
});

describe('E4 a phone with a wrong clock', () => {
  it('old timestamps change nothing about the outcome or the cursor', async () => {
    const before = await phone.pullAll();
    const old = '2024-12-22T05:00:00.000Z';
    const r = await phone.pushOne(buildUpdate('transactions', T, { note: 'clock is off' }, old)!);
    expect(r.status).toBe('applied');
    expect(r.row!.updated_at).toBe(old);
    const after = await web.pullAll(before.cursor);
    expect(after.changes.map((c) => c.row.id)).toEqual([T.id]);
  });
});

describe('E5 two devices add repayments to the same loan while offline', () => {
  it('both kept; outstanding 3,000.00 everywhere', async () => {
    const userId = phone.user.userId;
    const cash = await create(phone, 'wallets', rows.wallet(userId, { name: 'Cash' }));
    const loan = await create(phone, 'loans', rows.loan(userId, { principal_minor: 500000 }));
    const a = await phone.pushOne(buildCreate('loan_entries', rows.loanEntry(userId, loan.id, { amount_minor: 100000, wallet_id: cash.id })));
    const b = await web.pushOne(buildCreate('loan_entries', rows.loanEntry(userId, loan.id, { amount_minor: 100000, wallet_id: wallet.id })));
    expect([a.status, b.status]).toEqual(['applied', 'applied']);
    for (const d of [phone, web]) {
      const loans = (await d.get('/api/loans')).body.loans;
      expect(loans[0]).toMatchObject({ id: loan.id, outstanding_minor: 300000, settled: false });
    }
    const wallets = (await web.get('/api/wallets')).body.wallets as Array<ServerRow & { balance_minor: number }>;
    const byId = new Map(wallets.map((w) => [w.id, w.balance_minor]));
    expect(byId.get(cash.id)).toBe(100000);
    expect(byId.get(wallet.id)).toBe(100000 - 10000 + 100000);
  });
});

describe('E6 a repayment arriving before its loan', () => {
  it('pull: the payment may come first; totals are right once the loan arrives', async () => {
    const userId = phone.user.userId;
    const loan = await create(phone, 'loans', rows.loan(userId, { counterparty_name: 'Friend' }));
    const entry = await create(phone, 'loan_entries', rows.loanEntry(userId, loan.id, { amount_minor: 50000 }));
    const renamed = await phone.pushOne(buildUpdate('loans', loan, { counterparty_name: 'Old friend' }, later())!);
    expect(renamed.row!.server_seq).toBeGreaterThan(entry.server_seq);

    const newPhone = new Device(server, phone.user);
    const all = await newPhone.pullAll(0, 1);
    const order = all.changes.map((c) => c.row.id);
    expect(order.indexOf(entry.id)).toBeLessThan(order.indexOf(loan.id));
    expect(order.filter((id) => id === loan.id)).toHaveLength(1);
  });

  it('push: loan and payment in one batch both apply', async () => {
    const userId = phone.user.userId;
    const loan = rows.loan(userId);
    const results = await phone.pushOk(
      buildCreate('loans', loan),
      buildCreate('loan_entries', rows.loanEntry(userId, loan.id)),
    );
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
  });

  it('push: if the loan is rejected, the payment is deferred', async () => {
    const userId = phone.user.userId;
    const loan = rows.loan(userId, { principal_minor: 0 });
    const results = await phone.pushOk(
      buildCreate('loans', loan),
      buildCreate('loan_entries', rows.loanEntry(userId, loan.id)),
    );
    expect(results.map((r) => r.status)).toEqual(['rejected', 'deferred']);
    expect(results[1]).toMatchObject({ reason: 'parent_missing', parent: { entity: 'loans', id: loan.id } });
  });
});
