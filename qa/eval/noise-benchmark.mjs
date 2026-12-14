#!/usr/bin/env node
/**
 * The pitch benchmark under real noise, rooms, phone bands, a second singer
 * and the app's own piano, on singer-split folds
 * (docs/eval/NOISE-BENCHMARK-PLAN.md). Extends qa/eval/pitch-benchmark.mjs:
 * the same detector, data loader and white/pink positive control, plus the
 * pinned corpus (qa/eval/corpus/noise-corpus.v1.json).
 *
 *   node qa/eval/noise-benchmark.mjs --data <vocadito> --corpus <built corpus> --out noise.json
 *        [--gate docs/eval/noise-benchmark.json] [--quick] [--workers 4] [--stride 2]
 *
 * --quick: every family at 0 and 10 dB only, two singers per fold (a smoke
 * run). The full run also runs the three positive controls (plan section 6:
 * the Dec 6 white and pink rows; MIN_CLARITY 0.3 on babble; the trill's bleed
 * guard removed) and exits 1 when one does not move; --gate exits 1 when a
 * row is worse than the committed report's beyond GATE_TOL.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { readWav, readF0Csv, loadVocadito, shippedDetector, frameSize, refAt, addNoise, framesFor } from "./pitch-benchmark.mjs";
import { countFrames, metricsOf, prng, quantile } from "./pitch-metrics.mjs";
import { resample, convolve, alignRir, bedSlice, eventTrack, babble, mixAtSnr, phoneBand, activeLevel } from "./noise-mix.mjs";
import { parseNotes, trackCounts, bySinger, singerBootstrap, annotatorAgreement, riskCoverage, addTrackCounts, modeOnlyCounts, silverLabels, silverNotes, allMetricsOf, pooler } from "./noise-metrics.mjs";
import { pianoNote, speaker, loadApp } from "./piano-bleed.mjs";
import { outPath } from "./corpus/fetch-corpus.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
export const SR = 44100;
export const SNR_GRID = [-5, 0, 5, 10, 15, 20, 25, 30];
export const PIANO_GRID = [-10, -5, 0, 5, 10, 15, 20];
/** Piano intervals in semitones from the learner's note: unison, an octave below and above, 2 semitones above. */
export const PIANO_INTERVALS = [0, -12, 12, 2];
export const REAL_FAMILIES = ["demand-living", "demand-kitchen", "demand-traffic", "demand-bus", "fsd-home-events", "fsd-street-events", "tv-speech", "babble", "music-vocal", "music-instrumental"];
const FOLD_KEY = { calibration: "cal", test: "test" };
/** VocalSet's high voices: clean, two noise families and the piano (plan section 3). */
/** The two trackers' raw outputs on VocalSet, from which its silver labels are made. */
export const VOCALSET_TRACKERS = path.join(HERE, "corpus", "vocalset-trackers.v1.json");
export const HIGH_FAMILIES = [["demand-living", [0, 10, 20]], ["babble", [0, 10, 20]], ["piano-single+0", [0, 10]], ["piano-single-12", [0, 10]], ["piano-loop+0", [0, 10]]];
/** Planted defects (plan section 6). Each is the shipped line and what replaces it. */
export const CLARITY_EDIT = ["const MIN_CLARITY = 0.55;", "const MIN_CLARITY = 0.3;"];
export const BLEED_EDIT = ["js/practice-modes.js", "this.state.refBlank = this.profile.refBlankMs == null ? 250 : this.profile.refBlankMs;", "this.state.refBlank = 0;"];
/** The babble rows control 2 must move, and the piano levels control 3 runs at. */
export const CLARITY_CONTROL_SNRS = [0, 5, 10];
export const BLEED_CONTROL = { family: "piano-single+2", interval: 2, snrs: [-10, 0] };

/* ---------- data ---------- */

export function loadFolds(file = path.join(HERE, "corpus", "folds.v1.json")) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Vocadito with both annotators' notes and each singer's fold. */
export function loadSinging(dir, folds = loadFolds()) {
  const foldOf = (s) => (folds.vocadito.calibration.includes(s) ? "cal" : folds.vocadito.test.includes(s) ? "test" : null);
  return loadVocadito(dir).map((t) => {
    const n = t.id.split("_")[1];
    const notes = (a) => {
      const f = path.join(dir, "Annotations", "Notes", `${t.id}_notes${a}.csv`);
      return existsSync(f) ? parseNotes(readFileSync(f, "utf8")) : [];
    };
    const audio = readWav(t.wav);
    return { ...t, n: Number(n), fold: foldOf(t.singer), x: audio.sr === SR ? audio.x : resample(audio.x, audio.sr, SR), ann: readF0Csv(t.f0), notesA1: notes("A1"), notesA2: notes("A2") };
  });
}

/**
 * VocalSet's high voices against silver labels made from the two trackers'
 * outputs (qa/eval/corpus/vocalset-trackers.v1.json; noise-metrics
 * silverLabels and silverNotes): `ann` holds only the frames that are not
 * disputed, so a disputed frame is never scored; notes are silver notes.
 */
