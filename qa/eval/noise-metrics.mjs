/**
 * What the noise benchmark adds to qa/eval/pitch-metrics.mjs: note error at
 * the app's tolerances, risk against coverage, lock onto an interferer, and
 * intervals clustered by singer. Every count is additive across recordings,
 * so a bootstrap can resample singers by summing their counts.
 *
 * A frame is { t, ref, est, clar, intf }: the annotated F0 (0 unvoiced), the
 * detector's reading (null for none), the engine's clarity for that frame,
 * and the interferer's F0 at that moment (0 or absent when it has none).
 */
import { quantile, prng, countFrames, addCounts, metricsOf } from "./pitch-metrics.mjs";
import { verdictCounts } from "./pitch-benchmark.mjs";

/** The app's two judging widths: the pitch game's "perfect" (js/pitch-game.js) and the pitch zone's hold band (js/practice-modes.js). */
export const NOTE_TOLS = [15, 45];
/** A note shorter than this is not judged; this much of each end is left out (onset and release glides). */
export const NOTE_MIN_SEC = 0.1;
export const NOTE_TRIM_SEC = 0.05;
/** A note with readings on fewer than this share of its frames is "not measured". */
export const NOTE_MIN_ANSWERED = 0.5;
/** Notes at least this long also report voicing recall (a held note faded by a processor). */
export const LONG_NOTE_SEC = 1;

const cents = (a, b) => 1200 * Math.log2(a / b);

/** "t,f0,dur" note lines (Vocadito's Annotations/Notes) to [{ start, f0, dur }]. */
export function parseNotes(text) {
  return text
    .split(/\r?\n/)
    .filter((l) => /^\s*[\d.]/.test(l))
    .map((l) => {
      const [start, f0, dur] = l.split(",").map(Number);
      return { start, f0, dur };
    });
}

const emptyNotes = () => ({ notes: 0, notMeasured: 0, measured: 0, within15: 0, within45: 0, wrong45: 0, longFrames: 0, longAnswered: 0, absCents: [] });

/** The frames inside a note's trimmed interior that are annotated voiced (frames sorted by time). */
function noteFrames(frames, note) {
  const [a, b] = [note.start + NOTE_TRIM_SEC, note.start + note.dur - NOTE_TRIM_SEC];
  return frames.filter((f) => f.t >= a && f.t <= b && f.ref > 0);
}

/** A note's reading (log2 Hz, the median of its answered frames), or null when under half its frames are answered. */
function noteReading(inside) {
  const got = inside.filter((f) => f.est != null && f.est > 0);
  return inside.length >= 2 && got.length >= NOTE_MIN_ANSWERED * inside.length ? quantile(got.map((f) => Math.log2(f.est)).sort((x, y) => x - y), 0.5) : null;
}

/**
 * The detector's frames with a second tracker as a check after each note
 * (plan section 7, "as a second opinion"): a note keeps its readings only
 * when both read it and agree within 45 cents; otherwise its frames are
 * left unanswered, so the note is "not measured". `second` holds the other
 * tracker's frames at the same times.
 */
export function secondOpinion(frames, second, notes, tol = NOTE_TOLS[1]) {
  const out = frames.map((f) => ({ ...f }));
  for (const n of notes.filter((m) => m.dur >= NOTE_MIN_SEC)) {
    const a = noteReading(noteFrames(frames, n));
    const b = noteReading(noteFrames(second, n));
    if (a != null && b != null && Math.abs(1200 * (a - b)) < tol) continue;
    for (const f of noteFrames(out, n)) f.est = null;
  }
  return out;
}

/** One note into the counts: measured or not, and its error against the annotated F0 over the same frames. */
function addNote(k, inside, long) {
  if (inside.length < 2) return;
  k.notes++;
  const got = inside.filter((f) => f.est != null && f.est > 0);
  if (long) [k.longFrames, k.longAnswered] = [k.longFrames + inside.length, k.longAnswered + got.length];
  const est = noteReading(inside);
  if (est == null) {
    k.notMeasured++;
    return;
  }
  k.measured++;
  const ref = quantile(inside.map((f) => Math.log2(f.ref)).sort((x, y) => x - y), 0.5);
  const err = Math.abs(1200 * (est - ref));
  k.absCents.push(err);
  if (err < NOTE_TOLS[0]) k.within15++;
  if (err < NOTE_TOLS[1]) k.within45++;
  else k.wrong45++;
}

