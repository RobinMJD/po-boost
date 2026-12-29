// The settings file an owner publishes (1.96, lib/org-publish.js) and its command line (dev/scripts/settings-file.mjs): keys made
// here, for the tests only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createKeys, readOwnerKey, sealedOf } from '../../../extension/lib/org-envelope.js';
import { prepareSettings, openToEdit } from '../../../extension/lib/org-publish.js';
import { settingsFile } from '../../scripts/settings-file.mjs';

const SETTINGS = { format: 'po-boost-organization', version: 2, name: 'ACME', revision: 3, talentia: { url: 'https://acme.finance.talentiacloud.com', signInName: 'acme' }, later: { kept: true } };

test('the command line: keys, a file for the present and the next key, checked with each users\' key, never a key said', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'po-boost-keys-'));
  const at = (name) => path.join(dir, name);
  try {
    const said = [await settingsFile(['keys', '--out', dir, '--name', 'one']), await settingsFile(['keys', '--out', dir, '--name', 'two'])];
    const files = await readdir(dir);
    const file = (name, kind) => at(files.find((f) => f.startsWith(`${name}-${kind}`)));
    await writeFile(at('settings.json'), JSON.stringify(SETTINGS));
    said.push(await settingsFile(['seal', '--in', at('settings.json'), '--owner', file('one', 'owner'), '--next', file('two', 'owner'), '--link', 'https://next.example.test/s.json?sig=made-up-one', '--revision', '4', '--contact', 'owner@example.com', '--out', at('sealed.json')]));
    assert.match(said[2], /encrypted and signed, ACME, revision 4, moves the users to https:\/\/next\.example\.test\/s\.json\?…, gives the users their next key\nThe “Send an e-mail” button starts an e-mail to owner@example\.com/);
    const published = await readFile(at('sealed.json'), 'utf8');
    assert.equal(sealedOf(published).envelope.keys.length, 2);
    assert.doesNotMatch(published, /ACME|talentiacloud|example\.com/);
    for (const name of ['one', 'two']) assert.match(await settingsFile(['check', '--in', at('sealed.json'), '--key', file(name, 'users')]), /ACME, revision 4/);
    await assert.rejects(settingsFile(['check', '--in', at('sealed.json')]), /key does not open/);
    assert.doesNotMatch(said.join('\n'), /POB1/);
    // Cut over to the second key alone: the first one opens it no more.
    await settingsFile(['seal', '--in', at('sealed.json'), '--owner', file('two', 'owner'), '--out', at('later.json')]);
    await assert.rejects(settingsFile(['check', '--in', at('later.json'), '--key', file('one', 'users')]), /key does not open/);
    // In clear: what PO Boost does not know stays, and no next key may be in it.
    await settingsFile(['clear', '--in', at('settings.json'), '--out', at('clear.json')]);
    assert.deepEqual(JSON.parse(await readFile(at('clear.json'), 'utf8')).later, { kept: true });
    await assert.rejects(settingsFile(['clear', '--in', at('settings.json'), '--next', file('two', 'owner'), '--out', at('x.json')]));
    // A Teams chat made from a person's address; what is not one is refused in words.
    await settingsFile(['clear', '--in', at('settings.json'), '--contact', 'teams:settings@example.com', '--out', at('teams.json')]);
    assert.match(await settingsFile(['check', '--in', at('teams.json')]), /\nThe “Contact on Teams” button opens a Teams chat with settings@example\.com/);
    await assert.rejects(settingsFile(['clear', '--in', at('settings.json'), '--contact', 'teams:nobody', '--out', at('x.json')]), /not a person’s address, or a link to a Teams chat/);
    assert.match(await settingsFile(['check', '--in', at('clear.json')]), /no contact$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('preparing a file: what is wrong is said before anything is written, and an encrypted one is opened again to be changed', async () => {
  const owner = (await readOwnerKey((await createKeys()).owner)).key;
  const problem = async (raw, options) => (await prepareSettings(raw, options)).problems?.[0].key;
  assert.equal(await problem({ ...SETTINGS, updates: { nextKey: owner.user } }, {}), 'org.pub.err.nextClear');
  assert.equal(await problem(SETTINGS, { contact: 'nobody' }), 'org.err.contact');
  assert.equal(await problem(SETTINGS, { link: 'http://acme.example.test/' }), 'org.err.updatesLink');
  assert.equal(await problem({ ...SETTINGS, talentia: { url: 'http://acme.example.test', signInName: 'acme' } }, { owners: [owner] }), 'org.err.talentiaUrl');
  // Signed settings need a revision (1.98): an older file put back at the link is told by it. Clear ones do not.
  const { revision, ...none } = SETTINGS;
  assert.equal(await problem(none, { owners: [owner] }), 'org.pub.err.revision');
  assert.equal(await problem(SETTINGS, { owners: [owner], revision: '' }), 'org.pub.err.revision');
  assert.equal(await problem(none, { owners: [owner], revision: 0 }), undefined);
  assert.equal(await problem(none, {}), undefined);
  const made = await prepareSettings(SETTINGS, { owners: [owner], contact: 'https://acme.example.test/chat' });
  assert.equal(made.settings.contact, 'https://acme.example.test/chat');
  assert.deepEqual((await openToEdit(made.text, { keys: [owner.user] })).raw, { ...SETTINGS, contact: 'https://acme.example.test/chat' });
  assert.equal((await openToEdit(made.text)).need, 'key');
  // Only services: settings to add on top of others.
  const part = await prepareSettings({ format: 'po-boost-organization', version: 2, revision: 1, budgets: { lineRef: { pattern: 'B[0-9]{4}' } } }, { owners: [owner] });
  assert.deepEqual([part.problems, part.settings, part.read.signed], [undefined, null, true]);
});

test('a sync section (1.99): combinations that cannot work are refused, and check says what it does', async () => {
  const MINE = '11111111-1111-4111-8111-111111111111';
  const problem = async (sync) => (await prepareSettings({ ...SETTINGS, sync }, {})).problems?.[0];
  assert.deepEqual((await problem({ accounts: 'approved' })).key, 'org.err.syncNoTenants');
  assert.equal((await problem({ linkAndKey: { default: 'on' } })).key, 'org.err.syncNoTenants');
  assert.equal((await problem({ accounts: 'sometimes' })).key, 'org.err.sync');
  assert.equal((await prepareSettings({ format: 'po-boost-organization', version: 2, revision: 1, sync: { accounts: 'any' } }, {})).problems[0].key, 'org.err.syncAddOn');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'po-boost-sync-'));
  try {
    const sync = { tenants: [MINE], accounts: 'approved', data: { default: 'on', userCanChange: false } };
    await writeFile(path.join(dir, 's.json'), JSON.stringify({ ...SETTINGS, sync }));
    assert.match(await settingsFile(['check', '--in', path.join(dir, 's.json')]), /sync on, enforced, link and key off unless changed, approved accounts, 1 approved tenant\(s\)/);
    await writeFile(path.join(dir, 'bad.json'), JSON.stringify({ ...SETTINGS, sync: { accounts: 'approved' } }));
    await assert.rejects(settingsFile(['check', '--in', path.join(dir, 'bad.json')]), /sync\.tenants/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
