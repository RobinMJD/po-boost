// A ZIP archive, as Excel files are (PKWARE APPNOTE 6.3.x, without ZIP64): for each file a local header and its data,
// deflated through the browser's CompressionStream ('deflate-raw') when it has one, else stored; then the central
// directory and its end record. Names are UTF-8 (general purpose flag bit 11). Nothing here reads a file or the network.
// Read too, as Talentia sends attachments (unzipEntries, zipEntryBytes).

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
const bytesOf = (data) => (data instanceof Uint8Array ? data : encoder.encode(String(data)));

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

// MS-DOS date and time, in this computer's time zone (as archivers show them), from 1980 on.
function dosDateTime(date) {
  const d = date.getFullYear() < 1980 ? new Date(1980, 0, 1) : date;
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    day: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// `files`: [{ name, data }] (data: a string, written as UTF-8, or bytes). Returns the archive's bytes.
export async function zip(files, { date = new Date(), compress = true } = {}) {
  const { time, day } = dosDateTime(date);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = encoder.encode(f.name);
    const data = bytesOf(f.data);
    const crc = crc32(data);
    const deflated = compress ? await deflateRaw(data) : null;
    const packed = deflated && deflated.length < data.length ? deflated : data;
    const method = packed === data ? 0 : 8;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, method, true);
    local.setUint16(10, time, true);
    local.setUint16(12, day, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, packed.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    parts.push(new Uint8Array(local.buffer), name, packed);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, method, true);
    entry.setUint16(12, time, true);
    entry.setUint16(14, day, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, packed.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + packed.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------------------------------------------------------------- reading

// Talentia's attachments download is a ZIP (observed 2026-11-28: "attachments.zip", entries deflated, names in UTF-8,
// sizes after each entry's data, so read from the central directory). No ZIP64, no encryption: anything else is
// refused, never guessed.
const u16 = (v, o) => v.getUint16(o, true);
const u32 = (v, o) => v.getUint32(o, true);

export const isZip = (bytes) => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

// The archive's entries: [{ name, method, size, compressedSize, crc, dataStart }]. Throws on anything not understood.
export function unzipEntries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (u32(view, i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a ZIP archive');
  const count = u16(view, end + 10);
  let at = u32(view, end + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || u32(view, at) !== 0x02014b50) throw new Error('damaged ZIP directory');
    const flags = u16(view, at + 8);
    const nameLength = u16(view, at + 28);
    const local = u32(view, at + 42);
    const name = new TextDecoder(flags & 0x800 ? 'utf-8' : 'latin1').decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const entry = { name, method: u16(view, at + 10), crc: u32(view, at + 16), compressedSize: u32(view, at + 20), size: u32(view, at + 24) };
    if (flags & 1) throw new Error('encrypted ZIP entry');
    if ([entry.size, entry.compressedSize, local].includes(0xffffffff)) throw new Error('ZIP64 archive');
    if (local + 30 > bytes.length || u32(view, local) !== 0x04034b50) throw new Error('damaged ZIP entry');
    entry.dataStart = local + 30 + u16(view, local + 26) + u16(view, local + 28);
    if (entry.dataStart + entry.compressedSize > bytes.length) throw new Error('truncated ZIP entry');
    entries.push(entry);
    at += 46 + nameLength + u16(view, at + 30) + u16(view, at + 32);
  }
  return entries;
}

// The largest entry read (1.47.1): a larger one is refused before it is inflated.
export const MAX_ENTRY_BYTES = 100 * 1024 * 1024;

// Inflates `data`, never past `limit` bytes: an entry inflating to more than it says (a ZIP bomb) stops there.
async function inflateRaw(data, limit) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new Error('ZIP entry larger than it says');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

// An entry's bytes, checked against its size and checksum; `max`: the largest size read.
export async function zipEntryBytes(bytes, entry, { max = MAX_ENTRY_BYTES } = {}) {
  if (entry.size > max) throw new Error('ZIP entry too large');
  const data = bytes.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let out;
  if (entry.method === 0) out = data;
  else if (entry.method === 8) out = await inflateRaw(data, entry.size);
  else throw new Error(`ZIP method ${entry.method}`);
  if (out.length !== entry.size || crc32(out) !== entry.crc) throw new Error('ZIP entry does not match its checksum');
  return out;
}
