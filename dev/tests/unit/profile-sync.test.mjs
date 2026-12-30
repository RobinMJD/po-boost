import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  stamp, mergeCollection, dropExpired, compareVersions, encodeDoc, decodeDoc, fitDoc, staleKeys, emptyDoc, SyncCopyError,
  META_KEY, chunkKey, DAY_MS, TOMB_DAYS, SYNC_FORMAT,
} from '../../../extension/lib/profile-sync.js';
import { collectionNamed, combineNotes, LEAVE_OUT, COLLECTIONS, DATA_KEYS, SYNC_KEYS } from '../../../extension/lib/profile-sync-data.js';
import { KEYS } from '../../../extension/lib/store.js';
import { savedViewsOf } from '../../../extension/lib/saved-views.js';
import { exchangePage } from '../../../extension/lib/profile-sync-page.js';
import { usePrefsStorage, PREFS_KEY } from '../../../extension/lib/prefs-memory.js';
import { deviceNameOf, stateOf } from '../../../extension/lib/profile-sync-run.js';
import { createAccountCheck, domainOf, isWorkAccountId, LOOKUP_ORIGIN } from '../../../extension/lib/sync-account.js';
import { policySyncOf, syncProblems, syncRules, syncSectionOf, syncWanted } from '../../../extension/lib/sync-policy.js';

const T0 = Date.UTC(2026, 10, 2, 9, 0);
const H = 3600000;
const PO = '999001|90001';

// One computer's collection: its ledger stamped as its values are, then merged with the synced copy's items.
function side(device, col, values, ledger = undefined, t = T0) {
  return stamp(ledger, { [col]: { items: values } }, { now: t, device }).ledger[col];
}

describe('profile sync: versions and stamping', () => {
  it('stamps the values as sync is turned on (m), then each change and deletion as it happens', () => {
    const first = stamp(undefined, { notes: { items: { [PO]: 'a' } } }, { now: T0, device: 'dA' });
    assert.equal(first.stamped, 1);
    assert.equal(first.ledger.notes[PO].m, 1);
    const same = stamp(first.ledger, { notes: { items: { [PO]: 'a' } } }, { now: T0 + H, device: 'dA' });
    assert.equal(same.stamped, 0);
    const edited = stamp(first.ledger, { notes: { items: { [PO]: 'b' } } }, { now: T0 + H, device: 'dA' });
    assert.equal(edited.ledger.notes[PO].m, undefined);
    assert.equal(edited.ledger.notes[PO].t, T0 + H);
    const gone = stamp(edited.ledger, { notes: { items: {} } }, { now: T0 + 2 * H, device: 'dA' });
    assert.equal(gone.ledger.notes[PO].z, 1);
  });

  it('a real change beats one stamped as sync was turned on; between two of those, the older stays', () => {
    assert.ok(compareVersions({ t: 1, d: 'a' }, { t: 9, d: 'b', m: 1 }) > 0);
    assert.ok(compareVersions({ t: 1, d: 'a', m: 1 }, { t: 9, d: 'b', m: 1 }) > 0);
    assert.ok(compareVersions({ t: 1, d: 'a' }, { t: 9, d: 'b' }) < 0);
    assert.ok(compareVersions({ t: 1, d: 'a', z: 1, s: 1 }, { t: 9, d: 'b' }) > 0);
  });
});

