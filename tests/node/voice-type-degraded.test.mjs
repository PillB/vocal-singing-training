/**
 * The degraded voice-type replay (qa/eval/voice-type-degraded.mjs; docs/66 §20): VocalSet singers heard
 * through a phone, a room or background noise, each compared with the clean run singer by singer.
 *
 * The recordings are not committed, so this holds the parts every number rests on: the noise is mixed at the
 * SNR it is named for, measured the way the module says (active level over noise RMS), the babble never holds
 * the singer it is mixed under, and the paired comparison counts what it claims. Each test names the wrong
 * behaviour it would let through; oracles are worked by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import {
  CUES,
  GROSS_ST,
  activeRms,
  babbleOf,
  babbleTalkers,
  compare,
  conditions,
  cueShift,
  highPass,
  hum,
  mixAtSnr,
  noiseOnly,
  pinkNoise,
  riskBySnr,
  seedOf,
  singerOf,
  takeMoved
} from "../../qa/eval/voice-type-degraded.mjs";

const require = createRequire(import.meta.url);
const degrade = require("../../qa/eval/degrade.cjs");
const SR = 16000;

const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const db = (a, b) => 20 * Math.log10(a / b);

/** One second of a 220 Hz sine at amplitude `amp`, then `silence` seconds of nothing. */
function toneThenSilence(amp = 0.5, silence = 1) {
  const x = new Float32Array(SR * (1 + silence));
  for (let i = 0; i < SR; i++) x[i] = amp * Math.sin((2 * Math.PI * 220 * i) / SR);
  return x;
}

test("the active level is the sung part's level, not the whole recording's with its pauses", () => {
  // Wrong behaviour: the plain RMS, which a long pause pulls down, so noise "at 10 dB" under a recording that
  // is half silence would really sit 3 dB louder than named.
  const x = toneThenSilence(0.5, 1);
  assert.ok(Math.abs(activeRms(x, SR) - 0.5 / Math.SQRT2) < 0.005, `active ${activeRms(x, SR)}`);
  assert.ok(Math.abs(rms(x) - 0.25) < 0.002, "control: the plain RMS of the same recording is a quarter");
  // Three seconds of silence would pull the plain RMS down further; the active level does not move.
  assert.ok(Math.abs(activeRms(toneThenSilence(0.5, 3), SR) - activeRms(x, SR)) < 1e-6);
});

test("noise is mixed at the SNR it is named for, the recording's active level over the noise's RMS", () => {
  // Wrong behaviour: scaling the noise against the whole recording's RMS (3 dB off on this half-silent take),
  // or against the noise's peak.
  const x = toneThenSilence(0.5, 1);
  const noise = pinkNoise(x.length, 7);
  for (const snr of [20, 10, 5, 0]) {
    const y = mixAtSnr(x, noise, SR, snr);
    const added = y.map((v, i) => v - x[i]);
    assert.ok(Math.abs(db(activeRms(x, SR), rms(added)) - snr) < 0.05, `${snr} dB: measured ${db(activeRms(x, SR), rms(added))}`);
    // Control: the same mix read against the plain RMS is about 3 dB lower, so the definition is what is tested.
    assert.ok(db(activeRms(x, SR), rms(added)) - db(rms(x), rms(added)) > 2.5);
  }
  // A noise shorter than the recording is looped, never left silent at the end.
  const short = pinkNoise(SR / 4, 3);
  const y = mixAtSnr(x, short, SR, 10);
  assert.ok(rms(y.subarray(x.length - SR / 4)) > 0, "the last quarter second still has noise");
});

