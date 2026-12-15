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

/* —— A busy phone: 4 to 16 frames a second (review RV58) —— */

/**
 * The singer of sing() as a continuous voice, sampled the way the engine sends
 * frames when the page draws `fps` frames a second: the first one `phase` of a
 * frame in, each carrying the wall time since the one before (wallDtMs) and
 * the engine's dtMs, capped at 50 ms (js/practice-engine.js). Options as
 * sing() (vib: a 5.5 Hz vibrato, vibPh its phase; topDb: the level rise at the top), plus
 *   dur      seconds a note (the guide's 0.7 s; s30 1.1 s, the M 0.45 s of it)
 *   wobble   dB of frame-to-frame level noise (a fixed pattern, wobble · sin(2.4 n) on frame n)
 *   dark     s30: the first frame past the scoop into each note a low thump on the phone's
 *            microphone: its level this many dB up and its highs not, so its balance as many down
 *   pop      s30: that frame this many dB louder across the band (a plosive): balance unchanged
 *   glow     s30: that frame this many dB brighter (its window still holds the last note's A)
 *   bright   s30: one frame per note, this far into it, 10 dB brighter (a click)
 *   slip     s30: the first frame of A 0.25 s past the opening reads an octave up
 *            (a detector's octave slip)
 *   flip     s30: the whole A an octave up (the voice really flips)
 *   breath   s30: seconds of silence between the M and the A (a re-attack, not an opening)
 *   smear    s30: the last frame of M reads this many cents up (the pitch detector's window
 *            straddles the vowel change: 20–45¢ in Chromium at 5 frames a second)
 *   late     s30: seconds one frame a note comes late, the first one from 0.2 s before the
 *            opening on (Chromium at 5 frames a second: now and then 260 ms, not 200)
 *   jitter   frames irregular by up to this fraction of a frame (a fixed pattern,
 *            jitter · sin(2.7 n) on frame n's time)
 */
function framesAt(opts, fps, phase = 0) {
  const o = Object.assign({ variant: "m", root: 48, cents: 0, noteCents: {}, octave: 0, blip: 0, stepDb: 3, tiltStep: 10, loudTilt: 0.6, aOnly: false, mOnly: false, openAt: 0.45, glideMs: 60, pattern: PATTERN }, opts);
  const d = o.dur || (o.variant === "ma" ? 1.1 : 0.7);
  const notes = o.pattern.map((s, k) => o.root + s + 12 * o.octave + (o.cents + (o.noteCents[k] || 0)) / 100);
  const marked = new Set();
  // One frame per note for each fault: the first one past the given point
  const once = (tag, k, u, from) => from != null && u >= from && !marked.has(`${tag}${k}`) && marked.add(`${tag}${k}`);
  const voice = (t) => {
    const k = Math.floor((t - 0.3) / d);
    const u = t - 0.3 - k * d;
    if (t < 0.3 || k >= notes.length || (o.breath && u >= o.openAt && u < o.openAt + o.breath)) return { midi: null, db: -120, tilt: null };
    const f = sungAt(o, notes, k, u, t);
    if (once("b", k, u, o.bright)) f.tilt += 10;
    if (once("d", k, u, thumpFrom(o))) thump(f, o);
    if (once("s", k, u, o.slip ? o.openAt + 0.25 : null)) f.midi += 12;
    if (o.smear && u < o.openAt && u + 1 / fps >= o.openAt) f.midi += o.smear / 100;
    return f;
  };
  const end = 0.3 + notes.length * d + 0.8;
  const out = [];
  let extra = 0;
  let prev = null;
  for (let n = 0; (n + phase) / fps + extra < end; n++) {
    const t0 = (n + phase + (o.jitter || 0) * Math.sin(2.7 * n)) / fps + extra;
    const k = Math.floor((t0 - 0.3) / d);
    const late = o.late && once("l", k, t0 - 0.3 - k * d, o.openAt - 0.2) ? o.late : 0;
    extra += late;
    const wall = prev == null ? 0 : (t0 + late - prev) * 1000;
    prev = t0 + late;
    const f = Object.assign({ t: t0 + late, dtMs: Math.min(50, wall), wallDtMs: wall, processed: false }, voice(t0 + late));
    if (o.wobble && finite(f.midi)) f.db += o.wobble * Math.sin(2.4 * n);
    out.push(f);
  }
  return out;
}
/** Where framesAt()'s dark / pop / glow frame falls: the first frame past the scoop into each note. */
function thumpFrom(o) {
  return o.dark || o.pop || o.glow ? o.glideMs / 1000 : null;
}
/** framesAt()'s dark / pop / glow frame: a low thump (level up, highs not: the balance as many dB down), a plosive (level up across the band) or the last note's A. */
function thump(f, o) {
  f.tilt += (o.glow || 0) - (o.dark || 0);
  f.db += (o.dark || 0) + (o.pop || 0);
}
/** Note k of framesAt()'s singer, `u` s into it (t on the clock): the scoop from the note before, then (s30) the A. */
function sungAt(o, notes, k, u, t) {
  const open = o.variant === "ma" && !o.mOnly && (o.aOnly || u >= o.openAt);
  const g = o.glideMs / 1000;
  const scoop = k > 0 && u < g ? (notes[k - 1] - notes[k]) * (1 - u / g) : 0;
  const louder = ((o.topDb || 0) * o.pattern[k]) / 7 + (open ? o.stepDb : 0);
  const vib = ((o.vib || 0) / 100) * Math.sin(2 * Math.PI * 5.5 * t + (o.vibPh || 0));
  const shift = open ? o.blip / 100 + (o.flip ? 12 : 0) : 0;
  return { midi: notes[k] + scoop + vib + shift, db: -30 + louder, tilt: -30 + (open ? o.tiltStep : 0) + o.loudTilt * louder };
}
const finite = (x) => typeof x === "number" && Number.isFinite(x);
/** One pass on your own at `fps` frames a second; the facts it measured. */
function passAt(opts, fps, phase) {
  const variant = (opts && opts.variant) || "m";
  const solo = X.newSolo(variant, X.sequence(48, PATTERN));
  for (const s of framesAt(opts, fps, phase)) if (X.soloFeed(solo, s) === "done") break;
  return X.passFacts(solo, PATTERN);
}
const SLOW = [4, 5, 6, 8, 12, 16];
const PHASES = [0, 0.25, 0.5, 0.75];

