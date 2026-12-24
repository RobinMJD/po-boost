// The text of a file from elsewhere (the CSV files of lib/budget-import.js): which encoding its bytes are in, and its decoding.
// A byte order mark decides first; then UTF-16 without one, when the zero bytes of its ASCII characters show it; then UTF-8
// when valid. Else a one-byte Western encoding, chosen from what its characters would read as: legacy encodings cannot be
// told apart for certain, so `sure` says when the choice is weak.

// Every encoding the user can choose, in the order of the list: [id, its usual name, the languages it is for].
export const ENCODINGS = Object.freeze([
  ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'],
  ['windows-1252', 'Windows-1252', 'western'], ['macintosh', 'Mac Roman', 'westernMac'], ['cp850', 'CP850', 'westernDos'], ['cp437', 'CP437', 'usDos'], ['iso-8859-15', 'ISO-8859-15', 'western'],
  ['windows-1250', 'Windows-1250', 'central'], ['iso-8859-2', 'ISO-8859-2', 'central'],
  ['windows-1251', 'Windows-1251', 'cyrillic'], ['koi8-r', 'KOI8-R', 'cyrillic'], ['koi8-u', 'KOI8-U', 'cyrillic'], ['ibm866', 'CP866', 'cyrillic'], ['iso-8859-5', 'ISO-8859-5', 'cyrillic'],
  ['windows-1253', 'Windows-1253', 'greek'], ['iso-8859-7', 'ISO-8859-7', 'greek'], ['windows-1254', 'Windows-1254', 'turkish'],
  ['windows-1257', 'Windows-1257', 'baltic'], ['iso-8859-13', 'ISO-8859-13', 'baltic'],
  ['shift_jis', 'Shift-JIS', 'japanese'], ['euc-jp', 'EUC-JP', 'japanese'], ['gb18030', 'GB18030', 'chineseSimple'], ['big5', 'Big5', 'chineseTraditional'], ['euc-kr', 'EUC-KR', 'korean'],
]);
// Those chosen from the bytes, the likeliest first (ties go to it).
const WESTERN = Object.freeze(['windows-1252', 'macintosh', 'cp850', 'cp437']);

// TextDecoder has no DOS code page: the upper half (0x80–0xFF) of the two Western ones.
export const DOS_PAGES = Object.freeze({
  cp437: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0',
  cp850: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0',
});

export function decodeBytes(bytes, encoding) {
  const upper = DOS_PAGES[encoding];
  if (!upper) return new TextDecoder(encoding).decode(bytes);
  const parts = [];
  const codes = new Uint16Array(8192);
  for (let at = 0; at < bytes.length; at += codes.length) {
    const n = Math.min(codes.length, bytes.length - at);
    for (let i = 0; i < n; i += 1) codes[i] = bytes[at + i] < 0x80 ? bytes[at + i] : upper.charCodeAt(bytes[at + i] - 0x80);
    parts.push(String.fromCharCode.apply(null, codes.subarray(0, n)));
  }
  return parts.join('');
}

// Replacement characters, control characters and NUL: what a file read in the wrong encoding shows.
export const hasUnreadable = (text) => /[\u0000\ufffd\u0080-\u009f]/.test(text);

function utf16Of(bytes) {
  if (bytes.length < 4 || bytes.length % 2) return null;
  const n = Math.min(bytes.length, 65536);
  const zeros = [0, 0];
  for (let i = 0; i < n; i += 1) if (!bytes[i]) zeros[i % 2] += 1;
  const many = Math.max(1, n / 100);
  const encoding = zeros[1] >= many && zeros[0] * 10 <= zeros[1] ? 'utf-16le' : zeros[0] >= many && zeros[1] * 10 <= zeros[0] ? 'utf-16be' : null;
  if (!encoding) return null;
  try { new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { return null; }
  return encoding;
}

// The lines that hold bytes above ASCII (whole lines, so no character is cut): enough to judge a large file by.
function samplesOf(bytes) {
  const parts = [];
  let size = 0;
  let start = 0;
  let high = false;
  for (let i = 0; i <= bytes.length && parts.length < 200 && size < 65536; i += 1) {
    const b = bytes[i];
    if (i < bytes.length && b !== 10 && b !== 13) {
      if (b >= 0x80) high = true;
      continue;
    }
    if (high) {
      const line = bytes.subarray(start, Math.min(i, start + 4096));
      parts.push(line);
      size += line.length + 1;
    }
    start = i + 1;
    high = false;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    out[at + p.length] = 10;
    at += p.length + 1;
  }
  return out;
}

const LETTER = /\p{L}/u;
const isLetter = (c) => LETTER.test(c);
const isLower = (c) => c !== c.toUpperCase();
const COMMON = 'àáâãäåæçèéêëìíîïñòóôõöøùúûüýÿœß';
const PUNCTUATION = '’‘“”«»–—…€\u00a0';
const SIGNS = '°²³£¥§µ±½¼¾×÷·•©®™‚„¿¡ªº';

// How likely `c`, between `prev` and `next`, is in a Western European text.
function likely(prev, c, next) {
  if (/[\u0000-\u001f\u007f-\u009f\ufffd]/.test(c)) return -10;
  const before = isLetter(prev);
  const after = isLetter(next);
  if (isLetter(c)) {
    // Three accented letters in a row: another alphabet read as this one.
    if (prev > '\u007f' && next > '\u007f' && before && after) return -3;
    const low = c.toLowerCase();
    if (!COMMON.includes(low)) return -1;
    if (isLower(c)) return before || after ? 4 : low === 'à' ? 3 : -1;
    if (before && isLower(prev)) return -4;
    if (before || (after && !isLower(next))) return 3;
    return after ? 2 : -1;
  }
  if (PUNCTUATION.includes(c)) {
    if (before && after && c !== '\u00a0') return c === '’' ? 4 : -5;
    return 3;
  }
  if (SIGNS.includes(c)) {
    if (before && after) return -4;
    return /[\d ]/.test(prev) || /[\d ]/.test(next) ? 1 : -1;
  }
  return -6;
}

function judge(text) {
  let total = 0;
  let count = 0;
  let poor = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) < 0x80) continue;
    const s = likely(text[i - 1] || ' ', text[i], text[i + 1] || ' ');
    total += s;
    count += 1;
    if (s < 0) poor += 1;
  }
  return { total, mean: total / (count || 1), poor: poor / (count || 1) };
}

// { encoding, sure }
export function detectEncoding(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', sure: true };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', sure: true };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', sure: true };
  const utf16 = utf16Of(bytes);
  if (utf16) return { encoding: utf16, sure: true };
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { encoding: 'utf-8', sure: true };
  } catch { /* not UTF-8 */ }
  const sample = samplesOf(bytes);
  const read = WESTERN.map((encoding) => {
    const text = decodeBytes(sample, encoding);
    return { encoding, text, ...judge(text) };
  }).sort((a, b) => b.total - a.total);
  const [best] = read;
  const rival = read.find((r) => r.text !== best.text);
  const sure = best.mean >= 1.5 && best.poor <= 0.2 && (!rival || best.total - rival.total >= Math.max(2, Math.abs(best.total) * 0.1));
  return { encoding: best.encoding, sure };
}
