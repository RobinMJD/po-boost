// Sync between computers (1.85): two browser profiles, each with its own local data, sharing one browser sync area
// (a fake chrome.storage.sync with its limits). Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createProfileSync, SOON_ALARM, SYNC_LOCK } from '../../../extension/lib/profile-sync-run.js';
import { SYNC_KEYS, LAYERS_KEY, ORG_ANEW_KEY } from '../../../extension/lib/profile-sync-data.js';
import { META_KEY, isSyncKey, itemBytes, encodeDoc, decodeDoc } from '../../../extension/lib/profile-sync.js';
import { KEYS, GENERATION } from '../../../extension/lib/store.js';
import { ORG_KEY, demoOrgSettings } from '../../../extension/lib/org-config.js';
import { withView, renamedView, savedViewsOf } from '../../../extension/lib/saved-views.js';
import { composeOrg, newSource, parseOrgAddition } from '../../../extension/lib/org-merge.js';
import { parseBase, linksOf, LINKS_KEY } from '../../../extension/lib/org-refresh.js';
import { LINK_KEY } from '../../../extension/lib/sync-link.js';

const PO = '999001|90001';
const H = 3600000;

function fakeSync({ quota = 102400 } = {}) {
  const data = {};
  const listeners = [];
  return {
    data,
    listeners,
    writes: 0,
    async get() { return structuredClone(data); },
    async set(items) {
      const next = { ...data, ...structuredClone(items) };
      if (Object.entries(next).reduce((n, [k, v]) => n + itemBytes(k, v), 0) > quota) throw new Error('QUOTA_BYTES quota exceeded');
      this.writes += 1;
      Object.assign(data, structuredClone(items));
      for (const fn of listeners) fn(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])));
    },
    async remove(keys) { for (const k of [keys].flat()) delete data[k]; },
    async getBytesInUse() { return Object.entries(data).reduce((n, [k, v]) => n + itemBytes(k, v), 0); },
  };
}

function fakeLocal(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    async get(keys) { return structuredClone(Object.fromEntries([keys].flat().filter((k) => Object.hasOwn(data, k)).map((k) => [k, data[k]]))); },
    async updateMany(keys, fn) {
      const cur = structuredClone(Object.fromEntries(keys.filter((k) => Object.hasOwn(data, k)).map((k) => [k, data[k]])));
      const changes = fn(cur) || {};
      for (const [k, v] of Object.entries(changes)) if (keys.includes(k)) data[k] = structuredClone(v);
      return changes;
    },
  };
}

function fakeAlarms() {
  const set = {};
  return { set, async get(n) { return set[n]; }, async create(n, o) { set[n] = o; }, async clear(n) { delete set[n]; } };
}

function computer(sync, initial, clock, name, limits, more = {}) {
  const local = fakeLocal(initial);
  const alarms = fakeAlarms();
  const ps = createProfileSync({ sync, local, alarms, locks: null, now: () => clock.t, deviceName: () => name, ...(limits ? { limits } : {}), ...more });
  return { local, alarms, ps };
}

const template = (id, description) => ({ id, name: `Template ${id}`, createdAt: 1, draft: { id: `t-${id}`, description, lines: [] } });

