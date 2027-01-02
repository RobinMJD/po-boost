import { h, icon, clear } from '../ui/dom.js';
import { openExternal } from '../ui/open.js';
import { openModal, toast, busyClick, toClipboard } from '../ui/components.js';
import { t, tn, getLanguage, errorText } from '../lib/i18n.js';
import { refOf } from '../lib/po-links.js';
import { continuationOf } from '../lib/continuation.js';
import { draftTotal, fingerprint, findPossibleDuplicates, cloneAsNewDraft, draftSignature, lineReference, ownReference } from '../lib/model.js';
import { displayMoney, displayNumber, displayDate, lineTotal, todayIso } from '../lib/format.js';
import { unitName } from '../lib/po-rates.js';
import * as store from '../lib/store.js';
import {
  submitPurchaseOrder, Phase, UNSAFE_TO_RESEND, assessOrder, findCreatedOrder, createdOrderCandidates, expectedCentsOf, supplierAddressText,
} from '../lib/talentia/service.js';
import { ErrorKind, TalentiaError } from '../lib/talentia/http.js';
import { lifeOf, lifecycleTimeline } from '../ui/lifecycle.js';
import { openPoDetails, kv } from './po-details.js';
import { attachmentsBlock, fileSize, shownName } from '../ui/attachments.js';
import { budgetFormats, lineWords } from '../ui/budget-line.js';

const STEPS = ['prepare', 'check', 'header', 'line', 'validate', 'verify'];

export async function addHistory(entry) {
  await store.update(store.KEYS.history, (all) => [entry, ...all.filter((e) => e.draftId !== entry.draftId)].slice(0, 300), []);
}

export async function patchHistory(draftId, patch) {
  await store.update(store.KEYS.history, (all) => all.map((e) => (e.draftId === draftId ? { ...e, ...patch } : e)), []);
}

function snapshot(draft) {
  return structuredClone(draft);
}

// Handed over once, then taken off the send record: a link the user removes later does not come back with "Check status".
async function linkSent(ctx, journal, from, company, number) {
  if (!from || !number || !ctx.links) return;
  try {
    await ctx.links.link(from, { company: String(company || ''), number: String(number) });
    await journal.update({ link: null });
  } catch (err) {
    toast(errorText(err), 'bad', 8000);
  }
}

// Everything PO Boost knows was sent, for duplicate checks: the history, plus send records of other drafts that reached
// Talentia but have no history entry yet (a tab closed during the send).
export async function sendRecords(exceptDraftId) {
  const history = await store.get(store.KEYS.history, []);
  const journals = await store.get(store.KEYS.journals, {});
  const known = new Set(history.map((e) => e.draftId));
  const inFlight = Object.values(journals)
    .filter((j) => j && j.draftId !== exceptDraftId && !known.has(j.draftId) && UNSAFE_TO_RESEND.has(j.phase) && j.draft)
    .map((j) => ({
      draftId: j.draftId, poNumber: j.poNumber || null, sentAt: j.headerSentAt || j.attemptAt || j.updatedAt || Date.now(), draft: j.draft,
      fingerprint: j.fingerprint || fingerprint(j.draft), amount: expectedCentsOf(j) != null ? expectedCentsOf(j) / 100 : null,
      statusLabel: '', phase: j.phase,
    }));
  return [...history.filter((e) => e.draftId !== exceptDraftId), ...inFlight];
}

// Who a review creates the PO for (1.64.4): the requester it showed, kept from when it opened. `changed()`: Talentia's
// session is now someone else's (signed in again as another account while the review is open); `take()` makes the
// review show the requester now and returns { before, now } (`before.requester` empty: none was shown before).
export function reviewRequester(service) {
  const current = () => ({ requester: String(service.state.requester || '').trim(), label: String(service.state.requesterLabel || '') });
  let shown = current();
  return {
    get shown() { return shown; },
    changed: () => {
      const now = current().requester;
      return service.state.status === 'connected' && !!now && now.toLowerCase() !== shown.requester.toLowerCase();
    },
    take() {
      const before = shown;
      shown = current();
      return { before, now: shown };
    },
  };
}

// Same match, whenever it was found.
const dupKey = (m) => [m.source, m.number || '', m.number ? '' : `${m.description}|${m.date}`].join('|');

