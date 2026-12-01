/**
 * The pitch benchmark's own machinery (qa/eval/pitch-metrics.mjs,
 * qa/eval/pitch-benchmark.mjs), so the numbers it reports on real singing
 * can be trusted. Each test names the wrong behaviour it fails on.
 *
 * The real-data run needs Vocadito and is nightly
 * (.github/workflows/pitch-benchmark.yml); here the harness runs on a small
 * synthetic set in Vocadito's layout whose truth is known by construction.
 * mir_eval, an independent implementation, checks the metric code on the
 * real estimates (qa/eval/baselines.py; the agreement is recorded in
 * docs/eval/pitch-benchmark-vocadito.json under "oracle").
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { countFrames, metricsOf, chromaCents, bootstrapCI, gateBreaches, addCounts, pairedDeltaCI, falseAlarmsByDistance, distanceToVoiced } from "../../qa/eval/pitch-metrics.mjs";
import { readWav, readF0Csv, framesFor, runBenchmark, shippedDetector, patchSource, ABLATIONS, addNoise, voicedRms } from "../../qa/eval/pitch-benchmark.mjs";

const require = createRequire(import.meta.url);
const Sim = require("../helpers/pitch-sim.js");
const root = new URL("../../", import.meta.url);
const read = (f) => readFileSync(new URL(f, root), "utf8");

/* Eight frames whose counts are worked out by hand below, not by the code under test. */
const HAND = [
  { ref: 0, est: null }, //   unvoiced, left unanswered: correct for OA
  { ref: 0, est: 300 }, //    unvoiced, answered: a false alarm
  { ref: 220, est: 220 }, //  0 cents: right
  { ref: 220, est: 226 }, //  +46.6 cents: right
  { ref: 220, est: 228 }, //  +61.9 cents: wrong (gross)
  { ref: 220, est: 440 }, //  an octave up: wrong pitch, right chroma
  { ref: 220, est: 110 }, //  an octave down: wrong pitch, right chroma
  { ref: 220, est: null } //  voiced, unanswered: a miss
];

test("the metrics count a hand-worked set as mir_eval defines them (RPA over all voiced frames, octaves forgiven only by RCA)", () => {
  const m = metricsOf(countFrames(HAND));
  // 6 voiced frames, 5 answered; 2 within 50 cents; 4 with the right chroma; 1 of 2 unvoiced answered
  assert.equal(m.VR, 5 / 6);
  assert.equal(m.VFA, 1 / 2);
  assert.equal(m.RPA, 2 / 6, "RPA over the answered frames only (2/5) would hide the miss");
  assert.equal(m.RCA, 4 / 6, "octave errors must count for chroma and not for pitch");
  assert.equal(m.OA, 3 / 8, "the false alarm and the miss are both wrong for OA");
  assert.equal(m.precision50, 2 / 5);
  assert.equal(m.octaveUp, 1 / 5);
  assert.equal(m.octaveDown, 1 / 5);
  assert.equal(m.gross, 3 / 5);
});

test("50 cents is the edge, strictly under it counts (as mir_eval's `< cent_tolerance`)", () => {
  const at = (c) => ({ ref: 200, est: 200 * 2 ** (c / 1200) });
  const m = metricsOf(countFrames([at(49.9), at(-49.9), at(50.1), at(-50.1)]));
  assert.equal(m.RPA, 2 / 4);
});

test("chroma folds any interval onto one octave", () => {
  assert.equal(chromaCents(1200), 0);
  assert.equal(chromaCents(-1150), 50);
  assert.equal(chromaCents(2430), 30);
  assert.equal(chromaCents(650), -550);
});

test("the interval resamples recordings, not frames: one perfect and one useless singer give an interval spanning nearly 0 to 1", () => {
  // A frame bootstrap would give about 0.43-0.57 here: frames within one recording are not independent
  const good = countFrames(Array.from({ length: 100 }, () => ({ ref: 300, est: 300 })));
  const bad = countFrames(Array.from({ length: 100 }, () => ({ ref: 300, est: null })));
  const ci = bootstrapCI([good, bad], { reps: 500, seed: 3 });
  assert.equal(ci.RPA.point, 0.5);
  assert.ok(ci.RPA.lo <= 0.05 && ci.RPA.hi >= 0.95, `RPA interval [${ci.RPA.lo}, ${ci.RPA.hi}]`);
});

test("the interval is reproducible from its seed and collapses when every recording agrees", () => {
  const tracks = [0.9, 0.95, 0.8, 1].map((p) => countFrames(Array.from({ length: 40 }, (_, i) => ({ ref: 300, est: i < p * 40 ? 300 : null }))));
  const a = bootstrapCI(tracks, { reps: 300, seed: 11 });
  const b = bootstrapCI(tracks, { reps: 300, seed: 11 });
  assert.deepEqual(a, b);
  assert.ok(a.RPA.lo < a.RPA.point && a.RPA.point < a.RPA.hi);
  const same = bootstrapCI([tracks[1], tracks[1], tracks[1]], { reps: 100, seed: 11 });
  assert.equal(same.RPA.lo, same.RPA.hi);
});

