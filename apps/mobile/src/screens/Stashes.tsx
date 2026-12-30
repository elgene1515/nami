// Stashes (money set aside inside wallets) and their movements.
import { exactSum, stashByWallet, stashDeleteText, stashSplit, todayLocal } from '@nami/shared';
import { BarList, ChartCard, Meter } from '../ui/charts';
import { emptyStashForm, movementToForm, movementValues, stashToForm, stashValues, type MovementForm, type StashForm } from '@nami/shared/forms';
import { useState } from 'react';
import { Alert } from 'react-native';
import { useApp, useData, usePhone } from '../state/AppContext';
import { useNav } from '../state/nav';
import { getRow } from '../db/rows';
import type { LocalRow } from '../db/types';
import { deleteStashWithMovements } from '../repo/actions';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { movementsOf, stashesView, walletsView, type StashView } from '../repo/queries';
import { day, peso, progress } from '../ui/format';
import { Actions, Bar, Button, Card, Choice, Empty, Field, Gap, Money, Notice, Row, Screen, Sheet, SyncBadge, T } from '../ui/kit';
import { RowPicker, useOpened, useSaver } from './common';

export function StashesScreen() {
  const app = useApp();
  const nav = useNav();
  const stashes = useData((db) => stashesView(db));
  const [adding, setAdding] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  return (
    <Screen
      title="Stashes"
      right={<Button title="Add" small onPress={() => setAdding(true)} />}
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        await app.syncNow();
        setRefreshing(false);
      }}
    >
      <T muted style={{ fontSize: 13 }}>
        Money set aside for a goal. It stays in its wallet, but is no longer counted as available.
      </T>
      <Card>
        {stashes.length === 0 ? <Empty>No stashes yet. Make one for an emergency fund or a trip.</Empty> : null}
        {stashes.map((s) => {
          const p = progress(s.saved_minor, s.target_minor as number | null);
          return (
            <Row
              key={s.id}
              title={String(s.name)}
              subtitle={s.target_minor ? `${peso(s.saved_minor)} of ${peso(Number(s.target_minor))}${s.target_on ? ` by ${day(String(s.target_on))}` : ''}` : undefined}
              onPress={() => nav.push({ name: 'stash', id: s.id })}
              badge={p !== null ? <Bar value={p} /> : <SyncBadge status={s.sync_status} />}
              right={<Money minor={s.saved_minor} />}
            />
          );
        })}
      </Card>
      <StashCharts stashes={stashes} />
      {adding ? <StashSheet stash={null} onClose={() => setAdding(false)} /> : null}
    </Screen>
  );
}

/** Share of each stash, and progress to the targets (the web's two Stashes charts). */
function StashCharts({ stashes }: { stashes: readonly StashView[] }) {
  let split: ReturnType<typeof stashSplit>;
  let targets: { count: number; reached: number; saved: number; target: number } | null = null;
  try {
    split = stashSplit(stashes.map((s) => ({ id: s.id, name: String(s.name), saved_minor: s.saved_minor })));
    const withTarget = stashes.filter((s) => typeof s.target_minor === 'number' && s.target_minor > 0);
    if (withTarget.length) {
      targets = {
        count: withTarget.length,
        reached: withTarget.filter((s) => s.saved_minor >= Number(s.target_minor)).length,
        saved: exactSum(withTarget.map((s) => Math.max(0, Math.min(s.saved_minor, Number(s.target_minor))))),
        target: exactSum(withTarget.map((s) => Number(s.target_minor))),
      };
    }
  } catch {
    return <Notice kind="err">A total is too large to show exactly.</Notice>;
  }
  if (!split.parts.length) return null;
  return (
    <>
      <ChartCard title="Share of your stashes" note={`${peso(split.total_minor)} set aside in all.`}>
        <BarList parts={split.parts} total={split.total_minor} empty="Nothing set aside yet." />
      </ChartCard>
      <ChartCard title="Progress to targets">
        {targets ? (
          <Meter value={targets.saved} of={targets.target} label={`${targets.reached} of ${targets.count} targets reached`} />
        ) : (
          <T muted style={{ fontSize: 13 }}>No stash has a target yet. Add one to see your progress here.</T>
        )}
      </ChartCard>
    </>
  );
}

export function StashDetailScreen({ id }: { id: string }) {
  const nav = useNav();
  const stash = useData((db) => stashesView(db, true).find((s) => s.id === id), [id]);
  const moves = useData((db) => movementsOf(db, id), [id]);
  const walletNames = useData((db) => new Map(walletsView(db, true).map((w) => [w.id, String(w.name)])));
  const [editing, setEditing] = useState(false);
  const [move, setMove] = useState<LocalRow | 'new' | null>(null);
  if (!stash) {
    return (
      <Screen title="Stash" right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>
        <Empty>This stash is not on this phone any more.</Empty>
      </Screen>
    );
  }
  const p = progress(stash.saved_minor, stash.target_minor as number | null);
  return (
    <Screen title={String(stash.name)} right={<Button title="Back" kind="ghost" small onPress={nav.back} />}>
      <Card style={{ padding: 16 }}>
        <T muted>Saved</T>
        <Money minor={stash.saved_minor} style={{ fontSize: 26, marginTop: 4 }} />
        {stash.target_minor ? (
          <T muted style={{ marginTop: 4 }}>
            {`Target ${peso(Number(stash.target_minor))}${stash.target_on ? ` by ${day(String(stash.target_on))}` : ''}`}
          </T>
        ) : null}
        {p !== null ? <Bar value={p} /> : null}
        {stash.note ? <T style={{ marginTop: 8 }}>{String(stash.note)}</T> : null}
        <Gap />
        <Actions>
          <Button title="Add movement" onPress={() => setMove('new')} />
          <Button title="Edit stash" kind="secondary" onPress={() => setEditing(true)} />
        </Actions>
      </Card>
      <Card>
        {moves.length === 0 ? <Empty>Nothing set aside yet.</Empty> : null}
        {moves.map((m) => (
          <Row
            key={m.id}
            title={m.kind === 'allocate' ? 'Set aside' : 'Taken out'}
            subtitle={`${day(String(m.occurred_on))} · ${walletNames.get(String(m.wallet_id)) ?? 'Syncing...'}${m.note ? ` · ${String(m.note)}` : ''}`}
            onPress={() => setMove(m)}
            badge={<SyncBadge status={m.sync_status} />}
            right={<Money minor={Number(m.amount_minor)} sign={m.kind === 'allocate' ? 'pos' : 'neg'} />}
          />
        ))}
      </Card>
      {editing ? <StashSheet stash={stash} onClose={() => setEditing(false)} /> : null}
      {move ? <MovementSheet stashId={id} movement={move === 'new' ? null : move} onClose={() => setMove(null)} /> : null}
    </Screen>
  );
}

