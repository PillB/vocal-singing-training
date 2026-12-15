// Processed microphone input keeps pitch and timing results and loses every
// loudness score (docs/75-MIC-HONESTY-IN-NOISE.md). Two halves:
//   1. the engine marks input processed from what the browser says it did
//      (MediaStreamTrack.getSettings) and from which request it answered,
//      for each way a browser processes: echoCancellation "all" (Chrome
//      141+), Safari's plain true, voiceIsolation (ChromeOS) and the bare
//      { audio: true } fallback; every frame carries the verdict;
//   2. each mode that scores loudness drops that score and says why when the
//      take was processed, and keeps it when it was not (the control that
//      keeps this from passing on a mode that never scored loudness at all).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { engineEnv, settle, toneWhile, framesFor } from "./engine-env.mjs";

const OFF = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** Start, answer the prompts (each "refuse:<name>" or a settings object to grant), run 0.5 s of voice; the engine and its frames. */
async function takeWith(answers) {
  const clock = { t: 10_000, now() { return this.t; } };
  const env = engineEnv({ clock, signal: toneWhile(() => true) });
  const seen = [];
  const count = env.engine.onFrame;
  env.engine.onFrame = (f) => { seen.push(f.processedInput); count(f); };
  const starting = env.engine.start();
  for (const a of answers) {
    await settle();
    const p = env.prompts[env.prompts.length - 1];
    if (typeof a === "string") p.refuse(a.replace("refuse:", ""));
    else p.grant(a);
  }
  await starting;
  framesFor(env.engine, clock)(500);
  env.engine.stop();
  return { engine: env.engine, prompts: env.prompts, seen };
}

const PROCESSED = [
  { name: "echoCancellation 'all' (Chrome 141+)", answers: [{ ...OFF, echoCancellation: "all" }], reasons: ["ec"] },
  { name: "echoCancellation 'remote-only'", answers: [{ ...OFF, echoCancellation: "remote-only" }], reasons: ["ec"] },
  { name: "Safari's echoCancellation true", answers: [{ ...OFF, echoCancellation: true }], reasons: ["ec"] },
  { name: "voiceIsolation true", answers: [{ ...OFF, voiceIsolation: true }], reasons: ["voiceIsolation"] },
  { name: "automatic gain", answers: [{ ...OFF, autoGainControl: true }], reasons: ["agc"] },
  { name: "noise suppression", answers: [{ ...OFF, noiseSuppression: true }], reasons: ["ns"] },
  // The bare request reports nothing here, as a browser that leaves out the flags it does not support would
  { name: "the { audio: true } fallback", answers: ["refuse:OverconstrainedError", "refuse:OverconstrainedError", {}], reasons: ["fallback"] }
];

for (const c of PROCESSED) {
  test(`processed input: ${c.name} is marked processed on the engine and on every frame`, async () => {
    const { engine, seen } = await takeWith(c.answers);
    assert.equal(engine.processedInput, true);
    assert.deepEqual([...engine.inputProcessing.reasons], c.reasons);
    assert.ok(seen.length > 10, "frames ran");
    assert.ok(seen.every((p) => p === true), "every frame says the input is processed");
  });
}

test("unprocessed input: every processing off, or echo cancellation reported as 'off', is not marked", async () => {
  for (const settings of [OFF, { ...OFF, echoCancellation: "off" }, { ...OFF, voiceIsolation: false }]) {
    const { engine, seen } = await takeWith([settings]);
    assert.equal(engine.processedInput, false, JSON.stringify(settings));
    assert.deepEqual([...engine.inputProcessing.reasons], []);
    assert.ok(seen.length > 10 && seen.every((p) => p === false), "no frame says processed");
  }
});

test("the ideal request answered with processing off is not processed; the same answer to the bare request is", async () => {
  const ideal = await takeWith(["refuse:OverconstrainedError", OFF]);
  assert.equal(ideal.prompts[1].constraints.audio.autoGainControl.ideal, false, "the second request is the ideal one");
  assert.equal(ideal.engine.processedInput, false);
  const bare = await takeWith(["refuse:OverconstrainedError", "refuse:OverconstrainedError", OFF]);
  assert.equal(bare.prompts[2].constraints.audio, true, "the third request is the bare one");
  assert.equal(bare.engine.processedInput, true, "a bare request is processed whatever it reports");
});

// ── 2. the modes ─────────────────────────────────────────────────────────
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");

