// PO owners on screen (1.66, lib/owner.js): a PO's owner on its page (who, where it is kept, who set it), the dialog that
// sets it for one PO or several (Purchase orders' ticked rows), and the Owner column's cell. An approved PO's owner is
// saved as a text of the PO in Talentia (everyone who opens it reads it: said before it is sent); a PO Talentia keeps no
// texts for (in approval), or whose text Talentia refuses (no right), keeps it in this browser only, said and offered.
import { h, icon } from './dom.js';
import { openModal, confirmDialog, toast, busyClick, dataWait } from './components.js';
import { t, tn, errorText, getLanguage } from '../lib/i18n.js';
import { displayDate } from '../lib/format.js';
import { ownerOf, ownersOf, ownerLabel, canHoldOwnerText, isOwnerLogin, cleanOwnerName, sameUser, MAX_OWNER_NAME } from '../lib/owner.js';
import { ownerFallback } from '../lib/talentia/owners.js';
import { colleaguesOf } from '../lib/cover.js';
import { ErrorKind } from '../lib/talentia/http.js';
import { orderKey } from '../lib/po-key.js';
import { handLines } from '../lib/shared-notes.js';
import { namedOwner, knownName } from './people.js';
import { askingByHand, handLinesNode } from './text-by-hand.js';
import { personPicker, loginOf } from './person-picker.js';
import * as peopleLib from '../lib/people.js';
import * as store from '../lib/store.js';

// Several POs' owners: how many failures in a row end them, and each outcome's tone (ui/attribute-job.js).
const OWNER_FAILURES = 3;
const OUTCOME_TONE = { saved: 'ok', unchanged: 'ok', local: 'info', byHand: 'warn', notTried: '' };
const SOURCE_ICONS = { talentia: 'shield', local: 'lock', requester: 'user' };

// The user, as Talentia names them.
const meOf = (ctx) => ({ login: String(ctx.service?.state?.requester || '').trim(), name: String(ctx.service?.state?.requesterLabel || '').trim() });
const isMe = (ctx, login) => sameUser(login, meOf(ctx).login);
// "John DOE (jdoe)"; the user: "John DOE (you)".
// A login without a name: the one PO Boost knows for it (1.66, ui/people.js).
const personText = (ctx, p) => (isMe(ctx, p?.login) ? t('ow.youSuffix', { name: knownName(p.login) || p.name || p.login }) : ownerLabel(namedOwner(p)));

// Where an owner is kept, as a small chip: in Talentia (verified), in this browser only, or none set (the requester).
export function ownerSource(owner) {
  return h('span', { class: `ow-src ${owner.source}`, 'data-testid': 'owner-source', 'data-source': owner.source, 'data-tip': t(`ow.src.${owner.source}Tip`) },
    icon(SOURCE_ICONS[owner.source], { size: 11 }), t(`ow.src.${owner.source}`));
}

// Who created `order`: who entered it in Talentia, else its requester (as its list line always said, "by <name>").
export const creatorOf = (order) => ({ login: String(order?.createdBy || order?.requester || '').trim().toLowerCase(), name: '' });
// Its creator when another owner is set (1.67.0: both shown), else null.
export function otherCreator(order, owner) {
  const creator = creatorOf(order);
  return owner.source !== 'requester' && creator.login && !sameUser(creator.login, owner.login) ? creator : null;
}

// The Owner column's cell (ui/po-columns.js): its owner, its requester (quieter) when none is set; its creator below
// when another owner is set.
export function ownerCell(ctx, order) {
  const owner = ownerOf(order, ownersOf(ctx));
  if (!owner.login) return h('span', { class: 'muted' }, '—');
  const creator = otherCreator(order, owner);
  return h('span', { class: `ow-cell ${owner.source}`, 'data-testid': 'owner-cell', 'data-source': owner.source, 'data-tip': t(`ow.src.${owner.source}Tip`) },
    owner.source === 'requester' ? null : icon(SOURCE_ICONS[owner.source], { size: 12 }), personText(ctx, owner),
    creator ? h('span', { class: 'ow-cell-creator muted', 'data-testid': 'owner-cell-creator' }, t('ow.createdBy', { name: personText(ctx, creator) })) : null);
}

