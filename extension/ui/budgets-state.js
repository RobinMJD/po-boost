// The user's budget lines and which PO is on which, for every page (1.93, lib/budget-book.js): `ctx.budgets`. It reads
// what this browser keeps (the lines, the links made by hand, the POs' lines read so far), follows its changes, and works
// out each PO's lines once. Events: 'change'. Nothing is read from Talentia but what readLines() is asked for, and nothing
// is ever written there.
import {
  BOOK_KEYS, bookOf, linksOf, bookEngine, allocate, bookView, bookAlerts, bookImpact, convertedBook, linesToRead, withLinks, partsFor, lineOfId, withBookLine,
} from '../lib/budget-book.js';
import { BUDGET_KEYS, OLD_KEYS, PO_LINES_FRESH_MS, MAX_LINE_READS, lineRefOf, poLinesOf, withPoLines } from '../lib/budget-ledger.js';
import { insights, factsOf, financeOf, fiscalYear } from '../lib/insights.js';
import { ledgerValues } from '../lib/ledger.js';
import { orderKey } from '../lib/po-key.js';
import { isOn } from '../lib/features.js';
import { todayIso } from '../lib/format.js';
import { collectOrderLines } from '../lib/po-lines-export.js';
import { showBudgetColumn } from '../lib/stages.js';

const FOLLOWED = Object.freeze([BOOK_KEYS.book, BOOK_KEYS.links, BUDGET_KEYS.poLines]);

// The lines of a PO of the lists, and a line's name, for what draws a row without its page's context (columns, filters).
let current = null;
export const budgetIdsOf = (o) => current?.idsOf(o) || [];
export const budgetNameOf = (id) => current?.lineOf(id)?.name || '';

