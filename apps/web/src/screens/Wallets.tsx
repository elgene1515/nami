import { FOLD_IDS, WALLET_KINDS, walletSplit, type WalletSplit } from '@nami/shared';
import { useState, type FormEvent } from 'react';
import { BarList, ChartCard, Icon, SegmentBar } from '../charts';
import { Fold } from '../fold';
import type { Wallet } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { WALLET_KIND_LABEL, isHexColor, safeSum } from '../lib/format';
import {
  emptyWalletForm,
  kindHasNumber,
  maskAccountNumber,
  walletKindChange,
  walletToForm,
  walletValues,
  type FieldErrors,
  type WalletForm,
  type WalletKind,
} from '../lib/forms';
import { archiveMutation, createMutation, updateMutation } from '../lib/mutations';
import { Empty, Field, FormButtons, Loading, Money, Problems, Sheet } from '../ui';

export function WalletsScreen() {
  const { api } = useApp();
  const { data, error, loading } = useLoad(() => api.wallets(), []);
  const [editing, setEditing] = useState<Wallet | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const wallets = data ?? [];
  const live = wallets.filter((w) => !w.archived_at);
  const shown = showArchived ? wallets : live;
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setRevealed((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  let split: WalletSplit | null = null;
  try {
    split = walletSplit(live);
  } catch {
    split = null; // a total too large: the tiles above already say "Too large"
  }

  return (
    <section>
      <div className="screen-head">
        <h1>Wallets</h1>
        <button className="primary" onClick={() => setEditing('new')}>
          Add wallet
        </button>
      </div>
      <div className="totals">
        <div>
          <span className="muted">Total balance</span>
          <Money minor={safeSum(live.map((w) => w.balance_minor))} className="big" />
        </div>
        <div>
          <span className="muted">Available (after stashes)</span>
          <Money minor={safeSum(live.map((w) => w.available_minor))} className="big" />
        </div>
      </div>
      <Loading error={error} loading={loading && !data} />
      {data && shown.length === 0 ? <Empty>No wallets yet. Add your cash, bank or e-wallet.</Empty> : null}
      {/* Stage 5: two sections, the list and the Charts, each folds away (remembered on this browser), like the Transactions tab's Charts. */}
      {shown.length ? (
        <Fold id={FOLD_IDS.walletsList} className="section-fold" title={<h2>Your wallets</h2>} extra={`${shown.length}`}>
          <ul className="cards">
            {shown.map((w) => (
              <li key={w.id} className={`card ${w.archived_at ? 'archived' : ''}`}>
                <button className="card-main" onClick={() => setEditing(w)}>
                  <span className="dot" style={{ background: isHexColor(w.color) ? w.color : undefined }} />
                  <span className="card-title">
                    {w.name}
                    <small className="muted">
                      {WALLET_KIND_LABEL[w.kind]}
                      {w.archived_at ? ' · archived' : ''}
                    </small>
                  </span>
                  <Money minor={w.balance_minor} className="big" />
                </button>
                {w.account_number ? (
                  <WalletNumber number={w.account_number} shown={revealed.has(w.id)} onToggle={() => toggle(w.id)} label={numberLabel(w.kind)} />
                ) : null}
                <div className="card-foot">
                  <span className="muted">
                    Stashed <Money minor={w.stashed_minor} /> · Available <Money minor={w.available_minor} />
                  </span>
                  <a href={`#/transactions?wallet=${w.id}`}>Transactions</a>
                </div>
                {w.available_minor < 0 && w.kind !== 'credit' ? (
                  <p className="warn-text">Less available than stashed: check the stashes in this wallet.</p>
                ) : null}
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
      {wallets.some((w) => w.archived_at) ? (
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      ) : null}
      {split && split.byWallet.length ? (
        <Fold id={FOLD_IDS.walletsCharts} className="section-fold" title={<h2>Charts</h2>}>
          <div className="dash two">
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
          </div>
        </Fold>
      ) : null}
      {editing ? <WalletSheet wallet={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function WalletSheet({ wallet, onClose }: { wallet: Wallet | null; onClose: () => void }) {
  const { user } = useApp();
  const { busy, error, run } = useSaver();
  const [form, setForm] = useState<WalletForm>(() => (wallet ? walletToForm(wallet) : emptyWalletForm()));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<WalletForm>) => setForm((f) => ({ ...f, ...patch }));
  // An existing number starts hidden; a new wallet's field (or one without a
  // number yet) stays open while it is typed (code-review finding, stage 4).
  const [numberShown, setNumberShown] = useState(() => !wallet?.account_number);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = walletValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = wallet ? updateMutation('wallets', wallet, r.values) : createMutation('wallets', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function toggleArchive() {
    if (!wallet) return;
    const m = archiveMutation('wallets', wallet, !wallet.archived_at);
    if (m) await run([m], onClose);
  }

  return (
    <Sheet busy={busy} title={wallet ? 'Edit wallet' : 'New wallet'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" error={errors.name}>
          {(id) => <input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />}
        </Field>
        <Field label="Type">
          {(id) => (
            <select id={id} value={form.kind} onChange={(e) => setForm((f) => walletKindChange(f, e.target.value as WalletKind))}>
              {WALLET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {WALLET_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {kindHasNumber(form.kind) || form.number ? (
          <Field label={`${numberLabel(form.kind)} (optional)`} error={errors.number} hint="Kept in full; lists show only the last 4 digits until you tap the eye.">
            {(id) =>
              numberShown || !form.number ? (
                <div className="inline">
                  <input
                    id={id}
                    value={form.number ?? ''}
                    onChange={(e) => set({ number: e.target.value })}
                    autoComplete="off"
                    spellCheck={false}
                    inputMode={form.kind === 'bank' ? 'text' : 'numeric'}
                    maxLength={60}
                  />
                  {form.number ? (
                    <button type="button" className="ghost eye" onClick={() => setNumberShown(false)} aria-label="Hide the number">
                      <Icon name="eyeOff" />
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="inline">
                  <span id={id} className="number">
                    {maskAccountNumber(form.number)}
                  </span>
                  <button type="button" className="ghost eye" onClick={() => setNumberShown(true)} aria-label="Show and edit the number">
                    <Icon name="eye" />
                  </button>
                </div>
              )
            }
          </Field>
        ) : null}
        <Field label="Opening balance (₱)" error={errors.opening} hint="What the wallet held when you started using NAMI. Can be negative for a credit card.">
          {(id) => (
            <input id={id} inputMode="decimal" placeholder="0.00" value={form.opening} onChange={(e) => set({ opening: e.target.value })} />
          )}
        </Field>
        <Field label="Color (optional)" hint={form.color ? undefined : 'No color yet. Pick one to set it.'}>
          {(id) => (
            <div className="inline">
              <input id={id} type="color" value={form.color || '#0f766e'} onChange={(e) => set({ color: e.target.value })} />
              {form.color ? (
                <button type="button" className="ghost small" onClick={() => set({ color: '' })}>
                  No color
                </button>
              ) : null}
            </div>
          )}
        </Field>
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {wallet ? (
            <button type="button" className="ghost" onClick={toggleArchive} disabled={busy}>
              {wallet.archived_at ? 'Bring back' : 'Archive'}
            </button>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}

/** What the number of each kind of wallet is called. */
export function numberLabel(kind: string): string {
  if (kind === 'credit') return 'Card number';
  if (kind === 'ewallet') return 'E-wallet number';
  return 'Account number';
}

/** A wallet number, masked to the last 4 until the eye is pressed. */
export function WalletNumber({ number, shown, onToggle, label }: { number: string; shown: boolean; onToggle: () => void; label: string }) {
  return (
    <div className="card-foot" style={{ borderTop: 0, paddingTop: 0, marginTop: '0.35rem' }}>
      <span className="number">
        <span className="muted">{label}</span> {shown ? number : maskAccountNumber(number)}
      </span>
      <button type="button" className="ghost eye" onClick={onToggle} aria-pressed={shown} aria-label={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`}>
        <Icon name={shown ? 'eyeOff' : 'eye'} />
      </button>
    </div>
  );
}
