// The user's role (1.66, settings.role): what Home shows first. 'create': the user's own purchase orders, to create,
// approve and receive (Home as before 1.66, and the default); 'monitor': what they follow of everyone's (the month's
// receipts across people, the approvals waiting longest, dormant commitments, budget alerts, the POs to check again)
// before their own; 'both': their own first, then what they follow. Chosen in Settings & help (and at the first start),
// carried by backups with the interface (lib/features.js interfaceOf). Pure.
export const ROLES = Object.freeze(['create', 'monitor', 'both']);
export const DEFAULT_ROLE = 'create';

// The role as kept: one PO Boost knows, else null (not chosen).
export const roleSetting = (v) => (ROLES.includes(v) ? v : null);
// The role in use: the one chosen, else the default.
export const roleOf = (settings) => roleSetting(settings?.role) || DEFAULT_ROLE;
// Whether Home shows what the user follows of everyone's, and whether that comes first.
export const monitors = (role) => role === 'monitor' || role === 'both';
export const monitorFirst = (role) => role === 'monitor';
