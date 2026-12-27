// Sends a save and says what happened, in words a form can show.
import { MAX_BATCH, nowIso, type MutationBody, type PushResult } from '@nami/shared';
import type { NamiApi } from '../api/client';
import { ConflictStore, conflictFromResult, CHOICES, type WebConflict } from './conflicts';

export type SaveOutcome =
  | { kind: 'saved'; results: PushResult[] }
  | { kind: 'conflict'; message: string; conflicts: WebConflict[] }
  | { kind: 'rejected'; message: string }
  | { kind: 'deferred'; message: string };

const ENTITY_WORDS: Record<string, string> = {
  wallets: 'wallet',
  categories: 'category',
  transactions: 'transaction',
  stashes: 'stash',
  stash_movements: 'stash movement',
  loans: 'loan',
  loan_entries: 'loan entry',
  spending_limits: 'spending limit',
};

export const wentThrough = (r: PushResult) => r.status === 'applied' || r.status === 'unchanged';

/**
 * Pushes the mutations in order, at most MAX_BATCH per request (the API's
 * limit). A later part is sent only when every change before it went
 * through, because it may depend on them. Returns the answers received (fewer
 * than the mutations when it stopped early).
 */
export async function pushInParts(api: Pick<NamiApi, 'push'>, mutations: MutationBody[]): Promise<PushResult[]> {
  const results: PushResult[] = [];
  for (let i = 0; i < mutations.length; i += MAX_BATCH) {
    const answers = await api.push(mutations.slice(i, i + MAX_BATCH));
    results.push(...answers);
    if (answers.length !== Math.min(MAX_BATCH, mutations.length - i) || !answers.every(wentThrough)) break;
  }
  return results;
}

/**
 * Sends a save (pushInParts). Conflicts are kept in the conflict list; the
 * form gets the first problem to show. Only "applied" and "unchanged" count
 * as saved: any other answer, including one this version does not know,
 * is a failure (garp-stage2-web M2).
 */
export async function save(api: Pick<NamiApi, 'push'>, conflicts: ConflictStore, mutations: MutationBody[]): Promise<SaveOutcome> {
  if (mutations.length === 0) return { kind: 'saved', results: [] };
  const results = await pushInParts(api, mutations);

  const at = nowIso();
  const sent = new Map(mutations.map((m) => [m.mutation_id, m]));
  const found: WebConflict[] = [];
  for (const r of results) {
    const m = sent.get(r.mutation_id);
    const c = m ? conflictFromResult(m, r, at) : null;
    if (c) {
      conflicts.add(c);
      found.push(c);
    }
  }
  if (results.length === mutations.length && results.every(wentThrough)) return { kind: 'saved', results };

  // A save of several changes (a loan's entries) can go through in part.
  const partly = mutations.length > 1 && results.some(wentThrough);
  const unsent = mutations.length - results.length;
  const notSent = unsent > 0 ? ` ${unsent} later changes were not sent.` : '';
  const review = found.length ? ` ${found.length} ${found.length === 1 ? 'change needs' : 'changes need'} your review in Sync issues.` : '';
  const rest = (partly ? ' Other changes in this save went through.' : '') + notSent;

  const rejected = results.find((r) => r.status === 'rejected');
  if (rejected) {
    return { kind: 'rejected', message: (rejected.message ?? 'The server did not accept this change.') + rest + review };
  }
  if (found.length) {
    const first = found[0]!;
    return {
      kind: 'conflict',
      message: partly
        ? `${CHOICES[first.reason].title}. Part of this save went through; open Sync issues to choose for the rest.${notSent}`
        : `${CHOICES[first.reason].title}. Nothing was saved; open Sync issues to choose.`,
      conflicts: found,
    };
  }
  const deferred = results.find((r) => r.status === 'deferred');
  if (deferred) {
    const what = deferred.parent ? (ENTITY_WORDS[deferred.parent.entity] ?? deferred.parent.entity) : 'record';
    return {
      kind: 'deferred',
      message:
        (deferred.reason === 'row_missing'
          ? 'This record is not on the server. Reload the page.'
          : `The linked ${what} is not on the server. Reload the page and pick another one.`) + rest,
    };
  }
  // Fail closed: an answer this version does not know, or a missing answer.
  const odd = results.find((r) => !wentThrough(r));
  const what = odd ? `"${odd.status}${odd.reason ? ` / ${odd.reason}` : ''}"` : 'no answer for every change';
  return {
    kind: 'rejected',
    message: `${odd?.message ? `${odd.message} ` : ''}The server answered ${what}, so this was not saved as you meant. Reload the page and check.${rest}`,
  };
}
