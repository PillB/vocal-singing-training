// QA-99 round 6, M2 (fifth red team, s/p5-g-sync-first.mjs). The first page of this build on a device that kept a
// ledger on 91333a0 either reads it first (the page draws) or syncs it first, and both must leave the same ledger.
// Rows that build wrote carry no plan; the device's own copy proves the plan it kept (QA-99 round 5, F1), a copy
// from outside does not. Wrong behaviour rejected (601b8c2): the proof lived only in VTDays.read, so a sync that
// merged first read this browser's copy as an outside one: a Pro learner who lapsed had their rows stamped free and
// written back, a rest day turned missed and the run broke (the reviewer: 144 of 1,500 lost a rest day, 17 a run;
// read first, none). Control: the generated learners hold copies whose plan the two readings tell apart.
//
// Each device here is the real storage, account, sync and day-ledger modules against the real worker router
// (tests/node/sync-env.mjs), signed in to an account whose copy is the device's own, as the older build synced it.
// The ledger is written by the older build itself, on a clock that ends today. No billing module: the licence lapsed.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createWorker, createBrowser } from "./sync-env.mjs";
import { envInt, makeRandom } from "./prop-gen.mjs";

const OLDER = readFileSync(new URL("../fixtures/practice-days-91333a0.js.txt", import.meta.url), "utf8");

/**
 * The ledger 91333a0 leaves on a device after `play`, day `len` being today: `at(d, hour)` is that moment of day d.
 * The plan is Pro until `play` changes it.
 */
function olderLedger(len, play) {
  const base = new Date();
  base.setHours(12, 0, 0, 0);
  const at = (d, hour = 12) => {
    const x = new Date(base);
    x.setDate(x.getDate() - (len - d));
    x.setHours(hour);
    return x.getTime();
  };
  const clock = { now: at(0) };
  const plan = { pro: true };
  let text = null;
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
      constructor(type) {
        this.type = type;
      }
    },
    VTBilling: { can: (f) => f === "extra_freezes" && plan.pro, isPro: () => plan.pro },
    VTStorage: {
      getDays: () => (text === null ? null : JSON.parse(text)),
      setDays: (b) => (text = JSON.stringify(b)),
      getProgress: () => ({}),
      getHoldLogs: () => []
    }
  };
  win.window = win;
  runInNewContext(OLDER, win);
  play({ D: win.VTDays, clock, plan, at });
  return JSON.parse(text);
}

/** What the learner sees on the upgraded page, and the plans its stored rows carry. */
function shown(device) {
  const s = device.win.VTDays.summary();
  const days = device.win.VTStorage.getDays().days;
  return {
    bank: s.rest.bank,
    streak: s.streak,
    best: s.best,
    days: s.practiceDays,
    comeback: s.comeback,
    week: s.week.map((w) => w.state).join(","),
    plans: Object.keys(days).sort().map((k) => days[k].pro)
  };
}

/** The first page of this build on the device that kept `ledger`: it reads the ledger first, or syncs first. */
async function firstPage(ledger, order) {
  const worker = createWorker();
  const other = await worker.signIn("one@example.test");
  await worker.storeOldCopy(other.accountId, { v: 1, profileId: "default", progress: {}, days: ledger });
  const device = createBrowser(worker, { store: new Map([["vt_days_v1", JSON.stringify(ledger)]]), days: true, read: order === "read" });
  await device.signIn("one@example.test");
  await device.settle();
  const res = await device.win.VTSync.syncNow();
  assert.equal(res.ok, true, `the sync went through: ${JSON.stringify(res)}`);
  return shown(device);
}

test("M2 (round 6): the lapsed Pro learner's own older-build copy shows the same whether the upgraded page syncs or reads first", async () => {
  // Pro days 0 to 11 (bank 3 at the cap), days 12 and 13 covered when the app opened on day 14, sang that day, then
  // the plan lapsed; today is day 16. The older build showed bank 0 and a 13-day run.
  const ledger = olderLedger(16, ({ D, clock, at }) => {
    for (let d = 0; d <= 11; d += 1) {
      clock.now = at(d);
      D.record({ exerciseId: "x", sec: 90 });
    }
    clock.now = at(14);
    D.read();
    D.record({ exerciseId: "x", sec: 90 });
  });
  const read = await firstPage(ledger, "read");
  const synced = await firstPage(ledger, "sync");
  assert.deepEqual([read.bank, read.streak, read.comeback], [0, 13, false], "control: read first, the run the older build showed");
  assert.deepEqual(synced, read, "synced first, the same ledger: no row stamped free, no rest day turned missed");
});

// SYNC_ORDER_LEARNERS draws more for a measurement (docs/41 QA-99 round 6: 1,500).
const LEARNERS = envInt("SYNC_ORDER_LEARNERS", 150);

/** A Pro learner on the older build who lapses, drawn from `r`: Pro for 20 to 120 days, then free up to 30, days skipped (opened on some). */
function lapsedLedger(r) {
  const pro = r.int(20, 120);
  const len = pro + r.int(0, 30);
  const patchy = r.pick([0.08, 0.15, 0.25]);
  const today = len - 1 + r.int(0, 2);
  const steps = Array.from({ length: len }, () => ({ hour: r.int(8, 21), skip: r.bool(patchy), open: r.bool(0.4) }));
  return olderLedger(today, ({ D, clock, plan, at }) => {
    steps.forEach((s, d) => {
      plan.pro = d < pro;
      clock.now = at(d, s.hour);
      if (!s.skip) D.record({ exerciseId: "x", sec: 90 });
      else if (s.open) D.read();
    });
  });
}

test("M2 (round 6): generated lapsed Pro learners show the same on the upgraded page whether it syncs or reads first", async (t) => {
  const r = makeRandom(20261214);
  const ledgers = Array.from({ length: LEARNERS }, () => lapsedLedger(r));
  const differ = [];
  for (const [i, ledger] of ledgers.entries()) {
    const read = await firstPage(ledger, "read");
    const synced = await firstPage(ledger, "sync");
    if (JSON.stringify(synced) !== JSON.stringify(read)) differ.push({ i, read, synced });
  }
  // Control: copies whose plan the device's own reading (read first) and an outside one's (the account's copy,
  // VTDays.clean) tell apart: the plans of the rows read first against the account's copy cleaned.
  const probe = createBrowser(createWorker(), { days: true, read: false });
  const told = ledgers.filter((ledger) => {
    const plans = (days) => Object.keys(days).sort().map((k) => days[k].pro);
    const store = probe.win.VTStorage;
    store.setDays(ledger);
    probe.win.VTDays.read();
    return JSON.stringify(plans(store.getDays().days)) !== JSON.stringify(plans(probe.win.VTDays.clean(ledger).days));
  }).length;
  t.diagnostic(`${told} of ${LEARNERS} copies read otherwise as the device's own than as an outside one; ${differ.length} pages differ`);
  assert.ok(told >= 10, `control: only ${told} of ${LEARNERS} copies are read differently as the device's own and as an outside one`);
  assert.deepEqual(differ.slice(0, 2), [], `${differ.length} of ${LEARNERS} pages synced first differ from read first`);
});
