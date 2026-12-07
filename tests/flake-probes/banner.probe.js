// Temporary CI probe for tests/safari-mobile-recovery.spec.js "the sound-paused banner covers no control at 320×568"
// (nightly 46492016361): where the page rests after Start on the CI runner, and who scrolled it there.
const { test, expect } = require("@playwright/test");
const { boot, openExercise } = require("../helpers/e2e");
const { scrollLog } = require("./scroll-log");

test("probe: where Start leaves the page at 320×568", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(scrollLog);
  await boot(page, { lang: "en", tourDone: true, mic: "tone" });
  await openExercise(page, "s2-solfege-chords");
  await page.evaluate(() => {
    const AC = window.AudioContext || window.webkitAudioContext;
    const fakeGUM = async () => {
      const ctx = window.VTPiano?.ctx || window.VTSharedAudioCtx || new AC();
      window.VTSharedAudioCtx = ctx;
      const dest = ctx.createMediaStreamDestination();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 220;
      g.gain.value = 0.015;
      o.connect(g);
      g.connect(dest);
      o.start();
      return dest.stream;
    };
    navigator.mediaDevices.getUserMedia = fakeGUM;
    MediaDevices.prototype.getUserMedia = fakeGUM;
    document.querySelector("#chk-auto-piano").checked = true;
    window.__scrollLog.length = 0;
  });
  await page.locator("#btn-practice-start").click();
  await expect.poll(() => page.evaluate(() => window.VTApp.getState().practiceLive), { timeout: 25000 }).toBe(true);
  await page.waitForTimeout(2500);
  const out = await page.evaluate(() => {
    const r = (id) => { const b = document.getElementById(id)?.getBoundingClientRect(); return b ? [Math.round(b.top), Math.round(b.bottom)] : null; };
    return { scrollY: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight, stage: r("highway-stage"), log: window.__scrollLog };
  });
  const moved = out.log.filter((l) => l.kind !== "event" || l.y > 60);
  console.log(`PROBE scrollY=${out.scrollY} max=${out.max} stage=${JSON.stringify(out.stage)} ${out.scrollY > 100 ? "DEEP " + JSON.stringify(moved.slice(0, 60)) : ""}`);
});
