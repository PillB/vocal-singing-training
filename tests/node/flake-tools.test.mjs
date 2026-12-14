// The flake tools (qa/flake/): the Wilson interval every flake report gives, the repeat runner's count of a
// Playwright report and its verdict, and the targets file. Each check has an oracle that does not come from
// the code under test: published values, the score equation the interval solves, or a hand-built report.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { wilson, formatRate } from "../../qa/flake/wilson.mjs";
import { loadTargets, matrix, tally, titlePatterns, verdict } from "../../qa/flake/repeat.mjs";

const Z = 1.959963984540054;
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);

test("Wilson reproduces Newcombe (1998, Stat Med 17:857) Table I, method 3, to the 4 decimals printed", () => {
  // [successes, trials, lower, upper], as published
  for (const [k, n, lo, hi] of [
    [81, 263, 0.2553, 0.3662],
    [15, 148, 0.0624, 0.1605],
    [0, 20, 0, 0.1611],
    [1, 29, 0.0061, 0.1718]
  ]) {
    const w = wilson(k, n);
    near(w.low, lo, 0.00006, `${k}/${n} lower`);
    near(w.high, hi, 0.00006, `${k}/${n} upper`);
  }
});

test("each endpoint solves the score equation |k/n - p| = z·sqrt(p(1-p)/n), which the Wald interval does not", () => {
  const residual = (k, n, p) => Math.abs(Math.abs(k / n - p) - Z * Math.sqrt((p * (1 - p)) / n));
  for (const [k, n] of [[1, 6], [13, 14], [3, 50], [25, 50], [49, 50]]) {
    const w = wilson(k, n);
    near(residual(k, n, w.low), 0, 1e-12, `${k}/${n} lower`);
    near(residual(k, n, w.high), 0, 1e-12, `${k}/${n} upper`);
    // Negative control: the Wald interval's endpoints are not the score interval's
    const p = k / n;
    const wald = p - Z * Math.sqrt((p * (1 - p)) / n);
    assert.ok(residual(k, n, Math.max(0, wald)) > 1e-3, `control: Wald's lower end for ${k}/${n} would pass this check`);
  }
});

test("0 failures in 30 runs bounds the rate at z²/(n+z²) (11.4 %), not at 0; all runs failing bounds it at 1", () => {
  const w = wilson(0, 30);
  assert.equal(w.low, 0);
  near(w.high, (Z * Z) / (30 + Z * Z), 1e-12, "0/30 upper");
  assert.ok(w.high > 0.11 && w.high < 0.12);
  assert.equal(wilson(30, 30).high, 1);
  assert.match(formatRate(0, 30), /^0\/30 = 0\.0 % \(95 % CI 0\.0 %–11\.4 %\)$/);
});

test("no interval for no runs or impossible counts", () => {
  for (const [k, n] of [[0, 0], [3, 2], [-1, 5], [1.5, 4]]) assert.equal(wilson(k, n), null, `${k}/${n}`);
  assert.equal(formatRate(0, 0), "no runs");
});

/** A Playwright JSON report shaped as --repeat-each writes it: one test entry per repeat. */
function report(statuses) {
  return {
    suites: [{
      title: "tests/x.spec.js",
      specs: [],
      suites: [{
        title: "group",
        specs: [{
          title: "the case",
          tests: statuses.map((status, i) => ({
            repeatEachIndex: i,
            results: [{ status, ...(status === "failed" ? { error: { message: "Error: expected 1\nReceived 2" } } : {}) }]
          }))
        }]
      }]
    }]
  };
}

test("the tally counts each repeat once and keeps the first line of each failure", () => {
  const count = tally(report(["passed", "failed", "passed", "skipped", "timedOut"]));
  assert.deepEqual(
    { runs: count.runs, passed: count.passed, failed: count.failed, skipped: count.skipped },
    { runs: 5, passed: 2, failed: 2, skipped: 1 }
  );
  assert.deepEqual(count.failures, [
    { title: "group › the case", repeat: 1, error: "Error: expected 1" },
    { title: "group › the case", repeat: 4, error: "timedOut" }
  ]);
});

test("the verdict is green only when every asked-for repeat ran and passed", () => {
  assert.equal(verdict(tally(report(Array(30).fill("passed"))), 30).ok, true);
  // Each wrong way a run can look green
  const none = verdict(tally({ suites: [] }), 30);
  assert.equal(none.ok, false, "a grep that matched nothing");
  assert.match(none.why, /no test matched/, "and it says why: the grep or the spec moved, not that runs were lost");
  assert.equal(verdict(tally(report(Array(12).fill("passed"))), 30).ok, false, "fewer runs than asked (a run cut short)");
  assert.equal(verdict(tally(report([...Array(29).fill("passed"), "skipped"])), 30).ok, false, "a skipped repeat");
  assert.equal(verdict(tally(report([...Array(29).fill("passed"), "failed"])), 30).ok, false, "one failure in 30");
});

test("the targets file names specs and test titles that exist, so a repeat cannot quietly run nothing", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  for (const t of loadTargets()) {
    const file = path.join(root, t.spec);
    assert.ok(fs.existsSync(file), `${t.id}: ${t.spec} does not exist`);
    const declared = titlePatterns(fs.readFileSync(file, "utf8"));
    assert.ok(declared.some((p) => p.test(t.title)), `${t.id}: ${t.spec} declares no test titled "${t.title}"`);
    assert.ok(t.title.includes(t.grep), `${t.id}: the grep "${t.grep}" does not match its title`);
    if (t.config) assert.ok(fs.existsSync(path.join(root, t.config)), `${t.id}: ${t.config} does not exist`);
  }
});

test("a title built from a template matches what it interpolates, and nothing that breaks its fixed text", () => {
  const [p] = titlePatterns("test(`the banner covers no control at ${v.width}×${v.height}`, async () => {});");
  assert.ok(p.test("the banner covers no control at 320×568"));
  assert.ok(!p.test("the banner covers a control at 320×568"), "control: a changed word in the fixed text");
  assert.ok(!p.test("the banner covers no control at 320x568"), "control: x is not ×");
  const [q] = titlePatterns('test("it\'s kept (a month on)", () => {});');
  assert.ok(q.test("it's kept (a month on)") && !q.test("its kept (a month on)"));
});

test("a broken targets file is refused, and the matrix names the browser each runner installs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flake-"));
  const write = (targets) => {
    const file = path.join(dir, "t.json");
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
  };
  const one = { id: "a", spec: "tests/a.spec.js", grep: "x", title: "the x case", project: "webkit-layout", os: "macos-15", repeat: 5 };
  assert.throws(() => loadTargets(write([one, one])), /listed twice/);
  assert.throws(() => loadTargets(write([{ ...one, grep: "" }])), /"grep" is missing/);
  assert.throws(() => loadTargets(write([{ ...one, grep: "y" }])), /grep does not match its title/);
  assert.throws(() => loadTargets(write([{ ...one, repeat: 0 }])), /repeat must be/);
  const targets = loadTargets(write([one, { ...one, id: "b", project: "chromium", os: "ubuntu-24.04" }]));
  assert.deepEqual(matrix(targets).map((m) => m.browser), ["webkit", "chromium"]);
  assert.deepEqual(matrix(targets, "b").map((m) => m.id), ["b"]);
  assert.throws(() => matrix(targets, "nope"), /no flake target nope/);
});
