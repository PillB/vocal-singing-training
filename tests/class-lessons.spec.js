// @ts-check
/**
 * The class-2 lesson frame shared by s29–s35 (js/modes/class-kit.js) and the
 * app wiring around it: a mode that sounds its own reference starts without a
 * "the piano could not start" toast; the four steps advance only once the
 * lesson is live; the effort answer given inside the lesson reaches the rating
 * form, is never answered by the one-tap rating, and never moves the score.
 * Each test models the wrong behaviour it guards against (qa/mutants/class-kit.mjs).
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, startPractice, stopPractice, nextStep } = require("./helpers/e2e");
const { runtimeReady } = require("./helpers/bundles");
const { holdStepWords } = require("./helpers/held-words");

/** Credit the take with 20 s of practice: a rating needs 15 s (canSaveRatedTake). */
async function creditTake(page) {
  await page.evaluate(() => {
    const sp = window.VTApp.getState().sessionPractice;
    sp.everStarted = true;
    sp.accumulatedMs = Math.max(sp.accumulatedMs || 0, 20000);
  });
}

/** Every toast the page shows, in order (window.__toasts). */
async function watchToasts(page) {
  await page.addInitScript(() => {
    // Toasts are quiet under automation unless vt_debug is on (js/app.js toast)
    sessionStorage.setItem("vt_debug", "1");
    window.__toasts = [];
    const hook = () => {
      const t = document.getElementById("toast");
      if (!t) return;
      new MutationObserver(() => {
        const s = (t.textContent || "").trim();
        if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s);
      }).observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", hook);
    else hook();
  });
}

async function liveToast(page) {
  await page.waitForFunction(() => (window.__toasts || []).some((s) => /^(En vivo|Live) · |piano/i.test(s)), null, { timeout: 8000 });
  return page.evaluate(() => window.__toasts.slice());
}

test.describe("class lessons: the shared frame", () => {
  test("own reference: Start with the piano on says live, not 'the piano could not start'", async ({ page }) => {
    await watchToasts(page);
    await boot(page, { lang: "es" });
    for (const id of ["s28-vocal-function", "s29-m-scale", "s31-melody-memory"]) {
      await openExercise(page, id);
      await expect(page.locator("#chk-auto-piano")).toBeChecked();
      await page.evaluate(() => (window.__toasts.length = 0));
      await startPractice(page);
      const toasts = await liveToast(page);
      expect(toasts.join(" | "), id).not.toMatch(/No se pudo iniciar el piano/);
      expect(toasts.some((s) => /^En vivo · /.test(s)), `${id}: ${toasts.join(" | ")}`).toBe(true);
      // The piano is ready for the lesson's own demo: its context runs
      expect(await page.evaluate(() => window.VTPiano?.ctx?.state)).toBe("running");
      await stopPractice(page);
    }
  });

  test("four steps: Next waits for the lesson to go live, then walks listen → together → on your own → how was it", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    const pills = page.locator("#mode-hud .cls-stage");
    await expect(pills).toHaveCount(4);
    await expect(pills).toHaveText(["1Escucha", "2Juntos", "3Tú solo", "4¿Cómo fue?"]);
    // Before Start the lesson is not live: Next is hidden and a click does nothing
    await expect(page.locator("#mode-hud [data-cls-next]")).toBeHidden();
    await page.evaluate(() => document.querySelector("#mode-hud [data-cls-next]")?.click());
    await expect(pills.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeHidden();
    await startPractice(page);
    const next = page.locator("#mode-hud [data-cls-next]");
    await expect(next).toBeVisible();
    for (const i of [1, 2, 3]) {
      await nextStep(page.locator("#mode-hud"));
      await expect(pills.nth(i)).toHaveAttribute("aria-current", "step");
      await expect(pills.nth(i - 1)).toHaveClass(/is-done/);
    }
    // The last step has no Next, and shows the effort question
    await expect(next).toBeHidden();
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeVisible();
    await expect(page.locator("#mode-hud [data-cls-effort]")).toHaveCount(11);
    await stopPractice(page);
  });

  test("effort answer: carried to the rating form, kept by the one-tap rating, never scored", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let i = 0; i < 3; i++) await nextStep(hud);
    await page.locator('#mode-hud [data-cls-effort="7"]').click();
    await expect(page.locator('#mode-hud [data-cls-effort="7"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Mucho esfuerzo");
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Para por hoy");
    await stopPractice(page);
    await creditTake(page);
    const effort = page.locator('#metrics-form select[name="effort"]');
    await expect(effort).toHaveValue("7");
    // The learner's own 1–5 rating stays theirs: not marked as measured
    expect(await page.locator('#metrics-form input[name="evenHum"]').getAttribute("data-measured")).toBeNull();
    // The one-tap rating answers neither the effort list nor the slider (gap 6, docs/73): it is one row of its own
    await page.locator('.rate-btn[data-feel="easy"]').first().click();
    await expect(effort).toHaveValue("7");
    const hum = page.locator('#metrics-form input[name="evenHum"]');
    await expect(hum).toHaveAttribute("aria-valuetext", "Sin calificar");
    expect(await hum.getAttribute("data-rated-by")).toBeNull();
    await expect(page.locator(".breakdown li", { hasText: "Hum parejo" })).toContainText("Sin calificar");
    await expect(page.locator(".breakdown li", { hasText: "Cómo te fue" })).toContainText("un toque");
    // The score card lists the effort as an answer that is not scored
    const row = page.locator(".breakdown li", { hasText: "Esfuerzo que sentiste" });
    await expect(row).toContainText("Tu respuesta: 7/10 · no puntúa");
    await expect(row.locator("strong")).toHaveText("—");
  });

  test("effort answer: left unanswered, the one-tap rating does not answer it for the learner", async ({ page }) => {
    await boot(page, { lang: "en" });
    await openExercise(page, "s30-m-to-ma");
    await startPractice(page);
    await stopPractice(page);
    await creditTake(page);
    const effort = page.locator('#metrics-form select[name="effort"]');
    await expect(effort).toHaveValue("");
    await page.locator('.rate-btn[data-feel="hard"]').first().click();
    await expect(effort).toHaveValue("");
    await expect(page.locator(".breakdown li", { hasText: "Effort you felt" })).toContainText("Not answered · not scored");
  });
});

