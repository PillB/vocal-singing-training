import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { REQUIRED_JOBS, incompleteJobs, resultHint } from "../../qa/ci-completion.mjs";

const expected = ["contracts","integration-focus","perf-budget","safari-layout","node-mutation","browser-contracts","mutation","safari-audio","browser","sweep-smoke"];
const green = () => Object.fromEntries(expected.map((name) => [name, { result: "success" }]));
const script = fileURLToPath(new URL("../../qa/ci-completion.mjs", import.meta.url));
const invoke = (raw) => spawnSync(process.execPath, [script], { env: { ...process.env, NEEDS_JSON: raw }, encoding: "utf8" });

test("a full successful PR passes the real completion command", () => {
  const run = invoke(JSON.stringify(green()));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /all 10 required job families succeeded/);
});

test("an incomplete or unsuccessful job blocks the real completion command", () => {
  for (const result of ["failure", "skipped", "cancelled", "abandoned", "neutral", "unknown"]) {
    const needs = green();
    needs.mutation.result = result;
    const run = invoke(JSON.stringify(needs));
    assert.equal(run.status, 1, result);
    assert.match(run.stderr, new RegExp(`mutation: ${result}`));
  }
  const acquired = green();
  acquired["safari-layout"].result = "abandoned";
  const abandoned = invoke(JSON.stringify(acquired));
  assert.equal(abandoned.status, 1);
  assert.match(abandoned.stderr, /safari-layout: abandoned — no verdict/);
  assert.match(abandoned.stderr, /not acquired by Runner of type hosted/);
  assert.equal(resultHint("success"), "");
  assert.deepEqual(incompleteJobs(green()), []);
  const missing = green();
  delete missing.browser;
  assert.deepEqual(incompleteJobs(missing), ["browser: missing"]);
  assert.equal(invoke(JSON.stringify(missing)).status, 1);
  assert.equal(invoke("not JSON").status, 1);
  assert.equal(invoke("null").status, 1);
});

function jobHeader(yaml, name) {
  const body = yaml.split(`\n  ${name}:\n`)[1] || "";
  return body.split(/\n  [\w-]+:\n/)[0].split(/\n    steps:/)[0];
}

// A required job may carry a condition only if it is true on every pull_request run: GitHub reports a skipped job as
// success, so any other condition could pass the PR aggregate unseen. sweep-smoke runs only on pull requests;
// safari-layout skips main's push runs, where no macOS runner was acquired on 8 and 9 December 2026 (docs/54).
const PR_SAFE_CONDITIONS = new Set(["github.event_name == 'pull_request'", "github.event_name != 'push'"]);

function wiringProblems(yaml) {
  const problems = [];
  const gate = jobHeader(yaml, "ci-completion");
  const names = gate.match(/\n    needs: \[([^\]]+)\]/)?.[1].split(/,\s*/) || [];
  if (JSON.stringify([...names].sort()) !== JSON.stringify([...expected].sort())) problems.push("completion dependencies");
  if (!gate.includes("always() && github.event_name == 'pull_request'")) problems.push("completion condition");
  for (const name of expected) {
    const header = jobHeader(yaml, name);
    if (!header.trim() || /^    needs:/m.test(header)) problems.push(`${name}: dependency or missing`);
    const cond = header.match(/^    if: (.*)$/m)?.[1];
    if (cond !== undefined && !PR_SAFE_CONDITIONS.has(cond)) problems.push(`${name}: conditional skip`);
  }
  return problems;
}

test("all PR job families are independently scheduled and audited", () => {
  const yaml = readFileSync(new URL("../../.github/workflows/quality.yml", import.meta.url), "utf8");
  assert.deepEqual([...REQUIRED_JOBS].sort(), [...expected].sort());
  assert.deepEqual(wiringProblems(yaml), []);
  assert.deepEqual(wiringProblems(yaml.replace("\n  mutation:\n", "\n  mutation:\n    needs: contracts\n")), ["mutation: dependency or missing"]);
  assert.deepEqual(wiringProblems(yaml.replace("needs: [contracts, ", "needs: [")), ["completion dependencies"]);
  assert.deepEqual(wiringProblems(yaml.replace("always() && github.event_name", "github.event_name")), ["completion condition"]);
  assert.deepEqual(wiringProblems(yaml.replace("    if: github.event_name != 'push'\n    runs-on: macos-latest", "    if: github.event_name == 'push'\n    runs-on: macos-latest")), ["safari-layout: conditional skip"], "a condition false on pull requests is a hidden skip");
  assert.deepEqual(wiringProblems(yaml.replace("\n  browser-contracts:\n", "\n  browser-contracts:\n    if: github.event_name != 'push'\n")), [], "the push-only skip is allowed on any required job");
  assert.deepEqual(wiringProblems(yaml.replace("\n  browser-contracts:\n", "\n  browser-contracts:\n    if: github.event_name == 'schedule'\n")), ["browser-contracts: conditional skip"]);
});
