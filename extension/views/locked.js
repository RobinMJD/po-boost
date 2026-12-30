// The locked page (1.100, lib/data-owner.js): another person is signed in to Talentia than the one whose data this browser
// keeps. boot.js opens it instead of the application, so nothing personal is read, shown or sent. It says who is signed
// in, signs in to Talentia (the owner signed in again opens PO Boost as they left it), and lets the other person delete
// what is saved and start with theirs (lib/start-fresh.js).
import { ORG, APP_CONFIG as CONFIG } from '../org.js';
import * as store from '../lib/store.js';
import { isLocked, askOwner, hasOwner } from '../lib/data-owner.js';
import { startFresh } from '../lib/start-fresh.js';
import { TalentiaClient } from '../lib/talentia/client.js';
import { ErrorKind } from '../lib/talentia/http.js';
import { findFinanceEntry } from '../lib/talentia/portal.js';
import { createSignIn } from '../lib/sign-in.js';
import { createAuthTabs } from '../lib/auth-tab.js';
import { setLanguage, getLanguage, t, errorText } from '../lib/i18n.js';
import { h, icon, logo, clear } from '../ui/dom.js';
import { toast, busyClick, confirmDialog } from '../ui/components.js';
import { contactButton } from '../ui/org-links.js';
import { drawSignInHelp } from '../ui/signin-help.js';
import { showReadFailure } from './data-unread.js';

const { KEYS, PAGE_GENERATION_KEY } = store;

