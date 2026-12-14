// "Tu voz se queda en tu dispositivo" holds for the analytics too. js/analytics.js sends events to the worker,
// and a change that put something derived from the voice in an event's props (a pitch contour, a loudness
// envelope, the take itself in base64) would send it, in pieces small enough to pass any size check. The
// worker keeps only the events it knows and flat, short, id-like props; the third red team (docs/48 section 11)
// showed a 1.5 KB contour leaving all the same, because the worker drops it only after it has arrived.
//
// So the browser applies the worker's own rules before anything leaves (wireEvent). These tests hold the two
// to each other: the same event names, and the same props kept from the same input, for hand-picked cases
// and for a few thousand generated ones. Because the rules are the worker's, the filter costs the funnel
// nothing it could read. And they show what it stops: the take, a contour, an unknown event.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { parse } from "espree";
import { EVENT_NAMES, EVENT_PROPS, ID_ONLY_EVENTS, sanitizeEvent, sanitizeProps } from "../../workers/entitlements/src/events.js";

/**
 * The names in js/analytics.js's WIRE_NAMES, read from the source rather than asked of the filter, and every other
 * use of the list ("has", or what else touches it): a `.add(...)` elsewhere would send a name the literal lacks.
 */
function wireNames(source) {
  const names = [];
  const uses = [];
  walkTree(parse(source, { ecmaVersion: "latest", sourceType: "script" }), (node, parent) => {
    if (node.type === "VariableDeclarator" && node.id.name === "WIRE_NAMES") {
      for (const el of node.init?.arguments?.[0]?.elements || []) names.push(el.type === "Literal" ? el.value : `<${el.type}>`);
    } else if (isWireUse(node, parent)) {
      uses.push(parent.type === "MemberExpression" && parent.object === node ? parent.property.name || "[]" : parent.type);
    }
  });
  names.uses = uses;
  return names;
}

/** WIRE_NAMES used, not declared. */
const isWireUse = (node, parent) => node.type === "Identifier" && node.name === "WIRE_NAMES" && !(parent.type === "VariableDeclarator" && parent.id === node);

function walkTree(node, fn, parent = null) {
  if (!node || typeof node.type !== "string") return;
  fn(node, parent);
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((c) => walkTree(c, fn, node));
    else if (v && typeof v.type === "string") walkTree(v, fn, node);
  }
}

/**
 * js/analytics.js in a page of its own, sending to a recorded endpoint. `region` stands in for js/region-gate.js;
 * `edit` changes the source first, for the control that runs it without its filter.
 */
