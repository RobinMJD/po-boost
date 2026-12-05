// Talentia sign-in. Talentia's SSO URL signs in to the portal only; Talentia Finance
// then needs its own session, which the portal's Finance tile opens. In one tab of the "PO Boost" tab group, in the
// background (1.44, lib/auth-tab.js):
//   sso      the SSO URL (with a Microsoft step when needed) ends on the portal page. A page there waiting for the user
//            (Microsoft asks which account, a code…) brings the tab forward (`shown`): only the user can answer it.
//   checking is Finance signed in? Yes → done
//   finance  the tab opens the Finance tile; Finance's page → check again
//   manual   Finance did not open by itself, or the sign-in takes too long: the tab stays where it is and PO Boost says
//            what is left to do, with a button to go there (a user taken to the tab is brought back to read it first).
// The tab closes once Finance answers (and PO Boost's tab comes back when the user was taken to it). Finance opened in
// any other tab meanwhile also completes the sign-in.
// `isSignedIn()` answers 'yes', 'no' (Finance signed out) or 'error' (Talentia did not answer properly).
import { ssoLoginUrl } from './talentia/client.js';
import { PORTAL_PAGE } from './talentia/portal.js';
import { createAuthTabs, idleWatch, AUTH_IDLE_MS } from './auth-tab.js';

const FINANCE = '/talentiafinance/';
const FINANCE_LOGIN = '/talentiafinance/dashboard.login.jsp';

