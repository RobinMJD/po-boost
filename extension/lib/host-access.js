// The sites PO Boost may reach (1.64.1): those of the organization settings in use, nothing more. The setup asks the
// browser for them (views/setup.js); every other site it let PO Boost reach (a settings link read, settings left at their
// review or replaced, all data deleted) is let go, so access never outlives the settings that needed it.

const permissions = () => globalThis.chrome?.permissions;

// The browser's permission for an address (its origin): every page of that site. Never for a wildcard host (1.64.4): a
// pattern for every site under it, which reconcileOrigins would never let go of.
export const patternOf = (origin) => {
  if (typeof origin !== 'string' || origin.includes('*')) throw new TypeError('not the address of one site');
  return `${origin}/*`;
};

// What PO Boost itself asks for: one https site (never a wildcard the user may have allowed in the browser's settings).
const OWN = /^https:\/\/[^/*]+\/\*$/;

// Lets go of every site PO Boost may reach but those of `keep` (origins). A development build's own addresses are
// required by its manifest, which the browser refuses to remove: left alone. Resolves to the patterns let go; never throws.
export async function reconcileOrigins(keep = []) {
  const api = permissions();
  if (!api?.getAll || !api?.remove) return [];
  try {
    const kept = new Set(keep.filter((o) => typeof o === 'string' && !o.includes('*')).map(patternOf));
    const required = new Set(globalThis.chrome?.runtime?.getManifest?.()?.host_permissions || []);
    const { origins = [] } = await api.getAll();
    const extra = origins.filter((p) => OWN.test(p) && !kept.has(p) && !required.has(p));
    // One at a time: one the browser keeps does not keep the others.
    const removed = await Promise.all(extra.map((p) => api.remove({ origins: [p] }).then((ok) => (ok === false ? null : p), () => null)));
    return removed.filter(Boolean);
  } catch {
    return [];
  }
}
