// The chord cockpit (s2) when its loop plays in turns (docs/69-MIC-HONESTY-IN-NOISE.md).
//
// In turns each chord is followed by as long a silence, the learner's turn.
// The cockpit lays out the piano's progression from the app's own settings to
// draw the path ahead and to tell a re-announced chord from the next one, so
// it must lay each chord out twice as long. The mode starts before the room
// check, with the loop not yet in turns; the loop then starts in turns and
// the cockpit only lays the progression out again on its 500 ms clock, so the
// first chord can be picked up under the old layout. It must then be picked
// up again under the new one at once, not lost until the next chord 6 s
// later (the browser run showed 6 % of the on-pitch frames counted where the
// first chord was lost).
//
// Correct: after the clock, the chord sounding is current and lasts 6 s; the
// next chord on the path starts 6 s after it. Wrong: the chord laid out for
// 3 s (the loop taken as one that plays along), or no chord current until
// the piano moves on. The control: a loop that plays along lays out 3 s.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const NOTE_SEC = 3;

/** The cockpit with the real pitch kit and progressions, a highway that only holds what the piano announced, and a clock. */
function cockpit() {
  const clock = { t: 0, now() { return this.t; } };
  const controls = {
    "chk-one-note": { checked: false },
    "chk-arpeggio": { checked: false },
    "chk-sustain": { checked: true },
    "sustain-sec": { value: String(NOTE_SEC) }
  };
  const pv = {
    chordLanes: null,
    activeChordName: "",
    display: { stats: "" },
    setOverlay() {},
    setDisplay(d) { Object.assign(this.display, d); },
    setIdle() {}
  };
  const win = { VTPitchUtils: { freqToMidi: (hz) => 69 + 12 * Math.log2(hz / 440) } };
  const ctx = {
    window: win,
    document: { documentElement: { lang: "en" }, getElementById: (id) => controls[id] || null },
    Math, console, Float32Array, performance: clock,
    setTimeout: () => 0, clearTimeout() {}, navigator: { userAgent: "" }
  };
  runInNewContext(read("js/piano.js"), ctx);
  runInNewContext(read("js/exercise-viz.js"), ctx);
  runInNewContext(read("js/scenes/pitch.js"), ctx);
  runInNewContext(read("js/practice-modes.js"), ctx);
  win.VTPiano = { turns: false };
  win.VTApp = { getState: () => ({ selectedProg: "prog1" }) };
  win.VTGetPitchViz = () => pv;
  const m = win.VTPracticeModes.get("pitchChord");
  m.profile = { autoArpeggio: false };
  m.hud = null;
  m.$ = () => null;
  m.onStart();
  const prog = win.VT_PROGRESSIONS.prog1;
  return {
    m,
    st: m.state,
    prog,
    win,
    /** The piano's next chord reaches the highway (a fresh lanes array, as the app sets it). */
    announce(ci) {
      const ch = prog.chords[ci];
      pv.chordLanes = ch.notes.map((name) => ({ name }));
      pv.activeChordName = ch.name;
    },
    /** A silent frame at t ms. */
    frameAt(t) {
      clock.t = t;
      m.onFrame({ rawFreq: null, voiceFreq: null, sounding: false, voiced: false, rms: 0 });
    }
  };
}

/** The current chord's laid-out length and the next one's start on the path, in seconds. */
function layout(c) {
  const cur = c.st.cur;
  if (!cur) return null;
  const next = c.st.viz.events.find((e) => !e.cur && e.t0 > cur.t0);
  return { name: cur.name, sec: (cur.t1 - cur.t0) / 1000, nextSec: next ? (next.t0 - cur.t0) / 1000 : null };
}

test("a loop that plays along: each chord is laid out for its note length (the control)", () => {
  const c = cockpit();
  c.frameAt(1000);
  c.announce(0);
  c.frameAt(1200);
  c.frameAt(1700);
  assert.deepEqual(layout(c), { name: c.prog.chords[0].name, sec: NOTE_SEC, nextSec: NOTE_SEC });
});

test("the loop going into turns: the chord sounding is picked up again at once and laid out with its turn", () => {
  const c = cockpit();
  c.frameAt(1000); // the mode's first layout, before the room check: no turns yet
  // The check found the piano in the microphone: the loop starts in turns
  c.win.VTPiano.turns = true;
  c.announce(0);
  c.frameAt(1200);
  assert.equal(c.st.cur?.name, c.prog.chords[0].name, "the first chord is picked up under the old layout");
  assert.equal((c.st.cur.t1 - c.st.cur.t0) / 1000, NOTE_SEC, "control: the old layout still says 3 s");
  c.frameAt(1600); // the 500 ms clock: laid out again
  assert.deepEqual(
    layout(c),
    { name: c.prog.chords[0].name, sec: 2 * NOTE_SEC, nextSec: 2 * NOTE_SEC },
    "the chord sounding is current, its 3 s and the learner's 3 s, and the next chord comes 6 s after it"
  );
  // Its own announcement again is the same chord; the next chord 6 s on moves the cockpit on
  c.frameAt(4000);
  assert.equal(c.st.cur.name, c.prog.chords[0].name);
  c.announce(1);
  c.frameAt(7300);
  assert.equal(c.st.cur?.name, c.prog.chords[1].name, "the piano's next chord is the cockpit's next");
});
