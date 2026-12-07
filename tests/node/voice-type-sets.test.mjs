/**
 * The voice finder's plans (js/voice-type.js VOICE_SETS) run through the set
 * runner (js/session-sets.js) like any goal set, with three differences this
 * file holds (docs/66-VOICE-TYPE-FINDER.md):
 * - they are reached only from the finder's result, never listed with the goal
 *   or skill sets;
 * - finishing one earns no goal-set milestone in Tu camino (a plan picked from
 *   a four-minute mic test is a starting point, not a goal reached);
 * - analytics hears "voice-plan" and the track, never which plan: the id, the
 *   length or the step count says which band the test measured, and the
 *   changing voice's plan would say "under 16 or on hormones".
 * Each rule is also run against the source with that rule taken out.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x));
const SETS_SRC = read("js/session-sets.js");

function page({ source = SETS_SRC, lang = "es", voice = true } = {}) {
  const win = { console };
  win.window = win;
  win.document = { querySelector: () => null };
  win.addEventListener = () => {};
  const storage = new Map();
  win.localStorage = { getItem: (k) => storage.get(k) || null, setItem: (k, v) => storage.set(k, String(v)) };
  win.sessionStorage = { getItem: () => null, setItem: () => {} };
  win.navigator = { language: "en-US" };
  win.VT_BILLING_CONFIG = { skillSetsRequirePro: false, trialRequiresOptIn: true, freeTrialDays: 7 };
  runInNewContext(read("js/billing.js"), win);
  runInNewContext(read("js/exercises-data.js"), win);
  const all = [...win.VT_EXERCISES.vocal, ...win.VT_EXERCISES.singing];
  let session = null;
  win.VTStorage = { setSession: (x) => (session = x), getSession: () => session };
  win.VTI18n = { lang, t: (x) => x };
  const events = [];
  win.VTAnalytics = { track: (name, props) => events.push([name, plain(props)]) };
  const noted = [];
  win.VTPath = { noteSet: (...args) => noted.push(args), doneHtml: () => "" };
  runInNewContext(read("js/session.js"), win);
  if (voice) runInNewContext(read("js/voice-type.js"), win);
  runInNewContext(source, win);
  win.VTSets.bind({
    getTab: () => "singing",
    setTab: () => {},
    findExercise: (id) => all.find((x) => x.id === id),
    startSet: (r) => win.VTSession.start("singing", "set", r)
  });
  return { win, events, noted, session: () => session };
}

const P = page();
const IDS = P.win.VTVoiceType.VOICE_SETS.map((s) => s.id);

function cut(needle, by = "") {
  assert.ok(SETS_SRC.includes(needle), `source drift: "${needle}" moved; review this test`);
  return SETS_SRC.replace(needle, by);
}

test("every voice plan resolves, in both languages, with all its steps", () => {
  const en = page({ lang: "en" });
  for (const id of IDS) {
    const def = P.win.VTVoiceType.voiceSet(id);
    const es = P.win.VTSets.resolve(id);
    assert.equal(es.kind, "voice", id);
    assert.deepEqual(plain(es.order), plain(def.steps.map(([ex]) => ex)), `${id}: a step names an exercise this build lacks`);
    assert.ok(es.name && en.win.VTSets.resolve(id).name && es.name !== en.win.VTSets.resolve(id).name, `${id}: one name per language`);
  }
  // Control: the plans come from js/voice-type.js, and only from the resolver's voice branch.
  assert.equal(page({ voice: false }).win.VTSets.resolve("vt-low"), null);
  const blind = page({ source: cut(" || voiceSets().find((s) => s.id === id)") });
  assert.equal(blind.win.VTSets.resolve("vt-low"), null);
});

test("the plans are reached from the finder only, never listed with the goal or skill sets", () => {
  for (const track of ["singing", "vocal"]) {
    const listed = [...P.win.VTSets.list(track), ...P.win.VTSets.skillList(track)].map((s) => s.id);
    assert.ok(listed.length > 0);
    assert.deepEqual(listed.filter((id) => id.startsWith("vt-")), [], track);
  }
});

test("starting a plan runs its exercises in order as one set", () => {
  const q = page();
  const started = q.win.VTSets.start("vt-mid");
  assert.equal(started.path, "set");
  assert.equal(started.set, "vt-mid");
  assert.deepEqual(plain(started.order), plain(q.win.VTSets.resolve("vt-mid").order));
});

test("finishing a voice plan earns no goal-set milestone; a goal set still does", () => {
  const q = page();
  q.win.VTSets.onComplete({ path: "set", set: "vt-low" });
  assert.equal(q.noted.length, 0);
  q.win.VTSets.onComplete({ path: "set", set: "s-warmup" });
  assert.equal(q.noted.length, 1);
  // Planted: without the voice rule the plan would be counted as a goal reached.
  const broken = page({ source: cut('    if (set.kind === "voice") return;\n') });
  broken.win.VTSets.onComplete({ path: "set", set: "vt-low" });
  assert.equal(broken.noted.length, 1);
});

test("analytics hears 'voice-plan', never which plan (the band, or 'under 16 / hormones')", () => {
  const q = page();
  q.win.VTSets.start("vt-developing");
  q.win.VTSets.onComplete({ path: "set", set: "vt-developing" });
  q.win.VTSets.start("s-warmup");
  const sets = q.events.filter(([n]) => /^set_/.test(n)).map(([n, p]) => `${n}:${p.set}`);
  assert.deepEqual(sets, ["set_start:voice-plan", "set_complete:voice-plan", "set_start:s-warmup"]);
  // Planted: sending the plan's own id puts the developing flag in the event log.
  const leaky = page({ source: cut('track("set_start", { set: "voice-plan", track: set.track });', 'track("set_start", { set: set.id, track: set.track });') });
  leaky.win.VTSets.start("vt-developing");
  assert.ok(JSON.stringify(leaky.events).includes("vt-developing"));
});

/** Every voice plan of one track, started and finished: the props each event sent. */
function propsByPlan(q) {
  const out = {};
  for (const id of IDS) {
    q.events.length = 0;
    q.win.VTSets.start(id);
    q.win.VTSets.onComplete({ path: "set", set: id });
    const track = q.win.VTSets.resolve(id).track;
    out[track] = out[track] || {};
    out[track][id] = JSON.stringify(q.events.filter(([n]) => /^set_/.test(n)));
  }
  return out;
}

test("analytics sends the same props for every voice plan of a track: no length or step count tells them apart", () => {
  const byTrack = propsByPlan(page());
  const singing = Object.values(byTrack.singing);
  assert.ok(singing.length >= 5, "the five range plans and the changing voice's plan run on singing");
  assert.equal(new Set(singing).size, 1, JSON.stringify(byTrack.singing));
  assert.ok(singing[0].includes("set_start") && singing[0].includes("set_complete"));
  // Planted: the length and step counts back in the props tell the plans apart.
  const leaky = page({ source: cut('track("set_complete", { set: "voice-plan", track: set.track });', 'track("set_complete", { set: "voice-plan", track: set.track, practiced: n, steps: set.order.length });') });
  const leaked = propsByPlan(leaky).singing;
  assert.ok(new Set(Object.values(leaked)).size > 1, "control: the plans differ in length, so the planted props differ");
  // A goal set keeps its counts.
  const q = page();
  q.win.VTSets.start("s-warmup");
  assert.ok(Number.isFinite(q.events.find(([n]) => n === "set_start")[1].sec));
});