/** Note counts for one recording: its annotated notes judged on its frames. */
export function noteCounts(frames, notes) {
  const k = emptyNotes();
  for (const n of notes) {
    if (n.dur >= NOTE_MIN_SEC) addNote(k, noteFrames(frames, n), n.dur >= LONG_NOTE_SEC);
  }
  return k;
}

export function addNoteCounts(list) {
  const out = emptyNotes();
  for (const k of list) for (const key of Object.keys(out)) out[key] = key === "absCents" ? out.absCents.concat(k.absCents) : out[key] + k[key];
  return out;
}

const ratio = (a, b) => (b > 0 ? a / b : null);

/** Note metrics: accuracy at 15 and 45 c over all judged notes (a not-measured note a miss), the not-measured share, the wrong share of measured notes. */
export function noteMetricsOf(k) {
  return {
    notes: k.notes,
    noteAcc15: ratio(k.within15, k.notes),
    noteAcc45: ratio(k.within45, k.notes),
    notMeasured: ratio(k.notMeasured, k.notes),
    noteWrong: ratio(k.wrong45, k.measured),
    longNoteVR: ratio(k.longAnswered, k.longFrames),
    noteMedianCents: quantile(k.absCents.slice().sort((a, b) => a - b), 0.5)
  };
}

/**
 * The human ceiling for notes: each annotator-1 note of NOTE_MIN_SEC or more
 * against the annotator-2 note overlapping it most (at least half of it), by
 * their annotated pitches. Notes annotator 2 did not mark are left out.
 */
export function annotatorAgreement(a1, a2) {
  const k = { notes: 0, within15: 0, within45: 0 };
  for (const n of a1.filter((x) => x.dur >= NOTE_MIN_SEC)) {
    let best = null;
    let bestOv = 0;
    for (const m of a2) {
      const ov = Math.min(n.start + n.dur, m.start + m.dur) - Math.max(n.start, m.start);
      if (ov > bestOv) [best, bestOv] = [m, ov];
    }
    if (!best || bestOv < 0.5 * n.dur) continue;
    const e = Math.abs(cents(n.f0, best.f0));
    k.notes++;
    if (e < NOTE_TOLS[0]) k.within15++;
    if (e < NOTE_TOLS[1]) k.within45++;
  }
  return k;
}

/* ---------- risk against coverage ---------- */

/** The clarity bars at which coverage and risk are counted (0 is every answer). */
export const CLARITY_BARS = [0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95];

/** Per clarity bar: voiced frames, answered at or over the bar, and of those wrong (50 c or more). */
export function riskCounts(frames, bars = CLARITY_BARS) {
  const k = bars.map((bar) => ({ bar, voiced: 0, answered: 0, wrong: 0 }));
  for (const f of frames) {
    if (!(f.ref > 0)) continue;
    const ok = f.est != null && f.est > 0;
    const wrong = ok && Math.abs(cents(f.est, f.ref)) >= 50;
    for (const b of k) {
      b.voiced++;
      if (ok && (f.clar ?? 1) >= b.bar) [b.answered, b.wrong] = [b.answered + 1, b.wrong + (wrong ? 1 : 0)];
    }
  }
  return k;
}

export function addRiskCounts(list) {
  return list[0].map((b, i) => ({ bar: b.bar, voiced: list.reduce((s, k) => s + k[i].voiced, 0), answered: list.reduce((s, k) => s + k[i].answered, 0), wrong: list.reduce((s, k) => s + k[i].wrong, 0) }));
}

/**
 * The risk-coverage curve and its area (AURC, trapezoids over coverage from
 * the strictest bar to every answer; lower is better): a confidence that
 * means something gives a curve that falls as coverage shrinks.
 */
