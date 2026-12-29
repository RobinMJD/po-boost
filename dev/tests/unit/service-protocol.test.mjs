// The page channel and requests of connected services (1.75, lib/service-protocol.js, docs/companion.md): paths on the
// service's own site only, the page's messages and offers, the rate of offers, the manifest checked and compared, the
// headers of a request, the service's answers as plain messages, receipt acknowledgments and their idempotency keys, a
// snapshot's report. Made-up values (tracker.example.com, 999001, jdoe).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  pathOf, pageMessageOf, offerOf, rateCheck, helloAck, resultMessage, manifestOf, manifestChanges, actionPath, followPath, actionsAllowed, actionOf,
  requestOf, headersOf, answerProblem, answerTitle, canonicalLines, receiptKey, feedbackKey, receiptAck, snapshotReportOf, LIMITS,
  poInfoOf, openPageUrl, poPageOf, takesScopedSnapshot, VERSION_HEADER, hierarchyPath, hierarchyOf, HIERARCHY_LIMITS, closedPeriodOf,
} from '../../../extension/lib/service-protocol.js';

const ORIGIN = 'https://tracker.example.com';
const MANIFEST = {
  schema: 'companion.manifest', version: 1, revision: 28000000, provider: { name: 'Example tracker', version: '0.28.3' }, user: { name: 'Jane DOE' },
  openMonth: '2026-12', closesOn: '2026-12-16',
  antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, postHeaders: { 'X-Act-As-Session': 'none' },
  actions: [
    { id: 'reviewPlan', label: { en: 'Review the plan', fr: 'Revoir le plan' }, kind: 'reviewPlan', endpoint: { method: 'GET', path: '/api/po-boost/receipt-plan', query: { month: 'yyyy-MM' } } },
    { id: 'sendReceipts', label: 'Send results', kind: 'sendReceipts', endpoint: { method: 'POST', path: '/api/po-boost/receipts' } },
    { id: 'sendSnapshot', label: 'Send Talentia data', kind: 'sendSnapshot', endpoint: { method: 'POST', path: '/api/talentia/snapshots', apply: '/api/talentia/snapshots/{id}/apply', discard: '/api/talentia/snapshots/{id}/discard' } },
    { id: 'refreshSettings', label: 'New settings', kind: 'refreshSettings', endpoint: { method: 'GET', path: '/po-boost/organization.json' } },
    { id: 'toReceive', label: 'To receive', kind: 'openPage', endpoint: { path: '/projects', query: { tab: 'receive' } } },
    { id: 'later', label: 'Something new', kind: 'somethingNew', endpoint: { method: 'GET', path: '/x' } },
    { id: 'wrongMethod', label: 'Plan by POST', kind: 'reviewPlan', endpoint: { method: 'POST', path: '/api/plan' } },
  ],
};

describe('paths on the service\'s own site', () => {
  it('takes plain relative paths, the month parameter only', () => {
    assert.equal(pathOf('/api/po-boost/receipt-plan'), '/api/po-boost/receipt-plan');
    assert.equal(pathOf('/api/po-boost/receipt-plan', { query: { month: '2026-12' } }), '/api/po-boost/receipt-plan?month=2026-12');
    assert.equal(pathOf('/api/po-boost/receipt-plan?month=2026-12'), '/api/po-boost/receipt-plan?month=2026-12');
    assert.equal(pathOf('/po-boost/'), '/po-boost/');
  });
  it('refuses other sites, climbing, encodings, fragments and other parameters', () => {
    for (const bad of ['https://evil.example.com/x', '//evil.example.com/x', 'api/x', '/a/../b', '/a/./b', '/a/%2e%2e/b', '/a%2fb', '/a\\b', '/a#b', '/a b',
      '/a?month=2026-13', '/a?user=jdoe', '/a?month=2026-12?x', 'javascript:alert(1)', '/a//b', `/${'a'.repeat(300)}`, null, 42]) {
      assert.equal(pathOf(bad), null, String(bad));
    }
    assert.equal(pathOf('/a', { query: { month: '12-2026' } }), null);
  });
  it('fills openPage\'s fixed parameters, as declared only', () => {
    const fixed = { tab: 'receive' };
    assert.equal(pathOf('/projects', { fixed }), '/projects?tab=receive');
    assert.equal(pathOf('/projects?tab=other', { fixed }), null);
    // A name every object has is not a known parameter (1.98).
    for (const k of ['constructor', 'toString', 'valueOf']) assert.equal(pathOf(`/projects?${k}=receive`, { fixed }), null, k);
  });
});

