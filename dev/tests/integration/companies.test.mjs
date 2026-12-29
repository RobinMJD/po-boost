// Several companies listed (1.71, lib/companies.js, lib/talentia/engde.js listCompanies): the companies Talentia's criteria
// page offers, five named in one criteria post, more in turns, merged; one company refused left out; a label holding a raw
// tab read. Against the local Talentia mock; made-up POs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, montantEngage: 1000, ...fields });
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
