// Two tabs of one browser share the stored session and the practice record, and each holds the session in
// memory (QA-76). The state-machine inventory of 2026-11-26 found a tab that never followed a sign-in made in
// another: Ana's tab went on as Ana over the record the browser now kept for Bruno, and her closing write
// sent his practice to her account (and the next sync hers to his). These run the real storage, account and
// sync modules against the real worker router, two tabs over one storage, as tests/node/sync-env.mjs builds.
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { createWorker, createBrowser, takes } from "./sync-env.mjs";

const BRUNO_OWN = {
  v: 1,
  profileId: "default",
  progress: { "ex-9": { completedCount: 1, history: [{ id: "b1", at: "2026-11-10T10:00:00.000Z", notes: "B-own-1", score: 5 }], lastScore: 5, lastAt: "2026-11-10T10:00:00.000Z" } }
};

/**
 * Tab A opened first, nobody signed in; Ana signs in in tab B and syncs a take; then Bruno signs in in tab A
 * and keeps only his account's copy. `hear` is whether the tabs hear each other's storage writes.
 */
async function sharedBrowser(hear) {
  const worker = createWorker();
  const bruno = await worker.signIn("bruno@example.test");
  await worker.writeProgress(bruno.token, BRUNO_OWN);
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: hear });
  const tabB = createBrowser(worker, { store, storageEvents: hear });
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  tabB.take("A-1");
  assert.equal((await tabB.win.VTSync.syncNow()).ok, true, "control: Ana's take reached her account");
  const ana = tabB.win.VTAccount.getSessionToken();
  await tabA.signIn("bruno@example.test");
  await tabA.fire([0]);
  await tabB.settle();
  return { worker, tabA, tabB, ana, bruno: tabA.win.VTAccount.getSessionToken() };
}

/** Bruno chooses his account's copy in tab A, if tab A is still asking whose the practice is. */
async function brunoKeepsHis(tabA) {
  if (tabA.win.VTSync.getStatus().otherOwner) assert.equal((await tabA.win.VTSync.useAccountOnly()).ok, true);
  await tabA.settle();
}

test("a sign-in in another tab is followed: Ana's tab becomes Bruno's, and neither account gets the other's practice", async () => {
  const { worker, tabA, tabB, ana, bruno } = await sharedBrowser(true);
  // The wrong behaviour: tab B still held Ana's session in memory after Bruno signed in beside it.
  assert.equal(tabB.win.VTAccount.getSessionToken(), bruno, "tab B holds the session the browser stores");
  await brunoKeepsHis(tabA);
  tabB.take("B-2");
  tabB.win.VTSync.flush({ unloading: true });
  await tabB.settle();
  tabA.take("B-laptop-1");
  await tabA.win.VTSync.syncNow();
  await tabA.settle();
  assert.deepEqual(takes((await worker.progress(ana)).doc), ["A-1"], "Ana's account holds only what Ana sang");
  const brunos = takes((await worker.progress(bruno)).doc);
  assert.ok(!brunos.includes("A-1"), `Bruno's account holds none of Ana's (${brunos.join(", ")})`);
  assert.ok(brunos.includes("B-own-1") && brunos.includes("B-laptop-1"), `control: Bruno's own practice is there (${brunos.join(", ")})`);
});

test("the closing write asks whose the practice is: a tab that missed another's sign-in sends nothing", async () => {
  // Tabs that do not hear each other: a page in the back-forward cache, or a browser slow to tell.
  const { worker, tabA, tabB, ana } = await sharedBrowser(false);
  assert.notEqual(tabB.win.VTAccount.getSessionToken(), tabA.win.VTAccount.getSessionToken(), "control: tab B missed the sign-in");
  await brunoKeepsHis(tabA);
  tabB.take("A-2");
  const before = tabB.log.length;
  tabB.win.VTSync.flush({ unloading: true });
  await tabB.settle();
  const puts = tabB.log.slice(before).filter((e) => e.method === "PUT");
  assert.deepEqual(puts, [], "no closing write in Ana's name over Bruno's record");
  assert.deepEqual(takes((await worker.progress(ana)).doc), ["A-1"], "Ana's account did not get Bruno's practice");
});

test("control: one tab's own closing write still goes, and lands", async () => {
  const worker = createWorker();
  const tab = createBrowser(worker, { storageEvents: true });
  await tab.signIn("ana@example.test");
  await tab.fire([0]);
  tab.take("A-1");
  await tab.win.VTSync.syncNow();
  tab.take("A-2");
  const ana = tab.win.VTAccount.getSessionToken();
  tab.win.VTSync.flush({ unloading: true });
  await tab.settle();
  assert.deepEqual(takes((await worker.progress(ana)).doc), ["A-1", "A-2"]);
});

