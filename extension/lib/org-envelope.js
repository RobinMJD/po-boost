// Organization settings nobody else can read or replace (1.96): a settings file may be encrypted and signed. The owner
// makes a pair of keys: the owner's key encrypts and signs, the users' key decrypts and checks the signature. A user holds
// one text for both, which cannot make a file: whoever has it reads the settings, and still cannot put others at the link.
//
//   { format: 'po-boost-sealed-settings', version: 1, cipher: 'ECDH-P256+HKDF-SHA-256+AES-256-GCM', signature: 'ECDSA-P256-SHA-256',
//     iv, data,                                  the settings' JSON, encrypted with a key made for this file only
//     keys: [{ id, epk, iv, key, sig }] }        for each pair: that key, encrypted for it, and its signature of the file
//
// Several pairs may open one file, so that an earlier key and the next one both work while users move from one to the
// other. All in base64url. WebCrypto only, with algorithms every Chromium since 37 has. The users' key is written in
// base32 (letters and digits, no case): a mail or a chat never changes it, and a double click selects it whole.
import { MAX_ORG_BYTES } from './org-config.js';

export const SEALED_FORMAT = 'po-boost-sealed-settings';
export const SEALED_VERSION = 1;
export const OWNER_FORMAT = 'po-boost-owner-key';
export const USER_KEY_PREFIX = 'POB1';
// Base64 is a third larger than the settings, plus the keys.
export const MAX_SEALED_BYTES = Math.ceil(MAX_ORG_BYTES * 1.4) + 16 * 1024;
export const MAX_SEALED_KEYS = 10;
const CIPHER = 'ECDH-P256+HKDF-SHA-256+AES-256-GCM';
const SIGNATURE = 'ECDSA-P256-SHA-256';
const EC = 'P-256';
const B64URL = /^[A-Za-z0-9_-]+$/;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ID_RE = /^[0-9a-f]{16}$/;
const SCALAR = 32;
const POINT = 65;
const SUM = 4;
// Its text once the prefix is off: 32 bytes to decrypt, 64 to check the signature, 4 to catch a typing error.
const USER_KEY_BYTES = SCALAR + POINT - 1 + SUM;
const USER_KEY_CHARS = (USER_KEY_BYTES * 8) / 5;
// A P-256 private key as PKCS#8, up to its 32 bytes (RFC 5915, without the public key, which they give).
const PKCS8_HEAD = Uint8Array.of(0x30, 0x41, 0x02, 0x01, 0x00, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x04, 0x27, 0x30, 0x25, 0x02, 0x01, 0x01, 0x04, 0x20);

const encoder = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function toB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text, length = null) {
  if (typeof text !== 'string' || !B64URL.test(text) || text.length % 4 === 1) return null;
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  if (length != null && bin.length !== length) return null;
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toBase32(bytes) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

function fromBase32(text) {
  const out = new Uint8Array(Math.floor((text.length * 5) / 8));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of text) {
    const v = BASE32.indexOf(c);
    if (v < 0) return null;
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out[at] = (value >> (bits - 8)) & 0xff;
      at += 1;
      bits -= 8;
    }
  }
  return out;
}

