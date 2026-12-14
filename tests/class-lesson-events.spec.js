// @ts-check
/**
 * The class lessons' own two analytics events (js/modes/class-kit.js, docs/65):
 *
 * - lesson_start when a lesson's take goes live (its first microphone frame, Idle → Listen);
 * - lesson_complete once per take, at the first moment the take has reached step 4 (how was it?) and the effort
 *   question has an answer: at the tap on the lesson's chips, or, for an answer first given in the rating form
 *   after Stop, when the take is saved.
 *
 * Each carries the exercise id and nothing else. These read both what the page raised (the device's own log,
 * `vt_analytics_v1`) and what it handed to the network (every fetch and beacon to the events endpoint), so a
 * lesson that raised its effort answer would fail here even though the wire filter would strip it. The kit's
 * own rules, each beside its wrong behaviour, are tests/node/lesson-events.test.mjs.
 *
 * Wrong behaviours modelled here (qa/mutants/lesson-events.mjs, set lessonevents): no id passed at Start, a
 * lesson that sends past the analytics switch by a request js/analytics.js never makes, the finish held back
 * until Stop, a ticked box taken for the answer, a save whose form answer is never reported, and an unanswered
 * form read as a 0. The kit's other wrong behaviours (a second finish, a finish on reaching step 4, a start on
 * every frame or at the mount, the effort riding on the event) are killed in node and fail here as well.
 */
const { test, expect } = require("@playwright/test");
const { readdirSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { boot, openExercise, startPractice } = require("./helpers/e2e");

const ENDPOINT = "https://events.test/v1/events";
// Outside the region where the law asks first, so events are sent at once (js/region-gate.js reads the zone).
// The page's CSP would stop any request to the test endpoint before the network sees it, so a send by another way
// than js/analytics.js's (an XHR, an image) would go unseen: with it bypassed, every one reaches `net` below. The
// CSP itself is held by tests/node/csp*.test.mjs and the real endpoint is the one its connect-src names.
test.use({ timezoneId: "America/Lima", bypassCSP: true });

/**
 * The modes that run on the kit's four-step frame: every js/modes file that registers a mode and calls
 * K.lesson(). Read from the source, so a lesson added later is in the run below without editing this spec.
 */
const MODES_DIR = path.join(__dirname, "..", "js", "modes");
const KIT_MODES = readdirSync(MODES_DIR)
  .filter((f) => f.endsWith(".js"))
  .map((f) => readFileSync(path.join(MODES_DIR, f), "utf8"))
  .filter((src) => /\bK\.lesson\(/.test(src))
  .map((src) => (/\.register\("(\w+)"/.exec(src) || [])[1])
  .filter(Boolean);

/**
 * A page that sends: not marked as an end-to-end run or as automated (the client sends nothing from either),
 * with every request to the endpoint recorded in the page as it is made and answered there, so nothing leaves
 * the machine. `optOut` sets what the guide's analytics switch sets, before the page loads. Whatever still
 * reaches the network for the endpoint by another way (an XHR, an image, a fetch kept from before) is counted
 * on its way out, in `net`, and answered there; see noOtherWay().
 * @param {import('@playwright/test').Page} page
 * @param {{ optOut?: boolean, mic?: 'silent'|'deny' }} [opts]
 * @returns {Promise<{ net: string[] }>}
 */
async function bootSending(page, opts = {}) {
  const net = [];
  await page.route("https://events.test/**", (route) => {
    net.push(route.request().postData() || route.request().url());
    return route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  });
  await page.addInitScript(
    ({ ep, optOut }) => {
      window.VT_ANALYTICS_ENDPOINT = ep;
      Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false, configurable: true });
      try {
        localStorage.setItem("vt_mic_primed_v1", "1");
        if (optOut) localStorage.setItem("vt_analytics_optout_v1", "1");
      } catch {
        /* the spec fails on its precondition below */
      }
      window.__wire = [];
      const ours = (url) => String(url).startsWith("https://events.test/");
      const fetch0 = window.fetch;
      window.fetch = function (url, init) {
        if (!ours(url)) return fetch0.apply(this, arguments);
        window.__wire.push(String((init && init.body) || ""));
        return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } }));
      };
      const beacon0 = navigator.sendBeacon?.bind(navigator);
      navigator.sendBeacon = (url, body) => {
        if (!ours(url)) return beacon0 ? beacon0(url, body) : false;
        window.__wire.push(String(body || ""));
        return true;
      };
    },
    { ep: ENDPOINT, optOut: !!opts.optOut }
  );
  await boot(page, { lang: "es", automated: false, mic: opts.mic || "silent" });
  await page.waitForFunction(() => !!window.VTAnalytics?.remoteState);
  // Precondition, so a test cannot pass because nothing could be sent at all
  expect(await page.evaluate(() => window.VTAnalytics.remoteState())).toEqual(
    opts.optOut ? { sending: false, reason: "opted_out", optedOut: true } : { sending: true, reason: null, optedOut: false }
  );
  return { net };
}

