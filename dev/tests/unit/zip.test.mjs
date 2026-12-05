// extension/lib/zip.js reading, and how a downloaded attachment is taken from Talentia's answer (lib/talentia/service.js).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { zip, isZip, unzipEntries, zipEntryBytes } from '../../../extension/lib/zip.js';
import { attachmentBytes } from '../../../extension/lib/talentia/service.js';

const bytes = (n, fill) => new Uint8Array(n).fill(fill);
const blobOf = (data) => new Blob([data]);

describe('zip reading', () => {
  it('reads back each entry, deflated or stored, its checksum checked', async () => {
    const archive = await zip([{ name: 'Devis été.pdf', data: bytes(5000, 7) }, { name: 'note.txt', data: 'hello' }]);
    assert.equal(isZip(archive), true);
    const entries = unzipEntries(archive);
    assert.deepEqual(entries.map((e) => [e.name, e.size]), [['Devis été.pdf', 5000], ['note.txt', 5]]);
    assert.deepEqual(await zipEntryBytes(archive, entries[0]), bytes(5000, 7));
    assert.equal(new TextDecoder().decode(await zipEntryBytes(archive, entries[1])), 'hello');
    const damaged = archive.slice();
    damaged[entries[1].dataStart] ^= 0xff;
    await assert.rejects(zipEntryBytes(damaged, entries[1]), /checksum/);
    assert.throws(() => unzipEntries(bytes(100, 1)), /not a ZIP/);
  });

  it('never inflates past what an entry says, nor an entry over the limit (a ZIP bomb stops at once)', async () => {
    const archive = await zip([{ name: 'big.bin', data: bytes(200000, 0) }]);
    const [entry] = unzipEntries(archive);
    assert.ok(entry.compressedSize < 1000, 'compresses well');
    await assert.rejects(zipEntryBytes(archive, { ...entry, size: 1000 }), /larger than it says/);
    await assert.rejects(zipEntryBytes(archive, entry, { max: 100000 }), /too large/);
    assert.equal((await zipEntryBytes(archive, entry)).length, 200000);
  });
});

describe('a downloaded attachment', () => {
  const item = { name: 'Quote.pdf', size: 900 };
  it('is the file itself, or the one entry of Talentia\'s ZIP of its name and size; anything else is not this file', async () => {
    assert.deepEqual(await attachmentBytes(blobOf(bytes(900, 2)), item), bytes(900, 2), 'sent as itself');
    assert.deepEqual(await attachmentBytes(blobOf(await zip([{ name: 'Quote.pdf', data: bytes(900, 2) }])), item), bytes(900, 2), 'in an archive');
    for (const [files, why] of [
      [[{ name: 'Quote.pdf', data: bytes(900, 2) }, { name: 'Plan.pdf', data: bytes(900, 3) }], 'two files ticked'],
      [[{ name: 'Plan.pdf', data: bytes(900, 3) }], 'another file'],
      [[{ name: 'Quote.pdf', data: bytes(901, 2) }], 'another size'],
    ]) assert.equal(await attachmentBytes(blobOf(await zip(files)), item), null, why);
    assert.equal(await attachmentBytes(blobOf(bytes(899, 2)), item), null, 'not the size Talentia lists');
    // An attachment that is itself a ZIP, sent as itself.
    const own = await zip([{ name: 'inside.txt', data: 'x' }]);
    assert.deepEqual(await attachmentBytes(blobOf(own), { name: 'Bundle.zip', size: own.length }), own);
  });

  it('Talentia\'s archive as it streams it (sizes after the data), for a file it lists with no size', async () => {
    // Observed 2026-11-29: "size": 0 in Talentia's list (read as unknown), and attachments.zip whose local header says 0
    // bytes, the sizes following the data (flag bit 3) and in the central directory.
    const archive = streamed(await zip([{ name: 'Order form.docx', data: bytes(4000, 5) }]));
    assert.equal(new DataView(archive.buffer).getUint32(18, true), 0, 'the local header says 0 bytes');
    const listed = { name: 'Order form.docx', size: null };
    assert.deepEqual(await attachmentBytes(blobOf(archive), listed), bytes(4000, 5));
    assert.equal(await attachmentBytes(blobOf(streamed(await zip([{ name: 'Other.docx', data: bytes(4000, 5) }]))), listed), null, 'another file');
    const damaged = archive.slice();
    damaged[60] ^= 0xff;
    assert.equal(await attachmentBytes(blobOf(damaged), listed), null, 'its checksum wrong');
  });
});

// The same archive written as a streaming writer does: flag bit 3, the local header's checksum and sizes 0, a data
// descriptor after the data; the central directory keeps them.
function streamed(archive) {
  const v = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const nameLength = v.getUint16(26, true);
  const extraLength = v.getUint16(28, true);
  const compressed = v.getUint32(18, true);
  const dataEnd = 30 + nameLength + extraLength + compressed;
  const descriptor = new Uint8Array(16);
  const d = new DataView(descriptor.buffer);
  d.setUint32(0, 0x08074b50, true);
  d.setUint32(4, v.getUint32(14, true), true);
  d.setUint32(8, compressed, true);
  d.setUint32(12, v.getUint32(22, true), true);
  const local = archive.slice(0, dataEnd);
  const lv = new DataView(local.buffer);
  lv.setUint16(6, lv.getUint16(6, true) | 0x8, true);
  for (const at of [14, 18, 22]) lv.setUint32(at, 0, true);
  const rest = archive.slice(dataEnd);
  const out = new Uint8Array(local.length + 16 + rest.length);
  out.set(local, 0);
  out.set(descriptor, local.length);
  out.set(rest, local.length + 16);
  const ov = new DataView(out.buffer);
  const end = out.length - 22;
  const cd = ov.getUint32(end + 16, true) + 16;
  ov.setUint32(end + 16, cd, true);
  ov.setUint16(cd + 8, ov.getUint16(cd + 8, true) | 0x8, true);
  return out;
}
