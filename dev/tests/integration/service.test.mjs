// The extension's Talentia library (extension/lib/talentia) against the local mock (dev/mock-talentia).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import {
  TalentiaService, submitPurchaseOrder, Phase, findCreatedOrder, createdOrderCandidates, assessOrder, expectedCentsOf, sameFileName, similarFileName, matchingAttachment, settleUploads,
  NO_ANSWER_MS, supplierAddressText,
} from '../../../extension/lib/talentia/service.js';
import { EngdeSession, PATHS, viewActionPath, attachmentsPagePath } from '../../../extension/lib/talentia/engde.js';
import { ErrorKind, TalentiaError, createTransport } from '../../../extension/lib/talentia/http.js';
import { extractCsrf, extractAttachmentsPaths } from '../../../extension/lib/talentia/parse.js';
import { todayIso, isoToFr } from '../../../extension/lib/format.js';
import { cloneAsNewDraft, copiedFromOrder, withBudgetYears } from '../../../extension/lib/model.js';
import { createCookieFetch, signIn, signInToFinance } from '../helpers/cookie-fetch.mjs';
import { readFullList, fullListFailedAt } from '../../../extension/ui/full-list.js';
import { findFinanceEntry, parseAppTiles, pickFinanceTile } from '../../../extension/lib/talentia/portal.js';
import { loadFixture, loadJsonFixture, formNames } from '../helpers/fixtures.mjs';
import { setLineSeeds } from '../../../extension/lib/talentia/line-seed.js';
import { parseOrgSettings, lineSeedsOf } from '../../../extension/lib/org-config.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';

const testDraft = (patch = {}) => ({
  id: 'd_test', company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, description: 'TEST-001 - Data Engineer - A. MARTIN',
  department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES' }, nature: { code: 'AUTRE', label: 'AUTRE' }, realizationDate: todayIso(),
  headerNote: 'Mock test',
  lines: [{
    category: { code: 'HONORAIRE' }, subcategory: { code: 'HONO_IT' }, item: { code: 'TEST-CATEGORY' },
    description: 'TEST-001 - Data Engineer A. MARTIN', quantity: 27, unit: { code: 'J' }, unitPrice: 720,
  }],
  ...patch,
});

const testJournal = () => ({ entries: [], async update(p) { this.entries.push(p); } });
const phases = (journal) => journal.entries.filter((e) => e.phase).map((e) => e.phase);
const requestsTo = (mock, fragment) => mock.state.requests.filter((r) => r.path.includes(fragment));
const orderNumbered = (mock, number) => mock.state.orders.find((o) => o.raw.numeroEngagement === number);
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k]]));

async function startMock(t, options = {}) {
  const mock = await startMockTalentia(options);
  t.after(() => mock.close());
  return mock;
}

async function connectedService(t, scenario = {}) {
  const mock = await startMock(t, { autoSignedIn: true, ...scenario });
  const service = new TalentiaService({ baseUrl: mock.url });
  const state = await service.connect();
  assert.equal(state.status, 'connected', state.message);
  // Its lists read: the approved POs, then Talentia's full list (1.66).
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}

// The starter line lists of the mock's organization settings, as PO Boost sets them at start (org.js); none after `t`.
function withStarterLists(t, mock) {
  const { settings } = parseOrgSettings(mockOrganization(mock.url), { insecure: true });
  setLineSeeds(lineSeedsOf(settings));
  t.after(() => setLineSeeds({}));
}

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  return assert.fail('expected a rejection');
}

describe('connect', () => {
  it('is connected as jdoe on company 999001 once the portal\'s Finance tile has opened Finance after the SSO', async (t) => {
    const mock = await startMock(t);
    const { fetch: fetchImpl, jar } = createCookieFetch();
    const portal = await signIn(fetchImpl, mock.url);
    assert.equal(new URL(portal.url).pathname, '/talentiaAdmin/pages/index.jsf');
    assert.ok(jar.has('MOCK_SESSION'));

    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl });
    assert.equal((await service.connect()).status, 'signed_out', 'the SSO alone signs in to the portal, not to Finance');
    const tile = await findFinanceEntry({ baseUrl: mock.url, fetchImpl });
    assert.deepEqual([tile.app, tile.label, new URL(tile.url).pathname], ['TFIN3', 'FINANCE_MOCK_PROD', '/talentiaAdmin/SSOServlet']);
    assert.equal(new URL((await fetchImpl(tile.url)).url).pathname, '/talentiafinance/dashboard.shell.jsp');
    const state = await service.connect();
    assert.equal(state.status, 'connected');
    assert.equal(state.requester, 'jdoe');
    assert.equal(state.company, '999001');
    assert.equal(state.user.userId, 'JDOE');
    const [criteria] = requestsTo(mock, 'criteresENGDE.action');
    assert.deepEqual(formNames(criteria.body), formNames(loadFixture('criteria.req.txt')));
  });

  it('reopens Finance alone through the tile when only Finance expired: no Microsoft step', async (t) => {
    const mock = await startMock(t);
    const { fetch: fetchImpl } = createCookieFetch();
    await signInToFinance(fetchImpl, mock.url);
    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl });
    assert.equal((await service.connect()).status, 'connected');
    mock.expire('finance');
    assert.equal((await service.connect()).status, 'signed_out');
    const from = mock.state.requests.length;
    const { res } = await signInToFinance(fetchImpl, mock.url);
    assert.equal(new URL(res.url).pathname, '/talentiafinance/dashboard.shell.jsp');
    const paths = mock.state.requests.slice(from).map((r) => r.path.split('?')[0]);
    assert.ok(paths.includes('/talentiaAdmin/authentification.jsf') && !paths.includes('/talentiaAuth/callback'), paths.join(' '));
    assert.equal((await service.connect()).status, 'connected');
  });

  it('finds the Finance tile in the portal\'s captured applications markup', () => {
    const origin = 'https://talentia.example';
    const tiles = parseAppTiles(loadFixture('portal-myapps.html', { PARM_FINANCE: 'a%2Bb', PARM_VDOC: 'c' }), origin);
    assert.deepEqual(tiles.map((x) => [x.app, x.label]), [['TFIN3', 'FINANCE_ACME_PROD'], ['VDOC', 'MOOVAPPS_ACME_PROD']]);
    assert.equal(pickFinanceTile(tiles).url, `${origin}/talentiaAdmin/SSOServlet?parm=a%2Bb`);
    assert.deepEqual(parseAppTiles('<div title="TFIN3"><a href="https://elsewhere.example/talentiaAdmin/SSOServlet?parm=x">F</a></div>', origin), [], 'only links on the Talentia host');
  });

  it('is signed_out without a Talentia session', async (t) => {
    const mock = await startMock(t);
    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl: createCookieFetch().fetch });
    const state = await service.connect();
    assert.equal(state.status, 'signed_out');
    assert.deepEqual(mock.state.requests.map((r) => `${r.status} ${r.path}`), ['302 /talentiafinance/', '200 /talentiafinance/dashboard.login.jsp']);
  });

  it('is no_access when the menu does not offer ENGDE', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, access: false });
    const state = await new TalentiaService({ baseUrl: mock.url }).connect();
    assert.equal(state.status, 'no_access');
    assert.equal(state.user.userId, 'JDOE');
  });
});

describe('lookups', () => {
  it('finds a supplier and its address', async (t) => {
    const { service } = await connectedService(t);
    assert.deepEqual((await service.searchSuppliers('north')).items, [{ code: 'SUP-TEST-1', label: 'NORTHWIND IT', hint: 'FRS' }]);
    const details = await service.supplierDetails('SUP-TEST-1');
    assert.deepEqual(pick(details, ['name', 'type', 'address', 'postalCode', 'city']),
      { name: 'NORTHWIND IT', type: 'FRS', address: ['1, rue de la Gare'], postalCode: '75002', city: 'PARIS' });
  });

  it('finds departments and their analytics axes', async (t) => {
    const { service } = await connectedService(t);
    const all = (await service.searchDepartments('')).items;
    assert.ok(all.length >= 3);
    assert.deepEqual((await service.searchDepartments('entity')).items, [{ code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES' }]);
    const cyber = await service.departmentDetails('TEST-ENTITY');
    assert.deepEqual(cyber, {
      label: 'TEST ENTITY SERVICES',
      axes: [{ code: 'CC-TEST', label: 'TEST ENTITY SERVICES', axis: 0 }, { code: 'PRJ-TEST', label: 'Projet par défaut', axis: 1 }, { code: 'IT500', label: 'Digital', axis: 2 }],
    });
    const other = await service.departmentDetails(all.find((d) => d.code !== 'TEST-ENTITY').code);
    assert.notDeepEqual(other.axes, cyber.axes);
  });

  it('lists every department once per connection, a page at a time, ten at most; an error is read again (1.100)', async (t) => {
    const { mock, service } = await connectedService(t, { moreDepartments: 70 });
    mock.setScenario({ consultation500Once: true });
    const from = mock.state.requests.length;
    const first = await service.listDepartments();
    assert.equal(first.total, 74);
    assert.equal(first.items.length, 74);
    assert.equal(new Set(first.items.map((d) => d.code)).size, 74);
    const asked = mock.state.requests.length;
    assert.ok(asked - from >= 3, 'three pages');
    assert.equal(await service.listDepartments(), first);
    assert.equal(mock.state.requests.length, asked, 'kept');
    mock.setScenario({ moreDepartments: 400 });
    service.departmentList = null;
    const cut = await service.listDepartments();
    assert.deepEqual([cut.items.length, cut.total], [300, 404]);
    assert.ok((await service.searchDepartments('SVC-399')).items.some((d) => d.code === 'SVC-399'), 'found by searching');
    mock.setScenario({ moreDepartments: 0, expireAfter: { path: 'consultation', count: 1 } });
    service.departmentList = null;
    await rejection(service.listDepartments());
    assert.equal(service.departmentList, null, 'not kept');
  });

  it('lists the natures allowed for TEST-ENTITY and their receipt mode', async (t) => {
    const { service } = await connectedService(t);
    assert.deepEqual((await service.listNatures('TEST-ENTITY')).map((n) => n.code), ['AUTRE', 'IMMO', 'LOYER']);
    assert.deepEqual(await service.natureDetails('AUTRE'), { label: 'AUTRE', manualReceipt: true });
    assert.equal((await service.natureDetails('IMMO')).manualReceipt, true);
    assert.equal((await service.natureDetails('LOYER')).manualReceipt, false, 'received automatically when invoiced');
  });

  it('lists companies', async (t) => {
    const { service } = await connectedService(t);
    assert.ok((await service.listCompanies()).some((c) => c.code === '999001'));
  });

  it('serves line lookups from a read-only view of an existing PO', async (t) => {
    const { mock, service } = await connectedService(t);
    assert.equal((await service.ensureLineLookups('AUTRE')).sample, '90100');
    assert.ok((await service.searchCategories('AUTRE', '')).items.some((c) => c.code === 'HONORAIRE'));
    const subcategories = await service.searchSubcategories('AUTRE', 'HONORAIRE', '');
    assert.equal(subcategories.total, 4);
    assert.ok(subcategories.items.some((s) => s.code === 'HONO_IT'));
    assert.deepEqual((await service.searchItems('AUTRE', 'HONORAIRE', 'HONO_IT', '')).items,
      [{ code: 'TEST-CATEGORY', label: 'Prestations informatiques', account: '000000', unit: '' }]);
    assert.ok((await service.listUnits('AUTRE')).items.some((u) => u.code === 'J'));
    assert.equal(requestsTo(mock, 'initSaisie.action').length, 1);
  });

  it('offers the lists last seen in Talentia when there is no PO to view', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [] });
    withStarterLists(t, mock);
    assert.equal((await service.ensureLineLookups('AUTRE')).reason, 'no_sample');
    const categories = await service.searchCategories('AUTRE', '');
    assert.equal(categories.items.length, 7);
    assert.ok(categories.items.some((c) => c.code === 'VOYAGEDEPL'));
    assert.equal(categories.unavailable, true);
    assert.equal(categories.cachedAt, '2026-11-20T08:00:00.000Z');
    assert.deepEqual((await service.searchCategories('AUTRE', 'honor')).items.map((c) => c.code), ['HONORAIRE']);
    assert.deepEqual((await service.searchItems('AUTRE', 'HONORAIRE', 'HONO_IT', '')).items,
      [{ code: 'TEST-CATEGORY', label: 'Prestations informatiques', account: '000000', unit: '' }]);
    assert.ok((await service.listUnits('AUTRE')).items.some((u) => u.code === 'J'));
    assert.deepEqual(await service.searchCategories('INVEST', ''), { total: 0, items: [], unavailable: true });
  });

  it('keeps complete live lists for later sessions that have no PO to view', async (t) => {
    const saved = new Map();
    const lineCache = { get: async (k) => saved.get(k), set: async (k, v) => { saved.set(k, v); } };
    const mock = await startMock(t, { autoSignedIn: true });
    withStarterLists(t, mock);
    const live = new TalentiaService({ baseUrl: mock.url, lineCache });
    await live.connect();
    const subcategories = await live.searchSubcategories('AUTRE', 'HONORAIRE', '');
    await live.searchCategories('AUTRE', 'hon');
    assert.deepEqual([...saved.keys()], ['999001|AUTRE|fkFamille|HONORAIRE|']);

    mock.state.orders.length = 0;
    const later = new TalentiaService({ baseUrl: mock.url, lineCache });
    await later.connect();
    const cached = await later.searchSubcategories('AUTRE', 'HONORAIRE', '');
    assert.deepEqual(cached.items, subcategories.items);
    assert.notEqual(cached.cachedAt, '2026-11-20T08:00:00.000Z', 'the live list, not the starter one');
  });

  it('re-renders the form and retries once when a lookup answers HTTP 500', async (t) => {
    const { mock, service } = await connectedService(t);
    mock.setScenario({ consultation500Once: true });
    const from = mock.state.requests.length;
    assert.deepEqual((await service.searchDepartments('entity')).items.map((d) => d.code), ['TEST-ENTITY']);
    const calls = mock.state.requests.slice(from).map((r) => `${r.status} ${new URL(r.path, mock.url).pathname.split('/').pop()}`);
    assert.deepEqual(calls, ['500 all', '200 control.action', '200 onEngdeLoad.jsp', '200 all']);
  });
});

