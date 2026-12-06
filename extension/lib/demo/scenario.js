// The demo's purchase orders, approvals and templates (1.64): made up, dated from today. The store screenshots show the
// same ones (dev/scripts/store-assets.mjs). Plain data: no fixture needed to read it.
import { todayIso, dateFormat } from '../format.js';

// The purchase orders as Talentia and VDoc show them (lib/demo/talentia.js makeOrder), as of `now`.
export function demoOrders(now = new Date()) {
  const today = dateFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(now);
  const daysAgo = (n) => todayIso(new Date(now.getTime() - n * 86400000));
  // Within last month (1.64.1: its 30th, in a February, was in March).
  const lastMonth = (day) => todayIso(new Date(now.getFullYear(), now.getMonth() - 1, Math.min(day, new Date(now.getFullYear(), now.getMonth(), 0).getDate())));
  const thisMonth = (day) => todayIso(new Date(now.getFullYear(), now.getMonth(), Math.min(day, now.getDate())));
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
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY' },
    { numeroEngagement: '90100', libelle: 'PRJ-01001 - Data Engineer - A. MARTIN', statusEngagement: '2', montantEngage: 19440, montantReception: 7200,
      dateEngagement: daysAgo(80), dateValidation: daysAgo(78), dateReception: lastMonth(28), receptionBy: 'jdoe', montantFacture: '7200',
      texts: [{ name: 'Mission scope', text: 'Data platform migration, phase 2.\nWeekly status on Mondays.', from: daysAgo(78), at: now.getTime() - 78 * 86400000 }],
      lines: [{ libelle: 'Data Engineer - days', quantite: 27, prixUnitaire: 720, montantHT: 19440 }] },
    { numeroEngagement: '95975', libelle: 'Licences 2027 - collaboration suite', statusEngagement: '2', montantEngage: 12600, montantReception: 3150,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', dateEngagement: daysAgo(70), dateValidation: daysAgo(69), dateReception: thisMonth(3), receptionBy: 'jdoe',
      lines: [{ libelle: 'Collaboration suite - users', quantite: 12, prixUnitaire: 1050, montantHT: 12600 }] },
    { numeroEngagement: '95970', libelle: 'Run 2026 - Backup service', statusEngagement: '2', montantEngage: 40000, montantReception: 30000,
      raisonSocialeTiers: 'FABRIKAM', libelleTiersCourt: 'FABRIKAM', dateEngagement: daysAgo(300), dateValidation: daysAgo(298), dateReception: lastMonth(30), receptionBy: 'jdoe',
      lines: [{ libelle: 'Backup operations - days', quantite: 50, prixUnitaire: 800, montantHT: 40000 }] },
    { numeroEngagement: '95983', libelle: 'Penetration test - customer portal', statusEngagement: '2', montantEngage: 9800, montantReception: 0,
      raisonSocialeTiers: 'CONTOSO SECURITY', libelleTiersCourt: 'CONTOSO SECURITY', dateEngagement: daysAgo(40), dateValidation: daysAgo(38),
      lines: [{ libelle: 'Penetration test - days', quantite: 7, prixUnitaire: 1400, montantHT: 9800 }] },
  ];
}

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
