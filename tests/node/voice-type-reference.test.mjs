/**
 * Drift gate for the voice-type finder's numbers. The anchors, weights and
 * plan note spans live twice: in js/voice-type.js, where they run, and in
 * data/voice-type-reference.v1.json, where each carries its source and
 * evidence grade (docs/66-VOICE-TYPE-FINDER.md). The plan spans live a third
 * time in the exercises themselves (js/practice-profiles.js zones and roots,
 * js/practice-modes.js PZ_HUM). Any one edited alone turns this red.
 *
 * Each comparison also runs on a planted copy with one number changed, so a
 * comparison that could not see a difference is caught here, not in review.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const REF = JSON.parse(read("data/voice-type-reference.v1.json"));

function module() {
  const win = {};
  win.window = win;
  runInNewContext(read("js/voice-type.js"), win);
  return JSON.parse(JSON.stringify(win.VTVoiceType));
}
const T = module();

/** Every place the module and the reference file disagree. */
function drift(mod, ref) {
  const c = ref.classifier;
  const out = [];
  const same = (what, a, b) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${what}: module ${JSON.stringify(a)} ≠ reference ${JSON.stringify(b)}`);
  };
  same("order", mod.ORDER, c.order);
  for (const k of ["low", "center", "high", "brk", "speak"]) {
    same(`anchors.${k}`, mod.ANCHORS[k], c.anchors[k].midi);
    same(`weights.${k}`, mod.WEIGHTS[k], c.weights[k]);
    same(`sigma.${k}`, mod.SIGMA[k], c.sigma[k]);
  }
  same("prior", mod.PRIOR, c.prior.values);
  same("minBandSt", mod.MIN_BAND_ST, c.rules.minBandSt);
  same("fitMin", mod.FIT_MIN, c.rules.fitMin);
  same("planSpans", mod.PITCH_SPANS, ref.planSpans.spans);
  return out;
}

test("module and reference file carry the same numbers", () => {
  assert.deepEqual(drift(T, REF), []);
  // Planted: one anchor moved in the module, one weight in the file.
  const moved = JSON.parse(JSON.stringify(T));
  moved.ANCHORS.center[2] += 1;
  assert.match(drift(moved, REF).join("\n"), /anchors\.center/);
  const edited = JSON.parse(JSON.stringify(REF));
  edited.classifier.weights.speak = 0.3;
  assert.match(drift(T, edited).join("\n"), /weights\.speak/);
});

test("the register-shift anchors are Miller's passaggi: secondo for men's types, primo for women's", () => {
  const byId = Object.fromEntries(REF.types.map((t) => [t.id, t]));
  const want = T.ORDER.map((id) => {
    const p = byId[id].passaggio;
    return ["bass", "baritone", "tenor"].includes(id) ? p.secondo[1] : p.primo[1];
  });
  assert.deepEqual(T.ANCHORS.brk, want);
  assert.notDeepEqual(T.ORDER.map((id) => byId[id].passaggio.primo[1]), T.ANCHORS.brk, "control: primo for every type is a different list");
});

test("every source an anchor cites is in the source list", () => {
  const ids = new Set(REF.sources.map((s) => s.id));
  const cited = [];
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.entries(x).forEach(([k, v]) => (k === "src" ? cited.push(...[].concat(v)) : walk(v)));
  };
  walk(REF.classifier);
  const missing = cited.filter((s) => !ids.has(s));
  assert.deepEqual(missing, []);
  assert.ok(cited.length >= 8, "the classifier cites its sources");
});

test("the reference names no input the module must never read", () => {
  for (const banned of ["sex", "gender", "height", "weight", "appearance"]) assert.ok(REF.classifier.notInputs.includes(banned), banned);
  assert.ok(!/"sex"\s*:/.test(read("data/voice-type-reference.v1.json")), "no type is filed under a sex");
  assert.ok(!/\.(sex|gender)\b/.test(read("js/voice-type.js")), "the module reads no sex or gender field");
});

/* —— The plan spans against the exercises themselves —— */

const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midiOf = (name) => {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  return 12 * (Number(m[3]) + 1) + NOTE[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
};

function profiles(source) {
  const win = {};
  win.window = win;
  runInNewContext(source, win);
  return win.VT_PRACTICE_PROFILES;
}

const PROFILES_SRC = read("js/practice-profiles.js");
const MODES_SRC = read("js/practice-modes.js");

/** What each pitched exercise really asks for at octave 0, read from where it is defined (or a planted copy). */
function actualSpans(profilesSrc = PROFILES_SRC, modesSrc = MODES_SRC) {
  const P = profiles(profilesSrc);
  const out = {};
  for (const id of ["s21-chest-resonance", "s22-mid-voice-hola", "s23-mask-ya", "s24-nana-high"]) {
    const notes = P[id].zones.flatMap((z) => z.notes).map(midiOf);
    out[id] = [Math.min(...notes), Math.max(...notes)];
  }
  const s27 = P["s27-lip-trill-solfege"];
  out["s27-lip-trill-solfege"] = [s27.rootMidi, s27.topRootMidi + 7];
  const s10 = P["s10-five-note"].roots;
  out["s10-five-note"] = [Math.min(...s10), Math.max(...s10) + 7];
  const hum = /const PZ_HUM = \{[^}]*?notes: \[([\d,\s]+)\]/.exec(modesSrc);
  const humNotes = hum[1].split(",").map(Number);
  out["s7-humming"] = [Math.min(...humNotes), Math.max(...humNotes)];
  return out;
}

/** A source with one exact passage replaced, refusing a passage that moved. */
function plant(source, from, to) {
  assert.equal(source.split(from).length, 2, `source drift: "${from}" moved; review this test`);
  return source.replace(from, to);
}

test("plan note spans match the exercises' own notes", () => {
  assert.deepEqual(T.PITCH_SPANS, actualSpans());
  // Planted in the exercises themselves: the reader must see a zone that moved
  // its top note up a tone, and a hum pattern that moved, or a plan's top-of-band
  // check would run on notes the exercise no longer sings.
  const nana = plant(PROFILES_SRC, 'notes: ["G3", "A3", "B3", "C4", "B3", "A3"]', 'notes: ["G3", "A3", "B3", "D4", "B3", "A3"]');
  assert.deepEqual(actualSpans(nana)["s24-nana-high"], [55, 62]);
  assert.notDeepEqual(T.PITCH_SPANS, actualSpans(nana));
  const hum = plant(MODES_SRC, "notes: [48, 50, 52, 53, 55]", "notes: [48, 50, 52, 53, 57]");
  assert.deepEqual(actualSpans(PROFILES_SRC, hum)["s7-humming"], [48, 57]);
});
