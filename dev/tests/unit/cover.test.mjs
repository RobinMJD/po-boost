import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { coveringOf, coveredFor, coveredEntry, ownOrCovered, colleaguesOf, withCovering, coveredPeople, matchesWhose, MAX_COVERING } from '../../../extension/lib/cover.js';
import { emptyMarks, setManaged } from '../../../extension/lib/marks.js';

describe('covering for colleagues', () => {
  test('keeps valid codes once, in lower case, at most ten', () => {
    assert.deepEqual(coveringOf({ covering: ['ASMITH', ' asmith ', 'bdurand', '', '<script>', null] }), ['asmith', 'bdurand']);
    assert.deepEqual(coveringOf({}), []);
    assert.equal(coveringOf({ covering: Array.from({ length: 15 }, (_, i) => `user${i}`) }).length, MAX_COVERING);
  });

  test('a colleague\'s PO counts as the user\'s own while covering for its requester or who entered it', () => {
    const covering = ['asmith'];
    assert.equal(coveredFor({ mine: false, requester: 'asmith', createdBy: 'ASMITH' }, covering), 'asmith');
    assert.equal(coveredFor({ mine: false, requester: 'bdurand', createdBy: 'ASMITH' }, covering), 'asmith', 'entered by them for someone else');
    assert.equal(coveredFor({ mine: false, requester: 'bdurand', createdBy: 'BDURAND' }, covering), null);
    assert.equal(coveredFor({ mine: true, requester: 'jdoe' }, covering), null, 'the user\'s own is not covered');
    assert.ok(ownOrCovered({ mine: true }, []) && ownOrCovered({ mine: false, requester: 'asmith' }, covering));
    assert.ok(!ownOrCovered({ mine: false, requester: 'asmith' }, []));
    const managed = { tags: [], pos: { '100001|7': { fav: false, tags: [], managed: true, desc: 'x', at: 1 } }, pending: [] };
    assert.ok(ownOrCovered({ mine: false, requester: 'bdurand', company: '100001', number: '7' }, [], managed), 'a PO the user manages');
    assert.ok(!ownOrCovered({ mine: false, requester: 'bdurand', company: '100001', number: '8' }, [], managed), 'not the colleague\'s others');
  });

  test('a long login Talentia\'s lists cut to 10 characters, and an owner set, are the colleague covered for (1.67)', () => {
    assert.equal(coveredFor({ mine: false, requester: 'mvanderber', createdBy: 'MVANDERBERG' }, ['mvanderberg']), 'mvanderberg');
    assert.equal(coveredFor({ mine: false, requester: 'bdurand', owner: { login: 'mvanderberg' } }, ['mvanderber']), 'mvanderber');
    // A PO PO Boost keeps a record of (the Finance pages): its owner when set, else its requester or who entered it.
    const owners = { '100001|7': { login: 'asmith' } };
    assert.equal(coveredEntry({ company: '100001', number: '7', requester: 'bdurand', mine: false }, ['asmith'], owners), true, 'given to the colleague');
    assert.equal(coveredEntry({ company: '100001', number: '7', requester: 'asmith', mine: false }, ['bdurand'], owners), false, 'given to someone else');
    assert.equal(coveredEntry({ company: '100001', number: '8', requester: 'asmith', mine: false }, ['asmith'], owners), true);
    assert.equal(coveredEntry({ company: '100001', number: '8', requester: 'asmith', mine: true }, ['asmith'], owners), false, 'the user\'s own');
    assert.equal(coveredEntry({ company: '100001', number: '8', requester: 'asmith', mine: false }, [], owners), false);
  });

  test('offers the colleagues Talentia\'s lists show, the user apart, most POs first', () => {
    const orders = [
      { mine: true, requester: 'jdoe', createdBy: 'JDOE' },
      { mine: false, requester: 'asmith', createdBy: 'ASMITH' },
      { mine: false, requester: 'asmith', createdBy: 'ASMITH' },
      { mine: false, requester: 'bdurand', createdBy: 'JDOE' },
    ];
    assert.deepEqual(colleaguesOf(orders, { me: 'jdoe' }), [{ code: 'asmith', label: 'asmith', count: 2 }, { code: 'bdurand', label: 'bdurand', count: 1 }]);
  });

  test('starts and stops covering for one colleague, the others kept', () => {
    const settings = { covering: ['asmith'] };
    assert.deepEqual(withCovering(settings, 'BDURAND', true), ['asmith', 'bdurand']);
    assert.deepEqual(withCovering(settings, 'asmith', false), []);
    assert.deepEqual(withCovering(settings, 'asmith', true), ['asmith'], 'once');
  });

  test('"Show only": each colleague covered for with their POs; the POs of those ticked, or managed, either one', () => {
    const orders = [
      { number: '1', company: '001', mine: true, requester: 'asmith' },
      { number: '2', company: '001', mine: false, requester: 'asmith', createdBy: 'ASMITH' },
      { number: '3', company: '001', mine: false, requester: '', createdBy: 'BDurand' },
      { number: '4', company: '001', mine: false, requester: 'cmartin', createdBy: 'CMARTIN' },
    ];
    assert.deepEqual(coveredPeople(orders, ['bdurand', 'asmith', 'zgone']), [
      { code: 'bdurand', label: 'BDurand', count: 1 }, { code: 'asmith', label: 'asmith', count: 1 }, { code: 'zgone', label: 'zgone', count: 0 },
    ], 'in the order chosen, as Talentia writes them; one with no PO listed stays');
    const covering = ['asmith', 'bdurand'];
    const marks = setManaged(emptyMarks(), orders[3], true);
    const kept = (filters) => orders.filter((o) => matchesWhose(o, filters, { covering, marks })).map((o) => o.number);
    assert.deepEqual(kept({}), ['1', '2', '3', '4'], 'neither: every PO');
    assert.deepEqual(kept({ covered: ['asmith'] }), ['2'], 'not the user\'s own');
    assert.deepEqual(kept({ covered: ['asmith', 'bdurand'] }), ['2', '3']);
    assert.deepEqual(kept({ covered: ['bdurand'], managed: true }), ['3', '4'], 'with Managed by me: either one');
    assert.deepEqual(kept({ covered: ['cmartin'] }), ['1', '2', '3', '4'], 'no longer covered for: no filter');
  });
});
