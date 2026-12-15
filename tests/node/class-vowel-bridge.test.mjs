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

/* —— A slow phone: frames 0.12–0.25 s apart, often unevenly (review RV58) —— */

// The engine analyses one frame per animation frame: on a busy phone 4–8 a
// second, most steps short and a few long. Its dtMs is capped at 50 ms (the
// signal features), so a lesson that counted time from it saw a 3 s breath
// at 5 frames a second as 0.75 s: a false start, read never. The breath
// counts wall time from the samples' own t instead, each count on its safe
// side; a reading window whose own seconds are thin takes the three readings
// nearest its anchor; under 12.5 frames a second a pitch call that sparse
// frames could flip is not made. Every test here feeds the engine's capped
// dtMs too, so a count that still read it would show.

/** A seeded uniform 0–1 source (the same frames on every run). */
function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
/**
 * Frame times from `phase` (0–1 of a frame) up to `end`, `fps` a second on
 * average: "even" (a steady rate), "skew" (a busy main thread: most steps
 * 0.4–1 of the mean, a long exponential tail; median ≈ 0.8 of the mean) or
 * "longtail" (85 % of steps 0.8 of the mean, 15 % 2.13 of it), seeded.
 */
function frameTimes(fps, phase, end, sched = "even", seed = 1) {
  const P = 1 / fps;
  const r = seeded(seed * 7919 + 17);
  const out = [];
  for (let t = phase * P; t < end; ) {
    out.push(t);
    if (sched === "skew") t += P * (0.4 - 0.6 * Math.log(1 - r()));
    else if (sched === "longtail") t += r() < 0.85 ? P * 0.8 : P * 2.1333;
    else t += P;
  }
  return out;
}
/**
 * A learner's note as frames fall on it: the cue (1.2 s) is listened through
 * (quiet, or the piano in the mic with `bleed`), the voice starts `wait` s
 * after it (or 0.5 s before its end with `early`), so the onset lands between
 * two frames. The voice is continuous: the I, a `glideSec` glide, the A (or a
 * `cough` of that many seconds, a `breakSec` silence at the change), with
 * `vib` cents of vibrato at `vibHz` (phase `vibPh`), a `sag` of that many
 * cents from 0.1 s before the glide's end for `sagSec`, a `shift` [cents,
 * from, sec] of the pitch from `from` s after the glide's start (before it,
 * negative) for `sec`, a pitch dropout on every frame `dropAt` [from, to)
 * s after the onset, every `dropEvery`-th
 * frame a pitch dropout, and white reading noise (F2 ±2 %, balance ±0.5 dB).
 * `times`: the frame times (frameTimes; even at `fps` by default).
 */
function slowTake(fps, phase, opts) {
  const o = Object.assign(
    { midi: 48, cents: 0, blip: 0, stepDb: 4, f2i: 2200, f2a: 1250, balI: 12, balA: -10, tilt: 0, iSec: 1.2, glideSec: 0.25, aSec: 1.6, noF2: false, louderOnly: false, vib: 0, vibHz: 5.5, vibPh: 0.7, sag: 0, sagSec: 0, shift: null, dropAt: null, dropEvery: 0, cough: null, breakSec: 0, bleed: false, early: false, wait: 0.35, times: null },
    opts
  );
  const dur = o.iSec + o.glideSec + o.aSec + o.breakSec;
  const onset = o.early ? 0.7 : 1.2 + o.wait;
  const out = [];
  let prev = null;
  (o.times || frameTimes(fps, phase, onset + dur + 1.5)).forEach((t, k) => {
    const quiet = { midi: null, db: -120, f2: null, bal: null };
    const piano = o.bleed && t < 1.2 ? { midi: 48, db: -25, f2: 2000, bal: 0 } : null;
    const s = piano || (o.bleed ? null : slowVoice(o, t - onset, k, dur)) || quiet;
    out.push(Object.assign({ t, dtMs: Math.min(50, prev == null ? 1000 / fps : 1000 * (t - prev)), processed: false, listen: t < 1.2 }, s));
    prev = t;
  });
  return out;
}
/** Whether slowTake's frame k, `x` s after the onset, is a pitch dropout (o.dropAt, o.dropEvery). */
function droppedAt(o, x, k) {
  return !!(o.dropAt && x >= o.dropAt[0] && x < o.dropAt[1]) || !!(o.dropEvery && k % o.dropEvery === o.dropEvery - 1);
}
/** slowTake's voice `x` s after its onset, frame k: null where silent. */
function slowVoice(o, x, k, dur) {
  if (x < 0 || x >= (o.cough != null ? o.cough : dur)) return null;
  if (o.breakSec && x >= o.iSec && x < o.iSec + o.breakSec) return null;
  if (droppedAt(o, x, k)) return { midi: null, db: -45, f2: null, bal: null };
  const noise = (k2) => 2 * (Math.abs(Math.sin(x * 9137.13 + k2) * 43758.5453) % 1) - 1;
  const y = o.breakSec && x >= o.iSec ? x - o.breakSec : x;
  const u = o.cough != null || y < o.iSec ? 0 : Math.min(1, (y - o.iSec) / o.glideSec);
  const v = o.louderOnly ? 0 : u;
  return {
    midi: o.midi + (o.cents + o.blip * u + sagAt(o, y) + o.vib * Math.sin(2 * Math.PI * o.vibHz * x + o.vibPh)) / 100,
    db: -30 + o.stepDb * u,
    f2: o.noF2 ? null : o.f2i * Math.pow(o.f2a / o.f2i, v) * (1 + 0.02 * noise(0.3)),
    bal: o.balI + (o.balA - o.balI) * v + o.tilt * o.stepDb * u + 0.5 * noise(1.9)
  };
}
/** The sag (cents) `y` s into the voice: from 0.1 s before the glide's end for o.sagSec; o.shift where it holds. */
function sagAt(o, y) {
  const after = y - o.iSec - o.glideSec;
  const sag = o.sag && after >= -0.1 && after < o.sagSec ? o.sag : 0;
  if (!o.shift) return sag;
  const [cents, from, sec] = o.shift;
  const g = y - o.iSec;
  return sag + (g >= from && g < from + sec ? cents : 0);
}
/** One note of a pass at `fps`: the breath's facts, or what stopped it (reset, early, none). */
function slowNote(fps, phase, opts) {
  const pass = X.newPass([48]);
  const evs = [];
  for (const s of slowTake(fps, phase, opts)) {
    if (s.listen) X.passListen(pass, s);
    else evs.push(X.passFeed(pass, s));
    if (pass.done) break;
  }
  if (pass.reps.length) return Object.assign(plain(pass.reps[0]), { summary: plain(X.passSummary(pass)) });
  return { reason: evs.includes("reset") ? "reset" : evs.includes("early") ? "early" : pass.rep.started ? "open" : "none" };
}
const SLOW = [4, 5, 6, 8, 12, 16];
const SPARSE = [4, 5, 6, 8];
const PHASES = [0, 0.13, 0.29, 0.41, 0.58, 0.72, 0.87];
/** Every reason a singer reads at these frame rates and phases, counted. */
function reasonsAt(rates, opts) {
  const n = {};
  for (const fps of rates)
    for (const ph of PHASES) {
      const r = slowNote(fps, ph, opts).reason;
      n[r] = (n[r] || 0) + 1;
    }
  return n;
}
/** Reasons that are a measured miss (written against the learner), counted. */
const MISSES = ["noOpen", "short", "offNote", "jump", "pushed"];
function misses(n) {
  return MISSES.reduce((s, k) => s + (n[k] || 0), 0);
}
/** Every reason under uneven frames: `sched` at these mean rates, 12 seeds × 2 onset delays each. */
function reasonsUneven(sched, rates, opts) {
  const n = {};
  for (const fps of rates)
    for (let seed = 1; seed <= 12; seed++)
      for (const wait of [0.3, 0.47]) {
        const times = frameTimes(fps, (seed % 7) / 7, 1.2 + wait + 5, sched, seed);
        const r = slowNote(fps, 0, Object.assign({ wait, times }, opts)).reason;
        n[r] = (n[r] || 0) + 1;
      }
  return n;
}

