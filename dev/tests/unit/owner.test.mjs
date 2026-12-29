// PO owners (1.66, lib/owner.js): the owner text written in Talentia (its words, its limits, its signature), read back
// whatever Talentia does to its spaces and line breaks, and refused once edited; whose a PO is ("Mine") once it has an
// owner; the owners kept in this browser and those read from Talentia, and the POs the background scan reads first.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ownerText, parseOwnerText, ownerNotesOf, ownerOf, isOwnedBy, ownersOf, mineOf, sameUser, tagOwners, mergeOwners, localOwnersOf, withLocalOwner, ownerCacheOf,
  withCachedOwner, compactOwnerCache, ownerScanQueue, canHoldOwnerText, OWNER_TITLE, OWNER_CACHE, OWNER_RESCAN_MS, MAX_OWNER_NAME,
} from '../../../extension/lib/owner.js';
import { sentLength, MAX_TEXT, MAX_TITLE } from '../../../extension/lib/shared-notes.js';
import { withMine } from '../../../extension/lib/ledger.js';
import { coveredFor, colleaguesOf } from '../../../extension/lib/cover.js';
import { demoOrders, withDemoOwners } from '../../../extension/lib/demo/scenario.js';
import { matchesPerson } from '../../../extension/ui/person-picker.js';

const PO = { company: '999001', number: '90001', id: '501', source: 'reception', requester: 'jdoe', createdBy: 'JDOE' };
const OWNER = { login: 'asmith', name: 'Alice SMITH', by: { login: 'jdoe', name: 'John DOE' }, on: '2026-12-08' };
const note = (text, extra = {}) => ({ id: '7', title: OWNER_TITLE, text, modifiedAt: 1000, createdAt: 900, ...extra });
const DAY = 864e5;

