// extension/lib/protect.js: backups protected by a password.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBackup, planImport, toJsonText, ImportError, ExportError, EARLIER_FORMATS } from '../../../extension/lib/backup.js';
import { protectBackup, unprotectBackup, readProtected, isProtected, passwordProblem } from '../../../extension/lib/protect.js';
import { exportMarks } from '../../../extension/lib/marks.js';
import { newDraft } from '../../../extension/lib/model.js';

const NOW = Date.UTC(2026, 10, 27, 9, 0);
const PASSWORD = 'blue truck orders';
// The quickest PO Boost accepts, for the tests that do not check the default.
const FAST = { iterations: 100000 };
const roundTrip = (file) => JSON.parse(toJsonText(file));

async function backup() {
  const draft = {
    ...newDraft({ company: '999001' }), id: 'd_1', createdAt: NOW, updatedAt: NOW, description: 'Data Engineer - A. MARTIN',
    supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, copiedFrom: { kind: 'talentia', label: 'PO 95890' },
    lines: [{ category: null, subcategory: null, item: null, description: 'Licences', quantity: 2, unit: null, unitPrice: 150 }],
  };
  const poMarks = { tags: [{ id: 'g_a', name: 'Morgan', color: 'violet' }], pos: { '999001|95890': { fav: true, tags: ['g_a'], desc: 'FIN-IT-00042 - Fabrikam', at: NOW } }, pending: [] };
  const stored = { templates: [{ id: 't_1', name: 'Licences 2026', createdAt: NOW, draft: { ...draft, id: 'd_t' } }], drafts: { d_1: draft }, poMarks };
  const { section } = await exportMarks({ marks: poMarks }, { salt: 'abcdefghijklmnop' });
  return buildBackup(stored, { appVersion: '1.11.0', now: NOW, marks: section }).file;
}

