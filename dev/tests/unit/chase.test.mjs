// extension/lib/chase.js (1.66): one ready message per person, in PO Boost's language, and its e-mail draft.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../../extension/lib/i18n.js';
import { chaseMessage, mailtoOf, deadlineText, MAILTO_MAX, CHASE_FIELDS, defaultFields, fieldsOf } from '../../../extension/lib/chase.js';
import { receiveGroups } from '../../../extension/ui/chase.js';
import { todayIso } from '../../../extension/lib/format.js';

const NB = '\u00a0';
const receive = [
  { number: '95501', description: 'Made-up consulting', supplier: 'Sample Ltd', left: 4000 },
  { number: '95502', description: 'Made-up licenses <pro>', supplier: '', left: 1250.5 },
];

describe('chase messages', () => {
  before(() => { globalThis.document = { documentElement: {} }; });
  after(() => {
    setLanguage('en');
    delete globalThis.document;
  });

  it('asks to receive: each PO with what is left, by the deadline; as text for Teams and as a list for a rich paste', () => {
    setLanguage('en');
    const m = chaseMessage({ kind: 'receive', to: 'Anna', items: receive, deadline: '2026-12-15', lang: 'en' });
    assert.equal(m.subject, 'Receipts to enter in Talentia by 15 December');
    assert.equal(m.text, [
      'Hello Anna,', '',
      'Could you enter the receipts of these 2 purchase orders in Talentia by 15 December?', '',
      '• PO 95501 · Made-up consulting · Sample Ltd · €4,000.00 left to receive',
      '• PO 95502 · Made-up licenses <pro> · €1,250.50 left to receive', '',
      'If there is nothing to receive this month, just tell me.', '', 'Thank you!'].join('\n'));
    assert.match(m.html, /^<p>Hello Anna,<\/p><p>Could you .*<ul><li>PO 95501 · .*<\/li><li>PO 95502 · Made-up licenses &lt;pro&gt; · .*<\/li><\/ul>/);
    assert.match(chaseMessage({ kind: 'receive', to: '', items: receive.slice(0, 1), lang: 'en' }).text, /^Hello,\n\nCould you enter the receipt of this purchase order in Talentia\?/);
  });

  it('asks to approve, in French: how long each PO has waited; French spacing and the 1st of the month', () => {
    setLanguage('fr');
    const m = chaseMessage({ kind: 'approve', to: 'Jane ROE', items: [{ number: '95503', description: 'Audit', supplier: 'Exemple SA', amount: 2500, days: 1 }], lang: 'fr' });
    assert.equal(m.subject, 'Commandes en attente de votre validation dans VDoc');
    assert.equal(m.text.split('\n')[2], `Cette commande attend votre validation dans VDoc${NB}:`);
    assert.match(m.text, new RegExp(`• Commande 95503 · Audit · Exemple SA · 2[\\s\\u202f]500,00${NB}€ · en attente depuis 1 jour`));
    assert.ok(m.text.endsWith(`Merci${NB}!`));
    assert.equal(deadlineText('2027-01-01', 'fr'), '1er janvier');
    assert.equal(chaseMessage({ kind: 'receive', to: 'Anna', items: receive, deadline: '2026-12-31', lang: 'fr' }).subject, 'Réceptions à saisir dans Talentia d’ici le 31 décembre');
  });

  it('the deadline passed: as soon as possible, saying when it was due; still "by" on the day itself', () => {
    setLanguage('en');
    const ask = { kind: 'receive', to: 'Anna', items: receive, deadline: '2026-12-15', lang: 'en' };
    const late = chaseMessage({ ...ask, today: '2026-12-16' });
    assert.equal(late.subject, 'Receipts to enter in Talentia as soon as possible');
    assert.equal(late.text.split('\n')[2], 'Could you enter the receipts of these 2 purchase orders in Talentia as soon as possible? They were due on 15 December.');
    assert.deepEqual(chaseMessage({ ...ask, today: '2026-12-15' }), chaseMessage(ask));
    setLanguage('fr');
    assert.equal(chaseMessage({ ...ask, items: receive.slice(0, 1), lang: 'fr', today: '2026-12-16' }).text.split('\n')[2],
      `Pourriez-vous saisir dans Talentia la réception de cette commande dès que possible${NB}? Elle était attendue le 15 décembre.`);
  });

  // On the 1st, finance's day: "the day before it" would say 31 December, though the year's last month was due earlier.
  it('asks for a missing receipt of the fiscal year\'s last month by the earlier day PO Boost gave for it', (t) => {
    setLanguage('en');
    const order = { number: '95501', company: '999001', description: 'Made-up consulting', supplierName: 'Sample Ltd', amount: 4000, received: 0, raw: {} };
    const asked = (now, settings, life = { month: 'missing' }) => {
      t.mock.timers.reset();
      t.mock.timers.enable({ apis: ['Date'], now });
      const [g] = receiveGroups({ settings }, [{ order, life }]);
      return [g.deadline, chaseMessage({ kind: 'receive', items: g.items, deadline: g.deadline, today: todayIso(), lang: 'en' }).text.split('\n')[2].split('? ')[1]];
    };
    const due = (day) => `It was due on ${day}.`;
    assert.deepEqual(asked(new Date(2027, 0, 1, 10), {}), ['2026-12-15', due('15 December')]);
    assert.deepEqual(asked(new Date(2027, 3, 1, 10), { finance: { fyStart: 4 }, receiptYearEndDay: 20 }), ['2027-03-20', due('20 March')]);
    // Any other month, and a year's last month without an earlier day: the day before finance's, as before.
    assert.equal(asked(new Date(2027, 1, 1, 10), {})[0], '2027-01-31');
    assert.equal(asked(new Date(2027, 0, 1, 10), { finance: { fyStart: 4 } })[0], '2026-12-31');
    assert.equal(asked(new Date(2027, 0, 1, 10), { receiptYearEndDay: 0 })[0], '2026-12-31');
    // Finance validating later in the month: its receipts can still be entered until the day before, the year's last too.
    assert.equal(asked(new Date(2027, 0, 3, 10), { receiptValidationDay: 5 })[0], '2027-01-04');
    t.mock.timers.reset();
  });

  it('a missing receipt and one newly due for one person: no day for both, each line its own', (t) => {
    const order = (number) => ({ number, company: '999001', description: 'Made-up consulting', supplierName: 'Sample Ltd', amount: 4000, received: 0, raw: {} });
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 3, 1, 10) });
    const groups = receiveGroups({ settings: { finance: { fyStart: 4 }, receiptYearEndDay: 20 } },
      [{ order: order('95501'), life: { month: 'missing' } }, { order: order('95502'), life: {} }]);
    assert.equal(groups.length, 1);
    const said = (lang, fields = null) => {
      setLanguage(lang);
      return chaseMessage({ kind: 'receive', items: groups[0].items, deadline: groups[0].deadline, today: todayIso(), lang, fields });
    };
    const en = said('en');
    assert.equal(en.subject, 'Receipts to enter in Talentia');
    const lines = en.text.split('\n');
    assert.equal(lines[2], 'Could you enter the receipts of these 2 purchase orders in Talentia?');
    assert.match(lines[4], /95501.*· was due on 20 March$/);
    assert.match(lines[5], /95502.*· due by 30 April$/);
    assert.match(en.html, /was due on 20 March<\/li>/);
    const fr = said('fr').text.split('\n');
    assert.match(fr[4], /· attendue le 20 mars$/);
    assert.match(fr[5], /· à saisir d’ici le 30 avril$/);
    assert.doesNotMatch(said('en', ['number']).text, /March|April/);
    t.mock.timers.reset();
    setLanguage('en');
  });

  it('opens as an e-mail draft without recipient; one too long for an e-mail link is copied, the draft saying to paste it', () => {
    setLanguage('en');
    const short = mailtoOf({ subject: 'Receipts & more', text: 'Hello,\nline 2' });
    assert.deepEqual(short, { href: 'mailto:?subject=Receipts%20%26%20more&body=Hello%2C%0D%0Aline%202', fits: true });
    const items = Array.from({ length: 40 }, (_, i) => ({ number: String(95600 + i), description: 'Made-up monthly services for the team', supplier: 'Sample Ltd', left: 1000 }));
    const long = mailtoOf(chaseMessage({ kind: 'receive', to: 'Anna', items, deadline: '2026-12-15', lang: 'en' }));
    assert.equal(long.fits, false);
    assert.ok(long.href.length <= MAILTO_MAX);
    assert.match(decodeURIComponent(long.href), /^mailto:\?subject=Receipts to enter in Talentia by 15 December&body=\(The message was copied: paste it here\.\)$/);
  });

  it('includes what is ticked: by default the message as it always was; each field on or off, a total line, in French too', () => {
    setLanguage('en');
    assert.deepEqual(defaultFields('receive'), ['number', 'description', 'supplier', 'left', 'deadline', 'nothing']);
    assert.deepEqual(defaultFields('approve'), ['number', 'description', 'supplier', 'amount', 'days']);
    const base = { kind: 'receive', to: 'Anna', items: receive, deadline: '2026-12-15', lang: 'en' };
    assert.deepEqual(chaseMessage({ ...base, fields: defaultFields('receive') }), chaseMessage(base), 'the defaults: today\'s message');
    const items = [
      { number: '95501', description: 'Made-up consulting', supplier: 'Sample Ltd', amount: 10000, left: 4000, received: 6000, lastDate: '2026-11-28', lastBy: 'Anna SMITH' },
      { number: '95502', description: 'Made-up licenses', supplier: 'Sample Ltd', amount: 1250.5, left: 1250.5, received: 0, lastDate: '', lastBy: '' },
    ];
    const all = chaseMessage({ ...base, items, fields: CHASE_FIELDS.receive.map((f) => f.key) }).text.split('\n');
    assert.deepEqual(all.slice(4, 6), [
      '• PO 95501 · Made-up consulting · Sample Ltd · €4,000.00 left to receive · €10,000.00 ordered · €6,000.00 received so far (60%) · last receipt on 28 Nov 2026 by Anna SMITH',
      '• PO 95502 · Made-up licenses · Sample Ltd · €1,250.50 left to receive · €1,250.50 ordered · €0.00 received so far (0%) · no receipt yet']);
    assert.deepEqual(all.slice(6, 9), ['', 'Total left to receive: €5,250.50', '']);
    // Supplier and amount left off, the deadline and the "nothing to receive" line too.
    const few = chaseMessage({ ...base, items, fields: ['number', 'description'] });
    assert.equal(few.subject, 'Receipts to enter in Talentia');
    assert.equal(few.text, ['Hello Anna,', '', 'Could you enter the receipts of these 2 purchase orders in Talentia?', '',
      '• PO 95501 · Made-up consulting', '• PO 95502 · Made-up licenses', '', 'Thank you!'].join('\n'));
    assert.ok(!few.html.includes('nothing to receive') && !few.html.includes('Sample'));
    // The description alone names a PO; nothing names it: the PO number comes back.
    assert.match(chaseMessage({ ...base, items, fields: ['description'] }).text, /\n• Made-up consulting\n/);
    assert.deepEqual(fieldsOf('receive', ['supplier', 'left']), ['number', 'supplier', 'left']);
    assert.deepEqual(fieldsOf('receive', ['nonsense', 'total', 'number']), ['number', 'total'], 'known ones, in order');
    assert.deepEqual(fieldsOf('approve', 'left'), defaultFields('approve'));
    // Approvals: the level and a total; in French.
    setLanguage('fr');
    const approve = [{ number: '95503', description: 'Audit', supplier: 'Exemple SA', amount: 2500, days: 3, level: 1, of: 2 }, { number: '95504', description: 'Formation', supplier: '', amount: 500, days: null, level: 2, of: null }];
    const fr = chaseMessage({ kind: 'approve', to: 'Jane', items: approve, lang: 'fr', fields: ['number', 'amount', 'days', 'level', 'total'] }).text.split('\n');
    assert.match(fr[4], new RegExp(`^• Commande 95503 · 2[\\s\\u202f]500,00${NB}€ · en attente depuis 3 jours · niveau 1 sur 2$`));
    assert.match(fr[5], new RegExp(`^• Commande 95504 · 500,00${NB}€ · niveau 2$`));
    assert.match(fr[7], new RegExp(`^Total${NB}: 3[\\s\\u202f]000,00${NB}€$`));
    const frReceive = chaseMessage({ ...base, lang: 'fr', items, fields: ['number', 'received', 'last', 'total'] }).text;
    assert.match(frReceive, new RegExp(`• Commande 95501 · 6[\\s\\u202f]000,00${NB}€ déjà réceptionnés \\(60${NB}%\\) · dernière réception le 28 nov\\. 2026 par Anna SMITH`));
    assert.match(frReceive, new RegExp(`Total restant à réceptionner${NB}: 5[\\s\\u202f]250,50${NB}€`));
  });
});
