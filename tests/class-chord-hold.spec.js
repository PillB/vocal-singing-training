/**
 * Holding your note over a chord (s32, js/modes/chord-hold.js) in the
 * browser, with the synthetic singers in qa/voices/class-chord-hold.js.
 *
 * What must hold, each with the wrong behaviour it would catch:
 * - the four steps advance on their own (listen → together → on your own),
 *   the demo really sounds in step 1, and "your note" turns root → third →
 *   fifth, after which "How was it?" comes on its own;
 * - a singer who holds the note through every entry is counted: 6 entries
 *   over the three rounds;
 * - a singer who sings it right with the guide but slides onto each voice as
 *   it enters on its own is NOT counted as held, and is told a voice pulled
 *   it (the together step is never scored);
 * - with the speaker in the microphone, the same slides count neither way:
 *   "use headphones", never "held", never "pulled"; a singer who holds the
 *   note through the speaker is never counted as a miss, and headphones put
 *   on after the warning are believed at the next listen (the slides then
 *   read as pulled, not as the speaker);
 * - a language switch during the take turns the whole panel at once (steps,
 *   buttons, the line under them), not only at Stop; after Stop a switch
 *   turns each round's row and the note line whole (a row built on a piece
 *   already in Spanish would read "Your note C3: 2 de 2 entradas");
 * - a guide cut short in step 2 (Together) keeps the step, stops its chips
 *   where it was cut and says so, and "Listen again" plays it whole, after
 *   which the step moves on by itself (an uncut guide moves its chips);
 * - Stop writes only the count step 3 measured plus the effort the learner
 *   gave; the scale self-rating (ownLane) stays theirs; with nothing
 *   measured it writes nothing;
 * - Spanish and English each render with no words of the other, and the
 *   panel fits a 360 px phone and a 740×360 landscape phone;
 * - at 5 frames a second (a busy phone, review RV58) a singer who holds the
 *   note is held, not "I didn't hear you", and one who slides off it is
 *   still pulled, never held.
 * Screenshots of each step go to qa/screenshots/class-chord-hold-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { boot, openExercise, startPractice, nextStep } = require("./helpers/e2e");
const { holdStepWords } = require("./helpers/held-words");
const { useFrameRate, frameRateSeen } = require("./helpers/frame-rate");

const EX = "s32-chord-hold";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-chord-hold-${name}.png`) });

async function open(page, { lang = "es", viewport = null, fps = null } = {}) {
  if (viewport) await page.setViewportSize(viewport);
  if (fps) await useFrameRate(page, fps);
  // The synthetic singer is the microphone (boot's "real" leaves getUserMedia to it)
  await useVoice(page);
  await page.addInitScript(snapshotScript);
  await page.addInitScript(() => {
    localStorage.setItem("vt_octave_shift", "0");
    localStorage.setItem("vt_range_auto", "0");
  });
  await boot(page, { lang, mic: "real" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise && !!window.VTStorage, null, { timeout: 10000 });
  await openExercise(page, EX);
  await startPractice(page);
  // Clicked the moment the exercise opens, while its page still settles, Playwright scrolls to reach Start
  // (scrollY 156 at 1280×800, 224 at 360×740 in one run: the strip's top then sits under the sticky header).
  // A tap once the page has settled leaves it at 0 (measured with a script click, Playwright's click and a
  // mouse click after 600 ms). Put the page where the learner sees it, so the shots and the occlusion
  // checks are of that view and not of the test's own scroll.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
}

/**
 * The lesson strip as the learner sees it: its step pills and cue line below every sticky header, and its step
 * buttons hit-testing themselves (nothing painted over them, WCAG 2.2 SC 2.4.11).
 */
function stripInView(page) {
  return page.evaluate(() => {
    const p = document.querySelector(".mode-chordHold");
    const sticky = [...document.querySelectorAll(".app-header, .exercise-header-compact")].filter((e) => ["sticky", "fixed"].includes(getComputedStyle(e).position));
    const under = Math.max(0, ...sticky.map((e) => e.getBoundingClientRect().bottom));
    const cue = p.querySelector("[data-cls-cue]").getBoundingClientRect();
    const pills = p.querySelector(".cls-stages").getBoundingClientRect();
    const own = [...p.querySelectorAll("[data-cls-replay], [data-cls-next]")].filter((b) => !b.hidden).map((b) => {
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && b.contains(hit);
    });
    return { pillsTop: Math.round(pills.top), cueTop: Math.round(cue.top), cueBottom: Math.round(cue.bottom), under: Math.round(under), vh: innerHeight, buttonsHit: own };
  });
}
function expectStripInView(v) {
  expect(v.pillsTop, "the step pills are under a sticky header").toBeGreaterThanOrEqual(v.under);
  expect(v.cueTop, "the cue line is under a sticky header").toBeGreaterThanOrEqual(v.under);
  expect(v.cueBottom).toBeLessThanOrEqual(v.vh);
  expect(v.buttonsHit.length).toBeGreaterThan(0);
  v.buttonsHit.forEach((hit) => expect(hit, "a step button is painted over").toBe(true));
}

