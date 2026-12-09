// Saved views of Purchase orders (1.66, lib/saved-views.js).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { savedViewsOf, savedViewsSetting, viewState, withView, renamedView, removedView, pinnedView, movedView, findView, sameViewState, viewParams, VIEW_LIMITS } from '../../../extension/lib/saved-views.js';

const state = (patch = {}) => ({ stage: 'active', filter: 'due', period: 'all', scope: 'mine', marks: { favorites: false, managed: false, tags: [], covered: [] }, search: '', columns: null, sort: null, ...patch });

describe('saved views', () => {
  it('keeps each part of a view checked, what this PO Boost does not know left out', () => {
    assert.deepEqual(viewState({ stage: 'closed', filter: 'due', period: 'eons', scope: 'everyone', search: `  a  ${'b'.repeat(100)}`, sort: { by: 'amount', dir: 'up' }, marks: { tags: ['t1', 't1', 7], favorites: 'yes' } }), {
      stage: 'closed', filter: null, period: 'all', scope: 'mine', marks: { favorites: false, managed: false, tags: ['t1'], covered: [] }, search: `a ${'b'.repeat(78)}`, columns: null, sort: null,
    });
    assert.deepEqual(viewState({ stage: 'all', filter: 'toReceive', scope: 'all', columns: ['number', 'status'], sort: { by: 'date', dir: 'asc' } }).sort, { by: 'date', dir: 'asc' });
    const kept = savedViewsOf({ savedViews: [{ id: 'v_a1b2', name: '  Due  ', state: state() }, { id: 'v_a1b2', name: 'twice' }, { id: 'nope', name: 'x' }, { id: 'v_c3d4', name: '' }, 'x'] });
    assert.deepEqual(kept.map((v) => [v.id, v.name, v.pinned]), [['v_a1b2', 'Due', false]]);
    assert.equal(savedViewsSetting([]), null);
    assert.equal(savedViewsOf(Array.from({ length: 40 }, (_, i) => ({ id: `v_n${1000 + i}`, name: `V${i}`, state: {} }))).length, VIEW_LIMITS.views);
  });

  it('saves, renames, pins, moves and deletes views; a name used again replaces that view', () => {
    let [list, a] = withView([], { name: 'Due this month', state: state(), pinned: true, id: 'v_aaaa' });
    let b;
    [list, b] = withView(list, { name: 'Closed this year', state: state({ stage: 'closed', filter: null, period: 'fy' }), id: 'v_bbbb' });
    assert.deepEqual([a.id, b.id, list.map((v) => v.name)], ['v_aaaa', 'v_bbbb', ['Due this month', 'Closed this year']]);
    const [again, replaced] = withView(list, { name: 'due THIS month', state: state({ scope: 'all' }), id: 'v_cccc' });
    assert.deepEqual([again.length, replaced.id, replaced.pinned, findView(again, 'v_aaaa').state.scope], [2, 'v_aaaa', true, 'all']);
    list = renamedView(list, 'v_bbbb', '  Closed  ');
    assert.equal(findView(list, 'v_bbbb').name, 'Closed');
    assert.equal(renamedView(list, 'v_bbbb', '   ')[1].name, 'Closed', 'an empty name: unchanged');
    list = pinnedView(list, 'v_bbbb', true);
    assert.deepEqual(list.map((v) => v.pinned), [true, true]);
    assert.deepEqual(movedView(list, 'v_bbbb', -1).map((v) => v.id), ['v_bbbb', 'v_aaaa']);
    assert.deepEqual(movedView(list, 'v_bbbb', 5).map((v) => v.id), ['v_aaaa', 'v_bbbb'], 'kept within the list');
    assert.deepEqual(removedView(list, 'v_aaaa').map((v) => v.id), ['v_bbbb']);
    assert.deepEqual(viewParams(findView(list, 'v_aaaa')), { stage: 'active', filter: 'due', view: 'v_aaaa' });
  });

  it('tells whether the list still shows a view as saved', () => {
    const saved = state({ marks: { favorites: false, managed: false, tags: ['b', 'a'], covered: [] }, columns: ['number', 'amount'] });
    assert.equal(sameViewState(saved, state({ marks: { favorites: false, managed: false, tags: ['a', 'b'], covered: [] }, columns: ['number', 'amount'] })), true, 'tags in any order');
    assert.equal(sameViewState(saved, state({ marks: { tags: ['a', 'b'] }, search: 'x', columns: ['number', 'amount'] })), false);
    assert.equal(sameViewState(saved, state({ marks: { tags: ['a', 'b'] }, columns: ['number'] })), false, 'other columns');
    assert.equal(sameViewState(state(), state({ columns: ['number'] })), true, 'a view without columns: any');
  });
});
