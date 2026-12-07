/**
 * Mutants for the numbers a learner sees after a take (gap 6 of the Dec 7
 * review, docs/73-SCORE-INTEGRITY.md). Each row puts back one defect main had, or
 * one plausible way to lose the fix; qa/mutate.mjs runs the named test against
 * it and the set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, test?] → set "coaching", judged by `test` (default NODE_TEST)
 * BROWSER rows: [name, file, from, to, grep]  → set "scoring", judged by tests/score-integrity.spec.js -g grep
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
  ["SCN7 a count (fillers: 1 is good news) is read as a 1–5 skill rating", "js/value-pulse.js", "    if (def.type !== \"scale\" || def.selfReport) return null;", "    if (def.selfReport) return null;"],
  ["SCN8 a value with no source (old take, a tap's copy) is read as a rating", "js/value-pulse.js", "    if (!RATED_SOURCES.includes(h.sources?.[k])) return null;\n", ""],
  ["SCN9 two takes are enough to name the weakest skill", "js/value-pulse.js", "  const WEAKEST_MIN_TAKES = 3;", "  const WEAKEST_MIN_TAKES = 2;"],
  ["SCN10 one day of takes is enough to name the weakest skill", "js/value-pulse.js", "      if (a.n < WEAKEST_MIN_TAKES || a.days.size < WEAKEST_MIN_DAYS) return;", "      if (a.n < WEAKEST_MIN_TAKES) return;"],
  ["SCN11 the 'new record' moment for seconds held comes back", "js/value-pulse.js", "    // No \"new record\" moment for seconds held: see coachFocus.\n", "    if (s.bestHoldSec >= 8) return { id: \"hold_pr\", priority: 4, bestHoldSec: s.bestHoldSec };\n"],
  ["SCN12 the coach's 'easy holds ≥5s' focus comes back", "js/value-pulse.js", "    // No focus on seconds held (gap 6): the engine's holds count fry and gaps\n", "    if (s.bestHoldSec > 0 && s.bestHoldSec < 5) return isEs ? \"Foco: sostenidos suaves ≥5s (aire libre, sin empujar).\" : \"Focus: easy holds ≥5s (free air, no push).\";\n    // No focus on seconds held (gap 6): the engine's holds count fry and gaps\n"],
  ["SCN13 one swell peak rates pitch stability", "js/practice-modes.js", "  const SWELL_MIN_PEAKS = 3;", "  const SWELL_MIN_PEAKS = 1;"],
  ["SCN14 a take keeps no sources", "js/storage.js", "    if (sources) out.sources = sources;\n", ""],
  ["SCN15 a stored source may be any string", "js/storage.js", "      if (k !== \"__proto__\" && SOURCE_KINDS.includes(raw[k])) out[k] = raw[k];", "      if (k !== \"__proto__\") out[k] = raw[k];"],
  ["SCN16 a take re-rated to 'not scored' stays the last score", "js/storage.js", "      else if (prev && row.lastScore === prev.score) row.lastScore = row.history.find((h) => h && h.score != null)?.score ?? null;\n", ""],
  ["SCN17 a day ledger rebuilt from takes reads a rated '—' take as an automatic credit", "js/sync.js", "        if ((h.score !== null && h.score !== undefined) || h.rated) day.saved = true;", "        if (h.score !== null && h.score !== undefined) day.saved = true;", "tests/node/score-integrity-sync.test.mjs"]
];

export const BROWSER = [
  ["SCB1 the save writes the pitch game's reading over s9's measured accuracy", "js/app.js", "if (!input || input.type !== \"range\" || input.dataset.source === \"mode\" || input.dataset.source === \"self\") return;", "if (!input || input.type !== \"range\" || input.dataset.source === \"self\") return;", "s9: a measured accuracy"],
  ["SCB2 the save writes the pitch game's reading over the learner's own answer", "js/app.js", "if (!input || input.type !== \"range\" || input.dataset.source === \"mode\" || input.dataset.source === \"self\") return;", "if (!input || input.type !== \"range\" || input.dataset.source === \"mode\") return;", "never the learner's own answer"],
  ["SCB3 a take the game heard nothing in is read as 0 % in tune (2 of 5)", "js/app.js", "    if (!(snap.scoredMs >= MIN_GAME_MS)) return;\n", "", "s3: a"],
  ["SCB4 one tap copies its answer into every slider the learner left alone", "js/app.js", "    if (!canSaveRatedTake()) return;\n    completeExercise({ feel });", "    if (!canSaveRatedTake()) return;\n    $$('#metrics-form input[type=\"range\"]').forEach((input) => {\n      if (input.dataset.measured === \"1\") return;\n      input.value = String(FEEL[feel]);\n      input.dispatchEvent(new Event(\"input\"));\n    });\n    completeExercise({ feel });", "one tap does not answer"],
  ["SCB5 an untouched slider is saved as its starting 3", "js/app.js", "      values[el.name] = unset ? \"\" : el.value;", "      values[el.name] = el.value;", "untouched details form"],
  ["SCB6 a click on an unrated slider that leaves it at 3 is not an answer", "js/app.js", "    input.addEventListener(\"click\", () => {\n      if (input.hasAttribute(\"data-unset\")) mine();\n    });\n", "", "untouched details form"],
  ["SCB7 'about the same' is drawn as an arrow", "js/app.js", "      change === \"same\" ? tt(\"retain.compareSame\", nums) : tt(\"retain.compare\", { ...nums, arrow: change === \"up\" ? \"↑\" : \"↓\" });", "      tt(\"retain.compare\", { ...nums, arrow: change === \"up\" ? \"↑\" : \"↓\" });", "last time 6.9|English"],
  ["SCB8 the engine's fry and bridged gaps are logged over s1's measured hold", "js/app.js", "      if (modeHolds || (!showHold && ex.track !== \"singing\")) return;", "      if (!showHold && ex.track !== \"singing\") return;", "s1: the longest hold"],
  ["SCB9 s1's measured hold is left out of the hold log", "js/app.js", "    logModeHold(modeResult);\n", "", "s1: the longest hold"],
  ["SCB10 a click that leaves a measured value relabels it the learner's", "js/app.js", "      if (input.hasAttribute(\"data-unset\")) mine();", "      mine();", "s9: a measured accuracy"],
  ["SCB11 an unrated slider shows its thumb in the middle, a 3 nobody gave", "css/styles.css", "#metrics-form input[type=\"range\"][data-unset]::-webkit-slider-thumb {\n  opacity: 0;\n}", "#metrics-form input[type=\"range\"][data-unset]::-webkit-slider-thumb {\n  opacity: 1;\n}", "untouched details form"]
];