test("5 frames a second: a 3 s breath counts about 3 s sung, not 0.75 s, and its clean I → A counts at 4–16 frames a second", () => {
  // The defect, as RV58 measured it: 50 ms a frame is 0.75 s for 3 s at 5 frames a second
  for (const fps of [5, 4]) {
    const f = slowNote(fps, 0.3, {});
    // At most the sound's own 3.05 s and the onset frame's 50 ms, to 0.1 s
    assert.ok(f.voicedSec >= 2.4 && f.voicedSec <= 3.1, `${fps} fps: a 3.05 s breath counted ${f.voicedSec} s sung`);
    assert.equal(f.reason, "clean", `${fps} fps: ${JSON.stringify(f)}`);
    assert.equal(f.summary.read, 1);
  }
  // Every rate and phase, F2 and the balance alike; and a shorter I (0.8 s)
  for (const opts of [{}, { noF2: true }, { iSec: 0.8 }]) {
    assert.deepEqual(reasonsAt(SLOW, opts), { clean: SLOW.length * PHASES.length }, `a clean I → A missed: ${JSON.stringify(opts)}`);
  }
  // The engine's own rate is as before
  const f60 = slowNote(60, 0.5, {});
  assert.equal(f60.reason, "clean");
  assert.ok(Math.abs(f60.voicedSec - 3) < 0.1, `60 fps: ${f60.voicedSec} s`);
});

test("4–16 frames a second: louder-not-open, an I → E (even a low /e/), a 60¢ jump, an A pushed +12 dB, an I 60¢ flat and a softer I keep their verdicts", () => {
  const all = SLOW.length * PHASES.length;
  const cases = [
    ["louder, never open", { louderOnly: true, stepDb: 10 }, "noOpen"],
    ["I → E, the low tail /e/ (F2 1650 Hz)", { f2i: 2195, f2a: 1650 }, "noOpen"],
    ["I → E, the mean /e/", { f2i: 2195, f2a: 1832 }, "noOpen"],
    ["a 60¢ drop at the opening", { blip: -60 }, "jump"],
    ["the A 12 dB over the I", { stepDb: 12 }, "pushed"],
    ["the I 60¢ flat", { cents: -60 }, "offNote"],
    ["an I sung 8 dB softer (the balance)", { noF2: true, louderOnly: true, stepDb: -8, tilt: 1 }, "noOpen"]
  ];
  for (const [name, opts, want] of cases) {
    // Control: the same singer at the engine's rate
    assert.equal(slowNote(60, 0.5, opts).reason, want, `precondition at 60 fps: ${name}`);
    assert.deepEqual(reasonsAt(SLOW, opts), { [want]: all }, `${name}: not "${want}" on a slow phone`);
  }
});

