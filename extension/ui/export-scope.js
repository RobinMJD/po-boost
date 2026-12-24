// What an export holds, said before it is saved (1.92): the filters that limit it, in words, and whether POs may be missing
// from it, with why: Talentia's full list (POs received in full and closed) not read in full yet, being read, failed or read
// in part, or its usual lists read in part. It can be saved anyway.
import { h, icon } from './dom.js';
import { confirmDialog } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { displayDateTime } from '../lib/format.js';
import { partialOf } from '../lib/list-reads.js';
import { scopeCompanies } from '../lib/companies.js';
import { currentReads, partialText } from './list-reads.js';

// Why POs may be missing, one sentence each; [] when nothing is known to be. `full`: when Talentia's full list was last read
// in full (lib/ledger.js fullListAt), null when never; `needsFull`: false when what is saved holds none of its POs;
// `company`: the companies saved (their scope key), '' for all.
export function missingReasons(ctx, { full = null, needsFull = true, company = '' } = {}) {
  const service = ctx.service;
  const connected = service.state.status === 'connected';
  const reading = connected && (!!service.closedLoading || service.closedPending === true);
  const failed = connected && service.closedOrders?.company === service.scope && service.closedOrders.ok === false;
  const out = [];
  if (needsFull && !full) out.push(t(reading ? 'inc.reading' : failed ? 'inc.failed' : connected ? 'inc.never' : 'inc.signedOut'));
  else if (needsFull && failed) out.push(t('inc.failedSince', { at: displayDateTime(full, getLanguage()) }));
  const picked = scopeCompanies(company);
  const saved = (p) => !picked.length || !p.companies.length || p.companies.some((c) => picked.includes(c));
  // The full list failed, or being read for the first time: said above. Read in part, then being read again (1.93): still in
  // part until it ends.
  const said = failed || (reading && !full);
  const partial = partialOf(currentReads(ctx)).filter((p) => (!p.full || (needsFull && !said)) && saved(p));
  return [...out, ...partial.map(partialText)];
}

const linesOf = (reasons) => reasons.map((text) => h('span', { class: 'inc-why' }, text));

// The warning in an export's dialog; null when nothing is known to be missing. `reasons`: missingReasons'.
export function missingBanner(reasons, { testId = 'export-incomplete' } = {}) {
  if (!reasons?.length) return null;
  return h('div', { class: 'banner warn', role: 'status', 'data-testid': testId, 'data-count': String(reasons.length) }, icon('alert'),
    h('div', { class: 'grow' }, h('b', null, t('inc.title')), ...linesOf(reasons)));
}

// Before a file saved without a dialog: true at once when nothing is known to be missing, else what the user answers.
export async function confirmMissing(reasons) {
  if (!reasons.length) return true;
  return confirmDialog({ title: t('inc.title'), text: linesOf(reasons), confirmLabel: t('inc.anyway') });
}

// The filters that limit an export: `parts` [{ label, value }] (those without a value left out).
export function filtersLine(parts, { testId }) {
  return h('div', { class: 'xw', 'data-testid': testId },
    h('b', null, t('xw.title')),
    h('ul', { class: 'xw-list' }, ...parts.filter((p) => p?.value).map((p) => h('li', p.id ? { 'data-filter': p.id } : null, t('cp.line', p)))),
    h('p', { class: 'help' }, t('xw.change')));
}
