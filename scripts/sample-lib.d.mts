// Types for scripts/sample-lib.mjs (used by apps/api/test/sample-script.test.ts).
export interface SampleRow {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  kind: string;
  wallet_id: string;
  to_wallet_id: string | null;
  category_id: string | null;
  amount_minor: number;
  cost_minor: number;
  occurred_on: string;
  note: string | null;
}
export interface Mutation {
  mutation_id: string;
  entity: 'transactions';
  op: 'create' | 'delete';
  id: string;
  set: Record<string, unknown>;
  expect: Record<string, unknown> | null;
}
export type Request = (method: string, path: string, body?: unknown) => Promise<any>;
export interface Problem {
  status: string;
  message?: string;
}

export const SAMPLE_PREFIX: string;
export const SAMPLE_COUNT: number;
export const SAMPLE_DAYS: number;
export const PUSH_BATCH: number;
export const SCHEMA_VERSION: number;
export function localDate(now: Date, offset?: number): string;
export function deviceIdFor(userId: string): string;
export function pickWallet<T extends { archived_at?: string | null; deleted_at?: string | null }>(wallets: T[]): T | null;
export function pickCategories<T extends { kind: string; archived_at?: string | null; deleted_at?: string | null }>(categories: T[]): { expense: T[]; income: T | null };
export function planSamples(o: {
  now: Date;
  userId: string;
  walletId: string;
  expenseCategories: Array<{ id: string }>;
  incomeCategory: { id: string } | null;
  newId?: () => string;
}): SampleRow[];
export function lowestRunningBalance(rows: SampleRow[], start?: number): number;
export function isSample(row: { note?: unknown; deleted_at?: unknown }): boolean;
export function createMutations(rows: SampleRow[], newId?: () => string): Mutation[];
export function deleteMutations<T extends { id: string }>(rows: T[], now: Date, newId?: () => string): Mutation[];
export function batches<T>(list: T[], size?: number): T[][];
export function loginBody(identifier: string, secret: string): { identifier: string; password: string } | { identifier: string; pin: string };
export function pushAll(request: Request, userId: string, mutations: Mutation[]): Promise<Array<Problem & { mutation_id: string }>>;
export function allTransactions(request: Request): Promise<Array<Record<string, unknown> & { id: string }>>;
export function addSamples(
  request: Request,
  user: { id: string },
  now?: Date,
): Promise<{ added: number; problems: Problem[]; wallet: string; from: string; to: string; lowest: number }>;
export function removeSamples(request: Request, user: { id: string }, now?: Date): Promise<{ removed: number; problems: Problem[] }>;
export function passwordInput(stdinIsTTY: boolean | undefined, stdoutIsTTY: boolean | undefined, env?: Record<string, string | undefined>): 'raw' | 'refuse' | 'line';
export const HIDDEN_INPUT_MESSAGE: string;
export function hiddenKeys(typed: string, chunk: string): { typed: string; done: boolean; cancel: boolean };
