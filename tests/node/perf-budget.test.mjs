// The first-load budget's arithmetic and its server (qa/perf-budget.mjs, qa/perf-server.mjs), without a browser. The
// gate itself runs in CI's perf-budget job. Wrong behaviours rejected:
//   - a line other than Lighthouse's slow 4G as DevTools applies it, or its Kbps handed to DevTools as if bytes;
//   - a script requested before ready and still downloading left out of first-load JS, or one fetched after ready
//     (the exercise runtime) counted in it;
//   - one slow run on a shared machine failing the gate, or three slow runs of five passing it;
//   - a run marked ready before the app had drawn anything taken as a time (a deferred variant "passed" so);
//   - a summary on the pull request that calls a failed gate a pass, or leaves out the run that failed it;
//   - 4x on every runner (a fast runner measured a faster phone: the same page read 3.31 s there and 3.53 s on a
//     slow one), the ratio upside down, a gate that measures but slows by a fixed 4x, or a machine too slow to be the
//     phone measured at under 1x and its time taken;
//   - a server that sends uncompressed text (every byte counted three times over) or compresses what is compressed
//     already, or serves a file outside the tree.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { BUDGET, REFERENCE_INDEX, THROTTLE, budgetProblems, calibratedRate, cdpConditions, firstLoadScripts, measureCalibrated, median, summaryMarkdown } from "../../qa/perf-budget.mjs";
import { resolveRequest, respond } from "../../qa/perf-server.mjs";

test("the line is Lighthouse's slow 4G as DevTools applies it, with a 4x slower CPU, and the budgets are the task's", () => {
  // lighthouse core/config/constants.js: mobileSlow4G { rttMs: 150, throughputKbps: 1.6 * 1024, uploadThroughputKbps: 750 },
  // DEVTOOLS_RTT_ADJUSTMENT_FACTOR 3.75, DEVTOOLS_THROUGHPUT_ADJUSTMENT_FACTOR 0.9, cpuSlowdownMultiplier 4
  const lighthouse = { requestLatencyMs: 150 * 3.75, downloadThroughputKbps: 1.6 * 1024 * 0.9, uploadThroughputKbps: 750 * 0.9, cpuSlowdownMultiplier: 4 };
  assert.deepEqual(Object.keys(THROTTLE).sort(), Object.keys(lighthouse).sort());
  for (const [k, v] of Object.entries(lighthouse)) assert.ok(Math.abs(THROTTLE[k] - v) < 1e-9, `${k}: ${THROTTLE[k]} against Lighthouse's ${v}`);
  // 3.5 s is the task's: 3.7 s held from 2026-12-07, when group 3's features landed, until the lazy dialogs (qa/perf-budget.mjs BUDGET).
  assert.deepEqual({ ...BUDGET }, { readyMs: 3500, firstLoadJsBytes: 600 * 1024 });
  // DevTools takes bytes per second; Lighthouse floors kbps * 1024 / 8
  assert.deepEqual(cdpConditions(), { offline: false, latency: 562.5, downloadThroughput: 188743, uploadThroughput: 86400 });
});

test("the phone's CPU on any runner: Lighthouse's 4x on its reference host, proportionally more on a faster one", () => {
  // Lighthouse docs/throttling.md: 4x for a "high-end desktop" host, benchmarkIndex 1500-2000; this file's index is
  // Lighthouse's times ten (core/lib/page-functions.js divides both counts by 10): the bracket's middle, 1750, is 17 500
  assert.equal(REFERENCE_INDEX, 17500);
  assert.equal(calibratedRate(17500), 4, "the reference host: Lighthouse's own 4x");
  assert.equal(calibratedRate(35000), 8, "a runner twice as fast is slowed twice as much: the same phone");
  assert.equal(calibratedRate(8750), 2);
  // main 7423448d's two runs: 18967 (ready 3526 ms at 4x) and 35344 (3351 ms at 4x)
  assert.equal(calibratedRate(18967), 4.34);
  assert.equal(calibratedRate(35344), 8.08);
  assert.equal(calibratedRate(4375), 1, "a machine exactly four times slower than the reference is the phone unslowed");
  assert.equal(calibratedRate(4000), null, "slower than that it cannot be slowed to the phone");
  for (const bad of [0, NaN, null, undefined, -5]) assert.equal(calibratedRate(bad), null, String(bad));
  const run = { readyMs: 3200, drawnAtReady: 60, firstLoadJsBytes: 300 * 1024 };
  assert.deepEqual(budgetProblems([run], BUDGET, { index: 4000, rate: null }), ["this machine's CPU index (4000) cannot be slowed to the phone: no run was measured"]);
  assert.deepEqual(budgetProblems([run], BUDGET, { index: 35000, rate: 8 }), [], "control: a calibrated machine is judged on its runs");
});

