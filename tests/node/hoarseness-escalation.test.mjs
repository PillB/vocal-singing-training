// Every place the app tells a learner when lasting hoarseness needs a doctor gives the same limit: four weeks,
// sooner with a warning sign. That is the AAO-HNS clinical practice guideline on hoarseness (Stachler et al.
// 2018, PMID 29494321: laryngoscopy when hoarseness does not resolve or improve within four weeks, or sooner when
// a serious cause is suspected). The class lessons' "How was it?" advice said three weeks while the catalog and
// the guide said four (audit of PR #67), and the daily card said "a few weeks": a learner read two limits.
//
// Wrong behaviours this rejects: a three-week (or vague "few weeks") limit next to hoarseness anywhere in js/ or a
// page; an escalation in the app's own advice (js/, the guide) that names no limit or no earlier route. Controls:
// each detector sees the defect in a planted text and passes the right one, and the scan reads the files that hold
// the advice (an empty scan would pass everything).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), "utf8");

/** Every .js under js/ (the modes too) and every page at the root, as [relative path, text]. */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(new URL(dir, root))) {
      const rel = `${dir}${name}`;
      if (statSync(new URL(rel, root)).isDirectory()) walk(`${rel}/`);
      else if (name.endsWith(".js")) out.push([rel, read(rel)]);
    }
  };
  walk("js/");
  for (const name of readdirSync(root)) if (name.endsWith(".html")) out.push([name, read(name)]);
  return out;
}

/**
 * The words a reader sees: tags and entities out, whitespace (line-wrapped HTML) as one space. Only a real tag
 * ("<" then a letter) goes: in a script "i < n" and "=>" are code, and a looser pattern ate whole functions.
 */
function plain(text) {
  return text
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?>/gi, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&[a-z]+;/g, " ")
    .replace(/\s+/g, " ");
}

const HOARSE = /\b(?:ronquera|ronca|ronco|hoarse|hoarseness|hoarser)\b/gi;
// Any limit but four weeks, or none: "tres semanas", "3 weeks", "2–3 weeks", "unas semanas", "a few weeks".
const WRONG_LIMIT = /\b(?:tres|three|dos|two|unas|pocas|few|several|varias|[1-35-9])\s+(?:semanas|weeks)\b/gi;
const FOUR_WEEKS = /\b(?:cuatro|four|4)[\s-]+(?:semanas|weeks?)\b/i;
const SOONER = /\b(?:antes|sooner|earlier)\b/i;
// Sending the reader to a clinician: "consulta a un otorrino", "ve al otorrino", "see an ENT doctor", "seek advice"
// (a verb, then within a few words who to see: "seek closure" and "in place of a doctor" are not referrals).
// "Consulta" alone is one: in Spanish it means seeing a professional ("consulta si persiste").
const REFERRAL =
  /\b(?:consult\w*|acude)\b|\b(?:ve al|see|seek)\b[^.;]{0,40}?\b(?:médico|doctor|otorrin\w*|ENT|profesional|professional|especialista|specialist|advice|consejo|help|ayuda)\b/i;
const NEAR = 200;

/** [file, snippet] for each hoarseness mention with a wrong limit within NEAR characters of it. */
export function wrongLimits(files) {
  const hits = [];
  for (const [file, raw] of files) {
    const text = plain(raw);
    const seen = new Set();
    for (const m of text.matchAll(HOARSE)) {
      const from = Math.max(0, m.index - NEAR);
      for (const bad of text.slice(from, m.index + m[0].length + NEAR).matchAll(WRONG_LIMIT)) {
        // One finding per wrong limit, however many hoarseness words stand near it
        const at = from + bad.index;
        if (seen.has(at)) continue;
        seen.add(at);
        hits.push([file, text.slice(Math.max(0, at - 60), at + 40).trim()]);
      }
    }
  }
  return hits;
}

