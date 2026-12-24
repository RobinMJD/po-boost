// One person's, one PO's receipts from a service's page (1.76, docs/companion.md): the page's context and an offer's scope
// checked, the plan read with only the parameters the service's endpoint lists, a person's share of a line as a plan item,
// ETags kept per service, month and scope, a lowered quantity's reason (asked only when the organization says so), whom
// the popup greets and its one main action. Made-up values.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { contextOf, contextForPage, pageUrlOf, scopeOf, scopeOfContext, scopeKey, sameScope, offerOf, manifestOf, actionOf, actionPath, answerProblem } from '../../../extension/lib/service-protocol.js';
import { parsePlan, ITEM_REF_RE, isShare } from '../../../extension/lib/companion-plan.js';
import { parseOrgSettings, exportOrgSettings, askReasonOf } from '../../../extension/lib/org-config.js';
import { lineBasis, setDayRateRange, dayRateRange, DAY_RATE_RANGE } from '../../../extension/lib/companion-days.js';
import { parseOrgAddition, composeOrg, newSource } from '../../../extension/lib/org-merge.js';
import { firstNameOf, planCounts, mainAction, anywayRoute, anywayHash, posOfParam, personMatch, closesSoon } from '../../../extension/lib/service-popup.js';
import { planKey, planEtagOf } from '../../../extension/ui/service-actions.js';

const GUID = '3f2a1b4c-0d9e-4f6a-8b7c-1d2e3f4a5b6c';

describe('the page\'s context', () => {
  it('takes a person, a PO, a PO line, a list, or none; anything else is none', () => {
    assert.deepEqual(contextOf({ kind: 'person', personId: GUID, personName: '  Alex\u202e   DURAND ' }), { kind: 'person', personId: GUID, personName: 'Alex DURAND' });
    assert.deepEqual(contextOf({ kind: 'po', po: '97701', company: '999001' }), { kind: 'po', po: '97701', company: '999001' });
    assert.deepEqual(contextOf({ kind: 'po', po: 97702, line: 3 }), { kind: 'po', po: '97702', line: '3' });
    assert.deepEqual(contextOf({ kind: 'list', extra: 'x' }), { kind: 'list' });
    assert.deepEqual(contextOf({ kind: 'none' }), { kind: 'none' });
    for (const bad of [null, 'person', { kind: 'admin' }, { kind: 'person', personId: GUID }, { kind: 'person', personId: '../x', personName: 'A' },
      { kind: 'person', personId: GUID, personName: 'x'.repeat(81) }, { kind: 'po', po: '97A01' }, { kind: 'po', po: '1'.repeat(13) },
      { kind: 'po', po: '97701', line: '1;2' }, { kind: 'po', po: '97701', company: 'acme corp' }]) {
      assert.deepEqual(contextOf(bad), { kind: 'none' }, JSON.stringify(bad));
    }
  });
  it('holds only for the page that said it: another page of the same app, no hello since, is a list (1.76.1)', () => {
    const service = { id: 'example-tracker', origin: 'https://tracker.example.com' };
    assert.equal(pageUrlOf('https://tracker.example.com/people/a1?tab=2#top'), 'https://tracker.example.com/people/a1?tab=2');
    assert.equal(pageUrlOf('not a url'), '');
    const rec = { service: 'example-tracker', origin: service.origin, context: { kind: 'person', personId: GUID, personName: 'Alex DURAND' }, url: pageUrlOf(`https://tracker.example.com/people/${GUID}`) };
    assert.equal(contextForPage(rec, `https://tracker.example.com/people/${GUID}#notes`, service).kind, 'person', 'its fragment aside');
    assert.deepEqual(contextForPage(rec, 'https://tracker.example.com/dashboard', service), { kind: 'list' });
    assert.deepEqual(contextForPage(rec, `https://tracker.example.com/people/${GUID}?tab=2`, service), { kind: 'list' });
    assert.deepEqual(contextForPage({ ...rec, url: undefined }, `https://tracker.example.com/people/${GUID}`, service), { kind: 'list' }, 'a record without its page');
    assert.deepEqual(contextForPage(rec, `https://tracker.example.com/people/${GUID}`, { ...service, id: 'other' }), { kind: 'list' });
  });
  it('gives each context its scope; none for none', () => {
    assert.deepEqual(scopeOfContext({ kind: 'person', personId: GUID, personName: 'A' }), { personId: GUID });
    assert.deepEqual(scopeOfContext({ kind: 'po', po: '97701', company: '999001' }), { po: '97701', company: '999001' });
    assert.deepEqual(scopeOfContext({ kind: 'po', po: '97701', company: '999001', line: '2' }), { po: '97701', line: '2' });
    assert.deepEqual(scopeOfContext({ kind: 'list' }), {});
    assert.equal(scopeOfContext({ kind: 'none' }), null);
  });
});

