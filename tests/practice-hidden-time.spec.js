/**
 * Time a take spends with the page hidden is not practice (QA-77). The state-machine inventory of 2026-11-26
 * found two clocks with two policies: the engine counts no time it could not hear, while the take's own clock
 * ran from Start to Stop, so a learner who sang a minute and spent half an hour in another app was told
 * "31:00 de 5:00 ✓", and the day, History and the score were credited 31 minutes. Each case models the wrong
 * behaviour; its mutant in the "learner" set of qa/mutate.mjs puts it back.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, clickAtRest } = require("./helpers/e2e");

/** The page's clock, paused a moment ahead, so a take lasts exactly what the test fast-forwards. */
/**
 * The fake clock starts at noon today, not at the wall clock. Started within two minutes of midnight (in CI the browser
 * runs on UTC), a test that fast-forwards through two takes put one on each side of it, and the day kept only the
 * second: safari-audio on 2026-12-24 at 23:58 UTC read 60 s for a day of 50 + 60. Noon keeps today's date, which the
 * trial and the "past an hour today" counts read, and is hours from either midnight.
 */
function noonToday() {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
}

async function ownClock(page) {
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 10000));
}

/** The page is hidden (another tab or app) or shown again, as the browser tells it. */
async function setHidden(page, hidden) {
  await page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (h ? "hidden" : "visible") });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => h });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

async function startTake(page) {
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
}

/** getUserMedia held until the test lets it go: a Start that waits on the microphone, as a slow headset does. */
async function holdMic(page) {
  await page.evaluate(() => {
    const md = navigator.mediaDevices;
    const orig = md.getUserMedia.bind(md);
    const held = (c) => new Promise((r) => (window.__releaseMic = () => r(orig(c))));
    md.getUserMedia = held;
    MediaDevices.prototype.getUserMedia = held;
  });
}

/** Whether the take is live, and whether its Start still waits on the microphone. */
const takeState = (page) =>
  page.evaluate(() => ({ live: VTApp.getState().practiceLive, starting: VTApp.getState().practiceStarting }));

/**
 * Stop the live take and wait until it is over. At rest: after a fast-forward the page glides some 350 px to
 * the rating card, and on WebKit that glide stalls for some 55 ms on its way, long enough to read as still
 * (docs/issues/nightly-flakes-2026-12.md, section 14).
 */
async function stopTake(page) {
  await clickAtRest(page.locator("#btn-practice-stop"));
  await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
}

/**
 * What a take player stopped mid-take is told (red team round 3, UX3-6): while the learner sings, it can be heard
 * when the take is over; while the microphone opens, the same without "while you sing"; and the rating card's
 * recording, not yet in Historial, under a take that records, is replaced by that take's when it stops.
 */
const MID_TAKE = "No suena mientras cantas: el micrófono la oiría como tu voz. Escúchala al terminar la toma.";
const MIC_OPENING = "No suena mientras se abre el micrófono: la oiría como tu voz. Escúchala al terminar la toma.";
const REPLACED = "No suena durante la toma, y al terminarla se reemplaza. Toca «Guardar en historial» para conservarla.";
/** The card's recording already in Historial, under a take that records: the card will not hold it, Historial does. */
const IN_HISTORY = "No suena durante la toma, y al terminarla se reemplaza aquí. Ya está en Historial: escúchala allí.";

/**
 * Red team round 4 (UX4-1): under the card's recording, not yet in Historial, while a take that records is live or
 * its Start waits: the way to keep it, which the toast alone lost to the next toast.
 */
const KEEP_NOTE = "Al terminar la toma, esta grabación se reemplaza por la nueva. Toca «Guardar en historial» para conservarla.";

/** The rating card's note while a take is live: what to do when it ends, with no count the take outruns. */
const LIVE_NOTE = "Cuando termines, toca cómo te fue.";

/** "Grabarme": the next take records. */
const recordTakes = (page, on = true) =>
  page.evaluate((v) => {
    const chk = document.querySelector("#chk-auto-record");
    chk.checked = v;
    chk.dispatchEvent(new Event("change", { bubbles: true }));
  }, on);

/** The recording in the rating card: its player's source and what its Save says. */
const cardRecording = (page) =>
  page.evaluate(() => ({
    src: document.querySelector("#playback-area audio")?.src || null,
    save: document.querySelector("#btn-save-rec")?.textContent.trim() || null
  }));

/**
 * A recorder where the browser has none. Playwright's Linux WebKit build exposes no MediaRecorder, though Safari
 * does (tests/safari-mobile-recovery.spec.js), and the safari-audio job runs this spec on WebKit and iPhone Safari:
 * there no take recorded, and the tests that read a take's recording on the card failed on an empty card (review
 * of QA-92). It does what the engine asks of one (isTypeSupported, start, stop, state, mimeType; the last data,
 * then stop, in a task of their own after stop() returns, on no timer the page's faked clock holds back). Each
 * recorder hands over a blob of its own, so one take's recording is never taken for another's. A browser with a
 * recorder keeps its own.
 */
async function recorderWhereMissing(page) {
  await page.addInitScript(() => {
    if (typeof window.MediaRecorder === "function") return;
    let takes = 0;
    const inATask = (fn) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = fn;
      ch.port2.postMessage(0);
    };
    window.MediaRecorder = class TakeRecorderFixture {
      static isTypeSupported(type) {
        return type === "audio/mp4";
      }
      constructor(stream, opts) {
        this.stream = stream;
        this.mimeType = opts?.mimeType || "audio/mp4";
        this.state = "inactive";
        this.take = ++takes;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        if (this.state === "inactive") return;
        this.state = "inactive";
        inATask(() => {
          this.ondataavailable?.({ data: new Blob([`take ${this.take}`], { type: this.mimeType }) });
          this.onstop?.();
        });
      }
    };
  });
}

