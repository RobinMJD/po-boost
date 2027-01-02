// Chase messages (1.66): one ready message per person, to paste into Teams or open as an e-mail draft, asking them to
// receive their POs due (each with what is left to receive, and the deadline) or to approve the POs waiting for them
// (each with how long it has waited). In PO Boost's language. PO Boost knows no e-mail address: the user picks the
// recipient in Teams or Outlook. Pure, apart from the texts (lib/i18n.js, the language shown).
import { t, tn, getLanguage } from './i18n.js';
import { displayMoney, dateFormat, numberFormat, localeOf } from './format.js';
import { dayOfMonthText } from './receipt-months.js';

// An e-mail draft's address (mailto:) longer than this may not open (Outlook and Windows cut or refuse about 2,000
// characters): the message is then copied, and the draft opens with its subject and a word to paste it.
export const MAILTO_MAX = 1900;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// A deadline ('YYYY-MM-DD') as a message says it: "31 December", "1er décembre".
export function deadlineText(iso, lang = getLanguage()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const month = dateFormat(localeOf(lang), { month: 'long' }).format(new Date(y, m - 1, 1));
  return `${dayOfMonthText(d, lang)} ${month}`;
}

// What a message may say (the chase dialog's "Include" ticks, in this order): of each PO, and of them all (`total`), the
// deadline sentence and the "nothing to receive" line. `def`: ticked by default (the message as it always was); `id`:
// what names a PO, one of which stays ticked.
export const CHASE_FIELDS = Object.freeze({
  receive: Object.freeze([
    { key: 'number', def: true, id: true }, { key: 'description', def: true, id: true }, { key: 'supplier', def: true },
    { key: 'left', def: true }, { key: 'ordered', def: false }, { key: 'received', def: false }, { key: 'last', def: false },
    { key: 'deadline', def: true }, { key: 'nothing', def: true }, { key: 'total', def: false },
  ]),
  approve: Object.freeze([
    { key: 'number', def: true, id: true }, { key: 'description', def: true, id: true }, { key: 'supplier', def: true },
    { key: 'amount', def: true }, { key: 'days', def: true }, { key: 'level', def: false }, { key: 'total', def: false },
  ]),
});

export const defaultFields = (kind) => (CHASE_FIELDS[kind] || []).filter((f) => f.def).map((f) => f.key);

// The fields `value` (as remembered) ticks, read strictly: known ones, in CHASE_FIELDS order; with no PO identifier left,
// the PO number. Anything else: the defaults.
export function fieldsOf(kind, value) {
  const all = CHASE_FIELDS[kind] || [];
  if (!Array.isArray(value)) return defaultFields(kind);
  const on = new Set(value.filter((k) => all.some((f) => f.key === k)));
  if (!all.some((f) => f.id && on.has(f.key))) on.add('number');
  return all.filter((f) => on.has(f.key)).map((f) => f.key);
}

const dayText = (iso, lang) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return dateFormat(localeOf(lang), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(y, m - 1, d));
};
const pct = (part, whole, lang) => numberFormat(localeOf(lang), { style: 'percent', maximumFractionDigits: 0 }).format(whole > 0 ? part / whole : 0);

// One line per PO, with what `on` (a Set of CHASE_FIELDS keys) includes: its number, description, supplier, then for a
// receipt (`kind` 'receive') what is left, ordered, received so far and its last receipt, or for an approval its amount,
// how long it has waited and its level.
function lineOf(kind, item, lang, on) {
  const parts = [on.has('number') ? t('ch.po', { po: item.number }) : '', on.has('description') ? item.description : '', on.has('supplier') ? item.supplier : '']
    .map((s) => String(s || '').trim()).filter(Boolean);
  if (kind === 'receive') {
    if (on.has('left')) parts.push(t('ch.left', { amount: displayMoney(item.left, lang) }));
    if (on.has('ordered')) parts.push(t('ch.ordered', { amount: displayMoney(item.amount, lang) }));
    if (on.has('received')) parts.push(t('ch.received', { amount: displayMoney(item.received, lang), pct: pct(Number(item.received) || 0, Number(item.amount) || 0, lang) }));
    if (on.has('last')) {
      const date = dayText(item.lastDate, lang);
      parts.push(!date ? t('ch.lastNone') : item.lastBy ? t('ch.last', { date, by: item.lastBy }) : t('ch.lastNoBy', { date }));
    }
  } else {
    if (on.has('amount')) parts.push(displayMoney(item.amount, lang));
    if (on.has('days') && item.days != null) parts.push(tn('ch.waiting', item.days));
    if (on.has('level') && item.level) parts.push(item.of ? t('ch.levelOf', { n: item.level, of: item.of }) : t('ch.level', { n: item.level }));
  }
  return parts.join(' · ');
}

