// Deleting a category (the user's request, 2026-12-22). Transaction history
// is never lost or left pointing at a deleted category: the transactions
// that use it are first moved to a category the user picks (same kind) or to
// "No category", then the category is deleted. Everything goes through
// /sync/push; if another device adds a transaction to the category in the
// meantime, the server's rule 9 (has_children) refuses the delete.
// Stage 5: its spending limits move with the transactions to the picked
// category, or are deleted with "No category" (a limit with no category would
// count all spending, which is not what it was set for). If the category then
// stays (a transaction added on another device meanwhile, a lost connection),
// the limits this run deleted are brought back (self-review).
import { buildDelete, buildRestore, mFields, nowIso, todayLocal, type MutationBody } from '@nami/shared';
import type { NamiApi } from '../api/client';
import type { Category, SpendingLimit } from '../api/types';
import { deleteMutation, updateMutation } from './mutations';
import { pushInParts, wentThrough } from './save';

export type CategoryDeleteOutcome =
  | { kind: 'deleted'; moved: number; uncategorized: number; limitsMoved: number; limitsDeleted: number }
  | { kind: 'failed'; message: string };

type Api = Pick<NamiApi, 'push' | 'categories' | 'transactions' | 'spendingLimits'>;

/** Stage 5: how many spending limits count this category. */
export async function categoryLimits(api: Pick<NamiApi, 'spendingLimits'>, categoryId: string): Promise<number> {
  return (await api.spendingLimits(todayLocal())).filter((l) => l.category_id === categoryId).length;
}

/** The most rows one list call returns (the API's maximum). */
const PAGE = 1000;

/** How many live transactions use the category (PAGE means "PAGE or more"). */
export async function categoryUses(api: Pick<NamiApi, 'transactions'>, categoryId: string): Promise<number> {
  return (await api.transactions({ category_id: categoryId, limit: PAGE })).length;
}

/**
 * Moves the category's transactions to `moveTo` (a live category of the same
 * kind, or null for "No category"), then deletes the category.
 */
