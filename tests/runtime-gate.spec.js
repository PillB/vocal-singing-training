/**
 * Opening an exercise before its runtime has come (js/runtime-loader.js, js/app.js forceOpenExercise).
 *
 * The exercise runtime (the practice modes, their scenes, the pitch visualizer: js/bundles/practice.js) is not part
 * of the first load: it is fetched once the app is ready, or at once when an exercise is opened. Here its answer is
 * held, refused or let through by the test, so each case below is the one a slow or failing line makes.
 *
 * Wrong behaviours rejected:
 *  - Start on screen before the runtime that answers it has run (a press that does nothing, or throws);
 *  - an address that opens an exercise (#ejercicio/<id>) let go of the boot hold before the exercise is drawn: the
 *    home shows, then the exercise replaces it;
 *  - an open that waits in silence (no word that the exercise is loading), or that fails in silence;
 *  - a failed runtime never asked for again: no exercise opens until a reload;
 *  - two opens asked for while waiting landing in the wrong order (the first asked lands last), or an open still
 *    landing after the visitor went to another page;
 *  - the intro tour started over an exercise the address asked for;
 *  - the runtime fetched in the first load's way, or for a visitor who asked to save data before anything needs it;
 *  - a runtime of another build than the page (a deploy since the tab was opened) run against the old app, or
 *    reported as a failed line and asked for again at every open, where only a reload helps.
 *
 * The voice-type finder's dialog ships in the runtime too (js/voice-finder.js); its button is drawn with the home
 * (js/voice-entry.js). Wrong behaviours rejected there:
 *  - no button, or a button without the result kept, until the runtime has come;
 *  - a press before then that does nothing, waits in silence, or says an exercise is loading;
 *  - a finder and an exercise both waiting, so the one asked for first lands over the other, or a finder still
 *    opening over the page the visitor went to meanwhile;
 *  - a finder that fails, or is of another build, said as an exercise's failure, or not said at all;
 *  - the intro tour started while the finder an address asked for is on its way.
 *
 * The report dialog (js/reports.js) is a bundle of its own, fetched after the runtime (js/report-entry.js). Wrong
 * behaviours rejected there:
 *  - the footer's report control drawn as a bare button until the dialog has come;
 *  - a press before then that does nothing, waits in silence, or fails or meets another build in silence or in an
 *    exercise's words;
 *  - the dialog fetched beside the runtime an exercise waits for, never fetched until a press, or fetched for a
 *    visitor who asked to save data before anything needs it.
 *
 * The Spanish guides' steps and tips come with the runtime too (js/exercises-locale-es.js); the first load has each
 * exercise's catalog line (js/exercises-catalog-es.js, written from it). Wrong behaviours rejected: a Spanish catalog
 * that reads English lines until the runtime has come, and an exercise's page in Spanish with English steps.
 *
 * So do the English ones (js/exercises-guides.js), put on the exercise objects of the first load's catalog
 * (js/exercises-catalog.js; both written from js/exercises-data.js), and the finder's measurement (js/voice-type.js),
 * of which the first load keeps the names, the kept result's reading and the plans (js/voice-kept.js). Wrong
 * behaviours rejected: an English exercise's page with no steps, tips, mistakes or research; the guides on new
 * objects, so the home's lose what was set on them; and a voice plan still running called "Rutina por objetivo" on
 * its banner until the runtime has come.
 */
const { test, expect } = require("@playwright/test");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const RUNTIME = "**/js/bundles/practice.js*";
const LAPTOP = { width: 1280, height: 800 };

// A browser as a person has it: the tour opens itself only outside automation (js/tour.js shouldBlockAuto)
const PERSON_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/**
 * A visitor who has seen the tour (unless `tour`, a first visit as a person, outside the suite's quiet mode), in
 * Spanish, and the runtime's answer in the test's hands.
 */
