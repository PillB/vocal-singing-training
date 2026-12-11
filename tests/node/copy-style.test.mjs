/**
 * The learner-copy style gate (qa/check-copy-style.mjs, AGENTS.md "Learner copy").
 *
 * Each pattern is pinned by a string it must flag and a near miss it must
 * leave alone, so a pattern that matches everything or nothing fails here.
 * The repository is then held to its baseline: new copy in a giveaway shape
 * fails, and copy that was fixed must leave the baseline.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  COPY_FILES,
  compare,
  copyFindings,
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
