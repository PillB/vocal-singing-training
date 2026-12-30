/**
 * "Descubre tu voz" (js/voice-finder.js, js/voice-type.js, js/voice-share.js; docs/66-VOICE-TYPE-FINDER.md).
 *
 * The microphone is a synthetic singer (tests/helpers/pitch-sim.js rendering the contours of
 * tests/helpers/voice-type-voices.cjs), played into the app's own practice engine, so every step hears a
 * voice of known pitch through the real detector. What is pinned here, each with the defect it would let
 * through (`node qa/mutate.mjs voicefinder`, VF1–VF24; the estimate's own rules are VTY1–VTY31):
 *
 * - the way in: one card on home, in both languages; the dialog takes focus and gives it back;
 * - the intro: Start without the two answers says so; a hoarse day rests instead of testing;
 * - a baritone and a soprano through all five steps (Start, ¡Cambió!, Listo, Repetir, Siguiente): two or
 *   three adjacent names, the band lit on the keyboard, a plan inside the band, only names, band and date kept;
 * - not enough heard ends "need to hear more", never a name; under 16 is "developing", never a name;
 * - choosing by hand, the countertenor note, a refused microphone;
 * - leaving the page while listening pauses and gives the microphone back; closing restores the engine;
 * - the plan sets the exercises' octave and runs as a set; the speaking plan leaves the octave alone;
 * - sharing: the image is files-only where files can be shared, the text where only text can, a download
 *   otherwise; a cancelled share says nothing; the names can be left off; the lit keys are the band;
 * - a deep link opens the finder and gives focus to the home card on close; every control is at least 44 px
 *   on a 320 px phone;
 * - the microphone: Start pressed again while it opens, or a close and reopen meanwhile, never reads as refused;
 *   the last exercise's hold log is silenced while the finder sings; hiding the page or losing the mic after a
 *   finished step keeps the step; focus follows Start and Repeat; nothing is announced while the singer sings;
 *   the mic primer opens above the finder;
 * - a hand-picked type is shared as the singer's choice, a result from another day with its own date;
 *   a double tap shares once; Share waits for the new image after the names toggle; a failed copy shows the text;
 * - another profile's home card and answers never carry over.
 */
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { tapFloorLimit } = require("./helpers/tap-floor");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const SIM = fs.readFileSync(path.join(__dirname, "helpers", "pitch-sim.js"), "utf8");
const VOICES = fs.readFileSync(path.join(__dirname, "helpers", "voice-type-voices.cjs"), "utf8");
const STEPS = ["speak", "glide", "low", "high", "song"];
/**
 * How long the page's singer holds the low and high notes in a take that must be measured. The take plays in real
 * time. On main 9b9c85e (run 50426688260) a stall of about 0.45 s cut the helper's 1.5 s low note into two halves of
 * about 0.5 s, under the 1 s a held note needs (nightly ledger, section 30). The finder now carries a note across a
 * stall of up to 1 s and counts only the time heard (MAX_BRIDGE in js/voice-type.js; the stall tests at the end of
 * this file), so a 1.5 s note survives a 0.45 s stall with about 1.05 s heard. Held 3 s, a stall anywhere in the note
 * still leaves well over a second heard. The 1.5 s note stays where a split is the subject (the fan at 5 and 0 dB)
 * and in the Node tests, which replay frames at a fixed rate.
 */
const HELD_SEC = 3;

/** A labelled result as js/voice-type.js keeps it: names, band, date; nothing heard. Measured on 1 Oct 2026, at noon UTC. */
const STORED_AT = Date.UTC(2026, 9, 1, 12);
const STORED_BARITONE = { status: "labelled", candidates: ["baritone", "bass"], confidence: "low", band: { low: 45, high: 65 }, center: 52, sung: true, shiftAt: 62.5, zone: "midLow", at: STORED_AT };

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: string, stored?: object[], mic?: "sim"|"denied"|"missing", micDelay?: number, share?: "files"|"text"|"none"|"abort"|"slow",
 *   clip?: "ok"|"deny", hash?: string }} o
 *   micDelay: ms before the microphone answers (a permission prompt); share "slow": the sheet stays open 800 ms and a
 *   second share meanwhile is refused as browsers do (InvalidStateError).
 */
async function boot(page, o = {}) {
  await page.addInitScript(
    ({ lang, stored }) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        sessionStorage.setItem("vt_e2e", "1");
        if (!sessionStorage.getItem("vt_vt_seeded")) {
          sessionStorage.setItem("vt_vt_seeded", "1");
          localStorage.setItem("vt_octave_shift", "0");
          if (stored) localStorage.setItem("vt_voice_type_v1", JSON.stringify(stored));
        }
      } catch {
        /* ignore */
      }
    },
    { lang: o.lang || "es", stored: o.stored || null }
  );
  await page.addInitScript({ content: SIM });
  await page.addInitScript({ content: VOICES });
  await page.addInitScript(
    ({ mic, micDelay, share, clip }) => {
      let ac = null;
      let out = null;
      let src = null;
      window.__mics = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        window.__mics += 1;
        if (micDelay) await new Promise((r) => setTimeout(r, micDelay));
        if (mic === "denied") throw new DOMException("Permission denied", "NotAllowedError");
        if (mic === "missing") throw new DOMException("Requested device not found", "NotFoundError");
        ac = ac || new AudioContext();
        if (ac.state !== "running") await ac.resume().catch(() => {});
        out = ac.createMediaStreamDestination();
        return out.stream;
      };
      let sungAt = 0;
      /**
       * Sing one step of a singer from tests/helpers/voice-type-voices.cjs, a held note held `hold` s (the
       * helper's 1.5 when not given); returns its length in seconds.
       */
      window.__sing = (singer, step, hold) => {
        const V = window.VTVoiceTypeVoices;
        const p = V.SINGERS[singer];
        const spec = V.simSpec(V[step](p, { hold }), p.voice, 3);
        const sig = window.VTPitchSim.render(spec, ac.sampleRate);
        const buf = ac.createBuffer(1, sig.x.length, ac.sampleRate);
        buf.getChannelData(0).set(sig.x);
        if (src) src.stop();
        src = ac.createBufferSource();
        src.buffer = buf;
        src.connect(out);
        src.start();
        sungAt = performance.now();
        return spec.sec;
      };
      /**
       * A phone that stalls: the page's main thread is held `ms` from `atSec` into the take __sing last started, so
       * no frame is drawn while the singer's sound goes on. Resolves with when the stall began and ended, in seconds
       * into the take by the page's own clock, for the test to check it fell where it was meant to.
       */
      window.__stall = (atSec, ms) =>
        new Promise((resolve) => {
          const run = () => {
            const from = performance.now();
            while (performance.now() - from < ms) {
              // Nothing: the stall is the point.
            }
            resolve({ from: (from - sungAt) / 1000, to: (performance.now() - sungAt) / 1000 });
          };
          setTimeout(run, Math.max(0, atSec * 1000 - (performance.now() - sungAt)));
        });
      let room = null;
      /** A fan running in the room, `db` under the singer's level (−30 dBFS), looped until called with null. */
      window.__room = (db) => {
        if (room) room.stop();
        room = null;
        if (db == null) return;
        const sig = window.VTPitchSim.render({ kind: "noise", noise: "fan", levelDb: -30 - db, sec: 2, seed: 5 }, ac.sampleRate);
        const buf = ac.createBuffer(1, sig.x.length, ac.sampleRate);
        buf.getChannelData(0).set(sig.x);
        room = ac.createBufferSource();
        room.buffer = buf;
        room.loop = true;
        room.connect(out);
        room.start();
      };
      window.__shared = [];
      window.__shareCalls = 0;
      window.__copied = null;
      const nav = navigator;
      const writeText = async (t) => {
        if (clip === "deny") throw new DOMException("not allowed", "NotAllowedError");
        window.__copied = t;
      };
      Object.defineProperty(nav, "clipboard", { configurable: true, value: { writeText } });
      if (share === "none") {
        Object.defineProperty(nav, "share", { configurable: true, value: undefined });
        Object.defineProperty(nav, "canShare", { configurable: true, value: undefined });
        return;
      }
      Object.defineProperty(nav, "canShare", { configurable: true, value: (d) => (share === "files" || share === "slow") && !!(d && d.files) });
      let open = false;
      Object.defineProperty(nav, "share", {
        configurable: true,
        value: async (d) => {
          window.__shareCalls += 1;
          if (share === "abort") throw new DOMException("cancelled", "AbortError");
          if (open) throw new DOMException("An earlier share has not yet completed.", "InvalidStateError");
          open = true;
          if (share === "slow") await new Promise((r) => setTimeout(r, 800));
          open = false;
          window.__shared.push({ keys: Object.keys(d).sort(), text: d.text || null, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) });
        }
      });
    },
    { mic: o.mic || "sim", micDelay: o.micDelay || 0, share: o.share || "files", clip: o.clip || "ok" }
  );
  // The counts' route answers as a worker with fewer than 1,000 results would, so no test that lets the finder talk
  // to the worker (vt_calib_e2e) reaches the real one; a test that routes it itself, after boot, is asked first.
  await page.route("**/v1/voice-type/counts*", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, min: 1000, n: null, types: null, spans: null }) })
  );
  await page.goto(`${BASE}/?e2e${o.hash || ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTVoiceFinder && !!document.querySelector("#btn-voice-type") && !!window.VTApp?.getState?.().practice);
}

const state = (page) => page.evaluate(() => window.VTVoiceFinder.state());

/** Every analytics event raised from here on, as [name, props], read back by `events(page)`. */
async function recordEvents(page) {
  await page.evaluate(() => {
    const a = window.VTAnalytics;
    const send = a.track;
    window.__events = [];
    a.track = (name, props) => {
      window.__events.push([name, JSON.parse(JSON.stringify(props || {}))]);
      return send(name, props);
    };
  });
}
const events = (page) => page.evaluate(() => window.__events.filter(([n]) => n.startsWith("finder_")));

async function openFinder(page) {
  await page.locator("#btn-voice-type").click();
  await expect(page.locator("#vtype")).toBeVisible();
}

async function answer(page, age, training) {
  await page.locator(`#vtype [data-group="age"][data-value="${age}"]`).click();
  await page.locator(`#vtype [data-group="training"][data-value="${training}"]`).click();
}

async function waitPhase(page, step, phase, timeout = 15000) {
  await page.waitForFunction(([s, p]) => {
    const x = window.VTVoiceFinder.state();
    return x.step === s && x.phase === p;
  }, [step, phase], { timeout });
}

