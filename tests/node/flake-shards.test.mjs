// The shard planner (qa/flake/shards.mjs): it deals a suite's tests to k shards by measured p90 time.
// Oracles that do not come from the code under test: the nearest-rank definition of a percentile, a
// brute-force optimum over every assignment, Graham's (1969) tight instance for LPT, and a hand-built
// Playwright report. Controls: Playwright's own count-based cut, and dealing new tests as weightless.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measure, percentile, selects, split, suiteMatrix, suiteOf, testKey, testsOf, timingProblems } from "../../qa/flake/shards.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const longest = (result) => Math.max(...result.shards.map((s) => s.secs));
const timingOf = (secs) => Object.fromEntries(Object.entries(secs).map(([key, p90]) => [key, { p90 }]));

/** The best possible longest shard, by trying every assignment of the tests to k shards. */
function optimum(times, k) {
  let best = Infinity;
  const loads = Array(k).fill(0);
  const place = (i) => {
    if (Math.max(...loads) >= best) return;
    if (i === times.length) return void (best = Math.max(...loads));
    for (let s = 0; s < k; s++) {
      loads[s] += times[i];
      place(i + 1);
      loads[s] -= times[i];
      if (loads[s] === 0) break; // the empty shards are alike: try one of them
    }
  };
  place(0);
  return best;
}

/** A seeded generator, so a failing case can be read again. */
function lcg(seed) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

test("percentile is the nearest rank: the ceil(q·n)-th smallest value", () => {
  const one2ten = [10, 3, 7, 1, 9, 2, 8, 4, 6, 5];
  assert.equal(percentile(one2ten, 0.9), 9);
  assert.equal(percentile(one2ten, 0.5), 5);
  assert.equal(percentile(one2ten, 1), 10);
  assert.equal(percentile([4], 0.9), 4);
  assert.equal(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 0.9), 18);
  // The input is left as it was: the planner reads the same list again.
  assert.deepEqual(one2ten, [10, 3, 7, 1, 9, 2, 8, 4, 6, 5]);
});

test("every test lands in exactly one shard, even when the list names it twice", () => {
  const keys = ["a", "b", "c", "b", "d", "e", "a"];
  const result = split(keys, timingOf({ a: 5, b: 1, c: 3 }), 3);
  const dealt = result.shards.flatMap((s) => s.keys);
  assert.deepEqual([...dealt].sort(), ["a", "b", "c", "d", "e"]);
  assert.equal(new Set(dealt).size, dealt.length, "no test is run by two shards");
  assert.equal(result.shards.length, 3);
});

test("Graham's tight instance: longest first gives 7 where the best is 6, the 4/3 - 1/(3k) bound exactly", () => {
  const keys = ["a", "b", "c", "d", "e"];
  const result = split(keys, timingOf({ a: 3, b: 3, c: 2, d: 2, e: 2 }), 2);
  assert.equal(optimum([3, 3, 2, 2, 2], 2), 6);
  assert.equal(longest(result), 7);
  // Shortest first also ends at 7 here, so the order is checked directly: each shard opens with a 3.
  assert.deepEqual(result.shards.map((s) => s.keys[0]).sort(), ["a", "b"]);
});

test("on 300 random suites the longest shard is within Graham's bound of the brute-force optimum", () => {
  const random = lcg(20261207);
  for (let round = 0; round < 300; round++) {
    const k = 2 + Math.floor(random() * 2);
    const n = 4 + Math.floor(random() * 6);
    const times = Array.from({ length: n }, () => Math.round((0.5 + random() * 60) * 10) / 10);
    const keys = times.map((_, i) => `t${i}`);
    const result = split(keys, timingOf(Object.fromEntries(keys.map((key, i) => [key, times[i]]))), k);
    const best = optimum(times, k);
    const bound = (4 / 3 - 1 / (3 * k)) * best;
    assert.ok(longest(result) <= bound + 0.05, `round ${round}: ${longest(result)} s > ${bound.toFixed(2)} s for ${times} on ${k}`);
  }
});

test("main's nightly shape: Playwright's count cut leaves one shard 6× the other, the time cut does not", () => {
  // 20 slow phone-fit tests then 60 quick ones, as the webkit-layout project lists them.
  const times = [...Array(20).fill(25), ...Array(60).fill(1)];
  const keys = times.map((_, i) => `t${String(i).padStart(2, "0")}`);
  const timing = timingOf(Object.fromEntries(keys.map((key, i) => [key, times[i]])));
  // --shard=1/2 and 2/2 cut the list into halves by count.
  const byCount = [times.slice(0, 40), times.slice(40)].map((part) => part.reduce((a, b) => a + b, 0));
  assert.ok(byCount[0] >= 6 * byCount[1], `control: the count cut is ${byCount}`);
  const result = split(keys, timing, 2);
  const [a, b] = result.shards.map((s) => s.secs);
  assert.ok(Math.abs(a - b) <= 1, `the time cut is ${a} s and ${b} s`);
});

