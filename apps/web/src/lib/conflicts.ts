// Conflicts of this browser's saves (03-sync.md, section 9, "What the user
// sees"). The web queues nothing: a save that comes back as a conflict is
// kept here until the user picks a side. Nothing about it is stored on the
// server.
import {
  buildDelete,
  buildRestore,
  buildUpdate,
  withWholeGroups,
  type Entity,
  type MutationBody,
  type PushResult,
  type ServerRow,
} from '@nami/shared';
import type { KeyValueStore } from '../api/session';

export type ConflictReason = 'edit_edit' | 'edit_deleted' | 'delete_edited' | 'has_children';

export interface WebConflict {
  /** the mutation_id of the save that clashed */
  key: string;
  entity: Entity;
  row_id: string;
  reason: ConflictReason;
  fields: string[];
  /** the values this browser wanted (empty for a delete) */
  mine: Record<string, unknown>;
  /** the server's row when the conflict came back */
  server: ServerRow | null;
  /** the server's explanation, when it gives one (has_children) */
  message?: string;
  at: string;
}

const isReason = (r: unknown): r is ConflictReason =>
  r === 'edit_edit' || r === 'edit_deleted' || r === 'delete_edited' || r === 'has_children';

/** Turns a conflict answer into a stored conflict (null for any other answer). */
export function conflictFromResult(m: MutationBody, r: PushResult, at: string): WebConflict | null {
  if (r.status !== 'conflict' || !isReason(r.reason)) return null;
  const mine: Record<string, unknown> = {};
  if (m.op !== 'delete') {
    for (const [k, v] of Object.entries(m.set)) if (k !== 'updated_at' && k !== 'deleted_at') mine[k] = v;
  }
  return {
    key: m.mutation_id,
    entity: m.entity,
    row_id: m.id,
    reason: r.reason,
    fields: r.fields ?? [],
    mine,
    server: r.row ?? null,
    ...(r.message ? { message: r.message } : {}),
    at,
  };
}

/** The two choices for each reason (the phone uses the same words). */
export const CHOICES: Record<ConflictReason, { title: string; mine: string; theirs: string }> = {
  edit_edit: {
    title: 'Changed on another device since you opened it',
    mine: "Keep this browser's",
    theirs: 'Keep the other',
  },
  edit_deleted: {
    title: 'Deleted on another device after you edited it',
    mine: 'Restore with my changes',
    theirs: 'Leave it deleted',
  },
  delete_edited: {
    title: 'Changed on another device after you deleted it',
    mine: 'Delete anyway',
    theirs: 'Keep it',
  },
  // 03-sync.md, section 9, rule 9: a parent with live children is not deleted.
  has_children: {
    title: 'Not deleted: it still has entries',
    mine: 'Archive it instead',
    theirs: 'Keep it',
  },
};

/**
 * "Keep mine": a new, normal mutation whose expect is the server's current
 * values, so it applies (unless the record changed yet again, which gives a
 * fresh conflict). null when there is nothing left to send. A transaction's
 * amount and items go as a pair, also from an issue an older version of this
 * page saved with the amount only (withWholeGroups).
 */
export function resolveKeepMine(c: WebConflict, now: string): MutationBody | null {
  if (!c.server) return null;
  switch (c.reason) {
    case 'edit_edit':
      return buildUpdate(c.entity, c.server, withWholeGroups(c.entity, c.mine), now);
    case 'edit_deleted':
      return buildRestore(c.entity, c.server, now, withWholeGroups(c.entity, c.mine));
    case 'delete_edited':
      return buildDelete(c.entity, c.server, now);
    case 'has_children':
      // Its entries still count; archiving hides it from pickers and lists.
      return c.server.archived_at ? null : buildUpdate(c.entity, c.server, { archived_at: now }, now);
  }
}

const KEY = (userId: string) => `nami.conflicts.${userId}`;

/** The conflict list of one user on this browser, with change notifications for the screens. */
export class ConflictStore {
  private listeners = new Set<() => void>();
  private cache: WebConflict[] | null = null;

  constructor(
    private readonly storage: KeyValueStore,
    private readonly userId: string,
  ) {}

  /** The storage key, so the app can watch for changes made in another tab. */
  get storageKey(): string {
    return KEY(this.userId);
  }

  list(): WebConflict[] {
    this.cache ??= this.read();
    return this.cache;
  }

  /** Adds a conflict; an older open conflict for the same row is replaced. */
  add(c: WebConflict): void {
    // Read storage again: another tab of this browser may have changed it.
    this.write([...this.read().filter((x) => !(x.entity === c.entity && x.row_id === c.row_id)), c]);
  }

  remove(key: string): void {
    this.write(this.read().filter((x) => x.key !== key));
  }

  /** Another tab changed the list: read it again and tell the screens. */
  reload(): void {
    this.cache = null;
    for (const l of this.listeners) l();
  }

  private read(): WebConflict[] {
    try {
      const parsed = JSON.parse(this.storage.getItem(KEY(this.userId)) ?? '[]') as WebConflict[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  clear(): void {
    this.write([]);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private write(items: WebConflict[]): void {
    this.cache = items;
    this.storage.setItem(KEY(this.userId), JSON.stringify(items));
    for (const l of this.listeners) l();
  }
}

export type ResolveOutcome = { kind: 'done' } | { kind: 'conflict_again' } | { kind: 'failed'; message: string };

/**
 * "Keep mine": sends the new mutation and updates the list. If the record
 * changed yet again, the conflict stays with the newest server values.
 */
export async function keepMine(
  push: (m: MutationBody[]) => Promise<PushResult[]>,
  store: ConflictStore,
  c: WebConflict,
  now: string,
): Promise<ResolveOutcome> {
  // garp-stage2-web N5: without the server's version there is nothing safe to send.
  if (!c.server) return { kind: 'failed', message: 'This issue has no server version to compare with. Reload the page and choose again.' };
  const m = resolveKeepMine(c, now);
  if (!m) {
    store.remove(c.key);
    return { kind: 'done' };
  }
  const [r] = await push([m]);
  if (!r) return { kind: 'failed', message: 'No answer for this change.' };
  if (r.status === 'applied' || r.status === 'unchanged') {
    store.remove(c.key);
    return { kind: 'done' };
  }
  if (r.status === 'conflict' && isReason(r.reason)) {
    store.remove(c.key);
    const { message: _old, ...rest } = c;
    store.add({ ...rest, key: m.mutation_id, reason: r.reason, fields: r.fields ?? [], server: r.row ?? null, ...(r.message ? { message: r.message } : {}), at: now });
    return { kind: 'conflict_again' };
  }
  return { kind: 'failed', message: r.message ?? `The server answered "${r.status}".` };
}
