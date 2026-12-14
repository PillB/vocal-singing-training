/**
 * Clase 2 over a month, every surface after every step (docs/65 section 7).
 * A learner arrives for the first time, picks Canto and sings the Mínimo; the
 * next days they pick the Clase 2 size and sing its nine lessons; after every
 * step the test walks Inicio, Plan, Historial and Tu camino, and reads a second
 * tab that was open all along and never reloaded. Three weeks away, the panel
 * offers the Mínimo first (a comeback), and Clase 2 is one tap away again.
 *
 * The wrong behaviours it models: the size forgotten between days, a step that
 * runs the exercise's own timer instead of the routine's, a surface counting
 * takes as days, a second tab that keeps the record it loaded, a Clase 2 day
 * the path does not count in the areas it trained (onset, pitch, resonance,
 * songs), a comeback that skips the small step back in.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

test.use({ timezoneId: "America/Lima" });

const at = (d) => new Date(`2026-11-${String(d).padStart(2, "0")}T12:00:00Z`);
// Monday 2 November: the first visit opens a week. 3, 4 and 6 are Clase 2 days;
// 30 is a comeback, three weeks later.
const FIRST = 2;
const CLASS_DAYS = [3, 4, 6];
const COMEBACK = 30;
// A take is kept from 30 % of its step, at most 45 s (js/app.js practiceCreditSec): 60 s clears every step.
const STEP_MS = 60000;

const ROUTE = [
  ["s29-m-scale", "02:00"],
  ["s4-lip-trills", "03:00"],
  ["s30-m-to-ma", "02:00"],
  ["s31-melody-memory", "03:00"],
  ["s32-chord-hold", "03:00"],
  ["s33-harmony-line", "03:00"],
  ["s34-i-to-a", "02:00"],
  ["s35-twang-ney", "02:00"],
  ["s36-song-line-apply", "03:00"]
];

async function go(page, view) {
  await page.locator(`[data-view="${view}"]`).first().click();
  await page.clock.runFor(400);
}

async function readHome(page) {
  return page.evaluate(() => {
    const t = (s) => document.querySelector(s)?.textContent.replace(/\s+/g, " ").trim() ?? null;
    const week = [...document.querySelectorAll("#loop-week li")].map((l) => (/\bis-(done|rest|missed|today|future)\b/.exec(l.className) || [, ""])[1]);
    return {
      days: Number(t("#loop-days")),
      weekDone: week.filter((s) => s === "done").length,
      pressed: document.querySelector('#loop-tiers [aria-pressed="true"]')?.dataset.tier || null,
      class2: (() => {
        const b = document.querySelector('#loop-tiers [data-tier="class2"]');
        return b && !b.hidden ? b.textContent.replace(/\s+/g, " ").trim() : null;
      })()
    };
  });
}

async function readHistory(page) {
  await go(page, "history");
  await expect
    .poll(() => page.evaluate(() => document.querySelector("#history-list")?.textContent.trim() !== VTI18n.t("history.loading")), { message: "History finished drawing" })
    .toBe(true);
  return page.evaluate(() => {
    const t = (s) => document.querySelector(s)?.textContent.replace(/\s+/g, " ").trim() ?? null;
    return {
      days: Number(/\d+/.exec(t("#hist-days-count") || "")?.[0] ?? 0),
      sessions: Number(t("#vp-sessions")),
      minutes: Number(t("#vp-minutes")),
      list: t("#history-list") || ""
    };
  });
}

/** Tu camino as its own card draws it: days per area of singing. */
async function readPath(page) {
  return page.evaluate(() => {
    const out = {};
    for (const a of window.VTPath.areas("singing")) out[a.id] = a.days;
    return out;
  });
}

async function walk(page) {
  await go(page, "home");
  const home = await readHome(page);
  await go(page, "plan");
  const planWeek = await page.locator("#plan-week-num").textContent();
  const history = await readHistory(page);
  await go(page, "home");
  return { home, planWeek, history, path: await readPath(page), again: await readHome(page) };
}

async function open(context, d) {
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String(e)));
  await page.clock.install({ time: at(d) });
  await boot(page, { lang: "es", mic: "silent" });
  await page.clock.runFor(1500);
  return page;
}

async function closeDone(page) {
  if (await page.locator("#loop-done-close").isVisible()) await page.locator("#loop-done-close").click();
  await page.clock.runFor(300);
}

/** One take of the open step, then on to the next one. */
async function singStep(page) {
  await expect(page.locator("#btn-practice-start")).toBeVisible();
  await page.locator("#btn-practice-start").click();
  await page.clock.fastForward(STEP_MS);
  await page.evaluate(() => void window.VTApp.advanceStructured("next"));
  await page.clock.runFor(400);
}

