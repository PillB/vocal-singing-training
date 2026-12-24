/**
 * Shared Playwright helpers for max-effort / red-team suites.
 */
const { execSync } = require("child_process");
const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/**
 * Alert the human when mic permission may need a manual click.
 * Plays a system beep, waits `waitMs` (default 5s), beeps again.
 * Env: MIC_HELP_WAIT_MS=5000 · MIC_HELP=0 to skip · REAL_MIC=1 forces help cue
 */
async function alertMicHelp(reason = "microphone permission", waitMs) {
  if (process.env.MIC_HELP === "0" || process.env.MIC_HELP === "false") return;
  const ms = Number(
    waitMs != null ? waitMs : process.env.MIC_HELP_WAIT_MS || 5000
  );
  const play = (sound) => {
    try {
      execSync(
        `afplay ${sound} 2>/dev/null || osascript -e 'beep 2' 2>/dev/null || printf '\\a'`,
        { stdio: "ignore", timeout: 4000 }
      );
    } catch {
      try {
        process.stdout.write("\x07\x07\x07");
      } catch {
        /* ignore */
      }
    }
  };
  console.log(`\n🔔 MIC HELP: ${reason} — allow mic in the browser if prompted (${ms}ms)…\n`);
  play("/System/Library/Sounds/Glass.aiff");
  await new Promise((r) => setTimeout(r, Math.max(0, ms)));
  play("/System/Library/Sounds/Ping.aiff");
  console.log("🔔 MIC HELP: wait done\n");
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: 'es'|'en', tourDone?: boolean, mic?: 'silent'|'tone'|'deny'|'real', clearBilling?: boolean, micHelp?: boolean, automated?: boolean }} [opts]
 *   `automated: false` leaves out the end-to-end mark (vt_e2e), for a spec that checks what js/analytics.js
 *   sends: the client rightly sends nothing from a tab so marked. The modals that mark keeps away can then open.
 */
async function boot(page, opts = {}) {
  const lang = opts.lang || "es";
  const tourDone = opts.tourDone !== false;
  const mic = opts.mic || "silent";
  const clearBilling = opts.clearBilling !== false;
  const automated = opts.automated !== false;
  const headed =
    process.env.HEADED === "1" ||
    process.env.HEADED === "true" ||
    process.argv.includes("--headed");
  const wantRealMic = mic === "real" || process.env.REAL_MIC === "1";
  // Headed runs: always cue the human (beep + 5s) so they can click Allow on mic.
  // Skip with MIC_HELP=0. Force with MIC_HELP=1 even headless.
  const wantHelp =
    opts.micHelp === true ||
    process.env.MIC_HELP === "1" ||
    (headed && process.env.MIC_HELP !== "0" && process.env.MIC_HELP !== "false");

  if (wantHelp) {
    await alertMicHelp("Chrome may ask for microphone — click Allow if prompted");
  }

  await page.context().grantPermissions(["microphone"]).catch(async () => {
    if (wantHelp) {
      await alertMicHelp("mic still blocked — please Allow microphone, then tests continue");
    }
  });

  await page.addInitScript(
    ({ lang, tourDone, mic, clearBilling, automated }) => {
      try {
        if (tourDone) localStorage.setItem("vt_tour_v1", "1");
        else localStorage.removeItem("vt_tour_v1");
        localStorage.setItem("vt_lang", lang);
        if (automated) sessionStorage.setItem("vt_e2e", "1");
        if (clearBilling) localStorage.removeItem("vt_billing_v1");
      } catch {
        /* ignore */
      }

      if (mic === "deny") {
        if (navigator.mediaDevices) {
          const deny = async () => {
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          };
          navigator.mediaDevices.getUserMedia = deny;
          if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = deny;
        }
        return;
      }

      // Real mic (browser prompt) — do not mock getUserMedia
      if (mic === "real") return;

      const AC = window.AudioContext || window.webkitAudioContext;
      if (!navigator.mediaDevices || !AC) return;
      const syntheticMic = async () => {
        // WebKit can dispatch getUserMedia through the prototype; intercept both
        // and share the same Web Audio context as the production audio graph.
        const ctx = window.VTPiano?.ctx || window.VTSharedAudioCtx || new AC();
        window.VTSharedAudioCtx = ctx;
        const dest = ctx.createMediaStreamDestination();
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        g.gain.value = mic === "tone" ? 0.02 : 0.00001;
        osc.frequency.value = mic === "tone" ? 220 : 440;
        osc.connect(g);
        g.connect(dest);
        osc.start();
        return dest.stream;
      };
      navigator.mediaDevices.getUserMedia = syntheticMic;
      if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = syntheticMic;
    },
    { lang, tourDone, mic: wantRealMic ? "real" : mic, clearBilling, automated }
  );

  await page.goto(BASE + "/?t=" + Date.now(), { waitUntil: "domcontentloaded" });
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} exerciseId
 */
