// Jobs no runner took (qa/flake/unstarted.mjs): re-run those, never a job that ran. The annotation texts
// are GitHub's own, read from the 11 macOS jobs of 2026-11-30 and 2026-12-07 that no runner took (runs
// 46492016361, 47837703357, 47869072058 ...). Controls: the other ways a job ends cancelled with no
// runner and no step (a newer push, a person), which carry other words and must never be re-run.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GATE, MAX_ATTEMPTS, infraOnly, neverStarted, rerunCommand, rerunDecision } from "../../qa/flake/unstarted.mjs";
import { decide, flakeStats, issueCommand } from "../../qa/flake/nightly.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NOT_ACQUIRED = "The job was not acquired by Runner of type hosted even after multiple attempts";
const CAPACITY = "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times. Consider using larger runners for more consistent performance.";
const SUPERSEDED = "Canceling since a higher priority waiting request for quality-Quality and production regressions-refs/pull/80/merge exists";
const BY_PERSON = "The run was canceled by @someone.";
const note = (message) => ({ annotation_level: "failure", message });

/** A job as GitHub's jobs API returns it; `unstarted` is what attemptJobs adds. */
const job = (over) => ({ id: 1, name: "safari-layout (1)", conclusion: "cancelled", status: "completed", runner_name: "", steps: [], ...over });

test("a job no runner took is told from every other cancelled job by GitHub's own words, a missing runner and no step", () => {
  assert.equal(neverStarted(job({}), [note(NOT_ACQUIRED), note(CAPACITY)]), true);
  assert.equal(neverStarted(job({ conclusion: "failure" }), [note(NOT_ACQUIRED)]), true, "it can end failure too");
  // Controls: the same shape, other causes. None of them is ours to re-run.
  assert.equal(neverStarted(job({}), [note(SUPERSEDED)]), false, "a newer push took its place");
  assert.equal(neverStarted(job({}), [note(BY_PERSON), note(CAPACITY)]), false, "a person stopped it while it waited for a Mac");
  assert.equal(neverStarted(job({}), [note(CAPACITY)]), false, "a warning about capacity is not the failure itself");
  assert.equal(neverStarted(job({}), []), false, "no annotation: no evidence");
  assert.equal(neverStarted(job({ runner_name: "GitHub Actions 1000028264", steps: [{}, {}] }), [note(NOT_ACQUIRED)]), false, "a job that ran is a result");
  assert.equal(neverStarted(job({ steps: [{ name: "Set up job" }] }), [note(NOT_ACQUIRED)]), false, "a job with a step ran");
  assert.equal(neverStarted(job({ conclusion: "skipped", runner_name: null }), [note(NOT_ACQUIRED)]), false, "skipped is not red");
});

test("re-run only when every red job never started; at most twice, the second after ten minutes", () => {
  const unstarted = job({ unstarted: true });
  const gate = job({ id: 2, name: GATE, conclusion: "failure", runner_name: "GitHub Actions 7", steps: [{}], unstarted: false });
  const green = job({ id: 3, name: "browser (1)", conclusion: "success", runner_name: "GitHub Actions 8", steps: [{}], unstarted: false });
  const run = (over) => ({ conclusion: "failure", run_attempt: 1, ...over });
  assert.deepEqual(rerunDecision(run({}), [unstarted, gate, green]), { kind: "rerun", why: "no runner took safari-layout (1)", waitMs: 0 });
  assert.equal(rerunDecision(run({ run_attempt: 2 }), [unstarted, gate]).waitMs, 10 * 60 * 1000, "the pool had no Mac a moment ago");
  assert.equal(rerunDecision(run({ run_attempt: MAX_ATTEMPTS }), [unstarted, gate]).kind, "none", "then it stays red");
  assert.match(rerunDecision(run({ run_attempt: 3 }), [unstarted]).why, /in 3 attempts: left red/);
  // Controls: anything that ran and went red is a result.
  const failed = job({ id: 4, name: "browser (2)", conclusion: "failure", runner_name: "GitHub Actions 9", steps: [{}], unstarted: false });
  const superseded = job({ id: 5, name: "safari-layout (2)", unstarted: false });
  assert.equal(rerunDecision(run({}), [unstarted, failed, gate]).kind, "none", "a test failed too: re-running would hide it");
  assert.equal(rerunDecision(run({}), [unstarted, superseded, gate]).kind, "none", "the run was replaced");
  assert.equal(rerunDecision(run({}), [gate, green]).kind, "none", "the gate alone red is no runner's fault");
  assert.equal(rerunDecision(run({ conclusion: "success" }), [green]).kind, "none");
  assert.equal(infraOnly([unstarted, gate, green]), true);
  assert.equal(infraOnly([green]), false, "nothing red, nothing to re-run");
});

