/**
 * Phone fit: what a person can reach and see at the page sizes real phones give
 * a web page (docs/58-PHONE-FIT.md). The sizes are from Playwright's device
 * registry: the page inside the browser's bars, not the screen.
 *
 *  - stage-relief: during a take Detener stays on the page. In the song
 *    exercise, in Spanish, on an iPhone mini (375x629) the top rail gains a row
 *    at Empezar; the stage grew 33 px past the page and took Detener with it.
 *    The coach strip's cue now gives its lines up for the take, and comes back.
 *    Whether a rail gains that row depends on how wide the font draws the
 *    words, so the tests that carry the regression build the case for the font
 *    they run with (tightestPage) and the tests at the phones' own sizes judge
 *    the outcome only.
 *  - landscape-beside: on a phone on its side a picture starts beside the
 *    status corner instead of under it, so it is whole. It was cut by 9 to
 *    47 px in 15 exercises on pages 293 to 327 px high.
 *
 * Each test says which wrong behaviour it is there to catch. qa/mutate.mjs (set
 * "phones") plants those defects and expects this file to turn red.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

const SONG = "s3-song-stanzas";

/** The page with the app ready and nothing over it. */
async function ready(page, lang = "es") {
  await boot(page, { lang });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTSession);
}

// Budgets for the long tests below, from macOS runners (docs/issues/nightly-flakes-2026-12.md, 23). A pitch
// exercise takes 8 to 14 s on average and once about 25 s; its step has 60 s, for one slow page, and the loop 30 s an
// exercise, twice the slowest average, so a runner slow throughout still stops inside the job's 28 min with this
// test's own message. A class lesson with its strip took 25 to 37 s; each is a test of its own with 120 s.
const EXERCISE_STEP_MS = 60000;
const EXERCISE_AVG_MS = 30000;
const TEST_BASE_MS = 60000;
const LESSON_MS = 120000;

/**
 * A page in a context of its own, for one take: a take leaves a recording, a rating card and a clock
 * behind. Not a second page of one context: boot() asks for the microphone permission, which WebKit
 * does not know by that name, and a context that was asked refuses to open another page.
 */
async function freshPage(browser, { width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  return context.newPage();
}

/** Every exercise with what its stage shows: lanes (a pitch exercise) or a panel. */
function catalogue(page) {
  return page.evaluate(() =>
    [...(window.VT_EXERCISES.vocal || []), ...(window.VT_EXERCISES.singing || [])].map((e) => {
      const p = window.VTApp.getProfile(e) || {};
      return { id: e.id, pitch: !!p.showPitch, takes: p.mode !== "weekPlan" };
    })
  );
}

/**
 * The app fits the stage on the frame after a change and once more 60 ms later
 * (enterLivePractice), and its observers answer on the next frame. Two frames
 * and 200 ms cover both; the facts below are read after that, never during.
 */
function settle(page) {
  return page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200))))
  );
}

/**
 * The page scrolled to `top` and at rest. The app scrolls smoothly (css: html, scroll-behavior), so a plain scrollTo
 * is still on its way when settle() ends: on CI the page was read 2 px short of its top.
 */
async function scrollPage(page, top) {
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
  await settle(page);
}

async function open(page, id) {
  const known = await page.evaluate(
    (x) => [...(window.VT_EXERCISES.vocal || []), ...(window.VT_EXERCISES.singing || [])].some((e) => e.id === x),
    id
  );
  expect(known, `${id} left the catalogue: give this test another exercise of the same kind`).toBe(true);
  await page.evaluate((x) => window.VTApp.openExercise(x), id);
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  // The view slides in (css fadeIn, 0.22 s) and the app fits the stage once more when that ends: wait
  // for the animation itself, not for a number of ms that happens to be longer.
  await page.evaluate(() =>
    Promise.all(
      document
        .getElementById("view-exercise")
        .getAnimations()
        .map((a) => a.finished.catch(() => {}))
    )
  );
  await settle(page);
}

/** Press Empezar where it is, as a thumb would: a click that had to scroll first is a different journey. */
async function startTake(page) {
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => !!window.VTApp.getState().practiceLive), { timeout: 12000 }).toBe(true);
  await settle(page);
}

async function stopTake(page) {
  await page.locator("#btn-practice-stop").click();
  await expect.poll(() => page.evaluate(() => !!window.VTApp.getState().practiceLive), { timeout: 12000 }).toBe(false);
  await settle(page);
}

