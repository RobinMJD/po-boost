// Backups protected by a password: the whole file is encrypted, so that without the password nothing in it can be read,
// not even a date or a count. AES-256-GCM, whose key comes from the password through PBKDF2-SHA-256 (600,000 iterations,
// a random salt per file); GCM also tells a wrong password, or a file changed since it was saved, from the right one.
// The password is never kept: a forgotten one cannot be recovered.
//
//   { format: 'po-boost-backup', formatVersion: 2,
//     protected: { cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA-256', iterations, salt, iv, data } }
//
// salt, iv and data in base64url; data is the backup's own JSON (formatVersion 1) once decrypted, which an import then
// checks like any other file. PO Boost 1.10 and older read formatVersion 2 as "made by a newer PO Boost".
import { FORMATS, MAX_FILE_BYTES, toJsonText, ExportError, ImportError, isBackupFormat } from './backup.js';

export const PROTECTED_VERSION = 2;
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 1000;
const CIPHER = 'AES-256-GCM';
const KDF = 'PBKDF2-SHA-256';
const ITERATIONS = 600000;
// A file asking for fewer is not one PO Boost wrote; more would only make opening it hang.
const ITERATIONS_MIN = 100000;
const ITERATIONS_MAX = 5000000;
const B64URL = /^[A-Za-z0-9_-]+$/;

const encoder = new TextEncoder();
const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const subtle = () => globalThis.crypto.subtle;
// What the encryption is bound to: the same file with other settings does not open. `format`: the file's own (a file
// written before the extension took its name says the earlier one, lib/backup.js EARLIER_FORMATS).
const boundTo = (format, iterations) => encoder.encode([format, PROTECTED_VERSION, CIPHER, KDF, iterations].join('\n'));

function toB64url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text) {
  if (typeof text !== 'string' || !B64URL.test(text) || text.length % 4 === 1) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

// The same password whichever way its accents were typed.
const passwordBytes = (password) => encoder.encode(String(password ?? '').normalize('NFC'));

// Why `password` cannot protect a backup ('short', 'long'), or null.
export function passwordProblem(password) {
  const text = String(password ?? '').normalize('NFC');
  if ([...text].length < PASSWORD_MIN) return 'short';
  if (text.length > PASSWORD_MAX) return 'long';
  return null;
}

async function keyOf(password, salt, iterations) {
  const base = await subtle().importKey('raw', passwordBytes(password), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export const isProtected = (file) => isObj(file) && isBackupFormat(file.format) && file.protected != null;

// A backup file (lib/backup.js buildBackup) protected by `password`. Throws ExportError('too_large') when the result
// could not be imported again (over 5 MB), and an Error for a password passwordProblem() refuses.
export async function protectBackup(file, password, { iterations = ITERATIONS } = {}) {
  if (passwordProblem(password)) throw new Error('protectBackup: password refused');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await keyOf(password, salt, iterations);
  const data = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: boundTo(FORMATS.backup, iterations), tagLength: 128 }, key, encoder.encode(JSON.stringify(file))));
  const out = {
    format: FORMATS.backup,
    formatVersion: PROTECTED_VERSION,
    protected: { cipher: CIPHER, kdf: KDF, iterations, salt: toB64url(salt), iv: toB64url(iv), data: toB64url(data) },
  };
  if (encoder.encode(toJsonText(out)).length > MAX_FILE_BYTES) throw new ExportError('too_large');
  return out;
}

// A protected file's settings, read strictly before any password is asked: ImportError 'newer' or 'damaged' otherwise.
export function readProtected(file) {
  if (!isProtected(file)) throw new ImportError('not_po_boost');
  if (!Number.isInteger(file.formatVersion) || file.formatVersion < PROTECTED_VERSION) throw new ImportError('damaged', { part: 'file' });
  if (file.formatVersion > PROTECTED_VERSION) throw new ImportError('newer', { version: file.formatVersion });
  const p = file.protected;
  const damaged = () => { throw new ImportError('damaged', { part: 'file' }); };
  if (!isObj(p) || p.cipher !== CIPHER || p.kdf !== KDF || !Number.isInteger(p.iterations) || p.iterations < ITERATIONS_MIN || p.iterations > ITERATIONS_MAX) damaged();
  const salt = fromB64url(p.salt);
  const iv = fromB64url(p.iv);
  const data = fromB64url(p.data);
  if (!salt || salt.length < 16 || salt.length > 64 || !iv || iv.length !== 12 || !data || data.length <= 16) damaged();
  return { iterations: p.iterations, salt, iv, data };
}

// The backup inside a protected file, as it was exported (to be checked by planImport like any file). Throws
// ImportError 'wrong_password' (or a file changed since it was saved: the two cannot be told apart), or as
// readProtected() does.
export async function unprotectBackup(file, password) {
  const { iterations, salt, iv, data } = readProtected(file);
  const key = await keyOf(password, salt, iterations);
  let plain;
  try {
    plain = await subtle().decrypt({ name: 'AES-GCM', iv, additionalData: boundTo(file.format, iterations), tagLength: 128 }, key, data);
  } catch {
    throw new ImportError('wrong_password');
  }
  let inner;
  try {
    inner = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plain));
  } catch {
    throw new ImportError('damaged', { part: 'file' });
  }
  // One protection only, around a backup: anything else inside is not what PO Boost wrote.
  if (!isObj(inner) || isProtected(inner) || inner.format !== file.format) throw new ImportError('damaged', { part: 'file' });
  return inner;
}
