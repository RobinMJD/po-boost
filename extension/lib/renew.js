// Renewing a PO (1.31): the same purchase for the period after its own, as a new draft, its description saying the new
// period as the old one was written ("Run Q4 2026 - Cloud" → "Run Q1 2027 - Cloud"). When a PO is worth renewing (its
// period ends soon, or it is almost all received), and whether it was renewed already. Pure functions (unit-tested).
import { periodParts, checkPeriod, isoDay } from './pace.js';
import { cloneAsNewDraft } from './model.js';
import { todayIso } from './format.js';
import { orderKey, isPoKey } from './po-key.js';

// A PO is offered for renewal from this many days before its period ends, until this many days after.
export const RENEW_BEFORE_DAYS = 45;
export const RENEW_AFTER_DAYS = 62;
// ... or once this share of it is received.
export const RENEW_USED = 0.9;

const pad = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ymd = (iso) => iso.split('-').map(Number);
const dayNumber = (iso) => {
  const [y, m, d] = ymd(iso);
  return Date.UTC(y, m - 1, d) / 86400000;
};
const fromDayNumber = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
export const daysFromTo = (a, b) => dayNumber(b) - dayNumber(a);

// Whole months: from a month's 1st to a month's last day.
export function wholeMonths(p) {
  const [y, m, d] = ymd(p.end);
  return ymd(p.start)[2] === 1 && d === daysIn(y, m);
}

// How a period moves to the one after it: { months } for whole months (a quarter moves by 3), else { days }.
export function periodShift(p) {
  if (wholeMonths(p)) {
    const [y1, m1] = ymd(p.start);
    const [y2, m2] = ymd(p.end);
    return { months: (y2 - y1) * 12 + (m2 - m1) + 1 };
  }
  return { days: daysFromTo(p.start, p.end) + 1 };
}

// A day moved by `shift`. By months, a month's last day stays its last day (30 June → 30 September → 31 December).
export function shiftDay(iso, shift) {
  if (shift.days) return fromDayNumber(dayNumber(iso) + shift.days);
  const [y, m, d] = ymd(iso);
  const k = y * 12 + (m - 1) + shift.months;
  const [ny, nm] = [Math.floor(k / 12), (k % 12) + 1];
  return isoOf(ny, nm, d === daysIn(y, m) ? daysIn(ny, nm) : Math.min(d, daysIn(ny, nm)));
}

// The period after `p`, as long: { start, end, shift }.
export function nextPeriod(p) {
  const shift = periodShift(p);
  return { start: shiftDay(p.start, shift), end: shiftDay(p.end, shift), shift };
}

// ---------------------------------------------------------------- the new period, written as the old one was

const NAMES = Object.freeze({
  en: {
    long: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  },
  fr: {
    long: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
    short: ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'],
  },
});
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// The languages and forms a month's name is written in ("oct": both languages, short). A name with an accent in French
// written without it is English ("Dec").
function formsOf(word) {
  const w = fold(word);
  const accented = w !== String(word).toLowerCase();
  const out = [];
  for (const [lang, forms] of Object.entries(NAMES)) {
    for (const [form, names] of Object.entries(forms)) {
      const name = names.find((n) => fold(n) === w);
      if (name && !(lang === 'fr' && !accented && fold(name) !== name.toLowerCase())) out.push({ lang, form });
    }
  }
  // "Sept" is English too, though English months are written "Sep".
  if (w === 'sept') out.push({ lang: 'en', form: 'short' });
  return out;
}
const langOf = (word) => {
  const langs = [...new Set(formsOf(word).map((f) => f.lang))];
  return langs.length === 1 ? langs[0] : null;
};

