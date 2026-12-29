// Organization settings in layers (1.74, lib/org-merge.js): settings added on top of those in use, by fixed rules, the
// result checked strictly, each value remembering its source; partial additions; the sensitive changes. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrgSettings, exportOrgSettings, storedOrgSettings } from '../../../extension/lib/org-config.js';
import {
  parseOrgAddition, mergeOrgRaw, composeOrg, addLayer, layersOf, newSource, listKey, sourcesOfSection, linkSources, readableSources, sensitiveOrgChanges, sectionChanges, sameSettings, MAX_SOURCES, followMovedServices,
} from '../../../extension/lib/org-merge.js';

const base = {
  format: 'po-boost-organization', version: 2, revision: 4, name: 'Example org',
  talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' },
  vdoc: { url: 'https://vdoc-acme.fr.saas-talentia.eu', ordersApp: 'orders', process: 'Purchase', listBlock: 'List', listTitle: 'Orders', sentState: 'Order sent' },
  receipts: { fiscalYearStart: 1, validationDay: 2 },
  lineLists: [
    { company: '999001', nature: 'OTHER', field: 'category', items: [['CONSULTING', 'Consulting']] },
    { company: '999001', nature: 'OTHER', field: 'unit', items: [['D', 'Days']] },
  ],
  services: [{
    id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/po-boost/manifest.json',
    channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow' }, scope: { companies: ['999001'], suppliers: ['F000001'] },
  }],
};
const service = (id, extra = {}) => ({
  id, name: { en: `Service ${id}`, fr: `Service ${id}` }, origin: `https://${id}.example.com`, manifest: '/po-boost/manifest.json', channel: 'companion/1', auth: 'session',
  features: { sendReceipts: 'allow' }, scope: { companies: ['999001'], suppliers: [] }, ...extra,
});
const baseLayer = (raw = base) => ({ source: newSource('file', { label: 'org.json' }), raw });
const added = (raw, kind = 'file', extra = {}) => ({ source: newSource(kind, { label: 'more.json', role: 'added', ...extra }), raw: parseOrgAddition(raw).raw });
const keys = (r) => (r.problems || []).map((p) => p.key);

