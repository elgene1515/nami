// Row values -> push mutations, built with the shared builders and checked
// with the shared contract before anything is sent.
import {
  ROW_FIELDS,
  buildCreate,
  buildDelete,
  buildUpdate,
  cleanMutation,
  newId,
  nowIso,
  validateRow,
  type Entity,
  type MutationBody,
} from '@nami/shared';
import type { Values } from './forms';

export type Built = { ok: true; mutation: MutationBody } | { ok: false; errors: string[] };
export type Row = Record<string, unknown> & { id: string };

/** The contract's messages in plain words: "set.amount_minor: ..." -> "amount minor: ...". */
function friendly(errors: string[]): string[] {
  return errors.map((e) => e.replace(/^set\./, '').replace(/^(\w+): /, (_, f: string) => `${f.replace(/_/g, ' ')}: `));
}

/** Only the contract fields of a list row (drops server_seq and computed totals). */
function wireRow(entity: Entity, row: Row): Row {
  const out: Row = { id: row.id };
  for (const f of ROW_FIELDS[entity]) if (f in row) out[f] = row[f];
  return out;
}

export function createMutation(entity: Entity, userId: string, values: Values, now: string = nowIso()): Built {
  const row: Row = { id: newId(), user_id: userId, created_at: now, updated_at: now, deleted_at: null, ...values };
  const mutation = buildCreate(entity, row);
  const check = cleanMutation(mutation, userId);
  return check.ok ? { ok: true, mutation } : { ok: false, errors: friendly(check.errors) };
}

/** An edit of a row as the list showed it; null when nothing changed. */
export function updateMutation(entity: Entity, before: Row, values: Values, now: string = nowIso()): Built | null {
  const mutation = buildUpdate(entity, wireRow(entity, before), values, now);
  if (!mutation) return null;
  const check = cleanMutation(mutation);
  if (!check.ok) return { ok: false, errors: friendly(check.errors) };
  const whole = validateRow(entity, { ...wireRow(entity, before), ...check.set });
  if (!whole.ok) return { ok: false, errors: friendly(whole.errors ?? []) };
  return { ok: true, mutation };
}

export function deleteMutation(entity: Entity, before: Row, now: string = nowIso()): MutationBody {
  return buildDelete(entity, wireRow(entity, before), now);
}

/** Archive, or bring back from the archive (display only: never a conflict). */
export function archiveMutation(entity: Entity, before: Row, archived: boolean, now: string = nowIso()): MutationBody | null {
  return buildUpdate(entity, wireRow(entity, before), { archived_at: archived ? now : null }, now);
}
