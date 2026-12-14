// The worker keeps, for each event, only the prop keys the site sends with it (EVENT_PROPS in
// workers/entitlements/src/events.js), and the browser applies the same list before an event leaves (WIRE_PROPS in
// js/analytics.js). A list typed by hand drifts from the code it describes, both ways: a key the site starts
// sending and nobody lists is lost without a sound, and a key listed that nothing sends widens what anybody posting
// at the route can store. So these tests read every call that sends an event in js/ (the bundles are built from
// those files) and hold the list to them exactly, with a control for each way the scan could go blind.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "espree";
import { EVENT_NAMES, EVENT_PROPS, REASSERT_EVENT, REASSERT_RE, listedProps, sanitizeEvent, sanitizeProps } from "../../workers/entitlements/src/events.js";

/** Every client script the bundles are built from: js/ and its folders, without the built bundles. */
export function clientFiles(dir = "js") {
  return readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    if (path === join("js", "bundles")) return [];
    return statSync(path).isDirectory() ? clientFiles(path) : path.endsWith(".js") ? [path] : [];
  });
}

/**
 * Event names built from a template, by the values the template is filled with: the tour's end
 * (recordTourEnd's "complete" | "skip" | "dismiss") and the microphone primer's two ways of saying no
 * (decline("decline") and decline("dismiss")). A template not listed here turns the scan red.
 */
export const TEMPLATE_NAMES = {
  "tour_${}": ["tour_complete", "tour_skip", "tour_dismiss"],
  "mic_primer_${}": ["mic_primer_decline", "mic_primer_dismiss"]
};

/** The one spread a call may put in its props: app_open's re-asserted arms, all `x_<experiment>` keys. */
export const SPREADS = { "app_open": ["reassertedArms()"] };

function walk(node, fn, stack = []) {
  if (!node || typeof node.type !== "string") return;
  fn(node, stack);
  stack.push(node);
  for (const v of Object.values(node)) {
    if (Array.isArray(v)) v.forEach((c) => walk(c, fn, stack));
    else if (v && typeof v.type === "string") walk(v, fn, stack);
  }
  stack.pop();
}

/** `track(…)`, `trackFunnel(…)` and `….VTAnalytics.track(…)`, optional chaining or not. */
function isSender(callee) {
  if (callee.type === "Identifier") return callee.name === "track" || callee.name === "trackFunnel";
  if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "track") return false;
  const obj = callee.object;
  return (obj.type === "Identifier" && obj.name === "VTAnalytics") || (obj.type === "MemberExpression" && !obj.computed && obj.property.name === "VTAnalytics");
}

/** A wrapper passing its own (name, props) on: `send(name, props || {})` inside `function x(name, props)`. */
function isPassThrough(call, stack) {
  const fn = [...stack].reverse().find((n) => /Function/.test(n.type));
  const [a, b] = call.arguments;
  const [pa, pb] = fn ? fn.params : [];
  if (!pa || a.type !== "Identifier" || pa.type !== "Identifier" || a.name !== pa.name) return false;
  if (!b) return true;
  const own = (n) => n.type === "Identifier" && pb && pb.type === "Identifier" && n.name === pb.name;
  return own(b) || (b.type === "LogicalExpression" && b.operator === "||" && own(b.left) && b.right.type === "ObjectExpression" && !b.right.properties.length);
}

/** The event name a call sends, a template's own key, or null when it is neither. */
function nameOf(arg) {
  if (arg?.type === "Literal" && typeof arg.value === "string") return arg.value;
  if (arg?.type === "TemplateLiteral") return arg.quasis.map((q) => q.value.cooked).join("${}");
  return null;
}

/** The keys of a props literal, and what it holds that is not a plain key. */
function keysOf(props, source) {
  const keys = [];
  const odd = [];
  for (const p of props.properties) {
    if (p.type === "SpreadElement") odd.push({ spread: source.slice(p.argument.start, p.argument.end) });
    else if (p.computed) odd.push({ computed: source.slice(p.key.start, p.key.end) });
    else keys.push(p.key.type === "Identifier" ? p.key.name : String(p.key.value));
  }
  return { keys, odd };
}