describe('organization settings in layers (1.74)', () => {
  it('reads a partial addition: only known sections, each of the right kind; refuses one that adds nothing or is not settings', () => {
    assert.deepEqual(parseOrgAddition(JSON.stringify({ version: 2, services: [service('svc-a')], other: 1 })).raw, { format: 'po-boost-organization', version: 2, services: [service('svc-a')] });
    assert.deepEqual(keys(parseOrgAddition('{oops')), ['org.err.json']);
    assert.deepEqual(keys(parseOrgAddition({ format: 'else', name: 'x' })), ['org.err.notSettings']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, other: 1 })), ['org.err.addEmpty']);
    // As in a whole file: services need format 2.
    assert.deepEqual(keys(parseOrgAddition({ services: [service('svc-a')] })), ['org.err.servicesVersion']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, vdoc: 'x', lineLists: {} })), ['org.err.vdoc', 'org.err.lists']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, services: [{ name: 'no id' }] })), ['org.err.serviceId']);
  });

  it('merges by the rules: name and revision replaced; Talentia, VDoc and receipts field by field; lists by key; services by id, whole', () => {
    const more = {
      version: 2, revision: 5, talentia: { signInName: 'acme2' }, vdoc: { listTitle: 'All orders' }, receipts: { validationDay: 5 },
      lineLists: [{ company: '999001', nature: 'OTHER', field: 'unit', items: [['H', 'Hours']] }, { company: '999002', nature: 'OTHER', field: 'unit', items: [['M', 'Months']] }],
      services: [service('example-tracker', { features: { peopleNames: 'allow' } }), service('svc-b')],
    };
    const { raw, sources } = mergeOrgRaw(base, more, { who: 'add-1', from: { name: 'base' } });
    assert.equal(raw.name, 'Example org');
    assert.equal(raw.revision, 5);
    assert.deepEqual(raw.talentia, { url: base.talentia.url, signInName: 'acme2' });
    assert.equal(raw.vdoc.listTitle, 'All orders');
    assert.equal(raw.vdoc.url, base.vdoc.url);
    assert.deepEqual(raw.receipts, { fiscalYearStart: 1, validationDay: 5 });
    assert.deepEqual(raw.lineLists.map((l) => [listKey(l), l.items[0][0]]), [['999001|OTHER|category||', 'CONSULTING'], ['999001|OTHER|unit||', 'H'], ['999002|OTHER|unit||', 'M']]);
    // The same service replaced as a whole (its receivePlan, not repeated, is gone), the new one after.
    assert.deepEqual(raw.services.map((s) => [s.id, s.features]), [['example-tracker', { peopleNames: 'allow' }], ['svc-b', { sendReceipts: 'allow' }]]);
    assert.equal(sources.name, 'base');
    assert.equal(sources['talentia.signInName'], 'add-1');
    assert.equal(sources['talentia.url'], undefined);
    assert.equal(sources['services.svc-b'], 'add-1');
    assert.equal(sources['lineLists.999002|OTHER|unit||'], 'add-1');
    // Neither input changes.
    assert.equal(base.talentia.signInName, 'acme');
    assert.equal(base.services.length, 1);
  });

  it('composes the layers, checked as any settings, each value with its source; a services-only file is an addition, never a base', () => {
    const one = composeOrg([baseLayer()]);
    assert.equal(one.settings.talentia.url, base.talentia.url);
    assert.deepEqual(one.settings.sources.map((s) => [s.id, s.kind, s.role]), [['base', 'file', 'base']]);
    const svcOnly = { version: 2, services: [service('svc-b')] };
    assert.deepEqual(keys(composeOrg([{ source: newSource('paste'), raw: parseOrgAddition(svcOnly).raw }])), ['org.err.partialBase']);
    const both = composeOrg([baseLayer(), added(svcOnly, 'link', { url: 'https://intranet.example.com/po-boost/svc.json' })]);
    assert.deepEqual(both.settings.services.map((s) => s.id), ['example-tracker', 'svc-b']);
    assert.deepEqual(sourcesOfSection(both.settings, 'services.svc-b').map((s) => s.kind), ['link']);
    assert.deepEqual(sourcesOfSection(both.settings, 'talentia').map((s) => s.label), ['org.json']);
    assert.deepEqual(linkSources(both.settings).map((s) => s.url), ['https://intranet.example.com/po-boost/svc.json']);
    // The result is checked strictly: an added service at Talentia's address is refused, saying where.
    const bad = composeOrg([baseLayer(), added({ version: 2, services: [service('svc-c', { origin: base.talentia.url })] })]);
    assert.ok(keys(bad).includes('org.err.serviceOriginTalentia'));
    assert.equal(bad.problems.find((p) => p.key === 'org.err.serviceOriginTalentia').path, 'services[1].origin');
    // An addition cannot be a base, nor be more than MAX_SOURCES.
    assert.deepEqual(keys(composeOrg([added(svcOnly)])), ['org.err.noBase']);
    const many = [baseLayer(), ...Array.from({ length: MAX_SOURCES }, (_, i) => added({ version: 2, revision: i }))];
    assert.deepEqual(keys(composeOrg(many)), ['org.err.tooManySources']);
  });

  it('adds a layer: a link already there replaced in its place, those that no longer set anything dropped (links kept)', () => {
    const start = [baseLayer()];
    const first = addLayer(start, added({ version: 2, services: [service('svc-b')] }));
    assert.deepEqual(first.layers.map((l) => [l.source.id, l.source.role]), [['base', 'base'], ['add-1', 'added']]);
    // The same service in a second file: the first file sets nothing any more and goes.
    const second = addLayer(first.layers, added({ version: 2, services: [service('svc-b', { auth: 'session', features: {} })] }, 'paste'));
    assert.deepEqual(second.layers.map((l) => [l.source.id, l.source.kind]), [['base', 'file'], ['add-2', 'paste']]);
    assert.equal(second.settings.valueSources['services.svc-b'], 'add-2');
    // A link, added again: replaced where it was.
    const url = 'https://intranet.example.com/po-boost/svc.json';
    const withLink = addLayer(second.layers, added({ version: 2, services: [service('svc-c')] }, 'link', { url }));
    const again = addLayer([...withLink.layers, added({ version: 2, revision: 9 }, 'paste')].map((l, i) => (i === 3 ? { ...l, source: { ...l.source, id: 'add-9' } } : l)),
      added({ version: 2, services: [service('svc-d')] }, 'link', { url }));
    assert.deepEqual(again.layers.map((l) => l.source.kind), ['file', 'paste', 'link', 'paste']);
    assert.deepEqual(again.settings.services.map((s) => s.id), ['example-tracker', 'svc-b', 'svc-d']);
    // Another link to the same file (its access renewed) too, and only one left of it.
    const twice = [...again.layers, { ...again.layers[2], source: { ...again.layers[2].source, id: 'add-20', url: `${url}?sig=made-up-one` } }];
    const renewed = addLayer(twice, added({ version: 2, services: [service('svc-e')] }, 'link', { url: `${url}?sig=made-up-two` }));
    assert.deepEqual(renewed.layers.filter((l) => l.source.kind === 'link').map((l) => [l.source.id, l.source.url]), [[again.layers[2].source.id, `${url}?sig=made-up-two`]]);
    // A refused addition says why, and changes nothing.
    assert.deepEqual(keys(addLayer(start, added({ version: 2, talentia: { url: 'ftp://x' } }))), ['org.err.talentiaUrl']);
  });

  it('flags the sensitive changes: Talentia\'s and VDoc\'s addresses, the companion\'s address, sign-in and scope', () => {
    const before = parseOrgSettings(base).settings;
    const after = composeOrg([baseLayer(), added({ version: 2, talentia: { url: 'https://other.finance.talentiacloud.com' }, vdoc: { url: 'https://vdoc-other.fr.saas-talentia.eu' } })]).settings;
    assert.deepEqual(sensitiveOrgChanges(before, after), ['talentia.url', 'vdoc.url']);
    assert.deepEqual(sensitiveOrgChanges(before, composeOrg([baseLayer(), added({ version: 2, name: 'Renamed' })]).settings), []);
    assert.equal(sameSettings(before, composeOrg([baseLayer()]).settings), true);
    assert.equal(sameSettings(before, after), false);
  });

  it('flags what is newly shared with the companion, and another VDoc invoice list (1.98)', () => {
    const using = (features, { url = 'https://companion.example.com', ...more } = {}) => {
      const out = parseOrgSettings({ ...base, version: 2, companion: { protocol: 1, name: 'Tracker', url, apiBase: '/api/v1', features }, ...more });
      assert.deepEqual(keys(out), []);
      return out.settings;
    };
    const service = { url: 'https://tracker.example.com' };
    assert.deepEqual(sensitiveOrgChanges(using({ fileExchange: true }), using({ fileExchange: true, peopleNames: true })), ['companion.features']);
    assert.deepEqual(sensitiveOrgChanges(using({ fileExchange: true, peopleNames: true }), using({ fileExchange: true })), [], 'less shared');
    // Its address a service's: that service says its features, but not the invoices.
    assert.deepEqual(sensitiveOrgChanges(using({}, service), using({ peopleNames: true }, service)), []);
    assert.deepEqual(sensitiveOrgChanges(using({}, service), using({ invoicesInSnapshot: true }, service)), ['companion.features']);
    const list = (table) => using({}, { vdoc: { ...base.vdoc, invoices: { scope: 'uril://vdoc/workflowContainer/example', table, poColumn: 'PO Number', linkColumn: 'Invoice Number' } } });
    assert.deepEqual(sensitiveOrgChanges(using({}), list('Invoices')), ['vdoc.invoices']);
    assert.deepEqual(sensitiveOrgChanges(list('Invoices'), list('Other')), ['vdoc.invoices']);
  });

  it('replaces the invoice services as a whole, a change of their sites being sensitive (1.81)', () => {
    const inv = (name, host) => ({ name, hosts: [host], pathPrefix: '/doc/' });
    const before = composeOrg([baseLayer({ ...base, invoiceLinks: [inv('A', 'a.example.com'), inv('B', 'b.example.com')] })]).settings;
    const after = composeOrg([baseLayer({ ...base, invoiceLinks: [inv('A', 'a.example.com'), inv('B', 'b.example.com')] }), added({ version: 2, invoiceLinks: [inv('C', 'c.example.com')] })]).settings;
    assert.deepEqual(after.invoiceLinks.map((l) => l.name), ['C']);
    assert.deepEqual(sourcesOfSection(after, 'invoiceLinks').map((x) => x.role), ['added']);
    assert.deepEqual(sensitiveOrgChanges(before, after), ['invoiceLinks']);
    const renamed = composeOrg([baseLayer({ ...base, invoiceLinks: [inv('A', 'a.example.com'), inv('B', 'b.example.com')] }), added({ version: 2, invoiceLinks: [inv('A2', 'a.example.com'), inv('B', 'b.example.com')] })]).settings;
    assert.deepEqual(sensitiveOrgChanges(before, renamed), [], 'a name alone');
    assert.deepEqual(keys(parseOrgAddition({ version: 1, invoiceLinks: [] })), ['org.err.invoiceLinksVersion']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, invoiceLinks: {} })), ['org.err.invoiceLinks']);
  });

  it('keeps the sources with the settings stored, strictly; settings from before 1.74 are their own base', () => {
    const made = composeOrg([baseLayer(), added({ version: 2, services: [service('svc-b')] })]).settings;
    const stored = storedOrgSettings(JSON.parse(JSON.stringify({ ...made, sources: [...made.sources, { id: '../x', kind: 'evil', role: 'added' }] })));
    assert.deepEqual(stored.sources.map((s) => [s.id, s.kind, s.role]), [['base', 'file', 'base'], ['add-1', 'file', 'added']]);
    assert.equal(stored.valueSources['services.svc-b'], 'add-1');
    // No settings export holds them.
    assert.equal(exportOrgSettings(made).sources, undefined);
    assert.equal(exportOrgSettings(made).valueSources, undefined);
    const old = parseOrgSettings(base, { source: { kind: 'url', label: 'intranet', url: 'https://intranet.example.com/org.json' } }).settings;
    const layers = layersOf(old, null);
    assert.deepEqual(layers.map((l) => [l.source.kind, l.source.url, l.source.role]), [['link', 'https://intranet.example.com/org.json', 'base']]);
    assert.deepEqual(layers[0].raw, exportOrgSettings(old));
    // Stored layers that do not match the settings' sources are not used.
    assert.equal(layersOf(made, [{ source: { id: 'base', role: 'base' }, raw: {} }]).length, 1);
  });

  it('never makes two entries of one service: the same id or the same address replaced in place, a companion at its address one service (1.74.1)', () => {
    const at = 'https://tracker.example.com';
    const legacy = { protocol: 1, name: 'Tracker', url: at, apiBase: '/api/po-boost/v1', features: { fileExchange: true }, scope: { companies: [], suppliers: ['F000001'] } };
    const start = [baseLayer({ ...base, services: [], companion: legacy })];
    const paste = { version: 2, services: [service('consumption-tracker', { origin: at, features: { receivePlan: 'allow', sendReceipts: 'allow' } })], companion: { ...legacy, scope: { companies: [], suppliers: ['F000001', 'F000002'] } } };
    const r = addLayer(start, added(paste, 'paste'));
    assert.deepEqual(r.settings.services.map((s) => s.id), ['consumption-tracker']);
    // Another id at the same address, added: it replaces that one, in place.
    const again = mergeOrgRaw(r.layers[0].raw, { version: 2, services: [service('tracker-2', { origin: `${at}/` })] }, { who: 'add-2', from: { 'services.example-tracker': 'base' } });
    const merged = mergeOrgRaw(base, { version: 2, services: [service('renamed', { origin: base.services[0].origin })] }, { who: 'add-1', from: { 'services.example-tracker': 'base' } });
    assert.deepEqual(merged.raw.services.map((s) => s.id), ['renamed']);
    assert.deepEqual(merged.replaced, [{ id: 'example-tracker', by: 'renamed' }]);
    assert.equal(merged.sources['services.example-tracker'], undefined);
    assert.equal(merged.sources['services.renamed'], 'add-1');
    assert.ok(again.raw.services.length <= 1);
  });

  it('keeps settings a service gave through its tab as a source read again there, the same one replaced in place (1.75)', () => {
    const src = (extra = {}) => newSource('service', { label: 'Example tracker', url: '/po-boost/organization.json', service: 'example-tracker', role: 'added', ...extra });
    assert.deepEqual([src().kind, src().url, src().service], ['service', '/po-boost/organization.json', 'example-tracker']);
    assert.equal(newSource('service', { url: '//evil.example.com/x', service: 'example-tracker' }).url, undefined);
    assert.equal(newSource('service', { url: '/a/../b', service: 'Bad Id' }).service, undefined);
    const first = addLayer([baseLayer()], { source: src(), raw: parseOrgAddition({ version: 2, revision: 5 }).raw });
    const second = addLayer(first.layers, { source: src(), raw: parseOrgAddition({ version: 2, revision: 6, services: [service('svc-b')] }).raw });
    assert.deepEqual(second.layers.map((l) => [l.source.id, l.source.kind]), [['base', 'file'], ['add-1', 'service']]);
    assert.equal(second.settings.revision, 6);
    assert.deepEqual(readableSources(second.settings).map((s) => [s.kind, s.url]), [['service', '/po-boost/organization.json']]);
    assert.deepEqual(linkSources(second.settings), []);
    const stored = storedOrgSettings(JSON.parse(JSON.stringify(second.settings)));
    assert.deepEqual(stored.sources.map((s) => [s.kind, s.service || '']), [['file', ''], ['service', 'example-tracker']]);
  });
});

