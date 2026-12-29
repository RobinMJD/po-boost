// Reference data and row shapes for the Talentia mock, built on the synthetic fixtures in ../fixtures (every value made up).
// Entries marked "mock" exist only here.
import { fixture, render, parseTswe, dateParts } from './fixtures.js';

export const LIST_COLLECTION = 'com.lswe.engagement.enggestion.engEngagementEnteteList';
export const LINES_COLLECTION = 'com.lswe.engagement.enggestion.engEngagementLigneTravailList';

export const USER = Object.freeze({ login: 'jdoe', id: 'JDOE', name: 'DOE John', mail: 'john.doe@example.com' });

// Values the sample PO #90100 of the fixtures is templated with.
export const CAPTURED = Object.freeze({ poId: '90000100', poNumber: '90100', idTemp: '103476', idTempAna: '103477' });
const SAMPLE = { PO_ID: CAPTURED.poId, PO_NUMBER: CAPTURED.poNumber, ID_TEMP: CAPTURED.idTemp, ID_TEMP_ANA: CAPTURED.idTempAna, SID: '0.1' };

// ---------------------------------------------------------------- PO list (x-tswe-list)

export const LIST_FIELDS = Object.freeze(parseTswe(render(fixture('list-one.tswe'), SAMPLE)).data.fields);
// Fields serialized as JSON numbers (all others are strings), with Talentia's scale.
// montantReception: `0` when nothing was received, else 3 decimals (as 1234.500, observed 2026-11-28).
export const LIST_NUMBER_FORMAT = Object.freeze({ montantEngage: 3, MontantDevise: 3, montantReception: 3 });

export const STATUS_LABELS = Object.freeze({ 0: 'En cours de saisie', 2: 'Validé', 8: 'Workflow externe' });

// The list row of the sample PO #90100, dated `today`.
export function capturedOrderRaw(today = dateParts()) {
  const list = parseTswe(render(fixture('list-one.tswe'), { ...SAMPLE, TODAY_ISO: today.iso }));
  return Object.fromEntries(LIST_FIELDS.map((f, i) => [f, list.data.rows[i]]));
}

// ---------------------------------------------------------------- PO lines grid (x-tswe-json)

const linesNew = parseTswe(render(fixture('lines-read-new.tswe'), SAMPLE));
export const GRID_COLUMNS = Object.freeze(linesNew.data.columns);
export const GRID_EDITABLE = Object.freeze(linesNew.data.editableColumns);
// tsweRowInfo = [businessId, gridId, ...ROW_INFO_TAIL] (per-field accesses, disableds and rules).
export const ROW_INFO_TAIL = Object.freeze(linesNew.data.rows[0].slice(2));
// Grid numbers the server writes with scale 3 when it reads a saved PO ("27.000").
export const GRID_SCALED = Object.freeze(new Set(['oldMontantHT', 'oldQuantite', 'oldPrixUnitaire', 'quantite', 'prixUnitaire', 'montantHT', 'quantiteSolde', 'montantSolde']));

// The line of the sample PO #90100 (as read back in view mode).
export function capturedLine(today = dateParts()) {
  const grid = parseTswe(render(fixture('lines-read-view.tswe'), { TODAY_ISO: today.iso }));
  const row = grid.data.rows;
  const line = Object.fromEntries(GRID_COLUMNS.slice(1).map((c, i) => [c, row[i + 1]]));
  line.gridId = row[0][1];
  return line;
}

// Row object returned by ligneEng/updates (shape of the price update fixture).
export function rowObjectTemplate() {
  const data = JSON.parse(render(fixture('updates-price.json'), SAMPLE));
  return data.updates[0].row;
}

export function newLineRow({ idTemp, idTempAna, dateRealisation, axes }) {
  return {
    id: null, idTemp, idTempAna, gridId: globalThis.crypto.randomUUID(), action: null,
    oldMontantHT: 0, oldQuantite: 0, oldPrixUnitaire: 0, montantHTInitial: 0,
    fkCategorie: null, fkFamille: null, fkArticle: null, referenceExterne: null, libelle: null, dateRealisation,
    quantite: 0, fkUniteOeuvre: null, prixUnitaire: 0, montantHT: 0, libelleCreditDebit: null, fkSens: 1, fkCodeTVA: null,
    quantiteSolde: 0, montantSolde: 0, quantiteReceptionne: 0, montantReceptionne: 0, fkRubrique: null, fkCompte: null,
    fkAxe0: axes[0] || null, fkAxe1: axes[1] || null, fkAxe2: axes[2] || null, fkAxe3: axes[3] || null,
    fkMotifExclusion: null, libelleMotifExclusion: null, exclusionCommentaire: null, dateExclusion: null, texteLigne: null,
  };
}