describe('the page channel', () => {
  const hello = { channel: 'companion', v: 1, type: 'hello', id: 'a1b2c3', nonce: 'n0nce-abcdefghij', payload: { provider: 'Example tracker' } };
  it('accepts the page\'s own window and origin, the channel and version', () => {
    assert.deepEqual(pageMessageOf(hello, { sameWindow: true, origin: ORIGIN, expected: ORIGIN }), { type: 'hello', id: 'a1b2c3', nonce: 'n0nce-abcdefghij', payload: { context: { kind: 'none' } } });
    const offer = { ...hello, type: 'offer', payload: { action: 'reviewPlan', month: '2026-12' } };
    assert.deepEqual(pageMessageOf(offer, { sameWindow: true, origin: ORIGIN, expected: ORIGIN }).payload, { action: 'reviewPlan', month: '2026-12' });
  });
  it('ignores a frame, another origin, another channel or version, a short nonce, a large message, an unknown type', () => {
    const ok = { sameWindow: true, origin: ORIGIN, expected: ORIGIN };
    assert.equal(pageMessageOf(hello, { ...ok, sameWindow: false }), null);
    assert.equal(pageMessageOf(hello, { ...ok, origin: 'https://evil.example.com' }), null);
    assert.equal(pageMessageOf({ ...hello, channel: 'other' }, ok), null);
    assert.equal(pageMessageOf({ ...hello, v: 2 }, ok), null);
    assert.equal(pageMessageOf({ ...hello, nonce: 'short' }, ok), null);
    assert.equal(pageMessageOf({ ...hello, payload: { big: 'x'.repeat(LIMITS.message) } }, ok), null);
    assert.equal(pageMessageOf({ ...hello, type: 'result' }, ok), null);
    assert.equal(pageMessageOf({ ...hello, type: 'offer', payload: { action: 'deleteAll' } }, ok), null);
  });
  it('takes the three offers, a month as yyyy-MM', () => {
    assert.deepEqual(offerOf({ action: 'sendSnapshot' }), { action: 'sendSnapshot' });
    assert.deepEqual(offerOf({ action: 'refreshSettings', extra: 1 }), { action: 'refreshSettings' });
    assert.equal(offerOf({ action: 'reviewPlan', month: '2026-1' }), null);
    assert.equal(offerOf({ action: 'sendReceipts' }), null);
  });
  it('answers hello with PO Boost\'s product, version and protocols, and results with counts only', () => {
    assert.deepEqual(helloAck({ id: 'b1', nonce: 'n0nce-abcdefghij', version: '1.75.0' }).payload, { product: 'PO Boost', version: '1.75.0', protocols: [1], configured: true });
    const r = resultMessage({ id: 'c1', nonce: 'n0nce-abcdefghij', action: 'reviewPlan', status: 'weird', summary: `3 receipts\u200b · 54.75 days${'x'.repeat(300)}` });
    assert.equal(r.payload.status, 'failed');
    assert.equal(r.payload.summary.length, 200);
    assert.equal(r.payload.summary.includes('\u200b'), false);
  });
  it('allows five offers a minute', () => {
    let times = [];
    const t0 = Date.parse('2026-12-14T10:00:00Z');
    for (let i = 0; i < 5; i += 1) {
      const r = rateCheck(times, t0 + i * 1000);
      assert.equal(r.ok, true);
      times = r.times;
    }
    assert.equal(rateCheck(times, t0 + 10e3).ok, false);
    assert.equal(rateCheck(times, t0 + 61e3).ok, true);
  });
});

