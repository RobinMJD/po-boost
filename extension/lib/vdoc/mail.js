// The e-mail of a purchase order to its supplier, sent from VDoc by VDoc: PO Boost posts VDoc's own e-mail step, the way
// VDoc's page does. Two jobs, each in VDoc's turn (queue.js): `load`, to show what would be sent, and `send`, which
// starts again from VDoc's page and posts once what the user confirmed, never retried: a marker is kept from just
// before the post until VDoc's order page shows the send (settle, its reads each in its own turn). Nothing else
// removes it: what cannot be proved is left to VDoc. Every step is done for one identity (identity()): the data
// kept here, VDoc's session and its user. When it changes, nothing more is posted, kept or shown.
import { parseVdocDocument, parseVdocTasks } from './parse.js';
import { parseVdocMailForm, parseVdocMailSent, mailPost, mailScreens } from './mail-parse.js';
import { companyCode, samePerson } from './service.js';
import { inTurn } from './queue.js';
import { isFinalVdocState, isMailVdocStage, isVdocSend, vdocDocumentPath, vdocListPath, vdocMailSettings, vdocTasksBlock } from './settings.js';
import { vdocLabel as L } from './labels.js';
import { TalentiaError, ErrorKind } from '../talentia/http.js';

export const MAIL_LOCK = 'po-boost-mail:';
// VDoc's order page may be late: a send is read again after these waits before PO Boost says it can't tell.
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
  if (!doc?.ok || doc.summaries !== 1 || doc.poNumber !== po) return false;
  const mine = companyCode(company);
  return !mine || companyCode(doc.details?.company) === mine;
};
const hasSend = (doc) => (doc.history || []).some((h) => isVdocSend(h.decision));
// The one test for an e-mail already sent: VDoc's final state, or a send anywhere in the order's history.
const isSent = (doc) => isFinalVdocState(doc.state) || hasSend(doc);
// The PO's number in a text, as a number of its own.
export const hasPoNumber = (text, po) => new RegExp(`(?<!\\d)${po.replace(/\W/g, '\\$&')}(?!\\d)`).test(text);
// VDoc's own subject or message names the order.
const namesPo = (screen, po) => hasPoNumber(screen.mail.subject.value, po) || hasPoNumber(screen.mail.message.value, po);
// VDoc's next screen of the same form.
const follows = (next, screen) => next.nid === screen.nid && Number(next.tid) > Number(screen.tid);
// The contact shown, still listed by VDoc as it was shown: this entry is what is posted.
const listedIn = (screen, contact) => screen.mail.contact.options.find((c) => c.raw === contact.raw);