/**
 * Every step, sung by `singer`; a step in `quiet` gets "Listo" with nothing heard.
 * On the siren "¡Cambió!" is tapped once; on the low note "Repetir" is pressed once mid-way.
 */
async function runSteps(page, singer, quiet = []) {
  for (const step of STEPS) {
    await waitPhase(page, step, "listening");
    if (quiet.includes(step)) {
      await page.locator('#vtype [data-vt="done"]').click();
    } else {
      if (step === "low") {
        await page.evaluate(([w, s]) => window.__sing(w, s), [singer, "high"]);
        await page.waitForTimeout(600);
        await page.locator('#vtype [data-vt="redo"]').click();
        await waitPhase(page, step, "listening");
      }
      await page.evaluate(([w, s, h]) => window.__sing(w, s, h), [singer, step, HELD_SEC]);
      if (step === "glide") {
        await page.waitForTimeout(2600);
        await page.locator('#vtype [data-vt="tap"]').click();
      }
    }
    await waitPhase(page, step, "done", 45000);
    await expect(page.locator("#vtype-status")).not.toHaveText("");
    await page.locator('#vtype [data-vt="next"]').click();
  }
  await page.waitForFunction(() => window.VTVoiceFinder.state().screen === "result", null, { timeout: 10000 });
}

/**
 * runSteps, and once more from the start when the take came out "insufficient". The take's notes play in real time
 * and are analysed frame by frame, so on a busy runner the two held notes can come out too short to measure a band
 * (PR #100 browser (6) on efbe012: the under-16 take; main 4607df7 and PR #93 before it). A learner told "we need to
 * hear a bit more" takes it again, and so does this. Only once: a finder that never measures this singer fails the
 * second take as it failed the first. `again` answers the opening questions and presses begin again. Returns the
 * first take's status when it retook, or null, and notes the retake on the test so a run that needed it says so.
 */
async function runStepsMeasured(page, singer, quiet, again) {
  await runSteps(page, singer, quiet);
  const first = (await state(page)).result?.status;
  if (first !== "insufficient") return null;
  test.info().annotations.push({ type: "voice-finder retake", description: `the first take of ${singer} came out "insufficient"; taken once more` });
  await page.locator('#vtype [data-vt="retake"]').click();
  await again();
  await runSteps(page, singer, quiet);
  return first;
}

/**
 * Neighbours in reading order (the DOM, as a screen reader goes) whose places on screen go back: the second
 * above the first, or left of it on the same row. Blocks only (headings, paragraphs, each fact, the keyboard,
 * buttons, summaries), every <details> open, nothing aria-hidden; the visually hidden live region is heard, not
 * seen, so it has no place to compare.
 */
async function readingOrderFaults(page) {
  return page.evaluate(() => {
    const S = "h2,h3,h4,p,figure,.vtype-facts > div,button,summary,.vtype-preview,textarea";
    document.querySelectorAll("#vtype details").forEach((d) => (d.open = true));
    const blocks = [...document.querySelectorAll(`#vtype :is(${S})`)].filter(
      (el) => el.getClientRects().length && !el.closest("[aria-hidden='true'],[hidden],.sr-only") && !el.parentElement.closest(S)
    );
    const name = (el) => `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 24)}"`;
    const out = [];
    for (let i = 1; i < blocks.length; i += 1) {
      const a = blocks[i - 1].getBoundingClientRect();
      const b = blocks[i].getBoundingClientRect();
      const nextRow = b.top >= a.bottom - 2;
      const sameRowRight = b.top < a.bottom - 2 && b.bottom > a.top + 2 && b.left >= a.right - 2;
      if (!nextRow && !sameRowRight) out.push(`${name(blocks[i])} is read after ${name(blocks[i - 1])} but sits before it`);
    }
    return { n: blocks.length, out };
  });
}

/** Every visible control in the dialog that is smaller than the tap floor. */
async function smallControls(page) {
  const floor = tapFloorLimit(44);
  return page.evaluate((min) => {
    const out = [];
    document.querySelectorAll("#vtype button, #vtype summary, #vtype select").forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height < min) out.push(`${el.textContent.trim().slice(0, 30)}: ${r.height.toFixed(1)}px`);
    });
    return out;
  }, floor);
}

test.describe("the way in and the intro", () => {
  test("one card on home in both languages; the dialog takes focus and gives it back on Escape", async ({ page }) => {
    await boot(page);
    const entry = page.locator("#btn-voice-type");
    await expect(entry).toContainText("¿Qué tipo de voz tienes?");
    await expect(page.locator("#vtype-entry")).toHaveCount(1);
    await openFinder(page);
    await expect(page.locator("#vtype-title")).toBeFocused();
    await expect(page.locator("#vtype")).toHaveAttribute("role", "dialog");
    await expect(page.locator("#vtype .vtype-close")).toHaveAttribute("aria-label", "Cerrar");
    // The page's language changes while it is open: the dialog follows.
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(page.locator("#vtype-title")).toHaveText("What's your voice type?");
    await page.keyboard.press("Escape");
    await expect(page.locator("#vtype")).toBeHidden();
    await expect(entry).toBeFocused();
    await expect(entry).toContainText("What's your voice type?");
  });

  test("Start without the two answers says so; a hoarse day rests the voice instead of testing it", async ({ page }) => {
    await boot(page);
    await openFinder(page);
    await expect(page.locator("#vtype")).not.toContainText(/hombre o mujer\?|¿eres hombre|sexo/i);
    await expect(page.locator("#vtype")).toContainText("No te preguntamos si eres hombre o mujer");
    await page.locator('#vtype [data-vt="begin"]').click();
    await expect(page.locator("#vtype-need")).toBeVisible();
    await expect(page.locator('#vtype [data-group="age"]').first()).toBeFocused();
    await answer(page, "25+", "none");
    await expect(page.locator("#vtype-need")).toBeHidden();
    await expect(page.locator('#vtype [data-group="age"][data-value="25+"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('#vtype [data-group="age"][data-value="u16"]')).toHaveAttribute("aria-pressed", "false");
    const hoarse = page.locator('#vtype [data-vt="flag"][data-group="hoarse"]');
    await hoarse.click();
    await expect(hoarse).toHaveAttribute("aria-pressed", "true");
    await page.locator('#vtype [data-vt="begin"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("Mejor otro día");
    expect(await page.evaluate(() => window.__mics), "a hoarse day never opens the microphone").toBe(0);
    await page.locator('#vtype [data-vt="intro"]').click();
    await expect(page.locator('#vtype [data-vt="flag"][data-group="hoarse"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator('#vtype [data-vt="flag"][data-group="hoarse"]').click();
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    await page.locator('#vtype [data-vt="close"]').first().click();
    await expect(page.locator("#vtype")).toBeHidden();
  });
});

test.describe("through the five steps", () => {
  test.setTimeout(150000);

  test("a baritone: two or three adjacent names, the band lit, a plan inside it, and only the result is kept", async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      const e = window.VTApp.getState().practice;
      window.__onFrame = e.onFrame;
      window.__onStatus = e.onStatus;
      // The last exercise's hold log and recording callbacks, as app.js leaves them after a take.
      window.__holds = [];
      window.__takes = 0;
      window.__onHold = e.onHoldLogged = (sec) => window.__holds.push(sec);
      window.__onTake = e.onRecordingReady = () => (window.__takes += 1);
    });
    await recordEvents(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    // While it listens, the finder holds the engine's callbacks (one microphone, never a second getUserMedia).
    expect(await page.evaluate(() => [window.VTApp.getState().practice.onFrame !== window.__onFrame, window.__mics])).toEqual([true, 1]);
    await runSteps(page, "baritone");
    expect(await page.evaluate(() => window.__mics), "the microphone was opened once for all five steps").toBe(1);
    const s = await state(page);
    // The song and the sentence each held a voice for 2 s or more: none of it is a practice hold or a take.
    expect(await page.evaluate(() => [window.__holds, window.__takes])).toEqual([[], 0]);
    expect(s.result.status).toBe("labelled");
    expect(s.result.candidates.length).toBeGreaterThanOrEqual(2);
    expect(s.result.candidates).toContain("baritone");
    expect(["baritone", "bass"]).toContain(s.result.candidates[0]);
    expect(Math.round(s.result.band.low)).toBe(45);
    expect(Math.round(s.result.band.high)).toBe(65);
    await expect(page.locator("#vtype-title")).toHaveAttribute("data-vt-names", new RegExp("baritone"));
    await expect(page.locator("#vtype .vtype-pill")).toHaveText("Provisional");
    await expect(page.locator("#vtype .vtype-k").first()).toContainText("Tu voz hoy se parece a");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Rango cómodo hoy");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("La2 – Fa4 (20 semitonos)");
    // 20 semitones sits in the 1.5–2 octave group of the 8,867 reference tests: 24.4 + 29.3 = 53.7 % held less (docs/66 §19).
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Frente a otras pruebas");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("más amplio que al menos el 53 % de 8867 pruebas de rango hechas con otra app de móvil (2026)");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("no un diagnóstico");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Aún no hemos medido cuántas veces coincide esta prueba con un profesor de canto.");
    // Analytics heard that the finder was opened and a test finished: no name, band, zone or kind of result.
    expect(await events(page)).toEqual([["finder_open", { via: "app" }], ["finder_done", { via: "app" }]]);
    // The keyboard lights the band and nothing else: A2 (45) to F4 (65), 21 keys.
    expect(await page.locator("#vtype .vtype-keys rect.is-in").evaluateAll((r) => r.map((x) => Number(x.dataset.midi)).sort((a, b) => a - b))).toEqual(
      Array.from({ length: 21 }, (_, i) => 45 + i)
    );
    // The plan sits inside the band at its octave.
    expect(s.plan.id).toBe("vt-midlow");
    expect(s.plan.fits).toBe(true);
    // Kept: names, band, date and the shift note; never frames, speech or scores.
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("vt_voice_type_v1")));
    expect(kept).toHaveLength(1);
    expect(Object.keys(kept[0]).sort()).toEqual(["at", "band", "candidates", "center", "confidence", "noisy", "shiftAt", "status", "sung", "zone"]);
    expect(kept[0].noisy, "a quiet room").toBe(false);
    // The engine is given back as it was.
    await page.locator('#vtype .vtype-actions [data-vt="close"]').click();
    const restored = await page.evaluate(() => {
      const e = window.VTApp.getState().practice;
      return {
        frame: e.onFrame === window.__onFrame,
        status: e.onStatus === window.__onStatus,
        hold: e.onHoldLogged === window.__onHold,
        take: e.onRecordingReady === window.__onTake,
        running: !!e.running
      };
    });
    expect(restored).toEqual({ frame: true, status: true, hold: true, take: true, running: false });
    // Home now says what was found; opening again shows the result, not the test.
    await expect(page.locator("#btn-voice-type")).toContainText("Tu voz se parece a barítono");
    await openFinder(page);
    expect((await state(page)).screen).toBe("result");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Cambio de registro");
  });

  test("a soprano on a 390 px phone in English: soprano first, the plan an octave up, every control 44 px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, { lang: "en" });
    await openFinder(page);
    await answer(page, "16-24", "choir");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "soprano");
    const s = await state(page);
    expect(s.result.candidates[0]).toBe("soprano");
    expect(s.result.candidates).toContain("mezzo");
    await expect(page.locator("#vtype-title")).toContainText("Soprano");
    await expect(page.locator("#vtype .vtype-name-alt")).toContainText("or mezzo-soprano");
    expect(s.plan.octave).toBe(1);
    expect(await smallControls(page)).toEqual([]);
    const box = await page.locator("#vtype .vtype-card").boundingBox();
    expect(box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeGreaterThan(843);
    // "Start my plan": the octave the plan was drawn for, and the plan running as a set.
    await page.locator(`#vtype [data-vt="startset"][data-set-id="${s.plan.id}"]`).click();
    await expect(page.locator("#vtype")).toBeHidden();
    await page.waitForFunction(() => window.VTApp.getOctaveShift() === 1, null, { timeout: 5000 });
    const run = await page.evaluate(() => window.VTStorage.getSession());
    expect([run.path, run.set]).toEqual(["set", s.plan.id]);
  });

  test("not enough heard ends 'we need to hear more', never a name", async ({ page }) => {
    await boot(page);
    await recordEvents(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "tenor", STEPS);
    const s = await state(page);
    expect(s.result.status).toBe("insufficient");
    expect(await events(page)).toEqual([["finder_open", { via: "app" }], ["finder_done", { via: "app" }]]);
    await expect(page.locator("#vtype-title")).toHaveText("Necesitamos oír un poco más");
    await expect(page.locator("#vtype .vtype-share")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("vt_voice_type_v1")), "nothing is kept").toBeNull();
    await page.locator('#vtype [data-vt="retake"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("¿Qué tipo de voz tienes?");
  });

  test("under 16: a developing voice with its band and plan, never a name", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await boot(page);
    await recordEvents(page);
    await openFinder(page);
    const begin = async () => {
      await answer(page, "u16", "none");
      await page.locator('#vtype [data-vt="begin"]').click();
    };
    await begin();
    const retook = await runStepsMeasured(page, "tenor", ["speak", "glide", "song"], begin);
    const s = await state(page);
    expect(s.result.status).toBe("developing");
    expect(s.result.candidates || []).toEqual([]);
    expect(s.plan.id).toBe("vt-developing");
    await expect(page.locator("#vtype-title")).toHaveText("Voz en desarrollo");
    await expect(page.locator("#vtype-title")).toBeFocused();
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Hoy cantas con comodidad");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("tu plan se elige a partir de ese rango");
    await expect(page.locator("#vtype [data-vt='label']")).toHaveCount(0);
    await expect(page.locator("#vtype .vtype-plan-speech")).toHaveCount(0);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    // Counted like any finished test: no kind of result. A retake finishes the test twice, so it is counted twice.
    const done = [["finder_done", { via: "app" }]];
    expect(await events(page)).toEqual([["finder_open", { via: "app" }], ...(retook ? [...done, ...done] : done)]);
    expect(errors).toEqual([]);
  });
});

