// Loans (lent or borrowed) and their entries; outstanding = principal +
// charges - payments - write-offs, computed, never stored.
// Since 2026-12-28 the list has a search and filters like Activity (start
// dates, type, status; open loans at first, so settled loans no longer show
// unless picked), is split into Lent and Borrowed as on the web, and grouped
// by person; a person opens their screen with all their loans on that side.
// "Add loan" on a person's screen opens a new loan with the person and the
// side already filled in (a loan's own screen has no "Add loan" since
// 2026-12-29).
// Archived loans are listed but never counted in what is owed (the user's
// decision, 2026-12-28; packages/shared/src/loans.ts).
// One badge rule on every Loans screen, as on the web (2026-12-29): Settled
// teal, Archived and "Archived, not counted" grey, Overdue amber. The list's
// filter card ends with "Clear filters" while the filters differ from the start.
// Deleting a loan goes back to the person's screen while they still have loans
// on that side, else to the Loans list (state/loanNav.ts).
import {
  LOAN_DIRECTIONS,
  LOAN_ENTRY_KINDS,
  LOAN_STATUS_LABEL,
  afterLoanDelete,
  allArchived,
  countedLoans,
  defaultLoanFilters,
  filterLoans,
  loanCountText,
  loanFigures,
  loanFiltersChanged,
  loanPeople,
  loanSplit,
  loanStatus,
  loansOwed,
  periodRange,
  personKey,
  personLoans,
  todayLocal,
  type LoanItem,
  type LoanStatus,
  type LoanStatusFilter,
  type LoanTypeFilter,
  type Period,
} from '@nami/shared';
import { ChartCard, Meter } from '../ui/charts';
import { emptyLoanForm, entryToForm, entryValues, loanToForm, loanValues, type EntryForm, type EntryKind, type LoanDirection, type LoanForm } from '@nami/shared/forms';
import { useEffect, useMemo, useState } from 'react';
import { Alert, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useApp, useData, usePhone } from '../state/AppContext';
import { rememberLoanFilters, rememberedLoanFilters } from '../state/loanFiltersMemory';
import { leaveDeletedLoan } from '../state/loanNav';
import { useNav } from '../state/nav';
import type { LocalRow } from '../db/types';
import { deleteLoanWithEntries } from '../repo/actions';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { ledgerInput, loanEntriesOf, loansView, walletsView, type LoanView } from '../repo/queries';
import { DIRECTION_LABEL, day, entryKindLabel, peso } from '../ui/format';
import { useTheme } from '../ui/theme';
import { Actions, Badge, Button, Card, Choice, Empty, Field, Gap, H2, Money, Notice, Row, Screen, Sheet, SyncBadge, T } from '../ui/kit';
import { RowPicker, useOpened, useSaver } from './common';
import { ClearFilters, PeriodPicker, SearchBox, useToday } from './Transactions';

const TYPES: ReadonlyArray<{ value: LoanTypeFilter; label: string }> = [
  { value: '', label: 'Both' },
  { value: 'lent', label: 'Lent' },
  { value: 'borrowed', label: 'Borrowed' },
];

const STATUSES: ReadonlyArray<{ value: LoanStatusFilter; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'settled', label: 'Settled' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
];

/** What a new loan starts with when "Add loan" is used on a person's screen. */
type LoanStart = Pick<LoanForm, 'direction' | 'counterparty_name'>;

/** A stored loan as the Loans list helpers take it (the row itself kept for its sync status). */
type Item = LoanItem & { row: LoanView };
const toItem = (l: LoanView): Item => ({
  id: l.id,
  direction: l.direction as LoanDirection,
  counterparty_name: String(l.counterparty_name),
  principal_minor: Number(l.principal_minor),
  outstanding_minor: l.outstanding_minor,
  started_on: String(l.started_on),
  due_on: l.due_on ? String(l.due_on) : null,
  terms_note: l.terms_note ? String(l.terms_note) : null,
  archived_at: l.archived_at ? String(l.archived_at) : null,
  created_at: l.created_at,
  row: l,
});

