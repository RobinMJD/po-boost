// Linked POs (1.70, lib/po-links.js, lib/continuation.js): the text written on each PO and read back (signed, in its
// limits), many to many, the chain both ways with loops cut, what waits in this browser, whether a new PO continues the
// one it was made from, and which shared notes are PO Boost's technical ones. Made-up data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  linksText, parseLinksText, linkNotesOf, withCachedLinks, linkCacheOf, pendingOf, withPendingChange, applyPending, linkGraph, linkState, chainOf, wouldLoop,
  technicalKind, technicalShown, LINKS_TITLE, MAX_LINKS, CHAIN,
} from '../../../extension/lib/po-links.js';
import { continuationOf, basisOf, descriptionLikeness } from '../../../extension/lib/continuation.js';
import { ownerText } from '../../../extension/lib/owner.js';
import { sentLength, MAX_TEXT } from '../../../extension/lib/shared-notes.js';

const po = (number, company = '999001') => ({ company, number });
const by = { login: 'jdoe', name: 'John DOE' };
const note = (id, { title, text }, at = Number(id)) => ({ id: String(id), title, text, createdAt: at, modifiedAt: at });

describe('linked POs: the text', () => {
  it('is plain bilingual lines, signed, read back as written; another company named, its own not', async () => {
    const order = po('97002');
    const sent = await linksText(order, { previous: [po('97001'), po('96990', '999002')], next: [po('97010')], by, on: '2026-12-11' });
    assert.equal(sent.title, LINKS_TITLE);
    const lines = sent.text.split('\n');
    assert.equal(lines[0], 'Précédente(s) / Previous : 97001, 96990 (999002)');
    assert.equal(lines[1], 'Suivante(s) / Next : 97010');
    assert.equal(lines[2], 'Défini par / Set by : John DOE (jdoe), 2026-12-11');
    assert.match(lines[4], /^\[PO Boost links v1 · [A-Za-z0-9_-]{24}\]$/);
    const out = await linkNotesOf([note(5, sent)], order);
    assert.equal(out.links.verified, true);
    assert.deepEqual([out.links.previous, out.links.next, out.links.by, out.links.on], [[po('97001'), po('96990', '999002')], [po('97010')], by, '2026-12-11']);
    // Edited by hand (a number changed), copied to another PO: not verified.
    const edited = note(6, { ...sent, text: sent.text.replace('97010', '97011') }, 99);
    const hand = await linkNotesOf([edited], order);
    assert.deepEqual([hand.links.verified, hand.links.next], [false, [po('97011')]]);
    assert.equal((await linkNotesOf([note(5, sent)], po('97003'))).links.verified, false, 'another PO\'s');
    // A line someone added, before the signature or after it (1.98): not verified, that line told apart.
    for (const text of [`${sent.text}\nAsk Jane`, sent.text.replace('\n', '\nAsk Jane\n')]) {
      const { links, texts } = await linkNotesOf([note(5, { ...sent, text })], order);
      assert.deepEqual([links.verified, links.next, texts[0].parsed.added], [false, [po('97010')], ['Ask Jane']]);
    }
    // The newest verified one counts; an empty side said "—".
    const empty = await linksText(order, { previous: [], next: [po('97010')], by, on: '2026-12-12' });
    assert.match(empty.text, /^Précédente\(s\) \/ Previous : —$/m);
    const both = await linkNotesOf([note(5, sent, 1), note(7, empty, 2), edited], order);
    assert.deepEqual([both.note.id, both.links.previous, both.others.map((n) => n.id)], ['7', [], ['6', '5']]);
    assert.equal(parseLinksText(note(8, { title: 'Meeting', text: 'Next : Monday' }), order), null, 'a colleague\'s note');
  });

  it('holds 20 links each side at most, within Talentia\'s 1,000 characters, never the PO itself', async () => {
    const order = po('97002', '999001');
    const many = (n, company) => Array.from({ length: n }, (_, i) => po(String(900000 + i), company));
    const full = await linksText(order, { previous: many(MAX_LINKS, '999002'), next: many(MAX_LINKS, '999003'), by: { login: 'a'.repeat(20), name: 'N'.repeat(40) }, on: '2026-12-11' });
    assert.ok(sentLength(full.text) <= MAX_TEXT, `${sentLength(full.text)}`);
    await assert.rejects(linksText(order, { previous: many(MAX_LINKS + 1), next: [], by, on: '2026-12-11' }), (e) => e.code === 'tooMany');
    await assert.rejects(linksText(order, { previous: [order], next: [], by, on: '2026-12-11' }), (e) => e.code === 'self');
    await assert.rejects(linksText(order, { previous: [], next: [], on: '2026-12-11' }), (e) => e.code === 'who');
  });

  it('tells PO Boost\'s technical notes (owner, links; verified or not) from the others; hidden unless chosen', async () => {
    const owner = await ownerText(po('97002'), { login: 'jroe', name: 'Jane ROE', by, on: '2026-12-01' });
    const links = await linksText(po('97002'), { previous: [po('97001')], next: [], by, on: '2026-12-11' });
    assert.deepEqual([technicalKind(owner), technicalKind(links), technicalKind({ ...links, text: links.text.replace('97001', '97000') }),
      technicalKind({ title: 'Delivery', text: 'Monday' })], ['owner', 'links', 'links', null]);
    assert.deepEqual([technicalShown({}), technicalShown({ technicalNotes: true }), technicalShown({ technicalNotes: 'yes' })], [false, true, false]);
  });
});

