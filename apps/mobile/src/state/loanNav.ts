// After deleting a loan on the phone (2026-12-29, as on the web): its person's
// screen while they still have loans on that side, else the Loans list. A loan
// opens from its person's screen, so that screen is right underneath and Back
// shows it, as before. When it was their last loan there, the Loans list
// instead of an empty person screen; the list starts from its remembered
// filters, as after any Back. If the loan was moved to another person or side
// before it was deleted, the screen underneath is not theirs any more: the
// list with their screen on top, as if opened from it.
import { personKey, type AfterLoanDelete } from '@nami/shared';

/** The person's screen on the stack (nav.tsx's 'loanPerson' route; this file stays free of the screens' code). */
export interface PersonRoute {
  name: 'loanPerson';
  direction: 'lent' | 'borrowed';
  counterparty: string;
}

/** The navigation calls this needs (useNav() gives them). */
export interface LoanNav {
  stack: ReadonlyArray<{ name: string }>;
  back(): unknown;
  setTab(tab: 'loans'): void;
  push(route: PersonRoute): void;
}

const isPerson = (r: { name: string } | undefined): r is PersonRoute => r?.name === 'loanPerson';

/** `loanId`: the deleted loan's. */
export function leaveDeletedLoan(nav: LoanNav, next: AfterLoanDelete, loanId: string): void {
  if (next.to === 'list') {
    nav.setTab('loans');
    return;
  }
  // Back only from the deleted loan's own screen with their screen right under it; anything else draws their screen anew.
  const top = nav.stack.at(-1) as { name: string; id?: unknown } | undefined;
  const under = top?.name === 'loan' && top.id === loanId ? nav.stack.at(-2) : undefined;
  if (isPerson(under) && personKey(under.direction, under.counterparty) === personKey(next.direction, next.name)) {
    nav.back();
    return;
  }
  nav.setTab('loans');
  nav.push({ name: 'loanPerson', direction: next.direction, counterparty: next.name });
}
