/**
 * A learner on an iPhone or iPad, with no account, who has saved practice is
 * told that Safari deletes this site's data after seven days of use without a
 * visit, and is offered a way to keep it.
 *
 * The rule (WebKit, "Full Third-Party Cookie Blocking and More", 2020, and
 * "Updates to Storage Policy", 2023): after seven days of Safari use without
 * an interaction on the site, WebKit deletes all of its script-writable
 * storage, which is where this site keeps every take (localStorage) and every
 * recording (IndexedDB). A web app opened from the Home Screen keeps its own
 * count and is not expected to lose its data; an origin whose storage is in
 * persistent mode is excluded from eviction.
 *
 * Wrong behaviour rejected (gap 15): nothing told the learner, so an iPhone
 * learner who stopped for a week came back to an empty studio.
 *
 * Runs in two projects. In WebKit with an iPhone (project mobile-safari) the
 * notice must show; in desktop Chromium (project chromium) the same learner
 * must not see it, since the rule is WebKit's. The expected outcome comes from
 * the project, not from the page's own detection. Negative controls: an
 * account, a Home Screen launch, storage already persistent, and nothing saved.
 */
const { test, expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/** True for the projects that run WebKit on an iPhone: the ones the rule applies to. */
const onIphone = (testInfo) => testInfo.project.name === "mobile-safari";

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: string, signedIn?: boolean, standalone?: boolean, persisted?: boolean }} [opts]
 */
async function boot(page, opts = {}) {
  await page.addInitScript(
    ({ lang, signedIn, standalone, persisted }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        sessionStorage.setItem("vt_e2e", "1");
        if (signedIn) {
          localStorage.setItem("vt_account_session_v1", JSON.stringify({ token: "test-session", expiresAt: Math.floor(Date.now() / 1000) + 86400 }));
        }
      } catch {
        /* ignore */
      }
      if (standalone) Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      if (persisted && window.StorageManager) {
        window.StorageManager.prototype.persisted = () => Promise.resolve(true);
      }
    },
    { lang: opts.lang || "es", signedIn: !!opts.signedIn, standalone: !!opts.standalone, persisted: !!opts.persisted }
  );
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage);
}

/** Keep one recording through the app's own storage, then come back to the site. */
async function saveRecordingAndReturn(page) {
  await page.evaluate(() =>
    window.VTStorage.saveRecording({ exerciseId: "s4-lip-trills", blob: new Blob([new Uint8Array(256)], { type: "audio/mp4" }), label: "take" })
  );
  expect(await page.evaluate(async () => (await window.VTStorage.listRecordings()).length), "precondition: a recording is saved").toBe(1);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTStorage);
  await expect(page.locator("#view-home")).toHaveClass(/active/);
}

const notice = (page) => page.locator("#keep-progress");

test("KP1 no account and a saved recording: the backup notice shows on an iPhone, and not on desktop Chrome", async ({ page }, testInfo) => {
  await boot(page);
  await saveRecordingAndReturn(page);
  if (onIphone(testInfo)) {
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText("7 días");
    await expect(notice(page)).toContainText(/Safari/);
    // The ways to keep it, each a real control
    await expect(page.locator("#btn-keep-account")).toBeVisible();
    await expect(page.locator("#btn-keep-home")).toBeVisible();
    await expect(page.locator("#btn-keep-later")).toBeVisible();
  } else {
    // Control: the home view drew, and still no notice
    await expect(page.locator("#start-panel")).toBeVisible();
    await expect(notice(page)).toBeHidden();
  }
});

test("KP2 the account button opens the sign-in; Home Screen opens its steps; Not now keeps it away after a reload", async ({ page }, testInfo) => {
  test.slow();
  await boot(page);
  await saveRecordingAndReturn(page);
  if (!onIphone(testInfo)) {
    await expect(notice(page)).toBeHidden();
    return;
  }
  await expect(notice(page)).toBeVisible();
  await page.locator("#btn-keep-home").click();
  await expect(page.locator("#btn-keep-home")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#keep-progress-home")).toBeVisible();
  await expect(page.locator("#keep-progress-home")).toContainText(/Compartir/);
  await page.locator("#btn-keep-account").click();
  await expect(page.locator("#account-modal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#account-modal")).toBeHidden();
  await page.locator("#btn-keep-later").click();
  await expect(notice(page)).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp);
  await expect(page.locator("#start-panel")).toBeVisible();
  await expect(notice(page)).toBeHidden();
});

test("KP3 English says the same rule in English", async ({ page }, testInfo) => {
  await boot(page, { lang: "en" });
  await saveRecordingAndReturn(page);
  if (onIphone(testInfo)) {
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText("7 days");
    await expect(notice(page)).not.toContainText("días");
  } else {
    await expect(notice(page)).toBeHidden();
  }
});

for (const [name, opts] of [
  ["signed in to an account", { signedIn: true }],
  ["opened from the Home Screen", { standalone: true }],
  ["storage already persistent", { persisted: true }]
]) {
  test(`KP4 ${name}: no notice, even on an iPhone with a saved recording`, async ({ page }) => {
    await boot(page, opts);
    await saveRecordingAndReturn(page);
    await expect(page.locator("#start-panel")).toBeVisible();
    // Give the asynchronous checks (the recordings list, persisted()) time to settle before reading "hidden"
    await page.waitForTimeout(600);
    await expect(notice(page)).toBeHidden();
  });
}

test("KP5 nothing saved yet: no notice on a first visit", async ({ page }) => {
  await boot(page);
  await expect(page.locator("#start-panel")).toBeVisible();
  await page.waitForTimeout(600);
  await expect(notice(page)).toBeHidden();
});

test("KP6 a rated take (no recording) counts as saved practice too", async ({ page }, testInfo) => {
  await boot(page);
  await page.evaluate(() => window.VTStorage.saveExerciseResult("s4-lip-trills", { score: 6, metrics: {}, notes: "", durationSec: 60 }));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp);
  if (onIphone(testInfo)) await expect(notice(page)).toBeVisible();
  else {
    await expect(page.locator("#start-panel")).toBeVisible();
    await expect(notice(page)).toBeHidden();
  }
});
