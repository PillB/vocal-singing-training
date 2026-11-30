/**
 * Mutants for js/modes/class-scale.js (the class-2 lessons, docs/65). Each row plants
 * one plausible defect; qa/mutate.mjs runs the named test against it and the
 * set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern] → set "lessonsui"
 */
const FILE = "js/modes/class-scale.js";
const NODE_TEST = "tests/node/class-scale.test.mjs";
const SPEC = "tests/class-scale.spec.js";

/** findOpening's body, as written (the high/low balance finds the opening). */
const OPEN_BY_BALANCE = `    const v = voicedNear(frames, target, CFG.windowCents).filter((f) => finite(f.tilt));
    if (v.length < 6) return null;
    const head = v.filter((f) => f.t < v[0].t + 0.15);
    if (head.length < 3) return null;
    const need = S.median(head.map((f) => f.tilt)) + CFG.openDb;
    for (let k = head.length; k < v.length; k++) {
      if (v[k].tilt < need) continue;
      const run = v.filter((f) => f.t >= v[k].t && f.t < v[k].t + 0.1);
      if (run.length >= 3 && S.median(run.map((f) => f.tilt)) >= need) return v[k].t;`;

export const NODE = [
  ["CSC1 a 50¢ jump at the M → A opening reads as smooth (the no-jump limit widened from 35¢ to 60¢)", FILE, "    blipOkCents: 35,", "    blipOkCents: 60,", NODE_TEST],
  ["CSC2 the opening is found from the level, so a louder hum reads as M → A and a quiet opening is missed", FILE, OPEN_BY_BALANCE, OPEN_BY_BALANCE.replace(/tilt/g, "db"), NODE_TEST],
  ["CSC3 the pitch's own level rise is not allowed for: a natural +8 dB top reads as louder", FILE, "louder: rise - allowance > CFG.loudDb", "louder: rise > CFG.loudDb", NODE_TEST],
  ["CSC4 Stop passes the whole self-rating object through, so the learner's scale ratings can be written", FILE, "    if (selfPatch && finite(selfPatch.effort)) out.effort = selfPatch.effort;", "    if (selfPatch) Object.assign(out, selfPatch);", NODE_TEST],
  ["CSC5 notes are not octave-folded: the scale sung an octave up lands nothing", FILE, "    return foldCents((midi - target) * 100);", "    return (midi - target) * 100;", NODE_TEST],
  ["CSC6 a 120 ms hold lands a note, so a passing scoop counts", FILE, "    holdMs: 250,", "    holdMs: 120,", NODE_TEST],
  ["CSC7 the in-tune band is ±120¢, so a minor third passes for the major third", FILE, "    tolCents: 40,", "    tolCents: 120,", NODE_TEST],
  ["CSC8 automatic gain is ignored and the level is compared through it", FILE, "    if (s.processed) solo.levelOk = false;\n", "", NODE_TEST],
  ["CSC9 the up/down hint tells a learner already on another note to bend this one", FILE, " || Math.abs(g.cents) > CFG.windowCents) return null;", ") return null;", NODE_TEST]
];

export const BROWSER = [
  ["CSCB1 the gate opens while the starting note still rings, so the speaker lands note 1 for a silent learner", FILE, '    st.soloListening = ps === "wait" || ps === "playing" || K.refSounding();', '    st.soloListening = ps === "wait";', SPEC, "bleed"],
  ["CSCB2 Stop writes the learner's own 'even hum' rating from the microphone's level verdict", FILE, "      const patches = X.stopPatches(st.variant, st.passes, K.selfRatePatch(st));", "      const patches = Object.assign(X.stopPatches(st.variant, st.passes, K.selfRatePatch(st)), st.lastPass && st.lastPass.level ? { evenHum: st.lastPass.level.louder ? 2 : 4 } : {});", SPEC, "four steps advance"],
  ["CSCB3 the Listen step moves on before its demo has played", FILE, '      K.bleedFeed(st, frame);\n      const ps = soundState(st);\n      if (ps === "done") return "next";', '      K.bleedFeed(st, frame);\n      const ps = soundState(st);\n      if (ps !== "playing") return "next";', SPEC, "four steps advance"]
];
