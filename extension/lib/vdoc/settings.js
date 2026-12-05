// VDoc's purchase order application as the organization names it (lib/org-config.js, 1.64): where its pages are, their
// titles and the states its workflow ends on. Set once as PO Boost starts (org.js); without it, VDoc is not used.
import { vdocOrdersPath } from '../org-config.js';

let current = null;

export function setVdocSettings(vdoc) {
  current = vdoc ? Object.freeze({ ...vdoc }) : null;
}
export const vdocSettings = () => current;

// Compared as people read them: accents, case and spacing aside.
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export const vdocAppPath = () => vdocOrdersPath(current);
export const vdocListPath = () => (current ? `${vdocAppPath()}/index` : '');
export const vdocListBlock = () => current?.listBlock || '';
export const vdocTasksBlock = () => current?.tasksBlock || '';
export const vdocListTitle = () => current?.listTitle || '';
export const vdocTasksTitle = () => current?.tasksTitle || '';
// Where VDoc's link plugin:sys.process/edit-document/{id} lands; read directly so that a redirect means signed out.
export const vdocDocumentPath = (docId) => (current ? `${vdocAppPath()}/${current.process}/edit-document/${docId}` : '');

// The end of the purchase flow (sent to the supplier): its state holds the organization's `sentState`. Not read again.
export const isFinalVdocState = (state) => !!current?.sentState && fold(state).includes(fold(current.sentState));
// Every level approved, the requester's turn to send the PO to the supplier: the `approvedState`, or a state or step that
// names the e-mail (`mailWord`), until it is sent.
export const isMailVdocStage = ({ state, step } = {}) => !isFinalVdocState(state) && !!current
  && ((!!current.approvedState && fold(state) === fold(current.approvedState)) || (!!current.mailWord && fold(`${state || ''} ${step || ''}`).includes(fold(current.mailWord))));
