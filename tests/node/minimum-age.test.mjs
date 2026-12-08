/**
 * The minimum age for an account is 14 in both languages of the terms
 * (docs/launch/06-RECORDS-OF-PROCESSING.md; counsel's question 8).
 *
 * Why 14: Peru's data-protection regulation (DS 016-2024-JUS) lets a person of
 * 14 to 17 consent to the processing of their own data, and needs the consent
 * of a parent or guardian below that. The terms said 13, the age of the United
 * States' COPPA, which Peru's law does not use. An account holds an email, so
 * creating one at 13 needed a guardian's consent the site never asked for.
 *
 * What is checked: every sentence of the terms that states the age to open an
 * account, in Spanish and in English, states 14; "13 años" and "13 or older"
 * appear nowhere a visitor reads; and a reworded sentence that no longer
 * matches fails loudly instead of leaving nothing to compare.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** The Spanish and English halves of a bilingual page (the English one is `<section lang="en">`), as offer-consistency reads them. */
function halves(html) {
  const at = html.indexOf('<section lang="en"');
  return at < 0 ? { es: html, en: "" } : { es: html.slice(0, at), en: html.slice(at) };
}

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8");
export const MINIMUM_AGE = 14;
const PAGES = ["terms.html", "privacy.html", "index.html", "js/i18n.js"];

/** Problems with the minimum age a set of pages states. */
export function ageProblems(files) {
  const out = [];
  const t = halves(files["terms.html"]);
  const stated = [
    ...[...t.es.matchAll(/tener (\d+) años o más para crearla/g)].map((m) => ["Spanish terms", Number(m[1])]),
    ...[...t.en.matchAll(/You need to be (\d+) or older to create one/g)].map((m) => ["English terms", Number(m[1])])
  ];
  for (const lang of ["Spanish terms", "English terms"]) if (!stated.some(([w]) => w === lang)) out.push(`cannot read the minimum age in the ${lang}: reword this test's pattern with the page, do not drop it`);
  for (const [where, age] of stated) if (age !== MINIMUM_AGE) out.push(`the ${where} say ${age}, not ${MINIMUM_AGE}`);
  for (const [name, text] of Object.entries(files)) if (/\b13 años\b|\b13 or older\b|\bunder 13\b|\bmenores de 13\b/i.test(text)) out.push(`${name} still names 13 as an age`);
  return out;
}

const shipped = () => Object.fromEntries(PAGES.map((p) => [p, read(p)]));

test("the terms state 14 as the minimum age in both languages, and no page names 13", () => {
  assert.deepEqual(ageProblems(shipped()), []);
});

test("control: '13 años' in the Spanish terms is caught", () => {
  const f = shipped();
  f["terms.html"] = f["terms.html"].replace("tener 14 años o más", "tener 13 años o más");
  assert.deepEqual(ageProblems(f), ["the Spanish terms say 13, not 14", "terms.html still names 13 as an age"]);
});

test("control: the English terms drifting to 13 is caught on their own", () => {
  const f = shipped();
  f["terms.html"] = f["terms.html"].replace("You need to be 14 or older", "You need to be 13 or older");
  assert.deepEqual(ageProblems(f), ["the English terms say 13, not 14", "terms.html still names 13 as an age"]);
});

test("control: a reworded age sentence fails loudly", () => {
  const f = shipped();
  f["terms.html"] = f["terms.html"].replace("Hace falta tener 14 años o más para crearla", "Es para mayores de 14 años");
  assert.deepEqual(ageProblems(f), ["cannot read the minimum age in the Spanish terms: reword this test's pattern with the page, do not drop it"]);
});
