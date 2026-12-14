// Main's nightly made binding (qa/flake/nightly.mjs): one issue while it is red, closed by the next green
// night, and a weekly flake report. The log lines below are copied from real red nightly jobs (runs
// 47668118387, 47056339379, 46492016361 and 47357818592), so the parser is held to what CI prints. Controls:
// lines that look like failures and are not (progress marks, the summary's repeat, killed mutants, ok).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decide, failureOf, failureOfAnnotation, failuresIn, flakeStats, issueBody, issueCommand, ISSUE_LABEL, reportCommand, reportText, sameShaPassed } from "../../qa/flake/nightly.mjs";
import { formatRate } from "../../qa/flake/wilson.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MARKETING = "no account needed: takes of two tracks, a rating, a saved recording, a routine half done and a second tab's take are there a minute later and after restarts a month on, where a new take is kept too";

const BROWSER_LOG = [
  "2026-12-03T07:37:18.0474449Z   ✓    1 [chromium] › tests/corrupt-storage.spec.js:94:3 › QA-44 a valid session with only index=null corrupted is rejected (1.9s)",
  `2026-12-03T08:02:48.9562488Z   ✘  420 [chromium] › tests/marketing-claims.spec.js:1331:1 › ${MARKETING} (31.2s)`,
  `2026-12-03T08:10:04.2285417Z   1) [chromium] › tests/marketing-claims.spec.js:1331:1 › ${MARKETING} `,
  "2026-12-03T08:10:04.2287261Z     Error: all of it, a minute after a restart a month on",
  "2026-12-03T08:10:04.2315068Z     ─────────────────────────────────────────────────────────────────────────────────────────",
  "2026-12-03T08:10:04.2315488Z   1 failed",
  `2026-12-03T08:10:04.2316761Z     [chromium] › tests/marketing-claims.spec.js:1331:1 › ${MARKETING} `,
  "2026-12-03T08:10:04.2317917Z   12 skipped",
  "2026-12-03T08:10:04.2318144Z   597 passed (33.6m)",
  "2026-12-03T08:10:04.3157565Z ##[error]Process completed with exit code 1."
].join("\n");

const LAYOUT_LOG = [
  "2026-12-04T15:01:02.1000000Z   1) [webkit-layout] › tests/session-sets.spec.js:183:5 › Goal sets: the picker › Escape closes it and gives the focus back; so does a press outside the card ───────────────",
  "2026-12-06T15:48:48.1091090Z Timed out waiting 600s for the test suite to run",
  "2026-12-06T15:48:48.1297510Z Timed out waiting 600s for the teardown for test suite to run",
  "2026-12-06T15:48:48.1500820Z   22 did not run",
  "2026-12-06T15:48:48.1602890Z   57 passed (10.0m)"
].join("\n");

const MUTATION_LOG = [
  "2026-11-30T19:30:00.0000000Z KILLED   [ops] FL1 the flake rate's interval is Wald's",
  "2026-11-30T19:37:25.8965320Z RED      [controls] the unmutated tests already fail; no mutant can be judged",
  "2026-11-30T19:37:25.8970000Z SURVIVED [splits] SP17 a cancelled code is not read again",
  "2026-11-30T19:37:25.8980000Z ANCHOR   [ops] OP9 the anchor text moved",
  "2026-11-30T19:37:25.8998190Z FAIL: 1 mutant(s) survived or lost their anchor."
].join("\n");

const NODE_LOG = ["ok 1 - outer passes", "    not ok 1 - the inner case fails", "not ok 2 - a group", "# fail 2"].join("\n");

