// s29 M scales and s30 M → MA scales (js/modes/class-scale.js, mode classScale).
//
// The decision logic runs here without a page: the kit's pure half
// (js/modes/class-kit.js, VTClassScoring) and the mode's (VTClassLogic.classScale)
// in one vm context. Every test pairs the right behaviour with a wrong one the
// code must reject, on synthetic pitch / level / spectral-balance streams at
// 60 frames a second (the engine's rate):
//   - a scale sung in tune lands 9 notes; the same scale 60¢ flat lands none,
//     a minor third where the major third belongs stalls the pass at 2
//   - an octave up is the same note (the material is written for a male voice)
//   - "louder as it went up": the top note +10 dB is flagged, +8 dB is the
//     pitch's own rise and is not
//   - M → A: no jump is counted, a 50¢ jump at the opening is not, louder
//     alone is no opening at all (neither a gain change nor a hum pushed 8–12 dB,
//     which brightens on its own), a pushed A (+12 dB) is flagged but its pitch
//     still counts, a late opening followed by a slide to the next note is too
//     short to read rather than a "jump"
//   - the up/down hint is not given to a learner still holding the note that landed
//   - Stop writes the measured count and the effort, never the scale self-ratings,
//     and no s30 count when no opening could be read at all.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/class-scale.js"), ctx);
  return win.VTClassLogic.classScale;
}
const X = load();
/** Objects made in the vm context, as plain data (their prototypes are the context's own). */
const plain = (x) => JSON.parse(JSON.stringify(x));
const PATTERN = [0, 2, 4, 5, 7, 5, 4, 2, 0];
const FPS = 60;

/**
 * A singer as the microphone frames describe them: { t (s), dtMs, midi,
 * db, tilt } at 60 frames a second. Silence first, the nine notes legato
 * (a 60 ms scoop into each), then silence. Every number is an option so each
 * test changes one thing:
 *   cents       every note this far off            noteCents  {index: extra cents}
 *   octave      whole octaves up                   vib        vibrato depth, cents
 *   topDb       level rise at the top (scales with the step's height)
 *   s30 only:   blip (cents the A moves at the opening), stepDb (A over M, dB),
 *               tiltStep (high/low balance of A over M from the vowel alone, dB),
 *               aOnly, mOnly, openAt (s into the note the mouth opens, 0.45),
 *               glideMs (the slide into each note from the one before, 60)
 *   loudTilt    how much brighter a voice gets per dB louder, on its own (a
 *               3 kHz band gains about 0.6 dB per dB at 600 Hz in trained
 *               voices; docs/65 IM16–IM29). A voice is not a gain knob:
 *               singing louder moves the balance too, opened or not.
 */
function sing(opts) {
  const o = Object.assign(
    { variant: "m", root: 48, cents: 0, noteCents: {}, octave: 0, vib: 0, topDb: 0, blip: 0, stepDb: 3, tiltStep: 10, loudTilt: 0.6, aOnly: false, mOnly: false, openAt: 0.45, glideMs: 60, processed: false, pattern: PATTERN },
    opts
  );
  const d = o.variant === "ma" ? 1.1 : 0.7;
  const dt = 1000 / FPS;
  const out = [];
  let t = 0;
  let prev = null;
  const push = (s) => {
    out.push(Object.assign({ t, dtMs: dt, processed: o.processed }, s));
    t += dt / 1000;
  };
  while (t < 0.3) push({ midi: null, db: -120, tilt: null });
  o.pattern.forEach((s, k) => {
    const target = o.root + s + 12 * o.octave + (o.cents + (o.noteCents[k] || 0)) / 100;
    const start = t;
    while (t < start + d) {
      const u = t - start;
      const open = o.variant === "ma" && !o.mOnly && (o.aOnly || u >= o.openAt);
      const g = o.glideMs / 1000;
      const scoop = prev != null && u < g ? (prev - target) * (1 - u / g) : 0;
      const vib = (o.vib / 100) * Math.sin(2 * Math.PI * 5.5 * t);
      const louder = (o.topDb * s) / 7 + (open ? o.stepDb : 0);
      push({
        midi: target + scoop + vib + (open ? o.blip / 100 : 0),
        db: -30 + louder,
        tilt: -30 + (open ? o.tiltStep : 0) + o.loudTilt * louder
      });
    }
    prev = target;
  });
  const end = t + 0.8;
  while (t < end) push({ midi: null, db: -120, tilt: null });
  return out;
}