const sha256 = async (bytes) => new Uint8Array(await subtle().digest('SHA-256', bytes));
// What a pair is called in a file: from the key that checks its signature, so it says nothing of the other half.
const idOf = async (verifyPoint) => [...(await sha256(join(encoder.encode('po-boost key id\n'), verifyPoint))).subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sumOf = async (bytes) => (await sha256(join(encoder.encode('po-boost user key\n'), bytes))).subarray(0, SUM);

const publicKey = (point, name) => subtle().importKey('raw', point, { name, namedCurve: EC }, true, name === 'ECDSA' ? ['verify'] : []);
const privateKey = (scalar, name) => subtle().importKey('pkcs8', join(PKCS8_HEAD, scalar), { name, namedCurve: EC }, true, name === 'ECDSA' ? ['sign'] : ['deriveBits']);
const pointOf = async (key) => new Uint8Array(await subtle().exportKey('raw', key));
const scalarOf = async (key) => fromB64url((await subtle().exportKey('jwk', key)).d, SCALAR);

async function userKeyText(scalar, verifyPoint) {
  const body = join(scalar, verifyPoint.subarray(1));
  return USER_KEY_PREFIX + toBase32(join(body, await sumOf(body)));
}

// A new pair: { owner, user, id }. `owner`: the text of the file the owner keeps (it makes and signs the settings);
// `user`: the text given to the users; `id`: what both are called in a sealed file.
export async function createKeys() {
  const open = await subtle().generateKey({ name: 'ECDH', namedCurve: EC }, true, ['deriveBits']);
  const sign = await subtle().generateKey({ name: 'ECDSA', namedCurve: EC }, true, ['sign', 'verify']);
  const verifyPoint = await pointOf(sign.publicKey);
  const id = await idOf(verifyPoint);
  const user = await userKeyText(await scalarOf(open.privateKey), verifyPoint);
  const owner = {
    format: OWNER_FORMAT, version: SEALED_VERSION, id, encrypt: toB64url(await pointOf(open.publicKey)), sign: toB64url(await scalarOf(sign.privateKey)), userKey: user,
  };
  return { owner: `${JSON.stringify(owner, null, 2)}\n`, user, id };
}

// The users' key as pasted (spaces, line breaks, quotes and case aside): { key: { id, text, open, verify } } or { problem }.
// No problem ever repeats what was typed.
export async function readUserKey(value) {
  const text = String(value ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!text) return { problem: { key: 'org.key.err.empty' } };
  if (!text.startsWith(USER_KEY_PREFIX)) return { problem: { key: 'org.key.err.notKey' } };
  const written = text.slice(USER_KEY_PREFIX.length);
  if (written.length !== USER_KEY_CHARS) return { problem: { key: 'org.key.err.length', params: { n: text.length, expected: USER_KEY_CHARS + USER_KEY_PREFIX.length } } };
  const bytes = fromBase32(written);
  const body = bytes?.subarray(0, USER_KEY_BYTES - SUM);
  if (!bytes || (await sumOf(body)).some((b, i) => b !== bytes[USER_KEY_BYTES - SUM + i])) return { problem: { key: 'org.key.err.typing' } };
  try {
    const verifyPoint = join(Uint8Array.of(4), body.subarray(SCALAR));
    return { key: { id: await idOf(verifyPoint), text, open: await privateKey(body.subarray(0, SCALAR), 'ECDH'), verify: await publicKey(verifyPoint, 'ECDSA') } };
  } catch {
    return { problem: { key: 'org.key.err.typing' } };
  }
}

// The owner's key file: { key: { id, user, encrypt, sign } } or { problem }.
export async function readOwnerKey(value) {
  let raw = null;
  try {
    raw = JSON.parse(String(value ?? '').replace(/^\ufeff/, ''));
  } catch { /* not one */ }
  if (!isObj(raw) || raw.format !== OWNER_FORMAT) return { problem: { key: 'org.owner.err.notKey' } };
  if (raw.version !== SEALED_VERSION) return { problem: { key: 'org.err.sealedVersion' } };
  const encrypt = fromB64url(raw.encrypt, POINT);
  const sign = fromB64url(raw.sign, SCALAR);
  const { key: user } = await readUserKey(raw.userKey);
  if (!encrypt || !sign || !user) return { problem: { key: 'org.owner.err.damaged' } };
  try {
    const key = { id: user.id, user: user.text, encrypt: await publicKey(encrypt, 'ECDH'), sign: await privateKey(sign, 'ECDSA') };
    // Both halves are the same pair's: else every user would be told the file was changed.
    const probe = random(32);
    const signed = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key.sign, probe);
    const shared = await subtle().generateKey({ name: 'ECDH', namedCurve: EC }, false, ['deriveBits']);
    const a = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: key.encrypt }, shared.privateKey, 256));
    const b = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: shared.publicKey }, user.open, 256));
    if (!(await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, user.verify, signed, probe)) || a.some((x, i) => x !== b[i])) return { problem: { key: 'org.owner.err.damaged' } };
    return { key };
  } catch {
    return { problem: { key: 'org.owner.err.damaged' } };
  }
}

// The key that opens the file's own, for one pair: from both sides of the exchange.
async function wrappingKey(privateSide, publicSide, epk, id, usage) {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: publicSide }, privateSide, 256);
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: encoder.encode(`${SEALED_FORMAT}\n${SEALED_VERSION}\n${id}`) }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

