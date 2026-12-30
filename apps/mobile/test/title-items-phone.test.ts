// A transaction's title and item rows on the phone (2026-12-28, SCHEMA_VERSION
// 4, phone migration 0003): stored as JSON text and read back as a list, the
// same rules as the server before anything is queued, two phones that never
// end up with one's items and the other's amount ("Keep mine" included),
// pushes that stay under the server's size limit, the migration, and the
// Activity list and entry sheet (checked in the source: no React Native here).
// Against the real API in-process (in-memory PGlite, no port) and the
// in-memory test SQLite.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ITEM_NAME_MAX, MAX_ITEMS, itemsTotal, newId } from '@nami/shared';
import { transactionToForm, transactionValues } from '@nami/shared/forms';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/expo-sqlite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import bundle from '../src/db/migrations';
import { getRow, insertRow, listRows, wireOf } from '../src/db/rows';
import { outbox, sync_conflicts } from '../src/db/schema';
import type { LocalRow } from '../src/db/types';
import { SaveError, updateLocal } from '../src/repo/outbox';
import { pendingFields } from '../src/repo/status';
import { PUSH_BYTE_BUDGET, buildBatch, freezeBatch } from '../src/sync/push';
import { GOT_ITEMS_ELSEWHERE, resolveConflict } from '../src/sync/resolve';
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
const email = () => `title-items-${++n}@nami.local`;

const TRIP = [
  { name: 'fare', amount_minor: 2500 },
  { name: 'food', amount_minor: 15000 },
  { name: 'entrance fee', amount_minor: 20000 },
  { name: 'tools', amount_minor: 15000 },
  { name: 'going home', amount_minor: 2500 },
];

/** One user with two phones, both synced, sharing the trip (550.00 in five items). */
async function pair() {
  const mail = email();
  const a = await Phone.signIn(server, mail);
  const w = a.add('wallets', wallet('Cash', 100000));
  const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 55000, occurred_on: '2026-12-28', title: 'My December adventure', items: TRIP });
  await a.sync();
  const b = await Phone.signIn(server, mail);
  await b.sync();
  return { a, b, w, t };
}

/** What the entry sheet saves: the whole form from the row it opened with, with the user's edits. */
function sheetValues(opened: LocalRow, edits: Record<string, unknown>): Record<string, unknown> {
  const r = transactionValues({ ...transactionToForm(opened as unknown as Parameters<typeof transactionToForm>[0]), ...edits });
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.values;
}

const whole = (r: LocalRow | undefined) => r && (r.items === null || itemsTotal(r.items as Array<{ amount_minor: number }>) === r.amount_minor);

describe('stored on the phone', () => {
  it('the items are JSON text in SQLite and a list everywhere else; the other phone pulls them', async () => {
    const { a, b, t } = await pair();
    const raw = a.db.all<{ items: unknown; title: unknown }>(sql`SELECT items, title FROM transactions WHERE id = ${t}`)[0]!;
    expect(typeof raw.items).toBe('string');
    expect(JSON.parse(raw.items as string)).toEqual(TRIP);
    expect(a.row('transactions', t)).toMatchObject({ title: 'My December adventure', items: TRIP });
    expect(getRow(a.db, 'transactions', t)!.items).toEqual(TRIP);
    expect(b.row('transactions', t)).toMatchObject({ title: 'My December adventure', items: TRIP, amount_minor: 55000, sync_status: 'synced' });
  });

  it('an entry without items keeps NULL, not the text "null"', async () => {
    const a = await Phone.signIn(server, email());
    const w = a.add('wallets', wallet('Cash'));
    const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 1000, occurred_on: '2026-12-28' });
    expect(a.db.all(sql`SELECT items, title FROM transactions WHERE id = ${t}`)).toEqual([{ items: null, title: null }]);
    expect(a.row('transactions', t)).toMatchObject({ items: null, title: null });
  });

  it('refuses, before anything is queued, items that do not add up and a title or items on a transfer', async () => {
    const a = await Phone.signIn(server, email());
    const w = a.add('wallets', wallet('Cash'));
    const w2 = a.add('wallets', wallet('Bank'));
    expect(() => a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 55001, occurred_on: '2026-12-28', items: TRIP })).toThrow(SaveError);
    expect(() => a.add('transactions', { kind: 'transfer', wallet_id: w, to_wallet_id: w2, amount_minor: 100, occurred_on: '2026-12-28', title: 'Savings' })).toThrow(/a transfer has no title and no items/);
    const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 55000, occurred_on: '2026-12-28', items: TRIP });
    expect(() => a.edit('transactions', t, { amount_minor: 60000 })).toThrow(/the item amounts must add up to the amount/);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 55000, items: TRIP });
  });

  it('an amount change queues the change and expects the items with it', async () => {
    const { a, t } = await pair();
    const opened = a.row('transactions', t)!;
    updateLocal(a.db, 'transactions', t, sheetValues(opened, { items: [...TRIP.slice(0, 4).map((i) => ({ name: i.name, amount: String(i.amount_minor / 100) }))] }), now(), opened);
    expect(a.outbox().map((e) => [[...e.fields].sort(), e.expect])).toEqual([[['amount_minor', 'items'], { amount_minor: 55000, items: TRIP }]]);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 52500, items: TRIP.slice(0, 4) });
  });
});

