/**
 * Real WebKit/mobile-Safari browser contracts, with controlled synthetic mic.
 * These assert negative states too (interrupted output, dead input, duplicate
 * capture) so a rendered button alone cannot count as a passing test.
 * Physical iPhone route-switch and acoustic audibility remain manual gates.
 */
const { test, expect } = require("@playwright/test");
const { boot, openExercise, centerHitsSelf, clickAtRest } = require("./helpers/e2e");
const { takeState } = require("./helpers/take-state");

async function startWithMic(page, exerciseId = "s2-solfege-chords") {
  const browserErrors = [];
  page.on("console", (msg) => {
    if (["error", "warning"].includes(msg.type())) browserErrors.push(msg.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await boot(page, { lang: "en", tourDone: true, mic: "tone" });
  await openExercise(page, exerciseId);
  await expect(page.locator("#sound-blocked"), "the Safari recovery UI must be present on every exercise stage")
    .toHaveCount(1);
  await page.evaluate(() => {
    // A synthetic microphone must originate in the SAME AudioContext used by
    // the piano. WebKit can reject/interrupt the old helper's second context.
    const AC = window.AudioContext || window.webkitAudioContext;
    window.__micRequests = 0;
    const fakeGUM = async () => {
      window.__micRequests++;
      const ctx = window.VTPiano?.ctx || window.VTSharedAudioCtx || new AC();
      window.VTSharedAudioCtx = ctx;
      const dest = ctx.createMediaStreamDestination();
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.frequency.value = 220;
      gain.gain.value = 0.015;
      oscillator.connect(gain);
      gain.connect(dest);
      oscillator.start();
      (window.__fakeMicOscillators ||= []).push(oscillator);
      return dest.stream;
    };
    navigator.mediaDevices.getUserMedia = fakeGUM;
    if (typeof MediaDevices !== "undefined" && MediaDevices.prototype) {
      // WebKit exposes getUserMedia through its prototype, ignoring an
      // instance-only override in the shared E2E helper.
      MediaDevices.prototype.getUserMedia = fakeGUM;
    }
    document.querySelector("#chk-auto-piano").checked = true;
  });
  // Pressed as a learner presses it: Start scrolled on screen, the page still. Playwright's own click
  // left the page after Start at 27, 226 or 425 px from run to run (its retries align the button to
  // the end, the centre or the start), and at 425 at 320×568 no band of the stage fits the banner.
  await clickAtRest(page.locator("#btn-practice-start"));
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), {
    timeout: 25000
  }).toBe(true);
  const diag = await page.evaluate(() => ({
    running: window.VTApp.getState().practice.running,
    stream: !!window.VTApp.getState().practice.stream,
    requests: window.__micRequests,
    ctx: window.VTPiano.ctx?.state,
    micBlocked: document.getElementById("mic-blocked")?.hidden === false,
    error: document.getElementById("mic-blocked-text")?.textContent
  }));
  expect(diag.running, `WebKit mic failed ${JSON.stringify({ diag, browserErrors })}`).toBe(true);
}

test("microphone track ending stops scoring and exposes an explicit retry", async ({ page }) => {
  test.setTimeout(60000);
  await startWithMic(page);
  await page.evaluate(() => {
    const practice = window.VTApp.getState().practice;
    const track = practice.stream.getAudioTracks()[0];
    track.dispatchEvent(new Event("ended"));
  });
  await expect(page.locator("#mic-blocked")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(false);
  await expect(page.locator("#btn-mic-retry")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practice.running)).toBe(false);
  await page.locator("#btn-mic-retry").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), {
    timeout: 25000
  }).toBe(true);
  await expect(page.locator("#mic-blocked")).toBeHidden();
});

test("busy, denied, missing, and delayed microphones show distinct guidance before Retry succeeds", async ({ page }) => {
  test.setTimeout(60000);
  await boot(page, { lang: "en", tourDone: true, mic: "silent" });
  await openExercise(page, "v1-diction");
  await page.evaluate(() => {
    const md = navigator.mediaDevices;
    const goodMic = md.getUserMedia.bind(md);
    window.__captureFailure = "NotReadableError";
    window.__captureAttempts = 0;
    const failOrRecover = async (constraints) => {
      window.__captureAttempts++;
      if (!window.__captureFailure) return goodMic(constraints);
      const error = new Error("device already in use");
      error.name = window.__captureFailure;
      throw error;
    };
    md.getUserMedia = failOrRecover;
    if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = failOrRecover;
  });
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#mic-blocked-text")).toContainText("other apps");
  expect(await page.evaluate(() => window.__captureAttempts)).toBe(1);
  await page.evaluate(() => { window.__captureFailure = "NotAllowedError"; });
  await page.locator("#btn-mic-retry").click();
  // Refused: how to allow it, in this browser's own words (js/mic-help.js: Safari on a Mac has no padlock or site
  // button in its address bar, so "address bar" is not in every browser's sentence)
  await expect(page.locator("#mic-blocked-text")).toContainText("To allow it");
  expect(await page.evaluate(() => window.__captureAttempts)).toBe(2);
  await page.evaluate(() => { window.__captureFailure = "NotFoundError"; });
  await page.locator("#btn-mic-retry").click();
  // PR #21's wording for no device ("found", with what still runs when the
  // exercise goes on without it), and main's remedy: another input
  await expect(page.locator("#mic-blocked-text")).toContainText("No microphone found");
  await expect(page.locator("#mic-blocked-text")).toContainText("choose another audio input");
  expect(await page.evaluate(() => window.__captureAttempts)).toBe(3);
  await page.evaluate(() => { window.__captureFailure = "TimeoutError"; });
  await page.locator("#btn-mic-retry").click();
  await expect(page.locator("#mic-blocked-text")).toContainText("permission prompt is still open");
  expect(await page.evaluate(() => window.__captureAttempts)).toBe(4);
  await page.evaluate(() => { window.__captureFailure = null; });
  await page.locator("#btn-mic-retry").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), {
    timeout: 12000
  }).toBe(true);
  expect(await page.evaluate(() => window.__captureAttempts)).toBe(5);
  await page.locator("#btn-practice-stop").click();
});

test("a resume that timed out and a microphone that ended while Start built the graph each get their own message", async ({ page }) => {
  await boot(page, { lang: "en", tourDone: true, mic: "silent" });
  await openExercise(page, "v1-diction");
  const said = (reason) =>
    page.evaluate((r) => {
      window.VTApp.showMicBlocked(false, r);
      return document.getElementById("mic-blocked-text").textContent;
    }, reason);
  const t = (key) => page.evaluate((k) => window.VTI18n.t(k), key);
  // The engine's own errors (tests/node/start-recovery.test.mjs pins their names).
  expect(await said({ name: "AudioResumeTimeout", message: "Resuming the audio context took over 8000 ms" })).toBe(await t("mic.blocked.interrupted"));
  expect(await said({ name: "Error", message: "Microphone ended while Start built the audio graph" })).toBe(await t("mic.blocked.disconnected"));
  // A permission prompt left open is still the prompt's message.
  expect(await said({ name: "TimeoutError", message: "Microphone permission timed out" })).toBe(await t("mic.blocked.pending"));
});

/**
 * A getUserMedia whose every request is a permission prompt the test answers,
 * in any order: window.__prompts[i].grant() or .deny(). Granted tracks are
 * kept in window.__tracks.
 */