const boundTo = () => encoder.encode([SEALED_FORMAT, SEALED_VERSION, CIPHER, SIGNATURE].join('\n'));
// What each signature covers: everything in the file but the signatures.
const signedBytes = (env) => encoder.encode([SEALED_FORMAT, SEALED_VERSION, CIPHER, SIGNATURE, env.iv, env.data, ...env.keys.map((k) => [k.id, k.epk, k.iv, k.key].join(' '))].join('\n'));

// `text` (a settings file) encrypted and signed for `owners` (readOwnerKey's keys), as the text of the file to publish.
export async function sealSettings(text, owners) {
  if (!owners.length || owners.length > MAX_SEALED_KEYS || new Set(owners.map((o) => o.id)).size !== owners.length) throw new Error('One to ten different keys are needed');
  const secret = random(32);
  const iv = random(12);
  const content = await subtle().importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: boundTo() }, content, encoder.encode(text)));
  const env = { format: SEALED_FORMAT, version: SEALED_VERSION, cipher: CIPHER, signature: SIGNATURE, iv: toB64url(iv), data: toB64url(data), keys: [] };
  for (const owner of owners) {
    const once = await subtle().generateKey({ name: 'ECDH', namedCurve: EC }, true, ['deriveBits']);
    const epk = await pointOf(once.publicKey);
    const wrapIv = random(12);
    const wrap = await wrappingKey(once.privateKey, owner.encrypt, epk, owner.id, 'encrypt');
    const key = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: wrapIv }, wrap, secret));
    env.keys.push({ id: owner.id, epk: toB64url(epk), iv: toB64url(wrapIv), key: toB64url(key) });
  }
  const signed = signedBytes(env);
  for (const [i, owner] of owners.entries()) {
    env.keys[i].sig = toB64url(new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, owner.sign, signed)));
  }
  return `${JSON.stringify(env, null, 2)}\n`;
}

// Whether a file is an encrypted one: null when it is not (clear settings, or no settings at all), else { envelope } or
// { problem }.
export function sealedOf(text) {
  let raw = null;
  try {
    raw = JSON.parse(String(text ?? '').replace(/^\ufeff/, ''));
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.format !== SEALED_FORMAT) return null;
  if (Number.isInteger(raw.version) && raw.version > SEALED_VERSION) return { problem: { key: 'org.err.sealedVersion' } };
  const whole = raw.version === SEALED_VERSION && raw.cipher === CIPHER && raw.signature === SIGNATURE && fromB64url(raw.iv, 12) && fromB64url(raw.data)
    && Array.isArray(raw.keys) && raw.keys.length > 0 && raw.keys.length <= MAX_SEALED_KEYS
    && raw.keys.every((k) => isObj(k) && ID_RE.test(k.id) && fromB64url(k.epk, POINT) && fromB64url(k.iv, 12) && fromB64url(k.key, 48) && fromB64url(k.sig, 64));
  return whole ? { envelope: raw } : { problem: { key: 'org.err.sealedDamaged' } };
}

// An envelope opened with the first of `keys` (readUserKey's) it is made for: { text, id } or { problem }. The signature is
// checked before anything is decrypted. `otherKey`: true when none of them is one of the file's, so that another is asked for.
export async function openSealed(envelope, keys) {
  for (const key of keys) {
    const entry = envelope.keys.find((k) => k.id === key.id);
    if (!entry) continue;
    try {
      if (!(await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, key.verify, fromB64url(entry.sig), signedBytes(envelope)))) return { problem: { key: 'org.err.sealedSignature' } };
      const epk = fromB64url(entry.epk);
      const wrap = await wrappingKey(key.open, await publicKey(epk, 'ECDH'), epk, key.id, 'decrypt');
      const secret = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64url(entry.iv) }, wrap, fromB64url(entry.key));
      const content = await subtle().importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
      const data = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64url(envelope.iv), additionalData: boundTo() }, content, fromB64url(envelope.data));
      return { text: new TextDecoder().decode(data), id: key.id };
    } catch {
      return { problem: { key: 'org.err.sealedDamaged' } };
    }
  }
  return { otherKey: true, problem: { key: 'org.err.sealedKey' } };
}
