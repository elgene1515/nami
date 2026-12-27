// Picture helpers for Nami's logo (stage 4 polish), with Node only (zlib): read
// and write PNG files, take the white background away, trim, resize, and place
// the logo on an icon. make-icons.mjs uses them; apps/mobile/test/logo.test.ts
// tests them. A picture is { width, height, data }: RGBA, 8 bits, not
// premultiplied.
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * Behind the logo where an icon cannot be see-through (the phone app icon, the
 * Android adaptive icon, the iPhone home-screen icon): Nami's colour token
 * LIGHT.accentSoft (packages/shared/src/design.ts).
 */
export const ICON_BACKGROUND = '#e3f3f1';

/** Near-white: min(r, g, b) at or above this, reached from the picture's edge, is the background. */
const WHITE = 235;
/** Pieces apart from the logo: smaller ones always go (specks). */
const PIECE_MIN_PIXELS = 24;
/** A piece whose darkest pixel is lighter than this is a faint stray mark and goes. */
const PIECE_FAINT = 200;
/** A piece with a pixel this dark stays (a dot, a letter) ... */
const PIECE_DARK = 100;
/** ... and so does a lighter one at least this share of the logo's size (a grey caption, a pale shape). */
const PIECE_SHARE = 0.02;

// ---- PNG ------------------------------------------------------------------------

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Reads a PNG (all colour types; 1 to 16 bits; not interlaced) into RGBA. */
export function decodePng(buf) {
  buf = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new Error('not a PNG file');
  let pos = 8;
  let w = 0;
  let h = 0;
  let depth = 0;
  let type = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      depth = body[8];
      type = body[9];
      interlace = body[12];
    } else if (kind === 'PLTE') palette = body;
    else if (kind === 'tRNS') trns = body;
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!w || !h || !channels) throw new Error(`unsupported PNG (colour type ${type})`);
  if (interlace) throw new Error('interlaced PNG: save the picture again without interlacing');
  const depths = type === 3 ? [1, 2, 4, 8] : type === 0 ? [1, 2, 4, 8, 16] : [8, 16];
  if (!depths.includes(depth)) throw new Error(`unsupported PNG bit depth ${depth}`);
  if (type === 3 && !palette) throw new Error('broken PNG (no palette)');
  if (w * h > 40_000_000) throw new Error('picture too large');

  const bitsPerPixel = channels * depth;
  const bpp = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((w * bitsPerPixel) / 8);
  const raw = inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * h) throw new Error('PNG data is cut short');
  const lines = Buffer.alloc(stride * h);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = lines.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      else if (filter !== 0) throw new Error(`broken PNG (filter ${filter})`);
      out[i] = v & 255;
    }
    prev = out;
  }

  /** One channel of one pixel as stored: 0 .. 2^depth - 1 (a palette index for colour type 3). */
  const stored = (y, x, ch) => {
    const row = y * stride;
    if (depth === 8) return lines[row + x * channels + ch];
    if (depth === 16) return lines.readUInt16BE(row + (x * channels + ch) * 2);
    const bit = (x * channels + ch) * depth;
    return (lines[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
  };
  const top = 2 ** depth - 1;
  const to8 = (v) => (depth === 8 ? v : Math.round((v * 255) / top));
  // tRNS for grey or RGB: the one stored value (at the picture's own depth) that is see-through.
  const key = type === 0 && trns?.length >= 2 ? [trns.readUInt16BE(0)] : type === 2 && trns?.length >= 6 ? [trns.readUInt16BE(0), trns.readUInt16BE(2), trns.readUInt16BE(4)] : null;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (type === 3) {
        const i = stored(y, x, 0);
        data[o] = palette[i * 3] ?? 0;
        data[o + 1] = palette[i * 3 + 1] ?? 0;
        data[o + 2] = palette[i * 3 + 2] ?? 0;
        data[o + 3] = trns && i < trns.length ? trns[i] : 255;
      } else if (type === 0 || type === 4) {
        const g = stored(y, x, 0);
        data[o] = data[o + 1] = data[o + 2] = to8(g);
        data[o + 3] = type === 4 ? to8(stored(y, x, 1)) : key && g === key[0] ? 0 : 255;
      } else {
        const r = stored(y, x, 0);
        const g = stored(y, x, 1);
        const b = stored(y, x, 2);
        data[o] = to8(r);
        data[o + 1] = to8(g);
        data[o + 2] = to8(b);
        data[o + 3] = type === 6 ? to8(stored(y, x, 3)) : key && r === key[0] && g === key[1] && b === key[2] ? 0 : 255;
      }
    }
  }
  return { width: w, height: h, data };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** Writes RGBA as a PNG file's bytes (Paeth filter on every row). */