// `order`'s owner on its page: { el, dispose }. It follows every change (this tab, another one, the scan).
export function ownerPanel(ctx, order) {
  const key = orderKey(order);
  const el = h('section', { class: 'ow-panel', 'data-testid': 'po-owner', 'aria-label': t('ow.label') });
  let disposed = false;

  async function remove(owner) {
    const requester = ownerOf(order, {});
    const local = owner.source === 'local';
    const ok = await confirmDialog({
      title: t('ow.removeTitle', { po: order.number }), danger: !local, confirmLabel: t('ow.removeConfirm'),
      text: t(local ? 'ow.removeTextLocal' : 'ow.removeText', { name: requester.login || '—' }),
    });
    if (!ok || disposed) return;
    if (local) {
      await ctx.ownership.setLocal(order, null);
      toast(t('ow.removedToast', { po: order.number }));
      return;
    }
    try {
      const out = await askingByHand((accept) => ctx.ownership.setTalentia(order, null, { accept }), { po: order.number, remove: true });
      if (!out) return;
      toast(t(out.unchanged ? 'ow.removedAlready' : 'ow.removedToast', { po: order.number }), out.unchanged ? 'info' : 'ok');
    } catch (err) {
      if (!ownerFallback(err) || !requester.login) {
        toast(errorText(err), 'bad', 12000);
        return;
      }
      // Talentia refused it: the requester as owner, in this browser only, when the user wants it.
      const keep = await confirmDialog({
        title: t('ow.removeTitle', { po: order.number }), text: t('ow.removeRefused', { error: errorText(err) }), confirmLabel: t('ow.keepRequesterLocal'),
      });
      if (keep && !disposed) {
        await ctx.ownership.setLocal(order, { login: requester.login, name: '' });
        toast(t('ow.localToast', { po: order.number, name: requester.login }));
      }
    }
  }

  // The owner texts someone changed in Talentia, as last read.
  const changedTexts = () => (ctx.ownership?.lastRead(order)?.texts || []).filter((x) => !x.verified);

  async function cleanUp(owner) {
    const changed = changedTexts();
    const said = t('ow.cleanupText', { po: order.number, name: ownerLabel(owner) });
    const ok = await confirmDialog({
      title: t('ow.cleanupTitle'), text: changed.length ? h('span', null, said, ' ', t('ow.cleanupByHand'), handLinesNode(changed.flatMap((x) => handLines(x.note.text, x.added)))) : said, confirmLabel: t('ow.cleanupConfirm'), danger: true,
    });
    if (!ok || disposed) return;
    try {
      const n = await ctx.ownership.cleanUp(order, { accept: changed.map((x) => x.note.text) });
      toast(tn('ow.cleaned', n, { po: order.number }), n ? 'ok' : 'info');
    } catch (err) {
      toast(errorText(err), 'bad', 12000);
    }
    render();
  }

  function render() {
    if (disposed) return;
    const owner = ownerOf(order, ownersOf(ctx));
    const rec = ownersOf(ctx)[key];
    const read = ctx.ownership?.lastRead(order);
    const extra = owner.source === 'talentia' ? (read?.others || []).length : 0;
    const lang = getLanguage();
    el.dataset.source = owner.source;
    el.replaceChildren(
      h('span', { class: 'ow-icon', 'aria-hidden': 'true' }, icon('userCheck', { size: 16 })),
      h('div', { class: 'ow-main' },
        h('div', { class: 'ow-line' }, h('span', { class: 'ow-k' }, t('ow.label')),
          h('b', { class: 'ow-name', 'data-testid': 'po-owner-name', 'data-login': owner.login }, owner.login ? personText(ctx, owner) : '—'), ownerSource(owner)),
        otherCreator(order, owner) ? h('div', { class: 'ow-sub muted', 'data-testid': 'po-owner-creator' },
          t('ow.createdBy', { name: personText(ctx, otherCreator(order, owner)) })) : null,
        owner.by && owner.source !== 'requester' ? h('div', { class: 'ow-sub muted', 'data-testid': 'po-owner-by' },
          owner.on ? t('ow.setBy', { name: personText(ctx, owner.by), date: displayDate(owner.on, lang) }) : t('ow.setByNoDate', { name: personText(ctx, owner.by) })) : null,
        rec?.other ? h('div', { class: 'ow-sub muted', 'data-testid': 'po-owner-other' }, t(`ow.other.${rec.other.source}`, { name: ownerLabel(rec.other) })) : null,
        owner.source !== 'talentia' && changedTexts().length ? h('div', { class: 'ow-extra', 'data-testid': 'po-owner-by-hand' }, icon('alert', { size: 14 }), h('span', null, t('ow.byHand'))) : null,
        extra ? h('div', { class: 'ow-extra', 'data-testid': 'po-owner-extra' }, icon('alert', { size: 14 }), h('span', null, tn('ow.extra', extra)),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'po-owner-cleanup', onclick: busyClick(() => cleanUp(owner)) }, t('ow.cleanup'))) : null),
      h('div', { class: 'ow-actions' },
        h('button', {
          type: 'button', class: 'btn sm', 'data-testid': 'po-owner-change', onclick: () => openOwnerDialog(ctx, [order]),
        }, icon('edit', { size: 14 }), t(owner.source === 'requester' ? 'ow.set' : 'ow.change')),
        owner.source === 'requester' ? null : h('button', {
          type: 'button', class: 'btn sm ghost', 'data-testid': 'po-owner-remove', onclick: busyClick(() => remove(owner)),
        }, icon('x', { size: 14 }), t('ow.remove'))));
  }

  const onChange = () => render();
  ctx.ownerEvents?.addEventListener('change', onChange);
  ctx.ownerEvents?.addEventListener('read', onChange);
  render();
  return {
    el,
    dispose() {
      disposed = true;
      ctx.ownerEvents?.removeEventListener('change', onChange);
      ctx.ownerEvents?.removeEventListener('read', onChange);
    },
  };
}

