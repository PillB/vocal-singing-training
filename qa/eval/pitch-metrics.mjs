/**
 * Frame-wise melody/pitch metrics, a clustered bootstrap and a regression
 * gate for the pitch benchmark (qa/eval/pitch-benchmark.mjs).
 *
 * The metrics follow mir_eval.melody (Salamon et al. 2014; Raffel et al.
 * 2014), with one stated difference: mir_eval lets an estimator give a pitch
 * guess on a frame it calls unvoiced (a negative frequency) and counts it in
 * Raw Pitch Accuracy. The app's detector has no such guess (null is "no
 * pitch"), so a frame counts towards RPA/RCA only when the detector answers.
 * qa/eval/baselines.py runs mir_eval itself on the same estimates and the
 * two must agree (docs/eval/PITCH-DETECTOR-MODEL-CARD.md, "Independent
 * oracle").
 *
 * A frame is { ref, est }: ref the annotated F0 in Hz (0 = unvoiced),
 * est the detector's reading in Hz or null. "Within 50 cents" is strictly
 * under 50, as mir_eval counts it.
 */

export const CENT_TOL = 50;

/** Cents from b to a. */
export function cents(a, b) {
  return 1200 * Math.log2(a / b);
}

/** A cents difference folded onto one octave, in [-600, 600). */
export function chromaCents(c) {
  return ((((c + 600) % 1200) + 1200) % 1200) - 600;
}

/** What one frame is, as the counts below need it. */
function classify(f, tol) {
  const rv = f.ref > 0;
  const ev = f.est != null && f.est > 0;
  if (!rv || !ev) return { rv, ev, c: null, pitchOk: false, chromaOk: false };
  const c = cents(f.est, f.ref);
  return { rv, ev, c, pitchOk: Math.abs(c) < tol, chromaOk: Math.abs(chromaCents(c)) < tol };
}

/** Raw counts over frames; additive, so a bootstrap can sum tracks. */
export function countFrames(frames, tol = CENT_TOL) {
  const k = { n: 0, refV: 0, refU: 0, bothV: 0, estVonU: 0, estUonU: 0, pitchOk: 0, chromaOk: 0, octUp: 0, octDown: 0, gross: 0, absCents: [] };
  for (const f of frames) addFrame(k, classify(f, tol), tol);
  return k;
}

function addFrame(k, x, tol) {
  k.n++;
  if (!x.rv) {
    k.refU++;
    if (x.ev) k.estVonU++;
    else k.estUonU++;
    return;
  }
  k.refV++;
  if (!x.ev) return;
  k.bothV++;
  if (x.pitchOk) {
    k.pitchOk++;
    k.absCents.push(Math.abs(x.c));
  } else k.gross++;
  if (x.chromaOk) k.chromaOk++;
  if (Math.abs(x.c - 1200) < tol) k.octUp++;
  if (Math.abs(x.c + 1200) < tol) k.octDown++;
}

/** Sum of count objects (the absolute-cents lists are concatenated). */
export function addCounts(list) {
  const out = countFrames([]);
  for (const k of list) {
    for (const key of Object.keys(out)) {
      if (key === "absCents") out.absCents = out.absCents.concat(k.absCents);
      else out[key] += k[key];
    }
  }
  return out;
}

const ratio = (a, b) => (b > 0 ? a / b : null);

