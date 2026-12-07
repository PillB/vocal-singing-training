/**
 * Who sees the Safari backup notice, by the browser's user agent, in Chromium.
 *
 * tests/keep-progress.spec.js checks the notice in real WebKit on an iPhone
 * (project mobile-safari) and its absence in desktop Chromium. This file asks
 * the same page with other browsers' user agents, so every branch of the
 * choice is judged, and so the mutation set "firstrun" (qa/mutate.mjs), which
 * runs Chromium only, can judge it too.
 *
 * The rule's scope (WebKit, "Full Third-Party Cookie Blocking and More"): seven
 * days of Safari use without a visit. Safari on an iPhone, an iPad (also when
 * it asks for desktop sites and sends a Mac's agent) and a Mac: the notice.
 * Chrome on an iPhone, a browser inside Instagram, Chrome on Windows: no notice,
 * since WebKit documents the rule for Safari only and the steps it gives are
 * Safari's. A Mac is told about the Dock (Safari 17: File > Add to Dock), not the
 * Home Screen.
 *
 * Negative controls with Safari's iPhone agent: signed in, opened from the Home
 * Screen, storage already kept, nothing saved, and "Not now" within 30 days.
 */
const { test, expect } = require("@playwright/test");
const { boot, saveRecordingAndReturn, notice } = require("./helpers/keep-progress");

const AGENTS = {
  "Safari on an iPhone": {
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    shows: "ios"
  },
  "Safari on an iPad asking for desktop sites": {
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    touchPoints: 5,
    shows: "ios"
  },
  "Safari on a Mac": {
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
    shows: "mac"
  },
  "Chrome on an iPhone": {
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    shows: null
  },
  "Instagram's browser on an iPhone": {
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,3; iOS 18_1; es_PE; es; scale=3.00; 1290x2796; 653526540)",
    shows: null
  },
  "Chrome on Windows": {
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    shows: null
  }
};

const IPHONE = AGENTS["Safari on an iPhone"];

/** A page in a context that sends `agent`'s user agent. */
async function pageAs(browser, agent) {
  const context = await browser.newContext({ userAgent: agent.ua, viewport: { width: 390, height: 844 } });
  return { context, page: await context.newPage() };
}

for (const [name, agent] of Object.entries(AGENTS)) {
  test(`${name}, no account, a saved recording: ${agent.shows ? `the notice, with the ${agent.shows === "mac" ? "Dock" : "Home Screen"} steps` : "no notice"}`, async ({ browser }) => {
    const { context, page } = await pageAs(browser, agent);
    try {
      await boot(page, { touchPoints: agent.touchPoints });
      await saveRecordingAndReturn(page);
      await expect(page.locator("#start-panel")).toBeVisible();
      if (!agent.shows) {
        await page.waitForTimeout(600);
        await expect(notice(page)).toBeHidden();
        return;
      }
      await expect(notice(page)).toBeVisible();
      await expect(notice(page)).toContainText("7 días");
      await page.locator("#btn-keep-home").click();
      const steps = page.locator("#keep-progress-home");
      await expect(steps).toBeVisible();
      if (agent.shows === "mac") {
        await expect(page.locator("#btn-keep-home")).toHaveAccessibleName("Añadir al Dock");
        await expect(steps).toContainText("Archivo → Añadir al Dock", { useInnerText: true });
        await expect(steps, "what is drawn, not the other platform's hidden steps").not.toContainText("Compartir", { useInnerText: true });
      } else {
        await expect(page.locator("#btn-keep-home")).toHaveAccessibleName("Añadir a la pantalla de inicio");
        await expect(steps).toContainText("Compartir", { useInnerText: true });
        await expect(steps, "what is drawn, not the other platform's hidden steps").not.toContainText("Dock", { useInnerText: true });
      }
    } finally {
      await context.close();
    }
  });
}