test("uneven frames (a busy phone: most steps short, a few long) at 5–8 a second on average: a clean I → A is never a measured miss, and no wrong singer reads clean", () => {
  for (const sched of ["skew", "longtail"]) {
    // Precondition: the steps really are uneven (the median well under the mean, some over 1.5 × it)
    const t = frameTimes(6, 0, 30, sched, 3);
    const steps = t.slice(1).map((x, k) => x - t[k]);
    const mean = (t[t.length - 1] - t[0]) / steps.length;
    assert.ok(S.median(steps) < 0.85 * mean && steps.some((d) => d > 1.5 * mean), `${sched}: not uneven`);
    // Right: clean, or (a long step over a window) not judged; never a miss. Wrong (old windows, RV58): "too short" or "unread"
    const right = reasonsUneven(sched, [5, 6, 8], {});
    assert.equal(misses(right) + (right.unread || 0), 0, `${sched}: a clean I → A read as a miss: ${JSON.stringify(right)}`);
    assert.ok(right.clean >= 60, `${sched}: a clean I → A counted in only ${right.clean} of 72: ${JSON.stringify(right)}`);
    // A pitch dropout on every third frame as well: a window short of readings stretches up to 1 s, so most takes are
    // still judged (not judged: 9–11 of 72; wrong, a stretch of 0.8 s, 22–23)
    const drops = reasonsUneven(sched, [5, 6, 8], { dropEvery: 3 });
    assert.equal(misses(drops) + (drops.unread || 0), 0, `${sched}, dropouts: ${JSON.stringify(drops)}`);
    assert.ok((drops.slow || 0) <= 14, `${sched}, dropouts: ${drops.slow} of 72 not judged: ${JSON.stringify(drops)}`);
    // Wrong singers: never clean (an A pushed +12 dB, a 60¢ jump, louder-not-open)
    for (const [name, opts, want] of [
      ["the A 12 dB over the I", { stepDb: 12 }, "pushed"],
      ["a 60¢ drop at the opening", { blip: -60 }, "jump"],
      ["louder, never open", { louderOnly: true, stepDb: 10 }, "noOpen"]
    ]) {
      const n = reasonsUneven(sched, [5, 6, 8], opts);
      assert.equal(n.clean || 0, 0, `${sched}: ${name} read clean: ${JSON.stringify(n)}`);
      assert.ok((n[want] || 0) >= 60, `${sched}: ${name} read "${want}" in only ${n[want] || 0} of 72: ${JSON.stringify(n)}`);
    }
  }
});

test("a cough is no breath at any frame rate: 0.3, 0.5 and 0.75 s then silence reset; the sung time counted never passes the sound's own", () => {
  for (const cough of [0.3, 0.5, 0.75]) {
    assert.deepEqual(reasonsAt([...SLOW, 30, 60], { cough }), { reset: (SLOW.length + 2) * PHASES.length }, `a ${cough} s cough was read as a breath`);
  }
  // Wrong (a sample credited with its whole step, the quiet before it included): a 0.75 s sound at 5 frames a second reads 0.8 s
  for (const fps of [4, 5, 6]) {
    for (const ph of PHASES) {
      const rep = X.newRep(48, true);
      let most = 0;
      for (const s of slowTake(fps, ph, { cough: 0.75 })) {
        if (s.listen) continue;
        X.repFeed(rep, s);
        most = Math.max(most, rep.voicedMs);
      }
      assert.ok(most <= 750 + 1e-6, `${fps} fps, phase ${ph}: ${most} ms counted for 750 ms of sound`);
    }
  }
});

test("20–60 frames a second with the pitch dropping out now and then: a short breath counts as before (each voiced frame its whole step), never reset as a cough", () => {
  // A 1.25 s breath (0.5 s I, 0.5 s A), every 7th frame a pitch dropout (14 %)
  const opts = { iSec: 0.5, aSec: 0.5, dropEvery: 7 };
  // The engine's own count (each voiced frame its capped dtMs) for the same frames
  for (const fps of [60, 30, 20]) {
    for (const ph of PHASES) {
      const rep = X.newRep(48, true);
      let engine = 0;
      let started = false;
      for (const s of slowTake(fps, ph, opts)) {
        if (s.listen) continue;
        X.repFeed(rep, s);
        started = started || rep.started;
        if (started && s.midi != null && rep.started) engine += s.dtMs;
        if (!rep.started && started) break;
      }
      // Wrong (only a step between two voiced frames counted): each dropout costs two steps, 1.25 s reads under 0.8 s
      assert.ok(rep.voicedMs >= engine - 1, `${fps} fps, phase ${ph}: ${rep.voicedMs} ms counted, the engine's own ${engine}`);
    }
    assert.deepEqual(reasonsAt([fps], opts), { clean: PHASES.length }, `${fps} fps: a 1.25 s breath with dropouts was not read clean`);
  }
});

test("the quiet before an onset takes two quiet frames: one dropout frame in a voice already on is no breath taken, two are", () => {
  // 5 frames a second: a voice on when the gate opens, then frames 0.2 s apart
  const run = (pattern) => {
    const rep = X.newRep(48, false);
    return pattern.map((on, k) => X.repFeed(rep, { t: 2 + 0.2 * k, dtMs: 50, midi: on ? 48 : null, db: on ? -30 : -120, f2: on ? 2200 : null, bal: on ? 12 : null }));
  };
  // One frame without a pitch (a detector dropout, 0.2 s after the last): 200 ms by its step, but one frame
  assert.deepEqual(run([1, 1, 0, 1]), ["early", "early", "wait", "early"], "one dropout frame read as 150 ms of quiet");
  // Two quiet frames bracket 0.2 s of quiet: the next onset starts the breath
  assert.deepEqual(run([1, 0, 0, 1]), ["early", "wait", "wait", "sing"]);
});

test("the quiet while the note sounds counts: a voice 0.1 s after the note ends starts the breath at 4–16 frames a second, never 'early'", () => {
  // Wrong (the listening frames not counted): 0–1 quiet frame after the gate is under 150 ms, and the breath reads "early"
  const n = reasonsAt(SLOW, { wait: 0.1 });
  assert.deepEqual(n, { clean: SLOW.length * PHASES.length }, `a voice right after the note: ${JSON.stringify(n)}`);
});

test("silence ends a breath with every quiet frame's whole step: a 0.5 s break between the I and the A always ends it at 4–16 frames a second; one quiet frame never does", () => {
  // The I alone was sung, then a new onset: the I reads "no opening" (at 60 fps too)
  assert.equal(slowNote(60, 0.5, { breakSec: 0.5 }).reason, "noOpen", "precondition at 60 fps");
  // Wrong (silence counted only between two quiet frames): two frames in 0.5 s bracket 0.2 s, the break is bridged and the I → A reads clean
  assert.deepEqual(reasonsAt(SLOW, { breakSec: 0.5 }), { noOpen: SLOW.length * PHASES.length }, "a 0.5 s break between I and A was bridged");
  // One quiet frame (0.2 s, or 0.25 s at 4 a second) inside a breath does not end it: 300 ms is over one frame's worth
  for (const step of [0.2, 0.25]) {
    const rep = X.newRep(48, true);
    const evs = [];
    for (let k = 0; k < 30; k++) evs.push(X.repFeed(rep, { t: k * step, dtMs: 50, midi: k === 10 ? null : 48, db: -30 }));
    assert.ok(!evs.includes("end") && !evs.includes("reset"), `one quiet frame ${step} s long ended the breath: ${evs.join(",")}`);
  }
});