test("pink noise has as much energy in a low octave as in a high one; white noise does not", () => {
  // Wrong behaviour: white noise under the "pink" name, which puts sixteen times the energy four octaves up
  // and so tests a hiss instead of a fan or traffic.
  const n = pinkNoise(SR * 4, 11);
  const band = (x, lo, hi) => rms(degrade.bandLimit(x, SR, { lo, hi }));
  const pinkTilt = db(band(n, 150, 300), band(n, 2400, 4800));
  assert.ok(Math.abs(pinkTilt) < 3, `pink: ${pinkTilt.toFixed(1)} dB between the 150-300 and 2400-4800 Hz octaves`);
  const rnd = degrade.prng(11);
  const white = Float32Array.from({ length: SR * 4 }, () => rnd() * 2 - 1);
  assert.ok(db(band(white, 150, 300), band(white, 2400, 4800)) < -9, "control: white noise is far stronger up high");
  // Seeded: the same seed gives the same noise, another seed other noise.
  assert.deepEqual(pinkNoise(64, 5), pinkNoise(64, 5));
  assert.notDeepEqual(pinkNoise(64, 5), pinkNoise(64, 6));
});

test("the babble under a recording never holds its own singer, and holds four different talkers", () => {
  // Wrong behaviour: the singer's own speech in the crowd (a copy of the voice being measured, which a pitch
  // detector follows and so understates the harm), or one talker picked twice.
  const spoken = ["f1", "f2", "f3", "m1", "m2", "m3"].map((s) => `data_by_singer/${s}/excerpts/spoken/${s}_row_spoken.wav`);
  const file = "data_by_singer/m2/long_tones/straight/m2_long_straight_a.wav";
  const picked = babbleTalkers(file, spoken);
  assert.equal(picked.length, 4);
  assert.equal(new Set(picked.map(singerOf)).size, 4, picked.join(" "));
  assert.ok(!picked.some((f) => singerOf(f) === "m2"), picked.join(" "));
  assert.deepEqual(babbleTalkers(file, spoken), picked, "the same file gets the same crowd");
  // A singer with two spoken takes is one talker, not two chances.
  const twice = [...spoken, "data_by_singer/f1/excerpts/spoken/f1_other_spoken.wav"];
  assert.equal(new Set(babbleTalkers(file, twice).map(singerOf)).size, 4);
  // Fewer other singers than asked: all of them, once each.
  assert.equal(babbleTalkers(file, spoken.slice(0, 3)).length, 3);
});

test("talkers are summed at equal level, so one loud talker does not stand for the crowd", () => {
  // Wrong behaviour: summing the raw takes, so a talker recorded 20 dB hotter is the whole babble.
  const loud = Float32Array.from({ length: SR }, (_, i) => 0.9 * Math.sin((2 * Math.PI * 150 * i) / SR));
  const quiet = Float32Array.from({ length: SR }, (_, i) => 0.009 * Math.sin((2 * Math.PI * 330 * i) / SR));
  const mix = babbleOf([loud, quiet], SR);
  const at = (f) => rms(degrade.bandLimit(mix, SR, { lo: f / 1.2, hi: f * 1.2 }));
  assert.ok(Math.abs(db(at(150), at(330))) < 3, `150 Hz against 330 Hz: ${db(at(150), at(330)).toFixed(1)} dB`);
});

test("seeds are per file: the same file repeats, another file differs", () => {
  assert.equal(seedOf("a.wav"), seedOf("a.wav"));
  assert.notEqual(seedOf("a.wav"), seedOf("b.wav"));
  assert.equal(seedOf(""), 0x811c9dc5, "FNV-1a's offset basis for nothing");
});

/** A replay singer as runReplay returns one. */
const singer = (id, cues, names, listed = true, status = "labelled") => ({ id, cues, all: { names, listed, first: listed, status } });

