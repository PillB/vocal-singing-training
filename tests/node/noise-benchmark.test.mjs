/**
 * The noise benchmark's machinery (qa/eval/noise-mix.mjs,
 * qa/eval/noise-metrics.mjs, qa/eval/noise-benchmark.mjs,
 * qa/eval/corpus/fetch-corpus.mjs), on hand-built inputs whose answer is
 * known without the code under test. The real run needs the corpus and is
 * nightly; docs/eval/NOISE-BENCHMARK-PLAN.md says what it measures. Each
 * test names the wrong behaviour it fails on; `node qa/mutate.mjs pitch`
 * plants each one (NB mutants).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { activeLevel, rmsDb, mixAtSnr, resample, convolve, phoneBand, bedSlice, eventTrack, alignRir } from "../../qa/eval/noise-mix.mjs";
import { noteCounts, noteMetricsOf, annotatorAgreement, riskCounts, riskCoverage, lockCounts, lockMetricsOf, trackCounts, bySinger, singerBootstrap, parseNotes } from "../../qa/eval/noise-metrics.mjs";
import { pianoTrack, liveFrames, movedBeyond, decSixBreaches, modeLockCounts, SR, loadFolds } from "../../qa/eval/noise-benchmark.mjs";
import { shippedDetector, readF0Csv } from "../../qa/eval/pitch-benchmark.mjs";
import { prng } from "../../qa/eval/pitch-metrics.mjs";
import { openRemoteZip, tarParser, cropWav, unwrap32, rewrapOffsets, buildCorpus, sha256 } from "../../qa/eval/corpus/fetch-corpus.mjs";

const require = createRequire(import.meta.url);
const Sim = require("../helpers/pitch-sim.js");
const root = new URL("../../", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8");
const sine = (f, sec, amp, sr = SR) => Float32Array.from({ length: Math.round(sec * sr) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / sr));

/* ---------- P.56 active level and mixing ---------- */

test("the active level of a steady tone is its RMS; of a tone on half the time it stays near the tone's level, not the whole file's", () => {
  // A 0.1-amplitude tone: RMS 20 log10(0.1/sqrt 2) = -23.01 dB
  assert.ok(Math.abs(activeLevel(sine(220, 4, 0.1), SR).db - -23.01) < 0.1);
  const gated = new Float32Array(8 * SR);
  for (let k = 0; k < 4; k++) gated.set(sine(220, 1, 0.1), k * 2 * SR);
  const a = activeLevel(gated, SR);
  // The whole file is 3 dB lower (-26.0); P.56's 200 ms hangover counts a little of each gap: about 1 dB under the tone
  assert.ok(a.db > -24.5 && a.db < -23.5, `active level ${a.db.toFixed(2)} dB: the tone's level less the hangover's share`);
  assert.ok(a.db - rmsDb(gated) > 1.5, "an active level of the whole file would reward a noise clip's silences");
  assert.ok(a.activity > 0.5 && a.activity < 0.7, `activity ${a.activity}`);
  assert.equal(activeLevel(new Float32Array(SR), SR).db, -Infinity);
});

test("a mixture at an active-level SNR puts the voice's active level that many dB over the interferer's", () => {
  const voice = new Float32Array(6 * SR);
  for (let k = 0; k < 3; k++) voice.set(sine(330, 1, 0.2), k * 2 * SR);
  const noise = sine(97, 6, 0.05);
  for (const snr of [-5, 0, 10, 30]) {
    const { y, gain } = mixAtSnr(voice, noise, SR, snr);
    const scaled = noise.map((v) => v * gain);
    const got = activeLevel(voice, SR).db - activeLevel(scaled, SR).db;
    assert.ok(Math.abs(got - snr) < 0.01, `asked ${snr} dB, got ${got.toFixed(3)}`);
    assert.ok(Math.abs(y[100] - (voice[100] + scaled[100])) < 1e-6);
  }
});

/* ---------- resampling, filters, rooms ---------- */

