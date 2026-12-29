// Shared notes (1.62): Talentia's texts of a PO ("Textes", its "Gestion des textes", observed 2026-12-02):
// a title and a text anyone who opens the PO in Talentia (or in PO Boost) reads, unlike the user's own notes
// (lib/po-notes.js, this browser only). Talentia keeps each one's dates (from, until: optional) and when it was created and
// changed, never who wrote it ("unknown", observed). Pure functions.
import { zonedDay } from './days.js';

// The PO header, the captured entity, and its working copy: Talentia moves a PO's texts there whenever its view
// ("Visualiser") is opened, their ids kept (observed 2026-12-04); its view's "Textes" then lists them, the PO's own none.
// A text of anything else is never shown, changed or deleted.
export const TEXT_ENTITY = 'EngEngagementEntete';
export const COPY_TEXT_ENTITY = 'EngEngagementEnteteTravail';
// Talentia's form limits (observed: maxlength 100 and 1000).
export const MAX_TITLE = 100;
export const MAX_TEXT = 1000;
// Its only type and status (observed): "NOTE".
export const NOTE_KIND = 'NOTE';
// An end date left empty comes back as a day thousands of years ahead (observed: 190288306800000).
const NO_END = Date.UTC(3000, 0, 1);
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const ID = /^\d{1,12}$/;

// A day as Paris sees it (Talentia's dates are Paris midnights), "YYYY-MM-DD", or null.
export function parisDay(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0 || n >= NO_END) return null;
  return zonedDay(n);
}

const stamp = (ms) => (Number.isFinite(Number(ms)) && Number(ms) > 0 ? Number(ms) : null);