export function encodePng(img) {
  const { width: w, height: h, data } = img;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    raw[o] = 4;
    for (let i = 0; i < stride; i++) {
      const v = data[y * stride + i];
      const a = i >= 4 ? data[y * stride + i - 4] : 0;
      const b = y > 0 ? data[(y - 1) * stride + i] : 0;
      const c = i >= 4 && y > 0 ? data[(y - 1) * stride + i - 4] : 0;
      raw[o + 1 + i] = (v - paeth(a, b, c)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bits per channel
  ihdr[9] = 6; // RGBA
  return Buffer.concat([Buffer.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- background ---------------------------------------------------------------------

/**
 * Takes the white background away. Only white that touches the picture's edge
 * goes (a flood from the edges), so white inside the logo's outlines stays.
 * Pieces apart from the logo that are small or only faint (stray marks) go
 * too. On the logo's edge the colour is un-mixed from white, which leaves a
 * soft edge and no white halo. A picture that is already see-through (a
 * quarter or more of its border) is returned as it is.
 */
export function removeWhiteBackground(img) {
  const { width: w, height: h, data: src } = img;
  const n = w * h;
  // Already see-through: a quarter or more of the border is (a picture on white has none).
  let border = 0;
  let clear = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (y > 0 && y < h - 1 && x > 0 && x < w - 1) continue;
      border++;
      if (src[(y * w + x) * 4 + 3] < 16) clear++;
    }
  }
  if (clear * 4 >= border) return { image: { width: w, height: h, data: src.slice() }, dropped: [], alreadyTransparent: true };

  // The picture on white (a see-through pixel counts as white), and how far each pixel is from white.
  const rgb = new Uint8Array(n * 3);
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = src[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round(src[i * 4 + c] * a + 255 * (1 - a));
    m[i] = Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]);
  }

  // 1. The background: near-white pixels reached from the edges (4 ways, so it cannot slip between two diagonal outline pixels).
  const bg = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const flood = (i) => {
    if (!bg[i] && m[i] >= WHITE) {
      bg[i] = 1;
      stack[sp++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    flood(x);
    flood((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    flood(y * w);
    flood(y * w + w - 1);
  }
  while (sp) {
    const i = stack[--sp];
    const x = i % w;
    if (x > 0) flood(i - 1);
    if (x < w - 1) flood(i + 1);
    if (i >= w) flood(i - w);
    if (i < n - w) flood(i + w);
  }

  // 2. The pieces that are left (8 ways). The biggest is the logo.
  const label = new Int32Array(n).fill(-1);
  const pieces = [];
  for (let s = 0; s < n; s++) {
    if (bg[s] || label[s] >= 0) continue;
    const piece = { pixels: 0, darkest: 255, x0: w, y0: h, x1: 0, y1: 0 };
    label[s] = pieces.length;
    stack[sp++] = s;
    while (sp) {
      const i = stack[--sp];
      const x = i % w;
      const y = (i - x) / w;
      piece.pixels++;
      piece.darkest = Math.min(piece.darkest, m[i]);
      piece.x0 = Math.min(piece.x0, x);
      piece.y0 = Math.min(piece.y0, y);
      piece.x1 = Math.max(piece.x1, x);
      piece.y1 = Math.max(piece.y1, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!bg[j] && label[j] < 0) {
            label[j] = pieces.length;
            stack[sp++] = j;
          }
        }
      }
    }
    pieces.push(piece);
  }
  const biggest = pieces.reduce((best, p) => Math.max(best, p.pixels), 0);
  const keep = pieces.map(
    (p) =>
      p.pixels === biggest ||
      (p.pixels >= PIECE_MIN_PIXELS && p.darkest <= PIECE_FAINT && (p.darkest <= PIECE_DARK || p.pixels >= PIECE_SHARE * biggest)),
  );
  const dropped = pieces.filter((_, i) => !keep[i]).map(({ x0, y0, x1, y1, pixels }) => ({ x0, y0, x1, y1, pixels }));
  const isLogo = (i) => !bg[i] && keep[label[i]];
  /** Whether a pixel within `r` of (x, y) is (or is not) part of the logo. */
  const near = (x, y, r, logo) => {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && isLogo(ny * w + nx) === logo) return true;
      }
    }
    return false;
  };

  // 3. Away from the logo's edge: background and dropped pieces go, the logo stays as it is.
  //    The edge is the background within 2 px of the logo, and logo pixels within 2 px of the
  //    background that are not near-white (a near-white logo pixel is inside an outline, so it
  //    stays). There each pixel is un-mixed from white against the strongest logo colour within
  //    3 px: a soft alpha, no white left in it, and a solid colour stays solid.
  const out = new Uint8Array(n * 4);
  const keepAsIs = (i, o) => {
    out[o] = rgb[i * 3];
    out[o + 1] = rgb[i * 3 + 1];
    out[o + 2] = rgb[i * 3 + 2];
    out[o + 3] = 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const logo = isLogo(i);
      const edge = logo ? m[i] < WHITE && near(x, y, 2, false) : near(x, y, 2, true);
      if (!edge) {
        if (logo) keepAsIs(i, o);
        continue;
      }
      // F: the logo colour within 3 px that is farthest from white (for a logo pixel, from its own piece).
      let best = 0;
      let f = -1;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!isLogo(j) || (logo && label[j] !== label[i])) continue;
          const d = (255 - rgb[j * 3]) ** 2 + (255 - rgb[j * 3 + 1]) ** 2 + (255 - rgb[j * 3 + 2]) ** 2;
          if (d > best) {
            best = d;
            f = j;
          }
        }
      }
      if (f < 0) {
        if (logo) keepAsIs(i, o);
        continue;
      }
      let a = 0;
      for (let c = 0; c < 3; c++) a += (255 - rgb[i * 3 + c]) * (255 - rgb[f * 3 + c]);
      a = Math.min(1, a / best);
      if (a <= 0) continue;
      for (let c = 0; c < 3; c++) out[o + c] = Math.max(0, Math.min(255, Math.round(255 - (255 - rgb[i * 3 + c]) / a)));
      out[o + 3] = Math.round(a * 255);
    }
  }
  return { image: { width: w, height: h, data: out }, dropped, alreadyTransparent: false };
}

