import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  planImport, applyImport, buildBackup, buildTemplatesFile, exportFileName, toJsonText, templateSignature, ImportError, ExportError, EARLIER_FORMATS,
} from '../../../extension/lib/backup.js';
import { newDraft, fingerprint } from '../../../extension/lib/model.js';
import { updateMany } from '../../../extension/lib/store.js';
import { DATA_KEYS } from '../../../extension/lib/profile-sync-data.js';
import { exportMarks, matchFingerprints, marksOf, resolvePending, deleteTag } from '../../../extension/lib/marks.js';

const NOW = Date.UTC(2026, 10, 27, 2, 30);
const line = (over = {}) => ({
  category: { code: 'HONORAIRE', label: 'Honoraires' }, subcategory: { code: 'HONO_IT', label: 'Honoraires IT' },
  item: { code: 'TEST-CATEGORY', label: 'Prestations informatiques' }, description: 'Data Engineer', quantity: 27,
  unit: { code: 'J', label: 'Jour' }, unitPrice: 720, ...over,
});
// A complete draft as the form stores it, with what Talentia said about its codes (names, address, axes).
const po = (over = {}) => ({
  ...newDraft({ company: '999001' }), createdAt: NOW - 3600000, updatedAt: NOW - 1800000,
  supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT', details: { name: 'NORTHWIND IT', address: ['1, rue de la Gare'] } },
  description: 'Data Engineer - A. MARTIN',
  department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES', axes: [{ code: 'CC-TEST', label: 'Digital' }] },
  nature: { code: 'AUTRE', label: 'Autre', manualReceipt: true },
  realizationDate: '2026-12-01', headerNote: 'Replacement\nuntil 31/12', lines: [line()],
  ...over,
});
const tpl = (id, name, over = {}) => ({ id, name, createdAt: NOW - 86400000, draft: po(over) });
const sent = (id, draftId, over = {}) => ({
  id, draftId, poNumber: '95962', sentAt: NOW - 7200000, draft: po({ id: draftId }), fingerprint: 'stale', amount: 19440, status: '2',
  statusLabel: 'Workflow externe', phase: 'done', reason: null, ...over,
});
// An export of PO Boost 1.0 to 1.5 (never protected): refused.
const legacy = (data) => ({ app: EARLIER_FORMATS.app, version: '1.5.0', exportedAt: '2026-11-27T00:00:00Z', data });
const roundTrip = (file) => JSON.parse(toJsonText(file));
const everything = (plan) => ({ templates: new Set(plan.templates.map((x) => x.key)), drafts: true, sent: true, recent: true });

describe('file names', () => {
  const day = new Date(2026, 10, 27, 0, 5, 9); // just after midnight, local time

  it('put the name first, then the local date in the international format (ISO 8601) and the time to the second', () => {
    assert.equal(exportFileName('Data Engineer - A. MARTIN', day), 'Data Engineer - A. MARTIN_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('Licences 2026/2027: Office', day), 'Licences 2026-2027 - Office_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('Say "hello" <now>?', day), 'Say \'hello\' -now_2026-11-27_00-05-09.json');
  });

  it('are safe on every system: no hidden, reversed, invisible or overlong names', () => {
    assert.equal(exportFileName('  ..hidden.  ', day), 'hidden_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('\u202Egnp.exe', day), 'gnp.exe_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('A\tB\nC\u200B', day), 'A B C_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('', day), 'PO Boost_2026-11-27_00-05-09.json');
    assert.equal(exportFileName(null, day), 'PO Boost_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('CON.txt', day), '_CON.txt_2026-11-27_00-05-09.json', 'Windows keeps CON for a device, whatever follows the dot');
    assert.equal(exportFileName('lpt1 .backup', day), '_lpt1 .backup_2026-11-27_00-05-09.json');
    assert.equal(exportFileName('CON', day), 'CON_2026-11-27_00-05-09.json', 'CON_2026-11-27… is an ordinary name');
    for (const long of ['é'.repeat(200), '😀'.repeat(100)]) {
      const base = exportFileName(long, day).replace(/_2026-11-27_00-05-09\.json$/, '');
      assert.ok(Buffer.byteLength(base) <= 120 && base.length > 0, long.slice(0, 4));
      assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(base), 'no broken character');
    }
  });
});

describe('export', () => {
  it('a backup holds what only this browser knows, never what was read from Talentia or VDoc', async () => {
    const stored = {
      settings: { lang: 'fr' },
      activeDraftId: 'd_empty',
      drafts: {
        d_work: po({ id: 'd_work', description: 'Work in progress', copiedFrom: { kind: 'talentia', label: 'PO 90100', headerOnly: true, asRead: true } }),
        d_empty: { ...newDraft({ company: '999001' }), id: 'd_empty' },
        d_sent: po({ id: 'd_sent' }),
        d_locked: po({ id: 'd_locked', description: 'Locked' }),
      },
      templates: [tpl('t_1', 'Data Engineer')],
      history: [sent('h_1', 'd_sent', { lastSeen: { status: '2', statusLabel: 'Workflow externe', amount: 19440, received: 0, at: NOW - 3600000 } })],
      journals: {
        d_locked: { draftId: 'd_locked', phase: 'header_created', poNumber: '95990', reason: 'after_header', attemptAt: NOW - 600000, draft: po({ id: 'd_locked', description: 'Locked' }) },
        d_work: { draftId: 'd_work', phase: 'preparing', draft: po({ id: 'd_work' }) },
      },
      recentValues: { supplier: [{ code: 'SUP-TEST-1', label: 'NORTHWIND IT' }], 'category:AUTRE': [{ code: 'HONORAIRE', label: 'Honoraires' }], bogus: [{ code: 'X' }] },
      lineLists: { '999001|AUTRE': { categories: [{ code: 'SECRET_LIST', label: 'From Talentia' }] } },
      vdocDocs: { 95962: { docId: '123', approvers: ['Jane ROE'] } },
      poPeriods: { '999001|95962': { start: '2026-10-01', end: '2026-12-31', at: NOW - 60000, desc: 'Data Engineer - A. MARTIN' } },
      poMarks: { tags: [{ id: 'g_a', name: 'Morgan', color: 'violet' }], pos: { '999001|95890': { fav: true, tags: ['g_a'], desc: 'Fabrikam - Conseils', at: NOW - 1000 } }, pending: [] },
    };
    const marks = await exportMarks({ marks: stored.poMarks, periods: stored.poPeriods }, { salt: 'abcdefghijklmnop' });
    const { file, skipped } = buildBackup(stored, { appVersion: '1.6.0', language: 'en', now: NOW, marks: marks.section });
    const text = toJsonText(file);
    assert.equal(skipped, 0);
    assert.deepEqual(Object.keys(file), ['format', 'formatVersion', 'exportedAt', 'exportedWith', 'templates', 'drafts', 'sentPurchaseOrders', 'poMarks', 'recentValues', 'preferences']);
    assert.deepEqual(file.poMarks.tags, [{ id: 'g_a', name: 'Morgan', color: 'violet' }]);
    assert.deepEqual(file.poMarks.items.map((x) => [Object.keys(x).sort().join(','), /^[0-9a-f]{64}$/.test(x.ref)]).sort(),
      [['favorite,ref,setAt,tags', true], ['period,ref,setAt', true]], 'favorites, tags and periods by fingerprint only');
    for (const leak of ['95890', '95962', 'Fabrikam', 'Data Engineer']) assert.ok(!JSON.stringify(file.poMarks).includes(leak), leak);
    assert.deepEqual([file.format, file.formatVersion, file.exportedAt, file.exportedWith], ['po-boost-backup', 1, '2026-11-27T02:30:00.000Z', 'PO Boost 1.6.0']);
    for (const leak of ['lineLists', 'SECRET_LIST', 'vdocDocs', 'Jane ROE', 'journals', 'activeDraftId', 'axes', 'CC-TEST', 'details', 'rue de la Gare', 'manualReceipt', 'fingerprint', 'bogus']) {
      assert.ok(!text.includes(leak), leak);
    }
    assert.deepEqual(file.drafts.map((d) => d.id), ['d_work'], 'no empty draft, no sent or locked one');
    assert.deepEqual(file.drafts[0].copiedFrom, { kind: 'talentia', label: 'PO 90100', headerOnly: true, asRead: true });
    assert.deepEqual(file.drafts[0].purchaseOrder.supplier, { code: 'SUP-TEST-1', label: 'NORTHWIND IT' });
    assert.deepEqual([file.drafts[0].purchaseOrder.company, file.drafts[0].purchaseOrder.expectedDeliveryDate], ['999001', '2026-12-01']);
    assert.deepEqual(file.sentPurchaseOrders.map((e) => [e.id, e.poNumber, e.phase, e.reason]),
      [['h_1', '95962', 'done', null], ['h_d_locked', '95990', 'needs_attention', 'after_header']], 'a send known only by its record is kept, to check');
    assert.equal(file.sentPurchaseOrders[0].lastSeen.at, '2026-11-27T01:30:00.000Z');
    assert.equal(file.templates[0].purchaseOrder.company, '999001');
    assert.ok(!('expectedDeliveryDate' in file.templates[0].purchaseOrder), 'a template has no date');
    assert.deepEqual(file.recentValues, { supplier: [{ code: 'SUP-TEST-1', label: 'NORTHWIND IT' }], 'category:AUTRE': [{ code: 'HONORAIRE', label: 'Honoraires' }] });
    assert.deepEqual(file.preferences, { language: 'fr' });
  });

  it('leaves out the configuration links and the key that opens their settings (1.96); sync leaves out both too', () => {
    const key = `POB1${'A'.repeat(160)}`;
    const stored = { settings: { lang: 'fr' }, orgLinks: { links: { 'https://example.test/s.json': { keys: [key] } } }, orgSettings: { name: 'ACME' }, orgLayers: [] };
    const text = toJsonText(buildBackup(stored, { now: NOW }).file);
    assert.doesNotMatch(text, /POB1|example\.test|ACME/);
    assert.ok(!DATA_KEYS.includes('orgLinks'));
  });

  it('shared templates carry no company, no ids and nothing only this browser knows', () => {
    const { file, skipped } = buildTemplatesFile([{ ...tpl('t_1', 'Data Engineer'), importedAt: NOW }], { appVersion: '1.6.0', now: NOW });
    assert.equal(skipped, 0);
    assert.deepEqual(Object.keys(file), ['format', 'formatVersion', 'exportedAt', 'exportedWith', 'templates']);
    assert.equal(file.format, 'po-boost-templates');
    const [x] = file.templates;
    assert.deepEqual(Object.keys(x), ['name', 'createdAt', 'purchaseOrder']);
    assert.deepEqual(Object.keys(x.purchaseOrder), ['supplier', 'description', 'department', 'nature', 'headerNote', 'lines']);
    assert.deepEqual(x.purchaseOrder.lines, [{
      category: { code: 'HONORAIRE', label: 'Honoraires' }, subcategory: { code: 'HONO_IT', label: 'Honoraires IT' },
      item: { code: 'TEST-CATEGORY', label: 'Prestations informatiques' }, description: 'Data Engineer', quantity: 27, unit: { code: 'J', label: 'Jour' }, unitPrice: 720,
    }]);
  });

  it('leaves out (and counts) what could not be imported again as it is', () => {
    const { file, skipped } = buildTemplatesFile([tpl('t_1', 'Fine'), tpl('t_2', '   '), tpl('t_3', 'No lines', { lines: [] })], { now: NOW });
    assert.deepEqual([file.templates.map((x) => x.name), skipped], [['Fine'], 2]);
  });

  it('saves no file it could not import again: too many items or over 5 MB', () => {
    const many = Array.from({ length: 2001 }, (_, i) => tpl(`t_${i}`, `Template ${i}`, { description: `T${i}` }));
    assert.throws(() => buildTemplatesFile(many, { now: NOW }), (err) => err instanceof ExportError && err.code === 'too_large');
    const note = 'x'.repeat(8000);
    const drafts = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`d_${i}`, po({ id: `d_${i}`, headerNote: note })]));
    assert.throws(() => buildBackup({ drafts }, { now: NOW }), (err) => err instanceof ExportError && err.code === 'too_large');
    assert.equal(buildTemplatesFile(many.slice(0, 2000), { now: NOW }).file.templates.length, 2000, 'up to the limit, it exports');
  });
});

