// The page of a PO known only from what PO Boost kept (the ledger: no list it holds shows it): said so, with the copy's
// day, and the PO looked for in Talentia when signed in. Found, its page is the normal one (`show`), unless the user is
// busy on it (`busy`): then when asked. Read only.
import { h, icon } from './dom.js';
import { busyClick, dataWait } from './components.js';
import { t, getLanguage, errorText } from '../lib/i18n.js';
import { displayDate, todayIso } from '../lib/format.js';

const signedOut = (status) => status === 'signed_out' || status === 'expired';

export function savedCopyBanner(ctx, order, { show, busy }) {
  const service = ctx.service;
  const at = Number(order.ledger.lastSeen) || 0;
  const el = h('div', { class: 'banner pd-saved', role: 'status', 'data-testid': 'po-saved' });
  let state = null;
  let found = null;
  let looking = false;
  let disposed = false;
  let previous = service.state.status;

  const action = (testId, label, iconName, onClick) => h('button', { type: 'button', class: 'btn sm', 'data-testid': testId, onclick: busyClick(onClick) },
    icon(iconName, { size: 14 }), label);

  function draw(next, error = '') {
    state = next;
    el.dataset.state = next;
    el.className = `banner ${next === 'reading' || next === 'ready' ? 'info' : 'warn'} pd-saved`;
    const said = next === 'failed' ? t('pd.saved.failed', { error }) : t(`pd.saved.${next}`);
    el.replaceChildren(...[
      next === 'reading' ? dataWait(said, { testId: 'po-saved-wait' }) : icon(next === 'ready' ? 'info' : 'alert'),
      h('div', { class: 'grow' }, h('b', null, at ? t('pd.saved.copy', { date: displayDate(todayIso(new Date(at)), getLanguage()) }) : t('pd.saved.copyNoDate')), ' ', said),
      next === 'ready' ? action('po-saved-show', t('pd.saved.show'), 'external', () => show(found))
        : next === 'signedOut' ? action('po-saved-signin', t('s.signIn'), 'login', () => ctx.signIn())
          : next === 'missing' || next === 'failed' ? action('po-saved-retry', t('s.retry'), 'refresh', retry) : null,
    ].filter(Boolean));
  }

  async function retry() {
    if (service.state.status !== 'connected') await ctx.connect();
    await look();
  }

  async function look() {
    if (disposed || looking) return;
    const { status } = service.state;
    if (signedOut(status)) return draw('signedOut');
    if (status === 'error' || status === 'no_access') return draw('failed', errorText({ message: service.state.message, i18n: service.state.i18n }));
    draw('reading');
    // Connecting: looked for once connected (below).
    if (status !== 'connected') return undefined;
    looking = true;
    try {
      const now = await service.findOrder(order);
      if (disposed) return undefined;
      if (!now) return draw('missing');
      found = now;
      if (busy()) draw('ready');
      else show(now);
    } catch (err) {
      service.handleSignedOut?.(err);
      if (disposed) return undefined;
      if (signedOut(service.state.status)) draw('signedOut');
      else draw('failed', errorText(err));
    } finally {
      looking = false;
    }
    return undefined;
  }

  const onState = () => {
    const { status } = service.state;
    const changed = status !== previous;
    previous = status;
    if (disposed || looking || !changed || !['reading', 'signedOut', 'failed'].includes(state)) return;
    if (status === 'connected' || signedOut(status) || status === 'error' || status === 'no_access') look();
  };
  service.addEventListener?.('state', onState);
  look();

  return {
    el,
    dispose() {
      disposed = true;
      service.removeEventListener?.('state', onState);
    },
  };
}
