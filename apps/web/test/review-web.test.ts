// Fixes from Garp's review of the web app (docs/reviews/garp-stage2-web.md).
// Each test fails on the code before the fix.
import { buildCreate, newId, validateField, type MutationBody, type PushResult, type ServerRow } from '@nami/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestServer, type TestServer } from '../../api/test/helpers';
import { ApiRequestError, NamiApi } from '../src/api/client';
import { SessionStore, followSession, isSessionKey, memoryStore } from '../src/api/session';
import type { Loan, LoanEntry } from '../src/api/types';
import { ConflictStore, keepMine, type WebConflict } from '../src/lib/conflicts';
import { isHexColor, safeSum } from '../src/lib/format';
import { emptyLoanForm, loanValues, walletValues } from '../src/lib/forms';
import { deleteLoan } from '../src/lib/loanDelete';
import { createMutation, updateMutation } from '../src/lib/mutations';
import { RetryGuard, saveSignature } from '../src/lib/retry';
import { save } from '../src/lib/save';

const at = '2026-12-22T05:00:00.000Z';
const USER = { id: newId(), email: 'demo@nami.local', display_name: null };

// ---- M1: the loan delete --------------------------------------------------

function loanRow(patch: Partial<Loan> = {}): Loan {
  return {
    id: newId(),
    user_id: USER.id,
    direction: 'lent',
    counterparty_name: 'Friend',
    principal_minor: 100000,
    wallet_id: null,
    started_on: '2026-12-01',
    due_on: null,
    terms_note: null,
    archived_at: null,
    created_at: at,
    updated_at: at,
    deleted_at: null,
    server_seq: 5,
    outstanding_minor: 100000,
    settled: false,
    ...patch,
  } as Loan;
}
const entryRow = (loanId: string): LoanEntry =>
  ({ id: newId(), user_id: USER.id, loan_id: loanId, kind: 'charge', amount_minor: 100, wallet_id: null, occurred_on: '2026-12-02', note: null, created_at: at, updated_at: at, deleted_at: null, server_seq: 6 }) as LoanEntry;

/**
 * A fake API holding one loan and its entries. It keeps track of deletes and
 * restores; `loanAnswer` decides the loan delete. `lose` applies a push and
 * then loses its answer (a timeout after the server saved).
 */
function fakeLoanApi(loan: Loan, entries: LoanEntry[], loanAnswer: (m: MutationBody) => PushResult, lose: { entries?: boolean; loan?: boolean; goneElsewhere?: string[] } = {}) {
  const pushes: MutationBody[][] = [];
  const gone = new Set<string>();
  let loanGone = false;
  const lost = () => new ApiRequestError(0, 'timeout', 'The API did not answer in time.');
  const api = {
    loans: async () => (loanGone ? [] : [loan]),
    loanEntries: async () => entries.filter((e) => !gone.has(e.id)),
    push: async (ms: MutationBody[]) => {
      pushes.push(ms);
      const out: PushResult[] = [];
      for (const m of ms) {
        if (m.entity === 'loans') {
          if (lose.loan) {
            loanGone = true;
            throw lost();
          }
          out.push(loanAnswer(m));
          continue;
        }
        const elsewhere = lose.goneElsewhere?.includes(m.id) && m.set.deleted_at;
        if (m.set.deleted_at) gone.add(m.id);
        else gone.delete(m.id);
        out.push({ mutation_id: m.mutation_id, status: elsewhere ? 'unchanged' : 'applied', row: { ...entries.find((e) => e.id === m.id)!, ...m.set } as unknown as ServerRow });
      }
      if (lose.entries && ms.some((m) => m.set.deleted_at)) throw lost();
      return out;
    },
  };
  return { api, pushes, gone };
}

