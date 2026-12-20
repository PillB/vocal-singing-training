// A mutant judged in a browser that plants its defect in a bundle's member (qa/mutate.mjs tryMutant, needsRebuild).
// index.html runs js/bundles/*.js, not the member files, so a defect written to js/app.js alone never reaches the
// page: the mutant "survives" with nothing tested, or, worse, a browser set reads green on a defect it never saw.
// Wrong behaviours rejected:
//   - the bundles not rebuilt after the defect is planted (the command sees the old bundle);
//   - the bundles left built from the defect after the run (the next mutant, and the tree, run a mutated page);
//   - a defect the build cannot build judged as killed or survived instead of reported;
//   - Node mutants rebuilt for nothing (their tests read the sources; hundreds of them run per CI job);
//   - a mutant planted for a check that runs its own command (qa/check-safari-selector.sh, SL1 on a stylesheet in
//     css/bundles/app.css) written to its member alone: the page never shows it, SL1 "survives", and CI reads red for a
//     defect it never saw (PR #76's first safari-layout run);
//   - a defect planted in the source of a member written from it (qa/bundles.json "derived": js/exercises-data.js
//     for js/exercises-catalog.js and js/exercises-guides.js) built without running its script again, so the page
//     runs the member as it was and the mutant survives unseen;
//   - a defect planted in such a member itself (D119) wiped by writing the member again from its source.
// The command here is a tiny Node script that exits 0 only when the built bundle holds the planted text, so SURVIVED
// proves the rebuild happened before it ran. It names "playwright" as an argument: that is what marks a browser run.
import test from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { MUTANTS, needsRebuild, plantMutant, tryMutant } from "../../qa/mutate.mjs";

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
  // It parses (so the parse check lets it through), and esbuild refuses it: the build stops on a warning.
  const root = tree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/a.js", from: "window.a = 'safe-a';", to: "window.a = { k: 1, k: 2 };", cmd: bundleHas("anything") };
  assert.equal(tryMutant(m, root), "UNBUILT");
  assert.deepEqual(snapshot(root), before);
});

test("a planted defect that no longer parses is SYNTAX before any build, and nothing is written", () => {
  const root = tree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/a.js", from: "window.a = 'safe-a';", to: "window.a = (;", cmd: bundleHas("anything") };
  assert.equal(tryMutant(m, root), "SYNTAX");
  assert.throws(() => plantMutant(m, root), /js\/a\.js unparseable/);
  assert.deepEqual(snapshot(root), before);
});

test("a mutant on a file in no bundle, or on the page, is not rebuilt for", () => {
  const root = tree();
  assert.equal(needsRebuild({ file: "index.html", from: "x", to: "y", cmd: bundleHas("x") }, root), false);
  assert.equal(needsRebuild({ file: "js/other.js", from: "x", to: "y", cmd: bundleHas("x") }, root), false);
  assert.equal(needsRebuild({ file: "index.html", from: "x", to: "y", also: [{ file: "js/a.js", from: "a", to: "b" }], cmd: bundleHas("x") }, root), true, "an also edit on a member counts");
});

test("a mutant planted for a check of its own reaches the bundle the page runs", () => {
  const root = tree();
  const m = { name: "t", file: "js/a.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a") };
  assert.equal(plantMutant(m, root), true);
  assert.match(readFileSync(path.join(root, "js/a.js"), "utf8"), /bad-a/);
  assert.match(readFileSync(path.join(root, "js/bundles/core.js"), "utf8"), /bad-a/, "the bundle was built from the planted member");
});

test("control: the same edit written to the member alone leaves the bundle as it was, so the test above can fail", () => {
  const root = tree();
  const bundle = readFileSync(path.join(root, "js/bundles/core.js"), "utf8");
  writeFileSync(path.join(root, "js/a.js"), "window.a = 'bad-a';\n");
  assert.equal(readFileSync(path.join(root, "js/bundles/core.js"), "utf8"), bundle);
  assert.doesNotMatch(bundle, /bad-a/);
});

test("a mutant whose anchor is lost plants nothing", () => {
  const root = tree();
  const before = snapshot(root);
  assert.equal(plantMutant({ name: "t", file: "js/a.js", from: "not-there", to: "bad-a", cmd: bundleHas("bad-a") }, root), false);
  assert.deepEqual(snapshot(root), before);
});

