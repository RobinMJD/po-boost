// Talentia portal (/talentiaAdmin, "Mes applications"). Its SSO signs in to the portal only: Talentia Finance gets its
// own session when it is opened from the portal's Finance tile, a link to /talentiaAdmin/SSOServlet?parm=… (docs §3.2).
// Everything here is read-only: the same three GETs the portal page makes to draw its tiles.
import { createTransport, parseJsonOrThrow, TalentiaError, ErrorKind } from './http.js';
import { decodeEntities } from './parse.js';

export const PORTAL_PAGE = '/talentiaAdmin/pages/index.jsf';
const REST = '/talentiaAdmin/resource/rest';
const TILE_LINK = '/talentiaAdmin/SSOServlet';

// MyApps HTML: <div class="tf-counter__tile …" title="TFIN3"><a href="https://…/talentiaAdmin/SSOServlet?parm=…" …>
// … <span aria-label="FINANCE_ACME_PROD" …>FINANCE_ACME_PROD</span> … </a>. title = application, label = environment group.
export function parseAppTiles(html, origin) {
  const tiles = [];
  const re = /title="([^"]*)"\s*>\s*<a\b[^<>]*\bhref="([^"]+)"[^<>]*>([\s\S]*?)<\/a>/gi;
  for (const m of String(html || '').matchAll(re)) {
    let url;
    try {
      url = new URL(decodeEntities(m[2]), origin);
    } catch {
      continue;
    }
    // Only Talentia's own hand-off links on this host: the sign-in window is sent there.
    if (url.origin !== origin || url.pathname !== TILE_LINK) continue;
    const label = /aria-label="([^"]*)"/i.exec(m[3])?.[1] || '';
    tiles.push({ app: decodeEntities(m[1]), label: decodeEntities(label), url: url.toString() });
  }
  return tiles;
}

// TFIN* is Talentia Finance (TFIN3 in production). (VDoc has its own sign-in: lib/vdoc/connect.js.)
export const pickFinanceTile = (tiles) => tiles.find((t) => /^TFIN/i.test(t.app)) || tiles.find((t) => /FINANCE/i.test(t.label)) || null;

export const findFinanceEntry = (opts) => findPortalTile({ ...opts, pick: pickFinanceTile });

// A tile of the portal, read like the portal page does: user → home tab gadgets (token) → MyApps tiles.
// Signed out of the portal → TalentiaError(SIGNED_OUT). No such tile → null.
export async function findPortalTile({ baseUrl, fetchImpl, log, pick }) {
  const http = createTransport({ baseUrl, fetchImpl, log });
  const rest = async (path, label) => parseJsonOrThrow(await http.request(`${REST}${path}`, {
    query: { _: Date.now() }, accept: 'json', ajax: true, label, timeoutMs: 15000,
  }), label);
  const login = (await rest('/userWS/currentUser', 'portal user'))?.currentUser?.login;
  if (!login) throw new TalentiaError(ErrorKind.PROTOCOL, 'The Talentia portal did not say who is signed in.', { i18n: { key: 'err.portalUser' } });
  const tabs = await rest(`/gadgets/getTabsForUser/${encodeURIComponent(login)}`, 'portal tabs');
  const gadgets = (tabs?.tabs?.tabs || []).flatMap((tab) => tab?.data || []);
  const myApps = gadgets.map((g) => String(g?.url || '')).find((u) => /\/applications\/myapps\.jsp\?/.test(u));
  const token = myApps ? new URL(myApps, http.origin).searchParams.get('jwtoken') : null;
  if (!token) return null;
  // The portal's gadget server fetches this without cookies; doing the same keeps the browser's cookies untouched.
  const res = await http.request('/talentiaAdmin/MyApps', {
    query: { jwtoken: token, contentType: 'html', up_theme: 'yeti', up_display: 'icon', up_env: '' },
    credentials: 'omit', label: 'portal applications', timeoutMs: 15000,
  });
  return pick(parseAppTiles(res.text, http.origin));
}
