// extension/lib/marks.js: favorites and tags of purchase orders, and their fingerprints in backups.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  marksOf, emptyMarks, setFavorite, setManaged, isManaged, addTag, removeTag, createTag, renameTag, recolorTag, deleteTag, isFollowed, isFavorite, matchesMarks,
  markCounts, tagProblem, cleanTagName, poFingerprint, newSalt, exportMarks, readMarksSection, matchFingerprints, mapTags, mergeMarks,
  splitKey, addPending, resolvePending, withDescriptions, tagInUse, TAG_COLORS, MARK_LIMITS,
} from '../../../extension/lib/marks.js';

const po = (number, description = `PO ${number}`, company = '100001') => ({ company, number, description });
const NOW = Date.UTC(2026, 10, 27, 10, 0);

describe('favorites and tags', () => {
  it('follows a PO starred or tagged, whoever created it, and forgets it when it has neither', () => {
    const a = po('95890', 'PRJ-01103 - Fabrikam');
    let m = setFavorite(emptyMarks(), a, true, NOW);
    assert.deepEqual(m.pos['100001|95890'], { fav: true, tags: [], desc: 'PRJ-01103 - Fabrikam', at: NOW });
    assert.ok(isFollowed(m, a) && isFavorite(m, a));
    const { marks, tag } = createTag(m, '  Morgan  ');
    assert.deepEqual(tag, { id: tag.id, name: 'Morgan', color: TAG_COLORS[0] });
    m = addTag(marks, a, tag.id, NOW);
    m = setFavorite(m, a, false, NOW);
    assert.ok(isFollowed(m, a) && !isFavorite(m, a), 'still tagged');
    m = removeTag(m, a, tag.id, NOW);
    assert.equal(m.pos['100001|95890'], undefined, 'neither starred nor tagged: no longer followed');
    assert.deepEqual(setFavorite(emptyMarks(), { company: '100001', number: '' }, true).pos, {}, 'not a PO: nothing kept');
  });

  it('a tag is in use on a PO shown or on one a backup brought that Talentia has not shown yet', () => {
    const { marks, tag } = createTag(emptyMarks(), 'Q4');
    assert.equal(tagInUse(marks, tag.id), false);
    assert.equal(tagInUse(addTag(marks, po('1'), tag.id, NOW), tag.id), true);
    assert.equal(tagInUse({ ...marks, pending: [{ tags: [tag.id] }] }, tag.id), true, 'held by a pending mark');
  });

  it('marks a colleague\'s PO managed by the user, on its own or with a star and tags; never one of the user\'s own', () => {
    const theirs = { ...po('95890', 'PRJ-01103 - Fabrikam'), mine: false };
    let m = setManaged(emptyMarks(), theirs, true, NOW);
    assert.deepEqual(m.pos['100001|95890'], { fav: false, tags: [], managed: true, desc: 'PRJ-01103 - Fabrikam', at: NOW });
    assert.ok(isManaged(m, theirs) && !isFollowed(m, theirs), 'managed, not followed');
    assert.ok(matchesMarks(m, theirs, { managed: true }) && !matchesMarks(m, { ...po('1'), mine: false }, { managed: true }));
    // Its owner set to the user since (1.67): theirs now, still shown by "Managed by me", as its count says.
    assert.ok(matchesMarks(m, { ...theirs, mine: true }, { managed: true }) && !isManaged(m, { ...theirs, mine: true }));
    const { marks, tag } = createTag(m, 'Q4');
    m = setFavorite(addTag(marks, theirs, tag.id), theirs, true);
    m = deleteTag(setFavorite(m, theirs, false), tag.id);
    assert.ok(isManaged(m, theirs), 'its star and tags gone: still managed');
    assert.equal(markCounts(m).managed, 1);
    m = setManaged(m, theirs, false, NOW);
    assert.equal(m.pos['100001|95890'], undefined, 'nothing left: forgotten');
    const mine = { ...po('2'), mine: true };
    assert.deepEqual(setManaged(emptyMarks(), mine, true).pos, {}, 'the user\'s own counts as Mine already');
    assert.ok(!isManaged({ tags: [], pos: { '100001|2': { fav: false, tags: [], managed: true, desc: '', at: 1 } }, pending: [] }, mine));
    const read = marksOf({ tags: [], pos: { '100001|3': { fav: false, tags: [], managed: 'yes', desc: 'x' }, '100001|4': { fav: true, tags: [], managed: false, desc: 'y' } }, pending: [] });
    assert.deepEqual(Object.keys(read.pos), ['100001|4'], 'managed only when true');
    assert.equal('managed' in read.pos['100001|4'], false, 'kept as earlier versions wrote it');
  });

  it('names tags once each, gives them distinct colours, renames, recolours and deletes them from every PO', () => {
    let m = emptyMarks();
    const ids = [];
    for (const name of ['Morgan', 'Receptions', 'Cyber']) {
      const out = createTag(m, name);
      m = out.marks;
      ids.push(out.tag.id);
    }
    assert.deepEqual(m.tags.map((tg) => tg.color), TAG_COLORS.slice(0, 3));
    assert.equal(createTag(m, 'morgan').tag.id, ids[0], 'a name in use is that tag');
    assert.equal(tagProblem('MORGAN', m.tags), 'taken');
    assert.equal(tagProblem('MORGAN', m.tags, ids[0]), null, 'renaming a tag to itself');
    assert.equal(tagProblem('   ', m.tags), 'empty');
    assert.equal(tagProblem('x'.repeat(31), m.tags), 'long');
    assert.equal(cleanTagName('A\u200bn\tl\u202eya'), 'An lya', 'no invisible or reversing characters');
    m = renameTag(m, ids[1], 'Réceptions');
    m = renameTag(m, ids[1], 'Cyber');
    assert.equal(m.tags[1].name, 'Réceptions', 'a name in use is refused');
    m = recolorTag(m, ids[1], 'pink');
    m = recolorTag(m, ids[1], 'gold');
    assert.equal(m.tags[1].color, 'pink');
    const a = po('1');
    const b = po('2');
    m = addTag(addTag(m, a, ids[0]), b, ids[0]);
    m = setFavorite(m, b, true);
    assert.deepEqual(markCounts(m), { favorites: 1, managed: 0, tags: { [ids[0]]: 2, [ids[1]]: 0, [ids[2]]: 0 } });
    m = deleteTag(m, ids[0]);
    assert.deepEqual([m.tags.length, Object.keys(m.pos)], [2, ['100001|2']], 'the starred PO stays, the other goes');
  });

  it('keeps at most 10 tags on a PO and 50 tags in all', () => {
    let m = emptyMarks();
    for (let i = 0; i < MARK_LIMITS.tags + 2; i++) m = createTag(m, `t${i}`).marks;
    assert.equal(m.tags.length, MARK_LIMITS.tags);
    assert.equal(createTag(m, 'one more').tag, null);
    const a = po('1');
    for (const tg of m.tags) m = addTag(m, a, tg.id);
    assert.equal(m.pos['100001|1'].tags.length, MARK_LIMITS.tagsPerPo);
  });

  it('filters: favorites only, and/or POs with any of the chosen tags', () => {
    let m = createTag(createTag(emptyMarks(), 'A', { id: 'g_a' }).marks, 'B', { id: 'g_b' }).marks;
    const [one, two, three] = [po('1'), po('2'), po('3')];
    m = setFavorite(addTag(m, one, 'g_a'), one, true);
    m = addTag(m, two, 'g_b');
    const shown = (f) => [one, two, three].filter((o) => matchesMarks(m, o, f)).map((o) => o.number);
    assert.deepEqual(shown({}), ['1', '2', '3']);
    assert.deepEqual(shown({ favorites: true }), ['1']);
    assert.deepEqual(shown({ tags: ['g_a', 'g_b'] }), ['1', '2']);
    assert.deepEqual(shown({ favorites: true, tags: ['g_b'] }), []);
  });

  it('reads what this browser holds whatever it is: anything unreadable is left out', () => {
    const m = marksOf({
      tags: [{ id: 'g_a', name: 'A', color: 'pink' }, { id: '__proto__', name: 'B' }, { id: 'g_c', name: 'a' }, { id: 'g_d', name: 'D', color: 'gold' }, 'x'],
      pos: { '100001|1': { fav: true, tags: ['g_a', 'g_zz'] }, 'not a key': { fav: true }, '100001|2': { fav: false, tags: [] } },
      pending: [{ salt: 'short', ref: 'x', fav: true }, { salt: 'abcdefghijklmnop', ref: 'a'.repeat(64), fav: true, tags: [] }],
    });
    assert.deepEqual(m.tags.map((tg) => [tg.id, tg.color]), [['g_a', 'pink'], ['g_d', TAG_COLORS[0]]]);
    assert.deepEqual(Object.keys(m.pos), ['100001|1']);
    assert.deepEqual(m.pos['100001|1'].tags, ['g_a']);
    assert.equal(m.pending.length, 1);
    assert.deepEqual(marksOf(null), emptyMarks());
    assert.deepEqual([splitKey('100001|96001'), splitKey('|96001'), splitKey('100001|x'), splitKey('nope')], [['100001', '96001'], ['', '96001'], null, null]);
  });
});