async function openExercise(page, exerciseId) {
  const ok = await page.evaluate(async (id) => {
    if (window.VTApp?.openExercise) {
      await window.VTApp.openExercise(id);
      return true;
    }
    const all = [
      ...(window.VT_EXERCISES?.vocal || []),
      ...(window.VT_EXERCISES?.singing || [])
    ];
    const found = all.find((e) => e.id === id);
    if (!found) return false;
    const tab = document.querySelector(`.tab[data-tab="${found.track}"]`);
    tab?.click();
    const chip = document.querySelector('.tier-chip[data-tier="all"]');
    chip?.click();
    await new Promise((r) => setTimeout(r, 50));
    for (const c of document.querySelectorAll("#exercise-list .card-ex")) {
      if (c.dataset.num === String(found.number)) {
        c.click();
        return true;
      }
    }
    return false;
  }, exerciseId);
  if (!ok) throw new Error("openExercise failed: " + exerciseId);
  await page.waitForSelector("#view-exercise.active", { timeout: 8000 });
  // Wait until Start has real layout (not 0×0) — critical after format/fullscreen
  // reflow. The 12-week plan is the one exercise with no Start. This used to be
  // swallowed with .catch(() => {}), so a test carried on against a Start that
  // never got a layout and failed later somewhere unrelated, or not at all.
  await page.waitForFunction(
    () => {
      const st = window.VTApp?.getState?.();
      if (st?.exercise && window.VTApp.getProfile?.(st.exercise)?.mode === "weekPlan") return true;
      const b = document.getElementById("btn-practice-start");
      if (!b) return false;
      const r = b.getBoundingClientRect();
      return r.width >= 8 && r.height >= 8;
    },
    null,
    { timeout: 10000 }
  );
  await page.evaluate(() => {
    window.VTApp?.syncHeaderHeightVar?.();
    window.VTApp?.fitHighwayToViewport?.();
  });
  await page.waitForTimeout(50);
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function startPractice(page) {
  await page.locator("#btn-practice-start").click();
  await page.waitForFunction(
    () => {
      const st = document.querySelector("#practice-status")?.textContent || "";
      return /vivo|live|listening|escuch/i.test(st) || !document.querySelector("#btn-practice-stop")?.hidden;
    },
    null,
    { timeout: 12000 }
  );
}

/**
 * @param {import('@playwright/test').Page} page
 */
async function stopPractice(page) {
  const stop = page.locator("#btn-practice-stop");
  if (await stop.isVisible().catch(() => false)) {
    await stop.click();
  }
}

/**
 * Resolve once `locator` and the page have held still for `reads` reads in a row, 20 ms apart.
 * Read from Node, not with requestAnimationFrame: a spec that installs Playwright's clock holds
 * the page's frames and timers, and CSS transitions run on without them.
 *
 * While an animation runs, a read counts only if the renderer drew a frame since the read before
 * (the page's animation clock moved on): a renderer that draws nothing holds a settling control
 * where it started, and three equal reads of that said "still". The helper then scrolled for the
 * start and Playwright scrolled again before the press (nightly 51075678598, mutation (stage):
 * [356] where 200 was meant; on a loaded machine 59 of 60 runs of the twin in
 * tests/click-at-rest.spec.js). A read with no new frame neither counts nor starts the count again.
 * @param {import('@playwright/test').Locator} locator
 */
async function holdsStill(locator, { reads = 3, timeout = 5000 } = {}) {
  const where = () => locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const running = document.getAnimations().some((a) => a.playState === "running");
    return {
      at: [r.left, r.top, r.width, r.height, window.scrollX, window.scrollY].map((v) => Math.round(v)).join(","),
      clock: running ? document.timeline.currentTime : null
    };
  });
  const end = Date.now() + timeout;
  let last = await where();
  for (let same = 0; same < reads;) {
    if (Date.now() > end) throw new Error(`${locator} kept moving, or the page drew no frame, for ${timeout} ms (last at ${last.at})`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const now = await where();
    const drawn = now.clock === null || last.clock === null || now.clock > last.clock;
    if (now.at !== last.at) same = 0;
    else if (drawn) same++;
    last = now;
  }
}

