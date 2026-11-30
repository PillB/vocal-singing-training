/**
 * Time a take spends with the page hidden is not practice (QA-77). The state-machine inventory of 2026-11-26
 * found two clocks with two policies: the engine counts no time it could not hear, while the take's own clock
 * ran from Start to Stop, so a learner who sang a minute and spent half an hour in another app was told
 * "31:00 de 5:00 ✓", and the day, History and the score were credited 31 minutes. Each case models the wrong
 * behaviour; its mutant in the "learner" set of qa/mutate.mjs puts it back.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise } = require("./helpers/e2e");

/** The page's clock, paused a moment ahead, so a take lasts exactly what the test fast-forwards. */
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

/** Stop the live take and wait until it is over. */
async function stopTake(page) {
  await page.locator("#btn-practice-stop").click();
  await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(false);
}

/** The toast that says why a take player was stopped mid-take. */
const MID_TAKE = "Mientras cantas no se reproducen tus grabaciones: el micrófono las oiría como tu voz.";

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
    await page.clock.install();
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
    await page.clock.install();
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
    await page.clock.install();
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
    await page.clock.install();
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
    await page.clock.install();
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
    await page.clock.install();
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

  /** Sing take 1 for 50 s on `id`, stop it, then press Start with the microphone held. */
  async function takeOneThenHeldStart(page, id, sing) {
    await page.clock.install();
    await boot(page, { lang: "es", mic: "silent" });
    await openExercise(page, id);
    await ownClock(page);
    await startTake(page);
    await page.clock.fastForward(50000);
    if (sing) await page.evaluate(sing);
    await stopTake(page);
    await holdMic(page);
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => typeof window.__releaseMic)).toBe("function");
    expect(await takeState(page), "control: the Start waits on the microphone").toEqual({ live: false, starting: true });
  }

  /** Take 1 sang well: 90 % of it in tune, a 45-note run. */
  const singWell = () => {
    Object.assign(VTApp.getState().pitchGame, { totalMs: 50000, inZoneMs: 45000, maxCombo: 45 });
  };

  /** What the saved take's pitch fields hold. */
  const pitchFields = (page, id) =>
    page.evaluate((x) => {
      const m = VTStorage.getProgress()[x].history[0].metrics;
      return { accuracy: m.accuracy, precision: m.precision };
    }, id);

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

  test("a pitch take rated while the next Start waits keeps its own numbers, and the next take's highway runs", async ({ page }) => {
    await takeOneThenHeldStart(page, "s9-pitch-match", singWell);
    expect(await page.evaluate(() => VTApp.getState().pitchGame.snapshot().accuracyPct), "control: the Start reset the game").toBe(0);
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    expect(await pitchFields(page, "s9-pitch-match"), "take 1's 90 % and 45-note run, not an empty game's").toEqual({ accuracy: "5", precision: "5" });
    await page.evaluate(() => window.__releaseMic());
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    expect(await page.evaluate(() => !!VTApp.getState().pitchViz?.running), "the new take draws its pitch").toBe(true);
  });

  test("a pitch Start left on its way through Puntuar ahora leaves the last take's numbers for its rating", async ({ page }) => {
    await takeOneThenHeldStart(page, "s9-pitch-match", singWell);
    await page.locator('[data-view="home"]').first().click();
    await expect(page.locator("#leave-modal")).toBeVisible();
    await page.locator("#leave-save").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    expect(await takeState(page), "control: the Start was abandoned").toEqual({ live: false, starting: false });
    await page.locator('.rate-btn[data-feel="ok"]').click();
    await expect(page.locator("#rate-note"), "control: take 1 was saved").toContainText("Guardado");
    expect(await pitchFields(page, "s9-pitch-match"), "take 1's 90 % and 45-note run, not an empty game's").toEqual({ accuracy: "5", precision: "5" });
  });
});

/**
 * QA-79: the last take, left playing in the rating card, played on through the next take. The microphone opens
 * without echo cancellation, so the old take was heard as the learner's voice, its holds were logged and the new
 * recording held it. Start now stops every take player.
 */
test.describe("QA-79 the next take does not hear the last one", () => {
  test("a take playing in the rating card stops when Empezar is pressed", async ({ page }) => {
    await page.clock.install();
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
    await page.clock.install();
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
    await expect(page.locator("#toast")).toContainText(MID_TAKE);
    // Red team round 2 (UX-3): it told the learner to stop the take to hear the recording, and a take that records
    // puts its own recording in that place when it stops, so following it lost the one they wanted to hear.
    await expect(page.locator("#toast"), "no step that promises the recording back").not.toContainText(/Detén|escuchar/);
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
    await page.clock.install();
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
    await expect(page.locator("#toast")).toContainText(MID_TAKE);
  });
});

test.describe("practice clock boundaries after permission and in the rate ladder", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_rate_e2e", "1"));
  });

  test("permission granted after hiding starts no practice credit until the page returns", async ({ page }) => {
    await page.clock.install();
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
    await page.clock.install();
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
    await page.clock.install();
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