test("frames over 250 ms (3 a second): no breath is judged, nor written as a measured miss ('slow'); 4 a second is still judged", () => {
  const f = slowNote(3, 0.3, {});
  assert.equal(f.reason, "slow", `3 fps: ${JSON.stringify(f)}`);
  assert.equal(f.clean, false);
  assert.equal(f.summary.read, 0, "a breath too sparse to judge counted as read");
  assert.deepEqual(plain(X.stopPatches([f.summary], { effort: 2 })), { effort: 2 }, "Stop wrote a measured zero for breaths it could not judge");
  // A wrong singer at 3 a second is not judged either (fails closed: never clean)
  assert.equal(slowNote(3, 0.3, { blip: -60 }).reason, "slow");
  assert.equal(slowNote(4, 0.3, {}).reason, "clean");
});

test("a window too thin to fill is not judged, never 'too short': a 1.35 s breath at 4–6 frames a second, and frames that drop out at 8–12 a second", () => {
  // 1.35 s (0.5 s I, 0.6 s A): clean at 60 fps; at 5 a second its A holds two frames after the change
  const short = { iSec: 0.5, aSec: 0.6 };
  assert.equal(slowNote(60, 0.5, short).reason, "clean", "precondition at 60 fps");
  const n = reasonsAt([4, 5, 6], short);
  assert.equal(misses(n) + (n.unread || 0), 0, `a 1.35 s clean breath read as a miss: ${JSON.stringify(n)}`);
  assert.ok((n.slow || 0) > 0, `precondition: some window was too thin: ${JSON.stringify(n)}`);
  // Every 4th frame a pitch dropout (25 %): at 8–12 a second a 300 ms window holds 2–3 readings among 3–4 frames
  const drop = reasonsAt([8, 12], { dropEvery: 4 });
  assert.equal(misses(drop) + (drop.unread || 0), 0, `a clean I → A with dropouts read as a miss: ${JSON.stringify(drop)}`);
  // At 60 fps, many frames and few readings stay as they were ("too short"): the windows are not stretched
  const rep = X.newRep(48, true);
  for (let k = 0; k < 200; k++) {
    const t = k / 60;
    const inA = t >= 1.25;
    // A voice that breaks up 0.05–0.5 s after the change: one voiced frame in ten there
    const lost = t > 1.3 && t < 1.75 && k % 10 !== 0;
    X.repFeed(rep, { t, dtMs: 1000 / 60, midi: lost ? null : 48, db: lost ? -45 : -30, f2: lost ? null : inA ? 1250 : 2200, bal: null });
  }
  const f = plain(X.repFacts(rep, 0));
  assert.equal(f.reason, "short", `60 fps, the A broken up after the change: ${JSON.stringify(f)}`);
});

test("an A held 0.3–0.7 s after the glide is never a measured miss at 4–16 frames a second: the breath ended before a thin run or window filled, so it is not judged; at 20–60 it is clean", () => {
  const MID = [4, 5, 6, 8, 10, 12, 14, 16];
  for (const aSec of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const o = { iSec: 1.2, aSec };
    assert.deepEqual(reasonsAt([60, 30, 20], o), { clean: 21 }, `precondition: an A of ${aSec} s is clean at 20–60 fps`);
    // Wrong (before): the run that times the change, or the window after it, needed seconds the breath no longer
    // had and read "too short" (and a tail stretched into the glide "didn't open"): at 5 a second an A of 0.3 s
    // was "short" at 6 of 7 phases, through the real engine short, slow, slow
    for (const fps of MID) {
      const n = reasonsAt([fps], o);
      assert.equal(misses(n), 0, `${fps} fps, A ${aSec} s: ${JSON.stringify(n)}`);
    }
    // Uneven frames (5–8 a second, 72 takes a schedule): the stated limit, a tail's three readings reaching into the
    // glide; at an A of 0.5 s and up, at most 1 in 72
    for (const sched of ["skew", "longtail"]) {
      const u = reasonsUneven(sched, [5, 6, 8], o);
      assert.ok(misses(u) <= (aSec < 0.5 ? 6 : 1), `${sched}, A ${aSec} s: ${JSON.stringify(u)}`);
    }
  }
  // Control: a singer whose voice only gets louder (no opening) with a short A is still "didn't open", at every rate
  for (const aSec of [0.4, 0.6]) {
    const wrong = { iSec: 1.2, aSec, louderOnly: true };
    assert.equal(slowNote(60, 0.5, wrong).reason, "noOpen", `60 fps, A ${aSec} s`);
    const n = reasonsAt(MID, wrong);
    assert.equal(n.clean || 0, 0, `louder only, A ${aSec} s: ${JSON.stringify(n)}`);
    assert.ok((n.noOpen || 0) >= MID.length * PHASES.length - 2, `louder only, A ${aSec} s, mostly a measured miss: ${JSON.stringify(n)}`);
  }
});

/** Frame times at `fps` (phase `ph`) with none from `a` to `b` s after the voice's onset (wait 0.35 s after the 1.2 s cue). */
function stalled(fps, ph, a, b) {
  const onset = 1.2 + 0.35;
  return frameTimes(fps, ph, onset + 5).filter((t) => !(t >= onset + a && t < onset + b));
}
/** Every reason at these rates and PHASES with a stall from `a` to `b` s after the onset, counted. */
function reasonsStalled(rates, a, b, opts) {
  const n = {};
  for (const fps of rates)
    for (const ph of PHASES) {
      const r = slowNote(fps, ph, Object.assign({ times: stalled(fps, ph, a, b) }, opts)).reason;
      n[r] = (n[r] || 0) + 1;
    }
  return n;
}
const STALL_RATES = [5, 8, 12, 20, 30, 60];

