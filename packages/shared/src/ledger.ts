// Balance rules (02-schema.md, section 6) as pure functions.
// No total is ever stored: everything is computed from entries, so the result
// is the same in any order of arrival and on every device.
// The SQL views in the API's migration compute exactly the same numbers
// (a test checks that both agree).
import type {
  LoanEntryRow,
  LoanRow,
  StashMovementRow,
  StashRow,
  TransactionRow,
  WalletRow,
} from './entities';
import { MoneyError } from './money';

type Live = { deleted_at: string | null };

export interface LedgerInput {
  wallets: ReadonlyArray<Pick<WalletRow, 'id' | 'opening_balance_minor'> & Live>;
  transactions: ReadonlyArray<
    Pick<TransactionRow, 'id' | 'kind' | 'wallet_id' | 'to_wallet_id' | 'amount_minor'> & {
      /** Stage 5; missing or null counts as 0 (rows made before the field). */
      cost_minor?: number | null;
    } & Live
  >;
  loans: ReadonlyArray<Pick<LoanRow, 'id' | 'direction' | 'principal_minor' | 'wallet_id'> & Live>;
  loan_entries: ReadonlyArray<
    Pick<LoanEntryRow, 'id' | 'loan_id' | 'kind' | 'amount_minor' | 'wallet_id'> & Live
  >;
  stashes: ReadonlyArray<Pick<StashRow, 'id'> & Live>;
  stash_movements: ReadonlyArray<
    Pick<StashMovementRow, 'id' | 'stash_id' | 'wallet_id' | 'kind' | 'amount_minor'> & Live
  >;
}

export interface WalletEntry {
  wallet_id: string;
  delta_minor: number;
  source: 'transaction' | 'transfer_in' | 'loan' | 'loan_entry';
  source_id: string;
}

export interface WalletSummary {
  wallet_id: string;
  balance_minor: number;
  stashed_minor: number;
  available_minor: number;
}

function add(a: number, b: number): number {
  const total = a + b;
  if (!Number.isSafeInteger(total)) throw new MoneyError('Total is too large');
  return total;
}

function addTo(map: Map<string, number>, key: string, delta: number): void {
  map.set(key, add(map.get(key) ?? 0, delta));
}

const live = (r: Live): boolean => r.deleted_at === null;

/**
 * What a transaction does to the wallet that pays (stage 5, with its cost):
 * an expense or a transfer takes amount + cost, an income brings amount - cost.
 * The receiving wallet of a transfer gets the amount only. Same rule as the
 * `wallet_entries` view (API migration 0006).
 */
export function payingDelta(t: { kind: string; amount_minor: number; cost_minor?: number | null }): number {
  const cost = t.cost_minor ?? 0;
  return t.kind === 'income' ? add(t.amount_minor, -cost) : -add(t.amount_minor, cost);
}

/** Every money movement that touches a wallet (mirrors the `wallet_entries` view). */
export function walletEntries(input: LedgerInput): WalletEntry[] {
  const out: WalletEntry[] = [];
  for (const t of input.transactions) {
    if (!live(t)) continue;
    out.push({
      wallet_id: t.wallet_id,
      delta_minor: payingDelta(t),
      source: 'transaction',
      source_id: t.id,
    });
    if (t.kind === 'transfer' && t.to_wallet_id) {
      out.push({ wallet_id: t.to_wallet_id, delta_minor: t.amount_minor, source: 'transfer_in', source_id: t.id });
    }
  }
  const loansById = new Map(input.loans.map((l) => [l.id, l]));
  for (const l of input.loans) {
    if (!live(l) || !l.wallet_id) continue;
    out.push({
      wallet_id: l.wallet_id,
      delta_minor: l.direction === 'lent' ? -l.principal_minor : l.principal_minor,
      source: 'loan',
      source_id: l.id,
    });
  }
  for (const e of input.loan_entries) {
    const loan = loansById.get(e.loan_id);
    // A payment whose loan has not arrived yet (or was deleted) does not count.
    if (!live(e) || e.kind !== 'payment' || !e.wallet_id || !loan || !live(loan)) continue;
    out.push({
      wallet_id: e.wallet_id,
      delta_minor: loan.direction === 'lent' ? e.amount_minor : -e.amount_minor,
      source: 'loan_entry',
      source_id: e.id,
    });
  }
  return out;
}

/** Wallet balance = opening balance + all its entries (live wallets only). */
export function walletBalances(input: LedgerInput): Map<string, number> {
  const balances = new Map<string, number>();
  for (const w of input.wallets) if (live(w)) balances.set(w.id, w.opening_balance_minor);
  for (const e of walletEntries(input)) {
    if (balances.has(e.wallet_id)) addTo(balances, e.wallet_id, e.delta_minor);
  }
  return balances;
}

/** Money set aside in stashes, per stash and wallet (mirrors `stash_wallet_totals`). */
function stashMovementsLive(input: LedgerInput) {
  const liveStashes = new Set(input.stashes.filter(live).map((s) => s.id));
  return input.stash_movements.filter((m) => live(m) && liveStashes.has(m.stash_id));
}

const signed = (m: { kind: string; amount_minor: number }) =>
  m.kind === 'allocate' ? m.amount_minor : -m.amount_minor;

/** How much each stash holds (allocations - withdrawals, all wallets). */
export function stashSaved(input: LedgerInput): Map<string, number> {
  const saved = new Map<string, number>();
  for (const s of input.stashes) if (live(s)) saved.set(s.id, 0);
  for (const m of stashMovementsLive(input)) addTo(saved, m.stash_id, signed(m));
  return saved;
}

/** How much of each wallet is set aside in stashes. */
export function walletStashed(input: LedgerInput): Map<string, number> {
  const stashed = new Map<string, number>();
  for (const m of stashMovementsLive(input)) addTo(stashed, m.wallet_id, signed(m));
  return stashed;
}

/** Balance, stashed and available per live wallet. */
export function walletSummaries(input: LedgerInput): WalletSummary[] {
  const balances = walletBalances(input);
  const stashed = walletStashed(input);
  return [...balances.entries()].map(([wallet_id, balance_minor]) => {
    const s = stashed.get(wallet_id) ?? 0;
    return { wallet_id, balance_minor, stashed_minor: s, available_minor: add(balance_minor, -s) };
  });
}

/** Loan outstanding = principal + charges - payments - write-offs. Settled when 0 or less. */
export function loanOutstanding(input: LedgerInput): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of input.loans) if (live(l)) out.set(l.id, l.principal_minor);
  for (const e of input.loan_entries) {
    if (!live(e) || !out.has(e.loan_id)) continue;
    addTo(out, e.loan_id, e.kind === 'charge' ? e.amount_minor : -e.amount_minor);
  }
  return out;
}

/**
 * Per loan: charges added so far, and payments plus write-offs so far (the
 * Loans tab's "owed vs settled"). outstanding = principal + charged - settled.
 */
export function loanFigures(input: LedgerInput): Map<string, { charged_minor: number; settled_minor: number }> {
  const out = new Map<string, { charged_minor: number; settled_minor: number }>();
  for (const l of input.loans) if (live(l)) out.set(l.id, { charged_minor: 0, settled_minor: 0 });
  for (const e of input.loan_entries) {
    const f = out.get(e.loan_id);
    if (!live(e) || !f) continue;
    if (e.kind === 'charge') f.charged_minor = add(f.charged_minor, e.amount_minor);
    else f.settled_minor = add(f.settled_minor, e.amount_minor);
  }
  return out;
}