/** Cuts the empty margins away (pixels with alpha below `minAlpha` count as empty). */
export function trim(img, minAlpha = 4) {
  const { width: w, height: h, data } = img;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < minAlpha) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) throw new Error('the picture is empty after taking the background away');
  const tw = x1 - x0 + 1;
  const th = y1 - y0 + 1;
  const out = new Uint8Array(tw * th * 4);
  for (let y = 0; y < th; y++) out.set(data.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1 + 1) * 4), y * tw * 4);
  return { width: tw, height: th, data: out };
}

// ---- size and place -----------------------------------------------------------------

/** Source pixels and weights for each output pixel: area average when shrinking, linear when growing. */
function weights(from, to) {
  const s = from / to;
  const all = [];
  for (let d = 0; d < to; d++) {
    const ws = [];
    if (s >= 1) {
      const a = d * s;
      const b = a + s;
      for (let i = Math.floor(a); i < Math.min(from, Math.ceil(b)); i++) {
        const part = Math.min(b, i + 1) - Math.max(a, i);
        if (part > 0) ws.push([i, part / s]);
      }
    } else {
      const c = (d + 0.5) * s - 0.5;
      const i0 = Math.floor(c);
      const t = c - i0;
      ws.push([Math.max(0, Math.min(from - 1, i0)), 1 - t], [Math.max(0, Math.min(from - 1, i0 + 1)), t]);
    }
    all.push(ws);
  }
  return all;
}