/** What is where on the stage, in page px. Read in one go so the numbers belong to one layout. */
function facts(page) {
  return page.evaluate(() => {
    const shown = (el) => {
      if (!el || el.closest("[hidden]")) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 0 && r.height > 0;
    };
    const box = (el) => {
      if (!shown(el)) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
    };
    /** True when a tap at the element's centre lands on it: on the page and under nothing. */
    const tappable = (el) => {
      const b = box(el);
      if (!b) return false;
      const x = (b.left + b.right) / 2;
      const y = (b.top + b.bottom) / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
      const top = document.elementFromPoint(x, y);
      return !!top && el.contains(top);
    };
    const over = (a, b) =>
      a && b ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : 0;
    const stage = document.getElementById("highway-stage");
    const live = !!window.VTApp.getState().practiceLive;
    const button = document.getElementById(live ? "btn-practice-stop" : "btn-practice-start");
    const cue = document.getElementById("mode-cue");
    const wrap = document.getElementById("mode-focus-panel");
    const panel = shown(wrap) ? wrap.querySelector(".mode-panel") : null;
    const corner = document.querySelector("#hud-top-rail > .hud-tl");
    const rail = [...document.getElementById("hud-top-rail").children].filter(shown);
    const panelBox = box(panel);
    return {
      vh: innerHeight,
      scrollY: Math.round(scrollY),
      live,
      relief: stage.getAttribute("data-relief") || "",
      stage: box(stage),
      button: box(button),
      buttonTappable: tappable(button),
      cue: { text: (cue.textContent || "").trim(), h: box(cue)?.h || 0 },
      coachButtons: [...document.querySelectorAll("#stage-coach .btn")].filter(shown).map((b) => ({ label: b.textContent.trim(), tappable: tappable(b) })),
      picture: !!panel && panel.classList.contains("has-viz"),
      // A button of the panel whose words are wider than the button: the first or last letters are cut
      tightLabels: [...(panel?.querySelectorAll(".btn") || [])].filter((b) => shown(b) && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim()),
      // Px of the panel's content that a box which clips leaves out (the app's own measure, panelShortfall)
      cut: panel ? Math.max(wrap.scrollHeight - wrap.clientHeight, panel.scrollHeight - panel.clientHeight) : 0,
      panel: panelBox,
      vz: box(panel?.querySelector(".vz")),
      corner: box(corner),
      cornerParts: [...(corner?.children || [])].filter(shown).map((el) => ({ id: el.id, tappable: tappable(el) })),
      panelOverCorner: Math.round(over(panelBox, box(corner))),
      panelOverRail: rail.map((el) => ({ id: el.id || el.className, px: Math.round(over(panelBox, box(el))) })).filter((x) => x.px > 0)
    };
  });
}

/** Detener (or Empezar) whole on the page, and a tap at its centre reaches it. */
function reachable(f) {
  return !!f.button && f.button.bottom <= f.vh && f.button.top >= 0 && f.buttonTappable;
}

/**
 * The shortest page, at this width, on which the take's button (Empezar, or Detener during a take) is
 * whole with everything on the stage shown: one px less and it is under the page. Found by halving,
 * so it is right for whatever font the machine gives the page: the words' widths decide how many rows
 * the rails take, and with them where the button ends. On this page the stage is at its content
 * floor, so a rail's new row has nowhere to come from but the page under it.
 *
 * On a page under 640 px wide the bottom rail gains a row at 700 px of height (css: the microphone
 * takes a row of its own), so "the button fits" is not one step across 700: the search stays on the
 * side of it where the answer is.
 */
async function tightestPage(page, width) {
  const fits = async (height) => {
    await page.setViewportSize({ width, height });
    await settle(page);
    const f = await facts(page);
    return f.relief === "" && f.scrollY === 0 && reachable(f) && f.button.bottom <= f.vh - 2;
  };
  const under700 = await fits(699);
  // a page of 500 px or less is "on its side": the stage has no content floor there
  let lo = under700 ? 501 : 699;
  let hi = under700 ? 699 : 1100;
  if (under700) expect(await fits(lo), `the button is under a ${width}x${lo} page`).toBe(false);
  else expect(await fits(hi), `the button is on a ${width}x${hi} page`).toBe(true);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await fits(mid)) hi = mid;
    else lo = mid;
  }
  expect(await fits(hi), `the button is on the ${width}x${hi} page that was found`).toBe(true);
  return hi;
}

/**
 * A top rail that gains a row at Empezar, whatever the font. In the song exercise it does so by itself
 * where "En vivo" and the note no longer fit beside the tuning readout (in Spanish at 375 px with one
 * font, not with another), and the readout's own width changes as one sings. So the readout is given
 * a row of its own from the start, which takes that out of the picture, and the row that arrives is
 * one this adds: 8 px that exist only during a take.
 */
