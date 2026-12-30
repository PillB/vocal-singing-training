/**
 * The move to the app's own domain (js/origin-move.js, move.html, docs/55): practice saved at the old address
 * reaches the new one through the bridge popup, and nothing else does.
 *
 * Two real origins of the one test server: the old address is 127.0.0.1 and the new one localhost, two sites
 * as the browser counts them, so each has its own storage, as pillb.github.io and arialto.com will. Both run the
 * shipped pages: the old one move.html, the new one the app with its "bring my practice" notice. Only the
 * addresses are the test's (window.VT_MOVE_CONFIG).
 *
 * Oracle: what the new origin's own storage holds afterwards, read back through VTStorage, and what the old
 * origin still holds. Wrong behaviour each test turns red on is named in its title (qa/mutate.mjs, MV1–MV9).
 */
const { test, expect } = require("@playwright/test");
const { routeAccounts } = require("./helpers/keep-progress");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const OLD = new URL(BASE).origin;
const NEW = OLD.replace("127.0.0.1", "localhost");
const SECRETS = ["DUMMY-SESSION-TOKEN", "DUMMY-LICENCE-TOKEN", "DUMMY-STAFF-SESSION", "DUMMY-CID-123456", "DUMMY-CHECKOUT"];

/** A browser where both addresses run the bridge's real code; `newOrigin` is where the old page may send. */
async function browserWith(browser, { newOrigin = NEW, oldOrigin = OLD } = {}) {
  const context = await browser.newContext();
  await context.addInitScript(({ OLD, newOrigin, oldOrigin }) => {
    window.VT_MOVE_CONFIG = { oldOrigin, newOrigin, bridgeUrl: `${OLD}/move.html` };
    if (location.origin !== OLD) {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        sessionStorage.setItem("vt_e2e", "1");
      } catch {
        /* ignore */
      }
    }
  }, { OLD, newOrigin, oldOrigin });
  return context;
}

/** Practice in two profiles, settings and every credential, written at the old address the way the app writes them. */
async function seedOld(context) {
  const page = await context.newPage();
  await page.goto(`${OLD}/move.html`);
  const ids = await page.evaluate(() => {
    const S = window.VTStorage;
    const a = S.saveExerciseResult("lip-trill", { score: 72, metrics: {}, notes: "", durationSec: 30 });
    const made = S.createProfile("Rosa María", { maxSlots: 3 });
    S.setActiveProfile(made.id);
    const b = S.saveExerciseResult("humming", { score: 64, metrics: {}, notes: "", durationSec: 20 });
    S.setActiveProfile("default");
    localStorage.setItem("vt_lang", "en");
    localStorage.setItem("vt_mic_sens", "9");
    localStorage.setItem("vt_analytics_optout_v1", "1");
    localStorage.setItem("vt_account_session_v1", JSON.stringify({ token: "DUMMY-SESSION-TOKEN", expiresAt: 4102444800 }));
    localStorage.setItem("vt_license_v1", JSON.stringify({ token: "DUMMY-LICENCE-TOKEN", licenseId: "lic_x" }));
    localStorage.setItem("vt_account_plan_v1", JSON.stringify({ pro: true, plan: "pro_monthly" }));
    localStorage.setItem("vt_billing_v1", JSON.stringify({ status: "pending", sessionId: "DUMMY-CHECKOUT" }));
    localStorage.setItem("vt_ab_v1", JSON.stringify({ cid: "DUMMY-CID-123456", arms: {} }));
    sessionStorage.setItem("vt_auth_session_v1", JSON.stringify({ user: "DUMMY-STAFF-SESSION" }));
    return { main: a.id, rosa: made.id, rosaTake: b.id };
  });
  return { page, ids };
}