test.describe("Clase 2 over a month, every surface after every step", () => {
  test("first visit and Mínimo, three Clase 2 days in one week, a comeback: every surface and a second tab agree", async ({ context }) => {
    test.setTimeout(420000);
    const tab = await open(context, FIRST);

    // —— First visit: nothing counted, no sizes yet; pick Canto and sing the Mínimo
    const first = await walk(tab);
    expect(first.home).toMatchObject({ days: 0, weekDone: 0, class2: null });
    expect(first.history).toMatchObject({ days: 0, sessions: 0, minutes: 0 });
    const pick = tab.locator('#track-pick [data-track="singing"]');
    if (await pick.isVisible()) await pick.click();
    await tab.clock.runFor(300);
    await tab.locator("#btn-next-step").click();
    await tab.clock.runFor(500);
    for (let i = 0; i < 2; i += 1) {
      await singStep(tab);
      await closeDone(tab);
      if (i === 0) {
        await go(tab, "home");
        await tab.locator("#btn-next-step").click();
        await tab.clock.runFor(500);
      }
    }
    let takes = 2;
    const done = [FIRST];
    const afterFirst = await walk(tab);
    expect(afterFirst.home.days, "after the first Mínimo: one day").toBe(1);
    expect(afterFirst.history.sessions).toBe(2);
    expect(afterFirst.home.class2, "a day sung: the Clase 2 size is on offer").toMatch(/Clase\s2 23\smin/);

    // —— Three Clase 2 days in one week
    for (const d of CLASS_DAYS) {
      await tab.clock.setSystemTime(at(d));
      await tab.reload({ waitUntil: "domcontentloaded" });
      await tab.clock.runFor(1500);
      const other = await open(context, d);
      await tab.bringToFront();
      const before = await walk(tab);
      expect(before.home.days, `day ${d} on load`).toBe(done.length);
      if (d === CLASS_DAYS[0]) {
        expect(before.home.pressed, "the Mínimo was the last size finished").toBe("min");
        await tab.locator('#loop-tiers [data-tier="class2"]').click();
        await tab.clock.runFor(300);
      }
      expect((await readHome(tab)).pressed, `day ${d}: Clase 2 is the size remembered`).toBe("class2");
      const areasBefore = before.path;

      await tab.locator("#btn-next-step").click();
      await tab.clock.runFor(500);
      for (let i = 0; i < ROUTE.length; i += 1) {
        const [id, timer] = ROUTE[i];
        const label = `day ${d}, step ${i + 1} (${id})`;
        expect(await tab.evaluate(() => window.VTApp.getState().exercise?.id), label).toBe(id);
        await expect(tab.locator("#timer-display"), `${label}: the routine's own timer`).toHaveText(timer);
        await singStep(tab);
        await closeDone(tab);
        takes += 1;
        const now = await walk(tab);
        expect(now.home.days, `${label}: days do not multiply with takes`).toBe(done.length + 1);
        expect(now.history.sessions, `${label}: each take appears once`).toBe(takes);
        expect(now.again, `${label}: navigation does not alter the record`).toEqual(now.home);
        await other.clock.runFor(600);
        const mirrored = await walk(other);
        expect(mirrored.history, `${label}: the second tab's history`).toEqual(now.history);
        expect(mirrored.path, `${label}: the second tab's path`).toEqual(now.path);
        expect(mirrored.home.days, `${label}: the second tab's days`).toBe(now.home.days);
        if (i < ROUTE.length - 1) {
          await tab.bringToFront();
          await expect(tab.locator("#btn-next-step")).toBeVisible();
          await tab.locator("#btn-next-step").click();
          await tab.clock.runFor(500);
        }
      }
      done.push(d);
      const after = await walk(tab);
      const label = `day ${d} after Clase 2`;
      expect(after.home.days, `${label}: Inicio counts days`).toBe(done.length);
      expect(after.history.days, `${label}: Historial counts the same days`).toBe(done.length);
      expect(after.history.sessions, `${label}: every take`).toBe(takes);
      const row = await tab.evaluate(() => window.VTDays.read().days[window.VTDays.dayKey()]);
      expect(row.len, `${label}: the day's basics were a Clase 2`).toBe("class2");
      // The areas the routine trains each gain the day, once
      for (const area of ["onset", "pitch", "reso", "songs"]) {
        expect(after.path[area], `${label}: ${area} counts the day once`).toBe((areasBefore[area] || 0) + 1);
      }
      for (const name of [/Escalas con M \(cierre suave\)/, /Memoria melódica/, /Mantén tu nota en el acorde/, /Armoniza la frase/, /De I a A en la misma nota/, /Twang con Ney y Hey/]) {
        expect(after.history.list, `${label}: the lessons are in Historial by name`).toMatch(name);
      }
      expect(await tab.evaluate(() => window.VTPath.earned()), `${label}: more than the minimum`).toContain("more");
      await other.clock.runFor(600);
      await go(other, "home");
      expect((await readHome(other)).days, `${label}: the second tab shows what the first did`).toBe(after.home.days);
      expect(other.errors, "no error in the second tab").toEqual([]);
      await other.close();
    }
    const week = await walk(tab);
    expect(week.home.weekDone, "four days sung this week, Mínimo and three Clase 2").toBe(4);

    // —— Three weeks away: the small step back in first, Clase 2 one tap away
    await tab.clock.setSystemTime(at(COMEBACK));
    await tab.reload({ waitUntil: "domcontentloaded" });
    await tab.clock.runFor(1500);
    const back = await walk(tab);
    expect(back.home.days).toBe(done.length);
    expect(back.home.pressed, "a comeback offers the Mínimo").toBe("min");
    expect(back.home.class2).toMatch(/Clase\s2 23\smin/);
    await tab.locator('#loop-tiers [data-tier="class2"]').click();
    await tab.clock.runFor(300);
    expect((await readHome(tab)).pressed).toBe("class2");
    await expect(tab.locator("#btn-next-step")).toContainText(/Clase\s2 · 23 min/);
    expect(tab.errors, "no error in the first tab").toEqual([]);
  });
});
