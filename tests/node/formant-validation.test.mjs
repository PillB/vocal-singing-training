// The formant reader's validation on real voices (qa/formant-validation.mjs, docs/72-FORMANT-VALIDATION.md).
//
// The corpus (Hillenbrand et al. 1995) is never downloaded here: the tool is run by hand with --data and its
// summary is committed as data/formant-validation-h95.v1.json. What this file proves without the corpus:
//   1. the report's tables are the committed summary's numbers, cell for cell (a table edited by hand, or a
//      summary re-run and not copied into the report, turns this red); the summary was measured with the
//      reader the app ships (the hash of the reader's own source, so an edit elsewhere in resonance.js does
//      not need the corpus) and with the lessons' own rules: the thresholds, and the rules' decisions on a
//      grid, against vowel-bridge.js and twang-compare.js loaded as the lessons' tests load them;
//   2. the tool's own steps against oracles written here, not computed by the tool: the WAV reader, the
//      resampler (a sine against its formula), where the frames sit, the quantiles, the F0 bands' edges, the
//      two sides of I to A's cut kept apart, the speaker-clustered bootstrap, Wilson's interval, twang's
//      error on each formant, the synthetic voices' jitter, shimmer and formants;
//   3. the whole pipeline on a synthetic corpus: an /a/ then an /i/ in one file, the hand values and the
//      steady state on the /i/, read through the app's real formants(). Reading the /a/ (frames at the
//      vowel's start), or the 16 kHz audio unresampled, or hand values 30 % off, must show as error.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { tmpdir } from "node:os";
import path from "node:path";
import * as FV from "../../qa/formant-validation.mjs";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const SUMMARY = JSON.parse(read("data/formant-validation-h95.v1.json"));
const DOC = read("docs/72-FORMANT-VALIDATION.md");
const READER = "js/scenes/resonance.js";
const hash = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The two lessons' pure logic, loaded as their own node tests load it. */
function lessons() {
  const win = {};
  const ctx = { window: win, console, Math, Float32Array, Float64Array };
  for (const f of ["js/modes/class-kit.js", "js/modes/vowel-bridge.js", "js/modes/twang-compare.js"]) runInNewContext(read(f), ctx);
  return { X: win.VTClassLogic.vowelBridge, T: win.VTClassLogic.twangCompare };
}
const { X, T } = lessons();

/* —— 1. The report, the summary, the reader and the lessons —— */

test("docs/72's tables are the committed summary's numbers, cell for cell", () => {
  assert.ok(Object.keys(FV.TABLES).length >= 17, "control: the tables are listed");
  assert.deepEqual(FV.tableDiffs(DOC, SUMMARY), []);
});

test("control: a cell changed in the report, a table missing, a row dropped or a summary value changed is each reported", () => {
  const doc = FV.parseDocTables(DOC);
  const row = doc["i-to-a"].rows[0];
  assert.deepEqual(row.slice(0, 2), ["≤ 150", "/ɑ/ hod"], "control: the first I to A row is the lowest band's /ɑ/");
  const line = DOC.split("\n").find((l) => l.startsWith("| ≤ 150 | /ɑ/ hod |"));
  assert.ok(line, "control: the row is found as written");
  const cells = line.split("|");
  cells[3] = ` ${Number(cells[3]) + 5} `;
  const edited = DOC.replace(line, cells.join("|"));
  assert.deepEqual(FV.tableDiffs(edited, SUMMARY), [`i-to-a row 1 column 3: report ${row[2] + 5}, summary ${row[2]}`]);
  assert.deepEqual(FV.tableDiffs(DOC.replace("<!-- fv-table: twang -->", ""), SUMMARY), ["twang: no table in the report"]);
  assert.deepEqual(FV.tableDiffs(DOC.replace(line + "\n", ""), SUMMARY).slice(0, 1), ["i-to-a: 19 rows, the summary has 20"]);
  const changed = structuredClone(SUMMARY);
  changed.byGroup.median[0].f2.p90Pct += 1;
  assert.equal(FV.tableDiffs(DOC, changed).length, 1);
  assert.match(FV.tableDiffs(DOC, changed)[0], /^errors-group row 1 column 12:/);
  // An interval cell is held too: one more /ɑ/ opening changes its share and its interval
  const more = structuredClone(SUMMARY);
  more.iToA[0].ah.opened += 1;
  assert.ok(FV.tableDiffs(DOC, more).some((d) => d.startsWith("i-to-a row 1 column 5:")));
  // A typographic minus and an em dash read as a number and as "no value"
  assert.deepEqual(["−0.05", "—", "0.3", "Men", "90 (74–97)"].map(FV.cellValue), [-0.05, null, 0.3, "Men", "90 (74–97)"]);
});

test("the summary was measured with the reader the app ships: the hash of the reader's own source (docs/72 §2)", () => {
  const text = read(READER);
  assert.equal(
    SUMMARY.meta.readerSha,
    hash(FV.readerSource(text)),
    "the formant reader in js/scenes/resonance.js changed since data/formant-validation-h95.v1.json was measured: run node qa/formant-validation.mjs --data <corpus> --candidate <…> --alt-sr 44100 --synth --out data/formant-validation-h95.v1.json, then paste --markdown's tables into docs/72"
  );
  assert.equal(FV.readerSha(new URL(`../../${READER}`, import.meta.url)), SUMMARY.meta.readerSha);
  assert.deepEqual(SUMMARY.meta.readerSlice, [FV.READER_FROM, FV.READER_TO]);
  assert.equal(SUMMARY.meta.sr, 48000);
  assert.equal(SUMMARY.meta.frame, 2048);
  assert.equal(SUMMARY.tokens, 1668, "the whole corpus: 139 speakers × 12 vowels");
});