// A backup protected as the extension wrote it before taking its name (1.41 and earlier): the earlier format, bound into
// the encryption.
async function earlierProtected(inner, password, iterations = 100000) {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const aad = enc.encode([EARLIER_FORMATS.backup, 2, 'AES-256-GCM', 'PBKDF2-SHA-256', iterations].join('\n'));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, key, enc.encode(JSON.stringify(inner))));
  const b64 = (u) => Buffer.from(u).toString('base64url');
  return { format: EARLIER_FORMATS.backup, formatVersion: 2, protected: { cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA-256', iterations, salt: b64(salt), iv: b64(iv), data: b64(data) } };
}

describe('backups protected by a password', () => {
  it('still opens a backup saved before the extension took its name, and imports it', async () => {
    const inner = { ...(await backup()), format: EARLIER_FORMATS.backup };
    const file = roundTrip(await earlierProtected(inner, PASSWORD));
    assert.equal(isProtected(file), true);
    const opened = await unprotectBackup(file, PASSWORD);
    assert.equal(opened.format, EARLIER_FORMATS.backup);
    const plan = planImport(opened, {}, { now: NOW, unlocked: true });
    assert.deepEqual([plan.kind, plan.templates.length], ['backup', 1]);
    await assert.rejects(unprotectBackup(file, 'another password here'), (err) => err instanceof ImportError && err.code === 'wrong_password');
  });

  it('hold nothing readable, and open with their password into the backup as it was', async () => {
    const file = await backup();
    const locked = roundTrip(await protectBackup(file, PASSWORD));
    assert.deepEqual(Object.keys(locked), ['format', 'formatVersion', 'protected']);
    assert.deepEqual([locked.format, locked.formatVersion, locked.protected.cipher, locked.protected.kdf, locked.protected.iterations],
      ['po-boost-backup', 2, 'AES-256-GCM', 'PBKDF2-SHA-256', 600000]);
    // Readable: the method only. Salt, iv and data are random or encrypted bytes in base64url, where a short word may
    // show by chance: checked as bytes, which hold no text of the backup.
    for (const part of ['salt', 'iv', 'data']) assert.match(locked.protected[part], /^[A-Za-z0-9_-]+$/, part);
    const readable = toJsonText({ ...locked, protected: { ...locked.protected, salt: '', iv: '', data: '' } });
    for (const leak of ['95890', 'MARTIN', 'Licences', 'Morgan', 'SUP-TEST-1', '999001', '2026-11-27', '1.11.0']) assert.ok(!readable.includes(leak), leak);
    const bytes = Buffer.from(locked.protected.data, 'base64url');
    for (const leak of ['po-boost-backup', 'Data Engineer', 'FIN-IT-00042', 'Licences 2026']) assert.ok(!bytes.includes(leak), `${leak} (bytes)`);
    assert.ok(isProtected(locked));
    assert.deepEqual(await unprotectBackup(locked, PASSWORD), roundTrip(file));
    assert.throws(() => planImport(locked, {}, { now: NOW }), (err) => err instanceof ImportError && err.code === 'locked', 'never read unopened');
    const other = roundTrip(await protectBackup(file, PASSWORD, FAST));
    assert.notEqual(other.protected.salt, locked.protected.salt, 'a salt of its own');
    assert.notEqual(other.protected.iv, locked.protected.iv);
  });

  it('a wrong password, or a file changed since, opens nothing; accents count whichever way they were typed', async () => {
    const file = await backup();
    const locked = roundTrip(await protectBackup(file, 'Réceptions 2026 !', FAST));
    const wrong = (err) => err instanceof ImportError && err.code === 'wrong_password';
    await assert.rejects(unprotectBackup(locked, 'Receptions 2026 !'), wrong);
    const data = locked.protected.data;
    const flipped = `${data.slice(0, 40)}${data[40] === 'A' ? 'B' : 'A'}${data.slice(41)}`;
    await assert.rejects(unprotectBackup({ ...locked, protected: { ...locked.protected, data: flipped } }, 'Réceptions 2026 !'), wrong);
    await assert.rejects(unprotectBackup({ ...locked, protected: { ...locked.protected, iterations: 999001 } }, 'Réceptions 2026 !'), wrong, 'its settings are bound to it');
    assert.deepEqual(await unprotectBackup(locked, 'Re\u0301ceptions 2026 !'), roundTrip(file), 'é typed as e and its accent');
  });

  it('reads the settings of a protected file strictly, before any password is asked', async () => {
    const locked = roundTrip(await protectBackup({ format: 'po-boost-backup', formatVersion: 1 }, PASSWORD, FAST));
    const damaged = (err) => err instanceof ImportError && err.code === 'damaged';
    for (const bad of [{ cipher: 'AES-128-CBC' }, { kdf: 'MD5' }, { iterations: 1000 }, { iterations: 1e9 }, { iterations: '600000' }, { salt: 'short' },
      { iv: 'AAAA' }, { data: 'AAAA' }, { data: 'not base64!' }, { salt: null }]) {
      assert.throws(() => readProtected({ ...locked, protected: { ...locked.protected, ...bad } }), damaged, JSON.stringify(bad));
    }
    assert.throws(() => readProtected({ ...locked, protected: 'x' }), damaged);
    assert.throws(() => readProtected({ ...locked, formatVersion: 3 }), (err) => err.code === 'newer');
    assert.equal(readProtected(locked).iterations, 100000);
  });

  it('opens into a backup only, which is then the only kind of backup an import takes', async () => {
    const file = await backup();
    const inside = await unprotectBackup(roundTrip(await protectBackup(file, PASSWORD, FAST)), PASSWORD);
    assert.equal(planImport(inside, {}, { now: NOW, unlocked: true }).drafts.add.length, 1);
    assert.throws(() => planImport(inside, {}, { now: NOW }), (err) => err instanceof ImportError && err.code === 'unprotected', 'the same backup in clear');
    const templates = roundTrip(await protectBackup({ format: 'po-boost-templates', formatVersion: 1, templates: [] }, PASSWORD, FAST));
    await assert.rejects(unprotectBackup(templates, PASSWORD), (err) => err instanceof ImportError && err.code === 'damaged', 'not what PO Boost writes');
  });

  it('asks for at least 12 characters, and saves no file it could not import again', async () => {
    assert.deepEqual(['short password', 'too short', '', 'x'.repeat(1001)].map(passwordProblem), [null, 'short', 'short', 'long']);
    await assert.rejects(protectBackup({ format: 'po-boost-backup' }, 'too short'), /password refused/);
    await assert.rejects(protectBackup({ format: 'po-boost-backup', pad: 'x'.repeat(4_000_000) }, PASSWORD, FAST), (err) => err instanceof ExportError && err.code === 'too_large');
  });
});
