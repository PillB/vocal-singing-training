/**
 * Mutants for js/modes/vowel-bridge.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/vowel-bridge.js";
const NODE_TEST = "tests/node/class-vowel-bridge.test.mjs";
const SPEC = "tests/class-vowel-bridge.spec.js";

/** coordOf's body, as written: the vowel is read from F2 or the high/low balance, never the level. */
const COORD = `    if (key === "f2") return f.f2 > 0 ? Math.log(f.f2) : null;
    return finite(f.bal) ? f.bal : null;`;
/** The Listen step's frame, as written: it moves on only once its demo is done. */
const DEMO_NEXT = `      K.bleedFeed(st, frame);
      const ps = soundState(st);
      if (ps === "done") return "next";`;
const ALONG_RESET = `    if (ev === "end" || ev === "reset") st.along = X.newRep(st.along.midi, true);`;

export const NODE = [
  ["VB1 a 50¢ jump at the I → A opening reads as smooth (the no-jump limit widened from 35¢ to 60¢)", FILE, "    blipOkCents: 35,", "    blipOkCents: 60,", NODE_TEST],
  ["VB2 an A pushed +7 to +9 dB over the I is not called louder (the allowance raised from 6 to 12 dB)", FILE, "    pushDb: 6,", "    pushDb: 12,", NODE_TEST],
  ["VB3 the opening is read from the level, so an I made louder reads as I → A", FILE, COORD, "    return finite(f.db) ? -f.db : null;", NODE_TEST],
  ["VB4 automatic gain is ignored and the level is judged through it", FILE, "    if (s.processed) rep.processed = true;\n", "", NODE_TEST],
  ["VB5 notes are not octave-folded: an I → A sung an octave up is off the note", FILE, "    return foldCents((midi - target) * 100);", "    return (midi - target) * 100;", NODE_TEST],
  ["VB6 Stop passes the whole self-rating object through, so the learner's 'same space' rating can be written", FILE, "    if (selfPatch && finite(selfPatch.effort)) out.effort = selfPatch.effort;", "    if (selfPatch) Object.assign(out, selfPatch);", NODE_TEST],
  ["VB7 a voice already on when the gate opens starts a breath (the piano's note or the head of the I lost)", FILE, "    if (rep.quietMs < CFG.quietMs) {", "    if (false) {", NODE_TEST],
  ["VB8 an F2 fall of 10 % is an opening, so I → E counts as I → A", FILE, "    f2OpenLog: 0.32,", "    f2OpenLog: 0.1,", NODE_TEST],
  ["VB9 the change is put at the first reading half way to A, so one stray formant reading moves it", FILE, "      if (run.length >= CFG.minReadings && S.median(run) >= 0.5) return r[k].t;", "      return r[k].t;", NODE_TEST],
  ["VB10 no fallback above 300 Hz: without formants the opening is never read", FILE, '    return endsOn(rep, "f2") || endsOn(rep, "bal");', '    return endsOn(rep, "f2");', NODE_TEST],
  ["VB11 the 12 dB reading window: the I under a pushed A is not read, and the push reads 'unread'", FILE, "    levelWindowDb: 20,", "    levelWindowDb: 12,", NODE_TEST],
  ["VB12 the A's own extra level is not allowed: +5 dB over the I is called pushing", FILE, "    pushDb: 6,", "    pushDb: 3,", NODE_TEST],
  ["VB13 a cough followed by silence ends as a breath and moves to the next note", FILE, '    if (rep.gapMs >= CFG.endGapMs) return rep.voicedMs >= CFG.minVoicedMs ? "end" : restart(rep);', '    if (rep.gapMs >= CFG.endGapMs) return "end";', NODE_TEST],
  ["VB14 the note band is ±80¢, so an I 60¢ flat is on the note", FILE, "    tolCents: 40,", "    tolCents: 80,", NODE_TEST],
  ["VB15 the opening cut back at an F2 fall of 22 %, so a Spanish /e/ in the low tail (1650 Hz) counts as an A", FILE, "    f2OpenLog: 0.32,", "    f2OpenLog: 0.25,", NODE_TEST],
  ["VB16 the balance is not corrected for a quieter A, so an I sung 8 dB softer reads as opening (above 300 Hz)", FILE, "    const quieter = Math.min(0, read.dbStep);", "    const quieter = 0;", NODE_TEST],
  ["VB17 under automatic gain the balance is judged, so an I that just fades above 300 Hz reads as a clean opening", FILE, '    return !!read && (read.key === "f2" || levelJudged);', "    return !!read;", NODE_TEST],
  ["VB18 a breath the balance could not judge under automatic gain counts as read, so Stop writes a measured zero", FILE, '      read: count(reps, "judgeable"),', '      read: count(reps, "measure"),', NODE_TEST],
  ["VB19 an opening that could not be judged under automatic gain reads 'no opening to A', held against the learner", FILE, '    if (!f.judgeable) return "autoGain";\n', "", NODE_TEST]
];

