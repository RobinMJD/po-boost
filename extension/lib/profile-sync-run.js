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

export const stateOf = (v) => (isMap(v) ? { on: v.on === true, deviceId: typeof v.deviceId === 'string' ? v.deviceId : '', lastSync: isMap(v.lastSync) ? v.lastSync : null, ...(v.damagedAt ? { damagedAt: Number(v.damagedAt) } : {}) } : { on: false, deviceId: '', lastSync: null });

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

// `sync`: chrome.storage.sync (or a test's); `local`: as storeLocal; `alarms`: chrome.alarms (or none); `locks`: Web Locks.
export function createProfileSync({
  sync = globalThis.chrome?.storage?.sync, local = storeLocal, alarms = globalThis.chrome?.alarms, locks = globalThis.navigator?.locks,
  now = () => Date.now(), deviceName = deviceNameOf, insecure = false, limits = SYNC_LIMITS,
} = {}) {
  const withLock = (fn, { wait = false } = {}) => (locks ? locks.request(SYNC_LOCK, wait ? {} : { ifAvailable: true }, (lock) => (lock ? fn() : { busy: true })) : fn());

  const readState = async () => stateOf((await local.get(SYNC_KEYS.state))[SYNC_KEYS.state]);
  const saveState = (fn) => local.updateMany([SYNC_KEYS.state], (cur) => ({ [SYNC_KEYS.state]: { ...stateOf(cur[SYNC_KEYS.state]), ...fn(stateOf(cur[SYNC_KEYS.state])) } }));

  async function schedule(state) {
    if (!alarms) return;
    if (!state.on) {
      await alarms.clear(SYNC_ALARM);
      await alarms.clear(SOON_ALARM);
      return;
    }
    const daily = await alarms.get(SYNC_ALARM);
    if (!daily) await alarms.create(SYNC_ALARM, { delayInMinutes: 1440, periodInMinutes: 1440 });
  }
  const soon = (minutes) => alarms?.create(SOON_ALARM, { delayInMinutes: minutes });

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
        await local.updateMany(readKeys(), (cur) => {
          if (DATA_KEYS.some((k) => stable(cur[k]) !== stable(stored[k])) || stable(cur[SYNC_KEYS.ledger]) !== stable(stored[SYNC_KEYS.ledger])) { moved = true; return {}; }
          return { [SYNC_KEYS.ledger]: ledger, ...done };
        });
        if (!moved) return { stamped };
      }
      return { busy: true };
    });
  }

  async function readRemote() {
    const all = await sync.get(null);
    const own = Object.fromEntries(Object.entries(all || {}).filter(([k]) => isSyncKey(k)));
    return { all: own, others: Object.fromEntries(Object.entries(all || {}).filter(([k]) => !isSyncKey(k))) };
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
    const state = await readState();
    if (!state.on || !state.deviceId) return { off: true };
    let remote;
    try {
      remote = await readRemote();
    } catch {
      return finish({ at: t, ok: false, error: 'unavailable' });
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
      await local.updateMany(readKeys(), (cur) => {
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
          await sync.set(fitted.encoded.items);
          const stale = staleKeys(remote.all, fitted.encoded.items);
          if (stale.length) await sync.remove(stale);
        } catch (e) {
          return finish({ at: t, ok: false, error: /quota/i.test(String(e?.message)) ? 'quota' : 'unavailable', got });
        }
      }
      return finish({ at: t, ok: true, error: '', got, leftOut: leftOut.filter((col) => collectionNamed(col)), bytes, kept: [...new Set(reports.map((x) => x.col))] });
    }
    await soon(1);
    return finish({ at: t, ok: false, error: 'busy' });
  }

  const run = (reason = 'now') => withLock(() => runOnce(reason), { wait: reason === 'now' });

  async function status() {
    const state = await readState();
    let available = true;
    try { await sync.get(null); } catch { available = false; }
    return { on: state.on, lastSync: state.lastSync, available, device: deviceName() };
  }

  // Turned on: this computer gets its id, its data is stamped as it is now (not as changes), and it syncs at once.
  async function turnOn() {
    await saveState((s) => ({ on: true, deviceId: s.deviceId || newDeviceId() }));
    await schedule(await readState());
    await run('on');
    return status();
  }

  // Turned off: no more syncs, this computer's ledger forgotten (turned on again, its data counts as it is then). The copy
  // stays for the other computers (removeCopy deletes it).
  async function turnOff() {
    await withLock(async () => {
      await local.updateMany([SYNC_KEYS.state, SYNC_KEYS.ledger], (cur) => ({ [SYNC_KEYS.state]: { ...stateOf(cur[SYNC_KEYS.state]), on: false }, [SYNC_KEYS.ledger]: null }));
    }, { wait: true });
    await schedule({ on: false });
    return status();
  }

  // The synced copy deleted from the browser's sync (every computer's), only PO Boost's.
  async function removeCopy() {
    await withLock(async () => {
      const { all } = await readRemote();
      const keys = Object.keys(all);
      if (keys.length) await sync.remove(keys);
      await local.updateMany([SYNC_KEYS.ledger], () => ({ [SYNC_KEYS.ledger]: null }));
    }, { wait: true });
    return status();
  }

  // As this worker starts, or the browser: synced if the last sync is more than a day old.
  async function onStart() {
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

  // Local storage changed: this computer's changes stamped a moment later. Reset (all data deleted): off, alarms gone.
  let stampTimer = null;
  function onLocalChanged(changes) {
    if (changes[SYNC_KEYS.state] && !changes[SYNC_KEYS.state].newValue) { schedule({ on: false }).catch(() => {}); return; }
    if (!DATA_KEYS.some((k) => changes[k])) return;
    clearTimeout(stampTimer);
    stampTimer = setTimeout(() => { stampLocal().catch(() => {}); }, STAMP_DELAY_MS);
  }

  // The browser's sync changed: another computer synced (this one's own writes say its id).
  async function onSyncChanged(changes) {
    const meta = changes['pbSync.meta']?.newValue;
    if (!meta) return;
    const state = await readState();
    if (state.on && meta.by !== state.deviceId) await soon(REMOTE_SOON_MIN);
  }

  return { run, stampLocal, status, turnOn, turnOff, removeCopy, onStart, onAlarm, onLocalChanged, onSyncChanged, readState };
}
