// The columns the Purchase orders page shows (views/orders.js): what each says of a PO, how it sorts, what an export
// holds of it, and which ones each stage offers (lib/stages.js STAGE_COLUMNS). A row: { key, kind: 'order' | 'ledger' |
// 'record', o (a Talentia list row, or one made from the ledger or from a send record), sent (PO Boost's send record, or
// null), src (what the status cells read), life, stage }.
// `env`: { ctx, lang, on(feature), marks(), periods, stage, open(row, focus), onCheck(row) }.
import { manualReceiptOf } from '../lib/auto-receipt.js';
import { h, icon, keepFocus } from './dom.js';
import { openModal } from './components.js';
import { t, tn } from '../lib/i18n.js';
import { displayMoney, displayDate, displayNumber } from '../lib/format.js';
import { favoriteButton, tagChips, managedChip } from './marks.js';
import { attachmentFlag } from './attachments.js';
import { orderMeter } from './pace.js';
import { wholePct } from '../lib/pace.js';
import { lifecycleCell, approvalCell, monthCell, closedCell, poBoostTag, progressRank, phaseText, whoText } from './lifecycle.js';

import { offeredColumns, FIXED_COLUMNS, columnsOf, withColumns, attributeOfColumn } from '../lib/stages.js';
import { noteFlag } from './po-notes.js';
import { entityLink } from './entity-link.js';
import { ownerCell, otherCreator, creatorOf } from './owner.js';
import { ownerOf, ownersOf, ownerLabel, sameUser } from '../lib/owner.js';
import { personEl, nameOfLogin, knownName, namedOwner } from './people.js';
import { companyText } from './companies.js';
import { budgetIdsOf, budgetNameOf } from './budgets-state.js';
import { attributeOf, attributeDef, attributeLabel, attributeNode, attributeSort, attributeExport, attributeExportType, unknownAttribute, unknownText } from './attributes-state.js';

const day = (v) => String(v || '').slice(0, 10);
// What a PO in another currency amounts to in it (1.71), or null.
const foreignAmount = (r) => (String(r.o?.raw?.fkCodeDevise || '').trim() && r.o.raw.montantHTDevise !== '' && r.o.raw.montantHTDevise != null && Number.isFinite(Number(r.o.raw.montantHTDevise)) ? Number(r.o.raw.montantHTDevise) : null);
const num = (v) => Number(v) || 0;
const share = (o) => (num(o.amount) > 0 ? num(o.received) / num(o.amount) : null);
const approved = (r) => String(r.o.status) === '2';
// What is left to receive of an approved PO.
const remaining = (r) => (approved(r) && r.kind !== 'record' ? Math.max(0, Math.round((num(r.o.amount) - num(r.o.received)) * 100) / 100) : null);
const lastReceipt = (r) => (num(r.o.received) > 0 ? day(r.o.raw?.dateReception) : '');
const lastReceiptBy = (r) => (num(r.o.received) > 0 ? String(r.o.raw?.receptionBy || '') : '');
// Days a PO waits at its stage: at its approval level, or for the supplier e-mail since its approval.
function waitingDays(r) {
  const since = r.life.phase === 'approval' ? r.life.byId?.approval?.since?.ts
    : r.life.phase === 'email' && r.o.raw?.dateValidation ? new Date(`${day(r.o.raw.dateValidation)}T00:00:00`).getTime() : null;
  return since ? Math.max(0, Math.floor((Date.now() - since) / 864e5)) : null;
}
// In approval: the user's turn first, then what needs attention, being entered, in approval, the supplier e-mail.
const APPROVAL_RANKS = Object.freeze({ attention: 1, refused: 1, other: 1, entry: 2, approval: 3, email: 4 });
const approvalRank = (life) => (life.tone === 'you' ? 0 : APPROVAL_RANKS[life.phase] ?? 5);
// This month: what is missing or late first, then what is due (the most urgent first), then the rest.
const MONTH_RANKS = Object.freeze({ missing: 0, blocked: 1, late: 2, due: 3, notRequired: 5, received: 6, notStarted: 7, complete: 8 });
// A receipt still due: the more pressing first (1.57: red, orange, yellow, then green; overdue first of all, 1.58).
const LEVEL_RANKS = Object.freeze({ overdue: 2.4, urgent: 2.5, soon: 2.6, prepare: 2.7 });
const monthRank = (life) => LEVEL_RANKS[life.level] ?? MONTH_RANKS[life.month] ?? 9;

