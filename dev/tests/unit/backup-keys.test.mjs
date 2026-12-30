// Everything PO Boost keeps in the browser, and what a backup does with it: restored, or left out for a written reason. A new
// stored key makes this fail until it is in one of the two lists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBackup, planImport, applyImport, toJsonText } from '../../../extension/lib/backup.js';
import { exportMarks } from '../../../extension/lib/marks.js';
import { newDraft } from '../../../extension/lib/model.js';
import { PREF_FIELDS } from '../../../extension/lib/profile-sync-data.js';
import { collectAccess } from '../../../extension/lib/backup-access.js';
import { demoOrgSettings } from '../../../extension/lib/org-config.js';
import { hasSavedData, KEPT } from '../../../extension/lib/personal-data.js';

const NOW = Date.UTC(2026, 11, 1, 9);
const PO = '999001|96101';
const draft = (id) => ({ ...newDraft({ company: '999001' }), id, createdAt: NOW - 5000, updatedAt: NOW - 4000, description: 'Office chairs' });

// The advanced filters of 1.97 a saved view holds: attributes, relative choices, a pattern, and those kept without being applied
// (a refused pattern, a filter of a later version).
const FILTERS = [
  { field: 'description', op: 're', text: '^CC-TEST' }, { field: 'supplier', op: 're', text: '(' }, { field: 'date', op: 'rel', when: 'month' },
  { field: 'attr:period', op: 'touch', kind: 'period', values: ['2027 Q1', '@quarter'] }, { field: 'attr:team', op: 'in', kind: 'list', values: ['Team Alpha'] },
  { field: 'nope', op: 'later', text: 'x' },
];

// Every setting the user can choose (Settings & help, the lists' columns, the views saved…), each with another value than PO
// Boost's own.
const SETTINGS = {
  lang: 'fr', startPage: 'orders', view: 'simple', features: { templates: false }, createMode: 'page', role: 'monitor',
  columns: { active: ['number', 'description', 'lastReceiptBy', 'month'] }, exportColumns: { active: { ids: ['supplierCode', 'remaining', 'number'], use: 'chosen' } },
  savedViews: [{ id: 'v_abc123', name: 'Due this month', pinned: true, state: { stage: 'active', filter: 'due', scope: 'all', search: '', columns: null, period: 'all', sort: null, marks: { covered: [], favorites: false, managed: false, tags: [] } } },
    { id: 'v_def456', name: 'Covered now', pinned: false, state: { stage: 'active', filter: null, scope: 'all', search: '', columns: null, period: 'all', sort: null, marks: { covered: [], favorites: false, managed: false, tags: [] }, advanced: FILTERS } }],
  technicalNotes: true, colleagues: true, csvSeparator: 'tab', receiptReminder: { on: true, days: 3, time: '08:30' },
  receiptAlertDays: { prepare: 20, soon: 12, urgent: 6 }, renewSuggest: false, iconCounts: false, receiptYearEndDay: 9, receiptValidationDay: 4,
  userSet: ['fyStart', 'yearEndDay', 'validationDay'], dense: true, covering: ['asmith', 'bdurand'], companies: ['999001'],
  finance: { fyStart: 4, thousands: true, scope: 'all', alertPct: 75, dormantMonths: 6 },
};
const PAGE = { hideAmounts: true, menu: 'collapsed', choices: { 'orders.scope': 'all', 'finance.company': ['999001'] } };