async function visitor(browser, { tour = false, saveData = false } = {}) {
  const ctx = await browser.newContext({ viewport: LAPTOP, locale: "es-US", ...(tour ? { userAgent: PERSON_UA } : {}) });
  const page = await ctx.newPage();
  await page.addInitScript(
    ({ tour, saveData }) => {
      try {
        localStorage.setItem("vt_lang", "es");
        if (!tour) {
          localStorage.setItem("vt_tour_v1", "1");
          sessionStorage.setItem("vt_e2e", "1");
        }
        // The suite's quiet mode hides toasts; what the page says is what is tested here
        sessionStorage.setItem("vt_debug", "1");
      } catch {
        /* storage blocked: the defaults */
      }
      if (tour) Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
      if (saveData) Object.defineProperty(Navigator.prototype, "connection", { get: () => ({ saveData: true }), configurable: true });
      // Frames that showed Start while nothing could answer it, and frames that showed it at all (the control)
      window.__startEarly = 0;
      window.__startShown = 0;
      (function sample() {
        const b = document.getElementById("btn-practice-start");
        const shown = !!b && b.offsetParent !== null && document.getElementById("view-exercise")?.classList.contains("active");
        if (shown) window.__startShown++;
        if (shown && !window.VTPracticeModes) window.__startEarly++;
        requestAnimationFrame(sample);
      })();
    },
    { tour, saveData }
  );
  const runtime = { asked: 0, mode: "hold", open: null };
  let gate = new Promise((r) => (runtime.open = r));
  runtime.release = () => runtime.open();
  runtime.refuse = () => (runtime.mode = "refuse");
  runtime.pass = () => {
    runtime.mode = "pass";
    runtime.open();
  };
  await page.route(RUNTIME, async (route) => {
    runtime.asked++;
    if (runtime.mode === "refuse") return route.abort("failed");
    if (runtime.mode === "hold") await gate;
    return route.continue();
  });
  return { ctx, page, runtime };
}

// A result kept by an earlier test (js/storage.js), as the finder's own spec keeps one
const STORED_BARITONE = { status: "labelled", candidates: ["baritone", "bass"], confidence: "low", band: { low: 45, high: 65 }, center: 52, sung: true, shiftAt: 62.5, zone: "midLow", at: Date.UTC(2026, 9, 1, 12) };
const FINDER = "#vtype";
const REPORTS = "**/js/bundles/reports.js*";
const REPORT_CONTROL = ".app-footer [data-vt-report]";

/** The report dialog's bundle in the test's hands, as visitor() has the runtime's. */
async function reportsRoute(page) {
  const reports = { asked: 0, mode: "hold", open: null };
  const gate = new Promise((r) => (reports.open = r));
  reports.release = () => reports.open();
  reports.refuse = () => (reports.mode = "refuse");
  reports.pass = () => {
    reports.mode = "pass";
    reports.open();
  };
  await page.route(REPORTS, async (route) => {
    reports.asked++;
    if (reports.mode === "refuse") return route.abort("failed");
    if (reports.mode === "hold") await gate;
    return route.continue();
  });
  return reports;
}

const reportOpen = (page) => page.evaluate(() => !!window.VTReports?.isOpen?.());

const view = (page) => page.evaluate(() => window.VTApp.getState().view);
const toastText = (page) => page.evaluate(() => (document.getElementById("toast")?.hidden === false ? document.getElementById("toast").textContent.trim() : ""));
const ready = (page) => page.waitForFunction(() => document.documentElement.classList.contains("vt-boot-ready"), null, { timeout: 20000 });

test("an exercise opened before the runtime has come says it is loading, then opens, and Start is never shown before", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => !!window.VTPracticeModes), "control: the runtime has not run").toBe(false);
  await page.locator("#exercise-list .card-ex").first().click();
  await expect.poll(() => toastText(page), { message: "the page says the exercise is on its way", timeout: 3000 }).toBe("Cargando el ejercicio…");
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(true);
  expect(await view(page), "not opened without its runtime").toBe("home");
  runtime.release();
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  await expect(page.locator("#btn-practice-start")).toBeVisible();
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(false);
  await expect.poll(() => toastText(page), { message: "the loading word goes with it" }).not.toBe("Cargando el ejercicio…");
  const frames = await page.evaluate(() => ({ early: window.__startEarly, shown: window.__startShown }));
  expect(frames.shown, "control: Start was seen once it could answer").toBeGreaterThan(0);
  expect(frames.early, "frames that showed Start before the runtime had run").toBe(0);
  expect(runtime.asked, "one request, the prefetch's, shared by the open").toBe(1);
  await ctx.close();
});

test("a runtime that fails to arrive says so and keeps the page; the next open asks again and opens", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  runtime.refuse();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await expect.poll(() => toastText(page)).toBe("No se pudo cargar el ejercicio. Revisa tu conexión y vuelve a intentarlo.");
  expect(await view(page)).toBe("home");
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(false);
  const asked = runtime.asked;
  runtime.pass();
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  expect(runtime.asked, "asked again").toBe(asked + 1);
  expect(await page.evaluate(() => window.VTApp.getState().exercise.id)).toBe("s9-pitch-match");
  await ctx.close();
});