test.describe("other ways through", () => {
  test("choosing by hand: six types with their usual range, the countertenor note, no Provisional pill", async ({ page }) => {
    await boot(page);
    await openFinder(page);
    await page.locator('#vtype [data-vt="manual"]').click();
    await expect(page.locator("#vtype .vtype-pick")).toHaveCount(6);
    await page.locator("#vtype .vtype-more summary").click();
    await expect(page.locator("#vtype .vtype-more p")).toContainText("falsete");
    await page.locator('#vtype [data-vt="intro"]').click();
    await page.locator('#vtype [data-vt="manual"]').click();
    await page.locator('#vtype [data-vt="pick"][data-type="tenor"]').click();
    const s = await state(page);
    expect([s.result.status, s.result.candidates.join()]).toEqual(["manual", "tenor"]);
    await expect(page.locator("#vtype .vtype-pill")).toHaveCount(0);
    await expect(page.locator("#vtype .vtype-k").first()).toContainText("Elegiste");
    // The plan stays inside the tenor's usual band (C3–A4).
    expect(s.plan.top).toBeLessThanOrEqual(69);
    // Nothing was sung: the range is the type's usual one, never "comfortable today", here or in what is shared.
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Rango típico de esta voz");
    await expect(page.locator("#vtype .vtype-facts")).not.toContainText("Rango cómodo");
    // Nothing was measured, so there is nothing to compare with other people's tests.
    await expect(page.locator("#vtype .vtype-facts")).not.toContainText("Frente a otras pruebas");
    await expect(page.locator("#vtype .vtype-keys")).toHaveAttribute("aria-label", /^Rango típico de esta voz/);
    await expect(page.locator("#vtype [data-vt='label']")).toHaveCount(0);
    await page.locator('#vtype [data-vt="copy"]').click();
    await expect(page.locator("#vtype-share-status")).toHaveText("Texto copiado.");
    const text = await page.evaluate(() => window.__copied);
    expect(text).toMatch(/^Mi tipo de voz: tenor \(rango típico Do3–La4\)\. Lo elegí yo, sin medir\./);
    expect(text).not.toMatch(/se parece|rango cómodo|diagnóstico/);
    const card = await page.evaluate(() => {
      const c = window.VTVoiceFinder.shareCard();
      return [c.kicker, c.range, c.disclaimer, c.pill];
    });
    expect(card).toEqual(["Mi tipo de voz", "Rango típico: Do3–La4", "Sin medir · elegido por mí", ""]);
    await page.locator('#vtype .vtype-actions [data-vt="close"]').click();
    await expect(page.locator("#btn-voice-type")).toContainText("Tu tipo de voz: tenor");
    await expect(page.locator("#btn-voice-type")).toContainText("Elegido a mano");
  });

  test("a refused microphone: try again, choose by hand, or close", async ({ page }) => {
    await boot(page, { mic: "denied" });
    await openFinder(page);
    await answer(page, "25+", "lessons");
    await page.locator('#vtype [data-vt="begin"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("No podemos usar el micrófono");
    await page.locator('#vtype [data-vt="retry"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("No podemos usar el micrófono");
    expect(await page.evaluate(() => window.__mics)).toBeGreaterThanOrEqual(2);
    await page.locator('#vtype [data-vt="manual"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("Elige tu tipo de voz");
    await page.locator('#vtype [data-vt="close"]').click();
    await expect(page.locator("#vtype")).toBeHidden();
  });

  // No device is not a refusal: "allow the microphone" cannot help someone who
  // has none (the live site told a laptop with no input to check the padlock).
  // Wrong behaviour: the refusal title or its padlock advice on this screen.
  for (const lang of ["es", "en"]) {
    test(`no microphone at all says so and points to plugging one in, not to the permission (${lang})`, async ({ page }) => {
      await boot(page, { mic: "missing", lang });
      await openFinder(page);
      await answer(page, "25+", "lessons");
      await page.locator('#vtype [data-vt="begin"]').click();
      const title = lang === "es" ? "No encontramos un micrófono" : "No microphone found";
      await expect(page.locator("#vtype-title")).toHaveText(title);
      await expect(page.locator("#vtype .vtype-lead")).toContainText(lang === "es" ? /Conecta uno/ : /Connect one/);
      await expect(page.locator("#vtype .vtype-lead")).not.toContainText(lang === "es" ? /candado|Permite/ : /padlock|Allow/);
      // Try again asks the browser again and, still with no device, says the same.
      const before = await page.evaluate(() => window.__mics);
      await page.locator('#vtype [data-vt="retry"]').click();
      await expect.poll(() => page.evaluate(() => window.__mics)).toBeGreaterThan(before);
      await expect(page.locator("#vtype-title")).toHaveText(title);
      await page.locator('#vtype [data-vt="manual"]').click();
      await expect(page.locator("#vtype-title")).toHaveText(lang === "es" ? "Elige tu tipo de voz" : "Choose your voice type");
    });
  }

  test("leaving the page while listening pauses, gives the microphone back, and Skip goes on", async ({ page }) => {
    await boot(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitPhase(page, "speak", "ready");
    await expect(page.locator("#vtype-status")).toContainText("La prueba se pausó");
    expect(await page.evaluate(() => !!window.VTApp.getState().practice.running)).toBe(false);
    await page.evaluate(() => delete document.visibilityState);
    await page.locator('#vtype [data-vt="skip"]').click();
    await waitPhase(page, "glide", "ready");
    // Start by keyboard: the button it was on is replaced, and focus goes to the one in its place.
    await page.locator('#vtype [data-vt="listen"]').focus();
    await page.keyboard.press("Enter");
    await waitPhase(page, "glide", "listening");
    await expect(page.locator('#vtype [data-vt="tap"]')).toBeVisible();
    await expect(page.locator('#vtype [data-vt="tap"]')).toBeFocused();
    // Nothing is announced while the singer sings: the status is no live region, and a tap says nothing.
    await expect(page.locator("#vtype-status")).not.toHaveAttribute("role", /./);
    await expect(page.locator("#vtype-status")).not.toHaveAttribute("aria-live", /./);
    await page.keyboard.press("Enter");
    expect((await state(page)).phase).toBe("listening");
    await expect(page.locator("#vtype-live")).toHaveText("");
    // Repeat by keyboard keeps focus in the dialog too, so Escape still closes it.
    await page.locator('#vtype [data-vt="redo"]').focus();
    await page.keyboard.press("Enter");
    await waitPhase(page, "glide", "listening");
    expect(await page.evaluate(() => !!document.activeElement.closest("#vtype-step-actions"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(page.locator("#vtype")).toBeHidden();
  });

  test("leaving the page, or losing the mic, after a finished step gives the mic back and keeps the step", async ({ page }) => {
    await boot(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    await page.evaluate(() => window.__sing("baritone", "speak"));
    await waitPhase(page, "speak", "done", 30000);
    const heard = await page.locator("#vtype-now").textContent();
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => page.evaluate(() => !!window.VTApp.getState().practice.running)).toBe(false);
    expect(await state(page)).toMatchObject({ step: "speak", phase: "done", mic: "off" });
    await expect(page.locator('#vtype [data-vt="next"]')).toBeVisible();
    await expect(page.locator("#vtype-now")).toHaveText(heard);
    await page.evaluate(() => delete document.visibilityState);
    // Next goes on to the next step, whose Start opens the microphone again.
    await page.locator('#vtype [data-vt="next"]').click();
    await waitPhase(page, "glide", "ready");
    await page.locator('#vtype [data-vt="listen"]').click();
    await waitPhase(page, "glide", "listening");
    expect(await page.evaluate(() => window.__mics)).toBe(2);
    await page.locator('#vtype [data-vt="done"]').click();
    await waitPhase(page, "glide", "done");
    // The mic cuts out on a finished step: the step stays finished.
    await page.evaluate(() => window.VTApp.getState().practice.onStatus("mic-ended"));
    expect(await state(page)).toMatchObject({ step: "glide", phase: "done", mic: "off" });
    await expect(page.locator('#vtype [data-vt="next"]')).toBeVisible();
  });

  test("Start pressed again while the mic opens, or a close and reopen meanwhile, never reads as refused", async ({ page }) => {
    await boot(page, { micDelay: 900 });
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    expect((await state(page)).mic).toBe("starting");
    const start = page.locator('#vtype [data-vt="listen"]');
    await expect(start).toHaveAttribute("aria-disabled", "true");
    await start.focus();
    await page.keyboard.press("Enter");
    await waitPhase(page, "speak", "listening");
    expect(await state(page)).toMatchObject({ screen: "step", mic: "on" });
    expect(await page.evaluate(() => window.__mics), "one microphone, not a second start that cancels the first").toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("#vtype")).toBeHidden();

    // Closed while the mic opens, reopened and started again before the first answer comes.
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await page.keyboard.press("Escape");
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    await page.waitForTimeout(400);
    expect(await state(page)).toMatchObject({ screen: "step", phase: "listening", mic: "on" });
    await expect(page.locator("#vtype-title")).not.toHaveText("No podemos usar el micrófono");
  });

  test("the mic primer opens above the finder, and its Continue starts the test", async ({ page }) => {
    await boot(page);
    // The primer was made on an earlier page visit, before the finder's dialog existed.
    await page.evaluate(() => {
      window.VTTour.showMicPrimer(() => {});
      document.querySelector("#mic-primer [data-primer-no]").click();
      window.VTTour.needsMicPrimer = () => true;
    });
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    const primer = page.locator("#mic-primer");
    await expect(primer).toBeVisible();
    const onTop = await page.evaluate(() => {
      const ok = document.querySelector("#mic-primer [data-primer-ok]");
      const r = ok.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === ok;
    });
    expect(onTop, "the primer's button is the element under its own centre").toBe(true);
    await page.evaluate(() => (window.VTTour.needsMicPrimer = () => false));
    await page.locator("#mic-primer [data-primer-ok]").click();
    await waitPhase(page, "speak", "listening");
  });

  test("a deep link opens the finder, and closing it clears the address", async ({ page }) => {
    await boot(page, { hash: "#tipo-de-voz" });
    await expect(page.locator("#vtype")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#vtype")).toBeHidden();
    expect(await page.evaluate(() => location.hash)).toBe("");
    // There was no opener: focus goes to the home card, not to nothing.
    await expect(page.locator("#btn-voice-type")).toBeFocused();
  });

  test("another profile's home card and answers never carry over", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE] });
    await expect(page.locator("#btn-voice-type")).toContainText("barítono");
    await openFinder(page);
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await answer(page, "u16", "none");
    await page.locator('#vtype [data-vt="flag"][data-group="changing"]').click();
    await page.keyboard.press("Escape");
    // Somebody else at home switches to their own profile (in Historial) and comes back home.
    await page.evaluate(() => {
      window.VTStorage.createProfile("Bea", { maxSlots: 3 });
      window.VTApp.setView("history");
      window.VTApp.setView("home");
    });
    await expect(page.locator("#btn-voice-type")).toContainText("¿Qué tipo de voz tienes?");
    await openFinder(page);
    expect((await state(page)).screen).toBe("intro");
    expect(await page.locator('#vtype [aria-pressed="true"]').count(), "no answer of the last person is pressed").toBe(0);
    // Another tab switching back to the first profile redraws this tab's card too.
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.VTStorage.setActiveProfile("default");
      window.dispatchEvent(new StorageEvent("storage", { key: "vt_profiles_v1" }));
    });
    await expect(page.locator("#btn-voice-type")).toContainText("barítono");
    // Another tab keeping a new result redraws it as well: the card has no other way to hear of it.
    await page.evaluate((r) => {
      localStorage.setItem("vt_voice_type_v1", JSON.stringify([r]));
      window.dispatchEvent(new StorageEvent("storage", { key: "vt_voice_type_v1" }));
    }, { ...STORED_BARITONE, candidates: ["tenor", "baritone"], band: { low: 48, high: 69 }, center: 57 });
    await expect(page.locator("#btn-voice-type")).toContainText("tenor");
  });
});

test.describe("the result, its plans and sharing", () => {
  test("the speaking plan runs without touching the octave", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE] });
    await page.evaluate(() => window.VTApplyOctaveShift(-1, { source: "test" }));
    await openFinder(page);
    await page.locator('#vtype [data-vt="startset"][data-set-id="vt-narrative"]').click();
    await expect(page.locator("#vtype")).toBeHidden();
    expect(await page.evaluate(() => window.VTApp.getOctaveShift())).toBe(-1);
    expect(await page.evaluate(() => window.VTStorage.getSession().set)).toBe("vt-narrative");
  });

  test("a voice plan's steps send no per-step events, so nothing says which plan ran; a goal set's steps do", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE] });
    await recordEvents(page);
    const all = () => page.evaluate(() => window.__events);
    const press = () => page.evaluate(() => document.querySelector("#btn-practice-start")?.click());
    const steps = (id) => page.evaluate((x) => window.VTSets.resolve(x).order, id);
    // The changing voice's plan, the one whose steps would say "under 16 or on hormones": two steps started.
    await page.evaluate(() => window.VTSets.start("vt-developing"));
    await page.waitForFunction(() => window.VTStorage.getSession()?.set === "vt-developing");
    for (let i = 0; i < 2; i += 1) {
      await press();
      await page.waitForTimeout(1200);
      await page.evaluate(() => window.VTApp.advanceStructured("next"));
      await page.waitForTimeout(300);
    }
    const plan = await steps("vt-developing");
    const heard = await all();
    expect(heard.filter(([n]) => /^set_/.test(n))).toEqual([["set_start", { set: "voice-plan" }]]);
    const named = heard.filter(([, p]) => plan.includes(p.exerciseId) || p.set === "vt-developing");
    expect(named, "no event names the plan or one of its steps").toEqual([]);
    expect(heard.map(([n]) => n).filter((n) => /^(practice_|step_done_|session_save)/.test(n))).toEqual([]);
    // Control: a goal set's first step, started the same way, is counted with its exercise.
    await page.evaluate(() => (window.__events.length = 0));
    await page.evaluate(() => window.VTSets.start("s-warmup"));
    await page.waitForFunction(() => window.VTStorage.getSession()?.set === "s-warmup");
    await press();
    const first = (await steps("s-warmup"))[0];
    await page.waitForFunction((id) => window.__events.some(([n, p]) => n === "practice_start" && p.exerciseId === id), first, { timeout: 5000 });
  });

  test("Share sends the image alone where files can be shared; the lit keys are the band", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE] });
    await recordEvents(page);
    await openFinder(page);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    const px = await page.evaluate(async () => {
      const img = document.querySelector("#vtype-preview img");
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const keys = window.VTVoiceType.keyboard({ low: 45, high: 65 });
      const at = (midi) => {
        const k = keys.find((x) => x.midi === midi);
        return Array.from(g.getImageData(Math.round(90 + (k.x + k.w / 2) * 900), 720 + 170, 1, 1).data.slice(0, 3));
      };
      return { size: [c.width, c.height], inside: at(52), outside: at(72), below: at(43) };
    });
    expect(px.size).toEqual([1080, 1350]);
    expect(px.inside, "a key inside the band is lit").toEqual([155, 143, 245]);
    expect(px.outside, "a key above the band is not").toEqual([233, 238, 246]);
    expect(px.below, "a key below the band is not").toEqual([233, 238, 246]);
    await page.locator('#vtype [data-vt="share"]').click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    const sent = await page.evaluate(() => window.__shared[0]);
    expect(sent.keys).toEqual(["files"]);
    expect(sent.files[0].type).toBe("image/png");
    expect(sent.files[0].name, "named for the day it was measured, not today").toBe("mi-voz-2026-10-01.png");
    expect(sent.files[0].size).toBeGreaterThan(20000);
    // Counted as a share and how; opening a kept result is counted as an open, and no test was finished.
    expect(await events(page)).toEqual([["finder_open", { via: "app" }], ["finder_share", { how: "share", via: "app" }]]);
  });

  test("near no type: no name anywhere, the band, its plan and a range-only card", async ({ page }) => {
    const unclear = { status: "unclear", band: { low: 36, high: 42 }, center: 39, sung: true, zone: "low", at: STORED_AT };
    await boot(page, { stored: [unclear] });
    await expect(page.locator("#btn-voice-type")).toContainText("Ningún tipo encaja claro");
    await expect(page.locator("#btn-voice-type")).toContainText("Sin tipo claro · Do2–Fa♯2");
    await openFinder(page);
    await expect(page.locator("#vtype-title")).toHaveText("Ningún tipo encaja claro");
    await expect(page.locator("#vtype-title")).not.toHaveAttribute("data-vt-names", /./);
    await expect(page.locator("#vtype .vtype-pill")).toHaveCount(0);
    await expect(page.locator("#vtype .vtype-k").first()).toHaveText("Prueba del 1 oct 2026");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("El 1 oct 2026 cantabas con comodidad entre Do2 y Fa♯2");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("no se parecía lo bastante a ninguno de los seis tipos");
    await expect(page.locator("#vtype .vtype-honest")).not.toContainText(/\bHoy\b/);
    await expect(page.locator("#vtype .vtype-share .vtype-note")).toHaveText("La imagen se crea en tu dispositivo. Lleva tu rango, nunca tu voz.");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Do2 – Fa♯2 (6 semitonos)");
    // Under an octave: nobody is known to hold less, so it says which group it shares, never "wider than 0 %".
    await expect(page.locator("#vtype .vtype-facts")).toContainText("menos de una octava, como el 24 % de 8867 pruebas de rango hechas con otra app de móvil (2026)");
    await expect(page.locator("#vtype .vtype-facts")).not.toContainText("al menos el 0 %");
    expect(await page.locator("#vtype .vtype-keys rect.is-in").evaluateAll((r) => r.map((x) => Number(x.dataset.midi)))).toHaveLength(7);
    await expect(page.locator('#vtype [data-vt="startset"]').first()).toHaveAttribute("data-set-id", "vt-low");
    // The low plan tops out at B3, 17 ST over F#2: more than an octave says the mic may have heard it an octave low.
    await expect(page.locator("#vtype section.vtype-plan")).toContainText("queda 17 semitonos por encima de lo que sostuviste: más de una octava");
    await expect(page.locator("#vtype section.vtype-plan")).toContainText("repite la prueba");
    await expect(page.locator('#vtype [data-vt="label"]'), "no names to leave off").toHaveCount(0);
    const card = await page.evaluate(() => {
      const c = window.VTVoiceFinder.shareCard();
      return { title: c.title, alt: c.alt, pill: c.pill, text: c.text };
    });
    expect(card.title).toBe("Do2–Fa♯2");
    expect(`${card.alt}${card.pill}`).toBe("");
    expect(card.text).not.toMatch(/bajo|barítono|tenor|contralto|mezzo|soprano/i);
    await expect(page.locator("#vtype")).not.toContainText(/Tu voz (hoy )?se parece a/);
  });

  test("a fresh test near no type, after a kept result: no error, the title focused, a range-only image and text", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await boot(page, { stored: [STORED_BARITONE], share: "text" });
    await recordEvents(page);
    // What the five steps measure is replaced by a C2 to F#2 band with a song around D#2: the classifier is the real one.
    await page.evaluate(() => {
      window.VTVoiceType.measure = () => ({ low: 36, high: 42, song: { p50: 39 }, shift: null, speak: null });
    });
    await openFinder(page);
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "tenor", STEPS);
    expect((await state(page)).result.status).toBe("unclear");
    await expect(page.locator("#vtype-title")).toHaveText("Ningún tipo encaja claro");
    await expect(page.locator("#vtype-title")).toBeFocused();
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Hoy cantas con comodidad entre Do2 y Fa♯2");
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    await page.locator('#vtype [data-vt="copy"]').click();
    await expect(page.locator("#vtype-share-status")).toHaveText("Texto copiado.");
    const copied = await page.evaluate(() => window.__copied);
    expect(copied).toMatch(/^Mi rango cómodo hoy: Do2–Fa♯2\./);
    expect(copied).not.toMatch(/bajo|barítono|tenor|contralto|mezzo|soprano/i);
    expect(await events(page)).toEqual([["finder_open", { via: "app" }], ["finder_done", { via: "app" }], ["finder_share", { how: "copy", via: "app" }]]);
    expect(errors).toEqual([]);
  });

  test("a result from another day is shown, drawn and shared with its own date, never as today's", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE], share: "text" });
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-k").first()).toContainText("El 1 oct 2026 tu voz se parecía a");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("Rango cómodo ese día");
    const card = await page.evaluate(() => {
      const c = window.VTVoiceFinder.shareCard();
      return [c.kicker, c.date, c.file];
    });
    expect(card).toEqual(["Mi voz se parecía a", "1 oct 2026", "mi-voz-2026-10-01.png"]);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    await page.locator('#vtype [data-vt="share"]').click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    const text = await page.evaluate(() => window.__shared[0].text);
    expect(text).toMatch(/^El 1 oct 2026 mi voz se parecía a barítono o bajo/);
    expect(text).not.toMatch(/\bhoy\b/);
    await expect(page.locator("#vtype .vtype-honest")).toContainText("El 1 oct 2026 tu voz se movía con más comodidad entre La2 y Fa4");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Ese patrón se parecía al de las voces");
    await expect(page.locator("#vtype .vtype-honest")).not.toContainText(/\bHoy\b/);
  });

  test("one name first (medium) says why it comes first, never that the names cannot be told apart", async ({ page }) => {
    const medium = Object.assign({}, STORED_BARITONE, { confidence: "medium", at: Date.now() });
    await boot(page, { stored: [medium] });
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-name-alt")).toContainText("también cerca de bajo");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Ponemos barítono delante porque tienes clases");
    await expect(page.locator("#vtype .vtype-honest")).not.toContainText("no podemos distinguir entre ellas");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("Hoy tu voz se mueve");
    await expect(page.locator("#vtype .vtype-share .vtype-note")).toContainText("si quieres, los nombres");
    // Control: the same result at low confidence says the names cannot be told apart.
    await page.evaluate(() => {
      const list = JSON.parse(localStorage.getItem("vt_voice_type_v1"));
      list[0].confidence = "low";
      localStorage.setItem("vt_voice_type_v1", JSON.stringify(list));
    });
    await page.locator('#vtype .vtype-actions [data-vt="close"]').click();
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-honest")).toContainText("no podemos distinguir entre ellas");
  });

  test("a double tap on Share shares once and downloads nothing", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE], share: "slow" });
    let downloads = 0;
    page.on("download", () => (downloads += 1));
    await openFinder(page);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    const share = page.locator('#vtype [data-vt="share"]');
    await share.click();
    await share.click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__shareCalls), "the second tap never reached the share sheet").toBe(1);
    expect(downloads).toBe(0);
    await expect(page.locator("#vtype-share-status")).not.toContainText("descargada");
  });

  test("after the names toggle, Share and Download wait for the new image", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE], share: "files" });
    await openFinder(page);
    await expect(page.locator('#vtype [data-vt="share"]')).toBeEnabled({ timeout: 5000 });
    // A slow phone: each new image takes 700 ms more to come back to the page.
    await page.evaluate(() => {
      const S = window.VTVoiceShare;
      const prepare = S.prepare;
      S.prepare = (card) => prepare(card).then((b) => new Promise((r) => setTimeout(() => r(b), 700)));
    });
    await page.locator('#vtype [data-vt="label"]').click();
    await expect(page.locator('#vtype [data-vt="share"]')).toBeDisabled();
    await expect(page.locator('#vtype [data-vt="download"]')).toBeDisabled();
    await expect(page.locator('#vtype [data-vt="copy"]')).toBeEnabled();
    await expect(page.locator('#vtype [data-vt="share"]')).toBeEnabled({ timeout: 8000 });
    await page.locator('#vtype [data-vt="share"]').click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    expect(await page.evaluate(() => window.__shared[0].keys)).toEqual(["files"]);
  });

  test("an image the browser's toBlob never hands back is still made and shared", async ({ page }) => {
    // Chromium encodes toBlob in idle time; a page that is never idle can wait for ever.
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.toBlob = function () {};
    });
    await boot(page, { stored: [STORED_BARITONE], share: "files" });
    await openFinder(page);
    await expect(page.locator('#vtype [data-vt="share"]')).toBeEnabled({ timeout: 6000 });
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    await page.locator('#vtype [data-vt="share"]').click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    const sent = await page.evaluate(() => window.__shared[0]);
    expect([sent.keys, sent.files[0].type]).toEqual([["files"], "image/png"]);
    expect(sent.files[0].size).toBeGreaterThan(20000);
  });

  test("a copy the browser refuses shows the sentence, selected, to copy by hand", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE], clip: "deny" });
    await openFinder(page);
    await page.locator('#vtype [data-vt="copy"]').click();
    await expect(page.locator("#vtype-share-status")).toHaveText("No se pudo copiar. Selecciona el texto y cópialo:");
    const box = page.locator("#vtype-share-text");
    await expect(box).toBeVisible();
    await expect(box).toBeFocused();
    const [value, selected] = await box.evaluate((b) => [b.value, b.value.slice(b.selectionStart, b.selectionEnd)]);
    expect(value).toContain("barítono o bajo");
    expect(selected).toBe(value);
  });

  test("where only text can be shared, the text goes; copying gives the same sentence; names can be left off", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE], share: "text" });
    await openFinder(page);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    await page.locator('#vtype [data-vt="share"]').click();
    await page.waitForFunction(() => window.__shared.length === 1, null, { timeout: 5000 });
    const sent = await page.evaluate(() => window.__shared[0]);
    expect(sent.keys).toEqual(["text"]);
    expect(sent.text).toContain("barítono o bajo");
    expect(sent.text).toContain("no un diagnóstico; aún no se ha medido cuántas veces coincide con un profesor de canto");
    expect(sent.text).toMatch(/\/voz\/$/);
    await page.locator('#vtype [data-vt="copy"]').click();
    await expect(page.locator("#vtype-share-status")).toHaveText("Texto copiado.");
    expect(await page.evaluate(() => window.__copied)).toBe(sent.text);
    const before = await page.locator("#vtype-preview img").getAttribute("src");
    await page.locator('#vtype [data-vt="label"]').click();
    await expect(page.locator('#vtype [data-vt="label"]')).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#vtype-preview img")).not.toHaveAttribute("src", before);
    await page.locator('#vtype [data-vt="copy"]').click();
    await page.waitForFunction((t) => window.__copied !== t, sent.text, { timeout: 5000 });
    const bare = await page.evaluate(() => window.__copied);
    expect(bare).not.toMatch(/barítono|bajo/i);
    expect(bare).toContain("La2–Fa4");
  });

  test("with no share sheet the image downloads; a cancelled share says nothing", async ({ page, browser }) => {
    await boot(page, { stored: [STORED_BARITONE], share: "none" });
    await openFinder(page);
    await expect(page.locator("#vtype-preview img")).toHaveCount(1);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator('#vtype [data-vt="share"]').click()]);
    expect(dl.suggestedFilename()).toMatch(/^mi-voz-\d{4}-\d{2}-\d{2}\.png$/);
    await expect(page.locator("#vtype-share-status")).toContainText("Imagen descargada");
    const [dl2] = await Promise.all([page.waitForEvent("download"), page.locator('#vtype [data-vt="download"]').click()]);
    expect(dl2.suggestedFilename()).toMatch(/\.png$/);

    const other = await browser.newPage();
    await boot(other, { stored: [STORED_BARITONE], share: "abort" });
    await recordEvents(other);
    await openFinder(other);
    await expect(other.locator("#vtype-preview img")).toHaveCount(1);
    await other.locator('#vtype [data-vt="share"]').click();
    await other.waitForTimeout(400);
    await expect(other.locator("#vtype-share-status")).toHaveText("");
    expect(await events(other), "a cancelled share is not counted as one").toEqual([["finder_open", { via: "app" }]]);
    await other.close();
  });

  test("reading order: a screen reader meets the result's parts in the order they sit on screen, phone and laptop", async ({ browser }) => {
    for (const [width, lang] of [[320, "es"], [390, "en"], [1280, "es"]]) {
      const page = await browser.newPage({ viewport: { width, height: 800 } });
      await boot(page, { stored: [STORED_BARITONE], lang });
      await openFinder(page);
      await expect(page.locator("#vtype-preview img")).toHaveCount(1);
      const result = await readingOrderFaults(page);
      expect(result.n, `control: the result's blocks are found at ${width} px`).toBeGreaterThan(20);
      expect(result.out, `${width} px`).toEqual([]);
      await page.locator('#vtype [data-vt="retake"]').first().click();
      const intro = await readingOrderFaults(page);
      expect(intro.n, "control: the intro's blocks are found").toBeGreaterThan(8);
      expect(intro.out, `${width} px intro`).toEqual([]);
      await page.close();
    }
  });

  test("on a 320 px phone every control of the result is at least 44 px and nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await boot(page, { stored: [STORED_BARITONE] });
    await openFinder(page);
    expect(await smallControls(page)).toEqual([]);
    const wide = await page.evaluate(() => {
      const b = document.querySelector("#vtype-body");
      return b.scrollWidth - b.clientWidth;
    });
    expect(wide).toBeLessThanOrEqual(0);
  });
});

