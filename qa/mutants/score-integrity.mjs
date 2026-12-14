/**
 * Mutants for the numbers a learner sees after a take (gap 6 of the Dec 7
 * review, docs/73-SCORE-INTEGRITY.md). Each row puts back one defect main had, or
 * one plausible way to lose the fix; qa/mutate.mjs runs the named test against
 * it and the set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, test?] → set "coaching", judged by `test` (default NODE_TEST)
 * BROWSER rows: [name, file, from, to, grep]  → set "scoring", judged by tests/score-integrity.spec.js -g grep
 *
 * Ids are never reused: SCN7–10 (the weakest skill) and SCB2–3 (an estimate over the learner's answer, an
 * estimate from silence) went when main's own rating sources landed first with LK21–34 and WK1–8 (PR #67),
 * which guard the same defects (qa/mutants/class-kit.mjs).
 */
export const NODE_TEST = "tests/node/score-integrity.test.mjs";
export const SPEC = "tests/score-integrity.spec.js";

export const NODE = [
  ["SCN1 a slider nobody rated scores 0 of 5 again", "js/metrics.js", "    if (val == null || Number.isNaN(val)) return { skipped: true };\n    const mMax = m.max || 5;", "    if (val == null || Number.isNaN(val)) return { points: 0, mMax: m.max || 5, detail: \"\" };\n    const mMax = m.max || 5;"],
  ["SCN2 the one-tap answer is dropped from the score", "js/metrics.js", "    if (!Object.prototype.hasOwnProperty.call(FEEL, feel)) return null;\n    return {", "    return null;\n    return {"],
  ["SCN3 the one-tap answer weighs as two rows", "js/metrics.js", "      points: FEEL[feel],\n      max: 5,", "      points: FEEL[feel] * 2,\n      max: 10,"],
  ["SCN4 a row stops saying where its number came from", "js/metrics.js", "    return SOURCES.includes(source) ? `${detail} · ${tt(`metrics.src.${source}`)}` : detail;", "    return detail;"],
  ["SCN5 the progress arrow moves on a 0.05 change again", "js/metrics.js", "  const MIN_REAL_CHANGE = 1;", "  const MIN_REAL_CHANGE = 0.05;"],
  ["SCN6 the change is compared in floating point (8.2 - 7.2 reads as no change)", "js/metrics.js", "      const tenths = Math.round((b - a) * 10);", "      const tenths = (b - a) * 10;"],
  ["SCN11 the 'new record' moment for seconds held comes back", "js/value-pulse.js", "    // No \"new record\" moment for seconds held: see coachFocus.\n", "    if (s.bestHoldSec >= 8) return { id: \"hold_pr\", priority: 4, bestHoldSec: s.bestHoldSec };\n"],
  ["SCN12 the coach's 'easy holds ≥5s' focus comes back", "js/value-pulse.js", "    // No focus on seconds held (gap 6): the engine's holds count fry and gaps\n", "    if (s.bestHoldSec > 0 && s.bestHoldSec < 5) return isEs ? \"Foco: sostenidos suaves ≥5s (aire libre, sin empujar).\" : \"Focus: easy holds ≥5s (free air, no push).\";\n    // No focus on seconds held (gap 6): the engine's holds count fry and gaps\n"],
  ["SCN13 one swell peak rates pitch stability", "js/practice-modes.js", "  const SWELL_MIN_PEAKS = 3;", "  const SWELL_MIN_PEAKS = 1;"],
  ["SCN14 a take keeps no one-tap answer", "js/storage.js", "    if (ONE_TAP.includes(result.feel)) out.feel = result.feel;\n", ""],
  ["SCN15 a take keeps any string as its one-tap answer", "js/storage.js", "    if (ONE_TAP.includes(result.feel)) out.feel = result.feel;", "    if (result.feel) out.feel = result.feel;"],
  ["SCN16 a take re-rated to 'not scored' stays the last score", "js/storage.js", "      else if (prev && row.lastScore === prev.score) row.lastScore = row.history.find((h) => h && h.score != null)?.score ?? null;\n", ""],
  ["SCN17 a day ledger rebuilt from takes reads a rated '—' take as an automatic credit", "js/sync.js", "        if ((h.score !== null && h.score !== undefined) || h.rated) day.saved = true;", "        if (h.score !== null && h.score !== undefined) day.saved = true;", "tests/node/score-integrity-sync.test.mjs"]
];

export const BROWSER = [
  ["SCB4 one tap copies its answer into every slider nobody rated (main before gap 6)", "js/app.js", "    if (!canSaveRatedTake()) return;\n    completeExercise({ feel });", "    if (!canSaveRatedTake()) return;\n    $$('#metrics-form input[type=\"range\"]').forEach((input) => {\n      if (input.dataset.ratedBy) return;\n      input.value = String(FEEL[feel]);\n      input.dataset.ratedBy = \"tap\";\n      input.dispatchEvent(new Event(\"input\"));\n    });\n    completeExercise({ feel });", "one tap does not answer"],
  ["SCB7 'about the same' is drawn as an arrow", "js/app.js", "      change === \"same\" ? tt(\"retain.compareSame\", nums) : tt(\"retain.compare\", { ...nums, arrow: change === \"up\" ? \"↑\" : \"↓\" });", "      tt(\"retain.compare\", { ...nums, arrow: change === \"up\" ? \"↑\" : \"↓\" });", "last time 6.9|English"],
  ["SCB8 the engine's fry and bridged gaps are logged over s1's measured hold", "js/app.js", "      if (modeHolds || (!showHold && ex.track !== \"singing\") || holdHadPiano(sec)) return;", "      if ((!showHold && ex.track !== \"singing\") || holdHadPiano(sec)) return;", "s1: the longest hold"],
  ["SCB1 an estimate writes over the mode's own measure of the same slider", "js/app.js", '    if (was === "self" || (was === "mode" && by !== "mode")) return false;', '    if (was === "self") return false;', "the game's reading fills a slider left alone"],
  ["SCB5 an untouched slider is saved as its starting 3", "js/app.js", '      values[el.name] = el.type === "range" && !el.dataset.ratedBy ? "" : el.value;', "      values[el.name] = el.value;", "untouched details form"],
  ["SCB6 a click on an unrated slider that leaves it at 3 is not an answer", "js/app.js", '    input.addEventListener("click", (e) => {\n      if (!e.isTrusted || input.dataset.ratedBy) return;\n      input.dataset.ratedBy = "self";\n      paintRatingField(input);\n    });\n', "", "untouched details form"],
  ["SCB9 s1's measured hold is left out of the hold log", "js/app.js", "    logModeHold(answer);\n", "", "s1: the longest hold"],
  ["SCB10 a click that leaves a measured value relabels it the learner's", "js/app.js", "      if (!e.isTrusted || input.dataset.ratedBy) return;", "      if (!e.isTrusted) return;", "s9: a measured accuracy"],
  ["SCB11 an unrated slider shows its thumb in the middle, a 3 nobody gave", "css/styles.css", '#metrics-form input[type="range"]:not([data-rated-by])::-webkit-slider-thumb {\n  opacity: 0;\n}', '#metrics-form input[type="range"]:not([data-rated-by])::-webkit-slider-thumb {\n  opacity: 1;\n}', "untouched details form"],
  ["SCB12 an unrated slider reads its starting 3", "js/app.js", '    if (span) span.textContent = rated ? input.value : "—";', "    if (span) span.textContent = input.value;", "a new take after a save starts its sliders unrated"]
];
