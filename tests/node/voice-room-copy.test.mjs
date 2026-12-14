/**
 * The finder's words for a step heard over a noisy room (docs/66 §20), read
 * from the finder's own code: every line exists in both languages, and the
 * two say the same thing. tx() falls back to Spanish for a missing English
 * key, so a line lost from one language would still render, in the wrong
 * language, and no page test reads the English copy of the room.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../../js/voice-finder.js", import.meta.url), "utf8");

function loadCopy(src = SRC) {
  const doc = { readyState: "loading", addEventListener() {}, querySelector: () => null, documentElement: {} };
  const win = { document: doc, location: { search: "", hash: "", pathname: "/" } };
  vm.runInNewContext(src, { window: win, URLSearchParams, setTimeout });
  return win.VTVoiceFinder.COPY;
}

/** Keys one language has and the other lacks, as [key, the language that has it]. */
export function unpaired(copy) {
  const out = [];
  for (const [a, b] of [["es", "en"], ["en", "es"]]) {
    for (const k of Object.keys(copy[a])) if (!(k in copy[b])) out.push([k, a]);
  }
  return out;
}

test("every line of the finder exists in both languages", () => {
  assert.deepEqual(unpaired(loadCopy()), []);
});

test("control: a line written in one language only is found", () => {
  const copy = loadCopy();
  const en = { ...copy.en };
  delete en.insNoisy;
  assert.deepEqual(unpaired({ es: copy.es, en }), [["insNoisy", "es"]]);
  assert.deepEqual(unpaired({ es: { a: 1 }, en: { a: 1, b: 2 } }), [["b", "en"]]);
});

test("the room's three lines say the same in both languages, and the too-short screen promises no estimate", () => {
  // Wrong behaviour: an English line that names no background sound, a step line that does not ask for a
  // redo, a result line that does not call the answer a first estimate, or a too-short screen that does.
  const { es, en } = loadCopy();
  assert.match(es.stepNoisy, /sonido de fondo/);
  assert.match(en.stepNoisy, /background sound/);
  assert.match(es.stepNoisy, /repite/i);
  assert.match(en.stepNoisy, /redo/i);
  assert.match(es.resultNoisy, /primera estimación/);
  assert.match(en.resultNoisy, /first estimate/);
  assert.match(es.insNoisy, /sonido de fondo/);
  assert.match(en.insNoisy, /background sound/);
  assert.doesNotMatch(es.insNoisy, /estimaci/);
  assert.doesNotMatch(en.insNoisy, /estimate/);
});
