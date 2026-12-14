/**
 * The PESnQ check's pipeline (qa/eval/pesnq-check.mjs), on synthetic singers
 * whose true pitch is known, through the app's real detector and pitch game.
 *
 * Correct: a singer who sings the reference's melody in tune scores high,
 * even an octave lower and slower (the app folds octaves; DTW absorbs tempo);
 * 40 cents sharp scores lower; a semitone sharp scores near zero; the same
 * singer against the wrong melody scores low. Wrong behaviour each test
 * would catch: the octave fold dropped (a man an octave down is "wrong"),
 * DTW replaced by a proportional map (a held note shifts every later one),
 * a WAV read with the wrong sample width, an upsampler that moves the pitch,
 * inter-judge agreement inflated by counting each judge against itself.
 * The last block ties the reported result to the frozen plan.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  PLAN,
  readWav,
  upsample,
  normalise,
  loadApp,
  pitchTrack,
  mfccTrack,
  fold,
  dtw,
  segmentScore,
  singerArms,
  keyNormalise,
  pool,
  gameScore,
  parseJudges,
  parseMeans,
  judgeAgreement,
  against
} from "../../qa/eval/pesnq-check.mjs";
import * as pesnq from "../../qa/eval/pesnq-check.mjs";
import { pearson } from "../../qa/eval/agreement-stats.mjs";

const require = createRequire(import.meta.url);
const Sim = require("../helpers/pitch-sim.js");
const app = loadApp();

const MELODY = [261.63, 293.66, 329.63, 349.23, 392.0, 329.63, 261.63, 293.66]; // C D E F G E C D

const VOWELS = ["a", "e", "i", "o", "u", "e", "a", "o"];

/**
 * A sung line at 16 kHz (the PESnQ rate): one vowel per note, as lyrics give
 * (so the MFCC alignment has something to follow), short gaps between notes.
 */
function sing(freqs, { voice = "female", durs = freqs.map(() => 0.4), cents = 0, octave = 0, seed = 3 } = {}) {
  const k = 2 ** (cents / 1200 + octave);
  const gap = new Float32Array(Math.round(0.06 * 16000));
  const parts = [new Float32Array(Math.round(0.15 * 16000))];
  freqs.forEach((f, i) => {
    parts.push(Sim.render({ kind: "vowel", voice, vowel: VOWELS[i % VOWELS.length], f0: f * k, sec: durs[i], seed: seed + i, levelDb: -24 }, 16000).x, gap);
  });
  parts.push(new Float32Array(Math.round(0.15 * 16000)));
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function tracks(x16) {
  const x48 = upsample(normalise(x16));
  return { pitch: pitchTrack(x48, app.detectPitch), mfcc: mfccTrack(x48) };
}
const score = (testX, refX, mode = PLAN.alignment) => pool([segmentScore(tracks(testX), tracks(refX), mode, app.PitchGame)]).inZone;

function wav16(samples, sr) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write("RIFF", 0, "ascii");
  b.writeUInt32LE(36 + samples.length * 2, 4);
  b.write("WAVEfmt ", 8, "ascii");
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36, "ascii");
  b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(v, 44 + i * 2));
  return b;
}

test("readWav reads 16-bit PCM exactly and refuses what it cannot read", () => {
  const w = readWav(wav16([0, 16384, -32768, 32767], 16000));
  assert.equal(w.sr, 16000);
  assert.deepEqual([...w.x], [0, 0.5, -1, 32767 / 32768]);
  const bad = wav16([1, 2], 16000);
  bad.writeUInt16LE(24, 34);
  assert.throws(() => readWav(bad), /16-bit/);
  assert.throws(() => readWav(Buffer.from("not a wav file at all, no RIFF")), /RIFF/);
});

test("upsampling 16 to 48 kHz keeps a tone's pitch and leaves no image", () => {
  const sr = 16000;
  const x = Float32Array.from({ length: sr }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr));
  const y = upsample(x);
  assert.equal(y.length, 3 * x.length);
  let err = 0;
  for (let m = 3000; m < y.length - 3000; m++) err = Math.max(err, Math.abs(y[m] - 0.5 * Math.sin((2 * Math.PI * 440 * m) / 48000)));
  assert.ok(err < 0.005, `max error ${err}`);
  // The zero-stuffing image at 16000 - 440 Hz must be filtered out (Goertzel power, relative)
  const power = (f) => {
    let re = 0;
    let im = 0;
    for (let m = 3000; m < y.length - 3000; m++) {
      re += y[m] * Math.cos((2 * Math.PI * f * m) / 48000);
      im += y[m] * Math.sin((2 * Math.PI * f * m) / 48000);
    }
    return re * re + im * im;
  };
  assert.ok(power(15560) < 1e-6 * power(440), "image rejected by more than 60 dB");
  const f = app.detectPitch(y.subarray(10000, 12048), 48000);
  assert.ok(Math.abs(1200 * Math.log2(f / 440)) < 5, `detected ${f}`);
});

