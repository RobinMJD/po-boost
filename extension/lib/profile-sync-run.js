// Sync between computers (1.85): when it runs and what it does, in the background (background.js) — off until the user
// turns it on in Settings & help, Data. Once a day (an alarm), as the browser starts when the last sync is more than a
// day old, when another computer synced (chrome.storage.sync tells), and on "Sync now". Each change made here is dated
// as it happens (stamped a few seconds after), so the newest change wins whichever computer syncs first.
// Never anything sent to Talentia, nor any write to it retried: only this browser's data and the browser's own sync.
import * as store from './store.js';
import {
  stamp, mergeCollection, dropExpired, emptyDoc, decodeDoc, fitDoc, staleKeys, stable, hashOf, isSyncKey, itemBytes,
  SyncCopyError, SYNC_FORMAT, SYNC_LIMITS, DAY_MS,
} from './profile-sync.js';
import { COLLECTIONS, LEAVE_OUT, SYNC_KEYS, DATA_KEYS, collectionNamed } from './profile-sync-data.js';
import { BUDGET_KEYS } from './budget-ledger.js';
import { storedOrgSettings, ORG_KEY } from './org-config.js';
import { LAYERS_KEY, LINKS_KEY, BEFORE_DEMO_KEY, ORG_LOCK, linksOf, recordOf } from './org-refresh.js';
import { syncRules, syncWanted, policySyncOf } from './sync-policy.js';
import { createAccountCheck } from './sync-account.js';
import { LINK_KEY, linkHere, linkItem, linkPrint, mergeLink } from './sync-link.js';

export const SYNC_ALARM = 'profile-sync';
export const SOON_ALARM = 'profile-sync-soon';
export const SYNC_LOCK = 'po-boost-profile-sync';
// A copy whose parts do not match its checksum (another computer writing them at that moment): read again a minute
// after; still so after ten, written again from this computer's.
const DAMAGED_RETRY_MIN = 1;
const DAMAGED_REWRITE_MS = 10 * 60 * 1000;
// Another computer synced: this one follows half a minute later (several changes told together).
const REMOTE_SOON_MIN = 0.5;
const STAMP_DELAY_MS = 2000;
// This computer's entry in the copy written again at most every 20 hours when nothing else changed.
const DEVICE_REFRESH_MS = 20 * 3600 * 1000;
// The account could not be checked: tried again this long after.
const ACCOUNT_RETRY_MIN = 60;
// With sync off, the account checked at most this often for a link and key left in its sync.
const ACCOUNT_AGAIN_MS = 3600 * 1000;

const isMap = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
// Read to know which drafts were sent, never written by a sync.
const READ_ONLY = new Set([store.KEYS.history, store.KEYS.journals, store.KEYS.activeDraft, store.KEYS.budgets, BUDGET_KEYS.file]);

// A computer's name as others show it: its browser and system, never anything of the user.
export function deviceNameOf(ua = globalThis.navigator?.userAgent || '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} · ${os}` : browser;
}

const newDeviceId = () => `d${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 15)}`;

// `on`: whether sync is on here, as wanted (lib/sync-policy.js); `choice` and `linkChoice`: the user's own, once made.
// `link`: the link and key last agreed (lib/sync-link.js); `account`: the last account check; `asked`: the step asking
// for the account permission was put away; `paused`: lib/sync-policy.js syncWanted.
export function stateOf(v) {
  if (!isMap(v)) return { on: false, deviceId: '', lastSync: null };
  const state = { on: v.on === true, deviceId: typeof v.deviceId === 'string' ? v.deviceId : '', lastSync: isMap(v.lastSync) ? v.lastSync : null };
  if (v.damagedAt) state.damagedAt = Number(v.damagedAt);
  if (v.v === 2) {
    state.v = 2;
    for (const k of ['choice', 'linkChoice']) if (typeof v[k] === 'boolean') state[k] = v[k];
    if (isMap(v.link)) state.link = { mine: String(v.link.mine), seen: String(v.link.seen) };
    if (isMap(v.account)) state.account = { state: String(v.account.state), at: Number(v.account.at) || 0 };
    if (v.asked === true) state.asked = true;
    if (v.paused === true) state.paused = true;
  } else if (state.deviceId) {
    // Turned on or off before 1.99: the user's choice.
    state.choice = state.on;
  }
  return state;
}