/**
 * Per person (personKey) from every loan on this phone, so the filters never
 * hide it (code review): "conflict" ("Needs review") when one of their loans
 * on that side has a sync problem, else "pending" ("Waiting to sync") when
 * one waits.
 */
function syncByPerson(loans: readonly Item[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const l of loans) {
    const key = personKey(l.direction, l.counterparty_name);
    const s = l.row.sync_status;
    if (s === 'conflict' || (s === 'pending' && out.get(key) !== 'conflict')) out.set(key, s);
  }
  return out;
}

/** A sum still owed, or "Too large" when it cannot be shown exactly. */
function Owed({ minor, style }: { minor: number | null; style?: StyleProp<TextStyle> }) {
  const { c } = useTheme();
  return minor === null ? <T style={[{ color: c.err, fontWeight: '600' }, style]}>Too large</T> : <Money minor={minor} style={style} />;
}

export function LoansScreen() {
  const app = useApp();
  const nav = useNav();
  const { userId } = usePhone();
  const today = useToday();
  // Back from a person or a loan draws the list again: it starts from the search and filters it had.
  const [start] = useState(() => rememberedLoanFilters(userId) ?? defaultLoanFilters(todayLocal()));
  const [query, setQuery] = useState(start.query);
  const [period, setPeriod] = useState<Period>(start.period);
  const [type, setType] = useState<LoanTypeFilter>(start.type);
  const [status, setStatus] = useState<LoanStatusFilter>(start.status);
  const periodKey = JSON.stringify(period);
  useEffect(() => {
    rememberLoanFilters(userId, { query, period, type, status });
    // periodKey stands for period (a new object on every change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, query, periodKey, type, status]);
  // "Clear filters" (2026-12-29): shown while the filters differ from the start (open loans, every date, both sides,
  // no search); clearing goes back to it, and the remembered filters follow (the effect above).
  const changed = loanFiltersChanged({ query, period, type, status }, today);
  const clearFilters = () => {
    const first = defaultLoanFilters(today);
    setQuery(first.query);
    setPeriod(first.period);
    setType(first.type);
    setStatus(first.status);
  };
  // Every loan on this phone, archived ones too (the Archived and All statuses show them).
  const loans = useData((db) => loansView(db, true).map(toItem));
  // Each loan's charges, and its payments plus write-offs, for "Owed vs settled"; null when a sum is too large.
  const figures = useData((db) => {
    try {
      return loanFigures(ledgerInput(db));
    } catch {
      return null;
    }
  });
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
  const sync = useMemo(() => syncByPerson(loans), [loans]);
  const split = useMemo(() => {
    if (!counted.length) return null;
    if (!figures) return 'too large' as const;
    try {
      return loanSplit(
        counted.map((l) => ({
          direction: l.direction,
          principal_minor: l.principal_minor,
          outstanding_minor: l.outstanding_minor,
          charged_minor: figures.get(l.id)?.charged_minor ?? 0,
          settled_minor: figures.get(l.id)?.settled_minor ?? 0,
        })),
      );
    } catch {
      return 'too large' as const;
    }
  }, [counted, figures]);
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const sides = type ? [type] : LOAN_DIRECTIONS;
  return (
    <Screen
      title="Loans"
      right={<Button title="Add" small onPress={() => setAdding(true)} />}
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await app.syncNow();
        setRefreshing(false);
      }}
    >
      <Card style={{ padding: 12 }}>
        <SearchBox label="Search loans" placeholder="Search name, terms, amount, date" value={query} onChangeText={setQuery} />
        <Gap size={10} />
        <PeriodPicker label="Start date" period={period} setPeriod={setPeriod} />
        {range.ok ? null : <Notice kind="warn">{range.error}</Notice>}
        <Choice label="Type" options={TYPES} value={type} onChange={setType} />
        <Choice label="Status" options={STATUSES} value={status} onChange={setStatus} />
        <ClearFilters shown={changed} onClear={clearFilters} />
      </Card>
      {loans.length === 0 ? (
        <Card>
          <Empty>No loans yet.</Empty>
        </Card>
      ) : null}
      {loans.length > 0 && found.length === 0 ? (
        <Card>
          <Empty>No loans match these filters.</Empty>
        </Card>
      ) : null}
      {found.length > 0
        ? sides.map((dir) => {
            const side = people.filter((p) => p.direction === dir);
            const onSide = found.filter((l) => l.direction === dir);
            return (
              <View key={dir} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 4 }}>
                  <H2>{DIRECTION_LABEL[dir]}</H2>
                  {allArchived(onSide) ? <Badge kind="muted">Archived</Badge> : <Owed minor={loansOwed(onSide)} />}
                </View>
                <Card>
                  {side.length === 0 ? <Empty>No loans match these filters.</Empty> : null}
                  {side.map((p) => (
                    <Row
                      key={p.key}
                      title={p.name}
                      subtitle={loanCountText(p.loans.length)}
                      onPress={() => nav.push({ name: 'loanPerson', direction: dir, counterparty: p.name })}
                      badge={<SyncBadge status={sync.get(p.key)} />}
                      right={p.archived ? <Badge kind="muted">Archived</Badge> : p.settled ? <Badge kind="teal">Settled</Badge> : <Owed minor={p.owed_minor} />}
                    />
                  ))}
                </Card>
              </View>
            );
          })
        : null}
      {split === 'too large' ? <Notice kind="err">A total is too large to show exactly.</Notice> : null}
      {split && split !== 'too large' ? <LoanCharts split={split} /> : null}
      {adding ? <LoanSheet loan={null} onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}