// ---------------------------------------------------------------- reference tables

export const COMPANIES = Object.freeze([
  { ukCode: '999001', libelleSociete: 'SOCIETE 999001' },
  { ukCode: '999002', libelleSociete: 'SOCIETE DE TEST 999002' }, // mock
  { ukCode: '999003', libelleSociete: 'SOCIETE DE TEST 999003' }, // mock (1.71: a third company)
  // mock (1.71): more than five companies, read in two criteria posts
  ...['999004', '999005', '999006', '999007'].map((ukCode) => ({ ukCode, libelleSociete: `SOCIETE DE TEST ${ukCode}` })),
]);

export const NATURES = Object.freeze(JSON.parse(fixture('dropdown-nature.json')).data.map((n) => ({
  code: n.ukCode, label: n.libelle, manualReceipt: n.ukCode !== 'LOYER', row: n,
})));

// Departments (services) and the analytics axes their callback returns. TEST-ENTITY is the fixtures'.
export const DEPARTMENTS = Object.freeze([
  { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES', id: '34', natures: ['AUTRE', 'IMMO', 'LOYER'],
    axes: [['CC-TEST', 'TEST ENTITY SERVICES'], ['PRJ-TEST', 'Projet par défaut'], ['IT500', 'Digital'], ['', '']] },
  { code: 'IT_INFRA', label: 'IT INFRASTRUCTURE', id: '35', natures: ['AUTRE', 'IMMO', 'LOYER'],
    axes: [['CC-TEST-11', 'IT INFRASTRUCTURE'], ['PRJ-TEST', 'Projet par défaut'], ['IT510', 'Infrastructure'], ['', '']] },
  { code: 'FIN_COMPTA', label: 'FINANCE COMPTABILITE', id: '41', natures: ['AUTRE', 'LOYER'],
    axes: [['CC-TEST-20', 'FINANCE COMPTABILITE'], ['PRJ-TEST', 'Projet par défaut'], ['FI200', 'Comptabilité'], ['', '']],
    delivery: { adresse1Travaux: '25, rue du Mock', codePostalTravaux: '75008', villeTravaux: 'PARIS' } },
  { code: 'RH_PAIE', label: 'RH PAIE', id: '52', natures: ['AUTRE'],
    axes: [['CC-TEST-30', 'RH PAIE'], ['PRJ-TEST-23', 'Projet SIRH'], ['RH310', 'Paie'], ['A0001', 'Axe libre']] },
]);

const serviceTemplate = JSON.parse(fixture('consultation-services.json')).rows[0];
export function serviceRow(dep) {
  return { ...structuredClone(serviceTemplate), id: dep.id, ukCode: dep.code, libelle: dep.label, codeValue: dep.code };
}

// Suppliers: SUP-TEST-1 is the fixtures' sample; the 12 others are the search rows of the fixture, with mock addresses.
const fixtureSuppliers = JSON.parse(fixture('consultation-suppliers.json')).rows;
export const SUPPLIERS = Object.freeze([
  { code: 'SUP-TEST-1', name: 'NORTHWIND IT', short: 'NORTHWIND IT', type: 'FRS', address: ['1, rue de la Gare', '', ''], postalCode: '75002', city: 'PARIS', email: '' },
  ...fixtureSuppliers.map((r, i) => ({
    code: r.ukNumeroCompte, name: r.libCompte, short: r.libCourtCompte, type: r.fkTypeTiers,
    address: [`${i + 1}, rue du Mock`, '', ''], postalCode: `750${String((i % 20) + 1).padStart(2, '0')}`, city: 'PARIS', email: '',
  })),
].sort((a, b) => a.code.localeCompare(b.code)));

export function supplierRow(s) {
  return { ukNumeroCompte: s.code, libCompte: s.name, libCourtCompte: s.short, fkTypeTiers: s.type, codeParamCode: 'TESTUNIT', dateDebut: '01/01/2000' };
}

