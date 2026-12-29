// Whether the browser profile is signed in to an account of one of the organization's Entra tenants (1.99): needed for
// sync when the settings ask for it, and always for the configuration link and key. The profile's address stays on this
// computer: only its domain is sent, to Microsoft's public sign-in metadata, which names that domain's tenant.
// Edge only: in another browser a profile's account is not a Microsoft work account, whatever its address says.
// A work account is told from a personal one by the profile's account id: a GUID for a work (Entra) account, 16 hex
// characters for a personal Microsoft one (observed in Edge 159 on macOS; Microsoft documents neither). Only the work
// form is allowed, so any other format is refused too.
import { tenantOf } from './sync-policy.js';

export const ACCOUNT_PERMISSIONS = Object.freeze(['identity', 'identity.email']);
export const LOOKUP_ORIGIN = 'https://login.microsoftonline.com';
const LOOKUP_TIMEOUT_MS = 10000;
// A tenant found for a domain is kept this long; nothing else is.
const CACHE_MS = 3600e3;
// What Microsoft answers for a domain that belongs to no tenant.
const NO_TENANT = /AADSTS90002\b/;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const WORK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The form personal accounts' ids take in Microsoft's own sign-in tokens.
const PERSONAL_GUID = /^00000000-0000-0000-/;

export const isWorkAccountId = (id) => typeof id === 'string' && WORK_ID.test(id) && !PERSONAL_GUID.test(id);

export const domainOf = (email) => {
  const s = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const domain = s.slice(s.lastIndexOf('@') + 1);
  return s.includes('@') && DOMAIN_RE.test(domain) ? domain : '';
};

// The tenant of a domain: { tenant } | { none: true } (no tenant has it) | {} (could not tell).
export async function lookUpTenant(domain, { fetch = globalThis.fetch } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LOOKUP_TIMEOUT_MS);
  try {
    const res = await fetch(`${LOOKUP_ORIGIN}/${encodeURIComponent(domain)}/v2.0/.well-known/openid-configuration`, { credentials: 'omit', cache: 'no-store', redirect: 'error', signal: ctrl.signal });
    const body = await res.json();
    if (!res.ok) return NO_TENANT.test(String(body?.error_description)) ? { none: true } : {};
    const found = /^https:\/\/login\.microsoftonline\.com\/([^/]+)\/v2\.0$/.exec(String(body?.issuer));
    if (!found) return {};
    const tenant = tenantOf(found[1]);
    return tenant ? { tenant } : {};
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
}

// check(tenants) => { state }: 'approved'; 'other' (the account's tenant is not among them); 'personal' (not a work
// account); 'none' (no tenant has its domain); 'noAccount' (the profile gives no address or id); 'permission' (the
// browser has not let PO Boost read it); 'browser' (not Edge); 'unknown' (could not tell: offline, an error). Only
// 'approved' lets anything that needs it be sent, and only 'other' and 'personal' remove the link and key.
export function createAccountCheck({
  identity = () => globalThis.chrome?.identity, permissions = globalThis.chrome?.permissions, fetch = (...args) => globalThis.fetch(...args),
  userAgent = () => globalThis.navigator?.userAgent || '', now = () => Date.now(),
} = {}) {
  const found = new Map();
  return async function check(tenants) {
    if (!/Edg\//.test(userAgent())) return { state: 'browser' };
    try {
      if (!(await permissions.contains({ permissions: [...ACCOUNT_PERMISSIONS] }))) return { state: 'permission' };
      // The one place that reads the account.
      const info = await identity().getProfileUserInfo({ accountStatus: 'ANY' });
      if (!info?.email || !info.id) return { state: 'noAccount' };
      const domain = domainOf(info.email);
      if (!domain) return { state: 'unknown' };
      // Before any lookup: a personal account's domain is never sent.
      if (!isWorkAccountId(info.id)) return { state: 'personal' };
      let cached = found.get(domain);
      if (!cached || now() - cached.at > CACHE_MS || now() < cached.at) {
        const got = await lookUpTenant(domain, { fetch });
        if (got.none) return { state: 'none' };
        if (!got.tenant) return { state: 'unknown' };
        cached = { tenant: got.tenant, at: now() };
        found.set(domain, cached);
      }
      return { state: tenants.includes(cached.tenant) ? 'approved' : 'other' };
    } catch {
      return { state: 'unknown' };
    }
  };
}
