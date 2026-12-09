// PO Boost's local icons (1.66): the logo as make-icons.mjs draws it, on amber instead of purple, with a "DEV" corner tag
// where it stays legible (48 and 128 px). Shown when PO Boost is loaded unpacked (developer mode, lib/install.js), so the
// local copy is never taken for the store's. Writes extension/icons/dev/logo.svg (the app's logo then) and renders the
// toolbar PNGs from it with the cached Chrome for Testing.
// Usage: node dev/scripts/dev-icons.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launchChromium } from './chromium.mjs';
import { logoSvg } from './make-icons.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../extension/icons/dev');
// The sizes the corner tag is drawn at: smaller, it would not read.
export const TAGGED = Object.freeze([48, 128]);

export function devLogoSvg({ size = 64, small = false, tag = false } = {}) {
  const svg = logoSvg({ size, small })
    .replace('<title>PO Boost</title>', '<title>PO Boost (local)</title>')
    .replace('stop-color="#4b30a6"', 'stop-color="#f59e0b"')
    .replace('stop-color="#25135f"', 'stop-color="#c2410c"');
  if (!tag) return svg;
  return svg.replace('</svg>', `  <rect x="27" y="41" width="35" height="20" rx="6" fill="#1c1917" stroke="#fff" stroke-width="1.6"/>
  <text x="44.5" y="56" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="14" font-weight="800" letter-spacing=".4" fill="#fff">DEV</text>
</svg>`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await mkdir(out, { recursive: true });
  await writeFile(path.join(out, 'logo.svg'), devLogoSvg());
  console.log('dev/logo.svg');
  const browser = await launchChromium();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${devLogoSvg({ size, small: size <= 16, tag: TAGGED.includes(size) })}</body></html>`);
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    await writeFile(path.join(out, `icon${size}.png`), png);
    console.log(`dev/icon${size}.png`);
  }
  await browser.close();
}