export function loadHigh(corpusDir, trackersFile, folds = loadFolds()) {
  const raw = JSON.parse(readFileSync(trackersFile, "utf8"));
  const foldOf = (s) => (folds.vocalset.calibration.includes(s) ? "cal" : folds.vocalset.test.includes(s) ? "test" : null);
  const out = [];
  for (const c of raw.clips) {
    const file = outPath(corpusDir, { source: "vocalset", member: c.member });
    if (!existsSync(file)) continue;
    const w = readWav(file);
    const f0 = silverLabels(c);
    const ann = [];
    f0.forEach((f, i) => f != null && ann.push({ t: i * raw.hopSec, f0: f }));
    out.push({ id: `vocalset:${path.basename(c.member, ".wav")}`, singer: c.singer, fold: foldOf(c.singer), set: "high", x: w.sr === SR ? w.x : resample(w.x, w.sr, SR), ann, notesA1: silverNotes(f0, raw.hopSec), notesA2: [] });
  }
  return out;
}

/** A clip's audio at SR, cut to its `use` window when it has one (DEMAND's two folds share one file). */
function clipAudio(dir, c) {
  // Resampling the corpus takes about a minute; each clip's result is kept beside it, keyed by its hash and window
  const cache = `${outPath(dir, c)}.${c.sha256.slice(0, 12)}.${c.use ? `${c.use.start}-${c.use.sec}` : "all"}.${SR}.f32`;
  if (existsSync(cache)) {
    const b = readFileSync(cache);
    return new Float32Array(b.buffer, b.byteOffset, b.length / 4).slice();
  }
  const w = readWav(outPath(dir, c));
  const x = c.use ? w.x.subarray(Math.round(c.use.start * w.sr), Math.round((c.use.start + c.use.sec) * w.sr)) : w.x;
  const y = w.sr === SR ? Float32Array.from(x) : resample(x, w.sr, SR);
  writeFileSync(cache, Buffer.from(y.buffer, y.byteOffset, y.length * 4));
  return y;
}

/** The built corpus, by family and fold: { [family]: { cal: [{ clip, x }], test: [...] } }. */
export function loadCorpus(dir, manifest = JSON.parse(readFileSync(path.join(HERE, "corpus", "noise-corpus.v1.json"), "utf8"))) {
  const out = {};
  for (const c of manifest.clips) {
    if (!existsSync(outPath(dir, c))) continue;
    if (c.family === "vocalset-high") {
      out.vocalsetHigh = true; // singing to score (loadHigh), not an interferer
      continue;
    }
    const fam = (out[c.family] ||= { cal: [], test: [] });
    const x = c.family === "room" ? alignRir(clipAudio(dir, c)) : clipAudio(dir, c);
    fam[c.fold].push({ clip: c, x });
  }
  return out;
}

/* ---------- interferers ---------- */

