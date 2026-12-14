#!/usr/bin/env node
/**
 * Re-run the jobs of a quality.yml run that no runner ever took, and nothing else.
 *
 *   node qa/flake/unstarted.mjs <run_id>   # after a run ends: re-run its failed jobs if every red job never started
 *
 * GitHub's macOS arm64 pool runs short at times. A job it cannot place ends cancelled with no runner,
 * no step and the annotation "The job was not acquired by Runner of type hosted even after multiple
 * attempts" (11 of the 119 macOS jobs of the last 100 runs that should have run, 10 of them on
 * 2026-12-07 between 14:05 and 16:39 UTC). Such a job checked nothing, so running it again hides
 * nothing. A job that ran and failed, timed out, or was stopped by a person or a newer push is a
 * result: it is never re-run here. At most two re-runs, the second after 10 minutes, then the run
 * stays red. Needs GH_TOKEN (actions: write, checks: read) and GITHUB_REPOSITORY.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RED, github } from "./actions.mjs";

export const NOT_ACQUIRED = /was not acquired by Runner/;
/** quality.yml's ci-completion only reads the other jobs' results: it is red whenever one of them is. */
export const GATE = "ci-completion";
export const MAX_ATTEMPTS = 3;
const WAIT_MS = 10 * 60 * 1000;

/** No runner took the job: red, no runner, no step, and GitHub's own words for it in its annotations. */
export function neverStarted(job, notes = []) {
  if (!RED.has(job.conclusion) || job.runner_name || (job.steps || []).length) return false;
  return notes.some((n) => NOT_ACQUIRED.test(n.message || ""));
}

/** Every red job of the attempt (the gate aside) never started: the attempt checked nothing it could fail. */
export function infraOnly(jobs) {
  const red = jobs.filter((j) => RED.has(j.conclusion) && j.name !== GATE);
  return red.length > 0 && red.every((j) => j.unstarted === true);
}

/**
 * @param {{conclusion: string, run_attempt: number}} run
 * @param {Array<{name: string, conclusion: string, unstarted?: boolean}>} jobs The run's latest attempt.
 * @returns {{kind: "none"|"rerun", why: string, waitMs?: number}}
 */
export function rerunDecision(run, jobs) {
  if (!RED.has(run.conclusion)) return { kind: "none", why: `the run ended ${run.conclusion}` };
  if (!infraOnly(jobs)) return { kind: "none", why: "a job that ran is red: a result, never re-run" };
  if (run.run_attempt >= MAX_ATTEMPTS) return { kind: "none", why: `no runner took ${unstartedNames(jobs)} in ${run.run_attempt} attempts: left red` };
  return { kind: "rerun", why: `no runner took ${unstartedNames(jobs)}`, waitMs: (run.run_attempt - 1) * WAIT_MS };
}

const unstartedNames = (jobs) => jobs.filter((j) => j.unstarted).map((j) => j.name).join(", ");

/** The jobs of one attempt, each marked `unstarted` (annotations are read only for a red job with no runner and no step). */
export async function attemptJobs(gh, runId, attempt) {
  const { jobs } = await gh.get(`repos/{repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`);
  for (const job of jobs) {
    const candidate = RED.has(job.conclusion) && !job.runner_name && !(job.steps || []).length;
    const notes = candidate ? await gh.get(`repos/{repo}/check-runs/${job.id}/annotations?per_page=50`).catch(() => []) : [];
    job.unstarted = neverStarted(job, notes);
  }
  return jobs;
}

/** Re-run, then check that each job no runner took is queued again: GitHub documents "failed jobs", and these end cancelled. */
export async function rerunCommand(gh, runId, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
  const run = await gh.get(`repos/{repo}/actions/runs/${runId}`);
  const jobs = await attemptJobs(gh, runId, run.run_attempt);
  const decision = rerunDecision(run, jobs);
  console.log(`run ${runId}, attempt ${run.run_attempt}: ${decision.kind} (${decision.why})`);
  if (decision.kind !== "rerun") return decision;
  if (decision.waitMs) await sleep(decision.waitMs);
  const now = await gh.get(`repos/{repo}/actions/runs/${runId}`);
  if (now.run_attempt !== run.run_attempt) return { kind: "none", why: `attempt ${now.run_attempt} began meanwhile` };
  await gh.post(`repos/{repo}/actions/runs/${runId}/rerun-failed-jobs`, {});
  const { jobs: next } = await gh.get(`repos/{repo}/actions/runs/${runId}/attempts/${run.run_attempt + 1}/jobs?per_page=100`);
  const left = jobs.filter((j) => j.unstarted && !next.some((n) => n.name === j.name && n.status !== "completed"));
  if (left.length) throw new Error(`re-ran the failed jobs of run ${runId}, but not ${left.map((j) => j.name).join(", ")}: re-run by hand`);
  return { ...decision, attempt: run.run_attempt + 1 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [runId] = process.argv.slice(2);
  if (!/^\d+$/.test(runId || "")) {
    console.error("usage: unstarted.mjs <run_id>");
    process.exitCode = 2;
  } else {
    rerunCommand(github(process.env.GH_TOKEN || process.env.GITHUB_TOKEN, process.env.GITHUB_REPOSITORY), runId).catch((error) => {
      console.error(`::error::${error.message}`);
      process.exitCode = 1;
    });
  }
}
