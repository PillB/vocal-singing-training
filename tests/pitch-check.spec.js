/**
 * The unaided pitch check (js/pitch-check.js, js/pitch-check-ui.js), end to
 * end with a synthetic singer in place of the microphone (qa/synthetic-voice.js).
 *
 * The singer listens to the check the way a learner does: it waits for the
 * answer window, then sings each target a chosen number of cents off. What
 * it sings is never what the test reads back: the stored cents come from the
 * app's detector on the singer's audio.
 *
 * Correct: nothing on screen shows pitch, cents, a direction or a note name
 * while the check runs; each note is stored with raw signed and absolute
 * cents within 3 cents of what was sung, at 5 to 100 cents off; a silent
 * learner stores no note, even with the app's own sound in the microphone;
 * a check closed before the end stores nothing.
 * Wrong (each turns a test red): a live readout during the run (mutant
 * "feedback on"), a gate that only hears notes near the target (45-100 c
 * stored as nothing, as s9 and the scales did), the piano counted as the
 * learner's note, a partial check kept.
 */
const { test, expect } = require("@playwright/test");
const { useVoice } = require("./helpers/voice");
const { routeMembers } = require("./helpers/bundles");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/**
 * The synthetic singer for the check: sings `offsets[trialIndex][noteIndex]`
 * cents off each target once the check opens its answer window, and a
 * comfortable 147 Hz "uu" in the warm-up. `window.__pcSing.offsets` may be
 * changed by the test; `window.__pcSing.silent` keeps it quiet.
 */
function checkSinger() {
  const S = (window.__pcSing = { offsets: {}, silent: false, done: new Set(), log: [] });
  const tick = () => {
    const V = window.__VTVoice;
    const UI = window.VTPitchCheckUI;
    if (!V || !UI || !V.h.nodes()) return;
    const d = UI.debug();
    const h = V.h;
    if (S.silent) return;
    if (d.phase === "warm" && !S.done.has("warm")) {
      S.done.add("warm");
      h.vibrato(10);
      h.setPitch(147, 0.01);
      h.voiceOn(0.3, 0.05);
      h.at(2200, () => h.voiceOff(0.05));
    }
    if (d.phase !== "answer" || S.done.has(d.idx)) return;
    S.done.add(d.idx);
    const offs = S.offsets[d.idx] || S.offsets.all || [0, 0, 0, 0];
    const one = d.targets.length === 1;
    const noteMs = one ? 1500 : 520;
    const gapMs = 120;
    // When each note was actually sung, on the page's clock (a late timer sings late)
    const times = d.targets.map(() => ({}));
    d.targets.forEach((m, i) => {
      const hz = 440 * Math.pow(2, (m - 69 + (offs[i] || 0) / 100) / 12);
      h.at(150 + i * (noteMs + gapMs), () => {
        h.setPitch(hz, 0.01);
        h.voiceOn(0.3, 0.02);
        times[i].on = performance.now();
      });
      h.at(150 + i * (noteMs + gapMs) + noteMs, () => {
        h.voiceOff(0.02);
        times[i].off = performance.now();
      });
    });
    S.log.push({ idx: d.idx, targets: d.targets, offs, times });
  };
  setInterval(tick, 25);
}

