/**
 * Validates the app's own LPC formant reader (resonanceKit.formants in
 * js/scenes/resonance.js) on real voices: the Hillenbrand, Getty, Clark &
 * Wheeler (1995) /hVd/ recordings (45 men, 48 women, 46 children, 12 American
 * English vowels) against the formants the authors measured at each vowel's
 * steady state (bigdata.dat), and re-derives from those errors what the
 * class-2 lessons can decide: I to A's F2 fall (s34) and twang's vowel check
 * (s35). Report: docs/72-FORMANT-VALIDATION.md; numbers:
 * data/formant-validation-h95.v1.json (checked against the report's tables,
 * the shipped reader and the lessons' own rules by
 * tests/node/formant-validation.test.mjs).
 *
 *   node qa/formant-validation.mjs --data <dir> [--sr 48000] [--out <file.json>]
 *     [--reader <resonance.js>] [--candidate <resonance.js>] [--alt-sr 44100] [--synth]
 *   node qa/formant-validation.mjs --markdown data/formant-validation-h95.v1.json
 *
 * <dir> holds bigdata.dat, timedata.dat and the men/, women/, kids/ folders of
 * .wav files from h95-alldata.zip (the report says where it is mirrored and
 * on what terms). The audio is never committed. Without --data the tool says
 * it was skipped and exits 0: CI never downloads the corpus, and no test
 * depends on it. --candidate runs a second reader (a patched copy of
 * resonance.js) at both rates. --synth adds labelled synthetic voices: each
 * speaker's measured F1–F3 through a source-filter model at set pitches up
 * to A4 (440 Hz), where the corpus has almost no voices.
 *
 * The audio is fed as the lessons feed it: resampled to the AudioContext's
 * rate (48 kHz, or --sr 44100), cut into the engine's 2048-sample frames
 * (js/practice-engine.js frameSize) one screen refresh (1/60 s) apart, and
 * each frame goes to formants() unwindowed, as the analyser hands it over.
 *
 * The lessons' rules are re-implemented here with their thresholds as
 * parameters (so a tighter cut can be weighed); the node test holds them,
 * at the lessons' values, to the lessons' own functions.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync, statSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_READER = path.join(ROOT, "js/scenes/resonance.js");

/** The engine's analyser frame at 44.1 and 48 kHz (js/practice-engine.js frameSize). */
export const FRAME = 2048;
/** Frames read each side of the steady state: 9 frames, about ±67 ms at 60 frames a second. */
export const SIDE = 4;
/** A median needs this many readings (vowel-bridge's minReadings; twang asks 8 of a take ≥ 0.8 s long, more than 9 frames give). */
export const MIN_READ = 3;
/** The lessons read formants only at or below this pitch (vowel-bridge f0MaxHz, twang F0_MAX). */
export const F0_MAX = 300;
/** Twang's line: F1 kept only at 1.8·F0 or more (twang-compare.js F1_HARM). */
export const F1_HARM = 1.8;
/** Twang's line: F1 fell when the take sits under it in this share of readings and the neutral in at most 1 − it (F1_UNDER). */
export const F1_UNDER = 0.75;
/** Twang's drop: F1 or F2 more than ln 0.3 (about 26 %) under the neutral's is another vowel (VOWEL_LN). */
export const TWANG_DROP = 0.3;
/** I to A's cut: F2 falls at least ln 0.32 (27 %) from the I to the A (vowel-bridge f2OpenLog). */
export const I_TO_A_CUT = 0.32;
/** A reading more than ln 0.2 (about 18 %) off the hand value is a gross error (another peak, not a bias). */
export const GROSS_LN = 0.2;
/** F0 bands (Hz): upper bounds inclusive, so the lessons' "at most 300 Hz" is the third. */
export const BANDS = Object.freeze([
  { key: "le150", label: "≤ 150", hi: 150 },
  { key: "150-250", label: "150–250", hi: 250 },
  { key: "250-300", label: "250–300", hi: 300 },
  { key: "gt300", label: "> 300", hi: Infinity }
]);
/** The bands the lessons read formants in. */
export const READ_BANDS = Object.freeze(["le150", "150-250", "250-300"]);
export const GROUPS = Object.freeze({ m: "men", w: "women", b: "children", g: "children" });
export const GROUP_KEYS = Object.freeze(["men", "women", "children"]);
export const VOWELS = Object.freeze(["iy", "ih", "ei", "eh", "ae", "ah", "aw", "oa", "oo", "uw", "uh", "er"]);

/* —— Input —— */

/** A RIFF/WAVE file of 16-bit PCM, first channel, as { sr, x } with x in −1..1. Throws on anything else. */
export function parseWav(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") throw new Error("not a RIFF/WAVE file");
  let p = 12;
  let fmt = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString("ascii", p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === "fmt ") fmt = { format: buf.readUInt16LE(p + 8), ch: buf.readUInt16LE(p + 10), sr: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    if (id === "data") return pcm16(buf, p + 8, Math.min(size, buf.length - p - 8), fmt);
    p += 8 + size + (size % 2);
  }
  throw new Error("no data chunk");
}
function pcm16(buf, at, bytes, fmt) {
  if (!fmt || fmt.format !== 1 || fmt.bits !== 16) throw new Error("only 16-bit PCM is read");
  const step = 2 * fmt.ch;
  const n = Math.floor(bytes / step);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = buf.readInt16LE(at + i * step) / 32768;
  return { sr: fmt.sr, x };
}

/**
 * Band-limited resampling (Blackman-windowed sinc, 24 zero crossings each
 * side at the lower rate, cutoff 94 % of the lower Nyquist): flat to 6 kHz
 * from 16 kHz, with the transition band above that, where the reader (which
 * decimates to 11–12 kHz and reads up to 4.8 kHz) never looks.
 */
export function resample(x, srIn, srOut, half = 24) {
  if (srIn === srOut) return Float64Array.from(x);
  const ratio = srOut / srIn;
  const cut = 0.94 * Math.min(1, ratio);
  const reach = half / Math.min(1, ratio);
  const y = new Float64Array(Math.floor(x.length * ratio));
  for (let m = 0; m < y.length; m++) y[m] = interpAt(x, m / ratio, cut, reach);
  return y;
}
function interpAt(x, t, cut, reach) {
  const k0 = Math.max(0, Math.ceil(t - reach));
  const k1 = Math.min(x.length - 1, Math.floor(t + reach));
  let acc = 0;
  for (let k = k0; k <= k1; k++) acc += x[k] * kernel(t - k, cut, reach);
  return acc;
}
function kernel(d, cut, reach) {
  const u = d / reach;
  if (Math.abs(u) >= 1) return 0;
  const w = 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
  return (d === 0 ? cut : Math.sin(Math.PI * cut * d) / (Math.PI * d)) * w;
}

/** Whitespace-separated rows whose first field is a token name (m01ae …); header lines are skipped. */
function rows(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((r) => /^[mwbg]\d\d[a-z]{2}$/.test(r[0]));
}
/** bigdata.dat: { file → { dur, f0, f1, f2, f3 } } at the steady state; 0 (not measurable) becomes null. */
export function parseBigdata(text) {
  const out = {};
  for (const r of rows(text)) {
    const v = r.slice(1, 6).map(Number);
    out[r[0]] = { dur: v[0], f0: v[1] || null, f1: v[2] || null, f2: v[3] || null, f3: v[4] || null };
  }
  return out;
}
/** timedata.dat: { file → { start, end, ss } } in ms from the file's start; ss is the two judges' mean. */
export function parseTimedata(text) {
  const out = {};
  for (const r of rows(text)) {
    const [start, end, c1, c2] = r.slice(1, 5).map(Number);
    const cs = [c1, c2].filter((c) => c > 0);
    out[r[0]] = { start, end, ss: cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : (start + end) / 2 };
  }
  return out;
}


