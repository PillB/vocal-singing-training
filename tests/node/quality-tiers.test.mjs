// quality.yml's tiers, pins and time-cut shards (docs/issues/nightly-flakes-2026-12.md, sections 5 to 8).
//
// - A draft PR runs the cheap tier; ready_for_review runs every job family. ci-completion runs on a draft
//   and is red there: a skipped required check reads as success, and the draft run's verdict would stand on
//   the commit until the ready run's ci-completion exists.
// - A push to main and the night have their own concurrency groups, so a merge does not cancel the night.
// - Every runner is a pinned image and every setup-node reads .nvmrc, which meets package.json's engines.
// - Each time-cut suite writes exactly as many --test-list files as its matrix has shards, and the run reads
//   the shard's own file: a split into fewer files than jobs leaves a job with no list, one into more leaves
//   tests that no job runs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DRAFT_JOBS, REQUIRED_JOBS } from "../../qa/ci-completion.mjs";

const at = (rel) => new URL(`../../${rel}`, import.meta.url);
const read = (rel) => fs.readFileSync(at(rel), "utf8");
const quality = read(".github/workflows/quality.yml");
const workflows = Object.fromEntries(fs.readdirSync(at(".github/workflows")).filter((f) => /\.ya?ml$/.test(f)).map((f) => [f, read(`.github/workflows/${f}`)]));
const suites = JSON.parse(read("qa/flake/suites.json")).suites;

export const DRAFT_IF = "if: github.event.pull_request.draft != true";
export const SWEEP_SMOKE_IF = "if: github.event_name == 'pull_request' && github.event.pull_request.draft != true";
/** The suites quality.yml cuts by time, and the job that runs each. */
export const CUT = { "webkit-layout": "safari-layout", chromium: "browser" };

/** One top-level job's text, header and steps. */
function jobText(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  if (start < 0) return "";
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const jobIfs = (job) => (job.split(/\n {4}steps:/)[0].match(/^ {4}if: .*$/gm) || []).map((l) => l.trim());

export function tierProblems(yaml) {
  const problems = [];
  const types = yaml.match(/\n {2}pull_request:\n {4}types: \[([^\]]*)\]/)?.[1].split(/,\s*/) || [];
  for (const t of ["opened", "synchronize", "reopened", "ready_for_review"]) if (!types.includes(t)) problems.push(`pull_request: no ${t}`);
  if (!/\n {2}group: quality-\$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name \}\}-/.test(yaml)) problems.push("concurrency: a push to main shares the night's group");
  for (const name of REQUIRED_JOBS) {
    const ifs = jobIfs(jobText(yaml, name));
    const want = DRAFT_JOBS.includes(name) ? [] : [name === "sweep-smoke" ? SWEEP_SMOKE_IF : DRAFT_IF];
    if (JSON.stringify(ifs) !== JSON.stringify(want)) problems.push(`${name}: ${ifs.join(" ") || "no condition"}`);
  }
  const gate = jobText(yaml, "ci-completion");
  if (jobIfs(gate).some((l) => l.includes("draft"))) problems.push("ci-completion: skipped on a draft");
  if (!gate.includes("          DRAFT: ${{ github.event.pull_request.draft }}\n")) problems.push("ci-completion: not told it judges a draft");
  return problems;
}

