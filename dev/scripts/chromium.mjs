// Shared Chromium launcher for dev scripts and e2e tests: playwright-core as pinned in package.json (package-lock.json
// holds its checksum) and the Chrome for Testing build made for that version, never another. Set up once, from
// po-boost/dev: `npm ci`, then `npx playwright-core install chromium` if that build is not on this computer yet.
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

export function chromiumPath() {
  const exe = chromium.executablePath();
  if (!existsSync(exe)) throw new Error(`The Chrome for Testing build of playwright-core is missing (${exe}): run \`npx playwright-core install chromium\` from po-boost/dev.`);
  return exe;
}

export async function launchChromium(options = {}) {
  return chromium.launch({ headless: true, ...options, executablePath: chromiumPath() });
}

export async function launchWithExtension(extensionDir, userDataDir, options = {}) {
  return chromium.launchPersistentContext(userDataDir, {
    headless: true,
    args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
    reducedMotion: 'reduce',
    ...options,
    executablePath: chromiumPath(),
  });
}