export function openReview(ctx, draft, { onFinished, onUseAgain }) {
  const service = ctx.service;
  const lang = getLanguage();
  const total = draftTotal(draft);
  // codes: null while Talentia checks them, then { live, problems, labels }. facts: Talentia's supplier and department.
  const state = {
    view: 'review', dup: 'checking', matches: [], dupError: '', ackDup: false, ackUnverified: false, ackIncomplete: false, confirmed: false,
    sending: false, finished: null, rerenderResult: null, codes: null, facts: {}, sentRecord: null, rerenderNext: null,
    requesterNote: '', round: 0,
  };
  // The requester this review shows: the PO is sent for them only (1.64.4).
  const requester = reviewRequester(service);
  // The PO's date, as this review shows it (1.98): Talentia giving another one stops the send before anything is written.
  const poDate = service.poDate;
  // Made from a PO (1.70, lib/po-links.js): linked to it once sent, as its next one. A renewal is, unless unticked; any
  // other copy asks, advised by how alike the two are (lib/continuation.js): the same key attributes, Yes chosen; else no
  // answer chosen, what changed said.
  const linkFrom = refOf(draft.copiedFrom?.from);
  const renewal = !!linkFrom && draft.copiedFrom?.kind === 'renewal';
  const likeness = linkFrom && !renewal ? continuationOf(draft, draft.copiedFrom.basis) : null;
  state.link = !linkFrom ? false : renewal || likeness?.verdict === 'continuation' ? true : null;
  // Codes Talentia could not check in advance (no PO of this nature to read them from) need the user's explicit word.
  // Codes typed by hand are fine once Talentia checked them live.
  const unverified = () => state.codes != null && !state.codes.live;
  // Files chosen with the PO (1.32): listed here, so that confirming covers them; attached once Talentia created it.
  const files = () => ctx.pendingFiles?.get(draft.id) || [];
  let attachBlock = null;

  // The dialog follows the session: Send is only offered while connected, and result screens update after a sign-in.
  const onSession = () => {
    if (state.view === 'review') {
      if (requester.changed()) requesterChanged();
      else renderFooter();
    } else if (state.view === 'result') state.rerenderResult?.();
  };
  // The next steps after a send follow what VDoc says (who approves), as soon as it says it.
  const onVdoc = () => { if (state.view === 'result') state.rerenderNext?.(); };
  service.addEventListener('state', onSession);
  ctx.vdoc?.addEventListener('change', onVdoc);
  const modal = openModal({
    title: t('rv.title'), testId: 'review-modal', size: draft.lines.length > 1 ? 'lg' : '',
    onClose: () => {
      attachBlock?.dispose();
      service.removeEventListener('state', onSession);
      ctx.vdoc?.removeEventListener('change', onVdoc);
      onFinished?.(state.finished || 'cancelled');
    },
  });

  // Names as Talentia has them for these codes (what the PO will carry), and what the draft said when it differs.
  function supplierView() {
    const tal = state.facts.supplier;
    const det = tal || draft.supplier?.details;
    const name = tal?.name || draft.supplier?.label || '';
    const differs = tal?.name && draft.supplier?.label && draft.supplier.label !== draft.supplier.code && normalize(tal.name) !== normalize(draft.supplier.label);
    const address = supplierAddressText(det);
    return {
      name,
      text: h('span', null, `${name} (${draft.supplier?.code})`, differs ? h('div', { class: 'warn-text', 'data-testid': 'supplier-name-differs' }, t('rv.nameInDraft', { name: draft.supplier.label })) : null),
      address,
    };
  }
  const normalize = (x) => String(x || '').trim().toUpperCase();

  // Both checks under way: one banner says both (the duplicates' place shows it), one loading animation.
  const bothChecking = () => state.codes == null && state.dup === 'checking';

  function renderCodesCheck() {
    if (bothChecking()) return null;
    if (state.codes == null) return h('div', { class: 'banner info', style: { marginBottom: 0 }, 'data-testid': 'codes-checking' }, h('span', { class: 'spinner' }), h('div', { class: 'grow' }, t('rv.codesChecking')));
    if (state.codes.problems.length) {
      return h('div', { class: 'banner bad', style: { marginBottom: 0 }, 'data-testid': 'codes-refused' }, icon('alert'),
        h('div', { class: 'grow' }, h('b', null, t('rv.codesProblems')), h('ul', { class: 'plain-list' }, ...state.codes.problems.map((p) => h('li', null, errorText(p))))));
    }
    if (!unverified()) return h('div', { class: 'banner ok', style: { marginBottom: 0 }, 'data-testid': 'codes-ok' }, icon('shield'), h('div', { class: 'grow' }, t('rv.codesOk')));
    return h('div', { class: 'banner warn', style: { marginBottom: 0 } }, icon('alert'), h('div', { class: 'grow' }, t('rv.unverifiedLines'),
      h('label', { class: 'check-row', style: { marginTop: '10px' } },
        h('input', { type: 'checkbox', checked: state.ackUnverified, 'data-testid': 'ack-unverified', onchange: (e) => { state.ackUnverified = e.target.checked; renderFooter(); } }),
        h('span', null, t('rv.unverifiedAck')))));
  }

  function renderReview() {
    const { text: supplierText, address } = supplierView();
    const dep = state.facts.department;
    const axes = (dep?.axes || draft.department?.axes || []).map((a) => `${a.code} ${a.label}`).join(' · ');
    const body = h('div', { class: 'stack', style: { gap: '14px' } },
      h('div', { class: `banner ${ctx.demo ? 'info' : 'warn'}`, style: { marginBottom: 0 }, 'data-testid': 'review-warning' }, icon(ctx.demo ? 'info' : 'alert'), h('div', { class: 'grow' }, t('rv.warning'))),
      state.requesterNote ? h('div', { class: 'banner bad', style: { marginBottom: 0 }, 'data-testid': 'review-requester-changed' }, icon('alert'), h('div', { class: 'grow' }, state.requesterNote)) : null,
      h('div', { class: draft.lines.length > 1 ? 'review-grid stacked' : 'review-grid' },
        h('div', { class: 'review-block' }, h('h4', null, t('rv.header')), kv([
          [t('f.supplier'), supplierText], [t('f.address'), address], [t('f.description'), draft.description.trim()],
          [t('f.department'), `${dep?.label || draft.department.label} (${draft.department.code})`], [t('f.analytics'), axes],
          [t('f.nature'), draft.nature.label], [t('f.poDate'), h('span', { 'data-testid': 'review-po-date' }, displayDate(poDate, lang))], [t('f.realizationDate'), displayDate(draft.realizationDate, lang)],
          [t('f.company'), draft.company], [t('f.requester'), requester.shown.label || requester.shown.requester], [t('f.headerNote'), draft.headerNote],
        ]), draft.nature?.manualReceipt != null ? h('p', { class: 'help np-receipt-mode', 'data-testid': 'review-receipt-mode', 'data-mode': draft.nature.manualReceipt ? 'manual' : 'auto' },
          icon(draft.nature.manualReceipt ? 'truck' : 'zap', { size: 13 }), ' ', t(draft.nature.manualReceipt ? 'np.receiptManual' : 'np.receiptAuto')) : null),
        h('div', { class: 'review-block' }, h('h4', null, draft.lines.length > 1 ? t('np.lines', { n: draft.lines.length }) : t('rv.line')), renderLines(),
          h('div', { class: 'total-box', style: { marginBottom: 0 } }, h('div', { class: 'k' }, t('sum.total')), h('div', { class: 'v', 'data-testid': 'review-total' }, displayMoney(total, lang))))),
      files().length ? h('div', { class: 'review-block', 'data-testid': 'review-files' }, h('h4', null, icon('paperclip', { size: 14 }), t('rv.files')),
        h('ul', { class: 'rv-files' }, ...files().map((f) => h('li', null, h('span', { class: 'rv-file-name' }, shownName(f.name)), h('span', { class: 'muted' }, fileSize(f.size, lang))))),
        h('p', { class: 'muted', style: { margin: '8px 0 0', fontSize: '12.5px' } }, t('rv.filesText'))) : null,
      renderCodesCheck(),
      renderDuplicates(),
      renderBudgetCheck(),
      renderLinkChoice(),
      h('label', { class: 'check-row' },
        h('input', { type: 'checkbox', checked: state.confirmed, 'data-testid': 'confirm-checkbox', onchange: (e) => { state.confirmed = e.target.checked; renderFooter(); } }),
        h('span', null, h('b', null, t('rv.confirm')))));
    modal.setContent(body);
    renderFooter();
  }

  // Whether to link the new PO to the one it was made from (1.70).
  function renderLinkChoice() {
    if (!linkFrom) return null;
    if (renewal) {
      return h('div', { class: 'review-block rv-link', 'data-testid': 'review-link' },
        h('label', { class: 'check-row', style: { marginBottom: 0 } },
          h('input', { type: 'checkbox', checked: state.link === true, 'data-testid': 'review-link-box', onchange: (e) => { state.link = e.target.checked; renderFooter(); } }),
          h('span', null, h('b', null, t('lk.rv.renewal', { po: linkFrom.number })), h('span', { class: 'help', style: { display: 'block' } }, t('lk.rv.help', { po: linkFrom.number })))));
    }
    const fieldText = (c) => t(`lk.ch.${c.field}`, { from: c.from || '—', to: c.to || '—' });
    const advice = likeness.verdict === 'continuation'
      ? t('lk.rv.same', { changed: likeness.changed.length ? fieldText(likeness.changed[0]) : '' })
      : t(likeness.verdict === 'different' ? 'lk.rv.different' : 'lk.rv.unsure');
    const choice = (value, label) => h('label', { class: 'pref-check' },
      h('input', {
        type: 'radio', name: 'rv-link', value, checked: state.link === (value === 'yes'), 'data-testid': `review-link-${value}`,
        onchange: () => { state.link = value === 'yes'; renderFooter(); },
      }), h('span', null, label));
    return h('div', { class: `review-block rv-link${likeness.verdict === 'continuation' ? '' : ' warn'}`, 'data-testid': 'review-link', 'data-verdict': likeness.verdict },
      h('h4', null, icon('layers', { size: 14 }), t('lk.rv.question', { po: linkFrom.number })),
      h('p', { class: 'help', 'data-testid': 'review-link-advice' }, advice),
      likeness.verdict !== 'continuation' && likeness.changed.length ? h('ul', { class: 'rv-link-changes', 'data-testid': 'review-link-changes' },
        ...likeness.changed.map((c) => h('li', { 'data-field': c.field }, fieldText(c)))) : null,
      h('div', { class: 'rv-link-choices' }, choice('yes', t('lk.rv.yes', { po: linkFrom.number })), choice('no', t('lk.rv.no'))),
      h('p', { class: 'help' }, t('lk.rv.help', { po: linkFrom.number })));
  }

  const itemLabel = (i) => state.codes?.labels?.[i]?.item || draft.lines[i].item.label;
  // The external reference as it will be printed on the PO (with the item's name Talentia gave when checking codes).
  const reference = (i) => {
    const l = draft.lines[i];
    const text = lineReference(l, draft, itemLabel(i));
    return h('span', { 'data-testid': 'review-reference' }, text,
      ownReference(l) ? null : h('span', { class: 'muted', style: { fontSize: '12px' } }, ` · ${t('f.reference.auto')}`));
  };

  function renderLines() {
    if (draft.lines.length === 1) {
      const line = draft.lines[0];
      return kv([
        [t('f.category'), `${line.category.label} (${line.category.code})`], [t('f.subcategory'), `${line.subcategory.label} (${line.subcategory.code})`],
        [t('f.item'), `${itemLabel(0)} (${line.item.code})`], [t('f.reference'), reference(0)], [t('f.lineDescription'), line.description.trim()],
        [t('f.quantity'), `${displayNumber(line.quantity, lang)} ${line.unit.label}`], [t('f.unitPrice'), displayMoney(line.unitPrice, lang)],
      ]);
    }
    const why = draft.linesSplit ? h('p', { class: 'muted', 'data-testid': 'review-split', style: { margin: '0 0 8px', fontSize: '12.5px' } },
      icon(draft.linesSplit === 'year' ? 'calendar' : 'user', { size: 13 }), ` ${t(draft.linesSplit === 'year' ? 'np.split.year' : 'np.split.resource')}`) : null;
    return h('div', null, why, h('div', { class: 'table-scroll' }, h('table', { class: 'table compact', 'data-testid': 'review-lines' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, t('f.item')), h('th', null, t('f.reference')), h('th', null, t('f.lineDescription')),
        h('th', { class: 'num' }, t('f.quantity')), h('th', { class: 'num' }, t('f.unitPrice')), h('th', { class: 'num' }, t('or.col.amount')))),
      h('tbody', null, ...draft.lines.map((l, i) => h('tr', null,
        h('td', null, String(i + 1)), h('td', null, `${itemLabel(i)} (${l.item.code})`, h('div', { class: 'muted', style: { fontSize: '12px' } }, `${l.category.code} › ${l.subcategory.code}`)),
        h('td', null, reference(i)), h('td', null, l.description.trim()), h('td', { class: 'num' }, `${displayNumber(l.quantity, lang)} ${unitName(l.unit.code, l.quantity, lang)}`),
        h('td', { class: 'num' }, displayMoney(l.unitPrice, lang)), h('td', { class: 'num' }, displayMoney(lineTotal(l.quantity, l.unitPrice), lang))))))));
  }

  // Duplicate protection could not look everywhere: sending then needs the user's explicit word.
  const approvedUnchecked = () => state.dup === 'done' && (service.receptionListOk === false || service.state.receptions === false);
  const listsPartial = () => state.dup === 'done' && service.ordersComplete === false;
  const dupIncomplete = () => state.dup === 'error' || approvedUnchecked() || listsPartial();

  function renderDuplicates() {
    const parts = [renderDuplicateResult()];
    if (approvedUnchecked()) {
      parts.push(h('div', { class: 'banner warn', style: { marginBottom: 0 }, 'data-testid': 'dup-no-approved' }, icon('alert'),
        h('div', { class: 'grow' }, t(service.state.receptions === false ? 'rv.dupNoReceptionAccess' : 'rv.dupNoApproved'))));
    }
    if (listsPartial()) {
      parts.push(h('div', { class: 'banner warn', style: { marginBottom: 0 }, 'data-testid': 'dup-partial' }, icon('alert'), h('div', { class: 'grow' }, t('rv.dupPartial'))));
    }
    if (dupIncomplete()) {
      parts.push(h('label', { class: 'check-row' },
        h('input', { type: 'checkbox', checked: state.ackIncomplete, 'data-testid': 'dup-incomplete-ack', onchange: (e) => { state.ackIncomplete = e.target.checked; renderFooter(); } }),
        h('span', null, t('rv.dupIncompleteAck'))));
    }
    return h('div', { class: 'stack', style: { gap: '10px' } }, ...parts);
  }

  async function retryDuplicateCheck() {
    state.dup = 'checking';
    state.ackIncomplete = false;
    renderReview();
    await runDuplicateCheck();
  }

  function renderDuplicateResult() {
    if (state.dup === 'checking') {
      return h('div', { class: 'banner info', style: { marginBottom: 0 }, 'data-testid': 'dup-checking' }, h('span', { class: 'spinner' }),
        h('div', { class: 'grow' }, t(bothChecking() ? 'rv.bothChecking' : 'rv.dupChecking')));
    }
    if (state.dup === 'error') {
      return h('div', { class: 'banner warn', style: { marginBottom: 0, alignItems: 'center' }, 'data-testid': 'dup-error' }, icon('alert'), h('div', { class: 'grow' }, t('rv.dupError', { msg: state.dupError })),
        h('button', { type: 'button', class: 'btn sm', 'data-testid': 'dup-retry', onclick: busyClick(retryDuplicateCheck) }, icon('refresh', { size: 14 }), t('res.checkAgain')));
    }
    if (!state.matches.length) return h('div', { class: 'banner ok', style: { marginBottom: 0 }, 'data-testid': 'dup-none' }, icon('shield'), h('div', { class: 'grow' }, t('rv.dupNone')));
    return h('div', { class: 'banner bad', style: { marginBottom: 0 }, 'data-testid': 'duplicate-warning' }, icon('alert'),
      h('div', { class: 'grow' }, h('b', null, t('rv.dupFound')), h('div', null, t('rv.dupFoundText')),
        h('ul', { class: 'dup-list' }, ...state.matches.map((m) => h('li', null,
          h('span', { class: 'code' }, m.number ? t('tl.poNumber', { po: m.number }) : '—'), h('span', { style: { flex: 1 } }, m.description || '',
            m.by ? h('span', { class: 'muted' }, ` · ${t('rv.dupBy', { name: m.by })}`) : null),
          h('span', { class: 'muted' }, m.supplier || ''), h('b', null, displayMoney(m.amount || 0, lang)),
          h('span', { class: 'muted' }, m.date ? displayDate(m.date.slice(0, 10), lang) : ''), m.status ? h('span', { class: 'status' }, m.status) : null))),
        h('label', { class: 'check-row', style: { marginTop: '10px' } },
          h('input', { type: 'checkbox', checked: state.ackDup, 'data-testid': 'duplicate-ack', onchange: (e) => { state.ackDup = e.target.checked; renderFooter(); } }),
          h('span', null, t('rv.dupAck')))));
  }

  // What still stands between the user and Send (also on the button, for support and tests).
  function sendBlockers() {
    return [
      [!state.confirmed, 'confirm'], [state.dup === 'checking', 'duplicates'], [state.codes == null, 'codes'],
      [!!state.codes?.problems.length, 'refused-codes'], [state.matches.length > 0 && !state.ackDup, 'ack-duplicate'],
      [unverified() && !state.ackUnverified, 'ack-unverified'], [dupIncomplete() && !state.ackIncomplete, 'ack-incomplete'],
      [service.state.status !== 'connected', 'session'], [requester.changed(), 'requester'], [!!ctx.sending || state.sending, 'sending'],
      [state.link == null, 'link-answer'],
    ].filter(([blocked]) => blocked).map(([, why]) => why);
  }
  const canSend = () => sendBlockers().length === 0;

  // What is missing, said next to the disabled button (1.98: the box it waits for may be out of view), a click showing it.
  const NEEDS = [
    ['refused-codes', 'codes', 'codes-refused'], ['ack-unverified', 'ack', 'ack-unverified'], ['ack-duplicate', 'ack', 'duplicate-ack'],
    ['ack-incomplete', 'ack', 'dup-incomplete-ack'], ['confirm', 'confirm', 'confirm-checkbox'], ['codes', 'checks'], ['duplicates', 'checks'],
  ];
  function missingNote() {
    const blockers = sendBlockers();
    if (['session', 'sending', 'link-answer'].some((b) => blockers.includes(b))) return null;
    const need = NEEDS.find(([b]) => blockers.includes(b));
    if (!need) return null;
    const [, text, target] = need;
    const words = t(`rv.need.${text}`);
    return h('span', { class: 'foot-note', role: 'status', 'data-testid': 'review-missing', 'data-need': need[0] }, icon(target ? 'info' : 'clock', { size: 14 }),
      target ? h('button', {
        type: 'button', class: 'link-btn', 'data-testid': 'review-missing-show', title: t('rv.need.go'),
        onclick: () => {
          const el = modal.el.querySelector(`[data-testid="${target}"]`);
          el?.scrollIntoView({ block: 'center' });
          if (el?.matches('input')) el.focus({ preventScroll: true });
        },
      }, words) : words);
  }

  function renderFooter() {
    if (state.view !== 'review') return;
    const st = service.state.status;
    const connected = st === 'connected';
    modal.setFooter([
      connected ? null : h('span', { class: 'foot-note', 'data-testid': 'review-signed-out' }, icon('lock', { size: 14 }), t('rv.signInToSend')),
      state.link == null && linkFrom ? h('span', { class: 'foot-note', 'data-testid': 'review-link-needed' }, icon('layers', { size: 14 }), t('lk.rv.answer', { po: linkFrom.number })) : null,
      missingNote(),
      ['signed_out', 'expired'].includes(st) && !ctx.signInFlow?.state
        ? h('button', { type: 'button', class: 'btn', 'data-testid': 'review-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 16 }), t('s.signInAgain')) : null,
      h('button', { type: 'button', class: 'btn', 'data-testid': 'review-cancel', onclick: () => modal.close() }, t('rv.cancel')),
      h('button', { type: 'button', class: 'btn primary', disabled: !canSend(), 'data-testid': 'send-button', 'data-blockers': sendBlockers().join(' '), onclick: busyClick(send) }, icon('send', { size: 16 }), t('rv.send')),
    ]);
  }

  // Talentia's names and the line codes, read when the review opens (all reads; the send checks everything again).
  async function runPreflight() {
    const round = state.round;
    const [codes, supplier, department] = await Promise.allSettled([
      service.checkLineCodes(draft), service.supplierDetails(draft.supplier.code), service.departmentDetails(draft.department.code),
    ]);
    for (const r of [codes, supplier, department]) if (r.status === 'rejected') service.handleSignedOut(r.reason);
    if (round !== state.round) return;
    state.codes = codes.status === 'fulfilled' ? codes.value : { live: false, problems: [], labels: [] };
    state.facts = { supplier: supplier.status === 'fulfilled' ? supplier.value : null, department: department.status === 'fulfilled' ? department.value : null };
    if (state.view === 'review') renderReview();
    // The budget lines again, on Talentia's analytics when they differ from the draft's.
    const centres = (axes) => JSON.stringify((axes || []).map((a) => [a.axis, a.code]));
    if (state.facts.department?.axes && centres(state.facts.department.axes) !== centres(draft.department?.axes)) checkBudgets().catch(() => {});
  }

  async function runDuplicateCheck() {
    const round = state.round;
    try {
      const orders = await service.refreshOrders(draft.company);
      const matches = findPossibleDuplicates(draft, { orders, history: await sendRecords(draft.id) });
      if (round !== state.round) return;
      state.matches = matches;
      state.dup = 'done';
    } catch (err) {
      if (round !== state.round) return;
      state.dup = 'error';
      state.dupError = errorText(err);
    }
    if (state.view === 'review') renderReview();
  }

  // Signed in again as someone else while the review is open (1.64.4): what the user confirmed was for the requester the
  // review showed. The review shows the new one, says so, checks everything again (codes, names and duplicates, as they
  // are for this account) and needs the user's word again; checks begun before are left unread (`round`). The first
  // requester known, when none was shown, is only shown.
  function requesterChanged() {
    const { before, now } = requester.take();
    if (before.requester) {
      state.requesterNote = t('err.requesterChanged', { got: now.label || now.requester, expected: before.label || before.requester });
      Object.assign(state, {
        confirmed: false, ackDup: false, ackUnverified: false, ackIncomplete: false, codes: null, facts: {}, dup: 'checking', matches: [], dupError: '',
        round: state.round + 1,
      });
      renderReview();
      runDuplicateCheck();
      runPreflight();
      return;
    }
    renderReview();
  }

  // ----- sending -----
  const stepEls = {};
  function renderProgress() {
    state.view = 'progress';
    modal.setTitle(t('rv.sending'));
    const list = h('ol', { class: 'steps', 'data-testid': 'send-progress' }, ...STEPS.map((id) => {
      const li = h('li', { 'data-step': id }, h('span', { class: 'st' }, icon('clock', { size: 14 })), h('span', null, t(`step.${id}`)), h('span', { class: 'detail' }));
      stepEls[id] = li;
      return li;
    }));
    modal.setContent(h('div', null, list, h('p', { class: 'muted', style: { textAlign: 'center', display: 'flex', gap: '6px', justifyContent: 'center' } }, icon('info', { size: 14 }), t('rv.doNotClose'))));
    modal.setFooter([]);
  }

  function markStep({ id, status, detail }) {
    const li = stepEls[id];
    if (!li) return;
    li.className = status;
    const st = li.querySelector('.st');
    clear(st).append(status === 'running' ? h('span', { class: 'spinner' }) : icon(status === 'done' ? 'check' : status === 'warning' ? 'alert' : status === 'failed' ? 'x' : 'clock', { size: 14 }));
    const d = li.querySelector('.detail');
    if (status === 'running' && detail?.count > 1) d.textContent = t('step.lineOf', { i: detail.index, n: detail.count });
    else if (detail?.poNumber) d.textContent = t('tl.poNumber', { po: detail.poNumber });
    else if (detail?.statusLabel) d.textContent = detail.statusLabel;
    else if (detail?.amount != null) d.textContent = displayMoney(detail.amount, lang);
  }

  function failRunningStep() {
    for (const id of STEPS) if (stepEls[id]?.className === 'running') markStep({ id, status: 'failed' });
  }

  async function send() {
    if (!canSend()) return;
    // Set before any await: a second click, or a footer redrawn meanwhile, can never start a second send.
    state.sending = true;
    renderFooter();
    try {
      const acquired = await navigator.locks.request('po-boost-send', { ifAvailable: true }, async (lock) => {
        if (!lock) return false;
        await doSend();
        return true;
      });
      if (!acquired) toast(t('res.lockBusy'), 'bad', 6000);
    } finally {
      state.sending = false;
      renderFooter();
    }
  }

  async function doSend() {
    const journal = store.journalFor(draft.id);
    const existing = await journal.get();
    if (existing && existing.phase === Phase.DONE) {
      showAlreadySent(existing);
      return;
    }
    if (existing && UNSAFE_TO_RESEND.has(existing.phase)) {
      showAttention(existing);
      return;
    }
    // Signed in as someone else since the review showed its requester (1.64.4): nothing is written, the review asks again.
    if (requester.changed()) {
      requesterChanged();
      return;
    }
    ctx.sending = true;
    modal.setDismissible(false);
    let snap = null;
    let fp = null;
    // The link chosen (1.70), kept with the send record: made whichever way the new PO's number is learned (1.93.1).
    const link = state.link === true && linkFrom ? linkFrom : null;
    // What this send did, also when this browser cannot keep it (1.98, its storage full): a phase counts once kept, except
    // those said after Talentia answered.
    let record = null;
    const told = {
      update: async (patch) => {
        const after = ![Phase.PREPARING, Phase.HEADER_SENDING].includes(patch.phase);
        if (after) record = { ...record, ...patch };
        await journal.update(patch);
        if (!after) record = { ...record, ...patch };
      },
    };
    // This browser's own records, each apart: one that fails is said, and changes nothing to what Talentia did.
    let localError = null;
    const local = async (fn) => {
      try {
        await fn();
      } catch (err) {
        localError = err;
      }
    };
    // Under the send lock, on the lists read just before writing: a similar PO that appeared since the review opened,
    // or lists read only partly without the user's word, stop the send before anything is written.
    const guard = async ({ orders, complete }) => {
      const known = new Set(state.matches.map(dupKey));
      const unseen = findPossibleDuplicates(draft, { orders, history: await sendRecords(draft.id) }).filter((m) => !known.has(dupKey(m)));
      if (unseen.length) {
        throw new TalentiaError(ErrorKind.VALIDATION, t('res.dupAppearedText', { po: unseen.map((m) => (m.number ? t('g.po', { po: m.number }) : m.description)).join(', ') }), { code: 'duplicate_appeared' });
      }
      if (!complete && !state.ackIncomplete) throw new TalentiaError(ErrorKind.VALIDATION, t('rv.dupPartial'), { code: 'lists_incomplete' });
    };
    try {
      snap = snapshot(draft);
      fp = fingerprint(draft);
      await told.update({ phase: Phase.PREPARING, attemptAt: Date.now(), fingerprint: fp, draft: snap, link, poNumber: null, error: null, reason: null });
      renderProgress();
      // Exactly what this review shows: sent as is, or nothing is written when Talentia now has other values.
      const shown = supplierView();
      const reviewed = {
        references: draft.lines.map((l, i) => lineReference(l, draft, itemLabel(i))),
        supplier: { name: shown.name, address: shown.address },
        axes: (state.facts.department?.axes || draft.department?.axes || []).map((a) => a.code),
        // The requester this review showed (1.64.4): Talentia's form must open for them, whoever PO Boost is connected as now.
        requester: requester.shown.requester,
        poDate,
      };
      const res = await submitPurchaseOrder({ service, draft, journal: told, onStep: markStep, guard, lineCodesAcknowledged: unverified() && state.ackUnverified, reviewed });
      const entry = {
        id: 'h_' + Date.now().toString(36), draftId: draft.id, poNumber: res.poNumber, sentAt: Date.now(), draft: snap, fingerprint: fp,
        amount: res.order?.amount ?? total, status: res.order?.status ?? null, statusLabel: res.order?.statusLabel ?? '',
        phase: res.reason ? Phase.NEEDS_ATTENTION : Phase.DONE, reason: res.reason || null,
      };
      await local(() => addHistory(entry));
      state.sentRecord = entry;
      // Linked to the PO it was made from, as the user said (1.70): waits in this browser until each can hold the text.
      await linkSent(ctx, journal, link, draft.company, res.poNumber);
      if (!res.reason) {
        await local(() => ctx.deleteDraft(draft.id));
        await local(() => ctx.startNewDraft());
        state.finished = 'new';
        showSuccess(res);
      } else {
        state.finished = 'attention';
        showAttention(record);
      }
    } catch (err) {
      failRunningStep();
      const j = record;
      if (!j || j.phase === Phase.PREPARING || j.phase === Phase.REJECTED) {
        // Nothing was written: unlock the draft so it can be corrected and sent again.
        await local(() => journal.clear());
        state.finished = 'failed';
        showNothingCreated(err, j?.phase === Phase.REJECTED);
      } else {
        await linkSent(ctx, journal, link, draft.company, j.poNumber || err.poNumber);
        await local(() => addHistory({
          id: 'h_' + Date.now().toString(36), draftId: draft.id, poNumber: j.poNumber || err.poNumber || null, sentAt: Date.now(),
          draft: snap, fingerprint: fp, amount: total, status: null, statusLabel: '', phase: Phase.NEEDS_ATTENTION, reason: j.reason || 'after_header',
        }));
        state.finished = 'attention';
        showAttention(j, err);
      }
    } finally {
      ctx.sending = false;
      if (localError) toast(t('rv.localFailed', { error: errorText(localError) }), 'bad', 12000);
      // Files chosen with the PO still to send (attachAfterSend): the dialog stays until they are (1.67.0).
      modal.setDismissible(!attachBlock?.busy);
    }
  }

  // Result screens: `render` draws one and is kept so that a session change can redraw it (sign-in button, …).
  function showResult(render) {
    state.view = 'result';
    state.rerenderResult = render;
    render();
  }

  function resultView({ kind, title, text, extra = [], testId }) {
    return h('div', { class: 'result', 'data-testid': testId },
      h('div', { class: `big-icon ${kind}` }, icon(kind === 'ok' ? 'check' : kind === 'warn' ? 'alert' : 'x', { size: 30 })),
      h('h3', null, title), text ? h('p', null, text) : null, ...extra);
  }

  function openTalentia() {
    openExternal(`${ctx.config.baseUrl}/talentiafinance/`);
  }

  function showSuccess(res) {
    showResult(() => renderSuccess(res));
    // VDoc starts the approval the minute Talentia submits the PO: read it now to say who approves.
    ctx.vdoc?.refresh({ poNumbers: [String(res.poNumber)], force: true });
  }

  // The PO as Talentia confirmed it, or as far as PO Boost knows it (a later check gives status and amount only).
  function confirmedOrder(res) {
    if (res.order?.number) return res.order;
    return {
      number: String(res.poNumber), company: draft.company, status: String(res.order?.status ?? '8'), statusLabel: res.order?.statusLabel || '',
      amount: res.order?.amount ?? total, received: 0, mine: true, raw: {},
    };
  }

  // What happens to the PO next, step by step, from what is done to who it now waits for.
  function nextSteps(source) {
    const box = h('div', { class: 'res-next', 'data-testid': 'next-steps' });
    const connectBtn = ctx.connectVdoc ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'next-connect', onclick: busyClick(() => ctx.connectVdoc()) },
      icon('login', { size: 14 }), t('vd.connect')) : null;
    const render = () => {
      const life = lifeOf(ctx, source());
      const actions = connectBtn && life.note?.key === 'lc.note.vdocSignedOut' ? { approval: [connectBtn] } : {};
      box.replaceChildren(h('h4', null, t('res.nextTitle')), lifecycleTimeline(ctx, life, { actions, testId: 'next-timeline' }));
    };
    state.rerenderNext = render;
    render();
    return box;
  }

  function renderSuccess(res) {
    modal.setTitle('');
    const copyBtn = h('button', {
      type: 'button', class: 'btn ghost sm', title: t('res.copy'), 'aria-label': t('res.copy'), 'data-testid': 'copy-po-number',
      onclick: busyClick(async () => {
        try {
          await toClipboard((clip) => clip.writeText(String(res.poNumber)));
          toast(t('res.copied'));
        } catch {
          toast(t('g.copyFailed'), 'bad', 6000);
        }
      }),
    }, icon('copy', { size: 16 }));
    modal.setContent(resultView({
      kind: 'ok', testId: 'send-result', title: t('res.successTitle'), text: t('res.successText', { po: res.poNumber }),
      extra: [
        h('div', { class: 'po-number', 'data-testid': 'po-number' }, res.poNumber, copyBtn),
        h('div', { class: 'result-facts' },
          h('div', null, h('div', { class: 'k' }, t('res.status')), h('div', { class: 'v', 'data-testid': 'po-status' }, res.order?.statusLabel || '—')),
          h('div', null, h('div', { class: 'k' }, t('res.amount')), h('div', { class: 'v' }, displayMoney(res.order?.amount ?? total, lang)))),
        nextSteps(() => ({ order: confirmedOrder(res), sent: state.sentRecord })),
        attachAfterSend(res),
      ].filter(Boolean),
    }));
    modal.setFooter(footerButtons = [
      h('button', { type: 'button', class: 'btn', 'data-testid': 'open-talentia', onclick: openTalentia }, icon('external', { size: 16 }), t('res.openTalentia')),
      h('button', {
        type: 'button', class: 'btn', 'data-testid': 'use-again-after-send', onclick: () => {
          const copy = cloneAsNewDraft(draft, { copiedFrom: { kind: 'history', label: `PO ${res.poNumber}`, from: { company: String(draft.company || ''), number: String(res.poNumber) } } });
          state.finished = 'reuse';
          modal.close();
          onUseAgain?.(copy);
        },
      }, icon('copy', { size: 16 }), t('res.useAgain')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'new-po-after-send', onclick: () => modal.close() }, icon('plus', { size: 16 }), t('res.newPo')),
    ]);
    for (const button of footerButtons) button.disabled = !!attachBlock?.busy;
  }

  // Attachments, once the PO exists. Attaching needs the PO as Talentia lists it (its internal id). The files chosen
  // with it are attached at once (the user confirmed them in the review), here, the dialog staying open meanwhile;
  // without any, a way to the PO's attachments.
  let footerButtons = [];
  function attachAfterSend(res) {
    const chosen = files();
    if (chosen.length) ctx.pendingFiles.delete(draft.id);
    if (attachBlock) {
      return h('div', { class: 'res-files', 'data-testid': 'attach-chosen' }, h('h4', null, icon('paperclip', { size: 15 }), t('res.filesTitle')), attachBlock.el);
    }
    if (res.order?.id && chosen.length) {
      attachBlock = attachmentsBlock(ctx, res.order, {
        initialFiles: chosen,
        onBusy: (busy) => {
          modal.setDismissible(!busy);
          for (const button of footerButtons) button.disabled = busy;
        },
      });
      return h('div', { class: 'res-files', 'data-testid': 'attach-chosen' }, h('h4', null, icon('paperclip', { size: 15 }), t('res.filesTitle')), attachBlock.el);
    }
    if (chosen.length) {
      return h('div', { class: 'banner warn', 'data-testid': 'attach-chosen-later' }, icon('alert'),
        h('div', { class: 'grow' }, tn('res.filesLater', chosen.length, { po: res.poNumber, names: chosen.map((f) => shownName(f.name)).join(', ') })));
    }
    return res.order?.id ? h('div', { class: 'res-attach', 'data-testid': 'attach-after-send' }, icon('paperclip', { size: 18 }),
      h('div', { class: 'grow' }, h('b', null, t('res.attachTitle')), h('span', null, t('res.attachText'))),
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'add-attachments-after-send', onclick: () => openPoDetails(ctx, res.order, { focus: 'attachments' }) },
        icon('paperclip', { size: 14 }), t('res.attachGo'))) : null;
  }

  function showNothingCreated(err, rejected) {
    showResult(() => renderNothingCreated(err, rejected));
  }

  function renderNothingCreated(err, rejected) {
    // The words say what happened; the Sign in button only shows while the session is actually off.
    const sessionEnded = err?.kind === ErrorKind.SIGNED_OUT;
    const canSignIn = service.state.status !== 'connected' && ['signed_out', 'expired'].includes(service.state.status) && !ctx.signInFlow?.state;
    const duplicate = err?.code === 'duplicate_appeared';
    modal.setTitle('');
    modal.setContent(resultView({
      kind: 'bad', testId: 'send-result-error',
      title: duplicate ? t('res.dupAppearedTitle') : rejected ? t('res.rejectedTitle') : sessionEnded ? t('res.signedOutTitle') : t('res.errorTitle'),
      text: duplicate ? err.message : rejected ? t('res.rejectedText') : sessionEnded ? t('res.signedOutBefore') : t('res.errorBefore', { msg: errorText(err) }),
      extra: rejected && err?.message ? [h('div', { class: 'banner bad', style: { marginTop: '14px', textAlign: 'left' } }, icon('alert'), h('div', { class: 'grow' }, errorText(err)))] : [],
    }));
    modal.setFooter([
      canSignIn ? h('button', { type: 'button', class: 'btn', 'data-testid': 'result-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 16 }), t('s.signInAgain')) : null,
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'result-back', onclick: () => modal.close() }, t('res.back')),
    ]);
  }

  function showAttention(j, err) {
    showResult(() => renderAttention(j, err));
  }

  function renderAttention(j, err) {
    modal.setTitle('');
    const reason = t(`reason.${j?.reason || 'after_header'}`);
    const canSignIn = ['signed_out', 'expired'].includes(service.state.status) && !ctx.signInFlow?.state;
    // Where the send stopped, from PO Boost's own record: Talentia is checked with "Check again".
    const record = { poNumber: j?.poNumber || null, phase: Phase.NEEDS_ATTENTION, reason: j?.reason || 'after_header', sentAt: j?.headerSentAt || j?.attemptAt || Date.now(), draft };
    modal.setContent(resultView({
      kind: 'warn', testId: 'send-result-attention', title: t('res.attentionTitle'),
      text: j?.poNumber ? t('res.attentionWithPo', { po: j.poNumber, reason }) : t('res.attentionNoPo'),
      extra: [j?.poNumber ? h('div', { class: 'po-number', 'data-testid': 'po-number' }, j.poNumber) : null,
        err?.message ? h('p', { class: 'muted', style: { marginTop: '8px' } }, errorText(err)) : null,
        h('div', { class: 'res-next', 'data-testid': 'attention-steps' }, h('h4', null, t('res.whereStopped')),
          lifecycleTimeline(ctx, lifeOf(ctx, { sent: record }), { testId: 'attention-timeline' }))],
    }));
    modal.setFooter([
      canSignIn ? h('button', { type: 'button', class: 'btn', 'data-testid': 'result-signin', onclick: busyClick(() => ctx.signIn(), { quiet: true }) }, icon('login', { size: 16 }), t('s.signInAgain')) : null,
      h('button', { type: 'button', class: 'btn', 'data-testid': 'open-talentia', onclick: openTalentia }, icon('external', { size: 16 }), t('res.openTalentia')),
      h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'result-check-again', onclick: busyClick(async () => {
          const updated = await checkJournalStatus(ctx, draft);
          if (updated?.phase === Phase.DONE && (!updated.draft || draftSignature(updated.draft) === draftSignature(draft))) {
            await ctx.deleteDraft(draft.id);
            await ctx.startNewDraft();
            state.finished = 'new';
            showSuccess({ poNumber: updated.poNumber, order: { status: updated.status, statusLabel: updated.statusLabel, amount: updated.amount } });
          } else if (updated?.phase === Phase.DONE) {
            showAlreadySent(updated);
          } else {
            showAttention(updated);
          }
        }),
      }, icon('refresh', { size: 16 }), t('res.checkAgain')),
    ]);
  }

  function showAlreadySent(j) {
    state.finished = 'attention';
    showResult(() => renderAlreadySent(j));
  }

  function renderAlreadySent(j) {
    modal.setTitle('');
    modal.setContent(resultView({
      kind: 'warn', testId: 'send-result-already', title: t('res.alreadySentTitle'),
      text: t('res.alreadySentText', { po: j.poNumber || '—', status: j.statusLabel || j.status || '—' }),
      extra: [j.poNumber ? h('div', { class: 'po-number', 'data-testid': 'po-number' }, j.poNumber) : null],
    }));
    modal.setFooter([
      h('button', { type: 'button', class: 'btn', 'data-testid': 'open-talentia', onclick: openTalentia }, icon('external', { size: 16 }), t('res.openTalentia')),
      h('button', {
        type: 'button', class: 'btn primary', 'data-testid': 'result-make-copy', onclick: () => {
          const copy = cloneAsNewDraft(draft, { copiedFrom: { kind: 'draft', label: j.poNumber ? `PO ${j.poNumber}` : draft.description, ...(j.poNumber ? { from: { company: String(draft.company || ''), number: String(j.poNumber) } } : {}) } });
          state.finished = 'reuse';
          modal.close();
          onUseAgain?.(copy);
        },
      }, icon('copy', { size: 16 }), t('np.makeCopy')),
    ]);
  }

  // The budget lines this PO goes on (Budgets, an optional feature), and what is ordered on each with it: said when it comes
  // near what the line has, or over it, never blocking. Only the latest check is shown.
  let budgetCheck = 0;
  async function checkBudgets() {
    const check = ++budgetCheck;
    await ctx.budgets.ready;
    if (!ctx.budgets.active) return;
    const ledger = await store.get(store.KEYS.ledger, null);
    if (check !== budgetCheck) return;
    // Cost center and project: Talentia's axes 0 and 1 (a draft saved before 1.22 has them in that order, without `axis`).
    const axes = state.facts.department?.axes || draft.department?.axes || [];
    const axis = (n) => (axes.some((a) => a.axis != null) ? axes.find((a) => a.axis === n) : axes[n])?.code;
    const today = todayIso();
    state.budget = ctx.budgets.impact(ledger, {
      po: {
        supplierCode: draft.supplier?.code || '', supplier: draft.supplier?.label || '', department: draft.department?.code || '', costCenter: axis(0) || '', project: axis(1) || '',
        nature: draft.nature?.code || '', date: today, description: draft.description || '',
      },
      parts: draft.lines.map((l, i) => ({ reference: lineReference(l, draft, itemLabel(i)), label: l.description || '', amount: lineTotal(l.quantity, l.unitPrice), date: draft.realizationDate })),
    });
    if (state.view === 'review') renderReview();
  }

  function renderBudgetCheck() {
    const lines = state.budget?.lines || [];
    if (!lines.length) return null;
    const { money, pct, fyName } = budgetFormats(ctx);
    const watch = lines.filter((b) => b.level === 'over' || b.level === 'alert');
    const said = (b) => h('div', { 'data-testid': 'budget-impact-line', 'data-level': b.level },
      b.base > 0 ? t(b.level === 'over' ? 'rv.budgetOver' : 'rv.budget', { name: lineWords(b.line), fy: fyName(b.fy), pct: pct(b.share), used: money(b.after), amount: money(b.base), over: money(b.over) })
        : t('rv.budgetNone', { name: lineWords(b.line), fy: fyName(b.fy) }));
    return h('div', { class: `banner ${watch.some((b) => b.level === 'over') ? 'bad' : watch.length ? 'warn' : 'info'}`, style: { marginBottom: 0 }, 'data-testid': 'budget-impact' }, icon('target'),
      h('div', { class: 'grow' }, ...lines.map(said)));
  }

  renderReview();
  runDuplicateCheck();
  runPreflight();
  checkBudgets().catch(() => {});
  return modal;
}