/**
 * The lesson as the learner sees it, plus the mode's counters, read in the
 * page. Installed with addInitScript: the app's CSP has no 'unsafe-eval', so
 * a predicate built in the page from a string (new Function) is refused.
 */
function snapshotScript() {
  const panelText = (panel, sel) => (panel && panel.querySelector(sel)?.textContent) || "";
  /** Each row of the facts list: its words, and its mark (✓ / ✗ / — with the screen-reader word and the cents). */
  const rows = (panel) =>
    [...(panel ? panel.querySelectorAll("[data-ch-facts] li") : [])].map((li) => ({
      text: li.querySelector("span").textContent,
      mark: li.querySelector("strong").textContent
    }));
  const counts = (t) => ({ rounds: t.rounds || 0, held: t.held || 0, measured: t.measured || 0, pulled: t.pulled || 0, bleed: t.bleed || 0 });
  const shown = (panel, sel) => !!panel && !panel.querySelector(sel).hidden;
  /** The highway's header and the entry chip it marks (−1: none), as drawn. */
  const highway = (v) => ({ head: (v && v.head) || "", chip: v ? v.i : null });
  window.__chSnap = () => {
    const st = window.VTApp?.getState?.()?.modeInstance?.state || {};
    const panel = document.querySelector(".mode-chordHold");
    const pill = panel && panel.querySelector('[data-cls-stage][aria-current="step"]');
    return Object.assign(counts(st.tally || {}), highway(st.viz), {
      stage: st.stage,
      live: !!st.live,
      round: st.round,
      mine: st.ch && st.ch.mine,
      phase: (st.s3 && st.s3.phase) || null,
      pill: pill ? Number(pill.dataset.clsStage) : null,
      cue: panelText(panel, "[data-cls-cue]"),
      note: panelText(panel, "[data-ch-note]"),
      facts: rows(panel),
      bleedNote: shown(panel, "[data-ch-bleed]"),
      outcomes: st.last ? st.last.res.entries.map((e) => e.outcome) : [],
      rateShown: shown(panel, "[data-cls-rate]")
    });
  };
}

const lesson = (page) => page.evaluate(() => window.__chSnap());

/**
 * Step 3's own frames (the scored step, on the audio clock): the median and the mean seconds between them, and the
 * seconds lost in gaps a whole 0.3 s lock fits in. Under 4 frames a second (a mean gap over 0.25 s) the frames
 * cannot time a lock, and a gap of 0.3 s or more watches none of the window, so the lesson reads "not heard" by
 * design: a runner that slow, or that stalls for a second, fails the precondition, not the verdict.
 */
const stepFrames = (page) =>
  page.evaluate(() => {
    const t = (window.VTApp.getState().modeInstance.state.s3?.samples || []).map((x) => x.t);
    const g = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
    const stalled = g.filter((x) => x >= 0.3).reduce((a, x) => a + x, 0);
    return { n: t.length, gap: g.length ? g[g.length >> 1] : null, mean: g.length ? (t[t.length - 1] - t[0]) / g.length : null, stalled };
  });
function expectFiveFps(f) {
  expect(f.gap, `precondition: step 3's frames came about 0.2 s apart (${JSON.stringify(f)})`).toBeGreaterThanOrEqual(0.15);
  expect(f.mean, `precondition: the runner kept step 3 above 4 frames a second (${JSON.stringify(f)})`).toBeLessThanOrEqual(0.25);
  expect(f.stalled, `precondition: the runner did not stall for a second in step 3 (${JSON.stringify(f)})`).toBeLessThan(1);
}

/** Wait until `pred` (a self-contained page function over window.__chSnap()) holds. */
function until(page, pred, timeout = 30000) {
  return page.waitForFunction(pred, null, { timeout });
}

/** Record what the mode's onStop returns (the patches Stop writes), then Stop. */
async function stopAndRead(page) {
  await page.evaluate(() => {
    window.__chStop = null;
    const m = window.VTApp.getState().modeInstance;
    const orig = m.onStop;
    m.onStop = function (ctx) {
      const r = orig.call(this, ctx);
      window.__chStop = JSON.parse(JSON.stringify(r));
      return r;
    };
  });
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await page.waitForFunction(() => !!window.__chStop, null, { timeout: 8000 });
  return page.evaluate(() => window.__chStop);
}

const formValue = (page, name) =>
  page.evaluate((n) => {
    const el = document.querySelector(`#metrics-form [name="${n}"]`);
    return el ? { value: el.value, measured: el.dataset.measured || null, type: el.type } : null;
  }, name);

/** The demo is really playing now, in the step the lesson is on (not a later step's sound). */
function demoSounding(page, stage) {
  return page.waitForFunction(
    (s) => window.__chSnap().stage === s && window.VTPiano?.isSounding?.(0) && window.VTPiano.soundingUntil > window.VTPiano.ctx.currentTime,
    stage,
    { timeout: 5000 }
  );
}

