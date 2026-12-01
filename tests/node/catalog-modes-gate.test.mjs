// qa/check-catalog.mjs must fail an exercise whose profile names a mode nobody
// registered, or that has no profile of its own. Both used to ship silently:
// VTPracticeModes.get mounts "record only" for an unknown id, and applyProfiles
// invents a fallback profile. The gate runs here on a copy of the app with one
// planted defect each, and on the untouched copy as the control.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function copyApp() {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-catalog-"));
  for (const d of ["js", "qa", "tests/fixtures"]) cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  return dir;
}

function gate(dir) {
  const r = spawnSync(process.execPath, [path.join(dir, "qa/check-catalog.mjs")], { encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

function plant(dir, file, from, to) {
  const p = path.join(dir, file);
  const src = readFileSync(p, "utf8");
  assert.equal(src.split(from).length, 2, `anchor not unique in ${file}: ${from}`);
  writeFileSync(p, src.replace(from, to));
}

test("the catalog gate passes the app as it is (control)", () => {
  const dir = copyApp();
  try {
    const r = gate(dir);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /CATALOG_REGRESSION_PASS/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the catalog gate fails a profile that names an unregistered mode", () => {
  const dir = copyApp();
  try {
    plant(dir, "js/practice-profiles.js", '"s31-melody-memory": {\n      mode: "melodyMemory",', '"s31-melody-memory": {\n      mode: "melodyMemroy",');
    const r = gate(dir);
    assert.equal(r.code, 1, "a typo in a profile's mode passed the gate");
    assert.match(r.out, /s31-melody-memory: practice mode melodyMemroy is not registered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the catalog gate fails a mode file missing from its loaders", () => {
  const dir = copyApp();
  try {
    plant(dir, "qa/check-catalog.mjs", '    "js/modes/twang-compare.js",\n', "");
    const r = gate(dir);
    assert.equal(r.code, 1, "a lesson mode the gate never loaded passed it");
    assert.match(r.out, /s35-twang-ney: practice mode twangCompare is not registered/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the catalog gate fails an exercise with no profile of its own", () => {
  const dir = copyApp();
  try {
    plant(dir, "js/practice-profiles.js", '    "s34-i-to-a": {', '    "s34-i-to-a-old": {');
    const r = gate(dir);
    assert.equal(r.code, 1, "an exercise running on the invented fallback profile passed");
    assert.match(r.out, /s34-i-to-a: no practice profile of its own/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