describe('fingerprints', () => {
  it('are SHA-256 of the salt, company, PO number and description, spaces and case aside', async () => {
    const salt = 'abcdefghijklmnop';
    const expected = createHash('sha256').update(['easy-po:po:1', salt, '100001', '96001', 'prj-01001 - data consultant - l. girard'].join('\n')).digest('hex');
    assert.equal(await poFingerprint(salt, '100001', '96001', 'PRJ-01001 - Data  Consultant - L. GIRARD '), expected);
    assert.notEqual(await poFingerprint('bcdefghijklmnopq', '100001', '96001', 'PRJ-01001 - Data Consultant - L. GIRARD'), expected, 'another file, another fingerprint');
    assert.notEqual(await poFingerprint(salt, '100001', '96002', 'PRJ-01001 - Data Consultant - L. GIRARD'), expected);
    assert.match(newSalt(), /^[A-Za-z0-9_-]{22}$/);
    assert.notEqual(newSalt(), newSalt());
  });

  it('a backup holds fingerprints only, in no particular order; a PO whose description is unknown stays here', async () => {
    const marks = { tags: [{ id: 'g_a', name: 'Morgan', color: 'violet' }], pos: {
      '100001|95890': { fav: true, tags: ['g_a'], desc: 'Fabrikam - Conseils', at: NOW },
      '100001|95000': { fav: true, tags: [], desc: '', at: NOW },
    }, pending: [{ salt: 'zyxwvutsrqponmlk', ref: 'b'.repeat(64), fav: false, tags: ['g_a'], period: null, at: NOW }] };
    const periods = { '100001|95872': { start: '2026-10-01', end: '2026-12-31', at: NOW }, '100001|95873': { start: 'x', end: 'y' } };
    const { section, skipped } = await exportMarks({ marks, periods, orders: [po('95872', 'Contoso Q4')] }, { salt: 'abcdefghijklmnop' });
    assert.equal(skipped, 1, '95000 has no description: not fingerprinted, kept in this browser');
    assert.equal(section.items.length, 3);
    assert.deepEqual(section.items.map((x) => x.ref), [...section.items.map((x) => x.ref)].sort());
    const text = JSON.stringify(section);
    for (const leak of ['95890', '95872', '95000', 'Fabrikam', 'Contoso', '100001']) assert.ok(!text.includes(leak), leak);
    assert.equal(section.items.find((x) => x.salt === 'zyxwvutsrqponmlk').tags[0], 'g_a', 'a mark still waiting for its PO travels as it came');
    const read = readMarksSection(JSON.parse(text), { fail: (w) => { throw new Error(JSON.stringify(w)); }, readDate: (v) => (v ? Date.parse(v) : null) });
    const hits = await matchFingerprints(read.items, [po('95890', 'Fabrikam - Conseils'), po('95872', 'Contoso Q4')]);
    assert.deepEqual(hits.filter(Boolean).map((x) => x.key).sort(), ['100001|95872', '100001|95890']);
  });

  it('a PO managed by the user travels as a fingerprint too, found again or waiting for its PO, and merges once', async () => {
    const marks = { tags: [], pos: { '100001|95890': { fav: false, tags: [], managed: true, desc: 'Fabrikam - Conseils', at: NOW } }, pending: [] };
    const { section } = await exportMarks({ marks }, { salt: 'abcdefghijklmnop' });
    assert.deepEqual(Object.keys(section.items[0]).sort(), ['managed', 'ref', 'setAt']);
    const fail = (w) => { throw new Error(JSON.stringify(w)); };
    const read = readMarksSection(section, { fail, readDate: (v) => (v ? Date.parse(v) : null) });
    assert.equal(read.items[0].managed, true);
    assert.throws(() => readMarksSection({ ...section, items: [{ ...section.items[0], managed: 'yes' }] }, { fail, readDate: () => null }));
    const merged = mergeMarks(emptyMarks(), {}, [{ key: '100001|95890', desc: 'Fabrikam - Conseils', fav: false, tags: [], managed: true, at: NOW }]);
    assert.deepEqual([merged.changed, merged.marks.pos['100001|95890'].managed], [1, true]);
    assert.equal(mergeMarks(merged.marks, {}, [{ key: '100001|95890', desc: 'x', fav: false, tags: [], managed: true, at: NOW }]).changed, 0, 'once');
    const waiting = addPending([], [{ salt: 'abcdefghijklmnop', ref: section.items[0].ref, fav: false, tags: [], managed: true, period: null, at: NOW }]);
    assert.equal(waiting.added, 1);
    const found = [{ salt: 'abcdefghijklmnop', ref: section.items[0].ref, key: '100001|95890', desc: 'Fabrikam - Conseils' }];
    const resolved = resolvePending({ tags: [], pos: {}, pending: waiting.pending }, {}, found);
    assert.deepEqual([resolved.resolved, resolved.marks.pos['100001|95890'].managed], [1, true]);
  });

  it('merging adds what is new: a star stays one, tags add up, a period already set stays', () => {
    const base = { tags: [{ id: 'g_a', name: 'A', color: 'blue' }, { id: 'g_b', name: 'B', color: 'red' }], pos: { '100001|1': { fav: false, tags: ['g_a'], desc: 'One', at: 1 } }, pending: [] };
    const periods = { '100001|1': { start: '2026-01-01', end: '2026-03-31', at: 1 } };
    const out = mergeMarks(base, periods, [
      { key: '100001|1', desc: 'One', fav: true, tags: ['g_b', 'g_unknown'], period: { start: '2026-04-01', end: '2026-06-30' }, at: 2 },
      { key: '100001|2', desc: 'Two', fav: false, tags: [], period: { start: '2026-04-01', end: '2026-06-30' }, at: 2 },
    ]);
    assert.deepEqual(out.marks.pos['100001|1'], { fav: true, tags: ['g_a', 'g_b'], desc: 'One', at: 2 });
    assert.deepEqual(out.periods['100001|1'], periods['100001|1'], 'kept');
    assert.deepEqual(out.periods['100001|2'], { start: '2026-04-01', end: '2026-06-30', at: 2, desc: 'Two' });
    assert.equal(out.changed, 2);
    const { map, add } = mapTags([{ id: 'x1', name: 'a', color: 'teal' }, { id: 'x2', name: 'New', color: 'teal' }], base.tags, { newId: () => 'g_new' });
    assert.deepEqual([map.get('x1'), map.get('x2'), add], ['g_a', 'g_new', [{ id: 'g_new', name: 'New', color: 'teal' }]]);
  });

  it('a mark waiting for its PO keeps waiting while there is no room for one more followed PO: nothing is lost', () => {
    const pos = Object.fromEntries(Array.from({ length: MARK_LIMITS.pos }, (_, i) => [`100001|${i + 1}`, { fav: true, tags: [], desc: `PO ${i + 1}`, at: 1 }]));
    const waiting = { salt: 'abcdefghijklmnop', ref: 'a'.repeat(64), fav: true, tags: [], period: { start: '2026-10-01', end: '2026-12-31' }, at: 2 };
    const found = [{ salt: waiting.salt, ref: waiting.ref, key: '100001|99999', desc: 'New one' }];
    const full = resolvePending({ tags: [], pos, pending: [waiting] }, {}, found);
    assert.deepEqual([full.resolved, full.changed, full.marks.pending, full.marks.pos['100001|99999']], [0, 1, [waiting], undefined]);
    assert.deepEqual(full.periods['100001|99999'], { start: '2026-10-01', end: '2026-12-31', at: 2, desc: 'New one' }, 'a period needs no room');
    const freed = { ...full.marks, pos: { ...full.marks.pos } };
    delete freed.pos['100001|1'];
    const room = resolvePending(freed, full.periods, found);
    assert.deepEqual([room.resolved, room.marks.pending.length, room.marks.pos['100001|99999'].fav], [1, 0, true], 'room again: matched then');
    assert.equal(room.periods['100001|99999'], full.periods['100001|99999'], 'its period is not set twice');
  });

  it('marks waiting for the same PO merge: a star stays one, tags add up, the first period stays; past the limit, counted', () => {
    const salt = 'abcdefghijklmnop';
    const a = { salt, ref: 'a'.repeat(64), fav: false, tags: ['g_a'], period: { start: '2026-01-01', end: '2026-03-31' }, at: 1 };
    const out = addPending([a], [
      { salt, ref: 'a'.repeat(64), fav: true, tags: ['g_b'], period: { start: '2026-04-01', end: '2026-06-30' }, at: 2 },
      { salt, ref: 'a'.repeat(64), fav: true, tags: ['g_a'], period: null, at: 3 },
      { salt, ref: 'b'.repeat(64), fav: false, tags: [], period: null, at: 3 },
      { salt, ref: 'c'.repeat(64), fav: true, tags: [], period: null, at: 3 },
    ]);
    assert.deepEqual(out.pending, [{ ...a, fav: true, tags: ['g_a', 'g_b'], at: 2 }, { salt, ref: 'c'.repeat(64), fav: true, tags: [], period: null, at: 3 }]);
    assert.deepEqual([out.added, out.grown, out.full.length], [1, 1, 0]);
    const crowd = Array.from({ length: MARK_LIMITS.pending }, (_, i) => ({ salt, ref: i.toString(16).padStart(64, '0'), fav: true, tags: [], period: null, at: 1 }));
    const over = addPending(crowd, [{ salt, ref: 'd'.repeat(64), fav: true, tags: [], period: null, at: 1 }]);
    assert.deepEqual([over.added, over.full.length, over.pending.length], [0, 1, MARK_LIMITS.pending]);
  });

  it('a file never makes PO Boost fingerprint for long: few salts, a bounded number of fingerprints, stopped when superseded', async () => {
    const salts = Array.from({ length: MARK_LIMITS.salts + 1 }, (_, i) => `salt-${String(i).padStart(11, '0')}`);
    const item = (salt, i) => ({ salt, ref: i.toString(16).padStart(64, '0'), favorite: true });
    const fail = (w) => { throw new Error(JSON.stringify(w)); };
    const read = (list) => readMarksSection({ tags: [], items: list }, { fail, readDate: () => null });
    assert.equal(read(salts.slice(0, -1).map(item)).items.length, MARK_LIMITS.salts);
    assert.throws(() => read(salts.map(item)), /marks/, 'one salt more than a few files would bring: refused');
    // Waiting marks: no salt beyond the limit.
    const waiting = salts.slice(0, -1).map((salt, i) => ({ salt, ref: i.toString(16).padStart(64, '0'), fav: true, tags: [], period: null, at: 1 }));
    const more = addPending(waiting, [{ salt: salts.at(-1), ref: 'e'.repeat(64), fav: true, tags: [], period: null, at: 1 }]);
    assert.deepEqual([more.added, more.full.length], [0, 1]);
    // A budget of fingerprints; an aborted match stops at once.
    const orders = [po('95890', 'Fabrikam'), po('95872', 'Contoso')];
    const entries = [{ salt: salts[0], ref: await poFingerprint(salts[0], '100001', '95872', 'Contoso') }];
    assert.deepEqual(await matchFingerprints(entries, orders, { budget: 1 }), [null], 'only the first PO fingerprinted');
    assert.equal((await matchFingerprints(entries, orders))[0]?.key, '100001|95872');
    const stop = new AbortController();
    stop.abort();
    assert.deepEqual(await matchFingerprints([{ ...entries[0], salt: salts[1] }], orders, { signal: stop.signal }), [null]);
  });

  it('keeps the descriptions of followed POs as Talentia gives them now (spaces and case aside): a renamed PO still matches', async () => {
    const marks = { tags: [], pos: { '100001|1': { fav: true, tags: [], desc: 'Old name', at: 1 }, '100001|2': { fav: true, tags: [], desc: 'Same  NAME', at: 1 } }, pending: [] };
    const periods = { '100001|1': { start: '2026-01-01', end: '2026-03-31', at: 1 }, '100001|3': { start: 'x' } };
    const orders = [po('1', 'New name'), po('2', 'same name'), po('3', 'Three')];
    const out = withDescriptions(marks, periods, orders);
    assert.equal(out.changed, 2);
    assert.deepEqual([out.marks.pos['100001|1'].desc, out.periods['100001|1'].desc], ['New name', 'New name']);
    assert.equal(out.marks.pos['100001|2'].desc, 'Same  NAME', 'the same for its fingerprint: not written again');
    assert.deepEqual(out.periods['100001|3'], { start: 'x' }, 'unreadable: left as it is');
    assert.equal(withDescriptions(out.marks, out.periods, orders).changed, 0);
    // A backup made before that takes Talentia's description over the one kept.
    const salt = 'abcdefghijklmnop';
    const { section } = await exportMarks({ marks, orders }, { salt });
    const hits = await matchFingerprints(section.items.map((x) => ({ ...x, salt })), orders);
    assert.equal(hits.filter(Boolean).length, 2);
  });
});
