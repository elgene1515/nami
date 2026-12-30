// Stage 4: one set of design tokens for the web and the phone, so both look
// the same. The phone reads these values directly (apps/mobile/src/ui/theme.tsx);
// the web has the same values as CSS variables in apps/web/src/styles.css, and
// a test (apps/web/test/design.test.ts) checks that the two never drift apart.

export const LIGHT = {
  bg: '#f3f5f7',
  panel: '#ffffff',
  panel2: '#f7f9fa',
  text: '#16212a',
  muted: '#5a6873',
  line: '#e0e5e9',
  lineStrong: '#cbd3d9',
  accent: '#0f766e',
  onAccent: '#ffffff',
  accentSoft: '#e3f3f1',
  pos: '#157a3b',
  neg: '#b42318',
  warnBg: '#fff6dd',
  warn: '#7a4e00',
  errBg: '#fdecea',
  err: '#a1201a',
  infoBg: '#e7f4f2',
  info: '#0b5e57',
  reviewBg: '#fff1e6',
  review: '#9a3412',
  // Stage 5: a spending-limit bar from 80% of the limit (red above it uses neg).
  amber: '#b45309',
  backdrop: 'rgba(15, 23, 42, 0.45)',
};

export type Colors = typeof LIGHT;

export const DARK: Colors = {
  bg: '#0e1418',
  panel: '#161f25',
  panel2: '#1b262d',
  text: '#e5ecef',
  muted: '#9aa9b2',
  line: '#27343c',
  lineStrong: '#364650',
  accent: '#2dd4bf',
  onAccent: '#062a26',
  accentSoft: '#123a36',
  pos: '#4ade80',
  neg: '#f87171',
  warnBg: '#3a2f0f',
  warn: '#fcd34d',
  errBg: '#3b1616',
  err: '#fca5a5',
  infoBg: '#10302d',
  info: '#7ee8d8',
  reviewBg: '#3a2414',
  review: '#fdba74',
  amber: '#fbbf24',
  backdrop: 'rgba(0, 0, 0, 0.6)',
};

/** The web's CSS variable for each colour token (--panel-2 for panel2, ...). */
export const CSS_VAR: Record<keyof Colors, string> = Object.fromEntries(
  (Object.keys(LIGHT) as Array<keyof Colors>).map((k) => [k, `--${k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)}`]),
) as Record<keyof Colors, string>;

/**
 * Chart colours, one per slice or series, always in this order (never
 * cycled). The order keeps neighbours apart for colour-blind readers in both
 * themes (checked with the chart skill's palette validator). Every slice
 * also carries its name and amount, so colour is never the only key.
 */
export const CHART_LIGHT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const;
export const CHART_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'] as const;

/** Card corners and the gap between cards (px). */
export const RADIUS = 14;
export const RADIUS_SM = 10;
export const GAP = 12;

/** Donut size and ring width (px), the same on both. */
export const DONUT = { size: 168, ring: 26, gap: 2 } as const;

/**
 * Line icons on a 24 x 24 grid, drawn with a 2px round stroke and no fill
 * (web: <path d>, phone: react-native-svg <Path d>).
 */
export const ICONS = {
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M6 6l12 12M18 6L6 18',
  home: 'M3 11l9-7 9 7M5 10v10h5v-6h4v6h5V10',
  wallet: 'M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm0 0l2-3h11v3M16 13.5h1',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  stash: 'M5 10a7 7 0 0 1 13-3h2v4l-2 1v3l-2 1v3h-3v-2h-3v2H7v-3a7 7 0 0 1-2-6zM12 6V4',
  loan: 'M7 8h12l-3-3M17 16H5l3 3',
  tag: 'M3 12V4h8l10 10-8 8L3 12zM7.5 8.5h.01',
  sync: 'M4 12a8 8 0 0 1 14-5l2-2v6h-6l2-2a5 5 0 0 0-9 3M20 12a8 8 0 0 1-14 5l-2 2v-6h6l-2 2a5 5 0 0 0 9-3',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M4.9 4.9L7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A9.6 9.6 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.8 8.4 2 12 2 12s4 7 10 7a9.5 9.5 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
  chevron: 'M6 9l6 6 6-6',
} as const;

export type IconName = keyof typeof ICONS;

/**
 * The words of the eye button in a password or PIN box (2026-12-28, both
 * apps): "Show password" / "Hide password", or "Show PIN" / "Hide PIN". A
 * hidden box with a number keyboard (web inputMode "numeric", phone
 * "number-pad") holds a PIN.
 */
export function passwordEyeLabel(shown: boolean, pin: boolean): string {
  return `${shown ? 'Hide' : 'Show'} ${pin ? 'PIN' : 'password'}`;
}

/**
 * The theme a screen shows (stage 4 polish): the sign-in screens always
 * follow the device's setting; the user's own choice applies once signed in.
 */
export function shownThemeChoice<C extends string>(choice: C, signedIn: boolean): C | 'system' {
  return signedIn ? choice : 'system';
}

/** The initials shown in the round avatar of the menu ("demo@nami.local" -> "D", "Ana Cruz" -> "AC"). */
export function initials(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
  return (words.length > 1 ? `${words[0]![0]}${words[words.length - 1]![0]}` : (words[0]?.[0] ?? '?')).toUpperCase();
}

/**
 * The donut's slices as SVG arc paths (shared by both apps). Angles start at
 * 12 o'clock and go clockwise; `gap` px of the surface colour separates
 * neighbours. A single slice draws as a full ring.
 */
export function donutArcs(values: readonly number[], size: number, ring: number, gap = 2): string[] {
  const sum = values.reduce((a, b) => a + Math.max(0, b), 0);
  if (sum <= 0) return values.map(() => '');
  const r = size / 2;
  const rOut = r;
  const rIn = r - ring;
  const positive = values.filter((v) => v > 0).length;
  const out: string[] = [];
  let start = 0;
  const pt = (rad: number, a: number) => `${(r + rad * Math.sin(a)).toFixed(2)} ${(r - rad * Math.cos(a)).toFixed(2)}`;
  for (const v of values) {
    if (v <= 0) {
      out.push('');
      continue;
    }
    const sweep = (v / sum) * Math.PI * 2;
    if (positive === 1) {
      // A full ring: two half arcs per circle, the inner one drawn back (even-odd hole).
      out.push(
        `M${pt(rOut, 0)}A${rOut} ${rOut} 0 1 1 ${pt(rOut, Math.PI)}A${rOut} ${rOut} 0 1 1 ${pt(rOut, 0)}Z` +
          `M${pt(rIn, 0)}A${rIn} ${rIn} 0 1 0 ${pt(rIn, Math.PI)}A${rIn} ${rIn} 0 1 0 ${pt(rIn, 0)}Z`,
      );
      start += sweep;
      continue;
    }
    // Half the gap off each end, measured along the middle of the ring; a sliver keeps at least a hairline.
    const pad = Math.min(gap / 2 / (r - ring / 2), sweep / 4);
    const a0 = start + pad;
    const a1 = start + sweep - pad;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    out.push(
      `M${pt(rOut, a0)}A${rOut} ${rOut} 0 ${large} 1 ${pt(rOut, a1)}L${pt(rIn, a1)}A${rIn} ${rIn} 0 ${large} 0 ${pt(rIn, a0)}Z`,
    );
    start += sweep;
  }
  return out;
}
