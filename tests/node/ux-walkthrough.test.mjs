/** The reading ladder says how long it really ran, and a lost microphone is not blamed on a phone the person may not have. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

test("no message about the microphone names one maker's phone or browser", () => {
  const lines = read("js/i18n.js").split("\n").filter((l) => /"mic\.blocked\.interrupted"/.test(l));
  assert.equal(lines.length, 2);
  for (const l of lines) assert.doesNotMatch(l, /iPhone|Safari|Android|Chrome/);
});

/** The reading ladder's own end of a take of `sec` seconds, on a page in `lang`. */
function ladderSummary(sec, lang) {
  const win = { VTPitchUtils: {} };
  const ctx = { window: win, document: { documentElement: { lang } }, Math, console, performance };
  runInNewContext(read("js/exercise-viz.js"), ctx);
  runInNewContext(read("js/practice-modes.js"), ctx);
  const mode = win.VTPracticeModes.get("rateLadder");
  mode.hud = null;
  mode.viz = null;
  mode.$ = () => null;
  mode.state = { done: true, rungs: [{ rel: 1 }, { rel: 1.1 }] };
  return mode.onStop({ practicedSec: sec }).summary;
}

test("the reading ladder says the time that was read, not a minute for 13 seconds", () => {
  assert.equal(ladderSummary(13, "es"), "Escalera aprox.: 100 → 110 % · 0:13");
  assert.equal(ladderSummary(95.6, "en"), "Ladder approx.: 100 → 110% · 1:35");
});
