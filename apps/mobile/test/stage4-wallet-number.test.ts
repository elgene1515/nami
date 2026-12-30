// Stage 4: the wallet number (wallets.account_number) through every layer:
// phone SQLite and outbox, push, the server's rules, pull to another phone,
// the web's read API, and the phone migration on existing rows. Against the
// real API in-process (in-memory PGlite, no port) and the in-memory test SQLite.
import { SCHEMA_VERSION, buildCreate, newId } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Device, call, rows, signIn, startTestServer, type TestServer } from '../../api/test/helpers';
import bundle from '../src/db/migrations';
import { Phone, wallet } from './phone';
import { openTestDb } from './sqlite-node';

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

let n = 0;
const email = () => `stage4-number-${++n}@nami.local`;

async function pair() {
  const mail = email();
  const a = await Phone.signIn(server, mail);
  const w = a.add('wallets', { ...wallet('BPI Savings', 100000), kind: 'bank', account_number: '1234 5678 9012' });
  await a.sync();
  const b = await Phone.signIn(server, mail);
  await b.sync();
  return { a, b, w };
}

describe('the wallet number syncs like any money-or-meaning field', () => {
  it('a number saved on one phone reaches the other phone and the web read API in full', async () => {
    const { a, b, w } = await pair();
    expect(a.outbox()).toHaveLength(0);
    expect(b.row('wallets', w)!.account_number).toBe('1234 5678 9012');
    const web = await call(server, 'GET', '/api/wallets', { token: a.token! });
    expect(web.status).toBe(200);
    expect(web.body.wallets.find((x: { id: string }) => x.id === w).account_number).toBe('1234 5678 9012');
  });

  it('changed on two devices at once: a sync issue on the number, never a silent overwrite', async () => {
    const { a, b, w } = await pair();
    a.edit('wallets', w, { account_number: '1111 2222' });
    b.edit('wallets', w, { account_number: '3333 4444' });
    await a.sync();
    await b.sync();
    const issues = b.conflicts();
    expect(issues).toHaveLength(1);
    expect(issues[0]!.reason).toBe('edit_edit');
    expect(issues[0]!.fields).toContain('account_number');
    expect(b.row('wallets', w)!.account_number).toBe('1111 2222'); // the server's value, until the user picks
  });

  it('the number on one device and the name on the other merge without an issue', async () => {
    const { a, b, w } = await pair();
    a.edit('wallets', w, { name: 'BPI' });
    b.edit('wallets', w, { account_number: '9999 0000' });
    await a.sync();
    await b.sync();
    await a.sync();
    expect(a.conflicts()).toHaveLength(0);
    expect(b.conflicts()).toHaveLength(0);
    for (const p of [a, b]) expect(p.row('wallets', w)).toMatchObject({ name: 'BPI', account_number: '9999 0000' });
  });

  it('clearing the number syncs as null', async () => {
    const { a, b, w } = await pair();
    a.edit('wallets', w, { account_number: null });
    await a.sync();
    await b.sync();
    expect(b.row('wallets', w)!.account_number).toBeNull();
  });
});

describe('the server checks the number, and older apps still sync', () => {
  it('refuses a number with other characters, or longer than 40', async () => {
    const user = await signIn(server, email());
    const d = new Device(server, user);
    for (const bad of ['12<34', '1234\n5678', '-1234', 'x'.repeat(41), '']) {
      const r = await d.pushOne(buildCreate('wallets', rows.wallet(user.userId, { kind: 'bank', account_number: bad })));
      expect(r.status, bad).toBe('rejected');
    }
  });

  // Stage 5 changed this: an app below schema version 3 would drop the cost of
  // every transaction it pulls and show wrong balances, so the server now
  // refuses versions 1 and 2 with 426 ("Please update the app"), whatever
  // MIN_SCHEMA_VERSION says (OLDEST_SAFE_SCHEMA_VERSION).
  it('an app at schema version 1 or 2 is asked to update (stage 5), for push and pull', async () => {
    expect(SCHEMA_VERSION).toBe(4); // 4 since 2026-12-28 (transaction title and items); 3 is refused too
    const user = await signIn(server, email());
    const old = new Device(server, user);
    const row = rows.wallet(user.userId, { name: 'Old app' });
    for (const v of [1, 2]) {
      const r = await old.push([buildCreate('wallets', row)], { schema_version: v });
      expect(r.status).toBe(426);
      expect(JSON.stringify(r.body)).toContain('upgrade_required');
      const pulled = await old.pull(0, undefined, { schema_version: String(v) });
      expect(pulled.status).toBe(426);
    }
  });
});

describe('the phone migration keeps existing wallets', () => {
  it('a wallet saved before migration 0001 keeps every value and gets no number', async () => {
    const first = { journal: { ...bundle.journal, entries: bundle.journal.entries.slice(0, 1) }, migrations: { m0000: bundle.migrations.m0000! } };
    const db = await openTestDb(first);
    const id = newId();
    db.run(
      sql`INSERT INTO wallets (id, user_id, created_at, updated_at, name, kind, opening_balance_minor, sync_status, synced_seq)
          VALUES (${id}, ${newId()}, '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z', 'Cash', 'cash', 12345, 'synced', 7)`,
    );
    await migrate(db, bundle);
    const after = db.all<Record<string, unknown>>(sql`SELECT * FROM wallets WHERE id = ${id}`);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ name: 'Cash', kind: 'cash', opening_balance_minor: 12345, sync_status: 'synced', synced_seq: 7, account_number: null });
  });
});
