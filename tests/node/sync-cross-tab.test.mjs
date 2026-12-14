// Two tabs of one browser share the stored session and the practice record, and each holds the session in
// memory (QA-76). The state-machine inventory of 2026-11-26 found a tab that never followed a sign-in made in
// another: Ana's tab went on as Ana over the record the browser now kept for Bruno, and her closing write
// sent his practice to her account (and the next sync hers to his). These run the real storage, account and
// sync modules against the real worker router, two tabs over one storage, as tests/node/sync-env.mjs builds.
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createWorker, createBrowser, takes } from "./sync-env.mjs";

const { mintLicense } = createRequire(import.meta.url)("../helpers/billing.js");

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

/*
 * Red-team round 3 (QA-91). A tab that followed a sign-out went on with a purchase claim it had started under the
 * session that left, and stored the licence for whoever signed in next (RT3-XT-1). A sign-out on a page without
 * js/billing.js left the purchase still waiting for its licence, for the app's next load to claim signed out
 * (RT3-XT-2). And a tab that followed the next sign-in sent the last account's unsent take into the newcomer's
 * account when nobody's practice was on record (RT3-XT-3), at the follow and, once that was held, at the tab's next
 * sync of any kind (CR-XT3-1).
 */
const LICENCE_ID = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";

/** Wait, a real millisecond at a time, until `cond()` holds; fails after `ms`. */
async function until(cond, ms, what) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 1));
  }
}

/**
 * A worker whose /v1/claim answers 202 (the payment's webhook has not landed) until `shop.landed`, then the licence
 * bought; every other route is the real one. `served` lists the claim answers, in order.
 */
async function shop() {
  const worker = createWorker();
  const lic = await mintLicense({ origin: "https://site.test", provider: "creem" });
  // `linkDown`: every /v1/me/link meets a worker that does not answer it (503), as a link lost on the way does.
  const shop = { landed: false, served: [], linkDown: false };
  const serve = async (method, path, o) => {
    if (path === "/v1/me/link" && shop.linkDown) return { status: 503, data: { ok: false, reason: "unavailable" } };
    if (path !== "/v1/claim") return worker.serve(method, path, o);
    shop.served.push(shop.landed ? 200 : 202);
    return shop.landed
      ? { status: 200, data: { ok: true, token: lic.token, licenseId: LICENCE_ID } }
      : { status: 202, data: { ok: false, reason: "pending" } };
  };
  return Object.assign(shop, { worker: { ...worker, serve }, lic });
}

/**
 * Tabs A and B of one browser, Ana signed in in B when `ana`. Tab A is the app (js/license.js and js/billing.js
 * loaded), back from the checkout before its webhook: the purchase waits for its licence, and tab A claims it as a
 * load does and is told to ask again (202). It asks again when the test fires its 1.5 s retry. Tab B is the app too,
 * or the admin page (`admin`), which loads neither script.
 */
async function claimWaiting(ana, { admin = false } = {}) {
  const s = await shop();
  const store = new Map();
  const app = { store, storageEvents: true, licence: s.lic.publicKeyJwk, billing: true };
  const A = createBrowser(s.worker, app);
  const B = createBrowser(s.worker, admin ? { store, storageEvents: true } : app);
  if (ana) await B.signIn("ana@example.test");
  await A.settle();
  await B.settle();
  assert.equal(!!A.win.VTAccount.getSessionToken(), ana, "control: tab A holds the session B holds");
  A.localStorage.setItem(BILLING_KEY, purchase("pending"));
  const claiming = A.win.VTBilling.resumePendingClaim();
  await A.settle();
  assert.deepEqual(s.served, [202], "control: the claim waits for the webhook");
  return Object.assign(s, { store, A, B, claiming });
}

/** The status of billing's purchase record in `store`, or null when there is none. */
const purchaseIn = (store) => JSON.parse(store.get(BILLING_KEY) || "null")?.status || null;

/** The webhook lands, and tab A's claim asks again: its answer is the licence. */
async function webhookLands(s) {
  s.landed = true;
  await s.A.fire([1500]);
  await s.B.settle();
  assert.deepEqual(s.served, [202, 200], "control: tab A's claim was answered with the licence bought");
  return s.claiming;
}

