#!/usr/bin/env node
/**
 * Build the noise benchmark's pinned corpus subset from the original
 * archives, without downloading them whole where the format allows it.
 *
 * The subset (qa/eval/corpus/noise-corpus.v1.json) is a few hundred MB taken
 * from about 25 GB of public archives: DEMAND (Zenodo, zip), FSD50K (Zenodo,
 * split zip), VocalSet (Zenodo, zip), MUSAN (OpenSLR, tar.gz) and the BUT
 * Speech@FIT Reverb Database (tar.gz). A zip member is read with HTTP byte
 * ranges (the central directory, then that member alone); a tar.gz has no
 * index, so it is streamed once and only the members asked for are kept.
 * Every member is checked against the SHA-256 pinned in the manifest; a
 * mismatch stops the build (the archive changed under its pinned name).
 *
 *   node qa/eval/corpus/fetch-corpus.mjs --out <dir> [--manifest <file>] [--only <source,...>]
 *   node qa/eval/corpus/fetch-corpus.mjs --out <dir> --pin      # record hashes of what was fetched
 *   node qa/eval/corpus/fetch-corpus.mjs --out <dir> --local but-reverbdb=<unpacked dir>   # an archive you already have
 *
 * Downloads go through curl (it honours the environment's proxy and CA
 * settings, which Node's fetch does not).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, statSync, mkdtempSync } from "node:fs";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MANIFEST = path.join(HERE, "noise-corpus.v1.json");

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

/* ---------- HTTP through curl ---------- */

function curl(args, encoding = "buffer") {
  return execFileSync("curl", ["-fsSL", "--retry", "4", "--retry-delay", "5", ...args], { encoding, maxBuffer: 1 << 30 });
}

/** Bytes [start, end] (inclusive) of `url`. */
export function httpRange(url, start, end) {
  const b = curl(["-r", `${start}-${end}`, url]);
  if (b.length !== end - start + 1) throw new Error(`${url}: asked for ${end - start + 1} bytes at ${start}, got ${b.length} (does the host honour ranges?)`);
  return b;
}

/** The size of `url` in bytes (the final response's Content-Length after redirects). */
export function httpSize(url) {
  const head = curl(["-I", url], "utf8");
  const lens = [...head.matchAll(/^content-length:\s*(\d+)/gim)].map((m) => Number(m[1]));
  if (!lens.length) throw new Error(`${url}: no Content-Length`);
  return lens.at(-1);
}

/* ---------- zip over byte ranges (single or split volumes) ---------- */

/**
 * A reader over one logical zip made of `volumes` ({ url, size }), the last
 * holding the central directory (a split zip: .z01, .z02, ..., .zip).
 * `read(disk, offset, length)` may cross into the next volume.
 */
export function volumeReader(volumes, rangeFn = httpRange) {
  return function read(disk, offset, length) {
    const parts = [];
    let [d, off, left] = [disk, offset, length];
    while (left > 0) {
      if (d >= volumes.length) throw new Error("zip: read past the last volume");
      const take = Math.min(left, volumes[d].size - off);
      if (take > 0) parts.push(rangeFn(volumes[d].url, off, off + take - 1));
      left -= Math.max(0, take);
      [d, off] = [d + 1, 0];
    }
    return Buffer.concat(parts);
  };
}

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOC = 0x07064b50;
const CDH = 0x02014b50;
const LFH = 0x04034b50;

/** The central directory's position: { disk, offset, size, entries } (ZIP64 aware). */
export function findCentralDirectory(tail, tailStart, read, lastDisk) {
  const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (at < 0 || tail.readUInt32LE(at) !== EOCD) throw new Error("zip: no end-of-central-directory record");
  let cd = { disk: tail.readUInt16LE(at + 6), entries: tail.readUInt16LE(at + 10), size: tail.readUInt32LE(at + 12), offset: tail.readUInt32LE(at + 16) };
  const loc = at - 20;
  if (loc >= 0 && tail.readUInt32LE(loc) === EOCD64_LOC) {
    const recDisk = tail.readUInt32LE(loc + 4);
    const recOff = Number(tail.readBigUInt64LE(loc + 8));
    const rec = recDisk === lastDisk && recOff >= tailStart ? tail.subarray(recOff - tailStart) : read(recDisk, recOff, 56);
    if (rec.readUInt32LE(0) !== EOCD64) throw new Error("zip: bad ZIP64 end record");
    cd = { disk: rec.readUInt32LE(20), entries: Number(rec.readBigUInt64LE(32)), size: Number(rec.readBigUInt64LE(40)), offset: Number(rec.readBigUInt64LE(48)) };
  }
  return cd;
}