describe('submitPurchaseOrder: happy path (validation answers HTTP 500, as in production)', () => {
  const draft = testDraft();
  const journal = testJournal();
  let mock;
  let result;

  before(async () => {
    mock = await startMockTalentia({ autoSignedIn: true });
    const service = new TalentiaService({ baseUrl: mock.url });
    assert.equal((await service.connect()).status, 'connected');
    result = await submitPurchaseOrder({ service, draft, journal });
  });
  after(() => mock?.close());

  it('returns the verified PO', () => {
    assert.equal(result.poNumber, '95962');
    assert.deepEqual(pick(result.order, ['number', 'status', 'statusLabel', 'amount']), { number: '95962', status: '8', statusLabel: 'Workflow externe', amount: 19440 });
    assert.equal(result.reason, undefined);
  });

  it('journals every phase in order', () => {
    assert.deepEqual(phases(journal), [Phase.HEADER_SENDING, Phase.HEADER_CREATED, Phase.VALIDATION_SENDING, Phase.VALIDATION_RETURNED, Phase.DONE]);
    const entry = (phase) => journal.entries.find((e) => e.phase === phase);
    assert.equal(entry(Phase.HEADER_CREATED).poNumber, '95962');
    assert.equal(entry(Phase.VALIDATION_RETURNED).validationHttp, 500);
    assert.equal(entry(Phase.HEADER_SENDING).company, '999001');
    assert.ok(entry(Phase.HEADER_SENDING).maxNumberBefore >= 90100, 'boundary journaled before the header write');
  });

  it('posts the header with the captured field names, in order, carrying the draft values', () => {
    const [request] = requestsTo(mock, 'createEntete.action');
    assert.deepEqual(formNames(request.body), formNames(loadFixture('createEntete.req.txt')));
    const form = Object.fromEntries(new URLSearchParams(request.body));
    assert.equal(form.sessionId, new URL(request.path, mock.url).searchParams.get('sessionId'));
    assert.equal(form.CSRFTOKEN, '[redacted]', 'sent (the mock checks it), never logged');
    assert.deepEqual(pick(form, ['validate', 'fkSociete', 'fkDemandeur', 'fkCodeService', 'niveauEngagement', 'fkNature', 'natureLibelle', 'libelle',
      'dateEngagement', 'dateRealisation', 'isReceptionManuelle', 'fkAxe0', 'fkAxe1Libelle', 'fkTypeTiers', 'fkFournisseur', 'raisonSocialeTiers',
      'adresse1Tiers', 'codePostalTiers', 'villeTiers', 'texteEntete']), {
      validate: 'Valider', fkSociete: '999001', fkDemandeur: 'jdoe', fkCodeService: 'TEST-ENTITY', niveauEngagement: '2', fkNature: 'AUTRE',
      natureLibelle: 'AUTRE', libelle: draft.description, dateEngagement: isoToFr(todayIso()), dateRealisation: isoToFr(draft.realizationDate),
      isReceptionManuelle: '1', fkAxe0: 'CC-TEST', fkAxe1Libelle: 'Projet par défaut', fkTypeTiers: 'FRS', fkFournisseur: 'SUP-TEST-1',
      raisonSocialeTiers: 'NORTHWIND IT', adresse1Tiers: '1, rue de la Gare', codePostalTiers: '75002', villeTiers: 'PARIS', texteEntete: draft.headerNote,
    });
  });

  it('edits the line in the README §6.1 order with the captured operation shapes', () => {
    const batches = requestsTo(mock, 'ligneEng/updates').map((r) => JSON.parse(r.body).operations);
    const label = (op) => (op.type === 'change' ? `change:${op.params.__fieldName}` : op.type);
    assert.deepEqual(batches.map((ops) => ops.map(label)), [
      ['change:fkCategorie'], ['change:fkFamille', 'update'], ['change:fkArticle', 'update'], ['change:libelle'],
      ['change:quantite', 'update'], ['change:fkUniteOeuvre'], ['change:prixUnitaire', 'update'], ['update', 'submit'],
    ]);
    const captured = ['category', 'family', 'article', 'libelle', 'quantity', 'unit', 'price', 'submit']
      .map((step) => loadJsonFixture(`updates-${step}.req.json`).operations);
    captured[5] = captured[5].slice(-1); // the captured UI also sent a first fkUniteOeuvre change without a value
    const shape = (op) => [Object.keys(op).join(), Object.keys(op.params).join()];
    batches.forEach((ops, i) => assert.deepEqual(ops.map(shape), captured[i].map(shape), `operation batch ${i + 1}`));
  });

  it('sends the final line in Talentia number format', () => {
    const [final] = JSON.parse(requestsTo(mock, 'ligneEng/updates').at(-1).body).operations;
    const fields = ['fkCategorie', 'fkFamille', 'fkArticle', 'fkCompte', 'fkRubrique', 'referenceExterne', 'fkUniteOeuvre', 'quantite', 'prixUnitaire', 'montantHT', 'fkAxe0', 'fkAxe1', 'fkAxe2'];
    assert.deepEqual(pick(final.params, fields), pick(loadJsonFixture('updates-submit.req.json').operations[0].params, fields));
    assert.equal(final.params.montantHT, '19\u00a0440,00');
    assert.equal(final.params.libelle, draft.lines[0].description);
  });

  it('validates with the captured table.action form', () => {
    const [request] = requestsTo(mock, 'engEngagementLigne/table.action');
    assert.deepEqual(formNames(request.body), formNames(loadFixture('table-action.req.txt')));
    assert.equal(new URLSearchParams(request.body).get('validEng'), "Valider l'engagement");
    assert.equal(request.status, 500);
  });

  it('leaves the PO validated with its line in Talentia', () => {
    const order = orderNumbered(mock, '95962');
    assert.deepEqual(pick(order.raw, ['statusEngagement', 'valueSatut', 'montantEngage', 'libelle', 'fkFournisseur', 'texteEntete']), {
      statusEngagement: '8', valueSatut: 'Workflow externe', montantEngage: 19440, libelle: draft.description, fkFournisseur: 'SUP-TEST-1', texteEntete: 'Mock test',
    });
    assert.deepEqual(pick(order.lines[0], ['fkCategorie', 'fkFamille', 'fkArticle', 'fkCompte', 'libelle', 'quantite', 'fkUniteOeuvre', 'prixUnitaire', 'montantHT']), {
      fkCategorie: 'HONORAIRE', fkFamille: 'HONO_IT', fkArticle: 'TEST-CATEGORY', fkCompte: '000000', libelle: draft.lines[0].description,
      quantite: 27, fkUniteOeuvre: 'J', prixUnitaire: 720, montantHT: 19440,
    });
  });
});

describe('submitPurchaseOrder: failures', () => {
  it('throws and journals "rejected" when Talentia rejects the header; nothing is created', async (t) => {
    const { mock, service } = await connectedService(t, { headerReject: 'Le fournisseur SUP-TEST-1 est bloqué.' });
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal }));
    assert.equal(err.kind, ErrorKind.VALIDATION);
    assert.equal(err.outcome, 'rejected');
    assert.equal(err.message, 'Le fournisseur SUP-TEST-1 est bloqué.');
    assert.equal(journal.entries.at(-1).phase, Phase.REJECTED);
    assert.deepEqual(mock.state.orders.map((o) => o.raw.numeroEngagement), ['90100']);
    assert.equal(requestsTo(mock, 'ligneEng').length, 0);
  });

  it('throws SIGNED_OUT with the PO number when the session expires after the header', async (t) => {
    const mock = await startMock(t);
    const { fetch: fetchImpl } = createCookieFetch();
    await signInToFinance(fetchImpl, mock.url);
    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl });
    assert.equal((await service.connect()).status, 'connected');
    mock.setScenario({ expireAfter: { path: 'ligneEng/read', count: 1 } });

    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal }));
    assert.equal(err.kind, ErrorKind.SIGNED_OUT);
    assert.equal(err.poNumber, '95962');
    assert.deepEqual(phases(journal), [Phase.HEADER_SENDING, Phase.HEADER_CREATED, Phase.NEEDS_ATTENTION]);
    assert.equal(journal.entries.at(-1).reason, 'after_header');
    assert.equal(orderNumbered(mock, '95962').raw.statusEngagement, '0');
  });

  it('reports not_validated when "Valider l\'engagement" did not go through', async (t) => {
    const { service } = await connectedService(t, { validateResponse: 'fail' });
    const journal = testJournal();
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal });
    assert.equal(result.poNumber, '95962');
    assert.equal(result.reason, 'not_validated');
    assert.equal(result.order.status, '0');
    assert.deepEqual(pick(journal.entries.at(-1), ['phase', 'reason']), { phase: Phase.NEEDS_ATTENTION, reason: 'not_validated' });
  });
});

describe('submitPurchaseOrder: this browser failing to keep its record (1.98)', () => {
  const failing = (...failed) => {
    const journal = testJournal();
    return { ...journal, update: async (p) => { if (failed.includes(p.phase)) throw new Error('QUOTA_BYTES'); journal.entries.push(p); } };
  };

  it('says the PO done as Talentia confirmed it, what follows a write not kept', async (t) => {
    const { mock, service } = await connectedService(t);
    const journal = failing(Phase.VALIDATION_RETURNED, Phase.DONE);
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal });
    assert.deepEqual([result.poNumber, result.reason], ['95962', undefined]);
    assert.equal(orderNumbered(mock, '95962').raw.statusEngagement, '8');
    assert.equal(phases(journal).at(-1), Phase.VALIDATION_SENDING, 'never one that allows sending again');
  });

  it('writes nothing when the header cannot be recorded first; stops with the PO number when what follows cannot', async (t) => {
    const { mock, service } = await connectedService(t);
    await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal: failing(Phase.HEADER_SENDING) }));
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal: failing(Phase.HEADER_CREATED, Phase.NEEDS_ATTENTION) }));
    assert.deepEqual([err.message, err.poNumber], ['QUOTA_BYTES', '95962']);
    assert.equal(requestsTo(mock, 'createEntete').length, 1);
  });
});

describe('sends exactly what the review showed', () => {
  // What the review shows: Talentia's supplier and department as read then, and each line's external reference.
  async function reviewedOf(service, draft) {
    const supplier = await service.supplierDetails(draft.supplier.code);
    const department = await service.departmentDetails(draft.department.code);
    return {
      references: draft.lines.map(() => 'Prestations informatiques'),
      supplier: { name: supplier.name, address: supplierAddressText(supplier) }, axes: department.axes.map((a) => a.code),
    };
  }

  it('sends the external reference the review showed, whatever Talentia puts in from the item', async (t) => {
    const { mock, service } = await connectedService(t);
    const draft = testDraft();
    const reviewed = { ...(await reviewedOf(service, draft)), references: ['Revue - Prestations IT'], poDate: service.poDate };
    const result = await submitPurchaseOrder({ service, draft, journal: testJournal(), reviewed });
    assert.equal(orderNumbered(mock, result.poNumber).lines[0].referenceExterne, 'Revue - Prestations IT');
  });

  it('writes nothing when Talentia answers another supplier code, or other supplier details, analytics or requester', async (t) => {
    const { mock, service } = await connectedService(t);
    const draft = testDraft();
    const reviewed = await reviewedOf(service, draft);
    const cases = [
      ['err.supplierChanged', { ...reviewed, supplier: { ...reviewed.supplier, address: '2, rue Neuve, 75002 PARIS' } }],
      ['err.supplierChanged', { ...reviewed, supplier: { ...reviewed.supplier, name: 'NORTHWIND IT SERVICES' } }],
      ['err.departmentChanged', { ...reviewed, axes: ['C00000'] }],
    ];
    for (const [key, changed] of cases) {
      const err = await rejection(submitPurchaseOrder({ service, draft, journal: testJournal(), reviewed: changed }));
      assert.deepEqual([err.kind, err.outcome, err.i18n?.key], [ErrorKind.VALIDATION, 'rejected', key]);
    }
    await mock.setScenario({ supplierAs: { fkFournisseur: 'SUP-TEST-999' } });
    const code = await rejection(submitPurchaseOrder({ service, draft, journal: testJournal() }));
    assert.equal(code.i18n?.key, 'err.supplierChanged', 'another supplier code stops the send even without a review');
    await mock.setScenario({ supplierAs: null });
    // The requester the review showed, not the one connected now (1.64.4: a sign-in elsewhere may have changed it).
    const shownOther = await rejection(submitPurchaseOrder({ service, draft, journal: testJournal(), reviewed: { ...reviewed, requester: 'asmith' } }));
    assert.deepEqual([shownOther.i18n?.key, shownOther.i18n?.params?.expected], ['err.requesterChanged', 'asmith']);
    // Reviewed on 31 December, sent on 1 January (1.98): what the next review shows is Talentia's date.
    Object.assign(service.state, { poDate: '2020-12-31', poDateAt: Date.now() });
    assert.equal(service.poDate, '2020-12-31');
    const date = await rejection(submitPurchaseOrder({ service, draft, journal: testJournal(), reviewed: { ...reviewed, poDate: service.poDate } }));
    assert.deepEqual([date.i18n?.key, date.i18n?.params], ['err.poDateChanged', { got: todayIso(), expected: '2020-12-31' }]);
    assert.equal(service.poDate, todayIso());
    // Still connected since an earlier day: today, never that day.
    Object.assign(service.state, { poDate: '2020-12-31', poDateAt: Date.now() - 48 * 3600 * 1000 });
    assert.equal(service.poDate, todayIso());
    service.state.requester = 'asmith';
    const requester = await rejection(submitPurchaseOrder({ service, draft, journal: testJournal(), reviewed }));
    assert.equal(requester.i18n?.key, 'err.requesterChanged');
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
  });
});

describe('regressions found with the mock', () => {
  it('completes a PO when Talentia flags the unfinished line as "error" between steps, as captured', async (t) => {
    const { service } = await connectedService(t, { rowStatus: 'production' });
    const journal = testJournal();
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal });
    assert.equal(result.order?.status, '8');
    assert.equal(journal.entries.at(-1).phase, Phase.DONE);
  });

  it('verifies a PO in the company it was created for', async (t) => {
    const { service } = await connectedService(t);
    // No PO of this nature in 999002 to check the line codes from: the user acknowledged that in the review.
    const result = await submitPurchaseOrder({ service, draft: testDraft({ company: '999002' }), journal: testJournal(), lineCodesAcknowledged: true });
    assert.equal(result.reason, undefined);
    assert.equal(result.order?.status, '8');
  });

  it('writes nothing when Talentia refuses a line code: checked before the header', async (t) => {
    const { mock, service } = await connectedService(t);
    const draft = testDraft();
    draft.lines[0].item = { code: 'RETIREDITEM' };
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft, journal }));
    assert.match(err.message, /Line 1: item RETIREDITEM/);
    assert.equal(err.outcome, 'rejected');
    assert.deepEqual(phases(journal), [], 'no write was journaled');
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
  });

  it('writes nothing when line codes cannot be checked live and the user did not accept that', async (t) => {
    const { mock, service } = await connectedService(t);
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft({ company: '999002' }), journal: testJournal() }));
    assert.equal(err.code, 'lines_unverified');
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
  });

  it('stops before writing when the send guard finds something new in the fresh lists', async (t) => {
    const { mock, service } = await connectedService(t);
    let seen = null;
    const guard = async ({ orders, complete }) => {
      seen = { count: orders.length, complete, sources: [...new Set(orders.map((o) => o.source))] };
      throw Object.assign(new Error('a similar PO appeared'), { code: 'duplicate_appeared' });
    };
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal: testJournal(), guard }));
    assert.equal(err.code, 'duplicate_appeared');
    assert.deepEqual(seen, { count: 1, complete: true, sources: ['entry'] });
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
  });

  it('marks the session expired when it ends during a send', async (t) => {
    const { mock, service } = await connectedService(t);
    mock.setScenario({ expireAfter: { path: 'criteresENGDE', count: 1 } });
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal: testJournal() }));
    assert.equal(err.kind, ErrorKind.SIGNED_OUT);
    assert.equal(service.state.status, 'expired', 'the UI can offer to sign in again');
  });

  it('marks the connection expired when the session ends during a lookup retry', async (t) => {
    const { mock, service } = await connectedService(t);
    mock.setScenario({ consultation500Once: true, expireAfter: { path: 'path=engEngagementEntete/create', count: 1 } });
    const err = await rejection(service.searchDepartments('entity'));
    assert.equal(err.kind, ErrorKind.SIGNED_OUT);
    assert.equal(service.state.status, 'expired');
  });

  it('submits a line whose amount needs rounding (0.5 day × 300.03 € = 150.015)', async (t) => {
    const { service } = await connectedService(t);
    const journal = testJournal();
    const draft = testDraft();
    Object.assign(draft.lines[0], { quantity: 0.5, unitPrice: 300.03 });
    const result = await submitPurchaseOrder({ service, draft, journal });
    assert.equal(result.order?.amount, 150.02);
    assert.equal(journal.entries.at(-1).phase, Phase.DONE);
  });
});