// `mark`: the data boot.js decided from (lib/store.js markOf).
export async function renderLocked(mark) {
  const { chrome } = globalThis;
  const local = chrome.storage.local;
  // Starting afresh clears what this tab's address was about: put back, for boot.js to see that it changed.
  const reload = () => {
    try { sessionStorage.setItem(PAGE_GENERATION_KEY, String(mark.data ?? '')); } catch { /* no page storage */ }
    location.reload();
  };
  let lock;
  // Unlocked, here or in another tab: PO Boost opens, once a sign-in under way has closed its tab.
  let leaving = false;
  let signIn = null;
  const leave = () => {
    leaving = true;
    if (!signIn?.state) reload();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[KEYS.dataLock]) return;
    lock = changes[KEYS.dataLock].newValue;
    if (!isLocked(lock)) leave();
  });
  // Listened to first: what changed since boot.js read it is in this read, or told.
  let kept;
  try {
    kept = await local.get([...store.MARK_KEYS, KEYS.settings]);
  } catch (err) {
    showReadFailure(err);
    return;
  }
  const now = store.markOf(kept);
  if (leaving || !now.locked || now.data !== mark.data || now.lock !== mark.lock) {
    if (!leaving) leave();
    return;
  }
  lock = kept[KEYS.dataLock];
  // Who Talentia names: { state: 'checking' | 'out' | 'other' | 'error', name, message }.
  let who = { state: 'checking', name: '', message: '' };
  const speak = (code) => {
    setLanguage(code);
    document.documentElement.lang = getLanguage();
  };
  speak(lock?.lang || kept[KEYS.settings]?.lang || (navigator.language?.startsWith('fr') ? 'fr' : 'en'));
  document.body.classList.add('locked-mode');

  // Whose session Talentia's is, told to the lock: 'yes' once it answers, the owner or not (lib/sign-in.js).
  let checking = null;
  const check = () => {
    checking ??= (async () => {
      try {
        let user = null;
        const theirs = await askOwner(async () => {
          const client = new TalentiaClient({ baseUrl: CONFIG.baseUrl });
          await client.allocateWindow();
          user = await client.context();
          // Data that nobody is known to own is the first person's with access to POs.
          const { allowed } = (await hasOwner({ origin: CONFIG.baseUrl })) ? { allowed: null } : await client.checkAccess('ENGDE');
          return { userId: user.userId, name: user.userName, allowed };
        }, { origin: CONFIG.baseUrl, unlocks: true });
        if (theirs && !isLocked((await local.get(KEYS.dataLock))[KEYS.dataLock])) {
          leave();
          return 'yes';
        }
        who = { state: 'other', name: user.userName, message: '' };
        return 'yes';
      } catch (err) {
        const out = err?.kind === ErrorKind.SIGNED_OUT;
        who = { state: out ? 'out' : 'error', name: '', message: out ? '' : errorText(err) };
        return out ? 'no' : 'error';
      } finally {
        checking = null;
        if (!leaving) draw();
      }
    })();
    return checking;
  };

  signIn = createSignIn({
    api: chrome,
    tabs: createAuthTabs({ api: chrome }),
    baseUrl: CONFIG.baseUrl,
    signInName: CONFIG.signInName,
    isSignedIn: check,
    findFinanceEntry: () => findFinanceEntry({ baseUrl: CONFIG.baseUrl }),
    onChange: () => drawSignInHelp(signIn, { problem: () => who.message }),
    onDone: () => {
      if (leaving) reload();
      else if (who.state === 'other') toast(t('lk.still', { name: who.name || t('lk.someone') }), 'info', 8000);
    },
  });
  chrome.tabs.onUpdated.addListener((id, info, tab) => signIn.onTabUpdated(id, info, tab));
  chrome.tabs.onRemoved.addListener((id) => signIn.onTabRemoved(id));

  async function fresh() {
    const shown = lock?.generation;
    if (!(await confirmDialog({ title: t('lk.fresh.title'), text: t('lk.fresh.confirm'), confirmLabel: t('lk.fresh.ok'), danger: true }))) return;
    try {
      await startFresh(shown);
    } catch (err) {
      toast(errorText(err), 'bad', 15000);
      return;
    }
    reload();
  }

  const langBtn = (code, label) => h('button', {
    type: 'button', 'aria-pressed': String(getLanguage() === code), lang: code, 'data-testid': `lang-${code}`,
    onclick: async () => {
      if (code === getLanguage()) return;
      speak(code);
      draw();
      document.querySelector(`[data-testid="lang-${code}"]`)?.focus();
      // With the lock: the owner's own language stays as they chose it.
      await store.alone(async (area) => {
        const now = (await area.get(KEYS.dataLock))[KEYS.dataLock];
        if (isLocked(now)) await area.set({ [KEYS.dataLock]: { ...now, lang: code } });
      }).catch(() => {});
    },
  }, label);

  function draw() {
    const other = who.state === 'other';
    const said = who.state === 'checking' ? t('lk.checking') : who.state === 'out' ? t('lk.out')
      : who.state === 'error' ? t('lk.error', { msg: who.message }) : t('lk.who', { name: who.name || t('lk.someone') });
    clear(document.getElementById('content')).append(
      h('section', { class: 'card section locked-card', 'data-testid': 'locked-page', 'data-who': who.state },
        h('div', { class: 'wl-top' }, logo(44), h('h1', { class: 'grow' }, t('lk.title')),
          h('div', { class: 'seg', role: 'group', 'aria-label': t('st.language') }, langBtn('en', 'English'), langBtn('fr', 'Français'))),
        h('p', { class: 'locked-who', role: 'status', 'data-testid': 'locked-who' }, who.state === 'checking' ? h('span', { class: 'spinner' }) : icon(who.state === 'error' ? 'alert' : 'user', { size: 16 }), ' ', said),
        h('p', null, t(lock?.ownerless ? 'lk.textUnknown' : 'lk.text')),
        h('h2', null, t('lk.back.title')),
        h('p', null, t('lk.back.text')),
        h('div', { class: 'head-actions' },
          h('button', { type: 'button', class: 'btn primary', 'data-testid': 'locked-signin', onclick: busyClick(() => signIn.start(), { quiet: true }) }, icon('login', { size: 16 }), t('lk.signIn')),
          h('a', { class: 'btn', href: `${new URL(CONFIG.baseUrl).origin}/talentiafinance/`, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'locked-talentia' }, icon('external', { size: 16 }), t('pop.talentia')),
          h('button', { type: 'button', class: 'btn', 'data-testid': 'locked-check', onclick: busyClick(check) }, icon('refresh', { size: 16 }), t('si.checkAgain')),
          contactButton(ORG, { testId: 'locked-contact' })),
        h('h2', null, t('lk.fresh.title')),
        h('p', null, t('lk.fresh.text')),
        other ? h('div', { class: 'head-actions' },
          h('button', { type: 'button', class: 'btn danger', 'data-testid': 'locked-fresh', onclick: fresh }, icon('trash', { size: 16 }), t('lk.fresh.button')))
          : h('p', { class: 'muted', 'data-testid': 'locked-fresh-signin' }, t('lk.fresh.signInFirst'))));
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !signIn.state && !leaving) check(); });
  draw();
  check();
}
