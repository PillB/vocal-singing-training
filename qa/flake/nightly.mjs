#!/usr/bin/env node
/**
 * Make main's nightly binding: one issue while it is red, and a weekly flake report.
 *
 *   node qa/flake/nightly.mjs issue <run_id>      # after a nightly ends: open, comment on, or close the issue
 *   node qa/flake/nightly.mjs report [nights]     # the last <nights> nightlies (default 14): rates with Wilson
 *                                                 # 95 % intervals per job and per test, into one issue
 *
 * Needs GH_TOKEN and GITHUB_REPOSITORY. A night is a run of quality.yml raised by its schedule. It is
 * green only when its first attempt passed: a re-run that passes marks a flake, so it does not close
 * the issue. Cancelled, timed-out and failed-to-start nights are red: a night that did not finish
 * checked nothing. One exception: an attempt whose only red jobs no runner ever took
 * (qa/flake/unstarted.mjs re-runs those) is not judged; the attempt after it is, as if it were the first.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatRate } from "./wilson.mjs";
import { RED, allJobs, github } from "./actions.mjs";
import { MAX_ATTEMPTS, attemptJobs, infraOnly } from "./unstarted.mjs";

export { RED, github };

export const ISSUE_LABEL = "nightly-red";
export const REPORT_LABEL = "flake-report";
const WORKFLOW = "quality.yml";

const LINE = /^\S+Z /;
const PLAYWRIGHT = /^\s+\d+\) (\[[^\]]+\] › .+?)\s*─*$/;
const GLOBAL = /^Timed out waiting (\d+)s for the test suite to run/;
const NOT_RUN = /^\s+(\d+) did not run$/;
const MUTANT = /^(SURVIVED|ANCHOR)\s+\[([\w-]+)\] (\S+)/;
const MUTANT_RED = /^RED\s+\[([\w-]+)\] the unmutated tests already fail/;
const NODE_TEST = /^\s*not ok \d+ - (.+)$/;

/** One failure a log line names, or null. Line numbers are dropped: a test keeps its name when lines move. */
export function failureOf(raw) {
  const line = raw.replace(LINE, "").replace(/\r$/, "");
  const rules = [
    [PLAYWRIGHT, (m) => m[1].replace(/(\.(?:spec|test)\.[cm]?js):\d+:\d+/, "$1")],
    [GLOBAL, (m) => `the suite ran out of its ${m[1]} s budget`],
    [NOT_RUN, () => "some tests did not run"],
    [MUTANT, (m) => `mutant ${m[3]} (${m[2]}) ${m[1] === "SURVIVED" ? "survived" : "lost its anchor"}`],
    [MUTANT_RED, (m) => `mutation set ${m[1]}: its tests fail before any mutant`],
    [NODE_TEST, (m) => `node › ${m[1].trim()}`]
  ];
  for (const [re, name] of rules) {
    const m = line.match(re);
    if (m) return name(m);
  }
  return null;
}

/** A job's annotation that names why it stopped, or null: a job's own time limit leaves no line in its log. */
export function failureOfAnnotation(annotation) {
  if (annotation.annotation_level !== "failure") return null;
  const m = annotation.message.match(/exceeded the maximum execution time of (\S+)/);
  return m ? `the job ran out of its ${m[1]} limit` : null;
}

/** Every failure a job's log names, once each, in log order. */
export function failuresIn(log) {
  return [...new Set(log.split("\n").map(failureOf).filter(Boolean))];
}

/**
 * What one finished run of quality.yml does to the issue.
 * @param {{event: string, conclusion: string, run_attempt: number}} run
 * @param {object|null} open The open nightly-red issue, if any.
 * @param {{unstarted?: boolean, earlierUnstarted?: boolean}} [why] This attempt's red jobs all never
 *   started; every earlier attempt was red only that way.
 * @returns {{kind: "none"|"open"|"comment"|"close", why: string}}
 */
export function decide(run, open, { unstarted = false, earlierUnstarted = false } = {}) {
  if (run.event !== "schedule") return { kind: "none", why: `a ${run.event} run is not a night` };
  if (RED.has(run.conclusion) && unstarted && run.run_attempt < MAX_ATTEMPTS) {
    return { kind: "none", why: `no runner took some of its jobs: re-run, and the next attempt is judged` };
  }
  if (RED.has(run.conclusion)) return { kind: open ? "comment" : "open", why: `the night ended ${run.conclusion}${unstarted ? ", no runner having taken some of its jobs in any attempt" : ""}` };
  if (run.conclusion !== "success") return { kind: "none", why: `the night ended ${run.conclusion}, neither green nor red` };
  if (!open) return { kind: "none", why: "green, and no issue is open" };
  if (run.run_attempt > 1 && !earlierUnstarted) return { kind: "comment", why: `attempt ${run.run_attempt} passed after a red first attempt: a flake, not a green night` };
  return { kind: "close", why: "a green night" };
}

/** Whether every attempt before this one was red only through jobs no runner took. */
export async function earlierAllUnstarted(gh, run) {
  for (let attempt = 1; attempt < run.run_attempt; attempt++) {
    if (!infraOnly(await attemptJobs(gh, run.id, attempt))) return false;
  }
  return true;
}