describe('the owner text in Talentia', () => {
  it('says the owner and who set it in French and English, signed, within Talentia\'s limits', async () => {
    const { title, text } = await ownerText(PO, OWNER);
    assert.equal(title, 'PO Boost · Responsable / Owner');
    const lines = text.split('\n');
    assert.deepEqual(lines.slice(0, 3), [
      'Responsable / Owner : Alice SMITH (asmith)',
      'Défini par / Set by : John DOE (jdoe), 2026-12-08',
      'Géré par PO Boost : modifiez-le depuis PO Boost. / Managed by PO Boost: change it from PO Boost.',
    ]);
    assert.match(lines[3], /^\[PO Boost owner v1 · [A-Za-z0-9_-]{24}\]$/);
    // The longest names and codes still fit, line breaks counted as Talentia counts them.
    const long = await ownerText(PO, { login: `a${'b'.repeat(63)}`, name: 'N'.repeat(200), by: { login: `c${'d'.repeat(63)}`, name: 'M'.repeat(200) }, on: '2026-12-08' });
    assert.ok(sentLength(long.text) <= MAX_TEXT && long.title.length <= MAX_TITLE);
    assert.match(long.text, new RegExp(`^Responsable / Owner : N{${MAX_OWNER_NAME}} \\(`));
    // Without a name, the code alone; brackets in a name never frame a code.
    assert.match((await ownerText(PO, { ...OWNER, name: '' })).text, /^Responsable \/ Owner : asmith$/m);
    assert.match((await ownerText(PO, { ...OWNER, name: 'Alice (Finance) SMITH' })).text, /^Responsable \/ Owner : Alice Finance SMITH \(asmith\)$/m);
    await assert.rejects(ownerText(PO, { login: 'asmith' }), /who set it/);
  });

  it('is read back verified whatever Talentia does to spaces and line breaks; edited, copied or signed with another key, it is not', async () => {
    const { text } = await ownerText(PO, OWNER);
    const read = async (t, extra) => (await ownerNotesOf([note(t, extra)], PO)).texts[0];
    assert.equal((await read(text)).verified, true);
    assert.equal((await read(`${text.replace(/\n/g, '\r\n')}\r\n  `)).verified, true, 'CRLF and trailing blanks');
    assert.equal((await read(text.replace(/ : /g, '\u00a0:\u00a0').replace(/\n/g, ' \n'))).verified, true, 'other spaces');
    assert.equal((await read(text.replace('Managed by PO Boost', 'Managed by PO BOOST'))).verified, true, 'the notice is not signed');
    // Its day as 1.66 wrote it (DD/MM/YYYY): still read, still verified (the signature holds the day, not how it is written).
    assert.equal((await read(text.replace('2026-12-08', '08/12/2026'))).verified, true, 'the day as 1.66 wrote it');
    // As the first texts said it (before the notice changed): still read, still verified.
    const older = text.replace(/^Géré par PO Boost.*$/m, 'Texte tenu par PO Boost : merci de ne pas le modifier, il est vérifié. / Kept by PO Boost: please do not edit it, it is checked.');
    assert.match(older, /Texte tenu par PO Boost/);
    assert.deepEqual([(await read(older)).verified, (await read(older)).owner.login], [true, 'asmith']);
    // A line someone added, before the signature or after it (1.98): no longer verified, that line told apart.
    for (const edited of [`${text}\nCall me first`, text.replace('\n', '\nCall me first\n'), `Call me first\n${older}`]) {
      const got = await read(edited);
      assert.deepEqual([got.verified, got.owner.login, got.added], [false, 'asmith', ['Call me first']], edited);
    }
    assert.deepEqual((await read(`${text}\n${text.split('\n')[0]}`)).verified, false, 'a line of its own twice');
    for (const [what, edit] of [
      ['the owner\'s name', (t) => t.replace('Alice SMITH', 'Alice SMYTH')],
      ['the owner\'s code', (t) => t.replace('(asmith)', '(bdurand)')],
      ['who set it', (t) => t.replace('(jdoe)', '(mpoe)')],
      ['the day', (t) => t.replace('2026-12-08', '2026-12-09')], ['the day as 1.66 wrote it', (t) => t.replace('2026-12-08', '09/12/2026')],
      ['the signature', (t) => t.replace(/· (\w)/, (m, c) => `· ${c === 'A' ? 'B' : 'A'}`)],
      ['no signature', (t) => t.split('\n').slice(0, 3).join('\n')],
    ]) {
      const got = await read(edit(text));
      assert.ok(got, `${what}: still an owner text`);
      assert.equal(got.verified, false, what);
    }
    // Copied to another PO, or to another company's PO of that number.
    assert.equal((await ownerNotesOf([note(text)], { ...PO, number: '90002' })).texts[0].verified, false);
    assert.equal((await ownerNotesOf([note(text)], { ...PO, company: '999002' })).texts[0].verified, false);
    // Signed with another key: not PO Boost's.
    const forged = await ownerText(PO, OWNER, { key: 'another key' });
    assert.equal((await read(forged.text)).verified, false);
    // Not an owner text at all.
    assert.equal(parseOwnerText({ title: 'Contact', text: 'Responsable / Owner : someone' }), null);
    assert.equal((await ownerNotesOf([{ id: '1', title: 'Contact', text: 'Ask Jane' }], PO)).texts.length, 0);
  });

  it('takes the newest verified one when several exist; the others are to clean up', async () => {
    const older = await ownerText(PO, { ...OWNER, login: 'bdurand', name: 'Bob DURAND' });
    const newer = await ownerText(PO, OWNER);
    const notes = [
      note(older.text, { id: '1', modifiedAt: 1000 }),
      note(newer.text, { id: '2', modifiedAt: 2000 }),
      note(newer.text.replace('Alice', 'Alicia'), { id: '3', modifiedAt: 3000 }),
      { id: '4', title: 'Contact', text: 'Ask Jane', modifiedAt: 4000 },
    ];
    const out = await ownerNotesOf(notes, PO);
    assert.deepEqual([out.owner.login, out.owner.noteId, out.owner.at, out.owner.source, out.owner.verified], ['asmith', '2', 2000, 'talentia', true]);
    assert.deepEqual(out.texts.map((x) => [x.note.id, x.verified]), [['3', false], ['2', true], ['1', true]]);
    assert.deepEqual(out.others.map((n) => n.id), ['3', '1']);
    assert.equal((await ownerNotesOf([notes[2]], PO)).owner, null, 'none verified: no owner');
  });
});