describe('profile sync: merging', () => {
  it('the newest change wins, a deletion included, and only what changes here is applied', () => {
    const remote = { [PO]: { t: T0 + 2 * H, d: 'dB', x: 'from B' }, '999001|90002': { t: T0 + 3 * H, d: 'dB', z: 1 } };
    const ledger = side('dA', 'notes', { [PO]: 'from A', '999001|90002': 'old' });
    const r = mergeCollection({ ledger, values: { [PO]: 'from A', '999001|90002': 'old' }, remote, rule: {}, device: 'dA' });
    assert.deepEqual(r.apply, { [PO]: 'from B', '999001|90002': undefined });
    assert.equal(r.items['999001|90002'].z, 1);
  });

  it('a value here that is newer stays, and is what the copy then holds', () => {
    let ledger = side('dA', 'rates', { [PO]: 1.1 });
    ledger = stamp({ rates: ledger }, { rates: { items: { [PO]: 1.2 } } }, { now: T0 + 5 * H, device: 'dA' }).ledger.rates;
    const r = mergeCollection({ ledger, values: { [PO]: 1.2 }, remote: { [PO]: { t: T0 + H, d: 'dB', x: 1.3 } }, device: 'dA' });
    assert.deepEqual(r.apply, {});
    assert.equal(r.items[PO].x, 1.2);
  });

  it('a note changed on two computers since the last sync keeps both texts, with where and when the newer was written', () => {
    const notes = collectionNamed('notes');
    // Synced once: both agree on "start".
    const base = mergeCollection({ ledger: side('dA', 'notes', { [PO]: 'start' }), values: { [PO]: 'start' }, remote: {}, device: 'dA' });
    const ledgerA = stamp({ notes: base.ledger }, { notes: { items: { [PO]: 'start, A' } } }, { now: T0 + H, device: 'dA' }).ledger.notes;
    const remote = { [PO]: { t: T0 + 2 * H, d: 'dB', x: 'start, B' } };
    const env = { lang: 'en', deviceName: (id) => (id === 'dB' ? 'Edge · Windows' : 'Chrome · macOS') };
    const r = mergeCollection({ ledger: ledgerA, values: { [PO]: 'start, A' }, remote, rule: notes, device: 'dA', env });
    const text = r.apply[PO];
    assert.match(text, /^start, A\n\n— From Edge · Windows, \d{4}-\d{2}-\d{2} —\nstart, B$/);
    // The other computer then gets the same text: nothing more to combine.
    const again = mergeCollection({ ledger: r.ledger, values: { [PO]: text }, remote: r.items, rule: notes, device: 'dA', env });
    assert.deepEqual(again.apply, {});
  });

  it('an edit beats a deletion for notes, and a text holding the other is kept as it is', () => {
    assert.equal(combineNotes({ z: 1, t: 2, d: 'a' }, { x: 'kept', t: 1, d: 'b' }), 'kept');
    assert.equal(combineNotes({ x: 'abc and more', t: 1, d: 'a' }, { x: 'abc', t: 2, d: 'b' }), 'abc and more');
    assert.match(combineNotes({ x: 'un', t: 1, d: 'a' }, { x: 'deux', t: 2, d: 'b' }, { lang: 'fr' }), /— Depuis un autre ordinateur, le \d{4}-\d{2}-\d{2} —/);
    // Too long together: the newer text whole, the older one cut where marked.
    const long = combineNotes({ x: 'a'.repeat(4000), t: 1, d: 'a' }, { x: 'b'.repeat(4000), t: 2, d: 'b' });
    assert.equal(long.length, 5000);
    assert.match(long, /^a+ \[…\]\n\n— /);
    assert.ok(long.endsWith(`\n${'b'.repeat(4000)}`));
    // No room for any of the older one: the newer note alone, never cut.
    for (const n of [4960, 5000]) {
      assert.equal(combineNotes({ x: 'a'.repeat(4000), t: 1, d: 'a' }, { x: 'b'.repeat(n), t: 2, d: 'b' }), 'b'.repeat(n));
    }
  });

  it('joining: what was synced first stays over what another computer had before it turned sync on', () => {
    const ledgerB = side('dB', 'prefs', { lang: 'en' }, undefined, T0 + DAY_MS);
    const remote = { lang: { t: T0, d: 'dA', m: 1, x: 'fr' } };
    const r = mergeCollection({ ledger: ledgerB, values: { lang: 'en' }, remote, device: 'dB' });
    assert.deepEqual(r.apply, { lang: 'fr' });
  });

  it('a draft sent on one computer never comes back, even edited later on another', () => {
    const drafts = collectionNamed('drafts');
    const draft = { id: 'd1', description: 'ACME licences', lines: [] };
    const stored = { [KEYS.drafts]: { d1: draft }, [KEYS.history]: [{ draftId: 'd1' }] };
    const read = drafts.read(stored);
    assert.deepEqual(read.items, {});
    assert.ok(read.sent.has('d1'));
    const ledgerA = stamp({ drafts: { d1: { t: T0, d: 'dA', h: 'x', b: 'x' } } }, { drafts: read }, { now: T0 + H, device: 'dA' }).ledger.drafts;
    assert.equal(ledgerA.d1.s, 1);
    const sentItem = { ...ledgerA.d1 };
    delete sentItem.h;
    // B edited it after A sent it: still removed on B.
    const ledgerB = side('dB', 'drafts', { d1: { ...draft, description: 'ACME licenses, more' } }, { drafts: { d1: { t: T0, d: 'dA', h: 'y', b: 'y' } } }, T0 + 2 * H);
    const r = mergeCollection({ ledger: ledgerB, values: { d1: { ...draft, description: 'ACME licenses, more' } }, remote: { d1: sentItem }, rule: drafts, device: 'dB' });
    assert.ok(Object.hasOwn(r.apply, 'd1') && r.apply.d1 === undefined);
    // Written back: removed, unless it is the draft open there.
    const next = { [KEYS.drafts]: { d1: draft }, [KEYS.history]: [], [KEYS.journals]: {}, [KEYS.activeDraft]: null };
    drafts.write(next, { apply: r.apply });
    assert.deepEqual(next[KEYS.drafts], {});
    const open = { [KEYS.drafts]: { d1: draft }, [KEYS.history]: [], [KEYS.journals]: {}, [KEYS.activeDraft]: 'd1' };
    drafts.write(open, { apply: r.apply });
    assert.ok(open[KEYS.drafts].d1);
  });

  it('a draft whose send reached Talentia is never written, whatever the copy says', () => {
    const drafts = collectionNamed('drafts');
    const next = { [KEYS.drafts]: {}, [KEYS.history]: [], [KEYS.journals]: { d2: { phase: 'header_created' } }, [KEYS.activeDraft]: null };
    drafts.write(next, { apply: { d2: { id: 'd2', description: 'ACME' } } });
    assert.deepEqual(next[KEYS.drafts], {});
  });

  it('old tombstones are dropped after their time; a sent draft\'s are kept a year', () => {
    const items = { a: { t: T0, d: 'x', z: 1 }, b: { t: T0, d: 'x', z: 1, s: 1 }, c: { t: T0, d: 'x', x: 1 } };
    const later = dropExpired(items, T0 + (TOMB_DAYS + 1) * DAY_MS);
    assert.deepEqual(Object.keys(later).sort(), ['b', 'c']);
    assert.equal(dropExpired(items, T0 + DAY_MS), items);
  });
});

