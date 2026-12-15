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
/** passSummary's read, as written: a breath whose opening was judged (not autoGain, unsteady or slow). */
const MEASURED = '    return r.judgeable && r.reason !== "unsteady" && r.reason !== "slow";';
/** stepTo, as written: the wall time since the sample before, from the samples' own t (review RV58), and what of it counts. */
const STEP = "    const ms = 1000 * S.stepSec(rep.lastT, s.t);";
const PART = "    return { ms, part: alike ? ms : Math.min(ms, CFG.edgeMs), gap };";
const VOICED = "      rep.voicedMs += d.part;";
/** readingsIn, as written: a thin window takes the three readings nearest its anchor within CFG.stretchSec. */
const NEAR = "    const ok = near.length === n && near.every((f) => Math.abs(f.t - anchor) < CFG.stretchSec);";
const RUN = "      const run = w.frames.map((f) => progressOf(read, f));";
const UNSTEADY = "      unsteady: before === 0 || after === 0 || step === 0";

export const NODE = [
  ["VB1 a 50¢ jump at the I → A opening reads as smooth (the no-jump limit widened from 35¢ to 60¢)", FILE, "    blipOkCents: 35,", "    blipOkCents: 60,", NODE_TEST],
  ["VB2 an A pushed +7 to +9 dB over the I is not called louder (the allowance raised from 6 to 12 dB)", FILE, "    pushDb: 6,", "    pushDb: 12,", NODE_TEST],
  ["VB3 the opening is read from the level, so an I made louder reads as I → A", FILE, COORD, "    return finite(f.db) ? -f.db : null;", NODE_TEST],
  ["VB4 automatic gain is ignored and the level is judged through it", FILE, "    if (s.processed) rep.processed = true;\n", "", NODE_TEST],
  ["VB5 notes are not octave-folded: an I → A sung an octave up is off the note", FILE, "    return foldCents((midi - target) * 100);", "    return (midi - target) * 100;", NODE_TEST],
  ["VB6 Stop passes the whole self-rating object through, so the learner's 'same space' rating can be written", FILE, "    if (selfPatch && finite(selfPatch.effort)) out.effort = selfPatch.effort;", "    if (selfPatch) Object.assign(out, selfPatch);", NODE_TEST],
  ["VB7 a voice already on when the gate opens starts a breath (the piano's note or the head of the I lost)", FILE, "    if (rep.quietMs < CFG.quietMs) {", "    if (false) {", NODE_TEST],
  ["VB8 an F2 fall of 10 % is an opening, so I → E counts as I → A", FILE, "    f2OpenLog: 0.32,", "    f2OpenLog: 0.1,", NODE_TEST],
  ["VB9 the change is put at the first reading half way to A, so one stray formant reading moves it", FILE, "      if (run.length >= CFG.minReadings && S.median(run) >= 0.5) return crossing(read, r, k);", "      return crossing(read, r, k);", NODE_TEST],
  ["VB10 no fallback above 300 Hz: without formants the opening is never read", FILE, '    return endsOn(rep, "f2") || endsOn(rep, "bal");', '    return endsOn(rep, "f2");', NODE_TEST],
  ["VB11 the 12 dB reading window: the I under a pushed A is not read, and the push reads 'unread'", FILE, "    levelWindowDb: 20,", "    levelWindowDb: 12,", NODE_TEST],
  ["VB12 the A's own extra level is not allowed: +5 dB over the I is called pushing", FILE, "    pushDb: 6,", "    pushDb: 3,", NODE_TEST],
  ["VB13 a cough followed by silence ends as a breath and moves to the next note", FILE, '    if (rep.gapMs >= CFG.endGapMs) return rep.voicedMs >= CFG.minVoicedMs ? "end" : restart(rep);', '    if (rep.gapMs >= CFG.endGapMs) return "end";', NODE_TEST],
  ["VB14 the note band is ±80¢, so an I 60¢ flat is on the note", FILE, "    tolCents: 40,", "    tolCents: 80,", NODE_TEST],
  ["VB15 the opening cut back at an F2 fall of 22 %, so a Spanish /e/ in the low tail (1650 Hz) counts as an A", FILE, "    f2OpenLog: 0.32,", "    f2OpenLog: 0.25,", NODE_TEST],
  ["VB16 the balance is not corrected for a quieter A, so an I sung 8 dB softer reads as opening (above 300 Hz)", FILE, "    const quieter = Math.min(0, read.dbStep);", "    const quieter = 0;", NODE_TEST],
  ["VB17 under automatic gain the balance is judged, so an I that just fades above 300 Hz reads as a clean opening", FILE, '    return !!read && (read.key === "f2" || levelJudged);', "    return !!read;", NODE_TEST],
  ["VB18 a breath the balance could not judge under automatic gain counts as read, so Stop writes a measured zero", FILE, MEASURED, MEASURED.replace("r.judgeable", "!!r.measure"), NODE_TEST],
  ["VB19 an opening that could not be judged under automatic gain reads 'no opening to A', held against the learner", FILE, '    if (!f.judgeable) return "autoGain";\n', "", NODE_TEST],
  // A slow phone (review RV58): frames 0.12–0.25 s apart, often unevenly. Each row puts one old behaviour back.
  ["VB20 the sung time is the engine's dtMs again (capped at 50 ms a frame): at 5 frames a second a 3 s breath counts 0.75 s and is reset as a false start", FILE, VOICED, "      rep.voicedMs += Math.min(100, finite(s.dtMs) ? s.dtMs : 16);", NODE_TEST],
  ["VB21 a voiced sample is credited its whole step, the quiet before the onset included: a 0.75 s cough at 5 frames a second reads 0.8 s and is judged as a breath", FILE, VOICED, "      rep.voicedMs += d.ms;", NODE_TEST],
  ["VB22 the quiet before an onset is counted one frame at a time: one dropout frame 0.2 s long in a voice already on reads as 150 ms of quiet and starts a breath", FILE, "    rep.quietMs = voiced(s) ? 0 : rep.quietMs + d.part;", "    rep.quietMs = voiced(s) ? 0 : rep.quietMs + d.ms;", NODE_TEST],
  ["VB23 silence counts a quiet frame's step only up to 50 ms where the voice went: a 0.5 s break between the I and the A counts 0.25 s at 5 frames a second and is bridged into a clean opening", FILE, "    } else rep.gapMs += d.ms;", "    } else rep.gapMs += d.part;", NODE_TEST],
  ["VB24 the reading windows keep their 60 fps lengths: at 5 frames a second 400 ms holds two frames and a clean breath reads 'vowel not readable'", FILE, NEAR, "    const ok = false;", NODE_TEST],
  ["VB25 the 100 ms run that marks the change keeps its length: under 30 frames a second it holds two readings and a clean breath reads 'too short' or not at all", FILE, RUN, RUN.replace(".frames.map(", ".own.map("), NODE_TEST],
  ["VB26 pitch calls are made through a sparse vibrato: under 12.5 frames a second its aliased swing carries a 60¢ jump (±25¢) under the line, read clean", FILE, "    const m = wobble == null ? 0 : Math.SQRT2 * wobble;", "    const m = 0;", NODE_TEST],
  ["VB27 the vibrato's swing is allowed for at every frame rate: at 60 fps a ±25¢ vibrato's clean opening reads 'not judged'", FILE, "    const wobbleCents = step > CFG.sparseStepSec ? Math.round(wobbleOf(rep, at)) : null;", "    const wobbleCents = Math.round(wobbleOf(rep, at));", NODE_TEST],
  ["VB28 frames over 250 ms apart are judged: at 3 a second the windows stretch to a second and a breath read from a few frames counts", FILE, '    if (f.slow) return "slow";\n', "", NODE_TEST],
  ["VB29 a breath not judged (unsteady, slow) counts as read, so Stop writes a measured zero for it", FILE, MEASURED, "    return r.judgeable;", NODE_TEST],
  // Second review of the slow phone: uneven frames, a sag, an aliased vibrato, a voice that flickers at 60 fps
  ["VB30 a step where the voice came or went counts nothing (sung time only between two voiced frames): at 20–60 fps a breath whose pitch drops out now and then loses two steps a dropout and a 1.25 s one is reset as a cough", FILE, PART, "    return { ms, part: alike ? ms : 0, gap };", NODE_TEST],
  ["VB31 a thin window stretches only 0.8 s (enough for even frames at 4 a second): under uneven frames at 5–8 a second three readings often lie further apart, and a clean breath goes unread or unjudged", FILE, "    stretchSec: 1,", "    stretchSec: 0.8,", NODE_TEST],
  ["VB32 a window counts as thin only under three frames of any kind: at 8–12 a second a pitch dropout leaves three or four frames and two readings, and a clean breath reads 'too short'", FILE, "    const thin = own.length < n && all.filter(inside).length < 2 * n;", "    const thin = own.length < n && all.filter(inside).length < n;", NODE_TEST],
  ["VB33 a window too thin to fill inside a long enough breath reads 'too short', a measured miss: a clean 1.35 s breath at 5 frames a second is written down as one", FILE, '    return inside && lost.every((x) => x.thin) ? "few" : "short";', '    return "short";', NODE_TEST],
  ["VB34 a stretched pitch window is judged by its median alone: a 60¢ sag for 0.45 s after the opening, its frames diluted by the ones after it, reads clean at 4–8 frames a second", FILE, "    if (win.frames === win.own) return -1;", "    return -1;", NODE_TEST],
  ["VB35 a pitch window with no frame in its own seconds (a stall across it) is judged by the frames after the stall: a sag hidden by the stall reads clean", FILE, "    if (!win.own.length) return 0;\n", "", NODE_TEST],
  ["VB36 the change is put at the first reading past half way, up to a frame late: the window before it reaches into the glide and a 45¢ sag for 0.3 s reads clean at 4 frames a second", FILE, "    if (p0 == null || p0 >= 0.5 || 1000 * dt <= CFG.edgeMs) return r[k].t;", "    return r[k].t;", NODE_TEST],
  ["VB37 'on the note' is credited on the pitch's spread alone: a vibrato at the frame rate (5 Hz at 5 a second) is read at one phase, and an I 60¢ flat under it reads clean", FILE, "    return { m, credit: wobble == null ? 0 : Math.max(m, floor) };", "    return { m, credit: m };", NODE_TEST],
  ["VB38 the sparse line sits at 14 frames a second: at 14 a second every ±25¢ vibrato goes unjudged, though its windows hold four readings or more, as at 16–20", FILE, "    sparseStepSec: 0.08,", "    sparseStepSec: 0.07,", NODE_TEST],
  ["VB39 'on the note' is floored only under 5 frames a second: at 6 a second a 6 Hz vibrato, read at one phase over an I 60¢ flat, reads clean", FILE, "    aliasStepSec: 0.1,", "    aliasStepSec: 0.2,", NODE_TEST],
  ["VB40 the jump allows one vibrato swing, not two (each window's median may sit a swing off, the other way): a clean opening under ±40¢ reads 'pitch jump' at 5 frames a second", FILE, "    const step = Math.max(side(pl.blipCents, CFG.blipOkCents, 2 * m), pl.own.jump);", "    const step = Math.max(side(pl.blipCents, CFG.blipOkCents, m), pl.own.jump);", NODE_TEST],
  ["VB41 the swing is the pitch's median deviation, not √2 × it (a sine's): 30¢ off the note under a ±40¢ vibrato reads 'off the note' at 5–6 frames a second", FILE, "    const m = wobble == null ? 0 : Math.SQRT2 * wobble;", "    const m = wobble == null ? 0 : wobble;", NODE_TEST],
  ["VB42 the swing is the smaller of the I's and the A's deviation: a clean opening under ±40¢ reads 'pitch jump' at 5–6 frames a second", FILE, "    return 100 * Math.max(spreadOf(", "    return 100 * Math.min(spreadOf(", NODE_TEST],
  ["VB43 a doubtful 'on the note' before the change is read as off: the I 18¢ flat (the A on the note) reads 'off the note' at 4–8 frames a second", FILE, UNSTEADY, "      unsteady: after === 0 || step === 0", NODE_TEST],
  ["VB44 a doubtful 'on the note' after the change is read as off: the A 18¢ flat (the I on it) reads 'off the note' at 4–8 frames a second", FILE, UNSTEADY, "      unsteady: before === 0 || step === 0", NODE_TEST],
  ["VB45 a pitch call withheld takes the level's verdict with it: an A pushed +12 dB under a ±25¢ vibrato reads 'not judged', not 'louder'", FILE, '    if (f.unsteady) return f.pushed ? "pushed" : "unsteady";', '    if (f.unsteady) return "unsteady";', NODE_TEST],
  ["VB46 the quiet while the note sounds is not counted: a voice 0.1 s after the note ends reads 'early' at 4–16 frames a second", FILE, "    if (!rep.started) quietStep(rep, s, d);", "    if (!rep.started && voiced(s)) rep.quietMs = 0;", NODE_TEST],
  ["VB47 the sparse line sits at 10 frames a second (the review's): at 10–12 a second a window's 3–4 readings sit on one side of a 5–6 Hz vibrato, and a 40¢ jump under ±6¢ reads clean", FILE, "    sparseStepSec: 0.08,", "    sparseStepSec: 0.1,", NODE_TEST],
  ["VB48 'on the note' is floored at 25¢ inside the line up to 12.5 frames a second: a steady voice 20¢ sharp goes unjudged at 10–12 a second, where no vibrato sits at the frame rate", FILE, "    aliasStepSec: 0.1,", "    aliasStepSec: 0.08,", NODE_TEST],
  ["VB49 the swing is read from the median deviation: two frames a cycle (5 Hz at 10 a second) alternate above and below, an odd count of them deviates 0, and an I 60¢ flat under ±25¢ reads clean", FILE, "    return v.length < 2 ? 0 : (q(0.75) - q(0.25)) / 2;", "    return v.length < 2 ? 0 : S.median(list.map((x) => Math.abs(x - S.median(list))));", NODE_TEST],
  ["VB50 a thin run the breath ended before is passed over: the change is never found and an A held 0.3 s reads 'too short' at 5 frames a second, a measured miss", FILE, "      if (w.thin && run.length < CFG.minReadings) return NaN;\n", "", NODE_TEST],
  ["VB51 a pitch window is inside the breath only when its whole 300 ms is: at 4–6 frames a second an A held 0.4 s after the change reads 'too short', where 60 fps fills it with three readings", FILE, "const reach = (CFG.minReadings - 1) / 60;", "const reach = CFG.pitchWinSec;", NODE_TEST],
  ["VB52 a tail stretched back into the glide decides: its three readings sit under the line and an A held 0.3 s reads 'didn't open', though its own frames opened", FILE, "    return out.judgeable && !out.found && read.sepOwn != null && openEnough(Object.assign({}, read, { sep: read.sepOwn }));", "    return false;", NODE_TEST],
  ["VB53 a window stretches to readings any distance away: frames 1.2 s after a stall, the A drifted 60¢ flat, read 'off the note'", FILE, "    const ok = near.length === n && near.every((f) => Math.abs(f.t - anchor) < CFG.stretchSec);", "    const ok = near.length === n;", NODE_TEST],
  ["VB54 the I's wobble is read up to the skip alone: a change found late takes glide frames into the spread of a steady voice", FILE, "at - CFG.skipSec - S.FRAME_MAX_SEC)", "at - CFG.skipSec)", NODE_TEST],
  ["VB55 the crossing is interpolated at every rate: at 20–60 frames a second the change no longer falls on a frame, as before the slow-phone work", FILE, "    if (p0 == null || p0 >= 0.5 || 1000 * dt <= CFG.edgeMs) return r[k].t;", "    if (p0 == null || p0 >= 0.5) return r[k].t;", NODE_TEST],
  ["VB56 the jump's own-frame calls are dropped: a sag 40¢ from the I that the stretched median hides reads clean under 10 frames a second", FILE, "      jump: Math.max(ownCall(w.after, mb, CFG.blipOkCents, 2 * m), ownCall(w.before, ma, CFG.blipOkCents, 2 * m))", "      jump: -1", NODE_TEST],
  ["VB57 the jump's own-frame call after the change is dropped: the A 40¢ over an I on the note reads clean", FILE, "      jump: Math.max(ownCall(w.after, mb, CFG.blipOkCents, 2 * m), ownCall(w.before, ma, CFG.blipOkCents, 2 * m))", "      jump: ownCall(w.before, ma, CFG.blipOkCents, 2 * m)", NODE_TEST],
  ["VB58 the jump's own-frame call before the change is dropped: the I 40¢ over the note just before the glide reads clean", FILE, "      jump: Math.max(ownCall(w.after, mb, CFG.blipOkCents, 2 * m), ownCall(w.before, ma, CFG.blipOkCents, 2 * m))", "      jump: ownCall(w.after, mb, CFG.blipOkCents, 2 * m)", NODE_TEST],
  ["VB59 the I's own-frame call is dropped: the I 45¢ flat just before the glide, hidden by the stretched median, reads clean", FILE, "      before: ownCall(w.before, rep.midi, CFG.tolCents, m),", "      before: -1,", NODE_TEST],
  ["VB60 the A's own-frame call is dropped: the A 45¢ flat after an I 15¢ flat, hidden by the stretched median, reads clean", FILE, "      after: ownCall(w.after, rep.midi, CFG.tolCents, m),", "      after: -1,", NODE_TEST],
  ["VB61 the level reads only its own window: after a 0.7 s stall an A pushed +12 dB is read nowhere, 'unsteady'", FILE, "      level: readingsIn(rep.frames, post, from(CFG.levelWinSec), b, 1).frames", "      level: post.filter(from(CFG.levelWinSec))", NODE_TEST],
  ["VB62 an onset that ends a stall is trusted: the stall swallowed the I, the glide is read as the I, 'didn't open' at every rate", FILE, "    rep.blind = d.gap > CFG.blindSec;", "    rep.blind = false;", NODE_TEST],
  ["VB63 a blind start from 0.3 s: an uneven clock's long step at the onset leaves a clean breath unjudged", FILE, "    blindSec: 0.6,", "    blindSec: 0.3,", NODE_TEST],
  ["VB64 a blind start from 1 s: an I of 0.8 s swallowed by a 0.9 s stall reads 'didn't open'", FILE, "    blindSec: 0.6,", "    blindSec: 1.0,", NODE_TEST],
  ["VB65 an end too thin to fill reads 'unread', whose words blame a narrow-band mic or a quiet voice, after a 1 s stall", FILE, "    if (!read) return thinEnd(rep);", "    if (!read) return false;", NODE_TEST],
  ["VB66 a stretched I's own frames never decide: an I of 0.8 s and a stall near its end read 'didn't open'", FILE, "    const viOwn = ownMedian(ends.head, key);", "    const viOwn = null;", NODE_TEST],
  ["VB67 the stall before an onset is measured capped at a frame (0.25 s): no onset is ever blind", FILE, "    const gap = rep.lastT == null ? 0 : s.t - rep.lastT;", "    const gap = ms / 1000;", NODE_TEST],
  ["VB68 a voice last heard before a stall is trusted to have ended: the A swallowed, the glide read as the A, 'didn't open'", FILE, "    return !!next && next.t - rep.lastVoiced > CFG.blindSec;", "    return false;", NODE_TEST],
  ["VB69 every stall over 0.6 s inside a breath reads as its end: a stall inside the I with a dropout after it leaves a clean breath unjudged", FILE, "    const next = rep.frames.find((f) => f.t > rep.lastVoiced);\n    return !!next && next.t - rep.lastVoiced > CFG.blindSec;", "    return rep.frames.some((f, i) => i > 0 && f.t - rep.frames[i - 1].t > CFG.blindSec);", NODE_TEST],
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
  ["VBB15 a breath not judged under automatic gain reads 'vowel not readable' in its row, as if the mic could not hear it", FILE, `    if (r.reason === "autoGain") return L("no legible (volumen automático)", "not readable (automatic volume)");\n`, "", SPEC, "two octaves up"],
  ["VBB16 every count of a breath is capped at 50 ms a frame, as the engine's dtMs (RV58): at 5 frames a second the 2.9 s breath is 0.7 s, reset, and never read", FILE, STEP, "    const ms = Math.min(50, 1000 * S.stepSec(rep.lastT, s.t));", SPEC, "a clean I → A is heard whole"],
  ["VBB17 the reading windows keep their 60 fps lengths, so at 5 frames a second the real detector's clean breaths are not read", FILE, NEAR, "    const ok = false;", SPEC, "a clean I → A is heard whole"],
  ["VBB18 the opening is read from the level, so at 5 frames a second an I made louder is credited (the wrong-singer control)", FILE, COORD, "    return finite(f.db) ? -f.db : null;", SPEC, "credits no wrong singer"],
  ["VBB19 the 100 ms run that marks the change keeps its own seconds: on uneven frames at 8 a second it holds one reading or none, and the real detector's clean breaths are never timed", FILE, RUN, RUN.replace(".frames.map(", ".own.map("), SPEC, "uneven frames \\(.*a clean I → A counts"],
  ["VBB21 a pass the device could not judge reads like the vowel's fault: at 5 frames a second a singer 20¢ sharp is told the opening could not be read", FILE, "    if (!p.read && deviceOnly(p.reps))", "    if (!p.read && false)", SPEC, "a singer 20¢ sharp"],
  ["VBB22 the summary after Stop blames the vowel for a pass the device could not judge", FILE, "    if (!t.read && t.sung && deviceOnly(st.passes.flatMap((p) => p.reps || [])))", "    if (false)", SPEC, "a singer 20¢ sharp"],
  ["VBB23 the breaths not judged go unnamed: at 5 frames a second a pass with one of three not judged reads '2 de 3 aperturas limpias' alone, as if the third were sung and missed", FILE, "    const es = open ? ` (${open} sin juzgar)` : \"\";", "    const es = \"\";", SPEC, "a breath not judged is named"],
  ["VBB24 the summary after Stop leaves the breaths not judged unnamed: '2 de 3 aperturas de I a A limpias' alone, as if the third were missed", FILE, "aperturas de I a A limpias${open ? ` (${open} sin juzgar)` : \"\"} (aprox.)", "aperturas de I a A limpias (aprox.)", SPEC, "a breath not judged is named"],
  ["VBB20 where frames are sparse the level step is withheld with the pitch calls, so on uneven frames at 8 a second the A pushed 12 dB reads clean (the wrong-singer control)", FILE, "      pushed: levelJudged && pl.stepDb != null && pl.stepDb > CFG.pushDb,", "      pushed: levelJudged && pl.wobbleCents == null && pl.stepDb != null && pl.stepDb > CFG.pushDb,", SPEC, "12 dB louder is 'pushed'"]
];