export class VdocMail {
  // `marks`: { get(docId), set(docId, marker or null) }, kept on this device (lib/store.js). `data()`: changes when what
  // this page keeps is no longer the same (reset, locked, another person's).
  constructor({ vdoc, marks, data = () => '', locks = () => globalThis.navigator?.locks, now = () => Date.now(), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
    this.vdoc = vdoc;
    this.marks = marks;
    this.data = data;
    this.locks = locks;
    this.now = now;
    this.pause = pause;
  }

  // Whose data, and whose VDoc session, what is done now belongs to.
  identity() {
    return { data: `${this.vdoc.owner().id || ''}|${this.data()}`, session: this.vdoc.session, user: this.vdoc.state.user };
  }

  same(who) {
    const now = this.identity();
    return now.data === who.data && now.session === who.session && (!who.user || samePerson(now.user, who.user));
  }

  guard(who) {
    if (!this.same(who)) throw stop('who_changed');
  }

  // Still `who`, and VDoc's session is surely the owner's: what an e-mail says is given, shown or acted on for them only.
  isOwn(who) {
    return !!who && this.same(who) && this.vdoc.stand() === 'mine';
  }

  // Somebody else's session, or nobody's known: nothing of an e-mail is read from its page.
  verifyOwner() {
    const stand = this.vdoc.stand();
    if (stand === 'other') throw stop('other_user', { otherUser: { user: this.vdoc.state.user, session: this.vdoc.session } });
    if (stand !== 'mine') throw stop('unknown_user');
  }

  // A send is settled only by whoever made it.
  sentBy(marker) {
    return marker.owner === (this.vdoc.owner().id || '') && samePerson(marker.user, this.vdoc.state.user);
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
  //   { status: 'ready', docId, activity, url, pdfUrl, subject, message, contacts, chosen, preferred, files, who }
  //   | { status: 'sent', sent, url } | { status: 'already_sent', url } | { status: 'unknown', docId, url }
  //   | { status: 'busy' | 'no_task' | 'no_contact' | 'files_unreadable' | 'not_found' | 'signed_out' | 'other_user' | … }
  async load(poNumber, { company = '', prefer = '', onCheck } = {}) {
    const po = String(poNumber);
    const found = await this.find(po, company);
    if (found.status !== 'found') return found;
    const { docId, url, pdfUrl } = found;
    if (await this.sending(docId)) return { status: 'busy', docId, url };
    if (await this.marks.get(docId)) return this.check(po, { company, docId, onCheck });
    if (isFinalVdocState(found.doc.state)) return this.viewSent(po, { company, docId });
    if (hasSend(found.doc)) return { status: 'already_sent', docId, url };
    return this.job(url, async (check) => {
      const activity = await this.activity(docId, check);
      if (!activity) throw stop(isMailVdocStage(found.doc) ? 'no_task' : 'not_mail_step');
      let { screen, doc } = await this.open(po, company, docId, activity, check);
      const contacts = screen.mail.contact.options;
      if (!contacts.length) throw stop('no_contact');
      const current = contacts.find((c) => c.key === screen.mail.contact.key);
      const last = prefer ? contacts.find((c) => contactId(c.raw) === contactId(prefer)) : null;
      const chosen = last || current || null;
      // VDoc writes the message once a contact is chosen.
      const pick = chosen || contacts.find((c) => c.people === 1 && c.emails.length === 1) || contacts[0];
      if (!screen.mail.message.value || pick.key !== screen.mail.contact.key) ({ screen, doc } = await this.choose(po, company, screen, pick, check));
      if (!screen.mail.files) throw stop('files_unreadable');
      return {
        status: 'ready', po, company, docId, activity, url, pdfUrl, state: doc.state, who: this.identity(),
        // "999001 - ACME": the organization's message texts name the company.
        companyName: String(doc.details?.company || '').split(' - ').slice(1).join(' - ').trim(),
        subject: screen.mail.subject.value, message: textOf(screen.mail.message.value),
        // `textFor`: the contact VDoc wrote this subject and message for.
        contacts: screen.mail.contact.options, chosen: chosen?.key || '', preferred: !!last, files: screen.mail.files, textFor: screen.mail.contact.key,
      };
    });
  }

  // VDoc's own subject and message for one of the contacts, read as send() will read them: what the user then edits.
  //   { status: 'ready', subject, message, files } | { status: 'changed' | 'who_changed' | … }
  async contactText({ po, company, docId, activity, url, who }, contact) {
    return this.job(url, async (check) => {
      if (who) this.guard(who);
      let { screen } = await this.open(po, company, docId, activity, check);
      const listed = listedIn(screen, contact);
      if (!listed) throw stop('changed', { what: 'contact' });
      if (!screen.mail.message.value || screen.mail.contact.key !== listed.key) ({ screen } = await this.choose(po, company, screen, listed, check));
      if (!screen.mail.files) throw stop('files_unreadable');
      return { status: 'ready', subject: screen.mail.subject.value, message: textOf(screen.mail.message.value), files: screen.mail.files };
    });
  }

  // The user's one task on this order, '' without one.
  async activity(docId, check) {
    const list = parseVdocTasks(await this.vdoc.readPage(vdocListPath(), { block: vdocTasksBlock() }, 'VDoc tasks', { has: (html) => parseVdocTasks(html).ok }));
    if (this.vdoc.stand() === 'other') throw stop('other_user', { otherUser: { user: this.vdoc.state.user, session: this.vdoc.session } });
    check();
    if (!list.ok) throw stop('unavailable');
    const mine = list.tasks.filter((t) => t.docId === docId);
    if (mine.length > 1) throw stop('unexpected');
    return mine[0]?.activityId || '';
  }

  // VDoc's e-mail step for the user's task, prepared first when it is not yet.
  async open(po, company, docId, activity, check) {
    const html = await this.vdoc.readPage(vdocDocumentPath(docId), { activity }, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok });
    const doc = parseVdocDocument(html);
    this.verifyPage(doc, po, company);
    check();
    const screen = parseVdocMailForm(html);
    if (screen?.send && screen.mail) {
      if (!namesPo(screen, po)) throw stop('unexpected');
      return { screen, doc };
    }
    if (!screen?.prepare) throw stop('unexpected');
    const answer = await this.post(screen, { wid: screen.prepare }, 'VDoc e-mail step', PREPARE_MS, check);
    const next = parseVdocDocument(mailScreens(answer));
    this.verifyPage(next, po, company);
    check();
    const prepared = parseVdocMailForm(answer);
    if (!prepared?.send || !prepared.mail || !follows(prepared, screen) || !namesPo(prepared, po)) throw stop('unexpected');
    return { screen: prepared, doc: next };
  }

  verifyPage(doc, po, company) {
    if (!isPage(doc, po, company)) throw stop('unexpected');
    if (isFinalVdocState(doc.state)) throw stop('sent_elsewhere');
    if (hasSend(doc)) throw stop('already_sent');
    this.verifyOwner();
  }

  async choose(po, company, screen, contact, check) {
    const { textName, keyName } = screen.mail.contact;
    check();
    const answer = await this.post(screen, { values: { [textName]: contact.raw, [keyName]: contact.key } }, 'VDoc contact', PREPARE_MS, check);
    const doc = parseVdocDocument(mailScreens(answer));
    this.verifyPage(doc, po, company);
    check();
    const next = parseVdocMailForm(answer);
    // VDoc leaves the contact empty for one it does not list, without an error.
    if (!next?.send || !next.mail || next.mail.contact.key !== contact.key || !next.mail.message.value) throw stop('no_contact');
    if (!follows(next, screen) || !namesPo(next, po)) throw stop('unexpected');
    // The key chosen still stands for this contact.
    if (listedIn(next, contact)?.key !== contact.key) throw stop('changed', { what: 'contact' });
    return { screen: next, doc };
  }

  // Checked again as the post leaves, whatever it waited for: still the same session and data, and the session the owner's.
  post(screen, options, label, timeoutMs, check) {
    const beforeSend = () => {
      check();
      this.verifyOwner();
    };
    return this.vdoc.answer('/vdoc/navigation', { method: 'POST', form: mailPost(screen, options), ajax: true, accept: XML, timeoutMs, write: true, beforeSend }, label);
  }

  // Runs `work(check)` in VDoc's turn; a failure says what stands in the way. `own`: what was read is shown only while
  // the identity is still the one that read it. A send is told as its own order page says (settle).
  async job(url, work, { own = true } = {}) {
    await this.vdoc.ready();
    const who = this.identity();
    const check = () => this.guard(who);
    try {
      const result = await inTurn(() => {
        if (this.vdoc.session !== who.session) throw stop('signed_out');
        check();
        return work(check);
      }, { first: true });
      if (own && !this.vdoc.isStill(who.session)) throw stop('signed_out');
      if (own) check();
      return result;
    } catch (err) {
      return { url, ...(err.stop || this.vdoc.failure(err)) };
    }
  }

  // Sends what the user confirmed, once: `draft` as load() gave it, plus { contact, subject, message, base: { subject,
  // message } (VDoc's own texts the user saw) }.
  //   { status: 'sent', sent, url } | { status: 'unknown', changed?, url } | { status: 'changed', what }
  //   | { status: 'already_sent' | 'sent_elsewhere' | 'who_changed' | 'busy' | 'signed_out' | … } (nothing posted)
  // `onCheck`: told when VDoc's page is read again after a wait.
  async send(draft, { onCheck } = {}) {
    const { po, company, docId, url } = draft;
    const locks = this.locks();
    if (!this.offered || !locks) return { status: 'disabled', url };
    return locks.request(`${MAIL_LOCK}${docId}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return { status: 'busy', url };
      if (await this.marks.get(docId)) return { status: 'unknown', url };
      await this.vdoc.ready();
      const who = draft.who || this.identity();
      const posted = await this.job(url, () => this.postSend(draft, who), { own: false });
      if (!posted.marker) return posted;
      return { url, ...await this.settle(po, company, docId, posted.marker, who, RECHECK_MS, onCheck) };
    });
  }

  async postSend({ po, company, docId, activity, contact, subject, message, base, files }, who) {
    const check = () => {
      this.guard(who);
      this.verifyOwner();
    };
    check();
    if (await this.activity(docId, check) !== activity) {
      // A task gone because the e-mail went is said as such.
      const doc = parseVdocDocument(await this.vdoc.readPage(vdocDocumentPath(docId), null, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok }));
      check();
      throw isPage(doc, po, company) && isSent(doc) ? stop('sent_elsewhere') : stop('changed', { what: 'task' });
    }
    let { screen } = await this.open(po, company, docId, activity, check);
    const listed = listedIn(screen, contact);
    if (!listed) throw stop('changed', { what: 'contact' });
    if (!screen.mail.message.value || screen.mail.contact.key !== listed.key) ({ screen } = await this.choose(po, company, screen, listed, check));
    if (!screen.mail.files) throw stop('files_unreadable');
    if (screen.mail.subject.value !== base.subject || textOf(screen.mail.message.value) !== textOf(base.message)) throw stop('changed', { what: 'text' });
    if (!sameFiles(screen.mail.files, files)) throw stop('changed', { what: 'files' });
    const { contact: field } = screen.mail;
    const values = { [field.textName]: listed.raw, [field.keyName]: listed.key, [screen.mail.subject.name]: subject, [screen.mail.message.name]: message };
    const marker = { at: this.now(), owner: this.vdoc.owner().id || '', user: this.vdoc.state.user };
    check();
    await this.marks.set(docId, marker);
    try {
      check();
      await this.post(screen, { wid: screen.send, values }, 'VDoc send e-mail', SEND_MS, check);
    } catch (err) {
      // Never left: nothing to remember. Anything else may have sent it.
      if (err?.stop || err?.notSent) {
        await this.marks.set(docId, null).catch(() => {});
        throw err;
      }
    }
    return { marker };
  }

  // What VDoc's order page shows of a send: the only proof, as VDoc answers the same when it did not send. Shown, it is
  // sent and the marker goes; anything else can't be told, and the marker stays, as it does when the page is not read by
  // the person who sent it. Each read takes its own turn in VDoc: the waits don't hold it. `settled`: there was a marker.
  async settle(po, company, docId, marker, who, waits, onCheck) {
    try {
      for (let read = 0; ; read += 1) {
        const html = await inTurn(() => this.vdoc.readPage(vdocDocumentPath(docId), null, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok }), { first: true });
        this.guard(who);
        this.verifyOwner();
        if (marker && !this.sentBy(marker)) throw stop('who_changed');
        const doc = parseVdocDocument(html);
        if (!isPage(doc, po, company)) break;
        if (isSent(doc)) {
          const reader = this.identity();
          // Kept when it cannot be removed: the order page is read again next time.
          if (marker) await this.marks.set(docId, null).catch(() => {});
          return { status: 'sent', settled: !!marker, sent: parseVdocMailSent(html), state: doc.state, who: reader };
        }
        if (read >= waits.length) break;
        onCheck?.();
        await this.pause(waits[read]);
        this.guard(who);
      }
    } catch (err) {
      return err.stop ? { status: 'unknown', changed: true, otherUser: err.stop.otherUser } : { status: 'unknown', reason: this.vdoc.failure(err).status };
    }
    return { status: 'unknown' };
  }

  // "Check status" of a send not known to have gone.
  async check(poNumber, { company = '', docId, onCheck } = {}) {
    const po = String(poNumber);
    const url = this.vdoc.documentUrl(docId);
    if (await this.sending(docId)) return { status: 'busy', docId, url };
    const locks = this.locks();
    const run = async () => {
      try {
        await this.vdoc.ready();
        const who = this.identity();
        const result = await this.settle(po, company, docId, await this.marks.get(docId), who, [], onCheck);
        return { docId, url, ...result };
      } catch (err) {
        return { url, ...this.vdoc.failure(err) };
      }
    };
    if (!locks) return run();
    return locks.request(`${MAIL_LOCK}${docId}`, { ifAvailable: true }, (lock) => (lock ? run() : { status: 'busy', docId, url }));
  }

  // The e-mail of a sent order, as VDoc's page shows it: read on demand, not kept. `sent` is null when its fields can't
  // be read.
  async viewSent(poNumber, { company = '', docId } = {}) {
    const po = String(poNumber);
    if (!docId) {
      const found = await this.find(po, company);
      if (found.status !== 'found') return found;
      docId = found.docId;
    }
    // A send still to be settled is settled first, by whoever made it.
    if (await this.marks.get(docId)) return this.check(po, { company, docId });
    const url = this.vdoc.documentUrl(docId);
    return this.job(url, async (check) => {
      const html = await this.vdoc.readPage(vdocDocumentPath(docId), null, 'VDoc order page', { has: (page) => parseVdocDocument(page).ok });
      check();
      this.verifyOwner();
      const doc = parseVdocDocument(html);
      if (!isPage(doc, po, company)) throw new TalentiaError(ErrorKind.PROTOCOL, 'VDoc did not show this PO as expected.', { i18n: { key: 'err.vdocPo' } });
      const done = isSent(doc);
      return { status: done ? 'sent' : 'not_sent_yet', sent: done ? parseVdocMailSent(html) : null, url, state: doc.state, who: this.identity() };
    });
  }
}