test("resampling keeps a 1 kHz tone's level and removes a tone above the new Nyquist", () => {
  const y = resample(sine(1000, 2, 0.5, 48000), 48000, SR);
  assert.equal(y.length, Math.floor(2 * 48000 * (SR / 48000)));
  assert.ok(Math.abs(rmsDb(y.subarray(2000, -2000)) - rmsDb(sine(1000, 2, 0.5))) < 0.05);
  const alias = resample(sine(23000, 1, 0.5, 48000), 48000, SR);
  assert.ok(rmsDb(alias.subarray(2000, -2000)) < -60, `a 23 kHz tone folded back at ${rmsDb(alias.subarray(2000, -2000)).toFixed(1)} dB`);
});

test("FFT convolution equals direct convolution, across block edges", () => {
  const x = Float32Array.from({ length: 140000 }, (_, i) => Math.sin(i * 0.37) * Math.cos(i * 0.011));
  const h = Float32Array.from({ length: 300 }, (_, i) => (i % 7) / 10 - 0.3);
  const y = convolve(x, h);
  for (const n of [0, 299, 65535, 65536, 65537, 139999]) {
    let d = 0;
    for (let k = 0; k < h.length && k <= n; k++) d += x[n - k] * h[k];
    assert.ok(Math.abs(y[n] - d) < 1e-4, `sample ${n}: ${y[n]} against ${d}`);
  }
  assert.deepEqual(Array.from(alignRir(Float32Array.from([0, 0.1, -2, 0.5]))), [1, -0.25]);
});

test("the phone bands: an 8 kHz headset link cuts 200 Hz and keeps 1 kHz; a phone's mic cuts 60 Hz and keeps 300 Hz", () => {
  const level = (x) => rmsDb(x.subarray(8000, -8000));
  assert.ok(level(phoneBand(sine(200, 2, 0.5), SR, "bt8k")) - level(sine(200, 2, 0.5)) < -10);
  assert.ok(Math.abs(level(phoneBand(sine(1000, 2, 0.5), SR, "bt8k")) - level(sine(1000, 2, 0.5))) < 1);
  assert.ok(level(phoneBand(sine(5000, 2, 0.5), SR, "bt8k")) < -40, "an 8 kHz link carries nothing over 4 kHz");
  assert.ok(level(phoneBand(sine(60, 2, 0.5), SR, "mems")) - level(sine(60, 2, 0.5)) < -10);
  assert.ok(Math.abs(level(phoneBand(sine(300, 2, 0.5), SR, "mems")) - level(sine(300, 2, 0.5))) < 1);
});

test("noise beds and events: seeded, as long as asked, and within the fold's window", () => {
  const bed = Float32Array.from({ length: 1000 }, (_, i) => i);
  const a = bedSlice(bed, 2500, { from: 500, to: 1000, seed: 3 });
  assert.equal(a.length, 2500);
  assert.ok(a.every((v) => v >= 500 && v < 1000), "a test-fold slice reached into the calibration half");
  assert.deepEqual(a, bedSlice(bed, 2500, { from: 500, to: 1000, seed: 3 }));
  const ev = eventTrack([sine(500, 0.5, 0.3), sine(800, 0.2, 0.9)], 10 * SR, SR, { seed: 5 });
  const busy = ev.filter((v) => v !== 0).length / ev.length;
  assert.ok(busy > 0.1 && busy < 0.6, `events cover ${busy} of the track: gaps of 0.5-3 s between them`);
});

/* ---------- note error, risk-coverage, lock ---------- */

const fr = (t, ref, est, extra = {}) => ({ t, ref, est, clar: 0.9, intf: null, ...extra });

/** A note from 0 to 0.5 s, frames every 10 ms: the trimmed interior is 0.05-0.45 s (41 frames). */
function noteFramesAt(c, { missEvery = 0 } = {}) {
  const out = [];
  for (let i = 0; i <= 50; i++) {
    const t = i / 100;
    out.push(fr(t, 220, missEvery && i % missEvery === 0 ? null : 220 * 2 ** (c / 1200)));
  }
  return out;
}

