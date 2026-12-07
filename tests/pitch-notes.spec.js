/**
 * s9 (pitch match) and the scale steps keep every note as it was sung
 * (js/practice-modes.js pzNote*, measured by js/pitch-check.js measureNote).
 *
 * Their gates lock a note only after it is held inside ±35 c (s9) or ±40 c
 * (the scales). Before this change a learner 45–100 c off never locked a
 * note, the exercise waited on that note for ever, and the take stored
 * nothing: the notes most worth knowing about were censored.
 *
 * Correct: a synthetic singer 5, 20, 45, 60 and 100 c off (and 100 c flat)
 * has every note stored with the take, its raw cents within 3 c of what it
 * sang, read by the app's own detector from the singer's audio; a note that
 * does not lock moves on 5 s after it was first sung and is flagged as timed
 * out; a note that locked is not.
 * Wrong (each turns a test red): no time-out (the singer stays on note 3),
 * frames kept only near the target (45–100 c stored as nothing), the target
 * used as a prior (offsets pulled towards 0), the notes not stored with the
 * take.
 */
const { test, expect } = require("@playwright/test");
const { useVoice } = require("./helpers/voice");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const OFFSETS = [5, 20, 45, 60, 100, -100];

async function boot(page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("vt_tour_v1", "1");
      localStorage.setItem("vt_lang", "es");
      sessionStorage.setItem("vt_e2e", "1");
      localStorage.setItem("vt_octave_shift", "0");
      localStorage.setItem("vt_range_auto", "0");
    } catch {
      /* ignore */
    }
  });
  await useVoice(page);
  await page.goto(BASE + "/?e2e", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp?.openExercise && !!window.__VTVoice?.define);
}

/**
 * A singer who sings the note the exercise waits for, `window.__offs[i]`
 * cents off on note i (the mode's own index), with a light vibrato. In s9 it
 * waits out the listening phase, as a learner does; on the scales it sings
 * legato from note to note.
 */
async function defineSinger(page, offsets) {
  await page.evaluate((offs) => {
    window.__offs = offs;
    window.__VTVoice.define("offsetSinger", (h) => {
      let on = false;
      let lastHz = 0;
      h.vibrato(8);
      h.every(30, () => {
        const m = window.VTApp.getState().modeInstance;
        const st = m && m.state;
        if (!st || !st.viz) return;
        const idx = st.viz.slots ? st.idx : st.locked + (st.timedOut || 0);
        const listen = st.viz.phase === "listen" || idx >= offs.length;
        if (listen) {
          if (on) h.voiceOff(0.02);
          on = false;
          return;
        }
        const hz = h.targetHz() * Math.pow(2, (offs[idx] || 0) / 1200);
        if (Math.abs(hz - lastHz) > 0.01) h.setPitch(hz, 0.01);
        lastHz = hz;
        if (!on) h.voiceOn(0.3, 0.02);
        on = true;
      });
    });
  }, offsets);
}

/** Start the exercise and the singer; wait until `n` notes are over (locked or timed out). */
async function singNotes(page, id, n, maxMs) {
  await page.evaluate((x) => window.VTApp.openExercise(x), id);
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await page.waitForTimeout(300);
  await page.locator("#btn-practice-start").click();
  await page.waitForTimeout(250);
  await page.evaluate(() => window.__VTVoice.play("offsetSinger"));
  await page.waitForFunction(
    (k) => {
      const st = window.VTApp.getState().modeInstance?.state;
      return !!st && (st.sung || []).length >= k;
    },
    n,
    { timeout: maxMs, polling: 200 }
  );
  await page.evaluate(() => window.__VTVoice.stop());
  await page.locator("#btn-practice-stop").click();
}

/** The take as History keeps it, after a one-tap rating. */
async function savedTake(page, id) {
  const rate = page.locator('.rate-btn[data-feel="ok"]');
  if (await rate.isVisible().catch(() => false)) await rate.click();
  else await page.evaluate(() => window.VTApp.getState().sessionPractice && document.querySelector('.rate-btn[data-feel="ok"]')?.click());
  await page.waitForFunction((x) => !!window.VTStorage.getProgress()?.[x]?.history?.[0]?.pitch, id, { timeout: 5000 }).catch(() => {});
  return page.evaluate((x) => {
    const h = window.VTStorage.getProgress()?.[x]?.history?.[0] || null;
    return h && { pitch: h.pitch || null, notes: window.VTPitchCheck.unpackNotes(h.pitch ? h.pitch.notes : []) };
  }, id);
}

