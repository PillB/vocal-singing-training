// The PR gate (`chromium` project) must stay deterministic and bounded; the
// headed watch sweeps live in the `sweep` project. Wrong behaviour these tests
// reject: a new spec that forces a visible window (headless: false) quietly
// landing in the PR gate, which is how PR #22's shard 4 ran out of time; or a
// sweep name in the config that matches no file, so the list rots unnoticed.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const config = require("../../playwright.config.js");
const sweep = new RegExp(config.metadata.sweepSpecs);
const specs = readdirSync("tests").filter((f) => f.endsWith(".spec.js"));
const forcesHeaded = (f) => /headless:\s*false/.test(readFileSync(`tests/${f}`, "utf8"));
const project = (name) => config.projects.find((p) => p.name === name);

test("every spec that forces a visible browser is a sweep, never a PR gate test", () => {
  const headed = specs.filter(forcesHeaded);
  assert.ok(headed.length >= 5, "control: the repo does have headed sweeps to classify");
  const leaked = headed.filter((f) => !sweep.test(`tests/${f}`));
  assert.deepEqual(leaked, [], `headed specs in the PR gate: ${leaked.join(", ")}`);
});

test("each sweep pattern names a spec that exists", () => {
  const names = config.metadata.sweepSpecs.match(/\(\?:([^)]+)\)/)[1].split("|");
  const missing = names.filter((n) => !specs.includes(`${n}.spec.js`));
  assert.deepEqual(missing, []);
});

test("the gate ignores exactly the sweeps and the sweep project runs only them", () => {
  assert.equal(project("chromium").testIgnore.source, sweep.source);
  assert.equal(project("sweep").testMatch.source, sweep.source);
  const gate = specs.filter((f) => !sweep.test(`tests/${f}`));
  assert.ok(gate.length > 50, "control: most specs remain in the PR gate");
  assert.ok(gate.includes("all-flows-robust.spec.js"), "the per-exercise flow matrix gates PRs");
});

test("the gate collects specs only: Playwright loading a node:test file would run it", () => {
  // Playwright's default match, **/*.@(spec|test).?(c|m)[jt]s?(x), takes tests/node/*.test.mjs, and
  // importing a node:test file runs its tests: every chromium --list ran the Node suite (45 of 47 s).
  const match = project("chromium").testMatch;
  assert.ok(match instanceof RegExp, "the chromium project names what it collects");
  const nodeFiles = readdirSync("tests/node").filter((f) => f.endsWith(".test.mjs"));
  assert.ok(nodeFiles.length > 50, "control: there are node:test files under testDir");
  assert.ok(nodeFiles.every((f) => /\.(spec|test)\.(c|m)?[jt]sx?$/.test(f)), "control: the default match would take each of them");
  assert.deepEqual(nodeFiles.filter((f) => match.test(`/work/tests/node/${f}`)), []);
  assert.deepEqual(specs.filter((f) => !match.test(`/work/tests/${f}`)), [], "every spec is still collected");
});

test("a gate spec whose name only ends like a sweep's stays in the gate (QA FAL-09)", () => {
  // Playwright matches the absolute path. The wrong behaviour: an unanchored pattern also matches a
  // longer name, and the spec is dropped from the PR gate and run by nobody.
  assert.equal(sweep.test("/work/tests/live-mouse-demo.spec.js"), true, "control: the real sweep is a sweep");
  assert.equal(sweep.test("C:\\work\\tests\\live-mouse-demo.spec.js"), true, "control: on Windows paths too");
  assert.equal(sweep.test("/work/tests/my-live-mouse-demo.spec.js"), false, "a longer name is not the sweep");
  assert.equal(sweep.test("/work/tests/click-ui-formats-extra.spec.js"), false, "a longer name after it is not either");
});

test("CI never retries: a retry hides flakiness and re-runs timeouts at full cost", () => {
  assert.equal(config.retries, 0);
});

test("BASE_URL, VT_BASE and VT_TEST_PORT agree, so every spec tests the same server", async () => {
  const { execFileSync } = await import("node:child_process");
  const bases = (env) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ["-e", "require('./playwright.config.js'); console.log(JSON.stringify([process.env.BASE_URL || null, process.env.VT_BASE || null]))"],
        { cwd: new URL("../..", import.meta.url), env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } }
      ).toString()
    );
  assert.deepEqual(bases({}), [null, null], "the default :8765 is left to each spec's own fallback");
  assert.deepEqual(bases({ VT_TEST_PORT: "8775" }), ["http://127.0.0.1:8775", "http://127.0.0.1:8775"]);
  assert.deepEqual(bases({ BASE_URL: "https://staging.example" }), ["https://staging.example", "https://staging.example"]);
  assert.deepEqual(bases({ VT_BASE: "https://staging.example" }), ["https://staging.example", "https://staging.example"]);
  assert.deepEqual(bases({ BASE_URL: "https://a.example", VT_BASE: "https://b.example" }), ["https://a.example", "https://b.example"], "both given: neither is overwritten");
});
