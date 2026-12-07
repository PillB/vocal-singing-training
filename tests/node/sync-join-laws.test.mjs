// QA-99. Join laws for the three merges sync runs: the day ledger's (VTDays.merge, js/practice-days.js), the logs'
// (mergeLog, js/sync.js) and the whole bag's (mergeBag, js/sync.js, which calls VTDays.merge and VTLoop.merge,
// js/daily-loop.js). Sync merges this browser's copy into the account's, the account's into the next device's,
// and a copy put aside on a shared browser into whatever is there when it comes back, so a merge has to give one
// answer whichever side is "local", in whatever grouping, however often it runs. Otherwise each device keeps its
// own answer for ever and every sync writes it back over the other's.
//
// Wrong behaviour rejected, each found on the code named and pinned by a fixed case below:
//   on 91333a0: (a) a Pro and a free copy of the same days merge to bank 3 one way and 2 the other (the bank taken
//   whole from the side that had "done more"); (b) a day's routine size is the left side's; (c) mergeLog knows an
//   entry by JSON.stringify and keeps entries of one moment in the order they came; ids past 24 in arrival order;
//   two devices each spending a rest day merge to one nobody earned; the loop keeps each device's own seed.
//   on b947c3e (QA-99 round 1, red team round 2): H1, the replay used the merging device's plan for the whole
//   history; M1, a day a rest day covered stayed charged after the merged days showed it practised; M2, any string
//   in the spent list was a spend; L1, a backfill on Pro gained a rest day at the first sync; L4, a handover split
//   left the newcomer's rating and routine in the owner's ledger; L5, a merged day past 24 ids took no more of this
//   device's; L6, two seedless loops merged to a random seed; a debt carried past a practice day.
//   on ff109a4 (QA-99 round 2, red team round 3): F1, an older build's rows have no plan, so the first sync banked
//   them under the plan of the device syncing (a lapsed Pro learner lost a rest day, a learner who bought Pro last
//   week gained one); F2, read() and the replay counted different days (one after tomorrow), so every sync round
//   wrote again; F4, a handover's parts kept the shared browser's bank; F6, a stored loop that is an array was
//   written on every read, and with nothing stored the day's roll changed on every read; F7, a phone that woke in
//   1970 lost that day's practice at the first sync; F9, a take recorded while Pro on a day whose first take read
//   free stayed free; F10, the account's copy was installed as pulled, junk and all.
//
// Laws, each over RUNS generated triples (10,000 by default; JOIN_LAWS_RUNS=2000 for a quick run): commutative,
// associative, idempotent (merging a copy with itself gives what the rules written out below say, an oracle in
// this file, not another merge), no lost take, no minted rest (the bank is exactly the rules' bank, 0 to 3), and
// the same as one device: a device's ledger merged with any earlier copy of itself, or with itself, shows what the
// device itself shows (bank, streak, best run, practice days, the week, minutes, the comeback and every day's
// state), and read() of the merged copy writes nothing. A device on the older build (a frozen copy of 91333a0's
// js/practice-days.js, tests/fixtures/practice-days-91333a0.js.txt) is held to what that build showed: the first
// read of this build shows the same, and so does the first sync, but for a rest day that build charged on a day
// later rated practised, given back (F8, the one visible change, stated in docs/41 QA-99).
//
// Inputs are written by the apps' own code, not typed: each device's ledger comes from VTDays.record, read and
// markBasics on a clock the test moves (back, ahead, across a time zone, late ratings up to five days back, the
// plan changing between two takes of a day or reading free for one take), on this build or the older one; some are
// spoiled as a broken writer leaves them; bags are split as a handover splits them. A failure prints the seed and
// the counterexample shrunk by tests/node/prop-gen.mjs. JOIN_LAWS_SEED and JOIN_LAWS_RUNS change the run.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { envInt, makeRandom, forAll } from "./prop-gen.mjs";

const SEED = envInt("JOIN_LAWS_SEED", 20261207);
const RUNS = envInt("JOIN_LAWS_RUNS", 10000);
const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const THIS_BUILD = ["practice-days.js", "daily-loop.js", "sync.js"].map((f) => source(`../../js/${f}`));
// js/practice-days.js as 91333a0 shipped it, the last build before QA-99, frozen: the ledgers learners hold now.
const OLDER_BUILD = [source("../fixtures/practice-days-91333a0.js.txt")];

/** A new copy, as localStorage gives back on every read. */
const fresh = (x) => (x === null || x === undefined ? x : JSON.parse(JSON.stringify(x)));

/* —— A page's files in one window, on a clock and a plan the test sets, over a storage that copies and counts —— */

/** Storage as localStorage keeps it, as text: every read of `days` or `loop` parses a new copy. */
function textStore() {
  const text = { days: null, loop: null };
  const slot = (k) => ({
    get: () => (text[k] === null ? null : JSON.parse(text[k])),
    set: (v) => (text[k] = v === null || v === undefined ? null : JSON.stringify(v)),
    enumerable: true
  });
  return Object.defineProperties({ progress: null }, { days: slot("days"), loop: slot("loop") });
}

function loadWindow(sources) {
  const clock = { now: new Date(2026, 8, 1, 12).getTime() };
  const plan = { pro: false };
  const store = textStore();
  // On the page, a write of the ledger or of the loop schedules the next sync: every one is counted.
  const count = { days: 0, loop: 0 };
  let drawn = 0;
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length) super(...args);
      else super(clock.now);
    }
    static now() {
      return clock.now;
    }
  }
  const win = {
    Date: FakeDate,
    console,
    dispatchEvent: () => true,
    CustomEvent: class {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    // Each draw differs, as a browser's does, so a seed drawn twice is seen to differ.
    crypto: {
      getRandomValues: (b) => {
        drawn += 1;
        return b.fill(drawn % 256);
      }
    },
    VTBilling: { can: (f) => f === "extra_freezes" && plan.pro, isPro: () => plan.pro },
    // Read afresh and written as text, as localStorage is: what a caller changes in what it read is kept only if
    // it writes it back.
    VTStorage: {
      getDays: () => store.days,
      setDays: (b) => {
        count.days += 1;
        store.days = b;
      },
      getProgress: () => store.progress || {},
      getHoldLogs: () => [],
      getLoop: () => store.loop,
      setLoop: (L) => {
        count.loop += 1;
        store.loop = L;
      }
    }
  };
  win.window = win;
  for (const src of sources) runInNewContext(src, win);
  return { win, clock, plan, store, count };
}

const env = loadWindow(THIS_BUILD);
const older = loadWindow(OLDER_BUILD);
const { VTDays, VTLoop, VTSync } = env.win;

/* —— Comparison —— */

/** A copy with every object's keys in order and null, undefined and savedAt left out. */
function sortedCopy(value) {
  if (Array.isArray(value)) return value.map(sortedCopy);
  if (!value || typeof value !== "object") return value;
  const out = {};
  for (const k of Object.keys(value).sort()) {
    if (value[k] !== null && value[k] !== undefined && k !== "savedAt") out[k] = sortedCopy(value[k]);
  }
  return out;
}

/**
 * Canonical text: keys sorted, empty fields dropped, so two copies holding the same things read the same, as
 * js/sync.js recordOf compares them. (A key that reads as a whole number would be written first, in number order,
 * by JSON.stringify; none of these bags has one, and it would still be the same text for the same contents.)
 */
const canon = (value) => (value === undefined ? "null" : JSON.stringify(sortedCopy(value)));

/** true, or both sides' canonical text. */
function same(label, x, y) {
  const cx = canon(x);
  const cy = canon(y);
  return cx === cy ? true : `${label}\n    left:  ${cx}\n    right: ${cy}`;
}

const merges = new WeakMap();
/**
 * One merge of a script, worked out once: several laws read merge(a, b), and a script is checked by each law in
 * turn. `name` says which merge and on which plan; a shrunk script is a new object, so it is worked out afresh.
 */
function once(t, name, fn) {
  if (!merges.has(t)) merges.set(t, new Map());
  const memo = merges.get(t);
  if (!memo.has(name)) memo.set(name, fn());
  return memo.get(name);
}

/** The first verdict that is not true, or true. */
const all = (...verdicts) => verdicts.find((v) => v !== true) ?? true;

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
const int = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.trunc(Number(x)) || 0));
const copy = fresh;

/* —— The rules, written out again: the oracle the merges are checked against —— */

const EX_CAP = 256;
const LEN_RANK = { min: 0, ess: 1, class: 2 };
const REST_FROM = "2000-01-01";

/** A day key: `YYYY-MM-DD`, a date that exists, from 1900 on (a phone that woke up in 1970 still sang that day). */
function validDay(k) {
  const m = typeof k === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(k) : null;
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}
/** A day that earns or costs a rest day: from 2000 on (a clock that woke up in 1970 is no part of a run). */
const restDay = (k) => validDay(k) && k >= REST_FROM;

/** The day after a day key. */
function dayAfter(k) {
  const [y, mo, d] = k.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10);
}

/** The documented rule for a day that counts (practice-days.js counts): a take, a minute, or a saved rating. */
const counted = (row) => !!row && ((Number(row.n) || 0) > 0 || (Number(row.sec) || 0) >= 60 || !!row.saved);
const isRow = (x) => !!x && typeof x === "object" && !Array.isArray(x);
/** The plan a row records, as an order: none (an older build's row), free, Pro. */
const planRank = (row) => (row.pro === true ? 2 : row.pro === false ? 1 : 0);
/** The cap of a row's plan; a row with none takes the device's (`cap`). */
const capOf = (row, cap) => (row.pro === true ? 3 : row.pro === false ? 2 : cap);

/**
 * The bank an older build kept, lived again as that build's device lived it, day by day: one rest day to start; a
 * covered day costs one, practised or not (it gave none back); a practised day of any date counts, and every sixth
 * earns one below the cap of the plan `planOf` gives it; what is owed is let go on a practised day.
 */
function olderBank(rows, spent, planOf) {
  const sang = new Set(Object.keys(rows).filter((k) => counted(rows[k])));
  const covered = new Set(spent);
  let bank = 1;
  let sung = 0;
  for (const k of [...new Set([...sang, ...covered])].sort()) {
    if (covered.has(k)) bank -= 1;
    if (!sang.has(k)) continue;
    sung += 1;
    if (sung % 6 === 0 && bank < (planOf(k) ? 3 : 2)) bank += 1;
    bank = Math.max(0, bank);
  }
  return Math.max(0, bank);
}

/**
 * An older build's copy, read once: its counted rows with no plan get the plan that gives its bank back under the
 * rule it was kept by (olderBank), free for all, else Pro for all, else free. A copy already stamped, or with no
 * bank to go by, keeps its rows as they are.
 */
function stampRows(ledger, rows, spent) {
  const bank = obj(obj(ledger).rest).bank;
  if (obj(ledger).stamped || typeof bank !== "number" || !Number.isFinite(bank)) return;
  const bare = Object.keys(rows).filter((k) => counted(rows[k]) && typeof rows[k].pro !== "boolean");
  const target = Math.max(0, Math.floor(bank));
  const as = (pro) => (k) => (typeof rows[k].pro === "boolean" ? rows[k].pro : pro);
  const pro = olderBank(rows, spent, as(false)) !== target && olderBank(rows, spent, as(true)) === target;
  for (const k of bare) rows[k].pro = pro;
}

/** One copy as the rules read it: rows under real day keys, the rest days spent from its first practice day on. */
function readCopy(ledger) {
  const src = obj(obj(ledger).days);
  const rows = {};
  for (const k of Object.keys(src)) if (validDay(k)) rows[k] = isRow(src[k]) ? { ...src[k] } : {};
  const first = Object.keys(rows).filter((k) => restDay(k) && counted(rows[k])).sort()[0];
  const spent = list(obj(obj(ledger).rest).used).filter((k) => validDay(k) && first !== undefined && k >= first);
  stampRows(ledger, rows, spent);
  return { rows, spent, backfilled: !!obj(ledger).backfilled };
}

/** The routine a day shows: the longest size this build knows, then any size, then by text. */
function routineRank(row) {
  const len = typeof row.len === "string" ? row.len : "";
  const track = typeof row.track === "string" ? row.track : "";
  return [len in LEN_RANK ? LEN_RANK[len] : -1, len, track];
}
const before3 = (x, y) => x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2];

