// A mock of a service PO Boost works with through its tab (1.75, docs/companion.md): a consumption tracker on this
// computer, made-up data only, as its protocol says (companion/1, the tracker's contract): a cookie session, the
// same-origin checks, antiforgery, fixed POST headers, the manifest (its revision can be raised), the receipt plan with
// its ETag, receipt acknowledgments (idempotency, 201/200/409/403/404/400), snapshots (dry run, apply, discard), acting as
// someone, a rate limit, 401 when signed out; and a page, /to-receive, whose "Send to PO Boost" buttons run the handshake.
// Tracker 0.30.0 (1.76, 1.76.1, its docs/po-boost-api.md): pages with a context (a person /team/<id>, a PO
// /pos?po=<number>, a focused line &line=<Talentia line id>, the list /pos or /to-receive, none /own or another tab of
// /pos), a hello on load and on each in-app arrival (pushState, a query change included), `none` after 3 s while a
// context is not learned (`contextDelay`), the plan for the offer's month filtered by person (each item that person's
// share: `<ref>/p/<12 hex>`), PO (and its company) or line, an ETag per month and filter, `validated`/`received`, 404
// `not-found` out of scope, 400 `plan.filter-invalid` for another shape, the manifest's `user.firstName`.
// Tracker 0.33.0 (1.77): the manifest's `features` (`finalReceipt`, scenario `finalReceipt`), `final` on acknowledgments
// (the closing receipt, its other acknowledgments, `po-closed-in-talentia`, `final-mismatch`, `final-not-cancellable`,
// `final-invalid`), a closed PO never offered again, and a person page's `pos` (setPeople: `{ id, name, pos }`).
// Tracker 0.34.0 (PO Boost 1.79): the feature `autoReceipt` (scenario `autoReceipt`): snapshots of export schema 1.0 to
// 1.3 (1.3 only with the feature; each PO's `autoReceipt` true marks it, a later false clears the mark: `autoPos`), and
// the feedback `auto_receipt` (`verified: false`, every line's `quantity: null`, no `talentiaReceiptNo`, `final` or
// `reason`; otherwise 400 with `args.field`; a replay of the same key: the first answer, other content: 409).
// Tracker 0.36 (PO Boost 1.82): a PO's figures (`poInfo`, scenario `poInfo`: { 'company|po': body }, else 404), the
// page of a PO (`openPo`, `{po}`/`{company}`), the next deadline (`nextClosesOn`), and the feature `scopedSnapshot`
// (scenario `scopedSnapshot`): snapshots of export schema 1.4 (1.3, `generator`, each PO's `readAt`, `scope.pos`) and a
// page button offering a snapshot of the page's PO or person only. Tracker 0.39.0: a PO's figures say how they were last
// synced (`syncedAt`, `syncedBy`, `syncVia`; an applied snapshot syncs its POs), `X-Companion-Version` kept
// (`companionVersion`). Tracker 0.39.1: the page takes `progress` (window.progressSeen, data-progress).
// Tracker 0.47 (PO Boost 1.89): the budget lines' tree (`hierarchy`, scenario `hierarchy`: a body, or (fy) → a body or
// null for 404; 400 `poboost.hierarchy-invalid` with `args.field` for a year that is not one), and a PO's figures with
// its project and lines (given in scenario `poInfo`).
// Tracker 0.49 (PO Boost 1.90): a closed month received anyway (scenario `closedPeriod`: { closedOn, overridable = true,
// legacy = false }): the plan's month refused (400 plan.closed, `args.reason` closed, `overridable`, `closedOn`; legacy:
// none of them) unless asked with acknowledgeClosedPeriod=true and overridable: then the plan with `override` and a
// `warning`, under the same ETag as without the flag; receipts answered with `override`. A month not open yet:
// plan.future-month with `reason` notOpen, never overridable.
// Usage: const t = await startMockTracker({ port: 0 }); … t.setPlan(plan); t.setScenario({ actAs: true }); await t.close();
import http from 'node:http';
import crypto from 'node:crypto';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);
const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
const problem = (res, status, code, title = code) => json(res, status, { status, title, code, args: {}, traceId: crypto.randomUUID() });
const problemArgs = (res, status, code, args) => json(res, status, { status, title: code, code, args, traceId: crypto.randomUUID() });

