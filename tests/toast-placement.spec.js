/**
 * Where a toast lands while an exercise is open, how long it stays, and
 * where the take's summary can still be read once it has gone.
 *
 * Wrong behaviours rejected (found by the forensic audit's phone run):
 * - The toast sat centred under the header, which in an exercise is the row
 *   with ← Back and Help. At phone widths it covered both (the audit's
 *   screenshot read "← Pra[⏹ Ladder approx.: 100% · 1 min]Help"), right after
 *   Stop, when going back is the likeliest next step.
 * - Let to wrap freely in the narrow space between them, a long summary ran
 *   five lines down over the stage's strip (320 px, Spanish).
 * - Placed over the title but shorter than it, it left the title's top line
 *   peeking out above it: the title now steps back while the toast is up.
 * - The summary existed only in a toast that left after 2,8 s whatever its
 *   length: 58 characters of numbers cannot be read in that time, and once
 *   it had gone it could not be read at all.
 * Controls: the toast really showed (so "covers nothing" is not vacuous), and
 * a short message still leaves at 2,8 s.
 */
const { test, expect } = require("@playwright/test");
const { runtimeReady } = require("./helpers/bundles");
const { boot, openExercise, startPractice } = require("./helpers/e2e");
const { toastRoom } = require("./helpers/toast-room");

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 }
];

/** Stop the take with toasts on (the e2e flag mutes them) and read the toast against its neighbours. */
async function stopAndMeasure(page) {
  await page.evaluate(() => sessionStorage.removeItem("vt_e2e"));
  await page.locator("#btn-practice-stop").click();
  await expect(page.locator("#toast")).toHaveClass(/show/);
  return measureToast(page);
}