const seedOf = (s) => {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** The quantised note (MIDI) of an annotated note's pitch. */
const midiOf = (f) => Math.round(69 + 12 * Math.log2(f / 440));
const hzOf = (m) => 440 * 2 ** ((m - 69) / 12);

/**
 * The app's piano along the learner's notes (annotator 1): "single" a 1.2 s
 * reference note at each note's onset (as the modes sound one), "loop" the
 * note held for the whole note (the one-note loop), "chord" a major triad on
 * it held for the note (the chord loop). Through a phone speaker. Returns the
 * track and the piano's pitch(es) at a time (null when silent).
 */
export function pianoTrack(notes, n, { mode, interval }) {
  const x = new Float32Array(n);
  const spans = [];
  for (const note of notes.filter((m) => m.dur >= 0.1 && m.f0 > 0)) {
    const root = midiOf(note.f0) + interval;
    const midis = mode === "chord" ? [root, root + 4, root + 7] : [root];
    const dur = mode === "single" ? 1.2 : Math.max(0.45, note.dur);
    const start = Math.round(note.start * SR);
    for (const [i, m] of midis.entries()) {
      const tone = pianoNote(hzOf(m), SR, { sec: dur + 0.05, dur, sustain: mode !== "single" && dur >= 2.5 });
      const v = mode === "chord" ? 0.42 / 0.5 : mode === "loop" ? 0.55 / 0.5 : 1;
      for (let k = 0; k < tone.length && start + k < n; k++) x[start + k] += tone[k] * v * (1 - i * 0.04);
    }
    spans.push({ a: note.start, b: note.start + dur, hz: midis.map(hzOf) });
  }
  const at = (t) => spans.find((s) => t >= s.a && t < s.b)?.hz ?? null;
  return { x: speaker(x, SR), raw: x, at };
}

/** Another singer of the same fold, looped to length, and their annotated pitch at a time. */
function secondSinger(track, pool) {
  const others = pool.filter((o) => o.singer !== track.singer);
  const o = others[seedOf(track.id) % others.length];
  const x = new Float32Array(track.x.length);
  for (let i = 0; i < x.length; i++) x[i] = o.x[i % o.x.length];
  const dur = o.x.length / SR;
  return { x, at: (t) => refAt(o.ann, t % dur) || null };
}

const pickOne = (list, seed) => list[seed % list.length].x;

/** The interferer of `family` for one recording: { x, at } (at: the interferer's pitch, or null when unknown). */
export function interferer(family, track, corpus, pool) {
  const [n, seed] = [track.x.length, seedOf(`${family}:${track.id}`)];
  const fam = corpus[family]?.[track.fold];
  if (family.startsWith("demand-")) return { x: bedSlice(fam[0].x, n, { seed }), at: null };
  if (family.startsWith("fsd-")) return { x: eventTrack(fam.map((c) => c.x), n, SR, { seed }), at: null };
  if (family === "tv-speech") return { x: bedSlice(pickOne(corpus.speech[track.fold], seed), n, { seed }), at: null };
  if (family === "babble") return { x: babble(talkersFor(corpus.speech[track.fold], seed), n, SR, seed), at: null };
  if (family.startsWith("music-")) return { x: bedSlice(pickOne(fam, seed), n, { seed }), at: null };
  if (family === "second-singer") return secondSinger(track, pool);
  const m = /^piano-(single|loop|chord)([+-]\d+)$/.exec(family);
  if (m) return pianoTrack(track.notesA1, n, { mode: m[1], interval: Number(m[2]) });
  throw new Error(`unknown family ${family}`);
}

/** Two Spanish and two English talkers of the fold, chosen by seed. */
function talkersFor(list, seed) {
  const es = list.filter((c) => c.clip.lang === "spanish");
  const en = list.filter((c) => c.clip.lang === "english");
  return [es[seed % es.length], es[(seed + 1) % es.length], en[seed % en.length], en[(seed + 1) % en.length]].map((c) => c.x);
}

/* ---------- one condition ---------- */

/**
 * The live frames (each ending at an annotation, every `stride`th) with
 * the reading, its clarity and the interferer's pitch at that moment.
 */
export function liveFrames(x, ann, det, { stride = 2, at = null } = {}) {
  const N = frameSize(SR);
  const buf = new Float32Array(N);
  const out = [];
  for (let k = 0; k < ann.length; k += stride) {
    const end = Math.round(ann[k].t * SR);
    for (let i = 0; i < N; i++) {
      const j = end - N + i;
      buf[i] = j >= 0 && j < x.length ? x[j] : 0;
    }
    const est = det(buf, SR);
    out.push({ t: ann[k].t, ref: ann[k].f0, est, clar: det.clarity ? det.clarity(SR) : null, intf: at ? at(ann[k].t) : null });
  }
  return out;
}

/** The recording as the microphone hears it under a condition: { x, at, ref } (ref: what the app played, for an echo canceller). */
export function mixFor(cond, track, corpus, pool) {
  let voice = track.x;
  if (cond.room) voice = convolve(voice, cond.room);
  let mix = { x: voice, at: null };
  if (cond.family && cond.family !== "clean") {
    const intf = interferer(cond.family, track, corpus, pool);
    const ix = cond.room && cond.family.startsWith("piano-") ? convolve(intf.x, cond.room) : intf.x;
    mix = { x: mixAtSnr(voice, ix, SR, cond.snrDb).y, at: intf.at, ref: intf.raw || null };
  }
  if (cond.band) mix.x = phoneBand(mix.x, SR, cond.band);
  return mix;
}

/**
 * Per-recording counts for one condition over `tracks`. A "mode" condition
 * scores the trill's credit through the mixture (modeLockCounts) instead of
 * the detector's frames.
 */
export function runCondition(cond, tracks, corpus, { stride = 2, detector = cond.kind === "mode" ? null : shippedDetector(cond.edits || []), pool = tracks } = {}) {
  return tracks.map((t) => {
    const roomed = cond.roomOf ? { ...cond, room: cond.roomOf(t) } : cond;
    const mix = mixFor(roomed, t, corpus, pool.filter((o) => o.fold === t.fold));
    const counts = cond.kind === "mode" ? modeOnlyCounts(modeLockCounts(mix.x, t, { interval: cond.interval, edits: cond.appEdits || [], stride })) : trackCounts(liveFrames(mix.x, t.ann, detector, { stride, at: mix.at }), t.notesA1);
    return { id: t.id, singer: t.singer, fold: t.fold, counts };
  });
}

/** Rows for one condition: per fold, the singer-clustered metrics. */
export function summarise(cond, perTrack, boot) {
  const row = { id: cond.id, family: cond.family || "clean", snrDb: cond.snrDb ?? null, ...(cond.set ? { set: cond.set } : {}), ...(cond.control ? { control: cond.control } : {}) };
  for (const fold of ["cal", "test"]) {
    const s = bySinger(perTrack.filter((p) => p.fold === fold));
    if (s.length) row[fold] = { singers: s.length, ...singerBootstrap(s, null, boot) };
  }
  return row;
}

/* ---------- the condition list ---------- */

function roomConditions(corpus) {
  const out = [];
  for (const fold of ["cal", "test"]) {
    for (const r of corpus.room?.[fold] || []) {
      // The whole member path: BUT names every response file alike, so its folders tell positions apart.
      const id = `room-${r.clip.member.replace(/^\.\//, "").replace(/\.wav$/, "").replace(/\//g, "-")}`;
      const about = { roomKind: r.clip.roomKind, rt60s: r.clip.rt60s, micDistanceM: r.clip.micDistanceM };
      out.push({ id, family: "clean", room: r.x, onlyFold: fold, ...about });
      out.push({ id: `${id}+living10`, family: "demand-living", snrDb: 10, room: r.x, onlyFold: fold, ...about });
    }
  }
  return out;
}

/** Every condition of a run (`quick`: 0 and 10 dB only). */
export function conditions(corpus, { quick = false, high = !!corpus.vocalsetHigh } = {}) {
  const grid = quick ? [0, 10] : SNR_GRID;
  const pgrid = quick ? [0, 10] : PIANO_GRID;
  return [{ id: "clean", family: "clean" }].concat(familyConditions(corpus, grid), pianoConditions(pgrid), bandConditions(corpus), roomConditions(corpus), high ? highConditions(corpus, { quick }) : [], controlConditions({ quick }));
}

/** Every real-noise family present in the corpus, and the second singer, over the SNR grid. */
function familyConditions(corpus, grid) {
  const fams = [...REAL_FAMILIES.filter((f) => hasFamily(corpus, f)), "second-singer"];
  return fams.flatMap((family) => grid.map((snrDb) => ({ id: `${family}@${snrDb}`, family, snrDb })));
}

/** The piano: single notes and the loop at each interval, the chord loop in unison, over the piano grid. */
function pianoConditions(pgrid) {
  const fams = ["single", "loop"].flatMap((mode) => PIANO_INTERVALS.map((iv) => `piano-${mode}${fmtIv(iv)}`)).concat(["piano-chord+0"]);
  return fams.flatMap((family) => pgrid.map((snrDb) => ({ id: `${family}@${snrDb}`, family, snrDb })));
}

/** Each phone band clean, and at 10 dB living room when the corpus has it. */
function bandConditions(corpus) {
  return ["mems", "bt16k", "bt8k"].flatMap((band) => [{ id: `band-${band}`, family: "clean", band }].concat(hasFamily(corpus, "demand-living") ? [{ id: `band-${band}+living10`, family: "demand-living", snrDb: 10, band }] : []));
}

/** VocalSet's high voices (set "high"): clean, then HIGH_FAMILIES at their levels. */
function highConditions(corpus, { quick }) {
  const out = [{ id: "high:clean", family: "clean", set: "high" }];
  for (const [family, snrs] of HIGH_FAMILIES) {
    if (!family.startsWith("piano-") && !hasFamily(corpus, family)) continue;
    for (const snrDb of quick ? snrs.slice(0, 1) : snrs) out.push({ id: `high:${family}@${snrDb}`, family, snrDb, set: "high" });
  }
  return out;
}

/**
 * The positive controls' planted rows (plan section 6) and the trill's
 * shipped rows they are compared with. Control 1 (the Dec 6 rows) is its
 * own job. Not in a quick run.
 */
function controlConditions({ quick }) {
  if (quick) return [];
  const out = CLARITY_CONTROL_SNRS.map((snrDb) => ({ id: `control-clarity:babble@${snrDb}`, family: "babble", snrDb, edits: [CLARITY_EDIT], control: "clarity" }));
  for (const snrDb of BLEED_CONTROL.snrs) {
    const base = { family: BLEED_CONTROL.family, snrDb, kind: "mode", interval: BLEED_CONTROL.interval };
    out.push({ ...base, id: `mode:${BLEED_CONTROL.family}@${snrDb}` }, { ...base, id: `control-bleed:${BLEED_CONTROL.family}@${snrDb}`, appEdits: [BLEED_EDIT], control: "bleed" });
  }
  return out;
}

const fmtIv = (iv) => (iv >= 0 ? `+${iv}` : `${iv}`);

export function hasFamily(corpus, family) {
  if (family === "tv-speech" || family === "babble") return !!corpus.speech?.cal?.length && !!corpus.speech?.test?.length;
  return !!corpus[family]?.cal?.length && !!corpus[family]?.test?.length;
}

/* ---------- positive controls ---------- */

/**
 * Control 1: white and pink noise at the Dec 6 definition (SNR against the
 * annotated voiced frames, pitch-benchmark's addNoise), centred frames,
 * every second annotation, all 40 recordings: what #77 committed. Returns
 * the rows as pitch-benchmark reports them.
 */
export function decSixRows(tracks, { stride = 2 } = {}) {
  const det = shippedDetector();
  const rows = [];
  for (const kind of ["white", "pink"]) {
    for (const snrDb of [20, 10, 0]) {
      const frames = tracks.flatMap((t) => framesFor(addNoise(t.x, t.ann, SR, { kind, snrDb, seed: seedOf(t.id) }), SR, t.ann, det, { stride }));
      const m = metricsOf(countFrames(frames));
      rows.push({ kind, snrDb, RPA: m.RPA, VR: m.VR, gross: m.gross });
    }
  }
  return rows;
}

/** Control 1's verdict: every row within `tol` RPA of the committed pitch report's same row. */
export function decSixBreaches(rows, committed, tol = 0.005) {
  const out = [];
  for (const r of rows) {
    const b = (committed.noise || []).find((x) => x.kind === r.kind && x.snrDb === r.snrDb);
    if (!b) out.push(`${r.kind} ${r.snrDb} dB: not in the committed report`);
    else if (Math.abs(r.RPA - b.RPA) > tol) out.push(`${r.kind} ${r.snrDb} dB: RPA ${r.RPA.toFixed(4)} against ${b.RPA.toFixed(4)} committed`);
  }
  return out;
}

/**
 * Whether a planted change moved a row: the planted condition's point
 * outside the shipped row's 95 % interval, in the direction that is worse,
 * for any of `keys` ({ key: "up" | "down" }, the direction of worse).
 */
export function movedBeyond(shipped, planted, keys) {
  const moved = [];
  for (const [k, worse] of Object.entries(keys)) {
    const s = shipped[k];
    const p = planted[k]?.point;
    if (!s || p == null || s.lo == null) continue;
    if ((worse === "up" && p > s.hi) || (worse === "down" && p < s.lo)) moved.push(k);
  }
  return moved;
}

/**
 * Control 3, through the mode: the trill scale aimed at the piano's note at
 * each of the learner's note onsets (it sounds its reference and shuts its
 * gate for refBlank), fed the mixture's frames for the note's 1.2 s and
 * 0.25 s after; of those frames, the share it credits while the learner is
 * 50 c or more off the target. `edits` plant a change ([file, from, to]).
 */
export function modeLockCounts(x, track, { interval, edits = [], stride = 2 } = {}) {
  const app = loadApp({ edits });
  const eng = app.engine;
  const mode = app.win.VTPracticeModes.get("trillSolfege");
  const N = frameSize(SR);
  const buf = new Float32Array(N);
  const gain = eng._gainFromSens(eng.sensitivity);
  const k = { frames: 0, credited: 0 };
  for (const note of track.notesA1.filter((m) => m.dur >= 0.1 && m.f0 > 0)) {
    const target = midiOf(note.f0) + interval;
    aimTrill(mode, app, target);
    const want = mode.state.wantFreq;
    let prev = note.start;
    for (let t = note.start; t < note.start + 1.45; t += (stride * 256) / SR) {
      const end = Math.round(t * SR);
      for (let i = 0; i < N; i++) buf[i] = (end - N + i >= 0 && end - N + i < x.length ? x[end - N + i] : 0) * gain;
      eng._detectPitch(buf, SR);
      eng._latestRms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / N);
      const before = mode.state.acc + steps(mode) * 1e6;
      const p = eng._latestRawPitch;
      mode._frameGate({ voiceFreq: p || 0, voiced: p != null, rms: eng._latestRms, airRmsThreshold: eng._airRms(), dtMs: (t - prev) * 1000 });
      prev = t;
      const ref = refAt(track.ann, t);
      if (ref > 0 && Math.abs(1200 * Math.log2(ref / want)) < 50) continue; // the learner is on the target: credit is theirs
      k.frames++;
      if (mode.state.acc + steps(mode) * 1e6 > before) k.credited++;
    }
  }
  return k;
}