/**
 * Nothing reached the endpoint but through js/analytics.js. Control in the same page: a request sent now by
 * another way does arrive, and alone, so the capture works and nothing came before it.
 * @param {import('@playwright/test').Page} page
 * @param {string[]} net
 */
async function noOtherWay(page, net) {
  await page.evaluate((ep) => {
    const x = new XMLHttpRequest();
    x.open("POST", ep + "?sentinel");
    x.send("sentinel");
  }, ENDPOINT);
  await expect.poll(() => net).toEqual(["sentinel"]);
}

/**
 * Flush, then every event the page raised and every event it handed to the network, as [name, props].
 * @param {import('@playwright/test').Page} page
 */
async function events(page) {
  return page.evaluate(() => {
    window.VTAnalytics.flush();
    const wire = window.__wire.flatMap((b) => JSON.parse(b).events || []).map((e) => [e.name, e.props]);
    let raised = [];
    try {
      raised = (JSON.parse(localStorage.getItem("vt_analytics_v1") || "null")?.events || []).map((e) => [e.name, e.props]);
    } catch {
      raised = [["<unreadable log>", {}]];
    }
    return { wire, raised };
  });
}

/** Credit the take with 20 s of practice: a rating needs 15 s (js/app.js canSaveRatedTake). */
async function creditTake(page) {
  await page.evaluate(() => {
    const sp = window.VTApp.getState().sessionPractice;
    sp.everStarted = true;
    sp.accumulatedMs = Math.max(sp.accumulatedMs || 0, 20000);
  });
}

/**
 * Save the stopped take from the rating form's details with `effort` in its effort list ("" leaves it unanswered),
 * and wait until the take is kept with that answer, so a missing event is not a save that never happened.
 * @param {import('@playwright/test').Page} page
 * @param {string} id
 * @param {string} effort
 */
async function saveWithForm(page, id, effort) {
  await page.locator("#rate-more").evaluate((d) => (d.open = true));
  await page.locator('#metrics-form select[name="effort"]').selectOption(effort);
  await page.locator("#btn-complete").click();
  const kept = () => page.evaluate((x) => window.VTStorage.getProgress()?.[x]?.history?.[0]?.metrics?.effort ?? null, id);
  await expect.poll(kept).toBe(effort);
}

const lessonOnly = (list) => list.filter(([n]) => n === "lesson_start" || n === "lesson_complete");
const pair = (id) => [
  ["lesson_start", { exerciseId: id }],
  ["lesson_complete", { exerciseId: id }]
];

/** Start a take and wait for the lesson to go live (its Next shows only then). */
async function startLesson(page) {
  await startPractice(page);
  await expect(page.locator("#mode-hud [data-cls-next]")).toBeVisible();
  await expect(page.locator("#mode-hud .cls-stage").nth(0)).toHaveAttribute("aria-current", "step");
}

/** Next to step 4 (how was it?), whose effort question is then on screen. A step that moved on by itself is not pressed again. */
async function toStepFour(page) {
  const next = page.locator("#mode-hud [data-cls-next]");
  const four = page.locator("#mode-hud .cls-stage").nth(3);
  for (let i = 0; i < 3 && (await four.getAttribute("aria-current")) !== "step"; i++) await next.click();
  await expect(four).toHaveAttribute("aria-current", "step");
  await expect(page.locator("#mode-hud [data-cls-rate]")).toBeVisible();
}

/** Stop the take, and make sure it stopped: a Stop that never happened would pass every "no finish" check. */
async function stop(page) {
  const btn = page.locator("#btn-practice-stop");
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(btn).toBeHidden();
}

