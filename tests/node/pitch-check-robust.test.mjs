/**
 * The pitch check's pattern measurement on the singing and the devices a
 * learner brings (js/pitch-check.js), in Node: a slow phone, a beginner's
 * scoop into each note, a vibrato from an amateur's ±50 c to an opera
 * singer's ±100 c, a stray octave reading between notes. Kept apart from
 * tests/node/pitch-check.test.mjs so each mutant of qa/mutants/pitch-check.mjs
 * runs only the file that can catch it (docs/74 section 9).
 *
 * Singers are synthetic voices read by the app's own detector
 * (tests/helpers/pitch-check-sim.js), as in pitch-check.test.mjs.
 *
 * Correct: at 11 to 19 frames a second the notes measure as at 57; at 8 to
 * 10 they are "no medido" ("few"); a scoop of up to 150 ms stays with its
 * note (within 5 c) and one of 250 ms keeps its target (within 25 c; a
 * woman's in 23 of 24 trials, as main's detector reads into the gaps); a
 * ±50-100 c vibrato is one note (patterns within 25 c, single notes within
 * 2.5 c at any phase of the vibrato); a stray reading starts no note.
 * Wrong, each red here: the engine's 50 ms frame cap (PK21), a vibrato read
 * at one phase scored (PK22), a scoop as a note of its own (PK25), steps
 * found on the raw line (PK26), a one-semitone stray filter (PK27), pieces
 * of one line merged by their medians (PK29), a single note's plain mean,
 * 3-7 c off on a ±100 c vibrato cut mid-cycle (PK30).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = new URL("../../", import.meta.url).pathname;
const PC = require("../../js/pitch-check.js");
const { makeSinger, detector } = require("../helpers/pitch-check-sim.js");

const eng = detector(ROOT);
const man = makeSinger({ voice: "male", eng });
const woman = makeSinger({ voice: "female", eng });

/** One rendering per answer: the frame-rate sweep reads the same singing at three rates. */
const sung = new Map();
function once(singer, targets, offs, opts) {
  const key = JSON.stringify([singer === man ? "man" : "woman", targets, offs, opts]);
  if (!sung.has(key)) sung.set(key, singer.answer(targets, offs, opts));
  return sung.get(key);
}

/**
 * A slower phone: the app reads the pitch once per drawn frame, so a phone
 * drawing `fps` frames a second hands the check every k-th reading of the
 * 57 fps simulation, each lasting the wall time since the one before.
 */
function atFrameRate(samples, k) {
  const out = [];
  let acc = 0;
  samples.forEach((s, i) => {
    acc += s.dt;
    if ((i + 1) % k === 0) {
      out.push({ hz: s.hz, dt: acc });
      acc = 0;
    }
  });
  return out;
}

test("a phone drawing 11 to 19 frames a second measures the same notes; at 8 to 10 they are 'no medido' ('few'), never a vibrato-biased number", () => {
  const offs = [30, -45, 60, -20];
  const bad = [];
  // k = 3, 4, 5: 19, 14 and 11.5 frames a second
  for (const k of [3, 4, 5]) {
    for (const p of PC.PATTERNS) {
      const targets = p.map((d) => 50 + d);
      for (const [how, gapSec, tol] of [["apart", 0.08, 5], ["legato", 0, 6]]) {
        const r = PC.scoreTrial({ kind: "pattern", targets }, atFrameRate(once(man, targets, offs, { seed: 4, gapSec }), k));
        r.notes.forEach((n, i) => {
          if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > tol) bad.push(`${(1000 / (17.41 * k)).toFixed(1)} fps ${p} ${how} note ${i}: ${n.cents} (${n.reason || "ok"})`);
        });
      }
    }
    for (const off of [5, 45, -100]) {
      const n = PC.scoreTrial({ kind: "voice", targets: [50] }, atFrameRate(once(man, [50], [off], { seed: 1, vibCents: 25 }), k)).notes[0];
      if (n.status !== "ok" || Math.abs(n.cents - off) > 3) bad.push(`k ${k} single ${off}: ${n.cents} (${n.reason || "ok"})`);
    }
  }
  assert.deepEqual(bad, []);
  // k = 6, 7: 9.6 and 8.2 frames a second; ±30 c vibrato at 7 Hz read at one phase lands up to 24 c off
  for (const k of [6, 7]) {
    const targets = [50, 52, 54, 57];
    const r = PC.scoreTrial({ kind: "pattern", targets }, atFrameRate(man.answer(targets, offs, { seed: 4, vibHz: 7, vibCents: 30 }), k));
    assert.deepEqual(r.notes.map((n) => n.reason), ["few", "few", "few", "few"], `k ${k}: ${r.notes.map((n) => n.cents)}`);
    const one = PC.scoreTrial({ kind: "voice", targets: [50] }, atFrameRate(man.answer([50], [45], { seed: 1, vibHz: 7, vibCents: 30 }), k)).notes[0];
    assert.equal(one.reason, "few");
    assert.equal(one.raw, null);
    assert.ok(one.voicedMs > PC.MIN_VOICED_MS, "long enough: what it lacks is readings, not sound");
  }
});

test("a stray reading between two notes (an octave slip at a slow frame rate) does not start the next note", () => {
  const targets = [50, 52, 54, 57];
  const offs = [30, -45, 60, -20];
  const samples = atFrameRate(man.answer(targets, offs, { seed: 4, gapSec: 0.08 }), 3);
  // Plant one reading an octave up in the gap before the third note
  const at = samples.findIndex((s, i) => i > 0 && s.hz && Math.abs(PC.hzToMidi(s.hz) - 54.6) < 0.4 && samples[i - 1].hz == null);
  assert.ok(at > 1, "the third note's onset is found");
  samples.splice(at - 1, 1, { hz: samples[at].hz * 2.05, dt: samples[at - 1].dt });
  const r = PC.scoreTrial({ kind: "pattern", targets }, samples);
  r.notes.forEach((n, i) => assert.ok(n.status === "ok" && Math.abs(n.cents - offs[i]) <= 5, `note ${i}: ${n.cents} (${n.reason || "ok"})`));
});

