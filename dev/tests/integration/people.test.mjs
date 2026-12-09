// Colleagues' names against the local mock (1.66): Talentia's USERS list (lib/talentia/users.js) first, then a PO view's
// requester, the user lookup when USERS is refused, VDoc's creator when certain; whatever fails leaves the others as they
// are, and a refusal is never a sign-out.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { createCookieFetch } from '../helpers/cookie-fetch.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { readUserDirectory, readUsersLookup, usersListBody, USER_LIMITS, USERS_LIMITS } from '../../../extension/lib/talentia/users.js';
import { VdocService } from '../../../extension/lib/vdoc/service.js';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { withPeople, withDirectory, nameOf, vdocCreatorNames, directoryAgrees, directoryPlan, directoryAfter, peopleOf, USERS_RETRY_DAYS } from '../../../extension/lib/people.js';

// Made-up POs: asmith's, created by cleroy for her; bdurand's, created by himself; two created by asmith for requesters
// whose login the list cut to 10 characters (mvanderberg's, and one of jmartinezlopez's or jmartinezlucas's: no telling).
const ORDERS = [
  { numeroEngagement: '97901', libelle: 'People - consulting', statusEngagement: '8', montantEngage: 1000, fkDemandeur: 'asmith', createdBy: 'CLEROY' },
  { numeroEngagement: '97902', libelle: 'People - audit', statusEngagement: '8', montantEngage: 2000, fkDemandeur: 'bdurand', createdBy: 'BDURAND' },
  { numeroEngagement: '97903', libelle: 'People - travel', statusEngagement: '8', montantEngage: 300, fkDemandeur: 'mvanderber', createdBy: 'ASMITH' },
  { numeroEngagement: '97904', libelle: 'People - books', statusEngagement: '8', montantEngage: 90, fkDemandeur: 'jmartinezl', createdBy: 'ASMITH' },
];
const DAY = 864e5;

