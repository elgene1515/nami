// Pieces several screens share: the sync banner, the save helper, pickers.
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useApp } from '../state/AppContext';
import { useNav } from '../state/nav';
import type { LocalRow } from '../db/types';
import { CLOCK_WARNING_MS } from '../sync/engine';
import { errorText, when } from '../ui/format';
import { Choice, Notice } from '../ui/kit';
import { useTheme } from '../ui/theme';

/**
 * The record as it was when an edit sheet opened. The sheet builds its form
 * and its save from it (updateLocal's `base`), never from the row a later
 * sync left in the database (03-sync.md, section 3, "Update").
 */
export function useOpened<T>(row: T): T {
  return useState(row)[0];
}

/** Sync problems, open sync issues and a wrong phone clock, at the top of the home screen. */
export function SyncBanner() {
  const { status } = useApp();
  const nav = useNav();
  const { c } = useTheme();
  if (!status) return null;
  return (
    <View style={{ gap: 8 }}>
      {status.problem ? <Notice kind={status.problem.kind === 'offline' ? 'info' : 'warn'}>{status.problem.message}</Notice> : null}
      {status.conflicts > 0 ? (
        <Pressable onPress={() => nav.setTab('issues')} accessibilityRole="button">
          <Notice kind="review">
            <Text style={{ color: c.review, fontWeight: '600' }}>
              {status.conflicts === 1 ? '1 change needs your review' : `${status.conflicts} changes need your review`} (tap to see)
            </Text>
          </Notice>
        </Pressable>
      ) : null}
      {status.clockOffsetMs !== null && Math.abs(status.clockOffsetMs) > CLOCK_WARNING_MS ? (
        <Notice kind="warn">This phone's clock is more than an hour off. New entries take today's date from it: check the date and time settings.</Notice>
      ) : null}
    </View>
  );
}

export function syncLine(status: ReturnType<typeof useApp>['status']): string {
  if (!status) return '';
  if (status.running) return 'Syncing...';
  const parts = [status.pending > 0 ? `${status.pending} change${status.pending === 1 ? '' : 's'} waiting to sync` : 'All changes synced'];
  if (status.lastOkAt) parts.push(`last sync ${when(status.lastOkAt)}`);
  return parts.join(' · ');
}

/** Runs a local save; shows the refusal (or any error) instead of throwing. */
export function useSaver() {
  const app = useApp();
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    (save: () => unknown, message?: string): boolean => {
      try {
        save();
        setError(null);
        app.saved(message);
        return true;
      } catch (e) {
        setError(errorText(e));
        return false;
      }
    },
    [app],
  );
  return { error, setError, run };
}

/** Pick a row (wallet, category, ...) by name, or "none" when allowed. */
export function RowPicker({
  label,
  rows,
  value,
  onChange,
  none,
  error,
  name = (r) => String(r.name ?? ''),
}: {
  label: string;
  rows: LocalRow[];
  value: string;
  onChange: (id: string) => void;
  none?: string;
  error?: string;
  name?: (r: LocalRow) => string;
}) {
  const options = [...(none ? [{ value: '', label: none }] : []), ...rows.map((r) => ({ value: r.id, label: name(r) }))];
  if (options.length === 0) return <Notice kind="info">{`${label}: nothing to pick yet.`}</Notice>;
  return <Choice label={label} options={options} value={value} onChange={onChange} error={error} />;
}

export const WALLET_COLORS = [
  { value: '', label: 'No color' },
  { value: '#0f766e', label: 'Teal' },
  { value: '#2563eb', label: 'Blue' },
  { value: '#7c3aed', label: 'Violet' },
  { value: '#db2777', label: 'Pink' },
  { value: '#ea580c', label: 'Orange' },
  { value: '#65a30d', label: 'Green' },
] as const;
