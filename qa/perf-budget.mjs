/**
 * First-load budget: how long a cold visit on a slow phone line waits for the
 * app, and how much JavaScript it downloads before it can use it.
 *
 *   node qa/perf-budget.mjs                 # 5 measured cold loads (+1 warm-up), the gate
 *   node qa/perf-budget.mjs --runs 9        # more runs
 *   node qa/perf-budget.mjs --json out.json # also write the report
 *
 * WHAT IS MEASURED. "Ready" is the moment <html> gets the class vt-boot-ready
 * (js/boot-ready.js, or js/boot-head.js on window load): the app has drawn the
 * page and wired its buttons, which is when the busy state and the hold on the
 * page end. It is read inside the page by a MutationObserver installed before
 * any of the page's scripts (an init script), on the page's own clock, so the
 * time the test runner takes to ask does not count, and only if the app had
 * drawn the catalog by then (a ready marked early would time nothing: under
 * <script defer> js/boot-ready.js let go 0.2 s before the app had run, and
 * that variant "passed" at 3.05 s). First-load JS is the
 * compressed body (encodedBodySize: the gzip bytes, what a visitor receives)
 * of every script requested before that moment, whether or not it had
 * finished: a script still downloading at "ready" competed for the same line.
 *
 * THE LINE AND THE PHONE. Lighthouse's mobile "slow 4G" profile, in the values
 * Lighthouse itself applies when it throttles through the DevTools protocol
 * (lighthouse core/config/constants.js: rttMs 150 x DEVTOOLS_RTT_ADJUSTMENT_FACTOR
 * 3.75 = 562.5 ms per request, 1.6 Mbps x DEVTOOLS_THROUGHPUT_ADJUSTMENT_FACTOR
 * 0.9 = 1474.56 Kbps down, 750 x 0.9 = 675 Kbps up), and a 4x CPU slowdown,
 * on Lighthouse's emulated phone (412 x 823 CSS px). Applied throttling is
 * per request: it has no TCP slow start and no packet loss, so it is a
 * repeatable line, not a field measurement.
 *
 * THE PHONE'S CPU, ON ANY RUNNER. A CPU slowdown is relative to the machine
 * it runs on: 4x of a fast runner is a faster phone than 4x of a slow one.
 * Lighthouse sets 4x for a host in its "high-end desktop" bracket and says to
 * calibrate the multiplier to the host's benchmark index anywhere else
 * (docs/throttling.md, "Calibrating multipliers"). So the gate measures this
 * machine's index first and slows it by 4 x index / REFERENCE_INDEX: the
 * same phone on every runner. With 4x everywhere, the same page read 3.31 s
 * on a fast runner and 3.53 s on a slow one, and only the slow one, inside
 * Lighthouse's bracket, measured Lighthouse's phone
 * (docs/issues/nightly-flakes-2026-12.md, section 32).
 *
 * THE SERVER. HTTP/2 with gzip, as GitHub Pages serves (qa/perf-server.mjs).
 *
 * THE STATISTIC. The median of the measured runs must be under the time
 * budget (one slow run on a shared CI machine does not fail the build; three
 * of five do), and every run must stay under the byte budget, which does not
 * vary between runs. A run that never reaches ready fails the gate by itself,
 * and so does a machine too slow to be the phone at all (a slowdown under 1).
 *
 * What it does not prove: a real phone's radio, a real Android CPU (4x on a CI
 * core is a model of one), Safari, or a warm cache. The byte budget is exact;
 * the time budget is a model with a known margin of error, recorded per run.
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPerfServer } from "./perf-server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Lighthouse "slow 4G" as applied through DevTools (constants.js throttling.mobileSlow4G), and its CPU slowdown. */
export const THROTTLE = Object.freeze({
  requestLatencyMs: 562.5,
  downloadThroughputKbps: 1474.56,
  uploadThroughputKbps: 675,
  cpuSlowdownMultiplier: 4
});

