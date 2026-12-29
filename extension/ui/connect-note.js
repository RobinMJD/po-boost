// What a page says while it has nothing live from Talentia (1.98), and the button that helps: signed out, the page's own
// words and Sign in; Talentia not answering, that and Retry (never "sign in": the user may well be); no access, that and
// Retry. The page is drawn again as the state changes (ctx.onSessionChange), so nothing here follows it.
import { h, icon } from './dom.js';
import { busyClick, dataWait } from './components.js';
import { t, errorText } from '../lib/i18n.js';
import { hrefOf } from '../lib/features.js';
import { connectNeed } from '../lib/connect-need.js';

export const needOf = (ctx) => connectNeed(ctx.service.state.status, !!ctx.signInFlow?.state);

// `signIn`: the page's words when signed out.
export function connectText(ctx, signIn) {
  const { state } = needOf(ctx);
  return t(state === 'unreachable' ? 's.notAnswering' : state === 'no-access' ? 'or.noAccess' : signIn);
}

// Null while the sign-in is under way (the banner above the page says it), or connected.
export function connectButton(ctx, { prefix, small = true }) {
  const { button } = needOf(ctx);
  const size = small ? ' sm' : '';
  const px = small ? 14 : 16;
  if (button === 'signin') {
    return h('button', { type: 'button', class: `btn primary${size}`, 'data-testid': `${prefix}-signin`, onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: px }), t('s.signIn'));
  }
  if (button === 'retry') {
    return h('button', { type: 'button', class: `btn${size}`, 'data-testid': `${prefix}-retry`, onclick: busyClick(() => ctx.connect()) }, icon('refresh', { size: px }), t('s.retry'));
  }
  return null;
}

// The banner of a page which shows what it can meanwhile (Home, Team, a person's page).
export function connectBanner(ctx, { prefix, signIn }) {
  const { state } = needOf(ctx);
  return h('div', { class: `banner ${state === 'signed-out' ? 'info' : 'warn'} no-print`, 'data-testid': `${prefix}-${state}` }, icon(state === 'signed-out' ? 'lock' : 'alert'),
    h('div', { class: 'grow' }, connectText(ctx, signIn)), connectButton(ctx, { prefix }));
}

// The card of a page with nothing to count yet (Finance): what to do first, Purchase orders after it. `extra`: how the
// read under way is going.
export function connectEmpty(ctx, { prefix, iconName, signIn, extra = null }) {
  const st = ctx.service.state.status;
  const text = st === 'connected' ? t('ov.emptyConnected') : st === 'connecting' ? [dataWait(t('s.connecting'), { testId: `${prefix}-connecting` }), ' ', t('s.connecting')] : connectText(ctx, signIn);
  return h('div', { class: 'card empty', 'data-testid': `${prefix}-empty` }, icon(iconName, { size: 36 }), h('div', null, text), extra,
    h('div', { class: 'empty-actions' }, connectButton(ctx, { prefix }),
      h('a', { class: 'btn sm', href: hrefOf('orders') }, icon('list', { size: 14 }), t('nav.orders'))));
}

// Refresh's tooltip on those pages: what it does, or why it can't now.
export const refreshTip = (ctx) => (ctx.service.state.status === 'connected' ? t('ov.refreshTip') : connectText(ctx, 'ov.refreshSignedOut'));

// A failed read's words, without the HTTP code Talentia's errors carry (it says nothing to the user; a send keeps it).
export const readErrorText = (err) => (['err.refused', 'err.unexpected'].includes(err?.i18n?.key) ? t('err.readFailed') : errorText(err));
