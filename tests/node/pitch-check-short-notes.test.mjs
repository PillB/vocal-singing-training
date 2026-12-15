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
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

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
