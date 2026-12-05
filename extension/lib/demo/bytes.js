// Bytes for the test copy of Talentia (lib/demo/talentia.js), the same in Node and in the browser: text, random values,
// base64, search and concatenation, little-endian writes. No Node API.
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const utf8 = (text) => encoder.encode(String(text ?? ''));
export const textOf = (bytes) => decoder.decode(bytes);
export const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export function base64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
export function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
// The first `needle` (bytes or text) in `bytes` from `from`, or -1.
export function indexOf(bytes, needle, from = 0) {
  const n = typeof needle === 'string' ? utf8(needle) : needle;
  outer: for (let i = Math.max(0, from); i <= bytes.length - n.length; i++) {
    for (let j = 0; j < n.length; j++) if (bytes[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}
// A fixed-size block of little-endian fields: [[offset, value, bytes (2 or 4)], …].
export function block(size, fields) {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  for (const [offset, value, width] of fields) {
    if (width === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value >>> 0, true);
  }
  return out;
}
// Strings compared in a time that does not depend on where they differ.
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