/** The take's recording reached the rating card. */
async function recordingOnCard(page) {
  await expect.poll(async () => (await cardRecording(page)).src, { timeout: 10000 }).toMatch(/^blob:/);
  return cardRecording(page);
}

/**
 * What the native ▶, a media key or Now Playing does to the player `sel`: it starts, and says so with its play
 * event. Its pause is observed, not run. Returns whether it was stopped again.
 */
const pressPlay = (page, sel) =>
  page.evaluate((q) => {
    const a = document.querySelector(q);
    Object.defineProperty(a, "paused", { configurable: true, get: () => !!a.__stopped });
    a.pause = () => (a.__stopped = true);
    a.dispatchEvent(new Event("play"));
    return a.paused;
  }, sel);

/** What the take was credited: the clock, the card's line, today's seconds on the day ledger. */
const credit = (page) =>
  page.evaluate(() => ({
    clock: Math.round(VTApp.getPracticedSec()),
    card: document.querySelector("#rate-time")?.textContent.replace(/\s+/g, " ").trim() || "",
    day: VTDays.read().days[VTDays.dayKey()]?.sec || 0
  }));

test.describe("QA-77 a hidden page is not practice", () => {
  // The rating card opens at the end of a take, as it does for a learner (muted under automation otherwise).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  test("a minute sung, half an hour in another app: the card, the clock and the day say a minute", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    const total = await page.evaluate(() => VTApp.getState().timer.total);
    expect(total, "control: the take has a timer shorter than the time away").toBeLessThan(1800);
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(60000);
    await setHidden(page, true);
    // The step's timer runs out while away: the take ends there, as before, with the microphone closed.
    await page.clock.fastForward(30 * 60000);
    await setHidden(page, false);
    await page.clock.runFor(500);
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    await expect(page.locator("#rate-time"), "control: the take ended into its rating card").toBeVisible();
    const c = await credit(page);
    expect(c.clock).toBe(60);
    expect(c.day, "the day is credited the minute sung, not 31").toBeLessThanOrEqual(61);
    expect(c.card).toContain("1:00");
    expect(c.card).not.toContain("✓");
  });

  test("hidden for a while and shown again mid-take: the clock runs on from the return", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(20000);
    await setHidden(page, true);
    await page.clock.fastForward(15000);
    await setHidden(page, false);
    expect(await page.evaluate(() => VTApp.getState().practiceLive), "control: the take is still live").toBe(true);
    await page.clock.fastForward(25000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    const c = await credit(page);
    expect(c.clock, "20 s before, 25 s after, none of the 15 s away").toBe(45);
    expect(c.card).toContain("0:45");
  });

  // Red team round 1: the step timer belongs to the open, the practice clock to the take since the last Save, so
  // a take after a Save read the time the timer had run before it, the hidden 90 s included.
  test("after a Save, the next take's card says that take's time", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(30000);
    await setHidden(page, true);
    await page.clock.fastForward(90000);
    await setHidden(page, false);
    await page.clock.fastForward(30000);
    await stopTake(page);
    expect((await credit(page)).card, "control: take 1 is the minute sung").toContain("1:00");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().sessionPractice.saved), "control: take 1 was saved").toBe(true);
    await startTake(page);
    await page.clock.fastForward(20000);
    await stopTake(page);
    const c = await credit(page);
    expect(c.clock).toBe(20);
    expect(c.card, "20 s, not take 1's time and its time away").toContain("0:20");
  });

  test("control: a take never hidden is credited all of it", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(60000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    const c = await credit(page);
    expect(c.clock).toBe(60);
    expect(c.card).toContain("1:00");
  });
});

/**
 * QA-78: every way out of an exercise stops the take, and stopping asked the mode to end it again each time.
 * The rate ladder measures its minutes when asked, so a learner who read for 3 minutes, pressed Detener, read
 * the review for 4 and then left through "Puntuar ahora" had 7 minutes saved and scored against the target.
 */