/* —— Reading —— */

/** Where the reader starts and ends in js/scenes/resonance.js: lpcTables() and formants(), nothing of the s20 scenes. */
export const READER_FROM = "/* —— Vowel formants (LPC), approximate —— */";
export const READER_TO = "/* —— Take capture";
/** The reader's own source, so its hash moves with the reader and not with an edit elsewhere in the file. */
export function readerSource(text) {
  const a = text.indexOf(READER_FROM);
  const b = a < 0 ? -1 : text.indexOf(READER_TO, a);
  if (b < 0) throw new Error(`the reader's markers ("${READER_FROM}" … "${READER_TO}") are not in the file`);
  return text.slice(a, b);
}
export function readerSha(file) {
  return createHash("sha256").update(readerSource(readFileSync(file, "utf8"))).digest("hex").slice(0, 16);
}

/** formants() from a copy of js/scenes/resonance.js (the app's by default), loaded the way the node tests load it. */
export function loadReader(file = APP_READER) {
  const win = { VTViz: { C: {}, L: (es) => es, clamp: (x, a, b) => Math.min(b, Math.max(a, x)), scenes: {} } };
  runInNewContext(readFileSync(file, "utf8"), { window: win, console, Math, Float32Array, Float64Array });
  return win.VTViz.scenes.resonanceKit.formants;
}

/**
 * The frames around time `ms`: frame k is centred k screen refreshes (1/60 s)
 * after it, kept when its centre lies inside the vowel [lo, hi] ms and the
 * whole frame inside the audio. Returns [{ k, at (first sample) }].
 */
export function framesAround(len, sr, ms, lo, hi, side = SIDE) {
  const hop = Math.round(sr / 60);
  const c0 = Math.round((ms / 1000) * sr);
  const out = [];
  for (let k = -side; k <= side; k++) {
    const c = c0 + k * hop;
    const at = c - FRAME / 2;
    const t = (c / sr) * 1000;
    if (t >= lo && t <= hi && at >= 0 && at + FRAME <= len) out.push({ k, at });
  }
  return out;
}

/** formants() on each frame, handed over as a Float32Array like the analyser's buffer. */
export function readFrames(y, frames, sr, formants) {
  return frames.map(({ k, at }) => {
    const f = formants(Float32Array.from(y.subarray(at, at + FRAME)), sr);
    return { k, f1: f ? f.f1 : null, f2: f ? f.f2 : null };
  });
}

export function median(list) {
  const a = list.filter(Number.isFinite).sort((p, q) => p - q);
  if (!a.length) return null;
  const k = Math.floor(a.length / 2);
  return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2;
}
/** The p-th quantile (0..1), linear between order statistics (R's default, type 7). */
export function quantile(list, p) {
  const a = list.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return null;
  const h = (a.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, a.length - 1);
  return a[lo] + (h - lo) * (a[hi] - a[lo]);
}
export function round(x, d) {
  if (x == null || !Number.isFinite(x)) return null;
  const s = Math.pow(10, d);
  return Math.round(x * s) / s;
}
function pct(part, whole, d = 0) {
  return whole ? round((100 * part) / whole, d) : null;
}
export function bandOf(f0) {
  if (!(f0 > 0)) return null;
  return BANDS.find((b) => f0 <= b.hi).key;
}

/** The median of a list's finite values when it has at least `min` of them, else null. */
export function medianOf(list, min = MIN_READ) {
  const a = list.filter(Number.isFinite);
  return a.length >= min ? median(a) : null;
}

/** A token from its reads: hand values, band, group, the frame at the steady state (k = 0) and the median of the frames. */
function tokenOf(file, hand, f0, reads) {
  const at = reads.find((r) => r.k === 0) || { f1: null, f2: null };
  return {
    file,
    spk: file.slice(0, 3),
    group: GROUPS[file[0]],
    vowel: file.slice(3, 5),
    f0,
    band: bandOf(f0),
    hand: { f1: hand.f1, f2: hand.f2 },
    frame: { f1: at.f1, f2: at.f2 },
    med: { f1: medianOf(reads.map((r) => r.f1)), f2: medianOf(reads.map((r) => r.f2)) },
    reads: reads.map((r) => [r.k, r.f1, r.f2])
  };
}
/** Everything one recorded token gives, read at `sr`. */
export function readToken(file, wav, hand, time, sr, formants) {
  const y = resample(wav.x, wav.sr, sr);
  const frames = framesAround(y.length, sr, time.ss, time.start, time.end);
  return tokenOf(file, hand, hand.f0, readFrames(y, frames, sr, formants));
}

/* —— Uncertainty —— */

/** A seeded uniform generator (mulberry32), so every interval in the summary is reproducible. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/**
 * One bootstrap sample of a list of pairs, resampling speakers (with all
 * their pairs) rather than pairs: the pairs that share one speaker's /i/ or
 * /eɪ/ are not independent.
 */