describe('the article guide added on top (1.88)', () => {
  const g = (title, ...codes) => ({ title, articles: codes.map((article) => ({ article, heading: '7.1 Fees, IT' })) });
  it('replaces the guide in use as a whole, its source said', () => {
    const merged = composeOrg([baseLayer({ ...base, articleGuide: g('Old', 'TEST-A', 'TEST-B') }), added({ version: 2, articleGuide: g('New', 'TEST-C') })]).settings;
    assert.equal(merged.articleGuide.title, 'New');
    assert.deepEqual(merged.articleGuide.articles.map((a) => a.article), ['TEST-C'], 'no row of the earlier version kept');
    assert.deepEqual(sourcesOfSection(merged, 'articleGuide').map((x) => x.role), ['added']);
    const kept = composeOrg([baseLayer({ ...base, articleGuide: g('Old', 'TEST-A') }), added({ version: 2, name: 'Renamed' })]).settings;
    assert.equal(kept.articleGuide.title, 'Old', 'kept when the addition does not give it');
  });
  it('is checked as the rest: format 2, an object, the result valid', () => {
    assert.deepEqual(keys(parseOrgAddition({ version: 1, articleGuide: g('x', 'TEST-A') })), ['org.err.articleGuideVersion']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, articleGuide: [] })), ['org.err.articleGuide']);
    const r = composeOrg([baseLayer(), added({ version: 2, articleGuide: g('Dup', 'TEST-A', 'test-a') })]);
    assert.deepEqual(keys(r), ['org.err.articleGuideDuplicate']);
  });
});

