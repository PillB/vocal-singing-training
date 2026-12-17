// @ts-check
/**
 * Safety and access around the class-2 lessons (docs/65 sections 2 and 4).
 *
 * 1. A routine stops on pain or hoarseness. A lesson's step 4 asks about discomfort; inside the Clase 2 routine a
 *    tick used to leave every way on open, so the next exercise started on a voice that hurt. Now the take stops,
 *    the routine is paused (a reload does not move it on), the stage says why and what to do, and the take is not
 *    scored. Wrong behaviours modelled: the tick ignored (the next exercise opens), a way on that still moves past
 *    it, a one-tap rating that scores it, a pause that is not kept, a stop that outlives leaving (every later Start
 *    refused). Control: the same routine with nothing ticked moves on.
 * 2. Step 3 read aloud, opt-in. Step 3's cue is not announced (a screen reader through the speaker is measured as
 *    the voice); a listener who confirms headphones can have it read in a polite region, at most once every few
 *    seconds and only when it changes. Wrong behaviours: any live region speaking in step 3 without the choice, a
 *    region that speaks every change, the choice forgotten on the next lesson, a speaker the step-1 probe heard.
 *
 * Mutants: qa/mutants/class-kit.mjs LK50 on.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, startPractice, stopPractice, nextStep } = require("./helpers/e2e");

/** A practice day yesterday, so the start panel offers the sizes (Clase 2 among them), and the Canto track. */
async function seedSungDay(page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("vt_seeded_days")) return;
    sessionStorage.setItem("vt_seeded_days", "1");
    const d = new Date(Date.now() - 86400000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    localStorage.setItem("vt_days_v1", JSON.stringify({ v: 1, days: { [key]: { sec: 240, n: 2, ex: ["s4-lip-trills"] } }, rest: { bank: 1, earnedAt: 0, used: [] }, backfilled: true }));
    localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "singing" }));
  });
}

/** Pick the Clase 2 size on the start panel and start it: the first step opens. */
async function startClass2(page) {
  const chip = page.locator('#loop-tiers [data-tier="class2"]');
  await expect(chip, "precondition: a sung day offers the Clase 2 size").toBeVisible();
  await chip.click();
  await page.locator("#btn-next-step").click();
  await expect.poll(() => routine(page), { message: "the routine's first step is open" }).toMatchObject({ ex: "s29-m-scale", index: 0, status: "active" });
}

/** Where the routine stands: the open exercise, the stored cursor and status, and whether a take is live. */
function routine(page) {
  return page.evaluate(() => {
    const s = window.VTSession.get();
    const st = window.VTApp.getState();
    return { ex: st.exercise?.id || null, index: s ? s.index : null, status: s ? s.status : null, live: !!st.practiceLive };
  });
}

/** One way on, as the learner takes it: the routine's own "Siguiente ejercicio" under the stage. */
async function nextExercise(page) {
  const nav = page.locator("#btn-next-structured");
  await expect(nav, "the routine's way on is offered").toBeVisible();
  await nav.click();
}

/** The open lesson's take, walked to step 4 ("¿Cómo fue?") with the Next button. */
async function toStep4(page) {
  await startPractice(page);
  const hud = page.locator("#mode-hud");
  for (let i = 0; i < 3; i++) await nextStep(hud);
  await expect(page.locator("#mode-hud [data-cls-rate]"), "step 4 asks how it went").toBeVisible();
}

/** The routine to its third step (s30, the second lesson) the way a learner goes: s29's take, then on, then on. */
async function toSecondLesson(page) {
  await toStep4(page);
  await page.locator('#mode-hud [data-cls-effort="3"]').click();
  await stopPractice(page);
  await nextExercise(page);
  await expect.poll(() => routine(page)).toMatchObject({ ex: "s4-lip-trills", index: 1 });
  await nextExercise(page);
  await expect.poll(() => routine(page)).toMatchObject({ ex: "s30-m-to-ma", index: 2, status: "active" });
}

/** Saved takes of one exercise that carry a score (practice kept on the way, score null, does not count). */
function scoredTakes(page, id) {
  return page.evaluate((exId) => {
    const row = window.VTStorage.getProgress()[exId];
    return row ? row.history.filter((h) => h && h.score != null).length : 0;
  }, id);
}