test("a busy phone (4–16 frames a second): a scale at the guide's tempo lands all 9 notes as at 60; 60¢ flat, a minor third and a fifth up keep their verdicts", () => {
  // Wrong (before): each frame counted the engine's 50 ms-capped dtMs and the median
  // held five frames, so at 5 frames a second a note took 1–1.4 s to land and a
  // learner at the guide's 0.7 s a note landed 1 of 9 (6 a second: 2–3)
  assert.equal(passAt({}, 60, 0).landed, 9, "control: the sampler at 60 frames a second");
  for (const fps of SLOW) {
    for (const ph of PHASES) {
      const at = `${fps} frames a second, phase ${ph}`;
      assert.equal(passAt({}, fps, ph).landed, 9, `${at}: an in-tune scale at the guide's tempo`);
      // A note sung for half a second lands from 5 frames a second up (at 4 a second, 250 ms apart, the
      // 60 ms scoop can leave it a single clean frame, and no note lands on one)
      if (fps >= 5) assert.equal(passAt({ dur: 0.5 }, fps, ph).landed, 9, `${at}: notes of 0.5 s`);
      assert.equal(passAt({ cents: -60 }, fps, ph).landed, 0, `${at}: a scale 60¢ flat landed notes`);
      assert.equal(passAt({ noteCents: { 2: -100, 6: -100 } }, fps, ph).landed, 2, `${at}: a minor third passed for the major third`);
      assert.equal(passAt({ cents: 700 }, fps, ph).landed, 2, `${at}: a scale a fifth away landed more than its two shared notes`);
    }
  }
});

test("a busy phone: a note lands on its second frame in tune (0.2–0.4 s), not its fifth; the note before does not hold the median", () => {
  // 5 frames a second: 200 ms of wall time a frame, the engine's dtMs capped at 50
  const g = X.newGate();
  const feed = (midi, wallDtMs = 200) => X.gateFeed(g, { midi, dtMs: Math.min(50, wallDtMs), wallDtMs }, 50);
  // Still on the note that just landed (48, two semitones under): out of tune
  assert.equal(feed(48), "out");
  assert.equal(feed(48), "out");
  // Wrong: a five-frame median (one second here) still read 48 for two more frames, and 50 ms a frame took five
  assert.equal(feed(50), "in", "the first frame on the new note was read as the note before");
  assert.equal(feed(50), "lock", "two frames in tune (0.4 s of wall time) did not land the note");
  // 60 frames a second, unchanged: 200 ms in tune is not enough, 300 ms is (the five-frame median)
  const fast = X.newGate();
  let ev = "";
  for (let t = 0; t < 300; t += 1000 / 60) ev = X.gateFeed(fast, { midi: t < 50 ? 48 : 50, dtMs: 1000 / 60, wallDtMs: 1000 / 60 }, 50);
  assert.notEqual(ev, "lock", "at 60 frames a second 250 ms of the new note landed with the median's lag");
});

test("a busy phone: no note lands on one frame (the frame after a stall, one sample of a slide at 4 frames a second)", () => {
  const g = X.newGate();
  // 0.9 s without a frame (a stall), then one frame in tune: the kit counts it 0.25 s, the whole hold
  assert.equal(X.gateFeed(g, { midi: 50, dtMs: 50, wallDtMs: 900 }, 50), "in", "the frame after a stall landed a note on its own");
  assert.equal(X.gateFeed(g, { midi: 50, dtMs: 50, wallDtMs: 200 }, 50), "lock", "a second frame in tune did not land it");
  // A slide up and down the fifth (a siren) crosses each ±40¢ band in about 0.1 s: it lands nothing at
  // 60 frames a second, and at 4 a second a frame that falls in a band is one frame (250 ms)
  const siren = (fps, phase) => {
    const solo = X.newSolo("m", X.sequence(48, PATTERN));
    for (let n = 0; (n + phase) / fps < 6; n++) {
      const t = (n + phase) / fps;
      const u = (t % 2) / 2;
      const midi = 47.5 + 8 * (u < 0.5 ? 2 * u : 2 - 2 * u);
      X.soloFeed(solo, { t, dtMs: Math.min(50, n ? 1000 / fps : 0), wallDtMs: n ? 1000 / fps : 0, midi, db: -30, tilt: -30 });
    }
    return solo.landed.length;
  };
  assert.equal(siren(60, 0), 0, "control: at 60 frames a second a slide lands nothing");
  for (const ph of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) assert.equal(siren(4, ph), 0, `phase ${ph}: one frame of a slide landed a note`);
});

test("a busy phone: one frame without a pitch leaves the hold bar where it was; a breath of two frames drains it", () => {
  const g = X.newGate();
  const feed = (midi) => X.gateFeed(g, { midi, dtMs: 50, wallDtMs: 200 }, 50);
  feed(50);
  // The learner sees the hold bar (acc / holdMs) at 80 % after one frame
  assert.equal(g.acc / X.CFG.holdMs, 0.8);
  feed(null);
  // Wrong: one 200 ms frame is over the 150 ms gap, so a single dropout cleared the median and took half the bar
  assert.equal(g.acc / X.CFG.holdMs, 0.8, "one frame without a pitch drained the hold");
  feed(null);
  assert.equal(g.acc / X.CFG.holdMs, 0.4, "two frames without a pitch (0.4 s) did not drain the hold");
  assert.equal(g.hist.length, 0, "a gap of two frames kept the old pitches in the median");
});

test("s30 on a busy phone: notes of 1.5 s read their openings as at 60 (no jump, a jump, no opening); a hum, a pushed hum, an A alone or a louder hum are no opening", () => {
  // Wrong (before): 3 frames in 100 ms and 6 in 300 ms cannot be met under ~21 frames a
  // second, so every opening read "no opening from M to A was heard: start on mmm" there
  for (const fps of [5, 6, 8, 12, 16]) {
    for (const ph of PHASES) {
      const at = `${fps} frames a second, phase ${ph}`;
      // Up to 2 of 9 go unread where a frame falls in the 60 ms scoop into the note: two frames of M
      // that disagree by more than agreeCents give no pitch (their mean would carry half the scoop)
      const right = passAt({ variant: "ma", dur: 1.5 }, fps, ph);
      const opens = JSON.stringify(plain(right.notes.map((n) => n.open)));
      assert.deepEqual([right.landed, right.jumps, right.closed], [9, 0, 0], `${at}: an in-tune mmm-MA read ${opens}`);
      assert.ok(right.smoothOpens >= 7, `${at}: ${right.smoothOpens} smooth openings of 9 (${opens})`);
      const jump = passAt({ variant: "ma", dur: 1.5, blip: 50 }, fps, ph);
      assert.equal(jump.smoothOpens, 0, `${at}: a 50¢ jump at the opening read as smooth`);
      assert.ok(jump.jumps >= 7 && jump.closed === 0, `${at}: a 50¢ jump read ${jump.jumps} jumps, ${jump.closed} closed`);
      for (const wrong of [{ mOnly: true }, { stepDb: 12, tiltStep: 0 }, { aOnly: true }, { stepDb: 8, tiltStep: 0, loudTilt: 0 }]) {
        const p = passAt(Object.assign({ variant: "ma", dur: 1.5 }, wrong), fps, ph);
        assert.deepEqual([p.smoothOpens, p.closed], [0, 9], `${at}: ${JSON.stringify(wrong)} read as an opening`);
      }
    }
  }
});