function expectStored(take, offsets, { lockedUpTo }) {
  expect(take, "the take is in History").not.toBeNull();
  expect(take.pitch, "the take keeps its notes as sung").not.toBeNull();
  const notes = take.notes.slice(0, offsets.length);
  expect(notes.length, "every note the singer sang was stored").toBe(offsets.length);
  notes.forEach((n, i) => {
    expect(n.status, `note ${i} (${offsets[i]} c) was measured`).toBe("ok");
    expect(Math.abs(n.cents - offsets[i]), `note ${i}: stored ${n.cents} c, sang ${offsets[i]} c`).toBeLessThanOrEqual(3);
    expect(n.octave, `note ${i} in the target's octave`).toBe(0);
    // Inside the lock band the note locked; past 60 c it can only have run out of time
    if (Math.abs(offsets[i]) <= lockedUpTo) expect(n.timedOut, `note ${i} locked`).toBe(false);
    if (Math.abs(offsets[i]) >= 60) expect(n.timedOut, `note ${i} ran out of time`).toBe(true);
  });
}

test.describe("Pitch takes keep every note as sung", () => {
  test.describe.configure({ timeout: 90000 });

  test("s9 pitch match: notes 5 to 100 c off are stored within 3 c", async ({ page }) => {
    await boot(page);
    await defineSinger(page, OFFSETS);
    await singNotes(page, "s9-pitch-match", OFFSETS.length, 60000);
    const review = await page.evaluate(() => window.VTApp.getState().modeInstance.state.viz.summary.join(" | "));
    expect(review, "the review counts the notes that ran out of time").toMatch(/no se fij/);
    expectStored(await savedTake(page, "s9-pitch-match"), OFFSETS, { lockedUpTo: 5 });
    // With no check yet, the score card says what would tell: the check, and a way to take it
    const line = page.locator("#score-check");
    await expect(line).toContainText("¿Afinas mejor que antes? Lo dice el Chequeo de afinación");
    await line.getByRole("button", { name: "Hacer el chequeo" }).click();
    await expect(page.locator("#pitch-check")).toBeVisible();
    await expect(page.locator("#pc-start")).toBeFocused();
  });

  test("s10 five-note scale: steps 5 to 100 c off are stored within 3 c", async ({ page }) => {
    const offs = OFFSETS.slice(0, 5);
    await boot(page);
    // A lower score before, and two checks 20 c apart (past the 18 c bar): the
    // card's progress arrow is the check's, never the take score's
    await page.evaluate(() => {
      window.VTStorage.saveExerciseResult("s10-five-note", { metrics: {}, score: 1, notes: "", durationSec: 60 });
      const PC = window.VTPitchCheck;
      const note = (c) => PC.scoreNote({ status: "ok", sung: 60 + c / 100, spread: 4, voicedMs: 800 }, 60);
      const mk = (daysAgo, c) =>
        PC.makeRecord({ trials: [{ kind: "voice", notes: [c - 2, c + 2, c - 1, c + 1, c, c - 2, c + 2, c - 1, c + 1, c].map(note) }], key: { tonic: 56, comfort: 60 }, startedAt: 0, endedAt: 1000, now: new Date(Date.now() - daysAgo * 86400000) });
      PC.save(mk(20, 60));
      PC.save(mk(2, 38));
    });
    await defineSinger(page, offs);
    await singNotes(page, "s10-five-note", offs.length, 45000);
    const st = await page.evaluate(() => {
      const s = window.VTApp.getState().modeInstance.state;
      return { locked: s.locked, timedOut: s.timedOut, rows: s.viz.reviewRows.join(" | "), steps: s.viz.steps.map((x) => x.done) };
    });
    expect(st.timedOut, "45, 60 and 100 c ran out of time").toBeGreaterThanOrEqual(3);
    expect(st.rows).toMatch(/sin fijar en 5 s: \d/);
    expectStored(await savedTake(page, "s10-five-note"), offs, { lockedUpTo: 20 });
    const compare = page.locator("#score-result .score-compare");
    await expect(compare, "precondition: the take is compared with the one before").toContainText("1.0");
    await expect(compare, "a take score, sung with help, carries no up or down arrow").not.toContainText(/[↑↓]/);
    await expect(page.locator("#score-check")).toContainText("Chequeo de afinación: 60¢ → 38¢ de error medio · ↑ mejoró más que el margen de medida (margen 18¢).");
  });
});