function railGainsARowAtEmpezar(page) {
  return page.addStyleTag({
    content:
      "#pitch-game-hud { flex-basis: 100%; }" +
      'body.practice-live #hud-top-rail::before { content: ""; flex: 1 1 100%; height: 8px; order: -99; }'
  });
}

/** A class lesson's strip 300 px taller during a take, above its words (see the strip test below). */
/**
 * Whether a learner can bring the lesson strip's cue into view: the wheel over the strip, 40 px at a time,
 * the way a thumb would. A script's scrollTop would also move a strip that cannot scroll (overflow: hidden),
 * so the wheel is the test. The strip goes back to its top.
 */
async function wheelToCue(page) {
  const coach = page.locator("#stage-coach");
  const b = await coach.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + Math.min(b.height / 2, 40));
  const look = () =>
    page.evaluate(() => {
      const c = document.getElementById("stage-coach");
      const cb = c.getBoundingClientRect();
      const qb = c.querySelector(".cls-cue").getBoundingClientRect();
      return { scrolls: c.scrollHeight > c.clientHeight + 1, cueInView: qb.height > 0 && qb.top >= cb.top - 1 && qb.bottom <= cb.bottom + 1 };
    });
  let r = await look();
  for (let k = 0; k < 16 && !r.cueInView; k++) {
    await page.mouse.wheel(0, 40);
    await settle(page);
    r = await look();
  }
  await coach.evaluate((c) => {
    c.scrollTop = 0;
  });
  return r;
}
function stripGrowsAtEmpezar(page) {
  // The panel's ::before is the app's too: the float that keeps the words from under the read-aloud choice
  // (class.css), whose selector outranks this one. Without !important the 300 px never came and the strip never grew.
  const grow = 'content: "" !important; display: block !important; float: none !important; width: auto !important; height: 300px !important;';
  return page.addStyleTag({ content: `body.practice-live .stage-coach .cls-panel::before { ${grow} }` });
}