// The message: `kind` 'receive' | 'approve'; `to`: the person's name as the greeting says it (none: "Hello,"); `items`:
// [{ number, description, supplier, amount, left, received, lastDate, lastBy, deadline (receive), days, level, of
// (approve) }]; `deadline`: the day receipts are due ('YYYY-MM-DD', receive), asked for as soon as possible once before
// `today` (1.98). Items due on different days: no day for them all, each line says its own (1.101.1).
// `fields`: what it includes (CHASE_FIELDS keys; the
// defaults when not given). Returns { subject, text (plain, for Teams), html (the same, for a rich paste) }.
export function chaseMessage({ kind, to = '', items = [], deadline = '', today = '', lang = getLanguage(), fields = null }) {
  const on = new Set(fieldsOf(kind, fields));
  const n = items.length;
  const mixed = kind === 'receive' && new Set(items.map((item) => item.deadline || deadline)).size > 1;
  const date = kind === 'receive' && on.has('deadline') && !mixed ? deadlineText(deadline, lang) : '';
  const late = !!date && !!today && deadline < today;
  const subject = kind === 'receive' ? (date ? t(late ? 'ch.subject.receiveLate' : 'ch.subject.receive', { date }) : t('ch.subject.receiveNoDate')) : t('ch.subject.approve');
  const hello = String(to || '').trim() ? t('ch.hello', { name: String(to).trim() }) : t('ch.helloAll');
  const intro = kind === 'receive' ? tn(date ? (late ? 'ch.intro.receiveLate' : 'ch.intro.receive') : 'ch.intro.receiveNoDate', n, { date }) : tn('ch.intro.approve', n);
  const dueOf = (item) => {
    const day = item.deadline || deadline;
    const said = mixed && on.has('deadline') ? deadlineText(day, lang) : '';
    return said ? ` · ${t(today && day < today ? 'ch.wasDue' : 'ch.dueBy', { date: said })}` : '';
  };
  const lines = items.map((item) => lineOf(kind, item, lang, on) + dueOf(item));
  const sum = items.reduce((a, item) => a + (Number(kind === 'receive' ? item.left : item.amount) || 0), 0);
  const total = on.has('total') ? t(`ch.total.${kind}`, { amount: displayMoney(sum, lang) }) : '';
  const outro = kind === 'receive' && !on.has('nothing') ? '' : t(`ch.outro.${kind}`);
  const thanks = t('ch.thanks');
  const text = [hello, '', intro, '', ...lines.map((l) => `• ${l}`), ...(total ? ['', total] : []), ...(outro ? ['', outro] : []), '', thanks].join('\n');
  const html = `<p>${esc(hello)}</p><p>${esc(intro)}</p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${total ? `<p>${esc(total)}</p>` : ''}`
    + `${outro ? `<p>${esc(outro)}</p>` : ''}<p>${esc(thanks)}</p>`;
  return { subject, text, html };
}

const enc = (s) => encodeURIComponent(String(s).replace(/\r?\n/g, '\r\n'));

// The e-mail draft of a message, with no recipient: { href, fits }. A message too long for one (`max`) gives a draft with
// its subject and a word to paste it (`fits` false: copy the message first).
export function mailtoOf({ subject, text }, max = MAILTO_MAX) {
  const href = `mailto:?subject=${enc(subject)}&body=${enc(text)}`;
  if (href.length <= max) return { href, fits: true };
  return { href: `mailto:?subject=${enc(subject)}&body=${enc(t('ch.pasteHere'))}`, fits: false };
}
