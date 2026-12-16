// extension/lib/talentia/parse.js against Talentia's responses as the synthetic fixtures (dev/fixtures) reproduce them.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../../../extension/lib/talentia/parse.js';
import { SAMPLE, loadFixture, loadJsonFixture } from '../helpers/fixtures.mjs';

const PAGES = ['function-page.html', 'list-page.html', 'create-page.html', 'lines-page.html', 'view-page.html'];
// entiteListCombo.id ends with a per-render timestamp ("…fkNature.1795191258370").
const anyRenderStamp = (text) => text.replace(/(entiteListCombo\.id=[\w.$]+)\.\d{13}\b/g, '$1.<stamp>');

// A rendered consultation payload with the values the client fills in, taken from the captured request.
// criteriaKey is computed by Talentia's widget script ("<function>_<property>_<entity>"), not rendered.
function asSent(payload, sent) {
  const body = structuredClone(payload);
  for (const k of ['page', 'pageSize', 'search', 'cancellable', 'criteriaKey']) body[k] = sent[k];
  const fill = (p, s) => {
    if (p?.type === 'dom') p.value = s.value;
  };
  (body.parameters || []).forEach((p, i) => fill(p, sent.parameters[i]));
  (body.allParameters || []).forEach((p, i) => fill(p, sent.allParameters[i]));
  fill(body.dateDebut, sent.dateDebut);
  fill(body.dateFin, sent.dateFin);
  return body;
}

const consultation = (page, property, collection) => P.extractConsultationPayloads(loadFixture(page))
  .find((c) => c.property === property && (!collection || c.collection === collection));
const dropdown = (page, reference) => P.extractDropdownPayloads(loadFixture(page)).find((d) => d.reference === reference);

describe('extractCsrf', () => {
  it('reads the CSRFTOKEN input of every captured page, including the 403 page', () => {
    for (const page of [...PAGES, 'error-403.html']) assert.equal(P.extractCsrf(loadFixture(page)), SAMPLE.CSRF, page);
  });

  it('returns null for pages without a token', () => {
    assert.equal(P.extractCsrf(loadFixture('login-page.html')), null);
    assert.equal(P.extractCsrf(loadFixture('table-action-500.html')), null);
  });
});

describe('attachments ("Pièces jointes")', () => {
  it('finds the view\'s attachments page, where uploads go, and each attachment Talentia lists', () => {
    assert.deepEqual(P.extractAttachmentsPaths(loadFixture('view-page.html', { PO_ID: '90000134', SID: '16.1' })),
      ['/talentiafinance/engagement/enggestion/engagement/enggestion/visualisationEngagement/piecesJointes.action?entityName=EngEngagementEnteteTravail&id=90000134&sessionId=16.1&TEMP_ATTACHMENT=false&push=true']);
    assert.deepEqual(P.extractAttachmentsPaths(loadFixture('lines-page.html')), [], 'a PO being entered: no attachments page to open');
    assert.deepEqual(P.extractAttachmentTarget(loadFixture('attachments-page.html', { PO_ID: '90000134' })), { entity: 'EngEngagementEntete', ref: '90000134' });
    const [pdf] = loadJsonFixture('attachments-list.json').data.map(P.attachmentOf);
    assert.deepEqual(pdf, { id: '72219', name: 'Signed quote.pdf', size: 80096, mimeType: 'application/pdf', createdBy: 'JDOE', createdAt: Date.UTC(2026, 10, 27, 10, 53, 28, 83), entityId: '90000100', link: null });
    // An invoice's attachment is a link to its capture service, here Yooz (observed 2026-11-30); a path on Talentia's server is never one.
    assert.equal(P.attachmentOf({ id: 1, attachment: 'https://eu1.getyooz.com/yooz/v1/core/document/viewFile/eyJhIjoxfQ==' }).link, 'https://eu1.getyooz.com/yooz/v1/core/document/viewFile/eyJhIjoxfQ==');
    assert.equal(P.attachmentOf({ id: 1, attachment: 'file://D:\\Talentia\\documents\\a.pdf' }).link, null);
    assert.ok(!('attachment' in pdf), 'never Talentia\'s storage path');
    assert.equal(P.attachmentOf({ id: 1, name: 'Order form.docx', size: 0 }).size, null, 'listed with 0 bytes: its size is unknown');
  });
});