/** A new size (premultiplied, so see-through pixels never darken the edge). */
export function resize(img, width, height) {
  const { width: w, height: h, data } = img;
  const pre = new Float32Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255;
    pre[i * 4] = data[i * 4] * a;
    pre[i * 4 + 1] = data[i * 4 + 1] * a;
    pre[i * 4 + 2] = data[i * 4 + 2] * a;
    pre[i * 4 + 3] = a;
  }
  const wx = weights(w, width);
  const wy = weights(h, height);
  const mid = new Float32Array(width * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < width; x++) {
      for (const [sx, k] of wx[x]) for (let c = 0; c < 4; c++) mid[(y * width + x) * 4 + c] += pre[(y * w + sx) * 4 + c] * k;
    }
  }
  const out = new Uint8Array(width * height * 4);
  const acc = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      acc.fill(0);
      for (const [sy, k] of wy[y]) for (let c = 0; c < 4; c++) acc[c] += mid[(sy * width + x) * 4 + c] * k;
      const a = Math.min(1, acc[3]);
      const o = (y * width + x) * 4;
      if (a <= 0) continue;
      for (let c = 0; c < 3; c++) out[o + c] = Math.max(0, Math.min(255, Math.round(acc[c] / a)));
      out[o + 3] = Math.round(a * 255);
    }
  }
  return { width, height, data: out };
}

const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Draws `top` over `bottom` at (ox, oy), in place. */
function drawOver(bottom, top, ox, oy) {
  for (let y = 0; y < top.height; y++) {
    for (let x = 0; x < top.width; x++) {
      const t = (y * top.width + x) * 4;
      const ta = top.data[t + 3] / 255;
      if (ta <= 0) continue;
      const b = ((oy + y) * bottom.width + ox + x) * 4;
      const ba = bottom.data[b + 3] / 255;
      const a = ta + ba * (1 - ta);
      for (let c = 0; c < 3; c++) bottom.data[b + c] = Math.round((top.data[t + c] * ta + bottom.data[b + c] * ba * (1 - ta)) / a);
      bottom.data[b + 3] = Math.round(a * 255);
    }
  }
}

/**
 * The (trimmed) logo centred on a square of `size` pixels.
 * - fit "box": the logo's longer side is `fraction` of the square;
 * - fit "circle": every visible pixel lies inside a centred circle whose
 *   diameter is `fraction` of the square (Android's adaptive icon safe zone).
 * `background` "#rrggbb" fills the square; null leaves it see-through.
 */
export function place(img, size, { fraction, fit = 'box', background = null }) {
  let scale = (fraction * size) / Math.max(img.width, img.height);
  if (fit === 'circle') {
    let r2 = 0;
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        if (img.data[(y * img.width + x) * 4 + 3] < 8) continue;
        // The pixel's far corner from the centre.
        const dx = Math.abs(x + 0.5 - img.width / 2) + 0.5;
        const dy = Math.abs(y + 0.5 - img.height / 2) + 0.5;
        r2 = Math.max(r2, dx * dx + dy * dy);
      }
    }
    scale = (fraction * size) / 2 / Math.sqrt(r2);
  }
  scale = Math.min(scale, size / img.width, size / img.height);
  const lw = Math.max(1, Math.floor(img.width * scale));
  const lh = Math.max(1, Math.floor(img.height * scale));
  const logo = resize(img, lw, lh);
  const out = { width: size, height: size, data: new Uint8Array(size * size * 4) };
  if (background) {
    const [r, g, b] = rgbOf(background);
    for (let i = 0; i < size * size; i++) out.data.set([r, g, b, 255], i * 4);
  }
  drawOver(out, logo, Math.floor((size - lw) / 2), Math.floor((size - lh) / 2));
  return out;
}