/** ZIP64 extra field values for the fields stored as 0xFFFFFFFF / 0xFFFF. */
function zip64Extra(extra, e) {
  for (let p = 0; p + 4 <= extra.length; ) {
    const id = extra.readUInt16LE(p);
    const len = extra.readUInt16LE(p + 2);
    if (id === 1) {
      let q = p + 4;
      for (const k of ["usize", "csize", "offset"]) {
        if (e[k] === 0xffffffff) [e[k], q] = [Number(extra.readBigUInt64LE(q)), q + 8];
      }
      if (e.disk === 0xffff) e.disk = extra.readUInt32LE(q);
    }
    p += 4 + len;
  }
  return e;
}

/** Central directory entries: { name, method, crc, csize, usize, disk, offset }. */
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
      disk: buf.readUInt16LE(p + 34),
      offset: buf.readUInt32LE(p + 42)
    };
    out.push(zip64Extra(buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen), e));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/**
 * A zip over 4 GB written without ZIP64 records (macOS's Archive Utility
 * does this) stores offsets modulo 2^32. The central directory sits just
 * before the end record, so its true offset is the stored one plus the
 * multiple of 2^32 that puts it there.
 */
export function unwrap32(offset, size, fileSize, isAt) {
  for (let k = Math.floor((fileSize - size) / 2 ** 32); k >= 0; k--) {
    const o = offset + k * 2 ** 32;
    if (o + size <= fileSize && isAt(o)) return o;
  }
  return offset;
}

/** Members' offsets in such a zip: in central-directory order they only grow, so a drop is a 2^32 wrap. */
export function rewrapOffsets(entries) {
  let [wraps, prev] = [0, -1];
  for (const e of entries) {
    if (e.offset + wraps * 2 ** 32 < prev) wraps++;
    e.offset += wraps * 2 ** 32;
    prev = e.offset;
  }
  return entries;
}

/** The index of a remote zip: its entries by name, and a reader for its members. */
export function openRemoteZip(volumes, rangeFn = httpRange) {
  const read = volumeReader(volumes, rangeFn);
  const last = volumes.length - 1;
  const tailLen = Math.min(volumes[last].size, 1 << 17);
  const tailStart = volumes[last].size - tailLen;
  const tail = rangeFn(volumes[last].url, tailStart, volumes[last].size - 1);
  const cd = findCentralDirectory(tail, tailStart, read, last);
  if (volumes.length === 1) cd.offset = unwrap32(cd.offset, cd.size, volumes[0].size, (o) => read(0, o, 4).readUInt32LE(0) === CDH);
  const entries = parseCentralDirectory(read(cd.disk, cd.offset, cd.size));
  if (volumes.length === 1 && volumes[0].size > 0xffffffff) rewrapOffsets(entries);
  if (entries.length !== cd.entries) throw new Error(`zip: central directory lists ${cd.entries} entries, parsed ${entries.length}`);
  const byName = new Map(entries.map((e) => [e.name, e]));
  return { entries, byName, member: (name) => readMember(read, byName.get(name), name) };
}

function readMember(read, e, name) {
  if (!e) throw new Error(`zip: no member ${name}`);
  const lfh = read(e.disk, e.offset, 30);
  if (lfh.readUInt32LE(0) !== LFH) throw new Error(`zip: bad local header for ${name}`);
  const skip = 30 + lfh.readUInt16LE(26) + lfh.readUInt16LE(28);
  const data = read(e.disk, e.offset + skip, e.csize);
  const out = e.method === 0 ? data : e.method === 8 ? zlib.inflateRawSync(data) : null;
  if (!out) throw new Error(`zip: ${name} uses compression method ${e.method}`);
  if (out.length !== e.usize || zlib.crc32(out) !== e.crc) throw new Error(`zip: ${name} failed its CRC or size check`);
  return out;
}