/** Several devices' rows of one day as the rules merge them. */
function oracleRow(rows) {
  const most = (f) => Math.max(0, ...rows.map((r) => Number(r[f]) || 0));
  const ids = [...new Set(rows.flatMap((r) => list(r.ex)).filter((id) => typeof id === "string"))].sort();
  const out = { sec: most("sec"), n: most("n"), ex: ids.slice(0, EX_CAP) };
  if (rows.some((r) => r.saved)) out.saved = true;
  if (most("basics")) out.basics = most("basics");
  const plan = Math.max(...rows.map(planRank));
  if (plan) out.pro = plan === 2;
  const best = rows.reduce((b, r) => (before3(routineRank(b), routineRank(r)) ? r : b));
  const [, len, track] = routineRank(best);
  if (len) out.len = len;
  if (track) out.track = track;
  return out;
}

/**
 * The rest record a merge must give, as one device that lived the merged days in calendar order would hold it,
 * by what record() and read() do: it starts with one rest day; on a practised day (from 2000 to tomorrow) record()
 * counts the day, every sixth earns one below the cap of the plan that day was practised on (a row with none: the
 * device merging's, `cap`), and what the device owed is let go; on a covered day it did not practise, read() spent
 * one. A covered day after tomorrow, or one practised after all, costs nothing.
 */
function oracleRest(rows, spent, cap, today) {
  const end = dayAfter(today);
  const sang = new Set(Object.keys(rows).filter((k) => restDay(k) && counted(rows[k]) && k <= end));
  const covered = new Set(spent.filter((k) => k <= end));
  const days = [...sang, ...covered].sort();
  let bank = 1;
  let sung = 0;
  for (let k = days[0]; k && k <= days[days.length - 1]; k = dayAfter(k)) {
    if (sang.has(k)) {
      sung += 1;
      if (sung % 6 === 0 && bank < capOf(rows[k], cap)) bank += 1;
      bank = Math.max(0, bank);
    } else if (covered.has(k)) {
      bank -= 1;
    }
  }
  return { bank: Math.max(0, bank), earnedAt: 6 * Math.floor(sung / 6), used: [...new Set(spent)].sort() };
}

/** Several copies merged as the rules say, on a device of plan `pro` whose today is `today`. */
function oracleLedger(copies, pro, today) {
  const read = copies.map(readCopy);
  const keys = [...new Set(read.flatMap((c) => Object.keys(c.rows)))];
  const days = Object.fromEntries(keys.map((k) => [k, oracleRow(read.filter((c) => c.rows[k]).map((c) => c.rows[k]))]));
  const spent = read.flatMap((c) => c.spent);
  return { v: 1, days, rest: oracleRest(days, spent, pro ? 3 : 2, today), backfilled: read.some((c) => c.backfilled), stamped: true };
}

/** A log as the rules keep it: each entry once (by canonical text), newest first, then by that text, to the cap. */
function oracleLog(entries, cap) {
  const byText = new Map();
  for (const e of list(entries)) if (e && !byText.has(canon(e))) byText.set(canon(e), e);
  const order = (x, y) => Date.parse(y.at) - Date.parse(x.at) || (canon(x) < canon(y) ? -1 : 1);
  return [...byText.values()].sort(order).slice(0, cap);
}

/* —— Day ledgers, written by VTDays itself, this build's or the older one's —— */

const LENS = ["min", "ess", "class", "short", "long"];
const TRACKS = ["singing", "vocal"];
/** `h:m` of day `i` after 1 September 2026; noon by default, which keeps a DST change from moving the date. */
const at = (i, h = 12, m = 0) => new Date(2026, 8, 1 + i, h, m).getTime();
const noon = (i) => at(i);
const keyOf = (i) => VTDays.dayKey(new Date(noon(i)));
/** Day `i` of a day key (the inverse of keyOf). */
const indexOf = (k) => Math.round((Date.UTC(...k.split("-").map((n, j) => Number(n) - (j === 1 ? 1 : 0))) - Date.UTC(2026, 8, 1)) / 864e5);
const exId = (n) => `ex-${String(int(n, 0, 99)).padStart(2, "0")}`;
/** Where the law merges run: after every generated day, also a learner's 900 (MERGE_DAY). */
const MERGE_DAY = 1200;

/** Run `fn` on a window `w` as a device on plan `pro`, at `clock`. */
function onDevice(w, pro, clock, fn) {
  w.plan.pro = !!pro;
  w.clock.now = clock;
  return fn();
}

/** A few seconds sung on device `w`: a take on the day the clock reads, or on `day` (a take rated later). */
const take = (w, exerciseId, sec = 45, extra = {}) => w.win.VTDays.record({ exerciseId, sec, ...extra });

/** The takes of one step: the day's first may read free while Pro (`flicker`), the plan may change after it. */
function sing(s, w) {
  list(s.ex).forEach((n, i) => {
    // The licence still being checked at page load: the day's first take reads free while the learner is Pro.
    const flicker = !!s.flicker && i === 0 && w.plan.pro;
    if (flicker) w.plan.pro = false;
    take(w, exId(n));
    if (flicker) w.plan.pro = true;
    // A purchase, or a trial ending, between two takes of one day.
    if (s.midFlip && i === 0) w.plan.pro = !w.plan.pro;
  });
}

/** Sessions on a wrong clock: one set 2 to 4 days ahead, and a flight west (00:30 at home, then 19:30 the evening before). */
function wrongClock(s, today, w) {
  if (s.ahead) {
    w.clock.now = noon(today + int(s.ahead, 2, 4));
    take(w, "ahead-take", 90);
  }
  if (s.west) {
    w.clock.now = at(today + 1, 0, 30);
    take(w, "night-take", 90);
    w.clock.now = at(today, 19, 30);
    take(w, "evening-take", 90);
  }
}

/**
 * One day of a device: the plan may change first (a purchase, a trial ending), days skipped (one of them opened,
 * which spends rest early), the clock set back or ahead or carried west, a take sung up to five days before and
 * rated now, takes, basics.
 */
function playStep(step, day, w = env) {
  const s = obj(step);
  if (s.flip) w.plan.pro = !w.plan.pro;
  const gap = int(s.gap, 0, 6);
  if (gap && s.open) {
    w.clock.now = noon(day + gap - 1);
    w.win.VTDays.read();
  }
  // A clock set back: today reads earlier than the last day this device sang on.
  const today = Math.max(0, day + gap - int(s.back, 0, 3));
  wrongClock(s, today, w);
  w.clock.now = noon(today);
  const late = int(s.late, 0, 5);
  if (late && today >= late) take(w, "late-take", 30, { saved: true, day: keyOf(today - late) });
  sing(s, w);
  const basics = list(s.basics);
  if (basics.length) w.win.VTDays.markBasics({ len: LENS[int(basics[0], 0, 4)], track: TRACKS[int(basics[1], 0, 1)] });
  return today + 1;
}

/** A long learner: a day, then `blocks` of one day missed (a rest day spent) and six practised. */
function playCycle(blocks, day, w = env) {
  let d = day;
  const practise = () => {
    w.clock.now = noon(d);
    take(w, "s4-lip-trills", 90);
    d += 1;
  };
  practise();
  for (let b = 0; b < blocks; b += 1) {
    d += 1;
    for (let i = 0; i < 6; i += 1) practise();
  }
  return d;
}

/** Saved takes from before the ledger existed, `past` days before 1 September: the first read backfills them. */
const progressOf = (past) => ({ "s4-lip-trills": { history: list(past).map((n) => ({ at: new Date(noon(-int(n, 1, 60))).toISOString(), durationSec: 120, score: 3 })) } });

const CYCLES = new Map();
/**
 * The ledger a long learner's cycle leaves on window `w`, from no ledger: played once for each build, plan, length
 * and saved takes, since playing it again gives the same ledger (the clock is set for every take). The day it ends on.
 */
function cycleOn(blocks, w) {
  const key = `${w === older ? "older" : "this"} ${w.plan.pro} ${blocks} ${JSON.stringify(w.store.progress)}`;
  if (!CYCLES.has(key)) {
    w.store.days = null;
    const day = playCycle(blocks, 0, w);
    CYCLES.set(key, { day, days: JSON.stringify(w.store.days) });
  }
  const c = CYCLES.get(key);
  w.store.days = JSON.parse(c.days);
  return c.day;
}

/** The ledger the shared steps leave on one build and starting plan, as text, the day they reach and the plan they end on. */
function sharedState(f, pro, memo, w) {
  const key = `${w === older ? "older" : "this"} ${pro}`;
  if (!memo[key]) {
    w.plan.pro = pro;
    w.store.days = null;
    let day = f.cycle ? cycleOn(int(f.cycle, 0, 140), w) : 0;
    for (const step of list(f.shared)) day = playStep(step, day, w);
    memo[key] = { day, pro: w.plan.pro, days: w.store.days ? JSON.stringify(w.store.days) : null };
  }
  return memo[key];
}

const JUNK_KEYS = ["2026-02-31", "2026-9-01", "zzz", "__proto__", "1999-12-31", "2026-13-01", "", "0000-01-01"];
const JUNK_ROWS = [null, [], "x", 5, { n: "abc" }, { sec: 90, n: 1, ex: "x", pro: "yes" }, { sec: 120, n: 2, ex: ["ex-01"], saved: true, pro: true }];
const JUNK_USED = [42, null, "2026-9-1", "2026-13-01", "2026-08-01", "2026-09-05x", "2031-01-01", { a: 1 }, "2026-09-03", "2026-09-10"];

/** Put a value under a key as JSON would, "__proto__" included. */
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });

/**
 * A ledger as a broken writer leaves it: junk day keys and rows, a real day's row replaced, junk in the spent list,
 * 300 more ids on a day, the rest record in the wrong shape, rows with no plan in a copy that says it is stamped.
 */
function spoil(ledger, junk) {
  if (!ledger) return ledger;
  const j = obj(junk);
  const days = obj(ledger.days);
  for (const [k, r] of list(j.keys).map(list)) put(days, JUNK_KEYS[int(k, 0, JUNK_KEYS.length - 1)], copy(JUNK_ROWS[int(r, 0, JUNK_ROWS.length - 1)]));
  for (const [d, r] of list(j.rows).map(list)) put(days, keyOf(int(d, 0, 40)), copy(JUNK_ROWS[int(r, 0, JUNK_ROWS.length - 1)]));
  const real = Object.keys(days).filter(restDay).sort().pop();
  if (j.ids && real && isRow(days[real])) days[real].ex = [...list(days[real].ex), ...Array.from({ length: 300 }, (_, i) => `zz-${String(i).padStart(3, "0")}`)];
  if (isRow(ledger.rest) && Array.isArray(ledger.rest.used)) ledger.rest.used.push(...list(j.used).map((u) => copy(JUNK_USED[int(u, 0, JUNK_USED.length - 1)])));
  const shape = int(j.rest, 0, 3);
  if (shape === 1) ledger.rest = [];
  if (shape === 2) ledger.rest = { ...obj(ledger.rest), used: "x" };
  if (shape === 3) delete ledger.rest;
  if (j.unflag) Object.values(days).forEach((row) => isRow(row) && delete row.pro);
  return ledger;
}

/** The index of the last day a ledger counts (-1 for none). */
function lastSung(ledger) {
  const days = obj(obj(ledger).days);
  return Object.keys(days).filter((k) => restDay(k) && counted(days[k])).reduce((n, k) => Math.max(n, indexOf(k)), -1);
}

/**
 * A device's ledger as the app leaves it after the shared steps and then its own, with the plan and the day it
 * ends on and a copy of itself from `snap` steps in; then spoiled if the device says so. A `legacy` device runs the
 * older build throughout and also keeps what that build showed. The clock ends on the device's last step, or on the
 * last day it sang if that is later (sung ahead, or before the clock went back), and the app is opened then. The
 * shared part is played once per build and starting plan and each device goes on from a copy of it (`memo`).
 */