/** Lent vs borrowed (two figures), and owed vs settled on each side, for the loans that match the filters and are not archived (the web's Loans charts). */
function LoanCharts({ split }: { split: ReturnType<typeof loanSplit> }) {
  const { c } = useTheme();
  const tile = (label: string, side: ReturnType<typeof loanSplit>['lent']) => (
    <Card style={{ padding: 14, flex: 1 }}>
      <T muted style={{ fontSize: 13 }}>{label}</T>
      <Money minor={side.owed_minor} style={{ fontSize: 20, marginTop: 2 }} />
      <T muted style={{ fontSize: 12, color: c.muted }}>{`${side.open_count} open · ${side.settled_count} settled`}</T>
    </Card>
  );
  return (
    <>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {tile('Owed to you (lent)', split.lent)}
        {tile('You owe (borrowed)', split.borrowed)}
      </View>
      <ChartCard title="Owed vs settled" note="The loans that match the filters, archived ones not counted. Settled = payments and write-offs so far, out of the amount plus charges.">
        {split.lent.total_minor > 0 ? <Meter value={split.lent.settled_minor} of={split.lent.total_minor} label="Lent: settled" /> : null}
        {split.borrowed.total_minor > 0 ? <Meter value={split.borrowed.settled_minor} of={split.borrowed.total_minor} label="Borrowed: settled" /> : null}
      </ChartCard>
    </>
  );
}

/**
 * A person's screen (2026-12-28): every loan with them on one side, whatever
 * the list's filters, newest first, with what they still owe (archived loans
 * are listed, badged "Archived, not counted", and left out, as everywhere on
 * Loans; "Archived" instead when every one is) and "Add loan" for them.
 */
