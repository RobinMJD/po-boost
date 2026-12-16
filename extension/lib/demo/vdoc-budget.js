// VDoc's *Suivi budgétaire* for the demo and the mock (1.80): the user's budget consultation (its page) and the three
// tables its page reads (`/vdoc/navigation/sql`: the cost centre's chart, budget by category, the year's ledger), shaped as
// observed (2026-12-15) and made from the orders of the copy of Talentia, every value made up. The ledger follows each
// approved PO: its invoices paid or not, what is received and not invoiced yet (accrued), what is still committed (two
// rows: this month's end and the year's), accruals of an earlier month reversed, plus expense reports, payroll, an
// adjustment and a prepaid charge without a PO. For the demo's own POs: a PO of last year with its last invoice this year,
// a PO of last year only VDoc knows, and one PO booked under two companies. The demo's POs' lines carry budget line IDs
// (BL-00002, BL-00006, BL-00011, BL-00019; one PO split between two; one on none): withDemoBudgetLines.
import { escapeHtml } from './fixtures.js';
import { VDOC_USER } from './vdoc.js';

export const BUDGET_DEMO = Object.freeze({
  app: 'budget-follow-up-0',
  process: 'BudgetProcess',
  docId: '880001',
  // The tables' scope, as the consultation's page names it (made up).
  scope: 'uril://vdoc/workflowContainer/DefaultOrganization/WFDemo/BudgetDemo:0/Budget',
  costCenter: 'CC-TEST-1 - MOCK COST CENTER',
  project: 'PRJ-TEST - Projet par défaut',
  title: 'Mon suivi budgétaire CC-TEST-1',
  // (1.87) The user's saved consultations, as the budget application's index lists them (made up): this one, and an
  // older one of the same cost centre (its page reads the same tables).
  older: Object.freeze({ docId: '880002', title: 'Suivi budgétaire CC-TEST-1 (ancien)' }),
});
export const BUDGET_PLUGIN = `/vdoc/easysite/workplace/plugin:sys.process/edit-document/${BUDGET_DEMO.docId}`;
export const BUDGET_DOC = `/vdoc/easysite/workplace/applications/${BUDGET_DEMO.app}/${BUDGET_DEMO.process}/edit-document/${BUDGET_DEMO.docId}`;
export const BUDGET_APP_INDEX = `/vdoc/easysite/workplace/applications/${BUDGET_DEMO.app}/index`;
const PLUGIN = '/vdoc/easysite/workplace/plugin:sys.process/edit-document/';
const DOC = `/vdoc/easysite/workplace/applications/${BUDGET_DEMO.app}/${BUDGET_DEMO.process}/edit-document/`;
// The demo's consultations by document, newest first (`count`: how many the index lists, 0 to 2).
const consultations = (count = 2) => [{ docId: BUDGET_DEMO.docId, title: BUDGET_DEMO.title, daysAgo: 40 }, { ...BUDGET_DEMO.older, daysAgo: 420 }].slice(0, Math.max(0, count));
const SQL = '/vdoc/navigation/sql';

// Budget categories, as VDoc writes them (a space first, observed), and their budget this year.
const CATEGORY = Object.freeze({ staff: ' 1) Personnel', licences: ' 6) Licences', fees: ' 7) Honoraires', travel: ' 8) Déplacements', run: ' 9) Entretien et Maintenance' });
const CATEGORY_BUDGET = Object.freeze({ staff: 60000, licences: 60000, fees: 160000, travel: 5000, run: 90000 });

// The demo's POs: each one's budget line IDs on its lines (an array per line; [] none), category, and what differs from the
// usual story (`invoiced`: invoices in, `unpaid`: not paid yet, `thisYear`: of its paid, what is paid this year).
const STORY = Object.freeze({
  90100: { refs: [['BL-00006']], category: 'fees' },
  95921: { refs: [['BL-00006']], category: 'fees' },
  95983: { refs: [['BL-00002']], category: 'fees' },
  95987: { refs: [['BL-00002']], category: 'fees' },
  95946: { refs: [['BL-00002']], category: 'fees', unpaid: 4350 },
  95942: { refs: [['BL-00002']], category: 'fees' },
  95975: { refs: [['BL-00011']], category: 'licences' },
  95938: { refs: [['BL-00011']], category: 'licences' },
  95968: { refs: [['BL-00011']], category: 'licences' },
  96720: { refs: [['BL-00011']], category: 'licences' },
  95970: { refs: [['BL-00019']], category: 'run', invoiced: 24000, unpaid: 6000 },
  95977: { refs: [['BL-00019'], ['BL-00011']], category: 'run' },
  95874: { refs: [['BL-00019']], category: 'run', thisYear: 3600 },
  95929: { refs: [[]], category: 'fees' },
  96410: { refs: [[]], category: 'fees', twoCompanies: '999001' },
});

