// The class lessons' own two events, as the kit raises them (js/modes/class-kit.js, docs/65): lesson_start once,
// when the take goes live on its first microphone frame; lesson_complete once per take, at the first moment the
// take has reached step 4 (how was it?) while live and the effort question has an answer, whether the answer is a
// tap on the lesson's chips (sent at the tap, not held for Stop) or the rating form's when the take is saved after
// Stop (formRated, called by js/app.js completeExercise). Each carries the exercise id and nothing else.
//
// The kit runs here on a stand-in panel, so every rule is checked without a browser, with the wrong behaviour
// beside the right one: a step 4 reached is not a finish, a ticked box is not an answer, a tap after Stop or a save
// for another exercise is not this take's, and a second answer is not a second finish. What only the page can show
// (the id js/app.js passes, the wire, the analytics switch) is tests/class-lesson-events.spec.js.
// Mutants: qa/mutants/lesson-events.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const KIT = readFileSync(new URL("../../js/modes/class-kit.js", import.meta.url), "utf8");

/**
 * A fresh kit and one lesson panel on it, as a mode builds it: three steps, the kit's rating bound, the lesson's
 * controller on the take's state (the modes keep it as st.lesson, which selfRatePatch stops).
 * @param {string|null} exerciseId what js/app.js passed to the mount (null: the idle preview)
 */
function panel(exerciseId = "s29-m-scale") {
  const events = [];
  const win = {
    VTPracticeModeKit: { L: (es) => es, isEs: () => true },
    VTAnalytics: { track: (name, props) => events.push([name, JSON.parse(JSON.stringify(props))]) }
  };
  runInNewContext(KIT, { window: win, Math, console, performance, document: {} });
  const K = win.VTClassKit;
  const on = {};
  const box = { disabled: false, hidden: true, addEventListener: (t, f) => (on[t] = f), querySelectorAll: () => [], querySelector: () => null };
  const hud = {
    querySelector: (sel) => (sel === "[data-cls-rate]" ? box : null),
    querySelectorAll: () => [],
    classList: { add() {}, toggle() {} },
    addEventListener() {}
  };
  const mode = { state: {}, hud, $: () => null, exerciseId };
  const api = K.lesson(mode, [{}, {}, {}]);
  mode.state.lesson = api;
  K.bindSelfAssess(mode);
  const target = (sel, hit) => ({ closest: (s) => (s === sel ? hit : null) });
  return {
    K,
    mode,
    api,
    box,
    events,
    /** A tap on effort chip `v`. */
    tap: (v) => on.click({ target: target("[data-cls-effort]", { dataset: { clsEffort: String(v) } }) }),
    /** A tick in the pain or hoarse box. */
    tick: (flag) => on.change({ target: target("[data-cls-flag]", { dataset: { clsFlag: flag }, checked: true }) }),
    /** Stop, as every lesson mode does it: stopped first, then the kit's patch (which stops the steps). */
    stop: () => {
      mode.state.stopped = true;
      // As a plain object of this realm (deepStrictEqual compares prototypes)
      return JSON.parse(JSON.stringify(K.selfRatePatch(mode.state)));
    }
  };
}

const start = (id = "s29-m-scale") => ["lesson_start", { exerciseId: id }];
const done = (id = "s29-m-scale") => ["lesson_complete", { exerciseId: id }];