test("s30 on a busy phone: with an M of 0.6 s and an A of 1.1 s every verdict is the one read at 60 frames a second", () => {
  // Two frames of M past the scoop into the note, two of A past the opening and before the glide on
  const slow = { variant: "ma", dur: 1.7, openAt: 0.6 };
  const at60 = (o) => passAt(Object.assign({}, slow, o), 60, 0);
  const verdicts = (p) => [p.landed, p.smoothOpens, p.jumps, p.closed, p.unread];
  assert.deepEqual(verdicts(at60({})), [9, 9, 0, 0, 0], "control at 60 frames a second: in tune, no jump");
  assert.deepEqual(verdicts(at60({ blip: 80 })), [9, 0, 7, 2, 0], "control at 60: an 80¢ jolt (Mi jolted up lands Fa, so both read closed)");
  for (const fps of [5, 6, 8, 12]) {
    for (const ph of PHASES) {
      for (const o of [{}, { blip: 80 }, { blip: 50 }, { blip: -50 }, { mOnly: true }]) {
        assert.deepEqual(verdicts(passAt(Object.assign({}, slow, o), fps, ph)), verdicts(at60(o)), `${fps} frames a second, phase ${ph}, ${JSON.stringify(o)}`);
      }
    }
  }
});

test("s30 on a busy phone: at the demo's 1.1 s a note the openings are heard, and at 5 frames a second an A of 0.65 s is too short to read, not judged", () => {
  for (const ph of PHASES) {
    const p = passAt({ variant: "ma" }, 5, ph);
    assert.equal(p.landed, 9);
    // Wrong (before): closed 9, "no opening from M to A was heard: start on mmm, then open", to a learner who opened
    assert.equal(p.closed, 0, `phase ${ph}: an opening sung was "not heard"`);
    // The A gives two frames past the opening (0.15 s) and before the glide (0.2 s) only when it lasts ~0.95 s:
    // with one, the opening is not read at all (a verdict on one frame would be the frame's, not the voice's)
    assert.ok(p.unread >= 8, `phase ${ph}: ${p.unread} unread, openings read from one frame of A`);
    assert.equal(p.jumps, 0);
  }
  // At 8 frames a second the same A gives two frames about half the time, at 12 always
  assert.equal(passAt({ variant: "ma" }, 12, 0).smoothOpens, 9);
});

test("s30 on a busy phone: no opening rests on one bright frame, and no pitch on one octave slip", () => {
  for (const fps of [5, 6, 8]) {
    for (const ph of PHASES) {
      const at = `${fps} frames a second, phase ${ph}`;
      // A hum with one frame 10 dB brighter in each note (a click, the lips parting): the mean of
      // two frames is 5 dB over the hum, past the 4 dB step, and the hum read as opened, smoothly
      const click = passAt({ variant: "ma", dur: 1.5, mOnly: true, bright: 0.7 }, fps, ph);
      assert.deepEqual([click.smoothOpens, click.closed], [0, 9], `${at}: one bright frame opened a hum`);
      // One A frame per note an octave up (the detector slipped): two frames that disagree give no pitch.
      // Wrong: their mean is 6 semitones up, and nine smooth openings read as 600¢ jumps
      const slip = passAt({ variant: "ma", dur: 1.5, slip: true }, fps, ph);
      assert.equal(slip.jumps, 0, `${at}: an octave slip in one frame read as a jump ${JSON.stringify(plain(slip.notes.map((n) => n.open.blipCents)))}`);
      // Control: the whole A an octave up (the voice flipped) is a jump at every rate
      const flip = passAt({ variant: "ma", dur: 1.5, flip: true }, fps, ph);
      assert.ok(flip.jumps >= 7 && flip.smoothOpens === 0, `${at}: a real octave flip read ${flip.jumps} jumps, ${flip.smoothOpens} smooth`);
    }
  }
  // An A sung again after a 0.5 s breath is a new attack: at 60 frames a second there is no M within
  // 0.3 s before it, and no frame of a slow phone is paired with one across the breath either
  for (const fps of [60, 5, 6, 8]) {
    for (const ph of PHASES) {
      const p = passAt({ variant: "ma", dur: 1.6, breath: 0.5 }, fps, ph);
      assert.equal(p.landed, 9, "precondition: the M lands each note");
      assert.equal(p.smoothOpens + p.jumps, 0, `${fps} frames a second, phase ${ph}: an A after a breath was read as an opening from the M before it`);
    }
  }
  // Controls at 60 frames a second: the median of many frames already ignores one click and one slip
  assert.equal(passAt({ variant: "ma", dur: 1.5, mOnly: true, bright: 0.7 }, 60, 0).closed, 9);
  assert.equal(passAt({ variant: "ma", dur: 1.5, slip: true }, 60, 0).smoothOpens, 9);
  assert.equal(passAt({ variant: "ma", dur: 1.5, flip: true }, 60, 0).jumps, 9);
});