test("counts add across recordings exactly as pooling their frames does", () => {
  const a = HAND.slice(0, 4);
  const b = HAND.slice(4);
  assert.deepEqual(metricsOf(addCounts([countFrames(a), countFrames(b)])), metricsOf(countFrames(HAND)));
});

test("the gate fails a run that got worse beyond tolerance, and only that", () => {
  const base = { RPA: 0.9, RCA: 0.92, OA: 0.85, VFA: 0.2, octaveUp: 0.002, octaveDown: 0.004, medianAbsCents: 5 };
  assert.deepEqual(gateBreaches(base, { ...base }), []);
  assert.deepEqual(gateBreaches(base, { ...base, RPA: 0.95, VFA: 0.1 }), [], "an improvement is never a breach");
  assert.deepEqual(gateBreaches(base, { ...base, RPA: 0.895 }), [], "inside the 1-point tolerance");
  assert.equal(gateBreaches(base, { ...base, RPA: 0.88 }).length, 1);
  assert.match(gateBreaches(base, { ...base, VFA: 0.23 })[0], /^VFA/);
  assert.match(gateBreaches(base, { ...base, octaveUp: 0.01 })[0], /^octaveUp/);
  assert.match(gateBreaches(base, { ...base, OA: undefined })[0], /OA: missing/, "a metric that vanished must not pass");
});

test("an ablation's effect is a paired interval: no change is exactly zero, a change every recording shares excludes zero although the recordings differ widely", () => {
  // Recordings from 40 % to 100 % right: unpaired intervals of the two conditions would overlap
  const rec = (p, extra) => countFrames(Array.from({ length: 50 }, (_, i) => ({ ref: 300, est: i < p * 50 + extra ? 300 : null })));
  const ps = [0.4, 0.6, 0.8, 0.9, 1];
  const base = ps.map((p) => rec(p, 0));
  const same = pairedDeltaCI(base, ps.map((p) => rec(p, 0)), { reps: 300, seed: 5 });
  assert.deepEqual([same.RPA.delta, same.RPA.lo, same.RPA.hi], [0, 0, 0]);
  const worse = pairedDeltaCI(base, ps.map((p) => rec(p, -2)), { reps: 300, seed: 5 });
  assert.ok(worse.RPA.hi < 0, `two fewer right frames in every recording: delta ${worse.RPA.delta} [${worse.RPA.lo}, ${worse.RPA.hi}]`);
  const a = bootstrapCI(base, { reps: 300, seed: 5 }).RPA;
  const b = bootstrapCI(ps.map((p) => rec(p, -2)), { reps: 300, seed: 5 }).RPA;
  assert.ok(b.hi > a.lo, "control: read side by side, the two unpaired intervals overlap");
  assert.throws(() => pairedDeltaCI(base, base.slice(1)), /same recordings/);
});

test("false alarms are binned by how far they sit from the nearest sung frame", () => {
  // 10 ms frames: voiced 0.10-0.20 s; unvoiced around it, three of them answered
  const f = (t, ref, est = null) => ({ t, ref, est });
  const frames = [f(0, 0, 200), f(0.05, 0, null), f(0.09, 0, 220), ...[0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.17, 0.18, 0.19, 0.2].map((t) => f(t, 220, 220)), f(0.21, 0, 230), f(0.5, 0, null)];
  const d = distanceToVoiced(frames);
  assert.ok(Math.abs(d[0] - 0.1) < 1e-9 && Math.abs(d[2] - 0.01) < 1e-9 && Math.abs(d.at(-1) - 0.3) < 1e-9);
  const bins = falseAlarmsByDistance([frames], [0.023, 0.1, Infinity]);
  assert.deepEqual(bins.map((b) => [b.unvoiced, b.answered]), [[2, 2], [2, 1], [1, 0]]);
  assert.equal(bins[0].shareOfFalseAlarms, 2 / 3);
  assert.equal(distanceToVoiced([f(0, 0), f(0.1, 0)])[0], Infinity, "a recording with no singing has no nearest sung frame");
});

/* ---------- the harness on synthetic singing in Vocadito's layout ---------- */

const SR = 44100;
const HOP = 256;

function wav16(x, sr) {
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
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}