const poLink = (po, open) => h('button', { type: 'button', class: 'po-link', 'aria-label': t('ra.open', { po }), 'data-testid': 'po-open', onclick: () => open() }, po);
const muted = () => h('span', { class: 'muted' }, '—');
// A plain column: its words (or a date, or an amount), "—" when there are none.
const textCell = (value) => (r) => h('td', null, value(r) || muted());
const dateCell = (value) => (r, env) => h('td', { class: 'nowrap' }, value(r) ? displayDate(value(r), env.lang) : muted());
const moneyCell = (value) => (r, env) => h('td', { class: 'num' }, value(r) == null ? muted() : displayMoney(value(r), env.lang));
const text = (value, label) => ({ label, sort: { type: 'text', value }, cell: textCell(value), export: { type: 'text', value } });
const date = (value, label) => ({ label, sort: { type: 'date', value }, cell: dateCell(value), export: { type: 'date', value } });
const money = (value, label) => ({ label, th: 'num', sort: { type: 'number', value }, cell: moneyCell(value), export: { type: 'money', value } });
// A colleague's login (1.66): their name when known, the login on hover; sorted by what shows; exported as the login, a
// column of names beside it (exportTable).
const person = (value, label) => ({
  label, sort: { type: 'text', value: (r) => nameOfLogin(value(r)) }, cell: (r) => h('td', null, value(r) ? personEl(value(r)) : muted()),
  export: { type: 'text', value, person: true },
});
// Where a PO stands, as words (exports).
// Whose a PO is, under its description: for a colleague's, "Managed by me" (1.43) when the user manages it, then "for
// <name>" while covering for its owner, else "by <name>"; with "owner <name>" beside it when another owner than its
// creator is set (1.66, lib/owner.js; 1.67.0: both, the user's own POs too). Null for the user's own PO with no other
// owner.
function whose(o, env) {
  const owner = o.owner?.login ? ownerOf(o, ownersOf(env.ctx)) : null;
  const creator = owner ? otherCreator(o, owner) : null;
  if (o.mine !== false && !creator) return null;
  const covered = env.covered?.(o);
  const managed = env.managed?.(o);
  // Logins as their names when known (1.66, ui/people.js); the user: "(you)".
  const me = String(env.ctx?.service?.state?.requester || '');
  const named = (login, name) => {
    const n = name || nameOfLogin(login);
    return me && sameUser(login, me) ? t('ow.youSuffix', { name: n }) : n;
  };
  const byLogin = creatorOf(o).login;
  const by = [byLogin ? t('or.by', { name: named(byLogin) }) : null,
    creator || (owner && !byLogin) ? t('ow.whose', { name: named(owner.login, o.owner.name) }) : null].filter(Boolean).join(' · ');
  const login = owner?.login || byLogin;
  // Someone else's PO (1.86), neither covered nor managed: said so, plainly, beside whose it is.
  if (!covered && !managed && o.mine === false) {
    return h('div', { class: 'sub whose', title: login || null, 'data-login': login || null, 'data-testid': 'po-whose' },
      h('span', { class: 'whose-tag other', 'data-testid': 'not-mine-tag', title: t('or.notMineTip') }, icon('user', { size: 12 }), h('span', { class: 'nm' }, t('or.notMine'))),
      h('span', { class: 'owner' }, by));
  }
  if (!covered && !managed) return h('div', { class: 'sub', title: login || null, 'data-login': login || null, 'data-testid': 'po-whose' }, by);
  return h('div', { class: 'sub whose' }, managed ? managedChip() : null,
    covered ? h('span', { class: 'cover-tag', 'data-testid': 'cover-tag', title: t('cv.tagTip', { name: nameOfLogin(covered) }) }, icon('users', { size: 12 }), h('span', { class: 'nm' }, t('cv.tag', { name: nameOfLogin(covered) })))
      : h('span', { class: 'owner', title: by }, by));
}