test.describe("class lessons: the strip on phones and on its side", () => {
  test("after Stop the effort chips go quiet: a later tap changes neither the panel nor the rating form", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let i = 0; i < 3; i++) await nextStep(hud);
    await page.locator('#mode-hud [data-cls-effort="4"]').click();
    await stopPractice(page);
    await creditTake(page);
    await expect(page.locator('#mode-hud [data-cls-effort="9"]')).toBeDisabled();
    await expect(page.locator('#mode-hud [data-cls-flag="pain"]')).toBeDisabled();
    const effort = page.locator('#metrics-form select[name="effort"]');
    await expect(effort).toHaveValue("4");
    // A tap now cannot look as if it counted
    await page.locator('#mode-hud [data-cls-effort="9"]').dispatchEvent("click");
    await expect(page.locator('#mode-hud [data-cls-effort="9"]')).toHaveAttribute("aria-pressed", "false");
    await expect(effort).toHaveValue("4");
  });

  test("360x740: one row of steps with only the current one named, and no second copy of the cue", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const pills = page.locator("#mode-hud .cls-stage");
    await expect(pills).toHaveCount(4);
    const g = await page.evaluate(() =>
      [...document.querySelectorAll("#mode-hud .cls-stage")].map((p) => {
        const label = p.querySelector("span:not(.cls-num)");
        return { top: Math.round(p.getBoundingClientRect().top), named: label.getBoundingClientRect().width > 2, name: p.textContent.replace(/\s+/g, "").trim() };
      })
    );
    expect(new Set(g.map((x) => x.top)).size, "the four steps on one row").toBe(1);
    expect(g.map((x) => x.named), "only the current step shows its name").toEqual([true, false, false, false]);
    expect(g.map((x) => x.name), "every step keeps its name for a screen reader").toEqual(["1Escucha", "2Juntos", "3Túsolo", "4¿Cómofue?"]);
    await expect(page.locator("#mode-cue"), "the profile's cue does not repeat the lesson's").toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await stopPractice(page);
  });

  // s32 has the longest title ("Mantén tu nota en el acorde · tu nota: Do3 (fundamental)"): it must give way, not the buttons
  for (const [id, width, height] of [["s31-melody-memory", 740, 360], ["s32-chord-hold", 740, 360], ["s32-chord-hold", 568, 320]]) test(`${width}x${height}, steps 1 to 3 of ${id}: title, steps and buttons share a row, so the lanes are drawn at their own size, not shrunk into the middle`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await boot(page, { lang: "es" });
    await openExercise(page, id);
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let step = 1; step <= 3; step++) {
      // The canvas is measured a frame after the strip settles
      await page.waitForTimeout(300);
      const g = await page.evaluate(() => {
        const mid = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.round(r.top + r.height / 2); };
        const c = document.querySelector("#highway-stage canvas");
        return {
          rows: [mid("#mode-hud .viz-head"), mid("#mode-hud .cls-stages"), mid("#mode-hud .cls-row")],
          // A button on one line is about the tap height; a wrapped one is taller
          // Nothing runs out of the panel or under its neighbour
          spill: (() => {
            const box = (s) => document.querySelector(s).getBoundingClientRect();
            const panel = box("#mode-hud .cls-panel");
            const btns = [...document.querySelectorAll("#mode-hud .cls-row .btn")].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect());
            return Math.round(Math.max(box("#mode-hud .viz-head").right - box("#mode-hud .cls-stages").left, box("#mode-hud .cls-stages").right - Math.min(...btns.map((r) => r.left)), Math.max(...btns.map((r) => r.right)) - panel.right));
          })(),
          tallest: Math.max(...[...document.querySelectorAll("#mode-hud .cls-row .btn")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height))),
          box: Math.round(c.getBoundingClientRect().height),
          drawn: Math.round(c.height / (window.devicePixelRatio || 1))
        };
      });
      expect(Math.max(...g.rows) - Math.min(...g.rows), `step ${step}: one row`).toBeLessThanOrEqual(4);
      expect(g.tallest, `step ${step}: every button on one line`).toBeLessThanOrEqual(48);
      expect(g.spill, `step ${step}: title, steps and buttons side by side inside the panel`).toBeLessThanOrEqual(1);
      // At 568x320 every exercise's lanes are under the 120px floor (s9 too): there only the row is checked
      if (height >= 360) expect(g.drawn, `step ${step}: the drawing is no taller than its box (no letterbox)`).toBeLessThanOrEqual(g.box + 2);
      if (step < 3) await nextStep(hud);
    }
    await stopPractice(page);
  });

  for (const [width, height] of [[740, 360], [568, 320]]) test(`${width}x${height}, step 4: the strip stays above the Detener rail and every effort chip and box can be reached`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    for (let i = 0; i < 3; i++) await nextStep(page.locator("#mode-hud"));
    // Step 4 draws on the next engine frame; measure once its chips are there and the layout has settled
    await expect(page.locator("#mode-hud [data-cls-effort]")).toHaveCount(11);
    await expect
      .poll(() => page.evaluate(() => Math.round(document.querySelector("#stage-coach").getBoundingClientRect().bottom - document.querySelector("#hud-bottom-rail").getBoundingClientRect().top)), { message: "the lesson's strip ends above the bottom rail" })
      .toBeLessThanOrEqual(1);
    // Eleven chips in one row where 11 x 44px fit (740), two rows where they do not (568): never a sideways scroll
    await expect
      .poll(() => page.evaluate(() => new Set([...document.querySelectorAll("#mode-hud [data-cls-effort]")].map((b) => Math.round(b.getBoundingClientRect().top))).size), { message: "rows of effort chips" })
      .toBe(width >= 640 ? 1 : 2);
    const side = await page.evaluate(() => {
      const coach = document.querySelector("#stage-coach");
      const r = coach.getBoundingClientRect();
      const chips = [...document.querySelectorAll("#mode-hud [data-cls-effort]")].map((b) => b.getBoundingClientRect());
      return { spill: coach.scrollWidth - coach.clientWidth, past: Math.round(Math.max(...chips.map((c) => c.right)) - r.right), narrowest: Math.round(Math.min(...chips.map((c) => c.width))) };
    });
    expect(side.spill, "the strip does not scroll sideways").toBeLessThanOrEqual(1);
    expect(side.past, "the last chip ends inside the strip").toBeLessThanOrEqual(0);
    expect(side.narrowest, "every chip keeps the 44px tap size").toBeGreaterThanOrEqual(44);
    // The pain box is reached by scrolling the strip, then takes the tap itself
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Para por hoy");
    await page.locator('#mode-hud [data-cls-effort="3"]').click();
    await expect(page.locator('#mode-hud [data-cls-effort="3"]')).toHaveAttribute("aria-pressed", "true");
    await stopPractice(page);
  });
});

