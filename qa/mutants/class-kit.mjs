/**
 * Mutants for js/modes/class-kit.js and the effort self-report (the class-2
 * lessons, docs/65). Each row plants one plausible defect; qa/mutate.mjs runs
 * the named test against it and the set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const KIT = "tests/node/class-kit.test.mjs";
const GATE = "tests/node/catalog-modes-gate.test.mjs";
const SPEC = "tests/class-lessons.spec.js";
const ROUTE = "tests/daily-loop.spec.js";
const JOURNEY = "tests/class2-journey.spec.js";

export const NODE = [
  ["LK1 a melody is matched by absolute pitch, so the right tune in another key fails", "js/modes/class-kit.js", "    const tI = intervals(target || []);\n    const sI = intervals(sung || []);", "    const tI = (target || []).slice(1);\n    const sI = (sung || []).slice(1);", KIT],
  ["LK2 the contour is not required: a melody sung upside down passes", "js/modes/class-kit.js", "out.pass = out.correct >= Math.ceil(0.8 * tI.length) && out.contourOk && Math.abs(sung.length - target.length) <= 1;", "out.pass = out.correct >= Math.ceil(0.8 * tI.length) && Math.abs(sung.length - target.length) <= 1;", KIT],
  ["LK3 one pass moves the staircase up (1-up/1-down converges at 50 %, not about 71 %)", "js/modes/class-kit.js", "      if (s.streak >= 2) {", "      if (s.streak >= 1) {", KIT],
  ["LK4 a miss keeps the level", "js/modes/class-kit.js", "      s.level = Math.max(1, s.level - 1);", "      s.level = Math.max(1, s.level);", KIT],
  ["LK5 a narrowband link is given a ring value", "js/modes/class-kit.js", "    if (!sr || sr < 16000) return null;\n    const hi = bandDb(spec, sr, 2000, 4000);", "    if (!sr) return null;\n    const hi = bandDb(spec, sr, 2000, 4000);", KIT],
  ["LK6 a falling neutral line is kept, so louder reads as brighter", "js/modes/class-kit.js", "      k = Math.max(sxy / sxx, 0.5 * (finite(prior) ? prior : 1));", "      k = sxy / sxx;", KIT],
  ["LK7 two points set their own slope", "js/modes/class-kit.js", "    if (p.length >= 3 && hi - lo >= (minSpan || 3)) {", "    if (p.length >= 2) {", KIT],
  ["LK8 a scoop shorter than a note counts as a note", "js/modes/class-kit.js", "    if (!cur || t1 - cur.t0 < o.minSec) return null;", "    if (!cur) return null;", KIT],
  ["LK9 an octave slip is not repaired", "js/modes/class-kit.js", "      const shift = 12 * Math.round(off / 12);", "      const shift = 0;", KIT],
  ["LK10 pain does not win over a low effort", "js/modes/class-kit.js", '    if (f.pain) return "pain";\n', "", KIT],
  ["LK11 the vowel scale is linear in Hz, not logarithmic", "js/modes/class-kit.js", "    return clamp(Math.log(f2i / f2) / Math.log(f2i / f2a), 0, 1);", "    return clamp((f2i - f2) / (f2i - f2a), 0, 1);", KIT],
  ["LK12 the effort answer is scored like any metric", "js/metrics.js", "    if (m.selfReport) return scoreSelfReport(m, val);\n", "", KIT],
  ["LK13 effort is read as a 1–5 skill and named the weakest", "js/value-pulse.js", " || metricDef(k).selfReport) return;", ") return;", KIT],
  ["LK14 the catalog gate stops checking that a profile's mode is registered", "qa/check-catalog.mjs", "    else if (!ids.includes(mode)) fail(`${e.id}: practice mode ${mode} is not registered`);\n", "", GATE],
  ["CS1 an evidence code is accepted with no source row behind it", "docs/57-SKILL-FOCUSED-SETS.md", "| TWANG10 | https://pubmed.ncbi.nlm.nih.gov/20083379/ |", "| TWANG10 | (pending) |", "tests/node/skill-evidence-docs.test.mjs"],
  ["CS2 a lesson card cites fewer codes than its set carries", "js/session-sets.js", '"src": "TWANG10, LOUD04, EFFORT17"\n    }\n  },\n  {\n    "id": "v-skill-breath",', '"src": "TWANG10, EFFORT17"\n    }\n  },\n  {\n    "id": "v-skill-breath",', "tests/node/skill-evidence-docs.test.mjs"],
  ["LK15 the catalog gate accepts applyProfiles' invented fallback profile", "qa/check-catalog.mjs", "    if (!mode) fail(`${e.id}: no practice profile of its own in js/practice-profiles.js`);\n    else if", "    if (false) fail(\"\");\n    else if", GATE],
  ["CR1 a finished Clase 2 is not more than the minimum", "js/voice-path.js", '["ess", "class", "class2"].includes(r.len)', '["ess", "class"].includes(r.len)', "tests/node/voice-path.test.mjs"]
];

export const BROWSER = [
  ["CB1 Start says the piano could not start for a mode that sounds its own reference", "js/app.js", '      if (!soundsOnStart(ex, profile)) return VTPiano.ctx?.state === "running";\n', "", SPEC, "own reference"],
  ["CB2 the effort list is a slider the one-tap rating answers", "js/app.js", "      if (m.selfReport) {\n        selfReportField(field, m, lab);\n      } else if (m.type === \"scale\") {", "      if (m.type === \"scale\" || m.selfReport) {", SPEC, "effort answer"],
  ["CB3 the lesson's effort answer is not carried to the rating form", "js/modes/class-kit.js", "    return r && finite(r.effort) ? { effort: r.effort } : {};", "    return {};", SPEC, "effort answer"],
  ["CB4 the Next button moves on before the lesson is live", "js/modes/class-kit.js", "          if (st.live) goStage(mode, steps, st.stage + 1);", "          goStage(mode, steps, st.stage + 1);", SPEC, "four steps"],
  ["CB5 Stop leaves the effort chips live, so a tap after Stop looks as if it counted", "js/modes/class-kit.js", "    if (st && st.selfBox) st.selfBox.disabled = true;\n", "", SPEC, "go quiet"],
  ["CB6 a locked rating still takes a click that reaches it", "js/modes/class-kit.js", "      if (!b || box.disabled) return;", "      if (!b) return;", SPEC, "go quiet"],
  ["CB7 the profile's cue repeats the lesson's on the strip", "css/scenes/class.css", ".stage-coach .mode-hud:has(.cls-panel) + .mode-cue {", ".stage-coach .mode-hud:has(.cls-none) + .mode-cue {", SPEC, "one row of steps"],
  ["CB8 on a phone every step shows its name and the steps wrap", "css/scenes/class.css", '  .stage-coach .cls-stage:not([aria-current="step"]) > span:not(.cls-num) {', "  .stage-coach .cls-none > span:not(.cls-num) {", SPEC, "one row of steps"],
  ["CB9 on its side the lesson's strip grows down over the Detener rail", "css/scenes/class.css", "  .stage-coach:has(.cls-panel) {\n    max-height: 52vh;", "  .stage-coach:has(.cls-none) {\n    max-height: 52vh;", SPEC, "stays above the Detener rail"],
  ["CB10 what a step writes during the take is not recorded, so a language switch leaves it as it was", "js/modes/class-kit.js", "    return MK && MK.recording ? MK.recording(mode, fn) : fn();", "    return fn();", SPEC, "relabelled too"],
  ["CB11 a step's who-line is written in Spanish only", "js/modes/class-kit.js", '      L("Lo haces tú: la guía se calla y la app escucha.", "You do it: the guide goes quiet and the app listens."),', '      "Lo haces tú: la guía se calla y la app escucha.",', SPEC, "language switch"],
  ["CR2 the loop forgets a Clase 2 pick (an unknown size is dropped on read)", "js/daily-loop.js", 'const TIERS = ["min", "ess", "class", "class2"];', 'const TIERS = ["min", "ess", "class"];', ROUTE, "Clase 2 route"],
  ["CR3 a Canto-only pick leaves the Voz panel without an offer", "js/daily-loop.js", '    return ROUTINES[track]?.[t] ? t : "min";', "    return t;", ROUTE, "Clase 2 route"],
  ["CR4 the class 2 routine loses the teacher's order", "js/daily-loop.js", '        ["s29-m-scale", 120],\n        ["s4-lip-trills", 180],', '        ["s4-lip-trills", 180],\n        ["s29-m-scale", 120],', ROUTE, "Clase 2 route"],
  ["CR5 the routine's timer is replaced by the exercise's own", "js/daily-loop.js", '        ["s4-lip-trills", 180],\n        ["s30-m-to-ma", 120],', '        ["s4-lip-trills", 300],\n        ["s30-m-to-ma", 120],', ROUTE, "Clase 2 route"],
  ["CB12 on its side the lesson's title, steps and buttons take three rows, so the lanes are shrunk into the middle", "css/scenes/class.css", "  .stage-coach .mode-panel.cls-panel {\n    display: grid;", "  .stage-coach .mode-panel.cls-panel {\n    display: block;", SPEC, "steps 1 to 3"],
  ["CB13 on its side the title keeps its full width and the buttons run out of the panel", "css/scenes/class.css", "    grid-template-columns: minmax(0, 1fr) auto auto;", "    grid-template-columns: minmax(0, max-content) minmax(0, max-content) minmax(0, 1fr);", SPEC, "steps 1 to 3"],
  ["CJ1 the path leaves the class-2 resonance lessons out of their area", "js/voice-path.js", '"s26-placement-compare", "s34-i-to-a", "s35-twang-ney", "v3-soft-palate"]', '"s26-placement-compare", "v3-soft-palate"]', JOURNEY, "Clase 2 over a month"],
  ["CJ2 the path leaves the ear and harmony lessons out of pitch", "js/voice-path.js", '"s27-lip-trill-solfege", "s31-melody-memory", "s32-chord-hold", "s33-harmony-line"]', '"s27-lip-trill-solfege"]', JOURNEY, "Clase 2 over a month"],
  ["CR7 four sizes on a phone keep the three-size type, so \"✓ Clase 2\" breaks onto two lines", "css/styles.css", "@media (min-width: 361px) and (max-width: 480px) {\n  .loop-tiers-seg:has(", "@media (max-width: 1px) {\n  .loop-tiers-seg:has(", ROUTE, "four sizes at"],
  ["CR8 a class-2 step falls back to its catalog title on the skill cards", "js/daily-loop.js", '    "s32-chord-hold": ["tu nota en el acorde", "your note in the chord"],\n', "", "tests/skill-discovery-access.spec.js", "set at mobile"],
  ["CR6 on Voz the row ends on a square corner", "css/styles.css", ".loop-tiers-seg .loop-tier:last-child,\n.loop-tiers-seg .loop-tier:has(+ .loop-tier[hidden]) {", ".loop-tiers-seg .loop-tier:last-child {", ROUTE, "Clase 2 route"]
];
