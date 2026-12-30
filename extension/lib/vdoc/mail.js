// The e-mail of a purchase order to its supplier, sent from VDoc by VDoc: PO Boost posts VDoc's own e-mail step, the way
// VDoc's page does. Two jobs, each in VDoc's turn (queue.js): `load`, to show what would be sent, and `send`, which
// starts again from VDoc's page and posts once what the user confirmed. A send is never posted twice: a marker is kept
// from just before the post until VDoc's order page says what happened (settle, its reads each in its own turn).
import { parseVdocDocument, parseVdocTasks } from './parse.js';
import { parseVdocMailForm, parseVdocMailSent, mailPost, mailScreens } from './mail-parse.js';
import { companyCode } from './service.js';
import { inTurn } from './queue.js';
import { fold, isFinalVdocState, isMailVdocStage, vdocDocumentPath, vdocListPath, vdocMailSettings, vdocTasksBlock } from './settings.js';
import { vdocLabel as L } from './labels.js';
import { TalentiaError, ErrorKind } from '../talentia/http.js';

export const MAIL_LOCK = 'po-boost-mail:';
// A send VDoc never answered may still be under way there: it is not called unsent before this long.
export const UNSURE_MS = 5 * 60 * 1000;
// VDoc's order page may be late: a send it just answered is read again after these waits before it is called unsent.
export const RECHECK_MS = Object.freeze([3000, 8000]);
const PREPARE_MS = 60000;
const SEND_MS = 90000;
const XML = 'application/xml, text/xml, */*; q=0.01';

