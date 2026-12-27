// Deleting a parent together with its children: a loan with its entries
// (03-sync.md, sections 9 and 12; garp-stage2-web M1) and, since stage 5, a
// stash with its movements. The API has no single "delete it and its
// children" call, so the web does it in steps and undoes the first step when
// the last one does not go through: the user never ends up with a parent
// without its children, or with "Nothing was saved" after children were
// deleted. The children go first, as the server's has_children rule needs.
import { buildDelete, buildRestore, mFields, nowIso, type Entity, type MutationBody } from '@nami/shared';
import type { NamiApi } from '../api/client';
import { pushInParts, wentThrough } from './save';

export type ParentDeleteOutcome = { kind: 'deleted' } | { kind: 'failed'; message: string };

type Row = Readonly<Record<string, unknown>> & { id: string };

/** What to delete, how to read it again, and the words for the messages. */
export interface ParentKind<P extends Row, C extends Row> {
  parent: Entity;
  child: Entity;
  /** the parents on the server now */
  parents: () => Promise<P[]>;
  /** a parent's live children on the server now */
  children: (parentId: string) => Promise<C[]>;
  words: {
    /** "loan" */
    one: string;
    /** "entry" */
    child: string;
    /** "entries" */
    children: string;
    /** "An entry" */
    aChild: string;
  };
}

/**
 * 1. Reads the parent and its children again. Stops before deleting anything
 *    if the parent's synced fields changed on another device, or the
 *    children are not the ones this page shows.
 * 2. Deletes the children (in parts of up to 100), then the parent.
 * 3. If any step does not go through, brings back the children it deleted.
 */
export async function deleteWithChildren<P extends Row, C extends Row>(
  api: Pick<NamiApi, 'push'>,
  kind: ParentKind<P, C>,
  shown: P,
  shownChildren: readonly C[],
  now: () => string = nowIso,
): Promise<ParentDeleteOutcome> {
  const w = kind.words;
  const reload = 'Nothing was deleted. Reload the page and try again.';
  const check = `Reload the page, check the ${w.one} and its ${w.children}, and add back any ${w.child} that is missing.`;

  const parent = (await kind.parents()).find((p) => p.id === shown.id);
  if (!parent) return { kind: 'failed', message: `This ${w.one} is no longer on the server. Reload the page.` };
  const field = (row: P, f: string) => JSON.stringify(row[f]);
  if (mFields(kind.parent).some((f) => field(parent, f) !== field(shown, f))) {
    return { kind: 'failed', message: `This ${w.one} was changed on another device. ${reload}` };
  }
  const children = await kind.children(parent.id);
  const known = new Set(shownChildren.map((c) => c.id));
  if (children.length !== known.size || children.some((c) => !known.has(c.id))) {
    return { kind: 'failed', message: `This ${w.one}'s ${w.children} changed on another device. ${reload}` };
  }

  // Step 2a: the children.
  const childDeletes = children.map((c) => buildDelete(kind.child, c, now()));
  // The children this run deleted, or may have deleted (answer lost). Only
  // these are brought back, never one another device deleted (garp-recheck R4).
  const ours = new Set<string>();
  const recording: Pick<NamiApi, 'push'> = {
    push: async (ms) => {
      try {
        const answers = await api.push(ms);
        const byId = new Map(answers.map((r) => [r.mutation_id, r]));
        for (const m of ms) {
          const r = byId.get(m.mutation_id);
          if (!r || r.status === 'applied') ours.add(m.id);
        }
        return answers;
      } catch (e) {
        for (const m of ms) ours.add(m.id);
        throw e;
      }
    },
  };
  const undoAll = (why: string) =>
    undo(
      api,
      kind,
      parent.id,
      children.filter((c) => ours.has(c.id)),
      childDeletes,
      why,
      { reload, check },
      now,
    );
  try {
    const answers = await pushInParts(recording, childDeletes);
    if (answers.length !== childDeletes.length || !answers.every(wentThrough)) {
      return undoAll(`${w.aChild} was changed on another device or refused.`);
    }
  } catch (e) {
    // Some parts may have been applied, or applied with the answer lost.
    return undoAll(`The connection failed (${messageOf(e)}).`);
  }

  // Step 2b: the parent.
  try {
    const [r] = await api.push([buildDelete(kind.parent, parent, now())]);
    if (r && wentThrough(r)) return { kind: 'deleted' };
    const why =
      r?.status === 'conflict' && r.reason === 'has_children'
        ? `The ${w.one} has ${article(w.child)} ${w.child} this page does not show (added on another device).`
        : r?.status === 'conflict'
          ? `The ${w.one} was changed on another device.`
          : (r?.message ?? `The server answered "${r?.status ?? 'nothing'}" for the ${w.one}.`);
    return undoAll(why);
  } catch (e) {
    // The parent's delete may have been applied with its answer lost: look before undoing.
    try {
      if (!(await kind.parents()).some((p) => p.id === parent.id)) return { kind: 'deleted' };
    } catch {
      return { kind: 'failed', message: `The connection failed (${messageOf(e)}), so this page cannot tell whether the ${w.one} was deleted. ${check}` };
    }
    return undoAll(`The connection failed (${messageOf(e)}) and the ${w.one} was not deleted.`);
  }
}

/**
 * Brings back the given children (the ones this run deleted, or may have)
 * that the server now shows as deleted. It asks the server instead of
 * trusting the answers, because an answer can be lost after the server
 * applied a part (self-review).
 */
async function undo<P extends Row, C extends Row>(
  api: Pick<NamiApi, 'push'>,
  kind: ParentKind<P, C>,
  parentId: string,
  children: C[],
  deletes: MutationBody[],
  why: string,
  say: { reload: string; check: string },
  now: () => string,
): Promise<ParentDeleteOutcome> {
  const w = kind.words;
  let restores: MutationBody[];
  try {
    const live = new Set((await kind.children(parentId)).map((c) => c.id));
    restores = children
      .filter((c) => !live.has(c.id))
      .map((c) => {
        // The restore expects "deleted"; the time this delete sent will do.
        const deletedAt = deletes.find((d) => d.id === c.id)?.set.deleted_at ?? now();
        return buildRestore(kind.child, { ...c, deleted_at: deletedAt }, now());
      });
  } catch {
    return { kind: 'failed', message: `${why} This page cannot tell which ${w.children} were deleted. ${say.check}` };
  }
  if (restores.length === 0) return { kind: 'failed', message: `${why} ${say.reload}` };
  try {
    const answers = await pushInParts(api, restores);
    if (answers.length === restores.length && answers.every(wentThrough)) {
      return { kind: 'failed', message: `${why} The ${w.children} already deleted were brought back. ${say.reload}` };
    }
  } catch {
    /* reported below */
  }
  return { kind: 'failed', message: `${why} Some deleted ${w.children} could not be brought back. ${say.check}` };
}

const article = (word: string) => (/^[aeiou]/i.test(word) ? 'an' : 'a');
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
