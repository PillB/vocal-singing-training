/**
 * qa/eval/calibration.mjs and the prediction ledger, against numbers worked
 * out by hand or by construction, never by the code under test.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reliability, ece, brier, fitPlatt, applyPlatt, bySingerCI } from "../../qa/eval/calibration.mjs";
import { prng } from "../../qa/eval/pitch-metrics.mjs";
import { ledgerProblems, score, LEDGER } from "../../qa/eval/predictions.mjs";

const near = (got, want, tol, what) => assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want} ± ${tol}, got ${got}`);
/** n readings that say `p` and come true `right` times. */
const said = (p, n, right) => Array.from({ length: n }, (_, i) => ({ p, ok: i < right }));

test("calibration error by hand: 90 % said and 70 % true is off by 20 points, honest odds by none", () => {
  near(ece(said(0.9, 100, 70), 1), 0.2, 1e-12, "overconfident");
  near(ece(said(0.7, 100, 70), 1), 0, 1e-12, "honest");
  near(ece([...said(0.2, 50, 10), ...said(0.8, 50, 20)], 2), 0.2, 1e-12, "half honest, half 40 points off");
  assert.equal(ece([]), null);
});

test("the bins hold equal counts, in order of confidence", () => {
  const t = reliability([...said(0.99, 90, 90), ...said(0.1, 10, 0)], 10);
  assert.deepEqual(t.map((b) => b.n), Array(10).fill(10));
  assert.deepEqual([t[0].said.toFixed(2), t[0].was, t[9].was], ["0.10", 0, 1]);
});

test("Brier by hand", () => {
  near(brier([{ p: 0.8, ok: true }, { p: 0.6, ok: false }]), (0.04 + 0.36) / 2, 1e-12, "brier");
});

test("Platt's fit recovers a known distortion and repairs it on readings it never saw", () => {
  // The truth is sigmoid(0.5 * logit(p) - 1): the confidence is too sharp and too high
  const rnd = prng(3);
  const draw = (n) => Array.from({ length: n }, () => {
    const p = 0.05 + 0.9 * rnd();
    const truth = 1 / (1 + Math.exp(-(0.5 * Math.log(p / (1 - p)) - 1)));
    return { p, ok: rnd() < truth };
  });
  const fit = fitPlatt(draw(20000));
  near(fit.a, 0.5, 0.05, "slope");
  near(fit.b, -1, 0.05, "offset");
  const fresh = draw(20000);
  assert.ok(ece(fresh) > 0.15, "the fresh readings start out miscalibrated");
  assert.ok(ece(applyPlatt(fit, fresh)) < 0.02, `repaired: ${ece(applyPlatt(fit, fresh))}`);
});

test("the interval comes from singers, not readings: alike singers narrow it, unlike ones widen it", () => {
  const share = (pts) => pts.filter((x) => x.ok).length / pts.length;
  const alike = bySingerCI([said(0.5, 100, 50), said(0.5, 100, 50), said(0.5, 100, 50)], share);
  const unlike = bySingerCI([said(0.5, 100, 0), said(0.5, 100, 50), said(0.5, 100, 100)], share);
  assert.equal(alike.hi - alike.lo, 0);
  assert.ok(unlike.hi - unlike.lo > 0.5, `${unlike.lo} to ${unlike.hi}`);
  assert.equal(unlike.point, 0.5);
});

const row = (id, p, outcome) => ({ id, p, outcome, observed: outcome === null ? null : "seen", registered: "2026-12-25T00:00Z", area: "x" });

test("a ledger's score by hand; open rows wait outside it", () => {
  const s = score([row("a", 0.8, 1), row("b", 0.6, 0), row("c", 0.9, null)]);
  assert.equal(s.n, 2);
  near(s.brier, 0.2, 1e-12, "brier");
  near(s.skill, 0.2, 1e-12, "skill");
  near(s.said, 0.7, 1e-12, "said");
  assert.equal(s.was, 0.5);
  assert.equal(score([row("c", 0.9, null)]).brier, null);
});

test("a ledger that cannot be trusted is refused, each row by name", () => {
  const bad = [row("a", 1, null), row("a", 0.5, null), { ...row("b", 0.5, 1), observed: "" }, row("c", 0.5, "yes"), { ...row("d", 0.5, null), registered: "soon" }];
  const said = ledgerProblems(bad).join("\n");
  for (const part of ["a: expected a chance", "a: used twice", "b: resolved with nothing observed", "c: expected outcome", "d: expected the date"]) assert.ok(said.includes(part), `missing "${part}" in:\n${said}`);
  assert.deepEqual(ledgerProblems([row("a", 0.5, null), row("b", 0.5, 1)]), []);
});

test("the committed ledger is sound", () => {
  assert.deepEqual(ledgerProblems(JSON.parse(readFileSync(LEDGER, "utf8")).predictions), []);
});