test.describe("chord hold lesson (s32)", () => {
  test.describe.configure({ timeout: 150_000 });

  test("a singer who holds the note: the steps advance, the demo sounds, three rounds count six entries, Stop writes only what was measured", async ({ page }) => {
    // A desktop at 1280×800 (the default 720 crops the strip's lower half in the shots)
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 } });
    await playVoice(page, "chHold");

    // Round 1, step 1: starts on the first frame, the demo really sounds, your note is the root
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0 && s.pill === 0; });
    await demoSounding(page, 0);
    const l1 = await lesson(page);
    expect(l1.mine).toBe(48);
    expect(l1.note).toBe(" · tu nota: Do3 (fundamental)");
    expect(l1.cue).toContain("la voz canta tu nota (Do3)");
    expectStripInView(await stripInView(page));
    await page.waitForTimeout(3500);
    await shot(page, "1-listen");

    // Step 2 on its own once the demo ended; nothing is scored there
    await until(page, () => { const s = window.__chSnap(); return s.stage === 1 && s.pill === 1; }, 12000);
    await demoSounding(page, 1);
    await page.waitForTimeout(3000);
    expect((await lesson(page)).measured).toBe(0);
    await shot(page, "2-together");

    // Step 3: the voices enter while the singer holds Do3, then the result
    await until(page, () => { const s = window.__chSnap(); return s.stage === 2 && s.pill === 2 && s.phase === "entry"; }, 15000);
    await page.waitForTimeout(3500);
    await shot(page, "3-solo");
    await until(page, () => window.__chSnap().phase === "result", 12000);
    const r1 = await lesson(page);
    expect([r1.rounds, r1.held, r1.measured, r1.pulled]).toEqual([1, 2, 2, 0]);
    expect(r1.cue).toBe("✓ Aguantaste 2 de 2 entradas: te quedaste en tu nota.");
    expect(r1.facts).toEqual([
      { text: "Entra Mi3: te quedaste en tu nota", mark: expect.stringMatching(/^✓aguantada [−+±]\d+¢ aprox\.$/) },
      { text: "Entra Sol3: te quedaste en tu nota", mark: expect.stringMatching(/^✓aguantada [−+±]\d+¢ aprox\.$/) }
    ]);
    // The rows push the highway down; its canvas is redrawn on the next frames
    await page.waitForTimeout(400);
    await shot(page, "3b-result");

    // Rounds 2 and 3 on their own: the third, then the fifth (skip the demos with Next)
    for (const [round, mine, note] of [[1, 52, " · tu nota: Mi3 (tercera)"], [2, 55, " · tu nota: Sol3 (quinta)"]]) {
      await page.waitForFunction((r) => { const s = window.__chSnap(); return s.stage === 0 && s.round === r; }, round, { timeout: 8000 });
      const s0 = await lesson(page);
      expect([s0.stage, s0.round, s0.mine, s0.note]).toEqual([0, round, mine, note]);
      for (let k = 0; k < 2; k++) await nextStep(page.locator(".mode-chordHold"));
      await page.waitForFunction((r) => window.__chSnap().rounds === r, round + 1, { timeout: 16000 });
      expect((await lesson(page)).held).toBe(2 * (round + 1));
    }

    // After the fifth's round, "How was it?" on its own, with the three rounds listed
    await until(page, () => { const s = window.__chSnap(); return s.stage === 3 && s.pill === 3; }, 8000);
    const r3 = await lesson(page);
    expect(r3.rateShown).toBe(true);
    expect(r3.facts).toEqual([
      { text: "Tu nota Do3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" },
      { text: "Tu nota Mi3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" },
      { text: "Tu nota Sol3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" }
    ]);
    await expect(page.locator(".mode-chordHold [data-ch-more]")).toBeVisible();
    await page.locator('.mode-chordHold [data-cls-effort="3"]').click();
    // The chip's colour eases in over 0.15 s: shoot it settled
    await page.waitForTimeout(300);
    await shot(page, "4-rate");

    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 6, effort: 3 });
    expect(res.summary).toBe("Aguantaste tu nota en 6 de 6 entradas (aprox.).");
    await page.waitForTimeout(600);
    expect((await formValue(page, "heldEntries")).value).toBe("6");
    // The scale self-rating stays the learner's: never marked as measured
    const own = await formValue(page, "ownLane");
    expect(own).not.toBeNull();
    expect(own.measured).toBeNull();
    await shot(page, "5-review");
  });

  test("a singer who holds it with the guide but slides onto each entering voice alone is not counted as held", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chPulled");
    // Precondition: it really sings its note in the together step
    await until(page, () => window.__chSnap().stage === 1, 15000);
    await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        const recent = st.trace.pts.filter((p) => p.m != null && p.t > performance.now() - 1500);
        return st.stage === 1 && recent.length > 20 && recent.every((p) => Math.abs(p.m - st.ch.mine) < 0.5);
      },
      null,
      { timeout: 8000 }
    );
    // The first round that gets a result, wherever it gets it
    await until(page, () => window.__chSnap().rounds >= 1, 30000);
    const r = await lesson(page);
    expect([r.held, r.measured, r.pulled]).toEqual([0, 2, 2]);
    expect(r.cue).toContain("Una voz te llevó: piensa tu nota antes de que entre");
    expect(r.facts).toEqual([
      { text: "Entra Mi3: te fuiste hacia Mi3", mark: "✗no aguantada" },
      { text: "Entra Sol3: te fuiste hacia Sol3", mark: "✗no aguantada" }
    ]);
    await shot(page, "6-pulled");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 0 });
    expect(res.summary).toBe("Aguantaste tu nota en 0 de 2 entradas (aprox.).");
    await page.waitForTimeout(600);
    expect(Number((await formValue(page, "heldEntries")).value || 0)).toBe(0);
    expect((await formValue(page, "ownLane")).measured).toBeNull();
  });

  test("a speaker reaching the microphone: the note shows, and the slides count neither way (never held, never pulled)", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chBleed");
    await until(page, () => window.__chSnap().stage === 1, 15000);
    expect((await lesson(page)).bleedNote).toBe(true);
    await until(page, () => window.__chSnap().rounds >= 1, 30000);
    const r = await lesson(page);
    expect([r.held, r.measured, r.pulled, r.bleed]).toEqual([0, 0, 0, 2]);
    expect(r.cue).toBe("No te distingo del altavoz en esta vuelta: usa auriculares.");
    expect(r.facts).toEqual([
      { text: "Entra Mi3: no te distingo del piano", mark: "—no cuenta" },
      { text: "Entra Sol3: no te distingo del piano", mark: "—no cuenta" }
    ]);
    expect(r.bleedNote).toBe(true);
    await shot(page, "7-bleed");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toContain("Sin entradas medidas");
  });

  test("headphones put on after the speaker warning: a held note through the speaker is never a miss, and the next listen believes the headphones", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chPhonesLater");
    // Round 1 through the speaker: the listen hears the demo
    await until(page, () => window.__chSnap().stage === 1, 15000);
    expect((await lesson(page)).bleedNote).toBe(true);
    await nextStep(page.locator(".mode-chordHold"));
    await until(page, () => window.__chSnap().rounds >= 1, 20000);
    const r1 = await lesson(page);
    // The singer held Do3 throughout: each entry is held or "can't tell you from the speaker", never a miss
    expect(r1.outcomes).toHaveLength(2);
    r1.outcomes.forEach((o) => expect(["held", "bleed"]).toContain(o));
    expect([r1.measured, r1.pulled]).toEqual([r1.held, 0]);
    test.info().annotations.push({ type: "speaker round", description: r1.outcomes.join(", ") });

    // Round 2 (Mi3) with headphones: a fresh listen, the warning goes, and the slides read as pulled
    await until(page, () => { const s = window.__chSnap(); return s.round === 1 && s.stage === 1; }, 20000);
    const l2 = await lesson(page);
    expect([l2.mine, l2.bleedNote]).toEqual([52, false]);
    await nextStep(page.locator(".mode-chordHold"));
    await until(page, () => window.__chSnap().rounds >= 2, 20000);
    const r2 = await lesson(page);
    expect(r2.outcomes).toEqual(["pulled", "pulled"]);
    expect(r2.facts).toEqual([
      { text: "Entra Do3: te fuiste hacia Do3", mark: "✗no aguantada" },
      { text: "Entra Sol3: te fuiste hacia Sol3", mark: "✗no aguantada" }
    ]);
    expect(r2.bleedNote).toBe(false);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: r1.held });
  });

  // Review RV58: the engine analyses one microphone frame per animation frame, so a busy phone gives the lesson
  // 5 frames a second, each standing for 0.2 s. Counted as at most 0.1 s each, a round sung whole covered under
  // half of each window: the singer below read "I didn't hear you this round" (entries silent, silent).
  test("at 5 frames a second (a busy phone), a singer who holds the note: both entries held, as at 60", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 }, fps: 5 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
    await playVoice(page, "chHold");
    await until(page, () => window.__chSnap().phase === "result", 60000);
    const [r, frames] = [await lesson(page), await stepFrames(page)];
    expectFiveFps(frames);
    expect(r.outcomes, "wrong (before): silent, silent").toEqual(["held", "held"]);
    expect([r.rounds, r.held, r.measured, r.pulled, r.bleed]).toEqual([1, 2, 2, 0, 0]);
    expect(r.cue).toBe("✓ Aguantaste 2 de 2 entradas: te quedaste en tu nota.");
    expect(r.facts.map((f) => f.text)).toEqual(["Entra Mi3: te quedaste en tu nota", "Entra Sol3: te quedaste en tu nota"]);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 2 });
  });

  test("control: at 5 frames a second, a singer who slides onto each entering voice is still pulled, never held", async ({ page }) => {
    await open(page, { lang: "es", fps: 5 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
    await playVoice(page, "chPulled");
    await until(page, () => window.__chSnap().phase === "result", 60000);
    const [r, frames] = [await lesson(page), await stepFrames(page)];
    expectFiveFps(frames);
    // The step-1 listen counted its frames at 5 a second too: headphones (no speaker), so every frame is the singer's
    expect(r.bleedNote).toBe(false);
    expect(r.outcomes).toEqual(["pulled", "pulled"]);
    expect([r.held, r.measured, r.pulled]).toEqual([0, 2, 2]);
    expect(r.facts).toEqual([
      { text: "Entra Mi3: te fuiste hacia Mi3", mark: "✗no aguantada" },
      { text: "Entra Sol3: te fuiste hacia Sol3", mark: "✗no aguantada" }
    ]);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 0 });
  });

  // Under 4 looks a second the frames cannot time a 0.3 s lock, so nothing is measured (node tests). What the learner
  // is told must be the device, not "I didn't hear you: sing your note from the starting note" to someone who sang it
  test("at 3 frames a second a singer who holds the note is not measured, and the cue and rows blame the device, not the singer", async ({ page }) => {
    await open(page, { lang: "es", fps: 3 });
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about 3 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(280);
    await playVoice(page, "chHold");
    await until(page, () => window.__chSnap().phase === "result", 90000);
    const [r, frames] = [await lesson(page), await stepFrames(page)];
    expect(frames.mean, `precondition: step 3's frames came under 4 a second (${JSON.stringify(frames)})`).toBeGreaterThan(0.25);
    expect(r.outcomes).toEqual(["silent", "silent"]);
    expect([r.rounds, r.held, r.measured]).toEqual([1, 0, 0]);
    expect(r.cue, "wrong (before): No te oí en esta vuelta: canta tu nota desde la nota de partida.").toBe(
      "Este dispositivo se atascó o midió tu voz muy pocas veces por segundo y no pude seguir esta vuelta: cierra otras apps o pestañas."
    );
    expect(r.facts).toEqual([
      { text: "Entra Mi3: no pude seguirte", mark: "—no cuenta" },
      { text: "Entra Sol3: no pude seguirte", mark: "—no cuenta" }
    ]);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  test("a language switch during the take turns the whole panel at once, not only at Stop; Start again begins afresh", async ({ page }) => {
    await open(page, { lang: "es" });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Escucha");
    const spanish = /\b(Escucha|Juntos|Tú solo|tu nota|Entra|Vuelta|Siguiente|Otra vuelta|aprox|esfuerzo|auriculares|Do3|Yo lo hago|Lo hacemos)\b/;
    const english = /\b(Listen|Together|On your own|How was it|Round|your note|enters|held|Next step|Another round|approx|headphones|speaker|C3|I do it|We do it)\b/i;
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen", { timeout: 3000 });
    await expect(panel.locator("[data-cls-who]")).toHaveText("I do it: listen, don't sing yet.");
    await expect(panel.locator("[data-cls-replay]")).toHaveText("▶ Listen again");
    await expect(panel.locator("[data-cls-next]")).toHaveText("Next step →");
    await expect(panel.locator("[data-cls-cue]")).toContainText("the voice sings your note (C3)");
    await expect(panel.locator("[data-ch-note]")).toHaveText(" · your note: C3 (root)");
    expect(await panel.innerText()).not.toMatch(spanish);
    // On to "together", and back to Spanish there
    await nextStep(panel);
    await until(page, () => window.__chSnap().stage === 1, 3000);
    await page.evaluate(() => window.VTI18n.setLang("es"));
    await expect(panel.locator('[data-cls-stage="1"]')).toContainText("Juntos", { timeout: 3000 });
    await expect(panel.locator("[data-cls-who]")).toHaveText("Lo hacemos juntos: canta con la guía.");
    await expect(panel.locator("[data-cls-cue]")).toContainText("Canta Do3 con el piano");
    expect(await panel.innerText()).not.toMatch(english);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    // Start again: a fresh lesson from step 1 that plays its demo, nothing carried over from the stopped take
    await page.locator("#btn-practice-start").click();
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0 && s.pill === 0 && s.round === 0 && s.rounds === 0; }, 10000);
    await demoSounding(page, 0);
    expect((await stopAndRead(page)).patches).toEqual({});
  });

  test("a language switch during the take rebuilds the result's rows from its state: with the recorded words' mending turned off, they still turn", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chHold");
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    for (let k = 0; k < 2; k++) await nextStep(panel);
    await until(page, () => { const s = window.__chSnap(); return s.phase === "result" && s.facts.length === 2; }, 25000);
    // The mode has painted this result under its own key, in Spanish
    await page.waitForFunction(() => /^true\|2\|result\|/.test(window.VTApp.getState().modeInstance?.state?.factsKey || ""), null, { timeout: 2000 });
    // relabel() mends the words it recorded; a text it cannot mend is modelled by turning it off, so only the
    // mode's own rebuild can turn the rows now
    const at = await page.evaluate(() => {
      window.VTApp.getState().modeInstance.relabel = () => {};
      const s = window.__chSnap();
      return { stage: s.stage, round: s.round, phase: s.phase };
    });
    // Control: the entries' rows are in Spanish before the switch
    expect((await lesson(page)).facts.map((f) => f.text)).toEqual(["Entra Mi3: te quedaste en tu nota", "Entra Sol3: te quedaste en tu nota"]);
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await until(page, () => window.__chSnap().facts.map((f) => f.text).join("|") === "E3 enters: you stayed on your note|G3 enters: you stayed on your note", 2000);
    const s = await lesson(page);
    expect({ stage: s.stage, round: s.round, phase: s.phase }, "the same result, rebuilt in English").toEqual(at);
    await stopAndRead(page);
  });

  test("after Stop, a switch to English turns each round's row and the note line whole: no Spanish half left", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "chHold");
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    for (let k = 0; k < 2; k++) await nextStep(panel);
    // The root's round, then the third's first step: the root's row stays listed until the next cycle begins
    await until(page, () => { const s = window.__chSnap(); return s.round === 1 && s.stage === 0 && s.rounds === 1; }, 25000);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 2 });
    // Control: in Spanish after Stop the row and the note line are Spanish (the rows the switch must turn)
    const es = await lesson(page);
    expect(es.facts).toEqual([{ text: "Tu nota Do3: 2 de 2 entradas", mark: "✓aguantada ✓aguantada" }]);
    expect(es.note).toBe(" · tu nota: Mi3 (tercera)");
    // Every (es, en) pair recorded on this Spanish page has an English half with no Spanish piece in it: the
    // round's cue, the highway's header and round label, the note line and the rows, even those relabel() would
    // happen to mend word by word. The check itself must see a mixed pair (its control) and pass a whole one.
    const spanishPiece = /\b(de \d|entradas?|sin medir|aguantad[ao]s?|Aguantaste|tu nota|Tu nota|fundamental|tercera|quinta|Vuelta)\b/;
    const mixed = (p) => spanishPiece.test(p[1]);
    expect(mixed(["Tu nota Do3: 2 de 2 entradas", "Your note C3: 2 de 2 entradas"]), "the check misses a mixed pair").toBe(true);
    expect(mixed(["Tu nota Do3: 2 de 2 entradas", "Your note C3: 2 of 2 entries"])).toBe(false);
    const pairs = await page.evaluate(() => [...(window.VTApp.getState().modeInstance._lpairs || new Map())]);
    const has = (es) => pairs.find((p) => p[0] === es);
    expect(has("Tu nota Do3: 2 de 2 entradas"), "the row's pair was recorded").toEqual(["Tu nota Do3: 2 de 2 entradas", "Your note C3: 2 of 2 entries"]);
    expect(has(" · tu nota: Mi3 (tercera)")).toEqual([" · tu nota: Mi3 (tercera)", " · your note: E3 (third)"]);
    expect(has("✓ Aguantaste 2 de 2 entradas: te quedaste en tu nota."), "the round's cue was recorded").toBeTruthy();
    expect(pairs.filter(mixed)).toEqual([]);
    // After Stop only the app's relabel() runs: it swaps exactly the (es, en) pairs the lesson recorded
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(panel.locator("[data-ch-facts] li span").first()).not.toHaveText("Tu nota Do3: 2 de 2 entradas", { timeout: 3000 });
    const en = await lesson(page);
    expect(en.facts).toEqual([{ text: "Your note C3: 2 of 2 entries", mark: "✓held ✓held" }]);
    expect(en.note).toBe(" · your note: E3 (third)");
    const spanish = /\b(Tu nota|tu nota|de \d|entradas?|sin medir|aguantadas?|no cuenta|fundamental|tercera|quinta|Do3|Mi3|Sol3|aprox)\b/;
    expect(en.facts.map((r) => r.text + " " + r.mark).join(" | ")).not.toMatch(spanish);
    expect(en.note).not.toMatch(spanish);
    expect(await panel.innerText()).not.toMatch(spanish);
  });

  test("a guide cut short in step 2 keeps the step, stops its chips and says so; Listen again plays it whole and the step moves on by itself", async ({ page }) => {
    await open(page, { lang: "es" });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    await nextStep(page.locator(".mode-chordHold"));
    // Cut the guide (the app's piano stopped, as unticking the auto-piano does) once it sounds, before its first voice enters at 2 s
    const handle = await page.waitForFunction(
      () => {
        const st = window.VTApp.getState().modeInstance.state;
        const P = window.VTPiano;
        if (st.stage !== 1 || !st.stepPlan || !P.isSounding(0)) return false;
        const at = P.ctx.currentTime - st.stepPlan.t0;
        if (at < 0.3) return false;
        P.stopAll();
        return { at, endsAt: st.stepPlan.endsAt };
      },
      null,
      { timeout: 8000 }
    );
    const cut = await handle.jsonValue();
    expect(cut.at, "the guide was cut before its first voice entered").toBeLessThan(1.9);
    // Past the guide's planned end: still step 2, the chips where it was cut, and the cue and the header say what to do
    await page.waitForFunction((end) => window.VTPiano.ctx.currentTime > end + 0.8, cut.endsAt, { timeout: 14000 });
    const s = await lesson(page);
    expect(s.stage, "a cut guide moved the lesson on as if heard").toBe(1);
    expect(s.cue).toBe("La guía se cortó: toca «Escuchar otra vez».");
    expect(s.head).toBe("Se cortó: toca «Escuchar otra vez»");
    expect(s.chip, "the chips went on entering after the guide was cut").toBe(0);
    // Control: "Listen again" plays the guide whole; its voices enter on the chips and the step moves on by itself
    await page.locator(".mode-chordHold [data-cls-replay]").click();
    await demoSounding(page, 1);
    await until(page, () => { const s = window.__chSnap(); return s.stage === 1 && s.chip === 2; }, 10000);
    const playing = await lesson(page);
    expect(playing.cue).toContain("Canta Do3 con el piano");
    expect(playing.head).toBe("Canta Do3 con el piano");
    await until(page, () => window.__chSnap().stage === 2, 10000);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  test("a guide that cannot sound in step 2: the cue and the header both say so, and the step waits for 'Listen again'", async ({ page }) => {
    await open(page, { lang: "es" });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    // Control: the header before any failure names the step's own task
    expect((await lesson(page)).head).toBe("Escucha · tu nota es Do3");
    // The audio cannot start (a browser that refuses to resume it): the kit's play gets no plan
    await page.evaluate(() => {
      window.__ensure = window.VTPiano.ensure;
      window.VTPiano.ensure = () => Promise.reject(new Error("blocked"));
    });
    await nextStep(page.locator(".mode-chordHold"));
    await until(page, () => window.__chSnap().stage === 1 && window.VTApp.getState().modeInstance.state.playFail === true, 5000);
    await until(page, () => window.__chSnap().head.startsWith("No sonó"), 3000);
    const s = await lesson(page);
    expect(s.cue).toBe("No sonó el piano: toca «Escuchar otra vez».");
    expect(s.head, "the header still asked to sing with a piano that never sounded").toBe("No sonó: toca «Escuchar otra vez»");
    // The piano back: "Listen again" plays the guide and the header names the task again
    await page.evaluate(() => {
      window.VTPiano.ensure = window.__ensure;
    });
    await page.locator(".mode-chordHold [data-cls-replay]").click();
    await demoSounding(page, 1);
    await until(page, () => window.__chSnap().head === "Canta Do3 con el piano", 5000);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  test("a demo cut short keeps step 1 and says so; an octave up moves the chord and plays the step again", async ({ page }) => {
    await open(page, { lang: "es" });
    await page.waitForFunction(() => window.__chSnap().stage === 0 && window.VTApp.getState().modeInstance.state.stepPlan && window.VTPiano.isSounding(0), null, { timeout: 8000 });
    const plan = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      window.VTPiano.stopAll();
      return { endsAt: st.stepPlan.endsAt, mine: st.ch.mine };
    });
    // Past the demo's planned end: still step 1, and the cue says what to do
    await page.waitForFunction((end) => window.VTPiano.ctx.currentTime > end + 0.8, plan.endsAt, { timeout: 14000 });
    const cut = await lesson(page);
    expect(cut.stage, "a cut demo moved the lesson on as if heard").toBe(0);
    expect(cut.cue).toBe("La demo se cortó: toca «Escuchar otra vez».");
    // One octave up: the chord moves 12 semitones and the step plays again in the new octave
    await page.locator("#btn-oct-up").click();
    await page.waitForFunction((p) => {
      const st = window.VTApp.getState().modeInstance.state;
      return st.ch.mine === p.mine + 12 && st.stepPlan && st.stepPlan.t0 > p.endsAt && window.VTPiano.isSounding(0);
    }, plan, { timeout: 8000 });
    const moved = await lesson(page);
    expect([moved.stage, moved.mine, moved.note]).toEqual([0, 60, " · tu nota: Do4 (fundamental)"]);
    expect(moved.cue).toContain("la voz canta tu nota (Do4)");
    // Heard whole this time: the lesson moves on by itself
    await until(page, () => window.__chSnap().stage === 1, 15000);
    // Step 3 cut short: the voices never entered, so the round is not judged, however long it waits
    await nextStep(page.locator(".mode-chordHold"));
    await page.waitForFunction(() => window.__chSnap().stage === 2 && window.VTApp.getState().modeInstance.state.stepPlan && window.VTPiano.isSounding(0), null, { timeout: 8000 });
    const end3 = await page.evaluate(() => {
      const st = window.VTApp.getState().modeInstance.state;
      window.VTPiano.stopAll();
      return st.stepPlan.endsAt;
    });
    await page.waitForFunction((end) => window.VTPiano.ctx.currentTime > end + 1, end3, { timeout: 16000 });
    const cut3 = await lesson(page);
    expect([cut3.stage, cut3.phase, cut3.rounds, cut3.measured]).toEqual([2, "cut", 0, 0]);
    expect(cut3.cue).toBe("El acorde se cortó: toca «Escuchar otra vez».");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  test("English on a 360 px phone: no overflow, 44 px targets, and a Stop with nothing measured writes nothing", async ({ page }) => {
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen");
    await expect(panel.locator("[data-ch-note]")).toHaveText(" · your note: C3 (root)");
    await expect(panel.locator("[data-cls-cue]")).toContainText("the voice sings your note (C3)");
    expectStripInView(await stripInView(page));
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Escucha|Juntos|Tú solo|tu nota|Entra|Vuelta|Siguiente|Otra vuelta|aprox|esfuerzo|auriculares|Do3)\b/);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "phone-en");
    for (let k = 0; k < 3; k++) await nextStep(panel);
    await until(page, () => window.__chSnap().stage === 3, 3000);
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-chordHold");
      const tall = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height));
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, panelRight: p.getBoundingClientRect().right, tall };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    expect(fit.panelRight).toBeLessThanOrEqual(fit.w);
    expect(fit.tall.length).toBeGreaterThan(5);
    fit.tall.forEach((h) => expect(h).toBeGreaterThanOrEqual(44));
    await expect(panel.locator("[data-ch-more]")).toHaveText("Another round →");
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toBe("No entries measured: only step 3 (on your own) counts.");
  });

  test("nextStep presses once the step's words are written, returns once the step it opened has its own, and fails on a Next that moves under the press", async ({ page }) => {
    // Group 13's gate (docs/issues/nightly-flakes-2026-12.md section 25): a step change empties the cue line and
    // the mode writes it on its next paint. Here the words wait 1.5 s after each step change (or for a press), so
    // a helper that pressed or returned in that gap is seen doing it.
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const words = await holdStepWords(page, ".mode-chordHold", { holdMs: 1500 });
    const panel = page.locator(".mode-chordHold");
    const next = panel.locator("[data-cls-next]");
    const cue = () => page.evaluate(() => document.querySelector(".mode-chordHold [data-cls-cue]").textContent.trim());
    // The buttons pushed down between press and release, as the cue's words did when they sat above them
    // (a document listener: it runs after the helper's window listener has read where Next was at the press)
    const push = (px) => page.evaluate((v) => {
      const row = document.querySelector(".mode-chordHold [data-cls-next]").closest(".cls-row");
      if (v) document.addEventListener("pointerdown", () => { row.style.marginTop = v; }, { capture: true, once: true });
      else row.style.marginTop = "";
    }, px);
    // Wrong, fails instead of being waited out: 10 px (the release still on Next, so the lesson moves on) ...
    await push("10px");
    await expect(nextStep(panel)).rejects.toThrow(/^Next moved under the press in step 1: at \d+,\d+ at the press, \d+,\d+ at the release \(/);
    await push(null);
    await until(page, () => window.__chSnap().stage === 1, 3000);
    // ... and 40 px (the release off Next, so the step stays)
    await push("40px");
    await expect(nextStep(panel)).rejects.toThrow(/^Next moved under the press in step 2: .*, released off Next/);
    await push(null);
    expect(await page.evaluate(() => window.__chSnap().stage)).toBe(1);
    // ... and a Next covered at the press: it does not move, but the release lands on what covers it
    await page.evaluate(() => {
      const next = document.querySelector(".mode-chordHold [data-cls-next]");
      document.addEventListener("pointerdown", () => {
        const r = next.getBoundingClientRect();
        const cover = Object.assign(document.createElement("div"), { id: "__cover" });
        cover.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:2147483647`;
        document.body.append(cover);
      }, { capture: true, once: true });
    });
    await expect(nextStep(panel)).rejects.toThrow(/^Next moved under the press in step 2: at (\d+,\d+) at the press, \1 at the release, released off Next/);
    await page.evaluate(() => document.getElementById("__cover").remove());
    expect(await page.evaluate(() => window.__chSnap().stage)).toBe(1);
    // After the press: it returns once step 3 has its words, not while they are held
    expect(await nextStep(panel)).toBe(2);
    expect(await cue(), "step 3 returned before its words were written").not.toBe("");
    // Before the press: back to step 1 ("Another round", nothing measured), then into step 3 by a bare click with
    // its words held; nextStep waits for them, then presses
    await next.click(); // next-click-ok: into step 4 from a drawn step 3
    await until(page, () => window.__chSnap().stage === 3 && document.querySelector(".mode-chordHold [data-cls-cue]").textContent.trim() !== "", 5000);
    await panel.locator("[data-ch-more]").click();
    await until(page, () => window.__chSnap().stage === 0, 5000);
    expect(await nextStep(panel)).toBe(1);
    await next.click(); // next-click-ok: into step 3 from a drawn step 2
    await words.wordsHeld();
    expect(await nextStep(panel)).toBe(3);
    const press = await words.lastPress();
    expect(press.words, `pressed while step 3's words were still held (${JSON.stringify(press)})`).toBeNull();
    expect(press.upOnNext).toBe(true);
    await stopAndRead(page);
  });

  test("Spanish on a landscape phone: the panel fits with no English in it, through step 3", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 740, height: 360 } });
    await playVoice(page, "chHold");
    await until(page, () => { const s = window.__chSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-chordHold");
    expectStripInView(await stripInView(page));
    const english = /\b(Listen|Together|On your own|How was it|Round|your note|enters|held|Next step|Another round|approx|headphones|speaker|C3)\b/i;
    expect(await panel.innerText()).not.toMatch(english);
    for (let k = 0; k < 2; k++) await nextStep(panel);
    await until(page, () => window.__chSnap().phase === "result", 16000);
    expect(await panel.innerText()).not.toMatch(english);
    const fit = await page.evaluate(() => ({ scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "landscape-es");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ heldEntries: 2 });
  });
});
