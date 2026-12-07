// s34 I → A on one note (js/modes/vowel-bridge.js, mode vowelBridge).
//
// The decision logic runs here without a page: the kit's pure half
// (js/modes/class-kit.js, VTClassScoring) and the mode's (VTClassLogic.vowelBridge)
// in one vm context. Every test pairs the right behaviour with a wrong one
// the code must reject, on synthetic breaths at 60 frames a second (the
// engine's rate): pitch, level before the MIC slider, the LPC second formant
// and the 1.6–3.2 vs 0.5–1.25 kHz balance, as the browser side feeds them.
//   - an I opened to A on the note with the A's own +4 dB is clean
//   - a 50¢ jump (up or down) at the opening is flagged, 25¢ is not
//   - louder is not an opening: the I held and made louder never reads as A
//   - the A +7 or +9 dB over the I reads "louder"; +5 dB is the A's own extra
//   - the browser's automatic gain: the level is not compared at all, and an
//     opening read only from the balance is not judged (a fade is not credited)
//   - an I off the note by 60¢ fails, 30¢ passes, an octave up is the same note
//   - above 300 Hz (no formants) the balance reads the opening; I → E is no A,
//     not even a Spanish /e/ in the low tail (F2 1650 Hz); a bright /a/ (1550) is
//   - softer is not an opening either: an I sung 8 dB softer lowers the balance
//     by its loudness tilt alone and must not read as A
//   - one stray formant reading does not move the change
//   - a breath starts only at an onset after quiet (the piano's note is never
//     read), a cough does not count, a breath ends at a 300 ms silence
//   - Stop writes the clean count and the effort, never the "same space" rating.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function load() {
  const win = {};
  const ctx = { window: win, console, Math };
  runInNewContext(read("js/modes/class-kit.js"), ctx);
  runInNewContext(read("js/modes/vowel-bridge.js"), ctx);
  return { X: win.VTClassLogic.vowelBridge, S: win.VTClassScoring };
}
const { X, S } = load();
/** Objects made in the vm context, as plain data (their prototypes are the context's own). */
const plain = (x) => JSON.parse(JSON.stringify(x));
const FPS = 60;
const DT = 1000 / FPS;

/**
 * One breath as the microphone frames describe it: 0.3 s of quiet, the I,
 * a 0.25 s glide, the A, then 0.6 s of silence. Every number is an option so
 * each test changes one thing:
 *   midi, cents (the whole breath off), octave, blip (cents the pitch moves
 *   at the opening), stepDb (the A over the I), f2i / f2a (Hz), balI / balA
 *   (dB), tilt (dB the balance rises per dB louder: the spectrum's loudness
 *   tilt), noF2 (no formant readings: a pitch above 300 Hz), f2OnlyI (formants
 *   in the I only), louderOnly (no vowel change: the I goes on, stepDb louder),
 *   aOnly (an A from the start), processed (automatic gain), evened (the
 *   gain evened the level out: db stays put while the balance still tilts by
 *   stepDb), outlier (one F2 reading of 900 Hz in the I at this many
 *   seconds), t0 (start time).
 * Formant readings jitter ±2 % and the balance ±0.5 dB, deterministically.
 */