function deviceLedger(f, device, memo = {}) {
  const d = obj(device);
  const w = d.legacy ? older : env;
  const start = sharedState(f, !!d.pro, memo, w);
  w.plan.pro = start.pro;
  w.store.days = start.days ? JSON.parse(start.days) : null;
  let day = start.day;
  let then = w.store.days;
  list(d.steps).forEach((step, i) => {
    day = playStep(step, day, w);
    if (i + 1 === int(d.snap, 0, 99)) then = w.store.days;
  });
  const end = Math.max(day - 1, lastSung(w.store.days));
  w.clock.now = noon(end);
  if (w.store.days) w.win.VTDays.read();
  const own = w.store.days;
  const run = { own, then, pro: w.plan.pro, today: keyOf(end), clock: noon(end), legacy: !!d.legacy, junk: !!d.junk };
  run.clockWrong = [...list(f.shared), ...list(d.steps)].some((s) => obj(s).back || obj(s).ahead || obj(s).west);
  if (d.legacy && own) run.shown = onDevice(older, run.pro, run.clock, () => seen(own, run.today, older));
  run.ledger = d.junk ? spoil(copy(own), d.junk) : own;
  return run;
}

/*
 * A step of a learner who practises most days (`steady`) or one who often skips. A steady one fills the bank to
 * its cap, where an earned rest day is not banked; a late rating mostly follows a skipped day, which a rest day
 * covered: that day is then both spent and practised, and given back. Now and then the plan changes, the clock is
 * wrong or the learner flies west.
 */
const genStep = (r, steady = false) => {
  const gap = r.pick(steady ? [0, 0, 0, 0, 0, 0, 0, 0, 1, 1] : [0, 0, 0, 0, 0, 1, 1, 1, 2, 3]);
  const s = { gap, ex: r.array(steady ? 1 : 0, r.bool(0.12) ? 15 : 3, () => r.int(0, 29)) };
  if (r.bool(gap ? 0.3 : 0.05)) s.late = r.bool(0.7) ? 1 : r.int(2, 5);
  if (r.bool(0.2)) s.open = true;
  if (r.bool(0.3)) s.basics = [r.int(0, 4), r.int(0, 1)];
  if (r.bool(0.08)) s.flip = true;
  return perturb(r, s);
};
// The clock set back or ahead, a flight west, the plan changing for one take or in the middle of a day.
const perturb = (r, s) => {
  if (r.bool(0.03)) s.back = r.int(1, 3);
  if (r.bool(0.02)) s.ahead = r.int(2, 4);
  if (r.bool(0.02)) s.west = true;
  if (r.bool(0.05)) s.flicker = true;
  if (r.bool(0.03)) s.midFlip = true;
  return s;
};
const genSteps = (r, most) => {
  const steady = r.bool(0.5);
  return r.array(0, most, (q) => genStep(q, steady));
};
const genJunk = (r) => ({
  keys: r.array(0, 3, () => [r.int(0, JUNK_KEYS.length - 1), r.int(0, JUNK_ROWS.length - 1)]),
  rows: r.array(0, 1, () => [r.int(0, 40), r.int(0, JUNK_ROWS.length - 1)]),
  used: r.array(0, 4, () => r.int(0, JUNK_USED.length - 1)),
  ids: r.bool(0.2),
  rest: r.pick([0, 0, 0, 1, 2, 3]),
  unflag: r.bool(0.2)
});
const genDevice = (r, most = 8) => {
  const d = { pro: r.bool(), steps: genSteps(r, most), snap: r.int(0, most) };
  if (r.bool(0.1)) d.junk = genJunk(r);
  if (r.bool(0.15)) d.legacy = true;
  return d;
};

/*
 * A triple is three devices picked from a family: one shared history (days synced before: now and then saved takes
 * from before the ledger, or about 900 days with more than 120 rest days spent) and six devices that went on from
 * it, each on its own plan and some on the older build. Five triples are drawn from each family, so a family's
 * ledgers are built once for five triples, and two devices of one triple often hold the same days on different
 * plans or went on to the same day with different exercises and routines.
 */
const FAMILY = 6;
const PER_FAMILY = 5;
const genDaysFamily = (r) => {
  const f = { shared: genSteps(r, 14), devices: Array.from({ length: FAMILY }, () => genDevice(r)) };
  if (r.bool(0.15)) f.past = r.array(1, 20, () => r.int(1, 40));
  if (r.bool(0.004)) f.cycle = r.pick([121, 125]);
  return f;
};
const genPick = (r) => [r.int(0, FAMILY - 1), r.int(0, FAMILY - 1), r.int(0, FAMILY - 1)];

const built = new WeakMap();
/**
 * Build once per object: a family's ledgers or bags, a triple's three. A shrunk script can lose its family or have
 * it cut down; whatever is left is read as a fresh, possibly empty, family, so every smaller shape still builds and
 * the shrinker only ever keeps a script that breaks the law, never one that breaks this harness.
 */
function cached(key, make) {
  const k = obj(key);
  if (!built.has(k)) built.set(k, make(k));
  return built.get(k);
}

/** Every device of a family, played with the family's saved takes in storage for the first read to backfill. */
function playFamily(f, each) {
  env.store.progress = older.store.progress = f.past ? progressOf(f.past) : null;
  const memo = {};
  try {
    return Array.from({ length: FAMILY }, (_, i) => obj(list(f.devices)[i])).map((d) => each(d, deviceLedger(f, d, memo)));
  } finally {
    env.store.progress = older.store.progress = null;
  }
}

/** A family's six devices and what each wrote. */
function familyLedgers(family) {
  return cached(family, (f) => {
    const runs = playFamily(f, (d, run) => ({ d, run }));
    return { devices: runs.map((x) => x.d), runs: runs.map((x) => x.run), ledgers: runs.map((x) => x.run.ledger) };
  });
}

/** The three devices a triple picks from its family. */
function picked(t, all) {
  return [0, 1, 2].map((i) => all[int(list(obj(t).pick)[i], 0, FAMILY - 1)]);
}

/** A triple's three ledgers, the devices that wrote them and how. */
function ledgersOf(t) {
  return cached(t, () => {
    const f = familyLedgers(obj(t).family);
    return { devices: picked(t, f.devices), runs: picked(t, f.runs), ledgers: picked(t, f.ledgers) };
  });
}

/** Run `fn` as a device of this build on the given plan merges, on MERGE_DAY. */
const onPlan = (pro, fn, clock = noon(MERGE_DAY)) => onDevice(env, pro, clock, fn);
const MERGE_TODAY = () => keyOf(MERGE_DAY);

const daysOf = (ledger) => obj(obj(ledger).days);
const usedOf = (ledger) => list(obj(obj(ledger).rest).used);

/** Every id of a day kept up to the cap, the first in id order; nothing foreign, nothing twice. */
function exKept(k, x, y, r) {
  const union = [...new Set([...list(x.ex), ...list(y.ex)].filter((id) => typeof id === "string"))].sort();
  const kept = list(r.ex);
  if (new Set(kept).size !== kept.length || kept.some((id) => !union.includes(id))) return `day ${k}: ids ${canon(kept)} not drawn once from ${canon(union)}`;
  const want = union.slice(0, EX_CAP);
  return canon([...kept].sort()) === canon(want) ? true : `day ${k}: kept ${kept.length} ids, the first ${EX_CAP} in id order are ${want.length}`;
}

/** A day of both sides, merged, keeps what either had. */
function dayKept(k, x, y, r) {
  if (!r) return `day ${k} is gone`;
  if ((counted(x) || counted(y)) && !counted(r)) return `day ${k} was practised and no longer counts: ${canon(r)}`;
  for (const f of ["sec", "n", "basics"]) {
    if ((Number(r[f]) || 0) < Math.max(Number(x[f]) || 0, Number(y[f]) || 0)) return `day ${k}: ${f} fell to ${r[f]}`;
  }
  if ((x.saved || y.saved) && !r.saved) return `day ${k}: the saved rating is gone`;
  if (planRank(r) < Math.max(planRank(x), planRank(y))) return `day ${k}: the plan it was practised on is gone: ${canon(r)}`;
  const routines = [x, y].map((s) => canon({ len: s.len, track: s.track }));
  if (!routines.includes(canon({ len: r.len, track: r.track }))) return `day ${k}: routine ${canon(r)} is neither side's ${routines.join(" ")}`;
  return exKept(k, x, y, r);
}

/** No lost take: every real day, every id up to the cap, every rest day a copy could have spent. */
function nothingLost(a, b, m) {
  const A = readCopy(a);
  const B = readCopy(b);
  for (const k of new Set([...Object.keys(A.rows), ...Object.keys(B.rows)])) {
    const v = dayKept(k, obj(A.rows[k]), obj(B.rows[k]), daysOf(m)[k]);
    if (v !== true) return v;
  }
  const spent = new Set(usedOf(m));
  const lost = [...A.spent, ...B.spent].filter((d) => !spent.has(d));
  return lost.length ? `rest days spent are gone: ${canon(lost)}` : true;
}

/** No minted rest: the bank, the count it reached and the days spent are the rules' own, and the bank is 0 to 3. */
function nothingMinted(a, b, m, pro) {
  if (!a && !b) return m === a ? true : `nothing merged with nothing gave ${canon(m)}`;
  const want = oracleLedger([a, b].filter(Boolean), pro, MERGE_TODAY()).rest;
  const bank = obj(obj(m).rest).bank;
  if (!Number.isInteger(bank) || bank < 0 || bank > 3) return `bank ${canon(bank)} is not a count of rest days`;
  return same(`the rest record against the rules' on a ${pro ? "Pro" : "free"} device`, obj(m).rest, want);
}

/** What a learner sees of a ledger on a day, on window `w`: the summary's figures and every day's state since the first. */
function seen(ledger, today, w = env) {
  w.store.days = copy(ledger);
  const D = w.win.VTDays;
  const s = D.summary({ today });
  const first = Object.keys(daysOf(ledger)).filter(restDay).sort()[0] || today;
  const states = D.span(first < today ? first : today, today, { today }).map((d) => d.state);
  return copy({
    bank: s.rest.bank, streak: s.streak, best: s.best, practiceDays: s.practiceDays, weekDays: s.weekDays,
    week: s.week.map((d) => d.state), minutes: s.minutes, comeback: s.comeback, daysAway: s.daysAway, states
  });
}

/** read() of a copy a sync just installed: nothing more to write (a write schedules the next sync, and so on). */
function quietRead(label, ledger) {
  env.store.days = copy(ledger);
  const before = env.count.days;
  VTDays.read();
  return env.count.days === before ? true : `read() wrote again after ${label}: ${canon(obj(env.store.days).rest)} over ${canon(obj(ledger).rest)}`;
}


/** A device of this build: its ledger merged with an earlier copy of itself, and with itself, shows what it shows. */
/** How many devices the one-device law compared, of each build, and how many of them a sync brought rest days. */
const oneDevice = { own: 0, older: 0, moreRest: 0 };

/**
 * What a learner sees after a sync, against what they saw before it, when the sync may bring up to `extra` rest days
 * the device did not hold: the practice is the same, a day's state changes only from missed to rest, and the bank
 * plus the days it newly covers is up by at most `extra`. With none to bring, nothing changes.
 */
function atMostMore(label, was, now, extra) {
  if (!extra || same(label, was, now) === true) return same(label, was, now);
  oneDevice.moreRest += 1;
  const fixed = ["practiceDays", "minutes", "weekDays", "daysAway"].find((k) => was[k] !== now[k]);
  if (fixed) return `${label}: ${fixed} ${was[fixed]} became ${now[fixed]}`;
  const moved = (a, b) => a.length !== b.length || a.some((s, i) => s !== b[i] && !(s === "missed" && b[i] === "rest"));
  if (moved(was.states, now.states) || moved(was.week, now.week)) return same(`${label}: a day other than a missed one changed`, was, now);
  const covered = now.states.filter((s, i) => s !== was.states[i]).length;
  const gained = now.bank + covered - was.bank;
  if (gained < 0 || gained > extra) return `${label}: bank ${was.bank} became ${now.bank} with ${covered} days newly covered, at most ${extra} more allowed`;
  return now.streak >= was.streak && now.best >= was.best ? true : same(`${label}: a run got shorter`, was, now);
}

/**
 * A sync's copy installed, read once (which may cover the days just missed with a rest day the sync brought), then
 * the next sync with what that read left: its read writes nothing, so the syncs stop.
 */
function settles(label, ledger) {
  env.store.days = copy(ledger);
  VTDays.read();
  const again = env.store.days;
  return quietRead(label, DM(again, again));
}

/**
 * A device of this build: its ledger merged with an earlier copy of itself, and with itself, shows what it shows,
 * and read() of the merged copy writes nothing. A device whose clock was wrong (set back or ahead, flown west) may
 * have recorded a later day before an earlier one: the merge may then hold one rest day more (F3, generous by
 * choice, stated in docs/41 QA-99), which read() may spend on the days just missed, once.
 */
