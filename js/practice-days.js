/**
 * Practice days — the ledger the daily loop stands on.
 *
 * One row per local calendar day on which anything was practised, kept apart
 * from `vt_progress_v1` for three reasons the old streak ran into:
 *
 * - Days are **local**. Everything before this counted UTC days, so in Lima
 *   (UTC−5) the day turned over at 19:00 and an evening singer who practised
 *   Monday at 18:00 and Tuesday at 20:00 had a one-day streak.
 * - The ledger is **not capped**. Progress history keeps the newest 50 takes per
 *   exercise, so a streak built from it could never pass about 50 days.
 * - Practice is recorded however it happened (a rated save, a guided step, a
 *   timer running out), not only when somebody pressed Save.
 *
 * Rest days replace the old "freeze", which spent itself on the day after any
 * practice and never actually protected the streak. A rest day is earned by
 * practising (one per six practice days), is spent only on a day that was
 * really missed, and is framed as what it is for a voice: rest.
 */
(function (global) {
  "use strict";

  /** Practice days that earn one rest day. */
  const DAYS_PER_REST = 6;
  /** Rest days a browser starts with, so a new habit survives its first bad day. */
  const STARTING_REST = 1;
  /** Most rest days that can be banked. Pro keeps one more (see restCap). */
  const REST_CAP_FREE = 2;
  const REST_CAP_PRO = 3;
  /**
   * Exercise ids remembered per day: more than the catalog holds, so a day
   * keeps every exercise sung on it, on this device and on another one
   * merged into it (QA-99 round 2, L5; it was 24, and a merged day of two
   * devices then took no more of this device's ids). Only a broken writer
   * reaches it.
   */
  const EX_PER_DAY = 256;
  /**
   * Lifetime practice-day counts worth marking. Close together early, when a
   * habit is fragile, and further apart once it is not.
   */
  const MILESTONES = [1, 3, 7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365, 500, 730, 1000];

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  /** Local calendar day, `YYYY-MM-DD`. */
  function dayKey(d = new Date()) {
    const x = d instanceof Date ? d : new Date(d);
    if (!Number.isFinite(x.getTime())) return null;
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  }

  /** Local noon of a day key. Noon keeps DST shifts from moving the date. */
  function parseDay(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  }

  function addDays(key, n) {
    const d = parseDay(key);
    if (!d) return null;
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }

  /** Whole days from `a` to `b` (positive when b is later). */
  function diffDays(a, b) {
    const da = parseDay(a);
    const db = parseDay(b);
    if (!da || !db) return 0;
    return Math.round((db - da) / 86400000);
  }

  /** Monday of the week holding `key` — the week a Peruvian calendar shows. */
  function weekStart(key) {
    const d = parseDay(key);
    if (!d) return null;
    const dow = (d.getDay() + 6) % 7; // Mon = 0
    d.setDate(d.getDate() - dow);
    return dayKey(d);
  }

  function emptyBag() {
    return {
      v: 1,
      days: {},
      rest: { bank: STARTING_REST, earnedAt: 0, used: [] },
      backfilled: false,
      stamped: true
    };
  }

  function normalize(bag) {
    const b = bag && typeof bag === "object" ? bag : emptyBag();
    // An array is typeof "object" too, and a day stored on it is dropped by JSON.stringify: every practice would be lost
    if (!b.days || typeof b.days !== "object" || Array.isArray(b.days)) b.days = {};
    if (!b.rest || typeof b.rest !== "object") b.rest = { bank: STARTING_REST, earnedAt: 0, used: [] };
    if (!Array.isArray(b.rest.used)) b.rest.used = [];
    b.rest.bank = Math.max(0, Number(b.rest.bank) || 0);
    b.rest.earnedAt = Math.max(0, Number(b.rest.earnedAt) || 0);
    b.v = 1;
    return b;
  }

  function readRaw() {
    return normalize(global.VTStorage?.getDays?.());
  }

  function write(bag) {
    try {
      global.VTStorage?.setDays?.(bag);
    } catch {
      /* quota or private mode: the ledger is a convenience, never a crash */
    }
  }

  function isPro() {
    try {
      return !!global.VTBilling?.can?.("extra_freezes") || !!global.VTBilling?.isPro?.();
    } catch {
      return false;
    }
  }

  function restCap() {
    return isPro() ? REST_CAP_PRO : REST_CAP_FREE;
  }

  /** A day counts once anything was practised or deliberately logged on it. */
  function counts(row) {
    return !!row && ((Number(row.n) || 0) > 0 || (Number(row.sec) || 0) >= 60 || !!row.saved);
  }

  /**
   * First read on a browser with history but no ledger: rebuild the days from
   * saved takes and held notes, so a returning singer keeps the days they
   * already practised. Runs once; its only job is not to lose the past.
   */
  function backfill(bag) {
    if (bag.backfilled) return false;
    const progress = global.VTStorage?.getProgress?.() || {};
    const holds = global.VTStorage?.getHoldLogs?.() || [];
    const touch = (iso, patch) => {
      const k = dayKey(new Date(iso));
      if (!k) return;
      const row = bag.days[k] || (bag.days[k] = { sec: 0, n: 0, ex: [] });
      if (patch.sec) row.sec += patch.sec;
      if (patch.n) row.n += patch.n;
      if (patch.saved) row.saved = true;
      if (patch.ex && !row.ex.includes(patch.ex) && row.ex.length < EX_PER_DAY) row.ex.push(patch.ex);
    };
    Object.keys(progress).forEach((exId) => {
      (progress[exId]?.history || []).forEach((h) => {
        if (!h?.at) return;
        touch(h.at, { sec: Math.max(0, Number(h.durationSec) || 0), n: 1, saved: true, ex: exId });
      });
    });
    holds.forEach((h) => {
      if (h?.at) touch(h.at, { sec: Math.max(0, Number(h.seconds) || 0), n: 1 });
    });
    // Rest days earned by the past are credited, so a long-time user does not
    // start the new system with less slack than a newcomer. They are credited
    // under the free cap whatever the plan, and the days say so: a merge works
    // the bank out from them under that cap too, and gives no more than this
    // device showed (QA-99 round 2, L1).
    const total = restDays(bag.days, dayKey()).length;
    Object.values(bag.days).forEach((row) => {
      if (counts(row) && typeof row.pro !== "boolean") row.pro = false;
    });
    const earned = Math.floor(total / DAYS_PER_REST);
    bag.rest.bank = Math.min(REST_CAP_FREE, bag.rest.bank + earned);
    bag.rest.earnedAt = earned * DAYS_PER_REST;
    bag.backfilled = true;
    return true;
  }

  /**
   * Bank a rest day for every six practice days since the last one was earned.
   * Idempotent: `earnedAt` remembers where the count had reached. It counts
   * the days a merge's replay counts (restDays), so a read after a merge earns
   * nothing the merge did not (QA-99 round 3, F2).
   */
  function earnRest(bag, today = dayKey()) {
    const total = restDays(bag.days, today).length;
    let changed = false;
    while (total - bag.rest.earnedAt >= DAYS_PER_REST) {
      bag.rest.earnedAt += DAYS_PER_REST;
      if (bag.rest.bank < restCap()) bag.rest.bank += 1;
      changed = true;
    }
    return changed;
  }

  const spentSets = new WeakMap();
  /**
   * The rest days spent, as a Set: built once per list, and again when the
   * list has grown, so a long list is not scanned for every day drawn (QA-99
   * round 2, M2).
   */
  function spentSet(bag) {
    const used = bag.rest.used;
    const had = spentSets.get(used);
    if (had && had.length === used.length) return had.set;
    const set = new Set(used);
    spentSets.set(used, { length: used.length, set });
    return set;
  }

  function covered(bag, key) {
    return counts(bag.days[key]) || spentSet(bag).has(key);
  }

  /** The first day that was practised or rested: nothing earlier was missed. */
  function firstCovered(bag) {
    let first = null;
    Object.keys(bag.days).forEach((k) => {
      if (counts(bag.days[k]) && (!first || k < first)) first = k;
    });
    (bag.rest.used || []).forEach((k) => {
      if (!first || k < first) first = k;
    });
    return first;
  }

  /**
   * What a day was: done, rest, missed, before (earlier than the first day
   * practised, so there was nothing to miss), today (still open) or future.
   * `first` is firstCovered(bag), worked out once by the caller.
   */
  function dayState(bag, key, today, first) {
    if (key < today) {
      if (counts(bag.days[key])) return "done";
      if (spentSet(bag).has(key)) return "rest";
      return first === undefined || (first && key >= first) ? "missed" : "before";
    }
    if (key === today) return counts(bag.days[key]) ? "done" : "today";
    return "future";
  }

  function lastPracticeBefore(bag, key) {
    let best = null;
    Object.keys(bag.days).forEach((k) => {
      if (k < key && counts(bag.days[k]) && (!best || k > best)) best = k;
    });
    return best;
  }

  /**
   * Spend rest days on the days that were really missed — and only when the
   * bank can cover every one of them. Half-covering a three-day gap would burn
   * two rest days on a streak that breaks anyway.
   *
   * Only past days are ever covered: today is still open.
   */
  function applyRest(bag, today) {
    const last = lastPracticeBefore(bag, today);
    if (!last) return false;
    const gap = [];
    for (let k = addDays(last, 1); k && k < today; k = addDays(k, 1)) {
      if (!covered(bag, k)) gap.push(k);
      if (gap.length > REST_CAP_PRO) break;
    }
    if (!gap.length || gap.length > bag.rest.bank) return false;
    gap.forEach((k) => bag.rest.used.push(k));
    bag.rest.bank -= gap.length;
    // Every spent day is kept: a merge works the bank out from them
    // (replayRest), so one dropped would be a rest day given back. Rest is
    // earned one per six practice days, so the list stays far shorter than
    // the days themselves, which are not capped either.
    bag.restJustUsed = { days: gap.slice(), on: today };
    return true;
  }

  /**
   * Read the ledger, doing the once-per-read housekeeping (backfill, earning,
   * spending rest) and saving only if something changed.
   */
  function read(opts = {}) {
    const bag = readRaw();
    const today = opts.today || dayKey();
    let changed = backfill(bag);
    changed = stampLegacy(bag) || changed;
    changed = earnRest(bag, today) || changed;
    changed = applyRest(bag, today) || changed;
    if (changed) write(bag);
    return bag;
  }

  /** The day a record goes on: `rec.day` when it is a day key and not still to come, else today. */
  function recordDay(rec, today) {
    return typeof rec.day === "string" && parseDay(rec.day) && rec.day <= today ? rec.day : today;
  }

  /**
   * Record practice on a day's row: today's, unless the practice belongs to an
   * earlier day. A take rated after midnight is still the take that was sung
   * the day before, so the rating gives its own day (`day`) rather than
   * crediting a second one. A day that is not a day key, or is still to come,
   * is today.
   * @param {{ exerciseId?: string, sec?: number, saved?: boolean, bump?: boolean, source?: string, day?: string }} rec
   * @returns {{ day: string, becameDay: boolean, row: object }}
   *   `becameDay` is true for the record that turned today into a practice day —
   *   the moment worth marking.
   */
  function record(rec = {}) {
    const bag = read();
    const today = dayKey();
    const k = recordDay(rec, today);
    const row = bag.days[k] || (bag.days[k] = { sec: 0, n: 0, ex: [] });
    const before = counts(row);
    addTake(row, rec);
    const became = !before && counts(row);
    if (became) startCounting(bag, k);
    else if (before && isPro() && row.pro !== true) raisePlan(bag, k);
    earnRest(bag, today);
    write(bag);
    announce(rec, k);
    return { day: k, becameDay: k === today && became, row };
  }

  /** One record on a day's row: its time, a take, the rating, the exercise. */
  function addTake(row, rec) {
    row.sec = Math.round((Number(row.sec) || 0) + Math.max(0, Number(rec.sec) || 0));
    // `bump: false` adds time to a take already counted (a rated save of an
    // auto-recorded step), so one take is one take however often it is touched.
    if (rec.bump !== false) row.n = (Number(row.n) || 0) + 1;
    if (rec.saved) row.saved = true;
    if (!Array.isArray(row.ex)) row.ex = [];
    if (rec.exerciseId && !row.ex.includes(rec.exerciseId) && row.ex.length < EX_PER_DAY) {
      row.ex.push(rec.exerciseId);
    }
  }

  /**
   * A day that has just begun to count: it keeps the plan it was practised
   * on, for the rest day it may earn (replayRest banks it under that plan's
   * cap), and a rest day that covered it comes back (giveBack). A day that
   * begins to count behind one already counted (a take rated days later, a
   * clock set back) changes which day was the sixth, so the bank is worked
   * out again as a merge works it out (QA-99 round 3).
   */
  function startCounting(bag, k) {
    bag.days[k].pro = isPro();
    if (spentSet(bag).has(k)) giveBack(bag, k);
    else if (countedAfter(bag, k)) replayOwn(bag);
  }

  /** Whether a day after `k` already counts toward rest days. */
  function countedAfter(bag, k) {
    return Object.keys(bag.days).some((d) => d > k && counts(bag.days[d]));
  }

  /**
   * A record made while Pro on a day that counted as free (the licence still
   * being checked, or offline for more than 72 hours, when the first take of
   * the day read free): the day says Pro from now on, and the bank is worked
   * out again, so a rest day it earns is banked under Pro's cap on this device
   * as in the next merge (QA-99 round 3, F9). Free to Pro is the order every
   * merge keeps (planOf).
   */
  function raisePlan(bag, k) {
    bag.days[k].pro = true;
    replayOwn(bag);
  }

  /**
   * The bank and the count it reached, as a merge of this ledger works them
   * out (replayRest), but for the clock: every rest day this device spent is
   * charged, also one on a day now after tomorrow (the clock set back after
   * it was spent), and a day earns only up to tomorrow, as in the merge (a
   * day recorded while the clock ran ahead earns once it is tomorrow). So the
   * device shows the bank the next merge works out once its clock is right
   * (QA-99 round 3).
   */
  function replayOwn(bag) {
    const own = ledgerOf(bag);
    const rest = replayRest(own.days, own.used, dayKey(), EVERY_DAY);
    bag.rest.bank = rest.bank;
    bag.rest.earnedAt = rest.earnedAt;
  }

  /**
   * A day a rest day covered turned out practised: a take sung that day and
   * rated after midnight (QA-99 round 2, M1). The rest day is given back as a
   * merge works it out (replayRest), so this device and the next sync agree;
   * the day stays listed as spent, since that list only grows. A notice of the
   * rest day not yet told no longer names the day.
   */
  function giveBack(bag, k) {
    replayOwn(bag);
    const notice = bag.restJustUsed;
    if (!notice || !Array.isArray(notice.days)) return;
    notice.days = notice.days.filter((d) => d !== k);
    if (!notice.days.length) delete bag.restJustUsed;
  }

  /**
   * Tell this tab's page a take was recorded: which exercise, on which day,
   * and whether it is a new take or more seconds on one already counted.
   * Only this tab hears it, in the order its takes were recorded; a row's
   * own order is no timeline (backfill and merge do not keep one).
   */
  function announce(rec, day) {
    try {
      const detail = { exerciseId: rec.exerciseId || null, day, isNew: rec.bump !== false };
      global.dispatchEvent(new CustomEvent("vt:practice-recorded", { detail }));
    } catch {
      /* no events */
    }
  }

  /**
   * Mark today's basics routine as finished.
   * @returns {{ first: boolean, day: string }} first — the first finish today.
   */
  function markBasics(meta = {}) {
    const bag = read();
    const k = dayKey();
    const row = bag.days[k] || (bag.days[k] = { sec: 0, n: 0, ex: [] });
    const first = !(Number(row.basics) > 0);
    row.basics = (Number(row.basics) || 0) + 1;
    if (meta.len) row.len = meta.len;
    if (meta.track) row.track = meta.track;
    write(bag);
    return { first, day: k };
  }

  function basicsDoneToday() {
    const row = readRaw().days[dayKey()];
    return Number(row?.basics) > 0;
  }

  /**
   * Current run: today counts once practised; an unpractised today is still
   * "open", not a break. Rest days bridge the run but do not lengthen it.
   */
  function currentStreak(bag, today, todayDone) {
    let streak = 0;
    let cursor = todayDone ? today : addDays(today, -1);
    let guard = 0;
    while (cursor && covered(bag, cursor) && guard < 5000) {
      if (counts(bag.days[cursor])) streak += 1;
      cursor = addDays(cursor, -1);
      guard += 1;
    }
    return streak;
  }

  /**
   * The whole picture the home page and the completion card need.
   */
  function summary(opts = {}) {
    const bag = read(opts);
    const today = opts.today || dayKey();
    const practiced = Object.keys(bag.days).filter((k) => counts(bag.days[k])).sort();
    const todayDone = counts(bag.days[today]);

    const streak = currentStreak(bag, today, todayDone);

    // Longest run ever, same rules.
    let best = 0;
    let run = 0;
    let prev = null;
    const coveredKeys = new Set([...practiced, ...bag.rest.used]);
    [...coveredKeys].sort().forEach((k) => {
      if (prev && diffDays(prev, k) === 1) {
        if (counts(bag.days[k])) run += 1;
      } else {
        run = counts(bag.days[k]) ? 1 : 0;
      }
      if (run > best) best = run;
      prev = k;
    });
    best = Math.max(best, streak);

    // This week, Monday to Sunday.
    const ws = weekStart(today);
    const week = [];
    const first = firstCovered(bag);
    for (let i = 0; i < 7; i += 1) {
      const k = addDays(ws, i);
      week.push({ key: k, state: dayState(bag, k, today, first), isToday: k === today, basics: Number(bag.days[k]?.basics) > 0 });
    }

    const totalSec = practiced.reduce((n, k) => n + (Number(bag.days[k].sec) || 0), 0);
    const lastDay = practiced.length ? practiced[practiced.length - 1] : null;
    const prevDay = lastPracticeBefore(bag, today);
    return {
      today,
      todayDone,
      basicsToday: Number(bag.days[today]?.basics) > 0,
      streak,
      best,
      practiceDays: practiced.length,
      weekDays: week.filter((d) => d.state === "done").length,
      week,
      rest: { bank: bag.rest.bank, cap: restCap(), justUsed: bag.restJustUsed || null },
      minutes: Math.round(totalSec / 60),
      lastDay,
      // Calendar days since the last practice before today: 1 = yesterday.
      daysAway: prevDay ? diffDays(prevDay, today) : null,
      // Back after a break the rest days could not cover. A gap they did cover
      // was rest, not a lapse, and the streak says so.
      comeback: !!prevDay && diffDays(prevDay, today) >= 2 && !covered(bag, addDays(today, -1)),
      firstDay: practiced[0] || null
    };
  }

  /**
   * Every day from `from` to `to`, both included, with its state — the long
   * view History draws. Capped at a year so a bad key cannot spin.
   * @returns {{ key: string, state: string, isToday: boolean }[]}
   */
  function span(from, to, opts = {}) {
    const bag = read(opts);
    const today = opts.today || dayKey();
    const out = [];
    const first = firstCovered(bag);
    for (let k = from; k && k <= to && out.length < 366; k = addDays(k, 1)) {
      out.push({ key: k, state: dayState(bag, k, today, first), isToday: k === today });
    }
    return out;
  }

  /** Practice days from `from` to `to`, both included (the Plan's week). */
  function countDays(from, to, opts = {}) {
    return span(from, to, opts).filter((d) => d.state === "done").length;
  }

  /** Clear the "rest day just used" note once it has been shown. */
  function ackRest() {
    const bag = readRaw();
    if (!bag.restJustUsed) return;
    delete bag.restJustUsed;
    write(bag);
  }

  /** Next milestone at or below `practiceDays` that has not been marked yet. */
  function pendingMilestone(practiceDays, celebrated) {
    const seen = new Set(celebrated || []);
    let hit = null;
    MILESTONES.forEach((m) => {
      if (m <= practiceDays && !seen.has(m)) hit = m;
    });
    return hit;
  }

  function nextMilestone(practiceDays) {
    return MILESTONES.find((m) => m > practiceDays) || null;
  }

  /*
   * Merging two devices' ledgers (QA-99). A merge must give the same ledger
   * whichever device runs it, whichever copy is "local", and however often it
   * runs: sync merges this browser's copy into the account's, the account's
   * into the next device's, and a copy put aside on a shared browser into
   * whatever is there when it comes back. So every field is either a union of
   * what only grows (days practised, rest days spent, exercise ids), the larger
   * of two counts, or a choice made by an order that does not care which side
   * a value came from. None takes "this side's" value when the two disagree:
   * that kept each device on its own answer for ever.
   */

  /**
   * Routine sizes from shortest to longest, as js/daily-loop.js names them
   * (TIERS). Two devices that finished different routines on one day keep the
   * longer: the day's row says the most that was sung that day, which is what
   * the done panel tells the learner, whichever device synced first.
   */
  const LEN_ORDER = ["min", "ess", "class"];

  /** A text field of a row, or "" when it holds anything else. */
  function text(value) {
    return typeof value === "string" ? value : "";
  }

  /** Compare two keys element by element: numbers and texts, each in its own order. */
  function compareKeys(x, y) {
    for (let i = 0; i < x.length; i += 1) {
      if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    }
    return 0;
  }

  /**
   * The finished routine a merged row keeps, size and track together, so the
   * row never shows a size from one device with the track of another. A size
   * this build knows beats one it does not, which beats none; the longer known
   * size wins; then the texts decide, so a tie has one answer on every device.
   */
  function routineOf(x, y) {
    const key = (r) => [LEN_ORDER.indexOf(text(r.len)), text(r.len), text(r.track)];
    const from = compareKeys(key(x), key(y)) >= 0 ? x : y;
    const out = {};
    if (text(from.len)) out.len = from.len;
    if (text(from.track)) out.track = from.track;
    return out;
  }

  /**
   * The exercise ids of both rows, each once, in id order. Two devices that
   * sang more than 24 exercises in a day between them keep every one (QA-99
   * round 2, L5): a cut there dropped this device's routine ids, and the done
   * panel then said the routine was not finished. EX_PER_DAY, above the
   * catalog's size, only bounds a broken writer; past it the first in id
   * order are kept, the same whichever device merges.
   */
  function mergeEx(x, y) {
    const ids = [x.ex, y.ex].flatMap((ex) => (Array.isArray(ex) ? ex : [])).filter((id) => typeof id === "string");
    return [...new Set(ids)].sort().slice(0, EX_PER_DAY);
  }

  /** An object, or an empty one for anything else (a day row, a ledger's days, a ledger). */
  function rowOf(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
  const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  /**
   * The first day that counts toward rest days. A day before it is a clock
   * that was reset (a phone whose battery ran out starts at 1 January 1970):
   * it stays a day the learner practised, and earns no rest day and needs
   * none (QA-99 round 3, F7).
   */
  const REST_FROM = "2000-01-01";
  /** Later than any day key: every rest day a ledger lists. */
  const EVERY_DAY = "9999-12-31";
  /**
   * A day key as dayKey writes it: `YYYY-MM-DD`, a date that exists, from the
   * year 1900 on (a reset clock in any time zone included). Worked out without
   * a Date, since a merge asks it of every day of every copy.
   */
  function isDayKey(key) {
    const m = typeof key === "string" ? DAY_KEY.exec(key) : null;
    if (!m) return false;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = month === 2 && leap ? 29 : MONTH_DAYS[month - 1];
    return year >= 1900 && !!days && day >= 1 && day <= days;
  }

  /**
   * The days that count toward rest days, in day order: practised, from
   * REST_FROM on, and not after tomorrow (a clock set ahead; a day's grace
   * covers another device's time zone). earnRest, backfill and the merge's
   * replay all count with this, so a read after a merge never earns a rest
   * day the merge did not, and writes nothing (QA-99 round 3, F2).
   */
  function restDays(days, today) {
    const last = addDays(today, 1);
    return Object.keys(days)
      .filter((k) => k >= REST_FROM && k <= last && isDayKey(k) && counts(days[k]))
      .sort();
  }

  /**
   * The plan a day was practised on, as its row records it (QA-99 round 2,
   * H1): true for Pro, false for free, undefined for a row an older build
   * wrote. Of two devices, Pro if either was: the later one cannot lower the
   * earlier one's cap, and true, false, unset is an order every device keeps.
   */
  function planOf(x, y) {
    if (x.pro === true || y.pro === true) return true;
    if (x.pro === false || y.pro === false) return false;
    return undefined;
  }

  /** One day on both devices: the larger figures, every exercise, the longer routine, the plan. */
  function mergeRow(x, y) {
    const row = {
      sec: Math.max(Number(x.sec) || 0, Number(y.sec) || 0),
      n: Math.max(Number(x.n) || 0, Number(y.n) || 0),
      ex: mergeEx(x, y)
    };
    if (x.saved || y.saved) row.saved = true;
    const basics = Math.max(Number(x.basics) || 0, Number(y.basics) || 0);
    if (basics) row.basics = basics;
    const pro = planOf(x, y);
    if (pro !== undefined) row.pro = pro;
    return Object.assign(row, routineOf(x, y));
  }

  /**
   * One copy of a ledger as a merge reads it, without changing it (QA-99
   * round 2, M2: the account's copy comes from outside). Days under a real day
   * key, each an object. Rest days spent that could have been spent: a real
   * day key, not before the copy's first practice day (nothing was there to
   * miss). Anything else is dropped, so a broken or hostile list neither
   * spends the bank nor grows with every sync. A day after tomorrow is kept
   * but not counted (replayRest): only a past day is covered, and a device
   * whose clock is behind must not drop what another device spent.
   */
  function ledgerOf(value) {
    const bag = rowOf(value);
    const src = rowOf(bag.days);
    const days = {};
    let first = null;
    Object.keys(src).forEach((k) => {
      if (!isDayKey(k)) return;
      days[k] = rowOf(src[k]);
      if (k >= REST_FROM && counts(days[k]) && (!first || k < first)) first = k;
    });
    const listed = rowOf(bag.rest).used;
    const used = (Array.isArray(listed) ? listed : []).filter((k) => isDayKey(k) && first && k >= first);
    if (!bag.stamped) stampCopy(days, used, rowOf(bag.rest).bank);
    return { days, used, backfilled: !!bag.backfilled };
  }

  /*
   * Rows an older build wrote carry no plan (QA-99 round 3, F1). Each copy's
   * rows are given one once, the plan that gives back the bank that copy
   * holds under the rule it was kept by (oldBank): free for all of them,
   * else Pro for all, else free. One of the two gives it back whenever that
   * rule kept the copy: on the same spends two plans' banks never differ by
   * more than one, and the learner's bank meets the free one on a free day
   * that earned at 2 (nothing banked) and the Pro one on a Pro day that
   * earned at 2 (banked as the third), so the plan of the last such day ends
   * on it. A copy that rule did not keep (a take rated days later on that
   * build) gets free when neither does. A copy holds `stamped` once that is
   * done: the device stamps its own ledger on its first read (stampLegacy),
   * and a merge stamps a copy that is not, both sides alike (stampCopy), so
   * the same rows give the same bank on every device, whatever its plan.
   */

  /**
   * The days of a copy as the rule before round 2 replays them, in day order:
   * every practised day of any date counts (an older build counted them all)
   * and every spent day costs one, practised or not (it gave none back).
   */
  function oldEvents(days, used) {
    const practised = new Set(Object.keys(days).filter((k) => isDayKey(k) && counts(days[k])));
    const spent = new Set(used.filter(isDayKey));
    let nth = 0;
    return [...new Set([...practised, ...spent])].sort().map((k) => {
      if (practised.has(k)) nth += 1;
      return { k, practised: practised.has(k), spent: spent.has(k), nth };
    });
  }

  /** One day of the old rule: what it costs, then what it earns under `cap`; owed only until a practised day. */
  function oldStep(bank, ev, cap) {
    const b = ev.spent ? bank - 1 : bank;
    if (!ev.practised) return b;
    return Math.max(0, ev.nth % DAYS_PER_REST === 0 && b < cap ? b + 1 : b);
  }

  /** The cap of a row on the old rule: its own plan, else the plan tried for it (`pro`). */
  function oldCap(row, pro) {
    const plan = typeof row.pro === "boolean" ? row.pro : pro;
    return plan ? REST_CAP_PRO : REST_CAP_FREE;
  }

  /** The bank the old rule ends on, the rows with no plan tried as `pro`. */
  function oldBank(events, days, pro) {
    let bank = STARTING_REST;
    events.forEach((ev) => {
      bank = oldStep(bank, ev, oldCap(rowOf(days[ev.k]), pro));
    });
    return Math.max(0, bank);
  }

  /** The plan of each counted row with none, keyed by day, that gives back `bank` (see above). */
  function legacyStamps(days, used, bank) {
    const legacy = Object.keys(days).filter((k) => isDayKey(k) && counts(days[k]) && typeof days[k].pro !== "boolean");
    if (!legacy.length) return {};
    const events = oldEvents(days, used);
    const target = Math.max(0, Math.floor(Number(bank)) || 0);
    const pro = oldBank(events, days, false) !== target && oldBank(events, days, true) === target;
    return Object.fromEntries(legacy.map((k) => [k, pro]));
  }

  /** A copy's rows with no plan given one, as new rows (the copy is not changed); a copy with no bank keeps none. */
  function stampCopy(days, used, bank) {
    if (typeof bank !== "number" || !Number.isFinite(bank)) return;
    const stamps = legacyStamps(days, used, bank);
    Object.keys(stamps).forEach((k) => {
      days[k] = { ...days[k], pro: stamps[k] };
    });
  }

  /** This device's own ledger stamped once, on the first read of a build that records plans (see above). */
  function stampLegacy(bag) {
    if (bag.stamped) return false;
    const stamps = legacyStamps(bag.days, bag.rest.used, bag.rest.bank);
    Object.keys(stamps).forEach((k) => {
      bag.days[k].pro = stamps[k];
    });
    bag.stamped = true;
    return true;
  }

  /** The cap a rest day earned on this row is banked under: the row's plan, or this device's for an older row. */
  function capOn(row, fallback) {
    if (row.pro === true) return REST_CAP_PRO;
    if (row.pro === false) return REST_CAP_FREE;
    return fallback;
  }

  /**
   * The rest record of the merged days, worked out from what every device
   * only adds to: the days practised, each with the plan it was practised on,
   * and the days a rest day covered. It replays them in day order with the
   * rule `record` and `read` apply as they happen: one rest day to start with,
   * one earned per six practice days while the bank is below the cap of the
   * plan that day was practised on (an older row: this device's), one spent
   * per covered day. So a merge gives the same bank on every device, for any
   * order and any number of merges. Round 2 of QA-99 settled three rules:
   * - A covered day the merged days show practised is not charged (a take
   *   rated after midnight, or a day sung on another device before the pull
   *   arrived, SM-RTN-01): the day stays listed as spent, the bank gets it
   *   back.
   * - A spend the bank cannot pay is owed only until the next practice day:
   *   the rest day that day earns pays it, and what is still owed after that
   *   day is forgiven. A device covers a gap only from rest days it holds,
   *   so every rest day a merge shows was paid on some device, and the bank
   *   never passes the cap. In day order, though, the covered days can
   *   outrun the bank, and the merge forgives what is owed: two devices that
   *   each spent their own rest days offline on days the other did not sing
   *   (each up to its whole bank: two Pro devices holding 2 each show four
   *   rest days where one device singing the same days shows two), or one
   *   device that recorded a later day before an earlier one (a clock set
   *   back, a flight west: one rest day more than it held, at most, in the
   *   round 3 probes). A deliberate, generous choice (QA-99 round 3, F3):
   *   taking a rest day back would turn a day the learner was told was
   *   covered into a missed one.
   * - Pro's rest days stay earned after Pro lapses, as on the device.
   * A day after tomorrow neither earns nor spends: no device records one, so
   * only a broken copy (or a clock set ahead) has it; a day's grace covers
   * another device's time zone. A device replaying its own ledger charges
   * every rest day it spent (`spentTo`, replayOwn).
   */
  function replayRest(days, used, today, spentTo = addDays(today, 1)) {
    const practised = new Set(restDays(days, today));
    const spent = new Set(used.filter((k) => k <= spentTo));
    const fallback = restCap();
    let bank = STARTING_REST;
    let total = 0;
    let earnedAt = 0;
    [...new Set([...spent, ...practised])].sort().forEach((k) => {
      if (!practised.has(k)) {
        bank -= 1;
        return;
      }
      total += 1;
      if (total - earnedAt >= DAYS_PER_REST) {
        earnedAt += DAYS_PER_REST;
        if (bank < capOn(days[k], fallback)) bank += 1;
      }
      if (bank < 0) bank = 0;
    });
    return { bank: Math.max(0, bank), earnedAt, used: [...new Set(used)].sort() };
  }

  /**
   * Merge two ledgers from two devices: days union with the larger figures,
   * the rest days spent union, and the rest bank replayed from both
   * (replayRest) rather than taken from one side. A ledger merged with none
   * (an account with no days yet) comes out in the same form, so merging the
   * result with itself again changes nothing.
   */
  function merge(a, b) {
    if (!a && !b) return a;
    // Both read through ledgerOf, without changing either: every row, list and
    // record of the result is a new one.
    const A = ledgerOf(a || b);
    const B = ledgerOf(b || a);
    const days = {};
    new Set([...Object.keys(A.days), ...Object.keys(B.days)]).forEach((k) => {
      days[k] = mergeRow(rowOf(A.days[k]), rowOf(B.days[k]));
    });
    return {
      v: 1,
      days,
      rest: replayRest(days, [...A.used, ...B.used], dayKey()),
      backfilled: A.backfilled || B.backfilled,
      stamped: true
    };
  }

  /**
   * A ledger from outside (the account's copy, a copy put aside) in the
   * shapes a merge reads (ledgerOf), its own bank kept: js/sync.js
   * normalizeBag reads the account's copy through this. Null for no ledger.
   */
  function clean(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const own = ledgerOf(value);
    const rest = rowOf(value.rest);
    const days = {};
    Object.keys(own.days).forEach((k) => {
      days[k] = { ...own.days[k] };
    });
    const out = {
      v: 1,
      days,
      rest: { bank: Math.max(0, Math.floor(Number(rest.bank)) || 0), earnedAt: Math.max(0, Math.floor(Number(rest.earnedAt)) || 0), used: own.used.slice() },
      backfilled: own.backfilled,
      stamped: true
    };
    if (value.restJustUsed && typeof value.restJustUsed === "object") out.restJustUsed = value.restJustUsed;
    return out;
  }

  global.VTDays = {
    DAYS_PER_REST,
    MILESTONES,
    dayKey,
    parseDay,
    addDays,
    diffDays,
    weekStart,
    counts,
    read,
    record,
    markBasics,
    basicsDoneToday,
    summary,
    span,
    countDays,
    ackRest,
    pendingMilestone,
    nextMilestone,
    merge,
    clean
  };
})(window);