/** One pass on your own, fed frame by frame; the facts it measured. */
function pass(opts) {
  const variant = (opts && opts.variant) || "m";
  const solo = X.newSolo(variant, X.sequence(48, PATTERN));
  for (const s of sing(opts)) if (X.soloFeed(solo, s) === "done") break;
  return X.passFacts(solo, PATTERN);
}

/* —— s29: notes in tune —— */

test("s29: the scale sung in tune lands all 9 notes; 60¢ flat lands none", () => {
  const ok = pass({});
  assert.equal(ok.landed, 9);
  assert.equal(ok.complete, true);
  assert.equal(ok.medAbsCents, 0);
  const flat = pass({ cents: -60 });
  assert.equal(flat.landed, 0, "a scale sung 60¢ flat (outside ±40¢) landed notes");
  assert.equal(flat.complete, false);
});

test("s29: ±30¢ vibrato on the note lands every note; a steady 30¢ flat does too, and reads 30¢", () => {
  assert.equal(pass({ vib: 30 }).landed, 9, "vibrato around the note was read as out of tune");
  const p = pass({ cents: -30 });
  assert.equal(p.landed, 9);
  assert.equal(p.medAbsCents, 30);
});

test("s29: a minor third where the major third belongs stalls the pass at 2 notes", () => {
  const p = pass({ noteCents: { 2: -100, 6: -100 } });
  assert.equal(p.landed, 2, "a wrong degree was credited (or the right ones before it were not)");
  assert.equal(p.complete, false);
  // The stalled note's own figures are not polluted by the notes sung after it
  assert.ok(Math.abs(p.notes[1].cents) <= 5, `note 2 reads ${p.notes[1].cents}¢ off`);
});

test("s29: the scale an octave up is the same scale (octave-folded); a fifth up is not", () => {
  assert.equal(pass({ octave: 1 }).landed, 9);
  // The gate walks the notes in order whenever they come: of the scale sung a
  // fifth up (G A B C D C B A G) only its C (for 1) and then its D (for 2) land
  const fifth = pass({ cents: 700 });
  assert.equal(fifth.landed, 2, "a scale a fifth away landed more than its two shared notes");
  assert.equal(fifth.complete, false);
});

test("gate: 200 ms in tune does not land a note, 300 ms does (the hold is 250 ms)", () => {
  const feed = (ms) => {
    const g = X.newGate();
    let ev = "";
    for (let t = 0; t < ms; t += 20) ev = X.gateFeed(g, { midi: 48.1, dtMs: 20 }, 48);
    return ev;
  };
  assert.notEqual(feed(200), "lock", "200 ms landed a 250 ms hold");
  assert.equal(feed(300), "lock");
});

test("gate: a stray frame drains at half rate instead of resetting; out of tune never fills", () => {
  const g = X.newGate();
  for (let i = 0; i < 6; i++) X.gateFeed(g, { midi: 48, dtMs: 20 }, 48);
  const before = g.acc;
  X.gateFeed(g, { midi: 49.5, dtMs: 20 }, 48);
  assert.ok(g.acc > 0 && g.acc >= before - 10, `one stray frame emptied the hold (${before} → ${g.acc})`);
  const off = X.newGate();
  for (let i = 0; i < 50; i++) X.gateFeed(off, { midi: 48.6, dtMs: 20 }, 48);
  assert.equal(off.acc, 0);
});

test("step 3 hint: up/down only after 1.5 s out of tune (bandwidth feedback, not a running score)", () => {
  const g = X.newGate();
  for (let t = 0; t < 1400; t += 20) X.gateFeed(g, { midi: 47.4, dtMs: 20 }, 48);
  assert.equal(X.hintFor(g), null, "a hint after 1.4 s");
  for (let t = 0; t < 200; t += 20) X.gateFeed(g, { midi: 47.4, dtMs: 20 }, 48);
  assert.equal(X.hintFor(g), "up", "flat for 1.6 s: the hint should say up");
  const sharp = X.newGate();
  for (let t = 0; t < 1600; t += 20) X.gateFeed(sharp, { midi: 48.6, dtMs: 20 }, 48);
  assert.equal(X.hintFor(sharp), "down");
  // Two and a half semitones away the learner is on another note: no "a little lower"
  const away = X.newGate();
  for (let t = 0; t < 2000; t += 20) X.gateFeed(away, { midi: 50.5, dtMs: 20 }, 48);
  assert.equal(X.hintFor(away), null, "a note 250¢ away was told to bend down");
});

