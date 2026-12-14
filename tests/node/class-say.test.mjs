// Step 3 read aloud for a listener on headphones (js/modes/class-kit.js sayGapMs, sayNow): the pace of the
// announcements. A polite live region queues or cuts what it is given faster than a screen reader can speak it
// (MDN, ARIA live regions), and a learner who is singing needs one short sentence every few seconds, not a
// commentary on every frame.
//
// Wrong behaviours this rejects: every cue change announced (a chord's voices entering every couple of seconds,
// a "go up / go down" hint flipping each frame); the same cue announced again; a long cue cut by the next one
// before it can be spoken; the last cue of a burst never announced (a gap that drops it instead of waiting).
// Controls: an unthrottled rule fails the same simulation, and a cue that stands still is announced once.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const win = {};
runInNewContext(read("js/modes/class-kit.js"), { window: win, Math, console });
const S = win.VTClassScoring;

/**
 * The kit's loop: each frame (every `frameMs`) reads the cue standing at that moment and announces it when
 * `rule` says so, as sayCue does. Returns [ms, text] for each announcement.
 */
function run(rule, cueAt, endMs, frameMs = 16) {
  const out = [];
  let said = null;
  for (let t = 0; t <= endMs; t += frameMs) {
    const text = cueAt(t);
    if (!rule(said, text, t)) continue;
    said = { text, at: t };
    out.push([t, text]);
  }
  return out;
}

test("sayGapMs: at least 5 s; a long cue gets the time its words take at 150 a minute", () => {
  assert.equal(S.SAY_MIN_MS, 5000);
  assert.equal(S.sayGapMs("Entra Mi3: sigue en Do3."), 5000, "a short cue: the floor");
  assert.equal(S.sayGapMs(""), 5000);
  assert.equal(S.sayGapMs(null), 5000);
  const twenty = Array.from({ length: 20 }, (_, i) => `palabra${i}`).join(" ");
  assert.equal(S.sayGapMs(twenty), 8000, "20 words at 150 a minute are 8 s");
  assert.equal(S.sayGapMs(`  ${twenty}\n `), 8000, "spaces and line breaks are not words");
});

test("sayNow: the first cue at once; a repeat never; a new one only after the last has had its time", () => {
  assert.equal(S.sayNow(null, "Canta tú solo.", 0), true, "the first cue of step 3");
  assert.equal(S.sayNow(null, "", 0), false, "an empty cue is not announced");
  const said = { text: "Canta tú solo.", at: 1000 };
  assert.equal(S.sayNow(said, "Canta tú solo.", 60000), false, "the same cue a minute later");
  assert.equal(S.sayNow(said, "Sube ↑", 1000 + 4999), false, "a new cue inside the gap waits");
  assert.equal(S.sayNow(said, "Sube ↑", 1000 + 5000), true, "control: at the end of the gap it goes");
  const long = { text: Array.from({ length: 20 }, () => "nota").join(" "), at: 0 };
  assert.equal(S.sayNow(long, "Baja ↓", 7999), false, "a 20-word cue is not cut at 5 s");
  assert.equal(S.sayNow(long, "Baja ↓", 8000), true);
});

test("a cue that changes every 250 ms for 20 s is announced at most every 5 s, never twice, and its last word is not lost", () => {
  const cues = ["Sube ↑", "Baja ↓", "Entra Mi3: sigue en Do3.", "Entra Sol3: sigue en Do3."];
  // Changes every 250 ms until 20 s, then stands on the last one
  const cueAt = (t) => (t < 20000 ? cues[Math.floor(t / 250) % cues.length] : "Bien: mantén Do3.");
  const said = run(S.sayNow, cueAt, 30000);
  const during = said.filter(([t]) => t < 20000);
  assert.ok(during.length >= 3 && during.length <= 4, `announcements in the first 20 s: ${JSON.stringify(said)}`);
  for (let i = 1; i < said.length; i++) {
    assert.ok(said[i][0] - said[i - 1][0] >= 5000, `gap before ${JSON.stringify(said[i])}`);
    assert.notEqual(said[i][1], said[i - 1][1], "a repeat");
  }
  assert.equal(said.at(-1)[1], "Bien: mantén Do3.", "the cue standing after the burst is announced when the gap ends");
  // Control: the wrong rule (announce every change) speaks about 80 times in the same 20 s
  const eager = run((s, text) => !!text && (!s || s.text !== text), cueAt, 30000);
  assert.ok(eager.length > 60, `control: unthrottled ${eager.length}`);
  // Control: a cue that stands still is announced once
  assert.equal(run(S.sayNow, () => "Canta tú solo.", 30000).length, 1);
});
