/**
 * Discovery is a returning document-session affordance, not a practice-day award or an automatic trial.
 * Wrong behaviours: reload counts as another visit, discovery takes focus/opens a modal, a locked start
 * changes the session, an expired trial restarts, or the future bundle gate blocks individual exercises.
 * Synthetic signed licenses exercise real verification; physical audio and browser zoom remain separate gates.
 */
const { test, expect } = require("@playwright/test");
const { patchBillingConfig, mintLicense, installLicense, waitForLicenseState } = require("./helpers/billing");
const { tapFloorLimit } = require("./helpers/tap-floor");
const BASE = process.env.BASE_URL || "http://127.0.0.1:8765";
const TRIAL_KEY = "vt_billing_trial_started_v1";
// The signed-license control uses an offline test API origin; CSP itself has its own production-policy suite.
test.use({ bypassCSP: true });

async function initBrowser(context, lang = "es") {
  await context.addInitScript((language) => {
    localStorage.setItem("vt_tour_v1", "1");
    localStorage.setItem("vt_lang", language);
    if (!localStorage.getItem("vt_settings_v1")) localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab: "singing" }));
    sessionStorage.setItem("vt_e2e", "1");
    sessionStorage.setItem("vt_sets_e2e", "1");
  }, lang);
}

async function bootPage(page, gated = false) {
  await patchBillingConfig(page, { skillSetsRequirePro: gated, verification: { apiBaseUrl: "" } });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTSets && !!window.VTLoop && !!window.VTBilling && !!window.VTApp);
  await expect(page.locator("#btn-next-step")).toBeVisible();
}

async function returningPage(page, context, gated = false) {
  await bootPage(page, gated);
  await expect(page.locator("#btn-skill-first")).toBeHidden();
  const next = await context.newPage();
  await bootPage(next, gated);
  await expect(next.locator("#btn-skill-first")).toBeVisible();
  return next;
}

async function showSkills(page) {
  const entry = page.locator("#btn-skill-first");
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.locator("#sets-sheet")).toBeVisible();
}

/** A visible painted button is insufficient if sticky content actually takes its pointer. */
async function hittable(locator) {
  await locator.scrollIntoViewIfNeeded();
  // Read at rest, or "inside" and "owns" describe a place the control is leaving. On a phone the sheet rises
  // (sets-rise, translateY 24px to none in 0.22 s), and a press leaves the pointer over the next button, whose
  // hover lift and colours start as transitions after the sheet has stopped. Wait for every finite animation on the
  // control or an ancestor to end, again until none is left (at most 20 rounds), then read in the same task.
  const hit = await locator.evaluate(async (el) => {
    const moving = () => el.ownerDocument.getAnimations().filter((a) => a.effect && a.effect.target instanceof Element &&
      a.effect.target.contains(el) && a.playState !== "paused" && a.playState !== "finished" && Number.isFinite(a.effect.getComputedTiming().endTime));
    for (let tries = 0; tries < 20; tries += 1) {
      const left = moving();
      if (!left.length) break;
      await Promise.all(left.map((a) => a.finished.catch(() => null)));
    }
    const r = el.getBoundingClientRect();
    const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return { width: r.width, height: r.height, inside: r.x >= -1 && r.right <= innerWidth + 1 && r.y >= -1 && r.bottom <= innerHeight + 1, owns: el === target || el.contains(target), running: moving().length };
  });
  expect(hit.running, `read while the control moves: ${JSON.stringify(hit)}`).toBe(0);
  // The floor goes through tests/helpers/tap-floor.js: the box is float32 geometry after every ancestor's transform.
  // Group 8's gate (run 49572380962) read this 44 px close button at 43.99999237060547 at 390x844, the sheet still
  // in its rise. The wait above removes the motion, and the allowance covers float error only.
  expect(hit.height, JSON.stringify(hit)).toBeGreaterThanOrEqual(tapFloorLimit(44));
  expect(hit.inside, JSON.stringify(hit)).toBe(true);
  expect(hit.owns, JSON.stringify(hit)).toBe(true);
}

