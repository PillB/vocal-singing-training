/**
 * Mutants for the unaided pitch check (js/pitch-check.js, js/pitch-check-ui.js)
 * and for the notes s9 and the scales now keep as sung (js/practice-modes.js
 * pzNote*). qa/mutate.mjs runs them as two sets:
 *
 *   pitchcheck    Node: tests/node/pitch-check.test.mjs (measurement, outcome,
 *                 MDC, records) and tests/node/pitch-check-robust.test.mjs
 *                 (slow phones, scoops, vibrato). In DEFAULT_SETS.
 *   pitchcheckui  Chromium: tests/pitch-check.spec.js (no feedback while it
 *                 runs, the app's own sound, a closed check, a slow device) and
 *                 tests/pitch-notes.spec.js (s9 and the scale steps store
 *                 every note within 3 c). A job of the mutation matrix.
 *
 * Each row: [name, file, from, to, also?]. Every defect here is one the
 * brief or a review named: a gate that hears only notes near the target,
 * the target as a prior, feedback during the check, the speaker counted as
 * the learner, a partial check kept, a change smaller than the noise
 * called progress.
 */
const node = (tests) => [process.execPath, "--test", "--test-timeout=60000", ...tests];
const spec = (file, grep) => [process.execPath, "node_modules/@playwright/test/cli.js", "test", file, "--project=chromium", "--workers=2", "--reporter=dot", "--trace=off", "-g", grep];

const PC = "js/pitch-check.js";
const UI = "js/pitch-check-ui.js";
const PM = "js/practice-modes.js";
const NODE_TEST = node(["tests/node/pitch-check.test.mjs"]);
// The robustness sweeps (slow phones, scoops, vibrato): their own file, so a mutant runs only the tests that can catch it
const ROBUST_TEST = node(["tests/node/pitch-check-robust.test.mjs"]);
const ROBUST = new Set(["PK21", "PK22", "PK25", "PK26", "PK27", "PK29"]);