test("a sign-out in another tab is followed: the other tab is signed out and sends nothing more", async () => {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  await tabA.settle();
  assert.equal(tabA.win.VTAccount.getState().signedIn, true, "control: tab A followed the sign-in too");
  await tabA.win.VTAccount.signOut();
  await tabB.settle();
  assert.equal(tabB.win.VTAccount.getState().signedIn, false, "tab B is signed out");
  assert.equal(tabB.win.VTAccount.getSessionToken(), null);
  const before = tabB.log.length;
  tabB.take("after-sign-out");
  await tabB.fire([8000, 0]);
  tabB.win.VTSync.flush({ unloading: true });
  await tabB.settle();
  assert.deepEqual(tabB.log.slice(before).filter((e) => e.path.startsWith("/v1/me")), [], "nothing is sent for a session that is gone");
});

test("a stale tab's refused session does not delete the one another tab has just stored", async () => {
  const worker = createWorker();
  const store = new Map();
  // Tab B does not hear; tab A signs Ana out everywhere and Bruno in.
  const tabA = createBrowser(worker, { store });
  const tabB = createBrowser(worker, { store });
  await tabB.signIn("ana@example.test");
  await tabB.settle();
  await tabA.win.VTAccount.init();
  await tabA.win.VTAccount.signOut({ everywhere: true });
  await tabA.signIn("bruno@example.test");
  await tabA.settle();
  const bruno = tabA.win.VTAccount.getSessionToken();
  // Tab B asks about Ana's session: the worker no longer knows it (401).
  const r = await tabB.win.VTAccount.refresh();
  await tabB.settle();
  assert.equal(r.ok, false, "control: Ana's session was refused");
  assert.equal(JSON.parse(store.get(tabA.win.VTAccount.LS_KEY) || "null")?.token, bruno, "Bruno's stored session is still there");
  assert.equal(tabB.win.VTAccount.getSessionToken(), bruno, "and tab B took it up");
});

test("a page brought back from the back-forward cache follows the session stored while it was away", async () => {
  const worker = createWorker();
  const store = new Map();
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabB.signIn("ana@example.test");
  await tabB.settle();
  // Away: tab A (which tab B cannot hear, as a stored page hears nothing) signs Bruno in.
  const tabA = createBrowser(worker, { store });
  await tabA.signIn("bruno@example.test");
  await tabA.settle();
  assert.notEqual(tabB.win.VTAccount.getSessionToken(), tabA.win.VTAccount.getSessionToken(), "control: tab B missed it");
  tabB.event("pageshow", { persisted: false });
  assert.notEqual(tabB.win.VTAccount.getSessionToken(), tabA.win.VTAccount.getSessionToken(), "control: a first show is not a return");
  tabB.event("pageshow", { persisted: true });
  await tabB.settle();
  assert.equal(tabB.win.VTAccount.getSessionToken(), tabA.win.VTAccount.getSessionToken());
});

test("until the worker says whose the new session is, the tab names nobody, not the account it held", async () => {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabB.signIn("ana@example.test");
  await tabB.settle();
  assert.equal(tabB.win.VTAccount.getState().account?.email, "ana@example.test", "control: tab B is Ana's");
  const held = tabB.gate((e) => e.method === "GET" && e.path === "/v1/me");
  await tabA.signIn("bruno@example.test");
  await held.held;
  const meanwhile = tabB.win.VTAccount.getState();
  assert.equal(meanwhile.signedIn, true);
  assert.equal(meanwhile.account, null, "Ana's account is not shown over Bruno's session");
  held.release();
  await tabB.settle();
  assert.equal(tabB.win.VTAccount.getState().account?.email, "bruno@example.test");
});

/** Ana's practice synced on the laptop; Bruno (B-phone-1 in his account) signs in in window A and opens window C. */
async function askedTwice(hear) {
  const worker = createWorker();
  const store = new Map();
  const phone = await worker.signIn("bruno@example.test");
  await worker.writeProgress(phone.token, { ...BRUNO_OWN, progress: { "ex-9": { ...BRUNO_OWN.progress["ex-9"], history: [{ id: "b1", at: "2026-11-10T10:00:00.000Z", notes: "B-phone-1", score: 5 }] } } });
  const winA = createBrowser(worker, { store, storageEvents: hear });
  await winA.signIn("ana@example.test");
  winA.take("A-1");
  assert.equal((await winA.win.VTSync.syncNow()).ok, true);
  await winA.win.VTAccount.signOut();
  await winA.signIn("bruno@example.test");
  await winA.fire([0]);
  const winC = createBrowser(worker, { store, storageEvents: hear });
  await winC.win.VTAccount.refresh();
  await winC.settle();
  await winC.fire([8000]);
  assert.equal(winC.win.VTSync.getStatus().otherOwner, true, "control: window C asks too");
  return { worker, winA, winC };
}