for (const admin of [false, true]) {
  test(`Salir in another tab${admin ? ", the admin page," : ""} stops this tab's purchase claim: its late answer is neither kept nor stored for whoever signs in next (RT3-XT-1)`, async () => {
    // Heard as billing's record of the purchase going, which the sign-out drops (forgetPendingClaim, or
    // forgetWaitingPurchase where billing is not loaded), not as the session leaving (QA-94).
    const s = await claimWaiting(true, { admin });
    await s.B.win.VTAccount.signOut();
    await s.A.settle();
    assert.equal(s.A.win.VTAccount.getSessionToken(), null, "control: tab A followed the sign-out");
    assert.equal(purchaseIn(s.store), null, "control: the sign-out dropped the purchase waiting for its licence");
    const res = await webhookLands(s);
    assert.equal(res.ok, false, "the claim reports no licence, so billing records no purchase");
    assert.equal(purchaseIn(s.store), null, "nor writes one back");
    assert.equal(s.store.has("vt_license_v1"), false, "no licence is stored on the signed-out browser");
    assert.equal(s.A.win.VTLicense.getClaims(), null, "and tab A is not Pro");
    if (!admin) assert.equal(s.B.win.VTLicense.getClaims(), null, "nor is tab B");
  });
}

test("control: a session the worker refused, heard in another tab first, stops no claim: this tab's goes on and the purchase lands (VG-88, QA-94)", async () => {
  // Wrong (QA-91 as first merged): every sign-out a tab followed stopped its claim, a refused session's too. A
  // refused session is not a sign-out (VG-88): the buyer is still at the screen, and the claim is how the purchase
  // reaches them; the tab that heard the refusal first drops nothing, and neither does this one.
  const s = await claimWaiting(true);
  const token = s.B.win.VTAccount.getSessionToken();
  // Signed out everywhere from another device: the worker no longer knows Ana's session, and tab B asks first.
  await s.worker.serve("POST", "/v1/auth/logout", { token, body: { everywhere: true } });
  assert.equal((await s.B.win.VTAccount.refresh()).ok, false, "control: the worker refused Ana's session");
  await s.A.settle();
  assert.equal(s.A.win.VTAccount.getSessionToken(), null, "control: tab A followed the refusal");
  assert.equal(purchaseIn(s.store), "pending", "control: the purchase still waits for its licence");
  const res = await webhookLands(s);
  assert.equal(res.ok, true, "the claim goes on and brings the purchase");
  assert.equal(JSON.parse(s.store.get("vt_license_v1") || "null")?.licenseId, LICENCE_ID, "its licence is stored");
  assert.equal(purchaseIn(s.store), "active", "and billing records the purchase");
});

test("control: a purchase claim answered while the session stands keeps and stores the licence", async () => {
  const s = await claimWaiting(true);
  const res = await webhookLands(s);
  assert.equal(res.ok, true);
  assert.equal(JSON.parse(s.store.get("vt_license_v1") || "null")?.licenseId, LICENCE_ID);
  assert.equal(s.A.win.VTLicense.getClaims()?.provider, "creem");
  // Tab B takes it up from storage once its signature check, which runs off the event loop, has ended.
  await until(() => s.B.win.VTLicense.getClaims()?.provider === "creem", 2000, "tab B to take up the licence tab A stored");
});

test("a guest's purchase claim goes on when the tab follows a sign-in: the licence lands, for the account to link (RT3-XT-1)", async () => {
  const s = await claimWaiting(false);
  await s.B.signIn("ana@example.test");
  await s.A.settle();
  assert.equal(s.A.win.VTAccount.getSessionToken(), s.B.win.VTAccount.getSessionToken(), "control: tab A followed the sign-in");
  const res = await webhookLands(s);
  assert.equal(res.ok, true, "the purchase made signed out still lands");
  assert.equal(JSON.parse(s.store.get("vt_license_v1") || "null")?.licenseId, LICENCE_ID);
});

/**
 * The app's next load on this browser, as index.html loads it (js/license.js, then js/billing.js), over `store`; it
 * claims a purchase still waiting for its licence at once. `asked` lists the paths it sent. Timers never fire: a
 * claim told to ask again stops there.
 */
function appLoads(store) {
  const asked = [];
  const localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const page = { getItem: () => null, setItem() {}, removeItem() {} };
  const location = { href: "https://site.test/", origin: "https://site.test", pathname: "/", search: "", hash: "" };
  const navigator = { language: "es-US", languages: ["es-US"] };
  const win = {
    VT_BILLING_CONFIG: { verification: { apiBaseUrl: "https://entitlements.test", publicKeyJwk: { kty: "EC", crv: "P-256", x: "x", y: "y" }, required: true } },
    crypto: globalThis.crypto, addEventListener() {}, location, navigator, history: { replaceState() {} }, localStorage, sessionStorage: page,
    document: { documentElement: { lang: "es" } }
  };
  win.window = win;
  const fetch = async (url) => {
    asked.push(new URL(url).pathname);
    return new Response(JSON.stringify({ ok: false, reason: "pending" }), { status: 202, headers: { "content-type": "application/json" } });
  };
  const ctx = {
    window: win, document: win.document, localStorage, sessionStorage: page, location, navigator, history: win.history, fetch, Response, URL,
    URLSearchParams, TextEncoder, TextDecoder, atob, btoa, console, crypto: globalThis.crypto, Intl, setTimeout: () => 0, clearTimeout() {}
  };
  for (const f of ["license.js", "billing.js"]) runInNewContext(readFileSync(new URL(`../../js/${f}`, import.meta.url), "utf8"), ctx, { filename: f });
  return { asked, billing: win.VTBilling };
}