/** An in-memory GitHub for one run: its attempts' jobs, annotations, and what a re-run does. */
function fakeActions({ run, attempts, notes, rerunIncludes = true }) {
  const posts = [];
  const strip = (p) => p.replace("{repo}/", "");
  const gh = {
    get: async (p) => {
      const q = strip(p);
      let m;
      if ((m = q.match(/^repos\/actions\/runs\/(\d+)$/))) return structuredClone(run);
      if ((m = q.match(/^repos\/actions\/runs\/\d+\/attempts\/(\d+)\/jobs/))) return { jobs: structuredClone(attempts[m[1]] || []) };
      if ((m = q.match(/^repos\/check-runs\/(\d+)\/annotations/))) return (notes[m[1]] || []).map(note);
      throw new Error(`unexpected GET ${p}`);
    },
    post: async (p, body) => {
      const q = strip(p);
      if (!/^repos\/actions\/runs\/\d+\/rerun-failed-jobs$/.test(q)) throw new Error(`unexpected POST ${p}`);
      posts.push({ q, body });
      const before = attempts[run.run_attempt];
      run.run_attempt += 1;
      run.status = "queued";
      attempts[run.run_attempt] = before.map((j) => (j.conclusion === "success" || !rerunIncludes && j.conclusion === "cancelled" ? j : { ...j, id: j.id + 1000, status: "queued", conclusion: null }));
      return {};
    }
  };
  return { gh, posts };
}

const quiet = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

test("end to end: the re-run is asked for once, after the wait, and its new attempt holds the jobs no runner took", async () => {
  const unstartedJob = job({ id: 11 });
  const gate = job({ id: 12, name: GATE, conclusion: "failure", runner_name: "GitHub Actions 7", steps: [{}] });
  const green = job({ id: 13, name: "browser (1)", conclusion: "success", runner_name: "GitHub Actions 8", steps: [{}] });
  const world = fakeActions({ run: { id: 9, conclusion: "failure", run_attempt: 2, status: "completed" }, attempts: { 2: [unstartedJob, gate, green] }, notes: { 11: [NOT_ACQUIRED, CAPACITY] } });
  const waits = [];
  const out = await quiet(() => rerunCommand(world.gh, "9", async (ms) => waits.push(ms)));
  assert.equal(out.kind, "rerun");
  assert.equal(out.attempt, 3);
  assert.deepEqual(waits, [600000]);
  assert.deepEqual(world.posts.map((p) => p.q), ["repos/actions/runs/9/rerun-failed-jobs"]);
  // Control: a red that ran is left alone, and nothing is posted
  const ran = fakeActions({ run: { id: 8, conclusion: "failure", run_attempt: 1, status: "completed" }, attempts: { 1: [job({ id: 21, conclusion: "failure", runner_name: "GitHub Actions 3", steps: [{}] }), gate] }, notes: {} });
  assert.equal((await quiet(() => rerunCommand(ran.gh, "8", async () => {}))).kind, "none");
  assert.equal(ran.posts.length, 0);
});

test("a re-run GitHub makes without the cancelled jobs fails loudly, naming them", async () => {
  const world = fakeActions({ run: { id: 7, conclusion: "cancelled", run_attempt: 1, status: "completed" }, attempts: { 1: [job({ id: 31 }), job({ id: 32, name: GATE, conclusion: "failure", runner_name: "r", steps: [{}] })] }, notes: { 31: [NOT_ACQUIRED] }, rerunIncludes: false });
  await assert.rejects(quiet(() => rerunCommand(world.gh, "7", async () => {})), /but not safari-layout \(1\): re-run by hand/);
});

test("a re-run someone else started during the wait is not doubled", async () => {
  const run = { id: 6, conclusion: "failure", run_attempt: 2, status: "completed" };
  const world = fakeActions({ run, attempts: { 2: [job({ id: 41 })] }, notes: { 41: [NOT_ACQUIRED] } });
  const out = await quiet(() => rerunCommand(world.gh, "6", async () => { run.run_attempt = 3; }));
  assert.equal(out.kind, "none");
  assert.match(out.why, /attempt 3 began meanwhile/);
  assert.equal(world.posts.length, 0);
});