function breath(opts) {
  const o = Object.assign(
    { midi: 48, cents: 0, octave: 0, blip: 0, stepDb: 4, f2i: 2200, f2a: 1250, balI: 12, balA: -10, tilt: 0, iSec: 1.2, glideSec: 0.25, aSec: 1.6, noF2: false, f2OnlyI: false, louderOnly: false, aOnly: false, processed: false, evened: false, outlier: null, t0: 0 },
    opts
  );
  const out = [];
  let t = o.t0;
  let k = 0;
  const quiet = (sec) => {
    const end = t + sec;
    while (t < end - 1e-9) {
      out.push({ t, dtMs: DT, midi: null, db: -120, f2: null, bal: null, processed: o.processed });
      t += DT / 1000;
    }
  };
  /** u: 0 = the I, 1 = the A. */
  const voice = (sec, u0, u1, part) => {
    const start = t;
    const end = t + sec;
    while (t < end - 1e-9) {
      const u = o.aOnly ? 1 : u0 + ((u1 - u0) * (t - start)) / sec;
      const v = o.louderOnly ? 0 : u;
      k += 1;
      const jit = Math.sin(k * 1.7);
      let f2 = o.f2i * Math.pow(o.f2a / o.f2i, v) * (1 + 0.02 * jit);
      if (o.noF2 || (o.f2OnlyI && part !== "i")) f2 = null;
      if (o.outlier != null && part === "i" && Math.abs(t - start - o.outlier) < DT / 2000) f2 = 900;
      out.push({
        t,
        dtMs: DT,
        midi: o.midi + 12 * o.octave + (o.cents + o.blip * u) / 100,
        db: -30 + (o.evened ? 0 : o.stepDb * u),
        f2,
        // tilt: the balance's own rise per dB of level (louder is brighter)
        bal: o.balI == null ? null : o.balI + (o.balA - o.balI) * v + o.tilt * o.stepDb * u + 0.5 * jit,
        processed: o.processed
      });
      t += DT / 1000;
    }
  };
  quiet(0.3);
  voice(o.iSec, 0, 0, "i");
  voice(o.glideSec, 0, 1, "glide");
  voice(o.aSec, 1, 1, "a");
  quiet(0.6);
  return out;
}

/** One breath fed to a fresh rep until it ends; its facts (plain data). */
function sing(opts, midi = 48) {
  const rep = X.newRep(midi, false);
  let ev = "";
  for (const s of breath(opts)) {
    ev = X.repFeed(rep, s);
    if (ev === "end") break;
  }
  assert.equal(ev, "end", "the breath did not end (precondition)");
  return plain(X.repFacts(rep, 0));
}

/* —— A clean opening, and what it is measured against —— */

test("a clean I → A: the vowel opens on F2, the change is found mid-glide, no jump, the A's own +4 dB is not 'louder'", () => {
  const f = sing({});
  assert.equal(f.measure, "f2");
  assert.equal(f.found, true);
  // Onset at 0.3 s, the I 1.2 s, the glide's midpoint 0.125 s later
  assert.ok(Math.abs(f.at - (0.3 + 1.2 + 0.125)) < 0.08, `change found at ${f.at}`);
  assert.ok(Math.abs(f.f2i - 2200) < 60 && Math.abs(f.f2a - 1250) < 40, `ends ${f.f2i} → ${f.f2a}`);
  assert.equal(f.blipCents, 0);
  assert.ok(Math.abs(f.stepDb - 4) < 0.6, `level step ${f.stepDb}`);
  assert.equal(f.pushed, false);
  assert.equal(f.inTune, true);
  assert.equal(f.reason, "clean");
  assert.equal(f.clean, true);
});

test("a 50¢ pitch jump at the opening is flagged, up or down; 25¢ is not", () => {
  const up = sing({ blip: 50 });
  assert.equal(up.found, true);
  assert.equal(up.blipCents, 50);
  assert.equal(up.jump, true, "a 50¢ jump read as smooth");
  assert.equal(up.reason, "jump");
  assert.equal(up.clean, false);
  // "The pitch dropping as the mouth opens"
  const down = sing({ blip: -50 });
  assert.equal(down.reason, "jump", "a 50¢ drop read as smooth");
  const small = sing({ blip: 25 });
  assert.equal(small.blipCents, 25);
  assert.equal(small.jump, false);
  assert.equal(small.clean, true, "a 25¢ move across the opening was not accepted");
});

test("louder is not an opening: the I held 10 dB louder reads no opening; +5 dB louder on the I does not either", () => {
  const loud = sing({ louderOnly: true, stepDb: 10 });
  assert.equal(loud.measure, "f2");
  assert.equal(loud.found, false, "a louder I was read as the vowel opening");
  assert.equal(loud.reason, "noOpen");
  assert.equal(loud.clean, false);
  const mild = sing({ louderOnly: true, stepDb: 5 });
  assert.equal(mild.found, false);
  assert.equal(mild.clean, false, "an I made 5 dB louder counted as a clean I → A");
  // An A from the start: no I to open from
  assert.equal(sing({ aOnly: true }).found, false);
});

