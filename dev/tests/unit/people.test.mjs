// extension/lib/people.js and the name sources' parsing (1.66): Talentia's USERS list, a PO view's requester, the user
// lookup, VDoc's creator when certain; "First LAST" from either order; kept, pruned, read again once a day, USERS a week
// after it refused the account.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  splitLastFirst, splitFirstLast, splitName, formatName, entryOf, withPeople, compactPeople, peopleOf, nameOf, firstNameOf, vdocCreatorNames,
  directoryDue, directoryPlan, directoryAfter, directoryReadOf, directoryReadsOf, withDirectoryRead, accountKey, withDirectory, directoryAgrees,
  usersByListLogin, FORGET_DAYS, MAX_PEOPLE, RETRY_HOURS, USERS_RETRY_DAYS, knownPeople, directoryState, directoryOutcome, loadDirectory,
} from '../../../extension/lib/people.js';
import { extractRequesterName, extractUserLookupPayloads, parseUserLookup, parseUsersList } from '../../../extension/lib/talentia/parse.js';
import { usersListBody, isUsersPage } from '../../../extension/lib/talentia/users.js';
import { buildBackup } from '../../../extension/lib/backup.js';

const DAY = 864e5;
const T0 = Date.parse('2026-12-09T10:00:00Z');

describe('people: where names come from', () => {
  it('reads the requester a PO\'s view names beside the login, entities decoded; the login alone without a name', () => {
    const page = (span) => `<div><input id="fkDemandeur" name="fkDemandeur" value="asmith" type="text" readonly="true"/>&nbsp;&nbsp;${span}<input id="fkCodeService" value="IT"/></div>`;
    assert.deepEqual(extractRequesterName(page('<span class="inner-symbolkey">SMITH  Ann&eacute;e</span>')), { login: 'asmith', name: 'SMITH Année' });
    assert.deepEqual(extractRequesterName(page('<span class="inner-symbolkey">DE&#160;LA FONTAINE Jean-Pierre</span>')), { login: 'asmith', name: 'DE LA FONTAINE Jean-Pierre' });
    assert.deepEqual(extractRequesterName(page('<span class="inner-symbolkey"></span>')), { login: 'asmith', name: '' });
    assert.deepEqual(extractRequesterName(page('')), { login: 'asmith', name: '' }, 'no span');
    assert.equal(extractRequesterName('<input id="fkDemandeur" value=""/>'), null);
    assert.equal(extractRequesterName('<p>no requester</p>'), null);
  });

  it('reads USERS\' list keeping only each login and name, whatever else a row holds; asks for it as Talentia\'s page does', () => {
    const row = (id, name, extra = {}) => ({ id, name, description: name, active: false, email: `${id.toLowerCase()}@example.com`, rights: 'FAKE-RIGHT-A;FAKE-RIGHT-B',
      groups: 'FAKE-GROUP', profiles: 'FAKE-PROFILE', localpassword: 'FAKE', lastLoginDate: '2026-12-01 09:00:00', phone: '', ...extra });
    const read = parseUsersList({ total: 5, data: [row('ASMITH', 'SMITH  Anna'), row('BDURAND', '', { description: 'DURAND Bruno' }), row('', 'NOBODY'), ['CLEROY', 'LEROY Claire'], row('PMOREL', 'Pierre MOREL')], aggregates: {} });
    assert.deepEqual(read, { total: 5, users: [{ login: 'ASMITH', name: 'SMITH Anna' }, { login: 'BDURAND', name: 'DURAND Bruno' }, { login: 'PMOREL', name: 'Pierre MOREL' }], cut: false });
    for (const leak of ['example.com', 'FAKE', '2026-12-01', 'active']) assert.ok(!JSON.stringify(read).includes(leak), leak);
    assert.deepEqual(parseUsersList({ data: [row('A1', 'A One'), row('B2', 'B Two')] }, { max: 1 }), { total: 2, users: [{ login: 'A1', name: 'A One' }], cut: true });
    assert.deepEqual(parseUsersList({ data: { fields: [], rows: [] } }), { total: 0, users: [], cut: false }, 'not the positional list');
    assert.deepEqual(parseUsersList(null), { total: 0, users: [], cut: false });
    assert.deepEqual(Object.keys(usersListBody('12.1')), ['componentId', 'sessionId', 'sessionList', 'collectionName', 'filterable', 'isort', 'formatters', 'take', 'skip', 'page', 'pageSize', 'defaultLoading', 'visibleColumns']);
    assert.equal(JSON.stringify(usersListBody('12.1')), '{"componentId":"userlist","sessionId":"12.1","sessionList":false,"collectionName":"com.lswe.dashboard.user.USER_LIST","filterable":"true","isort":[{"dir":"asc","field":"id"}],"formatters":[],"take":"50","skip":0,"page":1,"pageSize":"50","defaultLoading":"ALL","visibleColumns":["id","active","name","phone","email"]}');
    // Where opening USERS lands: its page, or a refusal.
    const base = 'https://talentia.example/talentiafinance/';
    assert.equal(isUsersPage('https://talentia.example/talentiafinance/dashboard/user.action?action=prepare&dash=true&fnct=USERS&sessionId=3.1&top=true', base), true);
    for (const other of ['https://talentia.example/talentiafinance/exploitation/control.action?path=login/accessDenied&sessionId=3.1',
      'https://talentia.example/talentiafinance//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp', 'https://talentia.example/talentiafinance/dashboard/user.action?action=view&sessionId=3.1&user=X',
      'https://elsewhere.example/talentiafinance/dashboard/user.action?action=prepare&sessionId=3.1', 'https://talentia.example/talentiafinance/dashboard/user.action?action=prepare&sessionId=3']) {
      assert.equal(isUsersPage(other, base), false, other);
    }
  });

  it('matches a list\'s login to its user: exactly, else by a cut login only one user\'s starts with; a start two share names nobody', () => {
    const users = [{ login: 'MVANDERBERG', name: 'VAN DER BERG Marie' }, { login: 'JMARTINEZLOPEZ', name: 'MARTINEZ LOPEZ Javier' }, { login: 'JMARTINEZLUCAS', name: 'MARTINEZ Lucas' },
      { login: 'ASMITH', name: 'SMITH Anna' }, { login: 'KOWALSKIAB', name: 'KOWALSKI Ab' }, { login: 'KOWALSKIABC', name: 'KOWALSKI Abc' }];
    const { pairs, shared } = usersByListLogin(users);
    assert.deepEqual(Object.fromEntries(pairs.map(([k, u]) => [k, u.name])), {
      mvanderberg: 'VAN DER BERG Marie', jmartinezlopez: 'MARTINEZ LOPEZ Javier', jmartinezlucas: 'MARTINEZ Lucas', asmith: 'SMITH Anna', kowalskiab: 'KOWALSKI Ab',
      kowalskiabc: 'KOWALSKI Abc', mvanderber: 'VAN DER BERG Marie',
    }, 'the exact login first: KOWALSKIAB is someone');
    assert.deepEqual(shared, ['jmartinezl']);
    let v = withDirectory({}, users, 'users', T0);
    assert.deepEqual([nameOf(v, 'mvanderber'), nameOf(v, 'MVANDERBERG'), nameOf(v, 'jmartinezl'), nameOf(v, 'kowalskiab')], ['Marie VAN DER BERG', 'Marie VAN DER BERG', '', 'Ab KOWALSKI']);
    // A start that was one user's, now shared: the name it gave goes; a PO view's for it stays.
    v = withDirectory(withPeople(v, [{ login: 'asmith', name: 'SMITH Anna', source: 'talentia' }], T0), [{ login: 'MVANDERBERG', name: 'VAN DER BERG Marie' }], 'users', T0 + 1);
    assert.equal(nameOf(v, 'mvanderber'), 'Marie VAN DER BERG');
    v = withDirectory(v, [{ login: 'MVANDERBERG', name: 'VAN DER BERG Marie' }, { login: 'MVANDERBERT', name: 'VAN DER BERT Max' }], 'users', T0 + 2);
    assert.equal(nameOf(v, 'mvanderber'), '');
    const viewed = withPeople({}, [{ login: 'mvanderber', name: 'VAN DER BERG Marie', source: 'talentia' }], T0);
    assert.equal(nameOf(withDirectory(viewed, [{ login: 'MVANDERBERG', name: 'X' }, { login: 'MVANDERBERT', name: 'Y' }], 'users', T0), 'mvanderber'), 'Marie VAN DER BERG');
    assert.deepEqual(directoryAgrees(viewed, users), { checked: 1, agree: true }, 'checked through the cut login');
  });

  it('finds the user lookup on a criteria page as rendered (the requester\'s first), and reads its answer tolerantly', () => {
    const html = readFileSync(new URL('../../../extension/lib/demo/fixtures/function-page.html', import.meta.url), 'utf8');
    const found = extractUserLookupPayloads(html);
    assert.deepEqual(found.map((p) => p.criteriaKey), ['ENGDE_fkDemandeurDebut_Utilisateur', 'ENGDE_fkDemandeurFin_Utilisateur']);
    assert.deepEqual([found[0].pageSize, found[0].search, found[0].entity.value, found[0].columns], [0, null, 'Utilisateur', ['ukCode', 'libelleUtilisateur']]);
    assert.deepEqual(extractUserLookupPayloads('<script>var x = {"criteriaKey":"ENGDE_fkNature_Nature"};</script>'), []);
    assert.deepEqual(parseUserLookup({ total: 3, data: [{ ukCode: 'asmith', libelleUtilisateur: 'SMITH Anna' }, { ukCode: '', libelleUtilisateur: 'NOBODY' }, { code: 'bdurand', libelle: 'DURAND Bruno' }] }),
      { total: 3, users: [{ login: 'asmith', name: 'SMITH Anna' }, { login: 'bdurand', name: 'DURAND Bruno' }] });
    assert.deepEqual(parseUserLookup({ rows: [['LEROY Claire', 'cleroy']] }, ['libelleUtilisateur', 'ukCode']), { total: 1, users: [{ login: 'cleroy', name: 'LEROY Claire' }] }, 'rows in column order');
    assert.deepEqual(parseUserLookup(null), { total: 0, users: [] });
  });

  it('shows "First LAST" from either order, compound names kept whole; a name that does not split shows as written', () => {
    assert.deepEqual(splitLastFirst('DE LA FONTAINE Jean-Pierre'), { last: 'DE LA FONTAINE', first: 'Jean-Pierre' });
    assert.deepEqual(splitLastFirst("O'NEIL-SMITH Marie Claire"), { last: "O'NEIL-SMITH", first: 'Marie Claire' });
    assert.deepEqual(splitFirstLast('Jean-Pierre DE LA FONTAINE'), { last: 'DE LA FONTAINE', first: 'Jean-Pierre' });
    for (const unclear of ['DOE', 'John Doe', 'JOHN DOE', 'DOE John PAUL', '']) assert.equal(splitLastFirst(unclear), null, unclear);
    assert.equal(splitFirstLast('John DOE Jr'), null);
    assert.deepEqual(splitName('John DOE'), { last: 'DOE', first: 'John' }, 'Talentia\'s order first, then VDoc\'s');
    assert.equal(formatName(splitName('ÉLÉONORE Zoé')), 'Zoé ÉLÉONORE');
    assert.equal(formatName(entryOf({ login: 'x', name: 'john doe', source: 'talentia' }).person), 'john doe');
    const people = withPeople({}, [{ login: 'ASmith', name: 'SMITH Anna', source: 'talentia' }], T0);
    assert.deepEqual([nameOf(people, 'asmith'), nameOf(people, ' ASMITH '), firstNameOf(people, 'asmith'), nameOf(people, 'bdurand')], ['Anna SMITH', 'Anna SMITH', 'Anna', '']);
  });

  it('matches VDoc\'s creator to a login only when the PO\'s creator is its requester; never an approver', () => {
    const approvals = {
      1: { creator: 'Bruno DURAND', waitingFor: ['Jane ROE'] }, 2: { creator: 'Claire LEROY' }, 3: { creator: '' }, 4: { creator: 'Anna SMITH' },
    };
    const orders = [
      { number: '1', requester: 'bdurand', createdBy: 'BDURAND' },
      { number: '2', requester: 'asmith', createdBy: 'CLEROY' },
      { number: '3', requester: 'kmiller', createdBy: 'KMILLER' },
      { number: '4', requester: 'asmith', createdBy: '' },
    ];
    assert.deepEqual(vdocCreatorNames(orders, (po) => approvals[po]), [{ login: 'bdurand', name: 'Bruno DURAND', source: 'vdoc', order: 'firstLast' }]);
  });
});

