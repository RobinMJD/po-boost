// The Attributes page's "Missing values" tab (1.100): the POs whose texts were read and hold no value for the chosen
// attributes, each missing one with its own field, saved together through the usual review. A PO not read yet, not
// verified or with a value waiting is never counted as missing. Nothing reminds of it: filling these in is optional.
import { h, icon } from './dom.js';
import { pickList } from './list-field.js';
import { exportButton } from './exports.js';
import { createSorter } from './sort.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { canHoldOwnerText } from '../lib/owner.js';
import { nameIn, suggestedValue } from '../lib/attribute-defs.js';
import { orderKey } from '../lib/po-key.js';
import { remember, recall } from '../lib/prefs-memory.js';
import { attributeOf, attributeNode, attributeSort, attributeExport, attributeExportType, attributeText, unreadAttributes } from './attributes-state.js';
import { attributeField, openAttributesDialog, reviewChanges, problemText } from './attributes.js';
import { readAttributes } from './attribute-job.js';

const ROWS = 100;
const MATCHES = Object.freeze(['any', 'every']);

const keptKeys = () => {
  try {
    const v = JSON.parse(recall('attributes.missing') || '[]');
    return Array.isArray(v) ? v.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
};

// Ticked rows no longer listed are unticked, in one pass over each: a long list stays quick (1.100).
export function untickGone(ticked, rows) {
  const listedKeys = new Set(rows.map((r) => r.key));
  for (const key of ticked) if (!listedKeys.has(key)) ticked.delete(key);
}

// `open(order)`: its details. `draw()`: draws the page again. `controls(...)`: the page's Mine/Everyone and stage.
export function createMissingTab(ctx, { open, draw, controls }) {
  let keys = keptKeys();
  let match = MATCHES.includes(recall('attributes.match')) ? recall('attributes.match') : 'any';
  let approval = recall('attributes.approval') === 'yes';
  let limit = ROWS;
  const ticked = new Set();
  // The fields kept as the page is drawn again, so nothing typed is lost: 'PO key|attribute key' → { field, problem }.
  const fields = new Map();
  const sorter = createSorter('attributes.missing', {
    po: { type: 'number', value: (r) => Number(r.o.number) || null },
    description: { type: 'text', value: (r) => r.o.description },
    supplier: { type: 'text', value: (r) => r.o.supplierName || r.o.supplierCode },
  }, draw, { more: (id) => (id.startsWith('a:') ? { type: 'text', value: (r) => attributeSort(r.o, id.slice(2)) } : null) });
  const lang = () => getLanguage();
  const chosenDefs = () => ctx.attributes.defs.filter((d) => keys.includes(d.key));

  // Those of `orders` the user can fill in: approved POs Talentia still lists, those in approval when asked.
  const writable = (o, withApproval) => !!o.number && (o.source === 'entry' ? withApproval : canHoldOwnerText(o) && !!o.id);
  function rowsOf(orders, defs, withApproval) {
    const out = [];
    for (const o of orders) {
      if (!writable(o, withApproval)) continue;
      const missing = defs.filter((d) => ['none', 'approval'].includes(attributeOf(o, d.key).state));
      // What was typed for a value now there is dropped.
      for (const d of defs) if (!missing.includes(d)) fields.delete(`${orderKey(o)}|${d.key}`);
      if (match === 'every' ? missing.length === defs.length : missing.length) out.push({ o, key: orderKey(o), missing: new Set(missing.map((d) => d.key)) });
    }
    return out;
  }

  const fieldOf = (row, def, value = '') => {
    const id = `${row.key}|${def.key}`;
    let kept = fields.get(id);
    if (!kept) {
      const problem = h('div', { class: 'pace-error', role: 'alert', hidden: true });
      const field = attributeField(ctx, def, value, { onInput: () => { problem.hidden = true; updateSave(); } });
      // A period's two months keep their own names.
      if (def.kind !== 'period') field.input.setAttribute('aria-label', t('at.review.row', { po: row.o.number, name: nameIn(def, lang()) }));
      kept = { field, problem };
      fields.set(id, kept);
    }
    return kept;
  };

  // What the fields of the rows listed hold: [{ order, key, value }], or the first field that cannot be read.
  let listed = [];
  function filled() {
    const rows = [];
    for (const row of listed) {
      for (const key of row.missing) {
        const kept = fields.get(`${row.key}|${key}`);
        if (!kept) continue;
        const got = kept.field.read();
        if (got.problem) return { rows, bad: { ...kept, got } };
        if (got.value) rows.push({ order: row.o, key, value: got.value });
      }
    }
    return { rows, bad: null };
  }
  let save = null;
  function updateSave() {
    if (!save) return;
    const { rows, bad } = filled();
    const pos = new Set(rows.map((r) => orderKey(r.order))).size;
    save.textContent = pos ? tn('at.miss.save', pos) : t('at.miss.saveNone');
    save.disabled = !pos && !bad;
  }
  function submit() {
    const { rows, bad } = filled();
    if (bad) {
      bad.problem.hidden = false;
      bad.problem.textContent = problemText(bad.got);
      bad.field.input.focus();
      return;
    }
    if (rows.length) reviewChanges(ctx, { title: t('at.miss.review'), intro: t('at.miss.intro'), rows, keep: true, ask: false, onDone: draw });
  }

  function cell(row, def) {
    const x = attributeOf(row.o, def.key);
    if (!row.missing.has(def.key)) {
      const value = x.value ? attributeNode(def.key, x.value) : h('span', { class: 'muted' }, x.state === 'unread' ? t('at.state.unread') : x.state === 'unverified' ? t('at.state.unverified') : '—');
      return h('td', { 'data-key': def.key, 'data-state': x.state }, value, x.state === 'waiting' ? h('span', { class: 'chip wait' }, icon('clock', { size: 12 }), t('at.wait.chip')) : null);
    }
    const { field, problem } = fieldOf(row, def);
    // Offered, never filled in by itself.
    const got = def.suggest && row.o.description ? suggestedValue(def, row.o.description, { year: Number(String(row.o.date || '').slice(0, 4)) || new Date().getFullYear() }) : null;
    const offer = got && field.read().value !== got.value ? h('button', {
      type: 'button', class: 'link-btn at-offer', 'data-testid': 'at-miss-offer',
      onclick: () => {
        fields.delete(`${row.key}|${def.key}`);
        const used = fieldOf(row, def, got.value);
        draw();
        used.field.input.focus();
      },
    }, t('at.miss.use', { value: attributeText(def.key, got.value) })) : null;
    return h('td', { class: 'at-miss-field', 'data-key': def.key, 'data-state': 'missing' }, field.el, offer, problem);
  }

  function table(rows, defs) {
    const all = h('input', {
      type: 'checkbox', 'data-testid': 'at-miss-all', 'aria-label': t('at.miss.tickAll'), checked: rows.every((r) => ticked.has(r.key)),
      onchange: (e) => { for (const r of rows) if (e.target.checked) ticked.add(r.key); else ticked.delete(r.key); draw(); },
    });
    const shown = sorter.apply(rows).slice(0, limit);
    return [h('div', { class: 'table-scroll' }, h('table', { class: 'table at-missing', 'data-testid': 'at-missing' },
      h('thead', null, h('tr', null, h('th', { class: 'sel' }, all), sorter.th('po', t('or.col.number')), sorter.th('description', t('or.col.description')), sorter.th('supplier', t('or.col.supplier')),
        ...defs.map((d) => sorter.th(`a:${d.key}`, nameIn(d, lang()))))),
      h('tbody', null, ...shown.map((row) => h('tr', { 'data-po': row.o.number, 'data-testid': 'at-miss-row' },
        h('td', { class: 'sel' }, h('input', { type: 'checkbox', 'data-testid': 'at-miss-tick', 'aria-label': t('at.miss.tick', { po: row.o.number }), checked: ticked.has(row.key), onchange: (e) => { if (e.target.checked) ticked.add(row.key); else ticked.delete(row.key); draw(); } })),
        h('td', null, h('button', { type: 'button', class: 'po-link', 'data-testid': 'at-miss-po', onclick: () => open(row.o) }, row.o.number)),
        h('td', { class: 'at-miss-desc' }, row.o.description || h('span', { class: 'muted' }, t('or.untitled'))),
        h('td', null, row.o.supplierName || row.o.supplierCode || h('span', { class: 'muted' }, '—')),
        ...defs.map((d) => cell(row, d))))))),
    rows.length > shown.length ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-miss-more', onclick: () => { limit += ROWS; draw(); } }, t('at.review.more', { n: rows.length - shown.length })) : null];
  }

  // `orders`: those of the page's Mine/Everyone and stage. `stage`: that stage ('all', 'approval', 'active', 'closed').
  function card(orders, stage) {
    const defs = chosenDefs();
    // Asked for by name with the stage filter: shown.
    const withApproval = stage === 'approval' || approval;
    const pick = controls(
      h('label', { class: 'at-group-by' }, h('span', null, t('at.miss.check')), pickList({
        id: 'at-miss-keys', testId: 'at-miss-keys', label: t('at.miss.check'), multiple: true, value: defs.map((d) => d.key), placeholder: t('at.miss.choose'),
        onChange: (v) => { keys = v; limit = ROWS; remember('attributes.missing', JSON.stringify(v)); draw(); },
        options: ctx.attributes.defs.map((d) => ({ value: d.key, label: nameIn(d, lang()), hint: t(`at.kind.${d.kind}`) })),
      }).el),
      h('div', { class: 'seg', role: 'group', 'aria-label': t('at.miss.match'), 'data-testid': 'at-miss-match' }, ...MATCHES.map((id) => h('button', {
        type: 'button', 'data-testid': `at-miss-${id}`, id: `at-miss-${id}`, 'aria-pressed': String(match === id),
        onclick: () => { match = id; limit = ROWS; remember('attributes.match', id); draw(); },
      }, t(`at.miss.${id}`)))));
    const inApproval = stage === 'all' || stage === 'approval' ? h('label', { class: 'check-row no-print' },
      h('input', { type: 'checkbox', 'data-testid': 'at-miss-approval', checked: withApproval, disabled: stage === 'approval', onchange: (e) => { approval = e.target.checked; remember('attributes.approval', approval ? 'yes' : ''); draw(); } }),
      h('span', null, t('at.miss.approval'))) : null;
    const section = (...content) => h('section', { class: 'list-card' }, pick, inApproval,
      withApproval && inApproval ? h('p', { class: 'help', 'data-testid': 'at-miss-approvalText' }, t('at.miss.approvalText')) : null, ...content);
    const empty = (testId, text) => h('div', { class: 'empty', 'data-testid': testId }, icon('tag', { size: 28 }), h('p', null, text));
    listed = [];
    save = null;
    if (!ctx.attributes.defs.length) return section(empty('at-miss-noattributes', t('at.def.none')));
    if (!defs.length) return section(empty('at-miss-nochoice', t('at.miss.none')));
    const fillable = orders.filter((o) => writable(o, withApproval));
    const unread = unreadAttributes(fillable);
    const rows = rowsOf(orders, defs, withApproval);
    listed = rows;
    untickGone(ticked, rows);
    const unreadNote = unread.read.length ? h('div', { class: 'banner info', 'data-testid': 'at-miss-unread' }, icon('info'),
      h('div', { class: 'grow' }, tn('at.miss.unread', unread.read.length)),
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'at-miss-read', onclick: () => readAttributes(ctx, unread) }, t('at.miss.read'))) : null;
    if (!rows.length) {
      const nothingRead = unread.read.length > 0 && unread.read.length === fillable.filter((o) => o.source !== 'entry').length;
      return section(unreadNote, empty(nothingRead ? 'at-miss-notread' : 'at-miss-nothing', t(nothingRead ? 'at.miss.notRead' : 'at.miss.nothing')));
    }
    const exported = async () => ({
      name: t('at.miss.file'),
      tables: [{
        name: t('at.miss.file').slice(0, 31),
        columns: [{ header: t('or.col.number'), type: 'text' }, { header: t('or.col.company'), type: 'text' }, { header: t('or.col.description'), type: 'text', width: 40 }, { header: t('or.col.supplier'), type: 'text', width: 28 },
          ...defs.map((d) => ({ header: nameIn(d, lang()), type: attributeExportType(d.key) })), { header: t('at.miss.col'), type: 'text', width: 28 }],
        rows: sorter.apply(rows).map(({ o, missing }) => [o.number, o.company || '', o.description || '', o.supplierName || o.supplierCode || '',
          ...defs.map((d) => attributeExport(o, d.key)), defs.filter((d) => missing.has(d.key)).map((d) => nameIn(d, lang())).join(', ')]),
      }],
    });
    save = h('button', { type: 'button', class: 'btn primary', 'data-testid': 'at-miss-save', onclick: submit });
    const several = rows.filter((r) => ticked.has(r.key)).map((r) => r.o);
    const content = table(rows, defs);
    updateSave();
    return section(unreadNote,
      h('div', { class: 'at-controls no-print' }, h('span', { class: 'muted grow', 'data-testid': 'at-miss-count' }, tn('at.miss.count', rows.length)),
        h('button', { type: 'button', class: 'btn', 'data-testid': 'at-miss-attributes', disabled: !several.length, onclick: () => openAttributesDialog(ctx, several, { onDone: draw }) }, icon('tag', { size: 16 }), t('at.miss.attributes')),
        exportButton(ctx, { build: exported, testId: 'at-miss-export' })),
      ...content,
      h('div', { class: 'at-foot' }, h('span', { class: 'muted grow' }, t('at.miss.note')), save));
  }

  return { card };
}
