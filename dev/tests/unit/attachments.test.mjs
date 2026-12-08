import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shownName, savedName } from '../../../extension/ui/attachments.js';

describe('attachments: names a colleague wrote (1.64.4)', () => {
  it('shows a name without what reorders or hides text, so its real type reads', () => {
    assert.equal(shownName('Quote_\u202Efdp.html'), 'Quote_fdp.html', 'never "Quote_lmth.pdf"');
    assert.equal(shownName('\u2067Invoice\u2069\u200E\u200F\u061C.exe'), 'Invoice.exe');
    assert.equal(shownName('a\u0000b\u0007c\u009Fd.pdf'), 'abcd.pdf', 'C0 and C1 controls');
    assert.equal(shownName('Two\nlines\t.pdf'), 'Two lines .pdf');
    assert.deepEqual(['Screenshot.png', 'Devis été 2026 (v2).pdf', 'عرض.pdf', 'team 👩‍💻.png', ''].map(shownName),
      ['Screenshot.png', 'Devis été 2026 (v2).pdf', 'عرض.pdf', 'team 👩‍💻.png', ''], 'ordinary names as they are');
  });

  it('saves a file under a name every system takes, with its real extension', () => {
    assert.equal(savedName('Quote_\u202Efdp.html'), 'Quote_fdp.html');
    assert.equal(savedName('report.pdf\u200B'), 'report.pdf');
    assert.equal(savedName('../../secret/a.pdf'), '-..-secret-a.pdf', 'no folder');
    assert.equal(savedName('C:\\Users\\x\\a.pdf'), 'C-Users-x-a.pdf');
    assert.equal(savedName('Say "hi" <now>?|*.txt'), 'Say \'hi\' -now-.txt');
    assert.equal(savedName('CON.pdf'), '_CON.pdf', 'a device name on Windows');
    assert.equal(savedName('lpt1 .txt'), '_lpt1 .txt');
    assert.equal(savedName('.bashrc'), 'bashrc', 'never hidden');
    assert.equal(savedName('notes. . '), 'notes', 'Windows drops trailing dots and spaces');
    assert.equal(savedName('\u202E'), 'PO Boost');
    assert.equal(savedName('e\u0301te\u0301.pdf'), 'été.pdf', 'composed');
    const long = savedName(`${'é'.repeat(300)}.xlsx`);
    assert.ok(new TextEncoder().encode(long).length <= 240 && long.endsWith('é.xlsx'), 'shortened, its extension kept');
    assert.deepEqual(['Screenshot.png', 'Devis été 2026 (v2).pdf', 'Bon_de_commande-96301.PDF', 'README'].map(savedName),
      ['Screenshot.png', 'Devis été 2026 (v2).pdf', 'Bon_de_commande-96301.PDF', 'README'], 'ordinary names as they are');
  });
});