test("a note is judged by its median reading against its median annotation, at 15 and 45 cents, with a not-measured state", () => {
  const notes = [{ start: 0, f0: 220, dur: 0.5 }];
  const at = (c, o) => noteMetricsOf(noteCounts(noteFramesAt(c, o), notes));
  assert.equal(at(10).noteAcc15, 1);
  assert.equal(at(20).noteAcc15, 0, "20 cents is not the game's perfect");
  assert.equal(at(20).noteAcc45, 1);
  assert.equal(at(44.9).noteAcc45, 1);
  assert.equal(at(45.1).noteAcc45, 0);
  assert.equal(at(45.1).noteWrong, 1);
  // Readings on every other frame: 21 of 41, just over half, measured. On every frame but each third: measured.
  assert.equal(at(0, { missEvery: 2 }).notMeasured, 0);
  const sparse = noteFramesAt(0).map((f, i) => (i % 3 ? { ...f, est: null } : f));
  const m = noteMetricsOf(noteCounts(sparse, notes));
  assert.equal(m.notMeasured, 1, "a note read on a third of its frames is not measured");
  assert.equal(m.noteAcc45, 0, "a not-measured note counts as a miss in accuracy");
  assert.equal(m.noteWrong, null, "and not as a wrong note");
  // The onset glide is trimmed: 50 ms of a wrong pitch at the start changes nothing
  const glide = noteFramesAt(5).map((f) => (f.t < 0.05 ? { ...f, est: 300 } : f));
  assert.equal(noteMetricsOf(noteCounts(glide, notes)).noteAcc15, 1);
  assert.equal(noteMetricsOf(noteCounts(noteFramesAt(0), [{ start: 0, f0: 220, dur: 0.09 }])).notes, 0, "a note under 100 ms is not judged");
});

test("the human ceiling pairs each annotator-1 note with the annotator-2 note overlapping it most, by pitch", () => {
  const a1 = parseNotes("0.0,220,0.5\n0.6,330,0.4\n1.2,440,0.05\n2.0,262,0.3\n");
  const a2 = parseNotes("0.05,221.5,0.5\n0.6,336,0.4\n2.2,262,0.3\n");
  // 220 vs 221.5: 11.8 c; 330 vs 336: 31.2 c; the 50 ms note is not judged; the last overlaps a third of its note only
  assert.deepEqual(annotatorAgreement(a1, a2), { notes: 2, within15: 1, within45: 2 });
});

test("risk against coverage: a clarity that separates right from wrong gives a lower area than one that does not", () => {
  const frames = [];
  for (let i = 0; i < 100; i++) frames.push(fr(i, 200, i < 80 ? 200 : 300, { clar: i < 80 ? 0.95 : 0.35 }));
  const good = riskCoverage(riskCounts(frames));
  const blind = riskCoverage(riskCounts(frames.map((f) => ({ ...f, clar: 0.95 }))));
  // Every answer: 20 % wrong. At a 0.4 bar the 20 wrong ones go: 80 % coverage, 0 % risk.
  const p = (r, bar) => r.curve.find((c) => c.bar === bar);
  assert.equal(p(good, 0).risk, 0.2);
  assert.equal(p(good, 0.4).coverage, 0.8);
  assert.equal(p(good, 0.4).risk, 0);
  assert.ok(good.aurc < blind.aurc, `AURC ${good.aurc} against ${blind.aurc}`);
  assert.equal(blind.aurc, 0.2, "a confidence that is the same everywhere has the risk of every answer");
});

test("lock onto an interferer: answered at its pitch and away from the learner's, and silent credit", () => {
  const f = [
    fr(0, 220, 330, { intf: 330 }), //  locked: on the piano, 702 c from the learner
    fr(1, 220, 220, { intf: 330 }), //  on the learner
    fr(2, 0, 330, { intf: 330 }), //    learner silent, answered at the piano: lock and silent credit
    fr(3, 0, null, { intf: 330 }), //   learner silent, nothing answered
    fr(4, 220, 222, { intf: 220 }), //  unison: on both, not a lock
    fr(5, 220, 262, { intf: [262, 330, 392] }), // a chord tone: lock
    fr(6, 220, 500, { intf: null }) //  wrong, but no interferer
  ];
  const k = lockCounts(f);
  assert.deepEqual(k, { answered: 6, lock: 3, silent: 2, silentLock: 1 });
  assert.deepEqual(lockMetricsOf(k), { lock: 0.5, silentLock: 0.5 });
});

/* ---------- intervals by singer ---------- */

const perfect = (n) => Array.from({ length: n }, (_, i) => fr(i / 100, 300, 300));
const useless = (n) => Array.from({ length: n }, (_, i) => fr(i / 100, 300, null));