test.describe("QA-78 a take is ended once", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  test("the rate ladder's minutes stay what the take measured when the learner leaves through Puntuar ahora", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "v1-diction");
    await ownClock(page);
    await startTake(page);
    // Observe the real mode callback and delegate its actual measurement.
    // Frozen foreground duration now masks a duplicate stop's old 7-minute
    // symptom; a stopped take must still finalize its mode exactly once.
    await page.evaluate(() => {
      const mode = VTApp.getState().modeInstance;
      if (typeof mode?.onStop !== "function") throw Error("Expected the real rate-ladder finalizer");
      const original = mode.onStop;
      window.__qaModeStops = 0;
      mode.onStop = function (...args) {
        window.__qaModeStops++;
        return Reflect.apply(original, this, args);
      };
    });
    await page.clock.fastForward(3 * 60000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    const minutes = page.locator('#metrics-form [name="duration"]');
    await expect(minutes, "control: the take filled in its own minutes").toHaveValue("3");
    expect(await page.evaluate(() => window.__qaModeStops), "one finalization for the live take").toBe(1);
    const summary = await page.evaluate(() => VTApp.getState().rate.summary);
    // Reading the review for 4 minutes, then Inicio: the leave question, and "Puntuar ahora".
    await page.clock.fastForward(4 * 60000);
    await page.locator('[data-view="home"]').first().click();
    await page.locator("#leave-save").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await expect(minutes).toHaveValue("3");
    expect(await page.evaluate(() => VTApp.getState().rate.summary), "the take's own words stay on the card").toBe(summary);
    expect(await page.evaluate(() => window.__qaModeStops), "reflection/navigation cannot finalize the stopped mode again").toBe(1);
  });

  // Red team round 1: the QA-78 guard counted a Start still opening the microphone as a take. Its fresh mode had
  // heard nothing, and its answer replaced the last take's words, and filled its fields, while that take was rated.
  test("a Start that never went live leaves the last take's card as it was", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "v1-diction");
    await ownClock(page);
    await startTake(page);
    // Long enough for the leave question (the practice credit, 45 s here), and for the ladder's minute.
    await page.clock.fastForward(50000);
    await stopTake(page);
    const minutes = page.locator('#metrics-form [name="duration"]');
    const before = await page.evaluate(() => VTApp.getState().rate.summary);
    expect(before, "control: take 1 left its words").toBeTruthy();
    await expect(minutes, "control: take 1's minute").toHaveValue("1");
    await holdMic(page);
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    // Read before the leave, which stops the take whatever it was (red team round 2, TM-8).
    expect(await takeState(page), "control: the Start is still waiting, not live").toEqual({ live: false, starting: true });
    // The fresh mode's answer, made to differ from take 1's so the two can be told apart, and its calls counted.
    await page.evaluate(() => {
      window.__qaModeStops = 0;
      VTApp.getState().modeInstance.onStop = () => {
        window.__qaModeStops++;
        return { summary: "NADA OÍDO", patches: { duration: 9 } };
      };
    });
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    expect(await page.evaluate(() => window.__qaModeStops), "the Start's fresh mode is still settled, once").toBe(1);
    expect(await page.evaluate(() => VTApp.getState().rate.summary), "take 1's words stay").toBe(before);
    await expect(minutes, "and its fields").toHaveValue("1");
  });
});

/**
 * Red team round 2 of QA-86: the rating card stays open and answerable while the next Start waits on the
 * microphone (a slow headset, a permission prompt that does not block the page). A rating given then is the last
 * take's. It must be made from that take's own numbers, and the Start, when it goes live, is a take of its own.
 */