/*
 * Has a teacher placed your voice? (docs/66 §17). Under a result this dialog just measured, an adult may send the
 * type a teacher gave them with the take's notes; the worker checks and weighs it and serves the anchors back.
 * Each test names the wrong behaviour it would let through (`node qa/mutate.mjs voicefinder`, VF48–VF59).
 */
test.describe("the teacher question and the served anchors", () => {
  /** Statistics that leave, as for a visitor who said yes (the suite's browser is automated, so they never do). */
  const statsOn = (page) => page.evaluate(() => (window.VTAnalytics.remoteState = () => ({ sending: true, reason: null, optedOut: false })));
  const labels = async (page) => (await events(page)).filter(([n]) => n === "finder_label").map(([, p]) => p);
  const half = (v) => Math.round(v * 2) / 2;
  const TEACH = "#vtype .vtype-teach";

  /** A take with only the two held notes sung, the quickest that measures a band. */
  async function quickTake(page, singer, age = "25+", training = "none", changing = false) {
    await answer(page, age, training);
    if (changing) await page.locator('#vtype [data-vt="flag"][data-group="changing"]').click();
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, singer, ["speak", "glide", "song"]);
    await expectMeasured(page);
  }

  /**
   * The take's notes are played in real time, so on a busy runner the two held notes can come out too short to
   * measure a band. classify() then returns "insufficient" (or no result is stored), and the next step waited 60 s for a question that was
   * never coming (main 4607df7 and PR #93, browser (6)). Fail here instead, naming what the take produced. Any
   * measured status passes: an under-16 or changing-voice take is "developing" by design.
   */
  async function expectMeasured(page) {
    const r = (await state(page)).result || {};
    expect(["labelled", "unclear", "developing"], `the take produced status "${r.status}" (band ${JSON.stringify(r.band)}); on CI this means the played notes were not measured, not that the finder is broken`).toContain(r.status);
    return r;
  }

  /** As expectMeasured, and the result is one the teacher question is asked under ("labelled" or "unclear"). */
  async function expectAsks(page) {
    const r = await expectMeasured(page);
    expect(["labelled", "unclear"], `an adult take with a measured band produced status "${r.status}", which never asks`).toContain(r.status);
  }

  const NOISY_STEP = "Se oía mucho sonido de fondo";
  const NOISY_RESULT = "Parte de la prueba se grabó con mucho sonido de fondo";
  const NOISY_SHORT = "Se oía mucho sonido de fondo, y eso puede haber tapado tus notas.";

  /**
   * A baritone's take with a fan `db` under the voice (−30 dBFS) on the high note only, running from before the note
   * to after it. Every step is checked as it ends: the high one says so and puts Repeat first and focused; the quiet
   * ones (the low note is sung, the control) say nothing of the room and keep Next first. Both notes are held
   * `hold` s (the helper's 1.5 when not given; HELD_SEC where the take must be measured). Returns the result.
   */
  async function takeOverFan(page, db, hold) {
    await boot(page);
    await statsOn(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    for (const step of STEPS) {
      await waitPhase(page, step, "listening");
      if (step === "high") await page.evaluate((d) => window.__room(d), db);
      if (step === "low" || step === "high") await page.evaluate(([w, s, h]) => window.__sing(w, s, h), ["baritone", step, hold]);
      else await page.locator('#vtype [data-vt="done"]').click();
      await waitPhase(page, step, "done", 45000);
      const first = page.locator("#vtype-step-actions button").first();
      if (step === "high") {
        await expect(page.locator("#vtype-status"), `a fan ${db} dB under the voice is named`).toContainText(NOISY_STEP);
        await expect(first).toHaveAttribute("data-vt", "redo");
        await expect(first).toHaveClass(/btn-primary/);
        await expect(first).toBeFocused();
        await expect(page.locator('#vtype-step-actions [data-vt="next"]')).not.toHaveClass(/btn-primary/);
        await page.evaluate(() => window.__room(null));
      } else {
        await expect(page.locator("#vtype-status"), `${step}: a quiet room says nothing of it`).not.toContainText(NOISY_STEP);
        await expect(first).toHaveAttribute("data-vt", "next");
      }
      await page.locator('#vtype [data-vt="next"]').click();
    }
    await page.waitForFunction(() => window.VTVoiceFinder.state().screen === "result", null, { timeout: 10000 });
    return (await state(page)).result;
  }

  /**
   * A result heard over a fan: the caution its status calls for and never the teacher question. A measured one is
   * kept with its caution; one too short to estimate is not kept at all (keep() stores measured results only).
   */
  async function expectWarned(page, r) {
    expect(r.noisy, "the take is marked noisy").toBe(true);
    const short = r.status === "insufficient";
    if (short) {
      await expect(page.locator("#vtype .vtype-noisy")).toHaveText(NOISY_SHORT);
      await expect(page.locator("#vtype"), "no estimate is promised where there is none").not.toContainText("primera estimación");
    } else {
      await expect(page.locator("#vtype .vtype-noisy")).toContainText(NOISY_RESULT);
    }
    await expect(page.locator(TEACH), "a noisy take never asks for the teacher's type").toHaveCount(0);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("vt_voice_type_v1")));
    if (short) expect(kept, "a take too short to estimate is not kept").toBeNull();
    else expect(kept[0].noisy, "the caution is kept with the result").toBe(true);
  }

  test("over a loud fan a step says so and puts Repeat first; the result carries the caution and never asks", async ({ page }) => {
    // Wrong behaviours: no word of the room; Next still first; the caution lost from the result or from what is
    // kept; the teacher asked under a take whose notes the room may have moved (docs/66 §20). The fan is 10 dB
    // under the voice: docs/66 §20's 10 dB row, where every take is warned and pink noise changes no answer. The
    // step reads 12 to 13.4 dB, under the 15 dB line. At 5 dB the note can split (the next test).
    const r = await takeOverFan(page, 10, HELD_SEC);
    await expectAsks(page);
    await expectWarned(page, r);
    // Reopened from storage, the result still says so.
    await page.locator('#vtype .vtype-actions [data-vt="close"]').click();
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-noisy")).toBeVisible();
  });

  test("over a loud fan 5 dB under the voice the held note may split: whichever result comes, it is warned, never asks, and names no other type", async ({ page }) => {
    // The harder case, pinned (docs/issues/nightly-flakes-2026-12.md, 24). The fan's unvoiced frames can split the
    // 1.5 s high note under the 1 s the finder needs (1.11 s left at worst in 28 runs here, under it once on CI):
    // then "too short to estimate", which must name the room and promise no estimate. Otherwise the note measures,
    // and the result must carry the caution. Wrong behaviours, either way: no word of the room, the teacher asked, or
    // a type other than the singer's named (a split shortens the note; it does not move it).
    const r = await takeOverFan(page, 5);
    expect(["insufficient", "labelled", "unclear"], `status "${r.status}"`).toContain(r.status);
    await expectWarned(page, r);
    if (r.status === "labelled") expect(r.candidates, "a type named over the fan is the singer's").toContain("baritone");
  });

  test("a fan as loud as the voice on the high note: too short to estimate, the room named as the cause, no type", async ({ page }) => {
    // Wrong behaviours: a type named from a note the fan hid; the caution that promises "a first estimate" under a
    // screen with none (VF76, live); no word of the room. At 0 dB the note never measured in 6 of 6 runs here.
    const r = await takeOverFan(page, 0);
    expect(r.status, `band ${JSON.stringify(r.band)}`).toBe("insufficient");
    expect(r.band.high, "the high note was not measured").toBeNull();
    await expectWarned(page, r);
    await expect(page.locator("#vtype-title")).toHaveText("Necesitamos oír un poco más");
  });

  test("a kept take too short to estimate, heard over a loud fan, names the room as the cause and promises no estimate", async ({ page }) => {
    // Wrong behaviour: the result's caution ("take this as a first estimate") under a screen that has no
    // estimate; or no word of the room. The control is the same take kept without the flag.
    const take = (noisy) => [{ status: "insufficient", band: { low: 52, high: 55 }, noisy, at: Date.now() }];
    await boot(page, { stored: take(true) });
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-noisy")).toHaveText("Se oía mucho sonido de fondo, y eso puede haber tapado tus notas.");
    await expect(page.locator("#vtype")).not.toContainText("primera estimación");
    const quiet = await page.context().newPage();
    await boot(quiet, { stored: take(false) });
    await openFinder(quiet);
    await expect(quiet.locator("#vtype .vtype-lead")).toBeVisible();
    await expect(quiet.locator("#vtype .vtype-noisy")).toHaveCount(0);
  });


  test("after a measured take, the teacher's type goes with the take's notes, once; a kept result never asks", async ({ page }) => {
    // Wrong behaviours: no question; a send with nothing chosen; the label without the notes, or with them finer
    // than half a semitone; a second send; the question again under a result reopened from storage.
    // The whole five-step take plays in real time, so it gets the 150 s that "through the five steps" gives the
    // same take: the steps' own limits add up to 94 s (15 + 24 + 15 + 15 + 25, js/voice-finder.js), over the
    // 60 s default before setup. CI takes 46 to 49 s; a step that ran to its limit on Dec 23 timed out at 60 s.
    // A stuck step still goes red at its own 15 or 45 s wait (waitPhase), which names the step.
    test.setTimeout(150000);
    await boot(page);
    await recordEvents(page);
    await statsOn(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "baritone");
    await expectAsks(page);
    const s = await state(page);
    // The break the result names, as the result screen states it (a siren heard under load may name none: then none goes).
    const brk = await page.evaluate((r) => window.VTVoiceType.shiftNote(r), s.result);
    await expect(page.locator(TEACH)).toBeVisible();
    await expect(page.locator(TEACH)).toContainText("Si un profesor o director de coro te dijo tu tipo de voz");
    expect(await smallControls(page), "every control of the question, the type list too, is at least 44 px").toEqual([]);
    // The hidden field: out of the tab order and the accessibility tree, and off screen.
    await expect(page.locator("#vtype-hp")).toHaveAttribute("tabindex", "-1");
    await expect(page.locator("#vtype .vtype-hp")).toHaveAttribute("aria-hidden", "true");
    expect(await page.locator("#vtype-hp").evaluate((el) => el.getBoundingClientRect().right)).toBeLessThan(0);
    // Nothing chosen: it says so, and focus goes to the type.
    await page.locator('#vtype [data-vt="teach"]').click();
    await expect(page.locator("#vtype-teach-need")).toBeVisible();
    await expect(page.locator("#vtype-teach-type")).toBeFocused();
    await page.locator("#vtype-teach-type").selectOption("baritone");
    // A language switch redraws the result: the type chosen so far stays chosen.
    await page.evaluate(() => window.VTI18n.setLang("en"));
    await expect(page.locator(TEACH)).toContainText("If a teacher or choir director told you your voice type");
    await expect(page.locator("#vtype-teach-type")).toHaveValue("baritone");
    await page.evaluate(() => window.VTI18n.setLang("es"));
    await expect(page.locator("#vtype-teach-type")).toHaveValue("baritone");
    await page.locator('#vtype [data-vt="teach"]').click();
    await expect(page.locator('#vtype [data-vt="teachsrc"]').first()).toBeFocused();
    expect(await labels(page), "nothing goes until both are chosen").toEqual([]);
    await expect(page.locator("#vtype-teach-need"), "only the type is chosen: the line still says what is missing").toBeVisible();
    await page.locator('#vtype [data-vt="teachsrc"][data-value="teacher"]').click();
    await expect(page.locator('#vtype [data-vt="teachsrc"][data-value="teacher"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#vtype-teach-need"), "both chosen: nothing is missing any more").toBeHidden();
    await page.locator('#vtype [data-vt="teach"]').click();
    const sent = await labels(page);
    expect(sent.length).toBe(1);
    const { ms, pick, ...rest } = sent[0];
    expect(rest).toEqual({
      type: "baritone",
      src: "teacher",
      when: "after",
      low: half(s.result.band.low),
      high: half(s.result.band.high),
      center: half(s.result.center),
      speak: half(s.result.speak),
      brk: Number.isFinite(brk) ? half(brk) : undefined
    });
    expect(rest.low).toBe(45);
    expect(rest.high).toBe(65);
    expect(ms, "from Start to Send: the five steps took seconds").toBeGreaterThan(5000);
    expect(pick).toBeGreaterThanOrEqual(0);
    expect(pick).toBeLessThan(ms);
    await expect(page.locator("#vtype-teach-done")).toBeFocused();
    await expect(page.locator("#vtype-teach-done")).toHaveText("Gracias. Cuenta junto con muchas otras respuestas; ninguna sola cambia la prueba.");
    await expect(page.locator('#vtype [data-vt="teach"]')).toHaveCount(0);
    // The kept result, reopened, measured nothing new: it does not ask.
    await page.keyboard.press("Escape");
    await openFinder(page);
    await expect(page.locator("#vtype .vtype-name")).toBeVisible();
    await expect(page.locator(TEACH)).toHaveCount(0);
    expect((await labels(page)).length).toBe(1);
  });

  test("a type picked by hand before the take is sent as said before the result; changed after it, as after", async ({ page }) => {
    // Wrong behaviours: a hand pick asking (nothing was measured), the earlier pick not offered, a centre sent for
    // a take with no song (the band's midpoint is not a song), and a type changed on the result screen counted as
    // blind to it.
    await boot(page);
    await recordEvents(page);
    await statsOn(page);
    await openFinder(page);
    // An adult who said so: only the hand pick itself stands between this result and the question.
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="manual"]').click();
    await page.locator('#vtype [data-vt="pick"][data-type="tenor"]').click();
    await expect(page.locator("#vtype .vtype-name")).toBeVisible();
    await expect(page.locator(TEACH), "a hand pick measured nothing to set the type against").toHaveCount(0);
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await quickTake(page, "tenor");
    await expect(page.locator(TEACH)).toContainText("Antes de la prueba elegiste tenor");
    await expect(page.locator("#vtype-teach-type")).toHaveValue("tenor");
    await page.locator('#vtype [data-vt="teachsrc"][data-value="self"]').click();
    await page.locator('#vtype [data-vt="teach"]').click();
    let sent = await labels(page);
    expect(sent.map((p) => [p.type, p.src, p.when])).toEqual([["tenor", "self", "before"]]);
    expect(sent[0], "no song, so no centre").not.toHaveProperty("center");
    // Picked by hand again, then changed on the result screen: the singer had seen the result.
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await page.locator('#vtype [data-vt="manual"]').click();
    await page.locator('#vtype [data-vt="pick"][data-type="tenor"]').click();
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await quickTake(page, "tenor");
    await page.locator("#vtype-teach-type").selectOption("baritone");
    await page.locator('#vtype [data-vt="teachsrc"][data-value="teacher"]').click();
    await page.locator('#vtype [data-vt="teach"]').click();
    sent = await labels(page);
    expect(sent.map((p) => [p.type, p.src, p.when])).toEqual([["tenor", "self", "before"], ["baritone", "teacher", "after"]]);
  });

  test("a filled hidden field is thanked like anyone and sends nothing", async ({ page }) => {
    // Wrong behaviour: a script that fills every field it finds sends its label.
    await boot(page);
    await recordEvents(page);
    await statsOn(page);
    await openFinder(page);
    await quickTake(page, "baritone");
    await page.locator("#vtype-hp").evaluate((el) => (el.value = "http://spam.example"));
    await page.locator("#vtype-teach-type").selectOption("bass");
    await page.locator('#vtype [data-vt="teachsrc"][data-value="teacher"]').click();
    await page.locator('#vtype [data-vt="teach"]').click();
    await expect(page.locator("#vtype-teach-done")).toBeVisible();
    expect(await labels(page)).toEqual([]);
    expect((await events(page)).map(([n]) => n), "control: the take itself was counted").toContain("finder_done");
  });

  for (const [why, age, stats, changing] of [
    ["under 16", "u16", true, false],
    ["an age not given", "none", true, false],
    ["a voice still changing (an adult on hormone treatment)", "25+", true, true],
    ["statistics that do not leave (no consent, the switch off, or a privacy signal)", "25+", false, false]
  ]) {
    test(`never asked: ${why}`, async ({ page }) => {
      // Wrong behaviours: a child's, an unknown age's or a changing voice's take sent; a Send that sends nothing pretending to.
      await boot(page);
      await recordEvents(page);
      if (stats) await statsOn(page);
      await openFinder(page);
      await quickTake(page, "baritone", age, "none", changing);
      const s = await state(page);
      expect(["labelled", "unclear", "developing"], "control: a band was measured").toContain(s.result.status);
      await expect(page.locator("#vtype .vtype-share")).toBeVisible();
      await expect(page.locator(TEACH)).toHaveCount(0);
    });
  }

  test("the finder asks the worker once a page, with nothing of the visitor, and scores with what it serves", async ({ page }) => {
    // Wrong behaviours: the served anchors fetched and never used; asked on every open; sent with a cookie, an id or
    // a query; a browser nobody sits at asking at all.
    const seen = [];
    await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
    await page.route("**/v1/voice-type/calibration*", async (route) => {
      const req = route.request();
      seen.push({ method: req.method(), url: req.url(), cookie: (await req.allHeaders()).cookie || null });
      const body = await page.evaluate(() => {
        const a = JSON.parse(JSON.stringify(window.VTVoiceType.ANCHORS));
        a.low[2] = 46;
        return { ok: true, version: 1, anchors: a };
      });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    });
    await boot(page);
    expect(seen, "nothing is asked before the finder opens").toEqual([]);
    await openFinder(page);
    await page.waitForFunction(() => window.VTVoiceType.anchors().low[2] === 46);
    await page.keyboard.press("Escape");
    await openFinder(page);
    await page.waitForTimeout(300);
    expect(seen.length, "once a page").toBe(1);
    expect(seen[0].method).toBe("GET");
    expect(new URL(seen[0].url).search).toBe("");
    expect(seen[0].cookie).toBeNull();
  });

  for (const [why, status, low] of [
    ["a worker not yet redeployed (404)", 404, 46],
    ["an anchor past the three-semitone trust region", 200, 44.5]
  ]) {
    test(`the literature's anchors stay for ${why}`, async ({ page }) => {
      let asked = 0;
      await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
      await page.route("**/v1/voice-type/calibration*", async (route) => {
        asked += 1;
        const body = await page.evaluate((l) => {
          const a = JSON.parse(JSON.stringify(window.VTVoiceType.ANCHORS));
          a.low[2] = l;
          return { ok: true, version: 1, anchors: a };
        }, low);
        // The 404 carries a body that would pass, as a proxy's cached page might: only a 2xx answer is read.
        await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      });
      await boot(page);
      await openFinder(page);
      await expect.poll(() => asked).toBe(1);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => window.VTVoiceType.anchors().low[2])).toBe(48);
    });
  }

  test("a browser nobody sits at asks the worker nothing", async ({ page }) => {
    let asked = 0;
    await page.route("**/v1/voice-type/calibration*", (route) => {
      asked += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await boot(page);
    await openFinder(page);
    await page.waitForTimeout(500);
    expect(asked).toBe(0);
  });
});

