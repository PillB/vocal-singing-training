/**
 * The study kit's mutation set runs on every `npm run test:core`: each
 * planted defect (qa/eval/mutate-study.mjs, ST1 onwards) must turn its test
 * red. Mutants are applied to a temporary copy of the kit, never to the
 * working tree, so this file can run beside every other test.
 *
 * Wrong behaviour this catches: a test that stays green when the statistic it
 * guards is broken (a tautology), and a mutant whose anchor no longer exists
 * after a refactor (it would otherwise retire silently).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { STUDY_MUTANTS, baseline, judgeAll, applyMutant, makeCopy, passes } from "../../qa/eval/mutate-study.mjs";
import { rmSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

test("every test file the set uses is green on an unmutated copy", async () => {
  const base = await baseline();
  assert.ok(Object.keys(base).length >= 6, JSON.stringify(base));
  for (const [spec, ok] of Object.entries(base)) assert.equal(ok, true, `${spec} is red before any mutant`);
});

test("the harness sees a red child run as red (a nested node --test must not report to this one)", async () => {
  const dir = makeCopy();
  try {
    const spec = "tests/node/randomise.test.mjs";
    assert.equal(await passes(dir, spec), true);
    writeFileSync(path.join(dir, spec), 'import test from "node:test";\ntest("red", () => { throw new Error("planted"); });\n');
    assert.equal(await passes(dir, spec), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every planted defect turns its test red", { timeout: 300000 }, async () => {
  assert.ok(STUDY_MUTANTS.length >= 56);
  const ids = STUDY_MUTANTS.map((m) => m.name.split(" ")[0]);
  assert.equal(new Set(ids).size, ids.length, "mutant ids are unique");
  const results = await judgeAll();
  const bad = results.filter((r) => r.result !== "KILLED");
  assert.deepEqual(bad, [], bad.map((r) => `${r.result} ${r.name}`).join("\n"));
});

test("a mutant is applied to the copy only, and a stale anchor is reported, not skipped", () => {
  const m = STUDY_MUTANTS[0];
  const before = readFileSync(path.resolve(m.file), "utf8");
  const dir = makeCopy();
  try {
    assert.equal(applyMutant(m, dir), true);
    assert.notEqual(readFileSync(path.join(dir, m.file), "utf8"), before);
    assert.equal(readFileSync(path.resolve(m.file), "utf8"), before, "the working tree is untouched");
    assert.equal(applyMutant({ ...m, from: "no such text anywhere" }, dir), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