test.describe("class lessons: Next stays where a finger left it while a step's words arrive", () => {
  // Group 13's gate (docs/issues/nightly-flakes-2026-12.md section 25): a step change empties the cue line and the
  // mode writes it on its next paint. With the buttons under the cue, the words pushed Next 20 to 41 px down up to
  // 110 ms after a tap (all six lessons, 360x740 and 1280x800, both languages), so a second tap pressed Next and
  // was released on the words. Here the words wait for the press, so they always land between press and release.
  // Wrong (the buttons under the cue): Next moves and the press is lost. 320x568 is left out: there the strip still
  // moves Next for reasons of its own, on the lesson's timeline, so a pin of it was not stable under load (section
  // 25, still open).
  const LESSONS = ["s29-m-scale", "s31-melody-memory", "s32-chord-hold", "s33-harmony-line", "s34-i-to-a", "s35-twang-ney"];
  for (const [w, h, lang] of [[360, 740, "en"], [1280, 800, "es"]]) {
    for (const id of LESSONS) test(`${id}, ${w}x${h}: a tap as step 2's and step 3's words land stays on Next and moves the lesson on`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await boot(page, { lang });
      await openExercise(page, id);
      await startPractice(page);
      const hud = page.locator("#mode-hud");
      const next = hud.locator("[data-cls-next]");
      const stage = () => page.evaluate(() => Number(document.querySelector('#mode-hud [data-cls-stage][aria-current="step"]').dataset.clsStage));
      // Live, and step 1 has its words: they are not held (the hold starts at the next step change)
      await expect(hud.locator("[data-cls-cue]")).not.toHaveText("", { timeout: 15000 });
      const words = await holdStepWords(page, "#mode-hud");
      await next.click(); // next-click-ok: into step 2, its words held until the next press
      for (const step of [2, 3]) {
        await words.wordsHeld();
        await next.click(); // next-click-ok: the press this test makes as the step's words land
        const press = await words.lastPress();
        expect(press.words, `control: step ${step}'s words landed at this press`).not.toBeNull();
        expect([press.movedX, press.movedY, press.upOnNext], `Next stayed put under the press in step ${step} (${JSON.stringify(press)})`).toEqual([0, 0, true]);
        // Steps count from 1 here and from 0 in data-cls-stage: step 3 is index 2
        expect(await stage(), `the press moved the lesson on from step ${step}`).toBe(step);
      }
      await stopPractice(page);
    });
  }
});