test("the A pushed: +7 and +9 dB over the I read 'louder'; +5 dB is the A's own extra and counts", () => {
  for (const db of [7, 9]) {
    const f = sing({ stepDb: db });
    assert.ok(Math.abs(f.stepDb - db) < 0.6, `level step ${f.stepDb} for ${db}`);
    assert.equal(f.pushed, true, `+${db} dB was not called louder`);
    assert.equal(f.reason, "pushed");
    assert.equal(f.clean, false);
  }
  const own = sing({ stepDb: 5 });
  assert.equal(own.pushed, false, "the A's own +5 dB was called pushing");
  assert.equal(own.clean, true);
});

test("automatic gain on: the level is not compared — +12 dB is not called louder and the opening still counts", () => {
  const f = sing({ stepDb: 12, processed: true });
  assert.equal(f.levelJudged, false);
  assert.equal(f.pushed, false, "a level read through automatic gain was judged");
  assert.equal(f.clean, true);
  // The same breath with the gain left alone is judged
  const judged = sing({ stepDb: 12 });
  assert.equal(judged.levelJudged, true);
  assert.equal(judged.pushed, true);
  const pass = X.newPass([48]);
  for (const s of breath({ processed: true })) if (X.passFeed(pass, s) === "done") break;
  assert.equal(plain(X.passSummary(pass)).levelJudged, false);
});

/** A one-note pass of one breath; its summary (plain data). */
function passOf(opts) {
  const pass = X.newPass([48]);
  for (const s of breath(opts)) if (X.passFeed(pass, s) === "done") break;
  return plain(X.passSummary(pass));
}

test("automatic gain on: an I that only fades, read from the balance (above 300 Hz), is not credited as an opening, nor held against; F2 is still judged", () => {
  // The I alone, 8 dB softer: the spectrum tilts down ~1 dB/dB (tilt 1)
  const fade = { noF2: true, louderOnly: true, stepDb: -8, tilt: 1 };
  // Negative control, the level trusted: the tilt is taken out, no opening
  assert.equal(sing(fade).reason, "noOpen", "precondition: the fade is caught with the level trusted");
  // The gain evens the fade's level out but not its tilt
  const agc = sing({ ...fade, processed: true, evened: true });
  assert.equal(agc.measure, "bal");
  assert.equal(agc.levelJudged, false);
  assert.ok(agc.balI - agc.balA > 6, `precondition: the balance fell ${agc.balI - agc.balA} dB`);
  assert.equal(agc.found, false, "an I that faded under automatic gain was read as opening to A");
  assert.equal(agc.clean, false);
  // Abstained, not a miss: "noOpen" would hold a breath it cannot read against the learner
  assert.equal(agc.judgeable, false);
  assert.equal(agc.reason, "autoGain");
  // The finding's repro as written (the level step still in the frames): the same
  assert.equal(sing({ ...fade, processed: true }).reason, "autoGain");
  // The cost: a real I → A above 300 Hz under automatic gain is not credited either
  assert.equal(sing({ noF2: true, processed: true }).reason, "autoGain");
  // Controls: F2 under automatic gain is still judged, both ways
  const f2 = sing({ processed: true, evened: true, stepDb: -8, tilt: 1 });
  assert.equal(f2.measure, "f2");
  assert.equal(f2.reason, "clean", "an F2 opening under automatic gain was not credited");
  assert.equal(sing({ processed: true, evened: true, louderOnly: true, stepDb: -8, tilt: 1 }).reason, "noOpen");
  // The level trusted, above 300 Hz: a real opening is still found
  assert.equal(sing({ noF2: true }).found, true);
  // Stop: a pass of such breaths is no measured zero; the same fade with the level trusted is
  const abstained = passOf({ ...fade, processed: true, evened: true });
  assert.deepEqual([abstained.sung, abstained.read, abstained.clean], [1, 0, 0]);
  assert.deepEqual(plain(X.stopPatches([abstained], { effort: 3 })), { effort: 3 }, "an unjudged breath was written as a measured zero");
  assert.deepEqual(plain(X.stopPatches([passOf(fade)], { effort: 3 })), { cleanOpens: 0, effort: 3 });
});

