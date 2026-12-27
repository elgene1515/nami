// Stashes are earmarks inside wallets (decision D9): allocating moves money
// into a stash's share of a wallet, which lowers "available", not the balance.
import { exactSum, stashSplit, todayLocal } from '@nami/shared';
import { BarList, ChartCard, Meter } from '../charts';
import { useState, type FormEvent } from 'react';
import type { Stash, StashMovement, Wallet } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { day, peso, progress } from '../lib/format';
import {
  emptyStashForm,
  movementToForm,
  movementValues,
  stashToForm,
  stashValues,
  type FieldErrors,
  type MovementForm,
  type MovementKind,
  type StashForm,
} from '../lib/forms';
import { archiveMutation, createMutation, deleteMutation, updateMutation } from '../lib/mutations';
import { deleteStash, stashDeleteQuestion } from '../lib/stashDelete';
import { Bar, Empty, Field, FormButtons, Loading, Money, Notice, Problems, Segmented, Sheet } from '../ui';

export function StashesScreen() {
  const { api } = useApp();
  const { data, error, loading } = useLoad(() => api.stashes(), []);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const all = data ?? [];
  const shown = all.filter((s) => showArchived || !s.archived_at);
  const charts = stashCharts(all.filter((s) => !s.archived_at));

  return (
    <section>
      <div className="screen-head">
        <h1>Stashes</h1>
        <button className="primary" onClick={() => setAdding(true)}>
          Add stash
        </button>
      </div>
      <p className="muted intro">Money set aside inside your wallets. It stays in the wallet's balance but is no longer "available".</p>
      <Loading error={error} loading={loading && !data} />
      {charts === 'too large' ? <Notice kind="error">A total is too large to show exactly.</Notice> : null}
      {charts && charts !== 'too large' && charts.split.parts.length ? (
        <div className="dash two analytics">
          <ChartCard title="Share of your stashes" note={`${peso(charts.split.total_minor)} set aside in all.`}>
            <BarList parts={charts.split.parts} total={charts.split.total_minor} empty="Nothing set aside yet." />
          </ChartCard>
          <ChartCard title="Progress to targets">
            {charts.targets ? (
              <Meter value={charts.targets.saved} of={charts.targets.target} label={`${charts.targets.reached} of ${charts.targets.count} targets reached`} />
            ) : (
              <p className="muted small">No stash has a target yet. Add one to see your progress here.</p>
            )}
          </ChartCard>
        </div>
      ) : null}
      {data && shown.length === 0 ? <Empty>No stashes yet. Make one for an emergency fund or a trip.</Empty> : null}
      <ul className="cards">
        {shown.map((s) => {
          const p = progress(s.saved_minor, s.target_minor);
          return (
            <li key={s.id} className={`card ${s.archived_at ? 'archived' : ''}`}>
              <a className="card-main" href={`#/stashes/${s.id}`}>
                <span className="card-title">
                  {s.name}
                  <small className="muted">
                    {s.target_minor ? `Target ${peso(s.target_minor)}` : 'No target'}
                    {s.target_on ? ` by ${day(s.target_on)}` : ''}
                    {s.archived_at ? ' · archived' : ''}
                  </small>
                </span>
                <Money minor={s.saved_minor} className="big" />
              </a>
              {p !== null ? <Bar value={p} /> : null}
            </li>
          );
        })}
      </ul>
      {all.some((s) => s.archived_at) ? (
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      ) : null}
      {adding ? <StashSheet stash={null} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

/** The two Stashes charts; "too large" when a total cannot be shown exactly. */
function stashCharts(live: Stash[]) {
  try {
    const split = stashSplit(live);
    const withTarget = live.filter((s) => s.target_minor !== null && s.target_minor > 0);
    const targets = withTarget.length
      ? {
          count: withTarget.length,
          reached: withTarget.filter((s) => s.saved_minor >= (s.target_minor ?? 0)).length,
          // Saved money counts toward a target only up to that target.
          saved: exactSum(withTarget.map((s) => Math.max(0, Math.min(s.saved_minor, s.target_minor ?? 0)))),
          target: exactSum(withTarget.map((s) => s.target_minor ?? 0)),
        }
      : null;
    return { split, targets };
  } catch {
    return 'too large' as const;
  }
}

export function StashDetailScreen({ id }: { id: string }) {
  const { api } = useApp();
  const lists = useLoad(() => Promise.all([api.stashes(), api.wallets()]), []);
  const moves = useLoad(() => api.stashMovements(id), [id]);
  const [sheet, setSheet] = useState<'edit' | MovementKind | StashMovement | null>(null);
  const [stashes, wallets] = lists.data ?? [[], []];
  const stash = stashes.find((s) => s.id === id);
  const walletName = new Map(wallets.map((w) => [w.id, w.name]));

  if (lists.data && !stash) {
    return (
      <section>
        <a href="#/stashes">← Stashes</a>
        <Empty>This stash was deleted or is not on the server.</Empty>
      </section>
    );
  }
  const p = stash ? progress(stash.saved_minor, stash.target_minor) : null;

  return (
    <section>
      <a href="#/stashes">← Stashes</a>
      <Loading error={lists.error ?? moves.error} loading={lists.loading && !lists.data} />
      {stash ? (
        <>
          <div className="screen-head">
            <h1>{stash.name}</h1>
            <button className="ghost" onClick={() => setSheet('edit')}>
              Edit
            </button>
          </div>
          <div className="totals">
            <div>
              <span className="muted">Saved</span>
              <Money minor={stash.saved_minor} className="big" />
            </div>
            {stash.target_minor ? (
              <div>
                <span className="muted">Target{stash.target_on ? ` by ${day(stash.target_on)}` : ''}</span>
                <span className="money big">{peso(stash.target_minor)}</span>
              </div>
            ) : null}
          </div>
          {p !== null ? (
            <>
              <Bar value={p} />
              <p className="muted">
                {Math.round(p * 100)}%
                {stash.target_minor && stash.saved_minor < stash.target_minor
                  ? ` · ${peso(stash.target_minor - stash.saved_minor)} to go`
                  : ' · target reached'}
              </p>
            </>
          ) : null}
          {stash.note ? <p>{stash.note}</p> : null}
          <div className="actions">
            <button className="primary" onClick={() => setSheet('allocate')} disabled={wallets.length === 0}>
              Set aside
            </button>
            <button className="ghost" onClick={() => setSheet('withdraw')} disabled={stash.saved_minor <= 0}>
              Take out
            </button>
          </div>
          {stash.by_wallet.length ? (
            <div className="group">
              <h2>Held in</h2>
              <ul className="rows">
                {stash.by_wallet.map((b) => (
                  <li key={b.wallet_id} className="row static">
                    <span>{walletName.get(b.wallet_id) ?? 'Wallet'}</span>
                    <Money minor={b.saved_minor} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="group">
            <h2>History</h2>
            {moves.data && moves.data.length === 0 ? <Empty>Nothing set aside yet.</Empty> : null}
            <ul className="rows">
              {(moves.data ?? []).map((m) => (
                <li key={m.id}>
                  <button className="row" onClick={() => setSheet(m)}>
                    <span className="row-main">
                      {m.kind === 'allocate' ? 'Set aside' : 'Taken out'}
                      <small className="muted">
                        {day(m.occurred_on)} · {walletName.get(m.wallet_id) ?? 'Wallet'}
                        {m.note ? ` · ${m.note}` : ''}
                      </small>
                    </span>
                    <Money minor={m.kind === 'allocate' ? m.amount_minor : -m.amount_minor} sign />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
      {stash && sheet === 'edit' ? (
        <StashSheet stash={stash} movements={moves.data ?? null} walletName={(wid) => walletName.get(wid)} onClose={() => setSheet(null)} />
      ) : null}
      {stash && sheet && sheet !== 'edit' ? (
        <MovementSheet
          stash={stash}
          wallets={wallets}
          movement={typeof sheet === 'string' ? null : sheet}
          kind={typeof sheet === 'string' ? sheet : sheet.kind}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </section>
  );
}

function StashSheet({
  stash: openedWith,
  movements,
  walletName,
  onClose,
}: {
  stash: Stash | null;
  /** Stage 5: the stash's movements as this page shows them (null while loading): deleted with it */
  movements?: StashMovement[] | null;
  walletName?: (id: string) => string | undefined;
  onClose: () => void;
}) {
  const { api, user } = useApp();
  const { busy, error, run, task } = useSaver();
  // Built against the row as it was when the sheet opened (garp-stage2-web S1).
  const [stash] = useState(openedWith);
  const [form, setForm] = useState<StashForm>(() => (stash ? stashToForm(stash) : emptyStashForm()));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<StashForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = stashValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = stash ? updateMutation('stashes', stash, r.values) : createMutation('stashes', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function toggleArchive() {
    if (!stash) return;
    const m = archiveMutation('stashes', stash, !stash.archived_at);
    if (m) await run([m], onClose);
  }

  /** Stage 5: deletes the stash with its movements, or nothing at all (lib/stashDelete.ts). */
  async function remove() {
    if (!stash || !movements || !window.confirm(stashDeleteQuestion(stash, movements, (id) => walletName?.(id)))) return;
    await task(
      async () => {
        const out = await deleteStash(api, stash, movements);
        return out.kind === 'deleted' ? null : out.message;
      },
      () => {
        window.location.hash = '#/stashes';
      },
    );
  }

  return (
    <Sheet busy={busy} title={stash ? 'Edit stash' : 'New stash'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" error={errors.name}>
          {(id) => <input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />}
        </Field>
        <Field label="Target (₱, optional)" error={errors.target}>
          {(id) => <input id={id} inputMode="decimal" placeholder="0.00" value={form.target} onChange={(e) => set({ target: e.target.value })} />}
        </Field>
        <Field label="Target date (optional)" error={errors.target_on}>
          {(id) => <input id={id} type="date" value={form.target_on} onChange={(e) => set({ target_on: e.target.value })} />}
        </Field>
        <Field label="Note (optional)">
          {(id) => <input id={id} value={form.note} onChange={(e) => set({ note: e.target.value })} maxLength={1000} />}
        </Field>
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {stash ? (
            <>
              <button type="button" className="ghost" onClick={toggleArchive} disabled={busy}>
                {stash.archived_at ? 'Bring back' : 'Archive'}
              </button>
              {movements ? (
                <button type="button" className="danger" onClick={remove} disabled={busy}>
                  Delete
                </button>
              ) : null}
            </>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}

function MovementSheet({
  stash,
  wallets,
  movement,
  kind,
  onClose,
}: {
  stash: Stash;
  wallets: Wallet[];
  movement: StashMovement | null;
  kind: MovementKind;
  onClose: () => void;
}) {
  const { user } = useApp();
  const { busy, error, run } = useSaver();
  const firstWallet = kind === 'withdraw' ? stash.by_wallet.find((b) => b.saved_minor > 0)?.wallet_id : wallets.find((w) => !w.archived_at)?.id;
  const [form, setForm] = useState<MovementForm>(() =>
    movement
      ? movementToForm(movement)
      : { stash_id: stash.id, wallet_id: firstWallet ?? '', kind, amount: '', occurred_on: todayLocal(), note: '' },
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<MovementForm>) => setForm((f) => ({ ...f, ...patch }));

  // Warnings, not blocks.
  const typed = movementValues(form);
  const wallet = wallets.find((w) => w.id === form.wallet_id);
  const inWallet = stash.by_wallet.find((b) => b.wallet_id === form.wallet_id)?.saved_minor ?? 0;
  let warning: string | null = null;
  if (!movement && typed.ok && wallet) {
    const amount = typed.values.amount_minor as number;
    if (form.kind === 'withdraw' && amount > inWallet) warning = `Only ${peso(inWallet)} of this stash is in ${wallet.name}.`;
    if (form.kind === 'allocate' && amount > wallet.available_minor) {
      warning = `${wallet.name} has only ${peso(wallet.available_minor)} available.`;
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = movementValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = movement ? updateMutation('stash_movements', movement, r.values) : createMutation('stash_movements', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function remove() {
    if (!movement || !window.confirm('Delete this entry?')) return;
    await run([deleteMutation('stash_movements', movement)], onClose);
  }

  return (
    <Sheet busy={busy} title={movement ? 'Edit entry' : form.kind === 'allocate' ? 'Set aside' : 'Take out'} onClose={onClose}>
      <form onSubmit={submit}>
        {movement ? (
          <Segmented
            label="Type"
            value={form.kind}
            options={[
              { value: 'allocate', label: 'Set aside' },
              { value: 'withdraw', label: 'Take out' },
            ]}
            onChange={(k) => set({ kind: k })}
          />
        ) : null}
        <Field label="Amount (₱)" error={errors.amount}>
          {(id) => (
            <input id={id} inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />
          )}
        </Field>
        <Field label="Wallet that holds the money" error={errors.wallet_id}>
          {(id) => (
            <select id={id} value={form.wallet_id} onChange={(e) => set({ wallet_id: e.target.value })}>
              <option value="">Pick a wallet</option>
              {wallets
                .filter((w) => !w.archived_at || w.id === form.wallet_id)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({peso(w.available_minor)} available)
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Field label="Date" error={errors.occurred_on}>
          {(id) => <input id={id} type="date" value={form.occurred_on} onChange={(e) => set({ occurred_on: e.target.value })} />}
        </Field>
        <Field label="Note (optional)">
          {(id) => <input id={id} value={form.note} onChange={(e) => set({ note: e.target.value })} maxLength={1000} />}
        </Field>
        {warning ? <Notice kind="warn">{warning}</Notice> : null}
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {movement ? (
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}
