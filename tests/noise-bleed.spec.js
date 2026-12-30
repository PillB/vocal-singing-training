/**
 * The app's own piano must not earn pitch credit in an accompaniment loop.
 *
 * The app asks the browser for no echo cancellation (js/practice-engine.js),
 * so with the phone's or the laptop's speaker on, the loop's piano reaches
 * the microphone, and the pitch it reads there is the note the loop asks for.
 * In the cockpit's chord loop (s2, s13) that note was "landed": a learner who
 * sang nothing had the piano sing for them, and the count went to the saved
 * rating (critic gap 5: 62 % of notes mis-scored at equal level in a probe).
 *
 * The microphone here is the app's own piano, tapped from its master bus and
 * turned down to −50 dBFS while a note sounds (20 dB under a −30 dBFS voice:
 * the audit's −20 dB bleed case), plus
 * a synthetic voice (12 harmonics at 1/n, −30 dBFS RMS) that follows the
 * app's own target, or a semitone off it, or is silent. The level of the
 * bleed is checked in the page, not assumed.
 *
 * Correct: with the piano at −20 dB and nobody singing, at most 2 % of the
 * frames add in-tune time that counts, and no note is landed or saved; a
 * voice a semitone off earns at most 5 %; a voice on the note still lands
 * notes. With no bleed (wired earphones) the loop plays as before and an
 * on-pitch voice scores in it. Wrong (main before this change): the silent
 * learner's piano fills the hold and lands most notes.
 *
 * Measured by wrapping the live mode's onFrame and reading its hold gate
 * (`state.gate`, the one whose locks are counted), and by the saved metric.
 */
const { test, expect } = require("@playwright/test");
const { clickAtRest } = require("./helpers/e2e");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

/** The loop's sustained one-note level on the piano's master bus, measured on main at 2026-12-07: −13.3 dBFS RMS. */
const PIANO_MASTER_DBFS = -13.3;
const VOICE_DBFS = -30;
const BLEED_DBFS = VOICE_DBFS - 20;
/** A frame or two of the learner's turn between the check's verdict and its snapshot (the check sings 1.7 s). */
const VERDICT_SLACK_MS = 100;

/**
 * A microphone of the app's own piano at `bleedDb` dBFS (null: no bleed, as
 * with wired earphones), plus a voice following the app's target `cents` off
 * it while window.__mic.singing is true. The learner keeps the moment of
 * silence the check asks for, unless `throughCheck`: then the voice goes on
 * through it, as a learner who did not read the note would.
 */
function fakeMic({ bleedDb, cents, sing, throughCheck = false }) {
  const gainFor = (db, ref) => (db == null ? 0 : Math.pow(10, (db - ref) / 20));
  const bleedGain = gainFor(bleedDb, PIANO_MASTER_DBFS);
  return [
    ({ bleedGain, cents, sing, voiceDb, throughCheck }) => {
      const M = (window.__mic = { rms: [], singing: sing, cents, statuses: [] });
      const harmonics = 12;
      // Twelve harmonics at 1/n, unnormalised: RMS = sqrt(sum(1/n^2) / 2)
      let sum = 0;
      for (let n = 1; n <= harmonics; n++) sum += 1 / (n * n);
      const voiceGain = Math.pow(10, voiceDb / 20) / Math.sqrt(sum / 2);
      // What the take holds as the check gives its verdict: nothing of the seconds before it may count
      const held = (status) => {
        const mode = window.VTApp.getState().modeInstance;
        const viz = window.VTGetPitchViz();
        return {
          status,
          why: window.VTNoiseGuard.bleed.result?.why || "",
          acc: mode.state.gate ? mode.state.gate.acc : null,
          landed: mode.state.landed ?? null,
          voicedMs: viz ? Math.round(viz.voicedMs || 0) : null
        };
      };
      let sawCheck = false;
      const atVerdict = (status) => {
        if (status === "checking") sawCheck = true;
        else if (sawCheck && !M.atVerdict) M.atVerdict = held(status);
      };
      const build = () => {
        window.VTNoiseGuard?.bleed?.on?.(atVerdict);
        const ctx = window.VTPiano?.ctx || window.VTSharedAudioCtx || new AudioContext();
        window.VTSharedAudioCtx = ctx;
        const dest = ctx.createMediaStreamDestination();
        const bleed = ctx.createGain();
        bleed.gain.value = bleedGain;
        bleed.connect(dest);
        const tap = () => {
          try {
            if (window.VTPiano?.master && window.VTPiano.master.context === ctx) window.VTPiano.master.connect(bleed);
          } catch {
            /* the piano's graph is rebuilt; the next tap finds it */
          }
        };
        tap();
        M.tapTimer = setInterval(tap, 100);
        const real = new Float32Array(harmonics + 1);
        const imag = new Float32Array(harmonics + 1);
        for (let n = 1; n <= harmonics; n++) imag[n] = 1 / n;
        const osc = ctx.createOscillator();
        osc.setPeriodicWave(ctx.createPeriodicWave(real, imag, { disableNormalization: true }));
        osc.frequency.value = 220;
        const voice = ctx.createGain();
        voice.gain.value = 0;
        osc.connect(voice).connect(dest);
        osc.start();
        M.follow = setInterval(() => {
          const t = window.VTApp?.getState?.()?.practice?.targetFreq || 220;
          osc.frequency.setTargetAtTime(t * Math.pow(2, M.cents / 1200), ctx.currentTime, 0.01);
          const status = window.VTNoiseGuard?.bleed?.status || "none";
          if (M.statuses[M.statuses.length - 1] !== status) M.statuses.push(status);
          const quiet = status === "checking" && !throughCheck;
          voice.gain.setTargetAtTime(M.singing && !quiet ? voiceGain : 0, ctx.currentTime, 0.01);
        }, 20);
        // What reaches the microphone, for the calibration check
        const an = ctx.createAnalyser();
        an.fftSize = 2048;
        bleed.connect(an);
        const buf = new Float32Array(2048);
        M.meter = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let e = 0;
          for (const v of buf) e += v * v;
          M.rms.push(10 * Math.log10(e / buf.length + 1e-20));
        }, 50);
        return dest.stream;
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const stream = build();
        window.__micOn = true;
        return stream;
      };
    },
    { bleedGain, cents, sing, voiceDb: VOICE_DBFS, throughCheck }
  ];
}

