// The demo's purchase orders, approvals and templates (1.64): made up, dated from today. The store screenshots show the
// same ones (dev/scripts/store-assets.mjs). Plain data: no fixture needed to read it.
import { todayIso, dateFormat } from '../format.js';
import { ownerText } from '../owner.js';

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
        budget: { global: [{ name: 'C90001 / P90000', budget: 500000, committed: 284000 }], categories: [{ name: '7) Honoraires', budget: 180000, committed: 112000 }] },
      } },
    { numeroEngagement: '95980', libelle: 'PRJ-01003 - Cloud security review', statusEngagement: '8', montantEngage: 21850,
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'F900105' },
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 7200,
      dateEngagement: daysAgo(80), dateValidation: daysAgo(78), dateReception: lastMonth(28), receptionBy: 'jdoe', montantFacture: '7200',
      texts: [{ name: 'Mission scope', text: 'Data platform migration, phase 2.\nWeekly status on Mondays.', from: daysAgo(78), at: now.getTime() - 78 * 86400000 }],
      lines: [{ libelle: 'Data Engineer - days', quantite: 27, prixUnitaire: 720, montantHT: 19440 }] },
    { numeroEngagement: '95975', libelle: 'Licences 2027 - collaboration suite', statusEngagement: '2', montantEngage: 12600, montantReception: 3150,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'F900106', dateEngagement: daysAgo(70), dateValidation: daysAgo(69), dateReception: thisMonth(3), receptionBy: 'jdoe',
      lines: [{ libelle: 'Collaboration suite - users', quantite: 12, prixUnitaire: 1050, montantHT: 12600 }] },
    { numeroEngagement: '95970', libelle: 'Run 2026 - Backup service', statusEngagement: '2', montantEngage: 40000, montantReception: 30000,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'F900106', dateEngagement: daysAgo(300), dateValidation: daysAgo(298), dateReception: lastMonth(30), receptionBy: 'jdoe',
      lines: [{ libelle: 'Backup operations - days', quantite: 50, prixUnitaire: 800, montantHT: 40000 }] },
    { numeroEngagement: '95983', libelle: 'Penetration test - customer portal', statusEngagement: '2', montantEngage: 9800, montantReception: 0,
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'F900105', dateEngagement: daysAgo(40), dateValidation: daysAgo(38),
      lines: [{ libelle: 'Penetration test - days', quantite: 7, prixUnitaire: 1400, montantHT: 9800 }] },
    // Dormant (1.66): approved, money left, nothing received for over four months.
    { numeroEngagement: '95929', libelle: 'PRJ-00995 - Network redesign - phase 2', statusEngagement: '2', montantEngage: 16800, montantReception: 4200,
      raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI', fkFournisseur: 'F900101', dateEngagement: daysAgo(160), dateValidation: daysAgo(158),
      dateReception: daysAgo(130), receptionBy: 'jdoe', lines: [{ libelle: 'Network redesign - days', quantite: 24, prixUnitaire: 700, montantHT: 16800 }] },
    // Received in full (status 3) and closed (isSolde) POs, this year and last (1.65): Talentia's "Tous" list shows them.
    received({ numeroEngagement: '95946', libelle: 'PRJ-01003 - Firewall audit', montantEngage: 14500, montantFacture: 14500, ...CONTOSO,
      dateEngagement: daysAgo(100), dateValidation: daysAgo(98), dateReception: daysAgo(30), lines: [{ libelle: 'Firewall audit - days', quantite: 10, prixUnitaire: 1450, montantHT: 14500 }] }),
    received({ numeroEngagement: '95938', libelle: 'Licences - design tools', montantEngage: 6200, montantFacture: 6200, ...FABRIKAM, isSolde: 'true', dateSolde: daysAgo(15),
      dateEngagement: daysAgo(90), dateValidation: daysAgo(89), dateReception: daysAgo(50), lines: [{ libelle: 'Design tools - users', quantite: 8, prixUnitaire: 775, montantHT: 6200 }] }),
    { numeroEngagement: '95921', libelle: 'PRJ-01001 - Data Analyst - B. LEROY', statusEngagement: '2', montantEngage: 21600, montantReception: 16200,
      montantFacture: 16200, isSolde: 'true', dateSolde: daysAgo(25), dateEngagement: daysAgo(130), dateValidation: daysAgo(128), dateReception: daysAgo(40), receptionBy: 'jdoe',
      lines: [{ libelle: 'Data Analyst - days', quantite: 30, prixUnitaire: 720, montantHT: 21600 }] },
    received({ numeroEngagement: '95874', libelle: 'Backup service - first year', montantEngage: 36000, montantFacture: 36000, ...FABRIKAM, isSolde: 'true',
      dateEngagement: lastYear(2, 10), dateValidation: lastYear(2, 12), dateReception: lastYear(12, 18), dateSolde: lastYear(12, 30),
      lines: [{ libelle: 'Backup operations - days', quantite: 45, prixUnitaire: 800, montantHT: 36000 }] }),
    received({ numeroEngagement: '95862', libelle: 'Penetration test - intranet', montantEngage: 8400, montantFacture: 8400, ...CONTOSO,
      dateEngagement: lastYear(5, 6), dateValidation: lastYear(5, 7), dateReception: lastYear(7, 25), lines: [{ libelle: 'Penetration test - days', quantite: 6, prixUnitaire: 1400, montantHT: 8400 }] }),
    { numeroEngagement: '95851', libelle: 'PRJ-00987 - Cloud migration support', statusEngagement: '2', montantEngage: 28800, montantReception: 25200,
      montantFacture: 25200, raisonSocialeTiers: 'ADATUM CONSULTING', libelleTiersCourt: 'ADATUM CONSULTI', fkFournisseur: 'F900101', isSolde: 'true',
      dateEngagement: lastYear(3, 3), dateValidation: lastYear(3, 5), dateReception: lastYear(10, 30), receptionBy: 'jdoe', dateSolde: lastYear(11, 16),
      lines: [{ libelle: 'Cloud migration - days', quantite: 40, prixUnitaire: 720, montantHT: 28800 }] },
  ];
}