test("the Safari selector mutant plants its defect in a member of the stylesheet bundle, so its check must rebuild", () => {
  const sl1 = MUTANTS["safari-layout"][0];
  assert.equal(sl1.file, "css/site-version.css");
  assert.equal(needsRebuild(sl1, REPO), true, "SL1 is judged in a browser on a member of css/bundles/app.css");
  assert.match(readFileSync(path.join(REPO, "qa/check-safari-selector.sh"), "utf8"), /plantMutant\(MUTANTS\['safari-layout'\]\[0\]\)/, "the check plants SL1 through plantMutant");
});

/** The tree above, with js/a.js written from js/src.js by qa/gen.mjs, as qa/bundles.json "derived" says (or not). */
function derivedTree(listed = true) {
  const root = tree();
  writeFileSync(path.join(root, "js/src.js"), "window.a = 'safe-a';\n");
  writeFileSync(path.join(root, "qa/gen.mjs"), "import fs from 'node:fs';\nfs.writeFileSync('js/a.js', fs.readFileSync('js/src.js', 'utf8'));\n");
  const cfg = JSON.parse(readFileSync(path.join(root, "qa/bundles.json"), "utf8"));
  if (listed) cfg.derived = [{ from: "js/src.js", by: "qa/gen.mjs", writes: ["js/a.js"] }];
  writeFileSync(path.join(root, "qa/bundles.json"), JSON.stringify(cfg));
  execFileSync(process.execPath, ["qa/build-bundles.mjs"], { cwd: root, stdio: "pipe" });
  return root;
}

test("a browser mutant on a derived member's source is judged on the member written again and built, and the tree is put back", () => {
  const root = derivedTree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/src.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a") };
  assert.equal(needsRebuild(m, root), true);
  assert.equal(tryMutant(m, root), "SURVIVED", "the command saw the source's planted text in the bundle");
  assert.deepEqual(snapshot(root), before, "the member written from the source, the bundle and the page are back");
  assert.equal(readFileSync(path.join(root, "js/src.js"), "utf8"), "window.a = 'safe-a';\n");
});

test("control: the same source not listed as derived is not rebuilt for, so the command sees the old bundle", () => {
  const root = derivedTree(false);
  const m = { name: "t", file: "js/src.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a") };
  assert.equal(needsRebuild(m, root), false);
  assert.equal(tryMutant(m, root), "KILLED");
});

test("a mutant planted in a derived member itself stays planted: its script is not run over it", () => {
  const root = derivedTree();
  const before = snapshot(root);
  const m = { name: "t", file: "js/a.js", from: "safe-a", to: "bad-a", cmd: bundleHas("bad-a") };
  assert.equal(tryMutant(m, root), "SURVIVED", "the bundle holds the member's planted text, not the source's");
  assert.deepEqual(snapshot(root), before);
});

test("a browser mutant on a derived member's script is rebuilt for", () => {
  const root = derivedTree();
  const m = { name: "t", file: "qa/gen.mjs", from: "fs.readFileSync('js/src.js', 'utf8')", to: "\"window.a = 'bad-a';\"", cmd: bundleHas("bad-a") };
  assert.equal(needsRebuild(m, root), true);
  assert.equal(tryMutant(m, root), "SURVIVED");
});

test("every derived member in the repository is written by a script run in npm run assets:bump and checked in npm run lint", () => {
  const cfg = JSON.parse(readFileSync(path.join(REPO, "qa/bundles.json"), "utf8"));
  const scripts = JSON.parse(readFileSync(path.join(REPO, "package.json"), "utf8")).scripts;
  const members = new Set(cfg.bundles.flatMap((b) => b.members));
  assert.ok(cfg.derived.length >= 3, "control: the Spanish catalog, the English split and the kept voice result");
  for (const d of cfg.derived) {
    assert.ok(d.writes.every((f) => members.has(f)), `${d.by} writes bundle members`);
    assert.ok(scripts["assets:bump"].split(" && ").indexOf(`node ${d.by}`) >= 0 && scripts["assets:bump"].indexOf(`node ${d.by}`) < scripts["assets:bump"].indexOf("qa/build-bundles.mjs"), `${d.by} runs before the build`);
    assert.ok(scripts.lint.includes(`node ${d.by} --check`), `${d.by} --check is in lint`);
  }
});
