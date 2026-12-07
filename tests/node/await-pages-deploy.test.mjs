// The deployed-site check starts on every push to main and waits for that push's Pages deployment
// (tests/helpers/await-pages-deploy.mjs). The fake API below replays the states a real deployment went
// through (deployment 8354453356 of a0510fe: waiting, queued, in_progress, success, newest first), on a
// fake clock, so each case is exact. Controls: a failed deploy, a deploy that never appears, one that a
// later push replaced, and a site still serving the old bytes.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { awaitDeployment, awaitRelease, deploymentState } from "../helpers/await-pages-deploy.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHA = "a0510fed605a96815ef98d11dcda84156818fb5d";
const REPO = "PillB/vocal-singing-training";
const status = (state, extra = {}) => ({ state, log_url: "https://github.com/x/actions/runs/1/job/2", environment_url: "", ...extra });

/** A fake clock whose sleep moves time on, and an API that answers from a script of polls. */
function world(polls) {
  let t = 0;
  let poll = 0;
  const asked = [];
  return {
    asked,
    now: () => t,
    sleep: async (ms) => {
      t += ms;
      poll += 1;
    },
    api: async (p) => {
      asked.push(p);
      const at = polls[Math.min(poll, polls.length - 1)];
      if (p.includes("/statuses")) return at.statuses[p.match(/deployments\/(\d+)\//)[1]] || [];
      return at.deployments;
    }
  };
}

const deployment = (id, created) => ({ id, sha: SHA, created_at: created });

test("a deployment's newest status decides: success, failure or error, inactive, else still going", () => {
  assert.equal(deploymentState([]), "pending");
  for (const s of ["waiting", "queued", "in_progress", "pending"]) assert.equal(deploymentState([status(s), status("waiting")]), "pending");
  assert.equal(deploymentState([status("success"), status("in_progress")]), "success");
  assert.equal(deploymentState([status("failure"), status("in_progress")]), "failed");
  assert.equal(deploymentState([status("error")]), "failed");
  assert.equal(deploymentState([status("inactive"), status("success")]), "superseded");
  // Newest first, as the API lists them: an old success under a newer failure is a failure.
  assert.equal(deploymentState([status("failure"), status("success")]), "failed");
});

test("waits through no deployment, waiting, queued and in_progress, and returns at success with the URL", async () => {
  const live = { url: "https://pillb.github.io/vocal-singing-training/" };
  const w = world([
    { deployments: [] },
    { deployments: [deployment(8354453356, "2026-12-07T16:45:26Z")], statuses: { 8354453356: [status("waiting")] } },
    { deployments: [deployment(8354453356, "2026-12-07T16:45:26Z")], statuses: { 8354453356: [status("queued"), status("waiting")] } },
    { deployments: [deployment(8354453356, "2026-12-07T16:45:26Z")], statuses: { 8354453356: [status("in_progress"), status("queued")] } },
    { deployments: [deployment(8354453356, "2026-12-07T16:45:26Z")], statuses: { 8354453356: [status("success", { environment_url: live.url }), status("in_progress")] } }
  ]);
  const got = await awaitDeployment({ sha: SHA, repo: REPO, api: w.api, sleep: w.sleep, now: w.now, deadlineMs: 30 * 60000, everyMs: 15000 });
  assert.deepEqual(got, { state: "success", id: 8354453356, url: live.url, waitedMs: 4 * 15000 });
  assert.equal(w.asked[0], `repos/${REPO}/deployments?sha=${SHA}&environment=github-pages&per_page=10`);
  assert.ok(w.asked.includes(`repos/${REPO}/deployments/8354453356/statuses?per_page=20`));
});

test("a re-deploy of the same commit is read from its newest deployment, not the first listed", async () => {
  const w = world([
    {
      deployments: [deployment(1, "2026-12-07T16:00:00Z"), deployment(2, "2026-12-07T17:00:00Z")],
      statuses: { 1: [status("failure")], 2: [status("success", { environment_url: "https://x.test/" })] }
    }
  ]);
  const got = await awaitDeployment({ sha: SHA, repo: REPO, api: w.api, sleep: w.sleep, now: w.now, deadlineMs: 60000 });
  assert.equal(got.id, 2);
  assert.equal(got.state, "success");
});

test("a failed deployment fails at once, naming its log; one that never appears fails at the deadline", async () => {
  const failed = world([{ deployments: [deployment(7, "2026-12-07T16:45:26Z")], statuses: { 7: [status("error"), status("in_progress")] } }]);
  await assert.rejects(
    awaitDeployment({ sha: SHA, repo: REPO, api: failed.api, sleep: failed.sleep, now: failed.now, deadlineMs: 30 * 60000 }),
    /github-pages deployment 7 error for a0510fed.*: https:\/\/github\.com\/x\/actions\/runs\/1\/job\/2/
  );
  assert.equal(failed.now(), 0, "no waiting once it failed");
  const never = world([{ deployments: [] }]);
  await assert.rejects(
    awaitDeployment({ sha: SHA, repo: REPO, api: never.api, sleep: never.sleep, now: never.now, deadlineMs: 30 * 60000, everyMs: 15000 }),
    /no deployment yet for a0510fed\S+ after 30 min on github-pages/
  );
  assert.equal(never.now(), 30 * 60000, "it waited the whole deadline, and not a poll more");
  const stuck = world([{ deployments: [deployment(9, "2026-12-07T16:45:26Z")], statuses: { 9: [status("queued")] } }]);
  await assert.rejects(
    awaitDeployment({ sha: SHA, repo: REPO, api: stuck.api, sleep: stuck.sleep, now: stuck.now, deadlineMs: 60000 }),
    /deployment 9 queued for a0510fed/
  );
});

test("a deployment a later push replaced is superseded, not verified; a short SHA is refused", async () => {
  const w = world([{ deployments: [deployment(3, "2026-12-07T16:45:26Z")], statuses: { 3: [status("inactive"), status("success")] } }]);
  const got = await awaitDeployment({ sha: SHA, repo: REPO, api: w.api, sleep: w.sleep, now: w.now, deadlineMs: 60000 });
  assert.equal(got.state, "superseded");
  await assert.rejects(awaitDeployment({ sha: "a0510fe", repo: REPO, api: w.api, sleep: w.sleep, now: w.now, deadlineMs: 1 }), /not a full commit SHA/);
});

test("the release check is read again while the CDN serves the old bytes, until the deadline", async () => {
  let t = 0;
  const clock = { now: () => t, sleep: async (ms) => void (t += ms) };
  let stale = 3;
  const check = async () => {
    if (stale-- > 0) throw new Error("Deployment verification: index.html differs");
    return { assets: 41 };
  };
  assert.deepEqual(await awaitRelease({ check, ...clock, deadlineMs: 10 * 60000, everyMs: 20000 }), { assets: 41, waitedMs: 60000 });
  t = 0;
  const never = async () => {
    throw new Error("Deployment verification: app.js?v=2 hash differs");
  };
  await assert.rejects(awaitRelease({ check: never, ...clock, deadlineMs: 10 * 60000, everyMs: 20000 }), /app\.js\?v=2 hash differs/);
  assert.equal(t, 10 * 60000);
});

test("every push to main waits for its deployment, then calls the live checks; nothing listens for a trigger that never fires", () => {
  const read = (f) => fs.readFileSync(path.join(root, ".github/workflows", f), "utf8");
  const after = read("deployed-after-push.yml");
  assert.match(after, /\non:\n  push:\n    branches: \[main\]\n/, "a push to main starts it");
  const wait = after.slice(after.indexOf("\n  deployed:"), after.indexOf("\n  live-pages:"));
  assert.match(wait, /permissions:\n      contents: read\n      deployments: read\n/, "only the waiting job reads deployments");
  assert.match(wait, /node tests\/helpers\/await-pages-deploy\.mjs "\$\{\{ github\.sha \}\}"/, "it waits for the pushed commit, by its full SHA");
  const call = after.slice(after.indexOf("\n  live-pages:"));
  assert.match(call, /needs: deployed\n    if: needs\.deployed\.outputs\.verify == 'true'\n    uses: \.\/\.github\/workflows\/live-pages\.yml/);
  assert.equal(after.slice(after.indexOf("\npermissions:"), after.indexOf("\nconcurrency:")), "\npermissions:\n  contents: read\n", "a workflow-wide deployments permission would reach the called checks");
  const live = read("live-pages.yml");
  assert.doesNotMatch(live, /workflow_run:/, "the Pages workflow never raises workflow_run: a trigger that never fires reads as coverage");
  assert.match(live, /if: github\.event_name == 'workflow_dispatch' \|\| \(github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'\)/, "a call from a push runs the checks");
  // quality.yml calls live-pages.yml with contents: read; a called workflow cannot ask for more.
  assert.doesNotMatch(live, /deployments: read/);
});