test("a red job's log names each failure once, without line numbers, and nothing that passed", () => {
  assert.deepEqual(failuresIn(BROWSER_LOG), [`[chromium] › tests/marketing-claims.spec.js › ${MARKETING}`]);
  assert.deepEqual(failuresIn(LAYOUT_LOG), [
    "[webkit-layout] › tests/session-sets.spec.js › Goal sets: the picker › Escape closes it and gives the focus back; so does a press outside the card",
    "the suite ran out of its 600 s budget",
    "some tests did not run"
  ]);
  assert.deepEqual(failuresIn(MUTATION_LOG), [
    "mutation set controls: its tests fail before any mutant",
    "mutant SP17 (splits) survived",
    "mutant OP9 (ops) lost its anchor"
  ]);
  assert.deepEqual(failuresIn(NODE_LOG), ["node › the inner case fails", "node › a group"]);
  // A job stopped by its own time limit says so only in an annotation (night 46794680326, safari-audio).
  assert.equal(failureOfAnnotation({ annotation_level: "failure", message: "The job has exceeded the maximum execution time of 25m0s" }), "the job ran out of its 25m0s limit");
  assert.equal(failureOfAnnotation({ annotation_level: "failure", message: "The operation was canceled." }), null);
  assert.equal(failureOfAnnotation({ annotation_level: "warning", message: "The job has exceeded the maximum execution time of 25m0s" }), null);
  // Controls: each of these looks like a failure line and is not one.
  for (const line of [
    "2026-12-03T08:02:48.9562488Z   ✘  420 [chromium] › tests/a.spec.js:1:1 › progress mark (31.2s)",
    "2026-12-03T08:10:04.2316761Z     [chromium] › tests/a.spec.js:1:1 › the summary repeats it",
    "2026-11-30T19:30:00.0000000Z KILLED   [ops] FL1 the interval",
    "ok 3 - fine",
    "2026-12-06T15:48:48.1297510Z Timed out waiting 600s for the teardown for test suite to run"
  ]) {
    assert.equal(failureOf(line), null, line);
  }
});

const run = (over) => ({ id: 1, event: "schedule", conclusion: "failure", run_attempt: 1, head_sha: "1421c884c62f9f021d71bf2169c97e8e38e26815", created_at: "2026-12-06T15:38:05Z", html_url: "https://github.com/x/actions/runs/1", ...over });

test("the issue opens on a red night, takes each later red night, and closes only on a first-attempt green", () => {
  const open = { number: 90 };
  assert.equal(decide(run({}), null).kind, "open");
  for (const conclusion of ["failure", "cancelled", "timed_out", "startup_failure"]) {
    assert.equal(decide(run({ conclusion }), null).kind, "open", `${conclusion} is red: that night checked nothing`);
    assert.equal(decide(run({ conclusion }), open).kind, "comment");
  }
  assert.equal(decide(run({ conclusion: "success" }), open).kind, "close");
  assert.equal(decide(run({ conclusion: "success" }), null).kind, "none");
  const rerun = decide(run({ conclusion: "success", run_attempt: 2 }), open);
  assert.equal(rerun.kind, "comment", "a re-run that passes shows a flake; it does not close the issue");
  assert.match(rerun.why, /flake/);
  // Not nights: a push or a PR going red is the PR gate's business.
  for (const event of ["push", "pull_request", "workflow_dispatch"]) assert.equal(decide(run({ event }), null).kind, "none");
  for (const conclusion of ["neutral", "skipped", "stale", "action_required"]) assert.equal(decide(run({ conclusion }), open).kind, "none");
});

