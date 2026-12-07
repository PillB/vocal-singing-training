#!/usr/bin/env node
/**
 * Agreement statistics for the study kit (docs/study/README.md): how far two
 * teachers agree, how far a teacher and the app agree, and how much a learner's
 * score must move before the change is more than measurement noise.
 *
 *  - weightedKappa: Cohen's (1968) weighted kappa for two raters on an ordered
 *    scale, with the large-sample standard error of Fleiss, Cohen & Everitt
 *    (1969) and a normal 95 % interval.
 *  - icc21: ICC(2,1) of Shrout & Fleiss (1979), two-way random effects,
 *    absolute agreement, one rater (McGraw & Wong's ICC(A,1)), with the
 *    Satterthwaite F interval those papers give.
 *  - mdc95: the minimal detectable change, 1.96 × √2 × SEM, with SEM = √MSE of
 *    the same two-way ANOVA (Weir 2005, J Strength Cond Res 19:231).
 *  - pearson / spearman with Fisher-z intervals (Spearman's with the Bonett &
 *    Wright 2000 variance), and Bland-Altman limits of agreement.
 *
 * A statistic that cannot be computed (one category used by both raters, no
 * variance, too few subjects) returns { value: null, reason }, never NaN or 1:
 * a report must say "not measured", not print a number.
 *
 * CLI:  node qa/eval/agreement-stats.mjs ratings.csv
 *   CSV with a header row; one row per clip or learner, one column per rater
 *   or session (numbers). Prints ICC(2,1) with its interval, MDC95, and for
 *   exactly two integer-scored columns the quadratic and linear weighted kappa.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fQuantile, normalQuantile } from "./distributions.mjs";

const Z975 = normalQuantile(0.975);

function sum(xs) {
  let s = 0;
  for (const x of xs) s += x;
  return s;
}

function mean(xs) {
  return sum(xs) / xs.length;
}

/** Rows are subjects (targets), columns raters or sessions; every cell a finite number. */
function checkMatrix(m) {
  if (!Array.isArray(m) || m.length < 2) return "needs at least 2 subjects";
  const k = m[0]?.length;
  if (!(k >= 2)) return "needs at least 2 raters or sessions";
  for (const row of m) {
    if (!Array.isArray(row) || row.length !== k) return "every subject needs the same number of ratings";
    if (!row.every((v) => typeof v === "number" && Number.isFinite(v))) return "ratings must be finite numbers (no gaps)";
  }
  return null;
}

/**
 * The two-way ANOVA of Shrout & Fleiss (1979), Table 1: between-targets,
 * between-judges, residual and within-target mean squares.
 */
export function twoWayAnova(m) {
  const n = m.length;
  const k = m[0].length;
  const grand = mean(m.flat());
  const rowMeans = m.map(mean);
  const colMeans = Array.from({ length: k }, (_, j) => mean(m.map((r) => r[j])));
  const ssTotal = sum(m.flat().map((v) => (v - grand) ** 2));
  const ssRows = k * sum(rowMeans.map((r) => (r - grand) ** 2));
  const ssCols = n * sum(colMeans.map((c) => (c - grand) ** 2));
  const ssError = ssTotal - ssRows - ssCols;
  return {
    n,
    k,
    BMS: ssRows / (n - 1),
    JMS: ssCols / (k - 1),
    EMS: ssError / ((n - 1) * (k - 1)),
    WMS: (ssCols + ssError) / (n * (k - 1))
  };
}

/** The Satterthwaite interval for ICC(2,1) (Shrout & Fleiss 1979, eq. 6; McGraw & Wong 1996, case 2A). */
function icc21Interval(a, icc, alpha) {
  const { n, k, BMS, JMS, EMS } = a;
  const fj = JMS / EMS;
  const c = n * (1 + (k - 1) * icc) - k * icc;
  const v = ((k - 1) * (n - 1) * (k * icc * fj + c) ** 2) / ((n - 1) * k * k * icc * icc * fj * fj + c * c);
  const fLow = fQuantile(1 - alpha / 2, n - 1, v);
  const fHigh = fQuantile(1 - alpha / 2, v, n - 1);
  const denom = k * JMS + (k * n - k - n) * EMS;
  return {
    lower: (n * (BMS - fLow * EMS)) / (fLow * denom + n * BMS),
    upper: (n * (fHigh * BMS - EMS)) / (denom + n * fHigh * BMS),
    df2: v
  };
}

/**
 * ICC(2,1): every subject rated by the same k raters, who are a random sample
 * of raters; agreement is absolute (a rater who scores everyone 1 point higher
 * lowers it). Use it for teacher-teacher, app-teacher and test-retest.
 */
