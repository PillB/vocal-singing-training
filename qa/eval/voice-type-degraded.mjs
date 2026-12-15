#!/usr/bin/env node
/**
 * The voice-type replay (qa/eval/voice-type-replay.mjs) with a phone, a room
 * or noise put between each VocalSet singer and the detector on purpose.
 *
 * Each condition is compared with the clean run singer by singer (a paired
 * comparison, Hendrycks & Dietterich 2019's corruption-minus-clean idea): how
 * far each cue the finder measures (speaking pitch, song centre, lowest and
 * highest note) moved, how often a cue was lost, and how often the names the
 * finder shows changed. The sheet the singers sang (see the replay's header)
 * limits what the clean run can say about accuracy; it does not limit this
 * comparison, which asks only whether the same recording reads the same once
 * degraded.
 *
 * Conditions: the device and room suite shared with the pitch benchmark
 * (qa/eval/degrade.cjs SUITE), plus background noise mixed at a stated
 * signal-to-noise ratio: pink noise (a steady fan or traffic) and babble
 * (four other VocalSet singers talking at once, the competing voices that
 * are hardest for a pitch detector). The SNR is the recording's active level
 * (activeRms, a simplified ITU-T P.56: the 20 ms frames within 30 dB of the
 * loudest) over the noise's RMS. Then mains hum (60 Hz and five harmonics)
 * and a phone's low-cut filter (Butterworth: 2nd order at 100 Hz, as older
 * WebRTC's 16 kHz filter; 4th order at 150 Hz, an aggressive maker's voice
 * filter, −20.8 dB at E2 and −28.8 dB at C2, harsher than the ±20 dB under
 * 100 Hz Android's CDD only recommends, and which binds nothing on the MIC
 * path Chrome records through), the rows a bass's lowest note is most
 * exposed to. Chrome with the finder's constraints (no echo cancellation,
 * noise suppression or gain control) runs no WebRTC filter at all, so both
 * rows are a phone maker's processing, not the browser's. And negative
 * controls: each interferer alone, as it was mixed, with no singer at all,
 * which must never be read as a voice (a mixture that passes means nothing
 * if the interferer alone passes too).
 *
 * The room check (js/voice-type.js voiceOverRoom, docs/66 §20) is scored
 * here too: which singers a take would have warned, whether every changed
 * answer was warned, and, over every take of the noise rows, how often a
 * take's own note moved by more than a semitone at each estimated level
 * (riskBySnr), the evidence for NOISY_DB.
 *
 *   node qa/eval/voice-type-degraded.mjs --data <dir> [--only <regex>] [--seed <n>] [--out report.json]
 *
 * --seed 1, 2, ... repeats the rows with other noise and another crowd for
 * each file (seed 0, the default, is each file's own), so a finding can be
 * shown to hold across draws and not only for one.
 *
 * <dir> as for the replay (run the replay once with --fetch to fill it).
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readWav, shippedDetector } from "./pitch-benchmark.mjs";
import { MANIFEST, loadVoiceType, runReplay } from "./voice-type-replay.mjs";

const require = createRequire(import.meta.url);
const degrade = require("./degrade.cjs");

/** The cues compared, as the replay reports them (MIDI note numbers). */
export const CUES = ["speak", "song", "low", "high"];

/** A cue that moved more than this many semitones would move the finder's answer (adjacent types sit 3 to 5 apart). */
export const GROSS_ST = 3;

/** FNV-1a of a string: a seed per file, so a run repeats file by file. */
export function seedOf(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function rmsOf(x, from = 0, to = x.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return to > from ? Math.sqrt(s / (to - from)) : 0;
}

/**
 * The active level of x: the RMS of its 20 ms frames whose level is within
 * `rangeDb` of the loudest 5 % of frames. Pauses and breaths are left out, so
 * a recording with long silences is not credited with a lower level than it
 * sings at (a simplified ITU-T P.56 active level).
 */
export function activeRms(x, sr, { frameMs = 20, rangeDb = 30 } = {}) {
  const len = Math.max(1, Math.round((frameMs / 1000) * sr));
  const levels = [];
  for (let i = 0; i + len <= x.length; i += len) levels.push(rmsOf(x, i, i + len));
  if (!levels.length) return rmsOf(x);
  const sorted = [...levels].sort((a, b) => a - b);
  const top = sorted[Math.floor(0.95 * (sorted.length - 1))];
  const floor = top * 10 ** (-rangeDb / 20);
  let s = 0;
  let n = 0;
  levels.forEach((l) => {
    if (l >= floor && l > 0) {
      s += l * l;
      n += 1;
    }
  });
  return n ? Math.sqrt(s / n) : rmsOf(x);
}

/** x plus `noise` (looped to x's length) scaled so that activeRms(x) over the noise's RMS is `snrDb`. */
export function mixAtSnr(x, noise, sr, snrDb) {
  const n = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) n[i] = noise[i % noise.length];
  const scale = (activeRms(x, sr) / Math.max(rmsOf(n), 1e-12)) * 10 ** (-snrDb / 20);
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = x[i] + n[i] * scale;
  return y;
}