/**
 * The host Lighthouse's 4x is set for, as this file's CPU index: its throttling docs give 4x for a "high-end
 * desktop" host, benchmarkIndex 1500 to 2000, and this file's index is Lighthouse's times ten (Lighthouse's
 * core/lib/page-functions.js divides both of its counts by 10). The middle of the bracket.
 */
export const REFERENCE_INDEX = 17500;

/**
 * The CPU slowdown that makes a machine of CPU index `index` Lighthouse's phone: `t`'s 4x on the reference host,
 * proportionally more on a faster one and less on a slower one. Null for no index, or for a machine too slow to
 * slow down at all (under 1x it would have to run faster than it can).
 */
export function calibratedRate(index, t = THROTTLE, ref = REFERENCE_INDEX) {
  if (!(index > 0)) return null;
  const rate = (t.cpuSlowdownMultiplier * index) / ref;
  return rate >= 1 ? Math.round(rate * 100) / 100 : null;
}

/**
 * The budgets the gate holds. The task asked for first-load JS <= 600 KB gzip and ready within 3.5 s; the bundles
 * alone met it (3.25 s). With the voice finder, the lesson modes and the payment PRs merged in (group 3, 2026-12-07),
 * the same page is ready at 3.60 s, and Pablo chose to land it with the time budget at 3.7 s rather than hold a first
 * load 60 % faster than main's, while what no first visit needs left the first load. It has (2026-12-14): the voice
 * finder's dialog went to the exercise runtime, the report dialog to a bundle of its own, and the Spanish guides'
 * steps and tips to the runtime (48 KB of gzip), and the budget is the task's 3.5 s again (docs/71, "The budget").
 */
export const BUDGET = Object.freeze({
  readyMs: 3500,
  firstLoadJsBytes: 600 * 1024
});

/** Lighthouse's emulated phone (moto g power): its CSS viewport and pixel ratio. */
export const PHONE = Object.freeze({ width: 412, height: 823, deviceScaleFactor: 1.75 });

/**
 * The parameters of Network.emulateNetworkConditions for a throttle: DevTools
 * takes bytes per second where Lighthouse speaks Kbps, and Lighthouse floors
 * them the same way (Math.floor(kbps * 1024 / 8)).
 */
export function cdpConditions(t = THROTTLE) {
  return {
    offline: false,
    latency: t.requestLatencyMs,
    downloadThroughput: Math.floor((t.downloadThroughputKbps * 1024) / 8),
    uploadThroughput: Math.floor((t.uploadThroughputKbps * 1024) / 8)
  };
}

/** The median of a list of numbers (the mean of the middle two for an even count); NaN for none. */
export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return NaN;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Whether a resource timing entry is a script: by what asked for it, or by its path. */
export function isScript(entry) {
  if (entry.initiatorType === "script") return true;
  try {
    return /\.m?js$/i.test(new URL(entry.name).pathname);
  } catch {
    return false;
  }
}

/**
 * The scripts a load asked for before `readyAt`, and their compressed bytes.
 * Requested before ready counts, finished or not: a download still running
 * then took a share of the same line. One asked for after ready (the
 * practice runtime fetched in the background) is not first-load JS.
 */
export function firstLoadScripts(entries, readyAt) {
  const scripts = entries.filter((e) => isScript(e) && e.startTime < readyAt);
  return { bytes: scripts.reduce((sum, e) => sum + (e.encodedBodySize || 0), 0), names: scripts.map((e) => e.name) };
}

/**
 * What is wrong with a set of runs against a budget: a run that never got
 * ready, a median over the time budget, a run over the byte budget, or no
 * runs at all. Empty when the gate passes.
 */