// In the backup: an example of what is kept, which must come back on a new computer.
const IN_BACKUP = {
  settings: SETTINGS,
  drafts: { d1: draft('d1') },
  templates: [{ id: 't1', name: 'Chairs', createdAt: NOW - 5000, draft: draft('d2') }],
  history: [{ id: 'h1', draftId: 'd3', poNumber: '96100', sentAt: NOW - 3000, draft: draft('d3'), amount: 10, status: '2', phase: 'done' }],
  journals: { d4: { draftId: 'd4', phase: 'needs_attention', poNumber: '96099', updatedAt: NOW - 2000, draft: draft('d4') } },
  recentValues: { supplier: [{ code: 'SUP-TEST-1', label: 'NORTHWIND IT' }] },
  poPeriods: { [PO]: { start: '2026-10-01', end: '2026-12-31', at: NOW - 60000, desc: 'Office chairs' } },
  poMarks: { v: 1, tags: [{ id: 'g1', name: 'Urgent', color: 'red' }], pos: { [PO]: { fav: true, tags: ['g1'], at: NOW - 100, desc: 'Office chairs' } }, pending: [] },
  receiptMonths: { v: 1, pos: { [PO]: { desc: 'Office chairs', got: {}, nr: { '2026-10': NOW - 100 }, none: [], at: NOW - 100 } } },
  poNotes: { [PO]: { text: 'Ask for the serial numbers', at: NOW - 100 } },
  poFollowups: { [PO]: { chases: [{ at: NOW - 100, to: { login: 'jdoe', name: '' }, kind: 'receive' }], next: '2026-12-20', at: NOW - 100 } },
  poOwners: { [PO]: { login: 'jdoe', name: '', at: NOW - 100, by: { login: 'jdoe', name: '' }, on: '' } },
  poAttributeDefs: [{ key: 'x-site', name: { en: 'Site', fr: 'Site' }, kind: 'list', values: [{ en: 'North', fr: 'North' }] }],
  budgetBook: { v: 1, lines: [{ id: 'BL-1', name: 'Run', years: { 2026: { budget: 1000 } } }] },
  budgetLinks: { v: 1, pos: { [PO]: { parts: [{ id: 'BL-1', share: 1 }], at: NOW - 100 } } },
  poRates: { [PO]: { r: 650.5, at: NOW - 100 }, '999001|96102': { r: 700, at: NOW - 90 } },
  renewHidden: { [PO]: { end: '2026-12-31', until: null, at: NOW - 100 }, '999001|96102': { end: '2026-12-31', until: '2026-12-20', at: NOW - 90 } },
  serviceOff: ['time-tracker'],
  'poBoost.prefs': PAGE,
  'po-boost.hideMoney': PAGE,
  'poBoost.sidebar': PAGE,
};
// In the backup's own encrypted part (lib/backup-access.js, backup-access.test.mjs).
const IN_ACCESS = ['orgSettings', 'orgLayers', 'orgLinks'];