function asTheDeviceShows(t, run) {
  const on = (fn) => onDevice(env, run.pro, run.clock, fn);
  const merged = (name, x) => once(t, `one:${name}`, () => on(() => DM(run.own, x)));
  const shown = on(() => seen(run.own, run.today));
  const extra = run.clockWrong ? 1 : 0;
  const quiet = extra ? settles : quietRead;
  return all(
    atMostMore("the device against merge(now, an earlier copy of itself)", shown, on(() => seen(merged("then", run.then), run.today)), extra),
    atMostMore("the device against merge(now, now)", shown, on(() => seen(merged("now", run.own), run.today)), extra),
    on(() => quiet("merge(now, now)", merged("now", run.own))),
    on(() => quiet("merge(now, an earlier copy)", merged("then", run.then)))
  );
}

/** Days an older build charged a rest day for and that count as practised (it gave none back; this build does, M1). */
function refunds(ledger, today) {
  const { rows, spent } = readCopy(ledger);
  return [...new Set(spent)].filter((k) => k <= dayAfter(today) && restDay(k) && counted(rows[k])).length;
}

/**
 * A device of the older build (F1): this build's first read shows what that build showed; its first sync with its
 * own copy, or an earlier one, too, but for the rest days that build charged on days later rated practised, each
 * given back (M1) and maybe spent on the days just missed (F8: atMostMore), and F3's one for a wrong clock; and the
 * sync after settles.
 */
function asTheOlderBuildShowed(t, run) {
  const on = (fn) => onDevice(env, run.pro, run.clock, fn);
  const first = on(() => seen(run.own, run.today));
  const stamped = env.store.days;
  const synced = (name, x) => once(t, `older:${name}`, () => on(() => DM(stamped, x)));
  // The rest days given back, and one more for a device whose clock was wrong (F3, as on this build).
  const back = refunds(run.own, run.today) + (run.clockWrong ? 1 : 0);
  return all(
    same("what the older build showed against this build's first read", run.shown, first),
    atMostMore("what the older build showed against the first sync with its own copy", run.shown, on(() => seen(synced("now", run.own), run.today)), back),
    atMostMore("what the older build showed against the first sync with an earlier copy", run.shown, on(() => seen(synced("then", run.then), run.today)), back),
    on(() => settles("the first sync", synced("now", run.own)))
  );
}

/**
 * The same as one device, for the first device of a triple: its own ledger (this build's or the older one's), not
 * one a broken writer spoiled. Every device counts here, the older build's included.
 */
function sameAsOneDevice(t) {
  const { runs } = ledgersOf(t);
  const run = runs[0];
  if (!run.own || run.junk) return true;
  oneDevice[run.legacy ? "older" : "own"] += 1;
  return run.legacy ? asTheOlderBuildShowed(t, run) : asTheDeviceShows(t, run);
}

const DM = (x, y) => VTDays.merge(x, y);

/** The merges the laws compare, each worked out once per script, on the plan of the device merging (`merger`). */
function dayMerges(t) {
  const { ledgers } = ledgersOf(t);
  const [a, b, c] = ledgers;
  const on = (name, fn) => once(t, name, () => onPlan(obj(t).merger, fn));
  const ab = () => on("ab", () => DM(a, b));
  return {
    a, b, c, ab,
    ba: () => on("ba", () => DM(b, a)),
    abc: () => on("ab,c", () => DM(ab(), c)),
    bca: () => on("a,bc", () => DM(a, DM(b, c))),
    aa: () => on("aa", () => DM(a, a)),
    mm: () => on("mm", () => DM(ab(), ab()))
  };
}

const DAYS_LAWS = {
  commutative: (t) => {
    const m = dayMerges(t);
    return same("merge(a, b) against merge(b, a)", m.ab(), m.ba());
  },
  associative: (t) => {
    const m = dayMerges(t);
    return same("merge(merge(a, b), c) against merge(a, merge(b, c))", m.abc(), m.bca());
  },
  idempotent: (t) => {
    const m = dayMerges(t);
    const want = m.a ? oracleLedger([m.a], obj(t).merger, MERGE_TODAY()) : m.a;
    return all(same("merge(a, a) against the rules' ledger of a", m.aa(), want), same("merge(m, m) against m = merge(a, b)", m.mm(), m.ab()));
  },
  "no lost take": (t) => {
    const m = dayMerges(t);
    return nothingLost(m.a, m.b, m.ab());
  },
  "no minted rest": (t) => {
    const m = dayMerges(t);
    return nothingMinted(m.a, m.b, m.ab(), obj(t).merger);
  },
  "the same as one device": sameAsOneDevice
};

/* —— Logs —— */

// Two spellings of one moment each, so entries of the same moment are not always the same text.
const AT = ["2026-11-10T10:00:00.000Z", "2026-11-10T10:00:00Z", "2026-11-10T09:00:00.000Z", "2026-11-11T08:30:00.000Z", "2026-11-11T08:30:00.000+00:00"];
const NOTES = ["", "ok", "tight"];

/** An entry from a pool spec, its keys in the order `order` picks. */
function entryOf(spec, order) {
  const s = obj(spec);
  const fields = { at: AT[int(s.at, 0, AT.length - 1)], seconds: int(s.s, 0, 9) };
  if (s.note !== undefined) fields.note = NOTES[int(s.note, 0, NOTES.length - 1)];
  if (s.week !== undefined) fields.week = int(s.week, 1, 12);
  const keys = Object.keys(fields);
  const rot = int(order, 0, 99) % keys.length;
  const ordered = [...keys.slice(rot), ...keys.slice(0, rot)];
  if (int(order, 0, 99) % 2) ordered.reverse();
  return Object.fromEntries(ordered.map((k) => [k, fields[k]]));
}

/** A side's log: picks from the shared pool, each with its own key order. */
const logOf = (pool, picks) => list(picks).map((p) => entryOf(list(pool)[int(list(p)[0], 0, Math.max(0, list(pool).length - 1))], list(p)[1]));

const genSpec = (r) => {
  const s = { at: r.int(0, AT.length - 1), s: r.int(0, 3) };
  if (r.bool(0.3)) s.note = r.int(0, NOTES.length - 1);
  if (r.bool(0.3)) s.week = r.int(1, 4);
  return s;
};
const genPicks = (r, n) => r.array(0, n, () => [r.int(0, 9), r.int(0, 5)]);
const genLogTriple = (r) => ({ cap: r.int(1, 7), pool: r.array(1, 10, genSpec), sides: [genPicks(r, 8), genPicks(r, 8), genPicks(r, 8)] });

const logsOf = (t) => [0, 1, 2].map((i) => logOf(obj(t).pool, list(obj(t).sides)[i]));
const logCap = (t) => int(obj(t).cap, 1, 99);
const L = (x, y, cap) => VTSync.mergeLog(x, y, cap);

/** x before y in the merged order: newer first, then canonical text. */
function before(x, y) {
  const dx = Date.parse(x.at);
  const dy = Date.parse(y.at);
  return dx > dy || (dx === dy && canon(x) < canon(y));
}

/**
 * No lost entry: each entry once, newest first; every entry left out comes after every one kept (older, or of the
 * same moment with a larger canonical text), so the cap drops the same entries whichever side held them.
 */
function logKept(a, b, cap, m) {
  const union = new Map([...a, ...b].map((e) => [canon(e), e]));
  const kept = list(m).map(canon);
  if (new Set(kept).size !== kept.length) return `an entry is kept twice: ${canon(m)}`;
  if (kept.some((k) => !union.has(k))) return `an entry neither side had: ${canon(m)}`;
  if (kept.length !== Math.min(cap, union.size)) return `${kept.length} kept of ${union.size} with cap ${cap}: ${canon(m)}`;
  for (let i = 1; i < m.length; i += 1) if (!before(m[i - 1], m[i])) return `out of order at ${i}: ${canon(m)}`;
  const left = [...union].filter(([k]) => !kept.includes(k)).map(([, e]) => e);
  const newer = left.find((e) => m.length && before(e, m[m.length - 1]));
  return newer ? `${canon(newer)} was left out, though it comes before the last entry kept: ${canon(m)}` : true;
}

const LOG_LAWS = {
  commutative: (t) => {
    const [a, b] = logsOf(t);
    return same("mergeLog(a, b) against mergeLog(b, a)", L(a, b, logCap(t)), L(b, a, logCap(t)));
  },
  associative: (t) => {
    const [a, b, c] = logsOf(t);
    const cap = logCap(t);
    return same("mergeLog(mergeLog(a, b), c) against mergeLog(a, mergeLog(b, c))", L(L(a, b, cap), c, cap), L(a, L(b, c, cap), cap));
  },
  idempotent: (t) => {
    const [a, b] = logsOf(t);
    const cap = logCap(t);
    const m = L(a, b, cap);
    return all(same("mergeLog(a, a) against the rules' log of a", L(a, a, cap), oracleLog(a, cap)), same("mergeLog(m, m) against m", L(m, m, cap), m));
  },
  "no lost take": (t) => {
    const [a, b] = logsOf(t);
    return logKept(a, b, logCap(t), L(a, b, logCap(t)));
  }
};

/* —— Whole bags: days, the loop's memory, reviews, held notes and achievements —— */

const SEEDS = ["a1", "b2", "c3", null];
const TIERS = [null, "min", "ess", "class"];
const GOALS = ["2-3", "3-5", "5-7"];
const CHOSEN = [null, "2026-11-01T09:00:00.000Z", "2026-11-01T09:00:00Z", "2026-11-02T09:00:00.000Z"];
const DAYS = ["2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06"];
const KINDS = ["card", "stat"];
const pickOf = (pool, i) => pool[int(i, 0, pool.length - 1)];

/** Surprises in the form the loop keeps them: one a day, in day order. */
function surprisesOf(specs) {
  const byDay = new Map();
  list(specs).forEach((s) => {
    const day = pickOf(DAYS, list(s)[0]);
    if (!byDay.has(day)) byDay.set(day, { day, kind: pickOf(KINDS, list(s)[1]), id: `c0${int(list(s)[2], 0, 3)}` });
  });
  return [...byDay.values()].sort((x, y) => (x.day < y.day ? -1 : 1));
}

/** A loop memory in the form the app keeps it (a broken one without a seed), its keys in an order `order` picks. */
function loopOf(spec) {
  const s = obj(spec);
  const chosen = (i) => pickOf(CHOSEN, i);
  const fields = {
    v: 1, seed: pickOf(SEEDS, s.seed), tier: pickOf(TIERS, s.tier), tierAt: chosen(s.tierAt), goal: pickOf(GOALS, s.goal), goalAt: chosen(s.goalAt),
    ms: [...new Set(list(s.ms).map((n) => [1, 3, 7, 14][int(n, 0, 3)]))].sort((x, y) => x - y),
    cards: Object.fromEntries(list(s.cards).map((c) => [`c0${int(list(c)[0], 0, 3)}`, pickOf(DAYS, list(c)[1])])),
    surprises: surprisesOf(s.surprises), since: 0, comebacks: [...new Set(list(s.comebacks).map((d) => pickOf(DAYS, d)))].sort(),
    completions: int(s.completions, 0, 9), pathOff: !!s.pathOff, pathOffAt: chosen(s.pathOffAt)
  };
  const keys = Object.keys(fields);
  const rot = int(s.order, 0, 99) % keys.length;
  return Object.fromEntries([...keys.slice(rot), ...keys.slice(0, rot)].map((k) => [k, fields[k]]));
}

const genLoop = (r) => ({
  seed: r.pick([0, 1, 2, 0, 1, 2, 3]), tier: r.int(0, 3), tierAt: r.int(0, 3), goal: r.int(0, 2), goalAt: r.int(0, 3), pathOff: r.bool(), pathOffAt: r.int(0, 3),
  ms: r.array(0, 3, () => r.int(0, 3)), cards: r.array(0, 3, () => [r.int(0, 3), r.int(0, 3)]),
  surprises: r.array(0, 3, () => [r.int(0, 3), r.int(0, 1), r.int(0, 3)]), comebacks: r.array(0, 2, () => r.int(0, 3)),
  completions: r.int(0, 9), order: r.int(0, 20)
});
// Short ledgers and logs: the ledger's and the logs' own laws run at full size above (the logs past small caps), and
// here they only need to show that mergeBag composes those merges lawfully. A bag's logs pass their caps of 40 and
// 100 now and then (about one family in sixteen). One device in seven holds a part of a handover instead of its
// whole ledger: the part before or after a moment, split as splitBag splits a shared browser's bag.
const genBagDevice = (r) => ({
  ...genDevice(r, 3),
  loop: r.bool(0.85) ? genLoop(r) : null,
  reviews: genPicks(r, r.bool(0.01) ? 45 : 4),
  holds: genPicks(r, r.bool(0.005) ? 105 : 4),
  ach: r.array(0, 3, () => r.int(0, 4)),
  ...(r.bool(0.15) ? { split: [r.int(0, 24), r.int(0, 1)] } : {})
});
const genBagFamily = (r) => ({ shared: genSteps(r, 5), pool: r.array(1, 10, genSpec), devices: Array.from({ length: FAMILY }, () => genBagDevice(r)) });

