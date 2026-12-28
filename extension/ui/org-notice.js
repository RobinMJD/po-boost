// The popups about the organization settings: those not set up (1.95, lib/org-status.js), once per set of missing settings,
// after Talentia is connected, and what the configuration link needs (1.96, ui/org-updates.js). One at a time, never over a
// dialog, a form being filled in or something being done. And Settings → Organization's card of what each setting turns on.
import { h, icon } from './dom.js';
import { openModal, busyClick } from './components.js';
import { t } from '../lib/i18n.js';
import { hrefOf } from '../lib/features.js';
import { orgStatus, missingSettings, hasOrgExtras, noticeDue, noticeSeen } from '../lib/org-status.js';
import { readableSources } from '../lib/org-merge.js';
import { openSetup } from '../views/setup.js';
import { PROMPTS_KEY, linkPromptDue, promptFree, promptShown, withoutLink } from '../lib/org-prompts.js';
import { startLinkState, onLinkState, linksWithState, contactButton, givenLink } from './org-links.js';
import { reviewUpdates, openLinkPrompt } from './org-updates.js';
import { pageInUse } from './update-prompt.js';
import { formInUse, watchForms } from './form-use.js';

// Settings that came without a link, and none given by IT: the user has one to ask for.
const toAsk = (org) => withoutLink(org) && !givenLink(org);

export const ORG_NOTICE_KEY = 'orgNoticeSeen'; // the ids of the settings already announced
const LOCK = 'po-boost-org-notice';
const POLL_MS = 1500;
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
      h('p', { class: 'upd-text', 'data-testid': 'org-notice-advice' }, links.length ? `${t('orgn.checkFirst')} ` : '', t(org.contact ? 'orgn.adviceContact' : 'orgn.advice'), toAsk(org) ? ` ${t('orgn.adviceLink')}` : ''),
      h('p', { class: 'help' }, t('orgn.where'))),
    footer: [close, contactButton(org, { need: 'missing', missing: missing.map((x) => x.id), link: toAsk(org) }), open, check].filter(Boolean),
  });
}

// The popup due now, if any: about the configuration link (1.96, lib/org-prompts.js), or the settings not set up, whose
// popup carries the advice about the link too. One tab shows it, once: kept as it opens. Resolves to false to ask again.
async function announce(org, missing, connected) {
  const area = globalThis.chrome.storage.local;
  const run = async () => {
    const { [ORG_NOTICE_KEY]: seen, [PROMPTS_KEY]: prompts } = await area.get([ORG_NOTICE_KEY, PROMPTS_KEY]);
    if (!promptFree(prompts)) return true;
    const notice = noticeDue(missing, seen);
    const due = linkPromptDue({ org, links: linksWithState(org), prompts, given: givenLink(org) });
    if (!due && !notice) return true;
    const advice = !due || ['none', 'given'].includes(due.kind);
    // What stops the settings from being read again does not wait for Talentia (its address may be what changed).
    if ((advice && !connected()) || await pageInUse()) return false;
    // The settings IT gives come first: they may set up what is missing.
    if (advice && notice && due?.kind !== 'given') {
      openNotice(org, missing);
      await area.set({ [ORG_NOTICE_KEY]: noticeSeen(missing, seen), [PROMPTS_KEY]: promptShown(prompts, toAsk(org) ? ['none'] : []) });
    } else {
      openLinkPrompt(org, due);
      await area.set({ [PROMPTS_KEY]: promptShown(prompts, due.ids) });
    }
    return true;
  };
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? run() : false)) : run();
}

export function watchForOrgNotice(ctx) {
  const org = ctx.config.org;
  if (!org || org.demo || !globalThis.chrome?.storage?.local) return;
  const missing = missingSettings(org);
  watchForms();
  const connected = () => ctx.service.state.status === 'connected';
  // Looked at as the page opens, then each time a link was read.
  let look = false;
  let working = false;
  startLinkState().then(() => { look = true; });
  onLinkState(() => { look = true; });
  setInterval(async () => {
    if (!look || working || document.visibilityState !== 'visible' || formInUse(ctx)) return;
    working = true;
    look = false;
    try {
      if (!(await announce(org, missing, connected))) look = true;
    } catch { look = true; /* storage or lock refused: next time */ } finally {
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
