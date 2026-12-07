/**
 * The exercise review (data/exercise-evidence.v1.json, docs/66-VOICE-TYPE-FINDER.md) against the catalog it
 * reviews and the voice plans that use it:
 * - every exercise has one review row, and no row reviews an exercise that is gone;
 * - a row's grade, claim, sources and voices are ones the review defines;
 * - a line the review softened is gone from the app in both languages, and the line that replaced it is there;
 * - no exercise assumes a man's or a woman's range (three steps said "male range", one "baritone warm-ups");
 * - each voice plan uses only exercises the review says serve that voice;
 * - an exercise whose line the review changed is not marked "ok", and one that lost a man's range is "neutralised";
 * - the voice plans pass the evidence gate the goal sets pass (tests/node/evidence-ledger.test.mjs): no study named
 *   before it has a record and a second reading, no study's number, nothing said for all research.
 * Each rule runs on a planted defect too, so a rule that could not see one fails here.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
// The gate's own rules, so the plans are held to the goal sets' standard and not a copy of it.
import { cardProblems, citedInText, looseYears, parityProblems } from "./evidence-ledger.test.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x));
const REVIEW = JSON.parse(read("data/exercise-evidence.v1.json"));
const LEDGER = JSON.parse(read("qa/evidence-ledger.json"));

function load() {
  const win = { console };
  win.window = win;
  runInNewContext(read("js/exercises-data.js"), win);
  runInNewContext(read("js/exercises-locale-es.js"), win);
  runInNewContext(read("js/voice-type.js"), win);
  return plain({ ex: [...win.VT_EXERCISES.vocal, ...win.VT_EXERCISES.singing], es: win.VT_EXERCISE_LOCALE_ES, plans: win.VTVoiceType.VOICE_SETS });
}
const { ex: EXERCISES, es: ES, plans: PLANS } = load();

/** Every string an exercise shows, in one language, joined. */
function words(x) {
  if (typeof x === "string") return [x];
  if (Array.isArray(x)) return x.flatMap(words);
  if (x && typeof x === "object") return Object.values(x).flatMap(words);
  return [];
}
const TEXT = { en: EXERCISES.map((e) => words(e).join("\n")).join("\n"), es: words(ES).join("\n") };

/* —— The rules, each a function over plain data —— */

/** What is wrong with the rows against the catalog and the review's own vocabularies. */
export function rowProblems(rows, catalogIds, review, ledgerKeys) {
  const out = [];
  const seen = new Set();
  const refIds = new Set(review.refs.map((r) => r.id));
  const ok = { grade: review.grades, claim: review.claims, archetype: review.archetypes };
  for (const r of rows) {
    if (seen.has(r.id)) out.push(`${r.id}: reviewed twice`);
    seen.add(r.id);
    if (!catalogIds.includes(r.id)) out.push(`${r.id}: not in the catalog`);
    if (!(r.grade in ok.grade)) out.push(`${r.id}: grade "${r.grade}" is not one the review defines`);
    if (!(r.claim in ok.claim)) out.push(`${r.id}: claim "${r.claim}" is not one the review defines`);
    if (!String(r.aim || "").trim() || !String(r.note || "").trim()) out.push(`${r.id}: no aim or no note`);
    (r.archetypes || []).filter((a) => !(a in ok.archetype)).forEach((a) => out.push(`${r.id}: voice "${a}" is not one the review defines`));
    if (!(r.archetypes || []).length) out.push(`${r.id}: serves no voice`);
    r.ledger.filter((k) => !ledgerKeys.includes(k)).forEach((k) => out.push(`${r.id}: ${k} is not in qa/evidence-ledger.json`));
    r.refs.filter((k) => !refIds.has(k)).forEach((k) => out.push(`${r.id}: reference ${k} is not listed`));
    if (r.grade === "mod" && !r.ledger.length) out.push(`${r.id}: graded moderate on no recorded study`);
  }
  catalogIds.filter((id) => !seen.has(id)).forEach((id) => out.push(`${id}: no review`));
  return out;
}

/** A softened line still in the app, or its replacement missing, in one language. */
export function softenedProblems(pairs, lang, text) {
  const out = [];
  for (const p of pairs) {
    const old = p[lang];
    if (text.includes(old)) out.push(`${lang}: still says "${old.slice(0, 48)}…"`);
    if (text.split(p.now).length !== 2) out.push(`${lang}: the new line "${p.now.slice(0, 48)}…" is not shown exactly once`);
  }
  return out;
}

const GENDERED = {
  en: /\b(?:male|female|men'?s|women'?s|man'?s|woman'?s)\b[^.\n]{0,24}\brange\b|\bbaritone warm-?ups?\b|\b(?:for|like) (?:men|women)\b/i,
  es: /rango[^.\n]{0,24}\b(?:masculino|femenino|de hombres?|de mujer(?:es)?)\b|\b(?:para|como) (?:hombres|mujeres)\b/i
};

