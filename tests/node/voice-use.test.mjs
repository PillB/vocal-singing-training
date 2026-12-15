/**
 * The voice-use counter and its rest suggestion (js/voice-use.js), in a vm with a profile-keyed storage, the
 * page's toast and events stubbed, and the real local-day key (js/practice-days.js). Time is passed in, so a
 * fifteen-minute stretch runs in milliseconds. What is pinned, each against the defect it would let through:
 * - the suggestion comes once a stretch holds NUDGE_SEC of voiced time, at the next pause (never mid-phrase),
 *   and not a frame before the threshold;
 * - two listeners on the same moments count them once (a double count halves the threshold);
 * - noise and air (no periodic reading, or one under the level floor) are not voice;
 * - a stalled frame adds at most MAX_FRAME_MS (a hidden tab must not credit its gap);
 * - five quiet minutes end a stretch; four do not;
 * - once per stretch; a new stretch can be told again;
 * - the stretch survives a reload, a malformed stored bag starts over, a new day restarts the day's total only;
 * - another profile starts from its own bag.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const DAYS = readFileSync(new URL("../../js/practice-days.js", import.meta.url), "utf8");
const USE = readFileSync(new URL("../../js/voice-use.js", import.meta.url), "utf8");
const I18N = readFileSync(new URL("../../js/i18n.js", import.meta.url), "utf8");

/** A page with the module loaded; `store` outlives a page, as localStorage does. */
function page({ store = new Map(), profile = { id: "default" }, source = USE } = {}) {
  const toasts = [];
  const events = [];
  const win = {
    VTStorage: {
      getActiveProfileId: () => profile.id,
      // As js/storage.js: the named profile's key, the active one's when none is named
      getVoiceUse: (id = profile.id) => (store.has(id) ? JSON.parse(store.get(id)) : null),
      setVoiceUse: (bag, id = profile.id) => store.set(id, JSON.stringify(bag))
    },
    VTI18n: { t: (key, vars) => `${key}|${vars.n}` },
    VTToast: (text) => toasts.push(text),
    dispatchEvent: (e) => events.push(e),
    CustomEvent: class {
      constructor(type, init) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    localStorage: { getItem: () => null, setItem() {} }
  };
  win.window = win;
  runInNewContext(DAYS, win);
  runInNewContext(source, win);
  return { U: win.VTVoiceUse, toasts, events, store, profile };
}

const T0 = new Date(2026, 11, 15, 10, 0, 0).getTime(); // local 10:00, far from midnight
const FRAME = 50;
const voice = { sounding: true, rawFreq: 220 };

/** `sec` seconds of voiced engine frames from `at`; returns the time after the last frame. */
function sing(U, at, sec, extra = (t) => t) {
  const end = at + sec * 1000;
  let t = at;
  while (t < end) {
    t += FRAME;
    U.frame({ ...voice, wallDtMs: FRAME }, t);
    extra(t);
  }
  return t;
}

/** A silent frame `ms` after `at` (the pause a waiting suggestion is given in). */
function pause(U, at, ms = 1600) {
  U.frame({ sounding: false, rawFreq: null, wallDtMs: FRAME }, at + ms);
  return at + ms;
}

test("the suggestion comes once a stretch reaches 15 voiced minutes, at the next pause", () => {
  const { U, toasts, events } = page();
  assert.equal(U.NUDGE_SEC, 900);
  let t = sing(U, T0, U.NUDGE_SEC + 60); // a minute past it, still singing
  assert.equal(toasts.length, 0, "never mid-phrase");
  t = pause(U, t, 500);
  assert.equal(toasts.length, 0, "a breath is not the pause");
  pause(U, t, 1600);
  assert.deepEqual(toasts, ["voiceUse.rest|16"]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "vt:voice-rest");
  assert.equal(events[0].detail.blockMin, 16);
});

test("not a frame before the threshold", () => {
  const { U, toasts } = page();
  const t = sing(U, T0, U.NUDGE_SEC - 2);
  pause(U, t);
  U.flush(t + 2000);
  assert.equal(toasts.length, 0);
});

test("two listeners on the same take count it once", () => {
  const { U, toasts } = page();
  // Eight minutes heard by both: a double count reads sixteen and tells the learner to rest.
  const t = sing(U, T0, 8 * 60, (at) => U.addVoiced(FRAME, at));
  pause(U, t);
  assert.equal(toasts.length, 0);
  const s = U.summary(t + 2000);
  assert.equal(s.dayMin, 8);
});

test("noise and air are not voice", () => {
  const { U, toasts } = page();
  let t = T0;
  for (let i = 0; i < (16 * 60 * 1000) / FRAME; i++) {
    t += FRAME;
    U.frame({ sounding: true, rawFreq: null, wallDtMs: FRAME }, t); // hiss over the floor
    U.frame({ sounding: false, rawFreq: 180, wallDtMs: FRAME }, t); // a faint fan read as a pitch
  }
  U.flush(t);
  assert.equal(toasts.length, 0);
  assert.equal(U.summary(t).dayMin, 0);
});

test("a stalled frame adds at most MAX_FRAME_MS", () => {
  const { U } = page();
  U.frame({ ...voice, wallDtMs: 30000 }, T0 + 30000);
  assert.ok(U.summary(T0 + 30000).dayMin === 0);
  const store = new Map();
  const p = page({ store });
  p.U.frame({ ...voice, wallDtMs: 30000 }, T0 + 30000);
  p.U.flush(T0 + 30000);
  assert.equal(JSON.parse(store.get("default")).daySec, U.MAX_FRAME_MS / 1000);
});

test("five quiet minutes end a stretch; four do not", () => {
  const rested = page();
  let t = sing(rested.U, T0, 10 * 60);
  t = sing(rested.U, t + 5 * 60 * 1000 + 1000, 6 * 60);
  pause(rested.U, t);
  assert.equal(rested.toasts.length, 0, "a five-minute rest starts a new stretch");

  const short = page();
  t = sing(short.U, T0, 10 * 60);
  t = sing(short.U, t + 4 * 60 * 1000, 6 * 60);
  pause(short.U, t);
  assert.equal(short.toasts.length, 1, "four quiet minutes are inside the stretch");
});

test("once per stretch, and again in a new one", () => {
  const { U, toasts } = page();
  let t = sing(U, T0, U.NUDGE_SEC + 5);
  t = pause(U, t);
  t = sing(U, t, U.NUDGE_SEC + 5);
  t = pause(U, t);
  assert.equal(toasts.length, 1);
  t = sing(U, t + U.REST_GAP_MS + 1000, U.NUDGE_SEC + 5);
  pause(U, t);
  assert.equal(toasts.length, 2);
});

test("Stop gives a waiting suggestion", () => {
  const { U, toasts } = page();
  const t = sing(U, T0, U.NUDGE_SEC + 5);
  U.flush(t + 10);
  assert.equal(toasts.length, 1);
});

test("the stretch survives a reload; malformed bags start over; a new day restarts only the day", () => {
  const store = new Map();
  const a = page({ store });
  let t = sing(a.U, T0, 10 * 60);
  a.U.flush(t);
  const b = page({ store }); // a reload
  t = sing(b.U, t + 30 * 1000, 5 * 60 + 5);
  pause(b.U, t);
  assert.equal(b.toasts.length, 1, "ten minutes before the reload and five after are one stretch");

  for (const bad of [null, 7, [], { v: 2, blockSec: 900 }, { v: 1, blockSec: -5, daySec: "x", lastVoiceAt: NaN }]) {
    const s = a.U.sanitize(bad, "2026-12-15");
    assert.deepEqual({ ...s }, { v: 1, day: "2026-12-15", daySec: 0, blockSec: 0, lastVoiceAt: 0, nudged: false }, JSON.stringify(bad));
  }
  const kept = a.U.sanitize({ v: 1, day: "2026-12-14", daySec: 3000, blockSec: 400, lastVoiceAt: 5, nudged: true }, "2026-12-15");
  assert.equal(kept.daySec, 0, "yesterday's total is not today's");
  assert.equal(kept.blockSec, 400, "a stretch can cross midnight");
  assert.equal(kept.nudged, true);
});

test("another profile starts from its own bag", () => {
  const store = new Map();
  const first = { id: "default" };
  const a = page({ store, profile: first });
  let s = sing(a.U, T0, 62); // past a periodic save, so a copy is held when the profile changes
  first.id = "p2";
  s = sing(a.U, s, 3);
  a.U.flush(s);
  const p2 = JSON.parse(store.get("p2") || "null");
  assert.ok(p2 && p2.daySec >= 2.9 && p2.daySec <= 3.1, `the second singer's three seconds are theirs: ${p2 && p2.daySec}`);

  const profile = { id: "default" };
  const { U, toasts } = page({ profile });
  let t = sing(U, T0, 10 * 60);
  profile.id = "p2";
  t = sing(U, t + 1000, 6 * 60);
  pause(U, t);
  assert.equal(toasts.length, 0, "the second singer has six minutes, not sixteen");
});

test("the suggestion has copy in both languages with the minutes in it, and no limit or diagnosis", () => {
  for (const lang of ["es", "en"]) {
    const lines = I18N.match(/"voiceUse\.rest": "([^"]+)"/g) || [];
    assert.equal(lines.length, 2, `both languages carry voiceUse.rest (${lang})`);
    for (const l of lines) {
      assert.match(l, /\{n\}/);
      assert.doesNotMatch(l, /\b(?:safe|segur|límite|limit|daño|damage|injur|lesi)/i);
    }
  }
});

