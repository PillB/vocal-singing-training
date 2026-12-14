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
//   on bd03ec8 (QA-99 round 3, red team round 4): A1 to A3, a tab or a device still on 91333a0 strips every row's
//   plan at its sync, or writes a row with none, and such rows were read back by the older build's rule alone (a
//   rest day this build gave back defeats it) or, in a copy marked `stamped`, not at all: they banked under the
//   wrong cap (a Pro learner's third rest day lost, a free learner over the free cap); A4, a tab of each
//   build wrote each other's count back for ever (a day after tomorrow in the ledger); B5, a free learner's rows
//   were stamped Pro when Pro's rule happened to give the bank an older merge took whole; C1 and C2, a handover's
//   parts each kept every rest day the shared browser spent, or none; D2, a take with the clock set back four days
//   or more left the device's bank one above the next sync's once the clock was right.
//   on 346c105 (QA-99 round 4, red team round 5): F1, a Pro learner who lapsed kept a bank on the older build that
//   only Pro gives back, and this build read that device's own copy free (a rest day turned missed, the run broken);
//   F2, every read replayed the whole ledger, also when nothing had changed since the last; F3, a rest day the
//   shared browser spent went to whoever's date it bore, not to the read that spent it (the owner's spending after
//   their last take, or on the day of the handover, went to the newcomer); F4, on a handover the day the newcomer
//   began, the owner's row kept the newcomer's plan; and the law's bank was the build's own replay, checked against
//   nothing outside it.
//   on d8ad055 (QA-99 round 5, red team round 6): M1, on a same-day handover a part with no other day on its side
//   kept the shared row's Pro, which may be the other person's (a free friend's account then banked a third rest
//   day over the free cap); M2, a sync that merged before the upgraded page's first read took the device's own
//   older-build copy for an outside one (tests/node/sync-upgrade-order.test.mjs).
//
// Laws, each over RUNS generated triples (10,000 by default; JOIN_LAWS_RUNS=2000 for a quick run): commutative,
// associative, idempotent (merging a copy with itself gives what the rules written out below say, an oracle in
// this file, not another merge), no lost take, no minted rest (the bank is exactly the rules' bank, 0 to 3), and
// the same as one device: a device's ledger merged with any earlier copy of itself, or with itself, shows what the
// device itself shows (bank, streak, best run, practice days, the week, minutes, the comeback and every day's
// state), and read() of the merged copy writes nothing. A device on the older build (a frozen copy of 91333a0's
// js/practice-days.js, tests/fixtures/practice-days-91333a0.js.txt) is held to what that build showed: the first
// read of this build shows the same, and so does the first sync, but for a rest day that build charged on a day
// later rated practised, given back (F8, the one visible change, stated in docs/41 QA-99). Since round 4 the same
// holds after each of a device's own steps (its ledger then, merged with itself and with the step before), with a
// tab of the same browser still on the older build syncing between steps: both tabs' reads stop after at most one
// write each, and its sync changes nothing the learner sees but for the plans its merge strips (stated in docs/41).
// A handover's two parts each show what their own person alone shows (generated handovers, the owner opening the
// app after their last take or handing over on a day they sang, a part that holds that day alone), and each day of a
// part carries its person's plan (round 6). Since round 5 every bank the law compares is also held to the rules
// replayed day by day in this file (oracleRest), some older-build devices belong to a Pro learner who lapsed, and one
// device is held to a day-by-day model (livedDevice). Neither is independent of the app's rules as such: oracleRest
// and stampRows restate the same refund and forgiveness rules as js/practice-days.js, and stampRows copies its kept
// rule (legacyPlan) word for word, so a fault written the same way in both passes. They catch a replay that departs
// from the rules as written here (a cap, a sixth day, a gap covered in part). livedDevice shares neither code nor
// replay with the app, but covers one device of this build on a right clock, its takes in day order: no late
// rating, no clock moved, no older build, no merge (QA-99 round 6, L4).
//
// Inputs are written by the apps' own code, not typed: each device's ledger comes from VTDays.record, read and
// markBasics on a clock the test moves (back up to seven days, ahead, across a time zone, late ratings up to five
// days back, the plan changing between two takes of a day or reading free for one take), on this build or the
// older one, with a tab of the older build syncing now and then; some are spoiled as a broken writer leaves them;
// bags are split as a handover splits them. A failure prints the seed and the counterexample shrunk by
// tests/node/prop-gen.mjs. JOIN_LAWS_SEED and JOIN_LAWS_RUNS change the run.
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