export function budgetProblems(runs, budget = BUDGET, cpu = null) {
  if (cpu && !(cpu.rate >= 1)) return [`this machine's CPU index (${cpu.index}) cannot be slowed to the phone: no run was measured`];
  if (!runs.length) return ["no run was measured"];
  const problems = [];
  runs.forEach((r, i) => {
    if (!Number.isFinite(r.readyMs)) problems.push(`run ${i + 1} never reached ready (${r.error || "no vt-boot-ready"})`);
    else if (!(r.drawnAtReady > 0)) problems.push(`run ${i + 1} was marked ready before the app had drawn the catalog: the time measures nothing`);
    if (r.firstLoadJsBytes > budget.firstLoadJsBytes) {
      problems.push(`run ${i + 1} downloaded ${kb(r.firstLoadJsBytes)} of JavaScript before ready; the budget is ${kb(budget.firstLoadJsBytes)}`);
    }
  });
  const mid = median(runs.map((r) => r.readyMs));
  if (runs.every((r) => Number.isFinite(r.readyMs)) && !(mid <= budget.readyMs)) {
    problems.push(`ready took ${Math.round(mid)} ms (median of ${runs.length}); the budget is ${budget.readyMs} ms`);
  }
  return problems;
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

/**
 * Runs before the page's own scripts: it notes, on the page's clock, the
 * moment <html> first carries vt-boot-ready, and keeps the largest
 * contentful paint seen until then.
 */
function probe() {
  const perf = (window.__vtPerf = { ready: null, lcp: null, drawn: null });
  const check = () => {
    const html = document.documentElement;
    if (perf.ready !== null || !html || !html.classList.contains("vt-boot-ready")) return;
    perf.ready = performance.now();
    // What the app had drawn by then: a ready marked before the app ran (a
    // deferred bundle sees readyState "interactive" and js/boot-ready.js let
    // go at once, 0.2 s before the app had drawn a thing) is not ready
    const list = document.getElementById("exercise-list");
    perf.drawn = list ? list.children.length : 0;
  };
  // An init script can run before the parser has made <html>: watch the
  // document until it has one, then only <html>'s class (watching every
  // element's would add work to the very main thread being timed)
  const watchHtml = () => new MutationObserver(check).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  if (document.documentElement) watchHtml();
  else {
    new MutationObserver((_, self) => {
      if (!document.documentElement) return;
      self.disconnect();
      watchHtml();
      check();
    }).observe(document, { childList: true });
  }
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (perf.ready === null) perf.lcp = e.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {
    /* no LCP in this engine: reported as null */
  }
}

/**
 * How fast this machine's CPU is, unthrottled, in the manner of Lighthouse's
 * benchmark index (page-functions computeBenchmarkIndex: string building, which
 * collects garbage, and array copying, which does not, each for half a
 * second). The slowdown is relative to the machine it runs on, so the gate
 * sets it from this index (calibratedRate): the report keeps the index, its
 * samples and the slowdown beside the times.
 */
function benchmarkIndex() {
  const gc = () => {
    const start = Date.now();
    let n = 0;
    while (Date.now() - start < 500) {
      let s = "";
      for (let j = 0; j < 10000; j++) s += "a";
      if (s.length === 1) throw new Error("never: keeps the loop from being optimised away");
      n++;
    }
    return Math.round(n / ((Date.now() - start) / 1000));
  };
  const noGc = () => {
    const a = [];
    const b = [];
    for (let i = 0; i < 100000; i++) a[i] = b[i] = i;
    const start = Date.now();
    let n = 0;
    while (n % 10 !== 0 || Date.now() - start < 500) {
      const [from, to] = n % 2 ? [b, a] : [a, b];
      for (let j = 0; j < from.length; j++) to[j] = from[j];
      n++;
    }
    return Math.round(n / ((Date.now() - start) / 1000));
  };
  return Math.round((gc() + noGc()) / 2);
}

/**
 * The machine's benchmark index in a blank page with nothing throttled: the median of `samples` measures (a second
 * each), so one burst of a neighbour on a shared runner does not set the phone. Returns { index, samples }.
 */
export async function machineIndex(browser, samples = 3) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const seen = [];
    for (let i = 0; i < samples; i++) seen.push(await page.evaluate(benchmarkIndex));
    return { index: median(seen), samples: seen };
  } finally {
    await context.close();
  }
}