test("control: an edit outside the reader keeps its hash, an edit inside changes it, lost markers are named", () => {
  const text = read(READER);
  const slice = FV.readerSource(text);
  assert.match(slice, /function formants\(buf, sr\)/, "the slice holds formants()");
  assert.match(slice, /function lpcTables\(sr\)/, "and the tables it reads");
  assert.doesNotMatch(slice, /Take capture|resonanceKit = kit/, "and nothing of the scenes");
  const outside = text.replace("hands over the analyser's latest 43 ms", "hands over the analyser's newest 43 ms");
  assert.notEqual(outside, text, "control: the edit outside the slice was made");
  assert.equal(hash(FV.readerSource(outside)), hash(slice));
  const inside = text.replace("p.hz <= 3000 && p.prom >= 1.5", "p.hz <= 3600 && p.prom >= 1.5");
  assert.notEqual(hash(FV.readerSource(inside)), hash(slice));
  assert.throws(() => FV.readerSource(text.replace(FV.READER_TO, "/* —— Capture")), /markers/);
});

test("the tool's thresholds are the lessons' own, and the summary was measured with them", () => {
  const C = X.CFG;
  assert.equal(FV.I_TO_A_CUT, C.f2OpenLog, "I to A's cut (vowel-bridge f2OpenLog)");
  assert.equal(FV.F0_MAX, C.f0MaxHz, "I to A's formant gate (f0MaxHz)");
  assert.equal(FV.F0_MAX, T.F0_MAX, "twang's formant gate (F0_MAX)");
  assert.equal(FV.MIN_READ, C.minReadings, "I to A's readings per end (minReadings)");
  assert.equal(FV.F1_HARM, T.F1_HARM);
  assert.equal(FV.F1_UNDER, T.F1_UNDER);
  assert.equal(FV.TWANG_DROP, T.VOWEL_LN);
  assert.ok(FV.MIN_READ < T.MIN_FORMANT, "stated: twang asks 8 readings, more than the 9 frames read here allow at a vowel's edge");
  assert.deepEqual(SUMMARY.meta.rules, JSON.parse(JSON.stringify(FV.rulesOf())), "the committed numbers were measured with these rules");
});

/** A breath as vowel-bridge.js reads it: 400 ms of the /i/ at f2i, then the A's last 400 ms at f2a. */
function breath(f2i, f2a) {
  const frames = [];
  for (let i = 0; i < 24; i++) frames.push({ t: i / 60, dtMs: 1000 / 60, midi: 48, db: -30, f2: f2i, bal: 10 });
  for (let i = 0; i < 24; i++) frames.push({ t: 1.6 + i / 60, dtMs: 1000 / 60, midi: 48, db: -30, f2: f2a, bal: 0 });
  return { midi: 48, frames, t0: 0, lastVoiced: 1.6 + 23 / 60, voicedMs: 2000, processed: false };
}

test("I to A: the tool's opening is the lesson's own decision on F2 falls around the cut, and its gate is the lesson's", () => {
  const falls = [-0.2, 0, 0.2, 0.28, 0.3, 0.31, 0.3199, 0.3201, 0.33, 0.4, 0.46, 0.6];
  for (const fall of falls) {
    const facts = X.repFacts(breath(2200, 2200 * Math.exp(-fall)), 0);
    assert.equal(facts.measure, "f2", `control: the breath at ${fall} is read from F2`);
    assert.equal(facts.found, FV.iToAOutcome(fall) === "opened", `a fall of ln ${fall}`);
  }
  for (const hz of [299.9, 300, 300.5, 330]) assert.equal(X.readGate({ midi: 60, db: -30 }, hz, null) === "both", FV.bandOf(hz) !== "gt300", `${hz} Hz`);
});

test("twang: the tool's frame and verdict are twang-compare.js formantRead and vowelMoved on a grid of readings", () => {
  for (const f0 of [0, 100, 200, 300, 300.5])
    for (const f1 of [null, 300, 359.9, 360, 500])
      for (const f2 of [null, 2000]) assert.deepEqual(FV.twangFrame(f1, f2, f0), JSON.parse(JSON.stringify(T.formantRead({ f1, f2 }, f0))), `F1 ${f1}, F2 ${f2}, F0 ${f0}`);
  const e = { f1: 500, f2: 2000 };
  const ln = [null, -0.31, -0.29, 0.35];
  const unders = [null, 0, 0.25, 0.26, 0.74, 0.75, 1];
  let vowel = 0;
  for (const d1 of ln)
    for (const d2 of ln)
      for (const nu of unders)
        for (const tu of unders) {
          const model = { f1: e.f1, f2: e.f2, f1Under: nu };
          const take = { f1: d1 == null ? null : e.f1 * Math.exp(d1), f2: d2 == null ? null : e.f2 * Math.exp(d2), f1Under: tu };
          const v = FV.twangVerdict(model, take) === "vowel";
          vowel += v;
          assert.equal(v, T.vowelMoved(model, take), JSON.stringify({ d1, d2, nu, tu }));
        }
  assert.ok(vowel > 100 && vowel < 4 * 4 * 7 * 7, "control: the grid holds both verdicts");
});

/* —— 2. The tool's steps, against oracles written here —— */