/*
 * The anonymous counts (docs/66 §22): a singer's first quiet test adds its first type and its span, with nothing
 * else; once the counts rest on 1,000 results the result sets the type and the range against them. Each test names
 * the wrong behaviour it would let through (`node qa/mutate.mjs voicefinder-tail`, VF77 on).
 */
test.describe("the anonymous counts", () => {
  const statsOn = (page) => page.evaluate(() => (window.VTAnalytics.remoteState = () => ({ sending: true, reason: null, optedOut: false })));
  /** Let the finder talk to the worker, and keep every count it posts. Routed after boot, so asked before boot's. */
  async function watchCounts(page, shares) {
    const posts = [];
    await page.route("**/v1/voice-type/counts*", async (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const headers = await req.allHeaders();
        posts.push({ body: req.postData(), type: headers["content-type"] || "", cookie: headers.cookie || null, url: req.url() });
        return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true,"added":1}' });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(shares || { v: 1, min: 1000, n: null, types: null, spans: null }) });
    });
    return posts;
  }
  /** A take with only the two held notes sung, as the teacher question's tests take it. */
  async function quickTake(page) {
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "baritone", ["speak", "glide", "song"]);
    const r = (await state(page)).result || {};
    expect(["labelled", "unclear"], `the take produced status "${r.status}"; on CI this means the played notes were not measured`).toContain(r.status);
    return r;
  }

  test("a first quiet test with statistics on adds one count, its type and span only; the retake adds none", async ({ page }) => {
    // Wrong behaviours: the count carries the browser id, a day or a note; it is sent as an event; it is sent with
    // a cookie or a query; every retake counts again.
    await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
    await boot(page);
    const posts = await watchCounts(page);
    await statsOn(page);
    await openFinder(page);
    const r = await quickTake(page);
    await expect.poll(() => posts.length).toBe(1);
    const body = JSON.parse(posts[0].body);
    expect(Object.keys(body).sort()).toEqual(["span", "type", "v"]);
    expect(body).toEqual({ v: 1, type: r.status === "labelled" ? r.candidates[0] : "unclear", span: Math.round(r.band.high) - Math.round(r.band.low) });
    expect(posts[0].type).toMatch(/^text\/plain/);
    expect(posts[0].cookie).toBeNull();
    expect(new URL(posts[0].url).search).toBe("");
    await page.locator('#vtype [data-vt="retake"]').first().click();
    await quickTake(page);
    await page.waitForTimeout(500);
    expect(posts.length, "a retake is not a first test").toBe(1);
  });

  for (const [why, stats, stored, calib] of [
    ["statistics that do not leave", false, null, true],
    ["a test kept from before, which was the first", true, [STORED_BARITONE], true],
    ["a browser nobody sits at, even with statistics on", true, null, false]
  ]) {
    test(`no count with ${why}`, async ({ page }) => {
      if (calib) await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
      await boot(page, { stored });
      const posts = await watchCounts(page);
      if (stats) await statsOn(page);
      await openFinder(page);
      if (stored) await page.locator('#vtype [data-vt="retake"]').first().click();
      await quickTake(page);
      await page.waitForTimeout(500);
      expect(posts).toEqual([]);
    });
  }

  /** Counts as a worker with 1,200 results serves them: baritones 30 %, ranges of 12, 20 and 24 semitones. */
  function served() {
    const below = new Array(31).fill(0);
    const at = new Array(31).fill(0);
    at[6] = 10;
    at[14] = 50;
    at[18] = 40;
    for (let i = 7; i < 31; i += 1) below[i] = below[i - 1] + at[i - 1];
    return { v: 1, min: 1000, n: 1200, types: { bass: 5, baritone: 30, tenor: 20, contralto: 10, mezzo: 20, soprano: 10, unclear: 5 }, spans: { from: 6, below, at } };
  }

  test("once the counts rest on 1,000 results, a kept result gains its type's share and its range against tests here", async ({ page }) => {
    // Wrong behaviours: the shares never shown on a result already on screen when they arrive; the range still set
    // against the other app's tests; the type's share missing or for the wrong type. The kept baritone spans 45 to
    // 65, 20 semitones: 10 % of the served tests were narrower.
    await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
    await boot(page, { stored: [STORED_BARITONE] });
    await watchCounts(page, served());
    await openFinder(page);
    const facts = page.locator("#vtype .vtype-facts");
    await expect(facts).toContainText("más amplio que el 10 % de 1200 primeras pruebas hechas aquí");
    await expect(facts).toContainText("Barítono salió primero en el 30 % de 1200 primeras pruebas hechas aquí");
    await expect(facts).not.toContainText("otra app de móvil");
    await expect(page.locator("#vtype-title"), "focus stays on the result's title").toBeFocused();
  });

  test("before 1,000 results the range stays against the other app's tests and no type's share shows", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("vt_calib_e2e", "1"));
    await boot(page, { stored: [STORED_BARITONE] });
    let asked = 0;
    await page.route("**/v1/voice-type/counts*", (route) => {
      asked += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...served(), n: 999 }) });
    });
    await openFinder(page);
    await expect.poll(() => asked).toBe(1);
    await page.waitForTimeout(300);
    const facts = page.locator("#vtype .vtype-facts");
    await expect(facts).toContainText("más amplio que al menos el 53 % de 8867 pruebas de rango hechas con otra app de móvil (2026)");
    await expect(facts).not.toContainText("primeras pruebas hechas aquí");
  });
});