test("intervals resample singers, not recordings: ten takes of one singer do not count as ten singers", () => {
  const perTrack = [...Array.from({ length: 10 }, (_, i) => ({ id: `a${i}`, singer: "A", counts: trackCounts(perfect(50)) })), { id: "b", singer: "B", counts: trackCounts(useless(500)) }];
  const s = bySinger(perTrack);
  assert.equal(s.length, 2);
  const ci = singerBootstrap(s, null, { reps: 400, seed: 3 });
  assert.equal(ci.RPA.point, 0.5);
  // Two singers, one perfect, one useless: the interval spans nearly all of 0 to 1 (by recording it would be about 0.3-0.7)
  assert.ok(ci.RPA.lo <= 0.05 && ci.RPA.hi >= 0.95, `RPA interval [${ci.RPA.lo}, ${ci.RPA.hi}]`);
  assert.ok(ci.RPA.lo99 <= ci.RPA.lo && ci.RPA.hi99 >= ci.RPA.hi, "the Bonferroni interval contains the 95 % one");
});

test("a paired difference of a condition with itself is exactly zero; one every singer shares excludes zero", () => {
  const base = bySinger(["A", "B", "C", "D"].map((s, i) => ({ singer: s, counts: trackCounts([...perfect(40 + 10 * i), ...useless(20)]) })));
  const same = singerBootstrap(base, base, { reps: 300, seed: 1 });
  assert.deepEqual([same.RPA.point, same.RPA.lo, same.RPA.hi], [0, 0, 0]);
  const worse = bySinger(["A", "B", "C", "D"].map((s, i) => ({ singer: s, counts: trackCounts([...perfect(30 + 10 * i), ...useless(30)]) })));
  const d = singerBootstrap(base, worse, { reps: 300, seed: 1 });
  assert.ok(d.RPA.hi < 0, `every singer lost 10 frames: the paired interval [${d.RPA.lo}, ${d.RPA.hi}] excludes zero`);
  assert.ok(d.RPA.lo99 < d.RPA.lo, `the Bonferroni-adjusted bound ${d.RPA.lo99} is wider than the 95 % one ${d.RPA.lo}`);
});

/* ---------- folds ---------- */

test("the folds split singers, not recordings, span low and high voices, and are frozen", () => {
  const folds = loadFolds();
  const [cal, tst] = [folds.vocadito.calibration, folds.vocadito.test];
  assert.equal(cal.filter((s) => tst.includes(s)).length, 0, "a singer in both folds");
  assert.equal(new Set([...cal, ...tst]).size, 29, "every Vocadito singer in a fold");
  const meta = read("docs/eval/pitch-benchmark-vocadito.json");
  const tracks = JSON.parse(meta).perTrack;
  for (const t of tracks) {
    const n = Number(t.id.split("_")[1]);
    const fold = cal.includes(t.singer) ? "calibration" : "test";
    assert.ok(folds.vocaditoTracks[fold].includes(n), `${t.id} (${t.singer}) is not with its singer's fold`);
  }
  assert.equal(folds.vocalset.calibration.filter((s) => folds.vocalset.test.includes(s)).length, 0);
  const hash = createHash("sha256").update(JSON.stringify({ v: folds.vocadito, s: folds.vocalset })).digest("hex").slice(0, 16);
  assert.equal(hash, FROZEN_FOLDS, "the folds changed: a test set chosen after seeing results is not a test set (update this hash only with the reason in the ledger)");
});
const FROZEN_FOLDS = "82c67d4ea4925e05";

/* ---------- the piano, frames and the controls ---------- */

