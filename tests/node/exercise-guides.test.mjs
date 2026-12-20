// The English exercise catalog for the first load (js/exercises-catalog.js) and the guides the runtime brings
// (js/exercises-guides.js), both written by qa/build-exercise-guides.mjs from js/exercises-data.js. Wrong behaviours
// rejected:
//   - either file drifting from the source (an edit made in one only, or by hand);
//   - a field the cut loses: run in order, the two must give back the source's globals exactly;
//   - the guides put on new objects instead of the ones the home holds, losing the practice profiles set on them;
//   - a guide field the home reads before the runtime has come (it would read undefined there): only the exercise's
//     page may read them, and it opens once the runtime has run;
//   - a field only the exercise's page reads carried in the first load after all, which is what the split is for;
//   - the guides left out of the runtime, or the source run in the first load beside the catalog.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { parse } from "espree";
import { CATALOG, FIELDS, GUIDES, SOURCE, catalogText, guideSpans, guidesText, selfCheck } from "../../qa/build-exercise-guides.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const run = (src, win = {}) => (vm.runInNewContext(src, { window: win }), win);
/** A value from another realm as this one's, so deepEqual compares content, not the realm's Array and Object. */
const here = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const exercises = (win) => Object.values(win.VT_EXERCISES).flat();
const BUNDLES = JSON.parse(read("qa/bundles.json"));
const membersOf = (name) => BUNDLES.bundles.find((b) => b.name === name).members;

test("both files are what the source writes, so an edit in one only is seen", () => {
  const src = read(SOURCE);
  assert.equal(read(CATALOG), catalogText(src), "run npm run assets:bump");
  assert.equal(read(GUIDES), guidesText(src), "run npm run assets:bump");
  const edited = src.replace("Inhale comfortably (not a huge gasp).", "Inhale deeply.");
  assert.notEqual(edited, src, "control: the edit lands");
  assert.notEqual(guidesText(edited), read(GUIDES), "control: a step edited in the source alone is a drift");
  const retitled = src.replace('title: "Maintain Volume"', 'title: "Keep the Volume"');
  assert.notEqual(retitled, src, "control: the edit lands");
  assert.notEqual(catalogText(retitled), read(CATALOG), "control: a title edited in the source alone is a drift");
});

test("the catalog, then the guides, give back every global of the source; the catalog alone has no guide", () => {
  const src = read(SOURCE);
  const whole = run(src);
  const first = run(read(CATALOG));
  assert.equal(exercises(first).length, exercises(whole).length, "every exercise is in the first load");
  assert.ok(exercises(whole).every((ex) => FIELDS.every((f) => ex[f] !== undefined)), "control: the source has every guide field on every exercise");
  for (const ex of exercises(first)) assert.deepEqual(FIELDS.filter((f) => f in ex), [], `${ex.id} carries no guide field before the runtime`);
  for (const k of Object.keys(whole)) if (k !== "VT_EXERCISES") assert.deepEqual(here(first[k]), here(whole[k]), `${k} is whole in the first load`);
  run(read(GUIDES), first);
  for (const [i, ex] of exercises(whole).entries()) {
    const now = exercises(first)[i];
    assert.deepEqual(Object.keys(now).sort(), Object.keys(ex).sort(), `${ex.id} has every field once the guides have run`);
    for (const k of Object.keys(ex)) assert.deepEqual(here(now[k]), here(ex[k]), `${ex.id}.${k}`);
  }
});

test("the guides go on the objects the home holds: what was set on them since is kept", () => {
  const win = run(read(CATALOG));
  const held = exercises(win).find((ex) => ex.id === "v2-volume");
  held.practice = { mode: "set-by-the-profiles" };
  run(read(GUIDES), win);
  const now = exercises(win).find((ex) => ex.id === "v2-volume");
  assert.equal(now, held, "the same object");
  assert.deepEqual(here(now.practice), { mode: "set-by-the-profiles" });
  assert.ok(now.steps.length > 0 && now.research.length > 0, "and its guide is on it");
});

test("the build refuses a cut that loses a field, a guide left in the first load, or guides on new objects", () => {
  const src = read(SOURCE);
  assert.doesNotThrow(() => selfCheck(src));
  // A field the catalog loses (a property of an exercise cut with the guides)
  const lost = catalogText(src).replace('      title: "Maintain Volume",\n', "");
  assert.notEqual(lost, catalogText(src), "control: the plant lands");
  assert.throws(() => selfCheck(src, lost), /do not give back/);
  // A guide left in the first load
  const left = catalogText(src).replace('      title: "Maintain Volume",\n', '      title: "Maintain Volume",\n      tips: ["x"],\n');
  assert.throws(() => selfCheck(src, left), /v2-volume still carr/);
  // Guides that replace the objects (same content, new objects)
  const replaced = guidesText(src).replace("for (const ex of all[track] || []) if (GUIDES[ex.id]) Object.assign(ex, GUIDES[ex.id]);", "all[track] = (all[track] || []).map((ex) => Object.assign({}, ex, GUIDES[ex.id]));");
  assert.notEqual(replaced, guidesText(src), "control: the plant lands");
  assert.throws(() => selfCheck(src, catalogText(src), replaced), /replaced/);
  // An exercise the guides miss
  const missed = guidesText(src).replace('"v2-volume": {', '"v2-volume-gone": {');
  assert.throws(() => selfCheck(src, catalogText(src), missed), /do not give back/);
});

