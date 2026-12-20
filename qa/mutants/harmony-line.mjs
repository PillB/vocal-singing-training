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
  ["HL12 raw frames are judged: a detector misreading 2 frames in 5 fails a note sung in tune", FILE, "return vote ? S.median(h.map((x) => x.midi)) : midi;", "return midi;", NODE_TEST],
  ["HL13 silence is a result: a silent step 3 counts as a phrase with every note missed", FILE, "    if (voiced < Math.max(2 * CFG.minHold, 0.25 * total)) return \"quiet\";\n", "", NODE_TEST],
  ["HL14 a note's window ends on the clock, not when the next note is heard: on a slow output it shrinks and drops notes sung in time", FILE, "b: startSec + (i + 1) * CFG.note + d,", "b: startSec + (i + 1) * CFG.note,", NODE_TEST],
  ["HL15 the smoothing spans a few frames, not a vibrato cycle: a wide vibrato centred on the note fails it", FILE, "smoothSec: 0.2,", "smoothSec: 0.08,", NODE_TEST],
  ["HL16 every dropped frame restarts the smoothing: a vibrato the detector drops now and then fails", FILE, "smoothGap: 0.06,", "smoothGap: 0,", NODE_TEST],
  ["HL17 a breath never restarts the smoothing: the note before it lends its pitch to a re-entry off pitch", FILE, "if (take.broke && t - h[h.length - 1].t > CFG.smoothGap) h.length = 0;", "", NODE_TEST],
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
  ["HL28 notes both above and below get the '+' advice, which moves the lower ones further away", FILE, "    if (up && down) return [", "    if (false) return [", NODE_TEST],
  // A busy phone, 5–8 frames a second (review RV58): each frame stands for 0.2 s of wall time
  ["HL29 the 50 ms-a-frame clock is back: at 5 frames a second a note held through its window counts a quarter of it, and a right singer reads 'short'", FILE, "const dt = p ? S.stepSec(p.t, q.t) : 0;", "const dt = p ? clamp(q.t - p.t, 0, 0.05) : 0;", NODE_TEST],
  ["HL30 the smoothing restarts at any gap between two voiced frames: at 16 frames a second (62 ms apart) every median is one frame wide and a wide vibrato fails", FILE, "if (take.broke && t - h[h.length - 1].t > CFG.smoothGap) h.length = 0;", "if (h.length && t - h[h.length - 1].t > CFG.smoothGap) h.length = 0;", NODE_TEST],
  ["HL31 a frame that hears something new takes the whole stretch before it: one frame after a stall (0.25 s) is 'joined the melody' or 'short' on its own", FILE, "    return unsure(dt);\n  }", "    return dt;\n  }", NODE_TEST],
  ["HL32 the stretch before a note's window opens is credited to it: at 5 frames a second a note held 0.3 s reads up to 0.5 s", FILE, "if (same) return Math.min(dt, q.t - w.a + unsure(dt));", "if (same) return dt;", NODE_TEST],
  ["HL33 two frames 0.2 s apart are smoothed to their mean: in tune, then 60 cents flat, reads 30 cents flat, in tune, and a re-entry off pitch passes", FILE, "const vote = h.length >= 3 || t - h[0].t <= CFG.smoothGap;", "const vote = true;", NODE_TEST],
  ["HL34 a take whose frames came over 0.25 s apart is judged on what fell on the frames, under 4 frames a second", FILE, "    if (2 * take.stalls > take.steps) return \"sparse\";\n", "", NODE_TEST],
  ["HL35 a frame that hears something new takes 50 ms of the stretch before it at any frame rate: at 5–8 frames a second a note's time in tune can read more than was sung", FILE, "return Math.max(0, Math.min(dt, 2 * CFG.edgeSec - dt));", "return Math.min(dt, CFG.edgeSec);", NODE_TEST],
  ["HL36 the voice is the sum of what each pitch was held: a voice the frames hear wobbling across the band at 5 frames a second is 'not heard'", FILE, "    return a.voiced;", "    return a.harm + a.up + a.down + a.melody + a.other;", NODE_TEST],
  ["HL37 the swing rule is gone: at 5–7 frames a second a vibrato centred 50 cents sharp, read drifting into the band, counts notes in tune", FILE, "return swings(take, ok) && (ok > 0 || !offOneSide(take, notes)) ? \"sparse\" : null;", "return null;", NODE_TEST],
  ["HL38 one frame just outside the band before a note is reached counts as a swing: a singer who glides onto each note is 'not heard' at 5–8 frames a second", FILE, "(before >= 2 ? before : 0)", "before", NODE_TEST],
  ["HL39 a voice that leaves the band for just outside it is not a swing: a vibrato centred off the note, read in tune and then out, counts", FILE, "const after = k >= 0 ? cents.slice(k + 1).filter(nearOut).length : 0;", "const after = 0;", NODE_TEST],
  ["HL40 a voice that comes into the band from two frames just outside it is not a swing: a vibrato centred off the note counts as it drifts in", FILE, " + (before >= 2 ? before : 0)", "", NODE_TEST],
  ["HL41 a voice just outside the band on both sides is not a swing: a wide vibrato centred on the note is called off pitch at 5–8 frames a second", FILE, "const both = cents.some((c) => nearOut(c) && c > 0) && cents.some((c) => nearOut(c) && c < 0);", "const both = false;", NODE_TEST],
  ["HL42 a take with notes in tune and two fifths of its pitches outside the band is judged: a vibrato centred 50 cents off counts notes in tune at 5–6 frames a second", FILE, "return ok > 0 && all.filter((c) => !inBand(c)).length >= CFG.swingOut * all.length;", "return false;", NODE_TEST],
  ["HL43 the share outside the band alone withholds a take with no note in tune: a voice wobbling between the note and the semitone above is 'not heard'", FILE, "return ok > 0 && all.filter", "return all.filter", NODE_TEST],
  ["HL44 the swing rule runs at any frame rate: at 12–16 frames a second a wide vibrato centred on the note, read by a median of two or three frames, is 'not heard'", FILE, "if (take.sec <= (take.steps * CFG.smoothSec) / 2) return false;", "", NODE_TEST],
  ["HL45 the speaker's level counts frames as if 60 a second: at 5 a second step 1 needs 4 s of the demo before it is trusted", FILE, "const heard = finite(sec) ? sec : list.length / 60;", "const heard = list.length / 60;", NODE_TEST],
  ["HL46 the speaker's level is trusted from two frames: their median is the mean of two moments", FILE, "if (list.length < 3 || heard < CFG.bleedSec) return null;", "if (heard < CFG.bleedSec) return null;", NODE_TEST],
  ["HL47 a frame out of order becomes the frame before: the next frame stands for its stretch twice, as a stall", FILE, "    if (p && s.tc < p.t) return winIndex(take.wins, s.tc);\n", "", NODE_TEST],
  ["HL48 at 10–20 frames a second a frame that hears something new takes up to 80 ms of the stretch before it: a note held 0.27 s passes", FILE, "return Math.max(0, Math.min(dt, 2 * CFG.edgeSec - dt));", "return dt <= 0.1 ? Math.min(dt, 0.08) : 0;", NODE_TEST],
  // The swing rule's own evidence (review of the slow-phone fixes): two frames, a scope, and true words
  ["HL49 one frame withholds a take: a right singer with one glitch frame is 'not heard' at 5–8 frames a second", FILE, ">= CFG.swingFrames) return true;", ">= 1) return true;", NODE_TEST],
  ["HL50 the swing rule withholds a take with no note in tune, sung off on one side: a singer 45 cents sharp never hears '↑' at 5–8 frames a second", FILE, "swings(take, ok) && (ok > 0 || !offOneSide(take, notes))", "swings(take, ok)", NODE_TEST],
  ["HL51 a take sung off on one side is judged even with notes in tune: a vibrato centred off the note passes notes where the frames rest in the band", FILE, "(ok > 0 || !offOneSide(take, notes))", "!offOneSide(take, notes)", NODE_TEST],
  ["HL52 'off on one side' looks only at the take's median: a wide vibrato centred on the note whose frames lean sharp is called off", FILE, "    return notes.every((n) => n.cents == null || Math.sign(n.cents) === Math.sign(c));", "    return true;", NODE_TEST],
  ["HL53 a take too sparse to judge says 'I didn't hear enough': a learner who was heard is sent to sing louder", FILE, "    if (r && r.why === \"sparse\") return sparsePair(sparse >= CFG.sparseMax);\n", "", NODE_TEST],
  ["HL54 a phrase too sparse to judge is asked for again with no end: a slow phone and a wide vibrato never get past phrase 1", FILE, "if (outcome !== \"scored\" && !(sparse >= CFG.sparseMax)) return \"again\";", "if (outcome !== \"scored\") return \"again\";", NODE_TEST],
  ["HL55 a note with nothing heard off it is called off: one glitch frame among three in tune makes its note 'off' at 5 frames a second", FILE, "const verdict = v === \"miss\" && unproven(a, c) ? \"short\" : v;", "const verdict = v;", NODE_TEST],
  ["HL56 two frames heard as 'other' are one sound whatever their pitches: a glitch and the next note's first frame make 0.2 s off pitch", FILE, "    return kind !== \"other\" || Math.abs(q.midi - p.midi) <= (2 * CFG.tolCents) / 100;", "    return true;", NODE_TEST],
  ["HL57 Stop says 'only step 3 counts' when every take was too sparse to judge, as if the learner never sang alone", FILE, "    if (t && !t.scored && t.sparse) return SPARSE_NONE;\n", "", NODE_TEST],
  ["HL58 a take too sparse to judge is not noted, so Stop cannot say why nothing was measured", FILE, "    if (r && r.why === \"sparse\") out.sparse += 1;\n", "", NODE_TEST]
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
  ["HLB11 Stop's summary takes its slips piece in the page's language into both halves: after the switch the cue ends '· 2 a la melodía'", FILE, "return say(H.summaryPair(this.state.tally));", "const p = H.summaryPair(this.state.tally);\n      return L(p[0], p[1].replace(\"onto the melody\", () => L(\"a la melodía\", \"onto the melody\")));", SPEC, "switch to English after Stop"],
  ["HLB12 the 50 ms-a-frame clock is back: at 5 frames a second the singer who keeps the line scores 0 of 8 ('short')", FILE, "const dt = p ? S.stepSec(p.t, q.t) : 0;", "const dt = p ? clamp(q.t - p.t, 0, 0.05) : 0;", SPEC, "5 frames a second, the singer who keeps the line"],
  ["HLB13 step 1's singing counter takes 50 ms a frame: at 5 frames a second 'just listen' needs 2.4 s of singing instead of 0.6 s", FILE, "st.early += S.frameSec(frame);", "st.early += Math.min(50, frame.dtMs || 16) / 1000;", SPEC, "sings while it should listen"],
  ["HLB14 the speaker's level ignores the frames' seconds: at 5 frames a second step 1 left after 1.2 s has no level, and the speaker's melody in step 3 reads 'joined the melody'", FILE, "return K.levelTrusted(frame) ? H.bleedFloor(this.state.bleedDb, this.state.bleedSec) : null;", "return K.levelTrusted(frame) ? H.bleedFloor(this.state.bleedDb) : null;", SPEC, "left after about a second"],
  ["HLB15 the swing rule is gone: at 5 frames a second a singer 50 cents sharp with a ±30-cent vibrato is counted in tune where the frames read it in the band", FILE, "return swings(take, ok) && (ok > 0 || !offOneSide(take, notes)) ? \"sparse\" : null;", "return null;", SPEC, "never counted in tune"],
  ["HLB16 a phrase too sparse to judge twice is not left: the lesson says 'we move on' and asks for phrase 1 again", FILE, "st.last && H.afterResult(st.idx, st.last.r.outcome, st.sparse) !== \"again\") this._nextPhrase();", "st.last && st.last.r.outcome === \"scored\") this._nextPhrase();", SPEC, "too few frames a second"],
  ["HLB17 takes too sparse to judge are not counted in a row: the lesson asks for the phrase again with no end", FILE, "st.sparse = r.why === \"sparse\" ? st.sparse + 1 : 0;", "st.sparse = 0;", SPEC, "too few frames a second"],
  ["HLB18 the cue ignores how many takes in a row were too sparse: it says 'sing it again' as the lesson moves on", FILE, "say(H.resultPair(st.last.r, st.sparse))", "say(H.resultPair(st.last.r, 0))", SPEC, "too few frames a second"],
  ["HLB19 the swing rule withholds a take sung sharp throughout: at 10 frames a second a singer 50 cents sharp with a vibrato is 'not heard', never told '↑'", FILE, "swings(take, ok) && (ok > 0 || !offOneSide(take, notes))", "swings(take, ok)", SPEC, "told it is sharp"],
  // The slip test leaves out notes a page stall kept from being read (CI run 50569910008); these two keep it red on a lesson that misses the slips
  ["HLB20 joining the melody is never told apart in the browser: every slip reads as off pitch", FILE, "if (a.melody >= CFG.minHold) return \"melody\";", "", SPEC, "joins the melody alone"],
  ["HLB21 the lesson stops listening after the fifth note: with no page stall the last three read 'not heard', CI's result without its cause", FILE, "if (k < 0 || dt <= 0) return k;", "if (k < 0 || k > 4 || dt <= 0) return k;", SPEC, "joins the melody alone"]
];