describe('M1: a loan is deleted with its entries, or nothing is deleted', () => {
  it('the loan delete fails after the entries were deleted: the entries are brought back', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id), entryRow(loan.id)];
    const { api, pushes } = fakeLoanApi(loan, entries, (m) => ({ mutation_id: m.mutation_id, status: 'conflict', reason: 'delete_edited', fields: ['principal_minor'] }));
    const out = await deleteLoan(api, loan, entries, () => at);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('brought back') });
    expect(out.kind === 'failed' && out.message).toContain('Nothing was deleted');
    const restores = pushes[2]!;
    expect(restores.map((m) => [m.entity, m.op, m.set.deleted_at])).toEqual([
      ['loan_entries', 'update', null],
      ['loan_entries', 'update', null],
    ]);
  });

  it('has_children on the loan: entries brought back, and the message says why', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id)];
    const { api } = fakeLoanApi(loan, entries, (m) => ({ mutation_id: m.mutation_id, status: 'conflict', reason: 'has_children', fields: [] }));
    const out = await deleteLoan(api, loan, entries, () => at);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('an entry this page does not show') });
  });

  it('stops before deleting anything when the loan or its entries changed since the page loaded', async () => {
    const shown = loanRow();
    const entries = [entryRow(shown.id)];
    const changed = fakeLoanApi({ ...shown, principal_minor: 120000 }, entries, () => {
      throw new Error('not reached');
    });
    expect(await deleteLoan(changed.api, shown, entries)).toMatchObject({ kind: 'failed', message: expect.stringContaining('changed on another device') });
    expect(changed.pushes).toHaveLength(0);
    const more = fakeLoanApi(shown, [...entries, entryRow(shown.id)], () => {
      throw new Error('not reached');
    });
    expect(await deleteLoan(more.api, shown, entries)).toMatchObject({ kind: 'failed', message: expect.stringContaining('entries changed') });
    expect(more.pushes).toHaveLength(0);
  });

  it('a network error on the loan step brings the entries back too', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id)];
    const { api, pushes } = fakeLoanApi(loan, entries, () => {
      throw new ApiRequestError(0, 'network', 'Cannot reach the API.');
    });
    const out = await deleteLoan(api, loan, entries, () => at);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('brought back') });
    expect(pushes.at(-1)![0]!.set.deleted_at).toBeNull();
  });

  it('entry deletes applied but their answer lost: the server is asked, and the entries come back', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id), entryRow(loan.id)];
    const { api, gone } = fakeLoanApi(loan, entries, () => {
      throw new Error('not reached');
    }, { entries: true });
    const out = await deleteLoan(api, loan, entries, () => at);
    expect(out).toMatchObject({ kind: 'failed', message: expect.stringContaining('brought back') });
    expect(gone.size).toBe(0);
  });

  it('R4: an entry another device deleted meanwhile (answer unchanged) is not brought back', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id), entryRow(loan.id)];
    const { api, gone } = fakeLoanApi(loan, entries, (m) => ({ mutation_id: m.mutation_id, status: 'conflict', reason: 'delete_edited', fields: ['principal_minor'] }), {
      goneElsewhere: [entries[0]!.id],
    });
    expect(await deleteLoan(api, loan, entries, () => at)).toMatchObject({ kind: 'failed', message: expect.stringContaining('brought back') });
    expect([...gone]).toEqual([entries[0]!.id]);
  });

  it('the loan delete applied but its answer lost: reported as deleted, nothing brought back', async () => {
    const loan = loanRow();
    const entries = [entryRow(loan.id)];
    const { api, pushes, gone } = fakeLoanApi(loan, entries, () => {
      throw new Error('not reached');
    }, { loan: true });
    expect(await deleteLoan(api, loan, entries, () => at)).toEqual({ kind: 'deleted' });
    expect(pushes).toHaveLength(2);
    expect(gone.size).toBe(1);
  });
});

// ---- M2, N4: only applied / unchanged count as saved ----------------------

describe('M2: an answer the web does not know is a failure, never "saved"', () => {
  const m = buildCreate('wallets', { id: newId(), user_id: USER.id, name: 'W', created_at: at, updated_at: at });
  const answer = (r: Partial<PushResult>) => ({ push: async (ms: MutationBody[]) => ms.map((x) => ({ mutation_id: x.mutation_id, status: 'applied', ...r }) as PushResult) });

  it('an unknown conflict reason or status', async () => {
    const store = new ConflictStore(memoryStore(), 'u');
    expect((await save(answer({ status: 'conflict', reason: 'something_new' }), store, [m])).kind).not.toBe('saved');
    expect((await save(answer({ status: 'later' as PushResult['status'] }), store, [m])).kind).not.toBe('saved');
    expect((await save({ push: async () => [] }, store, [m])).kind).not.toBe('saved');
  });

  it('has_children is handled as a conflict with its own choices', async () => {
    const store = new ConflictStore(memoryStore(), 'u');
    const out = await save(answer({ status: 'conflict', reason: 'has_children', fields: [], message: 'Not deleted: it still has 1 loan entry.', row: null }), store, [m]);
    expect(out.kind).toBe('conflict');
    expect(store.list()[0]).toMatchObject({ reason: 'has_children', message: expect.stringContaining('1 loan entry') });
  });

  it('N4: a rejection also mentions conflicts filed in the same save', async () => {
    const two = [m, buildCreate('wallets', { id: newId(), user_id: USER.id, name: 'X', created_at: at, updated_at: at })];
    const api = {
      push: async (ms: MutationBody[]) => [
        { mutation_id: ms[0]!.mutation_id, status: 'conflict', reason: 'edit_edit', fields: ['name'], row: null } as PushResult,
        { mutation_id: ms[1]!.mutation_id, status: 'rejected', reason: 'rule', message: 'No.' } as PushResult,
      ],
    };
    const out = await save(api, new ConflictStore(memoryStore(), 'u'), two);
    expect(out).toMatchObject({ kind: 'rejected', message: expect.stringContaining('1 change needs your review') });
  });
});