describe('a service moved to another site (1.89.1)', () => {
  const at = (origin, name = 'Example tracker') => ({ ...base, services: [{ ...base.services[0], origin, name: { en: name, fr: name } }] });
  const settings = (raw) => parseOrgSettings(raw).settings;
  const link = (url, role = 'added', id = 'add-1') => ({ source: newSource('link', { label: new URL(url).host, url, role, id }), raw: { format: 'po-boost-organization', version: 2, revision: 4 } });
  const before = settings(at('https://tracker.example.com'));
  const after = settings(at('https://new-tracker.example.com', 'New tracker'));

  it('moves the links on its former site to the same path on its new one, their label with them; leaves the others', () => {
    const layers = [baseLayer(), link('https://tracker.example.com/po-boost/organization.json?v=1'), link('https://intranet.example.com/po-boost.json', 'added', 'add-2'),
      { source: newSource('service', { url: '/po-boost/organization.json', service: 'example-tracker', role: 'added', id: 'add-3' }), raw: {} }];
    const r = followMovedServices(layers, before, after);
    assert.deepEqual(r.moved, [{ service: 'example-tracker', from: 'https://tracker.example.com/po-boost/organization.json?v=1', to: 'https://new-tracker.example.com/po-boost/organization.json?v=1' }]);
    assert.equal(r.layers[1].source.url, 'https://new-tracker.example.com/po-boost/organization.json?v=1');
    assert.equal(r.layers[1].source.label, 'new-tracker.example.com');
    assert.equal(r.layers[1].source.id, 'add-1');
    assert.equal(r.layers[2], layers[2]);
    assert.equal(r.layers[3], layers[3], 'a service\'s own source: read through its tab, by its id');
  });

  it('moves nothing when no service moved, or when its former site is still used by the settings', () => {
    const layers = [baseLayer(), link('https://tracker.example.com/po-boost/organization.json')];
    assert.deepEqual(followMovedServices(layers, before, before), { layers, moved: [] });
    const stillUsed = settings({ ...at('https://new-tracker.example.com'), services: [{ ...base.services[0], origin: 'https://new-tracker.example.com' }, { ...service('other'), origin: 'https://tracker.example.com' }] });
    assert.deepEqual(followMovedServices(layers, before, stillUsed).moved, []);
    assert.deepEqual(followMovedServices(layers, before, settings({ ...base, services: [] })).moved, [], 'a service removed is not moved');
  });
});

