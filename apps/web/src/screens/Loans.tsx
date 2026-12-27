// Loans: money lent (they owe me) and borrowed (I owe). The outstanding
// amount is always computed: principal + charges - payments - write-offs.
import { LOAN_ENTRY_KINDS, loanSplit, todayLocal } from '@nami/shared';
import { ChartCard, Meter } from '../charts';
import { useState, type FormEvent } from 'react';
import type { Loan, LoanEntry, Wallet } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { DIRECTION_LABEL, day, entryKindLabel, peso, safeSum } from '../lib/format';
import {
  emptyLoanForm,
  entryToForm,
  entryValues,
  loanToForm,
  loanValues,
  type EntryForm,
  type EntryKind,
  type FieldErrors,
  type LoanDirection,
  type LoanForm,
} from '../lib/forms';
import { deleteLoan } from '../lib/loanDelete';
import { archiveMutation, createMutation, deleteMutation, updateMutation } from '../lib/mutations';
import { Empty, Field, FormButtons, Loading, Money, Notice, Problems, Segmented, Sheet } from '../ui';

const DIRECTIONS = [
  { value: 'lent', label: 'I lent' },
  { value: 'borrowed', label: 'I borrowed' },
] as const;

export function LoansScreen() {
  const { api } = useApp();
  const lists = useLoad(() => Promise.all([api.loans(), api.wallets()]), []);
  const [adding, setAdding] = useState(false);
  const [showSettled, setShowSettled] = useState(false);
  const [loans, wallets] = lists.data ?? [[], []];

  return (
    <section>
      <div className="screen-head">
        <h1>Loans</h1>
        <button className="primary" onClick={() => setAdding(true)}>
          Add loan
        </button>
      </div>
      <Loading error={lists.error} loading={lists.loading && !lists.data} />
      {lists.data ? <LoanCharts loans={loans.filter((l) => !l.archived_at)} /> : null}
      {(['lent', 'borrowed'] as const).map((dir) => {
        const all = loans.filter((l) => l.direction === dir);
        const shown = all.filter((l) => showSettled || (!l.settled && !l.archived_at));
        const owed = safeSum(all.filter((l) => !l.archived_at).map((l) => Math.max(0, l.outstanding_minor)));
        return (
          <div key={dir} className="group">
            <div className="group-head">
              <h2>{DIRECTION_LABEL[dir]}</h2>
              <Money minor={owed} />
            </div>
            {lists.data && shown.length === 0 ? <Empty>Nothing open.</Empty> : null}
            <ul className="cards">
              {shown.map((l) => (
                <li key={l.id} className={`card ${l.archived_at ? 'archived' : ''}`}>
                  <a className="card-main" href={`#/loans/${l.id}`}>
                    <span className="card-title">
                      {l.counterparty_name}
                      <small className="muted">
                        {peso(l.principal_minor)} since {day(l.started_on)}
                        {l.due_on ? ` · due ${day(l.due_on)}` : ''}
                      </small>
                    </span>
                    {l.settled ? <span className="badge">Settled</span> : <Money minor={l.outstanding_minor} className="big" />}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {loans.some((l) => l.settled || l.archived_at) ? (
        <label className="check">
          <input type="checkbox" checked={showSettled} onChange={(e) => setShowSettled(e.target.checked)} /> Show settled and archived
        </label>
      ) : null}
      {adding ? <LoanSheet loan={null} wallets={wallets} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

/** Lent vs borrowed (two figures), and owed vs settled on each side (archived loans left out, as in the lists). */
function LoanCharts({ loans }: { loans: Loan[] }) {
  if (!loans.length) return null;
  let split: ReturnType<typeof loanSplit>;
  try {
    split = loanSplit(loans);
  } catch {
    return <Notice kind="error">A total is too large to show exactly.</Notice>;
  }
  const { lent, borrowed } = split;
  return (
    <div className="analytics">
      <div className="totals">
        <div>
          <span className="muted">Owed to you (lent)</span>
          <Money minor={lent.owed_minor} className="big" />
          <span className="muted small">{`${lent.open_count} open · ${lent.settled_count} settled`}</span>
        </div>
        <div>
          <span className="muted">You owe (borrowed)</span>
          <Money minor={borrowed.owed_minor} className="big" />
          <span className="muted small">{`${borrowed.open_count} open · ${borrowed.settled_count} settled`}</span>
        </div>
      </div>
      <ChartCard title="Owed vs settled" note="Settled = payments and write-offs so far, out of the amount plus charges.">
        {lent.total_minor > 0 ? <Meter value={lent.settled_minor} of={lent.total_minor} label="Lent: settled" /> : null}
        {borrowed.total_minor > 0 ? <Meter value={borrowed.settled_minor} of={borrowed.total_minor} label="Borrowed: settled" /> : null}
      </ChartCard>
    </div>
  );
}

export function LoanDetailScreen({ id }: { id: string }) {
  const { api } = useApp();
  const lists = useLoad(() => Promise.all([api.loans(), api.wallets()]), []);
  const entries = useLoad(() => api.loanEntries(id), [id]);
  const [sheet, setSheet] = useState<'edit' | EntryKind | LoanEntry | null>(null);
  const [loans, wallets] = lists.data ?? [[], []];
  const loan = loans.find((l) => l.id === id);
  const walletName = new Map(wallets.map((w) => [w.id, w.name]));

  if (lists.data && !loan) {
    return (
      <section>
        <a href="#/loans">← Loans</a>
        <Empty>This loan was deleted or is not on the server.</Empty>
      </section>
    );
  }

  return (
    <section>
      <a href="#/loans">← Loans</a>
      <Loading error={lists.error ?? entries.error} loading={lists.loading && !lists.data} />
      {loan ? (
        <>
          <div className="screen-head">
            <h1>{loan.counterparty_name}</h1>
            <button className="ghost" onClick={() => setSheet('edit')}>
              Edit
            </button>
          </div>
          <p className="muted">
            {DIRECTION_LABEL[loan.direction]} · {peso(loan.principal_minor)} on {day(loan.started_on)}
            {loan.wallet_id ? ` · ${loan.direction === 'lent' ? 'from' : 'into'} ${walletName.get(loan.wallet_id) ?? 'wallet'}` : ''}
            {loan.due_on ? ` · due ${day(loan.due_on)}` : ''}
          </p>
          <div className="totals">
            <div>
              <span className="muted">{loan.direction === 'lent' ? 'They still owe' : 'I still owe'}</span>
              <Money minor={Math.max(0, loan.outstanding_minor)} className="big" />
            </div>
            {loan.settled ? <span className="badge">Settled</span> : null}
          </div>
          {loan.outstanding_minor < 0 ? <Notice kind="warn">Overpaid by {peso(-loan.outstanding_minor)}.</Notice> : null}
          {loan.terms_note ? <p>{loan.terms_note}</p> : null}
          <div className="actions">
            <button className="primary" onClick={() => setSheet('payment')}>
              {entryKindLabel('payment', loan.direction)}
            </button>
            <button className="ghost" onClick={() => setSheet('charge')}>
              Charge
            </button>
            <button className="ghost" onClick={() => setSheet('writeoff')}>
              Write-off
            </button>
          </div>
          <div className="group">
            <h2>Entries</h2>
            {entries.data && entries.data.length === 0 ? <Empty>No payments or charges yet.</Empty> : null}
            <ul className="rows">
              {(entries.data ?? []).map((e) => (
                <li key={e.id}>
                  <button className="row" onClick={() => setSheet(e)}>
                    <span className="row-main">
                      {entryKindLabel(e.kind, loan.direction)}
                      <small className="muted">
                        {day(e.occurred_on)}
                        {e.wallet_id ? ` · ${walletName.get(e.wallet_id) ?? 'wallet'}` : ''}
                        {e.note ? ` · ${e.note}` : ''}
                      </small>
                    </span>
                    <Money minor={e.kind === 'charge' ? e.amount_minor : -e.amount_minor} sign />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
      {loan && sheet === 'edit' ? (
        <LoanSheet loan={loan} wallets={wallets} entries={entries.data && !entries.error ? entries.data : null} onClose={() => setSheet(null)} />
      ) : null}
      {loan && sheet && sheet !== 'edit' ? (
        <EntrySheet
          loan={loan}
          wallets={wallets}
          entry={typeof sheet === 'string' ? null : sheet}
          kind={typeof sheet === 'string' ? sheet : sheet.kind}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </section>
  );
}

function LoanSheet({
  loan: openedWith,
  wallets,
  entries = null,
  onClose,
}: {
  loan: Loan | null;
  wallets: Wallet[];
  /** the loan's entries; null until they are loaded (then Delete is not offered) */
  entries?: LoanEntry[] | null;
  onClose: () => void;
}) {
  const { api, user } = useApp();
  const { busy, error, run, task } = useSaver();
  // The row as it was when the sheet opened: every change is built against it,
  // so a change made meanwhile on another device comes back as a conflict
  // instead of being undone silently (garp-stage2-web S1).
  const [loan] = useState(openedWith);
  const [form, setForm] = useState<LoanForm>(() => (loan ? loanToForm(loan) : emptyLoanForm(todayLocal())));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<LoanForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = loanValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = loan ? updateMutation('loans', loan, r.values) : createMutation('loans', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function toggleArchive() {
    if (!loan) return;
    const m = archiveMutation('loans', loan, !loan.archived_at);
    if (m) await run([m], onClose);
  }

  /** Deletes the loan with its entries, or nothing at all (lib/loanDelete.ts). */
  async function remove() {
    if (!loan || !entries || !window.confirm(`Delete this loan and its ${entries.length} entries?`)) return;
    await task(
      async () => {
        const out = await deleteLoan(api, loan, entries);
        return out.kind === 'deleted' ? null : out.message;
      },
      () => {
        window.location.hash = '#/loans';
      },
    );
  }

  return (
    <Sheet busy={busy} title={loan ? 'Edit loan' : 'New loan'} onClose={onClose}>
      <form onSubmit={submit}>
        <Segmented label="Direction" value={form.direction} options={DIRECTIONS} onChange={(d: LoanDirection) => set({ direction: d })} />
        <Field label={form.direction === 'lent' ? 'Lent to' : 'Borrowed from'} error={errors.counterparty_name}>
          {(id) => <input id={id} value={form.counterparty_name} onChange={(e) => set({ counterparty_name: e.target.value })} autoFocus />}
        </Field>
        <Field label="Amount (₱)" error={errors.principal}>
          {(id) => (
            <input id={id} inputMode="decimal" placeholder="0.00" value={form.principal} onChange={(e) => set({ principal: e.target.value })} />
          )}
        </Field>
        <Field
          label={form.direction === 'lent' ? 'Paid out of wallet (optional)' : 'Received into wallet (optional)'}
          hint="Leave empty if the money did not go through a NAMI wallet."
        >
          {(id) => (
            <select id={id} value={form.wallet_id} onChange={(e) => set({ wallet_id: e.target.value })}>
              <option value="">No wallet</option>
              {wallets
                .filter((w) => !w.archived_at || w.id === form.wallet_id)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Field label="Date" error={errors.started_on}>
          {(id) => <input id={id} type="date" value={form.started_on} onChange={(e) => set({ started_on: e.target.value })} />}
        </Field>
        <Field label="Due date (optional)" error={errors.due_on}>
          {(id) => <input id={id} type="date" value={form.due_on} onChange={(e) => set({ due_on: e.target.value })} />}
        </Field>
        <Field label="Terms (optional)">
          {(id) => <input id={id} value={form.terms_note} onChange={(e) => set({ terms_note: e.target.value })} maxLength={1000} />}
        </Field>
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {loan ? (
            <>
              <button type="button" className="ghost" onClick={toggleArchive} disabled={busy}>
                {loan.archived_at ? 'Bring back' : 'Archive'}
              </button>
              <button
                type="button"
                className="danger"
                onClick={remove}
                disabled={busy || !entries}
                title={entries ? undefined : 'Waiting for the loan entries to load'}
              >
                Delete
              </button>
            </>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}

function EntrySheet({
  loan,
  wallets,
  entry,
  kind,
  onClose,
}: {
  loan: Loan;
  wallets: Wallet[];
  entry: LoanEntry | null;
  kind: EntryKind;
  onClose: () => void;
}) {
  const { user } = useApp();
  const { busy, error, run } = useSaver();
  const [form, setForm] = useState<EntryForm>(() =>
    entry
      ? entryToForm(entry)
      : { loan_id: loan.id, kind, amount: '', wallet_id: kind === 'payment' ? (loan.wallet_id ?? '') : '', occurred_on: todayLocal(), note: '' },
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<EntryForm>) => setForm((f) => ({ ...f, ...patch }));

  const typed = entryValues(form);
  let warning: string | null = null;
  if (!entry && typed.ok && form.kind !== 'charge') {
    const amount = typed.values.amount_minor as number;
    if (amount > loan.outstanding_minor) warning = `This is more than the ${peso(Math.max(0, loan.outstanding_minor))} still open (overpaid by ${peso(amount - Math.max(0, loan.outstanding_minor))}).`;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = entryValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = entry ? updateMutation('loan_entries', entry, r.values) : createMutation('loan_entries', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function remove() {
    if (!entry || !window.confirm('Delete this entry?')) return;
    await run([deleteMutation('loan_entries', entry)], onClose);
  }

  const title = entry ? 'Edit entry' : entryKindLabel(form.kind, loan.direction);
  return (
    <Sheet busy={busy} title={title} onClose={onClose}>
      <form onSubmit={submit}>
        {entry ? (
          <Segmented
            label="Type"
            value={form.kind}
            options={LOAN_ENTRY_KINDS.map((k) => ({ value: k, label: entryKindLabel(k, loan.direction).replace(' (interest or fee)', '') }))}
            onChange={(k) => set({ kind: k })}
          />
        ) : null}
        <Field label="Amount (₱)" error={errors.amount}>
          {(id) => (
            <input id={id} inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />
          )}
        </Field>
        {form.kind === 'payment' ? (
          <Field label={loan.direction === 'lent' ? 'Received into wallet (optional)' : 'Paid from wallet (optional)'}>
            {(id) => (
              <select id={id} value={form.wallet_id} onChange={(e) => set({ wallet_id: e.target.value })}>
                <option value="">No wallet</option>
                {wallets
                  .filter((w) => !w.archived_at || w.id === form.wallet_id)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        ) : (
          <p className="muted">{form.kind === 'charge' ? 'Adds to what is owed (interest, a fee).' : 'Forgives part of what is owed. No money moves.'}</p>
        )}
        <Field label="Date" error={errors.occurred_on}>
          {(id) => <input id={id} type="date" value={form.occurred_on} onChange={(e) => set({ occurred_on: e.target.value })} />}
        </Field>
        <Field label="Note (optional)">
          {(id) => <input id={id} value={form.note} onChange={(e) => set({ note: e.target.value })} maxLength={1000} />}
        </Field>
        {warning ? <Notice kind="warn">{warning}</Notice> : null}
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {entry ? (
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}