/** The q-quantile of a sorted array (linear interpolation), or null. */
export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * The headline metrics from counts.
 * - VR voicing recall: of the annotated voiced frames, the share the detector answered.
 * - VFA voicing false alarm: of the annotated unvoiced frames, the share it answered.
 * - RPA raw pitch accuracy: of the annotated voiced frames, the share answered within 50 cents.
 * - RCA the same with octave errors forgiven.
 * - OA overall accuracy: unvoiced frames left unanswered plus voiced frames answered within 50 cents, over all frames.
 * - precision50: of the frames both voiced, the share within 50 cents (the tuner's word when it speaks).
 * - octaveUp / octaveDown / gross: of the frames both voiced.
 */
export function metricsOf(k) {
  const sorted = k.absCents.slice().sort((a, b) => a - b);
  return {
    frames: k.n,
    voicedFrames: k.refV,
    VR: ratio(k.bothV, k.refV),
    VFA: ratio(k.estVonU, k.refU),
    RPA: ratio(k.pitchOk, k.refV),
    RCA: ratio(k.chromaOk, k.refV),
    OA: ratio(k.estUonU + k.pitchOk, k.n),
    precision50: ratio(k.pitchOk, k.bothV),
    octaveUp: ratio(k.octUp, k.bothV),
    octaveDown: ratio(k.octDown, k.bothV),
    gross: ratio(k.gross, k.bothV),
    medianAbsCents: quantile(sorted, 0.5),
    p90AbsCents: quantile(sorted, 0.9)
  };
}

/** mulberry32: a small seeded PRNG, so a report is reproducible to the digit. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const METRIC_KEYS = ["VR", "VFA", "RPA", "RCA", "OA", "precision50", "octaveUp", "octaveDown", "gross", "medianAbsCents"];

/**
 * Percentile bootstrap over recordings (clusters): frames of one recording
 * are not independent, so resampling frames would make the interval far too
 * narrow. `perTrack` is a list of count objects, one per recording.
 * @returns {Record<string, {point:number|null, lo:number|null, hi:number|null}>}
 */
export function bootstrapCI(perTrack, { reps = 2000, seed = 7, alpha = 0.05 } = {}) {
  const point = metricsOf(addCounts(perTrack));
  const draws = Object.fromEntries(METRIC_KEYS.map((m) => [m, []]));
  const rnd = prng(seed);
  for (let r = 0; r < reps; r++) {
    const sample = perTrack.map(() => perTrack[Math.floor(rnd() * perTrack.length)]);
    const m = metricsOf(addCounts(sample));
    for (const key of METRIC_KEYS) if (m[key] != null) draws[key].push(m[key]);
  }
  const out = {};
  for (const key of METRIC_KEYS) {
    const d = draws[key].sort((a, b) => a - b);
    out[key] = { point: point[key], lo: quantile(d, alpha / 2), hi: quantile(d, 1 - alpha / 2) };
  }
  return out;
}

/**
 * The regression gate: a run fails when a headline metric moves the wrong
 * way by more than its tolerance against the committed baseline. The
 * benchmark is deterministic (same audio, same code, same frames), so a
 * change is the code's, not chance's; the bootstrap interval describes the
 * population of singers, not run-to-run noise, and is not the gate.
 * @returns {string[]} one line per breach; empty when the run passes
 */
export function gateBreaches(baseline, current, tol = DEFAULT_GATE) {
  const out = [];
  for (const [key, { dir, max }] of Object.entries(tol)) {
    const b = baseline[key];
    const c = current[key];
    if (b == null || c == null) {
      out.push(`${key}: missing (baseline ${b}, current ${c})`);
      continue;
    }
    const worse = dir === "up" ? b - c : c - b;
    if (worse > max) out.push(`${key}: ${fmt(b)} -> ${fmt(c)} (worse by ${fmt(worse)}, allowed ${fmt(max)})`);
  }
  return out;
}

const fmt = (x) => (Math.abs(x) < 2 ? x.toFixed(4) : x.toFixed(1));

/** dir "up": higher is better; "down": lower is better. Shares as fractions, cents as cents. */
export const DEFAULT_GATE = {
  RPA: { dir: "up", max: 0.01 },
  RCA: { dir: "up", max: 0.01 },
  OA: { dir: "up", max: 0.01 },
  VFA: { dir: "down", max: 0.02 },
  octaveUp: { dir: "down", max: 0.005 },
  octaveDown: { dir: "down", max: 0.005 },
  medianAbsCents: { dir: "down", max: 2 }
};

/**
 * A paired, clustered bootstrap of a change: the same recordings resampled for
 * both conditions, so the interval is on the difference itself (an ablation's
 * effect), not two overlapping intervals read by eye. `base` and `alt` are
 * per-recording counts in the same order.
 * @returns {Record<string, {delta:number|null, lo:number|null, hi:number|null}>}
 */
export function pairedDeltaCI(base, alt, { reps = 2000, seed = 7, alpha = 0.05, keys = ["RPA", "OA", "VFA", "octaveUp", "octaveDown", "medianAbsCents"] } = {}) {
  if (base.length !== alt.length) throw new Error("paired bootstrap needs the same recordings in both conditions");
  const diff = (b, a) => keys.map((k) => (a[k] == null || b[k] == null ? null : a[k] - b[k]));
  const point = diff(metricsOf(addCounts(base)), metricsOf(addCounts(alt)));
  const draws = keys.map(() => []);
  const rnd = prng(seed);
  for (let r = 0; r < reps; r++) {
    const idx = base.map(() => Math.floor(rnd() * base.length));
    const d = diff(metricsOf(addCounts(idx.map((i) => base[i]))), metricsOf(addCounts(idx.map((i) => alt[i]))));
    d.forEach((v, j) => v != null && draws[j].push(v));
  }
  return Object.fromEntries(keys.map((k, j) => {
    const s = draws[j].sort((a, b) => a - b);
    return [k, { delta: point[j], lo: quantile(s, alpha / 2), hi: quantile(s, 1 - alpha / 2) }];
  }));
}

/** Seconds from each frame to the nearest frame annotated voiced, in one recording's time order (Infinity if none). */
export function distanceToVoiced(frames) {
  const out = new Array(frames.length).fill(Infinity);
  let last = -Infinity;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].ref > 0) last = frames[i].t;
    out[i] = frames[i].t - last;
  }
  let next = Infinity;
  for (let i = frames.length - 1; i >= 0; i--) {
    if (frames[i].ref > 0) next = frames[i].t;
    out[i] = Math.min(out[i], next - frames[i].t);
  }
  return out;
}

/**
 * Error analysis of voicing false alarms: where do the unvoiced frames the
 * detector answered sit? Within half an analysis frame of singing the window
 * still holds the voice (smear, not a fault of the decision); further out it
 * is breath, a consonant or the room. `edges` are bin upper bounds in seconds.
 * @param {Array<Array<{t:number, ref:number, est:number|null}>>} tracks frames per recording
 */
export function falseAlarmsByDistance(tracks, edges) {
  const bins = edges.map((hi, i) => ({ from: i ? edges[i - 1] : 0, to: hi, unvoiced: 0, answered: 0 }));
  for (const frames of tracks) {
    const dist = distanceToVoiced(frames);
    frames.forEach((f, i) => {
      if (f.ref > 0) return;
      const b = bins.find((x) => dist[i] <= x.to);
      b.unvoiced++;
      if (f.est != null && f.est > 0) b.answered++;
    });
  }
  const total = bins.reduce((s, b) => s + b.answered, 0);
  return bins.map((b) => ({ ...b, VFA: b.unvoiced ? b.answered / b.unvoiced : null, shareOfFalseAlarms: total ? b.answered / total : null }));
}
