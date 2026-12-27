import { useState, type FormEvent } from 'react';
import { categoryLimits, categoryUses, deleteCategory } from '../lib/categoryDelete';
import type { Category } from '../api/types';
import { useApp, useLoad, useSaver } from '../context';
import { categoryValues, emptyCategoryForm, type CategoryForm, type CategoryKind, type FieldErrors } from '../lib/forms';
import { archiveMutation, createMutation, updateMutation } from '../lib/mutations';
import { Empty, Field, FormButtons, Loading, Notice, Problems, Segmented, Sheet } from '../ui';

const KINDS = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
] as const;

export function CategoriesScreen() {
  const { api } = useApp();
  const { data, error, loading } = useLoad(() => api.categories(), []);
  const [editing, setEditing] = useState<Category | CategoryKind | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const all = data ?? [];

  return (
    <section>
      <div className="screen-head">
        <h1>Categories</h1>
      </div>
      <Loading error={error} loading={loading && !data} />
      {KINDS.map(({ value: kind, label }) => {
        const list = all.filter((c) => c.kind === kind && (showArchived || !c.archived_at));
        return (
          <div key={kind} className="group">
            <div className="group-head">
              <h2>{label}</h2>
              <button className="ghost" onClick={() => setEditing(kind)}>
                Add
              </button>
            </div>
            {data && list.length === 0 ? <Empty>No {label.toLowerCase()} categories.</Empty> : null}
            <ul className="rows">
              {list.map((c) => (
                <li key={c.id}>
                  <button className={`row ${c.archived_at ? 'archived' : ''}`} onClick={() => setEditing(c)}>
                    <span>{c.name}</span>
                    {c.archived_at ? <small className="muted">archived</small> : null}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {all.some((c) => c.archived_at) ? (
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      ) : null}
      {editing ? (
        <CategorySheet
          category={typeof editing === 'string' ? null : editing}
          kind={typeof editing === 'string' ? editing : editing.kind}
          categories={all}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function CategorySheet({
  category,
  kind,
  categories,
  onClose,
}: {
  category: Category | null;
  kind: CategoryKind;
  categories: Category[];
  onClose: () => void;
}) {
  const { api, user, notify } = useApp();
  const { busy, error, run, task } = useSaver();
  // Delete step: null = not asked; otherwise how many transactions use it.
  const [uses, setUses] = useState<number | null>(null);
  // Stage 5: spending limits on the category (moved with the transactions, or deleted with "No category").
  const [limits, setLimits] = useState(0);
  const [moveTo, setMoveTo] = useState('');
  const targets = categories.filter((c) => category && c.id !== category.id && c.kind === category.kind && !c.archived_at);
  const [form, setForm] = useState<CategoryForm>(() => (category ? { name: category.name, kind: category.kind } : emptyCategoryForm(kind)));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problems, setProblems] = useState<string[]>([]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = categoryValues(form);
    setErrors(r.ok ? {} : r.errors);
    setProblems([]);
    if (!r.ok) return;
    const built = category ? updateMutation('categories', category, r.values) : createMutation('categories', user.id, r.values);
    if (built === null) return onClose();
    if (!built.ok) return setProblems(built.errors);
    await run([built.mutation], onClose);
  }

  async function askDelete() {
    if (!category) return;
    await task(async () => {
      const [n, l] = await Promise.all([categoryUses(api, category.id), categoryLimits(api, category.id)]);
      setLimits(l);
      setUses(n);
      return null;
    });
  }

  async function confirmDelete() {
    if (!category) return;
    await task(
      async () => {
        const out = await deleteCategory(api, category, moveTo || null);
        if (out.kind === 'failed') return out.message;
        const parts: string[] = [];
        if (out.uncategorized > 0) parts.push(`${out.uncategorized} of the moved transactions were of the other kind, so they now have no category.`);
        if (out.limitsMoved > 0) parts.push(`${out.limitsMoved} spending ${out.limitsMoved === 1 ? 'limit' : 'limits'} moved.`);
        if (out.limitsDeleted > 0) parts.push(`${out.limitsDeleted} spending ${out.limitsDeleted === 1 ? 'limit' : 'limits'} deleted.`);
        if (parts.length) notify(`Deleted. ${parts.join(' ')}`);
        return null;
      },
      onClose,
    );
  }

  async function toggleArchive() {
    if (!category) return;
    const m = archiveMutation('categories', category, !category.archived_at);
    if (m) await run([m], onClose);
  }

  return (
    <Sheet busy={busy} title={category ? 'Edit category' : 'New category'} onClose={onClose}>
      <form onSubmit={submit}>
        <Field label="Name" error={errors.name}>
          {(id) => <input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />}
        </Field>
        <div className="field">
          <span className="label">Used for</span>
          <Segmented label="Used for" value={form.kind} options={KINDS} onChange={(k) => setForm({ ...form, kind: k })} />
          {category ? <div className="hint">Changing this does not move past transactions.</div> : null}
        </div>
        <Problems error={error} list={problems} />
        {category && uses !== null ? (
          <div className="danger-zone">
            <p className="strong">Delete "{category.name}"?</p>
            {limits > 0 ? (
              <p className="muted">
                {`${limits} spending ${limits === 1 ? 'limit counts' : 'limits count'} it: ${limits === 1 ? 'it moves' : 'they move'} to the category picked below, or ${limits === 1 ? 'is' : 'are'} deleted with "No category".`}
              </p>
            ) : null}
            {uses === 0 && limits === 0 ? (
              <p className="muted">No transactions use it.</p>
            ) : (
              <Field
                label={
                  uses === 0
                    ? 'No transactions use it. Move the limits to'
                    : `${uses >= 1000 ? '1,000 or more' : uses} ${uses === 1 ? 'transaction uses' : 'transactions use'} it. Move them to`
                }
                hint="Their amounts and dates stay the same; only the category changes."
              >
                {(id) => (
                  <select id={id} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                    <option value="">No category</option>
                    {targets.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <Notice kind="info">Archive keeps the category for old transactions and only hides it from new ones.</Notice>
            <div className="actions">
              <button type="button" className="danger" onClick={confirmDelete} disabled={busy}>
                {uses || limits ? 'Move and delete' : 'Delete category'}
              </button>
              <button type="button" className="ghost" onClick={() => setUses(null)} disabled={busy}>
                Back
              </button>
            </div>
          </div>
        ) : (
          <FormButtons busy={busy} onCancel={onClose}>
            {category ? (
              <>
                <button type="button" className="ghost" onClick={toggleArchive} disabled={busy}>
                  {category.archived_at ? 'Bring back' : 'Archive'}
                </button>
                <button type="button" className="danger" onClick={askDelete} disabled={busy}>
                  Delete
                </button>
              </>
            ) : null}
          </FormButtons>
        )}
      </form>
    </Sheet>
  );
}