describe('linked POs: many to many, both sides, waiting', () => {
  it('knows each link from either side, its state, and the chain both ways (loops cut)', () => {
    const rec = (previous, next, verified = true) => ({ record: { previous, next, by, on: '2026-12-11', verified, noteId: '1' }, readAt: 1 });
    // 97001 split into 97002, 97003, 97004; 97002 and 97005 merged into 97006; 97006 → 97001 would loop (said by hand).
    const cache = linkCacheOf({
      '999001|97001': rec([], [po('97002'), po('97003'), po('97004')]),
      '999001|97002': rec([po('97001')], [po('97006')]),
      '999001|97003': rec([], []),
      '999001|97006': rec([po('97002'), po('97005')], [po('97001')], false),
    });
    const pending = pendingOf(withPendingChange({}, po('97005'), 'next', po('97006'), true, { by }));
    const edges = linkGraph({ cache, pending });
    const state = (a, b) => linkState(edges.get(`999001|${a}>999001|${b}`));
    assert.deepEqual(state('97001', '97002'), { state: 'both' });
    assert.equal(state('97001', '97003').state, 'oneSided', 'its text read, without it');
    assert.equal(edges.get('999001|97001>999001|97003').read.to, true);
    assert.equal(edges.get('999001|97001>999001|97004').read.to, false, 'not read yet');
    assert.equal(state('97005', '97006').state, 'pending');
    assert.equal(state('97006', '97001').state, 'unverified');
    const chain = chainOf(po('97002'), edges);
    // 97006 says 97001 follows it (a loop, by hand): each way, each PO once.
    assert.deepEqual(chain.previous.map((x) => [x.ref.number, x.depth, x.via.number]), [['97001', 1, '97002'], ['97006', 2, '97001'], ['97005', 3, '97006']]);
    assert.deepEqual(chain.next.map((x) => [x.ref.number, x.depth]), [['97006', 1], ['97001', 2], ['97003', 3], ['97004', 3]], 'the loop cut each way');
    assert.deepEqual(chainOf(po('97001'), edges).next.filter((x) => x.depth === 1).map((x) => x.ref.number), ['97002', '97003', '97004'], 'split in three');
    for (const side of ['previous', 'next']) {
      const all = chain[side].map((x) => x.ref.number);
      assert.equal(new Set(all).size, all.length, 'each PO once each way');
    }
    assert.equal(wouldLoop(po('97004'), po('97001'), edges), true, '97004 already follows 97001');
    assert.equal(wouldLoop(po('97003'), po('97004'), edges), false);
    assert.equal(wouldLoop(po('97001'), po('97001'), edges), true);
    assert.ok(CHAIN.depth >= 5);
  });

  it('keeps what waits per PO: a change cancels its opposite, applied over what its text says', () => {
    let v = withPendingChange({}, po('97001'), 'next', po('97002'), true, { by, now: 1 });
    v = withPendingChange(v, po('97001'), 'next', po('97003'), true, { by, now: 2 });
    assert.deepEqual(pendingOf(v)['999001|97001'].add.next, [po('97002'), po('97003')]);
    v = withPendingChange(v, po('97001'), 'next', po('97002'), false, { by, now: 3 });
    assert.deepEqual([pendingOf(v)['999001|97001'].add.next, pendingOf(v)['999001|97001'].remove.next], [[po('97003')], [po('97002')]]);
    assert.deepEqual(applyPending({ previous: [], next: [po('97002'), po('97009')] }, pendingOf(v)['999001|97001']), { previous: [], next: [po('97003'), po('97009')] });
    v = withPendingChange(v, po('97001'), 'next', po('97003'), false, { by, now: 4 });
    v = withPendingChange(v, po('97001'), 'next', po('97002'), true, { by, now: 5 });
    assert.deepEqual([pendingOf(v)['999001|97001'].add.next, pendingOf(v)['999001|97001'].remove.next], [[po('97002')], [po('97003')]]);
    // The cache: a text read in part proves nothing.
    const cached = withCachedLinks({}, po('97001'), { previous: [], next: [po('97002')], by, on: '2026-12-11', noteId: '3', verified: true }, { now: 10 });
    assert.equal(linkCacheOf(withCachedLinks(cached, po('97001'), null, { partial: true, now: 11 }))['999001|97001'].record.next.length, 1);
    assert.equal(linkCacheOf(withCachedLinks(cached, po('97001'), null, { now: 12 }))['999001|97001'].record, null);
  });
});