test("a test with no measurement weighs the median of the measured ones, so new tests are spread", () => {
  const timing = timingOf({ old1: 1, old2: 5, old3: 9 });
  const fresh = Array.from({ length: 6 }, (_, i) => `new${i}`);
  const result = split(["old1", "old2", "old3", ...fresh], timing, 2);
  assert.equal(result.fallback, 5);
  assert.deepEqual(result.unmeasured, fresh);
  for (const s of result.shards) {
    assert.ok(s.keys.filter((key) => key.startsWith("new")).length >= 2, `shard ${s.keys} got almost none of the new tests`);
  }
  assert.equal(result.shards.reduce((sum, s) => sum + s.secs, 0), 1 + 5 + 9 + 6 * 5);
  // With nothing measured at all, every test weighs 1 s and the cut is by count.
  const blind = split(["x", "y", "z", "w"], {}, 2);
  assert.deepEqual(blind.shards.map((s) => s.keys.length), [2, 2]);
});

test("k must be a whole number of shards", () => {
  for (const k of [0, -1, 1.5, Number.NaN]) assert.throws(() => split(["a"], {}, k), /whole number/);
  assert.equal(split(["a", "b"], {}, 1).shards[0].keys.length, 2);
});

test("a Playwright JSON report gives one --test-list line per test and p90 per test over the reports", () => {
  const report = (durations) => ({
    suites: [
      {
        title: "phone-fit.spec.js",
        file: "phone-fit.spec.js",
        specs: [{ title: "top level", tests: [{ projectName: "webkit-layout", results: [{ status: "passed", duration: durations[0] }] }] }],
        suites: [
          {
            title: "group",
            specs: [
              {
                title: "inner case",
                tests: [
                  { projectName: "webkit-layout", results: [{ status: "failed", duration: durations[1] }] },
                  { projectName: "chromium", results: [{ status: "skipped", duration: 0 }] }
                ]
              }
            ]
          }
        ]
      }
    ]
  });
  const tests = testsOf(report([1000, 2000]));
  assert.deepEqual(
    tests.map((t) => t.key),
    ["[webkit-layout] › phone-fit.spec.js › top level", "[webkit-layout] › phone-fit.spec.js › group › inner case", "[chromium] › phone-fit.spec.js › group › inner case"]
  );
  assert.deepEqual(tests[2].secs, [], "a skipped result is not a duration");
  const reports = Array.from({ length: 10 }, (_, i) => report([(i + 1) * 1000, 500]));
  const timing = measure(reports);
  assert.deepEqual(timing["[webkit-layout] › phone-fit.spec.js › top level"], { p90: 9, n: 10 });
  assert.deepEqual(timing["[webkit-layout] › phone-fit.spec.js › group › inner case"], { p90: 0.5, n: 10 });
  assert.equal(timing["[chromium] › phone-fit.spec.js › group › inner case"], undefined, "never ran: not measured");
  assert.equal(testKey("p", "f.spec.js", ["a", "b"]), "[p] › f.spec.js › a › b");
});

test("every suite names a runner, a browser and spec files that exist", () => {
  const { suites } = JSON.parse(fs.readFileSync(path.join(root, "qa/flake/suites.json"), "utf8"));
  assert.ok(Object.keys(suites).length >= 1);
  for (const name of Object.keys(suites)) {
    const suite = suiteOf(name);
    assert.match(suite.os, /^(ubuntu-24\.04|macos-15)$/, `${name}: pin the runner, never -latest`);
    assert.match(suite.browser, /^(webkit|chromium)$/);
    for (const arg of suite.args.filter((a) => !a.startsWith("--"))) {
      assert.ok(fs.existsSync(path.join(root, arg)), `${name}: ${arg} does not exist`);
    }
    assert.ok(suite.args.some((a) => a.startsWith("--project=")), `${name}: no project named`);
    for (const key of ["workers", "shards", "repeat"]) assert.ok(Number.isInteger(suite[key]) && suite[key] >= 1, `${name}: ${key} must be a whole number >= 1`);
    assert.ok(suite.measureParts === undefined || (Number.isInteger(suite.measureParts) && suite.measureParts >= 2), `${name}: measureParts, when set, is 2 or more`);
  }
  assert.throws(() => suiteOf("no-such-suite"), /no suite no-such-suite/);
  // The measuring matrix: one job per part, each part named the way Playwright's --shard reads it.
  const parts = suiteMatrix().filter((m) => m.suite === "chromium").map((m) => m.part);
  assert.deepEqual(parts, Array.from({ length: suites.chromium.measureParts }, (_, i) => `${i + 1}/${suites.chromium.measureParts}`));
  assert.deepEqual(suiteMatrix().filter((m) => m.suite === "webkit-layout").map((m) => [m.os, m.part, m.repeat]), [["macos-15", "1/1", 3]]);
});

