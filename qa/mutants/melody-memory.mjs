/**
 * Mutants for js/modes/melody-memory.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/melody-memory.js";
const NODE_TEST = "tests/node/class-melody-memory.test.mjs";
const SPEC = "tests/class-melody-memory.spec.js";

export const NODE = [
  ["MM1 level 1 leaps a third: the three stepwise notes of the first level are no longer stepwise", FILE, "Object.freeze({ n: [3, 3], step: 1, need: 1,", "Object.freeze({ n: [3, 3], step: 2, need: 1,", NODE_TEST],
  ["MM2 a phrase may repeat a note, so two equal notes on one vowel merge and the take reads one note short", FILE, "if (m === 0 || d < DEG_LO || d > DEG_HI) return false;", "if (d < DEG_LO || d > DEG_HI) return false;", NODE_TEST],
  ["MM3 the reference is not ignored: the piano heard through the speaker is captured as the learner's singing", FILE, "if (refOn || !s || !finite(s.t)) return false;", "if (!s || !finite(s.t)) return false;", NODE_TEST],
  ["MM4 the time-out scores a take with almost no sound, so a silent learner gets a miss and the level drops", FILE, 'if (now - cap.t0 >= cap.timeout) return enough ? "score" : "unheard";', 'if (now - cap.t0 >= cap.timeout) return "score";', NODE_TEST],
  ["MM5 0.8 s of silence ends the take, so a breath between two notes cuts the phrase", FILE, "const END_SILENCE = 1.5;", "const END_SILENCE = 0.8;", NODE_TEST],
  ["MM6 a phrase that was not heard moves the staircase down like a miss", FILE, 'if (outcome !== "pass" && outcome !== "miss") return Object.assign({ level: 1, streak: 0 }, stair, { moved: 0 });\n', "", NODE_TEST],
  ["MM7 Stop writes 0 phrases right and level 0 when nothing was scored", FILE, "if (t && t.scored > 0) {", "if (t) {", NODE_TEST],
  ["MM8 octave slips are not repaired: a note that cracks an octave fails the phrase", FILE, "S.repairOctaves(S.segmentNotes(samples || []))", "S.segmentNotes(samples || [])", NODE_TEST],
  ["MM9 the distractor plays in the phrase's own key, so it is no longer a different figure in a far key", FILE, "const FAR_KEY = 6;", "const FAR_KEY = 0;", NODE_TEST],
  ["MM10 a leap of a fourth or more may go on in the same direction (no turn back after a leap)", FILE, "if (Math.abs(prev) >= 3 && Math.sign(m) === Math.sign(prev)) return false;", "", NODE_TEST],
  ["MM11 the self-rating step never comes: every result goes on to the next phrase", FILE, 'return t && t.block >= BLOCK ? "rate" : "next";', 'return "next";', NODE_TEST],
  ["MM12 a saved level outside 1-6 is trusted, so a tampered history starts the take at level 98", FILE, "if (Number.isInteger(v) && v >= 1 && v <= MAX_LEVEL) return Math.max(1, v - 1);", "if (Number.isFinite(v)) return Math.max(1, v - 1);", NODE_TEST],
  ["MM13 a tritone may appear in a phrase", FILE, "if (Math.abs(degSemis(d) - degSemis(last)) === 6) return false;", "", NODE_TEST],
  ["MM14 the next phrase may be the tune just sung (the repeat check never runs)", FILE, "k < 8 && sameTune(ph, prev)", "k < 1 && sameTune(ph, prev)", NODE_TEST],
  ["MM15 a key shift under half an octave reads as minus zero octaves", FILE, "const oct = Math.round(semis / 12) || 0;", "const oct = Math.round(semis / 12);", NODE_TEST],
  ["MM16 a miss after coming in under the starting note is judged a miss: the start the capture dropped counts against the learner", FILE, '    if ((outcome === "miss" || outcome === "unheard") && earlySec >= EARLY_SEC) return "early";\n', "", NODE_TEST],
  ["MM17 the starting note's own echo in the microphone counts as the learner coming in early", FILE, "return finite(cueMidi) && foldDist(midi, cueMidi) > EARLY_OFF;", "return finite(cueMidi);", NODE_TEST],
  ["MM18 octaves are not folded: a learner an octave above the starting note reads as singing another note", FILE, "return Math.min(d, 12 - d);", "return d;", NODE_TEST],
  ["MM19 every take draws the same phrases in the same order (the per-take salt is ignored)", FILE, "return (base ^ (salt >>> 0)) >>> 0;", "return base >>> 0;", NODE_TEST],
  ["MM20 a demo cut short moves the step on once its planned end reads done, as if heard", FILE, 'return { cut, next: ps === "done" && !cut };', 'return { cut, next: ps === "done" };', NODE_TEST]
];

export const BROWSER = [
  ["MMB1 step 2 (Together) is scored like step 3, so the phrase sung with the guide counts", FILE, "st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);", "st.lesson = K.lesson(this, [this._listenStep(), this._soloStep(), this._soloStep()]);", SPEC, "wrong alone is not counted"],
  ["MMB2 Stop writes the learner's own recall-ease rating from the microphone's count", FILE, "const patches = Object.assign(M.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(M.stopPatches(st.tally), K.selfRatePatch(st), { recallEase: st.tally && st.tally.passed ? 4 : 2 });", SPEC, "nothing measured writes nothing"],
  ["MMB3 step 1 plays nothing: the lesson moves on without the learner ever hearing the phrase", FILE, "this._play(M.listenEvents(st.ph, st.tonic).events);", "this._play([]);", SPEC, "sings it back right"],
  ["MMB4 the speaker warning never shows, though the microphone hears the piano", FILE, "if (bleed) bleed.hidden = !K.bleedHeard(st);", "if (bleed) bleed.hidden = true;", SPEC, "speaker reaching"],
  ["MMB5 the early abstention is not wired: a phrase begun under the starting note is judged a miss", FILE, "      r.outcome = M.outcomeOf(r.outcome, s3.early);\n", "", SPEC, "comes in with the starting note"],
  ["MMB6 a cut demo is forgotten on the next frame, so the step moves on at its planned end as if heard", FILE, "st.planCut = d.cut;", "st.planCut = false;", SPEC, "cut short"],
  ["MMB7 the phrase does not move with the octave: lanes and scoring stay an octave from what plays", FILE, "if (st.ph) st.target = st.ph.semis.map((s) => st.tonic + s);", "", SPEC, "cut short"],
  ["MMB8 a text built with a Spanish piece in its English half: after a switch the key row reads 'más grave'", FILE, 'const dir = lower ? ["más grave", "lower"] : [es, "higher"];', 'const dir = lower ? ["más grave", "más grave"] : [es, es];', SPEC, "sings it back right"],
  ["MMB9 a language switch during the take leaves the panel's title, steps and buttons in the old language until Stop (the kit's watch)", "js/modes/class-kit.js", "        watchLang(mode);\n", "", SPEC, "landscape phone"],
  ["MMB10 a language switch during the take does not rebuild the result's rows: only the recorded words' mending turns them, and a text it cannot mend stays in the old language", FILE, "const key = [MK.isEs(), st.stage,", "const key = [st.stage,", SPEC, "rebuilds the result's rows"],,
  // CI on PR #67: the lesson's clock under the starting note is wall time, not the engine's capped dtMs
  ["MMB11 singing under the starting note is timed with the engine's 50 ms-capped dtMs, so at 5 frames a second a rushed phrase reads as not heard", FILE, "      const dt = S.frameSec(frame);\n", "      const dt = Math.min(50, (frame && frame.dtMs) || 16) / 1000;\n", SPEC, "5 frames a second"]
];