test.describe("class lessons: pain or hoarseness stops the routine", () => {
  test("control: Clase 2 with nothing ticked in step 4 moves on, lesson after lesson", async ({ page }) => {
    await seedSungDay(page);
    await boot(page, { lang: "es" });
    await startClass2(page);
    await toSecondLesson(page);
    await toStep4(page);
    await page.locator('#mode-hud [data-cls-effort="2"]').click();
    await stopPractice(page);
    await expect(page.locator("#rest-stop"), "no rest card when nothing hurt").toHaveCount(0);
    await nextExercise(page);
    await expect.poll(() => routine(page), { message: "on to the fourth step" }).toMatchObject({ ex: "s31-melody-memory", index: 3, status: "active" });
  });

  test("pain ticked at the second lesson: the take stops, no next exercise, the rest card says why and what to do, nothing is scored", async ({ page }) => {
    await seedSungDay(page);
    await boot(page, { lang: "es" });
    await startClass2(page);
    await toSecondLesson(page);
    await toStep4(page);
    // Past the rated take's 15 s, so a one-tap rating could save and score it (the way the guard must close)
    await page.waitForFunction(() => window.VTApp.getPracticedSec() >= 16, null, { timeout: 30000 });
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    const card = page.locator("#rest-stop");
    await expect(card, "the rest card stands over the stage").toBeVisible();
    await expect(page.locator("#rest-stop-t")).toHaveText("Molestia o dolor: paramos aquí");
    await expect(page.locator("#rest-stop-why"), "what to do: the lesson's own advice").toHaveText(/^Para por hoy\. El dolor no es parte del ejercicio/);
    await expect(page.locator("#rest-stop-k")).toHaveText("Ejercicio 3 de 9 · rutina en pausa");
    await expect(page.locator("#btn-rest-end"), "the way out has focus").toBeFocused();
    await expect(page.locator("#btn-rest-end")).toHaveAttribute("aria-describedby", "rest-stop-why");
    expect(await routine(page), "the take stopped and the routine is paused on this step").toEqual({ ex: "s30-m-to-ma", index: 2, status: "paused", live: false });
    await expect(page.locator("#btn-next-structured"), "no 'Siguiente ejercicio' is offered").toBeHidden();
    // Every other way on is refused: the routine's own call, a one-tap rating, Start
    await page.evaluate(() => window.VTApp.advanceStructured("next"));
    await page.evaluate(() => document.querySelector('.rate-btn[data-feel="easy"]')?.click());
    await page.evaluate(() => document.getElementById("btn-practice-start")?.click());
    await page.waitForTimeout(400);
    expect(await routine(page), "still on the same step, paused, with no take").toEqual({ ex: "s30-m-to-ma", index: 2, status: "paused", live: false });
    expect(await scoredTakes(page, "s30-m-to-ma"), "nothing scored for the take that hurt").toBe(0);
    await expect(page.locator("#score-result")).toBeHidden();
    await expect(card).toBeVisible();
    // A reload does not move it on
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTSession && !!window.VTApp);
    expect(await page.evaluate(() => { const s = window.VTSession.get(); return [s.index, s.status, s.order[s.index]]; }), "after a reload").toEqual([2, "paused", "s30-m-to-ma"]);
  });

  test("hoarse ticked: four weeks or sooner on the card; 'End for today' ends it without the finishing card, 'ticked by mistake' gives it back", async ({ page }) => {
    await seedSungDay(page);
    await boot(page, { lang: "en" });
    await startClass2(page);
    await toStep4(page);
    await page.locator('#mode-hud [data-cls-flag="hoarse"]').check();
    await expect(page.locator("#rest-stop-t")).toHaveText("Hoarse or tired voice: we stop here");
    await expect(page.locator("#rest-stop-why")).toHaveText(/more than four weeks, see an ear, nose and throat doctor; sooner if there is pain, trouble breathing or swallowing, or you work with your voice/);
    // By mistake: the routine is the learner's again, and its way on works
    await page.locator("#btn-rest-undo").click();
    await expect(page.locator("#rest-stop")).toBeHidden();
    expect(await routine(page)).toMatchObject({ ex: "s29-m-scale", index: 0, status: "active" });
    await nextExercise(page);
    await expect.poll(() => routine(page)).toMatchObject({ ex: "s4-lip-trills", index: 1 });
    await nextExercise(page);
    await expect.poll(() => routine(page)).toMatchObject({ ex: "s30-m-to-ma", index: 2 });
    // Ticked again on the next lesson, and ended for today: home, no routine, no "done for today" card
    await toStep4(page);
    await page.locator('#mode-hud [data-cls-flag="hoarse"]').check();
    await page.locator("#btn-rest-end").click();
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().view)).toBe("home");
    expect(await page.evaluate(() => window.VTSession.get()), "the routine is over").toBeNull();
    await expect(page.locator("#loop-done"), "no finishing card for a day that hurt").toBeHidden();
  });

  test("pain ticked, then the learner leaves: the routine waits on that step, and the way back is theirs, with no card in the way", async ({ page }) => {
    await seedSungDay(page);
    await boot(page, { lang: "es" });
    await startClass2(page);
    await toStep4(page);
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    await expect(page.locator("#rest-stop")).toBeVisible();
    await page.locator('[data-view="home"]').first().click();
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().view)).toBe("home");
    expect(await routine(page), "paused on the step that hurt, nothing moved on").toMatchObject({ index: 0, status: "paused", live: false });
    // Back by the start panel: the same step, no rest card, and Start begins a take (the learner chose to go on)
    await page.locator("#btn-next-step").click();
    await expect.poll(() => routine(page)).toMatchObject({ ex: "s29-m-scale", index: 0 });
    await expect(page.locator("#rest-stop"), "the card was for the take that hurt, not for every return").toBeHidden();
    await startPractice(page);
    // Wrong: a rest stop kept past leaving refuses every Start on this step for good
    expect(await routine(page), "a take on the same step, the routine the learner's again").toMatchObject({ ex: "s29-m-scale", index: 0, status: "active", live: true });
  });
});