describe('extractConsultationPayloads', () => {
  it('extracts the new-PO form lookups exactly as Talentia sends them', () => {
    assert.deepEqual(asSent(consultation('create-page.html', 'fkCodeService', 'services'), loadJsonFixture('consultation-services.req.json')),
      loadJsonFixture('consultation-services.req.json'));
    assert.deepEqual(asSent(consultation('create-page.html', 'fkFournisseur'), loadJsonFixture('consultation-suppliers.req.json')),
      loadJsonFixture('consultation-suppliers.req.json'));
  });

  it('extracts the lines grid lookups, nature included, exactly as Talentia sends them', () => {
    for (const [property, name] of [['fkCategorie', 'categories'], ['fkFamille', 'subcategories'], ['fkArticle', 'articles']]) {
      const sent = loadJsonFixture(`consultation-${name}.req.json`);
      assert.deepEqual(asSent(consultation('lines-page.html', property), sent), sent, property);
    }
    assert.equal(consultation('lines-page.html', 'fkCategorie').contextParameters.listParametersValues, '5:$request|3:CONTEXT_DATA|4:AUTRE');
  });

  it('keeps one payload per consultationId', () => {
    const ids = P.extractConsultationPayloads(loadFixture('create-page.html')).map((c) => c.consultationId);
    assert.equal(loadFixture('create-page.html').split('"consultationId"').length - 1, 4, 'one of them rendered twice');
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe('extractDropdownPayloads + buildDropdownRequest', () => {
  it('rebuilds the captured fkNature request, contextParameters from form values', () => {
    const body = P.buildDropdownRequest(dropdown('create-page.html', 'fkNature'), { fkDemandeur: 'jdoe', fkCodeService: 'TEST-ENTITY', niveauEngagement: '2' });
    assert.equal(anyRenderStamp(JSON.stringify(body)), anyRenderStamp(loadFixture('dropdown-nature.req.json')));
  });

  it('rebuilds the contextParameters of the captured fkUniteOeuvre request of the lines grid', () => {
    const body = P.buildDropdownRequest(dropdown('lines-page.html', 'fkUniteOeuvre'), { dateEngagement: SAMPLE.TODAY_FR });
    assert.equal(body.contextParameters, loadJsonFixture('dropdown-unit.req.json').contextParameters);
    assert.equal(anyRenderStamp(JSON.stringify(body)), anyRenderStamp(loadFixture('dropdown-unit.req.json')));
  });

  it('templates the "getElementById(x) ? … : (…)" expressions of grid columns', () => {
    const body = P.buildDropdownRequest(dropdown('lines-page.html', 'fkArticle'), { fkCategorie: 'HONORAIRE', fkFamille: 'HONO_IT' });
    assert.equal(body.contextParameters, 'fkCategorieValue=HONORAIRE,fkFamilleValue=HONO_IT,fkCategorieValue=HONORAIRE,fkFamilleValue=HONO_IT');
  });

  it('leaves missing form values empty', () => {
    const body = P.buildDropdownRequest(dropdown('create-page.html', 'fkNature'), { fkDemandeur: 'jdoe' });
    assert.match(body.contextParameters, /^fkDemandeurValue=jdoe,fkCodeServiceValue=,niveauEngagementValue=,/);
  });
});

describe('parseAjaxResponse', () => {
  it('reads the values set by onEngdeLoad.jsp, and nothing else', () => {
    const parsed = P.parseAjaxResponse(loadFixture('onEngdeLoad.xml'));
    assert.deepEqual(parsed, { values: {
      fkSociete: '999001', niveauEngagement: '2', _tswe_niveauEngagement: 'Commande', fkDemandeur: 'jdoe', fkDemandeurLibelle: 'DOE John',
      fkCodeService: '', fkCodeServiceLibelle: '', dateEngagement: '20/11/2026', dateRealisation: '20/11/2026', isReceptionManuelle: '0', _tswe_isReceptionManuelle: 'Non',
    } });
  });

  it('never writes a key that could reach an object prototype', () => {
    const xml = `<ajax-response><response>
      <set-property id="__proto__" property="polluted" value="yes" /><set-style id="__proto__" property="polluted" value="yes" />
      <set-property id="__proto__" property="value" value="yes" /><set-property id="constructor" property="value" value="x" />
      <set-property id="prototype" property="value" value="x" /><set-property id="fkSociete" property="value" value="999001" />
    </response></ajax-response>`;
    assert.deepEqual(P.parseAjaxResponse(xml).values, { fkSociete: '999001' });
    assert.equal({}.polluted, undefined);
    assert.equal(Object.getPrototypeOf(P.parseAjaxResponse(xml).values), Object.prototype);
  });

  it('decodes XML character references', () => {
    assert.equal(P.parseAjaxResponse(loadFixture('oncomboFkCodeServicechange.xml')).values.fkAxe1Libelle, 'Projet par défaut');
  });

  it('reads CDATA values and keeps the last value set for a field', () => {
    assert.deepEqual(P.parseAjaxResponse(loadFixture('oncomboNaturechange.xml')).values,
      { natureLibelle: 'AUTRE', isReceptionManuelle: '1', texteEmail: '', emailTiers: '' });
  });
});

describe('parseTsweJson', () => {
  it('turns array elisions into nulls without touching strings', () => {
    assert.deepEqual(P.parseTsweJson('[1,,3]'), [1, null, 3]);
    assert.deepEqual(P.parseTsweJson('[,1]'), [null, 1]);
    assert.deepEqual(P.parseTsweJson('[1,]'), [1, null]);
    assert.deepEqual(P.parseTsweJson('{"a":["x,,y",,[2,,]]}'), { a: ['x,,y', null, [2, null, null]] });
  });

  it('parses strict JSON unchanged', () => {
    assert.deepEqual(P.parseTsweJson('{"total":0,"data":{"rows":[]}}'), { total: 0, data: { rows: [] } });
  });

  it('reads a list whose label holds a raw tab or line break, as Talentia sends it (1.71); outside strings they stay whitespace', () => {
    const raw = '{"total":2,\t"data":{"fields":["libelle","x"],\n"rows":["\u2022\tWorkshop","a\nb\r\u0001",,"q\\"\t"]}}';
    assert.throws(() => JSON.parse(raw));
    const list = P.parseTsweJson(raw);
    assert.deepEqual(list.data.rows, ['\u2022\tWorkshop', 'a\nb\r\u0001', null, 'q"\t']);
    assert.deepEqual(P.parseJsonText('{"a":"x\ty","b":["\n"]}'), { a: 'x\ty', b: ['\n'] });
    assert.equal(P.escapeRawControls('{"a":"\\\\\t"}'), '{"a":"\\\\\\t"}');
    assert.throws(() => P.parseJsonText('{"a":'));
  });
});

describe('gridRows', () => {
  it('reads the new-line working copy as one row aligned with its 35 columns', () => {
    const grid = P.parseTsweJson(loadFixture('lines-read-new.tswe'));
    const rows = P.gridRows(grid);
    assert.equal(rows.length, 1);
    assert.equal(Object.keys(rows[0]).length, grid.data.columns.length);
    assert.equal(rows[0].tsweRowInfo[0], SAMPLE.ID_TEMP);
    assert.deepEqual(P.gridRows(grid).map((r) => ({ id: r.id, idTemp: r.idTemp, fkCategorie: r.fkCategorie, dateRealisation: r.dateRealisation, quantite: r.quantite, fkSens: r.fkSens, fkAxe0: r.fkAxe0, fkAxe3: r.fkAxe3, texteLigne: r.texteLigne })),
      [{ id: null, idTemp: SAMPLE.ID_TEMP, fkCategorie: null, dateRealisation: SAMPLE.TODAY_ISO, quantite: 0, fkSens: 1, fkAxe0: 'CC-TEST', fkAxe3: null, texteLigne: null }]);
  });

  it('reads a saved line with its amounts', () => {
    const [row] = P.gridRows(P.parseTsweJson(loadFixture('lines-read-view.tswe')));
    assert.deepEqual({ fkArticle: row.fkArticle, quantite: row.quantite, fkUniteOeuvre: row.fkUniteOeuvre, prixUnitaire: row.prixUnitaire, montantHT: row.montantHT, fkCompte: row.fkCompte },
      { fkArticle: 'TEST-CATEGORY', quantite: 27, fkUniteOeuvre: 'J', prixUnitaire: 720, montantHT: 19440, fkCompte: '000000' });
  });

  it('reads several rows given as nested arrays', () => {
    const grid = P.parseTsweJson(loadFixture('lines-read-view.tswe'));
    const second = structuredClone(grid.data.rows);
    second[2] = '999';
    grid.data.rows = [grid.data.rows, second];
    grid.total = 2;
    assert.deepEqual(P.gridRows(grid).map((r) => r.idTemp), ['90000201', '999']);
  });
});

describe('tsweListRows', () => {
  it('maps the single flat row of the sample list to its 83 fields', () => {
    const rows = P.tsweListRows(P.parseTsweJson(loadFixture('list-one.tswe')));
    assert.equal(rows.length, 1);
    assert.equal(Object.keys(rows[0]).length, 83);
    assert.deepEqual({ id: rows[0].id, numeroEngagement: rows[0].numeroEngagement, statusEngagement: rows[0].statusEngagement, valueSatut: rows[0].valueSatut, montantEngage: rows[0].montantEngage },
      { id: SAMPLE.PO_ID, numeroEngagement: SAMPLE.PO_NUMBER, statusEngagement: '8', valueSatut: 'Workflow externe', montantEngage: 19440 });
  });

  it('returns no rows for the captured empty list', () => {
    assert.deepEqual(P.tsweListRows(P.parseTsweJson(loadFixture('list-empty.tswe'))), []);
  });

  it('reads several rows given as nested arrays or as one flat array', () => {
    const list = P.parseTsweJson(loadFixture('list-one.tswe'));
    const numberAt = list.data.fields.indexOf('numeroEngagement');
    const other = [...list.data.rows];
    other[numberAt] = '95962';
    const nested = { ...list, total: 2, data: { ...list.data, rows: [list.data.rows, other] } };
    const flat = { ...list, total: 2, data: { ...list.data, rows: [...list.data.rows, ...other] } };
    assert.deepEqual(P.tsweListRows(nested).map((r) => r.numeroEngagement), ['90100', '95962']);
    assert.deepEqual(P.tsweListRows(flat).map((r) => r.numeroEngagement), ['90100', '95962']);
  });
});

describe('pages', () => {
  it('recognises the Finance login page', () => {
    assert.equal(P.isLoginPage(loadFixture('login-page.html')), true);
    for (const page of PAGES) assert.equal(P.isLoginPage(loadFixture(page)), false, page);
  });

  it('detects JBoss and Talentia error pages', () => {
    assert.equal(P.detectErrorPage(loadFixture('consultation-500.html')).code, 500);
    assert.deepEqual(P.detectErrorPage(loadFixture('table-action-500.html')), { code: 500, message: 'Erreur interne serveur.' });
    assert.deepEqual(P.detectErrorPage(loadFixture('error-403.html')), { code: 403, message: "Vous n'avez pas la permission d'accès à cette page." });
  });

  it('does not mistake regular pages for error pages', () => {
    for (const page of PAGES) assert.equal(P.detectErrorPage(loadFixture(page)), null, page);
  });

  it('finds an error page only where Talentia or JBoss say it, never in what users typed (1.64.1)', () => {
    // JSON, x-tswe and <ajax-response> answers carry PO descriptions, notes, file names: never error pages.
    const typed = 'Reprise erreur 404 : lien facture (Etat HTTP 500, JBossWeb)';
    for (const body of [JSON.stringify({ total: 1, data: { rows: [typed] } }), `{"total":1,"data":{"fields":["libelle"],"rows":["${typed}"]}}`,
      `<ajax-response><response type="object" id="x"><set-property id="libelle" property="value" value="${typed}" /></response></ajax-response>`]) {
      assert.equal(P.detectErrorPage(body), null, body);
    }
    // A page whose field, title or text holds it.
    const view = loadFixture('view-page.html').replace('</body>', `<input id="libelle" name="libelle" value="${typed}"/><p>Erreur 500 : ${typed}</p><title>${typed}</title></body>`);
    assert.equal(P.detectErrorPage(view), null);
    // Talentia's error page as served (its warning box in a card, no class of its own); a warning box saying something else,
    // or quoting an error further on, is not one.
    assert.deepEqual(P.detectErrorPage(loadFixture('view-page.html').replace('</body>', '<div class="card"><span class="alert alert-warning">Erreur 403: Vous n&#39;avez pas la permission.</span><br/></div></body>')),
      { code: 403, message: "Vous n'avez pas la permission." });
    assert.equal(P.detectErrorPage(loadFixture('view-page.html').replace('</body>', `<span class="alert alert-warning">Attention : ${typed}</span></body>`)), null);
    // Sent to Talentia's error page: an error whatever the page says; another address with the same words in its query is not.
    assert.deepEqual(P.errorPageOf({ url: 'https://talentia.example/talentiafinance//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp', text: '<html><body></body></html>' }), { code: 403, message: '' });
    assert.equal(P.errorPageOf({ url: 'https://talentia.example/talentiafinance/x.action?q=contentPage%3D%2Ferror%2F403.jsp', text: '{}' }), null);
    // Talentia's error page whose message quotes a field: its code and its own words only.
    const quoted = loadFixture('table-action-500.html').replace('<br/>', `<br/><input name="libelle" value="Erreur 404: x"/>`);
    assert.deepEqual(P.detectErrorPage(quoted), { code: 500, message: 'Erreur interne serveur.' });
    // JBoss's page: its code and its own text.
    const jboss = P.detectErrorPage(loadFixture('consultation-500.html').replace('Etat HTTP 500', 'Etat HTTP 404'));
    assert.equal(jboss.code, 404);
    assert.match(jboss.message, /Etat HTTP 404/);
    assert.equal(P.detectErrorPage('<html><head><title>JBossWeb/2.0.1.GA - Rapport d\'erreur</title></head><body></body></html>').code, 500);
  });

  it('never takes what a PO\'s description says for Talentia\'s error page or its sign-in page (1.64.4)', () => {
    // A colleague's description in the PO's view: in a field (quotes written &quot;) and in a text box (as typed).
    const said = 'contentPage=/error/403.jsp id="login-form" name="password"';
    const view = loadFixture('view-page.html').replace('</body>', `<input id="libelle" name="libelle" value="${said.replace(/"/g, '&quot;')}"/>`
      + `<textarea name="texteEntete">${said}</textarea></body>`);
    const url = `https://talentia.example/talentiafinance/engagement/enggestion/engagement/enggestion/visualisationEngagement/view.action?sessionId=${SAMPLE.SID}`;
    assert.equal(P.detectErrorPage(view), null);
    assert.equal(P.errorPageOf({ url, text: view }), null);
    assert.equal(P.isLoginPage(view), false);
    // Tags only in a document: never in an <ajax-response> or JSON answer.
    const tags = '<div id="login-form"><input type="password" name="password"/></div>';
    assert.equal(P.isLoginPage(`<ajax-response><set-property id="libelle" property="value"><![CDATA[${tags}]]></set-property></ajax-response>`), false);
    assert.equal(P.isLoginPage(JSON.stringify({ data: { rows: [tags] } })), false);
    // Talentia's own pages still: its sign-in page, its 403 page (by its text, or by where it was sent).
    assert.equal(P.isLoginPage(loadFixture('login-page.html')), true);
    assert.equal(P.detectErrorPage(loadFixture('error-403.html')).code, 403);
    assert.deepEqual(P.errorPageOf({ url: 'https://talentia.example/talentiafinance//dashboard-layout/wrapper.jsp?contentPage=/error/403.jsp', text: view }), { code: 403, message: '' });
  });

  it('leaves a character reference naming no character as written, and reads the page (1.64.4)', () => {
    assert.equal(P.decodeEntities('&#x110000; &#9999999; &#x1F600; &#0000065;&#x0000041;'), '&#x110000; &#9999999; 😀 AA');
    assert.equal(P.stripTags('<p>Libell&eacute; &#x110000;</p>'), 'Libellé &#x110000;');
    assert.deepEqual(P.extractAlerts('<div class="alert alert-danger">Erreur &#99999999;</div>'), ['Erreur &#99999999;']);
  });

  it('reads .alert-danger validation messages, ignoring the scripts that mention the class', () => {
    const page = loadFixture('create-page.html');
    assert.deepEqual(P.extractAlerts(page), []);
    const rejected = page.replace('<body', '<div class="alert alert-danger" role="alert">Le libell&eacute; est obligatoire.</div><body');
    assert.deepEqual(P.extractAlerts(rejected), ['Le libellé est obligatoire.']);
  });

  it('reads the PO number of the lines page only', () => {
    assert.equal(P.extractPoNumber(loadFixture('lines-page.html')), SAMPLE.PO_NUMBER);
    assert.equal(P.extractPoNumber(loadFixture('create-page.html')), null);
    assert.equal(P.isLinesEntryPage(loadFixture('lines-page.html')), true);
    assert.equal(P.isLinesEntryPage(loadFixture('create-page.html')), false);
  });

  it('reads window and function session ids from URLs', () => {
    assert.equal(P.sessionIdFromUrl('https://h/talentiafinance/dashboard.shell.jsp?sessionId=3'), '3');
    assert.equal(P.sessionIdFromUrl('https://h/talentiafinance/engagement/filtreSaisieManager.action?fonction=ENGDE&init=true&sessionId=0.1&top=true'), '0.1');
    assert.equal(P.sessionIdFromUrl('https://h/talentiafinance/dashboard.login.jsp'), null);
  });
});

describe('tsweListRows paging', () => {
  it('splits a flat page holding fewer rows than the total', () => {
    const list = { total: 5, data: { fields: ['id', 'numeroEngagement'], rows: ['1', '101', '2', '102'] } };
    assert.deepEqual(P.tsweListRows(list), [{ id: '1', numeroEngagement: '101' }, { id: '2', numeroEngagement: '102' }]);
  });
});


describe('a page that is not the receipt page asked for', () => {
  const page = ({ sid = '7.1', button = true, po = '90100' } = {}) => `<title>Talentia Finance</title>
<nav class="breadcrumb"><a class="breadcrumb-item" href="/x?sessionId=${sid}">ENRDE - Gestion de réception des engagements</a><span class="breadcrumb-item active">Saisie</span></nav>
<input id="numeroEngagement" name="numeroEngagement" value="${po}"/>
<form name="engEngagementLigneTravailForm" method="POST" action="/talentiafinance/engagement/enggestion/engEngagementLigne/tableENRDE.action?sessionId=${sid}">
<input id="CSRFTOKEN" type="hidden" name="CSRFTOKEN" value="SECRET-TOKEN"/>${button ? '<button name="receptEng">Réceptionner</button>' : ''}</form>`;

  it('reads Talentia\'s message whatever its tag, and tells a PO locked by a receipt page left open (as captured)', () => {
    const listed = `<div>
				<label class="alert alert-danger" role="alert">
				<strong>Attention, engagement verrouillé, gestion impossible : numéro =  95 346</strong>
				</label></div></div><div class="alert alert-danger"><div><span>Premier</span></div> et second</div>`;
    assert.deepEqual(P.extractAlerts(listed), ['Attention, engagement verrouillé, gestion impossible : numéro = 95 346', 'Premier et second']);
    const why = P.receiptPageProblem(listed, '7.1', '95346');
    assert.deepEqual([why.why, why.locked], ['noForm', true]);
    assert.equal(P.receiptPageProblem('<p>Recherche</p>', '7.1', '95346').locked, false);
  });

  it('tells why: another window\'s session, no Réceptionner, another PO; never the token', () => {
    assert.ok(P.receiptPageOf(page(), '7.1'));
    const other = P.receiptPageProblem(page({ sid: '9.1' }), '7.1', '90100');
    assert.deepEqual([other.why, other.session, other.seen, other.trail], ['otherSession', 'otherWindow', '9.1', 'ENRDE - Gestion de réception des engagements › Saisie']);
    assert.equal(P.receiptPageProblem(page({ button: false }), '7.1', '90100').why, 'noButton');
    assert.deepEqual([P.receiptPageProblem(page({ po: '95726' }), '7.1', '90100').why, P.receiptPageProblem(page({ po: '95726' }), '7.1', '90100').number], ['otherPo', 'other']);
    assert.ok(!JSON.stringify(other).includes('SECRET-TOKEN'));
    assert.deepEqual(['7.1', '7.2', '8.1', null].map((seen) => P.sessionRelation(seen, '7.1')), ['same', 'sameWindow', 'otherWindow', 'none']);
  });

  it('names the session most of a page\'s links name, the first named of those, at once however many links (1.64.1)', () => {
    const links = (sids) => sids.map((sid) => `<a href="/x?sessionId=${sid}">x</a>`).join('');
    assert.equal(P.receiptPageProblem(links(['3.1', '4.1', '4.1', '3.1', '5.1']), '7.1', '1').seen, '3.1');
    assert.equal(P.receiptPageProblem(links(['3.1', '4.1', '4.1']), '7.1', '1').seen, '4.1');
    const many = links(Array.from({ length: 5000 }, (_, i) => `${i % 50}.1`));
    const started = performance.now();
    assert.equal(P.receiptPageProblem(many, '7.1', '1').seen, '0.1');
    assert.ok(performance.now() - started < 200, 'counted once, not sorted by counting');
  });
});

describe('a page made to be slow to read (1.64.4)', () => {
  // Each took seconds (a page of unclosed tags read again from each one): now at once, and read as before.
  const quick = (what, read) => {
    const started = performance.now();
    const out = read();
    assert.ok(performance.now() - started < 250, `${what}: ${Math.round(performance.now() - started)} ms`);
    return out;
  };
  const id = (i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`;

  it('reads unclosed tags, scripts and styles once', () => {
    assert.match(quick('stripTags', () => P.stripTags(`<p>Avant</p>${'<style '.repeat(30000)}`)), /^Avant <style <style/);
    assert.equal(quick('stripTags <', () => P.stripTags(`a<b>c${'<'.repeat(80000)}`)), `a c${'<'.repeat(80000)}`);
    assert.deepEqual(quick('extractInlineScripts', () => P.extractInlineScripts(`<script>var a = 1;</script>${'<script '.repeat(25000)}`)), ['var a = 1;']);
    assert.equal(quick('extractCsrf', () => P.extractCsrf(`${'<input '.repeat(30000)}<input name="CSRFTOKEN" value="TOKEN"/>`)), 'TOKEN');
    assert.equal(quick('extractTextareaValue', () => P.extractTextareaValue(`${'<textarea name="t">'.repeat(20000)}`, 't')), null);
    assert.equal(quick('pageTrail', () => P.pageTrail(`${'<div class="breadcrumb">'.repeat(20000)}<nav class="breadcrumb"><a>A</a><span>B</span></nav>`)), 'A › B');
    assert.equal(quick('receiptPageProblem', () => P.receiptPageProblem('<form '.repeat(20000), '7.1', '1')).why, 'noForm');
  });

  it('reads Talentia\'s boxes, even nested and never closed, once each', () => {
    assert.deepEqual(quick('extractAlerts', () => P.extractAlerts(`${'<div '.repeat(40000)}<div class="alert alert-danger">Refus</div>`)), ['Refus']);
    const nested = quick('extractAlerts nested', () => P.extractAlerts('<div class="alert-danger">x'.repeat(20000)));
    assert.ok(nested.length <= 100 && nested.every((said) => said.length <= 10000));
    assert.equal(quick('detectErrorPage', () => P.detectErrorPage(`<!DOCTYPE html>${'<span class="alert-warning">'.repeat(20000)}`)), null);
    assert.equal(quick('detectErrorPage heading', () => P.detectErrorPage(`<!DOCTYPE html>${'<h1 '.repeat(40000)}`)), null);
  });

  it('reads a script\'s payloads in one pass over it', () => {
    const one = { consultationId: id(1), property: 'fkArticle' };
    const crowd = `<script>{${Array.from({ length: 4000 }, (_, i) => `"consultationId":"${id(i + 2)}"`).join(',')},x}; var p = ${JSON.stringify(one)};</script>`;
    assert.deepEqual(quick('extractConsultationPayloads', () => P.extractConsultationPayloads(crowd)), [one]);
    const literals = `<script>[${Array.from({ length: 4000 }, (_, i) => `{"consultationId":"${id(i)}",x:1}`).join(',')}]</script>`;
    assert.deepEqual(quick('extractConsultationPayloads literals', () => P.extractConsultationPayloads(literals)), []);
    const payload = '{"reference":"R","finderParams":{"a":1}}';
    assert.deepEqual(quick('extractDropdownPayloads', () => P.extractDropdownPayloads(`<script>${'{ "reference" : "a", x: '.repeat(20000)}</script><script>${payload}</script>`)),
      [{ reference: 'R', finderParams: { a: 1 } }]);
    assert.deepEqual(quick('extractDropdownPayloads in strings', () => P.extractDropdownPayloads(`<script>${payload}${'{"reference":"'.repeat(20000)}</script>`)),
      [{ reference: 'R', finderParams: { a: 1 } }]);
  });

  it('reads an <ajax-response> of unclosed properties once, its closed ones as before', () => {
    const unclosed = `${'<set-property id="a" property="value">'.repeat(20000)}<set-property id="b" property="value" value="2"/>`;
    assert.deepEqual(quick('parseAjaxResponse', () => P.parseAjaxResponse(unclosed)).values, { b: '2' });
    assert.deepEqual(quick('parseAjaxResponse tags', () => P.parseAjaxResponse('<set-property '.repeat(30000))).values, {});
    const cdata = `<set-property id="c" property="value">${'<![CDATA['.repeat(20000)}</set-property><set-property id="d" property="value"><![CDATA[x]]></set-property>`;
    assert.deepEqual(quick('parseAjaxResponse CDATA', () => P.parseAjaxResponse(cdata)).values.d, 'x');
  });
});
