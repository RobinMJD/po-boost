// What waits in this browser to be written in Talentia (lib/waiting.js, 1.98): for which Talentia, and by whom.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ledgerSince, madeByOther, mayWrite, withKnownOrigin } from '../../../extension/lib/waiting.js';

const A = 'https://erp.example.test';
const B = 'https://other.example.test';

describe('what waits to be written in Talentia', () => {
  it('is written only in its own Talentia, by who made it', () => {
    const me = { login: 'JDOE' };
    assert.equal(mayWrite({ origin: A, by: { login: 'jdoe' } }, { origin: A, user: me }), true);
    assert.equal(mayWrite({ origin: A, by: null }, { origin: A, user: me }), true);
    assert.equal(mayWrite({ origin: B, by: { login: 'jdoe' } }, { origin: A, user: me }), false);
    assert.equal(mayWrite({ origin: '', by: { login: 'jdoe' } }, { origin: A, user: me }), false);
    assert.equal(mayWrite({ origin: A, by: { login: 'asmith' } }, { origin: A, user: me }), false);
    // Who is connected not known: only what says nobody made it.
    assert.equal(mayWrite({ origin: A, by: { login: 'jdoe' } }, { origin: A, user: { login: '' } }), false);
    assert.equal(mayWrite({ origin: A, by: null }, { origin: A, user: { login: '' } }), true);
    assert.equal(madeByOther({ by: { login: 'asmith' } }, { login: '' }), false);
  });

  it('from 1.97 and before is this Talentia’s only when made since its ledger started', () => {
    const pos = { x: { firstSeen: 200 }, y: { firstSeen: 100 } };
    const items = { old: { at: 50 }, mine: { at: 150 }, other: { at: 150, origin: B } };
    const known = (o) => withKnownOrigin(items, { origin: A, since: ledgerSince(pos, o) });
    assert.deepEqual(known({ keptFor: `${A}/x`, url: `${A}/y` }), { ...items, mine: { at: 150, origin: A } });
    assert.deepEqual(known({ url: A }).mine.origin, A);
    // The Talentia before was never cleared, or nothing says since when: none is.
    assert.deepEqual(known({ keptFor: B, url: A }), items);
    assert.equal(ledgerSince({}, { url: A }), Infinity);
  });
});