/** Reviews carry a week; held notes do not need one. */
const review = (e) => ({ ...e, week: e.week || 1 });

/** The takes behind a ledger, one a day at noon, as the app's history keeps them: a handover splits by these. */
function takesOf(ledger) {
  const out = {};
  const days = daysOf(ledger);
  Object.keys(days).filter((k) => restDay(k) && counted(days[k])).sort().forEach((k, i) => {
    const ex = list(days[k].ex).find((id) => typeof id === "string") || "s4-lip-trills";
    const when = new Date(noon(indexOf(k))).toISOString();
    const row = (out[ex] ||= { completedCount: 0, history: [] });
    row.history.push({ id: `t${i}`, at: when, day: k, metrics: {}, score: days[k].saved ? 4 : null, notes: "", durationSec: Number(days[k].sec) || 0 });
    row.completedCount += 1;
  });
  return out;
}

/** A device's ledger, or the part of it a handover at 11:00 on day `split[0]` gives one side (`split[1]`). */
function ledgerPart(ledger, split) {
  if (!split || !ledger) return ledger;
  const parts = VTSync.splitBag({ v: 1, profileId: "default", progress: takesOf(ledger), days: ledger }, at(int(split[0], 0, 40), 11));
  return (int(split[1], 0, 1) ? parts.after : parts.before)?.days ?? null;
}

/** A family's six devices and their bags. */
function familyBags(family) {
  return cached(family, (f) => {
    const bags = playFamily(f, (d, run) => ({
      v: 1, profileId: "default", savedAt: "2026-11-20T10:00:00.000Z", progress: {},
      days: onPlan(run.pro, () => ledgerPart(run.ledger, d.split), run.clock), loop: d.loop ? loopOf(d.loop) : null,
      reviews: logOf(f.pool, d.reviews).map(review), holdLogs: logOf(f.pool, d.holds),
      achievements: Object.fromEntries(list(d.ach).map((n) => [`a${int(n, 0, 9)}`, true]))
    }));
    return { devices: Array.from({ length: FAMILY }, (_, i) => obj(list(f.devices)[i])), bags };
  });
}

/** A triple's three bags and the devices that wrote them. */
function bagsOf(t) {
  return cached(t, () => {
    const f = familyBags(obj(t).family);
    return { devices: picked(t, f.devices), bags: picked(t, f.bags) };
  });
}

const B = (x, y) => VTSync.mergeBag(x, y);

/** A bag merged with itself, as the rules say: each part in its own normal form. */
function bagOracle(a, pro) {
  return {
    v: 1, profileId: a.profileId, progress: {}, achievements: a.achievements,
    reviews: oracleLog(a.reviews, 40), holdLogs: oracleLog(a.holdLogs, 100),
    days: a.days ? oracleLedger([a.days], pro, MERGE_TODAY()) : null,
    loop: a.loop
  };
}

/** Everything of the loop's memory either side had: cards, milestones, comebacks, one surprise each day, the count. */
function loopKept(a, b, m) {
  const x = obj(a);
  const y = obj(b);
  const r = obj(m);
  const missing = (key, ids) => ids.filter((id) => !list(r[key]).includes(id));
  if (Object.keys({ ...obj(x.cards), ...obj(y.cards) }).some((id) => !(id in obj(r.cards)))) return `a card is gone: ${canon(r.cards)}`;
  const gone = [...missing("ms", [...list(x.ms), ...list(y.ms)]), ...missing("comebacks", [...list(x.comebacks), ...list(y.comebacks)])];
  if (gone.length) return `milestones or comebacks are gone: ${canon(gone)}`;
  const days = new Set(list(r.surprises).map((s) => s.day));
  if ([...list(x.surprises), ...list(y.surprises)].some((s) => !days.has(s.day))) return `a day's surprise is gone: ${canon(r.surprises)}`;
  return (r.completions || 0) >= Math.max(x.completions || 0, y.completions || 0) ? true : "finished routines fell";
}

/** The bag merges the laws compare, each worked out once per script (as dayMerges). */
function bagMerges(t) {
  const { bags } = bagsOf(t);
  const [a, b, c] = bags;
  const on = (name, fn) => once(t, name, () => onPlan(obj(t).merger, fn));
  const ab = () => on("ab", () => B(a, b));
  return {
    a, b, c, ab,
    ba: () => on("ba", () => B(b, a)),
    abc: () => on("ab,c", () => B(ab(), c)),
    bca: () => on("a,bc", () => B(a, B(b, c))),
    aa: () => on("aa", () => B(a, a)),
    mm: () => on("mm", () => B(ab(), ab()))
  };
}

const BAG_LAWS = {
  commutative: (t) => {
    const m = bagMerges(t);
    return same("mergeBag(a, b) against mergeBag(b, a)", m.ab(), m.ba());
  },
  associative: (t) => {
    const m = bagMerges(t);
    return same("mergeBag(mergeBag(a, b), c) against mergeBag(a, mergeBag(b, c))", m.abc(), m.bca());
  },
  idempotent: (t) => {
    const m = bagMerges(t);
    return all(same("mergeBag(a, a) against the rules' bag of a", m.aa(), bagOracle(m.a, obj(t).merger)), same("mergeBag(m, m) against m = mergeBag(a, b)", m.mm(), m.ab()));
  },
  "no lost take": (t) => {
    const { a, b, ab } = bagMerges(t);
    const m = ab();
    return all(
      nothingLost(a.days, b.days, m.days),
      logKept(a.reviews, b.reviews, 40, m.reviews),
      logKept(a.holdLogs, b.holdLogs, 100, m.holdLogs),
      loopKept(a.loop, b.loop, m.loop),
      Object.keys({ ...a.achievements, ...b.achievements }).every((id) => m.achievements[id]) ? true : "an achievement is gone"
    );
  },
  "no minted rest": (t) => {
    const { a, b, ab } = bagMerges(t);
    return nothingMinted(a.days, b.days, ab().days, obj(t).merger);
  }
};

/* —— The laws over RUNS generated triples each —— */

/** RUNS triples drawn from the seed, the same for every law of a merge; with `family`, five from each family. */
function drawn(gen, salt, family) {
  const r = makeRandom((SEED + salt) >>> 0);
  let fam = null;
  return Array.from({ length: RUNS }, (_, i) => {
    if (!family) return gen(r);
    if (i % PER_FAMILY === 0) fam = family(r);
    return { merger: r.bool(), family: fam, pick: gen(r) };
  });
}

function lawTests(merge, laws, gen, salt, family) {
  const values = drawn(gen, salt, family);
  for (const [law, check] of Object.entries(laws)) {
    test(`${merge} is ${law} over ${RUNS} generated triples`, (t) => {
      const res = forAll(values, check, SEED + salt);
      t.diagnostic(`${merge} ${law}: ${res.passed}/${res.runs} triples passed (seed ${SEED}${salt ? ` + ${salt}` : ""})`);
      if (check === sameAsOneDevice) {
        t.diagnostic(`compared: ${oneDevice.own} ledgers of this build, ${oneDevice.older} of the older build (the others spoiled)`);
        t.diagnostic(`${oneDevice.moreRest} comparisons showed rest days a sync brought (refunds, F8; a wrong clock, F3)`);
      }
      if (!res.failure) return;
      const f = res.failure;
      assert.fail(
        `${merge} is not ${law}: triple ${f.index} of seed ${SEED}${salt ? ` + ${salt}` : ""} failed (${res.passed} passed before it).\n` +
          `  minimal counterexample (script): ${JSON.stringify(f.minimal)}\n  ${f.detail}`
      );
    });
  }
}

lawTests("VTDays.merge", DAYS_LAWS, genPick, 0, genDaysFamily);
lawTests("mergeLog", LOG_LAWS, genLogTriple, 1);
lawTests("mergeBag", BAG_LAWS, genPick, 2, genBagFamily);

/* —— The counterexamples found, pinned —— */

const dayRows = (n, extra = {}) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`2026-09-${String(i + 1).padStart(2, "0")}`, { sec: 90, n: 1, ex: ["s4-lip-trills"], ...extra }]));

/** A fresh device of window `w` (this build by default): no ledger, no saved takes, on a plan, at noon of a day. */
function freshDevice(pro, day = 0, w = env) {
  w.store.days = null;
  w.store.progress = null;
  w.plan.pro = pro;
  w.clock.now = noon(day);
}
const practise = (day, ex = "s4-lip-trills", w = env) => {
  w.clock.now = noon(day);
  return take(w, ex, 90);
};
const openOn = (day, w = env) => {
  w.clock.now = noon(day);
  return w.win.VTDays.read();
};
/** One sync round as mergePulled runs it: this device's bag and the account's through mergeBag, the result kept here. */
function syncWith(account) {
  const bag = (days) => ({ v: 1, profileId: "p", progress: {}, days: copy(days) });
  env.store.days = copy(VTSync.mergeBag(bag(env.store.days), bag(account)).days);
  return env.store.days;
}
/** What read() writes now, as a count. */
function writesOfRead() {
  const before = env.count.days;
  VTDays.read();
  return env.count.days - before;
}

test("VTDays.merge (a): a Pro device's ledger and a free device's with the same twelve days merge to one bank on any device", () => {
  // As two devices of the older build left them (no plan on the rows): twelve days earned two rest days, and the
  // free one stopped at its cap of 2. Each copy is stamped with the plan that gives its own bank back (F1): the Pro
  // copy's days were Pro, so the merge banks the second rest day on any device.
  const pro = { v: 1, days: dayRows(12), rest: { bank: 3, earnedAt: 12, used: [] }, backfilled: true };
  const free = { v: 1, days: dayRows(12), rest: { bank: 2, earnedAt: 12, used: [] }, backfilled: true };
  for (const plan of [false, true]) {
    const [ab, ba] = onPlan(plan, () => [DM(pro, free).rest.bank, DM(free, pro).rest.bank]);
    assert.equal(ab, ba, `on a ${plan ? "Pro" : "free"} device merge(pro, free) gives bank ${ab} and merge(free, pro) gives ${ba}`);
    assert.equal(ab, 3, `the Pro copy's twelve days earned up to Pro's cap of 3, and nothing was spent`);
  }
  // Rows with no plan in a copy already stamped (a broken writer) are banked under the plan of the device merging.
  for (const [plan, cap] of [[false, 2], [true, 3]]) {
    const bare = { ...pro, stamped: true };
    assert.equal(onPlan(plan, () => DM(bare, { ...free, stamped: true }).rest.bank), cap, `rows with no plan, merged on ${plan ? "Pro" : "free"}`);
  }
});

test("VTDays.merge (b): a day's routine is the longer one whichever device merges, a size from another build included", () => {
  const side = (len, track) => ({ v: 1, days: { "2026-09-21": { sec: 120, n: 2, ex: ["s4-lip-trills"], basics: 1, len, track } }, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true });
  const min = side("min", "singing");
  const cls = side("class", "vocal");
  const day = (m) => m.days["2026-09-21"];
  assert.deepEqual([day(DM(min, cls)).len, day(DM(cls, min)).len], ["class", "class"], "the longer routine of the day, both ways");
  assert.deepEqual([day(DM(min, cls)).track, day(DM(cls, min)).track], ["vocal", "vocal"], "with its own track, not the other device's");
  // Sizes this build does not know (renamed, or a newer build's): one answer, and a known size beats them.
  const short = side("short", "singing");
  const long = side("long", "singing");
  assert.equal(day(DM(short, long)).len, day(DM(long, short)).len, "short against long: the same both ways");
  assert.equal(day(DM(long, min)).len, "min", "a known size beats one this build cannot show");
});