// ---- S2, S3, S4 -------------------------------------------------------------

describe('S2: after an unclear failure, Save sends the same mutations again', () => {
  it('same form = same signature (new IDs and clock ignored); a changed form is refused', () => {
    const values = walletValues({ name: 'Cash', kind: 'cash', opening: '10', color: '' });
    if (!values.ok) throw new Error('form');
    const a = createMutation('wallets', USER.id, values.values, '2026-12-22T05:00:00.000Z');
    const b = createMutation('wallets', USER.id, values.values, '2026-12-22T05:00:09.000Z');
    const c = createMutation('wallets', USER.id, { ...values.values, name: 'Cash 2' });
    if (!a.ok || !b.ok || !c.ok) throw new Error('build');
    expect(a.mutation.id).not.toBe(b.mutation.id);
    expect(saveSignature([a.mutation])).toBe(saveSignature([b.mutation]));

    const guard = new RetryGuard();
    expect(guard.next([a.mutation])).toEqual([a.mutation]);
    guard.settle([a.mutation], new ApiRequestError(0, 'timeout', 'slow'));
    expect(guard.next([b.mutation])).toEqual([a.mutation]); // the same IDs go again
    expect(guard.next([c.mutation])).toBeNull();
    guard.settle([a.mutation], undefined);
    expect(guard.next([c.mutation])).toEqual([c.mutation]);
    guard.settle([c.mutation], new ApiRequestError(409, 'dataset_changed', 'x')); // a clear failure: nothing kept
    expect(guard.next([b.mutation])).toEqual([b.mutation]);
  });

  it('a 502 or 504 from a proxy is unclear too (the API may have saved)', () => {
    const values = walletValues({ name: 'Cash', kind: 'cash', opening: '10', color: '' });
    if (!values.ok) throw new Error('form');
    const a = createMutation('wallets', USER.id, values.values);
    const b = createMutation('wallets', USER.id, values.values);
    if (!a.ok || !b.ok) throw new Error('build');
    const guard = new RetryGuard();
    guard.settle([a.mutation], new ApiRequestError(504, 'http_504', 'Gateway Timeout'));
    expect(guard.next([b.mutation])).toEqual([a.mutation]);
  });
});