export async function startMockTracker({ port = 0, host = '127.0.0.1', name = 'Example tracker', userName = 'Jane DOE', settings = null } = {}) {
  if (!LOOPBACK.has(host)) throw new Error(`mock-tracker: ${host} is not this computer`);
  const state = {
    sessions: new Map(), // session id → { user, token }
    revision: 28000000,
    plan: null,
    planEtag: null,
    receipts: new Map(), // idempotency key → { content, answer, msg }
    // Tracker 0.33.0 (1.77): the POs a final receipt closed (company|poNumber → { on, receiptNo, talentiaUser }).
    closedPos: new Map(),
    // Tracker 0.34.0: the POs a snapshot marked received automatically (company|poNumber).
    autoPos: new Set(),
    snapshotDocs: new Map(), // id → the document sent
    snapshots: new Map(), // id → dto
    people: [], // { id, name } the user may receive for
    calls: [], // { method, path, headers, body }
    scenario: { finalReceipt: true, autoReceipt: false, contextDelay: 0, filterInvalid: false, actAs: false, rateLimit: 60, ownWork: [], unknownPos: [], schemaInvalid: false, failPlanWindow: null, dropActions: [], refuseSameOrigin: false, relabel: null, moveReceipts: false, version: false, forbidden: false, badToken: false, notModified: false, poInfo: null, scopedSnapshot: false, nextClosesOn: null, hierarchy: null, closedPeriod: null },
    rate: [],
    settings,
  };
  let origin = '';
  // Its cookie's name says its port: cookies are kept by host, not port, and two mocks on this computer must not share one.
  let cookie = 'trk_session';
  const sessionOf = (req) => {
    const m = new RegExp(`(?:^|;\\s*)${cookie}=([A-Za-z0-9-]+)`).exec(req.headers.cookie || '');
    return m ? state.sessions.get(m[1]) || null : null;
  };

  function manifest(user) {
    const all = [
      { id: 'reviewPlan', label: { en: "Review & receive this month's plan", fr: 'Vérifier et réceptionner le plan du mois' }, kind: 'reviewPlan',
        endpoint: { method: 'GET', path: '/api/po-boost/receipt-plan', query: ['month', 'personId', 'po', 'company', 'line'] } },
      { id: 'sendReceipts', label: { en: 'Send receipt results to the tracker', fr: 'Envoyer les résultats des réceptions au suivi' }, kind: 'sendReceipts',
        endpoint: { method: 'POST', path: state.scenario.moveReceipts ? '/api/po-boost/v2/receipts' : '/api/po-boost/receipts' } },
      { id: 'sendSnapshot', label: { en: 'Send Talentia data (days only)', fr: 'Envoyer les données Talentia (jours uniquement)' }, kind: 'sendSnapshot',
        endpoint: { method: 'POST', path: '/api/talentia/snapshots', apply: '/api/talentia/snapshots/{id}/apply', discard: '/api/talentia/snapshots/{id}/discard' } },
      { id: 'refreshSettings', label: { en: 'Check for new settings', fr: 'Vérifier les nouveaux paramètres' }, kind: 'refreshSettings',
        endpoint: { method: 'GET', path: '/po-boost/organization.json' } },
      { id: 'openToReceive', label: { en: 'Open To receive', fr: 'Ouvrir À réceptionner' }, kind: 'openPage', endpoint: { method: 'GET', path: '/to-receive' } },
      ...(state.scenario.poInfo ? [
        { id: 'poInfo', label: { en: 'Figures of this PO', fr: 'Chiffres de cette commande' }, kind: 'poInfo', endpoint: { method: 'GET', path: '/api/po-boost/po-info', query: ['po', 'company'] } },
        { id: 'openPo', label: { en: 'Open in the tracker', fr: 'Ouvrir dans le suivi' }, kind: 'openPage', endpoint: { method: 'GET', path: '/pos', query: { po: '{po}', company: '{company}' } } },
      ] : []),
      ...(state.scenario.hierarchy ? [
        { id: 'hierarchy', label: { en: 'Budget lines and projects', fr: 'Lignes budgétaires et projets' }, kind: 'hierarchy',
          endpoint: { method: 'GET', path: '/api/po-boost/hierarchy', query: ['budget', 'fy', 'project', 'po', 'company'] } },
      ] : []),
      { id: 'unknownKind', label: 'Something new', kind: 'somethingNew', endpoint: { method: 'GET', path: '/x' } },
    ];
    // The month PO Boost receives now: the plan's (its own month), as the tracker's open month.
    const month = state.plan?.month || new Date().toISOString().slice(0, 7);
    return {
      schema: 'companion.manifest', version: 1, revision: state.revision, provider: { name, version: state.scenario.finalReceipt ? '0.33.0' : '0.30.0' }, user: { name: user, firstName: user.split(' ')[0] },
      ...(state.scenario.finalReceipt || state.scenario.autoReceipt || state.scenario.scopedSnapshot
        ? { features: [...(state.scenario.finalReceipt ? ['finalReceipt'] : []), ...(state.scenario.autoReceipt ? ['autoReceipt'] : []), ...(state.scenario.scopedSnapshot ? ['scopedSnapshot'] : []), 'somethingLater'] } : {}),
      openMonth: month, closesOn: `${month}-28`, ...(state.scenario.nextClosesOn ? { nextClosesOn: state.scenario.nextClosesOn } : {}),
      antiforgery: { path: '/api/antiforgery', header: 'X-XSRF-TOKEN', field: 'token' }, postHeaders: { 'X-Act-As-Session': 'none' },
      actions: all.filter((a) => !state.scenario.dropActions.includes(a.id)).map((a) => (state.scenario.relabel && a.id === 'reviewPlan' ? { ...a, label: state.scenario.relabel } : a)),
    };
  }

  function page(title) {
    // The tracker's page: the handshake, then its buttons (an offer each, no data); each result shown in #log.
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px system-ui,sans-serif;margin:0;background:#f6f7fb;color:#1c2230}header{background:#1f3a8a;color:#fff;padding:14px 24px;font-weight:600}
main{padding:24px;max-width:900px}.card{background:#fff;border:1px solid #dde2ec;border-radius:12px;padding:20px;margin-bottom:16px}
button{font:inherit;font-weight:600;padding:9px 16px;border-radius:9px;border:1px solid #2456d8;background:#2456d8;color:#fff;margin:4px 8px 4px 0;cursor:pointer}
button.ghost{background:#fff;color:#2456d8}#setup{display:none}#log{font-size:13px;color:#475069}table{border-collapse:collapse;width:100%}td,th{padding:6px 8px;border-bottom:1px solid #eef1f6;text-align:left}</style></head>
<body><header>${name} · ${title}</header><main>
<div class="card"><h2 style="margin-top:0">To receive</h2><table><tr><th>PO</th><th>Line</th><th>Validated days</th></tr>${(state.plan?.items || []).filter((i) => i.status === 'approved').map((i) => `<tr><td>${i.poNumber}</td><td>${i.lineId}</td><td>${i.quantity ?? '—'}</td></tr>`).join('')}</table></div>
<div class="card" id="po-boost"><div id="setup" data-testid="trk-setup">PO Boost is not set up here: ask your administrator. <button class="ghost" id="again" data-testid="trk-again">Check again</button></div>
<div id="buttons" hidden><button id="send-plan" data-testid="trk-send-plan">Send to PO Boost</button><button id="send-snapshot" class="ghost" data-testid="trk-send-snapshot">Send Talentia data from PO Boost</button><button id="send-settings" class="ghost" data-testid="trk-send-settings">Send settings to PO Boost</button><button id="send-snapshot-here" class="ghost" data-testid="trk-send-snapshot-here">Refresh this from Talentia</button></div>
<p id="log" data-testid="trk-log" aria-live="polite"></p>
<nav data-testid="trk-nav">${state.people.map((pp) => `<a href="/team/${pp.id}" data-nav data-testid="trk-nav-person-${pp.id}">${pp.name}</a>`).join(' · ')}
 · <a href="/pos" data-nav data-testid="trk-nav-list">To receive</a> · <a href="/own" data-nav data-testid="trk-nav-own">My own work</a></nav>
<p data-testid="trk-context" id="context"></p></div></main>
<script>
(() => {
  const ORIGIN = location.origin;
  const PEOPLE = ${JSON.stringify(state.people.map((x) => (Array.isArray(x.pos) ? { ...x, pos: x.pos.filter((q) => !state.autoPos.has(`${q.company}|${q.po}`)) } : x)))};
  const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
  // The page load's nonce: every hello of this load (each arrival on a page) carries it.
  let nonce = rnd(16);
  let acked = false;
  // What the page shows: a person, a PO (or one of its lines), a list, or the user's own work (none).
  const DELAY = ${Number(state.scenario.contextDelay) || 0};
  function contextNow() {
    const p = location.pathname;
    const q = new URLSearchParams(location.search);
    // (Path segments, not regular expressions: this script is written inside a template string.)
    const parts = p.split('/').filter(Boolean);
    if (parts[0] === 'team' && parts.length === 2) {
      // 0.33.0: the person's POs the viewer may receive (10 at most), omitted when none.
      const who = PEOPLE.find((x) => x.id === parts[1]) || { name: 'Unknown PERSON' };
      return { kind: 'person', personId: parts[1], personName: who.name, ...(who.pos && who.pos.length ? { pos: who.pos.slice(0, 10) } : {}) };
    }
    if (p === '/pos' && q.get('po')) return { kind: 'po', po: q.get('po'), company: '999001', ...(q.get('line') ? { line: q.get('line') } : {}) };
    if (p === '/pos' && q.get('tab') && q.get('tab') !== 'receive') return { kind: 'none' };
    if (p === '/own') return { kind: 'none' };
    return { kind: 'list' };
  }
  const scopeNow = () => {
    const c = contextNow();
    return c.kind === 'person' ? { personId: c.personId } : c.kind === 'po' ? (c.line ? { po: c.po, line: c.line } : { po: c.po, company: c.company }) : undefined;
  };
  const send = (type, payload) => window.postMessage({ channel: 'companion', v: 1, type, id: rnd(8), nonce, payload }, ORIGIN);
  const log = (t) => { document.getElementById('log').textContent = t; };
  function hello(context = contextNow()) {
    acked = false;
    document.getElementById('context').textContent = context.kind + (context.personName ? ': ' + context.personName : context.po ? ': PO ' + context.po + (context.line ? ' line ' + context.line : '') : '');
    send('hello', { provider: ${JSON.stringify(name)}, version: '0.30.0', manifest: '/api/po-boost/manifest', context });
    setTimeout(() => { if (!acked) document.getElementById('setup').style.display = 'block'; }, 1500);
  }
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || e.origin !== ORIGIN || !d || d.channel !== 'companion' || d.v !== 1 || d.nonce !== nonce) return;
    if (d.type === 'hello-ack') {
      acked = true;
      document.getElementById('setup').style.display = 'none';
      document.getElementById('buttons').hidden = false;
      document.body.dataset.poBoost = (d.payload && d.payload.version) || 'yes';
    } else if (d.type === 'result') {
      log('PO Boost: ' + d.payload.action + ' ' + d.payload.status + (d.payload.summary ? ' · ' + d.payload.summary : ''));
      document.body.dataset.result = d.payload.status + ':' + (d.payload.summary || '');
    } else if (d.type === 'progress') {
      // 0.39.1: PO Boost still works on the offer (each one keeps the page waiting 2 more minutes).
      window.progressSeen = (window.progressSeen || []).concat([d.payload]);
      document.body.dataset.progress = d.payload.action + ':' + d.payload.step + (d.payload.total != null ? ':' + d.payload.done + '/' + d.payload.total : '');
    }
  });
  // The month the page's buttons show (the plan's: the month PO Boost receives now), carried by their offers.
  const month = ${JSON.stringify(state.plan?.month || new Date().toISOString().slice(0, 7))};
  document.getElementById('send-plan').onclick = () => { log('Sent to PO Boost…'); send('offer', { action: 'reviewPlan', month, scope: scopeNow() }); };
  // An arrival (a load, or an in-app navigation): its context at once, or once learned; 'none' after 3 s meanwhile.
  let arrival = 0;
  function arrive() {
    const mine = ++arrival;
    if (!DELAY) return hello();
    setTimeout(() => { if (mine === arrival && !learned) hello({ kind: 'none' }); }, 3000);
    let learned = false;
    setTimeout(() => { if (mine === arrival) { learned = true; hello(); } }, DELAY);
    return undefined;
  }
  // In-app navigation (as the tracker's single-page app): another page, the same load, a hello on arrival.
  for (const a of document.querySelectorAll('[data-nav]')) a.onclick = (e) => { e.preventDefault(); history.pushState({}, '', a.getAttribute('href')); arrive(); };
  window.mockNavigate = (path) => { history.pushState({}, '', path); arrive(); };
  document.getElementById('send-snapshot').onclick = () => { log('Sent to PO Boost…'); send('offer', { action: 'sendSnapshot' }); };
  // 0.36 (scopedSnapshot): a snapshot of what the page shows only (its PO, or its person's POs).
  document.getElementById('send-snapshot-here').onclick = () => { log('Sent to PO Boost…'); send('offer', { action: 'sendSnapshot', scope: scopeNow() }); };
  document.getElementById('send-settings').onclick = () => { log('Sent to PO Boost…'); send('offer', { action: 'refreshSettings' }); };
  document.getElementById('again').onclick = () => hello();
  // For the tests only (this mock): an offer with another nonce, or posted by a frame.
  window.mockOffer = (action, otherNonce) => window.postMessage({ channel: 'companion', v: 1, type: 'offer', id: rnd(8), nonce: otherNonce || nonce, payload: { action, month } }, ORIGIN);
  window.mockNonce = () => nonce;
  arrive();
})();
</script></body></html>`;
  }

  // The guard of every companion call (the tracker's CompanionGuard), in order.
  function guard(req, res, user, { post }) {
    const companion = req.headers['x-companion'];
    if (!user) { res.writeHead(401); res.end(); return false; }
    // `forbidden`, `version`: as the tracker answers a request without the header, or of a version it does not speak.
    if (companion == null || state.scenario.forbidden) { problem(res, 403, 'forbidden'); return false; }
    if (companion !== 'po-boost/1' || state.scenario.version) { problem(res, 400, 'companion.unsupported-version'); return false; }
    if (state.scenario.refuseSameOrigin || req.headers['sec-fetch-site'] !== 'same-origin') { problem(res, 403, 'companion.same-origin-only'); return false; }
    if (post) {
      if (req.headers.origin !== origin) { problem(res, 403, 'companion.same-origin-only'); return false; }
      if (req.headers['x-xsrf-token'] !== user.token || state.scenario.badToken) { problem(res, 400, 'request.antiforgery'); return false; }
      if (req.headers['x-act-as-session'] !== (state.scenario.actAs ? 'acting' : 'none')) { problem(res, 409, 'actas.changed'); return false; }
    } else if (state.scenario.actAs) { problem(res, 403, 'actas.blocked-companion'); return false; }
    const now = Date.now();
    state.rate = state.rate.filter((t) => now - t < 60e3);
    if (state.rate.length >= state.scenario.rateLimit) { res.writeHead(429); res.end(); return false; }
    state.rate.push(now);
    return true;
  }

  // The dry run's report, as the tracker answers (made-up: counts only).
  function dryRun(id, text, schemaVersion = '1.2') {
    return {
      id, extractedAt: new Date().toISOString().slice(0, 16).replace('T', ' '), talentiaUser: 'jdoe', source: 'file', status: 'DryRun',
      sha256: crypto.createHash('sha256').update(text).digest('hex'), createdAt: new Date().toISOString(), createdBy: 'Jane DOE', appliedAt: null, appliedBy: null,
      report: {
        parse: { schemaVersion, companies: { 999001: '' }, refused: null, companiesOutsideScope: ['999009'] },
        plan: {
          posCreated: 2, posUpdated: 1, posUnchanged: 3, linesAdded: 4, linesUpdated: 1, linesRemoved: 0, receiptsAdded: 3, receiptsUpdated: 0, receiptsMissing: 0,
          suppliersCreated: [], closedMonthFills: [], proposals: [{ poNumber: '97601' }],
          receiptsFlagged: [{ poNumber: '97610', reference: '97610/1', month: '2026-11', date: '2026-11-20', days: null, reason: 'no_day_lines' }],
        },
        result: null,
      },
      companies: [{ company: '999001', extractedAt: new Date().toISOString(), checks: true }], beforeGoLive: false, incomplete: false,
    };
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    state.calls.push({ method: req.method, path: url.pathname + url.search, headers: { ...req.headers }, body: body.length < 200000 ? body.toString('utf8') : '' });
    const user = sessionOf(req);
    const p = url.pathname;
    try {
      if (p === '/sign-in') {
        const id = crypto.randomUUID();
        state.sessions.set(id, { user: url.searchParams.get('user') || userName, token: crypto.randomBytes(12).toString('hex') });
        res.writeHead(302, { 'Set-Cookie': `${cookie}=${id}; Path=/; HttpOnly; SameSite=Strict`, Location: url.searchParams.get('to') || '/to-receive' });
        return res.end();
      }
      if (p === '/sign-out') {
        res.writeHead(302, { 'Set-Cookie': `${cookie}=; Path=/; Max-Age=0`, Location: '/to-receive' });
        return res.end();
      }
      if (p === '/to-receive' || p === '/po-boost' || p === '/' || p === '/own' || p === '/pos' || p === '/dashboard' || /^\/team\/[A-Za-z0-9-]+$/.test(p)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(page(p === '/po-boost' ? 'PO Boost' : 'To receive'));
      }
      if (p === '/frame') {
        // A frame (of this site or another: the test opens it at either address) that posts an offer to its parent with
        // the nonce given: PO Boost must ignore it.
        const nonce = (url.searchParams.get('nonce') || '').replace(/[^A-Za-z0-9_-]/g, '');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><html><body>frame<script>parent.postMessage({ channel: 'companion', v: 1, type: 'offer', id: 'frame01', nonce: '${nonce}', payload: { action: 'reviewPlan' } }, '*');</script></body></html>`);
      }
      if (p === '/api/antiforgery') {
        if (!user) { res.writeHead(401); return res.end(); }
        return json(res, 200, { token: user.token });
      }
      const companion = p.startsWith('/api/po-boost/') || req.headers['x-companion'] != null;
      if (companion && !guard(req, res, user, { post: req.method === 'POST' })) return undefined;
      // 0.39.0: the companion's version kept (`X-Companion-Version`, informative).
      if (companion && typeof req.headers['x-companion-version'] === 'string') state.companionVersion = req.headers['x-companion-version'];
      if (p === '/api/po-boost/manifest' && req.method === 'GET') {
        const m = manifest(user.user);
        const etag = `"m${crypto.createHash('sha256').update(JSON.stringify(m)).digest('hex').slice(0, 16)}"`;
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
        return json(res, 200, m, { ETag: etag });
      }
      if (p === '/api/po-boost/po-info' && req.method === 'GET') {
        const po = url.searchParams.get('po');
        const company = url.searchParams.get('company');
        if (!/^\d{1,12}$/.test(po || '')) return problemArgs(res, 400, 'poboost.po-info-invalid', { field: 'po' });
        if (!/^[A-Za-z0-9_-]{1,20}$/.test(company || '')) return problemArgs(res, 400, 'poboost.po-info-invalid', { field: 'company' });
        const info = state.scenario.poInfo?.[`${company}|${po}`];
        return info ? json(res, 200, info) : problem(res, 404, 'not-found');
      }
      if (p === '/api/po-boost/hierarchy' && req.method === 'GET' && state.scenario.hierarchy) {
        const fy = url.searchParams.get('fy');
        if (fy != null && !/^(20\d\d|2100)$/.test(fy)) return problemArgs(res, 400, 'poboost.hierarchy-invalid', { field: 'fy' });
        const year = fy ? Number(fy) : new Date().getFullYear();
        const h = state.scenario.hierarchy;
        const body = typeof h === 'function' ? h(year) : h;
        return body ? json(res, 200, body) : problem(res, 404, 'not-found');
      }
      if (p === '/api/po-boost/receipt-plan' && req.method === 'GET') {
        await state.scenario.holdPlan;
        if (state.scenario.failPlanWindow) return problem(res, 400, state.scenario.failPlanWindow);
        // `notModified`: a service answering 304 whatever was asked (with or without If-None-Match).
        if (state.scenario.notModified) { res.writeHead(304, { ETag: state.planEtag || '"x"' }); return res.end(); }
        if (!state.plan) return problem(res, 400, 'month.invalid');
        // Filtered (0.30.0): a person (each item that person's share), a PO, a PO line; out of the user's scope: 404.
        const personId = url.searchParams.get('personId');
        const po = url.searchParams.get('po');
        const company = url.searchParams.get('company');
        const line = url.searchParams.get('line');
        const month = url.searchParams.get('month');
        // The plan of the month asked (the offer's), never another.
        if (month && month > state.plan.month) return problemArgs(res, 400, 'plan.future-month', { month, reason: 'notOpen', overridable: false });
        if (month && month < state.plan.month) return problem(res, 400, 'plan.closed');
        // 0.49: the plan's month closed (`closedPeriod`); received anyway only when asked so and allowed.
        const closedPeriod = state.scenario.closedPeriod;
        const acknowledged = url.searchParams.get('acknowledgeClosedPeriod') === 'true';
        const overridable = closedPeriod?.overridable !== false;
        if (closedPeriod && (!acknowledged || !overridable || closedPeriod.legacy)) {
          const m = month || state.plan.month;
          return json(res, 400, {
            status: 400, title: 'The receipts of this month are closed.', code: 'plan.closed', traceId: crypto.randomUUID(),
            args: closedPeriod.legacy ? { month: m, closesOn: closedPeriod.closedOn } : { month: m, closesOn: closedPeriod.closedOn, reason: 'closed', overridable, closedOn: closedPeriod.closedOn },
          });
        }
        // One filter: a person; or a PO, with its company or one of its lines. Anything else: 400 plan.filter-invalid.
        if (state.scenario.filterInvalid || (personId && (po || company || line)) || ((company || line) && !po) || (company && line)) return problem(res, 400, 'plan.filter-invalid');
        const strip = (it) => { const { shares, lineNo, ...rest } = it; return rest; };
        // A PO a final receipt closed is never offered again (0.33.0).
        // A PO marked received automatically (0.34.0) is never offered either.
        let items = state.plan.items.filter((it) => !state.closedPos.has(`${it.company}|${it.poNumber}`) && !state.autoPos.has(`${it.company}|${it.poNumber}`));
        if (personId) {
          if (!state.people.some((x) => x.id === personId)) return problem(res, 404, 'not-found');
          items = items.flatMap((it) => (it.shares || []).filter((sh) => sh.personId === personId)
            .map((sh) => ({ ...it, ref: `${it.ref}/p/${crypto.createHash('sha256').update(`${it.ref}:${personId}`).digest('hex').slice(0, 12)}`, quantity: sh.quantity, validated: sh.validated, received: sh.received })));
        }
        if (po) {
          items = items.filter((it) => it.poNumber === po && (!company || it.company === company));
          if (!items.length) return problem(res, 404, 'not-found');
        }
        if (line) {
          items = items.filter((it) => String(it.lineId ?? '') === line);
          if (!items.length) return problem(res, 404, 'not-found');
        }
        const body = { ...state.plan, items: items.map(strip) };
        const etag = `"${crypto.createHash('sha256').update(`${month}|${personId}|${po}|${company}|${line}|${JSON.stringify(body)}`).digest('hex').slice(0, 16)}"`;
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
        // The last one served (the tests compare it with what PO Boost sends next).
        state.planEtag = etag;
        if (closedPeriod && acknowledged) {
          const on = closedPeriod.closedOn;
          return json(res, 200, { ...body, override: { closedPeriod: true, closedOn: on }, warning: { en: `Example warning (closed on ${on}).`, fr: `Exemple d’avertissement (clos le ${on}).` } }, { ETag: etag });
        }
        return json(res, 200, body, { ETag: etag });
      }
      if ((p === '/api/po-boost/receipts' || p === '/api/po-boost/v2/receipts') && req.method === 'POST') {
        let msg = null;
        try { msg = JSON.parse(body.toString('utf8')); } catch { msg = null; }
        if (!msg || msg.schema !== 'companion.receipt' || msg.version !== 1 || typeof msg.verified !== 'boolean' || !Array.isArray(msg.lines) || state.scenario.schemaInvalid) return problem(res, 400, 'poboost.schema-invalid');
        if (state.scenario.ownWork.includes(msg.poNumber)) return problem(res, 403, 'poboost.own-work');
        if (state.scenario.unknownPos.includes(msg.poNumber)) return problem(res, 404, 'poboost.po-unknown');
        await state.scenario.holdReceipts;
        const key = req.headers['idempotency-key'] || `${msg.company}:${msg.poNumber}`;
        const content = JSON.stringify(msg);
        const kept = state.receipts.get(key);
        // A replay: the same answer, as a 200.
        if (kept) return kept.content === content ? json(res, 200, kept.answer) : problem(res, 409, 'poboost.idempotency-conflict');
        // Received automatically (0.34.0): only with the feature; nothing of a receipt on it.
        if (msg.outcome === 'auto_receipt') {
          if (!state.scenario.autoReceipt) return problem(res, 400, 'poboost.schema-invalid');
          if ('final' in msg) return problemArgs(res, 400, 'poboost.final-invalid', { field: 'final' });
          for (const field of ['talentiaReceiptNo', 'reason']) if (field in msg) return problemArgs(res, 400, 'poboost.schema-invalid', { field });
          if (msg.verified !== false) return problemArgs(res, 400, 'poboost.schema-invalid', { field: 'verified' });
          if (!msg.lines.length || msg.lines.some((l) => l.quantity !== null)) return problemArgs(res, 400, 'poboost.schema-invalid', { field: 'quantity' });
        }
        // Final receipts (0.33.0): `final: true` only, only on a received and verified receipt; before 0.33.0 an unknown
        // field. One receipt is (company, poNumber, talentiaReceiptNo).
        if ('final' in msg && !state.scenario.finalReceipt) return problem(res, 400, 'poboost.schema-invalid');
        if ('final' in msg && (msg.final !== true || msg.outcome !== 'received' || msg.verified !== true)) return problem(res, 400, 'poboost.final-invalid');
        const po = `${msg.company}|${msg.poNumber}`;
        const closed = state.closedPos.get(po);
        const receiptNo = String(msg.talentiaReceiptNo ?? '');
        if (closed && msg.outcome === 'received') {
          if (receiptNo !== closed.receiptNo) return problemArgs(res, 409, 'poboost.po-closed-in-talentia', { po: msg.poNumber, on: closed.on });
          if (msg.final !== true) return problemArgs(res, 409, 'poboost.final-mismatch', { po: msg.poNumber, receiptNo });
        }
        if (closed && msg.outcome === 'cancelled' && receiptNo === closed.receiptNo) return problem(res, 409, 'poboost.final-not-cancellable');
        if (msg.final === true && !closed) state.closedPos.set(po, { on: msg.date, receiptNo, talentiaUser: msg.talentiaUser });
        const shut = msg.final === true ? state.closedPos.get(po) : null;
        const answer = {
          receiptId: msg.outcome === 'received' ? crypto.randomUUID() : null, lineBalances: msg.lines.map((l) => ({ lineId: l.lineId, receivedDays: l.quantity || 0, plannedLeftDays: 0 })),
          ...(shut ? { final: true, poClosedInTalentia: { on: shut.on, receiptNo: shut.receiptNo, talentiaUser: shut.talentiaUser } } : {}),
          ...(state.scenario.closedPeriod && state.scenario.closedPeriod.overridable !== false ? { override: { closedPeriod: true, closedOn: state.scenario.closedPeriod.closedOn } } : {}),
        };
        state.receipts.set(key, { content, answer, msg });
        return json(res, 201, answer);
      }
      if (p === '/api/talentia/snapshots' && req.method === 'POST') {
        const type = req.headers['content-type'] || '';
        const text = body.toString('utf8');
        if (!/^multipart\/form-data/.test(type) || !/name="files"/.test(text)) return problem(res, 400, 'snapshot.files');
        // The document's export schema (0.34.0: 1.0 to 1.3; 1.3 with the feature only, each PO's autoReceipt a boolean).
        let doc = null;
        try { doc = JSON.parse(/\r\n\r\n(\{[\s\S]*\})\s*\r\n--/.exec(text)?.[1] || 'null'); } catch { doc = null; }
        const schemaVersion = String(doc?.exportSchema ?? '');
        if (!doc || !['1.0', '1.1', '1.2', '1.3', '1.4'].includes(schemaVersion) || (schemaVersion === '1.3' && !state.scenario.autoReceipt) || (schemaVersion === '1.4' && !state.scenario.scopedSnapshot)) return problem(res, 400, 'snapshot.schema');
        const auto = schemaVersion === '1.3' || schemaVersion === '1.4';
        if (auto && (doc.pos || []).some((x) => typeof x.autoReceipt !== 'boolean')) return problemArgs(res, 400, 'snapshot.schema', { field: 'autoReceipt' });
        if (!auto && (doc.pos || []).some((x) => 'autoReceipt' in x)) return problemArgs(res, 400, 'snapshot.schema', { field: 'autoReceipt' });
        // 1.4 (0.36): `readAt` a UTC time where given, `scope.pos` (when given) the very POs sent.
        if (schemaVersion !== '1.4' && (doc.pos || []).some((x) => 'readAt' in x)) return problemArgs(res, 400, 'snapshot.schema', { field: 'readAt' });
        if (schemaVersion === '1.4' && (doc.pos || []).some((x) => 'readAt' in x && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(x.readAt))) return problemArgs(res, 400, 'snapshot.schema', { field: 'readAt' });
        if (schemaVersion === '1.4' && doc.scope?.pos && (doc.pos || []).some((x) => !doc.scope.pos.some((q) => String(q.po) === String(x.poNumber) && String(q.company) === String(x.company)))) return problemArgs(res, 400, 'snapshot.schema', { field: 'scope.pos' });
        const id = crypto.randomUUID();
        const dto = dryRun(id, text, schemaVersion);
        state.snapshotDocs.set(id, doc);
        state.snapshots.set(id, dto);
        await state.scenario.holdSnapshot;
        return json(res, 200, dto);
      }
      const follow = /^\/api\/talentia\/snapshots\/([0-9a-f-]+)\/(apply|discard)$/.exec(p);
      if (follow && req.method === 'POST') {
        const dto = state.snapshots.get(follow[1]);
        if (!dto) return problem(res, 404, 'snapshot.unknown');
        if (follow[2] === 'discard') {
          state.snapshots.set(follow[1], { ...dto, status: 'Discarded' });
          res.writeHead(204);
          return res.end();
        }
        // Applied (0.34.0): a 1.3 document's POs marked received automatically, or the mark cleared.
        const doc = state.snapshotDocs.get(follow[1]);
        if (doc?.exportSchema === '1.3' || doc?.exportSchema === '1.4') {
          for (const x of doc.pos || []) {
            const k = `${x.company}|${x.poNumber}`;
            if (x.autoReceipt === true) state.autoPos.add(k);
            else state.autoPos.delete(k);
          }
        }
        // 0.39.0: a PO's figures synced by that snapshot (`syncedAt`, `syncedBy`, `syncVia`), no longer stale.
        for (const x of doc?.pos || []) {
          const k = `${x.company}|${x.poNumber}`;
          const info = state.scenario.poInfo?.[k];
          if (info) state.scenario.poInfo[k] = { ...info, stale: false, syncedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), syncedBy: 'Jane DOE', syncVia: 'snapshot' };
        }
        const applied = { ...dto, status: 'Applied', appliedAt: new Date().toISOString(), appliedBy: user.user, report: { ...dto.report, result: dto.report.plan } };
        state.snapshots.set(follow[1], applied);
        return json(res, 200, applied);
      }
      if (p === '/po-boost/organization.json' && req.method === 'GET') {
        if (!state.settings) return problem(res, 404, 'not-found');
        const text = JSON.stringify(state.settings);
        const etag = `"${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}"`;
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }); return res.end(); }
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: etag, 'Cache-Control': 'no-store' });
        return res.end(text);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('not found');
    } catch (err) {
      res.writeHead(500);
      return res.end(String(err));
    }
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  origin = `http://${host}:${server.address().port}`;
  cookie = `trk_session_${server.address().port}`;
  return {
    origin, url: origin, state,
    setPlan(plan) {
      state.plan = plan;
      state.planEtag = `"${crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex').slice(0, 16)}"`;
    },
    setScenario(patch) { Object.assign(state.scenario, patch); },
    setPeople(list) { state.people = list; },
    setSettings(s) { state.settings = s; },
    bump() { state.revision += 1; },
    callsTo(path) { return state.calls.filter((c) => c.path.startsWith(path)); },
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