async function promptsAnsweredByTest(page) {
  await page.evaluate(() => {
    const md = navigator.mediaDevices;
    const goodMic = md.getUserMedia.bind(md);
    window.__prompts = [];
    window.__tracks = [];
    const ask = (constraints) =>
      new Promise((resolve, reject) => {
        window.__prompts.push({
          grant: () => goodMic(constraints).then((s) => {
            window.__tracks.push(...s.getTracks());
            resolve(s);
          }, reject),
          deny: () => reject(new DOMException("Permission denied", "NotAllowedError"))
        });
      });
    md.getUserMedia = ask;
    if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = ask;
  });
}

/** Start (prompt 1 up), leave the take, Start again (prompt 2 up). */
async function twoPendingStarts(page) {
  await boot(page, { lang: "en", tourDone: true, mic: "silent" });
  await openExercise(page, "v1-diction");
  await promptsAnsweredByTest(page);
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.__prompts.length)).toBe(1);
  // Leaving the take (Back, another exercise, the next step) or Retry runs this Stop
  await page.evaluate(() => window.VTApp.stopPractice(true));
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.__prompts.length)).toBe(2);
}

const settleAWhile = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 400))));

// QA round 6 (F2, app_race declaredOpen): the older Start's clean-up stopped
// whatever take the engine ran, so its prompt answered late ended the newer,
// live take with no message (0 tracks, status "Time").
for (const answer of ["grant", "deny"]) {
  test(`an older prompt answered (${answer}) after the newer Start went live leaves that take running`, async ({ page }) => {
    test.setTimeout(60000);
    await twoPendingStarts(page);
    await page.evaluate(() => window.__prompts[1].grant());
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
    await page.evaluate((a) => window.__prompts[0][a](), answer);
    if (answer === "grant") {
      await expect.poll(() => page.evaluate(() => window.__tracks[1]?.readyState), {
        message: "the older Start's own microphone is released"
      }).toBe("ended");
    }
    await settleAWhile(page);
    const after = await page.evaluate(() => ({
      live: window.VTApp.getState().practiceLive,
      running: window.VTApp.getState().practice.running,
      liveTracks: window.__tracks.filter((t) => t.readyState === "live").length
    }));
    expect(after, "the newer take runs on, on its own microphone").toEqual({ live: true, running: true, liveTracks: 1 });
    await expect(page.locator("#btn-practice-stop")).toBeVisible();
    await page.locator("#btn-practice-stop").click();
    await expect.poll(() => page.evaluate(() => window.__tracks.every((t) => t.readyState === "ended")), {
      message: "Stop ends that take and releases its microphone"
    }).toBe(true);
  });
}

test("an older prompt answered while the newer one is still up brings no Start back under it", async ({ page }) => {
  test.setTimeout(60000);
  await twoPendingStarts(page);
  await page.evaluate(() => window.__prompts[0].grant());
  await expect.poll(() => page.evaluate(() => window.__tracks[0]?.readyState), {
    message: "the older Start's microphone is released"
  }).toBe("ended");
  await settleAWhile(page);
  await expect(page.locator("#btn-practice-start"), "no third Start while the newer prompt is up").toBeHidden();
  expect(await page.evaluate(() => window.VTApp.getState().practiceStarting)).toBe(true);
  await page.evaluate(() => window.__prompts[1].grant());
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
  expect(await page.evaluate(() => window.__tracks.filter((t) => t.readyState === "live").length)).toBe(1);
  await page.locator("#btn-practice-stop").click();
});

/**
 * Hold the piano the way iOS holds a session through a call, and keep score of what it plays.
 * - `holdAt`: the nth resume a Start asks for in its piano step (its microphone up, the take not live yet) waits for
 *   window.__releasePiano(). window.__holdNext = "resume" or "ensure" holds the next such call made at any time.
 * - Once window.__stopped is set, each sound that actually starts is logged in __played, each chord or note the
 *   piano announces counts in __chords, and each toast is logged in __toasts (a toast that came and went still counts).
 * - window.__suspendOnce: after the next reference note, the context's state reads "suspended" once, as on an iPhone
 *   whose session was taken right after the note was scheduled (Start then runs its recovery).
 */
async function watchPiano(page, holdAt = 0) {
  await page.evaluate((n) => {
    const P = window.VTPiano;
    const st = () => window.VTApp.getState();
    const real = { resume: P.resume.bind(P), ensure: P.ensure.bind(P), prog: P.playProgression.bind(P), ref: P.playRefPitch.bind(P), ticks: P.playInhaleTicks.bind(P) };
    let seen = 0;
    let chordFn = P.onChordChange;
    Object.assign(window, { __played: [], __chords: 0, __toasts: [], __stopped: false, __suspendOnce: false, __holdNext: "" });
    const toastEl = document.querySelector("#toast");
    new MutationObserver(() => {
      if (window.__stopped && toastEl.textContent.trim()) window.__toasts.push(toastEl.textContent.trim());
    }).observe(toastEl, { childList: true, characterData: true, subtree: true });
    const held = (call) => new Promise((done) => {
      window.__releasePiano = () => done(call());
    });
    const suspendOnce = () => {
      window.__suspendOnce = false;
      const ctx = P.ctx;
      let proto = ctx;
      while (proto && !Object.getOwnPropertyDescriptor(proto, "state")) proto = Object.getPrototypeOf(proto);
      const realState = Object.getOwnPropertyDescriptor(proto, "state").get;
      let once = true;
      Object.defineProperty(ctx, "state", {
        configurable: true,
        get() {
          if (!once) return realState.call(ctx);
          once = false;
          return "suspended";
        }
      });
    };
    const log = (what) => (r) => {
      if (r && window.__stopped) window.__played.push(what);
      return r;
    };
    P.playProgression = (...a) => real.prog(...a).then(log(`chords ${a[0]}`));
    P.playRefPitch = (...a) => real.ref(...a).then(log(`note ${a[0]}`)).then((r) => {
      if (r && window.__suspendOnce) suspendOnce();
      return r;
    });
    P.playInhaleTicks = (...a) => real.ticks(...a).then(log("ticks"));
    Object.defineProperty(P, "onChordChange", {
      configurable: true,
      get: () => chordFn && ((...a) => {
        if (window.__stopped) window.__chords++;
        return chordFn(...a);
      }),
      set: (fn) => {
        chordFn = fn;
      }
    });
    P.ensure = () => {
      if (window.__holdNext !== "ensure") return real.ensure();
      window.__holdNext = "";
      return held(real.ensure);
    };
    P.resume = () => {
      if (window.__holdNext === "resume") {
        window.__holdNext = "";
        return held(real.resume);
      }
      const s = st();
      if (!((s.practiceStarting || s.practiceLive) && s.practice.running) || ++seen !== n) return real.resume();
      return held(real.resume);
    };
  }, holdAt);
}

/**
 * The take's room check is over. An option changed in its first 1.7 s plays its loop, and so reaches the waits this
 * file holds, only once the room was heard (docs/75): 1.6 to 1.7 s after the change here, 14 to 73 ms on main (30
 * runs each). The waits that follow keep the whole of their own time.
 */
async function roomHeard(page) {
  await expect
    .poll(() => page.evaluate(() => window.VTNoiseGuard?.bleed?.status !== "checking"), { message: "the take's room check ends", timeout: 8000 })
    .toBe(true);
}

