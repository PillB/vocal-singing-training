/**
 * The privacy page names everything the voice-type finder's anonymous count
 * sends (docs/66 §22), in both languages, and what it never sends.
 *
 * The keys are read from the body js/voice-finder.js sendCount builds, so a
 * field added there with no sentence here turns this red; the words for each
 * are written by hand, because the words are the test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HTML = readFileSync(new URL("../../privacy.html", import.meta.url), "utf8");
const FINDER = readFileSync(new URL("../../js/voice-finder.js", import.meta.url), "utf8");
const flat = (s) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/** The half of the page in one language: Spanish up to the English section, English after it. */
function half(html, lang) {
  const at = html.indexOf('id="en"');
  assert.notEqual(at, -1, "the page has an English section");
  return flat(lang === "es" ? html.slice(0, at) : html.slice(at));
}

/** Every key sendCount can put in its body: the literal's, and any set on it afterwards. */
export function countKeys(src) {
  const fn = /function sendCount\(result, earlier\) \{[\s\S]*?\n {2}\}/.exec(src);
  assert.ok(fn, "js/voice-finder.js has sendCount");
  const literal = /const body = \{([^}]*)\};/.exec(fn[0]);
  assert.ok(literal, "the body starts as one object literal");
  const keys = [...literal[1].matchAll(/(\w+):/g)].map((m) => m[1]);
  return keys.concat([...fn[0].matchAll(/body\.(\w+) =/g)].map((m) => m[1]));
}

/**
 * How each half says each key. `v` is the body's version, and `consent` the
 * same yes the statistics already carry where it is asked first: neither says
 * anything about the singer, so neither needs words of its own.
 */
const SAYS = {
  es: {
    v: null,
    consent: null,
    type: "el tipo que la prueba nombró primero, o que no nombró ninguno",
    span: "cuántos semitonos abarcó tu rango cómodo"
  },
  en: {
    v: null,
    consent: null,
    type: "the type the test named first, or that it named none",
    span: "how many semitones your comfortable range spanned"
  }
};
const LIMITS = {
  es: [
    "Con las estadísticas activadas",
    "primera prueba de tipo de voz en este navegador (una por perfil)",
    "mucho sonido de fondo",
    "sin el número al azar de este navegador, sin día, sin zona horaria y sin ninguna nota",
    "Nunca se cuenta la prueba de una voz que está cambiando ni un tipo elegido a mano",
    "no puede saber cuál fue la tuya ni borrarla aparte",
    "esos totales no se borran a los 180 días",
    "Cuando el recuento llega a 1000 pruebas"
  ],
  en: [
    "With statistics on",
    "first voice-type test in this browser ends (one per profile)",
    "a lot of background sound",
    "not this browser's random number, not a day, not a time zone and not a single note",
    "The test of a voice that is changing, and a type picked by hand, are never counted",
    "it cannot tell which was yours or delete it on its own",
    "those totals are not deleted after 180 days",
    "Once the count reaches 1,000 tests"
  ]
};

/** What a half of the page leaves unsaid: keys with no words, and limits not stated. */
export function unsaid(html, lang, keys) {
  const text = half(html, lang);
  const missing = keys.filter((k) => SAYS[lang][k] === undefined || (SAYS[lang][k] && !text.includes(SAYS[lang][k]))).map((k) => `key ${k}`);
  return missing.concat(LIMITS[lang].filter((l) => !text.includes(l)).map((l) => `limit "${l}"`));
}

test("the count sends the keys the page accounts for, no more", () => {
  // Wrong: a field added to the body (the browser id, the day, a note) with nothing on the privacy page.
  assert.deepEqual(countKeys(FINDER).sort(), Object.keys(SAYS.es).sort());
});

for (const lang of ["es", "en"]) {
  test(`the ${lang} half names what the count carries and what it never does`, () => {
    assert.deepEqual(unsaid(HTML, lang, countKeys(FINDER)), []);
  });
}

test("the checks see a missing sentence and a field the page does not name", () => {
  // Control for both tests above: the page without the counts' paragraph, and a body with the browser id in it.
  const without = HTML.replace(/<p>\s*Con las estadísticas activadas, cuando termina[\s\S]*?<\/p>/, "");
  assert.notEqual(without, HTML, "the Spanish paragraph is where the test looks for it");
  assert.ok(unsaid(without, "es", countKeys(FINDER)).length > 0);
  const leaky = FINDER.replace("const body = { v: 1, type: count.type, span: count.span };", "const body = { v: 1, type: count.type, span: count.span, cid: 1 };");
  assert.notEqual(leaky, FINDER);
  assert.deepEqual(unsaid(HTML, "en", countKeys(leaky)), ["key cid"]);
});
