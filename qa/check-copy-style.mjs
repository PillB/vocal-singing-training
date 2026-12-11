/**
 * chore(lint): learner-copy style gate.
 *
 * Flags the sentence shapes that read as machine-written in the text learners
 * see (AGENTS.md, "Learner copy"): the contrast frame ("not X, but Y", "no es X,
 * sino Y", "X, not Y."), "it's not about", and staccato runs of three or more
 * very short sentences. The strings are read with a parser (espree), so a
 * comment is never taken for copy and a string is never missed for being on
 * a line that also holds code.
 *
 *   node qa/check-copy-style.mjs                   # the gate
 *   node qa/check-copy-style.mjs --prune-baseline  # drop entries for copy that was fixed
 *   node qa/check-copy-style.mjs --baseline-ref origin/main  # CI: the baseline may not grow against the base
 *
 * Copy written before the gate is listed in qa/copy-style-baseline.json by
 * file, pattern and exact text. The baseline only shrinks: --prune-baseline
 * removes entries whose text is gone and never adds one, so new copy must
 * pass. Rewriting an old string removes its exemption, and the rewrite has to
 * pass too.
 *
 * Trade-off, stated: these are patterns, not judgement. They catch the common
 * shapes and miss others (a rule-of-three verb list, filler intensifiers), and
 * a legitimate contrast in new copy has to be reworded. The rule in AGENTS.md
 * asks a reviewer to read for the rest.
 */
import { parse } from "espree";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = path.join(ROOT, "qa/copy-style-baseline.json");

/** The files that hold learner copy (UI strings, exercise text, mode cues, the voice-type finder). */
export const COPY_FILES = [
  "js/i18n.js",
  "js/exercises-data.js",
  "js/exercises-locale-es.js",
  "js/practice-profiles.js",
  "js/voice-finder.js"
];

/** Sentence shapes, each with a name the report and the baseline use. */
export const PATTERNS = [
  { id: "en-not-but", re: /\bnot (?:just |only |merely |simply )?[^.;:!?,]{1,40}, but\b/i },
  { id: "en-isnt-its", re: /\b(?:isn't|is not|aren't|are not)\b[^.;!?]{1,40}[,;—–]\s*(?:it's|it is|they're|they are)\b/i },
  { id: "en-not-about", re: /\b(?:it's|it is|this is|that's) not about\b/i },
  { id: "en-tail-not", re: /, not (?:a |an |the )?[^.,;:!?]{1,30}[.!]?$/i, perSentence: true },
  { id: "es-no-sino", re: /\bno (?:solo |sólo |es )?[^.;:!?]{1,40}?,? sino\b/i },
  { id: "es-no-es-es", re: /\bno es [^.;:!?,]{1,40}[,;—–]\s*es\b/i },
  // An article after "no" keeps out "no card", "no account needed": absence, not a contrast.
  { id: "es-tail-no", re: /, no (?:un|una|unos|unas|el|la|los|las|lo|tu|tus|su|sus) [^.,;:!?]{1,30}[.!]?$/i, perSentence: true }
];

/** Three or more sentences in a row of at most three words each. */
export const STACCATO_RUN = 3;
const STACCATO_WORDS = 3;

/** The sentences of a string, split after . ! ? or … followed by a space. */
export function sentences(text) {
  return String(text)
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A string is copy when it reads as words a person sees: two words or more,
 * with letters. A sentence's end may sit between them ("Breathe. Hold.
 * Release."), but a dot with no space after it does not ("practice.live" is
 * an id).
 */
export function isCopy(text) {
  return /\p{L}{2,}[.!?…]*\s+\p{L}{2,}/u.test(text) && !/^[\w.-]+\/[\w./-]+$/.test(text) && !/^https?:/.test(text);
}

function staccato(text) {
  let run = 0;
  for (const s of sentences(text)) {
    const words = s.replace(/[.!?…]+$/, "").split(/\s+/).filter(Boolean).length;
    run = words <= STACCATO_WORDS ? run + 1 : 0;
    if (run >= STACCATO_RUN) return true;
  }
  return false;
}

/**
 * The pattern ids a piece of copy matches.
 * @param {string} text One string a learner can see.
 * @returns {string[]} Matching pattern ids, "staccato" included.
 */
export function copyFindings(text) {
  if (!isCopy(text)) return [];
  const hits = PATTERNS.filter(({ re, perSentence }) =>
    perSentence ? sentences(text).some((s) => re.test(s)) : re.test(text)
  ).map((p) => p.id);
  return staccato(text) ? [...hits, "staccato"] : hits;
}