test("a guide property sharing a line with another is refused, not cut with its neighbour", () => {
  const src = read(SOURCE);
  const joined = src.replace("      durationMin: 5,\n      original: \"Count from 1 to 10", "      durationMin: 5, research: \"x\",\n      original: \"Count from 1 to 10");
  assert.notEqual(joined, src, "control: the plant lands");
  assert.throws(() => guideSpans(joined), /lines of its own/);
  assert.equal(guideSpans(src).length, exercises(run(src)).length * FIELDS.length, "control: every guide property of the source is cut");
});

/** The name of the function `node` opens (a declaration, or a method such as exField), else the enclosing one. */
function functionName(node, fn) {
  if (node.type.includes("Function")) return node.id?.name || fn;
  if (node.type === "Property" && node.value?.type?.includes("Function")) return node.key.name || fn;
  return fn;
}

/** The guide field `node` reads: `x.steps`, or `exField(x, "steps")`; else null. */
function fieldRead(node) {
  if (node.type === "MemberExpression" && !node.computed && FIELDS.includes(node.property.name)) return node.property.name;
  if (node.type === "CallExpression" && node.callee.property?.name === "exField" && FIELDS.includes(node.arguments[1]?.value)) return node.arguments[1].value;
  return null;
}

/** Every read of a guide field in `file`, with the function it is in. */
function guideReads(file) {
  const ast = parse(read(file), { ecmaVersion: "latest", sourceType: "script", loc: true });
  const out = [];
  const walk = (node, fn) => {
    if (!node || typeof node.type !== "string") return;
    const name = functionName(node, fn);
    const field = fieldRead(node);
    if (field) out.push({ file, fn: name, line: node.loc.start.line, field });
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && v && typeof v === "object") [].concat(v).forEach((c) => walk(c, k === "key" ? fn : name));
  };
  walk(ast, null);
  return out;
}

// Where the first load reads a guide field, and why that is no read before the runtime
const ALLOWED = {
  "js/app.js exerciseCopy": "the exercise's page, drawn once the runtime has run (forceOpenExercise)",
  "js/i18n.js exField": "the reader exerciseCopy calls",
  "js/app.js renderFunnel": "the admin funnel's data.steps, not an exercise's",
  "js/session-sets.js resolve": "a set's own steps (exercise ids and seconds), not an exercise's"
};

test("nothing in the first load reads a guide field but the exercise's page, which opens after the runtime", () => {
  const derived = new Set(BUNDLES.derived.flatMap((d) => d.writes));
  const reads = membersOf("core").filter((f) => !derived.has(f)).flatMap(guideReads);
  const stray = reads.filter((r) => !ALLOWED[`${r.file} ${r.fn}`]);
  assert.deepEqual(stray, [], "a read here sees undefined until the runtime has come");
  assert.ok(reads.some((r) => r.fn === "exerciseCopy" && r.field === "research"), "control: the page's own reads are found");
  const inApp = guideReads("js/app.js").filter((r) => r.fn === "exerciseCopy").length;
  assert.equal(inApp, 8, "control: exerciseCopy's four exField calls and four fallbacks are seen");
});

test("the first load carries no field that only the exercise's page reads", () => {
  // The fields exerciseCopy reads, less any the first load reads elsewhere (the catalog's line, original)
  const app = guideReads("js/app.js").filter((r) => r.fn === "exerciseCopy").map((r) => r.field);
  const pageOnly = [...new Set(app)];
  assert.deepEqual(pageOnly.sort(), [...FIELDS].sort(), "the split moves what the page alone reads");
  const first = run(read(CATALOG));
  for (const ex of exercises(first)) assert.deepEqual(pageOnly.filter((f) => f in ex), [], `${ex.id}`);
});

test("the first load runs the catalog, not the source; the runtime brings the guides before anything reads them", () => {
  const core = membersOf("core");
  const practice = membersOf("practice");
  assert.ok(core.includes(CATALOG) && !core.includes(SOURCE), "the catalog in the first load, the source in no bundle");
  assert.ok(!BUNDLES.bundles.some((b) => b.members.includes(SOURCE)), "the source is run by no page: it would run beside the catalog");
  assert.equal(practice[0], GUIDES, "the guides run first in the runtime");
  const step = run(read(SOURCE)).VT_EXERCISES.vocal.find((ex) => ex.id === "v2-volume").steps[0];
  assert.ok(!read("js/bundles/core.js").includes(step), "the first load's bundle has no step");
  assert.ok(read("js/bundles/practice.js").includes(step), "control: the runtime's has it");
});
