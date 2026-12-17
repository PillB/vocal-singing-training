#!/usr/bin/env node
/**
 * Cut a Playwright project into shards of about equal *time*, from measured durations.
 *
 * Playwright's own --shard cuts by test count: on main's nightly the two macOS WebKit layout shards
 * took about 10 minutes and about 1 minute, and the first ran out of its 600 s budget on 3 of 6
 * nights (docs/issues/nightly-flakes-2026-12.md). Here each test weighs its p90 duration over the
 * measured runs, and the tests are dealt longest first to the lightest shard (LPT, Graham 1969:
 * at most 4/3 of the best possible longest shard). Each shard is written as a --test-list file.
 *
 *   node qa/flake/shards.mjs measure <suite> <report.json>...   # per-test p90 into qa/flake/timing/<suite>.json
 *   node qa/flake/shards.mjs split <suite> <k> <dir>             # the suite's tests now (qa/flake/suites.json),
 *                                                                 # dealt into <dir>/shard-1.txt .. shard-k.txt
 *   node qa/flake/shards.mjs sample <suite> <repeat> <out.json> [i/n]  # run it (part i of n) <repeat> times into a report
 *   node qa/flake/shards.mjs run <suite>                         # print the suite's playwright arguments
 *   node qa/flake/shards.mjs matrix                              # matrix=<json> for shard-timing.yml
 *
 * A test with no measurement (new since the timing) weighs the median of the measured ones, never 0,
 * so a batch of new tests is spread rather than dealt as nothing to one shard.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

/** A test's key: its project, file and title path, as a --test-list line reads them. */
export function testKey(project, file, titles) {
  return [`[${project}]`, file, ...titles].join(" › ");
}

/** Nearest-rank percentile (q in (0, 1]) of a non-empty list. */
export function percentile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
}

/** Every test in a Playwright JSON report (or --list report), with its results' durations in seconds. */
export function testsOf(report) {
  const out = [];
  const walk = (suite, file, titles) => {
    for (const spec of suite.specs || []) {
      for (const t of spec.tests || []) {
        const secs = (t.results || []).filter((r) => r.status !== "skipped").map((r) => r.duration / 1000);
        out.push({ key: testKey(t.projectName, file, [...titles, spec.title]), secs });
      }
    }
    for (const child of suite.suites || []) walk(child, file, [...titles, child.title]);
  };
  for (const file of report.suites || []) walk(file, file.file || file.title, []);
  return out;
}

/** Per-test p90 over several reports (each repeat, or each night, is one sample). */
export function measure(reports) {
  const samples = new Map();
  for (const report of reports) {
    for (const { key, secs } of testsOf(report)) {
      if (!samples.has(key)) samples.set(key, []);
      samples.get(key).push(...secs);
    }
  }
  const tests = {};
  for (const [key, secs] of [...samples].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (secs.length) tests[key] = { p90: Math.round(percentile(secs, 0.9) * 10) / 10, n: secs.length };
  }
  return tests;
}

/**
 * Deal the tests to k shards, longest first, each to the shard with the least time so far.
 * @param {string[]} keys The tests the suite has now.
 * @param {Object<string, {p90: number}>} timing Measured p90s.
 * @returns {{shards: Array<{keys: string[], secs: number}>, unmeasured: string[], fallback: number}}
 */