/** Copy that ties a range or an exercise to a sex, in one language. */
export function genderedProblems(text, lang) {
  const hit = text.match(GENDERED[lang]);
  return hit ? [`${lang}: "${hit[0]}"`] : [];
}

/**
 * An exercise whose line the review changed (its `was` list) marked "ok", or one that lost a man's or a woman's
 * range not marked "neutralised". The exercise is the one that now shows the new line.
 */
export function changeProblems(was, exercises, rows) {
  const out = [];
  for (const w of was) {
    const owner = exercises.find((e) => words(e).join("\n").includes(w.now));
    const row = owner && rows.find((r) => r.id === owner.id);
    if (!row) continue;
    if (row.claim === "ok") out.push(`${row.id}: its line was changed and its claim says "ok"`);
    if (GENDERED.en.test(w.en) && row.claim !== "neutralised") out.push(`${row.id}: lost a gendered range and is "${row.claim}", not "neutralised"`);
  }
  return out;
}

/** The voices the review defines that neither a plan nor a proposal serves. */
export function uncoveredVoices(voices, candidates, plans) {
  return voices.filter((v) => !candidates.some((c) => c.for.includes(v)) && !plans.some((p) => PLAN_VOICE[p.id] === v));
}

const PLAN_VOICE = { "vt-low": "low", "vt-midlow": "midLow", "vt-mid": "mid", "vt-midhigh": "midHigh", "vt-high": "high", "vt-developing": "developing", "vt-narrative": "narrative" };

/** A plan step the review does not say serves that plan's voice. */
export function planProblems(plans, rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = [];
  for (const p of plans) {
    const voice = PLAN_VOICE[p.id];
    if (!voice) out.push(`${p.id}: a plan the review has no voice for`);
    for (const [exId] of p.steps) if (!byId.get(exId)?.archetypes.includes(voice)) out.push(`${p.id}: ${exId} is not reviewed as serving the ${voice} voice`);
  }
  return out;
}

/* —— The tests —— */

const IDS = EXERCISES.map((e) => e.id);
const KEYS = LEDGER.sources.map((s) => s.key);

test("every exercise has one review row with a grade, a claim, sources and voices the review defines", () => {
  assert.ok(IDS.length >= 50, `control: the catalog was read (${IDS.length})`);
  assert.deepEqual(rowProblems(REVIEW.exercises, IDS, REVIEW, KEYS), []);
  // Planted: a row gone, a row for an exercise that is gone, a row twice, words the review does not define.
  const rows = plain(REVIEW.exercises).filter((r) => r.id !== "s7-humming");
  rows.push({ ...rows[0], id: "s99-gone" }, { ...rows[1] });
  Object.assign(rows[2], { grade: "strong", claim: "fine", archetypes: ["baritone"], ledger: ["Nobody 2020"], refs: ["XX"] });
  Object.assign(rows[3], { grade: "mod", ledger: [] });
  const p = rowProblems(rows, IDS, REVIEW, KEYS).join("\n");
  for (const want of [/s7-humming: no review/, /s99-gone: not in the catalog/, /reviewed twice/, /grade "strong"/, /claim "fine"/, /voice "baritone"/, /Nobody 2020 is not in/, /reference XX/, /graded moderate on no recorded study/]) assert.match(p, want);
});

