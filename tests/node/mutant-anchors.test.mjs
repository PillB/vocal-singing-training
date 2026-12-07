// Every planted defect must find its place. A mutant whose anchor no longer occurs exactly once in its file
// fails its set as ANCHOR, but only when that set's CI job reaches it: for a browser set, up to half an hour
// in, and a fix that reshapes the code its mutants point at learns it only then (PR #54: three Mercado Pago
// toast mutants still pointed at the claim toast a fix had rewritten). This reads every anchor through the
// runner's own rule (qa/mutate.mjs mutatedTexts), in a second, in the contracts job.
//
// A mutant that finds its place can still leave code that no longer parses: a test that loads the file then fails
// whatever it checks, and the mutant is "killed" for a syntax error. SY55 was, for a round, after an edit next to its
// anchor left it an `else` with no `if` (RV4-XT-2). The runner refuses such a mutant as SYNTAX, and every mutant is
// read through that rule here too (qa/mutate.mjs brokenSyntax): a script must still parse as a script, a module as
// a module.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const { MUTANTS, mutatedTexts, brokenSyntax, tryMutant } = await import("../../qa/mutate.mjs");

test("every mutant's anchor occurs exactly once in the text it edits", () => {
  const lost = [];
  let read = 0;
  for (const [set, rows] of Object.entries(MUTANTS)) {
    for (const m of rows) {
      if (!m.file) continue;
      read += 1;
      if (!mutatedTexts(m)) lost.push(`${set}: ${m.name}`);
    }
  }
  assert.ok(read > 1000, `control: the mutants are read (${read})`);
  assert.deepEqual(lost, [], "these mutants point at text that is gone or repeated: anchor them on the code as it is now");
});

test("control: an anchor that is gone, or found twice, is reported, and one found once is applied", () => {
  assert.equal(mutatedTexts({ file: "js/license.js", from: "a text no file has, \u0000", to: "" }), null, "gone");
  assert.equal(mutatedTexts({ file: "js/license.js", from: "function ", to: "" }), null, "found many times");
  const once = mutatedTexts({ file: "js/license.js", from: "const APPLY = Reflect.apply;", to: "const APPLY = null;" });
  assert.ok(once, "found once");
  assert.ok([...once.values()][0].includes("const APPLY = null;"), "and applied");
  // A second edit to the same file is looked for in what the first one left.
  const chained = { file: "js/license.js", from: "const APPLY = Reflect.apply;", to: "const APPLY = Reflect.apply; // one", also: [{ file: "js/license.js", from: "Reflect.apply; // one", to: "null;" }] };
  assert.ok(mutatedTexts(chained), "an `also` edit anchored on the first edit's text applies");
});

test("every mutant's code still parses as it did: a script as a script, a module as a module (RV4-XT-2)", () => {
  const broken = [];
  let read = 0;
  for (const [set, rows] of Object.entries(MUTANTS)) {
    for (const m of rows) {
      if (!m.file) continue;
      read += 1;
      const files = brokenSyntax(m);
      if (files.length) broken.push(`${set}: ${m.name} (${files.join(", ")})`);
    }
  }
  assert.ok(read > 1000, `control: the mutants are read (${read})`);
  assert.deepEqual(broken, [], "these mutants leave code that does not parse: their KILLED proves only that the file cannot load");
});

test("control: an edit that breaks a script or a module is reported, and one that keeps it parsing is not (RV4-XT-2)", () => {
  // SY55's shape on 97bcc53: the `if` of an if/else-if replaced by a statement, the `else` left with no `if`.
  const script = { file: "js/license.js", from: "const APPLY = Reflect.apply;", to: "const APPLY = Reflect.apply; else void 0;" };
  assert.deepEqual(brokenSyntax(script), ["js/license.js"], "a script left with an else and no if");
  assert.deepEqual(brokenSyntax({ ...script, to: "const APPLY = null;" }), [], "a script still parsing");
  // A worker file is a module: read as a script, every mutant of it would be reported.
  const mod = { file: "workers/entitlements/src/limits.js", from: "export const MAX_BODY_BYTES = 1048576;", to: "export const MAX_BODY_BYTES = 1048577;" };
  assert.deepEqual(brokenSyntax(mod), [], "a module still parsing, export and all");
  assert.deepEqual(brokenSyntax({ ...mod, to: "export const MAX_BODY_BYTES = ;" }), ["workers/entitlements/src/limits.js"], "a module that no longer parses");
});

/** A tree of one script, and a command that exits 1: any mutant it runs is KILLED. */
function redTree() {
  const root = mkdtempSync(path.join(tmpdir(), "mutant-syntax-"));
  writeFileSync(path.join(root, "a.js"), "if (globalThis.x) globalThis.y = 1;\nelse if (globalThis.z) globalThis.y = 2;\n");
  return { root, cmd: [process.execPath, "-e", "process.exit(1)"] };
}

test("the runner refuses a mutant whose code no longer parses as SYNTAX, not KILLED, and writes nothing (RV4-XT-2)", () => {
  const { root, cmd } = redTree();
  const before = readFileSync(path.join(root, "a.js"), "utf8");
  assert.equal(tryMutant({ file: "a.js", from: "if (globalThis.x) globalThis.y = 1;", to: "void 0;", cmd }, root), "SYNTAX");
  assert.equal(readFileSync(path.join(root, "a.js"), "utf8"), before, "the file is as it was");
});

test("control: the same command kills a mutant whose code still parses (RV4-XT-2)", () => {
  const { root, cmd } = redTree();
  assert.equal(tryMutant({ file: "a.js", from: "if (globalThis.x) globalThis.y = 1;", to: "if (globalThis.x) void 0;", cmd }, root), "KILLED");
});
