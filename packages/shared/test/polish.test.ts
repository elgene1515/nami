// Stage 4 polish: the folded sections (remembered per device) and the sign-in
// theme rule.
import { describe, expect, it } from 'vitest';
import { shownThemeChoice } from '../src/design';
import { FOLDS_KEY, MAX_FOLDS, foldsText, isFoldId, isFolded, parseFolds, withFold } from '../src/folds';

describe('folds', () => {
  it('reads what it wrote, and unfolding removes the entry', () => {
    let f = parseFolds(null);
    expect(f).toEqual({});
    f = withFold(f, 'wallets.list', true);
    f = withFold(f, 'wallets.by-kind', true);
    expect(parseFolds(foldsText(f))).toEqual({ 'wallets.list': true, 'wallets.by-kind': true });
    f = withFold(f, 'wallets.list', false);
    expect(parseFolds(foldsText(f))).toEqual({ 'wallets.by-kind': true });
    expect(FOLDS_KEY).toBe('nami.folds');
  });

  it('never throws on a broken or odd stored value', () => {
    for (const raw of ['', 'not json', '[]', '"x"', '42', 'null', '{"a":1}', '{"__proto__":true}', 'x'.repeat(5000)]) {
      expect(parseFolds(raw)).toEqual({});
    }
    expect(parseFolds('{"wallets.list":true,"Bad Id":true,"ok-2":"yes","n":false}')).toEqual({ 'wallets.list': true });
  });

  it('keeps ids simple and the stored value small', () => {
    expect(isFoldId('wallets.list')).toBe(true);
    for (const bad of ['', 'Wallets', '1abc', 'a b', 'a/b', 'x'.repeat(41)]) expect(isFoldId(bad)).toBe(false);
    expect(withFold({}, 'Bad Id', true)).toEqual({});
    let f = {};
    for (let i = 0; i < MAX_FOLDS + 10; i++) f = withFold(f, `s${i}`, true);
    expect(Object.keys(f)).toHaveLength(MAX_FOLDS);
    const many = Object.fromEntries(Array.from({ length: MAX_FOLDS + 10 }, (_, i) => [`s${i}`, true]));
    expect(Object.keys(parseFolds(JSON.stringify(many)))).toHaveLength(MAX_FOLDS);
  });

  it('changing nothing gives back the same object (no needless saves)', () => {
    const f = withFold({}, 'wallets.list', true);
    expect(withFold(f, 'wallets.list', true)).toBe(f);
    // An id that is also a property every object has (review finding 6).
    expect(isFolded({}, 'constructor')).toBe(false);
    const g = withFold({}, 'constructor', true);
    expect(Object.keys(g)).toEqual(['constructor']);
    expect(isFolded(g, 'constructor')).toBe(true);
    expect(Object.keys(withFold(g, 'constructor', false))).toEqual([]);
    expect(withFold(f, 'other', false)).toBe(f);
  });
});

describe('sign-in theme rule', () => {
  it('signed out: always the device setting; signed in: the user choice', () => {
    for (const choice of ['light', 'dark', 'system'] as const) {
      expect(shownThemeChoice(choice, false)).toBe('system');
      expect(shownThemeChoice(choice, true)).toBe(choice);
    }
  });
});
