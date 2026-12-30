// Stage 4 polish on the phone: folded sections remembered on the phone, the
// icons and APK settings in app.json, and the plain-http plugin for the
// release APK. No device, no build, no network: files and plain objects only.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { FOLDS_KEY } from '@nami/shared';
import { LIGHT } from '@nami/shared/design';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ICON_BACKGROUND } from '../scripts/logo-image.mjs';

const stored = new Map<string, string>();
let failWrites = false;
/** When set, the next write waits for it (two saves that overlap). */
let gate: Promise<void> | null = null;
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => stored.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    const wait = gate;
    gate = null;
    if (wait) await wait;
    if (failWrites) throw new Error('keystore unavailable');
    stored.set(k, v);
  },
  deleteItemAsync: async (k: string) => void stored.delete(k),
}));

const { loadStored, saveFolds } = await import('../src/state/settings');
const { showsSignedIn } = await import('../src/ui/theme-choice');

const ROOT = join(__dirname, '..');
const require = createRequire(import.meta.url);

describe('folded sections on the phone', () => {
  beforeEach(() => {
    stored.clear();
    failWrites = false;
    gate = null;
  });

  it('are stored with the other settings and read back at start', async () => {
    expect((await loadStored()).folds).toEqual({});
    await saveFolds({ 'wallets.list': true, 'wallets.charts': true });
    expect(stored.get(FOLDS_KEY)).toBe('{"wallets.list":true,"wallets.charts":true}');
    expect((await loadStored()).folds).toEqual({ 'wallets.list': true, 'wallets.charts': true });
  });

  it('two quick taps keep the last choice, even when the first save is slow', async () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    const first = saveFolds({ 'wallets.list': true });
    const second = saveFolds({});
    await new Promise((r) => setTimeout(r, 0));
    release();
    await Promise.all([first, second]);
    expect(stored.get(FOLDS_KEY)).toBe('{}');
  });

  it('a broken stored value reads as nothing folded; a failed save never throws', async () => {
    stored.set(FOLDS_KEY, '{broken');
    expect((await loadStored()).folds).toEqual({});
    failWrites = true;
    await expect(saveFolds({ 'wallets.list': true })).resolves.toBeUndefined();
  });
});

describe('the theme rule on the phone', () => {
  it('sign-in screens follow the phone; the pages, and the loading of a stored sign-in, use the chosen theme', () => {
    expect(showsSignedIn(false, false, true)).toBe(true);
    expect(showsSignedIn(false, false, false)).toBe(false);
    expect(showsSignedIn(true, false, true)).toBe(false);
    expect(showsSignedIn(true, true, true)).toBe(true);
  });
});

/** Width and height from a PNG file's header. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(join(ROOT, file));
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe('app.json: icons and the APK', () => {
  const app = JSON.parse(readFileSync(join(ROOT, 'app.json'), 'utf8')).expo;

  it('keeps the local app id and has a version for each APK', () => {
    expect(app.android.package).toBe('local.nami.app');
    expect(app.ios.bundleIdentifier).toBe('local.nami.app');
    expect(Number.isInteger(app.android.versionCode) && app.android.versionCode >= 1).toBe(true);
    expect(app.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('the finishing round is its own build: version 0.6.0, versionCode 3 (garp-stage5 N1: one build, one number)', () => {
    expect([app.version, app.android.versionCode]).toEqual(['0.6.0', 3]);
  });

  it('the icons exist at the sizes Expo wants, in the logo colours', () => {
    expect(pngSize(app.icon)).toEqual([1024, 1024]);
    expect(pngSize(app.android.adaptiveIcon.foregroundImage)).toEqual([1024, 1024]);
    expect(app.android.adaptiveIcon.backgroundColor).toBe(ICON_BACKGROUND);
    expect(ICON_BACKGROUND).toBe(LIGHT.accentSoft);
    expect(pngSize('assets/splash-icon.png')).toEqual([1024, 1024]);
  });

  it('uses the local plain-http plugin and no other plugin (no extra package)', () => {
    expect(app.plugins).toEqual(['./plugins/with-plain-http']);
  });

  it('keeps the money database out of Android backups (re-check RN1)', () => {
    expect(app.android.allowBackup).toBe(false);
  });
});

describe('README: Expo run directly always with its usage data off (re-check RS2)', () => {
  const readme = readFileSync(join(ROOT, '..', '..', 'README.md'), 'utf8');
  const blocks = [...readme.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]!.split('\n').map((l) => l.trim()));

  it('every command block that runs npx expo or Gradle turns it off first', () => {
    const runsExpo = blocks.filter((lines) => lines.some((l) => /^npx expo\b/.test(l) || /gradlew\b/.test(l)));
    expect(runsExpo.length).toBeGreaterThanOrEqual(2);
    for (const lines of runsExpo) expect(lines[0], lines.join(' | ')).toBe("$env:EXPO_NO_TELEMETRY = '1'");
  });

  it('every block that changes into a Nami folder says where to start: the Nami folder (re-check 2, RN4)', () => {
    const intros = [...readme.matchAll(/([^\n]*)\n\n```[^\n]*\n([\s\S]*?)```/g)].filter((m) => /^cd apps\\/m.test(m[2]!));
    expect(intros.length).toBeGreaterThanOrEqual(2);
    for (const m of intros) expect(m[1], m[2]).toMatch(/in the Nami folder/i);
  });
});

describe('the plain-http plugin', () => {
  const plugin = require('../plugins/with-plain-http.js') as ((config: object) => { mods?: { android?: { manifest?: unknown } } }) & {
    allowPlainHttp(manifest: unknown): { manifest: { application: Array<{ $: Record<string, string> }> } };
  };

  it('allows plain http in the release manifest, keeping what was there', () => {
    const manifest = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication', 'android:allowBackup': 'false' } }] } };
    const out = plugin.allowPlainHttp(manifest);
    expect(out.manifest.application[0]!.$).toEqual({
      'android:name': '.MainApplication',
      'android:allowBackup': 'false',
      'android:usesCleartextTraffic': 'true',
    });
  });

  it('stops with a clear message if the manifest has no application', () => {
    expect(() => plugin.allowPlainHttp({ manifest: {} })).toThrow(/no <application>/);
  });

  it('registers itself as an Android manifest change', () => {
    const config = plugin({ name: 'Nami', slug: 'nami' });
    expect(typeof config.mods?.android?.manifest).toBe('function');
  });
});
