// In the demo (1.64), the addresses its made-up data points to (its Talentia and VDoc, an invoice's Yooz page) lead
// nowhere real: they are never opened in a tab (ui/open.js, app.js).
let blocked = [];

export function setDemoAddresses(origins) {
  blocked = (origins || []).filter(Boolean).map(String);
}

export function demoAddress(url) {
  if (!blocked.length) return false;
  try {
    const origin = new URL(String(url), 'https://invalid.invalid').origin;
    return blocked.includes(origin);
  } catch {
    return false;
  }
}
