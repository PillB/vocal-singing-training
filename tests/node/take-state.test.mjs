// The failure line tests/helpers/take-state.js adds to a Start or Stop that did not take. It has to say what the
// take waits on: a line that always printed the same fields, or none, would leave the next flake as unexplained as
// the four on 2026-12-11 (PRs #91, #93, #94, #99).
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { readTakeState, takeState } = require("../helpers/take-state.js");

function fakeWindow({ starting = false, live = false, waitFor = "same", ctxState = "suspended", now = 10000 } = {}) {
  const ctx = { state: ctxState };
  const other = { state: "closed" };
  const buttons = {
    "btn-practice-start": { hidden: starting || live, disabled: starting || live },
    "btn-practice-stop": { hidden: !live, disabled: false }
  };
  return {
    performance: { now: () => now },
    document: { hidden: false, getElementById: (id) => buttons[id] || null },
    VTApp: { getState: () => ({ exercise: { id: "s4-lip-trills" }, practiceLive: live, practiceStarting: starting, practiceGen: 7, restStop: null }) },
    VTPiano: { ctx, _resumeWait: waitFor ? { ctx: waitFor === "same" ? ctx : other, until: now + 5000 } : null }
  };
}

test("a Start held on the piano's resume says so: still starting, the context suspended, the wait left", () => {
  const st = readTakeState(fakeWindow({ starting: true }));
  assert.equal(st.practiceStarting, true);
  assert.equal(st.practiceLive, false);
  assert.equal(st.pianoCtx, "suspended");
  assert.equal(st.resumeWaitMsLeft, 5000);
  assert.equal(st.start, "hidden,disabled");
  assert.equal(st.stop, "hidden");
  assert.equal(st.exercise, "s4-lip-trills");
});

test("a resume wait left by an earlier context is not reported as this Start's", () => {
  const st = readTakeState(fakeWindow({ starting: true, waitFor: "other" }));
  assert.equal(st.resumeWaitMsLeft, null);
  // control: the same fake with the wait on this context reports it
  assert.equal(readTakeState(fakeWindow({ starting: true, waitFor: "same" })).resumeWaitMsLeft, 5000);
});

test("a live take and an idle page read differently", () => {
  const live = readTakeState(fakeWindow({ live: true, ctxState: "running", waitFor: null }));
  const idle = readTakeState(fakeWindow({ waitFor: null }));
  assert.deepEqual([live.practiceLive, live.start, live.stop], [true, "hidden,disabled", "shown"]);
  assert.deepEqual([idle.practiceLive, idle.start, idle.stop], [false, "shown", "hidden"]);
});

test("the line is built in the page from the function's own source, and a page that cannot answer says so", async () => {
  // Run what takeState sends to the page in a context that has only the fake window, as a page would
  const page = { evaluate: async (src) => vm.runInNewContext(src, { window: fakeWindow({ starting: true }) }) };
  const line = await takeState(page);
  assert.match(line, /^take state: \{/);
  assert.match(line, /"practiceStarting":true/);
  assert.match(line, /"resumeWaitMsLeft":5000/);
  const closed = { evaluate: async () => { throw new Error("Target page, context or browser has been closed\nmore"); } };
  assert.equal(await takeState(closed), "take state: unreadable (Target page, context or browser has been closed)");
});