test("the paired comparison counts each moved, grossly moved and lost cue, and each changed answer", () => {
  // Wrong behaviour: comparing the conditions' averages (an octave up for one singer and down for another would
  // cancel), counting a lost cue as unmoved, or calling an answer unchanged when only its order changed.
  const base = { speak: 50, song: 55, low: 47, high: 65 };
  const clean = [singer("a", base, ["tenor", "baritone"]), singer("b", base, ["tenor", "baritone"]), singer("c", base, ["tenor", "baritone"])];
  const cond = [
    singer("a", { ...base, low: 59 }, ["tenor", "baritone"]), // an octave up on the low note
    singer("b", { ...base, low: 35, high: 65.6 }, ["baritone", "tenor"]), // an octave down, and the order changed
    singer("c", { ...base, high: null }, ["tenor", "baritone"], false, "unclear") // the top note lost
  ];
  const low = cueShift(clean, cond, "low");
  assert.deepEqual(low, { n: 3, median: 12, over1: 2, gross: 2, lost: 0 });
  const high = cueShift(clean, cond, "high");
  assert.equal(high.lost, 1);
  assert.equal(high.n, 2);
  assert.equal(high.over1, 0, "0.6 of a semitone is not over one");
  const r = compare(clean, cond);
  assert.deepEqual(r.changed, ["b"]);
  assert.equal(r.listed, 2);
  assert.equal(r.unclear, 1);
  assert.deepEqual(Object.keys(r.cues), CUES);
  assert.ok(GROSS_ST >= 3 && GROSS_ST < 12, "gross means past a neighbouring type, short of an octave");
});

/** A 16-bit mono WAV of x. */
function wavBytes(x, sr) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

test("every condition keeps the recording's length and leaves the original untouched; call rows are marked", () => {
  // Wrong behaviour: a transform that shortens the take (the finder would time a step wrong), one that writes
  // into the clean samples (every later condition would start from a degraded take), or a codec row reported
  // as a risk on a path that has no codec.
  const dir = mkdtempSync(path.join(os.tmpdir(), "vt-degraded-"));
  const files = {};
  ["f1", "f2", "f3", "m1", "m2", "m3", "m4", "m5"].forEach((s, k) => {
    const f = `data_by_singer/${s}/excerpts/spoken/${s}_row_spoken.wav`;
    mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
    writeFileSync(path.join(dir, f), wavBytes(Float32Array.from({ length: SR / 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * (120 + 40 * k) * i) / SR)), SR));
    files[f] = "0".repeat(64);
  });
  const list = conditions({ files }, dir);
  const names = list.map(([n]) => n);
  degrade.SUITE.forEach(([n]) => assert.ok(names.includes(n), `${n} is compared`));
  for (const snr of [20, 10, 5]) {
    assert.ok(names.includes(`pink noise at ${snr} dB SNR`));
    assert.ok(names.includes(`babble of four talkers at ${snr} dB SNR`));
  }
  const kind = Object.fromEntries(list.map(([n, k]) => [n, k]));
  assert.equal(kind["narrowband call (8 kHz, 8-bit mu-law)"], "call");
  assert.equal(kind["5 % of 20 ms packets lost"], "call");
  assert.equal(kind["room, RT60 0.8 s, DRR -5 dB"], "room");
  assert.equal(kind["clipped at a fifth of the peak"], "device");
  assert.equal(kind["low-cut filter, 4th order at 150 Hz"], "device");
  assert.equal(kind["mains hum (60 Hz) 20 dB under the voice"], "device");
  ["pink noise alone, as mixed at 10 dB", "babble alone, as mixed at 10 dB", "mains hum alone, as mixed 20 dB under"].forEach((n) => assert.equal(kind[n], "control", n));
  const x = toneThenSilence(0.4, 0.5);
  const copy = Float32Array.from(x);
  for (const [name, , fn] of list) {
    const y = fn(x, SR, "data_by_singer/m2/long_tones/straight/m2_long.wav");
    assert.equal(y.length, x.length, name);
    assert.deepEqual(x, copy, `${name} wrote into its input`);
    assert.ok(y.some((v, i) => v !== x[i]), `${name} changed nothing`);
  }
  // Wrong behaviour: a second seed that repeats the first draw (a "replication" that proves nothing), or a seed
  // that changes the default run's numbers.
  const file = "data_by_singer/m2/long_tones/straight/m2_long.wav";
  const row = (opts, name) => conditions({ files }, dir, opts).find(([n]) => n === name)[2];
  for (const name of ["pink noise at 10 dB SNR", "babble of four talkers at 10 dB SNR", "mains hum (60 Hz) 20 dB under the voice"]) {
    const base = row(undefined, name)(x, SR, file);
    assert.deepEqual(row({ seed: 0 }, name)(x, SR, file), base, `${name}: seed 0 is the default run`);
    const other = row({ seed: 1 }, name)(x, SR, file);
    assert.ok(other.some((v, i) => Math.abs(v - base[i]) > 1e-6), `${name}: seed 1 draws again`);
    assert.ok(Math.abs(db(rms(other.map((v, i) => v - x[i])), rms(base.map((v, i) => v - x[i])))) < 0.5, `${name}: at the same level`);
  }
});