export function resampleSpeakers(pairs, rnd) {
  const by = new Map();
  for (const p of pairs) {
    if (!by.has(p.spk)) by.set(p.spk, []);
    by.get(p.spk).push(p);
  }
  const spk = [...by.keys()];
  const out = [];
  for (let i = 0; i < spk.length; i++) out.push(...by.get(spk[Math.floor(rnd() * spk.length)]));
  return out;
}
/** 2000 speaker-clustered resamples, seeded. */
export const BOOT = Object.freeze({ B: 2000, seed: 1995 });
export function bootstrap(pairs, stat, { B, seed } = BOOT) {
  const rnd = rng(seed);
  return Array.from({ length: B }, () => stat(resampleSpeakers(pairs, rnd)));
}
/** Wilson's 95 % interval (in %, whole numbers) for k of n independent cases; null for n = 0. */
export function wilson(k, n, z = 1.96) {
  if (!n) return null;
  const p = k / n;
  const z2 = z * z;
  const den = 1 + z2 / n;
  const mid = (p + z2 / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return [round(100 * Math.max(0, mid - half), 0), round(100 * Math.min(1, mid + half), 0)];
}

/* —— Error of the reader —— */

/** Error stats of one formant over the tokens with a hand value; `read` is "frame" or "med". */
export function errorStats(tokens, read, key) {
  const pairs = tokens.filter((t) => t.hand[key] > 0);
  const got = pairs.filter((t) => Number.isFinite(t[read][key]));
  const hz = got.map((t) => Math.abs(t[read][key] - t.hand[key]));
  const rel = got.map((t) => (100 * Math.abs(t[read][key] - t.hand[key])) / t.hand[key]);
  const gross = got.filter((t) => Math.abs(Math.log(t[read][key] / t.hand[key])) > GROSS_LN).length;
  return {
    n: pairs.length,
    readPct: pct(got.length, pairs.length),
    medHz: round(median(hz), 0),
    p90Hz: round(quantile(hz, 0.9), 0),
    medPct: round(median(rel), 1),
    p90Pct: round(quantile(rel, 0.9), 1),
    grossPct: pct(gross, got.length, 1),
    gross,
    read: got.length
  };
}

/** One table: a row per key of `by` (group, band or vowel), F1 and F2 error, for one way of reading. */
export function errorTable(tokens, read, by, keys) {
  return keys.map((k) => {
    const sub = tokens.filter((t) => t[by] === k);
    return { key: k, f1: errorStats(sub, read, "f1"), f2: errorStats(sub, read, "f2") };
  });
}
/** All tokens at once (F1, F2), and the /i/ alone (its F2 is the one the reader stops looking for at 3 kHz). */
export function overallOf(tokens) {
  return { f1: errorStats(tokens, "med", "f1"), f2: errorStats(tokens, "med", "f2"), iy: errorStats(tokens.filter((t) => t.vowel === "iy"), "med", "f2") };
}

/** Each group's /i/: tokens, F2 not read, hand F2 above the reader's 3000 Hz ceiling, and both. */
export function iyUnread(tokens) {
  return GROUP_KEYS.map((g) => {
    const iy = tokens.filter((t) => t.group === g && t.vowel === "iy");
    const unread = (t) => !Number.isFinite(t.med.f2);
    const over = (t) => t.hand.f2 > 3000;
    return { key: g, n: iy.length, unread: iy.filter(unread).length, over: iy.filter(over).length, both: iy.filter((t) => unread(t) && over(t)).length };
  });
}

/** Open vowels' F2 error by how far F2 sits from F1 (hand values, ln F2/F1): close formants merge into one peak. */
export const SPACING = Object.freeze([
  { key: "lt0.5", label: "< 1.65", hi: 0.5 },
  { key: "0.5-0.6", label: "1.65–1.82", hi: 0.6 },
  { key: "0.6-0.69", label: "1.82–2.0", hi: 0.69 },
  { key: "ge0.69", label: "≥ 2.0", hi: Infinity }
]);
export const OPEN_VOWELS = Object.freeze(["ah", "aw", "uh"]);
export function spacingOf(t) {
  return t.hand.f1 > 0 && t.hand.f2 > 0 ? Math.log(t.hand.f2 / t.hand.f1) : null;
}
/** Per spacing bin, the open vowels read at or below 300 Hz: tokens and gross F2 errors. */
export function spacingTable(tokens) {
  const open = tokens.filter((t) => OPEN_VOWELS.includes(t.vowel) && READ_BANDS.includes(t.band) && spacingOf(t) != null);
  let lo = -Infinity;
  return SPACING.map((b) => {
    const sub = open.filter((t) => spacingOf(t) >= lo && spacingOf(t) < b.hi);
    lo = b.hi;
    const s = errorStats(sub, "med", "f2");
    return { key: b.key, n: s.n, read: s.read, gross: s.gross };
  });
}

/* —— I to A (s34): an F2 fall from the speaker's own /i/ —— */

function bySpeaker(tokens) {
  const out = new Map();
  for (const t of tokens) {
    if (!out.has(t.spk)) out.set(t.spk, {});
    out.get(t.spk)[t.vowel] = t;
  }
  return out;
}
function finiteLog(x, y) {
  return Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0 ? Math.log(x / y) : null;
}

/**
 * One speaker's fall from vowel a to vowel b in ln units, of formant `key`, as
 * the hand measured it and as the app read it (medians of frames; null when
 * either end has no reading). The band is the higher of the two F0s, so a
 * pair in "≤ 300" had both ends at or below 300 Hz. spacing: the second
 * vowel's hand ln F2/F1; aUnread: the first vowel gave no reading.
 */
export function pairFalls(tokens, a, b, key = "f2") {
  const out = [];
  for (const [spk, v] of bySpeaker(tokens)) {
    const x = v[a];
    const y = v[b];
    if (!x || !y || !(x.hand[key] > 0) || !(y.hand[key] > 0)) continue;
    out.push({ spk, group: y.group, band: bandOf(Math.max(x.f0, y.f0)), spacing: spacingOf(y), hand: Math.log(x.hand[key] / y.hand[key]), meas: finiteLog(x.med[key], y.med[key]), aUnread: !Number.isFinite(x.med[key]) });
  }
  return out;
}

/** I to A's outcome for one pair (vowel-bridge.js openEnough on F2): "opened", "noOpen" or "unread". */
export function iToAOutcome(fall, cut = I_TO_A_CUT) {
  if (fall == null) return "unread";
  return fall >= cut ? "opened" : "noOpen";
}
/** Men, women, children among a list of pairs or tokens. */
export function groupCounts(list) {
  return GROUP_KEYS.map((g) => list.filter((x) => x.group === g).length);
}

/** The outcomes of /i/ → v in one band, as counts of n (one pair per speaker): opened, not opened, unread (unreadI: the /i/ gave no F2), and the hand-measured fall at or past the cut. */
export function outcomeRow(pairs) {
  const count = (o) => pairs.filter((p) => iToAOutcome(p.meas) === o).length;
  return {
    n: pairs.length,
    groups: groupCounts(pairs),
    opened: count("opened"),
    noOpen: count("noOpen"),
    unread: count("unread"),
    unreadI: pairs.filter((p) => p.meas == null && p.aUnread).length,
    hand: pairs.filter((p) => p.hand >= I_TO_A_CUT).length,
    handFall: round(median(pairs.map((p) => p.hand)), 2)
  };
}

/**
 * How finely a change of F2 between two of a speaker's vowels is measured:
 * e = measured minus hand-measured ln ratio. Gross errors (|e| > 0.2: another
 * peak read) are counted apart.
 */
export function detectability(pairs) {
  const e = errorsOf(pairs);
  if (!e.length) return { n: 0, q10: null, q90: null, width: null, grossPct: null };
  const q10 = quantile(e, 0.1);
  const q90 = quantile(e, 0.9);
  return { n: e.length, q10: round(q10, 3), q90: round(q90, 3), width: round(q90 - q10, 3), grossPct: pct(e.filter((x) => Math.abs(x) > GROSS_LN).length, e.length, 1) };
}
function errorsOf(pairs) {
  return pairs.filter((p) => p.meas != null).map((p) => p.meas - p.hand);
}

/** The A the rule must pass and the E-like vowels it must not, as American English gives them. */
export const I_TO = Object.freeze({ a: ["ah", "uh"], e: ["ei", "eh", "ae"] });
/**
 * Spanish men's I → E (its low tail) and I → A falls of ln F2 the lesson's cut
 * sits between (Chládková, Escudero & Boersma 2011; vowel-bridge.js), and the
 * F2/F1 of their /a/ (612–658 and 1356–1389 Hz: ratio 2.1–2.2, ln 0.75–0.80).
 * aSpacing: an A at least this far from F1 (ln 0.69, ratio 2.0) is "Spanish-like".
 */
export const SPANISH = Object.freeze({ fallELow: 0.285, fallA: 0.46, aSpacing: 0.69 });
/**
 * Each side of the cut on its own error: a cut at θ lets at most 10 % of a
 * Spanish low-tail E through when θ ≥ 0.285 + q90(e of the E pairs) (the
 * lower edge), and passes at least 90 % of Spanish I → A when θ ≤ 0.46 +
 * q10(e of the A pairs) (the upper edge). The E pairs carry no gross error;
 * the A pairs do (F3 read as F2), so pooling the two hides the A side's
 * misses. wrong: the cut 0.32 is outside that edge.
 */
export const SIDES = Object.freeze({
  e: Object.freeze({ vowels: I_TO.e, p: 0.9, anchor: SPANISH.fallELow, wrong: (x) => x > I_TO_A_CUT }),
  a: Object.freeze({ vowels: I_TO.a, p: 0.1, anchor: SPANISH.fallA, wrong: (x) => x < I_TO_A_CUT }),
  aWide: Object.freeze({ vowels: I_TO.a, p: 0.1, anchor: SPANISH.fallA, wrong: (x) => x < I_TO_A_CUT, wide: true })
});
/** The cuts weighed: today's 0.32 and three steps of 0.02 either side. */
export const SWEEP = Object.freeze([0.26, 0.28, 0.3, 0.32, 0.34, 0.36, 0.38]);

export function edgeOf(pairs, side) {
  const e = errorsOf(pairs);
  return e.length ? SIDES[side].anchor + quantile(e, SIDES[side].p) : null;
}
/** The share (%) of a side's pairs whose Spanish fall, read with this pair's error, reaches the cut. */
export function passShare(pairs, side, cut) {
  const e = errorsOf(pairs);
  return e.length ? (100 * e.filter((x) => SIDES[side].anchor + x >= cut).length) / e.length : null;
}
function ciOf(list, d) {
  return list.length ? [round(quantile(list, 0.025), d), round(quantile(list, 0.975), d)] : null;
}
/**
 * One side in one band: the error's spread, the edge with its speaker-clustered
 * 95 % interval, the bootstrap share that puts 0.32 outside the edge, and the
 * Spanish fall's pass share at each cut of SWEEP with its interval.
 */
export function sideStats(pairs, side, boot = BOOT) {
  const read = pairs.filter((p) => p.meas != null && (!SIDES[side].wide || p.spacing >= SPANISH.aSpacing));
  const d = detectability(read);
  const bs = read.length ? bootstrap(read, (ps) => [edgeOf(ps, side), ...SWEEP.map((c) => passShare(ps, side, c))], boot) : [];
  const col = (i) => bs.map((b) => b[i]);
  return {
    n: d.n,
    speakers: new Set(read.map((p) => p.spk)).size,
    q10: d.q10,
    q90: d.q90,
    grossPct: d.grossPct,
    edge: round(edgeOf(read, side), 3),
    edgeCi: ciOf(col(0), 3),
    wrongPct: bs.length ? pct(bs.filter((b) => SIDES[side].wrong(b[0])).length, bs.length) : null,
    sweep: SWEEP.map((cut, i) => ({ cut, pass: round(passShare(read, side, cut), 0), ci: ciOf(col(i + 1), 0) }))
  };
}

function bandPairs(tokens, a, vs, band, key = "f2") {
  return vs.flatMap((v) => pairFalls(tokens, a, v, key)).filter((p) => p.band === band);
}
/** Per band: each vowel's outcomes after the /i/, and each side's edge (E pairs, A pairs, Spanish-like A pairs). */
export function iToA(tokens, boot = BOOT) {
  return BANDS.map(({ key: band }) => {
    const row = { band, side: {} };
    for (const v of [...I_TO.a, ...I_TO.e]) row[v] = outcomeRow(bandPairs(tokens, "iy", [v], band));
    for (const s of Object.keys(SIDES)) row.side[s] = sideStats(bandPairs(tokens, "iy", SIDES[s].vowels, band), s, boot);
    return row;
  });
}

/* —— Twang (s35): the vowel check against the neutral /e/ —— */

/** One frame as twang keeps it (twang-compare.js formantRead): nothing above 300 Hz, F1 only at 1.8·F0 or more. */
export function twangFrame(f1, f2, f0) {
  if (!(f0 > 0) || f0 > F0_MAX) return { f1: null, f2: null, under: null };
  const under = Number.isFinite(f1) ? f1 < F1_HARM * f0 : null;
  return { f1: under === false ? f1 : null, f2: Number.isFinite(f2) ? f2 : null, under };
}
/** A token as twang reads a take: medians of the kept F1 and F2, and the share of F1 readings under the line. */
export function twangTake(reads, f0, min = MIN_READ) {
  const fr = reads.map(([, f1, f2]) => twangFrame(f1, f2, f0));
  const flags = fr.map((x) => x.under).filter((u) => typeof u === "boolean");
  return { f1: medianOf(fr.map((x) => x.f1), min), f2: medianOf(fr.map((x) => x.f2), min), f1Under: flags.length >= min ? flags.filter(Boolean).length / flags.length : null };
}
/** The same take as a perfect reader would give it: the hand values in every frame. */
export function twangHand(t) {
  return twangTake([[0, t.hand.f1, t.hand.f2]], t.f0, 1);
}
/**
 * twang-compare.js vowelMoved: F1 fell under the line (the neutral over it in
 * ≥ 75 % of readings, the take under it in ≥ 75 %), or F1 or F2 more than
 * ln 0.3 under the neutral's. "unchecked" when nothing could be compared:
 * the lesson then compares the take's brightness as if it were the /e/.
 */
export function twangVerdict(neutral, take, cutF1 = TWANG_DROP, cutF2 = TWANG_DROP) {
  const lineable = Number.isFinite(neutral.f1Under) && Number.isFinite(take.f1Under);
  if (lineable && neutral.f1Under <= 1 - F1_UNDER && take.f1Under >= F1_UNDER) return "vowel";
  const d1 = finiteLog(take.f1, neutral.f1);
  const d2 = finiteLog(take.f2, neutral.f2);
  if ((d1 != null && d1 < -cutF1) || (d2 != null && d2 < -cutF2)) return "vowel";
  return d1 == null && d2 == null && !lineable ? "unchecked" : "same";
}

/** Per band and take vowel: how often a take of that vowel after a neutral /eɪ/ is called another vowel, missed, or not checked. */
export const TWANG_TAKES = Object.freeze(["iy", "ih", "eh", "ah", "oa", "uw"]);
/** A tighter drop to weigh against today's: ln 0.2, about 18 % (F1 alone, then F1 and F2). */
export const TWANG_ALT = 0.2;
function twangPairs(spk, v, band) {
  return spk.filter((s) => s.ei && s[v] && (band == null || bandOf(Math.max(s.ei.f0, s[v].f0)) === band)).map((s) => ({ neutral: s.ei, take: s[v] }));
}
/** One take vowel in one band, as counts of n (one pair per speaker). */
export function twangRow(pairs) {
  const reads = pairs.map(({ neutral, take }) => [twangTake(neutral.reads, neutral.f0), twangTake(take.reads, take.f0)]);
  const count = (cuts, v = "vowel") => reads.filter(([n, t]) => twangVerdict(n, t, ...cuts) === v).length;
  return {
    n: pairs.length,
    groups: groupCounts(pairs.map((p) => p.take)),
    vowel: count([]),
    unchecked: count([], "unchecked"),
    hand: pairs.filter((s) => twangVerdict(twangHand(s.neutral), twangHand(s.take)) === "vowel").length,
    altF1: count([TWANG_ALT]),
    altBoth: count([TWANG_ALT, TWANG_ALT]),
    handF1Fall: round(median(pairs.map((p) => finiteLog(p.take.hand.f1, p.neutral.hand.f1))), 2)
  };
}
/**
 * The error of twang's comparison of one formant (kept readings, medians)
 * against the hand values, over a speaker's /eɪ/ and each of their other
 * vowels: e as in detectability. below: the share with e under −0.3 (−0.2),
 * which alone would call a take of the same vowel "another vowel". readPast /
 * handPast: pairs whose read drop crossed −0.3 where the hand's did not, and
 * the other way round.
 */
export function twangError(pairs, key) {
  const e = [];
  let readPast = 0;
  let handPast = 0;
  for (const { neutral, take } of pairs) {
    const r = finiteLog(twangTake(take.reads, take.f0)[key], twangTake(neutral.reads, neutral.f0)[key]);
    const h = finiteLog(take.hand[key], neutral.hand[key]);
    if (r == null || h == null) continue;
    e.push(r - h);
    if (r < -TWANG_DROP && h >= -TWANG_DROP) readPast++;
    if (h < -TWANG_DROP && r >= -TWANG_DROP) handPast++;
  }
  const below = (c) => pct(e.filter((x) => x < -c).length, e.length, 1);
  return { n: e.length, q10: round(quantile(e, 0.1), 3), q90: round(quantile(e, 0.9), 3), belowDrop: below(TWANG_DROP), belowAlt: below(TWANG_ALT), readPast, handPast };
}
export function twang(tokens, bands = BANDS.map((b) => b.key)) {
  const spk = [...bySpeaker(tokens).values()];
  return bands.map((band) => {
    const row = { band };
    for (const v of TWANG_TAKES) row[v] = twangRow(twangPairs(spk, v, band));
    const others = VOWELS.filter((v) => v !== "ei").flatMap((v) => twangPairs(spk, v, band));
    row.error = { f1: twangError(others, "f1"), f2: twangError(others, "f2") };
    return row;
  });
}

/* —— Synthetic voices (labelled synthetic): each speaker's measured formants at a set pitch —— */

/**
 * The corpus has 10 tokens above 300 Hz, so the gate itself cannot be tested
 * on it. Each speaker's hand F1–F3 (F4, F5 at 1.4 and 1.8 times F3, a
 * uniform tube's spacing) through a cascade of Klatt (1980) resonators with
 * Hawks & Miller (1995) bandwidths, excited by a Rosenberg (1971) glottal
 * pulse (40 % opening, 16 % closing) radiated (first difference), with
 * 0.5 % jitter, 0.2 dB shimmer and aspiration noise 25 dB under the source,
 * at 48 kHz. "own" is each token's own F0 (a check of the synthetic voices
 * against the recorded ones); the rest are set pitches from C4 to A4.
 */
export const SYNTH = Object.freeze({ sr: 48000, sec: 0.4, steps: Object.freeze(["own", 262, 294, 330, 370, 440]), jitter: 0.005, shimmerDb: 0.2, hnrDb: 25, open: 0.4, close: 0.16, seed: 1995 });
const HM_LO = [165.327516, -6.73636734e-1, 1.80874446e-3, -4.52201682e-6, 7.49514e-9, -4.70219241e-12];
const HM_HI = [15.8146139, 8.10159009e-2, -9.79728215e-5, 5.28725064e-8, -1.07099364e-11, 7.91528509e-16];
/** Hawks & Miller's (1995) bandwidth (Hz) of a formant at f Hz and pitch f0; the polynomial is held at 5 kHz, past which it was not fitted. */
export function hawksMiller(f, f0) {
  const x = Math.min(f, 5000);
  const c = x < 500 ? HM_LO : HM_HI;
  let b = 0;
  for (let k = c.length - 1; k >= 0; k--) b = b * x + c[k];
  return (1 + (0.25 * (f0 - 132)) / 88) * b;
}
function gauss(rnd) {
  return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
}
/** The glottal cycles of `sec` seconds at f0: each period with jitter, each amplitude with shimmer. */
export function glottalCycles(f0, sec, rnd, o = SYNTH) {
  const out = [];
  for (let t = 0; t < sec; ) {
    const T = (1 + o.jitter * gauss(rnd)) / f0;
    out.push({ T, amp: Math.pow(10, (o.shimmerDb * gauss(rnd)) / 20) });
    t += T;
  }
  return out;
}
function rosenberg(u, o) {
  if (u <= o.open) return 0.5 * (1 - Math.cos((Math.PI * u) / o.open));
  if (u <= o.open + o.close) return Math.cos((Math.PI * (u - o.open)) / (2 * o.close));
  return 0;
}
/** The radiated glottal flow (its first difference) over the cycles, plus white aspiration noise o.hnrDb under it. */
export function glottalSource(cycles, sr, rnd, o = SYNTH) {
  const n = Math.floor(cycles.reduce((s, c) => s + c.T, 0) * sr);
  const x = new Float64Array(n);
  let k = 0;
  let start = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    while (k < cycles.length - 1 && t >= start + cycles[k].T) start += cycles[k++].T;
    const g = cycles[k].amp * rosenberg((t - start) / cycles[k].T, o);
    x[i] = g - prev;
    prev = g;
  }
  const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / Math.max(1, n));
  const amp = rms * Math.pow(10, -o.hnrDb / 20);
  for (let i = 0; i < n; i++) x[i] += amp * gauss(rnd);
  return x;
}
/** A Klatt (1980) two-pole resonator at f Hz with bandwidth bw, unity gain at 0 Hz. */
export function resonate(x, f, bw, sr) {
  const c = -Math.exp((-2 * Math.PI * bw) / sr);
  const b = 2 * Math.exp((-Math.PI * bw) / sr) * Math.cos((2 * Math.PI * f) / sr);
  const a = 1 - b - c;
  const y = new Float64Array(x.length);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = a * x[i] + b * y1 + c * y2;
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
/** One vowel: F1–F3 as given, F4 and F5 from F3, at f0; peak at 0.5 of full scale. */
export function synthVowel(f1, f2, f3, f0, rnd, o = SYNTH) {
  let y = glottalSource(glottalCycles(f0, o.sec, rnd, o), o.sr, rnd, o);
  for (const f of [f1, f2, f3, 1.4 * f3, 1.8 * f3]) y = resonate(y, f, hawksMiller(f, f0), o.sr);
  const peak = y.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  return y.map((v) => (0.5 * v) / peak);
}
/** Every bigdata.dat token with F0 and F1–F3, synthesised at `step` (a pitch in Hz, or "own") and read like a recording. */
export function synthCorpus(hand, step, formants, o = SYNTH) {
  const rnd = rng(o.seed + (step === "own" ? 0 : step));
  const files = Object.keys(hand)
    .filter((f) => hand[f].f0 > 0 && hand[f].f1 > 0 && hand[f].f2 > 0 && hand[f].f3 > 0)
    .sort();
  return files.map((f) => {
    const h = hand[f];
    const f0 = step === "own" ? h.f0 : step;
    const y = synthVowel(h.f1, h.f2, h.f3, f0, rnd, o);
    const ms = (o.sec * 1000) / 2;
    return tokenOf(f, h, f0, readFrames(y, framesAround(y.length, o.sr, ms, 0, o.sec * 1000), o.sr, formants));
  });
}
/** What the report shows of one set of synthetic tokens: I to A's /ɑ/ and /ɛ/ and its two sides; twang's /i/ and /ɛ/ where the lessons read formants. */
function synthLessons(tokens, step) {
  const pairs = (vs) => vs.flatMap((v) => pairFalls(tokens, "iy", v));
  const tw = step === "own" || step <= F0_MAX ? twang(tokens, [null])[0] : null;
  return {
    tokens: tokens.length,
    iToA: { ah: outcomeRow(pairs(["ah"])), eh: outcomeRow(pairs(["eh"])) },
    side: leanSides({ e: sideStats(pairs(I_TO.e), "e"), a: sideStats(pairs(I_TO.a), "a") }),
    twang: tw && { iy: tw.iy, eh: tw.eh }
  };
}
/**
 * One pitch step: the reader's error over every token, and the lessons'
 * outcomes for each group apart (a man's formants at D4 are a tenor's, not
 * the lessons' C3–E3; a woman's are what I to A reads at C4–E4).
 */
export function synthStep(tokens, step) {
  const groups = Object.fromEntries(GROUP_KEYS.map((g) => [g, synthLessons(tokens.filter((t) => t.group === g), step)]));
  return { step, tokens: tokens.length, overall: overallOf(tokens), ah: errorStats(tokens.filter((t) => t.vowel === "ah"), "med", "f2"), groups };
}

/* —— The report's tables (docs/72), drawn from the summary and read back by the test —— */

const GROUP_LABEL = Object.freeze({ men: "Men", women: "Women", children: "Children" });
const BAND_LABEL = Object.freeze(Object.fromEntries(BANDS.map((b) => [b.key, b.label])));
export const VOWEL_LABEL = Object.freeze({ iy: "/i/ heed", ih: "/ɪ/ hid", ei: "/eɪ/ hayed", eh: "/ɛ/ head", ae: "/æ/ had", ah: "/ɑ/ hod", aw: "/ɔ/ hawed", oa: "/o/ hoed", oo: "/ʊ/ hood", uw: "/u/ who'd", uh: "/ʌ/ hud", er: "/ɝ/ heard" });
const SIDE_LABEL = Object.freeze({ e: "E (/eɪ/ /ɛ/ /æ/): cut from", a: "A (/ɑ/ /ʌ/): cut up to", aWide: "A with F2/F1 ≥ 2.0: cut up to" });
const ERR_HEAD = ["Tokens", "F1 read %", "F1 median Hz", "F1 p90 Hz", "F1 median %", "F1 p90 %", "F2 read %", "F2 median Hz", "F2 p90 Hz", "F2 median %", "F2 p90 %", "F2 gross %"];
const errCols = (r) => [r.f1.n, r.f1.readPct, r.f1.medHz, r.f1.p90Hz, r.f1.medPct, r.f1.p90Pct, r.f2.readPct, r.f2.medHz, r.f2.p90Hz, r.f2.medPct, r.f2.p90Pct, r.f2.grossPct];
const candVowel = (s, k) => (s.candidate ? s.candidate.byVowel.find((r) => r.key === k).f2 : {});

/** "k/n as a %, (Wilson 95 % interval)", or null for n = 0. */
export function pctCi(k, n) {
  const ci = wilson(k, n);
  return ci ? `${pct(k, n)} (${ci[0]}–${ci[1]})` : null;
}
const range = (ci) => (ci ? `${ci[0]} to ${ci[1]}` : null);
const sweepCell = (s) => (s.pass == null ? null : `${s.pass} (${s.ci[0]}–${s.ci[1]})`);
const groupsCell = (g) => g.join("/");
const bandVowelRows = (rows, vowels, cells) => rows.flatMap((r) => vowels.map((v) => [BAND_LABEL[r.band], VOWEL_LABEL[v], ...cells(r, v)]));
const opened = (r, v) => (r ? pctCi(r[v].opened, r[v].n) : null);
/** The readers the summary holds, each with its rate's I to A rows (missing ones as null). */
function readerIToA(s) {
  const alt = s.altRate || {};
  return [s.iToA, s.candidate && s.candidate.iToA, alt.iToA, alt.candidate && alt.candidate.iToA];
}
function overallRows(s) {
  const alt = s.altRate || {};
  const list = [
    ["App reader, 48 kHz", s.overall],
    ["Candidate, 48 kHz", s.candidate && s.candidate.overall],
    ["App reader, 44.1 kHz", alt.overall],
    ["Candidate, 44.1 kHz", alt.candidate && alt.candidate.overall]
  ];
  return list.filter(([, o]) => o).map(([label, o]) => [label, o.f1.n, o.f1.readPct, o.f1.p90Pct, o.f1.grossPct, o.f2.readPct, o.f2.p90Pct, o.f2.grossPct, o.iy.readPct]);
}
function detectRows(s) {
  const readers = [
    ["App", s.iToA],
    ["Candidate", s.candidate && s.candidate.iToA]
  ].filter(([, rows]) => rows);
  return READ_BANDS.flatMap((band) =>
    Object.keys(SIDES).flatMap((side) =>
      readers.map(([name, rows]) => {
        const d = rows.find((r) => r.band === band).side[side];
        return [BAND_LABEL[band], SIDE_LABEL[side], name, d.n, d.speakers, d.q10, d.q90, d.grossPct, d.edge, range(d.edgeCi), d.wrongPct];
      })
    )
  );
}
function sweepRows(s) {
  return READ_BANDS.flatMap((band) => {
    const r = s.iToA.find((x) => x.band === band).side;
    return SWEEP.map((cut, i) => [BAND_LABEL[band], cut, sweepCell(r.e.sweep[i]), sweepCell(r.a.sweep[i]), sweepCell(r.aWide.sweep[i])]);
  });
}
function spacingRows(s) {
  const cand = s.candidate ? s.candidate.spacing : [];
  return s.spacing.map((r, i) => [SPACING[i].label, r.n, r.read, pctCi(r.gross, r.read), cand[i] ? pctCi(cand[i].gross, cand[i].read) : null]);
}
function twangRows(s) {
  const cand = s.candidate ? s.candidate.twang : [];
  return s.twang.flatMap((r, b) =>
    TWANG_TAKES.map((v) => {
      const x = r[v];
      const c = cand[b] && cand[b][v];
      return [BAND_LABEL[r.band], VOWEL_LABEL[v], x.n, groupsCell(x.groups), pctCi(x.vowel, x.n), pct(x.unchecked, x.n), pct(x.hand, x.n), x.handF1Fall, pctCi(x.altF1, x.n), pct(x.altBoth, x.n), c ? pct(c.vowel, c.n) : null];
    })
  );
}
const synthLabel = (step) => (step === "own" ? "Own F0 (check)" : step);
function synthLessonRows(s) {
  return s.synth.steps.flatMap((st) =>
    GROUP_KEYS.map((g) => {
      const x = st.groups[g];
      const t = x.twang;
      return [synthLabel(st.step), GROUP_LABEL[g], x.side.e.edge, range(x.side.e.edgeCi), x.side.e.wrongPct, x.side.a.edge, pctCi(x.iToA.ah.opened, x.iToA.ah.n), pctCi(x.iToA.eh.opened, x.iToA.eh.n), t ? pctCi(t.iy.vowel, t.iy.n) : null, t ? pct(t.iy.unchecked, t.iy.n) : null, t ? pct(t.iy.hand, t.iy.n) : null, t ? pct(t.eh.vowel, t.eh.n) : null];
    })
  );
}

/** Each table of the report: its header and its rows from the summary (labels, then numbers; null is "—"). */
export const TABLES = Object.freeze({
  "errors-group": { head: ["Group", ...ERR_HEAD], rows: (s) => s.byGroup.median.map((r) => [GROUP_LABEL[r.key], ...errCols(r)]) },
  "errors-band": { head: ["F0 band (Hz)", ...ERR_HEAD], rows: (s) => s.byBand.median.map((r) => [BAND_LABEL[r.key], ...errCols(r)]) },
  "errors-group-frame": { head: ["Group", ...ERR_HEAD], rows: (s) => s.byGroup.frame.map((r) => [GROUP_LABEL[r.key], ...errCols(r)]) },
  "errors-band-frame": { head: ["F0 band (Hz)", ...ERR_HEAD], rows: (s) => s.byBand.frame.map((r) => [BAND_LABEL[r.key], ...errCols(r)]) },
  "errors-vowel": {
    head: ["Vowel", "F1 read %", "F1 median %", "F1 p90 %", "F2 read %", "F2 median %", "F2 p90 %", "F2 gross %", "Candidate F2 read %", "Candidate F2 p90 %", "Candidate F2 gross %"],
    rows: (s) => s.byVowel.map((r) => [VOWEL_LABEL[r.key], r.f1.readPct, r.f1.medPct, r.f1.p90Pct, r.f2.readPct, r.f2.medPct, r.f2.p90Pct, r.f2.grossPct, candVowel(s, r.key).readPct, candVowel(s, r.key).p90Pct, candVowel(s, r.key).grossPct])
  },
  "errors-overall": {
    head: ["Reader", "Tokens", "F1 read %", "F1 p90 %", "F1 gross %", "F2 read %", "F2 p90 %", "F2 gross %", "/i/ F2 read %"],
    rows: overallRows
  },
  spacing: {
    head: ["F2/F1 (hand)", "Open-vowel tokens", "F2 read", "F2 gross % (95 % CI)", "Candidate F2 gross % (95 % CI)"],
    rows: spacingRows
  },
  "i-unread": {
    head: ["Group", "/i/ tokens", "F2 not read", "Hand F2 > 3000 Hz", "Not read, hand F2 > 3000 Hz", "Candidate: F2 not read"],
    rows: (s) => s.iyUnread.map((r, i) => [GROUP_LABEL[r.key], r.n, r.unread, r.over, r.both, s.candidate ? s.candidate.iyUnread[i].unread : null])
  },
  "i-to-a": {
    head: ["F0 band (Hz)", "Vowel after /i/", "Pairs", "Men/women/children", "Opened % (95 % CI)", "Not opened % (95 % CI)", "Unread % (95 % CI)", "Unread: the /i/ gave no F2", "Hand fall ≥ cut %", "Hand fall, median (ln)"],
    rows: (s) => bandVowelRows(s.iToA, [...I_TO.a, ...I_TO.e], (r, v) => [r[v].n, groupsCell(r[v].groups), pctCi(r[v].opened, r[v].n), pctCi(r[v].noOpen, r[v].n), pctCi(r[v].unread, r[v].n), r[v].unreadI, pct(r[v].hand, r[v].n), r[v].handFall])
  },
  detect: {
    head: ["F0 band (Hz)", "Side", "Reader", "Pairs read", "Speakers", "q10 (ln)", "q90 (ln)", "Gross %", "Edge (ln)", "Edge 95 % CI (speakers resampled)", "Resamples with 0.32 past the edge %"],
    rows: detectRows
  },
  sweep: {
    head: ["F0 band (Hz)", "Cut (ln)", "Spanish low E (ln 0.285) passing % (95 % CI)", "Spanish A (ln 0.46) passing % (95 % CI)", "Spanish A, F2/F1 ≥ 2.0, passing % (95 % CI)"],
    rows: sweepRows
  },
  "i-to-a-readers": {
    head: ["F0 band (Hz)", "Vowel after /i/", "Pairs", "App 48 kHz opened %", "Candidate 48 kHz opened %", "App 44.1 kHz opened %", "Candidate 44.1 kHz opened %"],
    rows: (s) => {
      const rs = readerIToA(s);
      return bandVowelRows(s.iToA, [...I_TO.a, ...I_TO.e], (r, v) => [r[v].n, ...rs.map((x) => opened(x && x.find((y) => y.band === r.band), v))]);
    }
  },
  twang: {
    head: ["F0 band (Hz)", "Take after /eɪ/", "Pairs", "Men/women/children", "Caught % (95 % CI)", "Unchecked %", "Caught, hand values %", "Hand F1 change, median (ln)", "Caught, F1 cut ln 0.2 % (95 % CI)", "Caught, F1 and F2 cut ln 0.2 %", "Candidate caught %"],
    rows: twangRows
  },
  "twang-error": {
    head: ["F0 band (Hz)", "Formant", "Pairs read", "q10 (ln)", "q90 (ln)", "Error under −0.3 %", "Error under −0.2 %", "Read drop past ln 0.3, hand's not", "Hand drop past ln 0.3, read's not"],
    rows: (s) => s.twang.flatMap((r) => ["f1", "f2"].map((k) => [BAND_LABEL[r.band], k.toUpperCase(), r.error[k].n, r.error[k].q10, r.error[k].q90, r.error[k].belowDrop, r.error[k].belowAlt, r.error[k].readPast, r.error[k].handPast]))
  },
  "alt-rate": {
    head: ["Group (44.1 kHz)", "F1 median %", "F1 p90 %", "F2 read %", "F2 median %", "F2 p90 %", "F2 gross %"],
    rows: (s) => (s.altRate ? s.altRate.byGroup.map((r) => [GROUP_LABEL[r.key], r.f1.medPct, r.f1.p90Pct, r.f2.readPct, r.f2.medPct, r.f2.p90Pct, r.f2.grossPct]) : [])
  },
  "synth-errors": {
    head: ["F0 (Hz), synthetic", "Tokens", "F1 read %", "F1 median %", "F1 p90 %", "F1 gross %", "F2 read %", "F2 median %", "F2 p90 %", "F2 gross %", "/ɑ/ F2 gross %"],
    rows: (s) => (s.synth ? s.synth.steps.map((st) => [synthLabel(st.step), st.tokens, st.overall.f1.readPct, st.overall.f1.medPct, st.overall.f1.p90Pct, st.overall.f1.grossPct, st.overall.f2.readPct, st.overall.f2.medPct, st.overall.f2.p90Pct, st.overall.f2.grossPct, st.ah.grossPct]) : [])
  },
  "synth-lessons": {
    head: ["F0 (Hz), synthetic", "Formants of", "E edge (ln)", "E edge 95 % CI", "Resamples with 0.32 under the E edge %", "A edge (ln)", "/ɑ/ opened % (95 % CI)", "/ɛ/ opened % (95 % CI)", "Twang /i/ caught % (95 % CI)", "Twang /i/ unchecked %", "Twang /i/ caught, true formants %", "Twang /ɛ/ caught %"],
    rows: (s) => (s.synth ? synthLessonRows(s) : [])
  }
});

function cellText(v) {
  return v == null ? "—" : String(v);
}
/** One table as Markdown, with the marker the test finds it by. */
export function renderTable(id, summary) {
  const t = TABLES[id];
  const line = (cells) => `| ${cells.map(cellText).join(" | ")} |`;
  return [`<!-- fv-table: ${id} -->`, "", line(t.head), line(t.head.map(() => "---")), ...t.rows(summary).map(line)].join("\n");
}

/** A cell as written: "—" is null, a number (an ASCII or a typographic minus) is a number, anything else is text. */
export function cellValue(c) {
  if (c === "—") return null;
  const n = Number(c.replace("−", "-"));
  return c !== "" && Number.isFinite(n) ? n : c;
}
function cellsOf(line) {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => cellValue(c.trim()));
}
/** The tables of a Markdown text, by marker: { id → { head, rows } }. Only blank lines may sit between a marker and its table. */
export function parseDocTables(md) {
  const lines = md.split(/\r?\n/);
  const out = {};
  lines.forEach((l, i) => {
    const m = l.match(/^<!-- fv-table: ([a-z0-9-]+) -->$/);
    if (!m) return;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    const rows = [];
    for (; j < lines.length && lines[j].startsWith("|"); j++) rows.push(cellsOf(lines[j]));
    out[m[1]] = { head: rows[0] || [], rows: rows.slice(2) };
  });
  return out;
}
/** Every way the report's tables differ from the summary: a table missing, a header, a row count or a cell. */
export function tableDiffs(md, summary) {
  const doc = parseDocTables(md);
  const out = [];
  for (const [id, t] of Object.entries(TABLES)) {
    const d = doc[id];
    if (!d) {
      out.push(`${id}: no table in the report`);
      continue;
    }
    if (JSON.stringify(d.head) !== JSON.stringify(t.head)) out.push(`${id}: header ${JSON.stringify(d.head)}`);
    const want = t.rows(summary).map((row) => row.map((v) => (typeof v === "string" ? cellValue(v) : v)));
    if (d.rows.length !== want.length) out.push(`${id}: ${d.rows.length} rows, the summary has ${want.length}`);
    want.forEach((row, r) => row.forEach((v, c) => d.rows[r] && d.rows[r][c] !== v && out.push(`${id} row ${r + 1} column ${c + 1}: report ${d.rows[r][c]}, summary ${v}`)));
  }
  return out;
}