const TALENTIA = 'read again from Talentia or VDoc';
const COPY = 'a copy of what other keys hold';
const CHECK = 'a check of a write under way or just made on this computer; Talentia says what became of it';
const ONCE = 'what was already said or asked on this computer';
const SERVICE = 'exchanged with a connected service, which gives it again';
const TECHNICAL = 'how PO Boost runs on this computer';
const LEFT_OUT = {
  activeDraftId: 'the draft open in this browser; the drafts themselves are in the backup',
  lineLists: TALENTIA, vdocDocs: TALENTIA, poLedger: TALENTIA, 'poLedger:meta': TALENTIA, poUnits: TALENTIA, poOwnerCache: TALENTIA, listSnapshot: TALENTIA,
  listSnapshotFull: TALENTIA, people: TALENTIA, peopleRead: TALENTIA, poLinkCache: TALENTIA, poAttributeCache: TALENTIA, companyChoices: TALENTIA, companionExportCache: TALENTIA,
  attachmentChecks: CHECK, receipts: CHECK, receiptLocks: CHECK, poLinkPending: `${CHECK}: never written a second time from another computer`, poCloseJournal: CHECK,
  vdocMailSends: `${CHECK}: an e-mail to a supplier never posted twice`,
  vdocMailContacts: 'the contact last used per supplier, kept on this computer only; chosen again from VDoc\'s list',
  poAttributeWaiting: 'written from the computer where they were given once the PO is approved: never written a second time from another computer',
  'po-boost.openReceipts': CHECK,
  companionPlan: SERVICE, serviceOutbox: SERVICE, serviceManifests: SERVICE, svcRequest: SERVICE, svcBusy: SERVICE, svcTabs: SERVICE, svcReady: SERVICE, svcRates: SERVICE,
  svcPopupPlans: SERVICE,
  budgetLines: 'taken into budgetBook, which is in the backup', budgetFile: 'taken into budgetBook, which is in the backup',
  budgetPoLines: 'taken into budgetLinks, which is in the backup',
  vdocInvoiceRows: 'the invoices read from VDoc, read again from there',
  profileSync: COPY, profileSyncLedger: COPY, profileSyncPage: COPY, 'poBoost.profileSyncSeen': COPY,
  orgNoticeSeen: ONCE, orgPrompts: ONCE, poBoostOrgSaid: ONCE, badgeReminded: ONCE,
  orgBeforeDemo: 'orgSettings, orgLayers and orgLinks aside while the demo runs, whose own data a backup then holds',
  dataOwner: 'whose data this browser keeps: a backup may be restored by its owner in another', dataLock: 'another person signed in to Talentia in this browser',
  orgDataOrigin: TECHNICAL, orgSetUpAnew: TECHNICAL, dataGeneration: TECHNICAL, badgeState: TECHNICAL, 'cx.pace2': TECHNICAL, updateWaiting: TECHNICAL, updateSnoozeUntil: TECHNICAL,
  'poBoost.dataGeneration': TECHNICAL,
  'poBoost.restore': 'the page starting again without the demo', updateCheckedAt: TECHNICAL, updateApplying: TECHNICAL, updateFailed: TECHNICAL, reloadReopen: TECHNICAL, 'po-boost.sessionMarks': 'the sign-in, in the diagnostics',
};

// ---------------------------------------------------------------- the keys in the code

const root = fileURLToPath(new URL('../../../extension/', import.meta.url));
const sources = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js') && !f.includes('demo')).map((f) => [f, readFileSync(join(root, f), 'utf8')]);

// The names constants give to keys: X_KEY, and the objects that hold several.
function keysOfCode() {
  const found = new Map();
  for (const [f, text] of sources) {
    for (const [, name, value] of text.matchAll(/^(?:export )?const (\w*KEY|GENERATION|RELOAD_REOPEN) = '([^']+)'/gm)) found.set(value, { name, f });
    for (const [, name, body] of text.matchAll(/^(?:export )?const (KEYS|UPDATE_KEYS|SYNC_KEYS|BOOK_KEYS|BUDGET_KEYS) = Object\.freeze\(\{([\s\S]*?)\}\);/gm)) {
      for (const [, value] of body.replace(/\/\/.*$/gm, '').matchAll(/\w+: '([^']+)'/g)) found.set(value, { name, f });
    }
  }
  return found;
}
// A service's key, in the code; the key of the budget IDs shown among attributes; one of the choices kept in poBoost.prefs.
const NOT_STORED = new Set(['rIQobooK1vzZGO42wdAjaP59Y0wIMMsuPQX9MMCdt3Y', 'finance.covered', 'budget']);

