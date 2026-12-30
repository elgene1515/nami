// Categories, by kind. Same delete rule as the web: its transactions first move
// to another category of the same kind (or to "No category"), then it is deleted.
import { categoryValues, emptyCategoryForm, type CategoryForm, type CategoryKind } from '@nami/shared/forms';
import { useState } from 'react';
import { useApp, useData, usePhone } from '../state/AppContext';
import type { LocalRow } from '../db/types';
import { deleteCategoryWithMove } from '../repo/actions';
import { createLocal, updateLocal } from '../repo/outbox';
import { categoriesView, limitsOnCategory, transactionsInCategory } from '../repo/queries';
import { Actions, Button, Card, Choice, Empty, Field, Gap, H2, Notice, Row, Screen, Sheet, SyncBadge, T } from '../ui/kit';
import { RowPicker, useOpened, useSaver } from './common';

const KINDS: ReadonlyArray<{ value: CategoryKind; label: string }> = [
  { value: 'expense', label: 'Expense' },
  { value: 'income', label: 'Income' },
];

export function CategoriesScreen() {
  const all = useData((db) => categoriesView(db, undefined, true));
  const [editing, setEditing] = useState<LocalRow | CategoryKind | null>(null);
  return (
    <Screen title="Categories">
      {KINDS.map((k) => {
        const rows = all.filter((c) => c.kind === k.value);
        return (
          <Card key={k.value}>
            <Row title={k.label} right={<Button title="Add" small kind="secondary" onPress={() => setEditing(k.value)} />} />
            {rows.length === 0 ? <Empty>No categories here yet.</Empty> : null}
            {rows.map((c) => (
              <Row
                key={c.id}
                title={String(c.name)}
                subtitle={c.archived_at ? 'Archived' : undefined}
                onPress={() => setEditing(c)}
                badge={<SyncBadge status={c.sync_status} />}
              />
            ))}
          </Card>
        );
      })}
      {editing ? <CategorySheet category={typeof editing === 'string' ? null : editing} kind={typeof editing === 'string' ? editing : (editing.kind as CategoryKind)} onClose={() => setEditing(null)} /> : null}
    </Screen>
  );
}

function CategorySheet({ category: shown, kind, onClose }: { category: LocalRow | null; kind: CategoryKind; onClose: () => void }) {
  const category = useOpened(shown);
  const { db, userId, now } = usePhone();
  const app = useApp();
  const [form, setForm] = useState<CategoryForm>(() => (category ? { name: String(category.name), kind: category.kind as CategoryKind } : emptyCategoryForm(kind)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const used = useData((d) => (category ? transactionsInCategory(d, category.id) : 0));
  // Stage 5: spending limits on this category move with its transactions, or are deleted with "No category".
  const limits = useData((d) => (category ? limitsOnCategory(d, category.id) : 0));
  const targets = useData((d) => categoriesView(d, kind).filter((c) => c.id !== category?.id));
  const saver = useSaver();

  function save() {
    const r = categoryValues(form);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (category ? updateLocal(db, 'categories', category.id, r.values, now(), category) : createLocal(db, 'categories', userId, r.values, now())))) onClose();
  }
  function archive() {
    if (!category) return;
    if (saver.run(() => updateLocal(db, 'categories', category.id, { archived_at: category.archived_at ? null : now() }, now(), category), category.archived_at ? 'Category is back.' : 'Category archived.')) onClose();
  }
  function remove() {
    if (!category) return;
    let message = 'Category deleted.';
    const ok = saver.run(() => {
      const r = deleteCategoryWithMove(db, category.id, moveTo || null, now());
      if (r.uncategorized > 0) message = `Deleted. ${r.uncategorized} of the moved transactions were of the other kind, so they now have no category.`;
      else if (r.moved > 0) message = `Deleted. ${r.moved} transaction${r.moved === 1 ? '' : 's'} moved.`;
      if (r.limitsMoved > 0) message += ` ${r.limitsMoved} spending limit${r.limitsMoved === 1 ? '' : 's'} moved.`;
      if (r.limitsDeleted > 0) message += ` ${r.limitsDeleted} spending limit${r.limitsDeleted === 1 ? '' : 's'} deleted.`;
    });
    if (ok) {
      app.notify(message);
      onClose();
    }
  }

  return (
    <Sheet visible title={category ? 'Edit category' : 'Add category'} onClose={onClose}>
      <Field label="Name" value={form.name} onChangeText={(name) => setForm((f) => ({ ...f, name }))} error={errors.name} />
      <Choice label="Kind" options={KINDS} value={form.kind} onChange={(k) => setForm((f) => ({ ...f, kind: k }))} />
      {category && form.kind !== category.kind && used > 0 ? (
        <Notice kind="info">{`Changing this does not move past transactions: the ${used} that use it keep this category.`}</Notice>
      ) : null}
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {category ? <Button title={category.archived_at ? 'Bring back' : 'Archive'} kind="secondary" onPress={archive} /> : null}
        {category && !deleting ? <Button title="Delete..." kind="danger" onPress={() => setDeleting(true)} /> : null}
      </Actions>
      {category && deleting ? (
        <>
          <Gap />
          <H2>Delete this category</H2>
          {used > 0 || limits > 0 ? (
            <>
              {used > 0 ? (
                <T muted style={{ fontSize: 13, marginBottom: 8 }}>
                  {`${used} transaction${used === 1 ? ' uses' : 's use'} it. Move ${used === 1 ? 'it' : 'them'} to:`}
                </T>
              ) : null}
              {limits > 0 ? (
                <T muted style={{ fontSize: 13, marginBottom: 8 }}>
                  {`${limits} spending limit${limits === 1 ? ' counts' : 's count'} it: ${limits === 1 ? 'it moves' : 'they move'} to the category picked here, or ${limits === 1 ? 'is' : 'are'} deleted with "No category".`}
                </T>
              ) : null}
              <RowPicker label="Move to" rows={targets} none="No category" value={moveTo} onChange={setMoveTo} />
            </>
          ) : (
            <T muted style={{ fontSize: 13, marginBottom: 8 }}>
              No transactions use it.
            </T>
          )}
          <Actions>
            <Button title="Delete category" kind="danger" onPress={() => remove()} />
            <Button title="Cancel" kind="secondary" onPress={() => setDeleting(false)} />
          </Actions>
        </>
      ) : null}
    </Sheet>
  );
}
