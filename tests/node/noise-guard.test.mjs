// The piano in the microphone, and a call microphone's narrow band
// (js/noise-guard.js, docs/75-MIC-HONESTY-IN-NOISE.md). Each verdict is
// tested from both sides: the input that must give it and a near miss that
// must not, so a rule that always (or never) fires turns a test red.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const NG = require("../../js/noise-guard.js");
const { judgeBleed, createBleedGuard, NarrowbandProbe, CHECK, FLOOR_RMS, BAND } = NG;

const A3 = 57; // MIDI
const hzOf = (midi, cents = 0) => 440 * Math.pow(2, (midi - 69 + cents / 100) / 12);
const frames = (n, f) => Array.from({ length: n }, (_, i) => f(i));

// ── the verdict of one check ────────────────────────────────────────────
test("bleed by pitch: the detector names a played note on more than 2 % of the note's frames, at any octave", () => {
  // Quiet (−60 dBFS: 20 dB of headroom), so only the naming can call it bleed
  const base = frames(20, () => ({ rms: 0.0005, hz: 0 }));
  for (const named of [hzOf(A3), hzOf(A3 + 12), hzOf(A3 - 12, 30)]) {
    const note = frames(50, (i) => ({ rms: 0.001, hz: i < 3 ? named : 0 })); // 6 %
    const r = judgeBleed({ base, note, targets: [A3] });
    assert.equal(r.verdict, "bleed", `named ${named.toFixed(1)} Hz on 6 %`);
    assert.ok(r.headroomDb > CHECK.marginDb, "the level alone would have passed");
  }
  // Near misses: once in 50 frames (2 %), or 60 cents away from the note
  assert.equal(judgeBleed({ base, note: frames(50, (i) => ({ rms: 0.001, hz: i < 1 ? hzOf(A3) : 0 })), targets: [A3] }).verdict, "clear");
  assert.equal(judgeBleed({ base, note: frames(50, () => ({ rms: 0.001, hz: hzOf(A3, 60) })), targets: [A3] }).verdict, "clear");
});

test("bleed by level: the piano within 6 dB of the detector's floor, though no note was named yet", () => {
  const base = frames(20, () => ({ rms: 0.0005, hz: 0 }));
  const near = judgeBleed({ base, note: frames(40, () => ({ rms: FLOOR_RMS * 0.6, hz: 0 })), targets: [A3] }); // −4.4 dB
  assert.equal(near.verdict, "bleed");
  assert.ok(near.headroomDb < CHECK.marginDb && near.headroomDb > 0);
  const far = judgeBleed({ base, note: frames(40, () => ({ rms: FLOOR_RMS * 0.4, hz: 0 })), targets: [A3] }); // −8 dB
  assert.equal(far.verdict, "clear");
});

test("the room's own level is taken out of the piano's: a steady fan is not the piano", () => {
  // Room at 0.006, room plus piano at 0.0065: the piano alone is 0.0025 (12 dB under the floor)
  const base = frames(20, () => ({ rms: 0.006, hz: 0 }));
  const note = frames(40, () => ({ rms: 0.0065, hz: 0 }));
  const r = judgeBleed({ base, note, targets: [A3] });
  assert.equal(r.verdict, "clear", JSON.stringify(r));
  assert.ok(Math.abs(r.pianoRms - 0.0025) < 2e-4);
});

test("unsure: a voice in the room before the note, or too few frames, concludes nothing", () => {
  const note = frames(40, () => ({ rms: 0.001, hz: 0 }));
  const voiced = frames(20, (i) => ({ rms: 0.05, hz: i % 2 ? 196 : 0 })); // 50 % voiced
  assert.deepEqual(judgeBleed({ base: voiced, note, targets: [A3] }).verdict, "unsure");
  const someVoice = frames(20, (i) => ({ rms: 0.001, hz: i < 4 ? 196 : 0 })); // 20 %: a breath, a click
  assert.equal(judgeBleed({ base: someVoice, note, targets: [A3] }).verdict, "clear");
  assert.equal(judgeBleed({ base: [], note: note.slice(0, CHECK.minFrames - 1), targets: [A3] }).verdict, "unsure");
  assert.equal(judgeBleed({ base: [], note: note.slice(0, CHECK.minFrames), targets: [A3] }).verdict, "clear");
});