const short = (sha) => sha.slice(0, 7);
/** At most `max` items, then how many more: an issue body holds 65,536 characters. */
export const capped = (items, max) => (items.length > max ? [...items.slice(0, max), `and ${items.length - max} more`] : items);
const day = (iso) => iso.slice(0, 10);
const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** A night, as an issue or a comment reads it. */
export function nightText(run, jobs) {
  const head = `[Run ${run.id}](${run.html_url}) on \`${short(run.head_sha)}\`, ${day(run.created_at)}, attempt ${run.run_attempt}: **${run.conclusion}**.`;
  const red = jobs.filter((j) => RED.has(j.conclusion));
  if (!red.length) return head;
  const rows = red.map((j) => `| [${cell(j.name)}](${j.html_url}) | ${j.conclusion} | ${cell(capped(j.failures || [], 8).join("; ") || "nothing named in its log or annotations")} |`);
  return [head, "", "| Job | Ended | What failed |", "|---|---|---|", ...rows].join("\n");
}

export const ISSUE_TITLE = "Main's nightly is red";
export function issueBody(run, jobs) {
  return [
    "Main's nightly (quality.yml on its schedule) is red. `.github/workflows/nightly-issue.yml` opened this issue, adds each red night below, and closes it on the next green night. A re-run that passes does not close it: it shows a flake.",
    "",
    nightText(run, jobs)
  ].join("\n");
}

/** Green: the first attempt passed, or the first that any runner took all of (`earlierUnstarted`). */
const greenNight = (n) => n.run.conclusion === "success" && (n.run.run_attempt === 1 || n.earlierUnstarted === true);

/**
 * The weekly report's numbers from a window of nights.
 * @param {Array<{run: object, jobs: Array<{name: string, conclusion: string, failures?: string[]}>}>} nights
 */
export function flakeStats(nights) {
  const green = nights.filter(greenNight).length;
  const jobs = new Map();
  const tests = new Map();
  for (const { run, jobs: list } of nights) {
    for (const job of list.filter((j) => j.conclusion !== "skipped")) {
      const base = job.name.replace(/ \(\d+\)$/, "");
      const j = jobs.get(base) || { ran: new Set(), red: new Set() };
      j.ran.add(run.id);
      if (RED.has(job.conclusion)) j.red.add(run.id);
      jobs.set(base, j);
      for (const failure of RED.has(job.conclusion) ? job.failures || [] : []) {
        const t = tests.get(failure) || { job: base, red: new Set(), shas: new Set() };
        t.red.add(run.id);
        t.shas.add(run.head_sha);
        tests.set(failure, t);
      }
    }
  }
  return { nights: nights.length, green, jobs, tests, greenShas: greenBySha(nights) };
}

function greenBySha(nights) {
  const by = new Map();
  for (const night of nights) {
    const { run } = night;
    const s = by.get(run.head_sha) || { green: 0, nights: 0 };
    s.nights += 1;
    if (greenNight(night)) s.green += 1;
    by.set(run.head_sha, s);
  }
  return by;
}

/**
 * A failure is a known flake when, another night at a SHA where it failed, every shard of its job
 * passed. Only then did that same code run it green.
 */
export function sameShaPassed(test, nights) {
  return nights.some(({ run, jobs }) => {
    if (!test.shas.has(run.head_sha) || test.red.has(run.id)) return false;
    const shards = jobs.filter((j) => j.name.replace(/ \(\d+\)$/, "") === test.job);
    return shards.length > 0 && shards.every((j) => j.conclusion === "success");
  });
}

export function reportText(nights, until) {
  const s = flakeStats(nights);
  const jobRows = [...s.jobs].filter(([, j]) => j.red.size).sort(([, a], [, b]) => b.red.size - a.red.size);
  const allTests = [...s.tests].sort(([, a], [, b]) => b.red.size - a.red.size);
  const testRows = allTests.slice(0, 40);
  const shaRows = [...s.greenShas].sort(([, a], [, b]) => b.nights - a.nights);
  return [
    `## Flake report: ${s.nights} nights to ${until}`,
    "",
    `Green nights (first attempt passed): **${formatRate(s.green, s.nights)}**. The bar is at least 13 of 14 green on one SHA.`,
    "",
    "| SHA | Green nights |",
    "|---|---|",
    ...shaRows.map(([sha, x]) => `| \`${short(sha)}\` | ${formatRate(x.green, x.nights)} |`),
    "",
    "### Jobs that went red",
    "",
    "| Job | Red nights of the nights it ran (95 % Wilson interval) |",
    "|---|---|",
    ...(jobRows.length ? jobRows.map(([name, j]) => `| ${cell(name)} | ${formatRate(j.red.size, j.ran.size)} |`) : ["| none | |"]),
    "",
    "### What failed",
    "",
    "| Failure | Job | Red nights of the nights its job ran | Passed on the same SHA another night |",
    "|---|---|---|---|",
    ...(testRows.length ? testRows.map(([name, t]) => `| ${cell(name)} | ${cell(t.job)} | ${formatRate(t.red.size, s.jobs.get(t.job).ran.size)} | ${sameShaPassed(t, nights) ? "yes: a flake" : "no"} |`) : ["| none | | | |"]),
    ...(allTests.length > testRows.length ? [`| and ${allTests.length - testRows.length} more failures, each red on fewer nights | | | |`] : []),
    "",
    "Made by `.github/workflows/flake-report.yml` from the nightly runs and the logs of their red jobs (qa/flake/nightly.mjs)."
  ].join("\n");
}