test("a tap in step 4 finishes the take at once and once; reaching step 4, a tap before it, or a ticked box does not", () => {
  const p = panel();
  // The panel is mounted at Start, before the microphone answers: nothing yet, a tap included
  p.tap(5);
  assert.deepEqual(p.events, [], "the mount or a tap before the take went live counted");
  p.api.start();
  p.api.start();
  p.api.frame({}, 0);
  p.api.frame({}, 50);
  assert.deepEqual(p.events, [start()], "lesson_start is the take going live, once, and not every frame");
  p.tap(3);
  assert.deepEqual(p.events, [start()], "a tap that reached the hidden chips in step 1 finished the lesson");
  p.api.go(3);
  assert.deepEqual(p.events, [start()], "reaching step 4 counted as finishing it, with the question unanswered");
  p.tick("pain");
  p.tick("hoarse");
  assert.deepEqual(p.events, [start()], "a ticked box finished the lesson: the boxes are optional, the effort answer is what it waits for");
  p.tap(7);
  // At the tap, before Stop: a learner who answers and then leaves did finish
  assert.deepEqual(p.events, [start(), done()], "the answer in step 4 did not finish the lesson at the tap");
  p.tap(4);
  p.api.go(2);
  p.api.go(3);
  p.tap(2);
  assert.deepEqual(p.stop(), { effort: 2 }, "control: the last answer is the one Stop carries to the rating form");
  // The take saved with that answer carried to the form (js/app.js completeExercise)
  p.K.formRated(p.mode, "s29-m-scale", 2);
  assert.deepEqual(p.events, [start(), done()], "a changed answer, another pass, Stop or the save sent lesson_complete again");
  // Only the id: the answer stays on the device
  assert.deepEqual(Object.keys(p.events[1][1]), ["exerciseId"]);
});

test("after Stop a tap is no answer; the rating form's answer at save is, once, and only for this exercise", () => {
  const p = panel();
  p.api.start();
  p.api.go(3);
  assert.deepEqual(p.stop(), {}, "control: nothing was answered");
  p.tap(5);
  // Two guards: the chips go quiet at Stop, and the tap's own check that the take is not stopped
  p.box.disabled = false;
  p.tap(6);
  assert.deepEqual(p.events, [start()], "a tap that reached the chips after Stop finished the lesson");
  p.K.formRated(p.mode, "s30-m-to-ma", 5);
  assert.deepEqual(p.events, [start()], "a save for another exercise finished this panel's lesson");
  p.K.formRated(p.mode, "s29-m-scale", null);
  p.K.formRated(p.mode, "s29-m-scale", NaN);
  assert.deepEqual(p.events, [start()], "an unanswered form finished the lesson");
  // "nada de esfuerzo" is an answer
  p.K.formRated(p.mode, "s29-m-scale", 0);
  p.K.formRated(p.mode, "s29-m-scale", 6);
  assert.deepEqual(p.events, [start(), done()], "the form's answer did not finish the lesson once");
});

test("a take that did not reach step 4 while live is no finish, whatever the form says", () => {
  const p = panel();
  p.api.start();
  p.api.go(2);
  p.stop();
  p.K.formRated(p.mode, "s29-m-scale", 5);
  assert.deepEqual(p.events, [start()], "a take stopped in step 3 finished by the form's answer");
  // A mode's late move to step 4 after Stop (a timer, a result button) is no reaching it
  p.api.go(3);
  p.K.formRated(p.mode, "s29-m-scale", 5);
  assert.deepEqual(p.events, [start()], "a step 4 reached after Stop counted");
  // Control: the same answer for a take that reached step 4 and stopped there finishes it
  const q = panel("s30-m-to-ma");
  q.api.start();
  q.api.go(3);
  q.stop();
  q.K.formRated(q.mode, "s30-m-to-ma", 5);
  assert.deepEqual(q.events, [start("s30-m-to-ma"), done("s30-m-to-ma")]);
});

test("a panel with no exercise id (the idle preview) or a mode with no step 4 sends nothing", () => {
  const p = panel(null);
  p.api.start();
  p.api.go(3);
  p.tap(5);
  p.K.formRated(p.mode, "s29-m-scale", 5);
  assert.deepEqual(p.events, [], "a panel mounted without an id sent a guess");
  // The class's song-line take (s36) has the effort question in its form but not the kit's four steps
  const q = panel();
  const song = { state: {}, exerciseId: "s36-song-line-apply" };
  q.K.formRated(song, "s36-song-line-apply", 5);
  q.K.formRated(null, "s29-m-scale", 5);
  q.K.formRated({}, "s29-m-scale", 5);
  assert.deepEqual(q.events, [], "a save with no kit lesson behind it sent lesson_complete");
});
