/**
 * axe-core (Deque) over the app's states, at WCAG 2.2 levels A and AA.
 *
 * 13 states x 2 viewports (a 360 px phone and a 1280 px desktop) x 2
 * languages = 52 runs. Rules: the axe tags wcag2a, wcag2aa, wcag21a, wcag21aa,
 * wcag22aa (axe-core 4.14, pinned). What axe cannot decide (its "incomplete"
 * results, nearly all colour contrast over gradients and translucent layers)
 * is attached to each run for a person to review; it does not pass or fail
 * the run, and it is not counted as checked.
 *
 * Why a state list and not one page load: most of this app's interface only
 * exists after a click (an exercise, the microphone notice, a rating card, a
 * dialog). A home-page scan would leave them all unchecked.
 *
 * Every state asserts its precondition before axe runs (the dialog is open, the
 * notice is visible, the take is live), so a state that silently failed to open
 * is not scanned as "clean". Control: tests/node/... is not needed here; the
 * mutation set "firstrun" injects a button with no name into the page, and
 * this spec must turn red on it.
 */
const { test, expect } = require("@playwright/test");
const { AxeBuilder } = require("@axe-core/playwright");
const { boot, openExercise, clickAtRest, holdsStill } = require("./helpers/e2e");

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 1280, height: 800 }
];
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

/** A learner who has practised: one rated take, so home, history and the backup notice have something to show. */
async function seedPractice(page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("vt_axe_seeded")) return;
    sessionStorage.setItem("vt_axe_seeded", "1");
    const at = new Date(Date.now() - 86400000).toISOString();
    localStorage.setItem(
      "vt_progress_v1",
      JSON.stringify({
        "s4-lip-trills": { completedCount: 1, lastScore: 7, lastAt: at, history: [{ id: "axe1", at, day: at.slice(0, 10), score: 7, durationSec: 90, metrics: {}, notes: "" }] }
      })
    );
  });
}

/** Where the page is scrolled to, and where the root box sits (a page that moves changes one of them). */
async function scrollAt(page) {
  return page.evaluate(() => {
    const r = document.documentElement.getBoundingClientRect();
    return [window.scrollX, window.scrollY, r.top, r.height].map((v) => Math.round(v));
  });
}

/** From now on, count every scroll of the page or of any box in it (scroll events reach window in the capture phase). */
async function countScrolls(page) {
  await page.evaluate(() => {
    window.__axeScrolls = 0;
    if (!window.__axeScrollCounter) {
      window.__axeScrollCounter = () => window.__axeScrolls++;
      addEventListener("scroll", window.__axeScrollCounter, { capture: true, passive: true });
    }
  });
}

/** The scrolls counted since countScrolls, read after one more frame so a scroll just made has fired its event. */
async function scrollsSince(page) {
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.__axeScrolls)))));
}

/**
 * Each state: how to reach it, and the precondition that proves it was reached. A press goes
 * through clickAtRest (tests/helpers/e2e.js): with `locator.click()` Playwright's own scroll to
 * Start turned into a 159 px glide under `html { scroll-behavior: smooth }` that ran on after the
 * press, while axe was already reading the page.
 */
const STATES = {
  "home, first visit": async (page) => {
    await expect(page.locator("#start-panel")).toBeVisible();
  },
  "home, returning learner": async (page) => {
    await expect(page.locator("#start-panel")).toBeVisible();
    expect(await page.evaluate(() => Object.keys(window.VTStorage.getProgress()).length)).toBeGreaterThan(0);
  },
  "exercise open (pitch)": async (page) => {
    await openExercise(page, "s9-pitch-match");
    await expect(page.locator("#ex-title")).not.toHaveText("Ejercicio");
  },
  "exercise live (a take running)": async (page) => {
    await openExercise(page, "s4-lip-trills");
    await clickAtRest(page.locator("#btn-practice-start"));
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
  },
  "microphone refused (the notice)": async (page) => {
    await openExercise(page, "s4-lip-trills");
    await clickAtRest(page.locator("#btn-practice-start"));
    await expect(page.locator("#mic-blocked")).toBeVisible();
  },
  "rating card after a take": async (page) => {
    await openExercise(page, "v1-diction");
    await clickAtRest(page.locator("#btn-practice-start"));
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
    await page.waitForTimeout(400);
    await clickAtRest(page.locator("#btn-practice-stop"));
    await expect(page.locator("#metrics-card")).toBeVisible();
  },
  history: async (page) => {
    await page.evaluate(() => window.VTApp.setView("history"));
    await expect(page.locator("#view-history")).toHaveClass(/active/);
  },
  plan: async (page) => {
    await page.evaluate(() => window.VTApp.setView("plan"));
    await expect(page.locator("#view-plan")).toHaveClass(/active/);
  },
  "account dialog": async (page) => {
    await page.evaluate(() => window.VTApp.openAccount());
    await expect(page.locator("#account-modal")).toBeVisible();
  },
  "Pro dialog": async (page) => {
    await page.evaluate(() => window.VTApp.openPricing());
    await expect(page.locator("#pricing-modal")).toBeVisible();
  },
  "leave dialog (rate before leaving?)": async (page) => {
    await openExercise(page, "s4-lip-trills");
    // Not awaited: the promise settles only when the learner answers the dialog
    await page.evaluate(() => {
      window.VTApp.promptLeaveExercise();
    });
    await expect(page.locator("#leave-modal")).toBeVisible();
  },
  "site tour": async (page) => {
    await page.evaluate(() => window.VTTour.start(true));
    await expect(page.locator("#tour-root .tour-card")).toBeVisible();
  },
  "iPhone backup notice": async (page) => {
    await expect(page.locator("#keep-progress")).toBeVisible();
  }
};