test('every key PO Boost stores is in the backup, or left out for a written reason', () => {
  const listed = [...Object.keys(IN_BACKUP), ...IN_ACCESS, ...Object.keys(LEFT_OUT)];
  assert.equal(new Set(listed).size, listed.length, 'in one list only');
  const found = [...keysOfCode()].filter(([v]) => !NOT_STORED.has(v));
  assert.ok(found.length > 60, `${found.length} keys found in the code`);
  assert.deepEqual(found.filter(([v]) => !listed.includes(v)).map(([v, { name, f }]) => `${v} (${name}, ${f})`), [], 'say what the backup does with these');
  // The storage is only ever asked for keys that have a name the search above finds.
  for (const [f, whole] of sources) {
    // A service's page script imports nothing: its one key is checked at packaging (scripts/package.mjs).
    const text = f.endsWith('page.js') ? whole.replace("storage.local.get('dataLock')", '') : whole;
    for (const [use] of text.matchAll(/(?:localStorage|storage\.local)\??\.(?:getItem|setItem|get|set)\(\s*(?:\{ ?)?['`][^)]*/g)) assert.fail(`${f}: ${use}: name this key in a constant (X_KEY)`);
  }
});

// Alone in the browser without anybody it is known to be of, each of them makes a user without access the locked page's
// (lib/data-owner.js), but what is the computer's or what PO Boost writes by itself.
test('each is somebody\'s, or nobody\'s for a known reason', () => {
  const NOBODYS = new Set([...KEPT, 'activeDraftId', 'dataOwner', 'dataLock', 'dataGeneration', 'orgSetUpAnew', 'orgNoticeSeen', 'badgeReminded', 'reloadReopen', 'cx.pace2',
    'profileSyncLedger', 'profileSyncPage']);
  const example = { ...IN_BACKUP, profileSync: { v: 2, on: true, choice: true }, 'poLedger:61': { [PO]: { receipts: ['90001'] } } };
  for (const key of [...Object.keys(IN_BACKUP), ...IN_ACCESS, ...Object.keys(LEFT_OUT), 'poLedger:61']) {
    assert.equal(hasSavedData({ [key]: example[key] ?? { [PO]: 1 } }), !NOBODYS.has(key), key);
    assert.equal(hasSavedData({ [key]: Array.isArray(example[key]) ? [] : {} }), false, `${key}, empty`);
  }
  for (const [setting, value] of Object.entries(SETTINGS)) assert.equal(hasSavedData({ settings: { [setting]: value } }), !['lang', 'view', 'role'].includes(setting), `settings.${setting}`);
  assert.equal(hasSavedData({ settings: { lang: 'fr', view: 'simple', role: null, startPage: 'home', createMode: 'guided', colleagues: false, dense: false, renewSuggest: true, companies: null, covering: [] } }), false);
});

const everything = (plan) => ({
  templates: new Set(plan.templates.map((x) => x.key)), drafts: true, sent: true, marks: true, budgets: true, notes: true, followups: true, owners: true, attributes: true, rates: true, renewals: true,
  choices: true, recent: true, language: true, startPage: true, interface: true,
});
async function restore(stored, page = null) {
  const { section: marks } = await exportMarks({ marks: stored.poMarks, periods: stored.poPeriods, months: stored.receiptMonths }, { salt: 'abcdefghijklmnop' });
  const file = JSON.parse(toJsonText(buildBackup(stored, { now: NOW, marks, page }).file));
  return { file, ...applyImport(...(() => { const plan = planImport(file, {}, { now: NOW, unlocked: true, language: 'en' }); return [plan, everything(plan), {}, { now: NOW }]; })()) };
}

test('each of them comes back on a new computer', async () => {
  for (const [key, value] of Object.entries(IN_BACKUP)) {
    const paged = value === PAGE;
    const { updates, added } = await restore(paged ? {} : { [key]: value }, paged ? PAGE : null);
    if (paged) assert.deepEqual(added.choices.page, PAGE, key);
    // A PO's favorites, tags, period and months wait for Talentia to show it: the file holds no PO number.
    else if (['poMarks', 'poPeriods', 'receiptMonths'].includes(key)) assert.equal(updates.poMarks.pending.length, 1, key);
    else if (key === 'journals') assert.equal(updates.history.length, 1, 'a send to check comes back as sent, to check');
    else if (['settings', 'poRates', 'renewHidden', 'serviceOff', 'poNotes', 'poFollowups', 'poOwners'].includes(key)) assert.deepEqual(updates[key], value, key);
    else assert.equal(JSON.stringify(updates[key]).includes({ drafts: 'Office chairs', templates: 'Chairs', history: '96100', recentValues: 'SUP-TEST-1', budgetBook: 'BL-1', budgetLinks: 'BL-1', poAttributeDefs: 'x-site' }[key]), true, key);
  }
});

test('every setting the user can change is one of those restored', () => {
  const changed = new Set(sources.flatMap(([, text]) => [...text.matchAll(/saveSettings\(\{ (\w+)/g)].map((m) => m[1])));
  for (const field of [...PREF_FIELDS, ...changed]) assert.ok(field in SETTINGS, `settings.${field}: is it in the backup (lib/backup.js interfaceOut, lib/backup-settings.js)?`);
});

test('what is here is never replaced, and what replaces a choice made here is not ticked', async () => {
  const { file } = await restore({ poRates: IN_BACKUP.poRates, renewHidden: IN_BACKUP.renewHidden, serviceOff: ['time-tracker'], settings: { csvSeparator: 'tab', iconCounts: false } }, PAGE);
  const here = { poRates: { [PO]: { r: 1, at: 5 } }, renewHidden: { [PO]: { end: '2026-12-31', until: '2026-12-09', at: 5 } }, serviceOff: ['other-one'], settings: { csvSeparator: 'comma' } };
  const page = { hideAmounts: false, menu: null, choices: { 'orders.scope': 'mine' } };
  const plan = planImport(file, here, { now: NOW, unlocked: true, language: 'en', page });
  assert.deepEqual([plan.rates.count, plan.rates.differ, plan.renewals.count, plan.renewals.differ, plan.choices.suggested], [1, 1, 1, 1, false]);
  const { updates, added } = applyImport(plan, { ...everything(plan), language: false }, here, { now: NOW });
  assert.deepEqual([updates.poRates[PO].r, updates.renewHidden[PO].until, updates.serviceOff], [1, '2026-12-09', ['other-one', 'time-tracker']]);
  assert.deepEqual(added.choices.page.choices, { 'finance.company': ['999001'] });
  assert.equal(planImport(file, {}, { now: NOW, unlocked: true }).choices.suggested, true);
  // The same again: nothing left to add.
  const again = planImport(file, { ...here, ...updates }, { now: NOW, unlocked: true, language: 'en', page: { ...PAGE, choices: { ...PAGE.choices, 'orders.scope': 'mine' } } });
  assert.deepEqual([again.rates.count, again.renewals.count, again.choices], [0, 0, null]);
});

test('unknown values are left out; a damaged day rate refuses the file', async () => {
  const { file } = await restore({ poRates: IN_BACKUP.poRates });
  const odd = { ...file, otherSettings: { csvSeparator: 'pipe', budgetAlert: 5, iconCounts: 'no', receiptAlertDays: { prepare: 1, soon: 2, urgent: 3 }, newer: 1 }, servicesOff: ['NO', 4], pageChoices: { menu: 'x', choices: { __proto__x: 1, 'a b': 1 } } };
  const plan = planImport(odd, {}, { now: NOW, unlocked: true });
  assert.deepEqual(plan.choices && { ...plan.choices, page: null }, { settings: {}, servicesOff: null, page: null, replaces: false, suggested: true });
  assert.throws(() => planImport({ ...file, dayRates: [{ ...file.dayRates[0], rate: -1 }] }, {}, { now: NOW, unlocked: true }), (e) => e.code === 'damaged' || e.kind === 'damaged' || /damaged/.test(JSON.stringify(e) + e.message));
});

test('the access to the settings never enters the file in clear', () => {
  const org = demoOrgSettings();
  assert.equal(collectAccess({ orgSettings: org }), null);
  const link = 'https://settings.example.test/x.json?sig=TOKEN';
  const text = toJsonText(buildBackup({ orgSettings: { name: 'ACME', link }, orgLayers: [{ source: { url: link }, raw: {} }], orgLinks: { links: { [link]: { keys: ['KEY'] } } } }, { now: NOW }).file);
  assert.ok(!/TOKEN|ACME|KEY|settingsAccess/.test(text));
});
