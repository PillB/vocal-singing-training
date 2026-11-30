/**
 * Mutants for js/modes/harmony-line.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/harmony-line.js";
const NODE_TEST = "tests/node/class-harmony-line.test.mjs";
const SPEC = "tests/class-harmony-line.spec.js";

export const NODE = [
  ["HL1 your note is octave-folded: the line sung an octave up (a sixth above the melody) counts as the third below", FILE, "if (Math.abs(midi - w.harm) * 100 <= CFG.tolCents) return \"harm\";", "if (Math.abs(foldSemis(midi, w.harm)) * 100 <= CFG.tolCents) return \"harm\";", NODE_TEST],
  ["HL2 the harmony is a third above the melody, not below, so the learner's line leaves the low male range", FILE, "const THIRD = -2;", "const THIRD = 2;", NODE_TEST],
  ["HL3 the speaker's melody, heard quietly while the learner is silent, is counted as the learner joining the melody", FILE, "if (dm <= CFG.bleedCents && finite(floorDb) && finite(db) && db <= floorDb) return \"bleed\";", "", NODE_TEST],
  ["HL4 joining the melody is never told apart: a slip reads as just off pitch", FILE, "if (a.melody >= CFG.minHold) return \"melody\";", "", NODE_TEST],
  ["HL5 a note's window opens at the note itself, ignoring the output's delay and the slack", FILE, "a: startSec + i * CFG.note + lat,", "a: startSec + i * CFG.note,", NODE_TEST],
  ["HL6 the half-window rule is dropped: 250 ms anywhere in the window passes a note", FILE, "return Math.max(CFG.minHold, CFG.share * (w.b - w.a));", "return CFG.minHold;", NODE_TEST],
  ["HL7 the 250 ms floor is dropped: a 0.2 s touch passes a short window", FILE, "return Math.max(CFG.minHold, CFG.share * (w.b - w.a));", "return CFG.share * (w.b - w.a);", NODE_TEST],
  ["HL8 Stop writes 0 harmony notes when nothing was measured", FILE, "return t && t.scored > 0 ? { harmonyNotes: t.ok } : {};", "return t ? { harmonyNotes: t.ok } : {};", NODE_TEST],
  ["HL9 an unheard phrase (silence) is tallied like a sung one", FILE, "if (!r || r.outcome !== \"scored\") return out;", "if (!r) return out;", NODE_TEST],
  ["HL10 the piano plays the learner's line in step 3, so the turn alone is not alone", FILE, "ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.solo)));", "ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.solo)));\n    ph.harmony.forEach((h, k) => events.push(pianoNote(CFG.lead + k * CFG.note, h, CFG.piano.together)));", NODE_TEST],
  ["HL11 a Bluetooth delay is not capped, so a 2 s delay leaves no window at all", FILE, "return clamp(out + base, 0, CFG.maxLatency) + CFG.slack;", "return Math.max(0, out + base) + CFG.slack;", NODE_TEST],
  ["HL12 raw frames are judged: a detector misreading 2 frames in 5 fails a note sung in tune", FILE, "return S.median(take.hist.map((h) => h.midi));", "return midi;", NODE_TEST],
  ["HL13 silence is a result: a silent step 3 counts as a phrase with every note missed", FILE, "const heard = voiced >= Math.max(2 * CFG.minHold, 0.25 * span);", "const heard = true;", NODE_TEST]
];

export const BROWSER = [
  ["HLB1 step 2 (Together) is scored like step 3, so the line sung with the guide counts", FILE, "st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);", "st.lesson = K.lesson(this, [this._listenStep(), this._soloStep(), this._soloStep()]);", SPEC, "joins the melody alone"],
  ["HLB2 Stop writes the learner's own 'kept your line' rating from the microphone's count", FILE, "const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st), { ownLine: st.tally.ok ? 4 : 2 });", SPEC, "nothing measured writes nothing"],
  ["HLB3 step 1 plays nothing: the lesson moves on without the learner ever hearing the melody or the line", FILE, "this._play(H.listenEvents(st.ph).events);", "this._play([]);", SPEC, "keeps the line"],
  ["HLB4 the speaker warning never shows, though the microphone hears the piano", FILE, "if (bleed) bleed.hidden = !K.bleedHeard(st);", "if (bleed) bleed.hidden = true;", SPEC, "speaker reaching"],
  ["HLB5 a language switch does not rebuild the result: the facts stay in the old language", FILE, "const key = [MK.isEs(), st.stage,", "const key = [st.stage,", SPEC, "language switch during step 3"]
];
