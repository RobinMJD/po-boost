// Shared notes (1.62): a PO's texts in Talentia ("Textes", lib/talentia/service.js sharedNotes, saveSharedNote,
// deleteSharedNote) against the local mock: read from the receipts list's row menu, each one checked to be the PO's,
// written through Talentia's own form, one write per PO at a time, and what was kept read back from Talentia's list.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { startMockTalentia } from '../../mock-talentia/server.mjs';
import { TalentiaService } from '../../../extension/lib/talentia/service.js';
import { EngdeSession, textsActionPath, textsPath, copyTextsPagePath, copyTextsPath } from '../../../extension/lib/talentia/engde.js';
import { ErrorKind, TalentiaError } from '../../../extension/lib/talentia/http.js';
import { todayIso, isoToFr } from '../../../extension/lib/format.js';

const approved = (fields) => ({ statusEngagement: '2', montantReception: 0, montantEngage: 19440, lines: [{ quantite: 27, prixUnitaire: 720, montantHT: 19440 }], ...fields });

async function connected(t, scenario = {}) {
  const mock = await startMockTalentia({ autoSignedIn: true, ...scenario });
  t.after(() => mock.close());
  const service = new TalentiaService({ baseUrl: mock.url });
  assert.equal((await service.connect()).status, 'connected');
  // Its lists read: the approved POs, then Talentia's full list (1.66).
  await service.receptionLoad;
  await service.closedLoad;
  return { mock, service };
}
const requests = (mock, fragment) => mock.state.requests.filter((r) => r.path.includes(fragment));
const orderOf = (mock, po) => mock.state.orders.find((o) => o.raw.numeroEngagement === po);
const WRITES = /saveTextAttachment|deleteTextAttachment|tableENRDE|receptionAnnulation|createEntete|attachment\/upload/;