/** The room check's state, for a failure's message: its status, why it last went back to unchecked, its verdict. */
function roomState(page) {
  return page.evaluate(() => {
    const g = window.VTNoiseGuard?.bleed;
    const r = g?.result;
    return `room: ${g?.status}/${g?.reason || "-"}, verdict ${r ? `${r.verdict || "-"} (${r.why || "-"}, ${r.frames} frames)` : "none"}, loop ${!!window.VTPiano?.loopActive}, turns ${!!window.VTPiano?.turns}`;
  });
}

/** The app's toasts are quiet under e2e; these tests read them. */
async function bootWithToasts(page) {
  await page.addInitScript(() => sessionStorage.setItem("vt_debug", "1"));
  await boot(page, { lang: "en", tourDone: true, mic: "silent" });
}

const pianoScore = (page) => page.evaluate(() => ({
  played: window.__played,
  chords: window.__chords,
  loop: !!window.VTPiano.loopActive,
  voices: window.VTPiano.playing.length,
  live: window.VTApp.getState().practiceLive,
  exercise: window.VTApp.getState().exercise?.id
}));

/**
 * Start `first` until its piano step is held at its nth resume, leave it for the breathing pacer (no microphone,
 * no piano), Start that, then let the session go: what plays after the Stop.
 */
async function replaceHeldStart(page, first, nth, { suspendOnce = false } = {}) {
  await bootWithToasts(page);
  await openExercise(page, first);
  await watchPiano(page, nth);
  if (suspendOnce) await page.evaluate(() => { window.__suspendOnce = true; });
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => typeof window.__releasePiano), { timeout: 15000 }).toBe("function");
  await page.evaluate(() => { window.__stopped = true; });
  await openExercise(page, "s18-costal-breath"); // leaving the exercise runs Stop
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(true);
  await page.evaluate(() => window.__releasePiano());
  await settleAWhile(page);
  return pianoScore(page);
}

const SILENT_AFTER_STOP = { played: [], chords: 0, loop: false, voices: 0, live: true, exercise: "s18-costal-breath" };

// Reviews of the startPractice split: a Start replaced while iOS held its piano went on asking for sound for the
// rest of its piano step (about 10 s on a held session), so its chord loop, or a fallback note, played under the
// next take and set that take's targets. The chord drill's piano step waits four times: its own resume, the
// sound's, the progression's and the piano's before it plays (dropped at the Stop). The take now goes live as the
// room's check begins (docs/75), so the fourth, the piano's own before the loop's first pass, comes in the live take
// once the room was heard: the waits are counted from Start until the loop plays, live or not.
for (const nth of [1, 2, 3, 4]) {
  test(`a chord drill's Start replaced at wait ${nth} of its piano step plays nothing after the Stop`, async ({ page }) => {
    test.setTimeout(60000);
    expect(await replaceHeldStart(page, "s2-solfege-chords", nth), "the breathing take runs on with no chords under it").toEqual(SILENT_AFTER_STOP);
    const toasts = await page.evaluate(() => window.__toasts.join(" | "));
    expect(toasts, "a dropped loop is not an audio failure, and no loop is announced").not.toMatch(/Could not start audio|Looping/);
  });
}

test("a reference-note Start replaced while its piano step waited sounds no note after the Stop", async ({ page }) => {
  test.setTimeout(60000);
  expect(await replaceHeldStart(page, "s1-vocal-fry", 2)).toEqual(SILENT_AFTER_STOP);
});

test("a reference-note Start replaced while its recovery waited does not replay the note after the Stop", async ({ page }) => {
  test.setTimeout(60000);
  // Its note scheduled, the session reads suspended, so Start recovers: unlock, resume (held here), play again
  expect(await replaceHeldStart(page, "s1-vocal-fry", 3, { suspendOnce: true })).toEqual(SILENT_AFTER_STOP);
});

test("the next take's own chords keep playing when the Start it replaced lets go of the piano", async ({ page }) => {
  test.setTimeout(60000);
  await bootWithToasts(page);
  await openExercise(page, "s2-solfege-chords");
  await watchPiano(page, 2);
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => typeof window.__releasePiano), { timeout: 15000 }).toBe("function");
  await page.evaluate(() => { window.__stopped = true; });
  await openExercise(page, "s4-lip-trills");
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__played.length), { message: "the lip trills play their own chords" }).toBe(1);
  await page.evaluate(() => window.__releasePiano());
  await settleAWhile(page);
  const after = await pianoScore(page);
  expect({ ...after, played: after.played.length, chords: undefined }, "the replaced Start stops nothing of the live take's and adds nothing").toEqual({
    played: 1, chords: undefined, loop: true, voices: after.voices, live: true, exercise: "s4-lip-trills"
  });
  expect(after.voices).toBeGreaterThan(0);
  await page.locator("#btn-practice-stop").click();
});

// The room's check runs inside the take, and after it only the newest loop request plays (docs/75, state.loopAsks).
// A Start replaced while held at its progression's own wait (the third) must stop there: let go while the next
// take's loop waits for that take's check, it would take the loop's turn, and the next take would play no chords at
// all. Before round 2 the same stale request played its own chords (MC7 either way). The breathing take of the
// wait tests above runs no practice engine, so no check, and no loop, can wait there: this one needs a take that
// plays a loop of its own.
test("the next take keeps its loop when a Start held at its progression's wait lets go of the piano during that take's room check", async ({ page }) => {
  test.setTimeout(60000);
  await bootWithToasts(page);
  await openExercise(page, "s2-solfege-chords");
  await watchPiano(page, 3);
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => typeof window.__releasePiano), { timeout: 15000 }).toBe("function");
  await page.evaluate(() => {
    window.__stopped = true;
    window.__released = null;
    // Let go 200 ms into the next take's check, from the page: its timer falls before the check's end
    const off = window.VTNoiseGuard.bleed.on((status) => {
      if (status !== "checking") return;
      off();
      setTimeout(() => {
        window.__released = window.VTNoiseGuard.bleed.status;
        window.__releasePiano();
      }, 200);
    });
  });
  await openExercise(page, "s4-lip-trills");
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.__released), { message: "control: let go during the lip trills' check", timeout: 15000 }).toBe("checking");
  // Over, whatever it concluded: on a slow page too few frames reach it and it ends unsure, and the loop plays in
  // turns (WebKit with 4 workers on 4 CPUs; Chromium at CPU x16), which is still the lip trills' own loop
  await roomHeard(page);
  await settleAWhile(page);
  const after = await pianoScore(page);
  expect({ loop: after.loop, live: after.live, exercise: after.exercise, played: after.played }, `the lip trills play their own loop, once\n${await roomState(page)}`).toEqual({
    loop: true, live: true, exercise: "s4-lip-trills", played: ["chords " + (await page.evaluate(() => window.VTApp.getState().selectedProg))]
  });
  await page.locator("#btn-practice-stop").click();
});

test("a Start replaced by a new Start of the same exercise asks for nothing once the session lets go", async ({ page }) => {
  test.setTimeout(60000);
  await bootWithToasts(page);
  await openExercise(page, "s2-solfege-chords");
  await watchPiano(page, 1);
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => typeof window.__releasePiano), { timeout: 15000 }).toBe("function");
  await page.evaluate(() => {
    window.__stopped = true;
    window.VTApp.stopPractice(true); // Retry, or Stop and Start again on the same exercise
  });
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__played.length), { message: "the new take plays its chords" }).toBe(1);
  await page.evaluate(() => window.__releasePiano());
  await settleAWhile(page);
  const after = await pianoScore(page);
  expect({ played: after.played.length, loop: after.loop, live: after.live }, "the old Start neither replays nor replaces them").toEqual({ played: 1, loop: true, live: true });
  await page.locator("#btn-practice-stop").click();
});