describe('the manifest', () => {
  it('keeps the actions PO Boost knows, by their kind\'s method, and says which it left out', () => {
    const { manifest } = manifestOf(JSON.stringify(MANIFEST));
    assert.deepEqual(manifest.actions.map((a) => a.kind), ['reviewPlan', 'sendReceipts', 'sendSnapshot', 'refreshSettings', 'openPage']);
    assert.deepEqual(manifest.ignored.map((x) => [x.id, x.why]), [['later', 'kind'], ['wrongMethod', 'method']]);
    assert.deepEqual(manifest.user, { name: 'Jane DOE' });
    assert.equal(manifest.revision, 28000000);
    assert.deepEqual(manifest.actions[1].label, { en: 'Send results', fr: 'Send results' });
  });
  it('refuses another schema, no revision, a security check or headers it cannot use, too large', () => {
    assert.deepEqual(manifestOf('{').problems, [{ key: 'svc.m.json' }]);
    assert.deepEqual(manifestOf({ ...MANIFEST, schema: 'x' }).problems, [{ key: 'svc.m.schema' }]);
    assert.deepEqual(manifestOf({ ...MANIFEST, revision: '3' }).problems, [{ key: 'svc.m.revision' }]);
    assert.ok(manifestOf({ ...MANIFEST, antiforgery: { path: 'https://evil.example.com/t', header: 'X-XSRF-TOKEN', field: 'token' } }).problems);
    assert.ok(manifestOf({ ...MANIFEST, postHeaders: { Cookie: 'a=b' } }).problems);
    assert.ok(manifestOf({ ...MANIFEST, postHeaders: { 'X-Companion': 'other' } }).problems);
    assert.deepEqual(manifestOf('x'.repeat(LIMITS.manifest + 1)).problems, [{ key: 'svc.m.tooLarge' }]);
  });
  it('leaves out an action leaving the site, and a snapshot without its follow-ups', () => {
    const { manifest } = manifestOf({ ...MANIFEST, actions: [
      { id: 'a', label: 'A', kind: 'reviewPlan', endpoint: { path: '//evil.example.com/plan' } },
      { id: 'b', label: 'B', kind: 'sendSnapshot', endpoint: { path: '/api/snapshots', apply: '/api/{id}/apply' } },
      { id: 'c', label: 'C', kind: 'reviewPlan', endpoint: { path: '/plan', query: { user: 'jdoe' } } },
    ] });
    assert.deepEqual(manifest.actions, []);
    assert.deepEqual(manifest.ignored.map((x) => x.why), ['path', 'path', 'query']);
  });
  it('compares revisions: a new action, an endpoint, the security check or headers are sensitive; a label is not', () => {
    const before = manifestOf(MANIFEST).manifest;
    assert.deepEqual(manifestChanges(before, manifestOf({ ...MANIFEST, revision: 28000001 }).manifest), []);
    const relabeled = manifestOf({ ...MANIFEST, actions: MANIFEST.actions.map((a) => (a.id === 'reviewPlan' ? { ...a, label: 'Receive' } : a)) }).manifest;
    assert.deepEqual(manifestChanges(before, relabeled).map((c) => [c.field, c.sensitive]), [['label', false]]);
    const moved = manifestOf({ ...MANIFEST, postHeaders: {}, actions: MANIFEST.actions.map((a) => (a.id === 'sendReceipts' ? { ...a, endpoint: { path: '/api/v2/receipts' } } : a)) }).manifest;
    assert.deepEqual(manifestChanges(before, moved).map((c) => [c.field, c.sensitive]), [['endpoint', true], ['postHeaders', true]]);
    // Only a fixed value: what changes is shown (1.93.1).
    const fixed = manifestOf({ ...MANIFEST, actions: MANIFEST.actions.map((a) => (a.id === 'toReceive' ? { ...a, endpoint: { path: '/projects', query: { tab: 'other' } } } : a)) }).manifest;
    const [change] = manifestChanges(before, fixed);
    assert.equal(change.field, 'endpoint');
    assert.match(change.before, /receive/);
    assert.match(change.after, /other/);
    assert.deepEqual(manifestChanges(null, before).filter((c) => c.field === 'action').length, 5);
  });
  it('gives each action\'s path, its features the settings allow', () => {
    const { manifest } = manifestOf(MANIFEST);
    const allowed = (f) => ['receivePlan', 'sendReceipts'].includes(f);
    assert.deepEqual(actionsAllowed(manifest, allowed).map((a) => a.kind), ['reviewPlan', 'sendReceipts', 'openPage']);
    assert.equal(actionOf(manifest, 'sendSnapshot', allowed), null);
    assert.equal(actionPath(actionOf(manifest, 'reviewPlan', allowed), { month: '2026-12' }), '/api/po-boost/receipt-plan?month=2026-12');
    assert.equal(actionPath(actionOf(manifest, 'openPage', allowed)), '/projects?tab=receive');
    const snap = actionOf(manifest, 'sendSnapshot', () => true);
    assert.equal(followPath(snap, 'apply', 'db2570ea-8537-45e7-bee2-3f18c6221080'), '/api/talentia/snapshots/db2570ea-8537-45e7-bee2-3f18c6221080/apply');
    assert.equal(followPath(snap, 'discard', '../x'), null);
  });
});

describe('requests and their headers', () => {
  it('checks a request again before it goes to the tab', () => {
    assert.equal(requestOf({ method: 'DELETE', path: '/x' }), null);
    assert.equal(requestOf({ method: 'GET', path: 'https://evil.example.com/' }), null);
    assert.equal(requestOf({ method: 'POST', path: '/x', idempotencyKey: 'a b' }), null);
    assert.equal(requestOf({ method: 'POST', path: '/x', body: { other: 1 } }), null);
    const r = requestOf({ method: 'POST', path: '/api/po-boost/receipts', body: { json: { a: 1 } }, idempotencyKey: '999001:97601:r3:2026-12-14:0123456789ab',
      post: { antiforgery: MANIFEST.antiforgery, headers: { 'X-Act-As-Session': 'none', Cookie: 'x', 'X-Companion': 'other', 'X-Long': 'é' } } });
    assert.deepEqual(r.post.headers, { 'X-Act-As-Session': 'none' });
    const file = requestOf({ method: 'POST', path: '/api/talentia/snapshots', body: { file: { name: 'companion-snapshot.json', text: '{}' } } });
    assert.deepEqual(file.body, { file: { field: 'files', name: 'companion-snapshot.json', type: 'application/json', text: '{}' } });
  });
  it('sends X-Companion always; on POST the token, the fixed headers and the idempotency key', () => {
    const get = requestOf({ method: 'GET', path: '/api/po-boost/receipt-plan', etag: '"abc"' });
    assert.deepEqual(headersOf(get), { 'X-Companion': 'po-boost/1', Accept: 'application/json', 'If-None-Match': '"abc"' });
    const post = requestOf({ method: 'POST', path: '/api/po-boost/receipts', body: { json: {} }, idempotencyKey: 'k1', post: { antiforgery: MANIFEST.antiforgery, headers: MANIFEST.postHeaders } });
    assert.deepEqual(headersOf(post, 'tok'), {
      'X-Companion': 'po-boost/1', Accept: 'application/json', 'X-Act-As-Session': 'none', 'X-XSRF-TOKEN': 'tok', 'Idempotency-Key': 'k1', 'Content-Type': 'application/json',
    });
  });
});