test.describe("QA-86 a rating while the next Start waits", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  /**
   * Sing take 1 for 50 s on `id`, stop it, then press Start with the microphone held. `record`: with Grabarme, and
   * take 1's recording kept in Historial from the card before the Start, as the learner of RT3-TAKE-1 did.
   */
  async function takeOneThenHeldStart(page, id, sing, { record = false } = {}) {
    if (record) await recorderWhereMissing(page);
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, id);
    if (record) await recordTakes(page);
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(50000);
    if (sing) await page.evaluate(sing);
    await stopTake(page);
    if (record) {
      await recordingOnCard(page);
      await page.locator("#btn-save-rec").click();
      await expect(page.locator("#btn-save-rec"), "control: take 1's recording is in Historial").toHaveText("Guardada en historial ✓");
    }
    await holdMic(page);
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    expect(await takeState(page), "control: the Start waits on the microphone").toEqual({ live: false, starting: true });
  }

  /** Take 1 sang well: 90 % of it in the band, a 45-note run. */
  const singWell = () => {
    Object.assign(VTApp.getState().pitchGame, { totalMs: 50000, inZoneMs: 45000, maxCombo: 45 });
  };

  /**
   * The saved take's accuracy and who gave it. The song stanzas, not the pitch match: the pitch match measures its
   * own locked notes and the game never writes over them (tests/finish-rating.spec.js, LK31), so the game's
   * estimate, the number QA-86 is about, is read where the game is the microphone's estimator.
   */
  const pitchFields = (page, id) =>
    page.evaluate((x) => {
      const h = VTStorage.getProgress()[x].history[0];
      return { accuracy: h.metrics.accuracy, by: h.ratedBy?.accuracy };
    }, id);

  /**
   * Take 1 measured by the pitch match itself: the accuracy and spread three locked notes would add at its Stop
   * (practice-modes.js pitchMatch), as the test microphone sings nothing. singWell feeds the game only, which never
   * rates the pitch match (LK31), so with it a kept measure and a wiped one would both read the form's 3.
   */
  const measureThreeNotes = () => {
    const mode = VTApp.getState().modeInstance;
    const own = mode.onStop.bind(mode);
    mode.onStop = (ctx) => {
      const r = own(ctx) || {};
      return { ...r, patches: { ...(r.patches || {}), accuracy: 4, precision: 5 } };
    };
  };

  /** The saved pitch match's accuracy and spread, and who gave each. */
  const ownMeasure = (page) =>
    page.evaluate(() => {
      const h = VTStorage.getProgress()["s9-pitch-match"].history[0];
      return { accuracy: h.metrics.accuracy, precision: h.metrics.precision, by: h.ratedBy };
    });
  const MEASURED = { accuracy: "4", precision: "5", by: { accuracy: "mode", precision: "mode" } };

  test("the Start that goes live after the rating is a take of its own: the day and Historial keep its minute", async ({ page }) => {
    await takeOneThenHeldStart(page, "s4-lip-trills");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    await expect(page.locator("#rate-note"), "the card is the new take's, not take 1's saved one").not.toContainText("Guardado");
    await page.clock.fastForward(60000);
    await stopTake(page);
    expect((await credit(page)).card, "take 2's minute, not both takes added").toContain("1:00");
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal"), "a minute of practice nobody kept is asked about").toBeVisible();
    await page.locator("#leave-discard").click();
    await expect(page.locator("#view-home")).toHaveClass(/active/);
    const kept = await page.evaluate(() => ({
      day: VTDays.read().days[VTDays.dayKey()]?.sec || 0,
      takes: VTStorage.getProgress()["s4-lip-trills"].history.map((h) => h.durationSec)
    }));
    expect(kept.takes, "Historial: take 2 unrated, take 1 rated").toEqual([60, 50]);
    expect(kept.day, "the day: both takes").toBe(110);
  });

  /**
   * Review of QA-92 (RV-TAKE-4): while the next Start waits on the microphone, the card is still the stopped take's,
   * and a tap saves that take (QA-89). It says so: "Cuando termines, toca cómo te fue" there read as if the buttons
   * rated the take still to come, and the tap saved the one before it.
   */
  test("while the next Start waits, the card is the stopped take's: its time, and a tap saves it", async ({ page }) => {
    await takeOneThenHeldStart(page, "s4-lip-trills");
    await expect(page.locator("#rate-time")).toHaveText("Tiempo: 0:50 de 5:00");
    await expect(page.locator("#rate-note")).toHaveText("Un toque guarda la toma.");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note")).toContainText("Guardado");
    const takes = await page.evaluate(() => VTStorage.getProgress()["s4-lip-trills"].history.map((h) => h.durationSec));
    expect(takes, "the tap saved the stopped take").toEqual([50]);
  });

  /**
   * Red team round 3 (RT3-TAKE-1): the take's recording was bound to the open of its Start's wiring, before the
   * microphone wait. The rating in that wait saved that open, and the take went live in a new one, so its recording
   * was taken for an older take's and thrown away. The card went on showing take 1's player, "Guardada en historial
   * ✓", under take 2's time; unsaved, its Save would have filed take 1's audio as take 2.
   */
  test("the recording of a take that goes live after a rating in its wait reaches its card; the last take's stays in Historial", async ({ page }) => {
    await takeOneThenHeldStart(page, "s4-lip-trills", null, { record: true });
    const take1 = await cardRecording(page);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was rated").toContainText("Guardado");
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    expect(await page.evaluate(() => VTApp.getState().practice.recording), "control: take 2 records").toBe(true);
    await page.clock.fastForward(30000);
    await stopTake(page);
    await expect
      .poll(async () => (await cardRecording(page)).src, { timeout: 10000, message: "take 2's own recording, not take 1's player" })
      .not.toBe(take1.src);
    expect((await cardRecording(page)).save, "take 2's recording is not in Historial yet").toBe("Guardar en historial");
    expect(await page.evaluate(async () => (await VTStorage.listRecordings("s4-lip-trills")).length), "Historial: take 1's only").toBe(1);
  });

  test("control: with no rating in the wait, the next take's recording takes the card too", async ({ page }) => {
    await takeOneThenHeldStart(page, "s4-lip-trills", null, { record: true });
    const take1 = await cardRecording(page);
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    await page.clock.fastForward(30000);
    await stopTake(page);
    await expect.poll(async () => (await cardRecording(page)).src, { timeout: 10000 }).not.toBe(take1.src);
    expect((await cardRecording(page)).save).toBe("Guardar en historial");
  });

  /**
   * Red team round 3 (UX3-1): when the microphone answered, the card the learner had just rated, "Si te equivocaste,
   * toca otra opción", became the new take's without a word, and read "Primero pulsa Empezar" beside Detener. A tap
   * meant to correct take 1 was taken for take 2.
   */
  test("when the take goes live, the card says the last take's rating stayed saved and that it now rates this one", async ({ page }) => {
    await takeOneThenHeldStart(page, "s4-lip-trills");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Si te equivocaste");
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    await expect(page.locator("#rate-note")).toHaveText(
      "La calificación de tu toma anterior quedó guardada. Cuando termines esta, toca cómo te fue."
    );
    await expect(page.locator('.rate-btn[aria-pressed="true"]'), "no answer carried over").toHaveCount(0);
    await expect(page.locator("#rate-time"), "no time drawn for a take that runs on").toBeHidden();
  });

  test("a pitch take rated while the next Start waits keeps its own numbers, and the next take's highway runs", async ({ page }) => {
    await takeOneThenHeldStart(page, "s3-song-stanzas", singWell);
    expect(await page.evaluate(() => VTApp.getState().pitchGame.snapshot().accuracyPct), "control: the Start reset the game").toBe(0);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    expect(await pitchFields(page, "s3-song-stanzas"), "take 1's 90 % in the band, not an empty game's").toEqual({ accuracy: "5", by: "game" });
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    expect(await page.evaluate(() => !!VTApp.getState().pitchViz?.running), "the new take draws its pitch").toBe(true);
  });

  test("a pitch match rated while the next Start waits keeps the measure of its own notes", async ({ page }) => {
    await takeOneThenHeldStart(page, "s9-pitch-match", measureThreeNotes);
    await expect(page.locator("#m-accuracy"), "the card still holds take 1's measure while the next Start waits").toHaveValue("4");
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    // Wrong: 3 and 3 from the tap, take 1's measure wiped by the Start that was waiting
    expect(await ownMeasure(page), "take 1's own 4 and 5, rated by the mode").toEqual(MEASURED);
  });

  test("a pitch match Start left through Puntuar ahora leaves the measure of the last take's notes for its rating", async ({ page }) => {
    await takeOneThenHeldStart(page, "s9-pitch-match", measureThreeNotes);
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    expect(await takeState(page), "control: the Start was abandoned").toEqual({ live: false, starting: false });
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    expect(await ownMeasure(page), "take 1's own 4 and 5, rated by the mode").toEqual(MEASURED);
  });

  test("a pitch Start left on its way through Puntuar ahora leaves the last take's numbers for its rating", async ({ page }) => {
    await takeOneThenHeldStart(page, "s3-song-stanzas", singWell);
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    expect(await takeState(page), "control: the Start was abandoned").toEqual({ live: false, starting: false });
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    expect(await pitchFields(page, "s3-song-stanzas"), "take 1's 90 % in the band, not an empty game's").toEqual({ accuracy: "5", by: "game" });
  });
});

