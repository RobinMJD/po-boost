// extension/lib/talentia/http.js: an answer is never read past its limit (1.64.4: files had one, pages did not).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTransport, ErrorKind, cappedText } from '../../../extension/lib/talentia/http.js';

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

describe('cappedText (1.81: the settings link read with a cap while it downloads)', () => {
  // An answer without Content-Length, in chunks of 1 KB: how many were pulled tells whether the read stopped at the cap.
  const streamed = (chunks) => {
    let pulled = 0;
    const body = new ReadableStream({
      pull(c) {
        if (pulled >= chunks) return c.close();
        pulled += 1;
        c.enqueue(new TextEncoder().encode('x'.repeat(1024)));
      },
    }, { highWaterMark: 0 });
    return { res: new Response(body), pulled: () => pulled };
  };

  it('stops past the cap, without reading the rest', async () => {
    const big = streamed(1000);
    assert.equal(await cappedText(big.res, 4096), null);
    assert.ok(big.pulled() <= 6, `read ${big.pulled()} KB of 1,000`);
  });

  it('reads an answer within the cap whole', async () => {
    assert.equal((await cappedText(streamed(3).res, 4096)).length, 3072);
  });
});
