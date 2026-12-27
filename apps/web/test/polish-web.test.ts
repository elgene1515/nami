// Stage 4 polish on the web: folded sections remembered per browser, and the
// sign-in screens following the device's theme (no picker there).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FOLDS_KEY } from '@nami/shared';
import { describe, expect, it } from 'vitest';
import { loadFolds, storeFold } from '../src/fold';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('folded sections', () => {
  it('are remembered on this browser and read back', () => {
    const storage = memoryStorage();
    let folds = loadFolds(storage);
    expect(folds).toEqual({});
    folds = storeFold(storage, folds, 'wallets.list', true);
    folds = storeFold(storage, folds, 'wallets.charts', true);
    expect(loadFolds(storage)).toEqual({ 'wallets.list': true, 'wallets.charts': true });
    folds = storeFold(storage, folds, 'wallets.list', false);
    expect(JSON.parse(storage.data.get(FOLDS_KEY)!)).toEqual({ 'wallets.charts': true });
  });

  it('keep working when the browser blocks or breaks storage (the choice lasts for the page)', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadFolds(blocked)).toEqual({});
    expect(loadFolds(null)).toEqual({});
    expect(storeFold(blocked, {}, 'wallets.list', true)).toEqual({ 'wallets.list': true });
    expect(loadFolds(memoryStorage({ [FOLDS_KEY]: '{broken' }))).toEqual({});
  });
});

describe('the theme before the page draws (index.html)', () => {
  const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1]!;

  function run(stored: Record<string, string>, systemDark: boolean): string | undefined {
    const attrs: Record<string, string> = {};
    const fakeDocument = {
      documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v), style: {} as Record<string, string> },
      querySelector: () => null,
    };
    const fakeWindow = { matchMedia: () => ({ matches: systemDark }) };
    new Function('localStorage', 'window', 'document', script)(memoryStorage(stored), fakeWindow, fakeDocument);
    return attrs['data-theme'];
  }

  it('signed out: the device setting, whatever was chosen before', () => {
    expect(run({ 'nami.theme': 'dark' }, false)).toBe('light');
    expect(run({ 'nami.theme': 'light' }, true)).toBe('dark');
    expect(run({}, true)).toBe('dark');
  });

  const user = JSON.stringify({ id: 'u1', email: 'demo@nami.local' });

  it('signed in: the chosen theme', () => {
    expect(run({ 'nami.token': 't', 'nami.user': user, 'nami.theme': 'dark' }, false)).toBe('dark');
    expect(run({ 'nami.token': 't', 'nami.user': user, 'nami.theme': 'light' }, true)).toBe('light');
    expect(run({ 'nami.token': 't', 'nami.user': user, 'nami.theme': 'system' }, true)).toBe('dark');
  });

  it('a token without a readable user counts as signed out, as in the app', () => {
    expect(run({ 'nami.token': 't', 'nami.theme': 'dark' }, false)).toBe('light');
    expect(run({ 'nami.token': 't', 'nami.user': '{broken', 'nami.theme': 'dark' }, false)).toBe('light');
    expect(run({ 'nami.token': 't', 'nami.user': '{}', 'nami.theme': 'dark' }, false)).toBe('light');
  });

  it('has the favicon links, and the files exist', () => {
    expect(html).not.toContain('favicon.svg');
    for (const file of ['favicon-32.png', 'favicon-64.png', 'apple-touch-icon.png']) {
      expect(html).toContain(`href="/${file}"`);
      expect(readFileSync(join(__dirname, '..', 'public', file)).length).toBeGreaterThan(100);
    }
  });
});