// A PO the demo's VDoc lists only (its Talentia lists do not show it): last year's, accrued this year.
const VDOC_ONLY = Object.freeze({ po: '95700', supplier: 'ADATUM CONSULTING', category: 'fees', lastYear: 20000, accrued: 8300 });

// The duplicate (made up): the same penetration test ordered again from the same supplier, its amount within 5 %.
export const DEMO_DUPLICATE = Object.freeze({
  numeroEngagement: '95987', libelle: 'Penetration test - customer portal (retest)', statusEngagement: '2', montantEngage: 9500, montantReception: 0,
  raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'SUP-TEST-2',
  lines: [{ libelle: 'Penetration test - days', quantite: 5, prixUnitaire: 1900, montantHT: 9500 }],
});

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthEnd = (iso) => day(new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0));
const minDay = (a, b) => (a < b ? a : b);
const round = (n) => Math.round(n * 100) / 100;

// The demo's orders (scenario specs, before the copy of Talentia makes them) with their budget line IDs on their lines:
// 95977 on two lines (75 % and 25 %), the duplicate added. Specs are changed in place and returned.
export function withDemoBudgetLines(specs, { now = new Date() } = {}) {
  const daysAgo = (n) => day(new Date(now.getTime() - n * 864e5));
  if (!specs.some((s) => s.numeroEngagement === DEMO_DUPLICATE.numeroEngagement)) {
    specs.push({ ...DEMO_DUPLICATE, dateEngagement: daysAgo(30), dateValidation: daysAgo(29), lines: DEMO_DUPLICATE.lines.map((l) => ({ ...l })) });
  }
  const split = specs.find((s) => s.numeroEngagement === '95977');
  if (split?.lines?.length === 1) {
    split.lines = [
      { libelle: 'Software maintenance - quarters', quantite: 3, prixUnitaire: 4500, montantHT: 13500, montantReceptionne: 4500, quantiteReceptionne: 1 },
      { libelle: 'Software licences - quarter', quantite: 1, prixUnitaire: 4500, montantHT: 4500 },
    ];
  }
  for (const s of specs) {
    const story = STORY[s.numeroEngagement];
    if (!story) continue;
    (s.lines || [{}]).forEach((l, i) => {
      const refs = story.refs[i] ?? story.refs[0];
      if (refs.length) l.referenceExterne = refs.join(' ');
    });
    if (!s.lines) s.lines = [{ referenceExterne: story.refs[0].join(' ') || undefined }];
  }
  return specs;
}

