// Loans: money lent (they owe me) and borrowed (I owe). The outstanding
// amount is always computed: principal + charges - payments - write-offs.
// Since 2026-12-28 the list has a search and filters like Transactions
// (start dates, type, status; open loans at first), is grouped by person
// within Lent and Borrowed, and a person opens their page with all their
// loans on that side. "Add loan" on a person's page opens a new loan with
// the person and the side already filled in (a loan's own page has no "Add
// loan" since 2026-12-29).
// Archived loans are listed but never counted in what is owed (the user's
// decision, 2026-12-28; packages/shared/src/loans.ts).
// One badge rule on every Loans screen (2026-12-29): Settled teal, Archived
// and "Archived, not counted" grey, Overdue amber. An archived loan's row
// fades its words and amount, never its badge. The filter row ends with
// "Clear filters" while the filters differ from the start. A loan's own page
// shows its badge inside the "still owe" box (at its right end, halfway
// between its top and bottom, or under the amount on a narrow screen), and
// its back link opens the person's page ("← <name>"; none while the list
// reloads after a save); after Delete, the person's page while they still
// have loans on that side, else the list (only if the user is still on the
// loan's page).
import {
  LOAN_ENTRY_KINDS,
  LOAN_STATUS_LABEL,
  afterLoanDelete,
  allArchived,
  countedLoans,
  defaultLoanFilters,
  filterLoans,
  loanCountText,
  loanFiltersChanged,
  loanPeople,
  loanPersonOf,
  loanSplit,
  loanStatus,
  loansOwed,
  periodRange,
  personLoans,
  todayLocal,
  type AfterLoanDelete,
  type LoanItem,
  type LoanStatusFilter,
  type LoanTypeFilter,
  type Period,
} from '@nami/shared';
import { ChartCard, Meter } from '../charts';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Loan, LoanEntry, Wallet } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { DIRECTION_LABEL, day, entryKindLabel, peso } from '../lib/format';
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
import { sessionFilterStore } from '../lib/historyFilters';
import { rememberLoanFilters, rememberedLoanFilters } from '../lib/loanFilters';
import { deleteLoan } from '../lib/loanDelete';
import { archiveMutation, createMutation, deleteMutation, updateMutation } from '../lib/mutations';
import { loanPersonHref, parseRoute } from '../lib/route';
import { Empty, Field, FormButtons, Loading, Money, Notice, Problems, Segmented, Sheet } from '../ui';
import { ClearFilters, PERIODS, PeriodInputs, SearchBox, useToday } from './Transactions';

const DIRECTIONS = [
  { value: 'lent', label: 'I lent' },
  { value: 'borrowed', label: 'I borrowed' },
] as const;

const TYPES: ReadonlyArray<{ value: LoanTypeFilter; label: string }> = [
  { value: '', label: 'Lent and borrowed' },
  { value: 'lent', label: 'Lent' },
  { value: 'borrowed', label: 'Borrowed' },
];

const STATUSES: ReadonlyArray<{ value: LoanStatusFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'settled', label: 'Settled' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All statuses' },
];

/** The Loans filters of this browser session (lib/loanFilters.ts): a person or a loan opened and closed again finds the list as it was. */
const filterStore = sessionFilterStore();

/** What a new loan starts with when "Add loan" is used on a person's page. */
type LoanStart = Pick<LoanForm, 'direction' | 'counterparty_name'>;