test.describe("stage-relief: Detener stays on the page during a take", () => {
  test.use({ hasTouch: true });

  for (const run of [
    { lang: "es", name: "Spanish" },
    { lang: "en", name: "English" }
  ]) {
    // Wrong behaviour: the stage grows with the top rail's new row and Detener ends a row under the page
    // (27 to 33 px in the song exercise, in Spanish, on an iPhone mini and an iPhone 11 Pro).
    test(`the top rail gains a row at Empezar, ${run.name}: Detener is on the page, the cue yields and comes back`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 900 });
      await ready(page, run.lang);
      const ids = (await catalogue(page)).map((e) => e.id);
      expect(ids, `${SONG} left the catalogue: use the pitch exercise with the tallest coach strip`).toContain(SONG);
      await open(page, SONG);
      await railGainsARowAtEmpezar(page);
      await tightestPage(page, 375);

      const before = await facts(page);
      // The premise: nobody had to scroll to press Empezar, so nothing explains a Detener they cannot see.
      expect(reachable(before), "Empezar is on the page before the take").toBe(true);
      expect(before.vh - before.button.bottom, "and there is no page to spare under it").toBeLessThan(4);
      expect(before.cue.text.length, "the cue has words").toBeGreaterThan(20);
      expect(before.cue.h, "the cue is shown before the take").toBeGreaterThanOrEqual(12);
      expect(before.relief).toBe("");

      await startTake(page);
      const during = await facts(page);
      expect(during.corner.top - before.corner.top, "the premise: a row arrived over the status corner at Empezar").toBeGreaterThanOrEqual(8);
      expect(during.scrollY, "the page did not scroll to get there").toBe(0);
      expect(during.button.bottom, "Detener ends on the page").toBeLessThanOrEqual(during.vh - 2);
      expect(during.buttonTappable, "a tap at Detener's centre reaches it").toBe(true);
      // What gave way is the cue and nothing else: the panel's own buttons are still there to tap.
      expect(during.relief).toBe("cue");
      expect(during.cue.h, "the cue takes no room during the take").toBeLessThanOrEqual(1);
      expect(during.coachButtons.length, "the song panel's buttons are still on the stage").toBeGreaterThanOrEqual(3);
      expect(during.coachButtons.filter((b) => !b.tappable)).toEqual([]);
      // Hidden to the eye only: a role locator matches what a screen reader is given, and nothing display:none.
      await expect(page.locator("#stage-coach").getByRole("paragraph").filter({ hasText: before.cue.text })).toHaveCount(1);

      await stopTake(page);
      const after = await facts(page);
      expect(after.relief, "the relief ends with the take").toBe("");
      expect(after.cue.h, "the cue is back after Detener").toBeGreaterThanOrEqual(12);
      expect(after.cue.text).toBe(before.cue.text);
    });
  }

  // Wrong behaviour: only the fit at Empezar looks. The readout and the chord change width as one sings,
  // so the row can come ten seconds into the take, and Detener goes under the page then.
  test("the top rail gains a row in the middle of a take: the cue yields then, and Detener stays on the page", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await ready(page, "es");
    await open(page, SONG);
    // The readout on a row of its own from the start, so that its changing width moves nothing during
    // this take: the one row that arrives is the one added below.
    await page.addStyleTag({ content: "#pitch-game-hud { flex-basis: 100%; }" });
    await settle(page);
    await startTake(page);
    await tightestPage(page, 375);
    const before = await facts(page);
    expect(before.live && reachable(before), "the take is running and Detener is on the page").toBe(true);
    expect(before.relief, "nothing has yielded yet").toBe("");
    expect(before.cue.h, "the cue is shown").toBeGreaterThanOrEqual(12);

    await page.evaluate(() => {
      const row = document.createElement("div");
      row.id = "drift-row";
      row.style.cssText = "flex: 1 1 100%; height: 8px;";
      document.getElementById("hud-top-rail").insertBefore(row, document.getElementById("stage-coach"));
    });
    await settle(page);
    const during = await facts(page);
    expect(during.scrollY).toBe(0);
    expect(during.relief, "the cue yields to the new row").toBe("cue");
    expect(during.button.bottom, "Detener ends on the page").toBeLessThanOrEqual(during.vh - 2);
    expect(during.buttonTappable, "a tap at Detener's centre reaches it").toBe(true);
  });

  // Wrong behaviour: Detener is judged where the scroll has put it. The stage is sized for the top of
  // the page; someone who had scrolled a little when they pressed Empezar (to the microphone row, back
  // from the song list) has Detener in view just then, so nothing yields, and at the top of the page
  // it is under it for the rest of the take.
  test("a take started with the page scrolled a little: the cue yields all the same, and at the top Detener is on the page", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await ready(page, "es");
    await open(page, SONG);
    await railGainsARowAtEmpezar(page);
    await tightestPage(page, 375);
    const atTop = await facts(page);
    // Far enough to lift Empezar by more than the row that is coming (the stage sticks for the first px)
    await scrollPage(page, 200);
    const scrolled = await facts(page);
    expect(atTop.button.bottom - scrolled.button.bottom, "the premise: the scroll lifted Empezar well clear of the page's edge").toBeGreaterThanOrEqual(40);
    expect(reachable(scrolled), "Empezar can be pressed where the scroll has put it").toBe(true);
    await startTake(page);
    // Still scrolled, by a little less: the browser holds what is in view where it was when the cue above it goes.
    expect((await facts(page)).scrollY, "the page is still scrolled during the take").toBeGreaterThan(60);

    await scrollPage(page, 0);
    const during = await facts(page);
    expect(during.scrollY).toBe(0);
    expect(during.relief, "the cue yielded").toBe("cue");
    expect(during.button.bottom, "Detener ends on the page").toBeLessThanOrEqual(during.vh - 2);
    expect(during.buttonTappable, "a tap at Detener's centre reaches it").toBe(true);
  });

  // The same wrong behaviour where only this rule can answer it. The stage's floor leaves 60 px of lanes, so where
  // Detener is under the page the song's cue also yields to the lanes (relieveLanes, docs/80), wherever the scroll is:
  // the test above holds the outcome and no longer tells the two rules apart (PH20 survived it, 30 December). A class
  // lesson has no fixed sentence to give, so its strip gives way for Detener or not at all. The panel has a height of
  // its own here, 24 px more during the take, so what arrives does not depend on the font or on the lesson's words.
  test("a class lesson started with the page scrolled a little: its strip gives way all the same, and at the top Detener is on the page", async ({ page }) => {
    test.setTimeout(LESSON_MS);
    await page.setViewportSize({ width: 375, height: 900 });
    await ready(page, "es");
    const panel = "box-sizing: border-box !important; min-height: 0 !important; max-height: none !important; overflow: hidden !important;";
    await page.addStyleTag({
      content:
        "#pitch-game-hud { flex-basis: 100%; }" +
        `.stage-coach .cls-panel { height: 220px !important; ${panel} }` +
        "body.practice-live .stage-coach .cls-panel { height: 244px !important; }"
    });
    await open(page, "s32-chord-hold");
    await tightestPage(page, 375);
    const atTop = await facts(page);
    await scrollPage(page, 200);
    const scrolled = await facts(page);
    expect(atTop.button.bottom - scrolled.button.bottom, "the premise: the scroll lifted Empezar by more than the strip will grow").toBeGreaterThanOrEqual(40);
    expect(reachable(scrolled), "Empezar can be pressed where the scroll has put it").toBe(true);
    await startTake(page);
    await expect.poll(async () => (await facts(page)).relief, { message: "the strip gave way", timeout: 4000 }).toBe("strip");
    expect((await facts(page)).scrollY, "the page is still scrolled during the take").toBeGreaterThan(0);

    await scrollPage(page, 0);
    const during = await facts(page);
    expect(during.scrollY).toBe(0);
    expect(during.relief, "the strip still gives way").toBe("strip");
    expect(during.button.bottom, "Detener ends on the page").toBeLessThanOrEqual(during.vh - 2);
    expect(during.buttonTappable, "a tap at Detener's centre reaches it").toBe(true);
  });

  // Wrong behaviour: the relief is decided against a pinch-zoomed viewport. Zoomed in to twice the size
  // a reader sees half the page, Detener is outside that half, and the sentence they zoomed in on is
  // taken away. No layout can serve a zoomed viewport; the page is judged as it is unzoomed.
  test("a reader who pinch-zooms during a take keeps the cue", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, "es");
    await open(page, SONG);
    await startTake(page);
    const before = await facts(page);
    expect(before.relief).toBe("");
    expect(before.cue.h, "the cue is shown").toBeGreaterThanOrEqual(12);
    // What a browser reports at twice the size: half the height, scale 2. Headless browsers have no
    // pinch, so the page is handed these numbers; the app reads window.visualViewport on every fit.
    await page.evaluate(() => {
      const zoomed = {
        width: innerWidth / 2,
        height: innerHeight / 2,
        scale: 2,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
        addEventListener() {},
        removeEventListener() {}
      };
      Object.defineProperty(window, "visualViewport", { configurable: true, get: () => zoomed });
      window.dispatchEvent(new Event("resize"));
    });
    await settle(page);
    const during = await facts(page);
    expect(await page.evaluate(() => window.visualViewport.scale), "the premise: the page reads as zoomed").toBe(2);
    expect(during.relief, "nothing yields to a zoomed viewport").toBe("");
    expect(during.cue.h, "the cue is still shown").toBeGreaterThanOrEqual(12);
  });

  for (const run of [
    { lang: "es", name: "Spanish" },
    { lang: "en", name: "English" }
  ]) {
    // Wrong behaviour: the cue is dropped during every take, also where the take fits with it.
    test(`a take that fits keeps its cue, ${run.name} (a tall page, 390x844)`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await ready(page, run.lang);
      await open(page, SONG);
      await startTake(page);
      const during = await facts(page);
      expect(during.scrollY).toBe(0);
      expect(reachable(during), "Detener is on the page").toBe(true);
      expect(during.relief).toBe("");
      expect(during.cue.h, "the cue is still shown").toBeGreaterThanOrEqual(12);
    });
  }

  // Wrong behaviour: the cue is dropped to lift Empezar too, before anyone has read it. A page this short
  // scrolls to Empezar (decision cross-01), as a 320 px wide phone does today.
  test("before a take nothing yields: on a page 12 px too short for Empezar the cue is still shown", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await ready(page, "es");
    await open(page, SONG);
    const tight = await tightestPage(page, 375);
    await page.setViewportSize({ width: 375, height: tight - 12 });
    await settle(page);
    const before = await facts(page);
    expect(before.button.bottom, "the premise: Empezar ends under this page").toBeGreaterThan(before.vh);
    expect(before.relief).toBe("");
    expect(before.cue.h, "the cue is shown").toBeGreaterThanOrEqual(12);
  });

  // Wrong behaviour: a class lesson's strip (its cue is the lesson's live instruction, so it has no
  // fixed sentence to give up) grows at Empezar and takes Detener under the page: in chord hold, in
  // Spanish, at 375x629 in DejaVu Sans it grew from 127 to 316 px and Detener ended 0.3 px under it
  // (CI, 2c6ab6e). How much a strip grows depends on the font, so the strip is given 300 px more
  // during the take (stripGrowsAtEmpezar), above its words: whatever the font, Detener would end
  // under a 375x629 page.
  // One test a lesson: the list is fixed, so each gets its own budget, its own line in the flake report, and its
  // own place in the shards. As one loop of six it took 223 s of its 240 s on main's macOS runner (ledger, 23).
  for (const id of ["s29-m-scale", "s31-melody-memory", "s32-chord-hold", "s33-harmony-line", "s34-i-to-a", "s35-twang-ney"]) {
    test(`a class lesson's strip that grows at Empezar scrolls inside it, ${id}: Detener is on the page and the strip's cue can be scrolled to`, async ({ page }) => {
      test.setTimeout(LESSON_MS);
      await page.setViewportSize({ width: 375, height: 629 });
      await ready(page, "es");
      await stripGrowsAtEmpezar(page);
      await open(page, id);
      await startTake(page);
      // The strip fills in at Empezar and the rail observer answers it on the next frame or two.
      await expect.poll(async () => (await facts(page)).relief, { message: `${id}: the strip gave way`, timeout: 4000 }).toBe("strip");
      await settle(page);
      const during = await facts(page);
      const s = await wheelToCue(page);
      expect(during.relief, `${id}: the strip still gives way`).toBe("strip");
      expect(during.scrollY, `${id}: the page did not scroll`).toBe(0);
      expect(reachable(during), `${id}: Detener ${Math.round(during.button?.top)}..${Math.round(during.button?.bottom)} on a ${during.vh} px page`).toBe(true);
      expect(during.button.bottom, `${id}: Detener ends on the page`).toBeLessThanOrEqual(during.vh - 2);
      expect(s.scrolls, `${id}: the strip that gave way scrolls`).toBe(true);
      expect(s.cueInView, `${id}: scrolled down, its cue is in view`).toBe(true);
    });
  }

  // Control: on a tall page nothing gives way, the strip is whole and does not scroll.
  test("a class lesson's strip on a tall page (390x844) keeps its height during a take", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, "es");
    await open(page, "s32-chord-hold");
    await startTake(page);
    const during = await facts(page);
    expect(during.relief).toBe("");
    expect(reachable(during)).toBe(true);
    const scrolls = await page.evaluate(() => { const c = document.getElementById("stage-coach"); return c.scrollHeight > c.clientHeight + 1; });
    expect(scrolls).toBe(false);
  });

  for (const run of [
    { lang: "es", name: "Spanish, iPhone mini (375x629)", width: 375, height: 629 },
    { lang: "en", name: "English, iPhone mini (375x629)", width: 375, height: 629 },
    { lang: "es", name: "Spanish, iPhone 11 Pro (375x635)", width: 375, height: 635 }
  ]) {
    // The sizes the fault was measured at, with the words as this machine's font draws them: which of
    // these takes need the relief differs from font to font, the outcome does not. Wrong behaviour: any
    // pitch exercise whose rail gains a row during the take loses Detener under the page.
    test(`every pitch exercise, ${run.name}: where Empezar was on the page, Detener is too`, async ({ browser, page: first }) => {
      test.setTimeout(TEST_BASE_MS);
      await ready(first, run.lang);
      const pitch = (await catalogue(first)).filter((e) => e.pitch && e.takes).map((e) => e.id);
      expect(pitch.length, "the catalogue has pitch exercises").toBeGreaterThanOrEqual(8);
      // A budget for each exercise, named in the step that runs out, and a test budget that grows with the
      // catalogue: one 240 s budget for the whole loop ran out on a macOS runner 40 % slower than main's, with 35 of
      // the 36 pages done (docs/issues/nightly-flakes-2026-12.md, 23)
      test.setTimeout(TEST_BASE_MS + pitch.length * EXERCISE_AVG_MS);
      const lost = [];
      let judged = 0;
      for (const id of pitch) {
        await test.step(id, async () => {
          const page = await freshPage(browser, run);
          try {
            await ready(page, run.lang);
            await open(page, id);
            const before = await facts(page);
            if (!reachable(before)) return;
            judged += 1;
            await startTake(page);
            let during = await facts(page);
            // A row that arrived this very frame is answered on the next one: look again before judging.
            if (!reachable(during)) {
              await settle(page);
              during = await facts(page);
            }
            if (during.scrollY !== 0 || !reachable(during)) {
              lost.push(`${id}: Detener ${Math.round(during.button?.top)}..${Math.round(during.button?.bottom)} on a ${during.vh} px page, scrolled ${during.scrollY}`);
            }
          } finally {
            await page.context().close();
          }
        }, { timeout: EXERCISE_STEP_MS });
      }
      // Not vacuous: at these sizes Empezar is on the page in most pitch exercises, whatever the font.
      expect(judged, "pitch exercises whose Empezar was on the page").toBeGreaterThanOrEqual(Math.ceil(pitch.length / 2));
      expect(lost).toEqual([]);
    });
  }
});