describe('the service\'s answers', () => {
  const p = (status, code, extra = {}) => answerProblem({ status, json: code ? { status, title: `Title of ${code}`, code } : null, ...extra });
  it('says each one plainly', () => {
    assert.equal(p(200), null);
    assert.equal(p(304), null);
    assert.equal(p(401).key, 'svc.err.signIn');
    assert.equal(p(0, null, { redirected: true }).key, 'svc.err.signIn');
    assert.equal(p(0, null, { noTab: true }).key, 'svc.err.noTab');
    assert.equal(p(403, 'forbidden').key, 'svc.err.refused');
    assert.equal(p(403).key, 'svc.err.refused');
    assert.equal(p(403, 'companion.same-origin-only').key, 'svc.err.refused');
    assert.equal(p(400, 'companion.unsupported-version').key, 'svc.err.version');
    assert.equal(p(409, 'actas.changed').key, 'svc.err.actAs');
    assert.equal(p(403, 'actas.blocked-companion').key, 'svc.err.actAs');
    assert.equal(p(409, 'poboost.idempotency-conflict').key, 'svc.err.conflict');
    assert.equal(p(403, 'poboost.own-work').key, 'svc.err.ownWork');
    assert.equal(p(404, 'poboost.po-unknown').key, 'svc.err.poUnknown');
    assert.equal(p(400, 'poboost.schema-invalid').key, 'svc.err.schema');
    assert.equal(p(400, 'plan.closed').key, 'svc.err.planWindow');
    assert.equal(p(400, 'request.antiforgery').key, 'svc.err.antiforgery');
    assert.equal(p(429).key, 'svc.err.rate');
    assert.deepEqual(p(500), { key: 'svc.err.other', params: { status: 500 } });
    assert.equal(answerTitle({ json: { title: 'Plain\u202e text' } }), 'Plain text');
  });
});

describe('a closed month received anyway (1.90)', () => {
  const refusal = (code, args) => ({ status: 400, json: { status: 400, code, title: code, args } });
  const closed = { month: '2026-12', closesOn: '2026-12-16', reason: 'closed', overridable: true, closedOn: '2026-12-16' };
  it('offers to go on only for a closed month the service lets the user override', () => {
    assert.deepEqual(closedPeriodOf(refusal('plan.closed', closed)), { month: '2026-12', closedOn: '2026-12-16' });
    assert.equal(closedPeriodOf(refusal('plan.closed', { ...closed, overridable: false })), null);
    assert.equal(closedPeriodOf(refusal('plan.closed', { ...closed, overridable: 'true' })), null, 'true only');
    assert.equal(closedPeriodOf(refusal('plan.closed', { month: '2026-12', closesOn: '2026-12-16' })), null, 'an older service: no fields, no way around it');
    assert.equal(closedPeriodOf(refusal('plan.closed', {})), null);
    assert.equal(closedPeriodOf(refusal('plan.closed', { ...closed, closedOn: '16/12/2026' })), null);
    assert.equal(closedPeriodOf(refusal('plan.future-month', { month: '2027-01', reason: 'notOpen', overridable: false })), null);
    assert.equal(closedPeriodOf(refusal('plan.future-month', { month: '2027-01', reason: 'closed', overridable: true, closedOn: '2027-01-16' })), null, 'never a month not open yet');
    assert.equal(closedPeriodOf({ ...refusal('plan.closed', closed), status: 403 }), null);
    assert.equal(answerProblem(refusal('plan.closed', closed)).key, 'svc.err.planWindow', 'said as before');
  });
  it('asks the plan with acknowledgeClosedPeriod=true when told to, with any scope', () => {
    const action = { path: '/api/po-boost/receipt-plan', query: ['month', 'personId', 'po', 'company', 'line'] };
    assert.equal(actionPath(action, { month: '2026-12' }), '/api/po-boost/receipt-plan?month=2026-12');
    assert.equal(actionPath(action, { month: '2026-12', acknowledgeClosedPeriod: true }), '/api/po-boost/receipt-plan?month=2026-12&acknowledgeClosedPeriod=true');
    assert.equal(actionPath(action, { month: '2026-12', scope: { po: '999001', company: 'CC-TEST' }, acknowledgeClosedPeriod: true }),
      '/api/po-boost/receipt-plan?month=2026-12&po=999001&company=CC-TEST&acknowledgeClosedPeriod=true');
    assert.equal(pathOf('/api/po-boost/receipt-plan?month=2026-12&acknowledgeClosedPeriod=false'), null, 'true only');
  });
});