// The local storage as the runtime uses it: PO Boost's store (its locks and its check that the data was not reset).
const storeLocal = {
  get: (keys) => globalThis.chrome.storage.local.get(keys),
  // The worker lives on across a reset made in a page: it reads the data again each time (what it read is checked
  // against what is stored, under the store's locks, before anything is written).
  updateMany: async (keys, fn) => {
    await store.adoptGeneration();
    return store.updateMany(keys, fn);
  },
};

// `sync`: chrome.storage.sync (or a test's); `local`: as storeLocal; `alarms`: chrome.alarms (or none); `locks`: Web Locks;
// `managed`: chrome.storage.managed; `account`: the account check (lib/sync-account.js).
// Each command, alarm or event is for whoever's data it was as it started (1.100): `at(mark)` gives what follows for that
// mark (lib/store.js markOf, or its promise), such as the one of the page that asked; without it, it is read as it is called.
export function createProfileSync(options = {}) {
  const shared = { account: createAccountCheck(), ...options };
  const timers = { stamp: null, settings: null };
  const { get } = shared.local || storeLocal;
  const at = (mark) => syncFor(shared, timers, Promise.resolve(mark).catch(() => ({ locked: true })));
  const readNow = async () => store.markOf(await get(store.MARK_KEYS));
  return { at, ...Object.fromEntries(Object.keys(syncFor(shared, timers, null)).map((op) => [op, (...args) => at(readNow())[op](...args)])) };
}