// ── the guard's state ────────────────────────────────────────────────────
const sounding = (on) => ({ soundsNow: () => on });

test("credit: a passed check counts every frame; otherwise only frames with no piano note; a check counts none", () => {
  const g = createBleedGuard();
  assert.equal(g.status, "unchecked");
  assert.equal(g.creditable(sounding(true)), false, "unchecked, the piano sounding");
  assert.equal(g.creditable(sounding(false)), true, "unchecked, in the learner's silence");
  g._set("checking");
  assert.equal(g.creditable(sounding(false)), false, "never during a check");
  g._set("bleed");
  assert.equal(g.creditable(sounding(true)), false);
  assert.equal(g.creditable(sounding(false)), true);
  g._set("clear");
  assert.equal(g.creditable(sounding(true)), true, "a passed check: the loop plays along");
});

test("turns: every loop plays in turns until a check passes", () => {
  const g = createBleedGuard();
  assert.equal(g.wantsTurns(), true, "unchecked");
  g._set("bleed");
  assert.equal(g.wantsTurns(), true, "bleed");
  g._set("unchecked", "unsure");
  assert.equal(g.wantsTurns(), true, "unsure");
  g._set("clear");
  assert.equal(g.wantsTurns(), false, "clear");
});

test("more MIC gain than a passed check had room for undoes it; less, or a lower gain, does not", () => {
  const g = createBleedGuard();
  const passed = () => {
    g._set("clear");
    g.result = { verdict: "clear", headroomDb: 10, gain: 5 };
  };
  passed();
  g.gainChanged(5 * Math.pow(10, 3 / 20)); // +3 dB: 7 dB left
  assert.equal(g.status, "clear");
  g.gainChanged(4);
  assert.equal(g.status, "clear");
  g.gainChanged(5 * Math.pow(10, 5 / 20)); // +5 dB: 5 dB left
  assert.equal(g.status, "unchecked");
  assert.equal(g.reason, "gain");
  // A failed check has nothing to undo
  g._set("bleed");
  g.gainChanged(50);
  assert.equal(g.status, "bleed");
});

/**
 * A check against a microphone that hears `heard(t)` ({ rms, rawFreq }) at
 * page time t ms: the wait feeds a frame every 16 ms, as the engine does.
 */
function checkWith(heard, { stopAt = null } = {}) {
  let t = 1000;
  const played = [];
  const piano = { ctx: { currentTime: 1 }, playNote: (...a) => played.push(a) };
  const g = createBleedGuard({
    now: () => t,
    wait: async (ms) => {
      const end = t + ms;
      while (t < end) {
        t += 16;
        if (stopAt != null && t >= stopAt) g.reset("stopped");
        g.feed(heard(t));
      }
    }
  });
  return { g, played, piano };
}