describe('two phones', () => {
  it('both change the items of the trip: the second gets a sync issue and both phones show the first, whole', async () => {
    const { a, b, t } = await pair();
    const fromA = a.row('transactions', t)!;
    const fromB = b.row('transactions', t)!;
    updateLocal(a.db, 'transactions', t, sheetValues(fromA, { items: TRIP.filter((i) => i.name !== 'tools').map((i) => ({ name: i.name, amount: String(i.amount_minor / 100) })) }), now(), fromA);
    updateLocal(b.db, 'transactions', t, sheetValues(fromB, { items: [...TRIP, { name: 'snack', amount_minor: 5000 }].map((i) => ({ name: i.name, amount: String(i.amount_minor / 100) })) }), now(), fromB);
    await a.sync();
    await b.sync();
    const [c] = b.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', mine: { amount_minor: 60000 }, theirs: { amount_minor: 40000 } });
    expect([...c!.fields].sort()).toEqual(['amount_minor', 'items']);
    await a.sync();
    for (const p of [a, b]) {
      expect(p.row('transactions', t)).toMatchObject({ amount_minor: 40000 });
      expect(whole(p.row('transactions', t))).toBe(true);
    }
  });

  it('a sheet opened before the other phone changed the items: the save keeps the form\'s pair and the server answers edit_edit', async () => {
    const { a, b, t } = await pair();
    const opened = a.row('transactions', t)!; // the sheet opens on the five items
    b.edit('transactions', t, { amount_minor: 52500, items: TRIP.slice(0, 4) });
    await b.sync();
    await a.sync(); // pulls four items while the sheet is open
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 52500 });
    // The user changes one amount in the five rows the sheet still shows.
    const edited = TRIP.map((i) => ({ name: i.name, amount: i.name === 'food' ? '160' : String(i.amount_minor / 100) }));
    expect(updateLocal(a.db, 'transactions', t, sheetValues(opened, { items: edited }), now(), opened)).toBe(true);
    expect(whole(a.row('transactions', t))).toBe(true); // never four items with a five-item total
    await a.sync();
    expect(a.conflicts()[0]).toMatchObject({ reason: 'edit_edit' });
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 52500, items: TRIP.slice(0, 4) });
  });

  it('an amount change an older app version queued, while the other phone split the amount into items: a sync issue, never a mix', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 100000));
    const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 10000, occurred_on: '2026-12-28' });
    await a.sync();
    const b = await Phone.signIn(server, mail);
    await b.sync();
    b.edit('transactions', t, { items: [{ name: 'rice', amount_minor: 6000 }, { name: 'eggs', amount_minor: 4000 }] });
    await b.sync();
    a.edit('transactions', t, { amount_minor: 12000 });
    // As the older app queued it: the amount only, expecting the amount only.
    a.db.update(outbox).set({ fields: ['amount_minor'], expect: { amount_minor: 10000 } }).where(eq(outbox.row_id, t)).run();
    // A pull while it waits keeps this phone's pair, not the server's items next to this amount.
    expect([...pendingFields(a.db, 'transactions', t)].sort()).toEqual(['amount_minor', 'items', 'updated_at']);
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['items'] });
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 10000 });
    expect(whole(a.row('transactions', t))).toBe(true);
    // The old entry went out with the items it lacked (Garp's F1), so "Keep mine" can save the pair again.
    expect(c!.mine).toMatchObject({ amount_minor: 12000, items: null });
    expect(() => resolveConflict(a.db, c!.id, 'mine', now())).not.toThrow();
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });

  /** One user, two synced phones, an expense of 100.00 without items. */
  async function plainPair() {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 100000));
    const t = a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: 10000, occurred_on: '2026-12-28' });
    await a.sync();
    const b = await Phone.signIn(server, mail);
    await b.sync();
    return { a, b, t };
  }
  const SPLIT = [
    { name: 'rice', amount_minor: 6000 },
    { name: 'eggs', amount_minor: 4000 },
  ];

  it('"Keep mine" after my amount change clashed with items added on the other phone: my amount, without items, on both phones (Garp F1)', async () => {
    const { a, b, t } = await plainPair();
    b.edit('transactions', t, { items: SPLIT });
    await b.sync();
    a.edit('transactions', t, { amount_minor: 12000 }); // before pulling the items
    expect(a.outbox()[0]).toMatchObject({ fields: ['amount_minor', 'items'], expect: { amount_minor: 10000, items: null } });
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['items'], mine: { amount_minor: 12000, items: null } });
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 10000, items: SPLIT }); // the version that won, for now
    expect(() => resolveConflict(a.db, c!.id, 'mine', now())).not.toThrow();
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });

  it('an amount change an app before items had already FROZEN (sent, then answered 426), while items were added elsewhere: "Keep this phone\'s" saves my amount without items (Garp\'s F1 corner)', async () => {
    const { a, b, t } = await plainPair();
    b.edit('transactions', t, { items: SPLIT });
    await b.sync();
    a.edit('transactions', t, { amount_minor: 12000 });
    const [e] = a.outbox();
    // As the version 3 app froze it before the server's 426: the amount only, in set and in expect.
    const frozen = { mutation_id: e!.mutation_id, entity: 'transactions', op: 'update', id: t, set: { amount_minor: 12000, updated_at: a.row('transactions', t)!.updated_at }, expect: { amount_minor: 10000 } };
    a.db.update(outbox).set({ fields: ['amount_minor'], expect: { amount_minor: 10000 }, sent_body: frozen, attempts: 1 }).where(eq(outbox.seq, e!.seq)).run();
    await a.sync(); // the frozen body goes as it is
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['items'] });
    expect(c!.mine).toEqual({ amount_minor: 12000 }); // what was sent: no items
    expect(() => resolveConflict(a.db, c!.id, 'mine', now())).not.toThrow();
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });

  it('an issue an app before items parked (the amount only), on an entry deleted elsewhere after items were added: "Restore with my changes" brings it back with my amount and no items', async () => {
    const { a, b, t } = await plainPair();
    b.edit('transactions', t, { items: SPLIT });
    b.remove('transactions', t);
    await b.sync();
    await a.sync();
    expect(a.row('transactions', t)).toMatchObject({ items: SPLIT });
    expect(a.row('transactions', t)!.deleted_at).not.toBeNull();
    a.db.insert(sync_conflicts)
      .values({
        id: newId(),
        entity: 'transactions',
        row_id: t,
        reason: 'edit_deleted',
        fields: [],
        mine: { amount_minor: 12000 },
        theirs: null,
        message: null,
        mutation_ids: [newId()],
        entries: [{ entity: 'transactions', row_id: t, op: 'update', fields: ['amount_minor'], expect: { amount_minor: 10000 } }],
        detected_at: now(),
      })
      .run();
    const [c] = a.conflicts();
    expect(() => resolveConflict(a.db, c!.id, 'mine', now())).not.toThrow();
    expect(a.row('transactions', t)).toMatchObject({ deleted_at: null, amount_minor: 12000, items: null });
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ deleted_at: null, amount_minor: 12000, items: null });
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });

  /** An amount change an older app parked as refused: "mine" has the amount only, "theirs" the server's row. */
  function parkRefused(p: Phone, t: string) {
    p.db.insert(sync_conflicts)
      .values({
        id: newId(),
        entity: 'transactions',
        row_id: t,
        reason: 'rejected',
        fields: ['amount_minor'],
        mine: { amount_minor: 12000 },
        // The server's row, as the server sends it with a real refusal (push.ts park).
        theirs: wireOf('transactions', p.row('transactions', t)!),
        message: 'The server did not accept this change.',
        mutation_ids: [newId()],
        entries: [{ entity: 'transactions', row_id: t, op: 'update', fields: ['amount_minor'], expect: { amount_minor: 10000 } }],
        detected_at: now(),
      })
      .run();
    return p.conflicts()[0]!;
  }

  it('"Try again" on an amount change an older app parked as refused never wipes items another device added since: refused with a message, the issue stays open (Garp re-check)', async () => {
    const { a, b, t } = await plainPair();
    const c = parkRefused(a, t);
    expect(c.theirs).toMatchObject({ id: t, amount_minor: 10000, items: null });
    // Items whose total (150.00) differs from the amount the refused change expected (100.00).
    const MORE = [
      { name: 'rice', amount_minor: 9000 },
      { name: 'eggs', amount_minor: 6000 },
    ];
    b.edit('transactions', t, { amount_minor: itemsTotal(MORE), items: MORE });
    await b.sync();
    await a.sync(); // the issue holds no outbox entry, so the pull brings the items in
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 15000, items: MORE });
    expect(() => resolveConflict(a.db, c.id, 'mine', now())).toThrow(GOT_ITEMS_ELSEWHERE);
    expect(GOT_ITEMS_ELSEWHERE).toBe('This entry has items now. Discard this change and edit it again.');
    expect(a.conflicts().map((x) => [x.id, x.resolved_at])).toEqual([[c.id, null]]);
    expect(a.outbox()).toHaveLength(0);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 15000, items: MORE });
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 15000, items: MORE });
    // Discard closes it, and the main row stays whole: the amount is still the items' total, not the 100.00 the change expected.
    resolveConflict(a.db, c.id, 'theirs', now());
    expect(a.conflicts()).toHaveLength(0);
    expect(a.row('transactions', t)).toMatchObject({ amount_minor: 15000, items: MORE });
    expect(a.row('transactions', t)!.amount_minor).toBe(itemsTotal(MORE));
    expect(whole(a.row('transactions', t))).toBe(true);
    expect(a.outbox()).toHaveLength(0);
  });

  it('"Try again" on that refused amount change still works while the entry has no items', async () => {
    const { a, b, t } = await plainPair();
    const c = parkRefused(a, t);
    expect(() => resolveConflict(a.db, c.id, 'mine', now())).not.toThrow();
    expect(a.conflicts()).toHaveLength(0);
    await a.sync();
    await b.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ amount_minor: 12000, items: null });
  });

  it('"Keep mine" after my items clashed with an amount change on the other phone: my items and their total on both phones (Garp F1)', async () => {
    const { a, b, t } = await plainPair();
    b.edit('transactions', t, { amount_minor: 15000 });
    await b.sync();
    a.edit('transactions', t, { items: SPLIT }); // same total as the 100.00 this phone still shows
    await a.sync();
    const [c] = a.conflicts();
    expect(c).toMatchObject({ reason: 'edit_edit', fields: ['amount_minor'], mine: { amount_minor: 10000, items: SPLIT } });
    expect(() => resolveConflict(a.db, c!.id, 'mine', now())).not.toThrow();
    await a.sync();
    await b.sync();
    for (const p of [a, b]) {
      expect(p.row('transactions', t)).toMatchObject({ amount_minor: 10000, items: SPLIT });
      expect(whole(p.row('transactions', t))).toBe(true);
    }
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });

  it('a title edit on one phone and a note edit on the other both arrive', async () => {
    const { a, b, t } = await pair();
    a.edit('transactions', t, { title: 'Trip' });
    b.edit('transactions', t, { note: 'with friends' });
    await a.sync();
    await b.sync();
    await a.sync();
    for (const p of [a, b]) expect(p.row('transactions', t)).toMatchObject({ title: 'Trip', note: 'with friends', items: TRIP });
    expect([...a.conflicts(), ...b.conflicts()]).toHaveLength(0);
  });
});

