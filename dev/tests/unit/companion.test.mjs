// The companion service (1.69, docs/companion.md): organization settings of format 2, the receipt plan read strictly and
// checked line by line before it fills a receipt in, days from Talentia's amounts, receipts split by line, and the
// snapshot holding only the fields its lists allow (days only: no amounts, no names). Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseOrgSettings, exportOrgSettings, formatOrgSettings, storedOrgSettings, orgOrigins, inCompanionScope, apiBaseOf, demoOrgSettings, DEMO_ORIGIN, DEMO_COMPANION, DEMO_SERVICES,
} from '../../../extension/lib/org-config.js';
import { parsePlan, activePlan, compactPlan, planEndOf, checkPlanItem, planNotFound, planItemsOf, inPlanMonth, manualResultsOf, notFoundReasons, PLAN_LIMITS } from '../../../extension/lib/companion-plan.js';
import { lineBasis, receivedFromAmount, poDays, receiptLineSplits, lineRemainder } from '../../../extension/lib/companion-days.js';
import { snapshotOfPo, snapshotDocument, snapshotProblems, scopedOrders, ownerTag, monthLocked, exportCompanies, exportOrders, exportEstimate, PACE_MS, SNAPSHOT_FIELDS, LINK_FIELDS, posFieldsOf, EXPORT_SCHEMA, LIVE_FALLBACK_SCHEMA } from '../../../extension/lib/companion-snapshot.js';
import { linksForSnapshot, linkCacheOf, pendingOf } from '../../../extension/lib/po-links.js';
import { compact, KEYS } from '../../../extension/lib/store.js';
import { setOrgDefaults, effectiveOf, ownValueOf, withOwnValue, orgDefaultOf } from '../../../extension/lib/org-defaults.js';
import { receiptDueDay, yearEndDayOf, validationDayOf } from '../../../extension/lib/receipt-months.js';
import { financeOf } from '../../../extension/lib/insights.js';

const SAMPLE = readFileSync(new URL('../../../docs/organization-settings.sample.json', import.meta.url), 'utf8');
const PLAN_SAMPLE = readFileSync(new URL('../../../docs/companion-receipt-plan.sample.json', import.meta.url), 'utf8');
const ZERO = '00000000-0000-0000-0000-000000000000';
const minimal = { talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } };
const companion = (over = {}) => ({
  protocol: 1, name: 'Example tracker', url: 'https://tracker.example.com/po-boost', apiBase: '/api/po-boost/v1/',
  auth: { type: 'entra', tenant: ZERO, clientId: ZERO, scope: `api://${ZERO}/tracker/PoBoost.Sync` },
  features: { fileExchange: true, invoicesInSnapshot: false, someLaterFeature: true },
  scope: { companies: ['999001'], suppliers: ['F000001', 'F000002'] }, ...over,
});
const keys = (r) => (r.problems || []).map((p) => p.key);

