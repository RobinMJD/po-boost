// extension/lib/money-mask.js: which parts of a text are amounts of money (hidden for demos), and which are not.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moneyRanges, hasMoney, maskMoney } from '../../../extension/lib/money-mask.js';

const amounts = (text) => moneyRanges(text).map(([a, b]) => text.slice(a, b));
const fmt = (locale, n, extra = {}) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', ...extra }).format(n);

describe('amounts of money in a text', () => {
  it('finds every amount as PO Boost writes them, in English and French, full, whole or compact, negative too', () => {
    for (const locale of ['en-GB', 'fr-FR']) {
      for (const n of [0, 720, 19440, -267486.66, 1234567.5]) {
        for (const extra of [{}, { maximumFractionDigits: 0 }, { notation: 'compact', maximumFractionDigits: 1 }]) {
          const text = fmt(locale, n, extra);
          assert.deepEqual(amounts(text), [text], `${locale} ${JSON.stringify(extra)} ${text}`);
        }
      }
    }
    assert.deepEqual(amounts('Montant de la commande HT : 21 850.00 EUR'), ['21 850.00 EUR'], 'Talentia\'s and VDoc\'s own way');
  });

  it('finds them inside sentences, and leaves percentages, quantities, dates, PO numbers and codes alone', () => {
    const en = `About ${fmt('en-GB', 12022, { maximumFractionDigits: 0 })} less than expected by today: 37% received with 99% of the period gone (PO 96301, 27 J, 01/05/2025).`;
    assert.deepEqual(amounts(en), ['€12,022']);
    const fr = `${fmt('fr-FR', 7200)} sur ${fmt('fr-FR', 19440)} reçus, soit 37\u00a0%`;
    assert.deepEqual(amounts(fr), [fmt('fr-FR', 7200), fmt('fr-FR', 19440)]);
    for (const text of ['37%', '94\u00a0%', 'PO 96301', 'CC-TEST / PRJ-TEST', '27 J', '12.5', '2026', 'Q4 2026', 'TEST-ENTITY', 'XX-ORG', 'k€ budget']) {
      assert.equal(hasMoney(text), false, text);
    }
  });

  it('reads a long run of digits and separators at once, sums as before (1.64.4)', () => {
    for (const text of ['1,'.repeat(20000), `${'1,'.repeat(20000)}x €`, `${'111 '.repeat(20000)}x €`, `${'1\u202f'.repeat(20000)}x EUR`]) {
      const started = performance.now();
      assert.deepEqual(amounts(text), []);
      assert.ok(performance.now() - started < 250, `${Math.round(performance.now() - started)} ms`);
    }
    assert.deepEqual(amounts('Total 1 234 567,89 € et 1\u202f234\u202f567,89\u00a0€, 21 850.00 EUR'), ['1 234 567,89 €', '1\u202f234\u202f567,89\u00a0€', '21 850.00 EUR']);
  });

  it('masks them for a native tooltip, the rest of the text as it was', () => {
    assert.equal(maskMoney(`Received ${fmt('en-GB', 7200)} of ${fmt('en-GB', 19440)} (37%)`), 'Received ••• of ••• (37%)');
    assert.equal(maskMoney('No amount here: 37%'), 'No amount here: 37%');
  });
});
