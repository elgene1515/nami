// The logo pictures (stage 4 polish): the user's picture with its white
// background taken away (scripts/logo-image.mjs), and the icon files that
// "npm run icons -w apps/mobile" made from it. Files only: no device, no build.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { DARK_EDGE_PAD, ICON_BACKGROUND, decodePng, encodePng, lightEdge, place, removeWhiteBackground, trim, type Picture } from '../scripts/logo-image.mjs';

const ROOT = join(__dirname, '..', '..', '..');
const read = (rel: string) => decodePng(readFileSync(join(ROOT, rel)));
const px = (img: Picture, x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

/** A white picture to draw on. */
function canvas(w: number) {
  const data = new Uint8Array(w * w * 4).fill(255);
  const set = (x: number, y: number, rgb: readonly number[]) => data.set([...rgb, 255], (y * w + x) * 4);
  return { img: { width: w, height: w, data } as Picture, set };
}

/**
 * 40 x 40 on white: a black ring (white inside) with a grey anti-aliased rim,
 * a small black dot and a mid-grey block apart from it (real parts of a
 * logo), and two faint stray marks.
 */
function sample(): Picture {
  const { img, set } = canvas(40);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const d = Math.hypot(x + 0.5 - 20, y + 0.5 - 20);
      if (d >= 10 && d < 13) set(x, y, [0, 0, 0]);
      else if (d >= 13 && d < 14) set(x, y, [128, 128, 128]);
    }
  }
  for (let y = 2; y < 7; y++) for (let x = 2; x < 7; x++) set(x, y, [0, 0, 0]); // dot: 25 px, black
  for (let y = 31; y < 38; y++) for (let x = 31; x < 38; x++) set(x, y, [150, 150, 150]); // block: 49 px, mid-grey
  for (let y = 34; y < 37; y++) for (let x = 2; x < 7; x++) set(x, y, [230, 230, 230]); // faint mark
  for (let y = 2; y < 6; y++) for (let x = 33; x < 38; x++) set(x, y, [150, 150, 150]); // small grey speck, 20 px
  return img;
}

/**
 * 24 x 24 on white: a teal square and a pale yellow square with no outline,
 * and a 1 px black outline with a white pixel inside that touches the
 * background only corner to corner.
 */
function noOutlines(): Picture {
  const { img, set } = canvas(24);
  for (let y = 3; y < 10; y++) for (let x = 3; x < 10; x++) set(x, y, [20, 160, 150]);
  for (let y = 3; y < 10; y++) for (let x = 14; x < 21; x++) set(x, y, [255, 240, 180]);
  for (let x = 2; x < 22; x++) set(x, 14, [0, 0, 0]);
  for (const [x, y] of [[12, 15], [12, 16], [11, 17], [13, 17], [12, 18]] as const) set(x, y, [0, 0, 0]);
  return img;
}

