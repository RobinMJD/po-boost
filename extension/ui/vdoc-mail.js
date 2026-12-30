// A PO's e-mail to its supplier, sent from VDoc by VDoc and prepared in PO Boost (1.101, lib/vdoc/mail.js): read what
// VDoc would send, let the user choose the contact and change the text, confirm, post once, and say what VDoc's order
// page shows. All text goes through textContent.
import { h, icon, debounce } from './dom.js';
import { openModal, busyClick, copyText, linkButton, toast } from './components.js';
import { otherUserButtons } from './approval.js';
import { connectVdoc, openPoPdf } from './po-pdf.js';
import { lifeOf, mailOffered, vdocActionUrl } from './lifecycle.js';
import { t, tn, errorText, getLanguage } from '../lib/i18n.js';
import { vdocMailSettings } from '../lib/vdoc/settings.js';
import { contactId, textOf, hasPoNumber } from '../lib/vdoc/mail.js';
import { keepCopy, keptCopy, dropCopy } from '../lib/session-copy.js';
import { foldText, wordsOf, hasWords } from '../lib/list-search.js';
import * as store from '../lib/store.js';

const draftKey = (docId) => `vdocMailDraft:${docId}`;
// The demo's drafts stay in its page, with the rest of what is done in it: never beside those of real POs.
const demoDrafts = new Map();
const inDemo = () => store.areaInUse() === 'memory';
const keepDraft = async (docId, value, who) => (inDemo() ? demoDrafts.set(docId, value) : keepCopy(draftKey(docId), value, who));
const keptDraft = async (docId, who) => (inDemo() ? demoDrafts.get(docId) || null : keptCopy(draftKey(docId), who));
const dropDraft = async (docId) => (inDemo() ? demoDrafts.delete(docId) : dropCopy(draftKey(docId)));
// The demo has no real person: its drafts and last contacts get a name of their own.
const owner = (ctx) => ctx.vdoc.owner?.()?.id || (inDemo() ? 'demo' : '');
const supplierKey = (ctx, order) => `${owner(ctx)}|${order.company || ''}|${order.supplierCode || order.supplierName || ''}`;

// A number may be used by several companies.
const queueKey = (order) => `${order.company || ''}|${order.number}`;
// Sent here since the page opened: not offered as the next one, whatever VDoc's list still says.
const sentNow = new Set();

// The other POs waiting for this user's e-mail.
export const mailQueue = (ctx, except) => (ctx.service.orders || []).filter((o) => queueKey(o) !== queueKey(except) && !sentNow.has(queueKey(o))
  && mailOffered(ctx, lifeOf(ctx, { order: o }), o));