/**
 * Click the way a learner taps: they scroll until the control is on screen, the page stops,
 * then they press.
 *
 * `locator.click()` does it the other way round. It waits for the control to hold still, scrolls
 * it into view and reads the point to press at once, and the page's `html { scroll-behavior:
 * smooth }` (css/styles.css) turns that scroll into a glide of some 400 ms. So the press is sent
 * while the page moves: on macOS WebKit the glide carried the goal-picker button off the pointer
 * between mousedown and mouseup and the click went elsewhere (night 47357818592). And how far it
 * scrolls depends on how many attempts the control's own settling cost: Playwright's retries
 * align it to the end, the centre or the start in turn, so the page came to rest after Start at
 * 27, 226 or 425 px from run to run (night 46492016361, docs/issues/nightly-flakes-2026-12.md).
 *
 * Here: wait for the control to hold still, scroll it on screen the least amount (scroll-padding
 * keeps it clear of the sticky header), at once, as a finger does; then click. A glide can also
 * stall: on WebKit the page's own glide to the rating card held one place for some 55 ms, three
 * still reads, and went on (practice-hidden-time.spec.js after a fast-forward; docs/issues/
 * nightly-flakes-2026-12.md, section 14). So once the page reads still, any glide still in flight is
 * stopped where the page is, the place a learner sees and taps. Any scroll Playwright
 * still makes before the press (a covered point, a retry) is instant; the page's own scrolling is
 * smooth again from the press on, so what the page does in reply is what a learner sees.
 * @param {import('@playwright/test').Locator} locator
 * @param {Parameters<import('@playwright/test').Locator['click']>[0]} [options]
 */
async function clickAtRest(locator, options = {}) {
  await holdsStill(locator);
  await locator.evaluate((el) => {
    // A scroll to where the page is ends a smooth scroll in flight (CSSOM View: a scroll first aborts the
    // box's smooth scroll), on Chromium and WebKit alike; on a page at rest it moves nothing.
    window.scrollTo({ left: window.scrollX, top: window.scrollY, behavior: "instant" });
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  });
  await locator.page().evaluate(() => {
    const root = document.documentElement;
    const was = [root.style.getPropertyValue("scroll-behavior"), root.style.getPropertyPriority("scroll-behavior")];
    root.style.setProperty("scroll-behavior", "auto", "important");
    const restore = () => {
      removeEventListener("pointerdown", restore, true);
      if (was[0]) root.style.setProperty("scroll-behavior", was[0], was[1]);
      else root.style.removeProperty("scroll-behavior");
      delete window.__vtClickAtRestDone;
    };
    addEventListener("pointerdown", restore, true);
    window.__vtClickAtRestDone = restore;
  });
  try {
    await locator.click(options);
  } finally {
    // A click that never pressed (it threw, or the page went away) must not leave the page without smooth scrolling
    await locator.page().evaluate(() => window.__vtClickAtRestDone?.()).catch(() => {});
  }
}

/** A class lesson's step as drawn: the step pill marked current (-1: none) and the cue's words ("" while unwritten). */
function drawnStep(panel) {
  return panel.evaluate((p) => {
    const cur = p.querySelector('[data-cls-stage][aria-current="step"]');
    const cue = p.querySelector("[data-cls-cue]");
    return { stage: cur ? Number(cur.dataset.clsStage) : -1, cue: cue ? cue.textContent.trim() : "" };
  });
}