test("a prefetch still waiting when an open has failed asks for nothing, so the next open asks again on its own", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  // The page's idle moments come when the test says: the runtime's prefetch (js/runtime-loader.js) is made to come after
  // a failed open, where a request of its own on the failing line was the one the next open joined, and failed with
  await page.addInitScript(() => {
    window.__idle = [];
    window.requestIdleCallback = (f) => window.__idle.push(f);
  });
  runtime.refuse();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => window.__idle.length), "control: idle work is waiting, the runtime's prefetch among it").toBeGreaterThan(0);
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await expect.poll(() => toastText(page)).toBe("No se pudo cargar el ejercicio. Revisa tu conexión y vuelve a intentarlo.");
  expect(runtime.asked, "control: the open asked once").toBe(1);
  await page.evaluate(async () => {
    for (let round = 0; round < 5 && window.__idle.length; round++) {
      for (const f of window.__idle.splice(0)) f({ didTimeout: true, timeRemaining: () => 0 });
      await new Promise((r) => setTimeout(r, 50));
    }
    await window.VTRuntime.settled();
  });
  expect(runtime.asked, "the prefetch that came after the failed open asked for nothing").toBe(1);
  runtime.pass();
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  expect(runtime.asked, "the next open asked again").toBe(2);
  await ctx.close();
});

test("the last open asked for wins, and going to another page meanwhile cancels the open", async ({ browser }) => {
  test.setTimeout(90000);
  const { ctx, page, runtime } = await visitor(browser);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => {
    window.VTApp.openExercise("s9-pitch-match");
    window.VTApp.openExercise("v1-diction");
  });
  runtime.release();
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.VTApp.getState().exercise.id), "the second asked").toBe("v1-diction");
  await ctx.close();

  const second = await visitor(browser);
  await second.page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(second.page);
  // Not awaited: the open waits for the runtime, which is held
  await second.page.evaluate(() => {
    window.VTApp.openExercise("s9-pitch-match");
  });
  await second.page.locator("#btn-plan").click();
  expect(await view(second.page), "control: on the plan").toBe("plan");
  second.runtime.release();
  await second.page.waitForFunction(() => !!window.VTPracticeModes);
  await second.page.waitForTimeout(300);
  expect(await view(second.page), "the open asked before is not carried out").toBe("plan");
  expect(await second.page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(false);
  await second.ctx.close();
});

// The arm of the tour experiment that opens the tour by itself on a first visit, forced by the address
const AUTO_TOUR = "/?ab_tour_shape_2026_10=auto";