describe('organization settings, format 2 (companion)', () => {
  it('reads a companion: its origin kept, its API path cleaned, every feature off unless set, unknown ones ignored; exported as read', () => {
    const { settings, problems } = parseOrgSettings({ version: 2, revision: 7, ...minimal, companion: companion() });
    assert.equal(problems, undefined);
    assert.equal(settings.version, 2);
    assert.equal(settings.revision, 7);
    assert.deepEqual(settings.companion, {
      protocol: 1, name: 'Example tracker', url: 'https://tracker.example.com', apiBase: '/api/po-boost/v1',
      features: { fileExchange: true, snapshotPush: false, receiptAcks: false, receiptPlan: false, peopleNames: false, invoicesInSnapshot: false },
      scope: { companies: ['999001'], suppliers: ['F000001', 'F000002'] },
    });
    // No access asked for its site in this version: only Talentia's and VDoc's.
    assert.deepEqual(orgOrigins(settings), ['https://acme.finance.talentiacloud.com']);
    const again = parseOrgSettings(formatOrgSettings(exportOrgSettings(settings)));
    assert.deepEqual(exportOrgSettings(again.settings), exportOrgSettings(settings));
    assert.equal(exportOrgSettings(settings).version, 2);
    assert.deepEqual(storedOrgSettings(settings).companion, settings.companion, 'checked again as stored');
    // Format 1 stays valid, without a companion; exported as format 1.
    const v1 = parseOrgSettings({ version: 1, ...minimal }).settings;
    assert.deepEqual([v1.version, v1.companion, exportOrgSettings(v1).version], [1, undefined, 1]);
    // The documented sample names a service (1.74) rather than a companion.
    const sample = parseOrgSettings(SAMPLE).settings;
    assert.equal(sample.companion, undefined);
    assert.equal(sample.services[0].features.receivePlan, 'allow');
    assert.equal(orgOrigins(sample).length, 2, 'no access asked for a service');
  });

  it('refuses a companion it does not understand, saying where', () => {
    const bad = (c, version = 2) => keys(parseOrgSettings({ version, ...minimal, companion: c }));
    assert.deepEqual(bad(companion(), 1), ['org.err.companionVersion']);
    assert.deepEqual(bad(companion({ protocol: 2 })), ['org.err.companionProtocol']);
    assert.deepEqual(bad(companion({ name: '' })), ['org.err.companionName']);
    for (const url of ['http://tracker.example.com', 'https://user:pw@tracker.example.com', 'https://*.example.com', 'tracker example']) {
      assert.deepEqual(bad(companion({ url })), ['org.err.companionUrl'], url);
    }
    for (const apiBase of ['api/v1', '/api/../admin', '/api/./v1', '/api?x=1', '/api#x', '/api/%2e%2e', '/', '//', '/a\\b', 42]) {
      assert.deepEqual(bad(companion({ apiBase })), ['org.err.companionApi'], String(apiBase));
    }
    assert.equal(apiBaseOf('/api/po-boost/v1/'), '/api/po-boost/v1');
    assert.deepEqual(bad(companion({ features: { fileExchange: 'yes' } })), ['org.err.companionFeatures']);
    assert.deepEqual(bad(companion({ scope: { companies: ['999001'], suppliers: ['F 1'] } })), ['org.err.companionScope']);
    assert.deepEqual(bad(companion({ scope: { companies: Array.from({ length: 51 }, (_, i) => `C${i}`), suppliers: [] } })), ['org.err.companionScope']);
    assert.deepEqual(bad([]), ['org.err.companion']);
    assert.deepEqual(keys(parseOrgSettings({ version: 2, revision: -1, ...minimal })), ['org.err.revision']);
    // An `auth` block of earlier files, understood or not, is ignored as any unknown field (1.81: PO Boost is app-less).
    for (const auth of [undefined, { type: 'oauth', tenant: 'not-a-guid' }, 'x']) {
      const read = parseOrgSettings({ version: 2, ...minimal, companion: companion({ auth }) });
      assert.deepEqual([read.problems, 'auth' in read.settings.companion, 'auth' in exportOrgSettings(read.settings).companion], [undefined, false, false]);
    }
  });

  it('shares a PO when its supplier is listed (none listed: nothing shared) and its company is (none listed: all of the user\'s, 1.74.1)', () => {
    const c = parseOrgSettings({ version: 2, ...minimal, companion: companion() }).settings.companion;
    assert.equal(inCompanionScope(c, '999001', 'F000001'), true);
    assert.equal(inCompanionScope(c, '999002', 'F000001'), false);
    assert.equal(inCompanionScope(c, '999001', 'F000009'), false);
    const none = parseOrgSettings({ version: 2, ...minimal, companion: companion({ scope: { companies: ['999001'], suppliers: [] } }) }).settings.companion;
    assert.equal(inCompanionScope(none, '999001', 'F000001'), false);
    const all = parseOrgSettings({ version: 2, ...minimal, companion: companion({ scope: { companies: [], suppliers: ['F000001'] } }) }).settings.companion;
    assert.deepEqual([inCompanionScope(all, '999001', 'F000001'), inCompanionScope(all, '999002', 'F000001'), inCompanionScope(all, '999002', 'F000009')], [true, true, false]);
    assert.equal(inCompanionScope(null, '999001', 'F000001'), false);
    // The snapshot's POs: every company's, those of its suppliers only.
    const orders = [{ number: '1', company: '999001', supplierCode: 'F000001' }, { number: '2', company: '999002', supplierCode: 'F000001' }, { number: '3', company: '999002', supplierCode: 'F000009' }];
    assert.deepEqual(scopedOrders(orders, all).map((o) => o.number), ['1', '2']);
  });

  it('gives the demo a service at an address that cannot exist (1.74; a companion kept from 1.69 too)', () => {
    const demo = demoOrgSettings({ talentia: { url: DEMO_ORIGIN, signInName: 'acme' } });
    assert.equal(demo.companion, undefined);
    assert.deepEqual(demo.services.map((s) => [s.id, new URL(s.origin).hostname.endsWith('.invalid'), s.features.receivePlan]), [['demo-tracker', true, 'allow']]);
    const kept = demoOrgSettings({ talentia: { url: DEMO_ORIGIN, signInName: 'acme' }, companion: DEMO_COMPANION });
    assert.equal(kept.companion.features.fileExchange, true);
    assert.equal(demoOrgSettings({ talentia: { url: DEMO_ORIGIN, signInName: 'acme' }, companion: companion() }), null, 'never a real one');
    assert.equal(demoOrgSettings({ talentia: { url: DEMO_ORIGIN, signInName: 'acme' }, services: [{ ...DEMO_SERVICES[0], origin: 'https://tracker.example.com' }] }), null, 'never a real one');
  });
});

// A receipt plan as a companion sends it, for `month`.
const planOf = (month, items, extra = {}) => ({ schema: 'companion.receipt-plan', version: 1, month, generatedAt: `${month}-10T07:30:00Z`, items, ...extra });
const approved = (over = {}) => ({ ref: 'rp_1', revision: 2, status: 'approved', company: '999001', poNumber: '97001', lineId: '501', unit: 'day', quantity: 6, lineReceivedAtPlan: 5, ...over });