/** The level of x at f Hz (a single-bin DFT), as a fraction of a unit sine's. */
function levelAt(x, f, sr = SR) {
  let re = 0;
  let im = 0;
  for (let i = 0; i < x.length; i++) {
    re += x[i] * Math.cos((2 * Math.PI * f * i) / sr);
    im += x[i] * Math.sin((2 * Math.PI * f * i) / sr);
  }
  return (2 * Math.hypot(re, im)) / x.length;
}

/** The gain in dB a filter gives a sine at f, measured on its second half (past the filter's start). */
function gainAt(fn, f, sr = SR) {
  const x = Float32Array.from({ length: sr * 2 }, (_, i) => Math.sin((2 * Math.PI * f * i) / sr));
  const y = fn(x);
  return db(rms(y.subarray(sr)), rms(x.subarray(sr)));
}

test("mains hum is 60 Hz and its harmonics at falling level, RMS 1, and nothing between them", () => {
  // Wrong behaviour: a pure 60 Hz sine (a detector reads that easily and it says nothing of a real hum's buzz),
  // or a level that is not 1 (the mix would not be at the level the row is named for).
  const h = hum(SR, SR, 7);
  assert.ok(Math.abs(rms(h) - 1) < 1e-6);
  const at = [60, 120, 180, 360].map((f) => levelAt(h, f));
  assert.ok(at[0] > at[1] && at[1] > at[2] && at[2] > at[3] && at[3] > 0.05, `harmonics fall: ${at.map((v) => v.toFixed(3))}`);
  assert.ok(Math.abs(at[1] / at[0] - 0.5) < 0.01, "the second harmonic at half the first");
  assert.ok(levelAt(h, 90) < 1e-3 && levelAt(h, 420) < 1e-3, "nothing between the harmonics, nothing past the sixth");
  assert.deepEqual(hum(1000, SR, 7), hum(1000, SR, 7), "seeded");
});

test("the low-cut filter is a Butterworth: −3 dB at its corner, 12 or 24 dB an octave below it", () => {
  // Wrong behaviour: equal-Q sections cascaded for the 4th order (−6 dB at the corner, a gentler knee), which
  // would understate what a steep phone filter does to a bass's lowest note.
  const two = (x) => highPass(x, SR, 100, 2);
  const four = (x) => highPass(x, SR, 150, 4);
  assert.ok(Math.abs(gainAt(two, 100) + 3.01) < 0.1, `2nd order at its corner: ${gainAt(two, 100).toFixed(2)}`);
  assert.ok(Math.abs(gainAt(two, 82.4) + 10 * Math.log10(1 + (100 / 82.4) ** 4)) < 0.15, "E2 under a 2nd-order 100 Hz filter: −5.0 dB");
  assert.ok(Math.abs(gainAt(four, 150) + 3.01) < 0.1, `4th order at its corner: ${gainAt(four, 150).toFixed(2)}`);
  assert.ok(Math.abs(gainAt(four, 82.4) + 10 * Math.log10(1 + (150 / 82.4) ** 8)) < 0.3, "E2 under a 4th-order 150 Hz filter: −20.8 dB");
  assert.ok(gainAt(four, 600) > -0.05, "a voice's middle passes");
  const equalQ = (x) => highPass(highPass(x, SR, 150, 2), SR, 150, 2);
  assert.ok(Math.abs(gainAt(equalQ, 150) + 6.02) < 0.1, "control: two equal-Q sections sag to −6 dB at the corner");
});

