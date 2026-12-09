/**
 * The privacy page names everything the voice-type finder's teacher question
 * sends (docs/66 §8 and §17), in both languages.
 *
 * `finder_label` is the one count that carries measurements: the type a
 * person names, who gave it, and five notes of their take. The worker's event
 * list says the privacy page names it (workers/entitlements/src/events.js).
 * This test reads the props from the call in js/voice-finder.js itself, so a
 * prop added there without a sentence on the page turns it red, and holds
 * each half of privacy.html to the words that say each prop, the
 * half-semitone rounding, who is never asked, and how long it is kept.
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

/** The keys of the object literal the page sends as finder_label, in order. */
export function labelProps(src) {
  const call = /track\("finder_label",\s*\{([\s\S]*?)\}\);/.exec(src);
  assert.ok(call, "js/voice-finder.js sends finder_label with an object literal");
  return [...call[1].matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*:/g)].map((m) => m[1]);
}

/** How each half says each prop, and the limits it must state. Written by hand: the words are the test. */
const SAYS = {
  es: {
    type: "el tipo que elegiste",
    src: "si te lo dijo un profesor o lo decidiste tú",
    when: "antes o después de ver el resultado",
    low: "la más grave",
    high: "la más aguda",
    center: "el centro de la canción",
    speak: "la de tu voz al hablar",
    brk: "la del cambio de registro",
    ms: "cuánto tardaste en la prueba",
    pick: "y en contestar"
  },
  en: {
    type: "the type you chose",
    src: "whether a teacher said it or you decided it",
    when: "before or after seeing the result",
    low: "the lowest",
    high: "the highest",
    center: "the centre of the song",
    speak: "your speaking voice",
    brk: "your register change",
    ms: "how long the test",
    pick: "and your answer took"
  }
};
const LIMITS = {
  es: ["redondeadas a medio semitono", "pulsas Enviar", "16 años", "se borra a los 180 días", "Nunca se envía tu voz"],
  en: ["rounded to half a semitone", "press Send", "under 16", "deleted after 180 days", "Your voice and recordings are never sent"]
};

/** What a half of the page leaves unsaid: props with no words, and limits not stated. */
export function unsaid(html, lang, props) {
  const text = half(html, lang);
  const missing = props.filter((p) => !SAYS[lang][p] || !text.includes(SAYS[lang][p])).map((p) => `prop ${p}`);
  return missing.concat(LIMITS[lang].filter((l) => !text.includes(l)).map((l) => `limit "${l}"`));
}

test("the label sends the ten props the page names, no more", () => {
  // Wrong: a prop added to the call (a sixth note, the result's names) with nothing on the privacy page.
  assert.deepEqual(labelProps(FINDER).sort(), Object.keys(SAYS.es).sort());
});

for (const lang of ["es", "en"]) {
  test(`the ${lang} half names every prop of the label and its limits`, () => {
    assert.deepEqual(unsaid(HTML, lang, labelProps(FINDER)), []);
  });
}

test("control: a page without the paragraph, and a call with an eleventh prop, are each reported", () => {
  const cut = HTML.replace(/<p>\s*Al terminar la prueba de tipo de voz[\s\S]*?<\/p>/, "").replace(/<p>\s*When the voice-type test ends[\s\S]*?<\/p>/, "");
  assert.notEqual(cut, HTML, "the paragraphs were found to cut");
  assert.ok(unsaid(cut, "es", labelProps(FINDER)).includes("prop low"));
  assert.ok(unsaid(cut, "en", labelProps(FINDER)).includes("limit \"rounded to half a semitone\""));
  const more = FINDER.replace("        pick: now - t.shown\n", "        pick: now - t.shown,\n        names: r.candidates\n");
  assert.notEqual(more, FINDER, "the call was found to extend");
  assert.deepEqual(unsaid(HTML, "es", labelProps(more)), ["prop names"]);
});