// The full list of Talentia's users (the names agent's lib/people.js: knownPeople, loadDirectory, directoryState when
// there; else what app.js offers: ctx.people, ctx.readPeopleDirectory, and how the last read went, KEYS.peopleRead).
// Never an error shown: a list Talentia does not share is said quietly in its button.
async function directoryNow(ctx) {
  if (typeof peopleLib.directoryState === 'function') return await peopleLib.directoryState(ctx);
  const read = peopleLib.directoryReadsOf(await store.get(store.KEYS.peopleRead, null))[peopleLib.accountKey(ctx.service?.baseUrl, ctx.service?.state?.requester)];
  if (!read) return { ok: false, count: 0, reason: '' };
  return { ok: read.at > 0, count: read.count, reason: read.at > 0 ? '' : read.reason };
}
async function loadDirectory(ctx) {
  try {
    if (typeof peopleLib.loadDirectory === 'function') return await peopleLib.loadDirectory(ctx, { force: true });
    await ctx.readPeopleDirectory?.();
    return await directoryNow(ctx);
  } catch {
    return { ok: false, count: 0, reason: 'failed' };
  }
}
// Everyone PO Boost knows a name for: [{ login, name }].
async function everyoneKnown(ctx) {
  const known = typeof peopleLib.knownPeople === 'function' ? await peopleLib.knownPeople(ctx) : peopleLib.peopleOf(await store.get(store.KEYS.people, {}));
  const list = Array.isArray(known) ? known.map((p) => ({ login: p.login, name: p.name || peopleLib.formatName(p) }))
    : Object.entries(known || {}).map(([login, p]) => ({ login, name: peopleLib.formatName(p) }));
  return list.filter((p) => isOwnerLogin(p.login));
}
// One row per person: a long login Talentia's lists cut (lib/people.js keeps both, LIST_LOGIN) shows once, as the lists
// write it when they show it (`shown`: the logins offered already), else as itself.
function oneRowEach(list, shown) {
  const cut = peopleLib.LIST_LOGIN || 10;
  const byLogin = new Map(list.map((p) => [loginOf(p.login), p]));
  return list.filter((p) => {
    const k = loginOf(p.login);
    if (k.length === cut) {
      const long = list.some((q) => loginOf(q.login).length > cut && loginOf(q.login).startsWith(k) && q.name === p.name);
      return !long || shown.has(k);
    }
    const short = k.length > cut ? byLogin.get(k.slice(0, cut)) : null;
    return !(short && short.name === p.name && shown.has(loginOf(short.login)));
  });
}
// Why the full list is not offered: Talentia does not share it with this account (refused, or it lists nobody), or it
// could not be read now.
const unavailable = (state) => (!state?.ok && ['unavailable', 'empty', 'denied', 'refused'].includes(state?.reason) ? 'moreUnavailable' : !state?.ok && state?.reason && state.reason !== 'reading' ? 'moreFailed' : '');