/** An in-memory GitHub: runs, their jobs and logs, and the issues the command writes. */
function fakeGitHub(runs, jobsByRun, logs, notes = {}) {
  const issues = [];
  const comments = [];
  const json = (p) => p.replace("{repo}/", "");
  const gh = {
    get: async (p) => {
      const q = json(p);
      let m;
      if ((m = q.match(/^repos\/actions\/runs\/(\d+)$/))) return runs.find((r) => String(r.id) === m[1]);
      // One attempt's jobs: "<run>#<attempt>" when a test gives them, else the run's
      if ((m = q.match(/^repos\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs/))) return { jobs: structuredClone(jobsByRun[`${m[1]}#${m[2]}`] || jobsByRun[m[1]] || []) };
      if ((m = q.match(/^repos\/actions\/runs\/(\d+)\/jobs/))) return { jobs: structuredClone(jobsByRun[m[1]] || []) };
      if ((m = q.match(/^repos\/actions\/jobs\/(\d+)\/logs$/))) return logs[m[1]] ?? "";
      if ((m = q.match(/^repos\/check-runs\/(\d+)\/annotations/))) return (notes[m[1]] || []).map((message) => ({ annotation_level: "failure", message }));
      if (q.startsWith("repos/issues?")) {
        const label = q.match(/labels=([\w-]+)/)[1];
        return issues.filter((i) => i.state === "open" && i.labels.includes(label));
      }
      if (q.startsWith("repos/actions/workflows/quality.yml/runs?")) return { workflow_runs: runs };
      throw new Error(`unexpected GET ${p}`);
    },
    post: async (p, body) => {
      const q = json(p);
      if (q === "repos/issues") {
        const issue = { number: 100 + issues.length, state: "open", ...body };
        issues.push(issue);
        return issue;
      }
      const m = q.match(/^repos\/issues\/(\d+)\/comments$/);
      if (m) return comments.push({ issue: Number(m[1]), ...body }), {};
      throw new Error(`unexpected POST ${p}`);
    },
    patch: async (p, body) => {
      const m = json(p).match(/^repos\/issues\/(\d+)$/);
      Object.assign(issues.find((i) => i.number === Number(m[1])), body);
      return {};
    }
  };
  return { gh, issues, comments };
}

const silently = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
};

test("end to end: a red night opens one issue naming the failure, the next red one comments, a re-run green keeps it, a green night closes it", async () => {
  const runs = [
    run({ id: 11, conclusion: "failure" }),
    run({ id: 12, conclusion: "cancelled", created_at: "2026-12-07T06:20:00Z" }),
    run({ id: 12, conclusion: "success", run_attempt: 2 }),
    run({ id: 13, conclusion: "success", created_at: "2026-12-08T06:20:00Z" })
  ];
  const jobs = {
    11: [{ id: 501, name: "browser (2)", conclusion: "failure", html_url: "https://j/501" }, { id: 502, name: "contracts", conclusion: "success", html_url: "https://j/502" }],
    12: [{ id: 601, name: "safari-layout (1)", conclusion: "cancelled", html_url: "https://j/601" }],
    13: [{ id: 701, name: "browser (2)", conclusion: "success", html_url: "https://j/701" }]
  };
  const world = fakeGitHub([runs[0]], jobs, { 501: BROWSER_LOG, 601: "" }, { 601: ["The job has exceeded the maximum execution time of 20m0s", "The operation was canceled."] });
  const step = async (r) => {
    world.gh.get = ((get) => async (p) => (p.endsWith(`runs/${r.id}`) ? r : get(p)))(world.gh.get);
    return silently(() => issueCommand(world.gh, String(r.id)));
  };
  assert.equal((await step(runs[0])).kind, "open");
  assert.equal(world.issues.length, 1);
  assert.deepEqual(world.issues[0].labels, [ISSUE_LABEL]);
  assert.match(world.issues[0].body, /\| \[browser \(2\)\]\(https:\/\/j\/501\) \| failure \| \[chromium\] › tests\/marketing-claims\.spec\.js › no account needed/);
  assert.doesNotMatch(world.issues[0].body, /contracts/, "a green job is not listed");
  assert.equal((await step(runs[1])).kind, "comment");
  assert.equal(world.issues.length, 1, "one issue, however many red nights");
  assert.match(world.comments.at(-1).body, /\| \[safari-layout \(1\)\]\(https:\/\/j\/601\) \| cancelled \| the job ran out of its 20m0s limit \|/);
  assert.equal((await step(runs[2])).kind, "comment");
  assert.equal(world.issues[0].state, "open", "a re-run that passes does not close it");
  assert.equal((await step(runs[3])).kind, "close");
  assert.equal(world.issues[0].state, "closed");
  assert.match(world.comments.at(-1).body, /^Green night, closing\./);
  // The next red night opens a new issue: the closed one is history.
  assert.equal((await step(run({ id: 14 }))).kind, "open");
  assert.equal(world.issues.length, 2);
});