test("a stall at a breath's start or end is never a measured miss nor the mic's fault: an onset that ends a stall over 0.6 s, a voice last heard before one, or an I whose own frames opened, is not judged; a 0.2 s stall is", () => {
  const all = STALL_RATES.length * PHASES.length;
  for (const iSec of [0.8, 1.2]) {
    // The stall swallows the I up to 0.1 s before its end: the first frames seen are the glide (wrong, before: "didn't
    // open" on every take at every rate, 60 a second too). Not judged: the voice began somewhere in the gap
    const blind = reasonsStalled(STALL_RATES, -0.2, iSec - 0.1, { iSec });
    assert.deepEqual(blind, { slow: all }, `I ${iSec} s, a stall to 0.1 s before its end: ${JSON.stringify(blind)}`);
  }
  // A stall from 0.05–0.1 s after the onset for 1–1.5 s: the I's first 400 ms held one frame, and its three nearest
  // readings reached the glide (wrong: "didn't open"), or lay over 1 s away (wrong: "unread", whose words blame a
  // narrow-band mic or a quiet voice). A shorter I (0.8 s) and a stall ending near its end: the stretched I opened
  // part way, its own frames did not
  for (const [a, len, iSec] of [
    [0.05, 1, 1.2],
    [0.05, 1.2, 1.2],
    [0.1, 1, 1.2],
    [0.1, 1.2, 1.2],
    [0.1, 1.5, 1.2],
    [0.02, 0.9, 0.8],
    [0.05, 0.9, 0.8],
    [0.2, 0.7, 0.8]
  ]) {
    const n = reasonsStalled(STALL_RATES, a, a + len, { iSec });
    assert.equal(misses(n), 0, `I ${iSec} s, a ${len} s stall ${a} s after the onset: ${JSON.stringify(n)}`);
    assert.equal(n.unread || 0, 0, `I ${iSec} s, a ${len} s stall ${a} s after the onset read as the mic's fault: ${JSON.stringify(n)}`);
  }
  // The end: a 1.5 s stall from 0.05 s after the glide swallows the A; the voice was last heard before it (wrong:
  // the glide read as the A, "didn't open")
  for (const iSec of [0.8, 1, 1.2]) {
    const n = reasonsStalled([4, 5, 6, 8, 12, 20, 30, 60], iSec + 0.3, iSec + 1.8, { iSec });
    assert.equal(misses(n), 0, `I ${iSec} s, the A swallowed by a stall: ${JSON.stringify(n)}`);
  }
  // Control: a 0.7 s stall inside a 1.5 s I whose first frame after is a dropout: the voice is heard again, so the
  // stall was no end (wrong: the blind end kept, not judged). At 12 a second and up the I's first 0.3 s hold three
  // readings and the breath is clean; at 5–8 they do not, and the next lie over 1 s away (not judged)
  for (const fps of STALL_RATES) {
    const back = {};
    for (const ph of PHASES) {
      const r = slowNote(fps, ph, { iSec: 1.5, times: stalled(fps, ph, 0.3, 1), dropAt: [1, 1 + 1 / fps] }).reason;
      back[r] = (back[r] || 0) + 1;
    }
    if (fps >= 12) assert.deepEqual(back, { clean: PHASES.length }, `${fps} fps, a stall inside the I, a dropout after it`);
    else assert.equal(misses(back), 0, `${fps} fps, a stall inside the I, a dropout after it: ${JSON.stringify(back)}`);
  }
  // Control: a 0.2 s stall from just before the onset still leaves the breath judged, and clean
  const short = reasonsStalled(STALL_RATES, -0.1, 0.1, {});
  assert.ok((short.clean || 0) >= all - 3 && misses(short) === 0, `a 0.2 s stall at the onset: ${JSON.stringify(short)}`);
  // Control: an uneven clock's long step at the onset (0.55 s at 4 a second, to 0.25 s after the voice began) is no
  // blind start; an I → E after it is still a miss
  const times = [];
  for (let k = 0; k <= 5; k++) times.push(k * 0.25);
  for (let k = 0; k < 21; k++) times.push(1.8 + k * 0.25);
  assert.equal(slowNote(4, 0, { times }).reason, "clean", "a 0.55 s step at the onset at 4 a second");
  assert.equal(slowNote(4, 0, { times, f2i: 2195, f2a: 1650 }).reason, "noOpen", "an I → E after the same step");
});

test("a stall over 1 s right after the change leaves the opening unjudged: frames 1.2 s on, with the A drifted 60¢ flat, never give a measured miss; a 0.7 s stall reads an A pushed +12 dB as 'louder' from the readings after it", () => {
  // The A on the note for 1.2 s after the glide begins, then 60¢ flat: clean at 60 fps with no stall
  const drift = { shift: [-60, 1.25, 3] };
  assert.equal(slowNote(60, 0.5, drift).reason, "clean", "precondition: a late drift is no fault of the opening");
  const change = 1.2 + 0.125;
  // Wrong (a window stretched to readings any distance away): the drifted frames after the stall read "off the note"
  for (const len of [1.1, 1.4]) {
    const n = reasonsStalled(STALL_RATES, change + 0.1, change + 0.1 + len, drift);
    assert.equal(misses(n), 0, `a ${len} s stall after the change: ${JSON.stringify(n)}`);
  }
  // A 0.7 s stall: the level's window holds no frame, and its three nearest readings (within 1 s) stand in.
  // Wrong (the window's own frames only): a push read nowhere, "unsteady"
  const pushed = reasonsStalled(STALL_RATES, change + 0.1, change + 0.8, { stepDb: 12 });
  const judged = STALL_RATES.length * PHASES.length - (pushed.slow || 0);
  assert.ok(judged >= 20, `precondition: most takes judged: ${JSON.stringify(pushed)}`);
  assert.deepEqual(pushed, { pushed: judged, slow: pushed.slow || 0 }, `an A pushed +12 dB after a 0.7 s stall: ${JSON.stringify(pushed)}`);
  // Control: the same stall with the A's own +4 dB is never "louder"
  const own = reasonsStalled(STALL_RATES, change + 0.1, change + 0.8, {});
  assert.equal(own.pushed || 0, 0, `the A's own +4 dB after a 0.7 s stall: ${JSON.stringify(own)}`);
});