test("mutants: without the dedupe, the pause or the frame cap the counter goes wrong", () => {
  const variants = {
    noDedupe: USE.replace("const from = Math.max(at - dt, state.coveredUntil);", "const from = at - dt;"),
    noPause: USE.replace("if (at - bag.lastVoiceAt >= PAUSE_MS) emit(at);", "emit(at);"),
    noCap: USE.replace("const dt = Math.min(MAX_FRAME_MS, Math.max(0, Number(dtMs) || 0));", "const dt = Math.max(0, Number(dtMs) || 0);")
  };
  for (const [name, src] of Object.entries(variants)) assert.notEqual(src, USE, `${name} applies`);

  const dd = page({ source: variants.noDedupe });
  let t = sing(dd.U, T0, 8 * 60, (at) => dd.U.addVoiced(FRAME, at));
  pause(dd.U, t);
  assert.equal(dd.toasts.length, 1, "without the dedupe eight minutes read as sixteen");

  const np = page({ source: variants.noPause });
  t = sing(np.U, T0, 900 + 5);
  np.U.frame({ sounding: false, rawFreq: null, wallDtMs: FRAME }, t + 100);
  assert.equal(np.toasts.length, 1, "without the pause it lands mid-phrase");

  const store = new Map();
  const nc = page({ store, source: variants.noCap });
  nc.U.frame({ ...voice, wallDtMs: 30000 }, T0 + 30000);
  nc.U.flush(T0 + 30000);
  assert.equal(JSON.parse(store.get("default")).daySec, 30, "without the cap a stall is credited");
});

