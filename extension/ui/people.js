// Colleagues' names on screen (1.66, lib/people.js): "First LAST" wherever PO Boost knows a login's name, the login
// otherwise (and always on hover and for screen readers). app.js keeps what this browser knows here (setPeople) and says
// 'change' on `peopleEvents`; anything can ask, with or without PO Boost's ctx.
import { h } from './dom.js';
import { nameOf, firstNameOf, loginKey, useKnownPeople, knownName } from '../lib/people.js';

let known = {};
export const peopleEvents = new EventTarget();

// What this browser knows now (app.js, at start and as it changes).
export function setPeople(map) {
  known = map && typeof map === 'object' ? map : {};
  useKnownPeople(known);
  peopleEvents.dispatchEvent(new Event('change'));
}
export const peopleNow = () => known;

// `login`'s name ("First LAST"), else the login as given; '' for none.
export const personName = (ctx, login) => nameOf(ctx?.people || known, login) || String(login ?? '').trim();
// Without PO Boost's ctx (lists' cells, texts).
export const nameOfLogin = (login) => personName(null, login);
// `login`'s name when known, else '' (exports' name columns, lib/people.js).
export { knownName };
// `login`'s first name when known, else its name or login (a message's greeting).
export const personFirstName = (login) => firstNameOf(known, login) || nameOfLogin(login);
// Whether `login`'s name is known.
export const hasName = (login) => !!nameOf(known, login);

// An owner (lib/owner.js ownerOf: `name` '' when none was given) with the name this browser knows for its login.
export const namedOwner = (owner) => (owner && !owner.name && knownName(owner.login) ? { ...owner, name: knownName(owner.login) } : owner);

// A login as shown: its name, the login on hover (its title); the login alone when its name is not known.
export function personEl(login, { cls = '', testId = 'login-name' } = {}) {
  const code = String(login ?? '').trim();
  const name = knownName(code);
  return h('span', {
    class: `${name ? 'pp-name' : ''} ${cls}`.trim() || null, title: name ? code : null, 'data-testid': testId, 'data-login': loginKey(code) || null,
  }, name || code);
}