test("the owner question answered in one window and pressed again in another loses nothing practised since", async () => {
  const { worker, winA, winC } = await askedTwice(false);
  assert.equal((await winA.win.VTSync.useAccountOnly()).ok, true);
  assert.ok(takes(winA.win.VTStorage.readSyncBag("default")).includes("B-phone-1"), "control: the first answer brings the account's copy down");
  winA.take("B-new");
  const again = await winC.win.VTSync.useAccountOnly();
  // The page's objects are another realm's: compared by value.
  assert.deepEqual({ ...again }, { ok: true, reason: "answered" }, "the second press is told the question was answered");
  assert.ok(takes(winA.win.VTStorage.readSyncBag("default")).includes("B-new"), "the take made since is still on the browser");
  await winA.fire([8000]);
  const brunos = takes((await worker.progress(winA.win.VTAccount.getSessionToken())).doc);
  assert.deepEqual(brunos, ["B-new", "B-phone-1"]);
});

test("a window still asking hears the answer given in another and stops asking", async () => {
  const { winA, winC } = await askedTwice(true);
  const told = [];
  winC.win.VTSync.onChange((st) => told.push(st.otherOwner));
  assert.equal((await winA.win.VTSync.useAccountOnly()).ok, true);
  await winC.settle();
  assert.equal(winC.win.VTSync.getStatus().otherOwner, false);
  assert.equal(told.at(-1), false, "its panel was told, so it can stop showing the question");
});

/*
 * Red-team round 1 of PR #59. A tab that follows another tab's sign-in or sign-out changes only its own memory:
 * the tab that signed in or out writes the shared records (the handover, what goes aside) and syncs. Treated as
 * its own sign-in, the follower rewrote the handover with nobody as the newcomer, and Bruno's takes went to Ana.
 */
const HANDOVER = "vt_sync_handover_v1";
const ASIDE = "vt_sync_aside_v1";
const later = (ms) => new Promise((r) => setTimeout(r, ms));

/** Ana's practice is on the browser and both tabs are signed out; Bruno signs in in tab B. */
async function brunoArrives(hearA) {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: hearA });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  tabB.take("A-1");
  assert.equal((await tabB.win.VTSync.syncNow()).ok, true, "control: Ana's take is in her account");
  await tabB.win.VTAccount.signOut();
  await tabB.settle();
  await tabA.settle();
  await tabB.signIn("bruno@example.test");
  const noted = JSON.parse(store.get(HANDOVER) || "null");
  assert.equal(noted?.me, tabB.win.VTAccount.getState().account.id, "control: tab B noted Bruno as the newcomer");
  return { worker, store, tabA, tabB, noted };
}

test("a tab that follows a sign-in leaves the handover the signing tab wrote", async () => {
  const { store, tabA, tabB, noted } = await brunoArrives(true);
  await tabA.settle();
  await tabB.settle();
  assert.equal(tabA.win.VTAccount.getSessionToken(), tabB.win.VTAccount.getSessionToken(), "control: tab A followed");
  assert.deepEqual(JSON.parse(store.get(HANDOVER) || "null"), noted, "the handover still names Bruno, from when he signed in");
});

test("Bruno leaves without answering, with a second tab open: his take goes aside for him, not to Ana", async () => {
  const { worker, store, tabA, tabB } = await brunoArrives(true);
  await tabA.settle();
  await tabB.fire([0]);
  await tabA.settle();
  assert.equal(tabB.win.VTSync.getStatus().otherOwner, true, "control: Bruno is asked whose the practice is");
  await later(20);
  tabB.take("B-1");
  await tabB.win.VTAccount.signOut();
  await tabB.settle();
  await tabA.settle();
  const aside = JSON.parse(store.get(ASIDE) || "[]").flatMap((e) => Object.values(e.bags).flatMap((b) => takes(b)));
  assert.deepEqual(aside, ["B-1"], "Bruno's take is set aside for him");
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  await tabA.settle();
  assert.deepEqual(takes((await worker.progress(tabB.win.VTAccount.getSessionToken())).doc), ["A-1"], "Ana's account holds only hers");
});

