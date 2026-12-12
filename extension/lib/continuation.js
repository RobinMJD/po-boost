// Whether a new PO continues the one it was made from (1.70, lib/po-links.js): a draft started from a PO (Start from…,
// Like last time, Renew, Use again) keeps what that PO's key attributes were (`basis`), and its review compares them
// with the draft as it is sent: the same company, supplier and nature, department, items, units and unit prices, and a
// description saying the same once its periods (years, quarters, months, dates) are set aside. The answer only advises:
// the user says yes or no on the review. Pure.

const code = (v) => String(v?.code ?? v ?? '').trim().toUpperCase();
const MONTHS = 'janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|janv|fev|fevr|avr|juil|sem|semestre|trimestre|quarter|year|annee|an';
const PERIOD = new RegExp(`\\b(?:q[1-4]|t[1-4]|s[1-2]|h[1-2]|fy\\d{2,4}|\\d+|${MONTHS})\\b`, 'g');

// A description's words, its periods and numbers aside, accents and case aside.
export function descriptionWords(text) {
  const plain = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return new Set(plain.replace(PERIOD, ' ').split(/[^a-z]+/).filter((w) => w.length > 1));
}
// How alike two descriptions are, 0 to 1 (their words in common, of all their words).
export function descriptionLikeness(a, b) {
  const x = descriptionWords(a);
  const y = descriptionWords(b);
  if (!x.size && !y.size) return 1;
  const both = [...x].filter((w) => y.has(w)).length;
  return both / new Set([...x, ...y]).size;
}

const lineKey = (l) => `${code(l?.category)}/${code(l?.subcategory)}/${code(l?.item)}`;
const priceKey = (l) => `${code(l?.unit)}@${Number(l?.unitPrice) || 0}`;
const multiset = (list) => list.slice().sort().join('|');

// What a draft (or a PO's details) says that tells whether another one continues it: kept with a copy (`basis`).
export function basisOf(draft) {
  return {
    company: String(draft?.company ?? ''), supplier: code(draft?.supplier), supplierName: String(draft?.supplier?.label ?? ''),
    nature: code(draft?.nature), department: code(draft?.department), description: String(draft?.description ?? ''),
    lines: (draft?.lines || []).slice(0, 50).map((l) => ({ item: lineKey(l), price: priceKey(l), itemLabel: String(l?.item?.label ?? l?.item?.code ?? '') })),
  };
}

// The draft against its `basis`: { verdict ('continuation': the same key attributes; 'different': another company,
// supplier or nature, or most else changed; 'unsure' in between), changed: [{ field, from, to }] (what differs, said to
// the user), likeness (its description's) }.
export function continuationOf(draft, basis) {
  if (!basis) return null;
  const now = basisOf(draft);
  const changed = [];
  const diff = (field, from, to) => { if (from !== to) changed.push({ field, from, to }); };
  diff('company', basis.company, now.company);
  diff('supplier', basis.supplier, now.supplier);
  diff('nature', basis.nature, now.nature);
  diff('department', basis.department, now.department);
  if (multiset(basis.lines.map((l) => l.item)) !== multiset(now.lines.map((l) => l.item))) {
    changed.push({ field: 'items', from: basis.lines.map((l) => l.itemLabel).join(', '), to: now.lines.map((l) => l.itemLabel).join(', ') });
  }
  if (multiset(basis.lines.map((l) => l.price)) !== multiset(now.lines.map((l) => l.price))) {
    changed.push({ field: 'prices', from: basis.lines.map((l) => l.price.replace('@', ' × ')).join(', '), to: now.lines.map((l) => l.price.replace('@', ' × ')).join(', ') });
  }
  const likeness = descriptionLikeness(basis.description, now.description);
  if (likeness < 0.5) changed.push({ field: 'description', from: basis.description, to: now.description });
  const fields = new Set(changed.map((c) => c.field));
  const key = ['company', 'supplier', 'nature'].some((f) => fields.has(f));
  const verdict = key || changed.length >= 3 ? 'different' : changed.length <= 1 && !fields.has('items') ? 'continuation' : 'unsure';
  return { verdict, changed, likeness };
}
