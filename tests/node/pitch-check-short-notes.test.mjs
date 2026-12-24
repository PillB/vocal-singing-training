/**
 * The centre of a short note (js/pitch-check.js shortCentre): a pattern
 * note's central half is about 260 ms, 1.4 cycles of a 5.5 Hz vibrato.
 *
 * Found in CI on 2026-12-15 (run 49461408840, browser (5), group 6's gate):
 * tests/pitch-check.spec.js stored a note sung 60 c off at 63.3 c, over its
 * 3 c bound. The record showed frames of 26 ms on average (a busy runner; 17
 * on a steady one), no slow frames, the note's full 522 ms voiced and a 5 c
 * spread: no leak from the next note. The singer's ±10 c vibrato did it: the
 * plain mean of part of a cycle is off by up to A |sin(pi f T)| / (pi f T),
 * 2.2 c here, and uneven frames bunch the readings at one phase and add more
 * (up to 5 c in this file's first test on the code before the fix; within
 * 2 c with no vibrato).
 *
 * Correct: a vibrato fitted out of the readings at the times they were read,
 * so the browser singer's pattern stays within 3 c at CI's uneven frames,
 * and a ±100 c vibrato's pattern note within 1 c; a movement slower or
 * faster than any vibrato (a 3 Hz wobble, a 10 Hz tremor, a drift), or too
 * few readings to fit, keeps the plain mean.
 * Wrong, each red here: the plain mean of part of a cycle (PK32), a fit
 * whose best rate is at the edge of the range taken (PK33), a fit on four
 * readings (PK34), readings timed at the middle of their frame (PK35).
 *
 * Dropouts (Codex's review of the group-7 tip, PR #123, 2026-12-15): the
 * fit read each note's readings against time with its unvoiced frames cut
 * out, so a 527 ms note 30 c sharp with a ±100 c vibrato and seven 17 ms
 * dropouts was stored at 57.7 c. Correct: every reading at its time on the
 * note's clock, dropouts included, for a note measured alone, a pattern's
 * notes (timed before the cut) and s9's and the scales' notes (a pitchless
 * frame kept once the note began); a dropout's time is no voiced time.
 * Wrong, each red here: dropout time cut out (PK36), a pattern timed after
 * its cut (PK37) or its times ignored (PK41), dropout time counted as voiced
 * (PK38) or toward the taper's two cycles (PK39), s9's feed dropping a
 * dropout's frames (PK40).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const ROOT = new URL("../../", import.meta.url).pathname;
const PC = require("../../js/pitch-check.js");
const { makeSinger, detector } = require("../helpers/pitch-check-sim.js");

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** A seeded generator, so a frame draw that fails fails again. */
function rng(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * The readings a busy device hands the check: each frame of the 57 fps
 * simulation, or one frame in two (17 or 35 ms, 26 ms on average as in the
 * failing CI record), each lasting the wall time since the one before.
 */
function busyFrames(samples, rand) {
  const out = [];
  let acc = 0;
  let skip = false;
  for (const s of samples) {
    acc += s.dt;
    if (skip) {
      skip = false;
      continue;
    }
    out.push({ hz: s.hz, dt: acc });
    acc = 0;
    skip = rand() < 0.5;
  }
  return out;
}

/** A note's readings, straight from a pitch line `line(t)` (MIDI, t in s), one per frame of `frame()` ms. */
function readings(line, { ms = 520, frame = () => 17 } = {}) {
  const out = [];
  let t = 0;
  while (t < ms) {
    const dt = frame();
    t += dt;
    out.push({ hz: hz(line(t / 1000)), dt });
  }
  return out;
}

/** The plain mean of the central half's readings, as the check took it before the fit (no stray in these lines). */
function plainMean(samples) {
  const m = samples.map((s) => 69 + 12 * Math.log2(s.hz / 440));
  const lo = Math.floor(m.length / 4);
  const core = m.slice(lo, Math.max(lo + 1, Math.ceil((m.length * 3) / 4)));
  return core.reduce((a, b) => a + b, 0) / core.length;
}

test("the CI failure: the browser singer's pattern (±10 c vibrato) at a busy runner's uneven frames stays within 3 c of what was sung", () => {
  const singer = makeSinger({ voice: "male", eng: detector(ROOT) });
  // The spec's key (a 147 Hz warm-up) and its first scored pattern, sung as tests/pitch-check.spec.js sings it
  const key = PC.chooseKey(69 + 12 * Math.log2(147 / 440), null, 0);
  const targets = PC.planTrials(key.tonic)[11].targets;
  const offs = [45, 60, 100, -100];
  const bad = [];
  let runs = 0;
  for (let seed = 1; seed <= 6; seed++) {
    // The seed sets the vibrato's phase
    const sung = singer.answer(targets, offs, { seed, noteSec: 0.52, gapSec: 0.12, vibCents: 10, vibHz: 5.5 });
    const rand = rng(seed);
    for (let draw = 0; draw < 50; draw++) {
      const frames = busyFrames(sung, rand);
      runs++;
      PC.scoreTrial({ kind: "pattern", targets }, frames).notes.forEach((n, i) => {
        if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > 3) bad.push(`phase ${seed}, draw ${draw}, note ${i}: ${n.cents} (${n.reason || "ok"})`);
      });
    }
  }
  assert.equal(runs, 300);
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} notes over 3 c`);
});

test("a ±100 c vibrato on a pattern note is fitted out: its centre within 1 c at every phase and rate, steady or uneven frames", () => {
  const bad = [];
  for (const rate of [4, 5, 5.5, 6.5, 8]) {
    for (let ph = 0; ph < 12; ph++) {
      for (const [how, frame] of [["steady", () => 17], ["uneven", ((r) => () => (r() < 0.5 ? 17 : 35))(rng(ph + 1))]]) {
        const n = PC.measureNote(readings((t) => 48.6 + Math.sin(2 * Math.PI * rate * t + (ph * Math.PI) / 6), { frame }));
        // Wrong (the plain mean of 1.4 cycles): up to 22 c off
        if (n.status !== "ok" || Math.abs(n.sung - 48.6) * 100 > 1) bad.push(`${rate} Hz, phase ${ph}, ${how}: ${((n.sung - 48.6) * 100).toFixed(1)} c`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("a movement no vibrato makes in 260 ms (a 3 Hz wobble, a 10 Hz tremor, a drift) keeps the plain mean, exactly", () => {
  const lines = {
    "a 3 Hz wobble, ±30 c": (t) => 48.6 + 0.3 * Math.sin(2 * Math.PI * 3 * t + 0.5),
    "a 10 Hz tremor, ±20 c": (t) => 48.6 + 0.2 * Math.sin(2 * Math.PI * 10 * t + 0.5),
    "a drift of 40 c across the note": (t) => 48.4 + 0.4 * (t / 0.52)
  };
  for (const [name, line] of Object.entries(lines)) {
    const s = readings(line);
    const n = PC.measureNote(s);
    // Wrong (a best rate at the edge of the range taken): the wobble fitted at 3.5 Hz, 3-8 c away
    assert.ok(Math.abs(n.sung - plainMean(s)) < 1e-9, `${name}: stored ${((n.sung - 48.6) * 100).toFixed(2)} c, plain mean ${((plainMean(s) - 48.6) * 100).toFixed(2)} c`);
  }
});

test("too few readings to fit (a slow phone's central half) keeps the plain mean", () => {
  // 12 readings a second, measured (over the 11 floor): a 520 ms note has 6, its central half 3 or 4
  for (let ph = 0; ph < 6; ph++) {
    const s = readings((t) => 48.6 + 0.3 * Math.sin(2 * Math.PI * 5.5 * t + ph), { frame: () => 83 });
    const n = PC.measureNote(s);
    assert.equal(n.status, "ok", `phase ${ph}`);
    // Wrong (a fit on four readings): four points fit a sinusoid at almost any rate, and its centre is anywhere
    assert.ok(Math.abs(n.sung - plainMean(s)) < 1e-9, `phase ${ph}: stored ${((n.sung - 48.6) * 100).toFixed(2)} c, plain mean ${((plainMean(s) - 48.6) * 100).toFixed(2)} c`);
  }
});

/*
 * A central half read too seldom (nightly flakes, section 22, 2026-12-24):
 * the 3 c browser test failed in CI at 103.3 c for 100 sung. Reproduced under
 * load, the note read 9 times in 494 ms (frames 37-101 ms, 18 a second, over
 * the 11 floor), so its central half had 5 readings, one short of the fit:
 * the plain mean kept 2.7 c of the vibrato. Correct: such a note is measured
 * as before (the plain mean) and says it was "sparse", and the record keeps
 * that, so a test can tell a busy machine's note from a fitted one, and the
 * pilot a struggling device's. Wrong, each red here: sparse labelled like a
 * note no vibrato rate fits (PK42), the record dropping the flag (PK43).
 */
test("a central half read too seldom to fit the vibrato says so (5 readings, not 6), and the check's record keeps it", () => {
  const vib = (ph) => (t) => 48.6 + 0.1 * Math.sin(2 * Math.PI * 5.5 * t + ph);
  const sparse = [];
  const fitted = [];
  for (let ph = 0; ph < 6; ph++) {
    // 9 readings over 540 ms, 17 a second: a central half of 5
    const s = PC.measureNote(readings(vib(ph), { frame: () => 60 }));
    // 10 over 520 ms: a central half of 6, enough to fit
    const f = PC.measureNote(readings(vib(ph), { frame: () => 52 }));
    assert.deepEqual([s.status, s.centre, f.status, f.centre], ["ok", "sparse", "ok", "fit"], `phase ${ph}`);
    sparse.push(s);
    fitted.push(f);
  }
  // Controls: a long note is tapered, a pattern note with no vibrato at fast frames fits no rate: neither is sparse
  assert.equal(PC.measureNote(readings(vib(0), { ms: 1000 })).centre, "taper");
  assert.equal(PC.measureNote(readings(() => 48.6)).centre, "mean");
  const notes = [PC.scoreNote(sparse[0], 48), PC.scoreNote(fitted[0], 48), PC.scoreNote({ status: "none", reason: "few", voicedMs: 540 }, 48)];
  assert.deepEqual(notes.map((n) => n.sparse), [true, false, undefined]);
  const trials = [{ kind: "pattern", targets: [48, 48, 48], notes }];
  const rec = PC.makeRecord({ trials, key: { tonic: 48, comfort: 52, from: "comfort" }, startedAt: 0, endedAt: 60000, now: new Date("2026-12-24T12:00:00Z") });
  assert.deepEqual(PC.trialsOf(rec)[0].notes.map((n) => [n.status, n.sparse]), [["ok", true], ["ok", false], ["none", undefined]]);
});

/* —— Dropouts: the fit reads each pitch at the time it was read —— */

/** `n` frames of `frame` ms of a pitch line (MIDI, t in s), the frames in `gaps` read with no pitch. */
function withGaps(line, n, gaps, frame = 17) {
  const out = [];
  for (let i = 0, t = 0; i < n; i++) {
    t += frame;
    out.push({ hz: gaps.has(i) ? null : hz(line(t / 1000)), dt: frame });
  }
  return out;
}

/** `k` distinct frames of 1..n-2 from `rand`, never three in a row (a run's 60 ms bridge holds two). */
function someGaps(rand, n, k) {
  const gaps = new Set();
  while (gaps.size < k) {
    const j = 1 + Math.floor(rand() * (n - 2));
    if (!(gaps.has(j - 1) && gaps.has(j - 2)) && !(gaps.has(j + 1) && gaps.has(j + 2)) && !(gaps.has(j - 1) && gaps.has(j + 1))) gaps.add(j);
  }
  return gaps;
}

const vib100 = (centre, phase) => (t) => centre + Math.sin(2 * Math.PI * 5.5 * t + phase);

test("a dropout inside a note is time the vibrato kept moving: Codex's trace reads the 30 c it was sung, and 200 placements of 7 dropouts within 0.5 c", () => {
  // The review's trace (PR #123, 2026-12-15): 527 ms, 30 c sharp, ±100 c at 5.5 Hz, seven 17 ms frames unvoiced.
  // Wrong (the dropouts cut out of the time axis): 57.7 c; the plain mean of main: 41.6 c
  const codex = withGaps(vib100(60.3, 5.940108871777796), 31, new Set([8, 9, 18, 19, 20, 26, 28]));
  const n = PC.measureNote(codex);
  assert.equal(n.status, "ok");
  assert.equal(n.voicedMs, 24 * 17, "a dropout's time counted as voiced");
  assert.ok(Math.abs((n.sung - 60) * 100 - 30) < 0.5, `stored ${((n.sung - 60) * 100).toFixed(1)} c, sung 30 c`);
  const rand = rng(11);
  const bad = [];
  for (let draw = 0; draw < 200; draw++) {
    const m = PC.measureNote(withGaps(vib100(60.3, rand() * 2 * Math.PI), 31, someGaps(rand, 31, 7)));
    if (m.status !== "ok" || Math.abs((m.sung - 60) * 100 - 30) > 0.5) bad.push(`draw ${draw}: ${((m.sung - 60) * 100).toFixed(1)} c`);
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} of 200 over 0.5 c`);
});

