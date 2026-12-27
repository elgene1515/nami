// Final look on the web (2026-12-26): no server address on the sign-in page
// (a friendly line only when the server cannot be reached), the code-file
// details folded under "Where's my code?", Sync issues in the menu only while
// a change needs review (always in Settings, with its count), and plain words
// instead of developer words. The pages are not rendered in these tests (no
// browser), so the folded parts are checked in the page source and the menu
// and texts through the functions the pages use.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NamiApi } from '../src/api/client';
import { memoryStore, SessionStore } from '../src/api/session';
import { moreLinks, SYNC_ISSUES_LINK, TABS } from '../src/lib/menu';

const src = (rel: string) => readFileSync(join(__dirname, '..', 'src', rel), 'utf8');
/** The source without comments, so only what the page shows or runs is checked. */
const code = (rel: string) =>
  src(rel)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');

describe('the sign-in page', () => {
  const auth = code('screens/Auth.tsx');

  it('no longer shows the server address or "(running)"', () => {
    expect(auth).not.toMatch(/API: \{API_URL\}/);
    expect(auth).not.toContain('API_URL');
    expect(auth).not.toContain('(running)');
    expect(auth).not.toContain('npm run api');
  });

  it('says only "Can\'t reach NAMI right now" when the server does not answer, with Try again', () => {
    expect(auth).toContain("Can't reach NAMI right now. Please try again.");
    expect(auth).toMatch(/health === 'down'/);
    expect(auth).toMatch(/Try again/);
    expect(auth).toMatch(/setTries\(/);
  });

  it('"Try again" says "Checking…" and waits while it checks (garp-final-look M1)', () => {
    expect(auth).toContain("{rechecking ? 'Checking…' : 'Try again'}");
    // aria-disabled, not disabled: a keyboard user keeps focus on the button while it checks.
    expect(auth).toContain('onClick={tryAgain} aria-disabled={rechecking}');
    expect(auth).not.toContain('disabled={rechecking}\n');
    expect(auth).toMatch(/function tryAgain\(\) \{\s*if \(rechecking\) return;[^\n]*\n\s*setRechecking\(true\);\s*setTries\(\(t\) => t \+ 1\);/);
    // Whatever the answer, the link comes back.
    expect(auth).toContain('.finally(() => alive && setRechecking(false));');
  });

  it('folds the code-file details under "Where\'s my code?" (a details toggle with the shared texts)', () => {
    expect(auth).toContain('codeHelp(email, delivery)');
    expect(auth).toMatch(/<details className="code-help">\s*<summary>\{CODE_HELP_TITLE\}<\/summary>/);
    expect(auth).toMatch(/help\.where \?/);
    // The old long texts are gone.
    expect(auth).not.toContain('no email server set up');
    expect(auth).not.toContain('this PC');
  });
});

describe('the menu', () => {
  it('shows Sync issues only while at least one change needs review, before Settings', () => {
    expect(moreLinks(0).map((l) => l.href)).toEqual(['#/settings']);
    expect(moreLinks(1).map((l) => l.href)).toEqual(['#/sync', '#/settings']);
    expect(moreLinks(3)[0]).toBe(SYNC_ISSUES_LINK);
    // The pages themselves never include it (the tabs on wide screens).
    expect(TABS.some((t) => t.href === '#/sync')).toBe(false);
  });

  it('keeps every way into Sync issues: Settings with its count, the header badge, the flash link', () => {
    const settings = code('screens/Settings.tsx');
    expect(settings).toMatch(/<a className="settings-row" href="#\/sync">/);
    expect(settings).toMatch(/badge count/);
    expect(settings).not.toContain('API_URL');
    const app = code('App.tsx');
    expect(app).toMatch(/className="sync-badge" href="#\/sync"/);
    expect(app).toMatch(/<a href="#\/sync">Open Sync issues<\/a>/);
    expect(app).toContain('moreLinks(n)');
    expect(app).toMatch(/route\.name === 'sync' \? <SyncIssuesScreen \/>/);
  });
});

describe('plain words', () => {
  it('a server that cannot be reached or is slow is "NAMI", with no address', async () => {
    const session = new SessionStore(memoryStore());
    const offline = new NamiApi({
      baseUrl: 'http://127.0.0.1:8787',
      session,
      fetch: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const err = (await offline.health().then(
      () => null,
      (e: unknown) => e,
    )) as Error;
    expect(err.message).toBe("Can't reach NAMI right now. Check your connection and try again.");
  });

  it('no developer words are left in what the pages show', () => {
    const files = ['App.tsx', 'screens/Auth.tsx', 'screens/Settings.tsx', 'screens/SyncIssues.tsx', 'api/client.ts', 'ui.tsx'];
    for (const f of files) {
      const text = code(f);
      for (const phrase of ['The API', 'the API at', 'API address', 'API: ', "PC's", 'this PC', 'The PC', 'npm run', 'Is it running', 'older than the API']) {
        expect(text, `${f}: ${phrase}`).not.toContain(phrase);
      }
    }
  });
});
