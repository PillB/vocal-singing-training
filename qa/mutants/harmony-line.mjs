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
  ["HL1 your note is octave-folded: the line sung an octave up (a sixth above the melody) counts as the third below", FILE, "if (Math.abs(dh) * 100 <= CFG.tolCents) return \"harm\";", "if (Math.abs(foldSemis(midi, w.harm)) * 100 <= CFG.tolCents) return \"harm\";", NODE_TEST],
  ["HL2 the harmony is a third above the melody, not below, so the learner's line leaves the low male range", FILE, "const THIRD = -2;", "const THIRD = 2;", NODE_TEST],
  ["HL3 the speaker's melody, heard quietly while the learner is silent, is counted as the learner joining the melody", FILE, "if (dm <= CFG.bleedCents && finite(floorDb) && finite(db) && db <= floorDb) return \"bleed\";", "", NODE_TEST],
  ["HL4 joining the melody is never told apart: a slip reads as just off pitch", FILE, "if (a.melody >= CFG.minHold) return \"melody\";", "", NODE_TEST],
  ["HL5 a note's window opens at the note itself, ignoring the output's delay and the slack", FILE, "a: startSec + i * CFG.note + d + CFG.slack,", "a: startSec + i * CFG.note,", NODE_TEST],
  ["HL6 the half-window rule is dropped: 250 ms anywhere in the window passes a note", FILE, "return Math.max(CFG.minHold, CFG.share * (w.b - w.a));", "return CFG.minHold;", NODE_TEST],
  ["HL7 the 250 ms floor is dropped: a 0.2 s touch passes a short window", FILE, "return Math.max(CFG.minHold, CFG.share * (w.b - w.a));", "return CFG.share * (w.b - w.a);", NODE_TEST],
  ["HL8 Stop writes 0 harmony notes when nothing was measured", FILE, "return t && t.scored > 0 ? { harmonyNotes: t.ok } : {};", "return t ? { harmonyNotes: t.ok } : {};", NODE_TEST],
  ["HL9 an unheard phrase (silence) is tallied like a sung one", FILE, "if (!r || r.outcome !== \"scored\") return out;", "if (!r) return out;", NODE_TEST],
  ["HL10 the piano plays the learner's line in step 3, so the turn alone is not alone", FILE, "ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.solo)));", "ph.melody.forEach((m, k) => events.push(voiceNote(CFG.lead + k * CFG.note, m, CFG.voice.solo)));\n    ph.harmony.forEach((h, k) => events.push(pianoNote(CFG.lead + k * CFG.note, h, CFG.piano.together)));", NODE_TEST],
  ["HL11 a reported output delay is not capped, so a broken 2 s figure pushes every window past the phrase", FILE, "return clamp(out + base, 0, CFG.maxLatency);", "return Math.max(0, out + base);", NODE_TEST],
  ["HL12 raw frames are judged: a detector misreading 2 frames in 5 fails a note sung in tune", FILE, "return S.median(take.hist.map((h) => h.midi));", "return midi;", NODE_TEST],
  ["HL13 silence is a result: a silent step 3 counts as a phrase with every note missed", FILE, "const heard = voiced >= Math.max(2 * CFG.minHold, 0.25 * span);", "const heard = true;", NODE_TEST],
  ["HL14 a note's window ends on the clock, not when the next note is heard: on a slow output it shrinks and drops notes sung in time", FILE, "b: startSec + (i + 1) * CFG.note + d,", "b: startSec + (i + 1) * CFG.note,", NODE_TEST],
  ["HL15 the smoothing spans a few frames, not a vibrato cycle: a wide vibrato centred on the note fails it", FILE, "smoothSec: 0.2,", "smoothSec: 0.08,", NODE_TEST],
  ["HL16 every dropped frame restarts the smoothing: a vibrato the detector drops now and then fails", FILE, "smoothGap: 0.06,", "smoothGap: 0,", NODE_TEST],
  ["HL17 a breath never restarts the smoothing: the note before it lends its pitch to a re-entry off pitch", FILE, "if (h.length && t - h[h.length - 1].t > CFG.smoothGap) h.length = 0;", "", NODE_TEST],
  ["HL18 a note found late but in tune is called off pitch", FILE, "if (a.harm >= CFG.minHold / 2 && a.harm >= a.other) return \"short\";", "", NODE_TEST],
  ["HL19 every note off the mark gets an arrow, so one in tune but brief is called low", FILE, "return finite(cents) && Math.abs(cents) > CFG.tolCents ? Math.sign(cents) : 0;", "return finite(cents) ? (cents > 0 ? 1 : -1) : 0;", NODE_TEST],
  ["HL20 your line an octave away is not told apart: a tenor an octave up reads as off pitch, with no way out", FILE, "if (a.up + a.down >= need(w)) return \"octave\";", "", NODE_TEST],
  ["HL21 the octave's direction is reversed, so the advice sends the learner the wrong way", FILE, "return dh > 0 ? \"up\" : \"down\";", "return dh > 0 ? \"down\" : \"up\";", NODE_TEST],
  ["HL22 a take is judged before its last window closes", FILE, "return !!last && finite(tc) && tc >= last.b;", "return !!last;", NODE_TEST],
  ["HL23 the list's English half keeps the Spanish 'y': after a switch the rows read 'notes 1 y 2'", FILE, "return [`${head} y ${tail}`, `${head} and ${tail}`];", "return [`${head} y ${tail}`, `${head} y ${tail}`];", NODE_TEST],
  ["HL24 the plural noun's English half is the Spanish one: 'Joined the melody: notas 1 and 2'", FILE, "return n === 1 ? [\"nota\", \"note\"] : [\"notas\", \"notes\"];", "return n === 1 ? [\"nota\", \"note\"] : [\"notas\", \"notas\"];", NODE_TEST],
  ["HL25 Stop's summary keeps its slips in Spanish in the English half: '... in tune (approx.) · 2 a la melodía'", FILE, "cat(of, [` · ${t.melody} a la melodía`, ` · ${t.melody} onto the melody`])", "cat(of, [` · ${t.melody} a la melodía`, ` · ${t.melody} a la melodía`])", NODE_TEST],
  ["HL26 a Spanish word passed as language-neutral: the cue's tip reads 'En 2 notes you joined the melody'", FILE, "cat([\"En \", \"On \"], `${r.melody} `", "cat(\"En \", `${r.melody} `", NODE_TEST],
  ["HL27 the octave rows take one direction for every note: a phrase with notes an octave up and others down reads 'una octava más arriba: notas 3 y 6'", FILE, "    const down = octNums(r, -1);\n    const rows = [];", "    const down = [];\n    const rows = [];\n    up.push(...octNums(r, -1));", NODE_TEST],
  ["HL28 notes both above and below get the '+' advice, which moves the lower ones further away", FILE, "    if (up && down) return [", "    if (false) return [", NODE_TEST]
];

