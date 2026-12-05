// Sign-in tabs (1.44). Every sign-in PO Boost starts (Talentia, VDoc) opens in a tab of a temporary "PO Boost" tab group,
// next to PO Boost's tab, without taking the focus: the group is collapsed, and goes when its last tab closes.
//   open(url)    the tab, in the background, in the group (made again when it is gone)
//   show(tabId)  the tab brought forward (its group expanded, its window focused): for a step only the user can take
//   close(tabId) the tab closed
//   back()       PO Boost's own tab brought forward again
// Without tab groups (an older browser, or the API refused), the tab opens in the background all the same.
//
// A sign-in page waiting for the user (Microsoft's account choice, a code, "Stay signed in?") is told apart from pages
// passing the browser on by `idleWatch`: a page of the tab that finished loading, is not one the flow handles, and
// starts no other load within `idleMs` is waiting for someone.
export const AUTH_GROUP = Object.freeze({ title: 'PO Boost', color: 'blue' });
export const AUTH_IDLE_MS = 2500;

export function createAuthTabs({ api, title = AUTH_GROUP.title, color = AUTH_GROUP.color, log = () => {} } = {}) {
  let groupId = null;
  let home = null;

  // PO Boost's own tab (where the user started the sign-in), once known.
  async function self() {
    let me = null;
    try {
      me = api.tabs.getCurrent ? await api.tabs.getCurrent() : null;
    } catch { /* not in a tab */ }
    if (me?.id != null) home = { id: me.id, windowId: me.windowId, index: me.index };
    return me || null;
  }

  async function intoGroup(tab) {
    if (!api.tabs.group || !api.tabGroups?.update) return;
    try {
      const kept = groupId != null ? await api.tabGroups.get(groupId).catch(() => null) : null;
      const same = kept && kept.windowId === tab.windowId;
      groupId = await api.tabs.group(same ? { tabIds: [tab.id], groupId } : { tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
      await api.tabGroups.update(groupId, { title, color, collapsed: true });
    } catch (err) {
      log({ level: 'info', label: 'sign-in tab group', error: String(err?.message || err) });
    }
  }

  async function open(url) {
    const me = await self();
    const where = me?.windowId != null ? { windowId: me.windowId, ...(Number.isInteger(me.index) ? { index: me.index + 1 } : {}) } : {};
    const tab = await api.tabs.create({ url, active: false, ...where });
    await intoGroup(tab);
    return tab;
  }

  async function show(tabId) {
    const tab = await api.tabs.get(tabId).catch(() => null);
    if (!tab) return false;
    if (tab.groupId != null && tab.groupId >= 0) await api.tabGroups?.update(tab.groupId, { collapsed: false }).catch(() => {});
    await api.tabs.update(tabId, { active: true }).catch(() => {});
    if (tab.windowId != null) await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return true;
  }

  const close = (tabId) => api.tabs.remove(tabId).catch(() => {});

  async function back() {
    const me = home || await self();
    if (!me) return;
    await api.tabs.update(me.id, { active: true }).catch(() => {});
    if (me.windowId != null) await api.windows.update(me.windowId, { focused: true }).catch(() => {});
  }

  return { open, show, close, back };
}

// `onIdle()` once a page of the tab finished loading and nothing else started for `idleMs`; `loading()` and `stop()`
// cancel it.
export function idleWatch(onIdle, idleMs = AUTH_IDLE_MS) {
  let timer = null;
  const stop = () => { clearTimeout(timer); timer = null; };
  return {
    loading: stop,
    stop,
    settled() {
      stop();
      timer = setTimeout(() => { timer = null; onIdle(); }, idleMs);
    },
  };
}