test("a page back from the back-forward cache leaves the handover alone: Bruno keeps the takes he made meanwhile", async () => {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  await tabA.signIn("ana@example.test");
  await tabA.fire([0]);
  tabA.take("A-1");
  assert.equal((await tabA.win.VTSync.syncNow()).ok, true);
  tabA.close(); // in the back-forward cache: it hears nothing
  const tabB = createBrowser(worker, { store });
  await tabB.win.VTAccount.init();
  await tabB.win.VTAccount.signOut();
  await tabB.signIn("bruno@example.test");
  await tabB.fire([0]);
  const noted = JSON.parse(store.get(HANDOVER) || "null");
  await later(30);
  tabB.take("B-1");
  tabB.take("B-2");
  await later(30);
  tabA.event("pageshow", { persisted: true });
  await tabA.settle();
  assert.deepEqual(JSON.parse(store.get(HANDOVER) || "null"), noted, "the handover keeps Bruno's sign-in time");
  assert.equal((await tabB.win.VTSync.useAccountOnly()).ok, true);
  await tabB.settle();
  const bag = takes(tabB.win.VTStorage.readSyncBag("default"));
  assert.ok(bag.includes("B-1") && bag.includes("B-2"), `Bruno's takes stay in his record (${bag.join(", ")})`);
});

test("one sign-in with four tabs open: the tab that signed in syncs, the others only follow, and none fails", async () => {
  const worker = createWorker();
  const store = new Map();
  const first = createBrowser(worker, { store });
  await first.signIn("ana@example.test");
  await first.fire([0]);
  first.take("A-1");
  await first.win.VTSync.syncNow();
  await first.win.VTAccount.signOut();
  await first.settle();
  const tabs = Array.from({ length: 4 }, () => createBrowser(worker, { store, storageEvents: true }));
  for (const t of tabs) await t.settle();
  const marks = tabs.map((t) => t.log.length);
  await tabs[0].signIn("ana@example.test");
  for (let i = 0; i < 3; i += 1) for (const t of tabs) await t.fire([0, 8000]);
  for (const t of tabs) await t.settle();
  const progress = tabs.map((t, i) => t.log.slice(marks[i]).filter((e) => e.path.includes("/progress")).length);
  assert.ok(progress[0] > 0, "control: the tab that signed in synced");
  assert.deepEqual(progress.slice(1), [0, 0, 0], "the tabs that followed sent no sync of their own");
  assert.deepEqual(tabs.map((t) => t.win.VTSync.getStatus().lastError || null), [null, null, null, null], "no tab reports a failed save");
});

test("storage full: a session kept in this tab's memory only survives a return from the back-forward cache", async () => {
  const worker = createWorker();
  const store = new Map();
  const QUOTA = 4000;
  const tab = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  await tab.settle();
  const used = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  store.set("filler", "x".repeat(QUOTA - used - 10));
  assert.equal((await tab.signIn("bruno@example.test")).ok, true, "control: the sign-in itself worked");
  assert.equal(store.has(tab.win.VTAccount.LS_KEY), false, "control: storage could not keep the session");
  tab.event("pageshow", { persisted: true });
  await tab.settle();
  assert.equal(tab.win.VTAccount.getState().signedIn, true, "still signed in after coming back");
});

test("a tab that follows another account's sign-in reads the licence again, so it is not Pro on the last one's", async () => {
  const worker = createWorker();
  const store = new Map();
  const reloads = [];
  const licence = (name) => ({ adopt: async () => {}, clear() {}, getClaims: () => null, setRefresher() {}, reload: () => reloads.push(name) });
  const tabA = createBrowser(worker, { store, storageEvents: true, extra: { VTLicense: licence("A") } });
  const tabB = createBrowser(worker, { store, storageEvents: true, extra: { VTLicense: licence("B") } });
  await tabA.signIn("ana@example.test");
  await tabA.settle();
  await tabB.settle();
  reloads.length = 0;
  await tabB.signIn("bruno@example.test");
  await tabA.settle();
  assert.deepEqual(reloads, ["A"], "tab A, which followed, dropped the licence it verified and read storage's");
});

