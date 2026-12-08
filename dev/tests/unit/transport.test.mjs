// extension/lib/talentia/http.js: an answer is never read past its limit (1.64.4: files had one, pages did not).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTransport, ErrorKind } from '../../../extension/lib/talentia/http.js';

const ORIGIN = 'https://talentia.example';

async function rejection(promise) {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  return assert.fail('expected a rejection');
}

describe('a page or data read from Talentia or VDoc', () => {
  it('is never read past its limit: refused from its declared length, or cancelled as it streams', async () => {
    let cancelled = false;
    const respond = {
      declared: () => new Response('<html></html>', { headers: { 'content-type': 'text/html', 'content-length': '5000' } }),
      streamed: () => new Response(new ReadableStream({
        pull(c) { c.enqueue(new TextEncoder().encode('<p>Libellé</p>')); },
        cancel() { cancelled = true; },
      }), { headers: { 'content-type': 'text/html' } }),
      small: () => new Response('\ufeff<html><p>Libellé</p></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
      huge: () => new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': String(21 * 1024 * 1024) } }),
    };
    let next = 'declared';
    const http = createTransport({ baseUrl: ORIGIN, fetchImpl: async () => respond[next]() });
    const get = (opts = { maxTextBytes: 100 }) => http.request('/talentiafinance/page', opts);
    const refused = await rejection(get());
    // A page, not a file: said as such (err.tooLargePage).
    assert.deepEqual([refused.kind, refused.i18n.key], [ErrorKind.PROTOCOL, 'err.tooLargePage']);
    next = 'streamed';
    assert.equal((await rejection(get())).i18n.key, 'err.tooLargePage');
    assert.equal(cancelled, true, 'the rest never read');
    next = 'small';
    assert.equal((await get()).text, await respond.small().text(), 'read as res.text() reads it');
    next = 'huge';
    assert.deepEqual((await rejection(get({ accept: 'json' }))).i18n.params, { name: 'Talentia', mb: 20 }, 'any answer, 20 MB at most');
  });
});