describe('S3: a request that never answers ends with a timeout', () => {
  it('times out instead of hanging', async () => {
    const session = new SessionStore(memoryStore());
    session.save({ token: 't', user: USER, datasetId: null });
    const api = new NamiApi({
      baseUrl: 'http://api.test',
      session,
      timeoutMs: 30,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    await expect(api.wallets()).rejects.toMatchObject({ code: 'timeout' });
  });
});

describe('S4: sign-in changes in another tab', () => {
  const s1 = { token: 'a', user: USER, datasetId: null };
  it('followSession', () => {
    expect(followSession(s1, null)).toBe('signed_out');
    expect(followSession(s1, { ...s1, user: { ...USER, id: newId() } })).toBe('switch');
    expect(followSession(s1, { ...s1, token: 'b' })).toBe('switch');
    expect(followSession(s1, { ...s1 })).toBe('keep');
    expect(followSession(null, null)).toBe('keep');
    expect(isSessionKey('nami.token') && isSessionKey('nami.user') && isSessionKey(null)).toBe(true);
    expect(isSessionKey('nami.conflicts.x')).toBe(false);
  });

  it('a call without a session sends the app back to the sign-in page', async () => {
    const reasons: string[] = [];
    const api = new NamiApi({ baseUrl: 'http://api.test', session: new SessionStore(memoryStore()), onSignedOut: (r) => reasons.push(r) });
    await expect(api.wallets()).rejects.toMatchObject({ status: 401 });
    await expect(api.push([])).rejects.toMatchObject({ status: 401 });
    expect(reasons).toEqual(['expired', 'expired']);
  });
});

// ---- nits ---------------------------------------------------------------------

describe('nits', () => {
  it('N2: a color is #rrggbb only', () => {
    expect(validateField('wallets', 'color', 'url(//x.example/a)').ok).toBe(false);
    expect(validateField('wallets', 'color', '#0f766e').ok).toBe(true);
    expect(isHexColor('red')).toBe(false);
  });

  it('N3: totals that would pass the safe range give null ("Too large")', () => {
    expect(safeSum([1, 2, 3])).toBe(6);
    expect(safeSum([Number.MAX_SAFE_INTEGER, 1])).toBeNull();
  });

  it('N5: "Keep mine" without a stored server row fails and keeps the issue', async () => {
    const store = new ConflictStore(memoryStore(), 'u');
    const c: WebConflict = { key: newId(), entity: 'transactions', row_id: newId(), reason: 'edit_edit', fields: [], mine: { amount_minor: 1 }, server: null, at };
    store.add(c);
    const out = await keepMine(async () => [], store, c, at);
    expect(out.kind).toBe('failed');
    expect(store.list()).toHaveLength(1);
  });

  it('T5: "12,50" is not a valid amount in a form', () => {
    expect(walletValues({ name: 'W', kind: 'cash', opening: '12,50', color: '' }).ok).toBe(false);
  });
});

// ---- M1 against the real API (in-process, in-memory) ------------------------

let server: TestServer;
beforeAll(async () => {
  server = await startTestServer();
});
afterAll(async () => {
  await server.close();
});

async function browser(email: string) {
  const session = new SessionStore(memoryStore());
  const api = new NamiApi({ baseUrl: 'http://127.0.0.1:8787', session, fetch: (url, init) => Promise.resolve(server.app.request(url, init)) });
  const s = await api.devLogin(email);
  return { api, user: s.user, conflicts: new ConflictStore(memoryStore(), s.user.id) };
}

describe('M1 with the real API', () => {
  it('R7: the loan is changed on another device just before its delete: every entry comes back', async () => {
    const a = await browser('loan-r7@nami.local');
    const b = await browser('loan-r7@nami.local');
    const v = loanValues({ ...emptyLoanForm('2026-12-20'), counterparty_name: 'Friend', principal: '50' });
    if (!v.ok) throw new Error('form');
    const built = createMutation('loans', a.user.id, v.values);
    if (!built.ok) throw new Error('build');
    expect((await save(a.api, a.conflicts, [built.mutation])).kind).toBe('saved');
    for (const amount of [100, 200]) {
      const e = createMutation('loan_entries', a.user.id, { loan_id: built.mutation.id, kind: 'charge', amount_minor: amount, wallet_id: null, occurred_on: '2026-12-21', note: null });
      if (!e.ok) throw new Error('build');
      expect((await save(a.api, a.conflicts, [e.mutation])).kind).toBe('saved');
    }
    const [shown] = await a.api.loans();
    const shownEntries = await a.api.loanEntries(shown!.id);
    // Browser B raises the principal right before A's loan delete reaches the server.
    const sneaky = {
      loans: () => a.api.loans(),
      loanEntries: (id: string) => a.api.loanEntries(id),
      push: async (ms: MutationBody[]) => {
        if (ms.some((m) => m.entity === 'loans')) {
          const [cur] = await b.api.loans();
          const up = updateMutation('loans', cur!, { principal_minor: cur!.principal_minor + 1000 });
          if (!up || !up.ok) throw new Error('build');
          expect((await save(b.api, b.conflicts, [up.mutation])).kind).toBe('saved');
        }
        return a.api.push(ms);
      },
    };
    expect(await deleteLoan(sneaky, shown!, shownEntries)).toMatchObject({ kind: 'failed', message: expect.stringContaining('brought back') });
    expect(await a.api.loanEntries(shown!.id)).toHaveLength(2);
    expect(await a.api.loans()).toHaveLength(1);
  });

  it('an entry added on another device after the page loaded: nothing is deleted', async () => {
    const a = await browser('loan-a@nami.local');
    const b = await browser('loan-a@nami.local');
    const v = loanValues({ ...emptyLoanForm('2026-12-20'), counterparty_name: 'Friend', principal: '50' });
    if (!v.ok) throw new Error('form');
    const built = createMutation('loans', a.user.id, v.values);
    if (!built.ok) throw new Error('build');
    expect((await save(a.api, a.conflicts, [built.mutation])).kind).toBe('saved');
    const charge = createMutation('loan_entries', a.user.id, { loan_id: built.mutation.id, kind: 'charge', amount_minor: 100, wallet_id: null, occurred_on: '2026-12-21', note: null });
    if (!charge.ok) throw new Error('build');
    expect((await save(a.api, a.conflicts, [charge.mutation])).kind).toBe('saved');
    const [shown] = await a.api.loans();
    const shownEntries = await a.api.loanEntries(shown!.id);

    const late = createMutation('loan_entries', b.user.id, { loan_id: shown!.id, kind: 'charge', amount_minor: 200, wallet_id: null, occurred_on: '2026-12-22', note: null });
    if (!late.ok) throw new Error('build');
    expect((await save(b.api, b.conflicts, [late.mutation])).kind).toBe('saved');

    expect((await deleteLoan(a.api, shown!, shownEntries)).kind).toBe('failed');
    expect(await a.api.loanEntries(shown!.id)).toHaveLength(2);
    expect(await a.api.loans()).toHaveLength(1);

    // With the current entries it goes through.
    const [now] = await a.api.loans();
    expect((await deleteLoan(a.api, now!, await a.api.loanEntries(now!.id))).kind).toBe('deleted');
    expect(await a.api.loans()).toHaveLength(0);
  });
});