export async function deleteCategory(api: Api, shown: Category, moveTo: string | null, now: () => string = nowIso): Promise<CategoryDeleteOutcome> {
  const categories = await api.categories();
  const category = categories.find((c) => c.id === shown.id);
  if (!category) return { kind: 'failed', message: 'This category is no longer on the server. Reload the page.' };
  // The delete-vs-edit rule: a name or kind changed elsewhere since the page
  // showed it stops the delete, as a conflict would (03-sync section 9).
  if (mFields('categories').some((f) => JSON.stringify(category[f as keyof Category]) !== JSON.stringify(shown[f as keyof Category]))) {
    return { kind: 'failed', message: 'This category was changed on another device. Nothing was moved or deleted. Reload the page and try again.' };
  }
  if (moveTo !== null) {
    const target = categories.find((c) => c.id === moveTo);
    if (!target || target.id === category.id || target.kind !== category.kind || target.archived_at) {
      return { kind: 'failed', message: `Pick another ${category.kind} category that is not archived, or "No category".` };
    }
  }

  let moved = 0;
  // A transaction of the other kind (the category's kind was changed after it
  // was added) cannot go to a category of this kind: the server refuses that
  // pair. It goes to "No category" instead and is counted (garp-recheck R2).
  let uncategorized = 0;
  // Stage 5: the limits moved with the transactions, and the ones this run
  // deleted or may have deleted (an answer lost): only those are brought back.
  let limitsMoved = 0;
  const limitsDeleted = new Map<string, { limit: SpendingLimit; deletedAt: unknown }>();
  const stopped = (why: string, limitsNote = '') => {
    const movedNote = moved ? ` ${moved} ${moved === 1 ? 'transaction was' : 'transactions were'} already moved and stay${moved === 1 ? 's' : ''} where ${moved === 1 ? 'it is' : 'they are'} now.` : '';
    const limitsMovedNote = limitsMoved ? ` ${limitsMoved} spending ${limitsMoved === 1 ? 'limit' : 'limits'} moved with them.` : '';
    return { kind: 'failed' as const, message: `${why} The category was not deleted.${movedNote}${limitsMovedNote}${limitsNote} Reload the page and try again.` };
  };
  /** Brings back the limits this run deleted that the server now shows as deleted; says how it went. */
  const limitsBack = async (): Promise<string> => {
    if (limitsDeleted.size === 0) return '';
    try {
      const live = new Set((await api.spendingLimits(todayLocal())).map((l) => l.id));
      const restores = [...limitsDeleted.values()]
        .filter(({ limit }) => !live.has(limit.id))
        .map(({ limit, deletedAt }) => buildRestore('spending_limits', { ...limit, deleted_at: deletedAt }, now()));
      if (restores.length === 0) return '';
      const answers = await pushInParts(api, restores);
      if (answers.length === restores.length && answers.every(wentThrough)) return ' Its spending limits were brought back.';
      return ' Some of its spending limits were deleted and could not be brought back: add them again.';
    } catch {
      return ' This page cannot tell whether its spending limits were deleted: check them.';
    }
  };

  try {
    // Page by page until none is left (a page holds at most PAGE rows).
    for (let round = 0; round < 100; round++) {
      const uses = await api.transactions({ category_id: category.id, limit: PAGE });
      if (uses.length === 0) break;
      const moves = [];
      for (const t of uses) {
        const dest = moveTo !== null && t.kind !== category.kind ? null : moveTo;
        if (dest !== moveTo) uncategorized++;
        const built = updateMutation('transactions', t, { category_id: dest }, now());
        if (built === null) continue;
        if (!built.ok) return stopped(`A transaction could not be moved: ${built.errors.join('; ')}.`);
        moves.push(built.mutation);
      }
      const answers = await pushInParts(api, moves);
      moved += answers.filter((r) => r.status === 'applied').length;
      if (answers.length !== moves.length || !answers.every(wentThrough)) {
        const refused = answers.find((r) => !wentThrough(r));
        return stopped(refused?.message ? `A transaction was not moved: ${refused.message}.` : 'A transaction was changed on another device or refused.');
      }
    }

    // Stage 5: the limits on it, moved with the transactions or deleted.
    const limits = (await api.spendingLimits(todayLocal())).filter((l) => l.category_id === category.id);
    const keepLimits = moveTo !== null && category.kind === 'expense';
    const limitChanges: MutationBody[] = [];
    for (const l of limits) {
      if (!keepLimits) {
        limitChanges.push(deleteMutation('spending_limits', l, now()));
        continue;
      }
      const built = updateMutation('spending_limits', l, { category_id: moveTo }, now());
      if (built === null) continue;
      if (!built.ok) return stopped(`A spending limit could not be moved: ${built.errors.join('; ')}.`);
      limitChanges.push(built.mutation);
    }
    const byId = new Map(limits.map((l) => [l.id, l]));
    const recording: Pick<NamiApi, 'push'> = {
      push: async (ms) => {
        const note = (m: MutationBody) => {
          const limit = byId.get(m.id);
          if (m.op === 'delete' && limit) limitsDeleted.set(m.id, { limit, deletedAt: m.set.deleted_at });
        };
        try {
          const answers = await api.push(ms);
          const answerOf = new Map(answers.map((r) => [r.mutation_id, r]));
          for (const m of ms) {
            const r = answerOf.get(m.mutation_id);
            if (m.op === 'update' && r?.status === 'applied') limitsMoved++;
            if (!r || r.status === 'applied') note(m);
          }
          return answers;
        } catch (e) {
          ms.forEach(note);
          throw e;
        }
      },
    };
    if (limitChanges.length) {
      const answers = await pushInParts(recording, limitChanges);
      if (answers.length !== limitChanges.length || !answers.every(wentThrough)) {
        const refused = answers.find((r) => !wentThrough(r));
        return stopped(
          refused?.message ? `A spending limit was not changed: ${refused.message}.` : 'A spending limit was changed on another device or refused.',
          await limitsBack(),
        );
      }
    }

    const [r] = await api.push([buildDelete('categories', category, now())]);
    if (r && wentThrough(r)) {
      return {
        kind: 'deleted',
        moved,
        uncategorized,
        limitsMoved,
        limitsDeleted: limitsDeleted.size,
      };
    }
    return stopped(
      r?.status === 'conflict' && r.reason === 'has_children'
        ? 'A transaction or a spending limit was added to it on another device meanwhile.'
        : r?.status === 'conflict'
          ? 'It was changed on another device.'
          : (r?.message ?? `The server answered "${r?.status ?? 'nothing'}".`),
      await limitsBack(),
    );
  } catch (e) {
    // A connection failure part way: say what is known; moving again is safe.
    // The category's own delete may have gone through with its answer lost:
    // then its limits stay deleted (they would point at a deleted category).
    let gone = false;
    try {
      gone = !(await api.categories()).some((c) => c.id === category.id);
    } catch {
      /* still offline: limitsBack says it cannot tell */
    }
    if (gone) return { kind: 'deleted', moved, uncategorized, limitsMoved, limitsDeleted: limitsDeleted.size };
    return stopped(`The connection failed (${e instanceof Error ? e.message : String(e)}). Some transactions may have been moved.`, await limitsBack());
  }
}