test("each committed timing file is its own suite's, from every part and the suite's number of runs", () => {
  const suite = { args: ["--project=webkit", "--project=mobile-safari"], repeat: 3 };
  const good = { suite: "audio", reports: 1, tests: { "[webkit] › a.spec.js › one": { p90: 2, n: 3 }, "[mobile-safari] › a.spec.js › one": { p90: 3, n: 5 } } };
  assert.deepEqual(timingProblems("audio", good, suite), [], "both projects, three runs or more (a dispatch may ask for more)");
  // Wrong behaviours, one at a time.
  assert.match(timingProblems("layout", good, suite).join(), /layout: the file is audio's timing/);
  const parts = { args: ["--project=chromium"], repeat: 1, measureParts: 6 };
  const five = { suite: "chromium", reports: 5, tests: { "[chromium] › a.spec.js › one": { p90: 1, n: 1 } } };
  assert.match(timingProblems("chromium", five, parts).join(), /5 reports joined, the suite is measured in 6/);
  assert.deepEqual(timingProblems("chromium", { ...five, reports: 6 }, parts), [], "control: all six parts");
  const other = { ...good, tests: { ...good.tests, "[chromium] › a.spec.js › one": { p90: 1, n: 3 } } };
  assert.match(timingProblems("audio", other, suite).join(), /1 tests of a project it does not run \(\[chromium\]/);
  const once = { ...good, tests: { ...good.tests, "[webkit] › a.spec.js › two": { p90: 9, n: 1 } } };
  assert.match(timingProblems("audio", once, suite).join(), /1 tests timed fewer than 3 times \(\[webkit\] › a\.spec\.js › two: 1\)/);
  assert.match(timingProblems("audio", { ...good, tests: {} }, suite).join(), /no test timed/);
  const unread = { ...good, tests: { ...good.tests, "[webkit] › a.spec.js › two": { p90: null, n: 3 } } };
  assert.match(timingProblems("audio", unread, suite).join(), /1 tests with no p90 in seconds \(\[webkit\] › a\.spec\.js › two: null\)/);
  assert.deepEqual(timingProblems("audio", { ...good, tests: { ...good.tests, "[webkit] › a.spec.js › two": { p90: 0, n: 3 } } }, suite), [], "control: 0 s is a duration (a test that returns at once)");
  // The files the CI shards are cut by.
  const { suites } = JSON.parse(fs.readFileSync(path.join(root, "qa/flake/suites.json"), "utf8"));
  for (const name of Object.keys(suites)) {
    const file = path.join(root, "qa/flake/timing", `${name}.json`);
    assert.ok(fs.existsSync(file), `${name}: no timing file; dispatch shard-timing.yml and commit its artifact`);
    assert.deepEqual(timingProblems(name, JSON.parse(fs.readFileSync(file, "utf8")), suites[name]), []);
  }
});

test("a shard file that would make Playwright skip a test, or add one, is reported", () => {
  const keys = ["[p] › a.spec.js › one", "[p] › a.spec.js › two"];
  const asked = [];
  const exact = (args) => (asked.push(args), keys);
  assert.equal(selects(["--project=p"], "/tmp/shard-1.txt", keys, exact), null);
  assert.deepEqual(asked[0], ["--project=p", "--test-list=/tmp/shard-1.txt"], "the file is passed the way CI passes it");
  // A title with today's date in it: listed as one thing, picked as another.
  const drifted = () => ["[p] › a.spec.js › one", "[p] › a.spec.js › two 2026-12-08"];
  assert.match(selects([], "/tmp/shard-2.txt", keys, drifted), /shard-2\.txt: Playwright would skip 1 \(\[p\] › a\.spec\.js › two\) and add 1/);
  assert.match(selects([], "/tmp/shard-2.txt", keys, () => keys.slice(0, 1)), /skip 1 .* add 0/);
});
