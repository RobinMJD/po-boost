import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { _demoDictionaries, _dictionaries, setDemoTexts, setLanguage, t, tn, errorText, errorSummary } from '../../../extension/lib/i18n.js';
import { PAGES } from '../../../extension/lib/features.js';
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

  // Shown as written, nothing to fill in (1.98: « {service} » was read on the page).
  it('What\'s new names no placeholder', () => {
    assert.deepEqual(Object.entries(_dictionaries.en).filter(([k, v]) => k.startsWith('wn.') && placeholders(v).length).map(([k]) => k), []);
  });

  it('every page of the menu has its name, and what it does for Home', () => {
    const keys = PAGES.filter((p) => p.id !== 'home' && p.menu !== false).flatMap((p) => [p.label, `hm.cap.${p.id}`]);
    assert.deepEqual(keys.filter((k) => !_dictionaries.en[k]), []);
  });

  it('French: no colon, question mark or « » left alone at the start of a line, one kind of apostrophe', () => {
    const bad = Object.entries(_dictionaries.fr).filter(([, v]) => / [:;?!%€»]|« |'/.test(v)).map(([k]) => k);
    assert.deepEqual(bad, []);
  });

  it('the demo\'s own texts replace existing ones, in both languages, only while it runs, and claim nothing real', () => {
    const { en, fr } = _demoDictionaries;
    assert.deepEqual(Object.keys(en).filter((k) => !(k in _dictionaries.en)), []);
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
    const extra = (own, usual) => Object.keys(own).filter((k) => placeholders(own[k]).some((p) => p !== '{n}' && !placeholders(usual[k]).includes(p)));
    assert.deepEqual([extra(en, _dictionaries.en), extra(fr, _dictionaries.fr)], [[], []]);
    assert.deepEqual(Object.keys(en).filter((k) => placeholders(en[k]).join() !== placeholders(fr[k]).join()), []);
    assert.deepEqual(Object.entries(fr).filter(([, v]) => / [:;?!%€»]|« |'/.test(v)).map(([k]) => k), []);
    assert.deepEqual(Object.entries({ ...en, ...fr }).filter(([, v]) => /\breal\b|réelle|irr[eé]versible/i.test(v)).map(([k]) => k), []);
    setLanguage('en');
    assert.match(t('rv.warning'), /real purchase order in Talentia/);
    setDemoTexts(true);
    try {
      assert.match(t('rv.warning'), /^This is the demo: .*nothing is sent/);
      assert.equal(t('rv.send'), 'Create purchase order', 'the usual text when the demo has none of its own');
      setLanguage('fr');
      assert.match(t('rv.warning'), /^C’est la démo\u00a0: .*rien n’est envoyé/);
    } finally {
      setDemoTexts(false);
    }
    assert.match(t('rv.warning'), /crée la commande dans Talentia/);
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
    // 0 takes the singular in French, only where the text prints the number.
    assert.deepEqual([tn('st.plan.outbox', 0), tn('st.plan.outbox', 1), tn('pp.count', 0)], ['0 lignes', '1 ligne', '0 trouvée']);
  });
});