describe('taking the white background away', () => {
  const { image, dropped, alreadyTransparent } = removeWhiteBackground(sample());

  it('removes the white around the logo, keeps the white inside its outline', () => {
    expect(alreadyTransparent).toBe(false);
    expect(px(image, 0, 0)[3]).toBe(0);
    expect(px(image, 39, 0)[3]).toBe(0);
    expect(px(image, 20, 20)).toEqual([255, 255, 255, 255]); // inside the ring
    expect(px(image, 20, 8)).toEqual([0, 0, 0, 255]); // the ring
    expect(px(image, 4, 4)).toEqual([0, 0, 0, 255]); // the dot
  });

  it('gives the anti-aliased rim a soft alpha in the outline colour (no white halo)', () => {
    const rim = px(image, 20, 6); // 13.5 px from the centre: the grey rim
    expect(rim[3]).toBeGreaterThan(100);
    expect(rim[3]).toBeLessThan(160);
    expect(Math.max(rim[0]!, rim[1]!, rim[2]!)).toBeLessThan(10);
    for (let i = 0; i < image.width * image.height; i++) {
      const a = image.data[i * 4 + 3]!;
      if (a > 0 && a < 255) expect(Math.min(image.data[i * 4]!, image.data[i * 4 + 1]!, image.data[i * 4 + 2]!)).toBeLessThanOrEqual(128);
    }
  });

  it('drops faint marks and specks, keeps a real mid-grey part', () => {
    for (const [x, y] of [[4, 35], [35, 3]] as const) expect(px(image, x, y)[3]).toBe(0);
    expect(dropped).toEqual([
      { x0: 33, y0: 2, x1: 37, y1: 5, pixels: 20 },
      { x0: 2, y0: 34, x1: 6, y1: 36, pixels: 15 },
    ]);
    expect(px(image, 34, 34)).toEqual([150, 150, 150, 255]);
    expect(px(image, 31, 31)).toEqual([150, 150, 150, 255]); // its edge stays solid
  });

  it('keeps solid and pale colours solid, and never punches a hole inside a thin outline', () => {
    const out = removeWhiteBackground(noOutlines()).image;
    expect(px(out, 3, 3)).toEqual([20, 160, 150, 255]); // teal edge, no outline
    expect(px(out, 6, 6)).toEqual([20, 160, 150, 255]);
    expect(px(out, 14, 3)).toEqual([255, 240, 180, 255]); // pale yellow edge, no outline
    expect(px(out, 17, 6)).toEqual([255, 240, 180, 255]);
    expect(px(out, 12, 17)).toEqual([255, 255, 255, 255]); // white inside the 1 px outline
    expect(px(out, 0, 0)[3]).toBe(0);
    expect(px(out, 11, 12)[3]).toBe(0);
  });

  it('trims to the logo, and leaves a picture that is already see-through as it is', () => {
    const t = trim(image);
    expect([t.width, t.height]).toEqual([36, 36]); // from the dot (x, y 2) to the block (x, y 37)
    const clear = removeWhiteBackground(t);
    expect(clear.alreadyTransparent).toBe(true);
    expect(clear.image.data).toEqual(t.data);
  });

  it('the adaptive icon keeps every visible pixel inside the safe circle', () => {
    const icon = place(trim(image), 200, { fraction: 0.6, fit: 'circle' });
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        if (px(icon, x, y)[3]! >= 8) expect(Math.hypot(x + 0.5 - 100, y + 0.5 - 100)).toBeLessThanOrEqual(61);
      }
    }
  });
});