/**
 * "After the Stop" begins with the Stop itself: a capture listener marks it as the click arrives. The test used to
 * mark it a step before Playwright's click, which waits for the button first; on WebKit under load that took 1.7 s
 * (main's run 49475868475 on 15ca726e, mobile-safari), and the take's own loop, waiting for the room's check (docs/75),
 * started inside the gap, 0.4 s before the Stop, and was counted as played after it. Chromium with the click held
 * back 2 s: the same result, 3 of 3, the loop asked for with the room clear, and nothing sounding after the Stop.
 */
async function markStopAtItsClick(page) {
  await page.evaluate(() => document.addEventListener("click", (e) => {
    if (e.target.closest?.("#btn-practice-stop")) window.__stopped = true;
  }, true));
}

/** Start the chord drill, and once the room was heard and its loop plays, change an option on a held session. */
async function optionWithLoopPlaying(page) {
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
  await roomHeard(page);
  await expect.poll(() => page.evaluate(() => !!window.VTPiano.loopActive), { message: "control: the take's loop plays" }).toBe(true);
  await watchPiano(page);
  await markStopAtItsClick(page);
  await page.evaluate(() => {
    window.__holdNext = "resume";
    window.VTApp.applyPianoOptionsHot("oneNote"); // its promise waits on the held session
  });
  await expect.poll(() => page.evaluate(() => typeof window.__releasePiano)).toBe("function");
  await page.locator("#btn-practice-stop").click();
}

/**
 * Start the chord drill and, from the page 100 ms into its room check, change an option on a held session and press
 * Stop: the take's loop is still waiting for the check, so the Stop has two requests to void, the loop's and the
 * option's. From the page, so that no wait of the runner can let the check end first.
 */
async function optionDuringRoomCheck(page) {
  await watchPiano(page);
  await page.evaluate(() => {
    Object.assign(window, { __stopAt: null, __releasePiano: null });
    const off = window.VTNoiseGuard.bleed.on((status) => {
      if (status !== "checking") return;
      off();
      setTimeout(async () => {
        window.__holdNext = "resume";
        window.VTApp.applyPianoOptionsHot("oneNote");
        for (let i = 0; i < 100 && typeof window.__releasePiano !== "function"; i++) await new Promise((r) => setTimeout(r, 5));
        window.__stopAt = typeof window.__releasePiano === "function" ? window.VTNoiseGuard.bleed.status : "never held";
        window.__stopped = true;
        document.getElementById("btn-practice-stop").click();
      }, 100);
    });
  });
  // after-stop-ok: the Stop above is set to fire later, inside the take this Start opens
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.__stopAt), { message: "control: Stop with the room being checked and the option held", timeout: 15000 }).toBe("checking");
}

for (const [when, changeThenStop] of [["with the loop playing", optionWithLoopPlaying], ["during the room's check", optionDuringRoomCheck]]) {
  test(`a piano option changed just before Stop, while the session was held, leaves the stopped page silent (${when})`, async ({ page }) => {
    test.setTimeout(60000);
    await bootWithToasts(page);
    await openExercise(page, "s2-solfege-chords");
    await changeThenStop(page);
    await page.evaluate(() => window.__releasePiano());
    await settleAWhile(page);
    const after = await pianoScore(page);
    expect({ played: after.played, chords: after.chords, loop: after.loop, voices: after.voices, live: after.live }, await roomState(page)).toEqual({
      played: [], chords: 0, loop: false, voices: 0, live: false
    });
    expect(await page.evaluate(() => window.__toasts.join(" | "))).not.toContain("Options applied");
  });
}

for (const [button, said] of [["#btn-ref-pitch", "Reference"], ["#btn-inhale-ticks", "inhale ticks"]]) {
  test(`${button} tapped on a held session and stopped before it sounded announces nothing`, async ({ page }) => {
    test.setTimeout(60000);
    await bootWithToasts(page);
    await openExercise(page, "s1-vocal-fry");
    await watchPiano(page);
    await page.evaluate(() => { window.__holdNext = "ensure"; });
    await page.evaluate((sel) => document.querySelector(sel).click(), button);
    await expect.poll(() => page.evaluate(() => typeof window.__releasePiano)).toBe("function");
    await page.evaluate(() => {
      window.__stopped = true;
      document.querySelector("#btn-stop-piano").click();
    });
    await page.evaluate(() => window.__releasePiano());
    await settleAWhile(page);
    expect(await page.evaluate(() => ({ played: window.__played, voices: window.VTPiano.playing.length }))).toEqual({ played: [], voices: 0 });
    const toasts = await page.evaluate(() => window.__toasts.join(" | "));
    expect(toasts, "the Stop's word is the last").toContain("Piano stopped");
    expect(toasts).not.toContain(said);
  });
}

// Review of QA round 10's fix (sibling hunt). Play once and Loop waited on a held session without the piano's
// Stop number, so they played after "Stop piano" (the reference and ticks buttons above did not).
for (const button of ["#btn-loop-prog", "#btn-play-prog"]) {
  test(`${button} tapped on a held session and stopped before it sounded plays nothing`, async ({ page }) => {
    test.setTimeout(60000);
    await bootWithToasts(page);
    await openExercise(page, "s2-solfege-chords");
    await watchPiano(page);
    await page.evaluate(() => { window.__holdNext = "ensure"; });
    await page.evaluate((sel) => document.querySelector(sel).click(), button);
    await expect.poll(() => page.evaluate(() => typeof window.__releasePiano)).toBe("function");
    await page.evaluate(() => {
      window.__stopped = true;
      document.querySelector("#btn-stop-piano").click();
    });
    await page.evaluate(() => window.__releasePiano());
    await settleAWhile(page);
    const after = await pianoScore(page);
    expect({ played: after.played, loop: after.loop, voices: after.voices }).toEqual({ played: [], loop: false, voices: 0 });
    const toasts = await page.evaluate(() => window.__toasts.join(" | "));
    expect(toasts, "the Stop's word is the last").toContain("Piano stopped");
    expect(toasts).not.toMatch(/Looping|Playing/);
  });
}

// A piano option changed during a take, with the session held, then "Stop piano": the option's restart used to
// play the loop again (Stop in its resume) or take the loop the piano dropped for silence and sound the fallback
// note (Stop in the progression's own wait), and to say "Options applied" after "Piano stopped".
for (const [where, holdIn] of [["its resume", "runner"], ["the progression's own wait", "progression"]]) {
  test(`a piano option changed on a held session, then Stop piano in ${where}, leaves the piano stopped`, async ({ page }) => {
    test.setTimeout(60000);
    await bootWithToasts(page);
    await openExercise(page, "s2-solfege-chords");
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
    await watchPiano(page);
    await page.evaluate((hold) => {
      const P = window.VTPiano;
      if (hold === "runner") window.__holdNext = "resume";
      else {
        const prog = P.playProgression;
        let armed = true;
        P.playProgression = (...a) => {
          if (armed) { armed = false; window.__holdNext = "ensure"; }
          return prog(...a);
        };
      }
      window.VTApp.applyPianoOptionsHot("sustain"); // its promise waits on the held session
    }, holdIn);
    // Held in the progression's own wait, the hold comes once the room was heard; held in the runner, at once
    if (holdIn !== "runner") await roomHeard(page);
    await expect.poll(() => page.evaluate(() => typeof window.__releasePiano)).toBe("function");
    await page.evaluate(() => {
      window.__stopped = true;
      document.querySelector("#btn-stop-piano").click();
    });
    await page.evaluate(() => window.__releasePiano());
    const ok = await page.evaluate(() => window.VTApp._hotApplyPromise);
    await settleAWhile(page);
    const after = await pianoScore(page);
    expect({ ok, played: after.played, loop: after.loop, voices: after.voices, live: after.live }).toEqual({
      ok: false, played: [], loop: false, voices: 0, live: true
    });
    expect(await page.evaluate(() => window.__toasts.join(" | "))).not.toContain("Options applied");
    await page.locator("#btn-practice-stop").click();
  });
}

