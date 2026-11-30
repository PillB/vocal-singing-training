// The reminder dialog saves on every `change` of its time fields, and a time field fires `change` at each key
// that makes a time, and with "" when one is erased (Chromium, as Firefox; the review of PR #66's second red
// team, RV-REM-1 and RV-REM-2). So the record must not depend on the values typed on the way: any path of keys
// to the same fields ends in the same record. This runs the real js/reminders.js in a vm, with the dialog as app.js runs it:
// a key changes one field, its change saves (an emptied first field does not), and the save redraws both fields.
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../../js/reminders.js", import.meta.url), "utf8");
const KEY = "vt_reminders_v1";
const TIMES = ["08:00", "09:00", "13:00", "18:00", "21:00", "22:00"];
const DAY = "2026-10-28";

/** The real module over one stored record, on a plan with a second time (`pro`) or without. */
function load(record, pro = true) {
  const store = new Map([[KEY, JSON.stringify(record)]]);
  const win = { VTBilling: { can: (f) => pro && f === "extra_reminders", isPro: () => pro } };
  win.window = win;
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  runInNewContext(SRC, { window: win, localStorage, console }, { filename: "reminders.js" });
  return { R: win.VTReminders, raw: () => JSON.parse(store.get(KEY)) };
}

/** A local time on 28 October 2026, or on a later day. */
const at = (h, m = 0, day = 28) => new Date(2026, 9, day, h, m);

/** A record as the dialog stores it, with the minutes told today. */
const record = (times, told = [], o = {}) => ({ enabled: true, times, days: [0, 1, 2, 3, 4, 5, 6], lastNotifiedDay: DAY, toldMins: told, browserNotify: false, timesV: 2, ...o });

/**
 * The dialog: each step is a key's result in one field (`t1`, `t2`) or the reminder switched (`on`). `judged`
 * false saves as before this fix, each save against the last one. Returns the fields the dialog shows at the end.
 */
function runDialog(R, steps, now, judged = true) {
  const edit = judged ? R.beginEdit() : null;
  const c0 = R.getConfig();
  const dom = { t1: c0.times[0], t2: c0.times[1] || "", on: c0.enabled };
  for (const [field, value] of steps) {
    dom[field] = value;
    if (field === "t1" && !value) continue;
    R.saveTimes({ enabled: dom.on, times: [dom.t1 || "", ...(dom.t2 ? [dom.t2] : [])], browserNotify: false }, now, edit);
    const c = R.getConfig();
    if (c.times[0]) dom.t1 = c.times[0];
    dom.t2 = c.times[1] || "";
  }
  if (judged) R.settleSecondTime();
  return dom;
}

/** A small seeded generator, so every run tries the same paths. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One case: a stored record, the moment, and keys in the fields whose last value in each is the learner's. */
function randomCase(rand) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const one = rand() < 0.35;
  const times = one ? [pick(TIMES)] : [pick(TIMES), pick(TIMES)];
  const told = times.filter(() => rand() < 0.5).map((t) => Number(t.slice(0, 2)) * 60);
  const base = record(times, told, { enabled: rand() < 0.8, ...(one && rand() < 0.5 ? { pending2: "09:00" } : {}) });
  const steps = [];
  const n = 1 + Math.floor(rand() * 6);
  for (let i = 0; i < n; i += 1) {
    const r = rand();
    if (r < 0.1) steps.push(["on", rand() < 0.5]);
    else steps.push([r < 0.55 ? "t1" : "t2", pick([...TIMES, ""])]);
  }
  // The learner's own last key in a field they typed into leaves a time in the first.
  const lastT1 = steps.map((s) => s[0]).lastIndexOf("t1");
  if (lastT1 >= 0 && !steps[lastT1][1]) steps.push(["t1", pick(TIMES)]);
  return { base, steps, now: at(Math.floor(rand() * 24), 30) };
}

/** The fields the learner meant: each field's last key, or what it held. */
function meant(base, steps) {
  const f = { t1: base.times[0], t2: base.times[1] || "", on: base.enabled };
  for (const [field, value] of steps) f[field] = value;
  return f;
}

test("any path of keys to the same fields ends in the same record as one save of them", () => {
  const rand = rng(20261130);
  let tried = 0;
  for (let i = 0; i < 400; i += 1) {
    const { base, steps, now } = randomCase(rand);
    const want = meant(base, steps);
    const typed = load(base);
    const shown = runDialog(typed.R, steps, now);
    const once = load(base);
    runDialog(once.R, [["t1", want.t1], ["t2", want.t2], ["on", want.on]], now);
    const where = JSON.stringify({ base, steps, now: now.getHours() });
    assert.deepEqual(shown, want, `the dialog shows the fields the learner left: ${where}`);
    assert.deepEqual(typed.raw(), once.raw(), `the same record: ${where}`);
    tried += 1;
  }
  assert.equal(tried, 400);
});

