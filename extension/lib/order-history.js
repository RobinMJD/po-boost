// A PO's history as Talentia's "Révision" page lists it (1.51, observed 2026-11-30): the PO
// (CMD), each of its receipts (RECEP: numbered from 1, its day and amount) and, under each one, the invoices matched to it
// (FACT: its accounting document's number, day and amount, and whether it has files). A receipt cancelled in Talentia
// does not show there (said by the user). Talentia's lists give only the latest receipt.
// An invoice's file may not be in Talentia: its attachment can be a link to the service the invoice was captured in (an
// invoice capture service; Talentia's download of it is then an empty archive). Pure functions.
import { isoDay } from './days.js';

const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const yes = (v) => v === true || v === 'true';

// `rows`: Talentia's list of the page (lib/talentia/parse.js tsweListRows). `order`: the PO it was read for. Returns
// { receipts: [{ n, day, amount, invoiced, invoices }], invoices (all of them, by day), received, invoiced, consistent
// (the receipts add up to what Talentia's list says is received) }, or null when the list is not this PO's or not
// understood (nothing of it is then shown).
// Each invoice: { id, number, day, amount, piece (its accounting document's id), files (Talentia says it has some), receipt }.
export function historyOf(rows, order) {
  if (!Array.isArray(rows) || !order) return null;
  const heads = rows.filter((r) => r?.niveau === 'CMD');
  if (heads.length !== 1 || String(heads[0].identifier) !== String(order.number) || String(heads[0].id) !== String(order.id)) return null;
  const receipts = [];
  const invoices = new Map();
  for (const r of rows) {
    if (r?.niveau === 'RECEP') {
      const n = Number(r.identifier);
      const day = isoDay(r.date);
      const amount = money(r.montant2);
      if (!Number.isInteger(n) || n < 1 || !day || amount == null || receipts.some((x) => x.n === n)) return null;
      const links = Array.isArray(r.nextItemRevisions) ? r.nextItemRevisions : [];
      receipts.push({ n, day, amount, invoiced: money(r.montant3) ?? 0, invoiceIds: links.filter((x) => x?.niveau === 'FACT').map((x) => String(x.id)) });
    } else if (r?.niveau === 'FACT') {
      const id = String(r.id ?? '');
      const piece = String(r.idPiece ?? '');
      const day = isoDay(r.date);
      const amount = money(r.montant3);
      if (!/^\d{1,12}$/.test(id) || !/^\d{1,12}$/.test(piece) || !/^[A-Za-z0-9_-]{1,30}$/.test(String(r.identifier ?? '')) || !day || amount == null) return null;
      invoices.set(id, { id, number: String(r.identifier), day, amount, piece, files: yes(r.pieceJointe), receipt: null });
    } else if (r?.niveau !== 'CMD') return null;
  }
  receipts.sort((a, b) => a.n - b.n);
  for (const r of receipts) {
    r.invoices = r.invoiceIds.map((id) => invoices.get(id)).filter(Boolean);
    for (const inv of r.invoices) inv.receipt = r.n;
    delete r.invoiceIds;
  }
  const received = money(receipts.reduce((s, r) => s + r.amount, 0));
  return {
    receipts,
    invoices: [...invoices.values()].sort((a, b) => (a.day === b.day ? a.number.localeCompare(b.number) : a.day < b.day ? -1 : 1)),
    received,
    invoiced: money([...invoices.values()].reduce((s, i) => s + i.amount, 0)),
    consistent: Math.abs(received - (Number(order.received) || 0)) < 0.01,
  };
}

// An invoice's link as Talentia holds it in place of the file, to the service the invoice was captured in (1.81: only the
// services the organization's settings name, `invoiceLinks`, lib/org-config.js; none built in). { url, name } to open, or
// null for anything else: another site, another page of the service than a document under its path, http, a query, a
// fragment, credentials, a port.
const DOCUMENT_RE = /^[A-Za-z0-9._~+=-]{1,1000}$/;
let INVOICE_LINKS = Object.freeze([]);
export function setInvoiceLinks(list) {
  INVOICE_LINKS = Object.freeze(Array.isArray(list) ? [...list] : []);
}
export const invoiceLinkServices = () => INVOICE_LINKS;
// `*.example.com`: any name under example.com, never example.com itself.
const hostFits = (pattern, host) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1 : host === pattern);
export function invoiceLink(text, links = INVOICE_LINKS) {
  let u;
  try {
    u = new URL(String(text ?? ''));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || /[?#]/.test(u.href)) return null;
  for (const l of links) {
    if (!l?.hosts?.some((p) => hostFits(p, u.hostname)) || !u.pathname.startsWith(l.pathPrefix)) continue;
    const rest = u.pathname.slice(l.pathPrefix.length);
    if (DOCUMENT_RE.test(rest) && !/^\.+$/.test(rest)) return { url: u.href, name: l.name };
  }
  return null;
}