test.describe("a phone that stalls in the middle of a held note", () => {
  test.setTimeout(90000);

  /** Into the finder as an adult and on to `step`, each step before it ended with "Listo" and nothing sung. */
  async function toStep(page, step) {
    await boot(page);
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    for (const s of STEPS.slice(0, STEPS.indexOf(step))) {
      await waitPhase(page, s, "listening");
      await page.locator('#vtype [data-vt="done"]').click();
      await waitPhase(page, s, "done");
      await page.locator('#vtype [data-vt="next"]').click();
    }
    await waitPhase(page, step, "listening");
  }

  /** Sing `step` held `hold` s and stall the page `ms` from `atSec` into the take; returns the stall as it happened. */
  async function singWithStall(page, step, hold, atSec, ms) {
    return page.evaluate(([s, h, at, m]) => {
      window.__sing("baritone", s, h);
      return window.__stall(at, m);
    }, [step, hold, atSec, ms]);
  }

  const LOW_DONE = "Tu nota grave cómoda: La2.";
  const HELD_NONE = "No oímos una nota sostenida un segundo.";
  const STALLED = "Tu dispositivo se detuvo un momento mientras cantabas y nos perdimos parte de la nota.";

  test("a stall of 0.8 s in the middle of the low note: the note still measures, with nothing to redo", async ({ page }) => {
    // The baritone slides down to La2 (45) and holds it 2 s, from 1.4 to 3.4 s into the take; the page draws nothing
    // from 2.0 to 2.8 s. Heard: about 0.6 s before the stall and 0.6 s after, 1.2 s in all. Wrong behaviour (main
    // before this change, docs/issues/nightly-flakes-2026-12.md §30): the stall ends the note, neither piece reaches
    // the second, and the singer hears that no held note was heard and is asked to sing it again.
    await toStep(page, "low");
    const stall = await singWithStall(page, "low", 2, 2.0, 800);
    expect(stall.from, `control: the stall began inside the held note (${JSON.stringify(stall)})`).toBeGreaterThan(1.7);
    expect(stall.to, "control: and ended before the note did, leaving under a second on either side").toBeLessThan(3.1);
    expect(stall.to - stall.from, "control: the page drew nothing for 0.8 s").toBeGreaterThan(0.75);
    await waitPhase(page, "low", "done", 30000);
    await expect(page.locator("#vtype-status")).toHaveText(LOW_DONE);
    await expect(page.locator("#vtype-now")).toHaveText("La2");
    const first = page.locator("#vtype-step-actions button").first();
    await expect(first).toHaveAttribute("data-vt", "next");
    await expect(first).toBeFocused();
  });

  test("a held note a long stall left unmeasured says the device paused and puts Repeat first; an empty one asks for the note", async ({ page }) => {
    // The control first: the low step ended with "Listo" before anything was sung. No note and no stall: the line
    // asks for a held note, and Repeat comes first because the line asks for it again.
    await toStep(page, "low");
    await page.locator('#vtype [data-vt="done"]').click();
    await waitPhase(page, "low", "done");
    await expect(page.locator("#vtype-status")).toContainText(HELD_NONE);
    await expect(page.locator("#vtype-status")).not.toContainText(STALLED);
    let first = page.locator("#vtype-step-actions button").first();
    await expect(first).toHaveAttribute("data-vt", "redo");
    await expect(first).toHaveClass(/btn-primary/);
    await page.locator('#vtype [data-vt="next"]').click();
    // The high note (Fa4, 65) held 1.5 s, from 1.4 to 2.9 s, and the page drawing nothing from 1.6 to 2.8 s: 1.2 s,
    // over the second a stall is bridged for, with about 0.3 s heard. Wrong behaviours: the line that tells the singer
    // no held note was heard (they may have held it well, and it asks them to push); Next first under a line that
    // asks for the note again.
    await waitPhase(page, "high", "listening");
    const stall = await singWithStall(page, "high", 1.5, 1.6, 1200);
    expect(stall.from, `control: the stall began inside the held note (${JSON.stringify(stall)})`).toBeGreaterThan(1.45);
    expect(stall.to - stall.from, "control: the page drew nothing for 1.2 s").toBeGreaterThan(1.15);
    await waitPhase(page, "high", "done", 30000);
    await expect(page.locator("#vtype-status")).toContainText(STALLED);
    await expect(page.locator("#vtype-status")).not.toContainText(HELD_NONE);
    first = page.locator("#vtype-step-actions button").first();
    await expect(first).toHaveAttribute("data-vt", "redo");
    await expect(first).toHaveClass(/btn-primary/);
    await expect(first).toBeFocused();
    await expect(page.locator('#vtype-step-actions [data-vt="next"]')).not.toHaveClass(/btn-primary/);
  });
});