/** One cold load: a fresh context, no cache, the line and CPU throttled. */
export async function measureOnce(browser, url, { timeoutMs = 60000, throttle = THROTTLE } = {}) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "es-US",
    viewport: { width: PHONE.width, height: PHONE.height },
    deviceScaleFactor: PHONE.deviceScaleFactor,
    isMobile: true,
    hasTouch: true
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(probe);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", cdpConditions(throttle));
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: throttle.cpuSlowdownMultiplier });
    await page.goto(url, { waitUntil: "commit" });
    await page.waitForFunction(() => window.__vtPerf && window.__vtPerf.ready !== null, null, { timeout: timeoutMs, polling: 100 });
    const seen = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const fcp = performance.getEntriesByName("first-contentful-paint")[0];
      const res = performance.getEntriesByType("resource").map((e) => ({
        name: e.name, initiatorType: e.initiatorType, startTime: e.startTime, responseEnd: e.responseEnd, encodedBodySize: e.encodedBodySize
      }));
      return { ready: window.__vtPerf.ready, drawn: window.__vtPerf.drawn, lcp: window.__vtPerf.lcp, fcp: fcp ? fcp.startTime : null, dcl: nav ? nav.domContentLoadedEventEnd : null, res };
    });
    const first = firstLoadScripts(seen.res, seen.ready);
    return {
      readyMs: Math.round(seen.ready),
      drawnAtReady: seen.drawn,
      fcpMs: seen.fcp === null ? null : Math.round(seen.fcp),
      lcpMs: seen.lcp === null ? null : Math.round(seen.lcp),
      dclMs: seen.dcl === null ? null : Math.round(seen.dcl),
      firstLoadJsBytes: first.bytes,
      firstLoadScripts: first.names.map((n) => new URL(n).pathname.replace(/^\//, ""))
    };
  } catch (e) {
    return { readyMs: NaN, firstLoadJsBytes: 0, error: String(e.message || e).split("\n")[0] };
  } finally {
    await context.close();
  }
}

function argValue(args, name, fallback) {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
}

function printRuns(runs) {
  console.log("run  ready ms  fcp ms  lcp ms  dcl ms  first-load JS");
  runs.forEach((r, i) => {
    const cells = [r.readyMs, r.fcpMs, r.lcpMs, r.dclMs].map((v) => String(Number.isFinite(v) ? v : "-").padStart(7));
    console.log(`${String(i + 1).padStart(3)}  ${cells.join(" ")}  ${kb(r.firstLoadJsBytes)}${r.error ? "  " + r.error : ""}`);
  });
}

const cell = (v, unit = " ms") => (Number.isFinite(v) ? `${v}${unit}` : "-");

/**
 * The report as the job's summary on the pull request (GitHub's step summary, Markdown): the verdict, the medians
 * against the budget, every run, the line and the machine, so a red gate is read where it is seen.
 */
