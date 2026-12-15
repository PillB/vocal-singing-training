// Holding your note over a chord (s32, js/modes/chord-hold.js): the pure
// decisions the lesson takes — which note is yours each round, what each step
// plays, and how step 3 judges each voice that enters: held, pulled toward
// another chord tone, off, stopped, not heard, or "can't tell you from the
// speaker" — and what Stop may write.
//
// Every oracle comes from the lesson's written design (the numbers in the
// exercise's brief: entries 3 s apart, 0.3 s to re-tune, ±40 cents, 60 %,
// 30-cent pulls, 0.3 s locks), never from the code under test. Each positive
// case has a nearby negative control that must come out the other way: a
// drift toward the voice that entered against the same drift away from it, a
// 0.25 s lock against a 0.35 s one, a wobble inside the re-tuning time against
// one after it, a sub-harmonic of two tones against a real slide, the same
// slide with headphones against the same slide through a speaker.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/chord-hold.js"), ctx);
  return win.VTClassLogic.chordHold;
}
const CH = load();
/** A value from the page's realm as a plain one here (deepStrictEqual compares prototypes). */
const plain = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));

/* —— The design, written down here on its own (not read from the code) —— */

const C3 = 48;
const E3 = 52;
const G3 = 55;
/** Step 3: the starting note 0–1.2 s, your note alone until the first voice enters at 3.2 s, the second at 6.2 s, the end at 9.2 s. */
const E1 = 3.2;
const E2 = 6.2;
const END = 9.2;

const FPS = 100;
/** Samples { t, midi } at 100 frames a second from `from` to `to` s; `fn(t)` is the pitch (MIDI) or null. */
function trace(fn, from = 0, to = END + 0.3) {
  const out = [];
  for (let i = Math.round(from * FPS); i <= Math.round(to * FPS); i++) {
    const t = i / FPS;
    out.push({ t, midi: fn(t) });
  }
  return out;
}
/** A held note with a singer's vibrato (±`c` cents at 5.5 Hz). */
const vib = (m, t, c = 25) => m + (c / 100) * Math.sin(2 * Math.PI * 5.5 * t);
/** The singer starts inside the starting note and sings to the end. */
const sung = (t) => t >= 0.6 && t <= END + 0.05;

function judge(round, fn, on = false) {
  const ch = CH.chordFor(round, 0);
  return CH.judgeRound(trace((t) => (sung(t) ? fn(t, ch) : null)), ch, CH.soloPlan(ch), on);
}
const outcomes = (res) => plain(res.entries.map((e) => e.outcome));

/* —— The chord, the schedule —— */

test("the chord turns each round: your note is the root, the third, then the fifth; the others enter in the class's order", () => {
  const want = [
    [C3, [E3, G3], "root"],
    [E3, [C3, G3], "third"],
    [G3, [C3, E3], "fifth"],
    [C3, [E3, G3], "root"]
  ];
  want.forEach(([mine, others, role], r) => {
    const ch = CH.chordFor(r, 0);
    assert.equal(ch.mine, mine, `round ${r}`);
    assert.deepEqual(plain(ch.others), others, `round ${r} entries`);
    assert.equal(ch.role, role);
  });
  // The learner's octave moves the whole chord by whole octaves
  assert.deepEqual(plain(CH.chordFor(1, 1).tones), [60, 64, 67]);
  assert.equal(CH.chordFor(2, -1).mine, 43);
  // Malformed input: the root round, C3
  assert.equal(CH.chordFor(Number.NaN, "x").mine, C3);
  assert.equal(CH.chordFor(-1, 0).mine, G3, "round -1 is the fifth's, not undefined");
});

test("steps 1 and 2: your note alone for 2 s, a voice every 3 s, everything ending together at 8 s", () => {
  for (let r = 0; r < 3; r++) {
    const ch = CH.chordFor(r, 0);
    for (const kind of ["listen", "together"]) {
      const d = CH.demoEvents(ch, kind);
      const ends = d.events.map((e) => +(e.at + e.dur).toFixed(6));
      assert.deepEqual(plain([...new Set(ends)]), [8], `${kind}: every tone ends at 8 s`);
      const mine = d.events.filter((e) => e.midi === ch.mine);
      assert.equal(mine.length, 1);
      assert.equal(mine[0].at, 0);
      const others = d.events.filter((e) => e.midi !== ch.mine);
      assert.deepEqual(plain(others.map((e) => [e.midi, e.at])), [[ch.others[0], 2], [ch.others[1], 5]]);
      others.forEach((e) => assert.equal(e.kind, "piano"));
    }
    // Listen: the demo voice is "you", the piano is "the others"; together: the piano doubles your note at 0.5
    assert.equal(CH.demoEvents(ch, "listen").events[0].kind, "voice");
    const dbl = CH.demoEvents(ch, "together").events[0];
    assert.equal(dbl.kind, "piano");
    assert.equal(dbl.vel, 0.5);
  }
});

test("step 3: the starting note for 1.2 s, then only the other voices — your note never sounds again", () => {
  for (let r = 0; r < 3; r++) {
    const ch = CH.chordFor(r, 0);
    const p = CH.soloPlan(ch);
    const mine = p.events.filter((e) => e.midi === ch.mine);
    assert.deepEqual(plain(mine.map((e) => [e.at, e.dur])), [[0, 1.2]], `round ${r}: your note only as the starting note`);
    const others = p.events.filter((e) => e.midi !== ch.mine);
    assert.deepEqual(plain(others.map((e) => [e.midi, e.at, +(e.at + e.dur).toFixed(6)])), [[ch.others[0], E1, END], [ch.others[1], E2, END]]);
    // The layers are no louder than a voice: below the step-2 doubling
    others.forEach((e) => assert.ok(e.vel <= 0.35, `layer at ${e.vel}`));
    // Each window opens 0.3 s after its voice enters and runs to the next event
    assert.deepEqual(plain(p.windows.map((w) => w.map((x) => +x.toFixed(6)))), [[3.5, 6.2], [6.5, 9.2]]);
    assert.deepEqual(plain(p.base.map((x) => +x.toFixed(6))), [1.5, E1]);
  }
});

/* —— Held, pulled, off —— */

test("a learner who holds the note with vibrato through both entries: both held, in every round", () => {
  for (let r = 0; r < 3; r++) {
    const res = judge(r, (t, ch) => vib(ch.mine, t));
    assert.deepEqual(outcomes(res), ["held", "held"], `round ${r}`);
    res.entries.forEach((e) => assert.ok(Math.abs(e.cents) <= 5 && Math.abs(e.drift) <= 5));
  }
});

test("control: a learner who slides onto each voice as it enters is pulled toward that voice, never held", () => {
  for (let r = 0; r < 3; r++) {
    const res = judge(r, (t, ch) => vib(t < E1 + 0.45 ? ch.mine : t < E2 + 0.45 ? ch.others[0] : ch.others[1], t));
    const ch = CH.chordFor(r, 0);
    assert.deepEqual(outcomes(res), ["pulled", "pulled"], `round ${r}`);
    assert.deepEqual(plain(res.entries.map((e) => e.toward)), [...ch.others]);
  }
});

test("an octave up or down is still your note (held); sliding there onto another chord tone is still a pull", () => {
  assert.deepEqual(outcomes(judge(0, (t) => vib(C3 + 12, t))), ["held", "held"]);
  assert.deepEqual(outcomes(judge(1, (t) => vib(E3 - 12, t))), ["held", "held"]);
  // Up an octave, then onto E4 and G4: pulled, in the singer's own octave
  const up = judge(0, (t) => vib(t < E1 + 0.45 ? C3 + 12 : t < E2 + 0.45 ? E3 + 12 : G3 + 12, t));
  assert.deepEqual(outcomes(up), ["pulled", "pulled"]);
});