test.describe("class lessons: lesson_start and lesson_complete", () => {
  test("one lesson run sends one lesson_start and one lesson_complete, each with the exercise id and nothing else", async ({ page }) => {
    const { net } = await bootSending(page);
    await openExercise(page, "s29-m-scale");
    // Opening the lesson is not starting it
    expect(lessonOnly((await events(page)).raised)).toEqual([]);
    await startLesson(page);
    await toStepFour(page);
    // The boxes are optional: a ticked one finishes nothing, the effort answer is what the finish waits for
    await page.locator('#mode-hud [data-cls-flag="pain"]').check();
    await expect(page.locator("#mode-hud [data-cls-advice]")).toContainText("Para por hoy");
    expect(lessonOnly((await events(page)).wire)).toEqual([["lesson_start", { exerciseId: "s29-m-scale" }]]);
    await page.locator('#mode-hud [data-cls-effort="7"]').click();
    // Finished at the tap, before Stop: a learner who answers and then leaves did finish
    expect(lessonOnly((await events(page)).wire)).toEqual(pair("s29-m-scale"));
    // A changed answer, and another pass that comes back to step 4 and is answered again, are the same take
    await page.locator('#mode-hud [data-cls-effort="4"]').click();
    await page.locator("#mode-hud [data-cs-again]").click();
    await expect(page.locator("#mode-hud .cls-stage").nth(2)).toHaveAttribute("aria-current", "step");
    await page.locator("#mode-hud [data-cls-next]").click();
    await expect(page.locator("#mode-hud .cls-stage").nth(3)).toHaveAttribute("aria-current", "step");
    await page.locator('#mode-hud [data-cls-effort="2"]').click();
    await expect(page.locator('#mode-hud [data-cls-effort="2"]')).toHaveAttribute("aria-pressed", "true");
    await stop(page);
    const { wire, raised } = await events(page);
    // What left the page, in order, and what the page raised: the effort answer is in neither
    expect(lessonOnly(wire)).toEqual(pair("s29-m-scale"));
    expect(lessonOnly(raised)).toEqual(pair("s29-m-scale"));
    // Control: the page sends, and the take's own events are there beside them
    expect(wire.some(([n, p]) => n === "practice_start" && p.exerciseId === "s29-m-scale")).toBe(true);
    await noOtherWay(page, net);
  });

  test("every lesson on the kit's frame sends its own start and finish once, by its own id", async ({ page }) => {
    // Each lesson mode builds its own steps on the kit; a mode that skipped the kit's rating, or mounted
    // without the id, would leave its lesson out of the funnel without a sound
    test.setTimeout(120000);
    const { net } = await bootSending(page);
    const lessons = await page.evaluate(
      (modes) =>
        [...window.VT_EXERCISES.vocal, ...window.VT_EXERCISES.singing]
          .map((e) => e.id)
          .filter((id) => modes.includes(window.VT_PRACTICE_PROFILES[id]?.mode)),
      KIT_MODES
    );
    // Control: the lessons are found, the class's song-line take (an older mode) is not among them
    expect(KIT_MODES.length).toBeGreaterThanOrEqual(6);
    const known = ["s29-m-scale", "s30-m-to-ma", "s31-melody-memory", "s32-chord-hold", "s33-harmony-line", "s34-i-to-a", "s35-twang-ney"];
    expect(lessons).toEqual(expect.arrayContaining(known));
    expect(lessons).not.toContain("s36-song-line-apply");
    for (const id of lessons) {
      await openExercise(page, id);
      await startLesson(page);
      await toStepFour(page);
      await page.locator('#mode-hud [data-cls-effort="3"]').click();
      await stop(page);
    }
    const { wire } = await events(page);
    expect(lessonOnly(wire)).toEqual(lessons.flatMap(pair));
    await noOtherWay(page, net);
  });

  test("control: Stop in step 1 sends a start and no finish, nor does a step 4 left unanswered; the next take is a new one", async ({ page }) => {
    const { net } = await bootSending(page);
    await openExercise(page, "s30-m-to-ma");
    await startLesson(page);
    // A click that reaches the hidden effort chips in step 1 (a script, a stale handler) is no finish either
    await page.evaluate(() => document.querySelector('#mode-hud [data-cls-effort="3"]')?.click());
    await stop(page);
    expect(lessonOnly((await events(page)).wire)).toEqual([["lesson_start", { exerciseId: "s30-m-to-ma" }]]);
    // Second take: to step 4 and Stop with no answer. A click that still reaches the chips after Stop (an event
    // dispatched at one: they are disabled) is no finish either: Stop is the last moment the chips answer for the
    // take (docs/65), and an answer after it goes in the rating form (the form test below). Two guards hold this,
    // the chips' own and the tap's check that the take is not stopped; it takes losing both to fail
    await startLesson(page);
    await toStepFour(page);
    await stop(page);
    await page.locator('#mode-hud [data-cls-effort="5"]').dispatchEvent("click");
    expect(lessonOnly((await events(page)).wire)).toEqual([
      ["lesson_start", { exerciseId: "s30-m-to-ma" }],
      ["lesson_start", { exerciseId: "s30-m-to-ma" }]
    ]);
    // Third take, answered: its own finish, so the once-only mark belonged to a take, not to the page
    await startLesson(page);
    await toStepFour(page);
    await page.locator('#mode-hud [data-cls-effort="5"]').click();
    await stop(page);
    const { wire } = await events(page);
    expect(lessonOnly(wire)).toEqual([
      ["lesson_start", { exerciseId: "s30-m-to-ma" }],
      ["lesson_start", { exerciseId: "s30-m-to-ma" }],
      ...pair("s30-m-to-ma")
    ]);
    await noOtherWay(page, net);
  });

  test("control: a Start the microphone refuses is no lesson start: the lesson starts on its first frame, not at Start", async ({ page }) => {
    // Start mounts the lesson before it asks for the microphone (js/app.js startPractice), so a start counted at
    // the mount would count every refused prompt as a lesson begun, and lesson_complete / lesson_start would read
    // as a lower completion rate than the lessons have
    const { net } = await bootSending(page, { mic: "deny" });
    await openExercise(page, "s29-m-scale");
    await page.locator("#btn-practice-start").click();
    // Control: the Start ran and reached the microphone, which said no
    const blocked = async () => (await events(page)).wire.filter(([n]) => n === "mic_blocked").map(([, p]) => p.exerciseId);
    await expect.poll(blocked).toEqual(["s29-m-scale"]);
    const { wire } = await events(page);
    expect(wire.some(([n, p]) => n === "practice_start" && p.exerciseId === "s29-m-scale")).toBe(true);
    expect(lessonOnly(wire)).toEqual([]);
    await noOtherWay(page, net);
  });

  test("control: an exercise that is not a four-step lesson sends neither, the class's song-line take included", async ({ page }) => {
    const { net } = await bootSending(page);
    for (const id of ["s4-lip-trills", "s36-song-line-apply"]) {
      await openExercise(page, id);
      await startPractice(page);
      await page.waitForTimeout(600);
      await stop(page);
    }
    const { wire } = await events(page);
    // Control: both takes were sent, so the absence is the lesson frame's doing
    for (const id of ["s4-lip-trills", "s36-song-line-apply"]) {
      expect(wire.some(([n, p]) => n === "practice_start" && p.exerciseId === id), id).toBe(true);
    }
    expect(lessonOnly(wire)).toEqual([]);
    await noOtherWay(page, net);
  });

  test("the answer finishes the lesson where it is given: at the tap, kept when the learner leaves without Stop, or in the rating form at save; never for a take stopped before step 4 or an unanswered form", async ({ page }) => {
    const { net } = await bootSending(page);
    await openExercise(page, "s29-m-scale");
    await startLesson(page);
    await toStepFour(page);
    await page.locator('#mode-hud [data-cls-effort="5"]').click();
    expect(lessonOnly((await events(page)).wire)).toEqual(pair("s29-m-scale"));
    // Leaving for another exercise without Stop: the finish is already out, and leaving sends no second one
    await openExercise(page, "s30-m-to-ma");
    expect(lessonOnly((await events(page)).wire)).toEqual(pair("s29-m-scale"));
    // Step 4 reached, Stop with the chips unanswered, then the rating form after Stop (docs/65: the step-4 answer
    // is carried there, and the form still takes one). Saved unanswered, no finish; answered there, one finish
    await startLesson(page);
    await toStepFour(page);
    await stop(page);
    await creditTake(page);
    await saveWithForm(page, "s30-m-to-ma", "");
    const s30 = [...pair("s29-m-scale"), ["lesson_start", { exerciseId: "s30-m-to-ma" }]];
    expect(lessonOnly((await events(page)).wire)).toEqual(s30);
    await saveWithForm(page, "s30-m-to-ma", "6");
    expect(lessonOnly((await events(page)).wire)).toEqual([...s30, ["lesson_complete", { exerciseId: "s30-m-to-ma" }]]);
    // A changed answer saved again re-rates the same take: no second finish
    await saveWithForm(page, "s30-m-to-ma", "3");
    expect(lessonOnly((await events(page)).wire)).toEqual([...s30, ["lesson_complete", { exerciseId: "s30-m-to-ma" }]]);
    // Control: a take stopped in step 1 is not finished by an answer in the form
    await openExercise(page, "s29-m-scale");
    await startLesson(page);
    await stop(page);
    await creditTake(page);
    await saveWithForm(page, "s29-m-scale", "6");
    const { wire, raised } = await events(page);
    const all = [...s30, ["lesson_complete", { exerciseId: "s30-m-to-ma" }], ["lesson_start", { exerciseId: "s29-m-scale" }]];
    expect(lessonOnly(wire)).toEqual(all);
    expect(lessonOnly(raised)).toEqual(all);
    await noOtherWay(page, net);
  });

  test("with the analytics switch off a whole lesson sends nothing; the device's own log keeps it, as for every event", async ({ page }) => {
    const { net } = await bootSending(page, { optOut: true });
    await openExercise(page, "s29-m-scale");
    await startLesson(page);
    await toStepFour(page);
    await page.locator('#mode-hud [data-cls-effort="6"]').click();
    await stop(page);
    const { wire, raised } = await events(page);
    // Nothing handed to fetch or a beacon, and nothing for the endpoint on the network by any other way
    expect(wire).toEqual([]);
    await noOtherWay(page, net);
    // Control: the lesson did raise both, so the empty wire is the switch's doing
    expect(lessonOnly(raised)).toEqual(pair("s29-m-scale"));
  });
});
