// What PO Boost's popup on a service's tab says (1.76, popup.js), without UI: whom it greets, and its one main action from
// the page's context and the scoped plan PO Boost read: a person's validated days, a PO's, the whole list's, or a calm
// note when there is nothing to receive (none at all for a page whose context is `none`).

// The name to greet with: the manifest's first name, else its name (the tracker's own words, plain text).
export const firstNameOf = (user) => user?.firstName || user?.name || '';

const round = (n) => Math.round(n * 100) / 100;

// A plan's counts for the popup (`plan`: lib/companion-plan.js parsePlan's): the approved items' days, lines and POs,
// those waiting for validation, and (1.76) what was received of what was validated, when the service says it.
export function planCounts(plan) {
  const items = plan?.items || [];
  const approved = items.filter((it) => it.status === 'approved');
  const days = round(approved.filter((it) => it.unit === 'day').reduce((s, it) => s + (Number(it.quantity) || 0), 0));
  const pos = [...new Set(approved.map((it) => it.poNumber))];
  const withOf = items.filter((it) => it.validated != null && it.received != null);
  return {
    days, lines: approved.length, pos, waiting: items.filter((it) => it.status === 'confirmed').length, attention: items.filter((it) => it.status === 'needs_attention').length,
    others: approved.length - approved.filter((it) => it.unit === 'day').length,
    validated: withOf.length ? round(withOf.reduce((s, it) => s + it.validated, 0)) : null,
    received: withOf.length ? round(withOf.reduce((s, it) => s + it.received, 0)) : null,
  };
}

// The popup's main action: { kind: 'none' } (no button: a page where the user receives nothing), { kind: 'nothing',
// waiting, attention } (a calm note), or { kind: 'person' | 'po' | 'list', days, lines, pos, name?, po?, received?,
// validated? } (one button). `context`: the page's (lib/service-protocol.js contextOf); `counts`: planCounts of the plan
// read for its scope; `notFound`: the service said there is nothing the user may receive there.
export function mainAction(context, counts, { notFound = false } = {}) {
  if (!context || context.kind === 'none') return { kind: 'none' };
  if (notFound) return { kind: 'nothing', here: true };
  if (!counts || !counts.lines) return { kind: 'nothing', waiting: counts?.waiting || 0, attention: counts?.attention || 0 };
  const base = { days: counts.days, lines: counts.lines, pos: counts.pos };
  if (context.kind === 'person') return { kind: 'person', ...base, name: context.personName };
  if (context.kind === 'po') return { kind: 'po', ...base, po: context.po, ...(context.line ? { line: context.line } : {}), received: counts.received, validated: counts.validated };
  return { kind: 'list', ...base };
}

// ---------------------------------------------------------------- never stuck (1.77)

const PO_RE = /^\d{1,12}$/;
const COMPANY_RE = /^[A-Za-z0-9_-]{1,20}$/;
const plainName = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

// Where "Receive in Talentia anyway…" goes when the service says there is nothing to receive on a person's or a PO's page
// (its own error, perhaps: nobody stays stuck): a PO, its Receive open ({ po, company? }); a person, To receive found by
// their name ({ who }), or, the page naming their POs (`context.pos`, tracker 0.33.0), that PO's Receive (one) or those
// POs only ({ who, pos }). Null for any other context. Nothing is sent to the service.
export function anywayRoute(context) {
  if (context?.kind === 'po' && PO_RE.test(String(context.po ?? ''))) {
    return { po: String(context.po), ...(COMPANY_RE.test(String(context.company ?? '')) ? { company: String(context.company) } : {}) };
  }
  if (context?.kind !== 'person') return null;
  const who = plainName(context.personName);
  const pos = Array.isArray(context.pos) ? context.pos : [];
  if (pos.length === 1) return { po: pos[0].po, ...(pos[0].company ? { company: pos[0].company } : {}) };
  if (pos.length > 1) return { who, pos };
  return who ? { who } : null;
}

// PO Boost's page for that route (its address' fragment), every part checked; '' when not one.
export function anywayHash(route) {
  if (!route || typeof route !== 'object') return '';
  const q = new URLSearchParams({ stage: 'active' });
  if (route.po != null) {
    if (!PO_RE.test(String(route.po)) || (route.company != null && !COMPANY_RE.test(String(route.company)))) return '';
    q.set('po', String(route.po));
    if (route.company != null) q.set('company', String(route.company));
    q.set('receive', '1');
    return `#orders?${q}`;
  }
  const who = plainName(route.who);
  if (!who) return '';
  q.set('who', who);
  const pos = (Array.isArray(route.pos) ? route.pos : []).filter((p) => PO_RE.test(String(p?.po ?? '')) && (p.company == null || COMPANY_RE.test(String(p.company)))).slice(0, 10);
  if (pos.length) q.set('pos', pos.map((p) => `${p.company || ''}:${p.po}`).join(','));
  return `#orders?${q}`;
}

// The POs a route's `pos` names (`company:po`, comma-separated): [{ company, po }], those well formed, 10 at most.
export const posOfParam = (text) => String(text || '').split(',').map((x) => x.split(':')).filter((x) => x.length === 2 && (x[0] === '' || COMPANY_RE.test(x[0])) && PO_RE.test(x[1]))
  .slice(0, 10).map(([company, po]) => ({ company, po }));

// Whether a PO's words (lowercased) name a person (`name`: the service's, "Alex DURAND"): every family name (a word in
// capitals), else every word; accents and case aside. Null for a name without words.
export function personMatch(name) {
  const fold = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = plainName(name).split(' ').filter((w) => /\p{L}{2,}/u.test(w));
  if (!words.length) return null;
  const family = words.filter((w) => w === w.toUpperCase() && /\p{Lu}/u.test(w));
  const wanted = (family.length ? family : words).map(fold);
  return (text) => {
    const t = fold(text);
    return wanted.every((w) => t.includes(w));
  };
}

// The service's next receiving deadline (1.82, the manifest's `nextClosesOn`, else `closesOn`) when it is today or
// tomorrow (`today`: yyyy-MM-dd): 'today' or 'tomorrow', for the popup's chip; null otherwise (or passed).
export function closesSoon(manifest, today) {
  const on = manifest?.nextClosesOn || manifest?.closesOn || null;
  if (!on || !/^\d{4}-\d{2}-\d{2}$/.test(on) || !/^\d{4}-\d{2}-\d{2}$/.test(String(today))) return null;
  const d = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  const diff = Math.round((d(on) - d(today)) / 864e5);
  return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : null;
}
