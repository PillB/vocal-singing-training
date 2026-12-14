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
import { noteCounts, noteMetricsOf, annotatorAgreement, riskCounts, riskCoverage, lockCounts, lockMetricsOf, trackCounts, bySinger, singerBootstrap, parseNotes, modeOnlyCounts, addTrackCounts, allMetricsOf, silverLabels, silverNotes, pooler, weightedQuantile } from "../../qa/eval/noise-metrics.mjs";
import { pianoTrack, liveFrames, movedBeyond, decSixBreaches, modeLockCounts, SR, loadFolds, controlVerdicts, noiseGateBreaches, conditions, loadHigh, CLARITY_EDIT, BLEED_EDIT, edgeSnr, bandEdges, REAL_FAMILIES, reportJson } from "../../qa/eval/noise-benchmark.mjs";
import { shippedDetector, readF0Csv } from "../../qa/eval/pitch-benchmark.mjs";
import { prng, quantile } from "../../qa/eval/pitch-metrics.mjs";
import { openRemoteZip, tarParser, cropWav, unwrap32, rewrapOffsets, buildCorpus, sha256, fetchTarMembers } from "../../qa/eval/corpus/fetch-corpus.mjs";
import { reproBreaches, pyinRow } from "../../qa/eval/repro-check.mjs";
import { cardSection, currentSection, bandsFile, captureNote, CARD, BANDS_FILE, REPORT as CARD_REPORT, ARMS as ARMS_REGISTRY, FAMILY_NAMES } from "../../qa/eval/noise-card.mjs";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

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

test("a resample's metrics pooled from counts merged once are the ones pooling every take again gives, ties and repeats included", () => {
  const r = prng(17);
  // five singers, each with notes and frames whose cents repeat (ties across singers) and some wrong or silent
  const take = (n, off) => Array.from({ length: n }, (_, i) => fr(i / 100, 220, r() < 0.1 ? null : 220 * 2 ** ((Math.round(r() * 40) - 20 + off) / 1200)));
  const units = [30, 45, 24, 60, 25].map((n, i) => trackCounts(take(n, i % 2 ? 3 : 0), [{ start: 0, dur: n / 200, f0: 220 }, { start: n / 200, dur: n / 200, f0: 220 }]));
  const pool = pooler(units);
  for (const idx of [[0, 1, 2, 3, 4], [3, 3, 3, 0, 1], [2, 2, 2, 2, 2], [4, 0, 4, 1, 4]]) {
    const slow = allMetricsOf(addTrackCounts(idx.map((i) => units[i])));
    assert.ok(slow.medianAbsCents > 0 && slow.noteMedianCents > 0, "both medians are measured, so both walks are checked");
    assert.deepEqual(pool(idx), slow, `draw ${idx}`);
  }
  const lean = pooler(units, { medians: false })([3, 3, 1, 0, 2]);
  const slow = allMetricsOf(addTrackCounts([3, 3, 1, 0, 2].map((i) => units[i])));
  assert.deepEqual([lean.noteAcc45, lean.noteWrong, lean.RPA, lean.medianAbsCents], [slow.noteAcc45, slow.noteWrong, slow.RPA, null], "ratios kept, medians skipped");
});