// Talentia never said which PO a send created: the POs that could be it, for the user to tell (resolves with the one
// chosen, or null: none of them, or the dialog closed).
function chooseCreatedOrder(candidates) {
  const lang = getLanguage();
  return new Promise((resolve) => {
    let done = false;
    const finish = (order) => {
      if (done) return;
      done = true;
      resolve(order);
      m.close();
    };
    const m = openModal({
      title: t('res.candidatesTitle'), testId: 'candidates-modal', onClose: () => finish(null),
      content: h('div', null, h('p', { style: { marginTop: 0 } }, t('res.candidatesText')),
        h('ul', { class: 'plain-list candidates' }, ...candidates.slice(0, 6).map((o) => h('li', { 'data-testid': 'candidate', 'data-po': o.number },
          h('div', { class: 'grow' }, h('b', null, t('g.po', { po: o.number })), ' · ', o.description,
            h('div', { class: 'muted', style: { fontSize: '12.5px' } }, [displayMoney(o.amount, lang), o.statusLabel || o.status].filter(Boolean).join(' · '))),
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'candidate-confirm', onclick: () => finish(o) }, t('res.candidateIsMine')))))),
    });
    m.setFooter([h('button', { type: 'button', class: 'btn', 'data-testid': 'candidates-none', onclick: () => finish(null) }, t('res.candidatesNone'))]);
  });
}