test("the gate slows the warm-up and every run by the machine's own calibration, and keeps the index before and after", async () => {
  const seen = [];
  const indexes = [{ index: 35000, samples: [34000, 35000, 36000] }, { index: 33000, samples: [33000] }];
  const use = {
    machineIndex: async () => indexes.shift(),
    measureOnce: async (browser, url, o) => {
      seen.push(o.throttle);
      return { readyMs: 3300, drawnAtReady: 60, firstLoadJsBytes: 300 * 1024 };
    }
  };
  const got = await measureCalibrated({}, "https://h/", 3, null, use);
  assert.equal(seen.length, 4, "a warm-up and three runs");
  for (const t of seen) assert.deepEqual(t, { ...THROTTLE, cpuSlowdownMultiplier: 8 });
  assert.equal(got.measured.length, 3);
  assert.deepEqual(got.cpu, { index: 35000, samples: [34000, 35000, 36000], rate: 8, given: false, reference: 17500, after: 33000 });
  // A slowdown given on the command line (a diagnostic) is used as given, and said so
  seen.length = 0;
  indexes.push({ index: 35000, samples: [35000] }, { index: 35000, samples: [35000] });
  const four = await measureCalibrated({}, "https://h/", 1, 4, use);
  assert.ok(seen.every((t) => t.cpuSlowdownMultiplier === 4) && seen.length === 2);
  assert.equal(four.cpu.given, true);
  // A machine too slow to be the phone measures nothing, so its time cannot pass the gate
  seen.length = 0;
  indexes.push({ index: 3000, samples: [3000] });
  const slow = await measureCalibrated({}, "https://h/", 3, null, use);
  assert.deepEqual([seen.length, slow.measured.length, slow.cpu.rate], [0, 0, null]);
});

test("the median: the middle run, the mean of the middle two, and runs that never finished left out", () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([NaN, 2, 4]), 3);
  assert.ok(Number.isNaN(median([])));
});

test("first-load JS: every script asked for before ready, finished or not; nothing asked for after, nothing that is not a script", () => {
  const e = (name, startTime, responseEnd, encodedBodySize, initiatorType = "link") => ({ name: `https://h/${name}`, startTime, responseEnd, encodedBodySize, initiatorType });
  const entries = [
    e("js/boot-head.js?v=1", 10, 900, 4000, "script"),
    // still arriving at ready: it shared the line all the same
    e("js/bundles/core.js?v=2", 20, 3400, 290000),
    e("css/bundles/app.css?v=3", 15, 1500, 29000),
    e("lib/thing", 30, 800, 1000, "script"),
    e("js/bundles/practice.js?v=4", 3300, 5200, 260000, "script")
  ];
  const r = firstLoadScripts(entries, 3240);
  assert.equal(r.bytes, 4000 + 290000 + 1000);
  assert.deepEqual(r.names.map((n) => n.replace("https://h/", "")), ["js/boot-head.js?v=1", "js/bundles/core.js?v=2", "lib/thing"]);
});

test("the gate: the median within the time, every run within the bytes, every run ready and drawn", () => {
  const run = (readyMs, over = {}) => ({ readyMs, drawnAtReady: 60, firstLoadJsBytes: 300 * 1024, ...over });
  assert.deepEqual(budgetProblems([3200, 3300, 3250, 3400, 3100].map((t) => run(t))), [], "control: within budget");
  assert.deepEqual(budgetProblems([3200, 3300, 9000, 3400, 3100].map((t) => run(t))), [], "one slow run of five does not fail it");
  assert.deepEqual(budgetProblems([3300, 3500, 3600, 3500, 3100].map((t) => run(t))), [], "control: a median at the budget passes");
  assert.deepEqual(budgetProblems([3501, 3501, 3501].map((t) => run(t))), ["ready took 3501 ms (median of 3); the budget is 3500 ms"], "a millisecond over fails");
  assert.deepEqual(budgetProblems([3200, 3600, 3700, 3800, 3100].map((t) => run(t))), ["ready took 3600 ms (median of 5); the budget is 3500 ms"]);
  assert.deepEqual(budgetProblems([run(3200), run(3300, { firstLoadJsBytes: 601 * 1024 }), run(3250)]), ["run 2 downloaded 601.0 KB of JavaScript before ready; the budget is 600.0 KB"]);
  assert.deepEqual(budgetProblems([run(3200), run(NaN, { error: "timeout" }), run(3250)]), ["run 2 never reached ready (timeout)"]);
  assert.deepEqual(budgetProblems([run(3050, { drawnAtReady: 0 }), run(3200), run(3250)]), ["run 1 was marked ready before the app had drawn the catalog: the time measures nothing"]);
  assert.deepEqual(budgetProblems([]), ["no run was measured"]);
});