test.describe("landscape-beside: a picture is whole on a phone on its side", () => {
  test.use({ hasTouch: true });

  /** What is wrong with a picture stage on a page on its side; empty when nothing is. */
  function pictureFaults(f, { takes }) {
    const bad = [];
    if (f.cut > 2) bad.push(`cut by ${f.cut} px`);
    if (f.panelOverCorner > 0) bad.push(`over the status corner (${f.panelOverCorner} px²)`);
    const covered = f.cornerParts.filter((p) => !p.tappable).map((p) => p.id);
    if (covered.length) bad.push(`covers ${covered.join(", ")}`);
    if (f.vz && f.vz.h < 83) bad.push(`picture ${Math.round(f.vz.h)} px high, under its 84`);
    if (f.tightLabels.length) bad.push(`words wider than their button: ${f.tightLabels.join(", ")}`);
    if (f.panel && f.panel.w < 0.75 * f.stage.w) bad.push(`panel ${Math.round(f.panel.w)} px of a ${Math.round(f.stage.w)} px stage`);
    if (takes && !reachable(f)) bad.push(`${f.live ? "Detener" : "Empezar"} off the page (${Math.round(f.button?.bottom)} of ${f.vh})`);
    return bad;
  }

  for (const size of [
    { name: "Pixel 5 (802x293)", width: 802, height: 293 },
    { name: "Pixel 9 (756x308)", width: 756, height: 308 },
    { name: "iPhone 12 mini (712x325)", width: 712, height: 325 },
    { name: "iPhone SE (568x320)", width: 568, height: 320 }
  ]) {
    // Wrong behaviour: the picture sits under the status row and loses 9 to 47 px; or it is whole but
    // squeezed beside a status row that kept its width; or it lies over the pill and the clock; or a
    // button beside it gives way to it and loses a letter ("oma lista" on the A/B exercise).
    test(`on opening, ${size.name} on its side: every picture is whole, beside the status corner, Empezar on the page`, async ({ page }) => {
      test.setTimeout(180000);
      await page.setViewportSize({ width: size.width, height: size.height });
      await ready(page, "es");
      const all = (await catalogue(page)).filter((e) => !e.pitch);
      const bad = [];
      let pictures = 0;
      let beside = 0;
      for (const ex of all) {
        await open(page, ex.id);
        const f = await facts(page);
        if (!f.picture) continue;
        pictures += 1;
        if (f.corner && f.panel.top < f.corner.bottom - 1) beside += 1;
        const faults = pictureFaults(f, ex);
        if (faults.length) bad.push(`${ex.id}: ${faults.join("; ")}`);
      }
      expect(pictures, "exercises that draw a picture").toBeGreaterThanOrEqual(30);
      // Not vacuous: the layout under test is the one on the page (two exercises have no clock, so no corner).
      expect(beside, "pictures that start beside the status corner").toBeGreaterThanOrEqual(pictures - 4);
      expect(bad).toEqual([]);
    });
  }

  for (const half of [0, 1]) {
    // Wrong behaviour: "En vivo" is wider than "Tiempo" and a take's picture is taller than the idle one,
    // so a layout that is whole on opening is cut, or over the status, once the take runs.
    test(`during a take, Pixel 5 (802x293) on its side, ${half ? "second" : "first"} half: every picture is whole, Detener on the page, whole again after it`, async ({ browser, page: first }) => {
      test.setTimeout(300000);
      await ready(first, "es");
      const mine = (await catalogue(first)).filter((e) => !e.pitch && e.takes).filter((_, i) => i % 2 === half);
      const bad = [];
      let pictures = 0;
      for (const ex of mine) {
        const page = await freshPage(browser, { width: 802, height: 293 });
        await ready(page, "es");
        await open(page, ex.id);
        if ((await facts(page)).picture) {
          pictures += 1;
          await startTake(page);
          const during = pictureFaults(await facts(page), ex);
          await stopTake(page);
          const f = await facts(page);
          const after = f.picture && f.cut > 2 ? [`cut by ${f.cut} px after Detener`] : [];
          if (during.length || after.length) bad.push(`${ex.id}: ${[...during, ...after].join("; ")}`);
        }
        await page.context().close();
      }
      expect(pictures, "exercises that draw a picture").toBeGreaterThanOrEqual(15);
      expect(bad).toEqual([]);
    });
  }

  // Wrong behaviour: the stage is fitted while the view is still sliding in, 5 px short, and only gets
  // its height at Empezar. On this page those 5 px are what the picture lacks on opening.
  test("on opening the stage has its resting height: nothing jumps at Empezar (Pixel 5 on its side)", async ({ page }) => {
    await page.setViewportSize({ width: 802, height: 293 });
    await ready(page, "es");
    await open(page, "s28-vocal-function");
    const before = await facts(page);
    expect(before.cut, "the picture's panel is whole on opening").toBeLessThanOrEqual(2);
    await startTake(page);
    const during = await facts(page);
    expect(Math.abs(during.stage.h - before.stage.h), `stage ${before.stage.h} px on opening, ${during.stage.h} during the take`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(during.stage.top - before.stage.top)).toBeLessThanOrEqual(0.5);
  });

  // Drift: a status word longer than today's two ("Tiempo", "En vivo"). Wrong behaviour: the picture
  // keeps the edge measured at the last fit and lies over the pill.
  test("a longer status word moves the picture over, it does not go under it", async ({ page }) => {
    await page.setViewportSize({ width: 802, height: 293 });
    await ready(page, "es");
    await open(page, "s8-breath-support");
    const before = await facts(page);
    expect(before.panelOverCorner).toBe(0);
    await page.evaluate(() => {
      document.getElementById("practice-status").textContent = "Micrófono en pausa";
    });
    await settle(page);
    const after = await facts(page);
    expect(after.corner.w, "the corner grew with its word").toBeGreaterThan(before.corner.w + 40);
    expect(after.panelOverCorner, "the picture is not over the corner").toBe(0);
    expect(after.panel.left, "the picture moved right").toBeGreaterThan(before.panel.left + 40);
    expect(after.cornerParts.filter((p) => !p.tappable)).toEqual([]);
  });

  // Drift: something else is put in a picture stage's top rail. Wrong behaviour: the picture still starts
  // at the top and lies over it. Safe behaviour: it goes back under the rail, and this test says so.
  test("anything else in the top rail puts the picture back under it", async ({ page }) => {
    await page.setViewportSize({ width: 802, height: 293 });
    await ready(page, "es");
    await open(page, "s8-breath-support");
    const before = await facts(page);
    expect(before.panel.top, "beside the corner to begin with").toBeLessThan(before.corner.bottom - 1);
    await page.evaluate(() => {
      const chip = document.createElement("div");
      chip.id = "drift-chip";
      chip.className = "hud-corner";
      chip.textContent = "Racha 3";
      chip.style.cssText = "flex: 1 1 100%; min-height: 30px;";
      const rail = document.getElementById("hud-top-rail");
      rail.style.flexWrap = "wrap";
      rail.appendChild(chip);
    });
    await settle(page);
    const after = await facts(page);
    expect(after.panelOverRail, "the picture lies over nothing in the top rail").toEqual([]);
    expect(after.panel.top, "it starts under the status row").toBeGreaterThanOrEqual(after.corner.bottom);
    // Exactly the layout from before this design, not a taller rail with the picture under it.
    expect(after.corner.h, "the status corner is one row again").toBeLessThan(48);
  });

  // Wrong behaviour: the rule reaches a folded phone's cover screen, where a picture beside the corner
  // would be about 100 px wide.
  test("not on a folded phone's cover screen (Galaxy Z Flip 6, 360x298): the picture keeps the stage's width", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 298 });
    await ready(page, "es");
    await open(page, "s8-breath-support");
    const f = await facts(page);
    expect(f.picture).toBe(true);
    expect(f.corner.h, "the status corner is one row").toBeLessThan(48);
    expect(f.panel.left - f.stage.left, "the panel starts at the stage's left edge").toBeLessThan(16);
    expect(f.panel.top, "under the status row").toBeGreaterThanOrEqual(f.corner.bottom);
  });

  // Wrong behaviour: the rule leaks to an upright phone, or to a pitch exercise on its side, whose
  // lanes need the whole width and whose status row holds the chord and the hold clock.
  test("not on an upright phone, and not on a pitch exercise on its side", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await ready(page, "es");
    await open(page, "s8-breath-support");
    const upright = await facts(page);
    expect(upright.picture).toBe(true);
    expect(upright.corner.h, "upright: the status corner is one row").toBeLessThan(48);
    expect(upright.panel.top, "upright: the picture is under the status row").toBeGreaterThanOrEqual(upright.corner.bottom);

    await page.setViewportSize({ width: 802, height: 293 });
    await open(page, "s9-pitch-match");
    const lanes = await facts(page);
    expect(lanes.picture).toBe(false);
    expect(lanes.corner.h, "pitch, on its side: the status corner is one row").toBeLessThan(48);
    const canvas = await page.locator("#pitch-canvas").boundingBox();
    expect(canvas.y, "the lanes start under the status row").toBeGreaterThanOrEqual(lanes.corner.bottom);
    expect(reachable(lanes), "Empezar is on the page").toBe(true);
  });
});
