/**
 * Opening an exercise moves keyboard focus to its heading (WCAG 2.4.3 Focus
 * Order, 2.4.6 Headings; the single-page-app route change pattern).
 *
 * Wrong behaviour rejected (cross-area review, 7 Dec 2026, gap 17): Enter on
 * "Empezar" (#btn-next-step) opened the exercise and hid the home view the
 * button lived in, so focus fell back to <body>. A screen reader said nothing
 * about the new screen, and the next Tab started again from the top of the
 * page, through the whole header, before reaching the exercise.
 *
 * The oracle is the element the browser reports as focused, not a call to
 * focus(): a heading without tabindex would refuse focus and leave <body>.
 * Controls: the precondition that the exercise view really opened (so "the
 * heading is focused" cannot pass on a page that never left home), and the
 * heading's text is the opened exercise's name (so focus on a stale heading,
 * or on the home view's heading, fails).
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

const VIEWPORTS = [
  { width: 360, height: 740 },
  { width: 1280, height: 800 }
];

/** What has keyboard focus: its id, tag, and whether it is the open exercise's heading. */
function focused(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    const ex = window.VTApp?.getState?.()?.exercise;
    const name = ex && window.VTI18n ? window.VTI18n.exTitle(ex) : ex?.title;
    return {
      id: el?.id || "",
      tag: el?.tagName || "",
      text: (el?.textContent || "").trim(),
      exerciseName: name || "",
      view: document.querySelector(".view.active")?.id || ""
    };
  });
}

for (const vp of VIEWPORTS) {
  test(`${vp.width}x${vp.height}: Enter on Empezar opens the exercise with focus on its heading, not <body>`, async ({ page }) => {
    await page.setViewportSize(vp);
    await boot(page);
    const cta = page.locator("#btn-next-step");
    await expect(cta).toBeVisible();
    await cta.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await expect.poll(async () => (await focused(page)).id, { message: "focus is on the exercise heading" }).toBe("ex-title");
    const f = await focused(page);
    expect(f.tag).toBe("H2");
    expect(f.view).toBe("view-exercise");
    expect(f.exerciseName.length, "an exercise is open").toBeGreaterThan(0);
    expect(f.text, "the focused heading names the exercise that opened").toBe(f.exerciseName);
    // Opened from the keyboard: the ring shows where focus went (:focus-visible after a key)
    const ring = await page.evaluate(() => getComputedStyle(document.getElementById("ex-title")).outlineStyle);
    expect(ring, "a keyboard user sees where focus is").not.toBe("none");
  });
}

test("360x740: a catalog card opened from the keyboard hands focus to the heading, and Tab then reaches the exercise", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await boot(page);
  // The catalog sits under "Elegir un ejercicio"; open its first card from the keyboard.
  await page.evaluate(() => window.VTApp.setTab("singing"));
  const card = page.locator("#exercise-list .card-ex").first();
  await expect(card).toBeAttached();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await expect.poll(async () => (await focused(page)).id).toBe("ex-title");
  // The next Tab lands on a control of the exercise, not back in the site header.
  await page.keyboard.press("Tab");
  const next = await page.evaluate(() => {
    const el = document.activeElement;
    return { inExercise: !!el?.closest("#view-exercise"), inHeader: !!el?.closest(".app-header"), id: el?.id || el?.tagName };
  });
  expect(next.inHeader, `Tab after the heading went to ${next.id}`).toBe(false);
  expect(next.inExercise, `Tab after the heading went to ${next.id}`).toBe(true);
});

test("a heading given focus by the app shows no ring after a mouse click, and the ring after a key (focus-visible)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await expect.poll(async () => (await focused(page)).id).toBe("ex-title");
  const ring = () => page.evaluate(() => getComputedStyle(document.getElementById("ex-title")).outlineStyle);
  expect(await ring(), "a click is not keyboard use: no outline").toBe("none");
});
