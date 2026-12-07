/**
 * Synthetic singers answering the pitch check (js/pitch-check.js), in Node:
 * each answer rendered by tests/helpers/pitch-sim.js (Rosenberg pulses
 * through a vowel's formants, with vibrato), cut into the frames the
 * practice engine reads, and read by the app's own detector
 * (js/pitch-visualizer.js through js/practice-engine.js's band gate). So a
 * note's stored cents come from audio, never from the number the singer was
 * told to sing.
 *
 *   const sim = makeSinger({ root, voice: "female" });
 *   const samples = sim.answer([64, 66, 68, 71], [30, -45, 60, -20], { gapSec: 0.08 });
 *   // [{ hz, dt }] as js/pitch-check-ui.js collects them in the browser
 *
 * Used by tests/node/pitch-check.test.mjs and qa/eval/pitch-check-retest.mjs.
 */
"use strict";
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const Sim = require("./pitch-sim.js");

/** The engine with the real detector, as tests/node/pitch-voices.test.mjs builds it. */
function detector(root) {
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Math, performance, console, setTimeout, clearTimeout };
  runInNewContext(readFileSync(path.join(root, "js/pitch-visualizer.js"), "utf8"), ctx);
  runInNewContext(readFileSync(path.join(root, "js/practice-engine.js"), "utf8"), ctx);
  return new win.VTPracticeEngine();
}

const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * A singer: `answer(targets, offsets, opts)` sings each target `offsets[i]`
 * cents off (the true pitch), one note after another, and returns the
 * samples the detector read: [{ hz: number|null, dt: ms }].
 * opts: noteSec (0.55, or 1.4 for one note), gapSec (0.08 between notes;
 * 0 is legato), leadSec (silence before, 0.25), tailSec (after, 0.4),
 * vibCents (±, 15), vibHz (5.5), scoopSec and scoopCents (a glide onto
 * each note from scoopCents away, -150), vowel ("u"), seed.
 */
function makeSinger({ root, voice = "male", sr = 44100, eng = null } = {}) {
  const engine = eng || detector(root);
  function answer(targets, offsets, opts = {}) {
    const one = targets.length === 1;
    const noteSec = opts.noteSec || (one ? 1.4 : 0.55);
    const gapSec = opts.gapSec != null ? opts.gapSec : 0.08;
    let t = opts.leadSec != null ? opts.leadSec : 0.25;
    const segs = [];
    targets.forEach((m, i) => {
      if (opts.skip && opts.skip.includes(i)) return;
      const f = midiToHz(m + (offsets[i] || 0) / 100);
      // A scoop: the note starts scoopCents away and glides onto its pitch in scoopSec
      if (opts.scoopSec) {
        segs.push([t, t + opts.scoopSec, f * Math.pow(2, (opts.scoopCents || -150) / 1200), f]);
        segs.push([t + opts.scoopSec, t + noteSec, f]);
      } else segs.push([t, t + noteSec, f]);
      t += noteSec + gapSec;
    });
    const sec = t + (opts.tailSec != null ? opts.tailSec : 0.4);
    const sig = Sim.render(
      {
        kind: "path",
        voice,
        vowel: opts.vowel || "u",
        path: segs,
        sec,
        vibCents: opts.vibCents != null ? opts.vibCents : 15,
        vibHz: opts.vibHz || 5.5,
        seed: opts.seed || 1,
        f0: midiToHz(targets[0])
      },
      sr
    );
    let last = 0;
    return Sim.frames(sig, sr).map((f) => {
      engine._detectPitch(f.buf, sr);
      const dt = (f.t - last) * 1000;
      last = f.t;
      return { hz: engine._latestRawPitch, dt };
    });
  }
  return { answer, engine };
}

module.exports = { makeSinger, detector, midiToHz };
