#!/usr/bin/env node
/**
 * The pitch detector on singers nobody tuned it on: 16 amateur choristers of
 * the Anton Bruckner Choir (Barcelona) singing Guerrero's "Niño Dios" in
 * Spanish, one close microphone each (Choral Singing Dataset v1, Cuesta et al.
 * 2018, CC BY 4.0, zenodo.org/records/1286570). docs/78 section 4 asked for
 * this: the December fixes were chosen and measured on the same 40 Vocadito
 * recordings.
 *
 *   node qa/eval/holdout-benchmark.mjs --fetch DIR              # the 16 recordings, about 320 MB, by byte range
 *   python -I qa/eval/holdout-trackers.py DIR                   # reference trackers (qa/eval/requirements-crepe.txt)
 *   node qa/eval/holdout-benchmark.mjs --data DIR --vocadito DIR2 --out docs/eval/holdout-csd.json
 *
 * The set has no pitch labels under a licence this repository uses, so the
 * reference is silver (qa/eval/noise-metrics.mjs silverLabels): CREPE and pYIN
 * agreeing within 20 cents. That keeps the easier frames, so the level of a
 * score here flatters any detector; the comparison between two detectors on
 * the same frames, and the calibration, are what it is for.
 *
 * RULE: nothing is ever tuned on these singers. A change chosen by looking at
 * this report spends it, and the next one needs new singers.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { shippedDetector, readWav, framesFor, loadVocadito, readF0Csv, verdictCounts, verdictShare } from "./pitch-benchmark.mjs";
import { countFrames, bootstrapCI, pairedDeltaCI, cents } from "./pitch-metrics.mjs";
import { silverLabels } from "./noise-metrics.mjs";
import { reliability, ece, brier, fitPlatt, applyPlatt, bySingerCI } from "./calibration.mjs";
import { openRemoteZip } from "./vocalset-zip.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ZIP = { url: "https://zenodo.org/api/records/1286570/files/ChoralSingingDataset.zip/content", size: 937271311 };
const HOP = 0.01;
const SECONDS = 60;
/** The detector before the December fixes (docs/eval/PITCH-DETECTOR-MODEL-CARD.md). */
const BEFORE = "1421c88";

function fetchSet(dir) {
  mkdirSync(dir, { recursive: true });
  const zip = openRemoteZip(ZIP.url, ZIP.size);
  const members = zip.entries.filter((e) => /^ChoralSingingDataset\/Nino Dios\/Individual voices\/nino_.*\.wav$/.test(e.name));
  if (members.length !== 16) throw new Error(`expected 16 singers of Niño Dios in the archive, found ${members.length}`);
  for (const e of members) writeFileSync(path.join(dir, path.basename(e.name)), zip.member(e.name));
  console.log(`${members.length} recordings in ${dir}`);
}

/** One singer: the audio and the silver reference on a 10 ms grid (null where the trackers disagree). */
function loadSinger(dir, wav) {
  const trackers = path.join(dir, wav.replace(/\.wav$/, ".json"));
  if (!existsSync(trackers)) throw new Error(`${trackers} is missing: run qa/eval/holdout-trackers.py on ${dir} first`);
  const w = readWav(path.join(dir, wav));
  const ann = silverLabels(JSON.parse(readFileSync(trackers, "utf8"))).map((f0, i) => ({ t: i * HOP, f0 }));
  return { id: wav.replace(/\.wav$/, ""), sr: w.sr, x: w.x.subarray(0, SECONDS * w.sr), ann };
}

/** Readings of one singer with the clarity of each, the disputed moments left out. */
function readings(singer, detect, align) {
  const withClarity = Object.assign((frame, sr) => {
    const hz = detect(frame, sr);
    withClarity.last.push(detect.clarity(sr));
    return hz;
  }, { last: [], ageSec: detect.ageSec });
  return framesFor(singer.x, singer.sr, singer.ann, withClarity, { align })
    .map((f, i) => ({ ...f, clar: withClarity.last[i] }))
    .filter((f) => f.ref !== null);
}

/** What calibration is judged on: every reading given while someone sang, its clarity and whether it was within 50 cents. */
export const confidencePoints = (frames) =>
  frames.filter((f) => f.ref > 0 && f.est > 0 && f.clar != null).map((f) => ({ p: Math.min(1, Math.max(0, f.clar)), ok: Math.abs(cents(f.est, f.ref)) < 50 }));

