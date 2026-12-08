/**
 * Read single members out of a remote zip with HTTP byte ranges, so
 * qa/eval/voice-type-replay.mjs takes the few hundred MB it uses from the
 * 6 GB VocalSet archive without downloading the rest.
 *
 * The archive's tail holds the central directory; each member is then one
 * range for its local header and one for its data. VocalSet1-2.zip is over
 * 4 GB but carries no ZIP64 records (it was written by macOS's Archive
 * Utility), so its offsets are stored modulo 2^32 and are unwrapped here.
 * Downloads go through curl, which honours the environment's proxy and CA
 * settings (Node's fetch does not). Every member is checked against its CRC
 * and size, and the replay checks each against the SHA-256 its manifest pins.
 */
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOC = 0x07064b50;
const CDH = 0x02014b50;
const LFH = 0x04034b50;
const WRAP = 2 ** 32;

/** Bytes [start, end] (inclusive) of `url`. */
export function httpRange(url, start, end) {
  const b = execFileSync("curl", ["-fsSL", "--retry", "4", "--retry-delay", "5", "-r", `${start}-${end}`, url], { maxBuffer: 1 << 30 });
  if (b.length !== end - start + 1) throw new Error(`${url}: asked for ${end - start + 1} bytes at ${start}, got ${b.length}`);
  return b;
}

/** The central directory's position: { offset, size, entries } (ZIP64 aware). */
export function findCentralDirectory(tail, tailStart, read) {
  const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (at < 0 || tail.readUInt32LE(at) !== EOCD) throw new Error("zip: no end-of-central-directory record");
  let cd = { entries: tail.readUInt16LE(at + 10), size: tail.readUInt32LE(at + 12), offset: tail.readUInt32LE(at + 16) };
  const loc = at - 20;
  if (loc >= 0 && tail.readUInt32LE(loc) === EOCD64_LOC) {
    const recOff = Number(tail.readBigUInt64LE(loc + 8));
    const rec = recOff >= tailStart ? tail.subarray(recOff - tailStart) : read(recOff, 56);
    if (rec.readUInt32LE(0) !== EOCD64) throw new Error("zip: bad ZIP64 end record");
    cd = { entries: Number(rec.readBigUInt64LE(32)), size: Number(rec.readBigUInt64LE(40)), offset: Number(rec.readBigUInt64LE(48)) };
  }
  return cd;
}

/** ZIP64 extra field values for the fields stored as 0xFFFFFFFF. */
function zip64Extra(extra, e) {
  for (let p = 0; p + 4 <= extra.length; ) {
    const id = extra.readUInt16LE(p);
    const len = extra.readUInt16LE(p + 2);
    if (id === 1) {
      let q = p + 4;
      for (const k of ["usize", "csize", "offset"]) {
        if (e[k] === 0xffffffff) [e[k], q] = [Number(extra.readBigUInt64LE(q)), q + 8];
      }
    }
    p += 4 + len;
  }
  return e;
}

/** Central directory entries: { name, method, crc, csize, usize, offset }. */
export function parseCentralDirectory(buf) {
  const out = [];
  for (let p = 0; p + 46 <= buf.length && buf.readUInt32LE(p) === CDH; ) {
    const [nameLen, extraLen, commentLen] = [buf.readUInt16LE(p + 28), buf.readUInt16LE(p + 30), buf.readUInt16LE(p + 32)];
    const e = {
      name: buf.toString("utf8", p + 46, p + 46 + nameLen),
      method: buf.readUInt16LE(p + 10),
      crc: buf.readUInt32LE(p + 16),
      csize: buf.readUInt32LE(p + 20),
      usize: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42)
    };
    out.push(zip64Extra(buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen), e));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The central directory's true offset in a >4 GB zip without ZIP64: the stored one plus the multiple of 2^32 that puts it there. */
export function unwrap32(offset, size, fileSize, isAt) {
  for (let k = Math.floor((fileSize - size) / WRAP); k >= 0; k--) {
    const o = offset + k * WRAP;
    if (o + size <= fileSize && isAt(o)) return o;
  }
  return offset;
}

/** Members' offsets in such a zip: in central-directory order they only grow, so a drop is a 2^32 wrap. */
export function rewrapOffsets(entries) {
  let [wraps, prev] = [0, -1];
  for (const e of entries) {
    if (e.offset + wraps * WRAP < prev) wraps++;
    e.offset += wraps * WRAP;
    prev = e.offset;
  }
  return entries;
}

/** A remote zip of `size` bytes at `url`: its entries, and a reader for one member. */
export function openRemoteZip(url, size, rangeFn = httpRange) {
  const read = (offset, length) => rangeFn(url, offset, offset + length - 1);
  const tailLen = Math.min(size, 1 << 17);
  const tailStart = size - tailLen;
  const cd = findCentralDirectory(rangeFn(url, tailStart, size - 1), tailStart, read);
  cd.offset = unwrap32(cd.offset, cd.size, size, (o) => read(o, 4).readUInt32LE(0) === CDH);
  const entries = parseCentralDirectory(read(cd.offset, cd.size));
  if (size > 0xffffffff) rewrapOffsets(entries);
  if (entries.length !== cd.entries) throw new Error(`zip: central directory lists ${cd.entries} entries, parsed ${entries.length}`);
  const byName = new Map(entries.map((e) => [e.name, e]));
  return { entries, member: (name) => readMember(read, byName.get(name), name) };
}

function readMember(read, e, name) {
  if (!e) throw new Error(`zip: no member ${name}`);
  const lfh = read(e.offset, 30);
  if (lfh.readUInt32LE(0) !== LFH) throw new Error(`zip: bad local header for ${name}`);
  const data = read(e.offset + 30 + lfh.readUInt16LE(26) + lfh.readUInt16LE(28), e.csize);
  const out = e.method === 0 ? data : e.method === 8 ? zlib.inflateRawSync(data) : null;
  if (!out) throw new Error(`zip: ${name} uses compression method ${e.method}`);
  if (out.length !== e.usize || zlib.crc32(out) !== e.crc) throw new Error(`zip: ${name} failed its CRC or size check`);
  return out;
}