test.describe("class lessons: a language switch in the middle of a lesson", () => {
  test("switched during step 3, the lesson reads in English once the take stops: who-line, steps and the cue written mid-take", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    await nextStep(hud);
    await nextStep(hud);
    // Step 3, written during the take (its cue too), in Spanish
    await expect(page.locator("#mode-hud [data-cls-who]")).toHaveText(/Lo haces tú/);
    const cueEs = (await page.locator("#mode-hud [data-cls-cue]").textContent()).trim();
    expect(cueEs.length, "control: step 3 has a cue").toBeGreaterThan(5);
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await page.waitForFunction(() => window.VTI18n.lang === "en");
    await page.waitForTimeout(400);
    // The app keeps a running take's panel as it is (js/app.js switchExerciseLanguage) ...
    expect(await page.evaluate(() => document.body.classList.contains("practice-live")), "the take goes on").toBe(true);
    // ... and relabels it at Stop: every string the lesson wrote, before or during the take
    await stopPractice(page);
    await expect(page.locator("#mode-hud [data-cls-who]")).toHaveText(/You do it/);
    await expect(page.locator("#mode-hud .cls-stage").nth(2)).toHaveText("3On your own");
    const words = await page.evaluate(() => document.querySelector("#mode-hud").innerText);
    expect(words, "no Spanish left in the lesson's panel").not.toMatch(/[áéíóúñ¿¡]|\b(canta|escucha|nota|tú|guía|esfuerzo)\b/i);
  });
});

test.describe("class lessons: what a step writes during the take is relabelled too", () => {
  test("a cue a step writes only while it runs is recorded for the switch (the kit wraps each step)", async ({ page }) => {
    await boot(page, { lang: "es" });
    await runtimeReady(page); // the lesson kit is in the exercise runtime, fetched after ready (js/runtime-loader.js)
    const r = await page.evaluate(() => {
      const K = window.VTClassKit;
      const hud = document.createElement("div");
      const mode = { state: {}, hud, _lpairs: new Map(), $: (s) => hud.querySelector(s) };
      hud.innerHTML = K.stagesHtml();
      const steps = [
        { enter() { K.setCue(this, K.L("Solo al entrar en el paso", "Only on entering the step")); } },
        { frame() { K.setCue(this, K.L("Solo en un fotograma", "Only in a frame")); return "next"; } },
        {}
      ];
      const lesson = K.lesson(mode, steps);
      const outside = K.L("Fuera de la lección", "Outside the lesson");
      lesson.start();
      lesson.go(1);
      lesson.frame({}, performance.now());
      return { keys: [...mode._lpairs.keys()], outside };
    });
    expect(r.keys, "written on entering a step").toContain("Solo al entrar en el paso");
    expect(r.keys, "written in a step's frame").toContain("Solo en un fotograma");
    expect(r.keys, "control: a text written outside any step is not the mode's").not.toContain(r.outside);
  });
});

