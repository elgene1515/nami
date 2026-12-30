// Wallets with their balances (computed from entries, never stored), the
// split by wallet and by kind (stage 4), and each wallet's number, masked.
import { FOLD_IDS, WALLET_KINDS, exactSum, walletSplit, type WalletSplit } from '@nami/shared';
import {
  emptyWalletForm,
  kindHasNumber,
  maskAccountNumber,
  walletKindChange,
  walletToForm,
  walletValues,
  type WalletForm,
  type WalletKind,
} from '@nami/shared/forms';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { BarList, ChartCard, Icon, SegmentBar } from '../ui/charts';
import { useTheme } from '../ui/theme';
import { useApp, useData, usePhone } from '../state/AppContext';
import type { LocalRow } from '../db/types';
import { createLocal, deleteLocal, liveChildren, updateLocal } from '../repo/outbox';
import { walletsView, type WalletView } from '../repo/queries';
import { WALLET_KIND_LABEL, isHexColor, peso } from '../ui/format';
import { Actions, Button, Card, Choice, Empty, Field, FoldTitle, Gap, H2, Money, Notice, Row, Screen, Sheet, SyncBadge, T, useFold } from '../ui/kit';
import { WALLET_COLORS, syncLine, useOpened, useSaver } from './common';

export function WalletsScreen() {
  const app = useApp();
  const { c } = useTheme();
  const [showArchived, setShowArchived] = useState(false);
  const wallets = useData((db) => walletsView(db, true));
  const [editing, setEditing] = useState<WalletView | 'new' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Stage 5: two sections, the list and the charts (By wallet and By type
  // together, as on Activity), each folding away, remembered on this phone.
  const [listOpen, setListOpen] = useFold(FOLD_IDS.walletsList);
  const [chartsOpen, setChartsOpen] = useFold(FOLD_IDS.walletsCharts);
  const live = wallets.filter((w) => !w.archived_at);
  const archived = wallets.filter((w) => w.archived_at);
  let total: number | null;
  try {
    total = exactSum(live.map((w) => w.balance_minor));
  } catch {
    total = null; // past the safe range: say so instead of showing a wrong figure
  }
  let split: WalletSplit | null = null;
  try {
    split = walletSplit(live.map((w) => ({ id: w.id, name: String(w.name), kind: String(w.kind), balance_minor: w.balance_minor })));
  } catch {
    split = null; // a total past the safe range: the charts are left out
  }

  async function refresh() {
    setRefreshing(true);
    await app.syncNow();
    setRefreshing(false);
  }

  return (
    <Screen title="Wallets" right={<Button title="Add" small onPress={() => setEditing('new')} />} onRefresh={refresh} refreshing={refreshing}>
      <Card style={{ padding: 16 }}>
        <T muted>Total in wallets</T>
        {total === null ? (
          <T style={{ fontSize: 20, marginTop: 4, color: c.err }}>Too large to show exactly</T>
        ) : (
          <Money minor={total} style={{ fontSize: 28, marginTop: 4 }} />
        )}
        <T muted style={{ fontSize: 13, marginTop: 6 }}>
          {syncLine(app.status)}
        </T>
      </Card>
      {live.length ? <FoldTitle title={`Your wallets (${live.length})`} open={listOpen} onToggle={setListOpen} /> : null}
      {live.length === 0 || listOpen ? (
        <Card>
          {live.length === 0 ? <Empty>No wallets yet. Add your cash, bank or e-wallet.</Empty> : null}
          {live.map((w) => (
            <WalletRow key={w.id} w={w} onPress={() => setEditing(w)} />
          ))}
        </Card>
      ) : null}
      {split && split.byWallet.length ? <FoldTitle title="Charts" open={chartsOpen} onToggle={setChartsOpen} /> : null}
      {split && split.byWallet.length && chartsOpen ? (
        <>
          <ChartCard title="By wallet" note="Money in each wallet, largest first.">
            <BarList parts={split.byWallet} total={split.total_minor} empty="No money in wallets yet." />
          </ChartCard>
          <ChartCard
            title="By type"
            note={split.debts.length ? `Below zero, not counted here: ${split.debts.map((d) => d.label).join(', ')}.` : undefined}
          >
            <SegmentBar
              parts={split.byKind.map((p) => ({ ...p, label: WALLET_KIND_LABEL[p.key as WalletKind] ?? p.key }))}
              total={split.total_minor}
              label="Money by wallet type"
            />
          </ChartCard>
        </>
      ) : null}
      {archived.length > 0 ? (
        <>
          <Button title={showArchived ? 'Hide archived' : `Show archived (${archived.length})`} kind="ghost" small onPress={() => setShowArchived(!showArchived)} />
          {showArchived ? (
            <Card>
              {archived.map((w) => (
                <WalletRow key={w.id} w={w} onPress={() => setEditing(w)} />
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
      {editing ? <WalletSheet wallet={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}

function WalletRow({ w, onPress }: { w: WalletView; onPress: () => void }) {
  const kind = WALLET_KIND_LABEL[w.kind as WalletKind] ?? String(w.kind);
  const sub = w.stashed_minor ? `${kind} · ${peso(w.available_minor)} available, ${peso(w.stashed_minor)} in stashes` : kind;
  return (
    <Row
      title={String(w.name)}
      subtitle={sub}
      onPress={onPress}
      badge={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <SyncBadge status={w.sync_status} />
          {w.account_number ? <WalletNumber number={String(w.account_number)} kind={String(w.kind)} /> : null}
        </View>
      }
      right={
        <View style={{ alignItems: 'flex-end', flexDirection: 'row', gap: 8 }}>
          {isHexColor(w.color) ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: w.color, alignSelf: 'center' }} /> : null}
          <Money minor={w.balance_minor} />
        </View>
      }
    />
  );
}

function WalletSheet({ wallet: shown, onClose }: { wallet: LocalRow | null; onClose: () => void }) {
  const wallet = useOpened(shown);
  const { db, userId, now } = usePhone();
  const [form, setForm] = useState<WalletForm>(() =>
    wallet ? walletToForm(wallet as unknown as Parameters<typeof walletToForm>[0]) : emptyWalletForm(),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<WalletForm>) => setForm((f) => ({ ...f, ...patch }));
  // An existing number starts hidden; a new wallet's field (or one without a
  // number yet) stays open while it is typed (code-review finding, stage 4).
  const [numberShown, setNumberShown] = useState(() => !wallet?.account_number);

  function save() {
    const r = walletValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (wallet ? updateLocal(db, 'wallets', wallet.id, r.values, now(), wallet) : createLocal(db, 'wallets', userId, r.values, now())))) onClose();
  }

  function archive() {
    if (!wallet) return;
    if (saver.run(() => updateLocal(db, 'wallets', wallet.id, { archived_at: wallet.archived_at ? null : now() }, now(), wallet), wallet.archived_at ? 'Wallet is back.' : 'Wallet archived.')) onClose();
  }

  function remove() {
    if (!wallet) return;
    const children = liveChildren(db, 'wallets', wallet.id);
    if (children > 0) {
      saver.setError(`This wallet has ${children} ${children === 1 ? 'entry' : 'entries'}, so it can only be archived (its entries keep counting).`);
      return;
    }
    Alert.alert('Delete this wallet?', String(wallet.name), [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => saver.run(() => deleteLocal(db, 'wallets', wallet.id, now()), 'Wallet deleted.') && onClose() },
    ]);
  }

  return (
    <Sheet visible title={wallet ? 'Edit wallet' : 'Add wallet'} onClose={onClose}>
      <Field label="Name" value={form.name} onChangeText={(name) => set({ name })} error={errors.name} />
      <Choice
        label="Kind"
        options={WALLET_KINDS.map((k) => ({ value: k, label: WALLET_KIND_LABEL[k] }))}
        value={form.kind}
        onChange={(kind) => setForm((f) => walletKindChange(f, kind))}
      />
      {kindHasNumber(form.kind) || form.number ? (
        numberShown || !form.number ? (
          <Field
            label={`${numberLabel(form.kind)} (optional)`}
            value={form.number ?? ''}
            onChangeText={(number) => set({ number })}
            keyboardType={form.kind === 'bank' ? 'default' : 'number-pad'}
            autoCapitalize="none"
            error={errors.number}
            hint="Kept in full; lists show only the last 4 digits until you tap the eye."
          />
        ) : (
          <NumberHidden label={numberLabel(form.kind)} number={form.number} onShow={() => setNumberShown(true)} />
        )
      ) : null}
      <Field
        label="Opening balance"
        value={form.opening}
        onChangeText={(opening) => set({ opening })}
        keyboardType="decimal-pad"
        placeholder="0.00"
        error={errors.opening}
        hint="What the wallet held before you started using NAMI. Can be negative (a credit card)."
      />
      <Choice
        label="Color"
        options={WALLET_COLORS.some((o) => o.value === form.color) ? WALLET_COLORS : [...WALLET_COLORS, { value: form.color, label: 'Current color' }]}
        value={form.color}
        onChange={(color) => set({ color })}
      />
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {wallet ? <Button title={wallet.archived_at ? 'Bring back' : 'Archive'} kind="secondary" onPress={archive} /> : null}
        {wallet ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
      {wallet ? (
        <>
          <Gap />
          <H2>About archiving</H2>
          <T muted style={{ fontSize: 13 }}>
            An archived wallet is hidden from pickers; its entries still count. A wallet with entries cannot be deleted.
          </T>
        </>
      ) : null}
    </Sheet>
  );
}

/** What the number of each kind of wallet is called. */
function numberLabel(kind: string): string {
  if (kind === 'credit') return 'Card number';
  if (kind === 'ewallet') return 'E-wallet number';
  return 'Account number';
}

/** A wallet number in a list: the last 4 until the eye is tapped. */
function WalletNumber({ number, kind }: { number: string; kind: string }) {
  const { c } = useTheme();
  const [shown, setShown] = useState(false);
  const label = numberLabel(kind);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text style={{ color: c.muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>{shown ? number : maskAccountNumber(number)}</Text>
      <Pressable
        onPress={() => setShown(!shown)}
        accessibilityRole="button"
        accessibilityState={{ selected: shown }}
        accessibilityLabel={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}
        hitSlop={10}
        style={{ padding: 4 }}
      >
        <Icon name={shown ? 'eyeOff' : 'eye'} size={18} color={c.muted} />
      </Pressable>
    </View>
  );
}

/** The form's number while hidden: masked, with an eye to show and edit it. */
function NumberHidden({ label, number, onShow }: { label: string; number: string; onShow: () => void }) {
  const { c } = useTheme();
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ color: c.muted, fontSize: 13, fontWeight: '600', marginBottom: 6 }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: c.text, fontSize: 16, fontVariant: ['tabular-nums'] }}>{maskAccountNumber(number)}</Text>
        <Pressable onPress={onShow} accessibilityRole="button" accessibilityLabel="Show and edit the number" hitSlop={10} style={{ padding: 6 }}>
          <Icon name="eye" size={20} color={c.accent} />
        </Pressable>
      </View>
    </View>
  );
}