/** The truth on Vocadito's grid: the mean log F0 of the voiced samples in each hop (0 when under half voiced). */
function annotate(sig, shiftSec = 0) {
  const lines = [];
  for (let k = 0; k * HOP < sig.x.length; k++) {
    const c = Math.round(k * HOP - shiftSec * SR);
    let v = 0;
    let lg = 0;
    for (let i = Math.max(0, c - HOP / 2); i < Math.min(sig.x.length, c + HOP / 2); i++) {
      if (sig.f0[i] > 0 && sig.env[i] > 0.1) {
        v++;
        lg += Math.log(sig.f0[i]);
      }
    }
    lines.push(`${(k * HOP) / SR},${v > HOP / 2 ? Math.exp(lg / v) : 0}`);
  }
  return lines.join("\n") + "\n";
}

const LINES = [
  { voice: "female", vowel: "a", path: [[0.2, 0.7, 392], [0.7, 1.2, 440], [1.2, 1.7, 523.25], [2.0, 2.6, 349.23]] },
  { voice: "male", vowel: "o", path: [[0.2, 0.8, 130.81], [0.8, 1.4, 164.81], [1.4, 2.0, 196], [2.3, 2.7, 146.83]] },
  { voice: "child", vowel: "e", path: [[0.15, 0.9, 523.25, 659.26], [1.1, 1.9, 587.33], [2.1, 2.7, 698.46]] }
];

function synthSet(shiftSec = 0) {
  const dir = mkdtempSync(path.join(tmpdir(), "vocadito-synth-"));
  mkdirSync(path.join(dir, "Audio"));
  mkdirSync(path.join(dir, "Annotations", "F0"), { recursive: true });
  const meta = ["track_id,singer_id,average_pitch,language"];
  LINES.forEach((l, i) => {
    const sig = Sim.render({ kind: "path", sec: 2.9, levelDb: -24, seed: i + 1, ...l }, SR);
    writeFileSync(path.join(dir, "Audio", `vocadito_${i + 1}.wav`), wav16(sig.x, SR));
    writeFileSync(path.join(dir, "Annotations", "F0", `vocadito_${i + 1}_f0.csv`), annotate(sig, shiftSec));
    meta.push(`${i + 1},S${i + 1},60,Synthetic`);
  });
  writeFileSync(path.join(dir, "vocadito_metadata.csv"), meta.join("\n") + "\n");
  return dir;
}

test("on synthetic singing with known truth the harness reads the shipped detector right, and a 150 ms label shift shows", () => {
  const good = synthSet(0);
  const late = synthSet(0.15);
  try {
    const a = runBenchmark({ data: good, quick: true, stride: 2 }).report.headline;
    const b = runBenchmark({ data: late, quick: true, stride: 2 }).report.headline;
    assert.ok(a.RPA.point > 0.9, `aligned RPA ${a.RPA.point}`);
    assert.ok(a.VFA.point < 0.5, `aligned VFA ${a.VFA.point}`);
    // Each line changes note every ~0.5 s: labels 150 ms late are wrong on ~30 % of the voiced frames
    assert.ok(a.RPA.point - b.RPA.point > 0.1, `a 150 ms misalignment moved RPA only ${a.RPA.point} -> ${b.RPA.point}`);
  } finally {
    rmSync(good, { recursive: true, force: true });
    rmSync(late, { recursive: true, force: true });
  }
});

test("a detector an octave off scores no pitch accuracy but full chroma; one that never answers has no false alarms and no recall", () => {
  const sig = Sim.render({ kind: "vowel", voice: "female", vowel: "a", f0: 330, sec: 1.2, levelDb: -24 }, SR);
  const ann = readF0Csv(writeTmp(annotate(sig)));
  const real = shippedDetector();
  const octave = (fr, sr) => {
    const f = real(fr, sr);
    return f == null ? null : f * 2;
  };
  const up = metricsOf(countFrames(framesFor(sig.x, SR, ann, octave)));
  assert.equal(up.RPA, 0);
  assert.ok(up.RCA > 0.9, `RCA ${up.RCA}`);
  const mute = metricsOf(countFrames(framesFor(sig.x, SR, ann, () => null)));
  assert.equal(mute.VR, 0);
  assert.equal(mute.VFA, 0);
});

test("a frame aligned live (ending at the label) lags a centred one at each note change", () => {
  const sig = Sim.render({ kind: "path", voice: "female", vowel: "a", sec: 2.4, levelDb: -24, path: [[0.1, 0.5, 300], [0.5, 0.9, 450], [0.9, 1.3, 300], [1.3, 1.7, 450], [1.7, 2.1, 300]] }, SR);
  const ann = readF0Csv(writeTmp(annotate(sig)));
  const det = shippedDetector();
  const centre = metricsOf(countFrames(framesFor(sig.x, SR, ann, det, { align: "center" })));
  const live = metricsOf(countFrames(framesFor(sig.x, SR, ann, det, { align: "live" })));
  assert.ok(centre.RPA - live.RPA > 0.02, `centred ${centre.RPA}, live ${live.RPA}`);
});