export const BROWSER = [
  ["VBB1 the gate opens while each note still rings, so the speaker's note is read as a breath of a silent learner", FILE, '    st.soloListening = ps === "wait" || ps === "playing" || K.refSounding();', '    st.soloListening = ps === "wait";', SPEC, "bleed"],
  ["VBB2 Stop writes the learner's own 'same space' rating from the clean count", FILE, "      const patches = X.stopPatches(st.passes, K.selfRatePatch(st));", "      const patches = Object.assign(X.stopPatches(st.passes, K.selfRatePatch(st)), st.lastPass ? { sameSpace: st.lastPass.clean >= 2 ? 4 : 2 } : {});", SPEC, "four steps advance"],
  ["VBB3 the Listen step moves on before its demo has played", FILE, DEMO_NEXT, DEMO_NEXT.replace('if (ps === "done")', 'if (ps !== "playing")'), SPEC, "four steps advance"],
  ["VBB4 the breaths sung with the guide (step 2) are measured and counted", FILE, ALONG_RESET, `    if (ev === "end") st.passes.push(X.passSummary({ seq: [st.along.midi], reps: [X.repFacts(st.along, 0)] }));\n${ALONG_RESET}`, SPEC, "four steps advance"],
  ["VBB5 a result row's note name is written once, so it keeps the first name it showed: after an octave change in step 3 the breath sung on Re4 is named Re3 (a language switch is now covered by the recorded name pairs, VBB12)", FILE, "        if (name && name.textContent !== n) name.textContent = n;", '        if (name && name.textContent === "—") name.textContent = n;', SPEC, "demo cut short"],
  ["VBB6 the browser's automatic gain is not passed to the breath, so a level it evened out is judged ('pushed')", FILE, "    s.processed = !K.levelTrusted(frame);", "    s.processed = false;", SPEC, "automatic gain on"],
  ["VBB7 Stop during step 3 drops the pass under way, so the breaths already read are never written", FILE, "      if (st.stage === 2) finishPass(this);\n", "", SPEC, "automatic gain on"],
  ["VBB8 a demo cut short is not kept as cut: once its time is up the lesson moves on as if it had been heard (the kit keeps a cut plan cut)", "js/modes/class-kit.js", '    if (plan.cut) return "cut";\n', "", SPEC, "demo cut short"],
  ["VBB9 an octave change in step 3 moves the next note without sounding it again (the old octave's note rings)", FILE, "    pass.rep.midi = seq[Math.min(pass.idx, seq.length - 1)];\n    solo.replay.call(mode);", "    pass.rep.midi = seq[Math.min(pass.idx, seq.length - 1)];", SPEC, "demo cut short"],
  ["VBB10 all three result rows show while singing on your own, squeezing the pitch picture on a landscape phone", FILE, "      const only = st.stage === 2 && !st.stopped ? reps.length - 1 : -1;", "      const only = -1;", SPEC, "landscape-740"],
  ["VBB11 the picture keeps reading 'Listen · C3' over a demo that was cut (the cue line may be scrolled away)", FILE, '    if (ps === "cut") return [L("Se cortó: toca ▶ Escuchar otra vez", "Cut off: tap ▶ Listen again"), L("Se cortó", "Cut off")];', "", SPEC, "demo cut short"],
  ["VBB12 note names are written outside L() (the page's language, no pair recorded), so a language switch after Stop leaves Do3 in the English rows", FILE, "    return L(...namePair(midi));", "    return namePair(midi)[MK.isEs() ? 0 : 1];", SPEC, "language switch after Stop"],
  ["VBB13 a pass none of whose openings could be judged is summed up as '0 of 3 clean openings'", FILE, `    if (!p.read) return L("Se te oyó, pero la apertura de la vocal no se pudo leer: abajo dice por qué.", "You were heard, but the vowel's opening could not be read: the reason is below.");\n`, "", SPEC, "two octaves up"],
  ["VBB14 Stop sums up a take none of whose openings could be judged as one where step 3 was never sung", FILE, `    if (!t.read && t.sung) return L("Se te oyó, pero la apertura de la vocal no se pudo leer", "You were heard, but the vowel's opening could not be read");\n`, "", SPEC, "two octaves up"],
  ["VBB15 a breath not judged under automatic gain reads 'vowel not readable' in its row, as if the mic could not hear it", FILE, `    if (r.reason === "autoGain") return L("no legible (volumen automático)", "not readable (automatic volume)");\n`, "", SPEC, "two octaves up"]
];
