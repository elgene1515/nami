// Navigation without a router package. Stage 4: the pages live in the menu
// (the hamburger at the top left of every page), and detail screens (a stash,
// a loan) stack on top. The Android back button closes the top screen first,
// then goes back to Home.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Period, TransactionTypeFilter } from '@nami/shared';
import { BackHandler } from 'react-native';

export type Tab = 'home' | 'wallets' | 'activity' | 'stashes' | 'loans' | 'categories' | 'issues' | 'settings';
/**
 * Detail screens on top of a page. allTransactions (2026-12-26): every match, opened from Activity's "View all" with its dates and search
 * (and its wallet and type since 2026-12-29).
 * loanPerson (2026-12-28): one person's loans on one side, opened from the Loans list.
 */
export type Route =
  | { name: 'stash'; id: string }
  | { name: 'loan'; id: string }
  | { name: 'loanPerson'; direction: 'lent' | 'borrowed'; counterparty: string }
  | { name: 'allTransactions'; period: Period; query: string; walletId: string; kind: TransactionTypeFilter };

interface Nav {
  tab: Tab;
  stack: Route[];
  setTab(t: Tab): void;
  push(r: Route): void;
  back(): boolean;
}

const NavContext = createContext<Nav | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [tab, setTabState] = useState<Tab>('home');
  const [stack, setStack] = useState<Route[]>([]);
  const setTab = useCallback((t: Tab) => {
    setTabState(t);
    setStack([]);
  }, []);
  const push = useCallback((r: Route) => setStack((s) => [...s, r]), []);
  const back = useCallback((): boolean => {
    if (stack.length > 0) {
      setStack((s) => s.slice(0, -1));
      return true;
    }
    if (tab !== 'home') {
      setTabState('home');
      return true;
    }
    return false;
  }, [stack.length, tab]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);
  const value = useMemo(() => ({ tab, stack, setTab, push, back }), [tab, stack, setTab, push, back]);
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav(): Nav {
  const n = useContext(NavContext);
  if (!n) throw new Error('useNav outside NavProvider');
  return n;
}