/** One send call: its event, its keys, and what the scan could not read. */
function readCall(call, stack, source, at) {
  const [a, b] = call.arguments;
  const name = nameOf(a);
  if (name === null) return isPassThrough(call, stack) ? { at, wrapper: true } : { at, unread: `name: ${a ? a.type : "none"}` };
  if (!b) return { at, name, keys: [], odd: [] };
  if (b.type !== "ObjectExpression") return { at, name, unread: `props: ${b.type}` };
  return { at, name, ...keysOf(b, source) };
}

/**
 * Every call that sends an event in these sources.
 * @param {Array<[string, string]>} sources [path, source] pairs.
 * @returns {Array<Object>} {at, name, keys, odd} for each call; {at, wrapper} for a pass-through; {at, unread} otherwise.
 */
export function sendSites(sources) {
  const sites = [];
  for (const [path, source] of sources) {
    walk(parse(source, { ecmaVersion: "latest", sourceType: "script", loc: true, range: true }), (node, stack) => {
      if (node.type === "CallExpression" && isSender(node.callee)) sites.push(readCall(node, stack, source, `${path}:${node.loc.start.line}`));
    });
  }
  return sites;
}

/** The events a site's name stands for: itself, or a template's expansions. */
const namesFor = (name) => TEMPLATE_NAMES[name] || (name.includes("${}") ? [] : [name]);

/** What one readable site cannot vouch for: an unknown template, or a spread or computed key in its props. */
function siteProblems(s) {
  const out = [];
  if (s.name.includes("${}") && !TEMPLATE_NAMES[s.name]) out.push(`${s.at}: the template name "${s.name}" is not in TEMPLATE_NAMES`);
  for (const o of s.odd) {
    if (!(o.spread && (SPREADS[s.name] || []).includes(o.spread))) out.push(`${s.at}: ${s.name} props hold ${JSON.stringify(o)}, which the scan cannot read`);
  }
  return out;
}

/** The keys sent with each event name, from every site the scan could read; what it could not, in `out`. */
function sentKeys(sites, out) {
  const sent = new Map();
  for (const s of sites) {
    if (s.wrapper) continue;
    if (s.unread) {
      out.push(`${s.at}: the scan cannot read this call (${s.unread})`);
      continue;
    }
    out.push(...siteProblems(s));
    for (const name of namesFor(s.name)) {
      if (!sent.has(name)) sent.set(name, new Set());
      s.keys.forEach((k) => sent.get(name).add(k));
    }
  }
  return sent;
}

/**
 * What the call sites and the list disagree on, as readable lines; [] when they agree exactly.
 * @param {Array<Object>} sites From sendSites.
 * @param {Map<string, string[]>} list Event name to its keys (EVENT_PROPS).
 * @param {Set<string>} names The worker's event names (EVENT_NAMES).
 */
export function listProblems(sites, list, names) {
  const out = [];
  const sent = sentKeys(sites, out);
  for (const [name, keys] of sent) {
    if (!names.has(name)) out.push(`${name}: sent by the site, not an event the worker knows`);
    const listed = list.get(name) || [];
    [...keys].filter((k) => !listed.includes(k)).forEach((k) => out.push(`${name}: the site sends "${k}", which the worker's list drops`));
  }
  for (const [name, listed] of list) {
    if (!sent.has(name)) out.push(`${name}: listed, but nothing in js/ sends it`);
    else listed.filter((k) => !sent.get(name).has(k)).forEach((k) => out.push(`${name}: "${k}" is listed, but nothing sends it`));
  }
  [...names].filter((name) => !list.has(name)).forEach((name) => out.push(`${name}: an event the worker knows with no list of keys`));
  return out;
}

