// Pure parsing helpers for Talentia pages and payloads.
// No DOM APIs so the same code runs in the extension and in Node unit tests.

// A tag's attributes are read as [^<>]*, never past a "<" (1.64.4): [^>]* read a page of unclosed tags again for each
// one (seconds for a few hundred kilobytes). Pages write "<" and ">" in attribute values as &lt; and &gt;.
const CSRF_INPUT_RE = /<input\b[^<>]*\bname="CSRFTOKEN"[^<>]*>/i;
const VALUE_ATTR_RE = /\bvalue="([^"]*)"/i;

// A character reference naming no character is left as written (1.64.4: "&#x110000;" threw, and its page was not read).
const codePoint = (ref, n) => (n <= 0x10ffff ? String.fromCodePoint(n) : ref);

export function decodeEntities(text) {
  if (!text) return '';
  return text
    .replace(/&#x0*([0-9a-f]{1,6});/gi, (ref, h) => codePoint(ref, parseInt(h, 16)))
    .replace(/&#0*(\d{1,7});/g, (ref, d) => codePoint(ref, parseInt(d, 10)))
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è').replace(/&ecirc;/g, 'ê')
    .replace(/&agrave;/g, 'à').replace(/&acirc;/g, 'â').replace(/&ccedil;/g, 'ç')
    .replace(/&ocirc;/g, 'ô').replace(/&ucirc;/g, 'û').replace(/&ugrave;/g, 'ù')
    .replace(/&icirc;/g, 'î').replace(/&iuml;/g, 'ï').replace(/&euml;/g, 'ë')
    .replace(/&deg;/g, '°').replace(/&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// What /open([\s\S]*?)close/g finds in `text`, in order: { open (the opening match), inner, end }. `close`: a closing
// tag (or a regex), or a function of the opening match giving one; matched with `open`'s flags (i). In a time linear in
// the text (1.64.4): a closing tag missing after one opening is missing after every later one, so it is not looked for
// again for each (a page of unclosed tags took seconds). `open` reads attributes as [^<>]*.
export function* blocks(text, open, close) {
  const s = String(text ?? '');
  const re = new RegExp(open.source, open.flags.includes('g') ? open.flags : `${open.flags}g`);
  const flags = re.flags.includes('i') ? 'gi' : 'g';
  const ends = new Map(); // closing tag → its regex; null once missing
  for (let m; (m = re.exec(s));) {
    const want = typeof close === 'function' ? close(m) : close;
    const key = typeof want === 'string' ? (flags === 'gi' ? want.toLowerCase() : want) : `/${want.source}`;
    if (!ends.has(key)) ends.set(key, new RegExp(typeof want === 'string' ? escapeRe(want) : want.source, flags));
    const end = ends.get(key);
    if (end) {
      end.lastIndex = re.lastIndex;
      const found = end.exec(s);
      if (found) {
        const from = re.lastIndex;
        re.lastIndex = end.lastIndex;
        yield { open: m, inner: s.slice(from, found.index), end: end.lastIndex };
        continue;
      }
      ends.set(key, null);
    }
    re.lastIndex = m.index + 1;
  }
}

const first = (found) => {
  for (const block of found) return block;
  return null;
};

// `text` with each block (blocks()) replaced by `by`, as text.replace(/open[\s\S]*?close/g, by).
function replaceBlocks(text, open, close, by) {
  let out = '';
  let at = 0;
  for (const block of blocks(text, open, close)) {
    out += text.slice(at, block.open.index) + by;
    at = block.end;
  }
  return out + text.slice(at);
}

export function stripTags(html) {
  const s = replaceBlocks(replaceBlocks(String(html || ''), /<script\b/gi, '</script>', ' '), /<style\b/gi, '</style>', ' ');
  // No tag ends past the last ">": the "<" after it are text, never each read to the end (1.64.4).
  const last = s.lastIndexOf('>');
  return decodeEntities(s.slice(0, last + 1).replace(/<[^>]+>/g, ' ') + s.slice(last + 1))
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractCsrf(html) {
  const input = CSRF_INPUT_RE.exec(html || '');
  if (!input) return null;
  const value = VALUE_ATTR_RE.exec(input[0]);
  return value && value[1] ? value[1] : null;
}

export function extractInputValue(html, nameOrId) {
  const re = new RegExp(`<input\\b[^<>]*\\b(?:name|id)="${escapeRe(nameOrId)}"[^<>]*>`, 'i');
  const tag = re.exec(html || '');
  if (!tag) return null;
  const value = VALUE_ATTR_RE.exec(tag[0]);
  return value ? decodeEntities(value[1]) : '';
}

// A PO's view page names its requester beside the login (observed, docs/talentia-api §7.2): <input id="fkDemandeur" …
// value="{login}" readonly/>&nbsp;&nbsp;<span class="inner-symbolkey">{LAST First}</span>. → { login, name } (entities
// decoded, `name` '' when the span is empty or missing), or null when the page has no requester (1.66).
const REQUESTER_RE = /<input\b[^<>]*\bid="fkDemandeur"[^<>]*>((?:\s|&nbsp;|&#160;|&#xa0;|\u00a0)*<span\b[^<>]*\bclass="[^"<>]*\binner-symbolkey\b[^"<>]*"[^<>]*>([^<]*)<\/span>)?/i;
export function extractRequesterName(html) {
  const m = REQUESTER_RE.exec(html || '');
  if (!m) return null;
  const login = decodeEntities((VALUE_ATTR_RE.exec(m[0]) || [])[1] || '').trim();
  if (!login) return null;
  return { login, name: decodeEntities(m[2] || '').replace(/\s+/g, ' ').trim() };
}

// The text of a <textarea name="…"> (its entities decoded), or null when the page has none.
export function extractTextareaValue(html, name) {
  const m = first(blocks(html || '', new RegExp(`<textarea\\b[^<>]*\\bname="${escapeRe(name)}"[^<>]*>`, 'i'), '</textarea>'));
  return m ? decodeEntities(m.inner).replace(/^\r?\n/, '') : null;
}

// ---------------------------------------------------------------- receipts ("Réception partielle", observed 2026-11-27)

// A French-formatted amount of a page ("19 440,00", "-97 000,00"), or null.
export function frAmount(text) {
  const s = String(text ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

const TOTALS = Object.freeze({ ordered: 'totalMontantHT', expected: 'totalSoldeAttendu', received: 'totalMontantReceptionne', remaining: 'totalMontantARecevoir' });

// The receipt page of function session `sid`: its form posts to tableENRDE.action of that session and has the button
// receptEng. Gives { number, date (ISO; Talentia's default is the day it opened), totals: { ordered, expected (still
// expected, earlier receipts deducted), received (this receipt), remaining } }, else null.
export function receiptPageOf(html, sid) {
  const text = String(html || '');
  const form = /<form\b[^<>]*\bname="engEngagementLigneTravailForm"[^<>]*>/i.exec(text)?.[0] || '';
  const action = decodeEntities(/\baction="([^"]*)"/i.exec(form)?.[1] || '');
  if (action !== `/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=${sid}`) return null;
  if (!/<button\b[^<>]*\bname="receptEng"/i.test(text)) return null;
  const [day, month, year] = String(extractInputValue(text, 'dateReception') || '').split('/');
  return {
    number: extractInputValue(text, 'numeroEngagement') || '',
    date: year && /^\d{4}$/.test(year) ? `${year}-${month}-${day}` : '',
    totals: Object.fromEntries(Object.entries(TOTALS).map(([k, name]) => [k, frAmount(extractInputValue(text, name))])),
  };
}

// Talentia's form of a total receipt ("Réception totale", 1.77, docs/talentia-api §7.4, observed 2026-12-10 and 2026-12-15):
// the form named engCriteresReceptionTotaleForm posting to `action` (the path and query PO Boost expects, its window's
// sessionId; an action written relative to the page is read as the browser reads it, from `page`, the address the form was
// asked at). Gives its fields as Talentia filled them: { name (its __formJveName), csrf, number, poDate (DD/MM/YYYY), left
// (what is left to receive, its text: "17 835,00"), date (the receipt date, DD/MM/YYYY), note, blocking, blockingInput },
// else null (another page, another form, or a form posting elsewhere).
export function totalReceiptFormOf(html, { action, page }) {
  const text = String(html || '');
  const tag = /<form\b[^<>]*\bname="engCriteresReceptionTotaleForm"[^<>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const base = 'https://talentia.invalid';
  let posts = null;
  try {
    const u = new URL(decodeEntities(/\baction="([^"]*)"/i.exec(tag)?.[1] || ''), new URL(String(page || '/'), base));
    posts = u.origin === base ? `${u.pathname}${u.search}` : null;
  } catch {
    posts = null;
  }
  if (!posts || posts !== action) return null;
  const value = (name) => extractInputValue(text, name) ?? '';
  return {
    name: value('__formJveName'), csrf: extractCsrf(text) || '', number: value('numeroEngagement'), poDate: value('dateEngagement'), left: value('montantReceptionne'),
    date: value('dateReception'), note: value('bonLivraison'), blocking: value('fkCodeBlocage'), blockingInput: value('fkCodeBlocage_input'),
  };
}

// The page's breadcrumb ("ENRDE - Gestion de réception des engagements › Recherche"), else its title; '' for none.
export function pageTrail(html) {
  const text = String(html || '');
  const closing = (m) => `</${m[1]}>`;
  const nav = first(blocks(text, /<(nav|ol|ul|div)\b[^<>]*\bclass="[^"]*\bbreadcrumb\b[^"]*"[^<>]*>/i, closing))?.inner;
  const items = nav ? [...blocks(nav, /<(a|span|li)\b[^<>]*>/gi, closing)].map((b) => stripTags(b.inner)).filter(Boolean) : [];
  if (items.length) return items.join(' › ').slice(0, 200);
  return stripTags(first(blocks(text, /<title\b[^<>]*>/i, '</title>'))?.inner || '').slice(0, 120);
}

// How function session `seen` stands to `sid` ("7.1"): 'same', 'sameWindow' (the window's other function session),
// 'otherWindow', or 'none' (no session named).
export function sessionRelation(seen, sid) {
  if (!seen) return 'none';
  if (seen === sid) return 'same';
  return String(seen).split('.')[0] === String(sid).split('.')[0] ? 'sameWindow' : 'otherWindow';
}

// Why a page Talentia answered to "Réception partielle" is not the receipt page of PO `po` in function session `sid`
// (receiptPageOf), to say it and to tell causes apart: { why, session, seen, form, button, number, alerts, trail }.
//   why      'noForm' (no form of the receipt) | 'otherSession' (its form posts to another session) | 'noButton' (no
//            Réceptionner) | 'otherPo' (another PO's receipt) | 'unknown'
//   session  sessionRelation() of the session the page belongs to (its form's, else the one it or its links name), `seen`
//   number   'same' | 'other' | 'none': the PO number the page shows; alerts: Talentia's messages; trail: pageTrail()
// Never the page's token.
export function receiptPageProblem(html, sid, po) {
  const text = String(html || '');
  const formTag = /<form\b[^<>]*\bname="engEngagementLigneTravailForm"[^<>]*>/i.exec(text)?.[0] || '';
  const anyForm = formTag || /<form\b[^<>]*\baction="[^"]*sessionId=[^"]*"[^<>]*>/i.exec(text)?.[0] || '';
  const action = decodeEntities(/\baction="([^"]*)"/i.exec(anyForm)?.[1] || '');
  // The session the page belongs to: its form's, else the one it names, else the one most of its links name (the first
  // named of those).
  const counts = new Map();
  for (const m of text.matchAll(/[?&](?:amp;)?sessionId=([0-9]+\.[0-9]+)/g)) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  let most;
  for (const [id, n] of counts) if (most === undefined || n > counts.get(most)) most = id;
  const seen = /[?&]sessionId=([0-9]+(?:\.[0-9]+)?)/.exec(action)?.[1] || extractInputValue(text, '__com.lswe.sessionId__') || most || null;
  const number = extractInputValue(text, 'numeroEngagement');
  const out = {
    session: sessionRelation(seen, sid), seen,
    form: formTag ? (/tableENRDE\.action/.test(action) ? 'receipt' : 'other') : anyForm ? 'otherForm' : 'none',
    button: /<button\b[^<>]*\bname="receptEng"/i.test(text),
    number: number == null || number === '' ? 'none' : number === String(po) ? 'same' : 'other',
    alerts: extractAlerts(text).slice(0, 3).map((a) => a.slice(0, 300)),
    trail: pageTrail(text),
    // Locked by a receipt page left open: Talentia's words, wherever the page shows them.
    locked: /engagement\s+verrouill/i.test(stripTags(text)),
  };
  out.why = out.form !== 'receipt' ? 'noForm' : out.session !== 'same' ? 'otherSession' : !out.button ? 'noButton' : out.number !== 'same' ? 'otherPo' : 'unknown';
  return out;
}

// The header totals an answer of the receipt grid carries (externalUpdates), by name: { expected, received, remaining }
// for those it has.
export function receiptTotalsOf(externalUpdates) {
  const out = {};
  for (const u of Array.isArray(externalUpdates) ? externalUpdates : []) {
    const key = Object.keys(TOTALS).find((k) => TOTALS[k] === u?.element);
    const value = key ? frAmount(u.value) : null;
    if (value != null) out[key] = value;
  }
  return out;
}

// ---------------------------------------------------------------- attachments ("Pièces jointes")

// The PO view's "Pièces jointes" button: the page that opens the PO's attachments in the session (observed:
// window.location='…/visualisationEngagement/piecesJointes.action?entityName=EngEngagementEnteteTravail&id=…&sessionId=…
// &TEMP_ATTACHMENT=false&push=true'). Every such link of the page, in order: the caller keeps the one for its PO.
const ATTACHMENTS_LINK = /window\.location\s*=\s*['"]((?:\/talentiafinance)?\/[^'"\s]*\/piecesJointes\.action\?(?=[^'"\s]*\bid=)[^'"\s]*)['"]/gi;
export function extractAttachmentsPaths(html) {
  return [...String(html || '').matchAll(ATTACHMENTS_LINK)].map((m) => decodeEntities(m[1]));
}

// The "Textes" buttons of a page (a PO's view: its working copy's texts, observed 2026-12-04), as written.
const TEXTS_LINK = /window\.location\s*=\s*['"]((?:\/talentiafinance)?\/[^'"\s]*\/textes\.action\?(?=[^'"\s]*\bid=)[^'"\s]*)['"]/gi;
export function extractTextsPaths(html) {
  return [...String(html || '').matchAll(TEXTS_LINK)].map((m) => decodeEntities(m[1]));
}

// Where the attachments page uploads files (its upload widget's saveUrl): { entity, ref }.
export function extractAttachmentTarget(html) {
  const m = /attachment\/upload\?entity=([A-Za-z]+)(?:&|&amp;)ref=(\d+)/.exec(html || '');
  return m ? { entity: m[1], ref: m[2] } : null;
}

// One attachment of Talentia's list, without its storage path on Talentia's server. Its size is unknown (null) when Talentia
// lists 0: it does so for some files it holds whole (observed 2026-11-29: "size": 0 for a 45,914-byte .docx it downloads).
export function attachmentOf(row) {
  const at = String(row?.creationDate ?? '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const size = Number(row?.size);
  return {
    id: String(row?.id ?? ''), name: String(row?.name ?? ''), size: Number.isFinite(size) && size > 0 ? size : null,
    mimeType: String(row?.mimeType ?? ''), createdBy: String(row?.createdBy ?? ''), createdAt: Date.parse(at) || null,
    entityId: String(row?.entityId ?? ''),
    // A link Talentia holds in place of a file (an invoice's, to the service it was captured in: observed 2026-11-30); never a path on its server.
    link: /^https:\/\//.test(String(row?.attachment ?? '')) ? String(row.attachment) : null,
  };
}

// The file name a Content-Disposition header gives (filename*=UTF-8''…, else filename="…"), or ''.
export function dispositionName(header) {
  const h = String(header || '');
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(h);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      // the plain one below
    }
  }
  const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(h);
  return plain ? (plain[1] ?? plain[2] ?? '').replace(/\\(.)/g, '$1').trim() : '';
}

export function extractPoNumber(html) {
  const v = extractInputValue(html, 'numeroEngagement');
  return v && /^\d+$/.test(v.trim()) ? v.trim() : null;
}

// An HTML document: only a page can be an error page, never a JSON, x-tswe or <ajax-response> answer (1.64.1: those
// carry what users typed, "erreur 404 : …" included).
const HTML_DOCUMENT = /^\s*(?:<!doctype html|<html)/i;

// Talentia's sign-in page: a document with the sign-in form and a password field, as tags (1.64.4: never the same words
// in what a user typed, a PO's description in a text box, whose "<" the page writes &lt;).
export function isLoginPage(html) {
  const t = String(html || '');
  return HTML_DOCUMENT.test(t) && /<[a-z][a-z0-9]*\b[^<>]*\bid="login-form"/i.test(t) && /<input\b[^<>]*\bname="password"/i.test(t);
}

export function isLinesEntryPage(html) {
  return /engEngagementLigneTravailForm/.test(html || '') && /\$\('#c_table'\)\.tsweKendoTable\(/.test(html || '');
}

// Talentia says an error in a warning box opening with it: <span class="alert alert-warning">Erreur 403: Vous n'avez pas…
// (observed; its 403 page comes with HTTP 200, after a redirect to wrapper.jsp?contentPage=/error/403.jsp).
const WARNING_BOX = /<([a-z][a-z0-9]*)\b[^<>]*\bclass=(["'])[^"']*\balert-warning\b[^"']*\2[^<>]*>/gi;

// Talentia's boxes on a page: the first ALERT_ELEMENTS of a kind, each read to its first ALERT_TEXT characters (1.64.4:
// a page of nested boxes never closed took seconds; Talentia's pages hold a few short ones).
const ALERT_ELEMENTS = 100;
const ALERT_TEXT = 10000;

// Talentia's or JBoss's error page: { code, message }, else null. Only where those pages say it (1.64.1): JBoss's by its
// title or heading (its page's text, shown one click away), Talentia's by a warning box whose text starts with
// "Erreur NNN:" (its message). Never what a field or the text of a page holds: not even "contentPage=/error/403.jsp",
// the address of Talentia's error page, which a PO's description may hold (1.64.4; errorPageOf reads where an answer
// came from).
export function detectErrorPage(html) {
  const t = String(html || '');
  if (!HTML_DOCUMENT.test(t)) return null;
  const heading = /<h1\b[^<>]*>\s*Etat HTTP (\d{3})/i.exec(t);
  if (heading || /<title\b[^<>]*>\s*JBossWeb\b/i.test(t)) return { code: heading ? Number(heading[1]) : 500, message: stripTags(t).slice(0, 300) };
  let boxes = 0;
  for (const box of t.matchAll(WARNING_BOX)) {
    if (++boxes > ALERT_ELEMENTS) break;
    const said = /^Erreur (\d{3})\s*:\s*(.{0,200})/i.exec(stripTags(innerOf(t, box[1], box.index + box[0].length, ALERT_TEXT)));
    if (said) return { code: Number(said[1]), message: said[2].trim() };
  }
  return null;
}

// An answer that is Talentia's error page: by its text, or by where Talentia sent the request (a redirect to
// wrapper.jsp?contentPage=/error/403.jsp, followed for reads) whatever the page says.
export function errorPageOf(res) {
  const page = detectErrorPage(res?.text);
  if (page) return page;
  const sent = /[?&]contentPage=\/error\/(\d{3})\.jsp/.exec(res?.url || '');
  return sent ? { code: Number(sent[1]), message: '' } : null;
}

// Validation messages rendered by Struts/Talentia (".alert-danger").
// Talentia's error messages on a page: each element of class alert-danger, whatever its tag (a <div>, or a <label> as on the
// receipts list: "Attention, engagement verrouillé…", observed 2026-11-28), its whole content (nested tags included).
export function extractAlerts(html) {
  const text = String(html || '');
  const out = [];
  const open = /<([a-z][a-z0-9]*)\b[^<>]*\bclass=(["'])[^"']*\balert-danger\b[^"']*\2[^<>]*>/gi;
  let m;
  for (let n = 0; n < ALERT_ELEMENTS && (m = open.exec(text)); n++) {
    const inner = innerOf(text, m[1], open.lastIndex, ALERT_TEXT);
    const said = stripTags(inner);
    if (said && !out.includes(said)) out.push(said);
  }
  return out;
}

// What an element holds, from just after its opening tag (`from`) to its matching closing tag (same-name tags nested
// counted); to the end of the page when it is not closed. Its first `limit` characters only.
function innerOf(text, tag, from, limit = Infinity) {
  const part = text.slice(from, from + limit);
  const re = new RegExp(`<(/?)${escapeRe(tag)}\\b[^<>]*>`, 'gi');
  let depth = 1;
  let m;
  while ((m = re.exec(part))) {
    depth += m[1] ? -1 : 1;
    if (!depth) return part.slice(0, m.index);
  }
  return part;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Scripts concatenated with their original offsets preserved per block.
export function extractInlineScripts(html) {
  const out = [];
  for (const { inner } of blocks(html || '', /<script\b[^<>]*>/gi, '</script>')) if (inner.trim()) out.push(inner);
  return out;
}

// Index of the brace/bracket closing the one at `start`, skipping JS strings.
export function findClosing(text, start) {
  const open = text[start];
  const close = open === '{' ? '}' : open === '[' ? ']' : open === '(' ? ')' : null;
  if (!close) throw new Error('findClosing: not an opening bracket');
  const stack = [];
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{' || c === '[' || c === '(') stack.push(c);
    else if (c === '}' || c === ']' || c === ')') {
      stack.pop();
      if (!stack.length) return i;
    }
  }
  return -1;
}

// A script's brackets as findClosing reads them (strings skipped), in one pass (1.64.4: each payload read the script
// again from its start, or to its end, and a page of many took seconds): where each bracket opened outside a string
// closes (-1: never), and the innermost "{" open before each of `positions` (ascending; -1: none).
function scanBrackets(text, positions = []) {
  const closeOf = new Map();
  const objectAt = [];
  const stack = []; // [where, the innermost "{" open there]
  const innermost = () => (stack.length ? stack[stack.length - 1][1] : -1);
  let quote = null;
  let next = 0;
  for (let i = 0; i < text.length; i++) {
    for (; next < positions.length && positions[next] <= i; next++) objectAt.push(innermost());
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{' || c === '[' || c === '(') {
      closeOf.set(i, -1);
      stack.push([i, c === '{' ? i : innermost()]);
    } else if (c === '}' || c === ']' || c === ')') {
      const open = stack.pop();
      if (open) closeOf.set(open[0], i);
    }
  }
  for (; next < positions.length; next++) objectAt.push(innermost());
  return { closeOf, objectAt };
}

// The user lookup's payloads (1.66, Inferred, docs/talentia-api §7.3): the pickers a function's criteria page renders for
// its requester and manager ranges (fkDemandeurDebut/Fin, fkResponsableDebut/Fin), each the innermost JSON object around
// its criteriaKey "{function}_{field}_Utilisateur", as rendered, the requester's first. [] when the page has none.
const USER_FIELDS = Object.freeze(['fkDemandeurDebut', 'fkDemandeurFin', 'fkResponsableDebut', 'fkResponsableFin']);
export function extractUserLookupPayloads(html) {
  const found = [];
  for (const script of extractInlineScripts(html)) {
    const keys = [...script.matchAll(/"criteriaKey"\s*:\s*"[A-Z]{3,8}_(\w{1,40})_Utilisateur"/g)];
    if (!keys.length) continue;
    const { closeOf, objectAt } = scanBrackets(script, keys.map((m) => m.index));
    keys.forEach((m, k) => {
      const start = objectAt[k];
      const end = start < 0 ? -1 : closeOf.get(start);
      if (end < 0) return;
      try {
        const payload = JSON.parse(script.slice(start, end + 1));
        if (payload && typeof payload === 'object' && !found.some((f) => f.criteriaKey === payload.criteriaKey)) found.push(payload);
      } catch { /* not JSON: not this lookup */ }
    });
  }
  const rank = (p) => {
    const i = USER_FIELDS.indexOf(String(p.criteriaKey).split('_')[1]);
    return i < 0 ? USER_FIELDS.length : i;
  };
  return found.sort((a, b) => rank(a) - rank(b));
}

// Talentia's USERS list (1.66, observed, docs §7.9): { total, data: [{ id, name, description, …}] }, every user at once.
// → { total (as said, else the rows'), users: [{ login, name }] }: only the login (`id`, as written) and the name (`name`,
// else `description`), one line; whatever else a row holds (e-mail, rights, groups, dates…) is never read. `max` rows
// at most (`cut`: there were more).
export function parseUsersList(data, { max = 20000 } = {}) {
  const rows = Array.isArray(data?.data) ? data.data : [];
  const users = [];
  let cut = false;
  for (const r of rows) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    if (users.length >= max) {
      cut = true;
      break;
    }
    const login = typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id).trim() : '';
    const raw = typeof r.name === 'string' && r.name.trim() ? r.name : typeof r.description === 'string' ? r.description : '';
    if (login) users.push({ login, name: raw.replace(/\s+/g, ' ').trim().slice(0, 200) });
  }
  const total = Number(data?.total);
  return { total: Number.isFinite(total) && total >= 0 ? total : rows.length, users, cut };
}

// What the user lookup answers, read tolerantly (its format was never captured): rows under `data` (the dropdowns'
// answer) or `rows` (a consultation's), each an object ({ ukCode, libelleUtilisateur }, else `code` / `libelle`) or an
// array in the payload's column order. → { total (as said, else the rows'), users: [{ login, name }] }; rows without a
// login are left out.
export function parseUserLookup(data, columns = ['ukCode', 'libelleUtilisateur']) {
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.rows) ? data.rows : [];
  const users = [];
  const at = (name) => columns.indexOf(name);
  for (const r of rows) {
    const login = Array.isArray(r) ? r[at('ukCode') < 0 ? 0 : at('ukCode')] : r?.ukCode ?? r?.code;
    const name = Array.isArray(r) ? r[at('libelleUtilisateur') < 0 ? 1 : at('libelleUtilisateur')] : r?.libelleUtilisateur ?? r?.libelle ?? r?.label;
    const code = String(login ?? '').trim();
    if (code && typeof login !== 'object') users.push({ login: code, name: typeof name === 'string' ? decodeEntities(name).replace(/\s+/g, ' ').trim() : '' });
  }
  const total = Number(data?.total);
  return { total: Number.isFinite(total) && total >= 0 ? total : users.length, users };
}

// Consultation payloads ("consultationId") rendered for tsweExtendedCombo widgets and grid columns: each the innermost
// object around its "consultationId", read once however many it holds.
export function extractConsultationPayloads(html) {
  const result = [];
  const seen = new Set();
  for (const script of extractInlineScripts(html)) {
    const found = [...script.matchAll(/"consultationId"\s*:\s*"([0-9a-f-]{36})"/g)];
    if (!found.length) continue;
    const { closeOf, objectAt } = scanBrackets(script, found.map((m) => m.index));
    const parsed = new Map(); // where an object starts → its JSON (null: not JSON)
    found.forEach((m, k) => {
      if (seen.has(m[1])) return;
      const start = objectAt[k];
      const end = start < 0 ? -1 : closeOf.get(start);
      if (end < 0) return;
      if (!parsed.has(start)) {
        let payload = null;
        try {
          payload = JSON.parse(script.slice(start, end + 1));
        } catch {
          // Not a JSON payload (JS literal); ignore.
        }
        parsed.set(start, payload);
      }
      const payload = parsed.get(start);
      if (payload && payload.consultationId === m[1]) {
        seen.add(m[1]);
        result.push(payload);
      }
    });
  }
  return result;
}

const KEY_NAME = /[A-Za-z_$][\w$]*/y;

// Splits a JS object literal body into [key, rawValue] pairs at depth 1.
function splitObjectLiteral(objText) {
  const pairs = [];
  let i = 1;
  const n = objText.length - 1;
  const skipWs = () => { while (i < n && /[\s,]/.test(objText[i])) i++; };
  while (i < n) {
    skipWs();
    if (i >= n) break;
    let key;
    if (objText[i] === '"' || objText[i] === "'") {
      const q = objText[i];
      let j = i + 1;
      while (j < n && objText[j] !== q) { if (objText[j] === '\\') j++; j++; }
      key = objText.slice(i + 1, j);
      i = j + 1;
    } else {
      // Read where it is, not from a copy of the rest for each key (1.64.4).
      KEY_NAME.lastIndex = i;
      const km = KEY_NAME.exec(objText);
      if (!km) break;
      key = km[0];
      i += key.length;
    }
    while (i < n && /\s/.test(objText[i])) i++;
    if (objText[i] !== ':') break;
    i++;
    while (i < n && /\s/.test(objText[i])) i++;
    const startVal = i;
    let quote = null;
    let depth = 0;
    for (; i < n; i++) {
      const c = objText[i];
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '{' || c === '[' || c === '(') depth++;
      else if (c === '}' || c === ']' || c === ')') depth--;
      else if (c === ',' && depth === 0) break;
    }
    pairs.push([key, objText.slice(startVal, i).trim()]);
  }
  return pairs;
}

// Turns a Talentia JS string expression into a template of literals and field references.
// Handles `'a='+getTsweDomElementValue('x')+','` and
// `'a='+(document.getElementById('x') ? document.getElementById('x').value : (...))`.
export function expressionToTemplate(expr) {
  const parts = [];
  let i = 0;
  const s = expr.trim();
  while (i < s.length) {
    while (i < s.length && /[\s+]/.test(s[i])) i++;
    if (i >= s.length) break;
    if (s[i] === "'" || s[i] === '"') {
      const q = s[i];
      let j = i + 1;
      let lit = '';
      while (j < s.length && s[j] !== q) {
        if (s[j] === '\\') { lit += s[j + 1]; j += 2; continue; }
        lit += s[j++];
      }
      parts.push({ lit });
      i = j + 1;
      continue;
    }
    // A non-literal term: up to the next top-level "+".
    let depth = 0;
    let quote = null;
    let j = i;
    for (; j < s.length; j++) {
      const c = s[j];
      if (quote) {
        if (c === '\\') { j++; continue; }
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === '+' && depth === 0) break;
    }
    const term = s.slice(i, j);
    const field = /getTsweDomElementValue\(\s*'([\w.]+)'\s*\)|getElementById\(\s*'([\w.]+)'\s*\)/.exec(term);
    if (!field) throw new Error(`Unsupported expression term: ${term.slice(0, 80)}`);
    parts.push({ field: field[1] || field[2] });
    i = j;
  }
  return parts;
}

export function renderTemplate(template, values) {
  return template.map((p) => (p.lit !== undefined ? p.lit : values[p.field] ?? '')).join('');
}

// Parses an object literal where values are JSON, except JS string expressions
// which become { __template: [...] }.
export function parseLiteralObject(objText) {
  const out = {};
  for (const [key, raw] of splitObjectLiteral(objText)) {
    try {
      out[key] = JSON.parse(raw);
    } catch {
      if (/^'[^']*'$/.test(raw)) out[key] = raw.slice(1, -1);
      else out[key] = { __template: expressionToTemplate(raw) };
    }
  }
  return out;
}

// Dropdown payloads ("reference" + "finderParams") from `var payload = {...}` (header pages)
// and `parametersMap: function (...) { return {...}; }` (grid columns).
export function extractDropdownPayloads(html) {
  const result = [];
  for (const script of extractInlineScripts(html)) {
    // Where each object closes, from one pass over the script (1.64.4); one that pass reads as inside a string is read on
    // its own, as before, within a budget: the script is no longer read to its end again for each.
    let closeOf = null;
    let budget = 2 * script.length + 100000;
    const re = /\{\s*"reference"\s*:\s*"/g;
    let m;
    while ((m = re.exec(script))) {
      const start = m.index;
      closeOf ??= scanBrackets(script).closeOf;
      let end = closeOf.get(start);
      if (end === undefined) {
        if (budget <= 0) continue;
        end = findClosing(script, start);
        budget -= (end < 0 ? script.length : end) - start;
      }
      if (end < 0) continue;
      try {
        const payload = parseLiteralObject(script.slice(start, end + 1));
        if (payload.reference && payload.finderParams) result.push(payload);
      } catch {
        // Unknown expression shape; skip this widget rather than guess.
      }
      re.lastIndex = end;
    }
  }
  return result;
}

export function buildDropdownRequest(payload, values) {
  const body = {};
  for (const [k, v] of Object.entries(payload)) {
    body[k] = v && typeof v === 'object' && v.__template ? renderTemplate(v.__template, values) : v;
  }
  return body;
}

// <ajax-response> parsing: values set on fields, plus other property changes.
// A key taken from a server's answer: a field name, never one that reaches an object's prototype.
const FIELD_KEY = /^[A-Za-z_][\w.:[\]-]{0,119}$/;
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const safeKey = (key) => typeof key === 'string' && FIELD_KEY.test(key) && !PROTO_KEYS.has(key);

// The field values an ajax-response sets (<set-property id="…" property="value" value="…"/>, or a CDATA body), the last
// one of each field. Other properties and styles are not needed: not read. In a time linear in the answer (1.64.4): a
// closing tag missing after one is not looked for again after each later one.
export function parseAjaxResponse(xml) {
  const text = String(xml || '');
  const values = Object.create(null);
  const tag = /<set-property\s+([^<>]*?)(\/?)>/g;
  const CLOSE = '</set-property>';
  let closes = true;
  for (let m; (m = tag.exec(text));) {
    let body;
    if (!m[2]) {
      const end = closes ? text.indexOf(CLOSE, tag.lastIndex) : -1;
      if (end < 0) {
        closes = false;
        tag.lastIndex = m.index + 1;
        continue;
      }
      body = text.slice(tag.lastIndex, end);
      tag.lastIndex = end + CLOSE.length;
    }
    const attrs = Object.create(null);
    for (const a of m[1].matchAll(/(\w+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = decodeEntities(a[2]);
    if (attrs.property !== 'value' || !safeKey(attrs.id)) continue;
    let value = attrs.value;
    if (value === undefined && body !== undefined) {
      const cdata = first(blocks(body, /<!\[CDATA\[/, ']]>'));
      value = cdata ? cdata.inner : decodeEntities(body.trim());
    }
    values[attrs.id] = String(value ?? '');
  }
  return { values: Object.fromEntries(Object.entries(values)) };
}

// Talentia's JSON may hold raw control characters inside its strings (1.71, observed 2026-12-11: a label pasted with a
// tab, in a list of 3 MB), which JSON.parse refuses for the whole answer: each is written escaped ("\t", "\u0001"), in one
// pass; outside strings (whitespace) they are left as they are.
const CONTROL_ESCAPES = { 8: '\\b', 9: '\\t', 10: '\\n', 12: '\\f', 13: '\\r' };
export function escapeRawControls(text) {
  const s = String(text ?? '');
  if (!/[\u0000-\u001f]/.test(s)) return s;
  let out = '';
  let last = 0;
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!inString) {
      if (c === 0x22) inString = true;
      continue;
    }
    if (c === 0x5c) {
      i++;
      continue;
    }
    if (c === 0x22) inString = false;
    else if (c < 0x20) {
      out += s.slice(last, i) + (CONTROL_ESCAPES[c] || `\\u${c.toString(16).padStart(4, '0')}`);
      last = i + 1;
    }
  }
  return out + s.slice(last);
}

// JSON.parse, once more with raw control characters escaped inside strings when it fails (escapeRawControls).
export function parseJsonText(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    const fixed = escapeRawControls(text);
    if (fixed === String(text ?? '')) throw err;
    return JSON.parse(fixed);
  }
}

// application/x-tswe-json may contain array elisions ("[1,,3]"); turn them into nulls. Raw control characters inside
// strings are escaped (parseJsonText).
export function parseTsweJson(raw) {
  const text = escapeRawControls(raw);
  try {
    return JSON.parse(text);
  } catch {
    // fall through
  }
  let out = '';
  let prev = '';
  const re = /"(?:[^"\\]|\\.)*"|[,[\]{}:]|\s+|[^"[\]{},:\s]+/g;
  let m;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if ((tok === ',' && (prev === ',' || prev === '[')) || (tok === ']' && prev === ',')) out += 'null';
    out += tok;
    if (!/^\s+$/.test(tok)) prev = tok;
  }
  return JSON.parse(out);
}

// application/x-tswe-list → array of row objects.
export function tsweListRows(list) {
  const fields = list?.data?.fields || [];
  const rows = list?.data?.rows || [];
  if (!fields.length || !rows.length) return [];
  let records;
  if (Array.isArray(rows[0])) records = rows;
  else if (rows.length > fields.length && rows.length % fields.length === 0) {
    // Several rows sent as one flat array (a page may hold fewer rows than `total`).
    records = [];
    for (let i = 0; i < rows.length; i += fields.length) records.push(rows.slice(i, i + fields.length));
  } else {
    records = [rows];
  }
  return records.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]])));
}

// Grid read ({columns, rows}) → array of row objects.
export function gridRows(grid) {
  const cols = grid?.data?.columns || [];
  const rows = grid?.data?.rows || [];
  const total = Number(grid?.total || 0);
  if (!cols.length || !rows.length) return [];
  // A single row is flat and starts with the tsweRowInfo array; several rows are nested arrays.
  const firstIsRowInfo = cols[0] === 'tsweRowInfo';
  let records;
  if (Array.isArray(rows[0]) && (!firstIsRowInfo || Array.isArray(rows[0][0]))) {
    records = rows;
  } else if (total > 1 && rows.length === cols.length * total) {
    records = [];
    for (let i = 0; i < rows.length; i += cols.length) records.push(rows.slice(i, i + cols.length));
  } else {
    records = [rows];
  }
  return records.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
}

export function sessionIdFromUrl(url) {
  const m = /[?&]sessionId=([\d.]+)/.exec(url || '');
  return m ? m[1] : null;
}