test("step 3 hint: holding the note that just landed is not told to go up; flat on the next note is", () => {
  // Mi3 (52) then Fa3 (53), a semitone: Mi held on is 100¢ under Fa, inside the 150¢ hint window
  const solo = X.newSolo("m", [52, 53, 52]);
  const feed = (midi, ms) => {
    for (let t = 0; t < ms; t += 20) X.soloFeed(solo, { t: (solo.clock = (solo.clock || 0) + 0.02), dtMs: 20, midi, db: -30, tilt: -30 });
  };
  feed(52, 300);
  assert.equal(solo.idx, 1, "precondition: Mi landed");
  feed(52, 2000);
  assert.equal(X.hintFor(solo.gate), "up", "precondition: the gate alone would say up after 2 s under Fa");
  assert.equal(X.soloHint(solo), null, "a learner still holding the Mi that landed was told to go up");
  // Now 45¢ flat of Fa (nearer Fa than Mi) for 1.6 s: this one is out of tune on Fa
  feed(52.55, 1600);
  assert.equal(solo.idx, 1, "45¢ flat landed Fa");
  assert.equal(X.soloHint(solo), "up", "flat on the new note got no hint");
  // Before any note lands there is no previous note to be near
  const first = X.newSolo("m", [48, 50]);
  for (let t = 0; t < 1700; t += 20) X.soloFeed(first, { t: t / 1000, dtMs: 20, midi: 47.4, db: -30, tilt: -30 });
  assert.equal(X.soloHint(first), "up");
});

/* —— s29: level —— */

test("s29: the top note 10 dB over the first is flagged; 8 dB is what the pitch adds and is not", () => {
  const loud = pass({ topDb: 10 });
  assert.equal(loud.level.louder, true, `+10 dB at the top was not flagged (${JSON.stringify(loud.level)})`);
  const natural = pass({ topDb: 8 });
  assert.equal(natural.level.louder, false, "+8 dB over a fifth (within the pitch allowance + 6 dB) was flagged");
  assert.equal(pass({}).level.louder, false);
  assert.equal(pass({ topDb: -6 }).level.louder, false, "a softer top was flagged as louder");
});

test("s29: with the browser's automatic gain on, the level is not compared at all", () => {
  const p = pass({ topDb: 14, processed: true });
  assert.equal(p.landed, 9, "pitch is still measured with AGC on");
  assert.equal(p.level, null, "a level comparison was made through automatic gain");
  assert.equal(pass({ topDb: 14 }).level.louder, true, "control: without AGC the same take is flagged");
});

/* —— s30: M → MA —— */

test("s30: mmm-MA with no pitch change at the opening counts 9 smooth openings", () => {
  const p = pass({ variant: "ma" });
  assert.equal(p.landed, 9);
  assert.equal(p.smoothOpens, 9);
  assert.equal(p.jumps, 0);
  assert.equal(p.pushed, 0);
  const o = p.notes[3].open;
  assert.ok(o.found && o.readable && o.blipCents === 0 && o.stepDb === 3, JSON.stringify(o));
});

test("s30: a 50¢ jump at the opening is not smooth; a 30¢ drift still is (limit 35¢)", () => {
  const jump = pass({ variant: "ma", blip: 50 });
  assert.equal(jump.smoothOpens, 0, "a 50¢ jump counted as a smooth opening");
  assert.equal(jump.jumps, 9);
  assert.equal(jump.notes[0].open.blipCents, 50);
  const drop = pass({ variant: "ma", blip: -50 });
  assert.equal(drop.smoothOpens, 0, "a 50¢ drop counted as a smooth opening");
  assert.equal(pass({ variant: "ma", blip: 30 }).smoothOpens, 9);
});