/** js/analytics.js's WIRE_PROPS literal as a Map of key arrays, read from the source. */
export function wireProps(source) {
  let found = null;
  walk(parse(source, { ecmaVersion: "latest", sourceType: "script" }), (node) => {
    if (node.type === "VariableDeclarator" && node.id.name === "WIRE_PROPS") {
      found = new Map(node.init.properties.map((p) => [p.key.name ?? p.key.value, String(p.value.value).split(" ").filter(Boolean)]));
    }
  });
  return found;
}

const SHIPPED = clientFiles().map((f) => [f, readFileSync(f, "utf8")]);
const ANALYTICS = readFileSync("js/analytics.js", "utf8");

test("the worker's list of keys is exactly what js/ sends, event by event", () => {
  const sites = sendSites(SHIPPED);
  // Control: the scan reads the calls, the three ways of making them, the wrappers, and the templates.
  assert.ok(sites.filter((s) => s.name).length > 80, `control: the send calls are read (${sites.length})`);
  assert.ok(sites.some((s) => s.at.startsWith("js/app.js") && s.name === "trial_result"), "control: trackFunnel calls are read");
  assert.ok(sites.some((s) => s.name === "practice_recorded" && s.keys.includes("firstOfDay")), "control: VTAnalytics?.track?. calls are read");
  assert.ok(sites.some((s) => s.name === "tour_${}"), "control: a template name is read");
  assert.ok(sites.filter((s) => s.wrapper).length >= 8, "control: the wrappers are recognised");
  assert.deepEqual(listProblems(sites, EVENT_PROPS, EVENT_NAMES), []);
});

test("control: a key the site sends and the list lacks, a listed key nothing sends, and an event nobody sends are each caught", () => {
  const sites = sendSites(SHIPPED);
  const planted = sendSites([["planted.js", 'track("practice_start", { exerciseId: id, mode, email });']]);
  assert.deepEqual(listProblems([...sites, ...planted], EVENT_PROPS, EVENT_NAMES), ['practice_start: the site sends "email", which the worker\'s list drops']);
  const wider = new Map(EVENT_PROPS);
  wider.set("practice_recorded", [...EVENT_PROPS.get("practice_recorded"), "f0"]);
  assert.deepEqual(listProblems(sites, wider, EVENT_NAMES), ['practice_recorded: "f0" is listed, but nothing sends it']);
  const ghost = new Map(EVENT_PROPS);
  ghost.set("take_saved", ["audio"]);
  assert.deepEqual(listProblems(sites, ghost, new Set([...EVENT_NAMES, "take_saved"])), ["take_saved: listed, but nothing in js/ sends it"]);
  const unlisted = new Map(EVENT_PROPS);
  unlisted.delete("milestone");
  assert.deepEqual(listProblems(sites, unlisted, EVENT_NAMES), [
    'milestone: the site sends "n", which the worker\'s list drops',
    "milestone: an event the worker knows with no list of keys"
  ]);
});

test("control: a call the scan cannot read turns it red rather than passing unseen", () => {
  const cases = [
    ['track("practice_start", props);', "the scan cannot read this call (props: Identifier)"],
    ['track("practice_start", { ...extra });', 'practice_start props hold {"spread":"extra"}'],
    ['track("practice_start", { [k]: 1 });', 'practice_start props hold {"computed":"k"}'],
    ["track(`take_${kind}`, {});", 'the template name "take_${}" is not in TEMPLATE_NAMES'],
    ["const n = pick(); track(n, {});", "the scan cannot read this call (name: Identifier)"],
    ["function send(name, props) { other(); track(name, { audio }); }", "the scan cannot read this call (name: Identifier)"]
  ];
  const sites = sendSites(SHIPPED);
  for (const [source, expected] of cases) {
    const found = listProblems([...sites, ...sendSites([["planted.js", source]])], EVENT_PROPS, EVENT_NAMES);
    assert.equal(found.length, 1, `${source}: ${JSON.stringify(found)}`);
    assert.ok(found[0].includes(expected), `${source}: ${found[0]}`);
  }
  // And a true pass-through is not one of them: the wrappers every module uses.
  assert.deepEqual(listProblems([...sites, ...sendSites([["planted.js", "function send(name, props) { window.VTAnalytics?.track?.(name, props || {}); }"]])], EVENT_PROPS, EVENT_NAMES), []);
});