describe('review findings: never unlock or confirm without evidence', () => {
  it('keeps the PO number when the header page shows one without the validation button (never "rejected")', async (t) => {
    const { mock, service } = await connectedService(t, { headerOutcome: 'incomplete' });
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal }));
    assert.equal(err.outcome, 'unknown');
    assert.equal(err.poNumber, '95962');
    assert.deepEqual(pick(journal.entries.at(-1), ['phase', 'poNumber', 'reason']), { phase: Phase.NEEDS_ATTENTION, poNumber: '95962', reason: 'header_incomplete' });
    assert.ok(orderNumbered(mock, '95962'));
  });

  it('finds the PO created by an attempt whose header answer was HTTP 500, but not older lookalikes', async (t) => {
    const { mock, service } = await connectedService(t, { headerOutcome: '500' });
    const draft = testDraft({ description: 'PRJ-01001 - Data Engineer - A. MARTIN' });
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft, journal }));
    assert.equal(err.outcome, 'unknown');
    const j = Object.assign({ draft }, ...journal.entries);
    assert.equal(j.phase, Phase.NEEDS_ATTENTION);
    assert.equal(j.reason, 'header_unknown');
    assert.equal(j.poNumber, null);
    const { orders } = await service.freshOrders('999001');
    assert.equal(findCreatedOrder(orders, j), null, 'without the number Talentia answered, nothing proves which PO it is');
    const [created, ...others] = createdOrderCandidates(orders, j);
    assert.equal(created?.number, '95962', 'the new PO, not the older one with the same supplier');
    assert.deepEqual(others, []);
    assert.deepEqual(createdOrderCandidates(orders, { ...j, maxIdBefore: undefined, maxNumberBefore: undefined }), [], 'no evidence without the journaled boundary');
    assert.deepEqual(createdOrderCandidates(orders, { ...j, company: '999002' }), [], 'never a PO of another company');
    assert.equal(assessOrder(created, expectedCentsOf(j)).reason, 'not_validated');
    assert.ok(orderNumbered(mock, '95962'));
  });

  it('refuses to write when Talentia opens the form for another company', async (t) => {
    const { mock, service } = await connectedService(t, { formCompany: '999002' });
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal }));
    assert.equal(err.kind, ErrorKind.VALIDATION);
    assert.equal(err.field, 'company');
    assert.equal(journal.entries.length, 0, 'nothing journaled: no write was attempted');
    assert.equal(requestsTo(mock, 'createEntete.action').length, 0);
  });

  it('reads every page of a long PO list and verifies a PO beyond the first page', async (t) => {
    const orders = Array.from({ length: 205 }, (_, i) => ({ numeroEngagement: String(10000 + i), id: String(20000000 + i), libelle: `Old PO ${i}`, statusEngagement: '8' }));
    const { service } = await connectedService(t, { orders });
    const listed = await service.refreshOrders();
    assert.equal(listed.length, 205);
    assert.equal(service.ordersComplete, true);
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal: testJournal() });
    assert.equal(result.reason, undefined);
    assert.equal(result.order.status, '8');
  });
});

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, ...fields });

describe('receipts list (ENRDE)', () => {
  it('adds approved POs still to receive, tagged as mine or a colleague\'s, with the captured criteria request', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [
      { numeroEngagement: '95940', libelle: 'Entry PO', statusEngagement: '8' },
      approved({ numeroEngagement: '95950', libelle: 'My approved PO', montantEngage: 1000, montantReception: 250 }),
      approved({ numeroEngagement: '95951', libelle: 'Colleague PO', createdBy: 'ASMITH', fkDemandeur: 'asmith', montantEngage: 2000 }),
      approved({ numeroEngagement: '95952', libelle: 'Fully received', montantEngage: 500, montantReception: 500 }),
    ] });
    const byNumber = Object.fromEntries(service.orders.map((o) => [o.number, pick(o, ['source', 'mine', 'status'])]));
    assert.deepEqual(byNumber, {
      95940: { source: 'entry', mine: true, status: '8' },
      95950: { source: 'reception', mine: true, status: '2' },
      95951: { source: 'reception', mine: false, status: '2' },
    });
    assert.equal(service.receptionListOk, true);
    const [criteria] = requestsTo(mock, 'criteresENRDE.action');
    const form = new URLSearchParams(criteria.body);
    assert.deepEqual([form.get('fkCodeFonction'), form.get('fkSociete1'), form.getAll('_currentTransaction')], ['ENRDE', '999001', ['ENRDE', 'ENRDE']]);
    assert.match(form.get('_currentPath'), /path=engEnrde\/criteresEnrde&init=true&push=true&sessionId=\d+\.\d+$/);
  });

  it('reads only the entry list when the user has no receipts function', async (t) => {
    const { mock, service } = await connectedService(t, { receptionAccess: false, orders: [approved({ numeroEngagement: '95950', montantEngage: 100 })] });
    assert.equal(service.state.receptions, false);
    await service.refreshOrders();
    assert.deepEqual(service.orders, []);
    assert.equal(service.receptionListOk, null);
    assert.equal(requestsTo(mock, 'function=ENRDE').length, 0);
  });

  it('verifies a sent PO that Talentia already approved', async (t) => {
    const { service } = await connectedService(t, { orders: [approved({ numeroEngagement: '95950', montantEngage: 19440 })] });
    const { order } = await service.verify('95950');
    assert.equal(order.source, 'reception');
    assert.equal(assessOrder(order, 1944000).phase, Phase.DONE);
  });

  it('journals the boundary over both lists, with the requester', async (t) => {
    const { service } = await connectedService(t, { orders: [
      { numeroEngagement: '95940', libelle: 'Entry PO', statusEngagement: '8' },
      approved({ numeroEngagement: '95955', libelle: 'Approved PO', montantEngage: 100 }),
    ] });
    const journal = testJournal();
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal });
    assert.equal(result.order.number, '95962');
    const sending = journal.entries.find((e) => e.phase === Phase.HEADER_SENDING);
    assert.deepEqual(pick(sending, ['maxNumberBefore', 'boundarySources', 'requester']), { maxNumberBefore: 95955, boundarySources: ['entry', 'reception'], requester: 'jdoe' });
  });

  it('never takes an approved or a colleague\'s PO for the one an interrupted send created without evidence', () => {
    const draft = { supplier: { code: 'SUP-TEST-1' }, description: 'Same purchase' };
    const po = (fields) => ({ id: '200', number: '95970', supplierCode: 'SUP-TEST-1', description: 'Same purchase', source: 'reception', requester: 'jdoe', createdBy: 'JDOE', ...fields });
    const journal = { draft, maxIdBefore: 100, maxNumberBefore: 95960, boundarySources: ['entry', 'reception'], requester: 'jdoe' };
    assert.deepEqual(createdOrderCandidates([po()], journal).map((o) => o.number), ['95970']);
    assert.deepEqual(createdOrderCandidates([po()], { ...journal, boundarySources: undefined }), [], 'older journals only covered the entry list');
    assert.deepEqual(createdOrderCandidates([po({ requester: 'asmith', createdBy: 'ASMITH' })], journal), [], 'a colleague\'s PO is never ours');
    // Two lookalikes created since: both are offered, oldest first; neither is taken for the one sent.
    assert.deepEqual(createdOrderCandidates([po({ id: '202', number: '95972' }), po()], journal).map((o) => o.number), ['95970', '95972']);
    assert.equal(findCreatedOrder([po()], journal), null);
  });

  it('counts as sent only a PO of the send\'s company and requester, in a status that proves it was submitted', () => {
    const order = (fields) => ({ number: '95970', company: '999001', requester: 'jdoe', createdBy: 'JDOE', status: '8', amount: 100, ...fields });
    const of = { company: '999001', requester: 'jdoe' };
    assert.equal(assessOrder(order(), 10000, of).phase, Phase.DONE);
    assert.equal(assessOrder(order({ status: '2' }), 10000, of).phase, Phase.DONE);
    for (const [fields, reason] of [[{ status: '' }, 'unknown_status'], [{ status: '5' }, 'unknown_status'], [{ status: '0' }, 'not_validated'],
      [{ company: '999002' }, 'other_company'], [{ requester: 'asmith', createdBy: 'ASMITH' }, 'not_mine'], [{ amount: 99 }, 'amount_mismatch']]) {
      assert.deepEqual(assessOrder(order(fields), 10000, of), { phase: Phase.NEEDS_ATTENTION, reason }, JSON.stringify(fields));
    }
  });
});

