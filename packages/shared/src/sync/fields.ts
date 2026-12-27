// How the conflict rule treats each field (03-sync.md, section 9).
//   M = money or meaning: a concurrent change on two devices is a conflict.
//   D = display only: the later change to reach the server wins quietly.
import { ENTITIES, ROW_FIELDS, type Entity } from '../entities';

/** Travel with a change but are never compared. */
export const META_FIELDS: ReadonlySet<string> = new Set(['created_at', 'updated_at']);

/** Set once at create; an update or delete can never change them. */
export const IDENTITY_FIELDS: ReadonlySet<string> = new Set(['id', 'user_id']);

/** Compared as "set or not set", whatever the timestamp. */
export const SET_OR_NOT_FIELDS: ReadonlySet<string> = new Set(['deleted_at', 'archived_at']);

export const DISPLAY_FIELDS: Record<Entity, readonly string[]> = {
  wallets: ['icon', 'color', 'sort_order', 'archived_at'],
  categories: ['icon', 'color', 'sort_order', 'archived_at'],
  stashes: ['icon', 'color', 'sort_order', 'archived_at'],
  loans: ['archived_at'],
  transactions: [],
  stash_movements: [],
  loan_entries: [],
  spending_limits: [],
};

/** Fields a mutation may change: everything except identity and meta fields. */
export const DATA_FIELDS: Record<Entity, readonly string[]> = Object.fromEntries(
  ENTITIES.map((e) => [e, ROW_FIELDS[e].filter((f) => !IDENTITY_FIELDS.has(f) && !META_FIELDS.has(f))]),
) as unknown as Record<Entity, readonly string[]>;

export function isDisplayField(entity: Entity, field: string): boolean {
  return DISPLAY_FIELDS[entity].includes(field);
}

/** Money/meaning fields of a table (includes deleted_at). */
export function mFields(entity: Entity): string[] {
  return DATA_FIELDS[entity].filter((f) => !isDisplayField(entity, f));
}

/** Which fields point at which parent table (server checks these on writes). */
export const REFERENCES: Record<Entity, ReadonlyArray<{ field: string; entity: Entity }>> = {
  wallets: [],
  categories: [],
  stashes: [],
  transactions: [
    { field: 'wallet_id', entity: 'wallets' },
    { field: 'to_wallet_id', entity: 'wallets' },
    { field: 'category_id', entity: 'categories' },
  ],
  stash_movements: [
    { field: 'stash_id', entity: 'stashes' },
    { field: 'wallet_id', entity: 'wallets' },
  ],
  loans: [{ field: 'wallet_id', entity: 'wallets' }],
  loan_entries: [
    { field: 'loan_id', entity: 'loans' },
    { field: 'wallet_id', entity: 'wallets' },
  ],
  // Stage 5: a category with a live limit cannot be deleted (the apps move or delete the limit first).
  spending_limits: [{ field: 'category_id', entity: 'categories' }],
};

/** Which rows point at a table: the reverse of REFERENCES (a delete of a parent with live children is a conflict). */
export const CHILDREN: Record<Entity, ReadonlyArray<{ entity: Entity; field: string }>> = (() => {
  const out = Object.fromEntries(Object.keys(REFERENCES).map((e) => [e, [] as Array<{ entity: Entity; field: string }>])) as Record<
    Entity,
    Array<{ entity: Entity; field: string }>
  >;
  for (const [child, refs] of Object.entries(REFERENCES) as Array<[Entity, (typeof REFERENCES)[Entity]]>) {
    for (const r of refs) out[r.entity].push({ entity: child, field: r.field });
  }
  return out;
})();