/** The purchase record billing keeps for a checkout still waiting for its licence, under billing's own key, read from it. */
const BILLING_KEY = appLoads(new Map()).billing.LS_KEY;
const purchase = (status) => JSON.stringify({ status, plan: "pro_monthly", provider: "creem", source: "checkout_return", activatedAt: new Date().toISOString(), sessionId: "ch_rt3" });

/** admin.html: js/account.js with neither js/license.js nor js/billing.js. Ana is signed in, and a purchase record is stored. */
async function adminWith(status) {
  const store = new Map();
  const admin = createBrowser(createWorker(), { store });
  assert.deepEqual([admin.win.VTLicense, admin.win.VTBilling], [undefined, undefined], "control: neither script on this page");
  await admin.signIn("ana@example.test");
  await admin.settle();
  store.set(BILLING_KEY, purchase(status));
  return { store, admin };
}

for (const salir of [true, false]) {
  test(
    salir
      ? "Salir on a page without the billing script drops a purchase still waiting for its licence: the app's next load claims nothing (RT3-XT-2)"
      : "control: with no Salir, the app's next load claims the purchase still waiting for its licence",
    async () => {
      // Back from the checkout, the webhook later than the return page's claims: the purchase still waits.
      const { store, admin } = await adminWith("pending");
      if (salir) await admin.win.VTAccount.signOut();
      const app = appLoads(store);
      if (salir) {
        assert.deepEqual(app.asked, [], "the next load, signed out, does not claim the last account's purchase");
        assert.equal(store.has(BILLING_KEY), false, "the record is gone, as billing's own sign-out drops it");
      } else {
        assert.deepEqual(app.asked, ["/v1/claim"], "the next load claims it");
      }
    }
  );
}

test("Salir without the billing script drops what billing's own sign-out drops, status by status (RT3-XT-2)", async () => {
  // Written out by hand: a record still waiting for its licence goes; one of a purchase claimed, or superseded, stays.
  const expected = { pending: false, unclaimed: false, active: true, superseded: true };
  for (const [status, kept] of Object.entries(expected)) {
    // index.html: billing.js's forgetPendingClaim, which its sign-out calls (js/account.js dropPendingClaim).
    const store = new Map();
    const app = appLoads(store);
    store.set(BILLING_KEY, purchase(status));
    app.billing.forgetPendingClaim();
    assert.equal(store.has(BILLING_KEY), kept, `control: billing's own sign-out, a ${status} record`);
    const { store: adminStore, admin } = await adminWith(status);
    await admin.win.VTAccount.signOut();
    assert.equal(adminStore.has(BILLING_KEY), kept, `the admin page's sign-out, a ${status} record`);
  }
});

const OWNER = "vt_sync_owner_v1";

/**
 * Tabs A and B; tab A has a second profile. Ana signs in in B, and tab A follows. With `synced`, B's first sync
 * runs and puts Ana on record as the owner of this browser's practice; without, nobody is on record (her sign-in
 * was made on admin.html, where sync does not run, or her first syncs failed). With `holdMe`, tab A's first ask of
 * whose the session is (/v1/me) is held unanswered: `me.release()` lets it through.
 */
async function anaFollowed(synced, holdMe = false) {
  const worker = createWorker();
  const store = new Map();
  const A = createBrowser(worker, { store, storageEvents: true });
  const B = createBrowser(worker, { store, storageEvents: true });
  await A.settle();
  const p2 = A.win.VTStorage.createProfile("Hija", { maxSlots: 3 }).id;
  A.win.VTStorage.setActiveProfile("default");
  const me = holdMe ? A.gate((e) => e.method === "GET" && e.path === "/v1/me") : null;
  await B.signIn("ana@example.test");
  if (synced) await B.fire([0]);
  await A.settle();
  assert.equal(A.win.VTAccount.getSessionToken(), B.win.VTAccount.getSessionToken(), "control: tab A followed Ana's sign-in");
  assert.equal(store.has(OWNER), synced, "control: whether anyone's practice is on record");
  return { worker, store, A, B, p2, me, ana: B.win.VTAccount.getSessionToken() };
}