/** Every text a learner could read anywhere on the page, recorded on each frame while the check runs. */
function feedbackWatch() {
  const W = (window.__pcWatch = { hits: [], phases: new Set(), frames: 0, reads: [] });
  /**
   * When the engine handed the app a pitch, on the page's clock: it relays
   * every analysed frame through VTVoiceUse.frame (js/practice-engine.js), so
   * a frame drawn while the audio clock stalled, which carries no reading,
   * is not counted. The test counts these itself (expectSparseAsRead).
   */
  const hookReads = () => {
    const VU = window.VTVoiceUse;
    if (!VU || VU.__pcReads) return;
    const frame = VU.frame;
    VU.frame = function (f) {
      if (f && f.rawFreq > 0) W.reads.push(performance.now());
      return frame.apply(this, arguments);
    };
    VU.__pcReads = true;
  };
  // A pitch, a direction or a note name: none may show while the check runs
  const BAD = /([+\-−±]?\d+(?:[.,]\d+)?\s*(?:¢|cents?\b))|\b(?:alto|bajo|sube|baja|grave|agudo|afinad[oa]|desafinad[oa]|sharp|flat|higher|lower|in tune|out of tune)\b|[↑↓]|\b(?:Do|Re|Mi|Fa|Sol|La|Si)[♯#b]?\d\b|\b[A-G][#♯b]?\d\b|\d+\s*Hz\b/i;
  const RUNNING = new Set(["warm", "listen", "answer", "between", "block", "starting"]);
  /** The text of every visible leaf in the dialog: the page under its backdrop cannot be read. */
  const readable = (box) =>
    [...box.querySelectorAll("*")]
      .filter((e) => e.childElementCount === 0 && (!e.checkVisibility || e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })))
      .map((e) => (e.textContent || "").trim() + (e.getAttribute("aria-label") ? ` ${e.getAttribute("aria-label")}` : ""))
      .filter(Boolean);
  const frame = () => {
    hookReads();
    const UI = window.VTPitchCheckUI;
    const phase = UI && UI.debug().phase;
    const box = document.getElementById("pitch-check");
    if (phase && RUNNING.has(phase) && box && !box.hidden) {
      W.phases.add(phase);
      W.frames += 1;
      readable(box).forEach((t) => {
        if (BAD.test(t)) W.hits.push({ phase, text: t });
      });
      // A canvas or an svg inside the dialog would be a picture of the pitch
      if (box.querySelector("canvas, svg")) W.hits.push({ phase, text: "<canvas/svg>" });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * A slow device: every animation frame `ms` apart (the app reads the pitch
 * once a frame). Set before boot, so the engine's loop runs at this rate.
 */
async function slowFrames(page, ms) {
  await page.addInitScript((gap) => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), gap);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  }, ms);
}

/**
 * Precondition, not the defect: the bounds below are for a device that read
 * the pitch 11 or more times a second nearly all the check (docs/74 section
 * 3). A machine too loaded for that (eight browsers on four cores spent 19-64 %
 * of the check in slower frames, two spent 0-1 %) leaves the test unverified,
 * and says so; the slowed-device tests cover slow devices on purpose.
 */
const STEADY_SHARE = 0.05;
function expectSteadyFrames(rec, slow = [rec.env.slowShare]) {
  const runs = slow.map((x) => `${Math.round(x * 100)} %`).join(", ");
  expect(rec.env.slowShare, `precondition: ${runs} of the check in frames under 11 a second, run by run (machine under load): unverified, not a pass`).toBeLessThanOrEqual(STEADY_SHARE);
}

/**
 * A stored note's bound, by how it was measured. The 3 c bound is the vibrato
 * fit's (and the taper's, on a single note), and the fit needs 6 readings in
 * a pattern note's central half, about 23 a second through its 260 ms. A note
 * read more seldom keeps the plain mean and says so (`sparse` in the record);
 * its bound is the slow-device test's, 5 c. A machine that slowed through one
 * note while the run stayed over 11 a second gave CI 103.3 c for 100 sung that
 * way (nightly flakes, section 22, 2026-12-24); measuring such a run again was
 * tried and dropped, as a loaded runner read 3 of 4 pattern notes sparse in
 * run after run at 30 ms frames on average.
 */
const SPARSE_BOUND = 5;
function boundOf(n) {
  return n.sparse ? SPARSE_BOUND : 3;
}

