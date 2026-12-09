// Budgets (an optional feature, 1.22): the user's budget lines against the POs Talentia listed (lib/budgets.js, over the
// ledger), and the budgets VDoc showed on POs' pages, as last seen. Lines are kept in this browser and in backups;
// VDoc's figures are VDoc's: never in backups. Nothing here writes to Talentia or VDoc. Update from VDoc (1.44) connects
// to VDoc when needed (lib/vdoc/connect.js) and reads the PO pages that show every budget (VdocService.readBudgets).
// 1.66: each line's year-end forecast at the current pace (lib/budgets.js budgetForecast), at risk from the alert level;
// what a line counts (committed, awaiting approval) opens its POs (ui/po-drill.js).
import { h, icon, keepFocus } from '../ui/dom.js';
import { openModal, confirmDialog, toast } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import * as store from '../lib/store.js';
import { insights, groupBy, financeOf, fiscalYear } from '../lib/insights.js';
import {
  budgetLinesOf, budgetForecast, vdocBudgetsOf, withBudgetLine, BUDGET_DIMS, BUDGET_LIMITS,
} from '../lib/budgets.js';
import { openPoDrill } from '../ui/po-drill.js';
import { displayMoney, displayDate, parseUserNumber, todayIso, numberFormat, localeOf } from '../lib/format.js';
import { isOn } from '../lib/features.js';
import { exportButton } from '../ui/exports.js';
import { reportTable } from '../lib/reports.js';
import { ledgerOf } from '../lib/ledger.js';
import { readFullList } from '../ui/full-list.js';

