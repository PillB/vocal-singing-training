/**
 * The exercises one nightly job of tests/exercise-ui-forensics.spec.js sweeps.
 *
 *   node qa/forensics-ids.mjs vocal                     # print the track's ids, comma-separated (FORENSICS_IDS)
 *   node qa/forensics-ids.mjs vocal --report <json>     # fail unless the report swept exactly those ids
 *
 * All 60 exercises in one test took 57 to 61 min against the spec's own 60 min test timeout, and the nights
 * over it went red with every exercise clean (Dec 17, 21, 22, 23).
 * The nightly runs one job per track instead (.github/workflows/quality.yml, sweeps: geometry-*). The ids
 * come from js/exercises-catalog.js, the catalog the page itself loads, so a new exercise joins its track's
 * job with no list to update. With FORENSICS_IDS set the spec only asks for one exercise, so --report puts
 * back what its own ">= 36" said: every exercise of the track was swept, and no other.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CATALOG = "js/exercises-catalog.js";

/** The catalog's tracks, each with its exercise ids in catalog order. */
export function catalogTracks(source = readFileSync(path.join(ROOT, CATALOG), "utf8")) {
  const win = {};
  vm.runInNewContext(source, { window: win });
  // Array.from, not list.map: the catalog's arrays belong to the vm's realm, and its map would make one of those
  return Object.fromEntries(Object.entries(win.VT_EXERCISES || {}).map(([track, list]) => [track, Array.from(list, (e) => e.id)]));
}

/** The ids of one track; an unknown track throws, naming it, so a misspelt matrix entry cannot sweep nothing. */
export function trackIds(track, tracks = catalogTracks()) {
  const ids = tracks[track];
  if (!ids || ids.length === 0) throw new Error(`unknown track: ${track} (known: ${Object.keys(tracks).join(", ")})`);
  return ids;
}

/** What differs between the ids a report swept and the ids it should have (empty when they match). */
export function reportFaults(report, ids) {
  const swept = (report.exercises || []).map((e) => e.id);
  const missing = ids.filter((id) => !swept.includes(id)).map((id) => `not swept: ${id}`);
  const extra = swept.filter((id) => !ids.includes(id)).map((id) => `not in the track: ${id}`);
  return [...missing, ...extra];
}

function main(argv) {
  const [track, flag, file] = argv;
  const ids = trackIds(track);
  if (flag !== "--report") return void process.stdout.write(ids.join(","));
  const faults = reportFaults(JSON.parse(readFileSync(file, "utf8")), ids);
  if (faults.length) throw new Error(`${file} (${track}):\n  ${faults.join("\n  ")}`);
  console.log(`${file}: all ${ids.length} ${track} exercises swept`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