export function loadAnalytics(region, edit = (src) => src) {
  const sent = [];
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const win = {
    VT_ANALYTICS_ENDPOINT: "https://events.test/v1/events",
    navigator: { webdriver: false },
    localStorage: storage,
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    document: { addEventListener() {}, visibilityState: "visible" },
    setTimeout: () => 0,
    clearTimeout() {},
    fetch: (url, init) => {
      sent.push(String(init?.body || ""));
      return Promise.resolve({});
    },
    Date,
    JSON,
    Math,
    Number,
    Object,
    Array,
    Set,
    String,
    VTRegion: region
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(edit(readFileSync("js/analytics.js", "utf8")), win);
  return { A: win.VTAnalytics, sent };
}

/** A small seeded generator, so a failure names a case that can be run again. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const KEYS = ["exerciseId", "mode", "where", "x_loop_home_2026_10", "a", "1bad", "bad key", "k".repeat(32), "k".repeat(33), "_x", "f0", "audio"];
const VALUES = (r) => [
  null,
  true,
  false,
  0,
  -0,
  1 / 3,
  12.34567,
  Number.NaN,
  Infinity,
  -Infinity,
  "s4-lip-trills",
  "",
  "a".repeat(64),
  "a".repeat(65),
  "with space",
  "a@b.c",
  "a/b",
  "UklGRi4A+/=",
  "220.5.221.0.223.4",
  [1, 2],
  { nested: 1 },
  undefined,
  () => 1,
  new Date(Date.UTC(2026, 10, 23, 10)),
  { toJSON: () => "s5-sirens" },
  Math.round(r() * 1e6) / 1e3
];

/** Random props; `listed` are keys the event may keep (EVENT_PROPS), drawn half the time so the value rules are tried on kept keys too. */
function randomProps(r, listed = []) {
  const roll = r();
  if (roll < 0.04) return null;
  if (roll < 0.06) return [1, 2, 3];
  if (roll < 0.08) return "props";
  const out = {};
  const n = Math.floor(r() * 16);
  for (let i = 0; i < n; i++) {
    const pool = listed.length && r() < 0.5 ? listed : KEYS;
    const key = r() < 0.7 ? pool[Math.floor(r() * pool.length)] : "k" + i;
    const values = VALUES(r);
    out[key] = values[Math.floor(r() * values.length)];
  }
  return out;
}

/** What the worker keeps of an event's props, through its own sanitizeEvent: the per-event rules included. */
const keptBy = (name, props) => sanitizeEvent({ name, cid: "a1b2c3d4e5f60718", props }).event.props;
/** The props the browser lets leave, as plain data of this realm (the page runs in a vm context of its own). */
const wireOf = (A, name, props) => JSON.parse(JSON.stringify(A.wireEvent(name, props).props));

test("the browser sends only the events the worker keeps, every one of them", () => {
  // The list itself, both ways: a name added to the browser's list alone would let an event the worker does not
  // know (a pitch contour's own, say) leave with its props, and a name the browser lacks would never be counted.
  const names = wireNames(readFileSync("js/analytics.js", "utf8"));
  assert.ok(names.length > 40, "control: the list is read from the source");
  assert.equal(new Set(names).size, names.length, "no name twice");
  // Read once, by the filter, and changed nowhere: the literal is the whole list.
  assert.deepEqual(names.uses, ["has"]);
  assert.deepEqual(wireNames("const WIRE_NAMES = new Set(['a']); WIRE_NAMES.add('take_shape'); const s = WIRE_NAMES; f(s.has(n));").uses, ["add", "VariableDeclarator"], "control: a name added elsewhere, or the list handed on, is seen");
  assert.deepEqual([...names].sort(), [...EVENT_NAMES].sort());
  // And the filter uses that list: every name passes, and names that are not on it do not.
  const { A } = loadAnalytics();
  assert.deepEqual(names.filter((n) => A.wireEvent(n, {}) === null), []);
  assert.deepEqual(["take_shape", "take_saved", "voice_type", "", "PRACTICE_START", "practice_start "].filter((n) => A.wireEvent(n, {}) !== null), []);
});

test("the props that leave are the ones the worker keeps, for every case tried", () => {
  // app_open is the one event whose keys are open-ended (`x_<experiment>` for each arm it re-asserts), so it is
  // where the generic rules are tried in full: the count limit, the key and value shapes, JSON's own conversions.
  const { A } = loadAnalytics();
  const r = rng(20261123);
  const open = ["day", "loop", "x_loop_home_2026_10", "x_ab", `x_${"k".repeat(31)}`, "x_Bad", ...KEYS];
  // Hand-picked first: the count limit with every key good, so the thirteenth is the only one to drop.
  const many = Object.fromEntries(Array.from({ length: 16 }, (_, i) => ["x_k" + String(i).padStart(2, "0"), i]));
  const picked = [many, { ...many, x_bad: [1] }, { day: new Date(Date.UTC(2026, 10, 23)), loop: Number.NaN, x_own: { toJSON: () => "x" } }];
  let full = 0;
  for (let i = 0; i < 3000 + picked.length; i++) {
    const props = i < picked.length ? picked[i] : randomProps(r, open);
    // Through JSON, as the worker sees them: a function or undefined is not sent at all.
    const arrived = props && typeof props === "object" ? JSON.parse(JSON.stringify(props)) : props;
    const wire = wireOf(A, "app_open", props);
    assert.deepEqual(wire, keptBy("app_open", arrived), `case ${i}: ${JSON.stringify(arrived)}`);
    if (Object.keys(wire).length === 12) full += 1;
  }
  // Control: the cap is reached, and the first hand-picked case keeps exactly its first twelve keys.
  assert.ok(full >= 2, `control: the twelve-prop cap is reached (${full})`);
  assert.deepEqual(Object.keys(wireOf(A, "app_open", many)), Object.keys(many).slice(0, 12));
});

test("what an event can no longer carry: the take, a pitch contour, an unknown event; and what it still does", async () => {
  const { A, sent } = loadAnalytics();
  const take = Buffer.from(new Uint8Array(24000).map((_, i) => (i * 37) % 256)).toString("base64");
  const contour = Array.from({ length: 120 }, (_, i) => (220 + 30 * Math.sin(i / 7)).toFixed(1)).join(".");
  A.track("take_saved", { audio: take });
  A.track("practice_recorded", { exerciseId: "v10-power-pause", audio: take, f0: contour, db: [1, 2, 3] });
  A.track("practice_start", { exerciseId: "s4-lip-trills", mode: "sustain" });
  A.flush();
  const events = sent.flatMap((b) => JSON.parse(b).events);
  // Control: sending works, so the absences below are the filter's doing.
  assert.deepEqual(
    events.map((e) => [e.name, e.props]),
    [
      ["practice_recorded", { exerciseId: "v10-power-pause" }],
      ["practice_start", { exerciseId: "s4-lip-trills", mode: "sustain" }]
    ]
  );
  const wire = sent.join("");
  assert.ok(!wire.includes(take.slice(0, 64)), "no piece of the take leaves");
  assert.ok(!wire.includes(contour.slice(0, 20)), "no piece of the contour leaves");
  // The log on the device keeps what was raised, as it always has: the filter is on the wire only.
  assert.equal(A.summary().recent.find((e) => e.name === "practice_recorded").props.f0, contour);
});

test("control: without the filter the same events would carry the take and the contour out", () => {
  // js/analytics.js run with wireEvent passing everything through, which is what it sent before the filter:
  // this recorder would see the take and the contour leave, so their absence above is the filter's doing.
  const FILTER = "    props = wireListed(name, wireIdOnly(name, props));\n    return WIRE_NAMES.has(name) ? { name, props: wireProps(props) } : null;";
  const source = readFileSync("js/analytics.js", "utf8");
  assert.equal(source.split(FILTER).length, 2, "control: the filter's line is where this control expects it");
  const take = "UklGRi4AAABXQVZF".repeat(8);
  const contour = "220.5.221.0.223.4.226.1";
  const raw = { exerciseId: "v10-power-pause", audio: take, f0: contour };
  const open = loadAnalytics(undefined, (src) => src.replace(FILTER, "    return { name, props };"));
  open.A.track("take_shape", raw);
  open.A.flush();
  const wire = open.sent.join("");
  assert.ok(wire.includes(take) && wire.includes(contour), "unfiltered, the take and the contour leave");
  // And the worker's value rules keep the contour, which is why the event name and the event's listed keys are
  // the gates: a short dotted list is an id as far as the value rule can tell, and `f0` is a key no event lists.
  assert.equal(sanitizeProps(raw).f0, contour);
  assert.equal(keptBy("practice_recorded", raw).f0, undefined);
  const { A } = loadAnalytics();
  assert.equal(A.wireEvent("take_shape", raw), null);
});

test("events held for a visitor's answer to the consent bar leave filtered too, once the answer is yes", () => {
  // Where the law asks first (js/region-gate.js), events wait in memory and are sent together on a yes: a second
  // way into the queue, which a filter on the first alone would leave open.
  let answer = "eu_pending";
  let onChange = null;
  const region = { blockedReason: () => answer, consent: () => (answer ? null : "granted"), onChange: (fn) => (onChange = fn) };
  const { A, sent } = loadAnalytics(region);
  assert.equal(A.track("practice_recorded", { exerciseId: "v10-power-pause", f0: "220.5.221.0.223.4", audio: "UklGRi4A+/=" }), "held");
  assert.equal(A.track("take_shape", { f0: "220.5" }), "held");
  assert.equal(sent.length, 0, "control: nothing leaves before the answer");
  answer = "";
  onChange();
  const events = sent.flatMap((b) => JSON.parse(b).events);
  assert.deepEqual(
    events.map((e) => [e.name, e.props]),
    [["practice_recorded", { exerciseId: "v10-power-pause" }]],
    "control: the yes sends what was held; the unknown event stays behind, and neither the contour nor the take is a key the event lists"
  );
});

test("a class lesson's start and finish leave with the exercise id and nothing else: no take, no score, no effort, no text", () => {
  // The lesson frame (js/modes/class-kit.js) raises these from code that reads the microphone's frames and the
  // learner's effort answer. The generic rules keep a number and a short dotted list, so for these two events the
  // rule is the id's own shape, here and at the worker alike.
  const { A, sent } = loadAnalytics();
  const take = "UklGRi4AAABXQVZF".repeat(4);
  const raised = { exerciseId: "s29-m-scale", effort: 7, score: 88, pain: true, take, note: "me dolió", f0: "220.5.221.0.223.4", mode: "classScale" };
  for (const name of ["lesson_start", "lesson_complete"]) {
    assert.deepEqual(wireOf(A, name, raised), { exerciseId: "s29-m-scale" }, name);
    assert.deepEqual(keptBy(name, raised), { exerciseId: "s29-m-scale" }, `${name}: the worker keeps the same`);
  }
  // An id slot holding anything but an exercise id is emptied, not passed on: a score, a contour, text, an object,
  // and an id-shaped string past the 64 characters every prop is capped at
  const notIds = [7, "7", "220.5.221.0.223.4", "with space", "S29-M-SCALE", "s29_m_scale", "s29-m-scale ", "UklGRi4A+/=", { id: "s29-m-scale" }, ["s29-m-scale"], null, true, `s${"9".repeat(70)}-x`];
  for (const bad of notIds) {
    assert.deepEqual(wireOf(A, "lesson_complete", { exerciseId: bad }), {}, JSON.stringify(bad));
    assert.deepEqual(keptBy("lesson_complete", { exerciseId: bad }), {}, `the worker: ${JSON.stringify(bad)}`);
  }
  // Control: with the listed keys switched off, the same props on an ordinary event keep the effort, the score,
  // the contour and even a 64-character piece of the take, and the lesson event still keeps only its id: so the
  // id-only rule cut them above on its own, not the generic one and not only the list
  const LISTED = "    props = wireListed(name, wireIdOnly(name, props));";
  assert.equal(readFileSync("js/analytics.js", "utf8").split(LISTED).length, 2, "control: the list's line is where this control expects it");
  const unlisted = loadAnalytics(undefined, (src) => src.replace(LISTED, "    props = wireIdOnly(name, props);")).A;
  assert.deepEqual(wireOf(unlisted, "practice_start", raised), { exerciseId: "s29-m-scale", effort: 7, score: 88, pain: true, take, f0: "220.5.221.0.223.4", mode: "classScale" });
  assert.deepEqual(wireOf(unlisted, "lesson_complete", raised), { exerciseId: "s29-m-scale" });
  assert.deepEqual(sanitizeProps(raised).effort, 7, "the worker's generic rules alone would keep the effort too");
  // On the wire, through track(): the id leaves; the device's own log keeps what was raised, as it always has
  A.track("lesson_complete", raised);
  A.flush();
  const events = sent.flatMap((b) => JSON.parse(b).events);
  assert.deepEqual(events.map((e) => [e.name, e.props]), [["lesson_complete", { exerciseId: "s29-m-scale" }]]);
  const wire = sent.join("");
  assert.ok(!wire.includes("effort") && !wire.includes(take.slice(0, 16)) && !wire.includes("220.5"), wire);
  assert.equal(A.summary().recent.at(-1).props.effort, 7);
});

test("for every event the worker knows, the props that leave are the ones it keeps, its per-event rules included", () => {
  // The case-by-case test above compares the wire with the generic rules only; this one asks the worker's own
  // sanitizeEvent, so an id-only rule on one side and not the other (or a different id shape) turns it red.
  const { A } = loadAnalytics();
  const r = rng(20261201);
  const names = [...EVENT_NAMES].sort();
  const lessons = [...ID_ONLY_EVENTS.keys()];
  assert.deepEqual(lessons.slice().sort(), ["lesson_complete", "lesson_start"], "control: the worker's id-only events");
  let ids = 0;
  let kept = 0;
  for (let i = 0; i < 4000; i++) {
    // Every other case is a lesson event, so the id-only rule is tried as often as all the others together
    const name = i % 2 ? lessons[(i >> 1) % lessons.length] : names[Math.floor(r() * names.length)];
    let props = randomProps(r, EVENT_PROPS.get(name));
    if (i % 6 === 1) props = { ...(props && typeof props === "object" && !Array.isArray(props) ? props : {}), exerciseId: r() < 0.5 ? "s29-m-scale" : "v10-power-pause" };
    const arrived = props && typeof props === "object" ? JSON.parse(JSON.stringify(props)) : props;
    const wire = wireOf(A, name, props);
    assert.deepEqual(wire, keptBy(name, arrived), `case ${i} ${name}: ${JSON.stringify(arrived)}`);
    if (lessons.includes(name) && wire.exerciseId) ids += 1;
    if (!lessons.includes(name) && Object.keys(wire).length) kept += 1;
  }
  assert.ok(ids > 500, `control: the generated lesson events reach a kept id (${ids})`);
  assert.ok(kept > 500, `control: the other events keep listed keys often enough to compare (${kept})`);
});

test("every exercise id in the catalog passes the lesson events' id rule, on the wire and at the worker", () => {
  // Source drift: an exercise added with an id of another shape (an underscore, a capital) would lose its id on
  // both sides without a sound. This is where it shows instead, before it ships.
  const ctx = {};
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync("js/exercises-data.js", "utf8"), ctx);
  const ids = [...ctx.VT_EXERCISES.vocal, ...ctx.VT_EXERCISES.singing].map((e) => e.id);
  assert.ok(ids.length >= 60 && ids.includes("s29-m-scale") && ids.includes("s35-twang-ney"), `control: the catalog is read (${ids.length})`);
  const { A } = loadAnalytics();
  const lost = ids.filter((id) => wireOf(A, "lesson_start", { exerciseId: id }).exerciseId !== id || keptBy("lesson_start", { exerciseId: id }).exerciseId !== id);
  assert.deepEqual(lost, [], "an exercise id the lesson events would drop: change EXERCISE_ID_RE (worker) and WIRE_EXERCISE_ID (js/analytics.js) together");
  // Control: the rule is not "anything": a drifted id is caught
  assert.deepEqual(wireOf(A, "lesson_start", { exerciseId: "s37_new_lesson" }), {});
});