describe('sync between two computers (1.85)', () => {
  it('off by default: nothing read, nothing written', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'Chrome · macOS');
    assert.deepEqual(await a.ps.run('now'), { off: true });
    assert.deepEqual(await a.ps.onStart(), null);
    assert.deepEqual(sync.data, {});
    assert.deepEqual(a.alarms.set, {});
  });

  it('brings one computer\'s settings and work to the other, combines both, and follows deletions', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, {
      [KEYS.settings]: { lang: 'fr', dense: true, covering: ['jdoe'] },
      [KEYS.poNotes]: { [PO]: { text: 'Call ACME first', at: 1 } },
      [KEYS.templates]: [template('a1', 'ACME licences')],
      [KEYS.marks]: { tags: [{ id: 'tg1', name: 'Urgent', color: 'red' }], pos: { [PO]: { fav: true, tags: ['tg1'] } } },
      [SYNC_KEYS.page]: { hideMoney: true, prefs: { 'orders.company': '999001', 'finance.company': null } },
    }, clock, 'Chrome · macOS');
    const b = computer(sync, { [KEYS.settings]: { lang: 'en', dense: false }, [SYNC_KEYS.page]: { hideMoney: false, prefs: { 'orders.company': ['999002'] } } }, clock, 'Edge · Windows');

    await a.ps.turnOn();
    assert.ok(sync.data[META_KEY], 'the copy is written');
    assert.ok(a.alarms.set['profile-sync'], 'the daily alarm is set');
    assert.ok(Object.keys(sync.data).every(isSyncKey));

    clock.t += H;
    const status = await b.ps.turnOn();
    assert.equal(status.on, true);
    assert.equal(status.lastSync.ok, true);
    // A's values were synced first: they stay over what B had before it turned sync on; B's screen setting stays its own.
    assert.equal(b.local.data[KEYS.settings].lang, 'fr');
    assert.equal(b.local.data[KEYS.settings].dense, false);
    assert.deepEqual(b.local.data[KEYS.settings].covering, ['jdoe']);
    assert.equal(b.local.data[KEYS.poNotes][PO].text, 'Call ACME first');
    assert.deepEqual(b.local.data[KEYS.templates].map((x) => x.id), ['a1']);
    assert.equal(b.local.data[KEYS.marks].pos[PO].fav, true);
    assert.equal(b.local.data[SYNC_KEYS.page].hideMoney, true);
    // Company choices: both kept (B keeps a list).
    assert.deepEqual([...b.local.data[SYNC_KEYS.page].prefs['orders.company']].sort(), ['999001', '999002']);

    // Both change the same note before syncing again: both texts kept, on both.
    clock.t += H;
    a.local.data[KEYS.poNotes] = { [PO]: { text: 'Call ACME first. Asked for a quote.', at: clock.t } };
    await a.ps.stampLocal();
    clock.t += H;
    b.local.data[KEYS.poNotes] = { [PO]: { text: 'Call ACME first. Waiting for the invoice.', at: clock.t } };
    await b.ps.stampLocal();
    await a.ps.run('now');
    await b.ps.run('now');
    await a.ps.run('now');
    const noteA = a.local.data[KEYS.poNotes][PO].text;
    assert.equal(noteA, b.local.data[KEYS.poNotes][PO].text);
    assert.match(noteA, /Asked for a quote\.\n\n— Depuis Edge · Windows, le \d{4}-\d{2}-\d{2} —\nCall ACME first\. Waiting for the invoice\.$/);

    // A template deleted on A goes from B too.
    clock.t += H;
    a.local.data[KEYS.templates] = [];
    await a.ps.run('now');
    await b.ps.run('now');
    assert.deepEqual(b.local.data[KEYS.templates], []);
    // Nothing else changed: the copy is not written again.
    const writes = sync.writes;
    await b.ps.run('now');
    assert.equal(sync.writes, writes);
  });

  it('a draft sent on one computer is removed from the other; one that is not sent follows', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const draft = { id: 'd1', description: 'ACME licences', lines: [] };
    const a = computer(sync, { [KEYS.drafts]: { d1: draft, d2: { id: 'd2', description: 'ACME support', lines: [] } }, [KEYS.history]: [], [KEYS.activeDraft]: null }, clock, 'A');
    const b = computer(sync, {}, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    assert.deepEqual(Object.keys(b.local.data[KEYS.drafts]).sort(), ['d1', 'd2']);
    // A sends d1 (its history then names it); B edits it meanwhile.
    clock.t += H;
    a.local.data[KEYS.history] = [{ draftId: 'd1', number: '90001' }];
    await a.ps.run('now');
    clock.t += H;
    b.local.data[KEYS.drafts].d1 = { ...draft, description: 'ACME licenses, 3 more' };
    await b.ps.run('now');
    assert.deepEqual(Object.keys(b.local.data[KEYS.drafts]), ['d2']);
    // Never written back where it was sent, and the history never touched.
    await a.ps.run('now');
    assert.deepEqual(a.local.data[KEYS.history], [{ draftId: 'd1', number: '90001' }]);
    assert.ok(a.local.data[KEYS.drafts].d1, 'the sent draft stays as it was where it was sent');
  });

  it('the organization settings the user added on one computer are added on the other, never their Talentia', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const raw = { format: 'po-boost-organization', version: 2, name: 'Example org', talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, receipts: { fiscalYearStart: 1, validationDay: 2 } };
    const base = { source: newSource('file', { label: 'org.json' }), raw };
    const mine = { source: newSource('manual', { role: 'added', id: 'add-1' }), raw: parseOrgAddition({ version: 2, receipts: { validationDay: 5 } }).raw };
    const withMine = composeOrg([base, mine]);
    const only = composeOrg([base]);
    assert.ok(!withMine.problems && !only.problems);
    const a = computer(sync, { [ORG_KEY]: withMine.settings, [LAYERS_KEY]: [base, mine] }, clock, 'A');
    const b = computer(sync, { [ORG_KEY]: only.settings, [LAYERS_KEY]: [base] }, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    assert.equal(b.local.data[ORG_KEY].receipts.validationDay, 5);
    assert.equal(b.local.data[LAYERS_KEY].length, 2);
    assert.equal(b.local.data[ORG_KEY].talentia.url, raw.talentia.url);

    // Another Talentia on a third computer: those settings are not its own, and stay in the copy for the others.
    const otherRaw = { ...raw, talentia: { url: 'https://other.finance.talentiacloud.com', signInName: 'other' } };
    const other = composeOrg([{ source: newSource('file', { label: 'o.json' }), raw: otherRaw }]);
    const c = computer(sync, { [ORG_KEY]: other.settings, [LAYERS_KEY]: [{ source: newSource('file', { label: 'o.json' }), raw: otherRaw }] }, clock, 'C');
    clock.t += H;
    await c.ps.turnOn();
    assert.equal(c.local.data[ORG_KEY].receipts.validationDay, 2);
    clock.t += H;
    a.local.data[KEYS.settings] = { lang: 'fr' };
    await a.ps.run('now');
    assert.equal(a.local.data[ORG_KEY].receipts.validationDay, 5);

    // A computer whose file is of format 1 gets them too.
    const oldRaw = { format: 'po-boost-organization', version: 1, name: 'Example org', talentia: raw.talentia };
    const oldBase = { source: newSource('file', { label: 'v1.json' }), raw: oldRaw };
    const d = computer(sync, { [ORG_KEY]: composeOrg([oldBase]).settings, [LAYERS_KEY]: [oldBase] }, clock, 'D');
    clock.t += H;
    await d.ps.turnOn();
    assert.equal(d.local.data[ORG_KEY].receipts?.validationDay, 5);
  });

  it('the demo, then back to the organization or set up again: what the user had added is deleted nowhere', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const raw = { format: 'po-boost-organization', version: 2, name: 'Example org', talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, receipts: { fiscalYearStart: 1, validationDay: 2 } };
    const base = { source: newSource('file', { label: 'org.json' }), raw };
    const mine = { source: newSource('manual', { role: 'added', id: 'add-1' }), raw: parseOrgAddition({ version: 2, receipts: { validationDay: 5 } }).raw };
    const kept = { [ORG_KEY]: composeOrg([base, mine]).settings, [LAYERS_KEY]: [base, mine] };
    const a = computer(sync, kept, clock, 'A');
    const b = computer(sync, kept, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    const day = (c) => c.local.data[ORG_KEY].receipts.validationDay;
    const settle = async () => { for (const c of [b, a, b]) { clock.t += H; await c.ps.run('soon'); } };
    await settle();

    // Views/setup.js: the demo's settings instead, no layers; then the organization's as they were.
    const writes = sync.writes;
    Object.assign(b.local.data, { [ORG_KEY]: demoOrgSettings(), [LAYERS_KEY]: undefined });
    delete b.local.data[LAYERS_KEY];
    await b.ps.stampLocal();
    await settle();
    Object.assign(b.local.data, structuredClone(kept));
    await b.ps.stampLocal();
    await settle();
    assert.equal(sync.writes, writes, 'nothing to tell the other computers');
    assert.deepEqual([day(a), day(b)], [5, 5]);

    // The organization's file given again after the demo, without the addition: it comes back.
    for (const stampFirst of [true, false]) {
      Object.assign(b.local.data, { [ORG_KEY]: composeOrg([base]).settings, [LAYERS_KEY]: [base], [ORG_ANEW_KEY]: true });
      if (stampFirst) await b.ps.stampLocal();
      await settle();
      assert.deepEqual([day(a), day(b), !!b.local.data[ORG_ANEW_KEY]], [5, 5, false]);
    }
    // Removed by the user afterward: from both.
    clock.t += H;
    Object.assign(b.local.data, { [ORG_KEY]: composeOrg([base]).settings, [LAYERS_KEY]: [base] });
    await b.ps.stampLocal();
    await settle();
    assert.deepEqual([day(a), day(b)], [2, 2]);
  });

  it('tags of the same name on two computers: one keeps it, the other is renamed once, the same on both', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const marks = (id) => ({ tags: [{ id, name: 'Urgent', color: 'red' }], pos: { [PO]: { fav: false, tags: [id] } } });
    const a = computer(sync, { [KEYS.marks]: marks('tg2') }, clock, 'A');
    const b = computer(sync, { [KEYS.marks]: marks('tg1') }, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    for (let i = 0; i < 4; i += 1) {
      clock.t += H;
      await a.ps.run('daily');
      clock.t += H;
      await b.ps.run('daily');
    }
    for (const c of [a, b]) {
      assert.deepEqual(Object.fromEntries(c.local.data[KEYS.marks].tags.map((tg) => [tg.id, tg.name])), { tg1: 'Urgent', tg2: 'Urgent 2' });
    }
  });

  it('a company left out by "All" does not come back when some companies are picked again', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const page = () => ({ hideMoney: false, prefs: { 'orders.company': ['999001'], 'finance.company': null } });
    const a = computer(sync, { [KEYS.settings]: { companies: ['999001'] }, [SYNC_KEYS.page]: page() }, clock, 'A');
    const b = computer(sync, { [KEYS.settings]: { companies: ['999001'] }, [SYNC_KEYS.page]: page() }, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    const choose = async (c, value) => {
      clock.t += H;
      c.local.data[KEYS.settings] = { ...c.local.data[KEYS.settings], companies: value };
      c.local.data[SYNC_KEYS.page] = { ...page(), prefs: { 'orders.company': value, 'finance.company': null } };
      await c.ps.stampLocal();
    };
    await choose(a, ['999001', '999002']);
    await choose(b, null);
    await b.ps.run('now');
    await a.ps.run('now');
    await choose(b, ['999001']);
    await b.ps.run('now');
    await a.ps.run('now');
    for (const c of [a, b]) {
      assert.deepEqual(c.local.data[KEYS.settings].companies, ['999001']);
      assert.deepEqual(c.local.data[SYNC_KEYS.page].prefs['orders.company'], ['999001']);
    }
  });

  it('receipt settings chosen on two computers are all kept as chosen', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, { [KEYS.settings]: { userSet: [] } }, clock, 'A');
    const b = computer(sync, {}, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    const change = async (c, patch) => {
      clock.t += H;
      c.local.data[KEYS.settings] = { ...c.local.data[KEYS.settings], ...patch };
      await c.ps.stampLocal();
    };
    await change(a, { receiptValidationDay: 1, userSet: ['validationDay'] });
    await change(b, { receiptYearEndDay: 10, userSet: ['yearEndDay'] });
    await a.ps.run('now');
    await b.ps.run('now');
    await a.ps.run('now');
    for (const c of [a, b]) {
      assert.deepEqual([...c.local.data[KEYS.settings].userSet].sort(), ['validationDay', 'yearEndDay']);
      assert.equal(c.local.data[KEYS.settings].receiptValidationDay, 1);
      assert.equal(c.local.data[KEYS.settings].receiptYearEndDay, 10);
    }
  });

  it('a copy being written elsewhere is left for a minute; one of a newer PO Boost is never overwritten', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'A');
    await a.ps.turnOn();
    const meta = sync.data[META_KEY];
    sync.data[META_KEY] = { ...meta, sum: 'f'.repeat(64) };
    clock.t += H;
    const r = await a.ps.run('now');
    assert.equal(r.error, 'damaged');
    assert.ok(a.alarms.set['profile-sync-soon']);
    // Still so after ten minutes: written again from this computer's data.
    clock.t += 11 * 60000;
    const again = await a.ps.run('now');
    assert.equal(again.ok, true);
    assert.equal(sync.data[META_KEY].sum !== 'f'.repeat(64), true);
    sync.data[META_KEY] = { ...sync.data[META_KEY], v: 99 };
    const writes = sync.writes;
    assert.equal((await a.ps.run('now')).error, 'newer');
    assert.equal(sync.writes, writes);
  });

  it('turned off: no alarm, no ledger; the copy deleted only when asked, and only PO Boost\'s', async () => {
    const sync = fakeSync();
    sync.data.otherExtension = { keep: 1 };
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'A');
    await a.ps.turnOn();
    await a.ps.turnOff();
    assert.deepEqual(a.alarms.set, {});
    assert.equal(a.local.data[SYNC_KEYS.ledger], null);
    assert.ok(sync.data[META_KEY]);
    await a.ps.removeCopy();
    assert.deepEqual(Object.keys(sync.data), ['otherExtension']);
  });

  it('a full sync space: the least needed parts left out, said; then an error, the data here untouched', async () => {
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(3000)), (x) => x.toString(36)).join('');
    const drafts = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}`, { id: `d${i}`, description: noise(), lines: [] }]));
    const sync = fakeSync();
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' }, [KEYS.drafts]: drafts }, clock, 'A');
    const r = await a.ps.turnOn();
    assert.equal(r.lastSync.ok, true);
    assert.deepEqual(r.lastSync.leftOut, ['drafts']);
    assert.ok(r.lastSync.bytes < 90000);
    const tiny = fakeSync({ quota: 300 });
    const b = computer(tiny, { [KEYS.settings]: { lang: 'fr' } }, clock, 'B');
    const s = await b.ps.turnOn();
    assert.equal(s.lastSync.ok, false);
    assert.equal(b.local.data[KEYS.settings].lang, 'fr');
  });

  it('a draft sent elsewhere while open here goes once it is no longer the one open', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const dD = { id: 'dD', description: 'ACME licences', lines: [] };
    const dE = { id: 'dE', description: 'ACME support', lines: [] };
    const b = computer(sync, { [KEYS.drafts]: { dD, dE }, [KEYS.history]: [], [KEYS.activeDraft]: 'dD' }, clock, 'B');
    const a = computer(sync, { [KEYS.history]: [] }, clock, 'A');
    await b.ps.turnOn();
    clock.t += H;
    await a.ps.turnOn();
    assert.ok(a.local.data[KEYS.drafts].dD);
    clock.t += H;
    delete a.local.data[KEYS.drafts].dD;
    a.local.data[KEYS.history] = [{ draftId: 'dD', number: '90001' }];
    await a.ps.run('now');
    clock.t += H;
    await b.ps.run('now');
    assert.ok(b.local.data[KEYS.drafts].dD, 'kept while it is open');
    clock.t += H;
    b.local.data[KEYS.activeDraft] = 'dE';
    await b.ps.run('daily');
    assert.deepEqual(Object.keys(b.local.data[KEYS.drafts]), ['dE']);
    await a.ps.run('daily');
    assert.equal(a.local.data[KEYS.drafts].dD, undefined);
  });

  it('a draft open here that another computer changed or deleted: its old text here never wins back (1.93.1)', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const dD = { id: 'dD', description: 'ACME licences', lines: [] };
    const b = computer(sync, { [KEYS.drafts]: { dD }, [KEYS.history]: [], [KEYS.activeDraft]: 'dD' }, clock, 'B');
    const a = computer(sync, { [KEYS.history]: [], [KEYS.activeDraft]: null }, clock, 'A');
    await b.ps.turnOn();
    clock.t += H;
    await a.ps.turnOn();
    clock.t += H;
    a.local.data[KEYS.drafts] = { dD: { ...dD, description: 'ACME licenses, newer' } };
    await a.ps.run('now');
    for (let i = 0; i < 2; i += 1) {
      clock.t += H;
      await b.ps.run('daily');
      await a.ps.run('daily');
    }
    assert.equal(b.local.data[KEYS.drafts].dD.description, 'ACME licences', 'the open draft stays as it is');
    assert.equal(a.local.data[KEYS.drafts].dD.description, 'ACME licenses, newer');

    clock.t += H;
    a.local.data[KEYS.drafts] = {};
    await a.ps.run('now');
    for (let i = 0; i < 2; i += 1) {
      clock.t += H;
      await b.ps.run('daily');
      await a.ps.run('daily');
    }
    assert.ok(b.local.data[KEYS.drafts].dD, 'kept while it is open');
    assert.equal(a.local.data[KEYS.drafts].dD, undefined, 'and not brought back where it was deleted');
    clock.t += H;
    b.local.data[KEYS.activeDraft] = null;
    await b.ps.run('daily');
    assert.equal(b.local.data[KEYS.drafts].dD, undefined);
  });

  it('what this computer\'s limits leave out is not deleted from the others', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const six = (p) => Array.from({ length: 6 }, (_, i) => `${p}${i + 1}`);
    const a = computer(sync, { [KEYS.settings]: { lang: 'en', covering: six('a') } }, clock, 'A');
    const b = computer(sync, { [KEYS.settings]: { lang: 'en', covering: six('b') } }, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    for (let i = 0; i < 3; i += 1) {
      clock.t += H;
      await b.ps.run('daily');
      await a.ps.run('daily');
    }
    for (const id of six('a')) assert.ok(a.local.data[KEYS.settings].covering.includes(id), id);
    for (const id of six('b')) assert.ok(b.local.data[KEYS.settings].covering.includes(id), id);
  });

  it('attributes added on two computers reach both; one removed does not come back from the other (1.97)', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 11, 28, 9) };
    const def = (key, name, more = {}) => ({ key, name: { en: name, fr: name }, kind: 'text', multiple: false, values: [], ...more });
    const a = computer(sync, { [KEYS.attributeDefs]: [def('x-site', 'Site'), def('x-stage', 'Stage', { kind: 'list', values: ['Pilot'] })] }, clock, 'Chrome · macOS');
    const b = computer(sync, { [KEYS.attributeDefs]: [def('x-stage', 'Stage', { kind: 'list', values: ['Live'] })], poAttributeWaiting: { [PO]: { made: 'up' } } }, clock, 'Edge · Windows');
    const defs = (c) => Object.fromEntries((c.local.data[KEYS.attributeDefs] || []).map((d) => [d.key, d]));
    const turn = async (c) => { clock.t += H; await c.ps.run('now'); };
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    await turn(a);
    assert.deepEqual(Object.keys(defs(b)).sort(), ['x-site', 'x-stage']);
    for (const c of [a, b]) assert.deepEqual(defs(c)['x-stage'].values.map((v) => v.value ?? v).sort(), ['Live', 'Pilot']);
    // Removed on A; B, not synced since, renames it later.
    clock.t += H;
    a.local.data[KEYS.attributeDefs] = a.local.data[KEYS.attributeDefs].filter((d) => d.key !== 'x-site');
    await a.ps.run('now');
    clock.t += H;
    b.local.data[KEYS.attributeDefs] = b.local.data[KEYS.attributeDefs].map((d) => (d.key === 'x-site' ? def('x-site', 'Place') : d));
    await b.ps.stampLocal();
    await turn(b);
    await turn(a);
    await turn(b);
    for (const c of [a, b]) assert.deepEqual(Object.keys(defs(c)), ['x-stage']);
    const { writes } = sync;
    await turn(a);
    assert.equal(sync.writes, writes, 'nothing more to write');
  });

  it('more attributes than one computer keeps: said, and none deleted from the others (1.97)', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 11, 28, 9) };
    const many = (from, n) => Array.from({ length: n }, (_, i) => ({ key: `x-made-${from + i}`, name: { en: `Made ${from + i}`, fr: `Made ${from + i}` }, kind: 'text', multiple: false, values: [] }));
    const a = computer(sync, { [KEYS.attributeDefs]: many(100, 20) }, clock, 'Chrome · macOS');
    const b = computer(sync, { [KEYS.attributeDefs]: many(200, 20) }, clock, 'Edge · Windows');
    await a.ps.turnOn();
    clock.t += H;
    const status = await b.ps.turnOn();
    assert.ok(status.lastSync.kept.includes('attributes'));
    for (let i = 0; i < 2; i += 1) for (const c of [a, b]) { clock.t += H; await c.ps.run('now'); }
    const keys = (c) => c.local.data[KEYS.attributeDefs].map((d) => d.key);
    assert.equal(keys(a).length, 30);
    assert.equal(keys(b).length, 30);
    assert.ok(many(100, 20).every((d) => keys(a).includes(d.key)));
    assert.ok(many(200, 20).every((d) => keys(b).includes(d.key)));
  });

  it('saved views written again by a PO Boost before 1.97 keep the filters it dropped; one removed since stays removed (1.98)', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 11, 28, 9) };
    const newer = [{ field: 'supplier', op: 're', text: '^AC' }, { field: 'amount', op: 'ne', value: 5 }, { field: 'date', op: 'rel', when: 'month' }, { field: 'attr:x-site', kind: 'text', op: 'has', text: 'north' }];
    const advanced = [{ field: 'company', op: 'in', values: ['999001'] }, ...newer];
    let [list] = withView([], { name: 'Mine', state: { stage: 'active', filter: 'due', advanced }, id: 'v_aaaa' });
    [list] = withView(list, { name: 'Other', state: { stage: 'closed', advanced: [{ field: 'owner', op: 'in', values: ['jdoe'] }] }, id: 'v_bbbb' });
    const a = computer(sync, { [KEYS.settings]: { savedViews: list } }, clock, 'New');
    const b = computer(sync, {}, clock, 'Old');
    const before = list[0].state.advanced;
    const views = (c) => c.local.data[KEYS.settings].savedViews;
    const fields = (c, id = 'v_aaaa') => (views(c).find((v) => v.id === id).state.advanced || []).map((f) => f.field);
    const turn = async (c) => { clock.t += H; await c.ps.run('now'); };
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    // As 1.94.1 saves the list after any change of a view: what it does not know dropped from each of them.
    const known = { company: ['in'], owner: ['in'] };
    b.local.data[KEYS.settings].savedViews = renamedView(views(b), 'v_aaaa', 'Renamed').map(({ id, name, pinned, state: { advanced: kept, ...state } }) => {
      const left = kept.filter((f) => known[f.field]?.includes(f.op));
      return { id, name, pinned, state: { ...state, ...(left.length ? { advanced: left } : {}) } };
    });
    assert.deepEqual(fields(b), ['company']);
    await turn(b);
    await turn(a);
    assert.equal(views(a)[0].name, 'Renamed', 'what was changed there is taken');
    assert.deepEqual(savedViewsOf(views(a))[0].state.advanced, before, 'every filter as it was');
    assert.deepEqual(fields(a, 'v_bbbb'), ['owner']);
    await turn(b);
    assert.deepEqual(views(b), views(a), 'and goes back whole to the other');
    const { writes } = sync;
    for (const c of [a, b, a]) await turn(c);
    assert.equal(sync.writes, writes, 'nothing more to write');

    // Removed by a version that knows them: removed everywhere.
    b.local.data[KEYS.settings].savedViews = withView(views(b), { name: 'Renamed', state: { stage: 'active', filter: 'due', advanced: advanced.slice(0, 2) } })[0];
    await turn(b);
    await turn(a);
    assert.deepEqual(fields(a), ['supplier', 'company']);
    assert.deepEqual(views(a), views(b));
  });

  // Another computer whose PO Boost knows `knows(collection)` only: as 1.94.1 does, it follows a change made elsewhere and
  // writes the copy again without the rest, when there was some.
  const olderVersion = (sync, clock, knows) => async () => {
    const { doc, meta } = await decodeDoc(sync.data);
    if (meta.by === 'dolder' || Object.keys(doc.c).every(knows)) return;
    const c = Object.fromEntries(Object.entries(doc.c).filter(([col]) => knows(col)));
    await sync.set((await encodeDoc({ ...doc, at: clock.t, by: 'dolder', devices: { ...doc.devices, dolder: { name: 'Older', at: clock.t } }, c, out: doc.out.filter(knows) })).items);
  };
  const site = (name = 'Site') => ({ key: 'x-site', name: { en: name, fr: name }, kind: 'text', multiple: false, values: [] });

  it('with a computer whose version drops a collection: an idle hour writes nothing more, a change here is still sent (1.98)', async () => {
    for (const limits of [undefined, { total: 102400, item: 8192, budget: 1500, chunk: 7000, margin: 0 }]) {
      const sync = fakeSync();
      const clock = { t: Date.UTC(2026, 11, 28, 9) };
      const noise = Array.from(crypto.getRandomValues(new Uint8Array(900)), (x) => x.toString(36)[0]).join('');
      const a = computer(sync, { [KEYS.settings]: { lang: 'fr' }, [KEYS.attributeDefs]: [site(), ...(limits ? [{ ...site(), key: 'x-other', kind: 'list', values: Array.from({ length: 20 }, (_, i) => noise.slice(i * 40, i * 40 + 40)) }] : [])] }, clock, 'New', limits);
      sync.listeners.push((changes) => a.ps.onSyncChanged(changes));
      const older = olderVersion(sync, clock, (col) => col !== 'attributes');
      const idleHour = async () => {
        for (let i = 0; i < 60; i += 1) {
          clock.t += 60000;
          await older();
          if (a.alarms.set['profile-sync-soon']) {
            delete a.alarms.set['profile-sync-soon'];
            await a.ps.onAlarm('profile-sync-soon');
          }
        }
      };
      await a.ps.turnOn();
      await idleHour();
      const { writes } = sync;
      assert.ok(writes <= 2, `${writes} writes`);
      await idleHour();
      assert.equal(sync.writes, writes, 'nothing written while both are idle');
      assert.equal(a.local.data[KEYS.attributeDefs][0].key, 'x-site', 'and nothing lost here');
      if (limits) continue;

      // Changed here since: sent as this computer follows the other one.
      a.local.data[KEYS.attributeDefs] = [site('Place')];
      await a.ps.stampLocal();
      clock.t += 60000;
      await a.ps.run('soon');
      assert.equal(Object.values((await decodeDoc(sync.data)).doc.c.attributes)[0].x.name.en, 'Place');
      await older();
      clock.t += H;
      await a.ps.run('now');
      assert.ok((await decodeDoc(sync.data)).doc.c.attributes, '"Sync now" puts it back');
    }
  });

  it('what a later PO Boost syncs and this one does not know stays in the copy, or is left out first when space is short (1.98)', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 11, 28, 9) };
    const later = { k1: { t: 1, d: 'dlater', x: { made: 'up' } }, k2: { t: 2, d: 'dlater', z: 1 } };
    const read = async () => (await decodeDoc(sync.data)).doc;
    const start = async (extra, out = []) => {
      for (const k of Object.keys(sync.data)) delete sync.data[k];
      await sync.set((await encodeDoc({ v: 1, at: clock.t, by: 'dlater', devices: {}, c: { later: extra }, out })).items);
    };
    await start(later, ['laterToo']);
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'A');
    await a.ps.turnOn();
    assert.deepEqual((await read()).c.later, later);
    assert.deepEqual((await read()).out, ['laterToo']);
    const { writes } = sync;
    for (const reason of ['soon', 'now', 'daily']) { clock.t += 60000; await a.ps.run(reason); }
    assert.equal(sync.writes, writes);

    const noise = Array.from(crypto.getRandomValues(new Uint8Array(4000)), (x) => x.toString(36)[0]).join('');
    await start({ k1: { t: 1, d: 'dlater', x: noise } });
    const small = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'B', { total: 102400, item: 8192, budget: 2000, chunk: 7000, margin: 0 });
    const { lastSync } = await small.ps.turnOn();
    assert.deepEqual([lastSync.ok, lastSync.leftOut], [true, []], 'not named: this version has no word for it');
    const doc = await read();
    assert.deepEqual([doc.c.prefs.lang.x, doc.c.later, doc.out], ['fr', undefined, ['later']]);
  });

  it('a copy too big for both: written in turn at most once a day, not each time the other syncs', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(2000)), (x) => x.toString(36)[0]).join('');
    const limits = { total: 102400, item: 8192, budget: 3000, chunk: 7000, margin: 0 };
    const a = computer(sync, { [KEYS.templates]: [template('a1', noise())] }, clock, 'A', limits);
    const b = computer(sync, { [KEYS.templates]: [template('b1', noise())] }, clock, 'B', limits);
    await a.ps.turnOn();
    clock.t += H;
    const joined = await b.ps.turnOn();
    assert.deepEqual(joined.lastSync.leftOut, ['templates']);
    const writes = sync.writes;
    for (let i = 0; i < 4; i += 1) {
      clock.t += 60000;
      await a.ps.run('soon');
      await b.ps.run('soon');
    }
    assert.equal(sync.writes, writes);
  });

  it('a copy too big for one computer only: the other follows without writing it back', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const noise = () => Array.from(crypto.getRandomValues(new Uint8Array(4000)), (x) => x.toString(36)[0]).join('');
    const limits = { total: 102400, item: 8192, budget: 3000, chunk: 7000, margin: 0 };
    const a = computer(sync, { [KEYS.templates]: [template('a1', noise())] }, clock, 'A', limits);
    const b = computer(sync, { [KEYS.settings]: { lang: 'en' } }, clock, 'B', limits);
    assert.deepEqual((await a.ps.turnOn()).lastSync.leftOut, ['templates']);
    clock.t += H;
    await b.ps.turnOn();
    clock.t += 60000;
    await a.ps.run('soon');
    const writes = sync.writes;
    for (let i = 0; i < 4; i += 1) {
      clock.t += 60000;
      await b.ps.run('soon');
      await a.ps.run('soon');
    }
    assert.equal(sync.writes, writes);
  });

  it('a draft sent here while sync was off goes from the other computers once it is on again', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const dD = { id: 'dD', description: 'ACME licences', lines: [] };
    const b = computer(sync, { [KEYS.drafts]: { dD }, [KEYS.history]: [], [KEYS.activeDraft]: null }, clock, 'B');
    const a = computer(sync, { [KEYS.history]: [], [KEYS.activeDraft]: null }, clock, 'A');
    await b.ps.turnOn();
    clock.t += H;
    await a.ps.turnOn();
    assert.ok(a.local.data[KEYS.drafts].dD);
    await a.ps.turnOff();
    delete a.local.data[KEYS.drafts].dD;
    a.local.data[KEYS.history] = [{ draftId: 'dD', number: '90001' }];
    clock.t += H;
    await a.ps.turnOn();
    for (let i = 0; i < 3; i += 1) {
      clock.t += H;
      await a.ps.run('daily');
      await b.ps.run('daily');
    }
    assert.equal(b.local.data[KEYS.drafts].dD, undefined);
    assert.equal(a.local.data[KEYS.drafts].dD, undefined);
  });

  it('a copy of a later format, whatever its shape, is never overwritten', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    sync.data[META_KEY] = { v: 2, n: 100, sum: 0 };
    const a = computer(sync, { [KEYS.settings]: { lang: 'fr' } }, clock, 'A');
    assert.equal((await a.ps.turnOn()).lastSync.error, 'newer');
    clock.t += 11 * 60000;
    assert.equal((await a.ps.run('now')).error, 'newer');
    assert.equal(sync.writes, 0);
  });

  it('turned off, then on again: what changed here meanwhile is kept, and notes are combined', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, {
      [KEYS.poNotes]: { [PO]: { text: 'Call ACME', at: 1 }, '999001|90002': { text: 'Old remark', at: 1 } },
      [KEYS.templates]: [template('a1', 'ACME licences')],
    }, clock, 'A');
    await a.ps.turnOn();
    await a.ps.turnOff();
    clock.t += H;
    a.local.data[KEYS.poNotes] = { [PO]: { text: 'Invoice expected Friday', at: clock.t }, '999001|90002': { text: 'Old remark', at: 1 } };
    a.local.data[KEYS.templates] = [template('a1', 'ACME licenses, renewed')];
    await a.ps.turnOn();
    const note = a.local.data[KEYS.poNotes][PO].text;
    assert.match(note, /Call ACME/);
    assert.match(note, /Invoice expected Friday/);
    assert.equal(a.local.data[KEYS.poNotes]['999001|90002'].text, 'Old remark');
    assert.equal(a.local.data[KEYS.templates][0].draft.description, 'ACME licenses, renewed');
    const b = computer(sync, {}, clock, 'B');
    clock.t += H;
    await b.ps.turnOn();
    assert.equal(b.local.data[KEYS.templates][0].draft.description, 'ACME licenses, renewed');
    assert.equal(b.local.data[KEYS.poNotes][PO].text, note);
  });

  for (const lost of ['could not be written', 'was overwritten by another computer\'s']) {
    it(`a note and follow-up whose copy ${lost}: both computers' texts and chases are kept`, async () => {
      const sync = fakeSync();
      const clock = { t: Date.UTC(2026, 10, 2, 9) };
      const chase = (at, login) => ({ at, kind: 'receive', to: { login, name: login } });
      const followup = (...chases) => ({ [PO]: { chases, next: null, note: '', at: chases.at(-1).at } });
      const a = computer(sync, { [KEYS.poNotes]: { [PO]: { text: 'Call ACME', at: 1 } }, [KEYS.followups]: followup(chase(clock.t - 3, 'jdoe')) }, clock, 'A');
      const b = computer(sync, {}, clock, 'B');
      await a.ps.turnOn();
      clock.t += H;
      await b.ps.turnOn();
      const before = structuredClone(sync.data);
      clock.t += H;
      a.local.data[KEYS.poNotes] = { [PO]: { text: 'Call ACME. Quote asked.', at: clock.t } };
      a.local.data[KEYS.followups] = followup(chase(clock.t - H * 2 - 3, 'jdoe'), chase(clock.t, 'asmith'));
      const set = sync.set;
      if (lost === 'could not be written') sync.set = async () => { throw new Error('QUOTA_BYTES quota exceeded'); };
      await a.ps.run('now');
      sync.set = set;
      for (const k of Object.keys(sync.data)) delete sync.data[k];
      Object.assign(sync.data, before);
      clock.t += H;
      b.local.data[KEYS.poNotes] = { [PO]: { text: 'Call ACME. Waiting for the invoice.', at: clock.t } };
      b.local.data[KEYS.followups] = followup(...b.local.data[KEYS.followups][PO].chases, chase(clock.t, 'bking'));
      await b.ps.run('now');
      clock.t += H;
      await a.ps.run('now');
      await b.ps.run('now');
      for (const c of [a, b]) {
        assert.match(c.local.data[KEYS.poNotes][PO].text, /Quote asked\.[\s\S]*Waiting for the invoice\./);
        assert.deepEqual(c.local.data[KEYS.followups][PO].chases.map((x) => x.to.login), ['jdoe', 'asmith', 'bking']);
      }
    });
  }

  it('a change another computer built on is taken as it is, not combined again', async () => {
    const sync = fakeSync();
    const clock = { t: Date.UTC(2026, 10, 2, 9) };
    const a = computer(sync, { [KEYS.poNotes]: { [PO]: { text: 'Call ACME', at: 1 } } }, clock, 'A');
    const b = computer(sync, {}, clock, 'B');
    await a.ps.turnOn();
    clock.t += H;
    await b.ps.turnOn();
    clock.t += H;
    a.local.data[KEYS.poNotes] = { [PO]: { text: 'Quote asked', at: clock.t } };
    await a.ps.run('now');
    clock.t += H;
    await b.ps.run('now');
    b.local.data[KEYS.poNotes] = { [PO]: { text: 'Quote received', at: clock.t } };
    clock.t += H;
    await b.ps.run('now');
    await a.ps.run('now');
    assert.equal(a.local.data[KEYS.poNotes][PO].text, 'Quote received');
  });
});

