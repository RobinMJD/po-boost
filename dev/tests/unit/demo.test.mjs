// The demo (1.64) reads every fixture of its copy of Talentia from the package before it starts (lib/demo/engine.js),
// by the names lib/demo/fixtures.js lists: the list must be the folder's.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { FIXTURE_NAMES } from '../../../extension/lib/demo/fixtures.js';
import { demoOrders, DEMO_TEMPLATES } from '../../../extension/lib/demo/scenario.js';
import '../../mock-talentia/fixtures.mjs';
import { createState, handle } from '../../../extension/lib/demo/talentia.js';

describe('demo', () => {
  it('lists every fixture of its copy of Talentia, and only those', () => {
    assert.deepEqual([...FIXTURE_NAMES], readdirSync(new URL('../../../extension/lib/demo/fixtures/', import.meta.url)).sort());
  });

  it('starts with purchase orders in every stage and templates, dated from today', () => {
    const orders = demoOrders(new Date(2027, 2, 15));
    assert.deepEqual([...new Set(orders.map((o) => o.statusEngagement))].sort(), ['2', '3', '8']);
    assert.ok(orders.some((o) => o.vdoc), 'one with its approvals');
    assert.ok(orders.some((o) => o.texts?.length), 'one with a shared note');
    assert.ok(DEMO_TEMPLATES.length >= 2);
  });

  it('dates nothing after today, last month a February too (1.64.1)', () => {
    const orders = demoOrders(new Date(2027, 2, 1));
    const days = orders.flatMap((o) => [o.dateEngagement, o.dateValidation, o.dateReception, o.dateSolde]).filter(Boolean);
    assert.ok(days.every((d) => d <= '2027-03-01'), days.join(' '));
    assert.equal(orders.find((o) => o.numeroEngagement === '95970').dateReception, '2027-02-28', 'its 30th: the month\'s last day');
  });

  it('has POs received in full and closed POs this year and last, for the Finance pages (1.65)', () => {
    const orders = demoOrders(new Date(2026, 11, 8));
    const year = (o) => o.dateEngagement.slice(0, 4);
    const inFull = orders.filter((o) => o.statusEngagement === '3' && o.isSolde !== 'true');
    const closed = orders.filter((o) => o.isSolde === 'true');
    assert.deepEqual([[...new Set(inFull.map(year))].sort(), [...new Set(closed.map(year))].sort()], [['2025', '2026'], ['2025', '2026']]);
    assert.ok(closed.some((o) => o.montantReception < o.montantEngage), 'one closed with something left to receive');
  });

  it('keeps no log of the requests when asked not to (the demo, 1.64.1)', async () => {
    const get = async (state) => handle(state, { method: 'GET', url: '/talentiafinance/dashboard.login.jsp', headers: {}, body: new Uint8Array(0), origin: 'https://demo.example' },
      { writeHead() {}, end() {}, destroy() {} }, null);
    const logged = createState({});
    const quiet = createState({}, { log: false });
    await get(logged);
    await get(quiet);
    assert.deepEqual([logged.requests.length, quiet.requests.length], [1, 0]);
  });
});