describe('receipt plan', () => {
  it('reads the documented sample and keeps only what it knows', () => {
    const raw = JSON.parse(PLAN_SAMPLE);
    const { plan, problems } = parsePlan({ ...raw, unknownTop: 1, items: raw.items.map((it) => ({ ...it, extra: 'ignored' })) }, { today: `${raw.month}-05`, name: 'plan.json' });
    assert.equal(problems, undefined);
    assert.equal(plan.month, raw.month);
    assert.equal(plan.items.length, raw.items.length);
    assert.equal(plan.items.some((it) => 'extra' in it), false);
    assert.equal(plan.name, 'plan.json');
    assert.equal(JSON.stringify(plan).includes('€'), false);
  });

  it('refuses a plan it does not understand: units, quarter days, half months, statuses, lines, sizes', () => {
    const today = '2026-12-05';
    const bad = (items, extra) => keys(parsePlan(planOf('2026-12', items, extra), { today }));
    assert.deepEqual(keys(parsePlan('{', { today })), ['cpl.err.json']);
    assert.deepEqual(keys(parsePlan({ ...planOf('2026-12', []), schema: 'other' }, { today })), ['cpl.err.notPlan']);
    assert.deepEqual(keys(parsePlan({ ...planOf('2026-12', []), version: 2 }, { today })), ['cpl.err.version']);
    assert.deepEqual(keys(parsePlan(planOf('2026-13', []), { today })), ['cpl.err.month']);
    assert.deepEqual(bad([approved({ quantity: 1.12345 })]), ['cpl.err.quarter']);
    assert.deepEqual(bad([approved({ quantity: 1.1 })]), [], 'not in quarter days: shown to check (1.74)');
    assert.deepEqual(bad([approved({ quantity: 501 })]), ['cpl.err.quantity']);
    assert.deepEqual(bad([approved({ quantity: -1 })]), ['cpl.err.quantity']);
    assert.deepEqual(bad([approved({ unit: 'month', quantity: 0.25 })]), ['cpl.err.half']);
    assert.deepEqual(bad([approved({ unit: 'deliverable', quantity: 2 })]), ['cpl.err.deliverable']);
    assert.deepEqual(bad([approved({ unit: 'hour' })]), ['cpl.err.unit']);
    assert.deepEqual(bad([approved({ status: 'provisional' })]), ['cpl.err.status']);
    assert.deepEqual(bad([approved({ lineId: null })]), ['cpl.err.line'], 'approved: always a line');
    assert.deepEqual(bad([approved({ status: 'needs_attention', lineId: null, quantity: null })]), ['cpl.err.reason'], 'with a reason');
    assert.deepEqual(bad([approved({ company: '1000 01' })]), ['cpl.err.company']);
    assert.deepEqual(bad([approved(), approved({ ref: 'rp_2' })]), ['cpl.err.duplicateLine']);
    assert.deepEqual(bad([approved(), approved({ lineId: '502' })]), ['cpl.err.duplicateRef']);
    assert.deepEqual(bad([approved({ lineReceivedAtPlan: 1.23456 })]), ['cpl.err.receivedAtPlan']);
    assert.deepEqual(bad([approved({ people: [{ name: 'No ref' }] })]), ['cpl.err.people']);
    assert.deepEqual(bad([], { closesOn: '2026-11-30' }), ['cpl.err.closesOn']);
    assert.deepEqual(keys(parsePlan(planOf('2026-12', Array.from({ length: PLAN_LIMITS.items + 1 }, (_, i) => approved({ ref: `r${i}`, lineId: String(i) }))), { today })), ['cpl.err.items']);
    assert.deepEqual(keys(parsePlan(`{"x":"${'a'.repeat(PLAN_LIMITS.bytes)}"}`, { today })), ['cpl.err.tooLarge']);
    // Allowed: months in halves, a deliverable, what is left (no quantity), an item needing attention without a line.
    const ok = parsePlan(planOf('2026-12', [
      approved({ unit: 'month', quantity: 1.5 }), approved({ ref: 'r2', lineId: '502', unit: 'deliverable', quantity: 1, lineReceivedAtPlan: null }),
      approved({ ref: 'r3', lineId: '503', unit: 'deliverable', quantity: null, lineReceivedAtPlan: null }),
      { ref: 'r4', revision: 1, status: 'needs_attention', reason: 'line_unlinked', company: '999001', poNumber: '97002', lineId: null, unit: 'deliverable', quantity: null },
    ]), { today });
    assert.equal(ok.problems, undefined);
    assert.equal(ok.plan.items.length, 4);
  });

  it('is used only during its month, until its closing day or the month\'s due day, then deleted', async () => {
    // Without a closing day: the month's due day as Settings say it (the fiscal year's last month: the 15th).
    assert.equal(planEndOf('2026-12', null, {}), '2026-12-15');
    assert.equal(planEndOf('2026-11', null, {}), '2026-11-30');
    assert.equal(planEndOf('2026-12', null, { receiptYearEndDay: 0 }), '2026-12-31');
    assert.equal(planEndOf('2026-12', '2026-12-16', {}), '2026-12-16', 'its own closing day first');
    const { plan } = parsePlan(planOf('2026-12', [approved()], { closesOn: '2026-12-16' }), { today: '2026-12-11' });
    assert.equal(activePlan(plan, '2026-12-16'), plan);
    assert.equal(activePlan(plan, '2026-12-17'), null);
    assert.equal(activePlan(plan, '2027-01-02'), null, 'never another month');
    assert.equal(compactPlan(plan, '2026-12-17'), null);
    assert.equal(compactPlan(plan, '2026-12-12'), plan);
    assert.equal(inPlanMonth(plan, '2026-12-16'), true);
    assert.equal(inPlanMonth(plan, '2026-12-17'), false);
    assert.equal(inPlanMonth(plan, '2026-11-30'), false);
    // Another month's plan is not taken.
    assert.deepEqual(keys(parsePlan(planOf('2026-11', []), { today: '2026-12-01' })), ['cpl.err.over']);
    assert.deepEqual(keys(parsePlan(planOf('2027-01', []), { today: '2026-12-20' })), ['cpl.err.later']);
    assert.deepEqual(keys(parsePlan(planOf('2026-12', []), { today: '2026-12-20' })), ['cpl.err.over'], 'after its due day');
    // A closed month received anyway (1.90): this month's only, until its last day, its close date kept.
    const anyway = parsePlan(planOf('2026-12', [approved()], { closesOn: '2026-12-16' }), { today: '2026-12-20', closedPeriod: { closedOn: '2026-12-16' } }).plan;
    assert.deepEqual(anyway.override, { closedPeriod: true, closedOn: '2026-12-16' });
    assert.equal(anyway.endsOn, '2026-12-31');
    assert.equal(inPlanMonth(anyway, '2026-12-20'), true);
    assert.equal(activePlan(anyway, '2026-12-31'), anyway);
    assert.equal(activePlan(anyway, '2027-01-01'), null);
    assert.equal(parsePlan(planOf('2026-12', []), { today: '2026-12-11' }).plan.override, undefined);
    assert.deepEqual(keys(parsePlan(planOf('2026-11', []), { today: '2026-12-01', closedPeriod: { closedOn: '2026-11-16' } })), ['cpl.err.over'], 'never a past month');
    assert.deepEqual(keys(parsePlan(planOf('2027-01', []), { today: '2026-12-20', closedPeriod: { closedOn: '2026-12-16' } })), ['cpl.err.later']);
    // Deleted from the browser's storage at start once over.
    const data = { [KEYS.companionPlan]: plan };
    const area = { get: async (k) => Object.fromEntries([k].flat().filter((x) => x in data).map((x) => [x, data[x]])), set: async (v) => Object.assign(data, v) };
    globalThis.chrome = { storage: { local: area } };
    try {
      await compact(Date.parse('2026-12-20T12:00:00Z'));
      assert.equal(data[KEYS.companionPlan], null);
    } finally {
      delete globalThis.chrome;
    }
  });

  it('fills a line in only when every check passes: its unit, what is left, nothing received since the plan, its month', () => {
    const { plan } = parsePlan(planOf('2026-12', [approved()], { closesOn: '2026-12-31' }), { today: '2026-12-11' });
    const day = { id: '501', unit: 'J', quantity: 20, unitPrice: 800, amount: 16000, receivedAmount: 4000, receivedQuantity: 9 };
    const at = (item, lines, today = '2026-12-11') => checkPlanItem(item, { plan, lines, today });
    assert.deepEqual(at(approved(), [day]), { status: 'ready', index: 0, value: 6, byAmount: false }, 'Talentia\'s quantity received (9) is not used: 4000 / 800 = 5');
    assert.deepEqual(at(approved(), [{ ...day, receivedAmount: 4800 }]).reason, 'stale');
    assert.deepEqual(at(approved({ lineReceivedAtPlan: 5.0005 }), [day]).status, 'ready', 'within 0.001');
    assert.deepEqual(at(approved({ lineReceivedAtPlan: null }), [day]).reason, 'noBaseline');
    assert.deepEqual(at(approved({ quantity: 15.25 }), [day]).reason, 'over');
    assert.deepEqual(at(approved({ unit: 'month' }), [day]).reason, 'unit');
    assert.deepEqual(at(approved({ lineId: '999' }), [day]).reason, 'lineNotFound');
    assert.deepEqual(at(approved(), [day], '2026-11-30').reason, 'month');
    assert.deepEqual(at(approved(), [day], '2027-01-01').reason, 'month');
    assert.deepEqual(at(approved({ quantity: 0 }), [day]).status, 'zero');
    assert.equal(at(approved({ status: 'confirmed' }), [day]).status, 'confirmed');
    assert.equal(at(approved({ status: 'needs_attention', reason: 'split_unknown' }), [day]).status, 'attention');
    // A day rate without a unit is a day line; months only on an M line.
    assert.equal(at(approved(), [{ ...day, unit: '' }]).status, 'ready');
    assert.equal(at(approved({ unit: 'month', quantity: 1, lineReceivedAtPlan: 2 }), [{ ...day, unit: 'M', quantity: 12, unitPrice: 5000, receivedAmount: 10000 }]).status, 'ready');
    // A deliverable: one on a lump sum; what is left on a line received by amount, worked out here.
    const lump = { id: '502', unit: '', quantity: 1, unitPrice: 9000, amount: 9000, receivedAmount: 0 };
    assert.deepEqual(at(approved({ lineId: '502', unit: 'deliverable', quantity: 1, lineReceivedAtPlan: null }), [lump]), { status: 'ready', index: 0, value: 1, byAmount: false });
    const byAmount = { id: '503', unit: '', quantity: 0, unitPrice: 0, amount: 3000, receivedAmount: 1000 };
    assert.deepEqual(at(approved({ lineId: '503', unit: 'deliverable', quantity: null, lineReceivedAtPlan: null }), [byAmount]), { status: 'ready', index: 0, value: 2000, byAmount: true });
    assert.equal(at(approved({ lineId: '503', unit: 'deliverable', quantity: 1, lineReceivedAtPlan: null }), [byAmount]).reason, 'unit');
    assert.equal(at(approved({ lineId: '503', unit: 'day', quantity: 1, lineReceivedAtPlan: 0 }), [byAmount]).reason, 'unit');
    // What the lists do not show is said, never filled in.
    assert.deepEqual(planNotFound(plan, [{ company: '999001', number: '97002' }]).map((it) => it.poNumber), ['97001']);
    assert.equal(planItemsOf(plan, { company: '999001', number: '97001' }).length, 1);
  });
});

