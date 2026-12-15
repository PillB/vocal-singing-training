/**
 * The Spanish catalog lines, written from js/exercises-locale-es.js.
 *
 *   node qa/build-exercise-catalog.mjs          # write js/exercises-catalog-es.js (npm run assets:bump runs it)
 *   node qa/build-exercise-catalog.mjs --check  # fail when the file differs from what would be written (npm run lint)
 *
 * js/exercises-locale-es.js holds the Spanish copy of every exercise's guide:
 * the catalog's line (summary, else the teacher's "in short" line, original)
 * and the page's steps, tips, mistakes and research, which are nine tenths of
 * it. The home draws only the line; the rest shows on an exercise's page,
 * which opens once the exercise runtime has come. So the first load carries
 * this file's subset (the "core" bundle), and the runtime carries the whole
 * file (the "practice" bundle), which takes the subset's place when it runs
 * (docs/71, "The budget": about 22 KB of gzip off the first load).
 *
 * The locale file stays the one source: its copy is read by the copy-style
 * check, the evidence ledger and the parity tests, and this file is written
 * from it, never by hand.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SOURCE = "js/exercises-locale-es.js";
export const OUT = "js/exercises-catalog-es.js";
/** What the home reads of an exercise's Spanish copy (js/app.js summarySource). */
export const FIELDS = ["summary", "original"];

/** Each exercise's catalog fields, from the locale file's text, in its order. */
export function catalogLines(source) {
  const win = {};
  vm.runInNewContext(source, { window: win });
  const lines = {};
  for (const [id, copy] of Object.entries(win.VT_EXERCISE_LOCALE_ES || {})) {
    const kept = {};
    for (const f of FIELDS) if (copy && copy[f] != null) kept[f] = copy[f];
    if (Object.keys(kept).length) lines[id] = kept;
  }
  return lines;
}

/** The file as it must read. */
export function catalogText(source) {
  return `/**
 * Written by qa/build-exercise-catalog.mjs from ${SOURCE}: do not edit by
 * hand. Edit that file, then run npm run assets:bump.
 *
 * The Spanish line each exercise shows in the catalog (summary, original),
 * for the first load. The whole of ${SOURCE} comes with the
 * exercise runtime and takes this object's place when it runs.
 */
(function (global) {
  "use strict";
  // A page that ran the whole file first keeps it
  if (!global.VT_EXERCISE_LOCALE_ES) global.VT_EXERCISE_LOCALE_ES = ${JSON.stringify(catalogLines(source), null, 2).replace(/\n/g, "\n  ")};
})(window);
`;
}

function main() {
  const want = catalogText(readFileSync(path.join(ROOT, SOURCE), "utf8"));
  const file = path.join(ROOT, OUT);
  let have = null;
  try {
    have = readFileSync(file, "utf8");
  } catch {
    /* not written yet */
  }
  if (process.argv.includes("--check")) {
    if (have === want) return console.log(`PASS: ${OUT} matches ${SOURCE}.`);
    console.log(`FAIL: ${OUT} does not match ${SOURCE}: run npm run assets:bump.`);
    process.exitCode = 1;
    return;
  }
  if (have !== want) writeFileSync(file, want);
  console.log(`${OUT}: ${have === want ? "unchanged" : "written"} (${Object.keys(catalogLines(readFileSync(path.join(ROOT, SOURCE), "utf8"))).length} exercises).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