// Two POs with an owner text (1.66, lib/owner.js): one as PO Boost wrote it (verified: the PO is Jane ROE's), one edited by
// hand in Talentia afterwards (its name changed: not verified, ignored for the owner). Signed for `company` (the demo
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

const CONTOSO = Object.freeze({ raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', fkFournisseur: 'F900105' });
const FABRIKAM = Object.freeze({ raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', fkFournisseur: 'F900106' });
// A PO received in full (status 3, Réceptionné): all of it received, the last time by the user.
const received = (spec) => ({ statusEngagement: '3', valueSatut: 'Réceptionné', montantReception: spec.montantEngage, receptionBy: 'jdoe', ...spec });

const line = (item, label, quantity, unitPrice) => ({
  category: { code: 'HONORAIRE', label: 'Honoraires' }, subcategory: { code: 'HONO_IT', label: 'Honoraires IT' }, item: { code: item, label },
  description: label, quantity, unit: { code: 'J', label: 'Jour' }, unitPrice,
});
const template = (id, name, description, lines, ageDays) => ({
  id, name, createdAt: Date.now() - 86400000 * ageDays, draft: {
    id: `d_${id}`, company: '100001', supplier: { code: 'F900607', label: 'NORTHWIND IT' }, description,
    department: { code: 'IT_DIGITAL', label: 'IT DIGITAL SERVICES' }, nature: { code: 'AUTRE', label: 'Autre' }, realizationDate: '', headerNote: '', lines,
  },
});

// Templates the demo starts with (lib/store.js KEYS.templates).
export const DEMO_TEMPLATES = Object.freeze([
  template('t_data', 'Data Engineer (quarter)', 'Data Engineer - quarter', [line('HONORAIREINFORMATIQUE', 'Prestations informatiques', 60, 720)], 9),
  template('t_soc', 'SOC monitoring (year)', 'SOC monitoring - year', [line('HONORAIREINFORMATIQUE', 'Prestations informatiques', 12, 5300)], 8),
  template('t_pentest', 'Penetration test', 'Penetration test', [line('HONORAIREINFORMATIQUE', 'Prestations informatiques', 7, 1400)], 7),
]);
