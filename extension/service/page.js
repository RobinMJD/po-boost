// PO Boost's page script on a service's own site (1.75, docs/companion.md): registered for that one origin only, after the
// user allowed PO Boost there (Settings & help → Services, or the toolbar popup), in the top frame, in the browser's
// isolated world (the page's scripts cannot see or call it). It does two things, and nothing else:
//   1. the page channel (`companion/1`): answers the page's `hello` (after asking PO Boost) and passes the page's `offer`
//      on to PO Boost, which opens its own review; carries PO Boost's `result` back (counts only), and (1.82) its
//      `progress` while it still works on the offer (a step and counts);
//   2. same-origin requests PO Boost asks for: `fetch(sameOriginUrl(path), { credentials: 'same-origin', redirect:
//      'manual' })` (an absolute address on this origin, 1.75.1), with `X-Companion: po-boost/1` and (1.82) PO Boost's
//      version, `X-Companion-Version`, on a POST the antiforgery
//      token (read just before, never kept) and the manifest's fixed headers. Paths are relative to this site only;
//      answers are size-limited and say this origin.
// It never reads the page's content, its forms or what the site keeps in the browser, and never calls another origin.
// Of what PO Boost keeps, it reads two things (1.100), right before each request: whether its data was locked because
// another person signed in (`dataLock`, lib/data-owner.js), and which data it is (`dataGeneration`, new once all of it was
// deleted). Locked, no longer the data of the page that asked, or not known: nothing is sent.
// It says it is ready as it starts (1.77.1, `svc-ready`): PO Boost's own requests go to the service's tabs where it is,
// whatever the page said. Started again in a page where it already runs (PO Boost reloaded or updated meanwhile, its
// earlier copy cut off from it), the copy still connected only says ready again.
(() => {
  if (window.top !== window) return;
  const before = globalThis.poBoostCompanionPage;
  if (before && typeof before.alive === 'function' && before.alive()) {
    before.ready();
    return;
  }
  const alive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };
  const ready = () => {
    try {
      chrome.runtime.sendMessage({ kind: 'svc-ready', url: location.href }).catch(() => {});
    } catch { /* cut off from PO Boost: a newer copy answers */ }
  };
  globalThis.poBoostCompanionPage = { alive, ready };
  // The service's origin, taken at document_start: every request goes there, whatever the page does later (a <base>
  // element it adds changes how relative addresses resolve, even here).
  const ORIGIN = location.origin;
  const EXT = `chrome-extension://${chrome.runtime.id}/`;
  const MAX_MESSAGE = 64 * 1024;
  const MAX_BODY = 2 * 1024 * 1024;
  const TOKEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
  const HEADER_RE = /^X-[A-Za-z0-9-]{1,60}$/;
  const SEGMENT_RE = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,99}$/;
  const QUERY = { month: /^\d{4}-(0[1-9]|1[0-2])$/, personId: /^[A-Za-z0-9-]{1,64}$/, po: /^\d{1,12}$/, company: /^[A-Za-z0-9_-]{1,20}$/, line: /^\d{1,12}$/, fy: /^\d{4}$/, acknowledgeClosedPeriod: /^true$/ };
  // PO Boost's version (1.82), sent with every request: `X-Companion-Version`.
  const VERSION = (() => {
    try {
      const v = String(chrome.runtime.getManifest().version || '');
      return /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v : null;
    } catch {
      return null;
    }
  })();
  const baseHeaders = () => ({ 'X-Companion': 'po-boost/1', ...(VERSION ? { 'X-Companion-Version': VERSION } : {}), Accept: 'application/json' });
  // The page's nonce, from its latest hello this page load, once PO Boost acknowledged it.
  let nonce = null;

  const sizeOf = (v) => {
    try {
      return new TextEncoder().encode(JSON.stringify(v)).length;
    } catch {
      return Infinity;
    }
  };
  const randomId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const post = (type, payload) => window.postMessage({ channel: 'companion', v: 1, type, id: randomId(), nonce, payload }, ORIGIN);

  // ---- the page channel: its own window, this origin, the channel and version, 64 KB at most; anything else ignored.
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const d = event.data;
    if (!d || typeof d !== 'object' || d.channel !== 'companion' || d.v !== 1) return;
    if (d.type !== 'hello' && d.type !== 'offer') return;
    if (sizeOf(d) > MAX_MESSAGE || !TOKEN_RE.test(String(d.id ?? '')) || !NONCE_RE.test(String(d.nonce ?? ''))) return;
    if (d.type === 'hello') {
      const asked = d.nonce;
      // Its context (1.76: what the user looks at), passed on as given: PO Boost checks it.
      const context = d.payload && typeof d.payload === 'object' ? d.payload.context ?? null : null;
      // The page it is said on (1.76.1): this frame's address now (an app's in-app navigation changes it; the browser's
      // record of the sender keeps the first address of the load).
      chrome.runtime.sendMessage({ kind: 'svc-hello', id: d.id, nonce: asked, context, url: location.href }).then((answer) => {
        if (!answer || answer.ok !== true) return;
        nonce = asked;
        post('hello-ack', { product: 'PO Boost', version: String(answer.version || ''), protocols: [1], configured: true });
      }, () => {});
      return;
    }
    // An offer: only with the nonce PO Boost acknowledged.
    if (!nonce || d.nonce !== nonce) return;
    const payload = d.payload && typeof d.payload === 'object' ? { action: d.payload.action, month: d.payload.month, scope: d.payload.scope ?? null } : null;
    chrome.runtime.sendMessage({ kind: 'svc-offer', id: d.id, nonce: d.nonce, payload }).then((answer) => {
      if (answer && answer.status === 'failed') post('result', { action: String(payload?.action || ''), status: 'failed', summary: String(answer.summary || '').slice(0, 200) });
    }, () => {});
  });

  // ---- PO Boost's own requests: from PO Boost's pages or its background only.
  const pathOk = (p) => {
    if (typeof p !== 'string' || p.length > 300 || !p.startsWith('/') || p.startsWith('//') || /[\\#\s]/.test(p) || /%(2e|2f|5c|00)/i.test(p)) return false;
    const [path, search, ...more] = p.split('?');
    if (more.length) return false;
    const parts = path.split('/').slice(1);
    if (parts.some((s, i) => !(s === '' && i === parts.length - 1) && (!SEGMENT_RE.test(s) || /^\.+$/.test(s)))) return false;
    // The month, (1.76) a plan's scope: a person, a PO, a PO line, and (1.89) a year; each by its pattern, nothing else.
    if (search) for (const [k, v] of new URLSearchParams(search)) if (!Object.hasOwn(QUERY, k) || !QUERY[k].test(v)) return false;
    return true;
  };
  // The absolute address of `path` on the service's own origin (never resolved against the page's base address), or a
  // refusal: the only argument `fetch` is ever given here.
  function sameOriginUrl(path) {
    const url = new URL(path, `${ORIGIN}/`);
    if (url.origin !== ORIGIN) throw new Error('refused');
    return url.href;
  }
  const fromOrigin = (res) => {
    try {
      return !res.url || new URL(res.url).origin === ORIGIN;
    } catch {
      return false;
    }
  };
  async function readText(res, max) {
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > max) {
      await res.body?.cancel?.().catch(() => {});
      throw new Error('large');
    }
    // Counted in bytes as it arrives, and read no further than the limit (as lib/talentia/http.js cappedText).
    const reader = res.body?.getReader?.();
    if (!reader) {
      const text = await res.text();
      if (new TextEncoder().encode(text).length > max) throw new Error('large');
      return text;
    }
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        throw new Error('large');
      }
      text += decoder.decode(value, { stream: true });
    }
  }
  // Whether PO Boost's data is still that of the page that asked (`from`: the generations it knows, `lock` and `data`).
  async function stillOurs(from) {
    try {
      const { dataLock, dataGeneration } = await chrome.storage.local.get(['dataLock', 'dataGeneration']);
      return dataLock?.locked !== true && (dataLock?.generation ?? null) === (from.lock ?? null) && (dataGeneration ?? null) === (from.data ?? null);
    } catch {
      return false;
    }
  }
  async function request(req, from) {
    if (!req || !['GET', 'POST'].includes(req.method) || !pathOk(req.path)) return { refused: true };
    const max = Number.isInteger(req.max) && req.max > 0 && req.max <= MAX_BODY ? req.max : 64 * 1024;
    const headers = baseHeaders();
    if (req.method === 'GET' && typeof req.etag === 'string' && req.etag.length <= 200 && !/[\r\n]/.test(req.etag)) headers['If-None-Match'] = req.etag;
    let body;
    if (req.method === 'POST') {
      const fixed = req.post && typeof req.post.headers === 'object' && req.post.headers ? req.post.headers : {};
      for (const [k, v] of Object.entries(fixed).slice(0, 10)) if (HEADER_RE.test(k) && !/^x-companion(-version)?$/i.test(k) && typeof v === 'string' && v.length <= 100 && !/[^\x20-\x7e]/.test(v)) headers[k] = v;
      const anti = req.post?.antiforgery;
      if (anti && pathOk(anti.path) && !anti.path.includes('?') && HEADER_RE.test(String(anti.header)) && /^[A-Za-z0-9_]{1,40}$/.test(String(anti.field))) {
        if (!(await stillOurs(from))) return { status: 0, locked: true };
        // Read the moment it is needed, never kept.
        const res = await fetch(sameOriginUrl(anti.path), { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: baseHeaders() });
        if (res.type === 'opaqueredirect' || res.redirected || !fromOrigin(res)) return { status: 0, redirected: true };
        if (!res.ok) return { status: res.status, text: await readText(res, 64 * 1024).catch(() => '') };
        let token = null;
        try {
          token = JSON.parse(await readText(res, 64 * 1024))?.[anti.field];
        } catch { token = null; }
        if (typeof token !== 'string' || !token || token.length > 2000 || /[\r\n]/.test(token)) return { status: 0, antiforgery: true };
        headers[anti.header] = token;
      }
      if (typeof req.idempotencyKey === 'string' && /^[A-Za-z0-9:._-]{1,200}$/.test(req.idempotencyKey)) headers['Idempotency-Key'] = req.idempotencyKey;
      if (req.body && req.body.json && typeof req.body.json === 'object') {
        body = JSON.stringify(req.body.json);
        if (body.length > MAX_BODY) return { refused: true };
        headers['Content-Type'] = 'application/json';
      } else if (req.body && req.body.file && typeof req.body.file.text === 'string' && req.body.file.text.length <= MAX_BODY && /^[\w.-]{1,100}$/.test(String(req.body.file.name))) {
        body = new FormData();
        body.append('files', new Blob([req.body.file.text], { type: 'application/json' }), req.body.file.name);
      }
    }
    if (!(await stillOurs(from))) return { status: 0, locked: true };
    try {
      const res = await fetch(sameOriginUrl(req.path), { method: req.method, credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers, body });
      if (res.type === 'opaqueredirect' || res.redirected || !fromOrigin(res)) return { status: 0, redirected: true };
      const text = res.status === 204 || res.status === 304 ? '' : await readText(res, max);
      return { status: res.status, etag: res.headers.get('etag') || null, contentType: res.headers.get('content-type') || '', text };
    } catch (err) {
      // A POST that left: whether the service did it is not known (an answer too large to read did arrive).
      if (req.method === 'POST' && err?.message !== 'refused') return { status: 0, unknown: true };
      throw err;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    // PO Boost only: its own id, and one of its pages (or its background), never a page of a site.
    if (sender.id !== chrome.runtime.id || typeof sender.url !== 'string' || !sender.url.startsWith(EXT)) return false;
    if (!msg || typeof msg !== 'object') return false;
    // Meant for this origin only (1.75.2): the tab may have gone to another site since PO Boost checked it.
    if ((msg.kind === 'svc-fetch' || msg.kind === 'svc-result' || msg.kind === 'svc-progress') && msg.origin !== ORIGIN) {
      respond({ status: 0, refused: true, otherOrigin: true, origin: ORIGIN });
      return false;
    }
    if (msg.kind === 'svc-fetch') {
      // Every answer says which origin it comes from (PO Boost checks it is the service's).
      request(msg.req, { lock: msg.lock, data: msg.data }).then((answer) => respond({ ...answer, origin: ORIGIN }), (err) => respond({
        status: 0, origin: ORIGIN, ...(err?.message === 'refused' ? { refused: true } : { network: true, large: err?.message === 'large' }),
      }));
      return true;
    }
    if (msg.kind === 'svc-result') {
      // The result of an offer this page made: counts only, to the page's own window, with its nonce.
      if (nonce && msg.nonce === nonce && typeof msg.action === 'string' && ['done', 'cancelled', 'failed'].includes(msg.status)) {
        post('result', { action: msg.action.slice(0, 40), status: msg.status, summary: String(msg.summary || '').slice(0, 200) });
      }
      respond({ ok: true });
      return false;
    }
    if (msg.kind === 'svc-progress') {
      // PO Boost still works on an offer this page made (1.82, `progress`): its step and counts only, with its nonce.
      const n = (v) => Number.isInteger(v) && v >= 0 && v <= 1e6;
      if (nonce && msg.nonce === nonce && ['sendSnapshot', 'reviewPlan'].includes(msg.action) && ['reading', 'review', 'sending'].includes(msg.step)) {
        post('progress', { action: msg.action, step: msg.step, ...(n(msg.done) && n(msg.total) && msg.done <= msg.total ? { done: msg.done, total: msg.total } : {}) });
      }
      respond({ ok: true });
      return false;
    }
    if (msg.kind === 'svc-ping') {
      respond({ ok: true, origin: ORIGIN });
      return false;
    }
    return false;
  });
  ready();
  // Back from the browser's page cache: said again.
  window.addEventListener('pageshow', (event) => { if (event.persisted) ready(); });
})();