test("s30 on a busy phone: a frame that straddles the vowel change, a frame 60 ms late, or frames 0.23 s apart leave each verdict the one read at 60", () => {
  const slow = { variant: "ma", dur: 1.7, openAt: 0.6 };
  const verdicts = (o, fps, ph) => {
    const p = passAt(Object.assign({}, slow, o), fps, ph);
    return [p.landed, p.smoothOpens, p.jumps, p.closed, p.unread];
  };
  // Controls at 60 frames a second: a median of 18 frames of M ignores one, and no frame comes late there
  assert.deepEqual(verdicts({ smear: 30 }, 60, 0), [9, 9, 0, 0, 0]);
  assert.deepEqual(verdicts({ smear: 40, blip: 80 }, 60, 0), [9, 0, 7, 2, 0]);
  for (const ph of PHASES) {
    // The last frame of M 30¢ up (the detector's window holds the M and the A). Wrong: the two
    // frames next to the opening disagree, and a smooth opening (or a jolt) reads "too short to read"
    for (const fps of [6, 8]) {
      assert.deepEqual(verdicts({ smear: 30 }, fps, ph), [9, 9, 0, 0, 0], `${fps} frames a second, phase ${ph}: a smooth opening`);
      assert.deepEqual(verdicts({ smear: 40, blip: 80 }, fps, ph), [9, 0, 7, 2, 0], `${fps} frames a second, phase ${ph}: an 80¢ jolt`);
    }
    // At 5 a second the 0.6 s M has three frames; where the first is in the scoop into the note
    // too, one clean frame is left and the opening is not read: never a jump, never closed
    const five = verdicts({ smear: 30 }, 5, ph);
    assert.deepEqual([five[2], five[3], five[1] + five[4]], [0, 0, 9], `phase ${ph}: ${five}`);
    assert.ok(five[1] >= 5, `phase ${ph}: ${five[1]} smooth openings of 9 read past the frame at the vowel change`);
    assert.equal(verdicts({ smear: 40, blip: 80 }, 5, ph)[1], 0, `phase ${ph}: a jolt read as smooth`);
    // One frame 60 ms late (260 ms, not 200) in the M. Wrong: a step over 0.25 s is a break, and the M is one frame
    for (const o of [{}, { blip: 80 }, { blip: 50 }]) {
      assert.deepEqual(verdicts(Object.assign({ late: 0.06 }, o), 5, ph), verdicts(o, 60, 0), `5 frames a second, phase ${ph}, one late frame, ${JSON.stringify(o)}`);
    }
    // Frames 0.227 s apart (4.4 a second). Wrong: 0.15–0.45 s after the opening holds one frame of A
    for (const o of [{}, { blip: 80 }, { blip: 50 }, { blip: -50 }, { mOnly: true }]) {
      assert.deepEqual(verdicts(o, 4.4, ph), verdicts(o, 60, 0), `4.4 frames a second, phase ${ph}, ${JSON.stringify(o)}`);
    }
  }
  // A breath of 0.5 s is still a break at 4.4 a second (a step and a half is 0.34 s)
  for (const ph of PHASES) {
    const p = passAt({ variant: "ma", dur: 1.6, breath: 0.5 }, 4.4, ph);
    assert.equal(p.smoothOpens + p.jumps, 0, `phase ${ph}: an A after a breath read as an opening at 4.4 frames a second`);
  }
});

test("a busy phone: a frame after a stall at 60 frames a second counts at most 75 ms, and the median still holds the frames before it", () => {
  const fast = (g, midi, wallDtMs = 1000 / 60) => X.gateFeed(g, { midi, dtMs: Math.min(50, wallDtMs), wallDtMs }, 50);
  // One frame in tune, then a 240 ms stall and one more frame in tune: 17 ms of audio apart, so about one
  // 43 ms analysis window. Wrong: the stall frame counted its 240 ms, and two frames landed the note
  const a = X.newGate();
  assert.equal(fast(a, 50), "in");
  assert.equal(fast(a, 50, 240), "in", "a note landed on a frame and the frame after a stall");
  assert.ok(Math.abs(a.acc - (1000 / 60 + 75)) < 1e-9, `the stall frame counted ${a.acc - 1000 / 60} ms, not 75`);
  // Half a second 60¢ flat, a stall, then two frames in tune: the median still holds the flat frames.
  // Wrong: the stall cleared the median, the stall frame stood alone and its neighbour 17 ms later landed it
  const b = X.newGate();
  for (let i = 0; i < 30; i++) fast(b, 49.4);
  assert.deepEqual([fast(b, 50, 240), fast(b, 50)], ["out", "out"], "a stall let two frames in tune outvote half a second flat");
  // Control: a slow phone keeps its own step (200 ms a frame, 250 after a stall: no more than twice the step)
  const c = X.newGate();
  X.gateFeed(c, { midi: 50, dtMs: 50, wallDtMs: 200 }, 50);
  X.gateFeed(c, { midi: 50, dtMs: 50, wallDtMs: 400 }, 50);
  assert.equal(c.acc, 450, "a slow phone's frame after a stall lost its wall time");
});

test("a busy phone: at 8–12 frames a second the median pools a frame and the one before, so a wide vibrato lands as at 60 and a flat one still does not", () => {
  // A ±50¢ vibrato at 5.5 Hz (a classical one): two frames 0.08–0.125 s apart are about half a
  // vibrato apart, and their mean is near the note. Wrong (each frame alone under ~13 a second):
  // frames past ±40¢ drain the hold and 1–3 of 9 notes land at 10–12 frames a second
  assert.equal(passAt({ vib: 50 }, 60, 0).landed, 9, "control at 60 frames a second");
  for (const fps of [8, 10, 12]) {
    for (const ph of PHASES) {
      for (const vibPh of [0, 1.3, 2.6, 3.9, 5.2]) {
        assert.equal(passAt({ vib: 50, vibPh }, fps, ph).landed, 9, `${fps} frames a second, phase ${ph}, vibrato phase ${vibPh}`);
        assert.equal(passAt({ cents: -55, vib: 25, vibPh }, fps, ph).landed, 0, `${fps} frames a second, phase ${ph}: 55¢ flat with a ±25¢ vibrato landed`);
      }
    }
  }
});