test("under 10 frames a second each own-frame call stands on its own: a sag the stretched median hides, past the note's line and not the jump's, or past the jump's and not the note's, before the change or after it, never reads clean", () => {
  const RATES = [4, 5, 6, 7, 8, 9];
  for (const [name, opts, at60] of [
    // The note's line (40¢) and not the jump's (35¢): wrong without the after call, or the before call
    ["the A 45¢ flat after an I 15¢ flat", { cents: -15, sag: -30, sagSec: 0.3 }, "offNote"],
    ["the A 45¢ sharp after an I 15¢ sharp", { cents: 15, sag: 30, sagSec: 0.3 }, "offNote"],
    ["the I 45¢ flat just before the glide, the A 15¢ flat", { cents: -15, shift: [-30, -0.3, 0.3] }, "offNote"],
    ["the I 45¢ sharp just before the glide, the A 15¢ sharp", { cents: 15, shift: [30, -0.3, 0.3] }, "offNote"],
    // The jump's line and not the note's: wrong without the jump call, on either side of the change
    ["the A 40¢ over an I on the note", { sag: 40, sagSec: 0.3 }, "jump"],
    ["the A 40¢ under an I on the note", { sag: -40, sagSec: 0.3 }, "jump"],
    ["the I 40¢ over the note just before the glide", { shift: [40, -0.3, 0.3] }, "jump"],
    ["the I 40¢ under the note just before the glide", { shift: [-40, -0.3, 0.3] }, "jump"]
  ]) {
    assert.equal(slowNote(60, 0.5, opts).reason, at60, `precondition at 60 fps: ${name}`);
    const n = reasonsAt(RATES, opts);
    assert.equal(n.clean || 0, 0, `${name} read clean: ${JSON.stringify(n)}`);
  }
});

test("the wobble is the voice's own: a steady voice whose pitch moves 60¢ through a 0.6 s glide reads none at 4–12 frames a second (the I read up to a frame step before it)", () => {
  for (const iSec of [0.6, 0.8])
    for (const blip of [60, -60]) {
      let read = 0;
      for (const fps of [4, 5, 6, 7, 8, 9, 10, 12])
        for (const ph of PHASES) {
          const f = slowNote(fps, ph, { iSec, glideSec: 0.6, blip });
          if (f.wobbleCents == null) continue;
          read += 1;
          // Wrong (the I read up to the skip alone): a change found late takes glide frames into the I's spread
          assert.equal(f.wobbleCents, 0, `I ${iSec} s, ${blip}¢ through the glide, ${fps} fps at ${ph}: wobble ${f.wobbleCents}¢`);
        }
      assert.ok(read >= 40, `precondition: the wobble was read (${read} takes)`);
    }
  // Control: a ±20¢ vibrato is read as wobble
  const v = slowNote(5, 0.29, { vib: 20 });
  assert.ok(v.wobbleCents > 5, `a ±20¢ vibrato read ${v.wobbleCents}¢`);
});

test("at 20–60 frames a second the change is timed at a frame, as before the slow-phone work; under 20 a second between two (crossing)", () => {
  for (const fps of [20, 30, 60])
    for (const ph of PHASES) {
      const times = frameTimes(fps, ph, 7);
      const f = slowNote(fps, ph, { times });
      assert.equal(f.reason, "clean", `precondition ${fps} fps`);
      // Wrong (the crossing interpolated at every rate): the change falls between two frames
      assert.ok(times.some((t) => Math.abs(t - f.at) < 1e-9), `${fps} fps at ${ph}: the change at ${f.at} is no frame's time`);
    }
  // Control: at 5 a second the change falls between two frames on most phases
  let between = 0;
  for (const ph of PHASES) {
    const times = frameTimes(5, ph, 7);
    const f = slowNote(5, ph, { times });
    if (f.at != null && !times.some((t) => Math.abs(t - f.at) < 1e-9)) between += 1;
  }
  assert.ok(between >= 4, `5 fps: the change between two frames on ${between} of ${PHASES.length} phases`);
});