/** A take in tab A's second profile, then back to the first. */
function takeInSecond(t, p2, marker) {
  t.win.VTStorage.setActiveProfile(p2);
  t.take(marker);
  t.win.VTStorage.setActiveProfile("default");
}

/** Ana signs out in tab B, and tab A follows; tab A's quiet period then runs out signed out, sending nothing. */
async function anaLeaves({ A, B }) {
  await B.win.VTAccount.signOut();
  await B.settle();
  await A.settle();
  assert.equal(A.win.VTAccount.getSessionToken(), null, "control: tab A followed the sign-out");
  await A.fire([0, 8000]);
}

/** `email` signs in in tab B; tab A follows, and both tabs' timers run out twice. */
async function signsInAndSettles({ A, B }, email) {
  await B.signIn(email);
  await B.settle();
  await A.settle();
  for (let i = 0; i < 2; i += 1) {
    await B.fire([0, 8000]);
    await A.fire([0, 8000]);
  }
  return B.win.VTAccount.getSessionToken();
}

test("a tab that follows the next sign-in sends the last account's unsent take nowhere, with nobody's practice on record (RT3-XT-3)", async () => {
  const s = await anaFollowed(false);
  // As Ana, in tab A, in the second profile; she signs out in tab B within the quiet period, before it is sent.
  takeInSecond(s.A, s.p2, "ana-p2-unsent");
  await anaLeaves(s);
  const bruno = await signsInAndSettles(s, "bruno@example.test");
  assert.ok(s.A.log.some((e) => e.token === bruno), "control: tab A followed Bruno's sign-in and asked the worker as him");
  assert.deepEqual(takes((await s.worker.progress(bruno, s.p2)).doc), [], "Bruno's account holds none of Ana's take");
  assert.ok(takes(s.A.win.VTStorage.readSyncBag(s.p2)).includes("ana-p2-unsent"), "control: the take is still on this browser");
});

/**
 * Tab A syncs on its own after the follow, with no new change of its own: as js/app.js catchUpAccount does when
 * the tab is shown again (VTSync.schedule(0)); then Bruno makes a take there, whose quiet period runs out.
 */
async function laterSyncs({ A }) {
  A.win.VTSync.schedule(0);
  await A.fire([0]);
  A.take("bruno-own");
  await A.fire([8000]);
}

test("nor does any later sync of that tab, shown again or after a take of the newcomer's: he is asked whose the practice is, and Ana gets her take back when she signs in again (CR-XT3-1)", async () => {
  const s = await anaFollowed(false);
  takeInSecond(s.A, s.p2, "ana-p2-unsent");
  await anaLeaves(s);
  const bruno = await signsInAndSettles(s, "bruno@example.test");
  await laterSyncs(s);
  assert.ok(s.A.log.some((e) => e.method === "GET" && e.path === "/v1/me" && e.token === bruno), "control: tab A asked whose the new session is");
  assert.deepEqual(takes((await s.worker.progress(bruno, s.p2)).doc), [], "Bruno's account holds none of Ana's take");
  assert.equal(s.A.win.VTSync.getStatus().otherOwner, true, "tab A asks Bruno whose this browser's practice is");
  // He keeps his account's alone: what was here goes aside, his own take since he signed in goes up.
  assert.equal((await s.A.win.VTSync.useAccountOnly()).ok, true, "control: Bruno's answer is taken");
  await s.A.settle();
  assert.deepEqual(takes((await s.worker.progress(bruno, s.p2)).doc), [], "nor after he answers");
  assert.deepEqual(takes((await s.worker.progress(bruno)).doc), ["bruno-own"], "control: his own take reaches his account");
  await s.B.win.VTAccount.signOut();
  await s.B.settle();
  await s.A.settle();
  const ana = await signsInAndSettles(s, "ana@example.test");
  assert.equal((await s.B.win.VTSync.useAccountOnly()).ok, true, "control: Ana keeps her account's alone");
  // What she left here comes back, and goes up after the quiet period.
  await s.B.fire([0, 8000]);
  assert.deepEqual(takes((await s.worker.progress(ana, s.p2)).doc), ["ana-p2-unsent"], "Ana's take reaches her own account");
});

