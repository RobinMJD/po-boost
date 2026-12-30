// Pure parsers for VDoc's e-mail step of a purchase order: the form as VDoc's own page posts it, the supplier's
// contacts, the files that go with the e-mail, and the sent e-mail as a sent order's page shows it. VDoc's HTML is read
// as text only, never inserted anywhere. No DOM APIs.
import { blocks } from '../talentia/parse.js';
import { vdocLabel as L } from './labels.js';
import { fold } from './settings.js';

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', ndash: '–', mdash: '—',
  euro: '€', laquo: '«', raquo: '»', deg: '°', szlig: 'ß', oelig: 'œ', OElig: 'Œ', aelig: 'æ', ntilde: 'ñ', ccedil: 'ç', Ccedil: 'Ç',
  agrave: 'à', aacute: 'á', acirc: 'â', auml: 'ä', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', iacute: 'í', icirc: 'î', iuml: 'ï',
  oacute: 'ó', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', Agrave: 'À', Egrave: 'È', Eacute: 'É',
};
// One pass, as a browser reads it: "&amp;lt;" is "&lt;".
export const unescapeHtml = (s) => String(s ?? '').replace(/&(#[xX]?[0-9a-fA-F]{1,7}|[a-zA-Z]{2,8});/g, (ref, name) => {
  if (name[0] !== '#') return Object.hasOwn(NAMED, name) ? NAMED[name] : ref;
  const n = /^#[xX]/.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ref;
});

// What VDoc answers to one of its page's posts is XML holding the parts of the screen it replaces, their markup escaped.
export function mailScreens(answer) {
  const s = String(answer || '');
  if (!/<ajax-response\b/i.test(s)) return s;
  return [...blocks(s, /<ajax-html\b[^<>]*>/, '</ajax-html>')]
    .map((b) => { const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(b.inner); return cdata ? cdata[1] : unescapeHtml(b.inner); })
    .join('\n');
}

function without(html, open, close) {
  let out = '';
  let at = 0;
  for (const block of blocks(html, open, close)) {
    out += html.slice(at, block.open.index);
    at = block.end;
  }
  return out + html.slice(at);
}
// The page's markup, without its scripts, styles and comments.
const markup = (html) => without(without(without(html, /<script\b[^<>]*>/, '</script>'), /<style\b[^<>]*>/, '</style>'), /<!--/, '-->');

