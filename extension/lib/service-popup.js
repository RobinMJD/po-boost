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
    days, lines: approved.length, pos, waiting: items.filter((it) => it.status === 'confirmed').length, others: approved.length - approved.filter((it) => it.unit === 'day').length,
    validated: withOf.length ? round(withOf.reduce((s, it) => s + it.validated, 0)) : null,
    received: withOf.length ? round(withOf.reduce((s, it) => s + it.received, 0)) : null,
  };
}

// The popup's main action: { kind: 'none' } (no button: a page where the user receives nothing), { kind: 'nothing',
// waiting, allReceived } (a calm note), or { kind: 'person' | 'po' | 'list', days, lines, pos, name?, po?, received?,
// validated? } (one button). `context`: the page's (lib/service-protocol.js contextOf); `counts`: planCounts of the plan
// read for its scope; `notFound`: the service said there is nothing the user may receive there.
export function mainAction(context, counts, { notFound = false } = {}) {
  if (!context || context.kind === 'none') return { kind: 'none' };
  if (notFound) return { kind: 'nothing', here: true };
  if (!counts || !counts.lines) return { kind: 'nothing', waiting: counts?.waiting || 0, allReceived: !!counts && !counts.waiting };
  const base = { days: counts.days, lines: counts.lines, pos: counts.pos };
  if (context.kind === 'person') return { kind: 'person', ...base, name: context.personName };
  if (context.kind === 'po') return { kind: 'po', ...base, po: context.po, ...(context.line ? { line: context.line } : {}), received: counts.received, validated: counts.validated };
  return { kind: 'list', ...base };
}