test("drift: 35 cents toward the voice that entered is a pull; the same 35 cents away from it is not", () => {
  // Root round: E3 and G3 enter above C3
  const toward = judge(0, (t) => vib(t < E1 + 0.1 ? C3 : C3 + 0.35, t));
  assert.deepEqual(outcomes(toward), ["pulled", "pulled"]);
  assert.equal(toward.entries[0].how, "shift");
  assert.ok(Math.abs(toward.entries[0].drift - 35) <= 5, `drift ${toward.entries[0].drift}`);
  const away = judge(0, (t) => vib(t < E1 + 0.1 ? C3 : C3 - 0.35, t));
  assert.deepEqual(outcomes(away), ["held", "held"], "drifting away from the voice, still within ±40 cents");
  // Fifth round: C3 and E3 enter below G3, so down is toward them
  assert.deepEqual(outcomes(judge(2, (t) => vib(t < E1 + 0.1 ? G3 : G3 - 0.35, t))), ["pulled", "pulled"]);
  // A small drift (25 cents) toward it is not a pull
  assert.deepEqual(outcomes(judge(0, (t) => vib(t < E1 + 0.1 ? C3 : C3 + 0.25, t))), ["held", "held"]);
});

test("tuning onto your note as the chord fills in is not a pull; moving off it toward the voice is", () => {
  // Root round, E3 enters above. 35 cents flat before, on the note after: a correction, not a pull
  const fix = judge(0, (t) => vib(t < E1 + 0.1 ? C3 - 0.35 : C3, t));
  assert.deepEqual(outcomes(fix), ["held", "held"]);
  assert.ok(fix.entries.every((e) => Math.abs(e.drift - 35) <= 5), "it did move 35 cents toward the voice");
  // Crossing the note: from 20 flat to 15 sharp ends closer to the note than it began
  assert.deepEqual(outcomes(judge(0, (t) => vib(t < E1 + 0.1 ? C3 - 0.2 : C3 + 0.15, t))), ["held", "held"]);
  // Controls: the same 35-cent move starting on the note, or from 10 sharp, ends off it toward the voice
  assert.deepEqual(outcomes(judge(0, (t) => vib(t < E1 + 0.1 ? C3 : C3 + 0.35, t))), ["pulled", "pulled"]);
  assert.deepEqual(outcomes(judge(0, (t) => vib(t < E1 + 0.1 ? C3 + 0.1 : C3 + 0.45, t))), ["pulled", "pulled"]);
  // Fifth round, the voices enter below: 35 sharp, then on G3, is a correction too
  assert.deepEqual(outcomes(judge(2, (t) => vib(t < E1 + 0.1 ? G3 + 0.35 : G3, t))), ["held", "held"]);
});

test("a lock needs 0.3 s on another chord tone: a 50-cent blip and a 0.25 s touch are not pulls, 0.35 s is", () => {
  const at = (from, len, m) => (t) => (t >= from && t < from + len ? m : vib(C3, t));
  // A 50-cent blip for 0.1 s in the middle of the first window
  assert.deepEqual(outcomes(judge(0, at(4.5, 0.1, C3 + 0.5))), ["held", "held"]);
  assert.deepEqual(outcomes(judge(0, at(4.5, 0.25, E3))), ["held", "held"]);
  const long = judge(0, at(4.5, 0.35, E3));
  assert.deepEqual(outcomes(long), ["pulled", "held"]);
  assert.equal(long.entries[0].how, "lock");
  assert.equal(long.entries[0].toward, E3);
});

test("the first 0.3 s after a voice enters is re-tuning time: a reflex there is not a pull, the same reflex later is", () => {
  // 0.35 s on E3 starting the moment it enters: only 0.05 s of it falls in the window
  assert.deepEqual(outcomes(judge(0, (t) => (t >= E1 && t < E1 + 0.35 ? E3 : vib(C3, t)))), ["held", "held"]);
  // The same 0.35 s, one second after it entered
  assert.deepEqual(outcomes(judge(0, (t) => (t >= E1 + 1 && t < E1 + 1.35 ? E3 : vib(C3, t)))), ["pulled", "held"]);
});

test("a wide vibrato centred on the note is held: the pitch heard is its centre, not each frame", () => {
  // ±60 cents at 5.5 Hz: frame by frame only about half the frames sit within ±40 cents
  assert.deepEqual(outcomes(judge(0, (t) => vib(C3, t, 60))), ["held", "held"]);
  assert.deepEqual(outcomes(judge(2, (t) => vib(G3, t, 60))), ["held", "held"]);
  // Control: the same vibrato centred 60 cents flat is off
  assert.deepEqual(outcomes(judge(0, (t) => vib(C3 - 0.6, t, 60))), ["off", "off"]);
});

test("in tune means within ±40 cents for 60 % of the window: a just third (−14 cents) is held, −55 cents is off", () => {
  assert.deepEqual(outcomes(judge(1, (t) => vib(E3 - 0.14, t, 15))), ["held", "held"], "a just-tuned third");
  const flat = judge(0, (t) => vib(C3 - 0.55, t, 10));
  assert.deepEqual(outcomes(flat), ["off", "off"]);
  assert.ok(flat.entries.every((e) => e.cents <= -45), "the facts report how flat");
});

test("60 % of the window in tune is held; 50 % is not", () => {
  const part = (share) => (t, ch) => {
    const w = t < E2 ? [E1 + 0.3, E2] : [E2 + 0.3, END];
    return t >= w[0] + share * (w[1] - w[0]) ? ch.mine - 0.8 : vib(ch.mine, t, 10);
  };
  assert.deepEqual(outcomes(judge(0, part(0.7))), ["held", "held"]);
  assert.deepEqual(outcomes(judge(0, part(0.5))), ["off", "off"]);
});

/* —— Octave slips and the two-tone mixture —— */

test("an octave slip or a sub-harmonic of two tones is never read as a pull", () => {
  // Fifth round (G3): bursts read as C2, the common sub-harmonic of C3 and G3. Folded, C2 is
  // a chord tone (C); unfolded it is 19 semitones down — outside a fifth, so not a pull
  const sub = judge(2, (t) => ((t > 4 && t < 4.5) || (t > 7.2 && t < 7.7) ? 36 : vib(G3, t)));
  assert.deepEqual(outcomes(sub), ["held", "held"]);
  // C3 reading an octave low for half a second: the same pitch class, in tune
  assert.deepEqual(outcomes(judge(0, (t) => (t > 4 && t < 4.5 ? C3 - 12 : vib(C3, t)))), ["held", "held"]);
  // Control: a real slide of the same length onto C (C3, a fifth below G3) is a pull
  assert.deepEqual(outcomes(judge(2, (t) => (t > 4 && t < 4.5 ? C3 : vib(G3, t)))), ["pulled", "held"]);
});

/* —— The speaker —— */

test("the step-1 probe: too few frames or 15 % heard → frames may be the speaker; under 15 % → every frame is yours", () => {
  assert.equal(CH.probeState(undefined), "unknown");
  assert.equal(CH.probeState({ frames: 19, heard: 0 }), "unknown");
  assert.equal(CH.probeState({ frames: 400, heard: 60 }), "heard");
  assert.equal(CH.probeState({ frames: 400, heard: 56 }), "clear");
  assert.equal(CH.probeState({ frames: 400, heard: 0 }), "clear");
  assert.equal(CH.bleedOn(undefined), true);
  assert.equal(CH.bleedOn({ frames: 400, heard: 300 }), true);
  assert.equal(CH.bleedOn({ frames: 400, heard: 0 }), false);
});