describe('whose a PO is', () => {
  const owners = { '999001|90001': { login: 'ASmith', name: 'Alice SMITH', source: 'talentia', verified: true, by: { login: 'jdoe', name: '' }, on: '2026-12-08' } };
  it('is its owner when it has one, else its requester (who created it when none)', () => {
    assert.deepEqual(ownerOf(PO, owners), { login: 'ASmith', name: 'Alice SMITH', source: 'talentia', verified: true, by: { login: 'jdoe', name: '' }, on: '2026-12-08' });
    assert.deepEqual(ownerOf(PO, {}), { login: 'jdoe', name: '', source: 'requester', verified: false, by: null, on: '' });
    assert.equal(ownerOf({ ...PO, requester: '' }, null).login, 'JDOE');
    assert.equal(ownerOf({ company: '999001', number: '90001' }, { '999001|90001': { login: 'x', source: 'local' } }).source, 'local');
    assert.ok(isOwnedBy(PO, 'asmith', owners) && !isOwnedBy(PO, 'jdoe', owners) && isOwnedBy(PO, 'JDOE', {}));
    assert.deepEqual(ownersOf({}), {});
    assert.equal(ownersOf({ owners }), owners);
  });

  it('is Mine when the user owns it, and no longer when someone else does, whoever created it', () => {
    assert.equal(mineOf(PO, { owners: {}, me: 'jdoe' }), true, 'requested by the user, no owner');
    assert.equal(mineOf(PO, { owners, me: 'jdoe' }), false, 'the user\'s, owned by someone else');
    assert.equal(mineOf(PO, { owners, me: 'asmith' }), true, 'a colleague\'s PO the user owns');
    assert.equal(mineOf(PO, { owners: {}, me: '' }), false, 'the user not known');
    assert.equal(mineOf(PO, { owners, service: { state: { requester: 'ASMITH' } } }), true, 'from PO Boost\'s ctx');
    // Talentia cuts the user's own login to 10 characters (its PO form), an owner's is whole (1.67.0).
    const long = { '999001|90001': { login: 'jean-pierre.martin', name: '', source: 'talentia' } };
    assert.equal(mineOf(PO, { owners: long, me: 'jean-pierr' }), true, 'the user\'s login as Talentia cuts it');
    assert.equal(mineOf(PO, { owners: long, me: 'jean-pier' }), false, 'not a cut: another user');
    assert.equal(sameUser('JEAN-PIERRE.MARTIN', 'jean-pierr'), true);
    assert.equal(sameUser('jdoe', 'jdo'), false);
    // Told to the lists in place, every page then reading `mine` (covering for its owner covers it).
    const rows = [{ ...PO }, { ...PO, number: '90002' }];
    tagOwners(rows, { owners, me: 'jdoe' });
    assert.deepEqual(rows.map((o) => [o.mine, o.owner?.login ?? null]), [[false, 'ASmith'], [true, null]]);
    assert.equal(coveredFor(rows[0], ['asmith']), 'asmith');
    assert.equal(coveredFor({ ...rows[0] }, ['jdoe']), null, 'not for its requester any more');
    assert.deepEqual(colleaguesOf(rows, { me: 'jdoe' }), [{ code: 'asmith', label: 'ASmith', count: 1, name: 'Alice SMITH' }]);
    // The ledger's "mine" (Finance) follows.
    const ledger = { v: 1, pos: { '999001|90001': { company: '999001', number: '90001', requester: 'jdoe', mine: true }, '999001|90002': { company: '999001', number: '90002', requester: 'jdoe', mine: true } } };
    const next = withMine(ledger, (e) => mineOf(e, { owners, me: 'jdoe' }));
    assert.deepEqual([next.pos['999001|90001'].mine, next.pos['999001|90002'].mine], [false, true]);
    assert.equal(withMine(next, (e) => mineOf(e, { owners, me: 'jdoe' })), null, 'nothing more to change');
  });
});