/** Poll the drawn step every 50 ms on Node's clock (never the page's frames) until `ok`; throw naming `what` if never. */
async function untilDrawn(panel, ok, what, timeout) {
  const end = Date.now() + timeout;
  let s = await drawnStep(panel);
  while (!ok(s)) {
    if (Date.now() > end) throw new Error(`${what} within ${timeout} ms (step ${s.stage + 1} current, cue "${s.cue}")`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    s = await drawnStep(panel);
  }
  return s;
}

/**
 * Tap a class lesson's "Next step →" the way a learner does: once the step on screen has its words; then wait
 * until the step it opens has its words in turn. Returns that step's index (0 to 3).
 *
 * A step change empties the cue line (class-kit.js goStage) and the mode writes it on its next paint, up to some
 * 100 ms later. With the buttons under the cue, the words pushed Next 20 to 40 px down, and a press sent in that
 * gap was released on the cue line and lost (group 13's gate, docs/issues/nightly-flakes-2026-12.md section 25).
 * The buttons now sit above the lines that change. A person reads the step before tapping again, so this waits
 * for the words; it does not wait for Next to stop moving. A Next that moves between press and release is the
 * defect: it fails here, with where Next was at the press and at the release. A move before the press is not
 * judged here: Playwright aims at Next where it is when it presses, and the page's strip still moves it at some
 * sizes (section 25, still open). One press, never retried.
 *
 * @param {import('@playwright/test').Locator} panel the lesson's panel (the mode's hud, e.g. ".mode-chordHold")
 */
async function nextStep(panel, { timeout = 10000 } = {}) {
  // A Page has no .page(): it would read the document, not the lesson (the panel holds the pills and the cue)
  if (typeof panel?.page !== "function") throw new TypeError('nextStep takes the lesson panel\'s locator, e.g. page.locator("#mode-hud")');
  const next = panel.locator("[data-cls-next]");
  const from = (await untilDrawn(panel, (s) => s.stage >= 0 && s.cue !== "", "the step on screen was not drawn", timeout)).stage;
  // On screen at once, as a finger scrolls before it taps: Playwright's own scroll would glide (css: smooth)
  await next.evaluate((el) => {
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    // Where Next is in the page (a scroll of the page is not a move): before the press (reported only), at it, at
    // the release
    const at = () => { const r = el.getBoundingClientRect(); return `${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)}`; };
    const seen = (window.__vtNextPress = { before: at(), down: null, up: null, upOnNext: null });
    const down = () => { seen.down = at(); };
    const up = (e) => {
      Object.assign(seen, { up: at(), upOnNext: el.contains(e.target) });
      removeEventListener("pointerdown", down, true);
      removeEventListener("pointerup", up, true);
    };
    addEventListener("pointerdown", down, true);
    addEventListener("pointerup", up, true);
  });
  // next-click-ok: the press this helper exists to make, once the step's words are there
  await next.click();
  const p = await panel.page().evaluate(() => window.__vtNextPress);
  if (!(p.down && p.down === p.up && p.upOnNext)) {
    throw new Error(`Next moved under the press in step ${from + 1}: at ${p.down} at the press, ${p.up} at the release${p.upOnNext ? "" : ", released off Next"} (${p.before} before it)`);
  }
  return (await untilDrawn(panel, (s) => s.stage !== from && s.cue !== "", `Next pressed in step ${from + 1} opened no drawn step`, timeout)).stage;
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} sel
 */
async function centerHitsSelf(page, sel) {
  return page.evaluate((selector) => {
    const el = document.querySelector(selector);
    if (!el) return { ok: false, reason: "missing" };
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return { ok: false, reason: "zero-size" };
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const ok = !!(top && (top === el || el.contains(top)));
    return {
      ok,
      top: top && { id: top.id, tag: top.tagName, cls: String(top.className).slice(0, 40) }
    };
  }, sel);
}

module.exports = {
  BASE,
  boot,
  openExercise,
  startPractice,
  stopPractice,
  centerHitsSelf,
  holdsStill,
  clickAtRest,
  nextStep,
  alertMicHelp
};
