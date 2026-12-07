/**
 * The browser is asked to keep the site's storage (navigator.storage.persist())
 * once the learner has something to keep: after the first saved take, never
 * on page load.
 *
 * Why (WHATWG Storage, web.dev "Persistent storage"): by default a site's
 * storage is "best effort" and the browser may evict it under storage pressure
 * or, in Safari, after seven days of use without a visit. Chrome grants
 * persist() silently on its own engagement heuristics; Firefox asks the
 * visitor in a prompt. Asked on load, the prompt comes before the visitor has
 * anything worth keeping (and before they know the site), which is the one
 * time web.dev says not to ask; never asked, practice can be evicted.
 *
 * Wrong behaviours rejected: 0 calls in js/ on main and on all 11 open PR
 * heads (gap 15); a call on load; a call on every save (Firefox would ask
 * again and again); a call when the storage is already persistent.
 *
 * The oracle is a spy on StorageManager.prototype.persist installed before any
 * page script runs, which records how many takes were already stored at the
 * moment of each call: "after the first saved take" is checked against
 * storage, not against the order of lines in the code.
 */
const { test, expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ persisted?: boolean, seedTake?: boolean, askedDaysAgo?: number, refused?: boolean }} [opts]
 */
async function boot(page, opts = {}) {
  await page.clock.install({ time: new Date("2026-12-07T10:00:00-05:00") });
  await page.addInitScript(
    ({ persisted, seedTake, askedDaysAgo, refused }) => {
      try {
        // The last request, as js/keep-progress.js stamps it, measured on the page's clock
        if (askedDaysAgo != null) localStorage.setItem("vt_persist_asked_v1", String(Date.now() - askedDaysAgo * 864e5));
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", "es");
        sessionStorage.setItem("vt_e2e", "1");
        sessionStorage.setItem("vt_rate_e2e", "1");
        if (seedTake && !sessionStorage.getItem("vt_seeded")) {
          sessionStorage.setItem("vt_seeded", "1");
          const at = "2026-12-05T15:00:00.000Z";
          localStorage.setItem(
            "vt_progress_v1",
            JSON.stringify({ "s4-lip-trills": { completedCount: 1, lastScore: null, lastAt: at, history: [{ id: "seed1", at, day: "2026-12-05", score: null, auto: true, durationSec: 60, metrics: {} }] } })
          );
        }
      } catch {
        /* ignore */
      }
      // The spy: every call, with the number of takes already stored at that moment
      window.__persist = { calls: [], asked: 0 };
      const SM = window.StorageManager;
      if (SM && SM.prototype.persist) {
        const storedTakes = () => {
          try {
            const all = window.VTStorage?.getProgress?.() || JSON.parse(localStorage.getItem("vt_progress_v1") || "{}");
            return Object.values(all).reduce((n, row) => n + ((row && row.history && row.history.length) || 0), 0);
          } catch {
            return -1;
          }
        };
        const real = SM.prototype.persist;
        SM.prototype.persist = function () {
          window.__persist.calls.push({ takes: storedTakes(), ready: document.readyState });
          return real.call(this);
        };
        const realPersisted = SM.prototype.persisted;
        SM.prototype.persisted = function () {
          window.__persist.asked++;
          return persisted ? Promise.resolve(true) : realPersisted.call(this);
        };
      }
      // Firefox remembers "Don't allow" as the persistent-storage permission, denied
      if (refused && navigator.permissions) {
        const query = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (d) => (d && d.name === "persistent-storage" ? Promise.resolve({ state: "denied" }) : query(d));
      }
      // A quiet microphone, as the browser would hand one over
      const AC = window.AudioContext || window.webkitAudioContext;
      const fakeGUM = async () => {
        let ctx = window.VTSharedAudioCtx;
        if (!ctx || ctx.state === "closed") {
          ctx = new AC();
          window.VTSharedAudioCtx = ctx;
        }
        const dest = ctx.createMediaStreamDestination();
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        g.gain.value = 0.00001;
        osc.connect(g);
        g.connect(dest);
        osc.start();
        return dest.stream;
      };
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = fakeGUM;
        if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = fakeGUM;
      }
    },
    { persisted: !!opts.persisted, seedTake: !!opts.seedTake, askedDaysAgo: opts.askedDaysAgo ?? null, refused: !!opts.refused }
  );
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage);
  await page.clock.runFor(500);
}

const spy = (page) => page.evaluate(() => window.__persist);
const takes = (page) =>
  page.evaluate(() => Object.values(window.VTStorage.getProgress() || {}).reduce((n, r) => n + (r?.history?.length || 0), 0));

