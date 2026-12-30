// VDoc's purchase order application as the organization names it (lib/org-config.js, 1.64): where its pages are, their
// titles and the states its workflow ends on. Set once as PO Boost starts (org.js); without it, VDoc is not used.
import { vdocOrdersPath, fold, MIN_STATE_LENGTH } from '../org-config.js';
import { setVdocLabels, vdocLabel } from './labels.js';

let current = null;

// VDoc could not be read: signed out, signed in as somebody else, unreachable, or showing something else.
export const VDOC_FAILED = Object.freeze(['signed_out', 'other_user', 'unavailable', 'error']);

export function setVdocSettings(vdoc) {
  current = vdoc ? Object.freeze({ ...vdoc }) : null;
  // The labels its pages are read by (1.81): the organization's, else the defaults.
  setVdocLabels(vdoc?.labels);
}
export const vdocSettings = () => current;

// Compared as people read them: accents, case and spacing aside.
export { fold };

export const vdocAppPath = () => vdocOrdersPath(current);
export const vdocListPath = () => (current ? `${vdocAppPath()}/index` : '');
export const vdocListBlock = () => current?.listBlock || '';
export const vdocTasksBlock = () => current?.tasksBlock || '';
export const vdocListTitle = () => current?.listTitle || '';
export const vdocTasksTitle = () => current?.tasksTitle || '';
export const vdocInvoices = () => current?.invoices || null;
// The PO e-mail to the supplier (1.101): { inVdocOnly?, translation?: { name, url }, templates?: [{ lang, message }] }.
export const vdocMailSettings = () => current?.mail || {};
// Where VDoc's link plugin:sys.process/edit-document/{id} lands; read directly so that a redirect means signed out.
export const vdocDocumentPath = (docId) => (current ? `${vdocAppPath()}/${current.process}/edit-document/${docId}` : '');

// The end of the purchase flow (sent to the supplier): its state is the organization's `sentState`, or starts with it
// followed by anything but a letter or digit ("Order email sent (copy)"). Not read again. Never a part of a word or a
// state shorter than a word (1.64.4: a `sentState` of "a" made every PO final).
export function isFinalVdocState(state) {
  const sent = fold(current?.sentState);
  if (sent.length < MIN_STATE_LENGTH) return false;
  const s = fold(state);
  return s === sent || (s.startsWith(sent) && !/[\p{L}\p{N}]/u.test(s[sent.length]));
}
// Every level approved, the requester's turn to send the PO to the supplier: the `approvedState`, or a state or step that
// names the e-mail (`mailWord`), or the e-mail step once opened (label `mail.waitingState`), until it is sent.
export const isMailVdocStage = ({ state, step } = {}) => !isFinalVdocState(state) && !!current
  && ((!!current.approvedState && fold(state) === fold(current.approvedState)) || (!!current.mailWord && fold(`${state || ''} ${step || ''}`).includes(fold(current.mailWord)))
    || fold(state) === fold(vdocLabel('mail.waitingState')));
// A decision of an order's history that is VDoc's own send action, by its exact name: "Do not send the e-mail" is not one.
export const isVdocSend = (decision) => !!fold(vdocLabel('mail.send')) && fold(decision) === fold(vdocLabel('mail.send'));