test("the nightly issue waits for the re-run, and a night green once a runner took every job is green", async () => {
  const night = (over) => ({ id: 1, event: "schedule", conclusion: "failure", run_attempt: 1, head_sha: "a".repeat(40), created_at: "2026-12-07T06:20:00Z", html_url: "https://x/1", ...over });
  const open = { number: 90 };
  assert.equal(decide(night({}), null, { unstarted: true }).kind, "none", "attempt 1: no runner, nothing judged");
  assert.equal(decide(night({ run_attempt: 2 }), open, { unstarted: true }).kind, "none");
  const gaveUp = decide(night({ run_attempt: 3 }), null, { unstarted: true });
  assert.equal(gaveUp.kind, "open", "three attempts and no runner: the night checked nothing");
  assert.match(gaveUp.why, /no runner having taken some of its jobs/);
  assert.equal(decide(night({ conclusion: "success", run_attempt: 2 }), open, { earlierUnstarted: true }).kind, "close");
  // Control: green after an attempt where a test failed is still a flake
  assert.equal(decide(night({ conclusion: "success", run_attempt: 2 }), open, { earlierUnstarted: false }).kind, "comment");
  // The weekly rate counts it green too; a re-run after a failure still does not count
  const stats = flakeStats([
    { run: night({ id: 2, conclusion: "success", run_attempt: 2 }), jobs: [], earlierUnstarted: true },
    { run: night({ id: 3, conclusion: "success", run_attempt: 2 }), jobs: [], earlierUnstarted: false }
  ]);
  assert.equal(stats.green, 1);
});

test("end to end, the issue command: no issue while runners are missing; the green attempt after them closes the open one", async () => {
  const issues = [{ number: 90, state: "open", labels: ["nightly-red"] }];
  const comments = [];
  const run = { id: 5, event: "schedule", conclusion: "cancelled", run_attempt: 1, head_sha: "b".repeat(40), created_at: "2026-12-08T06:20:00Z", html_url: "https://x/5" };
  const attempts = {
    1: [job({ id: 51 }), job({ id: 52, name: GATE, conclusion: "failure", runner_name: "r", steps: [{}] })],
    2: [job({ id: 61, conclusion: "success", runner_name: "Mac 1", steps: [{}] }), job({ id: 62, name: GATE, conclusion: "success", runner_name: "r", steps: [{}] })]
  };
  const gh = {
    get: async (p) => {
      const q = p.replace("{repo}/", "");
      let m;
      if (/^repos\/actions\/runs\/5$/.test(q)) return structuredClone(run);
      if ((m = q.match(/^repos\/actions\/runs\/5\/attempts\/(\d+)\/jobs/))) return { jobs: structuredClone(attempts[m[1]]) };
      if (/^repos\/actions\/runs\/5\/jobs/.test(q)) return { jobs: structuredClone(attempts[run.run_attempt]) };
      if ((m = q.match(/^repos\/check-runs\/(\d+)\/annotations/))) return m[1] === "51" ? [note(NOT_ACQUIRED)] : [];
      if (/^repos\/actions\/jobs\/\d+\/logs$/.test(q)) return "";
      if (q.startsWith("repos/issues?")) return issues.filter((i) => i.state === "open");
      throw new Error(`unexpected GET ${p}`);
    },
    post: async (p, body) => comments.push({ p, ...body }),
    patch: async (p, body) => Object.assign(issues[0], body)
  };
  assert.equal((await quiet(() => issueCommand(gh, "5"))).kind, "none");
  assert.equal(comments.length, 0, "nothing written for an attempt no runner took");
  run.conclusion = "success";
  run.run_attempt = 2;
  assert.equal((await quiet(() => issueCommand(gh, "5"))).kind, "close");
  assert.equal(issues[0].state, "closed");
});

test("the workflow: follows every quality.yml run, re-runs with actions: write only, waits out its ten minutes, run id through env", () => {
  const yml = fs.readFileSync(path.join(root, ".github/workflows/unstarted-rerun.yml"), "utf8");
  assert.match(yml, /workflow_run:\n    workflows: \["Quality and production regressions"\]\n    types: \[completed\]\n/);
  assert.doesNotMatch(yml, /branches:/, "a PR's run and main's nightly alike");
  assert.match(yml, /\npermissions:\n  actions: write\n  checks: read\n\n/);
  assert.match(yml, /if: github\.event\.workflow_run\.conclusion == 'failure' \|\| github\.event\.workflow_run\.conclusion == 'cancelled'/);
  assert.match(yml, /timeout-minutes: (1[5-9]|2\d)\n/, "longer than the ten-minute wait");
  assert.match(yml, /RUN_ID: \$\{\{ github\.event\.workflow_run\.id \}\}\n        run: node qa\/flake\/unstarted\.mjs "\$RUN_ID"/);
  assert.match(yml, /group: unstarted-rerun-\$\{\{ github\.event\.workflow_run\.id \}\}/, "one run's re-runs never race each other");
  assert.doesNotMatch(yml, /actions\/checkout@[^\n]*\n\s+with:\n\s+ref:/, "it runs main's script, never a PR's");
});