// A PO's supplier, opening its page (1.66, ui/entity-link.js).
const supplierLink = (r, env) => (r.o.supplierName || r.o.supplierCode
  ? entityLink(env.ctx, { kind: 'supplier', code: r.o.supplierCode || r.o.supplierName, label: r.o.supplierName || r.o.supplierCode, company: r.o.company }) : '—');

const stateText = (r, env) => [phaseText(r.life), r.life.who?.length ? whoText(env.ctx, r.life.who) : ''].filter(Boolean).join(' · ');

export const COLUMNS = Object.freeze({
  number: {
    label: 'or.col.number', sort: { type: 'number', value: (r) => Number(r.o.number) || null }, export: { type: 'text', value: (r) => r.o.number },
    cell: (r, env) => h('td', null, h('div', { class: 'po-cell' },
      h('div', { class: 'po-num' }, env.on('marks') && r.o.number ? favoriteButton(r.o, env.marks()) : null,
        r.o.number ? poLink(r.o.number, () => env.open(r)) : muted(), r.kind === 'order' ? attachmentFlag(r.o) : null, r.o.number ? noteFlag(env.ctx, r.o) : null),
      h('span', { class: 'sub alt-date' }, displayDate(day(r.o.date), env.lang)), r.sent ? poBoostTag(r.sent) : null)),
  },
  description: {
    label: 'or.col.description', sort: { type: 'text', value: (r) => r.o.description }, export: { type: 'text', value: (r) => r.o.description },
    cell: (r, env) => h('td', { class: 'desc-cell' },
      h('div', null, r.o.description || h('span', { class: 'muted' }, t('or.untitled'))),
      whose(r.o, env),
      h('div', { class: 'sub alt-supplier' }, supplierLink(r, env)), env.on('marks') && r.o.number ? tagChips(env.marks(), r.o) : null,
      r.kind === 'order' ? env.plan?.(r.o) || null : null,
      r.o?.number ? env.linked?.(r.o) || null : null),
  },
  supplier: {
    label: 'or.col.supplier', th: 'col-supplier', sort: { type: 'text', value: (r) => r.o.supplierName || r.o.supplierCode },
    export: { type: 'text', value: (r) => r.o.supplierName || r.o.supplierCode },
    cell: (r, env) => h('td', { class: 'col-supplier' }, supplierLink(r, env)),
  },
  // In All, where no column says what is received unless chosen: also what is received, with its bar.
  amount: {
    label: 'or.col.amount', th: 'num col-amount', sort: { type: 'number', value: (r) => r.o.amount }, export: { type: 'money', value: (r) => num(r.o.amount) },
    cell: (r, env) => h('td', { class: 'num col-amount' }, displayMoney(r.o.amount, env.lang),
      ...(env.stage === 'all' && !env.shows('received') && r.kind === 'order' && (approved(r) || r.o.received > 0)
        ? [r.o.received > 0 ? h('div', { class: 'sub' }, t('or.receivedAmount', { amount: displayMoney(r.o.received, env.lang) })) : null,
          env.periods ? orderMeter(r.o, env.periods, { timed: env.on('pace') }) : null]
        : [])),
  },
  date: {
    label: 'or.col.date', th: 'col-date', sort: { type: 'date', value: (r) => day(r.o.date) }, export: { type: 'date', value: (r) => day(r.o.date) },
    cell: (r, env) => h('td', { class: 'nowrap col-date' }, displayDate(day(r.o.date), env.lang)),
  },
  // What is received, with its share (against the PO's period, with the pace against time). In a narrow list, the amount
  // column gives way: the PO's amount shows here.
  received: {
    label: 'or.col.received', th: 'num', sort: { type: 'number', value: (r) => share(r.o) }, export: { type: 'money', value: (r) => num(r.o.received) },
    cell: (r, env) => {
      const pct = share(r.o);
      return h('td', { class: 'num' }, displayMoney(r.o.received, env.lang), h('div', { class: 'sub alt-amount' }, t('or.ofAmount', { amount: displayMoney(r.o.amount, env.lang) })),
        r.kind === 'order' && env.periods ? orderMeter(r.o, env.periods, { timed: env.on('pace') })
          : pct != null ? h('div', { class: 'sub' }, t('or.receivedPct', { pct: wholePct(pct) })) : null);
    },
  },
  approval: {
    label: 'or.col.approval', sort: { type: 'number', first: 'asc', value: (r) => approvalRank(r.life) }, export: { type: 'text', value: stateText },
    cell: (r, env) => h('td', null, approvalCell(env.ctx, r.src, { onCheck: env.onCheck(r) })),
  },
  month: {
    label: 'or.col.month', sort: { type: 'number', first: 'asc', value: (r) => monthRank(r.life) }, export: { type: 'text', value: (r) => phaseText(r.life) },
    cell: (r, env) => h('td', null, r.kind === 'order' ? monthCell(env.ctx, r.src) : lifecycleCell(env.ctx, r.src, { onCheck: env.onCheck(r) })),
  },
  closed: {
    label: 'or.col.closed', sort: { type: 'number', value: (r) => r.o.goneAt || r.sent?.lastSeen?.at || r.sent?.sentAt || null },
    export: { type: 'text', value: (r) => phaseText(r.life) },
    cell: (r, env) => h('td', null, closedCell(env.ctx, r.kind === 'ledger' ? { ledger: r.o.ledger } : r.src, { onCheck: env.onCheck(r) })),
  },
  status: {
    label: 'or.col.status', sort: { type: 'number', first: 'asc', value: (r) => (r.stage === 'closed' ? 10 : progressRank(r.life)) }, export: { type: 'text', value: stateText },
    cell: (r, env) => h('td', null, r.kind === 'ledger' ? closedCell(env.ctx, { ledger: r.o.ledger }) : lifecycleCell(env.ctx, r.src, { onCheck: env.onCheck(r) })),
  },
  // Days a PO waits at its approval level, or for the supplier e-mail since it was approved.
  waiting: {
    label: 'or.col.waiting', th: 'num', sort: { type: 'number', value: waitingDays }, export: { type: 'int', value: waitingDays },
    cell: (r) => {
      const days = waitingDays(r);
      return h('td', { class: `num${days >= 7 ? ' late' : ''}` }, days == null ? muted() : tn('lc.forDays', days));
    },
  },
  approver: {
    label: 'or.col.approver', sort: { type: 'text', value: (r) => (r.life.who || []).join(', ') }, export: { type: 'text', value: (r) => (r.life.who || []).join(', ') },
    cell: (r, env) => h('td', null, r.life.who?.length ? whoText(env.ctx, r.life.who) : muted()),
  },
  remaining: money(remaining, 'or.col.remaining'),
  invoiced: money((r) => (r.kind === 'record' ? null : num(r.o.invoiced)), 'or.col.invoiced'),
  lastReceipt: date(lastReceipt, 'or.col.lastReceipt'),
  lastReceiptBy: person(lastReceiptBy, 'or.col.lastReceiptBy'),
  approvedOn: date((r) => day(r.o.raw?.dateValidation), 'or.col.approvedOn'),
  realizationDate: date((r) => day(r.o.realizationDate), 'or.col.realizationDate'),
  supplierCode: text((r) => r.o.supplierCode, 'or.col.supplierCode'),
  // A PO in another currency than its company's (1.71, Talentia's fkCodeDevise; empty: the company's): its currency, and
  // its amount in it (montantHTDevise).
  currency: text((r) => String(r.o.raw?.fkCodeDevise || '').trim(), 'or.col.currency'),
  amountInCurrency: {
    label: 'or.col.amountInCurrency', th: 'num', sort: { type: 'number', value: foreignAmount },
    export: { type: 'number', value: foreignAmount },
    cell: (r, env) => h('td', { class: 'num' }, foreignAmount(r) == null ? muted() : `${displayNumber(foreignAmount(r), env.lang, 2)} ${String(r.o.raw.fkCodeDevise).trim()}`),
  },
  // Its company (1.71): its code, named on hover.
  company: {
    label: 'or.col.company', th: 'col-company', sort: { type: 'text', value: (r) => r.o.company }, export: { type: 'text', value: (r) => r.o.company },
    cell: (r, env) => h('td', { class: 'nowrap col-company', title: r.o.company ? companyText(env.ctx, r.o.company) : null, 'data-testid': 'po-company' }, r.o.company || muted()),
  },
  createdBy: person((r) => r.o.createdBy, 'or.col.createdBy'),
  requester: person((r) => r.o.requester, 'or.col.requester'),
  department: { ...text((r) => r.o.department, 'or.col.department'),
    cell: (r, env) => h('td', null, r.o.department ? entityLink(env.ctx, { kind: 'department', code: r.o.department, label: r.o.department, company: r.o.company }) : muted()) },
  costCenter: text((r) => r.o.raw?.fkAxe0, 'or.col.costCenter'),
  project: text((r) => r.o.raw?.fkAxe1, 'or.col.project'),
  nature: text((r) => r.o.nature, 'or.col.nature'),
  // The user's budget lines it is on (1.93, ui/budgets-state.js): their IDs, named on hover (and below when it is one).
  budgetLine: {
    ...text((r) => budgetIdsOf(r.o).join(', '), 'or.col.budgetLine'),
    cell: (r) => {
      const ids = budgetIdsOf(r.o);
      const named = ids.map((id) => (budgetNameOf(id) ? t('bb.idName', { id, name: budgetNameOf(id) }) : id)).join('\n');
      return h('td', { 'data-testid': 'po-budget-line', title: named || null }, ids.length ? ids.join(', ') : muted(),
        ids.length === 1 && budgetNameOf(ids[0]) ? h('div', { class: 'sub' }, budgetNameOf(ids[0])) : null);
    },
  },
  // Whether Talentia has it received by hand (1.78): Yes, No (received automatically on the invoice), blank when unknown.
  manualReceipt: text((r) => { const m = manualReceiptOf(r.o); return m == null ? '' : t(m ? 'rp.yes' : 'rp.no'); }, 'or.col.manualReceipt'),
  // Its owner (1.66): as set (Talentia's text, or this browser's), else its requester, quieter. Sorted by the owner its
  // list row was told (lib/owner.js tagOwners), else its requester.
  owner: {
    label: 'or.col.owner', sort: { type: 'text', value: (r) => r.o.owner?.name || r.o.owner?.login || r.o.requester || r.o.createdBy },
    export: { type: 'text', value: (r, env) => ownerLabel(namedOwner(ownerOf(r.o, ownersOf(env.ctx)))) },
    cell: (r, env) => h('td', { class: 'col-owner' }, ownerCell(env.ctx, r.o)),
  },
});