test("s30: a late opening and then a slow glide to the next note is not a jump at the opening (too little A to read); a real late jump still is", () => {
  // Opened at 0.9 s of 1.1 s, a steady A, then 250 ms of slide into the next
  // note: read up to the voice leaving, the slide pulled the "after" pitch 30–60¢
  // and six steady openings were called jumps ("open more slowly", wrong advice)
  const late = pass({ variant: "ma", openAt: 0.9, glideMs: 250 });
  assert.equal(late.landed, 9, "precondition: in tune");
  assert.equal(late.jumps, 0, `a steady late opening read as a pitch jump (${JSON.stringify(plain(late.notes.map((n) => n.open.blipCents)))})`);
  assert.equal(late.unread, 9, "the late openings were not reported as too short to read");
  assert.equal(X.measured(late), false, "nothing readable, yet Stop would write a count");
  // Controls: the same slides with the opening on time are smooth; a real 60¢ jump opened at 0.7 s is still a jump
  assert.equal(pass({ variant: "ma", glideMs: 250 }).smoothOpens, 9, "slow slides spoiled on-time openings");
  const jolt = pass({ variant: "ma", openAt: 0.7, glideMs: 200, blip: 60 });
  assert.equal(jolt.smoothOpens, 0, "a late 60¢ jump counted as a smooth opening");
  // (Mi jolted up 60¢ is within 40¢ of Fa and lands it, and the last note has no A left before its release)
  assert.ok(jolt.jumps >= 6, `a late 60¢ jump was missed (${jolt.jumps} jumps, ${jolt.unread} unread)`);
});

test("s30: louder alone is not an opening (a gain change leaves the balance where it was)", () => {
  const p = pass({ variant: "ma", stepDb: 8, tiltStep: 0, loudTilt: 0 });
  assert.equal(p.smoothOpens, 0, "a louder hum was read as an M → A opening");
  assert.equal(p.closed, 9);
  assert.equal(p.landed, 9, "the hum itself is still in tune");
});

test("s30: a hum pushed louder, brightening as a louder voice does, is not an opening; the same push with the mouth opening is", () => {
  // The hum never opens, but 8–12 dB louder makes it 4.8–7.2 dB brighter on its
  // own: over the 4 dB opening step, so a detector that ignores the level step
  // credits a pushed hum as M → A
  for (const stepDb of [8, 12]) {
    const pushed = pass({ variant: "ma", stepDb, tiltStep: 0 });
    assert.equal(pushed.smoothOpens, 0, `a hum pushed ${stepDb} dB louder counted as opened to MA`);
    assert.equal(pushed.closed, 9);
  }
  // Control: a real opening (the vowel's own +10 dB of balance) on top of the same push is still found
  const opened = pass({ variant: "ma", stepDb: 12, tiltStep: 10 });
  assert.equal(opened.smoothOpens, 9, "an opening sung louder was missed");
  // ... and a quiet opening, a modest +6 dB of balance at +2 dB of level
  assert.equal(pass({ variant: "ma", stepDb: 2, tiltStep: 6 }).smoothOpens, 9, "a modest opening was missed");
});

test("s30: an opening at the same level is found (the level is not the detector)", () => {
  const p = pass({ variant: "ma", stepDb: 0 });
  assert.equal(p.smoothOpens, 9, "an opening with no level step was missed");
  assert.equal(p.notes[0].open.stepDb, 0);
});

test("s30: an A 12 dB over the M is flagged as pushed and its pitch still counts; 9 dB is allowed", () => {
  const pushed = pass({ variant: "ma", stepDb: 12 });
  assert.equal(pushed.pushed, 9);
  assert.equal(pushed.smoothOpens, 9);
  assert.equal(pass({ variant: "ma", stepDb: 9 }).pushed, 0, "an A exactly 9 dB over the M was flagged");
  assert.equal(pass({ variant: "ma", stepDb: 12, processed: true }).pushed, null, "a level flag through automatic gain");
});