describe('an offer\'s scope and the plan\'s parameters', () => {
  it('takes { personId } | { po, company? } | { po, line }, nothing mixed', () => {
    assert.deepEqual(scopeOf({ personId: GUID }), { personId: GUID });
    assert.deepEqual(scopeOf({ po: '97701', company: '999001' }), { po: '97701', company: '999001' });
    assert.deepEqual(scopeOf({ po: 97701, line: '2' }), { po: '97701', line: '2' });
    assert.deepEqual(scopeOf(undefined), {});
    for (const bad of [{ personId: GUID, po: '1' }, { po: '1', line: '2', company: 'A' }, { line: '2' }, { personId: 'a b' }, { po: '1', user: 'jdoe' }, 'po=1']) assert.equal(scopeOf(bad), null, JSON.stringify(bad));
    assert.deepEqual(offerOf({ action: 'reviewPlan', month: '2026-12', scope: { personId: GUID } }), { action: 'reviewPlan', month: '2026-12', scope: { personId: GUID } });
    assert.deepEqual(offerOf({ action: 'reviewPlan', scope: {} }), { action: 'reviewPlan' });
    assert.equal(offerOf({ action: 'reviewPlan', scope: { personId: '<x>' } }), null);
  });
  it('keys ETags by scope, whatever the order', () => {
    assert.equal(scopeKey({}), '');
    assert.equal(scopeKey({ line: '2', po: '97701' }), 'po=97701&line=2');
    assert.equal(sameScope({ po: '1', company: 'A' }, { company: 'A', po: '1' }), true);
    assert.equal(sameScope({ po: '1' }, { po: '1', line: '2' }), false);
    assert.equal(sameScope({ po: '1', company: 'A' }, { po: '1', company: 'B' }), false, 'one PO number in two companies');
    assert.equal(scopeKey({ company: '999001', po: '97701' }), 'po=97701&company=999001');
    assert.equal(sameScope(undefined, {}), true);
  });
  it('sends only the parameters the endpoint lists (a list, or as before)', () => {
    const manifest = (query) => manifestOf({ schema: 'companion.manifest', version: 1, revision: 1, user: { name: 'Jane DOE', firstName: 'Jane' },
      actions: [{ id: 'p', kind: 'reviewPlan', label: 'Plan', endpoint: { path: '/api/po-boost/receipt-plan', query } }] }).manifest;
    const all = actionOf(manifest(['month', 'personId', 'po', 'company', 'line']), 'reviewPlan', () => true);
    const noCompany = actionOf(manifest(['month', 'personId', 'po', 'line']), 'reviewPlan', () => true);
    assert.equal(actionPath(all, { month: '2026-12', scope: { personId: GUID } }), `/api/po-boost/receipt-plan?month=2026-12&personId=${GUID}`);
    assert.equal(actionPath(all, { month: '2026-12', scope: { po: '97702', line: '3' } }), '/api/po-boost/receipt-plan?month=2026-12&po=97702&line=3');
    assert.equal(actionPath(all, { month: '2026-12', scope: { po: '97702', company: '999001' } }), '/api/po-boost/receipt-plan?month=2026-12&po=97702&company=999001', 'the PO with its company (1.76.1)');
    assert.equal(actionPath(noCompany, { month: '2026-12', scope: { po: '97702', company: '999001' } }), '/api/po-boost/receipt-plan?month=2026-12&po=97702', 'not listed: the company left out');
    assert.equal(actionPath(noCompany, { month: '2026-12', scope: { po: '97702', line: '3' } }), '/api/po-boost/receipt-plan?month=2026-12&po=97702&line=3');
    const monthOnly = actionOf(manifest({ month: 'yyyy-MM' }), 'reviewPlan', () => true);
    assert.equal(actionPath(monthOnly, { month: '2026-12', scope: { personId: GUID } }), null, 'a person\'s plan never read as the whole list');
    assert.equal(actionPath(monthOnly, { month: '2026-12', scope: {} }), '/api/po-boost/receipt-plan?month=2026-12');
    assert.deepEqual(manifest(['month', 'user']), { ...manifest(['month', 'user']), actions: [] }, 'an unknown parameter: the action left out');
    assert.deepEqual(manifest(['month']).user, { name: 'Jane DOE', firstName: 'Jane' });
  });
  it('says plainly when there is nothing for the user there (404 not-found)', () => {
    assert.equal(answerProblem({ status: 404, json: { code: 'not-found' } }).key, 'svc.err.nothingHere');
    assert.equal(answerProblem({ status: 404, json: { code: 'poboost.po-unknown' } }).key, 'svc.err.poUnknown');
    assert.equal(answerProblem({ status: 400, json: { code: 'plan.filter-invalid' } }).key, 'svc.err.filterInvalid', 'a link not valid: reload (1.76.1)');
  });
});