/** Count every frame the live mode sees, and those that add to its counted hold. */
async function watchCredit(page) {
  await page.waitForFunction(() => !!window.__micOn && !!window.VTApp.getState().modeInstance?.state?.gate, null, { timeout: 15000 });
  await page.evaluate(() => {
    const m = window.VTApp.getState().modeInstance;
    const w = (window.__credit = { frames: 0, credit: 0, mode: m });
    const orig = m.onFrame.bind(m);
    m.onFrame = (frame) => {
      const g = m.state.gate;
      const before = g ? { acc: g.acc, done: g.done } : null;
      orig(frame);
      const after = m.state.gate;
      w.frames += 1;
      if (before && after === g && (after.acc > before.acc || (after.done && !before.done))) w.credit += 1;
    };
  });
}

async function runLoop(page, ex, scenario, seconds) {
  const [fn, arg] = fakeMic(scenario);
  await page.addInitScript(fn, arg);
  await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise);
  await page.evaluate((id) => window.VTApp.openExercise(id), ex);
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  // 3 s a note: the shortest hold the loop offers, so more notes fit the run
  await page.evaluate(() => {
    const sel = document.getElementById("sustain-sec");
    sel.value = "3";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.locator("#btn-practice-start").click();
  await watchCredit(page);
  await page.waitForTimeout(seconds * 1000);
  const live = await page.evaluate(() => {
    const st = window.VTApp.getState().modeInstance.state;
    const pianoDb = window.__mic.rms.filter((v) => v > -80).sort((a, b) => a - b);
    const note = document.getElementById("bleed-note");
    return {
      guard: window.VTNoiseGuard?.bleed?.status,
      reason: window.VTNoiseGuard?.bleed?.reason,
      statuses: window.__mic.statuses,
      turns: !!window.VTPiano?.turns,
      loop: !!window.VTPiano?.loopActive,
      note: note && !note.hidden ? note.dataset.kind : "",
      noteText: note && !note.hidden ? document.getElementById("bleed-text").textContent : "",
      frames: window.__credit.frames,
      credit: window.__credit.credit,
      landed: st.landed,
      atVerdict: window.__mic.atVerdict || null,
      seen: st.seen,
      passes: st.passes,
      bleedMedianDb: pianoDb.length ? pianoDb[Math.floor(pianoDb.length * 0.75)] : null,
      // The pitch picture's own reading: the voiced time it rests on (a picture estimate is saved from 1 s), and
      // the points it drew with a voice
      viz: (() => {
        const v = window.VTGetPitchViz?.();
        if (!v) return null;
        const shown = !!window.VTApp.getProfile(window.VTApp.getState().exercise)?.showPitch;
        return { shown, voicedMs: Math.round(v.voicedMs || 0), points: (v.history || []).filter((h) => h && h.voiceMidi != null).length };
      })()
    };
  });
  await page.locator("#btn-practice-stop").click();
  // After Stop: what the form will save, the count the mode ended on (a note
  // can land between the reading above and the press), and the holds logged
  // to the learner's hold history (s2's form has no longest-hold field)
  const saved = await page.evaluate(() => {
    const f = document.querySelector('#metrics-form [name="reps"]') || document.querySelector('#metrics-form [name="progressions"]');
    return {
      value: f ? Number(f.value) || 0 : 0,
      landed: window.VTApp.getState().modeInstance?.state?.landed ?? null,
      holds: window.VTStorage.getHoldLogs().length
    };
  });
  return { ...live, saved, share: live.frames ? live.credit / live.frames : 0 };
}

/**
 * The pitch picture (the highway, its game and the estimate saved from it once 1 s is voiced) reads nothing of the
 * piano either: at most 2 % of the run voiced, as for the mode's credit. Wrong (Codex on #111): the frames handed
 * to the picture had no pitch, but the picture then asked the engine for its own reading, the piano's, and drew and
 * counted it (7.7 s of 16 on s2, 5.9 s on s13; NGU15, NGU16).
 */
function pictureSilent(r, seconds) {
  expect(r.viz?.shown, `control: the exercise has the pitch picture ${JSON.stringify(r.viz)}`).toBe(true);
  expect(r.viz.voicedMs, `the picture's voiced time with nobody singing: ${JSON.stringify(r.viz)}`).toBeLessThanOrEqual(0.02 * seconds * 1000);
}

test.describe("the app's piano in the microphone earns no pitch credit in a loop", () => {
  test.describe.configure({ timeout: 90000 });

  test("s2: the piano at −20 dB with nobody singing earns credit on at most 2 % of frames and lands no note", async ({ page }) => {
    const r = await runLoop(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false }, 16);
    // The stimulus is what it says: the loop's piano at the mic, while it sounds, near −50 dBFS
    expect(r.bleedMedianDb, `the piano's level at the microphone: ${JSON.stringify(r)}`).toBeGreaterThan(BLEED_DBFS - 4);
    expect(r.bleedMedianDb).toBeLessThan(BLEED_DBFS + 4);
    expect(r.frames, "frames the mode saw").toBeGreaterThan(300);
    expect(r.share, `share of frames that added counted in-tune time: ${JSON.stringify(r)}`).toBeLessThanOrEqual(0.02);
    expect(r.landed, `notes landed with nobody singing: ${JSON.stringify(r)}`).toBe(0);
    expect(r.saved.value, "a landed-notes count saved for a silent learner").toBe(0);
    expect(r.saved.holds, "a hold logged for a silent learner").toBe(0);
    pictureSilent(r, 16);
    // The check heard the piano, the loop plays in turns, and the learner is told so
    expect(r.statuses, "the check ran").toContain("checking");
    expect(r.guard).toBe("bleed");
    expect(r.turns && r.loop, "the loop plays in turns").toBe(true);
    expect(r.note).toBe("bleed");
    expect(r.noteText).toMatch(/turnos/);
  });

  test("s13 (arpeggio stones): the piano at −20 dB with nobody singing earns credit on at most 2 % of frames", async ({ page }) => {
    const r = await runLoop(page, "s13-arpeggio-match", { bleedDb: BLEED_DBFS, cents: 0, sing: false }, 16);
    expect(r.frames, "frames the mode saw").toBeGreaterThan(300);
    expect(r.share, `share of frames that added counted in-tune time: ${JSON.stringify(r)}`).toBeLessThanOrEqual(0.02);
    pictureSilent(r, 16);
  });

  test("s2: a voice a semitone off, over the piano at −20 dB, earns credit on at most 5 % of frames", async ({ page }) => {
    const r = await runLoop(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 100, sing: true }, 16);
    expect(r.frames, "frames the mode saw").toBeGreaterThan(300);
    expect(r.share, `share of frames that added counted in-tune time: ${JSON.stringify(r)}`).toBeLessThanOrEqual(0.05);
    expect(r.landed, `notes landed a semitone off: ${JSON.stringify(r)}`).toBe(0);
  });

  // In turns a 3 s chord is followed by 3 s for the learner, and a landed
  // note stops counting after its 1 s hold: at most about 1 s in 6 adds time
  test("s2: a voice on the note, over the piano at −20 dB, lands notes in its turns", async ({ page }) => {
    const r = await runLoop(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: true }, 24);
    expect(r.guard, `the check: ${JSON.stringify(r)}`).toBe("bleed");
    expect(r.landed, `notes landed on pitch: ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(2);
    expect(r.share, `share of frames that added counted in-tune time: ${JSON.stringify(r)}`).toBeGreaterThan(0.05);
    expect(r.saved.value, "the landed notes are saved").toBe(r.saved.landed);
    // The voice here never stops, so the engine logs one hold across the
    // piano's notes too: with no check passed it is not the learner's alone
    expect(r.saved.holds, `a hold the piano sounded into went to the hold history: ${JSON.stringify(r.saved)}`).toBe(0);
    // Positive twin of pictureSilent: the learner's own turns still read on the picture
    expect(r.viz?.voicedMs, `the picture's voiced time for a voice on the note: ${JSON.stringify(r.viz)}`).toBeGreaterThan(3000);
  });

  // With no turns a 3 s chord counts its 1 s hold and stops once landed: about
  // 1 s in 3 adds time, 0.30 at most (0.299 on one run), so half that is the
  // bound, still seven times the silent learner's 2 %
  test("s2 with wired earphones (no bleed): the check passes and a voice on the note lands notes in the loop as before", async ({ page }) => {
    const r = await runLoop(page, "s2-solfege-chords", { bleedDb: null, cents: 0, sing: true }, 14);
    expect(r.guard, `the check: ${JSON.stringify(r)}`).toBe("clear");
    expect(r.turns, "a loop with no bleed plays along with the learner").toBe(false);
    expect(r.note, "nothing to say once the check passed").toBe("");
    expect(r.landed, `notes landed on pitch: ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(2);
    expect(r.share, `share of frames that added counted in-tune time: ${JSON.stringify(r)}`).toBeGreaterThan(0.15);
    // The control for the hold above: the same unbroken voice, no piano in the microphone
    expect(r.saved.holds, `the voice's hold goes to the hold history: ${JSON.stringify(r.saved)}`).toBeGreaterThanOrEqual(1);
  });

  // The take is live through the check (Start goes live at once), so the
  // seconds a learner sings before the verdict must count for nothing: the
  // mode's hold, its landed notes and the pitch picture's voiced time (which
  // a picture estimate is saved from) hold none of them as the check ends.
  // Wrong (the merge train's question on the fix): the check's frames
  // reaching the mode and the picture while no loop plays yet (NGU17): the
  // picture then held 1613 ms at the verdict, against 0 here. The mode has
  // no target before the loop's first chord, so its hold stays 0 either way;
  // the picture is the measure that turns red.
  test("s2: a learner who sings through the check leaves it unsure, earns nothing before the verdict; the loop plays in turns and the voice still lands", async ({ page }) => {
    const r = await runLoop(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: true, throughCheck: true }, 22);
    expect(r.guard, `the check: ${JSON.stringify(r)}`).toBe("unchecked");
    expect(r.reason).toBe("unsure");
    expect(r.atVerdict?.why, `control: the check heard the voice, from its first frames ${JSON.stringify(r.atVerdict)}`).toBe("voice");
    expect(
      { acc: r.atVerdict.acc || 0, landed: r.atVerdict.landed || 0, voiced: r.atVerdict.voicedMs <= VERDICT_SLACK_MS },
      `what the take held as the check ended: ${JSON.stringify(r.atVerdict)}`
    ).toEqual({ acc: 0, landed: 0, voiced: true });
    expect(r.turns, "an unsure check plays in turns").toBe(true);
    expect(r.note).toBe("unsure");
    expect(r.landed, `notes landed on pitch: ${JSON.stringify(r)}`).toBeGreaterThanOrEqual(1);
  });
});

