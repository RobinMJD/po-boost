// A PO's attributes as its texts say them (1.97, lib/po-attributes.js): one text or several, a part missing, a text changed
// by hand, what two people changed merged, what this browser knows and what waits in it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  attributeTexts, attributeNotesOf, newSetId, setTime, mergeChanges, valuesOf, withCachedAttributes, withWaiting, settleWaiting, knownAttributes, seenAttributes,
} from '../../../extension/lib/po-attributes.js';
import { untickGone } from '../../../extension/ui/attribute-missing.js';
import { MAX_TEXT, sentLength } from '../../../extension/lib/shared-notes.js';
import { technicalKind } from '../../../extension/lib/po-links.js';

const ORDER = { company: '999001', number: '97501' };
const KEY = '999001|97501';
const by = { login: 'jsmith', name: 'J. SMITH' };
const entry = (key, value, kind = 'text') => ({ key, kind, name: { en: key.toUpperCase(), fr: key.toUpperCase() }, value });
const write = (entries, set) => attributeTexts(ORDER, { entries, by, on: '2026-12-28', ...(set ? { set } : {}) });
const asNotes = (texts, from = 1) => texts.map((t, i) => ({ id: String(from + i), ...t }));
const MANY = Array.from({ length: 12 }, (_, i) => entry(`a${i}`, `${'é'.repeat(190)}${i}`));
const change = (value, kind = 'text') => ({ kind, name: { en: 'A', fr: 'A' }, value });