// A month's name as `written` was: in `lang`, long or short, same case.
function monthName(month, written, lang) {
  const form = formsOf(written).find((f) => f.lang === lang)?.form || (fold(written).length <= 4 ? 'short' : 'long');
  let name = NAMES[lang][form][month - 1];
  if (written === written.toUpperCase() && /[A-Z]/.test(written)) return plain(name).toUpperCase();
  if (/^[A-Z]/.test(written)) name = name[0].toUpperCase() + name.slice(1);
  return name;
}

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// Each group of a period named in a text, written for its new days `next` ([first, last]). `padded`: days and months
// written on two digits; `lang`: the language of months' names.
function rewrite(text, g, next, padded, lang) {
  const written = text.slice(g.at, g.end);
  const [y, m, d] = ymd(next[Number(g.role[1])]);
  const edits = [];
  switch (g.role[0]) {
    case 'y': edits.push(written.length === 2 ? pad(y % 100) : String(y)); break;
    case 'm': edits.push(padded ? pad(m) : String(m)); break;
    case 'q': edits.push(String(Math.floor((m - 1) / 3) + 1)); break;
    case 'h': edits.push(String(m <= 6 ? 1 : 2)); break;
    case 'M': edits.push(monthName(m, written, lang)); break;
    case 'd': edits.push(padded ? pad(d) : String(d)); break;
    default: return null;
  }
  const out = [{ at: g.at, end: g.end, text: edits[0] }];
  // "1er", "31st", "4e trimestre": the ordinal after a number follows it.
  if ('dqh'.includes(g.role[0])) {
    const suffix = /^(eme|ème|er|re|e|st|nd|rd|th)(?![a-z])/i.exec(text.slice(g.end));
    if (suffix) {
      const n = Number(edits[0]);
      const was = suffix[1].toLowerCase();
      const french = !['st', 'nd', 'rd', 'th'].includes(was);
      const want = !french ? ordinal(n) : n === 1 ? (was === 're' ? 're' : 'er') : ['er', 're'].includes(was) ? (g.role[0] === 'd' ? '' : 'e') : suffix[1];
      out.push({ at: g.end, end: g.end + suffix[1].length, text: suffix[1] === suffix[1].toUpperCase() && /[A-Z]/.test(suffix[1]) ? want.toUpperCase() : want });
    }
  }
  return out;
}

// `text` with each period it names inside `within` ({ start, end }, or any when null) moved by `shift`, written as
// before. Returns { text, named, changed }: `named` whether it names such a period; `changed` false when it names one
// that cannot be written for the new days (a quarter moved by two months), the text then as it was. `year`: the PO's
// own year (lib/pace.js); `lang`: the language of a month's name written alike in English and French ("oct").
export function renewText(text, shift, { year = new Date().getFullYear(), lang = 'en', within = null } = {}) {
  const source = String(text ?? '');
  const found = periodParts(source, { year });
  const inside = (p) => !within || (p.start >= within.start && p.end <= within.end);
  const parts = found ? found.parts.filter(inside) : [];
  if (!parts.length) return { text: source, named: false, changed: false };
  // Months' names in one language: the one a name says for sure, else `lang`.
  const said = parts.flatMap((p) => p.groups.filter((g) => g.role[0] === 'M').map((g) => langOf(source.slice(g.at, g.end)))).find(Boolean);
  const names = said || (NAMES[lang] ? lang : 'en');
  const edits = [];
  for (const part of parts) {
    const next = [shiftDay(part.start, shift), shiftDay(part.end, shift)];
    const numeric = part.groups.filter((g) => g.role[0] === 'd' || g.role[0] === 'm').map((g) => source.slice(g.at, g.end));
    const padded = numeric.length > 0 && (numeric.some((s) => s.length === 2 && s[0] === '0') || numeric.every((s) => s.length === 2));
    for (const g of part.groups) {
      const out = rewrite(source, g, next, padded, names);
      if (!out) return { text: source, named: true, changed: false };
      edits.push(...out);
    }
  }
  let out = source;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.end);
  // Read back: the new text must name exactly the new periods (and the others as they were).
  const want = found.parts.map((p) => (inside(p) ? [shiftDay(p.start, shift), shiftDay(p.end, shift)] : [p.start, p.end]).join('/')).sort();
  const again = periodParts(out, { year: Number(shiftDay(`${year}-07-01`, shift).slice(0, 4)) });
  const got = again ? again.parts.map((p) => `${p.start}/${p.end}`).sort() : [];
  if (JSON.stringify(got) !== JSON.stringify(want)) return { text: source, named: true, changed: false };
  return { text: out, named: true, changed: out !== source };
}

// ---------------------------------------------------------------- the renewal draft