test("an address that opens an exercise is held until the exercise is drawn, and the tour does not start over it", async ({ browser }) => {
  test.setTimeout(90000);
  const control = await visitor(browser, { tour: true });
  control.runtime.pass();
  await control.page.goto(BASE + AUTO_TOUR, { waitUntil: "domcontentloaded" });
  await expect(control.page.locator("#tour-root"), "control: on the home, this first visit's tour opens itself").toBeVisible({ timeout: 8000 });
  await control.ctx.close();

  const { ctx, page, runtime } = await visitor(browser, { tour: true });
  await page.addInitScript(() => {
    window.__atReady = null;
    new MutationObserver((_, obs) => {
      const html = document.documentElement;
      if (!html || !html.classList.contains("vt-boot-ready")) return;
      window.__atReady = { exercise: !!document.querySelector("#view-exercise.active"), home: !!document.querySelector("#view-home.active") };
      obs.disconnect();
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
  });
  await page.goto(BASE + AUTO_TOUR + "#ejercicio/s9-pitch-match", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.documentElement.classList.contains("vt-boot-ready")), "held while the runtime is on its way").toBe(false);
  runtime.release();
  await ready(page);
  expect(await page.evaluate(() => window.__atReady), "the first view shown is the exercise").toEqual({ exercise: true, home: false });
  await page.waitForTimeout(1500);
  await expect(page.locator("#tour-root"), "no tour over the exercise the address asked for").toBeHidden();
  expect(await page.evaluate(() => location.hash)).toBe("#ejercicio/s9-pitch-match");
  await ctx.close();
});

/**
 * The tour's own check (js/tour.js maybeAutoStart: 600 ms, then somethingIsAsking) sees a runtime still on its way;
 * a runtime that comes before those 600 ms leaves only bindTour (js/app.js) to know an address asked for an exercise.
 * The page's clock stands still here, so the tour's wait ends only when the test moves it, after the exercise is drawn.
 */
async function stillClock(page) {
  await page.clock.install({ time: new Date("2026-12-01T12:00:00Z") });
  await page.clock.pauseAt(new Date("2026-12-01T12:00:01Z"));
}

test("an exercise the address asked for that comes before the tour's own wait is over: the tour does not start over it either", async ({ browser }) => {
  test.setTimeout(60000);
  const control = await visitor(browser, { tour: true });
  await stillClock(control.page);
  control.runtime.pass();
  await control.page.goto(BASE + AUTO_TOUR, { waitUntil: "domcontentloaded" });
  await control.page.waitForFunction(() => !!window.VTApp && !!window.VTTour);
  await control.page.clock.runFor(1500);
  await expect(control.page.locator("#tour-root"), "control: with the clock moved by hand, the home's first-visit tour opens itself").toBeVisible({ timeout: 8000 });
  await control.ctx.close();

  const { ctx, page, runtime } = await visitor(browser, { tour: true });
  await stillClock(page);
  await page.goto(BASE + AUTO_TOUR + "#ejercicio/s9-pitch-match", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTTour);
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading")), "control: the exercise waits for its runtime").toBe(true);
  runtime.release();
  await page.waitForSelector("#view-exercise.active", { timeout: 15000 });
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading")), "the runtime came before the tour's wait was over").toBe(false);
  await page.clock.runFor(1500);
  await expect(page.locator("#tour-root"), "no tour over the exercise the address asked for").toBeHidden();
  expect(await page.evaluate(() => location.hash)).toBe("#ejercicio/s9-pitch-match");
  await ctx.close();
});

test("the runtime is fetched after the first load is ready, never for a visitor saving data until an exercise needs it", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  runtime.pass();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.waitForFunction(() => !!window.VTPracticeModes, null, { timeout: 10000 });
  const t = await page.evaluate(() => {
    const at = (re) => performance.getEntriesByType("resource").find((e) => re.test(e.name));
    return { core: at(/bundles\/core\.js/).responseEnd, runtime: at(/bundles\/practice\.js/).startTime };
  });
  expect(t.runtime, "asked for after the core bundle had arrived").toBeGreaterThan(t.core);
  await ctx.close();

  const saving = await visitor(browser, { saveData: true });
  saving.runtime.pass();
  await saving.page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(saving.page);
  await saving.page.waitForTimeout(2500);
  expect(saving.runtime.asked, "nothing fetched before it is needed").toBe(0);
  await saving.page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await saving.page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  expect(saving.runtime.asked, "an open fetches it").toBe(1);
  await saving.ctx.close();
});

test("a runtime of another build than the page runs nothing, says the app was updated, and is not asked for again", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  let sent = null;
  // The server has a newer runtime than the page it sent: the runtime's own bytes, stamped with another build
  await page.route(RUNTIME, async (route) => {
    runtime.asked++;
    const text = await (await route.fetch()).text();
    sent = (text.match(/\["practice"\]="([0-9a-f]{16})"/) || [])[1] || null;
    return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: sent ? text.split(sent).join("ffffffffffffffff") : text });
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await expect.poll(() => toastText(page)).toBe("La app se actualizó. Recarga la página para abrir el ejercicio.");
  expect(await view(page)).toBe("home");
  expect(await page.evaluate(() => ({ modes: !!window.VTPracticeModes, viz: !!window.VTViz, practice: window.VTBuild.practice })), "none of it ran").toEqual({ modes: false, viz: false, practice: "ffffffffffffffff" });
  expect(sent, "control: the runtime as the server has it is of the page's build, so the rewrite is what skews it").toBe(await page.evaluate(() => window.VTBuild.core));
  // Said again on the next open, not left over from the first
  await page.evaluate(() => (document.getElementById("toast").textContent = ""));
  await page.locator("#exercise-list .card-ex").first().click();
  await expect.poll(() => toastText(page)).toBe("La app se actualizó. Recarga la página para abrir el ejercicio.");
  expect(runtime.asked, "not asked for again: the server would send the same").toBe(1);
  // The voice-type finder ships in the same runtime: its press says so in its own words
  await page.evaluate(() => (document.getElementById("toast").textContent = ""));
  await page.locator("#btn-voice-type").click();
  await expect.poll(() => toastText(page)).toBe("La app se actualizó. Recarga la página para abrir la prueba de voz.");
  await expect(page.locator(FINDER)).toBeHidden();
  expect(runtime.asked, "nor asked for by the finder").toBe(1);
  // Control: a reload, the runtime of the page's build sent, opens the exercise
  await page.unroute(RUNTIME);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ready(page);
  await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  await ctx.close();
});