// The option's restart replaced (Stop, Start) while its recovery waited: it read the next take's piano as its own
// sound, so it answered true and said "Options applied" over the next take.
test("a piano option changed, then a Start replaced while its recovery waited, says nothing on the next take", async ({ page }) => {
  test.setTimeout(60000);
  await bootWithToasts(page);
  await openExercise(page, "s2-solfege-chords");
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 }).toBe(true);
  await watchPiano(page);
  await page.evaluate(() => {
    const P = window.VTPiano;
    const prog = P.playProgression;
    let armed = true;
    P.playProgression = (...a) => prog(...a).then((r) => {
      if (r && armed) {
        // The loop is scheduled, then the context reads suspended until something resumes it, as a real one does:
        // the restart runs its recovery, held. A fake that said so to one read only was spent on a slow page, where
        // the check ends unsure and the frames of the loop in turns read the state first (soundsNow), so the
        // recovery saw a running context and never asked (WebKit with 4 workers on 4 CPUs; Chromium at CPU x16).
        armed = false;
        window.__holdNext = "resume";
        const ctx = P.ctx;
        let proto = ctx;
        while (proto && !Object.getOwnPropertyDescriptor(proto, "state")) proto = Object.getPrototypeOf(proto);
        const realState = Object.getOwnPropertyDescriptor(proto, "state").get;
        let suspended = true;
        const resume = P.resume;
        P.resume = (...b) => {
          suspended = false;
          return resume.apply(P, b);
        };
        Object.defineProperty(ctx, "state", { configurable: true, get: () => (suspended ? "suspended" : realState.call(ctx)) });
      }
      return r;
    });
    window.VTApp.applyPianoOptionsHot("sustain");
  });
  await roomHeard(page);
  await expect
    .poll(() => page.evaluate(() => typeof window.__releasePiano))
    .toBe("function")
    .catch(async (e) => {
      throw new Error(`the option's restart never reached its recovery's resume\n${await roomState(page)}\n${await takeState(page)}\n${e.message}`);
    });
  await page.locator("#btn-practice-stop").click();
  // Stop glides the page to the rating card; Start pressed in that glide was released off it, so the next take
  // never started (group 14's gate; docs/issues/nightly-flakes-2026-12.md section 26)
  await clickAtRest(page.locator("#btn-practice-start"));
  await expect
    .poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 15000 })
    .toBe(true)
    .catch(async (e) => {
      // PR #99's webkit run and group 14's gate: the replacing Start never went live, with no word of why
      throw new Error(`the replacing Start did not go live\n${await takeState(page)}\n${e.message}`);
    });
  await expect.poll(() => page.evaluate(() => !!window.VTPiano.loopActive), { timeout: 15000 }).toBe(true);
  await page.evaluate(() => { window.__stopped = true; });
  const ok = await page.evaluate(() => { const p = window.VTApp._hotApplyPromise; window.__releasePiano(); return p; });
  await settleAWhile(page);
  expect(ok, "the replaced take's option restart reports nothing").toBe(false);
  expect(await page.evaluate(() => window.__toasts.join(" | "))).not.toContain("Options applied");
  expect((await pianoScore(page)).loop, "control: the next take's own loop plays").toBe(true);
  await page.locator("#btn-practice-stop").click();
});

// A Start replaced by leaving its page (a Stop), answered late, stopped the piano: what the learner had asked for
// on the next page since (a Loop) was cut off, right after its "Looping" toast.
for (const waits of ["its permission prompt", "piano wait 1", "piano wait 3"]) {
  test(`a Loop on the next page keeps playing when a Start replaced at ${waits} lets go of the piano`, async ({ page }) => {
    test.setTimeout(60000);
    await bootWithToasts(page);
    await openExercise(page, "s2-solfege-chords");
    const nth = waits === "its permission prompt" ? 0 : Number(waits.slice(-1));
    if (!nth) {
      await page.evaluate(() => {
        const md = navigator.mediaDevices;
        const goodMic = md.getUserMedia.bind(md);
        window.__grants = [];
        const ask = (c) => new Promise((resolve, reject) => { window.__grants.push(() => goodMic(c).then(resolve, reject)); });
        md.getUserMedia = ask;
        if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = ask;
      });
    } else await watchPiano(page, nth);
    await page.locator("#btn-practice-start").click();
    if (!nth) await expect.poll(() => page.evaluate(() => window.__grants.length), { timeout: 15000 }).toBe(1);
    else await expect.poll(() => page.evaluate(() => typeof window.__releasePiano), { timeout: 15000 }).toBe("function");
    await openExercise(page, "s4-lip-trills"); // leaving runs Stop
    if (!nth) await watchPiano(page);
    await page.evaluate(() => { window.__stopped = true; document.querySelector("#btn-loop-prog").click(); });
    await expect.poll(() => page.evaluate(() => !!window.VTPiano.loopActive), { timeout: 15000 }).toBe(true);
    await page.evaluate(() => (window.__grants ? window.__grants[0]() : window.__releasePiano()));
    await settleAWhile(page);
    await page.waitForTimeout(1500); // the late Start has answered and given up
    const after = await pianoScore(page);
    expect({ loop: after.loop, live: after.live }, "the loop the learner asked for on the new page still runs").toEqual({ loop: true, live: false });
    expect(after.voices).toBeGreaterThan(0);
  });
}

test("Stop while the permission prompt is up cancels that Start; the microphone granted later is released", async ({ page }) => {
  test.setTimeout(60000);
  await bootWithToasts(page);
  await openExercise(page, "v1-diction");
  await page.evaluate(() => {
    const md = navigator.mediaDevices;
    const goodMic = md.getUserMedia.bind(md);
    window.__grants = [];
    window.__tracks = [];
    const askAndWait = (constraints) =>
      new Promise((resolve, reject) => {
        window.__grants.push(() => goodMic(constraints).then((s) => {
          window.__tracks.push(...s.getTracks());
          resolve(s);
        }, reject));
      });
    md.getUserMedia = askAndWait;
    if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = askAndWait;
  });
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.__grants.length)).toBe(1);
  expect(await page.evaluate(() => window.VTApp.getState().practice.starting)).toBe(true);
  // Leaving the take (Back, another exercise, the next step) runs this Stop.
  await page.evaluate(() => window.VTApp.stopPractice(true));
  expect(await page.evaluate(() => window.VTApp.getState().practice.starting), "Stop cancels the pending Start").toBe(false);
  // Whatever the engine says or draws after the late grant is a take nobody started.
  await page.evaluate(() => {
    const p = window.VTApp.getState().practice;
    const said = p.onStatus;
    const drew = p.onFrame;
    window.__afterStop = { statuses: [], frames: 0 };
    p.onStatus = function (s, ...rest) {
      window.__afterStop.statuses.push(s);
      return said?.call(this, s, ...rest);
    };
    p.onFrame = function (...args) {
      window.__afterStop.frames++;
      return drew?.apply(this, args);
    };
  });
  await page.evaluate(() => window.__grants[0]());
  await expect.poll(() => page.evaluate(() => window.__tracks.length)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__tracks.every((t) => t.readyState === "ended")), {
    message: "the microphone granted after Stop is released"
  }).toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 250))));
  const heard = await page.evaluate(() => window.__afterStop);
  expect(heard.statuses, "nothing says it is listening").not.toContain("listening");
  expect(heard.frames, "no frame reaches the drill").toBe(0);
  const after = await page.evaluate(() => ({
    running: window.VTApp.getState().practice.running,
    stream: !!window.VTApp.getState().practice.stream,
    live: window.VTApp.getState().practiceLive
  }));
  expect(after).toEqual({ running: false, stream: false, live: false });
});