test("a line the review softened is gone from the app in both languages, and its replacement is shown", () => {
  assert.ok(REVIEW.was.en.length >= 15 && REVIEW.was.es.length >= 12, "control: the softened lines were read");
  assert.deepEqual([...softenedProblems(REVIEW.was.en, "en", TEXT.en), ...softenedProblems(REVIEW.was.es, "es", TEXT.es)], []);
  // Planted: the old volume line back in English, and a replacement that was never shown.
  const v2 = REVIEW.was.en.find((p) => /^Volume signals/.test(p.en));
  assert.match(softenedProblems([v2], "en", TEXT.en.replace(v2.now, v2.en)).join("\n"), /still says "Volume signals/);
  assert.match(softenedProblems([{ en: "x".repeat(60), now: "Never shown anywhere in the app." }], "en", TEXT.en).join("\n"), /not shown exactly once/);
});

test("no exercise assumes a man's or a woman's range, in either language", () => {
  assert.ok(TEXT.en.length > 20000 && TEXT.es.length > 20000, "control: every exercise's text was read");
  assert.deepEqual([...genderedProblems(TEXT.en, "en"), ...genderedProblems(TEXT.es, "es")], []);
  // Planted: the three phrasings this review removed, and their Spanish forms.
  assert.match(genderedProblems("Play a progression (mid-lower male range).", "en").join(), /male range/);
  assert.match(genderedProblems("used in baritone warm-ups", "en").join(), /baritone warm-ups/);
  assert.match(genderedProblems("Elige una nota en el rango medio masculino.", "es").join(), /rango medio masculino/);
  assert.deepEqual(genderedProblems("Choose a note low in your comfortable range.", "en"), [], "a neutral range is fine");
});

test("each voice plan uses only exercises the review says serve that voice", () => {
  assert.equal(PLANS.length, 7, "control: the plans were read");
  assert.deepEqual(planProblems(PLANS, REVIEW.exercises), []);
  // Planted: the messa di voce in the low plan (the review keeps it for middle and high voices).
  const moved = plain(PLANS);
  moved.find((p) => p.id === "vt-low").steps.push(["s11-dynamics", 90]);
  assert.deepEqual(planProblems(moved, REVIEW.exercises), ["vt-low: s11-dynamics is not reviewed as serving the low voice"]);
});

test("every exercise the review proposes names who it is for and what it needs before it ships", () => {
  const refIds = new Set(REVIEW.refs.map((r) => r.id));
  for (const c of REVIEW.candidates) {
    assert.ok(c.for.length && c.for.every((v) => v in REVIEW.archetypes), c.id);
    assert.ok(c.refs.length && c.refs.every((r) => refIds.has(r)), `${c.id}: its references are listed`);
    assert.ok(c.grade in REVIEW.grades && String(c.needs || "").trim(), c.id);
    assert.ok(!IDS.includes(c.id), `${c.id}: a proposal, not a catalog exercise`);
  }
  // Every voice the review defines has at least one proposal or a shipped plan.
  const voices = Object.keys(REVIEW.archetypes);
  assert.ok(voices.length >= 7, "control: the review's voices were read");
  assert.deepEqual(uncoveredVoices(voices, REVIEW.candidates, PLANS), []);
  // Planted: with no proposals and the narrative plan gone, the narrative voice is served by nothing.
  const left = uncoveredVoices(voices, [], PLANS.filter((p) => p.id !== "vt-narrative"));
  assert.ok(left.includes("narrative"), JSON.stringify(left));
});

test("an exercise whose line was changed is marked so, and one that lost a man's range is 'neutralised'", () => {
  assert.deepEqual(changeProblems(REVIEW.was.en, EXERCISES, REVIEW.exercises), []);
  // Planted: the row this branch first shipped, "ok" for a step that said "mid-lower male range".
  const rows = plain(REVIEW.exercises);
  rows.find((r) => r.id === "s2-solfege-chords").claim = "ok";
  assert.deepEqual(changeProblems(REVIEW.was.en, EXERCISES, rows), [
    's2-solfege-chords: its line was changed and its claim says "ok"',
    's2-solfege-chords: lost a gendered range and is "ok", not "neutralised"'
  ]);
});

/** A plan's card with its notes and octave settings taken out: "Do4" and "+1" are notes, not a study's numbers. */
const NOTES = /(?:Do|Re|Mi|Fa|Sol|La|Si|[A-G])[♯♭]?\d\b|\+1\b|\boctav[ae] 0\b/g;
function planCard(p) {
  const strip = (w) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, String(v).replace(NOTES, "·")]));
  return { id: p.id, grade: p.grade, es: strip(p.es), en: strip(p.en) };
}

/** What the evidence gate finds on the plans, in both languages, plus a study named in a sentence's brackets. */
function planGate(plans) {
  const ledger = new Map(LEDGER.sources.map((s) => [s.key, s]));
  return plans.flatMap((p) => {
    const card = planCard(p);
    const text = (w) => [w.goal, w.why, w.tip].join(" ");
    const named = ["es", "en"].flatMap((l) => [...citedInText(text(card[l])), ...looseYears(text(card[l]))].map((k) => `${p.id} ${l}: names ${k} in its text`));
    return [...cardProblems(card, "es", ledger), ...cardProblems(card, "en", ledger), ...named, ...parityProblems(text(card.es), text(card.en)).map((x) => `${p.id}: ${x}`)];
  });
}

test("the voice plans pass the goal sets' evidence gate: no study named before it is recorded and read twice", () => {
  assert.ok(PLANS.length >= 7, "control: the plans were read");
  assert.deepEqual(planGate(PLANS), []);
  // Planted: the copy this branch first shipped.
  const first = plain(PLANS);
  const low = first.find((p) => p.id === "vt-low");
  low.en.why = "In 25 singers three minutes of trills widened the range in the same session.";
  low.en.src = "Miller 1986, 2008; Meerschman et al. 2017";
  const narrative = first.find((p) => p.id === "vt-narrative");
  narrative.es.why = "Los oyentes dan más peso a los formantes (Pisanski y Rendall 2011), y no hay pruebas de que bajar el tono ayude.";
  const found = planGate(first).join(" | ");
  for (const want of [/vt-low en: says 25/, /vt-low en: graded tradition and names a study/, /vt-low: states/, /vt-narrative es: speaks for all research/, /vt-narrative es: names Pisanski 2011 in its text/]) assert.match(found, want);
  // Control: a note name is a note, not a number to source.
  assert.deepEqual(planGate([{ id: "x", grade: "trad", es: { goal: "", why: "De Sol2 a Do4, a +1 octava.", tip: "", src: "Tradición." }, en: { goal: "", why: "From G2 to C4, at +1 octave.", tip: "", src: "Tradition." } }]), []);
});