describe('what changes, part by part (1.96)', () => {
  it('names each part added, changed or taken out, and nothing for a new revision alone', () => {
    const settings = (over) => parseOrgSettings({ name: 'ACME', talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, ...over }, {}).settings;
    const before = settings({ revision: 1, contact: 'settings@example.com' });
    assert.deepEqual(sectionChanges(before, settings({ revision: 2, contact: 'settings@example.com' })), []);
    const after = settings({ name: 'ACME Test', lineLists: [{ company: '999001', nature: 'OTHER', field: 'category', items: [{ code: 'C', label: 'Category' }] }] });
    const found = Object.fromEntries(sectionChanges(before, after).map((x) => [x.section, x.state]));
    assert.deepEqual(found, { name: 'changed', lineLists: 'new', contact: 'removed' });
  });
});

describe('attributes added on top (1.97)', () => {
  const a = (...names) => ({ list: names.map((name) => ({ key: name.toLowerCase(), name, kind: 'text' })) });
  it('replaces the list in use as a whole, its source said; kept when the addition does not give it', () => {
    const merged = composeOrg([baseLayer({ ...base, attributes: a('Team', 'Site') }), added({ version: 2, attributes: a('Project') })]).settings;
    assert.deepEqual(merged.attributes.list.map((d) => d.key), ['project']);
    assert.deepEqual(sourcesOfSection(merged, 'attributes').map((x) => x.role), ['added']);
    const kept = composeOrg([baseLayer({ ...base, attributes: a('Team') }), added({ version: 2, name: 'Renamed' })]).settings;
    assert.deepEqual(kept.attributes.list.map((d) => d.key), ['team']);
  });
  it('is checked as the rest', () => {
    assert.deepEqual(keys(parseOrgAddition({ version: 1, attributes: a('Team') })), ['org.err.attributesVersion']);
    assert.deepEqual(keys(parseOrgAddition({ version: 2, attributes: [] })), ['org.err.attributes']);
  });
});
