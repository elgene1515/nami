// Sync issues: changes from this phone the server did not take. Nothing was
// lost: the other change is what every device shows now, and this phone's
// version waits here until the user picks one of the two choices (same as the web).
import { DATA_FIELDS, isEntity } from '@nami/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { useApp, useData, usePhone } from '../state/AppContext';
import { categoriesView, loansView, stashesView, walletsView } from '../repo/queries';
import { openConflicts, type ConflictRecord } from '../repo/status';
import { CHOICES, resolveConflict, type Choice } from '../sync/resolve';
import { ENTITY_LABEL, errorText, fieldLabel, peso, showValue, when } from '../ui/format';
import { Actions, Button, Card, Empty, Notice, Screen, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

export function SyncIssuesScreen() {
  const list = useData((db) => openConflicts(db));
  const names = useData((db) => {
    const m = new Map<string, string>();
    for (const r of [...walletsView(db, true), ...categoriesView(db, undefined, true), ...stashesView(db, true)]) m.set(r.id, String(r.name));
    for (const l of loansView(db, true)) m.set(l.id, String(l.counterparty_name));
    return m;
  });
  return (
    <Screen title="Sync issues">
      <T muted style={{ fontSize: 13 }}>
        A change from this phone met a change made on another device, or the server refused it. Nothing was lost: what you see in the lists is
        what every device sees, and your version waits here until you choose.
      </T>
      {list.length === 0 ? <Empty>Nothing needs your review.</Empty> : null}
      {list.map((c) => (
        <IssueCard key={c.id} c={c} names={names} />
      ))}
    </Screen>
  );
}

function IssueCard({ c, names }: { c: ConflictRecord; names: ReadonlyMap<string, string> }) {
  const app = useApp();
  const { db, now } = usePhone();
  const { c: colors } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const choice = CHOICES[c.reason];
  // The server's version; none when the server never had the record (a refused create).
  const theirs = c.theirs;
  // Every data field this phone's held change has (all of it is dropped by the second choice), the clashing
  // ones marked, as on the web. A delete that clashed shows the fields changed elsewhere. A refused change has
  // nothing that clashed (its stored fields are just the ones it sent).
  const dataFields: readonly string[] = isEntity(c.entity) ? DATA_FIELDS[c.entity] : [];
  const fields =
    c.reason === 'delete_edited' ? c.fields : Object.keys(c.mine).filter((f) => dataFields.includes(f) && f !== 'deleted_at');
  const clashing = c.reason === 'rejected' ? [] : c.fields;
  const title = String(theirs?.name ?? theirs?.counterparty_name ?? theirs?.title ?? c.mine.name ?? c.mine.counterparty_name ?? c.mine.title ?? c.mine.note ?? '');
  const amount = typeof (theirs?.amount_minor ?? c.mine.amount_minor) === 'number' ? peso(Number(theirs?.amount_minor ?? c.mine.amount_minor)) : '';

  function pick(which: Choice) {
    try {
      resolveConflict(db, c.id, which, now());
      setError(null);
      app.saved(which === 'mine' ? 'Queued: it syncs in a moment.' : 'Closed.');
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <Card style={{ padding: 14 }}>
      <T bold style={{ color: colors.review }}>{choice.title}</T>
      <T muted style={{ fontSize: 13, marginTop: 2 }}>
        {[ENTITY_LABEL[c.entity] ?? c.entity, title, amount, when(c.detected_at)].filter(Boolean).join(' · ')}
      </T>
      {c.message ? <Notice kind="warn">{c.message}</Notice> : null}
      {c.entries.length > 1 && c.reason === 'rejected' ? (
        <T muted style={{ fontSize: 13, marginTop: 6 }}>{`${c.entries.length} changes wait together with it (its entries).`}</T>
      ) : null}
      {c.reason !== 'has_children' ? (
        <View style={{ marginTop: 10, gap: 6 }}>
          {fields.length > 1 || (fields.length === 1 && !clashing.includes(fields[0]!)) ? (
            <T muted style={{ fontSize: 13 }}>{`"${choice.theirs}" drops every change of this phone listed here.`}</T>
          ) : null}
          {c.reason !== 'delete_edited' && c.mine.deleted_at ? (
            // Garp RN2: the held changes end with a delete, so "keep this phone's" deletes the record.
            <T bold style={{ fontSize: 13 }}>{`This phone also deleted it: "${choice.mine}" deletes it.`}</T>
          ) : null}
          {fields.map((f) => {
            const clash = clashing.includes(f);
            return (
              <View key={f} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 6 }}>
                <T muted bold={clash} style={{ fontSize: 12, textTransform: 'uppercase', color: clash ? colors.review : colors.muted }}>
                  {clash ? `${fieldLabel(f)} · changed on both` : fieldLabel(f)}
                </T>
                <T>{`This phone: ${c.reason === 'delete_edited' ? '(deleted)' : showValue(f, c.mine[f], names)}`}</T>
                <T>{`Saved from another device: ${c.reason === 'edit_deleted' ? '(deleted)' : theirs ? showValue(f, theirs[f], names) : '(not on the server)'}`}</T>
              </View>
            );
          })}
        </View>
      ) : null}
      {error ? <Notice kind="err">{error}</Notice> : null}
      <View style={{ marginTop: 10 }}>
        <Actions>
          <Button title={choice.mine} onPress={() => pick('mine')} />
          <Button title={choice.theirs} kind="secondary" onPress={() => pick('theirs')} />
        </Actions>
      </View>
    </Card>
  );
}