test("s30: an A with no M before it, or an M that never opens, is no opening", () => {
  const aOnly = pass({ variant: "ma", aOnly: true });
  assert.equal(aOnly.smoothOpens, 0, "an A sung from the start counted as opened from M");
  assert.equal(aOnly.closed, 9);
  const mOnly = pass({ variant: "ma", mOnly: true });
  assert.equal(mOnly.smoothOpens, 0, "a hum that never opened counted as opened");
  assert.equal(mOnly.landed, 9);
});

test("the opening detector's input separates a hum from an open A by spectral balance, not by gain", () => {
  // Buffers like the engine's (2048 samples at 48 kHz): a hum is mostly its
  // fundamental (harmonics falling 18 dB/octave), an open A keeps its
  // harmonics up to ~3 kHz (falling 6 dB/octave). hfRms is the engine's first
  // difference (js/practice-engine.js _hfRms).
  const sr = 48000;
  const f0 = 130.81;
  const buf = (amp, gain) => {
    const b = new Float32Array(2048);
    for (let i = 0; i < b.length; i++) {
      let v = 0;
      for (let k = 1; k * f0 < 3000; k++) v += amp(k) * Math.sin((2 * Math.PI * k * f0 * i) / sr);
      b[i] = gain * v;
    }
    return b;
  };
  const frameOf = (b) => {
    let s = 0;
    let d = 0;
    for (let i = 0; i < b.length; i++) s += b[i] * b[i];
    for (let i = 1; i < b.length; i++) d += (b[i] - b[i - 1]) ** 2;
    return { rms: Math.sqrt(s / b.length), hfRms: Math.sqrt(d / (b.length - 1)) };
  };
  const hum = X.tiltOf(frameOf(buf((k) => 1 / k ** 3, 0.1)));
  const ah = X.tiltOf(frameOf(buf((k) => 1 / k, 0.1)));
  const louderHum = X.tiltOf(frameOf(buf((k) => 1 / k ** 3, 0.4)));
  assert.ok(ah - hum > X.CFG.openDb, `A − hum = ${(ah - hum).toFixed(1)} dB, not above the ${X.CFG.openDb} dB opening step`);
  assert.ok(Math.abs(louderHum - hum) < 0.01, `a hum 12 dB louder moved the balance ${(louderHum - hum).toFixed(2)} dB`);
  assert.equal(X.tiltOf({ rms: 0.1 }), null);
});

/* —— Stop —— */

test("Stop: s29 writes scaleNotes of the best pass and the effort; never evenHum", () => {
  const good = pass({});
  const stalled = pass({ noteCents: { 2: -100, 6: -100 } });
  const p = X.stopPatches("m", [stalled, good], { effort: 3 });
  assert.deepEqual(Object.keys(p).sort(), ["effort", "scaleNotes"]);
  assert.equal(p.scaleNotes, 9, "the best pass was not the one reported");
  assert.equal(p.effort, 3);
  assert.equal(X.stopPatches("m", [stalled], {}).scaleNotes, 2);
});

test("Stop: s30 writes smoothOpens and the effort; never easyOpen, never scaleNotes", () => {
  const p = X.stopPatches("ma", [pass({ variant: "ma", blip: 50 }), pass({ variant: "ma" })], { effort: 6 });
  assert.deepEqual(Object.keys(p).sort(), ["effort", "smoothOpens"]);
  assert.equal(p.smoothOpens, 9);
  // Heard and in tune, but every opening jumped: a measured 0, not "nothing measured"
  assert.deepEqual(plain(X.stopPatches("ma", [pass({ variant: "ma", blip: 50 })], {})), { smoothOpens: 0 });
});

test("Stop: s30 with no opening heard at all abstains (not a measured 0); a pass that heard one wins over it", () => {
  const humOnly = pass({ variant: "ma", mOnly: true });
  assert.equal(humOnly.landed, 9, "precondition: the hum is in tune");
  assert.equal(humOnly.closed, 9, "precondition: no opening was heard");
  assert.equal(X.measured(humOnly), false);
  assert.deepEqual(plain(X.stopPatches("ma", [humOnly], { effort: 2 })), { effort: 2 }, "an opening the microphone never heard was written as 0 smooth");
  // A pass whose openings were heard (all jumped) is measured even though the hum-only pass landed as many notes
  const jumped = pass({ variant: "ma", blip: 50 });
  assert.equal(X.measured(jumped), true);
  assert.deepEqual(plain(X.stopPatches("ma", [humOnly, jumped], {})), { smoothOpens: 0 });
  // s29 is measured by a landed note alone
  assert.equal(X.measured(pass({})), true);
  assert.equal(X.measured(pass({ cents: -60 })), false);
});

