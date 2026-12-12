/**
 * Red-team QA fixes for home and retention: the reminder dialog and its due
 * card, the welcome back and rest-day notices of the classic arm, the daily
 * loop's tier and week strip, the guided-session banner and its toasts.
 *
 * Most of this lives in the classic arm of loop_home_2026_10 (or the dormant
 * five-minute arm), which only a forced link reaches today, so every classic
 * case pins its arm with the query flag. Cases that read a toast leave
 * sessionStorage.vt_e2e unset (toasts are silent under it).
 *
 * Fixed clock: Wednesday 28 October 2026, 10:00 in Lima.
 */
const { test, expect } = require("@playwright/test");
const { enableQaPro } = require("./helpers/billing");

const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const NOW = "2026-10-28T10:00:00-05:00";
const TODAY = "2026-10-28";
const CLASSIC = "?ab_loop_home_2026_10=classic";
const FIVE = "?ab_loop_minimo_len_2026_10=five";

test.use({ timezoneId: "America/Lima", locale: "es-PE" });

const keyOf = (offset) => {
  const d = new Date(Date.UTC(2026, 9, 28 + offset));
  return d.toISOString().slice(0, 10);
};

/** A ledger with the days (offsets from today) practised, a rest bank, and optional today's basics. */
function ledger(offsets, o = {}) {
  const days = {};
  offsets.forEach((off) => {
    days[keyOf(off)] = { sec: 240, n: 2, ex: ["s4-lip-trills"] };
  });
  if (o.basicsToday) {
    const row = days[TODAY] || (days[TODAY] = { sec: 240, n: 2, ex: ["s4-lip-trills"] });
    row.basics = 1;
    row.len = o.len || "min";
  }
  return { v: 1, days, rest: { bank: o.bank == null ? 1 : o.bank, earnedAt: 0, used: [] }, backfilled: true };
}

const REMINDER_ON = (times = ["18:00"], extra = {}) => ({
  enabled: true,
  times,
  days: [0, 1, 2, 3, 4, 5, 6],
  lastNotifiedDay: null,
  browserNotify: false,
  ...extra
});

/**
 * @param {import('@playwright/test').Page} page
 * @param {{ days?: object, loop?: object, session?: object, reminders?: object, lang?: string, query?: string,
 *   toasts?: boolean, cardOn?: boolean, notif?: boolean, noNotif?: boolean, now?: string }} o
 */
async function boot(page, o = {}) {
  await page.clock.install({ time: new Date(o.now || NOW) });
  await page.addInitScript(
    ({ days, loop, session, reminders, lang, toasts, cardOn, notif, noNotif }) => {
      // Runs in the page: its helpers live inside it.
      const seedStorage = () => {
        // A second page of the same test shares localStorage: start clean, once.
        const first = !sessionStorage.getItem("vt_seeded");
        if (first) localStorage.clear();
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", lang);
        localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "singing" }));
        if (!toasts) sessionStorage.setItem("vt_e2e", "1");
        if (cardOn) sessionStorage.setItem("vt_loop_e2e", "1");
        if (first) {
          sessionStorage.setItem("vt_seeded", "1");
          if (days) localStorage.setItem("vt_days_v1", JSON.stringify(days));
          if (loop) localStorage.setItem("vt_loop_v1", JSON.stringify(loop));
          if (session) localStorage.setItem("vt_session_v1", JSON.stringify(session));
          if (reminders) localStorage.setItem("vt_reminders_v1", JSON.stringify(reminders));
        }
      };
      try {
        seedStorage();
      } catch {
        /* ignore */
      }
      window.__toasts = [];
      document.addEventListener("DOMContentLoaded", () => {
        const el = document.querySelector("#toast");
        if (!el) return;
        new MutationObserver((recs) => recs.forEach((r) => r.addedNodes.forEach((n) => window.__toasts.push(n.textContent || "")))).observe(el, {
          childList: true
        });
      });
      // Notification: a granted stub that counts, or none at all.
      window.__notifs = [];
      if (noNotif) {
        try {
          delete window.Notification;
        } catch {
          /* ignore */
        }
      } else if (notif) {
        const N = function (title) {
          window.__notifs.push(String(title));
          return {};
        };
        Object.defineProperty(N, "permission", { get: () => "granted" });
        N.requestPermission = async () => "granted";
        window.Notification = N;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      async function fakeGUM() {
        let ctx = window.VTSharedAudioCtx;
        if (!ctx || ctx.state === "closed") {
          ctx = new AC();
          window.VTSharedAudioCtx = ctx;
        }
        const dest = ctx.createMediaStreamDestination();
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        g.gain.value = 0.00001;
        osc.connect(g);
        g.connect(dest);
        osc.start();
        return dest.stream;
      }
      if (!navigator.mediaDevices) Object.defineProperty(navigator, "mediaDevices", { value: {}, configurable: true });
      navigator.mediaDevices.getUserMedia = fakeGUM;
      if (typeof MediaDevices !== "undefined") MediaDevices.prototype.getUserMedia = fakeGUM;
    },
    {
      days: o.days || null,
      loop: o.loop || null,
      session: o.session || null,
      reminders: o.reminders || null,
      lang: o.lang || "es",
      toasts: !!o.toasts,
      cardOn: !!o.cardOn,
      notif: !!o.notif,
      noNotif: !!o.noNotif
    }
  );
  await page.goto(BASE + "/" + (o.query || ""), { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTDays);
  await page.clock.runFor(500);
}

const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1280, height: 800 };
const VIEWS = [
  ["es", "phone", PHONE],
  ["en", "laptop", LAPTOP]
];

/** What has focus, and whether a person could see it. */
const focusInfo = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const shown = !!el && el !== document.body && el.getClientRects().length > 0 && !el.closest("[hidden]");
    return { id: el === document.body ? "BODY" : el.id || el.tagName, shown, inModal: !!el.closest?.("#reminder-modal") };
  });