test("a beginner's scoop into each note (100-150 ms from 1-2 semitones away) stays with its note: every note measured within 5 c", () => {
  const offs = [30, -45, 60, -20];
  const bad = [];
  for (const [scoopSec, scoopCents] of [[0.1, -150], [0.15, -200], [0.15, 150]]) {
    for (const p of PC.PATTERNS) {
      const targets = p.map((d) => 50 + d);
      for (const gapSec of [0.08, 0]) {
        const r = PC.scoreTrial({ kind: "pattern", targets }, man.answer(targets, offs, { seed: 5, gapSec, scoopSec, scoopCents, noteSec: 0.6 }));
        r.notes.forEach((n, i) => {
          if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > 5) bad.push(`${scoopSec * 1000} ms from ${scoopCents} c, ${p}, gap ${gapSec}, note ${i}: ${n.cents} (${n.reason || "ok"})`);
        });
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("a vibrato of ±50 to ±100 c (an amateur's to an opera singer's) is one note, not several: pattern notes within 25 c, single notes within 2.5 c at any vibrato phase", () => {
  const offs = [30, -45, 60, -20];
  const bad = [];
  for (const [vibCents, vibHz] of [[50, 5], [50, 6.5], [80, 5], [80, 6.5], [100, 5], [100, 6.5]]) {
    for (const p of PC.PATTERNS) {
      const targets = p.map((d) => 62 + d);
      for (const gapSec of [0.08, 0]) {
        const r = PC.scoreTrial({ kind: "pattern", targets }, woman.answer(targets, offs, { seed: 3, gapSec, vibCents, vibHz, noteSec: 0.6 }));
        r.notes.forEach((n, i) => {
          if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > 25) bad.push(`±${vibCents} c at ${vibHz} Hz, ${p}, gap ${gapSec}, note ${i}: ${n.cents} (${n.reason || "ok"})`);
        });
      }
    }
    // The slowest, widest vibrato at four phases (the seed sets it): a plain
    // mean of the central half sits 3-7 c off at every one of them, whatever
    // the detector's timing; the tapered mean within about 1 c (docs/74)
    const seeds = vibCents === 100 && vibHz === 5 ? [1, 2, 3, 4] : [2];
    for (const seed of seeds) {
      for (const off of [5, 45, -100]) {
        const n = PC.scoreTrial({ kind: "voice", targets: [62] }, woman.answer([62], [off], { seed, vibCents, vibHz })).notes[0];
        if (n.status !== "ok" || Math.abs(n.cents - off) > 2.5) bad.push(`±${vibCents} c at ${vibHz} Hz, seed ${seed}, single ${off}: ${n.cents}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test("a long scoop (250 ms from 1.5-2 semitones away) lands on its own target: a man's every note within 25 c, a woman's in 23 of 24 trials, and the trial where pieces merged by their medians move notes to a neighbour's target stays within 25 c", (t) => {
  const offs = [30, -45, 60, -20];
  const bad = [];
  const sweep = (who, base, scoopCents, seeds) => {
    const out = [];
    for (const p of PC.PATTERNS) {
      const targets = p.map((d) => base + d);
      for (const gapSec of [0.08, 0]) {
        for (const seed of seeds) {
          const r = PC.scoreTrial({ kind: "pattern", targets }, who.answer(targets, offs, { seed, gapSec, scoopSec: 0.25, scoopCents, noteSec: 0.6 }));
          r.notes.forEach((n, i) => {
            if (n.status !== "ok" || Math.abs(n.cents - offs[i]) > 25) out.push(`from ${scoopCents} c, ${p}, gap ${gapSec}, seed ${seed}, note ${i}: ${n.cents} (${n.reason || "ok"})`);
          });
        }
      }
    }
    return out;
  };
  for (const scoopCents of [-200, 150]) bad.push(...sweep(man, 50, scoopCents, [4, 5]));
  assert.deepEqual(bad, []);
  // The woman's: main's detector (2026-12) reads ~30 ms into each "du", so the gaps between notes fall under the
  // 60 ms that splits a voiced run; one trial in 24 loses a note's boundary to the scoop (docs/74 section 3)
  const woman96 = sweep(woman, 62, -150, [4, 5]);
  t.diagnostic(`woman, 250 ms from -150 c: ${woman96.length} of 96 notes over 25 c${woman96.length ? ` (${woman96[0]})` : ""}`);
  assert.ok(woman96.length <= 4, `at most 4 of 96 notes: ${woman96.join("; ")}`);
  // The trial that tells the junction from the medians: merged by medians, the scoop of the second note is kept
  // as a note and the next two land on their neighbours' targets (275 c off)
  for (const gapSec of [0.08, 0]) {
    const targets = [69, 67, 66, 62];
    const r = PC.scoreTrial({ kind: "pattern", targets }, woman.answer(targets, offs, { seed: 5, gapSec, scoopSec: 0.25, scoopCents: -150, noteSec: 0.6 }));
    r.notes.forEach((n, i) => assert.ok(n.status === "ok" && Math.abs(n.cents - offs[i]) <= 25, `7,5,4,0, gap ${gapSec}, note ${i}: ${n.cents}`));
  }
});
