import { h, icon, clear } from './dom.js';
import { t } from '../lib/i18n.js';
import { toast, busyClick } from './components.js';

// What the Talentia sign-in is doing (in its tab of the "PO Boost" tab group, lib/sign-in.js), and the step left to
// the user when Finance does not open by itself: said here first, with a button to go to the tab.
// `problem()`: what Talentia answered, when it did not answer properly.
export function drawSignInHelp(signIn, { problem = () => '' } = {}) {
  const box = clear(document.getElementById('signin-help'));
  const flow = signIn.state;
  if (!flow) return;
  // Every phase has a way out: go to the sign-in tab, or cancel.
  const cancelBtn = h('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'signin-cancel', onclick: busyClick(() => signIn.cancel()) }, icon('x', { size: 14 }), t('si.cancel'));
  const tabBtn = (label = t('si.showTab')) => h('button', { type: 'button', class: 'btn sm', 'data-testid': 'signin-show-tab', onclick: busyClick(() => signIn.showTab()) },
    icon('external', { size: 14 }), label);
  if (flow.phase !== 'manual') {
    const text = flow.phase === 'sso' ? t(flow.shown ? 'si.ssoShown' : 'si.sso') : flow.phase === 'finance' ? t('si.finance') : t('si.portal');
    // PO Boost working: a spinner; the sign-in waiting for the user in its tab: still.
    box.append(h('div', { class: 'banner info', 'data-testid': 'signin-progress', 'data-phase': flow.phase, 'data-shown': String(!!flow.shown) },
      flow.shown ? icon('login') : h('span', { class: 'spinner' }),
      h('div', { class: 'grow' }, text),
      h('div', { class: 'head-actions' }, tabBtn(), cancelBtn)));
    return;
  }
  const portalStep = !['error', 'slow'].includes(flow.reason);
  const manualText = flow.reason === 'error' ? t('si.error', { msg: problem() })
    : flow.reason === 'slow' ? t('si.slow') : t('si.manual', { app: flow.app || t('si.financeTile') });
  const title = flow.reason === 'error' ? 'si.errorTitle' : flow.reason === 'slow' ? 'si.slowTitle' : 'si.manualTitle';
  box.append(h('div', { class: 'banner warn', 'data-testid': 'signin-manual', 'data-reason': flow.reason }, icon('alert'),
    h('div', { class: 'grow' }, h('b', null, t(title)), h('div', null, manualText)),
    h('div', { class: 'head-actions' },
      portalStep ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'signin-show-portal', onclick: busyClick(() => signIn.showPortal()) }, icon('external', { size: 14 }), t('si.showPortal'))
        : tabBtn(),
      h('button', {
        type: 'button', class: 'btn sm primary', 'data-testid': 'signin-check',
        onclick: busyClick(async () => { if (!(await signIn.checkAgain())) toast(t('si.stillClosed'), 'info', 6000); }),
      }, icon('refresh', { size: 14 }), t('si.checkAgain')),
      cancelBtn)));
}
