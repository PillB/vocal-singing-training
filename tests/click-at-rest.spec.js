/**
 * The click helper the flaky specs now use (tests/helpers/e2e.js `clickAtRest`), on a page built to
 * show the fault: `html { scroll-behavior: smooth }` as css/styles.css has it, a 320×568 window, and
 * a button whose lower edge is below the fold, as Start is at 320×568
 * (docs/issues/nightly-flakes-2026-12.md, sections 2 and 3).
 *
 * The first case is the control: Playwright's own click still presses while its scroll glides, so
 * the others prove something about the helper, not about a page that never moves.
 */
const { test, expect } = require("@playwright/test");
const { clickAtRest } = require("./helpers/e2e");

const PAGE = (extra = "") => `<!doctype html><html><head><style>
  html { scroll-behavior: smooth; }
  body { margin: 0; font: 16px sans-serif; }
  #pad { height: 540px; }
  #go { display: block; width: 200px; height: 48px; margin: 0; }
  #tail { height: 1200px; }
  ${extra}
</style></head><body><div id="pad"></div><button id="go">Go</button><div id="tail"></div><script>
  window.seen = [];
  addEventListener("pointerdown", (e) => seen.push({ at: "press", y: scrollY, on: e.target.id }), true);
  addEventListener("scroll", () => seen.push({ at: "scroll", y: scrollY }), true);
  document.getElementById("go").addEventListener("click", () => seen.push({ at: "click", y: scrollY }));
</script></body></html>`;

/** Where the press found the page, where the page came to rest, and what scrolling the page has after. */
async function outcome(page) {
  await page.waitForTimeout(1200); // a glide is some 400 ms; let it end
  return page.evaluate(() => {
    const press = window.seen.find((s) => s.at === "press");
    const go = document.getElementById("go").getBoundingClientRect();
    return {
      press: press && Math.round(press.y),
      on: press && press.on,
      clicked: window.seen.some((s) => s.at === "click"),
      rest: Math.round(scrollY),
      goBottom: Math.round(go.bottom),
      behaviour: getComputedStyle(document.documentElement).scrollBehavior,
      inline: document.documentElement.getAttribute("style") || ""
    };
  });
}

/** Every place the page was scrolled to before the press, in order, each once. */
function scrollsBeforePress(page) {
  return page.evaluate(() => {
    const i = window.seen.findIndex((s) => s.at === "press");
    return [...new Set(window.seen.slice(0, i).filter((s) => s.at === "scroll").map((s) => Math.round(s.y)))];
  });
}

test.use({ viewport: { width: 320, height: 568 } });

// A control that slides 160 px up over 600 ms as the page opens, as Start did after an exercise opened
const SETTLING = "#pad { height: 700px; } #pad.settle { height: 540px; transition: height 0.6s linear; }";

async function settling(page) {
  await page.setContent(PAGE(SETTLING));
  await page.evaluate(() => document.getElementById("pad").classList.add("settle"));
}

test("control: Playwright's own click on a settling control presses while the page still glides", async ({ page }) => {
  await settling(page);
  await page.locator("#go").click();
  const out = await outcome(page);
  expect(out.clicked).toBe(true);
  expect(out.rest, "the page scrolled to show the button").toBeGreaterThan(0);
  expect(out.press, "the press came before the page stopped").not.toBe(out.rest);
});

test("clickAtRest waits for the control to settle, scrolls the least a learner would, then presses a still page", async ({ page }) => {
  await settling(page);
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  expect(out.on).toBe("go");
  expect(out.clicked).toBe(true);
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  expect(out.rest, "scrolled for where the control settled: its lower edge on the window's, 588 − 568").toBe(20);
  expect(out.goBottom).toBe(568);
  // One jump, straight there: not a scroll for where the control was passing, not a glide, and
  // nothing added by Playwright after it
  expect(await scrollsBeforePress(page)).toEqual([20]);
  expect(out.behaviour, "the page scrolls smoothly again").toBe("smooth");
  expect(out.inline, "and the helper left nothing on <html>").toBe("");
});

test("clickAtRest keeps the scrolls Playwright adds for a covered control instant", async ({ page }) => {
  // Where the least scroll leaves it, a fixed bar covers the button: Playwright tries again, and
  // aligns it to the end, then the centre, of the window
  await page.setContent(PAGE("#bar { position: fixed; left: 0; right: 0; bottom: 0; height: 40px; background: #ccc; }"));
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div id="bar"></div>'));
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  expect(out.on).toBe("go");
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  const before = await scrollsBeforePress(page);
  // The least scroll, then at most one place per alignment Playwright tries; a glide passes through many
  expect(before.length, `jumps, not glides: ${JSON.stringify(before)}`).toBeLessThanOrEqual(4);
});

test("clickAtRest leaves the page's own reply to the press smooth", async ({ page }) => {
  await page.setContent(PAGE());
  // The page answers the click with a scroll of its own that names no behaviour, so the stylesheet's applies
  await page.evaluate(() => document.getElementById("go").addEventListener("click", () => window.scrollTo({ top: 0 })));
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  expect(out.rest).toBe(0);
  const after = await page.evaluate(() => {
    const i = window.seen.findIndex((s) => s.at === "click");
    return [...new Set(window.seen.slice(i).filter((s) => s.at === "scroll").map((s) => Math.round(s.y)))];
  });
  expect(after.filter((y) => y > 0 && y < 20), `the page glided from 20 to 0: ${JSON.stringify(after)}`).not.toEqual([]);
});

test("clickAtRest gives smooth scrolling back when the click throws", async ({ page }) => {
  await page.setContent(PAGE());
  await page.evaluate(() => { document.getElementById("go").disabled = true; });
  await expect(clickAtRest(page.locator("#go"), { timeout: 500 })).rejects.toThrow();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("smooth");
  expect(await page.evaluate(() => document.documentElement.getAttribute("style") || "")).toBe("");
});