/* ---------- tar.gz, streamed once ---------- */

/** Parse a tar header block: name (with ustar prefix), size, type. */
export function tarHeader(h) {
  const str = (a, b) => h.toString("utf8", a, b).replace(/\0.*$/s, "");
  const size = parseInt(str(124, 136).trim() || "0", 8);
  const prefix = h.toString("ascii", 257, 262) === "ustar" ? str(345, 500) : "";
  return { name: prefix ? `${prefix}/${str(0, 100)}` : str(0, 100), size, type: String.fromCharCode(h[156] || 48) };
}

/**
 * A streaming tar parser: feed() it bytes, and it calls onEntry(name, size)
 * -> keep?, then onData(name, Buffer) for each kept member. GNU long names
 * ("L") and pax path records ("x") are honoured.
 */
export function tarParser(onEntry, onData) {
  let buf = Buffer.alloc(0);
  let cur = null;
  let longName = null;
  const pad = (n) => Math.ceil(n / 512) * 512;
  /** The entry a header block opens (null for an end-of-archive zero block). */
  const open = (h) => {
    if (h.every((b) => b === 0)) return null;
    const t = tarHeader(h);
    const name = longName || t.name;
    longName = null;
    const meta = t.type === "L" || t.type === "x";
    return { ...t, name, left: pad(t.size), parts: [], keep: meta || ((t.type === "0" || t.type === "\0") && onEntry(name, t.size)) };
  };
  /** A finished entry: a long name for the next one, or a member handed on. */
  const close = (e) => {
    const body = e.keep ? Buffer.concat(e.parts).subarray(0, e.size) : null;
    if (e.type === "L") longName = body.toString("utf8").replace(/\0.*$/s, "");
    else if (e.type === "x") longName = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"))?.[1] || null;
    else if (e.keep) onData(e.name, body);
  };
  return function feed(chunk) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    for (;;) {
      if (!cur) {
        if (buf.length < 512) return;
        cur = open(buf.subarray(0, 512));
        buf = buf.subarray(512);
        if (!cur) continue;
      }
      const take = Math.min(cur.left, buf.length);
      if (cur.keep) cur.parts.push(buf.subarray(0, take));
      buf = buf.subarray(take);
      cur.left -= take;
      if (cur.left > 0) return;
      close(cur);
      cur = null;
    }
  };
}

/** Stream `url` (tar.gz) and return the members `want(name)` accepts, as a Map name -> Buffer. */
export function fetchTarMembers(url, want, { retries = 8, spawnCurl = defaultCurl } = {}) {
  return new Promise((resolve, reject) => {
    const got = new Map();
    const feed = tarParser((name) => want(name), (name, body) => got.set(name, body));
    const gunzip = zlib.createGunzip();
    gunzip.on("data", feed);
    gunzip.on("error", reject);
    gunzip.on("end", () => resolve(got));
    // A 10 GB stream through a proxy gets cut. The decompressor keeps its
    // state, so a cut is resumed with a byte range from where it stopped.
    let offset = 0;
    let left = retries;
    const start = () => {
      const child = spawnCurl(url, offset);
      child.stdout.on("data", (d) => {
        offset += d.length;
        if (!gunzip.write(d)) {
          child.stdout.pause();
          gunzip.once("drain", () => child.stdout.resume());
        }
      });
      child.on("close", (code) => {
        if (!code) return gunzip.end();
        if (left-- <= 0) return reject(new Error(`curl exited ${code} on ${url} at byte ${offset}, after ${retries} resumes`));
        console.error(`  ${url}: cut at byte ${offset} (curl ${code}); resuming`);
        setTimeout(start, 2000);
      });
    };
    start();
  });
}

/* ---------- a large tar.gz in parallel ranged chunks ---------- */

/** Bytes per second of a short ranged read of `url` (0 when it fails): to pick the fastest mirror. */
export function probeSpeed(url, sec = 6) {
  try {
    const out = execFileSync("curl", ["-sS", "--max-time", String(sec), "-r", "0-67108863", "-o", "/dev/null", "-w", "%{http_code} %{speed_download}", url], { encoding: "utf8" });
    const [code, speed] = out.trim().split(" ");
    return code === "206" || code === "200" ? Number(speed) : 0;
  } catch (e) {
    const m = /^(\d+) ([\d.]+)$/.exec(String(e.stdout || "").trim()); // --max-time ends a healthy read too
    return m && (m[1] === "206" || m[1] === "200") ? Number(m[2]) : 0;
  }
}