/**
 * Red team round 4 (RT4-TAKE-1): "Puntuar ahora" on the way out leaves the card open and keeps the way out for the
 * rating, 400 ms after it. A take started from there (Empezar) whose rating came while its Start waited on the
 * microphone, or once it was live, was carried to Inicio by that way out, which stops nothing: it went live behind
 * Inicio in a new open (QA-89), with the microphone and the clock running, and opening another exercise, or the
 * clock's run-out, credited the day and Historial with a take nobody sang. A take started after the question answers
 * it as "Seguir practicando" does (SM-PRA-06: the way out was kept for a later, unrelated rating too), and so does a
 * take started in the 400 ms after the rating: the learner stays with it.
 */
test.describe("QA-96 a take started after Puntuar ahora keeps the learner on its page", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  /** Take 1 of 50 s on s4-lip-trills, then Inicio and "Puntuar ahora": the card is open, the way out kept. */
  async function takeOneThenPuntuarAhora(page) {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(50000);
    await stopTake(page);
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#leave-modal")).toBeHidden();
    await expect(page.locator("#view-exercise"), "control: Puntuar ahora stays for the rating").toHaveClass(/active/);
    expect(await page.evaluate(() => VTApp.getState().pendingLeave), "control: the way out is kept").toEqual({ type: "home" });
  }

  /** Empezar with the microphone held: the Start waits. */
  async function heldStart(page) {
    await holdMic(page);
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    expect(await takeState(page), "control: the Start waits on the microphone").toEqual({ live: false, starting: true });
  }

  /** The open on the card rated Normal: saved, and the way out, if one is kept, is due 400 ms later. */
  async function rateOk(page) {
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: the take was saved").toContainText("Guardado");
  }

  /** The page the learner is on, and the take: live, its Start waiting, the engine running. */
  const where = (page) =>
    page.evaluate(() => ({
      view: VTApp.getState().view,
      live: VTApp.getState().practiceLive,
      starting: VTApp.getState().practiceStarting,
      engine: !!VTApp.getState().practice.running
    }));

  /** The rated takes in Historial: [seconds, rated]. */
  const takes = (page) =>
    page.evaluate(() => VTStorage.getProgress()["s4-lip-trills"].history.map((h) => [h.durationSec, h.score != null]));

  /** The microphone answers: take 2 goes live on the exercise's page, in front of the learner, and is theirs. */
  async function takeTwoOnItsPage(page) {
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    expect(await where(page)).toEqual({ view: "exercise", live: true, starting: false, engine: true });
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await expect(page.locator("#btn-practice-stop"), "its Detener is on screen").toBeVisible();
    await page.clock.fastForward(30000);
    await stopTake(page);
    await expect(page.locator("#rate-time"), "take 2's own time, in an open of its own").toHaveText("Tiempo: 0:30 de 5:00");
    expect(await takes(page), "Historial: take 1, rated; take 2 waits for its own rating").toEqual([[50, true]]);
  }

  test("rated while the next Start waits on the microphone: the learner stays, and that take goes live on its page", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await heldStart(page);
    await rateOk(page);
    // Past the 400 ms after which a kept way out is taken.
    await page.clock.runFor(1000);
    expect(await where(page), "still on the exercise, its Start still waiting").toEqual({ view: "exercise", live: false, starting: true, engine: false });
    await page.evaluate(() => window.__releaseMic());
    await takeTwoOnItsPage(page);
  });

  // SM-PRA-06: the way out was kept past the take started after the question, and taken by its rating.
  test("Empezar instead of a rating, the take sung and stopped, then rated: the learner stays on its page", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await startTake(page);
    await page.clock.fastForward(20000);
    await stopTake(page);
    await rateOk(page);
    await page.clock.runFor(1000);
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    expect(await where(page)).toEqual({ view: "exercise", live: false, starting: false, engine: false });
    expect(await takes(page), "control: one open, both takes, rated").toEqual([[70, true]]);
  });

  test("Empezar right after the rating, before the way out is due: the learner stays with the take", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await rateOk(page);
    await heldStart(page);
    await page.clock.runFor(1000);
    expect(await where(page), "still on the exercise, its Start still waiting").toEqual({ view: "exercise", live: false, starting: true, engine: false });
    await page.evaluate(() => window.__releaseMic());
    await takeTwoOnItsPage(page);
  });

  test("Empezar right after the rating, the microphone answering before the way out is due: the live take is not carried to Inicio", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await rateOk(page);
    await heldStart(page);
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive), "control: live before the 400 ms").toBe(true);
    await page.clock.runFor(1000);
    expect(await where(page), "the take stays live on its own page").toEqual({ view: "exercise", live: true, starting: false, engine: true });
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
    expect(await page.evaluate(() => document.body.classList.contains("practice-live")), "the live page's own look").toBe(true);
  });

  // The way out belongs to the open rated, not to whether a take runs when it comes due: Empezar is the answer even
  // when the microphone refuses at once, and the learner stays with the notice that says how to let it in.
  test("Empezar right after the rating, the microphone refused before the way out is due: the learner stays with its notice", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await rateOk(page);
    // "Piano automático" off: nothing plays without the microphone, so the refused Start ends on the notice
    await page.evaluate(() => {
      const auto = document.querySelector("#chk-auto-piano");
      auto.checked = false;
      auto.dispatchEvent(new Event("change", { bubbles: true }));
      const refused = () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
      navigator.mediaDevices.getUserMedia = refused;
      MediaDevices.prototype.getUserMedia = refused;
    });
    await page.locator("#btn-practice-start").click();
    await expect(page.locator("#btn-mic-retry"), "control: the microphone was refused").toBeVisible();
    expect(await takeState(page), "control: the Start is over").toEqual({ live: false, starting: false });
    await page.clock.runFor(1000);
    await expect(page.locator("#view-exercise"), "still on the exercise").toHaveClass(/active/);
    expect(await page.evaluate(() => VTApp.getState().view)).toBe("exercise");
    await expect(page.locator("#btn-mic-retry"), "its notice still on screen").toBeVisible();
    expect(await takes(page), "take 1, once").toEqual([[50, true]]);
  });

  test("control: with no take started, the rating takes the way out Puntuar ahora kept", async ({ page }) => {
    await takeOneThenPuntuarAhora(page);
    await rateOk(page);
    await page.clock.runFor(1000);
    await expect(page.locator("#view-home")).toHaveClass(/active/);
    expect(await where(page)).toEqual({ view: "home", live: false, starting: false, engine: false });
    expect(await takes(page), "take 1, once").toEqual([[50, true]]);
  });
});