test("a frame may be the speaker only while a piano tone sounds and it sits off your note's pitch class", () => {
  assert.equal(CH.maySpeaker(E3, C3, []), false, "nothing sounding: the frame is yours");
  assert.equal(CH.maySpeaker(E3, C3, [E3]), true, "on the sounding piano tone");
  assert.equal(CH.maySpeaker(51, C3, [E3]), true, "between your note and the piano's");
  assert.equal(CH.maySpeaker(null, C3, [E3]), true, "no pitch while the piano sounds");
  assert.equal(CH.maySpeaker(C3 + 0.5, C3, [E3]), false, "your note, 50 cents sharp");
  assert.equal(CH.maySpeaker(C3 - 12, C3, [E3]), false, "your note an octave low");
  // What sounds when: the starting note, then each voice from its entry to the end (with the bleed's tail)
  const ch = CH.chordFor(0, 0);
  const p = CH.soloPlan(ch);
  assert.deepEqual(plain(CH.soundingAt(p, ch, 0.5)), [C3]);
  assert.deepEqual(plain(CH.soundingAt(p, ch, 2.5)), []);
  assert.deepEqual(plain(CH.soundingAt(p, ch, 4)), [E3]);
  assert.deepEqual(plain(CH.soundingAt(p, ch, 7)), [E3, G3]);
});

test("with headphones a slide onto the entering voice is 'pulled'; through a speaker the same frames count neither way", () => {
  const slide = (t, ch) => vib(t < E1 + 0.45 ? ch.mine : t < E2 + 0.45 ? ch.others[0] : ch.others[1], t);
  // The step-1 probe decides which: it heard nothing of the demo (headphones), or a fifth of it (a speaker)
  assert.deepEqual(outcomes(judge(0, slide, CH.bleedOn({ frames: 400, heard: 0 }))), ["pulled", "pulled"]);
  const spk = judge(0, slide, CH.bleedOn({ frames: 400, heard: 80 }));
  assert.deepEqual(outcomes(spk), ["bleed", "bleed"]);
  assert.ok(spk.entries.every((e) => e.excluded > 0.4));
});

test("through a speaker, a held note the detector reads between the two tones (a mixture) is not a pull: it counts neither way", () => {
  // Observed in the browser: C3 sung under the piano's E3 reads as D♯3 (51) and, under the chord, as no pitch
  const mixture = (t) => (t < E1 ? vib(C3, t) : t < E2 ? 51 : null);
  assert.deepEqual(outcomes(judge(0, mixture, true)), ["bleed", "bleed"]);
  // Control: with the probe clear those frames are the learner's, who did sing D♯3, then stopped
  assert.deepEqual(outcomes(judge(0, mixture, false)), ["pulled", "stopped"]);
});

test("through a speaker, a voice that stays on its note for most of the window is still held", () => {
  // The detector flips to the piano's tone for 0.2 s in every 0.8 s (a quarter of the window); the rest is your note
  const flips = (t) => t >= E1 && t % 0.8 < 0.2;
  const res = judge(0, (t) => (flips(t) ? E3 : vib(C3, t)), true);
  assert.deepEqual(outcomes(res), ["held", "held"]);
  res.entries.forEach((e) => assert.ok(e.excluded > 0.15 && e.excluded < 0.4, `set aside ${e.excluded}`));
  // Control: flipping for 0.4 s in every 0.8 s (half the window) is too much to tell
  const half = judge(0, (t) => (t >= E1 && t % 0.8 < 0.4 ? E3 : vib(C3, t)), true);
  assert.deepEqual(outcomes(half), ["bleed", "bleed"]);
  // A flip shorter than a vibrato cycle (one frame in four) is outvoted by the running median: your note
  const quick = judge(0, (t) => (t >= E1 && Math.round(t * 100) % 4 === 0 ? E3 : vib(C3, t)), true);
  assert.deepEqual(outcomes(quick), ["held", "held"]);
});

test("through a speaker, 0.3 s or more on another chord tone could be you or the speaker: never 'held', counts neither way", () => {
  // One second on E3 in the first window, otherwise on C3: with headphones that is a pull
  const slip = (t) => (t >= 4 && t < 5 ? E3 : vib(C3, t));
  assert.deepEqual(outcomes(judge(0, slip, false)), ["pulled", "held"]);
  // Through a speaker those frames are set aside (37 % of the window, under the 40 % limit):
  // judging only the rest would credit the pull as "held"
  const spk = judge(0, slip, true);
  assert.deepEqual(outcomes(spk), ["bleed", "held"]);
  assert.ok(spk.entries[0].excluded < 0.4, `set aside ${spk.entries[0].excluded}`);
  assert.ok(spk.entries[0].asideLockSec >= 0.9, `aside on E3 for ${spk.entries[0].asideLockSec} s`);
  // Controls: a 0.2 s reading on E3 is under the lock time (held); a stretch between the tones is not on one (held)
  assert.deepEqual(outcomes(judge(0, (t) => (t >= 4 && t < 4.2 ? E3 : vib(C3, t)), true)), ["held", "held"]);
  assert.deepEqual(outcomes(judge(0, (t) => (t >= 4 && t < 5 ? 50 : vib(C3, t)), true)), ["held", "held"]);
});

test("each step-1 listen decides the speaker afresh once it has 20 frames; until then the last full listen speaks", () => {
  const speaker = { frames: 400, heard: 300 };
  const phones = { frames: 400, heard: 0 };
  // Headphones on after the warning: the next listen is believed
  assert.equal(CH.probeState(CH.probeOf(phones, speaker)), "clear");
  // The defect this replaces: one count over the whole take would still say "heard" (300 of 800)
  assert.equal(CH.probeState({ frames: 800, heard: 300 }), "heard");
  // A listen cut short (Next after 10 frames) keeps the last full verdict, either way
  assert.equal(CH.probeState(CH.probeOf({ frames: 10, heard: 0 }, speaker)), "heard");
  assert.equal(CH.probeState(CH.probeOf({ frames: 10, heard: 10 }, phones)), "clear");
  // Nothing yet: unknown (the strict rule)
  assert.equal(CH.probeState(CH.probeOf(undefined, undefined)), "unknown");
  assert.equal(CH.probeState(CH.probeOf({ frames: 5, heard: 0 }, null)), "unknown");
});

/* —— A busy phone: few frames a second (review RV58) —— */

// The app analyses one microphone frame per animation frame, so a busy phone gives the lesson 5 frames a
// second, each standing for 0.2 s of the plan. Counting each as at most 0.1 s read a learner who sang the
// whole round as "not heard" at 5 frames a second (at half the frame phases; at 4.5 a second always). The
// oracles below are the design's verdicts (the same as at 100 frames a second), never the code's own output;
// each rate is run at 8 frame phases, since where the frames fall decides which of them land on a short stay.

