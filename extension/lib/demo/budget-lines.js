// The demo's budget lines (1.93), every value made up: the IDs its POs' lines carry in Talentia's external reference
// (withDemoBudgetLines), and the budget lines its user has (demoBudgets): amounts by fiscal year, one PO linked by hand, the
// lines of its POs as already read but one's.
import { todayIso } from '../format.js';
import { fiscalYear } from '../insights.js';
import { bookLineOf } from '../budget-book.js';
import { withPoLines } from '../budget-ledger.js';

// Each PO's IDs, an array per line; [] none.
const REFERENCES = Object.freeze({
  90100: [['BL-00006']],
  95921: [['BL-00006']],
  95983: [['BL-00002']],
  95987: [['BL-00002']],
  95946: [['BL-00002']],
  95942: [['BL-00002']],
  95975: [['BL-00011']],
  95938: [['BL-00011']],
  95968: [['BL-00011']],
  96720: [['BL-00011']],
  95970: [['BL-00019']],
  95977: [['BL-00019'], ['BL-00011']],
  95874: [['BL-00019']],
  95929: [[]],
  96410: [[]],
});
// Not read yet: the page says so and offers it.
const UNREAD = Object.freeze(['95983']);

const LINES = Object.freeze([
  { id: 'BL-00002', name: 'Security audits and tests', costCenter: 'CC-TEST-1', budget: 60000, forecast: 66000 },
  { id: 'BL-00006', name: 'Data platform - external staff', costCenter: 'CC-TEST-1', budget: 36000, forecast: null },
  { id: 'BL-00011', name: 'Software licenses', costCenter: 'CC-TEST-2', budget: 24000, forecast: null },
  { id: 'BL-00019', name: 'Run and maintenance', costCenter: 'CC-TEST-2', budget: 30000, forecast: 32000 },
  { id: 'BL-00023', name: 'Training', costCenter: 'CC-TEST-1', budget: 8000, forecast: 5000 },
  { id: 'BL-00031', name: 'Office projects', costCenter: 'CC-TEST-1', budget: null, forecast: null },
]);
const BY_HAND = Object.freeze({ 95862: 'BL-00002' });

// The duplicate (made up): the same penetration test ordered again from the same supplier, its amount within 5 %.
export const DEMO_DUPLICATE = Object.freeze({
  numeroEngagement: '95987', libelle: 'Penetration test - customer portal (retest)', statusEngagement: '2', montantEngage: 9500, montantReception: 0,
  raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'SUP-TEST-2',
  lines: [{ libelle: 'Penetration test - days', quantite: 5, prixUnitaire: 1900, montantHT: 9500 }],
});

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// The demo's orders (scenario specs, before the copy of Talentia makes them) with their budget line IDs on their lines:
// 95977 on two lines (75 % and 25 %), the duplicate added. Specs are changed in place and returned. Their lines count in
// today's fiscal year, whenever the PO was made, as that copy gives them; last year's have their own date (scenario.js).
export function withDemoBudgetLines(specs, { now = new Date() } = {}) {
  const daysAgo = (n) => day(new Date(now.getTime() - n * 864e5));
  if (!specs.some((s) => s.numeroEngagement === DEMO_DUPLICATE.numeroEngagement)) {
    specs.push({ ...DEMO_DUPLICATE, dateEngagement: daysAgo(30), dateValidation: daysAgo(29), lines: DEMO_DUPLICATE.lines.map((l) => ({ ...l })) });
  }
  const split = specs.find((s) => s.numeroEngagement === '95977');
  if (split?.lines?.length === 1) {
    split.lines = [
      { libelle: 'Software maintenance - quarters', quantite: 3, prixUnitaire: 4500, montantHT: 13500, montantReceptionne: 4500, quantiteReceptionne: 1 },
      { libelle: 'Software licenses - quarter', quantite: 1, prixUnitaire: 4500, montantHT: 4500 },
    ];
  }
  for (const s of specs) {
    const references = REFERENCES[s.numeroEngagement];
    if (!references) continue;
    s.lines ||= [{}];
    s.lines.forEach((l, i) => {
      const ids = references[i] ?? references[0];
      if (ids.length) l.referenceExterne = ids.join(' ');
      l.dateRealisation ||= day(now);
    });
  }
  return specs;
}

// The fiscal year start changed during the demo: each sample line still as made for the old one (`was`, a demoBudgets
// book) becomes that for the new one (`next`). Lines the user changed, added or deleted stay. Null: nothing to change.
export function followDemoBook(stored, was, next) {
  const of = (book) => new Map(book.lines.map((l) => [l.id, JSON.stringify(l)]));
  const before = of(was);
  const after = new Map(next.lines.map((l) => [l.id, l]));
  let changed = false;
  const lines = (stored?.lines || []).map((l) => {
    if (JSON.stringify(l) !== before.get(l.id)) return l;
    const line = after.get(l.id);
    changed ||= JSON.stringify(line) !== before.get(l.id);
    return line;
  });
  return changed ? { ...stored, lines } : null;
}

// What the demo's browser keeps of them (lib/budget-book.js BOOK_KEYS, lib/budget-ledger.js BUDGET_KEYS.poLines): { book,
// links, poLines }. `specs`: withDemoBudgetLines's; `company`: that of a spec without one.
export function demoBudgets(specs, { company, now = Date.now(), fyStart = 1 } = {}) {
  const fy = fiscalYear(todayIso(new Date(now)), fyStart).first;
  const keyOf = (s) => `${s.fkSociete || company}|${s.numeroEngagement}`;
  const got = specs.filter((s) => REFERENCES[s.numeroEngagement] && !UNREAD.includes(s.numeroEngagement)).map((s) => [keyOf(s), {
    lines: s.lines.map((l) => ({
      reference: l.referenceExterne || '', description: l.libelle || s.libelle, realizationDate: l.dateRealisation || '',
      amount: l.montantHT ?? s.montantEngage, receivedAmount: l.montantReceptionne ?? (s.lines.length === 1 ? s.montantReception : 0),
    })),
  }]);
  return {
    book: {
      v: 1,
      lines: LINES.map(({ budget, forecast, ...l }) => bookLineOf({ ...l, years: { [fy]: { budget, forecast }, ...(budget ? { [fy - 1]: { budget: Math.round(budget * 0.9), forecast: null } } : {}) }, at: now })),
      converted: { lines: now, file: now },
      notice: false,
    },
    links: { v: 1, pos: Object.fromEntries(specs.filter((s) => BY_HAND[s.numeroEngagement]).map((s) => [keyOf(s), { parts: [{ id: BY_HAND[s.numeroEngagement], share: 1, fy: null }], at: now }])) },
    poLines: withPoLines(null, got, { labels: new Map(specs.map((s) => [keyOf(s), s.libelle])), now }),
  };
}
