// The words a learner reads about the room (docs/75-MIC-HONESTY-IN-NOISE.md).
// No text the site shows may tell anyone to turn the volume up or to sing
// over the noise: a louder speaker is more piano in the microphone (the
// very bleed the check guards against), and singing over noise is the
// Lombard reflex, which strains the voice (Bottalico 2017: it starts at about
// 43 dB(A) of background). The guide says the opposite, and this test reads
// that it does, so it cannot pass on a site that says nothing at all.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => readFileSync(path.join(ROOT, f), "utf8");

/** Advice that makes the room worse, in Spanish and English; negated forms ("no cantes por encima…") are not advice. */
export const FORBIDDEN = [
  /\bsub[eaí]\s+(?:el|tu|la)\s+(?:volumen|sonido)\b/i,
  /\bturn\s+(?:it|the\s+(?:volume|sound|piano))\s+up\b/i,
  /\bturn\s+up\s+the\s+(?:volume|sound|piano)\b/i,
  /(?<!\bno\s)\bcanta\s+(?:más\s+fuerte\s+)?(?:por\s+)?encima\s+del\s+ruido/i,
  /(?<!\b(?:don't|do not)\s)\bsing\s+(?:louder\s+)?over\s+the\s+noise/i
];

/** Every string literal of a script: what it can show (its comments are left out). */
function strings(src) {
  return src.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) || [];
}

/** Every page's text with its comments and scripts taken out. */
function pageText(src) {
  return src.replace(/<!--[\s\S]*?-->/g, " ").replace(/<script[\s\S]*?<\/script>/gi, " ");
}

function shippedTexts() {
  const pages = readdirSync(ROOT).filter((f) => f.endsWith(".html"));
  const scripts = [
    ...readdirSync(path.join(ROOT, "js")).filter((f) => f.endsWith(".js")).map((f) => `js/${f}`),
    ...readdirSync(path.join(ROOT, "js/scenes")).filter((f) => f.endsWith(".js")).map((f) => `js/scenes/${f}`)
  ];
  return [
    ...pages.map((f) => ({ file: f, texts: [pageText(read(f))] })),
    ...scripts.map((f) => ({ file: f, texts: strings(read(f)) }))
  ];
}

test("the patterns catch the advice they are for, and leave its negation alone", () => {
  const hits = (s) => FORBIDDEN.some((re) => re.test(s));
  for (const bad of ["Sube el volumen del piano", "Si no lo oyes, sube el volumen.", "Turn the volume up a little", "turn up the piano", "Canta por encima del ruido", "Sing over the noise"]) {
    assert.ok(hits(bad), `not caught: ${bad}`);
  }
  for (const ok of ["No cantes por encima del ruido", "Don't sing over the noise", "más brillante sin subir el volumen", "El volumen del piano a la mitad o menos"]) {
    assert.ok(!hits(ok), `caught by mistake: ${ok}`);
  }
});

test("no page or script tells the learner to turn the volume up or to sing over the noise", () => {
  const found = [];
  let scanned = 0;
  for (const { file, texts } of shippedTexts()) {
    for (const t of texts) {
      scanned++;
      for (const re of FORBIDDEN) {
        const m = re.exec(t);
        if (m) found.push(`${file}: "${t.slice(Math.max(0, m.index - 30), m.index + 50).replace(/\s+/g, " ")}"`);
      }
    }
  }
  assert.ok(scanned > 1000, `only ${scanned} texts scanned`);
  assert.deepEqual(found, []);
});

test("the setup guide says what helps: distance, wired earphones, the piano at half volume or less, not over the noise", () => {
  const i18n = read("js/i18n.js");
  const html = pageText(read("index.html"));
  for (const [key, es, en] of [
    ["noise.setupDistance", /15–20 cm/, /15–20 cm/],
    ["noise.setupWired", /cable/, /[Ww]ired/],
    ["noise.setupVolume", /a la mitad o menos/, /half or less/],
    ["noise.setupLombard", /No cantes por encima del ruido/, /Don't sing over the noise/]
  ]) {
    const values = [...i18n.matchAll(new RegExp(`"${key.replace(".", "\\.")}":\\s*"([^"]*)"`, "g"))].map((m) => m[1]);
    assert.equal(values.length, 2, `${key}: one Spanish and one English line`);
    assert.match(values[0], es, `${key} (es)`);
    assert.match(values[1], en, `${key} (en)`);
    assert.match(html, new RegExp(`data-i18n="${key.replace(".", "\\.")}"`), `${key} is on the page`);
  }
  // The iPhone answer: earphones or an update, never "louder"
  assert.match(i18n, /"noise\.iosHelp":\s*"[^"]*auriculares con cable[^"]*actualiza iOS/);
});
