// The organization's defaults for three receipt settings (1.69, organization settings format 2 `receipts`): the month the
// fiscal year starts in, the fiscal year's last month's due day, and finance's validation day. They apply while the user
// has not chosen a value of their own (Settings & help → Receipts); a value the user chose always wins. Without the
// organization's, PO Boost's own defaults apply. Set once as the page starts (org.js setOrgDefaults); pure otherwise.

// Each setting: where the user's own value is kept in the settings, its range, and PO Boost's own default.
export const RECEIPT_DEFAULTS = Object.freeze({
  fyStart: Object.freeze({ min: 1, max: 12, builtIn: 1, read: (s) => (s?.finance && typeof s.finance === 'object' ? s.finance.fyStart : undefined) }),
  yearEndDay: Object.freeze({ min: 0, max: 28, builtIn: 15, read: (s) => s?.receiptYearEndDay }),
  validationDay: Object.freeze({ min: 1, max: 28, builtIn: 1, read: (s) => s?.receiptValidationDay }),
});
// The organization settings' names for them.
export const ORG_RECEIPT_FIELDS = Object.freeze({ fiscalYearStart: 'fyStart', yearEndDay: 'yearEndDay', validationDay: 'validationDay' });
// The settings' list of those the user chose (settings.userSet): a stored value equal to PO Boost's own default and not
// listed there was never chosen (earlier versions stored the defaults too).
export const USER_SET = 'userSet';

const valid = (name, v) => Number.isInteger(v) && v >= RECEIPT_DEFAULTS[name].min && v <= RECEIPT_DEFAULTS[name].max;

let org = {};
// `receipts`: the organization settings' block as org-config.js normalized it ({ fiscalYearStart, yearEndDay,
// validationDay }, each optional), or null.
export function setOrgDefaults(receipts) {
  const out = {};
  for (const [field, name] of Object.entries(ORG_RECEIPT_FIELDS)) if (valid(name, receipts?.[field])) out[name] = receipts[field];
  org = out;
}
// The organization's default of `name`, or undefined.
export const orgDefaultOf = (name) => org[name];
// What `name` is when the user has not chosen: the organization's, else PO Boost's own.
export const defaultOf = (name) => org[name] ?? RECEIPT_DEFAULTS[name].builtIn;

const chosen = (settings) => (Array.isArray(settings?.[USER_SET]) ? settings[USER_SET] : []);
// The user's own value of `name`, or null: a valid value they chose (listed in userSet), or one stored by an earlier
// version that differs from PO Boost's own default.
export function ownValueOf(settings, name) {
  const v = RECEIPT_DEFAULTS[name].read(settings);
  if (!valid(name, v)) return null;
  return chosen(settings).includes(name) || v !== RECEIPT_DEFAULTS[name].builtIn ? v : null;
}
// The value that applies: the user's own, else the organization's, else PO Boost's.
export const effectiveOf = (settings, name) => ownValueOf(settings, name) ?? defaultOf(name);

// The settings' change once the user chose `value` for `name` (null: back to the default, their own forgotten).
export function withOwnValue(settings, name, value) {
  const list = chosen(settings).filter((n) => n !== name && Object.hasOwn(RECEIPT_DEFAULTS, n));
  const set = value != null && valid(name, value);
  const finance = settings?.finance && typeof settings.finance === 'object' ? { ...settings.finance } : {};
  const patch = { [USER_SET]: set ? [...list, name] : list };
  if (name === 'fyStart') {
    if (set) finance.fyStart = value;
    else delete finance.fyStart;
    patch.finance = finance;
  } else patch[name === 'yearEndDay' ? 'receiptYearEndDay' : 'receiptValidationDay'] = set ? value : null;
  return patch;
}