test("mergeLog (c): the same entry with its keys in another order is kept once, and entries of one moment come out in one order", () => {
  const mine = [{ at: "2026-11-10T10:00:00.000Z", seconds: 5 }];
  const theirs = [{ seconds: 5, at: "2026-11-10T10:00:00.000Z" }];
  assert.equal(L(mine, theirs, 10).length, 1, `one held note, not ${canon(L(mine, theirs, 10))}`);
  const one = [{ at: "2026-11-10T10:00:00.000Z", seconds: 1 }];
  const two = [{ at: "2026-11-10T10:00:00Z", seconds: 2 }];
  assert.equal(canon(L(one, two, 10)), canon(L(two, one, 10)), "two notes of the same moment come out in one order whichever side is local");
  assert.equal(canon(L(one, two, 1)), canon(L(two, one, 1)), "and the cap keeps the same one");
});

test("VTDays.merge: two devices that each spent a rest day on a day nobody practised merge to the bank their days earned, not to one more", () => {
  // The phone practised six days (a rest day earned, bank 2), missed the 7th and covered it on the 8th (bank 1).
  const phone = { v: 1, days: { ...dayRows(6), "2026-09-08": { sec: 90, n: 1, ex: ["s4-lip-trills"] } }, rest: { bank: 1, earnedAt: 6, used: ["2026-09-07"] }, backfilled: true, stamped: true };
  // A laptop first used on the 10th missed the 11th and covered it on the 12th with the rest day it started with.
  const laptop = { v: 1, days: { "2026-09-10": { sec: 90, n: 1, ex: ["v1-diction"] }, "2026-09-12": { sec: 90, n: 1, ex: ["v1-diction"] } }, rest: { bank: 0, earnedAt: 0, used: ["2026-09-11"] }, backfilled: true, stamped: true };
  // One to start (the learner's, not one per device), one for six days practised (nine in all), two spent: none
  // left. The old merge kept the phone's bank of 1, the side that had "done more".
  for (const [x, y] of [[phone, laptop], [laptop, phone]]) {
    const m = onPlan(false, () => DM(x, y));
    assert.equal(m.rest.bank, 0, `a rest day nobody earned: ${canon(m.rest)}`);
    assert.deepEqual([...m.rest.used], ["2026-09-07", "2026-09-11"]);
  }
});

test("VTDays.merge: a device that spent more than 120 rest days keeps every one, so a merge does not give any back", () => {
  // Practise, miss a day, practise six: the bank never reaches the cap, so a spent day dropped would be a day given back.
  freshDevice(false);
  const end = playCycle(125, 0);
  env.clock.now = noon(end - 1);
  const device = env.store.days;
  assert.equal(device.rest.used.length, 125, "every rest day the device spent is still listed");
  const m = DM(device, device);
  assert.equal(m.rest.bank, device.rest.bank, `the merge gives the device's own bank (${device.rest.bank}): ${canon({ bank: m.rest.bank, used: m.rest.used.length })}`);
  assert.equal(DM(m, m).rest.bank, m.rest.bank, "and merging the merged copy again gives it too");
  assert.equal(m.rest.used.length, 125);
});

test("VTLoop.merge: the loop keeps one seed and one size whichever device merges, also for choices of the same moment", () => {
  const a = loopOf({ seed: 0, tier: 1, tierAt: 1, goal: 0, goalAt: 1, pathOff: true, pathOffAt: 1 });
  const b = loopOf({ seed: 2, tier: 3, tierAt: 2, goal: 2, goalAt: 2, pathOff: false, pathOffAt: 2 });
  const ab = VTLoop.merge(a, b);
  const ba = VTLoop.merge(b, a);
  assert.deepEqual([ab.seed, ba.seed], ["a1", "a1"], "the smaller seed on both devices");
  assert.deepEqual([ab.tier, ba.tier], ["class", "class"], "sizes chosen at one moment: the longer");
  assert.deepEqual([ab.goal, ba.goal], ["5-7", "5-7"], "goals chosen at one moment: the higher range");
  assert.deepEqual([ab.pathOff, ba.pathOff], [false, false], "hidden and shown at one moment: shown");
});

/* —— Found on b947c3e by the round-2 red team (scripts in its review), pinned —— */

/** One Pro device: days 0 to 11 practised (bank 3), 12 to 14 missed and covered on 15 (bank 0), then free from 15 to 20. */
function lapsedPro() {
  freshDevice(true);
  for (let d = 0; d < 12; d += 1) practise(d);
  openOn(15);
  env.plan.pro = false;
  for (let d = 15; d < 21; d += 1) practise(d);
  return env.store.days;
}

test("VTDays H1: a lapsed Pro learner's first sync keeps the rest day earned on free, and a missed day is still covered", () => {
  const device = lapsedPro();
  assert.equal(device.rest.bank, 1, "the device: three Pro rest days spent, one earned since on free");
  // The account holds what this device pushed; the sync merges the two on the free plan the device is on now.
  const synced = onPlan(false, () => VTSync.mergeBag({ v: 1, profileId: "p", progress: {}, days: copy(device) }, { v: 1, profileId: "p", progress: {}, days: copy(device) }).days, noon(20));
  assert.equal(synced.rest.bank, 1, `the sync works out the device's own bank, not 0: ${canon(synced.rest)}`);
  // Day 21 missed, back on day 22: the rest day covers it and the 19-day run goes on.
  env.store.days = synced;
  practise(22);
  const s = VTDays.summary({ today: keyOf(22) });
  assert.equal(s.streak, 19, "the run goes on over the rest day");
  assert.equal(VTDays.span(keyOf(21), keyOf(21), { today: keyOf(22) })[0].state, "rest", "day 21 was rest, not missed");
});

test("VTDays H1: a Pro learner's merge that runs before the licence is confirmed keeps the Pro rest days", () => {
  freshDevice(true);
  for (let d = 0; d < 18; d += 1) practise(d);
  const device = env.store.days;
  assert.equal(device.rest.bank, 3);
  // license.js still checking the token at page load: the plan reads free for this merge.
  const m = onPlan(false, () => DM(device, copy(device)), noon(17));
  assert.equal(m.rest.bank, 3, `Pro's rest days, earned on days that say Pro: ${canon(m.rest)}`);
});

test("VTDays M1: a day the laptop covered with a rest day, which the phone had practised, is not charged once they sync", () => {
  // Days 0 to 4 on the laptop, synced to the phone; day 5 (the sixth) on the phone: a rest day earned, bank 2.
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  const shared = env.store.days;
  env.store.days = copy(shared);
  practise(5);
  const phone = env.store.days;
  // Day 6: the laptop opens before the phone's day 5 reached it and covers day 5 with its only rest day.
  env.store.days = copy(shared);
  openOn(6);
  const laptop = env.store.days;
  assert.deepEqual([...laptop.rest.used], [keyOf(5)]);
  // One device that did all of it: days 0 to 5, opened on day 6.
  freshDevice(false);
  for (let d = 0; d < 6; d += 1) practise(d);
  openOn(6);
  const one = env.store.days;
  for (const [x, y] of [[laptop, phone], [phone, laptop]]) {
    const m = onPlan(false, () => DM(x, y), noon(6));
    assert.equal(m.rest.bank, one.rest.bank, `the bank of one device that did all the practice (${one.rest.bank}): ${canon(m.rest)}`);
    assert.deepEqual([...m.rest.used], [keyOf(5)], "the day stays listed as spent: the list only grows");
  }
});

test("VTDays M1: a take sung the day before and rated after midnight gives back the rest day that covered that day", () => {
  freshDevice(false);
  for (let d = 0; d < 3; d += 1) practise(d);
  openOn(4); // day 3 missed: covered with the starting rest day, and the notice waits to be told
  assert.equal(env.store.days.rest.bank, 0);
  assert.deepEqual([...list(env.store.days.restJustUsed?.days)], [keyOf(3)]);
  VTDays.record({ exerciseId: "s4-lip-trills", sec: 30, saved: true, day: keyOf(3) });
  const device = env.store.days;
  assert.equal(device.rest.bank, 1, `the rest day is back: ${canon(device.rest)}`);
  assert.equal(device.restJustUsed, undefined, "and the notice no longer says one was used");
  assert.equal(DM(device, device).rest.bank, 1, "a merge works out the same");
});

test("VTDays.merge: two devices that each spent their only rest day offline do not take the learner's next one", () => {
  // The phone practises days 0, 1 and 3 and covers day 2 with its starting rest day.
  freshDevice(false);
  practise(0);
  practise(1);
  practise(3);
  const phone = env.store.days;
  // A laptop first used on day 4, never synced: it covers day 5 with its own starting rest day.
  freshDevice(false);
  practise(4);
  practise(6);
  practise(7);
  const laptop = env.store.days;
  assert.deepEqual([[...phone.rest.used], [...laptop.rest.used]], [[keyOf(2)], [keyOf(5)]]);
  assert.deepEqual([phone.rest.bank, laptop.rest.bank], [0, 0]);
  // Merged: two spends against one starting rest day leave one owed on day 5. Day 6 is practised and earns
  // nothing, so the debt goes; day 7 is the sixth day practised and earns a rest day the learner keeps.
  // A debt carried on to day 7 would take it (bank 0), so a missed day 8 would end the run.
  for (const [x, y] of [[phone, laptop], [laptop, phone]]) {
    const m = onPlan(false, () => DM(x, y), noon(7));
    assert.equal(m.rest.bank, 1, `the rest day earned on day 7: ${canon(m.rest)}`);
    assert.deepEqual([...m.rest.used], [keyOf(2), keyOf(5)], "both spent days stay listed");
  }
});

test("VTDays L1: a ledger backfilled on Pro merges to the bank the device showed, not one more", () => {
  freshDevice(true);
  // Eighteen days of saved takes from before the ledger existed: three rest days' worth, credited under the free cap.
  env.store.progress = progressOf(Array.from({ length: 18 }, (_, i) => i + 1));
  openOn(0);
  env.store.progress = null;
  const device = env.store.days;
  assert.equal(device.rest.bank, 2);
  assert.equal(onPlan(true, () => DM(device, copy(device)), noon(0)).rest.bank, 2, "the merge credits the backfilled days under the free cap too");
});

test("VTDays M2: a spent list full of junk spends nothing and is not kept; a junk day key is no day, a 1999 day earns nothing", () => {
  freshDevice(false);
  for (let d = 0; d < 7; d += 1) practise(d);
  const device = env.store.days;
  const junk = [...Array.from({ length: 4000 }, (_, i) => `2026-09-0${(i % 9) + 1}x${i}`), 42, null, "2026-13-01", "2026-02-30", "2026-08-15", "2026-08-31"];
  const hostile = { ...copy(device), rest: { bank: 3, earnedAt: 0, used: junk } };
  for (const k of ["2026-02-31", "zzz", "1999-12-30", "1999-12-31", "2026-9-1", "2026-09-1x", "0000-01-01", "1899-12-31"]) hostile.days[k] = { sec: 90, n: 1, ex: ["x"] };
  const m = onPlan(false, () => DM(device, hostile), noon(6));
  assert.deepEqual([...m.rest.used], [], "no junk and no day before the first practice day is a spent day");
  assert.equal(m.rest.bank, device.rest.bank, `the bank of the real days, two 1999 days left out of it: ${canon(m.rest)}`);
  const real = [...Object.keys(device.days), "1999-12-30", "1999-12-31"].sort();
  assert.deepEqual(Object.keys(m.days).sort(), real, "only real day keys, from 1900 on");
  const bag = onPlan(false, () => VTSync.mergeBag({ v: 1, profileId: "p", progress: {}, days: device }, { v: 1, profileId: "p", progress: {}, days: hostile }), noon(6));
  assert.equal(bag.days.rest.used.length, 0, "the account's copy is cleaned before a bag merge too");
  // A handover keeps the owner's part as this device's ledger: the account's copy is cleaned on the way in.
  const owner = onPlan(false, () => VTSync.splitBag({ v: 1, profileId: "p", progress: {}, days: hostile }, noon(3)).before.days, noon(6));
  assert.deepEqual([[...owner.rest.used], Object.keys(owner.days).sort()], [[], real], "the part a handover keeps has no junk either");
});

