// Several companies listed (1.71, lib/companies.js, lib/talentia/engde.js listCompanies): the companies Talentia's criteria
// page offers, five named in one criteria post, more in turns, merged; one company refused left out; a label holding a raw
// tab read. Against the local Talentia mock; made-up POs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, montantEngage: 1000, ...fields });
import { recordOrders, ledgerOf } from '../../../extension/lib/ledger.js';
const criteriaPosts = (mock, fn = 'ENGDE') => mock.state.requests.filter((r) => r.path.includes(`criteres${fn}.action`) && r.method === 'POST')
  .map((r) => new URLSearchParams(r.body)).filter((f) => f.get('validate'));
const named = (form) => [1, 2, 3, 4, 5].map((i) => form.get(`fkSociete${i}`)).filter(Boolean);

async function connected(t, scenario, { wanted = null } = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  service.wantedCompanies = wanted;
  const state = await service.connect();
  assert.equal(state.status, 'connected', state.message);
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}

describe('several companies (1.71)', () => {
  it('lists every company Talentia offers by default, in one read of the five fields: each PO with its company', async (t) => {
    const { mock, service } = await connected(t, {
      companyChoices: ['999001', '999002'],
      orders: [
        { numeroEngagement: '96101', fkSociete: '999001', statusEngagement: '8' }, approved({ numeroEngagement: '96102', fkSociete: '999001' }),
        { numeroEngagement: '96201', fkSociete: '999002', statusEngagement: '8', libelle: '\u2022\tWorkshop catering' }, approved({ numeroEngagement: '96202', fkSociete: '999002' }),
        approved({ numeroEngagement: '96301', fkSociete: '999003' }),
      ],
    });
    assert.deepEqual(service.state.companyChoices.map((c) => c.code), ['999001', '999002']);
    assert.deepEqual(service.companies, ['999001', '999002']);
    assert.equal(service.scope, '999001,999002');
    assert.deepEqual(service.orders.map((o) => `${o.company}|${o.number}`).sort(), ['999001|96101', '999001|96102', '999002|96201', '999002|96202']);
    assert.equal(service.orders.find((o) => o.number === '96201').description, '\u2022\tWorkshop catering', 'its raw tab read');
    assert.equal(service.ordersComplete, true);
    // The entry list and the receipts list each in one criteria post naming both companies; the full list (1.79) one
    // company at a time, each read until Talentia's total.
    assert.ok(criteriaPosts(mock, 'ENGDE').some((f) => named(f).join() === '999001,999002'));
    const enrde = criteriaPosts(mock, 'ENRDE').map((f) => named(f).join());
    assert.ok(enrde.includes('999001,999002') && enrde.includes('999001') && enrde.includes('999002'), enrde.join(' | '));
    assert.ok(enrde.every((n) => ['999001,999002', '999001', '999002'].includes(n)), enrde.join(' | '));
    assert.deepEqual(service.closedOrders.parts.map((p) => [p.list, p.companies.join(), p.complete]), [['all', '999001', true], ['all', '999002', true]]);
    assert.equal(service.closedOrders.company, '999001,999002');
    // The new-PO form opened for the company connected to: chosen alone last.
    assert.deepEqual(named(criteriaPosts(mock, 'ENGDE').at(-1)), ['999001']);
  });

  it('more than five companies: read five at a time, merged; one chosen in Settings & help only', async (t) => {
    const seven = ['999001', '999002', '999003', '999004', '999005', '999006', '999007'];
    const { mock, service } = await connected(t, {
      companyChoices: seven,
      orders: seven.map((c, i) => approved({ numeroEngagement: String(97000 + i), fkSociete: c })),
    });
    assert.deepEqual(service.orders.map((o) => o.company).sort(), seven);
    const reception = criteriaPosts(mock, 'ENRDE').map(named).filter((n) => n.length > 1 || n[0] !== '999001');
    assert.deepEqual(reception.slice(0, 2), [seven.slice(0, 5), seven.slice(5)]);
    // One company chosen: the lists read again for it alone.
    await service.setWantedCompanies(['999006']);
    assert.equal(service.scope, '999006');
    assert.deepEqual(service.orders.map((o) => o.number), ['97005']);
  });

  it('a company Talentia refuses is left out, said, and the lists said read in part; the others listed', async (t) => {
    const { service } = await connected(t, {
      companyChoices: ['999001', '999002'], companyRefused: ['999002'],
      orders: [approved({ numeroEngagement: '96102', fkSociete: '999001' }), approved({ numeroEngagement: '96202', fkSociete: '999002' })],
    });
    assert.deepEqual(service.orders.map((o) => o.number), ['96102']);
    assert.deepEqual(service.state.companiesRefused, ['999002']);
    assert.equal(service.ordersComplete, false, 'no PO of it taken for one no longer listed');
  });

  it('Talentia not saying which companies: the company connected to, as before', async (t) => {
    const { service } = await connected(t, { companyChoices: 'refused', orders: [approved({ numeroEngagement: '96102', fkSociete: '999001' }), approved({ numeroEngagement: '96202', fkSociete: '999002' })] });
    assert.deepEqual(service.companies, ['999001']);
    assert.deepEqual(service.orders.map((o) => o.number), ['96102']);
  });

  it('one company read again leaves the others\' rows, and the lists, as old as before (1.100)', async (t) => {
    const { service } = await connected(t, {
      companyChoices: ['999001', '999002'],
      orders: [approved({ numeroEngagement: '96102', fkSociete: '999001' }), approved({ numeroEngagement: '96202', fkSociete: '999002' })],
    });
    const before = service.ordersAt;
    const of = (company) => service.orders.find((o) => o.company === company);
    const read = service.rowReadAt(of('999002'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    await service.freshOrders('999001');
    assert.equal(service.ordersAt, before);
    assert.equal(service.rowReadAt(of('999002')), read);
    assert.ok(service.rowReadAt(of('999001')) > read);
    await service.refreshOrders();
    assert.ok(service.ordersAt > before);
  });

  it('a read that began before the one held of a company leaves it, and is applied to the others (1.100)', () => {
    const service = new TalentiaService({ baseUrl: 'https://talentia.example.test' });
    const [a, b] = ['999001', '999002'];
    service.state = { status: 'connected', company: a, companies: [a, b] };
    const po = (company, received, extra = {}) => ({ id: `${company}1`, company, number: '90001', status: '2', amount: 1000, received, source: 'reception', ...extra });
    const shown = () => service.orders.map((o) => [o.company, o.received]).sort();
    service.applyLists([a, b], [po(a, 0), po(b, 0)], true, true, [], 1000);
    service.applyLists([a], [po(a, 500)], true, true, [], 3000);
    // Each of them begun before that one, ending after it.
    service.applyLists([a], [po(a, 100)], true, true, [], 2000);
    assert.deepEqual([shown(), service.ordersAt], [[[a, 500], [b, 0]], 1000]);
    service.applyLists([a, b], [po(a, 100), po(b, 200)], true, true, [a], 2000);
    assert.deepEqual([shown(), service.ordersAt, service.ordersComplete], [[[a, 500], [b, 200]], 2000, true]);
    assert.deepEqual(service.state.companiesRefused || [], [], 'nor is that company said refused');
    let told = 0;
    service.addEventListener('orders', () => { told += 1; });
    service.applyLists([a, b], [], true, true, [], 1500);
    assert.deepEqual([shown(), told], [[[a, 500], [b, 200]], 0], 'older for both: nothing changes');
    // Begun later: a decrease is believed.
    service.applyLists([a, b], [po(a, 300), po(b, 0)], true, true, [], 4000);
    assert.deepEqual(shown(), [[a, 300], [b, 0]]);
    // The approved POs not read for one company: an older read that has them is worth more than nothing.
    service.applyLists([a, b], [po(b, 50)], false, true, [a], 6000, { missing: { entry: [], reception: [a] } });
    service.applyLists([a, b], [po(a, 350), po(b, 0)], true, true, [], 5000);
    assert.deepEqual([shown(), service.ordersComplete], [[[a, 350], [b, 50]], false]);
    // The approved POs alone (after connecting), older than a read of both: the PO approved since is held once, as read last.
    service.applyLists([a, b], [po(a, 0, { source: 'entry', status: '8' })], true, true, [], 7000, { kinds: ['entry', 'reception'] });
    service.applyLists([a, b], [po(b, 10)], true, true, [], 6500, { kinds: ['reception'] });
    assert.deepEqual(shown(), [[a, 0]]);
    service.applyLists([a, b], [po(a, 20)], true, true, [], 8000, { kinds: ['reception'] });
    assert.deepEqual(service.orders.map((o) => [o.source, o.received]), [['reception', 20]]);
  });

  it('a PO read alone before what is held of it is not applied (1.100)', () => {
    const service = new TalentiaService({ baseUrl: 'https://talentia.example.test' });
    const company = '999001';
    service.state = { status: 'connected', company, companies: [company] };
    const po = (received, extra = {}) => ({ id: '1', company, number: '90001', status: '2', amount: 1000, received, source: 'reception', ...extra });
    const shown = () => service.orders.map((o) => o.received);
    service.applyLists([company], [po(400)], true, true, [], 5000);
    assert.equal(service.applyRow(po(100), 4000).received, 400, 'the row held, returned');
    service.applyRow(po(600), 7000);
    const before = [service.orders, service.listsVersion];
    assert.equal(service.applyRow(po(400), 6000).received, 600);
    assert.deepEqual([shown(), service.rowReadAt(service.orders[0])], [[600], 7000]);
    assert.equal(service.orders, before[0]);
    // A receipt canceled later: a decrease read after is believed.
    service.applyRow(po(200), 8000);
    assert.deepEqual(shown(), [200]);
    // Received in full meanwhile (the full list not read): an older read does not make it one to receive again.
    service.applyRow(po(1000, { status: '3', raw: { statusEngagement: '3' } }), 9000);
    assert.deepEqual([service.applyRow(po(200), 8500).source, shown()], ['received', []]);
    // Lists read in full since no longer show it.
    service.rowsAt.clear();
    service.applyLists([company], [], true, true, [], 10000);
    service.applyRow(po(200), 9500);
    assert.deepEqual(shown(), []);
    service.applyRow(po(200), 11000);
    assert.deepEqual(shown(), [200]);
  });

  it('a PO read alone while the full list of other companies is read is told, and not put in that list (1.100)', async () => {
    const service = new TalentiaService({ baseUrl: 'https://talentia.example.test' });
    const [a, b] = ['999001', '999002'];
    const po = (company, received) => ({ id: `${company}1`, company, number: '90001', status: '3', amount: 1000, received, raw: { statusEngagement: '3' }, source: 'received' });
    const choose = (...companies) => { service.state = { status: 'connected', company: companies[0], companies }; };
    // The full list read of the companies listed, begun just now, with `orders`.
    const readFull = async (...orders) => {
      service.readModeList = async () => ({ orders, complete: true, ok: true, session: null, refused: [], parts: [] });
      await service.loadClosedOrders();
    };
    const shown = () => service.closedOrders.orders.map((o) => [o.company, o.received]);
    const told = [];
    service.addEventListener('closed-row', (e) => told.push([e.detail.company, e.detail.received]));
    // B's PO asked for, then A only listed and read in full; B's answer comes last.
    choose(a);
    const before = Date.now() - 1000;
    await readFull(po(a, 1000));
    assert.equal(service.applyRow(po(b, 900), before).received, 900);
    assert.deepEqual([shown(), told], [[[a, 1000]], [[b, 900]]]);
    // Read again since, a decrease: told too.
    service.applyRow(po(b, 700));
    assert.deepEqual([shown(), told.at(-1)], [[[a, 1000]], [b, 700]]);
    // Both read in full since, without B's PO: an older read does not bring it back, nor A's; one begun since does.
    service.rowsAt.clear();
    choose(a, b);
    await readFull();
    told.length = 0;
    for (const company of [a, b]) service.applyRow(po(company, 900), before);
    assert.deepEqual([shown(), told], [[], []]);
    service.applyRow(po(b, 800), Date.now() + 1);
    assert.deepEqual([shown(), told], [[[b, 800]], []]);
  });

  it('an open PO of a company not listed is returned and told alone: in no list, count or copy kept of the companies listed (1.100)', () => {
    const service = new TalentiaService({ baseUrl: 'https://talentia.example.test' });
    const [a, b] = ['999001', '999002'];
    const at = Date.now() - 60e3;
    const po = (company, number, received = 0) => ({ id: `${company}${number}`, company, number, status: '2', amount: 1000, received, raw: {}, source: 'reception' });
    service.state = { status: 'connected', company: a, companies: [a, b] };
    service.applyLists([a, b], [po(a, '90001'), po(b, '90002'), po(b, '90003')], true, true, [], at);
    let ledger = recordOrders(null, service.orders, { company: service.scope, complete: true, at });
    // A only listed; B's PO opened from its own page.
    service.state = { ...service.state, companies: [a] };
    service.applyLists([a], [po(a, '90001')], true, true, [], at + 1000);
    const told = [];
    for (const type of ['orders', 'closed', 'open-row', 'closed-row']) service.addEventListener(type, (e) => told.push([type, e.detail.number]));
    const row = service.applyRow(po(b, '90002', 400), at + 2000);
    assert.deepEqual([row.number, row.received, told], ['90002', 400, [['open-row', '90002']]]);
    assert.deepEqual(service.orders.map((o) => o.company), [a]);
    // One observation of that PO: nothing said of B's lists, nor of its other PO.
    const next = recordOrders(ledger, [row], { company: b, lists: 'open', at: service.rowReadAt(row), listedAt: () => 0 });
    assert.equal(ledgerOf(next)[`${b}|90002`].received, 400);
    assert.deepEqual([next.read, ledgerOf(next)[`${b}|90003`]], [ledger.read, ledgerOf(ledger)[`${b}|90003`]]);
    ledger = next;
    // Both listed: in the list, as before.
    service.state = { ...service.state, companies: [a, b] };
    told.length = 0;
    service.applyRow(po(b, '90002', 500), at + 3000);
    assert.deepEqual([service.orders.map((o) => o.company).sort(), told.map(([type]) => type)], [[a, b], ['orders']]);
  });

  it('a list asked for before connecting again leaves the lists that connection read (1.100)', async (t) => {
    const { mock, service } = await connected(t, { companyChoices: ['999001'], orders: [approved({ numeroEngagement: '96102', fkSociete: '999001' })] });
    let letGo;
    const gate = new Promise((resolve) => { letGo = resolve; });
    const read = service.readReceptionList.bind(service);
    service.readReceptionList = async (...args) => {
      service.readReceptionList = read;
      const got = await read(...args);
      await gate;
      return got;
    };
    const old = service.freshOrders('999001');
    while (service.readReceptionList !== read) await new Promise((resolve) => { setTimeout(resolve, 5); });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    mock.state.orders.find((o) => o.raw.numeroEngagement === '96102').raw.libelle = 'Changed meanwhile';
    await service.connect();
    await service.receptionLoad;
    letGo();
    assert.notEqual((await old).orders[0].description, 'Changed meanwhile', 'read before the change');
    assert.deepEqual(service.orders.map((o) => o.description), ['Changed meanwhile']);
  });

  it('a PO sent in one of the companies listed: that company read again, the others kept', async (t) => {
    const { mock, service } = await connected(t, {
      companyChoices: ['999001', '999002'],
      orders: [approved({ numeroEngagement: '96102', fkSociete: '999001' }), approved({ numeroEngagement: '96202', fkSociete: '999002' })],
    });
    mock.state.orders.find((o) => o.raw.numeroEngagement === '96202').raw.libelle = 'Changed meanwhile';
    const { order } = await service.verify('96202', '999002');
    assert.equal(order.description, 'Changed meanwhile');
    assert.deepEqual(service.orders.map((o) => o.number).sort(), ['96102', '96202']);
    assert.equal(service.orders.find((o) => o.number === '96202').description, 'Changed meanwhile');
  });
});
