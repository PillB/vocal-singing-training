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
import { armVerdict, criterionHolds } from "./noise-arms.mjs";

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

/** Whether a family's interferer has a pitch to lock onto (another voice or the piano). */
const pitched = (family) => family === "second-singer" || family.startsWith("piano-");

/** One table row of a report row's fold: note accuracy at 45 and 15 c, wrong notes, not measured, and lock where the interferer has a pitch. */
function rowCells(t, family) {
  return [cell(t.noteAcc45), pct(t.noteAcc15?.point), cell(t.noteWrong), pct(t.notMeasured?.point), pitched(family) ? pct(t.lock?.point) : "-"];
}

export function familyTable(report, snrs = [0, 10, 20]) {
  const head = ["| Interferer | SNR | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |", "| --- | --- | --- | --- | --- | --- | --- |"];
  const clean = report.rows.find((r) => r.id === "clean");
  const out = [...head, `| clean | | ${rowCells(clean.test, "clean").join(" | ")} |`];
  for (const fam of Object.keys(FAMILY_NAMES).filter((f) => f !== "clean")) {
    for (const snr of snrs) {
      const r = report.rows.find((x) => x.id === `${fam}@${snr}`);
      if (r?.test) out.push(`| ${FAMILY_NAMES[fam]} | ${snr} dB | ${rowCells(r.test, fam).join(" | ")} |`);
    }
  }
  return out;
}

const PIANO = { single: "single notes", loop: "the one-note loop", chord: "the chord loop" };
const IV = { "+0": "unison", "-12": "an octave below", "+12": "an octave above", "+2": "2 semitones above" };

/** A family's name in words: the real ones by FAMILY_NAMES, the piano's as "the app's piano, single notes, unison". */
function familyName(family) {
  const m = /^piano-(single|loop|chord)([+-]\d+)$/.exec(family);
  return m ? `the app's piano, ${PIANO[m[1]]}, ${IV[m[2]]}` : FAMILY_NAMES[family] || family;
}

export function pianoTable(report, snrs = [-10, 0, 10]) {
  const out = ["| The app's piano | voice to piano | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the piano |", "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const mode of ["single", "loop", "chord"]) {
    for (const iv of mode === "chord" ? ["+0"] : ["+0", "-12", "+12", "+2"]) {
      for (const snr of snrs) {
        const r = report.rows.find((x) => x.id === `piano-${mode}${iv}@${snr}`);
        if (r?.test) out.push(`| ${PIANO[mode]}, ${IV[iv]} | ${snr} dB | ${rowCells(r.test, r.family).join(" | ")} |`);
      }
    }
  }
  return out;
}

const PHONE_BANDS = { mems: "a phone's microphone (high-pass 150 Hz)", bt16k: "a Bluetooth headset, wideband (16 kHz)", bt8k: "a Bluetooth headset, narrowband (8 kHz)" };
const LIVING = ", living room 10 dB";

