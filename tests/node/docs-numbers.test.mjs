/**
 * One number, one document under docs/ (qa/check-docs-numbers.mjs).
 *
 * Each rule is pinned by a planted listing it must fail and a near miss it
 * must pass, so a check that flags everything or nothing fails here. The
 * repository is then held to the rule, and LEGACY is pinned to the four pairs
 * that were on main when the check came in, so it can only shrink.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { LEGACY, check, docsEntries, duplicates, numberOf } from "../../qa/check-docs-numbers.mjs";

// The legacy duplicates as they were on main (eb55f1a, 2026-12-14). LEGACY may drop entries or files, never add.
const ORIGINAL = {
  40: ["40-GO-LIVE-GATE.md", "40-PRODUCTION-AUDIT-2026-11-01.md"],
  41: ["41-FORENSIC-AUDIT-2026-11-02.md", "41-PRO-VS-FREE.md"],
  48: ["48-CUSTOMER-RESEARCH-AND-MESSAGING.md", "48-TU-CAMINO.md", "48-WORLDWIDE-SUBSCRIPTIONS.md"],
  58: ["58-PHONE-FIT.md", "58-STATE-MACHINES-INTEGRATION-AUDIT.md"]
};
const LEGACY_FILES = Object.values(ORIGINAL).flat();
const UNIQUE = ["00-STRATEGY.md", "07-EXERCISE-MODES.md", "72-FORMANT-VALIDATION.md", "GAP-REGISTRY.md", "eval", "wiki"];

test("a docs entry's number is read as a number, so 07 and 7 are the same", () => {
  assert.equal(numberOf("73-SCORE-INTEGRITY.md"), "73");
  assert.equal(numberOf("07-EXERCISE-MODES.md"), "7");
  assert.equal(numberOf("7-ANOTHER.md"), "7");
  assert.equal(numberOf("073_UNDERSCORE.md"), "73");
  // Near misses: no number, or a number that does not start the name
  assert.equal(numberOf("GAP-REGISTRY.md"), null);
  assert.equal(numberOf("eval"), null);
  assert.equal(numberOf("PHASE-2-NOTES.md"), null);
  assert.equal(numberOf("2026.md"), null);
});

test("planted: two documents on one number are a duplicate; different numbers are not", () => {
  assert.deepEqual([...duplicates(UNIQUE)], []);
  assert.deepEqual([...duplicates([...UNIQUE, "73-RUNBOOK.md", "73-SCORE-INTEGRITY.md"])], [["73", ["73-RUNBOOK.md", "73-SCORE-INTEGRITY.md"]]]);
  assert.deepEqual([...duplicates([...UNIQUE, "7-ANOTHER.md"])], [["7", ["07-EXERCISE-MODES.md", "7-ANOTHER.md"]]]);
});

test("planted: a new duplicate fails; the legacy ones pass as they are", () => {
  assert.deepEqual(check([...UNIQUE, ...LEGACY_FILES]), { fresh: [], stale: [] });
  const added = check([...UNIQUE, ...LEGACY_FILES, "73-RUNBOOK.md", "73-SCORE-INTEGRITY.md"]);
  assert.deepEqual(added.fresh, [{ number: "73", files: ["73-RUNBOOK.md", "73-SCORE-INTEGRITY.md"] }]);
  assert.deepEqual(added.stale, []);
});

test("planted: a document added on a legacy number fails, so a legacy number is no free slot", () => {
  const r = check([...UNIQUE, ...LEGACY_FILES, "48-PRICING.md"]);
  assert.deepEqual(r.fresh, [{ number: "48", files: [...ORIGINAL[48], "48-PRICING.md"].sort() }]);
});

test("planted: a legacy duplicate that was fixed makes its entry stale, so LEGACY shrinks", () => {
  const renamed = LEGACY_FILES.filter((f) => f !== "58-PHONE-FIT.md").concat("73-PHONE-FIT.md");
  const r = check([...UNIQUE, ...renamed]);
  assert.deepEqual(r.fresh, []);
  assert.deepEqual(r.stale, [{ number: "58", files: ORIGINAL[58] }]);
  // One of three renamed: 48 is still a duplicate, but no longer the one LEGACY names
  const partly = check([...UNIQUE, ...LEGACY_FILES.filter((f) => f !== "48-TU-CAMINO.md"), "76-TU-CAMINO.md"]);
  assert.deepEqual(partly.stale, [{ number: "48", files: ORIGINAL[48] }]);
});

test("LEGACY is pinned to the duplicates main had when the check came in", () => {
  for (const [n, files] of Object.entries(LEGACY)) {
    assert.ok(ORIGINAL[n], `docs/${n} was not a legacy duplicate: give the new document the next free number`);
    for (const f of files) assert.ok(ORIGINAL[n].includes(f), `${f} was not in legacy docs/${n}`);
  }
});

test("the repository: every docs number names one document, and LEGACY lists no fixed pair", () => {
  const r = check(docsEntries());
  assert.deepEqual(r.fresh, [], `duplicate docs numbers: ${JSON.stringify(r.fresh)}`);
  assert.deepEqual(r.stale, [], `stale LEGACY entries: ${JSON.stringify(r.stale)}`);
});
