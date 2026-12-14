// The evidence gate's rules, as functions over text: what a card or a drill says about a study against the
// study's record in qa/evidence-ledger.json. tests/node/evidence-ledger.test.mjs states why each rule exists and
// holds the app's copy to them; tests/node/exercise-evidence.test.mjs holds the voice plans to the same rules.
//
// A module of its own, not a test file: Playwright collects every *.test.mjs under tests/ and refuses a test
// file that imports another ("should not import test file"), which failed every browser job of PR #68.

// A year with the letter that tells two papers of one author and year apart: "2025a".
const YEAR = /\b(?:19|20)\d\d[a-z]?\b/;
export const YEARS = /\b(?:19|20)\d\d[a-z]?\b/g;
const SURNAME = /\p{Lu}[\p{L}'’-]+/u;
// A review, or a trial with a comparison group. A dose comparison with no untreated group is neither.
const CONTROLLED = ["review", "rct", "controlled"];
// Sentences about all research, which no reading of a few studies can support.
const ABSOLUTE =
  /ning[uú]n estudio|nadie ha |sin estudios|no existen? estudios?|no se ha (?:probado|mostrado|medido|demostrado)|no está (?:probado|mostrado|demostrado)|falta medir|\bno stud(?:y|ies)\b|\bnobody has\b|\bno one has\b|\b(?:has|have) not been (?:shown|tested|measured|proven)\b|\bis not (?:shown|proven)\b|\bnot yet (?:measured|tested)\b|\bnever been\b|\bthere is no evidence\b|no hay (?:evidencia|pruebas|estudios)/i;

// A ranking of the evidence, which the record of one study cannot support.
const RANKING =
  /(?:mejor|m[aá]s) (?:estudiad|investigad|respaldad|comprobad|documentad)|la mejor evidencia|m[aá]s evidencia|mayor (?:respaldo|evidencia)|\b(?:best|most|better|more)[- ](?:widely[- ])?(?:studied|researched|supported|proven|documented)\b|\b(?:strongest|best|most) (?:evidence|support)\b/i;
// What no card or drill may say, each as [the pattern, what is wrong with it].
const BANNED = [
  [ABSOLUTE, "speaks for all research"],
  [RANKING, "ranks the evidence"]
];

/** "Stemple 1994" from "Stemple et al., 1994, 35 women": the first surname and the first year. */
function keyOf(part) {
  const year = part.match(YEAR);
  const name = part.match(SURNAME);
  return year && name ? `${name[0]} ${year[0]}` : null;
}

/** The studies a card's source line names. A part with no year ("Class tradition") names none. */
export function citedInSource(src) {
  return String(src || "")
    .split(";")
    .map((part) => keyOf(part.replace(/\([^()]*\)/g, " ")))
    .filter(Boolean);
}

/** The studies a longer text names in brackets: "(Stemple et al., 1994; Bane et al., 2019)". */
export function citedInText(text) {
  const out = [];
  for (const group of String(text || "").match(/\([^()]*\)/g) || []) {
    if (!YEAR.test(group)) continue;
    for (const part of group.slice(1, -1).split(";")) {
      const key = keyOf(part);
      if (key) out.push(key);
    }
  }
  return out;
}

/** A year written outside the brackets: a study named where the rules above do not look. */
export function looseYears(text) {
  return String(text || "").replace(/\([^()]*\)/g, " ").match(/\b(?:19|20)\d\d\b/g) || [];
}

/** Every number written in digits, years left out. */
export function numbersIn(text) {
  return (String(text || "").match(/\d+(?:[.,]\d+)?/g) || []).filter((n) => !/^(?:19|20)\d\d$/.test(n)).map((n) => Number(n.replace(",", ".")));
}

/** The numbers one language states and the other does not, as one readable line or none. */
export function parityProblems(a, b) {
  const stated = (t) => numbersIn(t).sort((x, y) => x - y).join(" ") || "no number";
  return stated(a) === stated(b) ? [] : [`states ${stated(a)} in one language and ${stated(b)} in the other`];
}

/** What a text claims beyond the records of the studies it names, as readable lines. */
export function claimProblems(text, keys, records) {
  const out = [];
  const allowed = new Set();
  for (const key of keys) {
    const rec = records.get(key);
    if (!rec) out.push(`names ${key}, which has no record`);
    else rec.numbers.forEach((n) => allowed.add(n));
  }
  for (const n of numbersIn(text)) if (!allowed.has(n)) out.push(`says ${n}, which is in no record of ${keys.join(", ") || "any study named"}`);
  for (const [pattern, wrong] of BANNED) {
    const hit = String(text || "").match(pattern);
    if (hit) out.push(`${wrong}: "${hit[0].trim()}"`);
  }
  out.push(...designProblems(text, keys, records));
  return out;
}

/** A design word in the text against the designs of the studies named. */
function designProblems(text, keys, records) {
  // A study named twice is one study.
  const count = (levels) => [...new Set(keys)].filter((k) => levels.includes(records.get(k)?.level)).length;
  const out = [];
  if (/aleatorizad|randomi[sz]ed/i.test(text) && count(["rct", "dose-comparison", "version-comparison"]) < 1) out.push("says randomised and names no randomised trial");
  if (/ensayos controlados|controlled trials/i.test(text) && count(["rct", "controlled"]) < 2) out.push("says controlled trials and names fewer than two");
  else if (/ensayo controlado|controlled trial/i.test(text) && count(["rct", "controlled"]) < 1) out.push("says controlled trial and names none");
  return out;
}

/** Everything a card says in one language, with the years of its source line left out. */
export const cardText = (w) => [w.goal, w.why, w.tip, String(w.src || "").replace(YEARS, " ")].join(" ");

/** A set's card in one language against the ledger. */
export function cardProblems(set, lang, records) {
  const w = set[lang] || {};
  const keys = citedInSource(w.src);
  const out = claimProblems(cardText(w), keys, records);
  const levels = keys.map((k) => records.get(k)?.level).filter(Boolean);
  if (set.grade === "mod" && !levels.some((l) => CONTROLLED.includes(l))) out.push("graded moderate without a review or a controlled trial");
  if (set.grade === "trad" && keys.length) out.push("graded tradition and names a study");
  if (set.grade !== "trad" && !keys.length) out.push("names no study and is not graded tradition");
  return out.map((p) => `${set.id} ${lang}: ${p}`);
}
