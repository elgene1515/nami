// The eye in every password and PIN box on the web (2026-12-28): one shared
// PasswordInput, hidden at first, an eye button that never submits the form
// or takes the focus, the right words for a password or a PIN, and every box
// keeping its own props (autoComplete for password managers above all). The
// box is rendered to HTML; the screens and styles are checked in the source
// (no browser here).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ICONS, passwordEyeLabel } from '@nami/shared/design';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PasswordInput, caretOf, hideOnSubmit } from '../src/password';

const code = (rel: string) =>
  readFileSync(join(__dirname, '..', 'src', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const count = (text: string, part: string) => text.split(part).length - 1;
const noop = () => undefined;

describe('PasswordInput', () => {
  it('starts hidden, with an eye button that does not submit, saying "Show password"', () => {
    const html = renderToStaticMarkup(createElement(PasswordInput, { id: 'pw', value: 'secret12', onChange: noop, autoComplete: 'current-password', autoFocus: true }));
    expect(html).toMatch(/^<div class="password-box"><input /);
    expect(html).toContain('type="password"');
    expect(html).not.toContain('type="text"');
    expect(html).toContain('id="pw"');
    expect(html).toContain('autoComplete="current-password"');
    // 2026-12-29: no aria-pressed; the changing words carry the state, as on the phone.
    expect(html).toContain('<button type="button" class="password-eye" aria-label="Show password" title="Show password">');
    expect(html).not.toContain('aria-pressed');
    expect(html).toContain(`d="${ICONS.eye}"`);
  });

  it('a box with the number keyboard is a PIN, and keeps its own props', () => {
    const html = renderToStaticMarkup(
      createElement(PasswordInput, { id: 'pin', inputMode: 'numeric', maxLength: 6, value: '', onChange: noop, autoComplete: 'off', className: 'pin-input' }),
    );
    expect(html).toContain('type="password"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('maxLength="6"');
    expect(html).toContain('class="pin-input"');
    expect(html).toContain('aria-label="Show PIN"');
  });

  it('the words: Show or Hide, password or PIN', () => {
    expect([passwordEyeLabel(false, false), passwordEyeLabel(true, false), passwordEyeLabel(false, true), passwordEyeLabel(true, true)]).toEqual([
      'Show password',
      'Hide password',
      'Show PIN',
      'Hide PIN',
    ]);
  });

  it('pressing the eye switches the type and the icon, keeps the focus in the box and puts the cursor back', () => {
    const box = code('password.tsx');
    expect(box).toContain('const [shown, setShown] = useState(false);');
    expect(box).toContain("type={shown ? 'text' : 'password'}");
    expect(box).not.toContain('aria-pressed');
    expect(box).toContain("<Icon name={shown ? 'eyeOff' : 'eye'} />");
    expect(box).toContain('onMouseDown={(e) => e.preventDefault()}');
    expect(box).toContain('caret.current = caretOf(el, !!el && document.activeElement === el);');
    expect(box).toMatch(/function toggle\(\) \{\s*keepCaret\(\);\s*setShown\(\(s\) => !s\);\s*\}/);
    expect(box).toContain('el.setSelectionRange(at[0], at[1]);');
    // Every prop reaches the input, and the type always comes from the eye.
    expect(box).toMatch(/<input \{\.\.\.props\} ref=\{input\} type=/);
  });

  it('submitting the form makes the box a password box again at once, so the browser can offer to save it (2026-12-29)', () => {
    const form = new EventTarget();
    const box = { form, type: 'text' };
    let hidden = 0;
    const stop = hideOnSubmit(box, () => hidden++);
    // A capture listener on the form runs before React's onSubmit handlers (bubbling, at the root) and before the browser looks.
    let seen = '';
    form.addEventListener('submit', () => (seen = box.type));
    form.dispatchEvent(new Event('submit'));
    expect([box.type, seen, hidden]).toEqual(['password', 'password', 1]);
    // Cleaned up when the box goes.
    stop();
    box.type = 'text';
    form.dispatchEvent(new Event('submit'));
    expect([box.type, hidden]).toEqual(['text', 1]);
    // A box outside a form: nothing to watch.
    expect(() => hideOnSubmit({ form: null, type: 'text' }, () => hidden++)()).not.toThrow();
    expect(() => hideOnSubmit(null, () => hidden++)()).not.toThrow();
    expect(hidden).toBe(1);
    // The box wires it up once, with the state and the cursor following.
    expect(code('password.tsx')).toContain('useEffect(() => hideOnSubmit(input.current, () => setShown(false), keepCaret), []);');
    expect(code('password.tsx')).toContain("form.addEventListener('submit', onSubmit, { capture: true });");
  });

  it('a submit that hides a shown box keeps the cursor first, while the text still shows, so a failed submit finds it where it was (Garp, 2026-12-29)', () => {
    const form = new EventTarget();
    const box = { form, type: 'text' };
    const order: string[] = [];
    hideOnSubmit(
      box,
      () => order.push(`hide:${box.type}`),
      () => order.push(`keep:${box.type}`),
    );
    form.dispatchEvent(new Event('submit'));
    // The cursor is kept before the type changes, the state follows after.
    expect(order).toEqual(['keep:text', 'hide:password']);
    // A box already hidden: nothing to keep, nothing to change.
    form.dispatchEvent(new Event('submit'));
    expect(order).toEqual(['keep:text', 'hide:password']);
    // What is kept: the selection of a box that has the focus; nothing otherwise.
    expect(caretOf({ selectionStart: 3, selectionEnd: 5 }, true)).toEqual([3, 5]);
    expect(caretOf({ selectionStart: 4, selectionEnd: 4 }, true)).toEqual([4, 4]);
    expect(caretOf({ selectionStart: 3, selectionEnd: 5 }, false)).toBeNull();
    expect(caretOf({ selectionStart: null, selectionEnd: null }, true)).toBeNull();
    expect(caretOf(null, true)).toBeNull();
  });
});

describe('every password and PIN box uses it', () => {
  const auth = code('screens/Auth.tsx');
  const settings = code('screens/Settings.tsx');

  it('no plain password input is left on the web', () => {
    for (const f of ['screens/Auth.tsx', 'screens/Settings.tsx', 'App.tsx', 'ui.tsx']) expect(code(f), f).not.toMatch(/type=["']password["']/);
    expect(count(auth, '<PasswordInput')).toBe(10);
    expect(count(settings, '<PasswordInput')).toBe(1);
  });

  it('each box keeps its autofill words, number keyboard, length and look', () => {
    // The same counts as before the eye: 3 PIN boxes, plus the 2 code boxes for numbers and length.
    expect(count(auth, 'autoComplete="current-password"')).toBe(3);
    expect(count(auth, 'autoComplete="new-password"')).toBe(4);
    expect(count(auth, 'autoComplete="off"')).toBe(3);
    expect(count(auth, 'inputMode="numeric"')).toBe(5);
    expect(count(auth, 'maxLength={6}')).toBe(5);
    expect(count(auth, 'className="pin-input"')).toBe(3);
    // Every PIN box (numbers, 6 long, pin-input) is a PasswordInput.
    expect(count(auth, '<PasswordInput id={id} inputMode="numeric" maxLength={6}')).toBe(2);
    expect(auth).toMatch(/<PasswordInput\s+id=\{id\}\s+inputMode="numeric"\s+maxLength=\{6\}\s+value=\{secret\}/);
    expect(settings).toContain('<PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />');
  });

  it('switching between Password and PIN on the sign-in screen starts hidden again', () => {
    expect(auth).toContain('<Field key="password" label="Password">');
    expect(auth).toContain('<Field key="pin" label="PIN"');
  });
});

describe('the eye\'s look', () => {
  const css = code('styles.css');

  it('inside the box on the right, with room for it, the PIN still centred, in the theme colours, with a focus ring', () => {
    expect(css).toMatch(/\.password-box \{\s*position: relative;\s*\}/);
    expect(css).toMatch(/\.password-box > input \{\s*padding-right: 2\.75rem;\s*\}/);
    expect(css).toMatch(/\.password-box > input\.pin-input \{\s*padding-left: 2\.75rem;/);
    // Edge's own reveal eye is hidden, so there is one eye only.
    expect(css).toMatch(/\.password-box > input::-ms-reveal,\s*\.password-box > input::-ms-clear \{\s*display: none;\s*\}/);
    expect(css).toMatch(/button\.password-eye \{\s*position: absolute;\s*top: 50%;\s*right: 0\.25rem;\s*transform: translateY\(-50%\);/);
    expect(css).toMatch(/button\.password-eye \{[^}]*min-height: 36px;\s*min-width: 36px;[^}]*color: var\(--muted\);/);
    expect(css).toMatch(/button\.password-eye:hover \{\s*color: var\(--accent\);\s*background: var\(--accent-soft\);\s*\}/);
    expect(css).toMatch(/button\.password-eye:focus-visible \{\s*outline-offset: 0;\s*\}/);
    // The ring itself is the one every button has.
    expect(css).toMatch(/button:focus-visible,[\s\S]*?\{\s*outline: 3px solid var\(--focus\);/);
  });
});