export function riskCoverage(k) {
  const pts = k.map((b) => ({ bar: b.bar, coverage: ratio(b.answered, b.voiced), risk: ratio(b.wrong, b.answered) })).filter((p) => p.coverage != null);
  const curve = pts.filter((p) => p.risk != null).sort((a, b) => a.coverage - b.coverage);
  let aurc = 0;
  for (let i = 1; i < curve.length; i++) aurc += ((curve[i].risk + curve[i - 1].risk) / 2) * (curve[i].coverage - curve[i - 1].coverage);
  const span = curve.length > 1 ? curve.at(-1).coverage - curve[0].coverage : 0;
  return { curve: pts, aurc: span > 0 ? aurc / span : curve[0]?.risk ?? null };
}

/* ---------- lock onto an interferer ---------- */

/**
 * Frames answered at the interferer's pitch: `lock` of the answered frames
 * within 50 c of the interferer and 50 c or more from the learner (or with
 * the learner silent); `silentLock` of the frames where the learner is
 * silent and the interferer sounds, the share answered at its pitch.
 */
export function lockCounts(frames) {
  const k = { answered: 0, lock: 0, silent: 0, silentLock: 0 };
  for (const f of frames) {
    const ans = f.est != null && f.est > 0;
    const pitches = (Array.isArray(f.intf) ? f.intf : [f.intf]).filter((p) => p > 0);
    const onIntf = ans && pitches.some((p) => Math.abs(cents(f.est, p)) < 50);
    const onVoice = ans && f.ref > 0 && Math.abs(cents(f.est, f.ref)) < 50;
    if (ans) k.answered++;
    if (onIntf && !onVoice) k.lock++;
    if (!(f.ref > 0) && pitches.length) [k.silent, k.silentLock] = [k.silent + 1, k.silentLock + (onIntf ? 1 : 0)];
  }
  return k;
}

export const addLockCounts = (list) => list.reduce((s, k) => ({ answered: s.answered + k.answered, lock: s.lock + k.lock, silent: s.silent + k.silent, silentLock: s.silentLock + k.silentLock }), { answered: 0, lock: 0, silent: 0, silentLock: 0 });
export const lockMetricsOf = (k) => ({ lock: ratio(k.lock, k.answered), silentLock: ratio(k.silentLock, k.silent) });

/* ---------- everything for one recording, and intervals by singer ---------- */

/** All counts for one recording's frames (and its notes, when given). */
export function trackCounts(frames, notes = null) {
  return { frame: countFrames(frames), notes: notes ? noteCounts(frames, notes) : null, risk: riskCounts(frames), lock: lockCounts(frames), verdict: verdictCounts(frames) };
}

/** Sum of trackCounts objects. */
export function addTrackCounts(list) {
  const notes = list.filter((k) => k.notes);
  const mode = list.filter((k) => k.mode);
  return {
    frame: addCounts(list.map((k) => k.frame)),
    notes: notes.length ? addNoteCounts(notes.map((k) => k.notes)) : null,
    risk: addRiskCounts(list.map((k) => k.risk)),
    lock: addLockCounts(list.map((k) => k.lock)),
    verdict: list.reduce((v, k) => ({ n: v.n + (k.verdict?.n || 0), agree: v.agree + (k.verdict?.agree || 0) }), { n: 0, agree: 0 }),
    ...(mode.length ? { mode: mode.reduce((s, k) => ({ frames: s.frames + k.mode.frames, credited: s.credited + k.mode.credited }), { frames: 0, credited: 0 }) } : {})
  };
}

/** A recording's counts when only a practice mode's credit was measured (no frames scored). */
export function modeOnlyCounts(mode) {
  return { ...trackCounts([]), mode: { frames: mode.frames, credited: mode.credited } };
}

/** The flat metrics of summed counts: frame, note, lock and the risk-coverage area. */
export function allMetricsOf(k) {
  const f = metricsOf(k.frame);
  return { RPA: f.RPA, VR: f.VR, VFA: f.VFA, OA: f.OA, gross: f.gross, octaveDown: f.octaveDown, medianAbsCents: f.medianAbsCents, ...(k.notes ? noteMetricsOf(k.notes) : {}), ...lockMetricsOf(k.lock), aurc: riskCoverage(k.risk).aurc, verdict: k.verdict ? ratio(k.verdict.agree, k.verdict.n) : null, ...(k.mode ? { modeLock: ratio(k.mode.credited, k.mode.frames) } : {}) };
}