test("Stop: nothing measured in step 3 writes nothing but the effort answer, and no effort when unanswered", () => {
  assert.deepEqual(plain(X.stopPatches("m", [], { effort: 4 })), { effort: 4 });
  assert.deepEqual(plain(X.stopPatches("m", [pass({ cents: -60 })], {})), {});
  assert.deepEqual(plain(X.stopPatches("ma", [], {})), {});
  // A self-rating object carrying anything else does not leak through
  assert.deepEqual(plain(X.stopPatches("m", [], { effort: 2, evenHum: 5, easyOpen: 4 })), { effort: 2 });
});

/* —— The lesson's material —— */

test("roots walk C3 → D3 → E3 per pass and stop at E3, in the learner's octave", () => {
  assert.deepEqual(plain([0, 1, 2, 3, 7].map((k) => X.rootFor(k, 0))), [48, 50, 52, 52, 52]);
  assert.equal(X.rootFor(0, 1), 60);
  assert.equal(X.rootFor(2, -1), 40);
  assert.deepEqual(plain(X.sequence(50, PATTERN)), [50, 52, 54, 55, 57, 55, 54, 52, 50]);
});

test("step 1 demo: the voice on every note (s30 opening to A), the piano doubling softly", () => {
  const m = X.demoEvents("m", 48, PATTERN);
  const voice = m.filter((e) => e.kind === "voice");
  const piano = m.filter((e) => e.kind === "piano");
  assert.equal(voice.length, 9);
  assert.equal(piano.length, 9);
  assert.ok(piano.every((e) => e.vel === 0.25));
  assert.ok(voice.every((e) => e.vowel === "m" && !e.toVowel));
  assert.deepEqual(plain(voice.map((e) => e.midi)), [48, 50, 52, 53, 55, 53, 52, 50, 48]);
  assert.ok(Math.abs(voice[8].at - 8 * 0.7) < 1e-9);
  const ma = X.demoEvents("ma", 48, PATTERN).filter((e) => e.kind === "voice");
  assert.ok(ma.every((e) => e.toVowel === "a" && Math.abs(e.glideAt * e.dur - 0.45) < 1e-9), "s30's demo does not open each note from M to A at 0.45 s");
  assert.ok(Math.abs(ma[8].at - 8 * 1.1) < 1e-9);
});

test("step 2 guide: piano only, velocity 0.35, steady tempo after a lead-in; step 3 sounds only the first note", () => {
  const g = X.guideEvents("m", 48, PATTERN);
  assert.ok(g.every((e) => e.kind === "piano" && e.vel === 0.35));
  const gaps = g.slice(1).map((e, i) => +(e.at - g[i].at).toFixed(6));
  assert.ok(gaps.every((x) => x === 0.7), `uneven tempo ${gaps}`);
  assert.ok(g[0].at > 0);
  const first = X.firstNoteEvents(50);
  assert.equal(first.length, 1);
  assert.deepEqual(plain([first[0].midi, first[0].dur, first[0].kind]), [50, 1.2, "piano"]);
});

test("noteAt follows a plan by the audio clock: before, during and after", () => {
  assert.equal(X.noteAt(0.3, "m", 9, 0.6), -1);
  assert.equal(X.noteAt(0.65, "m", 9, 0.6), 0);
  assert.equal(X.noteAt(0.6 + 4 * 0.7 + 0.1, "m", 9, 0.6), 4);
  assert.equal(X.noteAt(99, "ma", 9, 0), 9);
  assert.equal(X.noteAt(null, "m", 9, 0), -1);
});

test("a profile pattern that is not a list of numbers falls back to the five-note scale", () => {
  assert.deepEqual(plain(X.patternOf([0, 4, 7])), [0, 4, 7]);
  assert.deepEqual(plain(X.patternOf(["0", "x"])), PATTERN);
  assert.deepEqual(plain(X.patternOf(null)), PATTERN);
  assert.deepEqual(plain(X.patternOf([0])), PATTERN);
});
