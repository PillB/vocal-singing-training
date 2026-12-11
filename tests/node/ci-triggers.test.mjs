// Which events start the deployed-site check and the macOS WebKit job, read from the workflow files and evaluated
// against event payloads shaped like GitHub's, so a condition that reads right but admits the wrong event fails here.
//
// Observed root causes (2026-12-11, docs/54):
// - live-pages.yml listened only to workflow_run on "pages build and deployment", GitHub's dynamic Pages workflow, and
//   never ran on its own after 28 November while main kept deploying.
// - safari-layout on main's push runs of 8 and 9 December was cancelled with no step run: no macOS arm64 runner was
//   acquired. main went red with no defect found.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");

/** The text of one top-level job, up to the next job at the same indent. */
function jobText(yaml, name) {
  const start = yaml.indexOf(`\n  ${name}:\n`);
  assert.ok(start >= 0, `job ${name} not found`);
  const rest = yaml.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

/** The job's `if:` expression, single line or a folded `>-` block. */
function jobIf(job) {
  const lines = job.split("\n");
  const at = lines.findIndex((l) => /^ {4}if:/.test(l));
  if (at < 0) return null;
  const head = lines[at].replace(/^ {4}if:\s*/, "");
  if (head !== ">-") return head;
  const body = [];
  for (const l of lines.slice(at + 1)) {
    if (!/^ {6}/.test(l)) break;
    body.push(l.trim());
  }
  return body.join(" ");
}

/**
 * A small evaluator for the subset of GitHub's expression syntax these conditions use: paths into the context,
 * single-quoted strings, ==, !=, &&, || and parentheses. Comparisons of strings ignore case, as GitHub's do.
 * Anything else throws, so a condition that grows past this subset fails loudly instead of evaluating wrong.
 */
export function evaluate(expr, ctx) {
  const tokens = expr.match(/\s*(\|\||&&|==|!=|\(|\)|'[^']*'|[A-Za-z_][\w.-]*)\s*/g)?.map((t) => t.trim()) ?? [];
  if (tokens.join("") !== expr.replace(/\s+/g, "")) throw new Error(`unsupported expression: ${expr}`);
  let i = 0;
  const value = (t) => {
    if (t.startsWith("'")) return t.slice(1, -1);
    if (t === "true" || t === "false") return t === "true";
    return t.split(".").reduce((o, k) => (o == null ? undefined : o[k]), ctx);
  };
  const eq = (a, b) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const primary = () => {
    const t = tokens[i++];
    if (t === "(") { const v = or(); if (tokens[i++] !== ")") throw new Error("missing )"); return v; }
    const left = value(t);
    if (tokens[i] === "==" || tokens[i] === "!=") { const op = tokens[i++]; const right = value(tokens[i++]); return op === "==" ? eq(left, right) : !eq(left, right); }
    return left;
  };
  const and = () => { let v = primary(); while (tokens[i] === "&&") { i++; const r = primary(); v = v && r; } return v; };
  const or = () => { let v = and(); while (tokens[i] === "||") { i++; const r = and(); v = v || r; } return v; };
  const result = or();
  if (i !== tokens.length) throw new Error(`trailing tokens in: ${expr}`);
  return Boolean(result);
}

const ctxFor = (event_name, event = {}) => ({ github: { event_name, event, repository: "PillB/vocal-singing-training" }, inputs: {} });

test("the evaluator itself: precedence, case-insensitive strings and missing paths", () => {
  assert.equal(evaluate("a == 'x' || b == 'y' && c == 'z'", { a: "q", b: "y", c: "z" }), true);
  assert.equal(evaluate("(a == 'x' || b == 'y') && c == 'z'", { a: "x", b: "n", c: "n" }), false);
  assert.equal(evaluate("a.b.c == 'X'", { a: { b: { c: "x" } } }), true);
  assert.equal(evaluate("a.missing == 'x'", { a: {} }), false);
  assert.throws(() => evaluate("contains(a, 'x')", {}), /unsupported|trailing/);
});

test("deployed-site check starts on the Pages build and on the deployment's success, and on nothing in between", () => {
  const yaml = read("live-pages.yml");
  const on = yaml.slice(yaml.indexOf("\non:\n"), yaml.indexOf("\npermissions:"));
  assert.match(on, /\n {2}page_build:\n/, "page_build is a trigger");
  assert.match(on, /\n {2}deployment_status:\n/, "deployment_status is a trigger");
  const cond = jobIf(jobText(yaml, "live-pages"));
  assert.ok(cond, "the job keeps a condition");
  const cases = [
    ["a manual dispatch", ctxFor("workflow_dispatch"), true],
    ["a finished Pages build", ctxFor("page_build", { build: { status: "built", commit: "a".repeat(40) } }), true],
    ["a Pages build that errored", ctxFor("page_build", { build: { status: "errored" } }), false],
    ["the deployment's success", ctxFor("deployment_status", { deployment_status: { state: "success" }, deployment: { environment: "github-pages", sha: "b".repeat(40) } }), true],
    ["the deployment still in progress", ctxFor("deployment_status", { deployment_status: { state: "in_progress" }, deployment: { environment: "github-pages" } }), false],
    ["another environment's success", ctxFor("deployment_status", { deployment_status: { state: "success" }, deployment: { environment: "preview" } }), false],
    ["a push", ctxFor("push", {}), false]
  ];
  for (const [label, ctx, expected] of cases) assert.equal(evaluate(cond, ctx), expected, `${label}: expected ${expected}`);
});

test("a deployment's in-between reports cannot cancel the check in flight: concurrency sits on the job", () => {
  const yaml = read("live-pages.yml");
  assert.doesNotMatch(yaml, /^concurrency:/m, "no workflow-level concurrency: a skipped run would still cancel a running one");
  const job = jobText(yaml, "live-pages");
  assert.match(job, /\n {4}concurrency:\n {6}group: deployed-pages-verification-/);
  assert.match(job, /\n {6}cancel-in-progress: true\n/);
  const minutes = Number(job.match(/\n {4}timeout-minutes: (\d+)/)?.[1]);
  const wait = Number(job.match(/LIVE_RELEASE_WAIT_SECONDS: \$\{\{ github\.event_name != 'workflow_dispatch' && '(\d+)' \|\| '0' \}\}/)?.[1]);
  assert.ok(wait >= 300, `a build event waits at least 5 minutes for the deployment (found ${wait}s)`);
  assert.ok(minutes * 60 >= wait + 10 * 60, `the job leaves 10 minutes beyond the wait (${minutes} min for a ${wait}s wait)`);
});

test("macOS WebKit layout skips main's push runs and still gates pull requests and the nightly", () => {
  const yaml = read("quality.yml");
  const cond = jobIf(jobText(yaml, "safari-layout"));
  assert.ok(cond, "safari-layout has a condition");
  assert.equal(evaluate(cond, ctxFor("push")), false, "skipped on a push to main");
  for (const ev of ["pull_request", "schedule", "workflow_dispatch"]) assert.equal(evaluate(cond, ctxFor(ev)), true, `runs on ${ev}`);
  const on = yaml.slice(yaml.indexOf("\non:\n"), yaml.indexOf("\npermissions:"));
  assert.match(on, /\n {2}pull_request:/);
  assert.match(on, /\n {2}schedule:/);
  assert.match(jobText(yaml, "ci-completion"), /needs: \[[^\]]*\bsafari-layout\b/, "the PR aggregate still requires it");
});