export const BROWSER = [
  ["HLB1 step 2 (Together) is scored like step 3, so the line sung with the guide counts", FILE, "st.lesson = K.lesson(this, [this._listenStep(), this._togetherStep(), this._soloStep()]);", "st.lesson = K.lesson(this, [this._listenStep(), this._soloStep(), this._soloStep()]);", SPEC, "joins the melody alone"],
  ["HLB2 Stop writes the learner's own 'kept your line' rating from the microphone's count", FILE, "const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st));", "const patches = Object.assign(H.stopPatches(st.tally), K.selfRatePatch(st), { ownLine: st.tally.ok ? 4 : 2 });", SPEC, "nothing measured writes nothing"],
  ["HLB3 step 1 plays nothing: the lesson moves on without the learner ever hearing the melody or the line", FILE, "this._play(H.listenEvents(st.ph).events);", "this._play([]);", SPEC, "keeps the line"],
  ["HLB4 the speaker warning never shows, though the microphone hears the piano", FILE, "if (bleed) bleed.hidden = !K.bleedHeard(st);", "if (bleed) bleed.hidden = true;", SPEC, "speaker reaching"],
  ["HLB5 a language switch does not rebuild the result: the facts stay in the old language", FILE, "const key = [MK.isEs(), st.stage,", "const key = [st.stage,", SPEC, "language switch during step 3 rebuilds"],
  ["HLB6 a cut demo is forgotten at its scheduled end: the lesson moves on from a demo the learner never heard (the kit keeps a cut plan cut)", "js/modes/class-kit.js", '    if (plan.cut) return "cut";\n', "", SPEC, "cut demo"],
  ["HLB7 Stop leaves the step buttons live under the review: Next still moves the pills (the kit's stop)", "js/modes/class-kit.js", "        showButtons(mode, null);\n        markMeasured(mode);\n      },", "        markMeasured(mode);\n      },", SPEC, "landscape phone"],
  ["HLB8 the line heard an octave up gets no advice: the learner sees only crosses", FILE, "if (r.octave) octavePairs(r).forEach((pair) => rows.push({ pair, mark: \"octave\" }));", "", SPEC, "an octave up"],
  ["HLB9 the trace stays whole on your own: feedback never fades in the step that is measured", FILE, "v.dim = st.stage === 2 && !resultShown(st);", "v.dim = false;", SPEC, "keeps the line"],
  ["HLB10 the rows' noun is put into the page's language before the pair is recorded: after Stop a switch reads 'Joined the melody: notas 1 and 2'", FILE, ".map((row) => ({ text: say(row.pair), mark: row.mark }));", ".map((row) => ({ text: L(row.pair[0], row.pair[1].replace(/\\bnotes?\\b/, (w) => L(w === \"note\" ? \"nota\" : \"notas\", w))), mark: row.mark }));", SPEC, "switch to English after Stop"],
  ["HLB11 Stop's summary takes its slips piece in the page's language into both halves: after the switch the cue ends '· 2 a la melodía'", FILE, "return say(H.summaryPair(this.state.tally));", "const p = H.summaryPair(this.state.tally);\n      return L(p[0], p[1].replace(\"onto the melody\", () => L(\"a la melodía\", \"onto the melody\")));", SPEC, "switch to English after Stop"]
];