describe('attachments', () => {
  const file = (name, type, size, fill = 7) => new File([new Uint8Array(size).fill(fill)], name, { type });
  const PO = { numeroEngagement: '96005', id: '90000134', libelle: 'PRJ-01006 - Change mgmt', statusEngagement: '8', montantEngage: 9500 };
  async function poWithAttachments(t, scenario = {}) {
    const { mock, service } = await connectedService(t, { orders: [PO], ...scenario });
    service.attachmentRecheckMs = 0;
    await service.refreshOrders();
    return { mock, service, order: service.orders.find((o) => o.number === '96005') };
  }
  const outcome = (results) => results.map((r) => [r.file.name, r.state, r.kept?.name ?? null]);
  const stored = (mock) => orderNumbered(mock, '96005').attachments?.map((a) => a.name) ?? [];
  const uploads = (mock) => requestsTo(mock, 'attachment/upload').length;

  it('sends each file alone and looks for it in Talentia\'s list: kept, or left out once a second look confirms it', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    const opened = await service.openAttachments(order);
    assert.deepEqual([opened.available, opened.items, opened.target], [true, [], { entity: 'EngEngagementEntete', ref: '90000134' }]);
    const states = [];
    const reads = requestsTo(mock, 'attachment/listview').length;
    const files = [file('Quote.pdf', 'application/pdf', 1200), file('Validation manager.msg', '', 3000), file('Screenshot.png', 'image/png', 800)];
    const { before, items, results, stopped } = await service.addAttachments(order, files, { onFile: (i, state) => states.push(`${i}:${state}`) });
    assert.deepEqual([before, stopped], [[], null]);
    assert.deepEqual(outcome(results), [['Quote.pdf', 'kept', 'Quote.pdf'], ['Validation manager.msg', 'refused', null], ['Screenshot.png', 'kept', 'Screenshot.png']]);
    assert.deepEqual(items.map((a) => [a.name, a.size, a.mimeType, a.createdBy]), [['Quote.pdf', 1200, 'application/pdf', 'JDOE'], ['Screenshot.png', 800, 'image/png', 'JDOE']]);
    assert.deepEqual(states, ['0:sending', '0:checking', '0:kept', '1:sending', '1:checking', '2:sending', '2:checking', '2:kept', '1:refused']);
    // As Talentia's own upload widget: one part "file", the PO in the query, no CSRF token.
    const sent = requestsTo(mock, 'attachment/upload');
    assert.equal(sent.length, 3);
    assert.ok(sent.every((r) => r.path.endsWith('?entity=EngEngagementEntete&ref=90000134') && !r.headers.csrftoken && /^multipart\/form-data; boundary=/.test(r.headers['content-type'])));
    // The list before sending, one read right after each upload, then one more for the file not seen.
    assert.equal(requestsTo(mock, 'attachment/listview').length - reads, 1 + 3 + 1);
    await service.refreshOrders();
    assert.equal(service.orders.find((o) => o.number === '96005').hasAttachments, true);
  });

  it('downloads one attachment as Talentia\'s page does: ticked alone in a session of its own, downloaded, unticked; only reads', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200, 1), file('Plan.pdf', 'application/pdf', 900, 2)]);
    const plan = (await service.openAttachments(order)).items.find((a) => a.name === 'Plan.pdf');
    assert.deepEqual([plan.page, plan.index], [1, 1], 'its place in Talentia\'s list');
    const uploadsBefore = uploads(mock);
    // Talentia sends what is ticked as a ZIP (observed): the file is taken out of it.
    const got = await service.downloadAttachment(order, plan);
    assert.deepEqual([got.name, got.type, got.blob.size], ['Plan.pdf', 'application/pdf', 900]);
    assert.deepEqual([...new Uint8Array(await got.blob.arrayBuffer())].slice(0, 3), [2, 2, 2], 'its own bytes');
    const [zipped] = requestsTo(mock, 'attachment/download/multiple/selection');
    assert.equal(zipped.status, 200);
    // Sent as itself, it is taken as it is.
    mock.state.scenario.attachmentDownload = 'raw';
    const raw = await service.downloadAttachment(order, plan);
    assert.deepEqual([raw.blob.size, raw.blob.type, [...new Uint8Array(await raw.blob.arrayBuffer())].slice(0, 3)], [900, 'application/pdf', [2, 2, 2]]);
    mock.state.scenario.attachmentDownload = null;
    const mark = mock.state.requests.length;
    await service.downloadAttachment(order, plan);
    const since = (fragment) => mock.state.requests.slice(mark).filter((r) => r.path.includes(fragment));
    const ticks = since('manageAttachment/checkboxSelect.jsp');
    assert.deepEqual(ticks.map((r) => r.body), [`index=1&checked=true&id=${plan.id}`, `index=1&checked=false&id=${plan.id}`]);
    assert.ok(ticks.every((r) => r.method === 'POST' && /\?sessionId=/.test(r.path) && r.headers.csrftoken && r.headers['x-requested-with'] === 'XMLHttpRequest'));
    const [download] = since('attachment/download/multiple/selection');
    assert.equal(download.method, 'GET');
    assert.ok(mock.state.requests.indexOf(ticks[0]) < mock.state.requests.indexOf(download) && mock.state.requests.indexOf(download) < mock.state.requests.indexOf(ticks[1]));
    assert.equal(uploads(mock), uploadsBefore, 'nothing written');
    // A file Talentia no longer lists is not looked for; a file of another size (Talentia sent more) is never handed over.
    await assert.rejects(service.downloadAttachment(order, { ...plan, id: '1', name: 'Gone.pdf' }), (err) => err.i18n?.key === 'err.attGone');
    mock.state.scenario.attachmentDownload = 'all';
    await assert.rejects(service.downloadAttachment(order, plan), (err) => err.i18n?.key === 'err.attOther');
    // Talentia's list has no PO in its address (the session decides): a row of another PO stops everything.
    orderNumbered(mock, '96005').attachments[0].entityId = '1';
    await assert.rejects(service.openAttachments(order), (err) => err.i18n?.key === 'err.attOtherPo');
  });

  it('tell a file Talentia renamed from one it left out, even of the same size', async (t) => {
    const { service, order } = await poWithAttachments(t, { attachmentRename: 'ascii' });
    let { results } = await service.addAttachments(order, [file('Approval.msg', '', 800), file('Été.png', 'image/png', 800)]);
    assert.deepEqual(outcome(results), [['Approval.msg', 'refused', null], ['Été.png', 'kept', '_t_.png']]);
    ({ results } = await service.addAttachments(order, [file('Résumé.pdf', 'application/pdf', 900), file('Note.msg', '', 900)]));
    assert.deepEqual(outcome(results), [['Résumé.pdf', 'kept', 'R_sum_.pdf'], ['Note.msg', 'refused', null]]);
    // The same file again, under the name Talentia gave it: not sent twice.
    ({ results } = await service.addAttachments(order, [file('Été.png', 'image/png', 800)]));
    assert.deepEqual(results.map((r) => [r.state, r.existing?.name]), [['duplicate', '_t_.png']]);
  });

  it('record each file before sending it: no record, no upload', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    const journal = { pending: async () => [], start: async () => { throw new Error('storage full'); }, finish: async () => {} };
    const { results, stopped } = await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200), file('Plan.pdf', 'application/pdf', 900)], { journal });
    assert.deepEqual(results.map((r) => r.state), ['skipped', 'skipped']);
    assert.equal(stopped?.i18n?.key, 'err.attJournal');
    assert.equal(uploads(mock), 0);
  });

  it('check what was sent before under the batch\'s own lock: nothing goes while a file\'s outcome is unknown', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    const sentAt = Date.now();
    const settled = [];
    const journal = {
      pending: async () => [{ id: 'x1', file: { name: 'Quote.pdf', size: 1200 }, state: 'unconfirmed', known: new Set(), sentAt, endedAt: sentAt, noAnswer: true, error: null }],
      settled: async (rows) => { settled.push(...rows); }, start: async () => {}, finish: async () => {},
    };
    const err = await rejection(service.addAttachments(order, [file('Plan.pdf', 'application/pdf', 900)], { journal }));
    assert.deepEqual([err.pending, err.i18n?.key], [true, 'err.attPending']);
    assert.deepEqual(settled.map((r) => [r.id, r.state]), [['x1', 'unconfirmed']]);
    assert.equal(uploads(mock), 0);
  });

  it('do not send again a file sent before that Talentia has not listed, unless the user says so', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    const sentAt = Date.now() - 60000;
    const journal = {
      pending: async () => [{ id: 'x2', file: { name: 'Quote.pdf', size: 1200 }, state: 'refused', known: new Set(), sentAt, endedAt: sentAt, noAnswer: false, error: null }],
      settled: async () => {}, start: async () => {}, finish: async () => {},
    };
    let { results } = await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200), file('Plan.pdf', 'application/pdf', 900)], { journal });
    assert.deepEqual(results.map((r) => [r.file.name, r.state, r.previous?.sentAt ?? null]), [['Quote.pdf', 'recent', sentAt], ['Plan.pdf', 'kept', null]]);
    assert.equal(uploads(mock), 1);
    ({ results } = await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200)], { journal, resend: true }));
    assert.deepEqual(results.map((r) => r.state), ['kept']);
  });

  it('credit a file not listed when Talentia lists it later, and say when the list cannot tell which file is which', () => {
    const rows = () => [{ id: 'x3', file: { name: 'Plan.pdf', size: 900 }, state: 'refused', known: new Set(['1']), sentAt: 1, endedAt: 1 }];
    const items = [{ id: '1', name: 'Plan.pdf', size: 900 }, { id: '2', name: 'Plan.pdf', size: 900 }];
    assert.equal(settleUploads(rows(), items)[0].state, 'refused', 'only when asked to look for files not listed');
    const [late] = settleUploads(rows(), items, { late: true });
    assert.deepEqual([late.state, late.kept?.id, late.ambiguous], ['kept', '2', false]);
    const [twin] = settleUploads(rows(), [...items, { id: '3', name: 'Plan.pdf', size: 900 }], { late: true });
    assert.deepEqual([twin.state, twin.ambiguous], ['kept', true], 'two new files of that name and size: which one is not known');
  });

  it('take an upload answered with a redirect for one not answered: never "not kept" until Talentia can tell', async (t) => {
    const { service, order } = await poWithAttachments(t, { attachmentFaults: ['redirect-lost', 'redirect-kept'] });
    const { results } = await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200), file('Plan.pdf', 'application/pdf', 900)]);
    assert.deepEqual(results.map((r) => [r.file.name, r.state, r.noAnswer]), [['Quote.pdf', 'unconfirmed', true], ['Plan.pdf', 'kept', false]]);
  });

  it('credit a file Talentia lists late to that file, never to a later one of the same size', async (t) => {
    const { mock, service, order } = await poWithAttachments(t, { attachmentFaults: ['late'] });
    const { results } = await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 800), file('Approval.msg', '', 800)]);
    assert.deepEqual(outcome(results), [['Quote.pdf', 'kept', 'Quote.pdf'], ['Approval.msg', 'refused', null]]);
    assert.deepEqual(stored(mock), ['Quote.pdf']);
    // Alone, it is found by the second look.
    mock.state.scenario.attachmentFaults = ['late'];
    const alone = await service.addAttachments(order, [file('Order form.pdf', 'application/pdf', 64)]);
    assert.deepEqual(outcome(alone.results), [['Order form.pdf', 'kept', 'Order form.pdf']]);
  });

  it('do not send again a file the PO has by then (same name and size), or one chosen twice; a screen error changes nothing', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    await service.addAttachments(order, [file('Quote.pdf', 'application/pdf', 1200)]);
    // Note.pdf appears while A.pdf is sent (a colleague, in Talentia).
    const colleague = (i, state) => {
      if (i === 0 && state === 'sending') orderNumbered(mock, '96005').attachments.push({ id: 99001, name: 'Note.pdf', size: 50, createdBy: 'COLLEAGUE' });
      throw new Error('screen');
    };
    const { results } = await service.addAttachments(order, [file('A.pdf', 'application/pdf', 10), file('quote.PDF', 'application/pdf', 1200),
      file('Quote.pdf', 'application/pdf', 1300, 1), file('Note.pdf', 'application/pdf', 50), file('B.msg', '', 20), file('b.msg', '', 20)], { onFile: colleague });
    assert.deepEqual(results.map((r) => [r.state, r.existing?.name ?? null]),
      [['kept', null], ['duplicate', 'Quote.pdf'], ['kept', null], ['duplicate', 'Note.pdf'], ['refused', null], ['twice', null]]);
    assert.deepEqual(stored(mock), ['Quote.pdf', 'Note.pdf', 'A.pdf', 'Quote.pdf']);
    assert.equal(uploads(mock), 1 + 3);
  });

  it('never call a file sent "not sent": an error answered is checked in the list, no answer leaves it open for a while', async (t) => {
    const { mock, service, order } = await poWithAttachments(t, { attachmentFaults: ['500-kept', '500-lost', 'cut-kept', 'cut-lost'] });
    const journal = { started: [], finished: null, start(r) { this.started.push([r.file.name, [...r.known]]); }, finish(results) { this.finished = results.map((r) => r.state); } };
    const files = ['A', 'B', 'C', 'D'].map((n, i) => file(`${n}.pdf`, 'application/pdf', 10 * (i + 1)));
    const { results, stopped } = await service.addAttachments(order, files, { journal });
    assert.deepEqual(outcome(results), [['A.pdf', 'kept', 'A.pdf'], ['B.pdf', 'missing', null], ['C.pdf', 'kept', 'C.pdf'], ['D.pdf', 'unconfirmed', null]]);
    assert.equal(stopped, null);
    assert.match(results[1].error.message, /Talentia refused "upload attachment" \(HTTP 500\)/);
    assert.deepEqual([results[0].error, results[3].noAnswer, results[3].error.kind], [null, true, ErrorKind.NETWORK]);
    assert.deepEqual(journal.started.map(([name]) => name), ['A.pdf', 'B.pdf', 'C.pdf', 'D.pdf']);
    assert.deepEqual(journal.finished, ['kept', 'missing', 'kept', 'unconfirmed']);
    // D, never answered: not in the list a moment later proves nothing yet; two minutes after, it does.
    const later = await service.openAttachments(order);
    settleUploads(results, later.items);
    assert.equal(results[3].state, 'unconfirmed');
    settleUploads(results, later.items, { now: results[3].endedAt + NO_ANSWER_MS });
    assert.equal(results[3].state, 'missing');
    assert.deepEqual(stored(mock), ['A.pdf', 'C.pdf']);
  });

  it('stop when Talentia\'s list cannot be read after a file: that file unconfirmed, the next ones not sent, until a later check', async (t) => {
    const { mock, service, order } = await poWithAttachments(t, { attachmentCheckFailures: 2 });
    const { before, results, stopped } = await service.addAttachments(order, [file('A.pdf', 'application/pdf', 10), file('B.pdf', 'application/pdf', 20), file('B.pdf', 'application/pdf', 20)]);
    assert.deepEqual(outcome(results), [['A.pdf', 'unconfirmed', null], ['B.pdf', 'skipped', null], ['B.pdf', 'skipped', null]]);
    assert.deepEqual([before, results[0].error], [[], null]);
    assert.match(stopped.message, /list attachments/);
    assert.equal(uploads(mock), 1, 'B is never sent');
    const later = await service.openAttachments(order);
    settleUploads(results, later.items);
    assert.deepEqual(outcome(results)[0], ['A.pdf', 'kept', 'A.pdf']);
  });

  it('a later check credits nothing Talentia had before the file was sent, and says nothing too early', () => {
    const entry = (endedAt) => ({ file: { name: 'A.pdf', size: 10 }, state: 'unconfirmed', known: new Set(['1']), endedAt, noAnswer: false, error: null });
    const items = [{ id: '1', name: 'A.pdf', size: 10 }];
    const [old, early] = settleUploads([entry(1000), entry(Date.now())], items, { recheckMs: 5000 });
    assert.deepEqual([old.state, early.state], ['refused', 'unconfirmed']);
  });

  it('one batch per PO at a time, across PO Boost tabs', async (t) => {
    const { mock, service, order } = await poWithAttachments(t, { latencyMs: 40 });
    const [first, second] = await Promise.allSettled([
      service.addAttachments(order, [file('A.pdf', 'application/pdf', 10)]),
      service.addAttachments(order, [file('A.pdf', 'application/pdf', 10)]),
    ]);
    assert.equal(first.value.results[0].state, 'kept');
    assert.equal(second.reason.busy, true);
    assert.match(second.reason.message, /another PO Boost tab/);
    assert.deepEqual(stored(mock), ['A.pdf']);
  });

  it('a list read only in part, or not understood, is not taken for the whole', async (t) => {
    const { mock, service, order } = await poWithAttachments(t);
    orderNumbered(mock, '96005').attachments = Array.from({ length: 1001 }, (_, i) => ({ id: 80000 + i, name: `Scan ${i}.pdf`, size: 100 + i }));
    assert.match((await rejection(service.openAttachments(order))).message, /lists 1001 attachments for this PO; PO Boost could read 1000/);
    orderNumbered(mock, '96005').attachments = [{ name: 'No id.pdf', size: 1 }];
    assert.match((await rejection(service.openAttachments(order))).message, /without its id/);
  });

  it('are not offered for a PO Talentia lets no one view here (approved, in the receipts list, without Visualiser)', async (t) => {
    const { service } = await connectedService(t, { receptionActions: 'receipt', orders: [{ numeroEngagement: '95950', statusEngagement: '2', montantEngage: 1000, montantReception: 0 }] });
    await service.refreshOrders();
    const approved = service.orders.find((o) => o.number === '95950' && o.source === 'reception');
    assert.equal((await service.openAttachments(approved)).available, false);
  });

  it('compare file names as Talentia may store them', () => {
    assert.ok(sameFileName('Devis été.pdf', 'Devis e\u0301te\u0301.pdf'), 'composed or decomposed accents');
    assert.ok(sameFileName('Ã\u0089tÃ©.png', 'Été.png'), 'UTF-8 read as Latin-1');
    assert.ok(sameFileName('Ã‰tÃ©.png', 'Été.png'), 'UTF-8 read as Windows-1252');
    assert.ok(sameFileName('Facture à payer.pdf', 'facture a payer.pdf'), 'not taken for UTF-8 read wrongly');
    assert.ok(sameFileName('C:\\fakepath\\Quote (1).PDF', 'quote_1.pdf'));
    assert.ok(!sameFileName('Quote.pdf', 'Quote.png'));
    assert.ok(!sameFileName('', ''));
    assert.ok(similarFileName('_t_.png', 'Été.png') && similarFileName('R?sum?.pdf', 'Résumé.pdf') && similarFileName('Rsum.pdf', 'Résumé.pdf'), 'characters not stored');
    assert.ok(!similarFileName('_t_.pdf', 'Été.png'), 'another extension');
    assert.ok(!similarFileName('Other.png', 'Été.png') && !similarFileName('Quote2.pdf', 'Quote.pdf'));
  });

  it('a file is an attachment of its exact size and of its name, or one Talentia could have made of it', () => {
    const f = { name: 'Été.png', size: 800 };
    assert.equal(matchingAttachment(f, [{ id: '1', name: 'Other.png', size: 800 }, { id: '2', name: 'Ete.png', size: 800 }])?.id, '2');
    assert.equal(matchingAttachment(f, [{ id: '3', name: '_t_.png', size: 800 }])?.id, '3');
    assert.equal(matchingAttachment(f, [{ id: '4', name: 'Été.png', size: 801 }]), null, 'not its size');
    assert.equal(matchingAttachment(f, [{ id: '5', name: 'Quote.pdf', size: 800 }]), null, 'only its size');
  });
});

describe('multi-line purchase orders', () => {
  const baseLine = { category: { code: 'HONORAIRE' }, subcategory: { code: 'HONO_IT' }, item: { code: 'TEST-CATEGORY' }, unit: { code: 'J' } };
  const threeLines = () => testDraft({ lines: [
    { ...baseLine, description: 'Line A', quantity: 10, unitPrice: 700 },
    { ...baseLine, description: 'Line B', quantity: 2.5, unitPrice: 1000 },
    { ...baseLine, description: 'Line C', quantity: 1, unitPrice: 99.99 },
  ] });
  const lineOps = (mock) => requestsTo(mock, 'ligneEng/updates').flatMap((r) => JSON.parse(r.body).operations);

  it('adds each line with the grid action, enters it on its own row and verifies the total', async (t) => {
    const { mock, service } = await connectedService(t);
    const journal = testJournal();
    const result = await submitPurchaseOrder({ service, draft: threeLines(), journal });
    assert.equal(result.order.amount, 9599.99);
    const order = orderNumbered(mock, result.poNumber);
    assert.deepEqual(order.lines.map((l) => [l.libelle, Number(l.montantHT)]), [['Line A', 7000], ['Line B', 2500], ['Line C', 99.99]]);
    const ops = lineOps(mock);
    const adds = ops.filter((o) => o.type === 'action');
    assert.deepEqual(adds.map((o) => [o.params.__action, o.params.__rowIndex, o.params.libelle]), [['create_with_default', 0, 'Line A'], ['create_with_default', 1, 'Line B']]);
    const rowsOf = (field) => ops.filter((o) => o.type === 'change' && o.params.__fieldName === field).map((o) => o.params.__rowIndex);
    assert.deepEqual(rowsOf('fkCategorie'), [0, 1, 2]);
    assert.deepEqual(rowsOf('prixUnitaire'), [0, 1, 2]);
    const final = ops.filter((o) => o.type === 'update' && !('uid' in o.params)).at(-1);
    assert.equal(final.params.__rowIndex, 2);
    assert.deepEqual(journal.entries.filter((e) => e.linesEntered).map((e) => [e.linesEntered, e.enteredCents]), [[1, 700000], [2, 950000], [3, 959999]]);
    assert.deepEqual(journal.entries.filter((e) => 'expectedCents' in e).map((e) => e.expectedCents), [959999, 959999], 'the whole PO amount, never a partial one');
  });

  const byYear = () => {
    const d = threeLines();
    d.linesSplit = 'year';
    d.lines = withBudgetYears(d.lines, '2026');
    return d;
  };

  it('gives each line its external reference: its budget year before Talentia\'s name for the item, or the line\'s own name', async (t) => {
    const { mock, service } = await connectedService(t);
    const years = byYear();
    years.lines[1].reference = 'Licenses SAP';
    const result = await submitPurchaseOrder({ service, draft: years, journal: testJournal() });
    assert.deepEqual(orderNumbered(mock, result.poNumber).lines.map((l) => l.referenceExterne),
      ['2026 - Prestations informatiques', '2027 - Licenses SAP', '2028 - Prestations informatiques']);
    // Several resources: no year, Talentia's name or the line's own.
    const people = threeLines();
    people.linesSplit = 'resource';
    people.lines[0].reference = 'Data Engineer - A. MARTIN';
    const second = await submitPurchaseOrder({ service, draft: people, journal: testJournal() });
    assert.deepEqual(orderNumbered(mock, second.poNumber).lines.map((l) => l.referenceExterne), ['Data Engineer - A. MARTIN', 'Prestations informatiques', 'Prestations informatiques']);
    // One line: Talentia's own, untouched.
    const single = await submitPurchaseOrder({ service, draft: testDraft({ description: 'TEST-002 - One line' }), journal: testJournal() });
    assert.deepEqual(orderNumbered(mock, single.poNumber).lines.map((l) => l.referenceExterne), ['Prestations informatiques']);
  });

  it('stops before validating when Talentia does not keep an external reference', async (t) => {
    const { mock, service } = await connectedService(t, { referenceKept: false });
    const err = await rejection(submitPurchaseOrder({ service, draft: byYear(), journal: testJournal() }));
    assert.match(err.message, /Line 1: Talentia did not keep the external reference \(Prestations informatiques instead of 2026 - Prestations informatiques\)/);
    assert.equal(err.field, 'lines.0.reference');
    assert.equal(requestsTo(mock, 'table.action').filter((r) => /validEng/.test(r.body || '')).length, 0, 'never validated');
  });

  it('stops without touching any row when the reload renumbers the lines', async (t) => {
    const { mock, service } = await connectedService(t, { addLine: 'renumber' });
    const err = await rejection(submitPurchaseOrder({ service, draft: threeLines(), journal: testJournal() }));
    assert.match(err.message, /did not add line 2/);
    const afterAdd = lineOps(mock).slice(lineOps(mock).findIndex((o) => o.type === 'action') + 1);
    assert.deepEqual(afterAdd, [], 'no operation after the line was added');
    assert.equal(requestsTo(mock, 'table.action').filter((r) => /validEng/.test(r.body || '')).length, 0);
  });

  it('stops before validating when Talentia does not add a line, and says which PO is left', async (t) => {
    const { mock, service } = await connectedService(t, { addLine: 'fail' });
    const journal = testJournal();
    const err = await rejection(submitPurchaseOrder({ service, draft: threeLines(), journal }));
    assert.match(err.message, /did not add line 2: PO 95962 has 1 line\(s\) and was not validated/);
    assert.equal(err.poNumber, '95962');
    // "Check status" later must compare Talentia's PO with the whole draft, not with the lines entered so far.
    const j = Object.assign({}, ...journal.entries);
    assert.deepEqual([j.expectedCents, j.enteredCents, j.linesEntered], [959999, 700000, 1]);
    assert.equal(assessOrder({ status: '8', amount: 7000 }, expectedCentsOf(j)).reason, 'amount_mismatch');
    assert.deepEqual(pick(journal.entries.at(-1), ['phase', 'reason']), { phase: Phase.NEEDS_ATTENTION, reason: 'after_header' });
    assert.equal(requestsTo(mock, 'table.action').filter((r) => /validEng/.test(r.body || '')).length, 0, 'never validated');
    assert.equal(orderNumbered(mock, '95962').raw.statusEngagement, '0');
  });
});