test.describe("Home and retention: red-team fixes", () => {
  // ---------------------------------------------------------------- home-02
  for (const [lang, name, vp] of VIEWS) {
    test(`home-02 classic arm: Tab reaches a control that opens the reminder dialog (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, query: CLASSIC, days: ledger([-3, -2, -1]), reminders: REMINDER_ON() });
      expect(await page.evaluate(() => window.VTLoop.enabled())).toBe(false);
      let opened = null;
      for (let i = 0; i < 160 && !opened; i += 1) {
        await page.keyboard.press("Tab");
        const f = await page.evaluate(() => {
          const el = document.activeElement;
          const shown = !!el && el !== document.body && el.getClientRects().length > 0 && !el.closest("[hidden]");
          return { shown, text: ((el && el.innerText) || "") + " " + ((el && el.getAttribute && el.getAttribute("aria-label")) || ""), id: el && el.id };
        });
        if (f.shown && /recordatorio|reminder/i.test(f.text)) {
          await page.keyboard.press("Enter");
          await page.clock.runFor(300);
          if (await page.evaluate(() => !document.getElementById("reminder-modal").hidden)) opened = f.id || f.text.trim();
          else await page.keyboard.press("Escape");
        }
      }
      expect(opened, "a keyboard stop that opens #reminder-modal").toBeTruthy();
    });
  }

  test("home-02 the reminder opener of the classic arm is not shown in the loop arm", async ({ page }) => {
    await boot(page, { days: ledger([-3, -2, -1]) });
    await expect(page.locator("#btn-reminder")).toBeVisible();
    await expect(page.locator("#btn-reminder-classic")).toBeHidden();
    // and the classic one says whether a reminder is set
    const p2 = await page.context().newPage();
    await p2.setViewportSize(LAPTOP);
    await boot(p2, { lang: "en", query: CLASSIC, days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:30"]) });
    await expect(p2.locator("#btn-reminder")).toBeHidden();
    await expect(p2.locator("#btn-reminder-classic")).toBeVisible();
    await expect(p2.locator("#btn-reminder-classic")).toContainText(/Reminder: (18:30|6:30\s?(PM|p\.\s?m\.))/i);
  });

  // ---------------------------------------------------------------- home-03
  for (const notify of [false, true]) {
    test(`home-03 turning the reminder on after its time does not fire it at once (browser notice ${notify ? "on" : "off"})`, async ({ page }) => {
      await page.setViewportSize(PHONE);
      await boot(page, { now: "2026-10-28T21:30:00-05:00", days: ledger([-3, -2, -1]), notif: true });
      await page.click("#btn-reminder");
      if (notify) await page.click("#chk-browser-notify");
      await page.click("#reminder-done"); // "Activar recordatorio", default 18:00
      await page.clock.runFor(500);
      const r = await page.evaluate(() => ({ due: !document.getElementById("remind-due").hidden, notifs: window.__notifs.length, cfg: VTReminders.getConfig() }));
      expect(r.cfg.enabled).toBe(true);
      expect(r.due, "the due card").toBe(false);
      expect(r.notifs, "notifications fired").toBe(0);
      // Tomorrow it is a normal reminder.
      await page.clock.setSystemTime(new Date("2026-10-29T18:05:00-05:00"));
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await page.clock.runFor(300);
      const next = await page.evaluate(() => ({ due: !document.getElementById("remind-due").hidden, notifs: window.__notifs.length }));
      expect(next.due, "the due card the next day").toBe(true);
      expect(next.notifs).toBe(notify ? 1 : 0);
    });
  }

  test("home-03 changing a reminder's time to one already past does not fire it either", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await boot(page, { lang: "en", now: "2026-10-28T21:30:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["22:00"], { browserNotify: true }), notif: true });
    expect(await page.evaluate(() => document.getElementById("remind-due").hidden)).toBe(true);
    await page.click("#btn-reminder");
    await page.fill("#rem-time-1", "20:00");
    await page.locator("#rem-time-1").dispatchEvent("change");
    await page.keyboard.press("Escape");
    await page.clock.runFor(400);
    const r = await page.evaluate(() => ({ due: !document.getElementById("remind-due").hidden, notifs: window.__notifs.length, t: VTReminders.getConfig().times[0] }));
    expect(r.t).toBe("20:00");
    expect(r.due).toBe(false);
    expect(r.notifs).toBe(0);
  });

  // ---------------------------------------------------------------- QA-80
  // A Pro learner's second reminder (state-machine inventory, 2026-11-26): one "told today" flag for the day let
  // the earlier time spend it, so the second never came; and the second time's field was pre-filled with 09:00,
  // saved as if chosen, so every Pro learner was reminded in the morning instead of at the hour they picked.
  const due = (page) => page.evaluate(() => !document.getElementById("remind-due").hidden);
  /** Pro through the demo unlock (enableQaPro before boot), which outlives a reload. */
  async function asPro(page) {
    await page.evaluate(() => VTBilling.activateDemo("pro_monthly"));
    await page.reload();
    await page.clock.runFor(800);
  }
  /** Another moment of the same day, or of another, seen as a reload there. */
  async function at(page, when) {
    await page.clock.setSystemTime(new Date(when));
    await page.reload();
    await page.clock.runFor(800);
  }
  // `timesV: 2`: times read as chosen. A record without it is from before, and only a second 09:00 in it is not
  // (the old form's pre-fill; see below).
  const TWO = (times) => REMINDER_ON(times, { timesV: 2 });
  /** Whether the due card shows, read once the way in is drawn with a time: the same render decides both. */
  async function dueDrawn(page) {
    await expect(page.locator("#btn-reminder-label")).toHaveText(/\d:\d\d/);
    return due(page);
  }
  /** A field of the reminder dialog changed as the dialog's own handlers hear it. */
  async function change(page, id, value) {
    await page.fill(id, value);
    await page.locator(id).dispatchEvent("change");
  }
  const stored = (page) => page.evaluate(() => VTReminders.getConfig());

  test("QA-80 two times in a day: each is told once, the second as well", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    // Pro before the first is told: the tell then knows both times, and must mark only the one that has passed.
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "20:00"]) });
    await asPro(page);
    // The way in names both times (8:00 a. m. and 8:00 p. m.), not only the first.
    await expect(page.locator("#btn-reminder-label")).toHaveText(/8:00.*8:00/);
    await at(page, "2026-10-28T08:30:00-05:00");
    expect(await dueDrawn(page), "control: the morning one").toBe(true);
    await at(page, "2026-10-28T12:00:00-05:00");
    expect(await due(page), "told once: not again at noon").toBe(false);
    await at(page, "2026-10-28T20:30:00-05:00");
    expect(await due(page), "the evening one comes too").toBe(true);
  });

  // Red team round 1: the second time is Pro. A trial that ended kept it stored, and the free learner was told at
  // both times while the dialog hid the field that holds the second.
  test("QA-80 a free learner with a second time stored is told at the first only, and the way in names only it", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await boot(page, { now: "2026-10-28T08:30:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "20:00"]) });
    await expect.poll(() => due(page), "control: the first time is told").toBe(true);
    const label = page.locator("#btn-reminder-label");
    await expect(label).toContainText("8:00");
    await expect(label).not.toHaveText(/8:00.*8:00/);
    await at(page, "2026-10-28T20:30:00-05:00");
    expect(await due(page), "not told at the Pro time").toBe(false);
    expect(await page.evaluate(() => VTReminders.getConfig().times), "kept for a return to Pro").toEqual(["08:00", "20:00"]);
  });

  // Red team round 1: the old form's pre-filled 09:00 is still stored for learners who saved before QA-80. It is
  // not told and not named; the dialog says it is there, and asks.
  test("QA-80 a 09:00 the old form saved is not told, and the dialog says so", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T09:30:00-05:00");
    expect(await due(page), "the 09:00 nobody chose").toBe(false);
    await expect(page.locator("#btn-reminder-label")).not.toContainText("9:00");
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2")).toHaveValue("");
    await expect(page.locator("#rem-time-2-note")).toBeVisible();
    await expect(page.locator("#rem-time-2-note")).toContainText("9:00");
    // Plain words (red team round 2): the time in brackets, so no article to get wrong ("las 1:00"), no "versión",
    // and nothing to choose "de nuevo" that the same sentence says was never chosen.
    await expect(page.locator("#rem-time-2-note")).toHaveText(/\(9:00\s?a\.?\s?m\.?\)/);
    await expect(page.locator("#rem-time-2-note")).not.toHaveText(/versi[oó]n|de nuevo|\blas? \d/i);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T18:30:00-05:00");
    expect(await due(page), "control: the learner's own time").toBe(true);
  });

  // Red team round 1: one slot per time let a time moved later after it was told be told again, once per move.
  test("QA-80 a time moved later after it was told is not told again that day", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await boot(page, { lang: "en", now: "2026-10-28T18:30:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00"]) });
    await expect.poll(() => due(page), "control: told at 18:00").toBe(true);
    await page.click("#btn-reminder");
    await page.fill("#rem-time-1", "19:00");
    await page.locator("#rem-time-1").dispatchEvent("change");
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => VTReminders.getConfig().times)).toEqual(["19:00"]);
    await at(page, "2026-10-28T19:05:00-05:00");
    expect(await due(page), "one reminder a day, not one per move").toBe(false);
    await at(page, "2026-10-29T19:05:00-05:00");
    expect(await due(page), "control: the next day at the new time").toBe(true);
  });

  test("QA-80 the way in names the times in the order of the day, each once", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { days: ledger([-3, -2, -1]), reminders: TWO(["20:00", "08:00"]) });
    await asPro(page);
    const label = page.locator("#btn-reminder-label");
    await expect(label, "morning first, though entered second").toHaveText(/8:00\s?a\.?\s?m.*8:00\s?p\.?\s?m/i);
    await page.evaluate(() => VTReminders.setConfig({ times: ["18:00", "18:00"] }));
    await page.reload();
    await page.clock.runFor(800);
    expect(((await label.textContent()).match(/6:00/g) || []).length, "one time named once").toBe(1);
  });

  test("QA-80 a Pro learner who sets one time is reminded at that time only", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { days: ledger([-3, -2, -1]) });
    await page.evaluate(() => VTBilling.activateDemo("pro_monthly"));
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2-wrap"), "control: Pro sees the second time").toBeVisible();
    await expect(page.locator("#rem-time-2")).toHaveValue("");
    await page.click("#reminder-done");
    expect(await page.evaluate(() => VTReminders.getConfig().times)).toEqual(["18:00"]);
  });

  // ---------------------------------------------------------------- QA-90
  // Red team round 2 of PR #66. Which stored times are the learner's: every revision of the old form came with the
  // second field at 09:00 and no other time, so only a second 09:00 could be saved unchosen. Any other second time
  // a learner typed before `timesV` existed was silenced, and the note said they never chose it (RT-REM-1, UX-1).
  test("QA-80 a second time typed before this version still reminds, is named, and fills its field", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "07:30"]) });
    await asPro(page);
    await expect(page.locator("#btn-reminder-label"), "named, in the order of the day").toHaveText(/7:30.*6:00/);
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2")).toHaveValue("07:30");
    await expect(page.locator("#rem-time-2-note"), "nothing to ask about a time the learner typed").toBeHidden();
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T07:45:00-05:00");
    expect(await dueDrawn(page), "told at the learner's own 7:30").toBe(true);
  });

  // RT-REM-4: the old form saved [09:00, 09:00] for a learner whose first time was 09:00. The second adds nothing:
  // no note says 9:00 "is not told" while it is the first reminder, also once the first time moves.
  test("QA-80 a first time of 09:00 the old form saved twice is told once, and never asked about", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["09:00", "09:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T09:05:00-05:00");
    expect(await dueDrawn(page), "control: the 09:00 is the learner's first time").toBe(true);
    expect(((await page.locator("#btn-reminder-label").textContent()).match(/9:00/g) || []).length, "named once").toBe(1);
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-1")).toHaveValue("09:00");
    await expect(page.locator("#rem-time-2-note")).toBeHidden();
    await change(page, "#rem-time-1", "18:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00"]);
    await expect(page.locator("#rem-time-2-note"), "the old second 09:00 is not a question after the first moves").toBeHidden();
  });

  // RT-REM-4, in the dialog: the learner makes the asked-about 09:00 their first time. Nothing is left to ask.
  test("QA-80 the old 09:00 made the first time is no longer asked about", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2-note"), "control: asked").toBeVisible();
    await change(page, "#rem-time-1", "09:00");
    await expect(page.locator("#rem-time-2-note"), "not asked about the learner's own first time").toBeHidden();
    // Settled by the fields the learner leaves when the dialog closes, not by a value on the way (RV-REM-1).
    await page.keyboard.press("Escape");
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-1"), "control: the dialog is drawn from the record").toHaveValue("09:00");
    await change(page, "#rem-time-1", "18:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00"]);
    await expect(page.locator("#rem-time-2-note"), "the question was answered by the learner, not hidden").toBeHidden();
  });

  // TM-2: a 09:00 chosen in the second field is the learner's. The record is marked as read (`timesV` 2), or the
  // next read takes it for the old pre-fill: the field empties, the note asks, and it never reminds.
  test("QA-80 a second 09:00 chosen in the dialog stays chosen and reminds", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    await change(page, "#rem-time-2", "09:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00", "09:00"]);
    await expect(page.locator("#rem-time-2")).toHaveValue("09:00");
    await expect(page.locator("#rem-time-2-note")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#btn-reminder-label"), "both named").toHaveText(/9:00.*6:00/);
    await at(page, "2026-10-28T09:30:00-05:00");
    expect(await dueDrawn(page), "told at the chosen 09:00").toBe(true);
  });

  // RT-REM-2 (a): one threshold for the day could not say "18:00 still owed, 20:00 not". Moving the told 09:00 to
  // 20:00 silenced the untouched 18:00 and told the moved time again. Each field keeps its own.
  test("QA-80 moving a told time keeps it told and leaves an untouched time owed", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["09:00", "18:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T09:05:00-05:00");
    expect(await dueDrawn(page), "control: told at 09:00").toBe(true);
    await at(page, "2026-10-28T10:00:00-05:00");
    await page.click("#btn-reminder");
    await change(page, "#rem-time-1", "20:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["20:00", "18:00"]);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T18:05:00-05:00");
    expect(await dueDrawn(page), "the untouched 18:00 is still told").toBe(true);
    await at(page, "2026-10-28T20:05:00-05:00");
    expect(await dueDrawn(page), "the moved 09:00 was told already today").toBe(false);
  });

  // RT-REM-2: the told 09:00 moved onto the untouched 18:00 leaves one time, 18:00, and it keeps its own status:
  // the day then tells what the learner had set for it, the 09:00 and the 18:00, and no more.
  test("QA-80 moving a told time onto the other time leaves that one owed", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["09:00", "18:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T09:05:00-05:00");
    expect(await dueDrawn(page), "control: told at 09:00").toBe(true);
    await at(page, "2026-10-28T10:00:00-05:00");
    await page.click("#btn-reminder");
    await change(page, "#rem-time-1", "18:00");
    // Kept as the learner set them (RV-REM-2): every reader names and tells 18:00 once.
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00", "18:00"]);
    await expect(page.locator("#rem-time-2")).toHaveValue("18:00");
    await page.keyboard.press("Escape");
    expect(((await page.locator("#btn-reminder-label").textContent()).match(/6:00/g) || []).length, "named once").toBe(1);
    await at(page, "2026-10-28T18:05:00-05:00");
    expect(await dueDrawn(page), "the 18:00 the learner had not touched").toBe(true);
  });

  // RT-REM-2 (b): clearing the told morning time, the natural moment to drop one found annoying, silenced the
  // evening one that day. Fields are matched by place, not by the order of the day.
  test("QA-80 clearing a told time leaves the other one owed", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "08:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T08:05:00-05:00");
    expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
    await at(page, "2026-10-28T10:00:00-05:00");
    await page.click("#btn-reminder");
    await change(page, "#rem-time-2", "");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00"]);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T18:05:00-05:00");
    expect(await dueDrawn(page), "the evening time is told").toBe(true);
  });

  // TM-7: the other direction. A time not told yet and moved later is still owed that day.
  test("QA-80 moving a time not told yet keeps it owed that day", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "20:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T08:30:00-05:00");
    expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
    await at(page, "2026-10-28T12:00:00-05:00");
    await page.click("#btn-reminder");
    await change(page, "#rem-time-2", "21:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["08:00", "21:00"]);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T21:05:00-05:00");
    expect(await dueDrawn(page), "the moved evening time is told").toBe(true);
  });

  // The told times were one threshold (`lastNotifiedSlot`), or before QA-80 only the day. Read into today's set,
  // so nobody is told twice on the day this ships, and a Pro learner's later time is still owed.
  test("QA-80 a reminder told before this version is not told again that day, and a later time still is", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, {
      now: "2026-10-28T12:00:00-05:00",
      days: ledger([-3, -2, -1]),
      reminders: { ...TWO(["08:00", "20:00"]), lastNotifiedDay: TODAY, lastNotifiedSlot: 480 }
    });
    expect(await dueDrawn(page), "told at 08:00 before the update").toBe(false);
    await asPro(page);
    await at(page, "2026-10-28T20:30:00-05:00");
    expect(await dueDrawn(page), "the evening time was not told: one threshold is not the whole day").toBe(true);
    // Before QA-80 the day alone was kept, and counted for all of it.
    await page.evaluate((day) => localStorage.setItem("vt_reminders_v1", JSON.stringify({ enabled: true, times: ["18:00"], days: [0, 1, 2, 3, 4, 5, 6], lastNotifiedDay: day })), TODAY);
    await at(page, "2026-10-28T20:35:00-05:00");
    expect(await dueDrawn(page), "a day mark with no time").toBe(false);
  });

  // RT-REM-3, TM-9: the dialog built the times from its visible fields, so a free learner's first save erased the
  // second time a Pro plan had set, and nothing said it had stopped. It is kept, silent, said to be paused, and
  // it reminds again with Pro. The line names no plan to buy: the reminder is no way to the sale.
  test("QA-80 a free learner's save keeps the second time, says it is paused, and it reminds again with Pro", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "20:00"]) });
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2-wrap"), "control: no second field without Pro").toBeHidden();
    await expect(page.locator("#rem-time-2-paused")).toHaveText(/8:00\s?p\.?\s?m/i);
    await change(page, "#rem-time-1", "09:00");
    await expect.poll(async () => (await stored(page)).times, "kept through a save without Pro").toEqual(["09:00", "20:00"]);
    await page.keyboard.press("Escape");
    await asPro(page);
    await expect(page.locator("#btn-reminder-label")).toHaveText(/9:00.*8:00/);
    await at(page, "2026-10-28T20:30:00-05:00");
    expect(await dueDrawn(page), "told at the second time again").toBe(true);
  });

  // UX-4, UX-5: the note asked and could not be answered no (it came back on every open), and any other change
  // threw the time away. A live region filled before the dialog opened said nothing; the field it explains now
  // has it as its description.
  test("QA-80 the note on the old 09:00 describes its field, outlives other saves, and No lets it go for good", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    const note = page.locator("#rem-time-2-note");
    const t2 = page.locator("#rem-time-2");
    await expect(note).toBeVisible();
    await expect(t2).toHaveAccessibleDescription(/9:00/);
    await change(page, "#rem-time-1", "19:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["19:00"]);
    await expect(note, "still asked after another change").toBeVisible();
    await page.keyboard.press("Escape");
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-1"), "control: the dialog is drawn from the record").toHaveValue("19:00");
    await expect(note, "and after the dialog closes on it").toBeVisible();
    await page.click("#rem-time-2-drop");
    await expect(note).toBeHidden();
    await expect(t2, "focus stays in the dialog, on the field the note was about").toBeFocused();
    await expect(t2).toHaveAccessibleDescription("");
    await page.keyboard.press("Escape");
    await page.reload();
    await page.clock.runFor(800);
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-1"), "control: the dialog is drawn from the record").toHaveValue("19:00");
    await expect(note, "the answer is kept").toBeHidden();
  });

  test("QA-80 the note on the old 09:00 answered yes makes it the second reminder", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    await page.click("#rem-time-2-keep");
    await expect(page.locator("#rem-time-2")).toHaveValue("09:00");
    await expect(page.locator("#rem-time-2")).toBeFocused();
    await expect(page.locator("#rem-time-2-note")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#btn-reminder-label"), "both named").toHaveText(/9:00.*6:00/);
    await at(page, "2026-10-28T09:30:00-05:00");
    expect(await dueDrawn(page), "told at the 09:00 kept").toBe(true);
  });

  // ---------------------------------------------------------------- QA-90, the review of its fix
  // The review of red team round 2 (RV-REM-1, RV-REM-2). A time field fires `change` at each key that makes a time,
  // and with "" when one is erased, in Chromium as in Firefox; the dialog saves on each. page.fill sets the end
  // value in one step, so the tests above never saw the values on the way. These type as a learner does.
  /** Keys pressed in a field of the dialog (names such as "Backspace", or text); returns the values it changed to. */
  async function typeIn(page, id, keys) {
    await page.evaluate(() => {
      window.__remChanges = [];
      if (window.__remHeard) return;
      window.__remHeard = true;
      document.addEventListener("change", (e) => /^rem-time-/.test(e.target.id) && window.__remChanges.push(e.target.value), true);
    });
    await page.locator(id).focus();
    for (const k of keys) await (/^[A-Z][a-z]+/.test(k) ? page.keyboard.press(k) : page.keyboard.type(k));
    return page.evaluate(() => window.__remChanges);
  }

  // RV-REM-1 (a): judged against the last save, the 13:00 typed on the way from 21:00 to 22:00 had passed at 19:00
  // and was marked told, and 22:00 took that over: the evening reminder never came. The told 08:00 stays told.
  test("QA-80 a time not told yet, retyped by keyboard through a time already past, is still owed that day", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["21:00", "08:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T08:05:00-05:00");
    expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
    await at(page, "2026-10-28T19:00:00-05:00");
    await page.click("#btn-reminder");
    const seen = await typeIn(page, "#rem-time-1", ["Backspace", "10"]);
    expect(seen, "control: the field went through an empty value and a time already past").toEqual(["", "13:00", "22:00"]);
    expect((await stored(page)).times).toEqual(["22:00", "08:00"]);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T19:30:00-05:00");
    expect(await dueDrawn(page), "the 08:00 told this morning and the 13:00 typed on the way are not owed").toBe(false);
    await at(page, "2026-10-28T22:05:00-05:00");
    expect(await dueDrawn(page), "the moved evening time is told").toBe(true);
  });

  // RV-REM-1 (b): erased on the way, the told 08:00 dropped its status, and the 21:00 it became was told again.
  test("QA-80 a told time retyped by keyboard is not told again that day", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "08:00"]) });
    await asPro(page);
    await at(page, "2026-10-28T08:05:00-05:00");
    expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
    await at(page, "2026-10-28T10:00:00-05:00");
    await page.click("#btn-reminder");
    const seen = await typeIn(page, "#rem-time-2", ["Backspace", "0900p"]);
    expect(seen[0], "control: the field was empty on the way").toBe("");
    expect(seen.at(-1)).toBe("21:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00", "21:00"]);
    await page.keyboard.press("Escape");
    await at(page, "2026-10-28T18:05:00-05:00");
    expect(await dueDrawn(page), "control: the untouched 18:00 is told").toBe(true);
    await at(page, "2026-10-28T21:05:00-05:00");
    expect(await dueDrawn(page), "the morning time moved to 21:00 was told already today").toBe(false);
  });

  // RV-REM-2: two equal fields were merged at save and the dialog redrawn from the record, so the first field
  // passing through the second's 13:00 emptied the second, and the next key saved the first alone: erased for good.
  test("QA-80 the first time retyped by keyboard through the second's time keeps the second", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["21:00", "13:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    const seen = await typeIn(page, "#rem-time-1", ["10"]);
    expect(seen, "control: the first field went through the second's time").toEqual(["13:00", "22:00"]);
    await expect(page.locator("#rem-time-2")).toHaveValue("13:00");
    expect((await stored(page)).times).toEqual(["22:00", "13:00"]);
    await page.keyboard.press("Escape");
    await expect(page.locator("#btn-reminder-label"), "both named").toHaveText(/1:00.*10:00/);
  });

  // RV-REM-1: an erased first field was saved as "18:00" and the dialog redrawn with it while the learner typed.
  test("QA-80 an erased first time is neither saved nor drawn over, and another save keeps the stored one", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["09:00", "18:00"]), notif: true });
    await asPro(page);
    await page.click("#btn-reminder");
    expect(await typeIn(page, "#rem-time-1", ["Backspace"]), "control: the change was heard").toEqual([""]);
    await expect(page.locator("#rem-time-1"), "left as the learner made it").toHaveValue("");
    await expect(page.locator("#rem-time-2")).toHaveValue("18:00");
    expect((await stored(page)).times).toEqual(["09:00", "18:00"]);
    // Another save while the first field is empty: the browser notice ticked.
    await page.click("#chk-browser-notify");
    await expect.poll(async () => (await stored(page)).browserNotify).toBe(true);
    expect((await stored(page)).times, "the stored first time, not 18:00").toEqual(["09:00", "18:00"]);
    await expect(page.locator("#rem-time-1")).toHaveValue("09:00");
  });

  // A time told while the dialog is open (the tab came back after 18:00) is told: the saves after it, judged
  // against the dialog's opening, keep it, or the close tells it a second time.
  test("QA-80 a time told while the dialog is open stays told through its saves", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, {
      now: "2026-10-28T17:55:00-05:00",
      days: ledger([-3, -2, -1]),
      reminders: REMINDER_ON(["18:00", "21:00"], { timesV: 2, browserNotify: true }),
      notif: true
    });
    await asPro(page);
    await page.click("#btn-reminder");
    await page.clock.setSystemTime(new Date("2026-10-28T18:01:00-05:00"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.clock.runFor(300);
    await expect.poll(() => page.evaluate(() => window.__notifs.length), "control: told at 18:00, the dialog open").toBe(1);
    await change(page, "#rem-time-2", "22:00");
    await expect.poll(async () => (await stored(page)).times).toEqual(["18:00", "22:00"]);
    await page.keyboard.press("Escape");
    await expect(page.locator("#btn-reminder-label"), "the close redrew home").toHaveText(/6:00.*10:00/);
    expect(await page.evaluate(() => window.__notifs.length), "18:00 not told twice").toBe(1);
  });

  // The old 09:00 was settled by any save whose fields settled it, also one on the way: a first field passing
  // through 09:00 dropped the question for good. The fields as the learner leaves them settle it, at the close.
  test("QA-80 the old 09:00 stays asked about when the first time passes through 09:00 on the way to another", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await enableQaPro(page);
    await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
    await asPro(page);
    await page.click("#btn-reminder");
    const note = page.locator("#rem-time-2-note");
    await expect(note, "control: asked").toBeVisible();
    // 6:00 p.m. to 9:30 a.m.: morning first, then the hour, then the minutes.
    const seen = await typeIn(page, "#rem-time-1", ["ArrowRight", "ArrowRight", "ArrowUp", "ArrowLeft", "ArrowLeft", "9", "30"]);
    expect(seen, "control: the first field went through 09:00").toContain("09:00");
    expect(seen.at(-1)).toBe("09:30");
    await expect(note, "still asked").toBeVisible();
    await page.keyboard.press("Escape");
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-1"), "control: the dialog is drawn from the record").toHaveValue("09:30");
    await expect(note, "still asked after the close").toBeVisible();
  });

  // RV-REM-2's trade-off: two equal fields are kept as two. On a plan without a second time, the second is not
  // "paused" while the same time rings as the first.
  test("QA-80 a second time equal to the first is not called paused on a plan without it", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await boot(page, { days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "20:00"]) });
    await page.click("#btn-reminder");
    await expect(page.locator("#rem-time-2-paused"), "control: a time of its own is paused").toHaveText(/8:00\s?p\.?\s?m/i);
    // UX3-5: the line is heard on Tab, as the first field's description, while it shows.
    await expect(page.locator("#rem-time-1")).toHaveAccessibleDescription(/8:00\s?p\.?\s?m.*pausa/i);
    await page.keyboard.press("Escape");
    await page.evaluate(() => VTReminders.setConfig({ times: ["18:00", "18:00"] }));
    await page.reload();
    await page.clock.runFor(800);
    await page.click("#btn-reminder");
    await expect(page.locator("#btn-reminder-label"), "control: the dialog's redraw ran").toHaveText(/6:00/);
    await expect(page.locator("#rem-time-2-paused")).toBeHidden();
    await expect(page.locator("#rem-time-1"), "and the field is described by nothing hidden").toHaveAccessibleDescription("");
  });

  // ---------------------------------------------------------------- QA-93
  // Red team round 3 of PR #66. Round 2 carried each time's told status by the field's place, and one set held both
  // real tells and "not owed" marks. Each time now keeps its own marks by its minute (js/reminders.js carryMarks).

  test.describe("QA-93", () => {
    // RT3-REM-1: Chromium fires `change` with "" at a leading 0 or a Backspace in a part of a time field. The dialog
    // saved "" for the second field and its redraw wrote "" into the field, which clears the parts already typed: the
    // learner's next keys made no time, and the chosen 9:00 p.m. was erased from the record.
    for (const [keys, end] of [
      [["08"], "20:00"],
      [["ArrowRight", "Backspace", "30"], "21:30"]
    ]) {
      test(`QA-93 the second time retyped by keyboard through an empty value keeps the keys typed (${keys.join(" ")})`, async ({ page }) => {
        await page.setViewportSize(LAPTOP);
        await enableQaPro(page);
        await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "21:00"]) });
        await asPro(page);
        await page.click("#btn-reminder");
        const seen = await typeIn(page, "#rem-time-2", keys);
        expect(seen[0], "control: the field was empty on the way, and that was saved").toBe("");
        await expect(page.locator("#rem-time-2")).toHaveValue(end);
        expect((await stored(page)).times).toEqual(["08:00", end]);
        await page.keyboard.press("Escape");
        await expect(page.locator("#btn-reminder-label"), "both named").toHaveText(/8:00.*(8|9):(00|30)/);
      });
    }

    // RT3-REM-2: matched by place, the 18:00 typed into field 1 took over the told 08:00's status, and clearing the
    // duplicate in field 2, the one way to keep only the evening time (field 1 cannot be emptied), silenced it.
    test("QA-93 dropping a told first time keeps the evening time the learner kept owed", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await enableQaPro(page);
      await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "18:00"]) });
      await asPro(page);
      await at(page, "2026-10-28T08:05:00-05:00");
      expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
      await at(page, "2026-10-28T10:00:00-05:00");
      await page.click("#btn-reminder");
      expect((await typeIn(page, "#rem-time-1", ["06", "00", "p"])).at(-1)).toBe("18:00");
      expect(await typeIn(page, "#rem-time-2", ["Backspace"]), "control: the second field cleared").toEqual([""]);
      expect((await stored(page)).times).toEqual(["18:00"]);
      await page.keyboard.press("Escape");
      await at(page, "2026-10-28T18:05:00-05:00");
      expect(await dueDrawn(page), "the 18:00 the learner kept is told").toBe(true);
    });

    // RT3-REM-3: on a plan without a second time, the paused one was matched by place as "untouched", and the first
    // field moved onto it took its status: never told. Made the first time at 19:00, 7:30 a.m. was told at once.
    test("QA-93 a free learner who makes the paused second time the first is not reminded again that day", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await boot(page, {
        now: "2026-10-28T19:00:00-05:00",
        days: ledger([-3, -2, -1]),
        reminders: REMINDER_ON(["18:00", "07:30"], { timesV: 2, browserNotify: true, lastNotifiedDay: TODAY, toldMins: [1080] }),
        notif: true
      });
      expect(await dueDrawn(page), "control: 18:00 was told already").toBe(false);
      await page.click("#btn-reminder");
      await expect(page.locator("#rem-time-2-paused"), "control: 7:30 a.m. is the paused second time").toHaveText(/7:30\s?a\.?\s?m/i);
      expect((await typeIn(page, "#rem-time-1", ["07", "30", "a"])).at(-1)).toBe("07:30");
      await page.click("#reminder-done");
      await expect(page.locator("#btn-reminder-label"), "control: the close redrew home").toHaveText(/7:30/);
      expect(await due(page), "no due card").toBe(false);
      expect(await page.evaluate(() => window.__notifs.length), "no notification").toBe(0);
    });

    // RT3-REM-4: switched on after 18:00, the 18:00 was marked "not owed" in the same set as real tells, and the
    // next opening read it as told: the 21:00 it was moved to never reminded. In one opening it did.
    test("QA-93 set up after its time, then moved to a later time in a second opening, the reminder still comes that day", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await boot(page, { now: "2026-10-28T19:00:00-05:00", days: ledger([-3, -2, -1]) });
      await page.click("#btn-reminder");
      await page.click("#reminder-done"); // "Activar recordatorio", default 18:00
      await expect(page.locator("#btn-reminder-label"), "control: switched on at 6:00 p.m.").toHaveText(/6:00/);
      expect(await due(page), "control: 18:00 had passed, not owed").toBe(false);
      await page.click("#btn-reminder");
      expect((await typeIn(page, "#rem-time-1", ["09"])).at(-1)).toBe("21:00");
      await page.keyboard.press("Escape");
      await at(page, "2026-10-28T21:05:00-05:00");
      expect(await dueDrawn(page), "told at 21:00").toBe(true);
    });

    // RT3-REM-5: a told minute in the record that the dialog's own saves had not written was "heard" as told and
    // pinned to its field: another tab's passed 6:30 p.m. (not owed) silenced whatever this tab then put in that field.
    for (const [keys, end, check] of [
      [["9"], "21:30", "2026-10-28T21:35:00-05:00"],
      [["9", "00"], "21:00", "2026-10-28T21:05:00-05:00"]
    ]) {
      test(`QA-93 another tab's save is not heard as a tell: the time set in this tab is owed (${end})`, async ({ page }) => {
        await page.setViewportSize(LAPTOP);
        await enableQaPro(page);
        await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "21:00"]) });
        await asPro(page);
        await at(page, "2026-10-28T18:05:00-05:00");
        expect(await dueDrawn(page), "control: told at 18:00").toBe(true);
        await at(page, "2026-10-28T19:00:00-05:00");
        const b = await page.context().newPage();
        await enableQaPro(b);
        await b.setViewportSize(LAPTOP);
        await b.goto(BASE + "/", { waitUntil: "domcontentloaded" });
        await b.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTDays);
        await b.clock.runFor(800);
        await page.click("#btn-reminder");
        await b.click("#btn-reminder");
        expect((await typeIn(b, "#rem-time-2", ["6", "30"])).at(-1), "control: tab B set 6:30 p.m.").toBe("18:30");
        await expect(page.locator("#rem-time-2"), "control: this tab drew tab B's time").toHaveValue("18:30");
        expect((await typeIn(page, "#rem-time-2", keys)).at(-1)).toBe(end);
        await page.keyboard.press("Escape");
        await b.close();
        await at(page, check);
        expect(await dueDrawn(page), `the ${end} set here is told`).toBe(true);
      });
    }

    // RV3-REM-1 (the review of this fix): the "moved" mark still followed the field's place. A told 08:00 taken out
    // by putting 18:00 into its field moved nowhere, and the 21:00 typed into the other field was told as a third
    // reminder that day; typed over the 08:00 it was not. The same times now remind the same, whatever their fields.
    for (const [arrangement, steps] of [
      ["21:00 typed over the told time", [["#rem-time-1", ["09", "00", "p"]]]],
      ["18:00 put into field 1, then 21:00 into field 2", [["#rem-time-1", ["06", "00", "p"]], ["#rem-time-2", ["09", "00", "p"]]]]
    ]) {
      test(`QA-93 a told time taken out is moved to the new time in either field: not told again that day (${arrangement})`, async ({ page }) => {
        await page.setViewportSize(LAPTOP);
        await enableQaPro(page);
        await boot(page, { now: "2026-10-28T07:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "18:00"]) });
        await asPro(page);
        await at(page, "2026-10-28T08:05:00-05:00");
        expect(await dueDrawn(page), "control: told at 08:00").toBe(true);
        await at(page, "2026-10-28T10:00:00-05:00");
        await page.click("#btn-reminder");
        for (const [id, keys] of steps) await typeIn(page, id, keys);
        expect([...(await stored(page)).times].sort(), "control: the same two times").toEqual(["18:00", "21:00"]);
        await page.keyboard.press("Escape");
        await at(page, "2026-10-28T18:05:00-05:00");
        expect(await dueDrawn(page), "control: the untouched 18:00 is told").toBe(true);
        await at(page, "2026-10-28T21:05:00-05:00");
        expect(await dueDrawn(page), "21:00 is the 08:00 moved, told already today").toBe(false);
      });
    }

    // RV3-REM-2 (the review of this fix): RT3-REM-1's redraw writes the second field only when the record says
    // something else, also when the dialog opens. A field half typed reads "" like no second time, so it came back
    // with its parts while the record had none, and minutes typed then made a time of the hidden hour.
    test("QA-93 a second time left half typed opens empty, as the record has it", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await enableQaPro(page);
      await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["08:00", "21:00"]) });
      await asPro(page);
      await page.click("#btn-reminder");
      const t2 = page.locator("#rem-time-2");
      const halfTyped = () => t2.evaluate((el) => el.validity.badInput);
      expect(await typeIn(page, "#rem-time-2", ["ArrowRight", "Backspace"]), "control: the minutes erased, saved as no second time").toEqual([""]);
      expect(await halfTyped(), "control: the hour is kept while the dialog is open").toBe(true);
      expect((await stored(page)).times).toEqual(["08:00"]);
      await page.keyboard.press("Escape");
      await expect(page.locator("#btn-reminder-label"), "control: the close redrew home").toHaveText(/8:00/);
      await page.click("#btn-reminder");
      await expect(page.locator("#reminder-modal")).toBeVisible();
      expect(await halfTyped(), "opened on the record: no part of a time is left").toBe(false);
      expect(await typeIn(page, "#rem-time-2", ["ArrowRight", "45"]), "minutes alone make no time").toEqual([]);
      expect((await stored(page)).times).toEqual(["08:00"]);
    });

    // UX3-4: the note stated a fact and two buttons followed, 5 px under it and 5 px over the next setting, in the
    // calendar buttons' style; "No, gracias" answered an offer the screen never made, and was heard with no context.
    test("QA-93 the note on the old 09:00 asks its question, and its two answers are a group named by it, set apart", async ({ page }) => {
      await page.setViewportSize(PHONE);
      await enableQaPro(page);
      await boot(page, { now: "2026-10-28T08:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
      await asPro(page);
      await page.click("#btn-reminder");
      const note = page.locator("#rem-time-2-note");
      await expect(note, "control: asked").toBeVisible();
      await expect(note).toHaveText(/\?$/);
      const group = page.getByRole("group", { name: /9:00.*\?$/ });
      await expect(group.getByRole("button")).toHaveText(["Avísame también a esa hora", "No, gracias"]);
      const box = await page.evaluate(() => {
        const r = (sel) => document.querySelector(sel).getBoundingClientRect();
        const ask = document.querySelector("#rem-time-2-ask");
        const bg = (el) => getComputedStyle(el).backgroundColor;
        const clear = (c) => c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c);
        let under = ask.parentElement;
        while (under && clear(bg(under))) under = under.parentElement;
        return {
          ask: r("#rem-time-2-ask"),
          note: r("#rem-time-2-note"),
          next: document.querySelector("#chk-browser-notify").closest(".retain-check").getBoundingClientRect(),
          own: clear(bg(ask)) ? null : bg(ask),
          under: under ? bg(under) : null
        };
      });
      expect(box.own, "the block paints a background of its own").not.toBeNull();
      expect(box.own, "and it differs from the surface it sits on").not.toBe(box.under);
      expect(box.note.left - box.ask.left, "the note sits inside the block, not on its edge").toBeGreaterThanOrEqual(8);
      expect(box.next.top - box.ask.bottom, "the next setting is set apart from the block").toBeGreaterThanOrEqual(12);
    });
  });

  test.describe("QA-97", () => {
    const notifs = (p) => p.evaluate(() => window.__notifs.length);
    /** A second tab of the same browser, never seeded again: a granted notice that counts, toasts silent. */
    async function secondTab(page) {
      const b = await page.context().newPage();
      await b.addInitScript(() => {
        sessionStorage.setItem("vt_e2e", "1");
        window.__notifs = [];
        const N = function (title) {
          window.__notifs.push(String(title));
          return {};
        };
        Object.defineProperty(N, "permission", { get: () => "granted" });
        N.requestPermission = async () => "granted";
        window.Notification = N;
      });
      await b.setViewportSize(LAPTOP);
      await b.goto(BASE + "/", { waitUntil: "domcontentloaded" });
      await b.waitForFunction(() => !!window.VTApp && !!window.VTLoop && !!window.VTDays);
      await b.clock.runFor(800);
      return b;
    }
    /** The browser notice ticked in an open dialog, once its save is stored. */
    async function tickNotice(page) {
      await page.click("#chk-browser-notify");
      await expect.poll(async () => (await stored(page)).browserNotify).toBe(true);
    }

    // RT4-REM-1: a time new to the reminders was "set after it passed" by the clock of whatever save came later. The
    // 6:00 p.m. typed at 5:58 p.m. was silenced by the notice box ticked at 6:00:30 p.m. (Chrome's permission prompt
    // answered late), and never reminded that day. It is judged when it was typed.
    for (const [typedAt, owed] of [
      ["2026-10-28T17:58:00-05:00", true],
      ["2026-10-28T18:00:30-05:00", false]
    ]) {
      test(`QA-97 a time typed ${owed ? "before" : "after"} it passed, then the notice ticked after it: ${owed ? "told at the close" : "not owed (home-03)"}`, async ({ page }) => {
        await page.setViewportSize(LAPTOP);
        await boot(page, { now: "2026-10-28T17:58:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["20:00"]), notif: true });
        await page.click("#btn-reminder");
        await page.clock.setSystemTime(new Date(typedAt));
        expect((await typeIn(page, "#rem-time-1", ["06", "00", "p"])).at(-1)).toBe("18:00");
        await page.clock.setSystemTime(new Date("2026-10-28T18:00:30-05:00"));
        await tickNotice(page);
        await page.keyboard.press("Escape");
        await expect(page.locator("#reminder-modal")).toBeHidden();
        await expect(page.locator("#btn-reminder-label"), "control: the close redrew home").toHaveText(/6:00/);
        expect(await due(page), owed ? "the due card at the close" : "control: no due card").toBe(owed);
        expect(await notifs(page), owed ? "one notice" : "control: no notice").toBe(owed ? 1 : 0);
      });
    }

    // RT4-REM-2: tab A's dialog, open since 5:00 p.m., rebuilt "not owed" from its own opening, where the reminder was
    // on: tab B had switched it off before 6:00 p.m. and on after it, and A's next save dropped that mark. B then told
    // the 6:00 p.m. at once, a reminder switched on after its time.
    test("QA-97 another tab switched the reminder on after its time: a save in a dialog left open does not make it owed", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await boot(page, { now: "2026-10-28T17:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00"]), notif: true });
      await page.click("#btn-reminder");
      const b = await secondTab(page);
      await page.clock.setSystemTime(new Date("2026-10-28T17:30:00-05:00"));
      await b.click("#btn-reminder");
      await b.click("#chk-reminders");
      await b.click("#reminder-cancel");
      await page.clock.runFor(300);
      await expect(page.locator("#chk-reminders"), "control: tab A drew the reminder off").not.toBeChecked();
      await page.clock.setSystemTime(new Date("2026-10-28T19:00:00-05:00"));
      await b.click("#btn-reminder");
      await b.click("#reminder-done"); // "Activar recordatorio"
      await page.clock.runFor(300);
      await expect(page.locator("#chk-reminders"), "control: tab A drew it on again").toBeChecked();
      expect((await stored(page)).skipMins, "control: switched on after 6:00 p.m., not owed").toEqual([1080]);
      await page.clock.setSystemTime(new Date("2026-10-28T19:05:00-05:00"));
      await tickNotice(page);
      await page.keyboard.press("Escape");
      await page.clock.runFor(300);
      await expect(b.locator("#chk-browser-notify"), "control: tab B drew tab A's save").toBeChecked();
      expect((await stored(page)).skipMins, "the mark is kept").toEqual([1080]);
      expect([await due(page), await due(b)], "no due card in either tab").toEqual([false, false]);
      expect([await notifs(page), await notifs(b)], "no notice in either tab").toEqual([0, 0]);
      await b.close();
    });

    test("QA-97 control: the same steps in one tab tell nothing", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await boot(page, { now: "2026-10-28T17:30:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00"]), notif: true });
      await page.click("#btn-reminder");
      await page.click("#chk-reminders");
      await page.click("#reminder-cancel");
      await page.clock.setSystemTime(new Date("2026-10-28T19:00:00-05:00"));
      await page.click("#btn-reminder");
      await page.click("#reminder-done");
      await page.clock.setSystemTime(new Date("2026-10-28T19:05:00-05:00"));
      await page.click("#btn-reminder");
      await tickNotice(page);
      await page.keyboard.press("Escape");
      await expect(page.locator("#reminder-modal")).toBeHidden();
      expect((await stored(page)).skipMins).toEqual([1080]);
      expect(await due(page)).toBe(false);
      expect(await notifs(page)).toBe(0);
    });

    // RT4-W-2: the way in was drawn under the plan of the moment and nothing drew it again when the plan changed: a
    // trial started here (or Salir, or a licence renewed) left "Recordatorio: 6:00 p. m." over two reminders.
    test("QA-97 a trial started on Inicio: the way in names both times at once", async ({ page }) => {
      await page.setViewportSize(LAPTOP);
      await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "21:00"]) });
      const label = page.locator("#btn-reminder-label");
      await expect(label, "control: on the free plan the paused 9:00 p.m. is not named").toHaveText(/6:00/);
      await expect(label).not.toHaveText(/9:00/);
      expect(await page.evaluate(() => VTBilling.startTrial().ok), "control: the trial started").toBe(true);
      await expect(label, "both times named, without leaving Inicio").toHaveText(/6:00.*9:00/);
    });

    // UX4-3: the dialog was centred, so a block appearing or hiding below the field being typed in moved the whole
    // card, and the field with it: 109 px at 375 px wide when the note on the old 09:00 hid at the last key of a second
    // time, 23 px down and back as the first time passed through the paused one.
    /** The top of `watch` after each key typed into `id`, and whether `block` showed after each. */
    async function topsWhileTyping(page, id, keys, watch, block) {
      await page.locator(id).focus();
      const read = () => page.evaluate(([w, b]) => ({ top: Math.round(document.querySelector(w).getBoundingClientRect().top), shown: !document.querySelector(b).hidden }), [watch, block]);
      const seen = [await read()];
      for (const k of keys) {
        await page.keyboard.type(k);
        seen.push(await read());
      }
      return seen;
    }
    for (const [name, size] of [
      ["375x812", { width: 375, height: 812 }],
      ["1280x720", { width: 1280, height: 720 }]
    ]) {
      test(`QA-97 the second time typed while the note on the old 09:00 shows: the field does not move (${name})`, async ({ page }) => {
        await page.setViewportSize(size);
        await enableQaPro(page);
        await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
        await asPro(page);
        await page.click("#btn-reminder");
        const seen = await topsWhileTyping(page, "#rem-time-2", ["0", "8", "3", "0", "p"], "#rem-time-2", "#rem-time-2-ask");
        expect(seen[0].shown && !seen.at(-1).shown, "control: the note showed, and hid at the last key").toBe(true);
        expect((await stored(page)).times, "control: the time typed is kept").toEqual(["18:00", "20:30"]);
        expect(seen.map((s) => s.top), "the field stays where it was").toEqual(seen.map(() => seen[0].top));
        const card = await page.locator("#retain-panel").boundingBox();
        expect(card.y, "the card starts on screen").toBeGreaterThanOrEqual(0);
        expect(Math.abs(card.x + card.width / 2 - size.width / 2), "and stays centred across").toBeLessThanOrEqual(1);
      });

      test(`QA-97 the first time typed through the paused second time: the field does not move (${name})`, async ({ page }) => {
        await page.setViewportSize(size);
        await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00", "20:00"]) });
        await page.click("#btn-reminder");
        const seen = await topsWhileTyping(page, "#rem-time-1", ["0", "8", "3", "0"], "#rem-time-1", "#rem-time-2-paused");
        expect(seen.map((s) => s.shown), "control: the paused line hid at 8:00 p.m. and came back at 8:03 p.m.").toEqual([true, true, false, true, true]);
        expect(seen.map((s) => s.top), "the field stays where it was").toEqual(seen.map(() => seen[0].top));
      });
    }

    // Found with UX4-3: centred in an overlay that did not scroll, a card taller than the window was cut at both
    // ends, and "Listo" could not be reached at 375x560 while the note on the old 09:00 showed.
    test("QA-97 on a short phone window the whole dialog is reachable, the note on the old 09:00 showing", async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 560 });
      await enableQaPro(page);
      await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["18:00", "09:00"]) });
      await asPro(page);
      await page.click("#btn-reminder");
      await expect(page.locator("#rem-time-2-ask"), "control: the note shows").toBeVisible();
      const top = await page.locator("#retain-panel").boundingBox();
      expect(top.y, "the card's top is on screen").toBeGreaterThanOrEqual(0);
      await page.locator("#reminder-done").scrollIntoViewIfNeeded();
      await expect(page.locator("#reminder-done")).toBeInViewport();
      await page.locator("#reminder-done").click();
      await expect(page.locator("#reminder-modal")).toBeHidden();
    });

    /** The browser's prompt for notices, open until the test answers it in the page: `window.__answer("granted")`. */
    const ASKS = () => {
      let perm = "default";
      const N = function (title) {
        window.__notifs.push(String(title));
        return {};
      };
      Object.defineProperty(N, "permission", { get: () => perm });
      N.requestPermission = () =>
        new Promise((resolve) => {
          window.__answer = (a) => {
            perm = a;
            resolve(a);
          };
        });
      window.Notification = N;
    };
    /** The notice box ticked in tab A's open dialog, with the browser's prompt up. */
    async function tickWhileAsked(page) {
      await page.addInitScript(ASKS);
      await page.setViewportSize(LAPTOP);
      await boot(page, { now: "2026-10-28T10:00:00-05:00", days: ledger([-3, -2, -1]), reminders: TWO(["18:00"]) });
      await page.click("#btn-reminder");
      await page.click("#chk-browser-notify");
      await page.waitForFunction(() => typeof window.__answer === "function");
    }
    /** Run the page's clock until `fn` holds in it: the other tab's redraw waits on a timer of the page's clock. */
    const until = (page, fn, message) =>
      expect
        .poll(
          async () => {
            await page.clock.runFor(150);
            return page.evaluate(fn);
          },
          { message }
        )
        .toBe(true);

    // RV4-REM-1 (the review of red team round 4): the notice box was read back after the browser's prompt, and a
    // redraw while the prompt was up (another tab's save, or the plan changing) had unticked it. The learner allowed
    // notices, the box showed unticked and none came. The answer decides the box.
    for (const answer of ["granted", "denied"]) {
      test(`QA-97 the notice ticked, another tab saves while the browser asks, then ${answer === "granted" ? "allowed: it is on" : "refused (control): it is off"}`, async ({ page }) => {
        await tickWhileAsked(page);
        const b = await secondTab(page);
        await b.click("#btn-reminder");
        await change(b, "#rem-time-1", "19:00");
        await until(page, () => document.getElementById("rem-time-1").value === "19:00", "control: tab A drew tab B's save, the prompt still up");
        await page.evaluate((a) => window.__answer(a), answer);
        const on = answer === "granted";
        await expect.poll(async () => (await stored(page)).browserNotify, on ? "saved on" : "control: saved off").toBe(on);
        await expect(page.locator("#chk-browser-notify"), on ? "the box shows it on" : "control: the box shows it off").toBeChecked({ checked: on });
        expect((await stored(page)).times, "control: tab B's time is kept").toEqual(["19:00"]);
        await b.close();
      });
    }

    // The answer decides the box only for the change that asked: unticked again while the prompt is up, the untick stands.
    test("QA-97 the notice ticked, unticked while the browser asks, then allowed: the untick stands", async ({ page }) => {
      await tickWhileAsked(page);
      await page.click("#chk-browser-notify");
      await expect(page.locator("#chk-browser-notify"), "control: unticked while the prompt is up").not.toBeChecked();
      await page.evaluate(() => window.__answer("granted"));
      await expect.poll(() => page.evaluate(() => Notification.permission), "control: the browser allowed notices").toBe("granted");
      await page.keyboard.press("Escape");
      await expect(page.locator("#reminder-modal")).toBeHidden();
      expect((await stored(page)).browserNotify, "the learner's untick is saved").toBe(false);
      await page.click("#btn-reminder");
      await expect(page.locator("#chk-browser-notify"), "opened again, the box is unticked").not.toBeChecked();
    });
  });

  // ---------------------------------------------------------------- home-01
  test("home-01 the due-reminder text follows the language when it is switched", async ({ page }) => {
    const ES = /^(Unos minutos de voz|Hoy también cuenta|Tu estudio está listo)/;
    const EN = /^(A few minutes of voice|Today counts too|Your studio is ready)/;
    for (const [from, to] of [
      ["es", "en"],
      ["en", "es"]
    ]) {
      const p = await page.context().newPage();
      await p.setViewportSize(LAPTOP);
      await boot(p, { lang: from, reminders: REMINDER_ON(["00:01"]), days: ledger([-3, -2, -1]) });
      const text = () => p.evaluate(() => document.getElementById("remind-due-text").textContent.trim());
      await expect(p.locator("#remind-due")).toBeVisible();
      expect(await text()).toMatch(from === "es" ? ES : EN);
      await p.evaluate((l) => window.VTI18n.setLang(l), to);
      await p.clock.runFor(300);
      expect(await text(), `${from} -> ${to}`).toMatch(to === "es" ? ES : EN);
      await p.evaluate((l) => window.VTI18n.setLang(l), from);
      await p.clock.runFor(300);
      expect(await text(), `back to ${from}`).toMatch(from === "es" ? ES : EN);
      await p.close();
    }
  });

  // ---------------------------------------------------------------- home-04
  for (const [lang, name, vp] of VIEWS) {
    test(`home-04 unticking the reminder keeps focus in the dialog and Escape still closes it (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, days: ledger([-3, -2, -1]), reminders: REMINDER_ON() });
      await page.click("#btn-reminder");
      await page.clock.runFor(300);
      await page.focus("#chk-reminders");
      await page.keyboard.press("Space");
      await page.clock.runFor(300);
      const f = await focusInfo(page);
      expect(f.shown, `focus on ${f.id}`).toBe(true);
      expect(f.inModal, `focus on ${f.id}`).toBe(true);
      await page.keyboard.press("Escape");
      await page.clock.runFor(300);
      expect(await page.evaluate(() => document.getElementById("reminder-modal").hidden)).toBe(true);
      const g = await focusInfo(page);
      expect(g.shown, "focus after the dialog closed: " + g.id).toBe(true);
    });
  }

  // ---------------------------------------------------------------- home-15
  VIEWS.forEach(([lang, name, vp]) => {
    for (const how of ["Escape", "close"]) {
      test(`home-15 closing the done card leaves focus on a visible control (${how}, ${lang}, ${name})`, async ({ page }) => {
        await page.setViewportSize(vp);
        await boot(page, { lang, cardOn: true, days: ledger([-3, -2, -1]) });
        await page.click("#btn-next-step");
        await page.clock.runFor(800);
        for (let i = 0; i < 6 && (await page.evaluate(() => VTApp.getState().view)) === "exercise"; i += 1) {
          const exerciseId = await page.evaluate(() => VTApp.getState().exercise.id);
          await page.click("#btn-practice-start");
          await expect.poll(() => page.evaluate(() => VTApp.getState().practiceLive), {
            timeout: 12000, message: "practice is live before advancing the clock"
          }).toBe(true);
          // A focus/credit contract, not an animation/DSP test: avoid replaying
          // thousands of rendering frames. Verify the real ledger afterward.
          await page.clock.runFor(1000);
          await page.clock.fastForward(39000);
          await page.clock.runFor(200);
          await page.evaluate(() => window.VTApp.advanceStructured("next"));
          await page.clock.runFor(600);
          const credited = await page.evaluate((day) => VTDays.read().days[day]?.ex || [], TODAY);
          expect(credited, "the real practice ledger credits " + exerciseId).toContain(exerciseId);
        }
        await page.clock.runFor(800);
        expect(await page.evaluate(() => document.getElementById("loop-done").hidden), "the done card is open").toBe(false);
        if (how === "Escape") await page.keyboard.press("Escape");
        else await page.click("#loop-done-close");
        await page.clock.runFor(500);
        expect(await page.evaluate(() => document.getElementById("loop-done").hidden)).toBe(true);
        const f = await focusInfo(page);
        expect(f.shown, "focus is on " + f.id).toBe(true);
      });
    }
  });

  test("home-15 dismissing the welcome back or the due card does not drop focus on the body", async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    // welcome back (classic comeback)
    await boot(page, { lang: "en", query: CLASSIC, days: ledger([-9, -8, -7], { bank: 0 }) });
    await expect(page.locator("#welcome-back")).toBeVisible();
    await page.focus("#wb-dismiss");
    await page.keyboard.press("Enter");
    await page.clock.runFor(200);
    await expect(page.locator("#welcome-back")).toBeHidden();
    let f = await focusInfo(page);
    expect(f.shown, "after #wb-dismiss focus is on " + f.id).toBe(true);
    // due card. The first page is closed: another open tab that shares this
    // storage would see the reminder seeded here, be the one to announce it, and
    // mark it told (one announcement per day, in whichever tab sees it first).
    const ctx = page.context();
    await page.close();
    const p2 = await ctx.newPage();
    await p2.setViewportSize(LAPTOP);
    await boot(p2, { lang: "en", days: ledger([-3, -2, -1]), reminders: REMINDER_ON(["00:01"]) });
    await expect(p2.locator("#remind-due")).toBeVisible();
    await p2.focus("#rd-dismiss");
    await p2.keyboard.press("Enter");
    await p2.clock.runFor(200);
    await expect(p2.locator("#remind-due")).toBeHidden();
    f = await focusInfo(p2);
    expect(f.shown, "after #rd-dismiss focus is on " + f.id).toBe(true);
  });

  // ---------------------------------------------------------------- home-05
  test("home-05 a calendar reminder between 00:00 and 00:59 keeps its hour", async ({ page }) => {
    await boot(page);
    const r = await page.evaluate(() =>
      ["00:00", "00:30", "00:45", "09:00", "18:00"].map((t) => [t, (VTReminders.buildIcs({ time: t, freq: "DAILY" }).match(/DTSTART:\d{8}T(\d{6})/) || [])[1]])
    );
    r.forEach(([t, got]) => expect(got, `time ${t}`).toBe(t.replace(":", "") + "00"));
  });

  // ---------------------------------------------------------------- home-06 / home-09
  for (const lang of ["es", "en"]) {
    test(`home-06 classic arm: two rest days spent are said as two (${lang})`, async ({ page }) => {
      await page.setViewportSize(PHONE);
      await boot(page, { lang, toasts: true, query: CLASSIC, days: ledger([-8, -7, -6, -5, -4, -3], { bank: 2 }) });
      const r = await page.evaluate(() => ({ toasts: window.__toasts, used: VTDays.read().rest.used.length }));
      expect(r.used).toBe(2);
      const t = r.toasts.find((x) => /descanso|rest day/i.test(x)) || "";
      expect(t).toMatch(lang === "es" ? /Usamos 2 días de descanso/ : /We used 2 rest days/);
    });
  }

  test("home-09 classic arm: a gap the rest days covered is not welcomed back", async ({ page }) => {
    await page.setViewportSize(PHONE);
    // Practised up to two days ago; yesterday missed and covered by a rest day.
    await boot(page, { toasts: true, query: CLASSIC, days: ledger([-7, -6, -5, -4, -3, -2], { bank: 1 }) });
    const r = await page.evaluate(() => ({ toasts: window.__toasts, comeback: VTDays.summary().comeback, away: VTDays.summary().daysAway }));
    expect(r.comeback).toBe(false);
    expect(r.away).toBeGreaterThanOrEqual(2);
    await expect(page.locator("#welcome-back")).toBeHidden();
  });

  // ---------------------------------------------------------------- home-07 / home-08
  for (const [lang, name, vp] of VIEWS) {
    test(`home-07 comeback: the size chips switch the offer (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, days: ledger([-9, -8, -7], { bank: 0 }) });
      expect(await page.evaluate(() => document.getElementById("next-step-card").dataset.loop)).toBe("back");
      for (const tier of ["ess", "class"]) {
        await page.click(`#loop-tiers [data-tier="${tier}"]`);
        await page.clock.runFor(300);
        const r = await page.evaluate(() => ({
          pressed: document.querySelector('#loop-tiers [aria-pressed="true"]')?.dataset.tier,
          cta: document.getElementById("btn-next-step").innerText.replace(/\s+/g, " ")
        }));
        expect(r.pressed, r.cta).toBe(tier);
        expect(r.cta).toMatch(tier === "ess" ? /Esencial|Essential/ : /Clase|Class/);
      }
    });
  }

  for (const [lang, name, vp] of VIEWS) {
    test(`home-08 done today: another round of a different size does not rename what was done (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, days: ledger([-2, -1], { basicsToday: true, len: "min" }) });
      const read = () =>
        page.evaluate(() => ({
          state: document.getElementById("next-step-card").dataset.loop,
          title: document.getElementById("next-step-title").innerText.trim(),
          cta: document.getElementById("btn-next-step").innerText.replace(/\s+/g, " ").trim()
        }));
      const before = await read();
      expect(before.state).toBe("done");
      expect(before.title).toMatch(lang === "es" ? /Mínimo/ : /Minimum/);
      await page.click('#loop-tiers [data-tier="ess"]');
      await page.clock.runFor(300);
      const after = await read();
      expect(after.state).toBe("done");
      expect(after.title).toBe(before.title);
      expect(after.cta).toMatch(lang === "es" ? /Esencial/ : /Essential/);
    });
  }

  // ---------------------------------------------------------------- home-10 / home-17
  test("home-10 classic arm: the welcome back is on the first screen and the start panel keeps the one primary", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await boot(page, { query: CLASSIC, days: ledger([-9, -8, -7], { bank: 0 }) });
    await expect(page.locator("#welcome-back")).toBeVisible();
    const r = await page.evaluate(() => {
      const wb = document.getElementById("welcome-back").getBoundingClientRect();
      const first = [...document.querySelectorAll("#view-home .btn-primary, #view-home .btn-practice")].filter((b) => {
        const rc = b.getBoundingClientRect();
        return rc.width > 0 && rc.height > 0 && !b.closest("[hidden]") && rc.top < innerHeight;
      });
      return { top: Math.round(wb.top + scrollY), vh: innerHeight, primaries: first.map((b) => b.id || b.className) };
    });
    expect(r.top).toBeLessThan(r.vh);
    expect(r.primaries, "primary buttons on the first screen").toHaveLength(1);
    // directly under the due-reminder slot, above the start panel
    const order = await page.evaluate(() => {
      const wb = document.getElementById("welcome-back");
      const rd = document.getElementById("remind-due");
      const sp = document.getElementById("start-panel");
      return { afterRd: !!(rd.compareDocumentPosition(wb) & Node.DOCUMENT_POSITION_FOLLOWING), beforePanel: !!(wb.compareDocumentPosition(sp) & Node.DOCUMENT_POSITION_FOLLOWING) };
    });
    expect(order).toEqual({ afterRd: true, beforePanel: true });
  });

  test("home-17 classic arm: only one welcome-back button starts the SH air ladder", async ({ page }) => {
    await boot(page, { query: CLASSIC, days: ledger([-9, -8, -7], { bank: 0 }) });
    await expect(page.locator("#wb-air")).toHaveCount(0);
    const labels = await page.locator("#welcome-back button:visible").allInnerTexts();
    expect(labels.length).toBe(3);
    await page.click("#wb-micro");
    await page.clock.runFor(700);
    expect(await page.evaluate(() => VTApp.getState().exercise?.id)).toBe("s15-sh-air-ladder");
  });

  // ---------------------------------------------------------------- home-11
  for (const [lang, name, vp] of VIEWS) {
    test(`home-11 no Notification support: the browser-notice row is not offered (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, toasts: true, noNotif: true, days: ledger([-3, -2, -1]) });
      expect(await page.evaluate(() => "Notification" in window)).toBe(false);
      await page.click("#btn-reminder");
      await page.clock.runFor(300);
      await expect(page.locator("#chk-browser-notify")).toBeHidden();
      await expect(page.locator("#reminder-done")).toBeVisible();
    });
  }

  test("home-11 with notification support the row is still there", async ({ page }) => {
    await boot(page, { notif: true, days: ledger([-3, -2, -1]) });
    await page.click("#btn-reminder");
    await expect(page.locator("#chk-browser-notify")).toBeVisible();
  });

  // ---------------------------------------------------------------- home-13 / home-14
  for (const [lang, name, vp] of VIEWS) {
    test(`home-13 five-minute arm: the reminder button says 5 (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, query: FIVE, reminders: REMINDER_ON(["00:01"]), days: ledger([-3, -2, -1]) });
      await expect(page.locator("#remind-due")).toBeVisible();
      const r = await page.evaluate(() => ({ btn: document.getElementById("rd-start").innerText.trim(), size: document.getElementById("btn-next-step").innerText.replace(/\s+/g, " ") }));
      expect(r.size).toMatch(/5 min/);
      expect(r.btn).toMatch(/5 min/);
      expect(r.btn).not.toMatch(/3 min/);
    });
  }

  for (const lang of ["es", "en"]) {
    test(`home-14 loop arm: the reminder text and the calendar event say the same minutes as the button (${lang})`, async ({ page }) => {
      await boot(page, { lang, reminders: REMINDER_ON(["00:01"]), days: ledger([-3, -2, -1]) });
      const r = await page.evaluate((isEs) => {
        const msgs = new Set();
        for (let i = 0; i < 80; i += 1) msgs.add(VTReminders.evaluate(isEs).message);
        const ics = VTReminders.buildIcs({ freq: "DAILY", time: "18:00", isEs });
        return { msgs: [...msgs], btn: document.getElementById("rd-start").innerText.trim(), summary: (ics.match(/SUMMARY:(.*)/) || [])[1] || "" };
      }, lang === "es");
      expect(r.btn).toMatch(/3 min/);
      r.msgs.forEach((m) => {
        expect(m).not.toMatch(/\{min\}/);
        if (/\d/.test(m)) expect(m).toMatch(/\b3\b/);
      });
      expect(r.msgs.some((m) => /\b3 minut/.test(m))).toBe(true);
      expect(r.summary).not.toMatch(/10.15/);
      expect(r.summary).toMatch(/\(3 min\)/);
    });
  }

  test("home-14 classic arm: the reminder and the calendar keep the 5-minute micro-session", async ({ page }) => {
    await boot(page, { query: CLASSIC, reminders: REMINDER_ON(["00:01"]), days: ledger([-3, -2, -1]) });
    const r = await page.evaluate(() => {
      const msgs = new Set();
      for (let i = 0; i < 80; i += 1) msgs.add(VTReminders.evaluate(true).message);
      return { msgs: [...msgs], summary: (VTReminders.buildIcs({ time: "18:00", isEs: true }).match(/SUMMARY:(.*)/) || [])[1] || "", btn: document.getElementById("rd-start").innerText.trim() };
    });
    expect(r.btn).toBe("▶ 5 min");
    expect(r.msgs.some((m) => /5 minutos/.test(m))).toBe(true);
    expect(r.summary).toMatch(/\(5 min\)/);
  });

  // ---------------------------------------------------------------- cross-10
  ["es", "en"].forEach((lang) => {
    for (const exerciseId of ["s4-lip-trills", "v1-diction"]) {
      test(`cross-10 the first practice day is not "1 días" (${lang}, ${exerciseId})`, async ({ page }) => {
        await boot(page, { lang, toasts: true });
        const toast = await page.evaluate((id) => {
          const day = VTDays.record({ exerciseId: id, sec: 90 });
          VTLoop.onPractice({ exerciseId: id, source: "test", day });
          return { text: document.querySelector("#toast")?.textContent || "", n: VTDays.summary().practiceDays };
        }, exerciseId);
        expect(toast.n).toBe(1);
        expect(toast.text).not.toMatch(/(^|¡)1 (días|days|practice days)/);
        expect(toast.text).toMatch(lang === "es" ? /primer día/i : /first practice day|first day/i);
      });
    }
  });

  test("cross-10 later milestones keep the plural", async ({ page }) => {
    await boot(page, { lang: "en", toasts: true, days: ledger([-6, -5, -4, -3, -2, -1, 0].slice(0, 6)) });
    const t = await page.evaluate(() => {
      const day = VTDays.record({ exerciseId: "s4-lip-trills", sec: 90 });
      VTLoop.onPractice({ exerciseId: "s4-lip-trills", source: "test", day });
      return { n: VTDays.summary().practiceDays, text: document.querySelector("#toast")?.textContent || "" };
    });
    expect(t.n).toBe(7);
    expect(t.text).toMatch(/\b7\b/);
  });

  // ---------------------------------------------------------------- home-18
  for (const [lang, name, vp] of VIEWS) {
    test(`home-18 the days before the first practice day are not drawn as missed (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      // The first day ever is today, a Wednesday.
      await boot(page, { lang, days: ledger([0], { bank: 0 }) });
      const r = await page.evaluate(() =>
        [...document.querySelectorAll("#loop-today .loop-day")].map((li) => ({ cls: li.className, label: li.getAttribute("aria-label") }))
      );
      expect(r).toHaveLength(7);
      expect(r.filter((d) => /is-missed/.test(d.cls)).map((d) => d.label)).toEqual([]);
      const monday = r[0];
      expect(monday.cls).toMatch(/is-before/);
      expect(monday.label).not.toMatch(/sin práctica|no practice/);
      expect(monday.label).toMatch(/26/);
      // a day missed after the first one still is
      expect(r[2].cls).toMatch(/is-today/);
    });
  }

  test("home-18 a gap after the first day is still a missed day, and the Historial span follows the same rule", async ({ page }) => {
    await boot(page, { days: ledger([-6, -3], { bank: 0 }) });
    const r = await page.evaluate(() => {
      const wk = VTDays.summary().week.map((d) => d.state);
      const span = VTDays.span("2026-10-20", "2026-10-28").map((d) => d.key + ":" + d.state);
      return { wk, span };
    });
    // First day sung: Fri 22. Tue 20 is before it; Fri 23 (between two days sung) and this week's Mon and Tue were missed.
    expect(r.span.find((s) => s.startsWith("2026-10-20"))).toMatch(/before/);
    expect(r.span.find((s) => s.startsWith("2026-10-23"))).toMatch(/missed/);
    expect(r.wk.includes("missed")).toBe(true);
  });

  // ---------------------------------------------------------------- banner
  const SESSION = (status) => ({
    mode: "structured",
    track: "singing",
    path: "basic",
    order: ["s4-lip-trills", "s27-lip-trill-solfege", "s5-sirens", "s7-humming", "s9-pitch-match"],
    index: 1,
    status,
    startedAt: "2026-10-28T14:00:00.000Z",
    pausedAt: status === "paused" ? "2026-10-28T14:02:00.000Z" : null,
    completedIds: ["s4-lip-trills"]
  });

  for (const lang of ["es", "en"]) {
    test(`exercise-routine-banner-text-under-buttons the banner text ends before its buttons at 390 px (${lang}, after reload)`, async ({ page }) => {
      await page.setViewportSize(PHONE);
      await boot(page, { lang, days: ledger([-3, -2, -1]), session: SESSION("active") });
      for (const when of ["first load", "after reload"]) {
        if (when === "after reload") {
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => !!window.VTApp);
          await page.clock.runFor(500);
        }
        await expect(page.locator("#session-banner")).toBeVisible();
        const m = await page.evaluate(() => {
          const t = document.getElementById("session-banner-text");
          const btns = [...document.querySelectorAll("#session-banner .controls-row .btn")].filter((b) => !b.hidden && b.getBoundingClientRect().width > 0);
          const rects = [];
          const walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            const r = document.createRange();
            r.selectNodeContents(n);
            const clip = n.parentElement.getBoundingClientRect();
            const cs = getComputedStyle(n.parentElement);
            for (const b of r.getClientRects()) {
              const hidden = cs.overflow === "hidden" || cs.overflowX === "hidden";
              rects.push({ left: b.left, right: hidden ? Math.min(b.right, clip.right) : b.right, top: b.top, bottom: b.bottom });
            }
          }
          const hits = [];
          for (const b of btns) {
            const br = b.getBoundingClientRect();
            for (const r of rects) {
              const ix = Math.min(r.right, br.right) - Math.max(r.left, br.left);
              const iy = Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top);
              if (ix > 1 && iy > 3) hits.push(b.textContent.trim() + " by " + Math.round(ix));
            }
          }
          const pos = t.querySelector(".session-banner-pos");
          const textRight = Math.max(...rects.map((r) => r.right));
          const btnLeft = Math.min(...btns.map((b) => b.getBoundingClientRect().left));
          return { text: t.textContent.trim(), pos: pos ? pos.textContent.trim() : "", hits, textRight: Math.round(textRight), btnLeft: Math.round(btnLeft) };
        });
        expect(m.hits, `${when}: "${m.text}" ${m.textRight} vs buttons at ${m.btnLeft}`).toEqual([]);
        expect(m.textRight).toBeLessThanOrEqual(m.btnLeft);
        // where you are is never cut: the position alone, then the route name
        expect(m.pos).toBe(lang === "es" ? "Ejercicio 2 de 5" : "Exercise 2 of 5");
        expect(m.text).toMatch(lang === "es" ? /Tareas de la clase/ : /Class homework/);
      }
    });
  }

  // ---------------------------------------------------------------- home-12
  for (const [lang, name, vp] of VIEWS) {
    test(`home-12 the paused-session toast sits under the banner it points at (${lang}, ${name})`, async ({ page }) => {
      await page.setViewportSize(vp);
      await boot(page, { lang, toasts: true, days: ledger([-3, -2, -1]), session: SESSION("paused") });
      await page.waitForFunction(() => document.getElementById("toast")?.classList.contains("show"));
      // The toast slides in with a CSS transition, which runs in real time.
      await page.waitForTimeout(450);
      const r = await page.evaluate(() => {
        const t = document.getElementById("toast").getBoundingClientRect();
        const b = document.getElementById("session-banner").getBoundingClientRect();
        const ix = Math.max(0, Math.min(t.right, b.right) - Math.max(t.left, b.left));
        const iy = Math.max(0, Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top));
        return { overlap: Math.round(ix * iy), toast: [Math.round(t.top), Math.round(t.bottom)], banner: [Math.round(b.top), Math.round(b.bottom)], text: document.getElementById("toast").textContent };
      });
      expect(r.text).toMatch(/aviso superior|top banner/);
      expect(r.overlap, `toast ${r.toast} over banner ${r.banner}`).toBe(0);
    });
  }

  // ---------------------------------------------------------------- home-19
  test("home-19 the Spanish guided-session toast has its separators", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await boot(page, { toasts: true, query: CLASSIC, days: ledger([-3, -2, -1]) });
    await page.selectOption("#session-path", "basic");
    await page.click("#btn-structured");
    await page.clock.runFor(700);
    const t = await page.evaluate(() => window.__toasts.find((x) => /^Sesión guiada/.test(x)) || "");
    expect(t).toMatch(/^Sesión guiada · [^·]+ · .+ \(\d+ ejercicios\)$/);
    const keys = await page.evaluate(() => {
      const S = window.VTI18n.strings;
      const n = (s) => (String(s).match(/ · /g) || []).length;
      return { es: n(S.es["toast.structuredStart"]), en: n(S.en["toast.structuredStart"]) };
    });
    expect(keys.es).toBe(keys.en);
  });
});