test("the note: the I 60¢ flat is off the note, 30¢ flat is in tune; an octave up is the same note, a tone up is not", () => {
  const flat = sing({ cents: -60 });
  assert.equal(flat.found, true);
  assert.equal(flat.centsBefore, -60);
  assert.equal(flat.inTune, false);
  assert.equal(flat.reason, "offNote");
  assert.equal(flat.clean, false);
  const near = sing({ cents: -30 });
  assert.equal(near.inTune, true);
  assert.equal(near.clean, true);
  const octave = sing({ octave: 1 });
  assert.equal(octave.centsBefore, 0);
  assert.equal(octave.clean, true, "an I → A sung an octave up was not the same note");
  const tone = sing({ midi: 50 }, 48);
  assert.equal(tone.reason, "offNote", "D3 sung for C3 counted");
  // The I on the note and the A sagging 50¢ is the jump, said first
  assert.equal(sing({ blip: -50 }).reason, "jump");
});

test("above 300 Hz (no formants) the balance reads the opening; F2 in the I only falls back to it too", () => {
  const hi = sing({ noF2: true });
  assert.equal(hi.measure, "bal");
  assert.equal(hi.found, true, "no opening read without formants");
  assert.equal(hi.clean, true);
  assert.ok(Math.abs(hi.balI - 12) < 1 && Math.abs(hi.balA + 10) < 1);
  const mixed = sing({ f2OnlyI: true });
  assert.equal(mixed.measure, "bal");
  assert.equal(mixed.clean, true);
  // A balance that falls only 3 dB is no opening
  const flat = sing({ noF2: true, balA: 9 });
  assert.equal(flat.found, false);
  assert.equal(flat.clean, false);
  // No reading at all: not measured, not a failed opening
  const none = sing({ noF2: true, balI: null, balA: null });
  assert.equal(none.measure, null);
  assert.equal(none.reason, "unread");
});

test("I → E is not an opening to A, even an /e/ in the low tail (1650 Hz); an /a/ as high as 1550 Hz is", () => {
  // Spanish men (Chládková, Escudero & Boersma 2011): /i/ 2195, /e/ 1832, /a/ 1389 Hz
  const e = sing({ f2i: 2195, f2a: 1832 });
  assert.equal(e.measure, "f2");
  assert.equal(e.found, false, "an I → E was taken for an I → A");
  assert.equal(e.clean, false);
  // An /e/ 1.5 SD under the mean: F2 falls 25 % (ln 0.285)
  const lowE = sing({ f2i: 2195, f2a: 1650 });
  assert.equal(lowE.found, false, "an I → E with a low /e/ counted as opening to A");
  assert.equal(lowE.reason, "noOpen");
  assert.equal(sing({ f2i: 2195, f2a: 1389 }).clean, true, "the mean Spanish I → A did not count");
  // A bright /a/ (F2 falls 29 %, ln 0.348) still counts
  const brightA = sing({ f2i: 2195, f2a: 1550 });
  assert.equal(brightA.found, true, "an /a/ with a high F2 was not an opening");
  assert.equal(brightA.clean, true);
});

test("the balance (above 300 Hz): an I sung 8 dB softer is not an opening, though softer alone lowers the balance; a softer real I → A still is", () => {
  // Softer tilts the spectrum down about 1 dB per dB (tilt 1): the I alone, 8 dB softer
  const softer = sing({ noF2: true, louderOnly: true, stepDb: -8, tilt: 1 });
  assert.equal(softer.measure, "bal");
  assert.ok(softer.balI - softer.balA > 6, `precondition: the balance fell ${softer.balI - softer.balA} dB`);
  assert.equal(softer.found, false, "an I sung softer was read as opening to A");
  assert.equal(softer.clean, false);
  // A real I → A sung 6 dB softer opens all the same
  const realSoft = sing({ noF2: true, stepDb: -6, tilt: 1 });
  assert.equal(realSoft.found, true, "a softer I → A was not an opening");
  assert.equal(realSoft.clean, true);
  // Louder alone raises the balance: never an opening
  assert.equal(sing({ noF2: true, louderOnly: true, stepDb: 10, tilt: 1 }).found, false);
  // The formants do not tilt with level: an I → A on F2 sung 8 dB softer is clean
  assert.equal(sing({ stepDb: -8, tilt: 1 }).clean, true);
});

test("one stray F2 reading of 900 Hz in the I does not move the change", () => {
  const f = sing({ outlier: 0.5 });
  assert.equal(f.found, true);
  assert.ok(f.at > 0.3 + 1.2, `the change was put at a stray reading (${f.at})`);
  assert.equal(f.clean, true);
});

/* —— When a breath starts and ends —— */