describe('the texts', () => {
  it('writes them readable, and reads them back', async () => {
    const entries = [{ key: 'purchase-type', kind: 'list', name: { en: 'Type of purchase', fr: 'Type d’achat' }, value: 'Licences' }, entry('ok', 'yes', 'yesno')];
    const { texts, set } = await write(entries);
    assert.equal(texts.length, 1);
    assert.deepEqual(texts[0].text.split('\n').slice(0, 4), [
      'Type d’achat / Type of purchase [purchase-type, list] : Licences', 'OK [ok, yesno] : Oui / Yes', 'Défini par / Set by : J. SMITH (jsmith), 2026-12-28',
      'Géré par PO Boost : modifiez-les depuis PO Boost. / Managed by PO Boost: change them from PO Boost.']);
    const found = await attributeNotesOf(asNotes(texts), ORDER);
    assert.deepEqual([found.state, found.set, found.by, found.entries], ['ok', set, by, entries]);
    assert.equal(technicalKind(texts[0]), 'attributes');
    // Another PO's text copied here is not this one's.
    assert.equal((await attributeNotesOf(asNotes(texts), { ...ORDER, number: '97502' })).state, 'unverified');
  });
  it('spreads them over several texts, a value never split; one missing says incomplete', async () => {
    const { texts } = await write(MANY);
    assert.ok(texts.length > 2);
    for (const t of texts) assert.ok(sentLength(t.text) <= MAX_TEXT);
    const notes = asNotes(texts);
    assert.deepEqual((await attributeNotesOf([...notes].reverse(), ORDER)).entries, MANY);
    const found = await attributeNotesOf(notes.filter((_, i) => i !== 1), ORDER);
    assert.deepEqual([found.state, found.missing], ['incomplete', [2]]);
  });
  it('counts the newest whole set: a write cut short leaves the one before', async () => {
    const old = await write([entry('a', 'before')], newSetId({ now: 1000000000000 }));
    const next = await write(MANY, newSetId({ now: 1000000000001 }));
    const cut = await attributeNotesOf([...asNotes(old.texts), ...asNotes(next.texts.slice(1), 10)], ORDER);
    assert.deepEqual([cut.state, valuesOf(cut.entries), cut.others.length], ['ok', { a: 'before' }, next.texts.length - 1]);
    const whole = await attributeNotesOf([...asNotes(old.texts), ...asNotes(next.texts, 10)], ORDER);
    assert.deepEqual([whole.set, whole.others.map((x) => x.set)], [next.set, [old.set]]);
  });
  it('says when a text was changed by hand, or could not be read whole', async () => {
    const { texts } = await write([entry('a', 'one')]);
    const [note] = asNotes(texts);
    const edited = await attributeNotesOf([{ ...note, text: note.text.replace('one', 'two') }], ORDER);
    assert.deepEqual([edited.state, valuesOf(edited.entries)], ['unverified', { a: 'two' }]);
    // A line someone added, wherever it is (1.98: those after the signature were not seen).
    for (const text of [`${note.text}\nMind the gap`, note.text.replace('\n', '\nMind the gap\n'), note.text.replace(/\n(\[PO)/, '\nMind the gap\n$1')]) {
      const got = await attributeNotesOf([{ ...note, text }], ORDER);
      assert.deepEqual([got.state, valuesOf(got.entries), got.texts], ['unverified', { a: 'one' }, [{ text, added: ['Mind the gap'] }]]);
    }
    const cut = await attributeNotesOf([{ ...note, text: 'A [a, text] : one', cut: true }], ORDER);
    assert.deepEqual([cut.state, cut.unread], ['none', true]);
  });
  it('checks a text whose period is in the earlier spelling, and reads it as the same period', async () => {
    // As written before the year came first.
    const texts = [{ title: 'PO Boost · Attributs / Attributes', text: [
      'PERIOD [period, period] : Q4 2026-Q1 2027',
      'A [a, text] : one',
      'Défini par / Set by : J. SMITH (jsmith), 2026-12-28',
      'Géré par PO Boost : modifiez-les depuis PO Boost. / Managed by PO Boost: change them from PO Boost.',
      '[PO Boost attributes v1 · 1/1 · my7sadqwpw8 · ZIXSKHS2heorrt9c13F9-CWT]',
    ].join('\n') }];
    const found = await attributeNotesOf(asNotes(texts), ORDER);
    assert.deepEqual([found.state, valuesOf(found.entries)], ['ok', { period: '2026 Q4 - 2027 Q1', a: 'one' }]);
    const [note] = asNotes(texts);
    assert.equal((await attributeNotesOf([{ ...note, text: note.text.replace('Q1 2027', 'Q2 2027') }], ORDER)).state, 'unverified');
    const said = change('2026 Q4 - 2027 Q1', 'period');
    assert.deepEqual(mergeChanges([entry('period', 'Q4 2026-Q1 2027', 'period')], { period: said }, { period: '2026' }).conflicts, [], 'two people, one period');
    assert.equal(mergeChanges(found.entries, { period: change('2027', 'period') }, { period: 'Q4 2026-Q1 2027' }).conflicts.length, 0, 'not changed since');
  });
  it('orders sets even from a computer whose clock is late', () => {
    const theirs = newSetId({ now: 2000000000000 });
    assert.ok(setTime(newSetId({ now: 1000000000000, after: theirs })) > setTime(theirs));
  });
});

describe('two people', () => {
  const held = [entry('a', 'theirs'), entry('b', 'b')];
  it('keep both when they changed different attributes', () => {
    const { entries, conflicts } = mergeChanges(held, { b: change('mine') }, { a: 'a', b: 'b' });
    assert.deepEqual([valuesOf(entries), conflicts], [{ a: 'theirs', b: 'mine' }, []]);
  });
  it('are asked when they changed the same one to two values, removed included', () => {
    const { entries, conflicts, changed } = mergeChanges(held, { a: change('mine') }, { a: 'a', b: 'b' });
    assert.deepEqual([valuesOf(entries).a, changed, conflicts.map((c) => [c.key, c.base, c.mine, c.theirs])], ['theirs', false, [['a', 'a', 'mine', 'theirs']]]);
    assert.equal(mergeChanges([entry('b', 'b')], { a: change('mine') }, { a: 'a' }).conflicts.length, 1, 'removed by the other');
    assert.equal(mergeChanges(held, { a: change('theirs') }, { a: 'a' }).conflicts.length, 0, 'the same value');
  });
  it('are asked too when the PO was not read before', () => {
    assert.equal(mergeChanges(held, { a: change('mine') }, null).conflicts.length, 1);
    assert.equal(mergeChanges(held, { c: change('mine') }, null).conflicts.length, 0);
  });
});

describe('what this browser knows', () => {
  it('never says empty for a PO not read, nor from a read of some of its texts', async () => {
    assert.equal(knownAttributes(KEY).state, 'unread');
    const none = await attributeNotesOf([], ORDER);
    assert.deepEqual(withCachedAttributes({}, ORDER, none, { partial: true }), {});
    const cache = withCachedAttributes({}, ORDER, none);
    assert.equal(knownAttributes(KEY, { cache }).state, 'none');
    const { texts } = await write([entry('x-new', 'one')]);
    const read = withCachedAttributes(cache, ORDER, await attributeNotesOf(asNotes(texts), ORDER));
    assert.deepEqual(valuesOf(knownAttributes(KEY, { cache: withCachedAttributes(read, ORDER, none, { partial: true }) }).entries), { 'x-new': 'one' });
    assert.deepEqual(seenAttributes(read), { 'x-new': { kind: 'text', name: { en: 'X-NEW', fr: 'X-NEW' } } });
  });
  it('shows what waits over what Talentia said, and forgets it once Talentia holds it', () => {
    let waiting = withWaiting({}, ORDER, { a: change('one'), b: change('two') }, { by });
    assert.deepEqual(valuesOf(knownAttributes(KEY, { waiting }).entries), { a: 'one', b: 'two' });
    waiting = settleWaiting(waiting, KEY, [entry('a', 'one')]);
    assert.deepEqual(Object.keys(waiting[KEY].changes), ['b']);
    assert.deepEqual(settleWaiting(waiting, KEY, [entry('b', 'two')]), {});
  });
  it('keeps what was seen at the first change, until the user chooses', () => {
    let waiting = withWaiting({}, ORDER, { a: change('one') }, { base: { a: 'zero' } });
    waiting = withWaiting(waiting, ORDER, { a: change('two') }, { base: { a: 'later' } });
    assert.deepEqual(waiting[KEY].base, { a: 'zero' });
    assert.deepEqual(withWaiting(waiting, ORDER, { a: change('two') }, { base: { a: 'theirs' }, chosen: true })[KEY].base, { a: 'theirs' });
  });
});

describe('the ticked rows of Missing values', () => {
  it('are pruned in one pass, however many are listed', () => {
    for (const size of [5000, 20000]) {
      let reads = 0;
      const rows = Array.from({ length: size }, (_, i) => ({ get key() { reads += 1; return `999001|${i}`; } }));
      const ticked = new Set([...Array.from({ length: size }, (_, i) => `999001|${i}`), '999001|gone']);
      untickGone(ticked, rows);
      assert.equal(ticked.size, size);
      assert.ok(!ticked.has('999001|gone'));
      assert.equal(reads, size);
      untickGone(ticked, rows.slice(0, 10));
      assert.equal(ticked.size, 10, 'a narrower list keeps only what it still holds');
    }
  });
});
