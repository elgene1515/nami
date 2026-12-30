// Nami on the phone: sign-in, then the pages in the menu (Home, Wallets,
// Activity, Stashes, Loans, Categories, Settings, and Sync issues while any
// change needs review; stage 4 moved them from the bottom tabs into the
// hamburger menu), with detail screens on top. Data lives in SQLite on the
// phone and syncs with the API (src/sync).
import { initials, shownThemeChoice } from '@nami/shared/design';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppProvider, useApp } from './src/state/AppContext';
import { menuPages } from './src/state/menu';
import { NavProvider, useNav, type Route, type Tab } from './src/state/nav';
import { CategoriesScreen } from './src/screens/Categories';
import { HomeScreen } from './src/screens/Home';
import { LoanDetailScreen, LoanPersonScreen, LoansScreen } from './src/screens/Loans';
import { SettingsScreen } from './src/screens/Settings';
import { SignInScreen } from './src/screens/SignIn';
import { StashDetailScreen, StashesScreen } from './src/screens/Stashes';
import { SyncIssuesScreen } from './src/screens/SyncIssues';
import { AllTransactionsScreen, TransactionsScreen } from './src/screens/Transactions';
import { WalletsScreen } from './src/screens/Wallets';
import { Icon } from './src/ui/charts';
import { Choice, FoldContext, MenuContext } from './src/ui/kit';
import { Brand } from './src/ui/logo';
import { askSignOut } from './src/ui/signout';
import { THEME_CHOICES, ThemeProvider, useTheme } from './src/ui/theme';
import { showsSignedIn } from './src/ui/theme-choice';

export default function App() {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <Themed />
      </AppProvider>
    </SafeAreaProvider>
  );
}

function Themed() {
  const app = useApp();
  // Signed out, the screens follow the phone's setting; the chosen theme applies once signed in (stage 4 polish).
  const folds = useMemo(() => ({ folds: app.folds, setFold: app.setFold }), [app.folds, app.setFold]);
  return (
    <ThemeProvider choice={shownThemeChoice(app.theme, showsSignedIn(app.ready, app.phone !== null, Boolean(app.session?.token)))} setChoice={app.setTheme}>
      <FoldContext.Provider value={folds}>
        <Shell />
      </FoldContext.Provider>
    </ThemeProvider>
  );
}

