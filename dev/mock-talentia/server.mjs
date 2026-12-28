#!/usr/bin/env node
// The test copy of Talentia Finance and VDoc (extension/lib/demo/talentia.js) as an HTTP server on this computer, for
// PO Boost's tests and development. Never contacts a real host; feed it made-up data only.
//
//   node dev/mock-talentia/server.mjs --port 8787 [--auto-signed-in] [--latency 300] [--validate 500|200|fail] [--row-status production]
//   const mock = await startMockTalentia({ autoSignedIn: true }); … mock.setScenario({ validateResponse: 'fail' }); await mock.close();
//   const release = mock.hold(({ method, path, fn }) => fn === 'ENRDE'); … release();   (answers held until let go)
//
// Its scenario keys are listed at the top of extension/lib/demo/talentia.js. Listens on this computer only, unless
// allowRemote (--allow-remote). The control endpoints (/__mock/…) answer only with the secret it prints (header
// x-mock-secret). A request body over MAX_BODY is refused (413).
import './fixtures.mjs';
import zlib from 'node:zlib';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createState, handle, setScenario, resetState, expireAll, configureMock, MAX_BODY, DEFAULT_SCENARIO } from '../../extension/lib/demo/talentia.js';
import { MOCK_SIGN_IN } from './organization.mjs';

export { DEFAULT_SCENARIO };

// Talentia deflates the files of a download (observed); the browser's demo stores them.
configureMock({ deflateRaw: (data) => zlib.deflateRawSync(data) });

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export async function startMockTalentia(options = {}) {
  const { port = 0, host = '127.0.0.1', allowRemote = false, ...initial } = options;
  if (!allowRemote && !LOOPBACK.has(host)) throw new Error(`mock: ${host} is not this computer; allowRemote (--allow-remote) to listen there`);
  const state = createState(initial);
  const secret = crypto.randomBytes(16).toString('hex');
  // Requests held until the test lets them go (hold), then answered as usual: a state that would otherwise last only as
  // long as a delay is checked at leisure.
  const holds = new Set();
  // Files the tests serve at a path of their own (a settings link on an intranet, 1.74): { status, body, type }.
  const files = new Map();
  // The Talentia function (ENGDE, ENRDE) of the window a request names (its sessionId), when one was opened.
  const functionOf = (sid) => {
    for (const s of state.sessions.values()) {
      const fn = s.functions?.get(sid)?.fn;
      if (fn) return fn;
    }
    return null;
  };
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
          res.writeHead(413, { 'Content-Type': 'text/plain;charset=UTF-8', Connection: 'close' });
          res.end('Request body too large for the mock.');
          req.destroy();
          return;
        }
        chunks.push(chunk);
      }
      const body = new Uint8Array(Buffer.concat(chunks));
      const asked = new URL(req.url, 'http://mock.invalid');
      const served = files.get(asked.pathname + asked.search) || files.get(asked.pathname);
      if (served?.drop) {
        req.socket.destroy();
        return;
      }
      if (served) {
        res.writeHead(served.status, { 'Content-Type': served.type, 'Cache-Control': 'no-store' });
        res.end(served.body);
        return;
      }
      if (holds.size) {
        const url = new URL(req.url, 'http://mock.invalid');
        const request = { method: req.method, path: url.pathname, fn: functionOf(url.searchParams.get('sessionId')) };
        for (const held of [...holds]) if (held.match(request)) await held.released;
      }
      await handle(state, { method: req.method, url: req.url, headers: req.headers, body, origin: `http://${req.headers.host || host}` }, res, secret);
    } catch (err) {
      console.error('[mock-talentia]', err);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain;charset=UTF-8' });
      res.end(String(err?.stack || err));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const actualPort = server.address().port;
  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    secret,
    state,
    setScenario: (patch) => setScenario(state, patch),
    reset: () => resetState(state),
    // Serves `body` at `path`, with its query or whatever the query (answer `status`, or the connection dropped with `drop`) until unserve(path): a settings file at a link, for example.
    serve: (path, body, { status = 200, type = 'application/json;charset=UTF-8', drop = false } = {}) => { files.set(path, { status, body: String(body), type, drop }); },
    unserve: (path) => { files.delete(path); },
    expire: (scope) => expireAll(state, scope),
    // Holds every request `match({ method, path, fn })` chooses until release() is called.
    hold: (match) => {
      let release;
      const held = { match, released: new Promise((resolve) => { release = resolve; }) };
      holds.add(held);
      return () => {
        holds.delete(held);
        release();
      };
    },
    close: () => new Promise((resolve) => {
      holds.clear();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}

const isMain = (() => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '8787' },
      host: { type: 'string', default: '127.0.0.1' },
      'allow-remote': { type: 'boolean', default: false },
      'auto-signed-in': { type: 'boolean', default: false },
      latency: { type: 'string', default: '0' },
      validate: { type: 'string', default: '500' },
      'row-status': { type: 'string', default: 'refresh' },
    },
  });
  const mock = await startMockTalentia({
    port: Number(values.port), host: values.host, allowRemote: values['allow-remote'], autoSignedIn: values['auto-signed-in'], latencyMs: Number(values.latency) || 0,
    validateResponse: values.validate, rowStatus: values['row-status'],
  });
  console.log(`Mock Talentia Finance listening on ${mock.url}`);
  console.log(`  sign in : ${mock.url}/talentiaAuth/sso/${MOCK_SIGN_IN}/login?url=${mock.url}/talentiaAdmin/authentification.jsf&http-method=POST`);
  console.log(`  finance : ${mock.url}/talentiafinance/`);
  console.log(`  state   : ${mock.url}/__mock/state (header x-mock-secret: ${mock.secret})`);
  const stop = () => mock.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
