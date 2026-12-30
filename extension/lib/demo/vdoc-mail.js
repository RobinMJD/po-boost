// The e-mail step of a purchase order in the test copy of VDoc (1.101), as observed: opened by "Préparation du mail
// Commande" (or shown directly once it was), a supplier contact whose choice writes the message, and "Envoyer le mail",
// answered with the same redirect whether VDoc sent the e-mail or not. Every value made up.
// A scenario order may give `vdocMail` ({ contacts: { key: entry }, subject, message }) over the defaults.
// Scenario `vdocMail`: 'not_sent' (the send answers and nothing is sent), 'lost' (sent, the answer never arrives),
// 'dropped' (nothing sent, no answer), 'expired' (the send meets VDoc's sign-in), 'refused' (no contact is kept).
import { escapeHtml } from './fixtures.js';

export const MAIL_WAITING_STATE = 'Commande en attente d\'envoi par mail';
export const MOCK_CONTACTS = Object.freeze({
  1: 'Sales team / sales@supplier.example.com',
  2: 'Marie TEST; Paul TEST / marie.test@supplier.example.com;paul.test@supplier.example.com',
  3: ' / ',
  4: 'Sales  team / sales@supplier.example.com',
  5: 'Orders desk / orders@supplier.example.com',
});

const mailNid = (order) => `9${order.docId}`;
export const mailOrderOf = (orders, nid) => orders.find((o) => mailNid(o) === nid) || null;
const WIDGETS = { text: 'VDP10_text', key: 'VDP10_key', subject: 'VDP11', message: 'VDP12', order: 'VDP13', quotes: 'VDP14' };

const contactsOf = (order) => order.vdocMail?.contacts || MOCK_CONTACTS;
export const mailSubject = (order) => order.vdocMail?.subject || `Commande N° ${order.raw.numeroEngagement}`;
export const mailMessage = (order, user, key = '') => order.vdocMail?.messages?.[key] || order.vdocMail?.message
  || `Bonjour,\n\nVeuillez trouver ci-joint notre commande N° ${order.raw.numeroEngagement}.\nMerci d'en accuser réception.\n\nCordialement,\n${user}`;
const orderFile = (order) => `CDE_${order.raw.numeroEngagement}.pdf`;
const FILE_SIZE = 8192;
// The quotes widget's files: `vdocMail.quotes`, null for a widget VDoc's page sets up in no readable way.
const quoteFiles = (order) => (order.vdocMail?.quotes === undefined ? [{ fileName: 'Quote.pdf', size: FILE_SIZE }] : order.vdocMail.quotes);

const fire = (nid, tid, wid, label) => `<a href='javascript:vdpFireMessage("FRM_${nid}_${tid}","${wid}","1")' class="postaction">${label}</a>`;
const script = (code) => `<script type="text/javascript">${code}</script>`;
// A value inside a script, never ending it early.
const jsString = (s) => `'${String(s).replace(/[\\'<>\r\n]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}'`;

// The step's form, as the page or an answer to one of its posts holds it. `step`: 'prepare' or 'send'; `contact`: the
// key chosen in this session ('' for none), whose choice writes the message.
export function renderMailForm({ order, step, tid, contact = '', user }) {
  const nid = mailNid(order);
  const open = `<form name="FRM_${nid}_${tid}" action="/vdoc/navigation" method="post">`
    + Object.entries({ NID: nid, TID: tid, MODIFIED: 'false', SID: 'mock-sid', DEFAULTWID: '', DEFAULTWVALUE: '' })
      .map(([name, value]) => `<input type="hidden" name="${name}" value="${value}">`).join('');
  if (step === 'prepare') return `${open}${fire(nid, tid, `WID_P_${tid}`, 'Préparation du mail Commande')}</form>`;
  const contacts = contactsOf(order);
  const chosen = Object.hasOwn(contacts, contact) ? contact : '';
  const entries = Object.entries(contacts).map(([key, raw]) => `${jsString(key)}:${jsString(raw)}`).join(',');
  const e = escapeHtml;
  // The order's other documents, only shown: they do not go with the e-mail.
  const shown = (label, name) => `<label>${label}</label><div class="vui-file-upload-readonly"><a href="javascript:void(0)" class="postaction">${e(name)} (8,0 Ko)</a></div>`;
  return `${open}
${shown('Bon de commande', 'Order-copy.pdf')}
${shown('Documents annexes', 'Internal-note.pdf')}
<div data-vdp-sysname="CONTACT_FOU" class="widget"><input type="text" name="${WIDGETS.text}" value="${e(chosen ? contacts[chosen] : '')}"><input type="hidden" name="${WIDGETS.key}" value="${e(chosen)}"></div>
${script(`vdpSimpleSelect('${WIDGETS.text}','${WIDGETS.key}',0,0,{${entries}},false);`)}
<input type="text" name="${WIDGETS.subject}" data-vdp-sysname="Objet_email" value="${e(mailSubject(order))}">
<textarea name="${WIDGETS.message}" data-vdp-sysname="Message_email">
${e(chosen ? mailMessage(order, user, chosen) : '')}</textarea>
<label for="${WIDGETS.order}">Commande</label><div class="widget vui-file-upload" id="${WIDGETS.order}"></div>
<label for="${WIDGETS.quotes}">Devis retenus</label><div class="widget vui-file-upload" id="${WIDGETS.quotes}"></div>
${script(`new FileInputComponent(${JSON.stringify({ widgetId: WIDGETS.order, files: [{ fileName: orderFile(order), size: FILE_SIZE }] })});`
    + (quoteFiles(order) ? `new FileInputComponent(${JSON.stringify({ widgetId: WIDGETS.quotes, files: quoteFiles(order) })});` : ''))}
${fire(nid, tid, `WID_S_${tid}`, 'Envoyer le mail')}</form>`;
}

// The e-mail of a sent order, as its page shows it: read-only.
export function renderMailSent(order, user) {
  const sent = order.vdocMail?.sent || { contact: contactsOf(order)[1] || '', subject: mailSubject(order), message: mailMessage(order, user) };
  const e = escapeHtml;
  const file = (label, name) => `<label>${label}</label><div class="vui-file-upload-readonly"><a href="javascript:void(0)" class="postaction">${e(name)} (8,0 Ko)</a></div>`;
  return `<div class="title">Contact fournisseur</div><div data-vdp-sysname="CONTACT_FOU" class="readonly-field">${e(sent.contact)}</div>
<div class="title">Objet</div><div data-vdp-sysname="Objet_email" class="readonly-field">${e(sent.subject)}</div>
<div class="title">Message</div><div data-vdp-sysname="Message_email" class="readonly-field">${e(sent.message).replace(/\r\n?|\n/g, '<br>')}</div>
${file('Commande', orderFile(order))}${file('Devis retenus', 'Quote.pdf')}`;
}

export const mailContactNames = WIDGETS;
export const mailContactKey = (order, key, raw) => (Object.hasOwn(contactsOf(order), key) && contactsOf(order)[key] === String(raw).replace(/\r\n/g, '\n') ? key : '');