// The ledger's rows ("Tableau Budget") on `today`: every approved PO of `orders` (the copy of Talentia's state), then the
// rows without a PO. Each row as VDoc answers it.
export function budgetLedgerRows(orders, now = new Date()) {
  const today = day(now);
  const year = now.getFullYear();
  const rows = [];
  const add = (fields) => {
    rows.push({
      Entity: fields.entity, 'Fiscal year': fields.date.slice(0, 4), 'Cost Center/Project': `${BUDGET_DEMO.costCenter}/${BUDGET_DEMO.project}`,
      'Budget category': CATEGORY[fields.category] || CATEGORY.fees, Supplier: fields.supplier || '-', 'Document type': fields.type,
      'Document number': fields.doc || '', 'PO number': fields.po || '', 'Accounting date': fields.date, Description: fields.description || '', 'Committed/Actual': round(fields.amount),
    });
  };
  for (const o of orders) {
    const raw = o.raw || {};
    const status = String(raw.statusEngagement);
    if (status !== '2' && status !== '3') continue;
    const po = String(raw.numeroEngagement);
    const story = STORY[po] || {};
    const entity = String(raw.fkSociete || '999001');
    const supplier = raw.raisonSocialeTiers || raw.libelleTiersCourt || '';
    const ordered = Number(raw.montantEngage) || 0;
    const received = Number(raw.montantReception) || 0;
    const invoiced = story.invoiced ?? (Number(raw.montantFacture) || 0);
    const unpaid = Math.min(invoiced, story.unpaid || 0);
    const from = String(raw.dateEngagement || today).slice(0, 10);
    const got = minDay(String(raw.dateReception || from).slice(0, 10), today);
    const closed = String(raw.isSolde) === 'true' || status === '3';
    const each = (entityCode) => {
      const row = (type, amount, date, extra = {}) => add({ entity: entityCode, po, supplier, category: story.category, type, amount, date, ...extra });
      const paid = invoiced - unpaid;
      if (paid > 0) {
        const lastYear = from.slice(0, 4) < String(year) && story.thisYear ? story.thisYear : 0;
        const first = paid - lastYear;
        if (first > 0) {
          row('Facture réglée', round(first / 2), got, { doc: `F${po}-1`, description: `Facture ${po}` });
          row('Facture réglée', first - round(first / 2), got, { doc: `F${po}-2`, description: `Facture ${po}` });
        }
        if (lastYear) row('Facture réglée', lastYear, minDay(`${year}-01-20`, today), { doc: `F${po}-3`, description: `Facture ${po}` });
      }
      if (unpaid > 0) row('Facture', unpaid, got, { doc: `F${po}-4`, description: `Facture ${po}` });
      const accrued = Math.max(0, received - invoiced);
      // An accrual of an earlier month, reversed the next month: they net out.
      if (accrued > 0 || received > 0) {
        const earlier = monthEnd(from) < today ? monthEnd(from) : null;
        if (earlier && received > 0) {
          const next = day(new Date(Number(earlier.slice(0, 4)), Number(earlier.slice(5, 7)), 1));
          row('PROVISION', round(received / 2), earlier, { doc: `P${po}-1`, description: `Provision ${po}` });
          if (next <= today) row('PROVISION', -round(received / 2), next, { doc: `P${po}-2`, description: `Extourne provision ${po}` });
          else row('PROVISION', -round(received / 2), earlier, { doc: `P${po}-2`, description: `Extourne provision ${po}` });
        }
        if (accrued > 0) row('PROVISION', accrued, minDay(monthEnd(got), today), { doc: `P${po}-3`, description: `Provision ${po}` });
      }
      const committed = closed ? 0 : Math.max(0, ordered - Math.max(received, invoiced));
      if (committed > 0) {
        const half = round(committed / 2);
        row('Commande', half, minDay(monthEnd(today), `${year}-12-31`), { doc: `C${po}-1`, description: raw.libelle || '' });
        row('Commande', committed - half, `${year}-12-31`, { doc: `C${po}-2`, description: raw.libelle || '' });
      }
    };
    each(entity);
    if (story.twoCompanies && story.twoCompanies !== entity) each(story.twoCompanies);
  }
  // Last year's PO that only VDoc lists: paid last year, accrued this year.
  add({ entity: '999001', po: VDOC_ONLY.po, supplier: VDOC_ONLY.supplier, category: VDOC_ONLY.category, type: 'Facture réglée', amount: VDOC_ONLY.lastYear, date: `${year - 1}-11-30`, doc: 'F95700-1' });
  add({ entity: '999001', po: VDOC_ONLY.po, supplier: VDOC_ONLY.supplier, category: VDOC_ONLY.category, type: 'PROVISION', amount: VDOC_ONLY.accrued, date: minDay(`${year}-01-31`, today), doc: 'PRJ-TEST-57-1' });
  // Without a PO: expense reports (each naming the employee), payroll, an adjustment, a prepaid charge.
  const on = (m, d) => minDay(day(new Date(year, m - 1, d)), today);
  for (const [name, amount, date] of [['DOE John', 245.3, on(2, 14)], ['ROE Jane', 512.8, on(6, 3)], ['DOE John', 88.9, on(10, 21)]]) {
    add({ entity: '999001', type: 'NDF', category: 'travel', supplier: name, amount, date, doc: `NDF-${date}`, description: `Note de frais ${name}` });
  }
  for (const [name, amount, date] of [['POE Max', 4200, on(3, 31)], ['ROE Jane', 4350, on(9, 30)]]) {
    add({ entity: '999001', type: 'PAIE', category: 'staff', supplier: name, amount, date, doc: `PAIE-${date}`, description: `Paie ${name}` });
  }
  add({ entity: '999001', type: 'OD', category: 'fees', amount: -420, date: on(7, 31), doc: 'OD-1', description: 'Reclassement' });
  add({ entity: '999001', type: 'CCA', category: 'licences', amount: 1200, date: on(4, 30), doc: 'CCA-1', description: 'Charge constatée d\'avance' });
  return rows;
}

