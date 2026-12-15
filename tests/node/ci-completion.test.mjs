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

/** The one condition a required job may carry: a draft PR skips it, and ci-completion is red for the skip. */
const DRAFT_IF = "if: github.event.pull_request.draft != true";

/**
 * Why a completion condition other than `!cancelled() && <a PR>` is wrong. With no status function it is
 * success() and the gate is skipped after a failure, a skip reading as success; with always() a cancelled run's
 * gate still waits for a runner and holds the next run's concurrency group (ledger section 16).
 */
function gateConditionProblem(cond) {
  if (cond.includes("always()")) return "completion condition: a cancelled run's gate waits for a runner";
  return "completion condition";
}

function wiringProblems(yaml) {
  const problems = [];
  const gate = jobHeader(yaml, "ci-completion");
  const names = gate.match(/\n    needs: \[([^\]]+)\]/)?.[1].split(/,\s*/) || [];
  if (JSON.stringify([...names].sort()) !== JSON.stringify([...expected].sort())) problems.push("completion dependencies");
  const cond = gate.match(/(?:^|\n) {4}if: \$\{\{ (.+) \}\}/)?.[1] ?? "";
  if (cond !== "!cancelled() && github.event_name == 'pull_request'") problems.push(gateConditionProblem(cond));
  for (const name of expected) {
    const header = jobHeader(yaml, name);
    if (!header.trim() || /^    needs:/m.test(header)) problems.push(`${name}: dependency or missing`);
    const ifs = header.match(/^    if: .*$/gm) || [];
    if (name !== "sweep-smoke" && ifs.some((line) => line.trim() !== DRAFT_IF)) problems.push(`${name}: conditional skip`);
  }
  return problems;
}

test("all PR job families are independently scheduled and audited", () => {
  const yaml = readFileSync(new URL("../../.github/workflows/quality.yml", import.meta.url), "utf8");
  assert.deepEqual([...REQUIRED_JOBS].sort(), [...expected].sort());
  assert.deepEqual(wiringProblems(yaml), []);
  assert.deepEqual(wiringProblems(yaml.replace("\n  mutation:\n", "\n  mutation:\n    needs: contracts\n")), ["mutation: dependency or missing"]);
  assert.deepEqual(wiringProblems(yaml.replace("needs: [contracts, ", "needs: [")), ["completion dependencies"]);
  assert.deepEqual(wiringProblems(yaml.replace("!cancelled() && github.event_name", "github.event_name")), ["completion condition"], "skipped after an upstream failure");
  assert.deepEqual(wiringProblems(yaml.replace("!cancelled() && github.event_name", "always() && github.event_name")), ["completion condition: a cancelled run's gate waits for a runner"]);
  assert.deepEqual(wiringProblems(yaml.replace("  mutation:\n    runs-on: ubuntu-24.04\n", "  mutation:\n    runs-on: ubuntu-24.04\n    if: github.event_name == 'push'\n")), ["mutation: conditional skip"], "any condition but the draft one is a skip");
});
