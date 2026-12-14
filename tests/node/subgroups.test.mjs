/**
 * qa/eval/subgroups.mjs: every report shows the same five subgroup
 * dimensions, counts people, hides small cells without leaking them, and
 * merges only as pre-specified.
 *
 * Correct: a report with all five dimensions (two "not recorded", with a
 * reason), cells of 10 or more people with intervals, one small cell hidden
 * with the total withheld. Wrong, each a separate copy: a dimension dropped,
 * clips counted instead of people, an estimate on 6 people, an estimate
 * without its interval, a hidden cell that still prints its number, a hidden
 * count recoverable by subtraction, an ad-hoc merge, an extra dimension.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { checkSubgroupReport, SUBGROUP_LIST, allowedCells } from "../../qa/eval/subgroups.mjs";

const cell = (level, nPeople, estimate = 30) => ({ level, nPeople, estimate, lower: estimate - 8, upper: estimate + 9 });

function good() {
  return {
    countUnit: "people",
    dimensions: {
      sex: { cells: [cell("female", 14), cell("male", 11), { level: "other-or-undisclosed", suppressed: true }] },
      ageBand: { totalPeople: 25, cells: [cell("18-24+25-39", 12), cell("40-54+55+", 13)] },
      phoneTier: { cells: [cell("entry", 10), cell("mid+high", 15)] },
      browserFamily: { notRecorded: "the pilot's outcome is measured on one study phone" },
      snrClass: { notRecorded: "all checks recorded in one quiet room" }
    }
  };
}

const problems = (mutate) => {
  const r = good();
  mutate(r);
  return checkSubgroupReport(r);
};

test("the list is the one the brief names, with a minimum cell size", () => {
  assert.deepEqual(
    SUBGROUP_LIST.dimensions.map((d) => d.id),
    ["sex", "ageBand", "phoneTier", "browserFamily", "snrClass"]
  );
  assert.equal(SUBGROUP_LIST.minCellPeople, 10);
  for (const d of SUBGROUP_LIST.dimensions) {
    assert.ok(d.levels.length >= 2 && d.why && d.source, d.id);
    for (const g of d.merge) for (const l of g) assert.ok(d.levels.includes(l), `${d.id} merge names unknown level ${l}`);
  }
  assert.ok(allowedCells(SUBGROUP_LIST.dimensions[1]).has("40-54+55+"));
});

test("a complete report passes", () => {
  assert.deepEqual(checkSubgroupReport(good()), []);
});

test("a dropped dimension, or a 'not recorded' without a reason, fails", () => {
  assert.match(problems((r) => delete r.dimensions.snrClass).join(), /snrClass: missing/);
  assert.match(problems((r) => (r.dimensions.snrClass.notRecorded = " ")).join(), /needs a reason/);
});

test("clips counted as people fail", () => {
  assert.match(problems((r) => (r.countUnit = "clips")).join(), /distinct people/);
  assert.match(problems((r) => (r.dimensions.sex.cells[0].nPeople = 14.5)).join(), /whole number/);
});

test("an estimate on fewer than 10 people, or without its interval, fails", () => {
  assert.match(problems((r) => (r.dimensions.phoneTier.cells[0] = cell("entry", 6))).join(), /6 people is under the minimum of 10/);
  assert.match(problems((r) => delete r.dimensions.sex.cells[0].lower).join(), /95% interval/);
  assert.match(problems((r) => (r.dimensions.sex.cells[0].upper = 20)).join(), /95% interval/);
});

test("a hidden cell that leaks its number, directly or by subtraction, fails", () => {
  assert.match(problems((r) => (r.dimensions.sex.cells[2].nPeople = 3)).join(), /suppressed cell shows a number/);
  assert.match(problems((r) => (r.dimensions.sex.totalPeople = 28)).join(), /by subtraction/);
  // Two hidden cells with a total published is fine: neither count can be isolated
  const two = good();
  two.dimensions.phoneTier = { totalPeople: 25, cells: [cell("mid+high", 15), { level: "entry", suppressed: true }, { level: "mid", suppressed: true }] };
  assert.deepEqual(checkSubgroupReport(two), []);
});

test("a merge nobody pre-specified, or a new dimension, fails", () => {
  assert.match(problems((r) => (r.dimensions.ageBand.cells[0].level = "18-24+55+")).join(), /not a level or a pre-specified merge/);
  assert.match(problems((r) => (r.dimensions.sex.cells[0].level = "female+male")).join(), /pre-specified merge/);
  assert.match(problems((r) => (r.dimensions.region = { notRecorded: "x" })).join(), /not in the subgroup list/);
});
