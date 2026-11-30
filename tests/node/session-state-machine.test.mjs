// A persisted cursor must identify a real step, or the terminal position.
// Wrong states produce undefined exercises, fractional counters or repeated completion writes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function machine() {
  let value = null, writes = 0;
  const win = { VTStorage: {
    getSession: () => structuredClone(value),
    setSession: (next) => { value = structuredClone(next); writes++; }
  } };
  win.window = win;
  runInNewContext(readFileSync(new URL("../../js/session.js", import.meta.url), "utf8"), win);
  return { session: win.VTSession, put: (next) => { value = next; }, read: () => value, writes: () => writes };
}
const valid = () => ({ mode: "structured", status: "active", order: ["s7-humming", "s9-pitch-match"], index: 0, completedIds: [] });

test("persisted session rejects impossible cursors, orders and contradictory statuses", () => {
  const m = machine();
  for (const patch of [
    { index: -1 }, { index: 0.5 }, { index: 3 }, { index: NaN },
    { status: "unknown" }, { status: "completed" }, { index: 2 },
    { order: [] }, { order: [null] }, { order: [""] }, { order: ["   "] }
  ]) {
    m.put({ ...valid(), ...patch });
    assert.equal(m.session.get(), null, JSON.stringify(patch));
    assert.equal(m.session.currentExerciseId(), null);
    assert.equal(m.writes(), 0, "reading corrupted data does not erase its recovery evidence");
  }
  m.put(valid());
  assert.equal(m.session.currentExerciseId(), "s7-humming");
  m.put({ ...valid(), completedIds: null });
  assert.equal(m.session.get().completedIds.length, 0, "legacy missing completion lists remain readable");
});

test("pause, resume, completion and repeated terminal events preserve one bounded cursor", () => {
  const m = machine();
  m.session.start("singing", "set", { order: valid().order, set: "s-skill-pitch" });
  assert.equal(m.session.pause().status, "paused");
  assert.equal(m.session.pause().index, 0);
  assert.equal(m.session.resume().status, "active");
  assert.equal(m.session.currentExerciseId(), "s7-humming");
  m.session.markCurrentComplete();
  assert.equal(m.session.currentExerciseId(), "s9-pitch-match");
  assert.equal(m.session.skip().status, "completed");
  const terminal = structuredClone(m.read()), writes = m.writes();
  for (const event of ["markCurrentComplete", "skip", "pause", "resume"]) {
    m.session[event]();
    assert.deepEqual(m.read(), terminal, event);
    assert.equal(m.writes(), writes, "a terminal event does not persist another completion");
  }
  assert.equal(m.session.currentExerciseId(), null);
  m.session.clear();
  assert.equal(m.session.get(), null);
  m.session.start("singing", "set", { order: ["s7-humming"] });
  assert.equal(m.session.currentExerciseId(), "s7-humming", "a new routine resets the terminal state");
});