describe('after a receipt (1.82)', () => {
  const item = (o) => ({ ref: `r-${o.lineId}-${o.q}`, revision: 1, status: 'approved', company: 'ACME', poNumber: '999001', lineId: '1', unit: 'day', quantity: 2, ...o });
  const plan = { month: '2031-03', endsOn: '2031-03-31', closesOn: null, items: [item({}), item({ lineId: '2', quantity: 1 }), item({ lineId: '2', quantity: 3, q: 'b' }), item({ lineId: '3', status: 'confirmed' })] };
  const order = { company: 'ACME', number: '999001' };
  it('acknowledges a hand-entered receipt only on lines the plan approved, shares only when they add up', () => {
    const taken = [{ lineId: '1', qty: 1.5 }, { lineId: '2', qty: 4 }, { lineId: '3', qty: 1 }, { lineId: '4', qty: 1 }];
    const out = manualResultsOf(plan, order, { taken, date: '2031-03-10' });
    assert.deepEqual(out.map((r) => [r.row.item.lineId, r.value]), [['1', 1.5], ['2', 1], ['2', 3]]);
    assert.ok(out.every((r) => r.outcome === 'received' && r.row.order === order && r.row.byAmount === false));
    assert.deepEqual(manualResultsOf(plan, order, { taken: [{ lineId: '2', qty: 2 }], date: '2031-03-10' }), []);
    assert.deepEqual(manualResultsOf(plan, order, { taken: [{ lineId: '1', qty: 2, byAmount: true }], date: '2031-03-10' }), []);
    // Dated outside the plan's month, or another PO: nothing.
    assert.deepEqual(manualResultsOf(plan, order, { taken, date: '2031-04-01' }), []);
    assert.deepEqual(manualResultsOf(plan, { company: 'ACME', number: '999002' }, { taken, date: '2031-03-10' }), []);
  });
  it('says why a plan\'s PO is not in the lists', () => {
    const items = [{ company: 'ACME', poNumber: '1' }, { company: 'CC-TEST', poNumber: '2' }, { company: 'OTHER', poNumber: '3' }, { company: 'ACME', poNumber: '4' }];
    const g = notFoundReasons(items, { listed: ['ACME'], offered: ['ACME', 'CC-TEST'] });
    assert.deepEqual(g.map((x) => [x.reason, x.company ?? null, x.items.map((i) => i.poNumber)]), [['noAccess', 'OTHER', ['3']], ['company', 'CC-TEST', ['2']], ['maybeClosed', null, ['1', '4']]]);
    assert.deepEqual(notFoundReasons(items.slice(0, 1), { listed: ['ACME'], closedRead: true }).map((x) => x.reason), ['notYours']);
    // Companies Talentia offers not known: not chosen, never "no access".
    assert.deepEqual(notFoundReasons(items.slice(2, 3), { listed: ['ACME'] }).map((x) => x.reason), ['company']);
  });
});

