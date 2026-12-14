/**
 * Mutants for the class lessons' own two analytics events, lesson_start and lesson_complete (js/modes/class-kit.js,
 * js/app.js, js/analytics.js, workers/entitlements/src/events.js; docs/65). Each row plants one plausible defect;
 * qa/mutate.mjs runs the named test against it and the set fails if the test stays green.
 *
 * NODE rows:    [name, file, from, to, nodeTestFile, also?]          → set "lessons"
 * BROWSER rows: [name, file, from, to, specFile, grepPattern, also?] → set "lessonevents", a CI job of its own
 *
 * `also` is a list of further { file, from, to } edits made with the row's own (qa/mutate.mjs mutantEdits): a
 * defect made in two places, such as a finish moved from the tap to Stop.
 */
const WIRE = "tests/node/analytics-wire.test.mjs";
const WORKER_EVENTS = "workers/entitlements/test/events.test.mjs";
const KIT_EVENTS = "tests/node/lesson-events.test.mjs";
const SPEC = "tests/class-lesson-events.spec.js";
const KIT = "js/modes/class-kit.js";

// The finish moved from the tap on an effort chip to Stop: the answer is still the take's, but a learner who
// answers and leaves without Stop is never counted, and the moment docs/65 names is lost
const TAP_CALL = "      // The tap finishes the lesson now, not at Stop: one who answers and leaves did finish\n      if (!st.stopped) reportComplete(mode, st.selfRate.effort);\n";
const AT_STOP = [{ file: KIT, from: "      stop() {\n        st.stopped = true;", to: "      stop() {\n        reportComplete(mode, st.selfRate && st.selfRate.effort);\n        st.stopped = true;" }];
// A ticked pain or hoarse box taken for the answer the finish waits for
const BOX = "      st.selfRate.flags[c.dataset.clsFlag] = !!c.checked;\n      paint();";
const BOX_FINISHES = "      st.selfRate.flags[c.dataset.clsFlag] = !!c.checked;\n      paint();\n      if (c.checked) reportComplete(mode, 0);";
const GUARD = "    if (st.lessonDone || !st.clsRated || !finite(effort) || !id) return;";

