// Talentia's lists read in part, said (1.79, lib/list-reads.js): an amber banner on Purchase orders and Home naming each
// list and company read in part (or not read), with Read again; the data chip's tooltip and panel say it too
// (ui/freshness.js); Settings & help → Data shows every read with diagnostics to copy (counts only).
import { h, icon } from './dom.js';
import { toast, busyClick, copyText } from './components.js';
import { readErrorText } from './connect-note.js';
import { t } from '../lib/i18n.js';
import { readsOf, partialOf, diagnosticsText } from '../lib/list-reads.js';
import { readFullList } from './full-list.js';
import { asOfTime } from './last-lists.js';

// The reads known for the companies listed now: live when connected, else as kept.
export function currentReads(ctx) {
  const service = ctx.service;
  const scope = service.scope || ctx.keptScope || '';
  const kept = ctx.keptLists?.companies?.[scope] || null;
  const connected = service.state.status === 'connected';
  const closed = connected && service.closedOrders?.company === scope && service.closedOrders.ok !== false ? service.closedOrders : null;
  return readsOf({ listReads: connected && service.listReads?.entry?.company === scope ? service.listReads : null, closed, kept });
}

// One sentence for a read in part.
export function partialText(p) {
  const key = `pl.${p.full ? 'full' : 'usual'}${p.reason === 'failed' || p.reason === 'refused' || p.total == null ? 'Failed' : ''}`;
  return t(key, { company: p.company || '—', read: p.read, total: p.total ?? '?' });
}

// Reads again what was read in part: the usual lists, the full list.
export async function readAgain(ctx, partial) {
  try {
    if (partial.some((p) => !p.full)) await ctx.service.refreshOrders();
    if (partial.some((p) => p.full)) await readFullList(ctx, { force: true });
  } catch (err) {
    toast(readErrorText(err), 'bad', 6000);
  }
}

// The banner (null when every list was read in full). `testId`: its page's.
export function partialBanner(ctx, { testId = 'lists-partial', skipUsual = false } = {}) {
  const partial = partialOf(currentReads(ctx)).filter((p) => p.full || !skipUsual);
  if (!partial.length) return null;
  const connected = ctx.service.state.status === 'connected';
  return h('div', { class: 'banner warn', role: 'status', 'data-testid': testId, 'data-count': String(partial.length) }, icon('alert'),
    h('div', { class: 'grow' }, ...partial.map((p) => h('div', { 'data-testid': 'lists-partial-item', 'data-list': p.list, 'data-company': p.company, 'data-reason': p.reason }, partialText(p)))),
    connected ? h('button', { type: 'button', class: 'btn sm', 'data-testid': `${testId}-again`, onclick: busyClick(() => readAgain(ctx, partial)) }, icon('refresh', { size: 14 }), t('pl.again')) : null);
}

// Settings & help → Data: each list and company as last read, and Copy diagnostics.
export function listReadsCard(ctx, { version = '' } = {}) {
  const reads = currentReads(ctx);
  const rows = [];
  for (const group of [reads.usual, reads.full]) {
    for (const p of group?.parts || []) {
      rows.push(h('tr', { 'data-testid': 'lr-row', 'data-list': p.list, 'data-company': p.companies.join(','), 'data-state': p.complete ? 'complete' : 'partial' },
        h('td', null, t(`pl.list.${p.list}`)), h('td', { class: 'mono' }, p.companies.join(', ') || '—'),
        h('td', { class: 'nowrap' }, group.at ? asOfTime(group.at) : '—'),
        h('td', { class: 'num' }, p.total == null ? '—' : String(p.total)), h('td', { class: 'num' }, String(p.read)),
        h('td', { class: p.complete ? 'ok-text' : 'warn-text' }, p.complete ? t('pl.complete') : t('pl.partial', { why: t(`pl.reason.${p.reason}`) }))));
    }
  }
  const kept = Object.values(ctx.keptLists?.companies || {}).reduce((acc, e) => {
    acc.usual += e.orders?.length || 0;
    acc.full += e.closed?.orders?.length || 0;
    acc.compact += (e.closed?.orders || []).filter((o) => o.compact).length;
    return acc;
  }, { usual: 0, full: 0, compact: 0 });
  const copy = h('button', {
    type: 'button', class: 'btn sm', 'data-testid': 'lr-copy',
    onclick: () => copyText(diagnosticsText({ version, reads, kept: { 'usual lists POs': kept.usual, 'full list POs': kept.full, 'full list POs kept compact': kept.compact } }), t('pl.copied')),
  }, icon('copy', { size: 14 }), t('pl.copy'));
  return h('div', { class: 'card lr', 'data-testid': 'list-reads' }, h('h3', null, icon('list'), t('pl.diagTitle')), h('p', null, t('pl.diagText')),
    rows.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, ...['list', 'companies', 'at', 'total', 'read', 'state'].map((k) => h('th', { class: k === 'total' || k === 'read' ? 'num' : null }, t(`pl.col.${k}`))))),
      h('tbody', null, ...rows))) : h('p', { class: 'muted', 'data-testid': 'lr-none' }, t('pl.none')),
    h('p', { class: 'help', 'data-testid': 'lr-kept' }, t('pl.kept', { usual: kept.usual, full: kept.full, compact: kept.compact })),
    h('div', { class: 'row' }, copy));
}
