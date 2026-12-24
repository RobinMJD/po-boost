// extension/lib/followups.js (1.66): each PO's chases and next check, kept, pruned, carried in backups.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  followupsOf, followupOf, lastChase, withChase, followupsForFile, withNext, withFollowupNote, withoutFollowup, snoozed, dueFollowups, withGone, compactFollowups, addDays,
  MAX_CHASES, MAX_FOLLOWUPS,
} from '../../../extension/lib/followups.js';
import { buildBackup, planImport, applyImport } from '../../../extension/lib/backup.js';
import { KEYS } from '../../../extension/lib/store.js';
import { commitWhenWhole } from '../../../extension/ui/dom.js';

const A = { company: '999001', number: '95401' };
const B = { company: '999001', number: '95402' };
const T0 = Date.parse('2026-12-03T10:00:00Z');
const asmith = { login: 'asmith', name: 'Anna SMITH' };

describe('follow-ups', () => {
  it('records each chase of a PO, with a next check unless a later one is set; the next check moves, is cleared, or put off', () => {
    let v = withChase({}, [A, B], { to: asmith, kind: 'receive', by: 'jdoe', next: '2026-12-06' }, T0);
    assert.deepEqual(followupOf(v, A), { chases: [{ at: T0, to: asmith, kind: 'receive', by: 'jdoe' }], next: '2026-12-06', at: T0 });
    v = withNext(v, A, '2026-12-20', T0 + 1);
    v = withChase(v, A, { to: { login: '', name: 'Jane ROE' }, kind: 'approve', next: '2026-12-08' }, T0 + 2);
    assert.equal(followupOf(v, A).next, '2026-12-20', 'a later check is kept');
    assert.deepEqual(lastChase(followupOf(v, A)).to, { login: '', name: 'Jane ROE' });
    assert.equal(followupOf(v, A).chases.length, 2);
    assert.equal(followupOf(snoozed(v, B, 3, '2026-12-09'), B).next, '2026-12-12');
    assert.equal(withNext(v, A, '2026-12-20', T0 + 5), v, 'nothing changed: the same value');
    assert.equal(followupOf(withFollowupNote(v, A, '  asked  in\u200b Teams '), A).note, 'asked in Teams');
    assert.equal(followupOf(withNext(v, A, 'soon'), A).next, null);
    assert.equal(followupOf(withoutFollowup(v, A), A), null);
    assert.equal(withChase({}, A, { to: null, kind: 'receive' }, T0)[`${A.company}|${A.number}`], undefined, 'nobody: nothing kept');
    let many = {};
    for (let i = 0; i < MAX_CHASES + 5; i++) many = withChase(many, A, { to: asmith, kind: 'receive' }, T0 + i);
    assert.equal(followupOf(many, A).chases.length, MAX_CHASES, 'the latest kept');
    assert.equal(followupOf(many, A).chases[0].at, T0 + 5);
  });

  it('forgets a follow-up with nothing left in it, and keeps only what it understands', () => {
    const v = withNext({}, A, '2026-12-10', T0);
    assert.deepEqual(Object.keys(v), ['999001|95401']);
    assert.deepEqual(withNext(v, A, null, T0), {}, 'no chase, no next check, no note: gone');
    assert.deepEqual(followupsOf({ 'not a PO': { next: '2026-12-01' }, '999001|95401': { chases: [{ at: 1, to: asmith, kind: 'shout' }], next: '2026-02-30' } }), {});
  });

  it('brings back those whose next check has come, the oldest first', () => {
    let v = withNext({}, A, '2026-12-09', T0);
    v = withNext(v, B, '2026-12-01', T0);
    v = withNext(v, { company: '999001', number: '95403' }, '2026-12-10', T0);
    assert.deepEqual(dueFollowups(v, '2026-12-09').map((d) => [d.number, d.entry.next]), [['95402', '2026-12-01'], ['95401', '2026-12-09']]);
    assert.deepEqual(dueFollowups(v, '2026-11-30'), []);
  });

  it('marks a PO Talentia\'s lists no longer show, and forgets its follow-up 90 days later (another company\'s kept)', () => {
    let v = withChase({}, [A, B, { company: '999002', number: '95404' }], { to: asmith, kind: 'receive' }, T0);
    v = withGone(v, [{ ...A }], '999001', '2026-12-09');
    assert.deepEqual(Object.entries(v).map(([k, e]) => [k, e.gone || null]), [['999001|95401', null], ['999001|95402', '2026-12-09'], ['999002|95404', null]]);
    assert.equal(withGone(v, [{ ...A }], '999001', '2026-12-10'), v, 'already marked: the same value');
    assert.equal(compactFollowups(v, addDays('2026-12-09', 89)), v);
    assert.deepEqual(Object.keys(compactFollowups(v, addDays('2026-12-09', 90))), ['999001|95401', '999002|95404']);
    const back = withGone(v, [{ ...A }, { ...B }], '999001', '2026-12-11');
    assert.equal(followupOf(back, B).gone, undefined, 'listed again');
    assert.equal(compactFollowups(undefined, '2026-12-09'), undefined, 'nothing kept: nothing written');
    const lots = Object.fromEntries(Array.from({ length: MAX_FOLLOWUPS + 3 }, (_, i) => [`999001|${9000 + i}`, { chases: [], next: '2026-12-20', at: i }]));
    const kept = compactFollowups(lots, '2026-12-09');
    assert.equal(Object.keys(kept).length, MAX_FOLLOWUPS);
    assert.ok(!kept['999001|9000'], 'the oldest changed go');
  });

  it('travels in a backup unless left out, and comes back for POs without one (a PO\'s own kept)', () => {
    const stored = { [KEYS.followups]: withNext(withChase({}, [A, B], { to: asmith, kind: 'receive', by: 'jdoe' }, T0), A, '2026-12-12', T0) };
    const { file } = buildBackup(stored, { appVersion: '1.66.0', now: T0 + 1000 });
    assert.deepEqual(file.poFollowups.map((f) => [f.company, f.number, f.next || null, f.chases[0].to.name, f.chases[0].at]),
      [['999001', '95401', '2026-12-12', '', '2026-12-03T10:00:00.000Z'], ['999001', '95402', null, '', '2026-12-03T10:00:00.000Z']], 'by login: names stay in this browser');
    assert.equal(followupsForFile(withChase({}, A, { to: { login: '', name: 'Ann VDOC' }, kind: 'approve' }, T0))[0].chases[0].to.name, 'Ann VDOC', 'an approver without a login: by name');
    assert.equal(buildBackup(stored, { followups: false }).file.poFollowups, undefined, 'unticked: left out');
    const here = { [KEYS.followups]: withChase({}, B, { to: { login: 'bdurand', name: 'bdurand' }, kind: 'receive' }, T0 + 5) };
    const plan = planImport(file, here, { unlocked: true, now: T0 + 2000 });
    assert.equal(plan.inFile.followups, 2);
    assert.deepEqual([plan.followups.add.map((f) => f.number), plan.followups.present], [['95401'], 1]);
    const { updates, added } = applyImport(plan, { templates: new Set(), followups: true }, here, { now: T0 + 3000 });
    assert.equal(added.followups, 1);
    assert.equal(followupOf(updates[KEYS.followups], A).next, '2026-12-12');
    assert.equal(lastChase(followupOf(updates[KEYS.followups], B)).to.login, 'bdurand', 'the one here kept');
    assert.throws(() => planImport({ ...file, poFollowups: [{ company: '999001', number: 'x' }] }, {}, { unlocked: true }), /damaged/);
  });

  it('reads a typed date once whole, on Enter or once left; a date picked at once (1.93.1)', () => {
    const [from, to] = [new EventTarget(), new EventTarget()];
    let commits = 0;
    for (const el of [from, to]) commitWhenWhole(el, () => { commits += 1; }, () => [from, to]);
    const fire = (el, type, props = {}) => el.dispatchEvent(Object.assign(new Event(type), props));
    fire(from, 'keydown', { key: '2' });
    fire(from, 'change');
    fire(from, 'blur', { relatedTarget: to });
    assert.equal(commits, 0, 'typing, then on to the other day of the range');
    fire(to, 'blur', { relatedTarget: null });
    assert.equal(commits, 1, 'left');
    fire(to, 'keydown', { key: '1' });
    fire(to, 'keydown', { key: 'Enter' });
    assert.equal(commits, 2, 'Enter');
    fire(to, 'pointerdown');
    fire(to, 'change');
    assert.equal(commits, 3, 'picked');
  });
});
