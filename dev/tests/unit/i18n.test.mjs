import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { _dictionaries, setLanguage, t, tn, errorText, errorSummary } from '../../../extension/lib/i18n.js';
import { TalentiaError, ErrorKind } from '../../../extension/lib/talentia/http.js';

const placeholders = (s) => [...new Set(String(s).match(/\{\w+\}/g) || [])].sort();

describe('translations', () => {
  before(() => { globalThis.document = { documentElement: {} }; });
  after(() => {
    setLanguage('en');
    delete globalThis.document;
  });

  it('every text exists in French, with the same placeholders', () => {
    const { en, fr } = _dictionaries;
    const missing = Object.keys(en).filter((k) => k !== 'app.name' && !(k in fr));
    const extra = Object.keys(fr).filter((k) => !(k in en));
    const differ = Object.keys(fr).filter((k) => k in en && placeholders(en[k]).join() !== placeholders(fr[k]).join());
    assert.deepEqual({ missing, extra, differ }, { missing: [], extra: [], differ: [] });
  });

  it('French: no colon, question mark or « » left alone at the start of a line, one kind of apostrophe', () => {
    const bad = Object.entries(_dictionaries.fr).filter(([, v]) => / [:;?!%€»]|« |'/.test(v)).map(([k]) => k);
    assert.deepEqual(bad, []);
  });

  it('says an error in the reader\'s language, with what Talentia said, and Talentia\'s own words as they are', () => {
    const refused = new TalentiaError(ErrorKind.FORBIDDEN, 'Talentia refused "view PO" (HTTP 403): Vous n\'avez pas la permission.', {
      detail: 'Vous n\'avez pas la permission.', i18n: { key: 'err.refused', params: { label: 'view PO', code: 403 } },
    });
    const boilerplate = new TalentiaError(ErrorKind.SERVER, 'Talentia refused "list attachments" (HTTP 500): JBossWeb/2.0.1.GA - Rapport d\'erreur', {
      detail: 'JBossWeb/2.0.1.GA - Rapport d\'erreur', i18n: { key: 'err.refused', params: { label: 'list attachments', code: 500 } },
    });
    const line = { message: 'Line 2: item X does not belong to Y.', i18n: { key: 'err.lineKept', params: { n: 2, field: { key: 'f.item' }, got: '—', expected: 'X' } } };
    const talentia = new TalentiaError(ErrorKind.VALIDATION, 'Le fournisseur est bloqué');
    setLanguage('en');
    assert.equal(errorText(refused), 'Talentia answered with an error (HTTP 403): Vous n\'avez pas la permission.');
    assert.equal(errorText(boilerplate), 'Talentia answered with an error (HTTP 500)', 'error page boilerplate left out');
    assert.equal(errorText(line), 'Line 2: Talentia did not keep "Item" (— instead of X).');
    setLanguage('fr');
    assert.equal(errorSummary(refused), 'Talentia a répondu par une erreur (HTTP 403)');
    assert.equal(errorText(refused), 'Talentia a répondu par une erreur (HTTP 403)\u00a0: Vous n\'avez pas la permission.');
    assert.equal(errorText(line), 'Ligne 2\u00a0: Talentia n’a pas conservé «\u00a0Article\u00a0» (— au lieu de X).');
    assert.equal(errorText({ i18n: { list: [{ key: 'err.lineUnit', params: { n: 1, code: 'J' } }, { key: 'err.lineUnit', params: { n: 2, code: 'H' } }] } }),
      'Ligne 1\u00a0: l’unité J n’est pas disponible. Ligne 2\u00a0: l’unité H n’est pas disponible.');
    assert.equal(errorText(talentia), 'Le fournisseur est bloqué');
    assert.deepEqual([tn('pp.count', 1), tn('pp.count', 3), t('g.po', { po: '96005' })], ['1 trouvée', '3 trouvées', 'commande 96005']);
  });
});
