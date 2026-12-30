// Approval facts from VDoc (Moovapps), the workflow that approves Talentia POs.
// It never changes an order: the GET pages a user opens, on VDoc's own host, without following redirects, and one POST,
// the orders list's own group link, to show every status for a moment before the user's group is put back (1.100,
// showGroup). Signed out, VDoc answers its sign-in page (HTTP 200, observed); a redirect or a password field is taken as
// signed out too. Per PO: its VDoc state, who it waits for, its approvers and the user's own task on it.
//   state.status: idle | loading | ok | signed_out | unavailable (VDoc answered, but not the expected page) | error
import { createTransport, ErrorKind, TalentiaError } from '../talentia/http.js';
import { parseVdocOrderList, parseVdocDocument, parseVdocTasks, parseVdocInvoices, vdocPoOfInvoice, vdocUser, isVdocSignInPage, vdocGroupSwitch, vdocAnswerHtml } from './parse.js';
import { parsePaymentRows, mergePayments, savedRows } from './payments.js';
import { inTurn } from './queue.js';
import { vdocLabel } from './labels.js';
import { vdocSettings, vdocAppPath, vdocListPath, vdocListBlock, vdocTasksBlock, vdocDocumentPath, vdocInvoices, isFinalVdocState, isMailVdocStage, fold } from './settings.js';

// The application, its lists, its process and the states its workflow ends on come from the organization settings
// (lib/vdoc/settings.js, 1.64).
export { vdocDocumentPath, isFinalVdocState, isMailVdocStage };
// VDoc's own sign-in (Microsoft Entra ID, observed 2026-11-27); `url` is where VDoc sends the browser back.
export const VDOC_SIGN_IN = '/vdoc/navigation/openid-connect-auth';
const VDOC_PLUGIN = '/vdoc/easysite/workplace/plugin:sys.process/edit-document/';
const MAX_DOCUMENTS = 12;
// A PO's document does not change: remembered long, for its PDF (1.95: 180 days and 500 POs before).
const KEEP_MS = 5 * 365 * 24 * 3600 * 1000;
// A listed PO's document is remembered again when its document or state changed, or once a day (1.64.1): not every read.
const RECALL_MS = 24 * 3600 * 1000;
const MAX_KNOWN = 5000;
// The invoices table (1.95) is one read for every PO in it: kept this long. The invoice pages tried for one PO.
const INVOICES_MS = 30 * 60 * 1000;
// A table that gave fewer rows than it has is read again much sooner.
const INVOICES_PARTIAL_MS = 60 * 1000;
const invoicesKeptMs = (partial) => (partial ? INVOICES_PARTIAL_MS : INVOICES_MS);
const MAX_INVOICE_PAGES = 3;
// The pause before a page VDoc showed without its content is read once more (see page()).
const RETRY_MS = 1000;