test("s30 on a busy phone: a vibrato the frames cannot follow (a ±30¢ one at 5–10 frames a second, ±50¢ at 12–16) reads no opening at all, never a jump; a steady voice still reads as at 60", () => {
  const slow = { variant: "ma", dur: 1.7, openAt: 0.6 };
  const at = (o, fps, ph) => passAt(Object.assign({}, slow, o), fps, ph);
  // Control at 60 frames a second: a ±30¢ vibrato opens smoothly 9 times
  assert.deepEqual([at({ vib: 30 }, 60, 0).smoothOpens, at({ vib: 30 }, 60, 0).wavering], [9, false]);
  for (const fps of [5, 6, 8, 10]) {
    for (const ph of PHASES) {
      for (const vibPh of [0, 1.3, 2.6, 3.9, 5.2]) {
        // 5 frames a second sample a 5.5 Hz vibrato as a 0.5 Hz drift: the M's two frames and the A's
        // differ by up to 60¢. Wrong: 3–4 of 9 smooth openings read "the pitch jumped as you opened"
        const p = at({ vib: 30, vibPh }, fps, ph);
        const why = `${fps} frames a second, phase ${ph}, vibrato phase ${vibPh}`;
        assert.deepEqual([p.landed, p.smoothOpens, p.jumps, p.wavering], [9, 0, 0, true], `${why}: ${JSON.stringify(plain(p.notes.map((n) => n.open.blipCents)))}`);
        assert.equal(X.measured(p), false, `${why}: Stop would write a count read through the vibrato`);
      }
      // A steady voice is not wavering: no jump reads 9 smooth, a 50¢ jump 9 jumps
      assert.deepEqual([at({}, fps, ph).smoothOpens, at({}, fps, ph).wavering], [9, false], `${fps} frames a second, phase ${ph}: a steady opening`);
      assert.deepEqual([at({ blip: 50 }, fps, ph).jumps, at({ blip: 50 }, fps, ph).wavering], [9, false], `${fps} frames a second, phase ${ph}: a 50¢ jump`);
    }
  }
  // 12–16 frames a second follow the vibrato, but a 0.3 s window holds 4–5 frames: a ±30¢ one reads as at
  // 60, a ±50¢ one (a classical vibrato) is not read. Wrong: it read 2–4 of 9 smooth openings as jumps
  assert.equal(at({ vib: 50 }, 60, 0).smoothOpens, 9, "control: ±50¢ at 60 frames a second");
  for (const fps of [12, 14, 16]) {
    for (const ph of PHASES) {
      for (const vibPh of [0, 1.3, 2.6, 3.9, 5.2]) {
        const why = `${fps} frames a second, phase ${ph}, vibrato phase ${vibPh}`;
        const wide = at({ vib: 50, vibPh }, fps, ph);
        assert.deepEqual([wide.jumps, wide.wavering], [0, true], `${why}: ±50¢ ${JSON.stringify(plain(wide.notes.map((n) => n.open.blipCents)))}`);
        assert.deepEqual([at({ vib: 30, vibPh }, fps, ph).smoothOpens, at({ vib: 30, vibPh }, fps, ph).wavering], [9, false], `${why}: ±30¢`);
      }
    }
  }
});

/** No opening on any note: every one read closed, or at 4 frames a second up to 4 not judged (an unclear start). */
function noOpening(p, fps, why) {
  assert.equal(p.smoothOpens + p.jumps, 0, `${why} read as opened`);
  if (fps > 4) assert.equal(p.closed, 9, `${why}: ${p.closed} of 9 read 'no opening'`);
  else assert.ok(p.closed + p.unread === 9 && p.unread <= 4, `${why}: ${p.closed} closed, ${p.unread} not judged`);
}

test("s30 on a busy phone: one dark or loud frame at a note's start does not lower the bar, so a hum or a pushed hum still reads no opening", () => {
  // The first frame past the scoop a low thump (8 dB up, its balance 8 dB darker). Below ~13 frames a
  // second the note's start is two frames; wrong: their mean set the bar, 4 dB under the hum, and a
  // hum read as 8–9 smooth openings (a pushed hum, +12 dB with no vowel change, needed 6 dB)
  for (const fps of [4, 5, 6, 8, 12, 60]) {
    for (const ph of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const why = `${fps} frames a second, phase ${ph}`;
      const hum = passAt({ variant: "ma", dur: 1.7, mOnly: true, dark: 8 }, fps, ph);
      assert.deepEqual([hum.landed, hum.smoothOpens, hum.closed], [9, 0, 9], `${why}: a hum with one dark frame read as opened`);
      // At 4 a second the M can hold one frame (the thump), then the push: an M of one frame before an A
      // looks the same (headOf: unclear), so 2–4 of 9 starts are not judged there, never an opening
      const pushed = passAt({ variant: "ma", dur: 1.7, stepDb: 12, tiltStep: 0, dark: 6 }, fps, ph);
      noOpening(pushed, fps, `${why}: a pushed hum with one dark frame`);
      // A plosive 12 dB louder across the band: wrong, the mean of two levels set the start 6 dB up, the
      // push looked 6 dB smaller, and its own brightening (0.5 dB per dB) passed for an opening
      const pop = passAt({ variant: "ma", dur: 1.7, stepDb: 12, tiltStep: 0, pop: 12 }, fps, ph);
      noOpening(pop, fps, `${why}: a pushed hum after one loud frame`);
      // Control: the same dark frame before a real opening leaves it read (the other frame sets the bar)
      if (fps >= 5) assert.equal(passAt({ variant: "ma", dur: 1.7, openAt: 0.6, dark: 8 }, fps, ph).smoothOpens, 9, `${why}: an opening after one dark frame`);
    }
  }
});

test("s30 on a busy phone: a first frame that still holds the last note's A does not raise the bar, so a real opening is still heard", () => {
  // An A 6 dB brighter than its M (Chromium's voice: 5–9 dB), and the first frame past the scoop
  // 6 dB brighter still (in Chromium at 5 frames a second it is 1.5–4.5 dB after a higher note).
  // Wrong: the brighter of the two head frames set the bar (or their mean, half of it), and every
  // opening read "not heard" at 5–6 frames a second (4–7 of 9 at 8–12)
  const opens = { variant: "ma", dur: 1.7, openAt: 0.6, tiltStep: 6 };
  for (const fps of [4, 5, 6, 8, 12, 60]) {
    for (const ph of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const why = `${fps} frames a second, phase ${ph}`;
      assert.equal(passAt(opens, fps, ph).smoothOpens, 9, `${why}: precondition, the opening is read without the bright frame`);
      const p = passAt(Object.assign({ glow: 6 }, opens), fps, ph);
      // At 4–5 a second the third frame of an M of 0.6 s can be the A already: the M is one frame between
      // two brighter ones, and that note's start is not judged (headOf: unclear), so the pass writes no
      // count. Wrong (before): the brighter frame set the bar, 2–8 openings of 9 read "not heard: start on
      // mmm, then open" for a singer who opened every note, and Stop wrote 1–7
      assert.ok(p.smoothOpens >= (fps <= 5 ? 1 : 9), `${why}: a bright first frame hid the openings (${p.smoothOpens} of 9 smooth)`);
      assert.deepEqual([p.jumps, p.closed], [0, 0], `${why}: an opening read as a jump or 'not heard'`);
      assert.equal(X.measured(p), p.unread === 0, `${why}: ${p.unread} starts not judged, and the pass ${X.measured(p) ? "was" : "was not"} written`);
      // Control: the bright frame opens nothing by itself (a hum after it is still no opening)
      assert.equal(passAt({ variant: "ma", dur: 1.7, mOnly: true, glow: 6 }, fps, ph).smoothOpens, 0, `${why}: a hum read as opened`);
    }
  }
});