test("an interferer alone is the mixture with the singer taken out", () => {
  // Wrong behaviour: the control still holds the singer (it would 'pass' by finding the voice), or holds the
  // interferer at another level than it was mixed at.
  const x = toneThenSilence(0.4, 0.5);
  const noise = pinkNoise(x.length, 3);
  const mix = (y, sr) => mixAtSnr(y, noise, sr, 10);
  const alone = noiseOnly(mix)(x, SR, "f");
  assert.ok(Math.abs(db(activeRms(x, SR), rms(alone)) - 10) < 0.05, "the interferer at the level it was mixed at");
  assert.ok(Math.abs(levelAt(alone, 220)) < 0.01, "no trace of the 220 Hz singer");
  assert.ok(noiseOnly((y) => Float32Array.from(y))(x, SR, "f").every((v) => v === 0), "an identity transform adds nothing");
});

/** A singer as runReplay gives it, for compare(). */
const scored = (id, names, noisy) => ({ id, cues: { speak: 50, song: 55, low: 45, high: 65 }, all: { status: "labelled", names, listed: true, first: true }, noisy });

test("the room check is scored per condition: who was warned, and which changed answers were not", () => {
  // Wrong behaviour: counting every warned singer as a catch (a warning on an unchanged answer is not one), or
  // missing a changed answer that came without a warning.
  const clean = [scored("a", ["tenor", "baritone"], false), scored("b", ["tenor", "baritone"], false), scored("c", ["bass", "baritone"], false)];
  const cond = [scored("a", ["baritone", "tenor"], true), scored("b", ["tenor", "baritone"], true), scored("c", ["baritone", "bass"], false)];
  const r = compare(clean, cond);
  assert.deepEqual(r.changed, ["a", "c"]);
  assert.deepEqual(r.warned, ["a", "b"]);
  assert.deepEqual(r.unwarned, ["c"]);
});

test("takes are binned by their room level, and a take moved when a cue moved over a semitone, appeared or vanished", () => {
  // Wrong behaviour: pairing takes by position instead of by file, counting a lost note as unmoved, or a take
  // with no room level as quiet.
  const t = (file, room, cues) => Object.assign({ file, room, speak: null, song: null, low: null, high: null }, cues);
  const clean = [t("a", 40, { low: 45, high: 65 }), t("b", 40, { song: 55 }), t("c", 40, { low: 47, high: 66 }), t("d", 40, { speak: 48 })];
  assert.equal(takeMoved(clean[0], t("a", 8, { low: 45.9, high: 65 })), false, "0.9 ST is not a move");
  assert.equal(takeMoved(clean[0], t("a", 8, { low: 46.2, high: 65 })), true, "1.2 ST is");
  assert.equal(takeMoved(clean[0], t("a", 8, { low: null, high: 65 })), true, "a lost note is a move");
  assert.equal(takeMoved(t("a", 40, { low: null, high: 65 }), t("a", 8, { low: 45, high: 65 })), true, "a note heard only in the noise is a move");
  assert.equal(takeMoved(t("a", 40, { low: null }), t("a", 8, { low: null })), false, "a note heard in neither is not");
  const takes = [t("c", 3, { low: 59, high: 66 }), t("b", 12, { song: 55.4 }), t("a", 7, { low: 45, high: 65 }), t("d", null, { speak: 48 })];
  const { rows, unknown } = riskBySnr(clean, takes);
  const row = (db) => rows.find((r) => db >= r.lo && db < r.hi);
  assert.deepEqual([row(3).n, row(3).moved], [1, 1], "c, at 3 dB, lost its low note to an octave slip");
  assert.deepEqual([row(7).n, row(7).moved], [1, 0], "a, at 7 dB, held");
  assert.deepEqual([row(12).n, row(12).moved], [1, 0], "b, at 12 dB, moved 0.4 ST");
  assert.deepEqual(unknown, { n: 1, moved: 0 }, "d has no room level and is counted apart");
  assert.equal(rows.reduce((n, r) => n + r.n, 0), 3);
});