// A new draft for the period after `period` (the PO's, lib/pace.js poPeriod) from `source` (what was sent, or the PO as
// Talentia gives it): same supplier, department, nature, lines, quantities and prices; its description, header note and
// lines' names saying the new period where they said the old one; budget years and expected delivery date moved alike.
// `order`: the PO renewed (its number, company, date, expected delivery date). Returns { draft, next, text }: `text`
// 'updated' (the description says the new period), 'kept' (it names one PO Boost could not rewrite) or 'none'.
export function renewDraft(source, { order, period, today = todayIso(), lang = 'en', copiedFrom = {} } = {}) {
  const next = nextPeriod(period);
  const year = Number((isoDay(order?.date) || period.start).slice(0, 4));
  const again = (text) => renewText(text, next.shift, { year, lang, within: period });
  const desc = again(source.description || '');
  const text = desc.changed ? 'updated' : desc.named ? 'kept' : 'none';
  const draft = cloneAsNewDraft(source, {
    copiedFrom: {
      ...copiedFrom, kind: 'renewal', label: `PO ${order.number}`, next: { start: next.start, end: next.end }, text,
      // The PO renewed (1.70): the new one is linked to it as its next once sent, unless the user unticks it.
      from: { company: String(order.company || source.company || ''), number: String(order.number) },
    },
  });
  draft.description = desc.text;
  draft.headerNote = again(draft.headerNote).text;
  const years = Number(next.start.slice(0, 4)) - Number(period.start.slice(0, 4));
  const sourceLines = source.lines || [];
  draft.lines = draft.lines.map((l, i) => {
    const ownYear = /^20\d\d$/.test(String(sourceLines[i]?.budgetYear ?? '')) ? String(Math.min(Number(sourceLines[i].budgetYear) + years, 2099)) : l.budgetYear;
    return { ...l, budgetYear: ownYear, description: again(l.description).text, reference: l.reference == null ? null : again(l.reference).text };
  });
  // The expected delivery date moves with the period when it was inside it; else it is the new period's last day.
  const due = isoDay(order?.realizationDate) || isoDay(source.realizationDate);
  const date = due && due >= period.start && due <= period.end ? shiftDay(due, next.shift) : next.end;
  draft.realizationDate = date < today ? today : date;
  return { draft, next, text };
}

// ---------------------------------------------------------------- worth renewing, renewed already

// Whether to offer renewing a PO (approved, with a period its description names or the user set: one guessed from its
// dates says nothing of a purchase that recurs): { reason, next, left, share } or null. `reason`: 'ending' (its period
// ends within RENEW_BEFORE_DAYS), 'ended' (ended within RENEW_AFTER_DAYS), 'used' (RENEW_USED received).
export function renewalOf({ order, period, today = todayIso() }) {
  if (!order || !period || checkPeriod(period) || !['description', 'saved'].includes(period.source)) return null;
  const amount = Number(order.amount) || 0;
  const share = amount > 0 ? (Number(order.received) || 0) / amount : 0;
  const left = daysFromTo(today, period.end);
  const next = nextPeriod(period);
  if (left < -RENEW_AFTER_DAYS) return null;
  if (left <= RENEW_BEFORE_DAYS) return { reason: left < 0 ? 'ended' : 'ending', next, left, share };
  if (share >= RENEW_USED) return { reason: 'used', next, left, share };
  return null;
}

// What is left of a description once the periods it names are taken out: two POs for the same purchase, period after
// period, say much the same ("Run - Cloud licences").
export function purchaseStem(description, { year } = {}) {
  const source = String(description ?? '');
  const found = periodParts(source, { year: year ?? new Date().getFullYear() });
  let out = source;
  for (const [a, b] of (found?.parts || []).map((p) => p.span).sort((x, y) => y[0] - x[0])) out = `${out.slice(0, a)} ${out.slice(b)}`;
  return fold(out).replace(/[^a-z0-9]+/g, ' ').trim();
}

// Whether two stems say the same purchase: most of their words (two characters or more) in common ("Run SOC monitoring"
// and "SOC monitoring" do; "Data Engineer A. MARTIN" and "Data Engineer B. DURAND" do not).
export function samePurchase(a, b) {
  const words = (s) => new Set(String(s).split(' ').filter((w) => w.length >= 2));
  const [x, y] = [words(a), words(b)];
  if (!x.size || !y.size) return a === b;
  const common = [...x].filter((w) => y.has(w)).length;
  return common / (x.size + y.size - common) >= 0.6;
}

