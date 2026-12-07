/**
 * The reminder and a plan still settling (red team round 4 of PR #66, RT4-W-2). Weekly use: a Pro learner on the
 * account's trial set 6:00 p. m. and 9:00 p. m. on Monday and comes back on Thursday at 9:05 p. m., both times passed.
 * The 72-hour licence ran out that morning; the trial has four days left. On load the licence is not valid until the
 * worker renews it, one round trip, and Inicio is drawn in that window.
 *
 * The wrong behaviours modelled: the way in drawn under the plan of that moment ("Recordatorio: 6:00 p. m.") and
 * never drawn again when Pro came back, while the dialog lists both times; a tell given then that covered 6:00 p. m.
 * alone, so the card came back for 9:00 p. m. on the next visit to Inicio after the learner dismissed it, and a
 * second browser notice came with it. Right: one reminder for the evening, and both times named.
 *
 * The account and the licence come from the real worker (qa/admin/local-worker.mjs, in-memory SQLite) at a fake host
 * with a network's delay. On Thursday the renewal (`/v1/me`, `/v1/license`) is held until Inicio has been drawn, so the
 * window is the same on every run: left to the delay, a slow page drew Inicio after the renewal and saw nothing. The
 * page's clock is Playwright's, run while waiting. Its mutants are in the learner set of qa/mutate.mjs (QA-97).
 */
const path = require("path");
const { pathToFileURL } = require("url");
const { test, expect } = require("@playwright/test");
const { patchBillingConfig } = require("./helpers/billing");

// The fake worker host is refused by the page's Content Security Policy, which tests/csp.spec.js tests against the
// real host; bypassed here, as in tests/redteam-accounts-profiles.spec.js, so the plan's path is under test.
test.use({ timezoneId: "America/Lima", locale: "es-US", bypassCSP: true, serviceWorkers: "block" });

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const API = "https://entitlements.test";
/** Monday 2 November 2026, 9:00 a.m. in Lima; Thursday 5 November, 9:05 p.m. */
const MONDAY = Date.parse("2026-11-02T14:00:00Z");
const THURSDAY_EVENING = Date.parse("2026-11-06T02:05:00Z");
const clock = { T: Math.floor(MONDAY / 1000) };

/** A fresh worker on an in-memory database, on the test's clock. */
async function startWorker() {
  const { createLocalWorker } = await import(pathToFileURL(path.join(__dirname, "..", "qa", "admin", "local-worker.mjs")).href);
  return createLocalWorker({ origin: BASE, admins: "admin@example.com", now: () => clock.T });
}

/**
 * The page talks to the local worker, each answer after `delayMs` (a real round trip is never instant). While
 * `gate.held` is a promise, the answers that renew the licence wait on it.
 */
async function wire(page, worker, gate, delayMs = 250) {
  await patchBillingConfig(page, { verification: { apiBaseUrl: API, publicKeyJwk: worker.publicKeyJwk, required: true } });
  await page.route("https://accounts.google.com/**", (r) => r.abort("failed"));
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const json = (status, body) =>
      route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": BASE }, body: JSON.stringify(body) });
    await new Promise((r) => setTimeout(r, delayMs));
    if (gate.held && /^\/v1\/(me|license)$/.test(url.pathname)) await gate.held;
    if (url.pathname === "/v1/auth/methods") return json(200, { ok: true, email: true, google: false, trialDays: 7 });
    if (url.pathname === "/v1/auth/email/start") return json(200, { ok: true, sent: true, expiresInSeconds: 900 });
    if (url.pathname === "/v1/auth/email/verify") {
      const s = await worker.signIn(req.postDataJSON().email, { displayName: "Ana" });
      const me = await worker.call("GET", "/v1/me", { token: s.token });
      return json(200, { ...me.body, sessionToken: s.token, expiresAt: s.expiresAt });
    }
    const body = ["GET", "HEAD"].includes(req.method()) ? undefined : req.postDataBuffer() || undefined;
    const res = await worker.fetch(new Request(`http://worker.local${url.pathname}${url.search}`, { method: req.method(), headers: { ...req.headers(), origin: BASE }, body }));
    const headers = {};
    res.headers.forEach((v, k) => (headers[k] = v));
    return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
  });
}