/** Vocadito's calibration singers: where the recalibration is fitted, never the new singers. */
function fitOnVocadito(dir, detect) {
  const tracks = JSON.parse(readFileSync(path.join(ROOT, "qa/eval/corpus/folds.v1.json"), "utf8")).vocaditoTracks.calibration.map((n) => `vocadito_${n}`);
  const points = loadVocadito(dir).filter((t) => tracks.includes(t.id)).flatMap((t) => {
    const w = readWav(t.wav);
    return confidencePoints(readings({ x: w.x, sr: w.sr, ann: readF0Csv(t.f0).filter((_, i) => i % 2 === 0) }, detect, "center"));
  });
  if (!points.length) throw new Error(`no calibration readings from ${dir}`);
  return { points: points.length, ...fitPlatt(points) };
}

function calibration(perSinger, fit) {
  const report = (sets) => ({ ece: bySingerCI(sets, (p) => ece(p)), brier: bySingerCI(sets, brier), table: reliability(sets.flat()) });
  return { readings: perSinger.flat().length, raw: report(perSinger), fit, recalibrated: report(perSinger.map((p) => applyPlatt(fit, p))) };
}

/** The source of the detector before December, as an edit of the shipped one. */
const before = () => {
  const now = readFileSync(path.join(ROOT, "js/pitch-visualizer.js"), "utf8");
  return [[now, execFileSync("git", ["show", `${BEFORE}:js/pitch-visualizer.js`], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 })]];
};

function compare(singers, align) {
  const now = singers.map((s) => readings(s, shippedDetector(), align));
  const old = singers.map((s) => readings(s, shippedDetector(before()), align));
  const [a, b] = [now, old].map((set) => set.map((f) => countFrames(f)));
  return { frames: now, shipped: bootstrapCI(a), beforeDecember: bootstrapCI(b), change: pairedDeltaCI(b, a), perSinger: singers.map((s, i) => ({ id: s.id, ...bootstrapCI([a[i]], { reps: 1 }) })) };
}

const slim = (ci) => Object.fromEntries(Object.entries(ci).map(([k, v]) => [k, v?.point === undefined ? v : v.point]));

function measure(args) {
  const singers = readdirSync(args.data).filter((f) => /^nino_.*\.wav$/.test(f)).sort().map((f) => loadSinger(args.data, f));
  const labelled = singers.flatMap((s) => s.ann);
  const center = compare(singers, "center");
  const live = compare(singers, "live");
  return {
    measuredAt: new Date().toISOString(),
    data: { set: "Choral Singing Dataset v1, Niño Dios (CC BY 4.0, zenodo 1286570)", singers: singers.length, seconds: SECONDS, reference: "CREPE full (Viterbi) and pYIN within 20 cents", disputed: labelled.filter((a) => a.f0 === null).length / labelled.length },
    center: { shipped: center.shipped, beforeDecember: center.beforeDecember, change: center.change, perSinger: center.perSinger.map(slim) },
    live: { shipped: live.shipped, beforeDecember: live.beforeDecember, change: live.change, verdict: verdictShare(live.frames.map(verdictCounts)) },
    calibration: calibration(center.frames.map(confidencePoints), fitOnVocadito(args.vocadito, shippedDetector()))
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: args } = parseArgs({ options: { fetch: { type: "string" }, data: { type: "string" }, vocadito: { type: "string" }, out: { type: "string" } } });
  if (args.fetch) fetchSet(args.fetch);
  else {
    if (!args.data || !args.vocadito) throw new Error("--data DIR and --vocadito DIR are needed (see the header)");
    const report = measure(args);
    if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 1)}\n`);
    const { center, live, calibration: cal } = report;
    const show = (ci) => Object.fromEntries(["RPA", "RCA", "VR", "VFA", "octaveDown", "octaveUp", "medianAbsCents"].map((k) => [k, ci[k].point.toFixed(4)]));
    console.log("centred, shipped", show(center.shipped), "\ncentred, before", show(center.beforeDecember), "\nlive, shipped", show(live.shipped), "\nlive, before", show(live.beforeDecember));
    console.log("live RPA change", live.change.RPA, "\nECE raw", cal.raw.ece, "\nECE recalibrated", cal.recalibrated.ece, "\nfit", cal.fit, "\nverdict", live.verdict);
  }
}