// A PO's attribute (1.97): its value; one not in Talentia yet marked so; one not known says why, never blank.
const SORT_AS = { number: 'number', yesno: 'number', date: 'date', period: 'date' };
function attributeColumnDef(key) {
  const kind = attributeDef(key)?.kind;
  return {
    name: attributeLabel(key), th: kind === 'number' ? 'num' : null,
    sort: { type: SORT_AS[kind] || 'text', value: (r) => attributeSort(r.o, key) },
    cell: (r) => {
      const x = attributeOf(r.o, key);
      const attrs = { 'data-testid': 'po-attribute', 'data-attribute': key, 'data-state': x.state, class: kind === 'number' ? 'num' : null };
      if (unknownAttribute(x)) return h('td', attrs, h('span', { class: 'muted at-unread' }, unknownText(x)));
      return h('td', attrs, x.value ? attributeNode(key, x.value) : muted(),
        x.state === 'waiting' ? h('span', { class: 'at-wait', title: t('at.wait.tip') }, icon('clock', { size: 12 }), h('span', { class: 'sr-only' }, t('at.wait.tip'))) : null);
    },
    export: { type: attributeExportType(key), value: (r) => attributeExport(r.o, key) },
  };
}
// Any column, an attribute's (lib/stages.js attributeColumn) made from what is known of it now.
export const columnDef = (id) => (attributeOfColumn(id) ? attributeColumnDef(attributeOfColumn(id)) : COLUMNS[id]);
export const columnLabel = (id) => (attributeOfColumn(id) ? attributeLabel(attributeOfColumn(id)) : t(COLUMNS[id].label));

