// The PO Boost logo, in Talentia's colours (deep purple #25135F / violet #41298E, magenta #BB006A, teal #00BAB7, from
// Talentia's own 2021 theme): writes extension/icons/logo.svg (used by the app) and renders the toolbar PNG icons from
// it with the cached Chrome for Testing. 16 px drops the sparkle and thickens the check, so it stays crisp.
// Usage: node dev/scripts/make-icons.mjs
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launchChromium } from './chromium.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../extension/icons');

export const logoSvg = ({ size = 64, small = false } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">
  <title>PO Boost</title>
  <defs>
    <linearGradient id="ep-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b30a6"/><stop offset="1" stop-color="#25135f"/></linearGradient>
    <linearGradient id="ep-check" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d81b8c"/><stop offset="1" stop-color="#bb006a"/></linearGradient>
  </defs>
  <rect x="2" y="2" width="60" height="60" rx="18" fill="url(#ep-bg)"/>
  <rect x="2.5" y="2.5" width="59" height="59" rx="17.5" fill="none" stroke="#fff" stroke-opacity=".08"/>${small ? '' : `
  <path d="M44.5 8.5 46.9 14.6 53 17l-6.1 2.4-2.4 6.1-2.4-6.1L36 17l6.1-2.4z" fill="#00bab7"/>`}
  <path d="M15 19.5a4 4 0 0 1 4-4h14l9.5 9.5V47a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4z" fill="#fff"/>
  <path d="M33 15.5V22a3 3 0 0 0 3 3h6.5" fill="#ddd4f5"/>
  <path d="m21.5 37.5 5.5 5.5 11-12" fill="none" stroke="url(#ep-check)" stroke-width="${small ? 6.5 : 4.8}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await writeFile(path.join(out, 'logo.svg'), logoSvg());
  console.log('logo.svg');
  const browser = await launchChromium();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${logoSvg({ size, small: size <= 16 })}</body></html>`);
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    await writeFile(path.join(out, `icon${size}.png`), png);
    console.log(`icon${size}.png`);
  }
  await browser.close();
}