test("the piano track sounds each note at its interval from the learner's, through the phone speaker", () => {
  const notes = [{ start: 0.2, f0: 220, dur: 0.6 }, { start: 1.0, f0: 330, dur: 0.4 }];
  const det = shippedDetector();
  for (const [mode, iv, want] of [["single", 0, 220], ["single", 12, 440], ["loop", 2, 246.94], ["single", -12, 110]]) {
    const p = pianoTrack(notes, 2 * SR, { mode, interval: iv });
    assert.ok(Math.abs(1200 * Math.log2(p.at(0.4)[0] / want)) < 1, `${mode} ${iv}: the piano's pitch at 0.4 s is ${p.at(0.4)}`);
    const frames = liveFrames(p.x, Array.from({ length: 20 }, (_, k) => ({ t: 0.35 + k * 0.01, f0: 0 })), det, { stride: 1 });
    const read = frames.filter((f) => f.est && Math.abs(1200 * Math.log2(f.est / want)) < 50).length;
    // An octave below through a phone speaker (250 Hz high-pass) loses its fundamental: read its octave instead
    if (iv >= 0) assert.ok(read >= 10, `${mode} ${iv}: the detector reads the piano's note on ${read} of 20 frames`);
  }
  assert.equal(pianoTrack(notes, 3 * SR, { mode: "single", interval: 0 }).at(2.5), null, "a single note is 1.2 s long: silent after it");
  assert.deepEqual(pianoTrack(notes, 2 * SR, { mode: "chord", interval: 0 }).at(0.3).map((h) => Math.round(h)), [220, 277, 330]);
});

test("live frames carry the engine's clarity, higher on a sung vowel than on noise, and the interferer's pitch", () => {
  const sig = Sim.render({ kind: "vowel", voice: "female", vowel: "a", f0: 330, sec: 1, levelDb: -24 }, SR);
  const ann = Array.from({ length: 30 }, (_, k) => ({ t: 0.3 + k * 0.02, f0: 330 }));
  const det = shippedDetector();
  const v = liveFrames(sig.x, ann, det, { at: () => 440 });
  const n = liveFrames(Float32Array.from({ length: SR }, () => Math.random() * 0.2 - 0.1), ann, det);
  const mean = (a) => a.reduce((s, f) => s + f.clar, 0) / a.length;
  assert.ok(mean(v) > 0.9 && mean(n) < 0.5, `clarity ${mean(v)} on the vowel, ${mean(n)} on noise`);
  assert.ok(v.every((f) => f.intf === 440));
});

test("a planted change moves a row only when its point leaves the shipped interval in the worse direction", () => {
  const shipped = { VFA: { point: 0.1, lo: 0.08, hi: 0.12 }, RPA: { point: 0.8, lo: 0.75, hi: 0.85 } };
  assert.deepEqual(movedBeyond(shipped, { VFA: { point: 0.15 }, RPA: { point: 0.8 } }, { VFA: "up", RPA: "down" }), ["VFA"]);
  assert.deepEqual(movedBeyond(shipped, { VFA: { point: 0.05 }, RPA: { point: 0.9 } }, { VFA: "up", RPA: "down" }), [], "better is not a move");
  assert.deepEqual(movedBeyond(shipped, { VFA: { point: 0.11 }, RPA: { point: 0.7 } }, { VFA: "up", RPA: "down" }), ["RPA"]);
  const committed = { noise: [{ kind: "white", snrDb: 0, RPA: 0.24 }] };
  assert.deepEqual(decSixBreaches([{ kind: "white", snrDb: 0, RPA: 0.243 }], committed), []);
  assert.equal(decSixBreaches([{ kind: "white", snrDb: 0, RPA: 0.25 }], committed).length, 1);
  assert.equal(decSixBreaches([{ kind: "pink", snrDb: 0, RPA: 0.3 }], committed).length, 1, "a row the committed report lacks");
});

test("the bleed guard through the mode: the trill credits a learner 2 semitones off less with its blank than without it", () => {
  // The app's piano alone, 10 dB over a silent learner: every credit is the piano's
  const notes = [0.3, 2.0, 3.7].map((s, i) => ({ start: s, f0: [196, 262, 330][i], dur: 1.4 }));
  const ann = Array.from({ length: Math.round(5.5 / (256 / SR)) }, (_, k) => ({ t: (k * 256) / SR, f0: 0 }));
  const track = { notesA1: notes, ann };
  const x = pianoTrack(notes, Math.round(5.5 * SR), { mode: "single", interval: 0 }).x.map((v) => v * 3);
  const shipped = modeLockCounts(x, track, { interval: 0 });
  const noBlank = modeLockCounts(x, track, { interval: 0, edits: [["js/practice-modes.js", "this.state.refBlank = this.profile.refBlankMs == null ? 250 : this.profile.refBlankMs;", "this.state.refBlank = 0;"]] });
  assert.ok(shipped.frames > 100);
  assert.ok(noBlank.credited > shipped.credited, `credited ${shipped.credited} with the blank, ${noBlank.credited} without`);
});