// `timers`: those of all marks; `from`: a promise of the mark, the only one used here, however long the work waits.
function syncFor({
  sync = globalThis.chrome?.storage?.sync, local = storeLocal, alarms = globalThis.chrome?.alarms, locks = globalThis.navigator?.locks,
  managed = globalThis.chrome?.storage?.managed, account = createAccountCheck(), now = () => Date.now(), deviceName = deviceNameOf,
  insecure = false, limits = SYNC_LIMITS, builtIn = null,
}, timers, from) {
  // One sync, or one change of it, at a time. Whose data it is (1.100) is checked as its turn comes, and again right before
  // each write, here or in the browser's sync: locked or another person's meanwhile, it stops there, nothing written.
  async function turn(fn) {
    if (!(await store.stillOurs(await from, local.get))) return { off: true };
    try {
      return await fn();
    } catch (e) {
      if (e instanceof store.StaleDataError) return { off: true };
      throw e;
    }
  }
  const withLock = (fn, { wait = false } = {}) => (locks ? locks.request(SYNC_LOCK, wait ? {} : { ifAvailable: true }, (lock) => (lock ? turn(fn) : { busy: true })) : turn(fn));
  const toSync = async (fn) => store.whileOurs(fn, await from, local.get);
  const updateMany = async (keys, fn) => {
    const mark = await from;
    return local.updateMany([...keys, ...store.MARK_KEYS], (cur) => {
      if (!store.marksOurs(store.markOf(cur), mark)) throw new store.StaleDataError();
      return fn(cur);
    });
  };
  const inOrgTurn = (fn) => (locks ? locks.request(ORG_LOCK, fn) : fn());

  const readState = async () => stateOf((await local.get(SYNC_KEYS.state))[SYNC_KEYS.state]);
  const saveState = (fn) => updateMany([SYNC_KEYS.state], (cur) => ({ [SYNC_KEYS.state]: { ...stateOf(cur[SYNC_KEYS.state]), v: 2, ...fn(stateOf(cur[SYNC_KEYS.state])) } }));

  // The organization's settings (those kept while the demo runs) and what they and the browser's policy say of sync.
  async function rulesNow() {
    const stored = await local.get([ORG_KEY, BEFORE_DEMO_KEY]);
    const demo = stored[ORG_KEY]?.demo === true;
    const org = storedOrgSettings((demo ? stored[BEFORE_DEMO_KEY]?.[ORG_KEY] : stored[ORG_KEY]) ?? null, { insecure })
      || (builtIn ? storedOrgSettings({ ...builtIn, source: { kind: 'build' } }, { insecure }) : null);
    let policy = null;
    try { policy = policySyncOf((await managed?.get(['sync']))?.sync); } catch { /* no policy */ }
    return { org, demo, rules: syncRules(org?.sync, policy) };
  }

  const linkFrom = async () => linkItem((await sync.get(LINK_KEY))?.[LINK_KEY]);
  const removeLink = async () => {
    await toSync(() => sync.remove(LINK_KEY));
    await saveState(() => ({ link: null }));
  };
  // Put there by this computer, and still as it wrote it (a later write by another one says its id).
  const ownLink = (item, state) => !!item && !!state.deviceId && item.by === state.deviceId;
  // Sync or the link turned off here, or a default changed: only this computer's own link and key are taken out.
  async function removeOwnLink() {
    if (ownLink(await linkFrom(), await readState())) await toSync(() => sync.remove(LINK_KEY));
    await saveState(() => ({ link: null }));
  }
  const seen = async (tenants) => {
    const got = await account(tenants);
    await saveState(() => ({ account: { state: got.state, at: now() } }));
    return got;
  };
  // An account that is not a work one, or of none of the tenants the link and key were kept for: they are taken out of
  // that account's sync.
  async function dropIfOther(item, got, tenants) {
    if (!item) return;
    if (got?.state === 'personal' || (got?.state === 'other' && (await account([...new Set([...tenants, ...item.tenants])])).state === 'other')) await removeLink();
  }

  // The configuration link and key, once the account allows them.
  async function syncLink(here, item, state, t) {
    const r = mergeLink(here, item, state.link);
    if (r.write) await toSync(() => sync.set({ [LINK_KEY]: { ...r.write, from: deviceName(), by: state.deviceId, at: t } }));
    if (r.adopt) {
      // Read again by the background at once (nextAt 0).
      await inOrgTurn(() => updateMany([LINKS_KEY], (cur) => {
        const links = linksOf(cur[LINKS_KEY]);
        links.links[here.url] = recordOf({ ...links.links[here.url], keys: r.adopt });
        return { [LINKS_KEY]: { ...links, nextAt: 0 } };
      }));
    }
    if (r.memory) await saveState(() => ({ link: r.memory }));
  }

  const schedule = (state) => toSync(async () => {
    if (!alarms) return;
    if (!state.on) {
      await alarms.clear(SYNC_ALARM);
      await alarms.clear(SOON_ALARM);
      return;
    }
    const daily = await alarms.get(SYNC_ALARM);
    if (!daily) await alarms.create(SYNC_ALARM, { delayInMinutes: 1440, periodInMinutes: 1440 });
  });
  const soon = (minutes) => toSync(() => alarms?.create(SOON_ALARM, { delayInMinutes: minutes }));

  // This computer's values read, each collection the env it needs.
  function readLocal(stored, env) {
    const reads = {};
    for (const c of COLLECTIONS) {
      try {
        const r = c.read(stored, env);
        if (r) reads[c.name] = r;
      } catch { /* a collection that cannot be read is left as it is */ }
    }
    return reads;
  }
  const envOf = (stored, state, doc, t) => ({
    now: t, device: state.deviceId, insecure, today: new Date(t).toISOString().slice(0, 10),
    lang: isMap(stored[store.KEYS.settings]) && stored[store.KEYS.settings].lang === 'fr' ? 'fr' : 'en',
    deviceName: (id) => (id === state.deviceId ? deviceName() : doc?.devices?.[id]?.name || ''),
  });
  // The marks of values started again (stamp()'s `anew`), taken away with the ledger that counts them.
  const anewDone = (reads, stored) => Object.fromEntries(COLLECTIONS.filter((c) => reads[c.name]?.anew && stored[c.anewKey]).map((c) => [c.anewKey, null]));
  const readKeys = () => [...DATA_KEYS, SYNC_KEYS.ledger, SYNC_KEYS.state];

  // This computer's changes dated now (no sync).
  async function stampLocal() {
    return withLock(async () => {
      const t = now();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const stored = await local.get(readKeys());
        const state = stateOf(stored[SYNC_KEYS.state]);
        if (!state.on || !state.deviceId) return { off: true };
        const reads = readLocal(stored, envOf(stored, state, null, t));
        const { ledger, stamped } = stamp(stored[SYNC_KEYS.ledger], reads, { now: t, device: state.deviceId });
        const done = anewDone(reads, stored);
        if (!stamped && !Object.keys(done).length) return { stamped: 0 };
        let moved = false;
        await updateMany(readKeys(), (cur) => {
          if (DATA_KEYS.some((k) => stable(cur[k]) !== stable(stored[k])) || stable(cur[SYNC_KEYS.ledger]) !== stable(stored[SYNC_KEYS.ledger])) { moved = true; return {}; }
          return { [SYNC_KEYS.ledger]: ledger, ...done };
        });
        if (!moved) return { stamped };
      }
      return { busy: true };
    });
  }

  // The synced copy's items (`all`), apart from the link and key (`link`), counted with the others in the space used.
  async function readRemote() {
    const all = await sync.get(null);
    const copy = (k) => isSyncKey(k) && k !== LINK_KEY;
    const entries = Object.entries(all || {});
    return { all: Object.fromEntries(entries.filter(([k]) => copy(k))), others: Object.fromEntries(entries.filter(([k]) => !copy(k))), link: linkItem(all?.[LINK_KEY]) };
  }

  async function bytesFree(all, others) {
    let used = Object.entries(others).reduce((n, [k, v]) => n + itemBytes(k, v), 0);
    try {
      const inUse = await sync.getBytesInUse?.(null);
      const ours = Object.entries(all).reduce((n, [k, v]) => n + itemBytes(k, v), 0);
      if (Number.isFinite(inUse)) used = Math.max(used, inUse - ours);
    } catch { /* counted from the items */ }
    return Math.min(limits.budget, limits.total - used - limits.margin);
  }

  // One sync: this computer's changes dated, the copy read, both combined, this computer's data and the copy written.
  async function runOnce(reason) {
    const t = now();
    const finish = async (lastSync) => {
      await saveState((s) => ({ lastSync: { ...(s.lastSync || {}), ...lastSync, reason } }));
      return lastSync;
    };
    let state = await readState();
    if (!state.on || !state.deviceId) return { off: true };
    const { org, demo, rules } = await rulesNow();
    const wanted = syncWanted(rules, state);
    if (!wanted.data.on) return { off: true };
    let remote;
    try {
      remote = await readRemote();
    } catch {
      return finish({ at: t, ok: false, error: 'unavailable' });
    }
    // The account checked before each sync: needed to sync at all when the settings say so, and for the link and key.
    const linkWanted = wanted.link.on && !demo;
    const needsAccount = rules.accounts === 'approved';
    const got = needsAccount || linkWanted || remote.link ? await seen(rules.tenants) : null;
    await dropIfOther(remote.link, got, rules.tenants);
    if (needsAccount && got.state !== 'approved') {
      // Could not tell: tried again later; nothing is sent meanwhile.
      if (got.state === 'unknown') await soon(ACCOUNT_RETRY_MIN);
      return finish({ at: t, ok: false, error: 'account' });
    }
    if (linkWanted && got.state === 'approved') {
      const here = linkHere(org, await local.get([LAYERS_KEY, LINKS_KEY]).then((s) => ({ layers: s[LAYERS_KEY], links: s[LINKS_KEY] })), rules.tenants);
      state = await readState();
      // Said apart from the data's sync, which goes on; the next sync tries again.
      const linkError = await syncLink(here, remote.link, state, t).then(() => '', () => 'failed');
      await saveState((s) => ({ lastSync: { ...(s.lastSync || {}), linkError } }));
    }
    let doc = null;
    let meta = null;
    try {
      ({ doc, meta } = await decodeDoc(remote.all));
    } catch (e) {
      const code = e instanceof SyncCopyError ? e.code : 'damaged';
      if (code === 'newer') return finish({ at: t, ok: false, error: 'newer' });
      const since = Number(state.damagedAt) || 0;
      if (!since || t - since < DAMAGED_REWRITE_MS) {
        await saveState(() => ({ damagedAt: since || t }));
        await soon(DAMAGED_RETRY_MIN);
        return finish({ at: t, ok: false, error: 'damaged' });
      }
      doc = null;
    }
    if (state.damagedAt) await saveState(() => ({ damagedAt: 0 }));
    const before = doc || emptyDoc();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const stored = await local.get(readKeys());
      if (!stateOf(stored[SYNC_KEYS.state]).on) return { off: true };
      const env = envOf(stored, state, before, t);
      const reports = [];
      env.report = (col, why) => reports.push({ col, why });
      const reads = readLocal(stored, env);
      const { ledger: stamped } = stamp(stored[SYNC_KEYS.ledger], reads, { now: t, device: state.deviceId });

      const out = { v: SYNC_FORMAT, at: t, by: state.deviceId, devices: { ...before.devices, [state.deviceId]: { name: deviceName(), at: t } }, c: {} };
      const ledger = {};
      const applies = {};
      const merged = {};
      // What a later PO Boost syncs and this one does not know: carried as it is.
      const unknown = Object.keys(before.c).filter((col) => !collectionNamed(col));
      for (const col of unknown) out.c[col] = before.c[col];
      const unsent = new Set();
      for (const c of COLLECTIONS) {
        const remoteItems = dropExpired(before.c[c.name] || {}, t, c.tombDays);
        const read = reads[c.name];
        if (!read) {
          if (Object.keys(remoteItems).length) out.c[c.name] = remoteItems;
          if (stamped[c.name]) ledger[c.name] = stamped[c.name];
          continue;
        }
        const owns = typeof read.owns === 'function' ? read.owns : () => true;
        const theirs = Object.fromEntries(Object.entries(remoteItems).filter(([k]) => !owns(k)));
        const mine = Object.fromEntries(Object.entries(remoteItems).filter(([k]) => owns(k)));
        const L = Object.fromEntries(Object.entries(dropExpired(stamped[c.name] || {}, t, c.tombDays)).filter(([k]) => owns(k)));
        const written = Number(before.devices[state.deviceId]?.at) || 0;
        const r = mergeCollection({ ledger: L, values: read.items, remote: mine, rule: c, device: state.deviceId, env, written });
        const items = { ...theirs, ...r.items };
        if (Object.keys(items).length) out.c[c.name] = items;
        ledger[c.name] = r.ledger;
        applies[c.name] = r.apply;
        merged[c.name] = r.items;
        if (r.unsent) unsent.add(c.name);
      }

      // This computer's data, then its ledger, in one write: none of it if anything changed since it was read (read again).
      let moved = false;
      let off = false;
      const got = {};
      await updateMany(readKeys(), (cur) => {
        if (!stateOf(cur[SYNC_KEYS.state]).on) { off = true; return {}; }
        if (DATA_KEYS.some((k) => stable(cur[k]) !== stable(stored[k]))) { moved = true; return {}; }
        const next = structuredClone(cur);
        for (const c of COLLECTIONS) {
          const apply = applies[c.name];
          if (!apply || !Object.keys(apply).length) continue;
          try {
            const kept = c.write(next, { items: merged[c.name], apply, env }) || [];
            got[c.name] = Object.keys(apply).length;
            // Not written here (open): its ledger entry stays as before, or this computer's old value would be dated as
            // a change at the next sync and win. A draft sent elsewhere keeps its lasting tombstone.
            for (const key of kept) {
              if (merged[c.name][key]?.s) continue;
              const e = stamped[c.name]?.[key];
              if (e) ledger[c.name][key] = e;
              else delete ledger[c.name][key];
            }
          } catch { reports.push({ col: c.name, why: 'write' }); }
        }
        const changes = { [SYNC_KEYS.ledger]: ledger, ...anewDone(reads, stored) };
        // What was written read back: an item the sync kept but this computer's limits left out (its most recent kept,
        // say) is no longer in its ledger, so it is not dated as deleted here; the copy keeps it for the others.
        const quiet = { ...env, report: () => {} };
        for (const c of COLLECTIONS) {
          const apply = applies[c.name];
          if (!got[c.name] || !ledger[c.name]) continue;
          let after;
          try { after = c.read(next, quiet); } catch { continue; }
          if (!after || !isMap(after.items)) continue;
          const before = reads[c.name]?.items || {};
          got[c.name] = Object.keys(apply).filter((k) => stable(after.items[k]) !== stable(before[k])).length;
          if (!got[c.name]) delete got[c.name];
          for (const [key, item] of Object.entries(merged[c.name] || {})) {
            // Not kept here because it was sent here: dated as sent at the next stamp, so it goes from the others.
            if (after.sent?.has(key) || reads[c.name]?.sent?.has(key)) continue;
            if (!item.z && after.items[key] === undefined) delete ledger[c.name][key];
          }
        }
        for (const k of DATA_KEYS) if (!READ_ONLY.has(k) && stable(next[k]) !== stable(cur[k])) changes[k] = next[k] === undefined ? null : next[k];
        return changes;
      });
      if (off) return { off: true };
      if (moved) continue;

      // The copy: written when it changed (or this computer's entry is a day old), within the space left. Collections
      // another computer left out (too big) stay out when following it (no two computers writing in turn), tried again
      // once a day and on "Sync now".
      const follows = reason === 'soon' || reason === 'start';
      out.out = (before.out || []).filter((col) => follows || !collectionNamed(col));
      for (const col of out.out) delete out.c[col];
      let fitted;
      try {
        fitted = await fitDoc(out, await bytesFree(remote.all, remote.others), [...unknown, ...LEAVE_OUT]);
      } catch {
        return finish({ at: t, ok: false, error: 'full', got });
      }
      const leftOut = fitted.doc.out;
      const bytes = fitted.encoded.bytes;
      // Following another computer whose version does not know a collection and left it out of the copy: not put back at
      // once, or both would write in turn for ever. It goes back with the next change, once a day and on "Sync now".
      const droppedThere = (col) => reason === 'soon' && !Object.hasOwn(before.c, col) && !unsent.has(col);
      const written = Object.fromEntries(Object.entries(fitted.doc.c).filter(([col]) => !droppedThere(col)));
      const left = (cols) => stable(cols.filter((col) => !droppedThere(col)));
      const same = before.v === SYNC_FORMAT && !!meta && hashOf(before.c) === hashOf(written) && left(before.out || []) === left(leftOut)
        && t - (Number(before.devices[state.deviceId]?.at) || 0) < DEVICE_REFRESH_MS;
      if (!same) {
        try {
          await toSync(async () => {
            await sync.set(fitted.encoded.items);
            const stale = staleKeys(remote.all, fitted.encoded.items);
            if (stale.length) await sync.remove(stale);
          });
        } catch (e) {
          if (e instanceof store.StaleDataError) throw e;
          return finish({ at: t, ok: false, error: /quota/i.test(String(e?.message)) ? 'quota' : 'unavailable', got });
        }
      }
      return finish({ at: t, ok: true, error: '', got, leftOut: leftOut.filter((col) => collectionNamed(col)), bytes, kept: [...new Set(reports.map((x) => x.col))] });
    }
    await soon(1);
    return finish({ at: t, ok: false, error: 'busy' });
  }

  // Only the browser's start gives way: an alarm that wakes this worker comes with that start, and fires once.
  const run = (reason = 'now') => withLock(() => runOnce(reason), { wait: reason !== 'start' });

  // Whether the account must be read for what is wanted here: sync at all (when the settings say so), or the link and key.
  const needsAccount = (rules, wanted) => rules.tenants.length > 0 && ((rules.accounts === 'approved' && wanted.data.on) || wanted.link.on);
  const BLOCKED = new Set(['other', 'personal', 'none', 'noAccount', 'permission', 'browser']);

  // What Settings shows. Nothing is saved here: the account is only read again when what is stored cannot be relied on.
  async function status() {
    const state = await readState();
    const { rules } = await rulesNow();
    const wanted = syncWanted(rules, state);
    let seenAccount = state.account?.state || '';
    const needs = needsAccount(rules, wanted);
    if (needs && (!seenAccount || seenAccount === 'permission' || seenAccount === 'unknown')) seenAccount = (await account(rules.tenants)).state;
    const blocked = BLOCKED.has(seenAccount);
    let available = true;
    let copy = false;
    let linkCopy = false;
    try {
      const keys = Object.keys(await sync.get(null) || {});
      copy = keys.some(isSyncKey);
      linkCopy = keys.includes(LINK_KEY);
    } catch { available = false; }
    return {
      on: state.on && !(rules.accounts === 'approved' && blocked), lastSync: state.lastSync, available, copy, linkCopy, device: deviceName(),
      locked: wanted.data.locked, noList: wanted.data.noList, accounts: rules.accounts, account: needs || rules.accounts === 'approved' ? seenAccount : '',
      link: { offered: wanted.link.offered, on: wanted.link.on && !blocked, locked: wanted.link.locked },
      needsPermission: needs && seenAccount === 'permission', asked: !!state.asked, paused: !!state.paused,
    };
  }

  async function startHere() {
    await saveState((s) => ({ on: true, deviceId: s.deviceId || newDeviceId() }));
    await schedule(await readState());
  }
  // Off here: no more syncs, this computer's ledger forgotten (turned on again, its data counts as it is then). The link
  // and key go only with sync on, so this computer's are taken out; another's stay.
  async function stopHere(more = {}) {
    await updateMany([SYNC_KEYS.state, SYNC_KEYS.ledger], (cur) => ({ [SYNC_KEYS.state]: { ...stateOf(cur[SYNC_KEYS.state]), v: 2, on: false, ...more }, [SYNC_KEYS.ledger]: null }));
    await schedule({ on: false });
    await removeOwnLink().catch(() => {});
  }

  // Turned on: this computer gets its id, its data is stamped as it is now (not as changes), and it syncs at once. What the
  // organization does not let the user change is only brought up to date. `resume`: the user was told what a paused sync
  // may bring, and wants it.
  async function turnOn({ resume = false } = {}) {
    if ((await readState()).paused) {
      if (!resume) return status();
      await saveState(() => ({ paused: false }));
    }
    const { rules } = await rulesNow();
    if (!rules.data.userCanChange) return check();
    if (!syncWanted(rules, { choice: true }).data.on) return status();
    await saveState(() => ({ choice: true }));
    await startHere();
    await run('on');
    return status();
  }

  // Turned off. The copy stays for the other computers (removeCopy deletes it).
  async function turnOff() {
    const { rules } = await rulesNow();
    if (!rules.data.userCanChange && rules.data.default === 'on') return status();
    await withLock(() => stopHere(rules.data.userCanChange ? { choice: false } : {}), { wait: true });
    return status();
  }

  async function linkOn() {
    const { rules } = await rulesNow();
    if (rules.linkAndKey.userCanChange) await saveState(() => ({ linkChoice: true }));
    return check();
  }

  // Turned off: this computer's link and key taken out of the browser's sync too.
  async function linkOff() {
    const { rules } = await rulesNow();
    if (!rules.linkAndKey.userCanChange) return status();
    await withLock(async () => {
      await saveState(() => ({ linkChoice: false }));
      await removeOwnLink();
    }, { wait: true });
    return status();
  }

  // What the settings and the account allow, now: brought up to date, then synced.
  async function check() {
    await reconcile();
    const state = await readState();
    if (state.on) await run('now');
    else {
      const { rules } = await rulesNow();
      if (needsAccount(rules, syncWanted(rules, state))) await seen(rules.tenants);
    }
    return status();
  }

  // The step asking to let PO Boost read the account was put away: not shown again (the button stays in Settings).
  async function putAway() {
    await saveState(() => ({ asked: true }));
    return status();
  }

  // The synced copy deleted from the browser's sync (every computer's), only PO Boost's, with the link and key.
  async function removeCopy() {
    await withLock(async () => {
      const { all } = await readRemote();
      await toSync(() => sync.remove([...Object.keys(all), LINK_KEY]));
      await updateMany([SYNC_KEYS.ledger], () => ({ [SYNC_KEYS.ledger]: null }));
      await saveState(() => ({ link: null }));
    }, { wait: true });
    return status();
  }

  // Sync turned on or off as the organization's settings and the user's choices now say; a link and key that may no longer
  // be in the browser's sync taken out of it. `follow`: the settings just changed, so a sync follows shortly when the link
  // or the account's rules did. The demo changes nothing.
  async function reconcile({ follow = false } = {}) {
    let turnedOn = false;
    let again = false;
    await withLock(async () => {
      const state = await readState();
      const { org, demo, rules } = await rulesNow();
      if (demo || state.paused) return;
      const wanted = syncWanted(rules, state);
      if (wanted.data.on && !state.on) {
        await startHere();
        turnedOn = true;
      } else if (!wanted.data.on && state.on) await stopHere();
      const item = await linkFrom().catch(() => null);
      const lockedOff = (p) => !p.userCanChange && p.default === 'off';
      // Put there by this computer and no longer wanted: taken out, again if it failed before. Another computer's stays.
      const unwanted = async () => !wanted.link.on && ownLink(item, await readState());
      if (item && (lockedOff(rules.linkAndKey) || lockedOff(rules.data) || await unwanted())) await removeLink().catch(() => {});
      else if (item && !wanted.data.on) {
        const at = state.account?.at || 0;
        if (now() - at > ACCOUNT_AGAIN_MS || now() < at) await dropIfOther(item, await seen(rules.tenants.length ? rules.tenants : item.tenants), rules.tenants);
      }
      if (follow && state.on && wanted.data.on) {
        if (state.lastSync?.error === 'account') again = true;
        else if (wanted.link.on) {
          const s = await local.get([LAYERS_KEY, LINKS_KEY]);
          const here = linkHere(org, { layers: s[LAYERS_KEY], links: s[LINKS_KEY] }, rules.tenants);
          again = !!here && linkPrint(here) !== state.link?.mine;
        }
      }
    }, { wait: true });
    if (turnedOn) await run('on');
    else if (again) await soon(REMOTE_SOON_MIN);
  }

  // As this worker starts, or the browser: brought to the settings, synced if the last sync is more than a day old.
  async function onStart() {
    await reconcile().catch(() => {});
    const state = await readState();
    await schedule(state);
    if (!state.on) return null;
    const last = Number(state.lastSync?.at) || 0;
    if (now() - last > DAY_MS || now() < last) return run('start');
    return null;
  }

  async function onAlarm(name) {
    if (name !== SYNC_ALARM && name !== SOON_ALARM) return null;
    return run(name === SYNC_ALARM ? 'daily' : 'soon');
  }

  // Local storage changed: this computer's changes stamped a moment later, and sync brought to what the organization's
  // settings now say. Reset (all data deleted): off, alarms gone, and the link and key taken out of the browser's sync.
  // Work done a moment later, for whose data it was then only.
  const later = (fn) => setTimeout(async () => { if (await store.stillOurs(await from, local.get)) await Promise.resolve(fn()).catch(() => {}); }, STAMP_DELAY_MS);
  async function afterReset(before) {
    await schedule({ on: false });
    if (!before.on) return;
    // Not removeLink(): nothing is written in a browser just emptied. Turned on again meanwhile: left as it is.
    await withLock(async () => {
      if (!(await readState()).on && ownLink(await linkFrom(), before)) await toSync(() => sync.remove(LINK_KEY));
    }, { wait: true });
  }
  // "Delete all data" (views/settings.js), before the local data goes: this computer's link and key taken out, tried
  // twice, and sync off so that nothing writes them again. `left`: they may still be in the browser's sync, as last seen
  // there; when it could not be read, whenever sync was on here or its link not known to be taken out.
  async function removeForReset() {
    return withLock(async () => {
      const state = await readState();
      // Off and not to be turned on again by the settings check of this very moment: the data is about to go.
      if (state.on) await saveState(() => ({ on: false, choice: false, linkChoice: false }));
      await schedule({ on: false });
      let left = state.on || !!state.link;
      for (let tries = 0; tries < 2; tries++) {
        try {
          left = ownLink(await linkFrom(), state);
          if (left) await toSync(() => sync.remove(LINK_KEY));
          return { left: false };
        } catch { /* once more */ }
      }
      return { left };
    }, { wait: true });
  }
  function onLocalChanged(changes) {
    const was = changes[SYNC_KEYS.state];
    // Its mark once the reset is over: the event comes while it still empties the browser.
    if (was && !was.newValue) return syncFor({ sync, local, alarms, locks }, timers, store.settledMark(local.get)).afterReset(stateOf(was.oldValue)).catch(() => {});
    if (changes[ORG_KEY] || changes[LINKS_KEY]) onSettingsChanged();
    if (!DATA_KEYS.some((k) => changes[k])) return;
    clearTimeout(timers.stamp);
    timers.stamp = later(stampLocal);
  }
  function onSettingsChanged() {
    clearTimeout(timers.settings);
    timers.settings = later(() => reconcile({ follow: true }));
  }

  // The browser's sync changed: another computer synced (this one's own writes say its id).
  async function onSyncChanged(changes) {
    const meta = changes['pbSync.meta']?.newValue;
    const link = changes[LINK_KEY]?.newValue;
    if (!meta && !link) return;
    const state = await readState();
    if (state.on && ((meta && meta.by !== state.deviceId) || (link && link.by !== state.deviceId))) await soon(REMOTE_SOON_MIN);
  }

  return {
    run, stampLocal, status, turnOn, turnOff, linkOn, linkOff, check, putAway, removeCopy, removeForReset, afterReset, reconcile,
    onStart, onAlarm, onLocalChanged, onSettingsChanged, onSyncChanged, readState,
  };
}