function StashSheet({ stash: shown, onClose }: { stash: LocalRow | null; onClose: () => void }) {
  const stash = useOpened(shown);
  const { db, userId, now } = usePhone();
  const nav = useNav();
  const [form, setForm] = useState<StashForm>(() => (stash ? stashToForm(stash as unknown as Parameters<typeof stashToForm>[0]) : emptyStashForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<StashForm>) => setForm((f) => ({ ...f, ...patch }));

  function save() {
    const r = stashValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (stash ? updateLocal(db, 'stashes', stash.id, r.values, now(), stash) : createLocal(db, 'stashes', userId, r.values, now())))) onClose();
  }
  function archive() {
    if (!stash) return;
    if (saver.run(() => updateLocal(db, 'stashes', stash.id, { archived_at: stash.archived_at ? null : now() }, now(), stash), stash.archived_at ? 'Stash is back.' : 'Stash archived.')) onClose();
  }
  // Stage 5: a stash is deleted with its movements; the question says how each
  // wallet's available balance changes (shared stashDeleteText, as on the web).
  function remove() {
    if (!stash) return;
    const movements = movementsOf(db, stash.id);
    const names = new Map(walletsView(db, true).map((w) => [w.id, String(w.name)]));
    let text: string;
    try {
      text = stashDeleteText(
        { name: String(stash.name) },
        movements.length,
        stashByWallet(movements.map((m) => ({ wallet_id: String(m.wallet_id), kind: String(m.kind), amount_minor: Number(m.amount_minor) }))),
        (id) => names.get(id),
      );
    } catch {
      saver.setError('A total is too large to show exactly.');
      return;
    }
    Alert.alert('Delete this stash?', text, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (saver.run(() => deleteStashWithMovements(db, stash.id, now()), 'Stash deleted.')) {
            onClose();
            nav.back();
          }
        },
      },
    ]);
  }
  return (
    <Sheet visible title={stash ? 'Edit stash' : 'Add stash'} onClose={onClose}>
      <Field label="Name" value={form.name} onChangeText={(name) => set({ name })} error={errors.name} />
      <Field label="Target (optional)" value={form.target} onChangeText={(target) => set({ target })} keyboardType="decimal-pad" placeholder="0.00" error={errors.target} />
      <Field label="Target date (optional)" value={form.target_on} onChangeText={(target_on) => set({ target_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.target_on} />
      <Field label="Note" value={form.note} onChangeText={(note) => set({ note })} error={errors.note} />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {stash ? <Button title={stash.archived_at ? 'Bring back' : 'Archive'} kind="secondary" onPress={archive} /> : null}
        {stash ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}

function MovementSheet({ stashId, movement: shown, onClose }: { stashId: string; movement: LocalRow | null; onClose: () => void }) {
  const movement = useOpened(shown);
  const { db, userId, now } = usePhone();
  const wallets = useData((d) => walletsView(d, true).filter((w) => !w.archived_at || w.id === movement?.wallet_id));
  const [form, setForm] = useState<MovementForm>(() =>
    movement
      ? movementToForm(movement as unknown as Parameters<typeof movementToForm>[0])
      : { stash_id: stashId, wallet_id: wallets[0]?.id ?? '', kind: 'allocate', amount: '', occurred_on: todayLocal(), note: '' },
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<MovementForm>) => setForm((f) => ({ ...f, ...patch }));

  function save() {
    const r = movementValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (movement ? updateLocal(db, 'stash_movements', movement.id, r.values, now(), movement) : createLocal(db, 'stash_movements', userId, r.values, now())))) onClose();
  }
  function remove() {
    if (!movement) return;
    if (saver.run(() => deleteLocal(db, 'stash_movements', movement.id, now()), 'Movement deleted.')) onClose();
  }
  const stashName = String(getRow(db, 'stashes', stashId)?.name ?? '');
  return (
    <Sheet visible title={movement ? 'Edit movement' : `Movement: ${stashName}`} onClose={onClose}>
      <Choice
        label="Kind"
        options={[
          { value: 'allocate', label: 'Set aside' },
          { value: 'withdraw', label: 'Take out' },
        ]}
        value={form.kind}
        onChange={(kind) => set({ kind })}
      />
      <RowPicker label="Wallet" rows={wallets} value={form.wallet_id} onChange={(wallet_id) => set({ wallet_id })} error={errors.wallet_id} />
      <Field label="Amount" value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" placeholder="0.00" error={errors.amount} />
      <Field label="Date" value={form.occurred_on} onChangeText={(occurred_on) => set({ occurred_on })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.occurred_on} />
      <Field label="Note" value={form.note} onChangeText={(note) => set({ note })} error={errors.note} />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {movement ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}
