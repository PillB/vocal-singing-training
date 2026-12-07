// The app's own reference note heard back through the microphone is not the
// learner (qa/eval/piano-bleed.mjs; the device half is docs/eval/PITCH-DEVICE-PLAN.md).
// Wrong behaviours rejected:
// - A silent learner credited for the piano: the trill scale (whose guard,
//   a 250 ms blank on a 1.2 s note, is the shortest of the modes') scoring
//   frames of its own reference note 20 dB under the voice.
// - A bench that cannot see bleed: the same note as loud as the voice must be
//   read as its note, or a pass at −20 dB says nothing.
// - A bench that no longer plays the app's note: the envelope and level it
//   copies from js/piano.js must still be there.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadApp, bleedOf, NOTES, pianoPartials } from "../../qa/eval/piano-bleed.mjs";

const app = loadApp();
const pct = (x) => `${(x * 100).toFixed(0)} %`;

test("the trill's reference note 20 dB under the learner, through a phone or a full-range speaker, is credited on at most 2 % of its frames and completes no step", () => {
  const bad = [];
  for (const phone of [false, true]) {
    for (const midi of NOTES) {
      const r = bleedOf(app, midi, { relDb: -20, phone });
      if (r.credited > 0.02 || r.steps) bad.push(`${r.note}${phone ? " (phone)" : ""}: credited on ${pct(r.credited)} of ${r.frames} frames, ${r.steps} steps`);
    }
  }
  assert.deepEqual(bad, []);
  // Control: the engine alone does hear it (what the blank is for), and as loud as the voice the note is read as itself
  const quiet = bleedOf(app, 60, { relDb: -20, phone: true });
  assert.ok(quiet.scored >= 0.05, `the engine scores the note's attack at −20 dB on ${pct(quiet.scored)} of frames: the bench hears it`);
  for (const midi of NOTES) {
    const loud = bleedOf(app, midi, { relDb: 0, phone: true });
    assert.ok(loud.scored >= 0.2, `${loud.note} as loud as the voice through a phone: scoringPitch on the note on only ${pct(loud.scored)}`);
  }
});

test("the bench plays the app's note: playNote's partials, the envelope's corners, the velocity and the master level are the ones in js/piano.js", () => {
  const src = readFileSync(new URL("../../js/piano.js", import.meta.url), "utf8");
  assert.deepEqual(pianoPartials(src).map((p) => p.mul), [1, 2, 3, 4, 5, 6, 0.5]);
  for (const line of [
    "safeExpRamp(gain, vel, t0 + 0.012);",
    "safeExpRamp(gain, vel * 0.55, t0 + 0.08);",
    "safeExpRamp(gain, GAIN_EPS, t0 + duration);",
    "const GAIN_EPS = 0.0001;",
    "this.playNote(f, this.ctx.currentTime + 0.02, duration, 0.5, sustain);",
    "this.master.gain.value = 0.7;",
    "const detune = (p.mul > 1 ? (p.mul - 1) * 0.8 : 0);"
  ]) {
    assert.ok(src.includes(line), `js/piano.js no longer has "${line}": update qa/eval/piano-bleed.mjs to the note it plays`);
  }
});