// Two spellings of one person ("DOE John" in Talentia, "John DOE" in VDoc).
export function samePerson(a, b) {
  const key = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[\s.,'-]+/).filter(Boolean).sort().join(' ');
  return !!key(a) && key(a) === key(b);
}

// The approver of the step the document is at ("Validation Niveau 1" → level 1, Inferred from an order page); once
// approved, the requester ("Créateur de la commande"), whose task the e-mail is (observed 2026-11-27).
export function waitingFromDocument(doc) {
  if (isMailVdocStage(doc || {})) return doc.details?.creator ? [doc.details.creator] : [];
  const level = Number((/Niveau\s+(\d+)/i.exec(doc?.step || '') || [])[1]);
  const name = level ? doc.approvers.find((a) => a.level === level)?.name : '';
  return name ? [name] : [];
}

// A list row says where a PO is and who it waits for; its step and approval circuit come from its page, remembered per
// PO with the row they were read for (`rowKey`): the step only holds while the row is the same, the circuit stays.
export const rowKey = (row) => `${row.state}|${row.waitingFor.join(', ')}`;

// A company's numeric code as VDoc writes it ("999100 - ACME") or as Talentia does; '' when it gives none.
export function companyCode(text) {
  const code = String(text ?? '').split(' - ')[0].trim();
  return /^\d+$/.test(code) ? String(Number(code)) : '';
}

// The PO numbers `orders` give in several companies.
export function sharedNumbers(orders) {
  const company = new Map();
  const shared = new Set();
  for (const o of orders || []) {
    const [po, of] = [String(o?.number || ''), String(o?.company || '')];
    if (!po || !of) continue;
    if (!company.has(po)) company.set(po, of);
    else if (company.get(po) !== of) shared.add(po);
  }
  return shared;
}

// `creator`: VDoc's "Créateur de la commande" ("First LAST"; lib/people.js matches it to a login only when certain, 1.66).
const fromRow = (row, known) => ({
  poNumber: row.poNumber, docId: row.docId, state: row.state, step: known?.rowKey === rowKey(row) ? known.step || '' : '',
  company: companyCode(row.company), waitingFor: row.waitingFor, directReport: row.directReport, approvers: known?.approvers || [], source: 'list', at: Date.now(), creator: row.creator || '',
});

const fromDocument = (doc, docId, directReport = '') => ({
  poNumber: doc.poNumber, docId, company: companyCode(doc.details?.company), state: doc.state, step: doc.step, waitingFor: waitingFromDocument(doc), directReport,
  approvers: doc.approvers, source: 'document', at: Date.now(), creator: doc.details?.creator || '',
});

// A PO with the user's own task in VDoc is the user's turn, whatever the list said.
function withTask(entry, task, user) {
  if (!task) return entry;
  const listed = !user || entry.waitingFor.some((n) => samePerson(n, user));
  return { ...entry, task: { activityId: task.activityId, step: task.step, since: task.since }, waitingFor: listed ? entry.waitingFor : [...entry.waitingFor, user] };
}

const statusOf = (err) => (err?.kind === ErrorKind.SIGNED_OUT ? 'signed_out'
  : [ErrorKind.NETWORK, ErrorKind.TIMEOUT].includes(err?.kind) ? 'error' : 'unavailable');

// Whether a page VDoc showed is this PO's: its number, and its company when both sides give a numeric code
// ("999100 - ACME" on the page).
function isPageOf(doc, po, company) {
  if (!doc?.ok || doc.poNumber !== po) return false;
  const [theirs, mine] = [companyCode(doc.details?.company), companyCode(company)];
  return !(theirs && mine && theirs !== mine);
}

// The orders list's group of every order, and the group a list shows ('' when it is not the list).
const isAllGroup = (label) => fold(label) === fold(vdocLabel('list.all'));
const shownGroup = (list) => (list.ok && list.categories.find((c) => c.selected)?.label) || '';

const unexpectedPage = () => ({ status: 'unavailable', found: false, message: 'VDoc did not show this PO as expected.', i18n: { key: 'err.vdocPo' } });
// Whether anything tells who an invoice read was made for (accountNow).
const isKnown = ({ user, owner }) => !!(user || owner);
const accountChanged = () => new TalentiaError(ErrorKind.PROTOCOL, 'The VDoc account changed while its invoice list was read.', { i18n: { key: 'err.vdocInvoices' } });
const signedOutError = (label) => new TalentiaError(ErrorKind.SIGNED_OUT, 'VDoc signed you out.', { label, i18n: { key: 'err.vdocSignedOut' } });

// The first of the two ways to find a PO that finds it. Neither: the list's own trouble, else the invoice way's (its
// failure, or invoices that lead to no page of this PO), else "not in the list".
function findEither(listed, invoiced) {
  return new Promise((resolve, reject) => {
    const won = (r) => { if (r?.found) resolve(r); };
    listed.then(won, () => {});
    invoiced.then(won, () => {});
    Promise.allSettled([listed, invoiced]).then(([l, i]) => {
      if (l.status === 'rejected') return reject(l.reason);
      if (l.value.status !== 'ok') return resolve(l.value);
      if (i.status === 'rejected') return reject(i.reason);
      return resolve(i.value || { ...l.value, invoices: true });
    });
  });
}

export class VdocService extends EventTarget {
  // known: { get(): Promise<{ [poNumber]: { docId, state, at } }>, merge(updates) } remembers each PO's VDoc document
  // (merge only writes the given POs, see pruneKnown). kept: { get(), set(value) } keeps the invoice table for the
  // browser session (1.95). ledger: { get(), update(change) } keeps the invoices read for their payment (1.98).
  // owner(): { key, name, person } of the person using PO Boost, as Talentia knows them ('' while unknown); `person` changes
  // when Talentia names another one, whose account may not be known yet (TalentiaService.persons).
  constructor({ baseUrl, fetchImpl, log, known, kept = null, ledger = null, owner = () => ({ key: '', name: '' }) } = {}) {
    super();
    this.enabled = !!baseUrl && !!vdocSettings();
    this.http = this.enabled ? createTransport({ baseUrl, fetchImpl, log, name: 'VDoc' }) : null;
    this.origin = baseUrl ? new URL(baseUrl).origin : '';
    this.known = known || { get: async () => ({}), merge: async () => {} };
    this.kept = kept;
    this.ledger = ledger;
    this.owner = owner;
    this.state = { status: 'idle', at: 0, okAt: 0, message: '', user: '', categories: [], partial: false, filtered: false, paged: false };
    this.approvals = new Map();
    // The same PO number in another company, as VDoc's list shows it (1.98): number → entries.
    this.twins = new Map();
    // Whether a PO number is one of several companies' in Talentia's lists (set by the app): an approval VDoc gives no
    // company for is then nobody's.
    this.isShared = () => false;
    this.asked = new Set();
    this.lastAsked = [];
    this.pending = new Set();
    this.loading = null;
    this.readAt = 0;
    this.invoiceRead = null;
    this.signOuts = 0;
    // Changes of person seen, and the last ones known (see who).
    this.changes = 0;
    this.lastUser = '';
    this.lastOwner = '';
    this.lastPerson = undefined;
    // The account of the person before, until the one of the person now is known.
    this.leftOwner = '';
    // Document pages being read (shared by the callers), and the last read of each.
    this.docReads = new Map();
    this.lastDocs = new Map();
    this.retryMs = RETRY_MS;
    // The rows of the list the read in progress got, and the last tasks read, by document.
    this.listRows = null;
    this.lastTasks = new Map();
  }

  // The approval of PO `poNumber` of `company`: never another company's PO of the same number (1.98), null when it cannot
  // be told.
  approval(poNumber, company = '') {
    const po = String(poNumber);
    const all = [this.approvals.get(po), ...(this.twins.get(po) || [])].filter(Boolean);
    const mine = companyCode(company);
    const own = mine ? all.find((a) => a.company === mine) : null;
    if (own) return own;
    if (all.length !== 1 || (mine && all[0].company) || this.isShared(po)) return null;
    return all[0];
  }

  isMe(name) {
    return samePerson(name, this.who().user);
  }

  // The person using PO Boost now, as far as known: VDoc's name for them, and Talentia's account and name. A change of
  // either to another one is counted, even while that one's account is not known (`person`; without it, an account no longer
  // given). VDoc's name is forgotten when its session ends (answer), and here when it was the name known before.
  who() {
    const { key: owner, name, person } = this.owner();
    const left = !!this.lastOwner && owner !== this.lastOwner && (!!owner || person === undefined);
    if (left || (this.lastPerson !== undefined && person !== this.lastPerson)) {
      this.changes++;
      this.leftOwner = this.lastOwner || this.leftOwner;
      this.lastOwner = '';
      if (!this.lastUser || samePerson(this.lastUser, this.state.user)) this.state = { ...this.state, user: '' };
    }
    if (owner) this.leftOwner = '';
    this.lastPerson = person;
    const { user } = this.state;
    if (user && this.lastUser && !samePerson(user, this.lastUser)) this.changes++;
    this.lastOwner = owner || this.lastOwner;
    this.lastUser = user || this.lastUser;
    return { user, owner, name };
  }

  documentUrl(docId) {
    return /^\d+$/.test(String(docId ?? '')) ? `${this.origin}${vdocDocumentPath(docId)}` : null;
  }

  // The user's task on a PO, opened as VDoc's task lists open it.
  taskUrl(task, docId) {
    return task && /^\d+$/.test(String(docId ?? '')) && /^\d+$/.test(String(task.activityId ?? ''))
      ? `${this.origin}${VDOC_PLUGIN}${docId}?activity=${task.activityId}` : null;
  }

  // Where "Connect to VDoc" starts: VDoc's sign-in, which comes back to the order list once Microsoft signed the user in
  // (silently on a company device).
  signInUrl() {
    return this.enabled ? `${this.origin}${VDOC_SIGN_IN}?url=${encodeURIComponent(`${this.origin}${vdocListPath()}?block=${vdocListBlock()}`)}` : null;
  }

  // `inline`: shown in the tab rather than downloaded.
  fileUrl(key) {
    return /^[\w:.-]+$/.test(String(key ?? '')) ? `${this.origin}/vdoc/navigation?Controller=DownloadDBFile&key=${key}&inline=true` : null;
  }

  // Whether VDoc can be read at all (the organization names it), approvals shown or not.
  get canRead() {
    return !!this.http;
  }

  changed(patch) {
    if (patch) this.state = { ...this.state, ...patch };
    this.dispatchEvent(new CustomEvent('change', { detail: this.state }));
  }

  // Reads VDoc again when a PO was never asked, when the last read is older than maxAgeMs, or when forced. A read
  // covers every PO asked so far, so what is shown never mixes reads; POs asked during a read are read right after.
  // `always`: asked by the user (a PO's PDF, connecting): read even with approvals turned off.
  refresh({ poNumbers = [], force = false, maxAgeMs = 60000, always = false } = {}) {
    if (!this.enabled && !(always && this.http)) return Promise.resolve(this.state);
    const asked = poNumbers.map(String).filter((po) => /^\d+$/.test(po));
    const added = asked.filter((po) => !this.asked.has(po));
    const fresh = !force && this.readAt && Date.now() - this.readAt < maxAgeMs && !added.length;
    for (const po of asked) this.asked.add(po);
    if (asked.length) this.lastAsked = asked;
    if (this.loading) {
      // The read in progress covers what it was started for: only new POs, or a Refresh, need another read after it.
      for (const po of added) this.pending.add(po);
      if (force) this.forceAgain = true;
      return this.loading;
    }
    if (fresh) return Promise.resolve(this.state);
    // Started once `loading` is set: a page answering this read's first change by asking again joins it.
    this.loading = Promise.resolve().then(() => this.run()).finally(() => { this.loading = null; });
    return this.loading;
  }

  // A forced read asked during a read always happens after it (it may follow a sign-in); new POs only when VDoc answered.
  async run() {
    do {
      this.pending.clear();
      this.forceAgain = false;
      await this.read();
    } while (this.forceAgain || (this.pending.size && this.state.status === 'ok'));
    return this.state;
  }

  async read() {
    const startedAt = Date.now();
    const began = this.accountNow();
    this.changed({ status: 'loading' });
    try {
      const list = await this.readList();
      if (!list.ok) {
        throw new TalentiaError(ErrorKind.PROTOCOL, `VDoc did not show "${list.title || 'its order list'}" as expected.`, {
          i18n: list.title ? { key: 'err.vdocPage', params: { title: list.title } } : { key: 'err.vdocList' },
        });
      }
      this.listRows = list.rows;
      this.dispatchEvent(new CustomEvent('listed'));
      // The user's open tasks: an extra fact, never required (the list and the documents say where each PO is).
      const tasks = await this.readTasks().catch((err) => {
        if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
        return null;
      });
      const user = list.user || this.who().user;
      const known = await this.known.get().catch(() => ({}));
      const updates = {};
      const remember = (po, entry) => { known[po] = entry; updates[po] = entry; };
      const next = new Map();
      // The same number in several companies: the row of the document remembered for it, else the last; the others apart.
      const rows = new Map();
      for (const row of list.rows) {
        const now = rows.get(row.poNumber);
        if (!now || !now.docId || now.docId !== known[row.poNumber]?.docId || now.company === row.company) rows.set(row.poNumber, row);
      }
      const twins = new Map();
      for (const row of list.rows) {
        if (rows.get(row.poNumber).company !== row.company) twins.set(row.poNumber, [...(twins.get(row.poNumber) || []), fromRow(row, null)]);
      }
      for (const row of rows.values()) {
        let k = known[row.poNumber];
        // Remembered for another company's PO of the same number: its step and circuit are not this one's.
        if (k?.company && companyCode(row.company) && k.company !== companyCode(row.company)) k = null;
        next.set(row.poNumber, fromRow(row, k));
        if (row.docId && (k?.docId !== row.docId || k.state !== row.state || !(Date.now() - (Number(k.at) || 0) < RECALL_MS))) {
          remember(row.poNumber, { ...k, docId: row.docId, state: row.state, company: companyCode(row.company), at: Date.now() });
        }
      }
      // A task names its PO's document: an asked PO the list does not show can be followed through it.
      for (const task of tasks || []) {
        const po = task.poNumber;
        if (po && this.asked.has(po) && !rows.has(po) && known[po]?.docId !== task.docId) remember(po, { ...known[po], docId: task.docId, state: '', at: Date.now() });
      }
      // Pages to read, in the order last asked: listed POs whose row changed (their step and approval circuit), and
      // POs VDoc does not list now (when it shows one group only). Never a PO already sent to its supplier. The least
      // recently read first (1.93.1): beyond MAX_DOCUMENTS, the others have their turn at the next read.
      const docs = [...new Set([...this.lastAsked, ...this.asked])].filter((po) => {
        const k = known[po];
        if (!/^\d+$/.test(String(k?.docId ?? '')) || isFinalVdocState(rows.get(po)?.state ?? k.state)) return false;
        return !rows.has(po) || k.rowKey !== rowKey(rows.get(po)) || !Array.isArray(k.approvers);
      }).sort((a, b) => (Number(known[a].docAt) || 0) - (Number(known[b].docAt) || 0));
      for (const po of docs.slice(0, MAX_DOCUMENTS)) {
        remember(po, { ...known[po], docAt: Date.now() });
        // One the user opened since this read began is not read again.
        const recent = this.lastDocs.get(String(known[po].docId));
        const doc = recent?.at > startedAt ? recent.doc : await this.readDocument(known[po].docId).catch((err) => {
          if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
          return null;
        });
        if (!doc?.ok || doc.poNumber !== po) continue;
        const row = rows.get(po);
        if (row) {
          next.set(po, { ...next.get(po), step: doc.step, approvers: doc.approvers });
          remember(po, { ...known[po], step: doc.step, approvers: doc.approvers, rowKey: rowKey(row), at: Date.now() });
        } else {
          next.set(po, fromDocument(doc, known[po].docId, this.approvals.get(po)?.directReport));
          remember(po, { ...known[po], state: doc.state, step: doc.step, approvers: doc.approvers, at: Date.now() });
        }
      }
      if (Object.keys(updates).length) await this.known.merge(updates).catch(() => {});
      // A filter set in VDoc's own list, which VDoc keeps for the session, shows fewer rows than the selected group counts.
      const selected = list.categories.find((c) => c.selected);
      const filtered = !!selected && selected.count > (list.range ? list.range.total : list.shown);
      const all = !!selected && isAllGroup(selected.label);
      const hidden = !all && list.categories.some((c) => !c.selected && !isAllGroup(c.label) && c.count > 0);
      // VDoc shows as many rows as the user set it to: the next ones are not read.
      const paged = !!list.range && (list.range.from > 1 || list.range.to < list.range.total);
      const partial = filtered || hidden || paged;
      // From here to the new approvals without waiting: a PO page read meanwhile (details) is not dropped.
      const taskOf = new Map((tasks || []).map((t) => [t.docId, t]));
      // A page read before stays while it is not read again, and so does what a list said of a PO that a partial one no
      // longer shows, unless the task it was read with is done.
      for (const [po, prev] of this.approvals) {
        if (!next.has(po) && (prev.source === 'document' || (partial && prev.source === 'list')) && this.asked.has(po) && !isFinalVdocState(known[po]?.state)
          && (!prev.task || !tasks || taskOf.has(String(prev.docId)))) next.set(po, { ...prev, source: 'document' });
      }
      // A tasks list VDoc did not show keeps the tasks last read, on the POs that have not moved since.
      const taskFor = (entry) => {
        const id = String(entry.docId);
        if (!tasks) {
          const last = this.lastTasks.get(id);
          return last?.key === rowKey(entry) ? last.task : undefined;
        }
        const task = taskOf.get(id);
        if (task) this.lastTasks.set(id, { task, key: rowKey(entry) });
        else this.lastTasks.delete(id);
        return task;
      };
      for (const [po, entry] of next) next.set(po, withTask(entry, taskFor(entry), user));
      for (const [po, others] of twins) twins.set(po, others.map((entry) => withTask(entry, taskFor(entry), user)));
      // A final PO that is not listed shows its last known state.
      for (const po of this.asked) {
        if (!next.has(po) && isFinalVdocState(known[po]?.state)) {
          next.set(po, {
            poNumber: po, docId: known[po].docId, company: known[po].company || '', state: known[po].state, step: '', waitingFor: [], directReport: '',
            approvers: known[po].approvers || [], source: 'known', at: known[po].at,
          });
        }
      }
      this.approvals = next;
      this.twins = twins;
      this.readAt = Date.now();
      this.changed({ status: 'ok', at: Date.now(), okAt: Date.now(), message: '', ...(this.changedSince(began) ? {} : { user }), categories: list.categories, partial, filtered, paged });
    } catch (err) {
      this.readAt = startedAt;
      const status = statusOf(err);
      // Signed out: what was read before is not shown as the current user's counts.
      this.changed({ status, message: err?.message || String(err), i18n: err?.i18n || null, at: Date.now(), ...(status === 'signed_out' ? { okAt: 0 } : {}) });
    } finally {
      this.listRows = null;
    }
  }

  // One request to VDoc; its sign-in page, a redirect or a sign-in form means signed out.
  async answer(path, options, label) {
    const res = await this.http.request(path, { label, timeoutMs: 20000, redirect: 'manual', ...options });
    if (res.redirect || isVdocSignInPage(res.text) || /<input\b[^<>]*type="password"/i.test(res.text)) {
      this.signOuts++;
      this.state = { ...this.state, user: '' };
      throw signedOutError(label);
    }
    if (!res.ok) throw new TalentiaError(ErrorKind.SERVER, `VDoc answered HTTP ${res.status} (${label}).`, { status: res.status, i18n: { key: 'err.vdocHttp', params: { code: res.status, label } } });
    return res.text;
  }

  // GET a VDoc page. HTML pages are read one at a time (queue.js; `first`: the user waits for this one).
  async page(path, query, label, { first = false, has = null, ...options } = {}) {
    // The invoices table is not a page: it can be read along one.
    if (options.accept === 'json') return this.answer(path, { query, ...options }, label);
    return inTurn(() => this.readPage(path, query, label, { has, ...options }), { first });
  }

  // A page read within a turn. `has`: whether it holds what was asked; one that does not, though the user is signed in,
  // is read once more (VDoc mixes up pages read while its own tab is used).
  async readPage(path, query, label, { has = null, ...options } = {}) {
    const get = () => this.answer(path, { query, ...options }, label);
    const text = await get();
    if (!has || has(text) || !vdocUser(text)) return text;
    await new Promise((resolve) => { setTimeout(resolve, this.retryMs); });
    return get();
  }

  listPage() {
    return this.readPage(vdocListPath(), { block: vdocListBlock() }, 'VDoc orders', { has: (html) => parseVdocOrderList(html).ok });
  }

  // The orders list, of every group (1.100): read, then VDoc's own switch to all POs and back, in one turn, so that no
  // other page is read between. Only the rows VDoc shows are read (`paged` when it has others, before or after). When VDoc does not switch,
  // the group it shows.
  readList() {
    return inTurn(async () => {
      const html = await this.listPage();
      const list = parseVdocOrderList(html);
      const selected = list.categories.find((c) => c.selected);
      const all = list.categories.find((c) => isAllGroup(c.label));
      if (!list.ok || !selected || !all || all === selected || !list.categories.some((c) => c !== selected && c !== all && c.count > 0)) return list;
      // Posted only with the fields of VDoc's own form, the one the link names.
      const link = vdocGroupSwitch(html, all.label);
      if (!link?.fields) return list;
      let answer = '';
      try {
        answer = await this.showGroup(link);
      } catch (err) {
        if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
      }
      const switched = parseVdocOrderList(answer, { fragment: true });
      const complete = isAllGroup(shownGroup(switched));
      await this.restoreGroup(selected.label, complete ? answer : '', link);
      return complete ? { ...switched, user: list.user } : list;
    });
  }

  // Puts VDoc's group back to `label`: at once from the switched answer's own link, else (once) from a fresh page. Only
  // that second way can see another group picked there meanwhile, and leaves it. It only changes what VDoc shows: given up
  // quietly.
  async restoreGroup(label, answer, first) {
    const back = async (page, options, previous) => {
      const link = vdocGroupSwitch(page, label, options);
      // At once, only on the same screen: the NID says which one, the TID is only a counter that goes up at each post.
      // The switched answer holds no form, usually: then the one of the page it came from, which VDoc's page keeps too.
      if (!link || (previous ? link.nid !== previous.nid : !link.fields)) return false;
      try {
        return shownGroup(parseVdocOrderList(await this.showGroup(link, previous?.fields), { fragment: true })) === label;
      } catch (err) {
        if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
        return false;
      }
    };
    if (answer && await back(answer, { fragment: true }, first)) return;
    try {
      const fresh = await this.listPage();
      if (isAllGroup(shownGroup(parseVdocOrderList(fresh)))) await back(fresh, {}, null);
    } catch (err) {
      if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
    }
  }

  // The one POST PO Boost sends VDoc: the orders list's own group link, as VDoc's page posts it to /vdoc/navigation (the
  // form's hidden fields and the link's widget). It only changes which group the list shows. Nothing else is posted, and
  // the form's fields are neither stored nor logged.
  async showGroup(link, previous = null) {
    const fields = new Map(link.fields || previous || []);
    if (!link.fields) { fields.set('NID', link.nid); fields.set('TID', link.tid); }
    for (const [name, value] of [['USEAJAX', 'true'], ['WID', link.wid], ['WVALUE', '1'], ['MODIFIED', 'false']]) fields.set(name, value);
    return vdocAnswerHtml(await this.answer('/vdoc/navigation', { method: 'POST', form: [...fields] }, 'VDoc orders group'));
  }

  // The user's open tasks on orders, or null when VDoc did not show that list as expected (or the organization names none).
  async readTasks() {
    if (!vdocTasksBlock()) return null;
    const page = parseVdocTasks(await this.page(vdocListPath(), { block: vdocTasksBlock() }, 'VDoc tasks', { has: (html) => parseVdocTasks(html).ok }));
    return page.ok ? page.tasks : null;
  }

  // Callers asking for one page at the same moment share its read.
  readDocument(docId, { first = false } = {}) {
    const id = String(docId ?? '');
    if (!/^\d+$/.test(id)) return Promise.resolve(null);
    let reading = this.docReads.get(id);
    if (!reading) {
      reading = this.page(vdocDocumentPath(id), null, 'VDoc order page', { first, has: (html) => parseVdocDocument(html).ok }).then((html) => {
        const doc = parseVdocDocument(html);
        this.lastDocs.set(id, { doc, at: Date.now() });
        return doc;
      }).finally(() => this.docReads.delete(id));
      this.docReads.set(id, reading);
    }
    return reading;
  }

  // Everything VDoc shows for one PO (PO details), found like its PDF (findPage):
  //   { status: 'ok', found: true, docId, doc, url, taskUrl, pdfUrl, waitingFor } | { status, found: false, message }
  // `taskUrl`: the user's own task on it, as the last read found it (null without one).
  async details(poNumber, { company = '' } = {}) {
    if (!this.enabled) return { status: 'disabled', found: false };
    const po = String(poNumber);
    let page;
    try {
      page = await this.findPage(po, company);
    } catch (err) {
      return this.failure(err);
    }
    if (!page.found) return page;
    const { doc, docId } = page;
    const began = this.accountNow();
    // Who it waits for: VDoc's own list column when it describes this same state, else the approver of the step.
    const listed = this.approval(po, company);
    const fromList = listed?.source === 'list' && listed.state === doc.state && listed.waitingFor.length > 0;
    // The user's task as the last read found it, while the PO is still in the state it was found in.
    const task = listed?.docId === docId && listed.state === doc.state ? listed.task : null;
    const entry = withTask({ ...fromDocument(doc, docId, listed?.directReport), waitingFor: fromList ? listed.waitingFor : waitingFromDocument(doc), source: fromList ? 'list' : 'document' },
      task, this.who().user || doc.user);
    const other = this.approvals.get(po);
    this.approvals.set(po, entry);
    this.twins.set(po, [...(this.twins.get(po) || []), ...(other?.company && entry.company && other.company !== entry.company ? [other] : [])].filter((a) => a.docId !== docId));
    const prev = (await this.known.get().catch(() => ({})))[po];
    await this.known.merge({ [po]: { ...prev, docId, company: entry.company, state: doc.state, step: doc.step, approvers: doc.approvers, at: Date.now() } }).catch(() => {});
    this.changed(doc.user && !this.who().user && !this.changedSince(began) ? { user: doc.user } : null);
    return {
      status: 'ok', found: true, docId, doc, url: this.documentUrl(docId), taskUrl: this.taskUrl(entry.task, docId),
      pdfUrl: doc.pdf ? this.fileUrl(doc.pdf.key) : null, waitingFor: entry.waitingFor,
    };
  }

  // The PO's own PDF (1.95), read on click:
  //   { status: 'ok', url, name } | { status: 'not_found' | 'no_pdf' | 'signed_out' | 'unavailable' | 'error' | 'disabled' }
  async poPdf(poNumber, { company = '' } = {}) {
    if (!this.canRead) return { status: 'disabled' };
    const po = String(poNumber);
    if (!/^\d+$/.test(po)) return { status: 'not_found' };
    let page;
    try {
      page = await this.findPage(po, company, { always: true });
    } catch (err) {
      return this.failure(err);
    }
    if (!page.found) return page.status === 'ok' ? { status: 'not_found', partial: !!page.partial, filtered: !!page.filtered, paged: !!page.paged, invoices: !!page.invoices } : page;
    const { doc, docId } = page;
    const prev = (await this.known.get().catch(() => ({})))[po];
    await this.known.merge({ [po]: { ...(prev?.docId === docId ? prev : null), docId, company: companyCode(doc.details?.company), state: doc.state, at: Date.now() } }).catch(() => {});
    const url = doc.pdf ? this.fileUrl(doc.pdf.key) : null;
    return url ? { status: 'ok', url, name: doc.pdf.name, unsure: !!doc.pdf.unsure } : { status: 'no_pdf' };
  }

  failure(err) {
    const status = statusOf(err);
    if (status === 'signed_out') this.changed({ status, okAt: 0, message: err.message, i18n: err.i18n || null, at: Date.now() });
    return { status, found: false, message: err?.message || String(err), i18n: err?.i18n || null };
  }

  // PO → its VDoc document: as this session saw it, else as remembered.
  async docIdOf(po, company = '') {
    return (this.approval(po, company) || this.approvals.get(po))?.docId || (await this.known.get().catch(() => ({})))[po]?.docId || null;
  }

  // The PO's page in VDoc, checked to be this PO's: the document remembered for it, else found by a read of the lists
  // or, when the organization names the invoices table (1.95), through one of its invoices (the table read meanwhile,
  // the pages in turn). A remembered one that turns out to be another's is forgotten and looked for again.
  //   { status: 'ok', found: true, docId, doc } | { status, found: false, partial?, invoices?, message? }
  async findPage(po, company, { always = false } = {}) {
    const remembered = await this.docIdOf(po, company);
    if (remembered) {
      // Asked from here on; a PO never asked is looked for by a read of its own (1.64.1: asked first, the read would have
      // found nothing new to read).
      this.asked.add(po);
      const doc = await this.readDocument(remembered, { first: true });
      if (isPageOf(doc, po, company)) return { status: 'ok', found: true, docId: remembered, doc };
      if (!doc?.ok) return unexpectedPage();
      this.approvals.delete(po);
      await this.known.merge({ [po]: null }).catch(() => {});
    }
    const listed = this.findInList(po, company, { always, remembered });
    return vdocInvoices() ? findEither(listed, this.findByInvoice(po, company)) : listed;
  }

  async findInList(po, company, { always, remembered }) {
    const since = Date.now();
    // A list cut by a VDoc filter or by its rows per page is read again: the user may have just changed that.
    const reading = this.refresh({ poNumbers: [po], force: !!remembered || this.state.filtered || this.state.paged, always });
    // The list names the page before the read's other pages: the user does not wait for those.
    const named = await this.listedDocument(po, company, reading);
    if (named && named !== remembered) {
      const doc = await this.readDocument(named, { first: true });
      if (isPageOf(doc, po, company)) return { status: 'ok', found: true, docId: named, doc };
    }
    await reading;
    if (this.state.status !== 'ok') return { status: this.state.status, found: false, message: this.state.message, i18n: this.state.i18n || null };
    const docId = await this.docIdOf(po, company);
    // VDoc's list may still name the page that was not this PO's.
    if (docId && docId !== remembered) {
      const read = this.lastDocs.get(String(docId));
      const doc = read?.at >= since ? read.doc : await this.readDocument(docId, { first: true });
      if (isPageOf(doc, po, company)) return { status: 'ok', found: true, docId, doc };
    }
    if (docId) return unexpectedPage();
    return { status: 'ok', found: false, partial: this.state.partial, filtered: this.state.filtered, paged: this.state.paged };
  }

  // The PO's document as the list of the read in progress names it, as soon as that list is read; else null.
  listedDocument(po, company, reading) {
    const mine = companyCode(company);
    const named = () => {
      const rows = (this.listRows || []).filter((r) => r.poNumber === po && (!mine || !companyCode(r.company) || companyCode(r.company) === mine));
      return rows.length === 1 ? rows[0].docId : null;
    };
    return new Promise((resolve) => {
      const done = (docId) => {
        this.removeEventListener('listed', check);
        resolve(docId);
      };
      const check = () => { if (named()) done(named()); };
      this.addEventListener('listed', check);
      reading.then(() => done(null), () => done(null));
      check();
    });
  }

  // The invoices table (null without it in the organization settings): invoice page paths by PO number (`pages`) and,
  // with the payment columns, its invoices (`rows`, 1.98). One read shared by the callers, kept INVOICES_MS for the
  // browser session (a short one a minute), never for another person; one begun with nobody known is shared only while
  // nobody is; a failed one is not kept. `force`: read it now. `account`: who it was read for (accountNow).
  invoiceData({ force = false } = {}) {
    const source = vdocInvoices();
    if (!source) return Promise.resolve(null);
    const key = JSON.stringify([this.origin, source]);
    const last = this.invoiceRead;
    const account = this.accountNow();
    if (last?.key === key && !this.changedSince(last.account) && isKnown(last.account) === isKnown(account)
      && (!last.done || (!force && Date.now() - last.at < invoicesKeptMs(last.partial)))) return last.data;
    const entry = { key, at: Date.now(), account, data: null, done: false, partial: null };
    entry.data = this.loadInvoices(source, entry, force).then((data) => {
      Object.assign(entry, { done: true, partial: data.partial });
      return data;
    }, (err) => {
      if (this.invoiceRead === entry) this.invoiceRead = null;
      throw err;
    });
    this.invoiceRead = entry;
    return entry.data;
  }

  invoiceTable() {
    return this.invoiceData().then((data) => data?.pages ?? null);
  }

  get someoneKnown() {
    return isKnown(this.accountNow());
  }

  // Who a read is made for: VDoc's name and Talentia's account, '' when not known, and what tells since whether that
  // changed.
  accountNow() {
    const { user, owner } = this.who();
    return { user, owner, changes: this.changes, signOuts: this.signOuts };
  }

  // Goes up when somebody else is seen: a page that shows invoices drops them then.
  get personChanges() {
    return this.accountNow().changes;
  }

  // Whether VDoc signed out, or somebody else was seen, since. A name or an account only known since is no change.
  changedSince(account) {
    const now = this.accountNow();
    return now.signOuts !== account.signOuts || now.changes !== account.changes;
  }

  async loadInvoices(source, entry, force) {
    const kept = !force && this.kept ? await this.kept.get().catch(() => null) : null;
    const now = this.accountNow();
    const tied = kept && this.tie(kept);
    if (kept?.key === entry.key && Date.now() - kept.at < invoicesKeptMs(kept.partial) && Array.isArray(kept.pages)
      && (tied === 'mine' || (tied === 'unknown' && !isKnown(now)))) {
      Object.assign(entry, { at: kept.at, account: now });
      return { pages: new Map(kept.pages), rows: kept.rows || null, partial: kept.partial || null, at: kept.at, account: now };
    }
    // Read again, once, when the account changes while it is read: what came is not the new one's.
    for (let tries = 0; ; tries++) {
      entry.account = this.accountNow();
      entry.at = Date.now();
      const read = await this.readInvoices(source);
      if (!this.changedSince(entry.account)) return this.keepInvoices(source, entry, read);
      if (tries) throw accountChanged();
    }
  }

  // Kept as the invoices of the person known when their read began. With nobody known then, whoever is known since may
  // not be the one they were read for: kept as nobody's for the browser session only.
  async keepInvoices(source, { key, at, account }, { pages, rows, partial }) {
    const now = this.accountNow();
    const [user, owner] = isKnown(account) ? [account.user || now.user, account.owner || now.owner] : ['', ''];
    if (this.kept) await this.kept.set({ key, at, user, owner, pages: [...pages], rows, partial }).catch(() => {});
    // A list that did not give all its rows never replaces what was read before.
    if (rows && this.ledger && !partial && isKnown(account)) {
      await this.ledger.update((saved) => {
        // Checked again here: the account may have changed while this waited its turn.
        if (this.changedSince(account)) return saved;
        const table = this.paymentsTable(source);
        const tied = saved ? this.tie(saved) : 'unknown';
        // Never mixed with another's, and nothing written over what can't be told apart yet, nor over a later read.
        if (tied === 'unsure' || (tied === 'mine' && saved.table === table && saved.readAt > at)) return saved;
        const base = tied === 'other' ? null : saved;
        const by = owner || base?.owner;
        const name = user || base?.user;
        return { ...mergePayments(base, rows, at, table), ...(name ? { user: name } : {}), ...(by ? { owner: by } : {}) };
      }).catch(() => {});
    }
    return { pages, rows, partial, at, account };
  }

  // A table that gives fewer rows than it has is read once more, after a moment and in its turn; the fuller answer is
  // kept, marked when still short.
  async readInvoices(source) {
    const { scope, table, payments, ...columns } = source;
    const read = async () => {
      const body = await this.page('/vdoc/navigation/sql', { scopeURI: scope, commandId: table }, 'VDoc invoices', { accept: 'json', ajax: true });
      const pages = parseVdocInvoices(body, columns, this.origin);
      if (!pages) throw new TalentiaError(ErrorKind.PROTOCOL, 'VDoc did not show its invoice list as expected.', { i18n: { key: 'err.vdocInvoices' } });
      const rows = payments ? parsePaymentRows(body, source, this.origin) : null;
      return { pages, rows, partial: pages.partial || null };
    };
    const first = await read();
    if (!first.partial) return first;
    await new Promise((resolve) => { setTimeout(resolve, this.retryMs); });
    try {
      const again = await inTurn(read, { first: true });
      return (again.partial?.got ?? Infinity) >= first.partial.got ? again : first;
    } catch (err) {
      if (err?.kind === ErrorKind.SIGNED_OUT) throw err;
      return first;
    }
  }

  paymentsTable({ scope, table }) {
    return JSON.stringify([this.origin, scope, table]);
  }

  // How invoices saved with VDoc's `user` and Talentia's `owner` relate to the person using PO Boost now: 'mine',
  // 'other' (one of the two is another's, whatever the other says), 'unsure' (can't be told yet) or 'unknown' (saved
  // with neither, by 1.98 or 1.99). A browser profile can be shared. Those saved with neither are not shown by
  // themselves, only with a read that works; they are then assumed to be of the person who reads, and kept as theirs:
  // nothing can prove it, and VDoc no longer gives their older years.
  tie(saved) {
    const { user, owner, name } = this.who();
    if (saved?.owner && owner && saved.owner !== owner) return 'other';
    // Of the person before, the account now not known yet: never shown, even when VDoc's session is still theirs.
    if (saved?.owner && saved.owner === this.leftOwner && !(saved.user && user && !samePerson(saved.user, user))) return 'unsure';
    if (saved?.user && user) return samePerson(saved.user, user) ? 'mine' : 'other';
    if (saved?.owner && owner) return 'mine';
    if (saved?.user) return samePerson(saved.user, name) ? 'mine' : 'unsure';
    return saved?.owner ? 'unsure' : 'unknown';
  }

  // The invoices kept on this device for the settings' table, whoever read them.
  async savedTable() {
    const source = vdocInvoices();
    if (!source?.payments || !this.ledger) return null;
    const saved = await this.ledger.get().catch(() => null);
    return saved?.table === this.paymentsTable(source) ? saved : null;
  }

  // The invoices read before, kept on this device: { readAt, rows } (see savedRows), or null. Only the person's own.
  // No request to VDoc.
  async savedPayments() {
    const saved = await this.savedTable();
    return saved && this.tie(saved) === 'mine' ? { readAt: saved.readAt, rows: savedRows(saved) } : null;
  }

  // The invoices with their payment (1.98), read now unless read in the last INVOICES_MS (`force`: read now):
  //   { status: 'ok', readAt, rows, partial? } | { status: 'signed_out' | 'unavailable' | 'error' | 'disabled', message?, i18n? }
  // `partial` ({ got, total }): the table did not give all its rows. `known`: read for a person known when it began.
  async readPayments({ force = false } = {}) {
    const source = vdocInvoices();
    if (!source?.payments || !this.canRead) return { status: 'disabled' };
    let data;
    let saved;
    try {
      // Checked last, once everything was waited for: read again, once, when the account changed since the read began.
      for (let tries = 0; ; tries++) {
        data = await this.invoiceData({ force: force || tries > 0 });
        if (!data?.rows) throw new TalentiaError(ErrorKind.PROTOCOL, 'VDoc’s invoice list lacks the payment columns.', { i18n: { key: 'err.vdocPayments' } });
        saved = await this.savedTable();
        if (!this.changedSince(data.account)) break;
        if (tries) throw accountChanged();
      }
    } catch (err) {
      return this.failure(err);
    }
    const known = isKnown(data.account);
    const tied = saved && this.tie(saved);
    // Read later by another tab.
    if (tied === 'mine' && saved.readAt > data.at) return { status: 'ok', known, readAt: saved.readAt, rows: savedRows(saved) };
    const merged = mergePayments(tied === 'mine' || tied === 'unknown' ? saved : null, data.rows, data.at, this.paymentsTable(source), { partial: !!data.partial });
    return { status: 'ok', known, readAt: merged.readAt, rows: savedRows(merged), ...(data.partial ? { partial: data.partial } : {}) };
  }

  invoiceUrl(path) {
    return typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') ? `${this.origin}${path}` : null;
  }

  // The PO's page through one of its invoices: found, checked like any other; an unexpected one when its invoices lead
  // to none; null when no invoice of it is known. The table's first, then those read before (with the payment columns):
  // a new fiscal year's table no longer has last year's. Stops once VDoc answered anyone with its sign-in page.
  async findByInvoice(po, company) {
    const signOuts = this.signOuts;
    const goOn = () => { if (this.signOuts !== signOuts) throw signedOutError('VDoc invoice page'); };
    const listed = (await this.invoiceTable())?.get(po) || [];
    // Only the way to a page, read and checked in this session: another's saved rows are left out.
    const saved = await this.savedTable();
    const before = (saved && this.tie(saved) !== 'other' ? savedRows(saved) : []).filter((r) => r.po === po && r.path).map((r) => r.path);
    const paths = [...new Set([...listed, ...before])];
    const tried = new Set();
    for (const path of paths.slice(0, MAX_INVOICE_PAGES)) {
      goOn();
      const docId = vdocPoOfInvoice(await this.page(path, null, 'VDoc invoice page', { first: true, has: (html) => !!vdocPoOfInvoice(html, vdocAppPath()) }), vdocAppPath());
      if (!docId || tried.has(docId)) continue;
      tried.add(docId);
      goOn();
      const doc = await this.readDocument(docId, { first: true });
      if (isPageOf(doc, po, company)) return { status: 'ok', found: true, docId, doc };
    }
    return paths.length ? unexpectedPage() : null;
  }
}

// The PO → document memory to store: valid entries only, the most recent first, for at most KEEP_MS; text fields
// bounded, approvers as { level, name } only.
export function pruneKnown(known) {
  const now = Date.now();
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const entries = Object.entries(known || {})
    .filter(([po, v]) => /^\d+$/.test(po) && /^\d+$/.test(String(v?.docId ?? '')) && now - (Number(v.at) || 0) < KEEP_MS)
    .map(([po, v]) => {
      const entry = { docId: String(v.docId), state: text(v.state, 200) || '', at: Number(v.at) };
      if (companyCode(v.company)) entry.company = companyCode(v.company);
      if (typeof v.step === 'string') entry.step = text(v.step, 200);
      if (typeof v.rowKey === 'string') entry.rowKey = text(v.rowKey, 600);
      if (Number(v.docAt) > 0) entry.docAt = Number(v.docAt);
      if (Array.isArray(v.approvers)) {
        entry.approvers = v.approvers.filter((a) => Number.isInteger(Number(a?.level)) && typeof a?.name === 'string')
          .slice(0, 8).map((a) => ({ level: Number(a.level), name: a.name.slice(0, 120) }));
      }
      return [po, entry];
    });
  entries.sort((a, b) => b[1].at - a[1].at);
  return Object.fromEntries(entries.slice(0, MAX_KNOWN));
}
