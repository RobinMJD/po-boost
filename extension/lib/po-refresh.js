// What a PO's page's Refresh reads besides Talentia (1.83, views/po-details.js): hooks a part of PO Boost adds, each
// called with the PO when it is refreshed, `{ fresh: true }` asking it to read live (a service's PO information or
// receipt plan items: without If-None-Match, never a 304 from what it kept). None added: nothing done.
//   hooks.add(fn)        fn(order, { fresh: true }) → Promise (rejected: what it reads could not be read); returns a
//                        function that removes it
//   hooks.run(order)     every hook at once; resolves to the reasons of those that failed, [] when none did
export function poRefreshHooks() {
  const hooks = new Set();
  return {
    add(fn) {
      if (typeof fn !== 'function') return () => {};
      const own = (order, options) => fn(order, options);
      hooks.add(own);
      return () => { hooks.delete(own); };
    },
    get size() { return hooks.size; },
    async run(order) {
      const results = await Promise.allSettled([...hooks].map((fn) => Promise.resolve().then(() => fn(order, { fresh: true }))));
      return results.filter((r) => r.status === 'rejected').map((r) => r.reason);
    },
  };
}
