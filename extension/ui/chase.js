// Chasing (1.66): "Ask to receive" / "Ask to approve" builds one ready message per person (lib/chase.js): their POs,
// amounts and the deadline, in PO Boost's language. Copied for Teams (rich text and plain), or opened as an e-mail draft
// without recipient (PO Boost knows no e-mail address: the user picks it). Each PO then records the chase (its
// follow-up, ui/followups.js), with a next check three days later. From the Team page, Purchase orders' ticked rows
// (ui/bulk.js) and a PO's ⋮ menu (ui/po-actions.js) or page. What the messages include is ticked above them ("Include:",
// lib/chase.js CHASE_FIELDS), remembered across sessions (lib/prefs-memory.js 'chase.receive.fields', '…approve…').
import { h, icon } from './dom.js';
import { openModal, toast, toClipboard } from './components.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { chaseMessage, mailtoOf, CHASE_FIELDS, defaultFields, fieldsOf } from '../lib/chase.js';
import { recall, remember, forget } from '../lib/prefs-memory.js';
import { isoDay } from '../lib/days.js';
import { leftOf, boardKind, closingOf, waitingSince, nameKey, personKey, personKeys } from '../lib/team.js';
import { addDays } from '../lib/followups.js';
import { ownerOf, ownersOf } from '../lib/owner.js';
import { validationDayOf } from '../lib/receipt-months.js';
import { displayMoney, todayIso } from '../lib/format.js';
import { isOn } from '../lib/features.js';
import { receiptDueOf } from './lifecycle.js';
import { recordChases } from './followups.js';
import { namedOwner, personFirstName, nameOfLogin } from './people.js';

// Days after a chase its POs come back to check (Home's "To check again today").
export const CHASE_RECHECK_DAYS = 3;
const TODO = new Set(['due', 'late', 'missing']);

// Copies `text` and its rich version `html` (Teams and Outlook paste the list as a list), or the text alone where the
// browser refuses rich text. Resolves to whether it was copied.
export async function copyRich(text, html) {
  try {
    if (html && globalThis.ClipboardItem && globalThis.navigator?.clipboard?.write) {
      await toClipboard((clip) => clip.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]));
      return true;
    }
  } catch { /* the text alone, below */ }
  try {
    await toClipboard((clip) => clip.writeText(text));
    return true;
  } catch {
    return false;
  }
}

// What a PO's chase may say of it (lib/chase.js chaseMessage: the fields ticked tell what it does).
const itemOf = (o, extra = {}) => {
  const received = Number(o.received) || 0;
  return {
    number: o.number, description: o.description, supplier: o.supplierName || o.supplierCode, left: leftOf(o), amount: Number(o.amount) || 0, received,
    lastDate: received > 0 ? isoDay(o.raw?.dateReception) : '', lastBy: received > 0 && o.raw?.receptionBy ? nameOfLogin(o.raw.receptionBy) : '', ...extra,
  };
};

// The POs to receive, by owner (lib/owner.js): [{ person, orders, items, deadline }]. Each item's deadline: the month's,
// or last month's while it is still missing then. The group's: last month's as soon as one of them is.
export function receiveGroups(ctx, entries) {
  const closing = closingOf(todayIso(), { receiptDue: receiptDueOf(ctx.settings), validationDay: validationDayOf(ctx.settings) });
  const groups = new Map();
  const owned = entries.map((e) => ({ ...e, owner: namedOwner(ownerOf(e.order, ownersOf(ctx))) }));
  const keyOf = personKeys(owned.map((e) => e.owner));
  for (const { order, life, owner } of owned) {
    const key = keyOf(owner);
    const g = groups.get(key) || { person: { login: owner.login, name: owner.name || owner.login }, orders: [], items: [], deadline: closing.dueBy };
    // Said with their whole code and name.
    if (personKey(owner) === key && String(g.person.login || '').length < String(owner.login || '').length) g.person = { login: owner.login, name: owner.name || owner.login };
    const missing = life?.month === 'missing' && closing.prev;
    g.orders.push(order);
    g.items.push(itemOf(order, { deadline: missing ? closing.prev.dueBy : closing.dueBy }));
    if (missing) g.deadline = closing.prev.dueBy;
    groups.set(key, g);
  }
  return [...groups.values()];
}

// Whether `name` (VDoc's) is the user: never asked to approve by themself.
const isMe = (ctx, name) => !!ctx.vdoc?.isMe?.(name);

// The POs in approval, by the approver they wait for (VDoc), the user apart: [{ person, orders, items }].
export function approveGroups(ctx, entries) {
  const groups = new Map();
  for (const { order, life } of entries) {
    const { ts } = waitingSince(order, life, ctx.vdoc?.approval?.(order.number, order.company));
    const days = ts ? Math.max(0, Math.floor((Date.now() - ts) / 864e5)) : null;
    const step = life?.byId?.approval || {};
    for (const name of (life?.who || []).filter((n) => !isMe(ctx, n))) {
      const key = nameKey(name);
      const g = groups.get(key) || { person: { login: '', name }, orders: [], items: [] };
      g.orders.push(order);
      g.items.push(itemOf(order, { days, level: step.level || null, of: step.of || null }));
      groups.set(key, g);
    }
  }
  return [...groups.values()];
}