describe('whether a new PO continues the one it was made from', () => {
  const source = {
    company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, nature: { code: 'AUTRE' }, department: { code: 'TEST-ENTITY' },
    description: 'PRJ-01001 - Data engineer - Q1 2026',
    lines: [{ category: { code: 'HONORAIRE' }, subcategory: { code: 'HONO_IT' }, item: { code: 'HONO_INFO', label: 'IT fees' }, unit: { code: 'J' }, unitPrice: 720 }],
  };
  const basis = basisOf(source);
  it('says a renewal-like copy continues it: periods aside, one change at most', () => {
    assert.ok(descriptionLikeness('PRJ-01001 - Data engineer - Q1 2026', 'PRJ-01001 - Data engineer - Q2 2026') === 1);
    assert.equal(continuationOf({ ...source, description: 'PRJ-01001 - Data engineer - Q2 2026' }, basis).verdict, 'continuation');
    const rate = continuationOf({ ...source, lines: [{ ...source.lines[0], unitPrice: 750 }] }, basis);
    assert.deepEqual([rate.verdict, rate.changed.map((c) => c.field)], ['continuation', ['prices']]);
  });
  it('says what changed, and that another supplier or company is a new purchase', () => {
    const other = continuationOf({ ...source, supplier: { code: 'SUP-TEST-2' }, description: 'Penetration test - portal' }, basis);
    assert.equal(other.verdict, 'different');
    assert.deepEqual(other.changed.map((c) => [c.field, c.from, c.to]).slice(0, 1), [['supplier', 'SUP-TEST-1', 'SUP-TEST-2']]);
    const some = continuationOf({ ...source, department: { code: 'IT_INFRA' }, lines: [{ ...source.lines[0], unitPrice: 800 }] }, basis);
    assert.equal(some.verdict, 'unsure');
    assert.equal(continuationOf(source, null), null);
  });
});
