// Sync issues: saves from this browser that clashed with a change made on
// another device. Each one offers the two choices of 03-sync.md, section 9.
import { itemsText, nowIso } from '@nami/shared';
import { useState } from 'react';
import { useApp, useConflicts, useLoad, errorText } from '../context';
import { CHOICES, keepMine as sendKeepMine, type WebConflict } from '../lib/conflicts';
import { day, peso } from '../lib/format';
import { Empty, Notice } from '../ui';

const ENTITY_LABEL: Record<string, string> = {
  wallets: 'Wallet',
  categories: 'Category',
  transactions: 'Transaction',
  stashes: 'Stash',
  stash_movements: 'Stash entry',
  loans: 'Loan',
  loan_entries: 'Loan entry',
  spending_limits: 'Spending limit',
};

/** A field value in plain words (pesos for amounts, days for dates, names for links). */
export function showValue(field: string, value: unknown, names?: Map<string, string>): string {
  if (value === null || value === undefined || value === '') return '(empty)';
  if (typeof value === 'string' && field.endsWith('_id')) return names?.get(value) ?? '(another record)';
  if (typeof value === 'number' && field.endsWith('_minor')) return peso(value);
  if (field === 'deleted_at' || field === 'archived_at') return 'yes';
  if (typeof value === 'string' && /_on$/.test(field)) return day(value);
  if (field === 'items') return itemsText(value); // a transaction's item rows (2026-12-28)
  return String(value);
}

const fieldLabel = (f: string) => f.replace(/_minor$/, '').replace(/_id$/, '').replace(/_on$/, ' date').replace(/_/g, ' ');

function describe(c: WebConflict): string {
  const s = c.server;
  if (!s) return '';
  const name = (s.name ?? s.counterparty_name ?? s.title ?? s.note ?? '') as string;
  const amount = typeof s.amount_minor === 'number' ? peso(s.amount_minor) : '';
  return [name, amount].filter(Boolean).join(' · ');
}

export function SyncIssuesScreen() {
  const { api } = useApp();
  const list = useConflicts();
  // Names for the wallet, category, stash and loan links shown in the table.
  const lookup = useLoad(() => Promise.all([api.wallets(), api.categories(), api.stashes(), api.loans()]), []);
  const names = new Map<string, string>();
  for (const rows of lookup.data ?? []) for (const r of rows) names.set(r.id, 'name' in r ? r.name : r.counterparty_name);
  return (
    <section>
      <div className="screen-head">
        <h1>Sync issues</h1>
      </div>
      <p className="muted intro">
        A save from this browser met a change made on another device. Nothing was lost: the other change is what everyone sees now, and
        your version waits here until you choose.
      </p>
      {list.length === 0 ? <Empty>Nothing needs your review.</Empty> : null}
      <ul className="cards">
        {list.map((c) => (
          <ConflictCard key={`${c.entity}:${c.row_id}`} c={c} names={names} />
        ))}
      </ul>
    </section>
  );
}

function ConflictCard({ c, names }: { c: WebConflict; names: Map<string, string> }) {
  const { api, conflicts, refresh } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choice = CHOICES[c.reason];
  const fields = c.reason === 'delete_edited' ? c.fields : Object.keys(c.mine);

  async function keepMine() {
    setBusy(true);
    setError(null);
    try {
      const outcome = await sendKeepMine((m) => api.push(m), conflicts, c, nowIso());
      refresh();
      if (outcome.kind === 'conflict_again') setError('It changed again on another device. The newest values are shown; choose again.');
      if (outcome.kind === 'failed') setError(outcome.message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function keepTheirs() {
    conflicts.remove(c.key);
    refresh();
  }

  return (
    <li className="card conflict">
      <div className="card-title">
        {ENTITY_LABEL[c.entity] ?? c.entity}
        {describe(c) ? <small className="muted">{describe(c)}</small> : null}
      </div>
      <p className="strong">{choice.title}</p>
      {c.message ? <p className="muted">{c.message}</p> : null}
      {fields.length ? (
        <table className="compare">
          <thead>
            <tr>
              <th />
              <th>This browser</th>
              <th>Saved from another device</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => (
              <tr key={f} className={c.fields.includes(f) ? 'clash' : ''}>
                <th>{fieldLabel(f)}</th>
                <td>{c.reason === 'delete_edited' ? '(deleted)' : showValue(f, c.mine[f], names)}</td>
                <td>{c.reason === 'edit_deleted' ? '(deleted)' : showValue(f, c.server?.[f], names)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p className="muted small">Noted {new Date(c.at).toLocaleString('en-PH')}</p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="actions">
        <button className="primary" onClick={keepMine} disabled={busy}>
          {busy ? 'Sending…' : choice.mine}
        </button>
        <button className="ghost" onClick={keepTheirs} disabled={busy}>
          {choice.theirs}
        </button>
      </div>
    </li>
  );
}