test("compactJson writes the same data as JSON.stringify, short parts on one line, and the committed summary is written that way", () => {
  const x = { a: [1, null, { b: "c", d: undefined }], e: { f: Array.from({ length: 40 }, (_, i) => i / 7) }, g: -0.5, h: undefined };
  const text = FV.compactJson(x);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(x)));
  assert.match(text, /"a": \[1, null, \{ "b": "c" \}\]/, "a short array stays on one line");
  assert.ok(text.split("\n").length > 40, "a long one is split");
  const committed = read("data/formant-validation-h95.v1.json");
  assert.equal(committed, FV.compactJson(SUMMARY) + "\n", "the committed file is the tool's own output, not hand-edited");
});

test("quantile is R's type 7 and median the middle value; a median needs three readings", () => {
  const ten = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  assert.equal(FV.quantile(ten, 0.9), 9.1);
  assert.ok(Math.abs(FV.quantile(ten, 0.1) - 1.9) < 1e-12);
  assert.equal(FV.quantile(ten, 0.5), 5.5);
  assert.equal(FV.quantile([4], 0.9), 4);
  assert.equal(FV.quantile([], 0.9), null);
  assert.equal(FV.median([3, 1, 2]), 2);
  assert.equal(FV.median([4, 1, 3, 2]), 2.5);
  assert.equal(FV.medianOf([500, 510, null]), null, "two readings are not a median");
  assert.equal(FV.medianOf([500, 510, 520, null]), 510);
});

test("F0 bands: each upper edge belongs to its band, so 300 Hz is still read and 300.5 is not", () => {
  assert.deepEqual([100, 150, 150.5, 250, 251, 300, 300.5, 400].map(FV.bandOf), ["le150", "le150", "150-250", "150-250", "250-300", "250-300", "gt300", "gt300"]);
  assert.equal(FV.bandOf(0), null);
  assert.equal(FV.bandOf(null), null);
});

test("bigdata.dat and timedata.dat: 0 is not measurable, the steady state is the two judges' mean", () => {
  const big = FV.parseBigdata("header line\ncol1: filename\nm01ah 249 101  749    0 2842  1 2 3\n  w02iy 232 234  441 2806 3260\n");
  assert.deepEqual(big.m01ah, { dur: 249, f0: 101, f1: 749, f2: null, f3: 2842 });
  assert.equal(big.w02iy.f2, 2806);
  assert.equal(Object.keys(big).length, 2, "header lines are not tokens");
  const t = FV.parseTimedata("File Start End Center1 Center2\nm01iy  160.8   499.9   218.0    285.0\nm02iy 100 300 0 240\nm03iy 100 300 0 0\n");
  assert.equal(t.m01iy.ss, 251.5);
  assert.equal(t.m02iy.ss, 240, "one judge missing: the other's time");
  assert.equal(t.m03iy.ss, 200, "none: the middle of the vowel");
});

/** A WAV file as bytes: 16-bit PCM, `ch` channels, an odd-sized LIST chunk before the data. */
function wavBytes(samples, sr, { ch = 1, bits = 16, format = 1 } = {}) {
  const list = Buffer.from("LIST\x03\x00\x00\x00abc\x00", "latin1");
  const data = Buffer.alloc(samples.length * 2 * ch);
  samples.forEach((v, i) => {
    for (let c = 0; c < ch; c++) data.writeInt16LE(Math.round((c ? -v : v) * 32767), (i * ch + c) * 2);
  });
  const fmt = Buffer.alloc(24);
  fmt.write("fmt ", 0, "ascii");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(format, 8);
  fmt.writeUInt16LE(ch, 10);
  fmt.writeUInt32LE(sr, 12);
  fmt.writeUInt32LE(sr * 2 * ch, 16);
  fmt.writeUInt16LE(2 * ch, 20);
  fmt.writeUInt16LE(bits, 22);
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "ascii");
  head.writeUInt32LE(4 + fmt.length + list.length + 8 + data.length, 4);
  head.write("WAVE", 8, "ascii");
  const dh = Buffer.alloc(8);
  dh.write("data", 0, "ascii");
  dh.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, fmt, list, dh, data]);
}

test("parseWav: 16-bit PCM past other chunks, the first channel; anything else is refused", () => {
  const w = FV.parseWav(wavBytes([0, 0.5, -0.5, 0.25], 16000, { ch: 2 }));
  assert.equal(w.sr, 16000);
  assert.deepEqual(Array.from(w.x, (v) => Math.round(v * 1000) / 1000), [0, 0.5, -0.5, 0.25]);
  assert.throws(() => FV.parseWav(wavBytes([0, 0.5], 16000, { bits: 8 })), /16-bit PCM/);
  assert.throws(() => FV.parseWav(Buffer.from("not a wave file at all")), /RIFF/);
});

test("resample: a 1 kHz and a 6 kHz sine at 16 kHz come out at 48 kHz (and 44.1 kHz) as the same sines", () => {
  // Flat to 6 kHz (the reader looks below 4.8 kHz); 6–8 kHz is the filter's transition band
  for (const [hz, out] of [
    [1000, 48000],
    [6000, 48000],
    [5000, 44100]
  ]) {
    const x = Float64Array.from({ length: 1600 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / 16000));
    const y = FV.resample(x, 16000, out);
    assert.equal(y.length, Math.floor((1600 * out) / 16000));
    let worst = 0;
    // Away from the ends, where the kernel runs out of samples
    for (let m = Math.round(out / 100); m < y.length - out / 100; m++) worst = Math.max(worst, Math.abs(y[m] - Math.sin((2 * Math.PI * hz * m) / out)));
    assert.ok(worst < 1e-3, `${hz} Hz at ${out}: off by up to ${worst.toFixed(4)}`);
  }
});

