// The required check (qa/flake/gate.mjs): red on any failed or cancelled job, and on a job this event
// must run that did not succeed. The cases are the results GitHub gives a `needs` context: success,
// failure, cancelled, skipped. Controls: a nightly-only job skipped on a PR stays green; the same
// skip of a PR job turns it red.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gate } from "../../qa/flake/gate.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PR = ["contracts", "browser", "safari-layout"];
const needs = (over = {}) => ({
  contracts: { result: "success" },
  browser: { result: "success" },
  "safari-layout": { result: "success" },
  sweeps: { result: "skipped" },
  ...Object.fromEntries(Object.entries(over).map(([k, v]) => [k, { result: v }]))
});

test("green when every job this event must run succeeded and the rest were skipped", () => {
  assert.deepEqual(gate(needs(), PR), { ok: true, lines: [] });
});

test("red on a failed or cancelled job, required or not", () => {
  assert.deepEqual(gate(needs({ browser: "failure" }), PR).lines, ["browser: failure"]);
  assert.deepEqual(gate(needs({ "safari-layout": "cancelled" }), PR).lines, ["safari-layout: cancelled"]);
  assert.deepEqual(gate(needs({ sweeps: "failure" }), PR).lines, ["sweeps: failure"], "a job the event did not require still fails the gate when it ran red");
});

test("red when a job this event must run was skipped: that check never ran", () => {
  const out = gate(needs({ browser: "skipped" }), PR);
  assert.equal(out.ok, false);
  assert.deepEqual(out.lines, ["browser: skipped, but this event must run it"]);
  // A required job the gate does not even need cannot be judged: the list and the workflow disagree.
  assert.deepEqual(gate(needs(), [...PR, "mutation"]).lines, ["mutation: not among the jobs the gate needs"]);
});

test("the command line exits 1 and names the job when red, 0 when green", () => {
  const run = (n, req) => spawnSync(process.execPath, ["qa/flake/gate.mjs", req], { cwd: root, encoding: "utf8", env: { ...process.env, NEEDS: JSON.stringify(n) } });
  const green = run(needs(), PR.join(","));
  assert.equal(green.status, 0, green.stdout);
  assert.match(green.stdout, /quality-gate: green/);
  const red = run(needs({ browser: "skipped" }), PR.join(","));
  assert.equal(red.status, 1);
  assert.match(red.stdout, /::error::browser: skipped, but this event must run it/);
});