const languageName = (code) => {
  try {
    return new Intl.DisplayNames([getLanguage()], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};

// An organization's message text (organization settings), with the PO's number, its company and VDoc's closing lines.
export function fillTemplate(template, { po, company, message }) {
  const signature = textOf(message).trim().split(/\n\s*\n/).pop() || '';
  return textOf(template).replace(/\{po\}/g, po).replace(/\{company\}/g, company).replace(/\{signature\}/g, signature).trim();
}

export const mailtoCopy = (subject, message) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(textOf(message).replace(/\n/g, '\r\n'))}`;

const fileLabel = (label) => (/devis/i.test(label) ? t('ms.files.quotes') : /commande/i.test(label) ? t('ms.files.order') : label);
const shortName = (name) => (name.length > 250 ? `${name.slice(0, 249)}…` : name);

function filesList(files) {
  const rows = (files || []).filter((f) => f.names.length);
  if (!rows.length) return h('p', { class: 'muted', 'data-testid': 'mail-nofiles' }, t('ms.files.none'));
  return h('ul', { class: 'mail-files', 'data-testid': 'mail-files' }, ...rows.map((f) => h('li', null, h('b', null, fileLabel(f.label)), `: ${f.names.map(shortName).join(', ')}`)));
}

const banner = (kind, content, testId) => h('div', { class: `banner ${kind}`, 'data-testid': testId || null },
  icon(kind === 'info' ? 'info' : kind === 'ok' ? 'check' : 'alert'), h('div', { class: 'grow' }, content));

const field = (id, label, control, ...more) => h('div', { class: 'field' }, h('label', { for: id }, label), control, ...more);

// What VDoc sent, or would send: the contact, subject, message and attachments.
function mailSummary({ contact, subject, message, files }) {
  return h('div', { class: 'mail-summary', 'data-testid': 'mail-summary' },
    h('dl', { class: 'mail-dl' },
      h('dt', null, t('ms.to')), h('dd', { 'data-testid': 'mail-sum-to' }, contact),
      h('dt', null, t('ms.subject')), h('dd', { 'data-testid': 'mail-sum-subject' }, subject),
      h('dt', null, t('ms.attachments')), h('dd', null, filesList(files))),
    h('div', { class: 'mail-text', tabindex: '0', role: 'region', 'aria-label': t('ms.message'), 'data-testid': 'mail-sum-message' }, textOf(message)));
}

// `view`: only shows the e-mail of a sent PO.
export function openMailDialog(ctx, order, { view = false } = {}) {
  const po = String(order.number);
  const company = order.company || '';
  let sending = false;
  let saveDraft = null;
  // Whose VDoc session and data read what is shown; null while nothing of them is.
  let who = null;
  const follow = () => {
    if (who && !sending && modal.open && (!ctx.vdocMail.same(who) || ctx.vdoc.stand() === 'other')) changedHands();
  };
  const modal = openModal({
    title: t(view ? 'ms.viewTitle' : 'ms.title', { po }), testId: 'mail-dialog',
    onClose: () => { saveDraft?.flush?.(); ctx.vdoc.removeEventListener?.('change', follow); },
  });
  modal.el.classList.add('mail-modal');
  ctx.vdoc.addEventListener?.('change', follow);

  const url = () => vdocActionUrl(ctx, lifeOf(ctx, { order }));
  const openLink = (href) => {
    const to = href || url();
    return to ? linkButton({ href: to, label: t('vd.openDoc'), cls: 'btn sm ghost', testId: 'mail-vdoc' }) : null;
  };
  const closeBtn = (label = t('g.close')) => h('button', { type: 'button', class: 'btn sm', 'data-testid': 'mail-close', onclick: () => modal.close() }, label);
  const againBtn = (label, run, testId = 'mail-again') => h('button', { type: 'button', class: 'btn sm primary', 'data-testid': testId, onclick: busyClick(run) }, icon('refresh', { size: 14 }), label);

  function show(state, content, footer) {
    if (!modal.open) return;
    saveDraft = null;
    const held = document.activeElement === document.body || modal.el.contains(document.activeElement);
    modal.el.dataset.state = state;
    modal.setContent(h('div', { class: 'mail-body', 'aria-live': 'polite' }, ...content));
    modal.setFooter(footer);
    // The control that had the focus is gone: it stays in the dialog, on its status, never on a button.
    if (held && !modal.el.contains(document.activeElement)) {
      const to = modal.el.querySelector('.mail-body > .mail-wait, .mail-body > .banner') || modal.el;
      to.tabIndex = -1;
      to.focus({ preventScroll: true });
    }
  }

  const waiting = (state, text, note) => {
    who = null;
    show(state, [
      h('div', { class: 'mail-wait', 'data-testid': 'mail-wait' }, h('span', { class: 'spinner' }), h('span', null, text)),
      note ? h('p', { class: 'muted' }, note) : null,
    ], [openLink(), state === 'sending' ? null : closeBtn(t('g.cancel'))]);
  };

  // VDoc's page not yet showing it: read again after a moment (lib/vdoc/mail.js).
  const checking = (state, note) => () => waiting(state, t('ms.checking'), note);

  // What was shown belongs to another VDoc session or other data now: none of it is kept on screen.
  function changedHands() {
    who = null;
    saveDraft?.cancel?.();
    show('who-changed', [banner('warn', t('ms.whoChanged'), 'mail-problem')], [openLink(), againBtn(t('ms.tryAgain'), view ? viewSent : load), closeBtn()]);
  }

  async function load() {
    waiting('loading', t('ms.reading'), t('ms.openNote'));
    const prefer = (await store.get(store.KEYS.vdocContacts, {}).catch(() => ({})))?.[supplierKey(ctx, order)] || '';
    const res = await ctx.vdocMail.load(po, { company, prefer, onCheck: checking('loading') }).catch((err) => ({ status: 'error', message: errorText(err) }));
    if (res.settled && ctx.vdocMail.isOwn(res.who)) return afterSent(res, null, res.who);
    if (!modal.open) return;
    if (res.status === 'ready') await showForm(res);
    else showOther(res);
  }

  async function viewSent() {
    waiting('loading', t('ms.readingSent'));
    const res = await ctx.vdocMail.viewSent(po, { company }).catch((err) => ({ status: 'error', message: errorText(err) }));
    // Read for the first time since a send that could not be told; any other e-mail viewed leaves the draft as it is.
    if (res.settled && ctx.vdocMail.isOwn(res.who)) return afterSent(res, null, res.who);
    if (!modal.open) return;
    if (res.status === 'sent') showSent(res);
    else if (res.status === 'not_sent_yet') show('not-sent-yet', [banner('info', t('ms.notSentYet'))], [openLink(res.url), closeBtn()]);
    else showOther(res, { viewing: true });
  }

  // Signed out: the usual VDoc sign-in, then the same step again (never a send).
  const connectThen = async (then) => {
    const ok = await connectVdoc(ctx);
    if (ok) await then();
    else if (ok === null) toast(t('vd.pdfNeed'), 'bad', 9000);
  };
  const connectBtn = (then) => h('button', {
    type: 'button', class: 'btn sm primary', 'data-testid': 'mail-connect', onclick: busyClick(() => connectThen(then)),
  }, icon('login', { size: 14 }), t('vd.connect'));

  function showOther(res, { afterSend = false, viewing = false } = {}) {
    who = null;
    const again = viewing ? viewSent : load;
    // Another send is there, or under way: "Nothing was sent" would say otherwise.
    const nothing = afterSend && !['busy', 'already_sent'].includes(res.status) ? `${t('ms.nothingSent')} ` : '';
    const link = openLink(res.url);
    const problem = (text, buttons = [], state = res.status) => show(state, [banner('warn', `${nothing}${text}`, 'mail-problem')], [link, ...buttons, closeBtn()]);
    switch (res.status) {
      case 'sent': return showSent(res);
      case 'unknown': case 'uncertain': return showUncertain(res);
      case 'busy': return problem(t('ms.busy'), [againBtn(t('or.check'), () => checkState(res))]);
      case 'sent_elsewhere': return show('sent-elsewhere', [banner('info', t('ms.sentElsewhere'), 'mail-problem')], [link, againBtn(t('ms.view'), viewSent, 'mail-view'), closeBtn()]);
      // VDoc's history shows a send while it still waits for the e-mail: never offered again from here.
      case 'already_sent': return problem(t('ms.alreadySent'));
      case 'files_unreadable': return problem(t('ms.filesUnreadable'));
      case 'who_changed': return problem(t('ms.whoChanged'), [againBtn(t('ms.tryAgain'), again)]);
      case 'changed': return problem(t(`ms.changed.${res.what}`), [againBtn(t('ms.showAgain'), load)]);
      case 'signed_out': return problem(t('ms.signedOut'), [ctx.vdocConnect ? connectBtn(again) : againBtn(t('ms.tryAgain'), again)]);
      // "This is me" confirms the name this answer gave, then the same step again (never a send).
      case 'other_user': return problem(t('ms.otherUser', { user: res.otherUser?.user || ctx.vdoc.state.user || '' }), [
        ...(ctx.vdocConnect ? otherUserButtons(ctx, res, { connect: () => connectThen(again), stale: again, done: again }) : []), againBtn(t('ms.tryAgain'), again)]);
      case 'unknown_user': return problem(t('ms.unknownUser'), [againBtn(t('ms.tryAgain'), again)]);
      case 'no_task': case 'not_mail_step': return problem(t('ms.noTask'), [againBtn(t('ms.tryAgain'), again)]);
      case 'no_contact': return problem(t('ms.noContact'), [againBtn(t('ms.tryAgain'), again)]);
      case 'not_found': return problem(t('ms.notFound'), [againBtn(t('ms.tryAgain'), again)]);
      case 'disabled': return problem(t('ms.disabled'));
      default: return problem(res.i18n || res.message ? errorText(res) : t('ms.failed'), [againBtn(t('ms.tryAgain'), again)], 'error');
    }
  }

  async function checkState(res) {
    checking('checking')();
    const got = await ctx.vdocMail.check(po, { company, docId: res.docId || ready?.docId }).catch((err) => ({ status: 'error', message: errorText(err) }));
    if (!modal.open && !got.settled) return;
    if (got.status !== 'sent') showOther(got);
    // Read for somebody who is no longer there: nothing of it is shown or kept, and it stays to be checked.
    else if (!ctx.vdocMail.isOwn(got.who)) showUncertain({ ...res, changed: true });
    else await afterSent(got, null, got.who);
  }

  function showUncertain(res) {
    show('uncertain', [
      banner('warn', t('ms.uncertain'), 'mail-problem'),
      res.changed ? h('p', { 'data-testid': 'mail-changed-hands' }, res.otherUser?.user ? t('ms.otherUser', { user: res.otherUser.user }) : t('ms.uncertainChanged')) : null,
      h('p', null, t('ms.uncertainHow')),
    ], [openLink(res.url), againBtn(t('or.check'), () => checkState(res), 'mail-check'), closeBtn()]);
  }

  // `res.sent`: what VDoc's page shows. Without it, `posted` is shown, said to be what the user submitted. `by`: who read
  // it, checked again as it is shown.
  function showSent(res, posted = null, by = res.who) {
    if (!ctx.vdocMail.isOwn(by)) return changedHands();
    const { sent } = res;
    const shown = sent || posted;
    const queue = view ? [] : mailQueue(ctx, order);
    const next = queue[0];
    who = shown ? by : null;
    return show('sent', [
      banner('ok', t(posted ? 'ms.sentNow' : 'ms.sentShown'), 'mail-ok'),
      posted && sent?.subject && sent.subject !== posted.subject ? banner('warn', t('ms.otherSubject', { subject: sent.subject }), 'mail-other-subject') : null,
      !sent && posted ? h('p', { 'data-testid': 'mail-submitted' }, t('ms.submitted')) : null,
      !shown ? h('p', { class: 'muted' }, t('ms.sentNoDetails')) : null,
      shown ? mailSummary(shown) : null,
    ], [
      openLink(res.url),
      sent ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'mail-copy-sent', onclick: () => copyText(textOf(sent.message), t('ms.copied')) }, icon('copy', { size: 14 }), t('ms.copy')) : null,
      sent ? linkButton({ href: mailtoCopy(sent.subject, sent.message), label: t('ms.emailMe'), iconName: 'send', title: t('ms.emailMeTip'), testId: 'mail-me' }) : null,
      next ? h('button', {
        type: 'button', class: 'btn sm primary', 'data-testid': 'mail-next',
        onclick: () => { modal.close(); openMailDialog(ctx, next); },
      }, tn('ms.next', queue.length, { n: queue.length })) : null,
      closeBtn(),
    ]);
  }

  let ready = null;
  // `edits`: what was typed, when coming back from the confirmation. `res` keeps VDoc's own text of the contact chosen
  // last (`textFor`), and those of the others read (`texts`).
  async function showForm(res, edits = null) {
    ready = res;
    res.texts ||= new Map([[res.textFor, { status: 'ready', subject: res.subject, message: res.message, files: res.files }]]);
    const kept = edits || (owner(ctx) ? await keptDraft(res.docId, owner(ctx)).catch(() => null) : null);
    if (!modal.open) return;
    if (!ctx.vdocMail.same(res.who)) return changedHands();
    who = res.who;
    const listed = (raw) => res.contacts.find((c) => contactId(c.raw) === contactId(raw));
    let contact = (kept?.contact && listed(kept.contact)) || res.contacts.find((c) => c.key === res.chosen) || null;
    // VDoc's text the fields are compared with: a draft for another contact keeps the one it was written over.
    let base = !edits && kept?.baseMessage !== undefined && contact && contact.key !== res.textFor
      ? { subject: kept.baseSubject, message: kept.baseMessage } : { subject: res.subject, message: res.message };
    const differs = (a, b) => a.subject !== b.subject || textOf(a.message) !== textOf(b.message);

    const subject = h('input', { type: 'text', class: 'input', id: 'mail-subject', 'data-testid': 'mail-subject', maxlength: '250', autocomplete: 'off' });
    const message = h('textarea', { class: 'textarea', id: 'mail-message', 'data-testid': 'mail-message', rows: '12' });
    subject.value = kept?.subject ?? res.subject;
    message.value = kept?.message ?? res.message;
    const fields = () => ({ subject: subject.value, message: message.value });
    const hasDraft = !edits && !!kept && (differs(fields(), base) || (!!kept.contact && kept.contact !== res.contacts.find((c) => c.key === res.chosen)?.raw));

    const subjectNote = h('span', { class: 'help', 'data-testid': 'mail-subject-note', hidden: true }, t('ms.subjectChanged'));
    const textNote = h('span', { class: 'help', 'data-testid': 'mail-text-note', role: 'status', hidden: true });
    const filesBox = h('div', null, filesList(res.files));
    const warnings = h('div', { class: 'mail-warnings', 'data-testid': 'mail-warnings' });
    const review = h('button', { type: 'button', class: 'btn sm primary', 'data-testid': 'mail-review', onclick: () => confirm() }, t('ms.review'));

    const snapshot = () => ({
      contact: contact?.raw || '', subject: subject.value, message: textOf(message.value), baseSubject: base.subject, baseMessage: base.message,
    });
    const store_ = () => {
      if (!owner(ctx) || !ctx.vdocMail.same(res.who)) return;
      const value = snapshot();
      const chosen = res.contacts.find((c) => c.key === res.chosen)?.raw || '';
      if (!differs(value, base) && (!value.contact || value.contact === chosen)) dropDraft(res.docId).catch(() => {});
      else keepDraft(res.docId, value, owner(ctx)).catch(() => {});
    };
    const later = debounce(store_, 300);

    const warned = () => {
      const list = [];
      const text = `${subject.value}\n${message.value}`;
      if (!subject.value.trim()) list.push(t('ms.warn.noSubject'));
      if (!message.value.trim()) list.push(t('ms.warn.noMessage'));
      else if (!hasPoNumber(text, po)) list.push(t('ms.warn.noPo', { po }));
      if (contact && contact.people > 1) list.push(t('ms.warn.people', { n: contact.people }));
      return list;
    };
    // The chosen contact's text is read before the e-mail can be reviewed.
    const read = () => !!contact && contact.key === res.textFor;
    function update() {
      subjectNote.hidden = subject.value === base.subject;
      warnings.replaceChildren(...warned().map((text) => banner('warn', text)));
      review.disabled = !read() || !subject.value.trim() || !message.value.trim();
      review.title = contact ? '' : t('ms.pickFirst');
    }
    const edited = () => { update(); later(); };
    subject.addEventListener('input', edited);
    message.addEventListener('input', edited);

    // VDoc's text for `c`: it replaces an unchanged one; a changed one stays, and the difference is said.
    async function take(c) {
      contact = c;
      textNote.hidden = read();
      if (read()) return edited();
      textNote.textContent = t('ms.textReading');
      edited();
      let got = res.texts.get(c.key);
      if (!got) {
        got = await ctx.vdocMail.contactText(res, c).catch((err) => ({ status: 'error', message: errorText(err), url: res.url }));
        if (got.status === 'ready') res.texts.set(c.key, got);
      }
      if (contact !== c || !modal.open || !message.isConnected) return undefined;
      if (!ctx.vdocMail.same(res.who)) return changedHands();
      if (got.status !== 'ready') { later.flush(); return showOther(got); }
      const own = differs(fields(), base);
      const other = differs(got, base);
      if (!own) {
        subject.value = got.subject;
        message.value = got.message;
      }
      base = { subject: got.subject, message: got.message };
      Object.assign(res, base, { files: got.files, textFor: c.key });
      filesBox.replaceChildren(filesList(res.files));
      textNote.textContent = t('ms.textDiffers');
      textNote.hidden = !(own && other);
      return edited();
    }

    const restore = h('button', {
      type: 'button', class: 'btn sm', 'data-testid': 'mail-restore',
      onclick: () => { subject.value = base.subject; message.value = base.message; draftNote?.remove(); textNote.hidden = read(); edited(); message.focus(); },
    }, icon('refresh', { size: 14 }), t('ms.restore'));
    const draftNote = hasDraft ? banner('info', kept.baseMessage !== textOf(base.message) && kept.baseMessage !== base.message ? t('ms.draftBackChanged') : t('ms.draftBack'), 'mail-draft') : null;

    const { translation, templates = [] } = vdocMailSettings();
    const companyLabel = res.companyName || company;
    const templateButtons = templates.map((tpl) => h('button', {
      type: 'button', class: 'btn sm', 'data-testid': `mail-template-${tpl.lang}`,
      onclick: () => { message.value = fillTemplate(tpl.message, { po, company: companyLabel, message: base.message }); edited(); message.focus(); },
    }, t('ms.useLanguage', { language: languageName(tpl.lang) })));

    show('form', [
      banner('info', t('ms.direct'), 'mail-direct'),
      draftNote,
      contactPicker(res.contacts, contact, res.preferred ? res.contacts.find((c) => c.key === res.chosen)?.raw || '' : '', take),
      field('mail-subject', t('ms.subject'), subject, subjectNote),
      field('mail-message', t('ms.message'), message,
        textNote,
        h('div', { class: 'mail-tools' }, restore,
          h('button', { type: 'button', class: 'btn sm', 'data-testid': 'mail-copy', onclick: () => copyText(textOf(message.value), t('ms.copied')) }, icon('copy', { size: 14 }), t('ms.copy')),
          ...templateButtons),
        h('span', { class: 'help', 'data-testid': 'mail-translate' }, t('ms.translate'), ' ',
          translation ? linkButton({ href: translation.url, label: translation.name, cls: 'link-btn', testId: 'mail-translate-link' }) : null)),
      h('div', { class: 'field' }, h('span', { class: 'label' }, t('ms.attachments')), filesBox,
        h('div', { class: 'mail-tools' },
          res.pdfUrl ? linkButton({ href: res.pdfUrl, label: t('ms.viewPdf'), iconName: 'file', testId: 'mail-pdf' })
            : h('button', { type: 'button', class: 'btn sm', 'data-testid': 'mail-pdf', onclick: busyClick(() => openPoPdf(ctx, order)) }, icon('file', { size: 14 }), t('ms.viewPdf'))),
        h('span', { class: 'help' }, t('ms.quotesInVdoc'))),
      warnings,
    ], [openLink(res.url), closeBtn(t('g.cancel')), review]);
    saveDraft = later;
    update();
    if (contact) {
      message.focus();
      if (!read()) take(contact);
    }

    function confirm() {
      if (review.disabled) return;
      store_();
      showConfirm({ contact, subject: subject.value, message: textOf(message.value) }, warned(), res);
    }
  }

  function showConfirm(mail, warnings, res) {
    const openedAt = Date.now();
    const send = h('button', {
      type: 'button', class: 'btn sm primary', 'data-testid': 'mail-send', disabled: true,
      onclick: (e) => { if (e.detail <= 1) doSend(mail, res); },
    }, icon('send', { size: 14 }), t('ms.send'));
    const back = h('button', {
      type: 'button', class: 'btn sm', 'data-testid': 'mail-back',
      onclick: () => showForm(res, { contact: mail.contact.raw, subject: mail.subject, message: mail.message }),
    }, t('ms.back'));
    show('confirm', [
      h('p', { class: 'mail-ask' }, t('ms.confirm')),
      h('div', { class: 'mail-recipients', 'data-testid': 'mail-recipients' },
        h('b', null, mail.contact.name), mail.contact.emails.length ? h('ul', null, ...mail.contact.emails.map((e) => h('li', null, e))) : null),
      banner('info', t('ms.direct'), 'mail-direct'),
      ...warnings.map((text) => banner('warn', text)),
      mailSummary({ contact: mail.contact.raw, subject: mail.subject, message: mail.message, files: res.files }),
    ], [openLink(res.url), back, send]);
    back.focus();
    // A double click on "Review and send" does not send.
    setTimeout(() => { send.disabled = false; }, Math.max(0, 600 - (Date.now() - openedAt)));
  }

  async function doSend(mail, res) {
    if (sending) return;
    sending = true;
    const stay = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', stay);
    modal.setDismissible(false);
    waiting('sending', t('ms.sending'), t('ms.sendingNote'));
    let result;
    try {
      result = await ctx.vdocMail.send({ ...res, contact: mail.contact, subject: mail.subject, message: mail.message, base: { subject: res.subject, message: res.message } },
        { onCheck: checking('sending', t('ms.sendingNote')) });
    } catch (err) {
      const marker = await ctx.vdocMail.marks.get(res.docId).catch(() => true);
      result = marker ? { status: 'unknown', docId: res.docId, url: res.url } : { status: 'error', message: errorText(err), url: res.url };
    } finally {
      sending = false;
      window.removeEventListener('beforeunload', stay);
      modal.setDismissible(true);
    }
    result = { docId: res.docId, ...result };
    if (result.status === 'sent') return afterSent(result, { contact: mail.contact.raw, subject: mail.subject, message: mail.message, files: res.files }, res.who, mail.contact.raw);
    if (!modal.open) {
      const said = { unknown: 'ms.uncertain', busy: 'ms.busy', sent_elsewhere: 'ms.sentElsewhere', already_sent: 'ms.alreadySent' }[result.status];
      return toast(t(said || 'ms.nothingSent'), 'bad', 12000);
    }
    return showOther(result, { afterSend: true });
  }

  // VDoc's page shows it sent: the draft goes, the contact is remembered for the supplier and the lists read it again.
  // `by`: who read it; nothing of it is shown, dropped or remembered for anyone else.
  async function afterSent(result, posted, by, raw = '') {
    const own = () => ctx.vdocMail.isOwn(by);
    if (own()) {
      sentNow.add(queueKey(order));
      const key = supplierKey(ctx, order);
      if (result.docId) await dropDraft(result.docId).catch(() => {});
      if (raw && own()) await store.update(store.KEYS.vdocContacts, (all) => ({ ...all, [key]: raw }), {}).catch(() => {});
      if (own()) ctx.vdoc.details(po, { company }).catch(() => {});
    }
    if (!modal.open || !own()) toast(t('ms.sentNow'));
    return modal.open ? showSent(result, posted, by) : undefined;
  }

  if (view) viewSent();
  else load();
  return modal;
}

let pickerSeq = 0;

// VDoc's supplier contacts, one radio each, found by any words typed. `last`: the entry used last for this supplier.
function contactPicker(contacts, chosen, last, onPick) {
  const name = `mail-contact-${++pickerSeq}`;
  const rows = contacts.map((c) => {
    const radio = h('input', { type: 'radio', name, value: c.key, checked: c === chosen, onchange: () => onPick(c) });
    const row = h('label', { class: 'mail-contact', 'data-testid': 'mail-contact' }, radio,
      h('span', { class: 'who' }, h('b', null, c.name || c.raw), c.emails.length ? h('span', { class: 'muted' }, c.emails.join(', ')) : null),
      c.people > 1 ? h('span', { class: 'chip warn' }, t('ms.people', { n: c.people })) : null,
      last && c.raw === last ? h('span', { class: 'chip' }, t('ms.lastUsed')) : null);
    return { row, radio, text: foldText(c.raw) };
  });
  const none = h('p', { class: 'muted', hidden: true }, t('ms.noMatch'));
  const list = h('div', { class: 'mail-contacts', role: 'radiogroup', 'aria-label': t('ms.to'), 'data-testid': 'mail-contacts' }, ...rows.map((r) => r.row), none);
  const search = h('input', { type: 'search', class: 'input', 'aria-label': t('ms.searchContacts'), placeholder: t('ms.searchContacts'), 'data-testid': 'mail-search', hidden: contacts.length < 6 });
  search.addEventListener('input', () => {
    const words = wordsOf(search.value);
    let shown = 0;
    for (const r of rows) {
      r.row.hidden = !hasWords(r.text, words) && !r.radio.checked;
      if (!r.row.hidden) shown += 1;
    }
    none.hidden = shown > 0;
  });
  return h('div', { class: 'field' }, h('span', { class: 'label' }, t('ms.to')), search, list, h('span', { class: 'help' }, t('ms.addContact')));
}