export function icc21(m, { alpha = 0.05 } = {}) {
  const bad = checkMatrix(m);
  if (bad) return { value: null, reason: bad };
  const a = twoWayAnova(m);
  const { n, k, BMS, JMS, EMS } = a;
  const denom = BMS + (k - 1) * EMS + (k * (JMS - EMS)) / n;
  if (!(denom > 0)) return { value: null, reason: "no variance between subjects or raters", anova: a };
  const value = (BMS - EMS) / denom;
  if (!(EMS > 0)) return { value, lower: null, upper: null, reason: "raters agree exactly: no interval", anova: a };
  const ci = icc21Interval(a, value, alpha);
  return { value, lower: ci.lower, upper: ci.upper, F: BMS / EMS, df1: n - 1, df2: ci.df2, anova: a };
}

/**
 * The minimal detectable change at 95 %: a test-retest difference larger than
 * this is unlikely (5 %) to be measurement error alone. Rows are learners,
 * columns the repeated sessions (day 0 and day 1 of the pilot).
 */
export function mdc95(m) {
  const bad = checkMatrix(m);
  if (bad) return { value: null, reason: bad };
  const a = twoWayAnova(m);
  const sem = Math.sqrt(Math.max(0, a.EMS));
  return { value: Z975 * Math.SQRT2 * sem, sem, icc: icc21(m).value, anova: a };
}

/** Agreement weights: 1 on the diagonal, 0 at the far corners. */
export function kappaWeights(c, scheme) {
  return Array.from({ length: c }, (_, i) =>
    Array.from({ length: c }, (_, j) => {
      if (scheme === "none") return i === j ? 1 : 0;
      const d = Math.abs(i - j) / (c - 1);
      return scheme === "linear" ? 1 - d : 1 - d * d;
    })
  );
}

function crossTable(a, b, categories) {
  const index = new Map(categories.map((c, i) => [c, i]));
  const c = categories.length;
  const t = Array.from({ length: c }, () => new Array(c).fill(0));
  for (let r = 0; r < a.length; r++) {
    const i = index.get(a[r]);
    const j = index.get(b[r]);
    if (i === undefined || j === undefined) return { error: `rating ${i === undefined ? a[r] : b[r]} is not one of the categories` };
    t[i][j]++;
  }
  return { table: t };
}

function kappaFromTable(t, w) {
  const c = t.length;
  const n = sum(t.flat());
  const p = t.map((row) => row.map((x) => x / n));
  const rows = p.map(sum);
  const cols = Array.from({ length: c }, (_, j) => sum(p.map((r) => r[j])));
  let po = 0;
  let pe = 0;
  for (let i = 0; i < c; i++) {
    for (let j = 0; j < c; j++) {
      po += w[i][j] * p[i][j];
      pe += w[i][j] * rows[i] * cols[j];
    }
  }
  return { n, p, rows, cols, po, pe };
}

/** Fleiss, Cohen & Everitt (1969): the large-sample variance of weighted kappa (not under the null). */
function kappaStandardError(s, w, kappa) {
  const c = w.length;
  const wRow = Array.from({ length: c }, (_, i) => sum(s.cols.map((pj, j) => pj * w[i][j])));
  const wCol = Array.from({ length: c }, (_, j) => sum(s.rows.map((pi, i) => pi * w[i][j])));
  let acc = 0;
  for (let i = 0; i < c; i++) {
    for (let j = 0; j < c; j++) acc += s.p[i][j] * (w[i][j] - (wRow[i] + wCol[j]) * (1 - kappa)) ** 2;
  }
  const v = (acc - (kappa - s.pe * (1 - kappa)) ** 2) / (s.n * (1 - s.pe) ** 2);
  return Math.sqrt(Math.max(0, v));
}

/**
 * Weighted kappa of two raters' ordinal ratings.
 * @param {Array} a rater A's rating of each item
 * @param {Array} b rater B's rating of the same items, in the same order
 * @param {{categories: Array, weights?: "quadratic"|"linear"|"none", alpha?: number}} opts
 *   categories: the scale in order (e.g. [1,2,3,4,5]); a rating outside it is an error.
 */
export function weightedKappa(a, b, { categories, weights = "quadratic", alpha = 0.05 } = {}) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return { value: null, reason: "two rating lists of the same length are needed" };
  if (a.length < 2) return { value: null, reason: "needs at least 2 rated items" };
  if (!Array.isArray(categories) || categories.length < 2) return { value: null, reason: "the ordered categories are needed" };
  const ct = crossTable(a, b, categories);
  if (ct.error) return { value: null, reason: ct.error };
  const w = kappaWeights(categories.length, weights);
  const s = kappaFromTable(ct.table, w);
  if (s.pe >= 1 - 1e-12) return { value: null, reason: "chance agreement is 1 (both raters used one category): kappa is undefined", table: ct.table };
  const value = (s.po - s.pe) / (1 - s.pe);
  const se = kappaStandardError(s, w, value);
  const z = normalQuantile(1 - alpha / 2);
  return {
    value,
    se,
    lower: Math.max(-1, value - z * se),
    upper: Math.min(1, value + z * se),
    observed: s.po,
    expected: s.pe,
    n: s.n,
    weights,
    table: ct.table
  };
}