/** Samples at `fps` frames a second from `phase` s on (times to the µs, so 3.5 s is 3.5); `fn(t)` is the pitch (MIDI) or null. */
function traceAt(fps, phase, fn) {
  const out = [];
  for (let j = 0; phase + j / fps <= END + 0.3; j++) {
    const t = +(phase + j / fps).toFixed(6);
    out.push({ t, midi: fn(t) });
  }
  return out;
}
function judgeAt(fps, phase, round, fn, on = false) {
  const ch = CH.chordFor(round, 0);
  return CH.judgeRound(traceAt(fps, phase, (t) => (sung(t) ? fn(t, ch) : null)), ch, CH.soloPlan(ch), on);
}
/** The distinct outcomes ("held,held", …) over 8 frame phases at `fps`. */
function outcomesAt(fps, round, fn, on = false) {
  const seen = new Set();
  for (let k = 0; k < 8; k++) seen.add(outcomes(judgeAt(fps, k / 8 / fps, round, fn, on)).join(","));
  return [...seen];
}
/**
 * 10 a second is left out on purpose: its frames sit exactly 0.1 s apart, on the edge of the ±0.1 s median,
 * so whether a neighbour counts turns on the rounding of its time (the same before and after RV58: the old
 * 0.1 s count was a 10-a-second frame's own time).
 */
// 4 a second here is frames exactly 0.25 s apart. The engine's frames at a nominal 4 a second arrive about 0.26 s apart
// (3.8 to 3.9 a second) and read "not heard": in practice the lesson needs about 4.1 frames a second delivered.
const SLOW = [4, 4.5, 5, 6, 8, 12, 16];

test("at 4 to 16 frames a second (a busy phone) a learner who holds the note is held at every frame phase, in every round", () => {
  // Precondition: these frames really stand for 0.2 s each at 5 a second (the old count gave them 0.1 s)
  const five = traceAt(5, 0, () => C3);
  assert.ok(five.length < 50 && Math.abs(five[1].t - five[0].t - 0.2) < 1e-9);
  for (const fps of SLOW) {
    for (let r = 0; r < 3; r++) {
      assert.deepEqual(outcomesAt(fps, r, (t, ch) => vib(ch.mine, t)), ["held,held"], `${fps} fps, round ${r}, 25-cent vibrato`);
      assert.deepEqual(outcomesAt(fps, r, (t, ch) => vib(ch.mine, t, 10)), ["held,held"], `${fps} fps, round ${r}, 10-cent vibrato`);
    }
    // Tuning onto the note as the chord fills in is still a correction, not a pull
    assert.deepEqual(outcomesAt(fps, 0, (t) => vib(t < E1 + 0.1 ? C3 - 0.35 : C3, t)), ["held,held"], `${fps} fps, flat then on the note`);
  }
});

test("control: at 4 to 16 frames a second each wrong singer keeps the verdict it gets at 100 a second, at every frame phase", () => {
  const slide = (t, ch) => vib(t < E1 + 0.45 ? ch.mine : t < E2 + 0.45 ? ch.others[0] : ch.others[1], t);
  const wrong = [
    ["slides onto each voice", 0, slide, false, "pulled,pulled"],
    ["slides onto each voice (the fifth's round)", 2, slide, false, "pulled,pulled"],
    ["drifts 35 cents toward the voice (a straight tone)", 0, (t) => (t < E1 + 0.1 ? C3 : C3 + 0.35), false, "pulled,pulled"],
    ["0.5 s on E3 in the first window", 0, (t) => (t >= 4.5 && t < 5 ? E3 : vib(C3, t)), false, "pulled,held"],
    ["55 cents flat", 0, (t) => vib(C3 - 0.55, t, 10), false, "off,off"],
    ["a wide vibrato centred 60 cents flat", 0, (t) => vib(C3 - 0.6, t, 60), false, "off,off"],
    ["stops when the voice enters", 0, (t) => (t < E1 + 0.2 ? vib(C3, t) : null), false, "stopped,stopped"],
    ["never sings", 0, () => null, false, "silent,silent"],
    // Through a speaker: the same rules, in the same seconds
    ["slides onto each voice, through a speaker", 0, slide, true, "bleed,bleed"],
    ["a mixture read between the tones, through a speaker", 0, (t) => (t < E1 ? vib(C3, t) : t < E2 ? 51 : null), true, "bleed,bleed"],
    ["a second on E3, through a speaker", 0, (t) => (t >= 4 && t < 5 ? E3 : vib(C3, t)), true, "bleed,held"],
    // 0.5 s: two or three frames at 4 to 6 a second, which the old 0.1 s a frame timed as 0.2 or 0.3 s
    ["0.5 s on E3, through a speaker", 0, (t) => (t >= 4.5 && t < 5 ? E3 : vib(C3, t)), true, "bleed,held"]
  ];
  for (const [name, round, fn, on, want] of wrong) {
    assert.deepEqual(outcomes(judge(round, fn, on)).join(","), want, `100 fps: ${name}`);
    for (const fps of SLOW) assert.deepEqual(outcomesAt(fps, round, fn, on), [want], `${fps} fps: ${name}`);
  }
  // A correct singer through a speaker is still held, and 0.2 s read on the piano's tone (one frame) is not a lock
  for (const fps of SLOW) assert.deepEqual(outcomesAt(fps, 0, (t) => vib(C3, t), true), ["held,held"], `${fps} fps, a held note through a speaker`);
  assert.deepEqual(outcomesAt(5, 0, (t) => (t >= 4 && t < 4.2 ? E3 : vib(C3, t)), true), ["held,held"], "5 fps, one frame on the piano's tone");
});

test("a slow phone times a stay in wall seconds: at 5 frames a second two frames on another chord tone are a lock, one frame is not", () => {
  // Frames every 0.2 s on C3 with vibrato; `on` lists the frame times (s) that read E3
  const ch = CH.chordFor(0, 0);
  const at5 = (on) => traceAt(5, 0.1, (t) => (!sung(t) ? null : on.some((x) => Math.abs(t - x) < 1e-6) ? E3 : vib(C3, t)));
  const run = (on) => CH.judgeRound(at5(on), ch, CH.soloPlan(ch), false);
  // Two frames 0.2 s apart on E3: the singer was there between 0.2 and 0.6 s, 0.4 s as the frames count it
  const two = run([4.5, 4.7]);
  assert.deepEqual(outcomes(two), ["pulled", "held"], "the old count, 0.1 s a frame, timed these two frames as 0.2 s: no lock");
  assert.equal(two.entries[0].how, "lock");
  assert.equal(two.entries[0].toward, E3);
  assert.ok(Math.abs(two.entries[0].lockSec - 0.4) < 1e-6, `lock ${two.entries[0].lockSec} s`);
  // One frame (a detector glitch, a piano bleed) never decides: 0.2 s, under the 0.3 s of a lock
  assert.deepEqual(outcomes(run([4.5])), ["held", "held"]);
  // Nor one frame after a stall, though it stands for the kit's most, 0.25 s: drop the frames before it
  const stalled = at5([4.7]).filter((s) => !(s.t > 4.3 && s.t < 4.69));
  assert.ok(stalled.some((s, i) => i > 0 && Math.abs(s.t - 4.7) < 1e-6 && s.t - stalled[i - 1].t > 0.3), "precondition: E3 is read right after a stall");
  assert.deepEqual(outcomes(CH.judgeRound(stalled, ch, CH.soloPlan(ch), false)), ["held", "held"]);
});