test("VTSync.splitBag L4: the owner's part of a handover keeps none of the newcomer's day: no rating, routine or practice day", () => {
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  // The newcomer signs in on the shared browser on day 9 at 12:00, sings one rated take and finishes the basics.
  const since = new Date(2026, 8, 10, 12).getTime();
  env.clock.now = new Date(2026, 8, 10, 13).getTime();
  const when = new Date(env.clock.now).toISOString();
  VTDays.record({ exerciseId: "v1-diction", sec: 120, saved: true });
  VTDays.markBasics({ len: "min", track: "vocal" });
  const shared = env.store.days;
  const bag = { v: 1, profileId: "default", progress: { "v1-diction": { completedCount: 1, lastScore: 4, lastAt: when, history: [{ id: "n1", at: when, day: keyOf(9), metrics: {}, score: 4, notes: "", durationSec: 120 }] } }, days: shared };
  const { before: owner } = VTSync.splitBag(bag, since);
  assert.equal(owner.days.days[keyOf(9)], undefined, `the newcomer's day is not the owner's: ${canon(owner.days.days[keyOf(9)])}`);
  const mine = onPlan(false, () => DM(owner.days, null), noon(9));
  assert.equal(Object.values(mine.days).filter(counted).length, 5, "the owner practised five days");
  assert.equal(mine.rest.bank, 1, "and earned no rest day with them");
});

test("VTSync.splitBag L4: on a day both sang, the owner keeps their own takes and exercises, not the newcomer's rating", () => {
  freshDevice(false);
  practise(0);
  const morning = new Date(2026, 8, 1, 9).toISOString();
  const since = new Date(2026, 8, 1, 12).getTime();
  env.clock.now = new Date(2026, 8, 1, 13).getTime();
  const when = new Date(env.clock.now).toISOString();
  VTDays.record({ exerciseId: "v1-diction", sec: 60, saved: true });
  const shared = env.store.days;
  const progress = {
    "s4-lip-trills": { completedCount: 1, lastScore: null, lastAt: morning, history: [{ id: "o1", at: morning, day: keyOf(0), metrics: {}, score: null, notes: "", durationSec: 90 }] },
    "v1-diction": { completedCount: 1, lastScore: 4, lastAt: when, history: [{ id: "n1", at: when, day: keyOf(0), metrics: {}, score: 4, notes: "", durationSec: 60 }] }
  };
  const row = copy(VTSync.splitBag({ v: 1, profileId: "default", progress, days: shared }, since).before.days.days[keyOf(0)]);
  assert.deepEqual([row.n, row.sec, row.ex, !!row.saved], [1, 90, ["s4-lip-trills"], false], canon(row));
});

test("VTDays L5: two devices that sang more than 24 exercises on one day keep every one, and the device goes on adding its own", () => {
  const ids = (from) => Array.from({ length: 20 }, (_, i) => `ex-${String(from + i).padStart(2, "0")}`);
  const side = (from) => ({ v: 1, days: { [keyOf(0)]: { sec: 900, n: 20, ex: ids(from), pro: false } }, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true });
  const m = onPlan(false, () => DM(side(0), side(40)), noon(0));
  assert.equal(m.days[keyOf(0)].ex.length, 40, "every exercise of both devices");
  env.store.days = m;
  practise(0, "s4-lip-trills");
  assert.ok(env.store.days.days[keyOf(0)].ex.includes("s4-lip-trills"), "this device's next exercise is kept too");
});

test("VTLoop L6: two loops with no seed merge to the same loop every time, and the device that reads it keeps the seed it draws", () => {
  const seedless = (tier) => ({ ...loopOf({ tier, seed: 3 }) });
  const x = seedless(1);
  const y = seedless(2);
  assert.equal(canon(VTLoop.merge(x, y)), canon(VTLoop.merge(x, y)), "the same two copies, the same merge");
  assert.equal(canon(VTLoop.merge(x, y)), canon(VTLoop.merge(y, x)), "whichever is local");
  env.store.loop = VTLoop.merge(x, y);
  const first = VTLoop.readLoop().seed;
  assert.ok(first, "a seed is drawn on read");
  assert.equal(VTLoop.readLoop().seed, first, "and kept: the day's roll does not change from one read to the next");
  env.store.loop = null;
});

/* —— Found on ff109a4 by the round-3 red team (its scripts s/*.mjs named on each), pinned —— */

test("VTDays F2 (a1): a device whose clock ran ahead for a session syncs once and then stops writing", () => {
  // Days 0 to 4, then a session on a clock 5 days ahead (day 10), then the clock put right on day 5.
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  practise(10);
  openOn(5);
  // Day 10 is after tomorrow: it neither earns nor spends yet, in the merge and in read() alike.
  let account = env.store.days;
  const rounds = [];
  for (let round = 0; round < 4; round += 1) {
    account = syncWith(account);
    rounds.push([account.rest.bank, account.rest.earnedAt, writesOfRead()]);
  }
  assert.deepEqual(rounds, Array(4).fill([1, 0, 0]), "every round: bank 1, nothing earned yet, and read() writes nothing, so no sync follows");
  // On day 9 the session's day is tomorrow: the sixth day counts, once.
  env.clock.now = noon(9);
  account = syncWith(account);
  assert.deepEqual([account.rest.bank, writesOfRead(), syncWith(account).rest.bank, writesOfRead()], [2, 0, 2, 0]);
});

test("VTDays F2 (a2): the phone's day set ahead reaches the laptop, which settles too", () => {
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  practise(10);
  const phone = env.store.days;
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  openOn(5);
  let account = phone;
  const writes = [];
  for (const day of [5, 5, 5, 7, 8, 9, 9]) {
    env.clock.now = noon(day);
    account = syncWith(account);
    writes.push(writesOfRead());
  }
  assert.deepEqual(writes, [0, 0, 0, 0, 0, 0, 0], "read() after each sync writes nothing");
  assert.equal(account.rest.bank, 2, "and day 10 earns once it is tomorrow");
});

/**
 * A device of the older build (frozen 91333a0) after `steps` (which give the day they end on), then this build
 * reading and syncing its ledger on `plan` that day.
 */
function upgraded(steps, plan) {
  freshDevice(false, 0, older);
  const today = steps();
  older.clock.now = noon(today);
  const was = seen(older.store.days, keyOf(today), older);
  const ledger = older.store.days;
  const now = onPlan(plan, () => {
    const first = seen(ledger, keyOf(today));
    syncWith(ledger);
    return { first, synced: seen(env.store.days, keyOf(today)) };
  }, noon(today));
  return { was, ...now, ledger };
}

test("VTDays F1 (b2): a lapsed Pro learner on the older build keeps the bank of 3 at the first read and the first sync", () => {
  const u = upgraded(() => {
    older.plan.pro = true;
    for (let d = 0; d < 12; d += 1) practise(d, "s4-lip-trills", older);
    older.plan.pro = false;
    practise(12, "s4-lip-trills", older);
    practise(13, "s4-lip-trills", older);
    return 13;
  }, false);
  assert.deepEqual([u.was.bank, u.first.bank, u.synced.bank], [3, 3, 3], "the older build showed 3; so does this one, before and after the sync");
  assert.equal(canon(u.synced), canon(u.was), "and everything else it showed");
  // Three days missed, back on day 17: the three rest days cover them and the run goes on.
  onPlan(false, () => practise(17), noon(17));
  const s = onPlan(false, () => seen(env.store.days, keyOf(17)), noon(17));
  assert.deepEqual([s.streak, s.states.slice(14, 17)], [15, ["rest", "rest", "rest"]]);
});

test("VTDays F1 (b2): a free learner on the older build who bought Pro last week keeps the bank of 2", () => {
  const u = upgraded(() => {
    for (let d = 0; d < 12; d += 1) practise(d, "s4-lip-trills", older);
    older.plan.pro = true;
    practise(12, "s4-lip-trills", older);
    return 12;
  }, true);
  assert.deepEqual([u.was.bank, u.first.bank, u.synced.bank], [2, 2, 2], "the twelfth day was free: its rest day was not banked, and is not now");
});

test("VTDays F1 (b2): a Pro learner whose older build backfilled twelve days keeps the bank of 2", () => {
  const u = upgraded(() => {
    older.plan.pro = true;
    older.store.progress = progressOf(Array.from({ length: 12 }, (_, i) => i + 1));
    practise(0, "s4-lip-trills", older);
    older.store.progress = null;
    return 0;
  }, true);
  assert.deepEqual([u.was.bank, u.first.bank, u.synced.bank], [2, 2, 2], "the backfill credited under the free cap, as the older build did");
});

test("VTDays F1: a Pro learner on the older build who has a take rated late after the upgrade keeps 3 at the first sync", () => {
  // The older build: Pro, days 0 to 11 (bank 3), day 12 missed and covered on day 13 (bank 2).
  const u = upgraded(() => {
    older.plan.pro = true;
    for (let d = 0; d < 12; d += 1) practise(d, "s4-lip-trills", older);
    openOn(13, older);
    return 13;
  }, true);
  assert.deepEqual([u.was.bank, u.first.bank], [2, 2]);
  // This build, after its first read: a take sung on day 12 is rated now, so the rest day comes back (M1).
  const device = onPlan(true, () => {
    env.store.days = copy(u.ledger);
    VTDays.read();
    VTDays.record({ exerciseId: "late-take", sec: 30, saved: true, day: keyOf(12) });
    return env.store.days;
  }, noon(13));
  assert.equal(device.rest.bank, 3, "the rest day given back, under Pro's cap: the rows were stamped Pro on the first read");
  // The account then holds this device's own copy: its rows, stamped once, still say Pro.
  assert.equal(onPlan(true, () => DM(device, device).rest.bank, noon(13)), 3, "the first sync with its own copy keeps it");
});

test("VTDays F1 (b3): older-build ledgers backfilled and sung on one plan keep their bank at the first sync, on either plan", () => {
  const r = makeRandom(99);
  const changed = [];
  for (const pro of [false, true]) {
    for (const k of [6, 11, 12, 18, 30]) {
      for (let i = 0; i < 12; i += 1) {
        const u = upgraded(() => {
          let day = 0;
          older.plan.pro = pro;
          older.store.progress = progressOf(Array.from({ length: k }, (_, j) => j * 2 + 1));
          for (let s = 0, steps = r.int(1, 40); s < steps; s += 1) {
            day += r.pick([0, 0, 0, 1, 2]);
            practise(day, "s4-lip-trills", older);
            day += 1;
          }
          older.store.progress = null;
          return day;
        }, pro);
        if (u.synced.bank !== u.was.bank || u.first.bank !== u.was.bank) changed.push(`${pro ? "Pro" : "free"} k=${k}: ${u.was.bank} -> ${u.first.bank}, ${u.synced.bank}`);
      }
    }
  }
  assert.deepEqual(changed, [], "no bank moved");
});

test("VTLoop F6 (d1): a stored loop that is no loop, or none, is written once, and the day's roll stays put", () => {
  for (const stored of [[], null, 7, "x"]) {
    env.store.loop = stored;
    const writes = env.count.loop;
    const seeds = Array.from({ length: 4 }, () => VTLoop.readLoop().seed);
    assert.equal(env.count.loop - writes, 1, `${canon(stored)} stored: written once, not on every read`);
    assert.deepEqual(seeds, Array(4).fill(seeds[0]), `${canon(stored)} stored: one seed over four reads`);
  }
  env.store.loop = null;
});

test("VTSync.splitBag F4 (e1): the owner's part of a handover carries its own rest record, not the shared browser's", () => {
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  // The newcomer signs in on day 5 and sings: the sixth day on this ledger, a rest day earned (bank 2).
  const since = at(5, 11);
  env.clock.now = at(5, 12);
  const when = new Date(env.clock.now).toISOString();
  VTDays.record({ exerciseId: "v1-diction", sec: 120, saved: true });
  assert.equal(env.store.days.rest.bank, 2);
  const bag = { v: 1, profileId: "default", progress: { "v1-diction": { completedCount: 1, lastScore: 4, lastAt: when, history: [{ id: "n1", at: when, day: keyOf(5), metrics: {}, score: 4, notes: "", durationSec: 120 }] } }, days: env.store.days };
  const parts = VTSync.splitBag(bag, since);
  // setAsideLeaver writes the owner's part straight back as this browser's ledger, with no merge.
  assert.deepEqual([parts.before.days.rest.bank, parts.before.days.rest.earnedAt], [1, 0], "five days: the starting rest day, none earned");
  assert.deepEqual([parts.after.days.rest.bank, parts.after.days.rest.earnedAt], [1, 0], "the newcomer's one day: the same");
  env.store.days = copy(parts.before.days);
  assert.equal(writesOfRead(), 0, "and the owner's next read has nothing to put right");
});