describe('a person\'s share of a line, validated and received', () => {
  const plan = (items) => parsePlan({ schema: 'companion.receipt-plan', version: 1, month: '2026-12', generatedAt: '2026-12-14T07:30:00Z', items }, { today: '2026-12-14' });
  const item = (fields) => ({ ref: 'rp_1', revision: 1, status: 'approved', company: '999001', poNumber: '97701', lineId: '9770101', unit: 'day', quantity: 8, lineReceivedAtPlan: 4, ...fields });
  it('takes a share\'s ref and the days validated and received', () => {
    const got = plan([item({ ref: 'rp_0a1b2c/p/0123abcd4567', validated: 16, received: 8 })]);
    assert.deepEqual([got.plan.items[0].ref, got.plan.items[0].validated, got.plan.items[0].received], ['rp_0a1b2c/p/0123abcd4567', 16, 8]);
    for (const ref of ['a/p/0123abcd4567', 'line:1/p/ffffffffffff', 'rp_0a1b2c-overrun/p/0123abcd4567']) assert.ok(ITEM_REF_RE.test(ref), ref);
    // A share: `/p/` and 12 lowercase hex digits (tracker 0.30.0, 1.76.1).
    for (const ref of ['a/b', 'a/p/', 'a/p/b', 'a/p/x7Fq_2', 'a/p/0123ABCD4567', 'a/p/0123abcd456', 'a/p/0123abcd45678', 'a/p/0123abcd4567/c', '/p/0123abcd4567', 'a/p/b c']) {
      assert.equal(ITEM_REF_RE.test(ref), false, ref);
    }
    assert.deepEqual([isShare({ ref: 'rp_1/p/0123abcd4567' }), isShare({ ref: 'rp_1' }), isShare(null)], [true, false, false]);
    assert.deepEqual(plan([item({ ref: 'a/../b' })]).problems.map((p) => p.key), ['cpl.err.ref']);
    assert.deepEqual(plan([item({ validated: -1 })]).problems.map((p) => p.key), ['cpl.err.validated']);
    assert.deepEqual(plan([item({ received: '8' })]).problems.map((p) => p.key), ['cpl.err.validated']);
  });
  it('takes several people\'s shares of one line, with a carry-over of that line; never two plain items of one line', () => {
    const shares = plan([item({ ref: 'rp_1/p/0123abcd4567', quantity: 3 }), item({ ref: 'rp_1/p/89abcdef0123', quantity: 2 }), item({ ref: 'rp_2-overrun', quantity: 1 })]);
    assert.deepEqual([shares.problems ?? [], shares.plan.items.length], [[], 3]);
    assert.deepEqual(plan([item({ ref: 'rp_1' }), item({ ref: 'rp_2' })]).problems.map((p) => p.key), ['cpl.err.duplicateLine']);
  });
});

