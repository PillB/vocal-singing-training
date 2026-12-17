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

/** The finder's shareText, run from its source with the finder's words and js/voice-type.js's names. */
function shareLine(s, language, src = FINDER_SRC) {
  const fn = /function shareText\(s\) \{[\s\S]*?\n {2}\}/.exec(src)[0];
  const fill = /function fill\([^)]*\) \{[\s\S]*?\n {2}\}/.exec(src)[0];
  return vm.runInNewContext(
    `${fill}\nfunction tx(k, v) { return fill(COPY[L][k] != null ? COPY[L][k] : COPY.es[k], v); }\nconst lang = () => L;\nconst VT = () => TYPE;\n${fn}\nshareText(S)`,
    { COPY: loadCopy(src), L: language, S: s, TYPE: T }
  );
}

test("own counts (docs/66 §22): the range line names this site's first tests, and under 1 % narrower is not 'wider than 0 %'", () => {
  const own = (below, tests = 1200) => ({ n: 20, below, share: 50, tests, own: true });
  assert.equal(standing(own(10), "es"), "más amplio que el 10 % de 1200 primeras pruebas hechas aquí");
  assert.equal(standing(own(10), "en"), "wider than 10% of 1,200 first tests taken here");
  assert.equal(standing(own(64, 12431), "es"), "más amplio que el 64 % de 12.431 primeras pruebas hechas aquí");
  // Wrong: "wider than 0 %" for the narrowest, which says nothing and reads as last place.
  assert.equal(standing(own(0), "es"), "entre los más estrechos de 1200 primeras pruebas hechas aquí");
  assert.equal(standing(own(0), "en"), "among the narrowest of 1,200 first tests taken here");
  // Control: the same numbers without `own` still read as the reference's, with its year.
  assert.match(standing({ ...own(10), year: 2026, own: undefined }, "en"), /another phone app \(2026\)/);
});

test("own counts: the type line says how often that type came first here, in whole percents that never round up to all", () => {
  const s = (share, type = "baritone") => ({ type, share, tests: 1200 });
  assert.equal(shareLine(s(30), "es"), "Barítono salió primero en el 30 % de 1200 primeras pruebas hechas aquí");
  assert.equal(shareLine(s(30), "en"), "Baritone came first in 30% of 1,200 first tests taken here");
  assert.equal(shareLine(s(10.4, "soprano"), "en"), "Soprano came first in 10% of 1,200 first tests taken here");
  // Wrong: "0 %" for a type that did come first, rarely; "100 %" for one short of every test.
  assert.equal(shareLine(s(0.6), "en"), "Baritone came first in under 1% of 1,200 first tests taken here");
  assert.equal(shareLine(s(0.6), "es"), "Barítono salió primero en menos del 1 % de 1200 primeras pruebas hechas aquí");
  assert.match(shareLine(s(99.6), "en"), / 99% /);
  assert.match(shareLine(s(100), "en"), / 100% /);
  assert.equal(shareLine(null, "en"), "");
});

test("own counts: the words say tests taken here, never people in general, and the note says who took them", () => {
  const copy = loadCopy();
  for (const language of ["es", "en"]) {
    for (const key of ["standingOwn", "standingOwnLowest", "shareVal", "shareValUnder"]) {
      const s = copy[language][key];
      assert.ok(s, `${language}.${key} exists`);
      // Wrong: the counts are self-selected first tests of one site, as the finder estimates them, not a population.
      assert.doesNotMatch(s, /personas|people|poblaci|population|everyone|todo el mundo|rar[oe]/i, `${language}.${key}: ${s}`);
      assert.match(s, language === "es" ? /primeras pruebas hechas aquí/ : /first tests taken here/, `${language}.${key}`);
      assert.match(s, /\{tests\}/);
    }
    const how = copy[language].howBody;
    assert.match(how, language === "es" ? /Hasta que 1000 personas/ : /Until 1,000 people/);
    assert.match(how, language === "es" ? /no un profesor/ : /not a teacher's/);
    assert.match(how, language === "es" ? /no dice cuánta gente en general tiene tu voz/ : /says nothing about how common your voice is in general/);
  }
});
