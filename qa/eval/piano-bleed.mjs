#!/usr/bin/env node
/**
 * The app's own reference note, heard back through the microphone, against
 * the practice engine and the one mode that scores pitch soonest after it.
 *
 * The app asks the browser for no echo cancellation (js/practice-engine.js
 * getUserMedia), so a reference note from the speakers reaches the mic. The
 * modes guard against crediting it: the guided drills and the spaced steps
 * stop listening for 1.8 s after a 1.2 s note (deafUntil, refUntil), the
 * pitch zone keeps time in tune only provisional while VTPiano.isSounding()
 * says the note or its 0.25 s tail is ringing (refRun), and the trill scale
 * (trillSolfege) shuts its gate for 250 ms only (refBlank) while the note
 * rings for 1.2 s. The trill is the weakest guard, so it is the one run here.
 *
 * Measured on synthetic audio only: the note is js/piano.js's playNote
 * (its partials read from the source, its non-sustained envelope, the
 * master gain), optionally through a phone speaker modelled as a 250 Hz
 * second-order high-pass, at a level relative to a voice at −30 dBFS at the
 * mic (tests/helpers/pitch-sim.js's default), with the learner silent. How
 * loud the note really is at the mic (speaker, distance, room, the phone's
 * own processing) is a device measurement: docs/eval/PITCH-DEVICE-PLAN.md.
 *
 *   node qa/eval/piano-bleed.mjs            # the table, every level and note
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");
const Sim = createRequire(import.meta.url)("../../tests/helpers/pitch-sim.js");

/** The voice level the levels are relative to: pitch-sim's default voice at the mic. */
export const VOICE_DBFS = -30;
/** The note's length when none is asked (the trill asks for its own), playRefPitch's velocity and the master gain. */
const NOTE_SEC = 1.2;
const VELOCITY = 0.5;
const MASTER = 0.7;
const GAIN_EPS = 0.0001;

/** js/piano.js playNote's partials, read from the source so that a change there changes this bench. */
export function pianoPartials(src = read("js/piano.js")) {
  const out = [...src.matchAll(/\{ mul: ([\d.]+), gain: ([\d.]+), type: "(\w+)" \}/g)].map((m) => ({ mul: Number(m[1]), gain: Number(m[2]), type: m[3] }));
  if (!out.length) throw new Error("piano-bleed: no partials found in js/piano.js playNote");
  return out;
}

/**
 * js/piano.js noteEnvelope as [time, gain] corners, exponential between them:
 * 12 ms up to the velocity; a note of 2.5 s or more ramps to 0.72 by 60 ms
 * and holds there until 0.45 s before its end, where it steps to 0.68, any
 * other note ramps to 0.55 by 80 ms; then down to GAIN_EPS at its end.
 */
function envelopeCorners(dur, sustain, vel) {
  if (!(sustain && dur >= 2.5)) return [[0, GAIN_EPS], [0.012, vel], [0.08, vel * 0.55], [dur, GAIN_EPS]];
  const holdEnd = Math.max(0.2, dur - 0.45);
  return [[0, GAIN_EPS], [0.012, vel], [0.06, vel * 0.72], [holdEnd, vel * 0.72], [holdEnd, vel * 0.68], [dur, GAIN_EPS]];
}

/** The note's gain at `t` seconds from its start (GAIN_EPS for the 50 ms its voices outlast it, then 0). */
export function envelopeAt(t, dur = NOTE_SEC, sustain = false, vel = VELOCITY) {
  if (t < 0) return 0;
  if (t >= dur) return t < dur + 0.05 ? GAIN_EPS : 0;
  const c = envelopeCorners(dur, sustain, vel);
  let i = 1;
  while (c[i][0] <= t) i++;
  const [[t0, v0], [t1, v1]] = [c[i - 1], c[i]];
  return v0 * Math.pow(v1 / v0, (t - t0) / (t1 - t0));
}

/** The note at `f` Hz, `sec` long from its start, before any level is set. */
export function pianoNote(f, sr, { sec = 2, dur = NOTE_SEC, sustain = false, partials = pianoPartials() } = {}) {
  const n = Math.round(sec * sr);
  const x = new Float32Array(n);
  for (const p of partials) {
    const fp = f * p.mul + (p.mul > 1 ? (p.mul - 1) * 0.8 : 0); // playNote's detune
    for (let i = 0; i < n; i++) {
      const ph = ((fp * i) / sr) % 1;
      x[i] += p.gain * (p.type === "triangle" ? 1 - 4 * Math.abs(ph - 0.5) : Math.sin(2 * Math.PI * ph));
    }
  }
  for (let i = 0; i < n; i++) x[i] *= envelopeAt(i / sr, dur, sustain) * MASTER;
  return x;
}

/** A phone speaker: second-order Butterworth high-pass at `fc` (RBJ cookbook). */
export function speaker(x, sr, fc = 250) {
  const w = (2 * Math.PI * fc) / sr;
  const a = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const [b0, b1, b2, a0, a1, a2] = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a];
  const y = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    y[i] = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    [x2, x1, y2, y1] = [x1, x[i], y1, y[i]];
  }
  return y;
}

/** `x` scaled so that its first 0.3 s (the note's loud part) is `dbfs` RMS. */
function atLevel(x, sr, dbfs) {
  const m = Math.round(0.3 * sr);
  let s = 0;
  for (let i = 0; i < m; i++) s += x[i] * x[i];
  const g = Math.pow(10, dbfs / 20) / Math.sqrt(s / m);
  return x.map((v) => v * g);
}