test("the owner question pressed again in a window that missed the answer says it was answered, not done", async () => {
  const { winA, winC } = await askedTwice(false);
  assert.equal((await winA.win.VTSync.addDeviceToAccount()).ok, true, "window A adds this device's practice");
  const again = await winC.win.VTSync.useAccountOnly();
  assert.equal(again.reason, "answered", "window C's press changed nothing, and is told so");
  const add = await winC.win.VTSync.addDeviceToAccount();
  assert.equal(add.reason, "answered", "and the other button too");
});

test("a window back from the back-forward cache stops asking a question answered while it was away", async () => {
  const { winA, winC } = await askedTwice(true);
  const told = [];
  winC.win.VTSync.onChange((st) => told.push(st.otherOwner));
  winC.close(); // in the back-forward cache: it hears nothing
  assert.equal((await winA.win.VTSync.useAccountOnly()).ok, true);
  await winC.settle();
  assert.deepEqual(told, [], "control: window C heard nothing while away");
  winC.event("pageshow", { persisted: true });
  await winC.settle();
  assert.equal(told.at(-1), false, "its panel is told on return");
});

/*
 * Red-team round 2 of PR #59 (QA-88). The follower model of round 1 left gaps where it assumed the tab that acted
 * wrote every shared record, and where the follower's own memory and unsent work went untested.
 */

test("a tab that follows another account's sign-in forgets what it knew of the last one, and its closing write sends none of it (TM-1)", async () => {
  const worker = createWorker();
  const b = await worker.signIn("bruno@example.test");
  // Bruno's copy at revision 2, the revision Ana's will be at: a write on Ana's revision would be taken, not
  // refused with a 409 that hides it.
  await worker.writeProgress(b.token, BRUNO_OWN);
  await worker.writeProgress(b.token, BRUNO_OWN);
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabA.signIn("ana@example.test");
  await tabA.fire([0]);
  tabA.take("A-1");
  assert.equal((await tabA.win.VTSync.syncNow()).ok, true, "control: Ana's take is in her account");
  const ana = tabA.win.VTAccount.getSessionToken();
  assert.equal((await worker.progress(ana)).rev, (await worker.progress(b.token)).rev, "control: Ana's copy is at Bruno's revision");
  assert.ok(tabA.win.VTSync.getStatus().lastSyncedAt, "control: tab A says when it saved Ana's practice");
  await tabB.settle();
  // Bruno signs in in tab B, straight over Ana's session; tab A follows.
  await tabB.signIn("bruno@example.test");
  await tabA.settle();
  await tabB.settle();
  const bruno = tabB.win.VTAccount.getSessionToken();
  assert.equal(tabA.win.VTAccount.getSessionToken(), bruno, "control: tab A followed Bruno");
  assert.equal(tabA.win.VTSync.getStatus().lastSyncedAt, null, "tab A does not say Bruno's progress was saved at Ana's time");
  await tabB.fire([0]);
  assert.equal(tabB.win.VTSync.getStatus().otherOwner, true, "control: Bruno is asked whose the practice is");
  assert.equal((await tabB.win.VTSync.useAccountOnly()).ok, true, "Bruno keeps only his account's copy");
  await tabB.settle();
  await tabA.settle();
  tabA.take("X-tabA");
  tabA.win.VTSync.flush({ unloading: true });
  await tabA.settle();
  const brunos = takes((await worker.progress(bruno)).doc);
  assert.ok(brunos.includes("B-own-1"), `control: Bruno's own practice is in his account (${brunos.join(", ")})`);
  assert.ok(!brunos.includes("A-1"), `Bruno's account holds none of Ana's (${brunos.join(", ")})`);
});

/** Practice saved in tab A while nobody is signed in: `p2-pre` in a second profile, then `default-pre` in the first. */
async function savedSignedOut() {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabA.settle();
  const S = tabA.win.VTStorage;
  const p2 = S.createProfile("Hija", { maxSlots: 3 });
  assert.equal(p2.ok, true, "control: a second profile");
  tabA.take("p2-pre");
  S.setActiveProfile("default");
  tabA.take("default-pre");
  return { worker, store, tabA, tabB, p2: p2.id };
}

test("practice saved in a second profile while signed out reaches the account when another tab signs in (XT-4)", async () => {
  const { worker, tabA, tabB, p2 } = await savedSignedOut();
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  await tabA.settle();
  assert.equal(tabA.win.VTAccount.getSessionToken(), tabB.win.VTAccount.getSessionToken(), "control: tab A followed the sign-in");
  // Tab A's quiet period runs out; the signing tab's own syncs have run already.
  await tabA.fire([8000]);
  await tabB.fire([0, 8000]);
  const ana = tabB.win.VTAccount.getSessionToken();
  assert.ok(takes((await worker.progress(ana, "default")).doc).includes("default-pre"), "control: the active profile went up");
  assert.deepEqual(takes((await worker.progress(ana, p2)).doc), ["p2-pre"], "the second profile's take is in the account");
  assert.equal(tabA.win.VTSync.getStatus().pending, false, "tab A no longer says its practice is not in the account");
  assert.deepEqual([tabA, tabB].map((t) => t.win.VTSync.getStatus().lastError || null), [null, null], "and neither tab failed a save");
});