/** Where the shown toast sits against ← Back, Help, the header row and the window. */
function measureToast(page) {
  return page.evaluate(async () => {
    const t = document.getElementById("toast");
    // CSS transitions run on the wall clock, not the test's: end them. The page re-places a shown
    // toast on `animationend` (the view's 0,22 s fadeIn moves the row a few px), and the browser
    // sends that event on its next frame, not inside finish(): read before it and the toast is
    // still where it was raised, 2 to 3 px off the settled row (QA-70, 2 runs in 10 under load).
    const finite = (a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity;
    const heard = document
      .getAnimations()
      .filter((a) => a.animationName && a.playState === "running" && finite(a))
      .map(
        (a) =>
          new Promise((done) => {
            for (const ev of ["animationend", "animationcancel"]) a.effect.target.addEventListener(ev, done, { once: true });
          })
      );
    document.getAnimations().forEach((a) => {
      try {
        a.finish();
      } catch {
        /* an endless animation has no end to jump to */
      }
    });
    await Promise.all(heard);
    const R = (el) => el.getBoundingClientRect();
    const tr = R(t);
    const hit = (b) => b.width > 0 && tr.left < b.right && tr.right > b.left && tr.top < b.bottom && tr.bottom > b.top;
    const row = R(document.querySelector(".exercise-header-compact"));
    const sum = document.getElementById("rate-sum");
    return {
      text: t.textContent,
      back: hit(R(document.getElementById("btn-back-home"))),
      help: hit(R(document.querySelector(".ex-header-actions"))),
      height: Math.round(tr.height),
      inRow: tr.top >= row.top - 1 && tr.bottom <= row.bottom + 1,
      inView: tr.left >= 0 && tr.right <= innerWidth,
      kept: sum && !sum.hidden ? sum.textContent : null,
      titleOpacity: getComputedStyle(document.querySelector(".ex-title-row")).opacity,
      left: Math.round(tr.left),
      centred: Math.abs((tr.left + tr.right) / 2 - innerWidth / 2) <= 2,
      inRowClass: t.classList.contains("in-row"),
      // Whole means seen and not cut: a hidden or collapsed line has no overflow either, and would pass
      keptWhole: keptWhole(sum)
    };

    function keptWhole(el) {
      if (!el || el.hidden) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const seen = r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden";
      const uncut = el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 && cs.textOverflow !== "ellipsis";
      return seen && uncut;
    }
  });
}

// page.clock.install() alone lets fake time run on with the wall clock, so a test that steps it by 2,6 s and
// expects a 2,8 s toast still up has only 200 ms of slack: a loaded machine fails it. Pausing makes fake
// time move by runFor() alone, and the margins below become exact.
async function freezeClock(page) {
  await page.clock.pauseAt(new Date(Date.now() + 60000));
}

async function takeAndStop(page, vp, lang) {
  await page.clock.install();
  await page.setViewportSize(vp);
  await boot(page, { lang });
  await openExercise(page, "v1-diction");
  await startPractice(page);
  await page.clock.runFor(1500);
  return stopAndMeasure(page);
}

for (const lang of ["es", "en"]) {
  for (const vp of VIEWPORTS) {
    test(`${lang} ${vp.width}x${vp.height}: the Stop toast stays in the row between ← Back and Help; the summary stays readable`, async ({ page }) => {
      const m = await takeAndStop(page, vp, lang);
      expect(m.text, "the toast showed the take's summary").toMatch(/^⏹ \S/);
      expect(m.back, `"${m.text}" covers ← Back`).toBe(false);
      expect(m.help, `"${m.text}" covers Help`).toBe(false);
      expect(m.inRow, "inside the row, off the stage's strip").toBe(true);
      // The title steps back under it, not half-hidden beside it
      expect(m.titleOpacity).toBe("0");
      expect(m.inView).toBe(true);
      // Whatever the toast had to cut, the card keeps whole
      expect(m.kept, "the summary is kept in the rating card").toContain(m.text.replace(/^⏹ /, ""));
      expect(m.keptWhole).toBe(true);
    });
  }
}

// Found by CI, not by the audit: the runner draws "Segoe UI, system-ui" in DejaVu Sans,
// which is wider than the font this was written in, so the summary wrapped to two
// lines and the toast (42 px) stood out of the 39 px desktop row by 1.5 px each side.
// A text that needs two lines at any font makes that the case being tested.
const TWO_LINES =
  "Esta toma: una frase larga que no cabe en una sola linea de la fila, con numeros 100% 12 s 3 reps 2 min, para que se parta en dos lineas";

for (const vp of [VIEWPORTS[0], VIEWPORTS[2], VIEWPORTS[3]]) {
  test(`${vp.width}x${vp.height}: a toast that wraps to two lines still fits inside the header row`, async ({ page }) => {
    await page.setViewportSize(vp);
    await boot(page, { lang: "es" });
    await openExercise(page, "v1-diction");
    await page.evaluate((t) => {
      sessionStorage.removeItem("vt_e2e");
      // The take's summary is the one message the row may cut: the rating card keeps it whole
      window.VTToast(t, { kept: true });
    }, TWO_LINES);
    await expect(page.locator("#toast")).toHaveClass(/show/);
    const m = await measureToast(page);
    expect(m.height, "control: the toast really wrapped (a one-line toast would pass anything)").toBeGreaterThan(30);
    expect(m.inRow, `${m.height} px tall, inside the row`).toBe(true);
    expect(m.back).toBe(false);
    expect(m.help).toBe(false);
  });
}

test("a long summary stays long enough to read; a short message still leaves at 2,8 s", async ({ page }) => {
  const m = await takeAndStop(page, { width: 360, height: 780 }, "es");
  expect(m.text.length, "the summary is a long one").toBeGreaterThan(40);
  await page.clock.runFor(3300);
  await expect(page.locator("#toast"), "still up at 3,3 s, past the old 2,8").toHaveClass(/show/);
  await page.clock.runFor(5000);
  await expect(page.locator("#toast"), "gone by 8 s").not.toHaveClass(/show/);
  // ...and the title comes back with it
  await expect(page.locator(".exercise-header-compact")).not.toHaveClass(/toast-over/);
  // Control: a short message keeps the old 2,8 s
  await openExercise(page, "s9-pitch-match");
  const shown = await page.evaluate(() => {
    window.VTApp.getState().pitchGame.onLock?.("A2", "C3");
    const t = document.getElementById("toast");
    return t.classList.contains("show") ? t.textContent : null;
  });
  expect(shown, "the lock toast showed").not.toBeNull();
  expect(shown.length).toBeLessThan(30);
  await page.clock.runFor(2900);
  await expect(page.locator("#toast"), `"${shown}" gone after 2,8 s`).not.toHaveClass(/show/);
});

// The toast is placed when it is raised; the page can change under it (red-team 3 and 4).
test("a toast that is up follows the page home: leaving the exercise puts it under the header, not at the old row", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await boot(page, { lang: "es" });
  await openExercise(page, "v1-diction");
  await page.evaluate(() => {
    sessionStorage.removeItem("vt_e2e");
    window.VTToast("Mensaje que sigue a la pagina");
  });
  await expect(page.locator("#toast")).toHaveClass(/show/);
  const inRow = await measureToast(page);
  expect(inRow.inRowClass, "control: in the exercise the toast sits in the row").toBe(true);
  expect(inRow.centred, "control: and not centred, so 'centred' below is a change").toBe(false);
  await page.locator("#btn-back-home").click();
  await expect(page.locator("#view-home")).toHaveClass(/active/);
  await expect(page.locator("#toast")).toHaveClass(/show/);
  const home = await measureToast(page);
  expect(home.inRowClass, "no longer in the exercise's row").toBe(false);
  expect(home.centred, `centred under the header, not left at x=${home.left}`).toBe(true);
  await expect(page.locator(".exercise-header-compact")).not.toHaveClass(/toast-over/);
});