test("framesAround: frame 0 is centred on the steady state, the others a screen refresh apart, all inside the vowel and the audio", () => {
  const sr = 48000;
  const f = FV.framesAround(sr, sr, 500, 0, 1000);
  assert.deepEqual(
    f.map((x) => x.k),
    [-4, -3, -2, -1, 0, 1, 2, 3, 4]
  );
  const zero = f.find((x) => x.k === 0);
  assert.equal(zero.at + FV.FRAME / 2, 24000, "frame 0's centre is 500 ms");
  assert.equal(f[5].at - zero.at, 800, "one frame 1/60 s later");
  // Frames whose centre leaves the vowel are not read
  assert.deepEqual(
    FV.framesAround(sr, sr, 500, 470, 540).map((x) => x.k),
    [-1, 0, 1, 2]
  );
  // Nor those that would run off the audio
  assert.deepEqual(
    FV.framesAround(30000, sr, 600, 0, 1000).map((x) => x.k),
    [-4, -3, -2, -1, 0],
    "frames past the audio's end are not read"
  );
  assert.deepEqual(
    FV.framesAround(30000, sr, 10, 0, 1000).map((x) => x.k),
    [1, 2, 3, 4],
    "a frame centred in the first 21 ms would start before the audio"
  );
});

/** A token as the tool builds it, with hand and read values. */
function tok(spk, vowel, f0, hand, med, reads = [], group = "men") {
  return { spk, vowel, f0, group, band: FV.bandOf(f0), hand, med, frame: med, reads };
}

test("errorStats: absolute and relative error, unread tokens apart, a reading over 18 % off counted as gross", () => {
  const ts = [tok("a", "iy", 100, { f1: 300, f2: 2000 }, { f1: 330, f2: 2100 }), tok("b", "iy", 100, { f1: 300, f2: 2000 }, { f1: null, f2: 2500 }), tok("c", "iy", 100, { f1: 300, f2: 2000 }, { f1: 300, f2: 2000 })];
  const f2 = FV.errorStats(ts, "med", "f2");
  assert.equal(f2.n, 3);
  assert.equal(f2.readPct, 100);
  assert.equal(f2.medHz, 100);
  assert.equal(f2.medPct, 5);
  assert.equal(f2.grossPct, 33.3, "2500 against 2000 is ln 0.22 off: gross");
  const f1 = FV.errorStats(ts, "med", "f1");
  assert.equal(f1.readPct, 67);
  assert.equal(f1.grossPct, 0, "330 against 300 is 10 % off: not gross");
});

test("spacing: open vowels binned by their hand F2/F1, only where the lessons read formants", () => {
  const ah = (spk, f1, f2, read, f0 = 120) => tok(spk, "ah", f0, { f1, f2 }, { f1, f2: read });
  const ts = [ah("a", 800, 1200, 2600), ah("b", 700, 700 * Math.exp(0.55), 1220), ah("c", 650, 650 * Math.exp(0.69), 1300), ah("d", 600, 1400, 1400), ah("e", 600, 1400, 2800, 320), tok("f", "iy", 120, { f1: 300, f2: 2300 }, { f1: 300, f2: 2300 })];
  assert.deepEqual(
    FV.spacingTable(ts).map((r) => [r.key, r.n, r.read, r.gross]),
    [
      ["lt0.5", 1, 1, 1],
      ["0.5-0.6", 1, 1, 0],
      ["0.6-0.69", 0, 0, 0],
      ["ge0.69", 2, 2, 0]
    ],
    "ln 0.69 exactly is Spanish-like; above 300 Hz and /i/ are left out"
  );
});

test("pairFalls: one speaker's fall in ln F2, banded by the higher F0, unread when either end has no reading", () => {
  const ts = [tok("s1", "iy", 290, { f2: 2400 }, { f2: 2300 }), tok("s1", "ah", 310, { f2: 1300 }, { f2: 1250 }), tok("s2", "iy", 140, { f2: 2300 }, { f2: null }), tok("s2", "ah", 120, { f2: 1200 }, { f2: 1180 })];
  const p = FV.pairFalls(ts, "iy", "ah");
  const s1 = p.find((x) => x.spk === "s1");
  assert.equal(s1.band, "gt300", "a pair with one end above 300 Hz is not read from F2 by the lesson");
  assert.ok(Math.abs(s1.hand - Math.log(2400 / 1300)) < 1e-12);
  assert.ok(Math.abs(s1.meas - Math.log(2300 / 1250)) < 1e-12);
  assert.equal(p.find((x) => x.spk === "s2").meas, null);
  assert.equal(p.find((x) => x.spk === "s2").aUnread, true, "the /i/ is the end with no reading");
  assert.equal(s1.aUnread, false);
  assert.equal(p.find((x) => x.spk === "s2").band, "le150");
});

test("iyUnread: each group's /i/ not read, and how many of them have F2 above the reader's 3000 Hz ceiling", () => {
  const iy = (spk, group, f2, read) => tok(spk, "iy", 250, { f1: 400, f2 }, { f1: read ? 400 : null, f2: read ? f2 : null }, [], group);
  const rows = FV.iyUnread([iy("b01", "children", 3300, false), iy("b02", "children", 2900, false), iy("b03", "children", 3100, true), iy("w01", "women", 2800, true), tok("b01", "ah", 250, { f1: 900, f2: 3100 }, { f1: null, f2: null }, [], "children")]);
  assert.deepEqual(
    rows.map((r) => [r.key, r.n, r.unread, r.over, r.both]),
    [
      ["men", 0, 0, 0, 0],
      ["women", 1, 0, 0, 0],
      ["children", 3, 2, 2, 1]
    ]
  );
});