test("check: plays the loop's notes held 1 s, hears the piano named, and says bleed; a silent microphone says clear", async () => {
  const f = hzOf(A3);
  const noteFrom = 1000 + CHECK.baseSec * 1000 + 60;
  const bleeding = checkWith((t) => (t >= noteFrom && t < noteFrom + 900 ? { rms: 0.004, rawFreq: f } : { rms: 0.0005, rawFreq: null }));
  const res = await bleeding.g.check({ piano: bleeding.piano, freqs: [f, hzOf(A3 + 4)], velocity: 0.42, gain: 5 });
  assert.equal(res.verdict, "bleed");
  assert.equal(bleeding.g.status, "bleed");
  assert.equal(res.gain, 5);
  assert.ok(res.frames >= CHECK.minFrames, "the note's frames were kept");
  assert.equal(bleeding.played.length, 2, "every note of the chord");
  const [freq, when, dur, vel, sustain, holdFrom] = bleeding.played[0];
  assert.equal(freq, f);
  assert.ok(Math.abs(when - (1 + CHECK.baseSec)) < 1e-9, "after a moment of the room");
  assert.deepEqual([dur, vel, sustain, holdFrom], [CHECK.noteSec, 0.42, true, 0], "held a second at the loop's own level");

  const quiet = checkWith(() => ({ rms: 0.0005, rawFreq: null }));
  const ok = await quiet.g.check({ piano: quiet.piano, freqs: [f], velocity: 0.55, gain: 5 });
  assert.equal(ok.verdict, "clear");
  assert.equal(quiet.g.status, "clear");
});

test("check: a Stop in the middle leaves it unchecked and concludes nothing", async () => {
  const c = checkWith(() => ({ rms: 0.0005, rawFreq: null }), { stopAt: 1800 });
  const res = await c.g.check({ piano: c.piano, freqs: [hzOf(A3)] });
  assert.equal(res, null);
  assert.equal(c.g.status, "unchecked");
  assert.equal(c.g.reason, "stopped");
});

// The take is live through the check, so the piano can be stopped while its
// note sounds (Stop piano, Auto unticked). The microphone then hears a room
// with no piano in it: judged, that passes as clear and the loop would play
// along with the learner. Wrong: a cut check judged like a whole one (NG34).
test("check: a note cut by a piano Stop is not judged; the same silent room with the note whole is clear", async () => {
  const silentRoom = () => ({ rms: 0.0005, rawFreq: null });
  let stoppedAt = null;
  const c = checkWith((t) => {
    if (stoppedAt == null && t >= 1000 + CHECK.baseSec * 1000 + 200) stoppedAt = t;
    return silentRoom();
  });
  const res = await c.g.check({ piano: c.piano, freqs: [hzOf(A3)], cut: () => stoppedAt != null });
  assert.equal(res, null, "a cut check concludes nothing");
  assert.deepEqual({ status: c.g.status, reason: c.g.reason, result: c.g.result }, { status: "unchecked", reason: "stopped", result: null });
  assert.equal(c.g.wantsTurns(), true, "the room stays unknown: any loop after it plays in turns");
  // Control: nothing cut, the same frames are judged
  const whole = checkWith(silentRoom);
  const ok = await whole.g.check({ piano: whole.piano, freqs: [hzOf(A3)], cut: () => false });
  assert.equal(ok.verdict, "clear");
});

test("check: nothing to play, or no piano context, is unsure, not clear", async () => {
  const g = createBleedGuard({ wait: async () => {} });
  assert.equal(await g.check({ piano: { ctx: null, playNote() {} }, freqs: [220] }), null);
  assert.equal(g.status, "unchecked");
  assert.equal(g.reason, "unsure");
  assert.equal(await g.check({ piano: { ctx: {}, playNote() {} }, freqs: [] }), null);
  assert.equal(g.wantsTurns(), true);
});

// ── the loop in turns (js/piano.js) ──────────────────────────────────────
/** The page's piano with a context that accepts any node, its clock set by hand. */
function pianoInTurns() {
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => {
    const n = { connect: () => n, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), Q: param(), detune: param(), playbackRate: param(), type: "" };
    return n;
  };
  const ctx = {
    currentTime: 10, state: "running", sampleRate: 48000,
    createGain: node, createOscillator: node, createBiquadFilter: node, createBufferSource: node, createDynamicsCompressor: node,
    createBuffer: (ch, len) => ({ getChannelData: () => new Float32Array(len) }),
    destination: node()
  };
  const win = {};
  runInNewContext(readFileSync(new URL("../../js/piano.js", import.meta.url), "utf8"), {
    window: win, console, Float32Array, Math, performance, setTimeout: () => 0, clearTimeout() {}, navigator: { userAgent: "" }
  });
  const P = win.VTPiano;
  P.ctx = ctx;
  P.master = node();
  P._readyToPlay = async function () {
    this._silence();
    return true;
  };
  return { P, ctx };
}