/** Every string literal and template text in a source file. */
export function stringsOf(source) {
  const ast = parse(source, { ecmaVersion: "latest", sourceType: "script" });
  const out = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "Literal" && typeof node.value === "string") out.push(node.value);
    if (node.type === "TemplateElement") out.push(node.value.cooked ?? node.value.raw);
    for (const key of Object.keys(node)) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child.type === "string" && key !== "parent") visit(child);
    }
  };
  visit(ast);
  return out;
}

/**
 * Every finding in the copy files.
 * @param {(file: string) => string} read Reads a repository file.
 * @param {string[]} [files] The files to read.
 * @returns {Array<{file: string, pattern: string, text: string}>}
 */
export function scan(read, files = COPY_FILES) {
  const found = [];
  for (const file of files) {
    for (const text of new Set(stringsOf(read(file)))) {
      for (const pattern of copyFindings(text)) found.push({ file, pattern, text });
    }
  }
  return found;
}

const key = (f) => `${f.file}\u0000${f.pattern}\u0000${f.text}`;

/**
 * The findings the baseline does not list, and the baseline entries nothing matches any more.
 * @returns {{fresh: Array<Object>, stale: Array<Object>}}
 */
export function compare(found, baseline) {
  const known = new Set(baseline.map(key));
  const seen = new Set(found.map(key));
  return { fresh: found.filter((f) => !known.has(key(f))), stale: baseline.filter((b) => !seen.has(key(b))) };
}

export function readBaseline(file = BASELINE) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}

/** Baseline entries the base revision did not list: exemptions a change added for its own new copy. */
export function grownEntries(base, current) {
  const known = new Set(base.map(key));
  return current.filter((c) => !known.has(key(c)));
}

/**
 * The baseline as a trusted revision has it.
 * @returns {Array<Object>|null|"none"} null when the ref names no commit, "none" when that commit has no baseline.
 */
export function baselineAtRef(ref, root = ROOT) {
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  } catch {
    return null;
  }
  try {
    return JSON.parse(git(["show", `${ref}:qa/copy-style-baseline.json`]));
  } catch {
    return "none";
  }
}

/**
 * The shrink-only check: CI passes the base branch, so an exemption added in
 * the working tree beside new copy fails instead of hiding it.
 * @returns {boolean} true when the baseline gained nothing against ref.
 */
export function checkBaselineRef(ref, baseline, root = ROOT) {
  if (!ref) {
    console.log("FAIL: --baseline-ref was given no ref; the shrink-only check cannot run.");
    return false;
  }
  const prev = baselineAtRef(ref, root);
  if (prev === null) {
    console.log(`FAIL: --baseline-ref ${JSON.stringify(ref)} does not resolve to a commit; the shrink-only check cannot run.`);
    return false;
  }
  if (prev === "none") {
    // Bootstrap only: with no file on the base, every finding outside this
    // change's baseline still fails the plain gate as new.
    console.log(`NOTE: ${ref} has no copy-style baseline yet; the shrink-only check starts once it does.`);
    return true;
  }
  const grown = grownEntries(prev, baseline);
  for (const g of grown) console.log(`GROWN baseline entry not in ${ref}: ${g.pattern} ${g.file}: ${JSON.stringify(g.text.slice(0, 120))}`);
  if (grown.length) console.log(`FAIL: the copy baseline gained ${grown.length} entr${grown.length === 1 ? "y" : "ies"}; reword the copy instead.`);
  return grown.length === 0;
}

function main() {
  const read = (file) => readFileSync(path.join(ROOT, file), "utf8");
  const found = scan(read);
  const baseline = readBaseline();
  const { fresh, stale } = compare(found, baseline);
  if (process.argv.includes("--prune-baseline")) {
    const kept = baseline.filter((b) => !stale.some((s) => key(s) === key(b)));
    writeFileSync(BASELINE, `${JSON.stringify(kept, null, 2)}\n`);
    console.log(`Pruned ${baseline.length - kept.length} stale entr${baseline.length - kept.length === 1 ? "y" : "ies"}; added none.`);
    return;
  }
  for (const f of fresh) {
    console.log(`NEW copy-style ${f.pattern} ${f.file}: ${JSON.stringify(f.text.length > 160 ? `${f.text.slice(0, 160)}…` : f.text)}`);
  }
  for (const s of stale) console.log(`STALE baseline ${s.pattern} ${s.file}: the copy was fixed; run --prune-baseline`);
  const i = process.argv.indexOf("--baseline-ref");
  const refOk = i < 0 || checkBaselineRef(process.argv[i + 1], baseline);
  if (!refOk) process.exitCode = 1;
  if (fresh.length || stale.length) {
    console.log(`FAIL: ${fresh.length} new finding(s), ${stale.length} stale baseline entr${stale.length === 1 ? "y" : "ies"}. See AGENTS.md, "Learner copy".`);
    process.exitCode = 1;
  } else if (refOk) {
    console.log(`PASS: ${found.length} known finding(s) in the baseline, none new.`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