test("props are judged as they arrive through JSON on every path: an id-only event, a listed key, app_open's open keys", () => {
  // The worker reads the body through JSON, so the browser must judge what JSON sends, not what was raised: an id
  // with its own toJSON arrives as its string, a NaN as null, a date as its ISO text. Phase 2's list read the props
  // through JSON a second time, and each reading then hid the other from every test (mutant PW7 survived), so the
  // filter reads them once, in wireEvent. This case holds that one reading on all three paths.
  const { A } = loadAnalytics();
  const id = { toJSON: () => "s29-m-scale" };
  const day = new Date(Date.UTC(2026, 11, 14));
  const raised = [
    ["lesson_complete", { exerciseId: id }, { exerciseId: "s29-m-scale" }],
    ["practice_start", { exerciseId: id, mode: Number.NaN }, { exerciseId: "s29-m-scale", mode: null }],
    ["app_open", { day, x_loop_home: id }, { day: "2026-12-14T00:00:00.000Z", x_loop_home: "s29-m-scale" }]
  ];
  for (const [name, props, sent] of raised) {
    assert.deepEqual(wireOf(A, name, props), sent, name);
    assert.deepEqual(keptBy(name, JSON.parse(JSON.stringify(props))), sent, `${name}: the worker keeps the same`);
  }
  // Control: the same source without its one JSON reading judges the objects as raised, and every case differs:
  // the id and the date are dropped as objects, and the NaN is not a null
  const ONE_READING = "    props = viaJson(props);\n";
  assert.equal(readFileSync("js/analytics.js", "utf8").split(ONE_READING).length, 2, "control: the reading's line is where this control expects it");
  const unread = loadAnalytics(undefined, (src) => src.replace(ONE_READING, "")).A;
  for (const [name, props, sent] of raised) assert.notDeepEqual(unread.wireEvent(name, props).props, sent, `control, ${name}`);
});
