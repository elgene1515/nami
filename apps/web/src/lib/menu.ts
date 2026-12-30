// The web app's menu links (final look, 2026-12-26). Sync issues is no
// longer a fixed menu entry: it shows only while at least one change needs
// review, and it always stays reachable from Settings ("Sync issues" with its
// count), the header badge and the "Open Sync issues" links. The route
// (#/sync) is unchanged.
import type { IconName } from '@nami/shared/design';
import type { Route } from './route';

export interface MenuLink {
  href: string;
  label: string;
  icon: IconName;
  match: Route['name'][];
}

/** The pages: the tabs on wide screens and the first part of the small-screen menu. */
export const TABS: readonly MenuLink[] = [
  { href: '#/home', label: 'Home', icon: 'home', match: ['home'] },
  { href: '#/wallets', label: 'Wallets', icon: 'wallet', match: ['wallets'] },
  { href: '#/transactions', label: 'Transactions', icon: 'list', match: ['transactions', 'transactionsAll'] },
  { href: '#/stashes', label: 'Stashes', icon: 'stash', match: ['stashes', 'stash'] },
  { href: '#/loans', label: 'Loans', icon: 'loan', match: ['loans', 'loan', 'loanPerson'] },
  { href: '#/categories', label: 'Categories', icon: 'tag', match: ['categories'] },
];

export const SYNC_ISSUES_LINK: MenuLink = { href: '#/sync', label: 'Sync issues', icon: 'sync', match: ['sync'] };
const SETTINGS_LINK: MenuLink = { href: '#/settings', label: 'Settings', icon: 'settings', match: ['settings'] };

/** The links after the pages in the small-screen menu: Sync issues only while `issues` > 0, then Settings. */
export function moreLinks(issues: number): MenuLink[] {
  return issues > 0 ? [SYNC_ISSUES_LINK, SETTINGS_LINK] : [SETTINGS_LINK];
}