describe('days from Talentia\'s amounts', () => {
  it('tells how each line counts, and what it received in its own unit from its amounts', () => {
    assert.deepEqual([
      lineBasis({ unit: 'J', quantity: 20 }), lineBasis({ unit: 'M', quantity: 12 }), lineBasis({ unit: 'U', quantity: 3 }),
      lineBasis({ unit: '', quantity: 0, amount: 500 }), lineBasis({ unit: '', quantity: 1, unitPrice: 9000 }), lineBasis({ unit: '', quantity: 10, unitPrice: 700 }),
      lineBasis({ unit: '', quantity: 10, unitPrice: 40 }),
    ], ['day', 'month', 'unit_U', 'amount_only', 'lump_sum', 'day_inferred', 'other']);
    assert.equal(receivedFromAmount({ quantity: 20, unitPrice: 800, receivedAmount: 4100, receivedQuantity: 9 }), 5.125);
    assert.equal(receivedFromAmount({ quantity: 12, unitPrice: 333, receivedAmount: 1000 }), 3.003);
    assert.equal(receivedFromAmount({ quantity: 0, unitPrice: 0, amount: 500, receivedAmount: 100 }), null);
    assert.deepEqual(lineRemainder({ quantity: 0, unitPrice: 0, amount: 500, receivedAmount: 100 }), { amount: true, left: 400 });
  });

  it('turns an amount into days only when the PO\'s day lines tell how', () => {
    const one = poDays([{ unit: 'J', quantity: 10, unitPrice: 700 }, { unit: 'J', quantity: 5, unitPrice: 700 }]);
    assert.deepEqual([one.basis, one.ordered, one.toDays(1750)], ['day', 15, { days: 2.5, status: 'ok' }]);
    const two = poDays([{ unit: 'J', quantity: 10, unitPrice: 700, receivedAmount: 1400 }, { unit: 'J', quantity: 5, unitPrice: 900 }]);
    assert.deepEqual(two.toDays(1400), { days: 2, status: 'ok_single_received_price' });
    const both = poDays([{ unit: 'J', quantity: 10, unitPrice: 700, receivedAmount: 1400 }, { unit: 'J', quantity: 5, unitPrice: 900, receivedAmount: 900 }]);
    assert.deepEqual(both.toDays(2300), { days: null, status: 'ambiguous_several_unit_prices' });
    const mixed = poDays([{ unit: 'J', quantity: 10, unitPrice: 700 }, { unit: '', quantity: 0, amount: 500, receivedAmount: 100 }]);
    assert.deepEqual([mixed.basis, mixed.toDays(800)], ['mixed', { days: null, status: 'ambiguous_mixed_day_and_non_day_lines' }]);
    assert.deepEqual(poDays([{ unit: 'U', quantity: 3, unitPrice: 100 }]).toDays(100), { days: null, status: 'no_day_lines' });
  });

  it('splits receipts by line: exact for one day line, inferred when one split alone fits, left out otherwise', () => {
    const receipts = [{ n: 1, day: '2026-10-31', amount: 2800 }, { n: 2, day: '2026-11-30', amount: 3500 }];
    const single = receiptLineSplits(receipts, [{ id: 'A', unit: 'J', quantity: 20, unitPrice: 700, receivedAmount: 6300 }]);
    assert.deepEqual(single.map((x) => [x.receiptNo, x.lineId, x.days, x.confidence]), [['1', 'A', 4, 'exact'], ['2', 'A', 5, 'exact']]);
    // Two day lines, only one received anything: that one's.
    const oneReceived = receiptLineSplits(receipts, [{ id: 'A', unit: 'J', quantity: 20, unitPrice: 700, receivedAmount: 6300 }, { id: 'B', unit: 'J', quantity: 5, unitPrice: 900 }]);
    assert.deepEqual(oneReceived.map((x) => x.confidence), ['exact', 'exact']);
    // Two lines at different rates: 2 × 700 + 1 × 1000 = 2400, then 1 × 700 + 2 × 1000 = 2700; totals 3 and 3.
    const lines = [{ id: 'A', unit: 'J', quantity: 10, unitPrice: 700, receivedAmount: 2100 }, { id: 'B', unit: 'J', quantity: 10, unitPrice: 1000, receivedAmount: 3000 }];
    const inferred = receiptLineSplits([{ n: 1, day: '2026-10-31', amount: 2400 }, { n: 2, day: '2026-11-30', amount: 2700 }], lines);
    assert.deepEqual(inferred.map((x) => [x.receiptNo, x.lineId, x.days, x.confidence]), [['1', 'A', 2, 'inferred'], ['1', 'B', 1, 'inferred'], ['2', 'A', 1, 'inferred'], ['2', 'B', 2, 'inferred']]);
    // Two lines at the same rate: several splits fit; never guessed.
    const same = [{ id: 'A', unit: 'J', quantity: 10, unitPrice: 700, receivedAmount: 1400 }, { id: 'B', unit: 'J', quantity: 10, unitPrice: 700, receivedAmount: 1400 }];
    assert.deepEqual(receiptLineSplits([{ n: 1, day: '2026-10-31', amount: 1400 }, { n: 2, day: '2026-11-30', amount: 1400 }], same), []);
    // Receipts that do not add up to what the PO says received, a search past its limit, or another line that received: none.
    assert.deepEqual(receiptLineSplits([{ n: 1, day: '2026-10-31', amount: 2400 }, { n: 2, day: '2026-11-30', amount: 2700 }], lines, { consistent: false }), []);
    assert.deepEqual(receiptLineSplits([{ n: 1, day: '2026-10-31', amount: 2400 }, { n: 2, day: '2026-11-30', amount: 2700 }], lines, { maxSteps: 3 }), []);
    assert.deepEqual(receiptLineSplits(receipts, [{ id: 'A', unit: 'J', quantity: 20, unitPrice: 700 }, { id: 'C', unit: '', quantity: 0, amount: 500, receivedAmount: 500 }]), []);
  });
});