/** The picture on a solid colour (for checking it by eye). */
export function onColour(img, background) {
  const out = { width: img.width, height: img.height, data: new Uint8Array(img.width * img.height * 4) };
  const [r, g, b] = rgbOf(background);
  for (let i = 0; i < img.width * img.height; i++) out.data.set([r, g, b, 255], i * 4);
  drawOver(out, img, 0, 0);
  return out;
}

// ---- dark mode (stage 5) ----------------------------------------------------------------

/**
 * The share of the logo's height added around the dark-mode variant on every
 * side, so its light edge is never cut off. The apps grow the picture by the
 * same share and pull it back with negative margins, so the logo itself keeps
 * its place and size (web logo.tsx, phone ui/logo.tsx; test/logo.test.ts
 * checks the three agree).
 */
export const DARK_EDGE_PAD = 0.06;
/** The light edge's colour: Nami's DARK.text token (packages/shared/src/design.ts). */
export const DARK_EDGE_COLOUR = '#e5ecef';
/** How strong the edge is right next to the logo (0 to 1): faint. */
const DARK_EDGE_STRENGTH = 0.55;

/** One pass of a box blur along x (dir 1) or y (dir w), on a float array. */
function boxBlur(src, w, h, r, alongX) {
  const out = new Float32Array(w * h);
  const n = 2 * r + 1;
  if (alongX) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += x >= 0 && x < w ? src[y * w + x] : 0;
      for (let x = 0; x < w; x++) {
        out[y * w + x] = sum / n;
        const add = x + r + 1;
        const drop = x - r;
        if (add < w) sum += src[y * w + add];
        if (drop >= 0) sum -= src[y * w + drop];
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += y >= 0 && y < h ? src[y * w + x] : 0;
      for (let y = 0; y < h; y++) {
        out[y * w + x] = sum / n;
        const add = y + r + 1;
        const drop = y - r;
        if (add < h) sum += src[add * w + x];
        if (drop >= 0) sum -= src[drop * w + x];
      }
    }
  }
  return out;
}

/**
 * Stage 5: the logo for dark mode: the same picture (not redrawn) with a
 * faint light glow along its OUTER edge only, on a margin of DARK_EDGE_PAD
 * times its height on every side. "Outside" is the see-through area reached
 * from the picture's border, so holes inside the logo get no glow. The logo's
 * own pixels are drawn over the glow unchanged.
 */
export function lightEdge(img) {
  const pad = Math.max(2, Math.round(img.height * DARK_EDGE_PAD));
  const w = img.width + 2 * pad;
  const h = img.height + 2 * pad;
  const alpha = new Float32Array(w * h);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) alpha[(y + pad) * w + x + pad] = img.data[(y * img.width + x) * 4 + 3] / 255;
  }
  // Outside: see-through pixels (alpha below a half) connected to the border.
  const outside = new Uint8Array(w * h);
  const stack = [];
  const push = (i) => {
    if (!outside[i] && alpha[i] < 0.5) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) push(x), push((h - 1) * w + x);
  for (let y = 0; y < h; y++) push(y * w), push(y * w + w - 1);
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  // A soft spread of the logo's shape: three box blurs come close to a Gaussian.
  const r = Math.max(1, Math.round(pad / 3));
  let g = alpha;
  for (let k = 0; k < 3; k++) g = boxBlur(boxBlur(g, w, h, r, true), w, h, r, false);
  const out = { width: w, height: h, data: new Uint8Array(w * h * 4) };
  const [cr, cg, cb] = rgbOf(DARK_EDGE_COLOUR);
  for (let i = 0; i < w * h; i++) {
    if (!outside[i]) continue;
    const a = Math.min(1, g[i] * 2) * DARK_EDGE_STRENGTH;
    if (a <= 0) continue;
    out.data.set([cr, cg, cb, Math.round(a * 255)], i * 4);
  }
  drawOver(out, img, pad, pad);
  return out;
}