/** PNG bytes by hand (the reader does not check CRCs, so they are left at zero). */
function pngBytes(ihdr: number[], row: number[], trns: number[]): Uint8Array {
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, 'ascii');
    return Buffer.concat([head, Buffer.from(body), Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.from(ihdr)),
    chunk('tRNS', Buffer.from(trns)),
    chunk('IDAT', deflateSync(Buffer.from([0, ...row]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('PNG files', () => {
  it('read back exactly as written', () => {
    const { image } = removeWhiteBackground(sample());
    expect(decodePng(encodePng(image))).toEqual(image);
  });

  it('honour a see-through colour key in 16-bit RGB and 4-bit grey pictures', () => {
    const rgb16 = decodePng(pngBytes([0, 0, 0, 2, 0, 0, 0, 1, 16, 2, 0, 0, 0], [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xff, 0xff, 0, 0, 0, 0], [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc]));
    expect(rgb16.data[3]).toBe(0);
    expect([...rgb16.data.subarray(4, 8)]).toEqual([255, 0, 0, 255]);
    const grey4 = decodePng(pngBytes([0, 0, 0, 2, 0, 0, 0, 1, 4, 0, 0, 0, 0], [0x3f], [0x00, 0x03]));
    expect(grey4.data[3]).toBe(0);
    expect([...grey4.data.subarray(4, 8)]).toEqual([255, 255, 255, 255]);
  });
});

describe('the logo files', () => {
  const logo = read('apps/web/public/nami.png');

  it('keep the user picture untouched, and nami.png is made from it as it is now', () => {
    expect(existsSync(join(ROOT, 'apps/web/public/nami-original.png'))).toBe(true);
    const fresh = trim(removeWhiteBackground(read('apps/web/public/nami-original.png')).image);
    expect([logo.width, logo.height]).toEqual([fresh.width, fresh.height]);
    expect(Buffer.from(logo.data).equals(Buffer.from(fresh.data))).toBe(true);
  });

  it('nami.png is see-through around the logo, with no light edge pixels (no halo)', () => {
    let clear = 0;
    for (let i = 0; i < logo.width * logo.height; i++) {
      const a = logo.data[i * 4 + 3]!;
      if (a === 0) clear++;
      else if (a < 255) expect(Math.min(logo.data[i * 4]!, logo.data[i * 4 + 1]!, logo.data[i * 4 + 2]!)).toBeLessThanOrEqual(128);
    }
    expect(clear / (logo.width * logo.height)).toBeGreaterThan(0.1);
  });

  it('icons: the right sizes; solid where a phone needs it, see-through elsewhere', () => {
    const bg = [1, 3, 5].map((i) => parseInt(ICON_BACKGROUND.slice(i, i + 2), 16));
    const icon = read('apps/mobile/assets/icon.png');
    expect([icon.width, icon.height]).toEqual([1024, 1024]);
    expect(px(icon, 0, 0)).toEqual([...bg, 255]);
    const touch = read('apps/web/public/apple-touch-icon.png');
    expect([touch.width, touch.height]).toEqual([180, 180]);
    for (let i = 0; i < 180 * 180; i++) expect(touch.data[i * 4 + 3]).toBe(255);
    for (const [file, size] of [['apps/web/public/favicon-32.png', 32], ['apps/web/public/favicon-64.png', 64], ['apps/mobile/assets/splash-icon.png', 1024]] as const) {
      const img = read(file);
      expect([img.width, img.height]).toEqual([size, size]);
      expect(px(img, 0, 0)[3]).toBe(0);
    }
    expect(read('apps/mobile/assets/logo.png').height).toBe(Math.min(256, logo.height));
  });

  it("the adaptive icon foreground stays inside Android's safe circle", () => {
    const fg = read('apps/mobile/assets/adaptive-icon.png');
    expect([fg.width, fg.height]).toEqual([1024, 1024]);
    const r = (1024 * 66) / 108 / 2 + 1;
    let visible = 0;
    for (let y = 0; y < 1024; y++) {
      for (let x = 0; x < 1024; x++) {
        if (fg.data[(y * 1024 + x) * 4 + 3]! < 8) continue;
        visible++;
        expect(Math.hypot(x + 0.5 - 512, y + 0.5 - 512)).toBeLessThanOrEqual(r);
      }
    }
    expect(visible).toBeGreaterThan(10_000);
  });
});

describe('the dark-mode logo (stage 5)', () => {
  /** A see-through 30 x 30 picture: an opaque teal ring with a see-through hole in the middle. */
  function ring(): Picture {
    const data = new Uint8Array(30 * 30 * 4);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 30; x++) {
        const d = Math.hypot(x + 0.5 - 15, y + 0.5 - 15);
        if (d >= 6 && d < 12) data.set([20, 160, 150, 255], (y * 30 + x) * 4);
      }
    }
    return { width: 30, height: 30, data };
  }

  it('adds a faint light edge outside only: the logo pixels stay as they are, holes inside get no glow', () => {
    const src = ring();
    const out = lightEdge(src);
    const pad = Math.max(2, Math.round(30 * DARK_EDGE_PAD));
    expect([out.width, out.height]).toEqual([30 + 2 * pad, 30 + 2 * pad]);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 30; x++) {
        const before = px(src, x, y);
        if (before[3] === 255) expect(px(out, x + pad, y + pad)).toEqual(before);
      }
    }
    // The hole in the middle stays see-through; right outside the ring there is a faint light glow.
    expect(px(out, 15 + pad, 15 + pad)[3]).toBe(0);
    const glow = px(out, 15 + pad, 2 + pad);
    expect(glow[3]).toBeGreaterThan(0);
    expect(glow[3]).toBeLessThanOrEqual(Math.round(0.55 * 255));
    expect(glow.slice(0, 3)).toEqual([0xe5, 0xec, 0xef]);
    // Far corners stay see-through.
    expect(px(out, 0, 0)[3]).toBe(0);
  });

  it('the dark files are made from the light ones, and the apps use the same margin', () => {
    for (const [light, dark] of [
      ['apps/web/public/nami.png', 'apps/web/public/nami-dark.png'],
      ['apps/mobile/assets/logo.png', 'apps/mobile/assets/logo-dark.png'],
    ] as const) {
      const l = read(light);
      const fresh = encodePng(lightEdge(l));
      expect(Buffer.compare(fresh, readFileSync(join(ROOT, dark)))).toBe(0);
    }
    for (const file of ['apps/web/src/logo.tsx', 'apps/mobile/src/ui/logo.tsx']) {
      const m = /export const DARK_EDGE_PAD = ([0-9.]+);/.exec(readFileSync(join(ROOT, file), 'utf8'));
      expect(Number(m?.[1]), file).toBe(DARK_EDGE_PAD);
    }
  });
});
