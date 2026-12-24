// The move to the app's own domain (js/origin-move.js, docs/55): what the old address sends is practice and
// nothing else, and the new one keeps only a payload of that shape. Each test pairs the payload the real
// exporter builds (accepted) with the one change that must be refused; the wrong behaviour is named in each.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

/** The shipped js/storage.js and js/origin-move.js over a localStorage that is a Map. */
function load({ withSync = true, refuses = () => false } = {}) {
  const data = new Map();
  // `refuses(key)`: this browser's storage throws on that write, as a full quota does
  const quota = () => Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
  const store = () => ({ getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { if (refuses(k)) throw quota(); data.set(k, String(v)); }, removeItem: (k) => data.delete(k) });
  let seq = 0;
  const window = { localStorage: store(), sessionStorage: store(), addEventListener() {}, dispatchEvent() {}, location: { origin: "https://pillb.github.io", search: "", hash: "" } };
  const ctx = { window, localStorage: window.localStorage, crypto: { randomUUID: () => `id${++seq}` }, console, Math, Number, String, Object, Array, JSON, Date, Set, Map, URLSearchParams, CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } } };
  ctx.self = window;
  runInNewContext(read("js/storage.js"), ctx);
  if (withSync) runInNewContext(read("js/sync.js"), ctx);
  runInNewContext(read("js/origin-move.js"), ctx);
  return { S: window.VTStorage, M: window.VTMove, data };
}

/** Practice in two profiles, settings, and every credential the old address may hold. */
function seeded() {
  const env = load();
  const { S, data } = env;
  S.saveExerciseResult("lip-trill", { score: 72, metrics: {}, notes: "", durationSec: 30 });
  const rosa = S.createProfile("Rosa", { maxSlots: 3 });
  S.setActiveProfile(rosa.id);
  S.saveExerciseResult("humming", { score: 64, metrics: {}, notes: "", durationSec: 20 });
  S.setActiveProfile("default");
  data.set("vt_lang", "en");
  data.set("vt_analytics_optout_v1", "1");
  data.set("vt_account_session_v1", JSON.stringify({ token: "DUMMY-SESSION" }));
  data.set("vt_license_v1", JSON.stringify({ token: "DUMMY-LICENCE" }));
  data.set("vt_billing_v1", JSON.stringify({ sessionId: "DUMMY-CHECKOUT" }));
  data.set("vt_ab_v1", JSON.stringify({ cid: "DUMMY-CID" }));
  return { ...env, rosa };
}

const edit = (text, fn) => {
  const d = JSON.parse(text);
  fn(d);
  return JSON.stringify(d);
};