// Which chases `entries` ([{ order, life }]) allow: [{ kind, groups }] for those with a receipt to do (to their owners)
// and those waiting for an approver (to them). None with the Team page turned off.
export function chaseChoices(ctx, entries) {
  if (!isOn(ctx.settings, 'team')) return [];
  const toReceive = entries.filter((e) => e.order?.number && TODO.has(boardKind(e.life)));
  const toApprove = entries.filter((e) => e.order?.number && e.life?.phase === 'approval' && (e.life.who || []).some((n) => !isMe(ctx, n)));
  return [
    toReceive.length ? { kind: 'receive', entries: toReceive } : null,
    toApprove.length ? { kind: 'approve', entries: toApprove } : null,
  ].filter(Boolean);
}

// The ⋮ menu's entries for one PO (ui/po-actions.js): "Ask to receive" or "Ask to approve".
export function chaseMenuItems(ctx, order, life) {
  return chaseChoices(ctx, [{ order, life }]).map((c) => ({
    id: `chase-${c.kind}`, iconName: 'send', label: t(`ch.ask.${c.kind}`), title: t(`ch.ask.${c.kind}Tip`), onSelect: () => openChase(ctx, { kind: c.kind, entries: c.entries }),
  }));
}

// The dialog: one message per person (`groups`, or built from `entries`), each copied or opened as an e-mail draft;
// `onDone()` once a chase is recorded.
export function openChase(ctx, { kind, entries = null, groups = null, onDone = null }) {
  const list = groups || (kind === 'receive' ? receiveGroups(ctx, entries) : approveGroups(ctx, entries));
  if (!list.length) {
    toast(t('ch.nothing'), 'info');
    return null;
  }
  const lang = getLanguage();
  // What every message includes: remembered for next time, the defaults forgotten (none kept).
  const memoryKey = `chase.${kind}.fields`;
  let fields = fieldsOf(kind, recall(memoryKey, null));
  const cards = list.map((g, i) => personCard(g, i));
  const include = includeBox();
  const modal = openModal({
    title: tn(`ch.title.${kind}`, list.length), size: 'lg', testId: 'chase',
    content: h('div', { class: 'ch-list' }, h('p', { class: 'help ch-help' }, icon('info', { size: 14 }), h('span', null, t('ch.help'))), include.el, ...cards.map((c) => c.el)),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'chase-close', onclick: () => modal.close() }, t('g.close'))],
  });
  return modal;

  // "Include:": a tick per field (lib/chase.js CHASE_FIELDS); each change rebuilds the messages not edited by hand. The last
  // PO identifier ticked (number or description) cannot be unticked.
  function includeBox() {
    const boxes = CHASE_FIELDS[kind].map((f) => {
      const input = h('input', {
        type: 'checkbox', id: `ch-field-${f.key}`, checked: fields.includes(f.key), 'data-testid': `chase-field-${f.key}`, 'data-field': f.key,
        onchange: () => set(CHASE_FIELDS[kind].filter((x) => boxes.find((b) => b.key === x.key).input.checked).map((x) => x.key)),
      });
      return { key: f.key, id: !!f.id, input, el: h('label', { class: 'ch-field', for: `ch-field-${f.key}` }, input, h('span', null, t(`ch.f.${f.key}`))) };
    });
    const reset = h('button', {
      type: 'button', class: 'link-btn ch-defaults', 'data-testid': 'chase-fields-default', title: t('ch.defaultsTip'), onclick: () => set(defaultFields(kind)),
    }, t('ch.defaults'));
    function show() {
      for (const b of boxes) b.input.checked = fields.includes(b.key);
      const ids = boxes.filter((b) => b.id && b.input.checked);
      for (const b of boxes) {
        const last = ids.length === 1 && ids[0] === b;
        b.input.disabled = last;
        b.el.title = last ? t('ch.idTip') : '';
        b.el.classList.toggle('locked', last);
      }
      reset.hidden = fields.join() === defaultFields(kind).join();
    }
    function set(next) {
      fields = fieldsOf(kind, next);
      if (fields.join() === defaultFields(kind).join()) forget(memoryKey);
      else remember(memoryKey, fields);
      show();
      for (const c of cards) c.refresh();
    }
    show();
    return {
      el: h('fieldset', { class: 'ch-include', 'data-testid': 'chase-include' }, h('legend', null, t('ch.include')), h('div', { class: 'ch-fields' }, ...boxes.map((b) => b.el), reset)),
    };
  }

  function personCard(g, i) {
    // The first name when known (1.66, ui/people.js), else the name or login.
    let greeting = (g.person.login ? personFirstName(g.person.login) : '') || g.person.name || g.person.login || '';
    let edited = false;
    let recorded = false;
    const build = () => chaseMessage({ kind, to: greeting, items: g.items, deadline: g.deadline || '', today: todayIso(), lang, fields });
    let message = build();
    // The message built again (the ticks, the greeting), unless edited by hand: then kept, "Rebuild message" offered.
    const refresh = () => {
      if (edited) return;
      message = build();
      area.value = message.text;
      sync();
    };
    const nameId = `ch-name-${i}`;
    const textId = `ch-text-${i}`;
    const nameInput = h('input', {
      class: 'input', id: nameId, value: greeting, maxLength: 80, 'data-testid': 'chase-name',
      oninput: (e) => {
        greeting = e.target.value;
        refresh();
      },
    });
    const area = h('textarea', {
      class: 'textarea ch-text', id: textId, rows: Math.min(14, 8 + g.items.length), 'data-testid': 'chase-text', spellcheck: 'true',
      oninput: () => {
        edited = true;
        editedNote.hidden = false;
        sync();
      },
    });
    area.value = message.text;
    const editedNote = h('div', { class: 'ch-edited', 'data-testid': 'chase-edited', hidden: true },
      h('span', { class: 'muted' }, t('ch.edited')),
      h('button', {
        type: 'button', class: 'btn sm', 'data-testid': 'chase-rebuild', title: t('ch.rebuildTip'),
        onclick: () => {
          edited = false;
          editedNote.hidden = true;
          refresh();
          area.focus();
        },
      }, icon('refresh', { size: 14 }), t('ch.rebuild')));
    // As copied: the message built (rich and plain), or the user's own words once changed (plain).
    const current = () => (edited ? { subject: message.subject, text: area.value, html: '' } : message);
    const done = h('span', { class: 'ch-done', 'data-testid': 'chase-done', hidden: true }, icon('check', { size: 14 }), t('ch.recorded'));
    const record = async () => {
      if (recorded) return;
      recorded = true;
      try {
        await recordChases(g.orders, { to: g.person, kind, by: ctx.service?.state?.requester || '', next: addDays(todayIso(), CHASE_RECHECK_DAYS) });
        done.hidden = false;
        onDone?.();
      } catch (err) {
        recorded = false;
        toast(String(err?.message || err), 'bad', 6000);
      }
    };
    const copyBtn = h('button', {
      type: 'button', class: 'btn sm primary', 'data-testid': 'chase-copy',
      onclick: async () => {
        const m = current();
        if (!(await copyRich(m.text, m.html))) {
          toast(t('g.copyFailed'), 'bad', 6000);
          return;
        }
        toast(t('ch.copied', { name: greeting || g.person.name }));
        await record();
      },
    }, icon('copy', { size: 14 }), t('ch.copy'));
    // A link: the browser opens the e-mail program; a message too long for its address is copied first.
    const mailLink = h('a', {
      class: 'btn sm', 'data-testid': 'chase-mail', href: '#', rel: 'noopener',
      onclick: async () => {
        const m = current();
        if (mailLink.dataset.fits === '0') {
          await copyRich(m.text, m.html);
          toast(t('ch.mailLong'), 'info', 8000);
        }
        await record();
      },
    }, icon('send', { size: 14 }), t('ch.mail'));
    function sync() {
      const draft = mailtoOf(current());
      mailLink.href = draft.href;
      mailLink.dataset.fits = draft.fits ? '1' : '0';
      mailLink.title = draft.fits ? t('ch.mailTip') : t('ch.mailLongTip');
    }
    sync();
    const total = g.items.reduce((n, it) => n + (kind === 'receive' ? it.left : it.amount), 0);
    const el = h('section', { class: 'ch-person card', 'data-testid': 'chase-person', 'data-login': g.person.login || '', 'data-name': g.person.name || '' },
      h('div', { class: 'ch-head' },
        h('span', { class: 'ch-avatar', 'aria-hidden': 'true' }, icon('user', { size: 16 })),
        h('div', { class: 'grow' }, h('b', null, g.person.name || g.person.login || t('tm.nobody')),
          h('div', { class: 'sub' }, tn('tm.pos', g.items.length), ' · ', h('span', { class: 'money' }, displayMoney(total, lang)),
            kind === 'receive' ? ` ${t('tm.leftShort')}` : '')),
        done),
      h('div', { class: 'field ch-name' }, h('label', { for: nameId }, t('ch.greeting')), nameInput),
      h('div', { class: 'field' }, h('label', { for: textId }, t('ch.message')), area, editedNote),
      h('div', { class: 'ch-actions' }, copyBtn, mailLink));
    return { el, refresh };
  }
}