describe('never follows anything but the read-only view, never leaves Talentia', () => {
  it('accepts only the exact view page of this PO in this session as a row action, and builds its path itself', () => {
    const ok = '/engagement/enggestion/engagement/enggestion/engEngagementLigne/initSaisie.action?id=1&sessionId=0.1&operation=view&INIT_ENG_TRAVAIL=INIT_ENG_TRAVAIL';
    const of = { id: '1', sid: '0.1' };
    assert.equal(viewActionPath({ url: ok }, of), `/talentiafinance${ok}`);
    for (const url of [
      ok.replace('operation=view', 'operation=create'), `${ok.split('?')[0]}?id=1&x=operation=view`,
      '/engagement/enggestion/engagement/enggestion/engEngagementReception/initSaisie.action?id=1&operation=view',
      `https://evil.example${ok}`, `//evil.example${ok}`, ok.replace('/engEngagementLigne/', '/engEngagementLigne/../engEngagementReception/'),
      ok.replace('id=1', 'id=2'), ok.replace('sessionId=0.1', 'sessionId=0.2'), `${ok}&next=/x`, `${ok}&id=1`,
    ]) assert.equal(viewActionPath({ url }, of), null, url);
  });

  it('opens only the captured attachments page of this PO, found from the view\'s own button', () => {
    const page = '/talentiafinance/engagement/enggestion/engagement/enggestion/visualisationEngagement/piecesJointes.action';
    const ok = `${page}?entityName=EngEngagementEnteteTravail&id=7&sessionId=0.1&TEMP_ATTACHMENT=false&push=true`;
    const of = { id: '7', sid: '0.1' };
    assert.equal(attachmentsPagePath(ok, of), ok);
    assert.equal(attachmentsPagePath(ok.replace('&push=true', ''), of), ok);
    for (const found of [ok.replace('id=7', 'id=8'), ok.replace('sessionId=0.1', 'sessionId=0.2'), ok.replace('EnteteTravail', 'Ligne'),
      `${ok}&next=/x`, `${ok}&id=7`, ok.replace(page, '/talentiafinance/evil/doIt.action'), `https://evil.example${ok}`, `//evil.example${ok}`, null]) {
      assert.equal(attachmentsPagePath(found, of), null, found);
    }
    // A look-alike in a field someone typed (a description) is not the view's button.
    const html = `<input value="'${page}?entityName=EngEngagementEnteteTravail&id=7&sessionId=0.1&x=/evil'"> <a onclick="window.location='${ok}'">`;
    assert.deepEqual(extractAttachmentsPaths(html), [ok]);
  });

  it('follows the lines grid only to the captured table.action request, built from its own values', () => {
    const s = Object.assign(Object.create(EngdeSession.prototype), { sid: '0.1', csrf: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH' });
    const path = `${PATHS.tableAction}?sessionId=0.1`;
    const params = { sessionId: '0.1', __formName: 'submitForm', CSRFTOKEN: s.csrf, __formJveName: 'engEngagementLigneTravailForm', validEng: "Valider l'engagement" };
    const request = s.validationRequest(path, params);
    assert.equal(request.path, path);
    assert.deepEqual(request.form.map(([name]) => name), formNames(loadFixture('table-action.req.txt')), 'as captured, the form\'s four fields twice');
    const refused = (redirect, redirectParam) => {
      try {
        s.validationRequest(redirect, redirectParam);
        return 'sent';
      } catch (err) {
        return err.kind;
      }
    };
    for (const [redirect, redirectParam] of [
      ['/talentiafinance/evil.action?sessionId=0.1', params], [`https://evil.example${path}`, params], [`${path}&next=/x`, params],
      [path.replace('0.1', '0.2'), params], [path, { ...params, sessionId: '0.2' }], [path, { ...params, extra: '1' }],
      [path, { ...params, validEng: 'Supprimer' }], [path, { ...params, CSRFTOKEN: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ' }], [path, null], [path, []],
    ]) assert.equal(refused(redirect, redirectParam), ErrorKind.PROTOCOL, JSON.stringify([redirect, redirectParam]));
  });

  it('never follows a redirect answered to a POST: an unknown outcome for a write, a session to reconnect for a read', async () => {
    const asked = [];
    const http = createTransport({
      baseUrl: 'https://talentia.example',
      fetchImpl: async (url, init) => {
        asked.push([init.method, init.redirect]);
        return new Response(null, { status: 307, headers: { Location: 'https://evil.example/collect' } });
      },
    });
    const write = await rejection(http.request('/talentiafinance/x', { method: 'POST', form: { a: '1' }, write: true }));
    assert.deepEqual([write.kind, write.outcome, write.redirected], [ErrorKind.PROTOCOL, 'unknown', true]);
    const read = await rejection(http.request('/talentiafinance/y', { method: 'POST', json: {} }));
    assert.deepEqual([read.kind, read.redirected], [ErrorKind.SIGNED_OUT, true]);
    assert.deepEqual(asked, [['POST', 'manual'], ['POST', 'manual']], 'the browser is asked not to follow: the body goes nowhere else');
  });

  it('does not read the answer of another site a GET was sent on to', async () => {
    let read = false;
    const http = createTransport({
      baseUrl: 'https://talentia.example',
      fetchImpl: async () => ({
        url: 'https://login.example/authorize', status: 200, ok: true, redirected: true, type: 'basic', headers: new Headers(),
        text: async () => { read = true; return '<html>'; }, body: { cancel: async () => {} },
      }),
    });
    assert.equal((await rejection(http.request('/talentiafinance/'))).kind, ErrorKind.SIGNED_OUT);
    assert.equal(read, false);
  });

  it('refuses any request outside the Talentia host', async () => {
    const fetched = [];
    const origin = 'https://talentia.example';
    const http = createTransport({ baseUrl: origin, fetchImpl: async (url) => { fetched.push(url); return new Response(''); } });
    for (const path of ['https://evil.example/x', '//evil.example/x', 'http://talentia.example/x', 'https://talentia.example.evil.example/x']) {
      const err = await rejection(http.request(path));
      assert.equal(err.kind, ErrorKind.PROTOCOL, path);
    }
    assert.deepEqual(fetched, []);
    // Paths without a leading slash used to be glued to the origin (".evil.example/x" → another host): now a path on Talentia.
    await http.request('.evil.example/x');
    await http.request('talentiafinance/x');
    assert.deepEqual(fetched, [`${origin}/.evil.example/x`, `${origin}/talentiafinance/x`]);
  });

  it('never reads a file past its limit: refused from its declared length, or canceled as it streams', async () => {
    const origin = 'https://talentia.example';
    let cancelled = false;
    const respond = { declared: () => new Response(new Uint8Array(64), { headers: { 'content-length': '5000' } }),
      streamed: () => new Response(new ReadableStream({
        pull(c) { c.enqueue(new Uint8Array(40)); },
        cancel() { cancelled = true; },
      })),
      small: () => new Response(new Uint8Array(32), { headers: { 'content-type': 'application/zip' } }) };
    let next = 'declared';
    const http = createTransport({ baseUrl: origin, fetchImpl: async () => respond[next]() });
    const get = () => http.request('/talentiafinance/download', { binary: true, maxBytes: 100 });
    assert.equal((await rejection(get())).i18n.key, 'err.tooLarge');
    next = 'streamed';
    assert.equal((await rejection(get())).i18n.key, 'err.tooLarge');
    assert.equal(cancelled, true, 'the rest never read');
    next = 'small';
    assert.equal((await get()).blob.size, 32);
  });

  it('finds no "created" PO when the lists read before the send were partial', () => {
    const orders = [{ id: '9', number: '95999', source: 'entry', requester: 'jdoe', supplierCode: 'F1', description: 'Same' }];
    const journal = { maxIdBefore: 5, maxNumberBefore: 95000, requester: 'jdoe', draft: { supplier: { code: 'F1' }, description: 'Same' } };
    assert.deepEqual(createdOrderCandidates(orders, journal).map((o) => o.number), ['95999']);
    assert.deepEqual(createdOrderCandidates(orders, { ...journal, listCompleteBefore: false }), []);
  });
});

describe('PO details (read-only)', () => {
  const twoLines = [{ libelle: 'Part A', quantite: 2, prixUnitaire: 500, montantHT: 1000 }, { libelle: 'Part B', quantite: 1, prixUnitaire: 100, montantHT: 100 }];

  it('reads the lines of a PO that is not approved yet through its view', async (t) => {
    const { service } = await connectedService(t);
    const po = service.orders.find((o) => o.number === '90100');
    const { fn, lines } = await service.orderLines(po);
    assert.equal(fn, 'ENGDE');
    assert.deepEqual(lines.map((l) => [l.item, l.quantity, l.unit, l.unitPrice, l.amount]), [['TEST-CATEGORY', 27, 'J', 720, 19440]]);
  });

  it('never follows a receipt action to show a PO: without a view (never observed), an approved PO has no lines; a copy reads them from its receipt page, entering nothing', async (t) => {
    const { mock, service } = await connectedService(t, { receptionActions: 'receipt', orders: [approved({ numeroEngagement: '95950', montantEngage: 1100, lines: twoLines })] });
    const po = service.orders.find((o) => o.number === '95950');
    const { fn, lines, offered } = await service.orderLines(po);
    assert.deepEqual([fn, lines, offered], ['ENRDE', null, ['Révision', 'Pièces jointes', 'Textes', 'Réception avec blocage', 'Réception partielle', 'Réception totale']]);
    assert.equal(requestsTo(mock, 'FROM_MENU_RECEPTION').length + requestsTo(mock, 'receptionAnnulation').length, 0, 'no receipt page opened');
    // A copy the user asked for (New PO from this one, Renew, Like last time): its receipt page, left as opened.
    const details = await service.orderDetails(po);
    assert.equal(details.headerOnly, undefined);
    assert.deepEqual(details.lines.map((l) => [l.description, l.quantity, l.unitPrice]), [['Part A', 2, 500], ['Part B', 1, 100]]);
    assert.deepEqual(requestsTo(mock, 'FROM_MENU_RECEPTION').map((r) => /FROM_MENU_RECEPTION_PARTIELLE=true/.test(r.path)), [true], 'one partial receipt page');
    assert.equal(requestsTo(mock, 'receptionAnnulation').length + requestsTo(mock, 'tableENRDE').length + requestsTo(mock, 'ligneEng/updates').length, 0, 'nothing entered, nothing saved');
  });

  it('reads an approved PO through the view ENRDE offers (Visualiser, as observed), and copies all its lines, never opening its receipt page', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [approved({ numeroEngagement: '95950', montantEngage: 1100, lines: twoLines })] });
    const po = service.orders.find((o) => o.number === '95950');
    const { lines } = await service.orderLines(po);
    assert.deepEqual(lines.map((l) => [l.description, l.amount]), [['Part A', 1000], ['Part B', 100]]);
    const details = await service.orderDetails(po);
    assert.deepEqual(details.lines.map((l) => [l.description, l.quantity, l.unitPrice]), [['Part A', 2, 500], ['Part B', 1, 100]]);
    assert.equal(requestsTo(mock, 'FROM_MENU_RECEPTION').length, 0, 'the view, read-only, not the receipt page');
  });

  it('copies the first 20 lines of a longer PO and records what was left out', async (t) => {
    const many = Array.from({ length: 25 }, (_, i) => ({ libelle: `Part ${i + 1}`, quantite: 1, prixUnitaire: 10, montantHT: 10 }));
    const { service } = await connectedService(t, { receptionActions: 'view', orders: [approved({ numeroEngagement: '95950', montantEngage: 250, lines: many })] });
    const po = service.orders.find((o) => o.number === '95950');
    const details = await service.orderDetails(po);
    assert.deepEqual([details.lineCount, details.lines.length, details.truncated], [25, 20, true]);
    const draft = cloneAsNewDraft(details, { copiedFrom: copiedFromOrder(po, details) });
    const { basis, ...from } = draft.copiedFrom;
    assert.deepEqual(from, { kind: 'talentia', label: 'PO 95950', from: { company: '999001', number: '95950' }, truncated: { total: 25, kept: 20 } });
    assert.equal(basis.lines.length, 20, 'what it was, for its review (1.70)');
    assert.equal(draft.lines.at(-1).description, 'Part 20');
  });

  it('takes live line lists from the user\'s approved PO when no PO of the nature awaits approval', async (t) => {
    const orders = [approved({ numeroEngagement: '95950', montantEngage: 1100, lines: twoLines }), approved({ numeroEngagement: '95951', createdBy: 'ASMITH', fkDemandeur: 'asmith', montantEngage: 50 })];
    const withView = await connectedService(t, { receptionActions: 'view', orders });
    const lines = await withView.service.ensureLineLookups('AUTRE');
    assert.equal(lines.sample, '95950');
    assert.equal((await withView.service.searchCategories('AUTRE', '')).unavailable, undefined);
    const receiptOnly = await connectedService(t, { receptionActions: 'receipt', orders });
    assert.equal((await receiptOnly.service.ensureLineLookups('AUTRE')).reason, 'no_sample');
  });

  it('views one of the user\'s own POs for line lookups, a colleague\'s only without one, the next one when a view is refused (1.64.4)', async (t) => {
    const awaiting = (fields) => ({ statusEngagement: '8', fkNature: 'AUTRE', ...fields });
    const mine = { createdBy: 'JDOE', fkDemandeur: 'jdoe' };
    const theirs = { createdBy: 'ASMITH', fkDemandeur: 'asmith' };
    const { mock, service } = await connectedService(t, { orders: [awaiting({ numeroEngagement: '95966', ...mine }), awaiting({ numeroEngagement: '95962', ...mine }), awaiting({ numeroEngagement: '95963', ...theirs })] });
    assert.equal((await service.ensureLineLookups('AUTRE')).sample, '95962', 'the user\'s newest, not a colleague\'s newer one');
    const viewed = () => requestsTo(mock, 'initSaisie.action').map((r) => new URL(r.path, mock.url).searchParams.get('id'));
    assert.deepEqual(viewed(), [orderNumbered(mock, '95962').raw.id]);
    // Its view refused (an error, here in a new window): the user's next one.
    const real = EngdeSession.prototype.openView;
    t.after(() => { EngdeSession.prototype.openView = real; });
    EngdeSession.prototype.openView = async function (order) {
      if (order.number === '95962') throw new TalentiaError(ErrorKind.SERVER, 'refused', { status: 500 });
      return real.call(this, order);
    };
    service.lines = null;
    assert.equal((await service.ensureLineLookups('AUTRE')).sample, '95966');
    EngdeSession.prototype.openView = real;
    // None of the user's: a colleague's.
    const other = await connectedService(t, { orders: [awaiting({ numeroEngagement: '95963', ...theirs })] });
    assert.equal((await other.service.ensureLineLookups('AUTRE')).sample, '95963');
  });
});

describe('one Talentia window per session', () => {
  it('keeps the new-PO form usable after list refreshes, line lookups and a send', async (t) => {
    const { mock, service } = await connectedService(t);
    await service.refreshOrders();
    await service.ensureLineLookups('AUTRE');
    await submitPurchaseOrder({ service, draft: testDraft(), journal: testJournal() });
    const windowOf = (s) => s.sid.split('.')[0];
    const sessions = [service.header, service.listSession, service.receptionSession, service.lines.session];
    assert.equal(new Set(sessions.map(windowOf)).size, sessions.length, sessions.map((s) => s.sid).join(' '));
    const from = mock.state.requests.length;
    const { total } = await service.header.consult(service.header.headerForm, 'fkFournisseur', 'NORTH', { params: { fkTypeTiers: '' } });
    assert.ok(total > 0);
    assert.deepEqual(mock.state.requests.slice(from).map((r) => r.status), [200], 'no 500 and no re-rendered form');
  });
});

describe('JSP callbacks name their function session', () => {
  it('sends ?sessionId= on every *.jsp callback, like the captured UI', async (t) => {
    const { mock, service } = await connectedService(t);
    await service.departmentDetails('TEST-ENTITY');
    await service.natureDetails('AUTRE');
    await service.supplierDetails('SUP-TEST-1');
    const jsp = mock.state.requests.filter((r) => /\.jsp(\?|$)/.test(r.path) && r.path.includes('/engEngagementEntete/'));
    assert.ok(jsp.length >= 4);
    for (const r of jsp) assert.match(r.path, /\?sessionId=\d+\.\d+$/, r.path);
  });

  it('fails with the Talentia 500 page when a callback omits sessionId, as production does', async (t) => {
    const { service } = await connectedService(t);
    const res = await service.header.ajax(PATHS.onLoad, { method: 'POST', form: [['codeAdresseValue', '']], accept: 'xml', label: 'no sessionId' });
    assert.equal(res.status, 500);
    assert.throws(() => service.header.check(res, 'new PO defaults'), /HTTP 500\): Erreur interne serveur/);
  });
});