for (const [from, to] of [
  [{ width: 320, height: 640 }, { width: 1280, height: 800 }],
  [{ width: 360, height: 780 }, { width: 780, height: 360 }]
]) {
  test(`a toast that is up follows the window: ${from.width}x${from.height} to ${to.width}x${to.height}`, async ({ page }) => {
    await page.setViewportSize(from);
    await boot(page, { lang: "es" });
    await openExercise(page, "v1-diction");
    await page.evaluate(() => {
      sessionStorage.removeItem("vt_e2e");
      window.VTToast("Mensaje que sigue a la ventana");
    });
    await expect(page.locator("#toast")).toHaveClass(/show/);
    const before = await measureToast(page);
    await page.setViewportSize(to);
    // The window event runs the same task as the resize; give the layout a frame
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const after = await page.evaluate(() => {
      const back = document.getElementById("btn-back-home").getBoundingClientRect();
      const t = document.getElementById("toast");
      return { wantLeft: Math.round(back.right + 6), left: parseInt(t.style.left, 10) };
    });
    expect(after.left, `the toast starts right of ← Back at the new width (${before.left} before)`).toBe(after.wantLeft);
    const m = await measureToast(page);
    expect(m.back).toBe(false);
    expect(m.help).toBe(false);
    expect(m.inRow).toBe(true);
  });
}

test("a short message stays up for the 2,8 s floor, not for the 1,5 s plus 50 ms a letter alone", async ({ page }) => {
  await page.clock.install();
  await boot(page, { lang: "es" });
  await openExercise(page, "v1-diction");
  await freezeClock(page);
  await page.evaluate(() => {
    sessionStorage.removeItem("vt_e2e");
    window.VTToast("Listo");
  });
  await expect(page.locator("#toast")).toHaveClass(/show/);
  await page.clock.runFor(2600);
  await expect(page.locator("#toast"), "five letters would be gone at 1,75 s without the floor").toHaveClass(/show/);
  await page.clock.runFor(400);
  await expect(page.locator("#toast")).not.toHaveClass(/show/);
});