test("VTSync.splitBag: a handover of an older build's ledger banks the newcomer's days under the plan the copy was kept on", () => {
  // The older build on Pro, no plan on its rows: the owner sings days 0 to 5, another learner days 6 to 17 on the
  // same browser (bank 3: the sixth day earned the second rest day, the twelfth the third). This build, on free,
  // splits it at the start of day 6. The copy is cleaned, so stamped Pro (its bank of 3 is Pro's), before the split.
  freshDevice(true, 0, older);
  for (let d = 0; d < 18; d += 1) practise(d, "s4-lip-trills", older);
  const shared = older.store.days;
  assert.equal(shared.rest.bank, 3);
  const history = Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, at: new Date(noon(6 + i)).toISOString(), day: keyOf(6 + i), metrics: {}, score: 3, notes: "", durationSec: 90 }));
  const progress = { "s4-lip-trills": { completedCount: 12, lastScore: 3, lastAt: history[11].at, history } };
  const parts = onPlan(false, () => VTSync.splitBag({ v: 1, profileId: "p", progress, days: copy(shared) }, at(6, 0)), noon(18));
  assert.deepEqual(Object.values(parts.after.days.days).map((r) => r.pro), Array(12).fill(true), "the newcomer's days were Pro days");
  assert.deepEqual([parts.before.days.rest.bank, parts.after.days.rest.bank], [2, 3], "their twelve days bank three rest days under Pro's cap, not two under the free device's");
});

test("VTDays F7 (g1): a day recorded on a phone that woke up in 1970 is kept through a sync, and earns no rest day", () => {
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  env.clock.now = new Date(1970, 0, 1, 12).getTime();
  VTDays.record({ exerciseId: "s4-lip-trills", sec: 600 });
  const shown = (s) => ({ practiceDays: s.practiceDays, minutes: s.minutes, bank: s.rest.bank });
  env.clock.now = noon(5);
  const before = shown(VTDays.summary({ today: keyOf(5) }));
  syncWith(env.store.days);
  const after = shown(VTDays.summary({ today: keyOf(5) }));
  assert.deepEqual([before.practiceDays, before.bank], [6, 1], "the 1970 day counts as practice on the device, and is no sixth day for a rest day");
  assert.deepEqual(after, before, "and so after the sync: the same days, minutes and bank");
  assert.ok("1970-01-01" in env.store.days.days, "the day is kept");
});

test("VTDays F2: the replay counts a day dated tomorrow (another device's time zone), not one after it", () => {
  // Days 0 to 4 here; a device in a time zone ahead already sang day 5 while it is still day 4 here.
  const days = (n, from = 0) => Object.fromEntries(Array.from({ length: n }, (_, i) => [keyOf(from + i), { sec: 90, n: 1, ex: ["x"], pro: false }]));
  const here = { v: 1, days: days(5), rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true, stamped: true };
  const east = { v: 1, days: days(1, 5), rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true, stamped: true };
  assert.equal(onPlan(false, () => DM(here, east), noon(4)).rest.bank, 2, "tomorrow's day is the sixth: a rest day earned");
  const later = { ...east, days: days(1, 6) };
  assert.equal(onPlan(false, () => DM(here, later), noon(4)).rest.bank, 1, "a day after tomorrow earns nothing yet");
});

test("VTDays M1: a take rated nine days late on a covered day gives the rest day back as a merge does, within the cap", () => {
  // Free: days 0 to 5 (bank 2), day 6 missed and covered on day 7 (bank 1), days 7 to 15 (the twelfth: bank 2, the cap).
  freshDevice(false);
  for (let d = 0; d < 6; d += 1) practise(d);
  for (let d = 7; d < 16; d += 1) practise(d);
  assert.deepEqual([env.store.days.rest.bank, [...env.store.days.rest.used]], [2, [keyOf(6)]]);
  // Still on day 15: a take sung on day 6 is rated now.
  VTDays.record({ exerciseId: "late-take", sec: 30, saved: true, day: keyOf(6) });
  const device = env.store.days;
  assert.equal(device.rest.bank, 2, `the day is practised, nothing was spent, and the bank stays at the free cap: ${canon(device.rest)}`);
  assert.equal(DM(device, device).rest.bank, device.rest.bank, "as the merge works it out");
});

test("VTDays F9: a take recorded while Pro on a day whose first take read free makes it a Pro day, on the device and in the merge", () => {
  // Pro: days 0 to 10 (bank 2 after the sixth; the twelfth earns the third under Pro's cap).
  freshDevice(true);
  for (let d = 0; d < 11; d += 1) practise(d);
  // Day 11, the twelfth: the licence is still being checked, the first take reads free (no rest day banked at 2).
  env.plan.pro = false;
  practise(11);
  assert.deepEqual([env.store.days.days[keyOf(11)].pro, env.store.days.rest.bank], [false, 2]);
  // The licence confirms; the next take of the day is recorded while Pro.
  env.plan.pro = true;
  practise(11, "v1-diction");
  const device = env.store.days;
  assert.deepEqual([device.days[keyOf(11)].pro, device.rest.bank], [true, 3], "a Pro day, and its rest day banked");
  assert.equal(onPlan(true, () => DM(device, device), noon(11)).rest.bank, 3, "as the merge works it out");
});

test("VTDays: a device that records a day behind one it already holds, its clock set back, agrees with the merge once the clock is right", () => {
  freshDevice(false);
  practise(10);
  practise(12); // day 11 missed, covered with the starting rest day (bank 0)
  practise(9); // the clock set back three days
  env.clock.now = noon(12);
  VTDays.read();
  const device = env.store.days;
  assert.deepEqual([device.rest.bank, [...device.rest.used]], [0, [keyOf(11)]], "the rest day spent on day 11 stays spent");
  assert.equal(DM(device, device).rest.bank, device.rest.bank, "and the next sync shows the same bank");
});

test("VTDays: a take rated two weeks late, on a day before every other, works the bank out as a merge does", () => {
  // Free: days 0 to 10 (the sixth fills the bank to the cap of 2), day 11 missed and covered on day 12 (bank 1),
  // day 12 the twelfth (bank 2).
  freshDevice(false);
  for (let d = 0; d < 11; d += 1) practise(d);
  practise(12);
  assert.deepEqual([env.store.days.rest.bank, [...env.store.days.rest.used]], [2, [keyOf(11)]]);
  // Day 13: a take sung on day -1, the day before the first, is rated. In date order day 10 is now the twelfth day,
  // which earned nothing at the cap, and day 11 then spent one: the bank every merge works out is 1.
  env.clock.now = noon(13);
  VTDays.record({ exerciseId: "late-take", sec: 30, saved: true, day: keyOf(-1) });
  const device = env.store.days;
  assert.equal(device.rest.bank, 1, `the device works it out the same way, one rest day fewer than it showed: ${canon(device.rest)}`);
  assert.equal(DM(device, device).rest.bank, 1, "as the merge works it out");
  assert.equal(writesOfRead(), 0, "and the next read has nothing to put right");
});

test("VTDays: a day sung while the clock ran ahead for one take, then one behind it, earns its rest day when the merge does", () => {
  // Pro: days 3, 4, 5 and 7 (day 6 missed and covered on day 7: bank 0); the clock runs ahead to day 17 for one take,
  // then is right again for a take on day 11, the sixth day sung. Day 17 is after tomorrow: no merge counts it yet.
  freshDevice(true);
  [3, 4, 5, 7, 17, 11].forEach((d) => practise(d));
  openOn(12);
  const device = env.store.days;
  assert.deepEqual([device.rest.bank, DM(device, device).rest.bank], [0, 0], `no rest day before day 17 is tomorrow: ${canon(device.rest)}`);
  openOn(16);
  const later = env.store.days;
  assert.deepEqual([later.rest.bank, DM(later, later).rest.bank], [1, 1], "on day 16 it earns, on the device and in the merge");
});

/* —— Generous by choice, or a one-time change on upgrade: pinned so that a change to them is seen —— */

test("VTDays.merge F3 (f1): two devices that each spent their only rest day offline both stay covered (generous by choice)", () => {
  freshDevice(false);
  [0, 1, 3].forEach((d) => practise(d));
  const phone = env.store.days;
  freshDevice(false);
  [4, 6, 7].forEach((d) => practise(d));
  const laptop = env.store.days;
  freshDevice(false);
  [0, 1, 3, 4, 6, 7].forEach((d) => practise(d));
  const one = onPlan(false, () => seen(env.store.days, keyOf(7)), noon(7));
  const both = onPlan(false, () => seen(DM(phone, laptop), keyOf(7)), noon(7));
  assert.deepEqual(one.states, ["done", "done", "rest", "done", "done", "missed", "done", "done"], "one device that sang all of it had one rest day, for day 2");
  assert.deepEqual(both.states, ["done", "done", "rest", "done", "done", "rest", "done", "done"], "the merge keeps both days covered, each paid on its own device");
  assert.deepEqual([one.bank, both.bank, one.streak, both.streak], [1, 1, 2, 6]);
});

test("VTDays.merge F3: two Pro devices that each covered two days offline show four rest days where one device shows two", () => {
  // Days 0 to 5 shared: Pro, bank 2. The laptop covers days 6 and 8 (it sang 7), the phone 10 and 11 (it sang 9).
  freshDevice(true);
  for (let d = 0; d < 6; d += 1) practise(d);
  const shared = env.store.days;
  const goOn = (sang, opens) => {
    env.store.days = copy(shared);
    sang.forEach((d) => practise(d));
    opens.forEach((d) => openOn(d));
    return env.store.days;
  };
  const laptop = goOn([7, 9, 13], []);
  const phone = goOn([9], [12, 13]);
  assert.deepEqual([[...laptop.rest.used], [...phone.rest.used]], [[keyOf(6), keyOf(8)], [keyOf(10), keyOf(11)]]);
  const m = onPlan(true, () => DM(laptop, phone), noon(13));
  assert.deepEqual([...m.rest.used], [6, 8, 10, 11].map(keyOf), "four rest days shown");
  assert.equal(m.rest.bank, 0, "and the bank paid for none of them twice");
});

test("VTDays.merge F3 (f2): one device flown west earns a rest day before the day it covers, and its first sync gives that day back", () => {
  freshDevice(false);
  [1, 2, 4, 5].forEach((d) => practise(d)); // day 3 covered on day 4: bank 0
  env.clock.now = at(8, 0, 30);
  VTDays.record({ exerciseId: "a", sec: 90 }); // the fifth day; days 6 and 7 not covered (bank 0)
  env.clock.now = at(7, 19, 30);
  VTDays.record({ exerciseId: "b", sec: 90 }); // 5 hours west: day 7, the sixth day, earns one; the next read covers day 6
  VTDays.read();
  const device = env.store.days;
  assert.deepEqual([device.rest.bank, [...device.rest.used]], [0, [keyOf(3), keyOf(6)]]);
  assert.equal(DM(device, device).rest.bank, 1, "the merge forgives the day the device paid for with that rest day");
});

test("VTDays: a day recorded while the clock ran ahead earns on the device at once, and in a merge once it is tomorrow (documented)", () => {
  // Free: days 0 to 4; the clock runs ahead to day 7 for a take, the sixth day sung (bank 2); then it is right: day 5.
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  practise(7);
  openOn(5);
  const device = env.store.days;
  const synced = DM(device, device);
  env.clock.now = noon(6);
  const nextDay = DM(device, device);
  assert.deepEqual([device.rest.bank, synced.rest.bank, nextDay.rest.bank], [2, 1, 2], "a sync on day 5 shows one rest day fewer, until day 7 is tomorrow");
});

test("VTDays L2: an older build that dropped spent days past 120 gives one back at the first sync (a one-time change)", () => {
  freshDevice(false, 0, older);
  const end = playCycle(125, 0, older);
  older.clock.now = noon(end - 1);
  const ledger = older.store.days;
  assert.deepEqual([ledger.rest.used.length, ledger.rest.bank], [120, 1], "the older build kept the newest 120 of 125 spent days");
  const synced = onPlan(false, () => DM(ledger, ledger), noon(end - 1));
  assert.equal(synced.rest.bank, 2, "the five it dropped cost nothing in the replay");
});
