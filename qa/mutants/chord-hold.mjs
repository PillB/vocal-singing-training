/**
 * Mutants for js/modes/chord-hold.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/chord-hold.js";
const NODE_TEST = "tests/node/class-chord-hold.test.mjs";
const SPEC = "tests/class-chord-hold.spec.js";

export const NODE = [
  ["CH1 no settling time: the entry's window opens on the attack, so a singer re-tuning for 0.3 s after a voice enters counts as pulled", FILE, "    settle: 0.3,", "    settle: 0,", NODE_TEST],
  ["CH2 the speaker is never excluded: with the piano in the microphone the mixture's readings count as the learner's (held or pulled)", FILE, "const bleed = o.on && maySpeaker(", "const bleed = false && maySpeaker(", NODE_TEST],
  ["CH3 the speaker check runs with headphones too: a learner who slides onto the voice is excused as speaker bleed", FILE, 'return probeState(probe) !== "clear";', "return true;", NODE_TEST],
  ["CH4 a 0.05 s blip on another chord tone is a lock: a scoop or a vibrato crest counts as pulled", FILE, "    lockSec: 0.3,", "    lockSec: 0.05,", NODE_TEST],
  ["CH5 the pull is judged on octave-folded cents, so a sub-harmonic reading an octave down reads as a pull", FILE, "const cn = c - 1200 * o.k;", "const cn = foldCents(c);", NODE_TEST],
  ["CH6 30 % of the window on the note is enough to count it held", FILE, "    heldShare: 0.6,", "    heldShare: 0.3,", NODE_TEST],
  ["CH7 Stop writes 0 held entries when nothing was measured (a speaker or a skipped step 3 records a failure)", FILE, "return t && t.measured > 0 ? { heldEntries: t.held } : {};", "return { heldEntries: (t && t.held) || 0 };", NODE_TEST],
  ["CH8 the drift's direction is ignored: drifting away from the entering voice counts as pulled toward it", FILE, "shift * dir >= CFG.pullCents && med * dir > Math.abs(o.base)", "Math.abs(shift) >= CFG.pullCents && Math.abs(med) > Math.abs(o.base)", NODE_TEST],
  ["CH9 the guide never drops your note in step 3, so 'on your own' is sung with the piano doubling it", FILE, "const events = [{ at: 0, dur: s.cue, midi: ch.mine,", "const events = [{ at: 0, dur: first + s.every * ch.others.length, midi: ch.mine,", NODE_TEST],
  ["CH10 your note never rotates: every round the learner holds the root", FILE, "const k = ((r % 3) + 3) % 3;", "const k = 0;", NODE_TEST],
  ["CH11 no smoothing: each frame of a wide vibrato is judged on its own, so a held note with vibrato reads as off", FILE, "    smoothSec: 0.1,", "    smoothSec: 0.001,", NODE_TEST],
  ["CH12 a correction is a pull: a learner who started flat and tunes onto their note as the chord fills in is told a voice pulled them", FILE, "shift * dir >= CFG.pullCents && med * dir > Math.abs(o.base)", "shift * dir >= CFG.pullCents", NODE_TEST],
  ["CH13 through a speaker, a second on another chord tone is set aside and the rest judged: a pull is credited as held", FILE, "acc.excl > CFG.bleedMax * acc.total || acc.asideMax >= CFG.lockSec", "acc.excl > CFG.bleedMax * acc.total", NODE_TEST],
  ["CH14 the first listen's speaker verdict sticks for the take: headphones put on after the warning are never believed", FILE, "return cur && cur.frames >= CFG.probeFrames ? cur : prev || cur || null;", "return prev || cur || null;", NODE_TEST],
  ["CH15 a round set aside with no listen ever done is blamed on the speaker: a learner wearing headphones is told to use headphones", FILE, 'return probe === "unknown" ? "unchecked" : "speaker";', 'return "speaker";', NODE_TEST]
];

export const BROWSER = [
  ["CHB1 step 2 (Together) is scored like step 3, so the note sung with the piano doubling it counts", FILE, "st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);", "st.lesson = K.lesson(this, [this._listenStep(), this._soloStep(), this._soloStep()]);", SPEC, "slides onto each entering voice"],
  ["CHB2 Stop writes the learner's own scale self-rating (ownLane) from the microphone's count", FILE, "const patches = Object.assign(CH.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(CH.stopPatches(st.tally), K.selfRatePatch(st), { ownLane: st.tally && st.tally.held ? 4 : 2 });", SPEC, "holds the note"],
  ["CHB3 step 1 plays nothing: the lesson moves on without the learner ever hearing the chord", FILE, "this._play(st.demo.events);", 'this._play(kind === "listen" ? [] : st.demo.events);', SPEC, "holds the note"],
  ["CHB4 the speaker warning never shows, though the microphone hears the piano", FILE, 'if (bleed) bleed.hidden = CH.probeState(this._probe()) !== "heard";', "if (bleed) bleed.hidden = true;", SPEC, "speaker reaching"],
  ["CHB5 a language switch mid-take leaves the steps, the buttons and the line under them in the old language until Stop (the kit's watch)", "js/modes/class-kit.js", "        watchLang(mode);\n", "", SPEC, "language switch during the take"],
  ["CHB6 the speaker count runs over the whole take: headphones put on after the warning are outvoted by the first round's speaker frames", FILE, 'if (kind === "listen") this._newProbe();', "", SPEC, "headphones put on after"],
  ["CHB7 an octave change mid-lesson is ignored: the chord stays where it was while the learner's octave moved", FILE, "if (sh === st.shift) return;", "return;", SPEC, "an octave up moves the chord"],
  ["CHB8 a cut plan reads 'done' after its planned end: a demo never heard moves the lesson on, a round whose voices never entered is scored (the kit keeps a cut plan cut)", "js/modes/class-kit.js", '    if (plan.cut) return "cut";\n', "", SPEC, "an octave up moves the chord"],
  ["CHB9 a guide cut short in step 2 (Together) says nothing: the cue keeps asking to sing with a piano that has stopped, and the step waits with no word on what to do", FILE, '    if (demoCut(st)) return L("La guía se cortó: toca «Escuchar otra vez».", "The guide was cut: tap “Listen again”.");\n', "", SPEC, "a guide cut short in step 2"],
  ["CHB10 a cut demo's chips go on entering: the highway marks the other voices as come in though the piano stopped before them", FILE, '      if (ps === "cut") return;\n', "", SPEC, "a guide cut short in step 2"],
  ["CHB11 the highway's header ignores a cut demo: it keeps saying 'sing with the piano' over a silent step 2", FILE, '    if (st.stage <= 1 && demoCut(st)) return [L("Se cortó: toca «Escuchar otra vez»", "Cut short: tap “Listen again”"), L("Se cortó", "Cut short")];\n', "", SPEC, "a guide cut short in step 2"],
  ["CHB12 a round's row is recorded as a mixed pair (its count already in the page's language): after Stop a switch to English reads 'Your note C3: 2 de 2 entradas'", FILE, "`Your note ${nameEn(r.ch.mine)}: ${what[1]}`", "`Your note ${nameEn(r.ch.mine)}: ${L(what[0], what[1])}`", SPEC, "after Stop, a switch to English"],
  ["CHB13 the note line is recorded as a mixed pair (' · tu nota: Mi3 (tercera)', ' · your note: E3 (tercera)'): only relabel()'s word-by-word mending of 'tercera' hides it after Stop", FILE, "` · your note: ${nameEn(ch.mine)} (${role[1]})`", "` · your note: ${nameEn(ch.mine)} (${L(role[0], role[1])})`", SPEC, "after Stop, a switch to English"],
  ["CHB14 the cue after a round is recorded as a mixed pair ('✓ You held 2 de 2 entradas: …'), its count already in the page's language", FILE, "`✓ You held ${of[1]}: you stayed on your note.`", "`✓ You held ${L(of[0], of[1])}: you stayed on your note.`", SPEC, "after Stop, a switch to English"],
  ["CHB15 the highway's round label is recorded as a mixed pair ('Round 1/3 · fundamental'), its role already in the page's language", FILE, "`Round ${n}/3 · ${role[1]}`", "`Round ${n}/3 · ${L(role[0], role[1])}`", SPEC, "after Stop, a switch to English"],
  ["CHB16 a guide that never sounded leaves the header asking to sing with the piano", FILE, '    if (st.stage <= 1 && st.playFail) return [L("No sonó: toca «Escuchar otra vez»", "No sound: tap “Listen again”"), L("No sonó", "No sound")];\n', "", SPEC, "a guide that cannot sound"],
  ["CHB17 a language switch during the take does not rebuild the result's rows: only the recorded words' mending turns them, and a text it cannot mend stays in the old language", FILE, "const key = [MK.isEs(), st.stage,", "const key = [st.stage,", SPEC, "rebuilds the result's rows"],
];
