// Activity's dates and search while the app runs (garp-history-by-day S2):
// "View all transactions" draws All transactions in Activity's place, so Back
// (or Android's back button) draws Activity again; it starts from what it had
// instead of this month and no search. Per signed-in user, in memory only (a
// new start of the app begins again with this month).
import type { Period } from '@nami/shared';

export interface ActivityChoice {
  period: Period;
  query: string;
}

const last = new Map<string, ActivityChoice>();

export function rememberActivity(userId: string, choice: ActivityChoice): void {
  last.set(userId, choice);
}

export function rememberedActivity(userId: string): ActivityChoice | null {
  return last.get(userId) ?? null;
}