export function createSignIn({
  api, baseUrl, signInName, isSignedIn, findFinanceEntry, tabs = createAuthTabs({ api }), onChange = () => {}, onDone = () => {}, log = () => {},
  financeTimeoutMs = 30000, ssoTimeoutMs = 90000, idleMs = AUTH_IDLE_MS,
}) {
  const origin = new URL(baseUrl).origin;
  let flow = null;
  let opening = null;

  const view = () => (flow ? { phase: flow.phase, reason: flow.reason, app: flow.tile?.label || '', shown: flow.shown } : null);
  const set = (patch) => {
    Object.assign(flow, patch);
    log({ level: 'info', label: `sign-in ${flow.phase}${flow.reason ? ` (${flow.reason})` : ''}${flow.shown ? ' (shown)' : ''}` });
    onChange(view());
  };

  // Steps run one at a time, and only for the flow that queued them.
  function enqueue(fn, f = flow) {
    if (!f) return Promise.resolve();
    f.queue = f.queue.then(() => (flow === f ? fn() : undefined)).catch((err) => {
      log({ level: 'warn', label: 'sign-in', error: String(err?.message || err) });
    });
    return f.queue;
  }

  async function start() {
    if (flow) return visit();
    if (opening) return opening;
    opening = tabs.open(ssoLoginUrl(baseUrl, signInName)).then((tab) => {
      const f = { tabId: tab.id, phase: 'sso', reason: '', tile: null, bridged: false, shown: false, timer: null, queue: Promise.resolve() };
      // A page of the sign-in waiting for the user: only they can answer it.
      f.idle = idleWatch(() => enqueue(() => (f.phase === 'sso' && !f.shown ? showTab(f) : undefined), f), idleMs);
      f.timer = setTimeout(() => enqueue(() => f.phase === 'sso' && !f.shown && toManual('slow'), f), ssoTimeoutMs);
      flow = f;
      set({});
    }).finally(() => { opening = null; });
    return opening;
  }

  // The sign-in tab brought forward: the user takes it from there (no timeout runs meanwhile).
  async function showTab(f) {
    if (flow !== f) return;
    f.idle.stop();
    if (f.phase !== 'finance') clearTimeout(f.timer);
    if (!f.shown) set({ shown: true });
    await tabs.show(f.tabId);
  }

  // A step PO Boost cannot take: said in PO Boost first (its tab brought back if the user was taken away from it).
  function toManual(reason) {
    const f = flow;
    clearTimeout(f.timer);
    f.idle.stop();
    const wasShown = f.shown;
    set({ phase: 'manual', reason, shown: false });
    if (wasShown) return tabs.back();
  }

  async function finish(signedIn) {
    const f = flow;
    clearTimeout(f.timer);
    f.idle.stop();
    flow = null;
    onChange(null);
    await tabs.close(f.tabId);
    if (f.shown || f.visited) await tabs.back();
    onDone(signedIn, { shown: !!(f.shown || f.visited) });
  }

  // After every await a step checks that its flow is still the current one: a closed flow never drives a new one.
  async function onPortal() {
    const f = flow;
    if (f.phase === 'manual') return;
    if (f.bridged) {
      // A late load event of the portal while the tab already goes to Finance is not a return to the portal.
      const tab = await api.tabs.get(f.tabId).catch(() => null);
      if (flow !== f || !String(tab?.pendingUrl || tab?.url || '').includes(PORTAL_PAGE)) return;
      return toManual('back_to_portal');
    }
    clearTimeout(f.timer);
    set({ phase: 'checking' });
    const answer = await isSignedIn();
    if (flow !== f) return;
    if (answer === 'yes') return finish(true);
    if (answer === 'error') return toManual('error');
    const tile = await findFinanceEntry().catch((err) => {
      log({ level: 'warn', label: 'portal applications', error: String(err?.message || err) });
      return null;
    });
    if (flow !== f) return;
    if (!tile) return toManual('no_tile');
    set({ phase: 'finance', tile, bridged: true });
    f.timer = setTimeout(() => enqueue(() => f.phase === 'finance' && toManual('timeout'), f), financeTimeoutMs);
    await api.tabs.update(f.tabId, { url: tile.url });
  }

  // Finance answered a page: in the sign-in tab, a refusal means the automatic part is over; in another tab it only
  // matters when it completes the sign-in. Resolves with whether the user is signed in.
  async function onFinance(own) {
    const f = flow;
    const answer = await isSignedIn();
    if (flow !== f) return answer === 'yes';
    if (answer === 'yes') await finish(true);
    else if (own && f.phase !== 'manual') toManual(answer === 'error' ? 'error' : 'finance_signed_out');
    return answer === 'yes';
  }

  function onTabUpdated(tabId, info, tab) {
    if (!flow) return;
    const f = flow;
    const own = tabId === f.tabId;
    if (own && info.status === 'loading') f.idle.loading();
    if (info.status !== 'complete') return;
    let url = null;
    try {
      url = tab?.url ? new URL(tab.url) : null;
    } catch { /* not a page PO Boost may read */ }
    // Not Talentia's (Microsoft's sign-in: PO Boost cannot even read its address), or a Talentia page the flow does not
    // handle: the user may be asked something there.
    if (url?.origin !== origin) {
      if (own) f.idle.settled();
      return;
    }
    if (own && url.pathname === PORTAL_PAGE) enqueue(onPortal);
    else if (url.pathname === FINANCE_LOGIN) {
      if (own) enqueue(() => flow.phase !== 'manual' && toManual('finance_login'));
    } else if (url.pathname.startsWith(FINANCE)) enqueue(() => onFinance(own));
    else if (own) f.idle.settled();
  }

  // Closed by the user (or by finish): Finance may have been opened another way meanwhile.
  function onTabRemoved(tabId) {
    if (!flow || flow.tabId !== tabId) return;
    const f = flow;
    clearTimeout(f.timer);
    f.idle.stop();
    flow = null;
    onChange(null);
    isSignedIn().then((answer) => onDone(answer === 'yes', { closed: true }), () => onDone(false, { closed: true }));
  }

  // The user asked to go to the tab (Sign in again, or a button of PO Boost's explanation).
  async function visit(navigate = null) {
    const f = flow;
    if (!f) return;
    if (f.phase !== 'manual') return showTab(f);
    f.visited = true;
    if (navigate) await api.tabs.update(f.tabId, { url: navigate }).catch(() => {});
    if (flow === f) await tabs.show(f.tabId);
  }

  return {
    start,
    get state() { return view(); },
    onTabUpdated,
    onTabRemoved,
    checkAgain: () => enqueue(() => onFinance(false)),
    showTab: () => visit(),
    showPortal: () => visit(`${origin}${PORTAL_PAGE}`),
    cancel: async () => {
      const f = flow;
      if (!f) return;
      await tabs.close(f.tabId);
      onTabRemoved(f.tabId);
    },
  };
}