describe('people: kept in this browser', () => {
  it('USERS first, then a PO view, then the lookup, then VDoc; the same name seen again the same day writes nothing', () => {
    let v = withPeople({}, [{ login: 'asmith', name: 'Anna SMITH', source: 'vdoc', order: 'firstLast' }], T0);
    assert.equal(peopleOf(v).asmith.source, 'vdoc');
    v = withPeople(v, [{ login: 'asmith', name: 'SMITH Anne', source: 'talentia' }], T0 + 1);
    assert.deepEqual([nameOf(v, 'asmith'), peopleOf(v).asmith.source], ['Anne SMITH', 'talentia'], 'Talentia over VDoc');
    assert.equal(withPeople(v, [{ login: 'asmith', name: 'Anna SMITH', source: 'vdoc', order: 'firstLast' }], T0 + 2), v, 'VDoc never over Talentia');
    assert.equal(withDirectory(v, [{ login: 'asmith', name: 'SMITH Annie' }], 'lookup', T0 + 2), v, 'the lookup never over a PO view');
    const looked = withDirectory({}, [{ login: 'kmiller', name: 'MILLER Kate' }], 'lookup', T0 + 2);
    assert.equal(withPeople(looked, [{ login: 'kmiller', name: 'Kate M.', source: 'vdoc', order: 'firstLast' }], T0 + 2), looked, 'VDoc never over the lookup');
    v = withDirectory(v, [{ login: 'ASMITH', name: 'SMITH Anna' }], 'users', T0 + 3);
    assert.deepEqual([nameOf(v, 'asmith'), peopleOf(v).asmith.source], ['Anna SMITH', 'users']);
    assert.equal(withPeople(v, [{ login: 'asmith', name: 'SMITH Anne', source: 'talentia' }], T0 + 4), v, 'nothing over USERS');
    assert.equal(withDirectory(v, [{ login: 'ASMITH', name: 'SMITH Anna' }], 'users', T0 + 5), v, 'seen again the same day');
    const later = withDirectory(v, [{ login: 'ASMITH', name: 'SMITH-JONES Anna' }], 'users', T0 + 2 * DAY);
    assert.equal(nameOf(later, 'asmith'), 'Anna SMITH-JONES', 'a name changed: USERS\' new one');
    // A lesser source agreeing refreshes when it was seen.
    const seen = withPeople(v, [{ login: 'asmith', name: 'Anna SMITH', source: 'vdoc', order: 'firstLast' }], T0 + 3 + DAY);
    assert.deepEqual([peopleOf(seen).asmith.source, peopleOf(seen).asmith.at], ['users', T0 + 3 + DAY]);
    // As USERS writes some: in capitals only, or "First LAST" already: as written, or turned the right way.
    const odd = withDirectory({}, [{ login: 'HELPDESK', name: 'HELPDESK FINANCE' }, { login: 'PMOREL', name: 'Pierre MOREL' }, { login: 'XDOE', name: 'Doe john' }], 'users', T0);
    assert.deepEqual(['helpdesk', 'pmorel', 'xdoe'].map((k) => nameOf(odd, k)), ['HELPDESK FINANCE', 'Pierre MOREL', 'Doe john']);
  });

  it('forgets a name not seen for a year, keeps the latest seen within the cap, and nothing else than what it understands', () => {
    const v = withPeople({}, [{ login: 'old', name: 'OLD Olga', source: 'talentia' }], T0);
    const w = withPeople(v, [{ login: 'new', name: 'NEW Nina', source: 'talentia' }], T0 + 200 * DAY);
    assert.deepEqual(Object.keys(compactPeople(w, T0 + (FORGET_DAYS - 1) * DAY)), ['old', 'new']);
    assert.deepEqual(Object.keys(compactPeople(w, T0 + FORGET_DAYS * DAY)), ['new']);
    assert.equal(compactPeople(w, T0 + DAY), w, 'nothing goes: the same value');
    assert.equal(compactPeople(undefined), undefined);
    const many = Object.fromEntries(Array.from({ length: MAX_PEOPLE + 2 }, (_, i) => [`u${i}`, { last: 'X', first: 'Y', at: T0 + i, source: 'users' }]));
    const kept = compactPeople(many, T0 + MAX_PEOPLE + 2);
    assert.equal(Object.keys(kept).length, MAX_PEOPLE);
    assert.ok(!kept.u0 && !kept.u1 && kept[`u${MAX_PEOPLE + 1}`]);
    assert.deepEqual(peopleOf({ 'Not A Login!': { text: 'X', at: 1, source: 'talentia' }, ok: { text: 'Y', at: 1, source: 'rumour' }, fine: { last: 'A', first: 'B', at: 1, source: 'vdoc' } }),
      { fine: { last: 'A', first: 'B', at: 1, source: 'vdoc' } });
  });

  it('reads the directory once, then at most once a day; after a failure, again some hours later', () => {
    assert.equal(directoryDue(null, T0), true, 'never read');
    assert.deepEqual(directoryPlan(null, T0), { users: true }, 'USERS first');
    const ok = { at: T0, tried: T0, ok: true, count: 12, complete: true, source: 'users' };
    assert.equal(directoryDue(ok, T0 + DAY - 1), false);
    assert.equal(directoryDue(ok, T0 + DAY), true);
    const failed = { ...ok, tried: T0 + DAY, ok: false, reason: 'failed' };
    assert.equal(directoryDue(failed, T0 + DAY + (RETRY_HOURS * 36e5) - 1), false);
    assert.equal(directoryDue(failed, T0 + DAY + RETRY_HOURS * 36e5), true);
    assert.equal(directoryDue({ tried: T0, reason: 'reading' }, T0 + 36e5), false, 'started, never ended: not again at once');
    assert.equal(directoryDue({ ...failed, reason: 'empty' }, T0 + 2 * DAY - 1), false, 'USERS listed nobody: a day');
    assert.deepEqual(directoryReadOf({ at: 'x', reason: 'mismatch', count: 3.7, names: ['leak'], source: 'rumour' }),
      { at: 0, tried: 0, ok: false, reason: 'mismatch', count: 3, complete: false, source: '', usersDenied: 0 });
  });

  it('USERS refused: kept for the account, asked again a week later; meanwhile the lookup daily when it reads, else nothing for a week', () => {
    const WEEK = USERS_RETRY_DAYS * DAY;
    // Refused, the lookup too: nothing for a week, then USERS again.
    let r = directoryAfter(null, { ok: false, source: 'lookup', reason: 'unavailable', usersRefused: true }, T0);
    assert.deepEqual([r.ok, r.reason, r.usersDenied, r.tried], [false, 'unavailable', T0, T0]);
    for (const later of [T0 + 1, T0 + DAY, T0 + 6 * DAY]) assert.equal(directoryPlan(r, later), null, `nothing ${(later - T0) / DAY} days later`);
    assert.deepEqual(directoryPlan(r, T0 + WEEK), { users: true });
    // Refused, the lookup read: names from it, read again daily; USERS only after the week.
    r = directoryAfter(null, { ok: true, source: 'lookup', users: [{ login: 'a', name: 'A B' }], complete: true, usersRefused: true }, T0);
    assert.deepEqual([r.ok, r.source, r.count, r.usersDenied], [true, 'lookup', 1, T0]);
    assert.equal(directoryPlan(r, T0 + DAY - 1), null);
    assert.deepEqual(directoryPlan(r, T0 + DAY), { users: false }, 'the lookup alone within the week');
    r = directoryAfter(r, { ok: true, source: 'lookup', users: [], complete: true, usersRefused: false }, T0 + DAY);
    assert.equal(r.usersDenied, T0, 'the refusal kept while USERS is not asked');
    assert.deepEqual(directoryPlan(r, T0 + WEEK), { users: true });
    // USERS read again: the refusal forgotten. A transient failure (USERS not answering) leaves it as it was.
    r = directoryAfter(r, { ok: true, source: 'users', users: [{ login: 'a', name: 'A B' }], complete: true, usersRefused: false }, T0 + WEEK);
    assert.deepEqual([r.source, r.usersDenied], ['users', 0]);
    const down = directoryAfter(r, { ok: false, source: 'users', reason: 'failed', usersRefused: false }, T0 + WEEK + DAY);
    assert.deepEqual([down.ok, down.at, down.source, down.usersDenied], [false, T0 + WEEK, 'users', 0]);
    assert.equal(directoryAfter(r, { ok: true, source: 'users', users: [], usersRefused: false }, T0 + 2 * WEEK, false).reason, 'mismatch');
    // Per account: Talentia's address and the user's login; a few accounts at most.
    assert.equal(accountKey('https://talentia.example/talentiafinance/', 'JDoe'), 'https://talentia.example|jdoe');
    assert.equal(accountKey('nonsense', 'jdoe'), '');
    assert.equal(accountKey('https://talentia.example/', ''), '');
    let reads = withDirectoryRead({ at: 1, tried: 1 }, 'https://talentia.example|jdoe', r);
    reads = withDirectoryRead(reads, 'https://other.example|jdoe', { tried: T0 });
    assert.deepEqual(Object.keys(directoryReadsOf(reads)), ['https://talentia.example|jdoe', 'https://other.example|jdoe'], 'an old single read is dropped');
    for (let i = 0; i < 12; i++) reads = withDirectoryRead(reads, `https://t${i}.example|u`, { tried: T0 + WEEK + i });
    assert.equal(Object.keys(reads).length, 10);
  });

  it('for a picker: everyone known by name, whether Talentia\'s users can be read, and reading them when asked', async () => {
    const people = withDirectory(withPeople({}, [{ login: 'zed', name: 'zed', source: 'talentia' }], T0),
      [{ login: 'MVANDERBERG', name: 'VAN DER BERG Marie' }, { login: 'ASMITH', name: 'SMITH Anna' }, { login: 'HELPDESK', name: 'HELPDESK FINANCE' }], 'users', T0);
    const service = { baseUrl: 'https://talentia.example/talentiafinance/', state: { requester: 'jdoe' } };
    const account = 'https://talentia.example|jdoe';
    assert.deepEqual(knownPeople({ people }), [
      { login: 'asmith', first: 'Anna', last: 'SMITH', label: 'Anna SMITH', source: 'users' },
      { login: 'helpdesk', first: '', last: '', label: 'HELPDESK FINANCE', source: 'users' },
      { login: 'mvanderber', first: 'Marie', last: 'VAN DER BERG', label: 'Marie VAN DER BERG', source: 'users' },
      { login: 'zed', first: '', last: '', label: 'zed', source: 'talentia' },
    ], 'by label; a long login once, as the lists write it');
    assert.deepEqual(knownPeople({}), []);
    const state = (read) => directoryState({ service, peopleReads: read ? { [account]: read } : {} });
    assert.deepEqual(state(null), { available: null, at: 0, count: 0, source: '', usersRefused: false }, 'never read');
    assert.equal(state({ tried: T0, reason: 'reading' }).available, null);
    assert.deepEqual(state({ at: T0, tried: T0, ok: true, count: 236, source: 'users' }), { available: true, at: T0, count: 236, source: 'users', usersRefused: false });
    assert.deepEqual(state({ at: T0, tried: T0, ok: true, count: 40, source: 'lookup', usersDenied: T0 }).available, true, 'USERS refused, the lookup read');
    assert.deepEqual(state({ tried: T0, ok: false, reason: 'unavailable', usersDenied: T0 }), { available: false, at: 0, count: 0, source: '', usersRefused: true });
    assert.equal(directoryState({ service: { baseUrl: 'x', state: {} }, peopleReads: {} }).available, null, 'no account yet');
    // The outcome as a picker says it.
    assert.deepEqual(directoryOutcome({ at: T0, tried: T0, ok: true, count: 236 }), { ok: true, count: 236, reason: null });
    assert.deepEqual(directoryOutcome({ tried: T0, reason: 'unavailable', usersDenied: T0 }), { ok: false, count: 0, reason: 'denied' });
    assert.deepEqual(directoryOutcome({ tried: T0, reason: 'empty' }), { ok: false, count: 0, reason: 'empty' });
    assert.deepEqual(directoryOutcome({ at: T0 - DAY, count: 9, tried: T0, reason: 'failed' }), { ok: false, count: 9, reason: 'error' });
    assert.deepEqual(directoryOutcome(undefined), { ok: false, count: 0, reason: 'error' });
    // Asked for: read now, even within the day; never USERS within the week it refused; not twice in a minute.
    assert.deepEqual(directoryPlan({ at: T0, tried: T0, ok: true }, T0 + 36e5, { force: true }), { users: true });
    assert.equal(directoryPlan({ at: T0, tried: T0, ok: true }, T0 + 30e3, { force: true }), null);
    assert.equal(directoryPlan({ tried: T0, reason: 'unavailable', usersDenied: T0 }, T0 + DAY, { force: true }), null);
    assert.deepEqual(directoryPlan({ at: T0, tried: T0, ok: true, source: 'lookup', usersDenied: T0 }, T0 + DAY, { force: true }), { users: false });
    assert.deepEqual(directoryPlan({ tried: T0, reason: 'failed' }, T0 + 60e3, { force: true }), { users: true });
    // Read through the page (app.js ctx.loadPeopleDirectory); without it, an error said.
    assert.deepEqual(await loadDirectory({}), { ok: false, count: 0, reason: 'error' });
    const asked = [];
    assert.deepEqual(await loadDirectory({ loadPeopleDirectory: async (o) => { asked.push(o); return { ok: true, count: 3, reason: null }; } }, { force: true }), { ok: true, count: 3, reason: null });
    assert.deepEqual(asked, [{ force: true }]);
    assert.deepEqual(await loadDirectory({ loadPeopleDirectory: async () => { throw new Error('x'); } }), { ok: false, count: 0, reason: 'error' });
  });

  it('stays out of backups: colleagues\' names are theirs', () => {
    const stored = { people: { asmith: { last: 'SMITH', first: 'Anna', at: T0, source: 'users' } }, peopleRead: { 'https://talentia.example|jdoe': { at: T0, tried: T0, ok: true, count: 1 } } };
    const text = JSON.stringify(buildBackup(stored, { now: T0 }).file);
    for (const leak of ['asmith', 'SMITH', 'Anna', 'peopleRead', 'jdoe']) assert.ok(!text.includes(leak), leak);
  });
});