describe('a plan\'s ETag: its service\'s, month\'s and scope\'s', () => {
  it('only for the very plan kept, read with that scope', () => {
    const svc = { id: 'tracker-a' };
    const kept = { service: 'tracker-a', month: '2026-12', scope: { personId: GUID }, importedAt: 1, generatedAt: 'g', items: [] };
    const ctx = { companionPlan: kept, planEtags: { 'tracker-a': { month: '2026-12', scope: `personId=${GUID}`, etag: '"p1"', plan: planKey(kept) } } };
    assert.equal(planEtagOf(ctx, svc, '2026-12', { personId: GUID }), '"p1"');
    assert.equal(planEtagOf(ctx, svc, '2026-12', {}), null, 'the whole list is another plan');
    assert.equal(planEtagOf(ctx, svc, '2026-12', { personId: '0000' }), null);
    assert.notEqual(planKey(kept), planKey({ ...kept, scope: {} }));
  });
});

describe('a lowered quantity\'s reason: asked only when the organization says so', () => {
  const base = { format: 'po-boost-organization', version: 2, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } };
  it('reads receipts.askReason (a boolean, false unless said), exports and merges it', () => {
    assert.equal(askReasonOf(parseOrgSettings(base).settings), false);
    const asked = parseOrgSettings({ ...base, receipts: { askReason: true, validationDay: 2 } }).settings;
    assert.equal(askReasonOf(asked), true);
    assert.deepEqual(exportOrgSettings(asked).receipts, { validationDay: 2, askReason: true });
    assert.deepEqual(parseOrgSettings({ ...base, receipts: { askReason: 'yes' } }).problems.map((p) => p.key), ['org.err.receiptsAskReason']);
    const layers = [{ source: newSource('file', { label: 'org.json' }), raw: { ...base, receipts: { validationDay: 2 } } },
      { source: newSource('paste', { role: 'added' }), raw: parseOrgAddition({ version: 2, receipts: { askReason: true } }).raw }];
    const merged = composeOrg(layers).settings;
    assert.deepEqual(merged.receipts, { validationDay: 2, askReason: true });
    assert.equal(merged.valueSources['receipts.askReason'], 'add-1');
  });
});