// QA round 4 part B (UIA-06, UIA-07)
test("a toast raised while the view is still moving ends up centred on the row once it settles", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await boot(page, { lang: "es" });
  // The exercise opens in the task that asks only once its runtime has run (js/runtime-loader.js)
  await runtimeReady(page);
  // Raised in the same task that opens the exercise: the entrance animation has not run
  const moving = await page.evaluate(() => {
    sessionStorage.removeItem("vt_e2e");
    window.VTApp.openExercise("v1-diction");
    window.VTToast("Mensaje en animacion", { durationMs: 20000 });
    return document.getAnimations().length;
  });
  expect(moving, "control: an animation is running when the toast is placed").toBeGreaterThan(0);
  await page.evaluate(() => {
    document.getAnimations().forEach((a) => a.finish());
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const off = await page.evaluate(() => {
    const t = document.getElementById("toast").getBoundingClientRect();
    const row = document.querySelector(".exercise-header-compact").getBoundingClientRect();
    return Math.abs((t.top + t.bottom) / 2 - (row.top + row.bottom) / 2);
  });
  expect(off, "the toast's centre is on the row's centre (px apart)").toBeLessThanOrEqual(1);
});

test("a faded toast leaves no message behind in the page, and the next one still shows", async ({ page }) => {
  await page.clock.install();
  await boot(page, { lang: "es" });
  await freezeClock(page);
  await page.evaluate(() => {
    sessionStorage.removeItem("vt_e2e");
    window.VTToast("Primer mensaje");
  });
  await expect(page.locator("#toast")).toHaveText("Primer mensaje");
  await page.clock.runFor(3200);
  await expect(page.locator("#toast")).not.toHaveClass(/show/);
  await page.clock.runFor(500);
  await expect(page.locator("#toast"), "emptied after the fade, still in the page for the next announcement").toHaveText("");
  await expect(page.locator("#toast")).toHaveAttribute("role", "status");
  await page.evaluate(() => window.VTToast("Segundo mensaje"));
  await expect(page.locator("#toast")).toHaveText("Segundo mensaje");
  await expect(page.locator("#toast")).toHaveClass(/show/);
  // Hidden at 2,8 s, emptied at 3,2 s: a message raised at 2,9 s must not be wiped by the earlier one's timer
  await page.clock.runFor(2900);
  await expect(page.locator("#toast"), "control: the second message has faded and not yet been emptied").not.toHaveClass(/show/);
  await expect(page.locator("#toast")).toHaveText("Segundo mensaje");
  await page.evaluate(() => window.VTToast("Tercer mensaje"));
  await page.clock.runFor(450);
  await expect(page.locator("#toast")).toHaveText("Tercer mensaje");
});

// Red-team 4e: two lines cut a message ("Toma 2: lento en cada idea clave (toca «Punto clave» al llegar)…" ended in an
// ellipsis at 320 px). Only the take's summary, which the rating card keeps whole, may be cut in the row; any other
// message that needs more lines stands just under the row, whole, and the title stays where it is.
const LONG = {
  es: "Toma 2: lento en cada idea clave (toca «Punto clave» al llegar) y un poco más vivo en los puentes.",
  en: "Take 2: slow on each key idea (tap “Key point” as it starts), a little brisker on the bridges."
};
const SHORT = { es: "Guardado", en: "Saved" };

/** Raise one message in an open exercise and say where it stands and whether any of it is cut. */
async function raise(page, text, opts = {}) {
  await page.evaluate(([t, o]) => { sessionStorage.removeItem("vt_e2e"); window.VTToast(t, o); }, [text, { durationMs: 600000, ...opts }]);
  await expect(page.locator("#toast")).toHaveClass(/show/);
  return page.evaluate(() => {
    document.getAnimations().forEach((a) => a.finish());
    const t = document.getElementById("toast");
    const R = (s) => document.querySelector(s).getBoundingClientRect();
    const hit = (b) => b.width > 0 && t.getBoundingClientRect().left < b.right && t.getBoundingClientRect().right > b.left && t.getBoundingClientRect().top < b.bottom && t.getBoundingClientRect().bottom > b.top;
    const tr = t.getBoundingClientRect();
    const cs = getComputedStyle(t);
    return {
      inRow: t.classList.contains("in-row"),
      cut: t.scrollHeight > t.clientHeight + 1,
      below: Math.round(tr.top - R(".exercise-header-compact").bottom),
      rowBottom: R(".exercise-header-compact").bottom,
      back: hit(R("#btn-back-home")),
      help: hit(R(".ex-header-actions")),
      inView: tr.left >= 0 && tr.right <= innerWidth,
      titleOpacity: getComputedStyle(document.querySelector(".ex-title-row")).opacity,
      radius: parseFloat(cs.borderTopLeftRadius),
      height: Math.round(tr.height)
    };
  });
}

for (const lang of ["es", "en"]) {
  for (const vp of [VIEWPORTS[0], VIEWPORTS[1], VIEWPORTS[2]]) {
    test(`${lang} ${vp.width}x${vp.height}: a message that two lines would cut stands under the row, whole; a short one stays in the row`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang });
      await openExercise(page, "v1-diction");
      await page.waitForTimeout(600); // the entrance animation moves the row for ~150 ms
      // A summary first: the flag that lets the row cut it must not outlive it (the next message is not kept)
      await raise(page, TWO_LINES, { kept: true });
      const long = await raise(page, LONG[lang]);
      expect(long.height, "control: the message really needs more than two lines here").toBeGreaterThan(45);
      expect(long.inRow, "a message that is not the summary does not stand in the row").toBe(false);
      expect(long.cut, "and none of it is cut").toBe(false);
      expect(long.below, "under the row").toBeGreaterThanOrEqual(0);
      // Just under the row, or, where the exercise's first control is there (its Start button at 320 to 390 px), just under that
      const room = await toastRoom(page, long.rowBottom);
      expect(room.covers, `the toast ${room.box} covers no control or alert`).toEqual([]);
      expect(room.box[1] - room.firstClear, `at the first clear place under the row (${room.firstClear}), not further down`).toBeLessThanOrEqual(12);
      expect(long.back || long.help, "covers neither ← Back nor Help").toBe(false);
      expect(long.inView).toBe(true);
      expect(long.titleOpacity, "the title keeps its place when the toast is not in it").toBe("1");
      expect(long.radius, "corners the wrapped text does not run out of, not a 999 px pill").toBeLessThanOrEqual(30);
      const short = await raise(page, SHORT[lang]);
      expect(short.inRow, "control: a message that fits stays in the row").toBe(true);
      expect(short.cut).toBe(false);
      expect(short.titleOpacity).toBe("0");
    });
  }
}
