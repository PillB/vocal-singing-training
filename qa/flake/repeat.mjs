#!/usr/bin/env node
/**
 * Run one flaky test many times, the way the nightly runs it, and say how often it failed.
 *
 *   node qa/flake/repeat.mjs --matrix [id,id]   # the CI matrix (GITHUB_OUTPUT line), all targets or the ids given
 *   node qa/flake/repeat.mjs <id> [--repeat N]   # run one target from qa/flake/targets.json
 *
 * The verdict is red when any repeat failed, was skipped, or when fewer tests ran than
 * asked for: a grep that stopped matching runs nothing, and nothing is not a pass.
 * Traces are kept for failing repeats only (--trace retain-on-failure), under test-results/.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { formatRate, wilson } from "./wilson.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

/** The targets file, read and checked: a target with a field missing would run the wrong thing. */
export function loadTargets(file = path.join(here, "targets.json")) {
  const { targets } = JSON.parse(fs.readFileSync(file, "utf8"));
  const ids = new Set();
  for (const t of targets) {
    for (const key of ["id", "spec", "grep", "title", "project", "os"]) {
      if (typeof t[key] !== "string" || !t[key]) throw new Error(`flake target ${t.id || "?"}: "${key}" is missing`);
    }
    if (ids.has(t.id)) throw new Error(`flake target ${t.id} is listed twice`);
    if (!t.title.includes(t.grep)) throw new Error(`flake target ${t.id}: its grep does not match its title`);
    ids.add(t.id);
    if (!(Number.isInteger(t.repeat) && t.repeat >= 1)) throw new Error(`flake target ${t.id}: repeat must be a whole number >= 1`);
  }
  return targets;
}

/**
 * The test titles a spec file declares, as patterns: a title built from a template (`at ${w}×${h}`)
 * matches any text where it interpolates. Used to check a target's title against its spec.
 */
export function titlePatterns(source) {
  const out = [];
  const re = /\btest(?:\.(?:only|fixme|fail|slow))?\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const m of source.matchAll(re)) {
    const parts = m[2].split(/\$\{[^}]*\}/).map((p) => p.replace(/\\(.)/g, "$1").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    out.push(new RegExp(`^${parts.join("[\\s\\S]*")}$`));
  }
  return out;
}

/** The CI matrix: the targets asked for (all when none is), with what a job needs to run each. */
export function matrix(targets, only = "") {
  const want = only.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = want.filter((id) => !targets.some((t) => t.id === id));
  if (unknown.length) throw new Error(`no flake target ${unknown.join(", ")}`);
  return targets
    .filter((t) => !want.length || want.includes(t.id))
    .map((t) => ({
      id: t.id,
      os: t.os,
      browser: /webkit|safari/.test(t.project) ? "webkit" : "chromium",
      timeout: t.timeoutMinutes || 40
    }));
}

/**
 * Count a Playwright JSON report's results. Each repeat is its own test in the report
 * (repeatEachIndex), with one result per attempt; the config allows no retries.
 * @returns {{runs: number, passed: number, failed: number, skipped: number, failures: Array<{title: string, repeat: number, error: string}>}}
 */
export function tally(report) {
  const out = { runs: 0, passed: 0, failed: 0, skipped: 0, failures: [] };
  // A top-level suite is a file; the suites inside it are describe blocks, whose titles lead the test's own
  const walk = (suite, trail) => {
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) countTest(out, test, [...trail, spec.title].join(" › "));
    }
    for (const child of suite.suites || []) walk(child, [...trail, child.title]);
  };
  for (const file of report.suites || []) walk(file, []);
  return out;
}

/** Add one test's attempts to a tally. */
function countTest(out, test, title) {
  for (const result of test.results || []) {
    out.runs++;
    if (result.status === "passed") out.passed++;
    else if (result.status === "skipped") out.skipped++;
    else {
      out.failed++;
      const error = (result.error?.message || result.errors?.[0]?.message || result.status || "").split("\n")[0];
      out.failures.push({ title, repeat: test.repeatEachIndex ?? 0, error });
    }
  }
}

/** The verdict on a tally: green only when every asked-for repeat ran and passed. */
export function verdict(count, expectedRuns) {
  if (count.runs === 0) return { ok: false, why: "no test matched: the grep or the spec moved" };
  if (count.runs < expectedRuns) return { ok: false, why: `${count.runs} of ${expectedRuns} runs happened` };
  if (count.skipped) return { ok: false, why: `${count.skipped} runs were skipped` };
  if (count.failed) return { ok: false, why: `${count.failed} of ${count.runs} runs failed` };
  return { ok: true, why: `${count.passed} of ${count.runs} runs passed` };
}

/** Markdown for the job summary: what ran, how often it failed, and the interval on that rate. */
export function summary(target, count, result) {
  const w = wilson(count.failed, count.runs);
  const lines = [
    `### ${result.ok ? "✅" : "❌"} ${target.id}`,
    "",
    `\`${target.spec}\` -g "${target.grep}" (${target.project} on ${target.os})`,
    "",
    `- ${result.why}`,
    `- failure rate ${formatRate(count.failed, count.runs)}`
  ];
  if (w && count.failed === 0) lines.push(`- read as: the true failure rate is below ${(100 * w.high).toFixed(1)} % (95 %), not "never fails"`);
  for (const f of count.failures.slice(0, 10)) lines.push(`- repeat ${f.repeat}: ${f.error}`);
  return lines.join("\n") + "\n";
}

function run(id, repeatOverride) {
  const target = loadTargets().find((t) => t.id === id);
  if (!target) throw new Error(`no flake target ${id}`);
  const repeat = repeatOverride || target.repeat;
  const json = path.join(root, "test-results", `flake-${id}.json`);
  fs.mkdirSync(path.dirname(json), { recursive: true });
  const args = [
    "playwright", "test", ...(target.config ? ["-c", target.config] : []), target.spec, `--project=${target.project}`, "-g", target.grep,
    `--repeat-each=${repeat}`, `--workers=${target.workers || 2}`, "--retries=0",
    "--trace=retain-on-failure", "--reporter=line,json"
  ];
  const linuxWebkit = process.platform === "linux" && /webkit|safari/.test(target.project);
  const [cmd, argv] = linuxWebkit ? ["xvfb-run", ["-a", "npx", ...args]] : ["npx", args];
  const ran = spawnSync(cmd, argv, {
    cwd: root,
    stdio: ["ignore", "inherit", "inherit"],
    env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: json }
  });
  const report = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, "utf8")) : { suites: [] };
  const count = tally(report);
  // One test per target: --repeat-each N makes N runs of it
  const result = verdict(count, repeat);
  const text = summary({ ...target, repeat }, count, result);
  console.log(`\n${text}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (ran.status !== 0 && result.ok) {
    console.error(`playwright exited ${ran.status} although every counted run passed`);
    return 1;
  }
  return result.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--matrix") {
    console.log(`matrix=${JSON.stringify(matrix(loadTargets(), args[1] || ""))}`);
  } else {
    const at = args.indexOf("--repeat");
    const repeat = at >= 0 ? Number(args[at + 1]) : 0;
    process.exitCode = run(args[0], Number.isInteger(repeat) && repeat > 0 ? repeat : 0);
  }
}
