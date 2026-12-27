// A simulated phone for the tests: its own in-memory SQLite, the real repo and
// sync engine, and the API called in-process (in-memory PGlite, no port).
import { newId, type Entity } from '@nami/shared';
import { asc } from 'drizzle-orm';
import type { TestServer } from '../../api/test/helpers';
import { listRows } from '../src/db/rows';
import { outbox, sync_conflicts } from '../src/db/schema';
import { setState } from '../src/db/state';
import type { Db } from '../src/db/types';
import { seedDefaultCategories } from '../src/repo/actions';
import { createLocal, deleteLocal, restoreLocal, updateLocal } from '../src/repo/outbox';
import { PhoneApi, type FetchLike } from '../src/sync/api';
import { SyncEngine } from '../src/sync/engine';
import { openTestDb } from './sqlite-node';

let tick = Date.parse('2026-12-22T01:00:00.000Z');
/** A test clock: every call is one millisecond later. */
export const now = (): string => new Date(tick++).toISOString();

export function inProcessFetch(server: TestServer): FetchLike {
  return (url, init) => Promise.resolve(server.app.request(url, init));
}

export class Phone {
  online = true;
  /** Lose the next push's answer after the server applied it (03-sync.md, E3). */
  loseNextPushAnswer = false;
  engine!: SyncEngine;
  api!: PhoneApi;
  token: string | null = null;
  userId = '';
  calls: string[] = [];

  private constructor(
    public server: TestServer,
    readonly db: Db,
  ) {}

  static async signIn(server: TestServer, email: string): Promise<Phone> {
    const p = new Phone(server, await openTestDb());
    await p.connect(server, email);
    return p;
  }

  /** Signs in on this server (again) and makes a fresh engine. */
  async connect(server: TestServer, email: string): Promise<void> {
    this.server = server;
    const base: FetchLike = async (url, init) => {
      if (!this.online) throw new TypeError('Network request failed');
      this.calls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
      const res = await inProcessFetch(this.server)(url, init);
      if (this.loseNextPushAnswer && url.includes('/sync/push')) {
        this.loseNextPushAnswer = false;
        throw new TypeError('Network request failed');
      }
      return res;
    };
    this.api = new PhoneApi({ baseUrl: 'http://192.168.1.20:8787', token: () => this.token, fetch: base });
    const login = await this.api.devLogin(email);
    this.token = login.access_token;
    this.userId = login.user.id;
    setState(this.db, 'user_id', this.userId);
    seedDefaultCategories(this.db, this.userId, now());
    this.engine = new SyncEngine({ db: this.db, api: this.api, platform: 'android', now: () => new Date(tick++), random: () => 0.5 });
  }

  /** A full sync that ignores back-off (like the Sync button). */
  sync(): Promise<void> {
    return this.engine.sync({ force: true });
  }

  add(entity: Entity, values: Record<string, unknown>): string {
    return createLocal(this.db, entity, this.userId, { id: newId(), ...values }, now()).id;
  }
  edit(entity: Entity, id: string, patch: Record<string, unknown>): boolean {
    return updateLocal(this.db, entity, id, patch, now());
  }
  remove(entity: Entity, id: string): boolean {
    return deleteLocal(this.db, entity, id, now());
  }
  restore(entity: Entity, id: string): boolean {
    return restoreLocal(this.db, entity, id, now());
  }

  rows(entity: Entity, live = true) {
    return listRows(this.db, entity).filter((r) => !live || r.deleted_at === null);
  }
  row(entity: Entity, id: string) {
    return listRows(this.db, entity).find((r) => r.id === id);
  }
  outbox() {
    return this.db.select().from(outbox).orderBy(asc(outbox.seq)).all();
  }
  conflicts() {
    return this.db.select().from(sync_conflicts).all().filter((c) => c.resolved_at === null);
  }
}

/** A wallet's data fields. */
export const wallet = (name: string, opening = 0) => ({ name, kind: 'cash', currency_code: 'PHP', opening_balance_minor: opening });