test("an account switch followed in a tab holding the last account's unsent take sends none of it to the newcomer (XT-4)", async () => {
  const worker = createWorker();
  const store = new Map();
  const tabA = createBrowser(worker, { store, storageEvents: true });
  const tabB = createBrowser(worker, { store, storageEvents: true });
  await tabB.signIn("ana@example.test");
  await tabB.fire([0]);
  await tabA.settle();
  tabA.take("A-synced");
  assert.equal((await tabA.win.VTSync.syncNow()).ok, true, "control: this browser's practice is Ana's on record");
  // Saved in tab A as Ana, not sent yet (its quiet period has not run out).
  tabA.take("A-unsent");
  assert.equal(tabA.win.VTSync.getStatus().pending, true, "control: tab A holds a take not yet sent");
  await tabB.signIn("bruno@example.test");
  await tabA.settle();
  const bruno = tabB.win.VTAccount.getSessionToken();
  assert.equal(tabA.win.VTAccount.getSessionToken(), bruno, "control: tab A followed Bruno");
  for (let i = 0; i < 2; i += 1) {
    await tabB.fire([0, 8000]);
    await tabA.fire([0, 8000]);
  }
  assert.equal(tabB.win.VTSync.getStatus().otherOwner, true, "control: Bruno is asked whose the practice is");
  assert.equal((await tabB.win.VTSync.useAccountOnly()).ok, true);
  for (let i = 0; i < 2; i += 1) {
    await tabB.fire([0, 8000]);
    await tabA.fire([0, 8000]);
  }
  const brunos = takes((await worker.progress(bruno)).doc);
  assert.ok(!brunos.some((n) => n.startsWith("A-")), `Bruno's account holds none of Ana's takes (${brunos.join(", ")})`);
});

test("storage full: a session kept in this tab's memory alone that the worker refuses signs the tab out (XT-3)", async () => {
  const worker = createWorker();
  const store = new Map();
  const QUOTA = 4000;
  const tab = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  await tab.settle();
  const used = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  store.set("filler", "x".repeat(QUOTA - used - 10));
  assert.equal((await tab.signIn("bruno@example.test")).ok, true, "control: the sign-in itself worked");
  assert.equal(store.has(tab.win.VTAccount.LS_KEY), false, "control: storage could not keep the session");
  // Bruno signs out everywhere on his phone: the worker no longer knows this session.
  const token = tab.win.VTAccount.getSessionToken();
  assert.equal((await worker.serve("POST", "/v1/auth/logout", { token, body: { everywhere: true } })).status, 200);
  const res = await tab.win.VTAccount.refresh();
  await tab.settle();
  assert.equal(res.ok, false, "control: the worker refused the session");
  assert.equal(tab.win.VTAccount.getState().signedIn, false, "the refused session is forgotten: the learner is asked to sign in again");
  assert.equal(tab.win.VTAccount.getSessionToken(), null);
});

test("signing out on a page without the licence script still drops the stored licence (XT-1)", async () => {
  // The key is js/license.js's own, read from it: if it moved, this account.js would be clearing the wrong one.
  const licenceWin = {};
  runInNewContext(readFileSync(new URL("../../js/license.js", import.meta.url), "utf8"), { window: licenceWin, localStorage: { getItem: () => null }, console });
  const KEY = licenceWin.VTLicense.LS_KEY;
  const worker = createWorker();
  const store = new Map();
  // admin.html and guide.html load js/account.js without js/license.js, as this tab does.
  const admin = createBrowser(worker, { store });
  assert.equal(admin.win.VTLicense, undefined, "control: no licence script on this page");
  await admin.signIn("ana@example.test");
  await admin.settle();
  store.set(KEY, JSON.stringify({ licenseId: "grant_ana", token: "header.payload.signature", storedAt: new Date().toISOString() }));
  await admin.win.VTAccount.signOut();
  assert.equal(store.has(KEY), false, "the last account's licence does not stay behind for whoever uses the browser next");
});
