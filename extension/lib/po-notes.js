// A note per PO (1.55): the user's own follow-up on it (what was done, asked, awaited), one text to write, edit or clear
// on its page. Kept in this browser (store.KEYS.poNotes) and in backups unless the user leaves them out (lib/backup.js):
// never sent to Talentia or VDoc, kept
// after the PO leaves Talentia's lists (a closed PO's follow-up still matters). { "company|PO number": { text, at } };
// MAX_NOTES POs at most, the latest written kept. Pure functions.
export const MAX_NOTES = 2000;
export const MAX_NOTE = 5000;
const KEY = /^[A-Za-z0-9_.-]{0,20}\|\d{1,12}$/;
// Characters that change how text shows without being seen; line breaks and tabs stay.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

export const noteKey = (order) => `${order?.company || ''}|${order?.number || ''}`;

// A note as kept: line breaks as \n, no invisible characters, no trailing blank, MAX_NOTE characters at most.
export const cleanNote = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(INVISIBLE, '').replace(/\s+$/, '').slice(0, MAX_NOTE);

// What this browser keeps, read strictly.
export function notesMapOf(value) {
  const out = {};
  if (!isMap(value)) return out;
  for (const [key, e] of Object.entries(value)) {
    if (!KEY.test(key) || !isMap(e) || typeof e.text !== 'string') continue;
    const text = cleanNote(e.text);
    if (text) out[key] = { text, at: Number(e.at) || 0 };
  }
  return out;
}

// `order`'s note ({ text, at }), or null.
export const noteOf = (map, order) => (order?.number ? map?.[noteKey(order)] || null : null);

// The kept notes with `order`'s set to `text` (empty: cleared); the value as it was when nothing changes.
export function withPoNote(value, order, text, now = Date.now()) {
  const key = noteKey(order);
  if (!KEY.test(key)) return value;
  const map = notesMapOf(value);
  const next = cleanNote(text);
  if ((map[key]?.text || '') === next) return value;
  if (next) map[key] = { text: next, at: now };
  else delete map[key];
  return compactPoNotes(map);
}

// At most MAX_NOTES POs, the latest written first.
export function compactPoNotes(value) {
  const map = notesMapOf(value);
  const entries = Object.entries(map);
  if (entries.length <= MAX_NOTES && isMap(value) && entries.length === Object.keys(value).length) return value;
  return Object.fromEntries(entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_NOTES));
}

// A note as its mark's tooltip shows it: as written (line breaks, blank lines, indents), up to TIP_LINES lines and
// TIP_CHARS characters (`cut`: there is more, on the PO's page).
const TIP_LINES = 24;
const TIP_CHARS = 1200;
export function noteTip(full) {
  const lines = String(full || '').split('\n');
  let text = lines.slice(0, TIP_LINES).join('\n');
  let cut = lines.length > TIP_LINES;
  if (text.length > TIP_CHARS) {
    text = text.slice(0, TIP_CHARS).replace(/(\S)\s+\S*$/, '$1');
    cut = true;
  }
  text = text.replace(/\s+$/, '');
  return { text: cut ? `${text}…` : text, cut };
}
