// What each organization setting turns on (1.95, lib/org-status.js): which are announced as missing, and once per set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { parseOrgSettings } from '../../../extension/lib/org-config.js';
import { ORG_ITEMS, orgStatus, missingSettings, hasOrgExtras, noticeDue, noticeSeen } from '../../../extension/lib/org-status.js';
import { _dictionaries } from '../../../extension/lib/i18n.js';

const read = (raw) => parseOrgSettings(raw, { insecure: true }).settings;
const full = mockOrganization('http://127.0.0.1:1', { invoices: true });
const statusOf = (org) => Object.fromEntries(orgStatus(org).map((x) => [x.id, x.status]));
const ids = (list) => list.map((x) => x.id);

test('the address alone: features off or limited, the defaults not announced, VDoc’s own parts not listed', () => {
  const org = read({ format: full.format, version: 1, talentia: full.talentia });
  assert.deepEqual(statusOf(org), { vdoc: 'off', budgetIds: 'limited', invoiceLinks: 'off', articleGuide: 'off', attributes: 'limited', receipts: 'default', lineLists: 'default' });
  assert.deepEqual(ids(missingSettings(org)), ['vdoc', 'budgetIds', 'invoiceLinks', 'articleGuide', 'attributes']);
  assert.equal(hasOrgExtras(org), false);
});

test('each setting given turns its own entry on', () => {
  const org = read({
    ...full, budgets: { lineRef: { pattern: 'BL-[0-9]{5}' } }, receipts: { fiscalYearStart: 4, yearEndDay: 20, validationDay: 2 },
    articleGuide: { articles: [{ article: 'ACME1', heading: 'CC-TEST', category: 'C1' }] },
    attributes: { list: [{ key: 'team', name: 'Team', kind: 'list', values: ['Team Alpha'] }] },
  });
  const status = statusOf(org);
  assert.equal(status.articleGuide, 'on');
  assert.equal(status.attributes, 'on');
  assert.equal(status.budgetIds, 'on');
  assert.equal(status.receipts, 'on');
  assert.deepEqual(ids(missingSettings(org)), []);
  assert.equal(hasOrgExtras(org), true);
});

test('VDoc set up without its task table or approved step: limited, and listed', () => {
  const { tasksBlock, tasksTitle, approvedState, mailWord, ...vdoc } = full.vdoc;
  const status = statusOf(read({ ...full, vdoc }));
  assert.equal(status.vdoc, 'on');
  assert.equal(status.vdocTasks, 'limited');
  assert.equal(status.vdocMail, 'limited');
  const { invoices, ...noTable } = vdoc;
  assert.equal(statusOf(read({ ...full, vdoc: noTable })).vdocInvoices, 'limited');
  assert.equal(statusOf(read({ ...full, vdoc })).vdocPayments, 'on');
  const { payments, ...noPayments } = invoices;
  const without = read({ ...full, vdoc: { ...vdoc, invoices: noPayments } });
  assert.equal(statusOf(without).vdocPayments, 'off');
  assert.ok(ids(missingSettings(without)).includes('vdocPayments'), 'announced as missing');
  for (const settings of [{ view: 'simple' }, { features: { budgets: false } }]) {
    assert.ok(!ids(missingSettings(without, settings)).includes('vdocPayments'), 'not without Budgets');
  }
  assert.equal(statusOf(read({ ...full, vdoc: { ...vdoc, mailWord: 'mail' } })).vdocMail, 'on');
});

test('announced once per set: again only for a setting missing that was never announced', () => {
  const missing = [{ id: 'invoiceLinks' }, { id: 'articleGuide' }];
  assert.equal(noticeDue(missing, undefined), true);
  const seen = noticeSeen(missing, undefined);
  assert.equal(noticeDue(missing, seen), false);
  assert.equal(noticeDue([missing[0]], seen), false);
  assert.equal(noticeDue([...missing, { id: 'aLaterOne' }], seen), true);
  // What was announced once stays so, even set up then removed.
  assert.deepEqual(noticeSeen([{ id: 'budgetIds' }], seen), ['invoiceLinks', 'articleGuide', 'budgetIds']);
});

test('every entry has its name and texts, in English and French', () => {
  for (const lang of ['en', 'fr']) {
    for (const { id } of ORG_ITEMS) {
      for (const k of ['name', 'on', 'miss']) assert.ok(_dictionaries[lang][`orgst.${id}.${k}`], `${lang} orgst.${id}.${k}`);
    }
  }
});