test("the browser's list is the worker's, event by event and key by key, and so is the re-assert pattern", () => {
  const wire = wireProps(ANALYTICS);
  assert.ok(wire && wire.size > 60, "control: WIRE_PROPS is read from js/analytics.js");
  assert.deepEqual([...wire], [...EVENT_PROPS]);
  assert.ok(ANALYTICS.includes(`const WIRE_REASSERT = ${REASSERT_RE};`), "WIRE_REASSERT is the worker's REASSERT_RE");
  assert.equal(REASSERT_EVENT, "app_open");
  // Control: a key dropped on one side is seen
  const drifted = wireProps(ANALYTICS.replace('practice_start: "exerciseId mode micro"', 'practice_start: "exerciseId mode"'));
  assert.notDeepEqual([...drifted], [...EVENT_PROPS]);
});

test("the worker keeps the listed keys, drops any other, and lets only app_open carry re-asserted arms", () => {
  const cid = "a1b2c3d4e5f60718";
  const kept = (name, props) => sanitizeEvent({ name, cid, props }).event.props;
  // A key nobody lists is dropped even when its value passes every generic rule
  const raised = { exerciseId: "s4-lip-trills", mode: "sustain", micro: false, email: "ana_perez", effort: 7, f0: "220.5.221.0" };
  assert.deepEqual(kept("practice_start", raised), { exerciseId: "s4-lip-trills", mode: "sustain", micro: false });
  // Control: the generic rules alone keep all three, so it is the list that dropped them
  assert.deepEqual(sanitizeProps(raised), raised);
  // app_open: its two keys and the re-asserted arms; a key shaped like an arm on any other event is dropped
  assert.deepEqual(kept("app_open", { day: "2026-12-08", loop: true, x_loop_home_2026_10: "loop", email: "ana_perez", x_ab: "a" }), {
    day: "2026-12-08",
    loop: true,
    x_loop_home_2026_10: "loop"
  });
  assert.deepEqual(kept("practice_start", { x_loop_home_2026_10: "loop" }), {});
  // An event with no keys keeps none, and nothing odd gets through the cut: a prototype key, an array, a string
  assert.deepEqual(kept("audio_compare", { n: 1 }), {});
  assert.deepEqual(listedProps("practice_start", JSON.parse('{"__proto__": {"polluted": 1}, "mode": "sustain"}')), { mode: "sustain" });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(kept("practice_start", ["exerciseId"]), {});
  assert.deepEqual(kept("practice_start", "exerciseId"), {});
});

test("a voice label the finder sends still passes the calibration's checks after the list has cut it", async () => {
  // voice-calibration.js reads finder_label's props after sanitizeEvent; a key the list dropped (the test's
  // duration, the band's top) would turn every label away without a sound. Here a label as js/voice-finder.js
  // sends it goes through the worker's own cut and then the calibration's own checks.
  const { labelProblems, cuesOf } = await import("../../workers/entitlements/src/voice-calibration.js");
  const sent = { type: "tenor", src: "teacher", when: "before", low: 46, high: 67, center: 55, speak: 46, brk: 64, ms: 60000, pick: 4000 };
  assert.deepEqual(labelProblems(sent), [], "control: the label is one the calibration keeps as sent");
  const arrived = sanitizeEvent({ name: "finder_label", cid: "a1b2c3d4e5f60718", props: { ...sent, email: "ana_perez", take: "UklGRi4A" } }).event.props;
  assert.deepEqual(labelProblems(arrived), []);
  assert.deepEqual(cuesOf(arrived), cuesOf(sent));
  assert.equal(arrived.email, undefined);
  // Control: with one key cut, the same label is turned away, so the pass above is the list keeping them
  const { ms, ...cut } = arrived;
  assert.ok(ms > 0 && labelProblems(cut).includes("too_fast"));
});