/** Open `ex` with the fake microphone. */
async function openWith(page, ex, scenario) {
  const [fn, arg] = fakeMic(scenario);
  await page.addInitScript(fn, arg);
  await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise);
  await page.evaluate((id) => window.VTApp.openExercise(id), ex);
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
}

/** Open `ex` with the fake microphone and press Start; the page, once the loop plays (after the room's check). */
async function startWith(page, ex, scenario) {
  await openWith(page, ex, scenario);
  // When Start was pressed: the app checks the sound 2 s after it (audio-recovery.js)
  await page.evaluate(() => document.getElementById("btn-practice-start").addEventListener("click", () => (window.__startAt = performance.now()), { capture: true, once: true }));
  await page.locator("#btn-practice-start").click();
  await page.waitForFunction(() => !!window.__micOn && !!window.VTPiano?.loopActive, null, { timeout: 15000 });
}

test.describe("the room on screen: the check's note, the setup guide, the iPhone question", () => {
  test.describe.configure({ timeout: 60000 });

  test("the note says the loop is in turns, ✕ keeps only whose turn it is, and Prepara tu espacio opens the guide", async ({ page }) => {
    await startWith(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false });
    const note = page.locator("#bleed-note");
    await expect(note).toBeVisible();
    await expect(note).toHaveAttribute("data-kind", "bleed");
    // Both words come up as the turns go by
    const turn = page.locator("#bleed-turn");
    await expect(turn).toHaveText("Escucha", { timeout: 8000 });
    await expect(turn).toHaveText("Tu turno", { timeout: 8000 });
    // Folded from the start; "?" opens it, ✕ folds it again
    await expect(note).toHaveClass(/is-compact/);
    await page.locator("#btn-bleed-more").click();
    await expect(page.locator("#bleed-text")).toBeVisible();
    await page.locator("#btn-bleed-close").click();
    await expect(note).toHaveClass(/is-compact/);
    await expect(page.locator("#bleed-text")).toBeHidden();
    await expect(turn).toBeVisible();
    // Folded, it keeps clear of the chord and mode menus (wrong: over "Acordes", first aesthetic pass)
    const menus = await page.evaluate(() => {
      const n = document.getElementById("bleed-note").getBoundingClientRect();
      return ["sel-progression", "sel-play-mode"].map((id) => {
        const r = document.getElementById(id).getBoundingClientRect();
        return { id, shown: r.width > 0, clear: n.top >= r.bottom || n.bottom <= r.top || n.left >= r.right || n.right <= r.left };
      });
    });
    expect(menus.every((m) => m.shown), `control: both menus are on the stage ${JSON.stringify(menus)}`).toBe(true);
    expect(menus.every((m) => m.clear), `the folded note over a menu ${JSON.stringify(menus)}`).toBe(true);
    // "?" brings the explanation back, with the way to the guide
    await page.locator("#btn-bleed-more").click();
    await expect(note).not.toHaveClass(/is-compact/);
    await expect(page.locator("#bleed-text")).toBeVisible();
    await page.locator("#btn-bleed-setup").click();
    const guide = page.locator("#space-guide");
    await expect(guide).toHaveAttribute("open", "");
    // Unfolded with "Pasos y consejos" around it, on screen, its title focused
    await expect(guide.locator("li").first()).toBeVisible();
    await expect(guide.locator("summary")).toBeInViewport();
    await expect(guide.locator("summary")).toBeFocused();
    await expect(guide.locator("li")).toHaveCount(5);
    await expect(guide).toContainText("15–20 cm");
    await expect(guide).toContainText("a la mitad o menos");
    await expect(guide).toContainText("No cantes por encima del ruido");
  });

  // Wrong (the live app, 2026-12-25): the open card stood over the clock, the steps and the picture of a first take until ✕
  test("on a phone the first take in turns keeps its clock in view: a chip with whose turn it is, and what turns are is said once", async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 839 });
    await page.addInitScript(() => {
      sessionStorage.setItem("vt_debug", "1");
      window.__said = [];
      document.addEventListener("DOMContentLoaded", () => {
        const t = document.getElementById("toast");
        new MutationObserver(() => t.textContent && window.__said.push(t.textContent)).observe(t, { childList: true });
      });
    });
    await startWith(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false });
    await expect(page.locator("#bleed-turn")).toHaveText("Tu turno", { timeout: 8000 });
    await expect(page.locator("#bleed-text")).toBeHidden();
    const at = await page.evaluate(() => {
      const [n, clock] = ["bleed-note", "timer-display"].map((id) => document.getElementById(id).getBoundingClientRect());
      return { height: n.height, clock: clock.height, clear: n.top >= clock.bottom || n.bottom <= clock.top || n.left >= clock.right || n.right <= clock.left };
    });
    expect(at.clock, "control: the clock is on the stage").toBeGreaterThan(0);
    expect(at.clear, `the note over the clock ${JSON.stringify(at)}`).toBe(true);
    expect(at.height, "a chip, not a card").toBeLessThan(80);
    await page.waitForTimeout(4000);
    const said = await page.evaluate(() => window.__said);
    expect(said.filter((t) => /Por turnos/.test(t)), JSON.stringify(said)).toHaveLength(1);
  });

  test("Comprobar de nuevo checks the room again: earphones plugged in, the loop plays along", async ({ page }) => {
    await startWith(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false });
    await expect(page.locator("#bleed-note")).toHaveAttribute("data-kind", "bleed");
    // Wired earphones: the microphone no longer hears the piano
    await page.evaluate(() => {
      window.VTPiano.master.disconnect();
      window.__mic.tapTimer && clearInterval(window.__mic.tapTimer);
    });
    await page.locator("#btn-bleed-more").click();
    await page.locator("#btn-bleed-retry").click();
    await page.waitForFunction(() => window.VTNoiseGuard.bleed.status === "clear" && window.VTPiano.loopActive, null, { timeout: 15000 });
    expect(await page.evaluate(() => window.VTPiano.turns)).toBe(false);
    await expect(page.locator("#bleed-note")).toBeHidden();
  });

  /** Open s2 with no piano in the microphone, every progression it is asked for recorded with the guard's status then. */
  async function openRecordingPlays(page) {
    await openWith(page, "s2-solfege-chords", { bleedDb: null, cents: 0, sing: false });
    await page.evaluate(() => {
      const P = window.VTPiano;
      const play = P.playProgression.bind(P);
      window.__played = [];
      P.playProgression = (id, o) => {
        window.__played.push({ oneNote: !!o?.oneNote, loop: !!o?.loop, during: window.VTNoiseGuard.bleed.status });
        return play(id, o);
      };
      // And when ▶ and the mode menu were used, so a test can show it acted during the check
      window.__asked = [];
      const note = (e) => window.__asked.push({ id: e.target.id, during: window.VTNoiseGuard.bleed.status });
      document.addEventListener("click", (e) => e.target.id === "btn-play-prog" && note(e), true);
      document.addEventListener("change", (e) => e.target.id === "sel-play-mode" && note(e), true);
    });
  }

  /**
   * Press `#id` 200 ms into the room's check, from the page. A press sent by the test after it saw the check begin
   * landed after the check's 1.7 s on a busy machine (2 runs in 12 with the full suite running beside it); the page's
   * own timer falls before the check's end, which was set earlier for a later time. The button must be shown.
   */
  async function pressInCheck(page, id, value = null) {
    await expect(page.locator("#" + id), `control: ${id} is there to press`).toBeVisible();
    await page.evaluate(
      ({ id, value }) => {
        window.__pressed = null;
        const off = window.VTNoiseGuard.bleed.on((status) => {
          if (status !== "checking") return;
          off();
          setTimeout(() => {
            window.__pressed = window.VTNoiseGuard.bleed.status;
            const el = document.getElementById(id);
            // A select is chosen, as a learner's pick does: its value, then its change
            if (value === null) return el.click();
            el.value = value;
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }, 200);
        });
      },
      { id, value }
    );
  }

  /** The room's status the press of pressInCheck met. */
  async function pressedDuring(page) {
    await page.waitForFunction(() => window.__pressed !== null, null, { timeout: 10000 });
    return page.evaluate(() => window.__pressed);
  }

  // Start goes live at once, as it did before the check (the score-integrity
  // thread's report on #108: a take that went live only after the check's
  // 2 s failed 42 tests that time a take from Start). The check runs inside
  // the live take, its frames taken out, and the loop follows it. Wrong: the
  // take still starting while the room is heard (NGU11).
  test("Start goes live at Start: the room is checked inside the live take, and the loop follows it", async ({ page }) => {
    await openRecordingPlays(page);
    await page.locator("#btn-practice-start").click();
    await page.waitForFunction(() => window.VTNoiseGuard.bleed.status === "checking", null, { timeout: 10000 });
    const during = await page.evaluate(() => {
      const s = window.VTApp.getState();
      return { live: !!s.practiceLive, starting: !!s.practiceStarting, clock: !!s.timer.running, loop: !!window.VTPiano.loopActive, status: window.VTNoiseGuard.bleed.status };
    });
    expect(during, "the take is live, its clock running, while the room is checked; the loop waits").toEqual({ live: true, starting: false, clock: true, loop: false, status: "checking" });
    await page.waitForFunction(() => window.VTPiano.loopActive, null, { timeout: 10000 });
    expect(await page.evaluate(() => window.VTNoiseGuard.bleed.status), "control: no piano in the microphone, so the check passed").toBe("clear");
  });

  // An option changed during the check is hot-applied in the live take: its
  // loop waits for the check too, it is applied once that loop sounds, and
  // the Start's own loop yields to it, as a newer loop replaces an older one
  // at once when there is no check. Wrong: the Start's loop, in the mode
  // chosen before the check, plays first (NGU19); the change settles, and
  // says "applied", over the check (NGU20); its loop starts over the check's
  // note, where the room is being heard (NGU12).
  test("a play mode chosen during the check is the loop's mode", async ({ page }) => {
    await openRecordingPlays(page);
    const before = await page.locator("#sel-play-mode").inputValue();
    const other = before === "chords" ? "oneNote" : "chords";
    await pressInCheck(page, "sel-play-mode", other);
    await page.locator("#btn-practice-start").click();
    await pressedDuring(page);
    // The change is applied once its loop sounds, after the check (NGU20: applied at once, over the check)
    const settled = await page.evaluate(async () => {
      const ok = await window.VTApp._hotApplyPromise;
      return { ok, loop: !!window.VTPiano.loopActive, status: window.VTNoiseGuard.bleed.status };
    });
    expect(settled, "the hot-apply settles with its loop playing, the check over").toEqual({ ok: true, loop: true, status: "clear" });
    const played = await page.evaluate(() => window.__played.filter((p) => p.loop));
    expect(await page.evaluate(() => window.__asked), "control: the mode was changed during the check").toEqual([{ id: "sel-play-mode", during: "checking" }]);
    expect(played.length, `one loop: the Start's yields to the change (NGU19): ${JSON.stringify(played)}`).toBe(1);
    expect(played[0].oneNote, `the loop plays ${other}`).toBe(other === "oneNote");
    expect(played.filter((p) => p.during === "checking"), `no loop starts over the check's note: ${JSON.stringify(played)}`).toEqual([]);
  });

  // Asked by the merge train (safari-mobile-recovery's "a piano option changed, then a Start replaced…" on WebKit):
  // an option waits for the room only while its check runs, the first 1.7 s of a take, so no loop sounds over the
  // note the room is judged on (above, NGU12 and NGU20). Later in the take it sounds at once, as on main, with no new
  // check. Wrong: every option change checks the room again, and the learner waits 1.7 s for each (NGU22).
  test("an option changed after the check sounds at once, with no new check", async ({ page }) => {
    await openRecordingPlays(page);
    await page.locator("#btn-practice-start").click();
    await page.waitForFunction(() => window.VTPiano.loopActive && window.VTNoiseGuard.bleed.status === "clear", null, { timeout: 10000 });
    const r = await page.evaluate(async () => {
      const seen = [];
      const off = window.VTNoiseGuard.bleed.on((status) => seen.push(status));
      const before = window.__played.length;
      const sel = document.getElementById("sel-play-mode");
      const t0 = performance.now();
      sel.value = sel.value === "chords" ? "oneNote" : "chords";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      const ok = await window.VTApp._hotApplyPromise;
      off();
      return { ok, ms: Math.round(performance.now() - t0), loops: window.__played.slice(before).filter((p) => p.loop).length, seen };
    });
    expect(r.ok, `control: the option was applied ${JSON.stringify(r)}`).toBe(true);
    expect(r.loops, "its loop played").toBe(1);
    expect(r.seen, "no new check").toEqual([]);
    // 14 to 73 ms on main for the same change (30 runs); a check takes 1.7 s
    expect(r.ms, "applied within a beat").toBeLessThan(800);
  });

  // The take is live through the check, so the piano can be stopped while
  // the check's note sounds. Stop piano is the learner's last word: no loop
  // follows the check (NGU21), and a note cut short is not judged, or the
  // room, heard with no piano in it, would pass as clear (NG34).
  test("Stop piano during the check: no loop follows it, and the cut check is not judged", async ({ page }) => {
    await openWith(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false });
    await page.locator("#btn-toggle-piano").click();
    await pressInCheck(page, "btn-stop-piano");
    await page.locator("#btn-practice-start").click();
    expect(await pressedDuring(page), "control: Stop piano came during the check").toBe("checking");
    await page.waitForFunction(() => window.VTNoiseGuard.bleed.status !== "checking", null, { timeout: 10000 });
    // A loop would have started within a frame of the verdict; give it a moment it never needs
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => ({
      live: !!window.VTApp.getState().practiceLive,
      loop: !!window.VTPiano.loopActive,
      status: window.VTNoiseGuard.bleed.status,
      reason: window.VTNoiseGuard.bleed.reason
    }));
    expect(after, "the take goes on, silent; the room is still unknown").toEqual({ live: true, loop: false, status: "unchecked", reason: "stopped" });
  });

  // ▶ (one pass) pressed during the check: its silence would cut the check's
  // note and its chord be heard as the room, so it plays once the check is
  // over. Wrong: it plays at once, over the check (NGU13).
  test("a pass asked for during the check plays once the room was heard", async ({ page }) => {
    await openRecordingPlays(page);
    // The full piano panel, where ▶ is
    await page.locator("#btn-toggle-piano").click();
    await pressInCheck(page, "btn-play-prog");
    await page.locator("#btn-practice-start").click();
    await pressedDuring(page);
    await page.waitForFunction(() => window.VTNoiseGuard.bleed.status !== "checking" && window.__played.some((p) => !p.loop), null, { timeout: 10000 });
    const r = await page.evaluate(() => ({ played: window.__played, status: window.VTNoiseGuard.bleed.status, asked: window.__asked }));
    expect(r.asked, "control: ▶ was pressed during the check").toEqual([{ id: "btn-play-prog", during: "checking" }]);
    expect(r.status, `control: the check ended with a verdict ${JSON.stringify(r)}`).toBe("clear");
    expect(r.played.filter((p) => p.during === "checking"), `nothing plays over the check's note: ${JSON.stringify(r.played)}`).toEqual([]);
  });

  test("the guide's piano lines show only where a piano plays", async ({ page }) => {
    await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.VTApp?.openExercise);
    await page.evaluate(() => window.VTApp.openExercise("s2-solfege-chords"));
    const guide = page.locator("#space-guide");
    // Folded inside "Pasos y consejos", which the exercise opens folded
    await expect(guide).toBeHidden();
    await page.locator("#btn-toggle-guide").click();
    await expect(guide).toBeVisible();
    await expect(guide).not.toHaveAttribute("open", "");
    await guide.locator("summary").click();
    await expect(guide.locator("li:visible")).toHaveCount(5);
    await page.evaluate(() => window.VTApp.openExercise("v1-diction"));
    await page.locator("#btn-toggle-guide").click();
    await expect(guide).toBeVisible();
    await guide.evaluate((d) => (d.open = true));
    await expect(guide.locator("li:visible")).toHaveCount(3);
    await expect(guide.locator('[data-i18n="noise.setupVolume"]')).toBeHidden();
  });
});

