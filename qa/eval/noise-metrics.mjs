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

/** One note into the counts: measured or not, and its error against the annotated F0 over the same frames. */
function addNote(k, inside, long) {
  if (inside.length < 2) return;
  k.notes++;
  const got = inside.filter((f) => f.est != null && f.est > 0);
  if (long) [k.longFrames, k.longAnswered] = [k.longFrames + inside.length, k.longAnswered + got.length];
  if (got.length < NOTE_MIN_ANSWERED * inside.length) {
    k.notMeasured++;
    return;
  }
  k.measured++;
  const est = quantile(got.map((f) => Math.log2(f.est)).sort((x, y) => x - y), 0.5);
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
  return { frame: countFrames(frames), notes: notes ? noteCounts(frames, notes) : null, risk: riskCounts(frames), lock: lockCounts(frames) };
}

/** Sum of trackCounts objects. */
export function addTrackCounts(list) {
  const notes = list.filter((k) => k.notes);
  return { frame: addCounts(list.map((k) => k.frame)), notes: notes.length ? addNoteCounts(notes.map((k) => k.notes)) : null, risk: addRiskCounts(list.map((k) => k.risk)), lock: addLockCounts(list.map((k) => k.lock)) };
}

/** The flat metrics of summed counts: frame, note, lock and the risk-coverage area. */
export function allMetricsOf(k) {
  const f = metricsOf(k.frame);
  return { RPA: f.RPA, VR: f.VR, VFA: f.VFA, OA: f.OA, gross: f.gross, octaveDown: f.octaveDown, medianAbsCents: f.medianAbsCents, ...(k.notes ? noteMetricsOf(k.notes) : {}), ...lockMetricsOf(k.lock), aurc: riskCoverage(k.risk).aurc };
}

/** Per-recording counts grouped into per-singer sums: [{ singer, counts }]. */
export function bySinger(perTrack) {
  const m = new Map();
  for (const p of perTrack) m.set(p.singer, (m.get(p.singer) || []).concat([p.counts]));
  return [...m].map(([singer, list]) => ({ singer, counts: addTrackCounts(list) }));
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
  const stat = (idx) => {
    const b = allMetricsOf(addTrackCounts(idx.map((i) => base[i].counts)));
    if (!alt) return b;
    const a = allMetricsOf(addTrackCounts(idx.map((i) => alt[i].counts)));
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