test("a pattern's notes keep the times they were read across the dropouts its cut sets aside: every note within 0.5 c", () => {
  const targets = [46, 48, 50, 53];
  const rand = rng(5);
  const bad = [];
  for (let run = 0; run < 100; run++) {
    const offs = targets.map(() => Math.round((rand() * 2 - 1) * 80));
    const phase = rand() * 2 * Math.PI;
    const s = [];
    let t = 0;
    const push = (m) => {
      t += 17;
      s.push({ hz: m == null ? null : hz(m(t / 1000)), dt: 17 });
    };
    for (let i = 0; i < 12; i++) push(null);
    targets.forEach((m, k) => {
      const gaps = someGaps(rand, 31, 6);
      for (let j = 0; j < 31; j++) push(gaps.has(j) ? null : (tt) => m + offs[k] / 100 + 0.6 * Math.sin(2 * Math.PI * 5.5 * tt + phase));
      // 119 ms between notes: over the 60 ms a run bridges
      for (let j = 0; j < 7; j++) push(null);
    });
    // Wrong (the notes timed by their own voiced readings once cut): 352 of 400 notes over 0.5 c, p95 12 c, up to 16 c off
    PC.scoreTrial({ kind: "pattern", targets }, s).notes.forEach((n, i) => {
      if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > 0.5) bad.push(`run ${run}, note ${i}: ${n.cents} (${n.reason || "ok"}), sung ${offs[i]}`);
    });
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} of 400 notes over 0.5 c`);
});

test("a dropout's time is no voiced time: 238 ms sung across 374 ms is too short, and a 408 ms central half stretched to 680 ms is still fitted", () => {
  // 14 voiced frames, a dropout after each of the first 8
  const gaps = new Set([1, 3, 5, 7, 9, 11, 13, 15]);
  const short = PC.measureNote(withGaps((t) => 60.3 + 0.1 * Math.sin(2 * Math.PI * 5.5 * t), 22, gaps));
  // Wrong (the span counted as voiced): measured
  assert.deepEqual([short.status, short.reason, short.voicedMs], ["none", "short", 238]);
  // 48 voiced readings, 16 dropouts among the central half's: 24 readings, 408 ms voiced over 680 ms
  const mid = new Set([17, 19, 21, 23, 25, 27, 29, 31, 33, 35, 37, 39, 41, 43, 45, 47]);
  const bad = [];
  for (let ph = 0; ph < 12; ph++) {
    const n = PC.measureNote(withGaps(vib100(60.3, (ph * Math.PI) / 6), 64, mid));
    // Wrong (two vibrato cycles judged on the stretched span): the taper over 408 ms, 4-16 c off
    if (n.status !== "ok" || Math.abs((n.sung - 60) * 100 - 30) > 0.5) bad.push(`phase ${ph}: ${((n.sung - 60) * 100).toFixed(1)} c`);
  }
  assert.deepEqual(bad, []);
});

test("s9 and the scales keep a dropout's time too: the review's trace fed frame by frame is stored at 30 c", () => {
  const win = { VTPitchCheck: PC, VTPitchUtils: { freqToMidi: (f) => 69 + 12 * Math.log2(f / 440) } };
  runInNewContext(readFileSync(new URL("../../js/practice-modes.js", import.meta.url), "utf8"), { window: win, document: { documentElement: { lang: "en" } }, Math, console });
  const kit = win.VTPracticeModeKit;
  const note = kit.pzNote(60);
  const gaps = new Set([8, 9, 18, 19, 20, 26, 28]);
  const line = vib100(60.3, 5.940108871777796);
  // Silence before the note: no part of it
  for (let i = 0; i < 5; i++) kit.pzNoteFeed(note, { rawFreq: 0, wallDtMs: 17 }, i * 17);
  for (let i = 0; i < 31; i++) {
    const t = (i + 1) * 17;
    // A dropout as the detector gives one (no pitch) or as the level gate does (a pitch, not sounding)
    const frame = gaps.has(i) ? (i % 2 ? { rawFreq: 0, wallDtMs: 17 } : { rawFreq: hz(line(t / 1000)), sounding: false, wallDtMs: 17 }) : { rawFreq: hz(line(t / 1000)), sounding: true, wallDtMs: 17 };
    kit.pzNoteFeed(note, frame, 100 + t);
  }
  assert.ok(isHzLike(note.samples[0].hz), "the silence before the note was kept");
  const sung = kit.pzNoteScore(note, false);
  // Wrong (the feed drops a dropout's frames, so its time): 57.7 c
  assert.equal(sung.status, "ok");
  assert.ok(Math.abs(sung.cents - 30) < 0.5, `stored ${sung.cents} c, sung 30 c`);
});

function isHzLike(f) {
  return typeof f === "number" && f > 0;
}
