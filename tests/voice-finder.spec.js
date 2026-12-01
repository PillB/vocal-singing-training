/**
 * "Descubre tu voz" (js/voice-finder.js, js/voice-type.js, js/voice-share.js; docs/66-VOICE-TYPE-FINDER.md).
 *
 * The microphone is a synthetic singer (tests/helpers/pitch-sim.js rendering the contours of
 * tests/helpers/voice-type-voices.cjs), played into the app's own practice engine, so every step hears a
 * voice of known pitch through the real detector. What is pinned here, each with the defect it would let
 * through (`node qa/mutate.mjs voicefinder`, VF1–VF12; the estimate's own rules are VTY1–VTY24):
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
 * - a deep link opens the finder; every control is at least 44 px on a 320 px phone.
 */
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { tapFloorLimit } = require("./helpers/tap-floor");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const SIM = fs.readFileSync(path.join(__dirname, "helpers", "pitch-sim.js"), "utf8");
const VOICES = fs.readFileSync(path.join(__dirname, "helpers", "voice-type-voices.cjs"), "utf8");
const STEPS = ["speak", "glide", "low", "high", "song"];

/** A labelled result as js/voice-type.js keeps it: names, band, date; nothing heard. */
const STORED_BARITONE = { status: "labelled", candidates: ["baritone", "bass"], confidence: "low", band: { low: 45, high: 65 }, center: 52, sung: true, shiftAt: 62.5, zone: "midLow", at: 1 };

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ lang?: string, stored?: object[], mic?: "sim"|"denied", share?: "files"|"text"|"none"|"abort", hash?: string }} o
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
    ({ mic, share }) => {
      let ac = null;
      let out = null;
      let src = null;
      window.__mics = 0;
      navigator.mediaDevices.getUserMedia = async () => {
        window.__mics += 1;
        if (mic === "denied") throw new DOMException("Permission denied", "NotAllowedError");
        ac = ac || new AudioContext();
        if (ac.state !== "running") await ac.resume().catch(() => {});
        out = ac.createMediaStreamDestination();
        return out.stream;
      };
      /** Sing one step of a singer from tests/helpers/voice-type-voices.cjs; returns its length in seconds. */
      window.__sing = (singer, step) => {
        const V = window.VTVoiceTypeVoices;
        const p = V.SINGERS[singer];
        const spec = V.simSpec(V[step](p), p.voice, 3);
        const sig = window.VTPitchSim.render(spec, ac.sampleRate);
        const buf = ac.createBuffer(1, sig.x.length, ac.sampleRate);
        buf.getChannelData(0).set(sig.x);
        if (src) src.stop();
        src = ac.createBufferSource();
        src.buffer = buf;
        src.connect(out);
        src.start();
        return spec.sec;
      };
      window.__shared = [];
      window.__copied = null;
      const nav = navigator;
      Object.defineProperty(nav, "clipboard", { configurable: true, value: { writeText: async (t) => (window.__copied = t) } });
      if (share === "none") {
        Object.defineProperty(nav, "share", { configurable: true, value: undefined });
        Object.defineProperty(nav, "canShare", { configurable: true, value: undefined });
        return;
      }
      Object.defineProperty(nav, "canShare", { configurable: true, value: (d) => share === "files" && !!(d && d.files) });
      Object.defineProperty(nav, "share", {
        configurable: true,
        value: async (d) => {
          if (share === "abort") throw new DOMException("cancelled", "AbortError");
          window.__shared.push({ keys: Object.keys(d).sort(), text: d.text || null, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) });
        }
      });
    },
    { mic: o.mic || "sim", share: o.share || "files" }
  );
  await page.goto(`${BASE}/?e2e${o.hash || ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTVoiceFinder && !!document.querySelector("#btn-voice-type") && !!window.VTApp?.getState?.().practice);
}

const state = (page) => page.evaluate(() => window.VTVoiceFinder.state());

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
      await page.evaluate(([w, s]) => window.__sing(w, s), [singer, step]);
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

/** Every visible control in the dialog that is smaller than the tap floor. */
async function smallControls(page) {
  const floor = tapFloorLimit(44);
  return page.evaluate((min) => {
    const out = [];
    document.querySelectorAll("#vtype button, #vtype summary").forEach((el) => {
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
    });
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await waitPhase(page, "speak", "listening");
    // While it listens, the finder holds the engine's callbacks (one microphone, never a second getUserMedia).
    expect(await page.evaluate(() => [window.VTApp.getState().practice.onFrame !== window.__onFrame, window.__mics])).toEqual([true, 1]);
    await runSteps(page, "baritone");
    expect(await page.evaluate(() => window.__mics), "the microphone was opened once for all five steps").toBe(1);
    const s = await state(page);
    expect(s.result.status).toBe("labelled");
    expect(s.result.candidates.length).toBeGreaterThanOrEqual(2);
    expect(s.result.candidates).toContain("baritone");
    expect(["baritone", "bass"]).toContain(s.result.candidates[0]);
    expect(Math.round(s.result.band.low)).toBe(45);
    expect(Math.round(s.result.band.high)).toBe(65);
    await expect(page.locator("#vtype-title")).toHaveAttribute("data-vt-names", new RegExp("baritone"));
    await expect(page.locator("#vtype .vtype-pill")).toHaveText("Provisional");
    await expect(page.locator("#vtype .vtype-facts")).toContainText("La2 – Fa4 (20 semitonos)");
    await expect(page.locator("#vtype .vtype-honest")).toContainText("no un diagnóstico");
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
    expect(Object.keys(kept[0]).sort()).toEqual(["at", "band", "candidates", "center", "confidence", "shiftAt", "status", "sung", "zone"]);
    // The engine is given back as it was.
    await page.locator('#vtype .vtype-actions [data-vt="close"]').click();
    const restored = await page.evaluate(() => {
      const e = window.VTApp.getState().practice;
      return { frame: e.onFrame === window.__onFrame, status: e.onStatus === window.__onStatus, running: !!e.running };
    });
    expect(restored).toEqual({ frame: true, status: true, running: false });
    // Home now says what was found; opening again shows the result, not the test.
    await expect(page.locator("#btn-voice-type")).toContainText("Tu voz hoy:");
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
    await openFinder(page);
    await answer(page, "25+", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "tenor", STEPS);
    const s = await state(page);
    expect(s.result.status).toBe("insufficient");
    await expect(page.locator("#vtype-title")).toHaveText("Necesitamos oír un poco más");
    await expect(page.locator("#vtype .vtype-share")).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("vt_voice_type_v1")), "nothing is kept").toBeNull();
    await page.locator('#vtype [data-vt="retake"]').click();
    await expect(page.locator("#vtype-title")).toHaveText("¿Qué tipo de voz tienes?");
  });

  test("under 16: a developing voice with its band and plan, never a name", async ({ page }) => {
    await boot(page);
    await openFinder(page);
    await answer(page, "u16", "none");
    await page.locator('#vtype [data-vt="begin"]').click();
    await runSteps(page, "tenor", ["speak", "glide", "song"]);
    const s = await state(page);
    expect(s.result.status).toBe("developing");
    expect(s.result.candidates || []).toEqual([]);
    expect(s.plan.id).toBe("vt-developing");
    await expect(page.locator("#vtype-title")).toHaveText("Voz en desarrollo");
    await expect(page.locator("#vtype [data-vt='label']")).toHaveCount(0);
    await expect(page.locator("#vtype .vtype-plan-speech")).toHaveCount(0);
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
    await page.locator('#vtype [data-vt="listen"]').click();
    await waitPhase(page, "glide", "listening");
    await expect(page.locator('#vtype [data-vt="tap"]')).toBeVisible();
  });

  test("a deep link opens the finder, and closing it clears the address", async ({ page }) => {
    await boot(page, { hash: "#tipo-de-voz" });
    await expect(page.locator("#vtype")).toBeVisible();
    await page.locator('#vtype [data-vt="close"]').first().click();
    await expect(page.locator("#vtype")).toBeHidden();
    expect(await page.evaluate(() => location.hash)).toBe("");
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

  test("Share sends the image alone where files can be shared; the lit keys are the band", async ({ page }) => {
    await boot(page, { stored: [STORED_BARITONE] });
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
    expect(sent.files[0].name).toMatch(/^mi-voz-\d{4}-\d{2}-\d{2}\.png$/);
    expect(sent.files[0].size).toBeGreaterThan(20000);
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
    expect(sent.text).toContain("no un diagnóstico");
    expect(sent.text).toMatch(/#tipo-de-voz$/);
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
    await openFinder(other);
    await expect(other.locator("#vtype-preview img")).toHaveCount(1);
    await other.locator('#vtype [data-vt="share"]').click();
    await other.waitForTimeout(400);
    await expect(other.locator("#vtype-share-status")).toHaveText("");
    await other.close();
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
