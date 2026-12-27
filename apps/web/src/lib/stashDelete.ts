// Stage 5: deleting a stash together with its movements (the user's
// request), the same way as a loan with its entries (parentDelete.ts): the
// movements first, then the stash, all or nothing. The money the stash held
// is then free again in its wallets (available goes up; balances stay); a
// wallet whose share was below 0 has that much less available (garp-stage5 M2).
import { nowIso, stashByWallet, stashDeleteText } from '@nami/shared';
import type { NamiApi } from '../api/client';
import type { Stash, StashMovement } from '../api/types';
import { deleteWithChildren, type ParentDeleteOutcome } from './parentDelete';

/** Deletes the stash with its movements, or nothing at all. */
export function deleteStash(
  api: Pick<NamiApi, 'push' | 'stashes' | 'stashMovements'>,
  shown: Stash,
  shownMovements: StashMovement[],
  now: () => string = nowIso,
): Promise<ParentDeleteOutcome> {
  return deleteWithChildren(
    api,
    {
      parent: 'stashes',
      child: 'stash_movements',
      parents: () => api.stashes(),
      children: (id) => api.stashMovements(id),
      words: { one: 'stash', child: 'movement', children: 'movements', aChild: 'A movement' },
    },
    shown,
    shownMovements,
    now,
  );
}

/** The confirm text: what is deleted, and how each wallet's available balance changes. */
export function stashDeleteQuestion(stash: Stash, movements: readonly StashMovement[], walletName: (id: string) => string | undefined): string {
  return stashDeleteText(stash, movements.length, stashByWallet(movements), walletName);
}