/** Run the page's clock until `fn` holds in the page: the worker answers in real time, the page's timers on its clock. */
async function until(page, fn, message) {
  await expect
    .poll(
      async () => {
        await page.clock.runFor(250);
        return page.evaluate(fn);
      },
      { message, timeout: 30000 }
    )
    .toBe(true);
}

/**
 * A page of the context at the test's clock, with a browser notice that counts: granted, or, with `asks`, asked for
 * when the learner ticks the box, the prompt open until the test answers it (`window.__answer("granted")`).
 */
async function open(context, worker, gate = {}, asks = false) {
  const page = await context.newPage();
  await page.clock.install({ time: new Date(clock.T * 1000) });
  await page.addInitScript((asks) => {
    if (!localStorage.getItem("vt_days_v1")) {
      // A learner of some days already (the three before Monday), so Inicio has its week card and its way in.
      const day = { sec: 240, n: 2, ex: ["s4-lip-trills"] };
      const days = { "2026-10-30": day, "2026-10-31": day, "2026-11-01": day };
      localStorage.setItem("vt_days_v1", JSON.stringify({ v: 1, days, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true }));
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
    }
    sessionStorage.setItem("vt_e2e", "1");
    window.__notifs = [];
    const N = function (title) {
      window.__notifs.push(String(title));
      return { close() {} };
    };
    let perm = asks ? "default" : "granted";
    Object.defineProperty(N, "permission", { get: () => perm });
    N.requestPermission = () =>
      new Promise((resolve) => {
        if (!asks) return resolve(perm);
        window.__answer = (a) => {
          perm = a;
          resolve(a);
        };
      });
    window.Notification = N;
  }, asks);
  await wire(page, worker, gate);
  await page.goto(BASE + "/index.html", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTReminders && !!window.VTBilling);
  return page;
}

/** Monday: sign up by e-mail code, start the account's trial, set 6:00 p. m. and 9:00 p. m., the notice as asked. */
async function monday(context, worker, notice) {
  const page = await open(context, worker);
  await page.evaluate(() => window.VTApp.openAccount());
  await until(page, () => !!document.querySelector("#account-email")?.checkVisibility(), "the account panel asks for an e-mail");
  await page.locator("#account-email").fill("ana@example.com");
  await page.locator("#account-email-submit").click();
  await until(page, () => !!document.querySelector("#account-code")?.checkVisibility(), "the code is asked for");
  await page.locator("#account-code").fill("123456");
  await page.locator("#account-code-submit").click();
  await until(page, () => !!document.querySelector("#btn-account-trial")?.checkVisibility(), "control: a new account is offered its trial");
  await page.locator("#btn-account-trial").click();
  await until(page, () => VTBilling.isPro(), "control: the trial is Pro");
  await page.evaluate(() => window.VTApp.closeAccount());
  await page.locator('[data-view="home"]').first().click();
  await page.locator("#btn-reminder").click();
  for (const [id, t] of [["#rem-time-1", "18:00"], ["#rem-time-2", "21:00"]]) {
    await page.fill(id, t);
    await page.locator(id).dispatchEvent("change");
  }
  if (notice) await page.click("#chk-browser-notify");
  await expect.poll(() => page.evaluate(() => VTReminders.getConfig())).toMatchObject({ times: ["18:00", "21:00"], browserNotify: notice });
  await page.click("#reminder-done");
  await expect(page.locator("#btn-reminder-label"), "control: on Monday both times are named").toHaveText(/6:00.*9:00/);
  await page.close();
}

/**
 * Thursday 9:05 p.m.: Inicio drawn while the worker renews the licence, then the renewal let through, after
 * `whileHeld` if one is given. Returns the page once the plan is Pro again, and what Inicio said before.
 */
async function thursday(context, worker, { asks = false, whileHeld = null } = {}) {
  clock.T = Math.floor(THURSDAY_EVENING / 1000);
  let release;
  const gate = { held: new Promise((r) => (release = r)) };
  const page = await open(context, worker, gate, asks);
  await expect(page.locator("#remind-due"), "control: a reminder is due as Inicio is drawn").toBeVisible();
  const drawn = await page.evaluate(() => ({ pro: VTBilling.isPro(), state: VTLicense.getStatus().state }));
  expect(drawn.pro, `control: drawn while the licence is not valid yet (${drawn.state})`).toBe(false);
  if (whileHeld) await whileHeld(page);
  gate.held = null;
  release();
  await until(page, () => VTBilling.isPro(), "control: the trial is Pro again once the licence is renewed");
  expect(await page.evaluate(() => VTLicense.getStatus().state), "control: renewed by the worker").toBe("ok");
  return page;
}

