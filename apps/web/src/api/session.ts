// The browser's sign-in state, kept in localStorage. Each user gets their
// own device ID on this browser (platform "web"), so two people sharing a
// browser never collide on the server's device check.
import { newId } from '@nami/shared';
import type { User } from './types';

export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Session {
  token: string;
  user: User;
  datasetId: string | null;
}

const TOKEN = 'nami.token';
const USER = 'nami.user';
const DATASET = 'nami.dataset_id';

/** True for a storage change that touches the sign-in (null: storage was cleared). */
export const isSessionKey = (key: string | null): boolean => key === null || key === TOKEN || key === USER;

/**
 * What a tab does when the sign-in stored by another tab changes
 * (garp-stage2-web S4): nothing, back to the sign-in page, or take it over.
 */
export function followSession(shown: Session | null, stored: Session | null): 'keep' | 'signed_out' | 'switch' {
  if (!stored) return shown ? 'signed_out' : 'keep';
  if (!shown || shown.user.id !== stored.user.id || shown.token !== stored.token) return 'switch';
  return 'keep';
}
const deviceKey = (userId: string) => `nami.device_id.${userId}`;

export class SessionStore {
  constructor(
    private readonly storage: KeyValueStore,
    private readonly makeId: () => string = newId,
  ) {}

  load(): Session | null {
    const token = this.storage.getItem(TOKEN);
    const userText = this.storage.getItem(USER);
    if (!token || !userText) return null;
    try {
      const user = JSON.parse(userText) as User;
      if (typeof user?.id !== 'string') return null;
      return { token, user, datasetId: this.storage.getItem(DATASET) };
    } catch {
      return null;
    }
  }

  save(session: Session): void {
    this.storage.setItem(TOKEN, session.token);
    this.storage.setItem(USER, JSON.stringify(session.user));
    if (session.datasetId) this.storage.setItem(DATASET, session.datasetId);
    else this.storage.removeItem(DATASET);
  }

  /** The user's details changed (personal details, PIN): keep the token, store the new user. */
  setUser(user: User): void {
    if (this.storage.getItem(TOKEN)) this.storage.setItem(USER, JSON.stringify(user));
  }

  setDatasetId(id: string): void {
    this.storage.setItem(DATASET, id);
  }

  /** Signs out. The device ID stays, so the same user on this browser stays the same device. */
  clear(): void {
    this.storage.removeItem(TOKEN);
    this.storage.removeItem(USER);
    this.storage.removeItem(DATASET);
  }

  /** This browser's device ID for the user, made on first use. */
  deviceId(userId: string): string {
    const existing = this.storage.getItem(deviceKey(userId));
    if (existing) return existing;
    return this.renewDeviceId(userId);
  }

  /** A new device ID (after the server said the old one belongs to someone else). */
  renewDeviceId(userId: string): string {
    const id = this.makeId();
    this.storage.setItem(deviceKey(userId), id);
    return id;
  }
}

/** A plain in-memory store (tests, or a browser that blocks localStorage). */
export function memoryStore(): KeyValueStore & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}