function siteTree() {
  const root = mkdtempSync(path.join(tmpdir(), "vt-perf-"));
  mkdirSync(path.join(root, "js"));
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>t</title>".repeat(20));
  writeFileSync(path.join(root, "js/a.js"), "window.a = 1;\n".repeat(50));
  writeFileSync(path.join(root, "p.png"), Buffer.from([137, 80, 78, 71, 1, 2, 3]));
  writeFileSync(path.join(tmpdir(), "vt-perf-outside.txt"), "outside");
  return root;
}

test("the server serves the tree as Pages does: a folder's index.html, gzip for text only, ten minutes' cache, nothing outside", () => {
  const root = siteTree();
  assert.equal(resolveRequest(root, "/"), path.join(root, "index.html"));
  assert.equal(resolveRequest(root, "/js/a.js?v=1"), path.join(root, "js/a.js"));
  // The URL parser folds ../ and %2e%2e away; an encoded slash it keeps, and decoded it climbs
  for (const escape of ["/../vt-perf-outside.txt", "/%2e%2e/vt-perf-outside.txt", "/js/../../vt-perf-outside.txt", "/%2F..%2Fvt-perf-outside.txt"]) assert.equal(resolveRequest(root, escape), null, escape);
  assert.equal(resolveRequest(root, "/nope.js"), null);

  const js = respond(root, "/js/a.js?v=1", "gzip, deflate, br");
  assert.equal(js.status, 200);
  assert.deepEqual([js.headers["content-encoding"], js.headers["content-type"], js.headers["cache-control"]], ["gzip", "text/javascript; charset=utf-8", "max-age=600"]);
  assert.equal(gunzipSync(js.body).toString(), "window.a = 1;\n".repeat(50));
  assert.ok(js.body.length < 200, "compressed");
  assert.equal(respond(root, "/js/a.js", "").headers["content-encoding"], undefined, "not when the browser does not ask");
  assert.equal(respond(root, "/p.png", "gzip").headers["content-encoding"], undefined, "not what is compressed already");
  assert.equal(respond(root, "/missing.css", "gzip").status, 404);
});

test("the job summary: the verdict, the median and the largest run against the budget, every run, and why it failed", () => {
  const run = (readyMs, over = {}) => ({ readyMs, fcpMs: 1700, lcpMs: 1700, dclMs: readyMs, drawnAtReady: 60, firstLoadJsBytes: 300 * 1024, ...over });
  const cpu = { index: 24000, samples: [23500, 24000, 24400], rate: 5.49, given: false, reference: 17500, after: 23800 };
  const report = (runs) => ({ throttle: THROTTLE, budget: BUDGET, cpu, cpuIndex: 24000, medianReadyMs: median(runs.map((r) => r.readyMs)), runs, problems: budgetProblems(runs) });
  const pass = summaryMarkdown(report([run(3200), run(3300, { firstLoadJsBytes: 310 * 1024 }), run(3250)]));
  assert.match(pass, /^### First load on slow 4G and Lighthouse's phone CPU: PASS$/m);
  assert.match(pass, /^CPU: this machine's index, unthrottled, is 24000 \(samples 23500, 24000, 24400; 23800 after the runs\), slowed 5\.49x: 4x on Lighthouse's reference host, index 17500\.$/m);
  assert.match(pass, /^\| app ready \(median of 3\) \| 3250 ms \| 3500 ms \|$/m);
  assert.match(pass, /^\| first-load JavaScript, gzip \(largest run\) \| 310\.0 KB \| 600\.0 KB \|$/m);
  assert.equal(pass.match(/^\| [123] \|/gm).length, 3, "a row for every run");
  assert.doesNotMatch(pass, /^- /m, "control: no problem listed when there is none");
  const lost = summaryMarkdown(report([run(3200), run(NaN, { error: "timeout", firstLoadJsBytes: 0, fcpMs: null }), run(3900), run(3800)]));
  assert.match(lost, /: FAIL$/m);
  assert.match(lost, /^\| 2 \| - \| - \| 1700 ms \| - \| never ready: timeout \|$/m);
  assert.match(lost, /^\| app ready \(median of 3\) \| 3800 ms \|/m, "the median of the runs that finished, said so");
  assert.match(lost, /^- run 2 never reached ready \(timeout\)$/m);
  const slow = summaryMarkdown(report([run(3800), run(3900), run(3100)]));
  assert.match(slow, /: FAIL$/m);
  assert.match(slow, /^- ready took 3800 ms \(median of 3\); the budget is 3500 ms$/m);
});
