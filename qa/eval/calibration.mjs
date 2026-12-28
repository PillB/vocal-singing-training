/**
 * Does the detector's own confidence mean what it says? Given readings with a
 * confidence and whether each turned out right, the calibration error, the
 * reliability table behind it, and a two-parameter recalibration (Platt 1999)
 * fitted on one set of singers and judged on another.
 *
 * Equal-count bins (Nguyen & O'Connor 2015), because nearly every reading of a
 * clean voice has a clarity over 0.9 and equal-width bins would leave nine of
 * ten empty.
 */
import { prng, quantile } from "./pitch-metrics.mjs";

/** Reliability table: readings sorted by confidence, cut in `bins` equal parts. `points` are { p, ok }. */
export function reliability(points, bins = 10) {
  const sorted = [...points].sort((a, b) => a.p - b.p);
  const out = [];
  for (let i = 0; i < bins; i++) {
    const part = sorted.slice(Math.floor((i * sorted.length) / bins), Math.floor(((i + 1) * sorted.length) / bins));
    if (!part.length) continue;
    out.push({ n: part.length, said: mean(part.map((x) => x.p)), was: mean(part.map((x) => (x.ok ? 1 : 0))) });
  }
  return out;
}

const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;

/** Expected calibration error: the mean gap between what was said and what was, weighted by readings. */
export function ece(points, bins = 10) {
  if (!points.length) return null;
  return reliability(points, bins).reduce((s, b) => s + (b.n / points.length) * Math.abs(b.said - b.was), 0);
}

/** Brier score: the mean squared distance between the chance given and what happened (0 best; always saying 0.5 gives 0.25). */
export function brier(points) {
  return points.length ? mean(points.map((x) => (x.p - (x.ok ? 1 : 0)) ** 2)) : null;
}

const clampP = (p) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const logit = (p) => Math.log(clampP(p) / (1 - clampP(p)));
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

/** Platt's fit: P(right) = sigmoid(a * logit(confidence) + b), by Newton's method on the log loss. */
export function fitPlatt(points, { rounds = 50 } = {}) {
  let [a, b] = [1, 0];
  for (let r = 0; r < rounds; r++) {
    let [ga, gb, haa, hab, hbb] = [0, 0, 1e-9, 0, 1e-9];
    for (const { p, ok } of points) {
      const x = logit(p);
      const q = sigmoid(a * x + b);
      const w = q * (1 - q);
      const e = q - (ok ? 1 : 0);
      [ga, gb] = [ga + e * x, gb + e];
      [haa, hab, hbb] = [haa + w * x * x, hab + w * x, hbb + w];
    }
    const det = haa * hbb - hab * hab;
    const [da, db] = [(hbb * ga - hab * gb) / det, (haa * gb - hab * ga) / det];
    [a, b] = [a - da, b - db];
    if (Math.abs(da) + Math.abs(db) < 1e-9) break;
  }
  return { a, b };
}

export const applyPlatt = ({ a, b }, points) => points.map((x) => ({ ...x, p: sigmoid(a * logit(x.p) + b) }));

/** A statistic with its 95 % interval, whole singers resampled: one singer's readings are not independent. */
export function bySingerCI(perSinger, stat, { reps = 500, seed = 7 } = {}) {
  const rnd = prng(seed);
  const draws = [];
  for (let r = 0; r < reps; r++) draws.push(stat(perSinger.map(() => perSinger[Math.floor(rnd() * perSinger.length)]).flat()));
  draws.sort((x, y) => x - y);
  return { point: stat(perSinger.flat()), lo: quantile(draws, 0.025), hi: quantile(draws, 0.975) };
}