describe('profile sync: company choices (one code, or a list from 1.84)', () => {
  const page = collectionNamed('page');
  const companies = collectionNamed('companies');
  const both = (a, b) => {
    const la = side('dA', 'page', page.read(a).items);
    const ra = mergeCollection({ ledger: la, values: page.read(a).items, remote: {}, device: 'dA' });
    const later = T0 + H;
    const lb = stamp({ page: side('dB', 'page', { 'orders.company|*': 1 }) }, { page: { items: page.read(b).items } }, { now: later, device: 'dB' }).ledger.page;
    return mergeCollection({ ledger: lb, values: page.read(b).items, remote: ra.items, device: 'dB' });
  };

  it('reads a single code and a list alike, and "all" as its own element', () => {
    assert.deepEqual(Object.keys(page.read({ [SYNC_KEYS.page]: { prefs: { 'orders.company': '999001' } } }).items).filter((k) => k.startsWith('orders')), ['orders.company|999001']);
    assert.deepEqual(Object.keys(page.read({ [SYNC_KEYS.page]: { prefs: { 'orders.company': ['999001', '999002'] } } }).items).filter((k) => k.startsWith('orders')), ['orders.company|999001', 'orders.company|999002']);
    assert.deepEqual(Object.keys(page.read({ [SYNC_KEYS.page]: { prefs: {} } }).items).filter((k) => k.startsWith('orders')), ['orders.company|*']);
  });

  it('reads a choice kept by an earlier version or by an address as 1.84 does: "all", "A,B"', () => {
    const codes = (v) => Object.keys(page.read({ [SYNC_KEYS.page]: { prefs: { 'orders.company': v } } }).items).filter((k) => k.startsWith('orders'));
    assert.deepEqual(codes('all'), ['orders.company|*']);
    assert.deepEqual(codes(''), ['orders.company|*']);
    assert.deepEqual(codes(null), ['orders.company|*']);
    assert.deepEqual(codes([]), ['orders.company|*']);
    assert.deepEqual(codes('999002,999001'), ['orders.company|999001', 'orders.company|999002']);
  });

  it('combines the codes chosen on both computers, back as 1.84 keeps them: sorted, null for all', () => {
    const r = both({ [SYNC_KEYS.page]: { prefs: { 'orders.company': '999002' } } }, { [SYNC_KEYS.page]: { prefs: { 'orders.company': ['999001'] } } });
    const list = { [SYNC_KEYS.page]: { hideMoney: false, prefs: { 'orders.company': ['999001'] } } };
    page.write(list, { items: r.items, apply: r.apply });
    assert.deepEqual(list[SYNC_KEYS.page].prefs['orders.company'], ['999001', '999002']);
    const one = { [SYNC_KEYS.page]: { hideMoney: false, prefs: { 'orders.company': '999001' } } };
    page.write(one, { items: { ...r.items }, apply: { 'orders.company|999002': 1 } });
    assert.deepEqual(one[SYNC_KEYS.page].prefs['orders.company'], ['999001', '999002']);
    const all = { [SYNC_KEYS.page]: { hideMoney: false, prefs: { 'orders.company': ['999001'] } } };
    page.write(all, { items: { 'orders.company|*': { v: 1, t: T0 + 3 * H, d: 'dA' } }, apply: { 'orders.company|*': 1 } });
    assert.equal(all[SYNC_KEYS.page].prefs['orders.company'], null);
  });

  it('the page bridge: a single code kept by an earlier version goes out as a list, a synced list comes back as 1.84 keeps it', async () => {
    const mem = new Map();
    const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
    const data = { [SYNC_KEYS.state]: { on: true } };
    const get = async (k, d) => (k in data ? structuredClone(data[k]) : d);
    const update = async (k, fn, d) => { data[k] = fn(k in data ? data[k] : d); };
    mem.set(PREFS_KEY, JSON.stringify({ 'orders.company': '999001', 'finance.company': 'all' }));
    usePrefsStorage(storage);
    try {
      assert.equal(await exchangePage({ get, update, storage }), 'sent');
      assert.deepEqual(data[SYNC_KEYS.page].prefs, { 'orders.company': ['999001'], 'finance.company': null });
      data[SYNC_KEYS.page] = { hideMoney: false, prefs: { 'orders.company': ['999002', '999001'], 'finance.company': ['999003'] } };
      assert.equal(await exchangePage({ get, update, storage }), 'applied');
      const kept = JSON.parse(mem.get(PREFS_KEY));
      assert.deepEqual(kept['orders.company'], ['999001', '999002']);
      assert.deepEqual(kept['finance.company'], ['999003']);
      assert.equal(await exchangePage({ get, update, storage }), '');
      // The data another person's once read (1.100): nothing put in the page's storage.
      data[SYNC_KEYS.page] = { hideMoney: true, prefs: { 'orders.company': ['999009'] } };
      const before = [...mem];
      await assert.rejects(exchangePage({ get, update, whileOurs: async () => { throw new Error('stale'); }, storage }), /stale/);
      assert.deepEqual([...mem], before);
    } finally {
      usePrefsStorage(null);
    }
  });

  it('"all" chosen after every code wins; "all" as sync was turned on does not', () => {
    const items = { '999001': { t: T0, d: 'a', x: 1 }, '*': { t: T0 + H, d: 'b', x: 1 } };
    const next = { [KEYS.settings]: { companies: ['999001'] } };
    companies.write(next, { items, apply: { '*': 1 } });
    assert.equal(next[KEYS.settings].companies, null);
    const joined = { [KEYS.settings]: { companies: null } };
    companies.write(joined, { items: { ...items, '*': { t: T0 + H, d: 'b', m: 1, x: 1 } }, apply: { '999001': 1 } });
    assert.deepEqual(joined[KEYS.settings].companies, ['999001']);
  });
});

