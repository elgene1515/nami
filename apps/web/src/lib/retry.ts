// Saving again after an unclear failure (garp-stage2-web S2). When the API
// may have saved a change but the answer was lost (network error, timeout),
// pressing Save again must send the same mutations (same row IDs, same
// mutation IDs): the server's log then answers them without saving twice.
import type { MutationBody } from '@nami/shared';
import { ApiRequestError } from '../api/client';

/**
 * True when a save may or may not have reached the server: no answer, a
 * timeout, or a 5xx (a proxy can answer 502 or 504 after the API saved).
 * Sending the same mutations again is always safe (the server's log).
 */
export function isUnclear(e: unknown): boolean {
  return e instanceof ApiRequestError && (e.code === 'network' || e.code === 'timeout' || e.status >= 500);
}

export const UNCLEAR_SAVE =
  'The change may or may not have been saved. Press Save again to send the same change once more (it will not be saved twice), or close the form and reload.';

export const CHANGED_AFTER_UNCLEAR =
  'The last save may or may not have gone through. Close the form and reload the page before doing anything else here.';

// Fields that differ between two builds of the same form (new IDs, new clock).
const VOLATILE = new Set(['id', 'created_at', 'updated_at']);

/**
 * Remembers the mutations of a save that failed in an unclear way, so the
 * next Save sends exactly them again (if the form was not changed since).
 */
export class RetryGuard {
  private pending: { mutations: MutationBody[]; signature: string } | null = null;

  /** What to send for this Save: the kept mutations after an unclear failure, else the new ones; null = refuse. */
  next(built: MutationBody[]): MutationBody[] | null {
    if (!this.pending) return built;
    return saveSignature(built) === this.pending.signature ? this.pending.mutations : null;
  }

  /** After a push: keep what was sent if the failure was unclear, else forget it. */
  settle(sent: MutationBody[], error: unknown): void {
    this.pending = error !== undefined && isUnclear(error) ? { mutations: sent, signature: saveSignature(sent) } : null;
  }
}

/**
 * What a save means, without the parts that change on every build: two builds
 * of the same, unchanged form give the same signature.
 */
export function saveSignature(mutations: MutationBody[]): string {
  return JSON.stringify(
    mutations.map((m) => {
      const set = Object.entries(m.set)
        .filter(([k]) => !VOLATILE.has(k))
        // A delete or archive stamps the time: only "set or not" matters.
        .map(([k, v]) => [k, k === 'deleted_at' || k === 'archived_at' ? v !== null : v])
        .sort(([a], [b]) => String(a).localeCompare(String(b)));
      return [m.entity, m.op, m.op === 'create' ? null : m.id, set, m.expect];
    }),
  );
}
