// The demo's purchase orders, approvals and templates (1.64): made up, dated from today. The store screenshots show the
// same ones (dev/scripts/store-assets.mjs). Plain data: no fixture needed to read it.
import { todayIso, dateFormat } from '../format.js';
import { ownerText } from '../owner.js';
import { linksText } from '../po-links.js';
import { attributeTexts, withWaiting } from '../po-attributes.js';

// The purchase orders as Talentia and VDoc show them (lib/demo/talentia.js makeOrder), as of `now`.
export function demoOrders(now = new Date()) {
  const today = dateFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  const daysAgo = (n) => todayIso(new Date(now.getTime() - n * 86400000));
  // Within last month (1.64.1: its 30th, in a February, was in March).
  const lastMonth = (day) => todayIso(new Date(now.getFullYear(), now.getMonth() - 1, Math.min(day, new Date(now.getFullYear(), now.getMonth(), 0).getDate())));
  const thisMonth = (day) => todayIso(new Date(now.getFullYear(), now.getMonth(), Math.min(day, now.getDate())));
  const lastYear = (month, day) => todayIso(new Date(now.getFullYear() - 1, month - 1, day));
  return [
    { numeroEngagement: '95984', libelle: 'PRJ-01149 - SOC monitoring 2027', statusEngagement: '8', montantEngage: 64000,
      texteEntete: 'Contract C-2027-04 - 24/7 monitoring of the SOC',
      vdoc: {
        circuit: ['Jane ROE', 'Max POE'], step: 'Validation Niveau 2', waitingFor: ['Max POE'], comments: { 1: 'OK for the first quarter' },
        history: [
          { decision: 'Demande de validation', by: 'John DOE', at: `${today} 17:24`, as: 'Utilisateur' },
          { decision: 'Valider', by: 'Jane ROE', at: `${today} 18:05`, as: 'Valideur Niveau 1' },
        ],
        budget: { global: [{ name: 'CC-TEST-1 / PRJ-TEST', budget: 500000, committed: 284000 }], categories: [{ name: '7) Honoraires', budget: 180000, committed: 112000 }] },
      } },
    { numeroEngagement: '95980', libelle: 'PRJ-01003 - Cloud security review', statusEngagement: '8', montantEngage: 21850,
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'SUP-TEST-2' },
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 7200,
      dateEngagement: daysAgo(80), dateValidation: daysAgo(78), dateReception: lastMonth(28), receptionBy: 'jdoe', montantFacture: '7200',
      texts: [{ name: 'Mission scope', text: 'Data platform migration, phase 2.\nWeekly status on Mondays.', from: daysAgo(78), at: now.getTime() - 78 * 86400000 }],
      lines: [{ libelle: 'Data Engineer - days', quantite: 27, prixUnitaire: 720, montantHT: 19440, montantReceptionne: 7200, quantiteReceptionne: 10 }] },
    { numeroEngagement: '95975', libelle: 'Licenses 2027 - collaboration suite', statusEngagement: '2', montantEngage: 12600, montantReception: 3150,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'SUP-TEST-3', dateEngagement: daysAgo(70), dateValidation: daysAgo(69), dateReception: thisMonth(3), receptionBy: 'jdoe', receipts: [{ amount: 3150, date: thisMonth(3), by: 'jdoe' }],
      lines: [{ libelle: 'Collaboration suite - users', quantite: 12, prixUnitaire: 1050, montantHT: 12600, montantReceptionne: 3150, quantiteReceptionne: 3 }] },
    { numeroEngagement: '95970', libelle: 'Run 2026 - Backup service', statusEngagement: '2', montantEngage: 40000, montantReception: 30000,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'SUP-TEST-3', dateEngagement: daysAgo(300), dateValidation: daysAgo(298), dateReception: lastMonth(30), receptionBy: 'jdoe',
      vdocInvoices: [{ number: 'INV-2026-0009', date: daysAgo(60), amount: 30000, paid: daysAgo(21) }],
      lines: [{ libelle: 'Backup operations - days', quantite: 50, prixUnitaire: 800, montantHT: 40000, montantReceptionne: 30000, quantiteReceptionne: 37.5 }] },
    { numeroEngagement: '95983', libelle: 'Penetration test - customer portal', statusEngagement: '2', montantEngage: 9800, montantReception: 0,
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'SUP-TEST-2', dateEngagement: daysAgo(40), dateValidation: daysAgo(38),
      lines: [{ libelle: 'Penetration test - days', quantite: 7, prixUnitaire: 1400, montantHT: 9800 }] },
    // Approved today, the e-mail to the supplier still to send (1.101): the whole dialog can be tried, nothing leaves.
    { numeroEngagement: '95986', libelle: 'Security awareness training 2027', statusEngagement: '2', montantEngage: 7350, montantReception: 0, ...FABRIKAM,
      dateEngagement: daysAgo(3), dateValidation: daysAgo(0), lines: [{ libelle: 'Awareness training - sessions', quantite: 5, prixUnitaire: 1470, montantHT: 7350 }],
      vdoc: { state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'],
        history: [{ decision: 'Demande de validation', by: 'System Administrator', at: `${today} 09:10`, as: 'Utilisateur' }] },
      vdocMail: { contacts: {
        1: 'Sales team / sales@fabrikam.example.com',
        2: 'Marie TEST; Paul TEST / marie.test@fabrikam.example.com;paul.test@fabrikam.example.com',
      } } },
    // Dormant (1.66): approved, money left, nothing received for over four months.
    { numeroEngagement: '95929', libelle: 'PRJ-00995 - Network redesign - phase 2', statusEngagement: '2', montantEngage: 16800, montantReception: 4200,
      raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI', fkFournisseur: 'SUP-TEST-4', dateEngagement: daysAgo(160), dateValidation: daysAgo(158),
      dateReception: daysAgo(130), receptionBy: 'jdoe', lines: [{ libelle: 'Network redesign - days', quantite: 24, prixUnitaire: 700, montantHT: 16800, montantReceptionne: 4200, quantiteReceptionne: 6 }] },
    // Received automatically by Talentia when invoiced (1.78): manual receipt off (isReceptionManuelle false, set by
    // their nature), received by a technical account. One still open; one received in full, its invoice not in yet.
    { numeroEngagement: '95977', libelle: 'Maintenance 2027 - accounting software', statusEngagement: '2', montantEngage: 18000, montantReception: 4500,
      montantFacture: 4500, fkNature: 'LOYER', isReceptionManuelle: 'false', ...FABRIKAM, dateEngagement: daysAgo(95), dateValidation: daysAgo(94),
      dateReception: daysAgo(35), receptionBy: 'SYSTEM',
      lines: [{ libelle: 'Software maintenance - quarters', quantite: 4, prixUnitaire: 4500, montantHT: 18000, montantReceptionne: 4500, quantiteReceptionne: 1 }],
      receipts: [{ amount: 4500, date: daysAgo(35), by: 'SYSTEM' }], invoices: [{ number: 'INV-2026-0051', date: daysAgo(35), amount: 4500, receipt: 1, link: null }] },
    received({ numeroEngagement: '95968', libelle: 'Subscription 2026 - monitoring service', montantEngage: 9600, montantFacture: 0, ...FABRIKAM,
      fkNature: 'LOYER', isReceptionManuelle: 'false', receptionBy: 'SYSTEM', dateEngagement: daysAgo(40), dateValidation: daysAgo(39), dateReception: daysAgo(10),
      lines: [{ libelle: 'Monitoring service - yearly subscription', quantite: 1, prixUnitaire: 9600, montantHT: 9600, montantReceptionne: 9600, quantiteReceptionne: 1 }],
      receipts: [{ amount: 9600, date: daysAgo(10), by: 'SYSTEM' }] }),
    // Received in full (status 3) and closed (isSolde) POs, this year and last (1.65): Talentia's "Tous" list shows them.
    received({ numeroEngagement: '95946', libelle: 'PRJ-01003 - Firewall audit', montantEngage: 14500, montantFacture: 14500, ...CONTOSO,
      vdocInvoices: [{ number: 'INV-2026-0038', date: daysAgo(28), amount: 14500 }],
      dateEngagement: daysAgo(100), dateValidation: daysAgo(98), dateReception: daysAgo(30), lines: [{ libelle: 'Firewall audit - days', quantite: 10, prixUnitaire: 1450, montantHT: 14500 }] }),
    received({ numeroEngagement: '95938', libelle: 'Licenses - design tools', montantEngage: 6200, montantFacture: 6200, ...FABRIKAM, isSolde: 'true', dateSolde: daysAgo(15),
      vdocInvoices: [{ number: 'INV-2026-0021', date: daysAgo(48), amount: 6200, paid: daysAgo(20) }],
      dateEngagement: daysAgo(90), dateValidation: daysAgo(89), dateReception: daysAgo(50), lines: [{ libelle: 'Design tools - users', quantite: 8, prixUnitaire: 775, montantHT: 6200 }] }),
    { numeroEngagement: '95921', libelle: 'PRJ-01001 - Data Analyst - B. LEROY', statusEngagement: '2', montantEngage: 21600, montantReception: 16200,
      montantFacture: 16200, isSolde: 'true', dateSolde: daysAgo(25), dateEngagement: daysAgo(130), dateValidation: daysAgo(128), dateReception: daysAgo(40), receptionBy: 'jdoe',
      vdocInvoices: [{ number: 'INV-2026-0017', date: daysAgo(38), amount: 16200, paid: daysAgo(8) }],
      lines: [{ libelle: 'Data Analyst - days', quantite: 30, prixUnitaire: 720, montantHT: 21600 }] },
    received({ numeroEngagement: '95874', libelle: 'Backup service - first year', montantEngage: 36000, montantFacture: 36000, ...FABRIKAM, isSolde: 'true',
      dateEngagement: lastYear(2, 10), dateValidation: lastYear(2, 12), dateReception: lastYear(12, 18), dateSolde: lastYear(12, 30),
      lines: [{ libelle: 'Backup operations - days', quantite: 45, prixUnitaire: 800, montantHT: 36000, dateRealisation: lastYear(12, 18) }] }),
    received({ numeroEngagement: '95862', libelle: 'Penetration test - intranet', montantEngage: 8400, montantFacture: 8400, ...CONTOSO,
      dateEngagement: lastYear(5, 6), dateValidation: lastYear(5, 7), dateReception: lastYear(7, 25), lines: [{ libelle: 'Penetration test - days', quantite: 6, prixUnitaire: 1400, montantHT: 8400, dateRealisation: lastYear(7, 25) }] }),
    { numeroEngagement: '95851', libelle: 'PRJ-00987 - Cloud migration support', statusEngagement: '2', montantEngage: 28800, montantReception: 25200,
      montantFacture: 25200, raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI', fkFournisseur: 'SUP-TEST-4', isSolde: 'true',
      dateEngagement: lastYear(3, 3), dateValidation: lastYear(3, 5), dateReception: lastYear(10, 30), receptionBy: 'jdoe', dateSolde: lastYear(11, 16),
      lines: [{ libelle: 'Cloud migration - days', quantite: 40, prixUnitaire: 720, montantHT: 28800, dateRealisation: lastYear(10, 30) }] },
    // Marked received by Talentia (status 3) with less received than ordered, and less invoiced than received (1.72): shown
    // "Marked received · 90%", held back by PO Boost while an invoice is missing.
    { numeroEngagement: '95942', libelle: 'PRJ-01003 - Security operations support', statusEngagement: '3', valueSatut: 'Réceptionné', montantEngage: 26000,
      montantReception: 23400, montantFacture: 20800, nombreFacture: '1', isBloque: 'true', ...CONTOSO, dateEngagement: daysAgo(150), dateValidation: daysAgo(148),
      dateReception: daysAgo(20), receptionBy: 'jdoe', lines: [{ libelle: 'Security operations - days', quantite: 26, prixUnitaire: 1000, montantHT: 26000, quantiteReceptionne: 23.4, montantReceptionne: 23400 }],
      receipts: [{ amount: 20800, date: daysAgo(60), by: 'jdoe' }, { amount: 2600, date: daysAgo(20), by: 'jdoe' }],
      invoices: [{ number: 'INV-2026-0042', date: daysAgo(40), amount: 20800, receipt: 1, link: null, paid: daysAgo(8) }] },
    // Two other companies the user may use (1.71): PO Boost lists them all. One label pasted with a tab (Talentia sends it
    // as it is); one PO in another currency than its company's.
    { numeroEngagement: '96410', fkSociete: '999002', libelle: 'Office move - project management', statusEngagement: '2', montantEngage: 18000, montantReception: 6300,
      raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI', fkFournisseur: 'SUP-TEST-4', dateEngagement: daysAgo(60), dateValidation: daysAgo(58),
      dateReception: lastMonth(27), receptionBy: 'jdoe', lines: [{ libelle: 'Project management - days', quantite: 20, prixUnitaire: 900, montantHT: 18000, montantReceptionne: 6300, quantiteReceptionne: 7 }] },
    { numeroEngagement: '96415', fkSociete: '999002', libelle: '•\tWorkshop catering - quarterly', statusEngagement: '8', montantEngage: 2400, ...FABRIKAM,
      lines: [{ libelle: 'Catering - quarters', quantite: 4, prixUnitaire: 600, montantHT: 2400 }] },
    { numeroEngagement: '96720', fkSociete: '999003', libelle: 'Cloud subscription - US region', statusEngagement: '2', montantEngage: 11000, montantReception: 2750,
      fkCodeDevise: 'USD', montantHTDevise: 12000, ...FABRIKAM, dateEngagement: daysAgo(45), dateValidation: daysAgo(44), dateReception: lastMonth(25), receptionBy: 'jdoe',
      vdocInvoices: [{ number: 'INV-US-0007', date: daysAgo(20), amount: 2750 }],
      lines: [{ libelle: 'Cloud subscription - months', quantite: 12, fkUniteOeuvre: 'M', prixUnitaire: 916.67, montantHT: 11000, montantReceptionne: 2750, quantiteReceptionne: 3 }] },
  ];
}