describe('a push stays under the server\'s 1 MiB request limit (Garp F2)', () => {
  /** 50 items with the longest names, in a 3-byte character: about 16 KB of JSON per entry. */
  const BIG = Array.from({ length: MAX_ITEMS }, (_, i) => ({ name: String(i).padEnd(ITEM_NAME_MAX, '€'), amount_minor: 100 }));
  const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
  const isPush = (call: string) => call.startsWith('POST ') && call.endsWith('/sync/push');

  it('70 entries with 50 long items each (over 1 MiB together) go in several pushes under the budget, and all arrive', async () => {
    const mail = email();
    const a = await Phone.signIn(server, mail);
    const w = a.add('wallets', wallet('Cash', 10_000_000));
    const ids = Array.from({ length: 70 }, (_, i) =>
      a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: itemsTotal(BIG)!, occurred_on: '2026-12-28', title: `Trip ${i + 1}`, items: BIG }),
    );
    expect(bytes(BIG) * ids.length).toBeGreaterThan(1024 * 1024); // one batch of them all would be refused (413)
    const first = buildBatch(a.db, new Set());
    expect(first.length).toBeGreaterThan(1);
    expect(first.length).toBeLessThan(a.outbox().length);
    expect(bytes(freezeBatch(a.db, first, now()))).toBeLessThanOrEqual(PUSH_BYTE_BUDGET);
    a.calls.length = 0;
    await a.sync();
    expect(a.outbox()).toHaveLength(0);
    expect(a.conflicts()).toHaveLength(0);
    expect(a.calls.filter(isPush).length).toBeGreaterThanOrEqual(3);
    const b = await Phone.signIn(server, mail);
    await b.sync();
    for (const id of ids) expect(b.row('transactions', id)).toMatchObject({ amount_minor: itemsTotal(BIG), items: BIG });
  });

  it('the first change always goes, even when it alone is over the budget', async () => {
    const a = await Phone.signIn(server, email());
    const w = a.add('wallets', wallet('Cash', 100000));
    a.add('transactions', { kind: 'expense', wallet_id: w, amount_minor: itemsTotal(BIG)!, occurred_on: '2026-12-28', items: BIG });
    expect(buildBatch(a.db, new Set(), 1)).toHaveLength(1);
    expect(buildBatch(a.db, new Set())).toHaveLength(a.outbox().length); // a few small changes: all in one push
  });
});