test("the weekly report: green nights by first attempt, Wilson intervals, and which failures also passed on their SHA", async () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const night = (id, sha, conclusion, jobs, attempt = 1) => ({ run: run({ id, head_sha: sha, conclusion, run_attempt: attempt }), jobs });
  const banner = "[chromium] › tests/safari-mobile-recovery.spec.js › the sound-paused banner covers no control at 320×568";
  const nights = [
    night(1, A, "failure", [{ name: "browser (1)", conclusion: "failure", failures: [banner] }, { name: "browser (2)", conclusion: "success" }]),
    night(2, A, "success", [{ name: "browser (1)", conclusion: "success" }, { name: "browser (2)", conclusion: "success" }]),
    night(3, A, "success", [{ name: "browser (1)", conclusion: "success" }, { name: "browser (2)", conclusion: "success" }], 2),
    night(4, B, "failure", [{ name: "browser (1)", conclusion: "success" }, { name: "browser (2)", conclusion: "failure", failures: ["the suite ran out of its 600 s budget"] }, { name: "mutation (splits)", conclusion: "skipped" }])
  ];
  const s = flakeStats(nights);
  assert.equal(s.green, 1, "night 3 passed only on a re-run");
  assert.deepEqual([s.jobs.get("browser").red.size, s.jobs.get("browser").ran.size], [2, 4], "a sharded job counts once a night");
  assert.equal(s.jobs.has("mutation (splits)"), false, "a skipped job did not run");
  assert.equal(sameShaPassed(s.tests.get(banner), nights), true, "night 2, same SHA, every browser shard green");
  assert.equal(sameShaPassed(s.tests.get("the suite ran out of its 600 s budget"), nights), false, "B never passed");
  // Control: a night where the failing test's shard was red for another reason is no evidence of a pass.
  const mixed = [nights[0], night(5, A, "failure", [{ name: "browser (1)", conclusion: "failure", failures: ["other"] }, { name: "browser (2)", conclusion: "success" }])];
  assert.equal(sameShaPassed(flakeStats(mixed).tests.get(banner), mixed), false);
  const text = reportText(nights, "2026-12-07");
  assert.match(text, new RegExp(`Green nights \\(first attempt passed\\): \\*\\*${escape(formatRate(1, 4))}\\*\\*`));
  assert.ok(text.includes(`| browser | ${formatRate(2, 4)} |`));
  assert.ok(text.includes(`| ${banner} | browser | ${formatRate(1, 4)} | yes: a flake |`));
  assert.ok(text.includes(`| \`aaaaaaa\` | ${formatRate(1, 3)} |`));
  assert.ok(formatRate(1, 4).startsWith("1/4 = 25.0 %"));
  // The command writes one issue and keeps it: the second week edits it.
  const runs = nights.map((n) => n.run);
  const world = fakeGitHub(runs, Object.fromEntries(nights.map((n) => [n.run.id, n.jobs.map((j, i) => ({ id: n.run.id * 10 + i, ...j }))])), {});
  const first = await silently(() => reportCommand(world.gh, 14, "2026-12-07"));
  const second = await silently(() => reportCommand(world.gh, 14, "2026-12-14"));
  assert.equal(first.issue, second.issue);
  assert.equal(world.issues.length, 1);
  assert.match(world.issues[0].body, /2026-12-14/);
});

