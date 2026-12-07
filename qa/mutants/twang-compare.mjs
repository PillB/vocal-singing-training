/**
 * Mutants for js/modes/twang-compare.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/twang-compare.js";
const NODE_TEST = "tests/node/class-twang-compare.test.mjs";
const SPEC = "tests/class-twang-compare.spec.js";

export const NODE = [
  ["TW1 no louder gate: a take far louder than the strongest neutral gets a brightness verdict, so pushing reads as twang", FILE, 'if (level > model.hi + MARGIN) return "louder";', "", NODE_TEST],
  ["TW2 the learner's own slope is never fitted: everyone gets 0.5 dB/dB, so a voice that brightens 1 dB per dB reads a louder Ney as brighter", FILE, "const MIN_SPAN = 3;", "const MIN_SPAN = 1e9;", NODE_TEST],
  ["TW3 a 1 dB residual counts as twang, inside what the microphone and the voice vary from take to take", FILE, "const BRIGHT_DB = 3;", "const BRIGHT_DB = 1;", NODE_TEST],
  ["TW4 the reference is not ignored: the piano heard through the speaker is captured as the learner's take", FILE, "if (refOn) {", "if (refOn && false) {", NODE_TEST],
  ["TW5 a narrowband (Bluetooth hands-free) link is compared, though nothing above 3.4 kHz arrives", FILE, 'if (!f.bandOk) return "narrow";', "", NODE_TEST],
  ["TW6 a level that came through automatic gain is trusted and compared", FILE, 'if (!f.trusted) return "unverified";', "", NODE_TEST],
  ["TW7 Stop writes brightSameLevel 0 when no take was compared", FILE, "return t && t.judged > 0 ? { brightSameLevel: t.brighter } : {};", "return t ? { brightSameLevel: t.brighter } : {};", NODE_TEST],
  ["TW8 a take that only pushed louder is not counted as compared, so a learner who only pushes writes nothing instead of 0", FILE, 'const JUDGED = Object.freeze(["brighter", "same", "darker", "louder"]);', 'const JUDGED = Object.freeze(["brighter", "same", "darker"]);', NODE_TEST],
  ["TW9 ±100 cents is on the note, so a take a semitone off is compared with the neutral", FILE, "const TOL = 50;", "const TOL = 100;", NODE_TEST],
  ["TW10 a take that clips half the time is compared", FILE, 'if (f.clipShare > CLIP_SHARE) return "clipped";', "", NODE_TEST],
  ["TW11 no softer gate: a take below the calibrated range is compared against a line extrapolated past the takes", FILE, 'if (level < model.lo - MARGIN) return "softer";', "", NODE_TEST],
  ["TW12 the demo's neutral Ney is already bright, so step 1 contrasts nothing", FILE, '{ at: 1.3, dur: 1.8, midi: note, kind: "voice", vowel: "e", twang: false }', '{ at: 1.3, dur: 1.8, midi: note, kind: "voice", vowel: "e", twang: true }', NODE_TEST],
  ["TW13 the reference's tail through the speaker is never gated", FILE, "return !!bleed && finite(lastRefSec) && nowSec - lastRefSec < BLEED_TAIL;", "return false;", NODE_TEST],
  ["TW14 the self-rating step comes after four tries, not four compared takes", FILE, "    out.takes += 1;\n", "    out.takes += 1;\n    out.block += 1;\n", NODE_TEST],
  ["TW15 no margin above the strongest neutral: a take 0.4 dB over it is refused as louder", FILE, "const MARGIN = 2;", "const MARGIN = 0;", NODE_TEST],
  ["TW16 no vowel check: a spread /i/ ('nii'), brighter only because its F2 and F3 sit in 2–4 kHz, is credited as twang", FILE, 'out.kind = levelKind(model, f.level) || (vowelMoved(model, f) ? "vowel" : null);', "out.kind = levelKind(model, f.level);", NODE_TEST],
  ["TW17 the vowel check is two-sided: twang's own rise of F1 and F2 is refused as another vowel", FILE, "return (d1 != null && d1 < -VOWEL_LN) || (d2 != null && d2 < -VOWEL_LN);", "return (d1 != null && Math.abs(d1) > VOWEL_LN) || (d2 != null && Math.abs(d2) > VOWEL_LN);", NODE_TEST],
  ["TW18 formants above 300 Hz are trusted, where LPC reads the harmonics", FILE, "if (!fm || !finite(hz) || hz <= 0 || hz > F0_MAX) return { f1: null, f2: null, under: null };", "if (!fm || !finite(hz) || hz <= 0) return { f1: null, f2: null, under: null };", NODE_TEST],
  ["TW19 an F1 under 1.8·F0 (the voice's own first harmonics) is kept as the vowel's", FILE, "const under = f1 == null ? null : f1 < F1_HARM * hz;", "const under = f1 == null ? null : false;", NODE_TEST],
  ["TW20 one stray formant reading is a take's vowel", FILE, "const MIN_FORMANT = 8;", "const MIN_FORMANT = 1;", NODE_TEST],
  ["TW21 frames the Space key held 'sounding' keep the engine's level floor as the voice's", FILE, "return frame && frame.manualSound ? null : finite(db) ? db : null;", "return finite(db) ? db : null;", NODE_TEST],
  ["TW22 the neutral line is read at the neutral's normal level, not the take's own: a push is rewarded as brightness", FILE, "return S.median((used || []).map((p) => p.ring - (model.a + model.k * p.db)));", "return S.median((used || []).map((p) => p.ring - (model.a + model.k * model.mid)));", NODE_TEST],
  ["TW23 no F1-line rule: from C4 up a spread /i/, whose F1 the LPC puts under 1.8·F0 and so is never read, is credited as twang", FILE, "    if (fellUnder(model, f)) return true;\n", "", NODE_TEST],
  ["TW24 the F1 line takes a bare majority: a take half under it, still the /e/ by its readings over it, is refused as another vowel", FILE, "const F1_UNDER = 0.75;", "const F1_UNDER = 0.5;", NODE_TEST],
  ["TW25 the F1 line wants nearly every reading: an /i/ under it in 86 % of its frames is compared and credited", FILE, "const F1_UNDER = 0.75;", "const F1_UNDER = 0.9;", NODE_TEST],
  ["TW26 the F1 line ignores the neutral: a singer whose /e/ already sits under it has every twang refused as another vowel", FILE, "return finite(was) && finite(now) && was <= 1 - F1_UNDER && now >= F1_UNDER;", "return finite(now) && now >= F1_UNDER;", NODE_TEST],
  ["TW27 a take's frames drop the F1-line reading, so the check never sees it", FILE, 'under: typeof s.under === "boolean" ? s.under : null };', "under: null };", NODE_TEST],
  ["TW28 a few stray frames give a take an F1-under share", FILE, "return a.length >= MIN_FORMANT ? a.filter(Boolean).length / a.length : null;", "return a.length ? a.filter(Boolean).length / a.length : null;", NODE_TEST],
  ["TW29 an F1 under 1.8·F0 (the voice's own first harmonic) is kept as the vowel's", FILE, "return { f1: under === false ? f1 : null,", "return { f1,", NODE_TEST]
];

export const BROWSER = [
  ["TWB1 Stop writes the learner's own ease rating from the microphone's count", FILE, "const patches = Object.assign(T.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(T.stopPatches(st.tally), K.selfRatePatch(st), { easyBright: st.tally && st.tally.brighter ? 4 : 2 });", SPEC, "a bright Ney at the same level"],
  ["TWB2 step 3 judges every take as if it were inside the calibrated range, so a louder and brighter push counts", FILE, "const v = T.judge(st.model, f);", "const v = T.judge(Object.assign({}, st.model, { hi: Infinity }), f);", SPEC, "a singer who pushes"],
  ["TWB3 step 1 plays nothing: the lesson moves on without the learner hearing the neutral and the bright Ney", FILE, "playPlan(mode, st.demo.events);", "playPlan(mode, []);", SPEC, "a bright Ney at the same level"],
  ["TWB4 the speaker warning never shows, though the microphone hears the piano", FILE, "if (K.bleedHeard(st)) return L(", "if (false && K.bleedHeard(st)) return L(", SPEC, "a speaker reaching"],
  ["TWB5 step 2 (the calibration) is scored: each neutral Ney is tallied like a bright take", FILE, "      cal.takes.push(f);\n", "      cal.takes.push(f);\n      st.tally = T.tally(st.tally, \"same\");\n", SPEC, "a bright Ney at the same level"],
  ["TWB6 the browser never reads the formants, so a spread 'nii' is compared with the /e/ line and credited", FILE, 'const fm = typeof kit.formants === "function" ? T.formantRead(kit.formants(frame.buf, sr), frame.rawFreq) : null;', "const fm = null;", SPEC, "another vowel"],
  ["TWB7 an octave change during the calibration keeps the takes sung on the old note", FILE, "    else if (st.stage <= 2) st.lesson.go(1);\n", "", SPEC, "an octave change"],
  ["TWB8 a language switch during the take leaves the steps, buttons and the note's name in the old language until Stop (the kit's watch)", "js/modes/class-kit.js", "        watchLang(mode);\n", "", SPEC, "an octave change"],
  ["TWB9 automatic gain is said only after a whole neutral take was sung and refused", FILE, '    if (!frame.noMic && !K.levelTrusted(frame)) st.warn = "unverified";\n', "", SPEC, "automatic gain"],
  ["TWB10 Next during a bright take that has its sound throws it away, where Stop would have judged and counted it", FILE, "          soloFlush(mode);\n", "", SPEC, "Next during a bright take"],
  ["TWB11 '↺ Neutral again' mid-take logs the take against no neutral: a '?' verdict and an extra take in the count", FILE, "if (st.stage !== 2 || !st.model || !s3", "if (st.stage !== 2 || !s3", SPEC, "Next during a bright take"],
  ["TWB12 step 2's own who-line is never recorded, so after a Stop a language switch leaves it in the old language", FILE, "      whoText();\n      replayWord(1);\n", "      replayWord(1);\n", SPEC, "Stop in step 2, then English"],
  ["TWB13 the lesson's own buttons go back into the kit's row: on a landscape phone the row beside the title wraps and the title is squeezed away", FILE, "      K.bindSelfAssess(this);\n", "      K.bindSelfAssess(this);\n      this.$(\"[data-cls-next]\").parentElement.append(...this.$(\"[data-tw-row]\").children);\n", SPEC, "landscape phones: the lesson"],
  ["TWB15 the neutral keeps no F1-under share, so at C4 a spread 'nii' is compared with the /e/ line and credited", FILE, ", f1Under: S.median(ok.map((f) => f.f1Under)) };", " };", SPEC, "another vowel at C4"],
  ["TWB16 '▶ Hear the note' in step 3 with no neutral plays nothing, though its label promises the note", FILE, "    else playPlan(mode, T.noteEvents(mode.state.note));\n", "", SPEC, "automatic gain"],
  ["TWB17 a language switch during the take does not rebuild the step's rows: only the recorded words' mending turns them, and a text it cannot mend stays in the old language", FILE, "const key = [MK.isEs(), st.stage,", "const key = [st.stage,", SPEC, "rebuilds the step's rows"],
  ["TWB14 the replay button keeps 'Escuchar otra vez' in steps 2 and 3, though it plays the starting note", FILE, 'stage === 1 || stage === 2 ? L("▶ Oír la nota", "▶ Hear the note") : ', "", SPEC, "automatic gain: said at once"]
];
