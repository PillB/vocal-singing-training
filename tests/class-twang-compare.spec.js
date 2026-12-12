/**
 * Twang with Ney and Hey (s35, js/modes/twang-compare.js) in the browser,
 * with the synthetic singers in qa/voices/class-twang-compare.js.
 *
 * What must hold, each with the wrong behaviour it would catch:
 * - the four steps advance on their own (listen → the neutral calibration →
 *   on your own → how was it?), and the demo really sounds in step 1;
 * - the calibration (step 2) learns three neutral takes and counts nothing;
 * - a singer whose bright Ney is brighter AT THE SAME LEVEL is counted;
 * - a singer who pushes (far louder, and brighter with it) is told the take
 *   is louder than the neutral, so its brightness is not compared, and is
 *   never counted; a neutral sung only louder inside the calibrated range
 *   reads "about the same" — Stop writes 0, not a win;
 * - a bright take sung on another vowel (a spread "nii", which reads brighter
 *   than the /e/ line by its vowel alone) is not compared and never counted;
 * - an octave change during the calibration starts it again on the new note,
 *   and a language switch mid-take turns the whole panel at once;
 * - a browser that adjusts the level by itself is said at once, and nothing
 *   is compared;
 * - a speaker reaching the microphone is reported, and the turn alone is
 *   still measured;
 * - Stop writes only brightSameLevel (measured in step 3) and the effort the
 *   learner gave; the ease self-rating (easyBright) stays theirs; with
 *   nothing compared it writes nothing;
 * - Next during a bright take that has its sound judges it as Stop would
 *   (not thrown away), a take too short is still not counted, and "↺ Neutral
 *   again" mid-take drops the take instead of logging it against no neutral;
 * - after a Stop in step 2, a language switch turns the step's own who-line
 *   with the steps;
 * - at 5 frames a second (a busy phone), each frame worth 0.2 s, the three
 *   neutral takes and the bright takes are captured and compared as at the
 *   native rate, a singer who pushes is still "louder" then "about the
 *   same", and a spread "nii" is still another vowel (before: a frame
 *   counted 0.1 s at most, so no 1.6 s take reached the 0.8 s it needs);
 *   under 4 frames a second the step-3 level band stays shown while the
 *   learner sings (before: it wanted 3 frames within half a second);
 * - Spanish and English each render with no words of the other, and the
 *   panel fits a 360 px phone and 568×320 / 740×360 landscape phones: the
 *   lesson's own buttons take a row of their own, so the title, the steps
 *   and the kit's buttons keep one line, and the lanes keep their height
 *   while a result shows.
 * Screenshots of each step go to qa/screenshots/class-twang-compare-*.png.
 */
const { test, expect } = require("@playwright/test");
const path = require("path");
const { useVoice, playVoice, stopVoice } = require("./helpers/voice");
const { boot, openExercise, startPractice } = require("./helpers/e2e");
const { useFrameRate, frameRateSeen } = require("./helpers/frame-rate");

const EX = "s35-twang-ney";
const SHOTS = path.join(__dirname, "..", "qa", "screenshots");
/** What the learner sees: the viewport (a full-page capture draws the sticky header over the stage). */
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `class-twang-compare-${name}.png`) });
/**
 * The lesson's panel just under the two sticky bars (about 100 px; the app
 * scrolls the lanes into view on Start), for a desktop screenshot.
 */
const showPanel = (page) =>
  page.evaluate(() => {
    const p = document.querySelector(".mode-twangCompare");
    if (p) window.scrollBy(0, p.getBoundingClientRect().top - 112);
  });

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
}

/**
 * The lesson as the learner sees it, plus the mode's counters, read in the
 * page. Installed with addInitScript: the app's CSP has no 'unsafe-eval', so
 * a predicate built in the page from a string (new Function) is refused.
 */
function snapshotScript() {
  const modeState = () => window.VTApp?.getState?.()?.modeInstance?.state || {};
  const text = (panel, sel) => (panel && panel.querySelector(sel)?.textContent) || "";
  const shown = (panel, sel) => {
    const el = panel && panel.querySelector(sel);
    return !!el && !el.hidden;
  };
  const calCounts = (st) => ({
    calPhase: st.cal?.phase || null,
    calTakes: st.cal?.takes?.length || 0,
    model: !!st.model,
    phase: st.s3?.phase || null
  });
  /**
   * What each bright take would have read against the neutral line with no
   * vowel check: the median of (its brightness − the line at its level).
   * A precondition for the vowel test (the trap is real), not its oracle.
   */
  const rawResidual = (m, v) => {
    const r = (v.f?.used || []).map((p) => p.ring - (m.a + m.k * p.db)).sort((a, b) => a - b);
    return r.length ? r[Math.floor(r.length / 2)] : null;
  };
  const vowelCounts = (st) => {
    const vs = st.verdicts || [];
    return {
      f1: st.model?.f1 ?? null,
      f2: st.model?.f2 ?? null,
      takeF: vs.map((v) => [v.f?.f1 ?? null, v.f?.f2 ?? null]),
      f1Under: st.model?.f1Under ?? null,
      takeU: vs.map((v) => v.f?.f1Under ?? null),
      raw: st.model ? vs.map((v) => rawResidual(st.model, v)) : [],
      usedN: vs.map((v) => v.f?.usedN ?? null)
    };
  };
  const tallyCounts = (t) => ({ takes: t?.takes || 0, judged: t?.judged || 0, brighter: t?.brighter || 0, louder: t?.louder || 0 });
  const counts = (st) => ({
    ...calCounts(st),
    ...vowelCounts(st),
    ...tallyCounts(st.tally),
    midi: st.note,
    kinds: (st.verdicts || []).map((v) => v.kind)
  });
  const view = (panel) => {
    const pill = panel && panel.querySelector('[data-cls-stage][aria-current="step"]');
    const facts = panel ? [...panel.querySelectorAll("[data-tw-facts] li")] : [];
    return {
      pill: pill ? Number(pill.dataset.clsStage) : null,
      cue: text(panel, "[data-cls-cue]"),
      note: text(panel, "[data-tw-note]"),
      facts: facts.map((li) => li.textContent),
      level: shown(panel, "[data-tw-level]"),
      levelState: text(panel, "[data-tw-level-state]"),
      warn: shown(panel, "[data-tw-warn]") ? text(panel, "[data-tw-warn]") : "",
      rateShown: shown(panel, "[data-cls-rate]"),
      more: shown(panel, "[data-tw-more]")
    };
  };
  window.__twSnap = () => {
    const st = modeState();
    const panel = document.querySelector(".mode-twangCompare");
    return Object.assign({ stage: st.stage, live: !!st.live }, counts(st), view(panel));
  };
}

