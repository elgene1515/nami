// The sign-in logo piece's animation on the phone (final look, 2026-12-26):
// the piece starts logo-sized with the logo only, then widens while N and MI
// slide and fade in beside the logo, once when the screen opens, giving
// N<logo>MI, and it stays that way. A tap on the logo plays it again. With
// reduced motion on, the piece is wide and the whole wordmark shows at once,
// still. The numbers here are used by ui/logo.tsx (useWordmarkMotion,
// Wordmark) and ui/authframe.tsx (the piece's width).

/** How long N and MI take to come in (ms), and the short pause before the first run. */
export const WORDMARK_MS = 320;
export const WORDMARK_DELAY_MS = 250;
/** How far the letters start from their place, as a share of the font size. */
export const LETTER_SLIDE = 0.45;
/** How much larger the logo is while the letters are hidden. */
export const LOGO_ALONE_SCALE = 1.5;
/** Room on each side of the logo when the piece holds the logo alone. */
export const LOGO_ALONE_PAD = 12;

/** Where the animation starts: hidden letters that then come in, or (reduced motion) the whole wordmark, still. */
export function wordmarkStart(reduceMotion: boolean): { from: 0 | 1; animate: boolean } {
  return reduceMotion ? { from: 1, animate: false } : { from: 0, animate: true };
}

/** How far the logo moves so it stands in the middle while N and MI are hidden: half of (MI's width - N's width). */
export function logoShift(nWidth: number, miWidth: number): number {
  return (miWidth - nWidth) / 2;
}

/**
 * The logo piece's width with the logo alone: the logo (a capital letter
 * high, `cap`, shown LOGO_ALONE_SCALE times larger, `ratio` wide per unit of
 * height) with LOGO_ALONE_PAD on each side, and never narrower than the piece
 * is tall, nor wider than the full piece.
 */
export function logoAloneWidth(cap: number, ratio: number, piece: { w: number; h: number }): number {
  return Math.min(piece.w, Math.max(piece.h, Math.round(cap * LOGO_ALONE_SCALE * ratio + 2 * LOGO_ALONE_PAD)));
}

/** The logo piece's width while the wordmark plays: from the logo alone (`p` = 0) to the full piece (`p` = 1). */
export function pieceWidthAt(logoW: number, openW: number, p: number): number {
  const t = Math.min(1, Math.max(0, p));
  return Math.round(logoW + (openW - logoW) * t);
}