// Whether `order` was renewed: a draft or a send made with Renew from it (`drafts`, `history`: PO Boost's), or a PO of the
// same supplier, company and purchase (samePurchase) whose period covers the next one's first day (`others`:
// [{ order, period }], Talentia's lists with their periods). Returns { draft } | { sent } | { order } | null.
export function renewedBy(order, next, { drafts = [], history = [], others = [] } = {}) {
  const label = `PO ${order.number}`;
  const from = (d) => d?.copiedFrom?.kind === 'renewal' && d.copiedFrom.label === label && (d.company || '') === (order.company || '');
  const draft = drafts.find(from);
  if (draft) return { draft };
  const sent = history.find((e) => from(e?.draft));
  if (sent) return { sent };
  const year = Number((isoDay(order.date) || next.start).slice(0, 4));
  const stem = purchaseStem(order.description, { year });
  const same = others.find(({ order: o, period }) => o !== order && o.number !== order.number && (o.company || '') === (order.company || '')
    && o.supplierCode === order.supplierCode && period && period.start <= next.start && period.end >= next.start
    && samePurchase(purchaseStem(o.description, { year: Number((isoDay(o.date) || next.start).slice(0, 4)) }), stem));
  return same ? { order: same.order } : null;
}

// ---------------------------------------------------------------- not suggested now (1.63)

// The user's answers to a suggestion, per PO ("company|PO number" → { end, until, at }): hidden (`until` null) or
// postponed to the day `until` (it shows again that day). Each one is for the period whose last day is `end`: once the
// PO's period changes, it is suggested again. Kept in this browser (store.KEYS.renewHidden).
export const MAX_RENEW_HIDDEN = 2000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
export const renewKey = orderKey;

// What this browser keeps, read strictly: a postponement passed is gone.
export function renewHiddenMapOf(value, today = todayIso()) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [key, e] of Object.entries(value)) {
    if (!isPoKey(key) || !isMap(e) || !ISO.test(String(e.end)) || (e.until != null && !ISO.test(String(e.until)))) continue;
    if (e.until && e.until <= today) continue;
    out[key] = { end: e.end, until: e.until || null, at: Number(e.at) || 0 };
  }
  return out;
}

// How `order`'s suggestion stands for `period`: { hidden: true } or { until } (postponed), or null (suggested).
export function renewHiddenOf(map, order, period, today = todayIso()) {
  const e = isMap(map) ? map[renewKey(order)] : null;
  if (!e || !period || e.end !== period.end) return null;
  if (!e.until) return { hidden: true };
  return e.until > today ? { until: e.until } : null;
}

// The kept answers with `order`'s set (`entry`: { end, until }) or removed (null); the latest MAX_RENEW_HIDDEN kept.
export function withRenewHidden(value, order, entry, now = Date.now(), today = todayIso()) {
  const key = renewKey(order);
  if (!isPoKey(key)) return value;
  const map = renewHiddenMapOf(value, today);
  if (entry) map[key] = { end: entry.end, until: entry.until || null, at: now };
  else delete map[key];
  const keys = Object.keys(map).sort((a, b) => map[b].at - map[a].at);
  for (const k of keys.slice(MAX_RENEW_HIDDEN)) delete map[k];
  return map;
}

// The day a postponement ends: 'tomorrow', 'week' (in 7 days), 'month' (the same day next month, or its last day), or a
// day chosen ('YYYY-MM-DD', after today and within a year). Null when it is not one.
export function remindOn(choice, today = todayIso(), day = '') {
  const [y, m, d] = ymd(today);
  if (choice === 'tomorrow') return fromDayNumber(dayNumber(today) + 1);
  if (choice === 'week') return fromDayNumber(dayNumber(today) + 7);
  if (choice === 'month') {
    const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
    return isoOf(ny, nm, Math.min(d, daysIn(ny, nm)));
  }
  if (choice !== 'date' || !ISO.test(String(day)) || isoDay(day) !== day) return null;
  const n = daysFromTo(today, day);
  return n >= 1 && n <= 366 ? day : null;
}
