// Every evidence code a skill set may cite (qa/audit-skill-sets.mjs SOURCES) has a row in
// docs/57 with a link a reader can open, and every set names its own codes in both
// languages' "src". A code added to the audit with no source behind it, or a set whose
// card cites codes it does not carry, turns this red.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

export function auditSources(text) {
  const m = text.match(/const SOURCES=new Set\(\[([^\]]*)\]\)/);
  return m ? [...m[1].matchAll(/"([A-Z0-9]+)"/g)].map((x) => x[1]) : [];
}

export function documentedCodes(md) {
  return new Map([...md.matchAll(/^\| ([A-Z0-9]+) \| (https:\/\/\S+) \|/gm)].map((x) => [x[1], x[2]]));
}

function skillSets() {
  const win = {};
  const doc = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], documentElement: { lang: "es" } };
  runInNewContext(read("js/session-sets.js"), { window: win, document: doc, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, console, Math, Date });
  return JSON.parse(JSON.stringify(win.VTSets.SKILL_SETS));
}

test("every evidence code the audit accepts has a linked row in docs/57", () => {
  const codes = auditSources(read("qa/audit-skill-sets.mjs"));
  assert.ok(codes.length >= 14, `control: the audit's SOURCES were read (${codes.join(", ")})`);
  const rows = documentedCodes(read("docs/57-SKILL-FOCUSED-SETS.md"));
  const missing = codes.filter((c) => !rows.has(c));
  assert.deepEqual(missing, [], "codes the audit accepts with no source row in docs/57");
});

test("every skill set's card names exactly the codes it carries, in both languages", () => {
  const sets = skillSets();
  assert.ok(sets.length >= 14, "control: the skill sets were read");
  for (const set of sets) {
    for (const lang of ["es", "en"]) {
      const named = String(set[lang].src).split(/,\s*/).map((s) => s.trim()).sort();
      assert.deepEqual(named, [...set.evidence].sort(), `${set.id} ${lang}.src`);
    }
  }
});

test("the parsers see a missing row and a code that is not in the audit (controls)", () => {
  assert.deepEqual(auditSources('const SOURCES=new Set(["A1","B2"]);'), ["A1", "B2"]);
  const rows = documentedCodes("| A1 | https://example.org/a | x |\n| B2 | not a link | y |\n");
  assert.equal(rows.has("A1"), true);
  assert.equal(rows.has("B2"), false, "a row without a link counted as documented");
});
