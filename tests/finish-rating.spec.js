/**
 * Finishing and rating a practice, chosen in the A/B review:
 *
 *  - rating (one-tap feel rating): after a take the card asks "¿Cómo te fue?",
 *    shows the time sung against the step's own length, and one tap on
 *    Fácil / Normal / Me costó saves the take. The sliders and notes wait
 *    under "Más detalles"; "Salir sin puntuar" keeps the practice unrated.
 *    Inside a routine the minutes are scored against the step's length.
 *  - exercise-end (finish with one-tap rating): when a single exercise's clock
 *    reaches 00:00 the practice is recorded, the mic stops and the same card
 *    asks how it went.
 *  - The take's recording lives in the same card, in reach: it used to sit
 *    under the sticky stage.
 *
 * The card's automatic ending and its closed "Más detalles" are muted under
 * vt_e2e so other specs keep their form; these tests opt in with vt_rate_e2e.
 */
const { test, expect } = require("@playwright/test");
const { tapFloorLimit } = require("./helpers/tap-floor");
const { clickAtRest } = require("./helpers/e2e");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const NOW = "2026-09-23T10:00:00-05:00";
const TODAY = "2026-09-23";

function ledger(dayKeys) {
  const days = {};
  dayKeys.forEach((k) => {
    days[k] = { sec: 240, n: 2, ex: ["s4-lip-trills"] };
  });
  return { v: 1, days, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true };
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: string, rateOn?: boolean, viewport?: { width: number, height: number } }} opts
 */
async function boot(page, opts = {}) {
  if (opts.viewport) await page.setViewportSize(opts.viewport);
  await page.clock.install({ time: new Date(NOW) });
  await page.addInitScript(
    ({ lang, rateOn, days }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "singing" }));
        sessionStorage.setItem("vt_e2e", "1");
        sessionStorage.setItem("vt_stepdone_e2e", "1");
        if (rateOn) sessionStorage.setItem("vt_rate_e2e", "1");
        if (!sessionStorage.getItem("vt_seeded")) {
          sessionStorage.setItem("vt_seeded", "1");
          localStorage.setItem("vt_days_v1", JSON.stringify(days));
        }
      } catch {
        /* ignore */
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      async function fakeGUM() {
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
      }
      if (!navigator.mediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", { value: {}, configurable: true });
      }
      navigator.mediaDevices.getUserMedia = fakeGUM;
      if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = fakeGUM;
    },
    { lang: opts.lang || "es", rateOn: opts.rateOn !== false, days: ledger(["2026-09-20", "2026-09-21", "2026-09-22"]) }
  );
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTSession);
  await page.clock.runFor(500);
}

const live = (page) => page.evaluate(() => !!window.VTApp.getState().practiceLive);

async function start(page) {
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => live(page), { timeout: 10000 }).toBe(true);
}

/**
 * Start the open exercise and run its clock out. The clock is shortened to
 * `sec`, still past the practice credit (45 s at most), and most of it is
 * jumped over rather than ticked through: painting every frame of a pitch
 * step for a minute takes minutes of real time.
 */
async function runOut(page, sec = 50) {
  await page.evaluate((n) => (window.VTApp.getState().timer.remaining = n), sec);
  await start(page);
  await page.clock.fastForward((sec - 5) * 1000);
  await page.clock.runFor(5600);
}

async function openSingle(page, id) {
  await page.evaluate((x) => window.VTApp.openExercise(x), id);
  await page.clock.runFor(300);
}

/** Today's practice record and the exercise's saved takes. */
const records = (page, id) =>
  page.evaluate(
    ({ id, today }) => {
      const days = JSON.parse(localStorage.getItem("vt_days_v1") || "{}").days || {};
      const hist = window.VTStorage.getProgress()?.[id]?.history || [];
      return {
        day: days[today] || null,
        takes: hist.length,
        score: hist[0]?.score ?? null,
        auto: !!hist[0]?.auto,
        metrics: hist[0]?.metrics || null,
        feel: hist[0]?.feel || null
      };
    },
    { id, today: TODAY }
  );

/**
 * The whole rating card is on screen: its top no lower than 45% of it (or as
 * high as the end of the page allows) and its bottom above the fold.
 *
 * A pictured exercise (s4, s27) keeps its after-Stop review whole on screen
 * instead, since that is what the question is answered from; the card follows
 * below it. There the check is the review first, then the card after the
 * learner's own scroll.
 */
async function cardInView(page, { cardFirst = false } = {}) {
  // The reveal runs on the next frame (a faked clock here) and scrolls smoothly.
  await page.clock.runFor(100);
  const review = page.locator("#mode-focus .mode-panel.has-viz.is-replay, #mode-hud .mode-panel.has-viz.is-replay");
  // After Stop a picture's review comes first; "Calificar" asks for the card itself
  if (!cardFirst && (await review.count())) {
    const vh = await page.evaluate(() => innerHeight);
    await expect
      .poll(async () => {
        const r = await review.first().boundingBox();
        return r.y >= 0 && r.y + r.height <= vh + 1;
      }, { message: "the picture's review stays on screen" })
      .toBe(true);
    await page.evaluate(() => {
      const c = document.querySelector("#metrics-card").getBoundingClientRect();
      window.scrollBy(0, c.top - Math.min(innerHeight * 0.45, innerHeight - c.height - 8));
    });
  }
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const r = document.querySelector("#metrics-card").getBoundingClientRect();
          const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
          return (r.top <= innerHeight * 0.45 + 2 || atEnd) && r.bottom <= innerHeight;
        }),
      { timeout: 5000 }
    )
    .toBe(true);
  return page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const chrome = Math.max(
      ...[...document.querySelectorAll(".app-header, .exercise-header-compact")].map((e) => e.getBoundingClientRect().bottom)
    );
    const q = r("#rate-q");
    const btns = [...document.querySelectorAll(".rate-btn")].map((b) => {
      const x = b.getBoundingClientRect();
      const hit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
      return { onTop: hit === b, h: x.height };
    });
    return { qBelowChrome: q.top >= chrome - 1, btns };
  });
}