export function pinProblems(files) {
  const problems = [];
  for (const [file, yaml] of Object.entries(files)) {
    for (const [, runner] of yaml.matchAll(/^\s+runs-on: (.+)$/gm)) {
      if (runner !== "${{ matrix.os }}" && !/^(?:ubuntu-\d\d\.\d\d|macos-\d+)$/.test(runner)) problems.push(`${file}: runs-on ${runner}`);
    }
    for (const [, how] of yaml.matchAll(/uses: actions\/setup-node@[0-9a-f]{40} # v4[.0-9]*\n {8}with:\n {10}(node-version[\w-]*: .+)/g)) {
      if (how !== "node-version-file: .nvmrc") problems.push(`${file}: ${how}`);
    }
    if (/^\s+node-version: /m.test(yaml)) problems.push(`${file}: a Node version written in the workflow`);
  }
  return problems;
}

export function nodeProblems(nvmrc, engines) {
  const v = nvmrc.trim();
  const range = engines.match(/^>=(\d+\.\d+\.\d+) <(\d+)$/);
  if (!/^\d+\.\d+\.\d+$/.test(v)) return [`.nvmrc: ${v} is not an exact version`];
  if (!range) return [`engines: ${engines} is not ">=x.y.z <major"`];
  const problems = [];
  if (v !== range[1]) problems.push(`.nvmrc ${v} is not engines' floor ${range[1]}`);
  if (Number(v.split(".")[0]) >= Number(range[2])) problems.push(`.nvmrc ${v} is past engines' ceiling ${range[2]}`);
  return problems;
}

/** A time-cut job's shard count, its steps, and which of them cuts the lists and which runs one. */
function cutJob(yaml, suite, name) {
  const job = jobText(yaml, name);
  const k = (job.match(/\n {8}shard: \[([^\]]*)\]/)?.[1].split(",") || []).length;
  const steps = job.split("\n      - ");
  const cutLine = new RegExp(`\\n {8}run: node qa/flake/shards\\.mjs split ${suite} ${k} shards(?:\\n|$)`);
  return { job, k, steps, cut: steps.findIndex((s) => cutLine.test(s)), run: steps.findIndex((s) => s.includes("--test-list=shards/shard-${{ matrix.shard }}.txt")) };
}

function cutProblems(suite, name, { job, k, cut, run }) {
  const problems = [];
  if (cut < 0) problems.push(`${name}: no split of ${suite} into its ${k} shards`);
  if (run < 0) problems.push(`${name}: the run does not read its shard's list`);
  if (cut >= 0 && run >= 0 && cut > run) problems.push(`${name}: the list is cut after the run`);
  if (/--shard=/.test(job)) problems.push(`${name}: still cut by count`);
  return problems;
}

/** suites.json must describe the job as it runs: the timing is measured with the same shards, arguments and workers. */
function planProblems(suite, name, s, { k, steps, run }) {
  if (!s || s.shards !== k) return [`${suite}: suites.json says ${s?.shards} shards, the job runs ${k}`];
  if (run < 0) return [];
  return [...s.args, `--workers=${s.workers}`].filter((arg) => !steps[run].includes(arg)).map((arg) => `${name}: the run lacks ${arg}, which the timing was measured with`);
}

export function shardProblems(yaml, suiteMap) {
  return Object.entries(CUT).flatMap(([suite, name]) => {
    const found = cutJob(yaml, suite, name);
    return [...cutProblems(suite, name, found), ...planProblems(suite, name, suiteMap[suite], found)];
  });
}

test("a draft runs the cheap tier, ready_for_review the rest, and ci-completion judges both", () => {
  assert.deepEqual(tierProblems(quality), []);
  assert.deepEqual(DRAFT_JOBS.filter((j) => !REQUIRED_JOBS.includes(j)), [], "the draft tier is required jobs");
  assert.deepEqual(tierProblems(quality.replace(", ready_for_review]", "]")), ["pull_request: no ready_for_review"], "marking ready would run nothing");
  assert.deepEqual(tierProblems(quality.replace("-${{ github.event_name }}-${{ github.ref }}", "-${{ github.ref }}")), ["concurrency: a push to main shares the night's group"]);
  const mutation = jobText(quality, "mutation");
  assert.deepEqual(tierProblems(quality.replace(mutation, mutation.replace(`    ${DRAFT_IF}\n`, ""))), ["mutation: no condition"], "a draft runs the mutation matrix");
  const contracts = jobText(quality, "contracts");
  assert.deepEqual(tierProblems(quality.replace(contracts, contracts.replace("    runs-on:", `    ${DRAFT_IF}\n    runs-on:`))), [`contracts: ${DRAFT_IF}`], "a draft runs no check at all");
  assert.deepEqual(tierProblems(quality.replace(SWEEP_SMOKE_IF, "if: github.event_name == 'pull_request'")), ["sweep-smoke: if: github.event_name == 'pull_request'"]);
  assert.deepEqual(tierProblems(quality.replace("!cancelled() && github.event_name == 'pull_request' }}", "!cancelled() && github.event_name == 'pull_request' && github.event.pull_request.draft != true }}")), ["ci-completion: skipped on a draft"]);
});