/**
 * Each part of the rest card is on screen and on top: the point at its first and last line hits the part itself,
 * not the sticky header over it, nor what lies outside the stage that clips it.
 */
function restCardShown(page) {
  return page.evaluate(() => {
    const hit = (sel) => {
      const el = document.querySelector(sel);
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2;
      const inset = Math.min(6, b.height / 2);
      return [b.top + inset, b.bottom - inset].every((y) => {
        const at = document.elementFromPoint(x, y);
        return !!at && el.contains(at);
      });
    };
    const sub = document.getElementById("rest-stop-sub");
    return {
      kicker: hit("#rest-stop-k"),
      title: hit("#rest-stop-t"),
      advice: hit("#rest-stop-why"),
      end: hit("#btn-rest-end"),
      undo: hit("#btn-rest-undo"),
      sub: sub.checkVisibility() ? hit("#rest-stop-sub") : "dropped",
    };
  });
}

test.describe("class lessons: the rest card is whole on screen", () => {
  const ALL = { kicker: true, title: true, advice: true, end: true, undo: true };
  // [width, height, language, page scrolled during the take, the repeat line kept]
  for (const [w, h, lang, scrolled, sub] of [
    [360, 740, "es", 470, true],
    [568, 320, "en", 0, "dropped"],
    [740, 360, "en", 0, true],
  ]) {
    const how = scrolled ? `, the page left ${scrolled} px down by the take` : "";
    test(`${w}x${h} ${lang}${how}: the title under no header, both ways out above the fold`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await seedSungDay(page);
      await boot(page, { lang });
      await startClass2(page);
      await toStep4(page);
      // Where a take can leave a phone's page (seen at 470 px): the stage, taller than the screen, half above it
      if (scrolled) await page.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), scrolled);
      await page.locator('#mode-hud [data-cls-flag="pain"]').check();
      await expect(page.locator("#rest-stop")).toBeVisible();
      await page.waitForTimeout(200);
      // Wrong: the kicker and title under the header (focus alone scrolls to the button), or "ticked by mistake"
      // cut by the stage at 568x320. Control: at 740x360 the card has room and keeps its repeat line.
      expect(await restCardShown(page)).toEqual({ ...ALL, sub });
    });
  }

  test("568x320 en: lesson controls stay stationary under a real pointer", async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await seedSungDay(page);
    await boot(page, { lang: "en" });
    await startClass2(page);
    await startPractice(page);
    const next = page.locator("#mode-hud [data-cls-next]");
    await nextStep(page.locator("#mode-hud"));
    await nextStep(page.locator("#mode-hud"));
    // Step 3 moves the strip when it hides the live tuning readouts. A pointer
    // left at the button's lower edge must not make the hit area oscillate.
    for (const button of [next, page.locator("#mode-hud [data-cls-replay]")]) {
      await page.mouse.move(0, 0);
      await expect(button).toBeVisible();
      await button.hover();
      // Observe beyond the global 120 ms transform transition; the old
      // hover lift otherwise has an initial frame with zero displacement.
      await page.waitForTimeout(200);
      expect(await button.evaluate((el) => el.matches(":hover"))).toBe(true);
      await expect(button).toHaveCSS("transform", "none");
      const box = await button.boundingBox();
      if (!box) throw new Error("Lesson control has no hit box");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height - 0.5);
      const spread = await button.evaluate(async (el) => {
        const ys = [];
        for (let i = 0; i < 20; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          ys.push(el.getBoundingClientRect().y);
        }
        return Math.max(...ys) - Math.min(...ys);
      });
      expect(spread, "the control does not move away from the pointer").toBeLessThan(0.1);
    }
    await nextStep(page.locator("#mode-hud"));
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeVisible();
  });
});