test("a pull read from the window's median needs two frames: one frame near the entering voice, the rest an octave up, is not a pull", () => {
  // At 5 frames a second the ±0.1 s median has no neighbour, so a glitch frame stays as it was read. The singer
  // holds C3, then sings C4 (its note, an octave up) through the first entry; frames at C4 are outside the reach
  // of a pull, so a frame read on E3 would be the window's whole median
  const ch = CH.chordFor(0, 0);
  const glitch = (at) => traceAt(5, 0.1, (t) => {
    if (!sung(t)) return null;
    if (at.some((x) => Math.abs(t - x) < 1e-6)) return E3;
    return t >= E1 && t < E2 ? C3 + 12 : C3;
  });
  const one = CH.judgeRound(glitch([4.5]), ch, CH.soloPlan(ch), false);
  assert.deepEqual(outcomes(one), ["held", "held"], "one frame on E3 read as a 400-cent pull");
  assert.equal(one.entries[0].toward, null);
  // Two such frames, apart (no lock), are the least a median may rest on: they read as a shift toward E3
  const two = CH.judgeRound(glitch([4.5, 5.3]), ch, CH.soloPlan(ch), false);
  assert.deepEqual(outcomes(two), ["pulled", "held"]);
  assert.equal(two.entries[0].how, "shift");
});

test("under 4 frames a second the frames cannot time a 0.3 s lock: every entry is 'not heard', never 'held'; at 4.5 a second they are judged", () => {
  const hold = (t, ch) => vib(ch.mine, t);
  const lock = (t) => (t >= 4.5 && t < 5 ? E3 : vib(C3, t));
  for (const fps of [2, 2.5, 3, 3.5, 3.9]) {
    assert.deepEqual(outcomesAt(fps, 0, hold), ["silent,silent"], `${fps} fps, a held note`);
    // The wrong behaviour this replaces: judged at 3.5 a second (gaps of 0.29 s, each shorter than a lock, so every
    // frame counts as watched), this 0.5 s lock read "held" at 2 of 8 frame phases, at 3.9 a second at 1 of 8. Under
    // 3.33 a second each gap is a lock long and watches nothing
    assert.deepEqual(outcomesAt(fps, 0, lock), ["silent,silent"], `${fps} fps, 0.5 s on E3`);
  }
  // The same frame delivered twice (an audio clock that did not move) is one look, not two: still under 4 a second.
  // At 3.5 a second each gap (0.29 s) is shorter than a lock, so only the frame rate can tell (at 3 a second the
  // 0.33 s gaps already watch nothing); counted twice, the frames passed as 7 a second and this lock read "held"
  const twice = (k) => traceAt(3.5, k / 24, (t) => (sung(t) ? lock(t) : null)).flatMap((s) => [s, { ...s }]);
  for (let k = 0; k < 8; k++) assert.deepEqual(outcomes(CH.judgeRound(twice(k), CH.chordFor(0, 0), CH.soloPlan(CH.chordFor(0, 0)), false)), ["silent", "silent"], `3.5 fps, each frame twice, phase ${k}`);
  // Nothing measured: Stop writes nothing, and the round says the device could not follow (not "use headphones",
  // and not "I didn't hear you: sing your note" to a learner who sang it)
  const res = judgeAt(3, 0, 0, hold);
  assert.deepEqual(plain(CH.roundCounts(res)), { held: 0, measured: 0 });
  assert.deepEqual(plain(res.entries.map((e) => e.device)), [true, true]);
  assert.equal(CH.abstainWhy(res, "clear"), "frames");
  // Control: a learner who never sings on a phone fast enough to follow is not heard, and the device is not blamed
  const quiet = judgeAt(5, 0, 0, () => null);
  assert.deepEqual(outcomes(quiet), ["silent", "silent"]);
  assert.deepEqual(plain(quiet.entries.map((e) => e.device)), [false, false]);
  assert.equal(CH.abstainWhy(quiet, "clear"), "silent");
  // Control: just above, the same singers are judged
  assert.deepEqual(outcomesAt(4.5, 0, hold), ["held,held"]);
  assert.deepEqual(outcomesAt(4.5, 0, lock), ["pulled,held"]);
});

test("a phone that paces its frames unevenly (150 ms, then 280 ms: 4.65 a second) is judged as an even one at that rate", () => {
  // Gaps over 0.25 s half the time, but a 0.3 s stay still spans one of each pair: the window's rate decides, not one gap
  const uneven = (phase, fn) => {
    const out = [];
    for (let t = phase, j = 0; t <= END + 0.3; t = +(t + (j++ % 2 ? 0.28 : 0.15)).toFixed(6)) out.push({ t, midi: fn(t) });
    return out;
  };
  const ch = CH.chordFor(0, 0);
  const run = (phase, fn) => outcomes(CH.judgeRound(uneven(phase, (t) => (sung(t) ? fn(t) : null)), ch, CH.soloPlan(ch), false)).join(",");
  const lens = uneven(0, () => C3).slice(1).map((s, i, a) => +(s.t - (i ? a[i - 1].t : 0)).toFixed(2));
  assert.ok(lens.includes(0.28) && lens.includes(0.15), "precondition: the gaps alternate");
  const slide = (t) => vib(t < E1 + 0.45 ? C3 : t < E2 + 0.45 ? E3 : G3, t);
  for (const phase of [0, 0.05, 0.1, 0.2, 0.3, 0.4]) {
    assert.equal(run(phase, (t) => vib(C3, t)), "held,held", `phase ${phase}: a held note`);
    assert.equal(run(phase, slide), "pulled,pulled", `phase ${phase}: a slide`);
  }
});

test("a tab that stops drawing part-way through a window: under half the window watched is not heard; the frame time before the window opened is not the window's", () => {
  // Frames every 0.2 s on the note (one lands on the window's opening at 3.5 s), none from `stop` to 6.5 s
  const ch = CH.chordFor(0, 0);
  const frozen = (stop) => traceAt(5, 0.1, (t) => (sung(t) ? vib(C3, t) : null)).filter((s) => s.t <= stop + 1e-6 || s.t >= 6.5 - 1e-6);
  // Frames 3.5 … 4.7 s: they watched 3.5–4.7 s, 1.2 s of the window's 2.7 s, under half. Counting the 0.2 s before
  // 3.5 s that the first of them stands for makes it 1.4 s, over half
  assert.deepEqual(outcomes(CH.judgeRound(frozen(4.7), ch, CH.soloPlan(ch), false)), ["silent", "held"]);
  // Control: frames to 4.9 s watched 1.4 s of the window, and the frames after the stall the whole second window
  assert.deepEqual(outcomes(CH.judgeRound(frozen(4.9), ch, CH.soloPlan(ch), false)), ["held", "held"]);
});

/** A take at the given frame times (s); `fn(t, ch)` is the pitch (MIDI) or null while the learner sings. */
function judgeTimes(times, round, fn, on = false) {
  const ch = CH.chordFor(round, 0);
  return CH.judgeRound(times.map((t) => ({ t, midi: sung(t) ? fn(t, ch) : null })), ch, CH.soloPlan(ch), on);
}
/** 60 frames a second from `phase`, keeping only the frames `keep(t)` lets through (a page that stalls). */
function at60(keep, phase = 0) {
  const out = [];
  for (let j = 0; phase + j / 60 <= END + 0.3; j++) {
    const t = +(phase + j / 60).toFixed(6);
    if (keep(t)) out.push(t);
  }
  return out;
}