test.describe("class lessons: the frame at Stop, in step 3 and through a language switch", () => {
  test("a demo cut short stays cut after its planned end, so a silenced listen is never taken as heard", async ({ page }) => {
    await boot(page, { lang: "es" });
    await runtimeReady(page); // the lesson kit is in the exercise runtime, fetched after ready (js/runtime-loader.js)
    const r = await page.evaluate(() => {
      const K = window.VTClassKit;
      const real = window.VTPiano;
      // A stand-in piano: its clock and how long it is booked to sound
      const fake = { ctx: { currentTime: 1 }, soundingUntil: 5.05 };
      window.VTPiano = fake;
      try {
        const cut = { endsAt: 5 };
        const whole = { endsAt: 5 };
        const out = { cutPlaying: K.planState(cut), wholePlaying: K.planState(whole) };
        // Stop silences the piano at 2 s, 3 s before the demo's end
        fake.soundingUntil = 2;
        fake.ctx.currentTime = 2.5;
        out.cutEarly = K.planState(cut);
        // Past the planned end the piano is quiet either way
        fake.ctx.currentTime = 6;
        out.cutLater = K.planState(cut);
        out.wholeLater = K.planState(whole);
        return out;
      } finally {
        window.VTPiano = real;
      }
    });
    expect(r.cutPlaying, "control: while it plays").toBe("playing");
    expect(r.cutEarly, "silenced before its end").toBe("cut");
    expect(r.cutLater, "still cut once its end has passed (not 'done')").toBe("cut");
    expect(r.wholeLater, "control: a demo never seen cut is done after its end").toBe("done");
  });

  test("Stop takes Next and Replay away, and a click that still reaches them moves nothing", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const next = page.locator("#mode-hud [data-cls-next]");
    const replay = page.locator("#mode-hud [data-cls-replay]");
    const pills = page.locator("#mode-hud .cls-stage");
    await nextStep(page.locator("#mode-hud"));
    await expect(pills.nth(1)).toHaveAttribute("aria-current", "step");
    await expect(next, "control: live, Next is there").toBeVisible();
    await expect(replay, "control: live, Replay is there").toBeVisible();
    await stopPractice(page);
    await expect(next).toBeHidden();
    await expect(replay).toBeHidden();
    const demos = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      const before = st.playGen || 0;
      document.querySelector("#mode-hud [data-cls-next]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      document.querySelector("#mode-hud [data-cls-replay]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return (st.playGen || 0) - before;
    });
    await expect(pills.nth(1), "the steps stay where Stop left them").toHaveAttribute("aria-current", "step");
    expect(demos, "no demo starts under the review").toBe(0);
  });

  test("step 3 is the learner's own: the app's live tuning readouts go while it runs and come back after it", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s32-chord-hold");
    await startPractice(page);
    const spoken = () => page.locator("#mode-hud [data-cls-cue]").getAttribute("aria-live");
    const seen = () =>
      page.evaluate(() => ["#pitch-stats", "#pitch-game-hud", "#pitch-game-hud > .hud-quality", "#pitch-game-hud > .hud-acc", "#pitch-game-hud > .hud-score", "#pitch-game-hud > .hud-combo"].map((s) => getComputedStyle(document.querySelector(s)).visibility));
    const shown = ["visible", "visible", "visible", "visible", "visible", "visible"];
    const gone = ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"];
    expect(await seen(), "step 1 (listen)").toEqual(shown);
    expect(await spoken(), "step 1: the cue is announced").toBe("polite");
    await nextStep(page.locator("#mode-hud"));
    expect(await seen(), "step 2 (together): guided, so the readouts help").toEqual(shown);
    expect(await spoken(), "step 2: the cue is announced").toBe("polite");
    await nextStep(page.locator("#mode-hud"));
    await expect.poll(seen, { message: "step 3 (on your own): no live cents or 'go up'" }).toEqual(gone);
    // A screen reader reading the cue through the speaker would be measured as the voice
    expect(await spoken(), "step 3: the cue is written, not announced").toBe("off");
    await expect(page.locator("#mode-hud [data-cls-cue]"), "control: step 3 still has its words on the page").not.toHaveText("");
    await nextStep(page.locator("#mode-hud"));
    await expect.poll(seen, { message: "step 4 (how was it): back" }).toEqual(shown);
    expect(await spoken(), "step 4: announced again").toBe("polite");
    await stopPractice(page);
    // Stopped in the middle of step 3: the readouts come back with the review
    await openExercise(page, "s31-melody-memory");
    await startPractice(page);
    await nextStep(page.locator("#mode-hud"));
    await nextStep(page.locator("#mode-hud"));
    await expect.poll(seen, { message: "control: step 3 of another lesson" }).toEqual(gone);
    await stopPractice(page);
    await expect.poll(seen, { message: "after Stop in step 3" }).toEqual(shown);
    expect(await spoken(), "after Stop in step 3: announced again").toBe("polite");
  });

  test("before Start no step moves and no demo plays: Replay is not offered, and a click that reaches it starts nothing", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s34-i-to-a");
    const replay = page.locator("#mode-hud [data-cls-replay]");
    await expect(page.locator("#mode-hud .cls-stage")).toHaveCount(4);
    await expect(replay, "idle panel: no Replay").toBeHidden();
    const demos = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      const before = st.playGen || 0;
      document.querySelector("#mode-hud [data-cls-replay]").dispatchEvent(new MouseEvent("click", { bubbles: true }));
      return (st.playGen || 0) - before;
    });
    expect(demos, "no demo is scheduled on the idle panel").toBe(0);
    await startPractice(page);
    await expect(replay, "control: live, Replay is offered").toBeVisible();
    await stopPractice(page);
  });

  test("the rating is step 4's: a lesson that goes back for another round does not keep it over the lanes", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s32-chord-hold");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let i = 0; i < 3; i++) await nextStep(hud);
    const rate = page.locator("#mode-hud [data-cls-rate]");
    await expect(rate, "control: step 4 shows the rating").toBeVisible();
    await page.locator("#mode-hud [data-ch-more]").click();
    await expect(page.locator("#mode-hud .cls-stage").nth(0)).toHaveAttribute("aria-current", "step");
    await expect(rate, "back in step 1: no rating").toBeHidden();
    await stopPractice(page);
  });

  test("740x360, step 4: a lesson's own row ('another round') sits under the title row, not on top of it", async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 360 });
    await boot(page, { lang: "es" });
    await openExercise(page, "s33-harmony-line");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let i = 0; i < 3; i++) await nextStep(hud);
    await expect(page.locator("#mode-hud [data-hl-more]")).toBeVisible();
    const g = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const title = box(document.querySelector("#mode-hud .viz-head"));
      const more = box(document.querySelector("#mode-hud [data-hl-more]").closest(".cls-row"));
      const kit = box(document.querySelector("#mode-hud [data-cls-next]").closest(".cls-row"));
      return { gap: Math.round(more.top - title.bottom), kitTop: Math.round(kit.top), titleTop: Math.round(title.top) };
    });
    expect(g.gap, "the lesson's row starts below the title row").toBeGreaterThanOrEqual(-1);
    expect(Math.abs(g.kitTop - g.titleTop), "control: the kit's own row stays in the title row").toBeLessThanOrEqual(24);
    await stopPractice(page);
  });

  test("switched in step 4, the steps, the who-line and the effort advice follow the page while the take runs", async ({ page }) => {
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    for (let i = 0; i < 3; i++) await nextStep(hud);
    await page.locator('#mode-hud [data-cls-effort="8"]').click();
    const advice = page.locator("#mode-hud [data-cls-advice]");
    await expect(advice, "control: the advice in Spanish").toContainText("Mucho esfuerzo");
    await expect(page.locator("#mode-hud [data-cls-who]")).toHaveText(/Tú decides/);
    await page.evaluate(() => document.getElementById("btn-lang").click());
    await page.waitForFunction(() => window.VTI18n.lang === "en");
    expect(await page.evaluate(() => document.body.classList.contains("practice-live")), "the take goes on").toBe(true);
    await expect(page.locator("#mode-hud [data-cls-who]")).toHaveText(/Your call/);
    await expect(page.locator("#mode-hud .cls-stage").nth(3)).toHaveText("4How was it?");
    await expect(advice).toHaveText(/^That is a lot of effort/);
    await stopPractice(page);
    await expect(advice, "after Stop too").toHaveText(/^That is a lot of effort/);
  });
});