test("a take made before the tab knows whose the session is goes on record as that account's all the same (CR-XT3-1)", async () => {
  const s = await anaFollowed(false, true);
  await s.me.held;
  assert.equal(s.A.win.VTAccount.getState().account, null, "control: tab A does not know whose the session is yet");
  takeInSecond(s.A, s.p2, "ana-p2-unknown");
  s.me.release();
  await s.A.settle();
  await anaLeaves(s);
  const bruno = await signsInAndSettles(s, "bruno@example.test");
  await laterSyncs(s);
  assert.deepEqual(takes((await s.worker.progress(bruno, s.p2)).doc), [], "Bruno's account holds none of Ana's take");
  assert.equal(s.A.win.VTSync.getStatus().otherOwner, true, "tab A asks Bruno whose this browser's practice is");
});

test("control: a take the newcomer makes while he is asked leaves the last account on record: the question stands, and her practice stays out of his account (CR-XT3-1)", async () => {
  const s = await anaFollowed(true);
  takeInSecond(s.A, s.p2, "ana-p2-sent");
  await s.A.fire([8000]);
  assert.deepEqual(takes((await s.worker.progress(s.ana, s.p2)).doc), ["ana-p2-sent"], "control: Ana's take went up from tab A");
  await anaLeaves(s);
  const bruno = await signsInAndSettles(s, "bruno@example.test");
  assert.equal(s.A.win.VTSync.getStatus().otherOwner, true, "control: Bruno is asked whose the practice is");
  await laterSyncs(s);
  assert.equal(s.A.win.VTSync.getStatus().otherOwner, true, "the question stands after his take");
  assert.deepEqual(takes((await s.worker.progress(bruno, s.p2)).doc), [], "Bruno's account holds none of Ana's practice");
});

test("control: what was saved signed out after the last account's take went up reaches that account when it signs in again (XT-4, RT3-XT-3)", async () => {
  const s = await anaFollowed(true);
  takeInSecond(s.A, s.p2, "ana-p2-sent");
  await s.A.fire([8000]);
  assert.deepEqual(takes((await s.worker.progress(s.ana, s.p2)).doc), ["ana-p2-sent"], "control: Ana's take went up from tab A");
  await anaLeaves(s);
  takeInSecond(s.A, s.p2, "p2-signed-out");
  // Its quiet period runs out signed out: what sends it is the follow of the next sign-in alone (XT-4).
  await s.A.fire([8000]);
  assert.equal(s.A.win.VTSync.getStatus().pending, true, "control: the take saved signed out is still waiting");
  const ana = await signsInAndSettles(s, "ana@example.test");
  assert.deepEqual(takes((await s.worker.progress(ana, s.p2)).doc), ["ana-p2-sent", "p2-signed-out"], "what was saved signed out reaches the account that signs in");
});

/*
 * Red-team round 4 (QA-95, RT4-XT-1). A refused session (401: signed out everywhere, expired, disabled) is not a
 * sign-out (VG-88). Back from a checkout that no account was bound to (a pasted payment link, or apiCheckout off),
 * the claim can land before the worker refuses the session the browser still holds; billing then drops the checkout
 * id, and the link written before the account answered names only the lapsed session, so the licence is the only
 * copy of the purchase here. forget() deleted it on the refusal, on every page (QA-88's forgetLicence on admin.html
 * and guide.html): the buyer saw "Pago verificado", lost Pro, and her next sign-in had nothing to link. A sign-out
 * (Salir) still drops every licence, and a refusal still drops one minted for the account.
 */

/** The id of the licence stored in `store`, or null. */
const licenceIn = (store) => JSON.parse(store.get("vt_license_v1") || "null")?.licenseId || null;

/** The worker refuses Ana's session (signed out everywhere from another device), and tab `t` meets it by `ask`. */
async function refusedIn(s, t, ask) {
  const token = t.win.VTAccount.getSessionToken();
  await s.worker.serve("POST", "/v1/auth/logout", { token, body: { everywhere: true } });
  const res = ask === "press" ? await t.win.VTAccount.openBillingPortal() : await t.win.VTAccount.refresh();
  assert.equal(res.ok, false, "control: the worker refused Ana's session");
  await s.A.settle();
  await s.B.settle();
  assert.deepEqual([s.A.win.VTAccount.getSessionToken(), s.B.win.VTAccount.getSessionToken()], [null, null], "control: both tabs are signed out");
}

