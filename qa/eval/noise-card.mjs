#!/usr/bin/env node
/**
 * The model card's section on real noise, rooms and the piano, written
 * from the committed report (docs/eval/noise-benchmark.json) and the arms'
 * registry, so every number on the card is the report's. The card test
 * (tests/node/noise-benchmark.test.mjs) fails when the card or the bands
 * file and the report disagree; `--write` rewrites the section between its
 * markers and docs/eval/noise-bands.v1.json.
 *
 *   node qa/eval/noise-card.mjs --write
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { armVerdict } from "./noise-arms.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CARD = path.join(ROOT, "docs/eval/PITCH-DETECTOR-MODEL-CARD.md");
export const REPORT = path.join(ROOT, "docs/eval/noise-benchmark.json");
export const ARMS = path.join(ROOT, "docs/eval/noise-arms.v1.json");
export const BANDS_FILE = path.join(ROOT, "docs/eval/noise-bands.v1.json");
export const MARK = ["<!-- noise-card:start (written by qa/eval/noise-card.mjs from docs/eval/noise-benchmark.json) -->", "<!-- noise-card:end -->"];

export const FAMILY_NAMES = {
  clean: "clean",
  "demand-living": "living room (DEMAND)",
  "demand-kitchen": "kitchen (DEMAND)",
  "demand-traffic": "street traffic (DEMAND)",
  "demand-bus": "bus (DEMAND)",
  "fsd-home-events": "home sounds (FSD50K)",
  "fsd-street-events": "street sounds (FSD50K)",
  "tv-speech": "television: one talker (MUSAN)",
  babble: "babble: four talkers (MUSAN)",
  "music-vocal": "music with singing (MUSAN)",
  "music-instrumental": "instrumental music (MUSAN)",
  "second-singer": "a second singer (Vocadito)"
};

const pct = (v) => (v == null ? "-" : `${(v * 100).toFixed(1)} %`);
const pts = (v) => (v == null ? "-" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}`);
const span = (m) => (m && m.lo != null ? ` (${(m.lo * 100).toFixed(1)} to ${(m.hi * 100).toFixed(1)})` : "");
const cell = (m) => (m && m.point != null ? `${pct(m.point)}${span(m)}` : "-");
const dspan = (m) => (m && m.lo95 != null ? ` (${pts(m.lo95)} to ${pts(m.hi95)})` : "");
const dcell = (m) => (m && m.point != null ? `${pts(m.point)}${dspan(m)}` : "-");

/** One table row of a report row's test fold: note accuracy at 45 and 15 c, wrong notes, not measured, lock. */
function rowCells(t) {
  return [cell(t.noteAcc45), pct(t.noteAcc15?.point), cell(t.noteWrong), pct(t.notMeasured?.point), pct(t.lock?.point)];
}

export function familyTable(report, snrs = [0, 10, 20]) {
  const head = ["| Interferer | SNR | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |", "| --- | --- | --- | --- | --- | --- | --- |"];
  const clean = report.rows.find((r) => r.id === "clean");
  const out = [...head, `| clean | | ${rowCells(clean.test).join(" | ")} |`];
  for (const fam of Object.keys(FAMILY_NAMES).filter((f) => f !== "clean")) {
    for (const snr of snrs) {
      const r = report.rows.find((x) => x.id === `${fam}@${snr}`);
      if (r?.test) out.push(`| ${FAMILY_NAMES[fam]} | ${snr} dB | ${rowCells(r.test).join(" | ")} |`);
    }
  }
  return out;
}

const PIANO = { single: "single notes", loop: "the one-note loop", chord: "the chord loop" };
const IV = { "+0": "unison", "-12": "an octave below", "+12": "an octave above", "+2": "2 semitones above" };

export function pianoTable(report, snrs = [-10, 0, 10]) {
  const out = ["| The app's piano | voice to piano | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the piano |", "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const mode of ["single", "loop", "chord"]) {
    for (const iv of mode === "chord" ? ["+0"] : ["+0", "-12", "+12", "+2"]) {
      for (const snr of snrs) {
        const r = report.rows.find((x) => x.id === `piano-${mode}${iv}@${snr}`);
        if (r?.test) out.push(`| ${PIANO[mode]}, ${IV[iv]} | ${snr} dB | ${rowCells(r.test).join(" | ")} |`);
      }
    }
  }
  return out;
}

const PHONE_BANDS = { mems: "a phone's microphone (high-pass 150 Hz)", bt16k: "a Bluetooth headset, wideband (16 kHz)", bt8k: "a Bluetooth headset, narrowband (8 kHz)" };
const LIVING = ", living room 10 dB";