function attrsOf(tag) {
  const attrs = new Map();
  const body = tag.replace(/^<\s*[\w:-]+/, '').replace(/\/?>$/, '');
  for (const m of body.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
    const name = m[1].toLowerCase();
    if (!attrs.has(name)) attrs.set(name, unescapeHtml(m[2] ?? m[3] ?? m[4] ?? ''));
  }
  return attrs;
}
const textOf = (html) => unescapeHtml(String(html || '').replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

// VDoc's own links and buttons: `vdpFireMessage("FRM_<nid>_<tid>", "<wid>", "1", …)`.
const FIRE_RE = /vdpFireMessage\(\s*(["'])(FRM_[A-Za-z0-9_]{1,80})\1\s*,\s*(["'])([A-Za-z0-9_.:-]{1,200})\3\s*,\s*(["'])1\5/;

// The one action with this exact label: { form, wid }, null without it or with two different ones.
function actionOf(html, label) {
  const want = fold(label);
  const found = new Map();
  for (const block of blocks(html, /<(a|button)\b[^<>]*>/, (m) => `</${m[1]}>`)) {
    const attrs = attrsOf(block.open[0]);
    const fire = FIRE_RE.exec(attrs.get('href') || '') || FIRE_RE.exec(attrs.get('onclick') || '');
    if (fire && want && fold(textOf(block.inner)) === want) found.set(`${fire[2]} ${fire[4]}`, { form: fire[2], wid: fire[4] });
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

// The inside of the one form of this name, or null.
function formOf(html, name) {
  const opens = [...html.matchAll(/<form\b[^<>]*>/gi)].filter((f) => attrsOf(f[0]).get('name') === name);
  if (opens.length !== 1) return null;
  const from = opens[0].index + opens[0][0].length;
  const end = html.slice(from).search(/<\/form\s*>/i);
  return end < 0 ? null : html.slice(from, from + end);
}

const SYSTEM = new Set(['NID', 'USEAJAX', 'TID', 'WID', 'WVALUE', 'MODIFIED', 'SID', 'DEFAULTWID', 'DEFAULTWVALUE']);

// The form's fields as a browser sends them, in order: { name, value, type, sysname, at } (`at`: where it is).
function fieldsOf(inner) {
  const fields = [];
  const system = new Map();
  const re = /<(input|textarea|select)\b[^<>]*>/gi;
  for (let m; (m = re.exec(inner));) {
    const kind = m[1].toLowerCase();
    const attrs = attrsOf(m[0]);
    const at = m.index;
    let value = attrs.get('value') ?? '';
    let type = kind;
    if (kind !== 'input') {
      const close = new RegExp(`</${kind}\\s*>`, 'gi');
      close.lastIndex = re.lastIndex;
      const end = close.exec(inner);
      if (!end) break;
      const body = inner.slice(re.lastIndex, end.index);
      re.lastIndex = close.lastIndex;
      if (kind === 'textarea') value = unescapeHtml(body).replace(/^\r?\n/, '').replace(/\r\n?/g, '\n');
      else {
        const options = [...body.matchAll(/<option\b[^<>]*>([^<]*)/gi)].map((o) => ({ attrs: attrsOf(o[0].slice(0, o[0].indexOf('>') + 1)), text: o[1] }));
        const chosen = options.find((o) => o.attrs.has('selected')) || options[0];
        value = chosen ? chosen.attrs.get('value') ?? unescapeHtml(chosen.text).trim() : '';
      }
    } else {
      type = (attrs.get('type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image', 'file'].includes(type)) continue;
      if (type === 'checkbox' || type === 'radio') {
        if (!attrs.has('checked')) continue;
        value = attrs.get('value') ?? 'on';
      }
    }
    const name = attrs.get('name');
    if (!name || attrs.has('disabled')) continue;
    if (SYSTEM.has(name)) system.set(name, value);
    else fields.push({ name, value, type, sysname: attrs.get('data-vdp-sysname') || '', at });
  }
  return { fields, system };
}

// The arguments of a script's call from `from` (just after its "("): strings and object literals are read, never run.
function callArgs(s, from, max) {
  let i = from;
  const space = () => { while (/\s/.test(s[i] || '')) i += 1; };
  const string = () => {
    const quote = s[i];
    let out = '';
    for (i += 1; i < s.length && s[i] !== quote; i += 1) {
      if (s[i] !== '\\') { out += s[i]; continue; }
      i += 1;
      const code = s[i] === 'u' ? /^[0-9a-fA-F]{4}/.exec(s.slice(i + 1, i + 5)) : s[i] === 'x' ? /^[0-9a-fA-F]{2}/.exec(s.slice(i + 1, i + 3)) : null;
      if (code) {
        out += String.fromCharCode(parseInt(code[0], 16));
        i += code[0].length;
      } else out += ({ n: '\n', r: '\r', t: '\t' })[s[i]] ?? s[i] ?? '';
    }
    if (s[i] !== quote) return null;
    i += 1;
    return out;
  };
  const skip = () => {
    let depth = 0;
    let text = '';
    while (i < s.length) {
      const c = s[i];
      if (c === '"' || c === "'") { if (string() === null) return text; continue; }
      if ('([{'.includes(c)) depth += 1;
      else if (')]}'.includes(c)) { if (!depth) break; depth -= 1; } else if (c === ',' && !depth) break;
      text += c;
      i += 1;
    }
    return text.trim();
  };
  const object = () => {
    const entries = [];
    i += 1;
    for (;;) {
      space();
      if (s[i] === '}') { i += 1; return entries; }
      let key;
      if (s[i] === '"' || s[i] === "'") key = string();
      else { key = /^[\w$]*/.exec(s.slice(i, i + 200))[0]; i += key.length; }
      space();
      if (!key || s[i] !== ':') return null;
      i += 1;
      space();
      const value = s[i] === '"' || s[i] === "'" ? string() : skip();
      if (value === null) return null;
      entries.push([key, value]);
      space();
      if (s[i] === ',') i += 1;
      else if (s[i] !== '}') return null;
    }
  };
  const args = [];
  while (args.length < max && i < s.length) {
    space();
    let value;
    if (s[i] === '"' || s[i] === "'") value = { string: string() };
    else if (s[i] === '{') value = { entries: object() };
    else value = { text: skip() };
    args.push(value);
    space();
    if (s[i] !== ',') break;
    i += 1;
  }
  return args;
}

const MAILBOX_RE = /^[^\s@,;:<>"()]+@[^\s@,;:<>"()]+$/;

// A contact entry as VDoc lists it ("Name / e-mail", several people "A; B / a@…;b@…"): { name, emails, people }, or
// null for an empty one. The entry is posted as it is: one that can't be split for sure on its only " / " (a slash may be
// part of a name or an address) has no `emails`, and its `name` is the whole entry.
export function contactOf(raw) {
  const text = String(raw ?? '').replace(/\s+/g, ' ');
  const plain = unescapeHtml(text);
  if (!/[^\s/;]/.test(plain)) return null;
  const listed = (s) => s.split(';').map((part) => part.trim());
  const [name, rest = '', ...more] = text.split(' / ');
  const emails = listed(rest);
  if (plain === text && name.trim() && !more.length && emails.every((e) => MAILBOX_RE.test(e))) {
    return { name: name.trim(), emails, people: Math.max(emails.length, listed(name).filter(Boolean).length) };
  }
  return { name: text.trim(), emails: [], people: Math.max(plain.split('@').length - 1, listed(plain.split('/')[0]).filter(Boolean).length, 1) };
}

// The contact list set up for the text input `textName`: { keyName, options: [{ key, raw, name, emails, people }] }.
function contactList(html, textName) {
  const call = 'vdpSimpleSelect(';
  for (let at = html.indexOf(call); at >= 0; at = html.indexOf(call, at + call.length)) {
    const args = callArgs(html, at + call.length, 6);
    if (args[0]?.string !== textName || !args[1]?.string || !args[4]?.entries) continue;
    // A repeated key: the last one wins, as in VDoc's own script.
    const byKey = new Map(args[4].entries);
    const seen = new Map();
    for (const [key, raw] of byKey) {
      const contact = contactOf(raw);
      if (!contact) continue;
      const id = unescapeHtml(raw).replace(/\s+/g, ' ').trim().toLowerCase();
      if (!seen.has(id)) seen.set(id, { key, raw, ...contact });
    }
    return { keyName: args[1].string, options: [...seen.values()] };
  }
  return null;
}

// A JSON object starting at `from`, as text, or ''.
function jsonAt(s, from) {
  if (s[from] !== '{') return '';
  let depth = 0;
  for (let i = from; i < s.length; i += 1) {
    const c = s[i];
    if (c === '"') {
      for (i += 1; i < s.length && s[i] !== '"'; i += 1) if (s[i] === '\\') i += 1;
    } else if (c === '{') depth += 1;
    else if (c === '}' && --depth === 0) return s.slice(from, i + 1);
  }
  return '';
}

// The form's attachment widgets, wherever they are in it, by their ids ('' for one without: it can't be read). A
// read-only area only shows the order's other documents: they do not go with the e-mail.
function widgetsOf(inner) {
  return [...inner.matchAll(/<[a-z]+\b[^<>]*\bvui-file-upload\b[^<>]*>/gi)].map((m) => attrsOf(m[0])).filter((attrs) => {
    const classes = (attrs.get('class') || '').split(/\s+/);
    return classes.includes('vui-file-upload') && !classes.includes('vui-file-upload-readonly');
  }).map((attrs) => attrs.get('id') || '');
}

// The files that go with the e-mail, one list for each of the form's widgets, in their order: [{ label, names, sizes }].
// Null when they are not surely all there: no widget, one whose list can't be read, or a list of no widget of the form.
function fileLists(html, inner) {
  const ids = widgetsOf(inner);
  if (!ids.length || new Set(ids).size !== ids.length) return null;
  const labels = new Map([...blocks(inner, /<label\b[^<>]*>/, '</label>')].map((b) => [attrsOf(b.open[0]).get('for'), textOf(b.inner)]));
  const byId = new Map();
  for (const call of html.matchAll(/\bnew\s+FileInputComponent\s*\(\s*/g)) {
    let conf = null;
    try { conf = JSON.parse(jsonAt(html, call.index + call[0].length)); } catch { return null; }
    if (!ids.includes(conf.widgetId) || byId.has(conf.widgetId)) return null;
    byId.set(conf.widgetId, conf.files);
  }
  const readable = (files) => Array.isArray(files) && files.every((f) => typeof f?.fileName === 'string' && f.fileName && Number.isFinite(f.size));
  if (!ids.every((id) => readable(byId.get(id)))) return null;
  return ids.map((id) => ({ label: labels.get(id) || '', names: byId.get(id).map((f) => f.fileName), sizes: byId.get(id).map((f) => f.size) }));
}

// The e-mail fields of the step's form, or null when one is missing.
function mailFields(html, inner, fields) {
  const sys = (key) => fields.find((f) => f.sysname === L(key));
  const subject = sys('mail.subjectField');
  const message = sys('mail.messageField');
  const wrapper = [...inner.matchAll(/<[a-z]+\b[^<>]*\bdata-vdp-sysname\s*=[^<>]*>/gi)].find((m) => attrsOf(m[0]).get('data-vdp-sysname') === L('mail.contactField'));
  const text = wrapper && fields.find((f) => f.at > wrapper.index && f.type === 'text');
  if (!subject || !message || message.type !== 'textarea' || !text) return null;
  const list = contactList(html, text.name);
  const key = list && fields.find((f) => f.name === list.keyName);
  if (!key) return null;
  return {
    contact: { textName: text.name, keyName: key.name, key: key.value, options: list.options },
    subject: { name: subject.name, value: subject.value },
    message: { name: message.name, value: message.value },
    files: fileLists(html, inner),
  };
}

// The order's screen as VDoc shows it, from its page or an answer to one of its posts: { nid, tid, sid, fields, prepare,
// send (the actions' widgets, '' when not offered), mail (the e-mail fields, at that step) }, or null.
export function parseVdocMailForm(answer) {
  const html = mailScreens(answer);
  const visible = markup(html);
  const prepare = actionOf(visible, L('mail.prepare'));
  const send = actionOf(visible, L('mail.send'));
  const action = send || prepare;
  // With a second screen on the page, which one would be posted can't be told.
  if ((visible.match(/<form\b[^<>]*\bname\s*=\s*["']FRM_/gi) || []).length !== 1) return null;
  const inner = action && formOf(visible, action.form);
  if (inner == null) return null;
  const { fields, system } = fieldsOf(inner);
  const nid = system.get('NID');
  const tid = system.get('TID');
  if (!nid || tid === undefined || action.form !== `FRM_${nid}_${tid}`) return null;
  return {
    nid,
    tid,
    sid: system.get('SID') || '',
    prepare: prepare?.form === action.form ? prepare.wid : '',
    send: send?.wid || '',
    fields: fields.map((f) => [f.name, f.value]),
    mail: send ? mailFields(html, inner, fields) : null,
  };
}

const crlf = (s) => String(s).replace(/\r\n?|\n/g, '\r\n');

// The post VDoc's own page sends for `screen`: its action `wid` ('' for a field that posts when it changes), with every
// field as shown unless `values` says otherwise.
export function mailPost(screen, { wid = '', values = {} } = {}) {
  return [
    ['NID', screen.nid], ['USEAJAX', 'true'], ['TID', screen.tid], ['WID', wid], ['WVALUE', wid ? '1' : ''], ['MODIFIED', 'true'], ['SID', screen.sid],
    ...screen.fields.map(([name, value]) => [name, crlf(Object.hasOwn(values, name) ? values[name] : value)]),
    ['DEFAULTWID', ''], ['DEFAULTWVALUE', ''],
  ];
}

// Lines of a read-only field: <br> for each line break.
function linesOf(html) {
  const s = /<br\b/i.test(html) ? html.replace(/[\r\n]+\s*/g, '').replace(/<br\b[^<>]*>/gi, '\n') : html;
  return unescapeHtml(s.replace(/<[^<>]*>/g, '')).replace(/^\s+|\s+$/g, '');
}

// The e-mail as a sent order's page shows it: { contact, subject, message, files: [{ label, names }] }, or null.
export function parseVdocMailSent(page) {
  const html = markup(mailScreens(page));
  const box = (key) => {
    for (const block of blocks(html, /<div\b[^<>]*\bdata-vdp-sysname\s*=[^<>]*>/, '</div>')) {
      const attrs = attrsOf(block.open[0]);
      if (attrs.get('data-vdp-sysname') === L(key) && /\breadonly-field\b/.test(attrs.get('class') || '')) return block;
    }
    return null;
  };
  const [contact, subject, message] = ['mail.contactField', 'mail.subjectField', 'mail.messageField'].map(box);
  if (!subject || !message) return null;
  const rest = html.slice(message.end);
  const history = rest.search(/<div\b[^<>]*\bclass\s*=\s*["']action-summary\b/i);
  const after = history < 0 ? rest : rest.slice(0, history);
  const labels = [...blocks(after, /<label\b[^<>]*>/, '</label>')];
  const files = labels.map((label, i) => {
    const part = after.slice(label.end, labels[i + 1]?.open.index);
    if (!/\bvui-file-upload-readonly\b/.test(part)) return null;
    const names = [...blocks(part, /<a\b[^<>]*>/, '</a>')].filter((a) => /\bpostaction\b/.test(attrsOf(a.open[0]).get('class') || ''))
      .map((a) => textOf(a.inner).replace(/\s*\([^()]*\)$/, '')).filter(Boolean);
    return { label: textOf(label.inner), names };
  }).filter(Boolean);
  return {
    contact: contact ? textOf(contact.inner) : '',
    subject: textOf(subject.inner),
    message: linesOf(message.inner),
    files,
  };
}