test("the octave fold is the app's: beyond 600 cents, to the nearest octave", () => {
  assert.equal(fold(1250), 50);
  assert.equal(fold(-1150), 50);
  assert.equal(fold(-700), 500);
  assert.equal(fold(2400), 0);
  assert.equal(fold(600), 600);
  assert.equal(fold(-35), -35);
});

test("DTW matches a stretched copy to its source, and stays inside its band", () => {
  const a = [6000, 6000, 6200, 6200, 6400, 6400, 6500];
  const b = [6000, 6200, 6400, 6500];
  const m = dtw(a, b, 0.3);
  assert.deepEqual(
    m.map((js) => js.map((j) => b[j])),
    a.map((v) => [v])
  );
  assert.deepEqual(
    dtw(b, b).map((js) => js),
    [[0], [1], [2], [3]]
  );
  // Notes an octave apart cost nothing (the fold): a man under a woman's line
  assert.deepEqual(
    dtw(a.map((c) => c - 1200), b, 0.3).map((js) => js.map((j) => b[j])),
    a.map((v) => [v])
  );
  assert.throws(() => dtw([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [1, 2], 0), /band/);
});

test("the app's score ranks synthetic singers by how far off they sing", () => {
  const ref = sing(MELODY);
  const inTune = score(sing(MELODY, { cents: 0, seed: 5 }), ref);
  const sharp40 = score(sing(MELODY, { cents: 40, seed: 5 }), ref);
  const semitone = score(sing(MELODY, { cents: 100, seed: 5 }), ref);
  assert.ok(inTune > 0.85, `in tune ${inTune}`);
  assert.ok(semitone < 0.1, `a semitone sharp ${semitone}`);
  assert.ok(inTune > sharp40 + 0.3 && sharp40 >= semitone, `in tune ${inTune}, 40 c ${sharp40}, 100 c ${semitone}`);
});

test("why the primary aligns on MFCCs: pitch DTW warps a semitone-sharp singer onto the melody's semitone steps", () => {
  const ref = sing(MELODY);
  const semitone = sing(MELODY, { cents: 100, seed: 5 });
  const byPitch = score(semitone, ref, "pitch");
  const bySound = score(semitone, ref, "mfcc");
  // E and F, and B and C, are a semitone apart: E sung a semitone sharp is the reference's F
  assert.ok(byPitch > bySound + 0.05, `pitch DTW ${byPitch} vs MFCC DTW ${bySound}`);
});

test("an octave lower and 25 % slower is still in tune; the wrong melody is not", () => {
  const ref = sing(MELODY);
  const man = sing(MELODY, { voice: "male", octave: -1, durs: MELODY.map(() => 0.5), seed: 7 });
  const s = score(man, ref);
  assert.ok(s > 0.85, `octave-down, slower: ${s}`);
  const other = [392.0, 349.23, 329.63, 293.66, 261.63, 246.94, 220.0, 196.0];
  const wrong = score(sing(other, { seed: 5 }), ref);
  assert.ok(wrong < s - 0.5, `wrong melody ${wrong} vs right ${s}`);
});

test("the alignment follows a singer who holds one note long; a proportional map does not", () => {
  const ref = sing(MELODY);
  const held = sing(MELODY, { durs: MELODY.map((_, i) => (i === 1 ? 1.6 : 0.4)), seed: 5 });
  const d = score(held, ref);
  const p = score(held, ref, "proportional");
  assert.ok(d > 0.85, `mfcc dtw ${d}`);
  assert.ok(p < d - 0.2, `proportional ${p} should lose the later notes`);
});

test("the reference against itself scores near 100 %, and too little voice is not scored", () => {
  const ref = sing(MELODY);
  assert.ok(score(ref, ref) > 0.95);
  const t = tracks(ref);
  const silent = { pitch: t.pitch.map(() => NaN), mfcc: t.mfcc };
  assert.equal(segmentScore(silent, t, "mfcc", app.PitchGame), null);
});

test("the wrong-reference control uses the next segment's reference, never the right one", () => {
  const other = [392.0, 349.23, 329.63, 293.66, 261.63, 246.94, 220.0, 196.0];
  const refs = { 0: tracks(sing(MELODY)), 1: tracks(sing(other)) };
  const arms = singerArms([[0, tracks(sing(MELODY, { seed: 5 }))]], refs, app);
  assert.ok(arms.mfcc.inZone > 0.85, `right reference ${arms.mfcc.inZone}`);
  assert.ok(arms.wrongRef.inZone < 0.3, `wrong reference ${arms.wrongRef.inZone}`);
  // With a single reference segment there is no wrong one: the control is left empty, not filled with the right one
  const one = singerArms([[0, tracks(sing(MELODY, { seed: 5 }))]], { 0: refs[0] }, app);
  assert.equal(one.wrongRef.segments, 0);
  assert.equal(one.wrongRef.inZone, null);
  // The exploratory key check has the same control: removing the key does not rescue the wrong melody
  assert.ok(arms.keyNormalised.inZone > 0.85, `key-normalised, right reference ${arms.keyNormalised.inZone}`);
  assert.ok(arms.keyNormalisedWrongRef.inZone < 0.3, `key-normalised, wrong reference ${arms.keyNormalisedWrongRef.inZone}`);
});

test("exploratory key check: a singer in tune in another key gets credit; wrong intervals still do not", () => {
  const ref = tracks(sing(MELODY));
  // Unaccompanied, 3 semitones low throughout: every interval right
  const low = singerArms([[0, tracks(sing(MELODY, { cents: -300, seed: 5 }))]], { 0: ref }, app);
  assert.ok(low.mfcc.inZone < 0.1, `absolute score of a transposed singer ${low.mfcc.inZone}`);
  assert.ok(low.keyNormalised.inZone > 0.85, `after removing the key ${low.keyNormalised.inZone}`);
  assert.ok(Math.abs(low.keyOffsetCents + 300) < 25, `key offset ${low.keyOffsetCents}`);
  // Notes alternately 60 c flat and sharp: the key is right, the intervals are not, and nothing rescues them
  const wobbly = MELODY.map((f, i) => f * 2 ** ((i % 2 ? 60 : -60) / 1200));
  const bad = singerArms([[0, tracks(sing(wobbly, { seed: 5 }))]], { 0: ref }, app);
  assert.ok(bad.keyNormalised.inZone < 0.3, `wrong intervals after removing the key ${bad.keyNormalised.inZone}`);
});

test("the key is a circular mean: -590 and +590 cents are one key (600), not 0", () => {
  const k = keyNormalise([Float64Array.from([-590, 590, NaN, -590, 590])]);
  assert.ok(Math.abs(Math.abs(k.offset) - 600) < 1e-9, `offset ${k.offset}`);
  assert.ok(k.tracks[0].every((v, i) => (i === 2 ? Number.isNaN(v) : Math.abs(Math.abs(v) - 10) < 1e-9)), String([...k.tracks[0]]));
  assert.equal(keyNormalise([Float64Array.from([NaN])]).offset, 0);
  // Off the circle's axes, both terms count: a steady 200 c flat is 200 c flat
  assert.ok(Math.abs(keyNormalise([Float64Array.from([-200, -200])]).offset + 200) < 1e-9);
  // Two frames just under +600 and one just above -600: the key is near +600 (a linear mean says 197)
  const lopsided = keyNormalise([Float64Array.from([590, 590]), Float64Array.from([-590])]).offset;
  assert.ok(lopsided > 590 && lopsided < 600, `offset ${lopsided}`);
});

test("targetless: the share of the singer's voiced frames that met no voiced target", () => {
  const p = pool([
    { inZoneMs: 0, perfectMs: 0, totalMs: 100, voicedFrames: 45, testVoicedFrames: 50, frames: 120 },
    { inZoneMs: 0, perfectMs: 0, totalMs: 100, voicedFrames: 45, testVoicedFrames: 50, frames: 80 }
  ]);
  assert.ok(Math.abs(p.targetless - 0.1) < 1e-12, String(p.targetless));
  assert.ok(Math.abs(p.voicing - 0.45) < 1e-12, String(p.voicing));
  const t = tracks(sing(MELODY));
  assert.ok(pool([segmentScore(t, t, "mfcc", app.PitchGame)]).targetless < 0.05);
});

test("unvoiced frames are silence to the app's game: a gap resets its 200 ms centring", () => {
  const block = (v, n) => Array.from({ length: n }, () => v);
  // 200 ms off by 300 c, a gap, then 200 ms in tune: half the voiced time is in zone
  const s = gameScore(Float64Array.from([...block(300, 12), ...block(NaN, 30), ...block(0, 12)]), app.PitchGame);
  assert.ok(Math.abs(s.inZoneMs / s.totalMs - 0.5) < 1e-9, String(s.inZoneMs / s.totalMs));
  assert.equal(s.voicedFrames, 24);
});

test("cepstral mean normalisation cancels a constant colour (a different mic or voice)", () => {
  const x = upsample(normalise(sing(MELODY)));
  const tilted = normalise(x.map((v, i) => v - 0.9 * (i ? x[i - 1] : 0)));
  const dist = (A, B) => A.reduce((s, a, i) => s + Math.sqrt(a.reduce((t, v, c) => t + (v - B[i][c]) ** 2, 0)), 0) / A.length;
  const off = { ...PLAN.mfcc, cepstralMeanNormalisation: false };
  const withCmn = dist(mfccTrack(x), mfccTrack(tilted));
  const without = dist(mfccTrack(x, undefined, off), mfccTrack(tilted, undefined, off));
  assert.ok(withCmn < 0.5 * without, `with CMN ${withCmn}, without ${without}`);
});

test("judges: the CR-separated file parses, and agreement counts each pair once", () => {
  const csv = "OVERALL SCORES,,,,,\redelweiss,judge 10,judge 11,judge 12,judgle 14,judge 15\rAAAA,4,5,4,4,4\rBBBB,1,2,1,1,1\rCC,9\r";
  assert.deepEqual(parseJudges(csv), { AAAA: [4, 5, 4, 4, 4], BBBB: [1, 2, 1, 1, 1] });
  assert.deepEqual(parseMeans("AAAA\t4.2\nBBBB\t1.2\n"), { AAAA: 4.2, BBBB: 1.2 });
  // Three judges by hand: r(1,2) = 1, r(1,3) = r(2,3) = 0.8; mean of the 3 pairs = 0.8667
  const m = [
    [1, 1, 1],
    [2, 2, 3],
    [3, 3, 2],
    [4, 4, 4]
  ];
  const a = judgeAgreement(m);
  assert.equal(a.pairs, 3);
  assert.ok(Math.abs(a.meanPairwiseR - 2.6 / 3) < 1e-12, String(a.meanPairwiseR));
  assert.ok(Math.abs(a.minPairwiseR - 0.8) < 1e-12 && Math.abs(a.maxPairwiseR - 1) < 1e-12);
  // judge 3 against the mean of judges 1 and 2 ([1,2,3,4]) is 0.8
  assert.ok(Math.abs(a.leaveOneOutR[2] - 0.8) < 1e-12);
});

test("correlations use only singers present in both lists", () => {
  const c = against({ a: 1, b: 2, c: 3, d: 4, e: null }, { a: 2, b: 4, c: 5, d: 9, f: 1 });
  assert.equal(c.n, 4);
  assert.ok(Math.abs(c.pearson.value - pearson([1, 2, 3, 4], [2, 4, 5, 9]).value) < 1e-12);
});

test("the result file names singers by pseudonym, in paths too", () => {
  const names = pesnq.pseudonyms(["KENN", "ADIZ"]);
  assert.deepEqual(names, { ADIZ: "S01", KENN: "S02", MCUR: "REF" });
  assert.equal(pesnq.pseudonymisePath("WavfileDataset/Edelweiss/ADIZ/ADIZ_3.wav", names), "WavfileDataset/Edelweiss/S01/S01_3.wav");
  assert.equal(pesnq.pseudonymisePath("WavfileDataset/IHaveADream/MCUR/MCUR_0.wav", names), "WavfileDataset/IHaveADream/REF/REF_0.wav");
  // Other path parts are not codes and stay as they are
  assert.equal(pesnq.pseudonymisePath("groundtruthfiles/GT_Edelweiss_pitch.txt", names), "groundtruthfiles/GT_Edelweiss_pitch.txt");
});

const resultsUrl = new URL("../../qa/eval/results/pesnq-check.json", import.meta.url);
const doc = readFileSync(new URL("../../docs/study/pesnq-check.md", import.meta.url), "utf8");

test("the reported result is the frozen plan's, and the document reports what the run wrote", () => {
  if (!existsSync(resultsUrl)) {
    // Before the run: the document must not report numbers it does not have
    assert.match(doc, /## Results\n\n\*Not yet run\.\*/);
    return;
  }
  const r = JSON.parse(readFileSync(resultsUrl, "utf8"));
  assert.deepEqual(r.plan, JSON.parse(JSON.stringify(PLAN)), "PLAN changed after the run: re-run, or list the change under Deviations");
  for (const c of [r.primary, r.secondary.vsPitchRating, r.secondary.proportional, r.controls.wrongReference, r.exploratory.keyNormalised]) {
    const se = 1 / Math.sqrt(c.n - 3);
    const z = Math.atanh(c.r);
    assert.ok(Math.abs(Math.tanh(z - 1.959964 * se) - c.rLower) < 0.002 && Math.abs(Math.tanh(z + 1.959964 * se) - c.rUpper) < 0.002, `interval of r = ${c.r}`);
  }
  assert.equal(r.primary.n, 20);
  assert.deepEqual(r.subgroupCheck, []);
  assert.ok(r.controls.referenceSelf.every((v) => v > 0.95), "positive control");
  const fmt = (v) => v.toFixed(2);
  const flat = doc.replace(/\s+/g, " "); // line wrapping is not content
  assert.ok(flat.includes(`r = ${fmt(r.primary.r)} (95 % CI ${fmt(r.primary.rLower)} to ${fmt(r.primary.rUpper)})`), "the document's primary r is the run's");
  assert.ok(flat.includes(`mean pairwise r = ${fmt(r.judges.meanPairwiseR)}`), "the document's inter-judge r is the run's");
  assert.ok(!/## Results\n\n\*Not yet run\.\*/.test(doc));
  // The verdict follows the pre-registered rule on the primary, never the post hoc analysis
  const loo = r.judges.meanLeaveOneOutR;
  const verdict = Math.abs(r.controls.wrongReference.r - r.primary.r) < 0.1 ? "uninformative" : r.primary.rUpper >= loo ? "comparable to one judge" : "below one judge";
  assert.ok(flat.includes(`**Verdict (pre-registered rule): ${verdict}.**`), `the document's verdict must be "${verdict}"`);
  // Anything added after the run is labelled so, in its own section and under Deviations
  assert.equal(r.exploratory.addedAfterRun, true);
  const k = r.exploratory.keyNormalised;
  const explored = flat.indexOf("### Exploratory, post hoc");
  assert.ok(explored > flat.indexOf("**Verdict"), "the post hoc section comes after the verdict");
  assert.ok(flat.indexOf(`r = ${fmt(k.r)} (95 % CI ${fmt(k.rLower)} to ${fmt(k.rUpper)})`) > explored, "the post hoc r is reported only inside its section");
  assert.match(flat.slice(flat.indexOf("## Deviations")), /post hoc/i);
  // Every audio path is pseudonymised; the codes appear nowhere in the file
  const audio = Object.keys(r.inputs).filter((p) => p.startsWith("WavfileDataset/"));
  assert.equal(audio.length, 132);
  for (const p of audio) assert.match(p, /^WavfileDataset\/\w+\/(S\d\d|REF)\/(S\d\d|REF)_\d+\.wav$/);
  // The diagnosis in the text is the file's numbers
  const rows = Object.values(r.perSinger);
  const offKey = rows.filter((v) => Math.abs(v.keyOffsetCents) > 100).length;
  assert.ok(flat.includes(`${offKey} of the 20 sang more than a semitone away`), `${offKey} of the 20 off key`);
  const tl = rows.map((v) => v.targetless);
  assert.ok(flat.includes(`only ${Math.round(Math.min(...tl) * 100)} % to ${Math.round(Math.max(...tl) * 100)} % of a singer's voiced frames met no voiced target`), "targetless range");
  const z = rows.map((v) => v.inZone).sort((a, b) => a - b);
  assert.ok(flat.includes(`the median singer's in-zone share is ${((z[9] + z[10]) / 2).toFixed(2)}`), "median in-zone share");
});

test("the pilot's scorer comparison is fixed to the key-removed share, by a function that exists", () => {
  const guide = readFileSync(new URL("../../docs/study/labelling-guide.md", import.meta.url), "utf8").replace(/\s+/g, " ");
  // Unaccompanied pilot songs: an absolute target would repeat PESnQ's failure, so switching back is an outcome switch
  assert.ok(guide.includes("the comparison here uses the **key-removed in-zone share**"), "the guide's primary app score");
  const named = guide.match(/`(\w+)` in `qa\/eval\/pesnq-check\.mjs`/);
  assert.ok(named, "the guide names the function that removes the key");
  assert.equal(typeof pesnq[named[1]], "function", `${named[1]} is not exported by the check`);
  assert.equal(pesnq[named[1]], keyNormalise);
});