const lesson = (page) => page.evaluate(() => window.__twSnap());

/** Wait until `pred` (a self-contained page function over window.__twSnap()) holds. */
function until(page, pred, timeout = 30000) {
  return page.waitForFunction(pred, null, { timeout });
}

/** Record what the mode's onStop returns (the patches Stop writes), then Stop. */
async function stopAndRead(page) {
  await page.evaluate(() => {
    window.__twStop = null;
    const m = window.VTApp.getState().modeInstance;
    const orig = m.onStop;
    m.onStop = function (ctx) {
      const r = orig.call(this, ctx);
      window.__twStop = JSON.parse(JSON.stringify(r));
      return r;
    };
  });
  await stopVoice(page);
  await page.locator("#btn-practice-stop").click();
  await page.waitForFunction(() => !!window.__twStop, null, { timeout: 8000 });
  return page.evaluate(() => window.__twStop);
}

/**
 * Press a button of the lesson from inside the page at the moment a bright
 * take (step 3) has between `lo` and `hi` s of sound, and keep what Stop
 * would have judged of that take at that same moment (window.__twAsStop).
 */
function pressMidTake(page, lo, hi, sel) {
  return page.waitForFunction(
    ([a, b, q]) => {
      const st = window.VTApp?.getState?.()?.modeInstance?.state;
      const cap = st && st.stage === 2 && st.s3 ? st.s3.cap : null;
      if (!cap || cap.phase !== "rec" || cap.sound < a || cap.sound > b) return false;
      const T = window.VTClassLogic.twangCompare;
      const v = st.model && cap.sound >= T.MIN_SOUND ? T.judge(st.model, T.takeFacts(cap.frames, st.note)) : null;
      window.__twAsStop = v ? { kind: v.kind, residual: v.residual, level: v.level } : null;
      document.querySelector(`.mode-twangCompare ${q}`).click();
      return true;
    },
    [lo, hi, sel],
    { timeout: 20000 }
  );
}
/** The verdicts step 3 logged, as plain values. */
const verdicts = (page) => page.evaluate(() => (window.VTApp.getState().modeInstance.state.verdicts || []).map((v) => ({ kind: v.kind, residual: v.residual, level: v.level })));

/**
 * The first row of the panel on a landscape phone (title, steps, the kit's
 * buttons) and the lesson's own "↺ Neutral again", measured in the page.
 */
const rowFit = (page) =>
  page.evaluate(() => {
    const p = document.querySelector(".mode-twangCompare");
    const box = (el) => el.getBoundingClientRect();
    const kit = [...p.querySelector("[data-cls-next]").parentElement.querySelectorAll("button")].filter((b) => b.offsetParent).map(box);
    const head = box(p.querySelector(".viz-head"));
    const title = p.querySelector(".viz-head .mode-title");
    const bar = document.getElementById("ex-title");
    const barBox = box(bar);
    const steps = box(p.querySelector(".cls-stages"));
    const recal = p.querySelector("[data-tw-recal]");
    const rowBottom = Math.max(head.bottom, steps.bottom, ...kit.map((b) => b.bottom));
    const all = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map(box);
    return {
      kitN: kit.length,
      kitTall: Math.round(Math.max(...kit.map((b) => b.height))),
      kitLines: Math.round(Math.max(...kit.map((b) => b.top)) - Math.min(...kit.map((b) => b.top))),
      head: Math.round(head.width),
      // A title on show but wider than its cell is cut off ("Twang ..." or a bare "T..."); in the strip it
      // is an inline box, as wide as its words however much of them the cell shows
      titleCut: box(title).width > 2 && Math.max(box(title).width, title.scrollWidth) > p.querySelector(".viz-head").clientWidth + 1,
      titleShown: box(title).width > 2,
      titleText: title.textContent,
      bar: { text: bar.textContent, inView: barBox.width > 2 && barBox.top >= 0 && barBox.bottom <= innerHeight },
      recal: !!recal.offsetParent,
      recalBelow: Math.round(box(recal).top - rowBottom),
      recalRight: Math.round(box(recal).right),
      minTap: Math.round(Math.min(...all.map((b) => Math.min(b.height, b.width)))),
      scrollW: document.documentElement.scrollWidth,
      w: innerWidth
    };
  });
/**
 * Whether the lesson's `sel` can be reached the way a learner would: the
 * strip scrolled with the wheel (30 px at a time, from its top) until the
 * element sits whole inside it, and a tap at its centre then lands on it.
 * A script's scrollIntoView would also move a strip that cannot scroll
 * (overflow: hidden), so the wheel is the test. The strip goes back to its top.
 */
async function stripReach(page, sel) {
  const coach = page.locator("#stage-coach");
  await coach.evaluate((c) => {
    c.scrollTop = 0;
  });
  const b = await coach.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  const look = () =>
    page.evaluate((q) => {
      const el = document.querySelector(`.mode-twangCompare ${q}`);
      if (!el || !el.offsetParent) return { sel: q, shown: false };
      const r = el.getBoundingClientRect();
      const c = document.getElementById("stage-coach").getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { sel: q, inside: r.top >= c.top - 1 && r.bottom <= c.bottom + 1, hit: !!hit && (hit === el || el.contains(hit)) };
    }, sel);
  let r = await look();
  for (let k = 0; k < 16 && r.shown !== false && !r.inside; k++) {
    await page.mouse.wheel(0, 30);
    await settle(page);
    r = await look();
  }
  await coach.evaluate((c) => {
    c.scrollTop = 0;
  });
  return r;
}
/** Two animation frames, so a resize has been laid out and painted. */
const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const formValue = (page, name) =>
  page.evaluate((n) => {
    const el = document.querySelector(`#metrics-form [name="${n}"]`);
    return el ? { value: el.value, measured: el.dataset.measured || null, type: el.type } : null;
  }, name);

