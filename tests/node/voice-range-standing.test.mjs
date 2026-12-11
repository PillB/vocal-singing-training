/**
 * The finder's line that sets a measured range against other people's tests
 * (js/voice-finder.js standingText over js/voice-type.js rangeStanding;
 * docs/66 §19). The classifier's half is pinned in voice-type.test.mjs; this
 * file pins the words in both languages, read from the finder's own code.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const FINDER_SRC = read("js/voice-finder.js");

function loadCopy(src = FINDER_SRC) {
  const doc = { readyState: "loading", addEventListener() {}, querySelector: () => null, documentElement: {} };
  const win = { document: doc, location: { search: "", hash: "", pathname: "/" } };
  vm.runInNewContext(src, { window: win, URLSearchParams, setTimeout });
  return win.VTVoiceFinder.COPY;
}

function loadType() {
  const win = {};
  win.window = win;
  vm.runInNewContext(read("js/voice-type.js"), win);
  return win.VTVoiceType;
}

/** The finder's standingText, run from its source with the finder's own fill rules and words. */
function standing(st, language, src = FINDER_SRC) {
  const fn = /function standingText\(st\) \{[\s\S]*?\n {2}\}/.exec(src)[0];
  const fill = /function fill\([^)]*\) \{[\s\S]*?\n {2}\}/.exec(src)[0];
  const copy = loadCopy(src);
  return vm.runInNewContext(
    `${fill}\nfunction tx(k, v) { return fill(COPY[L][k] != null ? COPY[L][k] : COPY.es[k], v); }\nconst lang = () => L;\n${fn}\nstandingText(ST)`,
    { COPY: copy, L: language, ST: st }
  );
}

const T = loadType();
const at = (low, high) => T.rangeStanding({ status: "labelled", band: { low, high } });

test("standing line: each language says how many held less, with the source's size and year", () => {
  assert.equal(standing(at(45, 65), "es"), "más amplio que al menos el 53 % de 8867 pruebas de rango hechas con otra app de móvil (2026)");
  assert.equal(standing(at(45, 65), "en"), "wider than at least 53% of 8,867 range tests from another phone app (2026)");
  // Wrong: under an octave nobody is known to hold less; "wider than at least 0 %" says nothing and reads as last place.
  assert.equal(standing(at(55, 61), "en"), "under an octave, like 24% of 8,867 range tests from another phone app (2026)");
  assert.doesNotMatch(standing(at(55, 61), "es"), /al menos el 0/);
  assert.equal(standing(null, "en"), "", "no comparison, no line");
});

test("standing line: the words never claim the reference counted people or a whole population", () => {
  const copy = loadCopy();
  for (const language of ["es", "en"]) {
    for (const key of ["standingAbove", "standingLowest"]) {
      const s = copy[language][key];
      assert.ok(s, `${language}.${key} exists`);
      // Wrong: the source counts tests, not people, in self-selected users of one app.
      assert.doesNotMatch(s, /personas|people|poblaci|population|everyone|todo el mundo/i, `${language}.${key}: ${s}`);
      assert.match(s, /\{tests\}/);
      assert.match(s, /\{year\}/);
    }
    // The honest note names the source and says no study counts voice types.
    assert.match(copy[language].howBody, /Perfect Pitch/);
    assert.match(copy[language].howBody, language === "es" ? /Ningún estudio ha contado cuántas personas tienen cada tipo de voz/ : /No study has counted how many people have each voice type/);
  }
});
