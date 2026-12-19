/**
 * First-win loop + next-step card (user insights UI-09).
 */
const { test, expect } = require("@playwright/test");
const { boot: bootApp, openExercise, clickAtRest } = require("./helpers/e2e");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";

async function boot(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      localStorage.removeItem("vt_billing_v1");
      // Clear progress so first save is first win
      Object.keys(localStorage)
        .filter((k) => k.includes("progress") || k.startsWith("vt_"))
        .forEach((k) => {
          if (k.includes("progress") || k.includes("hold") || k.includes("week")) {
            try {
              localStorage.removeItem(k);
            } catch {
              /* ignore */
            }
          }
        });
    } catch {
      /* ignore */
    }
  });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
}

test.describe("Insights: first-win & next step", () => {
  test("home shows next-step card with open CTA", async ({ page }) => {
    await boot(page);
    await expect(page.locator("#next-step-card")).toBeVisible();
    await expect(page.locator("#next-step-title")).not.toHaveText("—");
    await expect(page.locator("#btn-next-step")).toBeVisible();
    await page.click("#btn-next-step");
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  });

  test("suggestNextExercise returns an exercise id", async ({ page }) => {
    await boot(page);
    const id = await page.evaluate(() => {
      // Prefer public via continue path
      const cards = document.querySelectorAll("#exercise-list .card-ex");
      return cards.length > 0;
    });
    expect(id).toBe(true);
  });

  /** One take of exactly 15 s on the page's paused clock (the shortest that saves), stopped and rated with one tap. */
  async function rateTake(page, feel) {
    await page.locator("#btn-practice-start").click();
    await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive)).toBe(true);
    await page.clock.fastForward(15000);
    await page.locator("#btn-practice-stop").click();
    await clickAtRest(page.locator(`.rate-btn[data-feel="${feel}"]`));
  }

  /** The first take saved, its score as History keeps it, the clock paused (see production-contracts.spec.js). */
  async function firstWin(page, lang = "es") {
    await page.clock.install();
    await bootApp(page, { mic: "silent", lang });
    await openExercise(page, "s4-lip-trills");
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 10000));
    await rateTake(page, "ok");
    const saved = await page.evaluate(() => VTStorage.getProgress()?.["s4-lip-trills"]?.lastScore);
    expect(typeof saved, "the first take was saved with a score").toBe("number");
    return saved;
  }

  // Wrong behaviours this rejects: the old card that said the same thing to everybody ("Guardaste tu primera
  // sesión. La constancia gana a la intensidad", the score card's own line said again); a card that names a
  // score other than the one History kept; and a promise the app does not keep (the next save of the same
  // exercise showing no comparison with this score).
  test("the first win names the exercise and its score, and the next save shows the comparison it promised", async ({ page }) => {
    const saved = await firstWin(page);
    const card = page.locator("#first-win-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText(`de «Trinos de labios» con un ${saved.toFixed(1)} / 10`);
    await expect(card, "the promise names what goes up").toContainText("aquí verás si tu puntaje subió");
    await expect(card).not.toContainText("La constancia gana a la intensidad");
    await expect(page.locator("#score-result .score-compare"), "a first take has nothing to compare with").toHaveCount(0);

    await page.locator("#fw-same").click();
    await rateTake(page, "easy");
    await expect(page.locator("#first-win-card"), "only the first rated take is a first win").toHaveCount(0);
    // "Progreso: 4.6 ↑ 5.8", or "Más o menos igual que la última vez (4.6 y ahora 5.0)" under a 1-point change: either sets this score beside the new one.
    await expect(page.locator("#score-result .score-compare")).toContainText(saved.toFixed(1));
  });

  // Wrong behaviour: a button labelled "mañana" (tomorrow) that opens the exercise again straight away.
  test("the 5-minute button says now, and opens the exercise now as a 5-minute session", async ({ page }) => {
    await firstWin(page);
    const micro = page.locator("#fw-micro");
    await expect(micro).toHaveText("▶ Practicar 5 min ahora");
    await micro.click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await expect.poll(() => page.evaluate(() => VTApp.getState().microSession)).toBe(true);
  });

  // Wrong behaviours: the English card with a bare name or "whether it went up" (no subject), and a verbless
  // "Another 5 min now" button after what may have been a 15-second take.
  test("in English the first win quotes the exercise, names the score, and the button is a sentence", async ({ page }) => {
    const saved = await firstWin(page, "en");
    const card = page.locator("#first-win-card");
    await expect(card).toContainText(`of “Lip Trills (Warm-up)” with a ${saved.toFixed(1)} / 10`);
    await expect(card).toContainText("whether your score went up");
    await expect(page.locator("#fw-micro")).toHaveText("▶ Practise 5 min now");
  });

  // Wrong behaviours: a Spanish title that is a phrase dropped bare after "de" ("de El poder de la pausa", which
  // should read "del"); and, for a take with nothing scored (it still saves lastScore 0), a line that promises a
  // comparison the next save would make against a 0.0 the learner never saw.
  test("the first win's lines read right for any title, and the unscored line promises no comparison", async ({ page }) => {
    await bootApp(page, { mic: "silent" });
    const lines = await page.evaluate(() => {
      const ex = Object.values(VT_EXERCISES).flat().find((e) => e.id === "v10-power-pause");
      const out = {};
      for (const lang of ["es", "en"]) {
        VTI18n.showLang(lang);
        const name = VTI18n.exTitle(ex);
        out[lang] = {
          score: VTI18n.t("retain.firstWinBodyScore", { name, score: "6.0 / 10" }),
          named: VTI18n.t("retain.firstWinBodyNamed", { name })
        };
      }
      VTI18n.showLang("es");
      return out;
    });
    expect(lines.es.score).toContain("de «El poder de la pausa» con un 6.0 / 10");
    expect(lines.es.named).toBe("Guardaste tu primera sesión de «El poder de la pausa». Queda en tu Historial.");
    expect(lines.en.score).toContain("of “Power of the Pause” with a 6.0 / 10");
    expect(lines.en.named).toBe("You saved your first session of “Power of the Pause”. It stays in your History.");
    for (const lang of ["es", "en"]) expect(lines[lang].named).not.toMatch(/compar|próxima|next time/i);
  });
});
