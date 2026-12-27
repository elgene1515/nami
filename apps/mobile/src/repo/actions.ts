// Saves that touch more than one row, each in one SQLite transaction.
import { defaultCategoryRows } from '@nami/shared';
import { sql } from 'drizzle-orm';
import { getRow, insertRow, listRows } from '../db/rows';
import type { Q } from '../db/types';
import { SaveError, deleteLocal, updateLocal } from './outbox';

/**
 * Deletes a loan and its entries (03-sync.md, section 12): the entry deletes
 * are queued before the loan's, so the server never sees the loan deleted
 * while it still has live entries.
 */
export function deleteLoanWithEntries(db: Q, loanId: string, now: string): number {
  return db.transaction((tx) => {
    const entries = listRows(tx, 'loan_entries', sql`loan_id = ${loanId} AND deleted_at IS NULL`);
    for (const e of entries) deleteLocal(tx, 'loan_entries', e.id, now);
    deleteLocal(tx, 'loans', loanId, now);
    return entries.length;
  });
}

/**
 * Stage 5: deletes a stash and its movements (soft deletes, synced): the
 * movement deletes are queued before the stash's, so the server never sees
 * the stash deleted while it still has live movements. The money it held goes
 * back to each wallet's available balance (balances do not change).
 */
export function deleteStashWithMovements(db: Q, stashId: string, now: string): number {
  return db.transaction((tx) => {
    const stash = getRow(tx, 'stashes', stashId);
    if (!stash || stash.deleted_at) throw new SaveError('This stash is not on this phone any more.');
    const movements = listRows(tx, 'stash_movements', sql`stash_id = ${stashId} AND deleted_at IS NULL`);
    for (const m of movements) deleteLocal(tx, 'stash_movements', m.id, now);
    deleteLocal(tx, 'stashes', stashId, now);
    return movements.length;
  });
}

export interface CategoryDeleteResult {
  moved: number;
  /** Transactions of the other kind (the category's kind was changed after they were added): moved to "No category". */
  uncategorized: number;
  /** Stage 5: spending limits moved to the other category. */
  limitsMoved: number;
  /** Stage 5: spending limits deleted (when the transactions go to "No category", a limit on the category has nothing left to count). */
  limitsDeleted: number;
}

/**
 * Deletes a category the way the web does: its transactions first move to
 * another category of the same kind, or to "No category", with normal
 * updates; then the category is deleted. All in one transaction.
 * Stage 5: its spending limits move with the transactions to the other
 * category, or are deleted when "No category" is picked (a limit with no
 * category would count all spending, which is not what it was set for).
 */
export function deleteCategoryWithMove(db: Q, categoryId: string, moveTo: string | null, now: string): CategoryDeleteResult {
  return db.transaction((tx) => {
    const category = getRow(tx, 'categories', categoryId);
    if (!category || category.deleted_at) throw new SaveError('This category is not on this phone any more.');
    if (moveTo !== null) {
      const target = getRow(tx, 'categories', moveTo);
      if (!target || target.id === categoryId || target.deleted_at || target.archived_at || target.kind !== category.kind) {
        throw new SaveError(`Pick another ${String(category.kind)} category that is not archived, or "No category".`);
      }
    }
    let moved = 0;
    let uncategorized = 0;
    for (const t of listRows(tx, 'transactions', sql`category_id = ${categoryId} AND deleted_at IS NULL`)) {
      // The server refuses an expense in an income category (and the other way round).
      const dest = moveTo !== null && t.kind !== category.kind ? null : moveTo;
      if (dest !== moveTo) uncategorized++;
      updateLocal(tx, 'transactions', t.id, { category_id: dest }, now);
      moved++;
    }
    let limitsMoved = 0;
    let limitsDeleted = 0;
    for (const l of listRows(tx, 'spending_limits', sql`category_id = ${categoryId} AND deleted_at IS NULL`)) {
      if (moveTo !== null && category.kind === 'expense') {
        updateLocal(tx, 'spending_limits', l.id, { category_id: moveTo }, now);
        limitsMoved++;
      } else {
        deleteLocal(tx, 'spending_limits', l.id, now);
        limitsDeleted++;
      }
    }
    deleteLocal(tx, 'categories', categoryId, now);
    return { moved, uncategorized, limitsMoved, limitsDeleted };
  });
}

/**
 * The default categories (02-schema.md, section 4.3): the server made the same
 * rows (same fixed IDs) when the user was created, so they are stored as synced
 * and never queued. A pull later brings their current state.
 */
export function seedDefaultCategories(db: Q, userId: string, now: string): void {
  db.transaction((tx) => {
    for (const row of defaultCategoryRows(userId, now)) {
      if (!getRow(tx, 'categories', row.id)) insertRow(tx, 'categories', { ...row, sync_status: 'synced', synced_seq: null });
    }
  });
}