export const NODE = [
  // The wire and the worker keep the exercise id alone
  ["LE1 the browser drops its id rule for lesson events, so a number or a contour in the id's slot leaves", "js/analytics.js", "  const WIRE_ID_ONLY = new Map([\n    [\"lesson_complete\", \"exerciseId\"],\n    [\"lesson_start\", \"exerciseId\"]\n  ]);", "  const WIRE_ID_ONLY = new Map([]);", WIRE],
  ["LE2 the browser's id rule takes any id-like string, so a dotted pitch contour leaves as the lesson's id", "js/analytics.js", "  const WIRE_EXERCISE_ID = /^[a-z]+[0-9]+(?:-[a-z0-9]+)+$/;", "  const WIRE_EXERCISE_ID = /^[A-Za-z0-9_.:-]{0,64}$/;", WIRE],
  ["LE3 the worker drops its id rule for lesson events, so a number or a contour in the id's slot is kept", "workers/entitlements/src/events.js", "  const props = sanitizeProps(listedProps(name, idOnlyProps(name, raw.props)));", "  const props = sanitizeProps(listedProps(name, raw.props));", WORKER_EVENTS],
  ["LE4 a lesson event whose id slot holds no id keeps all its props at the worker: the effort, a number, a contour", "workers/entitlements/src/events.js", "  return typeof value === \"string\" && EXERCISE_ID_RE.test(value) ? { [key]: value } : {};", "  return typeof value === \"string\" && EXERCISE_ID_RE.test(value) ? { [key]: value } : raw;", WORKER_EVENTS],
  ["LE5 the worker does not know lesson_start, so every lesson's start is dropped on arrival", "workers/entitlements/src/events.js", "  \"lesson_complete\",\n  \"lesson_start\",\n  \"loop_cards_open\",", "  \"lesson_complete\",\n  \"loop_cards_open\",", WIRE],
  ["LE6 the browser drops lesson_complete before it leaves, so no lesson is ever counted finished", "js/analytics.js", "\"layout_time\", \"lesson_complete\", \"lesson_start\", \"loop_cards_open\"", "\"layout_time\", \"lesson_start\", \"loop_cards_open\"", WIRE],
  ["LE7 the worker's id shape takes capitals and dots, so a contour is kept as a lesson's id", "workers/entitlements/src/events.js", "export const EXERCISE_ID_RE = /^[a-z]+[0-9]+(?:-[a-z0-9]+)+$/;", "export const EXERCISE_ID_RE = /^[A-Za-z0-9_.:-]+$/;", WORKER_EVENTS],
  // The kit raises them once, at the moments docs/65's state machine names
  ["LE8 no once-only mark: a changed answer, another pass or a second save each send lesson_complete again", KIT, GUARD, "    if (!st.clsRated || !finite(effort) || !id) return;", KIT_EVENTS],
  ["LE9 lesson_complete is sent on reaching step 4, answered or not", KIT, "    if (nx && nx.enter) inStep(mode, () => nx.enter.call(mode));\n  }", "    if (nx && nx.enter) inStep(mode, () => nx.enter.call(mode));\n    if (st.stage === 3) track(\"lesson_complete\", { exerciseId: lessonId(mode) });\n  }", KIT_EVENTS],
  ["LE10 step 4 is not required: a tap on the hidden chips in step 1, or a form answer for a take stopped in step 3, finishes the lesson", KIT, GUARD, "    if (st.lessonDone || !finite(effort) || !id) return;", KIT_EVENTS],
  ["LE11 lesson_start is sent on every live frame, not once when the take goes live", KIT, "        if (!st.live || st.stopped) return;\n        watchLang(mode);", "        if (!st.live || st.stopped) return;\n        track(\"lesson_start\", { exerciseId: lessonId(mode) });\n        watchLang(mode);", KIT_EVENTS],
  ["LE12 the effort answer rides on lesson_complete (the wire filter strips it; the page still raised it)", KIT, "    track(\"lesson_complete\", { exerciseId: id });", "    track(\"lesson_complete\", { exerciseId: id, effort });", KIT_EVENTS],
  ["LE13 lesson_start is counted when Start mounts the lesson, before the microphone has answered, so a refused prompt counts as a lesson begun", KIT, "    st.sayOn = sayStored();\n    const api = {\n      start() {\n        if (st.live || st.stopped) return;\n        st.live = true;\n        // lesson_start: the take's first microphone frame, Idle → Listen in\n        // docs/65 (not Start, which may still wait on the permission prompt)\n        const id = lessonId(mode);\n        if (id) track(\"lesson_start\", { exerciseId: id });", "    st.sayOn = sayStored();\n    if (lessonId(mode)) track(\"lesson_start\", { exerciseId: lessonId(mode) });\n    const api = {\n      start() {\n        if (st.live || st.stopped) return;\n        st.live = true;", KIT_EVENTS],
  ["LE14 the finish waits for Stop: the answer is tapped but lesson_complete leaves only when the take is stopped, so one who answers and leaves is lost", KIT, TAP_CALL, "", KIT_EVENTS, AT_STOP],
  ["LE15 a ticked pain or hoarse box finishes the lesson, as if it answered the effort question", KIT, BOX, BOX_FINISHES, KIT_EVENTS],
  ["LE16 a save for another exercise finishes this panel's lesson: the form path does not check whose take it is", KIT, "    if (!mode || !mode.state || !exerciseId || lessonId(mode) !== exerciseId) return;", "    if (!mode || !mode.state) return;", KIT_EVENTS],
  ["LE17 a tap that still reaches the chips after Stop finishes the lesson (the tap's own check is gone, the chips' disabled is the only guard)", KIT, TAP_CALL, "      reportComplete(mode, st.selfRate.effort);\n", KIT_EVENTS],
  ["LE18 a mode's late move to step 4 after Stop marks step 4 as reached, so the form's answer finishes a take stopped in step 3", KIT, "    if (st.stage === 3 && st.live && !st.stopped) st.clsRated = true;", "    if (st.stage === 3) st.clsRated = true;", KIT_EVENTS],
  ["LE19 an unanswered effort (null, NaN) counts as an answer", KIT, GUARD, "    if (st.lessonDone || !st.clsRated || !id) return;", KIT_EVENTS]
];

export const BROWSER = [
  ["LE20 Start mounts the lesson without its exercise id, so no lesson is ever counted", "js/app.js", "      state.modeInstance.mount(mountTarget, profile, ex.id);", "      state.modeInstance.mount(mountTarget, profile);", SPEC, "one lesson run sends"],
  ["LE21 the lesson posts its own events to the endpoint by a request of its own, past the analytics switch", KIT, "      global.VTAnalytics?.track?.(name, props || {});\n    } catch {\n      /* analytics must never break a lesson */", "      global.VTAnalytics?.track?.(name, props || {});\n      const x = new XMLHttpRequest();\n      x.open(\"POST\", global.VT_ANALYTICS_ENDPOINT);\n      x.send(JSON.stringify({ v: 1, events: [{ name, props }] }));\n    } catch {\n      /* analytics must never break a lesson */", SPEC, "analytics switch off"],
  ["LE22 the save never reports the form's answer, so a learner who stops in step 4 and rates in the form is never counted finished", "js/app.js", "    reportLessonRated(ex, rating.values);\n", "", SPEC, "rating form at save"],
  ["LE23 an unanswered effort list (\"\") is read as a 0, so saving the form unanswered finishes the lesson", "js/app.js", "    if (raw === \"\" || raw == null) return;\n", "", SPEC, "rating form at save"],
  // The page twins of LE14 and LE15: the spec, not only the kit's own test, tells the tap from Stop and a box from an answer
  ["LE24 the finish waits for Stop (seen on the page: nothing on the wire between the tap and Stop)", KIT, TAP_CALL, "", SPEC, "one lesson run sends", AT_STOP],
  ["LE25 a ticked pain box finishes the lesson (seen on the page)", KIT, BOX, BOX_FINISHES, SPEC, "one lesson run sends"]
];