/** Per-recording counts grouped into per-singer sums: [{ singer, counts }]. */
export function bySinger(perTrack) {
  const m = new Map();
  for (const p of perTrack) m.set(p.singer, (m.get(p.singer) || []).concat([p.counts]));
  return [...m].map(([singer, list]) => ({ singer, counts: addTrackCounts(list) }));
}

/** The values of one cents array over all units, sorted once, each with its unit. */
function mergedCents(list, get) {
  const pairs = [];
  list.forEach((k, i) => {
    for (const v of get(k) || []) pairs.push([v, i]);
  });
  pairs.sort((a, b) => a[0] - b[0]);
  return { v: Float64Array.from(pairs, (p) => p[0]), unit: Int32Array.from(pairs, (p) => p[1]) };
}

/**
 * quantile() of the sorted union of each unit's values repeated m[unit]
 * times, by one walk over the values merged once: no copy, no sort.
 */
export function weightedQuantile({ v, unit }, m, q) {
  let total = 0;
  for (let j = 0; j < v.length; j++) total += m[unit[j]];
  if (!total) return null;
  const pos = (total - 1) * q;
  const [lo, hi] = [Math.floor(pos), Math.ceil(pos)];
  let cum = 0;
  let a = null;
  for (let j = 0; j < v.length; j++) {
    cum += m[unit[j]];
    if (a === null && cum > lo) a = v[j];
    if (cum > hi) return a + (v[j] - a) * (pos - lo);
  }
  return null;
}

/**
 * allMetricsOf(addTrackCounts(units drawn by `idx`)) for many draws of the
 * same units: the counts are summed without their cents arrays, and the two
 * medians are read from arrays merged once (weightedQuantile), which gives
 * the same numbers without sorting hundreds of thousands of values per draw.
 * `medians: false` leaves both medians null (for callers that read ratios only).
 */
export function pooler(list, { medians = true } = {}) {
  const frame = mergedCents(medians ? list : [], (k) => k.frame.absCents);
  const notes = mergedCents(medians ? list : [], (k) => k.notes?.absCents);
  const bare = list.map((k) => ({ ...k, frame: { ...k.frame, absCents: [] }, ...(k.notes ? { notes: { ...k.notes, absCents: [] } } : {}) }));
  return (idx) => {
    const m = new Int32Array(list.length);
    for (const i of idx) m[i]++;
    const k = addTrackCounts(idx.map((i) => bare[i]));
    const out = allMetricsOf(k);
    out.medianAbsCents = weightedQuantile(frame, m, 0.5);
    if (k.notes) out.noteMedianCents = weightedQuantile(notes, m, 0.5);
    return out;
  };
}

/**
 * Percentile bootstrap over singers of every metric in allMetricsOf, or of
 * the paired difference `alt - base` when `alt` is given (same singers, same
 * order). Returns { key: { point, lo, hi, lo99, hi99 } }: the 95 % interval
 * and a 99.3 % one (Bonferroni over seven arms) for pre-registered benefit
 * criteria.
 */
export function singerBootstrap(base, alt = null, { reps = 2000, seed = 7 } = {}) {
  if (alt && alt.length !== base.length) throw new Error("paired bootstrap needs the same singers in both conditions");
  const pb = pooler(base.map((u) => u.counts));
  const pa = alt ? pooler(alt.map((u) => u.counts)) : null;
  const stat = (idx) => {
    const b = pb(idx);
    if (!alt) return b;
    const a = pa(idx);
    return Object.fromEntries(Object.keys(b).map((key) => [key, a[key] == null || b[key] == null ? null : a[key] - b[key]]));
  };
  const all = base.map((_, i) => i);
  const point = stat(all);
  const draws = Object.fromEntries(Object.keys(point).map((k) => [k, []]));
  const rnd = prng(seed);
  for (let r = 0; r < reps; r++) {
    const s = stat(all.map(() => Math.floor(rnd() * all.length)));
    for (const k of Object.keys(s)) if (s[k] != null) draws[k].push(s[k]);
  }
  const q = (d, p) => quantile(d, p);
  return Object.fromEntries(Object.keys(point).map((k) => {
    const d = draws[k].sort((x, y) => x - y);
    return [k, { point: point[k], lo: q(d, 0.025), hi: q(d, 0.975), lo99: q(d, 0.05 / 7 / 2), hi99: q(d, 1 - 0.05 / 7 / 2) }];
  }));
}