// The floor above, judged on its own. A 44 px button in a view frozen 2.7 px into a rise, crossing 1024 px, reads
// exactly 43.99993896484375 in Chromium. It must clear the floor; a 43.5 px or 40 px button must not.
test("the sheet's 44 px tap floor reads a 44 px control through a rise, and still refuses a 43.5 or 40 px one", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const frozenRise = (height) => page.setContent(`<style>body{margin:0}#v{transform:translateY(2.7px)}#pad{height:1000.125px}button{display:block;height:${height}px;padding:0;border:0}</style><section id="v"><div id="pad"></div><button type="button" id="b">x</button></section><div style="height:2000px"></div>`);
  const button = page.locator("#b");
  await frozenRise(44);
  await button.scrollIntoViewIfNeeded();
  const raw = await button.evaluate((el) => el.getBoundingClientRect().height);
  if (browserName === "chromium") {
    expect(raw, "premise: float32 geometry reads this 44 px button a hair short").toBe(44 - 2 ** -14);
  }
  await hittable(button);
  for (const height of [43.5, 40]) {
    await frozenRise(height);
    await expect(hittable(button), `a ${height} px button must not clear the 44 px floor`).rejects.toThrow(/"height":/);
  }
});

// The wait above, judged on its own. Playwright's own stability check passes once the box holds still for two
// frames, which the end of an ease-out does while it is still moving by less than a float32 step (the CI read).
// Here the rise moves in two steps of 0.75 s each: the box holds still while the sheet is 24 px, then 12 px, short
// of its place, so only the animation's end tells the read to wait.
test("on a phone the skill sheet's close button is read once the sheet has finished rising", async ({ page, context }) => {
  await initBrowser(context, "es");
  const second = await returningPage(page, context);
  await second.setViewportSize({ width: 390, height: 844 });
  await second.addStyleTag({ content: "#sets-sheet:not([hidden]) .sets-card { animation-duration: 1.5s !important; animation-timing-function: steps(2, end) !important; }" });
  await showSkills(second);
  expect(await second.locator(".sets-card").evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length),
    "premise: the sheet is still rising when it has just opened").toBeGreaterThan(0);
  await hittable(second.locator("#sets-close"));
});

test("first website session keeps both skill entries hidden; reload is not a return visit", async ({ page, context }) => {
  await initBrowser(context);
  await bootPage(page);
  const cta = await page.locator("#btn-next-step").textContent();
  await expect(page.locator("#btn-skill-first")).toBeHidden();
  await expect(page.locator("#btn-skill-sets")).toBeHidden();
  await expect(page.locator("#sets-sheet")).toBeHidden();
  await expect(page.locator("#pricing-modal")).toBeHidden();
  expect(await page.evaluate(() => VTBilling.trialStartedAt())).toBeNull();
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.VTSets && !!window.VTLoop);
  await expect(page.locator("#btn-skill-first")).toBeHidden();
  await expect(page.locator("#btn-skill-sets")).toBeHidden();
  await expect(page.locator("#btn-next-step")).toHaveText(cta);
});

test("a second new tab with the same storage reveals one optional entry without changing the daily CTA or taking focus", async ({ page, context }) => {
  await initBrowser(context);
  await bootPage(page);
  const cta = await page.locator("#btn-next-step").textContent();
  const second = await context.newPage();
  await bootPage(second);
  await expect(second.locator("#btn-skill-first")).toBeVisible();
  await expect(second.locator("#btn-skill-first")).toHaveCount(1);
  await expect(second.locator("#btn-next-step")).toHaveText(cta);
  await expect(second.locator("#sets-sheet")).toBeHidden();
  await expect(second.locator("#pricing-modal")).toBeHidden();
  expect(await second.evaluate(() => document.activeElement?.id)).not.toBe("btn-skill-first");
  expect(await second.evaluate(() => ({ trial: VTBilling.trialStartedAt(), days: VTDays.summary().practiceDays }))).toEqual({ trial: null, days: 0 });
  await second.reload({ waitUntil: "domcontentloaded" });
  await expect(second.locator("#btn-skill-first")).toBeVisible();
  await expect(second.locator("#sets-sheet")).toBeHidden();
});