/** The byte ranges [a, b] (inclusive) that cover `size` in `chunk`-byte pieces. */
export function chunkRanges(size, chunk) {
  const out = [];
  for (let a = 0; a < size; a += chunk) out.push([a, Math.min(size, a + chunk) - 1]);
  return out;
}

/**
 * A tar.gz's wanted members, downloaded as `parallel` ranged chunks at a
 * time into `tmp` and fed to one decompressor in order; each chunk is
 * checked for length, retried on its own, and deleted once read. Disk
 * use stays near parallel x chunk; the speed is that of `parallel`
 * connections, not one.
 */
export async function fetchTarChunked(url, size, want, { chunk = 128 << 20, parallel = 6, tmp, retries = 6, download = downloadRange } = {}) {
  const got = new Map();
  const feed = tarParser((name) => want(name), (name, body) => got.set(name, body));
  const gunzip = zlib.createGunzip();
  gunzip.on("data", feed);
  const done = new Promise((resolve, reject) => {
    gunzip.on("end", resolve);
    gunzip.on("error", reject);
  });
  const ranges = chunkRanges(size, chunk);
  const files = ranges.map((_, k) => path.join(tmp, `chunk-${k}`));
  const pending = new Map();
  const start = (k) => k < ranges.length && !pending.has(k) && pending.set(k, download(url, ranges[k], files[k], retries));
  for (let k = 0; k < parallel; k++) start(k);
  for (let k = 0; k < ranges.length; k++) {
    await pending.get(k);
    start(k + parallel);
    const body = readFileSync(files[k]);
    rmSync(files[k], { force: true });
    if (!gunzip.write(body)) await new Promise((r) => gunzip.once("drain", r));
  }
  gunzip.end();
  await done;
  return got;
}

/** One range of `url` into `file`, retried until it has exactly the range's length. */
async function downloadRange(url, [a, b], file, retries) {
  for (let left = retries; ; left--) {
    const code = await new Promise((resolve) => spawn("curl", ["-fsSL", "--retry", "4", "-r", `${a}-${b}`, "-o", file, url], { stdio: "ignore" }).on("close", resolve));
    if (!code && existsSync(file) && statSync(file).size === b - a + 1) return;
    if (left <= 0) throw new Error(`${url}: bytes ${a}-${b} failed after ${retries} tries (curl ${code})`);
  }
}

/** curl from byte `offset` of `url` to stdout. */
function defaultCurl(url, offset) {
  return spawn("curl", ["-fsSL", "--retry", "4", ...(offset ? ["-r", `${offset}-`] : []), url], { stdio: ["ignore", "pipe", "inherit"] });
}

/* ---------- WAV crop ---------- */

/** `seconds` of a PCM WAV from `start`, as a new WAV (the stored clip; MUSAN's long files are cut to it). */
export function cropWav(buf, start, seconds) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("crop: not a WAV file");
  let fmt = null;
  for (let p = 12; p + 8 <= buf.length; ) {
    const [id, size] = [buf.toString("ascii", p, p + 4), buf.readUInt32LE(p + 4)];
    if (id === "fmt ") fmt = buf.subarray(p, p + 8 + size);
    if (id === "data") {
      const [sr, align] = [fmt.readUInt32LE(12), fmt.readUInt16LE(20)];
      const from = Math.min(size, Math.round(start * sr) * align);
      const data = buf.subarray(p + 8 + from, p + 8 + Math.min(size, from + Math.round(seconds * sr) * align));
      const head = Buffer.alloc(12);
      head.write("RIFF", 0);
      head.writeUInt32LE(4 + fmt.length + 8 + data.length, 4);
      head.write("WAVE", 8);
      const dh = Buffer.alloc(8);
      dh.write("data", 0);
      dh.writeUInt32LE(data.length, 4);
      return Buffer.concat([head, fmt, dh, data]);
    }
    p += 8 + size + (size & 1);
  }
  throw new Error("crop: no data chunk");
}