// The configuration link and key, and what the organization settings say of sync (1.99). Made-up tenants and keys.
describe('sync: the link and key, on approved work accounts (1.99)', () => {
  const MINE = '11111111-1111-4111-8111-111111111111';
  const URL1 = 'https://settings.example.test/po-boost.json';
  const file = (section) => ({ format: 'po-boost-organization', version: 2, revision: 1, name: 'ACME', talentia: { url: 'https://talentia.example.test', signInName: 'acme' }, ...(section ? { sync: section } : {}) });
  const settings = (section = { tenants: [MINE] }, keys = ['key-1'], url = URL1) => {
    const layers = [{ source: newSource('link', { label: 'settings.example.test', url }), raw: parseBase(file(section)).raw }];
    return { [ORG_KEY]: composeOrg(layers).settings, [LAYERS_KEY]: layers, [LINKS_KEY]: { links: { [url]: { keys, checkedAt: '2026-11-01T00:00:00Z' } } } };
  };
  const clockOf = () => ({ t: Date.UTC(2026, 10, 2, 9) });
  function who(state = 'approved') {
    const it = { state, asked: 0, account: async () => { it.asked += 1; return { state: it.state }; } };
    return it;
  }
  const on = async (c) => { await c.ps.turnOn(); return c.ps.linkOn(); };
  const linkOf = (sync) => sync.data[LINK_KEY];
  const keysOf = (c, url = URL1) => linksOf(c.local.data[LINKS_KEY]).links[url].keys;

  it('off until chosen: sync alone never writes the link', async () => {
    const sync = fakeSync();
    const user = who();
    const a = computer(sync, settings(), clockOf(), 'A', null, { account: user.account });
    const status = await a.ps.turnOn();
    assert.equal(linkOf(sync), undefined);
    assert.equal(user.asked, 0, 'the account is not read');
    assert.deepEqual(status.link, { offered: true, on: false, locked: false });
    assert.equal((await computer(sync, settings(null), clockOf(), 'B').ps.status()).link.offered, false);
  });

  it('writes it from an approved account only, and follows a replaced key to the other computers', async () => {
    const sync = fakeSync();
    const clock = clockOf();
    const user = who();
    const a = computer(sync, settings(), clock, 'A', null, { account: user.account });
    const b = computer(sync, settings(), clock, 'B', null, { account: user.account });
    await on(a);
    assert.deepEqual([linkOf(sync).url, linkOf(sync).keys, linkOf(sync).talentia, linkOf(sync).tenants], [URL1, ['key-1'], 'https://talentia.example.test', [MINE]]);
    await on(b);
    clock.t += H;
    a.local.data[LINKS_KEY] = { links: { [URL1]: { keys: ['key-2'] } } };
    await a.ps.run('now');
    clock.t += H;
    await b.ps.run('now');
    assert.deepEqual(keysOf(b), ['key-2', 'key-1']);
    assert.equal(b.local.data[LINKS_KEY].nextAt, 0, 'read again at once');
    // Another link on a third computer is never applied by itself.
    const other = 'https://other.example.test/po-boost.json';
    const c = computer(sync, settings({ tenants: [MINE] }, ['key-9'], other), clock, 'C', null, { account: user.account });
    await on(c);
    assert.deepEqual(keysOf(c, other), ['key-9']);
  });

  it('unknown sends nothing and keeps it; another tenant or a personal account takes it out', async () => {
    for (const [state, kept] of [['unknown', true], ['none', true], ['permission', true], ['other', false], ['personal', false]]) {
      const sync = fakeSync();
      const clock = clockOf();
      const user = who();
      const a = computer(sync, settings(), clock, 'A', null, { account: user.account });
      await on(a);
      user.state = state;
      clock.t += H;
      a.local.data[LINKS_KEY] = { links: { [URL1]: { keys: ['key-2'] } } };
      await a.ps.run('now');
      assert.deepEqual(linkOf(sync)?.keys, kept ? ['key-1'] : undefined, state);
      assert.ok(sync.data[META_KEY], 'the rest keeps syncing');
    }
  });

  // Web Locks as the browser has them: one holder per name, the others in turn, or none when only a free one is wanted.
  function fakeLocks() {
    const tails = new Map();
    return {
      request(name, a, b) {
        const [options, fn] = typeof a === 'function' ? [{}, a] : [a, b];
        const held = tails.get(name);
        if (options.ifAvailable && held) return Promise.resolve().then(() => fn(null));
        const turn = (held || Promise.resolve()).then(() => fn({ name }));
        const tail = turn.catch(() => {}).then(() => { if (tails.get(name) === tail) tails.delete(name); });
        tails.set(name, tail);
        return turn;
      },
    };
  }

  it('an alarm that wakes this worker is not lost to its start (1.100)', async () => {
    const sync = fakeSync();
    const clock = clockOf();
    const a = computer(sync, settings(), clock, 'A', null, { locks: fakeLocks() });
    await a.ps.turnOn();
    clock.t += H;
    const [, alarm] = await Promise.all([a.ps.onStart(), a.ps.onAlarm(SOON_ALARM)]);
    assert.equal(alarm.ok, true);
  });

  // Another person signed in while a sync runs (lib/data-owner.js): nothing more goes to the browser's sync.
  const LOCK = { generation: 'g2', locked: true, name: 'Bea' };
  it('locked right before the link is written, or the copy: neither is, and nothing is dated here (1.100)', async () => {
    for (const before of ['link', 'copy']) {
      const sync = fakeSync();
      const user = who();
      const clock = clockOf();
      const a = computer(sync, { ...settings(), [KEYS.poNotes]: { [PO]: { text: 'Call ACME', at: 1 } } }, clock, 'A', null, { account: user.account });
      await on(a);
      assert.ok(linkOf(sync) && sync.data[META_KEY], 'both written before');
      clock.t += H;
      a.local.data[KEYS.poNotes] = { [PO]: { text: 'Quote asked', at: clock.t } };
      if (before === 'link') delete sync.data[LINK_KEY];
      const were = structuredClone(sync.data);
      const lock = () => { a.local.data[KEYS.dataLock] = LOCK; };
      const { get } = a.local;
      const free = sync.getBytesInUse;
      if (before === 'link') a.local.get = async (keys) => { const got = await get(keys); if (String(keys) === `${LAYERS_KEY},${LINKS_KEY}`) lock(); return got; };
      else sync.getBytesInUse = async () => { lock(); return free.call(sync); };
      assert.deepEqual(await a.ps.run('now'), { off: true }, before);
      assert.deepEqual(sync.data, were, before);
      assert.ok(a.local.data[KEYS.dataLock], 'locked during the sync');
      a.local.get = get;
      sync.getBytesInUse = free;
      delete a.local.data[KEYS.dataLock];
      assert.equal((await a.ps.run('now')).ok, true);
      assert.notDeepEqual(sync.data, were, `${before}: written once it is the owner's again`);
    }
  });

  it('a command delayed past "start with mine" changes nothing for the next person (1.100)', async () => {
    for (const op of ['resume', 'remove']) {
      const sync = fakeSync();
      const clock = { t: Date.UTC(2026, 10, 2, 9) };
      const other = computer(sync, { [KEYS.poNotes]: { [PO]: { text: 'Ada\'s note', at: 1 } } }, clock, 'B');
      await other.ps.turnOn();
      const paused = { v: 2, on: false, paused: true };
      const locks = fakeLocks();
      const a = computer(sync, { [SYNC_KEYS.state]: paused }, clock, 'A', null, { locks });
      const { get } = a.local;
      const were = structuredClone(sync.data);
      let go;
      const waiting = new Promise((resolve) => { go = resolve; });
      let reached;
      const there = new Promise((resolve) => { reached = resolve; });
      let running;
      if (op === 'resume') {
        // Its first read of the state answered late.
        let first = true;
        a.local.get = async (keys) => {
          const got = await get(keys);
          if (first && String(keys) === SYNC_KEYS.state) { first = false; reached(); await waiting; }
          return got;
        };
        running = a.ps.turnOn({ resume: true });
      } else {
        locks.request(SYNC_LOCK, async () => { reached(); await waiting; });
        running = a.ps.removeCopy();
      }
      await there;
      await new Promise((tick) => { setImmediate(tick); });
      Object.assign(a.local.data, { [KEYS.dataLock]: { generation: 'g2', locked: false }, [GENERATION]: 'after', [SYNC_KEYS.state]: paused });
      go();
      await running.catch((err) => assert.equal(err.code, 'stale'));
      assert.deepEqual([a.local.data[SYNC_KEYS.state], a.local.data[KEYS.poNotes]], [paused, undefined], `${op}: still paused, nothing brought`);
      assert.deepEqual(sync.data, were, `${op}: the copy as it was`);
      a.local.get = get;
      if (op === 'resume') assert.equal((await a.ps.turnOn({ resume: true })).on, true, 'the next person\'s own Resume');
      else {
        await a.ps.removeCopy();
        assert.deepEqual(sync.data, {}, 'the next person\'s own removal');
      }
    }
  });

  it('what waits a moment after a change does nothing once locked (1.100)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const passed = async () => { await flush(); t.mock.timers.tick(5000); await flush(); };
    const flush = async () => { for (let i = 0; i < 60; i += 1) await new Promise((go) => { setImmediate(go); }); };
    for (const locked of [false, true]) {
      const sync = fakeSync();
      const user = who();
      const clock = clockOf();
      const a = computer(sync, settings(), clock, 'A', null, { account: user.account });
      await on(a);
      clock.t += H;
      const ledger = structuredClone(a.local.data[SYNC_KEYS.ledger]);
      a.local.data[KEYS.poNotes] = { [PO]: { text: 'Call ACME', at: clock.t } };
      a.local.data[ORG_KEY] = null;
      await a.ps.onLocalChanged({ [KEYS.poNotes]: {}, [ORG_KEY]: {} });
      if (locked) { await flush(); a.local.data[KEYS.dataLock] = LOCK; }
      await passed();
      assert.equal(!!linkOf(sync), locked, 'the link the settings no longer allow');
      assert.equal(JSON.stringify(a.local.data[SYNC_KEYS.ledger]) === JSON.stringify(ledger), locked, 'the change dated');
    }
  });

  it('"Delete all data" takes the link and key out; with sync already off, nothing is touched (1.100)', async () => {
    const sync = fakeSync();
    const user = who();
    const a = computer(sync, settings(), clockOf(), 'A', null, { account: user.account, locks: fakeLocks() });
    const reset = async () => {
      const state = a.local.data[SYNC_KEYS.state];
      for (const key of Object.keys(a.local.data)) delete a.local.data[key];
      await a.ps.onLocalChanged({ [SYNC_KEYS.state]: { oldValue: state } });
    };
    await on(a);
    await reset();
    assert.equal(linkOf(sync), undefined);
    assert.deepEqual(a.local.data, {}, 'nothing written back');
    assert.ok(sync.data[META_KEY], 'the copy of the data stays');

    Object.assign(a.local.data, settings());
    await on(a);
    await a.ps.turnOff();
    await sync.set({ [LINK_KEY]: { v: 1, url: URL1 } });
    await reset();
    assert.ok(linkOf(sync), 'another computer\'s');

    Object.assign(a.local.data, settings());
    await on(a);
    const state = a.local.data[SYNC_KEYS.state];
    await a.ps.onLocalChanged({ [SYNC_KEYS.state]: { oldValue: state } });
    assert.ok(linkOf(sync), 'on again by then: kept');
  });

  it('a link the settings no longer turn on is taken out by the computer that put it there (1.100)', async () => {
    const soft = { tenants: [MINE], data: { default: 'on' }, linkAndKey: { default: 'on' } };
    for (const [label, later] of [['default off', { ...soft, linkAndKey: { default: 'off' } }], ['no tenants', null]]) {
      const sync = fakeSync();
      const user = who();
      const a = computer(sync, settings(soft), clockOf(), 'A', null, { account: user.account });
      await a.ps.reconcile();
      assert.ok(linkOf(sync), label);
      const b = computer(sync, settings(later), clockOf(), 'B', null, { account: user.account });
      await b.ps.reconcile();
      assert.ok(linkOf(sync), `${label}: a computer that never synced it leaves it`);
      Object.assign(a.local.data, settings(later));
      const remove = sync.remove.bind(sync);
      sync.remove = async () => { throw new Error('offline'); };
      await a.ps.reconcile();
      assert.ok(linkOf(sync), label);
      sync.remove = remove;
      await a.ps.reconcile();
      assert.equal(linkOf(sync), undefined, `${label}: tried again`);
    }
  });

  it('a link and key that cannot be synced is said apart, the data still synced, and tried again (1.100)', async () => {
    const sync = fakeSync();
    const clock = clockOf();
    const user = who();
    const a = computer(sync, settings(), clock, 'A', null, { account: user.account });
    const b = computer(sync, settings(), clock, 'B', null, { account: user.account });
    const set = sync.set.bind(sync);
    sync.set = async (items) => { if (LINK_KEY in items) throw new Error('QUOTA_BYTES_PER_ITEM'); return set(items); };
    const failed = await on(a);
    assert.deepEqual([failed.lastSync.ok, failed.lastSync.linkError, linkOf(sync)], [true, 'failed', undefined]);
    sync.set = set;
    clock.t += H;
    await a.ps.run('now');
    assert.equal((await a.ps.status()).lastSync.linkError, '');
    assert.deepEqual(linkOf(sync).keys, ['key-1']);

    await on(b);
    clock.t += H;
    a.local.data[LINKS_KEY] = { links: { [URL1]: { keys: ['key-2'] } } };
    await a.ps.run('now');
    const update = b.local.updateMany.bind(b.local);
    b.local.updateMany = async (keys, fn) => { if (keys.includes(LINKS_KEY)) throw new Error('disk'); return update(keys, fn); };
    clock.t += H;
    await b.ps.run('now');
    assert.equal((await b.ps.status()).lastSync.linkError, 'failed', 'the key not taken here');
    b.local.updateMany = update;
    clock.t += H;
    await b.ps.run('now');
    assert.equal((await b.ps.status()).lastSync.linkError, '');
    assert.deepEqual(keysOf(b), ['key-2', 'key-1']);
  });

  it('only the computer that sent the link and key takes them out; deleting the copy always does (1.100)', async () => {
    const sync = fakeSync();
    const clock = clockOf();
    const user = who();
    const a = computer(sync, settings(), clock, 'A', null, { account: user.account, locks: fakeLocks() });
    const b = computer(sync, settings(), clock, 'B', null, { account: user.account, locks: fakeLocks() });
    await on(a);
    await on(b);
    await b.ps.linkOff();
    assert.ok(linkOf(sync), 'b only agreed with it: link off there leaves it');
    await b.ps.linkOn();
    await b.ps.turnOff();
    assert.ok(linkOf(sync), 'sync off there leaves it');

    await on(b);
    clock.t += H;
    b.local.data[LINKS_KEY] = { links: { [URL1]: { keys: ['key-2'] } } };
    await b.ps.run('now');
    await a.ps.linkOff();
    assert.deepEqual(linkOf(sync)?.keys, ['key-2'], 'b\'s newer one stays');
    await a.ps.removeCopy();
    assert.equal(linkOf(sync), undefined);
  });

  it('"Delete all data": the link and key removal is tried again, and said when it fails (1.100)', async () => {
    const sync = fakeSync();
    const user = who();
    const a = computer(sync, settings(), clockOf(), 'A', null, { account: user.account, locks: fakeLocks() });
    const remove = sync.remove.bind(sync);
    let failures = 1;
    sync.remove = async (keys) => { if (failures-- > 0) throw new Error('offline'); return remove(keys); };
    await on(a);
    assert.deepEqual(await a.ps.removeForReset(), { left: false });
    assert.equal(linkOf(sync), undefined);
    assert.equal((await a.ps.status()).on, false);

    failures = 0;
    await on(a);
    failures = Infinity;
    assert.deepEqual(await a.ps.removeForReset(), { left: true });
    assert.ok(linkOf(sync));
    await a.ps.reconcile();
    assert.equal((await a.ps.status()).on, false, 'not turned on again before the data goes');

    failures = 0;
    await on(a);
    await sync.set({ [LINK_KEY]: { ...linkOf(sync), by: 'another' } });
    assert.deepEqual(await a.ps.removeForReset(), { left: false });
    assert.ok(linkOf(sync), 'another computer\'s stays');
  });

  it('"Delete all data" says the link and key may be left from what the browser\'s sync holds (1.100)', async () => {
    const setUp = async ({ turnedOn = true } = {}) => {
      const sync = fakeSync();
      const user = who();
      const a = computer(sync, settings(), clockOf(), 'A', null, { account: user.account, locks: fakeLocks() });
      if (turnedOn) await on(a);
      return { sync, a };
    };
    const offline = async () => { throw new Error('offline'); };
    const forget = (a) => { a.local.data[SYNC_KEYS.state] = { ...a.local.data[SYNC_KEYS.state], link: null }; };

    // Written there, the worker stopped before it was noted here.
    let { sync, a } = await setUp();
    forget(a);
    sync.remove = offline;
    assert.deepEqual(await a.ps.removeForReset(), { left: true });
    assert.ok(linkOf(sync));

    // Seen, then neither removed nor read again.
    ({ sync, a } = await setUp());
    forget(a);
    const { get } = sync;
    sync.remove = async () => { sync.get = offline; return offline(); };
    assert.deepEqual(await a.ps.removeForReset(), { left: true });
    sync.get = get;

    // Another computer's, which could not have been removed: nothing of this one's is left.
    ({ sync, a } = await setUp());
    await sync.set({ [LINK_KEY]: { ...linkOf(sync), by: 'another' } });
    sync.remove = offline;
    assert.deepEqual(await a.ps.removeForReset(), { left: false });

    // Not readable: it may be there when sync was on here, never when it was not.
    ({ sync, a } = await setUp());
    forget(a);
    sync.get = offline;
    assert.deepEqual(await a.ps.removeForReset(), { left: true });
    ({ sync, a } = await setUp({ turnedOn: false }));
    sync.get = offline;
    sync.remove = offline;
    assert.deepEqual(await a.ps.removeForReset(), { left: false });
  });

  it('turned off, or the copy deleted: the link and key go too', async () => {
    const sync = fakeSync();
    const user = who();
    const a = computer(sync, settings(), clockOf(), 'A', null, { account: user.account });
    await on(a);
    await a.ps.linkOff();
    assert.equal(linkOf(sync), undefined);
    await a.ps.linkOn();
    assert.ok(linkOf(sync));
    await a.ps.removeCopy();
    assert.deepEqual(sync.data, {});
    await a.ps.turnOn();
    assert.ok(linkOf(sync));
    await a.ps.turnOff();
    assert.equal(linkOf(sync), undefined, 'sync off here: the link and key go');
    assert.ok(sync.data[META_KEY], 'the rest of the copy stays');
  });

  it('a link known to serve signed files stays marked so, whichever computer writes', async () => {
    const sync = fakeSync();
    const clock = clockOf();
    const user = who();
    const signedHere = settings();
    signedHere[LINKS_KEY].links[URL1].signed = true;
    const a = computer(sync, signedHere, clock, 'A', null, { account: user.account });
    const b = computer(sync, settings({ tenants: [MINE] }, ['key-2']), clock, 'B', null, { account: user.account });
    await on(a);
    assert.equal(linkOf(sync).signed, true);
    clock.t += H;
    await on(b);
    assert.equal(linkOf(sync).signed, true);
    assert.deepEqual(linkOf(sync).keys, ['key-1'], 'B takes A\'s key first');
    clock.t += H;
    await b.ps.run('now');
    assert.equal(linkOf(sync).signed, true);
  });

  it('enforced on approved accounts: off elsewhere, the copy kept; a lifted enforcement gives the choice back', async () => {
    const enforced = { tenants: [MINE], accounts: 'approved', data: { default: 'on', userCanChange: false }, linkAndKey: { default: 'on', userCanChange: false } };
    const sync = fakeSync();
    const clock = clockOf();
    const user = who();
    const a = computer(sync, { ...settings(), [SYNC_KEYS.state]: { v: 2, on: false, deviceId: 'dA', choice: false } }, clock, 'A', null, { account: user.account });
    Object.assign(a.local.data, settings(enforced));
    await a.ps.reconcile();
    assert.deepEqual([(await a.ps.status()).on, (await a.ps.status()).locked, !!linkOf(sync), !!sync.data[META_KEY]], [true, true, true, true]);
    await a.ps.turnOff();
    await a.ps.linkOff();
    assert.ok((await a.ps.status()).on && linkOf(sync), 'locked');

    user.state = 'other';
    clock.t += 2 * H;
    assert.equal((await a.ps.run('now')).error, 'account');
    assert.equal(linkOf(sync), undefined);
    assert.ok(sync.data[META_KEY], 'the ordinary copy stays');
    assert.equal((await a.ps.status()).on, false);

    Object.assign(a.local.data, settings({ tenants: [MINE], data: { default: 'on' } }));
    await a.ps.reconcile();
    assert.equal((await a.ps.status()).on, false, 'the choice made before wins over the default');
  });

  it('paused after starting afresh (1.100): nothing read or written, even enforced, until the user turns it on', async () => {
    const enforced = { tenants: [MINE], accounts: 'approved', data: { default: 'on', userCanChange: false }, linkAndKey: { default: 'on', userCanChange: false } };
    for (const rules of [enforced, { tenants: [MINE] }]) {
      const sync = fakeSync();
      const clock = clockOf();
      const user = who();
      const before = computer(sync, { ...settings(), [KEYS.templates]: [template('old', 'The last person\'s')] }, clock, 'A', null, { account: user.account });
      await on(before);
      const copy = structuredClone(sync.data);
      const writes = sync.writes;
      const a = computer(sync, { ...settings(rules), [SYNC_KEYS.state]: { v: 2, on: false, paused: true } }, clock, 'A', null, { account: user.account });
      await a.ps.reconcile();
      await a.ps.onStart();
      await a.ps.run('now');
      await a.ps.turnOn();
      await a.ps.check();
      const status = await a.ps.status();
      assert.deepEqual([status.on, status.paused, status.link.on, sync.writes], [false, true, false, writes]);
      assert.deepEqual([sync.data, a.local.data[KEYS.templates]], [copy, undefined]);
      await a.ps.turnOn({ resume: true });
      assert.deepEqual([(await a.ps.status()).on, (await a.ps.status()).paused], [true, false]);
      assert.equal(a.local.data[KEYS.templates].length, 1);
    }
  });

  it('a default the settings give turns sync on once, never over a choice; the demo changes nothing', async () => {
    const soft = { tenants: [MINE], data: { default: 'on' } };
    const sync = fakeSync();
    const user = who();
    const a = computer(sync, settings(soft), clockOf(), 'A', null, { account: user.account });
    await a.ps.reconcile();
    assert.equal((await a.ps.status()).on, true);
    await a.ps.turnOff();
    await a.ps.reconcile();
    assert.equal((await a.ps.status()).on, false);
    const demo = computer(sync, { [ORG_KEY]: { demo: true } }, clockOf(), 'D', null, { account: user.account, managed: { get: async () => ({ sync: { data: { default: 'on' } } }) } });
    await demo.ps.reconcile();
    assert.equal((await demo.ps.status()).on, false);
  });

  it('asks for the permission when the settings want sync and it is missing; refused, nothing is sent', async () => {
    const sync = fakeSync();
    const user = who('permission');
    const a = computer(sync, settings({ tenants: [MINE], accounts: 'approved', data: { default: 'on' } }), clockOf(), 'A', null, { account: user.account });
    await a.ps.reconcile();
    const status = await a.ps.status();
    assert.deepEqual([status.on, status.needsPermission, status.asked], [false, true, false]);
    assert.deepEqual(sync.data, {});
    assert.equal((await a.ps.putAway()).asked, true);
    user.state = 'approved';
    await a.ps.check();
    assert.equal((await a.ps.status()).on, true);
    assert.ok(sync.data[META_KEY]);
  });
});