export function roomBandHighTable(report) {
  const out = ["| Condition | fold | notes within 45 c | within 15 c | wrong notes (of measured) | not measured | reading the interferer |", "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const r of report.rows.filter((x) => x.band)) out.push(`| ${PHONE_BANDS[r.band]}${r.snrDb != null ? LIVING : ""} | test | ${rowCells(r.test, r.family).join(" | ")} |`);
  for (const r of report.rows.filter((x) => x.roomKind)) {
    const fold = r.test ? "test" : "cal";
    out.push(`| ${r.roomKind}, mic ${r.micDistanceM} m, RT60 ${r.rt60s} s${r.snrDb != null ? LIVING : ""} | ${fold} | ${rowCells(r[fold], r.family).join(" | ")} |`);
  }
  for (const r of report.rows.filter((x) => x.set === "high")) out.push(`| high voices (VocalSet), ${r.family === "clean" ? "clean" : `${familyName(r.family)}, ${r.snrDb} dB`} | test | ${rowCells(r.test, r.family).join(" | ")} |`);
  return out;
}

const db = (v) => `${v.toFixed(1)} dB`;

/** The bands per fold: the SNR under which each starts, the test fold's with its singer interval. */
export function bandsTable(report) {
  const b = report.bands;
  const top = Math.max(...b.calibration.pooled.map((p) => p.snr));
  // null: the rule already fails at the top of the grid; { below }: it holds down to the bottom
  const edge = (e) => (e == null ? `over ${db(top)} (off the grid)` : typeof e === "number" ? db(e) : `under ${db(e.below)} (off the grid)`);
  const ci = (c) => (c ? ` (${c.map((v) => (Number.isFinite(v) ? v.toFixed(1) : "off the grid")).join(" to ")})` : "");
  const row = (name, f) => `| ${name} | ${f.singers} | ${edge(f.amber)}${ci(f.amberCi)} | ${edge(f.red)}${ci(f.redCi)} | ${f.redBy} |`;
  const num = (e) => (e == null ? Infinity : typeof e === "number" ? e : e.below);
  const noAmber = [["calibration", b.calibration], ["test", b.test]].filter(([, f]) => num(f.red) >= num(f.amber)).map(([n]) => n);
  return [
    "| Fold | singers | amber under | red under | red set by |",
    "| --- | --- | --- | --- | --- |",
    row("calibration", b.calibration),
    row("test", b.test),
    ...(noAmber.length ? ["", `On the ${noAmber.join(" and the ")} fold${noAmber.length > 1 ? "s" : ""} red starts at or above amber: wrong notes pass 5 % before note accuracy falls 5 points, so there is no amber band, only red.`] : [])
  ];
}

const CONTROLS = {
  dec6: "December 6 noise reproduced (white and pink, voiced-frame SNR)",
  clarity: "clarity floor lowered from 0.55 to 0.3, babble at 0, 5 and 10 dB",
  bleed: "the trill's 250 ms piano blank removed, piano 2 semitones above"
};

export function controlsTable(report) {
  return ["| Planted defect | seen? | detail |", "| --- | --- | --- |", ...report.controls.map((c) => `| ${CONTROLS[c.control] || c.control} | ${c.passed ? "yes" : "NO"} | ${c.detail} |`)];
}

/** What each use of an arm is, named by its first criterion's letter (docs/eval/noise-arms.v1.json). */
const USES = { D: "in front of the detector", E: "as the echo canceller", T: "instead of the detector, live", S: "as a second opinion after each note" };

/** The uses whose every criterion holds, in words. */
function passingUses(arm, registry, report) {
  const r = report.arms?.[arm.id];
  return arm.use.filter((ids) => ids.every((id) => registry.criteria[id].every((c) => criterionHolds(r, c)))).map((ids) => USES[ids[0][0]]);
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
    out.push(`| ${a.name} | **${verdict}** | ${dcell(r.clean?.noteAcc45)} | ${dcell(r.noise?.noteAcc45)} | ${dcell(r.noise?.noteWrong)} | ${dcell(r.high?.noteAcc45)} | ${delay == null ? "-" : `${delay.toFixed(0)} ms`} | ${verdict === "go" ? `none (passes ${passingUses(a, registry, report).join(" and ")})` : failed.join("; ")} |`);
  }
  const notes = registry.arms.filter((a) => a.kind === "second tracker" && report.arms?.[a.id]?.secondOpinion).map((a) => {
    const so = report.arms[a.id].secondOpinion;
    return `- ${a.name} as a second opinion: wrong share of measured notes in noise ${dcell(so.noiseNoteWrong)} points; clean notes still measured ${dcell(so.cleanCoverage)}.`;
  });
  notes.push(...registry.arms.filter((a) => report.arms?.[a.id]?.method?.alignment).map((a) => `- ${captureNote(a.name, report.arms[a.id].method.alignment)}`));
  return [
    ...out,
    "",
    "Points are the arm minus the shipped detector, in percentage points. A tracker's columns are its use instead of the detector, read at each moment from frames centred there; its delay is its look-ahead, which the live use must wait for (40 ms bar). The criteria are the ones pre-registered in docs/eval/noise-arms.v1.json (plan section 7): lo95 and hi95 are the ends of the 95 % singer interval, lo99 the Bonferroni-adjusted low end, and a go is not a ship.",
    ...(notes.length ? ["", ...notes] : [])
  ];
}

/** How a browser arm's captures held: takes taken again, recordings set aside, and how well the unsuppressed takes matched their files. */
export function captureNote(name, al) {
  const aside = al.unverified.length;
  return `${name}: ${al.captures} takes captured in real time, ${al.retakes} taken again for a slip or a take that did not match its file; ${aside ? `${aside} recording${aside > 1 ? "s" : ""} failed every take and ${aside > 1 ? "are" : "is"} left out of both sides of the pairing` : "none left out"}. ${al.offMinR == null ? "No unsuppressed take of a clean recording held." : `The unsuppressed takes of the clean recordings matched their files at r ${al.offMinR.toFixed(3)} or more.`}`;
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
    `Test fold: ${report.rows.find((r) => r.id === "clean").test.singers} Vocadito singers the method never saw while it was set up (qa/eval/corpus/folds.v1.json), live alignment (the frame ends at the moment it is shown), read at every other annotated frame. SNR is the voice's active level over the interferer's (ITU-T P.56). A note is judged by the median of its readings against the median of its annotated pitch; with under half its frames read, it is not measured. "Reading the interferer": answered frames on the other voice's or the piano's pitch and not the singer's. Intervals: 95 %, singers resampled. For scale: Vocadito's second annotator's notes agree with the first's within 45 c on ${pct(report.humanCeiling.test.within45)} of the test fold's notes; the detector is judged against the first annotator's F0, which started from pYIN, so its clean score is not a claim to beat people.`,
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
