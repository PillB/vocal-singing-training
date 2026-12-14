/**
 * qa/eval/agreement-stats.mjs against numbers it did not compute.
 *
 * Oracles, none derived from the code under test:
 *  - Shrout & Fleiss (1979), Psychological Bulletin 86:420, Table 2 data
 *    (6 targets x 4 judges) and its published mean squares and ICCs
 *    (ICC(1,1) .17, ICC(2,1) .29, ICC(3,1) .71);
 *  - F, t and z quantiles from printed statistical tables;
 *  - statsmodels 0.15 cohens_kappa (Fleiss-Cohen-Everitt SE), pingouin 0.7
 *    intraclass_corr and scipy 1.18 pearsonr/spearmanr, run once by
 *    qa/eval/oracles/agreement-oracle.py into tests/fixtures/study-kit/;
 *  - Bland & Altman (1986), Lancet i:307, the 17 Wright / mini-Wright peak
 *    flow pairs: mean difference -2.1, SD 38.8.
 *
 * Each block names the wrong statistic it would catch: the within-target
 * mean square used where the residual belongs (ICC(1,1)'s denominator in
 * ICC(2,1)), the judge term dropped (ICC(3,1)), linear weights for
 * quadratic, a test-retest change without the root 2, Spearman ranks that
 * break ties by position, and an "undefined" kappa printed as a number.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  icc21,
  twoWayAnova,
  mdc95,
  weightedKappa,
  pearson,
  spearman,
  limitsOfAgreement,
  ranks
} from "../../qa/eval/agreement-stats.mjs";
import { fQuantile, tQuantile, normalQuantile, normalCdf } from "../../qa/eval/distributions.mjs";

const SF = [
  [9, 2, 5, 8],
  [6, 1, 3, 2],
  [8, 4, 6, 8],
  [7, 1, 2, 6],
  [10, 5, 6, 9],
  [6, 2, 4, 7]
];
const oracle = JSON.parse(readFileSync(new URL("../fixtures/study-kit/agreement-oracle.json", import.meta.url), "utf8"));
const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got}, want ${want} ± ${tol}`);

test("Shrout & Fleiss 1979: the ANOVA mean squares of Table 2", () => {
  const a = twoWayAnova(SF);
  near(a.BMS, 11.24, 0.005, "BMS");
  near(a.JMS, 32.49, 0.005, "JMS");
  near(a.EMS, 1.02, 0.005, "EMS (residual)");
  near(a.WMS, 6.26, 0.005, "WMS (within target)");
});

test("Shrout & Fleiss 1979: ICC(2,1) = .29, not ICC(1,1) = .17 or ICC(3,1) = .71", () => {
  const r = icc21(SF);
  near(r.value, 0.29, 0.01, "ICC(2,1)");
  // The two wrong formulas a reimplementation slips into: the within-target
  // mean square in place of the residual (an MSE/MSW swap) gives 0.105, and
  // dropping the judges' term gives ICC(3,1). Neither may pass for .29.
  assert.ok(Math.abs(r.value - 0.17) > 0.05 && Math.abs(r.value - 0.71) > 0.05 && Math.abs(r.value - 0.105) > 0.05);
  // Interval: psych::ICC and pingouin print [0.019, 0.76] for these data
  near(r.lower, 0.019, 0.005, "ICC(2,1) lower 95%");
  near(r.upper, 0.76, 0.005, "ICC(2,1) upper 95%");
  assert.equal(r.df1, 5);
});

test("ICC(2,1) and its interval match pingouin on three random designs", () => {
  for (const c of oracle.icc) {
    const r = icc21(c.m);
    near(r.value, c.icc21, 1e-9, `ICC(2,1) n=${c.m.length} k=${c.m[0].length}`);
    near(r.lower, c.ci95[0], 0.006, "lower (pingouin prints 2 decimals)");
    near(r.upper, c.ci95[1], 0.006, "upper (pingouin prints 2 decimals)");
  }
});

test("MDC95 = 1.96 x root 2 x root MSE (Weir 2005), from the published EMS of 1.02", () => {
  const m = mdc95(SF);
  // By hand from the paper's table: sqrt(1.02) = 1.010, 1.96 * 1.414 * 1.010 = 2.80
  near(m.sem, 1.01, 0.005, "SEM");
  near(m.value, 2.8, 0.01, "MDC95");
  // Wrong: the change score's SD ignored (no root 2) reads 1.98; SEM as SD x sqrt(1 - ICC) reads another number
  assert.ok(Math.abs(m.value - 1.98) > 0.5);
});

test("distribution quantiles match printed tables", () => {
  near(fQuantile(0.95, 5, 15), 2.901, 0.001, "F.95(5,15)");
  near(fQuantile(0.975, 5, 15), 3.576, 0.001, "F.975(5,15)");
  near(fQuantile(0.99, 10, 20), 3.368, 0.001, "F.99(10,20)");
  near(tQuantile(0.975, 10), 2.228, 0.001, "t.975(10)");
  near(tQuantile(0.975, 23), 2.069, 0.001, "t.975(23)");
  near(tQuantile(0.8, 23), 0.858, 0.001, "t.80(23)");
  near(tQuantile(0.025, 10), -2.228, 0.001, "t.025(10)");
  near(normalQuantile(0.975), 1.959964, 1e-6, "z.975");
  near(normalQuantile(0.001), -3.090232, 1e-6, "z.001");
  near(normalCdf(1.96), 0.9750021, 1e-6, "Phi(1.96)");
  assert.ok(Number.isNaN(fQuantile(1.2, 5, 15)) && Number.isNaN(normalQuantile(0)));
});

test("weighted kappa and its standard error match statsmodels (Fleiss, Cohen & Everitt 1969)", () => {
  assert.ok(oracle.kappa.some((c) => c.weights === "linear") && oracle.kappa.some((c) => c.weights === "quadratic"));
  for (const c of oracle.kappa) {
    const r = weightedKappa(c.a, c.b, { categories: c.categories, weights: c.weights });
    near(r.value, c.kappa, 1e-9, `kappa ${c.weights} n=${c.a.length}`);
    near(r.se, c.se, 1e-9, `SE ${c.weights} n=${c.a.length}`);
    near(r.upper - r.lower, 2 * 1.959964 * c.se, 1e-5, "95% interval width");
  }
  // Quadratic and linear differ on the same ratings: a scheme silently ignored is caught
  const c = oracle.kappa[0];
  const q = weightedKappa(c.a, c.b, { categories: c.categories, weights: "quadratic" }).value;
  const l = weightedKappa(c.a, c.b, { categories: c.categories, weights: "linear" }).value;
  assert.ok(Math.abs(q - l) > 0.02, `quadratic ${q} vs linear ${l}`);
});

test("kappa by hand: 2 x 2, three of four agree, chance one half: kappa = .5", () => {
  const r = weightedKappa([1, 1, 2, 2], [1, 2, 2, 2], { categories: [1, 2], weights: "none" });
  near(r.value, 0.5, 1e-12, "kappa");
  near(r.observed, 0.75, 1e-12, "po");
  near(r.expected, 0.5, 1e-12, "pe");
});

test("kappa is not a number when it is undefined, and refuses ratings off the scale", () => {
  // Both teachers gave every clip a 3: chance agreement is 1, kappa is 0/0
  const same = weightedKappa([3, 3, 3, 3], [3, 3, 3, 3], { categories: [1, 2, 3, 4, 5] });
  assert.equal(same.value, null);
  assert.match(same.reason, /undefined/);
  const off = weightedKappa([1, 6], [1, 2], { categories: [1, 2, 3, 4, 5] });
  assert.equal(off.value, null);
  assert.match(off.reason, /6/);
  assert.equal(weightedKappa([1, 2], [1], { categories: [1, 2] }).value, null);
  // Perfect agreement is 1 with a zero-width interval, and a reversed scale is negative
  const perfect = weightedKappa([1, 2, 3, 4, 5], [1, 2, 3, 4, 5], { categories: [1, 2, 3, 4, 5] });
  near(perfect.value, 1, 1e-12, "perfect");
  assert.ok(weightedKappa([1, 2, 3, 4, 5], [5, 4, 3, 2, 1], { categories: [1, 2, 3, 4, 5] }).value < -0.9);
});

test("ICC and MDC refuse ragged, missing or constant data instead of printing a number", () => {
  // Each refusal names its own reason: a ragged table must not slip through to "no variance"
  const refused = (r, re) => {
    assert.equal(r.value, null);
    assert.match(r.reason, re);
  };
  refused(icc21([[1, 2], [3]]), /same number of ratings/);
  refused(icc21([[1, 2, 5], [3, 4]]), /same number of ratings/);
  refused(icc21([[1, NaN], [3, 4]]), /finite numbers/);
  refused(icc21([[1, 2]]), /at least 2 subjects/);
  refused(icc21([[2, 2], [2, 2], [2, 2]]), /no variance/);
  refused(mdc95([["4", 5], [3, 4]]), /finite numbers/);
  // Exact agreement: ICC is 1 and there is no interval (no residual), said in words
  const exact = icc21([[1, 1], [2, 2], [4, 4]]);
  near(exact.value, 1, 1e-12, "exact");
  assert.equal(exact.lower, null);
});

test("Pearson's r and its Fisher-z interval match scipy; Spearman matches scipy, ties included", () => {
  for (const c of oracle.pearson) {
    const r = pearson(c.x, c.y);
    near(r.value, c.r, 1e-9, "r");
    near(r.lower, c.ci95[0], 1e-6, "r lower");
    near(r.upper, c.ci95[1], 1e-6, "r upper");
  }
  const tied = oracle.spearman.at(-1);
  assert.ok(new Set(tied.x).size < tied.x.length, "the last Spearman case has ties");
  for (const c of oracle.spearman) near(spearman(c.x, c.y).value, c.rho, 1e-9, "rho");
  assert.deepEqual(ranks([10, 20, 20, 5]), [2, 3.5, 3.5, 1]);
  assert.equal(pearson([1, 2, 3], [1, 2, 3]).value, null, "3 pairs: no interval");
  assert.equal(pearson([1, 1, 1, 1], [1, 2, 3, 4]).value, null, "no variance");
});

test("Bland-Altman 1986: the peak-flow meters differ by -2.1 with SD 38.8", () => {
  const wright = [494, 395, 516, 434, 476, 557, 413, 442, 650, 433, 417, 656, 267, 478, 178, 423, 427];
  const mini = [512, 430, 520, 428, 500, 600, 364, 380, 658, 445, 432, 626, 260, 477, 259, 350, 451];
  const r = limitsOfAgreement(wright, mini, { factor: 2 });
  near(r.bias, -2.1, 0.05, "mean difference");
  near(r.sd, 38.8, 0.05, "SD of differences");
  near(r.lower, -79.7, 0.1, "lower limit (2 SD, as printed)");
  near(r.upper, 75.5, 0.15, "upper limit (2 SD, as printed)");
  near(limitsOfAgreement(wright, mini).upper - r.bias, 1.959964 * r.sd, 1e-6, "default factor is 1.96");
});

test("the CLI reads a ratings CSV and prints ICC(2,1), MDC95 and both kappas", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "agree-"));
  const csv = path.join(dir, "r.csv");
  writeFileSync(csv, "teacherA,teacherB\n" + SF.map((r) => `${r[0]},${r[3]}`).join("\n") + "\n");
  const out = execFileSync(process.execPath, [new URL("../../qa/eval/agreement-stats.mjs", import.meta.url).pathname, csv], { encoding: "utf8" });
  assert.match(out, /6 subjects x 2 columns/);
  assert.match(out, /ICC\(2,1\)\s+0\.\d{3} \[/);
  assert.match(out, /MDC95\s+\d/);
  assert.match(out, /kappa_w quadratic/);
  assert.match(out, /kappa_w linear/);
});
