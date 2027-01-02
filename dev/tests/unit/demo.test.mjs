// The demo (1.64) reads every fixture of its copy of Talentia from the package before it starts (lib/demo/engine.js),
// by the names lib/demo/fixtures.js lists: the list must be the folder's.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { FIXTURE_NAMES } from '../../../extension/lib/demo/fixtures.js';
import { demoOrders, DEMO_TEMPLATES } from '../../../extension/lib/demo/scenario.js';
import { withDemoBudgetLines, demoBudgets, followDemoBook } from '../../../extension/lib/demo/budget-lines.js';
import { bookEngine, bookView, bookOf, linksOf } from '../../../extension/lib/budget-book.js';
import { poLinesOf, lineRefOf } from '../../../extension/lib/budget-ledger.js';
import { factsOf, fiscalYear } from '../../../extension/lib/insights.js';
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

  // Budget amounts are by fiscal year (1.93): POs dated back from today fell in last year's at the start of each.
  it('has a budget over and one near its limit on any day, whatever month the fiscal year starts (1.101.1)', () => {
    const ref = lineRefOf({ budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true } } });
    const days = ['2027-01-01', '2027-01-15', '2027-06-15', '2027-12-31', '2027-04-01', '2027-10-01'];
    for (const iso of days) {
      for (const fyStart of [1, 4, 10]) {
        const now = new Date(`${iso}T10:00:00`);
        const specs = withDemoBudgetLines(demoOrders(now), { now });
        const kept = demoBudgets(specs, { company: '999001', now: now.getTime(), fyStart });
        const facts = specs.map((s) => factsOf({ company: s.fkSociete || '999001', number: s.numeroEngagement, status: s.statusEngagement,
          amount: s.montantEngage, received: s.montantReception, date: s.dateEngagement, closed: s.isSolde === 'true' }));
        const engine = bookEngine({ book: bookOf(kept.book), links: linksOf(kept.links), poLines: poLinesOf(kept.poLines), ref, fyStart });
        const { totals } = bookView(engine, facts, { fy: fiscalYear(iso, fyStart).first, today: iso });
        const seen = `${iso}, fiscal year from month ${fyStart}: ${JSON.stringify(totals)}`;
        assert.ok(totals.ordered > 100000 && totals.over >= 1 && totals.alert >= 1, seen);
      }
    }
  });

  // The start is a Settings choice, also changed during the demo (1.101.1).
  it('moves its sample budget lines to another fiscal year start, never a line the user changed, added or deleted', () => {
    const now = new Date('2027-01-02T10:00:00');
    const specs = withDemoBudgetLines(demoOrders(now), { now });
    const of = (fyStart) => demoBudgets(specs, { company: '999001', now: now.getTime(), fyStart }).book;
    const kept = structuredClone(of(1));
    kept.lines[0] = { ...kept.lines[0], name: 'Renamed by the user', at: now.getTime() + 1 };
    kept.lines.splice(1, 1);
    kept.lines.push({ ...kept.lines[1], id: 'BL-00099', at: now.getTime() + 2 });
    const moved = followDemoBook(kept, of(1), of(4));
    assert.deepEqual(moved.lines.map((l) => [l.id, Object.keys(l.years).sort().at(-1) || '']),
      [['BL-00002', '2027'], ['BL-00011', '2026'], ['BL-00019', '2026'], ['BL-00023', '2026'], ['BL-00031', ''], ['BL-00099', '2027']]);
    assert.equal(moved.lines[0].name, 'Renamed by the user');
    assert.equal(followDemoBook(moved, of(4), of(4)), null);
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
