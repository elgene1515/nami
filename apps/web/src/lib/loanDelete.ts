// Deleting a loan together with its entries (03-sync.md, sections 9 and 12;
// garp-stage2-web M1). Stage 5: the steps moved to parentDelete.ts, which
// stashes use too; the loan's messages stay the same.
import { nowIso } from '@nami/shared';
import type { NamiApi } from '../api/client';
import type { Loan, LoanEntry } from '../api/types';
import { deleteWithChildren, type ParentDeleteOutcome } from './parentDelete';

export type LoanDeleteOutcome = ParentDeleteOutcome;

/** Deletes the loan with its entries, or nothing at all (parentDelete.ts). */
export function deleteLoan(
  api: Pick<NamiApi, 'push' | 'loans' | 'loanEntries'>,
  shown: Loan,
  shownEntries: LoanEntry[],
  now: () => string = nowIso,
): Promise<LoanDeleteOutcome> {
  return deleteWithChildren(
    api,
    {
      parent: 'loans',
      child: 'loan_entries',
      parents: () => api.loans(),
      children: (id) => api.loanEntries(id),
      words: { one: 'loan', child: 'entry', children: 'entries', aChild: 'An entry' },
    },
    shown,
    shownEntries,
    now,
  );
}