test("recording with a live practice reuses one stream and preserves the microphone", async ({ page }) => {
  test.setTimeout(60000);
  await startWithMic(page, "v1-diction");
  const before = await page.evaluate(() => window.__micRequests);
  // This standalone button is hidden during live Practice. Test the browser's
  // MediaRecorder against the real practice stream through the recorder API.
  const owned = await page.evaluate(async () => {
    // Playwright's Linux WebKit build does not expose MediaRecorder even though
    // Safari on iOS/macOS does. Use a deferred API-compatible encoder ONLY for
    // the ownership/last-chunk contract when native recording is unavailable.
    const nativeRecorder = typeof window.MediaRecorder === "function";
    if (!nativeRecorder) {
      window.MediaRecorder = class DeferredSafariRecorder {
        static isTypeSupported(type) { return type === "audio/mp4"; }
        constructor(stream, opts) {
          this.stream = stream;
          this.mimeType = opts?.mimeType || "audio/mp4";
          this.state = "inactive";
        }
        start() { this.state = "recording"; }
        stop() {
          this.state = "inactive";
          queueMicrotask(() => {
            this.ondataavailable?.({ data: new Blob(["AAC-TAIL"], { type: this.mimeType }) });
            this.onstop?.();
          });
        }
      };
    }
    const s = window.VTApp.getState();
    const rec = s.recorder;
    await rec.start({ stream: s.practice.stream });
    const live = s.practice.stream.getAudioTracks()[0].readyState === "live";
    const same = rec.stream === s.practice.stream;
    const requests = window.__micRequests;
    await new Promise((resolve) => setTimeout(resolve, 350));
    const recorded = await rec.stop();
    return {
      requests, same, live, nativeRecorder,
      resultType: recorded?.blob?.type || "",
      resultBytes: recorded?.blob?.size || 0,
      trackAfter: s.practice.stream.getAudioTracks()[0].readyState
    };
  });
  expect(owned.requests).toBe(before);
  expect(owned.same).toBe(true);
  expect(owned.live).toBe(true);
  expect(owned.resultBytes, "WebKit recorder must flush the final chunk").toBeGreaterThan(0);
  expect(owned.resultType).toMatch(/audio\/(webm|mp4)/);
  expect(owned.trackAfter).toBe("live");
  if (!owned.nativeRecorder) console.log("[WebKit] MediaRecorder not exposed; deferred MP4 encoder fixture used");
});

test("interrupted shared AudioContext stops stale scoring and offers microphone Retry", async ({ page }) => {
  test.setTimeout(60000);
  await startWithMic(page);
  await page.evaluate(async () => window.VTPiano.ctx.suspend());
  await expect(page.locator("#mic-blocked")).toBeVisible({ timeout: 7000 });
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practice.running)).toBe(false);
  await page.locator("#btn-mic-retry").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 10000 })
    .toBe(true);
  await expect.poll(() => page.evaluate(() => window.VTPiano.ctx?.state), { timeout: 10000 })
    .toBe("running");
  await expect(page.locator("#mic-blocked")).toBeHidden();
  const st = await page.evaluate(() => ({
    live: window.VTApp.getState().practiceLive,
    micLive: window.VTApp.getState().practice.stream?.getAudioTracks()[0]?.readyState,
    soundCtx: window.VTPiano.ctx.state
  }));
  expect(st).toEqual({ live: true, micLive: "live", soundCtx: "running" });
});

test("running-but-frozen audio clock rejects stale singing frames and requires a new gesture", async ({ page }) => {
  test.setTimeout(60000);
  await startWithMic(page);
  const initial = await page.evaluate(() => {
    const p = window.VTApp.getState().practice;
    return { clock: p.audioCtx.currentTime, state: p.audioCtx.state, holds: p.holds.length };
  });
  expect(initial.state).toBe("running");
  // Simulate the documented WebKit renderer stall: rAF and the last analyser
  // samples continue, the context claims running, but audio time cannot move.
  const frozen = await page.evaluate(() => {
    const ctx = window.VTApp.getState().practice.audioCtx;
    window.__frozenContext = ctx;
    const time = ctx.currentTime;
    Object.defineProperty(ctx, "currentTime", { configurable: true, get: () => time });
    return ctx.currentTime;
  });
  expect(frozen).toBeGreaterThanOrEqual(initial.clock);
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practice._audioClockStalled), {
    timeout: 4500
  }).toBe(true);
  const scoreTruth = () => page.evaluate(() => {
    const s = window.VTApp.getState();
    const game = s.pitchGame?.snapshot();
    return { lastVoiceAt: s.practice.lastVoiceAt, holdSec: s.practice.currentHoldSec,
      score: game?.score, cleared: game?.challengeCleared };
  });
  const atSuspicion = await scoreTruth();
  await page.waitForTimeout(230);
  expect(await scoreTruth(), "no score, hold or last-sample time advances on the frozen buffer")
    .toEqual(atSuspicion);
  await expect(page.locator("#mic-blocked")).toBeVisible({ timeout: 6000 });
  const stopped = await page.evaluate(() => {
    const s = window.VTApp.getState();
    return { live: s.practiceLive, running: s.practice.running, holds: s.practice.holds.length,
      paused: s.practice._analysisPaused, raf: s.practice.raf, ctxState: window.VTPiano.ctx.state };
  });
  expect(stopped).toMatchObject({ live: false, running: false, paused: false, raf: null, ctxState: "running" });
  expect(stopped.holds, "a frozen voiced buffer cannot invent a new hold").toBe(initial.holds);
  await page.locator("#btn-mic-retry").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 12000 })
    .toBe(true);
  await expect(page.locator("#mic-blocked")).toBeHidden();
  const replacement = await page.evaluate(async () => {
    const fresh = window.VTPiano.ctx;
    const before = fresh.currentTime;
    await new Promise((resolve) => setTimeout(resolve, 240));
    return { newContext: fresh !== window.__frozenContext, state: fresh.state,
      progress: fresh.currentTime - before,
      sameGraph: fresh === window.VTApp.getState().practice.audioCtx };
  });
  expect(replacement, "Retry must abandon the frozen graph and restart audio time")
    .toMatchObject({ newContext: true, state: "running", sameGraph: true });
  expect(replacement.progress, "new renderer must actually advance").toBeGreaterThan(0.05);
});