// Re-reads Talentia for a draft whose send was interrupted or unconfirmed. Never unlocks the draft:
// without positive evidence it stays "needs attention" and the user decides (open Talentia, make a copy).
export async function checkJournalStatus(ctx, draft) {
  const service = ctx.service;
  const journal = store.journalFor(draft.id);
  const j = await journal.get();
  if (!j) return null;
  if (service.state.status !== 'connected') {
    toast(t('or.signInToSee'), 'info');
    return j;
  }
  try {
    const company = j.company || j.draft?.company || draft.company;
    const { orders, complete, receptionOk } = await service.freshOrders(company);
    let order = findCreatedOrder(orders, j);
    let allRead = complete && receptionOk !== false;
    // Received in full or closed since: in neither list, only in Talentia's "Tous" (1.93.1).
    if (!order && j.poNumber && service.state.receptions !== false) {
      let lists = [await service.readModeList('all', [company])];
      if (!lists[0].ok && lists[0].error?.kind === ErrorKind.PROTOCOL) {
        lists = await service.readTogether(async (held) => [await service.readModeList('received', [company], null, held), await service.readModeList('closed', [company], null, held)]);
      }
      order = findCreatedOrder(lists.flatMap((l) => l.orders), j);
      allRead = allRead && lists.every((l) => l.ok && l.complete);
    }
    const candidates = order ? [] : createdOrderCandidates(orders, j);
    if (candidates.length) {
      // Same supplier and description is no proof: the user tells which, if any, this send created.
      order = await chooseCreatedOrder(candidates);
      if (!order) {
        const updated = await journal.update({ phase: Phase.NEEDS_ATTENTION, reason: j.reason || 'header_unknown', checkedAt: Date.now() });
        toast(t('res.notConfirmedKeepLocked'), 'info', 9000);
        return updated;
      }
      await journal.update({ poNumber: order.number, confirmedBy: 'user', confirmedAt: Date.now() });
    }
    // A send already confirmed stays confirmed (1.93.1): its PO is only brought up to date.
    const sent = j.phase === Phase.DONE;
    if (!order) {
      if (!allRead) {
        toast(t('res.listsNotRead'), 'bad', 9000);
        return j;
      }
      if (sent) {
        toast(t('or.notFound', { po: j.poNumber || '—' }), 'info', 9000);
        return j;
      }
      const updated = await journal.update({ phase: Phase.NEEDS_ATTENTION, reason: j.reason || 'not_found', checkedAt: Date.now() });
      toast(t('res.notFoundKeepLocked'), 'bad', 9000);
      return updated;
    }
    const verdict = sent ? { phase: Phase.DONE, reason: null } : assessOrder(order, expectedCentsOf(j), { company, requester: j.requester });
    const updated = await journal.update({
      poNumber: order.number, status: order.status, statusLabel: order.statusLabel, amount: order.amount, verifiedAt: Date.now(),
      phase: verdict.phase, reason: verdict.reason,
    });
    await patchHistory(draft.id, { poNumber: order.number, status: order.status, statusLabel: order.statusLabel, amount: order.amount, phase: updated.phase, reason: updated.reason });
    await linkSent(ctx, journal, j.link, company, order.number);
    toast(t('g.poStatus', { po: order.number, status: order.statusLabel || order.status }), verdict.phase === Phase.DONE ? 'ok' : 'info', 6000);
    return updated;
  } catch (err) {
    toast(errorText(err), 'bad', 6000);
    return j;
  }
}