export function roomBandHighTable(report) {
  const out = ["| Condition | fold | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |", "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const r of report.rows.filter((x) => x.band)) out.push(`| ${PHONE_BANDS[r.band]}${r.snrDb != null ? LIVING : ""} | test | ${rowCells(r.test).join(" | ")} |`);
  for (const r of report.rows.filter((x) => x.roomKind)) {
    const fold = r.test ? "test" : "cal";
    out.push(`| ${r.roomKind}, mic ${r.micDistanceM} m, RT60 ${r.rt60s} s${r.snrDb != null ? LIVING : ""} | ${fold} | ${rowCells(r[fold]).join(" | ")} |`);
  }
  for (const r of report.rows.filter((x) => x.set === "high")) out.push(`| high voices (VocalSet), ${r.family === "clean" ? "clean" : `${FAMILY_NAMES[r.family] || r.family} ${r.snrDb} dB`} | test | ${rowCells(r.test).join(" | ")} |`);
  return out;
}

export function bandsTable(report) {
  const b = report.bands;
  const edge = (e) => (e == null ? "above the grid" : typeof e === "number" ? `${e} dB` : `below ${e.below} dB`);
  const ci = (c) => (c ? ` (${c.map((v) => (Number.isFinite(v) ? `${v} dB` : "above the grid")).join(" to ")})` : "");
  return [
    "| Fold | singers | amber below | red below | red set by |",
    "| --- | --- | --- | --- | --- |",
    `| calibration | ${b.calibration.singers} | ${edge(b.calibration.amber)} | ${edge(b.calibration.red)} | ${b.calibration.redBy} |`,
    `| test | ${b.test.singers} | ${edge(b.test.amber)}${ci(b.test.amberCi)} | ${edge(b.test.red)}${ci(b.test.redCi)} | ${b.test.redBy} |`
  ];
}

export function controlsTable(report) {
  return ["| Positive control | moved? | detail |", "| --- | --- | --- |", ...report.controls.map((c) => `| ${c.control} | ${c.passed ? "yes" : "NO"} | ${c.detail} |`)];
}

/** The arms: verdict, and the paired differences their criteria read. */
export function armsTable(report, registry) {
  const out = ["| Arm | verdict | clean notes, 45 c | noisy notes (0-10 dB), 45 c | wrong notes, noisy | high voices | delay | criteria not met |", "| --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const a of registry.arms) {
    const r = report.arms?.[a.id];
    const { verdict, failed } = armVerdict(a, registry, report);
    if (!r) {
      out.push(`| ${a.name} | ${verdict} | | | | | | not run |`);
      continue;
    }
    const delay = r.cost?.delayMs?.point;
    out.push(`| ${a.name} | **${verdict}** | ${dcell(r.clean?.noteAcc45)} | ${dcell(r.noise?.noteAcc45)} | ${dcell(r.noise?.noteWrong)} | ${dcell(r.high?.noteAcc45)} | ${delay == null ? "-" : `${delay.toFixed(0)} ms`} | ${failed.join("; ") || "none"} |`);
  }
  return out;
}

/**
 * The provisional bands as a later room check reads them (plan section 8):
 * calibration-fold edges, and the test fold's with singer intervals. An
 * edge is the active SNR in dB below which the band starts; null when the
 * rule fails already at the top of the grid; { below } when it holds at
 * every level down to the bottom. An interval end past the grid is null.
 */
export function bandsFile(report) {
  const b = report.bands;
  const fold = (f) => ({ singers: f.singers, amberBelowDb: f.amber, redBelowDb: f.red, redBy: f.redBy, ...(f.amberCi ? { amberCi: f.amberCi, redCi: f.redCi } : {}) });
  return {
    version: 1,
    provisional: true,
    why: "From mixtures of studio singing with recorded noise, not from learners' rooms; to be checked on Pablo's phones and 3-5 consented homes before the app shows them.",
    measure: "active-level signal-to-noise ratio, ITU-T P.56 on both voice and noise; real families pooled (docs/eval/NOISE-BENCHMARK-PLAN.md sections 3 and 8)",
    rules: b.rules,
    calibration: fold(b.calibration),
    test: fold(b.test),
    report: "docs/eval/noise-benchmark.json"
  };
}

/** The whole section, markers included. */
export function cardSection(report, registry) {
  return [
    MARK[0],
    "",
    `Test fold: ${report.rows.find((r) => r.id === "clean").test.singers} Vocadito singers the method never saw while it was set up (qa/eval/corpus/folds.v1.json), live alignment, every second annotation. A note is judged by the median of its readings against the median of its annotated pitch; with under half its frames read, it is not measured. Intervals: 95 %, singers resampled.`,
    "",
    ...familyTable(report),
    "",
    ...pianoTable(report),
    "",
    ...roomBandHighTable(report),
    "",
    "Provisional bands (from mixtures, not rooms; pooled real families):",
    "",
    ...bandsTable(report),
    "",
    ...controlsTable(report),
    "",
    "Arms, paired against the shipped detector on the same mixtures (points, 95 % interval):",
    "",
    ...armsTable(report, registry),
    "",
    MARK[1]
  ].join("\n");
}

/** The card's current section (markers included), or null. */
export function currentSection(card) {
  const [a, b] = [card.indexOf(MARK[0]), card.indexOf(MARK[1])];
  return a < 0 || b < 0 ? null : card.slice(a, b + MARK[1].length);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = JSON.parse(readFileSync(REPORT, "utf8"));
  const registry = JSON.parse(readFileSync(ARMS, "utf8"));
  const card = readFileSync(CARD, "utf8");
  const section = cardSection(report, registry);
  if (!process.argv.includes("--write")) console.log(section);
  else {
    const cur = currentSection(card);
    if (!cur) throw new Error(`the card has no ${MARK[0]} marker`);
    writeFileSync(CARD, card.replace(cur, () => section));
    writeFileSync(BANDS_FILE, JSON.stringify(bandsFile(report), null, 2) + "\n");
  }
}
