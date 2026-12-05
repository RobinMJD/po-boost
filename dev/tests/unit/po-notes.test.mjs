// lib/po-notes.js: the user's own note per PO, and how its mark in the lists shows it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withPoNote, noteOf, notesMapOf, cleanNote, compactPoNotes, noteTip, MAX_NOTES, MAX_NOTE } from '../../../extension/lib/po-notes.js';

const po = (number, company = '100001') => ({ number, company });

describe('notes on POs', () => {
  it('keeps a note as written (line breaks, blank lines, indents), without invisible characters or trailing blanks', () => {
    assert.equal(cleanNote('Day 1\r\n\r\n  - asked\u200b the invoice\t \n\n'), 'Day 1\n\n  - asked the invoice');
    assert.equal(cleanNote('x'.repeat(MAX_NOTE + 10)).length, MAX_NOTE);
    const map = withPoNote({}, po('96101'), '12 days used\n  - invoice asked', 5);
    assert.deepEqual(map, { '100001|96101': { text: '12 days used\n  - invoice asked', at: 5 } });
    assert.deepEqual(noteOf(map, po('96101')), { text: '12 days used\n  - invoice asked', at: 5 });
    assert.equal(noteOf(map, po('96101', '100003')), null, 'one note per company and PO');
  });

  it('clears a note with an empty text; the same text again changes nothing; a PO without a number gets none', () => {
    const map = withPoNote({}, po('96101'), 'x', 5);
    assert.equal(withPoNote(map, po('96101'), 'x  \n', 9), map);
    assert.deepEqual(withPoNote(map, po('96101'), ' \n ', 9), {});
    assert.equal(withPoNote(map, po(''), 'y', 9), map);
    assert.equal(withPoNote(map, po('96101', 'bad|co'), 'y', 9), map);
  });

  it('reads what is kept strictly and keeps the latest MAX_NOTES written', () => {
    assert.deepEqual(notesMapOf({ '100001|1': { text: 'a', at: 1 }, 'x|y': { text: 'b' }, '100001|2': { text: 3 }, '100001|3': { text: ' ' } }), { '100001|1': { text: 'a', at: 1 } });
    const many = Object.fromEntries(Array.from({ length: MAX_NOTES + 2 }, (_, i) => [`100001|${i + 1}`, { text: 'n', at: i }]));
    const kept = compactPoNotes(many);
    assert.equal(Object.keys(kept).length, MAX_NOTES);
    assert.ok(!('100001|1' in kept) && !('100001|2' in kept) && `100001|${MAX_NOTES + 2}` in kept, 'the oldest go');
  });

  it("a list's mark shows the note as written, cut after 24 lines or 1200 characters", () => {
    assert.deepEqual(noteTip('Asked:\n\n  - invoice\n  - timesheet'), { text: 'Asked:\n\n  - invoice\n  - timesheet', cut: false });
    const long = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    const lines = noteTip(long);
    assert.equal(lines.cut, true);
    assert.equal(lines.text.split('\n').length, 24);
    assert.ok(lines.text.endsWith('line 24…'));
    const words = noteTip('word '.repeat(400));
    assert.equal(words.cut, true);
    assert.ok(words.text.length <= 1201 && words.text.endsWith('word…'), 'cut between words');
  });
});