/** The reminder card dismissed, then Plan, then Inicio again. */
async function dismissAndReturn(page) {
  await page.locator("#rd-dismiss").click();
  await page.locator('[data-view="plan"]').first().click();
  await expect(page.locator("#view-plan")).toBeVisible();
  await page.locator('[data-view="home"]').first().click();
  await expect(page.locator("#view-home"), "control: back on Inicio, drawn again").toBeVisible();
}

const shown = (page) => page.evaluate(() => !document.getElementById("remind-due").hidden);

test.describe("weekly use: the reminder while the plan settles (red team round 4, RT4-W-2)", () => {
  test("back after the licence ran out, at 9:05 p.m.: the way in names both times, and the card comes once", async ({ context }) => {
    test.setTimeout(120000);
    clock.T = Math.floor(MONDAY / 1000);
    const worker = await startWorker();
    await monday(context, worker, false);
    const page = await thursday(context, worker);
    await expect(page.locator("#btn-reminder-label"), "both times named once the plan is known").toHaveText(/6:00.*9:00/);
    expect(await shown(page), "control: a reminder is due").toBe(true);
    expect((await page.evaluate(() => VTReminders.getConfig())).toldMins, "one tell for the evening's two times").toEqual([1080, 1260]);
    await dismissAndReturn(page);
    expect(await shown(page), "the dismissed card does not come back for 9:00 p.m.").toBe(false);
  });

  test("back after the licence ran out, at 9:05 p.m., with browser notices: one notice", async ({ context }) => {
    test.setTimeout(120000);
    clock.T = Math.floor(MONDAY / 1000);
    const worker = await startWorker();
    await monday(context, worker, true);
    const page = await thursday(context, worker);
    const notices = () => page.evaluate(() => window.__notifs.length);
    expect(await notices(), "control: the reminder came as a browser notice").toBe(1);
    await dismissAndReturn(page);
    expect(await notices(), "one notice for the evening, not one per time").toBe(1);
  });

  // The review of red team round 4 (RV4-REM-1): the plan coming back redraws Inicio's reminder, the dialog with it.
  // The notice box ticked while the renewal was out was unticked by that redraw while the browser asked, and read
  // back after the answer: the learner allowed notices, the box showed unticked, and none came. The answer decides.
  for (const answer of ["granted", "denied"]) {
    const on = answer === "granted";
    test(`the notice ticked while the renewal is out, the browser's answer after it lands: ${on ? "allowed, it is on" : "refused (control), it is off"}`, async ({ context }) => {
      test.setTimeout(120000);
      clock.T = Math.floor(MONDAY / 1000);
      const worker = await startWorker();
      await monday(context, worker, false);
      const whileHeld = async (page) => {
        await page.locator("#btn-reminder").click();
        await expect(page.locator("#rem-time-2"), "control: opened under the plan read while the renewal is out").toBeHidden();
        await page.locator("#chk-browser-notify").click();
        await until(page, () => typeof window.__answer === "function", "control: the browser asks, the renewal still out");
      };
      const page = await thursday(context, worker, { asks: true, whileHeld });
      await expect(page.locator("#rem-time-2"), "control: the plan came back while the browser asked, and the dialog was drawn for it").toBeVisible();
      await page.evaluate((a) => window.__answer(a), answer);
      await expect.poll(() => page.evaluate(() => VTReminders.getConfig().browserNotify), on ? "saved on" : "control: saved off").toBe(on);
      await expect(page.locator("#chk-browser-notify"), on ? "the box shows it on" : "control: the box shows it off").toBeChecked({ checked: on });
      await page.locator("#reminder-done").click();
      await page.locator("#btn-reminder").click();
      await expect(page.locator("#chk-browser-notify"), "opened again, the box shows what was saved").toBeChecked({ checked: on });
    });
  }
});
