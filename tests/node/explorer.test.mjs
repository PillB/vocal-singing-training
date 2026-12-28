/**
 * The random explorer's own judgement (qa/explore): an alarm for each broken
 * promise, silence on a healthy page, and the same visit from the same seed.
 * The browser half, every oracle against a defect planted in the real page,
 * is `node qa/explore/run.mjs --self-test`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { judge, signature, ORACLES } from "../../qa/explore/oracles.mjs";
import { dice, choose } from "../../qa/explore/actions.mjs";
import { seedsOf, summarise } from "../../qa/explore/run.mjs";
import { visitorFrom } from "../../qa/explore/session.mjs";
import { PLANTS } from "../../qa/explore/plants.mjs";

const healthy = {
  errors: [], views: ["view-home"], textLength: 900, lines: ["Practicar", "Escríbenos a soporte@arialto.com", "Ver arialto.com", "3.5 s"], scrollWidth: 390, innerWidth: 390, widest: "",
  cutOff: "", liveMics: 0, micWanted: false, idleMs: 9000, dialog: null, focused: "body", profile: "default", takes: 3, days: 2, brokenKeys: [], probeMs: 20
};
const alarms = (change, before = null) => judge({ ...healthy, ...change }, before).map((b) => b.oracle);

test("a healthy page raises nothing, with or without a page before it", () => {
  assert.deepEqual(alarms({}), []);
  assert.deepEqual(alarms({}, healthy), []);
});

test("each broken promise raises its own alarm and no other", () => {
  const cases = [
    ["noErrors", { errors: ["exception: TypeError"] }],
    ["onePage", { views: ["view-home", "view-plan"] }],
    ["onePage", { views: [] }],
    ["onePage", { textLength: 3 }],
    ["cleanWords", { lines: ["Tu puntaje: NaN"] }],
    ["cleanWords", { lines: ["Hola {name}"] }],
    ["cleanWords", { lines: ["pricing.toast.demo"] }],
    ["noSideways", { scrollWidth: 402 }],
    ["nothingCutOff", { cutOff: 'button "Guardar" spans 300 to 440' }],
    ["micClosed", { liveMics: 1 }],
    ["focusInDialog", { dialog: { id: "pricing-modal", hasFocus: false } }],
    ["readableStorage", { brokenKeys: ["vt_goals_v1"] }],
    ["answers", { probeMs: 9000 }]
  ];
  for (const [oracle, change] of cases) assert.deepEqual(alarms(change), [oracle], JSON.stringify(change));
  assert.deepEqual(alarms({ takes: 2 }, healthy), ["keepsPractice"]);
  assert.deepEqual(alarms({ days: 1 }, healthy), ["keepsPractice"]);
  assert.deepEqual(new Set([...cases.map(([o]) => o), "keepsPractice"]), new Set(Object.keys(ORACLES)), "an oracle has no case here");
  assert.deepEqual(new Set(PLANTS.map((p) => p.oracle)), new Set(Object.keys(ORACLES)), "an oracle has no planted defect");
});

test("what is allowed stays quiet: a take in progress, a microphone just let go, another profile's practice", () => {
  assert.deepEqual(alarms({ liveMics: 1, micWanted: true }), []);
  assert.deepEqual(alarms({ liveMics: 1, idleMs: 800 }), []);
  assert.deepEqual(alarms({ takes: 0, days: 0, profile: "ana" }, healthy), []);
  assert.deepEqual(alarms({ dialog: { id: "pricing-modal", hasFocus: true } }), []);
});

test("one defect is one signature, whatever its numbers, and two defects are two", () => {
  const sig = (cutOff) => signature(judge({ ...healthy, cutOff })[0]);
  assert.equal(sig('button "A" spans 300 to 440'), sig('button "A" spans 310 to 402'));
  assert.notEqual(sig('button "A" spans 300 to 440'), sig('button "B" spans 300 to 440'));
  const rows = summarise([
    { seed: 1, alarms: [{ signature: "x", message: "x 1" }] },
    { seed: 2, alarms: [{ signature: "y", message: "y" }] },
    { seed: 3, alarms: [{ signature: "x", message: "x 3" }, { signature: "x", message: "x 3" }] }
  ]);
  assert.deepEqual(rows.map((r) => [r.signature, r.seeds]), [["x", [1, 3]], ["y", [2]]]);
});

test("a seed names one visit: the same visitor and actions again, others from another seed", () => {
  const ctx = { controls: [{ selector: "#a", words: "A" }, { selector: "#btn-practice-start", words: "Start" }], fields: [{ selector: "#f", words: "" }], exercises: ["v1", "v2"] };
  const walk = (seed) => { const d = dice(seed); return Array.from({ length: 60 }, () => choose(d, ctx)); };
  assert.deepEqual(walk(5), walk(5));
  assert.notDeepEqual(walk(5), walk(6));
  assert.deepEqual(visitorFrom(5), visitorFrom(5));
  const kinds = new Set(Array.from({ length: 20 }, (_, i) => walk(i)).flat().map((a) => a.kind));
  for (const kind of ["click", "type", "reload", "back", "offline", "voice", "doubleClick", "resize"]) assert.ok(kinds.has(kind), `1200 actions never drew "${kind}"`);
});

test("with nothing to press or fill, the next action is still one that can be done", () => {
  const d = dice(9);
  for (let i = 0; i < 400; i++) {
    const a = choose(d, { controls: [], fields: [], exercises: ["v1"] });
    assert.ok(!/click|start|type/i.test(a.kind) || a.target, `${a.kind} has no target`);
  }
});

test("--seeds takes a number or a range and refuses the rest by name", () => {
  assert.deepEqual(seedsOf("7"), [7]);
  assert.deepEqual(seedsOf("3..5"), [3, 4, 5]);
  assert.throws(() => seedsOf("5..3"), /runs backwards/);
  assert.throws(() => seedsOf("all"), /expected "12" or "1\.\.200", got "all"/);
});