test("s30 on a busy phone: frames ±15 % irregular still leave two frames of A to read, so no opening reads 'too short' at 5–12 frames a second", () => {
  // The A is read for as many frame steps as two frames need and half a step more. Wrong: exactly two
  // steps, and a frame that came early left one frame of A in the window: 1–2 openings a pass read
  // "too short to read" at 5 frames a second, 0–3 at 6 (in Chromium, now and then the last note)
  for (const fps of [5, 6, 8, 12, 60]) {
    for (const ph of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const why = `${fps} frames a second, phase ${ph}`;
      const p = passAt({ variant: "ma", dur: 1.7, openAt: 0.6, jitter: 0.15 }, fps, ph);
      assert.deepEqual([p.landed, p.smoothOpens, p.unread], [9, 9, 0], `${why}: an in-tune mmm-MA read 'too short'`);
      // Control: the longer window still reads a 50¢ jump as a jump, never as smooth
      const j = passAt({ variant: "ma", dur: 1.7, openAt: 0.6, blip: 50, jitter: 0.15 }, fps, ph);
      assert.deepEqual([j.smoothOpens, j.jumps], [0, 9], `${why}: a 50¢ jump`);
    }
  }
});

test("s29 on a busy phone: 'louder as it went up' needs more than a few frames' level noise; at 60 nothing changes", () => {
  // ±2 dB of frame-to-frame level noise. At 5–12 frames a second a note has 3–8 frames.
  // Wrong: the medians of 3 carried the noise, and a natural +8 dB top read "louder" (at 6 frames a
  // second in every phase here)
  for (const fps of [5, 6, 8, 12]) {
    for (const ph of PHASES) {
      const why = `${fps} frames a second, phase ${ph}`;
      const natural = passAt({ topDb: 8, wobble: 2 }, fps, ph);
      assert.equal(natural.landed, 9);
      assert.equal(natural.level.louder, false, `${why}: a natural +8 dB top read louder ${JSON.stringify(plain(natural.level))}`);
      // A clear push still reads (the lesson's louder singer is +14 dB)
      assert.equal(passAt({ topDb: 14, wobble: 2 }, fps, ph).level.louder, true, `${why}: a +14 dB top was not flagged`);
    }
  }
  // At 60 frames a second (42 frames a note) no margin is added: +10 dB is flagged and +8 is not, noise or not
  for (const wobble of [0, 2]) {
    assert.equal(passAt({ topDb: 10, wobble }, 60, 0).level.louder, true);
    assert.equal(passAt({ topDb: 8, wobble }, 60, 0).level.louder, false);
    assert.equal(passAt({ topDb: 10, wobble }, 60, 0).level.margin, 0);
  }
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

/* —— The third review of the slow-phone work —— */

/** One pass on your own over the given frames. */
function passOf(variant, frames) {
  const solo = X.newSolo(variant, X.sequence(48, PATTERN));
  for (const s of frames) if (X.soloFeed(solo, s) === "done") break;
  return X.passFacts(solo, PATTERN);
}
/** passOf() through step 3's own entry: a frame marked `listening` comes while a reference sounds. */
function passWith(variant, frames) {
  const solo = X.newSolo(variant, X.sequence(48, PATTERN));
  for (const s of frames) if (X.soloStep(solo, s, !!s.listening) === "done") break;
  return X.passFacts(solo, PATTERN);
}
/**
 * Frames with `sec` seconds cut in at `at` s: the voice waits and goes on after. With `fps`, frames come
 * during the cut, marked `listening` (a reference sounding); with 0, none come (the device stalled).
 */
function withReference(frames, at, sec, fps) {
  const out = frames.map((f) => (f.t > at ? Object.assign({}, f, { t: f.t + sec }) : f));
  const during = [];
  for (let t = at + 1 / (fps || 1); fps && t < at + sec; t += 1 / fps) during.push({ t, dtMs: 50, wallDtMs: 1000 / fps, midi: null, db: -120, tilt: null, processed: false, listening: true });
  const k = out.findIndex((f) => f.t > at);
  return k < 0 ? out.concat(during) : out.slice(0, k).concat(during, out.slice(k));
}
/** A 60 frames a second stream kept in a repeating pattern of steps (frames in pairs: [1, 11] is 17 ms, then 183 ms), its wall times redone. */
function paced(frames, pattern, off = 0) {
  const out = [];
  let prev = null;
  for (let i = off, k = 0; i < frames.length; i += pattern[k++ % pattern.length]) {
    const f = Object.assign({}, frames[i]);
    const wall = prev == null ? 0 : (f.t - prev) * 1000;
    prev = f.t;
    out.push(Object.assign(f, { wallDtMs: wall, dtMs: Math.min(50, wall) }));
  }
  return out;
}
/** Seeded frame-to-frame noise on the high/low balance (dB), as a real microphone gives. */
function balanceNoise(frames, sd, seed) {
  let x = seed;
  const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  return frames.map((f) => (finite(f.tilt) ? Object.assign({}, f, { tilt: f.tilt + sd * Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd()) }) : f));
}

test("a busy phone: at 7–9 frames a second one frame in tune does not land a note for a 60¢-flat voice; two frames in tune do", () => {
  for (const fps of [6.7, 7, 7.5, 8, 9]) {
    const ms = 1000 / fps;
    const run = (cents) => {
      const g = X.newGate();
      return cents.map((c) => X.gateFeed(g, { midi: 50 + c / 100, dtMs: Math.min(50, ms), wallDtMs: ms }, 50));
    };
    // Wrong: the pool is this frame and the one before (their mean), so one frame at the note made two verdicts in tune
    for (const glitch of [0, 20, 60]) assert.ok(!run([-60, -60, -60, glitch, -60, -60, -60]).includes("lock"), `${fps} fps: one frame at ${glitch}¢ landed a 60¢-flat note`);
    // Control: two frames in tune land it
    assert.ok(run([-60, -60, 0, 0, 0, 0]).includes("lock"), `${fps} fps: two frames in tune did not land the note`);
  }
});

test("s30 at the guide's tempo on a slow phone: one opening the frames could not read leaves the pass unmeasured, so Stop writes no smoothOpens at 4–10 frames a second", () => {
  // The demo's 1.1 s notes, an A of 0.65 s: at 5 a second most As hold too few frames to read.
  // Wrong (before): one or two read openings with seven unread wrote a count of 1–2 (8 a second: 4–6);
  // at 9–10 a second a pass with one opening missed wrote 8
  let one = 0;
  for (const fps of [4, 5, 6, 7, 8, 9, 10]) {
    for (const ph of PHASES) {
      for (const jitter of [0, 0.1]) {
        const p = passAt({ variant: "ma", jitter }, fps, ph);
        const at = `${fps} frames a second, phase ${ph}, jitter ${jitter}: ${p.smoothOpens} smooth, ${p.unread} unread`;
        assert.equal(p.landed, 9, `${at} (precondition: every note landed)`);
        if (fps <= 8) assert.ok(p.unread > 0, `${at} (precondition: the frames missed an A)`);
        if (p.unread === 1) one += 1;
        assert.deepEqual([p.sparse, X.measured(p)], [p.unread > 0, p.unread === 0], at);
        assert.equal(plain(X.stopPatches("ma", [p], {})).smoothOpens, p.unread ? undefined : 9, `${at}: a count the device could not read was written`);
      }
    }
  }
  assert.ok(one >= 2, `precondition: passes with exactly one opening unread (${one})`);
  // Control: at 60 a second two openings left too late to read are the learner's, and the pass is measured
  const late = framesAt({ variant: "ma" }, 60, 0).map((f) => {
    const k = Math.floor((f.t - 0.3) / 1.1);
    const u = f.t - 0.3 - k * 1.1;
    return (k === 2 || k === 5) && finite(f.tilt) && u < 0.95 ? Object.assign({}, f, { tilt: -30, db: -30, midi: 48 + PATTERN[k] }) : f;
  });
  const p = passOf("ma", late);
  assert.deepEqual([p.smoothOpens, p.unread, p.sparse], [7, 2, false], "control: two late openings at 60 frames a second");
  assert.equal(plain(X.stopPatches("ma", [p], {})).smoothOpens, 7, "control: a pass measured at 60 frames a second is written");
});

test("s30 on a slow phone: two frames of one M that differ by frame-to-frame noise still set the start; an M of one frame between brighter ones is not judged", () => {
  const note = (frames) => frames.map(([tilt, db], i) => ({ t: 0.3 + i * 0.2, midi: 48, tilt, db, dtMs: 50, wallDtMs: 200 }));
  const A = [-20, -27];
  // 5 frames a second: two frames of M 2.5 dB apart in balance (noise), then the A 10 dB brighter.
  // Wrong: the darker frame was taken for an M of one frame and the start not judged (with 2 dB of
  // balance noise that withheld a right singer's count in 7–11 more passes of 20 at 5–12 a second)
  const noisy = X.openingFacts(note([[-30, -30], [-27.5, -30], A, A, A, A, A, A]), 48);
  assert.deepEqual([noisy.found, noisy.readable, noisy.smooth], [true, true, true], JSON.stringify(plain(noisy)));
  // A first frame still holding the last note's A (6 dB brighter), one frame of M, then the A: not judged.
  // Wrong (before): the brighter frame set the bar and the opening read "not heard"
  const lone = X.openingFacts(note([[-24, -30], [-30, -30], A, A, A, A, A, A]), 48);
  assert.deepEqual([lone.found, lone.readable], [true, false], JSON.stringify(plain(lone)));
  // Control: a low thump (louder and darker) before one frame of M and the A is passed over, and read
  const thump = X.openingFacts(note([[-38, -22], [-30, -30], A, A, A, A, A, A]), 48);
  assert.deepEqual([thump.found, thump.readable, thump.smooth], [true, true, true], JSON.stringify(plain(thump)));
});

test("s29 under ~3 frames a second: notes the frames could not land leave the pass unmeasured; from 3.2 a second a right singer writes 9", () => {
  // The guide's 0.7 s notes. Wrong (before): a right singer landed 0.3 notes a pass at 2 frames a second,
  // 1.7 at 2.5 and 3.75 at 2.7, and Stop wrote that low count as measured
  for (const fps of [2, 2.5, 2.7, 3]) {
    for (const ph of PHASES) {
      const p = passAt({}, fps, ph);
      const at = `${fps} frames a second, phase ${ph}: ${p.landed} landed`;
      assert.deepEqual([p.sparse, X.measured(p)], [true, false], at);
      assert.equal(plain(X.stopPatches("m", [p], {})).scaleNotes, undefined, `${at}: a count the device could not land was written`);
    }
  }
  // A reference that sounds mid-pass (a piano key) feeds no frame while it sounds, and the time it
  // sounds is no frame step: at 3.5 a second a 3 s reference leaves 9 notes written. Wrong: the step
  // across it counted, the mean read 0.40 s, and 9 notes went unwritten
  for (const ph of PHASES) {
    const p = passWith("m", withReference(framesAt({}, 3.5, ph), 4, 3, 3.5));
    assert.deepEqual([p.landed, p.sparse, plain(X.stopPatches("m", [p], {})).scaleNotes], [9, false, 9], `3.5 frames a second with a 3 s reference, phase ${ph}`);
    // Control: the same 3 s with no reference sounding is the device stalling, and it counts
    const stalled = passWith("m", withReference(framesAt({}, 3.5, ph), 4, 3, 0));
    assert.deepEqual([stalled.sparse, plain(X.stopPatches("m", [stalled], {})).scaleNotes], [true, undefined], `control: a 3 s stall at 3.5 frames a second, phase ${ph}`);
  }
  // Control: from 3.2 a second every note lands and the pass is written; 60¢ flat still lands nothing
  for (const fps of [3.2, 4, 60]) {
    for (const ph of PHASES) {
      const p = passAt({}, fps, ph);
      assert.deepEqual([p.landed, p.sparse, plain(X.stopPatches("m", [p], {})).scaleNotes], [9, false, 9], `control: ${fps} frames a second, phase ${ph}`);
      assert.equal(passAt({ cents: -60 }, fps, ph).landed, 0, `control: ${fps} frames a second, 60¢ flat`);
    }
  }
});

test("s29 on frames a second or more apart: every step counts, so the pass is unmeasured and Stop writes no count", () => {
  // Wrong (before): steps of a second or more were taken for a reference sounding and left out, so the
  // mean step was null, the pass read as not sparse, and Stop wrote what the frames chose to land
  const cells = [];
  for (const [gap, dur] of [[1, 1.5], [1.1, 1.5], [1.1, 2.4], [1.5, 2.4]]) {
    for (const ph of PHASES) {
      const p = passAt({ dur }, 1 / gap, ph);
      cells.push(p);
      const at = `frames ${gap} s apart, ${dur} s notes, phase ${ph}: ${p.landed} landed`;
      assert.deepEqual([p.sparse, X.measured(p)], [true, false], at);
      assert.equal(plain(X.stopPatches("m", [p], {})).scaleNotes, undefined, `${at}: a count the device could not land was written`);
    }
  }
  assert.ok(cells.some((p) => p.landed > 0), "the frames land notes, so a count could be written");
  // Control: the same 2.4 s notes at 4 frames a second land 9 and are written
  for (const ph of PHASES) {
    const p = passAt({ dur: 2.4 }, 4, ph);
    assert.deepEqual([p.landed, p.sparse, plain(X.stopPatches("m", [p], {})).scaleNotes], [9, false, 9], `control: 4 frames a second, phase ${ph}`);
  }
});

test("s30 on a slow phone: a note the gate heard a frame late keeps its M, so a right singer's opening is never 'not heard' at 6–12 frames a second; at 4–5 an unclear start is not judged", () => {
  // 1.7 s notes, the M 0.45 s. The gate's median of two pooled the scoop frame, the note arrived a frame
  // late, and at 6–7 a second its one M frame met the A: the A set the bar. Wrong: "no opening heard" on
  // 0.5 of 9 notes a pass at 6–7 a second (3 at 4), written as missed
  for (const fps of [4, 5, 6, 7, 8, 10, 12]) {
    for (const ph of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
      const p = passAt({ variant: "ma", dur: 1.7 }, fps, ph);
      const at = `${fps} frames a second, phase ${ph}: ${p.smoothOpens} smooth, ${p.closed} not heard, ${p.unread} not judged`;
      assert.equal(p.closed, 0, at);
      if (fps >= 6) assert.equal(p.smoothOpens, 9, at);
      // Wrong-singer control: a hum keeps 'no opening' on every note (the frames taken back are on the note, dark)
      assert.equal(passAt({ variant: "ma", dur: 1.7, mOnly: true }, fps, ph).closed, 9, `${at}: a hum read as opened`);
    }
  }
  // A semitone below, the last note's A sung 50¢ sharp is 50¢ from this note: it stays the last note's
  for (const ph of PHASES) {
    const jump = passAt({ variant: "ma", dur: 1.5, blip: 50 }, 5, ph);
    assert.ok(jump.jumps >= 7 && jump.closed === 0, `5 frames a second, phase ${ph}: a 50¢ jump read ${jump.jumps} jumps, ${jump.closed} not heard`);
  }
});

test("a page that draws in pairs (17 ms, then 183 ms: 5 a second on average) is timed by its two-frame span: s30 reads every opening and s29 lands every note", () => {
  // Wrong: the median step (17 ms) asked for 60 a second's counts in 0.3 s (s30 read 1–2 openings of 9),
  // and the gate credited the 183 ms frame twice the 17 ms before it (s29 landed 3.7 of 9 at 4 a second)
  for (const pattern of [[1, 11], [2, 10], [1, 14], [1, 6], [1, 9]]) {
    for (const off of [0, 3, 7]) {
      const at = `pairs ${pattern.join("/")}, offset ${off}`;
      const s30 = passOf("ma", paced(framesAt({ variant: "ma", dur: 1.7, openAt: 0.6 }, 60, 0), pattern, off));
      assert.deepEqual([s30.landed, s30.smoothOpens], [9, 9], `${at}: an in-tune mmm-MA read ${s30.smoothOpens} openings`);
      const jump = passOf("ma", paced(framesAt({ variant: "ma", dur: 1.7, openAt: 0.6, blip: 50 }, 60, 0), pattern, off));
      assert.equal(jump.smoothOpens, 0, `${at}: a 50¢ jump read as smooth`);
      assert.equal(passOf("m", paced(framesAt({}, 60, 0), pattern, off)).landed, 9, `${at}: an in-tune scale`);
      assert.equal(passOf("m", paced(framesAt({ cents: -60 }, 60, 0), pattern, off)).landed, 0, `${at}: a scale 60¢ flat landed`);
    }
  }
});

test("s30 at 8–40 frames a second: two to four frames of balance noise over a hum are no opening; the note must stay open, and an A does", () => {
  // 2 dB of frame-to-frame noise on the balance. Wrong: a run of 2–4 frames 4 dB over the hum read an
  // opening, and Stop wrote 1 in 4–36 passes of 60 at 8–30 frames a second (1–2 at 60)
  for (const fps of [8, 12, 16, 20, 24, 30, 40]) {
    for (const dur of [1.1, 1.7]) {
      let wrote = 0;
      let right = 0;
      for (let i = 0; i < 60; i++) {
        const o = { variant: "ma", dur, jitter: (i % 3) * 0.1 };
        const hum = passOf("ma", balanceNoise(framesAt(Object.assign({ mOnly: true }, o), fps, (i * 0.37) % 1), 2, 1000 + 7919 * i));
        if (plain(X.stopPatches("ma", [hum], {})).smoothOpens != null) wrote += 1;
        const sung = passOf("ma", balanceNoise(framesAt(o, fps, (i * 0.37) % 1), 2, 1000 + 7919 * i));
        if (fps >= 16 && sung.smoothOpens === 9) right += 1;
      }
      assert.ok(wrote <= 8, `${fps} frames a second, ${dur} s notes: a hum wrote an opening in ${wrote} of 60 passes`);
      if (fps >= 16) assert.equal(right, 60, `${fps} frames a second, ${dur} s notes: an in-tune mmm-MA read 9 openings in ${right} of 60`);
    }
  }
});

test("a dropout among frames 13 a second and up does not age the gate's pool: at 60 a second 133 ms of no pitch keeps the five frames before it; at 5 a second each frame stands alone", () => {
  // Wrong: the pool aged on the dropout's frames and kept one of five, so two frames 90¢ off moved the median out
  const feed = (g, ms, cents) => X.gateFeed(g, { midi: cents == null ? null : 50 + cents / 100, dtMs: Math.min(50, ms), wallDtMs: ms }, 50);
  const g = X.newGate();
  for (let i = 0; i < 5; i++) feed(g, 1000 / 60, 0);
  for (let i = 0; i < 8; i++) assert.equal(feed(g, 1000 / 60, null), "gap");
  assert.equal(feed(g, 1000 / 60, 90), "in", "60 frames a second: a 133 ms dropout cleared the pool");
  assert.equal(feed(g, 1000 / 60, 90), "in", "60 frames a second: a 133 ms dropout aged the pool down to the frames after it");
  // Control: past gapMs (150 ms) the pool is cleared, so the frame stands alone
  const h = X.newGate();
  for (let i = 0; i < 5; i++) feed(h, 1000 / 60, 0);
  for (let i = 0; i < 10; i++) feed(h, 1000 / 60, null);
  assert.equal(feed(h, 1000 / 60, 90), "out", "control: a 167 ms gap clears the pool");
  // Control: at 5 a second a dropout frame (200 ms) ages the pool as any frame does
  const k = X.newGate();
  feed(k, 200, 0);
  feed(k, 200, null);
  assert.equal(feed(k, 200, 90), "out", "control: at 5 frames a second each frame stands alone");
});