test("the voice finder's button is drawn before the runtime, with the result kept; a press says the test is loading, then opens it", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  await page.addInitScript((r) => localStorage.setItem("vt_voice_type_v1", JSON.stringify([r])), STORED_BARITONE);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => ({ runtime: !!window.VTPracticeModes, finder: !!window.VTVoiceFinder })), "control: neither the runtime nor the dialog has run").toEqual({ runtime: false, finder: false });
  const btn = page.locator("#btn-voice-type");
  await expect(btn).toContainText("Tu voz se parece a barítono o bajo");
  await page.evaluate(() => window.VTI18n.setLang("en"));
  await expect(btn, "its words follow the language before the dialog has come").toContainText("Your voice resembles baritone or bass");
  await page.evaluate(() => window.VTI18n.setLang("es"));
  await expect(btn).toContainText("Tu voz se parece a barítono o bajo");
  await btn.click();
  await expect.poll(() => toastText(page), { message: "the page says the test is on its way", timeout: 3000 }).toBe("Cargando la prueba de voz…");
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(true);
  await expect(page.locator(FINDER), "not opened without its runtime").toBeHidden();
  // Pressed again while waiting: the same wait, and no second request
  await btn.click();
  runtime.release();
  await expect(page.locator(FINDER)).toBeVisible({ timeout: 10000 });
  await expect(page.locator("#vtype-title"), "the result kept is what opens").toContainText(/barítono/i);
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(false);
  await expect.poll(() => toastText(page), { message: "the loading word goes with it" }).not.toBe("Cargando la prueba de voz…");
  expect(runtime.asked, "one request, the prefetch's, shared by the press").toBe(1);
  await ctx.close();
});

test("a voice finder that fails to arrive says so in its own words; the next press asks again and opens", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  runtime.refuse();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.locator("#btn-voice-type").click();
  await expect.poll(() => toastText(page)).toBe("No se pudo cargar la prueba de voz. Revisa tu conexión y vuelve a intentarlo.");
  await expect(page.locator(FINDER)).toBeHidden();
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading"))).toBe(false);
  const asked = runtime.asked;
  runtime.pass();
  await page.locator("#btn-voice-type").click();
  await expect(page.locator(FINDER)).toBeVisible({ timeout: 10000 });
  expect(runtime.asked, "asked again").toBe(asked + 1);
  await ctx.close();
});

test("one open waits for the runtime at a time: the finder asked for after an exercise wins, and another page cancels a waiting finder", async ({ browser }) => {
  test.setTimeout(90000);
  const { ctx, page, runtime } = await visitor(browser);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.locator("#exercise-list .card-ex").first().click();
  await expect.poll(() => toastText(page), { timeout: 3000 }).toBe("Cargando el ejercicio…");
  await page.locator("#btn-voice-type").click();
  await expect.poll(() => toastText(page), { message: "the words are the last open's", timeout: 3000 }).toBe("Cargando la prueba de voz…");
  runtime.release();
  await expect(page.locator(FINDER)).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(500);
  expect(await view(page), "the exercise asked for first does not open under it").toBe("home");
  await expect(page.locator(FINDER)).toBeVisible();
  await ctx.close();

  const next = await visitor(browser);
  await next.page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(next.page);
  await next.page.locator("#btn-voice-type").click();
  await expect.poll(() => toastText(next.page), { timeout: 3000 }).toBe("Cargando la prueba de voz…");
  await next.page.locator("#btn-history").click();
  await next.page.waitForSelector("#view-history.active");
  expect(await next.page.evaluate(() => document.body.hasAttribute("data-runtime-loading")), "the wait is let go").toBe(false);
  await expect.poll(() => toastText(next.page), { message: "and its words with it" }).not.toBe("Cargando la prueba de voz…");
  next.runtime.release();
  await next.page.waitForFunction(() => !!window.VTVoiceFinder, null, { timeout: 10000 });
  await next.page.waitForTimeout(500);
  await expect(next.page.locator(FINDER), "no finder over the page the visitor went to").toBeHidden();
  expect(await view(next.page)).toBe("history");
  // Control: back on the home, a press opens it
  await next.page.locator("#btn-nav-home").click();
  await next.page.locator("#btn-voice-type").click();
  await expect(next.page.locator(FINDER)).toBeVisible({ timeout: 5000 });
  await next.ctx.close();
});

