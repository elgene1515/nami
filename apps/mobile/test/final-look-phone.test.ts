// Final look on the phone (2026-12-26): the server address under "Server
// settings" (open only with no saved address or when NAMI cannot be reached),
// the code-file details folded under "Where's my code?", Sync issues in the
// menu only while a change needs review (always in Settings, with its count),
// and plain words. The screens are not rendered here (no phone), so the
// folded parts are checked in the screen source and the decisions through the
// functions the screens use.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { menuPages } from '../src/state/menu';
import { serverSettingsOpen } from '../src/state/serverSettings';
import { PhoneApi } from '../src/sync/api';

const ROOT = join(__dirname, '..');
/** The source without comments, so only what the screen shows or runs is checked. */
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('"Server settings" on the sign-in screen', () => {
  it('only a successful sign-in (begin) or Settings\' Save address (changeApiUrl) saves the address (garp-final-look M3)', () => {
    const ctx = code('src/state/AppContext.tsx');
    const calls = (text: string) => (text.match(/saveApiUrl\(/g) ?? []).length;
    const body = (from: string, to: string) => {
      const a = ctx.indexOf(from);
      const b = ctx.indexOf(to, a);
      expect(a, from).toBeGreaterThanOrEqual(0);
      expect(b, to).toBeGreaterThan(a);
      return ctx.slice(a, b);
    };
    const begin = body('async begin(url, signed) {', 'async account(call) {');
    const change = body('async changeApiUrl(input) {', 'saved(message) {');
    expect(calls(ctx)).toBe(2);
    expect(calls(begin)).toBe(1);
    expect(calls(change)).toBe(1);
    // begin runs only after a sign-in worked (password, PIN, code or reset); changeApiUrl first checks that NAMI answers there.
    expect(begin.indexOf('saveApiUrl(url)')).toBeLessThan(begin.indexOf('startPhone(url, s)'));
    expect(change.indexOf('await checkApi(input)')).toBeLessThan(change.indexOf('saveApiUrl(url)'));
    // Checking an address saves nothing.
    expect(calls(body('async function checkApi(input: string)', 'export function AppProvider'))).toBe(0);
    expect(calls(body('async authApi(input) {', 'async begin(url, signed) {'))).toBe(0);
    // The screens never save it themselves.
    for (const f of ['src/screens/SignIn.tsx', 'src/screens/Settings.tsx', 'App.tsx']) expect(code(f), f).not.toContain('saveApiUrl');
  });

  it('is open when no address is saved yet', () => {
    expect(serverSettingsOpen({ saved: null, unreachable: false, choice: null })).toBe(true);
  });

  it('is folded once an address is saved (after the first sign-in) and NAMI answers there', () => {
    expect(serverSettingsOpen({ saved: 'http://127.0.0.1:8787', unreachable: false, choice: null })).toBe(false);
  });

  it('opens when NAMI cannot be reached at the saved address', () => {
    expect(serverSettingsOpen({ saved: 'http://127.0.0.1:8787', unreachable: true, choice: null })).toBe(true);
  });

  it("follows the user's own tap", () => {
    expect(serverSettingsOpen({ saved: 'http://127.0.0.1:8787', unreachable: false, choice: true })).toBe(true);
    expect(serverSettingsOpen({ saved: null, unreachable: false, choice: false })).toBe(false);
  });

  it('the screen uses it: a fold titled "Server settings", the field "Server address", reopened when the address does not answer', () => {
    const signIn = code('src/screens/SignIn.tsx');
    expect(signIn).toMatch(/<FoldTitle title="Server settings" open=\{serverOpen\} onToggle=\{setChoice\} \/>/);
    expect(signIn).toMatch(/\{serverOpen \? \(/);
    expect(signIn).toContain('label="Server address"');
    expect(signIn).toContain('serverSettingsOpen({ saved: app.apiUrl, unreachable, choice })');
    // A failed check of the address (on opening the screen, or before a sign-in call) opens it again.
    expect(signIn.match(/cannotReach\(\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(signIn).not.toContain('API address');
    // An older "Connected to NAMI." never hides the warning: cleared on a failure and when the address changes;
    // and a slow failed opening check does not override a later answer.
    const cannot = signIn.slice(signIn.indexOf('function cannotReach()'), signIn.indexOf('function cannotReach()') + 200);
    expect(cannot).toContain('setCheck(null);');
    expect(signIn).toMatch(/onChangeText=\{\(v\) => \{\s*setUrl\(v\);\s*setCheck\(null\);/);
    expect(signIn).toContain('app.checkApi(saved).catch(() => alive && !answered.current && cannotReach());');
  });
});

describe('"Where\'s my code?"', () => {
  it('folds the code-file details on the code screens (shared texts)', () => {
    const signIn = code('src/screens/SignIn.tsx');
    expect(signIn).toContain('codeHelp(email, delivery)');
    expect(signIn).toMatch(/<FoldTitle title=\{CODE_HELP_TITLE\} open=\{open\} onToggle=\{setOpen\} \/>/);
    expect(signIn).toMatch(/\{open \? \(/);
    expect(signIn).not.toContain('The PC has no email server');
  });
});

describe('Sync issues', () => {
  it('is in the menu only while at least one change needs review, before Settings', () => {
    expect(menuPages(0).map((p) => p.tab)).not.toContain('issues');
    const tabs = menuPages(1).map((p) => p.tab);
    expect(tabs).toContain('issues');
    expect(tabs.indexOf('issues')).toBe(tabs.indexOf('settings') - 1);
    expect(menuPages(0).map((p) => p.tab)).toEqual(['home', 'wallets', 'activity', 'stashes', 'loans', 'categories', 'settings']);
  });

  it('stays reachable: a Settings row with the count, and the Home banner', () => {
    const settings = code('src/screens/Settings.tsx');
    expect(settings).toMatch(/<Row\s+title="Sync issues"/);
    expect(settings).toContain("onPress={() => nav.setTab('issues')}");
    expect(settings).toMatch(/<Badge kind=\{issues \? 'review' : 'muted'\}>\{String\(issues\)\}<\/Badge>/);
    expect(code('src/screens/common.tsx')).toContain("nav.setTab('issues')");
    expect(code('App.tsx')).toContain('menuPages(conflicts)');
    expect(code('App.tsx')).toMatch(/case 'issues':\s*return <SyncIssuesScreen \/>/);
  });
});

describe('plain words', () => {
  it('a server that cannot be reached is "NAMI", with no address', async () => {
    const api = new PhoneApi({
      baseUrl: 'http://192.168.1.20:8787',
      fetch: async () => {
        throw new TypeError('Network request failed');
      },
    });
    const err = (await api.health().then(
      () => null,
      (e: unknown) => e,
    )) as Error;
    expect(err.message).toBe("Can't reach NAMI right now. Check your connection and the server address.");
  });

  it('no developer words are left in what the screens show', () => {
    const files = ['App.tsx', 'src/screens/SignIn.tsx', 'src/screens/Settings.tsx', 'src/screens/SyncIssues.tsx', 'src/sync/api.ts', 'src/state/AppContext.tsx'];
    for (const f of files) {
      const text = code(f);
      for (const phrase of ['The API', 'the API at', 'API address', "PC's", 'the PC', 'The PC', 'README', 'ipconfig', "API's port"]) {
        expect(text, `${f}: ${phrase}`).not.toContain(phrase);
      }
    }
  });
});
