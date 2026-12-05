// Build configuration. Development builds overwrite this file (dev/scripts/build-dev.mjs) with the local mock's
// organization settings; a released PO Boost has none: its first start asks for them (views/setup.js, lib/org-config.js).
export const CONFIG = Object.freeze({
  environment: 'production',
  org: null,
});
