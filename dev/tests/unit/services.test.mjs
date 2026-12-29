// Connected services in the organization settings (1.74, lib/services.js, lib/org-config.js): `services[]` checked strictly,
// the 1.69 companion read as one, where each value comes from, and what new settings change in them. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOrgSettings, exportOrgSettings, formatOrgSettings, orgOrigins } from '../../../extension/lib/org-config.js';
import {
  SERVICE_FEATURES, servicesOf, serviceFor, serviceValues, serviceChanges, serviceUsable, unusableWhy, featureOf, companionService, companionAlias, SERVICE_LIMITS,
} from '../../../extension/lib/services.js';

const minimal = { talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, vdoc: null };
const service = (extra = {}) => ({
  id: 'example-tracker', name: { en: 'Example tracker', fr: 'Suivi exemple' }, origin: 'https://tracker.example.com', manifest: '/api/po-boost/v1/manifest',
  channel: 'companion/1', auth: 'session', features: { receivePlan: 'allow', peopleNames: 'deny' }, scope: { companies: ['999001'], suppliers: ['F000001'] }, ...extra,
});
const settingsWith = (services, extra = {}) => parseOrgSettings({ version: 2, revision: 3, ...minimal, services, ...extra });
const keys = (r) => (r.problems || []).map((p) => p.key);
const ZERO = '00000000-0000-0000-0000-000000000000';
const companion = (extra = {}) => ({
  protocol: 1, name: 'Old tracker', url: 'https://old.example.com', apiBase: '/api/v1', auth: { type: 'entra', tenant: ZERO, clientId: ZERO, scope: 'api://x/y' },
  features: { fileExchange: true, peopleNames: true, invoicesInSnapshot: true }, scope: { companies: ['999001'], suppliers: ['F000001'] }, ...extra,
});