test("the clarity control: MIN_CLARITY 0.3 answers a vowel buried in noise that the shipped 0.55 leaves unread", () => {
  const det = shippedDetector();
  const low = shippedDetector([["const MIN_CLARITY = 0.55;", "const MIN_CLARITY = 0.3;"]]);
  const sig = Sim.render({ kind: "vowel", voice: "male", vowel: "a", f0: 150, sec: 3, levelDb: -24 }, SR);
  const rnd = prng(9);
  const x = sig.x.map((v) => v + 0.12 * (rnd() * 2 - 1));
  const ann = Array.from({ length: 300 }, (_, k) => ({ t: 0.2 + k * 0.0058, f0: 150 }));
  const answered = (d) => liveFrames(x, ann, d, { stride: 1 }).filter((f) => f.est != null).length;
  assert.ok(answered(low) > answered(det) + 100, `answered ${answered(det)} at 0.55, ${answered(low)} at 0.3`);
});

/* ---------- the corpus fetcher ---------- */

/**
 * A zip of `files` (deflated), as one volume or split at byte `cut` into two
 * (each entry's offset and the central directory's on their own volume, as
 * a split zip writes them).
 */
function zipOf(files, cut = Infinity) {
  const locals = [];
  const central = [];
  let off = 0;
  const where = (o) => (o >= cut ? [1, o - cut] : [0, o]);
  for (const [name, body, stored] of files) {
    const data = stored ? body : zlib.deflateRawSync(body);
    const n = Buffer.from(name);
    const [lh, ch] = [Buffer.alloc(30), Buffer.alloc(46)];
    lh.writeUInt32LE(0x04034b50, 0);
    ch.writeUInt32LE(0x02014b50, 0);
    for (const [h, base] of [[lh, 8], [ch, 10]]) {
      h.writeUInt16LE(stored ? 0 : 8, base);
      h.writeUInt32LE(zlib.crc32(body), base + 6);
      h.writeUInt32LE(data.length, base + 10);
      h.writeUInt32LE(body.length, base + 14);
      h.writeUInt16LE(n.length, base + 18);
    }
    const [disk, rel] = where(off);
    ch.writeUInt16LE(disk, 34);
    ch.writeUInt32LE(rel, 42);
    locals.push(lh, n, data);
    central.push(ch, n);
    off += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  const [cdDisk, cdRel] = where(off);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(cut < Infinity ? 1 : 0, 4);
  end.writeUInt16LE(cdDisk, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(cdRel, 16);
  const all = Buffer.concat([...locals, cd, end]);
  return cut < Infinity ? [all.subarray(0, cut), all.subarray(cut)] : all;
}

test("a zip member is read by byte ranges, from one volume or across a split", () => {
  const a = Buffer.from("living room ".repeat(500));
  const b = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7) % 256));
  const files = [["x/a.wav", a], ["x/b.wav", b]];
  const zip = zipOf(files);
  const range = (buf) => (url, s, e) => buf.subarray(s, e + 1);
  const one = openRemoteZip([{ url: "one", size: zip.length }], range(zip));
  assert.deepEqual(one.member("x/b.wav"), b);
  // Split so that b's compressed data straddles the two volumes (as FSD50K.eval_audio.z01 + .zip)
  const cut = zip.indexOf(Buffer.from("x/b.wav")) + 200;
  const [v1, v2] = zipOf(files, cut);
  const split = openRemoteZip([{ url: "v1", size: v1.length }, { url: "v2", size: v2.length }], (url, s, e) => (url === "v1" ? v1 : v2).subarray(s, e + 1));
  assert.deepEqual(split.member("x/a.wav"), a);
  assert.deepEqual(split.member("x/b.wav"), b, "a member read across the volume boundary");
  assert.throws(() => one.member("x/c.wav"), /no member/);
  // A stored (uncompressed) member with one byte changed: only its CRC can tell
  const plain = zipOf([["x/s.wav", a, true]]);
  assert.deepEqual(openRemoteZip([{ url: "p", size: plain.length }], range(plain)).member("x/s.wav"), a);
  plain[30 + "x/s.wav".length + 5] ^= 0x01;
  assert.throws(() => openRemoteZip([{ url: "p", size: plain.length }], range(plain)).member("x/s.wav"), /CRC/);
});