// "Cumul par rubrique": each category's budget, what the ledger commits on it, what is left to commit; this year and last.
export function budgetCategoryRows(ledger, now = new Date()) {
  const year = now.getFullYear();
  const out = [];
  for (const y of [year, year - 1]) {
    for (const [id, label] of Object.entries(CATEGORY)) {
      const committed = round(ledger.filter((r) => r['Fiscal year'] === String(y) && r['Budget category'] === label).reduce((n, r) => n + r['Committed/Actual'], 0));
      const budget = y === year ? CATEGORY_BUDGET[id] : Math.round(CATEGORY_BUDGET[id] * 0.9);
      out.push({ 'Fiscal year': String(y), 'Budget category': label, Budget: budget, 'Committed/Actual': committed, 'To be committed': round(budget - committed) });
    }
  }
  return out;
}

// "Select BAR CHART": the cost centre's committed and still to commit this year.
export function budgetChartRows(ledger, now = new Date()) {
  const year = String(now.getFullYear());
  const committed = round(ledger.filter((r) => r['Fiscal year'] === year).reduce((n, r) => n + r['Committed/Actual'], 0));
  const budget = Object.values(CATEGORY_BUDGET).reduce((n, b) => n + b, 0);
  const label = `${BUDGET_DEMO.costCenter} / ${BUDGET_DEMO.project}`;
  return [{ xAxis: label, yAxis: round(budget - committed), zAxis: 1, zAxisName: 'To be committed' }, { xAxis: label, yAxis: committed, zAxis: 2, zAxisName: 'Committed/Actual' }];
}