describe('profile sync: the synced copy', () => {
  const doc = (n = 3) => ({
    ...emptyDoc(), at: T0, by: 'dA', devices: { dA: { name: 'Chrome · macOS', at: T0 } },
    c: { notes: Object.fromEntries(Array.from({ length: n }, (_, i) => [`999001|${90000 + i}`, { t: T0, d: 'dA', x: `note ${i} ${'x'.repeat(i % 50)}` }])) },
  });

  it('is gzipped in parts with a checksum, and read back the same', async () => {
    const d = doc(800);
    const enc = await encodeDoc(d, { chunk: 1000 });
    assert.ok(enc.meta.n > 1);
    const { doc: back } = await decodeDoc(enc.items);
    assert.deepEqual(back.c, d.c);
  });

  it('a part missing or not matching its checksum is damaged; a later format is never overwritten', async () => {
    const enc = await encodeDoc(doc(800), { chunk: 1000 });
    const missing = { ...enc.items };
    delete missing[chunkKey(1)];
    await assert.rejects(decodeDoc(missing), (e) => e instanceof SyncCopyError && e.code === 'damaged');
    const changed = { ...enc.items, [chunkKey(0)]: `A${enc.items[chunkKey(0)].slice(1)}` };
    await assert.rejects(decodeDoc(changed), (e) => e.code === 'damaged');
    const newer = { ...enc.items, [META_KEY]: { ...enc.meta, v: SYNC_FORMAT + 1 } };
    await assert.rejects(decodeDoc(newer), (e) => e.code === 'newer');
    assert.deepEqual(await decodeDoc({}), { doc: null, meta: null });
  });

  it('leaves whole collections out, the least needed first, when it does not fit', async () => {
    const big = { ...doc(5), c: { ...doc(5).c, drafts: { d1: { t: T0, d: 'dA', x: { blob: crypto.getRandomValues(new Uint8Array(6000)).join(',') } } } } };
    const small = (await encodeDoc(doc(5))).bytes;
    const fitted = await fitDoc(big, small + 500, LEAVE_OUT);
    assert.deepEqual(fitted.leftOut, ['drafts']);
    assert.ok(fitted.encoded.bytes <= small + 500);
    await assert.rejects(fitDoc(big, 10, LEAVE_OUT), (e) => e.code === 'full');
  });

  it('removes the parts no longer used', async () => {
    const before = { [META_KEY]: {}, [chunkKey(0)]: 'a', [chunkKey(1)]: 'b', other: 1 };
    assert.deepEqual(staleKeys(before, { [META_KEY]: {}, [chunkKey(0)]: 'a' }), [chunkKey(1)]);
  });
});