/* ---------- the manifest ---------- */

function volumesOf(src) {
  return (src.volumes || [{ url: src.url, size: src.size }]).map((v) => ({ url: v.url, size: v.size || httpSize(v.url) }));
}

/** The members of `source` the clips need, fetched: Map member -> Buffer. */
/**
 * A source's members as bytes: from `localDir` (an archive you already
 * unpacked, read member by member under its archive path) when given, else
 * from the archive by ranges or one stream. Hashes are checked either way.
 */
async function fetchSource(src, members, localDir = null) {
  if (localDir) return new Map(members.map((m) => [m, existsSync(path.join(localDir, m)) ? readFileSync(path.join(localDir, m)) : null]));
  if (src.kind === "zip") {
    const zip = openRemoteZip(volumesOf(src));
    return new Map(members.map((m) => [m, zip.member(m)]));
  }
  if (src.kind === "tar.gz") {
    const want = new Set(members);
    const urls = [src.url, ...(src.mirrors || [])];
    const url = urls.length > 1 ? urls.map((u) => [u, probeSpeed(u)]).sort((x, y) => y[1] - x[1])[0][0] : src.url;
    if (!src.size) return fetchTarMembers(url, (n) => want.has(n));
    const tmp = mkdtempSync(path.join(os.tmpdir(), "tar-chunks-"));
    try {
      return await fetchTarChunked(url, src.size, (n) => want.has(n), { tmp });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  if (src.kind === "file") return new Map(members.map((m) => [m, curl([src.url])]));
  throw new Error(`unknown source kind ${src.kind}`);
}

/** The file a clip's member is stored as under the output folder. */
export const outPath = (dir, clip) => path.join(dir, clip.source, clip.member.replace(/[^\w.-]+/g, "_"));

/** Check (or, with `pin`, record) one clip's hashes and write it; the reason when it cannot be stored. */
function storeClip(c, body, out, pin) {
  if (!body) return `${c.source}:${c.member} not in the archive`;
  const stored = c.crop ? cropWav(body, c.crop.start, c.crop.sec) : body;
  const [mh, h] = [sha256(body), sha256(stored)];
  if (pin) Object.assign(c, { memberSha256: mh, sha256: h });
  else if (mh !== c.memberSha256 || h !== c.sha256) return `${c.source}:${c.member} has SHA-256 ${mh} (stored ${h}), pinned ${c.memberSha256} (${c.sha256})`;
  mkdirSync(path.dirname(outPath(out, c)), { recursive: true });
  writeFileSync(outPath(out, c), stored);
  return null;
}

export async function buildCorpus({ out, manifest = DEFAULT_MANIFEST, only = null, pin = false, local = {} }) {
  const man = JSON.parse(readFileSync(manifest, "utf8"));
  const bad = [];
  for (const [id, src] of Object.entries(man.sources)) {
    if (only && !only.includes(id)) continue;
    const clips = man.clips.filter((c) => c.source === id);
    const missing = clips.filter((c) => !(existsSync(outPath(out, c)) && sha256(readFileSync(outPath(out, c))) === c.sha256));
    if (!missing.length) continue;
    console.log(`${id}: fetching ${missing.length} of ${clips.length} members (${src.kind})`);
    const got = await fetchSource(src, [...new Set(missing.map((c) => c.member))], local[id]);
    for (const c of missing) {
      const why = storeClip(c, got.get(c.member), out, pin);
      if (why) bad.push(why);
    }
  }
  if (pin) writeFileSync(manifest, JSON.stringify(man, null, 1) + "\n");
  return bad;
}

function parseArgs(argv) {
  const a = { pin: false, local: {} };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--pin") a.pin = true;
    else if (argv[i] === "--local") {
      const [id, dir] = argv[++i].split("=");
      a.local[id] = dir;
    } else if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[++i];
  }
  if (a.only) a.only = a.only.split(",");
  return a;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    console.error("fetch-corpus: --out <dir> is required");
    process.exit(2);
  }
  const bad = await buildCorpus(args);
  for (const b of bad) console.error(`CORPUS: ${b}`);
  process.exit(bad.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
