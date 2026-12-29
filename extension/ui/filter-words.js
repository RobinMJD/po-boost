// The advanced filters of the purchase orders (lib/po-filters.js), said and read (ui/advanced-filters.js, ui/po-export.js):
// what a row says of a field, who and when they are read for (`filterEnv`), and each filter as a sentence.
import { t, tn, getLanguage } from '../lib/i18n.js';
import { displayDate, displayNumber, todayIso } from '../lib/format.js';
import { fieldKind, isYesNo, choiceOf, isRelative, isPattern, periodOn, problemOf, FIELD_KINDS, INVOICE_KINDS, ME, PATTERN_LIMITS } from '../lib/po-filters.js';
import { ownerOf, ownersOf, sameUser } from '../lib/owner.js';
import { samePerson } from '../lib/vdoc/service.js';
import { financeOf } from '../lib/insights.js';
import { manualReceiptOf } from '../lib/auto-receipt.js';
import { attributeOfColumn } from '../lib/stages.js';
import { personIn, periodLine } from '../lib/attribute-defs.js';
import { budgetIdsOf, budgetNameOf } from './budgets-state.js';
import { COLUMNS, columnLabel } from './po-columns.js';
import { attributeRead, attributeText, attributeDef } from './attributes-state.js';
import { companyText } from './companies.js';
import { nameOfLogin } from './people.js';

const INVOICE_LABELS = Object.freeze({
  'inv:supplier': 'f.supplier', 'inv:po': 'pay.col.po', 'inv:number': 'pay.col.invoice', 'inv:currency': 'inv.f.currency', 'inv:entity': 'inv.f.entity',
  'inv:amount': 'pay.col.amount', 'inv:due': 'inv.f.due', 'inv:paid': 'inv.f.paid',
});
// A field this version does not know keeps the name it came with.
export const fieldLabel = (id) => (Object.hasOwn(INVOICE_KINDS, id) ? t(INVOICE_LABELS[id])
  : Object.hasOwn(FIELD_KINDS, id) || attributeOfColumn(id) ? columnLabel(id) : String(id));

// ---------------------------------------------------------------- what a row says

// Where a PO stands, as a code that does not change with the language, the month or the days left ("month.due",
// "phase.approval"), from its words' key (lib/lifecycle.js, lib/stages.js closedLife).
const STATE_AS = Object.freeze({
  'phase.approvalOf': 'phase.approval', 'phase.approvalLevel': 'phase.approval', 'phase.emailYou': 'phase.email',
  'month.dueSoon': 'month.due', 'month.dueSoonHours': 'month.due', 'month.dueSoonMinutes': 'month.due', 'month.missingLate': 'month.missing',
  'closed.finalNone': 'closed.final',
});
export function stateCode(life) {
  const key = String(life?.title?.key || '').replace(/^lc\./, '');
  if (key === 'phase.other') return `other.${String(life.title.params?.label || '').trim()}`;
  return STATE_AS[key] || key;
}
const STATE_OWN = new Set(['month.due', 'month.overdue', 'month.missing', 'month.received', 'month.notRequired', 'month.notStarted', 'closed.marked', 'closed.final']);
const stateText = (code) => (code.startsWith('other.') ? code.slice(6) || '—' : t(STATE_OWN.has(code) ? `af.st.${code}` : `lc.${code}`));

// `read` for lib/po-filters.js: the value the list's column has (ui/po-columns.js), with its name when it has one (a list
// of names for a list of values).
export function fieldReader(ctx) {
  const owners = ownersOf(ctx);
  return (field, r) => {
    // An invoice row of VDoc's list.
    if (Object.hasOwn(INVOICE_KINDS, field)) return { v: r[field.slice(4)] ?? '' };
    const attribute = attributeOfColumn(field);
    if (attribute) return attributeRead(r.o, attribute);
    const kind = fieldKind(field);
    if (kind === 'state') return { v: stateCode(r.life) };
    if (field === 'owner') {
      const p = ownerOf(r.o, owners);
      return { v: p?.login || p?.name || '', words: p?.name || (p?.login ? nameOfLogin(p.login) : '') };
    }
    if (field === 'approver') return { v: r.life.who || [], words: (r.life.who || []).map((x) => nameOfLogin(x)) };
    if (field === 'manualReceipt') {
      const m = manualReceiptOf(r.o);
      return { v: m == null ? '' : m ? 'yes' : 'no' };
    }
    if (field === 'budgetLine') {
      const ids = budgetIdsOf(r.o);
      return { v: ids, words: ids.map((id) => budgetNameOf(id)) };
    }
    const v = COLUMNS[field].export.value(r);
    if (kind === 'person') return { v: v || '', words: v ? nameOfLogin(v) : '' };
    if (field === 'supplierCode') return { v: v || '', words: r.o.supplierName || '' };
    if (field === 'company') return { v: v || '', words: v ? companyText(ctx, v) : '' };
    return { v };
  };
}

// Whom and when the filters are read for: the day, the fiscal year's first month, and whether a person's value (a login, a
// name, "Name (login)") is the user.
export function filterEnv(ctx) {
  const login = String(ctx.service?.state?.requester || '').trim();
  const name = String(ctx.service?.state?.requesterLabel || '').trim();
  const seen = new Map();
  const isMe = (value) => {
    const p = personIn(value);
    const said = p.name || String(value);
    return (!!login && sameUser(p.login || said, login)) || (!p.login && ((!!name && samePerson(said, name)) || !!ctx.vdoc?.isMe?.(said)));
  };
  return {
    today: todayIso(), fyStart: financeOf(ctx.settings).fyStart, knowsMe: !!(login || name),
    isMe: (value) => {
      if (!seen.has(value)) seen.set(value, isMe(value));
      return seen.get(value);
    },
  };
}

