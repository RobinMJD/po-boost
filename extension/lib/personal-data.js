// What of the data kept here is a person's, from one list (1.100): what starting afresh deletes (lib/start-fresh.js), and
// what tells that somebody's data is here (lib/data-owner.js). A key named nowhere below is personal: deleted, and counted.
import * as store from './store.js';
import { ORG_KEY } from './org-config.js';
import { LAYERS_KEY, LINKS_KEY, BEFORE_DEMO_KEY } from './org-refresh.js';
import { PROMPTS_KEY } from './org-prompts.js';
import { UPDATE_KEYS } from './update.js';
import { SYNC_KEYS, ORG_ANEW_KEY } from './profile-sync-data.js';
import { DEFAULT_CREATE_MODE } from './wizard.js';
import { isEmptyDraft } from './model.js';

const { KEYS } = store;
// The computer's: the organization's settings with their link and key, and the browser's updates. Starting afresh leaves them.
export const KEPT = Object.freeze([ORG_KEY, LAYERS_KEY, LINKS_KEY, BEFORE_DEMO_KEY, PROMPTS_KEY, 'orgDataOrigin', ...Object.values(UPDATE_KEYS)]);
// Deleted, but written by PO Boost itself, about nobody: whose the data is, what it already said here, how fast an export
// goes, what follows the page's own choices for sync, which draft is open.
const ABOUT_NOBODY = [KEYS.dataOwner, KEYS.dataLock, store.GENERATION, ORG_ANEW_KEY, SYNC_KEYS.ledger, SYNC_KEYS.page, KEYS.activeDraft, 'orgNoticeSeen', 'badgeReminded', 'reloadReopen', 'cx.pace2'];

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
// A map with only its format's version and its date holds nothing.
const filled = (v) => (Array.isArray(v) ? v.length > 0 : isMap(v) ? Object.entries(v).some(([k, x]) => k !== 'v' && k !== 'at' && filled(x)) : v != null && v !== '' && v !== false);
// The settings as PO Boost has them until the user changes them, and those its first page asks before anybody signs in.
const ASKED_FIRST = ['lang', 'view', 'role'];
const DEFAULTS = { startPage: store.DEFAULT_START_PAGE, createMode: DEFAULT_CREATE_MODE, renewSuggest: true, iconCounts: true, csvSeparator: 'auto' };
const ownSettings = (settings) => isMap(settings) && Object.entries(settings).some(([name, v]) => !ASKED_FIRST.includes(name)
  && (name in DEFAULTS ? v != null && v !== DEFAULTS[name] : isMap(v) ? Object.values(v).some((x) => x != null) : filled(v)));

const isPersonal = (key, value) => {
  if (KEPT.includes(key) || ABOUT_NOBODY.includes(key)) return false;
  if (key === KEYS.settings) return ownSettings(value);
  // PO Boost opens one by itself, nothing typed in it yet.
  if (key === KEYS.drafts) return isMap(value) && !Object.values(value).every(isEmptyDraft);
  // Sync as the organization's settings turn it on is nobody's; turned on by the user, it is.
  if (key === SYNC_KEYS.state) return value?.choice === true || value?.linkChoice === true;
  return filled(value);
};
// `stored`: everything the storage holds.
export const hasSavedData = (stored) => Object.entries(stored || {}).some(([key, value]) => isPersonal(key, value));