export function LoansScreen() {
  const { api, user } = useApp();
  const today = useToday();
  const lists = useLoad(() => Promise.all([api.loans(), api.wallets()]), []);
  const [adding, setAdding] = useState(false);
  const [start] = useState(() => rememberedLoanFilters(filterStore, user.id, today));
  const [query, setQuery] = useState(start.query);
  const [period, setPeriod] = useState<Period>(start.period);
  const [type, setType] = useState<LoanTypeFilter>(start.type);
  const [status, setStatus] = useState<LoanStatusFilter>(start.status);
  const periodKey = JSON.stringify(period);
  useEffect(() => {
    rememberLoanFilters(filterStore, user.id, { query, period, type, status });
    // periodKey stands for period (a new object on every change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id, query, periodKey, type, status]);
  // "Clear filters" (2026-12-29): shown while the filters differ from the start (open loans, every date, both sides,
  // no search); clearing goes back to it, and the session's filters follow, as for any filter change (the effect above).
  const search = useRef<HTMLInputElement>(null);
  const changed = loanFiltersChanged({ query, period, type, status }, today);
  const clearFilters = () => {
    const first = defaultLoanFilters(today);
    setQuery(first.query);
    setPeriod(first.period);
    setType(first.type);
    setStatus(first.status);
  };
  const [loans, wallets] = lists.data ?? [[], []];
  const range = periodRange(period);
  // Every filter must match; the list shows these loans, and the totals and the charts count the ones not archived.
  const found = useMemo(
    () => filterLoans(loans, { query, period, type, status }, today),
    // periodKey stands for period.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loans, query, periodKey, type, status, today],
  );
  const counted = useMemo(() => countedLoans(found), [found]);
  // A person's name is the one on their newest loan, whatever the filters.
  const people = useMemo(() => loanPeople(found, loans), [found, loans]);
  const sides = type ? [type] : (['lent', 'borrowed'] as const);

  return (
    <section>
      <div className="screen-head">
        <h1>Loans</h1>
        <button className="primary" onClick={() => setAdding(true)}>
          Add loan
        </button>
      </div>
      <SearchBox label="Search loans" placeholder="Search name, terms, amount or date" value={query} onChange={setQuery} inputRef={search} />
      <div className="period">
        <Segmented label="Start date" value={period.mode} options={PERIODS} onChange={(mode) => setPeriod((p) => ({ ...p, mode }))} />
        <div className="period-fields">
          <PeriodInputs period={period} setPeriod={setPeriod} />
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as LoanTypeFilter)}>
            {TYPES.map((t) => (
              <option key={t.value || 'both'} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as LoanStatusFilter)}>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <ClearFilters shown={changed} onClear={clearFilters} search={search} />
        </div>
      </div>
      {range.ok ? null : <Notice kind="warn">{range.error}</Notice>}
      <Loading error={lists.error} loading={lists.loading && !lists.data} />
      {lists.data ? <LoanCharts loans={counted} /> : null}
      {lists.data && loans.length === 0 ? <Empty>No loans yet.</Empty> : null}
      {lists.data && loans.length > 0 && found.length === 0 ? <Empty>No loans match these filters.</Empty> : null}
      {found.length > 0
        ? sides.map((dir) => {
            const side = people.filter((p) => p.direction === dir);
            const onSide = found.filter((l) => l.direction === dir);
            return (
              <div key={dir} className="group">
                <div className="group-head">
                  <h2>{DIRECTION_LABEL[dir]}</h2>
                  {allArchived(onSide) ? <span className="badge muted">Archived</span> : <Money minor={loansOwed(onSide)} />}
                </div>
                {side.length === 0 ? <Empty>No loans match these filters.</Empty> : null}
                <ul className="cards">
                  {side.map((p) => (
                    <li key={p.key} className={`card loan-card ${p.archived ? 'archived' : ''}`}>
                      <a className="card-main" href={loanPersonHref(dir, p.name)}>
                        <span className="card-title">
                          {p.name}
                          <small className="muted">{loanCountText(p.loans.length)}</small>
                        </span>
                        {p.archived ? (
                          <span className="badge muted">Archived</span>
                        ) : p.settled ? (
                          <span className="badge">Settled</span>
                        ) : (
                          <Money minor={p.owed_minor} className="big" />
                        )}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })
        : null}
      {adding ? <LoanSheet loan={null} wallets={wallets} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

/** Lent vs borrowed (two figures), and owed vs settled on each side, for the loans that match the filters and are not archived (countedLoans). */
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
      <ChartCard title="Owed vs settled" note="The loans that match the filters, archived ones not counted. Settled = payments and write-offs so far, out of the amount plus charges.">
        {lent.total_minor > 0 ? <Meter value={lent.settled_minor} of={lent.total_minor} label="Lent: settled" /> : null}
        {borrowed.total_minor > 0 ? <Meter value={borrowed.settled_minor} of={borrowed.total_minor} label="Borrowed: settled" /> : null}
      </ChartCard>
    </div>
  );
}

/**
 * A person's page (2026-12-28): every loan with them on one side, whatever
 * the list's filters, newest first, with what they still owe (archived loans
 * are listed, badged "Archived, not counted", and left out, as everywhere on
 * Loans; "Archived" instead when every one is) and "Add loan" for them.
 */
export function LoanPersonScreen({ direction, name }: { direction: LoanDirection; name: string }) {
  const { api } = useApp();
  const today = useToday();
  const lists = useLoad(() => Promise.all([api.loans(), api.wallets()]), []);
  const [adding, setAdding] = useState(false);
  const [loans, wallets] = lists.data ?? [[], []];
  const theirs = personLoans(loans, direction, name);
  const shownName = theirs[0]?.counterparty_name ?? name;

  return (
    <section>
      <a href="#/loans">← Loans</a>
      <Loading error={lists.error} loading={lists.loading && !lists.data} />
      <div className="screen-head">
        <h1>{shownName}</h1>
        <button className="primary" onClick={() => setAdding(true)}>
          Add loan
        </button>
      </div>
      <p className="muted">
        {DIRECTION_LABEL[direction]}
        {lists.data ? ` · ${loanCountText(theirs.length)}` : ''}
      </p>
      {lists.data && theirs.length > 0 ? (
        <div className="totals">
          <div>
            <span className="muted">{direction === 'lent' ? 'They still owe' : 'I still owe'}</span>
            {/* Every loan archived: "Archived", as on their list row, not a 0 that reads as settled. */}
            {allArchived(theirs) ? <span className="badge muted">Archived</span> : <Money minor={loansOwed(theirs)} className="big" />}
          </div>
        </div>
      ) : null}
      {lists.data && theirs.length === 0 ? <Empty>No loans with this person (they were deleted, or the name was changed).</Empty> : null}
      <ul className="cards">
        {theirs.map((l) => {
          const status = loanStatus(l, today);
          return (
            <li key={l.id} className={`card loan-card ${l.archived_at ? 'archived' : ''}`}>
              <a className="card-main" href={`#/loans/${l.id}`}>
                <span className="card-title">
                  {day(l.started_on)}
                  <small className="muted">
                    principal {peso(l.principal_minor)}
                    {l.due_on ? ` · due ${day(l.due_on)}` : ''}
                  </small>
                </span>
                {status === 'open' ? null : <span className={`badge ${status}`}>{LOAN_STATUS_LABEL[status]}</span>}
                <Money minor={Math.max(0, l.outstanding_minor)} className="big" />
              </a>
            </li>
          );
        })}
      </ul>
      {adding ? <LoanSheet loan={null} start={{ direction, counterparty_name: shownName }} wallets={wallets} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

/**
 * A loan's page back link (2026-12-29): "← <name>" to the person's page that lists the loan, its current side and
 * name, matched and named as the list's person rows and that page do (loanPersonOf). None while the list loads, at
 * first or again after a save (an Edit may have renamed the person or changed the side), so it never shows an old
 * name or changes under the pointer; during a reload an empty line keeps its place, so nothing below jumps.
 * "← Loans" when the list cannot load (a failed reload keeps the old list, so its name may be old too) or the loan
 * has no name (old data).
 */
export function LoanBackLink({ loan, loans, loading, failed }: { loan: LoanItem | undefined; loans: readonly LoanItem[]; loading: boolean; failed: boolean }) {
  if (loading && loan) return <span aria-hidden="true">&nbsp;</span>;
  if (!loading && !failed && loan && loan.counterparty_name.trim()) {
    const person = loanPersonOf(loans, loan);
    return <a href={loanPersonHref(person.direction, person.name)}>← {person.name}</a>;
  }
  return loan || failed ? <a href="#/loans">← Loans</a> : null;
}

/**
 * Where Delete takes the user (2026-12-29): the person's page or the Loans list, but only while the page is still
 * this loan's own address, read the way the router reads it. If they left while the delete and the list read ran
 * (the browser's Back, a link), it stays where they went.
 */
export function hashAfterLoanDelete(here: string, loanId: string, next: AfterLoanDelete): string | null {
  const at = parseRoute(here);
  if (at.name !== 'loan' || at.id !== loanId) return null;
  return next.to === 'person' ? loanPersonHref(next.direction, next.name) : '#/loans';
}

export function LoanDetailScreen({ id }: { id: string }) {
  const { api } = useApp();
  // The same today as the person's page, so both show the same badge.
  const today = useToday();
  const lists = useLoad(() => Promise.all([api.loans(), api.wallets()]), []);
  const entries = useLoad(() => api.loanEntries(id), [id]);
  const [sheet, setSheet] = useState<'edit' | EntryKind | LoanEntry | null>(null);
  const [loans, wallets] = lists.data ?? [[], []];
  const loan = loans.find((l) => l.id === id);
  // The loan's status badge, as on the person's page: Overdue, Settled, "Archived, not counted" (archived wins), none while open.
  const status = loan ? loanStatus(loan, today) : 'open';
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
      <LoanBackLink loan={loan} loans={loans} loading={lists.loading} failed={!!lists.error} />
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
            {/* The badge inside the box: from 640px at its right end, halfway between its top and bottom; on a narrow screen under the amount (styles.css .loan-owed). */}
            <div className="loan-owed">
              <div className="loan-owed-text">
                <span className="muted">{loan.direction === 'lent' ? 'They still owe' : 'I still owe'}</span>
                <Money minor={Math.max(0, loan.outstanding_minor)} className="big" />
              </div>
              {status === 'open' ? null : <span className={`badge ${status}`}>{LOAN_STATUS_LABEL[status]}</span>}
            </div>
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
  start,
  wallets,
  entries = null,
  onClose,
}: {
  loan: Loan | null;
  /** a new loan only: the person and the side to start with ("Add loan" on a person's page) */
  start?: LoanStart;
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
  const [form, setForm] = useState<LoanForm>(() => (loan ? loanToForm(loan) : { ...emptyLoanForm(todayLocal()), ...start }));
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

  /**
   * Deletes the loan with its entries, or nothing at all (lib/loanDelete.ts). Then (2026-12-29) the person's page
   * while they still have loans on that side, else the Loans list (afterLoanDelete): decided after the delete, from
   * the server's list as it is then (another device may have changed their loans meanwhile). The loan's name and
   * side are its current ones: a delete only goes through while the loan is unchanged on the server since the
   * sheet opened (lib/parentDelete.ts). If that list cannot be read (the client gives up after its time limit, and
   * signs out by itself on an expired session), the Loans list. The list keeps its filters. Only while the page is
   * still this loan's (hashAfterLoanDelete): if the user left meanwhile, they stay where they went.
   */
  async function remove() {
    if (!loan || !entries || !window.confirm(`Delete this loan and its ${entries.length} entries?`)) return;
    let next: AfterLoanDelete = { to: 'list' };
    await task(
      async () => {
        const out = await deleteLoan(api, loan, entries);
        if (out.kind !== 'deleted') return out.message;
        try {
          next = afterLoanDelete(await api.loans(), loan);
        } catch {
          next = { to: 'list' };
        }
        return null;
      },
      () => {
        const to = hashAfterLoanDelete(window.location.hash, loan.id, next);
        if (to) window.location.hash = to;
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