for (const [where, ask] of [["app", "refresh"], ["admin", "refresh"], ["app", "press"]]) {
  test(`a session refused on the ${where} page (${ask}) after the purchase's claim landed keeps its licence, and the buyer's next sign-in asks to link it (RT4-XT-1)`, async () => {
    const s = await claimWaiting(true, { admin: where === "admin" });
    // Since PR #69 a licence that lands after the account has answered is linked at once. Here that link does not get
    // through (the worker does not answer it), as on the return page no link goes at all when the claim lands before
    // /v1/me answers 401: either way the licence is the purchase's only copy in this browser when the refusal comes.
    s.linkDown = true;
    assert.equal((await webhookLands(s)).ok, true, "control: the claim landed first");
    assert.equal(licenceIn(s.store), LICENCE_ID, "control: its licence is stored");
    assert.ok(s.A.log.some((e) => e.path === "/v1/me/link" && e.body?.licenseId === LICENCE_ID), "control: tab A tried to link the licence that landed");
    await refusedIn(s, s.B, ask);
    // Wrong (1888096): forget() removed it, VTLicense.clear() on the app and by key on the admin page.
    assert.equal(licenceIn(s.store), LICENCE_ID, "a refused session keeps the licence no account brought");
    s.linkDown = false;
    await until(() => s.A.win.VTLicense.getClaims()?.provider === "creem", 2000, "tab A to be Pro on it, signed out");
    // Ana signs in again in the app: her account names no licence, so the one held here is linked to it by id.
    const mark = s.A.log.length;
    await s.A.signIn("ana@example.test");
    await s.A.settle();
    const ana = s.A.win.VTAccount.getSessionToken();
    const asked = s.A.log.slice(mark).filter((e) => e.path === "/v1/me/link").map((e) => ({ token: e.token, body: e.body }));
    assert.deepEqual(asked, [{ token: ana, body: { licenseId: LICENCE_ID } }], "her sign-in asks the worker to link the purchase to her account");
  });
}

for (const where of ["app", "admin"]) {
  test(`control: Salir on the ${where} page after the purchase's claim landed drops its licence, in every tab (XT-1, QA-88)`, async () => {
    const s = await claimWaiting(true, { admin: where === "admin" });
    await webhookLands(s);
    assert.equal(licenceIn(s.store), LICENCE_ID, "control: its licence is stored");
    await s.B.win.VTAccount.signOut();
    await s.A.settle();
    assert.equal(licenceIn(s.store), null, "a sign-out leaves no licence for whoever uses the browser next");
    assert.equal(s.A.win.VTLicense.getClaims(), null, "and tab A is not Pro");
  });

  test(`control: a session refused on the ${where} page drops a licence minted for the account (the account's answer is its truth)`, async () => {
    const s = await claimWaiting(true, { admin: where === "admin" });
    const accountId = s.B.win.VTAccount.getState().account?.id;
    assert.ok(accountId, "control: the account is known");
    // The same paid purchase, as /v1/me mints it once it is the account's: it carries accountId.
    const token = await s.lic.sign({ ...s.lic.claims, provider: "creem", accountId, source: "paid" });
    s.A.localStorage.setItem("vt_license_v1", JSON.stringify({ licenseId: LICENCE_ID, token, storedAt: new Date().toISOString() }));
    await s.A.win.VTLicense.reload();
    assert.equal(s.A.win.VTLicense.getClaims()?.accountId, accountId, "control: tab A is Pro on the account's licence");
    await refusedIn(s, s.B, "refresh");
    assert.equal(licenceIn(s.store), null, "the account's licence goes with its session");
    assert.equal(s.A.win.VTLicense.getClaims(), null, "and tab A is not Pro");
  });
}

/*
 * Red-team round 4 (QA-95, RT4-W-1). Every tab follows the licence another tab stores (QA-85), but the account's
 * own answer (its entitlement, whether its trial is used) was followed only when the session changed. A trial
 * started in tab A made tab B Pro under a panel that still read Ana's answer from before: "Plan gratis", and the
 * used trial offered again; after the trial ended, tab B's panel still named it. Tab B now follows the plan tab A
 * stores (vt_account_plan_v1), in memory, without asking for the account again.
 */

/** The fields of an entitlement the panel and the header read. */
const planOf = (ent) => (ent ? { pro: ent.pro, plan: ent.plan, status: ent.status, source: ent.source, periodEnd: ent.periodEnd } : null);

/** The requests tab `t` sent to `path` since `mark` (an index in its log). */
const askedSince = (t, mark, path) => t.log.slice(mark).filter((e) => e.path === path).length;

/** Ana's trial, ended now: the worker's grant for it runs out a second ago. */
async function trialEnds(worker, accountId) {
  await worker.env.DB.prepare("UPDATE grants SET ends_at = ?1 WHERE account_id = ?2").bind(Math.floor(Date.now() / 1000) - 1, accountId).run();
}

