/**
 * The microphone notice tells each browser where its own control is (gap 17).
 * End to end: the page's user agent, the notice the learner reads. The words
 * themselves are checked against real user agents in
 * tests/node/mic-unblock.test.mjs; this checks the notice uses them.
 *
 * Wrong behaviour rejected: "toca el candado" for every browser, including
 * Chrome 117+ (two sliders, labelled "Ver información del sitio") and Safari on
 * an iPhone (the Page Menu button). Control: two browsers get two different
 * sentences, so a notice that ignores the user agent fails.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

const AGENTS = {
  "Chrome 131 on Windows": {
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    es: /Ver información del sitio, a la izquierda de la barra de direcciones/,
    en: /View site information, the button at the left of the address bar/
  },
  "Safari on an iPhone": {
    ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    es: /menú de la página.*Configuración del sitio web/,
    en: /Page Menu button.*Website Settings/
  }
};

for (const [name, a] of Object.entries(AGENTS)) {
  for (const lang of ["es", "en"]) {
    test(`${name} (${lang}): the refused-microphone notice names this browser's control, not a padlock`, async ({ browser }) => {
      const context = await browser.newContext({ userAgent: a.ua, viewport: { width: 390, height: 844 }, locale: lang === "es" ? "es-US" : "en-US" });
      const page = await context.newPage();
      await boot(page, { lang, mic: "deny" });
      await page.evaluate(() => window.VTApp.openExercise("s4-lip-trills"));
      await page.locator("#btn-practice-start").click();
      const text = page.locator("#mic-blocked-text");
      await expect(page.locator("#mic-blocked")).toBeVisible();
      await expect(text).toHaveText(a[lang]);
      await expect(text).not.toHaveText(/candado|padlock|\{how\}/i);
      await context.close();
    });
  }
}