// A column's header: sortable (ui/sort.js `sorter`).
export const columnHeader = (id, sorter) => sorter.th(id, columnLabel(id), columnDef(id).th ? { class: columnDef(id).th } : {});

// The sort definitions of `ids`, for ui/sort.js createSorter.
export const sortsOf = (ids) => Object.fromEntries(ids.map((id) => [id, COLUMNS[id].sort]));

export const actionsHeader = () => h('th', null, h('span', { class: 'sr-only' }, t('or.col.actions')));

// The rows as a table to save (lib/xlsx.js, lib/csv.js): the columns shown, in their order, with their values.
export function exportTable(name, rows, ids, env) {
  // A colleague's login keeps its column; their name follows in one of its own (1.66).
  const defs = new Map(ids.map((id) => [id, columnDef(id)]));
  const named = (id) => defs.get(id).export.person === true;
  return {
    name, columns: ids.flatMap((id) => [{ header: columnLabel(id), type: defs.get(id).export.type },
      ...(named(id) ? [{ header: t('pp.nameOf', { column: columnLabel(id) }), type: 'text' }] : [])]),
    rows: rows.map((r) => ids.flatMap((id) => {
      const v = defs.get(id).export.value(r, env);
      return [v == null ? '' : v, ...(named(id) ? [knownName(v)] : [])];
    })),
  };
}