/* —— The run —— */

/** The lessons' rules as this run applied them; the test holds them to the lessons' own values. */
export function rulesOf() {
  return { iToACut: I_TO_A_CUT, f0Max: F0_MAX, f1Harm: F1_HARM, f1Under: F1_UNDER, twangDrop: TWANG_DROP, minRead: MIN_READ, gross: GROSS_LN, spanish: SPANISH };
}

/** The committed summary: the reader's error by group, F0 band and vowel; I to A and twang re-derived from it. */
export function summarise(tokens, meta) {
  const bands = BANDS.map((b) => b.key);
  return {
    schema: "vt-formant-validation/2",
    meta,
    tokens: tokens.length,
    overall: overallOf(tokens),
    byGroup: { median: errorTable(tokens, "med", "group", GROUP_KEYS), frame: errorTable(tokens, "frame", "group", GROUP_KEYS) },
    byBand: { median: errorTable(tokens, "med", "band", bands), frame: errorTable(tokens, "frame", "band", bands) },
    byVowel: errorTable(tokens, "med", "vowel", VOWELS),
    iyUnread: iyUnread(tokens),
    spacing: spacingTable(tokens),
    iToA: iToA(tokens),
    twang: twang(tokens)
  };
}

function need(dir, names) {
  const missing = names.filter((n) => !existsSync(path.join(dir, n)));
  if (missing.length) throw new Error(`${dir} lacks ${missing.join(", ")}: unzip h95-alldata.zip there, then men.zip, women.zip and kids.zip into men/, women/ and kids/`);
}
function wavIndex(dir) {
  const out = {};
  for (const sub of ["men", "women", "kids"]) {
    for (const f of readdirSync(path.join(dir, sub))) if (/^[mwbg]\d\d[a-z]{2}\.wav$/i.test(f)) out[f.slice(0, 5).toLowerCase()] = path.join(dir, sub, f);
  }
  return out;
}
function handOf(dir) {
  return parseBigdata(readFileSync(path.join(dir, "bigdata.dat"), "latin1"));
}