test("held pitch stays visible through a brief dropout but only fresh audio earns points", async ({ page }) => {
  test.setTimeout(60000);
  await startWithMic(page);
  const evidence = await page.evaluate(() => {
    const s = window.VTApp.getState();
    const p = s.practice;
    cancelAnimationFrame(p.raf); // Only the two deliberately modeled frame classes may enter.
    p.raf = null;
    const viz = s.pitchViz;
    const game = s.pitchGame;
    game.reset();
    // This exercise may begin with a listen-only overlay. Test the scoring
    // contract explicitly in an active score window, not in a held bar.
    viz.setDisplay({ game: true, gameHold: false, chordLanes: false, stats: "target" });
    const target = viz.targetFreq;
    const feed = () => {
      viz.lastIngestAt = performance.now() - 40;
      viz.pushFrame(target, target);
    };
    const silence = new Float32Array(2048);
    p.voiceFreq = target; // Last frame had a measured note.
    const noPitch = p._detectPitch(silence, p.audioCtx.sampleRate);
    p._rms(silence);
    for (let i = 0; i < 15; i++) feed();
    const afterSilence = game.snapshot();
    const heldDisplay = viz.voiceFreq;
    const tone = new Float32Array(2048);
    for (let i = 0; i < tone.length; i++) tone[i] = Math.sin(2 * Math.PI * target * i / p.audioCtx.sampleRate) * 0.3;
    const measured = p._detectPitch(tone, p.audioCtx.sampleRate);
    p._rms(tone);
    for (let i = 0; i < 15; i++) feed();
    return { noPitch, target, measured, heldDisplay,
      silenceScore: afterSilence.score, silenceCleared: afterSilence.challengeCleared,
      freshScore: game.snapshot().score };
  });
  expect(evidence.noPitch, "silence has no valid detector estimate").toBeNull();
  expect(evidence.heldDisplay, "a brief dropout retains a readable pitch marker").toBe(evidence.target);
  expect(evidence.silenceScore, "15 stale displayed notes must earn no points").toBe(0);
  expect(evidence.silenceCleared).toBe(0);
  expect(evidence.measured, "new pitched audio remains measurable").toBeGreaterThan(evidence.target * 0.98);
  expect(evidence.measured).toBeLessThan(evidence.target * 1.02);
  expect(evidence.freshScore, "15 real measured notes must earn points").toBeGreaterThan(0);
});

for (const viewport of [{ width: 360, height: 740 }, { width: 844, height: 390 }]) {
  test(`recovery control is not occluded at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize(viewport);
    await startWithMic(page);
    // Force exactly the UI state for a sound-only output interruption. The
    // functional shared-context interruption is tested independently above.
    await page.evaluate(() => { document.getElementById("sound-blocked").hidden = false; });
    await expect(page.locator("#sound-blocked")).toBeVisible({ timeout: 7000 });
    const hit = await centerHitsSelf(page, "#btn-sound-resume");
    expect(hit.ok, `Recovery overlaps ${JSON.stringify(hit.top)} at ${viewport.width}×${viewport.height}`)
      .toBe(true);
  });
}

/**
 * What the up "sound paused" banner covers, and whether its button is on screen.
 * With `until`, it looks again on each animation frame until the banner covers
 * no control (a number: that many frames at most) or its top has reached
 * `until.top` (`{ frames, top }`), and says in `frame` which frame it last
 * looked in (0: at once).
 */
function bannerView(until) {
  const look = () => {
    const banner = document.getElementById("sound-blocked");
    const b = banner.getBoundingClientRect();
    const covered = [...document.querySelectorAll("button, input, select, textarea, label, a[href], [role='button']")]
      .filter((c) => !banner.contains(c))
      .map((c) => ({ id: c.id || String(c.className).slice(0, 30) || c.tagName, r: c.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .map(({ id, r }) => ({ id, w: Math.min(b.right, r.right) - Math.max(b.left, r.left), h: Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top) }))
      .filter((o) => o.w > 0.5 && o.h > 0.5)
      .map((o) => o.id);
    const btn = document.getElementById("btn-sound-resume").getBoundingClientRect();
    return { covered, top: b.top, inView: btn.top >= 0 && btn.bottom <= innerHeight && btn.left >= 0 && btn.right <= innerWidth,
      said: banner.textContent.replace(/\s+/g, " ").trim() };
  };
  if (!until) return look();
  const { frames: maxFrames, top } = typeof until === "number" ? { frames: until } : until;
  const reached = (view) => (top === undefined ? !view.covered.length : view.top >= top);
  return new Promise((done) => {
    let frame = 0;
    // A page that stops drawing answers with what it shows (and says so), not with the test's timeout
    setTimeout(() => done({ ...look(), frame, stalled: true }), 10000);
    const again = () => {
      const view = look();
      if (reached(view) || frame >= maxFrames) return done({ ...view, frame });
      frame++;
      requestAnimationFrame(again);
    };
    again();
  });
}

/**
 * What the banner covers in the task that shows it, read before the page draws again. The show places it at once
 * (SB1); a rail that changes as it comes up (the room's note gives way to it, docs/75) places it again a frame
 * later through the rail watch, and a test of the show must not pass on that placement, as holdSoundBanner keeps
 * the other triggers from placing it.
 */
async function watchBannerShow(page) {
  await page.evaluate(`(() => {
    const view = ${bannerView.toString()};
    const el = document.getElementById("sound-blocked");
    window.__atShow = null;
    new MutationObserver(() => { if (!el.hidden && !window.__atShow) window.__atShow = view(); }).observe(el, { attributes: true, attributeFilter: ["hidden"] });
  })()`);
}

async function raiseSoundBanner(page) {
  await page.evaluate(() => {
    Object.defineProperty(window.VTPiano.ctx, "state", { get: () => "interrupted", configurable: true });
    window.VTPiano.onStateChange("interrupted");
  });
  await expect(page.locator("#sound-blocked")).toBeVisible({ timeout: 7000 });
}

/**
 * Keep the banner where it was put: every other path that shows it again
 * (Start's own check 2 s after its click, the 1.2 s check after any piano
 * state change) also places it again, and a test of one trigger must not
 * pass on another's placement.
 */
async function holdSoundBanner(page) {
  await page.evaluate(() => { window.VTPiano.onStateChange = () => {}; });
  await page.waitForTimeout(1300); // a check scheduled before this has run
}

// QA round 5 (PNO-02): centred on the stage, the banner hid the octave
// buttons, the range box and the piano toggle at 320 px, and Stop on a phone
// turned sideways. Raised the way a real interruption raises it.
for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }, { width: 390, height: 844 }]) {
  test(`the sound-paused banner covers no control at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize(viewport);
    await startWithMic(page);
    await watchBannerShow(page);
    await raiseSoundBanner(page);
    const atShow = await page.evaluate(() => window.__atShow);
    expect(atShow?.covered, "as it shows, the banner covers no control").toEqual([]);
    const out = await page.evaluate(bannerView);
    expect(out.covered, "every control stays free; Stop above all").toEqual([]);
    expect(out.inView, "Restore sound is on screen").toBe(true);
    expect(out.said, "the banner still holds the whole sentence").toContain("Audio was interrupted");
    // What a screen reader is given: the whole sentence, once, and not the short line drawn for the eye
    const aria = await page.locator("#sound-blocked").ariaSnapshot();
    expect(aria, aria).toContain("Audio was interrupted");
    expect(aria, aria).not.toContain("Sound paused");
    const hit = await centerHitsSelf(page, "#btn-sound-resume");
    expect(hit.ok, `Restore sound is under ${JSON.stringify(hit.top)}`).toBe(true);
  });
}