export function createBudgets(ctx, store) {
  const events = new EventTarget();
  let kept = { book: null, links: null, poLines: null };
  let engine = null;
  let made = '';
  let rows = new WeakMap();
  // The facts of the ledger last asked for (a page asks at each draw).
  let ledgerFacts = null;
  let views = new Map();
  let reading = null;
  let ledgerRead = null;

  const prefs = () => financeOf(ctx.settings);
  const forget = () => {
    engine = null;
    rows = new WeakMap();
    views = new Map();
  };

  const self = {
    addEventListener: (...a) => events.addEventListener(...a),
    removeEventListener: (...a) => events.removeEventListener(...a),
    keys: FOLLOWED,
    ready: false,
    get on() { return isOn(ctx.settings, 'budgets'); },
    // Whether budget lines show anywhere but on their page: the feature on, and one line at least.
    get active() { return self.on && self.book.lines.length > 0; },
    get book() { return bookOf(kept.book); },
    get links() { return linksOf(kept.links); },
    get ref() { return lineRefOf(ctx.config?.org); },
    get engine() {
      const start = prefs().fyStart;
      const now = `${start}|${JSON.stringify(ctx.config?.org?.budgets?.lineRef || null)}`;
      if (!engine || made !== now) {
        forget();
        engine = bookEngine({ book: kept.book, links: kept.links, poLines: poLinesOf(kept.poLines), ref: self.ref, fyStart: start });
        made = now;
      }
      return engine;
    },
    year: () => fiscalYear(todayIso(), prefs().fyStart).first,
    lineOf: (id) => lineOfId(self.engine, id),

    // Lists and pages show or hide what budget lines add (the PO list's column and filter).
    sync() { showBudgetColumn(self.active); },

    // The figures of every PO the ledger holds, whatever its date, its company and whose it is: a budget line has no
    // company, so its figures are the same on every page, whatever company a page is filtered on.
    facts(ledger) {
      const key = `${todayIso()}|${prefs().fyStart}`;
      if (!ledgerFacts || ledgerFacts.ledger !== ledger || ledgerFacts.key !== key) {
        const { facts } = insights(ledger, { today: todayIso(), scope: 'all', period: 'all', fyStart: prefs().fyStart });
        ledgerFacts = { ledger, key, facts };
        views = new Map();
      }
      return ledgerFacts.facts;
    },
    // The lines of fiscal year `fy` with what the ledger's POs do to them.
    view(ledger, { fy = self.year() } = {}) {
      const e = self.engine;
      const facts = self.facts(ledger);
      const key = `${fy}|${prefs().alertPct}`;
      if (!views.has(key)) views.set(key, bookView(e, facts, { fy, today: todayIso(), alertPct: prefs().alertPct }));
      return views.get(key);
    },
    alerts: (ledger) => (self.active ? bookAlerts(self.view(ledger)) : []),
    impact: (ledger, options) => bookImpact(self.engine, self.facts(ledger), { today: todayIso(), alertPct: prefs().alertPct, ...options }),

    // A PO of the lists: its figures, and which lines it is on ({ ids, entries, how… }, lib/budget-book.js allocate).
    factOf(o) {
      const e = self.engine;
      let fact = rows.get(o);
      if (!fact) {
        fact = factsOf(o.ledger && typeof o.ledger === 'object' ? o.ledger : { ...ledgerValues(o), firstSeen: o.firstSeen });
        rows.set(o, fact);
      }
      return { fact, allocation: allocate(e, fact) };
    },
    idsOf: (o) => (o && self.active ? self.factOf(o).allocation.ids : []),
    factAllocation: (fact) => allocate(self.engine, fact),
    partsOf: (fact) => partsFor(self.engine, fact),

    // The ledger, for what needs every PO outside the pages that hold it: read once, again after it changed.
    ledger() {
      ledgerRead ||= store.get(store.KEYS.ledger, null).catch((err) => { ledgerRead = null; throw err; });
      return ledgerRead;
    },

    // Links made by hand: Map key → parts, null for none (the automatic one again). Resolves to what they were, to undo.
    async link(entries) {
      const before = new Map([...entries].map(([key]) => [key, self.links.pos[key]?.parts || null]));
      const next = await store.update(BOOK_KEYS.links, (v) => withLinks(v, entries), null);
      took({ links: next });
      return before;
    },
    async addLine(line) {
      const next = await store.update(BOOK_KEYS.book, (v) => withBookLine(v, line), null);
      took({ book: next });
    },

    // ---------- the POs' lines (their external reference, amounts and dates)
    get reading() { return reading; },
    toRead: (facts, fy) => linesToRead(self.engine, facts, { fy, now: Date.now(), freshMs: PO_LINES_FRESH_MS, max: MAX_LINE_READS }),
    // Reads the lines of POs `keys` from Talentia, one at a time. Resolves to { read, stopped, signedOut }.
    async readLines(keys, { listed = new Map(), labels = new Map() } = {}) {
      if (reading) return { read: 0, busy: true };
      if (ctx.service.state.status !== 'connected') return { read: 0, signedOut: true };
      const stop = new AbortController();
      reading = { done: 0, total: keys.length, stop: () => stop.abort() };
      events.dispatchEvent(new Event('reading'));
      try {
        const items = keys.map((key) => {
          const i = key.lastIndexOf('|');
          const order = listed.get(key) || { company: key.slice(0, i), number: key.slice(i + 1) };
          return { key, order, readable: !!order.id };
        });
        const got = await collectOrderLines({
          service: ctx.service, items, busy: () => !!ctx.sending || ctx.attaching > 0, signal: stop.signal,
          onProgress: ({ done, toRead }) => {
            reading = { ...reading, done, total: toRead || keys.length };
            events.dispatchEvent(new Event('reading'));
          },
        });
        const next = await store.update(BUDGET_KEYS.poLines, (v) => withPoLines(v, got.lines, { labels }), null);
        took({ poLines: next });
        const missing = [...got.lines.values()].map((v) => v?.missing);
        return { read: missing.filter((m) => !m).length, failed: missing.filter(Boolean).length, stopped: !!got.stopped, signedOut: missing.includes('signedOut') };
      } finally {
        reading = null;
        events.dispatchEvent(new Event('reading'));
      }
    },
    // A PO's lines read by another page: kept, so that they need not be read again.
    async keepLines(order, lines) {
      if (!self.active || !Array.isArray(lines) || !lines.length) return;
      const next = await store.update(BUDGET_KEYS.poLines, (v) => withPoLines(v, [[orderKey(order), { lines }]], { labels: new Map([[orderKey(order), order.description]]) }), null);
      took({ poLines: next });
    },
    async dismissNotice() {
      const next = await store.update(BOOK_KEYS.book, (v) => ({ ...bookOf(v), notice: false }), null);
      took({ book: next });
    },

    // What this browser keeps, once at start: what earlier versions kept is taken in (theirs is left for a return to one),
    // and VDoc's figures, which nothing shows any more, are removed.
    async load() {
      const [book, links, poLines, oldLines, oldFile] = await Promise.all([
        store.get(BOOK_KEYS.book, null), store.get(BOOK_KEYS.links, null), store.get(BUDGET_KEYS.poLines, null), store.get(store.KEYS.budgets, null), store.get(BUDGET_KEYS.file, null),
      ]);
      kept = { book, links, poLines };
      const old = { oldLines, oldFile, fy: self.year() };
      if (convertedBook(book, old)) kept.book = await store.update(BOOK_KEYS.book, (v) => convertedBook(v, old) || v, null);
      self.ready = true;
      forget();
      self.sync();
      store.forget([...OLD_KEYS, 'vdocBudgets']).catch(() => {});
    },
    async refresh() {
      const [book, links, poLines] = await Promise.all(FOLLOWED.map((key) => store.get(key, null)));
      took({ book, links, poLines });
    },
    follow(changes) {
      if (changes[store.KEYS.ledger]) ledgerRead = null;
      if (!FOLLOWED.some((key) => changes[key])) return;
      const next = {};
      if (changes[BOOK_KEYS.book]) next.book = changes[BOOK_KEYS.book].newValue ?? null;
      if (changes[BOOK_KEYS.links]) next.links = changes[BOOK_KEYS.links].newValue ?? null;
      if (changes[BUDGET_KEYS.poLines]) next.poLines = changes[BUDGET_KEYS.poLines].newValue ?? null;
      took(next);
    },
  };

  function took(next) {
    const changed = Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(kept[k]));
    if (!changed.length) return;
    kept = { ...kept, ...Object.fromEntries(changed) };
    forget();
    self.sync();
    events.dispatchEvent(new Event('change'));
  }
  current = self;
  return self;
}