export const textOf = (s) => String(s ?? '').replace(/\r\n?/g, '\n');
// Two spellings of one contact entry.
export const contactId = (raw) => String(raw ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

const stop = (status, extra = {}) => Object.assign(new Error(status), { stop: { status, ...extra } });
const sameFiles = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isPage = (doc, po, company) => {
  if (!doc?.ok || doc.poNumber !== po) return false;
  const [theirs, mine] = [companyCode(doc.details?.company), companyCode(company)];
  return !(theirs && mine && theirs !== mine);
};
const sends = (doc) => (doc.history || []).filter((h) => fold(h.decision).includes(fold(L('mail.send')))).length;

export class VdocMail {
  // `marks`: { get(docId), set(docId, marker or null) }, kept on this device (lib/store.js).
  constructor({ vdoc, marks, locks = () => globalThis.navigator?.locks, now = () => Date.now(), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.vdoc = vdoc;
    this.marks = marks;
    this.locks = locks;
    this.now = now;
    this.pause = pause;
  }

  get offered() {
    return !!this.vdoc?.enabled && !vdocMailSettings().inVdocOnly && !!vdocTasksBlock() && !!L('mail.send');
  }

  async sending(docId) {
    const held = (await this.locks()?.query?.())?.held || [];
    return held.some((l) => l.name === `${MAIL_LOCK}${docId}`);
  }

  // The PO's page, or what stands in the way ({ status, message?, i18n? }).
  async find(poNumber, company) {
    if (!this.offered) return { status: 'disabled' };
    const found = await this.vdoc.details(poNumber, { company });
    if (!found.found) return found.status === 'ok' ? { status: 'not_found' } : found;
    return { ...found, status: 'found' };
  }

  // What would be sent, read from VDoc's e-mail step, which is opened first when it is not yet (VDoc then shows the PO
  // as waiting to be sent by e-mail: nothing is sent). `prefer`: the contact entry last used for this supplier.
  //   { status: 'ready', docId, activity, url, pdfUrl, subject, message, contacts, chosen, preferred, files }
  //   | { status: 'sent', sent, url } | { status: 'uncertain', docId, url, until } | { status: 'busy' }
  //   | { status: 'no_task' | 'no_contact' | 'not_found' | 'signed_out' | 'other_user' | … }
  async load(poNumber, { company = '', prefer = '', onCheck } = {}) {
    const po = String(poNumber);
    const found = await this.find(po, company);
    if (found.status !== 'found') return found;
    const { docId, url, pdfUrl } = found;
    if (await this.sending(docId)) return { status: 'busy', docId, url };
    const marker = await this.marks.get(docId);
    if (marker) {
      const settled = await this.check(po, { company, docId, onCheck });
      if (settled.status !== 'not_sent') return settled;
    } else if (isFinalVdocState(found.doc.state)) {
      return this.viewSent(po, { company, docId });
    }
    const ready = await this.job(url, async () => {
      const task = parseVdocTasks(await this.vdoc.readPage(vdocListPath(), { block: vdocTasksBlock() }, 'VDoc tasks', { has: (html) => parseVdocTasks(html).ok }));
      if (!task.ok) throw stop('unavailable');
      const activity = task.tasks.find((t) => t.docId === docId)?.activityId;
      if (!activity) throw stop(isMailVdocStage(found.doc) ? 'no_task' : 'not_mail_step');
      let { screen, doc } = await this.open(po, company, docId, activity);
      const contacts = screen.mail.contact.options;
      if (!contacts.length) throw stop('no_contact');
      const current = contacts.find((c) => c.key === screen.mail.contact.key);
      const last = prefer ? contacts.find((c) => contactId(c.raw) === contactId(prefer)) : null;
      const chosen = last || current || null;
      // VDoc writes the message once a contact is chosen.
      const pick = chosen || contacts.find((c) => c.people === 1 && c.emails.length === 1) || contacts[0];
      if (!screen.mail.message.value || pick.key !== screen.mail.contact.key) ({ screen, doc } = await this.choose(po, company, screen, pick));
      return {
        status: 'ready', po, company, docId, activity, url, pdfUrl, user: this.vdoc.state.user, state: doc.state,
        // "999001 - ACME": the organization's message texts name the company.
        companyName: String(doc.details?.company || '').split(' - ').slice(1).join(' - ').trim(),
        subject: screen.mail.subject.value, message: textOf(screen.mail.message.value),
        contacts: screen.mail.contact.options, chosen: chosen?.key || '', preferred: !!last, files: screen.mail.files,
      };
    });
    // An earlier try that VDoc's order page shows did not send.
    return marker && ready.status === 'ready' ? { ...ready, lastNotSent: true } : ready;
  }

  // VDoc's e-mail step for the user's task, prepared first when it is not yet.
  async open(po, company, docId, activity) {
    const html = await this.vdoc.readPage(vdocDocumentPath(docId), { activity }, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok });
    const doc = parseVdocDocument(html);
    this.verifyPage(doc, po, company);
    let screen = parseVdocMailForm(html);
    if (screen?.send && screen.mail) return { screen, doc };
    if (!screen?.prepare) throw stop('unexpected');
    const answer = await this.post(screen, { wid: screen.prepare }, 'VDoc e-mail step', PREPARE_MS);
    const next = parseVdocDocument(mailScreens(answer));
    this.verifyPage(next, po, company);
    screen = parseVdocMailForm(answer);
    if (!screen?.send || !screen.mail) throw stop('unexpected');
    return { screen, doc: next };
  }

  verifyPage(doc, po, company) {
    if (!isPage(doc, po, company)) throw stop('unexpected');
    if (isFinalVdocState(doc.state)) throw stop('sent_elsewhere');
    const stand = this.vdoc.stand();
    if (stand === 'other') throw stop('other_user', { otherUser: { user: this.vdoc.state.user, session: this.vdoc.session } });
    if (stand !== 'mine') throw stop('unknown_user');
  }

  async choose(po, company, screen, contact) {
    const { textName, keyName } = screen.mail.contact;
    const answer = await this.post(screen, { values: { [textName]: contact.raw, [keyName]: contact.key } }, 'VDoc contact', PREPARE_MS);
    const doc = parseVdocDocument(mailScreens(answer));
    this.verifyPage(doc, po, company);
    const next = parseVdocMailForm(answer);
    // VDoc leaves the contact empty for one it does not list, without an error.
    if (!next?.send || !next.mail || next.mail.contact.key !== contact.key || !next.mail.message.value) throw stop('no_contact');
    return { screen: next, doc };
  }

  post(screen, options, label, timeoutMs) {
    return this.vdoc.answer('/vdoc/navigation', { method: 'POST', form: mailPost(screen, options), ajax: true, accept: XML, timeoutMs, write: true }, label);
  }

  // Runs `work` in VDoc's turn; a failure says what stands in the way. `own`: what was read is shown only while VDoc's
  // session is still the one that read it. A send is told as its own order page says, whatever happened to the session.
  async job(url, work, { own = true } = {}) {
    await this.vdoc.ready();
    const { session } = this.vdoc;
    try {
      const result = await inTurn(work, { first: true });
      if (own && !this.vdoc.isStill(session)) throw stop('signed_out');
      return result;
    } catch (err) {
      return { url, ...(err.stop || this.vdoc.failure(err)) };
    }
  }

  // Sends what the user confirmed, once: `draft` as load() gave it, plus { contact, subject, message, base: { subject,
  // message } (VDoc's own texts the user saw) }.
  //   { status: 'sent', sent, url } | { status: 'not_sent' } | { status: 'unknown', until } | { status: 'changed', what }
  //   | { status: 'sent_elsewhere' | 'busy' | 'signed_out' | … } (nothing posted)
  // `onCheck`: told when VDoc's page is read again after a wait.
  async send(draft, { onCheck } = {}) {
    const { po, company, docId, url } = draft;
    const locks = this.locks();
    if (!this.offered || !locks) return { status: 'disabled', url };
    return locks.request(`${MAIL_LOCK}${docId}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return { status: 'busy', url };
      if (await this.marks.get(docId)) return { status: 'unknown', url };
      const posted = await this.job(url, () => this.postSend(draft), { own: false });
      if (!posted.marker) return posted;
      return { url, ...await this.settle(po, company, docId, posted.marker, onCheck) };
    });
  }

  async postSend({ po, company, docId, activity, url, contact, subject, message, base, files, user }) {
    let { screen, doc } = await this.open(po, company, docId, activity);
    if (this.vdoc.state.user !== user) throw stop('changed', { what: 'user' });
    const listed = screen.mail.contact.options.find((c) => contactId(c.raw) === contactId(contact.raw));
    if (!listed) throw stop('changed', { what: 'contact' });
    if (!screen.mail.message.value || screen.mail.contact.key !== listed.key) ({ screen, doc } = await this.choose(po, company, screen, listed));
    if (screen.mail.subject.value !== base.subject || textOf(screen.mail.message.value) !== textOf(base.message)) throw stop('changed', { what: 'text' });
    if (!sameFiles(screen.mail.files, files)) throw stop('changed', { what: 'files' });
    const before = sends(doc);
    const { contact: field } = screen.mail;
    const values = { [field.textName]: listed.raw, [field.keyName]: listed.key, [screen.mail.subject.name]: subject, [screen.mail.message.name]: message };
    const at = this.now();
    await this.marks.set(docId, { at, answered: false, before });
    let answered = false;
    try {
      answered = /<ajax-response\b/i.test(await this.post(screen, { wid: screen.send, values }, 'VDoc send e-mail', SEND_MS));
    } catch (err) {
      if (err?.notSent) {
        await this.marks.set(docId, null);
        throw err;
      }
    }
    if (answered) await this.marks.set(docId, { at, answered, before }).catch(() => {});
    return { marker: { at, answered, before } };
  }

  // What VDoc's order page says happened to a send: it is the only proof, VDoc answers the same when it did not send.
  // It is called unsent only when the PO's task is still the user's too, and for a send just answered, after more reads,
  // as the page may be late. Each read takes its own turn in VDoc: the waits don't hold it.
  async settle(po, company, docId, marker, onCheck) {
    const waits = marker?.answered && this.now() - marker.at < UNSURE_MS ? RECHECK_MS : [];
    try {
      for (let read = 0; ; read += 1) {
        const html = await inTurn(() => this.vdoc.readPage(vdocDocumentPath(docId), null, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok }), { first: true });
        const doc = parseVdocDocument(html);
        if (!isPage(doc, po, company)) return { status: 'unknown' };
        if (isFinalVdocState(doc.state) || sends(doc) > (marker?.before ?? 0)) {
          await this.marks.set(docId, null).catch(() => {});
          return { status: 'sent', sent: parseVdocMailSent(html), state: doc.state };
        }
        // No answer: it may still be under way for a while, so it is not called unsent yet.
        if (marker && !marker.answered && this.now() - marker.at < UNSURE_MS) return { status: 'unknown', until: marker.at + UNSURE_MS };
        if (read >= waits.length) break;
        onCheck?.();
        await this.pause(waits[read]);
      }
      const tasks = parseVdocTasks(await inTurn(() => this.vdoc.readPage(vdocListPath(), { block: vdocTasksBlock() }, 'VDoc tasks', { has: (html) => parseVdocTasks(html).ok }), { first: true }));
      if (!tasks.ok || !tasks.tasks.some((t) => t.docId === docId)) return { status: 'unknown' };
    } catch (err) {
      return { status: 'unknown', reason: this.vdoc.failure(err).status };
    }
    // Kept when it cannot be removed: the order page is read again next time.
    await this.marks.set(docId, null).catch(() => {});
    return { status: 'not_sent' };
  }

  // "Check status" of a send not known to have gone.
  async check(poNumber, { company = '', docId, onCheck } = {}) {
    const po = String(poNumber);
    const url = this.vdoc.documentUrl(docId);
    if (await this.sending(docId)) return { status: 'busy', docId, url };
    const locks = this.locks();
    // Shown only while VDoc's session is still the one that read it.
    const run = async () => {
      try {
        await this.vdoc.ready();
        const { session } = this.vdoc;
        const result = await this.settle(po, company, docId, await this.marks.get(docId), onCheck);
        return this.vdoc.isStill(session) ? { docId, url, ...result } : { url, status: 'signed_out' };
      } catch (err) {
        return { url, ...this.vdoc.failure(err) };
      }
    };
    if (!locks) return run();
    return locks.request(`${MAIL_LOCK}${docId}`, { ifAvailable: true }, (lock) => (lock ? run() : { status: 'busy', docId, url }));
  }

  // The e-mail of a sent order, as VDoc's page shows it: read on demand, not kept.
  async viewSent(poNumber, { company = '', docId } = {}) {
    const po = String(poNumber);
    if (!docId) {
      const found = await this.find(po, company);
      if (found.status !== 'found') return found;
      docId = found.docId;
    }
    const url = this.vdoc.documentUrl(docId);
    return this.job(url, async () => {
      const html = await this.vdoc.readPage(vdocDocumentPath(docId), null, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok });
      const doc = parseVdocDocument(html);
      if (!isPage(doc, po, company)) throw new TalentiaError(ErrorKind.PROTOCOL, 'VDoc did not show this PO as expected.', { i18n: { key: 'err.vdocPo' } });
      const sent = parseVdocMailSent(html);
      return { status: sent ? 'sent' : 'not_sent_yet', sent, url, state: doc.state };
    });
  }
}