// ---------------------------------------------------------------- in words

const RELATIVE_NAMES = new Set(['year', 'year+1', 'quarter', 'quarter+1', 'fy', 'fy+1']);
// A filter's period: "2026 Q4", or "this quarter (2026 Q4)" for a relative one.
export function filterPeriodText(value, env) {
  const lang = getLanguage();
  if (!isRelative(value)) return periodLine(value, lang);
  const name = value.slice(1);
  return t(`af.rel.${RELATIVE_NAMES.has(name) ? name : 'other'}`, { period: periodLine(periodOn(value, env), lang) });
}

// A value in words, wherever it comes from (a filter kept whose value no PO has now: from the value alone).
export function valueText(ctx, field, value, attributeKind = null) {
  if (value === ME && fieldKind(field, attributeKind) === 'person') return t('af.meIn');
  const attribute = attributeOfColumn(field);
  if (attribute) {
    if (isYesNo(field, attributeKind)) return t(value === 'yes' ? 'rp.yes' : 'rp.no');
    return attributeDef(attribute) ? attributeText(attribute, value) : attributeKind === 'person' ? personIn(value).name : value;
  }
  const kind = fieldKind(field);
  if (kind === 'state') return stateText(value);
  if (kind === 'person') return nameOfLogin(value) || value;
  if (field === 'manualReceipt') return t(value === 'yes' ? 'rp.yes' : 'rp.no');
  if (field === 'company') return companyText(ctx, value) || value;
  if (field === 'budgetLine') return budgetNameOf(value) ? t('bb.idName', { id: value, name: budgetNameOf(value) }) : value;
  return value;
}

// "A, B or C"; past `max` names, "A, B, C or 2 more".
function listed(names, max, join) {
  const left = names.length - max;
  if (left > 0) return tn(join === 'and' ? 'af.d.moreAll' : 'af.d.more', left, { list: names.slice(0, max).join(', ') });
  return names.length < 2 ? names[0] || '' : t(`af.${join}`, { list: names.slice(0, -1).join(', '), last: names.at(-1) });
}

const AS_PERIOD = { starts: 'startsIn', in: 'exactly' };
// A choice's name in the dialog, for its field.
export function choiceLabel(field, kind, id) {
  const as = fieldKind(field, kind);
  if (id === 'empty') return t(`af.op.${isYesNo(field, kind) ? 'notSet' : attributeOfColumn(field) ? 'none' : 'empty'}`);
  return t(`af.op.${(as === 'period' && AS_PERIOD[id]) || id}`);
}

// A filter as a sentence: "Department is IT-01 or IT-02", "Amount is at least 1,000", "Period includes this quarter
// (2026 Q4)". `label`: its field's name.
export function filterSentence(ctx, f, { max = 3, label = fieldLabel(f.field), env = filterEnv(ctx) } = {}) {
  const say = (key, params) => t(`af.s.${key}`, { field: label, ...params });
  if (problemOf(f) === 'unknown') return say('unknown');
  const lang = getLanguage();
  const kind = fieldKind(f.field, f.kind);
  const choice = choiceOf(f);
  if (choice === 'empty') return say(isYesNo(f.field, f.kind) ? 'notSet' : attributeOfColumn(f.field) ? 'none' : 'empty');
  if (['notEmpty', 'unread', 'unverified', 'yes', 'no'].includes(choice)) return say(choice);
  if (isPattern(f)) return say(`${f.op}${f.matchCase ? 'Case' : ''}`, { text: f.text });
  if (f.op === 'rel') {
    if (f.when === 'last' || f.when === 'next') return tn(`af.s.${f.when}`, f.days, { field: label });
    return `${label} ${choiceLabel(f.field, f.kind, choice)}`;
  }
  if (kind === 'period') {
    if (!f.values) return `${label} ${choiceLabel(f.field, f.kind, choice)}`;
    return say(AS_PERIOD[f.op] || f.op, { list: listed(f.values.map((v) => filterPeriodText(v, env)), max, f.op === 'notTouch' ? 'nor' : 'or') });
  }
  if (f.values) return say(f.op, { list: listed(f.values.map((v) => valueText(ctx, f.field, v, f.kind)), max, { notIn: 'nor', all: 'and' }[f.op] || 'or') });
  if (typeof f.text === 'string') return say(f.op, { text: f.text });
  const number = kind === 'number';
  const shown = (v) => (v == null ? '' : number ? displayNumber(v, lang, Number.isInteger(v) ? 0 : 2) : displayDate(v, lang));
  const [from, to] = f.op === 'ne' ? [f.value] : number ? [f.min, f.max] : [f.from, f.to];
  return say(choice === 'between' ? (number ? 'numbers' : 'days') : choice, { from: shown(from), to: shown(to) });
}
// The same for a row that already names its field: "IT-01 or IT-02", "is at least 1,000".
export function filterText(ctx, f, { max = 3, env = filterEnv(ctx) } = {}) {
  if (f.op === 'in' && f.values && !problemOf(f) && fieldKind(f.field, f.kind) !== 'period') return listed(f.values.map((v) => valueText(ctx, f.field, v, f.kind)), max, 'or');
  return filterSentence(ctx, f, { max, env, label: '' }).replace(/^[\s\u00a0:]+/, '');
}

// Why a filter kept is not applied, in words; '' when it is.
export function problemText(f) {
  const why = problemOf(f);
  return why ? t(`af.why.${why}`, { max: PATTERN_LIMITS.source }) : '';
}
