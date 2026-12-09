// The made-up people of the Talentia mock and the demo (1.66): each user's login and name as Talentia writes it (USERS'
// list and a PO's view: "LAST First" mostly) and as VDoc does ("First LAST"). Every name, e-mail and right here is
// fictional; a login not listed gets a name made from it.
export const DEMO_PEOPLE = Object.freeze({
  jdoe: ['DOE', 'John'], asmith: ['SMITH', 'Anna'], bdurand: ['DURAND', 'Bruno'], cleroy: ['LEROY', 'Claire'], kmiller: ['MILLER', 'Kate'],
  tnguyen: ['NGUYEN', 'Tam'], adam: ['ADAM', 'Paul'], morgan: ['MORGAN', 'Alex'],
});
// Users written otherwise, as USERS lists a few (docs §7.9): logins longer than Talentia's lists keep (10 characters),
// two of them starting the same, a name already "First LAST", one in capitals only.
export const DEMO_WRITTEN = Object.freeze({
  mvanderberg: 'VAN DER BERG Marie', jmartinezlopez: 'MARTINEZ LOPEZ Javier', jmartinezlucas: 'MARTINEZ Lucas', pmorel: 'Pierre MOREL',
  helpdesk: 'HELPDESK FINANCE',
});
const LIST_LOGIN = 10;
const keyOf = (login) => String(login ?? '').trim().toLowerCase();
const known = () => [...Object.keys(DEMO_PEOPLE), ...Object.keys(DEMO_WRITTEN)];
// The users whose login a list's cut `k` (10 characters) may be.
const startingWith = (k) => (k.length === LIST_LOGIN ? known().filter((u) => u.length > LIST_LOGIN && u.startsWith(k)) : []);

// The made-up user a list's `login` is (a cut login: the one user whose login starts so), or ''.
export function demoUserOf(login) {
  const k = keyOf(login);
  if (!k) return '';
  if (DEMO_PEOPLE[k] || DEMO_WRITTEN[k]) return k;
  const users = startingWith(k);
  return users.length === 1 ? users[0] : '';
}

const partsOf = (k) => DEMO_PEOPLE[k] || [k.toUpperCase(), k.charAt(0).toUpperCase() + k.slice(1)];

// As Talentia writes it ("LAST First", or as written), '' without a login.
export function talentiaNameOf(login) {
  const k = keyOf(login);
  if (!k) return '';
  const u = demoUserOf(k) || k;
  if (DEMO_WRITTEN[u]) return DEMO_WRITTEN[u];
  const [last, first] = partsOf(u);
  return `${last} ${first}`;
}
// As VDoc writes it ("First LAST", or as written), '' without a login.
export function vdocNameOf(login) {
  const k = keyOf(login);
  if (!k) return '';
  const u = demoUserOf(k) || k;
  if (DEMO_WRITTEN[u]) return DEMO_WRITTEN[u];
  const [last, first] = partsOf(u);
  return `${first} ${last}`;
}

// USERS' rows (§7.9: objects, the login in capitals): every made-up user, and each of `logins` (those the POs name) that
// is none of them (a cut login of a made-up user aside), with made-up fields of the kind a real row holds besides (an
// e-mail, rights, groups, dates…), which PO Boost must never keep.
export function demoUserRows(logins = []) {
  const ids = new Set(known());
  for (const login of logins) {
    const k = keyOf(login);
    if (k && !demoUserOf(k) && !startingWith(k).length) ids.add(k);
  }
  return [...ids].sort().map((k, i) => {
    const name = talentiaNameOf(k);
    return {
      id: k.toUpperCase(), name, description: name, active: i % 3 !== 2, email: `${k}@users.example.invalid`, phone: '', alternateId: '', initialName: '',
      initialGivenName: '', lastLoginDate: '2026-12-01 09:00:00', creationDate: '2020-01-06 08:00:00', lastModifiedBy: 'FAKEADMIN',
      lastModifiedDate: '2026-11-02 10:00:00', groups: 'FAKE-GROUP-BUYERS', profiles: 'FAKE-PROFILE-PURCHASING',
      rights: 'FAKE-RIGHT-ENGDE;FAKE-RIGHT-ENRDE;FAKE-RIGHT-USERS', localpassword: 'FAKE-LOCAL-PASSWORD-FLAG', domain: 'FAKE-DOMAIN', saasDomain: 'fake-saas',
    };
  });
}