/**
 * Every text change in a region a screen reader announces (aria-live polite or assertive, role status/alert/log,
 * rendered), recorded in the page from now on: [ms, region, text].
 */
async function watchSpoken(page, onlyStep = 0) {
  await page.evaluate((k) => {
    window.__spoken = [];
    // A step to keep (1 to 4), read from the lesson when the change is seen; 0 keeps every step
    window.__onlyStep = k;
    const region = (n) => {
      const el = n.nodeType === 1 ? n : n.parentElement;
      const r = el && el.closest('[aria-live], [role="status"], [role="alert"], [role="log"]');
      if (!r || r.getAttribute("aria-live") === "off") return null;
      if (r.closest("[hidden], [aria-hidden='true']") || !r.checkVisibility({ visibilityProperty: true })) return null;
      return r;
    };
    new MutationObserver((recs) =>
      recs.forEach((rec) => {
        const r = region(rec.target);
        const st = window.VTApp.getState().modeInstance?.state;
        if (r && (!window.__onlyStep || (st && st.stage === window.__onlyStep - 1))) window.__spoken.push([performance.now(), r.dataset.clsSay != null ? "say" : r.id || r.className, (r.textContent || "").trim()]);
      })
    ).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, onlyStep);
}

/** Steps 1 and 2 of the open lesson, then into step 3 with the spoken regions watched. */
async function intoStep3(page) {
  await startPractice(page);
  const hud = page.locator("#mode-hud");
  await nextStep(hud);
  await watchSpoken(page, 3);
  await nextStep(hud);
  await expect(page.locator("#mode-hud .cls-stage").nth(2)).toHaveAttribute("aria-current", "step");
  return page.evaluate(() => performance.now());
}

test.describe("class lessons: step 3 read aloud for a listener on headphones", () => {
  test("without the headphones choice step 3 is silent: no announced region changes, in any lesson", async ({ page }) => {
    test.setTimeout(120000);
    await boot(page, { lang: "es" });
    for (const id of ["s29-m-scale", "s32-chord-hold", "s35-twang-ney"]) {
      await openExercise(page, id);
      await expect(page.locator("#mode-hud [data-cls-say-opt]"), `${id}: the choice is offered, off`).toHaveAttribute("aria-pressed", "false");
      await intoStep3(page);
      await page.waitForTimeout(6000);
      const spoken = await page.evaluate(() => window.__spoken);
      expect(spoken, `${id}: nothing spoken in step 3`).toEqual([]);
      // Control: step 3 has words on the page, and the recorder hears a change in step 4 (its cue is announced again)
      await expect(page.locator("#mode-hud [data-cls-cue]")).not.toHaveText("");
      await page.evaluate(() => (window.__onlyStep = 0));
      await nextStep(page.locator("#mode-hud"));
      await expect.poll(() => page.evaluate(() => window.__spoken.length), { message: `${id}: control, step 4 speaks` }).toBeGreaterThan(0);
      await stopPractice(page);
    }
  });

  test("with the headphones choice step 3's cue reaches a polite region, at most once every 5 s and only when it changes; the choice is kept", async ({ page }) => {
    test.setTimeout(90000);
    await boot(page, { lang: "es" });
    await openExercise(page, "s32-chord-hold");
    const opt = page.locator("#mode-hud [data-cls-say-opt]");
    await expect(opt).toHaveAccessibleName("Leer paso 3 en voz alta (llevo auriculares)");
    await opt.click();
    await expect(opt).toHaveAttribute("aria-pressed", "true");
    // Kept for the device: another lesson opens with it on
    await openExercise(page, "s31-melody-memory");
    await expect(page.locator("#mode-hud [data-cls-say-opt]"), "remembered on this device").toHaveAttribute("aria-pressed", "true");
    await openExercise(page, "s32-chord-hold");
    const t0 = await intoStep3(page);
    const say = page.locator("#mode-hud [data-cls-say]");
    await expect(say).toHaveAttribute("aria-live", "polite");
    await expect(say, "the first cue at once, naming the step").toHaveText(/^Paso 3\. /, { timeout: 2000 });
    // The chord's voices enter every couple of seconds, each a new cue: the region keeps to its pace
    await page.waitForTimeout(13000);
    const spoken = await page.evaluate(() => window.__spoken);
    const own = spoken.filter(([, r]) => r === "say");
    expect(spoken.filter(([, r]) => r !== "say"), "no other region speaks in step 3").toEqual([]);
    const cue = (await page.locator("#mode-hud [data-cls-cue]").textContent()).trim();
    expect(own.length, `announcements in 13 s: ${JSON.stringify(own.map(([t, , x]) => [Math.round(t - t0), x]))}`).toBeGreaterThanOrEqual(2);
    expect(own.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < own.length; i++) {
      expect(own[i][0] - own[i - 1][0], `gap before "${own[i][2]}"`).toBeGreaterThanOrEqual(4900);
      expect(own[i][2], "a repeat is not announced").not.toBe(own[i - 1][2]);
    }
    expect(cue.length, "control: the cue on the page").toBeGreaterThan(3);
    // Off again in step 3: the region empties and nothing more is said
    await page.locator("#mode-hud [data-cls-say-opt]").click();
    await expect(say).toHaveText("");
    const n = await page.evaluate(() => window.__spoken.length);
    await page.waitForTimeout(6000);
    expect(await page.evaluate((k) => window.__spoken.slice(k).filter(([, , x]) => x), n), "nothing after the choice is undone").toEqual([]);
    await stopPractice(page);
  });

  test("with the choice on, only step 3 is read: steps 1, 2 and 4 leave its region empty", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("vt_cls_say_v1", "1"));
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const say = page.locator("#mode-hud [data-cls-say]");
    const hud = page.locator("#mode-hud");
    // Each step's cue is written on entry and the frames run on: time enough for a region that reads every step
    await page.waitForTimeout(1500);
    await expect(say, "step 1").toHaveText("");
    await nextStep(hud);
    await page.waitForTimeout(1500);
    await expect(say, "step 2").toHaveText("");
    await nextStep(hud);
    await expect(say, "control: step 3 is read").toHaveText(/^Paso 3\. /);
    await nextStep(hud);
    await expect(page.locator("#mode-hud [data-cls-rate]")).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(say, "step 4").toHaveText("");
    await stopPractice(page);
  });

  test("with the choice on, a speaker the step-1 probe heard keeps step 3 silent", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("vt_cls_say_v1", "1"));
    await boot(page, { lang: "es" });
    await openExercise(page, "s29-m-scale");
    await startPractice(page);
    const hud = page.locator("#mode-hud");
    await nextStep(hud);
    // What the step-1 probe records when the reference reaches the microphone (js/modes/class-kit.js bleedFeed)
    await page.evaluate(() => (window.VTApp.getState().modeInstance.state.bleed = { frames: 40, heard: 40 }));
    await watchSpoken(page, 3);
    await nextStep(hud);
    await page.waitForTimeout(3000);
    expect(await page.evaluate(() => window.__spoken), "nothing read through a speaker the microphone hears").toEqual([]);
    await expect(page.locator("#mode-hud [data-cls-say-opt]"), "control: the choice is on").toHaveAttribute("aria-pressed", "true");
    await stopPractice(page);
  });

  test("the choice keeps the lanes: it takes no row of its own and keeps its 44px, upright, on its side and on a wide screen", async ({ page }) => {
    test.setTimeout(120000);
    const measure = () =>
      page.evaluate(() => {
        const o = document.querySelector("#mode-hud [data-cls-say-opt]");
        const b = o.getBoundingClientRect();
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        const panel = document.querySelector("#mode-hud .cls-panel").getBoundingClientRect();
        const lanes = Math.round(document.querySelector("#highway-stage canvas").getBoundingClientRect().height);
        // Upright, its place is the panel's top corner, beside the title (css/scenes/class.css), whatever the font
        const corner = Math.abs(b.top - panel.top) <= 2 && Math.abs(b.right - panel.right) <= 2;
        return { shown: !!o.offsetParent, w: Math.round(b.width), h: Math.round(b.height), hit: !!hit && o.contains(hit), inside: b.right <= panel.right + 1 && b.left >= panel.left - 1, lanes, word: o.querySelector(".cls-say-word").getBoundingClientRect().width > 2, corner };
      });
    // The same panel without the choice: what the lanes had before it
    const lanesWithout = async () => {
      await page.evaluate(() => (document.querySelector("#mode-hud [data-cls-say-opt]").style.display = "none"));
      await page.waitForTimeout(300);
      const px = await page.evaluate(() => Math.round(document.querySelector("#highway-stage canvas").getBoundingClientRect().height));
      await page.evaluate(() => (document.querySelector("#mode-hud [data-cls-say-opt]").style.display = ""));
      return px;
    };
    for (const [width, height] of [[360, 740], [740, 360], [667, 375], [568, 320], [1280, 800]]) {
      const at = `${width}x${height}`;
      await page.setViewportSize({ width, height });
      await boot(page, { lang: "es" });
      await openExercise(page, "s29-m-scale");
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.waitForTimeout(300);
      // Before Empezar, at every size: offered, whole and tappable
      const idle = await measure();
      expect(idle.shown && idle.w >= 44 && idle.h >= 44 && idle.hit && idle.inside, `${at}, before Empezar: ${JSON.stringify(idle)}`).toBe(true);
      // Upright (not a phone on its side), it sits in the panel's top corner, not in the buttons' row. The lanes alone
      // cannot tell: where the font wraps Replay and Next onto two rows (DejaVu Sans in CI), the choice fits beside
      // Next and takes no row, but with a narrower font it takes one of its own (LK64)
      const upright = !(height <= 500 && width >= 560);
      if (upright) expect(idle.corner, `${at}, before Empezar: in the panel's top corner`).toBe(true);
      await startPractice(page);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.waitForTimeout(300);
      const on = await measure();
      const without = await lanesWithout();
      if (width === 568) {
        // The row holds the steps and two buttons only: the choice waits for the take to stop
        expect(on.shown, `${at}: during the take the row has no room for it`).toBe(false);
      } else {
        expect(on.w, `${at}: 44px wide`).toBeGreaterThanOrEqual(44);
        expect(on.h, `${at}: 44px tall`).toBeGreaterThanOrEqual(44);
        expect(on.hit, `${at}: nothing painted over it`).toBe(true);
        expect(on.inside, `${at}: inside the panel`).toBe(true);
        expect(on.word, `${at}: its word shows only where there is room`).toBe(width >= 900);
        if (upright) expect(on.corner, `${at}: in the panel's top corner during the take`).toBe(true);
      }
      expect(without - on.lanes, `${at}: the lanes lose nothing to it`).toBeLessThanOrEqual(2);
      await stopPractice(page);
    }
  });
});