test("a breath starts only at an onset after 150 ms of quiet: a voice already on is 'early' and nothing of it is read", () => {
  const rep = X.newRep(48, false);
  const v = (t) => ({ t, dtMs: DT, midi: 48, db: -30, f2: 2200, bal: 12 });
  const q = (t) => ({ t, dtMs: DT, midi: null, db: -120 });
  // The gate opens on a voice that began during the piano's note
  assert.equal(X.repFeed(rep, v(0)), "early");
  assert.equal(X.repFeed(rep, v(0.016)), "early");
  assert.equal(rep.started, false);
  assert.equal(rep.frames.length, 0);
  // 100 ms of quiet is not yet a breath taken
  let t = 0.033;
  for (; t < 0.133; t += DT / 1000) X.repFeed(rep, q(t));
  assert.equal(X.repFeed(rep, v(t)), "early");
  // 200 ms of quiet, then the onset
  for (let u = 0; u < 0.2; u += DT / 1000) X.repFeed(rep, q((t += DT / 1000)));
  assert.equal(X.repFeed(rep, v((t += DT / 1000))), "sing");
  assert.equal(rep.started, true);
});

test("while the note sounds only the quiet is tracked: the piano in the microphone never starts a breath", () => {
  const pass = X.newPass([48, 50, 52]);
  // The piano's note heard through the speaker: pitched, loud, 1.2 s
  for (let t = 0; t < 1.2; t += DT / 1000) X.passListen(pass, { t, dtMs: DT, midi: 48, db: -25, f2: 2000, bal: 0 });
  assert.equal(pass.rep.started, false);
  assert.equal(pass.reps.length, 0);
  // The learner was not quiet before the gate opened: a voice now is early
  assert.equal(X.passFeed(pass, { t: 1.25, dtMs: DT, midi: 48, db: -30 }), "early");
  // Quiet during the note, then a breath after it: read
  const ok = X.newPass([48]);
  for (let t = 0; t < 1.2; t += DT / 1000) X.passListen(ok, { t, dtMs: DT, midi: null, db: -120 });
  let ev = "";
  for (const s of breath({ t0: 1.2 })) {
    ev = X.passFeed(ok, s);
    if (ev === "done") break;
  }
  assert.equal(ev, "done");
  assert.equal(ok.reps.length, 1);
  assert.equal(ok.reps[0].clean, true);
});

test("a cough (0.3 s) then silence is not a breath; a 250 ms gap inside a breath does not end it, 300 ms does; 8 s is the cap", () => {
  const rep = X.newRep(48, true);
  let t = 0;
  const step = (midi) => {
    const ev = X.repFeed(rep, { t, dtMs: DT, midi, db: midi == null ? -120 : -30 });
    t += DT / 1000;
    return ev;
  };
  for (let i = 0; i < 18; i++) step(48);
  const evs = [];
  for (let i = 0; i < 20; i++) evs.push(step(null));
  assert.ok(evs.includes("reset"), "a cough followed by silence ended as a breath");
  assert.ok(!evs.includes("end"));
  assert.equal(rep.started, false);
  // A breath of 1 s, a 250 ms gap, 1 s more, then 300 ms of silence
  const long = X.newRep(48, true);
  t = 0;
  const feed = (midi, sec) => {
    let ev = "";
    const end = t + sec;
    while (t < end - 1e-9) {
      ev = X.repFeed(long, { t, dtMs: DT, midi, db: -30 });
      t += DT / 1000;
      if (ev === "end") return ev;
    }
    return ev;
  };
  assert.equal(feed(48, 1), "sing");
  assert.equal(feed(null, 0.25), "sing", "a 250 ms gap ended the breath");
  assert.equal(feed(48, 1), "sing");
  assert.equal(feed(null, 0.35), "end");
  const held = X.newRep(48, true);
  t = 0;
  let ev = "";
  while (t < 9 && ev !== "end") {
    ev = X.repFeed(held, { t, dtMs: DT, midi: 48, db: -30 });
    t += DT / 1000;
  }
  assert.equal(ev, "end");
  assert.ok(t >= 8 && t < 8.1, `the cap ended the breath at ${t}`);
});