/**
 * The app's `sparse` flag against the readings the engine handed it,
 * counted by the test on its own clock from each sung note's start to 80 ms
 * after its end (the detector's lag): not the app's cut, not its threshold.
 * A note's central half holds about half of them, the app's own rule for n
 * readings: with 7 or more there the fit has its 6 even if the app's cut
 * keeps 3 fewer readings than the count (its edges, a stray), so the note
 * must not be sparse; with 4 or fewer it cannot, so it must be. Between the two the count cannot tell, and nothing
 * is asserted. Without this the 3 c test would take its bound from the
 * app's flag alone, and an app that called fitted notes sparse (the fit's
 * threshold raised, PU24) would make it a 5 c test unseen (the audit's
 * review of #154).
 * @returns {number} how many notes the count could judge.
 */
async function expectSparseAsRead(page, rec, sung) {
  const reads = await page.evaluate(() => window.__pcWatch.reads.slice());
  expect(reads.length, "the engine's readings were counted (VTVoiceUse.frame hooked)").toBeGreaterThan(0);
  const sang = sung.flatMap((s) => s.targets.map((_, i) => s.times[i]));
  expect(sang.length, "every stored note was sung").toBe(rec.notes.length);
  let judged = 0;
  rec.notes.forEach((n, i) => {
    const { on, off } = sang[i];
    if (!(off > on)) return;
    const count = reads.filter((t) => t >= on && t <= off + 80).length;
    const central = Math.ceil((3 * count) / 4) - Math.floor(count / 4);
    if (central > 4 && central < 7) return;
    judged += 1;
    expect(n.sparse, `note ${i}: ${count} readings in the ${Math.round(off - on)} ms it was sung, about ${central} in its central half`).toBe(central <= 4);
  });
  return judged;
}

/**
 * The check run until one run met that precondition, at most `tries` runs,
 * and the last one judged: a run on a machine too loaded to read the pitch 11
 * times a second is measured again, never judged, and three in a row stay
 * unverified. CI's slowest runners left 6 and 9 % (docs/issues/nightly-flakes-
 * 2026-12.md, 22); a run at 12 % here missed a note by 4 c, so the limit
 * stays. Each run is sung afresh; `before(i)` runs before run i (from 0).
 * Returns the judged run's record, what was sung in it, and each run's slow share.
 */
async function steadyCheck(page, only, { tries = 3, before } = {}) {
  const slow = [];
  for (;;) {
    if (before) await before(slow.length);
    await page.evaluate(() => {
      window.__pcSing.done = new Set();
      window.__pcSing.log = [];
    });
    expect(await runCheck(page, only)).toBe("done");
    const [rec] = await stored(page);
    slow.push(rec.env.slowShare);
    if (rec.env.slowShare <= STEADY_SHARE || slow.length >= tries) {
      return { rec, slow, sung: await page.evaluate(() => window.__pcSing.log) };
    }
    await page.locator("#pc-done").click();
    await expect(page.locator("#pitch-check")).toBeHidden();
  }
}

async function boot(page, hash = "") {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      localStorage.setItem("vt_octave_shift", "0");
    } catch {
      /* ignore */
    }
  });
  await useVoice(page);
  await page.addInitScript(checkSinger);
  await page.addInitScript(feedbackWatch);
  await page.goto(BASE + "/?e2e" + hash, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTPitchCheckUI && !!window.VTApp?.openExercise);
}

/** Open the check on `only` (trial indexes of planTrials), press Start, and press Continuar at each block until the result. */
async function runCheck(page, only, { maxMs = 90000 } = {}) {
  const opened = await page.evaluate((o) => window.VTPitchCheckUI.open(document.getElementById("btn-pitch-check-history"), o ? { only: o } : undefined), only);
  expect(opened, "the check opened").toBe(true);
  await expect(page.locator("#pitch-check")).toBeVisible();
  await page.locator("#pc-start").click();
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    const phase = await page.evaluate(() => window.VTPitchCheckUI.debug().phase);
    if (phase === "done" || phase === "error") return phase;
    if (phase === "block") await page.locator("#pc-go").click();
    await page.waitForTimeout(150);
  }
  throw new Error("the check did not finish");
}