describe('receipt acknowledgments', () => {
  const lines = [{ lineId: '9760102', unit: 'day', quantity: 4, planRef: 'rp_b', planRevision: 1 }, { lineId: '9760101', unit: 'day', quantity: 6.25, planRef: 'rp_a', planRevision: 2 }];
  it('keys a receipt by its PO, number, date and lines (sorted, 4 decimals)', async () => {
    assert.equal(canonicalLines(lines), '9760101=day:6.25;9760102=day:4');
    assert.equal(canonicalLines([{ lineId: '1', unit: 'day', quantity: 1 / 3 }]), '1=day:0.3333');
    const key = await receiptKey({ company: '999001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines });
    assert.match(key, /^999001:97601:r3:2026-12-14:[0-9a-f]{12}$/);
    assert.equal(key, await receiptKey({ company: '999001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines: [...lines].reverse() }));
    assert.notEqual(key, await receiptKey({ company: '999001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines: [lines[0]] }));
    assert.equal(feedbackKey({ planRef: 'rp_a', planRevision: 2, outcome: 'check_failed' }), 'rp_a:2:check_failed');
  });
  it('holds days only, verified, the login Talentia knows', () => {
    assert.equal(receiptAck({ company: '999001', poNumber: '97601', lines }).verified, false, 'verified only when read back in Talentia (1.76)');
    const body = receiptAck({ company: '999001', poNumber: '97601', receiptNo: 3, date: '2026-12-14', lines, reason: 'partial', talentiaUser: 'jdoe', verified: true });
    assert.deepEqual(body, {
      schema: 'companion.receipt', version: 1, company: '999001', poNumber: '97601', talentiaReceiptNo: '3', date: '2026-12-14',
      lines: [{ lineId: '9760102', unit: 'day', quantity: 4, planRef: 'rp_b', planRevision: 1 }, { lineId: '9760101', unit: 'day', quantity: 6.25, planRef: 'rp_a', planRevision: 2 }],
      outcome: 'received', reason: 'partial', talentiaUser: 'jdoe', verified: true,
    });
    assert.equal(/amount|price|name/i.test(JSON.stringify(body)), false);
  });
});

describe('a snapshot\'s report', () => {
  it('counts what the dry run would change, the companies left out', () => {
    const r = snapshotReportOf({
      id: 'db2570ea-8537-45e7-bee2-3f18c6221080', status: 'DryRun', source: 'file', beforeGoLive: false, incomplete: true,
      report: { parse: { refused: [{ company: '999009', reason: 'scope' }] }, plan: { posCreated: 4, linesAdded: 8, receiptsAdded: 4, receiptsFlagged: [{ poNumber: '97610' }], proposals: [], closedMonthFills: [], suppliersCreated: [] }, result: null },
    });
    assert.equal(r.id, 'db2570ea-8537-45e7-bee2-3f18c6221080');
    assert.deepEqual([r.counts.posCreated, r.counts.linesAdded, r.counts.receiptsAdded, r.counts.receiptsFlagged, r.counts.proposals], [4, 8, 4, 1, 0]);
    assert.deepEqual(r.outside, ['999009']);
    assert.equal(r.incomplete, true);
    assert.equal(r.applied, false);
    const applied = snapshotReportOf({ id: 'x1', status: 'Applied', report: { plan: { posCreated: 4 }, result: { posCreated: 3 } } });
    assert.equal(applied.counts.posCreated, 3);
    assert.equal(applied.applied, true);
  });
});

describe('a PO\'s figures, its page and the version header (1.82)', () => {
  const SITE = 'https://tracker.example.test';
  const raw = {
    ...MANIFEST, nextClosesOn: '2027-01-15', features: ['receiptAck', 'scopedSnapshot'],
    actions: [
      { id: 'poInfo', label: 'PO figures', kind: 'poInfo', endpoint: { method: 'GET', path: '/api/po-boost/po-info', query: ['po', 'company'] } },
      { id: 'openPo', label: { en: 'Open in the tracker', fr: 'Ouvrir dans le suivi' }, kind: 'openPage', endpoint: { path: '/pos', query: { poNumber: '{po}', company: '{company}' } } },
      { id: 'toReceive', label: 'To receive', kind: 'openPage', endpoint: { path: '/pos', query: { tab: 'receive' } } },
      { id: 'poOnly', label: 'PO only', kind: 'poInfo', endpoint: { path: '/api/po-info', query: ['po'] } },
      { id: 'otherHolder', label: 'Other', kind: 'openPage', endpoint: { path: '/pos', query: { who: '{person}' } } },
    ],
  };
  const { manifest } = manifestOf(raw);
  it('reads poInfo with both its parameters, openPage placeholders and nextClosesOn; ignores the rest', () => {
    assert.equal(manifest.nextClosesOn, '2027-01-15');
    assert.deepEqual(manifest.actions.map((a) => a.id), ['poInfo', 'openPo', 'toReceive']);
    assert.deepEqual(manifest.ignored.map((x) => [x.id, x.why]), [['poOnly', 'query'], ['otherHolder', 'query']]);
    const info = actionOf(manifest, 'poInfo', (f) => f === 'receivePlan');
    assert.equal(actionPath(info, { scope: { po: '999001', company: 'CC-TEST' } }), '/api/po-boost/po-info?po=999001&company=CC-TEST');
    assert.equal(actionOf(manifest, 'poInfo', () => false), null, 'the receipt plan\'s ceiling');
    assert.equal(manifestOf({ ...raw, nextClosesOn: '15/01/2027' }).manifest.nextClosesOn, null);
  });
  it('opens a PO\'s page on the service\'s own site, its placeholders filled and checked', () => {
    const page = poPageOf(manifest);
    assert.equal(page.id, 'openPo');
    assert.equal(openPageUrl(page, SITE, { po: '999001', company: 'CC-TEST' }), `${SITE}/pos?poNumber=999001&company=CC-TEST`);
    assert.equal(openPageUrl(page, SITE, { po: '99x', company: 'CC-TEST' }), null);
    assert.equal(openPageUrl(page, SITE, { po: '999001', company: 'a&b=c' }), null);
    assert.equal(openPageUrl(page, SITE, { po: '999001' }), null);
    assert.equal(actionPath(page), null, 'never opened without its PO');
    assert.equal(openPageUrl(manifest.actions[2], SITE, { po: '999001' }), null, 'no placeholder: an ordinary page');
    // A change of placeholders is a change of endpoint.
    const moved = manifestOf({ ...raw, actions: raw.actions.map((a) => (a.id === 'openPo' ? { ...a, endpoint: { path: '/pos', query: { poNumber: '{company}', company: '{po}' } } } : a)) }).manifest;
    assert.ok(manifestChanges(moved, manifest).some((c) => c.id === 'openPo' && c.field === 'endpoint'));
  });
  it('takes a scoped snapshot only when the service lists it', () => {
    assert.equal(takesScopedSnapshot(manifest), true);
    assert.equal(takesScopedSnapshot(manifestOf({ ...raw, features: ['receiptAck'] }).manifest), false);
    assert.equal(takesScopedSnapshot(manifestOf({ ...raw, features: undefined }).manifest), false);
  });
  it('sends its version with X-Companion, a plain semver only; never a manifest\'s own', () => {
    const get = requestOf({ method: 'GET', path: '/api/po-boost/po-info?po=999001&company=CC-TEST' });
    assert.deepEqual(headersOf(get, null, '1.82.0'), { 'X-Companion': 'po-boost/1', [VERSION_HEADER]: '1.82.0', Accept: 'application/json' });
    assert.equal(headersOf(get, null, '1.82.0-beta')[VERSION_HEADER], undefined);
    assert.equal(headersOf(get)[VERSION_HEADER], undefined);
    const post = requestOf({ method: 'POST', path: '/x', post: { headers: { 'X-Companion-Version': '9.9.9', 'X-Act-As-Session': 'none' } } });
    assert.deepEqual(post.post.headers, { 'X-Act-As-Session': 'none' });
    assert.deepEqual(manifestOf({ ...raw, postHeaders: { 'X-Companion-Version': '9.9.9' } }).problems?.map((p) => p.key), ['svc.m.postHeaders']);
  });
  it('reads a PO\'s figures: days only, rows as given, beyond the PO never to receive', () => {
    const answer = {
      po: '999001', company: 'CC-TEST', unit: 'day', ordered: 20, validated: 22, received: 15, toReceive: 5, closesOn: '2027-01-15', lang: 'fr',
      rows: [
        { personName: 'Test PERSON', month: '2026-11', validated: 10, received: 10, toReceive: 0, status: 'received' },
        { personName: 'Autres', month: '2026-12', validated: 7, received: 2, toReceive: 5, status: 'toReceive' },
        { personName: 'Test PERSON', month: '2026-12', validated: 5, received: 0, toReceive: 2, status: 'overPo' },
        { personName: 'Test PERSON', month: '2026-12', validated: 0, received: 0, toReceive: 0, status: 'somethingNew', extra: 1 },
        { personName: 'Bad', month: '12/2026', status: 'received' },
      ],
      notes: ['5 jours validés à réceptionner avant le 2027-01-15', '<b>x</b>', `Ouvrir dans le suivi : ${SITE}/pos?po=abc`],
      url: `${SITE}/pos?po=abc`, syncedAt: '2026-12-15T07:30:00Z', syncedBy: 'Test PERSON', stale: true, budgetIds: ['X-1'],
    };
    const { info } = poInfoOf(answer, { po: '999001', company: 'CC-TEST', origin: SITE });
    assert.equal(info.toReceive, 5);
    assert.equal(info.over, 2);
    assert.equal(info.lang, 'fr');
    assert.deepEqual(info.rows.map((r) => [r.name, r.status, r.toReceive, r.over]), [['Test PERSON', 'received', 0, 0], ['Autres', 'toReceive', 5, 0], ['Test PERSON', 'overPo', 0, 2], ['Test PERSON', 'somethingNew', 0, 0]]);
    assert.equal(info.url, `${SITE}/pos?po=abc`);
    assert.equal(info.syncedAt, '2026-12-15T07:30:00.000Z');
    assert.equal(info.stale, true);
    assert.equal(poInfoOf(JSON.stringify(answer), { po: '999001', origin: SITE }).info.po, '999001');
    // Another PO, company, unit or site: not this PO's figures.
    assert.equal(poInfoOf(answer, { po: '999002' }), null);
    assert.equal(poInfoOf(answer, { po: '999001', company: 'OTHER' }), null);
    assert.equal(poInfoOf({ ...answer, unit: 'eur' }, { po: '999001' }), null);
    assert.equal(poInfoOf(answer, { po: '999001', origin: 'https://other.example.test' }).info.url, null);
    assert.equal(poInfoOf({ ...answer, url: 'http://tracker.example.test/x' }, { po: '999001' }).info.url, null);
    assert.equal(poInfoOf('not json', { po: '999001' }), null);
  });
});

describe('budget lines and projects (1.89)', () => {
  const raw = {
    ...MANIFEST,
    actions: [
      { id: 'tree', label: 'Budget lines', kind: 'hierarchy', endpoint: { method: 'GET', path: '/api/po-boost/hierarchy', query: ['budget', 'fy', 'project', 'po', 'company', 'later'] } },
      { id: 'treeNoYear', label: 'Budget lines', kind: 'hierarchy', endpoint: { path: '/api/tree' } },
      { id: 'treeFixed', label: 'Budget lines', kind: 'hierarchy', endpoint: { path: '/api/tree2', query: { view: 'view' } } },
      { id: 'treeBad', label: 'Budget lines', kind: 'hierarchy', endpoint: { path: '/api/tree3', query: { fy: '2026' } } },
      { id: 'treePost', label: 'Budget lines', kind: 'hierarchy', endpoint: { method: 'POST', path: '/api/tree4' } },
    ],
  };
  const { manifest } = manifestOf(raw);
  it('reads the action: its year sent only when its endpoint lists it, nothing else ever sent', () => {
    assert.deepEqual(manifest.actions.map((a) => a.id), ['tree', 'treeNoYear', 'treeFixed']);
    assert.deepEqual(manifest.ignored.map((x) => x.id).sort(), ['treeBad', 'treePost']);
    const tree = actionOf(manifest, 'hierarchy', (f) => f === 'hierarchy');
    assert.equal(tree.id, 'tree');
    assert.equal(actionOf(manifest, 'hierarchy', () => false), null, 'denied by default: the organization allows it');
    assert.equal(hierarchyPath(tree, { fy: 2026 }), '/api/po-boost/hierarchy?fy=2026');
    assert.equal(hierarchyPath(tree), '/api/po-boost/hierarchy');
    assert.equal(hierarchyPath(tree, { fy: 1999 }), '/api/po-boost/hierarchy');
    assert.equal(hierarchyPath(manifest.actions[1], { fy: 2026 }), '/api/tree');
    assert.equal(hierarchyPath(manifest.actions.find((a) => a.kind === 'reviewPlan'), { fy: 2026 }), null);
    assert.ok(requestOf({ method: 'GET', path: '/api/po-boost/hierarchy?fy=2026' }), 'the year passes the request checks');
    assert.equal(requestOf({ method: 'GET', path: '/api/po-boost/hierarchy?fy=26' }), null);
  });
  it('reads the tree: known fields only, no names, unknown issues kept, a null code kept', () => {
    const line = (number, extra = {}) => ({ number, from: '2026-01', to: '2026-12', unit: 'day', days: { ordered: 10, consumed: 4, validated: 3, received: null }, resourceCount: 1, issues: [], ...extra });
    const answer = {
      fiscalYear: 2026, extra: 'ignored',
      budgetLines: [
        {
          code: 'BUD-TEST-1', fiscalYear: 2026, label: 'Test budget', days: { ordered: 20, consumed: 18.5, validated: 15, received: 12 }, resourceCount: 2, issues: ['nearOrdered', 'nearOrdered', 'later'],
          people: [{ name: 'Test PERSON' }],
          projects: [{
            code: 'PRJ-TEST', label: 'Test project', kind: 'initiative', status: 'running', days: { ordered: 20, consumed: 18.5, validated: 15, received: 12 }, resourceCount: 2, issues: [],
            orders: [
              { number: '999001', company: 'CC-TEST', kind: 'timeAndMaterials', from: '2026-01', to: '2026-12', days: { ordered: 20 }, resourceCount: 2, issues: [], personName: 'Test PERSON',
                orderLines: [line(1, { personName: 'Test PERSON' }), line('2'), line(3, { unit: 'eur' }), line('x')] },
              { number: 'PO-X', company: 'CC-TEST', days: {}, orderLines: [] },
              { number: 999002, company: 'a&b', days: {}, issues: ['noLine'] },
            ],
          }],
        },
        { code: null, label: 'To confirm', days: { ordered: 2, consumed: 1, validated: 0, received: 0 }, issues: ['budgetToConfirm'], projects: [{ code: null, label: 'No project', days: {}, orders: [] }] },
        'not a node',
      ],
    };
    const { tree } = hierarchyOf(answer);
    assert.equal(tree.fiscalYear, 2026);
    assert.equal(tree.cut, false);
    assert.equal(tree.budgetLines.length, 2);
    const [b, none] = tree.budgetLines;
    assert.deepEqual(b.issues, ['nearOrdered', 'later']);
    assert.equal('people' in b, false);
    assert.deepEqual(b.days, { ordered: 20, consumed: 18.5, validated: 15, received: 12 });
    const p = b.projects[0];
    assert.deepEqual([p.code, p.label, p.kind, p.status], ['PRJ-TEST', 'Test project', 'initiative', 'running']);
    assert.deepEqual(p.orders.map((o) => [o.number, o.company]), [['999001', 'CC-TEST'], ['999002', null]]);
    const o = p.orders[0];
    assert.equal('personName' in o, false);
    assert.deepEqual(o.days, { ordered: 20, consumed: null, validated: null, received: null });
    assert.deepEqual(o.orderLines.map((l) => [l.number, l.days.received, 'personName' in l]), [['1', null, false], ['2', null, false]]);
    assert.deepEqual(p.orders[1].orderLines, []);
    assert.deepEqual([none.code, none.issues, none.projects[0].code], [null, ['budgetToConfirm'], null]);
    assert.ok(!JSON.stringify(tree).includes('Test PERSON'), 'never a name');
    assert.equal(hierarchyOf(JSON.stringify(answer)).tree.budgetLines.length, 2);
    assert.equal(hierarchyOf({ fiscalYear: 2026 }), null);
    assert.equal(hierarchyOf('not json'), null);
    assert.deepEqual(hierarchyOf({ budgetLines: [] }).tree, { fiscalYear: null, budgetLines: [], cut: false });
  });
  it('stops at its limit of nodes and says so', () => {
    const many = { budgetLines: Array.from({ length: HIERARCHY_LIMITS.nodes + 5 }, (_, i) => ({ code: `BUD-TEST-${i}`, days: {} })) };
    const { tree } = hierarchyOf(many);
    assert.equal(tree.budgetLines.length, HIERARCHY_LIMITS.nodes);
    assert.equal(tree.cut, true);
  });
  it('reads a PO\'s project and its lines\' budget lines when given; an older answer has none', () => {
    const base = { po: '999001', company: 'CC-TEST', unit: 'day', ordered: 20, validated: 10, received: 5, toReceive: 5, rows: [] };
    assert.deepEqual(poInfoOf(base, { po: '999001' }).info.lines, []);
    assert.equal(poInfoOf(base, { po: '999001' }).info.project, null);
    const { info } = poInfoOf({
      ...base, project: { code: 'PRJ-TEST', name: 'Test project', kind: 'project', owner: 'Test PERSON' },
      lines: [
        { number: 1, from: '2026-01', to: '2026-06', budgetLine: { code: 'BUD-TEST-1', fiscalYear: 2026 }, project: { code: 'PRJ-TEST-2', name: 'Other test project', kind: 'initiative' } },
        { number: '2', from: '2026-07', to: '13/2026' },
        { number: 'x' },
      ],
    }, { po: '999001' });
    assert.deepEqual(info.project, { code: 'PRJ-TEST', name: 'Test project', kind: 'project' });
    assert.deepEqual(info.lines, [
      { number: '1', from: '2026-01', to: '2026-06', budgetLine: { code: 'BUD-TEST-1', fiscalYear: 2026 }, project: { code: 'PRJ-TEST-2', name: 'Other test project', kind: 'initiative' } },
      { number: '2', from: '2026-07', to: null, budgetLine: null, project: null },
    ]);
  });
});