test("a loop in turns leaves the learner's silence uncounted as piano; a loop that plays along is the piano throughout", async () => {
  const g = createBleedGuard();
  g._set("bleed");
  const { P, ctx } = pianoInTurns();
  await P.playProgression("prog1", { loop: true, turns: true, sustain: true, sustainSec: 3 });
  assert.equal(P.turns, true);
  const at = (sec) => {
    ctx.currentTime = 10.05 + sec;
    return { piano: P.soundsNow(0.3), credit: g.creditable(P) };
  };
  // Chord 1 sounds 0–2.94 s, its turn runs to 6 s, chord 2 sounds from 6 s
  assert.deepEqual(at(1), { piano: true, credit: false }, "the piano's chord");
  assert.deepEqual(at(3.2), { piano: true, credit: false }, "its release and the room's tail");
  assert.deepEqual(at(4.5), { piano: false, credit: true }, "the learner's turn");
  assert.deepEqual(at(5.9), { piano: false, credit: true }, "the end of the turn");
  assert.deepEqual(at(6.5), { piano: true, credit: false }, "the next chord");

  await P.playProgression("prog1", { loop: true, turns: false, sustain: true, sustainSec: 3 });
  assert.equal(P.turns, false);
  assert.deepEqual(at(4.5), { piano: true, credit: false }, "a loop that plays along is never the learner's alone");
});

test("the class lessons' sung demo sounds for the bleed check only while it sings; to the lessons the piano sounds from scheduling to the demo's end, so Next in a gap still stops the rest (js/modes/class-kit.js through VTPiano.markSounding)", async () => {
  const { P, ctx } = pianoInTurns();
  // The real lesson kit, in a page with the real piano (the browser side needs a document and the mode kit's L)
  const win = { VTPiano: P, VTPracticeModeKit: { L: (es) => es } };
  runInNewContext(readFileSync(new URL("../../js/modes/class-kit.js", import.meta.url), "utf8"), {
    window: win, document: {}, console, Math, performance, Float32Array, setTimeout: () => 0, clearTimeout() {}
  });
  const K = win.VTClassKit;
  P.ensure = async () => true;
  const mode = { hud: {}, state: {} };
  // A demo: a sung note 0.5-2 s into the plan, a second of silence, a piano note 3-4 s
  const plan = await K.play(mode, [
    { at: 0.5, dur: 1.5, midi: 57, kind: "voice", vowel: "a" },
    { at: 3, dur: 1, midi: 60, kind: "piano" }
  ]);
  assert.ok(plan, "precondition: the demo was scheduled");
  const at = (sec) => {
    ctx.currentTime = plan.t0 + sec;
    return { now: P.soundsNow(0), lessons: P.isSounding(0) };
  };
  assert.deepEqual(at(0.2), { now: false, lessons: true }, "before the demo sings: silent to the bleed check, playing to the lessons");
  assert.deepEqual(at(1.0), { now: true, lessons: true }, "while it sings");
  assert.equal(K.planState(plan), "playing", "the plan is not cut by being marked");
  // Wrong (isSounding asked note by note): Next here finds the piano silent, does not stop it, and the last note plays into the next step
  assert.deepEqual(at(2.5), { now: false, lessons: true }, "in the gap between its notes");
  assert.deepEqual(at(3.5), { now: true, lessons: true }, "the piano note");
  assert.deepEqual(at(4.3), { now: false, lessons: false }, "after it all");
});

