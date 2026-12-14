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

test("why a round measured nothing: the speaker the listen heard, a listen never done (no 'use headphones' to a learner who may wear them), or silence", () => {
  const mk = (...o) => ({ entries: o.map((outcome) => ({ outcome })) });
  assert.equal(CH.abstainWhy(mk("bleed", "bleed"), "heard"), "speaker");
  assert.equal(CH.abstainWhy(mk("bleed", "silent"), "unknown"), "unchecked");
  assert.equal(CH.abstainWhy(mk("silent", "silent"), "unknown"), "silent");
  assert.equal(CH.abstainWhy(mk("silent", "silent"), "heard"), "silent", "nothing set aside: not the speaker");
  // Controls: anything measured, held or missed, needs no excuse
  assert.equal(CH.abstainWhy(mk("bleed", "held"), "heard"), null);
  assert.equal(CH.abstainWhy(mk("bleed", "stopped"), "unknown"), null);
});

test("after the fifth's round comes 'How was it?'; after the root's and the third's, the next round", () => {
  assert.deepEqual(plain([0, 1, 2, 3].map((r) => CH.afterRound(CH.chordFor(r, 0)))), ["next", "next", "rate", "next"]);
  assert.equal(CH.afterRound(null), "next");
});