export function renderBudgets(ctx, root) {
  const lang = getLanguage();
  const locale = localeOf(lang);
  const compact = numberFormat(locale, { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 1 });
  const whole = numberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const big = (n) => (financeOf(ctx.settings).thousands ? compact.format(n) : whole.format(n));
  const pct = (share) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);
  let ledger = null;
  let stored = null;
  let vdoc = null;
  let loaded = false;
  // Update from VDoc under way: { step: 'connecting' } then { step: 'reading', done, total }.
  let vdocRun = null;
  let seq = 0;
  let destroyed = false;
  const page = h('div', { class: 'budgets', 'data-testid': 'budgets' });
  root.append(page);

  const prefs = () => financeOf(ctx.settings);
  const fyName = (first) => (prefs().fyStart === 1 ? String(first) : `${first}/${String(first + 1).slice(2)}`);
  // Everyone's POs PO Boost saw, whatever their date: each line keeps to its own fiscal year.
  const facts = () => insights(ledger, { today: todayIso(), scope: 'all', period: 'all', fyStart: prefs().fyStart, company: ctx.service.company || ctx.settings.company || '' }).facts;

  function render() {
    keepFocus(page, draw);
  }

  // A used bar: green, orange from the alert level, red past 100 %.
  const usedBar = (share, level, testId) => {
    const fill = h('span', { class: 'bd-fill' });
    fill.style.width = `${Math.min(100, Math.max(0, share * 100))}%`;
    return h('div', { class: `bd-used ${level}`, 'data-testid': testId }, h('span', { class: 'bd-pct' }, pct(share)), h('span', { class: 'bd-track', 'aria-hidden': 'true' }, fill));
  };

  function draw() {
    if (destroyed) return;
    // Talentia's full list read when it is old (1.65): POs received in full or closed count against the lines once the
    // ledger keeps them (drawn again then).
    readFullList(ctx);
    const lines = budgetLinesOf(stored);
    page.replaceChildren(
      h('div', { class: 'page-head' }, h('div', null, h('h1', null, t('bd.title')), h('p', null, t('bd.subtitle'))),
        h('div', { class: 'head-actions no-print' },
          isOn(ctx.settings, 'reports') && lines.length ? exportButton(ctx, {
            testId: 'bd-export',
            build: () => ({
              name: t('rp.budgets.file'),
              tables: [reportTable('budgets', { budgetFacts: facts(), lines, fyStart: prefs().fyStart, alertPct: prefs().alertPct, today: todayIso() })],
            }),
          }) : null,
          h('button', { type: 'button', class: 'btn primary', 'data-testid': 'bd-new', disabled: lines.length >= BUDGET_LIMITS.lines, onclick: () => editLine(null) },
            icon('plus', { size: 16 }), t('bd.new')))),
      ...(loaded ? [linesCard(lines), vdocCard()] : [h('div', { class: 'card empty' }, h('span', { class: 'spinner' }))]));
  }

  function scopeText(line) {
    if (line.dim === 'all') return t('bd.scope.all');
    const names = line.values.map((v) => (line.dim === 'supplier' ? supplierName(v) : v));
    return t('bd.scopeOf', { dim: t(`ana.g.${line.dim}`), list: `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` +${names.length - 3}` : ''}` });
  }
  const supplierName = (code) => {
    const f = facts().find((x) => x.supplierCode === code);
    return f?.supplier || code;
  };

  function linesCard(lines) {
    const options = { fyStart: prefs().fyStart, today: todayIso(), alertPct: prefs().alertPct };
    const all = facts();
    const uses = lines.map((l) => budgetForecast(l, all, options)).sort((a, b) => b.line.fy - a.line.fy || b.share - a.share);
    const drill = (u, what, facts, measure) => openPoDrill(ctx, {
      title: `${u.line.name} · ${what}`, facts, measure, ledger, note: `${scopeText(u.line)} · ${fyName(u.line.fy)}`, exportName: `${t('bd.title')} - ${u.line.name}`,
    });
    const figure = (u, testId, what, facts, measure, value) => h('button', {
      type: 'button', class: 'cell-link', 'data-testid': testId, 'aria-label': t('drill.open', { what: `${u.line.name}, ${what}` }), onclick: () => drill(u, what, facts, measure),
    }, value);
    const method = (u) => t('bd.fc.method', {
      received: displayMoney(u.received, lang), gone: pct(u.year.timeShare), share: pct(u.paceShare), pace: displayMoney(u.pace, lang), beyond: displayMoney(u.beyond, lang),
      projection: displayMoney(u.projection, lang), budget: displayMoney(u.line.amount, lang),
    });
    const body = uses.length
      ? h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bd-table', 'data-testid': 'bd-lines-table' },
        h('thead', null, h('tr', null, h('th', null, t('bd.col.line')), h('th', null, t('bd.col.fy')), h('th', { class: 'num' }, t('bd.col.budget')),
          h('th', { class: 'num' }, t('bd.col.committed')), h('th', { class: 'num' }, t('bd.col.pending')), h('th', { class: 'num' }, t('bd.col.remaining')),
          h('th', null, t('bd.col.used')), h('th', { class: 'num', title: t('bd.fc.how') }, t('bd.col.forecast')),
          h('th', { class: 'actions' }, h('span', { class: 'sr-only' }, t('or.col.actions'))))),
        h('tbody', null, ...uses.map((u) => h('tr', { 'data-testid': 'bd-line', 'data-id': u.line.id, 'data-level': u.level },
          h('td', null, h('b', null, u.line.name), h('span', { class: 'sub' }, scopeText(u.line)),
            h('span', { class: 'sub' }, u.line.pending ? t('bd.withPending') : t('bd.approvedOnly'))),
          h('td', null, fyName(u.line.fy), h('span', { class: 'sub' }, t('bd.timeGone', { pct: pct(u.year.timeShare) }))),
          h('td', { class: 'num' }, big(u.line.amount)),
          h('td', { class: 'num', 'data-testid': 'bd-committed', title: tn('ov.k.pos', u.count) },
            u.approved.length ? figure(u, 'bd-committed-open', t('bd.col.committed'), u.approved, 'ordered', big(u.ordered)) : big(u.ordered)),
          h('td', { class: 'num' }, u.pending ? figure(u, 'bd-pending-open', t('bd.col.pending'), u.awaiting, 'approval', big(u.pending)) : h('span', { class: 'muted' }, '—')),
          h('td', { class: `num ${u.remaining < 0 ? 'bad' : ''}` }, big(u.remaining)),
          h('td', null, usedBar(u.share, u.level, 'bd-used')),
          h('td', { class: 'num bd-forecast', 'data-testid': 'bd-forecast', 'data-risk': u.risk, 'data-projection': String(u.projection), 'data-tip': method(u) },
            big(u.projection), h('span', { class: 'sub' }, pct(u.projectedShare)), h('span', { class: 'sr-only' }, ` (${method(u)})`),
            u.risk !== 'ok' ? h('span', { class: `ov-fc-risk ${u.risk}`, 'data-testid': 'bd-forecast-risk' }, t(`ov.fc.risk.${u.risk}`)) : null),
          h('td', { class: 'actions' },
            h('button', { type: 'button', class: 'btn ghost sm icon-only', title: t('bd.edit'), 'aria-label': t('bd.editLine', { name: u.line.name }), 'data-testid': 'bd-edit', onclick: () => editLine(u.line) }, icon('edit', { size: 15 })),
            h('button', {
              type: 'button', class: 'btn ghost sm icon-only', title: t('bd.delete'), 'aria-label': t('bd.deleteLine', { name: u.line.name }), 'data-testid': 'bd-delete',
              onclick: async () => {
                if (!(await confirmDialog({ title: t('bd.deleteTitle'), text: t('bd.deleteText', { name: u.line.name }), confirmLabel: t('bd.delete'), danger: true }))) return;
                await store.update(store.KEYS.budgets, (v) => withBudgetLine(v, null, { id: u.line.id }), null);
                toast(t('bd.deleted', { name: u.line.name }));
              },
            }, icon('trash', { size: 15 }))))))))
      : h('div', { class: 'empty', 'data-testid': 'bd-none' }, icon('target', { size: 32 }), h('div', null, t('bd.none')));
    return h('section', { class: 'card ov-card', 'data-testid': 'bd-lines' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('target'), t('bd.linesTitle'))),
      h('p', { class: 'help' }, t('bd.linesHelp', { pct: pct(prefs().alertPct / 100) })), body);
  }

  // Reads one PO page per company, year, cost centre, project and nature, as Talentia's lists gave them (a PO they never
  // showed: its own page), a PO's page showing the budgets of its company and year; VDoc signed out, connects first (in
  // the background, the user asked only when needed), then reads.
  async function updateFromVdoc() {
    if (vdocRun || !ctx.vdoc?.enabled) return;
    vdocRun = { step: 'reading', done: 0, total: null };
    render();
    try {
      const byNumber = new Map(Object.values(ledgerOf(ledger)).map((e) => [String(e.number), e]));
      const read = () => ctx.vdoc.readBudgets({
        groupOf: (po) => {
          const e = byNumber.get(po);
          return e ? [e.company, String(e.date || '').slice(0, 4), e.costCenter, e.project, e.nature].join('|') : null;
        },
        onProgress: (p) => {
          vdocRun = { step: 'reading', ...p };
          if (!destroyed) render();
        },
      });
      let res = await read();
      if (res.status === 'signed_out' && ctx.connectVdoc) {
        vdocRun = { step: 'connecting' };
        if (!destroyed) render();
        if (!(await ctx.connectVdoc({ wait: true }))) {
          toast(t('bd.vdocNotConnected'), 'info', 8000);
          return;
        }
        vdocRun = { step: 'reading', done: 0, total: null };
        if (!destroyed) render();
        res = await read();
      }
      await load();
      if (res.status === 'ok') {
        const text = res.read ? tn('bd.vdocRead', res.read, { rows: vdocBudgetsOf(vdoc).length }) : t('bd.vdocReadNone');
        toast(res.failed ? `${text} ${tn('bd.vdocFailed', res.failed)}` : text, res.read ? 'ok' : 'info', 8000);
      } else toast(errorText(ctx.vdoc.state), 'bad', 8000);
    } finally {
      vdocRun = null;
      if (!destroyed) render();
    }
  }

  function vdocCard() {
    const rows = vdocBudgetsOf(vdoc);
    const companies = new Set(rows.map((r) => r.company)).size > 1;
    const level = (r) => (r.usedPct == null ? 'ok' : r.usedPct > 100 ? 'over' : r.usedPct >= prefs().alertPct ? 'alert' : 'ok');
    const readable = ctx.vdoc?.state.status === 'ok';
    const update = ctx.vdoc?.enabled ? h('button', {
      type: 'button', class: 'btn sm', 'data-testid': 'bd-vdoc-update', disabled: !!vdocRun, 'aria-busy': vdocRun ? 'true' : null,
      title: t('bd.vdocUpdateTip'), onclick: () => updateFromVdoc(),
    }, vdocRun ? h('span', { class: 'spinner' }) : icon(readable ? 'refresh' : 'login', { size: 14 }), t(readable ? 'bd.vdocUpdate' : 'bd.vdocConnectUpdate')) : null;
    const progress = vdocRun ? h('p', { class: 'help bd-vdoc-progress', 'data-testid': 'bd-vdoc-progress', role: 'status' },
      vdocRun.step === 'connecting' ? t('bd.vdocConnecting')
        : vdocRun.total ? t('bd.vdocReading', { done: vdocRun.done, total: vdocRun.total }) : t('bd.vdocStarting')) : null;
    return h('section', { class: 'card ov-card', 'data-testid': 'bd-vdoc' },
      h('div', { class: 'ov-card-head' }, h('h3', null, icon('building'), t('bd.vdocTitle')), update),
      h('p', { class: 'help' }, t('bd.vdocHelp')), progress,
      rows.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table compact bd-table', 'data-testid': 'bd-vdoc-table' },
        h('thead', null, h('tr', null, h('th', null, t('bd.col.vdocName')), h('th', null, t('bd.col.vdocYear')), h('th', { class: 'num' }, t('bd.col.budget')), h('th', { class: 'num' }, t('bd.col.vdocCommitted')),
          h('th', null, t('bd.col.used')), h('th', { class: 'num' }, t('bd.col.available')), h('th', null, t('bd.col.seen')))),
        h('tbody', null, ...rows.map((r) => h('tr', { 'data-testid': 'bd-vdoc-row', 'data-level': level(r), 'data-year': String(r.year) },
          h('td', null, h('b', null, r.name), h('span', { class: 'sub' }, t(`bd.kind.${r.kind}`))),
          h('td', null, String(r.year), companies && r.company ? h('span', { class: 'sub', title: r.companyName || null }, r.company) : null),
          h('td', { class: 'num' }, big(r.budget)), h('td', { class: 'num' }, big(r.committed)),
          h('td', null, r.usedPct == null ? '—' : usedBar(r.usedPct / 100, level(r), 'bd-vdoc-used')),
          h('td', { class: `num ${r.available != null && r.available < 0 ? 'bad' : ''}` }, r.available == null ? '—' : big(r.available)),
          h('td', null, displayDate(todayIso(new Date(r.at)), lang), r.po ? h('span', { class: 'sub' }, t('bd.seenOn', { po: r.po })) : null))))))
        : h('div', { class: 'empty', 'data-testid': 'bd-vdoc-none' }, icon('building', { size: 28 }), h('div', null, t('bd.vdocNone'))));
  }

  // A line, new or changed: its name, fiscal year, amount, the POs it covers (all, or the chosen ones of a kind Talentia's
  // lists showed), and whether POs awaiting approval count.
  function editLine(line) {
    const fy = fiscalYear(todayIso(), prefs().fyStart).first;
    const all = facts();
    let dim = line?.dim || 'all';
    const chosen = new Set(line?.values || []);
    const name = h('input', { class: 'input', id: 'bd-name', 'data-testid': 'bd-name', maxlength: String(BUDGET_LIMITS.name), value: line?.name || '', autofocus: true });
    const year = h('select', { class: 'input', id: 'bd-fy', 'data-testid': 'bd-fy' },
      ...[fy - 1, fy, fy + 1].map((y) => h('option', { value: String(y) }, fyName(y))));
    year.value = String(line?.fy || fy);
    const amount = h('input', { class: 'input money-input', id: 'bd-amount', 'data-testid': 'bd-amount', inputmode: 'decimal', value: line ? String(line.amount) : '' });
    const pending = h('input', { type: 'checkbox', 'data-testid': 'bd-pending', checked: line ? line.pending : true });
    const dimSelect = h('select', { class: 'input', id: 'bd-dim', 'data-testid': 'bd-dim', onchange: (e) => { dim = e.target.value; chosen.clear(); drawValues(); } },
      ...BUDGET_DIMS.map((d) => h('option', { value: d }, d === 'all' ? t('bd.scope.all') : t(`ana.g.${d}`))));
    dimSelect.value = dim;
    const valuesBox = h('div', { class: 'bd-values', 'data-testid': 'bd-values' });
    const problem = h('p', { class: 'field-error', 'data-testid': 'bd-problem', hidden: true });
    function drawValues() {
      if (dim === 'all') return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bd.allHelp')));
      const groups = groupBy(all, dim).filter((g) => g.key).slice(0, BUDGET_LIMITS.values);
      for (const v of chosen) if (!groups.some((g) => g.key === v)) groups.push({ key: v, label: v, total: 0 });
      if (!groups.length) return valuesBox.replaceChildren(h('p', { class: 'help' }, t('bd.noValues')));
      return valuesBox.replaceChildren(...groups.map((g) => h('label', { class: 'bd-value' },
        h('input', { type: 'checkbox', value: g.key, checked: chosen.has(g.key), 'data-testid': 'bd-value', onchange: (e) => (e.target.checked ? chosen.add(g.key) : chosen.delete(g.key)) }),
        h('span', null, dim === 'supplier' ? g.label || g.key : g.key), g.total ? h('span', { class: 'sub' }, big(g.total)) : null)));
    }
    drawValues();
    const save = h('button', {
      type: 'button', class: 'btn primary', 'data-testid': 'bd-save',
      onclick: async () => {
        const value = parseUserNumber(amount.value, lang);
        const why = !name.value.trim() ? 'name' : !(value > 0) ? 'amount' : dim !== 'all' && !chosen.size ? 'values' : null;
        problem.hidden = !why;
        if (why) {
          problem.textContent = t(`bd.problem.${why}`);
          return;
        }
        const next = { ...(line || {}), name: name.value, fy: Number(year.value), amount: value, dim, values: [...chosen], pending: pending.checked };
        await store.update(store.KEYS.budgets, (v) => withBudgetLine(v, next, { id: line?.id }), null);
        m.close();
        toast(t(line ? 'bd.saved' : 'bd.added', { name: name.value.trim() }));
      },
    }, icon('save', { size: 16 }), t('bd.save'));
    const field = (id, label, control, help) => h('div', { class: 'field' }, h('label', { for: id }, label), control, help ? h('div', { class: 'help' }, help) : null);
    const m = openModal({
      title: t(line ? 'bd.editTitle' : 'bd.newTitle'), testId: 'bd-editor',
      content: h('div', { class: 'stack bd-form' },
        field('bd-name', t('bd.name'), name),
        h('div', { class: 'bd-row' }, field('bd-fy', t('bd.fy'), year), field('bd-amount', t('bd.amount'), amount)),
        field('bd-dim', t('bd.dim'), dimSelect), valuesBox,
        h('label', { class: 'pref-check' }, pending, h('span', null, h('b', null, t('bd.pending')), h('span', { class: 'help' }, t('bd.pendingHelp')))),
        problem),
      footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'bd-cancel', onclick: () => m.close() }, t('g.cancel')), save],
    });
  }

  async function load() {
    const my = ++seq;
    const [l, b, v] = await Promise.all([store.get(store.KEYS.ledger, null), store.get(store.KEYS.budgets, null), store.get(store.KEYS.vdocBudgets, null)]);
    if (my !== seq || destroyed) return;
    [ledger, stored, vdoc] = [l, b, v];
    loaded = true;
    render();
  }

  ctx.onLedgerChange = load;
  ctx.onOrdersChange = render;
  ctx.onSessionChange = render;
  // VDoc connected or signed out elsewhere: the button says what it will do.
  let vdocStatus = ctx.vdoc?.state.status;
  const onVdocChange = () => {
    if (ctx.vdoc.state.status === vdocStatus) return;
    vdocStatus = ctx.vdoc.state.status;
    if (!vdocRun) render();
  };
  ctx.vdoc?.addEventListener('change', onVdocChange);
  render();
  load();
  return {
    destroy() {
      destroyed = true;
      ctx.vdoc?.removeEventListener('change', onVdocChange);
      ctx.onLedgerChange = null;
      ctx.onOrdersChange = null;
      ctx.onSessionChange = null;
    },
  };
}