/** `file`'s source with each [file, from, to] edit for it applied (each `from` must occur exactly once). */
function sourceOf(file, edits) {
  let src = read(file);
  for (const [f, from, to] of edits) {
    if (f !== file) continue;
    if (src.split(from).length !== 2) throw new Error(`piano-bleed: "${from}" is not in ${file} exactly once`);
    src = src.replace(from, to);
  }
  return src;
}

/**
 * The engine (detector and gate) and the trill mode, each from the
 * repository's source with `edits` ([file, from, to]) applied; VTPiano
 * records what it is asked to play.
 */
export function loadApp({ edits = [] } = {}) {
  const asked = [];
  const win = { addEventListener() {}, removeEventListener() {} };
  const ctx = { window: win, Float32Array, Math, performance, console, setTimeout, clearTimeout };
  runInNewContext(sourceOf("js/pitch-visualizer.js", edits), ctx);
  runInNewContext(sourceOf("js/practice-engine.js", edits), ctx);
  runInNewContext(sourceOf("js/practice-modes.js", edits), { window: win, document: { documentElement: { lang: "en" }, getElementById: () => null }, Math, console });
  win.VTPiano = {
    playRefPitch(name, duration, sustain) {
      asked.push({ name, duration, sustain });
      return Promise.resolve();
    }
  };
  return { win, engine: new win.VTPracticeEngine(), asked };
}

/**
 * The trill mode aimed at `midi` as it aims at a step (its own _pushTarget:
 * the target, the blank and the reference note it asks the piano for).
 */
function trillAt(app, midi) {
  const mode = app.win.VTPracticeModes.get("trillSolfege");
  mode.profile = { holdMs: 600 };
  mode.state = { rootMidi: midi, pattern: [0], i: 0, acc: 0, hist: [], lastFreq: null };
  Object.assign(mode, { _shift: () => 0, $: () => null, _pushQueue() {} });
  let steps = 0;
  mode._advance = () => {
    steps++;
    mode.state.acc = 0;
  };
  app.asked.length = 0;
  mode._pushTarget(true);
  const note = app.asked[0];
  if (!note) throw new Error("piano-bleed: the trill mode sounded no reference note");
  return { mode, note, steps: () => steps };
}

/** RMS of a frame's samples. */
function rmsOf(buf) {
  let e = 0;
  for (const v of buf) e += v * v;
  return Math.sqrt(e / buf.length);
}

/**
 * The trill's reference note at `midi` through the mic with the learner
 * silent: of the frames from the note's start to 0.25 s after it, the share
 * whose scoringPitch() is the note (within 50 cents: what a mode with no
 * guard of its own would score), the share the trill's gate credits (its
 * blank included), and the scale steps the note alone completes.
 */
export function bleedOf(app, midi, { relDb, sr = 48000, phone = false } = {}) {
  const { mode, note, steps } = trillAt(app, midi);
  const f = mode.state.wantFreq;
  const blankMs = mode.state.refBlank;
  const raw = pianoNote(f, sr, { dur: note.duration, sustain: note.sustain });
  const x = atLevel(phone ? speaker(raw, sr) : raw, sr, VOICE_DBFS + relDb);
  const sig = { x, f0: new Float32Array(x.length), env: new Float32Array(x.length), sr };
  const eng = app.engine;
  let prev = 0;
  let [n, scored, credited] = [0, 0, 0];
  for (const fr of Sim.frames(sig, sr)) {
    const dtMs = (fr.t - prev) * 1000;
    prev = fr.t;
    eng._detectPitch(fr.buf, sr);
    eng._latestRms = rmsOf(fr.buf);
    const before = mode.state.acc + steps() * 1e6;
    const pitch = eng._latestRawPitch;
    mode._frameGate({ voiceFreq: pitch || 0, voiced: pitch != null, rms: eng._latestRms, airRmsThreshold: eng._airRms(), dtMs });
    if (fr.t > note.duration + 0.25) continue;
    n++;
    const sp = eng.scoringPitch();
    if (sp && Math.abs(1200 * Math.log2(sp / f)) < 50) scored++;
    if (mode.state.acc + steps() * 1e6 > before) credited++;
  }
  return { note: note.name, blankMs, frames: n, scored: scored / n, credited: credited / n, steps: steps() };
}

/** The reference notes the bench plays: the trill's usual range, C3 to C5. */
export const NOTES = [48, 55, 60, 67, 72];

function main() {
  const app = loadApp();
  const pct = (v) => `${(v * 100).toFixed(0)}%`;
  for (const phone of [false, true]) {
    console.log(phone ? "\nThrough a phone speaker (250 Hz high-pass)" : "Full-range speaker");
    for (const relDb of [-30, -20, -10, 0, 10]) {
      const cells = NOTES.map((midi) => {
        const r = bleedOf(app, midi, { relDb, phone });
        return `${r.note} ${pct(r.scored)}/${pct(r.credited)}${r.steps ? ` ${r.steps} step` : ""}`;
      });
      console.log(`  piano ${String(relDb).padStart(3)} dB re the voice (${VOICE_DBFS + relDb} dBFS): ${cells.join("  ")}`);
    }
  }
  console.log(`\n(of the frames from the note's start to 0.25 s after it: scoringPitch on the note / credited by the trill, whose gate is shut for the first ${bleedOf(app, 60, { relDb: 0 }).blankMs} ms)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