test("after a stall a stay is timed both ways: 83 ms read on E3 right after a 0.5 s stall is a lock only with the stall's time, so it is 'not heard', neither a pull nor 'held'; a real lock after it is a pull", () => {
  // 60 frames a second, none from 4.5 to 5.0 s (the page stalled for 0.5 s), then `len` s on E3 from 5.0 s, then C3 again.
  // The first frame on E3 stands for the 0.25 s before it, which nobody watched: the singer may have left C3 at its very end
  const stalled = at60((t) => !(t > 4.5 && t < 5.0));
  const steady = at60(() => true);
  const blip = (len) => (t) => (t >= 5.0 && t < 5.0 + len ? E3 : vib(C3, t));
  const gapBefore = stalled[stalled.indexOf(5) - 1];
  assert.ok(5 - gapBefore > 0.45, "precondition: E3 is read right after a 0.5 s stall");
  // Six frames (83 ms) on E3: the old count added the stall's 0.25 s to them and read a 0.33 s lock, "pulled". The
  // singer may have left C3 at the stall's very end (83 ms, no lock) or 0.25 s before it (a lock): the frames cannot
  // tell, so the entry is "not heard" and the device says so; "held" would credit a lock nobody saw as a hold
  const short = judgeTimes(stalled, 0, blip(0.09));
  assert.deepEqual(outcomes(short), ["silent", "held"]);
  assert.ok(short.entries[0].lockSec < 0.15, `lock ${short.entries[0].lockSec} s at the least`);
  assert.ok(short.entries[0].lockHiSec >= 0.3, `lock ${short.entries[0].lockHiSec} s at the most`);
  assert.equal(short.entries[0].device, true);
  // Control: the same six frames with no stall before them are no lock either way: held
  assert.deepEqual(outcomes(judgeTimes(steady, 0, blip(0.09))), ["held", "held"]);
  // Control: 0.4 s on E3 after the stall is a lock, as it is at a steady 60 a second
  const real = judgeTimes(stalled, 0, blip(0.4));
  assert.deepEqual(outcomes(real), ["pulled", "held"]);
  assert.equal(real.entries[0].how, "lock");
  assert.deepEqual(outcomes(judgeTimes(steady, 0, blip(0.4))), ["pulled", "held"]);
  // A stay that spans the stall (E3 seen before and after it) keeps the stall's time: both ends were on the tone
  const across = judgeTimes(stalled, 0, (t) => (t >= 4.45 && t < 5.1 ? E3 : vib(C3, t)));
  assert.deepEqual(outcomes(across), ["pulled", "held"]);
  // Through a speaker the set-aside run keeps the stall's time: 117 ms on the piano's E3 after the stall may be you on
  // E3 for 0.37 s or the speaker, so it is "can't tell you from the speaker" (counted neither way), never "held"
  const spk = judgeTimes(stalled, 0, blip(0.12), true);
  assert.deepEqual(outcomes(spk), ["bleed", "held"]);
  assert.ok(spk.entries[0].asideLockSec >= 0.3, `aside ${spk.entries[0].asideLockSec} s`);
  // Controls: the same 117 ms with no stall before it is no run (a held note is held); 0.5 s there is set aside
  assert.deepEqual(outcomes(judgeTimes(steady, 0, blip(0.12), true)), ["held", "held"]);
  assert.deepEqual(outcomes(judgeTimes(stalled, 0, blip(0.5), true)), ["bleed", "held"], "control: 0.5 s there is still set aside");
  // At a steady rate a stay's first frame keeps its whole time: at 5 a second two frames are 0.4 s (see the test above)
  assert.ok(Math.abs(judgeAt(5, 0.1, 0, (t) => (t > 4.45 && t < 4.75 ? E3 : vib(C3, t))).entries[0].lockSec - 0.4) < 1e-6);
});

test("a stall is never credited as 'held': a 0.4 s stay on E3 that a 0.1 s long task at 60 a second cuts into, through phones or a speaker, and frames in pairs 17 ms apart", () => {
  // 60 frames a second, none from 4.6 to 4.7 s (one 0.1 s long task); E3 from 4.558 s for 0.4 s. The frames on E3
  // before the stall lose their right-hand neighbours to the median, so the stay's first frame is the one after it:
  // capped at 1.5 frames (25 ms of its 117), the stay timed 0.26–0.29 s and a wrong singer read "held"
  const ph = [0, 1, 2, 3].map((k) => k / 240);
  const lockAt = (s, len) => (t) => (t >= s && t < s + len ? E3 : vib(C3, t));
  for (const p of ph) {
    const times = at60((t) => !(t > 4.6 && t < 4.7), p);
    assert.deepEqual(outcomes(judgeTimes(at60(() => true, p), 0, lockAt(4.558, 0.4))), ["pulled", "held"], "control: steady 60 a second");
    assert.notEqual(outcomes(judgeTimes(times, 0, lockAt(4.558, 0.4)))[0], "held", `phones, phase ${p}`);
    assert.notEqual(outcomes(judgeTimes(times, 0, lockAt(4.558, 0.4), true))[0], "held", `speaker, phase ${p}`);
    // Control: a held note across the same stall is held
    assert.deepEqual(outcomes(judgeTimes(times, 0, (t) => vib(C3, t))), ["held", "held"]);
  }
  // Frames in pairs (17 ms, then 280 ms): 6.7 a second, but 3.4 looks a second, under the 4 a second a lock needs
  const pairs = (k) => {
    const times = [];
    for (let t = (k / 12) * 0.297, j = 0; t <= END + 0.3; t = +(t + (j++ % 2 ? 0.28 : 1 / 60)).toFixed(6)) times.push(t);
    return times;
  };
  for (let k = 0; k < 12; k++) {
    const res = judgeTimes(pairs(k), 0, lockAt(4.5, 0.5));
    assert.notEqual(outcomes(res)[0], "held", `pairs, phase ${k}`);
    assert.deepEqual(outcomes(judgeTimes(pairs(k), 0, (t) => vib(C3, t))), ["silent", "silent"], `pairs, phase ${k}: too few looks for anyone`);
  }
  // Control: frames 50 ms apart are separate looks (20 a second): a held note is held, the lock is a pull
  const at20 = at60((t) => Math.round(t * 60) % 3 === 0);
  assert.deepEqual(outcomes(judgeTimes(at20, 0, (t) => vib(C3, t))), ["held", "held"]);
  assert.deepEqual(outcomes(judgeTimes(at20, 0, lockAt(4.5, 0.5))), ["pulled", "held"]);
});

test("a stay's first frame after one dropped frame adds 1.5 of the window's median frame gaps toward a pull (half the two-frame gap, plus half a frame); counted whole it adds both", () => {
  // 25 frames a second (0.04 s; the ±0.1 s median holds two frames each side, off the frame grid), a straight C3 and
  // E3 from 4.4 s. The frame at 4.36 s is dropped, and four more elsewhere in the window: its mean gap is then 0.043 s,
  // its median still 0.04 s
  const drops = [3.8, 4.36, 5.2, 5.6, 5.9];
  const ch = CH.chordFor(0, 0);
  const run = (lockEnd, gone) => {
    const frames = traceAt(25, 0, (t) => (sung(t) ? (t >= 4.4 - 1e-9 && t < lockEnd ? E3 : C3) : null)).filter((s) => !gone.some((x) => Math.abs(s.t - x) < 1e-6));
    return CH.judgeRound(frames, ch, CH.soloPlan(ch), false).entries[0];
  };
  // Eight frames on E3 (4.40 … 4.68 s) after a gap of 0.08 s: the first adds 1.5 × 0.04 s at the least and 0.08 s at
  // the most, the seven after it 0.04 s each
  const one = run(4.69, drops);
  assert.ok(Math.abs(one.lockSec - (0.06 + 7 * 0.04)) < 1e-6, `lock ${one.lockSec} s at the least`);
  assert.ok(Math.abs(one.lockHiSec - (0.08 + 7 * 0.04)) < 1e-6, `lock ${one.lockHiSec} s at the most`);
  assert.equal(one.outcome, "pulled");
  // Two frames dropped (a 0.12 s gap) and six frames on E3: 0.26 s at the least, 0.32 s at the most: may be a lock
  const two = run(4.61, drops.concat([4.32]));
  assert.ok(Math.abs(two.lockSec - (0.06 + 5 * 0.04)) < 1e-6, `lock ${two.lockSec} s at the least`);
  assert.ok(Math.abs(two.lockHiSec - (0.12 + 5 * 0.04)) < 1e-6, `lock ${two.lockHiSec} s at the most`);
  assert.equal(two.outcome, "silent");
  // Control: the same six frames after one dropped frame are 0.26 and 0.28 s: no lock either way, held
  const six = run(4.61, drops);
  assert.ok(six.lockHiSec < 0.3);
  assert.equal(six.outcome, "held");
});