export function split(keys, timing, k) {
  if (!(Number.isInteger(k) && k >= 1)) throw new Error("shards: k must be a whole number >= 1");
  const known = keys.filter((key) => timing[key]).map((key) => timing[key].p90);
  const fallback = known.length ? percentile(known, 0.5) : 1;
  const unmeasured = keys.filter((key) => !timing[key]);
  const weight = (key) => Math.max(0.1, timing[key]?.p90 ?? fallback);
  const shards = Array.from({ length: k }, () => ({ keys: [], secs: 0 }));
  const order = [...new Set(keys)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  for (const key of order) {
    const lightest = shards.reduce((best, s) => (s.secs < best.secs ? s : best), shards[0]);
    lightest.keys.push(key);
    lightest.secs += weight(key);
  }
  for (const s of shards) s.secs = Math.round(s.secs * 10) / 10;
  return { shards, unmeasured, fallback };
}

/**
 * What is wrong with a timing file as a measurement of its suite; empty when nothing is. The measure job
 * runs even when a part's job failed, so its artifact can hold five of six parts' reports; a file copied
 * under another suite's name would deal that suite by another runner's times; a local run with fewer
 * runs than the suite's `repeat` passes one sample off as a p90; a report read without its durations
 * gives no p90 at all.
 * @param {string} name The suite, as qa/flake/suites.json names it.
 * @param {{suite: string, reports: number, tests: Object<string, {p90: number, n: number}>}} body
 * @param {{args: string[], repeat: number, measureParts?: number}} suite
 * @returns {string[]}
 */
export function timingProblems(name, body, suite) {
  const problems = [];
  if (body.suite !== name) problems.push(`${name}: the file is ${body.suite}'s timing`);
  const parts = suite.measureParts || 1;
  if (body.reports !== parts) problems.push(`${name}: ${body.reports} reports joined, the suite is measured in ${parts}`);
  const projects = new Set(suite.args.filter((a) => a.startsWith("--project=")).map((a) => `[${a.slice("--project=".length)}]`));
  const entries = Object.entries(body.tests || {});
  if (!entries.length) problems.push(`${name}: no test timed`);
  const foreign = entries.filter(([key]) => !projects.has(key.split(" › ")[0]));
  if (foreign.length) problems.push(`${name}: ${foreign.length} tests of a project it does not run (${foreign[0][0]})`);
  const short = entries.filter(([, t]) => !(t.n >= suite.repeat));
  if (short.length) problems.push(`${name}: ${short.length} tests timed fewer than ${suite.repeat} times (${short[0][0]}: ${short[0][1].n})`);
  // A report whose durations were not read (a renamed field) gives NaN, which JSON writes as null.
  const unread = entries.filter(([, t]) => !(Number.isFinite(t.p90) && t.p90 >= 0));
  if (unread.length) problems.push(`${name}: ${unread.length} tests with no p90 in seconds (${unread[0][0]}: ${unread[0][1].p90})`);
  return problems;
}

function timingFile(suite) {
  return path.join(here, "timing", `${suite}.json`);
}

/** The suite's tests now. The report goes to a file: anything a spec prints at load would corrupt stdout. */
function listTests(args) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "shards-")), "list.json");
  const ran = spawnSync("npx", ["playwright", "test", "--list", "--reporter=json", ...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: out }
  });
  if (ran.status !== 0 || !fs.existsSync(out)) throw new Error(`playwright --list failed: ${ran.stderr || ran.stdout}`);
  return testsOf(JSON.parse(fs.readFileSync(out, "utf8"))).map((t) => t.key);
}

/**
 * Whether a shard file makes Playwright pick exactly its tests. A title that changes between the listing
 * and the run (a date in it, say) would otherwise drop that test from every shard without a word.
 * @returns {string|null} What is wrong, or null.
 */
export function selects(args, file, keys, list = listTests) {
  const picked = new Set(list([...args, `--test-list=${file}`]));
  const missing = keys.filter((key) => !picked.has(key));
  const extra = [...picked].filter((key) => !keys.includes(key));
  if (!missing.length && !extra.length) return null;
  return `${path.basename(file)}: Playwright would skip ${missing.length} (${missing.slice(0, 3).join(" | ")}) and add ${extra.length}`;
}

/** A suite's entry in qa/flake/suites.json. */
export function suiteOf(name, file = path.join(here, "suites.json")) {
  const suite = JSON.parse(fs.readFileSync(file, "utf8")).suites[name];
  if (!suite) throw new Error(`no suite ${name} in ${path.relative(root, file)}`);
  return suite;
}