describe('owners kept', () => {
  it('in this browser: one per PO, set or forgotten, the latest written winning over Talentia\'s in this browser only', () => {
    let local = withLocalOwner({}, PO, { login: 'bdurand', name: 'Bob DURAND', by: { login: 'jdoe', name: '' }, on: '2026-12-01' }, 5000);
    assert.deepEqual(local, { '999001|90001': { login: 'bdurand', name: 'Bob DURAND', by: { login: 'jdoe', name: '' }, on: '2026-12-01', at: 5000 } });
    assert.deepEqual(localOwnersOf({ 'x|y': { login: 'a' }, '999001|2': { login: 'not a code' }, ...local }), local, 'only valid ones');
    const cache = { '999001|90001': { record: { login: 'asmith', name: 'Alice SMITH', by: null, on: '', at: 4000, noteId: '7' }, readAt: 6000 } };
    let owners = mergeOwners(local, cache);
    assert.deepEqual([owners['999001|90001'].login, owners['999001|90001'].source, owners['999001|90001'].other], ['bdurand', 'local', { source: 'talentia', login: 'asmith', name: 'Alice SMITH' }]);
    owners = mergeOwners(local, { '999001|90001': { ...cache['999001|90001'], record: { ...cache['999001|90001'].record, at: 9000 } } });
    assert.deepEqual([owners['999001|90001'].login, owners['999001|90001'].source, owners['999001|90001'].other.source], ['asmith', 'talentia', 'local'], 'a text written after it wins back');
    local = withLocalOwner(local, PO, null);
    assert.deepEqual(local, {});
  });

  it('read from Talentia: kept with when read, forgotten after a while', () => {
    const now = 100 * DAY;
    let cache = withCachedOwner({}, PO, { login: 'asmith', name: '', by: null, on: '', at: 1, noteId: '7' }, now);
    assert.deepEqual(ownerCacheOf(cache)['999001|90001'], { record: { login: 'asmith', name: '', by: null, on: '', at: 1, noteId: '7' }, readAt: now });
    assert.equal(withCachedOwner(cache, PO, { login: 'asmith', name: '', by: null, on: '', at: 1, noteId: '7' }, now + 1000), null, 'the same, just read: nothing written');
    cache = withCachedOwner(cache, { ...PO, number: '90002' }, null, now);
    assert.equal(cache['999001|90002'].record, null, 'read: no owner');
    assert.deepEqual(Object.keys(compactOwnerCache(cache, now + (OWNER_CACHE.days + 1) * DAY)), []);
    assert.equal(compactOwnerCache(cache, now), cache, 'nothing goes: the same object');
  });

  it('is read in the background for every PO Talentia can hold an owner text for, not read lately: the user\'s first, then those whose row says they have texts', () => {
    const now = 10 * DAY;
    const po = (number, extra) => ({ ...PO, number, id: number, raw: { hasTexte: 'true' }, ...extra });
    const orders = [
      po('1', { requester: 'bdurand', createdBy: 'bdurand' }),
      po('2'),
      po('3', { source: 'entry' }),
      po('4', { raw: { hasTexte: 'false' } }),
      po('5', { source: 'closed' }),
      po('6'),
      po('7', { requester: 'bdurand', createdBy: 'bdurand' }),
    ];
    const cache = { '999001|6': { record: null, readAt: now - OWNER_RESCAN_MS / 2 } };
    // 4: its row says it has no texts (1.67: read too, its texts may sit on its working copy), after those that do.
    assert.deepEqual(ownerScanQueue(orders, cache, { now, me: 'jdoe' }).map((o) => o.number), ['5', '2', '4', '7', '1']);
    assert.deepEqual(ownerScanQueue(orders, cache, { now, me: 'jdoe', owners: { '999001|7': { login: 'JDOE' } }, skip: new Set(['999001|5']) }).map((o) => o.number), ['7', '2', '4', '1']);
    assert.equal(OWNER_RESCAN_MS, 4 * 3600e3, 'read again after 4 hours');
    assert.ok(canHoldOwnerText(po('1')) && !canHoldOwnerText(po('1', { source: 'entry' })) && !canHoldOwnerText({ ...PO, source: undefined }));
  });
});

describe('the demo', () => {
  it('has a PO given to a colleague by a verified owner text, and one whose owner text was edited by hand', async () => {
    const orders = await withDemoOwners(demoOrders(new Date(2026, 11, 8)), { company: '999001' });
    const read = async (number) => {
      const spec = orders.find((o) => o.numeroEngagement === number);
      const notes = spec.texts.map((x, i) => ({ id: String(i + 1), title: x.name, text: x.text, modifiedAt: x.at }));
      return ownerNotesOf(notes, { company: '999001', number });
    };
    const given = await read('95946');
    assert.deepEqual([given.owner?.login, given.texts.length], ['jroe', 1]);
    const edited = await read('95970');
    assert.deepEqual([edited.owner, edited.texts.map((x) => x.verified)], [null, [false]]);
    assert.equal((await read('90100')).texts.length, 0, 'its own shared note only');
  });
});

describe('the people picker', () => {
  it('finds a person by first name, last name or login, accents and case aside, each word anywhere', () => {
    const p = { login: 'cleroy', name: 'Clémence LEROY' };
    for (const q of ['', 'clem', 'ÉMENCE', 'leroy clé', 'CLER', '  le  ']) assert.equal(matchesPerson(p, q), true, q);
    for (const q of ['bob', 'clem bob', 'leroyx']) assert.equal(matchesPerson(p, q), false, q);
    assert.equal(matchesPerson({ login: 'asmith', name: '' }, 'smi'), true, 'no name: its login');
  });
});