function modes() {
  const win = { VTPitchUtils: { freqToMidi: (hz) => 69 + 12 * Math.log2(hz / 440) } };
  const ctx = { window: win, document: { documentElement: { lang: "en" } }, Math, console, performance };
  runInNewContext(read("js/exercise-viz.js"), ctx);
  runInNewContext(read("js/scenes/volume.js"), ctx);
  runInNewContext(read("js/practice-modes.js"), ctx);
  return win.VTPracticeModes;
}

/** A mode with no panel, its state set, and the helpers that read the panel stubbed. */
function modeWith(id, state, stubs = {}) {
  const m = modes().get(id);
  m.hud = null;
  m.viz = null;
  m.state = state;
  Object.assign(m, stubs);
  return m;
}

const UNMEASURED = /loudness not measured: the microphone arrives processed/;
const DB = /-?\d+(?:\.\d+)? ?dB/;

/**
 * Each loudness mode: its state, the patch keys that are loudness (dropped
 * when processed), the ones that are timing or pitch (kept), and the text the
 * unprocessed summary shows (so the control proves the level was there).
 */
const LOUDNESS_MODES = [
  {
    id: "volumeSteady",
    state: () => ({ breaths: [{ len: 4, stats: { diff: 1 } }, { len: 3.5, stats: { diff: -2 } }], cur: null, t: 10 }),
    level: [],
    kept: { cycles: 2 },
    shows: /2 even · median end/
  },
  {
    id: "volumeLadder",
    state: () => ({ phase: "ladder", cur: null, history: [{ kind: "ladder", voiced: true }], reps: [{}], seq: [], pos: 0 }),
    stubs: { _repSummary: () => ({ steps: 7, distinct: 5, span: 14 }), _syncWords() {} },
    level: [],
    kept: { ladderReps: 1 },
    shows: /5 of 7 steps distinct · range 14 dB/
  },
  {
    id: "energyMatch",
    state: () => ({ cur: null, cycle: [{ done: true, db: -18, rate: 4.2, range: 6 }], takeDefs: [{ short: "Calm" }], refDb: -24 }),
    stubs: { _derive() {} },
    level: [],
    kept: {},
    shows: /Calm \+?6/
  },
  {
    id: "dynamicSwell",
    // Three peaks: pitch stability is rated from 3 or more (SWELL_MIN_PEAKS, docs/73)
    state: () => ({ cur: null, done: [{ counted: true, rise: 9, peakCents: 6 }, { counted: true, rise: 11, peakCents: -4 }, { counted: true, rise: 10, peakCents: 8 }], swells: 3 }),
    level: ["swells"],
    kept: { pitchStable: 5 },
    shows: /median rise/
  },
  {
    id: "onsetReps",
    state: () => ({ counts: { balanced: 3, breathy: 1, abrupt: 0 } }),
    level: ["easyOnsets"],
    kept: {},
    shows: /3 balanced/
  },
  {
    id: "storyTimer",
    state: () => ({ tracker: { finish() {}, t: 40 } }),
    stubs: { _closeEnergy() {}, _compare: () => ({ peak: [10, 16], dDb: 4.5, dRate: null, pauseBefore: 0.8 }) },
    level: [],
    kept: {},
    shows: /peak \+4\.5 dB/
  }
];

for (const c of LOUDNESS_MODES) {
  test(`${c.id}: a processed take keeps no loudness score and says why; an unprocessed one keeps it`, () => {
    const plain = modeWith(c.id, { ...c.state(), processed: false }, c.stubs).onStop({});
    assert.match(plain.summary, c.shows, "the unprocessed control shows its level result");
    assert.doesNotMatch(plain.summary, UNMEASURED);
    for (const k of c.level) assert.ok(plain.patches[k] != null, `unprocessed keeps ${k}`);

    const done = modeWith(c.id, { ...c.state(), processed: true }, c.stubs).onStop({});
    assert.match(done.summary, UNMEASURED, "a processed take says its loudness was not measured");
    assert.doesNotMatch(done.summary, c.shows, "nor shows the level result");
    if (c.id !== "storyTimer") assert.doesNotMatch(done.summary, DB, "no level in dB is shown");
    for (const k of c.level) assert.equal(done.patches[k], undefined, `processed drops ${k}`);
    for (const [k, v] of Object.entries(c.kept)) assert.equal(done.patches[k], v, `processed keeps ${k} (timing or pitch)`);
  });
}