describe('profile sync: what is synced', () => {
  it('never reads or writes what Talentia holds, nor what waits to be written to it', () => {
    for (const k of [KEYS.listSnapshot, KEYS.listSnapshotFull, KEYS.exportCache, 'companionExportCache', 'listSnapshotFull', KEYS.people, KEYS.receipts, KEYS.ledger, KEYS.serviceOutbox, 'poLinkPending', 'poLinkCache', 'poOwnerCache', 'companyChoices', KEYS.attributeCache, KEYS.attributeWaiting]) {
      assert.ok(!DATA_KEYS.includes(k), k);
    }
    assert.deepEqual([...LEAVE_OUT].sort(), COLLECTIONS.map((c) => c.name).sort());
  });

  it('the preferences: the ones the user sets, never this screen\'s', () => {
    const prefs = collectionNamed('prefs');
    const { items } = prefs.read({ [KEYS.settings]: { lang: 'fr', dense: true, finance: { fyStart: 4 } } });
    assert.deepEqual(items, { lang: 'fr', 'finance.fyStart': 4 });
    const next = { [KEYS.settings]: { lang: 'fr', dense: true, finance: { fyStart: 4, other: 1 } } };
    prefs.write(next, { apply: { lang: 'en', 'finance.fyStart': 7 } });
    assert.deepEqual(next[KEYS.settings], { lang: 'en', dense: true, finance: { fyStart: 7, other: 1 } });
  });

  it('a computer on an older version does not turn the payment options off (1.98)', () => {
    const prefs = collectionNamed('prefs');
    const next = { [KEYS.settings]: { features: { templates: false, payStatus: true, payDelays: false } } };
    prefs.write(next, { apply: { features: { marks: false } } });
    assert.deepEqual(next[KEYS.settings].features, { marks: false, payStatus: true, payDelays: false });
    prefs.write(next, { apply: { features: { payStatus: false } } });
    assert.deepEqual(next[KEYS.settings].features, { payStatus: false, payDelays: false }, 'turned off elsewhere');
    prefs.write(next, { apply: { features: undefined } });
    assert.deepEqual(next[KEYS.settings].features, { payStatus: false, payDelays: false });
  });

  it('the budget lines and the POs linked to them, one item each: what one computer adds does not touch the others\' (1.93)', () => {
    const [book, links] = ['budgetBook', 'budgetLinks'].map(collectionNamed);
    const stored = { budgetBook: { v: 1, lines: [{ id: 'BL-1', years: { 2026: { budget: 5 } }, at: 9 }, { id: 'BL-2' }], converted: { lines: 7 } }, budgetLinks: { v: 1, pos: { '999001|1': { parts: [{ id: 'BL-1', share: 1 }], at: 9 } } } };
    const { items } = book.read(stored);
    assert.deepEqual(Object.keys(items), ['bl-1', 'bl-2']);
    assert.ok(!('at' in items['bl-1']), 'when it was last changed here is not a change to send');
    const next = structuredClone(stored);
    book.write(next, { apply: { 'bl-2': undefined, 'bl-3': { id: 'BL-3', name: 'New' }, other: { id: 'BL-4' } }, env: { now: 10 } });
    assert.deepEqual(next.budgetBook.lines.map((l) => l.id), ['BL-1', 'BL-3']);
    assert.equal(next.budgetBook.converted.lines, 7, 'what this computer converted stays its own');
    links.write(next, { apply: { '999001|1': undefined, '999001|2': [{ id: 'BL-3', share: 0.5, fy: 2027 }], bad: [{ id: 'BL-3', share: 1 }] }, env: { now: 10 } });
    assert.deepEqual(links.read(next).items, { '999001|2': [{ id: 'BL-3', share: 0.5, fy: 2027 }] });
  });

  it('budget lines an earlier version kept are not synced before a page has taken them in (1.93)', () => {
    const book = collectionNamed('budgetBook');
    const old = { [KEYS.budgets]: { v: 1, lines: [{ id: 'x', name: 'Run', fy: 2026, amount: 1000, dim: 'all', values: [] }] } };
    assert.equal(book.read(old), null);
    assert.deepEqual(Object.keys(book.read({ ...old, budgetBook: { v: 1, lines: [{ id: 'Run' }], converted: { lines: 7 } } }).items), ['run']);
    assert.deepEqual(book.read({}).items, {});
  });

  const own = (key, name, more = {}) => ({ key, name: { en: name, fr: name }, kind: 'text', multiple: false, values: [], ...more });
  const list = (key, name, values) => own(key, name, { kind: 'list', values });

  it('the advanced filters of saved views, with those that are not applied (1.97)', () => {
    const advanced = [{ field: 'description', op: 're', text: '(' }, { field: 'attr:period', op: 'touch', kind: 'period', values: ['@quarter'] }, { field: 'nope', op: 'later', text: 'x' }];
    const savedViews = [{ id: 'v_abc123', name: 'Now', pinned: false, state: { stage: 'active', advanced } }];
    const col = collectionNamed('prefs');
    const next = { [KEYS.settings]: { lang: 'fr' } };
    col.write(next, { apply: JSON.parse(JSON.stringify(col.read({ [KEYS.settings]: { savedViews } }).items)), env: {} });
    assert.deepEqual(savedViewsOf(next[KEYS.settings])[0].state.advanced, advanced);
  });

  it('the attributes the user added, one item each; one that cannot be read leaves the one here as it is (1.97)', () => {
    const col = collectionNamed('attributes');
    const next = { [KEYS.attributeDefs]: [list('x-site', 'Site', ['North']), own('x-buyer', 'Buyer', { kind: 'person' })] };
    const { items } = col.read(next);
    assert.deepEqual(Object.keys(items), ['x-site', 'x-buyer']);
    assert.ok(!('key' in items['x-site']));
    const kept = col.write(next, { apply: { 'x-buyer': undefined, 'x-site': { name: { en: 'Site' }, kind: 'from-later' }, 'x-ref': items['x-buyer'], team: items['x-site'] }, env: {} });
    assert.deepEqual(kept.sort(), ['team', 'x-site']);
    assert.deepEqual(Object.keys(col.read(next).items), ['x-site', 'x-ref']);
    assert.deepEqual(col.read(next).items['x-site'].values, items['x-site'].values);
  });

  it('an attribute removed on one computer stays removed, even changed later on another; added again after, it is kept (1.97)', () => {
    const rule = collectionNamed('attributes');
    const v = { name: { en: 'Site', fr: 'Site' }, kind: 'text' };
    const base = mergeCollection({ ledger: side('dA', 'attributes', { 'x-site': v }), values: { 'x-site': v }, remote: {}, rule, device: 'dA' });
    const edited = { ...v, name: { en: 'Place', fr: 'Lieu' } };
    const ledger = stamp({ attributes: base.ledger }, { attributes: { items: { 'x-site': edited } } }, { now: T0 + 5 * H, device: 'dA' }).ledger.attributes;
    const r = mergeCollection({ ledger, values: { 'x-site': edited }, remote: { 'x-site': { t: T0 + H, d: 'dB', z: 1 } }, rule, device: 'dA' });
    assert.deepEqual(r.apply, { 'x-site': undefined });
    assert.equal(r.items['x-site'].z, 1);
    assert.ok(r.items['x-site'].t > T0 + 5 * H);
    // The other way round: removed here, changed later there.
    const gone = stamp({ attributes: base.ledger }, { attributes: { items: {} } }, { now: T0 + H, device: 'dA' }).ledger.attributes;
    const back = mergeCollection({ ledger: gone, values: {}, remote: { 'x-site': { t: T0 + 5 * H, d: 'dB', x: edited } }, rule, device: 'dA' });
    assert.deepEqual(back.apply, {});
    assert.equal(back.items['x-site'].z, 1);
    // Added again once the removal is known.
    const again = stamp({ attributes: r.ledger }, { attributes: { items: { 'x-site': v } } }, { now: T0 + 9 * H, device: 'dA' }).ledger.attributes;
    const added = mergeCollection({ ledger: again, values: { 'x-site': v }, remote: r.items, rule, device: 'dA' });
    assert.deepEqual(added.items['x-site'].x, v);
    // Other collections: the newest still wins.
    assert.deepEqual(mergeCollection({ ledger, values: { 'x-site': edited }, remote: { 'x-site': { t: T0 + H, d: 'dB', z: 1 } }, device: 'dA' }).apply, {});
  });

  it('a list changed on two computers keeps the values of both, and the newer name (1.97)', () => {
    const { combine } = collectionNamed('attributes');
    const at = (t, name, values, kind = 'list') => ({ t, d: `d${t}`, x: { name: { en: name, fr: name }, kind, values } });
    const [l, r] = [at(1, 'Site', ['North', 'East']), at(2, 'Place', ['north', 'West'])];
    for (const got of [combine(l, r), combine(r, l)]) assert.deepEqual([got.name.en, got.values], ['Place', ['north', 'West', 'East']]);
    assert.equal(combine(l, at(3, 'Site', [], 'text')), undefined);
  });

  it('two attributes given the same name: the same one is renamed whatever their order (1.97)', () => {
    const col = collectionNamed('attributes');
    for (const [here, there] of [['x-area', 'x-site'], ['x-site', 'x-area']]) {
      const next = { [KEYS.attributeDefs]: [own(here, 'Site')] };
      const { key, ...def } = own(there, 'Site');
      col.write(next, { apply: { [key]: def }, env: {} });
      const { items } = col.read(next);
      assert.equal(Object.keys(items).length, 2);
      assert.deepEqual([items['x-area'].name.en, items['x-site'].name.en], ['Site 2', 'Site']);
    }
  });

  it('names a computer by its browser and system only', () => {
    assert.equal(deviceNameOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0'), 'Edge · Windows');
    assert.equal(deviceNameOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0 Safari/537.36'), 'Chrome · macOS');
    assert.deepEqual(stateOf(undefined), { on: false, deviceId: '', lastSync: null });
  });
});

describe('sync texts (1.85)', () => {
  it('in their own keys, EN and FR alike, none taken from another screen', async () => {
    const { PROFILE_SYNC_EN, PROFILE_SYNC_FR } = await import('../../../extension/lib/i18n-profile-sync.js');
    const { _dictionaries } = await import('../../../extension/lib/i18n.js');
    assert.deepEqual(Object.keys(PROFILE_SYNC_FR).sort(), Object.keys(PROFILE_SYNC_EN).sort());
    assert.ok(Object.keys(PROFILE_SYNC_EN).every((k) => k.startsWith('psync.')));
    assert.equal(_dictionaries.en['ps.title'], 'Summary · {name}');
    assert.equal(_dictionaries.fr['ps.title'], 'Synthèse · {name}');
  });
});

// Made-up tenants and account ids.
const MINE = '11111111-1111-4111-8111-111111111111';
const OTHER_ONE = '33333333-3333-4333-8333-333333333333';
const WORK = '22222222-2222-4222-8222-222222222222';
const EDGE = 'Mozilla/5.0 Chrome/130.0 Safari/537.36 Edg/130.0';

// The check with a made-up profile, and made-up sign-in metadata: `domains` maps each to its tenant (null: none).
function checker({ email = 'jdoe@example.com', id = WORK, domains = { 'example.com': MINE }, granted = true, ua = EDGE, offline = () => false, clock = { t: T0 } } = {}) {
  const asked = [];
  let read = 0;
  const check = createAccountCheck({
    identity: () => ({ getProfileUserInfo: async () => { read += 1; return { email, id }; } }),
    permissions: { contains: async () => granted },
    fetch: async (url) => {
      asked.push(url);
      if (offline()) throw new TypeError('Failed to fetch');
      const domain = new URL(url).pathname.split('/')[1];
      const tenant = domains[domain];
      return tenant
        ? { ok: true, json: async () => ({ issuer: `${LOOKUP_ORIGIN}/${tenant}/v2.0` }) }
        : { ok: false, json: async () => ({ error_description: 'AADSTS90002: Tenant not found.' }) };
    },
    userAgent: () => ua,
    now: () => clock.t,
  });
  return { check, asked, reads: () => read, clock };
}

describe('sync: the account check (1.99)', () => {
  it('approves a work id of a listed tenant only, sending the domain alone', async () => {
    const ok = checker();
    assert.deepEqual(await ok.check([MINE]), { state: 'approved' });
    assert.deepEqual(ok.asked, [`${LOOKUP_ORIGIN}/example.com/v2.0/.well-known/openid-configuration`]);
    assert.deepEqual(await checker().check([OTHER_ONE]), { state: 'other' });
    assert.deepEqual(await checker({ email: 'jdoe@nowhere.example.com' }).check([MINE]), { state: 'none' });
  });

  it('refuses a personal or unknown id form without any lookup, even on a listed domain', async () => {
    for (const id of ['0123456789abcdef', '000000000000000000001', '00000000-0000-0000-1111-111111111111', `{${WORK}}`]) {
      const c = checker({ id });
      assert.deepEqual(await c.check([MINE]), { state: 'personal' }, id);
      assert.deepEqual(c.asked, [], id);
    }
  });

  it('says unknown when it cannot tell, and never keeps a failure', async () => {
    assert.deepEqual(await checker({ id: '' }).check([MINE]), { state: 'noAccount' });
    assert.deepEqual(await checker({ email: '' }).check([MINE]), { state: 'noAccount' });
    assert.deepEqual(await checker({ email: 'not an address' }).check([MINE]), { state: 'unknown' });
    let down = true;
    const c = checker({ offline: () => down });
    assert.deepEqual(await c.check([MINE]), { state: 'unknown' });
    down = false;
    assert.deepEqual(await c.check([MINE]), { state: 'approved' });
    down = true;
    assert.deepEqual(await c.check([MINE]), { state: 'approved' }, 'a found tenant is kept a while');
    c.clock.t += 2 * H;
    assert.deepEqual(await c.check([MINE]), { state: 'unknown' }, 'then read again');
    assert.equal(c.asked.length, 3);
  });

  it('reads nothing without the permission or outside Edge', async () => {
    const no = checker({ granted: false });
    assert.deepEqual(await no.check([MINE]), { state: 'permission' });
    const chrome = checker({ ua: 'Mozilla/5.0 Chrome/130.0 Safari/537.36' });
    assert.deepEqual(await chrome.check([MINE]), { state: 'browser' });
    assert.deepEqual([no.reads(), chrome.reads(), no.asked.length + chrome.asked.length], [0, 0, 0]);
    assert.equal(domainOf('J.Doe@Example.COM'), 'example.com');
    assert.equal(isWorkAccountId(undefined), false);
  });
});

describe('sync: what the organization settings say (1.99)', () => {
  const rules = (sync, policy = null) => syncRules(syncSectionOf(sync).sync, policy);
  const on = (r, choices) => { const w = syncWanted(r, choices); return [w.data.on, w.link.on]; };

  it('says nothing: both off until the user turns them on; no list, no link and key', () => {
    assert.deepEqual(on(rules(null), {}), [false, false]);
    assert.deepEqual(on(rules(null), { choice: true, linkChoice: true }), [true, false]);
    assert.deepEqual(on(rules({ tenants: [MINE] }), { choice: true, linkChoice: true }), [true, true]);
    assert.deepEqual(on(rules({ tenants: [MINE] }), { choice: false, linkChoice: true }), [false, false]);
  });

  it('a default the user can change gives way to a choice already made; an enforced one wins', () => {
    const soft = rules({ tenants: [MINE], data: { default: 'on' }, linkAndKey: { default: 'on' } });
    assert.deepEqual(on(soft, {}), [true, true]);
    assert.deepEqual(on(soft, { choice: false }), [false, false]);
    assert.deepEqual(on(soft, { linkChoice: false }), [true, false]);
    const enforced = rules({ tenants: [MINE], accounts: 'approved', data: { default: 'on', userCanChange: false }, linkAndKey: { default: 'on', userCanChange: false } });
    assert.deepEqual(on(enforced, { choice: false, linkChoice: false }), [true, true]);
    assert.equal(syncWanted(enforced, {}).data.locked, true);
    const off = rules({ data: { default: 'off', userCanChange: false } });
    assert.deepEqual(on(off, { choice: true }), [false, false]);
  });

  it('the browser policy replaces what it gives, value by value', () => {
    const policy = policySyncOf({ accounts: 'approved', tenants: [OTHER_ONE], data: { default: 'on', userCanChange: 'no' } });
    const r = rules({ tenants: [MINE], data: { default: 'off', userCanChange: false } }, policy);
    assert.deepEqual(r, { tenants: [OTHER_ONE], accounts: 'approved', data: { default: 'on', userCanChange: false }, linkAndKey: { default: 'off', userCanChange: true } });
  });

  it('refuses values it cannot read, and lists combinations that cannot work', () => {
    for (const [sync, path] of [
      [{ tenants: ['contoso.example'] }, 'sync.tenants'], [{ tenants: [] }, 'sync.tenants'], [{ accounts: 'all' }, 'sync.accounts'],
      [{ data: { default: true } }, 'sync.data.default'], [{ linkAndKey: 'on' }, 'sync.linkAndKey'],
    ]) assert.equal(syncSectionOf(sync).problem, path);
    const paths = (sync) => syncProblems(syncSectionOf(sync).sync).map((p) => `${p.key} ${p.path}`);
    assert.deepEqual(paths({ accounts: 'approved', linkAndKey: { default: 'on' } }), ['org.err.syncNoTenants sync.accounts', 'org.err.syncNoTenants sync.linkAndKey']);
    assert.deepEqual(paths({ tenants: [MINE], data: { default: 'off', userCanChange: false }, linkAndKey: { default: 'on', userCanChange: false } }), ['org.err.syncLinkWithoutData sync.linkAndKey']);
    assert.deepEqual(paths({ tenants: [MINE], accounts: 'approved', data: { default: 'on', userCanChange: false } }), []);
  });
});