/** Options per state: the microphone, the tour, the stored practice, the browser. */
const SETUP = {
  "home, returning learner": { practised: true },
  "microphone refused (the notice)": { mic: "deny" },
  history: { practised: true },
  "iPhone backup notice": { practised: true, iphone: true }
};

for (const lang of ["es", "en"]) {
  for (const vp of VIEWPORTS) {
    for (const [state, reach] of Object.entries(STATES)) {
      test(`${lang} ${vp.width}x${vp.height}: ${state} has no WCAG 2.2 A/AA violation axe can find`, async ({ browser }, testInfo) => {
        const setup = SETUP[state] || {};
        const context = await browser.newContext({
          viewport: vp,
          locale: lang === "es" ? "es-US" : "en-US",
          ...(setup.iphone ? { userAgent: IPHONE_UA, hasTouch: true } : {})
        });
        const page = await context.newPage();
        if (setup.practised) await seedPractice(page);
        await boot(page, { lang, mic: setup.mic || "silent", tourDone: setup.tourDone !== false });
        await page.waitForFunction(() => !!window.VTApp);
        await reach(page);
        // Let entrance animations end: axe reads colours, and a half-faded layer is not the page
        await page.evaluate(() => document.getAnimations().forEach((a) => a.effect?.getComputedTiming().endTime !== Infinity && a.finish()));
        // And let the page come to rest: a learner reads it still. Read while the page glided, the
        // notice's ✕ sat under the header's buttons for part of the scan and target-size failed
        // in 2 runs of 3 (es 360x740, microphone refused).
        const root = page.locator("html");
        await holdsStill(root);
        const before = await scrollAt(page);
        await countScrolls(page);
        const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        // Control: the page did not move while axe read it, so what it found belongs to one page.
        // Every scroll is counted, not only where the page ends up: a page that moves back and forth
        // can end where it began, and sampled reads can fall on the same phase each time (CI, FR26).
        expect(await scrollsSince(page), "scrolls while axe read the page").toBe(0);
        expect(await scrollAt(page), "the page held still for the whole scan").toEqual(before);
        const incomplete = result.incomplete.map((r) => `${r.id} x${r.nodes.length}`);
        if (incomplete.length) testInfo.annotations.push({ type: "axe: needs review (not checked)", description: incomplete.join(", ") });
        const found = result.violations.map((v) => ({
          rule: v.id,
          impact: v.impact,
          help: v.help,
          where: v.nodes.slice(0, 5).map((n) => n.target.join(" "))
        }));
        expect(found, JSON.stringify(found, null, 1)).toEqual([]);
        // Control: axe really ran over this page (a scan of an empty frame passes everything)
        expect(result.passes.length, "rules that passed").toBeGreaterThan(10);
        await context.close();
      });
    }
  }
}

// The header's "Más" menu exists on a phone only (a desktop shows its items in the header row).
for (const lang of ["es", "en"]) {
  test(`${lang} 360x740: the header's Más menu, open, has no WCAG 2.2 A/AA violation axe can find`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, locale: lang === "es" ? "es-US" : "en-US" });
    const page = await context.newPage();
    await boot(page, { lang });
    await page.locator("#btn-more").click();
    await expect(page.locator("#btn-more")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#btn-pricing")).toBeVisible();
    const result = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const found = result.violations.map((v) => ({ rule: v.id, where: v.nodes.slice(0, 5).map((n) => n.target.join(" ")) }));
    expect(found, JSON.stringify(found, null, 1)).toEqual([]);
    await context.close();
  });
}