/** The app at the new address, with every message it receives recorded as text. */
async function openNew(context, query = "?from=old") {
  const page = await context.newPage();
  await routeAccounts(page, false);
  await page.addInitScript(() => {
    // Kept in this tab's sessionStorage, so the record outlives the reload that follows a kept move
    const KEY = "__test_msgs";
    window.__msgs = JSON.parse(sessionStorage.getItem(KEY) || "[]");
    window.addEventListener("message", (e) => {
      window.__msgs.push({ origin: e.origin, text: JSON.stringify(e.data) });
      sessionStorage.setItem(KEY, JSON.stringify(window.__msgs));
    });
    // `window.__full = true`: this origin's storage refuses the practice from then on, as a full quota does
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (window.__full && this === localStorage && /^vt_(profiles|progress|days|settings)/.test(k)) throw new DOMException("full", "QuotaExceededError");
      return setItem.call(this, k, v);
    };
  });
  await page.goto(`${NEW}/${query}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage && !!window.VTMove);
  return page;
}

/** Tap "Traer mi práctica" and wait for the notice's answer. */
async function bring(context, page) {
  await expect(page.locator("#move-offer")).toBeVisible();
  const [popup] = await Promise.all([context.waitForEvent("page"), page.locator("#btn-move-bring").click()]);
  return popup;
}

async function newState(page) {
  return page.evaluate(() => {
    const S = window.VTStorage;
    const ls = {};
    for (let i = 0; i < localStorage.length; i++) ls[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
    const takes = [];
    S.getProfiles().list.forEach((p) =>
      Object.values(S.readSyncBag(p.id).progress || {}).forEach((r) => (r.history || []).forEach((h) => takes.push(`${p.id}:${h.id}`)))
    );
    return { ls, takes, profiles: S.getProfiles().list.map((p) => ({ id: p.id, name: p.name })), msgs: window.__msgs };
  });
}

const oldLeft = (page) =>
  page.evaluate(() => ({
    session: localStorage.getItem("vt_account_session_v1"),
    licence: localStorage.getItem("vt_license_v1"),
    billing: localStorage.getItem("vt_billing_v1"),
    moved: localStorage.getItem("vt_moved_v1"),
    progress: localStorage.getItem("vt_progress_v1")
  }));

test("MV1 every profile's practice, its names and the chosen settings arrive at the new address, and the popup closes", async ({ browser }) => {
  const context = await browserWith(browser);
  const { ids } = await seedOld(context);
  const page = await openNew(context);
  const popup = await bring(context, page);
  await expect(page.locator("#move-offer-status")).toContainText(/Listo|Done/, { timeout: 15000 });
  const st = await newState(page);
  expect(st.takes).toContain(`default:${ids.main}`);
  expect(st.takes).toContain(`${ids.rosa}:${ids.rosaTake}`);
  expect(st.profiles).toContainEqual({ id: ids.rosa, name: "Rosa María" });
  // This browser had no practice here: the learner's settings replace the defaults the app wrote on arrival
  expect(st.ls.vt_mic_sens).toBe("9");
  // An opt-out left behind would start counting somebody who said no
  expect(st.ls.vt_analytics_optout_v1).toBe("1");
  await expect.poll(() => popup.isClosed(), { timeout: 5000 }).toBe(true);
  // Kept and remembered: the notice is not offered again on the next visit
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTMove);
  await expect(page.locator("#move-offer")).toBeHidden();
  await context.close();
});

test("MV2 no credential, checkout or browser id travels, and the old address drops its credentials only once the move is kept", async ({ browser }) => {
  const context = await browserWith(browser);
  const { page: oldPage } = await seedOld(context);
  const page = await openNew(context);
  await bring(context, page);
  await expect(page.locator("#move-offer-status")).toContainText(/Listo|Done/, { timeout: 15000 });
  const st = await newState(page);
  // Precondition: the payload did arrive, so "no secret in it" is not vacuous
  expect(st.msgs.filter((m) => m.origin === OLD && m.text.includes('"vt-move"')).length).toBeGreaterThan(0);
  for (const m of st.msgs) for (const s of SECRETS) expect(m.text, `a message carried ${s}`).not.toContain(s);
  for (const s of SECRETS) expect(JSON.stringify(st.ls), `the new address stored ${s}`).not.toContain(s);
  await oldPage.reload();
  const left = await oldLeft(oldPage);
  expect([left.session, left.licence, left.billing]).toEqual([null, null, null]);
  expect(left.moved).toContain(NEW);
  // The practice itself stays at the old address
  expect(left.progress).not.toBeNull();
  await context.close();
});

test("MV3 the bridge opened directly signs nobody out and only points to the new address", async ({ browser }) => {
  const context = await browserWith(browser);
  const { page } = await seedOld(context);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-move", "visit");
  const left = await oldLeft(page);
  expect(left.session).toContain("DUMMY-SESSION-TOKEN");
  expect(left.licence).toContain("DUMMY-LICENCE-TOKEN");
  expect(left.moved).toBeNull();
  await expect(page.locator(".move-visit[lang=es] a[data-move-go]")).toHaveAttribute("href", `${NEW}/?from=old`);
  await context.close();
});

test("MV4 practice already at the new address survives the move, and a second move adds nothing (a merge, never a copy)", async ({ browser }) => {
  const context = await browserWith(browser);
  const { ids } = await seedOld(context);
  const page = await openNew(context);
  const here = await page.evaluate(() => window.VTStorage.saveExerciseResult("siren", { score: 80, metrics: {}, notes: "", durationSec: 5 }).id);
  await bring(context, page);
  await expect(page.locator("#move-offer-status")).toContainText(/Listo|Done/, { timeout: 15000 });
  const once = await newState(page);
  expect(once.takes).toContain(`default:${here}`);
  expect(once.takes).toContain(`default:${ids.main}`);
  const again = await page.evaluate(() => window.VTMove.request());
  expect(again.ok, JSON.stringify(again)).toBe(true);
  expect((await newState(page)).takes.sort()).toEqual(once.takes.sort());
  await context.close();
});

test("MV5 the practice is refused when it comes from an address the new site does not name as the old one", async ({ browser }) => {
  // The same real bridge and payload; only the new site's idea of the old address differs
  const context = await browserWith(browser, { oldOrigin: "http://127.0.0.1:9" });
  await seedOld(context);
  const page = await openNew(context);
  const result = await page.evaluate(() => window.VTMove.request({ timeoutMs: 4000 }));
  expect(result.ok).toBe(false);
  const st = await newState(page);
  // Precondition: the bridge's message did reach this window, and was ignored
  expect(st.msgs.filter((m) => m.origin === OLD && m.text.includes('"vt-move"')).length).toBeGreaterThan(0);
  expect(st.takes).toEqual([]);
  await context.close();
});

test("MV6 the bridge sends only to the configured new address: an opener elsewhere receives nothing", async ({ browser }) => {
  const context = await browserWith(browser, { newOrigin: "http://localhost:9" });
  await seedOld(context);
  const page = await openNew(context);
  const result = await page.evaluate(() => window.VTMove.request({ timeoutMs: 4000 }));
  expect(result.ok).toBe(false);
  const st = await newState(page);
  expect(st.msgs.filter((m) => m.text.includes('"vt-move"'))).toEqual([]);
  expect(st.takes).toEqual([]);
  await context.close();
});

test("MV7 the notice shows at the new address to a browser from the old one or with no practice, never at the old address", async ({ browser }) => {
  const context = await browserWith(browser);
  const page = await openNew(context, "");
  await expect(page.locator("#move-offer")).toBeVisible();
  // Nothing says this browser was ever at the old address: the question and its buttons, and no claim that practice is there
  await expect(page.locator("#move-offer .keep-progress-why")).toBeHidden();
  await expect(page.locator("#btn-move-bring")).toBeVisible();
  await page.evaluate(() => window.VTStorage.saveExerciseResult("siren", { score: 80, metrics: {}, notes: "", durationSec: 5 }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTMove);
  await expect(page.locator("#move-offer")).toBeHidden();
  // With practice, it still shows to a browser that came from the old address
  await page.goto(`${NEW}/?from=old`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTMove);
  await expect(page.locator("#move-offer")).toBeVisible();
  await expect(page.locator("#move-offer .keep-progress-why")).toBeVisible();
  // Not now keeps it away
  await page.locator("#btn-move-later").click();
  await expect(page.locator("#move-offer")).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTMove);
  await expect(page.locator("#move-offer")).toBeHidden();
  // The old address never offers it
  const old = await context.newPage();
  await routeAccounts(old, false);
  await old.goto(`${OLD}/?from=old`, { waitUntil: "domcontentloaded" });
  await old.waitForFunction(() => !!window.VTMove && !!window.VTApp);
  await expect(old.locator("#start-panel")).toBeVisible();
  await expect(old.locator("#move-offer")).toBeHidden();
  await context.close();
});

test("MV8 after a kept move the running app reads what came: the microphone setting and language apply without a manual reload, and the result shows once", async ({ browser }) => {
  const context = await browserWith(browser);
  await seedOld(context);
  const page = await openNew(context);
  // Precondition: before the move this browser runs on the defaults, so the check below is not vacuous
  await expect(page.locator("#mic-sensitivity")).not.toHaveValue("9");
  await bring(context, page);
  await expect(page.locator("#move-offer-status")).toContainText(/Done/, { timeout: 15000 });
  // The setting the open app had already applied is the learner's own now, and so is the language
  await expect(page.locator("#mic-sensitivity")).toHaveValue("9");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#btn-move-bring")).toBeHidden();
  // Shown once: the next load neither repeats the result nor offers the move again
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTMove);
  await expect(page.locator("#move-offer")).toBeHidden();
  await context.close();
});

test("MV9 a move this browser cannot store is not kept: the learner is told why, and the old address keeps its sign-in", async ({ browser }) => {
  const context = await browserWith(browser);
  const { page: oldPage } = await seedOld(context);
  const page = await openNew(context);
  await page.evaluate(() => (window.__full = true));
  await bring(context, page);
  await expect(page.locator("#move-offer-status")).toContainText(/almacenamiento|storage/, { timeout: 15000 });
  // Precondition: the practice did arrive, so what follows is the refusal to keep it, not a move that never came
  const st = await newState(page);
  expect(st.msgs.filter((m) => m.origin === OLD && m.text.includes('"vt-move"')).length).toBeGreaterThan(0);
  expect(st.ls.vt_moved_v1).toBeUndefined();
  await expect(page.locator("#btn-move-bring")).toBeVisible();
  await oldPage.reload();
  const left = await oldLeft(oldPage);
  expect(left.session).toContain("DUMMY-SESSION-TOKEN");
  expect(left.licence).toContain("DUMMY-LICENCE-TOKEN");
  expect(left.moved).toBeNull();
  await context.close();
});