describe('snapshot for the companion', () => {
  const today = '2026-12-11';
  const order = {
    id: '9000501', number: '97001', company: '999001', description: 'Data platform run - Q4', date: '2026-09-01', supplierCode: 'F000001', supplierName: 'EXAMPLE SUPPLIER',
    department: 'TEST-ENTITY', nature: 'AUTRE', status: '2', amount: 16000, received: 4000, invoiced: 2800, requester: 'jdoe', createdBy: 'JDOE', createdAt: '2026-09-01T10:00:00',
    source: 'reception',
    raw: { montantEngage: 16000, montantReception: 4000, dateReception: '2026-11-30', receptionBy: 'jdoe', isBloque: 'false', isSolde: 'false', raisonSocialeTiers: 'EXAMPLE SUPPLIER', libelleDemandeur: 'DOE John' },
  };
  const lines = [{ id: '501', item: 'HONO_IT', description: 'Data engineer - days', unit: 'J', quantity: 20, unitPrice: 800, amount: 16000, receivedAmount: 4000, receivedQuantity: 9, realizationDate: '2026-12-31' }];
  const history = {
    receipts: [{ n: 1, day: '2026-10-31', amount: 2400, invoiced: 2400, invoices: [] }, { n: 2, day: '2026-11-30', amount: 1600, invoiced: 400, invoices: [] }],
    invoices: [{ id: '1', number: 'INV-1', day: '2026-11-05', amount: 2400, piece: '7', receipt: 1 }, { id: '2', number: 'INV-2', day: '2026-12-05', amount: 200, piece: '8', receipt: 2 },
      { id: '3', number: 'INV-2', day: '2026-12-05', amount: 200, piece: '8', receipt: 2 }],
    received: 4000, invoiced: 2800, consistent: true,
  };

  it('holds only the fields its lists allow: days, no amounts, no names', () => {
    const owner = ownerTag(order, { owners: { '999001|97001': { login: 'jroe', source: 'talentia', verified: true, by: { login: 'jdoe', name: 'John DOE' }, on: '2026-10-01', name: 'Jane ROE' } } });
    // Linked POs (1.2): previous one signed in this PO's text, a next one waiting in this browser, another company's.
    const cache = { '999001|97001': { readAt: 1, record: { previous: [{ company: '999001', number: '96001' }], next: [], by: { login: 'jdoe', name: 'John DOE' }, on: '2026-10-03', verified: true, noteId: '5' } } };
    const pending = { '999001|97001': { add: { previous: [], next: [{ company: '999002', number: '97050' }] }, remove: { previous: [], next: [] }, at: 1 } };
    const links = linksForSnapshot({ company: '999001', number: '97001' }, { cache: linkCacheOf(cache), pending: pendingOf(pending) });
    const part = snapshotOfPo({ order, lines, history, owner, links, today, invoices: true });
    const doc = snapshotDocument({ parts: [part], scope: { companies: ['999001'], suppliers: ['F000001'] }, talentiaUser: 'jdoe', extractedAt: '2026-12-11T14:00:00.000Z', invoices: true });
    assert.deepEqual(snapshotProblems(doc), []);
    for (const [k, fields] of Object.entries({ ...SNAPSHOT_FIELDS, pos: posFieldsOf('1.3') })) for (const row of doc[k]) assert.deepEqual(Object.keys(row), fields, k);
    assert.deepEqual([doc.schema, doc.version, doc.exportSchema], ['companion.snapshot', 1, '1.3'], 'a file: always 1.3 (1.79)');
    const text = JSON.stringify(doc);
    for (const leak of ['16000', '4000', '2400', '1600', '800', 'montant', 'amount', 'Price', 'price', 'DOE John', 'John DOE', 'Jane ROE', '€']) assert.equal(text.includes(leak), false, leak);
    assert.equal(/Name"/.test(text.replace(/"supplierName"/g, '')), false, 'no person name field');
    const [po] = doc.pos;
    assert.deepEqual([po.dayBasis, po.daysOrdered, po.daysReceived, po.ownerLogin, po.ownerSetBy, po.ownerSetOn, po.ownerVerified], ['day', 20, 5, 'jroe', 'jdoe', '2026-10-01', true]);
    assert.deepEqual([po.links, po.linksSetBy, po.linksSetOn], [[
      { po: '96001', company: '999001', relation: 'previous', verified: true, pending: false },
      { po: '97050', company: '999002', relation: 'next', verified: null, pending: true },
    ], 'jdoe', '2026-10-03']);
    for (const l of po.links) assert.deepEqual(Object.keys(l), LINK_FIELDS);
    assert.deepEqual(snapshotProblems({ ...doc, pos: [{ ...po, links: [{ ...po.links[0], name: 'John DOE' }] }] }), ['pos[0].links[0].name: not allowed']);
    assert.deepEqual(snapshotProblems({ ...doc, pos: [{ ...po, links: [{ ...po.links[0], relation: 'parent' }] }] }), ['pos[0].links[0].relation: not previous or next']);
    assert.deepEqual(snapshotProblems({ ...doc, pos: [{ ...po, links: 'x' }] }), ['pos[0].links: not a list']);
    assert.deepEqual(snapshotOfPo({ order, today }).po.links, [], 'none known');
    assert.deepEqual(doc.lines[0].receivedFromAmount, 5, 'from amounts: Talentia\'s quantity received says 9');
    assert.deepEqual(doc.receipts.map((r) => [r.receiptNo, r.days, r.daysStatus, r.monthLocked, r.author]), [['1', 3, 'ok', true, null], ['2', 2, 'ok', true, 'jdoe']]);
    assert.deepEqual(doc.receiptLines.map((r) => [r.receiptNo, r.lineId, r.days, r.confidence]), [['1', '501', 3, 'exact'], ['2', '501', 2, 'exact']]);
    assert.deepEqual(doc.invoices.map((i) => [i.invoiceNo, i.days]), [['INV-1', 3], ['INV-2', 0.5]], 'one invoice listed under two receipts, once');
    // Invoices only when the settings ask for them.
    assert.equal('invoices' in snapshotDocument({ parts: [snapshotOfPo({ order, lines, history, today })], scope: {} }), false);
    // Anything else is caught.
    assert.deepEqual(snapshotProblems({ ...doc, pos: [{ ...po, amount: 16000 }] }), ['pos[0].amount: not allowed']);
    assert.deepEqual(snapshotProblems({ ...doc, debug: true }), ['envelope: debug']);
  });

  it('export schema 1.3 (1.79): each PO\'s autoReceipt, true exactly when Talentia\'s isReceptionManuelle is false; 1.2 without it', () => {
    assert.deepEqual([EXPORT_SCHEMA, LIVE_FALLBACK_SCHEMA], ['1.3', '1.2']);
    const of = (flag) => ({ ...order, raw: { ...order.raw, isReceptionManuelle: flag } });
    assert.deepEqual([false, 'false', '0', true, 'true', undefined].map((f) => snapshotOfPo({ order: of(f), today }).po.autoReceipt), [true, true, true, false, false, false]);
    const part13 = snapshotOfPo({ order: of('false'), lines, history, today });
    const doc13 = snapshotDocument({ parts: [part13], scope: {} });
    assert.deepEqual([doc13.exportSchema, Object.keys(doc13.pos[0]).at(-1), snapshotProblems(doc13)], ['1.3', 'autoReceipt', []]);
    // 1.2, as sent to a service without the feature: exactly as before.
    const part12 = snapshotOfPo({ order: of('false'), lines, history, today, schema: '1.2' });
    const doc12 = snapshotDocument({ parts: [part12], scope: {}, schema: '1.2' });
    assert.deepEqual([doc12.exportSchema, Object.keys(doc12.pos[0]), snapshotProblems(doc12)], ['1.2', SNAPSHOT_FIELDS.pos, []]);
    assert.deepEqual({ ...part13.po, autoReceipt: undefined }, { ...part12.po, autoReceipt: undefined }, 'the only change from 1.2');
    // Caught: the field in 1.2, not a boolean in 1.3, another schema.
    assert.deepEqual(snapshotProblems({ ...doc12, pos: [doc13.pos[0]] }), ['pos[0].autoReceipt: not allowed']);
    assert.deepEqual(snapshotProblems({ ...doc13, pos: [{ ...doc13.pos[0], autoReceipt: 'yes' }] }), ['pos[0].autoReceipt: not true or false']);
    assert.deepEqual(snapshotProblems({ ...doc13, exportSchema: '1.5' }), ['exportSchema: 1.5', 'pos[0].autoReceipt: not allowed']);
  });

  it('says an owner text not signed by PO Boost, and none known', () => {
    const lastRead = () => ({ texts: [{ verified: false, owner: { login: 'mpoe', name: 'Max POE' }, by: { login: 'jdoe' }, on: '2026-10-02' }] });
    assert.deepEqual(ownerTag(order, { lastRead }), { ownerLogin: 'mpoe', ownerSetBy: 'jdoe', ownerSetOn: '2026-10-02', ownerVerified: false });
    assert.deepEqual(ownerTag(order, {}), { ownerLogin: null, ownerSetBy: null, ownerSetOn: null, ownerVerified: null });
    assert.equal(ownerTag(order, { owners: { '999001|97001': { login: 'x', source: 'local' } } }).ownerVerified, null, 'kept in this browser only: not sent');
  });

  it('covers the POs of its scope only, and says a month closed after finance\'s validation day', () => {
    const c = { scope: { companies: ['999001'], suppliers: ['F000001'] } };
    const orders = [order, { ...order, number: '97002', supplierCode: 'F000009' }, { ...order, number: '97003', company: '999002' }, order];
    assert.deepEqual(scopedOrders(orders, c).map((o) => o.number), ['97001']);
    assert.equal(monthLocked('2026-11', '2026-12-01'), false, 'until the validation day');
    assert.equal(monthLocked('2026-11', '2026-12-02'), true);
    assert.equal(monthLocked('2026-12', '2026-12-15'), false, 'the fiscal year\'s last month: until its due day');
    assert.equal(monthLocked('2026-12', '2026-12-16'), true);
  });

  it('exports every PO of its scope, whoever raised it, whatever the lists show; a company not read in full said, with what PO Boost holds of it (1.76.2)', () => {
    const c = { scope: { companies: [], suppliers: ['F000001', 'F000002'] } };
    assert.deepEqual(exportCompanies(c, { choices: [{ code: '999001' }, { code: '999002' }], listed: ['999001'] }), ['999001', '999002'], 'no company listed: every one Talentia offers');
    assert.deepEqual(exportCompanies(c, { choices: [], listed: ['999001'] }), ['999001']);
    assert.deepEqual(exportCompanies({ scope: { companies: ['999003'], suppliers: [] } }, { choices: ['999001'] }), ['999003']);
    const mine = { ...order, mine: true };
    const theirs = { ...order, number: '97002', mine: false, requester: 'someone', supplierCode: 'F000002' };
    const other = { ...order, number: '97003', company: '999002', mine: false };
    const read = [mine, theirs, other, { ...order, number: '97004', supplierCode: 'F000009' }];
    // The same POs whatever the user's view holds (Mine: their own only; Everyone's: all): what was read decides.
    for (const held of [[mine], [mine, theirs, other]]) {
      assert.deepEqual(exportOrders({ read, failed: [], held, companion: c }).map((o) => o.number), ['97001', '97002', '97003']);
    }
    const lost = { ...order, number: '97005', company: '999002' };
    assert.deepEqual(exportOrders({ read: [mine], failed: [{ company: '999002' }], held: [lost, theirs], companion: c }).map((o) => o.number), ['97001', '97005']);
    assert.deepEqual(exportEstimate([mine, theirs, other], 30000), { pos: 3, suppliers: 2, minutes: 2 });
    assert.deepEqual(exportEstimate([], PACE_MS), { pos: 0, suppliers: 0, minutes: 0 });
    assert.equal(exportEstimate([mine], NaN).minutes, 1);
  });
});

describe('organization defaults for receipts (format 2 `receipts`)', () => {
  it('reads them strictly, ignores other names, and exports them as read', () => {
    const { settings, problems } = parseOrgSettings({ version: 2, ...minimal, receipts: { fiscalYearStart: 4, yearEndDay: 0, validationDay: 3, later: 'x' } });
    assert.equal(problems, undefined);
    assert.deepEqual(settings.receipts, { fiscalYearStart: 4, yearEndDay: 0, validationDay: 3 });
    assert.deepEqual(parseOrgSettings(formatOrgSettings(exportOrgSettings(settings))).settings.receipts, settings.receipts);
    assert.equal(exportOrgSettings(settings).version, 2);
    assert.equal(parseOrgSettings({ version: 2, ...minimal, receipts: { yearEndDay: 16 } }).settings.receipts.fiscalYearStart, undefined, 'each optional');
    assert.equal(parseOrgSettings({ version: 2, ...minimal, receipts: {} }).settings.receipts, undefined, 'none given');
    const bad = (receipts, version = 2) => keys(parseOrgSettings({ version, ...minimal, receipts }));
    assert.deepEqual(bad({ yearEndDay: 16 }, 1), ['org.err.receiptsVersion']);
    assert.deepEqual(bad([]), ['org.err.receipts']);
    for (const r of [{ fiscalYearStart: 0 }, { fiscalYearStart: 13 }, { yearEndDay: 29 }, { yearEndDay: -1 }, { validationDay: 0 }, { validationDay: 1.5 }, { validationDay: '2' }]) {
      assert.deepEqual(bad(r), ['org.err.receiptsField'], JSON.stringify(r));
    }
  });

  it('applies the organization\'s value until the user chooses; the user\'s choice wins; back to the organization\'s on reset', () => {
    try {
      setOrgDefaults(null);
      assert.deepEqual([effectiveOf({}, 'fyStart'), yearEndDayOf({}), validationDayOf({})], [1, 15, 1], 'PO Boost\'s own without the organization\'s');
      setOrgDefaults({ fiscalYearStart: 4, yearEndDay: 16, validationDay: 3 });
      assert.deepEqual([financeOf({}).fyStart, yearEndDayOf({}), validationDayOf({}), orgDefaultOf('yearEndDay')], [4, 16, 3, 16]);
      // December (the fiscal year's last month from January) is due on the 16th.
      setOrgDefaults({ yearEndDay: 16 });
      assert.equal(receiptDueDay('2026-12', { fyStart: financeOf({}).fyStart, yearEndDay: yearEndDayOf({}) }), '2026-12-16');
      assert.equal(planEndOf('2026-12', null, {}), '2026-12-16', 'a plan without its closing day ends then');
      assert.equal(monthLocked('2026-12', '2026-12-16'), false);
      assert.equal(monthLocked('2026-12', '2026-12-17'), true);
      // Saved by an earlier version: a value equal to PO Boost's own default was never chosen; another one was.
      assert.equal(yearEndDayOf({ receiptYearEndDay: 15 }), 16);
      assert.equal(yearEndDayOf({ receiptYearEndDay: 20 }), 20);
      assert.equal(financeOf({ finance: { fyStart: 1, thousands: true } }).fyStart, 1, 'no organization fiscal year: PO Boost\'s');
      // Chosen now, even PO Boost's own default: it wins over the organization's.
      let s = { receiptYearEndDay: 15 };
      s = { ...s, ...withOwnValue(s, 'yearEndDay', 15) };
      assert.deepEqual([s.userSet, yearEndDayOf(s), ownValueOf(s, 'yearEndDay')], [['yearEndDay'], 15, 15]);
      s = { ...s, ...withOwnValue(s, 'fyStart', 7) };
      assert.deepEqual([s.finance.fyStart, financeOf(s).fyStart, s.userSet], [7, 7, ['yearEndDay', 'fyStart']]);
      // Back to the organization's: forgotten.
      s = { ...s, ...withOwnValue(s, 'yearEndDay', null) };
      s = { ...s, ...withOwnValue(s, 'fyStart', null) };
      assert.deepEqual([yearEndDayOf(s), ownValueOf(s, 'yearEndDay'), 'fyStart' in s.finance, s.userSet], [16, null, false, []]);
    } finally {
      setOrgDefaults(null);
    }
  });
});
