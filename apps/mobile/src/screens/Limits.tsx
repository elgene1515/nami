// Stage 5: spending limits on the phone. The bars show on Home (a tap opens
// Activity with Charts open) and first in Activity's Charts (since
// 2026-12-28), where limits are added, edited and deleted.
// Spending = expense amounts plus every cost (fee); weeks run Monday to Sunday
// (packages/shared/src/limits.ts, the same numbers as the web).
import { PERIOD_LABEL, WEEK_START_TEXT, limitDetail, limitTitle, todayLocal, type SpendingPeriod } from '@nami/shared';
import { emptyLimitForm, limitToForm, limitValues, type LimitForm } from '@nami/shared/forms';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { createLocal, deleteLocal, updateLocal } from '../repo/outbox';
import { categoriesView, limitsView, type LimitView } from '../repo/queries';
import { useData, usePhone } from '../state/AppContext';
import { LIMIT_NOTE, LimitBar } from '../ui/charts';
import { day } from '../ui/format';
import { Actions, Button, Card, Choice, Field, Gap, Notice, Sheet, T } from '../ui/kit';
import { useTheme } from '../ui/theme';
import { RowPicker, useOpened, useSaver } from './common';

const PERIODS: ReadonlyArray<{ value: SpendingPeriod; label: string }> = (['day', 'week', 'month', 'year', 'range'] as const).map((p) => ({
  value: p,
  label: p === 'range' ? 'Dates' : PERIOD_LABEL[p].replace('Per ', ''),
}));

/** Category names for the limit lines; an archived one says so. */
function useCategoryNames(): Map<string, string> {
  return useData((db) => {
    const m = new Map<string, string>();
    for (const c of categoriesView(db, undefined, true)) m.set(c.id, `${String(c.name)}${c.archived_at ? ' (archived)' : ''}`);
    return m;
  });
}

/**
 * The limit bars in a card. `editable` (Activity): "Add limit", and a tap
 * opens the limit. Otherwise (Home) a tap calls `onOpen`, and nothing shows
 * while there are no limits. `note` is said after the usual one (Activity:
 * the limits do not follow its dates and search).
 */
export function LimitsCard({ editable, onOpen, note }: { editable?: boolean; onOpen?: () => void; note?: string }) {
  const { c } = useTheme();
  const today = todayLocal();
  const progress = useData((db) => {
    try {
      return limitsView(db, today);
    } catch {
      return 'too large' as const;
    }
  }, [today]);
  const names = useCategoryNames();
  const [editing, setEditing] = useState<LimitView | 'new' | null>(null);
  if (!editable && (progress === 'too large' || progress.length === 0)) return null;
  return (
    <Card style={{ padding: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '700' }} accessibilityRole="header">
          Spending limits
        </Text>
        {editable ? <Button title="Add limit" kind="ghost" small onPress={() => setEditing('new')} /> : null}
      </View>
      {/* Room under the header row and its "Add limit" button (2026-12-28). */}
      <Text style={{ color: c.muted, fontSize: 13, marginTop: 8 }}>{note ? `${LIMIT_NOTE} ${note}` : LIMIT_NOTE}</Text>
      {progress === 'too large' ? <Notice kind="err">A total is too large to show exactly.</Notice> : null}
      {progress !== 'too large' && progress.length === 0 ? (
        <T muted style={{ marginTop: 8 }}>
          No limits yet. Add one to watch your spending per day, week, month, year or between two dates.
        </T>
      ) : null}
      {progress !== 'too large'
        ? progress.map((p) => (
            <LimitBar
              key={p.limit.id}
              title={limitTitle(p.limit, (id) => names.get(id))}
              detail={limitDetail(p, (id) => names.get(id), day)}
              spent={p.spent_minor}
              amount={p.limit.amount_minor}
              percent={p.percent}
              level={p.level}
              onPress={editable ? () => setEditing(p.limit) : onOpen}
            />
          ))
        : null}
      {editing ? <LimitSheet limit={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

function LimitSheet({ limit: shown, onClose }: { limit: LimitView | null; onClose: () => void }) {
  const limit = useOpened(shown);
  const { db, userId, now } = usePhone();
  // Expense categories only; an archived one only when this limit already uses it.
  const categories = useData((d) => categoriesView(d, 'expense', true).filter((c) => !c.archived_at || c.id === limit?.category_id));
  const [form, setForm] = useState<LimitForm>(() => (limit ? limitToForm(limit as unknown as Parameters<typeof limitToForm>[0]) : emptyLimitForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const saver = useSaver();
  const set = (patch: Partial<LimitForm>) => setForm((f) => ({ ...f, ...patch }));
  const kindOf = (id: string) => (categories.find((c) => c.id === id) ? 'expense' : undefined);

  function save() {
    const r = limitValues(form, kindOf);
    if (!r.ok) return setErrors(r.errors);
    setErrors({});
    if (saver.run(() => (limit ? updateLocal(db, 'spending_limits', limit.id, r.values, now(), limit) : createLocal(db, 'spending_limits', userId, r.values, now())), 'Limit saved.')) onClose();
  }

  function remove() {
    if (!limit) return;
    Alert.alert('Delete this limit?', 'Your transactions stay as they are.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => saver.run(() => deleteLocal(db, 'spending_limits', limit.id, now()), 'Limit deleted.') && onClose() },
    ]);
  }

  return (
    <Sheet visible title={limit ? 'Edit limit' : 'Add limit'} onClose={onClose}>
      <Choice label="Period" options={PERIODS} value={form.period} onChange={(period) => set({ period })} />
      <T muted style={{ fontSize: 13, marginBottom: 8 }}>
        {form.period === 'week' ? WEEK_START_TEXT : 'Spending = expenses plus every cost (fee).'}
      </T>
      {form.period === 'range' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Field label="From" value={form.starts_on} onChangeText={(starts_on) => set({ starts_on: starts_on.trim() })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.starts_on} />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="To" value={form.ends_on} onChangeText={(ends_on) => set({ ends_on: ends_on.trim() })} placeholder="YYYY-MM-DD" autoCapitalize="none" error={errors.ends_on} />
          </View>
        </View>
      ) : null}
      <Field label="Limit" value={form.amount} onChangeText={(amount) => set({ amount })} keyboardType="decimal-pad" placeholder="0.00" error={errors.amount} />
      <RowPicker label="Category" rows={categories} none="All spending" value={form.category_id} onChange={(category_id) => set({ category_id })} error={errors.category_id} />
      <Field label="Name (optional)" value={form.name} onChangeText={(name) => set({ name })} maxLength={100} error={errors.name} />
      {form.category_id && !categories.some((c) => c.id === form.category_id) ? (
        <Notice kind="warn">This limit's category was deleted. Pick another category or All spending.</Notice>
      ) : null}
      {saver.error ? <Notice kind="err">{saver.error}</Notice> : null}
      <Gap />
      <Actions>
        <Button title="Save" onPress={save} />
        {limit ? <Button title="Delete" kind="danger" onPress={remove} /> : null}
      </Actions>
    </Sheet>
  );
}
