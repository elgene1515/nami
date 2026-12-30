// The eye in every password and PIN box on the phone (2026-12-28): Field
// shows it whenever `secure` is set, so every hidden box gets it at once.
// Hidden at first; the right words for a password or a PIN; the number pad
// and the other props as before. Checked in the source (no React Native here).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { passwordEyeLabel } from '@nami/shared/design';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
const kit = code('src/ui/kit.tsx');
const field = /export function Field\([\s\S]*?\n\}\n/.exec(kit)![0];

describe('Field with secure', () => {
  it('starts hidden; the eye shows or hides what was typed', () => {
    expect(field).toContain('const [shown, setShown] = useState(false);');
    expect(field).toContain('secureTextEntry={secure && !shown}');
    expect(field).toContain('onPress={() => setShown((v) => !v)}');
    expect(field).toContain('<Path d={shown ? ICONS.eyeOff : ICONS.eye}');
  });

  it('the eye sits inside the box on the right, and only boxes with secure have it', () => {
    expect(field).toMatch(/\{secure \? \(\s*<View style=\{s\.secureBox\}>\s*\{input\}\s*<Pressable/);
    expect(field).toContain('secure && { paddingRight: EYE_SIZE + 8 }');
    expect(kit).toContain("secureBox: { position: 'relative', justifyContent: 'center' },");
    expect(kit).toContain("eye: { position: 'absolute', right: 2, top: 0, bottom: 0, width: EYE_SIZE, alignItems: 'center', justifyContent: 'center' },");
    expect(kit).toContain('const EYE_SIZE = 44;');
  });

  it('read out as a button: "Show password" or "Hide password", "Show PIN" or "Hide PIN" for the number pad', () => {
    expect(field).toContain('accessibilityRole="button"');
    expect(field).toContain("accessibilityLabel={passwordEyeLabel(shown, keyboardType === 'number-pad')}");
    // The changing words carry the state; no "selected" on top (self-check).
    expect(field).not.toContain('accessibilityState={{ selected: shown }}');
    expect(field).toContain('accessibilityElementsHidden importantForAccessibility="no"');
    expect([passwordEyeLabel(false, false), passwordEyeLabel(true, true)]).toEqual(['Show password', 'Hide PIN']);
  });

  it('the box keeps its own props: the number pad, length, autofill and its label', () => {
    for (const prop of ['keyboardType={keyboardType}', 'maxLength={maxLength}', "autoComplete={autoComplete ?? 'off'}", 'accessibilityLabel={label}', "autoCapitalize={autoCapitalize ?? 'sentences'}"]) {
      expect(field, prop).toContain(prop);
    }
  });
});

describe('every hidden box on the phone goes through Field', () => {
  it('nothing else hides text itself', () => {
    for (const f of ['App.tsx', 'src/screens/SignIn.tsx', 'src/screens/Settings.tsx']) expect(code(f), f).not.toContain('secureTextEntry');
    expect(kit.split('secureTextEntry').length - 1).toBe(1);
  });

  it('switching between Password and PIN on the sign-in screen starts hidden again', () => {
    const signIn = code('src/screens/SignIn.tsx');
    expect(signIn).toContain('<Field key="password" label="Password"');
    expect(signIn).toMatch(/<Field\s+key="pin"\s+label="PIN"/);
  });
});
