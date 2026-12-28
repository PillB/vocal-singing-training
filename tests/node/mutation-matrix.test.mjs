// Every mutation set runs in CI. The light Node sets run as one step of the contracts job, the two that take
// minutes (audio, guards) and deployment (ops) as jobs of their own in node-mutation (QA-75), and each browser set is a job of its
// own in the mutation matrix of .github/workflows/quality.yml, so that none outgrows the time a job may take.
// A set split off (as boot left regress, PR #42) and not added to a job would never run, and its mutants
// would prove nothing.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const { MUTANTS, DEFAULT_SETS } = await import("../../qa/mutate.mjs");
const workflow = fs.readFileSync(new URL("../../.github/workflows/quality.yml", import.meta.url), "utf8");

/** The browser sets the mutation job's matrix runs. */
export function matrixSets(yaml) {
  const job = yaml.slice(yaml.indexOf("\n  mutation:"));
  const list = job.match(/\n\s+set: \[([^\]]*)\]/);
  return list ? list[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/** macOS-only oracle must run on its supported OS, not the Linux matrix. */
export function dedicatedSets(yaml) {
  const job = jobText(yaml, "safari-layout");
  return /runs-on: macos-\d+\n/.test(job) && /run: bash qa\/check-safari-selector\.sh/.test(job) ? ["safari-layout"] : [];
}

/** The sets that run nowhere, and the matrix entries that name no set. */
export function unrun(sets, defaults, matrix) {
  return {
    missing: sets.filter((s) => !defaults.includes(s) && !matrix.includes(s)),
    unknown: matrix.filter((s) => !sets.includes(s))
  };
}

/** A job's list in brackets under its matrix (`set: [a, b]`). */
function listIn(job) {
  const list = job.match(/\n\s+set: \[([^\]]*)\]/);
  return list ? list[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
}

/**
 * Each run of a Node mutation job: the sets it runs and its job's limit in minutes. The contracts step's
 * `node qa/mutate.mjs` with no set named runs DEFAULT_SETS; node-mutation runs once per matrix entry.
 */
export function nodeRuns(yaml, defaults) {
  return ["contracts", "node-mutation"].flatMap((name) => {
    const job = jobText(yaml, name);
    const run = job.match(/\n\s+(?:- )?run: node qa\/mutate\.mjs([^\n]*)/);
    if (!run) return [];
    const limit = Number(job.match(/\n\s+timeout-minutes: (\d+)/)?.[1] || 0);
    const args = run[1].trim();
    if (args === "${{ matrix.set }}") return listIn(job).map((s) => ({ job: name, sets: [s], limit }));
    return [{ job: name, sets: args ? args.split(/\s+/) : [...defaults], limit }];
  });
}

test("every mutation set runs in CI: the Node sets in contracts and node-mutation, each browser set as a job of its own", () => {
  const browser = [...matrixSets(workflow), ...dedicatedSets(workflow)];
  const node = nodeRuns(workflow, DEFAULT_SETS).flatMap((r) => r.sets);
  assert.ok(browser.includes("regress") && browser.includes("boot"), `control: the matrix is read (${browser.join(", ")})`);
  assert.ok(node.includes("lint") && node.includes("audio"), `control: both Node jobs are read (${node.join(", ")})`);
  const all = [...node, ...browser];
  assert.deepEqual(unrun(Object.keys(MUTANTS), [], all), { missing: [], unknown: [] });
  assert.equal(new Set(all).size, all.length, "no set runs twice");
  assert.deepEqual([...node].sort(), [...DEFAULT_SETS].sort(), "CI's Node jobs run what node qa/mutate.mjs runs locally");
});

// Seconds per mutant in CI's contracts job, the slower of its two runs on 2026-11-25/26 (b9e30d2, job 139557670886,
// and 331e83b, job 139594679565), rounded up: each KILLED line's time less the one before it, so a set's first
// mutant carries its start. ops is timed on its own node-mutation job: 0.48 s on main's push run of 2026-11-30
// (1421c88, job 141966723254) and 0.35 s on the 2026-11-29 nightly (c204d42, job 141397761903), the slower
// rounded up. It replaced a provisional 60-second allowance that held twelve mutants at 12 of 12.5 budget minutes
// and so turned the thirteenth red without a measurement behind it.
// mpPaid (PR #54's Mercado Pago set) is timed on that branch's two contracts runs of 2026-11-26 (22d949e,
// job 139595001563, 0.93 s; 41d11d6, job 139642247558, 0.87 s).
// voicetype (the voice-type finder, docs/66) is timed on this branch's contracts run of 2026-12-07 (c2ddcb5,
// job 146693422693): 41 mutants at 1.23 s, VTY41's 30-second wait for a share that never comes included, rounded
// up. It replaced a provisional 1 s (this container's 0.48 s, doubled) that the hosted run beat.
// Any other set with no rate fails the budget below until one CI run of it is timed.
// pitchcheck (the unaided pitch check, qa/mutants/pitch-check.mjs) is provisional: 7.95 s a mutant on a local
// run of 2026-12-14 (Node 22, 28 mutants, the robustness sweeps in their own file), rounded up to 10; replace
// it with its first node-mutation job's time.
// noise: 2.7 s a mutant measured locally (33 mutants, 2026-12-14), doubled until a CI run is timed.
export const SECONDS_PER_MUTANT = { audio: 5.6, pitch: 1.2, lint: 2.2, coaching: 0.2, sets: 0.2, ledger: 0.6, mpPaid: 1, claims: 0.2, path: 0.6, curriculum: 0.2, voicetype: 1.3, guards: 4.8, ops: 0.5, lessons: 1, noise: 5.5, pitchcheck: 10 };

/** A run's expected minutes from its mutants and the measured rates, and the sets it runs that have no rate. */
export function estimate(sets, counts, rates) {
  const minutes = sets.reduce((t, s) => t + (counts[s] || 0) * (rates[s] || 0), 0) / 60;
  return { minutes, unmeasured: sets.filter((s) => !(s in rates)) };
}

const COUNTS = Object.fromEntries(Object.entries(MUTANTS).map(([s, list]) => [s, list.length]));

test("every Node mutation job is estimated at under half its time limit, so a growing set turns red here before CI cancels it", () => {
  // Half: the same ten sets took 19 minutes on three runs and 22.8 and over 23.9 on two others the same hour,
  // and checkout, install and test:core come on top. On 331e83b one step held all ten (25 minutes by this
  // estimate) and ran out.
  const runs = nodeRuns(workflow, DEFAULT_SETS);
  assert.ok(runs.some((r) => r.job === "contracts"), `control: the contracts step is read (${runs.map((r) => r.job).join(", ")})`);
  for (const r of runs) {
    const { minutes, unmeasured } = estimate(r.sets, COUNTS, SECONDS_PER_MUTANT);
    assert.deepEqual(unmeasured, [], `${r.job} runs sets with no measured rate: time one CI run and add them to SECONDS_PER_MUTANT`);
    assert.ok(r.limit > 0, `${r.job} has no timeout-minutes, so a hung mutant holds its runner six hours`);
    assert.ok(minutes <= r.limit / 2, `${r.job} (${r.sets.join(" ")}) is estimated at ${minutes.toFixed(1)} of its ${r.limit} minutes: give a set a node-mutation entry, or split it as the time limit's set was`);
  }
});

test("the budget reads the old shape as the one that ran out, and a set with no rate as unmeasured", () => {
  const old = "\n  contracts:\n    timeout-minutes: 25\n    steps:\n      - run: node qa/mutate.mjs\n  next:\n    steps: []\n";
  assert.deepEqual(nodeRuns(old, ["a", "b"]), [{ job: "contracts", sets: ["a", "b"], limit: 25 }], "a bare command runs DEFAULT_SETS");
  assert.ok(estimate(DEFAULT_SETS, COUNTS, SECONDS_PER_MUTANT).minutes > 25 / 2, "all ten sets in one 25-minute job fail");
  const split = "\n  node-mutation:\n    timeout-minutes: 20\n    strategy:\n      matrix:\n        set: [x, y]\n    steps:\n      - run: node qa/mutate.mjs ${{ matrix.set }}\n";
  assert.deepEqual(nodeRuns(split, []), [{ job: "node-mutation", sets: ["x"], limit: 20 }, { job: "node-mutation", sets: ["y"], limit: 20 }], "a matrix job is one run per entry");
  assert.deepEqual(estimate(["x"], { x: 3 }, {}), { minutes: 0, unmeasured: ["x"] });
  assert.equal(estimate(["x", "y"], { x: 60, y: 30 }, { x: 2, y: 4 }).minutes, 4, "control: two sets add up");
});

// The execution ceiling is independent of the enclosing runner deadline.
function mutationBudgets(yaml) {
  const job = jobText(yaml, "mutation");
  const outer = Number(job.match(/\n {4}timeout-minutes: (\d+)/)?.[1] || 0);
  const setup = Number(job.match(/\n {8}timeout-minutes: (\d+)\n {8}run: node qa\/ci-install-browser\.mjs chromium/)?.[1] || 0);
  const execution = Number(job.match(/\n {8}timeout-minutes: (\d+)\n {8}run: node qa\/mutate\.mjs/)?.[1] || 0);
  return { outer, setup, execution };
}
test("mutation setup, execution and cleanup have independent finite budgets", () => {
  const { outer, setup, execution } = mutationBudgets(workflow);
  assert.equal(execution, 25, "retain the test-execution ceiling");
  assert.ok(setup > 0 && setup <= 18, "bounded browser installation");
  assert.ok(outer >= setup + execution + 5 && outer <= 50, "runner leaves cleanup time");
  const missing = workflow.replace("        timeout-minutes: 25\n        run: node qa/mutate.mjs", "        run: node qa/mutate.mjs");
  assert.equal(mutationBudgets(missing).execution, 0);
});

// The class lessons' browser sets, timed on the run in which they outgrew one job (PR #67, 016fd1b, CI run
// 47840798938, job 146710412782): 73 green baselines in 21.6 minutes (17.8 s each: one per distinct command, a
// spec or one -g of it), then 45 mutants in 7.8 minutes (10.4 s each), rounded up.
export const LESSON_UI_SECONDS = { baseline: 18, mutant: 10.5 };
// PR #83, run 47952066248 / job 147099099821: 49 mutants at 21.30 s each after the green runs.
// Follow-up run 47967513201 / job 147151775716: twang measured 24.22 s/mutant. Round up to 25;
// allow 30 s per distinct baseline (versus the earlier 18 s estimate).
// These conservative planning rates are for the two shards of that measured workload; they are not new measurements.
export const LESSON_UI_SLOW_SECONDS = { baseline: 30, mutant: 25 };
// Group 8, run 49563402407 / job 152609012139: lessonsui-2 (scale, melody memory, chord hold) took 21.8 s a
// baseline and 19.9 s a mutant, and timed out with 42 of 45 judged, where the kit's rates planned it at 17.2
// minutes. Every lesson with slow-phone rows is planned at the slow rates.
const lessonRates = (set) => ["lessonsui-2", "lessonsui-3", "lessonsui-4", "lessonsui-5", "lessonsui-6", "lessonsui-7"].includes(set) ? LESSON_UI_SLOW_SECONDS : LESSON_UI_SECONDS;

/** A browser set's expected minutes: each distinct command's green baseline first, then each mutant. */
export function browserMinutes(rows, rates) {
  const commands = new Set(rows.map((r) => JSON.stringify(r.cmd))).size;
  return (commands * rates.baseline + rows.length * rates.mutant) / 60;
}

test("each class-lesson browser set is estimated at 25 or fewer of its job's 30 minutes, so a growing one turns red here before CI cancels it", () => {
  // 25: the job's checkout, install and Chromium take about a minute, and the rest is margin for a slower runner.
  const sets = Object.keys(MUTANTS).filter((s) => /^lessonsui/.test(s));
  assert.ok(sets.length >= 4, `control: the lesson sets are read (${sets.join(", ")})`);
  const limit = mutationBudgets(workflow).execution;
  assert.equal(limit, 25, "control: the mutation job's limit is read");
  for (const s of sets) {
    const minutes = browserMinutes(MUTANTS[s], lessonRates(s));
    assert.ok(minutes <= limit, `${s} is estimated at ${minutes.toFixed(1)} of its ${limit} minutes: split it by lesson file, as lessonsui was`);
  }
  // The failed PR #83 workload must not be put back into one 30-minute job: even the estimate exceeds its
  // 25-minute execution budget. The two separately budgeted sets retain their distinct baselines.
  assert.ok(browserMinutes([...MUTANTS["lessonsui-3"], ...MUTANTS["lessonsui-4"]], LESSON_UI_SLOW_SECONDS) > limit,
    "control: the old combined shard does not have enough headroom");
  // Harmony and vowel bridge shared lessonsui-3 until harmony's slow-phone rows came: together they no longer fit
  assert.ok(browserMinutes([...MUTANTS["lessonsui-3"], ...MUTANTS["lessonsui-5"]], LESSON_UI_SLOW_SECONDS) > limit,
    "control: harmony and vowel bridge in one set do not fit");
  // Scale, melody memory and chord hold shared lessonsui-2 until chord hold's slow-phone rows came: by the rates
  // lessonsui-2 is planned at, together they do not fit, as CI found (42 of 45 judged at 25 minutes).
  assert.ok(browserMinutes([...MUTANTS["lessonsui-2"], ...MUTANTS["lessonsui-6"], ...MUTANTS["lessonsui-7"]], lessonRates("lessonsui-2")) > limit,
    "control: scale, melody memory and chord hold in one set do not fit");
  // Control: the one set they were is over the limit by this estimate, as CI found (45 of 118 judged).
  assert.ok(browserMinutes(sets.flatMap((s) => MUTANTS[s]), LESSON_UI_SECONDS) > limit, "control: all the lesson rows in one set do not fit");
  assert.equal(browserMinutes([{ cmd: ["a"] }, { cmd: ["a"] }, { cmd: ["b"] }], { baseline: 60, mutant: 30 }), 3.5, "control: one baseline per distinct command");
});

// PR #83, run 47967513201: checkout (job 147151775223) took 29m35s for 67/68, including
// baselines; regress (147151775189) took 25m07s for 55/55. The first KILLED includes all baselines.
// Ownership mutants thereafter took up to 52.2 s; retry/press up to 31.8 s; rails up to 22.7 s;
// claims/export up to 25.3 s. Regress UI includes two 121–124 s tests; its other rows were cheaper.
// These are conservative planning allowances, not a claim that each baseline was measured separately.
export const SPLIT_BROWSER_SECONDS = {
  checkout: { baseline: 90, mutant: 60 },
  "checkout-retry": { baseline: 65, mutant: 35 },
  "checkout-rails": { baseline: 45, mutant: 30 },
  "checkout-claims": { baseline: 45, mutant: 30 },
  regress: { baseline: 45, mutant: 24 },
  "regress-ui": { baseline: 45, mutant: 32 }
};

test("checkout and regression mutation partitions fit the 25-minute execution budget", () => {
  const limit = mutationBudgets(workflow).execution;
  assert.equal(limit, 25);
  const minutes = {};
  for (const [set, rates] of Object.entries(SPLIT_BROWSER_SECONDS)) {
    assert.ok(MUTANTS[set]?.length, `${set} has no mutations`);
    minutes[set] = browserMinutes(MUTANTS[set], rates);
    assert.ok(minutes[set] <= limit, `${set} estimated ${minutes[set].toFixed(1)} minutes; split by measured workload`);
  }
  assert.ok(minutes.checkout + minutes["checkout-retry"] + minutes["checkout-rails"] + minutes["checkout-claims"] > limit);
  assert.ok(minutes.regress + minutes["regress-ui"] > limit);
});

test("the checkout and regression splits keep every pre-split mutant exactly once", () => {
  const range = (lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const ids = (sets) => sets.flatMap((set) => MUTANTS[set].map((m) => m.name.split(" ")[0]));
  const checkout = ids(["checkout", "checkout-retry", "checkout-rails", "checkout-claims"]);
  const regress = ids(["regress", "regress-ui"]);
  const expectedCheckout = [...range(140, 189), ...range(310, 327)].map((n) => `B${n}`);
  const expectedRegress = [
    ...range(1, 32).map((n) => `C${n}`),
    ...[1, 2, 3, 4, 5, 6, ...range(9, 21), 26, 27, 28].map((n) => `D${n}`), "R1"
  ];
  for (const [actual, expected] of [[checkout, expectedCheckout], [regress, expectedRegress]]) {
    assert.equal(new Set(actual).size, actual.length, "no duplicate mutant across partitions");
    assert.deepEqual(expected.filter((id) => !actual.includes(id)), [], "no pre-split mutant omitted");
  }
  assert.ok(ids(["checkout"]).includes("B326") && ids(["checkout"]).includes("B327"), "both logout security oracles remain in checkout");
});

/** The browser sets the harness's own usage line names, the command a developer copies to check a change locally. */
export function usageSets(source) {
  const line = source.split("\n").find((l) => /^\s*\*\s+node qa\/mutate\.mjs \S.*# browser sets/.test(l)) || "";
  return line.replace(/#.*$/, "").replace(/^\s*\*\s+node qa\/mutate\.mjs/, "").trim().split(/\s+/).filter(Boolean);
}

test("the harness's usage line names every browser set CI runs, so the documented command skips none", () => {
  // The fifth red team found the line a round behind: copied, it skipped five sets CI runs (syncing, inject, learner,
  // authwall and the time limit's second half), 99 mutants at the time.
  const usage = usageSets(fs.readFileSync(new URL("../../qa/mutate.mjs", import.meta.url), "utf8"));
  assert.ok(usage.includes("stage"), `control: the usage line is read (${usage.join(" ")})`);
  assert.deepEqual([...usage].sort(), [...matrixSets(workflow)].sort());
  assert.deepEqual(usageSets(" *   node qa/mutate.mjs a b  # browser sets: x\n"), ["a", "b"], "control: a line that names two sets reads as two");
});

test("the check finds a set left out of the matrix, and a matrix entry that names no set", () => {
  const sets = ["audio", "regress", "boot"];
  assert.deepEqual(unrun(sets, ["audio"], ["regress", "boot"]), { missing: [], unknown: [] }, "control: a matrix that is right passes");
  assert.deepEqual(unrun(sets, ["audio"], ["regress"]), { missing: ["boot"], unknown: [] });
  assert.deepEqual(unrun(sets, ["audio"], ["regress", "boot", "bot"]), { missing: [], unknown: ["bot"] });
  assert.deepEqual(matrixSets("jobs:\n  mutation:\n    strategy:\n      matrix:\n        set: [a, b]\n"), ["a", "b"]);
});

/** One job of the workflow: its text from its own header to the next job's. */
export function jobText(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  if (start === -1) return "";
  const next = yaml.slice(start + 1).search(/\n  [A-Za-z0-9_-]+:\n/);
  return next === -1 ? yaml.slice(start) : yaml.slice(start, start + 1 + next);
}

/**
 * Whether a matrix job uploads test-results/ when it fails, under a name of
 * its own per matrix entry (upload-artifact v4 refuses a second artifact of
 * the same name in one run, so a shared name keeps only the first job's).
 */
export function keepsTraces(job, matrixKey) {
  const steps = job.split(/\n {6}- /).slice(1);
  return steps.some((s) =>
    /\n\s+if: failure\(\)/.test(s) &&
    /\buses: actions\/upload-artifact@(?:v\d+|[0-9a-f]{40}\b)/.test(s) &&
    new RegExp(`\\n\\s+name: [^\\n]*\\$\\{\\{ matrix\\.${matrixKey} \\}\\}`).test(s) &&
    /\n\s+path: (?:\|[\s\S]*?\n\s+)?test-results\//.test(s)
  );
}

test("a red mutation job keeps its traces, under a name of its own: a set whose unmutated tests fail in CI can be read, not only re-run", () => {
  assert.equal(keepsTraces(jobText(workflow, "browser"), "shard"), true, "control: the browser shards keep theirs, and the check reads them");
  assert.equal(keepsTraces(jobText(workflow, "mutation"), "set"), true);
});

test("the check tells a job that keeps its traces from one that keeps none, or one name for every job", () => {
  const job = (step) => `\n  mutation:\n    steps:\n      - run: node qa/mutate.mjs \${{ matrix.set }}\n${step}\n  next:\n    steps: []\n`;
  const kept = "      - name: Keep\n        if: failure()\n        uses: actions/upload-artifact@v4\n        with:\n          name: m-${{ matrix.set }}\n          path: test-results/\n";
  assert.equal(keepsTraces(jobText(job(kept), "mutation"), "set"), true, "control: a step that keeps them passes");
  assert.equal(keepsTraces(jobText(job(""), "mutation"), "set"), false, "no upload");
  assert.equal(keepsTraces(jobText(job(kept.replace("        if: failure()\n", "")), "mutation"), "set"), false, "an upload that runs only when the job is green");
  assert.equal(keepsTraces(jobText(job(kept.replace("m-${{ matrix.set }}", "mutation-failures")), "mutation"), "set"), false, "one name for every job of the matrix");
  assert.equal(keepsTraces(jobText(job(kept.replace("test-results/", "playwright-report/")), "mutation"), "set"), false, "not where the traces are");
  assert.equal(keepsTraces(jobText(job("") + "  other:\n    steps:\n" + kept, "mutation"), "set"), false, "another job's step is not this one's");
  assert.equal(keepsTraces(jobText(job(kept.replace("path: test-results/", "path: |\n            playwright-report/\n            test-results/")), "mutation"), "set"), true, "control: a list of paths with test-results/ in it");
});

test("a macOS-only mutation cannot silently lose its runner or invocation", () => {
  assert.deepEqual(dedicatedSets(workflow), ["safari-layout"]);
  assert.deepEqual(dedicatedSets(workflow.replace("runs-on: macos-15", "runs-on: ubuntu-24.04")), []);
  assert.deepEqual(dedicatedSets(workflow.replace("runs-on: macos-15", "runs-on: macos-latest")), [], "a floating macOS image is not the pinned runner");
  assert.deepEqual(dedicatedSets(workflow.replace("run: bash qa/check-safari-selector.sh", "run: true")), []);
});

/** Minutes a job needs before its first Playwright run starts: checkout, npm ci, a browser install. */
export const SETUP_MINUTES = 5;

/**
 * Every Playwright `--global-timeout` in the workflow, with its job's `timeout-minutes`. A run whose global
 * timeout outlasts its job is killed by the runner first, and then Playwright never writes which tests were
 * left unrun or their traces: the red job says only "cancelled".
 */
export function globalTimeouts(yaml) {
  const names = [...yaml.matchAll(/^ {2}([A-Za-z0-9_-]+):\n/gm)].map((m) => m[1]);
  return names.flatMap((job) => {
    const text = jobText(yaml, job);
    const limit = Number(text.match(/\n {4}timeout-minutes: (\d+)/)?.[1] || 0);
    return [...text.matchAll(/--global-timeout[= ](\d+)/g)].map((m) => ({ job, limit, minutes: Number(m[1]) / 60000 }));
  });
}

/** The runs whose global timeout leaves their job less than SETUP_MINUTES, or that have no job limit at all. */
export function outlastedRuns(runs) {
  return runs.filter((r) => !(r.limit > 0) || r.minutes > r.limit - SETUP_MINUTES).map((r) => `${r.job}: ${r.minutes} min of ${r.limit || "no"} min`);
}

test("every Playwright global timeout ends at least 5 minutes before its job's limit, so Playwright, not the runner, stops a slow run", () => {
  const runs = globalTimeouts(workflow);
  assert.ok(runs.some((r) => r.job === "safari-layout") && runs.some((r) => r.job === "browser"), `control: the runs are read (${runs.map((r) => r.job).join(", ")})`);
  assert.deepEqual(outlastedRuns(runs), []);
});

test("the timeout check reads a run that outlasts its job, one with too little setup time, and one with no limit", () => {
  const job = (limit, ms) => `\n  slow:\n${limit ? `    timeout-minutes: ${limit}\n` : ""}    steps:\n      - run: npx playwright test --global-timeout=${ms}\n  next:\n    steps: []\n`;
  assert.deepEqual(outlastedRuns(globalTimeouts(job(20, 1500000))), ["slow: 25 min of 20 min"]);
  assert.deepEqual(outlastedRuns(globalTimeouts(job(28, 1500000))), ["slow: 25 min of 28 min"]);
  assert.deepEqual(outlastedRuns(globalTimeouts(job(0, 600000))), ["slow: 10 min of no min"]);
  assert.deepEqual(outlastedRuns(globalTimeouts(job(28, 1200000))), [], "control: 20 min of 28 leaves 8 for setup");
  assert.deepEqual(globalTimeouts(job(28, 1200000) + "  other:\n    timeout-minutes: 9\n").map((r) => r.limit), [28], "another job's limit is not this one's");
});

test("PR 84 workload partitions preserve every original mutant exactly once", () => {
  const listed = (sets) => sets.flatMap((set) => MUTANTS[set].map((row) => row.name.split(" ")[0]));
  const ids = (sets) => listed(sets).sort();
  const range = (prefix, lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => prefix + (i + lo));
  const expectedKit = [
    ...range("CB", 1, 32), "CJ1", "CJ2", ...range("CR", 2, 8),
    ...range("LK", 28, 34), "LK73", ...range("WK", 6, 11), ...range("LK", 55, 72),
    // The lesson buttons back under the cue (group 13's gate, nightly ledger section 25)
    "LK74"
  ];
  // Letter suffixes are real mutants (QA-97 / RV4-REM), not artifacts of the split.
  // A numeric LF1–LF105 range drops them, which is what turned contracts red on
  // 94f3aee (run 48156678302): the union was a superset, not a loss.
  const learnerLetters = [
    "LF40b", "LF40c", "LF41b", "LF56b", "LF56c", "LF56d", "LF56e", "LF56f", "LF56g", "LF56h", "LF56i", "LF56j", "LF56k",
    "LF61b", "LF63b", "LF65b", "LF66b", "LF66c", "LF66d", "LF66e", "LF66f", "LF86b", "LF105b", "LF105c", "LF105d", "LF105e", "LF105f",
    // skill-teaching's own tap floor (main 4b3ed349's CI red): read at rest, float32 noise passes, a 43.5 px control does not.
    "LF28b", "LF28c", "LF28d",
    // skill discovery's own tap floor (group 8's CI red, run 49572380962): the sheet read at rest, the same allowance.
    "LF27b", "LF27c", "LF27d"
  ];
  assert.deepEqual(ids(["billing", "billing-tail"]), range("B", 1, 116).sort());
  const learner = ids(["learner", "learner-tail"]);
  assert.equal(new Set(learner).size, learner.length, "a learner mutant is in both partitions");
  assert.notDeepEqual(learner, range("LF", 1, 105).sort(), "a numeric range is not the learner inventory");
  // LF106–LF109 (the first win names the exercise and its score; its 5-minute button says now) joined on 2026-12-14.
  // LF110–LF116 (focus kept in a dialog, a refused take let go whole, a double press on Stop: the random explorer's rounds 1 and 2) on 2026-12-25.
  assert.deepEqual(learner, [...range("LF", 1, 116), ...learnerLetters].sort());
  assert.deepEqual(ids(["lessonsui", "lessonsui-kit-tail"]), expectedKit.sort());
  const voice = ids(["voicefinder", "voicefinder-tail"]);
  assert.equal(new Set(voice).size, voice.length, "a voicefinder mutant is in both partitions");
  // VF66 (no microphone is not a refusal) joined the tail on 2026-12-11; VF67–VF68 (how a visit reached the finder)
  // and VF69 (a finder that never measures is not hidden by the under-16 test's one retake, PR 100) after it;
  // VF70–VF76 (a step heard over a loud fan, docs/66 §20); VF82–VF84 (a phone that stalls mid-note, docs/66 §13) last.
  assert.deepEqual(voice, range("VF", 1, 84).sort());
  assert.equal(listed(["voicefinder"]).at(-1), "VF47", "VF1–VF47 stay in voicefinder");
  assert.equal(listed(["voicefinder-tail"])[0], "VF48", "the teacher-label rows start the tail");
  // Planning rates are the slower rounded-up seconds from run 48156678302, not guesses.
  // learner-tail finished in ~12 min (214.89s / 60 commands, then 6.09s × 79). The
  // old 10s/15s allowance priced that same tail at 29.8 min and would force a split
  // the hosted run did not need. Use the slower learner half: 208.84/39 → 6s, 9.97s → 10s.
  // billing's mutant step was 15.50s, so 15s would sit under the measurement; 16s does not.
  const rates = { billing: { baseline: 7, mutant: 16 }, learner: { baseline: 6, mutant: 10 }, lessonsui: { baseline: 15, mutant: 25 } };
  for (const [set, tail] of [["billing", "billing-tail"], ["learner", "learner-tail"], ["lessonsui", "lessonsui-kit-tail"]]) {
    for (const name of [set, tail]) {
      assert.ok(MUTANTS[name].length > 0, name);
      assert.ok(browserMinutes(MUTANTS[name], rates[set]) <= mutationBudgets(workflow).execution, name + " over execution budget");
    }
  }
  assert.ok(
    browserMinutes(MUTANTS["learner-tail"], { baseline: 10, mutant: 15 }) > mutationBudgets(workflow).execution,
    "control: 10s/15s is not the measured learner rate and must not be put back as if it were"
  );
});

// Run 48156678302 / job 147797833675 (94f3aee): 39 distinct commands green in 381.47s
// (9.78s, round up to 10) and (1500−381)/64 = 17.5s per mutant before the step
// killed VF65, round up to 18. The unsplit set is 26 minutes, over the 25-minute ceiling.
export const VOICEFINDER_SECONDS = { baseline: 10, mutant: 18 };

test("voicefinder and its teacher-label tail each fit the 25-minute execution budget", () => {
  const limit = mutationBudgets(workflow).execution;
  assert.equal(limit, 25, "control: the mutation step ceiling is read");
  assert.ok(MUTANTS.voicefinder?.length && MUTANTS["voicefinder-tail"]?.length, "both voicefinder partitions exist");
  for (const name of ["voicefinder", "voicefinder-tail"]) {
    const minutes = browserMinutes(MUTANTS[name], VOICEFINDER_SECONDS);
    assert.ok(minutes <= limit, `${name} estimated ${minutes.toFixed(1)} minutes; split at the teacher-label rows (VF48)`);
  }
  const joined = browserMinutes([...MUTANTS.voicefinder, ...MUTANTS["voicefinder-tail"]], VOICEFINDER_SECONDS);
  assert.ok(joined > limit, `control: the unsplit finder is over the ceiling (${joined.toFixed(1)} min), as CI found`);
});
