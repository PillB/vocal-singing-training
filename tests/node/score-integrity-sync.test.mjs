// Score integrity (gap 6), the day ledger: a take rated with nothing scored
// ("—", every slider left unrated) is a rated take, not an automatic credit.
// When the sync splits a shared browser's practice between two people, each
// part's day ledger is rebuilt from its takes (sync.js daysOf); that rebuild
// marked a day "saved" only for a take with a score, so Bruno's day lost the
// mark his own save gave it, and with it Tu camino's "rated" step. Control: an
// automatic credit, which no one rated, still does not mark the day saved.
import test from "node:test";
import assert from "node:assert/strict";
import { createWorker, createBrowser } from "./sync-env.mjs";

async function nextMs() {
  const t = Date.now();
  while (Date.now() === t) await new Promise((r) => setImmediate(r));
}

/** Ana's take synced, then Bruno signs in on the same laptop, saves `result` and keeps only his account's practice. */
async function brunosDay(result, saved) {
  const worker = createWorker();
  const laptop = createBrowser(worker, { store: new Map(), days: true });
  await laptop.signIn("ana@example.test");
  laptop.take("A-1");
  assert.equal((await laptop.win.VTSync.syncNow()).ok, true);
  await laptop.win.VTAccount.signOut();
  await nextMs();
  await laptop.signIn("bruno@example.test");
  await laptop.fire([0]);
  assert.equal(laptop.win.VTSync.getStatus().otherOwner, true, "precondition: Bruno is asked whose practice this is");
  await nextMs();
  const { VTStorage: S, VTDays: D } = laptop.win;
  const entry = S.saveExerciseResult("ex-2", { notes: "B-1", durationSec: 60, ...result });
  D.record({ exerciseId: "ex-2", sec: 60, saved, bump: true, source: saved ? "save" : "auto", day: entry.day });
  assert.equal(!!D.read().days[D.dayKey()].saved, true, "precondition: Ana's rated take marked today saved");
  assert.equal((await laptop.win.VTSync.useAccountOnly()).ok, true);
  return D.read().days[D.dayKey()];
}

test("a take rated with nothing scored keeps its day saved when the day ledger is rebuilt from takes", async () => {
  const row = await brunosDay({ score: null, rated: true }, true);
  assert.deepEqual({ n: row.n, sec: row.sec }, { n: 1, sec: 60 }, "Bruno's day holds his take only");
  // Wrong: the rebuild reads score null as an automatic credit and drops the mark his save gave the day
  assert.equal(row.saved, true);
});

test("control: an automatic credit still does not mark its day saved", async () => {
  const row = await brunosDay({ score: null, auto: true }, false);
  assert.deepEqual({ n: row.n, sec: row.sec }, { n: 1, sec: 60 });
  assert.equal(!!row.saved, false);
});