test("an address that opens the voice finder opens it once the runtime comes, and the tour does not start meanwhile", async ({ browser }) => {
  test.setTimeout(90000);
  const control = await visitor(browser, { tour: true });
  control.runtime.pass();
  await control.page.goto(BASE + AUTO_TOUR, { waitUntil: "domcontentloaded" });
  await expect(control.page.locator("#tour-root"), "control: on the home, this first visit's tour opens itself").toBeVisible({ timeout: 8000 });
  await control.ctx.close();

  const { ctx, page, runtime } = await visitor(browser, { tour: true });
  await page.goto(BASE + AUTO_TOUR + "#tipo-de-voz", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading")), "the finder is on its way").toBe(true);
  await expect(page.locator("#tour-root"), "no tour while the finder the address asked for is on its way").toBeHidden();
  runtime.release();
  await expect(page.locator(FINDER)).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(1000);
  await expect(page.locator("#tour-root"), "nor over it").toBeHidden();
  await ctx.close();
});

test("the report control is drawn whole before its dialog has come; a press says the form is opening, then opens it", async ({ browser }) => {
  const { ctx, page } = await visitor(browser);
  const reports = await reportsRoute(page);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => !!window.VTReports), "control: the dialog has not run (the runtime it follows is held)").toBe(false);
  expect(reports.asked, "nor been asked for").toBe(0);
  const control = page.locator(REPORT_CONTROL);
  await expect(control).toHaveText("Reportar un problema");
  const look = await control.evaluate((b) => {
    const cs = getComputedStyle(b);
    return { height: b.getBoundingClientRect().height, underline: cs.textDecorationLine, border: cs.borderTopWidth, bg: cs.backgroundColor };
  });
  expect(look, "a link in the footer's line, with the site's 44 px floor, before js/reports.js styles it").toEqual({ height: 44, underline: "underline", border: "0px", bg: "rgba(0, 0, 0, 0)" });
  await control.click();
  await expect.poll(() => toastText(page), { message: "the page says the form is on its way", timeout: 3000 }).toBe("Abriendo el formulario de reporte…");
  expect(await reportOpen(page), "not opened before it has come").toBe(false);
  expect(reports.asked, "the press asks for it").toBe(1);
  reports.release();
  await expect.poll(() => reportOpen(page), { message: "the press opens it once it has come", timeout: 10000 }).toBe(true);
  await expect.poll(() => toastText(page), { message: "the opening word goes with it" }).not.toBe("Abriendo el formulario de reporte…");
  expect(await page.evaluate(() => document.querySelector(".vt-report-overlay")?.lang), "in the page's language").toBe("es");
  await ctx.close();
});

test("a report dialog that fails to arrive says so in its own words; the next press asks again and opens it", async ({ browser }) => {
  const { ctx, page } = await visitor(browser);
  const reports = await reportsRoute(page);
  reports.refuse();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.locator(REPORT_CONTROL).click();
  await expect.poll(() => toastText(page)).toBe("No se pudo abrir el formulario de reporte. Revisa tu conexión y vuelve a intentarlo.");
  expect(await reportOpen(page)).toBe(false);
  const asked = reports.asked;
  reports.pass();
  await page.locator(REPORT_CONTROL).click();
  await expect.poll(() => reportOpen(page), { timeout: 10000 }).toBe(true);
  expect(reports.asked, "asked again").toBe(asked + 1);
  await ctx.close();
});