test("I to A's cut as the tool applies it: a fall of exactly ln 0.32 opens, a hair less does not, no reading is unread", () => {
  assert.equal(FV.iToAOutcome(0.32), "opened");
  assert.equal(FV.iToAOutcome(0.3199), "noOpen");
  assert.equal(FV.iToAOutcome(-0.2), "noOpen", "an A whose F2 read as F3: the fall comes out negative");
  assert.equal(FV.iToAOutcome(null), "unread");
  const row = FV.outcomeRow([
    { hand: 0.5, meas: 0.5, group: "men" },
    { hand: 0.5, meas: -0.1, group: "women" },
    { hand: 0.2, meas: null, group: "children", aUnread: true },
    { hand: 0.6, meas: 0.4, group: "children" },
    { hand: 0.6, meas: null, group: "children", aUnread: false }
  ]);
  assert.deepEqual([row.n, row.opened, row.noOpen, row.unread, row.unreadI, row.hand, row.groups], [5, 2, 1, 2, 1, 4, [1, 1, 3]]);
});

test("Wilson's interval: known values, never past 0–100 %, wider for fewer cases", () => {
  assert.deepEqual(FV.wilson(0, 10), [0, 28]);
  assert.deepEqual(FV.wilson(5, 10), [24, 76]);
  assert.deepEqual(FV.wilson(10, 10), [72, 100]);
  assert.deepEqual(FV.wilson(26, 29), [74, 96]);
  assert.equal(FV.wilson(0, 0), null);
  assert.equal(FV.pctCi(26, 29), "90 (74–96)");
  assert.equal(FV.pctCi(1, 0), null);
});

/** Twenty speakers' /i/ and its five partners; the A pairs of every fifth speaker read F3 for F2 (20 % gross). */
function sidesCorpus({ misread = true, wide = false } = {}) {
  const ts = [];
  for (let s = 0; s < 20; s++) {
    const spk = `m${String(s).padStart(2, "0")}`;
    const jit = ((s % 5) - 2) / 100;
    ts.push(tok(spk, "iy", 120, { f1: 300, f2: 2200 }, { f1: 300, f2: 2200 }));
    for (const [v, f2] of [
      ["ei", 1900],
      ["eh", 1750],
      ["ae", 1650]
    ])
      ts.push(tok(spk, v, 120, { f1: 550, f2 }, { f1: 550, f2: f2 * Math.exp(-jit) }));
    const gross = misread && s % 5 === 0;
    for (const [v, f1, f2] of [
      ["ah", wide && s % 2 ? 600 : 750, 1300],
      ["uh", 620, 1250]
    ])
      ts.push(tok(spk, v, 120, { f1, f2 }, { f1, f2: gross ? 2600 : f2 * Math.exp(-jit) }));
  }
  return ts;
}

test("I to A's two sides kept apart: A pairs with 20 % gross errors put the upper edge below zero, which pooling with the E pairs hides", () => {
  const ts = sidesCorpus();
  const row = FV.iToA(ts, { B: 200, seed: 7 })[0];
  assert.equal(row.band, "le150");
  const e = row.side.e;
  const a = row.side.a;
  assert.equal(e.n, 60);
  assert.equal(e.grossPct, 0);
  assert.equal(e.edge, Math.round((0.285 + 0.02) * 1000) / 1000, "E's edge: 0.285 + its q90 (+0.02)");
  assert.equal(a.n, 40);
  assert.equal(a.grossPct, 20);
  assert.ok(a.edge < 0, `the A side's upper edge is ${a.edge}: no cut passes 90 % of these A`);
  // Pooled as the first version did: 8 of 100 pairs gross, under the 10th percentile, so the edge looks fine
  const pooled = FV.detectability(["ei", "eh", "ae", "ah", "uh"].flatMap((v) => FV.pairFalls(ts, "iy", v)));
  assert.ok(0.46 + pooled.q10 > 0.4, `pooled, the upper edge reads ${0.46 + pooled.q10}`);
  assert.equal(a.sweep.find((s) => s.cut === 0.32).pass, 80, "a Spanish A passes 0.32 in the 80 % read right");
  assert.equal(e.sweep.find((s) => s.cut === 0.32).pass, 0);
  assert.equal(e.wrongPct, 0, "no resample puts E's edge past 0.32");
  assert.ok(a.wrongPct >= 70, `${a.wrongPct} % of resamples put 0.32 past the A side's edge (three of the four misread speakers drawn or more)`);
});

test("the Spanish-like A side keeps only the A pairs whose F2/F1 is at least 2.0", () => {
  const ts = sidesCorpus({ misread: false, wide: true });
  const side = FV.iToA(ts, { B: 50, seed: 3 })[0].side;
  // ah: F1 600 (ratio 2.17) for odd speakers, 750 (1.73) for even ones; uh: 620 (2.02) for all
  assert.equal(side.a.n, 40);
  assert.equal(side.aWide.n, 30);
  assert.equal(side.aWide.speakers, 20);
});