test("one note at a time in turns: each note is followed by as long a silence", async () => {
  const { P, ctx } = pianoInTurns();
  await P.playProgression("prog1", { loop: true, turns: true, oneNote: true, sustain: true, sustainSec: 2 });
  ctx.currentTime = 10.05 + 0.5;
  assert.equal(P.soundsNow(0.3), true);
  ctx.currentTime = 10.05 + 3;
  assert.equal(P.soundsNow(0.3), false, "the turn after the first note");
  ctx.currentTime = 10.05 + 4.5;
  assert.equal(P.soundsNow(0.3), true, "the second note, at twice the note's length");
});

// ── a call microphone's band ─────────────────────────────────────────────
/** A sung vowel at f0 (harmonics at 1/n up to `top` Hz) over a white floor at `floorDb` dBFS, in 2048-sample frames. */
function voice(f0, { sr = 48000, top = 12000, floorDb = -70, n = 80 } = {}) {
  let seed = 7;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 2 ** 32) * 2 - 1;
  };
  const floor = Math.pow(10, floorDb / 20) * Math.sqrt(3);
  return frames(n, (k) => {
    const buf = new Float32Array(2048);
    for (let i = 0; i < buf.length; i++) {
      const t = (k * 1024 + i) / sr;
      let x = 0;
      for (let h = 1; h * f0 <= top; h++) x += (0.1 / h) * Math.sin(2 * Math.PI * h * f0 * t);
      buf[i] = x + floor * noise();
    }
    return { buf, sampleRate: sr, sounding: true, rawFreq: f0 };
  });
}

test("narrowband: a voice cut to 3.4 kHz with no floor above it reads narrow; the same voice full band reads full", () => {
  const full = new NarrowbandProbe();
  voice(220).forEach((f) => full.feed(f));
  assert.equal(full.verdict, "full", `full band at ${full.ratioDb?.toFixed(1)} dB`);
  const call = new NarrowbandProbe();
  voice(220, { top: 3400, floorDb: -200 }).forEach((f) => call.feed(f));
  assert.equal(call.verdict, "narrow", `8 kHz path at ${call.ratioDb?.toFixed(1)} dB`);
  assert.ok(full.ratioDb - call.ratioDb > 20, "the two are far apart");
});

/**
 * Harmonics of f0 up to 9 kHz (the probe reads to 7) whose level in dB is
 * `dbAt(hz)` (null leaves one out), over a white floor at `floorDb` dBFS.
 */
function shaped(f0, dbAt, { sr = 48000, floorDb = -110, n = 2 * BAND.minFrames * BAND.every } = {}) {
  let seed = 11;
  const noise = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 2 ** 32) * 2 - 1;
  };
  const floor = Math.pow(10, floorDb / 20) * Math.sqrt(3);
  const parts = [];
  for (let h = 1; h * f0 <= 9000; h++) {
    const db = dbAt(h * f0);
    if (db != null) parts.push([h * f0, 0.1 * Math.pow(10, db / 20)]);
  }
  return frames(n, (k) => {
    const buf = new Float32Array(2048);
    for (let i = 0; i < buf.length; i++) {
      const t = (k * 1024 + i) / sr;
      let x = 0;
      for (const [hz, a] of parts) x += a * Math.sin(2 * Math.PI * hz * t);
      buf[i] = x + floor * noise();
    }
    return { buf, sampleRate: sr, sounding: true, rawFreq: f0 };
  });
}

/** Energy in dB between two of the probe's bands, as the probe reads one frame. */
function bandDb(frame, num, den) {
  const spec = NG.powerSpectrum(frame.buf);
  return 10 * Math.log10(NG.bandEnergy(spec, frame.sampleRate, num) / NG.bandEnergy(spec, frame.sampleRate, den));
}

/** An M hummed at f0: harmonics falling 6 dB an octave to 320 Hz, then `slope` dB an octave (a nasal murmur). */
const hummed = (f0, slope) => shaped(f0, (hz) => (hz <= 320 ? -6 * Math.log2(hz / f0) : -6 * Math.log2(320 / f0) - slope * Math.log2(hz / 320)));

