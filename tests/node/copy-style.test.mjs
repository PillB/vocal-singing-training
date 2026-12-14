/**
 * The learner-copy style gate (qa/check-copy-style.mjs, AGENTS.md "Learner copy").
 *
 * Each pattern is pinned by a string it must flag and a near miss it must
 * leave alone, so a pattern that matches everything or nothing fails here.
 * The repository is then held to its baseline: new copy in a giveaway shape
 * fails, and copy that was fixed must leave the baseline.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  COPY_FILES,
  checkBaselineRef,
  compare,
  copyFindings,
  grownEntries,
  isCopy,
  readBaseline,
  scan,
  sentences,
  stringsOf
} from "../../qa/check-copy-style.mjs";

const CASES = [
  ["en-not-but", "Breathing is not a trick, but a habit you build.", "Breathe low, but keep the shoulders still."],
  ["en-isnt-its", "A high note is not a pushed note — it is another placement.", "A high note is placed higher in the mask."],
  ["en-not-about", "It's not about volume.", "Volume comes later in the week."],
  ["en-tail-not", "Scores are a compass, not a judgment.", "Scores show how the take went."],
  ["es-no-sino", "No es fuerza sino apoyo.", "Usa apoyo y deja la fuerza para después."],
  ["es-no-es-es", "Emparejar no es imitar; es acercarte.", "Emparejar es acercarte a la nota."],
  ["es-tail-no", "Es una estimación, no un diagnóstico.", "Gratis, sin tarjeta, no hace falta cuenta."]
];

test("each sentence shape is flagged in its example and not in its near miss", () => {
  for (const [id, bad, good] of CASES) {
    assert.ok(copyFindings(bad).includes(id), `${id} should flag: ${bad}`);
    assert.ok(!copyFindings(good).includes(id), `${id} should pass: ${good}`);
  }
});

test("three short sentences in a row are staccato; two are not, and a long one breaks the run", () => {
  assert.ok(copyFindings("Breathe in. Hold it. Let go.").includes("staccato"));
  assert.ok(!copyFindings("Breathe in. Hold it for four counts, then let the air out slowly.").includes("staccato"));
  assert.ok(!copyFindings("Breathe in. Hold it. Then let the air out slowly over eight counts. Rest.").includes("staccato"));
  assert.deepEqual(sentences("Uno. Dos? Tres… cuatro"), ["Uno.", "Dos?", "Tres…", "cuatro"]);
});

test("one-word sentences reach the staccato check: 'Breathe. Hold. Release.' is copy and a run", () => {
  for (const text of ["Breathe. Hold. Release.", "Inhala. Sostén. Exhala.", "Listen! Sing? Rest…"]) {
    assert.equal(isCopy(text), true, text);
    assert.ok(copyFindings(text).includes("staccato"), text);
  }
  // Controls: two one-word sentences are not a run, and a dot with no space is an id
  assert.ok(!copyFindings("Breathe. Hold.").includes("staccato"));
  assert.equal(isCopy("ex.stageGuideLabel"), false);
  assert.equal(isCopy("Hold."), false);
});

test("ids, paths and single words are not copy; a phrase is", () => {
  assert.equal(isCopy("practice.live"), false);
  assert.equal(isCopy("js/voice-finder.js"), false);
  assert.equal(isCopy("https://example.com/a b"), false);
  assert.equal(isCopy("Listo"), false);
  assert.equal(isCopy("Sin micrófono"), true);
});

test("strings are read by the parser: comments are not copy, template text is", () => {
  const source = '// "Scores are a compass, not a judgment."\nconst a = "Plain line.";\nconst b = `It\'s not about ${x} at all`;\n/* "No es X, sino Y" */';
  const found = stringsOf(source);
  assert.ok(found.includes("Plain line."));
  assert.ok(found.some((s) => s.startsWith("It's not about")));
  assert.ok(!found.some((s) => s.includes("compass")), "a comment is not copy");
  assert.ok(!found.some((s) => s.includes("sino")), "a block comment is not copy");
});

