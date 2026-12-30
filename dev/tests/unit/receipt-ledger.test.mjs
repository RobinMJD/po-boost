// Receipt pages left open, recorded until left (lib/receipt-ledger.js).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createReceiptLedger, windowOf, LEDGER_KEY, PAGE_LOCK } from '../../../extension/lib/receipt-ledger.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

describe('receipt ledger', () => {
  it('reads a window number from a function session id or a window id', () => {
    assert.deepEqual(['14.1', '0.1', '15', '', null, 'x.1', '1.2.3'].map(windowOf), [14, 0, 15, null, null, null, null]);
  });

  it('records each page\'s receipts until left, and gives only those of pages gone', async () => {
    const storage = memoryStorage();
    let held = [];
    const mine = createReceiptLedger({ storage, owner: 'a', held: async () => held });
    const other = createReceiptLedger({ storage, owner: 'b', held: async () => held });
    mine.add({ sid: '3.1', po: 96301, company: '999001', at: 1 });
    mine.add({ sid: '3.1', po: 96301, company: '999001', at: 2 });
    mine.add({ sid: '4.1', po: 96304, company: '999001', at: 3 });
    other.add({ sid: '5.1', po: 96305, company: '999001', at: 4 });
    assert.deepEqual((await other.orphans()).map((e) => [e.sid, e.po, e.at]), [['3.1', '96301', 2], ['4.1', '96304', 3]], 'once each, never its own');
    held = [{ name: `${PAGE_LOCK}a` }, { name: 'po-boost-store-x' }];
    assert.deepEqual(await other.orphans(), [], 'a living page\'s receipts are its own business');
    mine.remove('3.1');
    other.remove('4.1');
    held = [];
    assert.deepEqual((await other.orphans()).map((e) => e.sid), ['4.1'], 'a page removes only its own');
    assert.deepEqual(mine.mine().map((e) => e.sid), ['4.1']);
    other.drop((await other.orphans())[0]);
    other.remove('5.1');
    assert.equal(storage.getItem(LEDGER_KEY), null, 'nothing left: nothing kept');
  });

  it('gives only the receipts of its own data, and those that do not say (before 1.100); removes the others when told to (R31)', async () => {
    const storage = memoryStorage();
    const page = (owner, data) => createReceiptLedger({ storage, owner, held: async () => [], data: () => data });
    page('a', null).add({ sid: '1.1', po: '1' });
    page('b', 'g1').add({ sid: '2.1', po: '2' });
    storage.setItem(LEDGER_KEY, JSON.stringify([...JSON.parse(storage.getItem(LEDGER_KEY)), { owner: 'old', sid: '3.1', po: '3', mark: null }]));
    const pos = async (ledger) => [ledger.mine().map((e) => e.po), (await ledger.orphans()).map((e) => e.po)];
    assert.deepEqual(await pos(page('a', null)), [['1'], ['3']]);
    assert.deepEqual(await pos(page('a', 'g1')), [[], ['2', '3']]);
    page('c', 'g1').dropDeleted();
    assert.deepEqual(JSON.parse(storage.getItem(LEDGER_KEY)).map((e) => e.po), ['2', '3']);
  });

  it('keeps no line, quantity or amount, and survives a damaged or unavailable storage', async () => {
    const storage = memoryStorage();
    const ledger = createReceiptLedger({ storage, owner: 'a', held: async () => [] });
    ledger.add({ sid: '3.1', po: '96301', company: '999001', quantity: 5, amount: 100, at: 1 });
    assert.deepEqual(Object.keys(JSON.parse(storage.getItem(LEDGER_KEY))[0]).sort(), ['at', 'company', 'data', 'mark', 'owner', 'po', 'sid']);
    storage.setItem(LEDGER_KEY, '{not json');
    assert.deepEqual(await createReceiptLedger({ storage, owner: 'b', held: async () => [] }).orphans(), []);
    storage.setItem(LEDGER_KEY, JSON.stringify([{ owner: 'a', sid: 'nope' }, { owner: 'a', sid: '2.1', po: '1' }, 7]));
    assert.deepEqual((await createReceiptLedger({ storage, owner: 'b', held: async () => [] }).orphans()).map((e) => e.sid), ['2.1']);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} };
    const safe = createReceiptLedger({ storage: broken, owner: 'a', held: async () => { throw new Error('no locks'); } });
    assert.doesNotThrow(() => { safe.add({ sid: '1.1', po: '1' }); safe.remove('1.1'); });
    assert.deepEqual(await safe.orphans(), [], 'without the locks to tell a living page, none is taken for gone');
  });
});

