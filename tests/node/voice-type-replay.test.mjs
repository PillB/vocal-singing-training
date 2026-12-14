/**
 * The VocalSet replay of the voice-type finder (qa/eval/voice-type-replay.mjs, its manifest
 * qa/eval/vocalset-voice-type.v1.json and its zip reader qa/eval/vocalset-zip.mjs; docs/66 §17).
 *
 * The recordings are not committed, so this holds what the replay is built on: the manifest says what the
 * dataset's readme says, pins every file, and the scoring and zip reading do what their comments claim. Each
 * test names the wrong behaviour it would let through; oracles are written by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { cuesOf, finderLabel, framesOf, loadVoiceType, scoreSinger, speechPlace, summarize } from "../../qa/eval/voice-type-replay.mjs";
import { shippedDetector } from "../../qa/eval/pitch-benchmark.mjs";
import { openRemoteZip, rewrapOffsets, unwrap32 } from "../../qa/eval/vocalset-zip.mjs";

const MANIFEST = JSON.parse(readFileSync(new URL("../../qa/eval/vocalset-voice-type.v1.json", import.meta.url), "utf8"));
const VT = loadVoiceType();
const V = createRequire(import.meta.url)("../helpers/voice-type-voices.cjs");

test("the manifest gives each singer the type VocalSet's readme gives, and pins every file it uses", () => {
  // Wrong behaviour: a singer filed under the wrong type (the replay then scores the finder against it), a file
  // not pinned, or a file of a singer the manifest does not name.
  const readme = {
    f1: "soprano", f2: "soprano", f3: "soprano", f4: "soprano", f5: "mezzo-soprano", f6: "soprano", f7: "soprano", f8: "mezzo-soprano", f9: "soprano",
    m1: "baritone", m2: "tenor", m3: "tenor", m4: "bass(?)", m5: "baritone", m6: "baritone", m7: "tenor(?)", m8: "bass", m9: "countertenor", m10: "bass-baritone", m11: "tenor"
  };
  const types = Object.fromEntries(Object.values(MANIFEST.singers).map((s) => [s.readme, s.type]));
  assert.deepEqual(types, readme);
  for (const [folder, s] of Object.entries(MANIFEST.singers)) {
    assert.equal(folder, (s.readme[0] === "f" ? "female" : "male") + s.readme.slice(1), folder);
  }
  const files = Object.entries(MANIFEST.files);
  assert.equal(files.length, 381);
  for (const [f, sha] of files) {
    assert.match(sha, /^[0-9a-f]{64}$/, f);
    const singer = f.split("/")[1];
    assert.ok(MANIFEST.singers[singer], `${f}: no such singer`);
    // Names as the archive spells them: female2's second take of the scale on "u" carries "(1)", and one of
    // male4's spoken excerpts a space ("m4_ row_spoken.wav").
    assert.match(f, /^data_by_singer\/\w+\/(excerpts\/(straight|spoken)|long_tones\/straight|scales\/straight|arpeggios\/straight)\/[\w.() -]+\.wav$/, f);
  }
  assert.equal(MANIFEST.archive.license, "CC BY 4.0");
  assert.equal(MANIFEST.archive.size, 5991573193);
  assert.match(MANIFEST.archive.citation, /Wilkins.*2018.*ISMIR/);
});

test("the dataset's types in the finder's words: a countertenor has none, a bass-baritone two, a '(?)' is unsure", () => {
  // Wrong behaviour: the countertenor scored as a miss for a type the finder does not have, or a mezzo-soprano as
  // never matching "mezzo".
  assert.deepEqual(finderLabel("mezzo-soprano"), { ids: ["mezzo"], sure: true });
  assert.deepEqual(finderLabel("bass-baritone"), { ids: ["bass", "baritone"], sure: true });
  assert.deepEqual(finderLabel("countertenor").ids, []);
  assert.deepEqual(finderLabel("bass(?)"), { ids: ["bass"], sure: false });
  assert.deepEqual(finderLabel("soprano"), { ids: ["soprano"], sure: true });
});

test("a singer counts as listed when the type is among the names, and as first only when it leads", () => {
  // Wrong behaviour: "listed" read as "first" (or the other way), or a countertenor counted at all.
  assert.deepEqual(scoreSinger("tenor", { status: "labelled", candidates: ["baritone", "tenor"] }), { status: "labelled", names: ["baritone", "tenor"], first: false, listed: true });
  assert.deepEqual(scoreSinger("bass", { status: "labelled", candidates: ["baritone", "tenor"] }).listed, false);
  assert.deepEqual(scoreSinger("bass-baritone", { status: "labelled", candidates: ["baritone", "bass"] }).first, true);
  assert.deepEqual(scoreSinger("countertenor", { status: "labelled", candidates: ["soprano"] }).listed, null);
  assert.deepEqual(scoreSinger("tenor", { status: "unclear" }), { status: "unclear", names: [], first: false, listed: false });
  const singers = [
    { all: { status: "labelled", listed: true, first: true }, speech: { right: true } },
    { all: { status: "labelled", listed: true, first: false }, speech: { right: false } },
    { all: { status: "unclear", listed: false, first: false }, speech: { right: true } },
    { all: { status: "labelled", listed: null, first: null }, speech: { right: null } }
  ];
  assert.deepEqual(summarize(singers), { n: 3, named: 2, listed: 2, first: 1, speech: 2 });
});

test("speech alone picks the nearest speaking-pitch anchor among the three the sheet's octave leaves", () => {
  // Wrong behaviour: a man's speech compared with the women's anchors (the sheet's octave says which), or the
  // nearest anchor of all six. Speaking anchors: bass 44, baritone 46, tenor 47; contralto 54, mezzo 55, soprano 56.
  assert.equal(speechPlace(VT, 45.2, 52.7), "baritone", "0.8 from 46, 1.2 from 44");
  assert.equal(speechPlace(VT, 42.5, 54.8), "bass");
  assert.equal(speechPlace(VT, 50.9, 54.8), "tenor");
  assert.equal(speechPlace(VT, 55.4, 65.9), "mezzo");
  assert.equal(speechPlace(VT, 52.2, 66.3), "contralto", "a countertenor sings at the women's octave");
  assert.equal(speechPlace(VT, 53, 55), "tenor", "a man's speech at 53 is still one of the men's types");
  assert.equal(speechPlace(VT, null, 55), null);
});

test("the frames are the shipped detector's, at 30 a second, on a sung A3", () => {
  // Wrong behaviour: frames from another detector, or timed so the finder's held-note rules read them wrong.
  const sr = 16000;
  const x = new Float32Array(sr * 2);
  for (let i = 0; i < x.length; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr);
  const frames = framesOf(x, sr, shippedDetector());
  assert.ok(frames.length >= 55 && frames.length <= 60, `${frames.length} frames in 2 s`);
  const voiced = frames.filter((f) => f.hz);
  assert.ok(voiced.length > frames.length * 0.9, `${voiced.length} of ${frames.length} voiced`);
  assert.ok(voiced.every((f) => Math.abs(1200 * Math.log2(f.hz / 220)) < 20), "every voiced frame within 20 cents of 220 Hz");
});

test("each frame's confidence is the engine's clarity, so the finder drops noise the detector names a pitch for", () => {
  // Wrong behaviour: a fixed 0.7 for every frame with a pitch (how the replay read frames before docs/66 §20),
  // which passes the finder's MIN_CONF of 0.6 for any noise the detector happens to name, and so made the
  // replay blame noise for notes the app itself would never have counted.
  const sr = 16000;
  const sung = new Float32Array(sr * 2);
  for (let i = 0; i < sung.length; i++) sung[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / sr);
  const tone = framesOf(sung, sr, shippedDetector()).filter((f) => f.hz);
  assert.ok(tone.every((f) => f.conf >= 0.85), `a steady tone reads clear: lowest ${Math.min(...tone.map((f) => f.conf))}`);
  let seed = 3;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  const hiss = Float32Array.from({ length: sr * 4 }, () => 0.5 * (rnd() * 2 - 1));
  const frames = framesOf(hiss, sr, shippedDetector());
  assert.ok(frames.every((f) => f.conf < 0.6), `hiss stays under the finder's 0.6: highest ${Math.max(...frames.map((f) => f.conf)).toFixed(2)}`);
  // Control: a detector without clarity still gets the old stand-in, so other detectors keep working.
  const plain = (frame, rate) => 220 + 0 * frame.length * rate;
  assert.ok(framesOf(sung, sr, plain).every((f) => f.conf === 0.7));
});

test("each frame carries its level as the engine's rms, the square root of its samples' mean square", () => {
  // Wrong behaviour: no level (the room check would read nothing), or a level that is not the engine's (peak,
  // or the whole recording's), so the replay's room check would not be the app's.
  const sr = 16000;
  const x = Float32Array.from({ length: sr }, (_, i) => (i < sr / 2 ? 0.2 : 0.02) * Math.sin((2 * Math.PI * 220 * i) / sr));
  const frames = framesOf(x, sr, shippedDetector());
  const early = frames.find((f) => f.t > 0.2 && f.t < 0.4);
  const late = frames.find((f) => f.t > 0.8);
  assert.ok(Math.abs(early.rms - 0.2 / Math.SQRT2) < 0.003, `a 0.2 sine reads ${early.rms.toFixed(4)}`);
  assert.ok(Math.abs(late.rms - 0.02 / Math.SQRT2) < 0.0005, `a 0.02 sine reads ${late.rms.toFixed(5)}`);
});

test("a singer's low and high carry the room of the take that held them; speech and song the median of theirs", () => {
  // Wrong behaviour: one room for all the held takes (a noisy take that set the lowest note would hide behind
  // quiet ones, as a median over 15 takes did while this was built), or the room of another take than the one
  // whose note was kept.
  const p = V.SINGERS.baritone;
  const leveled = (frames, roomDb) => frames.map((f) => Object.assign({}, f, { rms: f.hz ? 0.1 : 0.1 * Math.pow(10, -roomDb / 20) }));
  const takes = {
    "s/x/long_tones/straight/a.wav": leveled(V.frames(V.low(p)), 40),
    "s/x/scales/straight/b.wav": leveled(V.frames(V.low(Object.assign({}, p, { low: p.low + 4 }))), 30),
    "s/x/arpeggios/straight/c.wav": leveled(V.frames(V.high(p)), 8),
    "s/x/excerpts/straight/s1.wav": leveled(V.frames(V.song(p)), 20),
    "s/x/excerpts/straight/s2.wav": leveled(V.frames(V.song(p)), 10),
    "s/x/excerpts/straight/s3.wav": leveled(V.frames(V.song(p)), 30),
    "s/x/excerpts/spoken/t.wav": leveled(V.frames(V.speak(p)), 25)
  };
  const m = cuesOf(Object.keys(takes), VT, (f) => takes[f]);
  assert.ok(Math.abs(m.low - p.low) < 0.5 && Math.abs(m.high - p.high) < 0.5, `low ${m.low}, high ${m.high}`);
  const r = (v) => Math.round(v);
  assert.deepEqual([r(m.room.low), r(m.room.high), r(m.room.song), r(m.room.speak)], [40, 8, 20, 25]);
  assert.equal(m.takes.length, 7);
  assert.equal(VT.classify({ age: "25+", training: "none" }, m, null, 0).noisy, true, "the noisy high take warns the answer");
});

/** A one-member zip, stored or deflated, as bytes, read back through the same range reader the replay uses. */
function zipOf(name, data, method) {
  const body = method === 8 ? zlib.deflateRawSync(data) : data;
  const nameBuf = Buffer.from(name);
  const lfh = Buffer.alloc(30);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(method, 8);
  lfh.writeUInt32LE(zlib.crc32(data), 14);
  lfh.writeUInt32LE(body.length, 18);
  lfh.writeUInt32LE(data.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  const cdh = Buffer.alloc(46);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(method, 10);
  cdh.writeUInt32LE(zlib.crc32(data), 16);
  cdh.writeUInt32LE(body.length, 20);
  cdh.writeUInt32LE(data.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE(0, 42);
  const cdOffset = lfh.length + nameBuf.length + body.length;
  const cd = Buffer.concat([cdh, nameBuf]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([lfh, nameBuf, body, cd, eocd]);
}

test("a member is read out of a zip with byte ranges alone, and a corrupt one is refused", () => {
  // Wrong behaviour: a member read from the wrong offset, or one whose bytes changed accepted as it is.
  const data = Buffer.from("RIFF....WAVE fmt data: a singer's long tone".repeat(50));
  for (const method of [0, 8]) {
    const zip = zipOf("data_by_singer/female1/x.wav", data, method);
    const ranges = [];
    const range = (url, a, b) => (ranges.push([a, b]), zip.subarray(a, b + 1));
    const z = openRemoteZip("https://example.test/z.zip", zip.length, range);
    assert.deepEqual(z.entries.map((e) => e.name), ["data_by_singer/female1/x.wav"]);
    assert.ok(z.member("data_by_singer/female1/x.wav").equals(data), `method ${method}`);
    assert.ok(ranges.every(([a, b]) => a >= 0 && b < zip.length), "every range inside the file");
    const bad = Buffer.from(zip);
    bad[30 + "data_by_singer/female1/x.wav".length + 5] ^= 0xff; // a byte of the member's data
    const broken = openRemoteZip("https://example.test/z.zip", bad.length, (url, a, b) => bad.subarray(a, b + 1));
    assert.throws(() => broken.member("data_by_singer/female1/x.wav"), /CRC|size|invalid|incorrect/i, `method ${method}`);
  }
});

test("offsets past 4 GB in a zip with no ZIP64 records are unwrapped", () => {
  // Wrong behaviour: VocalSet's members past 4 GB (stored modulo 2^32 by macOS's Archive Utility) read from 2^32
  // bytes too early.
  const W = 2 ** 32;
  const entries = rewrapOffsets([{ offset: 10 }, { offset: W - 100 }, { offset: 50 }, { offset: 900 }]);
  assert.deepEqual(entries.map((e) => e.offset), [10, W - 100, W + 50, W + 900]);
  // The central directory stored at 1000 in a 5 GB file sits at 2^32 + 1000 when that is where it is found.
  assert.equal(unwrap32(1000, 500, W + 5000, (o) => o === W + 1000), W + 1000);
  assert.equal(unwrap32(1000, 500, 4000, () => true), 1000, "a small zip is left as it is");
});