test("engine frames: the practice engine reports a sung tone as voice and silence as quiet", async () => {
  const { engineEnv, started, framesFor } = await import("./engine-env.mjs");
  const seen = [];
  const clock = { t: 10_000, now() { return this.t; } };
  let singing = true;
  const signal = (buf) => {
    for (let i = 0; i < buf.length; i++) buf[i] = singing ? 0.3 * Math.sin((2 * Math.PI * 220 * i) / 48000) : 0;
  };
  const env = engineEnv({ clock, signal, globals: { VTVoiceUse: { frame: (f) => seen.push({ sounding: f.sounding, rawFreq: f.rawFreq, dt: f.wallDtMs }), flush() {} } } });
  await started(env);
  const run = framesFor(env.engine, clock);
  run(1000);
  singing = false;
  run(1000);
  env.engine.stop();
  const voiced = seen.filter((f) => f.sounding && f.rawFreq != null);
  assert.ok(seen.length >= 100, `control: the engine ran its frames (${seen.length})`);
  assert.ok(voiced.length >= 50, `the sung second is voice (${voiced.length} of ${seen.length})`);
  assert.ok(voiced.every((f) => Math.abs(f.rawFreq / 220 - 1) < 0.03), "at the sung pitch");
  assert.ok(seen.slice(-20).every((f) => !(f.sounding && f.rawFreq != null)), "the silent second is not voice");
});

test("two tabs of one profile taking turns add up, and a note one tab gave is not given again by the other", () => {
  const store = new Map();
  const A = page({ store });
  const B = page({ store });
  let t = sing(A.U, T0, 5 * 60);
  A.U.flush(t);
  t = sing(B.U, t + 10_000, 5 * 60);
  B.U.flush(t);
  t = sing(A.U, t + 10_000, 5 * 60 + 5);
  pause(A.U, t);
  assert.equal(A.toasts.length, 1, "fifteen minutes across two tabs is one stretch: tab A must not write its stale five over B's");
  assert.equal(Math.round(JSON.parse(store.get("default")).daySec / 60), 15);
  t = sing(B.U, t + 3000, 60);
  pause(B.U, t);
  B.U.flush(t + 2000);
  assert.equal(B.toasts.length, 0, "tab A told the learner for this stretch");
});

test("a profile's totals are written under that profile, even when the take ends after a switch", () => {
  const store = new Map();
  const profile = { id: "default" };
  const { U } = page({ store, profile });
  let t = sing(U, T0, 10);
  profile.id = "p2";
  pause(U, t);
  U.flush(t + 2000);
  assert.equal(store.has("p2"), false, "the second profile got none of the first one's voice");
  assert.ok(JSON.parse(store.get("default")).daySec >= 9.9, "the first profile kept its ten seconds");
});
