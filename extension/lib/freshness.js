// Data freshness (1.66, ui/freshness.js): how old what PO Boost shows is, from when each source was last read. Pure.
//   sources  [{ id, on (used), at (ms of its last read, null: none), reading }]
export const SOURCES = Object.freeze(['lists', 'full', 'vdoc']);
const MIN = 60e3;

// How old a read of `at` is at `now`: { unit: 'now' (under a minute) | 'min' | 'h' | 'day', n } (whole units, rounded
// down); null without a read.
export function ageOf(at, now = Date.now()) {
  if (!(Number(at) > 0)) return null;
  const ms = Math.max(0, now - at);
  if (ms < MIN) return { unit: 'now', n: 0 };
  if (ms < 60 * MIN) return { unit: 'min', n: Math.floor(ms / MIN) };
  if (ms < 24 * 60 * MIN) return { unit: 'h', n: Math.floor(ms / (60 * MIN)) };
  return { unit: 'day', n: Math.floor(ms / (24 * 60 * MIN)) };
}

// What the chip says of `sources`: `reading` while one used is being read; else `at`, the oldest last read among those
// used and read (null: none read yet). `shown`: whether there is anything to say.
export function freshnessOf(sources) {
  const used = (sources || []).filter((s) => s?.on);
  const reading = used.some((s) => s.reading);
  const times = used.map((s) => Number(s.at)).filter((at) => at > 0);
  const at = times.length ? Math.min(...times) : null;
  return { reading, at, shown: reading || at != null };
}
