// Loans (lent or borrowed) and their entries; outstanding = principal +
// charges - payments - write-offs, computed, never stored.
import { LOAN_DIRECTIONS, LOAN_ENTRY_KINDS, loanFigures, loanSplit, todayLocal } from '@nami/shared';
import { ChartCard, Meter } from '../ui/charts';
import { emptyLoanForm, entryToForm, entryValues, loanToForm, loanValues, type EntryForm, type EntryKind, type LoanDirection, type LoanForm } from '@nami/shared/forms';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { useApp, useData, usePhone } from '../state/AppContext';
import { useNav } from '../state/nav';
import type { LocalRow } from '../db/types';
import { deleteLoanWithEntries } from '../repo/actions';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { ledgerInput, loanEntriesOf, loansView, walletsView } from '../repo/queries';
import { DIRECTION_LABEL, day, entryKindLabel, peso } from '../ui/format';
import { useTheme } from '../ui/theme';
import { Actions, Badge, Button, Card, Choice, Empty, Field, Gap, Money, Notice, Row, Screen, Sheet, SyncBadge, T } from '../ui/kit';
import { RowPicker, useOpened, useSaver } from './common';

export function LoansScreen() {
  const app = useApp();
  const nav = useNav();
  const loans = useData((db) => loansView(db));
  const split = useData((db) => {
    try {
      const figures = loanFigures(ledgerInput(db));
      return loanSplit(
        loansView(db).map((l) => ({
          direction: l.direction as 'lent' | 'borrowed',
          principal_minor: Number(l.principal_minor),
          outstanding_minor: l.outstanding_minor,
          charged_minor: figures.get(l.id)?.charged_minor ?? 0,
          settled_minor: figures.get(l.id)?.settled_minor ?? 0,
        })),
      );
    } catch {
      return 'too large' as const;
    }
  });
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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
      <Card>
        {loans.length === 0 ? <Empty>No loans yet.</Empty> : null}
        {loans.map((l) => (
          <Row
            key={l.id}
            title={String(l.counterparty_name)}
            subtitle={`${DIRECTION_LABEL[l.direction as LoanDirection]} · ${peso(Number(l.principal_minor))} since ${day(String(l.started_on))}`}
            onPress={() => nav.push({ name: 'loan', id: l.id })}
            badge={<SyncBadge status={l.sync_status} />}
            right={l.outstanding_minor <= 0 ? <Badge kind="muted">Settled</Badge> : <Money minor={l.outstanding_minor} />}
          />
        ))}
      </Card>
      {split === 'too large' ? <Notice kind="err">A total is too large to show exactly.</Notice> : null}
      {split !== 'too large' && loans.length ? <LoanCharts split={split} /> : null}
      {adding ? <LoanSheet loan={null} onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}

/** Lent vs borrowed (two figures), and owed vs settled on each side (the web's Loans charts). */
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
      <ChartCard title="Owed vs settled" note="Settled = payments and write-offs so far, out of the amount plus charges.">
        {split.lent.total_minor > 0 ? <Meter value={split.lent.settled_minor} of={split.lent.total_minor} label="Lent: settled" /> : null}
        {split.borrowed.total_minor > 0 ? <Meter value={split.borrowed.settled_minor} of={split.borrowed.total_minor} label="Borrowed: settled" /> : null}
      </ChartCard>
    </>
  );
}

export function LoanDetailScreen({ id }: { id: string }) {
  const nav = useNav();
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
        {/* alignSelf: in this column the badge would otherwise stretch to a full-width bar. */}
        {loan.outstanding_minor <= 0 ? <Badge kind="muted" style={{ alignSelf: 'flex-start', marginTop: 6 }}>Settled</Badge> : null}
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

function LoanSheet({ loan: shown, onClose }: { loan: LocalRow | null; onClose: () => void }) {
  const loan = useOpened(shown);
  const { db, userId, now } = usePhone();
  const nav = useNav();
  const wallets = useData((d) => walletsView(d, true).filter((w) => !w.archived_at || w.id === loan?.wallet_id));
  const entryCount = useData((d) => (loan ? loanEntriesOf(d, loan.id).length : 0));
  const [form, setForm] = useState<LoanForm>(() => (loan ? loanToForm(loan as unknown as Parameters<typeof loanToForm>[0]) : emptyLoanForm(todayLocal())));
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
          if (saver.run(() => deleteLoanWithEntries(db, loan.id, now()), 'Loan deleted.')) {
            onClose();
            nav.back();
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
        {loan ? <Button title={loan.archived_at ? 'Unarchive' : 'Archive'} kind="secondary" onPress={archive} /> : null}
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
