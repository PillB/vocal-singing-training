// A mutant judged in a browser that plants its defect in a bundle's member (qa/mutate.mjs tryMutant, needsRebuild).
// index.html runs js/bundles/*.js, not the member files, so a defect written to js/app.js alone never reaches the
// page: the mutant "survives" with nothing tested, or, worse, a browser set reads green on a defect it never saw.
// Wrong behaviours rejected:
//   - the bundles not rebuilt after the defect is planted (the command sees the old bundle);
//   - the bundles left built from the defect after the run (the next mutant, and the tree, run a mutated page);
//   - a defect the build cannot build judged as killed or survived instead of reported;
//   - Node mutants rebuilt for nothing (their tests read the sources; hundreds of them run per CI job).
// The command here is a tiny Node script that exits 0 only when the built bundle holds the planted text, so SURVIVED
// proves the rebuild happened before it ran. It names "playwright" as an argument: that is what marks a browser run.
import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { needsRebuild, tryMutant } from "../../qa/mutate.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");

/** A tree that builds: the build scripts, esbuild, one bundle of one member, a page and a manifest, built once. */
function tree() {
  const root = mkdtempSync(path.join(tmpdir(), "vt-mutant-rebuild-"));
  for (const d of ["qa", "js"]) mkdirSync(path.join(root, d));
  for (const f of ["qa/build-bundles.mjs", "qa/asset-versions.mjs"]) copyFileSync(path.join(REPO, f), path.join(root, f));
  symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"));
  writeFileSync(path.join(root, "qa/bundles.json"), JSON.stringify({ page: "index.html", bundles: [{ name: "core", load: "page", members: ["js/a.js"] }] }));
  writeFileSync(path.join(root, "qa/asset-manifest.json"), "{}\n");
  writeFileSync(path.join(root, "js/a.js"), "window.a = 'safe-a';\n");
  writeFileSync(path.join(root, "index.html"), '<html><body><script src="js/bundles/core.js?v=0"></script></body></html>\n');
  execFileSync(process.execPath, ["qa/build-bundles.mjs"], { cwd: root, stdio: "pipe" });
  return root;
}

const bundleHas = (text) => [process.execPath, "-e", `process.exit(require('fs').readFileSync('js/bundles/core.js', 'utf8').includes(${JSON.stringify(text)}) ? 0 : 1)`, "--", "playwright"];
const snapshot = (root) => ["js/a.js", "js/bundles/core.js", "index.html", "qa/asset-manifest.json"].map((f) => readFileSync(path.join(root, f), "utf8"));

test("a browser mutant on a member is judged on a bundle built from it, and the tree is built back as it was", () => {
  const root = tree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/a.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a") };
  assert.equal(needsRebuild(m, root), true);
  assert.equal(tryMutant(m, root), "SURVIVED", "the command saw the planted text in the bundle");
  assert.deepEqual(snapshot(root), before, "the member, the bundle, its ?v= in the page and the manifest are back");
});

test("control: a Node mutant is not rebuilt for, so the same command sees the old bundle", () => {
  const root = tree();
  const m = { name: "t", file: "js/a.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a").slice(0, -2) };
  assert.equal(needsRebuild(m, root), false);
  assert.equal(tryMutant(m, root), "KILLED");
});

test("a planted defect the build cannot build is reported as UNBUILT, and the tree is put back", () => {
  const root = tree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/a.js", from: "window.a = 'safe-a';", to: "window.a = (;", cmd: bundleHas("anything") };
  assert.equal(tryMutant(m, root), "UNBUILT");
  assert.deepEqual(snapshot(root), before);
});

test("a mutant on a file in no bundle, or on the page, is not rebuilt for", () => {
  const root = tree();
  assert.equal(needsRebuild({ file: "index.html", from: "x", to: "y", cmd: bundleHas("x") }, root), false);
  assert.equal(needsRebuild({ file: "js/other.js", from: "x", to: "y", cmd: bundleHas("x") }, root), false);
  assert.equal(needsRebuild({ file: "index.html", from: "x", to: "y", also: [{ file: "js/a.js", from: "a", to: "b" }], cmd: bundleHas("x") }, root), true, "an also edit on a member counts");
});