/** Seeded pink noise (Paul Kellet's economy filter, as the pitch benchmark makes it). */
export function pinkNoise(length, seed) {
  const rnd = degrade.prng(seed);
  const n = new Float32Array(length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i++) {
    const w = rnd() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    n[i] = b0 + b1 + b2 + w * 0.1848;
  }
  return n;
}

/** Seeded mains hum: `f0` (60 Hz) and harmonics 2–6 at 1/k, random phases, RMS 1. */
export function hum(length, sr, seed, f0 = 60) {
  const rnd = degrade.prng(seed);
  const y = new Float32Array(length);
  for (let k = 1; k <= 6; k++) {
    const ph = rnd() * 2 * Math.PI;
    for (let i = 0; i < length; i++) y[i] += Math.sin((2 * Math.PI * f0 * k * i) / sr + ph) / k;
  }
  const r = rmsOf(y);
  for (let i = 0; i < length; i++) y[i] /= r || 1;
  return y;
}

/** One high-pass biquad at f0 with quality q (the RBJ cookbook form), run over x. */
function highPassBiquad(x, sr, f0, q) {
  const w = (2 * Math.PI * f0) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const b0 = (1 + cs) / 2 / a0;
  const b1 = -(1 + cs) / a0;
  const a1 = (-2 * cs) / a0;
  const a2 = (1 - al) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/**
 * A Butterworth high-pass of even `order` at f0: order/2 biquads, the k-th at
 * Q = 1 / (2 cos((2k − 1)π / 2·order)), so the corner is −3 dB and the slope
 * 6·order dB an octave (a cascade of equal Q = 0.707 sections would sag to
 * −6 dB at the corner).
 */
export function highPass(x, sr, f0, order = 2) {
  let y = x;
  for (let k = 1; k <= order / 2; k++) y = highPassBiquad(y, sr, f0, 1 / (2 * Math.cos(((2 * k - 1) * Math.PI) / (2 * order))));
  return y;
}

/** The interferer a transform adds, without the singer: transform(x) − x. */
export function noiseOnly(transform) {
  return (x, sr, file) => {
    const y = transform(x, sr, file);
    const out = new Float32Array(y.length);
    for (let i = 0; i < y.length; i++) out[i] = y[i] - x[i];
    return out;
  };
}

/** The singer a VocalSet member belongs to: data_by_singer/<id>/... */
export function singerOf(file) {
  return String(file).split("/")[1] || "";
}

/**
 * The spoken excerpts of `talkers` singers other than the one in `file`,
 * chosen by the file's seed, so each recording gets its own crowd and never
 * hears its own singer.
 */
export function babbleTalkers(file, spokenFiles, talkers = 4) {
  const own = singerOf(file);
  const bySinger = new Map();
  spokenFiles.filter((f) => singerOf(f) !== own).forEach((f) => bySinger.has(singerOf(f)) || bySinger.set(singerOf(f), f));
  const pool = [...bySinger.values()].sort();
  const rnd = degrade.prng(seedOf(file));
  const picked = [];
  while (picked.length < Math.min(talkers, pool.length)) {
    const f = pool[Math.floor(rnd() * pool.length)];
    if (!picked.includes(f)) picked.push(f);
  }
  return picked;
}

/** Talkers summed at equal active level, the shortest one setting the length (the mix loops it). */
export function babbleOf(signals, sr) {
  const len = Math.min(...signals.map((x) => x.length));
  const out = new Float32Array(len);
  signals.forEach((x) => {
    const g = 1 / Math.max(activeRms(x, sr), 1e-12);
    for (let i = 0; i < len; i++) out[i] += x[i] * g;
  });
  return out;
}

/**
 * Every condition: [name, kind, transform(x, sr, file) => y]. `kind` says
 * whether the condition is on the finder's own signal path ("device", "room",
 * "noise") or only on a call's ("call": the finder records locally, with no
 * codec and no network, so those rows are kept for comparison with the pitch
 * benchmark, not as risks); "control" is an interferer alone, no singer.
 */
export function conditions(manifest, dataDir, { snrs = [20, 10, 5], seed = 0 } = {}) {
  const spoken = Object.keys(manifest.files).filter((f) => f.includes("/excerpts/spoken/"));
  // Seed 0 is each file's own seed; another seed draws other noise and another crowd for the same file.
  const key = (file) => (seed ? `${file}#${seed}` : file);
  const cache = new Map();
  const wav = (f) => {
    if (!cache.has(f)) cache.set(f, readWav(path.join(dataDir, f)).x);
    return cache.get(f);
  };
  const kindOf = (name) => (/call|packets/.test(name) ? "call" : /room/.test(name) ? "room" : "device");
  const suite = degrade.SUITE.map(([name, fn]) => [name, kindOf(name), (x, sr, file) => fn(x, sr, seedOf(key(file)))]);
  const pink = (snr) => (x, sr, file) => mixAtSnr(x, pinkNoise(x.length, seedOf(key(file))), sr, snr);
  const babble = (snr) => (x, sr, file) => mixAtSnr(x, babbleOf(babbleTalkers(key(file), spoken).map(wav), sr), sr, snr);
  const mains = (under) => (x, sr, file) => mixAtSnr(x, hum(x.length, sr, seedOf(key(file))), sr, under);
  const noise = snrs.flatMap((snr) => [
    [`pink noise at ${snr} dB SNR`, "noise", pink(snr)],
    [`babble of four talkers at ${snr} dB SNR`, "noise", babble(snr)]
  ]);
  const low = [
    ["mains hum (60 Hz) 30 dB under the voice", "device", mains(30)],
    ["mains hum (60 Hz) 20 dB under the voice", "device", mains(20)],
    ["low-cut filter, 2nd order at 100 Hz", "device", (x, sr) => highPass(x, sr, 100, 2)],
    ["low-cut filter, 4th order at 150 Hz", "device", (x, sr) => highPass(x, sr, 150, 4)]
  ];
  const controls = [
    ["pink noise alone, as mixed at 10 dB", "control", noiseOnly(pink(10))],
    ["babble alone, as mixed at 10 dB", "control", noiseOnly(babble(10))],
    ["mains hum alone, as mixed 20 dB under", "control", noiseOnly(mains(20))]
  ];
  return [...suite, ...noise, ...low, ...controls];
}

const medianOf = (v) => {
  const s = [...v].sort((a, b) => a - b);
  if (!s.length) return null;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** One cue across singers: the median move, how many moved over a semitone and over GROSS_ST, and how many were lost. */
export function cueShift(clean, cond, cue) {
  const moves = [];
  let lost = 0;
  clean.forEach((c, i) => {
    const a = c.cues[cue];
    const b = cond[i] && cond[i].cues[cue];
    if (!Number.isFinite(a)) return;
    if (!Number.isFinite(b)) lost += 1;
    else moves.push(Math.abs(b - a));
  });
  return {
    n: moves.length,
    median: medianOf(moves),
    over1: moves.filter((d) => d > 1).length,
    gross: moves.filter((d) => d > GROSS_ST).length,
    lost
  };
}

/**
 * A condition's singers against the clean run's, singer by singer (both lists in the manifest's order):
 * `warned`, the singers a take's room check would have warned, and `unwarned`, the changed answers it did not.
 */
export function compare(clean, cond) {
  const scored = cond.filter((s) => s.all.listed !== null);
  const changed = cond.filter((s, i) => s.all.names.join("/") !== clean[i].all.names.join("/")).map((s) => s.id);
  const warned = cond.filter((s) => s.noisy).map((s) => s.id);
  return {
    listed: scored.filter((s) => s.all.listed).length,
    first: scored.filter((s) => s.all.first).length,
    unclear: cond.filter((s) => s.all.status !== "labelled").length,
    changed,
    warned,
    unwarned: changed.filter((id) => !warned.includes(id)),
    cues: Object.fromEntries(CUES.map((c) => [c, cueShift(clean, cond, c)]))
  };
}

/** The room levels riskBySnr bins takes by, dB: each bin is [lower, upper). */
export const RISK_BINS = [-Infinity, 0, 5, 10, 15, 20, 25, Infinity];

/** Whether a take's own cues moved against the same take clean: over a semitone, or heard in one and not the other. */
export function takeMoved(a, b) {
  return CUES.some((k) => {
    const x = a[k];
    const y = b[k];
    if (Number.isFinite(x) !== Number.isFinite(y)) return true;
    return Number.isFinite(x) && Math.abs(x - y) > 1;
  });
}

/**
 * Takes of degraded recordings binned by their room check, with how many moved against the same take clean
 * (takeMoved). `cleanTakes` and `takes` are cuesOf takes; they pair by file. A take with no room level is
 * counted apart (`unknown`).
 */
export function riskBySnr(cleanTakes, takes, bins = RISK_BINS) {
  const byFile = new Map(cleanTakes.map((t) => [t.file, t]));
  const rows = bins.slice(1).map((hi, i) => ({ lo: bins[i], hi, n: 0, moved: 0 }));
  const unknown = { n: 0, moved: 0 };
  takes.forEach((t) => {
    const c = byFile.get(t.file);
    if (!c) return;
    const row = Number.isFinite(t.room) ? rows.find((r) => t.room >= r.lo && t.room < r.hi) : unknown;
    row.n += 1;
    if (takeMoved(c, t)) row.moved += 1;
  });
  return { rows, unknown };
}

function parseArgs(argv) {
  const a = { data: null, out: null, only: null, seed: 0 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--data") a.data = argv[++i];
    else if (argv[i] === "--out") a.out = argv[++i];
    else if (argv[i] === "--only") a.only = new RegExp(argv[++i]);
    else if (argv[i] === "--seed") a.seed = Number(argv[++i]) || 0;
  }
  if (!a.data) throw new Error("usage: node qa/eval/voice-type-degraded.mjs --data <dir> [--only <regex>] [--seed <n>] [--out report.json]");
  return a;
}

function line(name, r) {
  const f = (v) => (v === null ? "–" : v.toFixed(1));
  const cues = CUES.map((c) => `${c} ${f(r.cues[c].median)}/${r.cues[c].over1}/${r.cues[c].gross}/${r.cues[c].lost}`).join("  ");
  const room = `warned ${r.warned.length} (changed unwarned ${r.unwarned.length})`;
  return `${name.padEnd(42)} listed ${r.listed} first ${r.first} unclear ${r.unclear} changed ${r.changed.length}  ${room}  ${cues}`;
}

function riskLines(risk) {
  const db = (v) => (Number.isFinite(v) ? String(v) : v > 0 ? "∞" : "−∞");
  const out = risk.rows.map((r) => `  room ${db(r.lo).padStart(3)} to ${db(r.hi).padEnd(3)} dB  takes ${String(r.n).padStart(4)}  moved ${String(r.moved).padStart(4)}  ${r.n ? Math.round((100 * r.moved) / r.n) : "–"} %`);
  return [...out, `  room unknown       takes ${risk.unknown.n} moved ${risk.unknown.moved}`];
}

async function main() {
  const args = parseArgs(process.argv);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
  const missing = Object.keys(manifest.files).filter((f) => !existsSync(path.join(args.data, f)));
  if (missing.length) throw new Error(`${missing.length} file(s) missing, first ${missing[0]} (run qa/eval/voice-type-replay.mjs --fetch)`);
  const VT = loadVoiceType();
  const detect = shippedDetector();
  const clean = runReplay(manifest, args.data, { VT, detect });
  const cleanTakes = clean.singers.flatMap((s) => s.takes);
  const report = { seed: args.seed, clean: { ...clean.summary, warned: clean.singers.filter((s) => s.noisy).map((s) => s.id) }, conditions: [] };
  const noisyTakes = [];
  console.log(`clean: ${JSON.stringify(report.clean)}`);
  console.log("per cue: median move (ST) / moved over 1 ST / over 3 ST / lost");
  for (const [name, kind, transform] of conditions(manifest, args.data, { seed: args.seed })) {
    if (args.only && !args.only.test(name)) continue;
    const run = runReplay(manifest, args.data, { VT, detect, transform });
    const singers = run.singers.map((s) => ({ id: s.id, cues: s.cues, names: s.all.names, status: s.all.status, noisy: s.noisy, room: s.room }));
    const r = { name, kind, ...compare(clean.singers, run.singers), singers };
    report.conditions.push(r);
    if (kind === "noise") noisyTakes.push(...run.singers.flatMap((s) => s.takes));
    console.log(line(name, r));
    if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1) + "\n");
  }
  // The room check's evidence: every take of the noise rows, and every clean take, by its own room level.
  report.risk = riskBySnr(cleanTakes, [...cleanTakes, ...noisyTakes]);
  console.log("takes by room check, clean and noise rows: how many moved over a semitone against the same take clean");
  riskLines(report.risk).forEach((l) => console.log(l));
  if (args.out) writeFileSync(args.out, JSON.stringify(report, null, 1) + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
