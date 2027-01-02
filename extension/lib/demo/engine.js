// The demo (1.64): PO Boost against its test copy of Talentia and VDoc (lib/demo/talentia.js), run in this page with the
// demo's made-up purchase orders (lib/demo/scenario.js). Every request PO Boost sends to the demo's addresses is answered
// here, as the servers would answer it; nothing leaves the browser.
import { todayIso } from '../format.js';
import { FIXTURE_NAMES, setFixtureReader } from './fixtures.js';
import { DEMO_ORIGIN } from '../org-config.js';

// The fixtures are read once, from the package, before the copy of Talentia uses them (it reads some as it loads).
let loading = null;
function loadFixtures() {
  loading ||= Promise.all(FIXTURE_NAMES.map(async (name) => {
    const res = await fetch(globalThis.chrome.runtime.getURL(`lib/demo/fixtures/${name}`));
    if (!res.ok) throw new Error(`The demo could not read ${name}.`);
    return [name, await res.text()];
  })).then((entries) => {
    const texts = new Map(entries);
    setFixtureReader((name) => texts.get(name));
  });
  return loading;
}

// The demo's organization settings (lib/org-config.js): its Talentia and VDoc at the demo's address, its starter lists.
export async function demoOrganization() {
  await loadFixtures();
  const { mockOrganization, DEMO_ARTICLE_GUIDE } = await import('./organization.js');
  // How the demo's budget line IDs are written on its PO lines (1.80, budgets.lineRef); its article guide (1.88).
  return { ...mockOrganization(DEMO_ORIGIN, { articleGuide: DEMO_ARTICLE_GUIDE, invoices: true }), version: 2, budgets: { lineRef: { pattern: '^BL-\\d{5}$', searchLabels: true } } };
}

const LATENCY_MS = 60;

// Starts the demo's Talentia for `origin`; resolves to { fetch (as the browser's, for PO Boost's transports), addresses
// (the origins its data points to, never opened: lib/demo/guard.js) }.
export async function startDemo({ origin = DEMO_ORIGIN } = {}) {
  await loadFixtures();
  const { createState, handle } = await import('./talentia.js');
  const { demoOrders, withDemoOwners, withDemoLinks, withDemoAttributes, demoWaiting, demoPlan, demoLooseInvoices } = await import('./scenario.js');
  const { COMPANIES } = await import('./data.js');
  // Two of them with an owner text (1.66), signed for the demo's company.
  const orders = await withDemoLinks(await withDemoOwners(demoOrders(), { company: COMPANIES[0].ukCode }), { company: COMPANIES[0].ukCode });
  // Attributes on some of them (1.97), and one's still waiting for its approval.
  await withDemoAttributes(orders, { company: COMPANIES[0].ukCode });
  const attributeWaiting = demoWaiting({ company: COMPANIES[0].ukCode, origin });
  // Budget line IDs on their lines, and a PO ordered twice (1.80); the user's budget lines (1.93).
  const { withDemoBudgetLines, demoBudgets, followDemoBook } = await import('./budget-lines.js');
  withDemoBudgetLines(orders);
  // The amounts are by fiscal year: made for the start chosen in Settings, and following it (1.101.1).
  const made = Date.now();
  const budgetsFor = (fyStart) => demoBudgets(orders, { company: COMPANIES[0].ukCode, now: made, fyStart });
  const budgets = { for: budgetsFor, follow: (stored, from, to) => followDemoBook(stored, budgetsFor(from).book, budgetsFor(to).book) };
  // No log of the requests: the demo never reads it (1.64.1).
  // Three companies the user may use (1.71): PO Boost lists them all.
  const state = createState({ autoSignedIn: true, latencyMs: LATENCY_MS, vdoc: 'ok', orders, companyChoices: COMPANIES.slice(0, 3).map((c) => c.ukCode) }, { log: false });
  state.looseInvoices = demoLooseInvoices();
  const jar = new Map();

  async function answer(url, init) {
    const headers = {};
    for (const [k, v] of new Headers(init.headers || {})) headers[k.toLowerCase()] = v;
    let body = new Uint8Array(0);
    if (init.body != null) {
      // As the browser would send it: a form's parts with their boundary, text as UTF-8.
      const request = new Request(url, { method: init.method || 'GET', body: init.body, headers: init.headers });
      body = new Uint8Array(await request.arrayBuffer());
      if (!headers['content-type'] && request.headers.get('content-type')) headers['content-type'] = request.headers.get('content-type');
    }
    if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    headers.host = url.host;
    const out = { status: 0, headers: {}, body: null, destroyed: false };
    const res = {
      headersSent: false,
      writeHead(status, h = {}) { out.status = status; out.headers = h; this.headersSent = true; },
      end(data) { out.body = typeof data === 'string' ? new TextEncoder().encode(data) : data || null; },
      destroy() { out.destroyed = true; },
    };
    await handle(state, { method: (init.method || 'GET').toUpperCase(), url: `${url.pathname}${url.search}`, headers, body, origin: url.origin }, res, null);
    if (out.destroyed) throw new TypeError('Failed to fetch');
    for (const [k, v] of Object.entries(out.headers)) {
      if (k.toLowerCase() !== 'set-cookie') continue;
      const [pair] = String(v).split(';');
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    return out;
  }

  // fetch(), as PO Boost's transports use it (lib/talentia/http.js): redirects followed or not, a signal to abort.
  async function demoFetch(input, init = {}) {
    let url = new URL(String(input));
    let current = { ...init };
    if (url.origin !== origin) throw new TypeError('Failed to fetch');
    for (let hops = 0; hops < 20; hops++) {
      if (current.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const out = await answer(url, current);
      const location = Object.entries(out.headers).find(([k]) => k.toLowerCase() === 'location')?.[1];
      if (out.status >= 300 && out.status < 400 && location && current.redirect !== 'manual') {
        url = new URL(location, url);
        if (url.origin !== origin) throw new TypeError('Failed to fetch');
        // As browsers do for 301-303: the next request is a GET without a body.
        if (out.status !== 307 && out.status !== 308) current = { ...current, method: 'GET', body: undefined };
        continue;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(out.headers)) if (k.toLowerCase() !== 'set-cookie') headers.set(k, String(v));
      const nullBody = [101, 204, 205, 304].includes(out.status);
      const response = new Response(nullBody ? null : out.body, { status: out.status, headers });
      Object.defineProperty(response, 'url', { value: url.toString() });
      return response;
    }
    throw new TypeError('Failed to fetch');
  }

  // What the page keeps in localStorage for Talentia (receipt pages left open), in this page only.
  const items = new Map();
  const pageStorage = {
    getItem: (k) => (items.has(k) ? items.get(k) : null),
    setItem: (k, v) => { items.set(k, String(v)); },
    removeItem: (k) => { items.delete(k); },
  };
  // The demo service's sample receipt plan (1.69, 1.74), as PO Boost keeps an imported one.
  const { parsePlan } = await import('../companion-plan.js');
  const plan = parsePlan(demoPlan(state.orders), { today: todayIso(), name: 'demo-receipt-plan.json' }).plan || null;
  // Its service's (1.75.2: a plan names the service it came from).
  if (plan) plan.service = (await import('../org-config.js')).DEMO_SERVICES[0].id;
  return { fetch: demoFetch, addresses: [origin, 'https://invoices.demo.invalid', 'https://companion.demo.invalid', 'https://tracker.demo.invalid'], state, pageStorage, plan, budgets, attributeWaiting };
}
