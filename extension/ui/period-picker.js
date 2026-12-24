// The period of the Finance pages (1.66): the presets (lib/insights.js PERIODS: this or last fiscal year, the last 12
// months, all) or a month, a fiscal quarter or a range of days (lib/insights.js periodOf values: 'm:2026-11',
// 'q:2026-Q4', 'r:2026-10-01..2026-11-30'), in one select; the month, the quarter or the days chosen beside it.
//   periodPicker({ value, onChange(next), fyStart, today, testId }): the select (`testId`, its value a preset or the kind
//     chosen) and, for a kind, its control: `${testId}-month` (a month field), `${testId}-quarter` (a select of quarters),
//     `${testId}-from` and `${testId}-to` (days). onChange gets a period value, once it is a whole one.
//   periodName(value, …): how a period is said; periodFileName(value, …): in a file's name.
import { h, commitWhenWhole } from './dom.js';
import { toast } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import {
  PERIODS, PERIOD_KINDS, periodOf, isPeriod, periodRange, monthPeriod, quarterPeriod, rangePeriod, fiscalYear, fiscalQuarter,
} from '../lib/insights.js';
import { displayDate, dateFormat, localeOf, todayIso, isValidIso } from '../lib/format.js';

// Quarters the quarter select offers: this fiscal year's and the two before (any other one kept, once chosen).
const QUARTER_YEARS = 3;

const fyLabel = (first, fyStart) => (fyStart === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);
const monthText = (ym, lang) => dateFormat(localeOf(lang), { month: 'long', year: 'numeric' }).format(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1));
const quarterText = (fy, q, fyStart) => t('ana.quarter', { q, year: fyLabel(fy, fyStart) });

export function periodName(value, { fyStart = 1, today = todayIso(), lang = getLanguage() } = {}) {
  const p = periodOf(value) || periodOf('fy');
  if (p.kind === 'month') return monthText(p.ym, lang);
  if (p.kind === 'quarter') return quarterText(p.fy, p.q, fyStart);
  if (p.kind === 'range') return t('pp.range', { from: displayDate(p.from, lang), to: displayDate(p.to, lang) });
  const r = periodRange(p.id, today, fyStart);
  return t(`ov.period.${p.id}`, { name: r.first ? fyLabel(r.first, fyStart) : '' });
}

export function periodFileName(value, { fyStart = 1, today = todayIso(), lang = getLanguage() } = {}) {
  const p = periodOf(value) || periodOf('fy');
  if (p.kind === 'month') return p.ym;
  if (p.kind === 'quarter') return `${fyLabel(p.fy, fyStart)} Q${p.q}`;
  if (p.kind === 'range') return t('pp.rangeFile', { from: p.from, to: p.to });
  const r = periodRange(p.id, today, fyStart);
  return r.first ? fyLabel(r.first, fyStart) : periodName(value, { fyStart, today, lang });
}

// The value a kind starts from: this month; this fiscal quarter; last month's first day to today.
function startOf(kind, today, fyStart) {
  if (kind === 'month') return monthPeriod(today.slice(0, 7));
  if (kind === 'quarter') {
    const [fy, q] = fiscalQuarter(today, fyStart).split('-Q');
    return quarterPeriod(Number(fy), Number(q));
  }
  const d = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1);
  return rangePeriod(todayIso(d), today);
}

export function periodPicker({ value, onChange, fyStart = 1, today = todayIso(), testId = 'period', label = t('ov.period') }) {
  const lang = getLanguage();
  const p = periodOf(value) || periodOf('fy');
  const kind = p.kind === 'preset' ? p.id : p.kind;
  const select = h('select', {
    class: 'input', id: testId, 'data-testid': testId, 'aria-label': label,
    onchange: (e) => onChange(PERIODS.includes(e.target.value) ? e.target.value : startOf(e.target.value, today, fyStart)),
  },
  ...PERIODS.map((id) => h('option', { value: id }, periodName(id, { fyStart, today, lang }))),
  h('optgroup', { label: t('pp.other') }, ...PERIOD_KINDS.map((k) => h('option', { value: k }, t(`pp.kind.${k}`)))));
  select.value = kind;
  const extra = [];
  if (p.kind === 'month') {
    const month = h('input', {
      type: 'month', class: 'input pp-extra', id: `${testId}-month`, 'data-testid': `${testId}-month`, 'aria-label': t('pp.month'), value: p.ym, min: '2000-01', max: '2099-12',
    });
    commitWhenWhole(month, () => {
      if (month.value !== p.ym && isPeriod(monthPeriod(month.value))) onChange(monthPeriod(month.value));
    });
    extra.push(month);
  } else if (p.kind === 'quarter') {
    const current = fiscalYear(today, fyStart).first;
    const quarters = [];
    for (let fy = current; fy > current - QUARTER_YEARS; fy -= 1) for (let q = 4; q >= 1; q -= 1) quarters.push([fy, q]);
    if (!quarters.some(([fy, q]) => fy === p.fy && q === p.q)) quarters.unshift([p.fy, p.q]);
    const quarter = h('select', {
      class: 'input pp-extra', id: `${testId}-quarter`, 'data-testid': `${testId}-quarter`, 'aria-label': t('pp.quarter'),
      onchange: (e) => onChange(e.target.value),
    }, ...quarters.map(([fy, q]) => h('option', { value: quarterPeriod(fy, q) }, quarterText(fy, q, fyStart))));
    quarter.value = quarterPeriod(p.fy, p.q);
    extra.push(quarter);
  } else if (p.kind === 'range') {
    let from = null;
    let to = null;
    const apply = () => {
      const ordered = isValidIso(from.value) && isValidIso(to.value) && from.value <= to.value;
      const ok = ordered && isPeriod(rangePeriod(from.value, to.value));
      const why = ok ? '' : t(ordered ? 'pp.limits' : 'pp.order');
      for (const el of [from, to]) el.setAttribute('aria-invalid', String(!ok));
      to.title = why;
      if (from.value === p.from && to.value === p.to) return;
      if (ok) onChange(rangePeriod(from.value, to.value));
      else if (ordered) toast(why, 'warn', 6000);
    };
    from = h('input', { type: 'date', class: 'input pp-extra', id: `${testId}-from`, 'data-testid': `${testId}-from`, 'aria-label': t('pp.from'), value: p.from });
    to = h('input', { type: 'date', class: 'input pp-extra', id: `${testId}-to`, 'data-testid': `${testId}-to`, 'aria-label': t('pp.to'), value: p.to });
    for (const el of [from, to]) commitWhenWhole(el, apply, () => [from, to]);
    extra.push(from, h('span', { class: 'pp-dash', 'aria-hidden': 'true' }, '–'), to);
  }
  return h('span', { class: 'pp', 'data-testid': `${testId}-picker`, 'data-kind': kind }, select, ...extra);
}
