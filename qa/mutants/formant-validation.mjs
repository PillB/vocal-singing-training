/**
 * Mutants for the formant reader's validation on real voices (qa/formant-validation.mjs,
 * docs/66-FORMANT-VALIDATION.md, data/formant-validation-h95.v1.json). Each row plants one
 * plausible defect; qa/mutate.mjs runs the named test against it and the set fails if the
 * test stays green. They run in the node set "lessons" beside the class lessons whose
 * thresholds the validation re-derives (I to A, s34; twang, s35). FV19 and FV20 change the
 * lessons themselves: the validation must notice when the rule it measured is not the one
 * the app ships.
 *
 * NODE rows: [name, file, from, to, nodeTestFile] → set "lessons"
 */
const TOOL = "qa/formant-validation.mjs";
const DOC = "docs/66-FORMANT-VALIDATION.md";
const SUMMARY = "data/formant-validation-h95.v1.json";
const TEST = "tests/node/formant-validation.test.mjs";

export const NODE = [
  ["FV1 the frames are centred on the vowel's start, not its steady state (an hVd token's onset is read)", TOOL, "  const frames = framesAround(y.length, sr, time.ss, time.start, time.end);", "  const frames = framesAround(y.length, sr, time.start, time.start, time.end);", TEST],
  ["FV2 the 16 kHz audio is fed to the reader unresampled, as if it were 48 kHz", TOOL, "  const y = resample(wav.x, wav.sr, sr);", "  const y = wav.x;", TEST],
  ["FV3 the quantile is off by one order statistic (p90 of ten values is the maximum)", TOOL, "  const h = (a.length - 1) * p;", "  const h = Math.min(a.length - 1, a.length * p);", TEST],
  ["FV4 the F0 bands' upper edges are exclusive, so a 300 Hz voice is put above the lessons' formant gate", TOOL, "  return BANDS.find((b) => f0 <= b.hi).key;", "  return BANDS.find((b) => f0 < b.hi).key;", TEST],
  ["FV5 I to A's cut is applied exclusively: a fall of exactly ln 0.32 is not an opening", TOOL, '  return fall >= cut ? "opened" : "noOpen";', '  return fall > cut ? "opened" : "noOpen";', TEST],
  ["FV6 twang's 1.8·F0 line is inclusive: an F1 exactly on the line is dropped as under it", TOOL, "  const under = Number.isFinite(f1) ? f1 < F1_HARM * f0 : null;", "  const under = Number.isFinite(f1) ? f1 <= F1_HARM * f0 : null;", TEST],
  ["FV7 twang's check calls a rise another vowel (twang raises F1 and F2)", TOOL, '  if ((d1 != null && d1 < -cutF1) || (d2 != null && d2 < -cutF2)) return "vowel";', '  if ((d1 != null && Math.abs(d1) > cutF1) || (d2 != null && Math.abs(d2) > cutF2)) return "vowel";', TEST],
  ["FV8 a pair is banded by its lower F0, so a breath with one end above 300 Hz is counted as read from F2", TOOL, "band: bandOf(Math.max(x.f0, y.f0))", "band: bandOf(Math.min(x.f0, y.f0))", TEST],
  ["FV9 the steady state is the first judge's time only", TOOL, "    out[r[0]] = { start, end, ss: cs.length ? cs.reduce((a, b) => a + b, 0) / cs.length : (start + end) / 2 };", "    out[r[0]] = { start, end, ss: cs.length ? cs[0] : (start + end) / 2 };", TEST],
  ["FV10 a median is taken from a single reading (I to A asks three)", TOOL, "  return a.length >= min ? median(a) : null;", "  return a.length ? median(a) : null;", TEST],
  ["FV11 the report's I to A table drifts from the summary (a hand-edited cell)", DOC, "| ≤ 150 | /ɑ/ hod | 29 | 29/0/0 | 90 (74–96) |", "| ≤ 150 | /ɑ/ hod | 29 | 29/0/0 | 97 (83–99) |", TEST],
  ["FV12 the summary is re-run and not copied into the report (/ɑ/'s F2 p90 moved)", SUMMARY, '"p90Pct": 76.7,', '"p90Pct": 70.1,', TEST],
  ["FV13 a reading is gross only past ln 0.4, so F3 read as F2 at 25 % off passes as a bias", TOOL, "  const gross = got.filter((t) => Math.abs(Math.log(t[read][key] / t.hand[key])) > GROSS_LN).length;", "  const gross = got.filter((t) => Math.abs(Math.log(t[read][key] / t.hand[key])) > 2 * GROSS_LN).length;", TEST],
  ["FV14 the tool needs the corpus: without --data it fails instead of saying it was skipped", TOOL, "  if (!a.data) {", "  if (!a.data && a.sr < 0) {", TEST],
  ["FV15 the reader changes (F2 searched to 3600 Hz) and the validation is not re-run", "js/scenes/resonance.js", "p.hz <= 3000 && p.prom >= 1.5", "p.hz <= 3600 && p.prom >= 1.5", TEST],
  ["FV16 I to A's two sides are pooled again: the A pairs' gross errors hide under the E pairs' 10th percentile", TOOL, "row.side[s] = sideStats(bandPairs(tokens, \"iy\", SIDES[s].vowels, band), s, boot);", "row.side[s] = sideStats(bandPairs(tokens, \"iy\", [...I_TO.a, ...I_TO.e], band), s, boot);", TEST],
  ["FV17 the bootstrap resamples pairs, not speakers: pairs sharing one /i/ are taken as independent", TOOL, "  for (let i = 0; i < spk.length; i++) out.push(...by.get(spk[Math.floor(rnd() * spk.length)]));", "  for (let i = 0; i < pairs.length; i++) out.push(pairs[Math.floor(rnd() * pairs.length)]);", TEST],
  ["FV18 the reader's hash covers the whole of resonance.js, so an edit to the s20 scenes needs the corpus", TOOL, "  return text.slice(a, b);", "  return text;", TEST],
  ["FV19 I to A's cut moves in the lesson (ln 0.32 → 0.30) and the validation still describes 0.32", "js/modes/vowel-bridge.js", "    f2OpenLog: 0.32,", "    f2OpenLog: 0.3,", TEST],
  ["FV20 twang's drop moves in the lesson (ln 0.3 → 0.25) and the validation still describes 0.3", "js/modes/twang-compare.js", "  const VOWEL_LN = 0.3;", "  const VOWEL_LN = 0.25;", TEST],
  ["FV21 Wilson's interval loses its z²/4n² term: 0 of 10 reads as 14–14 %", TOOL, "  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;", "  const half = (z * Math.sqrt((p * (1 - p)) / n)) / den;", TEST],
  ["FV22 twang's F2 error is computed from F1 (the F2 side of 'never fires on measurement error' goes unchecked)", TOOL, 'row.error = { f1: twangError(others, "f1"), f2: twangError(others, "f2") };', 'row.error = { f1: twangError(others, "f1"), f2: twangError(others, "f1") };', TEST],
  ["FV23 the F1-and-F2 ln 0.2 alternative applies only the F1 cut (the /ɛ/ cost of an F2 cut is not measured)", TOOL, "    altBoth: count([TWANG_ALT, TWANG_ALT])", "    altBoth: count([TWANG_ALT])", TEST],
  ["FV24 the synthetic glottis has no jitter (a perfectly periodic voice flatters the reader)", TOOL, "    const T = (1 + o.jitter * gauss(rnd)) / f0;", "    const T = 1 / f0;", TEST],
  ["FV25 the synthetic voices ignore the set pitch and stay at each speaker's own F0", TOOL, '    const f0 = step === "own" ? h.f0 : step;', "    const f0 = h.f0;", TEST],
  ["FV26 the Spanish-like A side keeps every A pair, whatever its F2/F1", TOOL, "(!SIDES[side].wide || p.spacing >= SPANISH.aSpacing)", "(!SIDES[side].wide || p.spacing >= 0)", TEST],
  ["FV27 Hawks & Miller's bandwidths ignore F0 (a high voice's wider formants are not modelled)", TOOL, "  return (1 + (0.25 * (f0 - 132)) / 88) * b;", "  return b;", TEST],
  ["FV28 the aspiration noise is 12.5 dB under the source, not 25", TOOL, "  const amp = rms * Math.pow(10, -o.hnrDb / 20);", "  const amp = rms * Math.pow(10, -o.hnrDb / 40);", TEST]
];