test.describe("twang lesson (s35)", () => {
  test.describe.configure({ timeout: 120_000 });

  test("a bright Ney at the same level: the steps advance, the demo sounds, the calibration counts nothing, the bright takes count, Stop writes only what was measured", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 1280, height: 800 } });
    await playVoice(page, "twBright");

    // Step 1 starts on the first frame, and the demo really sounds in step 1 itself
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0 && s.pill === 0; });
    await page.waitForFunction(() => window.__twSnap().stage === 0 && window.VTPiano?.isSounding?.(0) && window.VTPiano.soundingUntil > window.VTPiano.ctx.currentTime, null, { timeout: 5000 });
    const l1 = await lesson(page);
    expect(l1.note).toBe(" · Do3");
    // The demo voice's bright Ney, after the neutral one
    await until(page, () => /Ney brillante: más brillo, no más volumen/.test(window.__twSnap().cue), 10000);
    await showPanel(page);
    await shot(page, "1-listen");

    // Step 2 on its own once the demo has ended: three neutral takes, nothing scored
    await until(page, () => { const s = window.__twSnap(); return s.stage === 1 && s.pill === 1; }, 15000);
    await until(page, () => /Canta Ney neutro, suave, en Do3 \(1 de 3\)/.test(window.__twSnap().cue), 8000);
    await until(page, () => window.__twSnap().calTakes === 1, 10000);
    await showPanel(page);
    await shot(page, "2-calibrate");
    await until(page, () => window.__twSnap().calPhase === "done", 20000);
    await until(page, () => window.__twSnap().cue.includes("Tu Ney neutro, listo"), 2000);
    const l2 = await lesson(page);
    expect(l2.calTakes).toBe(3);
    expect(l2.model).toBe(true);
    expect(l2.takes).toBe(0);
    expect(l2.facts.some((f) => /^Tu Ney neutro: 3 tomas, \d+ dB entre la más suave y la más fuerte$/.test(f))).toBe(true);

    // Step 3: the bright take is compared at the same level and counts
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.pill === 2 && s.phase === "listen"; }, 10000);
    const l3 = await lesson(page);
    expect(l3.level).toBe(true);
    // Before the first bright take: what "brightness" means, one row
    expect(l3.facts).toEqual(["Brillo = energía 2–4 kHz frente a 0,1–1 kHz (aprox.)"]);
    await page.waitForTimeout(1300);
    await showPanel(page);
    await shot(page, "3-solo");
    await until(page, () => window.__twSnap().judged >= 1, 10000);
    // The cue is repainted within 0.1 s of the verdict
    await until(page, () => window.__twSnap().cue.startsWith("✓"), 2000);
    const r1 = await lesson(page);
    expect(r1.kinds).toEqual(["brighter"]);
    expect(r1.brighter).toBe(1);
    expect(r1.cue).toMatch(/^✓ Más brillante al mismo nivel: \+\d+ dB \(aprox\.\)\. Ahora: Hey brillante a tu nivel normal, a la misma distancia\.$/);
    expect(r1.facts).toEqual([expect.stringMatching(/^Más brillantes al mismo nivel: 1 de 1\s*✓\s*cuenta$/)]);
    await showPanel(page);
    await shot(page, "3b-result");

    // Four compared takes, then "How was it?" on its own
    await until(page, () => { const s = window.__twSnap(); return s.stage === 3 && s.pill === 3; }, 30000);
    const r4 = await lesson(page);
    expect(r4.kinds).toEqual(["brighter", "brighter", "brighter", "brighter"]);
    expect(r4.rateShown).toBe(true);
    expect(r4.more).toBe(true);
    // Effort is the learner's to say: the cue neither measures it nor promises that twang costs less
    expect(r4.cue).toBe("Di cuánto esfuerzo te costó: el micrófono no lo mide.");
    await page.locator('.mode-twangCompare [data-cls-effort="2"]').click();
    await showPanel(page);
    await shot(page, "4-rate");

    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 4, effort: 2 });
    expect(res.summary).toBe("4 de 4 tomas brillantes al mismo nivel que tu neutro (aprox.)");
    await page.waitForTimeout(600);
    expect((await formValue(page, "brightSameLevel")).value).toBe("4");
    // The ease self-rating stays the learner's: never marked as measured
    const ease = await formValue(page, "easyBright");
    expect(ease).not.toBeNull();
    expect(ease.measured).toBeNull();
    const rv = await lesson(page);
    expect(rv.facts).toEqual([expect.stringMatching(/^Más brillantes al mismo nivel: 4 de 4\s*✓\s*cuenta$/), "Brillo = energía 2–4 kHz frente a 0,1–1 kHz (aprox.)"]);
    await shot(page, "5-review");
  });

  test("a singer who pushes: louder and brighter is not compared ('louder'), louder only is 'about the same', and neither counts", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twLouder");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    // Skip the demo (Next); the calibration still runs
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => window.__twSnap().calPhase === "done", 25000);
    await until(page, () => window.__twSnap().judged >= 1, 15000);
    await until(page, () => window.__twSnap().cue.startsWith("Más fuerte"), 2000);
    const r1 = await lesson(page);
    expect(r1.kinds).toEqual(["louder"]);
    expect(r1.brighter).toBe(0);
    // The brightness of a louder take is not compared, so the words do not call it "not brighter"
    expect(r1.cue).toContain("Más fuerte que tus Ney neutros: así no comparo el brillo. Cántalo a tu nivel normal.");
    expect(r1.levelState).toMatch(/más fuerte que tu normal|canta para ver tu nivel/);
    await shot(page, "6-louder");
    await until(page, () => window.__twSnap().judged >= 2, 10000);
    await until(page, () => window.__twSnap().cue.startsWith("Brillo parecido"), 2000);
    const r2 = await lesson(page);
    expect(r2.kinds).toEqual(["louder", "same"]);
    expect(r2.cue).toContain("Brillo parecido a tu neutro a este nivel");
    expect(r2.facts.some((f) => /^Más brillantes al mismo nivel: 0 de 2\s*✗\s*no cuenta$/.test(f))).toBe(true);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 0 });
    expect(res.summary).toContain("0 de 2 tomas brillantes al mismo nivel");
    expect(res.summary).toContain("1 más fuerte, no cuentan");
    await page.waitForTimeout(400);
    expect(Number((await formValue(page, "brightSameLevel")).value || 0)).toBe(0);
  });

  test("another vowel: a spread 'nii' that reads brighter than the /e/ line is not compared and never counts", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twVowel");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => window.__twSnap().calPhase === "done", 25000);
    // The neutral's vowel was read (the check is live, not skipped for lack of readings)
    const cal = await lesson(page);
    expect(cal.f1, "no F1 read from the neutral /e/").toBeGreaterThan(420);
    expect(cal.f1).toBeLessThan(650);
    expect(cal.f2, "no F2 read from the neutral /e/").toBeGreaterThan(1500);
    await until(page, () => window.__twSnap().takes >= 2, 15000);
    await until(page, () => window.__twSnap().cue.startsWith("Parece otra vocal"), 2000);
    const r = await lesson(page);
    // Precondition: with no vowel check these takes would read brighter (≥ +3 dB over the line): the trap is real
    r.raw.slice(0, 2).forEach((x) => expect(x, "the /i/ take is not brighter than the /e/ line: the scenario tests nothing").toBeGreaterThanOrEqual(3));
    // And their F1 fell (the /i/), which is what the check reads
    r.takeF.slice(0, 2).forEach(([f1]) => expect(f1).toBeLessThan(cal.f1 * 0.74));
    expect(r.kinds.slice(0, 2)).toEqual(["vowel", "vowel"]);
    expect([r.judged, r.brighter]).toEqual([0, 0]);
    expect(r.cue).toContain("Parece otra vocal: mantén la «e» de Ney, sin abrir a A ni cerrar a I.");
    await showPanel(page);
    await shot(page, "8-vowel");
    const res = await stopAndRead(page);
    // Nothing was compared, so nothing is written (not a 0)
    expect(res.patches).toEqual({});
  });

  test("another vowel at C4: a spread 'nii' whose F1 the app's own LPC puts under 1.8·F0 is not compared (twang there still counts: the octave test)", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twVowel");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    await page.locator("#btn-oct-up").click();
    await until(page, () => { const s = window.__twSnap(); return s.midi === 60 && s.stage === 0; }, 5000);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => window.__twSnap().calPhase === "done", 25000);
    // The neutral /e/'s F1 is read over the line (471 Hz at C4), near the 2nd harmonic
    const cal = await lesson(page);
    expect(cal.midi).toBe(60);
    expect(cal.f1, "the neutral /e/'s F1 was not read over the line at C4").toBeGreaterThan(471);
    expect(cal.f1Under).toBeLessThanOrEqual(0.25);
    await until(page, () => window.__twSnap().takes >= 2, 15000);
    const r = await lesson(page);
    // Preconditions: the takes read brighter than the /e/ line (the trap is real), and their F1 was never
    // read over the line, so the 26 % F1 drop cannot see them: only the line can
    r.raw.slice(0, 2).forEach((x) => expect(x, "the /i/ take is not brighter than the /e/ line: the scenario tests nothing").toBeGreaterThanOrEqual(3));
    r.takeF.slice(0, 2).forEach(([f1]) => expect(f1, "the /i/'s F1 was read at C4: the scenario does not test the line").toBeNull());
    r.takeU.slice(0, 2).forEach((u) => expect(u).toBeGreaterThanOrEqual(0.75));
    expect(r.kinds.slice(0, 2)).toEqual(["vowel", "vowel"]);
    expect([r.judged, r.brighter]).toEqual([0, 0]);
    expect(r.cue).toContain("Parece otra vocal");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
  });

  /**
   * A busy phone: 5 frames a second, each worth 0.2 s of wall time. Opens the
   * lesson there, checks the rate took (a throttle that did not take proves
   * nothing), skips the demo and waits for the neutral.
   */
  async function atFiveFps(page, voice, fps = 5, minWallMs = 150) {
    await open(page, { lang: "es", fps });
    await playVoice(page, voice);
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: the lesson gets about ${fps} frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(minWallMs);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    // Wrong (before): a frame counted 0.1 s at most, so the singer's 1.6 s Neys counted about 0.8 s and were
    // dropped as too short: the neutral was never learned
    await until(page, () => window.__twSnap().calPhase === "done", 60000);
    const cal = await lesson(page);
    expect([cal.calTakes, cal.model]).toEqual([3, true]);
    expect(cal.facts.some((f) => /^Tu Ney neutro: 3 tomas, \d+ dB entre la más suave y la más fuerte$/.test(f)), `the neutral drew no line of its own: ${cal.facts}`).toBe(true);
    return cal;
  }
  /** Each judged take was measured on a handful of frames (about 80 at the native rate): the slow rate reached the lesson. */
  const fewFrames = (r) =>
    r.usedN.forEach((n) => {
      expect(n, `a take judged on ${n} frames`).toBeGreaterThanOrEqual(3);
      expect(n, `a take judged on ${n} frames: the slow rate did not reach the lesson`).toBeLessThanOrEqual(12);
    });

  test("at 5 frames a second (a busy phone): the three neutral Neys and the bright takes are captured and compared as at the native rate", async ({ page }) => {
    const cal = await atFiveFps(page, "twBright");
    // The neutral's vowel was read from its few frames, so the vowel check is live at this rate
    expect(cal.f1, "no F1 read from the neutral /e/ at 5 fps").toBeGreaterThan(420);
    expect(cal.f1).toBeLessThan(650);
    expect(cal.f2, "no F2 read from the neutral /e/ at 5 fps").toBeGreaterThan(1500);
    await until(page, () => window.__twSnap().judged >= 2, 30000);
    const r = await lesson(page);
    fewFrames(r);
    expect(r.kinds.slice(0, 2)).toEqual(["brighter", "brighter"]);
    const res = await stopAndRead(page);
    const end = await lesson(page);
    expect(end.kinds.every((k) => k === "brighter"), `a bright take at the same level read ${end.kinds}`).toBe(true);
    expect(res.patches.brightSameLevel).toBe(end.brighter);
    expect(res.patches.brightSameLevel).toBeGreaterThanOrEqual(2);
  });

  test("at 5 frames a second, pushing is still 'louder' then 'about the same', and never counts", async ({ page }) => {
    await atFiveFps(page, "twLouder");
    await until(page, () => window.__twSnap().judged >= 2, 30000);
    const r = await lesson(page);
    fewFrames(r);
    // Louder and brighter past the neutral's range: not compared; the strongest neutral again: about the same
    expect(r.kinds.slice(0, 2)).toEqual(["louder", "same"]);
    expect(r.brighter).toBe(0);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 0 });
  });

  test("at 5 frames a second, a spread 'nii' that reads brighter than the /e/ line is still a different vowel, not compared", async ({ page }) => {
    const cal = await atFiveFps(page, "twVowel");
    await until(page, () => window.__twSnap().takes >= 2, 30000);
    const r = await lesson(page);
    fewFrames(r);
    // Precondition: with no vowel check these takes would read brighter (the trap is real at this rate too)
    r.raw.slice(0, 2).forEach((x) => expect(x, "the /i/ take is not brighter than the /e/ line: the scenario tests nothing").toBeGreaterThanOrEqual(3));
    // Wrong: a take of a few frames had fewer than 8 formant readings, so its vowel was not checked and it counted
    expect(r.kinds.slice(0, 2)).toEqual(["vowel", "vowel"]);
    expect([r.judged, r.brighter]).toEqual([0, 0]);
    // How: the neutral's F1 and the takes' fallen one were both read from a handful of frames
    expect(cal.f1, "no F1 read from the neutral /e/ at 5 fps").toBeGreaterThan(420);
    r.takeF.slice(0, 2).forEach(([f1]) => expect(f1, "the /i/ take's F1 was not read at 5 fps").toBeLessThan(cal.f1 * 0.74));
    expect((await stopAndRead(page)).patches).toEqual({});
  });

  /**
   * The step-3 level band, frame by frame for `sec` s: for each frame that
   * added a sung level to it, its place in the run of such frames (a quiet
   * frame or the reference starts a new run), its time, and whether a live
   * level was shown after it.
   */
  function bandSeen(page, sec) {
    return page.evaluate(async (s) => {
      const m = window.VTApp.getState().modeInstance;
      const st = m.state;
      const own = Object.prototype.hasOwnProperty.call(m, "onFrame");
      const orig = m.onFrame;
      const out = [];
      let run = 0;
      m.onFrame = function () {
        const before = st.liveDbs && st.liveDbs[st.liveDbs.length - 1];
        const r = orig.apply(this, arguments);
        const last = st.liveDbs && st.liveDbs[st.liveDbs.length - 1];
        const added = !!last && last !== before;
        run = added ? run + 1 : 0;
        if (added) out.push({ run, t: last.t, shown: Number.isFinite(st.liveDb) });
        return r;
      };
      await new Promise((res) => setTimeout(res, s * 1000));
      if (own) m.onFrame = orig;
      else delete m.onFrame;
      return out;
    }, sec);
  }

  /**
   * The formant reader reads nothing (an LPC that misses every frame), then step 2. At 5 fps a neutral's vowel
   * unread is sung again: every bright take's vowel is checked against it (the slow-phone review: with no test,
   * the "unread" words and calTake's calIssue could both go unseen).
   */
  async function unreadNeutral(page, fps) {
    await open(page, { lang: "es", fps });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    await page.evaluate(() => (window.VTViz.scenes.resonanceKit.formants = () => null));
    await page.locator(".mode-twangCompare [data-cls-next]").click();
  }

  test("at 5 frames a second, a neutral Ney whose vowel was not read is sung again: the cue says so, in both languages, and no neutral is learned", async ({ page }) => {
    await unreadNeutral(page, 5);
    const seen = await frameRateSeen(page);
    expect(seen.medianWallMs, `precondition: about 5 frames a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(150);
    // Wrong (calTake on takeIssue): the take is kept as a neutral, "✓ Anotado.", and the vowel check is off for good
    await until(page, () => /No distinguí la vocal: sostén la «e» del Ney un poco más, unos 2 segundos\./.test(window.__twSnap().cue), 30000);
    let s = await lesson(page);
    expect([s.calTakes, s.model], "no unread neutral taken").toEqual([0, false]);
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await until(page, () => /I couldn't make out the vowel: hold the “e” of Ney a little longer, about 2 seconds\./.test(window.__twSnap().cue), 5000);
    // The singer sings on: still unread, still no neutral
    await page.waitForTimeout(6000);
    s = await lesson(page);
    expect([s.calTakes, s.model]).toEqual([0, false]);
  });

  test("control: at the native rate the same unread neutral is taken (never sparse there), as before the slow-phone change", async ({ page }) => {
    await unreadNeutral(page, null);
    await until(page, () => window.__twSnap().calPhase === "done", 30000);
    const s = await lesson(page);
    expect([s.calTakes, s.model]).toEqual([3, true]);
    expect(s.cue).not.toContain("No distinguí la vocal");
  });

  test("under 4 frames a second, the step-3 level band stays shown while the learner sings", async ({ page }) => {
    await atFiveFps(page, "twBright", 3.5, 260);
    await until(page, () => window.__twSnap().stage === 2, 10000);
    const seen = await bandSeen(page, 10);
    // From the third sung frame of a run on there are three levels to take the median of
    const third = seen.filter((f, i) => f.run >= 3 && seen[i - 2]);
    expect(third.length, `precondition: few runs of three sung frames (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(5);
    // Precondition: most of them came more than half a second after the frame two before (the old window held 2)
    const wide = third.filter((f) => f.t - seen[seen.indexOf(f) - 2].t > 0.5);
    expect(wide.length * 2, `precondition: frames this slow still fit three in half a second (${JSON.stringify(seen)})`).toBeGreaterThanOrEqual(third.length);
    // Wrong (before): the median needed 3 frames within half a second, so at this rate the band said "sing to see your level"
    // on every sung frame
    const blank = third.filter((f) => !f.shown);
    expect(blank.length, `the level band was blank on ${blank.length} of ${third.length} sung frames`).toBe(0);
  });

  test("an octave change during the calibration starts it again on the new note; a language switch turns the panel and the note's name", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-twangCompare");
    await panel.locator("[data-cls-next]").click();
    await until(page, () => window.__twSnap().calTakes === 1, 15000);
    // Step 2's line says what happens here (the guide gives the note, then you sing), not "sing with the guide"
    await expect(panel.locator("[data-cls-who]")).toHaveText("Lo hacemos juntos: la guía da la nota y tú cantas tu neutro, siempre a la misma distancia del micrófono.");
    await page.locator("#btn-oct-up").click();
    await until(page, () => { const s = window.__twSnap(); return s.midi === 60 && s.stage === 1 && s.calTakes === 0 && !s.model; }, 5000);
    await expect(panel.locator("[data-tw-note]")).toHaveText(" · Do4");
    await expect(panel.locator("[data-cls-cue]")).toContainText("Do4", { timeout: 3000 });
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(panel.locator('[data-cls-stage="1"]')).toContainText("Together", { timeout: 3000 });
    await expect(panel.locator("[data-cls-who]")).toHaveText("We do it together: the guide gives the note, you sing your neutral, always at the same distance from the microphone.");
    await expect(panel.locator("[data-tw-note]")).toHaveText(" · C4");
    await expect(page.locator("#chord-now")).toHaveText("C4", { timeout: 2000 });
    expect(await panel.innerText()).not.toMatch(/\b(Escucha|Juntos|Tú solo|Toma|tomas|Neutro otra vez|nivel|brillante|Siguiente|esfuerzo|aprox|Lo hacemos|distancia|micrófono|Do4|Do3)\b/);
    // The calibration finishes on C4 and the bright take is compared there
    await until(page, () => window.__twSnap().calPhase === "done", 25000);
    await until(page, () => window.__twSnap().judged >= 1, 15000);
    const r = await lesson(page);
    expect(r.midi).toBe(60);
    expect(r.kinds).toEqual(["brighter"]);
    expect(r.cue).toMatch(/^✓ Brighter at the same level: \+\d+ dB \(approx\.\)\. Now: a bright Hey at your normal level, at the same distance\.$/);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 1 });
  });

  test("automatic gain: said at once in step 1, no neutral is learned, nothing is compared, step 3 still gives the note, Stop writes nothing; Start again begins afresh", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    // The engine's frames as a browser that kept its automatic gain on reports them (getSettings().autoGainControl)
    await page.evaluate(() => {
      const m = window.VTApp.getState().modeInstance;
      const orig = m.onFrame;
      m.onFrame = function (f) {
        return orig.call(this, f ? Object.assign({}, f, { processedInput: true }) : f);
      };
    });
    // Said while the demo still plays, before any take was sung
    await until(page, () => { const s = window.__twSnap(); return s.stage === 0 && s.warn.startsWith("Tu navegador ajusta el volumen solo"); }, 3000);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    // The singer's first neutral Ney is heard and refused: the level it carries is not the voice's
    await until(page, () => window.VTApp.getState().modeInstance.state.cal?.last?.issue === "unverified", 15000);
    const l = await lesson(page);
    expect([l.calTakes, l.model, l.takes]).toEqual([0, false, 0]);
    expect(l.cue).toContain("Tu navegador ajusta el volumen solo: así no puedo comparar al mismo nivel.");
    // Step 3 with no neutral compares nothing, but its "▶ Oír la nota" still plays the note, as it says
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.phase === "nomodel"; }, 5000);
    await page.waitForFunction(() => !window.VTPiano?.isSounding?.(0), null, { timeout: 6000 });
    const rep = page.locator(".mode-twangCompare [data-cls-replay]");
    await expect(rep).toHaveText("▶ Oír la nota");
    await rep.click();
    await page.waitForFunction(() => window.VTPiano?.isSounding?.(0), null, { timeout: 3000 });
    expect((await lesson(page)).phase, "the replay opened a take with no neutral").toBe("nomodel");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    // Start again: a fresh lesson from step 1 that plays its demo; nothing of the stopped take carries over
    await page.locator("#btn-practice-start").click();
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0 && s.pill === 0 && s.calTakes === 0 && s.takes === 0 && !s.model && s.warn === ""; }, 10000);
    await page.waitForFunction(() => window.__twSnap().stage === 0 && window.VTPiano?.isSounding?.(0), null, { timeout: 5000 });
    expect((await stopAndRead(page)).patches).toEqual({});
  });

  test("a speaker reaching the microphone is reported, and the turn alone is still measured", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twBleed");
    await until(page, () => window.__twSnap().stage === 1, 15000);
    const l = await lesson(page);
    expect(l.warn).toContain("El micrófono oye el altavoz");
    await until(page, () => window.__twSnap().judged >= 1, 30000);
    const r = await lesson(page);
    expect(r.kinds).toEqual(["brighter"]);
    expect(r.warn).toContain("El micrófono oye el altavoz");
    await shot(page, "7-bleed");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 1 });
  });

  test("Next during a bright take judges it as Stop would; a take too short is not counted; '↺ Neutral again' mid-take drops it", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-twangCompare");
    await panel.locator("[data-cls-next]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.model && s.phase === "listen"; }, 40000);

    // Control: Next 0.2–0.6 s into a take, under the 0.8 s a take needs: nothing to judge, nothing counted
    await pressMidTake(page, 0.2, 0.6, "[data-cls-next]");
    const short = await lesson(page);
    expect(short.stage).toBe(3);
    expect([short.takes, short.judged, short.kinds]).toEqual([0, 0, []]);

    // Next 1 s or more into a bright take, before its 0.6 s of closing quiet: judged and counted, exactly as Stop would have
    await page.waitForFunction(() => window.__VTVoice.h.nodes().voice.gain.value < 0.01, null, { timeout: 5000 });
    await panel.locator("[data-tw-more]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.phase === "listen"; }, 8000);
    await pressMidTake(page, 1.0, 60, "[data-cls-next]");
    const asStop = await page.evaluate(() => window.__twAsStop);
    expect(asStop && asStop.kind, "precondition: Stop at that moment would count the take").toBe("brighter");
    const next = await lesson(page);
    expect(next.stage).toBe(3);
    expect(next.kinds, "Next threw the bright take away").toEqual(["brighter"]);
    expect([next.takes, next.judged, next.brighter]).toEqual([1, 1, 1]);
    expect(await verdicts(page)).toEqual([asStop]);

    // "↺ Neutral again" mid-take: the neutral is dropped, so the take is not logged against nothing (no "?" verdict, no extra take)
    await page.waitForFunction(() => window.__VTVoice.h.nodes().voice.gain.value < 0.01, null, { timeout: 5000 });
    await panel.locator("[data-tw-more]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.phase === "listen"; }, 8000);
    await pressMidTake(page, 1.0, 60, "[data-tw-recal]");
    const recal = await lesson(page);
    expect(recal.stage).toBe(1);
    expect(recal.kinds, "the take cut by '↺ Neutral again' was logged").toEqual(["brighter"]);
    expect([recal.takes, recal.judged, recal.brighter]).toEqual([1, 1, 1]);
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({ brightSameLevel: 1 });
  });

  test("a language switch during the take rebuilds the step's rows from its state: with the recorded words' mending turned off, they still turn", async ({ page }) => {
    await open(page, { lang: "es" });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.model && s.phase === "listen"; }, 40000);
    // The mode has painted step 3 under its own key, in Spanish: one row that says what brightness is
    await page.waitForFunction(() => /^true\|2\|/.test(window.VTApp.getState().modeInstance?.state?.factsKey || ""), null, { timeout: 2000 });
    expect((await lesson(page)).facts).toEqual(["Brillo = energía 2–4 kHz frente a 0,1–1 kHz (aprox.)"]);
    // relabel() mends the words it recorded; a text it cannot mend is modelled by turning it off, so only the
    // mode's own rebuild can turn the row now
    const before = await page.evaluate(() => {
      const m = window.VTApp.getState().modeInstance;
      m.relabel = () => {};
      return m.state.factsKey;
    });
    await page.evaluate(() => window.VTI18n.setLang("en"));
    // The key the row was rebuilt under, read in the same frame as the turned row
    const after = await (
      await page.waitForFunction(() => {
        const li = document.querySelector(".mode-twangCompare [data-tw-facts] li");
        return !!li && li.textContent === "Brightness = energy 2–4 kHz against 0.1–1 kHz (approx.)" && window.VTApp.getState().modeInstance.state.factsKey;
      }, null, { timeout: 2000 })
    ).jsonValue();
    // Nothing but the language changed: no take, no step, no phase moved the rebuild
    expect(after.replace(/^false\|/, ""), "the same step, rebuilt in English").toBe(before.replace(/^true\|/, ""));
    await stopAndRead(page);
  });

  test("Stop in step 2, then English: the step's own who-line turns with the steps", async ({ page }) => {
    await open(page, { lang: "es" });
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-twangCompare");
    await panel.locator("[data-cls-next]").click();
    await expect(panel.locator("[data-cls-who]")).toHaveText("Lo hacemos juntos: la guía da la nota y tú cantas tu neutro, siempre a la misma distancia del micrófono.", { timeout: 3000 });
    await stopAndRead(page);
    await page.evaluate(() => window.VTI18n.setLang("en"));
    // Control: the app relabelled the stopped panel (the step pills turned)
    await expect(panel.locator('[data-cls-stage="1"]')).toContainText("Together", { timeout: 3000 });
    await expect(panel.locator("[data-cls-who]")).toHaveText("We do it together: the guide gives the note, you sing your neutral, always at the same distance from the microphone.");
  });

  test("landscape phones: the lesson's own buttons take their own row, so the title, the steps and the kit's buttons keep one line; a portrait phone keeps 44 px targets", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 568, height: 320 } });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.model && s.phase !== "nomodel"; }, 40000);
    for (const vp of [{ width: 568, height: 320 }, { width: 740, height: 360 }]) {
      await page.setViewportSize(vp);
      await settle(page);
      const f = await rowFit(page);
      const at = `${vp.width}x${vp.height}: ${JSON.stringify(f)}`;
      expect(f.scrollW, at).toBeLessThanOrEqual(f.w);
      // From 640 px the read-aloud choice (the headphones button) joins Replay and Next; at 568 it waits for the take to stop
      expect(f.kitN, at).toBe(vp.width < 640 ? 2 : 3);
      expect(f.kitTall, `a button of the kit's row wrapped, ${at}`).toBeLessThanOrEqual(48);
      expect(f.kitLines, `the kit's buttons took two lines, ${at}`).toBeLessThanOrEqual(2);
      // Whatever the font, the 568 px row shows no cut-off title: the steps and the buttons leave it
      // 32 to 65 px, so the strip leaves the name to the top bar just above (a screen reader keeps it).
      // From 640 px it has room again (a long one may still end in "...", as designed)
      expect(f.titleText, `the title is kept for a screen reader, ${at}`).toBe("Twang con Ney y Hey · Do3");
      if (vp.width < 640) {
        expect(f.titleCut, `a cut-off title in the row, ${at}`).toBe(false);
        expect(f.bar, `the top bar names the lesson the strip leaves out, ${at}`).toEqual({ text: "Twang con Ney y Hey", inView: true });
      } else expect([f.titleShown, f.head > 40], `the title was squeezed away, ${at}`).toEqual([true, true]);
      expect(f.recal, at).toBe(true);
      expect(f.recalBelow, `'↺ Neutro otra vez' sits in the title's row, ${at}`).toBeGreaterThanOrEqual(0);
      expect(f.minTap, at).toBeGreaterThanOrEqual(44);
      // The strip is short on its side (90 px at 568x320), so it scrolls: the level meter and
      // '↺ Neutro otra vez' can be brought whole into it, and a tap there lands on them
      for (const sel of ["[data-tw-level]", "[data-tw-recal]"]) {
        expect(await stripReach(page, sel), `${sel} cannot be reached in the strip, ${at}`).toMatchObject({ inside: true, hit: true });
      }
    }
    // Control: on a portrait phone the same buttons are whole 44 px targets inside the screen
    await page.setViewportSize({ width: 360, height: 740 });
    await settle(page);
    const f = await rowFit(page);
    expect(f.recal).toBe(true);
    expect(f.minTap, JSON.stringify(f)).toBeGreaterThanOrEqual(44);
    expect(f.recalRight).toBeLessThanOrEqual(f.w);
    expect(f.scrollW).toBeLessThanOrEqual(f.w);
  });

  test("English on a 360 px phone: no overflow, 44 px targets, no Spanish, and a Stop with nothing compared writes nothing", async ({ page }) => {
    await open(page, { lang: "en", viewport: { width: 360, height: 740 } });
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-twangCompare");
    await expect(panel.locator('[data-cls-stage="0"]')).toContainText("Listen");
    await expect(panel.locator("[data-tw-note]")).toHaveText(" · C3");
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "phone-en");
    // Into step 3 with no neutral learned: it says so instead of comparing anything
    for (let k = 0; k < 2; k++) await panel.locator("[data-cls-next]").click();
    await until(page, () => { const s = window.__twSnap(); return s.stage === 2 && s.phase === "nomodel"; }, 3000);
    await expect(panel.locator("[data-cls-cue]")).toContainText("First teach the app your neutral Ney (step 2)");
    await expect(panel.locator("[data-tw-recal]")).toBeVisible();
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Escucha|Juntos|Tú solo|Toma|Neutro otra vez|nivel|brillante|Siguiente|esfuerzo|aprox)\b/);
    await shot(page, "phone-en-nomodel");
    await panel.locator("[data-cls-next]").click();
    await until(page, () => window.__twSnap().stage === 3, 3000);
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-twangCompare");
      const tall = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => Math.round(b.getBoundingClientRect().height));
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, panelRight: p.getBoundingClientRect().right, tall };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    expect(fit.panelRight).toBeLessThanOrEqual(fit.w);
    expect(fit.tall.length).toBeGreaterThan(5);
    fit.tall.forEach((h) => expect(h).toBeGreaterThanOrEqual(44));
    await shot(page, "phone-en-rate");
    const res = await stopAndRead(page);
    expect(res.patches).toEqual({});
    expect(res.summary).toContain("No takes compared");
  });

  test("Spanish on a landscape phone: the panel fits and has no English", async ({ page }) => {
    await open(page, { lang: "es", viewport: { width: 740, height: 360 } });
    await playVoice(page, "twBright");
    await until(page, () => { const s = window.__twSnap(); return s.live && s.stage === 0; }, 8000);
    const panel = page.locator(".mode-twangCompare");
    await page.locator(".mode-twangCompare [data-cls-next]").click();
    await until(page, () => window.__twSnap().judged >= 1, 30000);
    const text = await panel.innerText();
    expect(text).not.toMatch(/\b(Listen|Together|On your own|How was it|Take|level|bright|Next step|Neutral again|approx|louder|brightness)\b/i);
    // Step 3's buttons (the kit's two beside the title, the lesson's own on a row under the facts): none sits on another, none leaves the panel
    const fit = await page.evaluate(() => {
      const p = document.querySelector(".mode-twangCompare");
      const pr = p.getBoundingClientRect();
      const btns = [...p.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect());
      const hit = btns.some((a, i) => btns.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1));
      const c = document.querySelector("#highway-stage canvas");
      return { scrollW: document.documentElement.scrollWidth, w: innerWidth, n: btns.length, hit, out: btns.some((b) => b.right > pr.right + 1 || b.left < pr.left - 1), tall: Math.max(...btns.map((b) => b.height)), lanes: c ? Math.round(c.getBoundingClientRect().height) : 0 };
    });
    expect(fit.scrollW).toBeLessThanOrEqual(fit.w);
    // The kit's two, its read-aloud choice (headphones) and the lesson's own
    expect(fit.n).toBe(4);
    expect(fit.hit, "two buttons overlap").toBe(false);
    expect(fit.out, "a button leaves the panel").toBe(false);
    expect(fit.tall, "a button wrapped onto two lines").toBeLessThanOrEqual(48);
    // The lanes keep their height while a result shows (measured 30 px here; the strip's step-3 rows take the rest)
    expect(fit.lanes, "the result rows took the lanes").toBeGreaterThanOrEqual(27);
    await panel.scrollIntoViewIfNeeded();
    await shot(page, "landscape-es");
    const res = await stopAndRead(page);
    expect(res.patches.brightSameLevel).toBeGreaterThanOrEqual(1);
  });
});