test("the exporter sends every profile's practice and the chosen settings, and no credential or browser id", () => {
  const { M, rosa } = seeded();
  const text = M.buildPayload();
  for (const secret of ["DUMMY-SESSION", "DUMMY-LICENCE", "DUMMY-CHECKOUT", "DUMMY-CID"]) assert.ok(!text.includes(secret), `the payload carries ${secret}`);
  const parsed = M.parsePayload(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.deepEqual(parsed.data.profiles.map((p) => p.id), ["default", rosa.id]);
  assert.equal(Object.keys(parsed.data.bags[rosa.id].progress).length, 1, "the second profile's take is in its own bag");
  assert.equal(parsed.data.prefs.vt_lang, "en");
  assert.equal(parsed.data.prefs.vt_analytics_optout_v1, "1", "an opt-out left behind would count somebody who said no");
});

test("a payload naming anything but practice is refused whole, at every level", () => {
  const { M } = seeded();
  const good = M.buildPayload();
  const cases = [
    ["a credential beside the practice", (d) => { d.session = "DUMMY-SESSION"; }, "unexpected_key"],
    ["a credential among the settings", (d) => { d.prefs.vt_account_session_v1 = "{}"; }, "unexpected_key"],
    ["a browser id among the settings", (d) => { d.prefs.vt_ab_v1 = "{}"; }, "unexpected_key"],
    ["a section no bag has", (d) => { d.bags.default.licence = "x"; }, "unexpected_key"],
    ["a bag for a profile it does not list", (d) => { d.bags.p_ghost = {}; }, "unexpected_key"],
    ["a list where the practice is an object", (d) => { d.bags.default.progress = []; }, "bad_bag"],
    ["an object where the pitch checks are a list", (d) => { d.bags.default.pitchChecks = {}; }, "bad_bag"],
    ["a setting that is not text", (d) => { d.prefs.vt_lang = 1; }, "bad_prefs"],
    ["four profiles", (d) => { d.profiles.push({ id: "p_a", name: "a" }, { id: "p_b", name: "b" }); }, "bad_profiles"],
    ["no default profile", (d) => { d.profiles = d.profiles.slice(1); d.bags = {}; }, "bad_profiles"],
    ["a profile id that is not one", (d) => { d.profiles[1].id = "../x"; }, "bad_profiles"],
    ["another format", (d) => { d.v = 2; }, "bad_version"]
  ];
  for (const [label, change, reason] of cases) {
    const result = M.parsePayload(edit(good, change));
    assert.deepEqual([result.ok, result.reason], [false, reason], label);
  }
  assert.equal(M.parsePayload(good).ok, true, "the same payload unchanged is kept");
  assert.equal(M.parsePayload({}).reason, "not_text");
  assert.equal(M.parsePayload("{").reason, "not_json");
});

test("a payload past the size cap is refused before it is parsed, one under it is read", () => {
  const { M } = seeded();
  const good = M.buildPayload();
  const pad = (n) => edit(good, (d) => { d.prefs.vt_settings_v1 = "x"; d.exportedAt = "x".repeat(n); });
  const room = M.MAX_PAYLOAD_CHARS - pad(0).length;
  assert.equal(M.parsePayload(pad(room)).ok, true, "exactly at the cap");
  assert.equal(M.parsePayload(pad(room + 1)).reason, "too_large");
});

test("keeping a payload merges it with this browser's practice and settings, and replaces neither", () => {
  const from = seeded();
  const text = from.M.buildPayload();
  const here = load();
  here.S.saveExerciseResult("siren", { score: 50, metrics: {}, notes: "", durationSec: 10 });
  here.data.set("vt_lang", "es");
  const before = Object.keys(here.S.readSyncBag("default").progress);
  const told = [];
  here.S.onSyncedChange((id) => told.push(id));
  const result = here.M.applyImport(here.M.parsePayload(text).data);
  assert.equal(result.ok, true);
  // The sync hears of each profile written, so a signed-in learner's account gets the practice too
  assert.deepEqual([...told].sort(), ["default", from.rosa.id].sort());
  const after = Object.keys(here.S.readSyncBag("default").progress).sort();
  assert.deepEqual(after, [...before, "lip-trill"].sort(), "this browser's own take stays beside the one that came");
  assert.equal(here.data.get("vt_lang"), "es", "a setting chosen here is not overwritten");
  assert.equal(here.data.get("vt_analytics_optout_v1"), "1", "a setting not chosen here comes across");
  assert.deepEqual(here.S.getProfiles().list.map((p) => p.name).sort(), ["Rosa", here.S.getProfiles().list.find((p) => p.id === "default").name].sort());
  assert.ok(here.data.get("vt_moved_v1"), "the move is remembered, so it is not offered again");
  // A browser with no practice here holds only the defaults the app wrote on arrival: the old settings replace them
  const fresh = load();
  fresh.data.set("vt_lang", "es");
  fresh.M.applyImport(fresh.M.parsePayload(text).data);
  assert.equal(fresh.data.get("vt_lang"), "en");
  // Without the merge (VTSync missing) nothing is kept, rather than this browser's practice overwritten
  const bare = load({ withSync: false });
  bare.S.saveExerciseResult("siren", { score: 50, metrics: {}, notes: "", durationSec: 10 });
  assert.deepEqual(JSON.parse(JSON.stringify(bare.M.applyImport(bare.M.parsePayload(text).data))), { ok: false, reason: "unavailable" });
  assert.deepEqual(Object.keys(bare.S.readSyncBag("default").progress), ["siren"]);
  // Kept again: a union, nothing doubles
  const takes = () => Object.values(here.S.readSyncBag("default").progress).reduce((n, r) => n + r.history.length, 0);
  const once = takes();
  here.M.applyImport(here.M.parsePayload(text).data);
  assert.equal(takes(), once);
});

test("a move this browser cannot store is not kept: no settings, no moved flag, so no acknowledgement", () => {
  const text = seeded().M.buildPayload();
  // The page works on (QA-47 holds refused writes in memory), but none of it would survive a reload
  for (const [label, refuses] of [
    ["the profiles list", (k) => k === "vt_profiles_v1"],
    ["one profile's practice", (k) => /^vt_progress_v1/.test(k)],
    ["everything", () => true]
  ]) {
    let full = false;
    const here = load({ refuses: (k) => full && refuses(k) });
    here.S.getProfiles();
    full = true;
    const result = JSON.parse(JSON.stringify(here.M.applyImport(here.M.parsePayload(text).data)));
    assert.deepEqual(result, { ok: false, reason: "not_saved" }, label);
    assert.equal(here.data.get("vt_moved_v1"), undefined, `${label}: the move is not remembered, so it can be offered again`);
    assert.equal(here.data.get("vt_lang"), undefined, `${label}: no setting is taken from a move that was not kept`);
  }
  // Control: the same payload into storage with room is kept
  const roomy = load();
  assert.equal(roomy.M.applyImport(roomy.M.parsePayload(text).data).ok, true);
});

test("a stored bag says it was stored; one held in memory says it was not", () => {
  let full = false;
  const here = load({ refuses: (k) => full && /^vt_progress_v1/.test(k) });
  const bag = here.S.readSyncBag("default");
  bag.progress = { "lip-trill": { history: [{ score: 70, at: "2026-12-24T00:00:00Z" }] } };
  assert.equal(here.S.writeSyncBag(bag, "default").saved, true);
  full = true;
  assert.equal(here.S.writeSyncBag(bag, "default").saved, false);
});