/** The sentence around position i: from the last end of a sentence (or a string's quote) to the next. */
function sentenceAt(text, i) {
  const before = text.slice(0, i);
  const start = Math.max(before.lastIndexOf(". "), before.lastIndexOf('"'), before.lastIndexOf("`"), before.lastIndexOf(">")) + 1;
  const after = text.slice(i);
  const ends = [after.search(/\.(?:\s|"|`|$)/), after.indexOf('"'), after.indexOf("`")].filter((k) => k >= 0);
  return text.slice(start, i + (ends.length ? Math.min(...ends) + 1 : after.length)).trim();
}

/** [file, sentence] for each escalation (hoarseness and a referral in one sentence) without four weeks and a sooner route. */
export function looseEscalations(files) {
  const out = [];
  for (const [file, raw] of files) {
    const text = plain(raw);
    const seen = new Set();
    for (const m of text.matchAll(HOARSE)) {
      const s = sentenceAt(text, m.index);
      if (seen.has(s) || !REFERRAL.test(s)) continue;
      seen.add(s);
      if (!FOUR_WEEKS.test(s) || !SOONER.test(s)) out.push([file, s]);
    }
  }
  return out;
}

const FILES = sources();
// The app's own advice: the scripts and the in-app guide. The terms (terms.html) say, as a disclaimer, to see a
// professional for pain, hoarseness that does not pass or any vocal problem, with no limit and no wrong one; the
// legal wording is the owner's, so it is held by the wrong-limit scan only.
const ADVICE = FILES.filter(([f]) => f.startsWith("js/") || f === "guide.html");

test("the scan reads the files that hold hoarseness advice", () => {
  const names = FILES.map(([f]) => f);
  for (const f of ["js/modes/class-kit.js", "js/exercises-data.js", "js/exercises-locale-es.js", "js/daily-loop.js", "js/session-sets.js", "guide.html", "terms.html"]) {
    assert.ok(names.includes(f), `${f} is scanned`);
  }
  const mentions = FILES.reduce((n, [, t]) => n + [...plain(t).matchAll(HOARSE)].length, 0);
  assert.ok(mentions >= 20, `hoarseness is mentioned (${mentions} times)`);
});

test("no limit but four weeks stands next to hoarseness, in js/ or any page", () => {
  assert.deepEqual(wrongLimits(FILES), []);
});

test("every escalation in the app's advice reads four weeks, and sooner with a warning sign", () => {
  const found = ADVICE.flatMap(([file, raw]) => {
    const text = plain(raw);
    return [...text.matchAll(HOARSE)].map((m) => sentenceAt(text, m.index)).filter((s) => REFERRAL.test(s)).map((s) => [file, s]);
  });
  // Control: the escalations are found (the lessons' advice, the catalog, the daily card, the rest set, the guide)
  const where = new Set(found.map(([f]) => f));
  for (const f of ["js/modes/class-kit.js", "js/exercises-data.js", "js/exercises-locale-es.js", "js/daily-loop.js", "js/session-sets.js", "guide.html"]) {
    assert.ok(where.has(f), `an escalation is found in ${f}`);
  }
  assert.deepEqual(looseEscalations(ADVICE), []);
});

test("control: the lesson's old three-week advice, a vague 'few weeks' and a limit with no earlier route are caught; the four-week advice passes", () => {
  const es = 'hoarse: L("Descansa la voz hoy. Si la ronquera dura más de tres semanas, consulta a un médico.", "x")';
  const en = '"Rest your voice today. If hoarseness lasts more than three weeks, see a doctor."';
  const digits = "<p>See a doctor if hoarseness lasts\n   more than 3 weeks.</p>";
  const few = '"If hoarseness has not gone in a few weeks, see an ear, nose and throat doctor."';
  assert.equal(wrongLimits([["a.js", es]]).length, 1, "tres semanas");
  assert.equal(wrongLimits([["a.js", en]]).length, 1, "three weeks");
  assert.equal(wrongLimits([["a.html", digits]]).length, 1, "3 weeks across a line break");
  assert.equal(wrongLimits([["a.js", few]]).length, 1, "a few weeks");
  assert.equal(looseEscalations([["a.js", '"Si hay ronquera, descansa y consulta si persiste."']]).length, 1, "no limit at all");
  assert.equal(looseEscalations([["a.js", '"If hoarseness lasts more than four weeks, see an ENT doctor."']]).length, 1, "no earlier route");
  assert.deepEqual(looseEscalations([["a.js", '"Stop if the onset feels persistently hoarse; do not squeeze to seek closure."']]), [], "no referral, no escalation");
  const right =
    '"Descansa la voz hoy. Si la ronquera dura más de cuatro semanas, consulta a un otorrino; antes, si hay dolor, te cuesta respirar o tragar, o trabajas con la voz."';
  assert.deepEqual(wrongLimits([["a.js", right]]), []);
  assert.deepEqual(looseEscalations([["a.js", right]]), []);
  // Four weeks named elsewhere is not hoarseness advice ("Four weeks in your range")
  assert.deepEqual(wrongLimits([["a.js", '"Cuatro semanas dentro de tu meta." "Compara con una grabación de hace 2–3 semanas."']]), []);
});
