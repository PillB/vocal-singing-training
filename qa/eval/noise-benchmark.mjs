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
 * run). The full run also runs the positive controls (MIN_CLARITY 0.3 on
 * babble; the trill's bleed guard removed) and fails when one does not move.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { readWav, readF0Csv, loadVocadito, shippedDetector, frameSize, refAt, addNoise, framesFor } from "./pitch-benchmark.mjs";
import { countFrames, metricsOf } from "./pitch-metrics.mjs";
import { resample, convolve, alignRir, bedSlice, eventTrack, babble, mixAtSnr, phoneBand, activeLevel } from "./noise-mix.mjs";
import { parseNotes, trackCounts, bySinger, singerBootstrap, annotatorAgreement, riskCoverage, addTrackCounts } from "./noise-metrics.mjs";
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

/** A clip's audio at SR, cut to its `use` window when it has one (DEMAND's two folds share one file). */
function clipAudio(dir, c) {
  const w = readWav(outPath(dir, c));
  const x = c.use ? w.x.subarray(Math.round(c.use.start * w.sr), Math.round((c.use.start + c.use.sec) * w.sr)) : w.x;
  return w.sr === SR ? Float32Array.from(x) : resample(x, w.sr, SR);
}

/** The built corpus, by family and fold: { [family]: { cal: [{ clip, x }], test: [...] } }. */
export function loadCorpus(dir, manifest = JSON.parse(readFileSync(path.join(HERE, "corpus", "noise-corpus.v1.json"), "utf8"))) {
  const out = {};
  for (const c of manifest.clips) {
    if (!existsSync(outPath(dir, c))) continue;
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
  return { x: speaker(x, SR), at };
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

/** The recording as the microphone hears it under a condition: { x, at }. */
export function mixFor(cond, track, corpus, pool) {
  let voice = track.x;
  if (cond.room) voice = convolve(voice, cond.room);
  let mix = { x: voice, at: null };
  if (cond.family && cond.family !== "clean") {
    const intf = interferer(cond.family, track, corpus, pool);
    const ix = cond.room && cond.family.startsWith("piano-") ? convolve(intf.x, cond.room) : intf.x;
    mix = { x: mixAtSnr(voice, ix, SR, cond.snrDb).y, at: intf.at };
  }
  if (cond.band) mix.x = phoneBand(mix.x, SR, cond.band);
  return mix;
}

/** Per-recording counts for one condition over `tracks`. */
export function runCondition(cond, tracks, corpus, { stride = 2, detector = shippedDetector(cond.edits || []), pool = tracks } = {}) {
  return tracks.map((t) => {
    const roomed = cond.roomOf ? { ...cond, room: cond.roomOf(t) } : cond;
    const mix = mixFor(roomed, t, corpus, pool.filter((o) => o.fold === t.fold));
    const frames = liveFrames(mix.x, t.ann, detector, { stride, at: mix.at });
    return { id: t.id, singer: t.singer, fold: t.fold, counts: trackCounts(frames, t.notesA1) };
  });
}

/** Rows for one condition: per fold, the singer-clustered metrics. */
export function summarise(cond, perTrack, boot) {
  const row = { id: cond.id, family: cond.family || "clean", snrDb: cond.snrDb ?? null };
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
      const id = `room-${r.clip.room}-${path.basename(r.clip.member, ".wav")}`;
      out.push({ id, family: "clean", room: r.x, onlyFold: fold, roomKind: r.clip.roomKind });
      out.push({ id: `${id}+living10`, family: "demand-living", snrDb: 10, room: r.x, onlyFold: fold, roomKind: r.clip.roomKind });
    }
  }
  return out;
}

/** Every condition of a run (`quick`: 0 and 10 dB only). */
export function conditions(corpus, { quick = false } = {}) {
  const grid = quick ? [0, 10] : SNR_GRID;
  const pgrid = quick ? [0, 10] : PIANO_GRID;
  const out = [{ id: "clean", family: "clean" }];
  for (const family of [...REAL_FAMILIES, "second-singer"]) {
    if (family !== "second-singer" && !hasFamily(corpus, family)) continue;
    for (const snrDb of grid) out.push({ id: `${family}@${snrDb}`, family, snrDb });
  }
  for (const mode of ["single", "loop"]) {
    for (const iv of PIANO_INTERVALS) for (const snrDb of pgrid) out.push({ id: `piano-${mode}${fmtIv(iv)}@${snrDb}`, family: `piano-${mode}${fmtIv(iv)}`, snrDb });
  }
  for (const snrDb of pgrid) out.push({ id: `piano-chord+0@${snrDb}`, family: "piano-chord+0", snrDb });
  for (const band of ["mems", "bt16k", "bt8k"]) {
    out.push({ id: `band-${band}`, family: "clean", band });
    if (hasFamily(corpus, "demand-living")) out.push({ id: `band-${band}+living10`, family: "demand-living", snrDb: 10, band });
  }
  return out.concat(roomConditions(corpus));
}

const fmtIv = (iv) => (iv >= 0 ? `+${iv}` : `${iv}`);

function hasFamily(corpus, family) {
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
  const { data, corpusDir, stride, quick, conds } = workerData;
  const tracks = selectTracks(loadSinging(data), quick);
  const corpus = corpusDir ? loadCorpus(corpusDir) : {};
  const roomById = new Map(conditions(corpus).filter((c) => c.room).map((c) => [c.id, c.room]));
  for (const c of conds) {
    const cond = c.roomId ? { ...c, room: roomById.get(c.roomId) } : c;
    const use = cond.onlyFold ? tracks.filter((t) => t.fold === cond.onlyFold) : tracks;
    const perTrack = runCondition(cond, use, corpus, { stride, pool: tracks });
    parentPort.postMessage({ id: c.id, perTrack });
  }
}

/** --quick: two singers per fold. */
function selectTracks(tracks, quick) {
  if (!quick) return tracks.filter((t) => t.fold);
  const keep = new Set();
  for (const fold of ["cal", "test"]) [...new Set(tracks.filter((t) => t.fold === fold).map((t) => t.singer))].slice(0, 2).forEach((s) => keep.add(s));
  return tracks.filter((t) => keep.has(t.singer));
}

/** Run `conds` over `workers` threads; resolves to Map id -> perTrack. */
export function runParallel(conds, { data, corpusDir, stride, quick, workers }) {
  const lists = Array.from({ length: workers }, () => []);
  conds.forEach((c, i) => lists[i % workers].push({ ...c, room: undefined, roomOf: undefined, roomId: c.room ? c.id.replace(/\+living10$/, "") : undefined }));
  const out = new Map();
  return Promise.all(
    lists.filter((l) => l.length).map(
      (list) =>
        new Promise((resolve, reject) => {
          const w = new Worker(fileURLToPath(import.meta.url), { workerData: { data, corpusDir, stride, quick, conds: list } });
          w.on("message", (m) => out.set(m.id, m.perTrack));
          w.on("error", reject);
          w.on("exit", (code) => (code ? reject(new Error(`worker exited ${code}`)) : resolve()));
        })
    )
  ).then(() => out);
}

if (!isMainThread && workerData?.conds) workerMain();

/* ---------- the run ---------- */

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
  const conds = conditions(corpus, { quick: args.quick });
  const t0 = performance.now();
  const results = await runParallel(conds, { data: args.data, corpusDir: args.corpus, stride: args.stride, quick: args.quick, workers: args.workers });
  const boot = { reps: args.quick ? 200 : 2000, seed: 7 };
  const rows = conds.map((c) => ({ ...summarise(c, results.get(c.id), boot), ...(c.roomKind ? { roomKind: c.roomKind } : {}), ...(c.band ? { band: c.band } : {}) }));
  return {
    dataset: { singing: "Vocadito (CC BY 4.0)", corpus: "qa/eval/corpus/noise-corpus.v1.json", folds: "qa/eval/corpus/folds.v1.json", tracks: tracks.length },
    method: { alignment: "live: each frame ends at its annotation", stride: args.stride, snr: "ITU-T P.56 active level of the voice minus the interferer's", bootstrap: `percentile over singers, ${boot.reps} resamples, seed 7` },
    humanCeiling: { cal: humanCeiling(tracks.filter((t) => t.fold === "cal")), test: humanCeiling(tracks.filter((t) => t.fold === "test")) },
    minutes: Math.round((performance.now() - t0) / 600) / 100,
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
  if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1) + "\n");
  for (const r of report.rows.filter((x) => x.snrDb === 0 || x.snrDb === 10 || x.family === "clean").slice(0, 40)) {
    const t = r.test;
    if (t) console.log(`${r.id.padEnd(34)} note45 ${pct(t.noteAcc45)}  RPA ${pct(t.RPA)}  wrong ${pct(t.gross)}  lock ${pct(t.lock)}`);
  }
}

const pct = (v) => (v && v.point != null ? `${(v.point * 100).toFixed(1)}%` : "  -  ");

export { riskCoverage, addTrackCounts, activeLevel };

if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
