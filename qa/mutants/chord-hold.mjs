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
  ["CH8 the drift's direction is ignored: drifting away from the entering voice counts as pulled toward it", FILE, "shift * Math.sign(o.entered - o.ch.mine) >= CFG.pullCents", "Math.abs(shift) >= CFG.pullCents", NODE_TEST],
  ["CH9 the guide never drops your note in step 3, so 'on your own' is sung with the piano doubling it", FILE, "const events = [{ at: 0, dur: s.cue, midi: ch.mine,", "const events = [{ at: 0, dur: first + s.every * ch.others.length, midi: ch.mine,", NODE_TEST],
  ["CH10 your note never rotates: every round the learner holds the root", FILE, "const k = ((r % 3) + 3) % 3;", "const k = 0;", NODE_TEST],
  ["CH11 no smoothing: each frame of a wide vibrato is judged on its own, so a held note with vibrato reads as off", FILE, "    smoothSec: 0.1,", "    smoothSec: 0.001,", NODE_TEST]
];

export const BROWSER = [
  ["CHB1 step 2 (Together) is scored like step 3, so the note sung with the piano doubling it counts", FILE, "st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);", "st.lesson = K.lesson(this, [this._listenStep(), this._soloStep(), this._soloStep()]);", SPEC, "slides onto each entering voice"],
  ["CHB2 Stop writes the learner's own scale self-rating (ownLane) from the microphone's count", FILE, "const patches = Object.assign(CH.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(CH.stopPatches(st.tally), K.selfRatePatch(st), { ownLane: st.tally && st.tally.held ? 4 : 2 });", SPEC, "holds the note"],
  ["CHB3 step 1 plays nothing: the lesson moves on without the learner ever hearing the chord", FILE, "this._play(st.demo.events);", 'this._play(kind === "listen" ? [] : st.demo.events);', SPEC, "holds the note"],
  ["CHB4 the speaker warning never shows, though the microphone hears the piano", FILE, 'if (bleed) bleed.hidden = CH.probeState(st.bleed) !== "heard";', "if (bleed) bleed.hidden = true;", SPEC, "speaker reaching"]
];