test("under 12.5 frames a second a pitch call sparse frames could flip is not made: a vibrato's aliased swing never makes a jump read clean nor a clean opening a jump; at 14 a second and up it is judged", () => {
  const all = SPARSE.length * PHASES.length;
  const jumpWide = reasonsAt(SPARSE, { blip: -60, vib: 25 });
  assert.equal((jumpWide.clean || 0) + (jumpWide.offNote || 0), 0, `a 60¢ jump under a ±25¢ vibrato read clean or off the note: ${JSON.stringify(jumpWide)}`);
  assert.ok((jumpWide.unsteady || 0) > 0, "precondition: the vibrato was seen");
  // A clean opening under a ±25¢ or ±40¢ vibrato is never a pitch fault (wrong: the jump allowed one swing, not two; the smaller deviation taken)
  for (const vib of [25, 40]) {
    const n = reasonsAt(SPARSE, { vib });
    assert.equal(misses(n), 0, `a clean opening under a ±${vib}¢ vibrato read as a miss: ${JSON.stringify(n)}`);
  }
  // 30¢ off the note under a ±40¢ vibrato: in tune at 60 fps; at 5–6 a second never "off the note" (wrong: the swing taken as the median deviation, not √2 × it)
  for (const cents of [30, -30]) {
    assert.equal(slowNote(60, 0.5, { cents, vib: 40 }).reason, "clean", `precondition at 60 fps: ${cents}¢`);
    const n = reasonsAt([5, 6], { cents, vib: 40 });
    assert.equal(misses(n), 0, `${cents}¢ under ±40¢ read as a miss: ${JSON.stringify(n)}`);
  }
  // A 40¢ drop under ±6¢: close to the 35¢ line, the aliased swing could carry it under
  const near = reasonsAt(SPARSE, { blip: -40, vib: 6 });
  assert.equal(near.clean || 0, 0, `a 40¢ jump read clean at a slow rate: ${JSON.stringify(near)}`);
  // ±6¢ does not touch a call far from its line: judged as at 60 fps (a 60¢ jump may sit within the swing once)
  assert.deepEqual(reasonsAt(SPARSE, { vib: 6 }), { clean: all });
  const far = reasonsAt(SPARSE, { blip: -60, vib: 6 });
  assert.ok(far.jump >= all - 2 && (far.jump || 0) + (far.unsteady || 0) === all, `a 60¢ jump under ±6¢: ${JSON.stringify(far)}`);
  // Not judged is not a measured miss
  const un = slowNote(5, PHASES.find((ph) => slowNote(5, ph, { vib: 25 }).reason === "unsteady"), { vib: 25 });
  assert.equal(un.reason, "unsteady");
  assert.equal(un.summary.read, 0);
  // 14 a second and up: a 300 ms window holds four readings or more, as at 16–20; judged, both ways (wrong: the line at 14)
  assert.deepEqual(reasonsAt([60, 30, 16, 14], { vib: 25 }), { clean: 4 * PHASES.length }, "a ±25¢ vibrato not judged at 14 frames a second and up");
  assert.deepEqual(reasonsAt([60, 30, 16, 14], { blip: -60, vib: 25 }), { jump: 4 * PHASES.length });
});

const NYQUIST = [10, 11, 12];
test("10–12 frames a second read a 5–6 Hz vibrato two frames a cycle: a 40¢ jump under ±6¢ never reads clean, a right singer's ±40¢ vibrato never a jump; a steady voice 20¢ off is still judged", () => {
  const all = NYQUIST.length * PHASES.length;
  // Controls at 60 fps: the windows hold 18 readings, the medians sit on the voice
  assert.equal(slowNote(60, 0.5, { blip: -40, vib: 6 }).reason, "jump", "precondition at 60 fps: a 40¢ jump");
  assert.equal(slowNote(60, 0.5, { vib: 40 }).reason, "clean", "precondition at 60 fps: a ±40¢ vibrato");
  // Wrong (the sparse line at 10 a second): 3–4 readings a window sit on one side of the swing
  const near = reasonsAt(NYQUIST, { blip: -40, vib: 6 });
  assert.equal(near.clean || 0, 0, `a 40¢ jump under ±6¢ read clean at 10–12 frames a second: ${JSON.stringify(near)}`);
  const wide = reasonsAt(NYQUIST, { vib: 40 });
  assert.equal(misses(wide), 0, `a clean opening under ±40¢ read as a miss at 10–12 frames a second: ${JSON.stringify(wide)}`);
  // The cost stays with the vibrato: a steady voice 20¢ sharp is judged and clean (wrong: "on the note" floored at 25¢ inside the line here too)
  assert.deepEqual(reasonsAt(NYQUIST, { cents: 20 }), { clean: all });
  assert.deepEqual(reasonsAt(NYQUIST, { blip: -60 }), { jump: all });
});

test("read two frames a cycle (5 Hz at 10 a second) a vibrato's frames alternate above and below the voice: its spread is seen, and an I 60¢ flat never reads clean", () => {
  for (const vib of [25, 40]) {
    assert.equal(slowNote(60, 0.5, { cents: -60, vib, vibHz: 5 }).reason, "offNote", `precondition at 60 fps: ±${vib}¢`);
    const n = {};
    for (let k = 0; k < 12; k++)
      for (const ph of PHASES) {
        const r = slowNote(10, ph, { cents: -60, vib, vibHz: 5, vibPh: (2 * Math.PI * k) / 12 }).reason;
        n[r] = (n[r] || 0) + 1;
      }
    // Wrong (the swing taken from the median deviation): an odd count of alternating readings has a median deviation of 0,
    // and a window of three reads the I 20¢ to 35¢ flat, "clean"
    assert.equal(n.clean || 0, 0, `10 fps, 5 Hz ±${vib}¢ under an I 60¢ flat read clean: ${JSON.stringify(n)}`);
    assert.ok((n.offNote || 0) > 0, `precondition: some takes are judged off the note (${JSON.stringify(n)})`);
  }
});