describe('session mark', () => {
  it('digests only the session cookies sent to Finance, the same for the same session, another for a new one', async () => {
    const { sessionMarkOf } = await import('../../../extension/lib/talentia/session-mark.js');
    let jar = [{ name: '__Secure-JSESSIONID', path: '/talentiafinance', value: 'abc' }, { name: '__DASHBOARDSESSION', path: '/', value: 'd1' }, { name: 'PreferencesCookie', path: '/', value: 'x' }];
    const asked = [];
    const cookies = { getAll: async (q) => { asked.push(q.url); return jar; } };
    const a = await sessionMarkOf(cookies, 'https://t.example');
    assert.match(a, /^[0-9a-f]{32}$/);
    assert.equal(asked[0], 'https://t.example/talentiafinance/dashboard.jsp');
    assert.ok(!a.includes('abc'));
    jar = [...jar.slice(0, 2), { name: 'PreferencesCookie', path: '/', value: 'y' }];
    assert.equal(await sessionMarkOf(cookies, 'https://t.example'), a, 'other cookies do not count');
    jar = [{ ...jar[0], value: 'new' }, jar[1]];
    assert.notEqual(await sessionMarkOf(cookies, 'https://t.example'), a, 'a new sign-in, another mark');
    jar = [{ name: 'PreferencesCookie', path: '/', value: 'x' }];
    assert.equal(await sessionMarkOf(cookies, 'https://t.example'), null, 'no session cookie: unknown');
    assert.equal(await sessionMarkOf({ getAll: async () => { throw new Error('denied'); } }, 'https://t.example'), null);
    assert.equal(await sessionMarkOf(undefined, 'https://t.example'), null);
  });

  it('keeps a mark only when it is one', () => {
    const storage = memoryStorage();
    const ledger = createReceiptLedger({ storage, owner: 'a', held: async () => [] });
    ledger.add({ sid: '1.1', po: '1', mark: 'f'.repeat(32) });
    ledger.add({ sid: '2.1', po: '2', mark: 'not-a-mark' });
    assert.deepEqual(ledger.mine().map((e) => e.mark), ['f'.repeat(32), null]);
  });
});

describe('session marks for diagnostics', () => {
  it('says whether the digest changed at each connection, keeping only the last digest and 10 events', async () => {
    const { withSessionMark } = await import('../../../extension/lib/talentia/session-mark.js');
    const a = 'a'.repeat(32);
    const b = 'b'.repeat(32);
    let h = withSessionMark(null, a, 'start', 0);
    h = withSessionMark(h, a, 'reconnect', 1);
    h = withSessionMark(h, b, 'signIn', 2);
    h = withSessionMark(h, null, 'reconnect', 3);
    assert.deepEqual(h.events.map((e) => [e.kind, e.change]), [['start', 'first'], ['reconnect', 'same'], ['signIn', 'changed'], ['reconnect', 'none']]);
    assert.equal(h.last, b, 'an unknown digest keeps the last one');
    assert.ok(!JSON.stringify(h.events).includes(a) && !JSON.stringify(h.events).includes(b), 'events hold no digest');
    for (let i = 0; i < 12; i += 1) h = withSessionMark(h, b, 'reconnect', 10 + i);
    assert.equal(h.events.length, 10);
  });
});
