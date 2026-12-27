// What the read endpoints return (apps/api/src/routes/read.ts): full wire
// rows with server_seq, plus computed totals.
import type {
  AccountUser,
  CategoryRow,
  LoanEntryRow,
  LoanRow,
  SpendingLimitRow,
  StashMovementRow,
  StashRow,
  TransactionRow,
  WalletRow,
} from '@nami/shared';

type Synced<T> = T & { server_seq: number };

export type Wallet = Synced<WalletRow> & {
  balance_minor: number;
  stashed_minor: number;
  available_minor: number;
};
export type Category = Synced<CategoryRow>;
export type Transaction = Synced<TransactionRow>;
export type Stash = Synced<StashRow> & {
  saved_minor: number;
  by_wallet: Array<{ wallet_id: string; saved_minor: number }>;
};
export type StashMovement = Synced<StashMovementRow>;
export type Loan = Synced<LoanRow> & {
  outstanding_minor: number;
  settled: boolean;
  /** stage 4: charges so far, and payments plus write-offs so far */
  charged_minor: number;
  settled_minor: number;
};
export type LoanEntry = Synced<LoanEntryRow>;
/** Stage 5: a spending limit with the window it counts today and the spending in it (GET /api/spending-limits). */
export type SpendingLimit = Synced<SpendingLimitRow> & { from: string; to: string; spent_minor: number };

/**
 * The signed-in user (stage 4 part B: personal details, has_pin). A sign-in
 * saved by an older version of the page has only the first three, so the
 * rest may be missing until the next sign-in or GET /api/me.
 */
export type User = Pick<AccountUser, 'id' | 'email' | 'display_name'> & Partial<Omit<AccountUser, 'id' | 'email' | 'display_name'>>;

export interface Health {
  ok: boolean;
  dataset_id: string;
  schema_version: number;
  min_schema_version: number;
  /** true only when the dev sign-in is on for the API's own PC with DEV_LOGIN_CODE (the page does not use it) */
  dev_login_code_required?: boolean;
}

export interface TransactionFilter {
  from?: string;
  to?: string;
  wallet_id?: string;
  category_id?: string;
  kind?: 'expense' | 'income' | 'transfer';
  /** Stage 5: only transactions with a cost. */
  has_cost?: '1';
  limit?: number;
  /** Stage 5: the next page after this row ("<occurred_on>|<created_at>|<id>"). */
  after?: string;
}