test("a trial started in another tab is the plan this tab's account reads, and its trial is used (RT4-W-1)", async () => {
  const worker = createWorker();
  const store = new Map();
  const A = createBrowser(worker, { store, storageEvents: true });
  const B = createBrowser(worker, { store, storageEvents: true });
  await A.signIn("ana@example.test");
  await A.settle();
  await B.settle();
  const before = B.win.VTAccount.getState();
  assert.deepEqual([before.account?.email, before.account?.trialUsed, before.entitlement?.pro], ["ana@example.test", false, false], "control: tab B knows Ana, free, her trial unused");
  const mark = B.log.length;
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana starts her trial in tab A");
  await A.settle();
  await B.settle();
  const a = A.win.VTAccount.getState();
  const b = B.win.VTAccount.getState();
  assert.equal(a.entitlement.source, "trial", "control: tab A holds the trial");
  // Wrong (1888096): tab B kept { pro: false, status: "free" } and trialUsed false, so its panel said "Plan gratis"
  // and offered the trial the worker refuses (409) under a header that said Pro.
  assert.deepEqual(planOf(b.entitlement), planOf(a.entitlement), "tab B's account reads the plan tab A's does");
  assert.deepEqual(planOf(b.lastPlan), planOf(a.entitlement), "and remembers it as the header's reading");
  assert.equal(b.account.trialUsed, true, "the trial is used: no surface of tab B offers it again");
  assert.equal(askedSince(B, mark, "/v1/me"), 0, "followed in memory: tab B did not ask for the account again (XT-2)");
});

test("the trial ending, heard from the tab that asked the worker: this tab's account reads free, the trial still used (RT4-W-1)", async () => {
  const worker = createWorker();
  const store = new Map();
  const A = createBrowser(worker, { store, storageEvents: true });
  await A.signIn("ana@example.test");
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana's trial runs");
  await A.settle();
  // Tab B is opened during the trial: its own /v1/me says so.
  const B = createBrowser(worker, { store, storageEvents: true });
  await B.settle();
  assert.equal(B.win.VTAccount.getState().entitlement?.source, "trial", "control: tab B read the trial from the worker");
  await trialEnds(worker, A.win.VTAccount.getState().account.id);
  const mark = B.log.length;
  assert.equal((await A.win.VTAccount.refresh()).ok, true, "control: tab A asks again (a reload) after the trial ended");
  await A.settle();
  await B.settle();
  assert.equal(A.win.VTAccount.getState().entitlement.pro, false, "control: tab A reads free");
  // Wrong (1888096, and main): tab B's panel said "Prueba Pro · termina el …" the day after it ended.
  const b = B.win.VTAccount.getState();
  assert.deepEqual(planOf(b.entitlement), { pro: false, plan: null, status: "free", source: null, periodEnd: null }, "tab B's account reads nothing held");
  assert.equal(b.lastPlan, null, "nor remembers the trial for the header");
  assert.equal(b.account.trialUsed, true, "control: and its trial stays used");
  assert.equal(askedSince(B, mark, "/v1/me"), 0, "without asking for the account again");
});

test("control: a plan stored for the session storage holds is not this tab's when its own session could not be stored (RT4-W-1)", async () => {
  const worker = createWorker();
  const store = new Map();
  const QUOTA = 6000;
  const A = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  const B = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  await A.signIn("ana@example.test");
  await A.settle();
  await B.settle();
  // Storage is full: Bruno's sign-in in tab B lives in that tab's memory alone; storage still holds Ana's session.
  const used = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  store.set("filler", "x".repeat(QUOTA - used - "filler".length + 1));
  assert.equal((await B.signIn("bruno@example.test")).ok, true, "control: Bruno signed in in tab B");
  await B.settle();
  assert.notEqual(JSON.parse(store.get(B.win.VTAccount.LS_KEY)).token, B.win.VTAccount.getSessionToken(), "control: storage could not keep Bruno's session");
  store.delete("filler");
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana starts her trial in tab A, and it is stored");
  await A.settle();
  await B.settle();
  assert.equal(JSON.parse(store.get("vt_account_plan_v1") || "null")?.source, "trial", "control: tab A stored Ana's plan");
  const b = B.win.VTAccount.getState();
  assert.equal(b.account.email, "bruno@example.test");
  assert.deepEqual([b.entitlement.pro, b.lastPlan, b.account.trialUsed], [false, null, false], "Bruno's panel does not take Ana's trial");
});