describe('services in the organization settings (1.74)', () => {
  it('reads a service, defaults every feature not named to deny, asks no access for it, and exports it as given', () => {
    const { settings, problems } = settingsWith([service()]);
    assert.equal(problems, undefined);
    const [s] = settings.services;
    assert.deepEqual([s.id, s.name.fr, s.origin, s.manifest, serviceUsable(s)], ['example-tracker', 'Suivi exemple', 'https://tracker.example.com', '/api/po-boost/v1/manifest', true]);
    assert.deepEqual([featureOf(s, 'receivePlan'), featureOf(s, 'sendReceipts')], ['allow', 'deny']);
    // 1.89: the budget lines' tree is denied unless named; allowed when it is.
    assert.equal(featureOf(s, 'hierarchy'), 'deny');
    assert.equal(featureOf(settingsWith([service({ features: { hierarchy: 'allow' } })]).settings.services[0], 'hierarchy'), 'allow');
    assert.deepEqual(orgOrigins(settings), ['https://acme.finance.talentiacloud.com'], 'nothing asked for the service in 1.74');
    const exported = exportOrgSettings(settings);
    assert.deepEqual(exported.services, [service()]);
    assert.deepEqual(exportOrgSettings(parseOrgSettings(formatOrgSettings(exported)).settings), exported, 'round trip');
    // A name in one language serves both; one text too.
    assert.deepEqual(settingsWith([service({ name: { en: 'Tracker' } })]).settings.services[0].name, { en: 'Tracker', fr: 'Tracker' });
    assert.deepEqual(settingsWith([service({ name: 'Tracker' })]).settings.services[0].name, { en: 'Tracker', fr: 'Tracker' });
  });

  it('refuses what it does not understand, saying where; a sign-in or channel it does not speak is kept, said not usable', () => {
    const bad = (s, extra) => keys(settingsWith(Array.isArray(s) ? s : [s], extra));
    assert.deepEqual(keys(parseOrgSettings({ version: 1, ...minimal, services: [service()] })), ['org.err.servicesVersion']);
    assert.deepEqual(bad(service({ id: 'Bad Id' })), ['org.err.serviceId']);
    assert.deepEqual(bad(service({ id: 'ab' })), ['org.err.serviceId']);
    assert.deepEqual(bad([service(), service({ origin: 'https://other.example.com' })]), ['org.err.serviceIdTaken']);
    assert.deepEqual(bad(service({ id: 'companion' }), { companion: companion() }), ['org.err.serviceIdTaken']);
    assert.deepEqual(bad(service({ name: { en: 'x'.repeat(SERVICE_LIMITS.name + 1) } })), ['org.err.serviceName']);
    assert.deepEqual(bad(service({ name: {} })), ['org.err.serviceName']);
    for (const origin of ['http://tracker.example.com', 'https://tracker.example.com/app', 'https://tracker.example.com?x=1', 'https://user:pw@tracker.example.com', 'https://*.example.com', 'tracker']) {
      assert.deepEqual(bad(service({ origin })), ['org.err.serviceOrigin'], origin);
    }
    assert.deepEqual(bad(service({ origin: 'https://acme.finance.talentiacloud.com' })), ['org.err.serviceOriginTalentia']);
    assert.deepEqual(bad(service({ origin: 'https://other.fr.saas-talentia.eu' })), ['org.err.serviceOriginTalentia']);
    for (const manifest of ['api/manifest', '//evil.example.com/x', '/api/../x', '/api?x=1', '/api#x', 'https://tracker.example.com/api']) {
      assert.deepEqual(bad(service({ manifest })), ['org.err.serviceManifest'], manifest);
    }
    assert.deepEqual(bad(service({ features: { receivePlan: true } })), ['org.err.serviceFeatures']);
    assert.deepEqual(bad(service({ features: [] })), ['org.err.serviceFeatures']);
    assert.deepEqual(bad(service({ scope: { companies: ['bad code!'] } })), ['org.err.serviceScope']);
    assert.deepEqual(bad(service({ auth: 'x'.repeat(50) })), ['org.err.serviceAuth']);
    assert.deepEqual(bad(Array.from({ length: SERVICE_LIMITS.services + 1 }, (_, i) => service({ id: `tracker-${i}` }))), ['org.err.services']);
    // Unknown features ignored; another sign-in or channel: kept, not usable, said why.
    const other = settingsWith([service({ auth: 'entra', features: { receivePlan: 'allow', later: 'allow' } })]).settings.services[0];
    assert.deepEqual([serviceUsable(other), unusableWhy(other), 'later' in other.features], [false, 'svc.why.auth', false]);
    const channel = settingsWith([service({ channel: 'companion/2' })]).settings.services[0];
    assert.equal(unusableWhy(channel), 'svc.why.channel');
  });

  it('reads the 1.69 companion as a service (files only) with the features its switches imply; services named first', () => {
    const { settings } = settingsWith([service({ features: { receivePlan: 'deny', sendSnapshot: 'allow' } })], { companion: companion() });
    const ids = servicesOf(settings).map((s) => s.id);
    assert.deepEqual(ids, ['example-tracker', 'companion']);
    const c = companionService(settings.companion);
    assert.deepEqual([c.files, c.invoices, featureOf(c, 'receivePlan'), featureOf(c, 'sendSnapshot'), featureOf(c, 'peopleNames'), featureOf(c, 'sendReceipts')],
      [true, true, 'allow', 'allow', 'allow', 'deny']);
    assert.equal(serviceFor(settings, 'receivePlan').id, 'companion', 'the service does not allow plans');
    assert.equal(serviceFor(settings, 'sendSnapshot').id, 'example-tracker', 'the services named first');
    const off = companionService(companion({ features: { fileExchange: false } }));
    assert.equal(featureOf(off, 'receivePlan'), 'deny');
    assert.equal(serviceFor({}, 'receivePlan'), null);
  });

  it('says where each value comes from: the organization\'s settings, or PO Boost\'s own default', () => {
    const s = settingsWith([service()]).settings.services[0];
    const by = Object.fromEntries(serviceValues(s).map((r) => [r.field, [r.value, r.source]]));
    assert.deepEqual(by.origin, ['https://tracker.example.com', 'org']);
    assert.deepEqual(by['features.receivePlan'], ['allow', 'org']);
    assert.deepEqual(by['features.peopleNames'], ['deny', 'org']);
    assert.deepEqual(by['features.sendReceipts'], ['deny', 'builtin']);
    const c = companionService(companion());
    const cby = Object.fromEntries(serviceValues(c).map((r) => [r.field, r.source]));
    assert.deepEqual([cby['features.receivePlan'], cby['features.sendReceipts'], 'manifest' in cby], ['companion', 'builtin', false]);
  });

  it('lists what new settings change in the services: added, removed, changed, what they share or connect to sensitive', () => {
    const before = settingsWith([service(), service({ id: 'old-one', origin: 'https://old-one.example.com' })]).settings;
    const after = settingsWith([
      service({ origin: 'https://tracker2.example.com', features: { receivePlan: 'allow', sendReceipts: 'allow' }, scope: { companies: ['999001', '999002'], suppliers: ['F000001'] } }),
      service({ id: 'new-one', origin: 'https://new-one.example.com' }),
    ]).settings;
    const changes = serviceChanges(before, after);
    assert.deepEqual(changes.map((c) => [c.id, c.kind]), [['new-one', 'added'], ['old-one', 'removed'], ['example-tracker', 'changed']]);
    const changed = changes.find((c) => c.kind === 'changed');
    assert.deepEqual(changed.changes.map((x) => [x.field, x.sensitive]), [['origin', true], ['features.sendReceipts', true], ['scope.companies', true]]);
    assert.equal(changed.sensitive, true);
    assert.deepEqual(serviceChanges(before, before), [], 'nothing when nothing changes');
    const auth = serviceChanges(before, settingsWith([service({ auth: 'entra' }), service({ id: 'old-one', origin: 'https://old-one.example.com' })]).settings);
    assert.deepEqual(auth[0].changes.map((x) => [x.field, x.sensitive]), [['auth', true]]);
    // A feature turned on, another description path or channel alone (1.98); turned off or renamed: not.
    const alone = (values, was = service()) => serviceChanges(settingsWith([was]).settings, settingsWith([service(values)]).settings)[0].changes.map((x) => [x.field, x.sensitive]);
    for (const f of SERVICE_FEATURES) {
      const [on, off] = ['allow', 'deny'].map((v) => ({ features: { ...service().features, [f]: v } }));
      assert.deepEqual([alone(on, service(off)), alone(off, service(on))], [[[`features.${f}`, true]], [[`features.${f}`, false]]]);
    }
    assert.deepEqual(alone({ manifest: '/other/po-boost.json' }), [['manifest', true]]);
    assert.deepEqual(alone({ channel: 'page-bridge-v2' }), [['channel', true]]);
    assert.deepEqual(alone({ name: 'Renamed' }), [['name', false]]);
  });

  it('reads a companion block at a service\'s address as that service\'s legacy alias: one service, the service\'s values winning (1.74.1)', () => {
    const at = 'https://tracker.example.com';
    const { settings } = settingsWith([service({ id: 'consumption-tracker', name: 'Consumption tracker', features: { receivePlan: 'deny', sendReceipts: 'allow' }, scope: { companies: [], suppliers: ['F000001'] } })],
      { companion: companion({ url: at, scope: { companies: ['999001'], suppliers: ['F000002', 'F000003'] } }) });
    assert.equal(companionAlias(settings).id, 'consumption-tracker');
    const list = servicesOf(settings);
    assert.deepEqual(list.map((s) => s.id), ['consumption-tracker'], 'one service');
    const one = list[0];
    // The service says receivePlan (deny): it wins; it does not say sendSnapshot: the companion's file exchange fills it.
    assert.deepEqual([featureOf(one, 'receivePlan'), featureOf(one, 'sendSnapshot'), featureOf(one, 'sendReceipts'), featureOf(one, 'peopleNames')], ['deny', 'allow', 'allow', 'allow']);
    assert.deepEqual([one.scope, one.invoices, one.name.en], [{ companies: [], suppliers: ['F000001'] }, true, 'Consumption tracker']);
    const by = Object.fromEntries(serviceValues(one).map((r) => [r.field, r.source]));
    assert.deepEqual([by['features.sendSnapshot'], by['features.receivePlan'], 'manifest' in by, 'channel' in by], ['companion', 'org', false, false]);
    assert.equal(serviceFor(settings, 'sendSnapshot').id, 'consumption-tracker');
    // Before: the companion alone; after: the service with its companion block. One service changed, replacing the companion.
    const before = settingsWith([], { companion: companion({ url: at }) }).settings;
    const changes = serviceChanges(before, settings);
    assert.deepEqual(changes.map((c) => [c.id, c.kind, c.replaces]), [['consumption-tracker', 'changed', 'companion']]);
    // Two services at one address in one file: refused, saying so.
    assert.deepEqual(keys(settingsWith([service(), service({ id: 'other-id' })])), ['org.err.serviceOriginTaken']);
  });
});
