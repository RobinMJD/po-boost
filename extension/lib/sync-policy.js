// What the organization's settings (their `sync` section) and the browser's policies (managed-schema.json, `sync`) say
// about sync between computers (1.99): where it may run, and whether it, and the configuration link and key, start on by
// themselves. Each value the policy gives replaces the file's. Without any, both stay off until the user turns them on.

export const MAX_TENANTS = 20;
export const SYNC_PARTS = ['data', 'linkAndKey'];
const ACCOUNTS = ['any', 'approved'];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

export const tenantOf = (v) => {
  const id = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return GUID.test(id) ? id : '';
};

function tenantsOf(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_TENANTS) return null;
  const ids = value.map(tenantOf);
  return ids.every(Boolean) ? [...new Set(ids)] : null;
}

// Each value of a section read on its own: { sync, bad: [path] }.
function readSection(value) {
  const sync = {};
  const bad = [];
  if (value.tenants != null) {
    const ids = tenantsOf(value.tenants);
    if (ids) sync.tenants = ids;
    else bad.push('sync.tenants');
  }
  if (value.accounts != null) {
    if (ACCOUNTS.includes(value.accounts)) sync.accounts = value.accounts;
    else bad.push('sync.accounts');
  }
  for (const part of SYNC_PARTS) {
    const v = value[part];
    if (v == null) continue;
    if (!isMap(v)) { bad.push(`sync.${part}`); continue; }
    const out = {};
    if (v.default != null) {
      if (v.default === 'on' || v.default === 'off') out.default = v.default;
      else bad.push(`sync.${part}.default`);
    }
    if (v.userCanChange != null) {
      if (typeof v.userCanChange === 'boolean') out.userCanChange = v.userCanChange;
      else bad.push(`sync.${part}.userCanChange`);
    }
    sync[part] = out;
  }
  return { sync, bad };
}

// The settings file's section: { sync } (null: none) or { problem: path }.
export function syncSectionOf(value) {
  if (value == null) return { sync: null };
  if (!isMap(value)) return { problem: 'sync' };
  const { sync, bad } = readSection(value);
  return bad.length ? { problem: bad[0] } : { sync };
}

// The policy's: a value that cannot be read is ignored.
export const policySyncOf = (value) => (isMap(value) ? readSection(value).sync : null);

export function syncRules(settings, policy = null) {
  const part = (name) => ({
    default: policy?.[name]?.default ?? settings?.[name]?.default ?? 'off',
    userCanChange: policy?.[name]?.userCanChange ?? settings?.[name]?.userCanChange ?? true,
  });
  return {
    tenants: policy?.tenants ?? settings?.tenants ?? [],
    accounts: policy?.accounts ?? settings?.accounts ?? 'any',
    data: part('data'),
    linkAndKey: part('linkAndKey'),
  };
}

// What is wanted here, given the user's own choices (`choice`, `linkChoice`: true, false or undefined when never made):
// { data: { on, locked, noList }, link: { offered, on, locked } }. Settings the organization does not let the user change
// win; the user's choice is kept for when they can. `paused` (1.100): another person's data was deleted here to start
// afresh, and the browser's sync may hold their copy: off whatever the settings say, until the user turns it on.
export function syncWanted(rules, { choice, linkChoice, paused = false } = {}) {
  const on = (part, chosen) => (part.userCanChange && typeof chosen === 'boolean' ? chosen : part.default === 'on');
  const offered = rules.tenants.length > 0;
  const noList = rules.accounts === 'approved' && !offered;
  const data = { on: !paused && !noList && on(rules.data, choice), locked: !rules.data.userCanChange, noList };
  return { data, link: { offered, on: offered && data.on && on(rules.linkAndKey, linkChoice), locked: !rules.linkAndKey.userCanChange } };
}

// The settings that cannot work as written, for those who publish them (lib/org-publish.js).
export function syncProblems(sync) {
  if (!sync) return [];
  const rules = syncRules(sync);
  const problems = [];
  if (!rules.tenants.length && rules.accounts === 'approved') problems.push({ key: 'org.err.syncNoTenants', path: 'sync.accounts' });
  if (!rules.tenants.length && rules.linkAndKey.default === 'on') problems.push({ key: 'org.err.syncNoTenants', path: 'sync.linkAndKey' });
  const locked = (p, value) => !p.userCanChange && p.default === value;
  if (locked(rules.linkAndKey, 'on') && locked(rules.data, 'off')) problems.push({ key: 'org.err.syncLinkWithoutData', path: 'sync.linkAndKey' });
  return problems;
}