test("the bootstrap resamples speakers with all their pairs, seeded; clustered errors give a wider interval than the same errors spread over speakers", () => {
  const clustered = [];
  const spread = [];
  for (let s = 0; s < 12; s++)
    for (let k = 0; k < 4; k++) {
      const e = (s - 5.5) / 20;
      clustered.push({ spk: `s${s}`, hand: 0.4, meas: 0.4 + e });
      spread.push({ spk: `t${s}-${k}`, hand: 0.4, meas: 0.4 + e });
    }
  const sample = FV.resampleSpeakers(clustered, FV.rng(11));
  assert.equal(sample.length, 48);
  const counts = {};
  for (const p of sample) counts[p.spk] = (counts[p.spk] || 0) + 1;
  assert.ok(
    Object.values(counts).every((c) => c % 4 === 0),
    "each speaker drawn brings all four of their pairs"
  );
  assert.ok(Object.keys(counts).length < 12, "control: some speakers are drawn twice and some not at all");
  const q90 = (ps) => FV.quantile(ps.map((p) => p.meas - p.hand), 0.9);
  const width = (list) => FV.quantile(list, 0.975) - FV.quantile(list, 0.025);
  const a = FV.bootstrap(clustered, q90, { B: 400, seed: 5 });
  assert.deepEqual(a, FV.bootstrap(clustered, q90, { B: 400, seed: 5 }), "seeded: the same intervals every run");
  const b = FV.bootstrap(spread, q90, { B: 400, seed: 5 });
  assert.ok(width(a) > 1.5 * width(b), `clustered ${width(a).toFixed(3)} against spread ${width(b).toFixed(3)}`);
});

test("twang's frame as the tool keeps it: nothing above 300 Hz, F1 only at 1.8·F0 or more (exactly on the line is over it)", () => {
  assert.deepEqual(FV.twangFrame(360, 2000, 200), { f1: 360, f2: 2000, under: false });
  assert.deepEqual(FV.twangFrame(359, 2000, 200), { f1: null, f2: 2000, under: true });
  assert.deepEqual(FV.twangFrame(600, 2000, 300), { f1: 600, f2: 2000, under: false });
  assert.deepEqual(FV.twangFrame(600, 2000, 301), { f1: null, f2: null, under: null });
  const take = FV.twangTake(
    [
      [0, 500, 2000],
      [1, 300, 2010],
      [2, 520, 1990],
      [3, 510, null]
    ],
    200
  );
  assert.equal(take.f1, 510);
  assert.equal(take.f2, 2000);
  assert.equal(take.f1Under, 0.25);
});

test("twang's verdict: a fall past ln 0.3 or under the line is another vowel; a rise is twang's own; nothing read is unchecked; the tighter cuts", () => {
  const e = { f1: 500, f2: 2000, f1Under: 0 };
  assert.equal(FV.twangVerdict(e, { f1: 500 * Math.exp(-0.31), f2: 2000, f1Under: 0 }), "vowel");
  assert.equal(FV.twangVerdict(e, { f1: 500 * Math.exp(-0.29), f2: 2000, f1Under: 0 }), "same");
  assert.equal(FV.twangVerdict(e, { f1: 500, f2: 2000 * Math.exp(-0.31), f1Under: 0 }), "vowel");
  assert.equal(FV.twangVerdict(e, { f1: 500 * Math.exp(0.35), f2: 2000 * Math.exp(0.35), f1Under: 0 }), "same", "twang raises F1 and F2");
  assert.equal(FV.twangVerdict(e, { f1: null, f2: null, f1Under: 0.8 }), "vowel", "F1 fell under 1.8·F0");
  assert.equal(FV.twangVerdict(e, { f1: null, f2: null, f1Under: 0.5 }), "same", "half under is still the /e/");
  assert.equal(FV.twangVerdict({ f1: null, f2: null, f1Under: null }, { f1: null, f2: null, f1Under: null }), "unchecked");
  const f2Drop = { f1: 500, f2: 2000 * Math.exp(-0.25), f1Under: 0 };
  assert.equal(FV.twangVerdict(e, { f1: 500 * Math.exp(-0.25), f2: 2000, f1Under: 0 }, 0.2), "vowel", "the tighter F1 cut");
  assert.equal(FV.twangVerdict(e, f2Drop, 0.2), "same", "the F1 cut alone leaves F2 at ln 0.3");
  assert.equal(FV.twangVerdict(e, f2Drop, 0.2, 0.2), "vowel", "the F2 cut too");
});

/** A twang pair: the speaker's /eɪ/ and a take, each read in nine frames as given. */
function twangSpeaker(spk, f0, ei, take, v = "eh") {
  const frames = (f1, f2) => Array.from({ length: 9 }, (_, k) => [k - 4, f1, f2]);
  return [tok(spk, "ei", f0, { f1: ei.hand[0], f2: ei.hand[1] }, {}, frames(...ei.read)), tok(spk, v, f0, { f1: take.hand[0], f2: take.hand[1] }, {}, frames(...take.read))];
}

test("twangRow counts each verdict: caught, unchecked, by hand values, at the F1 cut ln 0.2, at both cuts ln 0.2", () => {
  const pair = (spk, take, v = "eh") => {
    const [neutral, t] = twangSpeaker(spk, 120, { hand: [500, 2000], read: [500, 2000] }, take, v);
    return { neutral, take: t };
  };
  const row = FV.twangRow([
    pair("m01", { hand: [500, 2000], read: [500, 2000 * Math.exp(-0.25)] }),
    pair("m02", { hand: [500 * Math.exp(-0.25), 2000], read: [500 * Math.exp(-0.25), 2000] }),
    pair("m03", { hand: [500 * Math.exp(-0.35), 2000], read: [500 * Math.exp(-0.35), 2000] }),
    pair("m04", { hand: [500, 2000], read: [null, null] })
  ]);
  assert.deepEqual(
    [row.n, row.vowel, row.unchecked, row.hand, row.altF1, row.altBoth],
    [4, 1, 1, 1, 2, 3],
    "m03 is caught at ln 0.3; m02 at the F1 cut ln 0.2; m01 only with F2 at ln 0.2 too; m04 has no reading"
  );
});