test("returning discovery also works for an existing learner with a recorded practice day", async ({ page, context }) => {
  await initBrowser(context);
  await bootPage(page);
  await page.evaluate(() => {
    const take = VTStorage.saveExerciseResult("s7-humming", { score: 7, notes: "previous-session", durationSec: 60 });
    VTDays.record({ exerciseId: "s7-humming", sec: 60, saved: true, bump: true, source: "save", day: take.day });
  });
  const second = await context.newPage();
  await bootPage(second);
  await expect(second.locator("body")).not.toHaveClass(/loop-first/);
  expect(await second.evaluate(() => VTDays.summary().practiceDays)).toBe(1);
  await expect(second.locator("#btn-skill-first")).toBeVisible();
  await showSkills(second);
  await expect(second.locator(".set-card")).toHaveCount(9);
});

for (const layout of [
  { name: "desktop", width: 1280, height: 900, lang: "es" },
  { name: "narrow", width: 320, height: 640, lang: "en" },
  { name: "mobile", width: 390, height: 844, lang: "es" },
  { name: "landscape", width: 844, height: 390, lang: "en" },
  { name: "200% CSS layout scale", width: 1280, height: 900, lang: "es", zoom: 2 }
]) {
  test(`returning discovery reopens, filters, closes by keyboard and starts the selected set at ${layout.name}`, async ({ page, context }) => {
    await initBrowser(context, layout.lang);
    const second = await returningPage(page, context);
    await second.setViewportSize({ width: layout.width, height: layout.height });
    if (layout.zoom) await second.evaluate((zoom) => { document.documentElement.style.zoom = String(zoom); }, layout.zoom);
    await hittable(second.locator("#btn-skill-first"));
    await showSkills(second);
    await hittable(second.locator("#sets-close"));
    await hittable(second.locator("#sets-focus"));
    await second.locator("#sets-focus").selectOption("pitch");
    // Pitch: the pitch lesson and the class-2 ear memory and harmony lessons, nothing else
    await expect(second.locator(".set-card")).toHaveCount(3);
    for (const id of ["s-skill-pitch", "s-skill-memory", "s-skill-harmony"]) await expect(second.locator(`[data-set="${id}"]`)).toBeVisible();
    await expect(second.locator('[data-set="s-skill-closure"]')).toHaveCount(0);
    // Each step is named short and lowercase, as on every other card, never by its capitalised catalog title ("Hold Your Note in the Chord")
    const steps = await second.evaluate(() => [...document.querySelectorAll(".set-card")].flatMap((card) => {
      const set = VTSets.SKILL_SETS.find((s) => s.id === card.dataset.set);
      const all = [...VT_EXERCISES.singing, ...VT_EXERCISES.vocal];
      return [...card.querySelectorAll(".set-steps li")].map((li, i) => ({
        shown: li.textContent.trim(), title: VTI18n.exTitle(all.find((x) => x.id === set.steps[i][0]))
      }));
    }));
    expect(steps.length, "every step of the three pitch cards is drawn").toBe(await second.evaluate(() => VTSets.SKILL_SETS.filter((s) => s.focus === "pitch" && s.track === "singing").reduce((n, s) => n + s.steps.length, 0)));
    for (const s of steps) expect(s.shown, JSON.stringify(s)).toMatch(/^[a-záéíóúñ]/);
    await second.keyboard.press("Escape");
    await expect(second.locator("#sets-sheet")).toBeHidden();
    await expect(second.locator("#btn-skill-first")).toBeFocused();
    await second.keyboard.press("Enter");
    await expect(second.locator("#sets-sheet")).toBeVisible();
    await second.locator("#sets-focus").selectOption("breath");
    const start = second.locator('[data-set-start="s-skill-breath"]');
    await hittable(start);
    const overflow = await second.evaluate(() => ({
      scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, viewport: innerWidth,
      offenders: [...document.querySelectorAll("body *")].map(el => ({el, r:el.getBoundingClientRect()}))
        .filter(({r}) => r.width > 0 && r.height > 0 && r.right > innerWidth + 1)
        .slice(0, 12).map(({el,r}) => ({id:el.id,cls:String(el.className),right:r.right,width:r.width}))
    }));
    expect(overflow.scroll, JSON.stringify(overflow)).toBeLessThanOrEqual(overflow.client + 1);
    await start.click();
    await expect(second.locator("#sets-sheet")).toBeHidden();
    await expect(second.locator("#view-exercise")).toHaveClass(/active/);
    expect(await second.evaluate(() => ({ set: VTStorage.getSession()?.set, exercise: VTApp.getState().exercise?.id }))).toEqual({ set: "s-skill-breath", exercise: "s18-costal-breath" });
  });
}

