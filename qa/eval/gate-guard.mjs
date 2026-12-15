#!/usr/bin/env node
/**
 * A pull request may change the pitch detector or the numbers it is gated
 * against, not both (docs/eval/NOISE-BENCHMARK-PLAN.md, "Gate integrity").
 * The benchmark's gate reads the committed reports from the base branch; a
 * PR that also rewrites those reports, the arms' criteria or the gate's
 * tolerances could move the bar it is judged by. An intended change lands
 * in two PRs: the detector, gated against the old report; then the
 * re-measured report with its reason.
 *
 *   node qa/eval/gate-guard.mjs --base origin/main     # exit 1 when a PR touches both
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** What the detector is: the files whose behaviour the gate measures. */
export const DETECTOR_FILES = ["js/pitch-visualizer.js", "js/practice-engine.js", "js/practice-modes.js"];
/** What the gate is: the committed numbers, the arms' criteria, and the tolerances. */
export const GATE_FILES = ["docs/eval/pitch-benchmark-vocadito.json", "docs/eval/noise-benchmark.json", "docs/eval/noise-arms.v1.json", "qa/eval/pitch-metrics.mjs", "qa/eval/corpus/folds.v1.json"];

/** One line per reason a change set is refused; empty when it may go on. */
export function guardBreaches(changed) {
  const norm = changed.map((f) => f.replace(/\\/g, "/").replace(/^\.\//, ""));
  const det = norm.filter((f) => DETECTOR_FILES.includes(f));
  const gate = norm.filter((f) => GATE_FILES.includes(f));
  if (!det.length || !gate.length) return [];
  return [`this change edits the detector (${det.join(", ")}) and the gate it is judged by (${gate.join(", ")}): split it into a detector PR gated against the base branch's report, then a re-measurement PR with its reason`];
}

/** Files changed between the merge base of `base` and HEAD. */
export function changedFiles(base, cwd = process.cwd()) {
  return execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd, encoding: "utf8" }).split("\n").filter(Boolean);
}

function main() {
  const i = process.argv.indexOf("--base");
  const base = i > 0 ? process.argv[i + 1] : "origin/main";
  const breaches = guardBreaches(changedFiles(base));
  for (const b of breaches) console.error(`GATE GUARD: ${b}`);
  if (!breaches.length) console.log("GATE GUARD: the detector and its gate are not changed together");
  process.exit(breaches.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