/** The profile's stored checks, each with its notes read back from the packed rows it keeps (VTPitchCheck.trialsOf). */
async function stored(page) {
  return page.evaluate(() => window.VTPitchCheck.list().map((r) => Object.assign({}, r, { notes: window.VTPitchCheck.trialsOf(r).flatMap((t) => t.notes) })));
}

// One voice note, one piano note and the first scored pattern: every kind of trial, in about 25 s
const SHORT = [0, 5, 11];

test.describe("pitch check", () => {
  test.describe.configure({ timeout: 120000 });

  test("shows no pitch, cents, direction or note name while it runs, and stores each note within 3 cents of what was sung", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      window.__pcSing.offsets = { 0: [5], 1: [20], 2: [45, 60, 100, -100] };
    });
    const { rec, slow, sung } = await steadyCheck(page, SHORT);
    const watch = await page.evaluate(() => ({ hits: window.__pcWatch.hits.slice(0, 10), phases: [...window.__pcWatch.phases], frames: window.__pcWatch.frames }));
    // Precondition: the run went through every phase that could have shown feedback
    expect(watch.phases).toEqual(expect.arrayContaining(["warm", "listen", "answer", "block"]));
    expect(watch.frames, "frames read while the check ran").toBeGreaterThan(300);
    expect(watch.hits, "text a learner could read as feedback").toEqual([]);

    expect((await stored(page)).length, "one record a run").toBe(slow.length);
    expect(rec.feedback).toBe(false);
    expectSteadyFrames(rec, slow);
    // The single notes (1.5 s, tapered) are judged at any steady rate, so the count is never empty
    expect(await expectSparseAsRead(page, rec, sung), "notes the reading count could judge").toBeGreaterThanOrEqual(2);
    const notes = rec.notes;
    const truth = sung.flatMap((s) => s.offs.slice(0, s.targets.length));
    expect(notes.length).toBe(6);
    expect(truth).toEqual([5, 20, 45, 60, 100, -100]);
    notes.forEach((n, i) => {
      expect(n.status, `note ${i} measured (${n.reason || ""}, ${n.voicedMs} ms voiced${n.seg ? ", split by " + n.seg : ""})`).toBe("ok");
      // The voice and piano notes are long (tapered): never sparse at these rates
      expect(Math.abs(n.cents - truth[i]), `note ${i}: stored ${n.cents} c, sung ${truth[i]} c${n.sparse ? ", read too seldom to fit the vibrato" : ""}`).toBeLessThanOrEqual(boundOf(n));
      expect(n.abs).toBeCloseTo(Math.abs(n.cents), 5);
      expect(n.raw - 1200 * n.octave).toBeCloseTo(n.cents, 5);
    });
    // The result names the outcome only after the run
    await expect(page.locator("#pc-body")).toContainText("error medio");
    await expect(page.locator("#pc-body")).toContainText("50¢");
  });

  // steadyCheck itself: a busy machine is made by drawing frames 100 ms apart (10 a second) on the runs chosen
  for (const busy of [[0], [0, 1, 2]]) {
    test(`a check run on a machine too busy to read the pitch is measured again, never judged: busy on run${busy.length > 1 ? "s" : ""} ${busy.map((i) => i + 1).join(", ")}`, async ({ page }) => {
      await page.addInitScript(() => {
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) => (window.__busyRun ? setTimeout(() => cb(performance.now()), 100) : raf(cb));
      });
      await boot(page);
      const { rec, slow } = await steadyCheck(page, [0], { before: (i) => page.evaluate((b) => (window.__busyRun = b), busy.includes(i)) });
      busy.forEach((i) => expect(slow[i], `run ${i + 1} was busy: ${slow}`).toBeGreaterThan(STEADY_SHARE));
      // steadyCheck's contract, not a fixed count: every busy run is measured again, and the first steady run (or
      // the third) is the last. A run the test did not slow can still come in slow on a loaded runner (CI, Dec 22:
      // runs 1, 0.12, 0, "Expected 2, Received 3"); it is measured again too, as steadyCheck promises.
      const firstSteady = slow.findIndex((share) => share <= STEADY_SHARE);
      expect(slow.length, `runs: ${slow}`).toBe(firstSteady < 0 ? 3 : Math.min(3, firstSteady + 1));
      expect(slow.length, `each busy run measured again: ${slow}`).toBeGreaterThanOrEqual(Math.min(3, busy.length + 1));
      expect((await stored(page)).length, "one record a run").toBe(slow.length);
      if (busy.length < 3) {
        // Control: a steady run came, and it is the one judged. None in three runs is unverified, never a pass.
        expect(rec.env.slowShare, `precondition: no steady run in ${slow}: unverified, not a pass`).toBeLessThanOrEqual(STEADY_SHARE);
        expect(rec.notes[0].status).toBe("ok");
      } else {
        // Three busy runs: the last is returned as it is, so the precondition stays red
        expect(rec.env.slowShare, `${slow}`).toBeGreaterThan(STEADY_SHARE);
      }
    });
  }

  test("a slow device drawing 14 frames a second still measures every note to within 5 cents", async ({ page }) => {
    await slowFrames(page, 70);
    await boot(page);
    await page.evaluate(() => {
      window.__pcSing.offsets = { 0: [5], 1: [45], 2: [30, -45, 60, -20] };
    });
    const { rec, slow } = await steadyCheck(page, SHORT);
    expect(rec.env.frameMs, "the record keeps how often the device read the pitch").toBeGreaterThanOrEqual(60);
    expect(rec.env.frameMs).toBeLessThanOrEqual(90);
    expectSteadyFrames(rec, slow);
    const truth = [5, 45, 30, -45, 60, -20];
    rec.notes.forEach((n, i) => {
      expect(n.status, `note ${i} measured (${n.reason || ""}, ${n.voicedMs} ms voiced)`).toBe("ok");
      expect(Math.abs(n.cents - truth[i]), `note ${i}: stored ${n.cents} c, sung ${truth[i]} c`).toBeLessThanOrEqual(SPARSE_BOUND);
    });
    // At 14 a second a pattern note's central half has about 4 readings, too few to fit; a single note's is tapered.
    // The record says which, so the 3 c test can hold each note to its own bound.
    expect(rec.notes.map((n) => n.sparse), "notes read too seldom to fit the vibrato, as the record keeps them").toEqual([false, false, true, true, true, true]);
  });

  test("a device drawing 7 frames a second gets 'no medido' and why, never a number read at one phase of the vibrato", async ({ page }) => {
    await slowFrames(page, 140);
    await boot(page);
    expect(await runCheck(page, SHORT)).toBe("done");
    const [rec] = await stored(page);
    expect(rec.env.frameMs).toBeGreaterThanOrEqual(120);
    expect(rec.env.slowShare, "the record says the device read too slowly nearly all the check").toBeGreaterThanOrEqual(0.9);
    // Precondition: the learner sang every note long enough; what was missing was readings
    rec.notes.forEach((n, i) => {
      expect(n.status, `note ${i}`).toBe("none");
      expect(n.reason, `note ${i}: ${n.voicedMs} ms voiced`).toBe("few");
      expect(n.raw).toBeNull();
    });
    expect(rec.summary.valid).toBe(false);
    await expect(page.locator("#pc-body")).toContainText("muy pocas veces por segundo");
    await expect(page.locator("#pc-body")).not.toContainText("lugar más tranquilo");
  });

  test("a silent learner stores no note, even with the app's own piano and voice in the microphone", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      window.__pcSing.silent = true;
      // The speaker's sound reaches the microphone at full level (no earphones)
      const P = window.VTPiano;
      const route = () => {
        const nodes = window.__VTVoice.h.nodes();
        if (P.master && nodes) P.master.connect(nodes.dest);
        else setTimeout(route, 50);
      };
      window.__routeBleed = route;
    });
    const opened = await page.evaluate(() => window.VTPitchCheckUI.open(null, { only: [0, 5, 11] }));
    expect(opened).toBe(true);
    await page.locator("#pc-start").click();
    await page.evaluate(() => window.__routeBleed());
    const until = Date.now() + 90000;
    let phase = "";
    let heardBleed = false;
    while (Date.now() < until) {
      const d = await page.evaluate(() => {
        const UI = window.VTPitchCheckUI.debug();
        const pv = window.VTPiano;
        return { phase: UI.phase, sounding: !!pv.isSounding?.(0) };
      });
      phase = d.phase;
      heardBleed = heardBleed || d.sounding;
      if (phase === "done" || phase === "error") break;
      if (phase === "block") await page.locator("#pc-go").click();
      await page.waitForTimeout(150);
    }
    expect(phase).toBe("done");
    expect(heardBleed, "precondition: the app's sound played into the microphone").toBe(true);
    const rec = (await stored(page))[0];
    const notes = rec.notes;
    expect(notes.length).toBe(6);
    expect(notes.filter((n) => n.status === "ok"), "notes measured from a silent learner").toEqual([]);
    notes.forEach((n) => expect(n.cents).toBeNull());
    expect(rec.summary.valid).toBe(false);
    expect(rec.summary.meanAbs).toBeNull();
    await expect(page.locator("#pc-body")).toContainText("no hay resultado");
  });

  test("closing the check before the end keeps nothing, and the page gets the keyboard back", async ({ page }) => {
    await boot(page, "#historial");
    const opener = page.locator("#btn-pitch-check-history");
    await page.evaluate(() => window.VTPitchCheckUI.open(document.getElementById("btn-pitch-check-history"), { only: [0, 1, 2] }));
    await page.locator("#pc-start").click();
    await expect.poll(() => page.evaluate(() => window.VTPitchCheckUI.debug().phase), { timeout: 15000 }).toBe("block");
    await page.locator("#pc-go").click();
    // Precondition: one trial was sung and scored before the learner leaves
    await expect.poll(() => page.evaluate(() => window.VTPitchCheckUI.debug().idx), { timeout: 20000 }).toBeGreaterThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#pitch-check")).toBeHidden();
    expect(await stored(page)).toEqual([]);
    expect(await page.evaluate(() => window.VTPitchCheckUI.debug().phase)).toBe("closed");
    // Focus is not left on the body behind a closed dialog
    const active = await page.evaluate(() => document.activeElement && document.activeElement.id);
    if (await opener.isVisible()) expect(active).toBe("btn-pitch-check-history");
  });

  test("a refused microphone says so in the dialog and saves nothing; Try again is the intro again", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
    });
    await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTPitchCheckUI);
    await page.evaluate(() => window.VTPitchCheckUI.open(null));
    await page.locator("#pc-start").click();
    await expect(page.locator("#pc-body [role=alert]")).toContainText("micrófono");
    expect(await page.evaluate(() => window.VTPitchCheckUI.debug().phase)).toBe("error");
    expect(await stored(page)).toEqual([]);
    // Try again draws the intro, and the check is on its intro, not still in error (docs/state-machines P14)
    await page.locator("#pc-retry").click();
    await expect(page.locator("#pc-start")).toBeVisible();
    expect(await page.evaluate(() => window.VTPitchCheckUI.debug().phase)).toBe("intro");
  });

  test("Historial's button tapped before the exercise runtime has arrived opens the check once it has run; a failed fetch, or a runtime without the dialog, says so and opens nothing", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      // The suite's quiet mode hides toasts; what the page says is tested here
      sessionStorage.setItem("vt_debug", "1");
    });
    // The dialog is in the exercise runtime (qa/bundles.json): held until the test lets it through
    let release;
    const gate = new Promise((r) => (release = r));
    await page.route("**/js/bundles/practice.js*", async (route) => {
      await gate;
      return route.continue();
    });
    await page.goto(BASE + "/?e2e#historial", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.documentElement.classList.contains("vt-boot-ready") && !!window.VTPitchCheckEntry);
    const btn = page.locator("#btn-pitch-check-history");
    // Precondition: the runtime has not run, so the dialog's code is not on the page
    expect(await page.evaluate(() => !!window.VTPitchCheckUI || !!window.VTPracticeModes)).toBe(false);
    // Historial's line is written without it
    await expect(page.locator("#pc-entry-line")).toContainText("3 minutos");
    await btn.click();
    await expect(btn).toHaveAttribute("aria-busy", "true");
    await expect(page.locator("#toast")).toContainText("Cargando el chequeo");
    await expect(page.locator("#pitch-check")).toBeHidden();
    release();
    await expect(page.locator("#pitch-check")).toBeVisible();
    await expect(page.locator("#pc-start")).toBeFocused();
    await expect(btn).not.toHaveAttribute("aria-busy", "true");
    expect(await page.evaluate(() => window.VTPitchCheckUI.debug().phase)).toBe("intro");
    // The "Cargando" line is taken back, not left over the dialog
    await expect(page.locator("#toast")).not.toContainText("Cargando el chequeo");

    // A second page whose runtime fetch fails: the tap says so, opens nothing and leaves the button usable
    const other = await page.context().newPage();
    await other.route("**/js/bundles/practice.js*", (route) => route.abort("failed"));
    await other.goto(BASE + "/?e2e#historial", { waitUntil: "domcontentloaded" });
    await other.waitForFunction(() => document.documentElement.classList.contains("vt-boot-ready") && !!window.VTPitchCheckEntry);
    await other.locator("#btn-pitch-check-history").click();
    await expect(other.locator("#toast")).toContainText("No se pudo cargar el chequeo");
    await expect(other.locator("#pitch-check")).toBeHidden();
    await expect(other.locator("#btn-pitch-check-history")).not.toHaveAttribute("aria-busy", "true");
    await other.close();

    // A runtime that came without the dialog (its member failed to load): the same message, and Historial's line is still written
    const third = await page.context().newPage();
    await routeMembers(third, { "js/pitch-check-ui.js": "drop" });
    await third.goto(BASE + "/?e2e#historial", { waitUntil: "domcontentloaded" });
    await third.waitForFunction(() => document.documentElement.classList.contains("vt-boot-ready") && !!window.VTPitchCheckEntry);
    await expect(third.locator("#pc-entry-line")).toContainText("3 minutos");
    await third.locator("#btn-pitch-check-history").click();
    await expect(third.locator("#toast")).toContainText("No se pudo cargar el chequeo");
    await expect(third.locator("#pitch-check")).toBeHidden();
    // Precondition: the runtime did run, without the dialog
    expect(await third.evaluate(() => !!window.VTPracticeModes && !window.VTPitchCheckUI)).toBe(true);
    await third.close();
  });

  test("Historial's card opens the check and, after one, names its result", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
    });
    await page.goto(BASE + "/?e2e#historial", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTPitchCheckUI);
    await expect(page.locator("#pc-entry-line")).toContainText("3 minutos");
    await page.locator("#btn-pitch-check-history").click();
    await expect(page.locator("#pitch-check")).toBeVisible();
    await expect(page.locator("#pc-start")).toBeFocused();
    await page.locator("#pc-later").click();
    await expect(page.locator("#pitch-check")).toBeHidden();
    // A stored check: the card names it
    await page.evaluate(() => {
      const PC = window.VTPitchCheck;
      const notes = (cents) => cents.map((c) => PC.scoreNote({ status: "ok", sung: 60 + c / 100, spread: 5, voicedMs: 900 }, 60));
      const trials = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({ kind: i < 5 ? "voice" : "piano", notes: notes([i % 2 ? 30 : -30]) }));
      PC.save(PC.makeRecord({ trials, key: { tonic: 56, comfort: 60, from: "comfort" }, startedAt: 0, endedAt: 120000 }));
      window.VTPitchCheckEntry.paint();
    });
    await expect(page.locator("#pc-entry-line")).toContainText("30¢ de error medio");
  });
});