export const UNITS = Object.freeze([
  ...JSON.parse(fixture('dropdown-unit.json')).data,
  { ukCode: 'SEM', libelleUniteOeuvre: 'Semaines' }, // mock
].sort((a, b) => a.ukCode.localeCompare(b.ukCode)));

// Line classification: category → subcategory (fkFamille) → item (fkArticle).
// From the fixtures: the AUTRE categories, the HONORAIRE subcategories and item TEST-CATEGORY.
// Mock: one category for IMMO and LOYER, one subcategory per other category, one item per other subcategory.
const catRows = JSON.parse(fixture('consultation-categories.json')).rows;
const subRows = JSON.parse(fixture('consultation-subcategories.json')).rows;
const artRows = JSON.parse(fixture('consultation-articles.json')).rows;
const clone = (row, patch) => ({ ...structuredClone(row), ...patch });

const ACCOUNTS = { HONORAIRE: ['000001', 'FG0700'], IMMOINFO: ['000002', 'IN0100'], LOYERS: ['000003', 'FG0300'] };
const DEFAULT_ACCOUNT = ['000009', 'FG0900'];

export const CATEGORIES = Object.freeze([
  ...catRows.map((row) => ({ code: row.ukCode, label: row.libelle, id: row.id, natures: ['AUTRE'], row })),
  ...[['IMMOINFO', 'Immobilisations informatiques', '901', 'IMMO'], ['LOYERS', 'Loyers et charges', '902', 'LOYER']].map(([code, label, id, nature]) => ({
    code, label, id, natures: [nature], row: clone(catRows[0], { id, ukCode: code, libelle: label, codeValue: code }),
  })),
]);

const catById = new Map(CATEGORIES.map((c) => [c.id, c]));
export const SUBCATEGORIES = Object.freeze([
  ...subRows.map((row) => ({ code: row.ukCode, label: row.libelle, id: row.id, category: catById.get(row.categorieId)?.code, row })),
  ...CATEGORIES.filter((c) => c.code !== 'HONORAIRE').map((c, i) => {
    const code = `${c.code.slice(0, 6)}_GEN`;
    const id = String(1000 + i);
    const label = `${c.label} - général`;
    return { code, label, id, category: c.code, row: clone(subRows[0], { id, ukCode: code, libelle: label, codeValue: code, categorieId: c.id }) };
  }),
]);

const subById = new Map(SUBCATEGORIES.map((s) => [s.id, s]));
export const ARTICLES = Object.freeze([
  ...artRows.map((row) => {
    const sub = subById.get(row.categorieId);
    return { code: row.ukCode, label: row.libelle, id: row.id, subcategory: sub.code, category: sub.category, account: '000000', rubrique: 'FG0700', unit: row.fkUniteOeuvre || '', row };
  }),
  ...SUBCATEGORIES.filter((s) => s.code !== 'HONO_IT').map((s, i) => {
    const code = `${s.code}_ART`;
    const id = String(2000 + i);
    const label = `Article ${s.label}`;
    const [account, rubrique] = ACCOUNTS[s.category] || DEFAULT_ACCOUNT;
    return { code, label, id, subcategory: s.code, category: s.category, account, rubrique, unit: '',
      row: clone(artRows[0], { id, ukCode: code, libelle: label, codeValue: code, categorieId: s.id, fkCompte: account }) };
  }),
]);

const byCode = (list) => (code) => list.find((x) => x.code === String(code ?? '').trim()) || null;
export const extraDepartment = (i) => {
  const n = String(i).padStart(3, '0');
  return { code: `SVC-${n}`, label: `SERVICE TEST ${n}`, id: String(900 + i), natures: ['AUTRE'], axes: [[`CC-TEST-${n}`, `SERVICE TEST ${n}`], ['PRJ-TEST', 'Projet par défaut'], ['IT500', 'Digital'], ['', '']] };
};
export const findDepartment = (code) => {
  const extra = /^SVC-(\d{3})$/.exec(String(code ?? '').trim());
  return extra ? extraDepartment(Number(extra[1])) : byCode(DEPARTMENTS)(code);
};
export const findSupplier = byCode(SUPPLIERS);
export const findNature = byCode(NATURES);
export const findCategory = byCode(CATEGORIES);
export const findSubcategory = byCode(SUBCATEGORIES);
export const findArticle = byCode(ARTICLES);
export const findCompany = (code) => COMPANIES.find((c) => c.ukCode === code) || null;
export const findUnit = (code) => UNITS.find((u) => u.ukCode === code) || null;