for (const [name, opts] of [
  ["signed in to an account", { signedIn: true }],
  ["opened from the Home Screen", { standalone: true }],
  ["'Not now' pressed 29 days ago", { laterAt: Date.now() - 29 * 864e5 }]
]) {
  test(`Safari on an iPhone, ${name}: no notice`, async ({ browser }) => {
    const { context, page } = await pageAs(browser, IPHONE);
    try {
      await boot(page, opts);
      await saveRecordingAndReturn(page);
      await expect(page.locator("#start-panel")).toBeVisible();
      if (opts.signedIn) {
        await expect.poll(() => page.evaluate(() => window.VTAccount.getState().signedIn), { message: "control: the session held" }).toBe(true);
      }
      await page.waitForTimeout(600);
      await expect(notice(page)).toBeHidden();
    } finally {
      await context.close();
    }
  });
}

test("Safari on an iPhone, storage already kept: still warned (persistent mode is not documented against the 7-day rule)", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page, { persisted: true });
    await saveRecordingAndReturn(page);
    expect(await page.evaluate(() => navigator.storage.persisted()), "control: the page reads its storage as kept").toBe(true);
    await expect(notice(page)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("Safari on an iPhone, 'Not now' pressed 31 days ago: the notice is back", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page, { laterAt: Date.now() - 31 * 864e5 });
    await saveRecordingAndReturn(page);
    await expect(notice(page)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("Safari on an iPhone: nothing saved, no notice; then a rated take in this visit brings it", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page);
    await expect(page.locator("#start-panel")).toBeVisible();
    await page.waitForTimeout(600);
    await expect(notice(page), "a first visit with nothing saved").toBeHidden();
    await page.evaluate(() => window.VTStorage.saveExerciseResult("s4-lip-trills", { score: 6, metrics: {}, notes: "", durationSec: 60 }));
    await expect(notice(page), "the first save makes it worth saying").toBeVisible();
  } finally {
    await context.close();
  }
});

test("Safari on an iPhone: the steps button says whether they are open, the account button opens sign-in, and 'Not now' outlives a reload", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page);
    await saveRecordingAndReturn(page);
    const home = page.locator("#btn-keep-home");
    await expect(home).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#keep-progress-home")).toBeHidden();
    await home.click();
    await expect(home).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#keep-progress-home")).toBeVisible();
    await home.click();
    await expect(home, "a second press closes them").toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#keep-progress-home")).toBeHidden();
    await page.locator("#btn-keep-account").click();
    await expect(page.locator("#account-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#account-modal")).toBeHidden();
    await page.locator("#btn-keep-later").focus();
    await page.keyboard.press("Enter");
    await expect(notice(page)).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id), { message: "focus goes on, not to <body>" }).toBe("start-title");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTApp);
    await expect(page.locator("#start-panel")).toBeVisible();
    await page.waitForTimeout(600);
    await expect(notice(page)).toBeHidden();
  } finally {
    await context.close();
  }
});

test("Safari on an iPhone, in English: the same rule and steps in English", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page, { lang: "en" });
    await saveRecordingAndReturn(page);
    await expect(notice(page)).toContainText("7 days");
    await expect(notice(page)).not.toContainText("días");
    await page.locator("#btn-keep-home").click();
    await expect(page.locator("#keep-progress-home")).toContainText("Add to Home Screen");
  } finally {
    await context.close();
  }
});

test("Safari on an iPhone: switching the language while the notice is up says it in the new language", async ({ browser }) => {
  const { context, page } = await pageAs(browser, IPHONE);
  try {
    await boot(page);
    await saveRecordingAndReturn(page);
    await expect(notice(page)).toContainText("7 días");
    // At a phone's width the language button sits in the header's "Más" menu: pressed as the menu would
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await expect(notice(page)).toContainText("7 days");
    await expect(page.locator("#btn-keep-home")).toHaveAccessibleName("Add to Home Screen");
    await expect(notice(page)).not.toContainText("Safari puede");
  } finally {
    await context.close();
  }
});