// Two POs with an owner text (1.66, lib/owner.js): one as PO Boost wrote it (verified: the PO is Jane ROE's), one edited by
// hand in Talentia afterward (its name changed: not verified, ignored for the owner). Signed for `company` (the demo
// POs' own, lib/demo/data.js COMPANIES[0]); added to `orders` (demoOrders') in place.
export async function withDemoOwners(orders, { company, now = new Date() } = {}) {
  const daysAgo = (n) => todayIso(new Date(now.getTime() - n * 86400000));
  const add = async (number, owner, edit = (text) => text) => {
    const order = orders.find((o) => o.numeroEngagement === number);
    if (!order) return;
    const { title, text } = await ownerText({ company, number }, owner);
    order.texts = [...(order.texts || []), { name: title, text: edit(text), from: owner.on, at: now.getTime() - 20 * 86400000 }];
  };
  await add('95946', { login: 'jroe', name: 'Jane ROE', by: { login: 'jdoe', name: 'John DOE' }, on: daysAgo(20) });
  await add('95970', { login: 'mpoe', name: 'Max POE', by: { login: 'jdoe', name: 'John DOE' }, on: daysAgo(20) }, (text) => text.replace('Max POE', 'Maxime POE'));
  return orders;
}

// The demo service's receipt plan (1.69, 1.74: lib/companion-plan.js, docs/companion.md) for this month, as a service
// would send it, for the demo's own POs (`orders`: lib/demo/talentia.js state.orders, their lines' ids), one item for each
// state its review shows: ready (two, in two companies), to check (a receipt already this month), blocked (more than is
// left, received since the plan was made, another unit), waiting for approval, needing attention, and a PO the demo's
// lists do not show. Made up; closes on the month's last day.
export function demoPlan(orders, now = new Date()) {
  const today = todayIso(now);
  const month = today.slice(0, 7);
  const last = todayIso(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  const received = (l) => Math.round(((Number(l.montantReceptionne) || 0) / (Number(l.prixUnitaire) || 1)) * 10000) / 10000;
  const item = (ref, number, fields) => {
    const o = orders.find((x) => x.raw.numeroEngagement === number);
    const l = o?.lines?.[0];
    if (!o || !l) return null;
    return {
      ref, revision: 1, company: String(o.raw.fkSociete || '999001'), poNumber: number, lineId: String(l.id), poLabel: String(o.raw.libelle || ''),
      lineLabel: String(l.libelle || ''), unit: 'day', lineReceivedAtPlan: received(l), ...fields,
    };
  };
  const items = [
    item('rp_demo_1', '90100', { status: 'approved', quantity: 8, components: { approvedThisMonth: 8, carriedOver: 0, advanceUsed: 0 }, people: [{ ref: 'p_demo_1', name: 'Alex MARTIN' }], approvedAt: `${today}T08:00:00Z` }),
    item('rp_demo_6', '96410', { status: 'approved', quantity: 4.5, people: [{ ref: 'p_demo_6', name: 'Sam LEE' }] }),
    item('rp_demo_7', '95975', { status: 'approved', quantity: 2, people: [{ ref: 'p_demo_7', name: 'Kim PETIT' }] }),
    item('rp_demo_2', '95983', { status: 'approved', quantity: 9, people: [{ ref: 'p_demo_2', name: 'Lou DURAND' }] }),
    item('rp_demo_8', '95929', { status: 'approved', quantity: 3, people: [{ ref: 'p_demo_8', name: 'Ali BERNARD' }] }),
    item('rp_demo_9', '96720', { status: 'approved', quantity: 1 }),
    item('rp_demo_3', '95970', { status: 'confirmed', quantity: 6, waitingFor: 'approval', people: [{ ref: 'p_demo_3' }] }),
    item('rp_demo_4', '95929', { status: 'needs_attention', reason: 'amendment_pending', quantity: null, lineId: null }),
    { ref: 'rp_demo_5', revision: 1, status: 'approved', company: '999001', poNumber: '95990', lineId: '90009990', unit: 'day', quantity: 4, lineReceivedAtPlan: 0 },
  ].filter(Boolean);
  // Received since the plan was made: 2 days more than the plan knew.
  const stale = items.find((it) => it.ref === 'rp_demo_8');
  if (stale) stale.lineReceivedAtPlan -= 2;
  return { schema: 'companion.receipt-plan', version: 1, month, generatedAt: `${today}T07:30:00Z`, closesOn: last, items };
}

// Linked POs (1.70, lib/po-links.js), written on both POs as PO Boost writes them: last year's backup service renewed,
// and a cloud migration replaced by two narrower POs. Signed for `company`; added to `orders` in place.
export async function withDemoLinks(orders, { company, now = new Date() } = {}) {
  const on = todayIso(new Date(now.getTime() - 25 * 86400000));
  const by = { login: 'jdoe', name: 'John DOE' };
  const ref = (number) => ({ company, number });
  const links = new Map();
  const add = (from, to) => {
    for (const [po, side, other] of [[from, 'next', to], [to, 'previous', from]]) {
      const l = links.get(po) || { previous: [], next: [] };
      l[side].push(ref(other));
      links.set(po, l);
    }
  };
  add('95874', '95970');
  add('95851', '95929');
  add('95851', '95946');
  for (const [number, l] of links) {
    const order = orders.find((o) => o.numeroEngagement === number);
    if (!order) continue;
    const { title, text } = await linksText(ref(number), { ...l, by, on });
    order.texts = [...(order.texts || []), { name: title, text, from: on, at: now.getTime() - 25 * 86400000 }];
  }
  return orders;
}

// Attributes on some POs (1.97, lib/po-attributes.js), written as PO Boost writes them, by several people: one with an
// attribute a colleague added (no organization has it), and one edited by hand in Talentia afterward (not verified). The
// others have none: their descriptions give suggestions. Signed for `company`; added to
// `orders` in place.
const TYPE = { key: 'purchase-type', kind: 'list', name: { en: 'Type of purchase', fr: 'Type d’achat' } };
const PERIOD = { key: 'period', kind: 'period', name: { en: 'Period covered', fr: 'Période couverte' } };
const TEAM = { key: 'team', kind: 'list', name: { en: 'Team', fr: 'Équipe' } };
const PROJECT = { key: 'project', kind: 'list', name: { en: 'Project', fr: 'Projet' } };
const RUN = { key: 'run-project', kind: 'list', name: { en: 'Run or project', fr: 'Run ou projet' } };
const CONTRACT = { key: 'contract', kind: 'text', name: { en: 'Contract reference', fr: 'Référence du contrat' } };
const COST = { key: 'x-cost-review', kind: 'yesno', name: { en: 'Cost review done', fr: 'Cost review done' } };
export async function withDemoAttributes(orders, { company, now = new Date() } = {}) {
  const on = todayIso(new Date(now.getTime() - 12 * 86400000));
  const y = now.getFullYear();
  const john = { login: 'jdoe', name: 'John DOE' };
  const jane = { login: 'jroe', name: 'Jane ROE' };
  const add = async (number, by, values, edit = (text) => text) => {
    const order = orders.find((o) => o.numeroEngagement === number);
    if (!order) return;
    const { texts } = await attributeTexts({ company, number }, { entries: values.map(([def, value]) => ({ ...def, value })), by, on });
    order.texts = [...(order.texts || []), ...texts.map(({ title, text }) => ({ name: title, text: edit(text), from: on, at: now.getTime() - 12 * 86400000 }))];
  };
  await add('90100', john, [[TYPE, 'Consulting'], [PERIOD, `${y} Sep - ${y + 1} Mar`], [TEAM, 'Team Alpha'], [PROJECT, 'PRJ-01001'], [RUN, 'Project']]);
  await add('95975', jane, [[TYPE, 'Licences'], [PERIOD, String(y + 1)], [TEAM, 'Team Beta'], [RUN, 'Run'], [CONTRACT, 'CT-1027']]);
  await add('95929', jane, [[TYPE, 'Consulting'], [PERIOD, `${y} H2`], [TEAM, 'Team Gamma'], [PROJECT, 'PRJ-00995; PRJ-01003'], [RUN, 'Project'], [COST, 'yes']]);
  await add('95946', john, [[TYPE, 'Consulting'], [PERIOD, `${y} Q4`], [TEAM, 'Team Gamma'], [PROJECT, 'PRJ-01003']]);
  await add('95977', john, [[TYPE, 'Managed service'], [PERIOD, `${y} Q4 - ${y + 1} Q1`], [TEAM, 'Team Beta'], [RUN, 'Run']]);
  await add('95970', john, [[TYPE, 'Managed service'], [PERIOD, String(y)], [TEAM, 'Team Alpha']], (text) => text.replace('Team Alpha', 'Team Delta'));
  return orders;
}
// What the user set on a PO still in approval: it waits in this browser until Talentia accepts texts for it.
export function demoWaiting({ company, origin = '', now = new Date() } = {}) {
  const changes = Object.fromEntries([[TYPE, 'Managed service'], [PERIOD, String(now.getFullYear() + 1)], [TEAM, 'Team Alpha']].map(([d, value]) => [d.key, { kind: d.kind, name: d.name, value }]));
  return withWaiting({}, { company, number: '95984' }, changes, { by: { login: 'jdoe', name: 'John DOE' }, origin, now: now.getTime() });
}

// Invoices of VDoc's table without a PO number (1.98), as of `now`.
export function demoLooseInvoices(now = new Date()) {
  const daysAgo = (n) => todayIso(new Date(now.getTime() - n * 86400000));
  return [{ piece: '690001', number: 'INV-2026-0060', supplier: 'FABRIKAM', date: daysAgo(33), amount: 480 }];
}

const CONTOSO = Object.freeze({ raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'SUP-TEST-2' });
const FABRIKAM = Object.freeze({ raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'SUP-TEST-3' });
// A PO received in full (status 3, Réceptionné): all of it received, the last time by the user.
const received = (spec) => ({ statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: spec.montantEngage, receptionBy: 'jdoe', ...spec });

const line = (item, label, quantity, unitPrice) => ({
  category: { code: 'HONORAIRE', label: 'Honoraires' }, subcategory: { code: 'HONO_IT', label: 'Honoraires IT' }, item: { code: item, label },
  description: label, quantity, unit: { code: 'J', label: 'Jour' }, unitPrice,
});
const template = (id, name, description, lines, ageDays) => ({
  id, name, createdAt: Date.now() - 86400000 * ageDays, draft: {
    id: `d_${id}`, company: '999001', supplier: { code: 'SUP-TEST-1', label: 'NORTHWIND IT' }, description,
    department: { code: 'TEST-ENTITY', label: 'TEST ENTITY SERVICES' }, nature: { code: 'AUTRE', label: 'Autre' }, realizationDate: '', headerNote: '', lines,
  },
});

// Templates the demo starts with (lib/store.js KEYS.templates).
export const DEMO_TEMPLATES = Object.freeze([
  template('t_data', 'Data Engineer (quarter)', 'Data Engineer - quarter', [line('TEST-CATEGORY', 'Prestations informatiques', 60, 720)], 9),
  template('t_soc', 'SOC monitoring (year)', 'SOC monitoring - year', [line('TEST-CATEGORY', 'Prestations informatiques', 12, 5300)], 8),
  template('t_pentest', 'Penetration test', 'Penetration test', [line('TEST-CATEGORY', 'Prestations informatiques', 7, 1400)], 7),
]);