test("narrowband: a steep hum and a steady tone have nothing under the 3.4 kHz edge, so they say nothing of the band, however long they last (a demo heard through a speaker)", () => {
  // Twice as long as a verdict needs
  const hum = hummed(131, 24);
  assert.ok(bandDb(hum[0], BAND.edge, BAND.lo) < BAND.reachDb, "precondition: the hum has no sound under the edge");
  const p = new NarrowbandProbe();
  hum.forEach((f) => p.feed(f));
  assert.equal(p.frames, 0, "no hum frame counted");
  assert.equal(p.verdict, null, "a hum is not a call microphone, nor proof of a full one");
  // A demo voice's steady tone in the microphone: one partial at 196 Hz
  const tone = new NarrowbandProbe();
  shaped(196, (hz) => (hz === 196 ? 0 : null)).forEach((f) => tone.feed(f));
  assert.equal(tone.verdict, null, "a pure tone is not a band");
});

test("narrowband: the lessons' M hum (18 dB an octave, as qa/voices' sawtooth through a 320 Hz low-pass) reads full, not narrow", () => {
  const hum = hummed(131, 18);
  assert.ok(bandDb(hum[0], BAND.edge, BAND.lo) >= BAND.reachDb, "precondition: this hum reaches the edge");
  assert.ok(bandDb(hum[0], BAND.hi, BAND.lo) < BAND.narrowDb, "precondition: against the whole hum its top is as low as a call path's");
  const p = new NarrowbandProbe();
  hum.forEach((f) => p.feed(f));
  assert.equal(p.verdict, "full", `the hum at ${p.ratioDb?.toFixed(1)} dB against the edge`);
});

test("narrowband: a dark voice that does reach the edge reads full, because its top is measured against the band just under the edge; the same voice cut at 3.4 kHz reads narrow", () => {
  // Closed and dark: 2-3.4 kHz 38 dB under the voice, 4.5-7 kHz another 20 dB down (60 dB under the voice)
  const db = (hz) => (hz < 2000 ? 0 : hz <= 3400 ? -40 : hz < 4500 ? -50 : -60);
  const dark = shaped(196, db);
  const reach = bandDb(dark[0], BAND.edge, BAND.lo);
  assert.ok(reach >= BAND.reachDb && reach < -30, `precondition: it reaches the edge, barely (${reach.toFixed(1)} dB)`);
  assert.ok(bandDb(dark[0], BAND.hi, BAND.lo) < BAND.narrowDb, "precondition: against the whole voice its top is as low as a call path's");
  const full = new NarrowbandProbe();
  dark.forEach((f) => full.feed(f));
  assert.equal(full.verdict, "full", `the dark voice at ${full.ratioDb?.toFixed(1)} dB against the edge`);
  const call = new NarrowbandProbe();
  shaped(196, (hz) => (hz <= 3400 ? db(hz) : null)).forEach((f) => call.feed(f));
  assert.equal(call.verdict, "narrow", `cut at 3.4 kHz: ${call.ratioDb?.toFixed(1)} dB`);
});

test("narrowband: no verdict on a second of silence or on too few voiced frames; a context under 14 kHz is narrow by its rate", () => {
  const p = new NarrowbandProbe();
  voice(220).forEach((f) => p.feed({ ...f, sounding: false }));
  assert.equal(p.verdict, null, "silence is not a band");
  voice(220, { n: BAND.minFrames * BAND.every - 2 }).forEach((f) => p.feed(f));
  assert.equal(p.verdict, null, "under a second of voice");
  const low = new NarrowbandProbe();
  low.feed(voice(220, { sr: 8000, top: 3400, n: 1 })[0]);
  assert.equal(low.verdict, "narrow");
});