function fisherInterval(r, se, alpha) {
  const z = Math.atanh(Math.max(-0.999999999, Math.min(0.999999999, r)));
  const q = normalQuantile(1 - alpha / 2);
  return { lower: Math.tanh(z - q * se), upper: Math.tanh(z + q * se) };
}

function pairsOk(x, y) {
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return "two lists of the same length are needed";
  if (x.length < 4) return "needs at least 4 pairs for an interval";
  if (![...x, ...y].every((v) => typeof v === "number" && Number.isFinite(v))) return "values must be finite numbers";
  return null;
}

function rawPearson(x, y) {
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** Pearson's r with the Fisher-z interval (SE 1/√(n − 3)). */
export function pearson(x, y, { alpha = 0.05 } = {}) {
  const bad = pairsOk(x, y);
  if (bad) return { value: null, reason: bad };
  const r = rawPearson(x, y);
  if (r === null) return { value: null, reason: "a list has no variance" };
  return { value: r, n: x.length, ...fisherInterval(r, 1 / Math.sqrt(x.length - 3), alpha) };
}

/** Average ranks (ties share the mean of their positions), 1-based. */
export function ranks(xs) {
  const order = xs.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const out = new Array(xs.length);
  for (let s = 0; s < order.length; ) {
    let e = s;
    while (e + 1 < order.length && order[e + 1][0] === order[s][0]) e++;
    for (let t = s; t <= e; t++) out[order[t][1]] = (s + e) / 2 + 1;
    s = e + 1;
  }
  return out;
}

/** Spearman's rho (Pearson on average ranks) with Bonett & Wright's (2000) Fisher-z SE √((1 + r²/2)/(n − 3)). */
export function spearman(x, y, { alpha = 0.05 } = {}) {
  const bad = pairsOk(x, y);
  if (bad) return { value: null, reason: bad };
  const r = rawPearson(ranks(x), ranks(y));
  if (r === null) return { value: null, reason: "a list has no variance" };
  return { value: r, n: x.length, ...fisherInterval(r, Math.sqrt((1 + (r * r) / 2) / (x.length - 3)), alpha) };
}

/**
 * Bland & Altman (1986): mean difference (a − b) and its limits of agreement,
 * bias ± factor × SD (1.96 for 95 %; the 1986 paper rounded it to 2).
 */
export function limitsOfAgreement(a, b, { factor = Z975 } = {}) {
  const bad = pairsOk(a, b);
  if (bad) return { value: null, reason: bad };
  const d = a.map((v, i) => v - b[i]);
  const bias = mean(d);
  const sd = Math.sqrt(sum(d.map((x) => (x - bias) ** 2)) / (d.length - 1));
  return { value: bias, bias, sd, lower: bias - factor * sd, upper: bias + factor * sd, n: d.length };
}

/** Parse the CLI's CSV: a header row, then numbers. */
export function parseRatingsCsv(text) {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim() && !l.startsWith("#"));
  const header = lines[0].split(",").map((s) => s.trim());
  const rows = lines.slice(1).map((l) => l.split(",").map((s) => Number(s.trim())));
  return { header, rows };
}

function fmt(r, digits = 3) {
  if (r.value === null) return `not computed (${r.reason})`;
  const ci = r.lower == null ? "" : ` [${r.lower.toFixed(digits)}, ${r.upper.toFixed(digits)}]`;
  return `${r.value.toFixed(digits)}${ci}`;
}

function cli(file) {
  const { header, rows } = parseRatingsCsv(readFileSync(file, "utf8"));
  console.log(`${rows.length} subjects x ${header.length} columns (${header.join(", ")})`);
  console.log(`ICC(2,1)  ${fmt(icc21(rows))}`);
  const m = mdc95(rows);
  console.log(`MDC95     ${fmt(m)}  (SEM ${m.sem?.toFixed(3)})`);
  if (header.length === 2 && rows.flat().every(Number.isInteger)) {
    const a = rows.map((r) => r[0]);
    const b = rows.map((r) => r[1]);
    const lo = Math.min(...a, ...b);
    const hi = Math.max(...a, ...b);
    const categories = Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
    console.log(`kappa_w quadratic ${fmt(weightedKappa(a, b, { categories }))}`);
    console.log(`kappa_w linear    ${fmt(weightedKappa(a, b, { categories, weights: "linear" }))}`);
    console.log("(categories taken as the integers from the lowest to the highest rating seen; pass the full scale in code if a level went unused)");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const file = process.argv[2];
  if (!file) {
    console.error("usage: node qa/eval/agreement-stats.mjs ratings.csv");
    process.exitCode = 2;
  } else cli(file);
}