test("the repository's learner copy adds nothing to the baseline, and the baseline holds nothing fixed", () => {
  const found = scan((file) => readFileSync(file, "utf8"));
  const { fresh, stale } = compare(found, readBaseline());
  assert.deepEqual(fresh, [], "new copy in a giveaway shape; reword it (AGENTS.md, Learner copy)");
  assert.deepEqual(stale, [], "copy was fixed; run node qa/check-copy-style.mjs --prune-baseline");
});

test("control: a planted contrast frame is reported as new, and a fixed string as stale", () => {
  const real = (file) => readFileSync(file, "utf8");
  const planted = (file) =>
    file === "js/i18n.js" ? `${real(file)}\nvar planted = "Singing is not shouting, but placing the sound.";` : real(file);
  const { fresh } = compare(scan(planted), readBaseline());
  assert.deepEqual(fresh.map((f) => [f.file, f.pattern]), [["js/i18n.js", "en-not-but"]]);

  const baseline = readBaseline();
  const gone = { ...baseline[0], text: `${baseline[0].text} (rewritten)` };
  const { stale } = compare(scan(real), [...baseline, gone]);
  assert.deepEqual(stale, [gone]);
  assert.ok(COPY_FILES.includes(baseline[0].file));
});

function gitRepo(baseline) {
  const root = mkdtempSync(path.join(os.tmpdir(), "copy-ref-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  mkdirSync(path.join(root, "qa"));
  if (baseline) writeFileSync(path.join(root, "qa/copy-style-baseline.json"), JSON.stringify(baseline));
  else writeFileSync(path.join(root, "README"), "x");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  return root;
}

test("the baseline may only shrink against the base revision: an added exemption fails", () => {
  const a = { file: "js/i18n.js", pattern: "en-not-but", text: "Old copy is not new, but old." };
  const b = { file: "js/i18n.js", pattern: "en-not-but", text: "New copy is not fine, but exempted." };
  assert.deepEqual(grownEntries([a], [a, b]), [b]);
  assert.deepEqual(grownEntries([a, b], [a]), [], "a shrunk baseline grew nothing");
  const root = gitRepo([a]);
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(checkBaselineRef("HEAD", [a, b], root), false, "an exemption added beside new copy passed");
    // Controls: the same baseline and a smaller one pass
    assert.equal(checkBaselineRef("HEAD", [a], root), true);
    assert.equal(checkBaselineRef("HEAD", [], root), true);
  } finally {
    console.log = log;
    rmSync(root, { recursive: true, force: true });
  }
});

test("the shrink-only check fails closed on a ref it cannot read, and bootstraps on a base with no baseline", () => {
  const root = gitRepo(null);
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(checkBaselineRef("origin/does-not-exist", [], root), false, "an unresolvable ref skipped the check");
    assert.equal(checkBaselineRef("", [], root), false, "an empty ref skipped the check");
    assert.equal(checkBaselineRef(undefined, [], root), false, "a missing ref skipped the check");
    assert.equal(checkBaselineRef("HEAD", [{ file: "f", pattern: "p", text: "t" }], root), true, "a base with no baseline bootstraps");
  } finally {
    console.log = log;
    rmSync(root, { recursive: true, force: true });
  }
});

test("CI runs the shrink-only check against the pull request's base branch", () => {
  const wf = readFileSync(".github/workflows/quality.yml", "utf8");
  const step = wf.match(/- name: [^\n]*copy[^\n]*baseline[^\n]*\n([\s\S]*?)(?=\n\s*- (?:name|run|uses):)/i);
  assert.ok(step, "no copy baseline step in quality.yml");
  assert.match(step[1], /if: github\.event_name == 'pull_request'/);
  assert.match(step[1], /BASE_REF: \$\{\{ github\.base_ref \}\}/);
  assert.match(step[1], /run: node qa\/check-copy-style\.mjs --baseline-ref "origin\/\$BASE_REF"/);
});