test("control: judged against the last save, as before this fix, some paths end elsewhere", () => {
  const rand = rng(20261130);
  let apart = 0;
  for (let i = 0; i < 400; i += 1) {
    const { base, steps, now } = randomCase(rand);
    const want = meant(base, steps);
    const typed = load(base);
    const shown = runDialog(typed.R, steps, now, false);
    const once = load(base);
    runDialog(once.R, [["t1", want.t1], ["t2", want.t2], ["on", want.on]], now, false);
    if (JSON.stringify(shown) !== JSON.stringify(want) || JSON.stringify(typed.raw()) !== JSON.stringify(once.raw())) apart += 1;
  }
  assert.ok(apart > 20, `the property can fail: ${apart} of 400 paths end elsewhere`);
});

test("the reviewer's paths: a time not told yet stays owed, a told one stays told", () => {
  // 21:00 (not told) retyped as 22:00 at 19:00: "" then 13:00 (past) then 22:00.
  const a = load(record(["21:00", "08:00"], [480]));
  runDialog(a.R, [["t1", ""], ["t1", "13:00"], ["t1", "22:00"]], at(19));
  assert.deepEqual(a.raw().times, ["22:00", "08:00"]);
  assert.equal(a.R.isDue(a.R.getConfig(), at(19, 30)), false, "control: the told 08:00 and the 13:00 on the way are not owed");
  assert.equal(a.R.isDue(a.R.getConfig(), at(22, 5)), true, "the moved evening time is owed");
  // The told 08:00 retyped as 21:00 at 10:00: "" then 21:00.
  const b = load(record(["18:00", "08:00"], [480]));
  runDialog(b.R, [["t2", ""], ["t2", "21:00"]], at(10));
  assert.equal(b.R.isDue(b.R.getConfig(), at(18, 5)), true, "control: the untouched 18:00 is owed");
  b.R.markNotified(at(18, 5));
  assert.equal(b.R.isDue(b.R.getConfig(), at(21, 5)), false, "the moved 08:00 was told already today");
  // A save while the first field is empty (the browser notice ticked) keeps the stored first time.
  const d = load(record(["09:00", "18:00"]));
  const left = runDialog(d.R, [["t1", ""], ["on", true]], at(10));
  assert.deepEqual(d.raw().times, ["09:00", "18:00"], "the stored first time, not 18:00");
  assert.equal(left.t1, "09:00", "and the dialog shows it again");
  // RV-REM-2: the first field passes through the second's 13:00 on the way to 22:00.
  const c = load(record(["21:00", "13:00"]));
  const shown = runDialog(c.R, [["t1", "13:00"], ["t1", "22:00"]], at(10));
  assert.equal(shown.t2, "13:00", "the second field is not emptied");
  assert.deepEqual(c.raw().times, ["22:00", "13:00"]);
});

test("a time told while the dialog is open stays told through its later saves", () => {
  const { R, raw } = load(record(["18:00", "21:00"]));
  const edit = R.beginEdit();
  R.markNotified(at(18, 1));
  assert.deepEqual(raw().toldMins, [1080], "control: told while the dialog is open");
  R.saveTimes({ enabled: true, times: ["18:00", "22:00"], browserNotify: false }, at(18, 2), edit);
  assert.deepEqual(raw().toldMins, [1080]);
  assert.equal(R.isDue(R.getConfig(), at(18, 30)), false);
});

test("a dialog open across midnight judges the new day afresh: what was told yesterday is owed today", () => {
  const { R, raw } = load(record(["18:00", "23:50"], [1080]));
  const edit = R.beginEdit();
  R.markNotified(at(23, 52));
  R.saveTimes({ enabled: true, times: ["18:30", "23:50"], browserNotify: false }, at(23, 53), edit);
  assert.deepEqual(raw().toldMins, [1110, 1430], "control: 23:50 told while the dialog is open, and kept by its save");
  R.saveTimes({ enabled: true, times: ["19:00", "23:50"], browserNotify: false }, at(0, 5, 29), edit);
  assert.equal(raw().lastNotifiedDay, "2026-10-29");
  assert.deepEqual(raw().toldMins, [], "nothing told yet on the 29th");
  assert.equal(R.isDue(R.getConfig(), at(23, 55, 29)), true);
});

test("two equal fields are kept as set, named and told once; on a plan without a second, not called paused", () => {
  const { R, raw } = load(record(["18:00"]));
  R.saveTimes({ enabled: true, times: ["18:00", "18:00"], browserNotify: false }, at(10), R.beginEdit());
  assert.deepEqual(raw().times, ["18:00", "18:00"]);
  assert.deepEqual([...R.activeTimes(R.getConfig())], ["18:00"], "named and told once");
  assert.equal(R.secondTime(R.getConfig()), null);
  assert.equal(R.secondTime(record(["18:00", "20:00"])), "20:00", "control: a time of its own");
});
