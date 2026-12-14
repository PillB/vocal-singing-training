// No test file imports another test file.
//
// Playwright collects every file under tests/ that its testMatch names. The chromium project sets no testMatch,
// so it takes Playwright's default, **/*.@(spec|test).?(c|m)[jt]s?(x), which names the Node tests too. A collected
// file that imports another collected file stops the whole collection ("should not import test file"), so every
// browser job fails before one browser test runs, while every Node run of the same files passes. That is how
// PR #68's four browser jobs failed: exercise-evidence.test.mjs imported the gate's rules from
// evidence-ledger.test.mjs. Shared rules live in a module that is not a test (evidence-gate.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TESTS = fileURLToPath(new URL("..", import.meta.url));
// Playwright's default testMatch, as a pattern over one file name.
export const COLLECTED = /\.(?:spec|test)\.[cm]?[jt]sx?$/;
// `from "x"`, `import "x"`, `import("x")` and `require("x")`.
const SPECIFIERS = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g;

/** The relative imports in a file's source that name a file Playwright would collect. */
export function testImports(source) {
  return [...String(source).matchAll(SPECIFIERS)].map((m) => m[1]).filter((s) => s.startsWith(".") && COLLECTED.test(s));
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name === "node_modules" || d.name.startsWith(".")) return [];
    const full = path.join(dir, d.name);
    return d.isDirectory() ? walk(full) : [full];
  });
}

test("no test file imports another test file, which would stop Playwright collecting any", () => {
  const files = walk(TESTS).filter((f) => COLLECTED.test(f));
  const node = files.filter((f) => f.includes(`${path.sep}node${path.sep}`));
  assert.ok(files.length >= 200 && node.length >= 50, `control: the test files were found (${files.length}, ${node.length} Node)`);
  const found = files.flatMap((f) => testImports(readFileSync(f, "utf8")).map((s) => `${path.relative(TESTS, f)} imports ${s}`));
  assert.deepEqual(found, []);
});

test("control: each way of importing a test file is seen, and helpers and packages pass", () => {
  // Built from parts, so that this file's own source never holds the import it plants.
  const T = ".test.mjs";
  assert.deepEqual(testImports('import { cardProblems } from "./evidence-ledger' + T + '";'), ["./evidence-ledger" + T]);
  assert.deepEqual(testImports('import "./a.spec' + '.js";\nconst b = require("../node/b' + T + '");\nawait import("./c' + T + '");'), [
    "./a.spec.js",
    "../node/b" + T,
    "./c" + T
  ]);
  assert.deepEqual(testImports('import { cardProblems } from "./evidence-gate.mjs";\nimport test from "node:test";\nconst { boot } = require("./helpers/e2e");'), []);
  assert.ok(COLLECTED.test("tests/node/x" + T) && COLLECTED.test("tests/y.spec.js") && !COLLECTED.test("tests/node/evidence-gate.mjs"), "control: the pattern is Playwright's");
});