test("a pass: three breaths, each after its note, then done; Stop mid-breath reads a long one and drops a short one", () => {
  const pass = X.newPass([48, 50, 52]);
  const evs = [];
  let t = 0;
  [48, 50, 52].forEach((m, i) => {
    for (let u = 0; u < 1.2; u += DT / 1000) X.passListen(pass, { t: t + u, dtMs: DT, midi: null, db: -120 });
    t += 1.2;
    for (const s of breath({ midi: m, t0: t, blip: i === 1 ? 60 : 0 })) {
      const ev = X.passFeed(pass, s);
      t = s.t;
      if (ev === "end" || ev === "done") {
        evs.push(ev);
        break;
      }
    }
  });
  assert.deepEqual(evs, ["end", "end", "done"]);
  const sum = plain(X.passSummary(pass));
  assert.equal(sum.sung, 3);
  assert.equal(sum.read, 3);
  assert.equal(sum.clean, 2, "the D3 breath with a 60¢ jump counted");
  assert.equal(sum.jumps, 1);
  assert.deepEqual(sum.reps.map((r) => r.midi), [48, 50, 52]);
  assert.equal(X.passFeed(pass, { t: t + 1, dtMs: DT, midi: 52, db: -30 }), "done");
  // Stop during a breath: 1.5 s sung is read, 0.4 s is dropped
  const cut = X.newPass([48, 50, 52]);
  for (const s of breath({}).filter((s) => s.t < 1.8)) X.passFeed(cut, s);
  X.passClose(cut);
  assert.equal(cut.reps.length, 1);
  assert.equal(cut.done, true);
  const short = X.newPass([48, 50, 52]);
  for (const s of breath({}).filter((s) => s.t < 0.7)) X.passFeed(short, s);
  X.passClose(short);
  assert.equal(short.reps.length, 0);
});

/* —— What Stop writes —— */

test("Stop writes the clean openings summed over passes and the effort, never the 'same space' rating", () => {
  const self = { effort: 4, sameSpace: 5, flags: { pain: false } };
  const p = plain(X.stopPatches([{ read: 3, clean: 2 }, { read: 3, clean: 3 }], self));
  assert.deepEqual(p, { cleanOpens: 5, effort: 4 });
  // Breaths read, none clean: a measured zero
  assert.deepEqual(plain(X.stopPatches([{ read: 2, clean: 0 }], {})), { cleanOpens: 0 });
  // Sung but never read (no vowel reading): nothing measured, only the effort
  assert.deepEqual(plain(X.stopPatches([{ read: 0, clean: 0 }], { effort: 2 })), { effort: 2 });
  assert.deepEqual(plain(X.stopPatches([], {})), {});
  assert.deepEqual(plain(X.stopPatches([], { effort: null })), {});
});

/* —— The live picture and the frame gates —— */

test("live opening: 0 on the I, about 1 on the learner's own A; a typical A stands in before one was heard; louder alone stays 0", () => {
  const frames = breath({});
  const iOnly = frames.filter((s) => s.t < 1.2);
  const p0 = X.liveProgress(iOnly, null);
  assert.ok(p0 < 0.1, `the I reads ${p0}`);
  const lastA = { f2: 1250, bal: -10 };
  const p1 = X.liveProgress(frames.filter((s) => s.t < 2.8), lastA);
  assert.ok(p1 > 0.9, `the learner's own A reads ${p1}`);
  // Before any A of theirs: the kit's typical A (1090 Hz) is the 100 %
  const pTyp = X.liveProgress(frames.filter((s) => s.t < 2.8), null);
  assert.ok(pTyp > 0.65 && pTyp < 0.9, `against a typical A: ${pTyp}`);
  const loud = X.liveProgress(breath({ louderOnly: true, stepDb: 10 }).filter((s) => s.t < 2.8), lastA);
  assert.ok(loud < 0.1, `louder alone reads ${loud} open`);
  // No formants: the balance, once an A of theirs is known
  const bal = breath({ noF2: true }).filter((s) => s.t < 2.8);
  assert.equal(X.liveProgress(bal, null), null);
  assert.ok(X.liveProgress(bal, lastA) > 0.9);
  const a = plain(X.lastAOf([sing({})], null));
  assert.ok(Math.abs(a.f2 - 1250) < 40);
  assert.deepEqual(plain(X.lastAOf([sing({ louderOnly: true })], { f2: 1300, bal: null })), { f2: 1300, bal: null });
});