const steps = (mode) => mode._stepsDone || 0;

/** The trill aimed at `midi`: its own _pushTarget (target, blank, reference note), with the scale's advance counted. */
function aimTrill(mode, app, midi) {
  mode.profile = { holdMs: 600 };
  mode.state = { rootMidi: midi, pattern: [0], i: 0, acc: 0, hist: [], lastFreq: null };
  Object.assign(mode, { _shift: () => 0, $: () => null, _pushQueue() {} });
  mode._stepsDone = 0;
  mode._advance = () => {
    mode._stepsDone++;
    mode.state.acc = 0;
  };
  app.asked.length = 0;
  mode._pushTarget(true);
}

/* ---------- workers ---------- */

function workerMain() {
  const { data, corpusDir, silver, stride, quick, conds } = workerData;
  const tracks = selectTracks(loadSinging(data), quick);
  const corpus = corpusDir ? loadCorpus(corpusDir) : {};
  const high = silver && corpus.vocalsetHigh && conds.some((c) => c.set === "high") ? selectTracks(loadHigh(corpusDir, silver), quick) : [];
  const roomById = new Map(conditions(corpus).filter((c) => c.room).map((c) => [c.id, c.room]));
  for (const c of conds) {
    if (c.kind === "decsix") {
      parentPort.postMessage({ id: c.id, perTrack: decSixRows(tracks) });
      continue;
    }
    const cond = c.roomId ? { ...c, room: roomById.get(c.roomId) } : c;
    const set = cond.set === "high" ? high : tracks;
    const use = cond.onlyFold ? set.filter((t) => t.fold === cond.onlyFold) : set;
    parentPort.postMessage({ id: c.id, perTrack: runCondition(cond, use, corpus, { stride, pool: set }) });
  }
}