function Shell() {
  const app = useApp();
  const { c, scheme } = useTheme();
  let body: ReactNode;
  if (!app.ready) {
    body = (
      <View style={[styles.center, { backgroundColor: c.bg }]}>
        <ActivityIndicator color={c.accent} />
      </View>
    );
  } else if (!app.phone) {
    body = <SignInScreen />;
  } else {
    body = (
      <NavProvider>
        <Main />
      </NavProvider>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      {body}
      {app.notice ? <Toast text={app.notice} /> : null}
    </View>
  );
}

function screenFor(tab: Tab, top: Route | undefined): ReactNode {
  if (top) {
    switch (top.name) {
      case 'stash':
        return <StashDetailScreen id={top.id} />;
      case 'loan':
        return <LoanDetailScreen id={top.id} />;
      case 'loanPerson':
        return <LoanPersonScreen direction={top.direction} counterparty={top.counterparty} />;
      case 'allTransactions':
        return <AllTransactionsScreen period={top.period} query={top.query} walletId={top.walletId} kind={top.kind} />;
    }
  }
  switch (tab) {
    case 'home':
      return <HomeScreen />;
    case 'wallets':
      return <WalletsScreen />;
    case 'activity':
      return <TransactionsScreen />;
    case 'stashes':
      return <StashesScreen />;
    case 'loans':
      return <LoansScreen />;
    case 'categories':
      return <CategoriesScreen />;
    case 'issues':
      return <SyncIssuesScreen />;
    case 'settings':
      return <SettingsScreen />;
  }
}

function Main() {
  const nav = useNav();
  const insets = useSafeAreaInsets();
  const [menu, setMenu] = useState(false);
  const openMenu = useCallback(() => setMenu(true), []);
  const top = nav.stack.at(-1);
  return (
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      {/* Only the top-level pages show the menu button; a detail screen shows Back instead. */}
      <MenuContext.Provider value={top ? null : openMenu}>
        <View style={{ flex: 1 }}>{screenFor(nav.tab, top)}</View>
      </MenuContext.Provider>
      <Menu visible={menu} onClose={() => setMenu(false)} />
    </View>
  );
}

/** The hamburger menu: who is signed in, every page, the theme, and Sign out. */
function Menu({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const app = useApp();
  const nav = useNav();
  const theme = useTheme();
  const { c } = theme;
  const insets = useSafeAreaInsets();
  const user = app.session?.user;
  const name = user ? user.display_name?.trim() || user.email : '';
  const conflicts = app.status?.conflicts ?? 0;
  const go = (t: Tab) => {
    nav.setTab(t);
    onClose();
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View
          style={[styles.drawer, { backgroundColor: c.panel, borderRightColor: c.line, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}
          accessibilityViewIsModal
        >
          <ScrollView>
            {/* The full wordmark N<logo>MI (2026-12-26), like the web header; read as "NAMI". */}
            <View style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 }}>
              <Brand color={c.accent} />
            </View>
            <View style={[styles.user, { borderBottomColor: c.line }]}>
              <View style={[styles.avatar, { backgroundColor: c.accentSoft }]}>
                <Text style={{ color: c.accent, fontWeight: '700', fontSize: 17 }}>{initials(name)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '700', fontSize: 16 }} numberOfLines={2}>
                  {name}
                </Text>
                {user && name !== user.email ? (
                  <Text style={{ color: c.muted, fontSize: 13 }} numberOfLines={1}>
                    {user.email}
                  </Text>
                ) : null}
              </View>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close the menu" hitSlop={8} style={styles.close}>
                <Icon name="close" />
              </Pressable>
            </View>
            <View style={{ padding: 8, gap: 2 }}>
              {/* Final look: Sync issues shows here only while a change needs review (it is always in Settings). */}
              {menuPages(conflicts).map((p) => {
                const on = nav.tab === p.tab && nav.stack.length === 0;
                return (
                  <Pressable
                    key={p.tab}
                    onPress={() => go(p.tab)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    style={({ pressed }) => [styles.item, { backgroundColor: on ? c.accentSoft : pressed ? c.panel2 : 'transparent' }]}
                  >
                    <Icon name={p.icon} color={on ? c.accent : c.text} />
                    <Text style={{ color: on ? c.accent : c.text, fontSize: 16, fontWeight: on ? '700' : '500', flex: 1 }}>{p.label}</Text>
                    {p.tab === 'issues' && conflicts > 0 ? (
                      <View style={[styles.count, { backgroundColor: c.reviewBg }]}>
                        <Text style={{ color: c.review, fontWeight: '700', fontSize: 12 }}>{String(conflicts)}</Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            <View style={[styles.section, { borderTopColor: c.line }]}>
              <Choice label="Theme" options={THEME_CHOICES} value={theme.choice} onChange={(t) => app.setTheme(t)} />
            </View>
            <View style={[styles.section, { borderTopColor: c.line }]}>
              <Pressable
                onPress={() =>
                  askSignOut(() => {
                    onClose();
                    void app.signOut();
                  })
                }
                accessibilityRole="button"
                style={({ pressed }) => [styles.item, { backgroundColor: pressed ? c.panel2 : 'transparent' }]}
              >
                <Icon name="logout" color={c.err} />
                <Text style={{ color: c.err, fontSize: 16, fontWeight: '600' }}>Sign out</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
        <Pressable style={{ flex: 1, backgroundColor: c.backdrop }} onPress={onClose} accessibilityLabel="Close the menu" />
      </View>
    </Modal>
  );
}

function Toast({ text }: { text: string }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={[styles.toast, { bottom: insets.bottom + 24, backgroundColor: c.text }]} accessibilityLiveRegion="polite">
      <Text style={{ color: c.bg, fontSize: 14 }}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  drawer: { width: '82%', maxWidth: 340, borderRightWidth: StyleSheet.hairlineWidth },
  user: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 48, paddingHorizontal: 12, borderRadius: 10 },
  count: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  section: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingTop: 12, marginTop: 4 },
  toast: { position: 'absolute', left: 16, right: 16, borderRadius: 12, padding: 12, alignItems: 'center' },
});