// SB6. The first version of this case hid the status corner and counted on the
// banner sitting in the band above the selects, so that the selects came up
// under it. That held for main in CI, but not for main run in another
// container, and not with PR #21's stage: there the banner sits below the selects,
// they moved away from it, and the case passed with the rail watch removed.
// Where the page rests after Start also varied from run to run. The geometry
// is now pinned (the stage's top just under the sticky chrome, and no scroll
// for the rest of the case), and the change is built from it: the status
// corner above the selects grows or shrinks, as a status line that wraps or
// empties does, until the selects' middle is on the banner's middle, wherever
// the banner sits (above the selects on main's stage, below them on #21's).
// The case checks that premise before it judges.
test("the sound-paused banner moves off the controls a rail brings up under it", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 568 });
  await startWithMic(page);
  // Any scroll Start began has ended (the page holds still for 300 ms).
  await expect.poll(() => page.evaluate(() => new Promise((done) => {
    const y = scrollY;
    setTimeout(() => done(scrollY === y), 300);
  })), { timeout: 5000 }).toBe(true);
  const pinned = await page.evaluate(() => {
    // Chromium answers a taller rail here with scroll anchoring (the page
    // scrolls by exactly the growth), and the scroll listener (SB7) then moves
    // the banner. Safari before 27 has no scroll anchoring, and anchoring
    // never answers a change below its anchor: there the rail watch alone
    // moves the banner, so this case turns anchoring off and judges that.
    document.documentElement.style.overflowAnchor = "none";
    const css = getComputedStyle(document.documentElement);
    const chrome = (parseFloat(css.getPropertyValue("--header-h")) || 0) + (parseFloat(css.getPropertyValue("--ex-chrome-h")) || 0);
    const stage = document.getElementById("highway-stage");
    scrollTo({ top: Math.round(stage.getBoundingClientRect().top + scrollY - chrome), behavior: "instant" });
    return scrollY;
  });
  await raiseSoundBanner(page);
  await holdSoundBanner(page);
  expect((await page.evaluate(bannerView)).covered).toEqual([]);
  const change = await page.evaluate(() => {
    const box = (id) => document.getElementById(id).getBoundingClientRect();
    const banner = box("sound-blocked");
    const sel = box("sel-progression");
    const corner = document.querySelector("#hud-top-rail .hud-tl");
    const d = Math.round(banner.top + banner.height / 2 - (sel.top + sel.height / 2));
    const h = corner.getBoundingClientRect().height;
    Object.assign(corner.style, { overflow: "hidden", minHeight: "0", height: `${Math.max(0, h + d)}px` });
    // Read before the next frame: the banner has not been moved yet.
    const now = box("sel-progression");
    const still = box("sound-blocked");
    return { d, sel: [Math.round(sel.top), Math.round(now.top)], banner: [Math.round(still.top), Math.round(still.bottom)],
      under: now.top < still.bottom && now.bottom > still.top };
  });
  expect(change.under, `the corner's change put the selects under the banner as it stood (${JSON.stringify(change)})`).toBe(true);
  // The rail watch answers in frames, not seconds: the frame that lays the
  // taller rail out notes it (ResizeObserver) and asks for the next one, which
  // places the banner; looked at in a frame's callbacks, it is free by the
  // third. A 2 s poll judged the CI machine instead: in run 44863358369 the
  // WebKit page took up to 304 ms to answer one look, the banner moved 1.1 to
  // 1.4 s after the change, and the poll had stopped looking at 1.4 s (it gives
  // up before a wait that would end past its timeout). A wider window would
  // also let a slower path place the banner for the rail watch.
  const moved = await page.evaluate(bannerView, 12);
  expect(moved.covered, `the banner left the controls (looked at in frame ${moved.frame}${moved.stalled ? ", the page stopped drawing" : ""})`).toEqual([]);
  expect(moved.frame, "within four frames of the rail's change (three by the event loop's order, one spare)").toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => scrollY), "no scroll moved the banner: only the rail's change did").toBe(pinned);
});

test("the sound-paused banner never sits under the sticky header when the stage has scrolled under it", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 568 });
  await startWithMic(page);
  // An open piano panel unsticks the stage on a small phone; scrolling back
  // up takes the stage's top under the sticky header and exercise bar.
  const box = await page.locator("#btn-toggle-piano").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator("#piano-block")).toHaveClass(/is-open.*is-settled|is-settled.*is-open/);
  await expect(page.locator(".game-stage")).toHaveClass(/piano-unstick/);
  const chrome = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    return (parseFloat(root.getPropertyValue("--header-h")) || 0) + (parseFloat(root.getPropertyValue("--ex-chrome-h")) || 0);
  });
  await page.evaluate((c) => {
    const s = document.getElementById("highway-stage").getBoundingClientRect();
    window.scrollBy({ top: s.top - (c - 40), behavior: "instant" });
  }, chrome);
  await expect.poll(() => page.evaluate(() => document.getElementById("highway-stage").getBoundingClientRect().top),
    { message: "the stage's top is under the sticky chrome" }).toBeLessThan(chrome - 20);
  await raiseSoundBanner(page);
  const out = await page.evaluate(bannerView);
  expect(out.top, `the banner starts below the chrome (${chrome}px)`).toBeGreaterThanOrEqual(chrome - 0.5);
  // With the panel open no band of a 320 px stage holds even the one-line
  // form: it covers what it must, never Stop.
  expect(out.covered, `covers ${out.covered}`).not.toContain("btn-practice-stop");
  expect(out.covered.length, `the place that covers least: one control and its label, not ${out.covered}`).toBeLessThanOrEqual(2);
  expect(out.inView).toBe(true);
  const hit = await centerHitsSelf(page, "#btn-sound-resume");
  expect(hit.ok, `Restore sound is under ${JSON.stringify(hit.top)}`).toBe(true);
  // Scrolling further moves the stage under the chrome; the banner follows. The scroll is the
  // banner's distance from the chrome and 20 px more, so a banner left where it was put goes
  // 20 px under the chrome. (A fixed 60 px left it, placed low on the stage, clear without moving.)
  await holdSoundBanner(page);
  const scroll = Math.ceil(out.top - chrome + 20);
  const moved = await page.evaluate((by) => {
    const y = window.scrollY;
    window.scrollBy({ top: by, behavior: "instant" });
    return window.scrollY - y;
  }, scroll);
  expect(moved, "control: the page scrolled the whole way").toBe(scroll);
  // The scroll answers in frames, not seconds, as the rail's change above: the
  // frame that draws it sends the scroll event, whose handler asks for an
  // animation frame callback, which places the banner; looked at in a frame's
  // callbacks, it is clear by the second. A 2 s poll judged the runner instead:
  // in run 50011051703 a starved WebKit drew no frame for over a second after
  // the scroll, so neither the event nor the placing ran before the poll gave up
  // (ledger section 20).
  const followed = await page.evaluate(bannerView, { frames: 12, top: chrome - 0.5 });
  expect(followed.top, `the banner followed the stage below the chrome (looked at in frame ${followed.frame}${followed.stalled ? ", the page stopped drawing" : ""})`)
    .toBeGreaterThanOrEqual(chrome - 0.5);
  expect(followed.frame, "within four frames of the scroll (two by the event loop's order, two spare)").toBeLessThanOrEqual(4);
  const after = await page.evaluate(bannerView);
  expect(after.covered, `covers ${after.covered}`).not.toContain("btn-practice-stop");
  expect(after.inView, "Restore sound is still on screen").toBe(true);
});