test("a page that draws in bursts between stalls is watched only in its bursts: 0.2 s at 60 a second, then 0.45 s of nothing, is not heard, never 'held' over a lock", () => {
  // 18.5 frames a second on average (the mean gap, 0.054 s, is far under 0.25 s), but a whole 0.3 s lock fits in each
  // stall. Counting each stall's frame as 0.25 s watched read 69 % of the window as watched with 31 % seen, and a
  // 0.5 s lock on E3 read "held" at 11 of 40 phases (before RV58 the 0.1 s count read every one "not heard")
  const jank = (b, g, ph) => at60((t) => (((t - ph) % (b + g)) + (b + g)) % (b + g) < b - 1e-9, ph);
  const lockAt = (s, len) => (t) => (t >= s && t < s + len ? E3 : vib(C3, t));
  for (let k = 0; k < 40; k++) {
    const times = jank(0.2, 0.45, (k / 40) * 0.65);
    const w = times.filter((t) => t >= 3.5 && t < 6.2);
    assert.ok((w[w.length - 1] - w[0]) / (w.length - 1) < 0.07, "precondition: the window's mean gap is a fast phone's");
    for (const len of [0.4, 0.5, 0.6]) assert.equal(outcomes(judgeTimes(times, 0, lockAt(4.0 + (k % 10) * 0.137, len)))[0], "silent", `phase ${k}, a ${len} s lock`);
    // The cost, stated: a learner who holds the note on this page is not heard either (it was before, by the same count)
    assert.deepEqual(outcomes(judgeTimes(times, 0, (t) => vib(C3, t))), ["silent", "silent"], `phase ${k}, a held note`);
  }
  // Controls: stalls shorter than a lock (0.2 s at 60 a second, then 0.2 s of nothing) are watched, and a 60-a-second
  // take with one 0.5 s stall in a window is judged on the rest
  for (let k = 0; k < 8; k++) {
    assert.deepEqual(outcomes(judgeTimes(jank(0.2, 0.2, k * 0.05), 0, (t) => vib(C3, t))), ["held", "held"], `0.2/0.2, phase ${k}`);
    assert.deepEqual(outcomes(judgeTimes(jank(0.2, 0.2, k * 0.05), 0, (t) => (t < E1 + 0.45 ? C3 : t < E2 + 0.45 ? E3 : G3))), ["pulled", "pulled"], `0.2/0.2, phase ${k}, a slide`);
  }
  assert.deepEqual(outcomes(judgeTimes(at60((t) => !(t > 4.5 && t < 5.0)), 0, (t) => vib(C3, t))), ["held", "held"]);
});

test("at 5 frames a second each count runs on wall seconds: 0.6 s of your note before the entries is a baseline, 45 % of a window voiced is singing", () => {
  const SIX = Array.from({ length: 8 }, (_, k) => k / 8 / 5);
  for (const phase of SIX) {
    // The baseline (0.4 s of your own note before anything entered): sung from 2.55 s, three or four frames before
    // 3.2 s, 0.6 s or more. Then a stop when the voice enters is a measured miss, not "not heard"
    const late = judgeAt(5, phase, 0, (t) => (t >= 2.55 && t < 3.4 ? C3 : null));
    assert.ok(late.baseSec >= 0.59, `phase ${phase}: base ${late.baseSec} s`);
    assert.deepEqual(outcomes(late), ["stopped", "stopped"], `phase ${phase}`);
    // Control: one frame (0.15 s sung) is no baseline, and a stop after it measures nothing
    assert.deepEqual(outcomes(judgeAt(5, phase, 0, (t) => (t >= 3.05 && t < 3.4 ? C3 : null))), ["silent", "silent"], `phase ${phase}, 0.15 s`);
    // Singing (30 % of the window voiced): 60 cents flat throughout the baseline, then only the first 45 % of each
    // window. It is "off", as at 100 a second, not "stopped"
    const part = (share) => (t) => (t < E1 + 0.3 + share * 2.7 || (t >= E2 && t < E2 + 0.3 + share * 2.7) ? C3 - 0.6 : null);
    assert.deepEqual(outcomes(judgeAt(5, phase, 0, part(0.45))), ["off", "off"], `phase ${phase}, 45 % voiced`);
    // Control: 20 % voiced is a stop
    assert.deepEqual(outcomes(judgeAt(5, phase, 0, part(0.2))), ["stopped", "stopped"], `phase ${phase}, 20 % voiced`);
  }
  assert.deepEqual(outcomes(judge(0, (t) => (t >= 2.55 && t < 3.4 ? C3 : null))), ["stopped", "stopped"], "100 fps");
  assert.deepEqual(outcomes(judge(0, (t) => (t < E1 + 0.3 + 0.45 * 2.7 || (t >= E2 && t < E2 + 0.3 + 0.45 * 2.7) ? C3 - 0.6 : null))), ["off", "off"], "100 fps");
});

/*
 * What a slow phone cannot tell (rule 5), measured and pinned so that a change that makes it worse turns red. At 5
 * frames a second a 5.5 Hz vibrato aliases into a 0.5 Hz swing that the window medians the drift is read from do not
 * average out, so under a ±25-cent vibrato a true 35-cent drift reads 16 to 56 cents (32 to 38 at 60 a second); and a
 * stay is timed to one frame, so a 0.25 s touch of another tone that two frames land on reads as a 0.4 s lock. The
 * bounds below are the measured shares with a margin (the touch at 6 a second sits on its bound: two frames land on
 * 0.25 s at exactly half the phases); the controls are the same singers at 100 frames a second.
 */
/** Entries of each outcome over 24 frame phases at `fps` (the vibrato's phase moves with the frames'). */
function tallyAt(fps, round, fn, n = 24) {
  const c = { held: 0, pulled: 0, off: 0, stopped: 0, bleed: 0, silent: 0 };
  for (let k = 0; k < n; k++) judgeAt(fps, k / n / fps, round, fn).entries.forEach((e) => (c[e.outcome] += 1));
  return c;
}

test("slow-phone limit, vibrato: at 5 and 6 frames a second a 35-cent drift under a ±25-cent vibrato is pulled at most entries, held at no more than a third", () => {
  const drift = (d, w) => (t) => vib(t < E1 + 0.1 ? C3 : C3 + d, t, w);
  assert.deepEqual(outcomes(judge(0, drift(0.35, 25))), ["pulled", "pulled"], "100 fps: the wrong singer");
  assert.deepEqual(outcomes(judge(0, drift(0.2, 25))), ["held", "held"], "100 fps: 20 cents is not a pull");
  for (const fps of [5, 6]) {
    const wrong = tallyAt(fps, 0, drift(0.35, 25));
    assert.ok(wrong.held <= 16 && wrong.pulled >= 24, `${fps} fps, 35 cents: ${JSON.stringify(wrong)}`);
    // The same drift sung as a straight tone has nothing to alias: pulled at every phase
    assert.equal(tallyAt(fps, 0, drift(0.35, 0)).pulled, 48, `${fps} fps, a straight tone`);
    // A right singer 20 cents off is falsely "pulled" by the same swing at no more than a third of the entries
    const right = tallyAt(fps, 0, drift(0.2, 25));
    assert.ok(right.pulled <= 16 && right.held >= 32, `${fps} fps, 20 cents: ${JSON.stringify(right)}`);
  }
  // A ±50-cent vibrato on the note has no smoothing neighbour at 5 a second: judged frame by frame it is "off" at
  // up to about half the entries (at 100 a second it is held), and never pulled at more than a tenth
  const wide = tallyAt(5, 0, (t) => vib(C3, t, 50));
  assert.ok(wide.held >= 19 && wide.pulled <= 5, `5 fps, ±50 cents on the note: ${JSON.stringify(wide)}`);
});

