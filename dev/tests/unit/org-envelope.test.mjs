// Settings encrypted and signed for their users (lib/org-envelope.js): the keys are made here, for the tests only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeys, readUserKey, readOwnerKey, sealSettings, sealedOf, openSealed, SEALED_FORMAT, MAX_SEALED_BYTES } from '../../../extension/lib/org-envelope.js';
import { MAX_ORG_BYTES } from '../../../extension/lib/org-config.js';

const CLEAR = `${JSON.stringify({ format: 'po-boost-organization', version: 1, name: 'ACME é', talentia: { url: 'https://talentia.example.test', signInName: 'acme' } })}\n`;
const pair = async () => {
  const made = await createKeys();
  return { ...made, ownerKey: (await readOwnerKey(made.owner)).key, userKey: (await readUserKey(made.user)).key };
};
const [A, B, C] = await Promise.all([pair(), pair(), pair()]);
const sealed = async (owners, text = CLEAR) => sealedOf(await sealSettings(text, owners.map((o) => o.ownerKey))).envelope;
const flip = (s) => (s[5] === 'A' ? `${s.slice(0, 5)}B${s.slice(6)}` : `${s.slice(0, 5)}A${s.slice(6)}`);

test('settings sealed for two keys open with either, and with no other', async () => {
  const text = await sealSettings(CLEAR, [A.ownerKey, B.ownerKey]);
  assert.ok(!text.includes('talentia.example.test') && !text.includes('ACME'));
  const { envelope } = sealedOf(text);
  assert.deepEqual(await openSealed(envelope, [A.userKey]), { text: CLEAR, id: A.id });
  assert.deepEqual(await openSealed(envelope, [C.userKey, B.userKey]), { text: CLEAR, id: B.id });
  const other = await openSealed(envelope, [C.userKey]);
  assert.equal(other.otherKey, true);
  assert.equal(other.problem.key, 'org.err.sealedKey');
});

test('a sealed file changed anywhere is refused, whoever changed it', async () => {
  const env = await sealed([A, B]);
  const changed = [
    { ...env, data: flip(env.data) },
    { ...env, iv: flip(env.iv) },
    { ...env, keys: [env.keys[0]] },
    { ...env, keys: [{ ...env.keys[0], key: flip(env.keys[0].key) }, env.keys[1]] },
    { ...env, keys: [{ ...env.keys[0], sig: flip(env.keys[0].sig) }, env.keys[1]] },
  ];
  for (const e of changed) assert.equal((await openSealed(e, [A.userKey])).problem?.key, 'org.err.sealedSignature');
  // Someone else's file, made under the users' key's name: its signature is not the owner's.
  const forged = await sealed([C]);
  forged.keys[0].id = A.id;
  assert.equal((await openSealed(forged, [A.userKey])).problem.key, 'org.err.sealedSignature');
});

test('the users\' key: one word, read however it was pasted, a typing error said without repeating it', async () => {
  assert.match(A.user, /^POB1[A-Z2-7]{160}$/);
  const messy = `“${A.user.toLowerCase().match(/.{1,40}/g).join(' \n')}”`;
  assert.equal((await readUserKey(messy)).key.id, A.id);
  const swapped = A.user.slice(0, 20) + (A.user[20] === 'A' ? 'B' : 'A') + A.user.slice(21);
  const cases = { '': 'org.key.err.empty', 'hello there': 'org.key.err.notKey', [A.user.slice(0, -1)]: 'org.key.err.length', [swapped]: 'org.key.err.typing' };
  for (const [value, key] of Object.entries(cases)) {
    const { problem } = await readUserKey(value);
    assert.equal(problem.key, key);
    assert.ok(!JSON.stringify(problem).includes(A.user.slice(4, 16)));
  }
});

test('the owner\'s key file: read back, refused once its halves are not of one pair', async () => {
  assert.equal(A.ownerKey.id, A.id);
  const mixed = JSON.stringify({ ...JSON.parse(A.owner), sign: JSON.parse(B.owner).sign });
  assert.equal((await readOwnerKey(mixed)).problem.key, 'org.owner.err.damaged');
  assert.equal((await readOwnerKey(CLEAR)).problem.key, 'org.owner.err.notKey');
});

test('clear settings are not taken for sealed ones; a later or damaged format is said', async () => {
  assert.equal(sealedOf(CLEAR), null);
  assert.equal(sealedOf('not json'), null);
  assert.equal(sealedOf(JSON.stringify({ format: SEALED_FORMAT, version: 2 })).problem.key, 'org.err.sealedVersion');
  assert.equal(sealedOf(JSON.stringify({ format: SEALED_FORMAT, version: 1 })).problem.key, 'org.err.sealedDamaged');
});

test('the largest settings still fit once sealed', async () => {
  const text = await sealSettings('x'.repeat(MAX_ORG_BYTES), [A.ownerKey, B.ownerKey]);
  assert.ok(text.length <= MAX_SEALED_BYTES);
});