describe('import', () => {
  it('brings a draft back with the date its user chose, and no other (1.97)', () => {
    const createdAt = new Date(2026, 10, 20, 12).getTime();
    const dateFrom = (appVersion, realizationDate, dateOwn) => {
      const { file } = buildBackup({ drafts: { d_1: po({ id: 'd_1', createdAt, realizationDate, dateOwn }) } }, { appVersion, now: NOW });
      return planImport(roundTrip(file), {}, { now: NOW, unlocked: true }).drafts.add[0].realizationDate;
    };
    assert.equal(dateFrom('1.97.0', ''), '', 'none chosen: none made up');
    assert.equal(dateFrom('1.96.0', '2026-11-20'), '', 'its creation day was the default before 1.97');
    assert.equal(dateFrom('1.96.0', '2026-12-01'), '2026-12-01');
    assert.equal(dateFrom('1.97.0', '2026-11-20', true), '2026-11-20', 'chosen since');
    assert.equal(dateFrom('1.98.0', '2026-11-20'), '', 'kept as it was begun, not opened since');
  });

  it('brings a backup back as it was, with codes only', () => {
    const stored = {
      templates: [tpl('t_1', 'Data Engineer')],
      drafts: { d_work: po({ id: 'd_work', copiedFrom: { kind: 'renewal', label: 'PO 95962', next: { start: '2027-01-01', end: '2027-03-31' }, text: 'updated', bogus: 1 } }) },
      history: [sent('h_1', 'd_sent', { lastSeen: { status: '2', statusLabel: 'Workflow externe', amount: 19440, received: 0, at: NOW - 3600000 } })],
      recentValues: { supplier: [{ code: 'SUP-TEST-1', label: 'NORTHWIND IT' }], unit: [{ code: 'J', label: 'Jour' }] }, settings: { lang: 'fr' },
    };
    const plan = planImport(roundTrip(buildBackup(stored, { appVersion: '1.6.0', now: NOW }).file), {}, { language: 'en', now: NOW, unlocked: true });
    assert.deepEqual([plan.kind, plan.exportedAt, plan.exportedWith], ['backup', NOW, 'PO Boost 1.6.0']);
    assert.deepEqual(plan.templates.map((x) => [x.status, x.finalName, x.supplier, x.lines, x.total]), [['new', 'Data Engineer', 'SUP-TEST-1', 1, 19440]]);
    assert.deepEqual([plan.drafts.add.map((d) => d.id), plan.sent.kept, plan.recent.count], [['d_work'], 1, 2]);
    assert.deepEqual(plan.language, { value: 'fr', suggested: true });

    const { updates, added } = applyImport(plan, everything(plan), {}, { now: NOW });
    const [t0] = updates.templates;
    assert.deepEqual([t0.name, t0.importedAt, t0.draft.company], ['Data Engineer', NOW, '999001']);
    assert.equal(templateSignature(t0.draft), templateSignature(stored.templates[0].draft), 'the same purchase order');
    assert.deepEqual(t0.draft.supplier, { code: 'SUP-TEST-1', label: 'SUP-TEST-1' }, 'names come from Talentia again');
    const d = updates.drafts.d_work;
    assert.deepEqual([d.company, d.realizationDate, d.headerNote, d.lines[0].item], ['999001', '2026-12-01', 'Replacement\nuntil 31/12', { code: 'TEST-CATEGORY', label: 'TEST-CATEGORY' }]);
    assert.deepEqual(d.copiedFrom, { kind: 'renewal', label: 'PO 95962', next: { start: '2027-01-01', end: '2027-03-31' }, text: 'updated' }, 'a renewal stays one (Renew is not offered again)');
    const [h0] = updates.history;
    assert.deepEqual([h0.id, h0.draftId, h0.draft.id, h0.poNumber, h0.importedAt], ['h_1', 'd_sent', 'd_sent', '95962', NOW]);
    assert.equal(h0.fingerprint, fingerprint(stored.history[0].draft), 'duplicate checks recognize it');
    assert.deepEqual(h0.lastSeen, { status: '2', statusLabel: 'Workflow externe', amount: 19440, received: 0, at: NOW - 3600000 });
    assert.deepEqual(updates.recentValues, { supplier: [{ code: 'SUP-TEST-1', label: 'SUP-TEST-1' }], unit: [{ code: 'J', label: 'J' }] });
    assert.deepEqual(added, {
      templates: [t0.id], drafts: 1, sent: 1, marks: 0, marksLater: 0, marksNoRoom: 0, marksLeftOut: 0, tags: 0, tagsLeftOut: 0, budgets: 0, budgetLinks: 0, notes: 0, followups: 0, owners: 0, attributes: 0, rates: 0, renewals: 0, choices: null, recent: 2,
      language: null, startPage: null, interface: null,
    });
    assert.ok(!('settings' in updates), 'the language is left as it is unless ticked');
  });

  it('budget lines and the POs linked to them come back; an older backup\'s own lines and budget file become lines (1.93)', () => {
    const stored = {
      budgetBook: { v: 1, lines: [{ id: 'BL-1', name: 'Run', costCenter: 'CC-TEST', years: { 2026: { budget: 1000, forecast: 1200 } } }] },
      budgetLinks: { v: 1, pos: { '999001|1': { parts: [{ id: 'BL-1', share: 0.5, fy: 2026 }], at: NOW } } },
    };
    const { file } = buildBackup(stored, { now: NOW });
    const plan = planImport(roundTrip(file), {}, { now: NOW, unlocked: true });
    const { updates, added } = applyImport(plan, { ...everything(plan), budgets: true }, {}, { now: NOW });
    assert.deepEqual([added.budgets, added.budgetLinks], [1, 1]);
    assert.deepEqual([updates.budgetBook.lines[0].name, updates.budgetBook.lines[0].years[2026]], ['Run', { budget: 1000, forecast: 1200 }]);
    assert.deepEqual(updates.budgetLinks.pos['999001|1'].parts, [{ id: 'BL-1', share: 0.5, fy: 2026 }]);
    const here = { budgetBook: { v: 1, lines: [{ id: 'bl_1', name: 'Mine', years: { 2026: { budget: 5 } } }] }, budgetLinks: { v: 1, pos: { '999001|1': { parts: [{ id: 'OTHER', share: 1 }], at: 1 } } } };
    const again = applyImport(planImport(roundTrip(file), here, { now: NOW, unlocked: true }), { templates: new Set(), budgets: true }, here, { now: NOW });
    assert.deepEqual([again.updates.budgetBook.lines[0].name, again.updates.budgetBook.lines[0].years[2026]], ['Mine', { budget: 5, forecast: 1200 }], 'completed, never replaced');
    assert.ok(!again.updates.budgetLinks, 'a link made here stays');

    const older = { ...roundTrip(file), budgetLines: [{ id: 'b_1', name: 'Digital', fy: 2026, amount: 900, dim: 'costCenter', values: ['CC-TEST'], pending: true }], budgetFile: { name: 'b.csv', year: '2026', lines: [{ id: 'BL-9', label: 'Old file', amount: 50 }] } };
    delete older.budgetBook;
    delete older.budgetLinks;
    const old = planImport(older, {}, { now: NOW, unlocked: true });
    assert.deepEqual(old.budgets.lines.map((l) => [l.id, l.years[2026].budget, l.rule?.dim ?? null]), [['Digital', 900, 'costCenter'], ['BL-9', 50, null]]);
  });

  it('keeps why the PO has several lines, their budget years and their own names; the item\'s name is worked out again', () => {
    const d = po({ id: 'd_ref', linesSplit: 'year', lines: [line({ budgetYear: '2026' }), line({ budgetYear: '2027', reference: 'Licences SAP' })] });
    const { file } = buildBackup({ drafts: { d_ref: d } }, { now: NOW });
    const out = file.drafts[0].purchaseOrder;
    assert.deepEqual([out.linesSplit, out.lines.map((l) => [l.budgetYear, l.externalReference ?? null])], ['year', [['2026', null], ['2027', 'Licences SAP']]]);
    const back = planImport(roundTrip(file), {}, { now: NOW, unlocked: true }).drafts.add[0];
    assert.deepEqual([back.linesSplit, back.lines.map((l) => [l.budgetYear, l.reference])], ['year', [['2026', null], ['2027', 'Licences SAP']]]);
    for (const [where, bad] of [['po', { linesSplit: 'month' }], ['line', { budgetYear: '26' }], ['line', { externalReference: 42 }]]) {
      const damaged = roundTrip(file);
      Object.assign(where === 'po' ? damaged.drafts[0].purchaseOrder : damaged.drafts[0].purchaseOrder.lines[1], bad);
      assert.throws(() => planImport(damaged, {}, { now: NOW, unlocked: true }), (err) => err instanceof ImportError && err.code === 'damaged', JSON.stringify(bad));
    }
  });

  it('refuses a file that is not a PO Boost file, comes from a newer PO Boost, or is damaged anywhere', () => {
    const tplFile = buildTemplatesFile([tpl('t', 'Fine')], { now: NOW }).file;
    const backup = buildBackup({ drafts: { d_1: po({ id: 'd_1' }) }, history: [sent('h_1', 'd_x')] }, { now: NOW }).file;
    const damaged = (base, mutate, part, index) => {
      const f = roundTrip(base);
      mutate(f);
      return [f, 'damaged', part, index];
    };
    const draft = (id, description = id) => ({ ...newDraft({ company: '999001' }), id, description });
    const cases = [
      [null, 'not_po_boost'], [[], 'not_po_boost'], ['text', 'not_po_boost'], [{ format: 'other' }, 'not_po_boost'], [{ app: 'other', data: {} }, 'not_po_boost'],
      [{ ...tplFile, formatVersion: 0 }, 'not_po_boost'], [{ ...tplFile, formatVersion: '1' }, 'not_po_boost'], [{ ...tplFile, formatVersion: 2 }, 'newer'],
      damaged(tplFile, (f) => { f.exportedAt = 'soon'; }, 'file'),
      damaged(tplFile, (f) => { f.templates = {}; }, 'templates'),
      damaged(tplFile, (f) => { f.templates[0].name = '   '; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.lines = []; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.lines = Array(21).fill(f.templates[0].purchaseOrder.lines[0]); }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.supplier = 'SUP-TEST-1'; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.supplier = { code: 'F0\u0000' }; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.lines[0].quantity = '27'; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].purchaseOrder.lines[0].unitPrice = 1e13; }, 'templates', 1),
      damaged(tplFile, (f) => { f.templates[0].createdAt = 'yesterday'; }, 'templates', 1),
      damaged(backup, (f) => { f.drafts[0].id = 'constructor'; }, 'drafts', 1),
      damaged(backup, (f) => { f.drafts[0].id = '__proto__'; }, 'drafts', 1),
      damaged(backup, (f) => { f.drafts[0].purchaseOrder.expectedDeliveryDate = '2026-02-30'; }, 'drafts', 1),
      damaged(backup, (f) => { f.drafts[0].purchaseOrder.company = '00 1352'; }, 'drafts', 1),
      damaged(backup, (f) => { f.sentPurchaseOrders[0].phase = 'header_created'; }, 'sent', 1),
      damaged(backup, (f) => { f.sentPurchaseOrders[0].poNumber = 'PO-1'; }, 'sent', 1),
      damaged(backup, (f) => { f.recentValues = { supplier: 'SUP-TEST-1' }; }, 'recent'),
      damaged(backup, (f) => { f.recentValues = JSON.parse('{"__proto__": [{"code": "X"}]}'); }, 'recent'),
      damaged(backup, (f) => { f.preferences = 'fr'; }, 'preferences'),
    ];
    for (const [file, code, part, index] of cases) {
      assert.throws(() => planImport(file, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.code === code && err.detail.part === part && err.detail.index === index,
        `${JSON.stringify(file)?.slice(0, 100)} → ${code} ${part ?? ''} ${index ?? ''}`);
    }
  });

  it('recognizes a template already here by its content, whatever its name, company or date; a name in use gets a number', () => {
    const mine = tpl('t_mine', 'Data Engineer');
    const shared = buildTemplatesFile([
      { ...mine, name: 'Copy of mine' },
      tpl('t_b', 'Data Engineer', { lines: [line({ unitPrice: 800 })] }),
      tpl('t_c', 'Other name', { lines: [line({ unitPrice: 800 })] }),
      tpl('t_d', 'data engineer', { lines: [line({ unitPrice: 900 })] }),
      tpl('t_e', 'Licences', { description: 'Licences', lines: [line({ item: { code: 'LICENCE' } })] }),
    ], { now: NOW }).file;
    const current = { templates: [mine] };
    const plan = planImport(roundTrip(shared), current, { scope: 'templates', now: NOW });
    assert.deepEqual(plan.templates.map((x) => [x.name, x.status, x.finalName ?? x.presentAs ?? null]), [
      ['Copy of mine', 'present', 'Data Engineer'], ['Data Engineer', 'new', 'Data Engineer (2)'], ['Other name', 'repeat', null],
      ['data engineer', 'new', 'data engineer (3)'], ['Licences', 'new', 'Licences'],
    ]);
    // The user leaves "data engineer" out; meanwhile another tab added the same "Licences".
    const later = { templates: [tpl('t_other_tab', 'Licences elsewhere', { description: 'Licences', lines: [line({ item: { code: 'LICENCE' } })] }), mine] };
    const { updates, added } = applyImport(plan, { templates: new Set(['1', '4']) }, later, { now: NOW });
    assert.deepEqual(updates.templates.map((x) => x.name), ['Data Engineer (2)', 'Licences elsewhere', 'Data Engineer'], 'named as the dialog showed, never twice');
    assert.equal(added.templates.length, 1);
    assert.equal(updates.templates[0].draft.company, '', 'a shared template uses the company of whoever uses it');
    assert.notEqual(updates.templates[0].id, updates.templates[1].id);
  });

  it('never brings back a sent draft, even one sent while the user was choosing what to import', () => {
    const draft = (id) => po({ id, description: id });
    // PO Boost leaves a sent draft out of its backups; a file holding one next to its send is refused all the same.
    const drafts = roundTrip(buildBackup({ drafts: Object.fromEntries(['sentThere', 'sentHere', 'lockedHere', 'fresh', 'late'].map((id) => [id, draft(id)])) }, { now: NOW }).file);
    const file = { ...drafts, sentPurchaseOrders: roundTrip(buildBackup({ history: [sent('h1', 'sentThere')] }, { now: NOW }).file).sentPurchaseOrders };
    const current = { history: [{ id: 'h9', draftId: 'sentHere', sentAt: 2 }], journals: { lockedHere: { phase: 'needs_attention' }, fresh: { phase: 'preparing' } } };
    const plan = planImport(file, current, { now: NOW, unlocked: true });
    assert.deepEqual([plan.drafts.add.map((d) => d.id).sort(), plan.drafts.sent], [['fresh', 'late'], 3]);
    const meanwhile = { ...current, journals: { ...current.journals, late: { phase: 'header_sending' } } };
    const { updates } = applyImport(plan, { ...everything(plan), sent: false }, meanwhile, { now: NOW });
    assert.deepEqual(Object.keys(updates.drafts), ['fresh'], 'even with its sends left out, the file\'s sent drafts stay out');
  });

  it('saves a ticked language in the same write as the rest, keeping the other settings', () => {
    const file = { format: 'po-boost-backup', formatVersion: 1, templates: buildTemplatesFile([tpl('t_1', 'Data')], { now: NOW }).file.templates, preferences: { language: 'fr' } };
    const current = { settings: { lang: 'en', company: '999001' } };
    const plan = planImport(file, current, { language: 'en', now: NOW, unlocked: true });
    const { updates, added } = applyImport(plan, { ...everything(plan), language: true }, current, { now: NOW });
    assert.deepEqual(Object.keys(updates).sort(), ['settings', 'templates']);
    assert.deepEqual([updates.settings, added.language], [{ lang: 'fr', company: '999001' }, 'fr']);
    const already = applyImport(plan, { ...everything(plan), language: true }, { settings: { lang: 'fr' } }, { now: NOW });
    assert.deepEqual([already.updates.settings, already.added.language], [undefined, null], 'switched meanwhile: nothing to write');
  });

  it('keeps everything already here: drafts, templates and sends; what does not fit in the 300 kept is left out and said', () => {
    const history = Array.from({ length: 298 }, (_, i) => ({ id: `h_cur${i}`, draftId: `d_cur${i}`, sentAt: NOW - i * 1000, phase: 'done' }));
    const mine = { ...po({ id: 'd_1', description: 'mine' }) };
    const current = { history, drafts: { d_1: mine } };
    const fileSends = Array.from({ length: 5 }, (_, i) => sent(`h_new${i}`, `d_new${i}`, { poNumber: String(96000 + i), sentAt: NOW - 500000 * (i + 1) }));
    const file = buildBackup({ history: [...fileSends, history[0]], drafts: { d_1: po({ id: 'd_1', description: 'theirs' }) } }, { now: NOW }).file;
    const plan = planImport(roundTrip(file), current, { now: NOW, unlocked: true });
    assert.deepEqual([plan.sent.add.length, plan.sent.present, plan.sent.kept, plan.drafts.present], [5, 1, 2, 1]);
    const { updates, added } = applyImport(plan, everything(plan), current, { now: NOW });
    assert.equal(updates.history.length, 300);
    assert.ok(history.every((e) => updates.history.includes(e)), 'every send already here stays, as it is');
    assert.deepEqual(updates.history.filter((e) => e.importedAt).map((e) => e.poNumber), ['96000', '96001'], 'the newest of the file');
    assert.equal(added.sent, 2);
    assert.ok(!('drafts' in updates), 'a draft already here is never replaced');
  });

  it('favorites, tags and periods travel as fingerprints: found again in Talentia\'s lists, or kept until it shows them', async () => {
    const orders = [
      { company: '999001', number: '95890', description: 'PRJ-01103 - Fabrikam - Conseils IT et M&A' },
      { company: '999001', number: '95872', description: 'PRJ-01071_DataEng_Contoso_Q4-26_Architecture' },
    ];
    const stored = {
      poMarks: {
        tags: [{ id: 'g_a', name: 'Morgan', color: 'violet' }, { id: 'g_b', name: 'Receptions', color: 'teal' }],
        pos: {
          '999001|95890': { fav: true, tags: ['g_a'], desc: orders[0].description, at: NOW - 5000 },
          '999001|95999': { fav: true, tags: [], desc: 'Closed one', at: NOW - 4000 },
        },
        pending: [],
      },
      // Set by PO Boost 1.8, which did not keep the description: Talentia's lists give it.
      poPeriods: { '999001|95872': { start: '2026-10-01', end: '2026-12-31', at: NOW - 3000 } },
    };
    assert.throws(() => buildBackup(stored, { now: NOW }), /marks section is missing/, 'never left out silently');
    const marks = await exportMarks({ marks: stored.poMarks, periods: stored.poPeriods, orders }, { salt: 'abcdefghijklmnop' });
    assert.equal(marks.skipped, 0);
    const { file } = buildBackup(stored, { now: NOW, marks: marks.section });
    const text = JSON.stringify(file.poMarks);
    for (const leak of ['95890', '95872', '95999', 'Fabrikam', 'Contoso', 'Closed one', '999001']) assert.ok(!text.includes(leak), `no ${leak} in the file`);
    assert.equal(file.poMarks.items.length, 3);
    assert.equal(file.poMarks.hash, 'sha256(salt, company, PO number, description)');

    // Another computer: Talentia shows 95890 and 95872, not 95999 (fully received); it has a tag "morgan" already.
    const current = { poMarks: { tags: [{ id: 'g_mine', name: 'morgan', color: 'blue' }], pos: {}, pending: [] } };
    const plan = planImport(roundTrip(file), current, { now: NOW, unlocked: true });
    plan.marks.matches = await matchFingerprints(plan.marks.items, orders);
    assert.equal(plan.marks.matches.filter(Boolean).length, 2);
    const { updates, added } = applyImport(plan, { templates: new Set(), marks: true }, current, { now: NOW, newId: (prefix) => `${prefix}_new` });
    assert.deepEqual([added.marks, added.marksLater, added.tags], [2, 1, 1]);
    const next = marksOf(updates.poMarks);
    assert.deepEqual(next.tags.map((tg) => [tg.id, tg.name]), [['g_mine', 'morgan'], ['g_new', 'Receptions']], 'a tag of the same name is the same tag');
    assert.deepEqual(next.pos['999001|95890'], { fav: true, tags: ['g_mine'], desc: orders[0].description, at: NOW - 5000 });
    assert.deepEqual(updates.poPeriods['999001|95872'], { start: '2026-10-01', end: '2026-12-31', at: NOW - 3000, desc: orders[1].description });
    assert.equal(next.pending.length, 1, 'kept until Talentia shows it');
    assert.deepEqual(applyImport(plan, { templates: new Set(), marks: false }, current, { now: NOW }).updates, {}, 'left unticked: nothing written');

    // Talentia shows 95999 later: matched then.
    const later = [{ company: '999001', number: '95999', description: 'Closed one' }];
    const hits = await matchFingerprints(next.pending, later);
    const found = next.pending.map((p, i) => (hits[i] ? { salt: p.salt, ref: p.ref, ...hits[i] } : null)).filter(Boolean);
    const out = resolvePending(updates.poMarks, updates.poPeriods, found);
    assert.deepEqual([out.resolved, out.marks.pending.length, out.marks.pos['999001|95999'].fav], [1, 0, true]);

    // The same file again adds nothing.
    const now = { poMarks: out.marks, poPeriods: out.periods };
    const again = planImport(roundTrip(file), now, { now: NOW, unlocked: true });
    again.marks.matches = await matchFingerprints(again.marks.items, [...orders, ...later]);
    const second = applyImport(again, { templates: new Set(), marks: true }, now, { now: NOW });
    assert.deepEqual([second.added.marks, second.added.marksLater, second.added.tags, second.updates], [0, 0, 0, {}]);
  });

  it('says what PO Boost\'s limits leave out, and a PO still waiting takes what the same file brings again', async () => {
    const salt = 'abcdefghijklmnop';
    const fileOf = async (stored) => roundTrip(buildBackup(stored, { now: NOW, marks: (await exportMarks({ marks: stored.poMarks }, { salt })).section }).file);
    const orders = [{ company: '999001', number: '1', description: 'One' }, { company: '999001', number: '2', description: 'Two' }];
    const file = await fileOf({ poMarks: { tags: [{ id: 'g_x', name: 'Extra', color: 'red' }, { id: 'g_y', name: 'Tag 1', color: 'red' }], pos: {
      '999001|1': { fav: false, tags: ['g_x'], desc: 'One', at: 1 },
      '999001|2': { fav: true, tags: ['g_x', 'g_y'], desc: 'Two', at: 1 },
    }, pending: [] } });
    // This browser has 50 tags already, "Tag 1" among them: "Extra" finds no room, nor PO 1 (tagged "Extra" only).
    const current = { poMarks: { tags: Array.from({ length: 50 }, (_, i) => ({ id: `g_${i}`, name: `Tag ${i}`, color: 'blue' })), pos: {}, pending: [] } };
    const plan = planImport(file, current, { now: NOW, unlocked: true });
    plan.marks.matches = await matchFingerprints(plan.marks.items, orders);
    const { updates, added } = applyImport(plan, { templates: new Set(), marks: true }, current, { now: NOW });
    assert.deepEqual([added.marks, added.tags, added.tagsLeftOut, added.marksLeftOut], [1, 0, 1, 1]);
    assert.deepEqual(marksOf(updates.poMarks).pos['999001|2'], { fav: true, tags: ['g_1'], desc: 'Two', at: 1 });

    // A PO Talentia does not show yet; its tag deleted here, then the same file imported again: the tag comes back on it.
    const seven = await fileOf({ poMarks: { tags: [{ id: 'g_r', name: 'Receptions', color: 'teal' }], pos: { '999001|7': { fav: true, tags: ['g_r'], desc: 'Seven', at: 1 } }, pending: [] } });
    const first = applyImport(planImport(seven, {}, { now: NOW, unlocked: true }), { templates: new Set(), marks: true }, {}, { now: NOW }).updates;
    const marks = marksOf(first.poMarks);
    const here = { poMarks: deleteTag(marks, marks.tags[0].id) };
    assert.deepEqual(marksOf(here.poMarks).pending.map((p) => [p.fav, p.tags]), [[true, []]]);
    const again = applyImport(planImport(seven, here, { now: NOW, unlocked: true }), { templates: new Set(), marks: true }, here, { now: NOW, newId: (prefix) => `${prefix}_again` });
    assert.deepEqual(marksOf(again.updates.poMarks).pending.map((p) => [p.fav, p.tags]), [[true, ['g_again']]]);
    assert.deepEqual([again.added.marksLater, again.added.tags], [1, 1]);
  });

  it('carries notes on POs unless left out; a note here is never replaced, and a damaged one refuses the file', () => {
    const poNotes = { '999001|96101': { text: 'Asked:\n\n  - invoice', at: NOW - 2000 }, '999001|96102': { text: 'Same', at: NOW - 1000 }, '999003|96104': { text: 'New one', at: NOW - 3000 } };
    const file = roundTrip(buildBackup({ poNotes }, { now: NOW }).file);
    assert.deepEqual(file.poNotes, [
      { company: '999001', number: '96102', text: 'Same', at: new Date(NOW - 1000).toISOString() },
      { company: '999001', number: '96101', text: 'Asked:\n\n  - invoice', at: new Date(NOW - 2000).toISOString() },
      { company: '999003', number: '96104', text: 'New one', at: new Date(NOW - 3000).toISOString() },
    ], 'latest first, as written');
    assert.ok(!('poNotes' in buildBackup({ poNotes }, { now: NOW, notes: false }).file), 'left out when asked');
    assert.ok(!('poNotes' in buildBackup({}, { now: NOW }).file), 'no section without notes');

    const here = { '999001|96101': { text: 'Mine', at: 1 }, '999001|96102': { text: 'Same', at: 2 } };
    const plan = planImport(file, { poNotes: here }, { now: NOW, unlocked: true });
    assert.deepEqual([plan.inFile.notes, plan.notes.add.map((n) => n.number), plan.notes.present, plan.notes.differ], [3, ['96104'], 1, 1]);
    assert.ok(!('poNotes' in applyImport(plan, { ...everything(plan), notes: false }, { poNotes: here }, { now: NOW }).updates));
    const { updates, added } = applyImport(plan, { ...everything(plan), notes: true }, { poNotes: here }, { now: NOW });
    assert.equal(added.notes, 1);
    assert.deepEqual(updates.poNotes, { ...here, '999003|96104': { text: 'New one', at: NOW - 3000 } });
    // Full here: none of this browser's pushed out for the file's newer ones (1.67.0).
    const full = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`999001|${80000 + i}`, { text: 'Old', at: i + 1 }]));
    const fullPlan = planImport(file, { poNotes: full }, { now: NOW, unlocked: true });
    const fullOut = applyImport(fullPlan, { ...everything(fullPlan), notes: true }, { poNotes: full }, { now: NOW });
    assert.equal(fullOut.added.notes, 0);
    assert.equal(fullOut.updates.poNotes, undefined, 'nothing changed');

    for (const bad of [{ ...file.poNotes[0], company: 'a|b' }, { ...file.poNotes[0], number: 'PO1' }, { ...file.poNotes[0], text: 'x'.repeat(5001) }, { ...file.poNotes[0], text: 3 }, 'x']) {
      assert.throws(() => planImport({ ...file, poNotes: [file.poNotes[1], bad] }, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.code === 'damaged' && err.detail.part === 'notes' && err.detail.index === 2, JSON.stringify(bad));
    }
  });

  it('carries the owners of POs kept in this browser (1.66); one here is never replaced, and a damaged one refuses the file', () => {
    const poOwners = {
      '999001|96101': { login: 'jroe', name: 'Jane ROE', by: { login: 'jdoe', name: 'John DOE' }, on: '2026-11-20', at: NOW - 2000 },
      '999001|96102': { login: 'mpoe', name: '', by: null, on: '', at: NOW - 1000 },
    };
    const file = roundTrip(buildBackup({ poOwners }, { now: NOW }).file);
    assert.deepEqual(file.poOwners, [
      { company: '999001', number: '96102', owner: { login: 'mpoe', name: '' }, setBy: null, on: '', at: new Date(NOW - 1000).toISOString() },
      { company: '999001', number: '96101', owner: { login: 'jroe', name: '' }, setBy: { login: 'jdoe', name: '' }, on: '2026-11-20', at: new Date(NOW - 2000).toISOString() },
    ], 'latest first; logins only: colleagues\' names stay in this browser');
    assert.ok(!('poOwners' in buildBackup({ poOwnerCache: { '999001|96103': { record: { login: 'x' }, readAt: NOW } } }, { now: NOW }).file), 'never those read from Talentia');
    const here = { '999001|96102': { login: 'other', name: '', at: 1 } };
    const plan = planImport(file, { poOwners: here }, { now: NOW, unlocked: true });
    assert.deepEqual([plan.inFile.owners, plan.owners.add.map((o) => o.number), plan.owners.present, plan.owners.differ], [2, ['96101'], 0, 1]);
    const { updates, added } = applyImport(plan, { ...everything(plan), owners: true }, { poOwners: here }, { now: NOW });
    assert.equal(added.owners, 1);
    assert.deepEqual(updates.poOwners['999001|96101'], { ...poOwners['999001|96101'], name: '', by: { login: 'jdoe', name: '' } });
    assert.equal(updates.poOwners['999001|96102'].login, 'other', 'kept as here');
    for (const bad of [{ ...file.poOwners[0], number: 'PO1' }, { ...file.poOwners[0], owner: { login: 'not a code' } }, { ...file.poOwners[0], owner: null }, 'x']) {
      assert.throws(() => planImport({ ...file, poOwners: [file.poOwners[1], bad] }, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.code === 'damaged' && err.detail.part === 'owners' && err.detail.index === 2, JSON.stringify(bad));
    }
  });

  it('carries the attributes the user added (1.97), never what was read of POs or waits; one here stays, a damaged one refuses the file', () => {
    const def = (key, name, extra = {}) => ({ key, name: { en: name, fr: name }, kind: 'text', ...extra });
    const stored = {
      poAttributeDefs: [def('x-site', 'Site', { kind: 'list', values: ['Site A', 'Site B'] }), def('x-ok', 'Checked', { kind: 'yesno' }), def('x-note', 'Note')],
      poAttributeCache: { '999001|96101': { entries: [] } }, poAttributeWaiting: { '999001|96102': { changes: {} } },
    };
    const file = roundTrip(buildBackup(stored, { now: NOW }).file);
    assert.deepEqual(file.poAttributes.map((d) => [d.key, d.kind, d.values]), [['x-site', 'list', ['Site A', 'Site B']], ['x-ok', 'yesno', []], ['x-note', 'text', []]]);
    assert.doesNotMatch(JSON.stringify(file), /9610[12]/);
    const here = { poAttributeDefs: [def('x-ok', 'Verified', { kind: 'yesno' }), def('x-n2', 'note')] };
    const plan = planImport(file, here, { now: NOW, unlocked: true });
    assert.deepEqual([plan.inFile.attributes, plan.attributes.add.map((d) => d.key), plan.attributes.present], [3, ['x-site'], 2], 'the same key, or the same name');
    const { updates, added } = applyImport(plan, { ...everything(plan), attributes: true }, here, { now: NOW });
    assert.equal(added.attributes, 1);
    assert.deepEqual(updates.poAttributeDefs.map((d) => [d.key, d.name.en]), [['x-ok', 'Verified'], ['x-n2', 'note'], ['x-site', 'Site']]);
    for (const bad of [{ ...file.poAttributes[0], key: 'team' }, { ...file.poAttributes[0], kind: 'colour' }, { ...file.poAttributes[0], name: '' }, 'x']) {
      assert.throws(() => planImport({ ...file, poAttributes: [file.poAttributes[1], bad] }, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.code === 'damaged' && err.detail.part === 'attributes' && err.detail.index === 2, JSON.stringify(bad));
    }
  });

  it('refuses a damaged fingerprint section', async () => {
    const stored = { poMarks: { tags: [{ id: 'g_a', name: 'A', color: 'blue' }], pos: { '999001|1': { fav: true, tags: ['g_a'], desc: 'x', at: 1 } }, pending: [] } };
    const { section } = await exportMarks({ marks: stored.poMarks }, { salt: 'abcdefghijklmnop' });
    const file = roundTrip(buildBackup(stored, { now: NOW, marks: section }).file);
    const item = file.poMarks.items[0];
    for (const bad of [{ ...item, ref: 'ABC' }, { ...item, tags: ['g_unknown'] }, { ...item, salt: 'short' }, { ...item, favorite: 'yes' },
      { ...item, period: { start: '2026-10-02', end: '2026-10-01' } }, 'x']) {
      assert.throws(() => planImport({ ...file, poMarks: { ...file.poMarks, items: [item, bad] } }, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.code === 'damaged' && err.detail.part === 'marks' && err.detail.index === 2, JSON.stringify(bad));
    }
    for (const tags of [[{ id: '__proto__', name: 'x' }], [{ id: 'g_a', name: '' }], [{ id: 'g_a', name: 'x'.repeat(31) }]]) {
      assert.throws(() => planImport({ ...file, poMarks: { ...file.poMarks, tags, items: [] } }, {}, { now: NOW, unlocked: true }),
        (err) => err instanceof ImportError && err.detail.part === 'marks', JSON.stringify(tags));
    }
  });

  it('adds recently used values after this browser\'s own, at most 12 per list', () => {
    const own = Array.from({ length: 11 }, (_, i) => ({ code: `F${i}`, label: `Supplier ${i}` }));
    const current = { recentValues: { supplier: own } };
    const file = { format: 'po-boost-backup', formatVersion: 1, recentValues: { supplier: [{ code: 'F0' }, { code: 'NEW1', label: 'New one' }, { code: 'NEW2' }], unit: [{ code: 'J' }] } };
    const plan = planImport(file, current, { now: NOW, unlocked: true });
    assert.equal(plan.recent.count, 2);
    const { updates } = applyImport(plan, everything(plan), current, { now: NOW });
    assert.deepEqual(updates.recentValues.supplier, [...own, { code: 'NEW1', label: 'NEW1' }]);
    assert.deepEqual(updates.recentValues.unit, [{ code: 'J', label: 'J' }]);
  });

  it('on the Templates page, takes the templates of a backup and nothing else, whatever is ticked', async () => {
    const poMarks = { tags: [{ id: 'g_a', name: 'A', color: 'blue' }], pos: { '999001|1': { fav: true, tags: ['g_a'], desc: 'One', at: 1 } }, pending: [] };
    const { section } = await exportMarks({ marks: poMarks }, { salt: 'abcdefghijklmnop' });
    const stored = { templates: [tpl('t_1', 'Data')], drafts: { d_1: po({ id: 'd_1' }) }, settings: { lang: 'fr', startPage: 'receipts' }, poMarks };
    const file = roundTrip(buildBackup(stored, { now: NOW, marks: section }).file);
    const plan = planImport(file, {}, { scope: 'templates', language: 'en', now: NOW, unlocked: true });
    assert.deepEqual([plan.templates.length, plan.drafts.add.length, plan.language, plan.startPage, plan.marks, plan.inFile.drafts, plan.inFile.marks],
      [1, 0, null, null, null, 1, 2]);
    const ticked = { ...everything(plan), marks: true, language: true, startPage: true };
    assert.deepEqual(Object.keys(applyImport(plan, ticked, {}, { now: NOW }).updates), ['templates']);
    // Even from a plan that holds them: templates only.
    const all = planImport(file, {}, { now: NOW, unlocked: true });
    const { updates } = applyImport({ ...all, scope: 'templates' }, ticked, {}, { now: NOW });
    assert.deepEqual(Object.keys(updates), ['templates']);
    assert.equal(updates.templates[0].draft.company, '999001', 'your own backup keeps its companies');
  });

  it('offers the file\'s language only when it differs, and ticks it only for a browser that never chose one', () => {
    const file = { format: 'po-boost-backup', formatVersion: 1, preferences: { language: 'fr' } };
    assert.equal(planImport(file, {}, { language: 'fr', now: NOW, unlocked: true }).language, null);
    assert.deepEqual(planImport(file, {}, { language: 'en', now: NOW, unlocked: true }).language, { value: 'fr', suggested: true });
    assert.deepEqual(planImport(file, { settings: { lang: 'en' } }, { language: 'en', now: NOW, unlocked: true }).language, { value: 'fr', suggested: false });
    assert.equal(planImport({ ...file, preferences: { language: 'de' } }, {}, { language: 'en', now: NOW, unlocked: true }).language, null);
  });

  it('carries the start page: offered when it differs, ticked only for a browser that never chose one', () => {
    const file = roundTrip(buildBackup({ settings: { lang: 'en', startPage: 'reports' } }, { now: NOW }).file);
    assert.deepEqual(file.preferences, { language: 'en', startPage: 'reports' });
    assert.deepEqual(planImport(file, {}, { now: NOW, unlocked: true }).startPage, { value: 'reports', suggested: true });
    assert.deepEqual(planImport(file, { settings: { startPage: 'new' } }, { now: NOW, unlocked: true }).startPage, { value: 'reports', suggested: false });
    assert.equal(planImport(file, { settings: { startPage: 'reports' } }, { now: NOW, unlocked: true }).startPage, null);
    const current = { settings: { lang: 'fr', startPage: 'new', company: '999001' } };
    const plan = planImport(file, current, { language: 'fr', now: NOW, unlocked: true });
    const { updates, added } = applyImport(plan, { templates: new Set(), startPage: true, language: true }, current, { now: NOW });
    assert.deepEqual(updates.settings, { lang: 'en', startPage: 'reports', company: '999001' }, 'one write, the other settings kept');
    assert.deepEqual([added.language, added.startPage], ['en', 'reports']);
    assert.equal(planImport({ ...file, preferences: { language: 'en', startPage: 'nowhere' } }, {}, { now: NOW, unlocked: true }).startPage, null, 'a page PO Boost does not know is ignored');
    assert.deepEqual(roundTrip(buildBackup({ settings: { lang: 'en' } }, { now: NOW }).file).preferences, { language: 'en' }, 'none chosen, none written');
    // Templates (before 1.26) moved into New purchase order: written and read as that page.
    assert.equal(roundTrip(buildBackup({ settings: { lang: 'en', startPage: 'templates' } }, { now: NOW }).file).preferences.startPage, 'new');
    assert.deepEqual(planImport({ ...file, preferences: { language: 'en', startPage: 'templates' } }, {}, { now: NOW, unlocked: true }).startPage, { value: 'new', suggested: true });
  });

  it('carries the interface (view, features off, list preferences): offered when it differs, ticked only for a browser that never chose a view', () => {
    const settings = { lang: 'en', view: 'advanced', features: { templates: false }, colleagues: true };
    const file = roundTrip(buildBackup({ settings }, { now: NOW }).file);
    assert.deepEqual(file.preferences, { language: 'en', view: 'advanced', featuresOff: ['templates'], includeColleagues: true });
    assert.deepEqual(roundTrip(buildBackup({ settings: { lang: 'en' } }, { now: NOW }).file).preferences, { language: 'en' }, 'none chosen, none written');
    const value = { view: 'advanced', featuresOff: ['templates'], featuresOn: [], includeColleagues: true, compactLists: false, columns: null, createMode: null, covering: null, exportColumns: null, role: null, savedViews: null, technicalNotes: null, companies: null };
    assert.deepEqual(planImport(file, {}, { now: NOW, unlocked: true }).interface, { value, suggested: true });
    assert.deepEqual(planImport(file, { settings: { view: 'simple' } }, { now: NOW, unlocked: true }).interface, { value, suggested: false });
    assert.equal(planImport(file, { settings }, { now: NOW, unlocked: true }).interface, null, 'the same here: not offered');
    // What the file does not say stays as it is here; what this PO Boost does not know is left out.
    const partial = { format: 'po-boost-backup', formatVersion: 1, preferences: { language: 'en', featuresOff: ['pace', 'cockpit'], view: 'expert' } };
    assert.deepEqual(planImport(partial, { settings: { view: 'simple', dense: true } }, { now: NOW, unlocked: true }).interface.value,
      { view: 'simple', featuresOff: ['pace'], featuresOn: [], includeColleagues: false, compactLists: true, columns: null, createMode: null, covering: null, exportColumns: null, role: null, savedViews: null, technicalNotes: null, companies: null });
    const current = { settings: { lang: 'en', view: 'simple', startPage: 'new', dense: true } };
    const plan = planImport(file, current, { language: 'en', now: NOW, unlocked: true });
    assert.deepEqual(applyImport(plan, { templates: new Set(), interface: false }, current, { now: NOW }).updates, {}, 'not ticked: nothing written');
    const { updates, added } = applyImport(plan, { templates: new Set(), interface: true }, current, { now: NOW });
    assert.deepEqual(updates.settings, { lang: 'en', view: 'advanced', startPage: 'new', features: { templates: false }, colleagues: true, dense: true },
      'compact lists, which the file does not say, stay as they are here');
    assert.deepEqual(added.interface, { ...value, compactLists: true });
    // The role (1.66) travels with it: written once chosen, one this PO Boost does not know left out.
    const role = roundTrip(buildBackup({ settings: { ...settings, role: 'monitor' } }, { now: NOW }).file);
    assert.equal(role.preferences.role, 'monitor');
    assert.equal(applyImport(planImport(role, { settings }, { now: NOW, unlocked: true }), { templates: new Set(), interface: true }, { settings }, { now: NOW }).updates.settings.role, 'monitor');
    assert.equal(planImport({ ...role, preferences: { ...role.preferences, role: 'boss' } }, { settings }, { now: NOW, unlocked: true }).interface, null);
    // Saved views of Purchase orders (1.66) travel with it too, each checked.
    const views = [{ id: 'v_abc123', name: 'Due this month', pinned: true, state: { stage: 'active', filter: 'due', scope: 'all', search: 'x'.repeat(200) } }, { id: 'bad', name: 'x' }];
    const viewsFile = roundTrip(buildBackup({ settings: { ...settings, savedViews: views } }, { now: NOW }).file);
    assert.deepEqual(viewsFile.preferences.savedViews.map((v) => [v.id, v.name, v.pinned, v.state.filter, v.state.search.length]), [['v_abc123', 'Due this month', true, 'due', 80]]);
    assert.deepEqual(applyImport(planImport(viewsFile, { settings }, { now: NOW, unlocked: true }), { templates: new Set(), interface: true }, { settings }, { now: NOW }).updates.settings.savedViews.map((v) => v.name), ['Due this month']);
    // The colleagues covered for (1.34) travel with the interface.
    const covering = roundTrip(buildBackup({ settings: { ...settings, covering: ['ASMITH', 'bdurand', 'asmith', '<b>'] } }, { now: NOW }).file);
    assert.deepEqual(covering.preferences.covering, ['asmith', 'bdurand']);
    const coverPlan = planImport(covering, { settings }, { now: NOW, unlocked: true });
    assert.deepEqual(coverPlan.interface.value.covering, ['asmith', 'bdurand']);
    assert.deepEqual(applyImport(coverPlan, { templates: new Set(), interface: true }, { settings }, { now: NOW }).updates.settings.covering, ['asmith', 'bdurand']);
    // The payment options turned on (1.98) travel with it too.
    const paid = roundTrip(buildBackup({ settings: { ...settings, features: { templates: false, payToCheck: true } } }, { now: NOW }).file);
    assert.deepEqual(paid.preferences.featuresOn, ['payToCheck']);
    assert.deepEqual(applyImport(planImport(paid, { settings }, { now: NOW, unlocked: true }), { templates: new Set(), interface: true }, { settings }, { now: NOW }).updates.settings.features,
      { templates: false, payToCheck: true });
    // The columns each stage of Purchase orders shows (1.25) travel with it, cleaned of what this PO Boost does not know.
    const columns = { active: ['number', 'description', 'lastReceiptBy', 'month', 'bogus'] };
    const withColumns = roundTrip(buildBackup({ settings: { ...settings, columns } }, { now: NOW }).file);
    assert.deepEqual(withColumns.preferences.listColumns, { active: ['number', 'description', 'lastReceiptBy', 'month'] });
    const offered = planImport(withColumns, current, { language: 'en', now: NOW, unlocked: true }).interface.value.columns;
    assert.deepEqual(offered, { active: ['number', 'description', 'lastReceiptBy', 'month'] });
    const later = applyImport(planImport(withColumns, current, { language: 'en', now: NOW, unlocked: true }), { templates: new Set(), interface: true }, current, { now: NOW });
    assert.deepEqual(later.updates.settings.columns, offered);
    // The columns each stage's export holds (1.46), with the last choice, cleaned the same way.
    const exportColumns = { active: { ids: ['supplierCode', 'remaining', 'bogus', 'number'], use: 'chosen' }, approval: { ids: ['bogus'], use: 'chosen' } };
    const withExport = roundTrip(buildBackup({ settings: { ...settings, exportColumns } }, { now: NOW }).file);
    assert.deepEqual(withExport.preferences.exportColumns, { active: { ids: ['supplierCode', 'remaining', 'number'], use: 'chosen' } });
    const exportPlan = planImport(withExport, current, { language: 'en', now: NOW, unlocked: true });
    assert.deepEqual(applyImport(exportPlan, { templates: new Set(), interface: true }, current, { now: NOW }).updates.settings.exportColumns,
      { active: { ids: ['supplierCode', 'remaining', 'number'], use: 'chosen' } });
    assert.equal(planImport({ ...withExport, preferences: { ...withExport.preferences, exportColumns: { active: { ids: 'number' } } } }, current, { language: 'en', now: NOW, unlocked: true })
      .interface.value.exportColumns, null, 'a list it cannot read: left out');
    // How a new PO is filled in (1.26): guided or on one page.
    const onePage = roundTrip(buildBackup({ settings: { ...settings, createMode: 'page' } }, { now: NOW }).file);
    assert.equal(onePage.preferences.createMode, 'page');
    const back = applyImport(planImport(onePage, current, { language: 'en', now: NOW, unlocked: true }), { templates: new Set(), interface: true }, current, { now: NOW });
    assert.equal(back.updates.settings.createMode, 'page');
    assert.equal(planImport({ ...onePage, preferences: { ...onePage.preferences, createMode: 'wizard' } }, current, { language: 'en', now: NOW, unlocked: true }).interface.value.createMode, null,
      'a mode this PO Boost does not know is left out');
  });

  it('adds a file\'s saved views and covered colleagues to those here, never replacing one', () => {
    const view = (id, name) => ({ id, name, state: { stage: 'active' } });
    const settings = (views, covering) => ({ view: 'simple', savedViews: views, covering });
    const file = (views, covering) => roundTrip(buildBackup({ settings: settings(views, covering) }, { now: NOW }).file);
    const take = (backup, current) => applyImport(planImport(backup, current, { now: NOW, unlocked: true }), { templates: new Set(), interface: true }, current, { now: NOW });
    const here = { settings: settings([view('v_here01', 'Due'), view('v_here02', 'Late')], ['asmith']) };
    const two = take(file([view('v_file01', 'late'), view('v_file02', 'Big ones')], ['bdurand', 'ASmith']), here);
    assert.deepEqual(two.updates.settings.savedViews.map((v) => v.name), ['Due', 'Late', 'Big ones'], 'the same name is the same view');
    assert.deepEqual(two.updates.settings.covering, ['asmith', 'bdurand']);
    assert.deepEqual([two.added.views, two.added.viewsLeft], [1, undefined]);
    // At the limit, nothing here is lost, and what did not fit is said.
    const full = { settings: settings(Array.from({ length: 19 }, (_, i) => view(`v_here${10 + i}`, `View ${i}`)), []) };
    const over = take(file([view('v_file01', 'One'), view('v_file02', 'Two')], []), full);
    assert.equal(over.updates.settings.savedViews.length, 20);
    assert.deepEqual(over.updates.settings.savedViews.slice(0, 19).map((v) => v.id), full.settings.savedViews.map((v) => v.id));
    assert.deepEqual([over.added.views, over.added.viewsLeft], [1, 1]);
    const plan = planImport(file([view('v_file01', 'One'), view('v_file02', 'Two')], []), full, { now: NOW, unlocked: true });
    assert.deepEqual(plan.interfaceAdds, { views: 1, viewsLeft: 1, coveringLeft: 0 });
    // A view deleted since the dialog opened is not brought back by the file that never had it.
    const before = planImport(file([view('v_file02', 'Big ones')], []), here, { now: NOW, unlocked: true });
    const later = { settings: settings([view('v_here01', 'Due')], ['asmith']) };
    assert.deepEqual(applyImport(before, { templates: new Set(), interface: true }, later, { now: NOW }).updates.settings.savedViews.map((v) => v.name), ['Due', 'Big ones']);
  });

  it('keeps codes only from a backup: whatever else it holds is never imported, and what is here wins', () => {
    const draft = (id, description = id) => ({ ...newDraft({ company: '999001' }), id, description });
    const fake = {
      company: '999001', supplier: { code: 'F0099', label: 'ACME Office Supplies', details: { name: 'ACME', address: ['1 fake street'] } },
      description: 'd9', department: { code: 'IT', label: 'Fake', axes: [{ code: 'X', label: 'Y' }] }, nature: { code: 'AUTRE', label: 'Other', manualReceipt: true },
      lines: [{ category: { code: 'C', label: 'Fake cat', unverified: true }, subcategory: { code: 'S' }, item: { code: 'I', label: 'Fake item' }, description: 'x', quantity: 1, unit: { code: 'J', label: 'Days' }, unitPrice: 5, extra: '<b>' }],
      surprise: { anything: true },
    };
    const current = { drafts: { d1: draft('d1', 'mine') }, templates: [{ id: 't1', name: 'Mine', draft: draft('x') }], history: [{ id: 'h1', draftId: 'old', sentAt: 1 }] };
    const theirs = { ...buildTemplatesFile(current.templates, { now: NOW }).file.templates[0], name: 'Theirs' };
    const file = {
      format: 'po-boost-backup', formatVersion: 1, exportedAt: '2026-11-27T00:00:00Z',
      templates: [theirs, { name: ' Team ', purchaseOrder: fake }],
      drafts: [{ id: 'd1', purchaseOrder: { ...fake, description: 'theirs' } }, { id: 'd9', purchaseOrder: fake, surprise: 1 }],
      sentPurchaseOrders: [{ id: 'h9', draftId: 'other', sentAt: '2026-11-26T00:00:00Z', phase: 'needs_attention', purchaseOrder: fake }],
      recentValues: { supplier: [{ code: 'F0099', label: 'ACME Office Supplies' }] },
      settings: { lang: 'fr' }, journals: { d9: { phase: 'preparing' } }, lineLists: { '999001|AUTRE': { categories: [{ code: 'FAKE' }] } }, vdocDocs: { 1: {} },
    };
    const plan = planImport(file, current, { language: 'en', now: NOW, unlocked: true });
    assert.deepEqual(plan.templates.map((x) => [x.name, x.status]), [['Theirs', 'present'], ['Team', 'new']]);
    const { updates } = applyImport(plan, everything(plan), current, { now: NOW });
    assert.equal(updates.drafts.d1.description, 'mine');
    assert.deepEqual(updates.templates.map((x) => x.name), ['Team', 'Mine']);
    assert.deepEqual(updates.history.map((x) => [x.id, x.phase ?? null]), [['h9', 'needs_attention'], ['h1', null]]);
    for (const d of [updates.drafts.d9, updates.templates[0].draft, updates.history[0].draft]) {
      assert.deepEqual([d.supplier, d.department, d.nature], [{ code: 'F0099', label: 'F0099' }, { code: 'IT', label: 'IT' }, { code: 'AUTRE', label: 'AUTRE' }]);
      assert.deepEqual([d.lines[0].category, d.lines[0].item], [{ code: 'C', label: 'C' }, { code: 'I', label: 'I' }]);
      assert.ok(!('surprise' in d) && !('extra' in d.lines[0]) && !('details' in d.supplier));
    }
    assert.deepEqual(updates.recentValues.supplier, [{ code: 'F0099', label: 'F0099' }]);
    assert.ok(!('lineLists' in updates) && !('journals' in updates) && !('vdocDocs' in updates) && !('settings' in updates));
  });

  it('imports a backup only once taken out of its protected file: a plain one, or one of PO Boost 1.0 to 1.5, is refused', () => {
    const backup = roundTrip(buildBackup({ templates: [tpl('t_1', 'Data')] }, { now: NOW }).file);
    const unprotected = (err) => err instanceof ImportError && err.code === 'unprotected';
    assert.throws(() => planImport(backup, {}, { now: NOW }), unprotected, 'a backup saved without a password');
    assert.throws(() => planImport(backup, {}, { scope: 'templates', now: NOW }), unprotected, 'not even its templates');
    assert.throws(() => planImport(legacy({ templates: [] }), {}, { now: NOW, unlocked: true }), unprotected, 'PO Boost 1.0 to 1.5');
    assert.equal(planImport(backup, {}, { now: NOW, unlocked: true }).templates.length, 1);
    const shared = roundTrip(buildTemplatesFile([tpl('t_1', 'Data')], { now: NOW }).file);
    assert.equal(planImport(shared, {}, { scope: 'templates', now: NOW }).templates.length, 1, 'shared templates need no password');
  });

  it('leaves the prices, the lines\' own references and the header note out of shared templates when asked', () => {
    const shared = tpl('t_1', 'Data', { lines: [line({ reference: 'Licences SAP' })] });
    const full = buildTemplatesFile([shared], { now: NOW }).file.templates[0].purchaseOrder;
    assert.deepEqual([full.headerNote, full.lines[0].externalReference, full.lines[0].unitPrice], ['Replacement\nuntil 31/12', 'Licences SAP', 720]);
    const { file } = buildTemplatesFile([shared], { now: NOW, leaveOut: { prices: true, references: true, note: true } });
    const text = JSON.stringify(file);
    for (const left of ['unitPrice', '720', 'externalReference', 'Licences SAP', 'headerNote', 'Replacement']) assert.ok(!text.includes(left), left);
    const back = planImport(roundTrip(file), {}, { scope: 'templates', now: NOW }).templates[0].template.draft;
    assert.deepEqual([back.headerNote, back.lines[0].reference, back.lines[0].unitPrice, back.lines[0].quantity], ['', null, null, 27]);
  });
});

describe('store.updateMany', () => {
  it('writes every changed key in one storage call (all or nothing), and nothing when nothing changed', async () => {
    const data = { a: [1], b: { x: 1 }, c: 'keep' };
    const writes = [];
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) { return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])); },
          async set(values) { writes.push(Object.keys(values).sort()); Object.assign(data, values); },
        },
      },
    };
    try {
      const written = await updateMany(['c', 'a', 'b'], (cur) => ({ a: [...cur.a, 2], b: cur.b, c: 'changed' }));
      assert.deepEqual(writes, [['a', 'c']]);
      assert.deepEqual(written, { a: [1, 2], c: 'changed' });
      await updateMany(['a'], (cur) => ({ a: cur.a }));
      assert.equal(writes.length, 1, 'nothing changed, nothing written');
      // A key not asked for would be dropped: an error instead, nothing written (1.93.1).
      await assert.rejects(updateMany(['a'], () => ({ a: 'x', d: 'not asked' })), /not asked for: d/);
      assert.equal(writes.length, 1);
    } finally {
      delete globalThis.chrome;
    }
  });
});