export function summaryMarkdown(report) {
  const runs = report.runs || [];
  const bytes = runs.map((r) => r.firstLoadJsBytes).filter(Number.isFinite);
  const finished = runs.filter((r) => Number.isFinite(r.readyMs)).length;
  const verdict = report.problems.length ? "FAIL" : "PASS";
  const t = report.throttle;
  const cpu = report.cpu || {};
  return [
    `### First load on slow 4G and Lighthouse's phone CPU: ${verdict}`,
    "",
    "| | measured | budget |",
    "|---|---|---|",
    `| app ready (median of ${finished}) | ${cell(Math.round(report.medianReadyMs))} | ${report.budget.readyMs} ms |`,
    `| first-load JavaScript, gzip (largest run) | ${bytes.length ? kb(Math.max(...bytes)) : "-"} | ${kb(report.budget.firstLoadJsBytes)} |`,
    "",
    "| run | ready | first paint | largest paint | DOM ready | first-load JS |",
    "|---|---|---|---|---|---|",
    ...runs.map((r, i) => `| ${i + 1} | ${cell(r.readyMs)} | ${cell(r.fcpMs)} | ${cell(r.lcpMs)} | ${cell(r.dclMs)} | ${r.error ? `never ready: ${r.error}` : kb(r.firstLoadJsBytes)} |`),
    "",
    `Line: ${t.requestLatencyMs} ms latency, ${t.downloadThroughputKbps} Kbps down, ${t.uploadThroughputKbps} Kbps up (Lighthouse's slow 4G as DevTools applies it).`,
    `CPU: this machine's index, unthrottled, is ${cpu.index ?? "-"} (samples ${(cpu.samples || []).join(", ") || "-"}; ${cpu.after ?? "-"} after the runs), slowed ${cell(cpu.rate, "x")}${cpu.given ? " (given)" : ""}: ${THROTTLE.cpuSlowdownMultiplier}x on Lighthouse's reference host, index ${cpu.reference ?? "-"}.`,
    ...report.problems.map((p) => `- ${p}`),
    ""
  ].join("\n");
}

/**
 * The machine's index, the slowdown that makes it the phone (or `given`, a diagnostic: `--rate 4` measures as the
 * gate did before it was calibrated), then a warm-up and `runs` cold loads at that slowdown, then the index again.
 * `use` lets a test stand in for the browser.
 */
export async function measureCalibrated(browser, url, runs, given, use = { machineIndex, measureOnce }) {
  const { index, samples } = await use.machineIndex(browser);
  const rate = given || calibratedRate(index);
  const cpu = { index, samples, rate, given: !!given, reference: REFERENCE_INDEX, after: null };
  const measured = [];
  if (!(rate >= 1)) return { cpu, measured };
  const throttle = { ...THROTTLE, cpuSlowdownMultiplier: rate };
  await use.measureOnce(browser, url, { throttle }); // warm-up: the browser's own first start is not the page's
  for (let i = 0; i < runs; i++) measured.push(await use.measureOnce(browser, url, { throttle }));
  cpu.after = (await use.machineIndex(browser, 1)).index;
  return { cpu, measured };
}

export async function main(args = process.argv.slice(2)) {
  const runs = Math.max(1, Number(argValue(args, "--runs", "5")) || 5);
  const out = argValue(args, "--json", null);
  const given = Number(argValue(args, "--rate", "")) || null;
  const { chromium } = await import("playwright");
  const server = await startPerfServer({ root: ROOT });
  const browser = await chromium.launch();
  let got;
  try {
    got = await measureCalibrated(browser, server.url, runs, given);
  } finally {
    await browser.close();
    await server.close();
  }
  const { cpu, measured } = got;
  printRuns(measured);
  const problems = budgetProblems(measured, BUDGET, cpu);
  const report = { throttle: THROTTLE, budget: BUDGET, phone: PHONE, cpu, cpuIndex: cpu.index, medianReadyMs: median(measured.map((r) => r.readyMs)), runs: measured, problems };
  if (out) {
    if (!existsSync(path.dirname(out))) mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  }
  const jsMax = measured.length ? kb(Math.max(...measured.map((r) => r.firstLoadJsBytes))) : "-";
  console.log(`median ready ${Math.round(report.medianReadyMs)} ms (budget ${BUDGET.readyMs}); first-load JS ${jsMax} (budget ${kb(BUDGET.firstLoadJsBytes)}); this machine's CPU index ${cpu.index} unthrottled, slowed ${cpu.rate}x${cpu.given ? " (given)" : ""} (${THROTTLE.cpuSlowdownMultiplier}x at ${REFERENCE_INDEX}); ${cpu.after} after the runs`);
  // On GitHub Actions the verdict and every run also show on the job's summary page
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(report));
  for (const p of problems) console.error(`BUDGET ${p}`);
  console.log(problems.length ? "FAIL: the first load is over budget." : "PASS: the first load is within budget.");
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