test("a night with hundreds of failures still fits an issue: 8 named per job, then a count", () => {
  const many = Array.from({ length: 300 }, (_, i) => `[chromium] › tests/x.spec.js › case ${i} ${"x".repeat(200)}`);
  const text = issueBody(run({}), [{ name: "browser (2)", conclusion: "failure", html_url: "https://j/1", failures: many }]);
  assert.ok(text.length < 65536 / 10, `${text.length} characters`);
  assert.match(text, /case 7 x+; and 292 more \|$/m);
  assert.doesNotMatch(text, /case 8 /);
  assert.match(issueBody(run({}), [{ name: "safari-layout (2)", conclusion: "cancelled", html_url: "https://j/2" }]), /\| cancelled \| nothing named in its log or annotations \|/);
  const nights = [{ run: run({}), jobs: [{ name: "browser (2)", conclusion: "failure", failures: many }] }];
  const report = reportText(nights, "2026-12-07");
  assert.ok(report.length < 65536, `${report.length} characters`);
  assert.match(report, /\| and 260 more failures, each red on fewer nights \|/);
});

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("the workflows: the issue follows every nightly of quality.yml; the report runs weekly; each can write issues and nothing else", () => {
  const read = (f) => fs.readFileSync(path.join(root, ".github/workflows", f), "utf8");
  const issue = read("nightly-issue.yml");
  assert.match(issue, /workflow_run:\n    workflows: \["Quality and production regressions"\]\n    types: \[completed\]\n    branches: \[main\]/, "a PR's run does not even start it");
  const quality = read("quality.yml");
  assert.match(quality, /^name: Quality and production regressions$/m, "the name the issue workflow listens for");
  assert.match(issue, /if: github\.event\.workflow_run\.event == 'schedule'/);
  assert.match(issue, /RUN_ID: \$\{\{ github\.event\.workflow_run\.id \|\| inputs\.run_id \}\}\n        run: node qa\/flake\/nightly\.mjs issue "\$RUN_ID"/);
  const report = read("flake-report.yml");
  assert.match(report, /schedule:\n    - cron: "\d+ \d+ \* \* 1"/, "weekly, on Mondays");
  for (const yml of [issue, report]) {
    assert.match(yml, /\npermissions:\n  actions: read\n  checks: read\n  issues: write\n\n/);
    assert.match(yml, /cancel-in-progress: false/, "two nights ending together must not drop one");
  }
});

test("the weekly report reads a night's first attempt, so a re-run that passed keeps the night's failures (Codex on #80)", async () => {
  // Night 7 failed on its first attempt and a person's re-run passed: the night is red, and its failure is the
  // first attempt's. Nights 8 and 9 had only jobs no runner took on their first attempt: the re-run is the
  // night, green on 8 and red on 9 (contracts failed).
  const runs = [run({ id: 7, conclusion: "success", run_attempt: 2 }), run({ id: 8, conclusion: "success", run_attempt: 2, head_sha: "b".repeat(40) }), run({ id: 9, conclusion: "failure", run_attempt: 2, head_sha: "c".repeat(40) })];
  const unstarted = { id: 811, name: "safari-layout (2)", conclusion: "cancelled", runner_name: null, steps: [] };
  const jobs = {
    "7#1": [{ id: 701, name: "browser (2)", conclusion: "failure" }, { id: 702, name: "contracts", conclusion: "success" }],
    7: [{ id: 711, name: "browser (2)", conclusion: "success" }, { id: 712, name: "contracts", conclusion: "success" }],
    "8#1": [unstarted, { id: 802, name: "contracts", conclusion: "success" }],
    8: [{ id: 821, name: "safari-layout (2)", conclusion: "success" }, { id: 822, name: "contracts", conclusion: "success" }],
    "9#1": [{ ...unstarted, id: 911 }, { id: 902, name: "contracts", conclusion: "success" }],
    9: [{ id: 921, name: "safari-layout (2)", conclusion: "success" }, { id: 922, name: "contracts", conclusion: "failure" }]
  };
  const notAcquired = ["The job was not acquired by Runner of type hosted even after multiple attempts"];
  const notes = { 811: notAcquired, 911: notAcquired };
  const world = fakeGitHub(runs, jobs, { 701: BROWSER_LOG }, notes);
  const { text } = await silently(() => reportCommand(world.gh, 14, "2026-12-14"));
  const failure = failuresIn(BROWSER_LOG)[0];
  assert.ok(text.includes(`| browser | ${formatRate(1, 1)} |`), "the first attempt's red browser job is the night's");
  assert.ok(text.includes(`| ${failure} | browser | ${formatRate(1, 1)} |`), "and so is its failure");
  assert.doesNotMatch(text, /\| safari-layout \|/, "control: a night whose first attempt no runner took is judged by its re-run, where the job passed");
  assert.ok(text.includes(`| contracts | ${formatRate(1, 3)} |`), "night 9's red re-run is its verdict, not the first attempt's green contracts");
  assert.match(text, new RegExp(`\\*\\*${formatRate(1, 3).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\*\\*`), "one green night of three");
});