/** --quick: two singers per fold. */
export function selectTracks(tracks, quick) {
  if (!quick) return tracks.filter((t) => t.fold);
  const keep = new Set();
  for (const fold of ["cal", "test"]) [...new Set(tracks.filter((t) => t.fold === fold).map((t) => t.singer))].slice(0, 2).forEach((s) => keep.add(s));
  return tracks.filter((t) => keep.has(t.singer));
}

/** Run `conds` over `workers` threads; resolves to Map id -> perTrack. */
export function runParallel(conds, { data, corpusDir, silver, stride, quick, workers }) {
  const lists = Array.from({ length: workers }, () => []);
  // the slow jobs first, so the last worker to finish is not the one handed them at the end
  const load = lists.map(() => 0);
  for (const c of [...conds].sort((a, b) => cost(b) - cost(a))) {
    const i = load.indexOf(Math.min(...load));
    load[i] += cost(c);
    lists[i].push({ ...c, room: undefined, roomOf: undefined, roomId: c.room ? c.id.replace(/\+living10$/, "") : undefined });
  }
  const out = new Map();
  return Promise.all(
    lists.filter((l) => l.length).map(
      (list) =>
        new Promise((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { data, corpusDir, silver, stride, quick, conds: list } });
          w.on("message", (m) => {
            out.set(m.id, m.perTrack);
            process.stderr.write(`  ${out.size} of ${conds.length} conditions (${m.id})\n`);
          });
          w.on("error", reject);
          w.on("exit", (code) => (code ? reject(new Error(`worker exited ${code}`)) : resolve()));
        })
    )
  ).then(() => out);
}