export const PITCH_CHECK_MUTANTS = {
  pitchcheck: [
    ["PK1 a gate hears only frames within 40 c of the target (45-100 c stored as nothing, the s9 defect)", PC,
      "out.notes.push(scoreNote(measureNote(samples), trial.targets[0], { timedOut }));",
      "out.notes.push(scoreNote(measureNote(samples.filter((s) => Math.abs(1200 * Math.log2(s.hz / midiToHz(trial.targets[0]))) <= 40)), trial.targets[0], { timedOut }));"],
    ["PK2 the target as a prior: every reading is pulled 30 % of the way to the target", PC,
      "const raw = (meas.sung - target) * 100;",
      "const raw = (meas.sung - target) * 70;"],
    ["PK3 an answer an octave down is scored 1200 c off (no octave kept beside the cents)", PC,
      "const octave = Math.round(raw / 1200) || 0;\n    const cents = raw - 1200 * octave;",
      "const octave = 0;\n    const cents = raw - 1200 * octave;"],
    ["PK4 the median of a few vibrato cycles instead of their mean (up to 4.5 c off)", PC,
      "sung: mean(kept),",
      "sung: median(core),"],
    ["PK5 a note under 250 ms is measured", PC,
      "if (voicedMs < MIN_VOICED_MS) return",
      "if (voicedMs < 0) return"],
    ["PK6 a note with no reading is scored as a 100 c miss", PC,
      "const abs = ok.map((n) => n.abs);",
      "const abs = notes.map((n) => (n && Number.isFinite(n.abs) ? n.abs : 100));"],
    ["PK7 a check with under 60 % of its notes measured still has an outcome", PC,
      "const MIN_MEASURED_SHARE = 0.6;",
      "const MIN_MEASURED_SHARE = 0;"],
    ["PK8 the MDC95 is set below what the retest measured", PC,
      "const MDC95_CENTS = 18;",
      "const MDC95_CENTS = 5;"],
    ["PK9 a change is judged against the MDC alone, never the learner's own noise", PC,
      "const bar = round(Math.max(Number.isFinite(mdc) ? mdc : MDC95_CENTS, own), 1);",
      "const bar = round(Number.isFinite(mdc) ? mdc : MDC95_CENTS, 1);"],
    ["PK10 the practice pattern is scored", PC,
      "const scored = (Array.isArray(trials) ? trials : []).filter((t) => t && !t.practice);",
      "const scored = (Array.isArray(trials) ? trials : []).filter((t) => t);"],
    ["PK11 the baseline is trimmed away with the old checks", PC,
      "return base && !kept.includes(base) ? kept.slice(0, KEEP - 1).concat(base) : kept;",
      "return kept;"],
    ["PK12 a stored check note loses its absolute cents", PC,
      "return [n.target, n.raw, n.abs, voiced,",
      "return [n.target, n.raw, null, voiced,"],
    ["PK13 a practice note loses its time-out flag", PC,
      "(n.timedOut ? 1 : 0) | (n.overlapMs > 0 ? 2 : 0)",
      "(n.overlapMs > 0 ? 2 : 0)"],
    ["PK14 ICC(2,1) without the raters' term (ICC(1,1)-like): Shrout & Fleiss's .29 is not reproduced", "qa/eval/pitch-check-retest.mjs",
      "return (msr - mse) / (msr + (k - 1) * mse + (k * (msc - mse)) / n);",
      "return (msr - mse) / (msr + (k - 1) * mse);"],
    ["PK15 MDC95 from the SD of the differences without √2 (an MDC of a single session)", "qa/eval/pitch-check-retest.mjs",
      "const sem = sdd / Math.SQRT2;",
      "const sem = sdd / 2;"],
    ["PK16 a change inside the bar earns an up arrow", PC,
      'const ARROW = { better: "↑", worse: "↓" };',
      'const ARROW = { better: "↑", worse: "↓", same: "↑" };'],
    ["PK17 the check is due again the day after", PC,
      "const REPEAT_DAYS = 14;",
      "const REPEAT_DAYS = 1;"],
    ["PK21 a slow phone's frame counts 50 ms at most (the engine's capped dtMs): its notes are short and its reading rate looks high", PC,
      "Math.min(dt, MAX_FRAME_MS) : FRAME_MS;",
      "Math.min(dt, 50) : FRAME_MS;"],
    ["PK22 a note read under 11 times a second is measured (a vibrato read at one phase, up to 24 c off)", PC,
      "if (voiced.length * 1000 < MIN_READINGS_PER_SEC * voicedMs) return",
      "if (voiced.length < 0) return"],
    ["PK25 a scoop into a note is a note of its own (a 100 ms glide pushes the pattern onto the wrong targets, up to 270 c off)", PC,
      "      joinGlides(splitAtSteps(run))\n",
      "      splitAtSteps(run)\n"],
    ["PK26 steps are looked for on the raw line: a ±50 c vibrato splits a note and the pattern lands up to 480 c off", PC,
      "    const line = smoothLine(run);\n",
      "    const line = run.map((s) => hzToMidi(s.hz));\n"],
    ["PK27 readings over a semitone from the note's median are strays: a ±100 c vibrato loses its peaks on one side (17-19 c off)", PC,
      "const STRAY_SEMIS = 1.5;",
      "const STRAY_SEMIS = 1;"],
    ["PK29 pieces within one line merge by their medians, not where they meet: a long scoop is kept as a note", PC,
      "return Math.abs(mid(a.slice(-3)) - mid(b.slice(0, 3)));",
      "return Math.abs(mid(a) - mid(b));"]
  ].map(([name, file, from, to]) => ({ name, file, from, to, cmd: ROBUST.has(name.split(" ")[0]) ? ROBUST_TEST : NODE_TEST })).concat(
    [
      ["PK18 the Pro tip calls a change inside the bar an improvement", "js/value-pulse.js",
        'if (ch.change === "better") {',
        'if (ch.change !== "worse") {'],
      ["PK19 the Pro tip asks a learner who never sang a pitch exercise for a singing check", "js/value-pulse.js",
        "if (!PC || typeof PC.advice !== \"function\" || pitchTakes() < 3) return null;",
        "if (!PC || typeof PC.advice !== \"function\") return null;"],
      ["PK20 the Pro tip speaks from take scores before the check (the check's line never reached)", "js/value-pulse.js",
        "    const pitch = checkFocus(isEs);\n    if (pitch) return pitch;\n",
        ""]
    ].map(([name, file, from, to]) => ({ name, file, from, to, cmd: node(["tests/node/pitch-check-focus.test.mjs"]) }))
  ),

  pitchcheckui: [
    ["PU1 feedback on: the dialog shows the sung frequency while the check runs", UI,
      "    if (s.hz) {\n      run.voicedMs += s.dt;",
      "    if (s.hz) {\n      if (el(\"pc-heard\")) el(\"pc-heard\").textContent = Math.round(s.hz) + \" Hz\";\n      run.voicedMs += s.dt;",
      "tests/pitch-check.spec.js", "shows no pitch"],
    ["PU2 the app's own sound is the learner's note: the answer opens with the stimulus and its frames count", UI,
      "return { hz: heard && !ours ? frame.rawFreq : null, dt: Number(frame.wallDtMs) || Number(frame.dtMs) || 16 };",
      "return { hz: heard ? frame.rawFreq : null, dt: Number(frame.wallDtMs) || Number(frame.dtMs) || 16 };",
      "tests/pitch-check.spec.js", "silent learner",
      [{ file: UI, from: "    run.answerAt = end + GAP_MS;", to: "    run.answerAt = performance.now();" }]],
    ["PU3 a check closed before the end keeps what it had", UI,
      "    st.phase = \"closed\";\n    st.run = null;",
      "    st.phase = \"closed\";\n    if (st.run && st.run.results && st.run.results.length) PC.save(PC.makeRecord({ trials: st.run.results, key: st.run.key, startedAt: 0, endedAt: 0 }));\n    st.run = null;",
      "tests/pitch-check.spec.js", "closing the check"],
    ["PU4 no time-out: s9 and the scales wait for ever on a note 45 c off", PM,
      "return !!note && note.since != null && now - note.since >= PZ_NOTE_TIMEOUT_MS;",
      "return false;",
      "tests/pitch-notes.spec.js", "keep every note"],
    ["PU5 a practice note keeps only frames within 40 c of its target (the gate's censoring)", PM,
      "if (note.samples.length < PZ_NOTE_FRAMES) note.samples.push({ hz, dt });",
      "if (note.samples.length < PZ_NOTE_FRAMES && Math.abs(1200 * Math.log2(hz / pzHz(note.target))) <= 40) note.samples.push({ hz, dt });",
      "tests/pitch-notes.spec.js", "keep every note"],
    ["PU6 the target as a prior on practice notes: each frame pulled half way to it", PM,
      "return PC.scoreNote(PC.measureNote(note.samples), note.target,",
      "return PC.scoreNote(PC.measureNote(note.samples.map((s) => ({ hz: Math.sqrt(s.hz * pzHz(note.target)), dt: s.dt }))), note.target,",
      "tests/pitch-notes.spec.js", "keep every note"],
    ["PU7 History drops a take's notes", "js/storage.js",
      "    if (pitch) entry.pitch = pitch;\n",
      "",
      "tests/pitch-notes.spec.js", "keep every note"],
    ["PU8 a take's notes are dropped when it stops", "js/app.js",
      "    if (hadTake) keepPitchNotes(modeResult);\n",
      "",
      "tests/pitch-notes.spec.js", "keep every note"],
    ["PU9 an s9 note whose time ran out is counted as locked", PM,
      "const timedOut = st.timeoutIdx === st.idx;",
      "const timedOut = false;",
      "tests/pitch-notes.spec.js", "s9 pitch match"],
    ["PU10 a pitch take's score keeps its own up or down arrow beside the check's", "js/app.js",
      'const arrow = pitchCheck ? "→" : delta > 0.05 ? "↑" : delta < -0.05 ? "↓" : "→";',
      'const arrow = delta > 0.05 ? "↑" : delta < -0.05 ? "↓" : "→";',
      "tests/pitch-notes.spec.js", "s10 five-note"],
    ["PU11 a pitch take's score card says nothing of the check", "js/app.js",
      "      ${compareHtml}\n      ${checkHtml}\n",
      "      ${compareHtml}\n",
      "tests/pitch-notes.spec.js", "s9 pitch match"],
    ["PU12 the score card's button opens nothing (only buttons there at load were bound)", UI,
      "      if (b) open(b);",
      "      if (b && b.id === \"btn-pitch-check-history\") open(b);",
      "tests/pitch-notes.spec.js", "s9 pitch match"],
    ["PU13 the check counts the engine's frame time (capped at 50 ms): on a slow device a sung note reads as too short", UI,
      "dt: Number(frame.wallDtMs) || Number(frame.dtMs) || 16 };",
      "dt: Number(frame.dtMs) || 16 };",
      "tests/pitch-check.spec.js", "7 frames a second"],
    ["PU14 a check a slow device could not measure tells the learner to find a quieter room", UI,
      "      cause === \"slow\"\n        ? L(",
      "      cause === \"never\"\n        ? L(",
      "tests/pitch-check.spec.js", "7 frames a second"],
    ["PU15 the record does not say the device read too slowly (a slow device's check looks like any other)", UI,
      "    if (s.dt > 1000 / PC.MIN_READINGS_PER_SEC) run.slowTime += s.dt;\n",
      "",
      "tests/pitch-check.spec.js", "7 frames a second"]
  ].map(([name, file, from, to, test, grep, also]) => Object.assign({ name, file, from, to, cmd: spec(test, grep) }, also ? { also } : {}))
};