/* ---------- silver labels for recordings without F0 labels (VocalSet) ---------- */

/** Agreement bar between the two trackers, and CREPE's voicing bar (qa/eval/baselines.py's default). */
export const SILVER_AGREE_CENTS = 20;
export const SILVER_CREPE_VOICED = 0.21;

/**
 * Silver F0 per frame from two independent trackers on the clean recording
 * (plan section 2): both voiced and within 20 cents, their geometric mean;
 * both unvoiced, 0 (silence the detector should not answer); otherwise null
 * (disputed: not scored). `pyinHz` is 0 where pYIN calls the frame unvoiced.
 */
export function silverLabels({ crepeHz, crepePeriodicity, pyinHz }) {
  const n = Math.min(crepeHz.length, crepePeriodicity.length, pyinHz.length);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const cv = crepePeriodicity[i] >= SILVER_CREPE_VOICED && crepeHz[i] > 0;
    const pv = pyinHz[i] > 0;
    if (!cv && !pv) out[i] = 0;
    else if (cv && pv && Math.abs(cents(crepeHz[i], pyinHz[i])) <= SILVER_AGREE_CENTS) out[i] = Math.sqrt(crepeHz[i] * pyinHz[i]);
    else out[i] = null;
  }
  return out;
}

/** Silver-note rules: averaged over 200 ms (one vibrato cycle at 5 Hz), split beyond 60 c, at least 0.15 s, gaps over 50 ms end a note. */
export const SILVER_NOTE = { smoothSec: 0.2, splitCents: 60, minSec: 0.15, gapSec: 0.05 };

/**
 * Each labelled voiced frame's pitch in cents, averaged over ±smoothSec/2 of
 * its neighbours in the same unbroken voiced stretch (null elsewhere): the
 * average never reaches across a silence or a disputed frame into another note.
 */
function smoothedCents(f0, hop, smoothSec) {
  const c = f0.map((f) => (f > 0 ? 1200 * Math.log2(f / 440) : null));
  const half = Math.round(smoothSec / hop / 2);
  return c.map((v, i) => {
    if (v == null) return null;
    let [s, k] = [v, 1];
    for (let j = i - 1; j >= Math.max(0, i - half) && c[j] != null; j--) [s, k] = [s + c[j], k + 1];
    for (let j = i + 1; j <= Math.min(c.length - 1, i + half) && c[j] != null; j++) [s, k] = [s + c[j], k + 1];
    return s / k;
  });
}

/**
 * Silver notes from silver F0 on a grid of `hop` seconds: runs of labelled
 * voiced frames whose smoothed pitch stays within splitCents of the run's
 * median, at least minSec long; pitch = the median of the run's labels.
 */
export function silverNotes(f0, hop, rules = SILVER_NOTE) {
  const sm = smoothedCents(f0, hop, rules.smoothSec);
  const notes = [];
  let run = [];
  let gap = 0;
  const close = () => {
    const dur = run.length ? (run[run.length - 1] - run[0] + 1) * hop : 0;
    if (dur >= rules.minSec - 1e-9) {
      const hz = run.map((i) => f0[i]).sort((a, b) => a - b);
      notes.push({ start: run[0] * hop, dur, f0: quantile(hz, 0.5) });
    }
    run = [];
  };
  for (let i = 0; i < f0.length; i++) {
    if (sm[i] == null) {
      if (++gap * hop > rules.gapSec + 1e-9) close();
      continue;
    }
    gap = 0;
    if (run.length && Math.abs(sm[i] - quantile(run.map((j) => sm[j]).sort((a, b) => a - b), 0.5)) > rules.splitCents) close();
    run.push(i);
  }
  close();
  return notes;
}