test("a tab whose own session storage could not keep leaves the plan stored for the session storage holds (RT4-W-1)", async () => {
  const worker = createWorker();
  const store = new Map();
  const QUOTA = 6000;
  const A = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  const B = createBrowser(worker, { store, quota: QUOTA, storageEvents: true });
  await A.signIn("ana@example.test");
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana starts her trial in tab A");
  await A.settle();
  await B.settle();
  assert.equal(JSON.parse(store.get("vt_account_plan_v1") || "null")?.source, "trial", "control: Ana's trial is the plan stored");
  // Storage is full: Bruno's sign-in in tab B lives in that tab's memory alone; storage still holds Ana's session.
  const used = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  store.set("filler", "x".repeat(QUOTA - used - "filler".length + 1));
  assert.equal((await B.signIn("bruno@example.test")).ok, true, "control: Bruno signed in in tab B");
  await A.settle();
  await B.settle();
  assert.notEqual(JSON.parse(store.get(B.win.VTAccount.LS_KEY)).token, B.win.VTAccount.getSessionToken(), "control: storage could not keep Bruno's session");
  assert.deepEqual([B.win.VTAccount.getState().entitlement?.pro, B.win.VTAccount.getState().lastPlan], [false, null], "control: tab B reads Bruno's own answer, free");
  // Wrong (1888096): Bruno's answer removed the plan record (a removal needs no room), the record of Ana's session;
  // with the plan followed, Ana's open tab then read "Plan gratis" under a header on her trial.
  assert.equal(JSON.parse(store.get("vt_account_plan_v1") || "null")?.source, "trial", "the plan stored stays Ana's");
  const a = A.win.VTAccount.getState();
  assert.deepEqual([a.entitlement?.source, a.lastPlan?.source], ["trial", "trial"], "and Ana's tab still reads her trial");
});

/*
 * Review of round 4 (QA-95, RV4-XT-1). The plan tab B follows reached sync.js as a bare account change, which it reads as
 * an answer this tab had from the worker: tab B ran a sync round of its own at the moment tab A, which started the
 * trial, ran its own, and the two collided (a 409, retried) and wrote the same revision twice, the collision a
 * followed session already keeps out of the other tabs. A followed plan is marked, and sync leaves it to tab A.
 */

/** The sync requests tab `t` sent since `mark` (an index in its log). */
const syncsSince = (t, mark) => t.log.slice(mark).filter((e) => e.path.includes("/progress")).length;

/** Run the tabs' sync timers (one asked for now, and the quiet period) until none is pending. */
async function syncsRun(tabs) {
  const pending = () => tabs.some((t) => [...t.timers.values()].some((x) => x.ms === 0 || x.ms === 8000));
  for (let round = 0; pending(); round += 1) {
    if (round > 10) throw new Error("the tabs' sync timers do not run out: a sync that keeps asking for another");
    for (const t of tabs) await t.fire([0, 8000]);
  }
}

/** Ana signed in in tab A, and tab B opened after, signed in as she is (a page loaded with her session), both synced. */
async function anaInTwoTabs() {
  const worker = createWorker();
  const store = new Map();
  const A = createBrowser(worker, { store, storageEvents: true });
  await A.signIn("ana@example.test");
  await A.settle();
  const B = createBrowser(worker, { store, storageEvents: true });
  await B.settle();
  await syncsRun([A, B]);
  assert.ok(syncsSince(B, 0) > 0, "control: tab B, loaded with Ana's session, synced as a page loaded now does");
  return { A, B };
}

test("a plan followed from another tab sets off no sync round in this tab: the tab that had it from the worker syncs (QA-95, RV4-XT-1)", async () => {
  const { A, B } = await anaInTwoTabs();
  const marks = [A.log.length, B.log.length];
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana starts her trial in tab A");
  await A.settle();
  await B.settle();
  await syncsRun([A, B]);
  assert.equal(B.win.VTAccount.getState().entitlement?.source, "trial", "control: tab B followed the trial tab A stored");
  assert.ok(syncsSince(A, marks[0]) > 0, "control: tab A, whose answer it was, syncs");
  // Wrong (97bcc53): tab B ran a GET and a PUT of its own at the same moment as tab A's.
  assert.equal(syncsSince(B, marks[1]), 0, "tab B sends no sync of its own");
  assert.deepEqual([A, B].map((t) => t.win.VTSync.getStatus().lastError || null), [null, null], "and neither tab reports a failed save");
});

test("control: an answer tab B has from the worker itself still sets off its own sync round (QA-95, RV4-XT-1)", async () => {
  const { A, B } = await anaInTwoTabs();
  assert.equal((await A.win.VTAccount.startTrial()).ok, true, "control: Ana starts her trial in tab A");
  await A.settle();
  await B.settle();
  await syncsRun([A, B]);
  const mark = B.log.length;
  assert.equal((await B.win.VTAccount.refresh()).ok, true, "tab B asks the worker itself (the panel opened, a reload)");
  await B.settle();
  await syncsRun([A, B]);
  assert.ok(syncsSince(B, mark) > 0, "an answer of tab B's own is followed by a sync round of its own");
});
