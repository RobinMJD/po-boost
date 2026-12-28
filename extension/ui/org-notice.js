// Organization settings not set up (1.95, lib/org-status.js): a popup once per set of missing settings, after Talentia is
// connected, never over a dialog, a form being filled in or something being done; and Settings → Organization's card of
// what each setting turns on.
import { h, icon } from './dom.js';
import { openModal, busyClick } from './components.js';
import { t } from '../lib/i18n.js';
import { hrefOf } from '../lib/features.js';
import { orgStatus, missingSettings, hasOrgExtras, noticeDue, noticeSeen } from '../lib/org-status.js';
import { readableSources } from '../lib/org-merge.js';
import { openSetup, reviewUpdates } from '../views/setup.js';
import { pageInUse } from './update-prompt.js';

export const ORG_NOTICE_KEY = 'orgNoticeSeen'; // the ids of the settings already announced
const LOCK = 'po-boost-org-notice';
const POLL_MS = 1500;
const TYPING_MS = 3000;
const FIELDS = 'textarea, [contenteditable="true"], input:not([type=search], [type=checkbox], [type=radio], [type=range], [type=file])';
const BADGE = { on: 'chip ok', off: 'chip bad', limited: 'chip warn', default: 'chip' };

const badge = (status) => h('span', { class: `${BADGE[status]} st-badge` }, t(`orgst.state.${status}`));

const checkButton = (org, { primary = false, testId, review }) => h('button', {
  type: 'button', class: `btn${primary ? ' primary' : ''}`, 'data-testid': testId,
  onclick: busyClick(() => reviewUpdates(org, { review })),
}, icon('refresh', { size: 16 }), t('org.checkUpdates'));

function openNotice(org, missing) {
  const links = readableSources(org);
  const extras = hasOrgExtras(org);
  const close = h('button', { type: 'button', class: 'btn', 'data-testid': 'org-notice-close', onclick: () => m.close() }, t('g.close'));
  const open = h('button', {
    type: 'button', class: `btn${links.length ? '' : ' primary'}`, 'data-testid': 'org-notice-open',
    onclick: () => { m.close(); location.hash = hrefOf('settings', { tab: 'org' }); },
  }, t('orgn.open'));
  const check = links.length ? checkButton(org, { primary: true, testId: 'org-notice-check', review: () => m.close() }) : null;
  const m = openModal({
    title: t(extras ? 'orgn.title' : 'orgn.titleNone'), testId: 'org-notice',
    content: h('div', null,
      h('p', { class: 'upd-text' }, t(extras ? 'orgn.text' : 'orgn.textNone')),
      h('ul', { class: 'orgn-list' }, ...missing.map((x) => h('li', { 'data-testid': `org-notice-${x.id}` },
        icon(x.icon, { size: 16 }),
        h('span', null, h('span', { class: 'orgn-name' }, h('b', null, t(`orgst.${x.id}.name`)), ' ', badge(x.status)),
          h('span', { class: 'muted' }, t(`orgst.${x.id}.miss`)))))),
      h('p', { class: 'upd-text', 'data-testid': 'org-notice-advice' }, links.length ? `${t('orgn.checkFirst')} ` : '', t('orgn.advice')),
      h('p', { class: 'help' }, t('orgn.where'))),
    footer: [close, open, check].filter(Boolean),
  });
}

// One tab shows it, once: the settings announced are kept as it opens.
async function announce(org, missing) {
  const area = globalThis.chrome.storage.local;
  const run = async () => {
    const { [ORG_NOTICE_KEY]: seen } = await area.get(ORG_NOTICE_KEY);
    if (!noticeDue(missing, seen)) return true;
    if (await pageInUse()) return false;
    openNotice(org, missing);
    await area.set({ [ORG_NOTICE_KEY]: noticeSeen(missing, seen) });
    return true;
  };
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? run() : false)) : run();
}

export function watchForOrgNotice(ctx) {
  const org = ctx.config.org;
  const missing = missingSettings(org);
  if (!missing.length || org.demo || !globalThis.chrome?.storage?.local) return;
  let lastTyped = 0;
  const edited = new Set();
  const onInput = (e) => {
    lastTyped = Date.now();
    if (e.target.matches?.(FIELDS)) edited.add(e.target);
  };
  document.addEventListener('input', onInput, true);
  const formInUse = () => ctx.route === 'new'
    || (Date.now() - lastTyped < TYPING_MS && !!document.activeElement?.matches?.('input, textarea, [contenteditable="true"]'))
    || [...edited].some((el) => {
      if (!el.isConnected) return !edited.delete(el);
      return !!String(el.isContentEditable ? el.textContent : el.value).trim();
    });
  let working = false;
  const timer = setInterval(async () => {
    if (working || ctx.service.state.status !== 'connected' || document.visibilityState !== 'visible' || formInUse()) return;
    working = true;
    try {
      if (await announce(org, missing)) {
        clearInterval(timer);
        document.removeEventListener('input', onInput, true);
      }
    } catch { /* storage or lock refused: next time */ } finally {
      working = false;
    }
  }, POLL_MS);
}

// Settings → Organization: each setting, whether it is set up, what it turns on, and how to set it up.
export function orgStatusCard(ctx, { card, row }) {
  const org = ctx.config.org;
  if (!org || org.demo) return null;
  const items = orgStatus(org);
  // Typed in only where the settings have nothing but Talentia's address: the addresses typed replace them all.
  const byHand = (x) => (x.id === 'vdoc' && x.status === 'off' && !hasOrgExtras(org)
    ? h('button', { type: 'button', class: 'btn', 'data-testid': 'orgst-vdoc-hand', onclick: () => openSetup({ current: org, byHand: true }) }, icon('edit', { size: 16 }), t('orgst.byHand'))
    : x.id === 'receipts'
      ? h('a', { class: 'btn', href: hrefOf('settings', { tab: 'receipts' }), 'data-testid': 'orgst-receipts-hand' }, t('orgst.receiptsHand'))
      : null);
  const missing = items.some((x) => x.status !== 'on');
  const el = card('org-status-card', 'sliders', t('orgst.title'), t('orgst.text'),
    ...items.map((x) => {
      const r = row(h('div', { class: 'label' }, icon(x.icon, { size: 14 }), t(`orgst.${x.id}.name`), badge(x.status)), byHand(x),
        t(`orgst.${x.id}.${x.status === 'on' ? 'on' : 'miss'}`));
      r.dataset.testid = `orgst-${x.id}`;
      r.dataset.status = x.status;
      return r;
    }),
    missing ? h('p', { class: 'help st-note', 'data-testid': 'orgst-how' }, icon('info', { size: 14 }), h('span', null, t('orgst.how'))) : null,
    missing ? h('div', { class: 'head-actions' },
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'orgst-import', onclick: () => openSetup({ current: org }) }, icon('upload', { size: 16 }), t('orgst.import')),
      readableSources(org).length ? checkButton(org, { testId: 'orgst-check' }) : null) : null);
  el.classList.add('orgst-card');
  return el;
}