/** Rough relative cost of a job, to spread the work over the workers. */
const cost = (c) => (c.kind === "decsix" ? 12 : c.kind === "mode" ? 3 : c.room ? 2 : 1);

if (!isMainThread && workerData?.conds) workerMain();

/* ---------- verdicts on a run ---------- */

/**
 * The three positive controls' verdicts (plan section 6, with the levels
 * fixed in its amendment before any full run). `decSix`: control 1's rows;
 * `pitchReport`: the committed pitch report they must reproduce.
 */
export function controlVerdicts(rows, decSix, pitchReport) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = [];
  if (decSix) {
    const b = decSixBreaches(decSix, pitchReport);
    out.push({ control: "dec6", passed: !b.length, detail: b.length ? b.join("; ") : "white and pink at 20, 10 and 0 dB within 0.5 point of the committed RPA" });
  }
  const clarity = CLARITY_CONTROL_SNRS.map((snr) => {
    const [shipped, planted] = [byId.get(`babble@${snr}`), byId.get(`control-clarity:babble@${snr}`)];
    return { snr, moved: shipped?.test && planted?.test ? movedBeyond(shipped.test, planted.test, { gross: "up", VFA: "up" }) : [] };
  });
  if (rows.some((r) => r.control === "clarity")) out.push({ control: "clarity", passed: clarity.every((c) => c.moved.length > 0), detail: clarity.map((c) => `babble ${c.snr} dB: ${c.moved.length ? c.moved.join(", ") + " moved" : "nothing moved"}`).join("; ") });
  const bleed = ["cal", "test"].map((fold) => {
    const snr = BLEED_CONTROL.snrs[0];
    const [shipped, planted] = [byId.get(`mode:${BLEED_CONTROL.family}@${snr}`), byId.get(`control-bleed:${BLEED_CONTROL.family}@${snr}`)];
    return { fold, moved: shipped?.[fold] && planted?.[fold] ? movedBeyond(shipped[fold], planted[fold], { modeLock: "up" }) : [] };
  });
  if (rows.some((r) => r.control === "bleed")) out.push({ control: "bleed", passed: bleed.every((b) => b.moved.length > 0), detail: bleed.map((b) => `${b.fold}: ${b.moved.length ? "mode credit to the piano rose beyond the shipped interval" : "did not move"}`).join("; ") });
  return out;
}

/** How far a nightly row may fall from the committed one before the gate fails (1 point). */
export const GATE_TOL = 0.01;
const GATE_KEYS = { noteAcc45: "down", RPA: "down", noteWrong: "up", lock: "up", modeLock: "up" };

/** A breach as the log shows it: what, both values, the tolerance and what to do next. */
const breachLine = (what, now, committed, tol) => `${what}: ${(now * 100).toFixed(1)} % against ${(committed * 100).toFixed(1)} % committed, worse by more than ${(tol * 100).toFixed(1)} points. Fix the detector change, or re-measure in a PR of its own that says why (qa/eval/gate-guard.mjs).`;

/** One line per shipped row that is worse than the committed report's by more than `tol`. */
export function noiseGateBreaches(report, committed, tol = GATE_TOL) {
  const old = new Map((committed.rows || []).map((r) => [r.id, r]));
  const out = [];
  for (const r of report.rows.filter((x) => !x.control)) {
    const c = old.get(r.id);
    if (!c) continue;
    for (const fold of ["cal", "test"]) {
      for (const [k, worse] of Object.entries(GATE_KEYS)) {
        const [a, b] = [r[fold]?.[k]?.point, c[fold]?.[k]?.point];
        if (a == null || b == null) continue;
        const d = worse === "down" ? b - a : a - b;
        if (d > tol) out.push(breachLine(`${r.id} ${fold} ${k}`, a, b, tol));
      }
    }
  }
  return out;
}

