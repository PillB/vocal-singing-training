// The REST client and job pager the flake tools share (qa/flake/actions.mjs), against a real HTTP server, so a
// response is decoded the way fetch decodes it. GitHub answers "re-run failed jobs" with 201 and no body
// (docs.github.com/en/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run): Codex on #80 found the
// client parsed that as JSON and threw after the re-run had been asked for.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { JOBS_PER_PAGE, allJobs, github } from "../../qa/flake/actions.mjs";

async function server(routes) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const [status, body = ""] = routes[`${req.method} ${req.url}`] || [404, "{}"];
    res.writeHead(status, body ? { "content-type": "application/json" } : {});
    res.end(body);
  });
  await new Promise((done) => srv.listen(0, "127.0.0.1", done));
  return { base: `http://127.0.0.1:${srv.address().port}`, seen, close: () => new Promise((done) => srv.close(done)) };
}

test("a 201 with no body is a success, JSON is decoded, a log stays text, and an error status throws", async () => {
  const s = await server({
    "POST /repos/o/r/actions/runs/9/rerun-failed-jobs": [201, ""],
    "GET /repos/o/r/actions/runs/9": [200, JSON.stringify({ id: 9, run_attempt: 1 })],
    "GET /repos/o/r/actions/jobs/5/logs": [200, "  1) [chromium] › a.spec.js › x"],
    "GET /repos/o/r/actions/runs/404": [500, JSON.stringify({ message: "boom" })]
  });
  try {
    const gh = github("t", "o/r", s.base);
    assert.equal(await gh.post("repos/{repo}/actions/runs/9/rerun-failed-jobs", {}), null);
    assert.deepEqual(await gh.get("repos/{repo}/actions/runs/9"), { id: 9, run_attempt: 1 }, "control: a body is still decoded");
    assert.equal(await gh.get("repos/{repo}/actions/jobs/5/logs"), "  1) [chromium] › a.spec.js › x");
    await assert.rejects(gh.get("repos/{repo}/actions/runs/404"), (e) => /github: HTTP 500 for GET/.test(e.message) && e.status === 500, "the status rides on the error, so a caller can tell a 404 from a 403");
    assert.deepEqual(s.seen, ["POST /repos/o/r/actions/runs/9/rerun-failed-jobs", "GET /repos/o/r/actions/runs/9", "GET /repos/o/r/actions/jobs/5/logs", "GET /repos/o/r/actions/runs/404"]);
  } finally {
    await s.close();
  }
});

// Wrong behaviour (run 49601729797, attempt 2, 2026-12-15): a re-run's attempt that copies 79 finished jobs
// answered 502 ("Server Error", GitHub's 10 s limit) to every page of 80 or 100 jobs, and 200 to 60 or fewer.
test("allJobs reads every page, in pages small enough for GitHub to answer a re-run's attempt", async () => {
  const jobs = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ id: from + i }));
  const pages = (list, total) => ({ get: async (p) => {
    const page = Number(p.match(/[?&]page=(\d+)/)[1]);
    const size = Number(p.match(/[?&]per_page=(\d+)/)[1]);
    if (size > 60) throw Object.assign(new Error("github: HTTP 502"), { status: 502 });
    return { total_count: total, jobs: list.slice((page - 1) * size, page * size) };
  } });
  assert.ok(JOBS_PER_PAGE <= 60 && JOBS_PER_PAGE >= 1);
  assert.deepEqual((await allJobs(pages(jobs(80), 80), "repos/{repo}/actions/runs/1/attempts/2/jobs")).map((j) => j.id), jobs(80).map((j) => j.id), "a re-run's 80 jobs, each once");
  assert.equal((await allJobs(pages(jobs(150), 150), "repos/{repo}/actions/runs/1/jobs")).length, 150);
  assert.equal((await allJobs(pages(jobs(JOBS_PER_PAGE), undefined), "repos/{repo}/actions/runs/1/attempts/1/jobs")).length, JOBS_PER_PAGE, "exactly one full page, no count: the empty second page ends it");
  assert.equal((await allJobs(pages(jobs(JOBS_PER_PAGE - 1), JOBS_PER_PAGE - 1), "x?filter=latest")).length, JOBS_PER_PAGE - 1, "control: one short page");
});
