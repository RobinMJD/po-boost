// Links to a supplier's or a department's page (1.66), from any list, PO page or Finance page:
//   entityLink(ctx, { kind: 'supplier' | 'department', code, label, company }) → an <a> opening the page (plain text when
//   the page is turned off or there is no code);
//   entityHref(kind, code, company) → its address (#supplier?code=…&company=…, #department?code=…).
// Opened from a dialog (a PO's details), the dialogs close first; a dialog that cannot close yet (a receipt being sent)
// keeps the user where they are.
import { h } from './dom.js';
import { t } from '../lib/i18n.js';
import { hrefOf, pageOn } from '../lib/features.js';

export const ENTITY_KINDS = Object.freeze(['supplier', 'department']);
const PAGE = Object.freeze({ supplier: 'supplier', department: 'department' });

export function entityHref(kind, code, company = '') {
  if (!PAGE[kind] || !String(code ?? '').trim()) return '';
  return hrefOf(PAGE[kind], { code: String(code).trim(), company: company ? String(company) : null });
}

// Whether the page of `kind` shows (Settings may turn it off; the simplified view has none).
export const entityOn = (ctx, kind) => !!PAGE[kind] && pageOn(ctx?.settings, PAGE[kind]);

// Closes the dialogs open, the top one first: false when one cannot close now.
function closeDialogs() {
  const closers = [...document.querySelectorAll('.modal-backdrop > .modal > .modal-head [data-testid="modal-close"]')].reverse();
  for (const btn of closers) {
    if (btn.disabled) return false;
    btn.click();
  }
  return true;
}

export function entityLink(ctx, { kind, code, label, company = '', cls = '' } = {}) {
  const name = String(label || code || '').trim();
  const href = entityOn(ctx, kind) ? entityHref(kind, code, company || ctx?.service?.company || '') : '';
  if (!href) return h('span', { class: cls || null }, name || '—');
  return h('a', {
    href, class: `entity-link ${cls}`.trim(), 'data-testid': 'entity-link', 'data-kind': kind, 'data-code': String(code).trim(),
    title: t(kind === 'supplier' ? 'ent.openSupplier' : 'ent.openDepartment', { name }),
    onclick: (e) => {
      // A new tab or window (Ctrl, Cmd, Shift, middle click) is the browser's.
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.stopPropagation();
      if (!e.currentTarget.closest('.modal')) return;
      if (!closeDialogs()) e.preventDefault();
    },
  }, name || String(code));
}
