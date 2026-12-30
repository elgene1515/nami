// Stage 5: spending limits on the web. The bars show on Home (a click opens
// Transactions with Charts open) and first in Transactions' Charts (since
// 2026-12-28), where limits are added, edited and deleted. Spending = expense
// amounts plus every cost (fee); weeks run Monday to Sunday. The API counts
// the spending (GET /api/spending-limits) with the same rules as
// packages/shared/src/limits.ts, which the phone uses.
import { PERIOD_LABEL, WEEK_START_TEXT, limitDetail, limitProgress, limitTitle, todayLocal, type SpendingPeriod } from '@nami/shared';
import { useMemo, useState, type FormEvent } from 'react';
import type { Category, SpendingLimit } from '../api/types';
import { LIMIT_NOTE, LimitBar } from '../charts';
import { useApp, useLoad, useSaver } from '../context';
import { day } from '../lib/format';
import { emptyLimitForm, limitToForm, limitValues, type FieldErrors, type LimitForm } from '../lib/forms';
import { createMutation, deleteMutation, updateMutation } from '../lib/mutations';
import { Field, FormButtons, Loading, Notice, Problems, Segmented, Sheet } from '../ui';

const PERIODS: ReadonlyArray<{ value: SpendingPeriod; label: string }> = (['day', 'week', 'month', 'year', 'range'] as const).map((p) => ({
  value: p,
  label: p === 'range' ? 'Dates' : PERIOD_LABEL[p].replace('Per ', ''),
}));

/** Category names for the limit lines; an archived one says so. */
function namesOf(categories: readonly Category[]): Map<string, string> {
  return new Map(categories.map((c) => [c.id, `${c.name}${c.archived_at ? ' (archived)' : ''}`]));
}

/**
 * The limit bars in a card. `editable` (Transactions): "Add limit", and a
 * click opens the limit. Otherwise (Home) a click calls `onOpen`, and nothing
 * shows while there are no limits. `note` is said after the usual one
 * (Transactions: the limits do not follow its filters).
 */
export function LimitsSection({ editable, onOpen, className, note }: { editable?: boolean; onOpen?: () => void; className?: string; note?: string }) {
  const { api } = useApp();
  const today = todayLocal();
  const loaded = useLoad(() => Promise.all([api.spendingLimits(today), api.categories()]), [today]);
  const [editing, setEditing] = useState<SpendingLimit | 'new' | null>(null);
  const [limits, categories] = loaded.data ?? [[], []];
  const names = useMemo(() => namesOf(categories), [categories]);
  if (!editable && limits.length === 0) return null;
  const progress = limits.map((l) => limitProgress(l, { from: l.from, to: l.to }, l.spent_minor, today));
  return (
    <section className={`chart-card limits ${className ?? ''}`}>
      <div className="limits-head">
        <h2>Spending limits</h2>
        {editable ? (
          <button type="button" className="ghost small" onClick={() => setEditing('new')}>
            Add limit
          </button>
        ) : null}
      </div>
      <p className="muted small">{note ? `${LIMIT_NOTE} ${note}` : LIMIT_NOTE}</p>
      <Loading error={loaded.error} loading={loaded.loading && !loaded.data} />
      {loaded.data && progress.length === 0 ? (
        <p className="muted small">No limits yet. Add one to watch your spending per day, week, month, year or between two dates.</p>
      ) : null}
      {progress.map((p) => (
        <LimitBar
          key={p.limit.id}
          title={limitTitle(p.limit, (id) => names.get(id))}
          detail={limitDetail(p, (id) => names.get(id), day)}
          spent={p.spent_minor}
          amount={p.limit.amount_minor}
          percent={p.percent}
          level={p.level}
          onOpen={editable ? () => setEditing(p.limit) : onOpen}
        />
      ))}
      {editing ? <LimitSheet limit={editing === 'new' ? null : editing} categories={categories} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function LimitSheet({ limit, categories, onClose }: { limit: SpendingLimit | null; categories: Category[]; onClose: () => void }) {
  const { user } = useApp();
  const { busy, error, run } = useSaver();
  const [form, setForm] = useState<LimitForm>(() => (limit ? limitToForm(limit) : emptyLimitForm()));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);
  const set = (patch: Partial<LimitForm>) => setForm((f) => ({ ...f, ...patch }));
  // Expense categories only; an archived one only when this limit already uses it.
  const usable = categories.filter((c) => c.kind === 'expense' && (!c.archived_at || c.id === limit?.category_id));
  const kindOf = (id: string) => categories.find((c) => c.id === id)?.kind;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = limitValues(form, kindOf);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = limit ? updateMutation('spending_limits', limit, r.values) : createMutation('spending_limits', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function remove() {
    if (!limit || !window.confirm('Delete this limit? Your transactions stay as they are.')) return;
    await run([deleteMutation('spending_limits', limit)], onClose);
  }

  return (
    <Sheet busy={busy} title={limit ? 'Edit limit' : 'Add limit'} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="field">
          <span className="label">Period</span>
          <Segmented label="Period" value={form.period} options={PERIODS} onChange={(period) => set({ period })} />
          <div className="hint">{form.period === 'week' ? WEEK_START_TEXT : 'Spending = expenses plus every cost (fee).'}</div>
        </div>
        {form.period === 'range' ? (
          <div className="field-pair">
            <Field label="From" error={errors.starts_on}>
              {(id) => <input id={id} type="date" value={form.starts_on} onChange={(e) => set({ starts_on: e.target.value })} />}
            </Field>
            <Field label="To" error={errors.ends_on}>
              {(id) => <input id={id} type="date" value={form.ends_on} onChange={(e) => set({ ends_on: e.target.value })} />}
            </Field>
          </div>
        ) : null}
        <Field label="Limit (₱)" error={errors.amount}>
          {(id) => <input id={id} inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set({ amount: e.target.value })} autoFocus />}
        </Field>
        <Field label="Category" error={errors.category_id} hint="Expense categories. All spending counts every expense and cost.">
          {(id) => (
            <select id={id} value={form.category_id} onChange={(e) => set({ category_id: e.target.value })}>
              <option value="">All spending</option>
              {/* A category gone from the list still shows as the current choice, so the select tells the truth and All spending can be picked. */}
              {form.category_id && !usable.some((c) => c.id === form.category_id) ? <option value={form.category_id}>Deleted category</option> : null}
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.archived_at ? ' (archived)' : ''}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Name (optional)" error={errors.name}>
          {(id) => <input id={id} value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} />}
        </Field>
        {limit && limit.category_id && !categories.some((c) => c.id === limit.category_id) ? (
          <Notice kind="warn">This limit's category was deleted. Pick another category or All spending.</Notice>
        ) : null}
        <Problems error={error} list={problems} />
        <FormButtons busy={busy} onCancel={onClose}>
          {limit ? (
            <button type="button" className="danger" onClick={remove} disabled={busy}>
              Delete
            </button>
          ) : null}
        </FormButtons>
      </form>
    </Sheet>
  );
}