/* ---------- provisional bands (plan section 8) ---------- */

/** Note accuracy may fall this far under clean before amber, and this far (or wrong notes pass RED_WRONG) before red. */
export const BAND_RULES = { amberDrop: 0.05, redDrop: 0.2, redWrong: 0.05 };

/**
 * The lowest SNR at which `ok(v)` still holds coming down from the top of
 * the grid, interpolated linearly between grid points; `below` when it
 * holds at every level, null when it fails at the top. pts: [{ snr, v }].
 */
export function edgeSnr(pts, ok) {
  const s = [...pts].filter((p) => p.v != null).sort((a, b) => b.snr - a.snr);
  if (!s.length || !ok(s[0].v)) return null;
  for (let i = 1; i < s.length; i++) {
    if (ok(s[i].v)) continue;
    const [hi, lo] = [s[i - 1], s[i]];
    let [a, b] = [lo.snr, hi.snr];
    for (let k = 0; k < 40; k++) {
      const m = (a + b) / 2;
      const v = lo.v + ((hi.v - lo.v) * (m - lo.snr)) / (hi.snr - lo.snr);
      if (ok(v)) b = m;
      else a = m;
    }
    return Math.round(b * 10) / 10;
  }
  return { below: s[s.length - 1].snr };
}

/** Amber and red edges from pooled note accuracy and wrong share per SNR, against clean note accuracy. */
export function bandEdges(bySnr, cleanAcc, rules = BAND_RULES) {
  const acc = bySnr.map((r) => ({ snr: r.snr, v: r.noteAcc45 }));
  const wrong = bySnr.map((r) => ({ snr: r.snr, v: r.noteWrong }));
  const amber = edgeSnr(acc, (v) => v >= cleanAcc - rules.amberDrop);
  const redAcc = edgeSnr(acc, (v) => v >= cleanAcc - rules.redDrop);
  const redWrong = edgeSnr(wrong, (v) => v <= rules.redWrong);
  const num = (e) => (e == null ? Infinity : typeof e === "number" ? e : e.below);
  return { amber, red: num(redAcc) >= num(redWrong) ? redAcc : redWrong, redBy: num(redAcc) >= num(redWrong) ? "note accuracy" : "wrong notes" };
}

/**
 * The bands on one fold: the real families pooled at each SNR (all
 * recordings of the fold), edges at the point, and on the test fold a
 * singer-resampled interval of each edge.
 */
export function foldBands(results, conds, fold, { reps = 2000, seed = 7 } = {}) {
  const rowsOf = (id) => (results.get(id) || []).filter((p) => p.fold === fold);
  const real = conds.filter((c) => REAL_FAMILIES.includes(c.family) && !c.edits && !c.band && !c.room && !c.set);
  const snrs = [...new Set(real.map((c) => c.snrDb))].sort((a, b) => a - b);
  const singersOf = (list) => bySinger(list);
  const clean = singersOf(rowsOf("clean"));
  const perSnr = snrs.map((snr) => singersOf(real.filter((c) => c.snrDb === snr).flatMap((c) => rowsOf(c.id))));
  const names = clean.map((c) => c.singer);
  // each list pooled once; a draw of singers then sums counts (the edges read ratios only)
  const units = (list) => {
    const pool = pooler(list.map((x) => x.counts), { medians: false });
    const at = new Map(list.map((x, i) => [x.singer, i]));
    return (pick) => pool(pick.map((name) => at.get(name)).filter((i) => i != null));
  };
  const [cleanOf, snrOf] = [units(clean), perSnr.map(units)];
  const edgesFor = (pick) => bandEdges(snrOf.map((of, i) => ({ snr: snrs[i], ...of(pick) })), cleanOf(pick).noteAcc45);
  const point = edgesFor(names);
  const pooled = perSnr.map((list, i) => ({ snr: snrs[i], ...pick2(allMetricsOf(addTrackCounts(list.map((x) => x.counts)))) }));
  if (fold !== "test") return { fold, singers: names.length, ...point, pooled };
  const rnd = prng(seed);
  const draws = { amber: [], red: [] };
  for (let r = 0; r < reps; r++) {
    const e = edgesFor(names.map(() => names[Math.floor(rnd() * names.length)]));
    for (const k of ["amber", "red"]) draws[k].push(e[k] == null ? Infinity : typeof e[k] === "number" ? e[k] : e[k].below);
  }
  const ci = (d) => (d.sort((a, b) => a - b), [quantile(d, 0.025), quantile(d, 0.975)]);
  return { fold, singers: names.length, ...point, amberCi: ci(draws.amber), redCi: ci(draws.red), pooled };
}

const pick2 = (m) => ({ noteAcc45: m.noteAcc45, noteWrong: m.noteWrong, notMeasured: m.notMeasured });

