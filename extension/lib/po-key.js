// A PO's key in what PO Boost keeps (1.64.1): "company|PO number", for favorites and tags, periods, receipt months, notes,
// units, day rates, renewals hidden, locks and the ledger; built, checked and split the same everywhere, byte for byte as
// earlier versions wrote it. The company: Talentia's code (letters, digits, "_", "." and "-", 20 at most; empty when a
// PO's row does not say it); the number: 1 to 12 digits.
const KEY = /^[A-Za-z0-9_.-]{0,20}\|\d{1,12}$/;

export const poKey = (company, number) => `${company || ''}|${number || ''}`;
export const orderKey = (order) => poKey(order?.company, order?.number);

export const isPoKey = (key) => KEY.test(String(key));

// "100001|90001" → ['100001', '90001'], or null for a key that is not a PO's.
export function parsePoKey(key) {
  if (!isPoKey(key)) return null;
  const s = String(key);
  const i = s.lastIndexOf('|');
  return [s.slice(0, i), s.slice(i + 1)];
}

// Whether PO `key` is to be kept once Talentia's lists of a company, read in full, showed `orders`: listed there, or
// another company's (`company`: the lists', with their rows' own; several read together: their codes joined by ",",
// 1.71). Reading one company's lists never forgets another's POs.
export function stillListed(orders, company = '') {
  const list = Array.isArray(orders) ? orders : [];
  const listed = new Set(list.map(orderKey));
  const companies = new Set([...String(company || '').split(',').filter(Boolean), ...list.map((o) => String(o?.company || ''))]);
  return (key) => listed.has(key) || !companies.has(parsePoKey(key)?.[0] ?? '');
}