// Sets the owner of `orders` (one PO or several), each where it can be kept: an approved PO's in Talentia (once the user
// read that everyone who opens it reads it), the others' in this browser only (said why). The owner is picked from a list
// (ui/person-picker.js: the user, the current owner, the people Talentia's lists show; everyone Talentia names once
// "Load more" read it, when it shares it), or typed in ("Someone not in the list?"). Save waits for another owner than
// the current one; its words say where it goes. Talentia refusing some: said, and keeping them in this browser offered.
// Resolves once the dialog closes (true: saved).
export function openOwnerDialog(ctx, orders) {
  const list = orders.filter((o) => o?.number);
  if (!list.length) return Promise.resolve(false);
  const one = list.length === 1 ? list[0] : null;
  const shared = list.filter(canHoldOwnerText);
  const localOnly = list.filter((o) => !canHoldOwnerText(o));
  const me = meOf(ctx);
  const owners = ownersOf(ctx);
  const now = one ? ownerOf(one, owners) : null;
  const lang = getLanguage();
  // A login's name as shown ("First LAST"), '' when not known; the user's as Talentia names them otherwise.
  const nameFor = (login, given = '') => {
    const known = knownName(login);
    if (known) return known;
    const name = cleanOwnerName(given);
    if (!name) return '';
    const split = peopleLib.splitName(name);
    return split ? peopleLib.formatName(split) : name;
  };

  // The people offered, in order: the user, the current owner, those Talentia's lists show (their POs counted), then
  // everyone else known once loaded.
  const lists = [...(ctx.service?.orders || []), ...(ctx.service?.closedOrders?.orders || [])];
  const requested = new Map();
  for (const o of lists) {
    const k = loginOf(o?.requester);
    if (k) requested.set(k, (requested.get(k) || 0) + 1);
  }
  const people = new Map();
  // One entry per user (1.67): Talentia's lists write a long login cut to 10 characters (the requester) and whole (who
  // entered the PO): the same user, kept under the whole login in lower case, with one count of their POs.
  const add = (login, name, rank, hint = null, count = 0, { counted = false } = {}) => {
    const k = loginOf(login);
    if (!k || !isOwnerLogin(k)) return;
    // A cut login is someone else's when two users' logins start the same: the same user only under the same name.
    const sameName = (x) => !!name && !!people.get(x).name && people.get(x).name.toLowerCase() === name.toLowerCase();
    const wasKey = people.has(k) ? k : [...people.keys()].find((x) => sameUser(x, k) && sameName(x));
    const was = wasKey ? people.get(wasKey) : null;
    if (was) {
      if (k.length > wasKey.length) {
        people.delete(wasKey);
        was.login = k;
        people.set(k, was);
      }
      if (hint && !was.hints.includes(hint) && !(counted && was.counted)) was.hints.push(hint);
      was.counted ||= counted;
      was.count = Math.max(was.count, count);
      was.rank = Math.min(was.rank, rank);
      if (!was.name && name) was.name = name;
      return;
    }
    people.set(k, { login: k, name, rank, count, counted, hints: hint ? [hint] : [] });
  };
  if (me.login) add(me.login, nameFor(me.login, me.name), 0, t('ow.hint.you'));
  if (now?.login) add(now.login, nameFor(now.login, now.name), 1, t('ow.hint.current'));
  for (const c of colleaguesOf(lists, { me: me.login })) {
    const n = requested.get(c.code) || 0;
    add(c.label, nameFor(c.label, c.name), 2, n ? tn('ow.hint.requester', n) : tn('ow.hint.onPos', c.count), c.count, { counted: true });
  }
  const seenCount = people.size;
  let everyone = false;
  const ordered = () => [...people.values()]
    .sort((a, b) => a.rank - b.rank || b.count - a.count || (a.name || a.login).localeCompare(b.name || b.login, lang))
    .map((p) => ({ login: p.login, name: p.name, hint: p.hints.join(' · ') }));

  const uid = `ow-${Math.random().toString(36).slice(2, 8)}`;
  let manual = false;
  let busy = false;
  let pendingLocal = localOnly;
  let refusedNow = false;
  const picker = personPicker({
    label: t('ow.people'), placeholder: t('ow.searchPlaceholder'), people: ordered(), selected: now?.login || '', testId: 'owner',
    onPick: (p) => {
      setManual(false);
      fill(p);
      update();
    },
  });
  picker.input.id = `${uid}-search`;
  // The dialog's first focus, unless the user is already in it (ui/components.js).
  picker.input.autofocus = true;
  const loginIn = h('input', { class: 'input', id: `${uid}-login`, 'data-testid': 'owner-login', maxlength: '64', autocomplete: 'off', spellcheck: 'false', disabled: true });
  const nameIn = h('input', { class: 'input', id: `${uid}-name`, 'data-testid': 'owner-name', maxlength: String(MAX_OWNER_NAME), autocomplete: 'off', disabled: true });
  const fill = (p) => {
    loginIn.value = p?.login || '';
    nameIn.value = p?.name || '';
  };
  fill(picker.picked());
  const problem = h('div', { class: 'pace-error', role: 'alert', 'data-testid': 'owner-problem', hidden: true });
  const suggest = h('div', { class: 'ow-suggest', 'data-testid': 'owner-suggest', hidden: true });
  const refused = h('div', { class: 'banner warn', role: 'alert', 'data-testid': 'owner-refused', hidden: true });

  // "Load more": everyone Talentia names, when it shares the list with this account.
  const peopleCount = h('span', { class: 'muted pk-count', 'data-testid': 'owner-people-count' });
  const moreBtn = h('button', { type: 'button', class: 'btn sm ghost pk-more', 'data-testid': 'owner-more', onclick: () => loadMore() });
  function paintMore(state, n = 0) {
    moreBtn.dataset.state = state;
    moreBtn.disabled = state !== 'idle';
    moreBtn.removeAttribute('aria-busy');
    if (state === 'loading') {
      moreBtn.setAttribute('aria-busy', 'true');
      moreBtn.replaceChildren(dataWait(t('ow.moreLoading'), { testId: 'owner-more-wait' }), h('span', null, t('ow.moreLoading')));
    } else if (state === 'idle') moreBtn.replaceChildren(t('ow.more'));
    else if (state === 'done') moreBtn.hidden = true;
    else moreBtn.replaceChildren(t(`ow.${state}`));
    peopleCount.textContent = everyone ? tn('ow.peopleAll', n) : tn('ow.peopleSeen', seenCount);
  }
  async function loadMore() {
    paintMore('loading');
    const got = await loadDirectory(ctx);
    if (!m.open) return;
    const known = got?.ok ? oneRowEach(await everyoneKnown(ctx), new Set(people.keys())) : [];
    if (!got?.ok || !known.length) {
      paintMore(unavailable(got) || (got?.ok ? 'moreUnavailable' : 'moreFailed'));
      return;
    }
    everyone = true;
    for (const p of known) add(p.login, p.name, 3);
    picker.setPeople(ordered());
    paintMore('done', people.size);
  }
  paintMore('idle');
  // Talentia not sharing it with this account, as last read: said at once (nothing asked).
  directoryNow(ctx).then((state) => { if (m.open && moreBtn.dataset.state === 'idle' && unavailable(state) === 'moreUnavailable') paintMore('moreUnavailable'); }, () => {});

  // Someone not in the list: their code and name typed in; a code of someone known proposes them.
  const manualBtn = h('button', { type: 'button', class: 'link-btn', 'data-testid': 'owner-manual', 'aria-expanded': 'false', 'aria-controls': `${uid}-fields`, onclick: () => {
    setManual(!manual);
    if (manual) {
      picker.clear();
      fill(null);
      loginIn.focus();
    } else fill(picker.picked());
    update();
  } });
  function setManual(on) {
    manual = on;
    loginIn.disabled = !on;
    nameIn.disabled = !on;
    manualBtn.setAttribute('aria-expanded', String(on));
    manualBtn.textContent = t(on ? 'ow.fromList' : 'ow.manual');
    fields.classList.toggle('on', on);
  }
  const knownPerson = (login) => {
    const k = loginOf(login);
    const p = people.get(k);
    if (p) return { login: p.login, name: p.name };
    const name = knownName(k);
    return name ? { login: k, name } : null;
  };
  loginIn.addEventListener('input', () => {
    const p = knownPerson(loginIn.value);
    suggest.hidden = !p;
    if (p) {
      suggest.replaceChildren(h('span', null, t('ow.suggest', { name: ownerLabel({ login: p.login, name: p.name }) })),
        h('button', { type: 'button', class: 'link-btn', 'data-testid': 'owner-suggest-use', onclick: () => {
          if (!people.has(loginOf(p.login))) {
            add(p.login, p.name, 3);
            picker.setPeople(ordered());
          }
          picker.select(p.login);
          setManual(false);
          fill(picker.picked() || p);
          suggest.hidden = true;
          update();
          picker.focus();
        } }, t('ow.suggestUse')));
    }
    update();
  });
  nameIn.addEventListener('input', update);

  // Where it goes, for one PO (and what it is now) or several (how many go where).
  const nowLine = one ? h('div', { class: 'ow-now', 'data-testid': 'owner-now' },
    h('span', { class: 'ow-k' }, t('ow.now')),
    now.source === 'requester'
      ? h('span', null, t('ow.nowRequester', { name: personText(ctx, now) }))
      : h('span', null, h('b', null, personText(ctx, now)), now.by ? h('span', { class: 'muted' }, ` ${now.on ? t('ow.nowSetBy', { name: personText(ctx, now.by), date: displayDate(now.on, lang) }) : t('ow.nowSetByNoDate', { name: personText(ctx, now.by) })}`) : null),
    ownerSource(now)) : h('div', { class: 'ow-now', 'data-testid': 'owner-split' },
    h('span', { class: 'ow-k' }, tn('ow.forMany', list.length)),
    h('span', null, [shared.length ? tn('ow.toTalentia', shared.length) : null, localOnly.length ? tn('ow.toLocal', localOnly.length) : null].filter(Boolean).join(', ')));
  const notices = [
    shared.length ? h('p', { class: 'sn-warn', 'data-testid': 'owner-shared-warning' }, icon('users', { size: 14 }),
      h('span', null, one ? t('ow.shared', { po: one.number }) : tn('ow.sharedMany', shared.length))) : null,
    localOnly.length ? h('div', { class: 'banner warn', 'data-testid': 'owner-local-warning' }, icon('alert'),
      h('div', { class: 'grow' }, one ? t('ow.localWhy', { po: one.number }) : tn('ow.localWhyMany', localOnly.length))) : null,
  ];
  const fields = h('div', { class: 'ow-fields', id: `${uid}-fields`, 'data-testid': 'owner-fields' },
    h('div', { class: 'field' }, h('label', { for: loginIn.id }, t('ow.login')), loginIn),
    h('div', { class: 'field' }, h('label', { for: nameIn.id }, t('ow.name')), nameIn));
  setManual(false);
  const content = h('div', { class: 'ow-dialog' },
    h('p', { class: 'help' }, t('ow.help')),
    nowLine,
    h('div', { class: 'field' }, h('label', { for: picker.input.id }, t('ow.pick')), picker.el,
      h('div', { class: 'pk-foot' }, peopleCount, moreBtn)),
    h('div', { class: 'ow-manual' }, manualBtn, fields, suggest, problem),
    ...notices, refused);

  // The owner picked or typed: { login, name }, or null (none yet, or a code that cannot be one).
  const chosen = () => {
    if (manual) {
      const login = loginIn.value.trim();
      return isOwnerLogin(login) ? { login, name: cleanOwnerName(nameIn.value) } : null;
    }
    const p = picker.picked();
    return p ? { login: p.login, name: cleanOwnerName(p.name) } : null;
  };
  // Another owner than the one it has (for several POs: than one of theirs at least).
  const differs = (owner) => list.some((o) => loginOf(ownerOf(o, owners).login) !== loginOf(owner.login));
  function update() {
    const owner = chosen();
    const typed = manual && loginIn.value.trim();
    problem.textContent = t('ow.loginBad');
    problem.hidden = !typed || !!owner;
    const ready = !!owner && (refusedNow || differs(owner));
    saveBtn.disabled = busy || !ready;
    saveBtn.title = owner && !ready ? t('ow.sameOwner') : '';
  }

  let done = false;
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });
  const lock = (on) => {
    busy = on;
    picker.input.disabled = on;
    manualBtn.disabled = on;
    if (on) {
      loginIn.disabled = true;
      nameIn.disabled = true;
    } else setManual(manual);
    m.setDismissible(!on);
    update();
  };

  async function keepLocal(owner, targets) {
    for (const o of targets) await ctx.ownership.setLocal(o, owner);
    toast(targets.length === 1 ? t('ow.localToast', { po: targets[0].number, name: ownerLabel(owner) }) : tn('ow.localManyToast', targets.length, { name: ownerLabel(owner) }));
  }

  // Several POs, not all saved (1.98): what became of each, in the dialog. Nothing is sent again from here; those Talentia
  // refused can be kept in this browser. `error`: what stopped it before the last one.
  function showResults(owner, results, error) {
    const rowOf = (r) => h('li', { 'data-po': r.order.number, 'data-state': r.state },
      h('b', null, r.order.number), h('span', { class: 'grow ellipsis' }, r.order.description || ''), h('span', { class: `pill ${OUTCOME_TONE[r.state] ?? 'bad'}` }, r.text));
    const rows = h('ul', { class: 'at-results', 'data-testid': 'owner-results' }, results.map(rowOf));
    const saved = results.filter((r) => ['saved', 'unchanged', 'local'].includes(r.state)).length;
    const denied = results.filter((r) => r.state === 'denied');
    const closeBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'owner-results-close', onclick: () => m.close() }, t('g.close'));
    const keepBtn = denied.length ? h('button', { type: 'button', class: 'btn', 'data-testid': 'owner-results-keep', onclick: busyClick(async () => {
      await keepLocal(owner, denied.map((r) => r.order));
      for (const r of denied) Object.assign(r, { state: 'local', text: t('ow.out.local') });
      rows.replaceChildren(...results.map(rowOf));
      keepBtn.remove();
      closeBtn.focus();
    }) }, icon('lock', { size: 14 }), t('ow.keepLocal')) : null;
    m.setContent(h('div', { class: 'ow-dialog' },
      h('div', { class: `banner ${error ? 'bad' : 'warn'}`, role: 'status', 'data-testid': 'owner-results-said' }, icon('alert'), h('div', { class: 'grow' },
        h('div', null, tn('ow.resultsSaved', saved, { total: results.length, name: ownerLabel(owner) })),
        error ? h('div', null, t('at.write.stopped', { error: errorText(error) })) : null)),
      rows));
    m.setFooter([keepBtn, closeBtn].filter(Boolean));
    m.setDismissible(true);
    closeBtn.focus();
  }

  // Several POs, one after another: stopped once signed out, or after OWNER_FAILURES in a row (Talentia, or the user's
  // rights, would refuse the rest too). One changed by hand in Talentia is left as it is: said, to do on its own page.
  async function saveMany(owner) {
    const results = [];
    let error = null;
    let inARow = 0;
    for (const [i, o] of shared.entries()) {
      if (error) {
        results.push({ order: o, state: 'notTried', text: t('at.out.notTried') });
        continue;
      }
      saveLabel.textContent = t('ow.savingMany', { i: i + 1, n: shared.length });
      try {
        const out = await ctx.ownership.setTalentia(o, owner);
        const state = out.unchanged ? 'unchanged' : 'saved';
        results.push({ order: o, state, text: t(`at.out.${state}`) });
        inARow = 0;
      } catch (err) {
        const state = err.outcome === 'unknown' ? 'unknown' : err.code === 'byHand' ? 'byHand' : ownerFallback(err) ? 'denied' : 'failed';
        results.push({ order: o, state, text: state === 'unknown' ? t('at.out.unknown') : errorText(err) });
        inARow = state === 'byHand' ? 0 : inARow + 1;
        if (err.kind === ErrorKind.SIGNED_OUT || (inARow >= OWNER_FAILURES && i < shared.length - 1)) error = err;
      }
    }
    if (localOnly.length) {
      let failed = null;
      await keepLocal(owner, localOnly).catch((err) => { failed = err; });
      results.push(...localOnly.map((order) => (failed ? { order, state: 'failed', text: errorText(failed) } : { order, state: 'local', text: t('ow.out.local') })));
    }
    done = results.some((r) => ['saved', 'unchanged', 'local'].includes(r.state));
    if (results.every((r) => ['saved', 'unchanged', 'local'].includes(r.state))) {
      if (shared.length) toast(tn('ow.savedManyToast', shared.length, { name: ownerLabel(owner) }));
      m.close();
    } else showResults(owner, results, error);
  }

  // One approved PO in Talentia, else in this browser; refused by Talentia, it waits for the user's word.
  async function save() {
    const owner = chosen();
    if (!owner) return;
    if (refusedNow) {
      await keepLocal(owner, pendingLocal);
      done = true;
      m.close();
      return;
    }
    lock(true);
    if (!one) {
      await saveMany(owner);
      return;
    }
    refused.hidden = true;
    try {
      if (shared.length) {
        saveLabel.textContent = t('ow.saving');
        const out = await askingByHand((accept) => ctx.ownership.setTalentia(one, owner, { accept }), { po: one.number });
        if (!out) return;
        toast(t(out.unchanged ? 'ow.unchangedToast' : 'ow.savedToast', { po: one.number, name: ownerLabel(owner) }), out.unchanged ? 'info' : 'ok');
      } else await keepLocal(owner, localOnly);
      done = true;
      m.close();
    } catch (err) {
      if (!ownerFallback(err)) {
        // Not known, changed meanwhile, signed out: said, nothing more done.
        toast(errorText(err), 'bad', 12000);
        return;
      }
      // Talentia refused it: kept in this browser instead, once the user says so.
      pendingLocal = [one];
      refusedNow = true;
      refused.replaceChildren(icon('alert'), h('div', { class: 'grow' }, t('ow.refused', { error: errorText(err) })));
      refused.hidden = false;
    } finally {
      if (!done) {
        paintSave();
        lock(false);
        if (refusedNow) saveBtn.focus();
      }
    }
  }

  // Its words say where it goes: Talentia, this browser (in approval, or refused), or both (several POs).
  const saveLabel = h('span');
  const saveIcon = h('span', { class: 'ow-save-icon' });
  function paintSave() {
    const where = refusedNow || !shared.length ? 'local' : localOnly.length ? 'both' : 'talentia';
    saveBtn.dataset.where = where;
    saveIcon.replaceChildren(icon(where === 'local' ? 'lock' : 'users', { size: 14 }));
    saveLabel.textContent = t(where === 'local' ? 'ow.keepLocal' : where === 'both' ? 'ow.saveMany' : 'ow.save');
  }
  const saveBtn = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'owner-save', onclick: busyClick(save) }, saveIcon, saveLabel);
  paintSave();
  const m = openModal({
    title: one ? t('ow.dialogTitle', { po: one.number }) : t('ow.dialogTitleMany', { n: list.length }), testId: 'owner-dialog', size: 'sm', content,
    onClose: () => resolveClosed(done),
  });
  m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'owner-cancel', onclick: () => m.close() }, t('g.cancel')), saveBtn]);
  update();
  return closed;
}
