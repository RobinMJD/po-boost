// The synthetic Talentia fixtures rendered with their sample values (PO #90100, 20/11/2026).
import fs from 'node:fs';

export const SAMPLE = Object.freeze({
  CSRF: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH', SID: '0.1', PO_ID: '90000100', PO_NUMBER: '90100',
  ID_TEMP: '103476', ID_TEMP_ANA: '103477', TODAY_FR: '20/11/2026', TODAY_ISO: '2026-11-20', TODAY_DASH: '20-11-2026',
});

// Talentia's answers are in the test copy of Talentia (extension/lib/demo/fixtures, which the demo ships); the requests
// PO Boost must send, and the answers only the tests read, in dev/fixtures.
const where = (name) => {
  const dev = new URL(`../../fixtures/${name}`, import.meta.url);
  return fs.existsSync(dev) ? dev : new URL(`../../../extension/lib/demo/fixtures/${name}`, import.meta.url);
};

export function loadFixture(name, vars = {}) {
  const text = fs.readFileSync(where(name), 'utf8');
  const values = { ...SAMPLE, ...vars };
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in values ? String(values[k]) : m));
}

export const loadJsonFixture = (name, vars) => JSON.parse(loadFixture(name, vars));

// Field names of an x-www-form-urlencoded body, in order (duplicates kept).
export const formNames = (body) => [...new URLSearchParams(body).keys()];
