/**
 * Live GitHub Pages validation — production URL, not localhost.
 * Skip unless LIVE_URL is set or LIVE_PAGES=1.
 */
const { test, expect } = require("@playwright/test");
const { spawnSync } = require("node:child_process");

const LIVE =
  process.env.LIVE_URL ||
  (process.env.LIVE_PAGES === "1"
    ? "https://pillb.github.io/vocal-singing-training/"
    : null);

const describeLive = LIVE ? test.describe : test.describe.skip;

describeLive("Live Pages validation", () => {
  test.use({ baseURL: LIVE });

  /**
   * `tab` seeds the catalogue tab a visitor last used (vt_settings_v1.lastTab).
   * Without it the site opens on Hablar (vocal), whose skill lessons are a
   * different list from Canto's.
   */
  async function bootLive(page, { tab } = {}) {
    await page.context().grantPermissions(["microphone"]).catch(() => {});
    await page.addInitScript((lastTab) => {
      try {
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", "es");
        sessionStorage.setItem("vt_e2e", "1");
        if (lastTab && !localStorage.getItem("vt_settings_v1")) {
          localStorage.setItem("vt_settings_v1", JSON.stringify({ lastTab }));
        }
      } catch {
        /* ignore */
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (navigator.mediaDevices && AC) {
        navigator.mediaDevices.getUserMedia = async () => {
          const ctx = new AC();
          const dest = ctx.createMediaStreamDestination();
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          g.gain.value = 0.00001;
          osc.connect(g);
          g.connect(dest);
          osc.start();
          return dest.stream;
        };
      }
    }, tab || null);
    await page.goto(LIVE, { waitUntil: "domcontentloaded", timeout: 60000 });
  }

  test("home loads: brand, tabs, exercise cards", async ({ page }) => {
    await bootLive(page);
    await expect(page.locator("body")).toBeVisible();
    await expect(page.locator(".tabs, .tab").first()).toBeVisible();
    await expect(page.locator("#exercise-list .card-ex").first()).toBeVisible({
      timeout: 15000
    });
    // Shipped cache-busted scripts include openMetricsPanel / engine
    const shipped = await page.evaluate(() => ({
      hasEngine: typeof window.VTPracticeEngine === "function",
      hasBilling: !!window.VTBilling,
      hasI18n: !!window.VTI18n,
      hasManualGrace: typeof window.VT_MANUAL_GRACE_MS === "number",
      hasAirGrace: typeof window.VT_AIR_GRACE_MS === "number",
      openMetrics: typeof window.VTApp?.getState === "function"
    }));
    expect(shipped.hasEngine).toBe(true);
    expect(shipped.hasBilling).toBe(true);
    expect(shipped.hasI18n).toBe(true);
    expect(shipped.hasManualGrace).toBe(true);
  });

  test("deployed account configuration matches the selected site", async ({ page }) => {
    const external = [];
    page.on("request", (request) => {
      if (new URL(request.url()).protocol === "https:" && new URL(request.url()).origin !== new URL(LIVE).origin) external.push(request.url());
    });
    await bootLive(page);
    const api = await page.evaluate(() => window.VT_BILLING_CONFIG.verification.apiBaseUrl);
    const preview = new URL(LIVE).hostname === "vocal-studio.pablo-illescas-buendia.workers.dev";
    if (preview) {
      expect(api).toBe("");
      await expect(page.locator("aside[role=note]")).toContainText("Local practice preview");
      await page.locator("#btn-account").click();
      await expect(page.locator("#account-unconfigured")).toBeVisible();
      await expect(page.locator("#account-signin")).toBeHidden();
      expect(external).toEqual([]);
    } else {
      expect(api).toBe("https://vocal-studio-entitlements.vocal-studio.workers.dev");
      // The worker the live site calls must sign with the key the site verifies with. Moving the site to a worker
      // in another account (2026-12) changed both, and a page left holding the old key turns every licence that
      // worker sends into "not valid", so nobody gets Pro.
      const jwk = await page.evaluate(() => window.VT_BILLING_CONFIG.verification.publicKeyJwk);
      const published = await (await fetch(`${api}/v1/jwks`, { signal: AbortSignal.timeout(20000) })).json();
      expect(published.keys.map(({ x, y, kid }) => ({ x, y, kid }))).toContainEqual({ x: jwk.x, y: jwk.y, kid: jwk.kid });
      // ...and must have every route the deployed site calls (qa/worker-routes.mjs, the health ping's check).
      const routes = spawnSync(process.execPath, ["qa/worker-routes.mjs", api], { encoding: "utf8", timeout: 120000 });
      expect(routes.status, routes.stdout + routes.stderr).toBe(0);
    }
  });

  test("the user guide is published alongside the app", async ({ page }) => {
    // guide.html is a separate file: it can be missing from a deploy without
    // anything on the home page looking wrong.
    const res = await page.goto(`${LIVE.replace(/\/$/, "")}/guide.html`, {
      waitUntil: "domcontentloaded",
      timeout: 60000
    });
    expect(res?.status()).toBeLessThan(400);
    await expect(page.locator("h1").first()).toBeVisible();
    const dead = await page.evaluate(() =>
      [...document.querySelectorAll('a[href^="#"]')]
        .map((a) => a.getAttribute("href").slice(1))
        .filter((id) => id && !document.getElementById(id))
    );
    expect(dead).toEqual([]);
  });

  test("open SH ladder, Start, silence count 0, Space counts", async ({ page }) => {
    await bootLive(page);
    await page.locator('.tab[data-tab="singing"]').click();
    await page.waitForTimeout(200);
    const opened = await page.evaluate(() => {
      if (window.VTApp?.openExercise) {
        window.VTApp.openExercise("s15-sh-air-ladder");
        return true;
      }
      const cards = [...document.querySelectorAll("#exercise-list .card-ex")];
      const c = cards.find((el) => /SH|Escalera|aire/i.test(el.textContent || ""));
      c?.click();
      return !!c;
    });
    expect(opened).toBe(true);
    await expect(page.locator("#view-exercise")).toHaveClass(/active/, { timeout: 10000 });
    await page.locator("#btn-practice-start").click();
    await page.waitForFunction(
      () => !document.querySelector("#btn-practice-stop")?.hidden,
      null,
      { timeout: 20000 }
    );
    await page.waitForTimeout(900);
    const silent = parseFloat(await page.locator("[data-h]").first().textContent());
    expect(silent).toBe(0);
    await page.evaluate(() => document.querySelector("#btn-practice-stop")?.focus());
    await page.keyboard.down("Space");
    await page.waitForTimeout(700);
    const mid = await page.evaluate(() => ({
      cur: parseFloat(document.querySelector("[data-h]")?.textContent || "0"),
      stopH: document.querySelector("#btn-practice-stop")?.hidden,
      chip: document.querySelector("#mic-sens-hud")?.className || ""
    }));
    expect(mid.stopH).toBe(false);
    expect(mid.cur).toBeGreaterThan(0.25);
    expect(mid.chip).toMatch(/is-manual/);
    await page.keyboard.up("Space");
    await page.locator("#btn-practice-stop").click();
    // Metrics should open after stop on live
    await page.waitForTimeout(400);
    const metricsOpen = await page.evaluate(
      () => !document.querySelector("#metrics-card")?.classList.contains("collapsed")
    );
    expect(metricsOpen).toBe(true);
  });

  test("Start center is hit-testable on live desktop", async ({ page }) => {
    await bootLive(page);
    await page.evaluate(() => {
      if (window.VTApp?.openExercise) window.VTApp.openExercise("v1-diction");
    });
    await expect(page.locator("#btn-practice-start")).toBeVisible({ timeout: 10000 });
    await page.evaluate(() => window.VTApp?.fitHighwayToViewport?.());
    await page.waitForTimeout(100);
    const hit = await page.evaluate(() => {
      const el = document.querySelector("#btn-practice-start");
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!(top && (top === el || el.contains(top)));
    });
    expect(hit).toBe(true);
  });

  test("pricing modal + no sk_live in page scripts", async ({ page }) => {
    await bootLive(page);
    await page.locator("#btn-pricing").click();
    await expect(page.locator("#pricing-modal")).toBeVisible();
    await page.locator("#pricing-close").click();
    const secrets = await page.evaluate(async () => {
      const scripts = [...document.querySelectorAll("script[src]")].map((s) => s.src);
      const bad = [];
      for (const src of scripts) {
        if (new URL(src).origin !== location.origin) continue;
        try {
          const t = await fetch(src).then((r) => r.text());
          if (/(?:sk_live_|rk_live_)[a-zA-Z0-9]{16,}|whsec_[A-Za-z0-9]{16,}/.test(t)) {
            bad.push(src);
          }
        } catch {
          /* ignore cors */
        }
      }
      return bad;
    });
    expect(secrets).toEqual([]);
  });

  test("privacy page live", async ({ page }) => {
    const base = LIVE.replace(/\/?$/, "/");
    await page.goto(base + "privacy.html", { waitUntil: "domcontentloaded", timeout: 30000 });
    await expect(page.locator("body")).toBeVisible();
    await expect(page.locator("h1, h2").first()).toBeVisible();
  });

  test("lang toggle + singing tab on production", async ({ page }) => {
    await bootLive(page);
    await page.locator("#btn-lang").click();
    await page.waitForTimeout(150);
    await page.locator('.tab[data-tab="singing"]').click();
    await expect(page.locator("#exercise-list .card-ex").first()).toBeVisible();
    // Toggle back
    await page.locator("#btn-lang").click();
    await page.waitForTimeout(100);
    await expect(page.locator("body")).toBeVisible();
  });

  test("history view opens on production", async ({ page }) => {
    await bootLive(page);
    await page.locator("#btn-history").click();
    await expect(page.locator("#view-history")).toHaveClass(/active/, { timeout: 8000 });
  });
  for (const viewport of [{width:1280,height:720},{width:360,height:740},{width:844,height:390}]) {
    test(`live returning-visit skill discovery and practice at ${viewport.width}x${viewport.height}`, async ({page,context}) => {
      await page.setViewportSize(viewport);
      // Canto: the nine singing lessons. A fresh visitor lands on Hablar, which
      // has five; the count below was written for Canto and failed nightly
      // from 2026-12-08 with "Received: 5" because nothing chose the tab.
      await bootLive(page, { tab: "singing" });
      await expect(page.locator("#btn-next-step")).toBeVisible();
      await expect(page.locator("#btn-skill-first")).toBeHidden();
      await page.reload({waitUntil:"domcontentloaded"});
      await expect(page.locator("#btn-skill-first")).toBeHidden();
      const next=await context.newPage();
      await next.setViewportSize(viewport);
      await bootLive(next, { tab: "singing" });
      await expect(next.locator("#btn-skill-first")).toBeVisible();
      await expect(next.locator("#sets-sheet")).toBeHidden();
      expect(await next.evaluate(()=>VTBilling.trialStartedAt())).toBeNull();
      await next.locator("#btn-skill-first").click();
      await expect(next.locator("#sets-sheet")).toBeVisible();
      await expect(next.locator("#skill-access-status")).toContainText(/lanzamiento/);
      await expect(next.locator("#sets-list .set-card")).toHaveCount(9);
      // Every card is a singing lesson, none a speaking one: a count alone
      // would also pass on a list that mixed the two tracks.
      await expect(next.locator('#sets-list .set-card[data-set^="s-skill-"]')).toHaveCount(9);
      await expect(next.locator('#sets-list .set-card[data-set^="v-skill-"]')).toHaveCount(0);
      await next.locator("#sets-focus").selectOption("breath");
      await expect(next.locator("#sets-list .set-card")).toHaveCount(1);
      await next.locator("[data-skill-set]").click();
      await expect(next.locator("#view-exercise")).toHaveClass(/active/);
      await expect(next.locator("#skill-context")).toBeVisible();
      await expect(next.locator("#skill-context-task")).toContainText(/pausa/);
      await next.locator("#btn-practice-start").click();
      await expect(next.locator("#btn-practice-stop")).toBeVisible();
      await next.locator("#btn-practice-stop").click();
      await expect(next.locator("#btn-practice-start")).toBeVisible();
      expect(await next.evaluate(()=>VTBilling.trialStartedAt())).toBeNull();
      await next.close();
    });
  }

});