export function LoanPersonScreen({ direction, counterparty }: { direction: LoanDirection; counterparty: string }) {
  const nav = useNav();
  const today = useToday();
  const loans = useData((db) => loansView(db, true).map(toItem));
  const [adding, setAdding] = useState(false);
  const theirs = personLoans(loans, direction, counterparty);
  const name = theirs[0]?.counterparty_name ?? counterparty;
  return (
    <Screen title={name} right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>
      <Card style={{ padding: 16 }}>
        <T muted>{direction === 'lent' ? 'They still owe' : 'I still owe'}</T>
        {/* Every loan archived: "Archived", as on their list row, not a 0 that reads as settled (alignSelf: no full-width bar). */}
        {allArchived(theirs) ? (
          <Badge kind="muted" style={{ alignSelf: 'flex-start', marginTop: 6 }}>
            Archived
          </Badge>
        ) : (
          <Owed minor={loansOwed(theirs)} style={{ fontSize: 26, marginTop: 4 }} />
        )}
        <T muted style={{ marginTop: 6 }}>{`${DIRECTION_LABEL[direction]} · ${loanCountText(theirs.length)}`}</T>
        <Gap />
        <Actions>
          <Button title="Add loan" onPress={() => setAdding(true)} />
        </Actions>
      </Card>
      <Card>
        {theirs.length === 0 ? <Empty>No loans with this person on this phone any more.</Empty> : null}
        {theirs.map((l) => (
          <Row
            key={l.id}
            title={day(l.started_on)}
            subtitle={`principal ${peso(l.principal_minor)}${l.due_on ? ` · due ${day(l.due_on)}` : ''}`}
            onPress={() => nav.push({ name: 'loan', id: l.id })}
            badge={<LoanBadges status={loanStatus(l, today)} sync={l.row.sync_status} />}
            right={<Money minor={Math.max(0, l.outstanding_minor)} />}
          />
        ))}
      </Card>
      {adding ? <LoanSheet loan={null} start={{ direction, counterparty_name: name }} onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}

/** A loan's status badge and its sync badge, side by side; on a narrow screen the second goes under the first. */
function LoanBadges({ status, sync }: { status: LoanStatus; sync: unknown }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', flexShrink: 1, gap: 6 }}>
      <LoanStatusBadge status={status} />
      <SyncBadge status={sync} />
    </View>
  );
}

/** The colour of each loan status's badge (2026-12-29, as on the web): Overdue amber, Settled teal, "Archived, not counted" grey. */
const STATUS_BADGE = { overdue: 'warn', settled: 'teal', archived: 'muted' } as const;

/** A loan's status badge, on a person's screen and on the loan's own screen; none while the loan is open. */
function LoanStatusBadge({ status, style }: { status: LoanStatus; style?: StyleProp<ViewStyle> }) {
  return status === 'open' ? null : (
    <Badge kind={STATUS_BADGE[status]} style={style}>
      {LOAN_STATUS_LABEL[status]}
    </Badge>
  );
}

export function LoanDetailScreen({ id }: { id: string }) {
  const nav = useNav();
  // The same today as the person's screen, so both show the same badge.
  const today = useToday();
  const loan = useData((db) => loansView(db, true).find((l) => l.id === id), [id]);
  const entries = useData((db) => loanEntriesOf(db, id), [id]);
  const walletNames = useData((db) => new Map(walletsView(db, true).map((w) => [w.id, String(w.name)])));
  const [editing, setEditing] = useState(false);
  const [entry, setEntry] = useState<LocalRow | 'new' | null>(null);
  if (!loan) {
    return (
      <Screen title="Loan" right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>
        <Empty>This loan is not on this phone any more.</Empty>
      </Screen>
    );
  }
  const direction = loan.direction as LoanDirection;
  return (
    <Screen title={String(loan.counterparty_name)} right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>
      <Card style={{ padding: 16 }}>
        <T muted>{direction === 'lent' ? 'They still owe' : 'I still owe'}</T>
        <Money minor={Math.max(0, loan.outstanding_minor)} style={{ fontSize: 26, marginTop: 4 }} />
        {/* The person's screen's badge (archived wins over settled); alignSelf: in this column it would otherwise stretch to a full-width bar. */}
        <LoanStatusBadge status={loanStatus(toItem(loan), today)} style={{ alignSelf: 'flex-start', marginTop: 6 }} />
        {loan.outstanding_minor < 0 ? <Notice kind="warn">{`Overpaid by ${peso(-loan.outstanding_minor)}.`}</Notice> : null}
        <T muted style={{ marginTop: 6 }}>
          {`${DIRECTION_LABEL[direction]} · principal ${peso(Number(loan.principal_minor))} on ${day(String(loan.started_on))}${loan.due_on ? ` · due ${day(String(loan.due_on))}` : ''}`}
        </T>
        {loan.terms_note ? <T style={{ marginTop: 6 }}>{String(loan.terms_note)}</T> : null}
        <Gap />
        <Actions>
          <Button title="Add entry" onPress={() => setEntry('new')} />
          <Button title="Edit loan" kind="secondary" onPress={() => setEditing(true)} />
        </Actions>
      </Card>
      <Card>
        {entries.length === 0 ? <Empty>No payments or charges yet.</Empty> : null}
        {entries.map((e) => (
          <Row
            key={e.id}
            title={entryKindLabel(e.kind as EntryKind, direction)}
            subtitle={`${day(String(e.occurred_on))}${e.wallet_id ? ` · ${walletNames.get(String(e.wallet_id)) ?? 'Syncing...'}` : ''}${e.note ? ` · ${String(e.note)}` : ''}`}
            onPress={() => setEntry(e)}
            badge={<SyncBadge status={e.sync_status} />}
            right={<Money minor={Number(e.amount_minor)} sign={e.kind === 'charge' ? 'neg' : 'pos'} />}
          />
        ))}
      </Card>
      {editing ? <LoanSheet loan={loan} onClose={() => setEditing(false)} /> : null}
      {entry ? <EntrySheet loan={loan} entry={entry === 'new' ? null : entry} onClose={() => setEntry(null)} /> : null}
    </Screen>
  );
}

/** `start`: a new loan only, the person and the side to start with ("Add loan" on a person's screen). */
function LoanSheet({ loan: shown, start, onClose }: { loan: LocalRow | null; start?: LoanStart; onClose: () => void }) {
  const loan = useOpened(shown);
  const { db, userId, now } = usePhone();
  const nav = useNav();
  const wallets = useData((d) => walletsView(d, true).filter((w) => !w.archived_at || w.id === loan?.wallet_id));
  const entryCount = useData((d) => (loan ? loanEntriesOf(d, loan.id).length : 0));
  const [form, setForm] = useState<LoanForm>(() =>
    loan ? loanToForm(loan as unknown as Parameters<typeof loanToForm>[0]) : { ...emptyLoanForm(todayLocal()), ...start },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<LoanForm>) => setForm((f) => ({ ...f, ...patch }));

  function save() {
    const r = loanValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (loan ? updateLocal(db, 'loans', loan.id, r.values, now(), loan) : createLocal(db, 'loans', userId, r.values, now())))) onClose();
  }
  function archive() {
    if (!loan) return;
    if (saver.run(() => updateLocal(db, 'loans', loan.id, { archived_at: loan.archived_at ? null : now() }, now(), loan), loan.archived_at ? 'Loan is back.' : 'Loan archived.')) onClose();
  }
  function remove() {
    if (!loan) return;
    const what = entryCount > 0 ? `This also deletes its ${entryCount} ${entryCount === 1 ? 'entry' : 'entries'}.` : undefined;
    Alert.alert('Delete this loan?', what, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          // The loan's current name and side (the screen's loan, not the copy kept when the sheet opened).
          const current = shown ?? loan;
          if (saver.run(() => deleteLoanWithEntries(db, loan.id, now()), 'Loan deleted.')) {
            onClose();
            // Their screen while they still have loans on that side (Back, as before), else the Loans list (2026-12-29, as on the web).
            const deleted = { id: loan.id, direction: current.direction as LoanDirection, counterparty_name: String(current.counterparty_name) };
            leaveDeletedLoan(nav, afterLoanDelete(loansView(db, true).map(toItem), deleted), loan.id);
          }
        },
      },
    ]);
  }
  return (
    <Sheet visible title={loan ? 'Edit loan' : 'Add loan'} onClose={onClose}>
      <Choice label="Direction" options={LOAN_DIRECTIONS.map((d) => ({ value: d, label: DIRECTION_LABEL[d] }))} value={form.direction} onChange={(direction) => set({ direction })} />
      <Field label="Who" value={form.counterparty_name} onChangeText={(counterparty_name) => set({ counterparty_name })} error={errors.counterparty_name} />
      <Field label="Principal" value={form.principal} onChangeText={(principal) => set({ principal })} keyboardType="decimal-pad" placeholder="0.00" error={errors.principal} />
      <RowPicker
        label={form.direction === 'lent' ? 'Paid out of wallet' : 'Received into wallet'}
        rows={wallets}
        none="No wallet"
        value={form.wallet_id}
        onChange={(wallet_id) => set({ wallet_id })}
        error={errors.wallet_id}
      />
      <Field label="Start date" value={form.started_on} onChangeText={(started_on) => set({ started_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.started_on} />
      <Field label="Due date (optional)" value={form.due_on} onChangeText={(due_on) => set({ due_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.due_on} />
      <Field label="Terms" value={form.terms_note} onChangeText={(terms_note) => set({ terms_note })} error={errors.terms_note} multiline />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {loan ? <Button title={loan.archived_at ? 'Bring back' : 'Archive'} kind="secondary" onPress={archive} /> : null}
        {loan ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}

function EntrySheet({ loan, entry: shown, onClose }: { loan: LocalRow; entry: LocalRow | null; onClose: () => void }) {
  const entry = useOpened(shown);
  const { db, userId, now } = usePhone();
  const wallets = useData((d) => walletsView(d, true).filter((w) => !w.archived_at || w.id === entry?.wallet_id));
  const direction = loan.direction as LoanDirection;
  const [form, setForm] = useState<EntryForm>(() =>
    entry
      ? entryToForm(entry as unknown as Parameters<typeof entryToForm>[0])
      : {
          loan_id: loan.id,
          kind: 'payment',
          amount: '',
          // The loan's wallet, unless it was archived since (then it is not in the picker).
          wallet_id: wallets.some((w) => w.id === loan.wallet_id) ? String(loan.wallet_id) : '',
          occurred_on: todayLocal(),
          note: '',
        },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<EntryForm>) => setForm((f) => ({ ...f, ...patch }));

  function save() {
    const r = entryValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (entry ? updateLocal(db, 'loan_entries', entry.id, r.values, now(), entry) : createLocal(db, 'loan_entries', userId, r.values, now())))) onClose();
  }
  function remove() {
    if (!entry) return;
    if (saver.run(() => deleteLocal(db, 'loan_entries', entry.id, now()), 'Entry deleted.')) onClose();
  }
  return (
    <Sheet visible title={entry ? 'Edit entry' : 'Add entry'} onClose={onClose}>
      <Choice label="Kind" options={LOAN_ENTRY_KINDS.map((k) => ({ value: k, label: entryKindLabel(k, direction) }))} value={form.kind} onChange={(kind) => set({ kind })} />
      {form.kind === 'payment' ? (
        <RowPicker label="Wallet" rows={wallets} none="No wallet" value={form.wallet_id} onChange={(wallet_id) => set({ wallet_id })} error={errors.wallet_id} />
      ) : null}
      <Field label="Amount" value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" placeholder="0.00" error={errors.amount} />
      <Field label="Date" value={form.occurred_on} onChangeText={(occurred_on) => set({ occurred_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.occurred_on} />
      <Field label="Note" value={form.note} onChangeText={(note) => set({ note })} error={errors.note} />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {entry ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}