// The consultation's page: its title, filters and totals, and the script that fills its tables (naming their scope).
export function renderBudgetConsultation({ user, orders, now = new Date(), title = BUDGET_DEMO.title }) {
  const ledger = budgetLedgerRows(orders, now);
  const year = String(now.getFullYear());
  const committed = round(ledger.filter((r) => r['Fiscal year'] === year).reduce((n, r) => n + r['Committed/Actual'], 0));
  const budget = Object.values(CATEGORY_BUDGET).reduce((n, b) => n + b, 0);
  const fr = (n) => n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const e = escapeHtml;
  const table = (command) => `<div class="vdp-sql" data-command="${e(command)}"></div>`;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${e(title)}</title></head>
<body><div class="header"><strong class="username">${e(user)}</strong></div>
<div class="panel-content"><h1>${e(title)}</h1>
<table class="filters"><tr><td><strong>CostCenter/Project</strong></td><td>${e(`${BUDGET_DEMO.costCenter} / ${BUDGET_DEMO.project}`)}</td></tr>
<tr><td><strong>Budget category</strong></td><td>Toutes</td></tr></table>
<table class="totals"><tr><td>Budget</td><td>${fr(budget)}</td><td>Committed / Actual</td><td>${fr(committed)}</td><td>To be committed</td><td>${fr(budget - committed)}</td>
<td>Budget Used (%)</td><td>${Math.round((committed / budget) * 100)} %</td></tr></table>
<h2>Consultation de l'encours budgétaire</h2>${table('Select BAR CHART')}
<h2>Cumul par rubrique</h2>${table('Cumul par rubrique')}
<h2>Détail budgétaire</h2>${table('Tableau Budget')}
<script>var vdpScope = "${encodeURIComponent(BUDGET_DEMO.scope)}"; function vdpLoad(c) { return "${SQL}?scopeURI=" + vdpScope + "&commandId=" + encodeURIComponent(c); }</script>
</div></body></html>
`;
}

// The budget application's index (1.87): the user's saved consultations, shaped as observed (2026-12-15: a table view,
// one row each, its title linking VDoc's own link to the document, its creator and its creation date as dd/MM/yyyy, the
// pager saying "1 - N / M"). `count`: how many it lists; 'broken': a page that is not the list.
export function renderBudgetIndex({ user, count = 2, now = new Date() }) {
  const e = escapeHtml;
  if (count === 'broken') return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Suivi budgétaire</title></head><body><h1>Suivi budgétaire</h1><p>Indisponible.</p></body></html>\n';
  const list = consultations(Number(count));
  const fr = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const rows = list.map((c) => `<tr id="" class=""><td nowrap="true" class="cell1 " width="1%"><span class="popup-menu-handler handler-actions"><div class="checkbox-div"><input type="checkbox" class="checkbox" /></div></span>
<div style="display:none;" rel="popup-menu handler-actions-menu"><ul><li class="action-delete first"><a href="javascript:void(0);" target="_self"><span>Supprimer</span></a></li></ul></div></td>
<td class="cell1 has-title " data-vdp-th="Intitulé de la consultation"><a href="${PLUGIN}${c.docId}" target="_self" class="postaction">${e(c.title)}</a></td>
<td class="cell1 has-title " data-vdp-th="Créateur">${e(user)}</td><td class="cell1 has-title " data-vdp-th="Date de création">${fr(new Date(now.getTime() - c.daysAgo * 864e5))}</td></tr>`).join('\n');
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Suivi budgétaire</title></head>
<body><div class="header"><div class="page-title"><h1>Suivi budgétaire</h1></div><strong class="username">${e(user)}</strong></div>
<div class="screen vui-screen-view processView-view"><form method="POST" action="/vdoc/navigation"><div class="view-area">
<div class="pager"><div class="items">Éléments ${list.length ? 1 : 0} - ${list.length} / ${list.length}</div></div>
<div class="table-view responsive-table"><table border="0" cellspacing="0" cellpadding="0" class="table">
<tr><th width="1%"><div class="">&nbsp;</div></th><th><div class="unsorted"><a href="javascript:void(0);" class="postaction">Intitulé de la consultation</a></div></th>
<th><div class="unsorted"><a href="javascript:void(0);" class="postaction">Créateur</a></div></th><th><div class="unsorted"><a href="javascript:void(0);" class="postaction">Date de création</a></div></th></tr>
${rows}
</table></div></div></form></div></body></html>
`;
}

// What the copy of VDoc answers for its budget pages (`path`, `query`; the copy of Talentia's `orders`), or null when the
// request is not one of them: { redirect } or { status, type, body }.
export function answerBudget({ path, query, orders, user = VDOC_USER, now = new Date(), consultationCount = 2 }) {
  if (path === BUDGET_APP_INDEX) return { status: 200, type: 'text/html;charset=UTF-8', body: renderBudgetIndex({ user, count: consultationCount, now }) };
  const docs = consultations(2);
  const plugin = path.startsWith(PLUGIN) ? docs.find((c) => path === `${PLUGIN}${c.docId}`) : null;
  if (plugin) return { redirect: `${DOC}${plugin.docId}` };
  const doc = path.startsWith(DOC) ? docs.find((c) => path === `${DOC}${c.docId}`) : null;
  if (doc) return { status: 200, type: 'text/html;charset=UTF-8', body: renderBudgetConsultation({ user, orders, now, title: doc.title }) };
  if (path !== SQL) return null;
  if (query.get('scopeURI') !== BUDGET_DEMO.scope) return { status: 200, type: 'text/json;charset=UTF-8', body: JSON.stringify({ rows: [], definition: { numberOfRows: 0 } }) };
  const ledger = budgetLedgerRows(orders, now);
  const command = query.get('commandId');
  const rows = command === 'Tableau Budget' ? ledger : command === 'Cumul par rubrique' ? budgetCategoryRows(ledger, now) : command === 'Select BAR CHART' ? budgetChartRows(ledger, now) : null;
  if (!rows) return { status: 500, type: 'text/html;charset=UTF-8', body: '<html><body>Erreur</body></html>' };
  return { status: 200, type: 'text/json;charset=UTF-8', body: JSON.stringify({ rows, definition: { numberOfRows: rows.length, user: { language: 'fr' } } }) };
}
