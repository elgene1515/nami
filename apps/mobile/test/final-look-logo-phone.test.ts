// Final look on the phone, part 2 (2026-12-26): the sign-in screens' logo
// piece starts logo-sized with the logo only, then widens while N and MI slide
// and fade in, once when the screen opens, and stays (a tap plays it again;
// reduced motion: wide and the whole wordmark, still; fix round 08:28). The
// secondary actions are quiet text links, read out as buttons. No phone here:
// the decisions are checked through ui/wordmark-motion.ts and the screens'
// source.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LETTER_SLIDE,
  LOGO_ALONE_PAD,
  LOGO_ALONE_SCALE,
  WORDMARK_DELAY_MS,
  WORDMARK_MS,
  logoAloneWidth,
  logoShift,
  pieceWidthAt,
  wordmarkStart,
} from '../src/ui/wordmark-motion';

const ROOT = join(__dirname, '..');
const code = (rel: string) =>
  readFileSync(join(ROOT, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/^\s*\/\/.*$/gm, '');
/** Width / height of the phone's logo picture (assets/logo.png, from its header). */
const png = readFileSync(join(ROOT, 'assets', 'logo.png'));
const RATIO = png.readUInt32BE(16) / png.readUInt32BE(20);

describe('the logo piece animation', () => {
  it('starts with the logo only and brings in N and MI, unless reduced motion is on (then the whole wordmark, still)', () => {
    expect(wordmarkStart(false)).toEqual({ from: 0, animate: true });
    expect(wordmarkStart(true)).toEqual({ from: 1, animate: false });
  });

  it('is short and smooth: 250 to 400 ms, after a short pause', () => {
    expect(WORDMARK_MS).toBeGreaterThanOrEqual(250);
    expect(WORDMARK_MS).toBeLessThanOrEqual(400);
    expect(WORDMARK_DELAY_MS).toBeLessThanOrEqual(400);
    expect(LETTER_SLIDE).toBeGreaterThan(0);
    expect(LOGO_ALONE_SCALE).toBeGreaterThan(1);
  });

  it('centres the logo while the letters are hidden', () => {
    expect(logoShift(20, 36)).toBe(8);
    expect(logoShift(0, 0)).toBe(0);
  });

  it('the piece is logo-sized at first: just the (larger) logo with room around it, never narrower than tall', () => {
    for (const [open, size] of [
      [{ w: 151, h: 72 }, 32],
      [{ w: 132, h: 60 }, 26],
    ] as const) {
      const cap = Math.round(size * 0.72);
      const w = logoAloneWidth(cap, RATIO, open);
      expect(w).toBeGreaterThanOrEqual(open.h);
      expect(w).toBeGreaterThanOrEqual(Math.round(cap * LOGO_ALONE_SCALE * RATIO + 2 * LOGO_ALONE_PAD));
      expect(w).toBeLessThan(open.w);
    }
    // Never wider than the full piece.
    expect(logoAloneWidth(40, RATIO, { w: 50, h: 40 })).toBe(50);
  });

  it('widens with the animation, from the logo alone to the full piece', () => {
    expect(pieceWidthAt(72, 151, 0)).toBe(72);
    expect(pieceWidthAt(72, 151, 0.5)).toBe(112);
    expect(pieceWidthAt(72, 151, 1)).toBe(151);
    // Outside 0..1 (an easing overshoot) it stays within the two widths.
    expect(pieceWidthAt(72, 151, -0.2)).toBe(72);
    expect(pieceWidthAt(72, 151, 1.3)).toBe(151);
  });

  it('one shared animation: hidden letters at 0, N<logo>MI at 1, a tap replays, reduced motion asked once, nothing shown until known', () => {
    const logo = code('src/ui/logo.tsx');
    expect(logo).toContain('export function useWordmarkMotion()');
    expect(logo).toContain('new Animated.Value(0)');
    expect(logo).toContain('AccessibilityInfo.isReduceMotionEnabled()');
    // JavaScript driver: the piece's width follows the same value.
    expect(logo).toMatch(/Animated\.timing\(progress, \{ toValue: 1, duration: WORDMARK_MS, delay, easing: Easing\.out\(Easing\.cubic\), useNativeDriver: false \}\)/);
    expect(logo).toMatch(/opacity: progress,/);
    expect(logo).toContain('<Pressable onPress={replay} hitSlop={10}');
    expect(logo).toContain('accessibilityRole="button" accessibilityLabel="NAMI"');
    expect(logo).toContain('const [known, setKnown] = useState(false);');
    expect(logo).toContain('opacity: known ? 1 : 0');
    expect(logo.match(/setKnown\(true\)/g)?.length).toBe(2);
    // Reduced motion switched on while the screen is open: the whole wordmark at once.
    expect(logo).toContain("AccessibilityInfo.addEventListener('reduceMotionChanged'");
    expect(logo).toContain('sub.remove();');
    // A stable motion object and a memoised wordmark: no redraw of the wordmark on every frame.
    expect(logo).toContain('return useMemo(() => ({ progress, known, replay }), [progress, known, replay]);');
    expect(logo).toContain('export const Wordmark = memo(function Wordmark(');
  });

  it('the frame: the piece width and the notch (the SVG outline) follow the animation; the title keeps the wide room', () => {
    const frame = code('src/ui/authframe.tsx');
    expect(frame).toContain('const motion = useWordmarkMotion();');
    expect(frame).toContain('motion.progress.addListener(({ value }) => setP(value))');
    expect(frame).toContain('const logoW = logoAloneWidth(Math.round(wordmarkSize * 0.72), LOGO_RATIO, open);');
    expect(frame).toContain('const piece = { w: pieceWidthAt(logoW, open.w, p), h: open.h };');
    expect(frame).toContain('framePaths(size.w - 1, size.h - 1, piece)');
    expect(frame).toContain("width: motion.progress.interpolate({ inputRange: [0, 1], outputRange: [logoW, open.w], extrapolate: 'clamp' })");
    expect(frame).toContain('paddingRight: open.w + FRAME.gap + 8');
    expect(frame).not.toContain('paddingRight: piece.w');
    expect(frame).toContain('const paths = size && motion.known ? framePaths(');
    expect(frame).toContain('<Wordmark size={wordmarkSize} color={c.accent} motion={motion} />');
    // The full piece is the same as before.
    expect(frame).toContain('return { w: Math.round(Math.min(190, width * 0.42)), h: 72 };');
  });
});

describe('secondary actions', () => {
  it('are quiet text links on every sign-in screen, never ghost buttons; the main actions stay solid', () => {
    const signIn = code('src/screens/SignIn.tsx');
    expect(signIn).not.toContain('kind="ghost"');
    for (const label of ['Create an account', 'Forgot password?', 'Already have an account? Sign in', 'Back to sign in', 'Send a new code']) {
      expect(signIn, label).toContain(`<TextLink title="${label}"`);
      expect(signIn, label).not.toContain(`<Button title="${label}"`);
    }
    expect(signIn).toContain('<Button title="Sign in" onPress={submit} busy={b.busy} disabled={b.busy} />');
    expect(signIn).toContain('<Button title="Create account" onPress={submit}');
    expect(signIn).toContain('<Button title="Send the code" onPress={submit}');
  });

  it('TextLink: muted text, underlined while pressed, at least 44 points tall, read out as a button (garp-final-look M2)', () => {
    const kit = code('src/ui/kit.tsx');
    const link = kit.slice(kit.indexOf('export function TextLink'), kit.indexOf('function buttonLook'));
    expect(link).toContain('accessibilityRole="button"');
    expect(link).not.toContain('accessibilityRole="link"');
    expect(link).toContain('pressed ? c.text : c.muted');
    expect(link).toContain("textDecorationLine: pressed ? 'underline' : 'none'");
    expect(link).toContain('minHeight: TEXT_LINK_MIN_HEIGHT');
    expect(kit).toContain('export const TEXT_LINK_MIN_HEIGHT = 44;');
  });
});