test("twang's error on each formant, and the pairs whose read drop crosses ln 0.3 where the hand's does not", () => {
  // Speaker 1: F1 read 10 % high on the take, F2 exact; speaker 2: F2 read 35 % low on the take (crosses), F1 exact
  const ts = [
    ...twangSpeaker("m01", 120, { hand: [500, 2000], read: [500, 2000] }, { hand: [550, 1900], read: [605, 1900] }),
    ...twangSpeaker("m02", 120, { hand: [500, 2000], read: [500, 2000] }, { hand: [550, 1900], read: [550, 1900 * Math.exp(-0.35)] })
  ];
  const row = FV.twang(ts)[0];
  assert.equal(row.band, "le150");
  assert.equal(row.error.f1.n, 2);
  assert.ok(Math.abs(row.error.f1.q90 - 0.9 * Math.log(1.1)) < 1e-3, `F1 q90 ${row.error.f1.q90}`);
  assert.equal(row.error.f1.readPast, 0);
  assert.ok(Math.abs(row.error.f2.q10 + 0.35 * 0.9) < 1e-3, `F2 q10 ${row.error.f2.q10}`);
  assert.equal(row.error.f2.belowDrop, 50);
  assert.equal(row.error.f2.readPast, 1, "the F2 misreading crossed the drop the hand values did not");
  assert.equal(row.eh.vowel, 1);
  assert.equal(row.eh.hand, 0);
  assert.deepEqual(row.eh.groups, [2, 0, 0]);
});

/* —— 3. The synthetic voices (labelled synthetic) —— */

test("Hawks & Miller's bandwidths: 30–400 Hz from 200 Hz to 5 kHz at 132 Hz, scaled by 1 + 0.25·(F0 − 132)/88, held past 5 kHz", () => {
  for (const f of [200, 300, 500, 1000, 2000, 3000, 4000, 5000]) {
    const b = FV.hawksMiller(f, 132);
    assert.ok(b > 30 && b < 400, `${f} Hz: ${b}`);
  }
  assert.ok(Math.abs(FV.hawksMiller(1000, 220) / FV.hawksMiller(1000, 132) - 1.25) < 1e-12);
  assert.equal(FV.hawksMiller(6500, 132), FV.hawksMiller(5000, 132));
  assert.ok(FV.hawksMiller(270, 132) > FV.hawksMiller(500, 132), "a low F1 is wider (the polynomial below 500 Hz)");
});

test("the synthetic glottis: periods average 1/F0 with 0.5 % jitter, amplitudes vary 0.2 dB, and the noise sits 25 dB under", () => {
  const cyc = FV.glottalCycles(440, 2, FV.rng(9));
  const T = cyc.map((c) => c.T);
  const mean = T.reduce((s, x) => s + x, 0) / T.length;
  const sd = Math.sqrt(T.reduce((s, x) => s + (x - mean) ** 2, 0) / T.length);
  assert.ok(Math.abs(mean * 440 - 1) < 1e-3, `mean period ${mean * 440} of 1/F0`);
  assert.ok(Math.abs(sd / mean - 0.005) < 0.001, `jitter ${(100 * sd) / mean} %`);
  const db = cyc.map((c) => 20 * Math.log10(c.amp));
  const sdDb = Math.sqrt(db.reduce((s, x) => s + x * x, 0) / db.length);
  assert.ok(Math.abs(sdDb - 0.2) < 0.03, `shimmer ${sdDb} dB`);
  const clean = FV.glottalSource(cyc, 48000, FV.rng(1), Object.assign({}, FV.SYNTH, { hnrDb: 200 }));
  const noisy = FV.glottalSource(cyc, 48000, FV.rng(1));
  let sig = 0;
  let err = 0;
  for (let i = 0; i < clean.length; i++) {
    sig += clean[i] * clean[i];
    err += (noisy[i] - clean[i]) ** 2;
  }
  assert.ok(Math.abs(10 * Math.log10(sig / err) - 25) < 0.5, `noise ${10 * Math.log10(sig / err)} dB under`);
});

test("a synthetic vowel at 120 Hz is read by the app's reader at the formants it was given; the same vowel's numbers swapped are not", () => {
  const formants = FV.loadReader();
  const at = (f1, f2, f3) => {
    const y = FV.synthVowel(f1, f2, f3, 120, FV.rng(4));
    const reads = FV.readFrames(y, FV.framesAround(y.length, 48000, 200, 0, 400), 48000, formants);
    return { f1: FV.median(reads.map((r) => r.f1)), f2: FV.median(reads.map((r) => r.f2)) };
  };
  for (const [f1, f2, f3] of [
    [550, 1800, 2500],
    [300, 2250, 2900],
    [700, 1350, 2600]
  ]) {
    const r = at(f1, f2, f3);
    assert.ok(Math.abs(Math.log(r.f1 / f1)) < 0.08, `F1 ${r.f1} for ${f1}`);
    assert.ok(Math.abs(Math.log(r.f2 / f2)) < 0.05, `F2 ${r.f2} for ${f2}`);
  }
});

test("synthStep: every token at the set pitch, the lessons' gate applied (no twang above 300 Hz), the own-F0 check at each token's own", () => {
  const hand = FV.parseBigdata("m01iy 250 120 290 2250 2900\nm01ah 250 125 700 1350 2600\nm01ei 250 118 450 2000 2700\nw01iy 250 210 310 2700 3200\n");
  const formants = FV.loadReader();
  const high = FV.synthCorpus(hand, 440, formants);
  assert.equal(high.length, 4);
  assert.ok(high.every((t) => t.f0 === 440 && t.band === "gt300"));
  const s = FV.synthStep(high, 440);
  assert.equal(s.groups.men.twang, null, "twang reads no formants above 300 Hz");
  assert.equal(s.groups.men.iToA.ah.n, 1);
  assert.equal(s.groups.women.iToA.ah.n, 0, "each group on its own: the woman has no /ɑ/");
  assert.equal(s.tokens, 4);
  const own = FV.synthCorpus(hand, "own", formants);
  assert.deepEqual(
    own.map((t) => t.f0),
    [125, 118, 120, 210]
  );
  assert.equal(FV.synthStep(own, "own").groups.men.twang.iy.n, 1, "the man's /eɪ/ → /i/ pair is checked at his own pitch");
});