function writeTmp(text) {
  const dir = mkdtempSync(path.join(tmpdir(), "f0-"));
  const f = path.join(dir, "f0.csv");
  writeFileSync(f, text);
  return f;
}

test("WAV decoding: 16-bit and 24-bit PCM and stereo read back to the samples written; a malformed file stops the run", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wav-"));
  try {
    const x = Float32Array.from({ length: 64 }, (_, i) => Math.sin(i / 3) * 0.5);
    writeFileSync(path.join(dir, "m16.wav"), wav16(x, SR));
    const m16 = readWav(path.join(dir, "m16.wav"));
    assert.equal(m16.sr, SR);
    assert.ok(m16.x.every((v, i) => Math.abs(v - x[i]) < 1 / 16384));
    // stereo 24-bit with the channels opposite: their mean is silence
    const b = Buffer.alloc(44 + x.length * 6);
    b.write("RIFF", 0);
    b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(2, 22);
    b.writeUInt32LE(48000, 24);
    b.writeUInt16LE(24, 34);
    b.write("data", 36);
    b.writeUInt32LE(x.length * 6, 40);
    x.forEach((v, i) => {
      b.writeIntLE(Math.round(v * 8388607), 44 + i * 6, 3);
      b.writeIntLE(-Math.round(v * 8388607), 47 + i * 6, 3);
    });
    writeFileSync(path.join(dir, "s24.wav"), b);
    const s24 = readWav(path.join(dir, "s24.wav"));
    assert.equal(s24.sr, 48000);
    assert.equal(s24.x.length, 64);
    assert.ok(s24.x.every((v) => Math.abs(v) < 1e-6));
    // malformed files stop the run with their name, never decode as silence
    writeFileSync(path.join(dir, "text.wav"), "not audio at all, just some text");
    assert.throws(() => readWav(path.join(dir, "text.wav")), /text\.wav: not a WAV file/);
    writeFileSync(path.join(dir, "nodata.wav"), wav16(x, SR).subarray(0, 36));
    assert.throws(() => readWav(path.join(dir, "nodata.wav")), /nodata\.wav: no data chunk/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("noise is mixed at the SNR asked for, measured against the voiced part only", () => {
  const sig = Sim.render({ kind: "path", voice: "male", vowel: "a", sec: 2, levelDb: -20, path: [[0.5, 1.5, 150]] }, SR);
  const ann = readF0Csv(writeTmp(annotate(sig)));
  const y = addNoise(sig.x, ann, SR, { kind: "pink", snrDb: 10, seed: 5 });
  const noise = Float32Array.from(y, (v, i) => v - sig.x[i]);
  const s = voicedRms(sig.x, ann, SR);
  let p = 0;
  for (const v of noise) p += v * v;
  const snr = 20 * Math.log10(s / Math.sqrt(p / noise.length));
  assert.ok(Math.abs(snr - 10) < 0.01, `SNR ${snr} dB`);
});

test("every ablation's anchor is in the detector exactly once, and a missing anchor stops the run", () => {
  const src = read("js/pitch-visualizer.js");
  for (const [name, edits] of ABLATIONS) assert.doesNotThrow(() => patchSource(src, edits), name);
  assert.throws(() => patchSource(src, [["const NO_SUCH_CONSTANT = 1;", ""]]), /not found exactly once/);
});

test("the committed report and the model card agree with each other", () => {
  const rep = JSON.parse(read("docs/eval/pitch-benchmark-vocadito.json"));
  const card = read("docs/eval/PITCH-DETECTOR-MODEL-CARD.md");
  const pct = (v) => `${(v * 100).toFixed(1)} %`;
  for (const k of ["RPA", "RCA", "OA", "VR", "VFA"]) {
    const h = rep.headline[k];
    assert.ok(h.lo <= h.point && h.point <= h.hi, `${k} interval brackets its point`);
    assert.ok(card.includes(`| ${k} | ${pct(h.point)} | ${pct(h.lo)} to ${pct(h.hi)} |`), `the card's ${k} row matches the report (${pct(h.point)})`);
  }
  assert.equal(rep.dataset.tracks, 40);
  assert.equal(rep.oracle?.agree, true, "mir_eval agreed with our metric code on the committed estimates");
  assert.ok(rep.baselines?.length >= 3, "pYIN and both CREPE models are in the report");
  for (const b of rep.baselines) {
    const r = b.answered.RPA;
    assert.ok(card.includes(`| ${b.tracker} | ${pct(r.point)} (${pct(r.lo)} to ${pct(r.hi)}) |`), `the card's row for ${b.tracker} matches the report`);
    const d = b.minusShipped?.RPA;
    assert.ok(d && d.lo <= d.delta && d.delta <= d.hi, `${b.tracker} has a paired difference against the shipped detector`);
  }
});
