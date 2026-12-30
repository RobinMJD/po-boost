// What was read for the person whose data this browser keeps, kept for the browser session only (chrome.storage.session):
// VDoc's invoices (lib/vdoc/service.js) and the popup's counts (popup.js). Each copy says whose it is and from which data
// (their ID, the lock's and the reset's generations, lib/store.js): used for them only, thrown away otherwise (1.100).
import * as store from './store.js';
import { personId } from './data-owner.js';

const session = () => globalThis.chrome.storage.session;

// `owner`: the person's ID as it was when the reading started. Checked and written in one step, which start fresh waits
// for before it clears the session, or comes after: then nothing is written.
export async function keepCopy(key, value, owner) {
  const who = personId(owner);
  const from = store.adoptedMark();
  if (!who || !from) return;
  await store.whileOurs(() => session().set({ [key]: { owner: who, data: from.data, lock: from.lock, value } }), from);
}

export async function keptCopy(key, owner) {
  const copy = (await session().get(key))[key];
  if (copy === undefined) return null;
  const from = store.adoptedMark();
  if (from && personId(owner) && copy?.owner === personId(owner) && copy.data === from.data && copy.lock === from.lock && await store.stillOurs(from)) return copy.value ?? null;
  await session().remove(key);
  return null;
}