test("ci-completion is red on a draft and says why; a ready PR's verdict is unchanged", () => {
  const script = fileURLToPath(at("qa/ci-completion.mjs"));
  const needs = Object.fromEntries(REQUIRED_JOBS.map((j) => [j, { result: DRAFT_JOBS.includes(j) ? "success" : "skipped" }]));
  const run = (draft, n = needs) => spawnSync(process.execPath, [script], { env: { ...process.env, NEEDS_JSON: JSON.stringify(n), DRAFT: draft }, encoding: "utf8" });
  const draft = run("true");
  assert.equal(draft.status, 1);
  assert.match(draft.stderr, /draft PR, so only contracts, integration-focus, perf-budget ran\. Mark it ready for review/);
  assert.match(draft.stderr, /mutation: skipped/, "and still names each job that did not run");
  const ready = run("false");
  assert.equal(ready.status, 1, "control: the same skips on a ready PR are red too");
  assert.doesNotMatch(ready.stderr, /draft PR/, "control: a ready PR is not called a draft");
  const green = run("false", Object.fromEntries(REQUIRED_JOBS.map((j) => [j, { result: "success" }])));
  assert.equal(green.status, 0, green.stderr);
});

test("every runner is a pinned image and every setup-node reads .nvmrc", () => {
  assert.deepEqual(pinProblems(workflows), []);
  assert.deepEqual(pinProblems({ "q.yml": quality.replace("runs-on: macos-15", "runs-on: macos-latest") }), ["q.yml: runs-on macos-latest"]);
  assert.deepEqual(pinProblems({ "q.yml": "    runs-on: ubuntu-latest\n" }), ["q.yml: runs-on ubuntu-latest"]);
  const literal = "      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0\n        with:\n          node-version: '24'\n";
  assert.deepEqual(pinProblems({ "q.yml": literal }), ["q.yml: node-version: '24'", "q.yml: a Node version written in the workflow"]);
  assert.deepEqual(pinProblems({ "q.yml": literal.replace("node-version: '24'", "node-version-file: .nvmrc") }), [], "control");
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(nodeProblems(read(".nvmrc"), pkg.engines.node), []);
  assert.deepEqual(nodeProblems("24.22.4", ">=24.22.3 <25"), [".nvmrc 24.22.4 is not engines' floor 24.22.3"]);
  assert.deepEqual(nodeProblems("25.0.0", ">=25.0.0 <25"), [".nvmrc 25.0.0 is past engines' ceiling 25"]);
  assert.deepEqual(nodeProblems("24", ">=24.22.3 <25"), [".nvmrc: 24 is not an exact version"]);
});

test("each time-cut suite writes one list per shard job, before the run that reads it", () => {
  assert.deepEqual(shardProblems(quality, suites), []);
  const fewer = quality.replace("split chromium 6 shards", "split chromium 5 shards");
  assert.deepEqual(shardProblems(fewer, suites), ["browser: no split of chromium into its 6 shards"], "shard 6 would have no list");
  const count = quality.replace("--test-list=shards/shard-${{ matrix.shard }}.txt --global", "--shard=${{ matrix.shard }}/6 --global");
  assert.deepEqual(shardProblems(count, suites), ["browser: the run does not read its shard's list", "browser: still cut by count"]);
  assert.deepEqual(shardProblems(quality, { ...suites, chromium: { ...suites.chromium, shards: 4 } }), ["chromium: suites.json says 4 shards, the job runs 6"]);
  assert.deepEqual(shardProblems(quality.replace("--project=webkit-layout --test-list", "--project=webkit --test-list"), suites), ["safari-layout: the run lacks --project=webkit-layout, which the timing was measured with"]);
  const job = jobText(quality, "safari-layout");
  const cutStep = job.match(/ {6}- name: Cut the layout project[^\n]*\n {8}run: [^\n]*\n/)[0];
  const moved = job.replace(cutStep, "").replace("      - name: Native select regression", `${cutStep}      - name: Native select regression`);
  assert.deepEqual(shardProblems(quality.replace(job, moved), suites), ["safari-layout: the list is cut after the run"]);
});
