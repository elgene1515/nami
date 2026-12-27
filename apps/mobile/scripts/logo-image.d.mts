// Types for logo-image.mjs (the tests use them).

/** RGBA, 8 bits per channel, not premultiplied. */
export interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Cleaned {
  image: Picture;
  /** Pieces apart from the logo that were taken away (stray marks). */
  dropped: Array<{ x0: number; y0: number; x1: number; y1: number; pixels: number }>;
  /** The picture was already see-through (a quarter or more of its border): nothing was taken away. */
  alreadyTransparent: boolean;
}

export const ICON_BACKGROUND: string;
export function decodePng(buf: Uint8Array): Picture;
export function encodePng(img: Picture): Uint8Array;
export function removeWhiteBackground(img: Picture): Cleaned;
export function trim(img: Picture, minAlpha?: number): Picture;
export function resize(img: Picture, width: number, height: number): Picture;
export function place(img: Picture, size: number, opts: { fraction: number; fit?: 'box' | 'circle'; background?: string | null }): Picture;
export function onColour(img: Picture, background: string): Picture;

/** Stage 5: the dark-mode variant's margin, as a share of the logo's height. */
export const DARK_EDGE_PAD: number;
export const DARK_EDGE_COLOUR: string;
export function lightEdge(img: Picture): Picture;