test("reduced motion has no running discovery animation and never forces the sheet", async ({ page, context }) => {
  await initBrowser(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await bootPage(page);
  const second = await context.newPage();
  await second.emulateMedia({ reducedMotion: "reduce" });
  await bootPage(second);
  await expect(second.locator("#btn-skill-first")).toBeVisible();
  const running = await second.locator("#btn-skill-first").evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running" || a.pending).length);
  expect(running).toBe(0);
  await expect(second.locator("#sets-sheet")).toBeHidden();
  expect(await second.evaluate(() => document.activeElement?.id)).not.toBe("btn-skill-first");
});

test("future Pro policy gates new skill starts without starting a trial or removing individual exercises and earned history", async ({ page, context }) => {
  await initBrowser(context);
  const second = await returningPage(page, context, true);
  const before = await second.evaluate(() => {
    VTStorage.saveExerciseResult("s7-humming", { score: 7, notes: "earned-before-policy", durationSec: 60 });
    return JSON.stringify(VTStorage.getProgress());
  });
  await showSkills(second);
  await expect(second.locator("#skill-access-status")).toBeVisible();
  await expect(second.locator('[data-set-start="s-skill-breath"]')).toHaveCount(0);
  const upgrade = second.locator('[data-set="s-skill-breath"] [data-skill-upgrade]');
  await expect(upgrade).toBeVisible();
  // The actual card's upgrade control must lead to the existing pricing flow, without opting in.
  await upgrade.click();
  await expect(second.locator("#pricing-modal")).toBeVisible();
  const refused = await second.evaluate(() => ({ result: VTSets.start("s-skill-breath"), session: VTStorage.getSession(), trial: VTBilling.trialStartedAt() }));
  expect(refused.result).toBeNull();
  expect(refused.session).toBeNull();
  expect(refused.trial).toBeNull();
  expect(await second.evaluate(() => VTBilling.trialStartedAt())).toBeNull();
  await second.locator("#pricing-close").click();
  const individual = await second.evaluate(async () => {
    const ids = [...VT_EXERCISES.vocal, ...VT_EXERCISES.singing].map((ex) => ex.id);
    const failed = [];
    for (const id of ids) {
      await VTApp.openExercise(id);
      if (VTApp.getState().exercise?.id !== id || !document.querySelector("#pricing-modal").hidden) failed.push(id);
    }
    return { ids, failed, history: JSON.stringify(VTStorage.getProgress()) };
  });
  expect(individual.ids.length, "the individual catalog must be present").toBeGreaterThanOrEqual(52);
  expect(individual.failed).toEqual([]);
  expect(individual.history).toBe(before);
});

test("an explicit trial opt-in unlocks new skill starts and records a fixed expiry", async ({ page, context }) => {
  await initBrowser(context);
  const second = await returningPage(page, context, true);
  await showSkills(second);
  await second.locator('[data-set="s-skill-breath"] [data-skill-upgrade]').click();
  await expect(second.locator("#pricing-modal")).toBeVisible();
  expect(await second.evaluate(() => VTBilling.trialStartedAt())).toBeNull();
  await expect(second.locator("#btn-start-trial")).toBeVisible();
  await second.locator("#btn-start-trial").click();
  await expect.poll(() => second.evaluate(() => VTBilling.getEntitlement().status)).toBe("trial");
  await expect(second.locator("#pricing-modal")).toBeVisible();
  await second.locator("#pricing-close").click();
  const trial = await second.evaluate(() => ({ start: VTBilling.trialStartedAt(), end: VTBilling.trialEndsAt() }));
  expect(Date.parse(trial.end)).toBeGreaterThan(Date.parse(trial.start));
  await showSkills(second);
  await second.locator('[data-set-start="s-skill-breath"]').click();
  await expect(second.locator("#view-exercise")).toHaveClass(/active/);
  expect(await second.evaluate(() => VTStorage.getSession()?.set)).toBe("s-skill-breath");
  expect(await second.evaluate(() => ({ start: VTBilling.trialStartedAt(), end: VTBilling.trialEndsAt() }))).toEqual(trial);
});

test("a spent trial stays expired after sheet visits and reload instead of restarting its clock", async ({ page, context }) => {
  await initBrowser(context, "en");
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  await context.addInitScript(({ key, at }) => { if (!localStorage.getItem(key)) localStorage.setItem(key, at); }, { key: TRIAL_KEY, at: old });
  const second = await returningPage(page, context, true);
  await showSkills(second);
  await expect(second.locator("#skill-access-status")).toContainText(/expir|ended|finished|used/i);
  await expect(second.locator('[data-set="s-skill-breath"] [data-skill-upgrade]')).toBeVisible();
  expect(await second.evaluate(() => ({ start: VTBilling.trialStartedAt(), active: VTBilling.trialActive(), again: VTBilling.canStartTrial() }))).toEqual({ start: old, active: false, again: false });
  await second.locator("#sets-close").click();
  await second.reload({ waitUntil: "domcontentloaded" });
  await second.waitForFunction(() => !!window.VTBilling && !!window.VTSets);
  await showSkills(second);
  expect(await second.evaluate(() => VTBilling.trialStartedAt())).toBe(old);
  expect(await second.evaluate(() => VTSets.start("s-skill-breath"))).toBeNull();
});

test("verified signed Pro permits a skill start under the future policy", async ({ page, context }) => {
  await initBrowser(context);
  await bootPage(page, true);
  const second = await context.newPage();
  await patchBillingConfig(second, { skillSetsRequirePro: true });
  const license = await mintLicense({ origin: BASE, provider: "creem" });
  await installLicense(second, license);
  await second.route("https://entitlements.invalid/**", (route) => route.fulfill({ status: 503, json: { ok: false, reason: "offline" } }));
  await second.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await waitForLicenseState(second, "ok");
  expect(await second.evaluate(() => VTBilling.getEntitlement().pro)).toBe(true);
  await showSkills(second);
  await expect(second.locator("#skill-access-status")).toBeVisible();
  await expect(second.locator('[data-set="s-skill-breath"] [data-skill-upgrade]')).toHaveCount(0);
  await second.locator('[data-set-start="s-skill-breath"]').click();
  await expect(second.locator("#view-exercise")).toHaveClass(/active/);
  expect(await second.evaluate(() => VTStorage.getSession()?.set)).toBe("s-skill-breath");
  expect(await second.evaluate(() => VTBilling.trialStartedAt())).toBeNull();
});

test("a signed account trial shows its real seven-day end while retaining the shorter verification limit", async ({ page, context }) => {
  await initBrowser(context);
  await bootPage(page, true);
  const second = await context.newPage();
  await patchBillingConfig(second, { skillSetsRequirePro: true });
  const license = await mintLicense({ origin: BASE, provider: "trial" });
  const claims = { ...license.claims, source: "trial", periodEnd: license.claims.iat + 7 * 86400 };
  license.token = await license.sign(claims);
  await installLicense(second, license);
  await second.route("https://entitlements.invalid/**", (route) => route.fulfill({ status: 503, json: { ok: false, reason: "offline" } }));
  await second.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await waitForLicenseState(second, "ok");
  await showSkills(second);
  await expect(second.locator("#skill-access-status")).toContainText(/prueba/i);
  const access = await second.evaluate(() => VTBilling.skillSetAccess());
  expect(access).toEqual({ allowed: true, mode: "trial", endsAt: claims.periodEnd * 1000, refreshAt: claims.exp * 1000 });
  await second.locator('[data-set-start="s-skill-breath"]').click();
  await expect(second.locator("#view-exercise")).toHaveClass(/active/);
  expect(await second.evaluate(() => VTBilling.trialStartedAt())).toBeNull();
});