/* ---------- the run ---------- */

/** A report as committed: fractions to six significant digits (a millionth of a point is noise), one space of indent. */
export function reportJson(report) {
  return JSON.stringify(report, (k, v) => (typeof v === "number" && Number.isFinite(v) && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v), 1) + "\n";
}

function parseArgs(argv) {
  const a = { stride: 2, workers: Math.max(1, Math.min(4, os.cpus().length)), quick: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--quick") a.quick = true;
    else if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[++i];
  }
  a.stride = Number(a.stride);
  a.workers = Number(a.workers);
  return a;
}

/** The human ceiling for notes over the given recordings: annotator 2 against annotator 1. */
function humanCeiling(tracks) {
  const k = tracks.map((t) => annotatorAgreement(t.notesA1, t.notesA2)).reduce((s, x) => ({ notes: s.notes + x.notes, within15: s.within15 + x.within15, within45: s.within45 + x.within45 }), { notes: 0, within15: 0, within45: 0 });
  return { notes: k.notes, within15: k.within15 / k.notes, within45: k.within45 / k.notes };
}

export async function runNoiseBenchmark(args) {
  const tracks = selectTracks(loadSinging(args.data), args.quick);
  const corpus = args.corpus ? loadCorpus(args.corpus) : {};
  const silver = args.silver || (existsSync(VOCALSET_TRACKERS) ? VOCALSET_TRACKERS : null);
  const high = !!(silver && corpus.vocalsetHigh);
  const conds = conditions(corpus, { quick: args.quick, high });
  const jobs = args.quick ? conds : conds.concat([{ id: "control-decsix", kind: "decsix" }]);
  const t0 = performance.now();
  const results = await runParallel(jobs, { data: args.data, corpusDir: args.corpus, silver, stride: args.stride, quick: args.quick, workers: args.workers });
  const boot = { reps: args.quick ? 200 : 2000, seed: 7 };
  const rows = conds.map((c) => ({ ...summarise(c, results.get(c.id), boot), ...(c.roomKind ? { roomKind: c.roomKind, rt60s: c.rt60s, micDistanceM: c.micDistanceM } : {}), ...(c.band ? { band: c.band } : {}) }));
  const decSix = results.get("control-decsix") || null;
  const pitchReport = JSON.parse(readFileSync(args["pitch-report"] || path.join(ROOT, "docs/eval/pitch-benchmark-vocadito.json"), "utf8"));
  return {
    dataset: { singing: "Vocadito (CC BY 4.0)", high: high ? "VocalSet female singers, silver labels (CC BY 4.0)" : null, corpus: "qa/eval/corpus/noise-corpus.v1.json", folds: "qa/eval/corpus/folds.v1.json", tracks: tracks.length },
    method: { alignment: "live: each frame ends at its annotation", stride: args.stride, snr: "ITU-T P.56 active level of the voice minus the interferer's", bootstrap: `percentile over singers, ${boot.reps} resamples, seed 7` },
    humanCeiling: { cal: humanCeiling(tracks.filter((t) => t.fold === "cal")), test: humanCeiling(tracks.filter((t) => t.fold === "test")) },
    minutes: Math.round((performance.now() - t0) / 600) / 100,
    controls: controlVerdicts(rows, decSix, pitchReport),
    decSix,
    bands: { provisional: true, rules: BAND_RULES, calibration: foldBands(results, conds, "cal", boot), test: foldBands(results, conds, "test", boot) },
    rows
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.data || !existsSync(path.join(args.data, "vocadito_metadata.csv"))) {
    console.error("noise-benchmark: --data <dir> must hold Vocadito");
    process.exit(2);
  }
  const report = await runNoiseBenchmark(args);
  if (args.out) writeFileSync(args.out, reportJson(report));
  let failed = false;
  for (const c of report.controls) {
    console.log(`control ${c.control}: ${c.passed ? "moved" : "DID NOT MOVE: the benchmark no longer sees this planted defect, so its rows cannot be trusted; check the control's edit still applies to the shipped file (CLARITY_EDIT, BLEED_EDIT) and that the condition still runs"} (${c.detail})`);
    failed ||= !c.passed;
  }
  if (args.gate) {
    const breaches = noiseGateBreaches(report, JSON.parse(readFileSync(args.gate, "utf8")));
    for (const b of breaches) console.error(`NOISE GATE: ${b}`);
    failed ||= breaches.length > 0;
  }
  for (const r of report.rows.filter((x) => x.snrDb === 0 || x.snrDb === 10 || x.family === "clean").slice(0, 40)) {
    const t = r.test;
    if (t) console.log(`${r.id.padEnd(34)} note45 ${pct(t.noteAcc45)}  RPA ${pct(t.RPA)}  wrong ${pct(t.gross)}  lock ${pct(t.lock)}`);
  }
  process.exit(failed ? 1 : 0);
}

const pct = (v) => (v && v.point != null ? `${(v.point * 100).toFixed(1)}%` : "  -  ");

export { riskCoverage, addTrackCounts, activeLevel };

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