/** Every token of the corpus that has audio, times and hand values, read through `formants` at `sr`. */
export function readCorpus(dir, sr, formants, onProgress = () => {}) {
  need(dir, ["bigdata.dat", "timedata.dat", "men", "women", "kids"]);
  const hand = handOf(dir);
  const time = parseTimedata(readFileSync(path.join(dir, "timedata.dat"), "latin1"));
  const wavs = wavIndex(dir);
  const files = Object.keys(hand)
    .filter((f) => wavs[f] && time[f])
    .sort();
  return files.map((f, i) => {
    onProgress(i, files.length);
    return readToken(f, parseWav(readFileSync(wavs[f])), hand[f], time[f], sr, formants);
  });
}

/** JSON on one line: objects as { "k": v, … }, arrays as [a, b]; undefined keys left out, as JSON.stringify does. */
function flatJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(flatJson).join(", ")}]`;
  const kv = Object.entries(v).filter(([, x]) => x !== undefined);
  return `{ ${kv.map(([k, x]) => `${JSON.stringify(k)}: ${flatJson(x)}`).join(", ")} }`;
}
/** JSON that keeps whatever fits in 120 columns on one line: a third of the size of indented JSON, and still a readable diff. */
export function compactJson(v, ind = "") {
  const flat = flatJson(v);
  if (v === null || typeof v !== "object" || flat.length + ind.length <= 120) return flat;
  const inner = ind + "  ";
  const items = Array.isArray(v) ? v.map((x) => inner + compactJson(x, inner)) : Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => `${inner}${JSON.stringify(k)}: ${compactJson(x, inner)}`);
  const [open, close] = Array.isArray(v) ? ["[", "]"] : ["{", "}"];
  return `${open}\n${items.join(",\n")}\n${ind}${close}`;
}

function sha(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
}

/** --data <dir>, --sr <Hz>, --out <file>, --reader and --candidate <resonance.js>, --alt-sr <Hz>, --synth; --markdown <summary.json> prints the report's tables. */
export function parseArgs(argv) {
  const out = { data: null, sr: 48000, out: null, reader: APP_READER, candidate: null, altSr: null, markdown: null, synth: false };
  const keys = { "--data": "data", "--sr": "sr", "--out": "out", "--reader": "reader", "--candidate": "candidate", "--alt-sr": "altSr", "--markdown": "markdown" };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--synth") out.synth = true;
    const k = keys[argv[i]];
    if (k) out[k] = argv[++i];
  }
  out.sr = Number(out.sr);
  out.altSr = out.altSr ? Number(out.altSr) : null;
  return out;
}

/** Each side's stats without the cut sweep, which the report shows for the app's reader at 48 kHz only. */
export function leanSides(side) {
  return Object.fromEntries(Object.entries(side).map(([k, d]) => [k, Object.assign({}, d, { sweep: undefined })]));
}
const leanIToA = (rows) => rows.map((r) => Object.assign({}, r, { side: leanSides(r.side) }));

function corpusAt(a, file, sr, log, label) {
  return readCorpus(a.data, sr, loadReader(file), (i, n) => i % 400 === 0 && log(`  ${label} ${i}/${n}`));
}
/** A second reader (a patched resonance.js) on the same corpus: what changes for each vowel and each lesson. */
function candidateOf(a, log) {
  if (!a.candidate) return undefined;
  const tokens = corpusAt(a, a.candidate, a.sr, log, "candidate");
  return { readerSha: readerSha(a.candidate), overall: overallOf(tokens), byVowel: errorTable(tokens, "med", "vowel", VOWELS), iyUnread: iyUnread(tokens), spacing: spacingTable(tokens), iToA: leanIToA(iToA(tokens)), twang: twang(tokens) };
}
/** The app's reader (and the candidate) at another AudioContext rate (44.1 kHz decimates by 4 to 11 025 Hz, 48 kHz to 12 000 Hz). */
function altRateOf(a, log) {
  if (!a.altSr) return undefined;
  const at = (file, label) => {
    const tokens = corpusAt(a, file, a.altSr, log, label);
    return { overall: overallOf(tokens), byGroup: errorTable(tokens, "med", "group", GROUP_KEYS), iToA: leanIToA(iToA(tokens)) };
  };
  const out = Object.assign({ sr: a.altSr }, at(a.reader, `${a.altSr} Hz`));
  if (a.candidate) out.candidate = at(a.candidate, `candidate ${a.altSr} Hz`);
  return out;
}
/** The labelled synthetic voices: every speaker's hand formants at each pitch of SYNTH.steps, through the app's reader. */
function synthOf(a, log) {
  if (!a.synth) return undefined;
  const hand = handOf(a.data);
  const formants = loadReader(a.reader);
  const { steps, ...model } = SYNTH;
  return {
    model,
    steps: steps.map((st) => {
      log(`  synthetic ${st}`);
      return synthStep(synthCorpus(hand, st, formants), st);
    })
  };
}

export function main(argv, log = console.log) {
  const a = parseArgs(argv);
  if (a.markdown) {
    const s = JSON.parse(readFileSync(a.markdown, "utf8"));
    log(Object.keys(TABLES).map((id) => renderTable(id, s)).join("\n\n"));
    return 0;
  }
  if (!a.data) {
    log("formant-validation: skipped (no --data <dir>). The corpus is not downloaded in CI; see docs/72-FORMANT-VALIDATION.md.");
    return 0;
  }
  if (!existsSync(a.data) || !statSync(a.data).isDirectory()) {
    log(`formant-validation: ${a.data} is not a directory`);
    return 2;
  }
  const tokens = corpusAt(a, a.reader, a.sr, log, "app");
  const meta = { sr: a.sr, frame: FRAME, hopSamples: Math.round(a.sr / 60), framesEachSide: SIDE, minReadings: MIN_READ, readerSha: readerSha(a.reader), readerSlice: [READER_FROM, READER_TO], bigdataSha: sha(path.join(a.data, "bigdata.dat")), bootstrap: BOOT, rules: rulesOf() };
  const s = summarise(tokens, meta);
  const extra = { candidate: candidateOf(a, log), altRate: altRateOf(a, log), synth: synthOf(a, log) };
  for (const [k, v] of Object.entries(extra)) if (v) s[k] = v;
  const text = compactJson(s) + "\n";
  if (a.out) writeFileSync(a.out, text);
  else log(text);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`formant-validation: ${e.message}`);
    process.exitCode = 2;
  }
}