describe('the phone migration 0003', () => {
  it('adds title and items as empty columns; every stored transaction keeps its values', async () => {
    const upTo0002 = {
      journal: { ...bundle.journal, entries: bundle.journal.entries.slice(0, 3) },
      migrations: { m0000: bundle.migrations.m0000!, m0001: bundle.migrations.m0001!, m0002: bundle.migrations.m0002! },
    };
    expect(bundle.journal.entries.length).toBeGreaterThanOrEqual(4);
    const db = await openTestDb(upTo0002);
    const id = newId();
    db.run(
      sql`INSERT INTO transactions (id, user_id, created_at, updated_at, kind, wallet_id, amount_minor, cost_minor, occurred_on, note, sync_status, synced_seq)
          VALUES (${id}, ${newId()}, '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z', 'expense', ${newId()}, 55000, 1500, '2026-12-27', '-25 fare, -150 food', 'synced', 9)`,
    );
    const before = db.all<Record<string, unknown>>(sql`SELECT * FROM transactions WHERE id = ${id}`)[0]!;
    expect(before).not.toHaveProperty('title');
    await migrate(db, bundle);
    const after = db.all<Record<string, unknown>>(sql`SELECT * FROM transactions WHERE id = ${id}`)[0]!;
    expect(after).toEqual({ ...before, title: null, items: null }); // the note stays the note
    expect(listRows(db, 'transactions')[0]).toMatchObject({ items: null, note: '-25 fare, -150 food' });
    // A row with items goes in and comes out as a list.
    const id2 = newId();
    insertRow(db, 'transactions', { ...after, id: id2, amount_minor: 2500, cost_minor: 0, items: [{ name: 'fare', amount_minor: 2500 }], title: 'Trip' });
    expect(getRow(db, 'transactions', id2)).toMatchObject({ title: 'Trip', items: [{ name: 'fare', amount_minor: 2500 }] });
  });
});