describe('the day rate of a line without a unit: PO Boost\'s range unless the organization gives its own (1.81)', () => {
  const base = { format: 'po-boost-organization', version: 2, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' } };
  afterEach(() => setDayRateRange(null));
  it('reads receipts.dayRateRange, refuses one it cannot use, and counts lines by it', () => {
    const line = { unit: '', quantity: 10, unitPrice: 3000 };
    assert.equal(lineBasis(line), 'other', 'above PO Boost\'s 2,500');
    const own = parseOrgSettings({ ...base, receipts: { dayRateRange: { min: 400, max: 4000 } } }).settings;
    assert.deepEqual(exportOrgSettings(own).receipts, { dayRateRange: { min: 400, max: 4000 } });
    setDayRateRange(own.receipts.dayRateRange);
    assert.deepEqual([lineBasis(line), lineBasis({ ...line, unitPrice: 200 })], ['day_inferred', 'other']);
    for (const dayRateRange of [{ min: 500, max: 100 }, { min: 0, max: 100 }, { min: '1', max: 100 }, [1, 2], 5]) {
      assert.deepEqual(parseOrgSettings({ ...base, receipts: { dayRateRange } }).problems.map((p) => p.key), ['org.err.receiptsDayRate'], JSON.stringify(dayRateRange));
    }
    setDayRateRange({ min: 9, max: 1 });
    assert.deepEqual(dayRateRange(), DAY_RATE_RANGE, 'one it cannot use: PO Boost\'s');
  });
});

describe('the popup: whom it greets, and its one main action', () => {
  it('says a deadline today or tomorrow (1.82), the next one first', () => {
    assert.equal(closesSoon({ nextClosesOn: '2027-01-15', closesOn: '2026-12-16' }, '2027-01-14'), 'tomorrow');
    assert.equal(closesSoon({ nextClosesOn: '2027-01-15' }, '2027-01-15'), 'today');
    assert.equal(closesSoon({ closesOn: '2026-12-16' }, '2026-12-15'), 'tomorrow');
    assert.equal(closesSoon({ nextClosesOn: '2027-01-15' }, '2027-01-12'), null);
    assert.equal(closesSoon({ nextClosesOn: '2027-01-15' }, '2027-01-16'), null);
    assert.equal(closesSoon({}, '2027-01-14'), null);
  });
  const counts = planCounts({ items: [
    { status: 'approved', unit: 'day', quantity: 8, poNumber: '97701', validated: 16, received: 8 },
    { status: 'approved', unit: 'day', quantity: 4.5, poNumber: '97702', validated: 4.5, received: 0 },
    { status: 'confirmed', unit: 'day', quantity: 3, poNumber: '97703' },
  ] });
  it('greets by the first name, else the name', () => {
    assert.equal(firstNameOf({ name: 'Jane DOE', firstName: 'Jane' }), 'Jane');
    assert.equal(firstNameOf({ name: 'Jane DOE' }), 'Jane DOE');
    assert.equal(firstNameOf(null), '');
  });
  it('a person, a PO, a list; none: no button; nothing: a calm note', () => {
    assert.deepEqual([counts.days, counts.lines, counts.pos, counts.waiting, counts.received, counts.validated], [12.5, 2, ['97701', '97702'], 1, 8, 20.5]);
    assert.deepEqual(mainAction({ kind: 'person', personId: GUID, personName: 'Alex DURAND' }, counts), { kind: 'person', days: 12.5, lines: 2, pos: ['97701', '97702'], name: 'Alex DURAND' });
    assert.equal(mainAction({ kind: 'po', po: '97701' }, counts).kind, 'po');
    assert.equal(mainAction({ kind: 'list' }, counts).kind, 'list');
    assert.deepEqual(mainAction({ kind: 'none' }, counts), { kind: 'none' });
    assert.deepEqual(mainAction({ kind: 'list' }, planCounts({ items: [{ status: 'confirmed', unit: 'day', quantity: 1, poNumber: '1' }] })), { kind: 'nothing', waiting: 1, attention: 0 });
    assert.deepEqual(mainAction({ kind: 'list' }, planCounts({ items: [{ status: 'needs_attention', unit: 'day', quantity: 1, poNumber: '1' }] })), { kind: 'nothing', waiting: 0, attention: 1 });
    assert.deepEqual(mainAction({ kind: 'list' }, planCounts({ items: [] })), { kind: 'nothing', waiting: 0, attention: 0 });
    assert.deepEqual(mainAction({ kind: 'person', personId: GUID, personName: 'A' }, null, { notFound: true }), { kind: 'nothing', here: true });
  });
});

describe('nobody stuck (1.77): "Receive in Talentia anyway…"', () => {
  it('takes a person\'s POs (tracker 0.33.0 `pos`) only well formed, 10 at most, on person contexts', () => {
    const pos = [{ po: '97701', company: '999001' }, { po: 97702, company: 'ACME_2' }, { po: '12a' }, { po: '97703', company: 'bad code!' }, 'x'];
    assert.deepEqual(contextOf({ kind: 'person', personId: GUID, personName: 'Alex DURAND', pos }).pos, [{ po: '97701', company: '999001' }, { po: '97702', company: 'ACME_2' }]);
    assert.equal(contextOf({ kind: 'person', personId: GUID, personName: 'Alex DURAND', pos: Array.from({ length: 12 }, (_, i) => ({ po: String(97700 + i), company: '999001' })) }).pos.length, 10);
    assert.equal('pos' in contextOf({ kind: 'person', personId: GUID, personName: 'Alex DURAND', pos: [] }), false);
    assert.equal('pos' in contextOf({ kind: 'person', personId: GUID, personName: 'Alex DURAND', pos: 'x' }), false);
    assert.equal('pos' in contextOf({ kind: 'po', po: '97701', pos: [{ po: '97702' }] }), false);
  });

  it('routes a PO to its Receive, a person to their PO (one), their POs (several) or their name; never a list or none', () => {
    assert.deepEqual(anywayRoute({ kind: 'po', po: '97701', company: '999001' }), { po: '97701', company: '999001' });
    assert.deepEqual(anywayRoute({ kind: 'po', po: '97701', line: '3' }), { po: '97701' });
    assert.deepEqual(anywayRoute({ kind: 'person', personName: 'Alex DURAND', pos: [{ po: '97701', company: '999001' }] }), { po: '97701', company: '999001' });
    assert.deepEqual(anywayRoute({ kind: 'person', personName: 'Alex DURAND', pos: [{ po: '97701', company: '999001' }, { po: '97702', company: '999001' }] }),
      { who: 'Alex DURAND', pos: [{ po: '97701', company: '999001' }, { po: '97702', company: '999001' }] });
    assert.deepEqual(anywayRoute({ kind: 'person', personName: 'Alex DURAND' }), { who: 'Alex DURAND' });
    assert.equal(anywayRoute({ kind: 'list' }), null);
    assert.equal(anywayRoute({ kind: 'none' }), null);
    assert.equal(anywayRoute(null), null);
  });

  it('builds PO Boost\'s address from checked parts only, and reads its POs back', () => {
    assert.equal(anywayHash({ po: '97701', company: '999001' }), '#orders?stage=active&po=97701&company=999001&receive=1');
    assert.equal(anywayHash({ who: 'Alex DURAND' }), '#orders?stage=active&who=Alex+DURAND');
    assert.equal(anywayHash({ who: 'Alex DURAND', pos: [{ po: '97701', company: '999001' }, { po: '97702' }, { po: 'x' }] }), '#orders?stage=active&who=Alex+DURAND&pos=999001%3A97701%2C%3A97702');
    for (const bad of [null, 'x', {}, { po: '97701&x=1' }, { po: '97701', company: '../x' }, { who: '  ' }]) assert.equal(anywayHash(bad), '', JSON.stringify(bad));
    assert.deepEqual(posOfParam('999001:97701,:97702,bad,1:x,a b:97703'), [{ company: '999001', po: '97701' }, { company: '', po: '97702' }]);
    assert.deepEqual(posOfParam(''), []);
  });

  it('finds a person by their family name (in capitals), else every word, accents and case aside', () => {
    const alex = personMatch('Alex DURAND');
    assert.equal(alex('consultant - a. durand'), true);
    assert.equal(alex('consultant - alex martin'), false);
    assert.equal(personMatch('Zoé Lefèvre')('mission zoe lefevre'), true);
    assert.equal(personMatch('Zoé Lefèvre')('mission zoe'), false);
    assert.equal(personMatch('  '), null);
  });
});