test.describe("Rating: one tap after a take", () => {
  test("a guided step: Calificar opens the one-tap card; Normal saves once against the step's own length", async ({ page }) => {
    await boot(page);
    await page.locator("#btn-next-step").click();
    await page.clock.runFor(400);
    await runOut(page, 35);
    const recorded = await records(page, "s4-lip-trills");
    expect(recorded.takes).toBe(1);
    expect(recorded.auto).toBe(true);
    const n0 = recorded.day.n;

    await page.locator("#btn-step-done-rate").click();
    await expect(page.locator("#step-done")).toBeHidden();
    await expect(page.locator("#metrics-card")).not.toHaveClass(/collapsed/);
    await expect(page.locator("#rate-q")).toHaveText("¿Cómo te fue?");
    await expect(page.locator("#rate-q")).toBeFocused();
    // The step is 1:30 and it ran out.
    await expect(page.locator("#rate-time")).toHaveText("Tiempo: 1:30 de 1:30 ✓");
    await expect(page.locator(".rate-btn")).toHaveText(["Fácil", "Normal", "Me costó"]);
    await expect(page.locator(".rate-btn[aria-pressed='true']")).toHaveCount(0);
    await expect(page.locator("#rate-note")).toHaveText("Un toque guarda la toma.");
    // Inside the routine the way out goes on, and the big "Siguiente
    // ejercicio" no longer competes with the answers.
    await expect(page.locator("#btn-rate-skip")).toHaveText("Seguir sin puntuar");
    await expect(page.locator("#structured-nav")).toBeHidden();
    // The sliders wait under "Más detalles".
    await expect(page.locator("#rate-more")).not.toHaveAttribute("open", "");
    await expect(page.locator("#btn-complete")).toBeHidden();
    const geo = await cardInView(page, { cardFirst: true });
    expect(geo.qBelowChrome).toBe(true);
    geo.btns.forEach((b) => {
      expect(b.onTop).toBe(true);
      expect(b.h).toBeGreaterThanOrEqual(tapFloorLimit(44));
    });

    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator('.rate-btn[data-feel="ok"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#score-result")).toBeVisible();
    // The minutes 5/5 and the tap's 3/5, each once: 8.0. The tap no longer
    // answers the three sliders too (gap 6: 5+3+3+3 of 20 read 7.0).
    await expect(page.locator("#score-result .score-big")).toHaveText("8.0 / 10");
    await expect(page.locator("#score-result")).toContainText("Cómo te fue: Normal");
    // Minutes are full marks for a full 1:30 step, not 2/5 against 5 minutes.
    const minutes = page.locator("#score-result .breakdown li").first();
    await expect(minutes).toContainText("1:30 de 1:30 ✓");
    await expect(minutes.locator("strong")).toHaveText("5/5");
    await expect(page.locator("#rate-note")).toContainText("Guardado: 8.0 / 10");
    await expect(page.locator("#btn-rate-skip")).toBeHidden();
    await expect(page.locator("#ps-routine-next")).toBeVisible();
    // The way on follows the score, not the breakdown, and is brought on
    // screen (on the next frame, then a smooth scroll).
    expect(
      await page.evaluate(() => {
        const list = document.querySelector("#score-result .breakdown");
        const next = document.querySelector("#post-session-next");
        return !!(next.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING);
      })
    ).toBe(true);
    await page.clock.runFor(100);
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const b = document.querySelector("#ps-routine-next").getBoundingClientRect();
            return b.top >= 0 && b.bottom <= window.innerHeight;
          }),
        { timeout: 5000 }
      )
      .toBe(true);

    // One take, rated in place; the day counted once.
    let after = await records(page, "s4-lip-trills");
    expect(after.takes).toBe(1);
    expect(after.score).toBe(8);
    expect(after.auto).toBe(false);
    expect(after.day.n).toBe(n0);
    // Stored values keep their shape: plain numbers as strings, English ids.
    // The sliders nobody moved stay unrated (""), not the tap's 3 (gap 6).
    expect(after.metrics).toEqual({ duration: "2", ease: "", steadiness: "", transfer: "" });

    // A mis-tap is changed in place.
    await page.locator('.rate-btn[data-feel="easy"]').click();
    await expect(page.locator("#score-result .score-big")).toHaveText("10.0 / 10");
    await expect(page.locator('.rate-btn[data-feel="easy"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.rate-btn[data-feel="ok"]')).toHaveAttribute("aria-pressed", "false");
    after = await records(page, "s4-lip-trills");
    expect(after.takes).toBe(1);
    expect(after.score).toBe(10);
    expect(after.day.n).toBe(n0);
    // The routine moved one step, not two.
    expect(await page.evaluate(() => window.VTSession.get().index)).toBe(1);

    await page.locator("#ps-routine-next").click();
    await page.clock.runFor(400);
    expect(await page.evaluate(() => window.VTApp.getState().exercise?.id)).toBe("s27-lip-trill-solfege");
    await expect(page.locator("#metrics-card")).toHaveClass(/collapsed/);
    await expect(page.locator("#structured-nav")).toBeVisible();
  });

  test("Seguir sin puntuar in a routine keeps the practice unrated and opens the next step", async ({ page }) => {
    await boot(page);
    await page.locator("#btn-next-step").click();
    await page.clock.runFor(400);
    await runOut(page, 35);
    await page.locator("#btn-step-done-rate").click();
    await page.locator("#btn-rate-skip").click();
    await page.clock.runFor(400);
    expect(await page.evaluate(() => window.VTApp.getState().exercise?.id)).toBe("s27-lip-trill-solfege");
    const r = await records(page, "s4-lip-trills");
    expect(r.takes).toBe(1);
    expect(r.score).toBe(null);
    expect(r.auto).toBe(true);
  });

  test("a single exercise at 00:00: the mic stops, the practice is recorded, and the card asks how it went", async ({ page }) => {
    await boot(page);
    await openSingle(page, "s4-lip-trills");
    await runOut(page);
    const st = await page.evaluate(() => ({
      live: window.VTApp.getState().practiceLive,
      engine: !!window.VTApp.getState().practice?.running,
      pill: document.querySelector("#practice-status").textContent
    }));
    expect(st).toEqual({ live: false, engine: false, pill: "Tiempo" });
    await expect(page.locator("#step-done")).toBeHidden();
    await expect(page.locator("#metrics-card")).not.toHaveClass(/collapsed/);
    await expect(page.locator("#rate-done")).toHaveText("¡Listo! Se acabó el tiempo y el micrófono se apagó.");
    await expect(page.locator("#rate-q")).toBeFocused();
    await expect(page.locator("#rate-time")).toHaveText("Tiempo: 5:00 de 5:00 ✓");
    await expect(page.locator("#btn-rate-skip")).toHaveText("Salir sin puntuar");
    // At 00:00 the answers come first, even on a pictured exercise (after a
    // Stop, the review still does): the stage filled the screen and left them
    // below the fold.
    const geo = await cardInView(page, { cardFirst: true });
    expect(geo.btns.every((b) => b.onTop)).toBe(true);
    // The rating is the next step: Empezar steps back to "Otra vez" and the
    // guide steps aside, so the answers sit under the stage.
    await expect(page.locator("#btn-practice-start")).toHaveText("↻ Otra vez");
    await expect(page.locator("#view-exercise .guide-card")).toBeHidden();
    // Nothing looks chosen before the learner chooses.
    await expect(page.locator(".rate-btn[aria-pressed='true']")).toHaveCount(0);
    for (const b of await page.locator(".rate-btn").all()) await expect(b).not.toBeFocused();

    const r = await records(page, "s4-lip-trills");
    expect(r.takes).toBe(1);
    expect(r.day.ex).toContain("s4-lip-trills");
    const n0 = r.day.n;

    // Keyboard: the answers are the next stop after the question.
    await page.keyboard.press("Tab");
    await expect(page.locator('.rate-btn[data-feel="easy"]')).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.locator('.rate-btn[data-feel="ok"]')).toHaveAttribute("aria-pressed", "true");
    // The minutes 5/5 and "Normal" 3/5 (gap 6: the tap no longer answers the sliders)
    await expect(page.locator("#score-result .score-big")).toHaveText("8.0 / 10");
    const after = await records(page, "s4-lip-trills");
    expect(after.takes).toBe(1);
    expect(after.day.n).toBe(n0);
  });

  // Review of QA-92 (RV-TAKE-2): the card, drawn again when a take goes live, kept the step's "¡Listo! Se acabó el
  // tiempo y el micrófono se apagó" above the live take's note, with Detener on screen and the microphone on again.
  test("Otra vez after the clock ran out, unrated: the live take's card drops the step's ¡Listo!", async ({ page }) => {
    await boot(page);
    await openSingle(page, "s4-lip-trills");
    await runOut(page);
    await expect(page.locator("#rate-done"), "control: the card says the time ran out").toHaveText("¡Listo! Se acabó el tiempo y el micrófono se apagó.");
    await expect(page.locator("#btn-practice-start")).toHaveText("↻ Otra vez");
    await start(page);
    await expect(page.locator("#rate-done")).toBeHidden();
    await expect(page.locator("#rate-note")).toHaveText("Cuando termines, toca cómo te fue.");
  });

  test("Salir sin puntuar outside a routine goes home and counts the practice once", async ({ page }) => {
    await boot(page);
    await openSingle(page, "s4-lip-trills");
    await runOut(page);
    const n0 = (await records(page, "s4-lip-trills")).day.n;
    await page.locator("#btn-rate-skip").click();
    await page.clock.runFor(400);
    await expect(page.locator("#view-home")).toHaveClass(/active/);
    const r = await records(page, "s4-lip-trills");
    expect(r.takes).toBe(1);
    expect(r.score).toBe(null);
    expect(r.day.n).toBe(n0);
    // Leaving did not ask the leave question on top of it.
    await expect(page.locator("#leave-modal")).toBeHidden();
  });

  test("Detener before the end: the card opens with the time sung so far; Más detalles saves the sliders and notes once", async ({ page }) => {
    await boot(page);
    await openSingle(page, "s4-lip-trills");
    await start(page);
    await page.clock.fastForward(38000);
    await page.clock.runFor(2000);
    // From the keyboard: Detener hides itself and hands focus to the question.
    await page.locator("#btn-practice-stop").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#metrics-card")).not.toHaveClass(/collapsed/);
    await expect(page.locator("#rate-q")).toBeFocused();
    await expect(page.locator("#rate-done")).toBeHidden();
    await expect(page.locator("#rate-time")).toHaveText(/^Tiempo: 0:4\d de 5:00$/);
    await cardInView(page);

    await page.locator("#rate-more > summary").click();
    await expect(page.locator("#rate-more")).toHaveAttribute("open", "");
    await expect(page.locator("#btn-complete")).toHaveText("Guardar con estos detalles");
    // The clock has the minutes; the field is for practice it never saw.
    await expect(page.locator("#m-duration")).toBeHidden();
    await expect(page.locator("#m-ease")).toBeVisible();
    // From the keyboard (trusted keys): a script's fill() is not the learner's own rating
    await page.locator("#m-ease").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#m-ease")).toHaveValue("4");
    await page.locator("#m-notes").fill("Mandíbula suelta");
    await page.locator("#btn-complete").click();
    await expect(page.locator("#score-result")).toBeVisible();
    await expect(page.locator(".rate-btn[aria-pressed='true']")).toHaveCount(0);
    await expect(page.locator("#score-result")).not.toContainText("Cómo te fue");
    const r = await records(page, "s4-lip-trills");
    expect(r.takes).toBe(1);
    expect(r.metrics.ease).toBe("4");
    expect(r.metrics.duration).toBe("1");
    // Saved before the practice credit was due: one take, counted once.
    expect(r.day.n).toBe(1);
  });

  test("Puntuar ahora on the way out lands on the question; one tap saves and goes on", async ({ page }) => {
    await boot(page);
    await openSingle(page, "s4-lip-trills");
    await start(page);
    await page.clock.fastForward(50000);
    await page.clock.runFor(500);
    await page.locator("#btn-back-home").click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#leave-modal")).toBeHidden();
    await expect(page.locator("#rate-q")).toBeFocused();
    // "Puntuar ahora" asks for the card itself (cardFirst), on main too: once
    // the scroll settles the review is above the screen. The review-first
    // check only passed when it read the page before that scroll had run.
    await cardInView(page, { cardFirst: true });
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await page.clock.runFor(600);
    await expect(page.locator("#view-home")).toHaveClass(/active/);
    const r = await records(page, "s4-lip-trills");
    expect(r.takes).toBe(1);
    expect(r.day.n).toBe(1);
    // "Me costó" is kept as the take's answer, not copied into each slider as 2 (gap 6)
    expect(r.metrics).toMatchObject({ ease: "", steadiness: "", transfer: "" });
    expect(r.feel).toBe("hard");
  });

  test("the header's tour on an exercise leaves it the way Back does, asking first", async ({ page }) => {
    await boot(page, { viewport: { width: 1280, height: 800 } });
    const view = () => page.evaluate(() => window.VTApp.getState().view);
    const tour = async () => {
      if (!(await page.locator("#btn-tour").isVisible())) await page.locator("#btn-help").click();
      await page.locator("#btn-tour").click();
      await page.clock.runFor(1000);
    };
    // Nothing worth keeping yet: the exercise closes and the tour starts.
    await openSingle(page, "s4-lip-trills");
    await tour();
    await expect(page.locator(".tour-card")).toBeVisible();
    expect(await view()).toBe("home");
    await page.keyboard.press("Escape");
    await expect(page.locator(".tour-card")).toBeHidden();

    // Practice worth keeping: it asks. Staying keeps the mic on and starts no tour.
    await openSingle(page, "s4-lip-trills");
    await start(page);
    await page.clock.fastForward(50000);
    await page.clock.runFor(500);
    expect(await live(page)).toBe(true);
    await tour();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-cancel").click();
    await expect(page.locator("#leave-modal")).toBeHidden();
    await page.clock.runFor(500);
    await expect(page.locator(".tour-card")).toBeHidden();
    expect(await live(page)).toBe(true);
    expect(await view()).toBe("exercise");

    // Descartar: the mic stops and the practice still counts, then the tour.
    await tour();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-discard").click();
    await page.clock.runFor(1000);
    await expect(page.locator(".tour-card")).toBeVisible();
    expect(await live(page)).toBe(false);
    expect(await view()).toBe("home");
    expect((await records(page, "s4-lip-trills")).day).not.toBeNull();
  });

  test("the header's guide on an exercise opens beside it: the take keeps running", async ({ page, context }) => {
    await boot(page, { viewport: { width: 1280, height: 800 } });
    const dialogs = [];
    page.on("dialog", (d) => {
      dialogs.push(d.type());
      d.dismiss().catch(() => {});
    });
    await openSingle(page, "s4-lip-trills");
    await start(page);
    await page.clock.fastForward(50000);
    await page.clock.runFor(500);
    if (!(await page.locator("#link-guide").isVisible())) await page.locator("#btn-help").click();
    const [guide] = await Promise.all([
      context.waitForEvent("page", { timeout: 5000 }),
      page.locator("#link-guide").click()
    ]);
    // A new tab's url() is "" (then about:blank) until its first navigation
    // commits, so read it after the navigation rather than at the event.
    await guide.waitForURL(/\/guide\.html/, { timeout: 10000 });
    expect(guide.url()).toContain("/guide.html");
    await guide.close();
    // The exercise did not ask to be left, because it was not.
    expect(dialogs).toEqual([]);
    expect(page.url()).toContain("#ejercicio/s4-lip-trills");
    expect(await live(page)).toBe(true);
    expect((await records(page, "s4-lip-trills")).takes).toBe(0);
    // Elsewhere it is an ordinary link in the same tab.
    await page.locator("#btn-nav-home").click();
    await page.locator("#leave-discard").click();
    await page.clock.runFor(500);
    await expect(page.locator("#view-home")).toHaveClass(/active/);
    await expect(page.locator("#link-guide")).not.toHaveAttribute("target", /.+/);
  });

  test("a count nobody asked for is not scored as zero: Fácil reads as Fácil", async ({ page }) => {
    await boot(page);
    // Pace variation: two self-ratings and a count of key slowdowns.
    await openSingle(page, "v14-pace-variation");
    await page.locator("#btn-toggle-metrics").click();
    // Before this integrity fix, a no-Start click fabricated a 10/10 and a
    // streak day. Preserve that concrete negative test before the valid take.
    await page.locator('.rate-btn[data-feel="easy"]').click();
    await expect(page.locator("#score-result")).toBeHidden();
    expect((await records(page, "v14-pace-variation")).takes).toBe(0);
    await start(page);
    await page.clock.fastForward(16000);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="easy"]'));
    await expect(page.locator("#score-result .score-big")).toHaveText("10.0 / 10");
    await expect(page.locator("#score-result")).toContainText("Cómo te fue: Fácil");
    const row = page.locator("#score-result .breakdown li", { hasText: "Sin registrar" });
    await expect(row).toContainText("no cuenta");
    await expect(row.locator("strong")).toHaveText("—");
  });

  test("the take's recording is in the card, in view and in reach, on a phone, a desktop and a phone on its side", async ({ page }) => {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
      // A phone on its side: the question and answers come first; the take is
      // one short scroll below them, never under the stage or the header.
      { width: 844, height: 390, short: true }
    ]) {
      await boot(page, { viewport: { width: viewport.width, height: viewport.height } });
      await openSingle(page, "v1-diction");
      await page.evaluate(() => (document.querySelector("#chk-auto-record").checked = true));
      await start(page);
      // MediaRecorder hands over its data on its own clock.
      await page.waitForTimeout(1200);
      await page.clock.fastForward(28000);
      await page.clock.runFor(2000);
      await page.locator("#btn-practice-stop").click();
      const save = page.locator("#btn-save-rec");
      await expect(save).toHaveText("Guardar en historial");
      await expect(page.locator("#btn-discard-rec")).toHaveText("Descartar");
      await expect(page.locator("#metrics-card #playback-area audio")).toHaveCount(1);
      if (viewport.short) {
        await page.clock.runFor(100);
        // v1 is pictured: its review stays on screen, the answers are a scroll below
        const review = page.locator("#mode-focus .mode-panel.has-viz.is-replay");
        if (await review.count()) {
          await page.clock.runFor(100);
          await expect
            .poll(async () => {
              const r = await review.boundingBox();
              return r.y >= 0 && r.y + r.height <= viewport.height + 1;
            }, { message: "the picture's review stays on screen" })
            .toBe(true);
          // the learner's scroll: the answers just under the sticky chrome
          await page.evaluate(() => {
            const chrome = Math.max(...[...document.querySelectorAll(".app-header, .exercise-header-compact")].map((e) => e.getBoundingClientRect().bottom));
            window.scrollTo({ top: scrollY + document.querySelector(".rate-row").getBoundingClientRect().top - chrome - 8, behavior: "instant" });
          });
        }
        await expect
          .poll(() =>
            page.evaluate(() =>
              [...document.querySelectorAll(".rate-btn")].every((b) => {
                const x = b.getBoundingClientRect();
                return x.bottom <= innerHeight && document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2) === b;
              })
            )
          )
          .toBe(true);
        await save.scrollIntoViewIfNeeded();
      } else {
        await cardInView(page);
      }
      const hit = await page.evaluate(() => {
        const out = {};
        for (const sel of ["#playback-area audio", "#btn-save-rec", "#btn-discard-rec"]) {
          const el = document.querySelector(sel);
          const b = el.getBoundingClientRect();
          const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          out[sel] = { inView: b.top >= 0 && b.bottom <= innerHeight, onTop: at === el || el.contains(at) };
        }
        const stage = document.querySelector("#highway-stage").getBoundingClientRect();
        const s = document.querySelector("#btn-save-rec").getBoundingClientRect();
        out.clearOfStage = s.top >= stage.bottom || s.bottom <= stage.top;
        return out;
      });
      expect(hit, `${viewport.width}x${viewport.height}`).toEqual({
        "#playback-area audio": { inView: true, onTop: true },
        "#btn-save-rec": { inView: true, onTop: true },
        "#btn-discard-rec": { inView: true, onTop: true },
        clearOfStage: true
      });
      await save.click();
      await expect(save).toHaveText("Guardada en historial ✓");
      await expect(save).toBeDisabled();
      await page.evaluate(() => sessionStorage.removeItem("vt_seeded"));
    }
  });

  test("an exercise that always records its take shows ⏺ Grabarme ticked; elsewhere the learner's choice is kept", async ({ page }) => {
    await boot(page);
    const box = page.locator("#chk-auto-record");
    const opt = page.locator("#opt-auto-record");
    // v1: recording is the learner's choice, off until they tick it
    await openSingle(page, "v1-diction");
    await expect(box).not.toBeChecked();
    await expect(box).toBeEnabled();
    await expect(box).toHaveAccessibleDescription("");
    // v10 records every take, whatever the box says: the box says so
    await openSingle(page, "v10-power-pause");
    await expect(opt).toBeVisible();
    await expect(box).toBeChecked();
    await expect(box).toBeDisabled();
    await expect(opt).toHaveAttribute("title", /graba siempre la toma/);
    // …to a screen reader too, which does not read the label's title
    await expect(box).toHaveAccessibleDescription(/graba siempre la toma/);
    await start(page);
    await page.waitForTimeout(1200);
    await page.clock.runFor(2000);
    await page.locator("#btn-practice-stop").click();
    // The take is offered, not saved: keeping it is the learner's tap
    await expect(page.locator("#btn-save-rec")).toHaveText("Guardar en historial");
    // Back on v1 the box is the learner's again, as they left it
    await openSingle(page, "v1-diction");
    await expect(box).not.toBeChecked();
    await expect(box).toBeEnabled();
    await expect(opt).not.toHaveAttribute("title", /graba/);
    await expect(box).toHaveAccessibleDescription("");
    await box.check();
    await openSingle(page, "v10-power-pause");
    await openSingle(page, "v1-diction");
    await expect(box, "a tick the learner chose survives the exercise that forced one").toBeChecked();
    await openSingle(page, "v10-power-pause");
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(opt).toHaveAttribute("title", /always records the take/);
    await expect(box).toHaveAccessibleDescription(/always records the take/);
  });

  test("the written guide says some exercises always record, and keeping the take is still the learner's", async ({ page }) => {
    await page.goto(`${BASE}/guide.html`);
    // The recording point under "Guardar, puntuar y el historial", in each
    // language. It leads with what is the learner's choice, keeping the take:
    // a lead of "recording is optional" contradicted "some exercises always record".
    // Plain strings: they match across the line breaks of the HTML source
    const es = page.locator("#guardar + p + ul > li").first();
    await expect(es.locator("strong")).toHaveText("Guardar tu grabación");
    await expect(es).not.toContainText("es opcional");
    await expect(es).toContainText("algunos ejercicios graban siempre la toma");
    await expect(es).toContainText("decides si la guardas");
    const en = page.locator("#guardar-en + p + ul > li").first();
    await expect(en.locator("strong")).toHaveText("Keeping your recording");
    await expect(en).not.toContainText("is optional");
    await expect(en).toContainText("some exercises always record the take");
    await expect(en).toContainText("you decide whether to save it");
  });

  test("English reads in its own words", async ({ page }) => {
    await boot(page, { lang: "en" });
    await openSingle(page, "s4-lip-trills");
    await runOut(page);
    await expect(page.locator("#rate-done")).toHaveText("Done! Time’s up, and the microphone is off.");
    await expect(page.locator("#rate-q")).toHaveText("How did it go?");
    await expect(page.locator("#rate-time")).toHaveText("Time: 5:00 of 5:00 ✓");
    await expect(page.locator(".rate-btn")).toHaveText(["Easy", "OK", "Hard"]);
    await expect(page.locator("#rate-note")).toHaveText("One tap saves this take.");
    await expect(page.locator("#rate-more > summary")).toHaveText("More details");
    await expect(page.locator("#btn-rate-skip")).toHaveText("Leave without rating");
    const text = await page.locator("#rate").innerText();
    expect(text).not.toMatch(/Cómo|Tiempo|Fácil|Normal|costó|toque|detalles|puntuar|Listo/);
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await expect(page.locator("#score-result")).toContainText("How it went: Hard");
    await expect(page.locator("#rate-note")).toContainText("Saved:");
  });

  test("a language switch mid-take changes the words, not the take: the mic, the clock and Stop stay", async ({ page }) => {
    await boot(page, { viewport: { width: 1280, height: 800 } });
    await openSingle(page, "s4-lip-trills");
    await start(page);
    await page.clock.fastForward(20000);
    await page.clock.runFor(500);
    const clocks = () =>
      page.evaluate(() => ({ sung: window.VTApp.getPracticedSec(), left: window.VTApp.getState().timer.remaining }));
    const before = await clocks();
    const esTitle = await page.locator("#ex-title").textContent();
    await page.locator("#btn-lang").click();
    await page.clock.runFor(500);
    expect(await live(page)).toBe(true);
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
    await expect(page.locator("#btn-practice-start")).toBeHidden();
    await expect(page.locator("#practice-status")).toHaveText(await page.evaluate(() => VTI18n.t("practice.live")));
    await expect(page.locator("#ex-title")).not.toHaveText(esTitle);
    await expect(page.locator("#btn-back-home")).toHaveText(await page.evaluate(() => VTI18n.t("ex.backPractice")));
    // The time keeps counting as practice, and the clock does not start over.
    await page.clock.fastForward(5000);
    await page.clock.runFor(500);
    const after = await clocks();
    expect(after.sung - before.sung).toBeGreaterThan(5);
    expect(after.left).toBeLessThan(before.left - 5);
  });

  test("a language switch after Stop keeps the take's recording, its Save and the time sung", async ({ page }) => {
    await boot(page, { viewport: { width: 1280, height: 800 } });
    await openSingle(page, "v1-diction");
    await page.evaluate(() => (document.querySelector("#chk-auto-record").checked = true));
    await start(page);
    // MediaRecorder hands over its data on its own clock.
    await page.waitForTimeout(1200);
    await page.clock.fastForward(28000);
    await page.clock.runFor(2000);
    await page.locator("#btn-practice-stop").click();
    await expect(page.locator("#btn-save-rec")).toHaveText("Guardar en historial");
    const timer = await page.locator("#timer-display").textContent();
    await page.locator("#btn-lang").click();
    await page.clock.runFor(500);
    await expect(page.locator("#metrics-card #playback-area audio")).toHaveCount(1);
    await expect(page.locator("#btn-save-rec")).toHaveText("Save to history");
    await expect(page.locator("#btn-discard-rec")).toHaveText("Discard");
    await expect(page.locator("#rate-time")).toContainText("Time:");
    await expect(page.locator("#timer-display")).toHaveText(timer);
    await expect(page.locator("#practice-status")).toHaveText(await page.evaluate(() => VTI18n.t("practice.ready")));
    // Rated, its score card follows a switch back too: the same score and ways on, in Spanish.
    await page.locator('.rate-btn[data-feel="easy"]').click();
    const card = page.locator("#score-result");
    await expect(card).toContainText("How it went: Easy");
    const score = await card.locator(".score-big").textContent();
    const buttons = await card.locator("button").count();
    await page.locator("#btn-lang").click();
    await page.clock.runFor(500);
    await expect(card).toBeVisible();
    await expect(card).toContainText("Cómo te fue: Fácil");
    await expect(card).toContainText(await page.evaluate(() => VTI18n.t("toast.sessionEncourage")));
    await expect(card.locator(".score-big")).toHaveText(score);
    await expect(card.locator("button")).toHaveCount(buttons);
    expect(await card.innerText()).not.toMatch(/How it went|Easy|Not rated|Not counted|intention| of \d+:\d\d/);
  });

  test("muted under automation without the opt-in: the mic still stops, the form stays open for other specs", async ({ page }) => {
    await boot(page, { rateOn: false });
    await openSingle(page, "s4-lip-trills");
    await runOut(page);
    expect(await live(page)).toBe(false);
    await expect(page.locator("#metrics-card")).toHaveClass(/collapsed/);
    expect((await records(page, "s4-lip-trills")).takes).toBe(1);
    await page.locator("#btn-toggle-metrics").click();
    await expect(page.locator("#rate-more")).toHaveAttribute("open", "");
    await expect(page.locator("#btn-complete")).toBeVisible();
  });
});

