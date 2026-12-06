// Pure parsing helpers for Talentia pages and payloads.
// No DOM APIs so the same code runs in the extension and in Node unit tests.

const CSRF_INPUT_RE = /<input\b[^>]*\bname="CSRFTOKEN"[^>]*>/i;
const VALUE_ATTR_RE = /\bvalue="([^"]*)"/i;

export function decodeEntities(text) {
  if (!text) return '';
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è').replace(/&ecirc;/g, 'ê')
    .replace(/&agrave;/g, 'à').replace(/&acirc;/g, 'â').replace(/&ccedil;/g, 'ç')
    .replace(/&ocirc;/g, 'ô').replace(/&ucirc;/g, 'û').replace(/&ugrave;/g, 'ù')
    .replace(/&icirc;/g, 'î').replace(/&iuml;/g, 'ï').replace(/&euml;/g, 'ë')
    .replace(/&deg;/g, '°').replace(/&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

export function stripTags(html) {
  return decodeEntities(String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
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
  const re = new RegExp(`<input\\b[^>]*\\b(?:name|id)="${escapeRe(nameOrId)}"[^>]*>`, 'i');
  const tag = re.exec(html || '');
  if (!tag) return null;
  const value = VALUE_ATTR_RE.exec(tag[0]);
  return value ? decodeEntities(value[1]) : '';
}

// The text of a <textarea name="…"> (its entities decoded), or null when the page has none.
export function extractTextareaValue(html, name) {
  const re = new RegExp(`<textarea\\b[^>]*\\bname="${escapeRe(name)}"[^>]*>([\\s\\S]*?)</textarea>`, 'i');
  const m = re.exec(html || '');
  return m ? decodeEntities(m[1]).replace(/^\r?\n/, '') : null;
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
  const form = /<form\b[^>]*\bname="engEngagementLigneTravailForm"[^>]*>/i.exec(text)?.[0] || '';
  const action = decodeEntities(/\baction="([^"]*)"/i.exec(form)?.[1] || '');
  if (action !== `/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=${sid}`) return null;
  if (!/<button\b[^>]*\bname="receptEng"/i.test(text)) return null;
  const [day, month, year] = String(extractInputValue(text, 'dateReception') || '').split('/');
  return {
    number: extractInputValue(text, 'numeroEngagement') || '',
    date: year && /^\d{4}$/.test(year) ? `${year}-${month}-${day}` : '',
    totals: Object.fromEntries(Object.entries(TOTALS).map(([k, name]) => [k, frAmount(extractInputValue(text, name))])),
  };
}

// The page's breadcrumb ("ENRDE - Gestion de réception des engagements › Recherche"), else its title; '' for none.
export function pageTrail(html) {
  const text = String(html || '');
  const nav = /<(nav|ol|ul|div)\b[^>]*\bclass="[^"]*\bbreadcrumb\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/i.exec(text)?.[2];
  const items = nav ? [...nav.matchAll(/<(a|span|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => stripTags(m[2])).filter(Boolean) : [];
  if (items.length) return items.join(' › ').slice(0, 200);
  return stripTags(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] || '').slice(0, 120);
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
  const formTag = /<form\b[^>]*\bname="engEngagementLigneTravailForm"[^>]*>/i.exec(text)?.[0] || '';
  const anyForm = formTag || /<form\b[^>]*\baction="[^"]*sessionId=[^"]*"[^>]*>/i.exec(text)?.[0] || '';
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
    button: /<button\b[^>]*\bname="receptEng"/i.test(text),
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
    // A link Talentia holds in place of a file (an invoice's, to Yooz: observed 2026-11-30); never a path on its server.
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

export function isLoginPage(html) {
  const t = html || '';
  return /id="login-form"/i.test(t) && /name="password"/i.test(t);
}

export function isLinesEntryPage(html) {
  return /engEngagementLigneTravailForm/.test(html || '') && /\$\('#c_table'\)\.tsweKendoTable\(/.test(html || '');
}

// An HTML document: only a page can be an error page, never a JSON, x-tswe or <ajax-response> answer (1.64.1: those
// carry what users typed, "erreur 404 : …" included).
const HTML_DOCUMENT = /^\s*(?:<!doctype html|<html)/i;

// Talentia says an error in a warning box opening with it: <span class="alert alert-warning">Erreur 403: Vous n'avez pas…
// (observed; its 403 page comes with HTTP 200, after a redirect to wrapper.jsp?contentPage=/error/403.jsp).
const WARNING_BOX = /<([a-z][a-z0-9]*)\b[^>]*\bclass=(["'])[^"']*\balert-warning\b[^"']*\2[^>]*>/gi;

// Talentia's or JBoss's error page: { code, message }, else null. Only where those pages say it (1.64.1): JBoss's by its
// title or heading (its page's text, shown one click away), Talentia's by a warning box whose text starts with
// "Erreur NNN:" (its message). Never what a field or the text of a page holds.
export function detectErrorPage(html) {
  const t = String(html || '');
  if (!HTML_DOCUMENT.test(t)) return null;
  const heading = /<h1\b[^>]*>\s*Etat HTTP (\d{3})/i.exec(t);
  if (heading || /<title\b[^>]*>\s*JBossWeb\b/i.test(t)) return { code: heading ? Number(heading[1]) : 500, message: stripTags(t).slice(0, 300) };
  for (const box of t.matchAll(WARNING_BOX)) {
    const said = /^Erreur (\d{3})\s*:\s*(.{0,200})/i.exec(stripTags(innerOf(t, box[1], box.index + box[0].length)));
    if (said) return { code: Number(said[1]), message: said[2].trim() };
  }
  const page = /contentPage=\/error\/(\d{3})\.jsp/.exec(t);
  return page ? { code: Number(page[1]), message: '' } : null;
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
  const open = /<([a-z][a-z0-9]*)\b[^>]*\bclass=(["'])[^"']*\balert-danger\b[^"']*\2[^>]*>/gi;
  let m;
  while ((m = open.exec(text))) {
    const inner = innerOf(text, m[1], open.lastIndex);
    const said = stripTags(inner);
    if (said && !out.includes(said)) out.push(said);
  }
  return out;
}

// What an element holds, from just after its opening tag (`from`) to its matching closing tag (same-name tags nested
// counted); to the end of the page when it is not closed.
function innerOf(text, tag, from) {
  const re = new RegExp(`<(/?)${escapeRe(tag)}\\b[^>]*>`, 'gi');
  re.lastIndex = from;
  let depth = 1;
  let m;
  while ((m = re.exec(text))) {
    depth += m[1] ? -1 : 1;
    if (!depth) return text.slice(from, m.index);
  }
  return text.slice(from);
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Scripts concatenated with their original offsets preserved per block.
export function extractInlineScripts(html) {
  const out = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html || ''))) if (m[1].trim()) out.push(m[1]);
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

// Innermost "{" that encloses `pos`, skipping strings. Scans from 0 to pos.
function enclosingObjectStart(text, pos) {
  const stack = [];
  let quote = null;
  for (let i = 0; i < pos; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{' || c === '[' || c === '(') stack.push([c, i]);
    else if (c === '}' || c === ']' || c === ')') stack.pop();
  }
  for (let k = stack.length - 1; k >= 0; k--) if (stack[k][0] === '{') return stack[k][1];
  return -1;
}

// Consultation payloads ("consultationId") rendered for tsweExtendedCombo widgets and grid columns.
export function extractConsultationPayloads(html) {
  const result = [];
  const seen = new Set();
  for (const script of extractInlineScripts(html)) {
    const re = /"consultationId"\s*:\s*"([0-9a-f-]{36})"/g;
    let m;
    while ((m = re.exec(script))) {
      if (seen.has(m[1])) continue;
      const start = enclosingObjectStart(script, m.index);
      if (start < 0) continue;
      const end = findClosing(script, start);
      if (end < 0) continue;
      try {
        const payload = JSON.parse(script.slice(start, end + 1));
        if (payload && payload.consultationId === m[1]) {
          seen.add(m[1]);
          result.push(payload);
        }
      } catch {
        // Not a JSON payload (JS literal); ignore.
      }
    }
  }
  return result;
}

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
      const km = /^[A-Za-z_$][\w$]*/.exec(objText.slice(i));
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
    const re = /\{\s*"reference"\s*:\s*"/g;
    let m;
    while ((m = re.exec(script))) {
      const start = m.index;
      const end = findClosing(script, start);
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
// one of each field. Other properties and styles are not needed: not read.
export function parseAjaxResponse(xml) {
  const values = Object.create(null);
  for (const m of String(xml || '').matchAll(/<set-property\s+([^>]*?)(\/>|>([\s\S]*?)<\/set-property>)/g)) {
    const attrs = Object.create(null);
    for (const a of m[1].matchAll(/(\w+)\s*=\s*"([^"]*)"/g)) attrs[a[1]] = decodeEntities(a[2]);
    if (attrs.property !== 'value' || !safeKey(attrs.id)) continue;
    let value = attrs.value;
    if (value === undefined && m[3] !== undefined) {
      const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(m[3]);
      value = cdata ? cdata[1] : decodeEntities(m[3].trim());
    }
    values[attrs.id] = String(value ?? '');
  }
  return { values: Object.fromEntries(Object.entries(values)) };
}

// application/x-tswe-json may contain array elisions ("[1,,3]"); turn them into nulls.
export function parseTsweJson(text) {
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
