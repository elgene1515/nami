// The pages in the phone's menu (final look, 2026-12-26). Sync issues is no
// longer a fixed menu entry: it shows only while at least one change needs
// review, and it always stays reachable from Settings ("Sync issues" with its
// count) and the Home banner. The tab name ('issues') is unchanged.
import type { IconName } from '@nami/shared/design';

/**
 * The menu's pages, by tab name. The same names as Tab in nav.tsx (kept here so the
 * tests can load this file without the screens); App.tsx passes them to setTab,
 * so the type check fails if one is not a Tab.
 */
export type MenuTab = 'home' | 'wallets' | 'activity' | 'stashes' | 'loans' | 'categories' | 'issues' | 'settings';

export interface MenuPage {
  tab: MenuTab;
  label: string;
  icon: IconName;
}

const PAGES: readonly MenuPage[] = [
  { tab: 'home', label: 'Home', icon: 'home' },
  { tab: 'wallets', label: 'Wallets', icon: 'wallet' },
  { tab: 'activity', label: 'Activity', icon: 'list' },
  { tab: 'stashes', label: 'Stashes', icon: 'stash' },
  { tab: 'loans', label: 'Loans', icon: 'loan' },
  { tab: 'categories', label: 'Categories', icon: 'tag' },
  { tab: 'issues', label: 'Sync issues', icon: 'sync' },
  { tab: 'settings', label: 'Settings', icon: 'settings' },
];

/** The menu's pages: Sync issues only while `issues` (open sync issues on this phone) is above 0. */
export function menuPages(issues: number): MenuPage[] {
  return PAGES.filter((p) => p.tab !== 'issues' || issues > 0);
}