test("a weighted quantile is the quantile of the values repeated by their weights", () => {
  const merged = { v: Float64Array.from([1, 2, 2, 5, 9]), unit: Int32Array.from([0, 1, 0, 2, 1]) };
  const expand = (m) => [1, 2, 2, 5, 9].flatMap((v, j) => Array(m[merged.unit[j]]).fill(v)).sort((a, b) => a - b);
  for (const m of [[1, 1, 1], [3, 0, 1], [0, 2, 5], [0, 0, 1]]) {
    for (const q of [0, 0.25, 0.5, 0.9, 1]) assert.equal(weightedQuantile(merged, Int32Array.from(m), q), quantile(expand(m), q), `weights ${m}, q ${q}`);
  }
  assert.equal(weightedQuantile(merged, Int32Array.from([0, 0, 0]), 0.5), null, "no value drawn");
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
  const noBlank = modeLockCounts(x, track, { interval: 0, edits: [BLEED_EDIT] });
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

test("a tar.gz stream cut by the network resumes from the byte it stopped at, and fails after its retries", async () => {
  const block = (name, size) => {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(size.toString(8).padStart(11, "0"), 124);
    h.write("0", 156);
    return h;
  };
  const rnd = prng(3);
  const body = Buffer.from(Array.from({ length: 300000 }, () => Math.floor(rnd() * 256))); // incompressible, so the gzip is 300 kB too
  const tar = Buffer.concat([block("big.wav", body.length), body, Buffer.alloc((512 - (body.length % 512)) % 512), block("small.wav", 4), Buffer.from("WAVE"), Buffer.alloc(508 + 1024)]);
  const gz = zlib.gzipSync(tar);
  const asked = [];
  // a server that cuts every connection after 40 kB, as a proxy does
  const cutting = (url, offset) => {
    asked.push(offset);
    const child = new EventEmitter();
    const end = Math.min(gz.length, offset + 40000);
    child.stdout = Readable.from([gz.subarray(offset, end)]);
    child.stdout.on("end", () => setImmediate(() => child.emit("close", end < gz.length ? 56 : 0)));
    return child;
  };
  const got = await fetchTarMembers("https://example.invalid/x.tar.gz", () => true, { retries: 50, spawnCurl: cutting });
  assert.ok(got.get("big.wav").equals(body), "the member is whole across the cuts");
  assert.equal(got.get("small.wav").toString(), "WAVE");
  assert.ok(asked.length > 2, "it was cut and resumed");
  assert.deepEqual(asked, asked.map((_, i) => Math.min(i * 40000, gz.length)), "each resume asks from the byte the last one stopped at");
  await assert.rejects(fetchTarMembers("https://example.invalid/x.tar.gz", () => true, { retries: 1, spawnCurl: cutting }), /after 1 resumes/);
});

test("a corpus built from an archive already unpacked is checked against the same pins", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "local-"));
  try {
    const body = Buffer.from("RIFF a room response");
    require("node:fs").mkdirSync(path.join(dir, "unpacked", "room"), { recursive: true });
    writeFileSync(path.join(dir, "unpacked", "room", "ir.wav"), body);
    const clip = { source: "rooms", member: "./room/ir.wav", family: "room", fold: "cal", memberSha256: sha256(body), sha256: sha256(body) };
    const man = path.join(dir, "m.json");
    writeFileSync(man, JSON.stringify({ sources: { rooms: { kind: "tar.gz", url: "https://example.invalid/never.tar.gz" } }, clips: [clip] }));
    assert.deepEqual(await buildCorpus({ out: path.join(dir, "out"), manifest: man, local: { rooms: path.join(dir, "unpacked") } }), []);
    writeFileSync(path.join(dir, "unpacked", "room", "ir.wav"), "RIFF another response");
    const bad = await buildCorpus({ out: path.join(dir, "out2"), manifest: man, local: { rooms: path.join(dir, "unpacked") } });
    assert.equal(bad.length, 1, "a local file that is not the pinned one is refused");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the reproduction check: pYIN within a tenth of a point passes, beyond it or missing fails", () => {
  const r = (RPA, VR = 0.99, OA = 0.88) => ({ tracker: "pYIN (librosa)", answered: { RPA: { point: RPA }, VR: { point: VR }, OA: { point: OA } } });
  assert.deepEqual(reproBreaches(r(0.9839), r(0.98392)), []);
  assert.deepEqual(reproBreaches(r(0.9849), r(0.9839)), [], "exactly 0.1 point is within");
  assert.equal(reproBreaches(r(0.9851), r(0.9839)).length, 1);
  assert.equal(reproBreaches(r(0.9839, 0.97), r(0.9839)).length, 1, "voicing drift is caught too");
  assert.equal(reproBreaches(null, r(0.98)).length, 1);
  assert.equal(pyinRow([{ tracker: "CREPE tiny" }, r(0.5)]).answered.RPA.point, 0.5);
  const committed = pyinRow(JSON.parse(read("docs/eval/pitch-benchmark-vocadito.json")).baselines);
  assert.ok(committed && Math.abs(committed.answered.RPA.point - 0.98392) < 1e-5, "the committed pYIN row the weekly job compares with");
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

test("the planted defects are the shipped lines: each control edit's anchor is in the file it patches", () => {
  assert.ok(read("js/pitch-visualizer.js").includes(CLARITY_EDIT[0]), "MIN_CLARITY anchor");
  assert.ok(read(BLEED_EDIT[0]).includes(BLEED_EDIT[1]), "refBlank anchor");
  assert.notEqual(CLARITY_EDIT[0], CLARITY_EDIT[1]);
  assert.notEqual(BLEED_EDIT[1], BLEED_EDIT[2]);
});

test("the mode's credit adds over recordings as counts, not as an average of rates", () => {
  const k = addTrackCounts([modeOnlyCounts({ frames: 90, credited: 9 }), modeOnlyCounts({ frames: 10, credited: 10 })]);
  assert.equal(allMetricsOf(k).modeLock, 0.19, "19 of 100 frames; the mean of 10 % and 100 % would be 55 %");
  assert.equal(allMetricsOf(addTrackCounts([trackCounts([])])).modeLock, undefined, "no mode measured, no mode metric");
});

const row = (id, test, extra = {}) => ({ id, test, cal: test, ...extra });
const iv = (point, lo, hi) => ({ point, lo, hi });

test("control verdicts: each passes only when its planted row leaves the shipped interval, and control 1 only when the Dec 6 rows match", () => {
  const pitch = { noise: ["white", "pink"].flatMap((kind) => [20, 10, 0].map((snrDb) => ({ kind, snrDb, RPA: 0.5 }))) };
  const decSix = pitch.noise.map((r) => ({ ...r }));
  const shippedBabble = [0, 5, 10].map((snr) => row(`babble@${snr}`, { gross: iv(0.1, 0.08, 0.12), VFA: iv(0.2, 0.18, 0.22) }));
  const moved = [0, 5, 10].map((snr) => row(`control-clarity:babble@${snr}`, { gross: iv(0.2, 0.18, 0.22), VFA: iv(0.2, 0, 1) }, { control: "clarity" }));
  const mode = [row("mode:piano-single+2@-10", { modeLock: iv(0.05, 0.02, 0.08) }), row("control-bleed:piano-single+2@-10", { modeLock: iv(0.3, 0.2, 0.4) }, { control: "bleed" })];
  const ok = controlVerdicts([...shippedBabble, ...moved, ...mode], decSix, pitch);
  assert.deepEqual(ok.map((c) => [c.control, c.passed]), [["dec6", true], ["clarity", true], ["bleed", true]]);
  // one babble row that did not move fails control 2: every row must move
  const still = moved.map((r, i) => (i === 2 ? row(r.id, { gross: iv(0.11, 0, 1), VFA: iv(0.21, 0, 1) }, { control: "clarity" }) : r));
  assert.equal(controlVerdicts([...shippedBabble, ...still, ...mode], decSix, pitch).find((c) => c.control === "clarity").passed, false);
  // a bleed row inside the shipped interval fails control 3
  const flat = [mode[0], row(mode[1].id, { modeLock: iv(0.07, 0, 1) }, { control: "bleed" })];
  assert.equal(controlVerdicts([...shippedBabble, ...moved, ...flat], decSix, pitch).find((c) => c.control === "bleed").passed, false);
  // ... and on either fold: moving on the calibration fold alone is not enough
  const calOnly = [mode[0], { ...mode[1], test: { modeLock: iv(0.07, 0, 1) } }];
  assert.equal(controlVerdicts([...shippedBabble, ...moved, ...calOnly], decSix, pitch).find((c) => c.control === "bleed").passed, false);
  // a Dec 6 row 1 point off fails control 1
  const off = decSix.map((r, i) => (i === 4 ? { ...r, RPA: 0.51 } : r));
  assert.equal(controlVerdicts([], off, pitch)[0].passed, false);
  // a run without the planted rows reports no verdict for them, rather than a pass
  assert.deepEqual(controlVerdicts(shippedBabble, null, pitch), []);
});

test("the full run plants the controls; a quick run does not", () => {
  const full = conditions({}, { quick: false });
  assert.deepEqual(full.filter((c) => c.control === "clarity").map((c) => c.snrDb), [0, 5, 10]);
  assert.ok(full.filter((c) => c.control === "clarity").every((c) => c.edits[0] === CLARITY_EDIT));
  assert.deepEqual(full.filter((c) => c.kind === "mode").map((c) => [c.id, !!c.appEdits]), [["mode:piano-single+2@-10", false], ["control-bleed:piano-single+2@-10", true], ["mode:piano-single+2@0", false], ["control-bleed:piano-single+2@0", true]]);
  assert.equal(conditions({}, { quick: true }).filter((c) => c.control || c.kind).length, 0);
  assert.equal(full.filter((c) => c.set === "high").length, 0, "no high-voice rows without VocalSet");
  const high = conditions({}, { high: true }).filter((c) => c.set === "high").map((c) => c.id);
  assert.deepEqual(high, ["high:clean", "high:piano-single+0@0", "high:piano-single+0@10", "high:piano-single-12@0", "high:piano-single-12@10", "high:piano-loop+0@0", "high:piano-loop+0@10"], "without the noise corpus, the piano rows only");
});

test("a committed report keeps six significant digits, whole numbers and nulls as they are", () => {
  const back = JSON.parse(reportJson({ rows: [{ point: 0.123456789, lo95: -0.0000123456789, singers: 14, snrDb: -5, hi: null, ci: [2.5, Infinity] }] }));
  assert.deepEqual(back.rows[0], { point: 0.123457, lo95: -0.0000123457, singers: 14, snrDb: -5, hi: null, ci: [2.5, null] });
});

test("each room response is its own row, though BUT names every response file alike", () => {
  const ir = (spk, fold) => ({ clip: { room: "VUT_FIT_L207", roomKind: "small office", rt60s: 1.3, micDistanceM: 1.1, member: `./VUT_FIT_L207/MicID01/${spk}/01/RIR/IR_sweep_15s_45Hzto22kHz_FS16kHz.v00.wav`, fold }, x: new Float32Array([1]) });
  const corpus = { room: { cal: [ir("SpkID03_20171229_S", "cal"), ir("SpkID02_20171229_T", "cal")], test: [ir("SpkID02_20171227_S", "test")] } };
  const rooms = conditions(corpus, { quick: false }).filter((c) => c.room);
  assert.equal(rooms.length, 6, "three responses, each clean and with the living room at 10 dB");
  assert.equal(new Set(rooms.map((c) => c.id)).size, 6, "no two rows share an id, so no row pools two positions");
  assert.deepEqual(rooms.map((c) => c.onlyFold), ["cal", "cal", "cal", "cal", "test", "test"]);
  assert.deepEqual([rooms[0].rt60s, rooms[0].micDistanceM], [1.3, 1.1], "the card can say which room and how far");
});

test("the nightly gate: a shipped row 1 point worse than committed fails, a control row or a better row does not", () => {
  const committed = { rows: [row("babble@0", { noteAcc45: iv(0.8), RPA: iv(0.7), noteWrong: iv(0.05), lock: iv(0.01) })] };
  const same = { rows: [row("babble@0", { noteAcc45: iv(0.795), RPA: iv(0.75), noteWrong: iv(0.05), lock: iv(0.0) })] };
  assert.deepEqual(noiseGateBreaches(same, committed), []);
  const worse = { rows: [row("babble@0", { noteAcc45: iv(0.78), RPA: iv(0.7), noteWrong: iv(0.07), lock: iv(0.01) })] };
  assert.equal(noiseGateBreaches(worse, committed).length, 4, "note accuracy and wrong notes, on both folds");
  assert.match(noiseGateBreaches(worse, committed)[0], /^\S+ (cal|test) \w+: \d+\.\d % against \d+\.\d % committed, worse by more than 1\.0 points\. Fix the detector change, or re-measure/, "a breach names the row, fold, metric, both values, the tolerance and the next step");
  const control = { rows: [row("babble@0", { noteAcc45: iv(0.5) }, { control: "clarity" })] };
  assert.deepEqual(noiseGateBreaches(control, committed), [], "a planted row is meant to be worse");
});

test("silver labels: agreement within 20 cents gives the geometric mean, silence where both are unvoiced, nothing where they dispute", () => {
  const f = silverLabels({ crepeHz: [440, 440, 440, 440, 300], crepePeriodicity: [0.9, 0.9, 0.1, 0.1, 0.9], pyinHz: [445, 470, 0, 440, 300 * 2 ** (21 / 1200)] });
  assert.ok(Math.abs(f[0] - Math.sqrt(440 * 445)) < 1e-9, "19.6 c apart: labelled");
  assert.equal(f[1], null, "114 c apart: disputed");
  assert.equal(f[2], 0, "both unvoiced: silence");
  assert.equal(f[3], null, "only pYIN voiced: disputed");
  assert.equal(f[4], null, "21 c apart: disputed");
});

test("silver notes: a vibrato note stays one note, a step of a semitone starts another, short runs and gaps end them", () => {
  const hop = 0.01;
  // a wide operatic vibrato: ±100 c at 6.5 Hz
  const vib = (hz, sec, depth = 100) => Array.from({ length: Math.round(sec / hop) }, (_, i) => hz * 2 ** ((depth * Math.sin(2 * Math.PI * 6.5 * i * hop)) / 1200));
  const f0 = [...vib(440, 1.0), ...vib(466.16, 1.0), null, null, null, null, null, null, ...vib(523.25, 0.1), 0, 0, ...vib(392, 0.6, 0)];
  const notes = silverNotes(f0, hop);
  assert.equal(notes.length, 3, JSON.stringify(notes.map((n) => [n.start, n.dur, Math.round(n.f0)])));
  assert.ok(Math.abs(1200 * Math.log2(notes[0].f0 / 440)) < 10 && notes[0].dur > 0.8, "vibrato of ±100 c is one note");
  assert.ok(Math.abs(1200 * Math.log2(notes[1].f0 / 466.16)) < 10, "a semitone up is the next note");
  assert.ok(Math.abs(notes[2].f0 - 392) < 0.5 && Math.abs(notes[2].start - 2.18) < 0.015, "the 0.1 s note is too short to count");
});

test("high voices load only their undisputed frames, by singer fold, with silver notes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "high-"));
  try {
    const member = "data_by_singer/female6/long_tones/straight/f6_long_straight_a.wav";
    const wav = Buffer.alloc(44 + 4410 * 2);
    wav.write("RIFF", 0); wav.writeUInt32LE(36 + 8820, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(8820, 40);
    const out = path.join(dir, "vocalset", member.replace(/[^\w.-]+/g, "_"));
    rmSync(path.dirname(out), { recursive: true, force: true });
    require("node:fs").mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, wav);
    const n = 40;
    const trackers = { hopSec: 0.01, clips: [{ member, singer: "female6", crepeHz: Array(n).fill(880), crepePeriodicity: Array.from({ length: n }, (_, i) => (i < 30 ? 0.9 : 0.05)), pyinHz: Array.from({ length: n }, (_, i) => (i < 20 ? 880 : i < 30 ? 600 : 0)) }] };
    writeFileSync(path.join(dir, "t.json"), JSON.stringify(trackers));
    const [t] = loadHigh(dir, path.join(dir, "t.json"));
    assert.equal(t.fold, "test", "female6 is in the frozen test fold");
    assert.equal(t.ann.length, 30, "20 agreed + 10 silent; the 10 disputed frames are not scored");
    assert.ok(t.ann.every((a) => a.f0 === 0 || Math.abs(a.f0 - 880) < 1e-9));
    assert.deepEqual(t.ann.slice(19, 21).map((a) => a.t), [0.19, 0.3], "the disputed stretch is skipped, not labelled silent");
    assert.equal(t.notesA1.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("band edges: the SNR where note accuracy falls 5 points under clean (amber) and 20 points or wrong notes pass 5 % (red)", () => {
  const bySnr = [
    { snr: -5, noteAcc45: 0.3, noteWrong: 0.3 },
    { snr: 0, noteAcc45: 0.6, noteWrong: 0.06 },
    { snr: 5, noteAcc45: 0.85, noteWrong: 0.03 },
    { snr: 10, noteAcc45: 0.91, noteWrong: 0.01 },
    { snr: 15, noteAcc45: 0.97, noteWrong: 0 }
  ];
  const e = bandEdges(bySnr, 0.98);
  assert.equal(e.amber, 11.7, "0.91 at 10 dB and 0.97 at 15 dB: 0.93 is reached at 11.7 dB");
  assert.equal(e.red, 3.6, "0.78 is reached at 3.6 dB, above where wrong notes pass 5 % (1.7 dB)");
  assert.equal(e.redBy, "note accuracy");
  const wrongFirst = bandEdges(bySnr.map((r) => (r.snr === 5 ? { ...r, noteWrong: 0.08 } : r)), 0.98);
  assert.equal(wrongFirst.redBy, "wrong notes", "red comes from whichever rule trips at the higher SNR");
  assert.equal(wrongFirst.red, 7.1, "8 % at 5 dB, 1 % at 10 dB: 5 % at 7.1 dB");
  assert.deepEqual(edgeSnr([{ snr: 0, v: 0.99 }, { snr: 10, v: 0.99 }], (v) => v >= 0.9), { below: 0 }, "never falls on the grid: below its lowest level");
  assert.equal(edgeSnr([{ snr: 0, v: 0.5 }, { snr: 10, v: 0.6 }], (v) => v >= 0.9), null, "fails even at the top");
});

test("the card says how a browser arm's captures held: retakes, recordings left out, and the unsuppressed match", () => {
  const two = captureNote("Chrome's noise suppression", { captures: 784, retakes: 166, unverified: ["a.wav", "b.wav"], offMinR: 0.99912 });
  assert.equal(two, "Chrome's noise suppression: 784 takes captured in real time, 166 taken again for a slip or a take that did not match its file; 2 recordings failed every take and are left out of both sides of the pairing. The unsuppressed takes of the clean recordings matched their files at r 0.999 or more.");
  assert.match(captureNote("x", { captures: 10, retakes: 0, unverified: [], offMinR: 1 }), /taken again for a slip or a take that did not match its file; none left out\./);
  assert.match(captureNote("x", { captures: 10, retakes: 9, unverified: [], offMinR: null }), /none left out\. No unsuppressed take of a clean recording held\.$/);
});

test("Vocadito note files parse to onset, pitch and duration", () => {
  assert.deepEqual(parseNotes("0.452789116,104.585,0.081269841\n\n1.3,120.5,0.2\n"), [{ start: 0.452789116, f0: 104.585, dur: 0.081269841 }, { start: 1.3, f0: 120.5, dur: 0.2 }]);
  assert.ok(readF0Csv);
});


test("the model card's real-noise section is the committed report's, row for row, with singer intervals and every arm judged", () => {
  const report = JSON.parse(readFileSync(CARD_REPORT, "utf8"));
  const registry = JSON.parse(readFileSync(ARMS_REGISTRY, "utf8"));
  const card = readFileSync(CARD, "utf8");
  const section = currentSection(card);
  assert.ok(section, "the card has the section's markers");
  assert.equal(section, cardSection(report, registry), "run `node qa/eval/noise-card.mjs --write` after a new report");
  for (const fam of REAL_FAMILIES) {
    for (const snr of [0, 10, 20]) {
      const line = section.split("\n").find((l) => l.startsWith(`| ${FAMILY_NAMES[fam]} | ${snr} dB |`));
      assert.ok(line, `${fam} at ${snr} dB has a row`);
      assert.match(line.split(" | ")[2], /^\d+\.\d % \(\d+\.\d to \d+\.\d\)$/, `${fam} at ${snr} dB: notes within 45 c with its singer interval`);
    }
  }
  assert.ok(report.rows.find((r) => r.id === "clean").test.singers >= 10, "the test fold's singers, not a quick run's two");
  for (const a of registry.arms) assert.ok([`| ${a.name} | **go** |`, `| ${a.name} | **no-go** |`].some((row) => section.includes(row)), `${a.name} is judged go or no-go on the card`);
  assert.deepEqual(report.controls.map((c) => [c.control, c.passed]), [["dec6", true], ["clarity", true], ["bleed", true]], "the committed run saw every planted defect");
  const bands = JSON.parse(readFileSync(BANDS_FILE, "utf8"));
  assert.deepEqual(bands, JSON.parse(JSON.stringify(bandsFile(report))), "the bands file is the report's");
  assert.equal(bands.provisional, true, "marked provisional until a room check");
  assert.ok(bands.test.amberCi && bands.test.redCi, "the test fold's edges carry their singer intervals");
  const moved = structuredClone(report);
  moved.rows.find((r) => r.id === "babble@0").test.noteAcc45.point -= 0.01;
  assert.notEqual(cardSection(moved, registry), section, "one point moved in the report changes the card: the comparison can fail");
});