describe('lookup date parameters', () => {
  it('fills the supplier lookup dates from the form PO date when the caller gives none', async (t) => {
    const { mock, service } = await connectedService(t);
    const { total } = await service.header.consult(service.header.headerForm, 'fkFournisseur', 'NORTH', { params: { fkTypeTiers: '' } });
    assert.ok(total > 0);
    const body = JSON.parse(requestsTo(mock, 'consultation/all').at(-1).body);
    const poDate = isoToFr(todayIso()).split('/').reverse().join('-');
    assert.equal(body.dateDebut.value, poDate);
    assert.equal(body.dateFin.value, poDate);
  });
});

describe('mock: CSRF protection', () => {
  async function openFunction(mock) {
    const base = `${mock.url}/talentiafinance`;
    const shell = await fetch(`${base}/`);
    await shell.text();
    const windowId = new URL(shell.url).searchParams.get('sessionId');
    const page = await fetch(`${base}/dashboardFunction.action?function=ENGDE&sessionId=${windowId}`);
    return { base, sid: new URL(page.url).searchParams.get('sessionId'), token: extractCsrf(await page.text()) };
  }

  it('redirects an AJAX call with a wrong token to the 403 page and rotates the token', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true });
    const { base, sid, token } = await openFunction(mock);
    await (await fetch(`${base}/engagement/enggestion/control.action?path=engEngagementEntete/create&init=true&sessionId=${sid}&push=true`)).text();
    const lookup = async (csrf) => {
      const res = await fetch(`${base}/services/private/api/dropdowns?sessionId=${sid}`, {
        method: 'POST', redirect: 'manual', body: loadFixture('dropdown-nature.req.json'),
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', CSRFTOKEN: csrf },
      });
      await res.text();
      return res;
    };
    assert.equal((await lookup(token)).status, 200);
    const refused = await lookup('ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    assert.equal(refused.status, 302);
    assert.equal(refused.headers.get('location'), '/talentiafinance//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp');
    const errorPage = await (await fetch(new URL(refused.headers.get('location'), mock.url))).text();
    assert.match(errorPage, /Erreur 403/);
    const rotated = extractCsrf(errorPage);
    assert.notEqual(rotated, token);
    assert.equal((await lookup(rotated)).status, 200);
    assert.equal((await lookup(token)).status, 302, 'the previous token is refused');
  });

  it('requires the CSRFTOKEN field on form posts', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true });
    const { base, sid, token } = await openFunction(mock);
    const post = async (form) => {
      const res = await fetch(`${base}/engagement/enggestion/engagement/enggestion/engEngagementEntete/criteresENGDE.action?method=defaultAction&sessionId=${sid}`, {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
      });
      await res.text();
      return res;
    };
    assert.equal((await post({ validate: 'Valider', sessionId: sid, fkSociete1: '999001' })).status, 302);
    const rotated = extractCsrf(await (await fetch(`${base}//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp`)).text());
    assert.notEqual(rotated, token);
    assert.equal((await post({ validate: 'Valider', sessionId: sid, CSRFTOKEN: rotated, fkSociete1: '999001' })).status, 200);
  });
});

