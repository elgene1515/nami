// Default categories. The server inserts them when a user is created; the phone
// inserts the same rows (same fixed IDs) at first sign-in, so they never duplicate.
import type { CategoryRow } from './entities';
import { defaultCategoryId } from './ids';

export const DEFAULT_CATEGORIES: ReadonlyArray<{
  slug: string;
  name: string;
  kind: 'expense' | 'income';
}> = [
  { slug: 'food', name: 'Food', kind: 'expense' },
  { slug: 'groceries', name: 'Groceries', kind: 'expense' },
  { slug: 'transport', name: 'Transport', kind: 'expense' },
  { slug: 'bills', name: 'Bills and utilities', kind: 'expense' },
  { slug: 'shopping', name: 'Shopping', kind: 'expense' },
  { slug: 'health', name: 'Health', kind: 'expense' },
  { slug: 'education', name: 'Education', kind: 'expense' },
  { slug: 'fun', name: 'Fun and leisure', kind: 'expense' },
  { slug: 'other-expense', name: 'Other expense', kind: 'expense' },
  { slug: 'salary', name: 'Salary', kind: 'income' },
  { slug: 'business', name: 'Business', kind: 'income' },
  { slug: 'gifts', name: 'Gifts', kind: 'income' },
  { slug: 'other-income', name: 'Other income', kind: 'income' },
];

/** The default category rows for one user. `at` is the creation time to stamp. */
export function defaultCategoryRows(userId: string, at: string): CategoryRow[] {
  return DEFAULT_CATEGORIES.map((c, i) => ({
    id: defaultCategoryId(userId, c.slug),
    user_id: userId,
    name: c.name,
    kind: c.kind,
    icon: null,
    color: null,
    sort_order: i,
    archived_at: null,
    created_at: at,
    updated_at: at,
    deleted_at: null,
  }));
}