async function connected(t, scenario = {}) {
  const mock = await startMockTalentia({ port: 0, autoSignedIn: true, orders: ORDERS, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  const named = [];
  service.onRequester = (found) => named.push(found);
  assert.equal((await service.connect()).status, 'connected');
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service, named };
}
const lookups = (mock, from = 0) => mock.state.requests.slice(from).filter((r) => r.path.includes('/services/private/api/dropdowns'));
const usersCalls = (mock, from = 0) => mock.state.requests.slice(from).filter((r) => /function=USERS|dashboard\/user\.action|\/users\//.test(r.path));
const functionsOpened = (mock) => [...new Set(mock.state.requests.filter((r) => r.path.includes('dashboardFunction.action')).map((r) => new URL(r.path, 'http://x').searchParams.get('function')))].sort();

describe('people: Talentia\'s USERS list', () => {
  it('reads every user at once, from USERS\' page and list only; keeps each login and name, nothing else; matches cut logins', async (t) => {
    const { mock, service } = await connected(t);
    const before = mock.state.requests.length;
    const read = await readUserDirectory(service);
    assert.deepEqual([read.ok, read.source, read.usersRefused, read.complete], [true, 'users', false, true]);
    const calls = usersCalls(mock, before).map((r) => `${r.method} ${r.path.split('?')[0]}`);
    assert.deepEqual(calls, ['GET /talentiafinance/dashboardFunction.action', 'GET /talentiafinance/dashboard/user.action', 'POST /talentiafinance/services/private/api/users/listview']);
    const list = usersCalls(mock, before)[2];
    const sid = new URL(list.path, 'http://x').searchParams.get('sessionId');
    assert.equal(list.body, JSON.stringify(usersListBody(sid)), 'as Talentia\'s page asks');
    assert.equal(lookups(mock, before).length, 0, 'no lookup: USERS answered');
    assert.ok(!mock.state.requests.slice(before).some((r) => /FROM_MENU_RECEPTION_PARTIELLE|tableENRDE|users\/actions|action=view/.test(r.path)), 'never a receipt window, nor more of USERS');
    assert.deepEqual(functionsOpened(mock), ['ENGDE', 'ENRDE', 'USERS']);
    // Only each login and name: the made-up e-mails, rights and groups the mock sends are not there.
    assert.ok(read.users.every((u) => JSON.stringify(Object.keys(u)) === '["login","name"]'));
    for (const leak of ['example.invalid', 'FAKE', 'lastLoginDate', '2026-12-01']) assert.ok(!JSON.stringify(read).includes(leak), leak);
    const byLogin = Object.fromEntries(read.users.map((u) => [u.login, u.name]));
    assert.deepEqual([byLogin.JDOE, byLogin.ASMITH, byLogin.MVANDERBERG, byLogin.PMOREL], ['DOE John', 'SMITH Anna', 'VAN DER BERG Marie', 'Pierre MOREL']);
    // Kept "First LAST", under the logins the lists write: a cut login, its one user; a start two users share, nobody.
    const people = withDirectory({}, read.users, 'users');
    assert.deepEqual(['asmith', 'mvanderber', 'jmartinezl', 'pmorel', 'helpdesk'].map((k) => nameOf(people, k)), ['Anna SMITH', 'Marie VAN DER BERG', '', 'Pierre MOREL', 'HELPDESK FINANCE']);
    assert.ok(!JSON.stringify(people).includes('example.invalid'));
  });

  it('read again at most once a day: USERS asked again, the names seen again', async (t) => {
    const { mock, service } = await connected(t);
    const t0 = Date.now();
    let meta = directoryAfter(null, await readUserDirectory(service), t0);
    let people = withDirectory({}, (await readUserDirectory(service)).users, 'users', t0);
    assert.equal(directoryPlan(meta, t0 + DAY - 1), null, 'not again within the day');
    const plan = directoryPlan(meta, t0 + DAY);
    assert.deepEqual(plan, { users: true });
    const before = mock.state.requests.length;
    const again = await readUserDirectory(service, plan);
    assert.equal(usersCalls(mock, before).length, 3);
    meta = directoryAfter(meta, again, t0 + DAY);
    people = withDirectory(people, again.users, 'users', t0 + DAY);
    assert.deepEqual([meta.at, peopleOf(people).asmith.at], [t0 + DAY, t0 + DAY]);
  });

  it('refused (Talentia\'s access-denied page): the lookup instead, no sign-out; refused for the week, USERS not asked again', async (t) => {
    const { mock, service, named } = await connected(t, { usersDenied: true });
    const before = mock.state.requests.length;
    const read = await readUserDirectory(service);
    assert.deepEqual([read.ok, read.source, read.usersRefused], [true, 'lookup', true]);
    assert.ok(mock.state.requests.slice(before).some((r) => r.path.includes('login/accessDenied')), 'landed on the access-denied page');
    assert.equal(mock.state.requests.slice(before).filter((r) => r.path.includes('users/listview')).length, 0, 'its list never asked');
    assert.equal(lookups(mock, before).length, 1);
    assert.equal(service.state.status, 'connected', 'never a sign-out');
    // The lookup refused too: nothing for the account; a week without asking; the PO views still name requesters.
    mock.setScenario({ userLookup: 'refused' });
    const t0 = Date.now();
    const none = await readUserDirectory(service);
    assert.deepEqual(none, { ok: false, source: 'lookup', reason: 'unavailable', usersRefused: true });
    const meta = directoryAfter(null, none, t0);
    for (const later of [t0 + DAY, t0 + 3 * DAY, t0 + (USERS_RETRY_DAYS * DAY) - 1]) assert.equal(directoryPlan(meta, later), null);
    assert.deepEqual(directoryPlan(meta, t0 + USERS_RETRY_DAYS * DAY), { users: true });
    const lookupOnly = mock.state.requests.length;
    assert.equal((await readUserDirectory(service, { users: false })).reason, 'unavailable');
    assert.equal(usersCalls(mock, lookupOnly).length, 0, 'within the week, USERS is not asked');
    assert.equal(service.state.status, 'connected');
    await service.orderLines(service.orders.find((o) => o.number === '97901'));
    assert.deepEqual(named.filter((n) => n.login === 'asmith'), [{ login: 'asmith', name: 'SMITH Anna' }]);
  });

  it('listing nobody: the lookup instead; too large: nothing read, tried again a day later', async (t) => {
    const { mock, service } = await connected(t, { usersEmpty: true });
    const read = await readUserDirectory(service);
    assert.deepEqual([read.ok, read.source, read.usersRefused], [true, 'lookup', false]);
    mock.setScenario({ userLookup: 'empty' });
    assert.deepEqual(await readUserDirectory(service), { ok: false, source: 'lookup', reason: 'empty', usersRefused: false });
    mock.setScenario({ usersEmpty: false, userLookup: null });
    const before = mock.state.requests.length;
    const big = await readUserDirectory(service, { limits: { ...USERS_LIMITS, bytes: 200 } });
    assert.deepEqual([big.ok, big.reason], [false, 'tooLarge']);
    assert.equal(lookups(mock, before).length, 0, 'not refused: no lookup');
    const t0 = Date.now();
    assert.equal(directoryPlan(directoryAfter(null, big, t0), t0 + DAY - 1), null);
    assert.deepEqual(directoryPlan(directoryAfter(null, big, t0), t0 + DAY), { users: true });
    assert.equal(service.state.status, 'connected');
  });
});

describe('people: the user lookup, then the fallbacks', () => {
  it('reads every user from the criteria page\'s requester picker, as the page renders it, in one call', async (t) => {
    const { mock, service } = await connected(t);
    const before = mock.state.requests.length;
    const read = await readUsersLookup(service);
    assert.equal(read.ok, true);
    assert.equal(read.complete, true);
    const byLogin = Object.fromEntries(read.users.map((u) => [u.login, u.name]));
    assert.deepEqual([byLogin.jdoe, byLogin.asmith, byLogin.bdurand, byLogin.cleroy], ['DOE John', 'SMITH Anna', 'DURAND Bruno', 'LEROY Claire']);
    const calls = lookups(mock, before);
    assert.equal(calls.length, 1);
    const body = JSON.parse(calls[0].body);
    assert.deepEqual([body.criteriaKey, body.pageSize, body.search, body.entity.value, body.whereExpression], ['ENGDE_fkDemandeurDebut_Utilisateur', 0, '', 'Utilisateur', 'ORDER BY ukCode']);
    assert.ok(!mock.state.requests.slice(before).some((r) => /FROM_MENU_RECEPTION_PARTIELLE|tableENRDE/.test(r.path + (r.query || ''))), 'never a receipt window');
    // Kept as "First LAST", ahead of VDoc's, behind a PO view's.
    let people = withPeople({}, [{ login: 'asmith', name: 'Anna S.', source: 'vdoc', order: 'firstLast' }]);
    people = withDirectory(people, read.users, 'lookup');
    assert.equal(nameOf(people, 'ASMITH'), 'Anna SMITH');
    assert.equal(nameOf(withPeople(people, [{ login: 'asmith', name: 'SMITH Annie', source: 'talentia' }]), 'asmith'), 'Annie SMITH', 'a PO view wins over the lookup');
  });

  it('asks page by page when the answer is cut, within its limits', async (t) => {
    const { mock, service } = await connected(t, { userLookup: 'paged' });
    const before = mock.state.requests.length;
    const read = await readUsersLookup(service, { limits: { ...USER_LIMITS, pageSize: 3 } });
    assert.equal(read.ok, true);
    assert.ok(read.users.length > 3 && read.users.length === read.total, `${read.users.length} of ${read.total}`);
    const pages = lookups(mock, before).map((r) => JSON.parse(r.body)).map((b) => [b.page, b.pageSize]);
    assert.deepEqual(pages.slice(0, 3), [[0, 0], [0, 3], [1, 3]]);
    const capped = await readUsersLookup(service, { limits: { ...USER_LIMITS, pageSize: 3, users: 4 } });
    assert.deepEqual([capped.ok, capped.users.length, capped.complete], [true, 4, false], 'a size cap: what was read, said incomplete');
  });

  it('refused or empty: nothing from it; a PO\'s view still names its requester, VDoc its creator only when certain', async (t) => {
    for (const how of ['refused', 'empty']) {
      const { service, named } = await connected(t, { userLookup: how });
      assert.deepEqual(await readUsersLookup(service), { ok: false, reason: how });
      if (how === 'empty') continue;
      // The view page of asmith's PO names her (as Talentia writes it).
      const order = service.orders.find((o) => o.number === '97901');
      await service.orderLines(order);
      assert.deepEqual(named.filter((n) => n.login === 'asmith'), [{ login: 'asmith', name: 'SMITH Anna' }]);
      let people = withPeople({}, named.map((n) => ({ ...n, source: 'talentia' })));
      assert.equal(nameOf(people, 'asmith'), 'Anna SMITH');
      // VDoc: bdurand created his own PO (named); asmith's was created by cleroy (never named after cleroy's creator).
      setVdocSettings(mockOrganization(service.baseUrl).vdoc);
      t.after(() => setVdocSettings(null));
      const vdoc = new VdocService({ baseUrl: service.baseUrl, fetchImpl: createCookieFetch().fetch });
      await vdoc.refresh({ poNumbers: ['97901', '97902'] });
      assert.equal(vdoc.approval('97901')?.creator, 'Claire LEROY');
      const sightings = vdocCreatorNames(service.orders, (po) => vdoc.approval(po));
      assert.deepEqual(sightings.map((s) => [s.login, s.name]), [['bdurand', 'Bruno DURAND']]);
      people = withPeople(people, sightings);
      assert.deepEqual([nameOf(people, 'bdurand'), nameOf(people, 'cleroy'), nameOf(people, 'jdoe')], ['Bruno DURAND', '', '']);
    }
  });

  it('a directory that disagrees with the names PO views gave is not trusted', () => {
    const viewed = withPeople({}, [{ login: 'asmith', name: 'SMITH Anna', source: 'talentia' }]);
    assert.deepEqual(directoryAgrees(viewed, [{ login: 'asmith', name: 'Anna Smith' }, { login: 'zz', name: 'X Y' }]), { checked: 1, agree: true }, 'case and order aside');
    assert.deepEqual(directoryAgrees(viewed, [{ login: 'asmith', name: 'JONES Bob' }]), { checked: 1, agree: false });
  });
});