describe('mock: captured formats', () => {
  const api = async (mock, session, path, body) => {
    const res = await fetch(`${mock.url}/talentiafinance/services/private/api/${path}?sessionId=${session.sid}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', CSRFTOKEN: session.csrf },
    });
    return res.text();
  };

  it('lists the seed PO and reads its line byte for byte as captured', async (t) => {
    const { mock, service } = await connectedService(t);
    const { session } = await service.ensureLineLookups('AUTRE');
    assert.equal(await api(mock, session, 'listviews/finance/functions/ENVDE', loadJsonFixture('listviews.req.json', { SID: session.sid })),
      loadFixture('list-one.tswe', { TODAY_ISO: todayIso() }));
    assert.equal(await api(mock, session, 'table/engde/ligneEng/read', loadJsonFixture('lines-read.req.json', { SID: session.sid })),
      loadFixture('lines-read-view.tswe', { TODAY_ISO: todayIso() }));
  });

  it('accepts the captured header form and reads the new line with the captured elisions', async (t) => {
    const { mock, service } = await connectedService(t);
    const session = await EngdeSession.open(service.client);
    await session.selectCompany('999001');
    await session.openCreateForm();
    const captured = loadFixture('createEntete.req.txt', { SID: session.sid, CSRF: session.csrf }).replaceAll('20%2F11%2F2026', encodeURIComponent(isoToFr(todayIso())));
    assert.deepEqual(await session.createHeader([...new URLSearchParams(captured)]), { poNumber: '95962' });
    const anyGridId = (text) => text.replace(/^(\{.*?"rows":\[\["\d+",")[0-9a-f-]{36}"/, '$1GRID"');
    assert.equal(anyGridId(await api(mock, session, 'table/engde/ligneEng/read', loadJsonFixture('lines-read.req.json', { SID: session.sid }))),
      anyGridId(loadFixture('lines-read-new.tswe', { ID_TEMP: '103478', TODAY_ISO: todayIso() })));
  });
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const refusing = () => async () => { throw new TalentiaError(ErrorKind.SERVER, 'refused', { status: 500 }); };

describe('answers that hold what users typed (1.64.1)', () => {
  it('connects, lists and sends POs whose texts read like Talentia\'s error page ("erreur 404 : …")', async (t) => {
    const { service } = await connectedService(t, { orders: [
      { numeroEngagement: '90100', libelle: 'Maintenance - erreur 404 : lien facture', statusEngagement: '8' },
      approved({ numeroEngagement: '95950', libelle: 'Etat HTTP 500 - Erreur 500 : rapport', montantEngage: 100 }),
    ] });
    assert.equal(service.state.status, 'connected');
    assert.deepEqual(service.orders.map((o) => o.number).sort(), ['90100', '95950']);
    assert.equal(service.receptionListOk, true);
    const draft = testDraft({ description: 'TEST-002 - erreur 404 : lien facture' });
    draft.lines[0].description = 'Reprise erreur 500 : migration';
    const result = await submitPurchaseOrder({ service, draft, journal: testJournal() });
    assert.equal(result.order?.status, '8');
  });
});

describe('the lists read again (refreshOrders, 1.64.1)', () => {
  it('applies nothing of a read begun before connecting to another company: that connection\'s lists and flags stay', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [
      { numeroEngagement: '90100', fkSociete: '999001', statusEngagement: '8' }, approved({ numeroEngagement: '90101', fkSociete: '999001' }),
      { numeroEngagement: '90200', fkSociete: '999002', statusEngagement: '8' }, approved({ numeroEngagement: '90201', fkSociete: '999002' }),
    ] });
    mock.setScenario({ receptionListDelayMs: 300 });
    const told = [];
    service.addEventListener('orders', () => told.push(service.orders.map((o) => o.number)));
    const refresh = service.refreshOrders();
    await sleep(100);
    // That company only (1.71: the companies listed are those chosen, with the one connected to).
    service.wantedCompanies = ['999002'];
    assert.equal((await service.connect({ company: '999002' })).status, 'connected');
    assert.deepEqual((await refresh).map((o) => o.number).sort(), ['90100', '90101'], 'what it read, to its caller only');
    // That connection's lists only (its approved POs read already or still on their way: 1.68, a list read meanwhile in
    // another window is read again).
    assert.equal(service.company, '999002');
    assert.ok(service.orders.some((o) => o.number === '90200') && service.orders.every((o) => o.number.startsWith('902')));
    await service.receptionLoad;
    assert.deepEqual(service.orders.map((o) => o.number).sort(), ['90200', '90201']);
    assert.ok(told.flat().every((n) => n.startsWith('902')), JSON.stringify(told));
  });

  it('a window opened while the entry list is read (its full list read meanwhile) never empties it: read again (1.68)', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [
      { numeroEngagement: '90100', fkSociete: '999001', statusEngagement: '8' }, approved({ numeroEngagement: '90101', fkSociete: '999001' }),
    ] });
    mock.setScenario({ windowRace: true });
    // Another window opened just after the entry list's criteria, while its list is read.
    const lists = () => mock.state.requests.filter((r) => /listviews\/finance\/functions\/ENVDE/.test(r.path)).length;
    const before = lists();
    const refresh = service.refreshOrders();
    while (lists() === before) await sleep(5);
    await service.openSession('ENRDE');
    const orders = await refresh;
    assert.ok(orders.some((o) => o.number === '90100'), 'the PO in approval still listed');
    assert.notEqual(service.ordersComplete, false);
  });

  it('one read at a time: calls made together share it, a call during a read gets one more read after it', async (t) => {
    const { mock, service } = await connectedService(t);
    const reads = () => requestsTo(mock, 'criteresENGDE.action').length;
    let from = reads();
    const together = [service.refreshOrders(), service.refreshOrders(), service.refreshOrders()];
    assert.ok(together.every((p) => p === together[0]));
    await Promise.all(together);
    assert.equal(reads() - from, 1);
    mock.setScenario({ receptionListDelayMs: 100 });
    from = reads();
    const first = service.refreshOrders();
    await sleep(30);
    const [second, third] = [service.refreshOrders(), service.refreshOrders()];
    assert.ok(second === third && second !== first);
    await Promise.all([first, second]);
    assert.equal(reads() - from, 2, 'one more, not one per call');
  });

  it('asks the window\'s read-only services at once when connecting, and reads the closed lists at once without "Tous"', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, latencyMs: 40 });
    const service = new TalentiaService({ baseUrl: mock.url });
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    const at = (re) => mock.state.requests.filter((r) => re.test(r.path)).map((r) => Date.parse(r.time));
    const asked = at(/services\/private\/(menu\/function|portal\/context)/);
    assert.equal(asked.length, 3);
    assert.ok(Math.max(...asked) - Math.min(...asked) < 40, `${Math.max(...asked) - Math.min(...asked)} ms apart`);
    // Read by itself once connected (1.66).
    await service.closedLoad;
    assert.deepEqual([at(/method=allAction/).length, at(/method=(receptAction|soldeAction)/).length], [1, 0], 'one list: "Tous" (1.65)');
    mock.setScenario({ allListBroken: true });
    await service.loadClosedOrders();
    const lists = at(/method=(receptAction|soldeAction)/);
    assert.equal(lists.length, 2);
    assert.ok(Math.abs(lists[1] - lists[0]) < 120, `${Math.abs(lists[1] - lists[0])} ms apart`);
  });
});

describe('Talentia\'s full list read after connecting (1.66)', () => {
  it('reads the approved POs first, then the full list by itself: once, a call meanwhile getting that read; its start and end told', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, receptionListDelayMs: 100, allListDelayMs: 150, orders: [
      approved({ numeroEngagement: '90101' }),
      approved({ numeroEngagement: '95521', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 11400, montantReception: 11400 }),
    ] });
    const service = new TalentiaService({ baseUrl: mock.url });
    let receiptsAt = 0;
    service.addEventListener('progress', (e) => { if (e.detail.task === 'reception' && e.detail.step === 'end') receiptsAt = Date.now(); });
    const told = [];
    service.addEventListener('closed-loading', (e) => told.push([e.detail.company, e.detail.loading, !!service.closedLoading]));
    assert.equal((await service.connect()).status, 'connected');
    assert.deepEqual([service.receptionLoading, service.closedPending, service.closedLoading], [true, true, null], 'to read after the approved POs');
    await service.receptionLoad;
    assert.deepEqual([service.receptionLoading, service.closedPending, service.orders.map((o) => o.number)], [false, false, ['90101']]);
    const reading = service.closedLoading;
    assert.ok(reading, 'begun as the approved POs were read');
    assert.equal(service.loadClosedOrders(), reading, 'a page asking meanwhile gets that read');
    await reading;
    await service.closedLoad;
    const pressed = mock.state.requests.filter((r) => /method=allAction/.test(r.path));
    assert.equal(pressed.length, 1);
    assert.ok(receiptsAt > 0 && Date.parse(pressed[0].time) >= receiptsAt, 'after the receipts list');
    assert.deepEqual([service.closedOrders.orders.map((o) => o.number), service.closedOrders.ok, service.closedLoading], [['95521'], true, null]);
    assert.deepEqual(told, [['999001', true, true], ['999001', false, false]]);
  });

  it('a list whose read began before a PO was read alone (just received or closed) does not undo it (1.98)', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, orders: [
      approved({ numeroEngagement: '90101', montantEngage: 1000, montantReception: 0 }), approved({ numeroEngagement: '90102' }),
    ] });
    const service = new TalentiaService({ baseUrl: mock.url });
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    const was = service.orders.find((o) => o.number === '90101');
    const full = { ...was, status: '3', raw: { ...was.raw, statusEngagement: '3', valueSatut: 'Réceptionné' } };
    const shown = () => [service.orders.map((o) => o.number).sort(), service.closedOrders.orders.map((o) => o.number)];
    // The mock's lists still show the PO as it was: what a read begun before the receipt gives.
    mock.setScenario({ latencyMs: 30 });
    const reads = [service.refreshOrders(), service.loadClosedOrders()];
    await new Promise((r) => { setTimeout(r, 45); });
    service.applyRow(full);
    await Promise.all(reads);
    assert.deepEqual(shown(), [['90102'], ['90101']], 'the row read meanwhile kept, in the list it belongs to now');
    await new Promise((r) => { setTimeout(r, 5); });
    await Promise.all([service.refreshOrders(), service.loadClosedOrders()]);
    assert.deepEqual(shown(), [['90101', '90102'], []], 'a read begun after it is believed');
  });

  it('read at once when a page asks before the approved POs are, not again after them; never without the receipts function', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, receptionListDelayMs: 150 });
    const service = new TalentiaService({ baseUrl: mock.url });
    assert.equal((await service.connect()).status, 'connected');
    const asked = service.loadClosedOrders();
    assert.equal(service.closedPending, true);
    await asked;
    await service.receptionLoad;
    await service.closedLoad;
    assert.equal(mock.state.requests.filter((r) => /method=allAction/.test(r.path)).length, 1);
    const without = new TalentiaService({ baseUrl: (await startMock(t, { autoSignedIn: true, receptionAccess: false })).url });
    assert.equal((await without.connect()).status, 'connected');
    await without.receptionLoad;
    assert.deepEqual([without.state.receptions, without.closedPending, without.closedLoad, without.closedLoading], [false, false, null, null]);
  });
});

describe('Talentia\'s full list after connecting, when wanted (1.66)', () => {
  it('reads it after the approved POs only when the app wants it (wantsFullList, at once or not); not read, the pages are told', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true });
    const service = new TalentiaService({ baseUrl: mock.url });
    const pressed = () => mock.state.requests.filter((r) => /method=allAction/.test(r.path)).length;
    const asked = [];
    service.wantsFullList = async (company) => {
      asked.push([company, service.receptionLoading, service.closedPending]);
      return false;
    };
    const told = [];
    service.addEventListener('closed-loading', (e) => told.push(e.detail));
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    assert.deepEqual([asked, pressed(), service.closedPending, told], [[['999001', false, true]], 0, false, [{ company: '999001', loading: false, skipped: true }]],
      'asked once the approved POs are read, still said on its way meanwhile');
    service.wantsFullList = () => true;
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    assert.deepEqual([pressed(), service.closedOrders?.ok], [1, true]);
    service.wantsFullList = () => { throw new Error('broken'); };
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    assert.equal(pressed(), 2, 'the app not answering: read, as before');
  });
});

describe('what a PO\'s page reads, kept for the page (1.66)', () => {
  it('keeps its lines, receipts, files and shared notes for the lists as read, forgotten at each read of the lists and as anything is written to the PO', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [
      approved({ numeroEngagement: '96301', montantEngage: 1000, texts: [{ name: 'Suivi', text: 'Phase 1', from: '2026-11-30', at: Date.UTC(2026, 10, 30) }] }),
    ] });
    const order = service.orders.find((o) => o.number === '96301');
    assert.equal(service.cachedDetail('lines', order), undefined);
    // Its receipts ("Révision") never open its view; its lines do, and the page knows it opened it (a read ahead may then).
    const views = () => mock.state.requests.filter((r) => r.path.includes('initSaisie')).length;
    const viewsBefore = views();
    const history = await service.orderHistory(order);
    assert.deepEqual([views() - viewsBefore, service.viewedOnce(order)], [0, false]);
    const lines = await service.orderLines(order);
    assert.deepEqual([views() - viewsBefore, service.viewedOnce(order)], [1, true]);
    const notes = await service.sharedNotes(order);
    assert.deepEqual(service.cachedDetail('lines', order), { fn: 'ENRDE', lines: lines.lines, offered: lines.offered, totalOffered: true, finalOffered: true, cancelOffered: lines.cancelOffered, fromReceipt: false }, 'without its window');
    assert.deepEqual([service.cachedDetail('history', order), service.cachedDetail('notes', order)], [history, notes]);
    assert.equal(service.cachedDetail('lines', { ...order, number: '96302', id: '9' }), undefined, 'another PO: none');
    // Written to: forgotten, and a read begun before the write ends is not kept either.
    const late = service.orderHistory(order);
    await service.saveSharedNote(order, { title: 'Next', text: 'Monday' });
    await late;
    assert.deepEqual(['lines', 'history', 'notes'].map((k) => service.cachedDetail(k, order)), [undefined, undefined, undefined]);
    await service.orderLines(order);
    assert.ok(service.cachedDetail('lines', order));
    await service.refreshOrders();
    assert.equal(service.cachedDetail('lines', service.orders.find((o) => o.number === '96301')), undefined, 'the lists read again');
  });
});

describe('a PO no list PO Boost holds shows (1.95, findOrder)', () => {
  // As its page knows it from PO Boost's own copy: its number and company, no id.
  const kept = (number) => ({ id: '', number, company: '999001', raw: {} });
  const full = approved({ numeroEngagement: '96321', montantEngage: 1000, statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: 1000 });

  it('is looked for in "Tous" and told alone while the full list was not read; null when no list holds it', async (t) => {
    const { service } = await connectedService(t, { orders: [full] });
    service.closedOrders = null;
    service.rowAfterTotal = async () => null;
    let told = null;
    service.addEventListener('closed-row', (e) => { told = e.detail; });
    const now = await service.findOrder(kept('96321'));
    assert.deepEqual([now.number, now.source, now.received > 0], ['96321', 'received', true]);
    assert.ok(now.id, 'its id, read');
    assert.equal(told, now, 'for the ledger');
    assert.equal(await service.findOrder(kept('99999')), null);
  });

  it('throws when a list could not be read: not "no list holds it"', async (t) => {
    const { service } = await connectedService(t, { orders: [full] });
    service.rowAfterTotal = async () => null;
    service.readModeList = async () => ({ orders: [], complete: false, ok: false, error: new TalentiaError(ErrorKind.NETWORK, 'TEST - no answer') });
    await assert.rejects(service.findOrder(kept('96321')), /TEST - no answer/);
  });
});

describe('a PO\'s page\'s Refresh (1.83, refreshOrder)', () => {
  it('forgets what was kept of the PO (a read under way is not kept either), reads it again and applies it to the lists', async (t) => {
    const { mock, service } = await connectedService(t, { orders: [approved({ numeroEngagement: '96311', libelle: 'TEST - before', montantEngage: 1000 })] });
    const order = service.orders.find((o) => o.number === '96311');
    await service.orderLines(order);
    assert.ok(service.cachedDetail('lines', order));
    const readBefore = service.orderReadAt(order);
    assert.ok(readBefore > 0, 'read with its list');
    orderNumbered(mock, '96311').raw.libelle = 'TEST - after';
    let told = 0;
    service.addEventListener('orders', () => { told += 1; });
    const late = service.orderHistory(order);
    const now = await service.refreshOrder(order);
    await late;
    assert.equal(now.description, 'TEST - after');
    assert.equal(service.orders.find((o) => o.number === '96311').description, 'TEST - after', 'its row in the lists');
    assert.deepEqual(['lines', 'history'].map((k) => service.cachedDetail(k, order)), [undefined, undefined]);
    assert.ok(told >= 1, 'the lists told');
    assert.ok(service.orderReadAt(order) >= readBefore);
  });

  it('waits for the lists\' read under way; a list not read is said, the PO no longer listed is null', async (t) => {
    const { service } = await connectedService(t, { orders: [approved({ numeroEngagement: '96312', montantEngage: 1000 })] });
    const order = service.orders.find((o) => o.number === '96312');
    let release;
    service.refreshTail = new Promise((resolve) => { release = resolve; });
    let reads = 0;
    const reread = service.rereadOrder.bind(service);
    service.rereadOrder = (...args) => { reads += 1; return reread(...args); };
    const read = service.refreshOrder(order);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(reads, 0, 'not beside the lists\' read');
    release();
    assert.equal((await read).number, '96312');
    service.rereadOrder = reread;
    // Neither list read: said, never null (null would say no list holds it).
    service.readReceptionList = async () => ({ orders: [], complete: false, ok: false, session: null, error: new Error('list down') });
    service.rowAfterTotal = async () => { throw new TalentiaError(ErrorKind.NETWORK, 'TEST - Talentia did not answer'); };
    await assert.rejects(service.refreshOrder(order), /did not answer/);
    assert.ok(service.orders.some((o) => o.number === '96312'), 'its row kept as it was');
    // Read, and no list holds it.
    service.rowAfterTotal = async () => null;
    assert.equal(await service.refreshOrder(order), null);
    // Without a connection: signed out.
    const alone = new TalentiaService({ baseUrl: 'http://127.0.0.1:9' });
    await assert.rejects(alone.refreshOrder(order), (err) => err.kind === ErrorKind.SIGNED_OUT);
  });

  it('says which POs are being written to (writingTo, \'writing\')', async (t) => {
    const { service } = await connectedService(t, { orders: [approved({ numeroEngagement: '96313', montantEngage: 1000 })] });
    const order = service.orders.find((o) => o.number === '96313');
    const told = [];
    service.addEventListener('writing', (e) => told.push(e.detail.running));
    assert.equal(service.writingTo(order), false);
    await service.writing(order, async () => { assert.equal(service.writingTo(order), true); });
    assert.equal(service.writingTo(order), false);
    assert.deepEqual(told, [true, false]);
    await assert.rejects(service.writing(order, async () => { throw new Error('TEST - refused'); }), /refused/);
    assert.equal(service.writingTo(order), false, 'a write that failed too');
  });
});

describe('the windows PO Boost keeps, refused as an old page\'s are (1.64.1)', () => {
  it('line lookups and the codes\' check: the PO view opened again in a new window', async (t) => {
    const { mock, service } = await connectedService(t);
    const kept = (await service.ensureLineLookups('AUTRE')).session;
    mock.setScenario({ consultation500Once: true });
    const categories = await service.searchCategories('AUTRE', '');
    assert.deepEqual([categories.items.some((c) => c.code === 'HONORAIRE'), categories.unavailable], [true, undefined]);
    assert.notEqual(service.lines.session, kept, 'a new window');
    mock.setScenario({ consultation500Once: true });
    const codes = await service.checkLineCodes(testDraft());
    assert.deepEqual([codes.live, codes.problems], [true, []]);
    service.lines.session.http.request = refusing();
    assert.ok((await service.listUnits('AUTRE')).items.some((u) => u.code === 'J'));
  });

  it('the new-PO form: rendered again in its window, then opened in a new one when the window itself is refused; the keep-alive too', async (t) => {
    const { service } = await connectedService(t);
    const old = service.header;
    old.http.request = refusing();
    assert.deepEqual((await service.searchDepartments('entity')).items.map((d) => d.code), ['TEST-ENTITY']);
    assert.notEqual(service.header, old);
    assert.equal(service.header.defaults.fkDemandeur, 'jdoe');
    const second = service.header;
    second.http.request = refusing();
    await service.keepAlive();
    assert.notEqual(service.header, second);
    assert.equal(service.state.status, 'connected');
  });

  it('one rendering of the form for every read refused meanwhile', async (t) => {
    const { mock, service } = await connectedService(t);
    const real = service.header.http.request.bind(service.header.http);
    let refusals = 2;
    service.header.http.request = async (path, opts = {}) => {
      if (refusals > 0 && /\.jsp$/.test(String(path))) {
        refusals -= 1;
        throw new TalentiaError(ErrorKind.SERVER, 'refused', { status: 500 });
      }
      return real(path, opts);
    };
    const from = mock.state.requests.length;
    const [supplier, department] = await Promise.all([service.supplierDetails('SUP-TEST-1'), service.departmentDetails('TEST-ENTITY')]);
    assert.deepEqual([supplier.code, department.axes.length > 0], ['SUP-TEST-1', true]);
    assert.equal(mock.state.requests.slice(from).filter((r) => decodeURIComponent(r.path).includes('path=engEngagementEntete/create')).length, 1);
  });

  it('line lists found without a PO to view are looked for again once a PO of that nature is sent', async (t) => {
    const { service } = await connectedService(t, { orders: [] });
    assert.equal((await service.ensureLineLookups('AUTRE')).reason, 'no_sample');
    const result = await submitPurchaseOrder({ service, draft: testDraft(), journal: testJournal(), lineCodesAcknowledged: true });
    assert.equal((await service.ensureLineLookups('AUTRE')).sample, result.poNumber);
  });

  it('opens the PO view once for lookups asked together', async (t) => {
    const { mock, service } = await connectedService(t);
    await Promise.all([service.searchCategories('AUTRE', ''), service.listUnits('AUTRE'), service.checkLineCodes(testDraft())]);
    assert.equal(requestsTo(mock, 'initSaisie.action').length, 1);
  });
});

describe('line codes and lists (1.64.1)', () => {
  it('checks each code once however many lines use it', async (t) => {
    const { mock, service } = await connectedService(t);
    await service.ensureLineLookups('AUTRE');
    const draft = testDraft();
    draft.lines = [draft.lines[0], { ...draft.lines[0] }, { ...draft.lines[0] }];
    const from = mock.state.requests.length;
    const codes = await service.checkLineCodes(draft);
    assert.deepEqual([codes.live, codes.problems, codes.labels.map((l) => l.item)], [true, [], Array(3).fill('Prestations informatiques')]);
    assert.equal(mock.state.requests.slice(from).filter((r) => r.path.includes('consultation/all')).length, 3);
  });

  it('writes a line list again only when it changed, or once a day; a lookup never waits for it', async (t) => {
    const saved = new Map();
    let writes = 0;
    let release;
    const lineCache = {
      get: async (k) => saved.get(k),
      set: (k, v) => {
        writes += 1;
        saved.set(k, v);
        return new Promise((resolve) => { release = resolve; });
      },
    };
    const mock = await startMock(t, { autoSignedIn: true });
    const service = new TalentiaService({ baseUrl: mock.url, lineCache });
    await service.connect();
    await service.ensureLineLookups('AUTRE');
    assert.notEqual(await Promise.race([service.searchCategories('AUTRE', ''), sleep(1000).then(() => 'waited')]), 'waited');
    await sleep(10);
    release();
    await service.searchCategories('AUTRE', '');
    await sleep(10);
    assert.equal(writes, 1, 'the same list, read again');
    const [key] = saved.keys();
    saved.set(key, { ...saved.get(key), at: new Date(Date.now() - 25 * 3600 * 1000).toISOString() });
    await service.searchCategories('AUTRE', '');
    await sleep(10);
    release();
    assert.equal(writes, 2, 'a day later');
  });
});

describe('whose session it is (1.100)', () => {
  const BEN = { id: 'BSAMPLE', name: 'SAMPLE Ben' };
  const order = (numeroEngagement) => ({ numeroEngagement, libelle: 'Test', raisonSocialeTiers: 'SUP-TEST-1', statusEngagement: '2', montantEngage: 700, montantReception: 0 });
  const isList = (url) => String(url).includes(PATHS.listView);
  const contexts = (mock) => mock.state.requests.filter((r) => /context/i.test(r.path)).length;
  const anotherPerson = (err) => err.otherPerson === true;
  async function owned(t, scenario = {}) {
    const mock = await startMock(t, { autoSignedIn: true, ...scenario });
    const w = { mock, mark: 'session-1', told: [], onSend: null };
    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl: (url, init) => { w.onSend?.(String(url)); return fetch(url, init); } });
    w.service = service;
    service.sessionMark = async () => w.mark;
    service.checkOwner = async (who) => { w.told.push(who); return who.userId.toLowerCase() === 'jdoe'; };
    assert.equal((await service.connect()).status, 'connected');
    await service.receptionLoad;
    await service.closedLoad;
    return w;
  }

  it('asked once for each session, never again in the same one; another person\'s answers are refused, nothing of theirs kept', async (t) => {
    const w = await owned(t);
    const { mock, service } = w;
    await service.refreshOrders();
    assert.deepEqual([w.told.length, w.told[0].allowed], [1, true]);
    const [asked, orders] = [contexts(mock), service.orders];
    w.mark = 'session-2';
    mock.setScenario({ person: BEN });
    await assert.rejects(service.refreshOrders(), (err) => err.otherPerson === true || err.details?.otherPerson === true || /Another person/.test(err.message));
    assert.deepEqual([w.told.at(-1).name, w.told.at(-1).allowed], ['SAMPLE Ben', null]);
    assert.equal(contexts(mock), asked + 1, 'asked once for the reads made together');
    assert.equal(service.orders, orders);
    // The owner again, in another session still.
    w.mark = 'session-3';
    mock.setScenario({ person: null });
    await service.refreshOrders();
    assert.equal(w.told.at(-1).userId.toLowerCase(), 'jdoe');
  });

  it('another person signed in at any request of a connection or of a read of the lists: nothing of theirs in the lists', async (t) => {
    // Switched as the request number `at` leaves. Whether there was one. `digest`: 'read'; 'none' when the session cannot
    // be told (no cookie to read); 'late' when it cannot as a list is answered, and can again right after.
    const switchedAt = async (at, digest) => {
      const mock = await startMock(t, { autoSignedIn: true, orders: [order('95990')] });
      let [mark, sent, unread] = ['session-1', 0, false];
      const service = new TalentiaService({
        baseUrl: mock.url,
        fetchImpl: async (url, init) => {
          sent += 1;
          if (sent === at) {
            mark = 'session-2';
            mock.expire('all');
            mock.setScenario({ person: BEN, orders: [order('95880')], autoSignedIn: true });
          }
          const res = await fetch(url, init);
          if (digest === 'late' && isList(url)) unread = true;
          return res;
        },
      });
      service.sessionMark = async () => {
        const none = digest === 'none' || unread;
        unread = false;
        return none ? null : mark;
      };
      service.checkOwner = async ({ userId }) => userId.toLowerCase() === 'jdoe';
      const seen = new Set();
      const look = () => [...service.orders, ...(service.closedOrders?.orders || [])].forEach((o) => seen.add(o.number));
      for (const type of ['orders', 'closed']) service.addEventListener(type, look);
      const lists = async () => {
        await service.receptionLoad;
        await service.closedLoad;
      };
      await service.connect();
      await lists();
      await service.refreshOrders().catch(() => {});
      await lists();
      await service.loadClosedOrders(service.companies).catch(() => {});
      look();
      assert.equal(seen.has('95880'), false, `switched at request ${at}, digest: ${digest}`);
      if (sent < at) assert.ok(seen.has('95990'), 'never switched: the owner\'s are read');
      return sent >= at;
    };
    for (const digest of ['read', 'none', 'late']) {
      let at = 1;
      while (await switchedAt(at, digest)) at += 1;
      assert.ok(at > 20, `${at - 1} requests`);
    }
  });

  it('the owner not confirmed after the approved POs were read in the background: that list is said not read', async (t) => {
    const w = await owned(t);
    const { service } = w;
    assert.equal(service.receptionListOk, true);
    w.mark = null;
    service.confirmRows = async () => { throw new TalentiaError(ErrorKind.TIMEOUT, 'slow'); };
    await service.loadReceptionOrders();
    assert.equal(service.receptionListOk, false);
  });

  it('the owner not confirmed after the full list was read: said failed, the rows read before stay, read again only when asked for 10 minutes', async (t) => {
    for (const readBefore of [true, false]) {
      const w = await owned(t);
      const { service } = w;
      // Read before, hours ago: due again by itself.
      service.closedOrders = readBefore ? { ...service.closedOrders, at: Date.now() - 7 * 3600e3 } : null;
      const before = service.closedOrders;
      w.mark = null;
      const confirm = service.confirmRows;
      service.confirmRows = async () => { throw new TalentiaError(ErrorKind.TIMEOUT, 'slow'); };
      // Begun in the background, followed by a Finance page.
      const run = service.loadClosedOrders();
      const followed = readFullList({ service });
      await assert.rejects(run, /slow/);
      assert.equal(await followed, false);
      assert.equal(service.closedOrders, before);
      assert.ok(fullListFailedAt(service) > 0);
      assert.equal(readFullList({ service }), null);
      service.confirmRows = confirm;
      await readFullList({ service }, { force: true });
      assert.deepEqual([fullListFailedAt(service), service.closedOrders.ok], [0, true]);
    }
  });

  it('Talentia is not asked again with a readable session; without one, once for the lists read together', async (t) => {
    const w = await owned(t, { orders: [order('95990')] });
    const { mock, service } = w;
    const asks = async (run) => {
      const before = contexts(mock);
      await run();
      return contexts(mock) - before;
    };
    await service.refreshOrders();
    assert.equal(await asks(async () => {
      await service.refreshOrders();
      await service.loadClosedOrders(service.companies);
      await service.loadReceptionOrders();
      await service.refreshOrder(service.orders[0]);
      await service.exportLists(service.companies);
    }), 0);
    w.mark = null;
    // Windows kept from before: only their rows are to be confirmed.
    assert.equal(await asks(() => service.refreshOrders()), 1);
    assert.equal(await asks(() => service.loadClosedOrders(service.companies)), 1);
    assert.equal(await asks(() => service.loadReceptionOrders()), 1);
  });

  it('no session digest: another person signed in as a PO is refreshed, nothing of their list is applied', async (t) => {
    const w = await owned(t, { orders: [order('95990')] });
    const { mock, service } = w;
    w.mark = null;
    w.onSend = (url) => {
      if (!isList(url)) return;
      w.onSend = null;
      mock.setScenario({ person: BEN });
      orderNumbered(mock, '95990').raw.montantEngage = 999;
    };
    await assert.rejects(service.refreshOrder(service.orders[0]), anotherPerson);
    assert.deepEqual(service.orders.map((o) => o.amount), [700]);
  });

  it('no session digest: another person signed in during the search for a duplicate, nothing is sent', async (t) => {
    const w = await owned(t);
    const before = w.mock.state.orders.length;
    let lists = 0;
    w.mark = null;
    // The second list read before sending, in a window already checked as opened.
    w.onSend = (url) => { if (isList(url) && ++lists === 2) w.mock.setScenario({ person: BEN }); };
    const journal = testJournal();
    // What the other person's list holds never reaches the search for a duplicate.
    let compared = false;
    await assert.rejects(submitPurchaseOrder({ service: w.service, draft: testDraft(), journal, onStep: () => {}, guard: () => { compared = true; } }), anotherPerson);
    assert.equal(compared, false);
    assert.equal(w.mock.state.orders.length, before);
    assert.equal(phases(journal).includes(Phase.HEADER_SENDING), false);
  });

  it('no session digest: another person signed in as a total receipt is checked, it is not known, never sent twice', async (t) => {
    const w = await owned(t, { orders: [order('95990')] });
    const { mock, service } = w;
    const [po] = service.orders;
    const entries = [];
    const journal = { start: (e) => entries.push(e.outcome), finish: (e) => entries.push(e.outcome) };
    let posted = false;
    w.mark = null;
    w.onSend = (url) => {
      if (url.includes(PATHS.totalReceipt)) posted = true;
      else if (posted && isList(url)) mock.setScenario({ person: BEN });
    };
    const result = await service.receiveAll(po, { expected: { ordered: 700, received: 0, left: 700 }, date: todayIso(), journal });
    assert.equal(result.outcome, 'unknown');
    assert.deepEqual(entries, ['sending', 'unknown']);
    assert.equal(requestsTo(mock, PATHS.totalReceipt).length, 1);
  });

  it('no session digest: another person signed in as the new-PO form opens, not connected, nothing of it is used', async (t) => {
    // Without the receipts function, no later list tells it.
    const mock = await startMock(t, { autoSignedIn: true, receptionAccess: false, orders: [order('95990')] });
    const service = new TalentiaService({
      baseUrl: mock.url,
      fetchImpl: (url, init) => {
        if (String(url).includes('control.action')) mock.setScenario({ person: BEN });
        return fetch(url, init);
      },
    });
    service.sessionMark = async () => null;
    service.checkOwner = async ({ userId }) => userId.toLowerCase() === 'jdoe';
    const statuses = [];
    service.addEventListener('state', () => statuses.push(service.state.status));
    const steps = [];
    service.addEventListener('progress', ({ detail }) => { if (detail.step === 'form') steps.push(detail.state); });
    assert.equal((await service.connect()).status, 'signed_out');
    assert.equal(statuses.includes('connected'), false);
    assert.equal(steps.includes('done'), false);
    assert.deepEqual([service.orders, service.header, service.state.requester || ''], [[], null, '']);
  });

  it('no session digest: who is signed in is asked once as it connects, after the form', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true, receptionAccess: false });
    const sent = [];
    const service = new TalentiaService({ baseUrl: mock.url, fetchImpl: (url, init) => { sent.push(String(url)); return fetch(url, init); } });
    service.sessionMark = async () => null;
    service.checkOwner = async () => true;
    assert.equal((await service.connect()).status, 'connected');
    const after = sent.slice(sent.findLastIndex(isList) + 1);
    assert.equal(after.filter((url) => /portal\/context/.test(url)).length, 1);
    assert.match(after.at(-1), /portal\/context/);
  });

  it('no session digest: who is signed in is asked once for a list read in batches, and for the two lists searched for a duplicate', async (t) => {
    const w = await owned(t, { orders: [order('95990')] });
    const { mock, service } = w;
    w.mark = null;
    const asked = [];
    // After each list's answer (the windows opened are asked about too).
    w.onSend = (url) => { if (isList(url) || /portal\/context/.test(url)) asked.push(isList(url) ? 'list' : 'who'); };
    const afterFirst = () => asked.splice(0).join(' ').replace(/^.*?list/, 'list');
    const many = Array.from({ length: 12 }, (_, i) => String(999001 + i));
    await service.readReceptionList(null, many, service.receptionSession);
    assert.match(afterFirst(), /^list( list)+ who$/);
    const journal = testJournal();
    await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal, guard: () => { throw new Error('stop here'); } }));
    // The second list's own window, asked about as it opens, then both lists.
    assert.equal(afterFirst(), 'list who list who');
    assert.equal(requestsTo(mock, 'createEntete').length, 0);
  });

  it('a failure of the full list stays until that read, or a later one, succeeds', async (t) => {
    const w = await owned(t);
    const { service } = w;
    service.closedOrders = null;
    const company = service.scope;
    const held = [];
    const read = service.readModeList.bind(service);
    service.readModeList = (...args) => new Promise((resolve, reject) => { held.push({ go: () => read(...args).then(resolve, reject), fail: () => reject(new TalentiaError(ErrorKind.TIMEOUT, 'slow')) }); });
    // The same companies' list begun twice: another company's read came between.
    const older = service.loadClosedOrders();
    const other = service.loadClosedOrders(['999002']).catch(() => {});
    const newer = service.loadClosedOrders();
    held[2].fail();
    await assert.rejects(newer, /slow/);
    const failedAt = fullListFailedAt(service);
    assert.ok(failedAt > 0);
    held[0].go();
    await older;
    assert.equal(fullListFailedAt(service), failedAt);
    held[1].go();
    await other;
    // A later one reads: over, and the failure of a read begun before it is no news.
    const before = service.loadClosedOrders();
    service.loadClosedOrders(['999002']).catch(() => {});
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    const last = service.loadClosedOrders();
    held[5].go();
    await last;
    assert.deepEqual([fullListFailedAt(service), service.closedOrders.company], [0, company]);
    held[3].fail();
    await assert.rejects(before, /slow/);
    assert.equal(fullListFailedAt(service), 0);
    held[4].go();
  });

  describe('before a write is sent (1.101.1)', () => {
    const isTotal = (url) => url.includes(PATHS.totalReceipt);
    const windowOf = (r) => new URLSearchParams(r.path.split('?')[1] || '').get('sessionId') || new URLSearchParams(r.body || '').get('sessionId');
    // A total receipt: one write. `hook(w)`: run as the write is about to leave (its journal entry made).
    async function total(t, mark, hook = () => {}) {
      const w = await owned(t, { orders: [order('95990')] });
      const { mock, service } = w;
      await service.refreshOrders();
      w.mark = mark;
      const entries = [];
      let asked = 0;
      const journal = { start: (e) => { entries.push(e.outcome); asked = contexts(mock); hook(w); }, finish: (e) => entries.push(e.outcome) };
      let atWrite = null;
      w.onSend = (url) => { if (isTotal(url)) atWrite = contexts(mock) - asked; };
      const run = service.receiveAll(service.orders[0], { expected: { ordered: 700, received: 0, left: 700 }, date: todayIso(), journal });
      const [result, err] = await run.then((r) => [r, null], (e) => [null, e]);
      return { w, mock, service, result, err, entries, atWrite, sent: requestsTo(mock, PATHS.totalReceipt) };
    }

    it('a session that can be told, unchanged: nothing more is asked', async (t) => {
      const r = await total(t, 'session-1');
      assert.deepEqual([r.result.outcome, r.sent.length, r.atWrite], ['received', 1, 0]);
    });

    it('no session digest, the same person: asked in the write\'s own window, sent once', async (t) => {
      const r = await total(t, null);
      assert.deepEqual([r.result.outcome, r.sent.length, r.atWrite], ['received', 1, 1]);
      const all = r.mock.state.requests;
      const question = all[all.indexOf(r.sent[0]) - 1];
      assert.match(question.path, /portal\/context/);
      assert.ok(windowOf(question));
      // The function runs in the window's first frame: "4.1" in window "4".
      assert.equal(windowOf(r.sent[0]), `${windowOf(question)}.1`);
    });

    it('no session digest, another person: not sent, nothing booked', async (t) => {
      const r = await total(t, null, (w) => w.mock.setScenario({ person: BEN }));
      assert.deepEqual([r.err?.notSent, r.err?.otherPerson, r.sent.length, r.entries], [true, true, 0, ['sending', 'notBooked']]);
    });

    it('no session digest, the question not answered in time: not sent, never said as another person', async (t) => {
      const r = await total(t, null, (w) => {
        w.onSend = (url) => { if (/portal\/context/.test(url)) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
      });
      assert.deepEqual([r.err?.notSent, r.err?.kind, r.err?.otherPerson, r.sent.length, r.entries], [true, ErrorKind.TIMEOUT, undefined, 0, ['sending', 'notBooked']]);
      assert.equal(r.service.state.status, 'connected');
    });

    it('no session digest, another person or no answer once the PO exists: to check in Talentia, no later write sent', async (t) => {
      for (const at of [Phase.HEADER_CREATED, Phase.VALIDATION_SENDING]) {
        for (const why of ['person', 'timeout']) {
          const w = await owned(t);
          const { mock, service } = w;
          w.mark = null;
          const journal = testJournal();
          const update = journal.update;
          let since = null;
          journal.update = function note(patch) {
            if (patch.phase === at) {
              since = mock.state.requests.length;
              if (why === 'person') mock.setScenario({ person: BEN });
              else w.onSend = (url) => { if (/portal\/context/.test(url)) throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
            }
            return update.call(this, patch);
          };
          const err = await rejection(submitPurchaseOrder({ service, draft: testDraft(), journal }));
          assert.equal(err.poNumber, '95962', `${at}, ${why}`);
          assert.equal(!!err.otherPerson, why === 'person');
          assert.equal(journal.entries.at(-1).phase, Phase.NEEDS_ATTENTION);
          assert.equal(requestsTo(mock, 'createEntete').length, 1);
          assert.equal(orderNumbered(mock, '95962').raw.statusEngagement, '0');
          const later = mock.state.requests.slice(since).filter((r) => r.method === 'POST' && /ligneEng\/updates|engEngagementLigne\/(table|create|update|valid)/i.test(r.path));
          assert.deepEqual(later.map((r) => r.path), []);
        }
      }
    });
  });

  it('another person connecting: locked, with or without access, before any list is asked for', async (t) => {
    for (const access of [true, false]) {
      const mock = await startMock(t, { autoSignedIn: true, person: BEN, access, receptionAccess: access });
      const service = new TalentiaService({ baseUrl: mock.url });
      service.checkOwner = async () => false;
      assert.equal((await service.connect()).status, 'locked');
      assert.deepEqual([service.orders, service.state.requester], [[], '']);
      assert.equal(requestsTo(mock, 'filtreSaisieManager').length, 0);
    }
  });

  it('an answer older than what was decided meanwhile: Talentia is asked again, a few times, before any list', async (t) => {
    const mock = await startMock(t, { autoSignedIn: true });
    const service = new TalentiaService({ baseUrl: mock.url });
    let decided = 0;
    const told = [];
    service.ownerDecision = async () => decided;
    service.checkOwner = async (who, since) => {
      told.push(who.name);
      // Decided elsewhere while the first two answers were on their way.
      if (told.length < 3) decided += 1;
      if (told.length === 1) mock.setScenario({ person: BEN });
      return since === decided ? who.userId !== BEN.id : 'again';
    };
    assert.equal((await service.connect()).status, 'locked');
    assert.deepEqual(told.slice(1), ['SAMPLE Ben', 'SAMPLE Ben']);
    assert.equal(requestsTo(mock, 'filtreSaisieManager').length, 0);
    service.checkOwner = async () => { told.push('again'); return 'again'; };
    assert.notEqual((await service.connect()).status, 'connected', 'never decided: not connected');
    assert.equal(told.filter((x) => x === 'again').length, 5);
  });

  it('a write is not sent in another person\'s session', async (t) => {
    const w = await owned(t);
    w.mark = 'session-2';
    w.mock.setScenario({ person: BEN });
    const before = w.mock.state.orders.length;
    const posts = w.mock.state.requests.filter((r) => r.method === 'POST').length;
    const journal = testJournal();
    await assert.rejects(submitPurchaseOrder({ service: w.service, draft: testDraft(), journal, onStep: () => {} }));
    assert.equal(w.mock.state.orders.length, before);
    assert.equal(w.mock.state.requests.filter((r) => r.method === 'POST').length, posts);
    assert.equal(phases(journal).includes(Phase.HEADER_SENDING), false);
  });
});