test.describe("iPhone: can you hear the piano?", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" });
  test.describe.configure({ timeout: 60000 });

  // Asked once the room was heard: the take is live from Start and the check
  // runs inside it, so a question asked at Start would cover the note that
  // asks for silence, and invite an answer over the check's note. Wrong: the
  // question up while the room is heard (NGU14).
  test("asked once a visit when the piano and the microphone start, after the room was heard; 'No lo oigo' says what to do, never louder", async ({ page }) => {
    await openWith(page, "s2-solfege-chords", { bleedDb: null, cents: 0, sing: false });
    await page.locator("#btn-practice-start").click();
    await page.waitForFunction(() => window.VTNoiseGuard.bleed.status === "checking", null, { timeout: 10000 });
    const during = await page.evaluate(() => {
      const note = document.getElementById("bleed-note");
      return { live: !!window.VTApp.getState().practiceLive, note: note.hidden ? "" : note.dataset.kind, asked: !document.getElementById("ios-hear").hidden };
    });
    expect(during, "while the room is heard: its note asks for silence, the question waits").toEqual({ live: true, note: "checking", asked: false });
    await page.waitForFunction(() => !!window.VTPiano?.loopActive, null, { timeout: 15000 });
    const card = page.locator("#ios-hear");
    await expect(card).toBeVisible();
    await expect(page.locator("#ios-hear-text")).toHaveText("¿Oyes el piano?");
    await page.locator("#btn-ios-no").click();
    await expect(page.locator("#ios-hear-text")).toContainText("auriculares con cable");
    await expect(page.locator("#ios-hear-text")).toContainText("actualiza iOS");
    await expect(page.locator("#ios-hear-text")).not.toContainText(/sube|volumen/i);
    await page.locator("#btn-ios-ok").click();
    await expect(card).toBeHidden();
    // A second take: not asked again
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator("#btn-practice-start"));
    await page.waitForFunction(() => !!window.VTPiano?.loopActive, null, { timeout: 15000 });
    await expect(card).toBeHidden();
  });

  // Wrong (first aesthetic pass): on a 390 px phone the question and the
  // room's note were both open, the question over Stop and the note over the
  // chord menus, most of the stage under two cards; on a phone on its side
  // (740x360) an open card reached the bottom rail.
  /** Stop is the top element at its centre, and no open card reaches down into the bottom rail (Stop, MIC, octave, piano). */
  const stopFree = (page) =>
    page.evaluate(() => {
      const b = document.getElementById("btn-practice-stop").getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      const onTop = !!top && (top.id === "btn-practice-stop" || !!top.closest("#btn-practice-stop"));
      const rail = document.getElementById("hud-bottom-rail").getBoundingClientRect();
      const cards = ["ios-hear", "bleed-note"].map((id) => document.getElementById(id)).filter((c) => c && !c.hidden);
      return onTop && cards.length > 0 && cards.every((c) => c.getBoundingClientRect().bottom <= rail.top + 1);
    });
  /** "Restore sound" is the top element at its centre. */
  const restoreOnTop = (page) =>
    page.evaluate(() => {
      const b = document.getElementById("btn-sound-resume").getBoundingClientRect();
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !!top && (top.id === "btn-sound-resume" || !!top.closest("#btn-sound-resume"));
    });
  /**
   * The sound paused, as an interruption pauses it: the context reads "interrupted", the piano says so, and the app
   * raises its banner (audio-recovery.js, 1.2 s on). It is judged once Start's own sound check, 2 s after the click,
   * has run. The banner used to be raised by setting its `hidden`, which the app had no reason to keep: that check
   * found the context running and took it down, and since the room's check the test raised it 1952 to 2029 ms after
   * Start, either side of it (main's run 49429291440: "Restore sound is on top" false, the note back; 4 of 4 when
   * judged after the check).
   */
  async function pauseSound(page) {
    await page.evaluate(() => {
      Object.defineProperty(window.VTPiano.ctx, "state", { get: () => "interrupted", configurable: true });
      window.VTPiano.onStateChange("interrupted");
    });
    await expect(page.locator("#sound-blocked"), "the app raises its banner").toBeVisible({ timeout: 7000 });
    await page.waitForFunction(() => performance.now() - window.__startAt > 2100, null, { timeout: 5000 });
  }
  /** The sound back: the context's own state again, and the piano says it runs. */
  async function resumeSound(page) {
    await page.evaluate(() => {
      delete window.VTPiano.ctx.state;
      window.VTPiano.onStateChange(window.VTPiano.ctx.state);
    });
  }
  /**
   * The sound paused: its banner and "Restore sound" are the one thing to do, and the room's note waits under it.
   * Wrong (#104's CI on b1bbf67): the note over the banner, its text over "Restore sound" (NGU18). And the sound
   * back, the banner goes and the note returns (NGU23: the banner stays).
   */
  async function noteWaitsUnderSoundBanner(page, note) {
    await pauseSound(page);
    await expect(note, "the room's note waits under the sound banner").toBeHidden();
    expect(await restoreOnTop(page), "Restore sound is on top").toBe(true);
    await resumeSound(page);
    await expect(page.locator("#sound-blocked"), "the banner goes with the sound back").toBeHidden();
    await expect(note, "and the note comes back").toBeVisible();
  }
  for (const vp of [
    { width: 390, height: 844 },
    { width: 740, height: 360 }
  ]) {
    test(`${vp.width}x${vp.height}, the piano in the microphone: one card at a time, and Stop is never under one`, async ({ page }) => {
      await page.setViewportSize(vp);
      await startWith(page, "s2-solfege-chords", { bleedDb: BLEED_DBFS, cents: 0, sing: false });
      const card = page.locator("#ios-hear");
      const note = page.locator("#bleed-note");
      await expect(card).toBeVisible();
      await expect(note, "the room's note waits for the answer").toBeHidden();
      expect(await stopFree(page), "Stop under the iPhone question").toBe(true);
      await page.locator("#btn-ios-no").click();
      expect(await stopFree(page), "Stop under the iPhone answer").toBe(true);
      await page.locator("#btn-ios-ok").click();
      await expect(card).toBeHidden();
      await expect(note).toBeVisible();
      await expect(note).toHaveAttribute("data-kind", "bleed");
      expect(await stopFree(page), "Stop under the room's note, folded").toBe(true);
      // The note starts folded (docs/80): it is the open card that can reach Stop (NGU10 survived the folded one)
      await page.locator("#btn-bleed-more").click();
      await expect(page.locator("#bleed-text")).toBeVisible();
      expect(await stopFree(page), "Stop under the room's note, open").toBe(true);
      await noteWaitsUnderSoundBanner(page, note);
    });
  }
});

test("not an iPhone: the question is never asked", async ({ page }) => {
  test.setTimeout(60000);
  await startWith(page, "s2-solfege-chords", { bleedDb: null, cents: 0, sing: false });
  await page.waitForTimeout(500);
  await expect(page.locator("#ios-hear")).toBeHidden();
});
