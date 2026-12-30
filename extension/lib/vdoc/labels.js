// The labels PO Boost reads VDoc's purchase order pages by (1.81): their column names, field labels and section titles,
// as a VDoc purchase order application was observed to write them. Each is only a default: the organization's settings
// may name any of them otherwise (`vdoc.labels`, lib/org-config.js), as its own VDoc forms write them. No imports, so
// that the settings' checks and the page readers share it.
export const VDOC_LABELS = Object.freeze({
  // The orders list's columns (their data-vdp-th names).
  'list.poNumber': 'N° de commande',
  'list.company': 'Société',
  'list.nature': 'Type_Demande',
  'list.service': 'Service',
  'list.creator': 'Créateur de la commande',
  'list.directReport': 'Direct Report',
  'list.costCenter': 'Cost Center',
  'list.project': 'Projet',
  'list.supplier': 'Fournisseur',
  'list.amountEur': 'Montant HT Commandé en EUR',
  'list.amount': 'Montant HT Commandé',
  'list.currency': 'Devise',
  'list.date': 'Date Commande',
  'list.state': 'Etat',
  'list.waitingFor': 'Intervenants en attente',
  'list.approver1': 'Valideur N1',
  'list.approver2': 'Valideur N2',
  'list.approver3': 'Valideur N3',
  'list.pdf': 'Image',
  // The list's group of every order (1.100).
  'list.all': 'Tous',
  // The tasks list's columns.
  'tasks.poNumber': 'N° de commande',
  'tasks.order': 'No de Commande',
  'tasks.title': 'Titre',
  'tasks.step': 'Etape à traiter',
  'tasks.assignee': 'A traiter par',
  'tasks.since': 'A traiter depuis',
  // A title that names a PO by its number: "<words> <number>" ("Commande No 95223 du …").
  'title.order': 'Commande No',
  // An order's document: its sections and its fields' labels.
  'doc.details': 'Détail de la commande',
  'doc.poNumber': 'N° de commande',
  'doc.state': 'Etat du document',
  'doc.company': 'Société',
  'doc.amountEur': 'Montant de la commande EUR',
  'doc.nature': 'Nature',
  'doc.service': 'Service',
  'doc.supplier': 'Fournisseur',
  'doc.creator': 'Créateur de la commande',
  'doc.deliveryAddress': 'Adresse de livraison',
  'doc.date': 'Date de la commande',
  'doc.supplierEmail': 'Email fournisseur',
  'doc.approver': 'Valideur Niveau',
  'doc.approverComments': 'Commentaires Valideur Niveau',
  'doc.lines': 'Détail des lignes de commande',
  'doc.annexes': 'Documents Annexes',
  'doc.budgetGlobal': 'Budget Global',
  'doc.budgetCategories': 'Avancement budgétaire par catégorie',
  // The budget tables' columns: by default, a column named "Budget", and those whose names hold "Committed", "used"
  // (any case) and "Available"; once the settings name one, the column of exactly that name (accents, case aside).
  'budget.budget': 'Budget',
  'budget.committed': 'Committed',
  'budget.used': 'used',
  'budget.available': 'Available',
  // Sending the order to the supplier (1.101): the state between the two actions, the two actions, and the names
  // (data-vdp-sysname) of the e-mail's fields.
  'mail.waitingState': 'Commande en attente d\'envoi par mail',
  'mail.prepare': 'Préparation du mail Commande',
  'mail.send': 'Envoyer le mail',
  'mail.contactField': 'CONTACT_FOU',
  'mail.subjectField': 'Objet_email',
  'mail.messageField': 'Message_email',
});

// Longest label the settings may give.
export const MAX_VDOC_LABEL = 120;

let overrides = Object.freeze({});
// The organization's labels (lib/vdoc/settings.js setVdocSettings): only the known keys, each a non-empty text.
export function setVdocLabels(labels) {
  const kept = {};
  for (const key of Object.keys(VDOC_LABELS)) {
    const v = labels && Object.hasOwn(labels, key) ? labels[key] : null;
    if (typeof v === 'string' && v.trim()) kept[key] = v.trim();
  }
  overrides = Object.freeze(kept);
}
// A label as the organization's VDoc writes it, else its default.
export const vdocLabel = (key) => overrides[key] || VDOC_LABELS[key] || '';
export const vdocLabelGiven = (key) => Object.hasOwn(overrides, key);