test("slow-phone limit, a stay is timed to one frame: a 0.25 s touch reads as a lock at no more than half the phases at 5 and 6 a second; a 0.5 s lock at every one", () => {
  const touch = (len) => (t) => (t >= 4.5 && t < 4.5 + len ? E3 : vib(C3, t));
  assert.deepEqual(outcomes(judge(0, touch(0.25))), ["held", "held"], "100 fps: a touch");
  for (const fps of [5, 6]) {
    const one = tallyAt(fps, 0, touch(0.25));
    // Two frames land on 0.25 s at a quarter of the phases at 5 a second, at half of them at 6
    assert.ok(one.pulled <= 12 && one.held >= 36, `${fps} fps, 0.25 s: ${JSON.stringify(one)}`);
    assert.ok(tallyAt(fps, 0, touch(0.15)).pulled === 0, `${fps} fps: 0.15 s is one frame at most, never a lock`);
    assert.equal(tallyAt(fps, 0, touch(0.5)).pulled, 24, `${fps} fps, 0.5 s on E3`);
  }
});

/* —— Silence, malformed input —— */

test("stopping when the voice enters is a measured miss ('stopped'); never singing is not measured", () => {
  const stop = judge(0, (t) => (t < E1 + 0.2 ? vib(C3, t) : null));
  assert.deepEqual(outcomes(stop), ["stopped", "stopped"]);
  const never = judge(0, () => null);
  assert.deepEqual(outcomes(never), ["silent", "silent"]);
  assert.deepEqual(plain(CH.roundCounts(never)), { held: 0, measured: 0 });
  assert.deepEqual(plain(CH.roundCounts(stop)), { held: 0, measured: 2 });
});

test("malformed samples: unsorted, NaN times and junk are ignored; too few frames is not heard", () => {
  const ch = CH.chordFor(0, 0);
  const p = CH.soloPlan(ch);
  const good = trace((t) => (sung(t) ? vib(C3, t) : null));
  const shuffled = good.slice().reverse().concat([{ t: Number.NaN, midi: E3 }, null, { t: 5, midi: "x" }]);
  assert.deepEqual(outcomes(CH.judgeRound(shuffled, ch, p, false)), ["held", "held"]);
  // A stalled tab: frames only every 0.5 s cover too little of the window
  const sparse = good.filter((s) => Math.round(s.t * 100) % 50 === 0);
  assert.deepEqual(outcomes(CH.judgeRound(sparse, ch, p, false)), ["silent", "silent"]);
  assert.deepEqual(outcomes(CH.judgeRound(undefined, ch, p, false)), ["silent", "silent"]);
});

/* —— Where step 3 stands, the counts, Stop —— */

test("step 3's phase and the voices entered follow the plan's clock", () => {
  const p = CH.soloPlan(CH.chordFor(0, 0));
  assert.deepEqual(plain([-0.1, 0.5, 2, E1, 7, END].map((t) => CH.phaseAt(p, t))), ["wait", "cue", "alone", "entry", "entry", "tail"]);
  assert.deepEqual(plain([0, E1 - 0.01, E1, E2, END].map((t) => CH.enteredBy(p.entries, t))), [0, 0, 1, 2, 2]);
  assert.equal(CH.phaseAt(p, Number.NaN), "wait");
});

test("the counts: held and measured add up over rounds; 'bleed' and 'silent' entries count neither way", () => {
  const mk = (...o) => ({ entries: o.map((outcome) => ({ outcome })) });
  let t = CH.tally(null, null);
  assert.deepEqual(plain([t.rounds, t.held, t.measured]), [0, 0, 0]);
  t = CH.tally(t, mk("held", "pulled"));
  t = CH.tally(t, mk("bleed", "silent"));
  t = CH.tally(t, mk("held", "held"));
  assert.deepEqual(plain([t.rounds, t.held, t.measured, t.pulled, t.bleed, t.silent]), [3, 3, 4, 1, 1, 1]);
  // A malformed result changes nothing
  assert.deepEqual(plain(CH.tally(t, { entries: "x" })), plain(t));
});

test("Stop writes only heldEntries, and only when step 3 measured an entry; never the learner's own ratings", () => {
  assert.deepEqual(plain(CH.stopPatches(CH.tally(null, null))), {});
  const onlyBleed = CH.tally(null, { entries: [{ outcome: "bleed" }, { outcome: "silent" }] });
  assert.deepEqual(plain(CH.stopPatches(onlyBleed)), {}, "nothing measured: nothing written");
  const missed = CH.tally(null, { entries: [{ outcome: "pulled" }, { outcome: "off" }] });
  assert.deepEqual(plain(CH.stopPatches(missed)), { heldEntries: 0 }, "measured and none held is a real 0");
  const six = [0, 1, 2].reduce((t) => CH.tally(t, { entries: [{ outcome: "held" }, { outcome: "held" }] }), null);
  assert.deepEqual(plain(CH.stopPatches(six)), { heldEntries: 6 });
  assert.equal(Object.keys(CH.stopPatches(six)).includes("ownLane"), false);
});

test("why a round measured nothing: the speaker the listen heard, a listen never done (no 'use headphones' to a learner who may wear them), a device that could not follow, or silence", () => {
  const mk = (...o) => ({ entries: o.map((outcome) => ({ outcome })) });
  assert.equal(CH.abstainWhy(mk("bleed", "bleed"), "heard"), "speaker");
  assert.equal(CH.abstainWhy(mk("bleed", "silent"), "unknown"), "unchecked");
  assert.equal(CH.abstainWhy(mk("silent", "silent"), "unknown"), "silent");
  assert.equal(CH.abstainWhy(mk("silent", "silent"), "heard"), "silent", "nothing set aside: not the speaker");
  // The device could not follow one entry: it says so, not "sing your note"; the speaker's words come first
  const dev = (...o) => ({ entries: o.map(([outcome, device]) => ({ outcome, device })) });
  assert.equal(CH.abstainWhy(dev(["silent", true], ["silent", false]), "clear"), "frames");
  assert.equal(CH.abstainWhy(dev(["silent", false], ["silent", false]), "clear"), "silent");
  assert.equal(CH.abstainWhy(dev(["bleed", false], ["silent", true]), "heard"), "speaker");
  // Controls: anything measured, held or missed, needs no excuse
  assert.equal(CH.abstainWhy(mk("bleed", "held"), "heard"), null);
  assert.equal(CH.abstainWhy(mk("bleed", "stopped"), "unknown"), null);
});

test("after the fifth's round comes 'How was it?'; after the root's and the third's, the next round", () => {
  assert.deepEqual(plain([0, 1, 2, 3].map((r) => CH.afterRound(CH.chordFor(r, 0)))), ["next", "next", "rate", "next"]);
  assert.equal(CH.afterRound(null), "next");
});