test("a vibrato at the frame rate itself (5 Hz at 5 a second, 6 at 6) is read at one phase, an offset no spread shows: a voice more than 15¢ plus its vibrato off never reads clean; nearer, the stated limit; uneven frames break the lock", () => {
  for (const [fps, vibHz] of [
    [5, 5],
    [6, 6]
  ]) {
    for (const vib of [25, 40]) {
      // Control: at 60 fps the vibrato is sampled whole, the median sits on the voice: off the note
      assert.equal(slowNote(60, 0.5, { cents: -60, vib, vibHz }).reason, "offNote", `precondition at 60 fps: ±${vib}¢`);
      const n = {};
      for (let k = 0; k < 12; k++)
        for (const ph of PHASES) {
          const r = slowNote(fps, ph, { cents: -60, vib, vibHz, vibPh: (2 * Math.PI * k) / 12 }).reason;
          n[r] = (n[r] || 0) + 1;
        }
      // Wrong (in tune credited on the spread alone): at some phases the I reads −20¢ to −35¢, "clean". Here
      // 60 − vib is 35¢ and 20¢, over the 15¢ that 'on the note' leaves inside the line
      assert.equal(n.clean || 0, 0, `${fps} fps, ${vibHz} Hz ±${vib}¢ under an I 60¢ flat read clean: ${JSON.stringify(n)}`);
    }
  }
  // The stated limit (CFG.aliasStepSec): ±50¢ under an I 60¢ flat is 10¢ inside it. Locked to the frames, some phases
  // read the I 10–15¢ flat and the breath clean: no sampling sees through it. Pinned at the measured 11 of 84
  const locked = {};
  for (let k = 0; k < 12; k++)
    for (const ph of PHASES) {
      const r = slowNote(5, ph, { cents: -60, vib: 50, vibHz: 5, vibPh: (2 * Math.PI * k) / 12 }).reason;
      locked[r] = (locked[r] || 0) + 1;
    }
  assert.equal(slowNote(60, 0.5, { cents: -60, vib: 50, vibHz: 5 }).reason, "offNote", "precondition at 60 fps: ±50¢");
  assert.ok((locked.clean || 0) > 0 && locked.clean <= 11, `5 fps, 5 Hz ±50¢ under an I 60¢ flat: ${JSON.stringify(locked)}`);
  // A busy phone's uneven frames break the lock: the same voice never reads clean
  for (const sched of ["skew", "longtail"]) {
    const u = reasonsUneven(sched, [5], { cents: -60, vib: 50, vibHz: 5 });
    assert.equal(u.clean || 0, 0, `${sched}, 5 fps: ${JSON.stringify(u)}`);
  }
  // The cost: a plain voice is credited within ±15¢; 20¢ off is not judged (never a miss); 60¢ off is off the note
  assert.deepEqual(reasonsAt(SPARSE, { cents: 12 }), { clean: SPARSE.length * PHASES.length });
  const off20 = reasonsAt(SPARSE, { cents: 20 });
  assert.deepEqual(off20, { unsteady: SPARSE.length * PHASES.length }, `20¢ sharp at a slow rate: ${JSON.stringify(off20)}`);
  assert.equal(slowNote(60, 0.5, { cents: 20 }).reason, "clean", "20¢ sharp is in tune at 60 fps");
});

test("under 10 frames a second each pitch call is withheld on its own: the I 18¢ flat (the A on the note), or the A 18¢ flat (the I on it), is not judged, never 'off the note'", () => {
  for (const [name, opts] of [
    ["the I 18¢ flat", { cents: -18, blip: 18 }],
    ["the A 18¢ flat", { blip: -18 }]
  ]) {
    assert.equal(slowNote(60, 0.5, opts).reason, "clean", `precondition at 60 fps: ${name}`);
    // Wrong (unsteady without its before, or its after, term): the one call left open is read as "off the note"
    assert.deepEqual(reasonsAt(SPARSE, opts), { unsteady: SPARSE.length * PHASES.length }, `${name}: ${JSON.stringify(reasonsAt(SPARSE, opts))}`);
  }
});

test("a sag after the opening that the ear corrects (60¢ for 0.45 s, 45¢ for 0.3 s) is a jump at 60 fps and never reads clean at 4–8 frames a second", () => {
  for (const [sag, sagSec] of [
    [-60, 0.45],
    [-45, 0.3],
    [50, 0.45]
  ]) {
    assert.equal(slowNote(60, 0.5, { sag, sagSec }).reason, "jump", `precondition at 60 fps: ${sag}¢ for ${sagSec} s`);
    // Wrong (the stretched window's median alone, or the change a frame late): the sag is diluted and the breath reads clean
    const n = reasonsAt(SPARSE, { sag, sagSec });
    assert.equal(n.clean || 0, 0, `${sag}¢ for ${sagSec} s read clean: ${JSON.stringify(n)}`);
    assert.ok((n.jump || 0) > 0, `precondition: the sag was seen as a jump somewhere: ${JSON.stringify(n)}`);
  }
});

test("a stall across the 300 ms after the change leaves the pitch there unread: not judged, never clean, though the frames after it are back on the note", () => {
  // 5 frames a second, the A 60¢ flat for 0.5 s after the glide, then on the note; one 0.55 s stall from 0.1 s after the change
  const times = [];
  for (let t = 0.03; t < 1.2 + 0.35 + 1.45 + 0.1; t += 0.2) times.push(t);
  const change = 1.55 + 1.2 + 0.125;
  const tail = [];
  for (let t = change + 0.65; t < 6; t += 0.2) tail.push(t);
  const sched = times.filter((t) => t < change + 0.1).concat(tail);
  const opts = { sag: -60, sagSec: 0.5, times: sched };
  // Precondition: no frame inside the 300 ms window after the change (skip 0.15 s)
  assert.ok(!sched.some((t) => t >= change + 0.15 && t < change + 0.45), "the stall does not cover the window");
  const f = slowNote(5, 0, opts);
  // Wrong (an empty window's stretched median trusted): the three frames after the stall are on the note, "clean"
  assert.notEqual(f.reason, "clean", JSON.stringify(f));
  assert.equal(f.summary.read, 0, `${f.reason} counted as a measured miss`);
});

test("under 10 frames a second an A pushed +12 dB under a ±25¢ vibrato still reads 'louder': the level is judged when the pitch is not", () => {
  assert.equal(slowNote(60, 0.5, { stepDb: 12, vib: 25 }).reason, "pushed", "precondition at 60 fps");
  // Wrong (the pitch's doubt taking the level's verdict with it): "unsteady"
  assert.deepEqual(reasonsAt(SPARSE, { stepDb: 12, vib: 25 }), { pushed: SPARSE.length * PHASES.length });
});

test("4–16 frames a second: the piano's note in the microphone never starts a breath, and a voice already on when the note ends is 'early'", () => {
  assert.deepEqual(reasonsAt([...SLOW, 60], { bleed: true }), { none: (SLOW.length + 1) * PHASES.length });
  assert.deepEqual(reasonsAt([...SLOW, 60], { early: true }), { early: (SLOW.length + 1) * PHASES.length });
});