test("a zip over 4 GB without ZIP64 records: offsets stored modulo 2^32 are put back in order", () => {
  const G = 2 ** 32;
  const e = rewrapOffsets([{ offset: 100 }, { offset: G - 10 }, { offset: 50 }, { offset: 900 }, { offset: 20 }].map((x) => ({ ...x })));
  assert.deepEqual(e.map((x) => x.offset), [100, G - 10, G + 50, G + 900, 2 * G + 20]);
  // The directory 6 GB in: stored as 6 GB - 4 GB
  assert.equal(unwrap32(2 * 2 ** 30, 1000, 6 * 2 ** 30 + 2000, (o) => o === 6 * 2 ** 30), 6 * 2 ** 30);
});

test("tar: members are kept by name, long names honoured, others skipped", () => {
  const block = (name, size, type = "0") => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 99), 0);
    h.write(size.toString(8).padStart(11, "0"), 124);
    h.write(type, 156);
    return h;
  };
  const pad = (b) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  const long = "musan/speech/librivox/" + "x".repeat(120) + ".wav";
  const tar = Buffer.concat([block("a.txt", 3), pad(Buffer.from("abc")), block("././@LongLink", long.length + 1, "L"), pad(Buffer.from(long + "\0")), block("ignored", 5), pad(Buffer.from("12345")), block("b.wav", 4), pad(Buffer.from("WAVE")), Buffer.alloc(1024)]);
  const got = new Map();
  const feed = tarParser((n) => n !== "a.txt", (n, b) => got.set(n, b.toString()));
  for (let i = 0; i < tar.length; i += 333) feed(tar.subarray(i, i + 333)); // chunk edges inside headers and bodies
  assert.deepEqual([...got], [[long, "12345"], ["b.wav", "WAVE"]]);
});

test("a cropped WAV keeps its format and holds exactly the asked seconds", () => {
  const sr = 16000;
  const pcm = Buffer.alloc(sr * 2 * 3);
  for (let i = 0; i < sr * 3; i++) pcm.writeInt16LE(i % 30000, i * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sr, 24);
  head.writeUInt32LE(sr * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  const c = cropWav(Buffer.concat([head, pcm]), 1, 1.5);
  assert.equal(c.readUInt32LE(40), sr * 1.5 * 2);
  assert.equal(c.readInt16LE(44), sr % 30000, "the crop starts at 1 s");
  assert.equal(c.length, 44 + sr * 3);
});

test("the corpus build fails on a member whose hash is not the pinned one, and writes nothing for it", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "corpus-"));
  try {
    const body = Buffer.from("RIFF fake audio");
    const src = path.join(dir, "src.bin");
    writeFileSync(src, body);
    const man = path.join(dir, "m.json");
    const clip = { source: "local", member: "src.bin", family: "x", fold: "cal", memberSha256: sha256(body), sha256: sha256(body) };
    writeFileSync(man, JSON.stringify({ sources: { local: { kind: "file", url: `file://${src}` } }, clips: [clip] }));
    assert.deepEqual(await buildCorpus({ out: path.join(dir, "out"), manifest: man }), []);
    writeFileSync(man, JSON.stringify({ sources: { local: { kind: "file", url: `file://${src}` } }, clips: [{ ...clip, member: "other.bin", memberSha256: "0".repeat(64) }] }));
    const bad = await buildCorpus({ out: path.join(dir, "out2"), manifest: man });
    assert.equal(bad.length, 1);
    assert.match(bad[0], /pinned 0{64}/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Vocadito note files parse to onset, pitch and duration", () => {
  assert.deepEqual(parseNotes("0.452789116,104.585,0.081269841\n\n1.3,120.5,0.2\n"), [{ start: 0.452789116, f0: 104.585, dur: 0.081269841 }, { start: 1.3, f0: 120.5, dur: 0.2 }]);
  assert.ok(readF0Csv);
});