describe('shared notes: a PO\'s texts in Talentia', () => {
  it('reads them from the receipts list\'s "Textes", only that page and only this PO\'s, changing nothing', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '96101', texts: [{ name: 'Suivi du projet', text: 'Phase 2\nrecette des rapports', from: '2026-11-30', at: Date.UTC(2026, 10, 30) }, { name: 'Contact', text: 'Via Teams', from: '2026-12-01', until: '2027-02-28', at: Date.UTC(2026, 11, 2) }] }),
      approved({ numeroEngagement: '96102', texts: [{ name: 'Autre', text: 'Pas celle-ci' }] }),
    ] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    const read = await service.sharedNotes(order);
    assert.equal(read.available, true);
    assert.deepEqual(read.notes.map((n) => [n.title, n.text, n.from, n.until]), [
      ['Contact', 'Via Teams', '2026-12-01', '2027-02-28'], ['Suivi du projet', 'Phase 2\nrecette des rapports', '2026-11-30', null],
    ], 'newest first; no end date when Talentia says none');
    // The PO's own list, then its view's (its working copy's, where opening the view moves them, observed 2026-12-04).
    assert.deepEqual(requests(mock, 'visualisationEngagement/textes.action').map((r) => new URL(r.path, mock.url).searchParams.get('entityName')), ['EngEngagementEntete', 'EngEngagementEnteteTravail']);
    assert.equal(mock.state.requests.filter((r) => WRITES.test(r.path)).length, 0, 'reads only');
    // A PO in approval: Talentia's receipts list does not hold it, nothing is asked.
    assert.deepEqual(await service.sharedNotes({ ...order, source: 'entry' }), { available: false });
    // Only the captured page for this PO and session, whatever the row menu says.
    const sid = '0.1';
    const url = (q) => `/engagement/enggestion/engagement/enggestion/visualisationEngagement/textes.action?${q}`;
    assert.equal(textsActionPath({ url: url(`entityName=EngEngagementEntete&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`) }, { id: '7', sid }), textsPath('7', sid));
    for (const q of [`entityName=EngEngagementEnteteTravail&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`, `entityName=EngEngagementEntete&id=8&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`,
      `entityName=EngEngagementEntete&id=7&sessionId=0.2&TEMP_ATTACHMENT=false&push=true`, `entityName=PieceComptable&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`]) {
      assert.equal(textsActionPath({ url: url(q) }, { id: '7', sid }), null, q);
    }
    assert.equal(textsActionPath({ url: `https://elsewhere.example${url(`entityName=EngEngagementEntete&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`)}` }, { id: '7', sid }), null);
  });

  it('reads, changes and deletes the notes Talentia moved to the PO\'s working copy there; adds a new one on the PO\'s own list', async (t) => {
    const { mock, service } = await connected(t, { orders: [
      approved({ numeroEngagement: '96101', texts: [{ name: 'Moved', text: 'By a view', entityType: 'EngEngagementEnteteTravail', at: Date.UTC(2026, 11, 3) }] }),
    ] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    const texts = () => orderOf(mock, '96101').texts.map((x) => [x.name, x.entityType]);
    // Added by a colleague from the list's row menu: on the PO itself, until a view moves it.
    orderOf(mock, '96101').texts.push({ ...orderOf(mock, '96101').texts[0], id: 90, name: 'Own', entityType: 'EngEngagementEntete', entityId: orderOf(mock, '96101').raw.id, creationDate: Date.UTC(2026, 11, 4), lastModifiedDate: Date.UTC(2026, 11, 4) });
    const read = (await service.sharedNotes(order)).notes;
    assert.deepEqual(read.map((n) => n.title), ['Own', 'Moved'], 'both lists');
    assert.deepEqual(texts(), [['Moved', 'EngEngagementEnteteTravail'], ['Own', 'EngEngagementEnteteTravail']], 'the view PO Boost opened moved it, as Talentia does');
    assert.deepEqual([...new Set(orderOf(mock, '96101').texts.map((x) => x.entityId))], [`${orderOf(mock, '96101').raw.fkSociete}__2_96101`], 'keyed by their header there, as Talentia does');
    const moved = read.find((n) => n.title === 'Moved');
    const changed = await service.saveSharedNote(order, { note: moved, title: 'Moved', text: 'Changed on the copy' });
    assert.equal(changed.note.text, 'Changed on the copy');
    const sentFrom = requests(mock, 'visualisationEngagement/textes.action').at(-1);
    assert.equal(new URL(sentFrom.path, mock.url).searchParams.get('entityName'), 'EngEngagementEnteteTravail', 'changed from the list that holds it');
    await service.deleteSharedNote(order, changed.notes.find((n) => n.title === 'Own'));
    assert.deepEqual(texts(), [['Moved', 'EngEngagementEnteteTravail']]);
    // A new one: from the PO's own texts page, as observed; found after, wherever the next view put it.
    const added = await service.saveSharedNote(order, { title: 'New', text: 'From PO Boost' });
    assert.equal(new URLSearchParams(requests(mock, 'saveTextAttachment.action').at(-1).body).get('entityType'), 'EngEngagementEntete');
    assert.deepEqual(added.notes.map((n) => n.title).sort(), ['Moved', 'New']);
    assert.equal(added.note.title, 'New');
    // Only the view's own "Textes" button is followed: its working copy's, for this PO and session.
    const sid = '0.1';
    const button = (q) => `/talentiafinance/engagement/enggestion/engagement/enggestion/visualisationEngagement/textes.action?${q}`;
    assert.equal(copyTextsPagePath(button(`entityName=EngEngagementEnteteTravail&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`), { id: '7', sid }), copyTextsPath('7', sid));
    for (const q of [`entityName=EngEngagementEntete&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`, `entityName=EngEngagementEnteteTravail&id=8&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`,
      `entityName=EngEngagementEnteteTravail&id=7&sessionId=0.2&TEMP_ATTACHMENT=false&push=true`, `entityName=EngEngagementEnteteTravail&id=7&sessionId=${sid}&TEMP_ATTACHMENT=true&push=true`]) {
      assert.equal(copyTextsPagePath(button(q), { id: '7', sid }), null, q);
    }
    assert.equal(copyTextsPagePath(`https://elsewhere.example${button(`entityName=EngEngagementEnteteTravail&id=7&sessionId=${sid}&TEMP_ATTACHMENT=false&push=true`)}`, { id: '7', sid }), null);
  });

  it('adds, changes and deletes one through Talentia\'s form, checked on its list each time', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '96101' })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    assert.deepEqual((await service.sharedNotes(order)).notes, []);
    const added = await service.saveSharedNote(order, { title: '  Suivi   du projet ', text: 'Recette à gérer\r\nla fin du lot 2\n\n' });
    assert.deepEqual([added.note.title, added.note.text, added.note.from, added.note.until], ['Suivi du projet', 'Recette à gérer\nla fin du lot 2', todayIso(), null]);
    assert.equal(added.notes.length, 1);
    const save = requests(mock, 'saveTextAttachment.action')[0];
    const sent = new URLSearchParams(save.body);
    assert.deepEqual([...sent.keys()], ['validate', 'sessionId', 'CSRFTOKEN', '__formJveName', 'name', 'dateDebut', 'dateFin', 'textAttachmentType_input', 'textAttachmentType',
      'textAttachmentStatus_input', 'textAttachmentStatus', 'textAttachment', 'entityId', 'entityType', 'filter', 'id'], 'the captured order');
    assert.deepEqual([sent.get('dateDebut'), sent.get('dateFin'), sent.get('textAttachmentType'), sent.get('entityId'), sent.get('entityType'), sent.get('id')],
      [isoToFr(todayIso()), '', 'NOTE', orderOf(mock, '96101').raw.id, 'EngEngagementEntete', '']);
    assert.match(sent.get('textAttachment'), /gérer\r\nla fin/, 'line breaks as a browser sends them');
    // Changed: its dates and kind kept, its id only.
    const changed = await service.saveSharedNote(order, { note: added.note, title: 'Suivi', text: 'Phase 2' });
    assert.deepEqual([changed.note.id, changed.note.title, changed.note.text, changed.note.from], [added.note.id, 'Suivi', 'Phase 2', todayIso()]);
    const update = new URLSearchParams(requests(mock, 'saveTextAttachment.action')[1].body);
    assert.deepEqual([update.get('id'), update.has('entityId'), update.get('dateDebut')], [added.note.id, false, isoToFr(todayIso())]);
    // Its form opened to read it whole each time it was listed cut (two lines, observed 2026-12-09: on the PO, then on its
    // working copy after it was added; before it was changed), then to change it.
    assert.equal(requests(mock, `initUpdateTextAttachment.action?ID_TEXT_ATTACHMENT=${added.note.id}`).length, 4);
    // The same again: nothing sent.
    const same = await service.saveSharedNote(order, { note: changed.note, title: 'Suivi', text: 'Phase 2' });
    assert.equal(same.unchanged, true);
    assert.equal(requests(mock, 'saveTextAttachment.action').length, 2);
    // Deleted.
    const gone = await service.deleteSharedNote(order, changed.note);
    assert.deepEqual([gone.notes, gone.already], [[], false]);
    assert.equal(requests(mock, `deleteTextAttachment.action?ID_TEXT_ATTACHMENT=${added.note.id}`).length, 1);
    assert.equal((await service.deleteSharedNote(order, changed.note)).already, true, 'gone already: said, nothing sent');
    assert.equal(requests(mock, 'deleteTextAttachment.action').length, 1);
    // Nothing PO Boost would send: a title or text missing, or too long.
    for (const [note, key] of [[{ title: ' ', text: 'x' }, 'err.note.title'], [{ title: 'x', text: ' \n' }, 'err.note.text'], [{ title: 'x'.repeat(101), text: 'x' }, 'err.note.titleLong'], [{ title: 'x', text: 'x'.repeat(1001) }, 'err.note.textLong']]) {
      await assert.rejects(service.saveSharedNote(order, note), (err) => err.i18n?.key === key, key);
    }
    assert.equal(requests(mock, 'saveTextAttachment.action').length, 2);
  });

  it('never changes or deletes a note changed or deleted meanwhile, nor another PO\'s; says what Talentia kept when its answer is lost', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '96101', texts: [{ name: 'Mine', text: 'A' }] }), approved({ numeroEngagement: '96102', texts: [{ name: 'Theirs', text: 'B' }] })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    const [note] = (await service.sharedNotes(order)).notes;
    // Changed by someone else meanwhile.
    Object.assign(orderOf(mock, '96101').texts[0], { textAttachment: 'A, changed', lastModifiedDate: Date.now() + 5 });
    await assert.rejects(service.saveSharedNote(order, { note, title: 'Mine', text: 'C' }), (err) => err.code === 'changed' && err.i18n.key === 'err.noteChanged');
    await assert.rejects(service.deleteSharedNote(order, note), (err) => err.code === 'changed');
    // Another PO's text (its id is global in Talentia): not this PO's list, so never touched.
    const [theirs] = (await service.sharedNotes(service.orders.find((o) => o.number === '96102'))).notes;
    await assert.rejects(service.saveSharedNote(order, { note: theirs, title: 'Theirs', text: 'X' }), (err) => err.code === 'gone');
    assert.equal((await service.deleteSharedNote(order, theirs)).already, true);
    assert.equal(orderOf(mock, '96102').texts.length, 1, 'still there');
    assert.equal(mock.state.requests.filter((r) => /saveTextAttachment|deleteTextAttachment|initUpdateTextAttachment/.test(r.path)).length, 0, 'nothing sent');
    // Kept, then Talentia's answer lost: its list says it was kept.
    mock.setScenario({ textSave: 'lost' });
    const kept = await service.saveSharedNote(order, { title: 'Late', text: 'Kept all the same' });
    assert.equal(kept.note.title, 'Late');
    // Not kept: said, the list as it is.
    mock.setScenario({ textSave: 'ignore' });
    await assert.rejects(service.saveSharedNote(order, { title: 'Ignored', text: 'Not kept' }), (err) => err.outcome === 'refused' && err.i18n.key === 'err.noteRefused' && err.notes.length === 2);
    mock.setScenario({ textSave: 'fail' });
    await assert.rejects(service.saveSharedNote(order, { title: 'Failed', text: 'Not kept' }), (err) => err.outcome === 'refused');
    // Its answer lost (the connection cut): not known, never said not done; the list as it is.
    mock.setScenario({ textSave: 'cut' });
    await assert.rejects(service.saveSharedNote(order, { title: 'Cut', text: 'Not known' }), (err) => err.outcome === 'unknown' && err.i18n.key === 'err.noteUnknown' && err.notes.length === 2);
    mock.setScenario({ textSave: null, textDelete: 'ignore' });
    await assert.rejects(service.deleteSharedNote(order, kept.note), (err) => err.i18n.key === 'err.noteNotDeleted');
    assert.deepEqual(orderOf(mock, '96101').texts.map((x) => x.name), ['Mine', 'Late']);
  });

  it('never takes a note a colleague added meanwhile for the one saved: not known, the text written kept (1.64.1)', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '96101', texts: [{ name: 'Mine', text: 'A' }] })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    await service.sharedNotes(order);
    const texts = orderOf(mock, '96101').texts;
    const colleague = () => texts.push({ ...texts[0], id: 900 + texts.length, name: 'Colleague', textAttachment: 'Added meanwhile', creationDate: Date.now(), lastModifiedDate: Date.now() });
    // Talentia refuses the save (nothing kept) while a colleague adds a note; or answers without a word, the note another one.
    for (const textSave of ['fail', 'ignore']) {
      mock.setScenario({ textSave, textWriteDelayMs: 100 });
      const writes = mock.state.textWrites || 0;
      const saving = service.saveSharedNote(order, { title: 'Mine too', text: 'Not kept' });
      while ((mock.state.textWrites || 0) === writes) await new Promise((resolve) => setTimeout(resolve, 5));
      colleague();
      await assert.rejects(saving, (err) => err.outcome === 'unknown' && err.i18n.key === 'err.noteUnclear' && err.notes.some((n) => n.title === 'Colleague'), textSave);
    }
    // A colleague's note from the same template (the same title, the text sent beginning with theirs): never taken for
    // this one either (1.64.4).
    mock.setScenario({ textSave: 'ignore', textWriteDelayMs: 100 });
    const writes = mock.state.textWrites || 0;
    const saving = service.saveSharedNote(order, { title: 'Weekly', text: 'Status: on track' });
    while ((mock.state.textWrites || 0) === writes) await new Promise((resolve) => setTimeout(resolve, 5));
    texts.push({ ...texts[0], id: 990, name: 'Weekly', textAttachment: 'Status:', creationDate: Date.now(), lastModifiedDate: Date.now() });
    await assert.rejects(saving, (err) => err.outcome === 'unknown' && err.i18n.key === 'err.noteUnclear');
    mock.setScenario({ textSave: null, textWriteDelayMs: 0 });
    assert.equal((await service.saveSharedNote(order, { title: 'Mine too', text: 'Kept' })).note.title, 'Mine too');
  });

  it('changes or deletes a note only as it was read, never another text given its id meanwhile (1.64.4)', async (t) => {
    const { mock, service } = await connected(t, { orders: [approved({ numeroEngagement: '96101', texts: [{ name: 'Mine', text: 'A', from: '2026-11-30' }] })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    const [note] = (await service.sharedNotes(order)).notes;
    const text = () => orderOf(mock, '96101').texts[0];
    const kept = { ...text() };
    const writes = () => mock.state.requests.filter((r) => /saveTextAttachment|deleteTextAttachment/.test(r.path)).length;
    // Another end date, or another creation (its id given to another text): the same title, text and change time, not that note.
    for (const change of [{ dateFin: Date.UTC(2027, 1, 28, 11) }, { creationDate: kept.creationDate + 1 }]) {
      Object.assign(text(), change);
      await assert.rejects(service.saveSharedNote(order, { note, title: 'Mine', text: 'B' }), (err) => err.code === 'changed', JSON.stringify(change));
      await assert.rejects(service.deleteSharedNote(order, note), (err) => err.code === 'changed', JSON.stringify(change));
      Object.assign(text(), kept);
    }
    // Given to another text once read, before Talentia's form opens: its form says so, nothing sent.
    const realForm = EngdeSession.prototype.openTextForm;
    t.after(() => { EngdeSession.prototype.openTextForm = realForm; });
    EngdeSession.prototype.openTextForm = async function (id) {
      EngdeSession.prototype.openTextForm = realForm;
      Object.assign(text(), { textAttachment: 'Another text, its id reused' });
      return realForm.call(this, id);
    };
    await assert.rejects(service.saveSharedNote(order, { note, title: 'Mine', text: 'B' }), (err) => err.code === 'changed' && err.i18n.key === 'err.noteChanged');
    Object.assign(text(), kept);
    // Given to another text once read, before "Supprimer": its list read once more just before, nothing sent.
    let once = true;
    service.textsOf = async (...args) => {
      const notes = await Object.getPrototypeOf(service).textsOf.apply(service, args);
      if (once) Object.assign(text(), { textAttachment: 'Another text, its id reused' });
      once = false;
      return notes;
    };
    await assert.rejects(service.deleteSharedNote(order, note), (err) => err.code === 'changed');
    delete service.textsOf;
    Object.assign(text(), kept);
    assert.equal(writes(), 0, 'nothing sent');
    // Its answer lost: not known whether it was deleted, never said not deleted.
    const realDelete = EngdeSession.prototype.deleteText;
    t.after(() => { EngdeSession.prototype.deleteText = realDelete; });
    EngdeSession.prototype.deleteText = async function () {
      EngdeSession.prototype.deleteText = realDelete;
      throw new TalentiaError(ErrorKind.TIMEOUT, 'no answer');
    };
    await assert.rejects(service.deleteSharedNote(order, note), (err) => err.outcome === 'unknown' && err.i18n.key === 'err.noteUnknown');
    // As read: changed, then deleted.
    const changed = await service.saveSharedNote(order, { note, title: 'Mine', text: 'B' });
    assert.equal(changed.note.text, 'B');
    assert.deepEqual((await service.deleteSharedNote(order, changed.note)).notes, []);
    // A PO Talentia offers no view of (never observed): its own texts page opened again for that read.
    mock.setScenario({ receptionActions: 'receipt' });
    const own = await service.saveSharedNote(order, { title: 'Own', text: 'On the PO' });
    assert.deepEqual((await service.deleteSharedNote(order, own.note)).notes, []);
    assert.deepEqual(orderOf(mock, '96101').texts, []);
  });

  it('one write per PO at a time across tabs', async (t) => {
    const { service } = await connected(t, { orders: [approved({ numeroEngagement: '96101' })] });
    await service.refreshOrders();
    const order = service.orders.find((o) => o.number === '96101');
    const locks = globalThis.navigator?.locks;
    if (!locks) return t.skip('no Web Locks here');
    await locks.request(`po-boost-texts:${order.company}:${order.id}`, async () => {
      await assert.rejects(service.saveSharedNote(order, { title: 'Busy', text: 'x' }), (err) => err.busy === true && err.i18n.key === 'err.noteBusy');
    });
  });
});