// Audit of PR #67, ask 1: the coach's weakest-skill tip ranks the learner's own ratings and the microphone's
// estimates apart and leaves out what rates no skill (js/value-pulse.js), which it can only do if each take keeps
// who gave each 1–5 rating (js/app.js takeRatedBy: self, tap, mode, game, picture; a slider left at 3 has none).
test.describe("Rating: where a 1–5 rating came from", () => {
  /** The newest saved take of `id`: how many there are, its values and who gave each rating. */
  const newest = (page, id) =>
    page.evaluate((x) => {
      const h = window.VTStorage.getProgress()?.[x]?.history || [];
      return { takes: h.length, metrics: h[0]?.metrics || null, ratedBy: h[0]?.ratedBy };
    }, id);

  /**
   * `ms` of voiced pitch `cents` off the target fed to the pitch game alone, as the picture feeds it (≤100 ms a frame).
   * Fed while the take is live: a rating reads the take's game as its Stop kept it (state.rate.pitch, QA-86).
   */
  const feedGame = (page, ms, cents) =>
    page.evaluate(
      ({ ms, cents }) => {
        const g = window.VTApp.getState().pitchGame;
        for (let t = 0; t < ms; t += 100) g.tick(cents, true, 100);
        return g.totalMs;
      },
      { ms, cents }
    );

  /**
   * `ms` of voice on the picture's own target, in 50 ms frames, fed to the pitch picture alone while a take runs:
   * the engine reports that pitch (practice.scoringPitch) and the game is unhooked meanwhile.
   */
  const feedPicture = (page, ms) =>
    page.evaluate((ms) => {
      const st = window.VTApp.getState();
      const v = st.pitchViz;
      const game = v.game;
      const own = Object.prototype.hasOwnProperty.call(st.practice, "scoringPitch");
      const was = st.practice.scoringPitch;
      v.game = null;
      st.practice.scoringPitch = () => v.targetFreq;
      for (let t = 0; t < ms; t += 50) {
        v.lastIngestAt = performance.now() - 50;
        v.pushFrame(v.targetFreq, v.targetFreq);
      }
      if (own) st.practice.scoringPitch = was;
      else delete st.practice.scoringPitch;
      v.game = game;
      return v.getSnapshotMetrics().voicedMs;
    }, ms);

  /** Sing 20 s of the open exercise into the silent test mic: the take is long enough to rate. */
  async function take20(page) {
    await start(page);
    await page.clock.fastForward(20000);
    await page.clock.runFor(500);
  }

  /** Open `id` and sing a first take of 20 s. */
  async function silentTake(page, id) {
    await boot(page);
    await openSingle(page, id);
    await take20(page);
  }

  /** The mode's own Stop result with `patches` added: what a sung take would measure, as the test mic sings nothing. */
  const patchStop = (page, patches) =>
    page.evaluate((extra) => {
      const mode = window.VTApp.getState().modeInstance;
      if (!mode || typeof mode.onStop !== "function") return false;
      const own = mode.onStop.bind(mode);
      mode.onStop = (ctx) => {
        const r = own(ctx) || {};
        return { ...r, patches: { ...(r.patches || {}), ...extra } };
      };
      return true;
    }, patches);

  async function openDetails(page) {
    if (!(await page.locator("#rate-more").evaluate((d) => d.open))) await page.locator("#rate-more > summary").click();
  }

  test("a rating the mode measured is kept as the mode's, a one-tap answer rates no slider, and the learner's own keys make it theirs", async ({ page }) => {
    // Dynamic swells: pitch steadiness (the mode measures it) and dynamic control (the learner's)
    await silentTake(page, "s11-dynamics");
    // practice-modes.js: pitchStable from the cents at each swell's peak
    expect(await patchStop(page, { pitchStable: 2 }), "the exercise's mode is live").toBe(true);
    await page.locator("#btn-practice-stop").click();
    await expect(page.locator("#m-pitchStable")).toHaveValue("2");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    let take = await newest(page, "s11-dynamics");
    expect(take.takes).toBe(1);
    // Steadiness stayed the mode's; the one tap rated no slider, so dynamic control is unrated (gap 6)
    expect(take.metrics).toMatchObject({ pitchStable: "2", dynamicControl: "" });
    // Wrong (before): no source at all; then the tap's 3 written into dynamic control as a rating of it
    expect(take.ratedBy).toEqual({ pitchStable: "mode" });

    // The learner disagrees and moves the slider with the keyboard: now it is their rating
    await openDetails(page);
    await page.locator("#m-pitchStable").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#m-pitchStable")).toHaveValue("3");
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    take = await newest(page, "s11-dynamics");
    // Rated again in place: one take, its steadiness the learner's 3
    expect(take.takes).toBe(1);
    expect(take.metrics).toMatchObject({ pitchStable: "3", dynamicControl: "" });
    expect(take.ratedBy).toEqual({ pitchStable: "self" });
  });

  test("a pitch match keeps its own measure at save: the game's hit rate never writes over it", async ({ page }) => {
    await silentTake(page, "s9-pitch-match");
    // The accuracy and spread a take of three locked notes would add (practice-modes.js pitchMatch)
    await patchStop(page, { accuracy: 4, precision: 5 });
    // The game heard a second and a half, all of it 300 cents off: its own reading would be 2 and 2
    expect(await feedGame(page, 1500, 300)).toBe(1500);
    await page.locator("#btn-practice-stop").click();
    await expect(page.locator("#m-accuracy")).toHaveValue("4");
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    const take = await newest(page, "s9-pitch-match");
    expect(take.takes).toBe(1);
    // Wrong (before): { accuracy: "2", precision: "2" }, the mode's measure replaced by the game's at every save
    expect(take.metrics).toMatchObject({ accuracy: "4", precision: "5" });
    expect(take.ratedBy).toEqual({ accuracy: "mode", precision: "mode" });

    // Take 2, in which the mode measured nothing: the game's second and a half, in tune, still never rates a
    // pitch match's own skills. Only the mode measures them, so with no measure they stay unrated.
    await take20(page);
    expect(await feedGame(page, 1500, 0)).toBe(1500);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="hard"]'));
    await page.clock.runFor(300);
    const second = await newest(page, "s9-pitch-match");
    expect(second.takes).toBe(2);
    // Wrong: { accuracy: "5", precision: "2" } saved as the game's, an estimate where only the mode measures
    expect(second.metrics).toMatchObject({ accuracy: "", precision: "" });
    expect(second.ratedBy.accuracy).toBeUndefined();
    expect(second.ratedBy.precision).toBeUndefined();
  });

  test("the pitch game's reading is an estimate only from a second of voice heard", async ({ page }) => {
    await silentTake(page, "s3-song-stanzas");
    await page.locator("#btn-practice-stop").click();
    // Precondition: the silent mic gave the game and the picture nothing
    expect(await page.evaluate(() => [window.VTApp.getState().pitchGame.totalMs, window.VTApp.getState().pitchViz.getSnapshotMetrics().voicedMs])).toEqual([0, 0]);
    // The picture still running at the tap (as when Stop did not reach it): save reads its idle 0 cents
    await page.evaluate(() => (window.VTApp.getState().pitchRunning = true));
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    let take = await newest(page, "s3-song-stanzas");
    // Wrong (before): accuracy "2" from the game, or "5" from the picture's idle 0 cents, saved as an estimate
    expect(take.metrics).toMatchObject({ accuracy: "", closure: "" });
    expect(take.ratedBy).toEqual({});

    // Take 2: half a second of voice, in tune, is still too little to estimate from
    await take20(page);
    expect(await feedGame(page, 500, 0)).toBe(500);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="hard"]'));
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(2);
    expect(take.metrics).toMatchObject({ accuracy: "" });
    expect(take.ratedBy.accuracy).toBeUndefined();

    // Control, take 3: a second and a half in tune is an estimate, 5 of 5, and it is saved as the game's
    await take20(page);
    expect(await feedGame(page, 1500, 0)).toBe(1500);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="hard"]'));
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(3);
    expect(take.metrics).toMatchObject({ accuracy: "5", closure: "" });
    expect(take.ratedBy).toEqual({ accuracy: "game" });
  });

  test("the pitch picture's reading needs the same second of voice, and a one-tap answer leaves an estimate alone", async ({ page }) => {
    // The picture's reading reaches the sliders when a save finds it still running (stopPitchViz): a real Stop
    // stops it without one (haltTake), so each take here leaves it running at the tap, as the tests above do
    const keepPictureRunning = () => page.evaluate(() => (window.VTApp.getState().pitchRunning = true));
    await boot(page);
    await openSingle(page, "s3-song-stanzas");
    await start(page);
    // Half a second of voice heard by the picture alone: one voiced frame's spread used to read 5 of 5
    expect(await feedPicture(page, 500)).toBe(500);
    await page.clock.fastForward(20000);
    await page.clock.runFor(500);
    await page.locator("#btn-practice-stop").click();
    await keepPictureRunning();
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await expect(page.locator("#score-result")).toBeVisible();
    let take = await newest(page, "s3-song-stanzas");
    // Wrong: { accuracy: "picture" }, an estimate from half a second
    expect(take.metrics).toMatchObject({ accuracy: "", closure: "" });
    expect(take.ratedBy).toEqual({});

    // Control, a second take: a second and a half on the picture is an estimate
    await start(page);
    expect(await feedPicture(page, 1500)).toBe(1500);
    await page.clock.fastForward(20000);
    await page.clock.runFor(500);
    await page.locator("#btn-practice-stop").click();
    await keepPictureRunning();
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(2);
    expect(take.ratedBy).toEqual({ accuracy: "picture" });
    const estimate = take.metrics.accuracy;
    expect(await page.locator("#m-accuracy").inputValue()).toBe(estimate);
    // "Me costó" now: the tap rates no slider, and the picture's estimate of accuracy stands
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(2);
    // Wrong: { accuracy: "2" } rated by the tap, the whole take's feel written over a measure of one skill
    expect(take.metrics).toMatchObject({ accuracy: estimate, closure: "" });
    expect(take.ratedBy).toEqual({ accuracy: "picture" });
  });

  test("a second take in the same open starts unrated: the first take's estimate is never saved as the second's", async ({ page }) => {
    // One tap: s11's mode measured steadiness at 2 in take 1
    await silentTake(page, "s11-dynamics");
    await patchStop(page, { pitchStable: 2 });
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="ok"]'));
    await expect(page.locator("#score-result")).toBeVisible();
    expect((await newest(page, "s11-dynamics")).ratedBy).toEqual({ pitchStable: "mode" });
    // Take 2, silent: the mode measures nothing
    await take20(page);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator('.rate-btn[data-feel="easy"]'));
    await page.clock.runFor(300);
    let take = await newest(page, "s11-dynamics");
    expect(take.takes).toBe(2);
    // Wrong (review): { pitchStable: "2" } saved again as the mode's, a third "take" of a measure made once
    expect(take.metrics).toMatchObject({ pitchStable: "", dynamicControl: "" });
    expect(take.ratedBy).toEqual({});

    // Through "Más detalles": s3's game heard take 1, 300 cents off
    await openSingle(page, "s3-song-stanzas");
    await take20(page);
    expect(await feedGame(page, 1500, 300)).toBe(1500);
    await page.locator("#btn-practice-stop").click();
    await openDetails(page);
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    // The sliders nobody rated are saved unrated ("", not their starting 3) and listed as rated by no one
    expect(take.metrics).toMatchObject({ accuracy: "2", closure: "" });
    expect(take.ratedBy).toEqual({ accuracy: "game" });
    // Take 2, silent, saved with the sliders untouched
    await take20(page);
    await page.locator("#btn-practice-stop").click();
    await openDetails(page);
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(2);
    // Wrong (review): { accuracy: "2", ratedBy: { accuracy: "game" } } from a take the game never heard
    expect(take.metrics).toMatchObject({ accuracy: "", closure: "" });
    expect(take.ratedBy).toEqual({});
  });

  test("a second take in the same open starts with no count and no effort answer: a silent take 2 never carries take 1's", async ({ page }) => {
    // Harmony line: take 1 heard 6 notes in tune and the learner felt effort 7
    await silentTake(page, "s33-harmony-line");
    await patchStop(page, { harmonyNotes: 6, effort: 7 });
    await page.locator("#btn-practice-stop").click();
    await openDetails(page);
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    let take = await newest(page, "s33-harmony-line");
    // Control: take 1's count and answer are saved
    expect(take.metrics).toMatchObject({ harmonyNotes: "6", effort: "7" });
    // Take 2, silent: the lesson hears no note, and nobody answers the effort question
    await take20(page);
    await page.locator("#btn-practice-stop").click();
    await openDetails(page);
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    take = await newest(page, "s33-harmony-line");
    expect(take.takes).toBe(2);
    // Wrong (the audit's coach review): { harmonyNotes: "6", effort: "7" } again, a count the mode only ever raises
    expect(take.metrics.harmonyNotes ?? "", "no notes heard in take 2").toBe("");
    expect(take.metrics.effort ?? "", "take 2's effort is unanswered").toBe("");
  });

  test("the learner's own correction of an estimate stands at save, and through a one-tap answer", async ({ page }) => {
    await silentTake(page, "s3-song-stanzas");
    // The game heard a second and a half, 300 cents off: its reading would be 2
    expect(await feedGame(page, 1500, 300)).toBe(1500);
    await page.locator("#btn-practice-stop").click();
    await openDetails(page);
    await page.locator("#m-accuracy").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#m-accuracy")).toHaveValue("5");
    await page.locator("#btn-complete").click();
    await page.clock.runFor(300);
    let take = await newest(page, "s3-song-stanzas");
    // Wrong (review, before this change too): { accuracy: "2" }, the game writing last at save
    expect(take.metrics).toMatchObject({ accuracy: "5" });
    expect(take.ratedBy).toEqual({ accuracy: "self" });
    await expect(page.locator("#m-accuracy")).toHaveValue("5");
    // A one-tap answer after it rates no slider and leaves the learner's own rating
    await page.locator('.rate-btn[data-feel="hard"]').click();
    await page.clock.runFor(300);
    take = await newest(page, "s3-song-stanzas");
    expect(take.takes).toBe(1);
    expect(take.metrics).toMatchObject({ accuracy: "5", closure: "" });
    expect(take.ratedBy).toEqual({ accuracy: "self" });
  });
});

