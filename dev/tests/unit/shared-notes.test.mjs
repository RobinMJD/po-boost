// lib/shared-notes.js: Talentia's texts of a PO read as shared notes, and a note checked before it is sent.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sharedNoteOf, isNoteOf, checkSharedNote, parisDay, sentLength, keptCut, sameNote, formHolds, formDay, MAX_TITLE, MAX_TEXT, sameText, keptAs,
} from '../../../extension/lib/shared-notes.js';

// As listed on 2026-12-02 (its text shortened): fields as Talentia's list sends them.
const row = {
  textAttachmentType: 'NOTE', headers: '999001;;2;96101', lastModifiedDate: 1796215026827, entityType: 'EngEngagementEntete', lastModifiedBy: 'unknown',
  entityId: '90061001', textAttachmentStatus: 'NOTE', creationDate: 1796214932793, filter: 'TESTUNIT', textAttachment: 'Phase\r\n2', createdBy: 'unknown',
  dateDebut: 1795993200000, name: 'Suivi du projet', dateFin: 190288306800000, id: 2,
};

describe('shared notes', () => {
  it('reads a text as Talentia lists it: Paris days, no end when it says a far-off day, never who wrote it', () => {
    assert.deepEqual(sharedNoteOf(row), {
      id: '2', title: 'Suivi du projet', text: 'Phase\n2', cut: false, from: '2026-11-30', until: null, createdAt: 1796214932793, modifiedAt: 1796215026827,
      entityId: '90061001', entityType: 'EngEngagementEntete', number: '96101', company: '999001', key: '999001__2_96101', type: 'NOTE', status: 'NOTE',
    });
    assert.equal(sharedNoteOf({ ...row, dateFin: 1803769200000 }).until, '2027-02-28');
    assert.equal(sharedNoteOf({ ...row, id: 'x' }), null);
    assert.equal(parisDay(Date.UTC(2026, 5, 30, 22)), '2026-07-01', 'Paris in summer');
  });

  it('a text of several lines, listed cut (its first line and "..."), is the same text as its whole one, never another', () => {
    const listed = sharedNoteOf({ ...row, textAttachment: 'Responsable / Owner : Alice SMITH (asmith)...' });
    assert.equal(listed.cut, true);
    const whole = 'Responsable / Owner : Alice SMITH (asmith)\nDéfini par / Set by : jdoe, 01/12/2026';
    assert.equal(sameText(listed, { text: whole }), true);
    assert.equal(sameText(listed, { text: 'Responsable / Owner : Bob ROE (broe)\nx' }), false);
    assert.equal(sameNote(listed, { ...listed, text: whole, cut: false }), true, 'same id, dates and change time');
    assert.equal(sameNote(listed, { ...listed, text: whole, cut: false, modifiedAt: listed.modifiedAt + 1 }), false, 'changed since');
    assert.equal(sameText(listed, { text: 'Responsable / Owner : Alice SMITH (asmith) rewritten' }), false, 'one line only: not what the list cuts');
    assert.equal(sameText(listed, { text: 'Responsable / Owner : Alice SMITH (asmith) and more\nx' }), false, 'its first line must be the listed one');
    // A cut text never proves what was written or what a form holds.
    assert.equal(formHolds({ id: listed.id, name: listed.title, text: whole.replace(/\n/g, '\r\n'), dateDebut: '30/11/2026', dateFin: '' }, listed), false);
    assert.equal(keptAs(listed, { title: listed.title, text: whole }), false);
    const read = { ...listed, text: whole, cut: false };
    assert.equal(formHolds({ id: listed.id, name: listed.title, text: whole.replace(/\n/g, '\r\n'), dateDebut: '30/11/2026', dateFin: '' }, read), true);
    assert.equal(keptAs(read, { title: listed.title, text: whole }), true);
  });

  it('a text is the PO\'s only for its header or its working copy, id and number', () => {
    const note = sharedNoteOf(row);
    const order = { id: '90061001', number: '96101' };
    assert.equal(isNoteOf(note, order), true);
    assert.equal(isNoteOf(note, { ...order, id: '90061002' }), false);
    assert.equal(isNoteOf(note, { ...order, number: '96102' }), false);
    // Moved to the working copy by the PO's view (observed 2026-12-04): keyed by its header, not the PO's id; still the
    // PO's, unless that list must be the PO's own.
    const moved = sharedNoteOf({ ...row, entityType: 'EngEngagementEnteteTravail', entityId: '999001__2_96101' });
    assert.equal(isNoteOf(moved, order), true);
    assert.equal(isNoteOf(moved, { ...order, company: '999001' }, 'EngEngagementEnteteTravail'), true);
    assert.equal(isNoteOf(moved, order, 'EngEngagementEntete'), false);
    assert.equal(isNoteOf(note, order, 'EngEngagementEnteteTravail'), false);
    assert.equal(isNoteOf(moved, { ...order, number: '96102' }), false, 'another PO');
    assert.equal(isNoteOf(moved, { ...order, company: '999003' }), false, 'another company');
    assert.equal(isNoteOf({ ...moved, entityId: '90061001' }, order), false, 'the key must be its header\'s');
    assert.equal(isNoteOf({ ...moved, entityId: '999001__2_96102' }, order), false);
    assert.equal(isNoteOf(sharedNoteOf({ ...row, entityType: 'EngEngagementEnteteTravail', entityId: '', headers: '' }), order), false, 'no header: never the PO\'s');
    assert.equal(isNoteOf({ ...note, entityType: 'PieceComptable' }, order), false);
    assert.equal(isNoteOf({ ...note, number: '' }, order), true, 'no number in its header: by id');
  });

  it('sends a title on one line and a text without trailing blanks, within Talentia\'s limits', () => {
    assert.deepEqual(checkSharedNote({ title: ' Suivi\n du  projet ', text: 'a\r\n\tb  \n\n' }), { title: 'Suivi du projet', text: 'a\n\tb' });
    assert.deepEqual(checkSharedNote({ title: '', text: 'a' }), { problem: 'title' });
    assert.deepEqual(checkSharedNote({ title: 'a', text: '\u200b \n' }), { problem: 'text' });
    assert.deepEqual(checkSharedNote({ title: 'a'.repeat(MAX_TITLE + 1), text: 'a' }), { problem: 'titleLong' });
    assert.deepEqual(checkSharedNote({ title: 'a', text: 'a'.repeat(MAX_TEXT + 1) }), { problem: 'textLong' });
    assert.equal(checkSharedNote({ title: 'a'.repeat(MAX_TITLE), text: 'a'.repeat(MAX_TEXT) }).problem, undefined);
    // A line break counts two, as Talentia gets it (CRLF).
    assert.equal(sentLength('a\nb'), 4);
    assert.deepEqual(checkSharedNote({ title: 'a', text: `${'a'.repeat(MAX_TEXT - 10)}\n`.repeat(1) + 'b'.repeat(9) }), { problem: 'textLong' });
    assert.equal(checkSharedNote({ title: 'a', text: `${'a'.repeat(MAX_TEXT - 11)}\n${'b'.repeat(9)}` }).problem, undefined);
  });

  it('takes a note for the one sent only as Talentia cuts it at its limits, never another beginning of it (1.64.4)', () => {
    const sent = { title: 'Weekly', text: 'Status: on track' };
    assert.equal(keptCut({ title: 'Weekly', text: 'Status:' }, sent), false, 'a colleague\'s note from the same template');
    assert.equal(keptCut({ title: 'Weekly', text: 'Status: on track' }, sent), false, 'not cut: only the same note counts (keptAs)');
    const long = { title: 'Weekly', text: `${'a'.repeat(MAX_TEXT - 2)}\nbc` };
    assert.equal(keptCut({ title: 'Weekly', text: 'a'.repeat(MAX_TEXT - 2) }, long), true, 'cut at MAX_TEXT, its line break counting two');
    assert.equal(keptCut({ title: 'Weekly', text: 'a'.repeat(MAX_TEXT - 3) }, long), false);
    assert.equal(keptCut({ title: 'a'.repeat(MAX_TITLE), text: 'x' }, { title: `${'a'.repeat(MAX_TITLE)}b`, text: 'x' }), true);
  });

  it('a note is the one read only with its id, title, text, dates and times; Talentia\'s form only when it holds it (1.64.4)', () => {
    const note = sharedNoteOf(row);
    assert.equal(sameNote(note, { ...note }), true);
    for (const change of [{ id: '3' }, { title: 'x' }, { text: 'x' }, { from: '2026-12-01' }, { until: '2027-01-31' }, { modifiedAt: 1 }, { createdAt: 1 }]) {
      assert.equal(sameNote(note, { ...note, ...change }), false, JSON.stringify(change));
    }
    assert.equal(sameNote(note, { ...note, createdAt: null }), true, 'its creation compared when both say it');
    assert.deepEqual(['', '30/11/2026', '31/12/7999', '2026-11-30', 'x'].map(formDay), [null, '2026-11-30', null, undefined, undefined]);
    const form = { id: '2', name: ' Suivi du projet ', text: 'Phase\r\n2\r\n', dateDebut: '30/11/2026', dateFin: '' };
    assert.equal(formHolds(form, note), true);
    for (const change of [{ id: '3' }, { name: 'Suivi' }, { text: 'Phase 2' }, { dateDebut: '01/12/2026' }, { dateFin: '28/02/2027' }, { dateDebut: '2026-11-30' }]) {
      assert.equal(formHolds({ ...form, ...change }, note), false, JSON.stringify(change));
    }
  });
});