test("the high/low balance: an I-like spectrum reads high, an A-like one low; a narrow-band rate reads nothing", () => {
  const n = 2048;
  const sr = 48000;
  const spec = (peaks) => {
    const pow = new Float64Array(n / 2).fill(1e-9);
    peaks.forEach(([hz, p]) => {
      pow[Math.round(hz / (sr / n))] = p;
    });
    return { pow, n };
  };
  const iLike = X.balanceOf(spec([[300, 1], [2200, 0.3], [2900, 0.2]]), sr);
  const aLike = X.balanceOf(spec([[700, 1], [1200, 0.6], [2600, 0.02]]), sr);
  assert.ok(iLike > 0, `I balance ${iLike}`);
  assert.ok(aLike < -10, `A balance ${aLike}`);
  assert.ok(iLike - aLike > 15);
  assert.equal(X.balanceOf(spec([[700, 1]]), 8000), null);
});

test("frame gate: formants up to 300 Hz, the balance above; nothing 20 dB under the learner's level or unvoiced", () => {
  assert.equal(X.readGate({ midi: 48, db: -30 }, 131, -30), "both");
  assert.equal(X.readGate({ midi: 64, db: -30 }, 330, -30), "bal");
  // A breath's quiet tail, 22 dB under the learner's level: not read
  assert.equal(X.readGate({ midi: 48, db: -52 }, 131, -30), "none");
  // The I of a learner who pushes the A 13 dB: the median sits on the loud
  // A, and the I must still be read, or the push would read "unread"
  assert.equal(X.readGate({ midi: 48, db: -30 }, 131, -17), "both");
  assert.equal(X.readGate({ midi: null, db: -30 }, null, -30), "none");
  assert.equal(X.readGate({ midi: 48, db: -30 }, 131, null), "both");
});

/* —— The lesson's material —— */

test("material: C3 D3 E3 in the learner's octave; the demo voice opens I to A at 40 % of each 3 s breath, the piano doubling it", () => {
  assert.deepEqual(plain(X.sequence(0)), [48, 50, 52]);
  assert.deepEqual(plain(X.sequence(1)), [60, 62, 64]);
  const demo = plain(X.demoEvents([48, 50, 52]));
  const voices = demo.filter((e) => e.kind === "voice");
  assert.deepEqual(voices.map((v) => v.midi), [48, 50, 52]);
  voices.forEach((v) => {
    assert.deepEqual([v.vowel, v.toVowel, v.dur], ["i", "a", 3]);
    assert.ok(Math.abs(v.glideAt - 0.4) < 1e-9, `glide at ${v.glideAt}`);
  });
  const piano = demo.filter((e) => e.kind === "piano");
  assert.deepEqual(piano.map((p) => [p.at, p.midi]), voices.map((v) => [v.at, v.midi]));
  assert.ok(piano.every((p) => p.vel <= 0.25), "the piano is not soft under the demo voice");
  assert.deepEqual(voices.map((v) => v.at), [0, 3.8, 7.6]);
  // Step 2: the first note alone, then the guide 1.4 s in
  const guide = plain(X.guideEvents([48, 50, 52]));
  assert.deepEqual([guide[0].kind, guide[0].at, guide[0].midi], ["piano", 0, 48]);
  assert.equal(guide.filter((e) => e.kind === "voice")[0].at, 1.4);
  assert.deepEqual(plain(X.cueEvents(50)), [{ at: 0, dur: 1.2, midi: 50, kind: "piano", vel: 0.42 }]);
  // Where the guide is
  assert.deepEqual(plain(X.repAt(1, 0, 3)), { k: 0, phase: "i" });
  assert.deepEqual(plain(X.repAt(1.5, 0, 3)), { k: 0, phase: "a" });
  assert.deepEqual(plain(X.repAt(3.2, 0, 3)), { k: 0, phase: "rest" });
  assert.deepEqual(plain(X.repAt(4, 0, 3)), { k: 1, phase: "i" });
  assert.deepEqual(plain(X.repAt(1, 1.4, 3)), { k: -1, phase: "lead" });
  assert.deepEqual(plain(X.repAt(12, 0, 3)), { k: 3, phase: "end" });
  // The kit's own vowel progress is what the live picture uses
  assert.equal(S.vowelProgress(2200, 2200, 1250), 0);
});