/** A window of `sources`; with `share`, a second tab of that window's browser: one clock, plan and storage. */
function loadWindow(sources, share = null) {
  const clock = share ? share.clock : { now: new Date(2026, 8, 1, 12).getTime() };
  const plan = share ? share.plan : { pro: false };
  const store = share ? share.store : textStore();
  // On the page, a write of the ledger or of the loop schedules the next sync: every one is counted. So is the work
  // of a replay, which gathers the days into sets: the days of every set the window's code makes (QA-99 round 5, F2).
  const count = { days: 0, loop: 0, work: 0 };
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
    Set: class extends Set {
      constructor(items) {
        super(items);
        count.work += this.size;
      }
    },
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
// A tab of this build's browser still on the older build, opened before the deploy: the same storage, clock and plan.
const staleTab = loadWindow(OLDER_BUILD, env);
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
/** The cap of a row's plan (every counted row is given one when its copy is read). */
const capOf = (row) => (row.pro === true ? 3 : 2);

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
 * A copy's counted rows with no plan (an older build wrote them, or its merge stripped them), read on a device of
 * plan `pro` on `today`: all of them get one plan, the one that gives the copy's bank back under the older build's
 * rule (olderBank) or this build's (oracleRest). Free when free does; Pro when the bank is 3, which only Pro holds,
 * or when only Pro does and the device is Pro, or the copy is the device's own (`own`, its read) and no day it
 * spent a rest day on counts as practised (QA-99 round 5, F1: such a day says an older merge put the copy together
 * from another device's record, whose bank it took); otherwise free, and free when the copy has no bank to go by.
 * Which plan the rule chose and why, for the laws that allow a lapsed Pro learner's copy read free one rest day
 * fewer.
 */
function stampRows(ledger, rows, spent, pro, today, own = false) {
  const bare = Object.keys(rows).filter((k) => counted(rows[k]) && typeof rows[k].pro !== "boolean");
  if (!bare.length) return "none";
  const bank = obj(obj(ledger).rest).bank;
  const target = Math.max(0, Math.floor(bank));
  const as = (plan) => (k) => (typeof rows[k].pro === "boolean" ? rows[k].pro : plan);
  const tried = (plan) => Object.fromEntries(Object.keys(rows).map((k) => [k, { ...rows[k], pro: as(plan)(k) }]));
  const gives = (plan) => olderBank(rows, spent, as(plan)) === target || oracleRest(tried(plan), spent, today).bank === target;
  const known = typeof bank === "number" && Number.isFinite(bank);
  const onlyPro = known && target !== 3 && !gives(false) && gives(true);
  const kept = own && !spent.some((k) => counted(rows[k]));
  const plan = known && (target === 3 || (onlyPro && (!!pro || kept)));
  for (const k of bare) rows[k].pro = plan;
  return onlyPro && !plan ? "only Pro, read free" : "stamped";
}

/**
 * One copy as the rules read it on a device of plan `pro` on `today`: rows under real day keys, the rest days spent
 * from its first practice day on, every counted row with a plan (stampRows).
 */
function readCopy(ledger, pro, today, own = false) {
  const src = obj(obj(ledger).days);
  const rows = {};
  for (const k of Object.keys(src)) if (validDay(k)) rows[k] = isRow(src[k]) ? { ...src[k] } : {};
  const first = Object.keys(rows).filter((k) => restDay(k) && counted(rows[k])).sort()[0];
  const spent = list(obj(obj(ledger).rest).used).filter((k) => validDay(k) && first !== undefined && k >= first);
  const stamp = stampRows(ledger, rows, spent, pro, today, own);
  return { rows, spent, backfilled: !!obj(ledger).backfilled, stamp };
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
 * counts the day, every sixth earns one below the cap of the plan that day was practised on, and what the device
 * owed is let go; on a covered day it did not practise, read() spent one. A covered day after tomorrow, or one
 * practised after all, costs nothing. The count reached is the older build's: six for every six practised days of
 * any date, so a tab of that build has nothing to earn again.
 */
function oracleRest(rows, spent, today) {
  const end = dayAfter(today);
  const sang = new Set(Object.keys(rows).filter((k) => restDay(k) && counted(rows[k]) && k <= end));
  const covered = new Set(spent.filter((k) => k <= end));
  const days = [...sang, ...covered].sort();
  let bank = 1;
  let sung = 0;
  for (let k = days[0]; k && k <= days[days.length - 1]; k = dayAfter(k)) {
    if (sang.has(k)) {
      sung += 1;
      if (sung % 6 === 0 && bank < capOf(rows[k])) bank += 1;
      bank = Math.max(0, bank);
    } else if (covered.has(k)) {
      bank -= 1;
    }
  }
  const all = Object.keys(rows).filter((k) => counted(rows[k])).length;
  return { bank: Math.max(0, bank), earnedAt: 6 * Math.floor(all / 6), used: [...new Set(spent)].sort() };
}

/** Several copies merged as the rules say, on a device of plan `pro` whose today is `today`. */
function oracleLedger(copies, pro, today) {
  const read = copies.map((c) => readCopy(c, pro, today));
  const keys = [...new Set(read.flatMap((c) => Object.keys(c.rows)))];
  const days = Object.fromEntries(keys.map((k) => [k, oracleRow(read.filter((c) => c.rows[k]).map((c) => c.rows[k]))]));
  const spent = read.flatMap((c) => c.spent);
  return { v: 1, days, rest: oracleRest(days, spent, today), backfilled: read.some((c) => c.backfilled) };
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
function playStep(step, day, w = env, log = null) {
  const s = obj(step);
  if (s.flip) w.plan.pro = !w.plan.pro;
  const gap = int(s.gap, 0, 6);
  if (gap && s.open) {
    w.clock.now = noon(day + gap - 1);
    w.win.VTDays.read();
  }
  // A clock set back: today reads earlier than the last day this device sang on.
  const today = Math.max(0, day + gap - int(s.back, 0, 7));
  wrongClock(s, today, w);
  w.clock.now = noon(today);
  const late = int(s.late, 0, 5);
  if (late && today >= late) take(w, "late-take", 30, { saved: true, day: keyOf(today - late) });
  sing(s, w);
  const basics = list(s.basics);
  if (basics.length) w.win.VTDays.markBasics({ len: LENS[int(basics[0], 0, 4)], track: TRACKS[int(basics[1], 0, 1)] });
  if (w === env && s.stale) staleStep(int(s.stale, 1, 2), log);
  return today + 1;
}

/** A ledger in a sync bag, as mergePulled reads it. */
const bagOf = (days) => ({ v: 1, profileId: "p", progress: {}, days: copy(days) });

/**
 * Both tabs of the browser hear each other's writes and read (this build's first, it heard the older tab's sync);
 * a tab whose read wrote syncs with the account (its own merge), which writes the storage again, which the other
 * hears. The writes of each tab's reads, and whether both then read without writing.
 */
function dance(account) {
  const writes = { this: 0, older: 0, settled: false };
  let acct = account;
  let quiet = 0;
  for (let i = 0; i < 8 && quiet < 2; i += 1) {
    const tab = i % 2 === 0 ? env : staleTab;
    const was = tab.count.days;
    tab.win.VTDays.read();
    if (tab.count.days === was) {
      quiet += 1;
      continue;
    }
    quiet = 0;
    writes[tab === env ? "this" : "older"] += 1;
    acct = tab === env ? VTSync.mergeBag(bagOf(env.store.days), bagOf(acct)).days : staleTab.win.VTDays.merge(env.store.days, acct);
    tab.win.VTStorage.setDays(acct);
  }
  writes.settled = quiet >= 2;
  return writes;
}

/**
 * A tab of the same browser still on the older build, after this build's step (QA-99 round 4, A1 to A4): it records
 * a take (`kind` 1) and syncs, or only syncs (2). Its sync merges this browser's copy with the account's, which
 * holds what this tab pushed, by the older build's merge, which drops every row's plan; the result is written here
 * and pushed. Then both tabs read in turn (dance). The log gets what the learner saw before and after, whether the
 * days had more than one plan or Pro days on a free device (a plan the strip may lose, and the read cannot give
 * back: stated in docs/41 QA-99), whether more than 120 days were spent (that merge keeps the newest 120: L2), and
 * the writes.
 */
function staleStep(kind, log) {
  const today = VTDays.dayKey();
  const was = env.store.days;
  const shown = was ? seen(was, today) : null;
  const plans = new Set(Object.values(daysOf(was)).filter(counted).map((r) => r.pro === true));
  if (kind === 1) staleTab.win.VTDays.record({ exerciseId: "stale-take", sec: 90 });
  const pushed = was || env.store.days;
  const account = staleTab.win.VTDays.merge(env.store.days, pushed);
  staleTab.win.VTStorage.setDays(account);
  const writes = dance(account);
  // Also a plan the read gave back otherwise, as the rules stamp the stripped copy: Pro rows read free on a Pro
  // device since free gives their bank back too (QA-99 round 5: found when the shifted generator reached one; the
  // strip losing plans is stated since round 4).
  const now = daysOf(env.store.days);
  const told = readCopy(account, env.plan.pro, today, true).rows;
  const otherwise = Object.entries(daysOf(was)).some(([k, row]) => counted(row) && typeof row.pro === "boolean" && isRow(now[k]) && now[k].pro !== row.pro && told[k]?.pro === now[k].pro);
  const plansLost = plans.size > 1 || (plans.has(true) && !env.plan.pro) || otherwise;
  const dropped = usedOf(was).length > 120;
  list(log).push({ kind, today, shown, now: seen(env.store.days, today), plansLost, dropped, writes });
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
 * A device of this build also keeps the ledger after each of its own steps, with its clock and plan (`steps`),
 * and what each older tab's step did (`stale`), for the law after every action.
 */
function deviceLedger(f, device, memo = {}) {
  const d = obj(device);
  const w = d.legacy ? older : env;
  const start = sharedState(f, !!d.pro, memo, w);
  w.plan.pro = start.pro;
  w.store.days = start.days ? JSON.parse(start.days) : null;
  let day = start.day;
  let then = w.store.days;
  const steps = [];
  list(d.steps).forEach((step, i) => {
    const stale = [];
    day = playStep(step, day, w, stale);
    steps.push({ days: w.store.days, clock: w.clock.now, pro: w.plan.pro, stale: stale[0] || null });
    if (i + 1 === int(d.snap, 0, 99)) then = w.store.days;
  });
  if (d.legacy && d.lapse) day = playLapse(d.lapse, day, w);
  const end = Math.max(day - 1, lastSung(w.store.days));
  w.clock.now = noon(end);
  if (w.store.days) w.win.VTDays.read();
  const own = w.store.days;
  const run = { own, then, pro: w.plan.pro, today: keyOf(end), clock: noon(end), legacy: !!d.legacy, lapse: !!(d.legacy && d.lapse), junk: !!d.junk, start: start.days, steps };
  // The steps after the earlier copy: all of them when it is the start (`snap` 0, or past the last step).
  const later = steps.slice(int(d.snap, 0, 99) > steps.length ? 0 : int(d.snap, 0, 99));
  run.plansLost = later.some((x) => x.stale?.plansLost);
  run.dropped = later.some((x) => x.stale?.dropped);
  run.clockWrong = [...list(f.shared), ...list(d.steps)].some((s) => obj(s).back || obj(s).ahead || obj(s).west);
  if (d.legacy && own) run.shown = onDevice(older, run.pro, run.clock, () => seen(own, run.today, older));
  run.ledger = d.junk ? spoil(copy(own), d.junk) : own;
  return run;
}

/**
 * A Pro learner on the older build who lapses (QA-99 round 5, F1): Pro for `pro` days (20 to 120), then free for
 * `free` (0 to 30) up to the upgrade, a day skipped now and then (opened on some, which spends rest), every take
 * recorded when it is sung, as the app records it. The day after.
 */
function playLapse(lapse, day, w) {
  const [pro, free, seed] = list(lapse);
  const r = makeRandom(int(seed, 0, 2 ** 20));
  const patchy = r.pick([0.05, 0.12, 0.2]);
  const until = day + int(pro, 1, 150);
  const end = until + int(free, 0, 30);
  for (let d = day; d < end; d += 1) {
    w.plan.pro = d < until;
    if (!r.bool(patchy)) take(onDevice(w, w.plan.pro, at(d, 20), () => w), "lapse-take", 120);
    else if (r.bool(0.3)) onDevice(w, w.plan.pro, at(d, 8), () => w.win.VTDays.read());
  }
  w.plan.pro = false;
  return end;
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
  // A tab still on the older build records a take and syncs, or only syncs (this build's devices).
  if (r.bool(0.08)) s.stale = r.int(1, 2);
  return perturb(r, s);
};
// The clock set back or ahead, a flight west, the plan changing for one take or in the middle of a day.
const perturb = (r, s) => {
  if (r.bool(0.03)) s.back = r.int(1, 7);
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
  // A Pro learner who lapsed before the upgrade (QA-99 round 5, F1).
  if (d.legacy && r.bool(0.3)) d.lapse = [r.int(20, 120), r.int(0, 30), r.int(0, 2 ** 20)];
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
function nothingLost(a, b, m, pro) {
  const A = readCopy(a, pro, MERGE_TODAY());
  const B = readCopy(b, pro, MERGE_TODAY());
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


/** What the one-device law compared: devices of each build, the steps after which it compared, older tabs' steps. */
const oneDevice = { own: 0, older: 0, lapsed: 0, steps: 0, stale: 0, plansLost: 0, moreRest: 0, fewerRest: 0 };

/**
 * What a learner sees after a sync, against what they saw before it, when the sync may bring up to `extra` rest days
 * the device did not hold, or take up to `fewer` away: the practice is the same, a day's state changes only from
 * missed to rest, and the bank plus the days it newly covers moves by no more than that. With neither, nothing
 * changes.
 */
function atMostMore(label, was, now, extra, fewer = 0) {
  if ((!extra && !fewer) || same(label, was, now) === true) return same(label, was, now);
  const fixed = ["practiceDays", "minutes", "weekDays", "daysAway"].find((k) => was[k] !== now[k]);
  if (fixed) return `${label}: ${fixed} ${was[fixed]} became ${now[fixed]}`;
  const moved = (a, b) => a.length !== b.length || a.some((s, i) => s !== b[i] && !(s === "missed" && b[i] === "rest"));
  if (moved(was.states, now.states) || moved(was.week, now.week)) return same(`${label}: a day other than a missed one changed`, was, now);
  const covered = now.states.filter((s, i) => s !== was.states[i]).length;
  const gained = now.bank + covered - was.bank;
  if (gained < -fewer || gained > extra) return `${label}: bank ${was.bank} became ${now.bank} with ${covered} days newly covered, ${extra} more and ${fewer} fewer allowed`;
  oneDevice[gained < 0 ? "fewerRest" : "moreRest"] += gained ? 1 : 0;
  return now.streak >= was.streak && now.best >= was.best ? true : same(`${label}: a run got shorter`, was, now);
}

/**
 * The bank a device of this build holds against the rules replayed day by day over its own days and spent days
 * (oracleRest, written out in this file), not against another merge: both sides of the law's other checks work the
 * bank out with the same code (replayRest), which a fault in it would pass (QA-99 round 5). Not an independent
 * oracle (QA-99 round 6, L4): oracleRest restates the app's refund and forgiveness rules, and the plan its rows are
 * read with comes from stampRows, which copies the app's kept rule word for word; a rule wrong in the same way in
 * both is not seen here.
 */
function bankAsLived(label, ledger, pro, today) {
  const { rows, spent } = readCopy(ledger, pro, today, true);
  const want = oracleRest(rows, spent, today).bank;
  const got = obj(obj(ledger).rest).bank;
  return got === want ? true : `${label}: bank ${got}, where the rules lived day by day give ${want}`;
}

/** The rest record of a ledger as a law compares it: the bank and the rest days spent, each once, in order. */
const restOf = (ledger) => ({ bank: obj(obj(ledger).rest).bank, used: [...new Set(usedOf(ledger))].sort() });

/**
 * An older tab's step (staleStep): both tabs' reads stopped, after at most one write each (QA-99 round 4, A4: they
 * wrote each other's answer back for ever); and its sync changed nothing the learner sees, but for plans the strip
 * lost (A1, A2: days sung on both plans, or Pro days read on a free device, stated in docs/41 QA-99).
 */
function staleHolds(x) {
  if (!x) return true;
  oneDevice.stale += 1;
  const w = x.writes;
  if (!w.settled || w.this > 1 || w.older > 1) return `the two tabs' reads wrote ${w.this} and ${w.older} times${w.settled ? "" : " and did not stop"}`;
  if (x.kind !== 2 || !x.shown) return true;
  if (x.plansLost || x.dropped) {
    oneDevice.plansLost += 1;
    return true;
  }
  return same("what the learner saw before an older tab's sync against after it", x.shown, x.now);
}

/**
 * One step of a device of this build (QA-99 round 4), the app opened then: a second read writes nothing; the ledger
 * merged with itself, and with the ledger of the step before, holds the bank and the rest days the device holds (D2:
 * a clock set back four days or more showed one rest day more than the next sync); and an older tab's step holds
 * (staleHolds). A merge with the step before an older tab's sync that lost plans gives them back: it may hold more.
 */
function stepHolds(step, prev) {
  oneDevice.steps += 1;
  if (!step.days) return true;
  env.store.days = copy(step.days);
  VTDays.read();
  const opened = env.store.days;
  const quiet = quietRead("the step's read", opened);
  if (quiet !== true) return quiet;
  const own = restOf(opened);
  const lived = bankAsLived("the device", opened, env.plan.pro, VTDays.dayKey());
  if (lived !== true) return lived;
  const self = same("the device against merge(it, itself)", own, restOf(DM(opened, opened)));
  const back = restOf(DM(opened, prev || opened));
  // A merge with the step before gives back the plans an older tab's sync lost (more), and the spent days past the
  // newest 120 it dropped (fewer).
  const lost = (step.stale?.plansLost && back.bank >= own.bank) || step.stale?.dropped;
  return all(self, lost || same("the device against merge(it, the step before)", own, back), staleHolds(step.stale));
}

/** The law after each of a device's own steps, on its clock and plan then (stepHolds). */
function afterEachStep(run) {
  let prev = run.start ? JSON.parse(run.start) : null;
  for (const [i, step] of run.steps.entries()) {
    const verdict = onDevice(env, step.pro, step.clock, () => stepHolds(step, prev));
    if (verdict !== true) return `after the device's step ${i + 1}: ${verdict}`;
    prev = step.days;
  }
  return true;
}

/**
 * A device of this build: its ledger merged with an earlier copy of itself, and with itself, shows what it shows,
 * and read() of the merged copy writes nothing, also when the clock was wrong (every read works the bank out as a
 * merge does, on the device's own clock: QA-99 round 4); and so after each of its own steps (afterEachStep). A copy
 * from before an older tab's sync that lost plans gives them back: up to a rest day more for each, which read() may
 * spend on the days just missed; and lists again the spent days past the newest 120 that sync dropped (L2:
 * cutSince), each shown as rest once more (QA-99 round 5: found when the lapses were added to the generator).
 */
function asTheDeviceShows(t, run) {
  const on = (fn) => onDevice(env, run.pro, run.clock, fn);
  const merged = (name, x) => once(t, `one:${name}`, () => on(() => DM(run.own, x)));
  const shown = on(() => seen(run.own, run.today));
  const then = on(() => seen(merged("then", run.then), run.today));
  return all(
    on(() => bankAsLived("the device", run.own, run.pro, run.today)),
    run.plansLost || run.dropped
      ? atMostMore("the device against merge(now, a copy from before plans or spent days were lost)", shown, then, 3 + cutSince(run.then, run.own), run.dropped ? 3 : 0)
      : same("the device against merge(now, an earlier copy of itself)", shown, then),
    same("the device against merge(now, now)", shown, on(() => seen(merged("now", run.own), run.today))),
    on(() => quietRead("merge(now, now)", merged("now", run.own))),
    run.plansLost || run.dropped || on(() => quietRead("merge(now, an earlier copy)", merged("then", run.then))),
    // Worked out once per device: five triples of a family may pick it first.
    (run.afterSteps ??= afterEachStep(run))
  );
}

/**
 * Spent days an earlier copy lists that the later one does not: an older build keeps the newest 120 (L2), and a
 * sync with the earlier copy lists them again, so they show as rest days once more.
 */
function cutSince(then, now) {
  const kept = new Set(usedOf(now));
  return new Set(usedOf(then).filter((k) => !kept.has(k))).size;
}

/** Days an older build charged a rest day for and that count as practised (it gave none back; this build does, M1). */
function refunds(ledger, today) {
  const { rows, spent } = readCopy(ledger, false, today);
  return [...new Set(spent)].filter((k) => k <= dayAfter(today) && restDay(k) && counted(rows[k])).length;
}

/**
 * A device of the older build (F1): this build's first read shows what that build showed, but for the rest days
 * that build charged on days later rated practised, each given back (M1) and maybe spent on the days just missed
 * (F8: atMostMore), shown since round 4 at the first read, and for a clock that was wrong (the older build counted
 * days in the order they came, this build in day order: one more or one fewer), and for a lapsed Pro learner's copy
 * that only Pro gives back, read on a free device (one fewer, stated in docs/41 QA-99). The first sync with its own
 * copy shows what the first read showed, and its read writes nothing; one with an earlier copy may give back a Pro
 * plan that copy's bank proves (one more), and lists again the spent days that build cut since (L2: cutSince).
 */
function asTheOlderBuildShowed(t, run) {
  const on = (fn) => onDevice(env, run.pro, run.clock, fn);
  const first = on(() => seen(run.own, run.today));
  const read = env.store.days;
  const synced = (name, x) => once(t, `older:${name}`, () => on(() => DM(read, x)));
  const wrong = run.clockWrong ? 1 : 0;
  // The rest days given back (M1), a wrong clock's one, and those an older build that kept the newest 120 spent
  // days only (L2) charged for days it then dropped: up to the cap.
  const back = refunds(run.own, run.today) + wrong + (usedOf(run.own).length >= 120 ? 3 : 0);
  const fewer = wrong + (readCopy(run.own, run.pro, run.today, true).stamp === "only Pro, read free" ? 1 : 0);
  return all(
    atMostMore("what the older build showed against this build's first read", run.shown, first, back, fewer),
    same("this build's first read against its first sync with its own copy", first, on(() => seen(synced("now", run.own), run.today))),
    atMostMore("this build's first read against its first sync with an earlier copy", first, on(() => seen(synced("then", run.then), run.today)), 1 + cutSince(run.then, run.own)),
    on(() => quietRead("the first sync", synced("now", run.own)))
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
  oneDevice.lapsed += run.lapse ? 1 : 0;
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
    return nothingLost(m.a, m.b, m.ab(), obj(t).merger);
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
    loop: a.loop,
    pitchChecks: oracleChecks(a.pitchChecks)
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
      nothingLost(a.days, b.days, m.days, obj(t).merger),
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
        t.diagnostic(`compared: ${oneDevice.own} ledgers of this build, after ${oneDevice.steps} of their steps, and ${oneDevice.older} of the older build, ${oneDevice.lapsed} of them a Pro learner's who lapsed (the others spoiled)`);
        t.diagnostic(`older tabs' steps: ${oneDevice.stale}, of which ${oneDevice.plansLost} syncs lost plans (days of both plans, Pro days on a free device, or Pro days read free since free gives their bank back too)`);
        t.diagnostic(`${oneDevice.moreRest} comparisons showed rest days given back (F8) or plans given back, ${oneDevice.fewerRest} one fewer (a wrong clock on the older build, a lapsed Pro learner's copy read free)`);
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

/* —— The pitch checks a bag carries (js/pitch-check.js), merged by mergeChecks —— */

// The rules, written from the stated contract and not from the code: a check is kept once by its id, and of two
// copies of one id the one whose canonical text sorts last; newest first, a moment's checks by id; without
// js/pitch-check.js the newest 24, with it its tidy(): the newest 12, or the newest 11 and the oldest check with an
// outcome when that one is older than all of them.
const checkSort = (x, y) => Date.parse(y.at) - Date.parse(x.at) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
function uniqueChecks(entries) {
  const byId = new Map();
  for (const e of list(entries)) {
    const ok = e && typeof e.id === "string" && !Number.isNaN(Date.parse(e.at)) && Array.isArray(e.trials);
    if (ok && (!byId.has(e.id) || canon(e) > canon(byId.get(e.id)))) byId.set(e.id, e);
  }
  return [...byId.values()].sort(checkSort);
}
function oracleChecks(entries) {
  return uniqueChecks(entries).slice(0, 24);
}
function oracleTidy(entries) {
  const all = uniqueChecks(entries);
  if (all.length <= 12) return all;
  const base = all.filter((c) => c.summary && c.summary.valid).pop();
  const kept = all.slice(0, 12);
  return base && !kept.includes(base) ? kept.slice(0, 11).concat(base) : kept;
}

// A check is made once with its id and its moment (js/pitch-check.js makeRecord): copies of one id differ only in
// what was kept of it (its trials, its outcome). Ids share moments, so the order within a moment is drawn too, and a
// pool of 40 now and then takes the union past both caps.
const genCheckTriple = (r) => ({
  pool: r.array(1, r.bool(0.15) ? 40 : 12, () => [r.int(0, 30), r.int(0, 2), r.int(0, 1)]),
  sides: [0, 1, 2].map(() => r.array(0, 14, () => r.int(0, 39)))
});
const checkOf = (p) => {
  const k = int(list(p)[0], 0, 30);
  const trials = Array.from({ length: int(list(p)[1], 0, 2) }, (_, i) => ({ target: 60 + i, cents: 10 * i }));
  return { id: `pc-${k}`, at: new Date(Date.UTC(2026, 7, 1 + (k % 9), k % 2)).toISOString(), trials, summary: { valid: int(list(p)[2], 0, 1) === 1 } };
};
function checksOf(t, i) {
  const pool = list(obj(t).pool);
  return pool.length ? list(list(obj(t).sides)[i]).map((j) => checkOf(pool[int(j, 0, 99) % pool.length])) : [];
}

/** The laws of the checks' merge on a page with or without js/pitch-check.js, against that page's rule. */
function checkLaws(w, rule, label) {
  const bag = (pcs) => ({ v: 1, profileId: "default", progress: {}, reviews: [], holdLogs: [], pitchChecks: pcs });
  const M = (x, y) => w.win.VTSync.mergeBag(bag(x), bag(y)).pitchChecks;
  const sides = (t) => [0, 1, 2].map((i) => checksOf(t, i));
  return {
    commutative: (t) => {
      const [a, b] = sides(t);
      return same(`${label}: mergeBag(a, b) against mergeBag(b, a)`, M(a, b), M(b, a));
    },
    associative: (t) => {
      const [a, b, c] = sides(t);
      return same(`${label}: mergeBag(mergeBag(a, b), c) against mergeBag(a, mergeBag(b, c))`, M(M(a, b), c), M(a, M(b, c)));
    },
    idempotent: (t) => {
      const [a, b] = sides(t);
      const m = M(a, b);
      return all(same(`${label}: mergeBag(a, a) against the rule`, M(a, a), rule(a)), same(`${label}: mergeBag(m, m) against m`, M(m, m), m));
    },
    "no lost check": (t) => {
      const [a, b] = sides(t);
      const m = M(a, b);
      const lost = rule([...a, ...b]).filter((c) => !m.some((k) => canon(k) === canon(c)));
      return lost.length ? `${label}: the rule keeps checks the merge dropped: ${canon(lost)}` : true;
    }
  };
}

lawTests("mergeBag's pitch checks (page without js/pitch-check.js)", checkLaws(loadWindow(THIS_BUILD), oracleChecks, "cap 24"), genCheckTriple, 7);
lawTests("mergeBag's pitch checks (page with js/pitch-check.js)", checkLaws(loadWindow([source("../../js/pitch-check.js"), ...THIS_BUILD]), oracleTidy, "tidy"), genCheckTriple, 8);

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
  // Rows with no plan in a copy that says it is stamped (a tab still on the older build wrote them, QA-99 round 4,
  // A3) are read as any copy's: the Pro copy's bank of 3 gives them Pro on any device, not the plan of the merger.
  for (const plan of [false, true]) {
    const bare = { ...pro, stamped: true };
    assert.equal(onPlan(plan, () => DM(bare, { ...free, stamped: true }).rest.bank), 3, `rows with no plan, merged on ${plan ? "Pro" : "free"}`);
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
  // The count an older build keeps (six of six practised days) is written for an older tab; this build reads none.
  assert.deepEqual(rounds, Array(4).fill([1, 6, 0]), "every round: bank 1, nothing earned yet, and read() writes nothing, so no sync follows");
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

// QA-99 round 4 (the older build's rule kept beside this build's). Wrong behaviour rejected: rows read by this
// build's rule alone, which gives both covered days back, so no plan gives the 1 that build kept and they read free.
// Control: the older build showed 1.
test("VTDays F1: a Pro learner whose older build charged two covered days later rated practised reads Pro, and both come back (F8)", () => {
  // The older build: Pro, days 0 to 11 (bank 3); days 12 and 13 each covered at 00:10 the day after, when the take
  // sung on it at 23:50 is rated (that build gives nothing back): bank 1.
  for (const [pro, bank] of [[true, 3], [false, 2]]) {
    const u = upgraded(() => {
      older.plan.pro = true;
      for (let d = 0; d < 12; d += 1) practise(d, "s4-lip-trills", older);
      for (const d of [12, 13]) {
        older.clock.now = at(d + 1, 0, 10);
        older.win.VTDays.record({ exerciseId: "late-take", sec: 30, saved: true, day: keyOf(d) });
      }
      older.plan.pro = pro;
      return 14;
    }, pro);
    // A Pro device reads them Pro: the older rule's Pro bank is 1 and its free bank 0. A lapsed learner's free
    // device reads them free, one rest day fewer (stated in docs/41 QA-99): its own copy is not taken as proof of
    // the plan, since a covered day that counts as practised is also what an older merge of two devices leaves,
    // whose bank is another device's (round 5, F1).
    assert.deepEqual([u.was.bank, u.first.bank, u.synced.bank], [1, bank, bank], `on a ${pro ? "Pro" : "free"} device`);
  }
});

// QA-99 round 5, F1 (red team 5, s/r1-lapsed-streak.mjs). Wrong behaviour rejected (346c105): the device's own copy
// was read with the plan the licence reads now, so on the free device of a lapsed Pro learner its rows read free
// although only Pro gives back the 1 it kept: the bank worked out to 0, day 15 turned missed, the run of 13 broke
// and the comeback showed. Control: the older build, and the same copy on a device that reads Pro.
test("VTDays F1 (round 5): a lapsed Pro learner's own copy, read on the free device that kept it, keeps the run the older build showed", () => {
  freshDevice(true, 0, older);
  for (let d = 0; d <= 11; d += 1) practise(d, "s4-lip-trills", older);
  openOn(14, older);
  practise(14, "s4-lip-trills", older);
  older.plan.pro = false;
  const ledger = copy(older.store.days);
  assert.deepEqual([ledger.rest.bank, ledger.rest.used], [1, [keyOf(12), keyOf(13)]], "Pro's 3, less days 12 and 13");
  const was = onDevice(older, false, noon(16), () => seen(ledger, keyOf(16), older));
  assert.deepEqual([was.bank, was.streak, was.comeback, was.states[15]], [0, 13, false, "rest"], "the older build covered day 15");
  const free = onPlan(false, () => seen(ledger, keyOf(16)), noon(16));
  const plans = [...new Set(Object.values(env.store.days.days).map((x) => x.pro))];
  assert.equal(same("this build's first read on the free device against the older build", free, was), true);
  assert.deepEqual(plans, [true], "its rows read Pro: only Pro gives back the 1 it kept");
  assert.equal(same("the first sync with its own copy", onPlan(false, () => seen(syncWith(ledger), keyOf(16)), noon(16)), was), true);
  assert.equal(same("the same copy on a Pro device", onPlan(true, () => seen(ledger, keyOf(16)), noon(16)), was), true);
});

// QA-99 round 5, F1 (red team 5, s/u5-lapse-window.mjs: on 346c105, 245 of 3,000 such learners saw a rest day
// fewer and 36 a run broken). Wrong behaviour rejected: as above, on generated histories. The control count shows
// the generator reaches the copies only Pro gives back, which a device reading its licence alone reads free.
test("VTDays F1 (round 5): generated Pro learners who lapsed 0 to 30 days before the upgrade, one device on the older build: the first read on the free device shows what that build showed", () => {
  const r = makeRandom(SEED + 31);
  const differ = [];
  let onlyPro = 0;
  for (let i = 0; i < 300; i += 1) {
    freshDevice(true, 0, older);
    const end = playLapse([r.int(20, 120), r.int(0, 30), r.int(0, 2 ** 20)], 0, older);
    const today = end - 1 + r.pick([0, 1, 1, 2]);
    const ledger = copy(older.store.days);
    onlyPro += readCopy(ledger, false, keyOf(today)).stamp === "only Pro, read free" ? 1 : 0;
    const was = onDevice(older, false, noon(today), () => seen(ledger, keyOf(today), older));
    const verdict = same(`history ${i}`, onPlan(false, () => seen(ledger, keyOf(today)), noon(today)), was);
    if (verdict !== true) differ.push(verdict);
  }
  assert.ok(onlyPro >= 10, `${onlyPro} of 300 copies only Pro gives back`);
  assert.deepEqual(differ.slice(0, 2), [], `${differ.length} of 300 differ from what the older build showed`);
});

/*
 * The app's rule for one device lived day by day, written out apart from the code (QA-99 round 5): one rest day to
 * start; a read (an opening, each take's, the page drawn after a take) covers the days missed since the last
 * practice day, all of them or none, when the bank holds them all and they are three or fewer; a take on a day not
 * yet practised counts it, and every sixth such day earns a rest day below the cap of the plan it was sung on.
 */
function livedDevice() {
  const m = { bank: 1, sung: new Set(), spent: new Set(), count: 0 };
  m.read = (d) => {
    const last = Math.max(-1, ...[...m.sung].filter((x) => x < d));
    if (last < 0) return;
    const gap = [];
    for (let k = last + 1; k < d; k += 1) if (!m.spent.has(k)) gap.push(k);
    if (!gap.length || gap.length > Math.min(3, m.bank)) return;
    gap.forEach((k) => m.spent.add(k));
    m.bank -= gap.length;
  };
  m.take = (d, pro) => {
    m.read(d);
    if (m.sung.has(d)) return;
    m.sung.add(d);
    m.count += 1;
    if (m.count % 6 === 0 && m.bank < (pro ? 3 : 2)) m.bank += 1;
  };
  return m;
}

// QA-99 round 5 (red team 5: the same-as-one-device law's bank check compared the replay with itself). The bank
// and the rest days spent of one device on a right clock, after every day of generated takes, openings and plan
// changes, against the rule lived day by day (livedDevice), which shares no code with the replay. Wrong behaviour
// rejected: any replay that differs from what the device lived, a cap, a sixth day, a gap covered in part. Its reach
// (QA-99 round 6, L4): one device of this build, takes in day order on a right clock. A late rating or a clock set
// back is left out: the app's rule for those is the day-order replay itself (QA-99 round 4, D2), so a model of it
// would be a second replay, which oracleRest already is, not an account lived in arrival order.
test("VTDays (round 5): one device, generated days of takes, openings and plan changes: the bank and the spent days are the rule lived day by day", () => {
  const r = makeRandom(SEED + 51);
  const differ = [];
  let earnedAtCap = 0;
  for (let run = 0; run < 150; run += 1) {
    freshDevice(r.bool());
    const lived = livedDevice();
    const steady = r.bool();
    for (let d = 0; d < 60 && differ.length < 3; d += 1) {
      if (r.bool(0.06)) env.plan.pro = !env.plan.pro;
      const what = r.pick(steady ? ["take", "take", "take", "take", "takes", "takes", "open", "none"] : ["take", "take", "takes", "open", "none", "none"]);
      if (what === "open") {
        env.clock.now = at(d, 9);
        VTDays.read();
        lived.read(d);
      }
      for (let i = 0; i < { take: 1, takes: 2 }[what] || 0; i += 1) {
        env.clock.now = at(d, 18, i);
        const capped = lived.count % 6 === 5 && lived.bank === (env.plan.pro ? 3 : 2);
        if (VTDays.record({ exerciseId: "s4-lip-trills", sec: 90 }).becameDay) VTDays.summary();
        earnedAtCap += capped && !lived.sung.has(d) ? 1 : 0;
        lived.take(d, env.plan.pro);
        lived.read(d);
      }
      env.clock.now = at(d, 23);
      const bank = VTDays.summary().rest.bank;
      lived.read(d);
      const got = { bank, spent: [...env.store.days.rest.used].sort() };
      const want = { bank: lived.bank, spent: [...lived.spent].sort((x, y) => x - y).map(keyOf) };
      const verdict = same(`run ${run}, day ${d}`, got, want);
      if (verdict !== true) differ.push(verdict);
    }
  }
  assert.deepEqual(differ.slice(0, 2), [], `${differ.length} days differ`);
  assert.ok(earnedAtCap >= 10, `${earnedAtCap} sixth days found the bank at the cap`);
});

// QA-99 round 5, F1. The plan proof is the device's own copy alone. A learner who was never Pro, two devices on the
// older build syncing now and then (found by the round-5 probe of B5's population): device A's copy holds 2, which
// only Pro gives back, and no day it spent a rest day on counts as practised. Wrong behaviour rejected: such a copy
// read Pro when it comes from outside (the account's copy, merged on a free device), where B5's risk lives. The
// second assertion is not a wish but the known defect of that rule, pinned so a change to it is seen: on device A
// itself this never-Pro learner's copy is wrongly read Pro, since the sign the rule looks for (a spent day practised)
// is not there. Measured (red team 6, s/p5-c3): 17 of 4,000 never-Pro learners with two older devices split by
// weekday and weekend, 3 of 4,000 at random, 0 of 4,000 on one device daily; one reached bank 3 (docs/41 QA-99).
test("VTDays F1 (round 5): a never-Pro copy that only Pro gives back is free from outside, and still wrongly Pro on the device that kept it (the stated cost)", () => {
  const second = loadWindow(OLDER_BUILD);
  freshDevice(false, 0, older);
  freshDevice(false, 0, second);
  let account = null;
  const script = "B3 B4 A5 A6 A7 A10 mA A11 A12 A13 mA B14 mB B15 A17 A20 A21 B22 mB A24 B25 A26 mA A27 mA".split(" ");
  for (const step of script) {
    const w = step.endsWith("A") || step.startsWith("A") ? older : second;
    if (step.startsWith("m")) {
      account = account ? w.win.VTDays.merge(w.store.days, account) : w.store.days;
      w.store.days = account;
    } else practise(Number(step.slice(1)), "s4-lip-trills", w);
  }
  const own = copy(older.store.days);
  assert.deepEqual([own.rest.bank, own.rest.used], [2, [keyOf(18), keyOf(19)]]);
  const outside = onPlan(false, () => VTDays.merge(copy(own), null), noon(28));
  assert.deepEqual([...new Set(Object.values(outside.days).map((x) => x.pro))], [false], "from outside, on a free device: free");
  assert.ok(outside.rest.bank <= 2);
  onPlan(false, () => seen(own, keyOf(28)), noon(28));
  assert.deepEqual([...new Set(Object.values(env.store.days.days).map((x) => x.pro))], [true], "on the device that kept it, wrongly Pro: the stated cost of the own-copy proof");
});

/** The work `fn` does in this build's window: the days of the sets it makes, a replay's sets hold every day. */
function workOf(fn) {
  const before = env.count.work;
  fn();
  return env.count.work - before;
}

// QA-99 round 5, F2 (red team 5, s/p2-perf-median.mjs and s/p3-browser.mjs: on 346c105 a page load replayed a
// 10-year ledger 42 times, 1,617 to 1,989 ms of script at 4x CPU, and a redraw 20 times). Wrong behaviour rejected:
// every read() replays every day, though nothing changed since the last. Controls: a first read, a new day, a copy
// another writer saved, and a read that changed the ledger each replay (or are kept after it); the count an older
// tab keeps, which a read does not save (A4), does not stop the next read being answered as stored.
test("VTDays F2 (round 5): read() of the ledger it read last, unchanged, on the same day, replays nothing", () => {
  freshDevice(false);
  for (let d = 0; d < 400; d += 1) if (d % 9) practise(d);
  env.clock.now = noon(400);
  const replay = 400;
  assert.ok(workOf(() => VTDays.read()) > replay, "the first read of the day replays");
  assert.ok(workOf(() => VTDays.read()) < 10, "the second replays nothing");
  // Day 401 missed: the read on day 402 spends a rest day on it and saves; the next read is answered as saved.
  env.clock.now = noon(402);
  assert.ok(workOf(() => VTDays.read()) > replay, "a new day replays");
  assert.deepEqual(env.store.days.rest.used.slice(-1), [keyOf(401)]);
  assert.ok(workOf(() => VTDays.read()) < 10, "a read after a read that changed the ledger replays nothing");
  // An older tab's count of earned days (A4), which a read does not save: the copy is still answered as stored.
  env.store.days = { ...copy(env.store.days), rest: { ...env.store.days.rest, earnedAt: 6 } };
  assert.ok(workOf(() => VTDays.read()) > replay, "another writer's copy replays");
  assert.equal(env.store.days.rest.earnedAt, 6, "the count alone is not saved (A4)");
  assert.ok(workOf(() => VTDays.read()) < 10, "and is then answered as stored");
});

// QA-99 round 5, F2. Wrong behaviour rejected: a read answered from the last one when the day or the stored text
// changed: a day missed in between is not covered, rows an older tab wrote with no plan keep none. Controls: the
// same reads on a window that keeps nothing between reads (a page just loaded).
test("VTDays F2 (round 5): a read on a new day, or of a copy another tab wrote, is not answered from the last read", () => {
  freshDevice(false);
  for (let d = 0; d < 6; d += 1) practise(d);
  openOn(6);
  openOn(6);
  const s = VTDays.summary({ today: keyOf(8) });
  assert.deepEqual([env.store.days.rest.used, s.rest.bank, s.streak], [[keyOf(6), keyOf(7)], 0, 6], "days 6 and 7 covered by the two rest days");
  openOn(9);
  staleTab.win.VTDays.record({ exerciseId: "stale-take", sec: 90 });
  const rows = VTDays.read().days;
  assert.equal(typeof rows[keyOf(9)].pro, "boolean", "the older tab's row is given a plan");
  assert.equal(same("the read against a page just loaded", VTDays.read(), loadWindow(THIS_BUILD, env).win.VTDays.read()), true);
});

// QA-99 round 5, F2: the law of the memory. On generated days of takes, late ratings, plan changes, days opened and
// an older tab's takes, each read on this window, which keeps the last, gives what a read on a page just loaded
// gives, and that read then saves nothing: the ledger answered as stored was settled.
test("VTDays F2 (round 5): generated days: every read gives what a page just loaded reads, which then saves nothing", () => {
  const r = makeRandom(SEED + 41);
  const differ = [];
  for (let run = 0; run < 12; run += 1) {
    freshDevice(r.bool());
    let day = 0;
    for (let step = 0; step < 40; step += 1) {
      day += r.pick([0, 0, 1, 1, 1, 2, 3]);
      env.clock.now = at(day, r.int(7, 22));
      if (r.bool(0.1)) env.plan.pro = !env.plan.pro;
      const kind = r.pick(["take", "take", "late", "open", "stale"]);
      if (kind === "take") practise(day);
      if (kind === "late" && day > 0) take(env, "late-take", 30, { saved: true, day: keyOf(day - r.int(1, 3)) });
      if (kind === "stale") staleTab.win.VTDays.record({ exerciseId: "stale-take", sec: 90 });
      const kept = VTDays.read();
      const stored = canon(env.store.days);
      const loaded = loadWindow(THIS_BUILD, env).win.VTDays.read();
      const verdict = same(`run ${run}, step ${step}`, kept, loaded);
      if (verdict !== true || canon(env.store.days) !== stored) differ.push(verdict === true ? `run ${run}, step ${step}: the loaded page saved` : verdict);
    }
  }
  assert.deepEqual(differ.slice(0, 2), [], `${differ.length} reads differ`);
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
  // In day order day 6 comes before the sixth day sung: what it owed is forgiven on day 7, and day 8 earns.
  assert.deepEqual([device.rest.bank, [...device.rest.used]], [1, [keyOf(3), keyOf(6)]], "the device, as every read works the bank out");
  assert.equal(DM(device, device).rest.bank, 1, "the merge forgives the day the device paid for with that rest day, as the device does");
});

test("VTDays: a day recorded while the clock ran ahead earns while the clock reads it, then once it is tomorrow (documented)", () => {
  // Free: days 0 to 4; the clock runs ahead to day 7 for a take, the sixth day sung (bank 2); then it is right: day 5.
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  practise(7);
  const ahead = env.store.days.rest.bank;
  openOn(5);
  const device = env.store.days;
  const synced = DM(device, device);
  assert.deepEqual([ahead, device.rest.bank, synced.rest.bank], [2, 1, 1], "on day 5 the device and a sync show one rest day fewer than on the clock run ahead");
  // Day 6: day 7 is tomorrow, so it is the sixth day for both; the device's read then spends it on day 5, not sung.
  env.clock.now = noon(6);
  const nextDay = DM(device, device);
  openOn(6);
  const read = env.store.days;
  assert.deepEqual([nextDay.rest.bank, read.rest.bank, [...read.rest.used]], [2, 1, [keyOf(5)]], "a sync banks it, and the device's read banks it and covers day 5");
  assert.equal(DM(read, read).rest.bank, 1, "as the next sync works it out");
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

/* —— QA-99 round 4: a tab or a device still on the older build, a handover's spent days, a clock set far back —— */

/** Days 0 to 11 sung on `pro`, day 12 missed, and its take rated at 00:10 on day 13: the rest day that covered it is given back. */
function ratedLate(pro) {
  freshDevice(pro);
  for (let d = 0; d < 12; d += 1) practise(d);
  env.clock.now = at(13, 0, 10);
  VTDays.record({ exerciseId: "s4-lip-trills", sec: 30, saved: true, day: keyOf(12) });
  env.clock.now = noon(13);
  return env.store.days;
}

/** Day 14 missed, days 15 to 20 sung, then a sync with this device's own copy: the bank before and after it. */
function weekLater() {
  for (let d = 15; d <= 20; d += 1) practise(d);
  const shown = VTDays.summary({ today: keyOf(20) }).rest.bank;
  syncWith(env.store.days);
  return [shown, VTDays.summary({ today: keyOf(20) }).rest.bank];
}

test("VTDays A1: a tab still on the older build strips the plans at its sync; this tab reads them back by the bank this build kept", () => {
  for (const [pro, bank, later] of [[true, 3, [2, 2]], [false, 2, [1, 1]]]) {
    // Control: the same learner with no older tab.
    ratedLate(pro);
    syncWith(env.store.days);
    assert.deepEqual([env.store.days.rest.bank, weekLater()], [bank, later], `the control on ${pro ? "Pro" : "free"}`);
    const pushed = ratedLate(pro);
    assert.equal(pushed.rest.bank, bank, "a rest day given back: no older rule's bank gives this one back");
    // The older tab syncs: its merge of this browser's copy with the account's (what this tab pushed) keeps no plan.
    const account = staleTab.win.VTDays.merge(env.store.days, pushed);
    staleTab.win.VTStorage.setDays(account);
    assert.deepEqual([Object.values(account.days).some((r) => "pro" in r), account.rest.bank], [false, bank], "the older merge drops every plan, keeps the bank");
    // This tab hears the write and reads: one plan for all rows, the one this build's rule gives the bank back with.
    const read = VTDays.summary({ today: keyOf(13) }).rest.bank;
    assert.deepEqual([read, [...new Set(Object.values(env.store.days.days).map((r) => r.pro))]], [bank, [pro]], "the plan the learner sang on");
    syncWith(account);
    assert.equal(VTDays.summary({ today: keyOf(13) }).rest.bank, bank, `the next sync keeps ${bank}: not ${pro ? "2, a Pro rest day lost" : "3, over the free cap of 2"}`);
    assert.deepEqual(weekLater(), later, "and a week later, as the control");
  }
});

// QA-99 round 4, A1 (the bank under this build's rule only). Wrong behaviour rejected: rows read by the older
// build's rule alone, which charges the day given back, so neither plan gives 2 and a Pro learner's rows read free
// (bank 1). Control: the same ledger before the older tab's sync shows 2 on Pro.
test("VTDays A1: a Pro learner who holds 2 after a rest day given back reads Pro again after an older tab's sync, on a Pro device", () => {
  // Pro: days 0 to 11 (bank 3), day 12 missed and covered on day 13 (2), day 13 sung, day 14 missed: its take is
  // rated at 00:10 on day 15, so the rest day that covered it is given back (2).
  freshDevice(true);
  for (let d = 0; d < 12; d += 1) practise(d);
  practise(13);
  env.clock.now = at(15, 0, 10);
  VTDays.record({ exerciseId: "s4-lip-trills", sec: 30, saved: true, day: keyOf(14) });
  env.clock.now = noon(15);
  const pushed = env.store.days;
  assert.deepEqual([pushed.rest.bank, [...pushed.rest.used]], [2, [keyOf(12), keyOf(14)]], "the control");
  const account = staleTab.win.VTDays.merge(pushed, pushed);
  staleTab.win.VTStorage.setDays(account);
  // The older rule charges day 14 as well (Pro 1, free 0); this build's gives 2 on Pro, 1 on free.
  const read = VTDays.summary({ today: keyOf(15) }).rest.bank;
  assert.deepEqual([read, [...new Set(Object.values(env.store.days.days).map((r) => r.pro))]], [2, [true]], "Pro, the plan whose bank this build kept");
  syncWith(account);
  assert.equal(VTDays.summary({ today: keyOf(15) }).rest.bank, 2, "and the next sync keeps it");
});

test("VTDays A2: a device still on the older build sings and pushes a copy with no plans; this build's sync reads it by the bank this build kept", () => {
  for (const [pro, bank] of [[true, 3], [false, 2]]) {
    // Control: the phone sings day 13 itself.
    ratedLate(pro);
    practise(13);
    syncWith(env.store.days);
    assert.equal(env.store.days.rest.bank, bank, `one device on ${pro ? "Pro" : "free"}`);
    const phone = ratedLate(pro);
    // The tablet, on the older build, installs the account's copy, sings day 13 and syncs.
    older.store.days = copy(phone);
    older.plan.pro = pro;
    practise(13, "s4-lip-trills", older);
    const account = older.win.VTDays.merge(older.store.days, phone);
    env.store.days = phone;
    env.clock.now = noon(13);
    syncWith(account);
    assert.equal(VTDays.summary({ today: keyOf(13) }).rest.bank, bank, `the phone keeps ${bank}`);
    assert.deepEqual([...new Set(Object.values(env.store.days.days).map((r) => r.pro))], [pro]);
  }
});

test("VTDays A3: a take recorded in an older tab leaves a row with no plan; Pro's rest day it earned stays after Pro lapses", () => {
  // Pro: days 0 to 10 here, day 11 (the twelfth: the third rest day) in the older tab, days 12 and 13 here.
  freshDevice(true);
  for (let d = 0; d < 11; d += 1) practise(d);
  older.clock.now = noon(11);
  staleTab.clock.now = noon(11);
  staleTab.win.VTDays.record({ exerciseId: "s4-lip-trills", sec: 90 });
  const row = env.store.days.days[keyOf(11)];
  assert.deepEqual(["pro" in row, env.store.days.rest.bank], [false, 3], "the older tab's row has no plan; its bank of 3 is Pro's");
  practise(12);
  practise(13);
  assert.equal(env.store.days.days[keyOf(11)].pro, true, "this tab gives the row the plan its bank proves");
  env.plan.pro = false;
  assert.equal(VTDays.summary({ today: keyOf(13) }).rest.bank, 3, "Pro lapses: its rest days stay earned");
  syncWith(env.store.days);
  assert.equal(env.store.days.rest.bank, 3, "and the next sync, on free, keeps them");
  // The same copy before this tab read it again, merged on a free device and on a Pro one: 3 on both.
  const bare = { ...env.store.days, days: { ...env.store.days.days, [keyOf(11)]: { sec: 90, n: 1, ex: ["s4-lip-trills"] } } };
  assert.deepEqual([false, true].map((p) => onPlan(p, () => DM(bare, bare).rest.bank, noon(13))), [3, 3]);
});

// QA-99 round 4, A3 (a ledger round 3 marked). Wrong behaviour rejected: a copy marked `stamped` is never given
// plans again, so the row an older tab wrote banks under the free cap of the device reading it. Control: the same
// row in a ledger with no mark (the test above).
test("VTDays A3: a row an older tab wrote in a ledger round 3's build marked stamped is given the plan its bank proves", () => {
  freshDevice(true);
  for (let d = 0; d < 11; d += 1) practise(d);
  // bd03ec8 (QA-99 round 3) wrote `stamped: true` and then gave no row a plan again; 91333a0 keeps the mark.
  env.store.days = { ...env.store.days, stamped: true };
  staleTab.clock.now = noon(11);
  staleTab.win.VTDays.record({ exerciseId: "s4-lip-trills", sec: 90 });
  assert.deepEqual(["pro" in env.store.days.days[keyOf(11)], env.store.days.stamped, env.store.days.rest.bank], [false, true, 3]);
  env.plan.pro = false;
  env.clock.now = noon(12);
  assert.equal(VTDays.summary({ today: keyOf(12) }).rest.bank, 3, "Pro lapses: the third rest day stays earned");
  assert.equal(env.store.days.days[keyOf(11)].pro, true, "the row reads Pro, as its bank of 3 proves");
});

test("VTDays A4: a tab on each build, a day after tomorrow in the ledger, counted days 5 mod 6: each tab writes at most once, then both stop", () => {
  for (const pro of [false, true]) {
    // A phone sang while its date ran three days ahead (day 14); its copy arrives here, where days 0 to 10 were sung.
    freshDevice(pro);
    practise(14);
    const phone = env.store.days;
    freshDevice(pro);
    for (let d = 0; d < 11; d += 1) practise(d);
    env.clock.now = noon(11);
    syncWith(phone);
    assert.deepEqual([Object.values(env.store.days.days).filter(counted).length, env.store.days.rest.earnedAt], [12, 12], "the count an older tab keeps: all twelve days");
    // An older tab syncs (its merge keeps no plan), then each tab reads in turn and syncs when its read wrote.
    const account = staleTab.win.VTDays.merge(env.store.days, env.store.days);
    staleTab.win.VTStorage.setDays(account);
    const writes = dance(account);
    assert.deepEqual(writes, { this: 1, older: 0, settled: true }, `on ${pro ? "Pro" : "free"}: this tab writes the plans back once, the older tab has nothing to earn again`);
    assert.equal(VTDays.summary({ today: keyOf(11) }).rest.bank, 2, "day 14 earns nothing before it is tomorrow");
  }
});

test("VTDays A5: random histories with late ratings, then an older tab's sync: this tab shows what the same history with no older tab shows", () => {
  const r = makeRandom(SEED + 21);
  const differ = [];
  for (let i = 0; i < 120; i += 1) {
    const pro = i % 2 === 0;
    freshDevice(pro);
    let day = 0;
    const steps = r.int(8, 40);
    for (let s = 0; s < steps; s += 1) {
      day += r.pick([1, 1, 1, 1, 2, 2, 3]);
      if (r.bool(0.15)) {
        env.clock.now = at(day, 0, 10);
        VTDays.record({ exerciseId: "late", sec: 30, saved: true, day: keyOf(day - 1) });
      }
      if (r.bool(0.85)) practise(day);
    }
    env.clock.now = at(day, 20);
    const pushed = env.store.days;
    const want = onPlan(pro, () => seen(DM(pushed, pushed), keyOf(day)).bank, at(day, 20));
    const account = staleTab.win.VTDays.merge(pushed, pushed);
    staleTab.win.VTStorage.setDays(account);
    VTDays.read();
    syncWith(account);
    const got = VTDays.summary({ today: keyOf(day) }).rest.bank;
    if (got !== want || got > (pro ? 3 : 2)) differ.push(`${pro ? "Pro" : "free"} history ${i}: ${got} where ${want}`);
  }
  assert.deepEqual(differ, [], "an older tab's sync changes no bank");
});

test("VTDays B5: a learner who was never Pro, two devices on the older build syncing now and then: the upgrade stamps no row Pro", () => {
  const second = loadWindow(OLDER_BUILD);
  const r = makeRandom(SEED + 6);
  const found = [];
  for (let i = 0; i < 400; i += 1) {
    freshDevice(false, 0, older);
    freshDevice(false, 0, second);
    let account = null;
    let day = 0;
    const steps = r.int(6, 60);
    for (let s = 0; s < steps; s += 1) {
      day += r.pick([1, 1, 1, 1, 2, 2, 3]);
      const w = r.bool(0.4) ? second : older;
      practise(day, "s4-lip-trills", w);
      if (r.bool(0.3)) {
        account = account ? w.win.VTDays.merge(w.store.days, account) : w.store.days;
        w.store.days = account;
      }
    }
    const shown = onPlan(false, () => VTDays.summary({ today: keyOf(day + 1) }), noon(day + 1));
    env.store.days = older.store.days;
    const first = VTDays.summary({ today: keyOf(day + 1) }).rest.bank;
    const pro = Object.values(env.store.days.days).some((x) => x.pro === true);
    syncWith(account || older.store.days);
    const synced = VTDays.summary({ today: keyOf(day + 1) }).rest.bank;
    if (pro || first > 2 || synced > 2 || shown.rest.bank > 2) found.push(`history ${i}: rows stamped Pro ${pro}, first read ${first}, first sync ${synced}`);
  }
  assert.deepEqual(found, [], "no row stamped Pro, no bank over the free cap of 2");
});

/**
 * A take sung on window `w` on day `d` (at `hour`), also kept in `progress` as the app's history keeps it (a handover
 * splits by these), and the page drawn again after it (a read).
 */
function singKept(w, progress, d, extra = {}, hour = 12) {
  w.clock.now = at(d, hour);
  w.win.VTDays.record({ exerciseId: "s4-lip-trills", sec: 90, saved: true, ...extra });
  w.win.VTDays.read();
  const row = (progress["s4-lip-trills"] ||= { completedCount: 0, history: [] });
  row.history.unshift({ id: `t${row.history.length}`, at: new Date(w.clock.now).toISOString(), day: extra.day || keyOf(d), metrics: {}, score: 3, notes: "", durationSec: 90 });
  row.completedCount += 1;
}

/** What a part of a handover shows on day `d`, on `pro`. */
const partShows = (part, pro, d) => onPlan(pro, () => seen(part.days, keyOf(d)), noon(d));

/** What one person alone shows on day `d`: their own takes on a device of their own, on `pro`. */
function aloneShows(pro, play, d) {
  freshDevice(pro);
  play();
  return onPlan(pro, () => seen(env.store.days, keyOf(d)), noon(d));
}

test("VTSync.splitBag C1: the newcomer's rest day, spent from the shared bank, is the newcomer's: each part shows what that person alone shows", () => {
  for (const pro of [false, true]) {
    // The owner sings days 0 to 9; the newcomer signs in on day 10, sings 10 and 11, misses 12, sings 13 (the
    // shared bank covers day 12).
    const progress = {};
    freshDevice(pro);
    for (let d = 0; d < 10; d += 1) singKept(env, progress, d);
    const owners = copy(progress);
    for (const d of [10, 11, 13]) singKept(env, progress, d);
    assert.deepEqual(env.store.days.rest.used, [keyOf(12)]);
    const parts = copy(onPlan(pro, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: env.store.days }, at(10, 8)), noon(14)));
    assert.deepEqual([parts.before.days.rest.used, parts.after.days.rest.used], [[], [keyOf(12)]], "day 12 was the newcomer's to cover");
    const owner = aloneShows(pro, () => Object.keys(owners).length && [...Array(10).keys()].forEach((d) => singKept(env, {}, d)), 14);
    const newcomer = aloneShows(pro, () => [10, 11, 13].forEach((d) => singKept(env, {}, d)), 14);
    assert.equal(same("the owner's part against the owner alone", partShows(parts.before, pro, 14), owner), true);
    assert.equal(same("the newcomer's part against the newcomer alone", partShows(parts.after, pro, 14), newcomer), true);
    assert.deepEqual([owner.bank, newcomer.bank], [2, 0]);
  }
});

test("VTSync.splitBag C2: the newcomer's first opening covers the owner's last days from the owner's bank; the owner's part keeps it", () => {
  // Free: the owner sings days 0 to 9 (bank 2). The newcomer signs in at 08:00 on day 12 and opens the app at
  // 09:00, which covers days 10 and 11; they sing days 12 and 13. The owner comes back on day 20.
  const progress = {};
  freshDevice(false);
  for (let d = 0; d < 10; d += 1) singKept(env, progress, d);
  env.clock.now = at(12, 9);
  VTDays.read();
  singKept(env, progress, 12);
  singKept(env, progress, 13);
  const parts = copy(onPlan(false, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: env.store.days }, at(12, 8)), noon(14)));
  assert.deepEqual(parts.before.days.rest.used, [], "nobody opened the owner's app on days 10 and 11");
  const owner = aloneShows(false, () => [...Array(10).keys()].forEach((d) => singKept(env, {}, d)), 20);
  assert.equal(same("the owner's part on day 20 against the owner alone", partShows(parts.before, false, 20), owner), true);
  assert.equal(owner.bank, 2);
});

// QA-99 round 5, F3 (red team 5, s/r2-handover-owner-opened.mjs: 91 of 455 handovers where the owner opened the app
// after their last take). Wrong behaviour rejected (346c105): a spent day went with the first day practised on or
// after it, the newcomer's, though the owner's own opening spent it two days before the newcomer signed in: the
// owner's part showed days 12 and 13 missed and one rest day more than the owner alone. Control: the owner alone.
test("VTSync.splitBag F3 (round 5): rest days the owner's opening spent after their last take, before the newcomer came, are the owner's", () => {
  // Pro: the owner sings days 0 to 11 (bank 3) and opens the app on day 14 (days 12 and 13 covered: bank 1). The
  // newcomer signs in at 14:00 on day 16 and sings days 16 and 17.
  const progress = {};
  freshDevice(true);
  for (let d = 0; d <= 11; d += 1) singKept(env, progress, d);
  openOn(14);
  for (const d of [16, 17]) singKept(env, progress, d, {}, 18);
  const parts = copy(onPlan(true, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: env.store.days }, at(16, 14)), noon(18)));
  assert.deepEqual(parts.before.days.rest.used, [keyOf(12), keyOf(13)], "the owner's opening spent them");
  const owner = aloneShows(true, () => {
    for (let d = 0; d <= 11; d += 1) singKept(env, {}, d);
    openOn(14);
  }, 18);
  assert.equal(same("the owner's part on day 18 against the owner alone", partShows(parts.before, true, 18), owner), true);
  assert.deepEqual([owner.bank, owner.states.slice(12, 14)], [1, ["rest", "rest"]]);
});

// QA-99 round 5, F3. On the day of the split the owner's reads ran first: on their first take, and on the page drawn
// after it (VTLoop.onPractice reads the summary when a take makes the day). Wrong behaviour rejected: the bank they
// had before that take judged alone, so a rest day the take itself earned, and the owner's next read spent, went to
// the newcomer (the read-day rule's first draft; 346c105, which went by the day practised, passes this, and it
// guards the new rule). Control: the owner alone, and C2 (an owner who did not sing that day spent nothing on it).
test("VTSync.splitBag F3 (round 5): a rest day the owner's own take earned on the day of the split, and spent then, is the owner's", () => {
  // Free: the owner sings days 0 to 3 and 5 (day 4 covered on day 5), misses day 6, and on day 7 sings the sixth day,
  // which earns the rest day that covers day 6. The newcomer signs in at 14:00 on day 7 and sings days 7 and 8.
  const progress = {};
  const ownerDays = [0, 1, 2, 3, 5, 7];
  freshDevice(false);
  for (const d of ownerDays) singKept(env, progress, d);
  assert.deepEqual(env.store.days.rest.used, [keyOf(4), keyOf(6)]);
  for (const d of [7, 8]) singKept(env, progress, d, {}, 18);
  const parts = copy(onPlan(false, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: env.store.days }, at(7, 14)), noon(9)));
  assert.deepEqual(parts.before.days.rest.used, [keyOf(4), keyOf(6)], "both the owner's");
  const owner = aloneShows(false, () => ownerDays.forEach((d) => singKept(env, {}, d)), 9);
  assert.equal(same("the owner's part on day 9 against the owner alone", partShows(parts.before, false, 9), owner), true);
});

// QA-99 round 5, F4 (red team 5, s/r3-handover-same-day-plan.mjs). Wrong behaviour rejected (346c105): on a same-day
// handover the owner's part kept the day's row as the shared browser left it, Pro once a Pro newcomer sang on it,
// so a free owner's part banked that day under Pro's cap (3, over the free cap); and the newcomer's part took the
// shared row's plan, a Pro owner's. Control: each person alone, on either side.
test("VTSync.splitBag F4 (round 5): on a same-day handover each part's row of that day carries its own person's plan", () => {
  for (const [ownerPro, theirPro] of [[false, true], [true, false]]) {
    // The owner sings days 0 to 11 at noon; the newcomer signs in at 14:00 on day 11 and sings days 11 to 22 at 18:00.
    const progress = {};
    freshDevice(ownerPro);
    for (let d = 0; d <= 11; d += 1) singKept(env, progress, d);
    env.plan.pro = theirPro;
    for (let d = 11; d <= 22; d += 1) singKept(env, progress, d, {}, 18);
    assert.equal(env.store.days.days[keyOf(11)].pro, true, "the shared row says Pro: one of them was");
    const parts = copy(onPlan(theirPro, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: env.store.days }, at(11, 14)), noon(23)));
    const label = `owner ${ownerPro ? "Pro" : "free"}, newcomer ${theirPro ? "Pro" : "free"}`;
    assert.deepEqual([parts.before.days.days[keyOf(11)].pro, parts.after.days.days[keyOf(11)].pro], [ownerPro, theirPro], label);
    const owner = aloneShows(ownerPro, () => [...Array(12).keys()].forEach((d) => singKept(env, {}, d)), 23);
    const theirs = aloneShows(theirPro, () => [...Array(12).keys()].forEach((d) => singKept(env, {}, d + 11, {}, 18)), 23);
    assert.equal(same(`${label}: the owner's part against the owner alone`, partShows(parts.before, ownerPro, 23), owner), true);
    assert.equal(same(`${label}: the newcomer's part against the newcomer alone`, partShows(parts.after, theirPro, 23), theirs), true);
  }
});

// QA-99 round 6, M1 (red team 6, s/p5-e-ownplans.mjs). Wrong behaviour rejected (601b8c2): on a same-day handover a
// part with no day before it (the owner's) or after it (the newcomer's) kept the shared row's Pro, the other person's:
// a free friend who sang once, on the handover day, on a Pro owner's browser took Pro to their account, and with 11
// earlier free days there the merge banked a third rest day over the free cap of 2; the mirror, a free owner whose only
// day on the browser was the handover day, the same. Control: each part's row, where its person sang other days.
test("VTSync.splitBag M1 (round 6): a part that holds the handover day alone is free on it, and its person's account stays at the free cap", () => {
  /** An account of 11 free days, 0 to 10 (bank 2, the free cap), merged with `part`, the twelfth day, on day `today`. */
  const accountWith = (part, today) => {
    freshDevice(false);
    for (let d = 0; d <= 10; d += 1) practise(d);
    return onPlan(false, () => VTDays.merge(env.store.days, part.days), noon(today));
  };
  for (const ownerPro of [true, false]) {
    // A Pro owner sings days 20 to 31, a free newcomer signs in at 14:00 on day 31 and sings that day only; or a free
    // owner sings day 31 only, and a Pro newcomer signs in then and sings days 31 to 33.
    const progress = {};
    freshDevice(ownerPro);
    for (const d of ownerPro ? [...Array(12).keys()].map((i) => i + 20) : [31]) singKept(env, progress, d);
    env.plan.pro = !ownerPro;
    for (const d of ownerPro ? [31] : [31, 32, 33]) singKept(env, progress, d, {}, 18);
    assert.equal(env.store.days.days[keyOf(31)].pro, true, "the shared row says Pro: one of them was");
    const shared = env.store.days;
    // Split in the newcomer's session (putAside) or after it left (setAsideLeaver), on whatever licence the browser
    // then holds, the owner's one bought signed out included: the licence proves neither person's plan.
    for (const session of [false, true]) {
      const parts = copy(onPlan(session, () => VTSync.splitBag({ v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: shared }, at(31, 14)), noon(34)));
      const label = `${ownerPro ? "Pro owner, free newcomer on the day alone" : "free owner on the day alone, Pro newcomer"}, split on a ${session ? "Pro" : "free"} licence`;
      assert.deepEqual([parts.before.days.days[keyOf(31)].pro, parts.after.days.days[keyOf(31)].pro], [ownerPro, !ownerPro], label);
      const free = ownerPro ? parts.after : parts.before;
      assert.equal(accountWith(free, 34).rest.bank, 2, `${label}: the free person's account, its twelfth day the handover day, stays at the free cap`);
    }
  }
});

test("VTDays D2: a take sung with the clock set back ten days, then the clock put right: the device shows what the next sync shows", () => {
  // Free: days 0 to 4, days 5 and 6 missed (one rest day: not covered), days 7 to 13 (the twelfth day at the cap),
  // day 14 missed and covered on day 15 (bank 1). The date is set back to day 5 for a take, then put right.
  freshDevice(false);
  for (let d = 0; d < 5; d += 1) practise(d);
  for (let d = 7; d < 14; d += 1) practise(d);
  openOn(15);
  assert.equal(env.store.days.rest.bank, 1);
  practise(5);
  env.clock.now = at(15, 20);
  const device = VTDays.summary({ today: keyOf(15) }).rest.bank;
  syncWith(env.store.days);
  const synced = VTDays.summary({ today: keyOf(15) }).rest.bank;
  assert.deepEqual([device, synced], [1, 1], "in day order day 5 is the sixth day and day 11 the twelfth, at the cap: day 14 then leaves 1");
});

/*
 * A handover, generated (QA-99 round 4, C1; round 5, F3 and F4): on a shared browser the owner plays their steps,
 * then may open the app without singing, one to three days after their last take (`open`, which spends rest); a
 * newcomer signs in at 08:00 the day after, or at 14:00 on the owner's last day (`same`), and plays theirs (from
 * 18:00 on that day). The split's owner part shows what the owner alone on a device of their own shows: every rest
 * day the owner spent was paid from the owner's own bank. The newcomer's part holds the newcomer's days and the rest
 * days spent for them, none the shared browser did not spend, and shows what the newcomer alone shows when the shared
 * browser covered the days the newcomer alone covered. Where the shared bank differed (the owner's rest days covered
 * a gap of the newcomer's that their own bank could not have, or had gone to the owner's last days), the part shows
 * what the newcomer was told on the shared browser: generous by choice (F3), stated in docs/41 QA-99. Two cases the
 * ledger cannot tell apart are counted, not checked, and stated: one gap two reads covered in turn, the owner's
 * opening and then the newcomer's first read (the day the owner opened, missed, is covered with the days before it);
 * and a same-day handover where a person's plan changed on that day.
 */
const genPersonStep = (r) => {
  const s = { gap: r.pick([0, 0, 0, 1, 1, 2, 3]), ex: r.int(0, 2) };
  if (r.bool(0.25)) s.open = true;
  if (r.bool(s.gap ? 0.3 : 0.05)) s.late = r.int(1, 2);
  if (r.bool(0.08)) s.flip = true;
  return s;
};
const genHandover = (r) => {
  const h = { owner: { pro: r.bool(), steps: r.array(1, 12, genPersonStep) }, newcomer: { pro: r.bool(), steps: r.array(1, 10, genPersonStep) } };
  if (r.bool(0.3)) h.open = r.int(1, 3);
  else if (r.bool(0.3)) h.same = true;
  // On a same-day handover, a friend who sings once, that day only, or an owner whose only day here is that day
  // (QA-99 round 6, M1): a part that holds the day alone.
  if (h.same && r.bool(0.3)) h.newcomer.steps = [{ gap: 0, ex: r.int(1, 2) }];
  else if (h.same && r.bool(0.2)) h.owner.steps = [{ gap: 0, ex: r.int(1, 2) }];
  return h;
};

/**
 * One person's steps on this build's window from `day`, each take kept in `progress`, at `hour`: the day after, the
 * plan then, and the plan of each day sung.
 */
function playPerson(person, day, progress, from, sings, hour = 12) {
  let d = day;
  const plans = {};
  env.plan.pro = !!obj(person).pro;
  list(obj(person).steps).forEach((step, i, steps) => {
    const s = obj(step);
    if (s.flip) env.plan.pro = !env.plan.pro;
    const gap = int(s.gap, 0, 3);
    if (gap && s.open) {
      env.clock.now = noon(d + gap - 1);
      VTDays.read();
    }
    d += gap;
    const late = int(s.late, 0, 2);
    if (late && d - late >= from) singKept(env, progress, d, { day: keyOf(d - late) }, hour);
    const n = sings && i === steps.length - 1 ? Math.max(1, int(s.ex, 0, 2)) : int(s.ex, 0, 2);
    for (let k = 0; k < n; k += 1) singKept(env, progress, d, {}, hour);
    if (n) plans[d] = env.plan.pro;
    env.clock.now = at(d, hour);
    d += 1;
  });
  return { day: d, pro: env.plan.pro, plans };
}

/**
 * The owner's side of a generated handover: their steps, then an opening `open` days after the last take, or none;
 * the newcomer's first day and when they sign in: 08:00 the day after the owner's last day, or 14:00 on the day of
 * the owner's last take (`same`).
 */
function ownerSide(h, progress) {
  const owner = playPerson(obj(h).owner, 0, progress, 0, true);
  const last = owner.day - 1;
  if (obj(h).same) return { ...owner, last, start: last, since: at(last, 14), hour: 18 };
  const open = int(obj(h).open, 0, 3);
  if (open) {
    env.clock.now = at(last + open, 10);
    VTDays.read();
  }
  return { ...owner, last, opened: open ? last + open : null, start: last + open + 1, since: at(last + open + 1, 8), hour: 12 };
}

/** How many generated handovers covered the newcomer's gaps otherwise than their own bank would have, and the two cases counted, not checked. */
const handovers = { differed: 0, ownerOpened: 0, sameDay: 0, twoReads: 0, planThatDay: 0, dayAlone: 0, unproven: 0 };

/**
 * The newcomer's part: their days, none of the owner's, and only rest days the shared browser spent; what the
 * newcomer alone shows when the shared browser spent for them what the newcomer alone spent.
 */
function theirsHolds(part, alone, shared, shows) {
  const spent = new Set(usedOf(shared));
  const invented = usedOf(part.days).filter((k) => !spent.has(k));
  if (invented.length) return `the newcomer's part spends rest days the shared browser never spent: ${canon(invented)}`;
  const sung = (x) => Object.keys(daysOf(x)).filter((k) => counted(daysOf(x)[k])).sort();
  const days = same("the newcomer's practice days against the newcomer alone's", sung(part.days), sung(alone));
  if (days !== true) return days;
  const own = (x) => usedOf(x).filter((k) => k >= sung(alone)[0]).sort();
  if (canon(own(part.days)) !== canon(own(alone))) {
    handovers.differed += 1;
    return true;
  }
  return shows();
}

/**
 * The cases the ledger cannot tell apart (see above): the owner's opening spent rest days and the newcomer's first
 * read covered the day it was on, so one run of spent days was two reads'; or on a same-day handover where both
 * sang, a person's plan that day differs from the one on their nearest other day on their side (the owner's before
 * it, the newcomer's after it), as their own device recorded both (`ownerDays`, `theirDays`): a plan changed that
 * day or before that next day, a late rating's included (QA-99 round 6: the plan check found one, a newcomer free
 * on the day who bought Pro and rated the next day late).
 */
function untold(h, owner, shared, ownerDays, theirDays) {
  const used = new Set(usedOf(shared));
  if (owner.opened !== null && owner.opened !== undefined && used.has(keyOf(owner.opened)) && used.has(keyOf(owner.opened - 1))) return "twoReads";
  const day = keyOf(owner.last);
  const [mine, theirs] = [daysOf(ownerDays), daysOf(theirDays)];
  if (!obj(h).same || !counted(mine[day]) || !counted(theirs[day])) return null;
  const moved = (rows, later) => {
    const near = nearestPlan(rows, day, later);
    return near !== undefined && near !== rows[day].pro;
  };
  return moved(mine, false) || moved(theirs, true) ? "planThatDay" : null;
}

function handoverHolds(h) {
  const progress = {};
  freshDevice(false);
  const owner = ownerSide(h, progress);
  const newcomer = playPerson(obj(h).newcomer, owner.start, progress, owner.start, false, owner.hour);
  const last = Math.max(newcomer.day - 1, owner.start + 1);
  const shared = env.store.days;
  const bag = { v: 1, profileId: "default", progress, reviews: [], holdLogs: [], days: shared };
  const parts = copy(onPlan(newcomer.pro, () => VTSync.splitBag(bag, owner.since), noon(last)));
  handovers.ownerOpened += owner.opened !== null && owner.opened !== undefined ? 1 : 0;
  handovers.sameDay += obj(h).same ? 1 : 0;
  const ownerAlone = aloneShows(false, () => ownerSide(h, {}), last);
  const ownerDays = env.store.days;
  const newcomerAlone = aloneShows(false, () => playPerson(obj(h).newcomer, owner.start, {}, owner.start, false, owner.hour), last);
  const alone = env.store.days;
  const skip = untold(h, owner, shared, ownerDays, alone);
  if (skip) {
    handovers[skip] += 1;
    return true;
  }
  const theirs = () => {
    if (!parts.after?.days) return true;
    return theirsHolds(parts.after, alone, shared, () => same("the newcomer's part against the newcomer alone", partShows(parts.after, newcomer.pro, last), newcomerAlone));
  };
  const day = obj(h).same ? keyOf(owner.last) : null;
  const sungBoth = day && [daysOf(parts.before.days), daysOf(parts.after?.days)].every((x) => counted(x[day]));
  handovers.dayAlone += sungBoth && [[parts.before.days, false], [parts.after.days, true]].some(([x, later]) => !otherDay(daysOf(x), day, later)) ? 1 : 0;
  return all(
    same("the owner's part against the owner alone", partShows(parts.before, owner.pro, last), ownerAlone),
    theirs(),
    plansHold("the owner's part", parts.before.days, ownerDays, day, false),
    parts.after?.days ? plansHold("the newcomer's part", parts.after.days, alone, day, true) : true
  );
}

/** Whether `days` holds a day with a plan before `key` (or after it, `later`). */
const otherDay = (days, key, later) => nearestPlan(days, key, later) !== undefined;

/** The plan of the nearest day of `days` before `key` (or after it, `later`) that has one, as written out in this file. */
function nearestPlan(days, key, later) {
  const near = Object.keys(days).filter((k) => (later ? k > key : k < key) && typeof obj(days[k])?.pro === "boolean").sort();
  const k = later ? near[0] : near[near.length - 1];
  return k === undefined ? undefined : days[k].pro;
}

/**
 * Every day of a part carries the plan its own person's device alone recorded on it (QA-99 round 6, M1), never Pro
 * where that person was free: their part would bank a rest day over the free cap once it met their account. The one
 * exception, counted: on the day of a same-day handover (`day`), a part with no other day with a plan on its side
 * (the owner's before it, the newcomer's after it) is free on it, since nothing proves its person's plan then and
 * the shared row's Pro may be the other person's: a Pro person banks a rest day earned on it under the free cap.
 */
function plansHold(label, part, alone, day, later) {
  const rows = daysOf(part);
  const mine = daysOf(alone);
  for (const k of Object.keys(rows).filter((k) => counted(rows[k])).sort()) {
    const want = obj(mine[k])?.pro;
    if (rows[k].pro === want) continue;
    if (k === day && rows[k].pro === false && !otherDay(rows, k, later)) {
      handovers.unproven += 1;
      continue;
    }
    return `${label}: day ${k} carries ${rows[k].pro ? "Pro" : "free"}, its person's device alone ${want ? "Pro" : "free"}`;
  }
  return true;
}

test(`VTSync.splitBag: each part of a handover shows what its own person alone shows, over ${Math.ceil(RUNS / 4)} generated handovers`, (t) => {
  const r = makeRandom((SEED + 4) >>> 0);
  const values = Array.from({ length: Math.ceil(RUNS / 4) }, () => genHandover(r));
  const res = forAll(values, handoverHolds, SEED + 4);
  t.diagnostic(`handovers: ${res.passed}/${res.runs} passed (seed ${SEED} + 4); ${handovers.differed} covered the newcomer's gaps otherwise than their own bank would have`);
  t.diagnostic(`${handovers.ownerOpened} with the owner opening after their last take, ${handovers.sameDay} on the day of it; not told apart: ${handovers.twoReads} gaps two reads covered, ${handovers.planThatDay} plans changed on the day`);
  t.diagnostic(`${handovers.dayAlone} same-day handovers where a part holds that day alone, ${handovers.unproven} of them a Pro person's part made free on it (M1)`);
  assert.ok(RUNS < 2000 || handovers.dayAlone >= 10, `control: only ${handovers.dayAlone} handovers with a part that holds the day alone`);
  if (res.failure) assert.fail(`a handover's parts are not their people's: ${JSON.stringify(res.failure.minimal)}\n  ${res.failure.detail}`);
});

// QA-99 round 5, F3, pinned when the merge with group 5 ran the whole syncing mutant set: round 6's draws for M1 moved
// the generator's stream, and the one handover above that held a spent day of the split day since practised was no
// longer drawn (SY188 survived on 66f1f80). The case is the law's own at d8ad055, as it shrank it: the owner's steps
// below (a missed day, the app opened, a take rated late), the newcomer arriving the same day. Wrong behaviour
// rejected: a spent day of the split day that was since practised still counted as one the owner's bank had to pay,
// so the owner's part showed that day missed with its rest day still banked (bank 1, streak 1), against the day rested
// (bank 0, streak 3) for the owner alone.
test("VTSync.splitBag: each part of a handover keeps a spent day of the split day that was since practised off the owner's bill (F3, pinned)", () => {
  const h = { owner: { steps: [{ ex: 1 }, {}, { gap: 1, open: true, late: 2 }] }, same: true };
  assert.equal(handoverHolds(h), true);
});