/**
 * QA-79: the last take, left playing in the rating card, played on through the next take. The microphone opens
 * without echo cancellation, so the old take was heard as the learner's voice, its holds were logged and the new
 * recording held it. Start now stops every take player.
 */
test.describe("QA-79 the next take does not hear the last one", () => {
  test("a take playing in the rating card stops when Empezar is pressed", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(20000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    // The take's player, as the rating card draws it, playing five seconds of silence.
    const playing = await page.evaluate(async () => {
      const rate = 8000;
      const n = rate * 5;
      const buf = new ArrayBuffer(44 + n);
      const v = new DataView(buf);
      const w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
      w(0, "RIFF"); v.setUint32(4, 36 + n, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
      v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
      v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, "data"); v.setUint32(40, n, true);
      for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
      const a = document.createElement("audio");
      a.className = "audio-player";
      a.controls = true;
      a.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
      document.getElementById("playback-area").appendChild(a);
      await a.play();
      return !a.paused;
    });
    expect(playing, "control: the old take is playing").toBe(true);
    await startTake(page);
    expect(await page.evaluate(() => document.querySelector("#playback-area audio.audio-player")?.paused)).toBe(true);
  });

  // Red team round 1: Start paused the player once, and it stayed in the open card: ▶, a media key or the
  // system's Now Playing control played it into the live microphone.
  test("a take player started mid-take is stopped again, and the learner is told why", async ({ page }) => {
    // Toasts are quiet under automation; this one is the point, so it is shown.
    await page.addInitScript(() => sessionStorage.setItem("vt_debug", "1"));
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.evaluate(() => {
      const a = document.createElement("audio");
      a.className = "audio-player";
      a.controls = true;
      a.id = "old-take";
      document.getElementById("playback-area").appendChild(a);
    });
    await page.clock.fastForward(5000);
    // What the native ▶ does: the element starts, and says so with its play event.
    const paused = await page.evaluate(() => {
      const a = document.getElementById("old-take");
      Object.defineProperty(a, "paused", { configurable: true, get: () => !!a.__stopped });
      a.pause = () => (a.__stopped = true);
      a.dispatchEvent(new Event("play"));
      return a.paused;
    });
    expect(paused, "stopped again while the take is live").toBe(true);
    // Red team round 2 (UX-3): it told the learner to stop the take to hear the recording, and a take that records
    // puts its own recording in that place when it stops. This take does not record and the player is no take's
    // the card can lose, so it can be heard when the take is over (round 3, UX3-6).
    expect(await page.evaluate(() => VTApp.getState().practice.recording), "control: this take does not record").toBe(false);
    await expect(page.locator("#toast")).toHaveText(MID_TAKE);
    await stopTake(page);
    const after = await page.evaluate(() => {
      const a = document.getElementById("old-take");
      a.__stopped = false;
      a.dispatchEvent(new Event("play"));
      return a.paused;
    });
    expect(after, "control: once the take is stopped it plays").toBe(false);
  });

  // Red team round 2 (TM-4): the guard covers a Start still opening the microphone as well as a live take, and only
  // the live half was tested. Start pauses the players once, before the microphone wait, and nothing pauses them
  // again when the take goes live, so a player started in that wait played into the take.
  test("a take player started while Start waits on the microphone is stopped too", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_debug", "1"));
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await page.evaluate(() => {
      const a = document.createElement("audio");
      a.className = "audio-player";
      a.controls = true;
      a.id = "old-take";
      document.getElementById("playback-area").appendChild(a);
    });
    await holdMic(page);
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    expect(await takeState(page), "control: the Start waits on the microphone").toEqual({ live: false, starting: true });
    const paused = await page.evaluate(() => {
      const a = document.getElementById("old-take");
      Object.defineProperty(a, "paused", { configurable: true, get: () => !!a.__stopped });
      a.pause = () => (a.__stopped = true);
      a.dispatchEvent(new Event("play"));
      return a.paused;
    });
    expect(paused, "stopped again while the microphone opens").toBe(true);
    // Not "while you sing": nothing is sung yet (round 3, UX3-6).
    await expect(page.locator("#toast")).toHaveText(MIC_OPENING);
  });

  /**
   * Take 1 recorded and left on the card, then take 2 live; `record`: whether take 2 records too; `held`: take 2's
   * Start waits on the microphone instead; `saved`: take 1's recording was kept in Historial from the card first.
   * Returns take 1's recording as the card showed it.
   */
  async function recordedTakeThenLive(page, { record, held = false, saved = false }) {
    // QA-79 checks the recording and take lifecycle, not animation. With a paused fake clock WebKit can
    // still scroll natively after the first Stop reveals the rating card; a later real mouse click then
    // lands during a scroll (run 47952066248, trace 16120837237). Use the app\x27s reduced-motion path, not
    // a forced/programmatic Stop, so the actual button and all state/recording assertions remain exercised.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => sessionStorage.setItem("vt_debug", "1"));
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
    await recorderWhereMissing(page);
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await recordTakes(page);
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(20000);
    await stopTake(page);
    const take1 = await recordingOnCard(page);
    expect(take1.save, "control: take 1's recording is not in Historial").toBe("Guardar en historial");
    if (saved) {
      await page.locator("#btn-save-rec").click();
      await expect(page.locator("#btn-save-rec"), "control: take 1's recording is in Historial").toHaveText("Guardada en historial ✓");
    }
    await recordTakes(page, record);
    if (held) {
      await holdMic(page);
      await page.locator("#btn-practice-start").click();
      await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
      expect(await takeState(page), "control: the Start waits on the microphone").toEqual({ live: false, starting: true });
      return take1;
    }
    await startTake(page);
    expect(await page.evaluate(() => VTApp.getState().practice.recording), "control: whether take 2 records").toBe(record);
    return take1;
  }

  // Red team round 3 (UX3-6): the toast gave no way on, though the card's Save is the one that keeps the recording
  // the next Stop replaces.
  test("the card's unsaved recording played under a take that records: the toast says it will be replaced, and how to keep it", async ({ page }) => {
    await recordedTakeThenLive(page, { record: true });
    expect(await pressPlay(page, "#playback-area audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(REPLACED);
  });

  test("the card's unsaved recording played while a Start that records waits on the microphone: it will be replaced", async ({ page }) => {
    await recordedTakeThenLive(page, { record: true, held: true });
    expect(await pressPlay(page, "#playback-area audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(REPLACED);
  });

  test("the card's unsaved recording played under a take that does not record: it can be heard when the take is over", async ({ page }) => {
    await recordedTakeThenLive(page, { record: false });
    expect(await pressPlay(page, "#playback-area audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(MID_TAKE);
  });

  // Review of QA-92 (RV-TAKE-3): a recording already in Historial fell to "it can be heard when the take is over",
  // though that take puts its own recording in its place on the card; told to save it, the learner would look for
  // a Save that is disabled ("Guardada en historial ✓"). Historial is where it can be heard.
  test("the card's recording already in Historial, under a take that records: the toast sends the learner to Historial", async ({ page }) => {
    const take1 = await recordedTakeThenLive(page, { record: true, saved: true });
    expect(await pressPlay(page, "#playback-area audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(IN_HISTORY);
    await page.clock.fastForward(20000);
    await stopTake(page);
    await expect
      .poll(async () => (await cardRecording(page)).src, { timeout: 10000, message: "as the toast says, take 2's recording takes its place" })
      .not.toBe(take1.src);
  });

  // Red team round 4 (UX4-1): the way to keep the card's recording lived only in that toast, on a channel the hold's
  // toast shares. The learner stops singing to read it, the held note ends, and "Sostenido registrado" replaced it
  // about 2 s after it came up. The card says it under the recording, beside its Save, for as long as it is true.
  test("the card's unsaved recording under a take that records: the way to keep it stays on the card when a hold's toast replaces the player's", async ({ page }) => {
    const take1 = await recordedTakeThenLive(page, { record: true });
    const keep = page.locator("#playback-area #rate-take-warn");
    await expect(keep, "said as the take goes live").toHaveText(KEEP_NOTE);
    await expect(page.locator("#btn-save-rec"), "and read with the Save it names").toHaveAttribute("aria-describedby", "rate-take-warn");
    expect(await pressPlay(page, "#playback-area audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(REPLACED);
    // The learner stops singing to read it: the held note is logged a second later, as the engine logs one.
    await page.clock.runFor(1000);
    await page.evaluate(() => VTApp.getState().practice.onHoldLogged(3.7));
    await expect(page.locator("#toast"), "control: the hold's toast replaced the player's").toHaveText("Sostenido registrado: 3.7s");
    await expect(keep, "the way to keep the recording is still on the card").toBeVisible();
    await expect(keep).toHaveText(KEEP_NOTE);
    await page.clock.fastForward(20000);
    await stopTake(page);
    await expect
      .poll(async () => (await cardRecording(page)).src, { timeout: 10000, message: "as it says, take 2's recording takes the card" })
      .not.toBe(take1.src);
    await expect(page.locator("#playback-area #rate-take-warn"), "take 2's own recording, over: nothing replaces it now").toBeHidden();
  });

  test("the card's unsaved recording while a Start that records waits on the microphone: the way to keep it is on the card", async ({ page }) => {
    await recordedTakeThenLive(page, { record: true, held: true });
    await expect(page.locator("#playback-area #rate-take-warn")).toHaveText(KEEP_NOTE);
  });

  test("control: the card's unsaved recording under a take that does not record: the card says nothing of it being replaced", async ({ page }) => {
    await recordedTakeThenLive(page, { record: false });
    const keep = page.locator("#playback-area #rate-take-warn");
    await expect(keep, "a take that does not record replaces nothing").toBeHidden();
    await expect(page.locator("#btn-save-rec")).not.toHaveAttribute("aria-describedby", /./);
  });

  test("saved to Historial while a take that records runs: the line goes, the recording is kept", async ({ page }) => {
    await recordedTakeThenLive(page, { record: true });
    const keep = page.locator("#playback-area #rate-take-warn");
    await expect(keep, "control: said while unsaved").toHaveText(KEEP_NOTE);
    await page.locator("#btn-save-rec").click();
    await expect(page.locator("#btn-save-rec")).toHaveText("Guardada en historial ✓");
    await expect(keep, "nothing left to keep").toBeHidden();
    await expect(page.locator("#btn-save-rec")).not.toHaveAttribute("aria-describedby", /./);
  });

  test("a player of Historial's, under a take that records, is never told to save to Historial", async ({ page }) => {
    await recordedTakeThenLive(page, { record: true });
    // The player Historial draws under the row tapped (bindHistoryList), left in the page and started by a media key.
    await page.evaluate(() => {
      const box = document.createElement("div");
      box.id = "history-player";
      const a = document.createElement("audio");
      a.className = "audio-player";
      a.controls = true;
      box.appendChild(a);
      document.getElementById("view-history").appendChild(box);
    });
    expect(await pressPlay(page, "#history-player audio"), "stopped again").toBe(true);
    await expect(page.locator("#toast")).toHaveText(MID_TAKE);
  });
});

/**
 * Red team round 3 of QA-86 (UX3-1, UX3-2): the rating card was drawn only when a take was reset or rated, so it
 * described a take that had not started: "Primero pulsa Empezar" beside Detener, and a count or a time drawn at
 * the take's start that the take then outran. It is drawn again whenever a take starts, goes live or stops.
 */
test.describe("QA-92 the rating card through a take", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  /** Take 1 of 50 s on s4-lip-trills, stopped: its card is open. */
  async function takeOne(page) {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(50000);
    await stopTake(page);
    await expect(page.locator("#rate-time"), "control: take 1's card").toHaveText("Tiempo: 0:50 de 5:00");
  }

  test("Otra vez after a rated take: beside Detener the card says to rate when the take ends, not to press Empezar", async ({ page }) => {
    await takeOne(page);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    await startTake(page);
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
    await expect(page.locator("#rate-note")).toHaveText(LIVE_NOTE);
    await expect(page.locator("#rate-time")).toBeHidden();
  });

  test("a second take of an unrated open: no time stands still on the card while it runs, and Detener draws both takes'", async ({ page }) => {
    await takeOne(page);
    await startTake(page);
    await expect(page.locator("#rate-time"), "take 1's 0:50 does not stand for a take that runs on").toBeHidden();
    await expect(page.locator("#rate-note")).toHaveText(LIVE_NOTE);
    await page.clock.fastForward(10000);
    await stopTake(page);
    await expect(page.locator("#rate-time"), "the open's time: both takes").toHaveText("Tiempo: 1:00 de 5:00");
    await expect(page.locator("#rate-note")).toHaveText("Un toque guarda la toma.");
  });
});

test.describe("practice clock boundaries after permission and in the rate ladder", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  test("permission granted after hiding starts no practice credit until the page returns", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "s4-lip-trills");
    await ownClock(page);
    await page.evaluate(() => {
      const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      window.__qaMicAsked = false;
      const delayedMic = (...args) => {
        window.__qaMicAsked = true;
        return new Promise((resolve, reject) => {
          window.__qaReleaseMic = async () => {
            try { resolve(await gum(...args)); } catch (e) { reject(e); }
          };
        });
      };
      // WebKit dispatches through MediaDevices.prototype; delaying only the
      // instance let the take start before this test's permission barrier.
      navigator.mediaDevices.getUserMedia = delayedMic;
      if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = delayedMic;
    });
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => window.__qaMicAsked)).toBe(true);
    expect(await page.evaluate(() => VTApp.getState().practiceLive), "control: permission has not resolved").toBe(false);
    await setHidden(page, true);
    await page.evaluate(() => window.__qaReleaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    await page.clock.fastForward(60000);
    expect((await credit(page)).clock, "no foreground time has elapsed since permission resolved").toBe(0);
    expect((await credit(page)).day).toBe(0);
    await setHidden(page, false);
    await page.clock.fastForward(20000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    const c = await credit(page);
    expect(c.clock).toBe(20);
    expect(c.card).toContain("0:20");
    expect(c.day).toBeLessThanOrEqual(21);
  });

  test("the rate ladder's minutes exclude hidden time just like the take clock", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "v1-diction");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(20000);
    await setHidden(page, true);
    await page.clock.fastForward(100000);
    await setHidden(page, false);
    expect(await page.evaluate(() => VTApp.getState().practiceLive), "control: the take survived the hidden interval").toBe(true);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    await expect(page.locator('#metrics-form [name="duration"]')).toHaveValue("1");
    const c = await credit(page);
    expect(c.clock).toBe(20);
    expect(c.card).toContain("0:20");
    expect(c.day).toBeLessThanOrEqual(21);
  });

  test("control: two foreground minutes still fill two rate-ladder minutes", async ({ page }) => {
    await page.clock.install({ time: noonToday() });
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, "v1-diction");
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(120000);
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
    await expect(page.locator('#metrics-form [name="duration"]')).toHaveValue("2");
    const c = await credit(page);
    expect(c.clock).toBe(120);
    expect(c.card).toContain("2:00");
  });
});