// A text as kept: line breaks as \n, no invisible characters, no trailing blank.
export const cleanText = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(INVISIBLE, '').replace(/\s+$/, '');
// The lines of one of PO Boost's own texts that PO Boost did not write (someone added them in Talentia), each trimmed.
// `known`: a pattern for each line PO Boost writes there, each matching one line at most (the same line twice is unexpected).
export function addedLines(text, known) {
  const left = [...known];
  return cleanText(text).split('\n').map((line) => line.trim()).filter((line) => {
    if (!line) return false;
    const i = left.findIndex((re) => re.test(line));
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}
// The pattern of a fixed line of such a text, whatever its spaces.
export const lineLike = (line) => new RegExp(`^${line.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}$`, 'i');
// What to show of a text changed by hand before it is replaced: the lines added, else all of it (a value changed).
export const handLines = (text, added) => (added?.length ? added : cleanText(text).split('\n').map((line) => line.trim()).filter(Boolean));
// A title on one line, its spaces squeezed.
export const cleanTitle = (title) => String(title ?? '').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();

// Talentia's list of texts shows a text of several lines as its first line followed by "..." (observed 2026-12-09: only
// its form, "Modifier", holds it whole): a text listed so is `cut`, its whole text read from its form
// (lib/talentia/service.js readNotes).
export const LIST_CUT = '...';
const prefixOf = (note) => note.text.slice(0, note.text.length - LIST_CUT.length);
// A listed cut text `cut` and a whole one `whole`: the whole one has several lines, its first one the listed one.
const cutOf = (cut, whole) => whole.text.includes('\n') && whole.text.split('\n')[0] === prefixOf(cut);

// Whether `a` and `b` say the same text, either of them as the list cuts it (`cut`). Only to tell a note was not changed
// since it was read (sameNote, with its change time): a cut text never proves what was written (keptAs, formHolds).
export function sameText(a, b) {
  if (!a || !b) return false;
  if (a.text === b.text) return true;
  if (a.cut && !b.cut) return cutOf(a, b);
  if (b.cut && !a.cut) return cutOf(b, a);
  return false;
}

// A row of Talentia's list of texts (lib/talentia/parse.js tsweListRows): { id, title, text, cut (its text as the list
// cuts it, LIST_CUT), from, until, createdAt, modifiedAt, entityId, entityType, number and company (the PO its header
// names, when it does), type, status }, or null when it is not understood (no id).
export function sharedNoteOf(row) {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.id ?? '');
  if (!ID.test(id)) return null;
  const headers = String(row.headers ?? '').split(';');
  const text = cleanText(row.textAttachment);
  return {
    id,
    title: cleanTitle(row.name),
    text,
    cut: text.endsWith(LIST_CUT),
    from: parisDay(row.dateDebut),
    until: parisDay(row.dateFin),
    createdAt: stamp(row.creationDate),
    modifiedAt: stamp(row.lastModifiedDate),
    entityId: String(row.entityId ?? ''),
    entityType: String(row.entityType ?? ''),
    number: headers.length >= 4 ? headers[3] : '',
    company: headers.length >= 4 ? headers[0] : '',
    // On the working copy, Talentia keys a text by its header ("999001;;2;90001" → "999001__2_90001", observed).
    key: headers.length >= 4 ? headers.join('_') : '',
    type: String(row.textAttachmentType ?? ''),
    status: String(row.textAttachmentStatus ?? ''),
  };
}

// Whether a text read is `order`'s, on its PO header or its working copy (`entity`: that one only). On the header: by the
// PO's id, and by its number when its header says one. On the working copy, Talentia keys it by company, establishment,
// level and number instead of the PO's id ("999001__2_90001", observed 2026-12-04): its key must be its own header's, and
// that header this PO's (its number, and its company when known).
export function isNoteOf(note, order, entity = null) {
  if (!note || (entity && note.entityType !== entity)) return false;
  const number = String(order?.number ?? '');
  if (note.entityType === TEXT_ENTITY) return note.entityId === String(order?.id ?? '') && (!note.number || note.number === number);
  if (note.entityType !== COPY_TEXT_ENTITY) return false;
  return !!note.key && note.entityId === note.key && !!number && note.number === number && (!order?.company || note.company === String(order.company));
}

// A PO's notes from its two lists, read one after the other: one per id, as read last (a text moved between the reads is
// in both).
export function mergeNotes(...lists) {
  const byId = new Map();
  for (const list of lists) for (const note of list || []) byId.set(note.id, note);
  return [...byId.values()];
}

// A text's length as Talentia gets it: its line breaks sent as a browser's form sends them (two characters each).
export const sentLength = (text) => cleanText(text).replace(/\n/g, '\r\n').length;

// A note as the user wrote it, ready to send: { title, text }, or { problem } ('title', 'text', 'titleLong', 'textLong').
export function checkSharedNote({ title, text } = {}) {
  const t = cleanTitle(title);
  const x = cleanText(text);
  if (!t) return { problem: 'title' };
  if (t.length > MAX_TITLE) return { problem: 'titleLong' };
  if (!x.trim()) return { problem: 'text' };
  if (sentLength(x) > MAX_TEXT) return { problem: 'textLong' };
  return { title: t, text: x };
}

// Whether Talentia kept `note` as sent (`sent`: checkSharedNote's), whatever its line breaks.
export const keptAs = (note, sent) => !!note && !note.cut && note.title === sent.title && note.text === sent.text;

// Whether `note` is `sent` as Talentia would cut it at its limits (1.64.4): its title, its text (line breaks as Talentia
// gets them, two characters each) longer than MAX_TITLE or MAX_TEXT, kept up to there; never any other prefix of it (a
// colleague's note from the same template).
export function keptCut(note, sent) {
  if (!note) return false;
  const crlf = sent.text.replace(/\n/g, '\r\n');
  const title = sent.title.length > MAX_TITLE ? cleanTitle(sent.title.slice(0, MAX_TITLE)) : sent.title;
  const text = crlf.length > MAX_TEXT ? cleanText(crlf.slice(0, MAX_TEXT)) : sent.text;
  return (title !== sent.title || text !== sent.text) && note.title === title && note.text === text;
}

// Whether `a` and `b` are the same note as read: its id, title, text and dates, when it was changed, and when it was
// created when both say it (1.64.4: Talentia gives a deleted text's id to another one).
export const sameNote = (a, b) => !!a && !!b && a.id === b.id && a.title === b.title && sameText(a, b) && a.from === b.from && a.until === b.until
  && a.modifiedAt === b.modifiedAt && (a.createdAt == null || b.createdAt == null || a.createdAt === b.createdAt);

// A day of Talentia's text form ("DD/MM/YYYY"), as a note says it (parisDay): "YYYY-MM-DD", null when empty or a day
// thousands of years ahead (no end), undefined when not understood.
export function formDay(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (!m) return undefined;
  return Number(m[3]) >= 3000 ? null : `${m[3]}-${m[2]}-${m[1]}`;
}

// Whether Talentia's form for a note ("Modifier": openTextForm's { id, name, text, dateDebut, dateFin }) holds `note` as
// read (1.64.4): never a change sent to another text given its id meanwhile.
export const formHolds = (form, note) => !!form && !!note && String(form.id) === note.id && cleanTitle(form.name) === note.title
  && !note.cut && cleanText(form.text) === note.text && formDay(form.dateDebut) === note.from && formDay(form.dateFin) === note.until;

// Newest changed first.
export const byNewest = (a, b) => (b.modifiedAt || b.createdAt || 0) - (a.modifiedAt || a.createdAt || 0) || Number(b.id) - Number(a.id);