// ---- the screen (source checks; the rules themselves are tested in packages/shared) ----

const code = (rel: string) =>
  readFileSync(join(__dirname, '..', 'src', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const screen = code('screens/Transactions.tsx');
const fn = (name: string) => new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(screen)![0];

describe('the Activity list and the entry sheet', () => {
  it('a row shows the title, else the category, else Expense or Income, over wallet · category · items · cost · note', () => {
    const rowText = fn('rowText');
    expect(rowText).toContain('entryLine(');
    expect(rowText).toContain("subtitle: line.details.join(' · ')");
    // Transfers keep their lines.
    expect(rowText).toContain("title: t.note ? String(t.note) : 'Transfer'");
    expect(fn('DayList')).toContain('const { title, subtitle } = rowText(t, a.names);');
    // The note no longer takes the top line of an expense or income.
    expect(screen).not.toMatch(/const title = t\.note/);
  });

  it('the search looks at the title and the items too', () => {
    expect(screen).toContain('title: textOrNull(t.title),');
    expect(screen).toContain('items: itemsOf(t),');
    expect(screen).toContain('placeholder="Search title, item, note, amount, cost, date, category, wallet"');
  });

  it('the sheet: Title near the top and the items for expense and income; Amount shows their total and is not typed', () => {
    const sheet = fn('TransactionSheet');
    expect(sheet).toContain('<Field label="Title (optional)"');
    expect(sheet.indexOf('label="Title (optional)"')).toBeLessThan(sheet.indexOf("label={transfer ? 'From wallet' : 'Wallet'}"));
    expect(sheet).toContain('{transfer ? null : (');
    expect(sheet).toContain('+ Add item');
    expect(sheet).toContain('disabled={items.length >= MAX_ITEMS}');
    expect(sheet).toContain('accessibilityLabel={`Remove item ${i + 1}`}');
    expect(sheet).toContain("error={errors[`items.${i}.name`]}");
    expect(sheet).toContain("error={errors[`items.${i}.amount`]}");
    expect(sheet).toContain('{errors.items ?');
    // Remove takes the row's messages with it (Garp N1), as on the web.
    expect(sheet).toContain('<Pressable onPress={() => removeRow(i)}');
    expect(sheet).toMatch(/const removeRow = \(i: number\) => \{\s*setForm\(\(f\) => removeItem\(f, i\)\);\s*setErrors\(\(e\) => removeItemErrors\(e, i\)\);\s*\};/);
    expect(sheet).toMatch(/label="Amount"\s+value=\{amountShown\(form\)\}[\s\S]*?readOnly=\{withItems\}[\s\S]*?hint=\{withItems \? ITEMS_TOTAL_HINT : undefined\}/);
    // Picking Transfer clears the title and the items, as the category.
    expect(sheet).toContain("onChange={(kind) => setForm((f) => ({ ...transactionKindChange(f, kind), category_id: '', to_wallet_id: '' }))}");
  });

  it('the field kit can show a value that is not typed', () => {
    const kit = code('ui/kit.tsx');
    expect(kit).toContain('editable={!readOnly}');
    expect(kit).toContain('accessibilityState={readOnly ? { disabled: true } : undefined}');
  });

  it('Sync issues shows items in words and names a transaction by its title', () => {
    expect(code('ui/format.ts')).toContain("if (field === 'items') return itemsText(value);");
    expect(code('screens/SyncIssues.tsx')).toContain('theirs?.title ?? c.mine.name ?? c.mine.counterparty_name ?? c.mine.title ?? c.mine.note');
  });
});