/** Practise s4 for 40 s on the page's clock, stop, and rate it with one tap ("Normal"): the take is stored. */
async function practiseAndRate(page) {
  await page.evaluate(() => window.VTApp.openExercise("s4-lip-trills"));
  await page.clock.runFor(300);
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => !!window.VTApp.getState().practiceLive), { timeout: 10000 }).toBe(true);
  await page.clock.fastForward(38000);
  await page.clock.runFor(2000);
  await page.locator("#btn-practice-stop").click();
  await page.clock.runFor(500);
  await page.locator(".rate-btn").nth(1).click();
  await page.clock.runFor(500);
}

test("PS1 a first visit asks nothing on load, then asks once, right after the first take is stored", async ({ page }) => {
  await boot(page);
  await page.clock.runFor(5000);
  expect((await spy(page)).calls, "nothing stored yet: no request on load").toEqual([]);
  expect(await takes(page)).toBe(0);

  await practiseAndRate(page);
  expect(await takes(page), "precondition: the take was stored").toBe(1);
  await expect.poll(async () => (await spy(page)).calls.length, { message: "asked once the take was stored" }).toBe(1);
  const [call] = (await spy(page)).calls;
  expect(call.takes, "the request came after the take was in storage, not before").toBeGreaterThan(0);

  // A second take in the same visit does not ask again
  await practiseAndRate(page);
  expect(await takes(page), "precondition: the second take was stored").toBe(2);
  await page.clock.runFor(1000);
  expect((await spy(page)).calls.length, "one request per visit, not one per save").toBe(1);
});

test("PS2 a returning learner with saved practice: still no request on load", async ({ page }) => {
  await boot(page, { seedTake: true });
  expect(await takes(page), "precondition: a take is already stored").toBe(1);
  await page.clock.runFor(8000);
  expect((await spy(page)).calls).toEqual([]);
});

test("PS3 storage the browser already keeps (persisted() is true) is not asked for again", async ({ page }) => {
  await boot(page, { persisted: true });
  await practiseAndRate(page);
  expect(await takes(page)).toBe(1);
  await expect.poll(async () => (await spy(page)).asked, { message: "control: the page did check" }).toBeGreaterThan(0);
  expect((await spy(page)).calls).toEqual([]);
});

test("PS4 a kept recording is a first save too", async ({ page }) => {
  await boot(page);
  await page.clock.runFor(2000);
  expect((await spy(page)).calls).toEqual([]);
  // The take's Save button writes through this same call (js/app.js showPlayback)
  await page.evaluate(() =>
    window.VTStorage.saveRecording({ exerciseId: "s4-lip-trills", blob: new Blob([new Uint8Array(64)], { type: "audio/webm" }), label: "t" })
  );
  await page.clock.runFor(500);
  await expect.poll(async () => (await spy(page)).calls.length).toBe(1);
});

for (const [days, asks] of [
  [6, false],
  [8, true],
  // A stamp from the future (the device's clock was a year ahead when it was written): not a request made "now"
  [-365, true]
]) {
  test(`PS5 the last request was ${days} days ago: ${asks ? "asked again (not within the past week)" : "not asked again within the week"}`, async ({ page }) => {
    await boot(page, { askedDaysAgo: days });
    await practiseAndRate(page);
    expect(await takes(page), "precondition: the take was stored").toBe(1);
    if (asks) await expect.poll(async () => (await spy(page)).calls.length).toBe(1);
    else {
      await page.clock.runFor(1000);
      expect((await spy(page)).calls).toEqual([]);
    }
  });
}

test("PS6 a visitor who refused (the permission reads denied) is not asked again", async ({ page }) => {
  await boot(page, { refused: true });
  await practiseAndRate(page);
  expect(await takes(page)).toBe(1);
  expect(await page.evaluate(async () => (await navigator.permissions.query({ name: "persistent-storage" })).state), "control: the page reads denied").toBe("denied");
  await page.clock.runFor(1000);
  expect((await spy(page)).calls).toEqual([]);
});

test("PS7 saves that land in the same moment (two takes, then the recording): still one request", async ({ page }) => {
  await boot(page);
  await page.clock.runFor(1000);
  // Two takes in one task (a guided step and the timer's take can be stored together), then the take's audio: the
  // first request is still waiting on the browser when the second save arrives, so the week's stamp is not yet written
  await page.evaluate(() => {
    window.VTStorage.saveExerciseResult("s4-lip-trills", { score: 6, metrics: {}, notes: "", durationSec: 60 });
    window.VTStorage.saveExerciseResult("s1-breath-hiss", { score: null, auto: true, metrics: {}, notes: "", durationSec: 30 });
    return window.VTStorage.saveRecording({ exerciseId: "s4-lip-trills", blob: new Blob([new Uint8Array(64)], { type: "audio/webm" }), label: "t" });
  });
  await page.clock.runFor(1000);
  await expect.poll(async () => (await spy(page)).calls.length, { message: "control: it did ask" }).toBeGreaterThan(0);
  await page.clock.runFor(1000);
  expect((await spy(page)).calls.length).toBe(1);
});
