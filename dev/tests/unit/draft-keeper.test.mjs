// Two PO Boost tabs on the same draft (1.98, lib/draft-keeper.js): each saves only what was changed in it, never over the
// other's. On lib/store.js, over an in-memory chrome.storage.local. Made-up data.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDraftKeeper } from '../../../extension/lib/draft-keeper.js';
import { newDraft } from '../../../extension/lib/model.js';

let data = {};
globalThis.chrome = { storage: { local: {
  async get(keys) { return structuredClone(Object.fromEntries([keys].flat().filter((k) => k in data).map((k) => [k, data[k]]))); },
  async set(values) { data = { ...data, ...structuredClone(values) }; },
} } };
const store = await import('../../../extension/lib/store.js');

const { drafts, activeDraft } = store.KEYS;
let clock = 1000;

// A tab with `draft` open: what app.js does of it.
function tab(draft, { canShow } = {}) {
  const t = { draft: structuredClone(draft), moved: [], theirs: 0 };
  t.keeper = createDraftKeeper({
    store, current: () => t.draft, replace: (d) => { t.draft = d; }, ...(canShow ? { canShow } : {}),
    onMoved: (from, d, { gone }) => t.moved.push({ from, to: d.id, gone }), onTheirs: () => { t.theirs += 1; },
  });
  t.keeper.opened(t.draft);
  t.type = (description, options) => {
    clock += 1000;
    t.draft = { ...t.draft, description, updatedAt: clock };
    t.keeper.changed(options);
  };
  t.close = () => t.keeper.write();
  return t;
}
const kept = async () => Object.values(await store.get(drafts, {})).map((d) => d.description).sort();
const remove = (id) => store.update(drafts, (all) => { const { [id]: gone, ...rest } = all; return rest; }, {});

describe('a draft open in two tabs', () => {
  let d;
  beforeEach(async () => {
    d = { ...newDraft({ company: '001' }), description: 'Desks', updatedAt: 500 };
    await store.set(drafts, { [d.id]: d });
  });

  it('changed in one, then both closed: the change stays', async () => {
    const [one, two] = [tab(d), tab(d)];
    one.type('Desks and chairs');
    await one.close();
    await two.close();
    assert.deepEqual(await kept(), ['Desks and chairs']);
  });

  it('deleted (or sent) in one, then the other closed: it stays gone', async () => {
    const two = tab(d);
    await remove(d.id);
    await two.close();
    assert.deepEqual(await kept(), []);
  });

  it('changed in both: both are kept, and the second goes on as another draft', async () => {
    const [one, two] = [tab(d), tab(d)];
    one.type('Desks and chairs');
    await one.close();
    two.type('Desks and lamps');
    await two.close();
    assert.deepEqual(await kept(), ['Desks and chairs', 'Desks and lamps']);
    assert.deepEqual(two.moved, [{ from: d.id, to: two.draft.id, gone: false }]);
    assert.equal(await store.get(activeDraft), two.draft.id);
    two.type('Desks and two lamps');
    await two.close();
    assert.deepEqual(await kept(), ['Desks and chairs', 'Desks and two lamps'], 'no third one');
  });

  it('deleted in one, typed in by the other: what was typed is kept, as a new draft', async () => {
    const two = tab(d);
    await remove(d.id);
    two.type('Desks and lamps');
    await two.close();
    assert.deepEqual(await kept(), ['Desks and lamps']);
    assert.notEqual(two.draft.id, d.id, 'the one deleted does not come back');
    assert.equal(two.moved[0].gone, true);
  });

  it('typed while it is being saved: saved too, as the same draft', async () => {
    const one = tab(d);
    one.type('Desks a');
    const writing = one.keeper.write();
    one.type('Desks ab');
    await Promise.all([writing, one.keeper.write()]);
    assert.deepEqual(await kept(), ['Desks ab']);
    assert.deepEqual(one.moved, []);
  });

  it('only filled in by PO Boost here, changed in the other tab: the other tab\'s is shown, no copy', async () => {
    const [one, two] = [tab(d), tab(d)];
    one.type('Desks and chairs');
    await one.close();
    two.type('Desks (label read)', { auto: true });
    await two.close();
    assert.deepEqual(await kept(), ['Desks and chairs']);
    assert.deepEqual([two.draft.description, two.theirs, two.moved.length], ['Desks and chairs', 1, 0]);
  });

  it('follows the other tab until something is typed here, never while a dialog is open on it', async () => {
    let dialog = false;
    const [one, two] = [tab(d), tab(d, { canShow: () => !dialog })];
    one.type('Desks and chairs');
    await one.close();
    const all = await store.get(drafts);
    assert.equal(one.keeper.newer(all), null, 'its own change');
    dialog = true;
    assert.equal(two.keeper.newer(all), null);
    dialog = false;
    assert.equal(two.keeper.newer(all).description, 'Desks and chairs');
    two.type('Desks and lamps');
    assert.equal(two.keeper.newer(all), null);
  });

  it('an empty draft dropped by the other tab is simply saved again once typed in', async () => {
    const empty = newDraft({ company: '001' });
    const two = tab(empty);
    two.type('Lamps');
    await two.close();
    assert.deepEqual([two.moved.length, (await store.get(drafts))[empty.id].description], [0, 'Lamps']);
  });
});