test("the report dialog is fetched after the runtime has come, and for a visitor saving data only on a press", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  const reports = await reportsRoute(page);
  reports.pass();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  // The runtime held past the idle wait (2 s at most, js/report-entry.js prefetch): the dialog waits for it
  await expect.poll(() => runtime.asked, { message: "the runtime is on its way" }).toBe(1);
  await page.waitForTimeout(3000);
  expect(reports.asked, "nothing asked for while the runtime is still on its way").toBe(0);
  runtime.pass();
  await page.waitForFunction(() => !!window.VTReports, null, { timeout: 15000 });
  const t = await page.evaluate(() => {
    const at = (re) => performance.getEntriesByType("resource").find((e) => re.test(e.name));
    return { runtime: at(/bundles\/practice\.js/).responseEnd, reports: at(/bundles\/reports\.js/).startTime };
  });
  expect(t.reports, "asked for once the runtime had arrived, not beside it").toBeGreaterThanOrEqual(t.runtime);
  expect(reports.asked, "without a press").toBe(1);
  await ctx.close();

  const saving = await visitor(browser, { saveData: true });
  const kept = await reportsRoute(saving.page);
  kept.pass();
  await saving.page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(saving.page);
  await saving.page.waitForTimeout(2500);
  expect(kept.asked, "nothing fetched before it is needed").toBe(0);
  await saving.page.locator(REPORT_CONTROL).click();
  await expect.poll(() => reportOpen(saving.page), { timeout: 10000 }).toBe(true);
  expect(kept.asked, "a press fetches it").toBe(1);
  await saving.ctx.close();
});

test("a report dialog already here is still the last open asked for: pressed while the finder waits, it opens and the finder does not open over it", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  const reports = await reportsRoute(page);
  reports.pass();
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  // A first press brings the dialog while the runtime is still on its way
  await page.locator(REPORT_CONTROL).click();
  await expect.poll(() => reportOpen(page), { timeout: 10000 }).toBe(true);
  await page.evaluate(() => window.VTReports.close());
  expect(await page.evaluate(() => ({ runtime: !!window.VTPracticeModes, reports: !!window.VTReports })), "control: the dialog is here, the runtime is not").toEqual({ runtime: false, reports: true });
  await page.locator("#btn-voice-type").click();
  await expect.poll(() => toastText(page), { message: "the finder waits for the runtime", timeout: 3000 }).toBe("Cargando la prueba de voz…");
  await page.locator(REPORT_CONTROL).click();
  await expect.poll(() => reportOpen(page)).toBe(true);
  expect(await page.evaluate(() => document.body.hasAttribute("data-runtime-loading")), "the finder no longer waits").toBe(false);
  runtime.release();
  await page.waitForFunction(() => !!window.VTPracticeModes && !!window.VTVoiceFinder, null, { timeout: 10000 });
  await page.waitForTimeout(500);
  await expect(page.locator(FINDER), "the finder asked for before the form does not open over it").toBeHidden();
  expect(await reportOpen(page), "the form stays open").toBe(true);
  // Control: the finder opens when it is asked for again, so its absence above is the drop, not a broken finder
  await page.evaluate(() => window.VTReports.close());
  await page.locator("#btn-voice-type").click();
  await expect(page.locator(FINDER)).toBeVisible({ timeout: 10000 });
  await ctx.close();
});

test("a report dialog of another build than the page runs nothing and says to reload", async ({ browser }) => {
  const { ctx, page } = await visitor(browser);
  let sent = null;
  await page.route(REPORTS, async (route) => {
    const text = await (await route.fetch()).text();
    sent = (text.match(/\["reports"\]="([0-9a-f]{16})"/) || [])[1] || null;
    return route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: sent ? text.split(sent).join("ffffffffffffffff") : text });
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  await page.locator(REPORT_CONTROL).click();
  await expect.poll(() => toastText(page)).toBe("La app se actualizó. Recarga la página para reportar un problema.");
  expect(await page.evaluate(() => !!window.VTReports), "none of it ran").toBe(false);
  expect(sent, "control: the dialog as the server has it is of the page's build, so the rewrite is what skews it").toBe(await page.evaluate(() => window.VTBuild.core));
  await ctx.close();
});