/** A run's jobs (its latest attempt, unless `jobs` gives another's), each red one with the failures its log and annotations name. */
async function jobsWithFailures(gh, runId, jobs = null) {
  jobs = jobs || (await allJobs(gh, `repos/{repo}/actions/runs/${runId}/jobs`));
  for (const job of jobs.filter((j) => RED.has(j.conclusion))) {
    const log = failuresIn(await gh.get(`repos/{repo}/actions/jobs/${job.id}/logs`).catch(() => ""));
    const notes = await gh.get(`repos/{repo}/check-runs/${job.id}/annotations?per_page=50`).catch(() => []);
    job.failures = [...new Set([...notes.map(failureOfAnnotation).filter(Boolean), ...log])];
  }
  return jobs;
}

async function openIssue(gh, label) {
  const issues = await gh.get(`repos/{repo}/issues?labels=${label}&state=open&per_page=10`);
  return issues.filter((i) => !i.pull_request).sort((a, b) => a.number - b.number)[0] || null;
}

export async function issueCommand(gh, runId) {
  const run = await gh.get(`repos/{repo}/actions/runs/${runId}`);
  const open = await openIssue(gh, ISSUE_LABEL);
  const unstarted = RED.has(run.conclusion) && infraOnly(await attemptJobs(gh, runId, run.run_attempt));
  const earlierUnstarted = run.conclusion === "success" && run.run_attempt > 1 && (await earlierAllUnstarted(gh, run));
  const action = decide(run, open, { unstarted, earlierUnstarted });
  console.log(`run ${runId}: ${action.kind} (${action.why})`);
  if (action.kind === "none") return action;
  const jobs = await jobsWithFailures(gh, runId);
  if (action.kind === "open") {
    const made = await gh.post("repos/{repo}/issues", { title: ISSUE_TITLE, body: issueBody(run, jobs), labels: [ISSUE_LABEL] });
    console.log(`opened #${made.number}`);
    return { ...action, issue: made.number };
  }
  const note = action.kind === "close" ? `Green night, closing. ${nightText(run, jobs)}` : `${action.why}.\n\n${nightText(run, jobs)}`;
  await gh.post(`repos/{repo}/issues/${open.number}/comments`, { body: note });
  if (action.kind === "close") await gh.patch(`repos/{repo}/issues/${open.number}`, { state: "closed", state_reason: "completed" });
  console.log(`${action.kind === "close" ? "closed" : "commented on"} #${open.number}`);
  return { ...action, issue: open.number };
}

export async function reportCommand(gh, count, today = new Date().toISOString().slice(0, 10)) {
  const { workflow_runs: runs } = await gh.get(`repos/{repo}/actions/workflows/${WORKFLOW}/runs?event=schedule&branch=main&status=completed&per_page=${count}`);
  const nights = [];
  for (const run of runs.slice(0, count)) {
    const earlierUnstarted = run.conclusion === "success" && run.run_attempt > 1 && (await earlierAllUnstarted(gh, run));
    // The first attempt decides a night (greenNight), so its jobs and failures are the night's, not a re-run's,
    // unless no runner took its red jobs.
    const first = run.run_attempt > 1 && !earlierUnstarted ? await attemptJobs(gh, run.id, 1) : null;
    nights.push({ run, jobs: await jobsWithFailures(gh, run.id, first && !infraOnly(first) ? first : null), earlierUnstarted });
  }
  const text = reportText(nights, today);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
  const open = await openIssue(gh, REPORT_LABEL);
  if (open) await gh.patch(`repos/{repo}/issues/${open.number}`, { body: text });
  const issue = open || (await gh.post("repos/{repo}/issues", { title: "Weekly flake report", body: text, labels: [REPORT_LABEL] }));
  const s = flakeStats(nights);
  await gh.post(`repos/{repo}/issues/${issue.number}/comments`, { body: `Updated: ${formatRate(s.green, s.nights)} nights green. The table is in the description.` });
  console.log(text);
  return { issue: issue.number, text };
}

async function main([cmd, arg]) {
  const gh = github(process.env.GH_TOKEN || process.env.GITHUB_TOKEN, process.env.GITHUB_REPOSITORY);
  if (cmd === "issue" && /^\d+$/.test(arg || "")) return issueCommand(gh, arg);
  if (cmd === "report") return reportCommand(gh, Math.min(100, Number(arg) || 14));
  console.error("usage: nightly.mjs issue <run_id> | report [nights]");
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
