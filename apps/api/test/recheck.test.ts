// Fixes from Garp's re-check (docs/reviews/garp-recheck.md) and stage 1 N2,
// needed before the phone's outbox relies on the answers. Each test fails on
// the code before the fix. In-memory PGlite only.
import { buildCreate, newId } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isDataError } from '../src/db/sqlstate';
import { Device, rows, signIn, startTestServer, type TestServer } from './helpers';

describe('R1: only errors about the values reject a single change', () => {
  it('class 22, not null and CHECK are about the values; unique and foreign key are not', () => {
    for (const code of ['22003', '22008', '23502', '23514']) expect(isDataError({ code })).toBe(true);
    for (const code of ['23505', '23503', '23P01', '40001', '40P01']) expect(isDataError({ code })).toBe(false);
    expect(isDataError({ cause: { code: '23505' } })).toBe(false);
  });

  it('a counter behind its rows fails the push (kept for a retry), not a logged refusal', async () => {
    const own = await startTestServer();
    try {
      const user = await signIn(own);
      const d = new Device(own, user);
      const u = user.userId;
      const [a] = await d.pushOk(buildCreate('wallets', rows.wallet(u, { name: 'A' })));
      const seqA = a!.row!.server_seq;
      // The counter falls behind (e.g. a data folder restored from an older copy).
      await own.db.execute(sql`UPDATE user_sync_counters SET last_seq = ${seqA - 1} WHERE user_id = ${u}`);
      const b = buildCreate('wallets', rows.wallet(u, { name: 'B' }));
      const failed = await d.push([b]);
      expect(failed.status).toBe(500);

      // Repaired: the same mutation now applies (it was not logged as refused).
      await own.db.execute(sql`UPDATE user_sync_counters SET last_seq = ${seqA} WHERE user_id = ${u}`);
      const [again] = await d.pushOk(b);
      expect(again).toMatchObject({ status: 'applied' });
      expect(again!.replayed).toBeUndefined();
    } finally {
      await own.close();
    }
  });
});

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

describe('stage 1 N2: a mutation_id reused for another row', () => {
  it('is refused plainly, creates nothing, and the first change still replays', async () => {
    const user = await signIn(server);
    const d = new Device(server, user);
    const u = user.userId;
    const first = buildCreate('wallets', rows.wallet(u, { name: 'First' }));
    expect((await d.pushOne(first)).status).toBe('applied');

    const other = { ...buildCreate('wallets', rows.wallet(u, { name: 'Other' })), mutation_id: first.mutation_id };
    expect(other.id).not.toBe(first.id);
    const r = await d.pushOne(other);
    expect(r).toMatchObject({ status: 'rejected', message: expect.stringContaining('already used for another change'), row: null });
    expect(r.replayed).toBeUndefined();

    const names = ((await d.get('/api/wallets')).body.wallets as Array<{ name: string }>).map((w) => w.name);
    expect(names).toEqual(['First']);
    expect(await d.pushOne(first)).toMatchObject({ status: 'applied', replayed: true });
    expect(newId()).not.toBe(first.mutation_id);
  });
});
