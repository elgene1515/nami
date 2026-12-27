// Makes every logo and icon file of Nami from one picture, with Node only (no
// package, no network). Run from the Nami folder:
//   npm run icons -w apps/mobile                          remake all from apps/web/public/nami-original.png
//   npm run icons -w apps/mobile -- C:\path\to\logo.png   a new picture: first kept, untouched, as nami-original.png
//
// The picture: a PNG with the logo on a white (or see-through) background.
// The white around the logo is taken away (only white reached from the
// picture's edges, so white inside the logo's outlines stays), faint stray
// marks on their own are dropped, the edges are softened and the empty
// margins trimmed (logo-image.mjs). Then it writes:
//   apps/web/public/nami.png              the logo, see-through, full size (web header and sign-in page)
//   apps/web/public/nami-dark.png         stage 5: the same logo with a faint light outer edge, for dark mode
//   apps/web/public/favicon-32.png        browser tab, see-through
//   apps/web/public/favicon-64.png        browser tab (sharp screens), see-through
//   apps/web/public/apple-touch-icon.png  180 px, "Add to Home Screen" on iPhone (solid: iOS turns see-through black)
//   apps/mobile/assets/logo.png           the logo for the phone's sign-in screen, see-through
//   apps/mobile/assets/logo-dark.png      stage 5: the same with the faint light outer edge, for dark mode
//   apps/mobile/assets/icon.png           1024 px, the app icon, solid background
//   apps/mobile/assets/adaptive-icon.png  1024 px, Android's adaptive icon foreground, see-through,
//                                         the logo inside the safe circle (app.json gives the background colour)
//   apps/mobile/assets/splash-icon.png    1024 px, for a splash screen, see-through (README "The logo")
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICON_BACKGROUND, decodePng, encodePng, lightEdge, place, removeWhiteBackground, resize, trim } from './logo-image.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ORIGINAL = join(ROOT, 'apps/web/public/nami-original.png');

function write(rel, img) {
  const file = join(ROOT, rel);
  mkdirSync(dirname(file), { recursive: true });
  const bytes = encodePng(img);
  writeFileSync(file, bytes);
  console.log(`wrote ${rel} (${img.width} x ${img.height}, ${bytes.length} bytes)`);
}

const given = process.argv[2];
// npm runs this script inside apps/mobile; a relative path counts from the folder the command was typed in.
const from = given ? resolve(process.env.INIT_CWD ?? process.cwd(), given) : ORIGINAL;
if (!existsSync(from)) {
  throw new Error(
    given
      ? `no picture at ${from}`
      : 'No logo picture: put it at apps/web/public/nami-original.png, or run: npm run icons -w apps/mobile -- C:\\path\\to\\logo.png',
  );
}

// The whole picture is processed first: if anything fails, nothing is replaced.
const source = decodePng(readFileSync(from));
const { image, dropped, alreadyTransparent } = removeWhiteBackground(source);
const logo = trim(image);
console.log(`picture ${source.width} x ${source.height}; ${alreadyTransparent ? 'already see-through' : 'white background taken away'}; logo ${logo.width} x ${logo.height}`);
for (const d of dropped) console.log(`  dropped a stray mark: x ${d.x0}-${d.x1}, y ${d.y0}-${d.y1} (${d.pixels} pixels)`);
if (from.toLowerCase() !== resolve(ORIGINAL).toLowerCase()) {
  copyFileSync(from, ORIGINAL);
  console.log('kept the new picture, untouched, as apps/web/public/nami-original.png');
}

/** The logo at this height, keeping its shape. */
const atHeight = (h) => (logo.height <= h ? logo : resize(logo, Math.max(1, Math.round((logo.width * h) / logo.height)), h));

write('apps/web/public/nami.png', logo);
write('apps/web/public/nami-dark.png', lightEdge(logo));
write('apps/web/public/favicon-32.png', place(logo, 32, { fraction: 1 }));
write('apps/web/public/favicon-64.png', place(logo, 64, { fraction: 1 }));
write('apps/web/public/apple-touch-icon.png', place(logo, 180, { fraction: 0.8, background: ICON_BACKGROUND }));
write('apps/mobile/assets/logo.png', atHeight(256));
write('apps/mobile/assets/logo-dark.png', lightEdge(atHeight(256)));
write('apps/mobile/assets/icon.png', place(logo, 1024, { fraction: 0.8, background: ICON_BACKGROUND }));
// Android shows the middle 72 of an adaptive icon's 108 units, and keeps a circle of 66 units safe from any mask.
write('apps/mobile/assets/adaptive-icon.png', place(logo, 1024, { fraction: 66 / 108, fit: 'circle' }));
write('apps/mobile/assets/splash-icon.png', place(logo, 1024, { fraction: 0.9 }));