// The columns stage `stage` shows, chosen: each ticked to show it, moved up or down among those shown, or all back to
// the stage's own. Saved at once (settings.columns, in backups with the interface); `onChange()` draws the list again.
// The PO, its description and where it stands at that stage always show.
export function columnsDialog(ctx, stage, onChange) {
  let ids = columnsOf(ctx.settings, stage);
  const fixed = FIXED_COLUMNS[stage];
  const list = h('ul', { class: 'cols-list', 'data-testid': 'columns-list' });
  async function save(next) {
    ids = next;
    // Columns kept but not offered now (an attribute not known here, the budget line without any) stay kept, after these.
    const settings = await ctx.saveSettings((s) => {
      const offered = new Set(offeredColumns(stage));
      const aside = next ? (s.columns?.[stage] || []).filter((id) => !offered.has(id)) : [];
      return { columns: withColumns(s, stage, next && [...next, ...aside]).columns ?? null };
    });
    ids = columnsOf(settings, stage);
    draw();
    onChange?.();
  }
  const move = (id, by) => {
    const next = [...ids];
    const i = next.indexOf(id);
    const j = i + by;
    if (j < 2 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    save(next);
  };
  function draw() {
    const hidden = offeredColumns(stage).filter((id) => !ids.includes(id));
    keepFocus(list, () => list.replaceChildren(...[...ids, ...hidden].map((id) => {
      const shown = ids.includes(id);
      const always = fixed.includes(id);
      const i = ids.indexOf(id);
      return h('li', { class: `cols-item${shown ? ' on' : ''}`, 'data-col': id },
        h('label', { class: 'cols-check' },
          h('input', {
            type: 'checkbox', checked: shown, disabled: always, 'data-testid': `col-${id}`,
            onchange: (e) => save(e.target.checked ? [...ids, id] : ids.filter((x) => x !== id)),
          }),
          h('span', null, columnLabel(id)), always ? h('span', { class: 'muted cols-always' }, t('cols.always')) : null),
        shown && i >= 2 ? h('span', { class: 'cols-move' },
          h('button', { type: 'button', class: 'btn ghost sm icon-only', 'data-testid': `col-up-${id}`, disabled: i <= 2, title: t('cols.up'), 'aria-label': t('cols.upNamed', { name: columnLabel(id) }), onclick: () => move(id, -1) }, icon('arrowUp', { size: 14 })),
          h('button', { type: 'button', class: 'btn ghost sm icon-only', 'data-testid': `col-down-${id}`, disabled: i >= ids.length - 1, title: t('cols.down'), 'aria-label': t('cols.downNamed', { name: columnLabel(id) }), onclick: () => move(id, 1) }, icon('arrowDown', { size: 14 }))) : null);
    })));
  }
  draw();
  const m = openModal({
    title: t('cols.title', { stage: t(`or.stage.${stage}`) }), testId: 'columns-dialog',
    content: h('div', null, h('p', { class: 'help', style: { marginTop: 0 } }, t('cols.help')), list),
    footer: [
      h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'columns-reset', onclick: () => save(null) }, icon('refresh', { size: 14 }), t('cols.reset')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'columns-done', onclick: () => m.close() }, t('cols.done')),
    ],
  });
  return m;
}