/** The matrix shard-timing.yml runs: one job per suite, on the suite's own runner. */
export function suiteMatrix(file = path.join(here, "suites.json")) {
  const { suites } = JSON.parse(fs.readFileSync(file, "utf8"));
  return Object.entries(suites).flatMap(([suite, s]) => {
    const parts = s.measureParts || 1;
    return Array.from({ length: parts }, (_, i) => ({ suite, os: s.os, browser: s.browser, repeat: s.repeat || 3, part: `${i + 1}/${parts}` }));
  });
}

/**
 * Run a suite `repeat` times on this machine, as its CI job does, into one JSON report. A suite too long
 * for one job is measured in parts (`part` = "i/n", Playwright's own --shard): any cut will do here,
 * since each part's tests are timed whole and the reports are joined before the split.
 */
function sample(name, repeat, out, part = "1/1") {
  const suite = suiteOf(name);
  const cut = part === "1/1" ? [] : [`--shard=${part}`];
  const pw = ["playwright", "test", ...suite.args, ...cut, `--workers=${suite.workers}`, "--retries=0", `--repeat-each=${repeat}`, "--reporter=json"];
  const [cmd, args] = suite.xvfb && process.platform === "linux" ? ["xvfb-run", ["-a", "npx", ...pw]] : ["npx", pw];
  const ran = spawnSync(cmd, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: out } });
  const tests = fs.existsSync(out) ? testsOf(JSON.parse(fs.readFileSync(out, "utf8"))) : [];
  const timed = new Set(tests.filter((t) => t.secs.length).map((t) => t.key)).size;
  // A failing test still has a duration (a timeout weighs its full budget): the timing stands, the
  // quality workflow is where a failure counts. No report, or no timed test, is what fails here.
  console.log(`${name} ${part}: ${timed} of ${new Set(tests.map((t) => t.key)).size} tests timed over ${repeat} runs (playwright exit ${ran.status})`);
  return timed ? 0 : 1;
}

function measureInto(name, files) {
  const reports = files.map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const tests = measure(reports);
  fs.mkdirSync(path.dirname(timingFile(name)), { recursive: true });
  const body = { suite: name, measuredAt: new Date().toISOString().slice(0, 10), reports: reports.length, tests };
  fs.writeFileSync(timingFile(name), JSON.stringify(body, null, 2) + "\n");
  console.log(`${Object.keys(tests).length} tests measured into ${path.relative(root, timingFile(name))}`);
  return 0;
}

function splitInto(name, k, dir) {
  const timing = fs.existsSync(timingFile(name)) ? JSON.parse(fs.readFileSync(timingFile(name), "utf8")).tests : {};
  const { args } = suiteOf(name);
  const result = split(listTests(args), timing, Number(k));
  fs.mkdirSync(dir, { recursive: true });
  result.shards.forEach((s, i) => fs.writeFileSync(path.join(dir, `shard-${i + 1}.txt`), s.keys.join("\n") + "\n"));
  console.log(`${name}: ${result.shards.map((s, i) => `shard ${i + 1} ${s.keys.length} tests, ${s.secs} s by p90`).join("; ")}`);
  if (result.unmeasured.length) console.log(`${result.unmeasured.length} tests not measured yet, weighed ${result.fallback} s each`);
  const wrong = result.shards.map((s, i) => selects(args, path.join(dir, `shard-${i + 1}.txt`), s.keys)).filter(Boolean);
  for (const why of wrong) console.error(why);
  return wrong.length ? 1 : 0;
}

const commands = {
  measure: (name, files) => measureInto(name, files),
  split: (name, [k, dir]) => splitInto(name, k, dir),
  sample: (name, [repeat, out, part]) => sample(name, Number(repeat) || 1, path.resolve(out || "timing-report.json"), part),
  run: (name) => (console.log(suiteOf(name).args.join(" ")), 0),
  matrix: () => (console.log(`matrix=${JSON.stringify(suiteMatrix())}`), 0)
};

function main([cmd, name, ...rest]) {
  if (commands[cmd]) return commands[cmd](name, rest);
  console.error("usage: shards.mjs measure <suite> <report.json>... | split <suite> <k> <dir> | sample <suite> <repeat> <out.json> [i/n] | run <suite> | matrix");
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
