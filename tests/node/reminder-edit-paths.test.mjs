// The reminder dialog saves on every `change` of its time fields, and a time field fires `change` at each key
// that makes a time, and with "" when one is erased (Chromium, as Firefox; the review of PR #66's second red
// team, RV-REM-1 and RV-REM-2). So the record must not depend on the values typed on the way: any path of keys
// to the same fields ends in the same record. This runs the real js/reminders.js in a vm, with the dialog as app.js runs it:
// a key changes one field, its change saves (an emptied first field does not), and the save redraws both fields.
// A key here is a whole field value: what a redraw does to the parts of a field half typed is the browser's, and
// tests/redteam-home-retention.spec.js types those (RT3-REM-1).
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
  return tab(new Map(record ? [[KEY, JSON.stringify(record)]] : []), pro);
}

/** The real module in a tab of its own over `store`, the localStorage every tab of the browser shares. */
function tab(store, pro = true) {
  const win = { VTBilling: { can: (f) => pro && f === "extra_reminders", isPro: () => pro } };
  win.window = win;
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  runInNewContext(SRC, { window: win, localStorage, console }, { filename: "reminders.js" });
  return { R: win.VTReminders, raw: () => JSON.parse(store.get(KEY)), store };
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
  assert.deepEqual([raw().toldMins, raw().movedMins], [[1080, 1430], [1110]], "control: 23:50 told while the dialog is open and kept by its save, the told 18:00 moved to 18:30");
  R.saveTimes({ enabled: true, times: ["19:00", "23:50"], browserNotify: false }, at(0, 5, 29), edit);
  assert.equal(raw().lastNotifiedDay, "2026-10-29");
  assert.deepEqual([raw().toldMins, raw().movedMins, raw().skipMins], [[], [], []], "nothing told yet on the 29th");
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

// ---------------------------------------------------------------- red team round 3 (QA-93)
// Round 2 carried each time's told status by the field's place, and kept one set for real tells and "not owed"
// marks alike. Each time now keeps its own marks by its minute: told (markNotified only), moved to from a told time,
// or set after it had passed.

/** The dialog opened on what is stored, its fields saved at `now` one after another, as the dialog's keys do. */
function edit(R, saves, now) {
  const e = R.beginEdit();
  for (const [times, enabled = true] of saves) R.saveTimes({ enabled, times, browserNotify: false }, now, e);
  R.settleSecondTime();
}

test("RT3-REM-2: a time that reminded keeps its own status in whichever field it ends; a told time moved stays told", () => {
  // [08:00, 18:00] with 08:00 told; the learner keeps only 18:00: typed into field 1, field 2 cleared (either order).
  for (const order of [[["18:00", "18:00"], ["18:00"]], [["08:00"], ["18:00"]]]) {
    const { R, raw } = load(record(["08:00", "18:00"], [480]));
    edit(R, order.map((t) => [t]), at(10));
    assert.deepEqual(raw().times, ["18:00"]);
    assert.equal(R.isDue(R.getConfig(), at(18, 5)), true, `the evening time kept is still owed (${JSON.stringify(order)})`);
  }
  // The two fields swapped: [18:00, 21:00] with 18:00 told becomes [21:00, 18:00].
  const sw = load(record(["18:00", "21:00"], [1080]));
  edit(sw.R, [[["21:00", "18:00"]]], at(19));
  assert.equal(sw.R.isDue(sw.R.getConfig(), at(19, 30)), false, "control: the told 18:00 is not owed again");
  assert.equal(sw.R.isDue(sw.R.getConfig(), at(21, 5)), true, "the untold 21:00 is owed, in field 1 now");
  // Control, the defect's other side: the told 08:00 really moved (to 20:00) is not told again.
  const mv = load(record(["08:00", "18:00"], [480]));
  edit(mv.R, [[["20:00", "18:00"]]], at(10));
  mv.R.markNotified(at(18, 5));
  assert.equal(mv.R.isDue(mv.R.getConfig(), at(20, 5)), false, "a told time moved is not told again");
});

test("RT3-REM-3: on a plan without a second time, the paused one made the first is a time new to the reminders", () => {
  // Free: [18:00 told, 07:30 paused]; at 19:00 the first is set to 07:30, and the dialog keeps the paused one.
  const free = load(record(["18:00", "07:30"], [1080]), false);
  edit(free.R, [[["07:30", "07:30"]]], at(19));
  assert.equal(free.R.isDue(free.R.getConfig(), at(19, 1)), false, "not owed at once, and not a second reminder today");
  // A paused 21:00 made the first: the told 18:00 moved, not told again at 21:05.
  const later = load(record(["18:00", "21:00"], [1080]), false);
  edit(later.R, [[["21:00", "21:00"]]], at(19));
  assert.equal(later.R.isDue(later.R.getConfig(), at(21, 5)), false, "a told time moved is not told again");
  // Control: with Pro the 21:00 reminded when the dialog opened, and a told time merged onto it leaves it owed.
  const pro = load(record(["18:00", "21:00"], [1080]), true);
  edit(pro.R, [[["21:00", "21:00"]]], at(19));
  assert.equal(pro.R.isDue(pro.R.getConfig(), at(21, 5)), true, "control: Pro's own 21:00 is owed");
});

test("RT3-REM-4: a time only marked not owed is no tell: moved on to a later time in another opening, it is owed", () => {
  // A new learner at 19:00 switches the default 18:00 on, closes, reopens and sets 21:00.
  const two = load(null);
  edit(two.R, [[["18:00"]]], at(19));
  assert.deepEqual([two.raw().toldMins, two.raw().skipMins], [[], [1080]], "control: switched on after 18:00, which is not owed");
  edit(two.R, [[["21:00"]]], at(19, 1));
  assert.equal(two.R.isDue(two.R.getConfig(), at(21, 5)), true, "two openings remind at 21:00");
  const one = load(null);
  edit(one.R, [[["21:00"], false], [["21:00"]]], at(19));
  assert.equal(one.R.isDue(one.R.getConfig(), at(21, 5)), true, "control: one opening does too");
  // 17:00 typed by mistake at 19:00 (not owed), corrected to 20:00 in a second opening.
  const typo = load(record(["18:00"], [1080]));
  edit(typo.R, [[["18:00", "17:00"]]], at(19));
  edit(typo.R, [[["18:00", "20:00"]]], at(19, 1));
  assert.equal(typo.R.isDue(typo.R.getConfig(), at(20, 5)), true, "the corrected 20:00 is owed");
  // A tell given later covers the times owed then, not one only marked not owed: Pro, [18:00, 21:00] switched on
  // at 19:00, told at 21:05, and 18:00 then moved to 22:00.
  const cover = load(record(["18:00", "21:00"], [], { enabled: false }));
  edit(cover.R, [[["18:00", "21:00"]]], at(19));
  cover.R.markNotified(at(21, 5));
  assert.deepEqual(cover.raw().toldMins, [1260], "the tell at 21:05 was for 21:00");
  edit(cover.R, [[["22:00", "21:00"]]], at(21, 30));
  assert.equal(cover.R.isDue(cover.R.getConfig(), at(22, 5)), true, "18:00 never reminded: moved to 22:00 it is owed");
  // Control: 18:00 really told, then moved to 21:00.
  const told = load(record(["18:00"], [1080]));
  edit(told.R, [[["21:00"]]], at(19));
  assert.equal(told.R.isDue(told.R.getConfig(), at(21, 5)), false, "control: a told time moved is not told again");
});

test("a told time moved twice, in two openings, is told no more than once that day, as in one opening", () => {
  const two = load(record(["18:00"], [1080]));
  edit(two.R, [[["21:00"]]], at(19));
  edit(two.R, [[["22:00"]]], at(19, 5));
  assert.equal(two.R.isDue(two.R.getConfig(), at(22, 5)), false, "two openings");
  const one = load(record(["18:00"], [1080]));
  edit(one.R, [[["21:00"]], [["22:00"]]], at(19));
  assert.equal(one.R.isDue(one.R.getConfig(), at(22, 5)), false, "control: one opening");
  // Control: an untold time moved twice is owed.
  const untold = load(record(["18:00"], []));
  edit(untold.R, [[["21:00"]]], at(10));
  edit(untold.R, [[["22:00"]]], at(10, 5));
  assert.equal(untold.R.isDue(untold.R.getConfig(), at(22, 5)), true, "control: never told, it is owed");
});

test("RT3-REM-5: another tab's save is never heard as a tell; another tab's tell is", () => {
  // Pro, [18:00, 21:00], 18:00 told; at 19:00 the dialog is open in tab A and in tab B.
  for (const [keysA, owed] of [[["21:30", "21:00"], 21 * 60], [["21:30"], 21 * 60 + 30]]) {
    const store = new Map([[KEY, JSON.stringify(record(["18:00", "21:00"], [1080]))]]);
    const a = tab(store);
    const b = tab(store);
    const ea = a.R.beginEdit();
    const eb = b.R.beginEdit();
    // B: 9:00 p.m. typed as 6:30 p.m., which has passed: not owed.
    for (const t of ["18:00", "18:03", "18:30"]) b.R.saveTimes({ enabled: true, times: ["18:00", t], browserNotify: false }, at(19), eb);
    assert.deepEqual(b.raw().skipMins, [1110], "control: B's 6:30 p.m. is not owed");
    // A, redrawn with B's 6:30 p.m., types another time over it.
    for (const t of keysA) a.R.saveTimes({ enabled: true, times: ["18:00", t], browserNotify: false }, at(19), ea);
    assert.deepEqual(a.raw().toldMins, [1080], "no save wrote a tell");
    const h = Math.floor(owed / 60);
    assert.equal(a.R.isDue(a.R.getConfig(), at(h, (owed % 60) + 5)), true, `A's ${keysA.at(-1)} is owed`);
  }
  // Tab B tells 18:00 while tab A's dialog, open since 17:55, saves: A keeps it told.
  const store = new Map([[KEY, JSON.stringify(record(["18:00", "21:00"]))]]);
  const a = tab(store);
  const b = tab(store);
  const ea = a.R.beginEdit();
  b.R.markNotified(at(18, 1));
  a.R.saveTimes({ enabled: true, times: ["18:00", "22:00"], browserNotify: false }, at(18, 2), ea);
  assert.deepEqual(a.raw().toldMins, [1080], "the tell in tab B is kept by tab A's save");
  assert.equal(a.R.isDue(a.R.getConfig(), at(18, 30)), false, "18:00 is not told twice");
});

test("a record round 2 wrote, its told set holding \"not owed\" marks too, is read safely: nobody is told twice", () => {
  // Round 2's toldMins for a switch-on at 19:00 held 1080; read as told, a later move does not tell it again.
  const { R } = load({ enabled: true, times: ["18:00"], days: [0, 1, 2, 3, 4, 5, 6], lastNotifiedDay: DAY, toldMins: [1080], timesV: 2 });
  assert.equal(R.isDue(R.getConfig(), at(19)), false);
  edit(R, [[["21:00"]]], at(19, 5));
  assert.equal(R.isDue(R.getConfig(), at(21, 5)), false, "its 1080 is taken for a tell, so 18:00 moved is not told again");
});

// ---------------------------------------------------------------- the review of red team round 3 (RV3-REM-1)
// The "moved" mark still followed the field's place: a told time taken out moved to the new time in its own field
// only. The same two times reminded twice or three times that day as the learner had arranged them in the fields.

/** The times told after `now` for the rest of that day: a tell is due only once a time has passed. */
function tellsAfter(R, now) {
  const told = [];
  const from = now.getHours() * 60 + now.getMinutes();
  for (const t of R.activeTimes(R.getConfig())) {
    const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const when = at(Math.floor(m / 60), (m % 60) + 1);
    if (m >= from && R.isDue(R.getConfig(), when)) {
      R.markNotified(when);
      told.push(t);
    }
  }
  return told;
}

test("RV3-REM-1: a told time taken out moves to a time new to the reminders, whatever field holds it", () => {
  // Pro, [08:00, 18:00], 08:00 told; at 10:00 the learner ends with 18:00 and 21:00.
  const a = load(record(["08:00", "18:00"], [480]));
  edit(a.R, [[["21:00", "18:00"]]], at(10));
  assert.deepEqual(tellsAfter(a.R, at(10)), ["18:00"], "control: 21:00 typed over the told 08:00 is its move");
  // The same times the other way round: 18:00 put into field 1, then 21:00 into field 2.
  const b = load(record(["08:00", "18:00"], [480]));
  edit(b.R, [[["18:00", "18:00"]], [["18:00", "21:00"]]], at(10));
  assert.deepEqual(b.raw().times, ["18:00", "21:00"]);
  assert.deepEqual(tellsAfter(b.R, at(10)), ["18:00"], "21:00 is the told 08:00 moved, not a third reminder");
  // Both fields new: the earliest new time takes the move. 07:00 has passed and is not owed anyway, so the
  // evening time is owed, in either field.
  for (const fields of [["21:00", "07:00"], ["07:00", "21:00"]]) {
    const c = load(record(["08:00", "18:00"], [480]));
    edit(c.R, [[fields]], at(10));
    assert.deepEqual(tellsAfter(c.R, at(10)), ["21:00"], `one more reminder today, at 21:00 (${fields})`);
  }
  // Control: one tell moves to one time. Two new evening times after one told time: the later is owed.
  const d = load(record(["08:00", "18:00"], [480]));
  edit(d.R, [[["21:00", "22:00"]]], at(10));
  assert.deepEqual(tellsAfter(d.R, at(10)), ["22:00"], "control: one for one");
  // Control (TM-7): no told time taken out, so the untold 18:00 moved to 21:00 is owed.
  const e = load(record(["08:00", "18:00"], [480]));
  edit(e.R, [[["08:00", "21:00"]]], at(10));
  assert.deepEqual(tellsAfter(e.R, at(10)), ["21:00"], "control: a time not told yet, moved, is owed");
});

test("RV3-REM-1: with a second time, either arrangement of the same two times leaves the same marks and the same tells", () => {
  const T = ["07:00", "08:00", "13:00", "18:00", "21:00", "22:00"];
  const pairs = T.flatMap((x, i) => T.slice(i + 1).map((y) => [x, y]));
  const plans = new Map([true, false].map((pro) => [pro, tab(new Map(), pro)]));
  /** `end` saved over the opening, on a plan with a second time or without: the marks, then the tells after. */
  const day = (pro, open, told, now, end) => {
    const x = plans.get(pro);
    x.store.set(KEY, JSON.stringify(record(open, told)));
    edit(x.R, [[end]], now);
    const r = x.raw();
    return JSON.stringify([r.toldMins, r.movedMins, r.skipMins, tellsAfter(x.R, now)]);
  };
  let tried = 0;
  let moved = 0;
  let apartFree = 0;
  for (const open of pairs.flatMap(([x, y]) => [[x, y], [y, x]])) {
    for (const h of [10, 19]) {
      const passed = open.filter((t) => Number(t.slice(0, 2)) < h).map((t) => Number(t.slice(0, 2)) * 60);
      for (const told of [[], passed.slice(0, 1), passed]) {
        for (const [p, q] of pairs) {
          const one = day(true, open, told, at(h, 30), [p, q]);
          assert.equal(day(true, open, told, at(h, 30), [q, p]), one, JSON.stringify({ open, told, h, end: [p, q] }));
          if (JSON.parse(one)[1].length) moved += 1;
          if (day(false, open, told, at(h, 30), [p, q]) !== day(false, open, told, at(h, 30), [q, p])) apartFree += 1;
          tried += 1;
        }
      }
    }
  }
  assert.ok(moved > 100, `control: a told time was moved in ${moved} of ${tried} cases`);
  // Control: on a plan without a second time only the first field reminds, and the comparison sees it.
  assert.ok(apartFree > 100, `control: without a second time the arrangements differ in ${apartFree} of ${tried} cases`);
});