test("a Spanish catalog reads its own lines before the runtime; an exercise's page shows its Spanish steps once it has come", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => window.VT_EXERCISE_LOCALE_ES?.["v2-volume"]?.steps), "control: the first load has the catalog's lines, not the steps").toBe(undefined);
  await expect(page.locator('#exercise-list .card-ex[data-id="v2-volume"] .card-ex-desc'), "the teacher's line in Spanish").toContainText("Cuenta del 1 al 10");
  // Not awaited: the open waits for the runtime the test holds
  await page.evaluate(() => {
    window.VTApp.openExercise("v2-volume");
  });
  runtime.release();
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  const steps = page.locator("#ex-steps li");
  await expect(steps.first(), "the steps in Spanish, from the guide the runtime brought").toBeAttached();
  const spanish = await page.evaluate(() => window.VT_EXERCISE_LOCALE_ES["v2-volume"].steps);
  expect(spanish?.length, "control: the runtime brought the Spanish steps").toBeGreaterThan(0);
  await expect(steps).toHaveText(spanish);
  await ctx.close();
});

test("an English catalog has no steps before the runtime; an exercise's page shows its guide once it has come, on the objects the home holds", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  await page.addInitScript(() => localStorage.setItem("vt_lang", "en"));
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  const first = await page.evaluate(() => {
    window.__held = window.VT_EXERCISES.vocal.find((ex) => ex.id === "v2-volume");
    return { steps: window.__held.steps, research: window.__held.research, mode: window.__held.practice?.mode || null };
  });
  expect(first.steps, "control: the first load has the exercise, not its steps").toBe(undefined);
  expect(first.research).toBe(undefined);
  expect(first.mode, "and its practice profile is set on it").toBeTruthy();
  await expect(page.locator('#exercise-list .card-ex[data-id="v2-volume"] .card-ex-desc'), "the catalog's line is in the first load").toContainText("Count from 1 to 10");
  // Not awaited: the open waits for the runtime the test holds
  await page.evaluate(() => {
    window.VTApp.openExercise("v2-volume");
  });
  runtime.release();
  await page.waitForSelector("#view-exercise.active", { timeout: 10000 });
  const steps = page.locator("#ex-steps li");
  await expect(steps.first(), "the steps, from the guides the runtime brought").toBeAttached();
  const now = await page.evaluate(() => {
    const ex = window.VT_EXERCISES.vocal.find((e) => e.id === "v2-volume");
    return { same: ex === window.__held, mode: ex.practice?.mode || null, steps: ex.steps, tips: ex.tips, mistakes: ex.mistakes, research: ex.research };
  });
  expect(now.same, "the guides went on the object the home held, not a new one").toBe(true);
  expect(now.mode, "which keeps its practice profile").toBe(first.mode);
  expect(now.steps?.length, "control: the runtime brought the steps").toBeGreaterThan(0);
  await expect(steps).toHaveText(now.steps);
  await expect(page.locator("#ex-tips li")).toHaveText(now.tips);
  await expect(page.locator("#ex-mistakes li")).toHaveText(now.mistakes);
  await expect(page.locator("#ex-research")).toContainText(now.research);
  await ctx.close();
});

// A voice-type plan started from the finder's result (js/session-sets.js start), as js/session.js keeps it
const RUNNING_PLAN = {
  mode: "structured",
  track: "singing",
  path: "set",
  order: ["s17-jaw-neck-release", "s4-lip-trills", "s21-chest-resonance", "s7-humming", "s10-five-note"],
  index: 1,
  status: "active",
  startedAt: "2026-12-01T12:00:00.000Z",
  pausedAt: null,
  completedIds: ["s17-jaw-neck-release"],
  sec: { "s17-jaw-neck-release": 60, "s4-lip-trills": 90, "s21-chest-resonance": 120, "s7-humming": 90, "s10-five-note": 120 },
  set: "vt-low"
};

test("a voice plan still running is named on its banner before the runtime has come, as after", async ({ browser }) => {
  const { ctx, page, runtime } = await visitor(browser);
  await page.addInitScript((s) => localStorage.setItem("vt_session_v1", JSON.stringify(s)), RUNNING_PLAN);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await ready(page);
  expect(await page.evaluate(() => !!window.VTVoiceType), "control: the finder's measurement has not run").toBe(false);
  const banner = page.locator("#session-banner");
  await expect(banner, "the plan's banner shows").toHaveClass(/visible/);
  await expect(banner, "with the plan's own name").toContainText("Plan para voces graves");
  runtime.release();
  await page.waitForFunction(() => !!window.VTVoiceType, null, { timeout: 10000 });
  await page.evaluate(() => window.VTI18n.setLang("en"));
  await expect(banner, "the same plan once the runtime has come, in the page's language").toContainText(await page.evaluate(() => window.VT_VOICE_SETS.find((s) => s.id === "vt-low").en.name));
  await ctx.close();
});