/**
 * Red team round 2 of QA-86: after a Save, Empezar starts a new take on the step's whole clock, and "30 s más" on
 * the step's done card went through the same Empezar. Rated from the card while the done card was still up, the
 * step's 30 s ran 1:30. Without a rating the button keeps its old meaning: 30 more seconds of the same take.
 */
test.describe("30 s más after a rating", () => {
  /** Mínimo's first step (1:30): 20 s and Detener, which opens the card; then Empezar until the step runs out. */
  async function stepDoneWithCardOpen(page) {
    await boot(page);
    await page.locator("#btn-next-step").click();
    await page.clock.runFor(400);
    await start(page);
    await page.clock.fastForward(20000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    await expect(page.locator("#rate-q"), "control: Detener opened the rating card").toBeVisible();
    await start(page);
    await runClockOut(page);
    await expect(page.locator("#step-done"), "control: the step ran out").toBeVisible();
  }

  /** Run the live take's clock to 00:00, jumping over most of it. */
  async function runClockOut(page) {
    const left = await page.evaluate(() => window.VTApp.getState().timer.remaining);
    await page.clock.fastForward(Math.max(0, left - 5) * 1000);
    await page.clock.runFor(5600);
    await expect.poll(() => live(page)).toBe(false);
  }

  /** The take now live has 30 s on its clock, not the step's 1:30. */
  async function thirtySecondsOnTheClock(page) {
    const left = await page.evaluate(() => window.VTApp.getState().timer.remaining);
    expect(left, "the clock runs the 30 s asked for").toBeLessThanOrEqual(30);
    expect(left).toBeGreaterThan(27);
    await expect(page.locator("#timer-display")).toHaveText(/^00:(30|29|28)$/);
  }

  test("rated at the step's end, 30 s más runs 30 s, and the card measures those 30 s", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: the step was saved").toContainText("Guardado");
    await expect(page.locator("#step-done"), "control: its done card is still up").toBeVisible();
    await page.locator("#btn-step-done-more").click();
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
    await runClockOut(page);
    await expect(page.locator("#step-done"), "control: the 30 s ran out").toBeVisible();
    // Red team round 3 (UX3-2): under "¡Listo!" the card said "Primero pulsa Empezar y practica 15 s más", with no
    // time, until Calificar drew it, though one tap on it saves the 30 s just sung. It is drawn when the take stops.
    await expect(page.locator("#rate-time"), "30 s of the 30 s asked for, not 1:30 of 1:30").toHaveText("Tiempo: 0:30 de 0:30 ✓");
    await expect(page.locator("#rate-note")).toHaveText("Un toque guarda la toma.");
    await expect(page.locator("#rate-sum"), "and the take's own words, which a silent stop kept").toBeVisible();
    await page.locator("#btn-step-done-rate").click();
    await expect(page.locator("#rate-time"), "Calificar draws the same").toHaveText("Tiempo: 0:30 de 0:30 ✓");
  });

  /**
   * Red team round 3 (RT3-TM-3): the order that keeps the old clock off the new take's card (QA-89) had no test.
   * The card is read while the 30 s más Start waits on the microphone and while its take runs: no time, and no
   * "Primero pulsa Empezar" for a Start already pressed (UX3-1). A tap in the wait asks for the take's 15 s.
   */
  test("rated, then 30 s más waits on the microphone: the card is the new take's through the wait and the take", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await rateOk(page);
    await moreWhileTheMicWaits(page);
    await expect(page.locator("#rate-time"), "not the saved take's time against the new clock").toBeHidden();
    await expect(page.locator("#rate-note")).toHaveText("Cuando termines, toca cómo te fue.");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "the new take's 15 s, not Empezar again").toHaveText("Faltan 15 s para que cuente como práctica: sigue un poco más.");
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
    await expect(page.locator("#rate-time")).toBeHidden();
    await expect(page.locator("#rate-note")).toHaveText("Cuando termines, toca cómo te fue.");
  });

  /**
   * The microphone answers only when the test says so (`__releaseMic`), or refuses (`deny`). `__restoreMic` puts
   * back the one that answers at once.
   */
  async function holdMic(page, { deny = false } = {}) {
    await page.evaluate((refuse) => {
      const md = navigator.mediaDevices;
      const orig = md.getUserMedia.bind(md);
      window.__restoreMic = () => {
        md.getUserMedia = orig;
        MediaDevices.prototype.getUserMedia = orig;
      };
      const held = (c) => new Promise((r) => (window.__releaseMic = () => r(orig(c))));
      const refused = () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
      md.getUserMedia = refuse ? refused : held;
      MediaDevices.prototype.getUserMedia = md.getUserMedia;
    }, deny);
  }

  /** Press 30 s más with the microphone held: its Start waits. */
  async function moreWhileTheMicWaits(page) {
    await holdMic(page);
    await page.locator("#btn-step-done-more").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    expect(await page.evaluate(() => window.VTApp.getState().practiceStarting), "control: the Start waits").toBe(true);
  }

  /** Rate the last take Normal from the card under the step. */
  async function rateOk(page) {
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: the step was saved").toContainText("Guardado");
  }

  test("rated while 30 s más waits on the microphone, the take still runs 30 s", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await moreWhileTheMicWaits(page);
    await rateOk(page);
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
  });

  /**
   * Review of QA-89 (TR-1): the 30 s were kept on the open until a take went live. A 30 s más Start stopped on its
   * way left them there, and the next Empezar after a Save, a take of its own, ran 30 s measured against 0:30.
   */
  test("30 s más stopped while the microphone opens: after a rating, Empezar runs the step's whole 1:30", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await moreWhileTheMicWaits(page);
    await page.locator("#btn-session-pause").click();
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceStarting), "control: Pausar stopped the Start").toBe(false);
    await rateOk(page);
    await page.evaluate(() => window.__restoreMic());
    await start(page);
    const left = await page.evaluate(() => window.VTApp.getState().timer.remaining);
    expect(left, "the step's whole clock, not the 30 s of a Start that never went live").toBeGreaterThan(85);
    await expect(page.locator("#timer-display")).toHaveText(/^01:(30|29|28)$/);
    await page.clock.fastForward(10000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    // The page's clock runs on while the test reads it, so a second either way
    await expect(page.locator("#rate-time"), "10 s of the step's 1:30, not of 0:30").toHaveText(/^Tiempo: 0:1[01] de 1:30$/);
  });

  /**
   * Red team round 4 (RT4-TAKE-2): a language switch rebuilds an open nothing has run in yet, as this one is once its
   * 30 s más Start stopped on its way, and the rebuild filled the clock with the step's 1:30 while the open kept the
   * 30 s as its length. Empezar ran 1:30, and the card, the leave question and the practice credit measured it
   * against 0:30: "0:45 de 0:30 ✓" with 0:44 on the clock. A switch changes the words, not the take: the 30 s stay.
   * `switchLang`: whether the language is switched before Empezar (without it, the control).
   */
  async function moreStoppedOnItsWayThenEmpezar(page, switchLang) {
    await stepDoneWithCardOpen(page);
    await rateOk(page);
    await moreWhileTheMicWaits(page);
    await page.locator("#btn-session-pause").click();
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceStarting), "control: Pausar stopped the Start").toBe(false);
    await expect(page.locator("#timer-display"), "control: the 30 s more on the clock").toHaveText("00:30");
    if (switchLang) {
      await page.locator("#btn-lang").click();
      await expect.poll(() => page.evaluate(() => document.documentElement.lang), "control: the page is in English").toMatch(/^en/);
      await expect(page.locator("#timer-display"), "the switch changes the words, not the clock").toHaveText("00:30");
    }
    await page.evaluate(() => window.__restoreMic());
    await start(page);
    await thirtySecondsOnTheClock(page);
    await page.clock.fastForward(20000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    const left = await page.evaluate(() => window.VTApp.getState().timer.remaining);
    expect(left, "the clock ran the 30 s: about 10 s left").toBeLessThanOrEqual(11);
  }

  test("rated, 30 s más stopped on its way, then a language switch: Empezar runs the 30 s, and the card measures them", async ({ page }) => {
    await moreStoppedOnItsWayThenEmpezar(page, true);
    // The page's clock runs on while the test reads it, so a second either way
    await expect(page.locator("#rate-time"), "20 s of the 30 s the clock ran").toHaveText(/^Time: 0:(19|20|21) of 0:30$/);
  });

  test("control: rated, 30 s más stopped on its way, no switch: Empezar runs the 30 s, and the card measures them", async ({ page }) => {
    await moreStoppedOnItsWayThenEmpezar(page, false);
    await expect(page.locator("#rate-time")).toHaveText(/^Tiempo: 0:(19|20|21) de 0:30$/);
  });

  /**
   * The boundary of that fix: a Start the microphone refused ends on the notice, not by a stop, and Reintentar is
   * the same 30 s más asked again. A rating given meanwhile does not take them away.
   */
  test("control: 30 s más the microphone refused runs 30 s on Reintentar, after a rating", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    // "Piano automático" off (it sits in the stage's piano options, out of view on this step): nothing plays
    // without the microphone, so the refused Start stops on the notice instead of going on with the piano
    await page.evaluate(() => {
      const auto = document.querySelector("#chk-auto-piano");
      auto.checked = false;
      auto.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await holdMic(page, { deny: true });
    await page.locator("#btn-step-done-more").click();
    await expect(page.locator("#btn-mic-retry"), "control: the microphone was refused").toBeVisible();
    expect(await page.evaluate(() => window.VTApp.getState().practiceStarting), "control: the Start is over").toBe(false);
    await rateOk(page);
    await page.evaluate(() => window.__restoreMic());
    await page.locator("#btn-mic-retry").click();
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
  });

  /**
   * Review of QA-89 (TR-2): the 30 s were the open's length after the 30 s take had run out. Empezar at 00:00 fills
   * the step's clock again, as everywhere else, and the card, the leave question and the practice credit still
   * measured that 1:30 against 0:30: "1:15 de 0:30 ✓" with 0:45 left on the clock.
   */
  test("30 s más after a rating, run out, then Empezar: the card measures the 1:30 the clock runs", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await rateOk(page);
    await page.locator("#btn-step-done-more").click();
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
    await runClockOut(page);
    await expect(page.locator("#step-done"), "control: the 30 s ran out").toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#step-done")).toBeHidden();
    await start(page);
    await expect(page.locator("#timer-display"), "control: Empezar at 00:00 fills the step's clock").toHaveText(/^01:(30|29|28)$/);
    await page.clock.fastForward(45000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => live(page)).toBe(false);
    // 30 s, then 45 s of the step's clock (a second either way: the page's clock runs on while the test reads it),
    // against the 1:30 that ran
    await expect(page.locator("#rate-time")).toHaveText(/^Tiempo: 1:1[56] de 1:30$/);
  });

  test("control: not rated, 30 s más is 30 more seconds of the same take", async ({ page }) => {
    await stepDoneWithCardOpen(page);
    await page.locator("#btn-step-done-more").click();
    await expect.poll(() => live(page)).toBe(true);
    await thirtySecondsOnTheClock(page);
    await runClockOut(page);
    await page.locator("#btn-step-done-rate").click();
    // 20 s, the step's other 1:10, then 30 s: the time sung after 00:00 is held, against the step's length.
    await expect(page.locator("#rate-time")).toHaveText("Tiempo: 2:00 de 1:30 ✓");
  });
});