/* —— 4. The pipeline on a synthetic corpus, through the app's own reader —— */

const SR16 = 16000;
/** A sawtooth at f0 through four resonators (Klatt) per segment: [[seconds, [F1..F4]], …] at 16 kHz. */
function voice(f0, segments) {
  const out = [];
  let ph = 0;
  const bws = [80, 110, 160, 200];
  for (const [sec, fm] of segments) {
    const res = fm.map((f, k) => {
      const c = -Math.exp((-2 * Math.PI * bws[k]) / SR16);
      const b = 2 * Math.exp((-Math.PI * bws[k]) / SR16) * Math.cos((2 * Math.PI * f) / SR16);
      return { a: 1 - b - c, b, c, y1: 0, y2: 0 };
    });
    for (let i = 0; i < sec * SR16; i++) {
      ph = (ph + f0 / SR16) % 1;
      out.push(
        res.reduce((x, r) => {
          const y = r.a * x + r.b * r.y1 + r.c * r.y2;
          r.y2 = r.y1;
          r.y1 = y;
          return y;
        }, 2 * ph - 1)
      );
    }
  }
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return out.map((v) => (0.5 * v) / peak);
}
const A = [700, 1220, 2600, 3500];
const I = [290, 2250, 2900, 3600];

/** A corpus folder: men/ and women/ (and kids/) with one /i/ each, an /a/ in its first 400 ms; the steady state at 550 ms. */
function corpus(handF2Scale = 1) {
  const dir = mkdtempSync(path.join(tmpdir(), "vt-fv-"));
  for (const sub of ["men", "women", "kids"]) mkdirSync(path.join(dir, sub));
  const talkers = [
    ["m01iy", "men", 120],
    ["w01iy", "women", 210]
  ];
  const big = ["(c) a header", "col1: filename"];
  const time = ["File Start End Center1 Center2"];
  for (const [name, sub, f0] of talkers) {
    writeFileSync(path.join(dir, sub, `${name}.wav`), wavBytes(voice(f0, [[0.4, A], [0.3, I]]), SR16));
    big.push(`${name} 550 ${f0} ${I[0]} ${Math.round(I[1] * handF2Scale)} ${I[2]}`);
    time.push(`${name} 100.0 650.0 540.0 560.0`);
  }
  writeFileSync(path.join(dir, "bigdata.dat"), big.join("\n") + "\n");
  writeFileSync(path.join(dir, "timedata.dat"), time.join("\n") + "\n");
  return dir;
}
function run(dir, extra = []) {
  const out = path.join(dir, "summary.json");
  const lines = [];
  const code = FV.main(["--data", dir, "--out", out, ...extra], (l) => lines.push(l));
  return { code, lines, s: code === 0 ? JSON.parse(readFileSync(out, "utf8")) : null };
}

test("end to end: the app's reader on the /i/ at its steady state reads the synthetic formants; the /a/ before it is not what is read", () => {
  const dir = corpus();
  try {
    const { code, s } = run(dir);
    assert.equal(code, 0);
    assert.equal(s.tokens, 2);
    const iy = s.byVowel.find((r) => r.key === "iy");
    assert.equal(iy.f1.readPct, 100);
    assert.equal(iy.f2.readPct, 100);
    // The /i/'s own formants (an /a/ read instead is 140 % off in F1 and 46 % in F2; the 16 kHz audio read as
    // 48 kHz puts everything a factor of three up)
    assert.ok(iy.f1.p90Pct < 12, `F1 off by ${iy.f1.p90Pct} %`);
    assert.ok(iy.f2.p90Pct < 8, `F2 off by ${iy.f2.p90Pct} %`);
    assert.equal(iy.f2.grossPct, 0);
    assert.equal(s.meta.sr, 48000);
    assert.equal(s.meta.hopSamples, 800);
    assert.equal(s.synth, undefined, "no synthetic voices unless asked");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("end to end, negative control: hand values 30 % off the voice show as a 23 % error", () => {
  const dir = corpus(1.3);
  try {
    const iy = run(dir).s.byVowel.find((r) => r.key === "iy");
    assert.ok(iy.f2.medPct > 18 && iy.f2.medPct < 28, `F2 error ${iy.f2.medPct} %`);
    assert.equal(iy.f2.grossPct, 100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without --data the tool is skipped (CI never downloads the corpus); a missing folder or file is named", () => {
  const lines = [];
  assert.equal(
    FV.main([], (l) => lines.push(l)),
    0
  );
  assert.match(lines.join("\n"), /skipped \(no --data <dir>\)/);
  const missing = path.join(tmpdir(), "vt-fv-no-such-folder");
  assert.equal(
    FV.main(["--data", missing], () => {}),
    2
  );
  const dir = mkdtempSync(path.join(tmpdir(), "vt-fv-"));
  try {
    writeFileSync(path.join(dir, "bigdata.dat"), "");
    assert.throws(() => FV.main(["--data", dir], () => {}), /lacks timedata\.dat, men, women, kids/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
