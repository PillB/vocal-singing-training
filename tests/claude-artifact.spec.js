/**
 * The copy of the app published as a Claude artifact (qa/build-artifact.mjs,
 * docs/67-CLAUDE-ARTIFACT-APP.md), run the way Claude shows it: inside a
 * viewer's frame, on an origin of its own, wrapped in Claude's skeleton, under
 * the frame's content policy and sandbox, with no permission to use the
 * microphone and window.claude answering for the capabilities.
 *
 * The emulation follows runtime contract 0.2.99 and what others measured:
 * - the skeleton and its reset are the Artifact tool's page contract;
 * - the policy is the one Pluto Security quoted from a published artifact
 *   (connect-src 'self', no other host), with the CDN allowlist the contract
 *   names;
 * - the sandbox has no allow-modals (confirm() answers false at once, as
 *   tower-sim#14 logged) and no allow-downloads, and the frame is given no
 *   microphone (anthropics/claude-code#93005: NotAllowedError, no prompt);
 * - claude.use(name) resolves later, never during the first script run, and
 *   null for anything this view does not have.
 * What it cannot show: Claude's real frame on iOS, Android and the desktop
 * app. The device probe artifact is for that (docs/67).
 *
 * Every test names the wrong page it rejects and runs a control that proves the
 * emulation is strict enough to catch it.
 */
const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..");
const VIEWER = "https://claude.test";
const FRAME = "https://artifact.test";
const SITE = "https://pillb.github.io/vocal-singing-training/";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };

// Claude's skeleton exactly as it wrapped the published test build (claude.ai/artifact, contract 0.2.99,
// read back 2026-12-01): a light color scheme, a white body and its own [hidden] rule ahead of the page.
const SKELETON = "<!doctype html><html><head><meta charset=utf8><meta name=viewport content=\"width=device-width,initial-scale=1,viewport-fit=cover\"><style>:root{color-scheme:light;box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}html{scroll-padding-top:env(safe-area-inset-top,0px)}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#fff;color:#000}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>";
const CDNS = "https://cdnjs.cloudflare.com https://cdn.jsdelivr.net/npm/ https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com";
const POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: ${CDNS}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' blob: https://fonts.googleapis.com https://fonts.gstatic.com",
  "worker-src 'self' blob:",
  "form-action 'self'",
  "object-src 'none'",
  `frame-ancestors ${VIEWER}`
].join("; ");
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

/** The artifact's page, built from the working tree the same way the release is built from a commit. */
let artifactHtml = "";
/** The commit this test build says it came from. */
const SOURCE = "5eed".repeat(10);
test.beforeAll(async () => {
  const build = await import(pathToFileURL(path.join(ROOT, "qa/build-artifact.mjs")).href);
  const site = await import(pathToFileURL(path.join(ROOT, "qa/build-cloudflare-site.mjs")).href);
  const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
  const manifest = JSON.parse(read("qa/asset-manifest.json"));
  const assets = new Map(Object.keys(manifest).map((p) => [p, read(p)]));
  site.practiceOnly(assets, manifest, SOURCE);
  artifactHtml = build.assemblePage({ index: read("index.html"), asset: (p) => assets.get(p), host: read, sha: SOURCE }).page;
});

/**
 * Claude's viewer: the artifact in a sandboxed frame that is given no microphone (`allow` adds features, as a
 * future capability would). Laid out at the device's width as claude.ai is: without the viewport tag a phone
 * lays the viewer out 980 px wide, and the frame inside it with it.
 */
const viewer = (src, allow = "") => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude</title>
<style>html,body{margin:0;height:100%;background:#262624}iframe{display:block;border:0;width:100%;height:100%}</style>
<iframe id="artifact" title="Vocal Studio" src="${src}" sandbox="${SANDBOX}" allow="clipboard-write${allow ? "; " + allow : ""}"></iframe>`;

/**
 * Serve the viewer, the artifact (and, as a control, the website's own page on
 * the same origin), and refuse every other host. Returns what each request asked
 * for and window.claude's settings for this test.
 */
async function serve(page, cfg = {}) {
  const seen = { outside: [], frame: [] };
  await page.context().route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === VIEWER) {
      const src = url.searchParams.get("src") || "/";
      return route.fulfill({ status: 200, contentType: "text/html", body: viewer(FRAME + src, cfg.allow) });
    }
    if (url.origin !== FRAME) {
      seen.outside.push(url.href);
      // The website, for links opened in a new tab; every other host is refused
      if (url.href.startsWith(SITE)) return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>website</title>" });
      return route.fulfill({ status: 404, body: "" });
    }
    seen.frame.push(url.pathname);
    if (url.pathname === "/") {
      return route.fulfill({
        status: 200,
        contentType: "text/html",
        headers: { "Content-Security-Policy": POLICY },
        body: SKELETON + (cfg.htmlAttrs ? artifactHtml.replace('"html":{"lang":"es"}', JSON.stringify({ lang: "es", ...cfg.htmlAttrs }).replace(/^\{/, '"html":{')) : artifactHtml) + "</body></html>"
      });
    }
    // The control: the website's own files, under /website/, in the same frame
    const rel = url.pathname === "/website/" ? "index.html" : decodeURIComponent(url.pathname.replace(/^\/website\//, ""));
    const file = path.normalize(path.join(ROOT, rel));
    if (!url.pathname.startsWith("/website/") || !file.startsWith(ROOT + path.sep) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ status: 200, contentType: TYPES[path.extname(file)] || "application/octet-stream", body: fs.readFileSync(file) });
  });
  await page.addInitScript((c) => {
    if (location.origin !== "https://artifact.test") return;
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    // Every value <body>'s aria-busy takes while the page starts
    window.__busy = [];
    new MutationObserver((list) => list.forEach((r) => r.target === document.body && window.__busy.push(document.body.getAttribute("aria-busy")))).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-busy"]
    });
    try {
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        sessionStorage.setItem("vt_e2e", "1");
        // The app keeps its toasts quiet under test unless asked to show them
        if (c.toasts) sessionStorage.setItem("vt_debug", "1");
        localStorage.setItem("vt_tour_v1", "1");
        localStorage.setItem("vt_lang", c.lang || "es");
        // The list of what this copy cannot do was accepted, unless the test is about the first open
        if (!c.firstOpen) localStorage.setItem("vt_artifact_notice_v2", "1");
        for (const [k, v] of Object.entries({ ...c.seed })) localStorage.setItem(k, JSON.stringify(v));
        for (const [k, v] of Object.entries({ ...c.raw })) localStorage.setItem(k, v);
      }
    } catch {
      /* storage refused: the test that wants that says so */
    }
    if (c.storageThrows) {
      for (const name of ["localStorage", "sessionStorage"]) {
        Object.defineProperty(window, name, {
          configurable: true,
          get() {
            throw new DOMException("The operation is insecure.", "SecurityError");
          }
        });
      }
    }
    if (c.noClaude) return;
    const calls = (window.__claude = { saves: [], active: 0, maxActive: 0, install: 0, icons: [] });
    const later = (v) => new Promise((r) => setTimeout(() => r(v), 5));
    const spaces = {
      desktop: c.install
        ? Object.freeze({
            install: Object.freeze({
              state: () => later(c.install),
              request: () => {
                calls.install += 1;
                return later("installed");
              }
            }),
            app: Object.freeze({
              dock: Object.freeze({
                setIcon: (png) => {
                  calls.icons.push(png);
                  return later(undefined);
                }
              })
            })
          })
        : null,
      downloads: c.downloads
        ? Object.freeze({
            save: ({ filename }) => {
              calls.active += 1;
              calls.maxActive = Math.max(calls.maxActive, calls.active);
              calls.saves.push(filename);
              return new Promise((resolve, reject) =>
                setTimeout(() => {
                  calls.active -= 1;
                  if (c.downloads === "saved") resolve();
                  else reject(Object.assign(new Error(c.downloads), { code: c.downloads }));
                }, c.saveMs || 30)
              );
            }
          })
        : null
    };
    window.claude = Object.freeze({ use: (name) => later(spaces[name] || null) });
  }, cfg);
  return seen;
}

/** Open the viewer and wait for the app inside its frame to start. */
async function open(page, src = "/", cfg = {}) {
  const seen = await serve(page, cfg);
  // Uncaught errors in the frame: an app whose start-up threw still shows its static home
  seen.errors = [];
  page.on("pageerror", (e) => seen.errors.push(String(e)));
  await page.goto(`${VIEWER}/?src=${encodeURIComponent(src)}`);
  const frame = page.frameLocator("#artifact");
  const handle = () => page.frames().find((f) => f.url().startsWith(FRAME));
  await expect.poll(() => !!handle()).toBe(true);
  await handle().waitForFunction(() => !!window.VTApp && !!window.VTHost && document.documentElement.classList.contains("vt-host-artifact"));
  return { seen, frame, f: handle() };
}

test.describe("Claude artifact: the app in Claude's frame", () => {
  test("IJA1 framed by Claude it paints and starts with the skeleton's lost attributes back; the website's own page there stays hidden", async ({ page }) => {
    // An attribute the website's <html> may carry one day comes back; an event handler never does
    const { f, frame } = await open(page, "/", { htmlAttrs: { "data-probe": "kept", onclick: "window.__ran = 1" } });
    expect(await f.evaluate(() => [document.documentElement.getAttribute("data-probe"), document.documentElement.hasAttribute("onclick")])).toEqual(["kept", false]);
    const look = await f.evaluate(() => ({
      display: getComputedStyle(document.documentElement).display,
      scheme: getComputedStyle(document.documentElement).colorScheme,
      lang: document.documentElement.lang,
      home: document.querySelector("#view-home")?.classList.contains("active"),
      kind: window.VTHost.kind,
      mic: window.VTHost.microphone,
      hit: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("main, header, aside, section, [id]") ? "app" : "nothing",
      // The skeleton paints the body white with black text; the app's own ground and ink win
      ground: getComputedStyle(document.body).backgroundColor,
      ink: getComputedStyle(document.body).color
    }));
    expect(look).toMatchObject({ display: "block", scheme: "dark", lang: "es", home: true, kind: "claude-artifact", mic: "refused", hit: "app" });
    expect(look.ground).not.toBe("rgb(255, 255, 255)");
    expect(look.ink).not.toBe("rgb(0, 0, 0)");
    await expect(frame.locator("#view-home")).toBeVisible();
    // Busy while it started (the skeleton's <body> exists before the first script), and no longer
    expect(await f.evaluate(() => [window.__busy[0], document.body.hasAttribute("aria-busy")])).toEqual(["true", false]);
    // Its name is Vocal Studio in either language, not the website's marketing line
    expect(await f.evaluate(() => document.title)).toBe("Vocal Studio");
    await f.evaluate(() => window.VTI18n.setLang("en"));
    await expect.poll(() => f.evaluate(() => document.title)).toBe("Vocal Studio");
    expect(await f.evaluate(() => document.documentElement.lang)).toBe("en");
    // VTHost cannot be swapped by a later script
    expect(await f.evaluate(() => {
      try {
        window.VTHost = { kind: "other" };
      } catch {
        /* strict mode */
      }
      return window.VTHost.kind;
    })).toBe("claude-artifact");

    // Control: the website's own index.html, served on the same origin in the same frame, keeps its guard and hides
    await page.goto(`${VIEWER}/?src=${encodeURIComponent("/website/")}`);
    await expect.poll(() => page.frames().find((x) => x.url() === `${FRAME}/website/`)?.evaluate(() => document.readyState)).toBe("complete");
    const site = page.frames().find((x) => x.url() === `${FRAME}/website/`);
    expect(await site.evaluate(() => getComputedStyle(document.documentElement).display)).toBe("none");
  });

  test("IJA2 nothing leaves the frame: one request (the page), no policy violation, through home, plan, history and an exercise", async ({ page }) => {
    const { seen, frame, f } = await open(page);
    await frame.locator("#btn-plan").click();
    await expect(frame.locator("#view-plan")).toHaveClass(/active/);
    await frame.locator("#btn-history").click();
    await expect(frame.locator("#view-history")).toHaveClass(/active/);
    await f.evaluate(() => window.VTApp.openExercise("s4-lip-trills"));
    await expect(frame.locator("#view-exercise")).toHaveClass(/active/);
    await f.evaluate(() => window.VTApp.setView("home"));
    await expect(frame.locator("#view-home")).toHaveClass(/active/);
    expect(seen.outside).toEqual([]);
    expect(seen.frame).toEqual(["/"]);
    expect(await f.evaluate(() => window.__csp)).toEqual([]);
    // Control: the policy is live, so a request to another host would have been seen and refused
    const refused = await f.evaluate(() =>
      fetch("https://vocal-studio-entitlements.vocalstudio-pe.workers.dev/v1/geo").then(
        () => "reached",
        () => "refused"
      )
    );
    expect(refused).toBe("refused");
    await expect.poll(() => f.evaluate(() => window.__csp.length)).toBeGreaterThan(0);
  });

  test("IJA3 confirm() is a silent no in the frame, so changing the week's focus asks in the page: Cancel keeps the week, OK starts it again", async ({ page }) => {
    const started = new Date(Date.now() - 2 * 86400000).toISOString();
    const plan = { weekNumber: 3, element: "Pitch accuracy", status: "active", startedAt: started, checkIns: [], reviews: [], completedElements: [] };
    const { frame, f } = await open(page, "/", { seed: { vt_week_plan_v1: plan } });
    let browserDialogs = 0;
    page.on("dialog", (d) => {
      browserDialogs += 1;
      d.dismiss();
    });
    // Control: the sandbox answers confirm() itself, at once, without asking anyone
    expect(await f.evaluate(() => window.confirm("¿Seguro?"))).toBe(false);

    await frame.locator("#btn-plan").click();
    await expect(frame.locator("#view-plan")).toHaveClass(/active/);
    const chip = frame.locator("#element-chips .chip", { hasText: "Apoyo del aire" });
    if (!(await chip.isVisible())) await frame.locator("#plan-focus-more").click();
    const stored = () => f.evaluate(() => window.VTStorage.getWeekPlan());
    const dialog = frame.locator("dialog.vt-host-dialog");

    await chip.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("p")).toHaveText(/^¿Cambiar el foco de esta semana a Apoyo del aire\?/);
    await expect(dialog.locator('button[value="ok"]')).toBeFocused();
    await expect(dialog.locator('button[value="cancel"]')).toHaveText("Cancelar");
    // While it is open nothing has changed
    expect(await stored()).toMatchObject({ element: "Pitch accuracy", startedAt: started });
    await dialog.locator('button[value="cancel"]').click();
    await expect(dialog).toHaveCount(0);
    expect(await stored()).toMatchObject({ element: "Pitch accuracy", status: "active", startedAt: started });

    // Escape answers the question only, as Cancel
    await chip.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(frame.locator("#view-plan")).toHaveClass(/active/);
    expect((await stored()).element).toBe("Pitch accuracy");

    await chip.click();
    await dialog.locator('button[value="ok"]').click();
    await expect(dialog).toHaveCount(0);
    const after = await stored();
    expect(after).toMatchObject({ weekNumber: 3, element: "Breath support", status: "active" });
    expect(after.startedAt).not.toBe(started);
    expect(browserDialogs).toBe(0);
  });

  test("IJA4 a name asked in the page: the profile takes what was typed, by OK or Enter, and Cancel or Escape changes nothing", async ({ page }) => {
    const { frame, f } = await open(page);
    const dialog = frame.locator("dialog.vt-host-dialog");
    const name = () => f.evaluate(() => window.VTStorage.getActiveProfile().name);
    // The app's own Rename, in Historial: prompt() would answer null at once and rename nothing
    await frame.locator("#btn-history").click();
    const before = await name();
    await frame.locator("#btn-profile-rename").click();
    await expect(dialog.locator("input")).toBeVisible();
    await expect(dialog.locator("input")).toBeFocused();
    await dialog.locator("input").fill("Coro");
    await dialog.locator('button[value="ok"]').click();
    await expect.poll(name).toBe("Coro");
    expect(before).not.toBe("Coro");
    await expect(frame.locator("#sel-profile option:checked")).toHaveText("Coro");
    // Cancel renames nothing
    await frame.locator("#btn-profile-rename").click();
    await expect(dialog.locator("input")).toHaveValue("Coro");
    await dialog.locator("input").fill("Otro");
    await dialog.locator('button[value="cancel"]').click();
    await expect(dialog).toHaveCount(0);
    expect(await name()).toBe("Coro");
    // Enter in the box answers OK, as it does in the browser's own prompt (the form's first submit button
    // is the one Enter presses, so Cancel must not be one)
    await frame.locator("#btn-profile-rename").click();
    await dialog.locator("input").fill("Coro alto");
    await dialog.locator("input").press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect.poll(name).toBe("Coro alto");
    // Escape still answers Cancel
    await frame.locator("#btn-profile-rename").click();
    await dialog.locator("input").fill("Nada");
    await dialog.locator("input").press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(await name()).toBe("Coro alto");
    // Two questions at once are asked one after the other, never stacked
    const both = f.evaluate(() => Promise.all([window.VTHost.confirm("uno"), window.VTHost.confirm("dos")]));
    await expect(dialog).toHaveCount(1);
    await expect(dialog.locator("p")).toHaveText("uno");
    await dialog.locator('button[value="ok"]').click();
    await expect(dialog.locator("p")).toHaveText("dos");
    await dialog.locator('button[value="cancel"]').click();
    expect(await both).toEqual([true, false]);
  });

  test("IJA15 a problem reported from this copy says which build and which copy it came from", async ({ page }) => {
    const { frame, f } = await open(page);
    // Control: the file is written into the page, so the website's stamp (its own ?v=) is not there to read
    expect(await f.evaluate(() => [...document.scripts].some((s) => /reports\.js/.test(s.getAttribute("src") || "")))).toBe(false);
    await frame.locator('.app-footer [data-vt-report]').click();
    await frame.locator("#vt-report-summary").fill("algo falla");
    await frame.locator("#vt-report-form button[type=submit]").click();
    // No backend in this copy: the report becomes text to paste in an issue, and that text names the build
    const text = await frame.locator("#vt-report-overlay textarea").inputValue();
    expect(text).toContain("algo falla");
    expect(text).toContain(`claude-artifact@${SOURCE.slice(0, 12)}`);
  });

  test("IJA5 the microphone is refused without a prompt: the exercise says Claude refuses it, offers no Retry, and links the same exercise on the website", async ({ page }) => {
    const { frame, f } = await open(page);
    // Control: the frame really has no microphone, by its policy and in fact
    expect(await f.evaluate(() => document.featurePolicy.allowsFeature("microphone"))).toBe(false);
    expect(await f.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "granted", () => "refused"))).toBe("refused");
    expect(await f.evaluate(() => window.VTHost.microphone)).toBe("refused");
    await f.evaluate(() => window.VTApp.openExercise("s4-lip-trills"));
    await expect(frame.locator("#view-exercise")).toHaveClass(/active/);
    await frame.locator("#btn-practice-start").click();
    const box = frame.locator("#mic-blocked");
    await expect(box).toBeVisible();
    await expect(frame.locator("#mic-blocked-text")).toContainText("Claude");
    await expect(frame.locator("#mic-blocked-text")).not.toContainText(/barra de direcciones|configuración del navegador/i);
    await expect(frame.locator("#btn-mic-retry")).toBeHidden();
    const link = frame.locator("#mic-blocked-site");
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", `${SITE}#ejercicio/s4-lip-trills`);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", /noopener/);
    // The language switch says it again, in English
    await f.evaluate(() => window.VTI18n.setLang("en"));
    await expect(frame.locator("#mic-blocked-text")).toContainText("Claude doesn't let this app use the microphone");
    await expect(link).toHaveText(/website/i);
  });

  test("IJA5b if Claude ever gives the frame the microphone, the app stops blaming Claude and gives its own guidance", async ({ page }) => {
    const { frame, f } = await open(page, "/", { allow: "microphone" });
    expect(await f.evaluate(() => document.featurePolicy.allowsFeature("microphone"))).toBe(true);
    expect(await f.evaluate(() => window.VTHost.microphone)).toBe("allowed");
    await f.evaluate(() => window.VTApp.openExercise("s4-lip-trills"));
    await frame.locator("#btn-practice-start").click();
    // This machine has no microphone: the website's own copy, with Retry, and no "open on the website"
    await expect(frame.locator("#mic-blocked")).toBeVisible();
    await expect(frame.locator("#mic-blocked-text")).not.toContainText("Claude");
    await expect(frame.locator("#btn-mic-retry")).toBeVisible();
    await expect(frame.locator("#mic-blocked-site")).toBeHidden();
  });

  test("IJA6 links that leave the copy open the website in a new tab, in the reader's language, and go back to what the app wrote", async ({ page }) => {
    const { frame, f } = await open(page);
    const popup = async (locator, opts) => {
      const [p] = await Promise.all([page.context().waitForEvent("page"), locator.click(opts)]);
      // A noopener tab starts at about:blank: wait for the page it was opened on
      await p.waitForURL((u) => u.protocol === "https:");
      const url = p.url();
      await p.close();
      return url;
    };
    const privacy = frame.locator("footer a[href^='privacy.html']");
    // The markup is the website's own: the app keeps pointing it at the reader's language
    await expect(privacy).toHaveAttribute("href", "privacy.html");
    expect(await popup(privacy)).toBe(`${SITE}privacy.html`);
    await f.evaluate(() => window.VTI18n.setLang("en"));
    await expect(privacy).toHaveAttribute("href", "privacy.html#en");
    expect(await popup(privacy)).toBe(`${SITE}privacy.html#en`);
    await expect(privacy).toHaveAttribute("href", "privacy.html#en");
    await expect(privacy).not.toHaveAttribute("target", /./);
    // The header's guide (the app takes its target off away from an exercise), with a middle click as well
    const guide = frame.locator("#link-guide");
    expect(await popup(guide)).toMatch(new RegExp(`^${SITE.replace(/[.\/]/g, "\\$&")}guide\\.html`));
    expect(await popup(guide, { button: "middle" })).toMatch(/^https:\/\/pillb\.github\.io\/vocal-singing-training\/guide\.html/);
    // A link the app makes later
    await f.evaluate(() => {
      const a = document.createElement("a");
      a.id = "later-link";
      a.href = "terms.html#en";
      a.textContent = "terms";
      document.querySelector("#view-home").prepend(a);
    });
    expect(await popup(frame.locator("#later-link"))).toBe(`${SITE}terms.html#en`);
    // The footer's language link: a plain click switches in place; with Ctrl it opens the website in that language
    const es = frame.locator('footer a[data-lang-link][hreflang="es"]');
    expect(await popup(es, { modifiers: ["Control"] })).toBe(`${SITE}?lang=es`);
    expect(await f.evaluate(() => window.VTI18n.lang)).toBe("en");
    await es.click();
    await expect.poll(() => f.evaluate(() => window.VTI18n.lang)).toBe("es");
    expect(page.context().pages()).toHaveLength(1);
    expect(await f.evaluate(() => location.origin)).toBe(FRAME);
  });

  test("IJA7 before first use a modal sheet lists what this copy cannot do; only Continue puts it away for good, and the footer opens it again", async ({ page }) => {
    // Control for the key's version: the note of v1 put away does not hide the list
    const { frame, f } = await open(page, "/", { firstOpen: true, seed: { vt_artifact_notice_v1: 1 } });
    const sheet = frame.locator("#vt-host-notice");
    await expect(sheet).toBeVisible();
    const state = () => f.evaluate(() => {
      const d = document.querySelector("#vt-host-notice");
      return { modal: d.matches(":modal"), busy: document.body.classList.contains("modal-open"), focus: document.activeElement?.id || "" };
    });
    // Modal (the page behind is inert) and the tour told to wait
    await expect.poll(state).toMatchObject({ modal: true, busy: true });
    await expect(sheet.locator("li")).toHaveCount(5);
    for (const words of ["Sin micrófono", "solo aquí", "Sin cuentas, compras ni sincronización", "calendario", "Mac y Windows"]) await expect(sheet).toContainText(words);
    await expect(frame.locator("#vt-host-notice-site")).toHaveAttribute("href", SITE);
    // A click on the header lands on the sheet or its backdrop, never on the app
    const hit = () => page.frames().find((x) => x.url().startsWith(FRAME)).evaluate(() => {
      const r = document.querySelector(".app-header .brand, .app-header").getBoundingClientRect();
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return el?.closest("#vt-host-notice") ? "sheet" : el?.closest(".app-header") ? "header" : "other";
    });
    expect(await hit()).toBe("sheet");
    // Claude's frame is another origin, so focus moves in only with the viewer's first touch; from there
    // Tab stays on the sheet's controls, never the page behind it
    await frame.locator("#vt-host-notice-title").click();
    const stops = [];
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Tab");
      stops.push(await f.evaluate(() => (document.activeElement?.closest("#vt-host-notice") ? document.activeElement.id || document.activeElement.tagName : "outside")));
    }
    expect(stops).not.toContain("outside");
    expect(stops).toContain("vt-host-notice-close");
    // In English as well
    await f.evaluate(() => window.VTI18n.setLang("en"));
    await expect(sheet).toContainText("No microphone");
    await expect(frame.locator("#vt-host-notice-close")).toHaveText("Continue in Claude");
    await f.evaluate(() => window.VTI18n.setLang("es"));
    // Escape closes it for this visit only: not accepted, so it is back on the next open
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect.poll(state).toMatchObject({ modal: false, busy: false });
    await page.reload();
    const g = () => page.frames().find((x) => x.url().startsWith(FRAME));
    await expect.poll(() => g()?.evaluate(() => !!window.VTApp)).toBe(true);
    const again = page.frameLocator("#artifact");
    await expect(again.locator("#vt-host-notice")).toBeVisible();
    // Continue is the yes: closed, and closed after a reload
    await again.locator("#vt-host-notice-close").click();
    await expect(again.locator("#vt-host-notice")).toBeHidden();
    await page.reload();
    await expect.poll(() => g()?.evaluate(() => !!window.VTApp)).toBe(true);
    const later = page.frameLocator("#artifact");
    await expect(later.locator("#vt-host-notice")).toBeHidden();
    // Control: with the sheet accepted the same point is the app's header
    expect(await hit()).toBe("header");
    // The footer's button opens it again, and Escape gives focus back to that button
    // The footer says where progress is kept here, with no account to keep it in
    await expect(later.locator("footer")).toContainText("Tu progreso se guarda solo en esta copia, dentro de Claude.");
    await expect(later.locator("footer")).not.toContainText("cuenta");
    const reopen = later.locator("#vt-host-notice-open");
    await expect(reopen).toHaveText("Qué cambia dentro de Claude");
    await reopen.click();
    await expect(later.locator("#vt-host-notice")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(later.locator("#vt-host-notice")).toBeHidden();
    await expect.poll(() => g().evaluate(() => document.activeElement?.id)).toBe("vt-host-notice-open");
    // Control: with the device's storage cleared it shows again
    await g().evaluate(() => localStorage.removeItem("vt_artifact_notice_v2"));
    await page.reload();
    await expect(page.frameLocator("#artifact").locator("#vt-host-notice")).toBeVisible();
  });

  test("IJA8 the install button shows only where Claude can install, installs through Claude, and the app draws its 256 px icon", async ({ page }) => {
    // The button is on the first open's sheet (and on the sheet the footer opens)
    const { frame, f } = await open(page, "/", { install: "available", firstOpen: true });
    const btn = frame.locator("#vt-host-install");
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(btn).toBeHidden();
    expect(await f.evaluate(() => window.__claude.install)).toBe(1);
    const icon = await f.evaluate(async () => {
      const png = window.__claude.icons[0];
      const img = new Image();
      img.src = png;
      await img.decode();
      return { n: window.__claude.icons.length, type: png.slice(0, 22), w: img.naturalWidth, h: img.naturalHeight, bytes: Math.round((png.length * 3) / 4) };
    });
    expect(icon).toMatchObject({ n: 1, type: "data:image/png;base64,", w: 256, h: 256 });
    expect(icon.bytes).toBeLessThan(256 * 1024);
  });

  for (const state of ["installed", "unavailable"]) {
    test(`IJA8 install state ${state}: no button, nothing installed`, async ({ page }) => {
      const { frame, f } = await open(page, "/", { install: state, firstOpen: true });
      // The icon is drawn either way; only the button waits on the state. Control: the sheet it sits on is open.
      await expect.poll(() => f.evaluate(() => window.__claude.icons.length)).toBe(1);
      await expect(frame.locator("#vt-host-notice-close")).toBeVisible();
      await expect(frame.locator("#vt-host-install")).toBeHidden();
      expect(await f.evaluate(() => window.__claude.install)).toBe(0);
    });
  }

  test("IJA9 outside Claude's capabilities the host still starts: no window.claude, nothing offered, saving says unavailable", async ({ page }) => {
    const { frame, f } = await open(page, "/", { noClaude: true, firstOpen: true });
    await expect(frame.locator("#vt-host-notice-close")).toBeVisible();
    await expect(frame.locator("#vt-host-install")).toBeHidden();
    expect(await f.evaluate(() => window.VTHost.save("a.json", "{}"))).toBe("unavailable");
  });

  test("IJA10 saving goes through Claude one prompt at a time, and a refusal is reported as it is, never as saved", async ({ page }) => {
    const { f } = await open(page, "/", { downloads: "saved", saveMs: 60 });
    const r = await f.evaluate(() => Promise.all([window.VTHost.save("a.json", "{}"), window.VTHost.save("b.txt", "x"), window.VTHost.save("c.json", "{}")]));
    expect(r).toEqual(["saved", "saved", "saved"]);
    expect(await f.evaluate(() => window.__claude)).toMatchObject({ saves: ["a.json", "b.txt", "c.json"], maxActive: 1 });
  });

  test("IJA10b the app's export saves its two files through Claude, one prompt at a time; a declined save stops it and says so", async ({ page }) => {
    const exportNow = (f) => f.evaluate(() => document.getElementById("btn-export-progress").click());
    // A running trial is Pro, which the export needs
    const { frame, f } = await open(page, "/", { downloads: "saved", toasts: true, raw: { vt_billing_trial_started_v1: new Date().toISOString() } });
    expect(await f.evaluate(() => window.VTBilling.can("export_progress"))).toBe(true);
    await exportNow(f);
    await expect.poll(() => f.evaluate(() => window.__claude.saves.length)).toBe(2);
    const calls = await f.evaluate(() => window.__claude);
    expect(calls.saves[0]).toMatch(/^vocal-studio-progress-\d{4}-\d{2}-\d{2}\.json$/);
    expect(calls.saves[1]).toMatch(/^vocal-studio-coach-summary-\d{4}-\d{2}-\d{2}\.txt$/);
    expect(calls.maxActive).toBe(1);
    await expect(frame.locator(".toast.show")).toContainText(await f.evaluate(() => window.VTI18n.t("pricing.toast.exported")));
    // Declined: one question, no summary after it, and the learner is told nothing was saved
    const declined = await open(page, "/", { downloads: "declined", toasts: true, raw: { vt_billing_trial_started_v1: new Date().toISOString() } });
    const notSaved = await declined.f.evaluate(() => window.VTI18n.t("pricing.toast.exportNotSaved"));
    expect(notSaved).toBeTruthy();
    await exportNow(declined.f);
    await expect(declined.frame.locator(".toast.show")).toContainText(notSaved);
    expect(await declined.f.evaluate(() => window.__claude.saves.length)).toBe(1);
  });

  for (const code of ["declined", "rejected_extension"]) {
    test(`IJA10 a save Claude answers ${code} reports ${code}`, async ({ page }) => {
      const { f } = await open(page, "/", { downloads: code });
      expect(await f.evaluate(() => window.VTHost.save("a.ics", "x"))).toBe(code);
    });
  }

  test("IJA11 a plain #name, the only kind Claude passes to the page, opens its view", async ({ page }) => {
    const { frame } = await open(page, "/#plan");
    await expect(frame.locator("#view-plan")).toHaveClass(/active/);
  });

  test("IJA11b an exercise linked as #ex-<id> opens that exercise; a name that is no exercise opens home", async ({ page }) => {
    const { frame, f } = await open(page, "/#ex-s4-lip-trills");
    await expect(frame.locator("#view-exercise")).toHaveClass(/active/);
    expect(await f.evaluate(() => [window.VTApp.getState().exercise?.id, location.hash])).toEqual(["s4-lip-trills", "#ejercicio/s4-lip-trills"]);
    const other = await open(page, "/#ex-no-such-exercise");
    await expect(other.frame.locator("#view-home")).toHaveClass(/active/);
    expect(other.seen.errors, "home because the name was refused, not because the app stopped").toEqual([]);
  });

  test("IJA12 storage that throws (a blocked or private view) still starts the app", async ({ page }) => {
    const { frame, f, seen } = await open(page, "/", { storageThrows: true });
    await expect(frame.locator("#view-home")).toBeVisible();
    // Control: the browser's storage threw, so the page runs on the in-page store js/boot-head.js swapped in
    expect(await f.evaluate(() => localStorage instanceof Storage)).toBe(false);
    // Nothing could be kept, so the list of limits is shown again, and Continue still closes it
    await frame.locator("#vt-host-notice-close").click();
    await expect(frame.locator("#vt-host-notice")).toBeHidden();
    // Started, not only painted: home is in the markup already, so a button only the started app wires must work
    await frame.locator("#btn-plan").click();
    await expect(frame.locator("#view-plan")).toHaveClass(/active/);
    expect(seen.errors).toEqual([]);
    expect(await f.evaluate(() => window.__csp)).toEqual([]);
  });
});

test.describe("Claude artifact: on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });

  /**
   * Claude's phone apps run the page under the status bar and over the home
   * indicator, the skeleton padding :root by the insets. A cross-origin frame
   * gets no insets (env() reads 0 there), so the page is opened on its own,
   * as the app's webview shows it, with an iPhone's insets emulated.
   */
  test("IJA14 under a phone's status bar and over its home indicator: the header, the rows below it and the exercise's controls stay clear", async ({ page }) => {
    await serve(page, { firstOpen: true });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
    await page.goto(`${FRAME}/`);
    await page.waitForFunction(() => !!window.VTApp && !!window.VTHost);
    const box = (sel) => page.evaluate((s) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null;
    }, sel);
    // Control: the insets are live in this page
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).paddingTop)).toBe("47px");
    // The first open's sheet sits between the status bar and the home indicator
    const sheet = await box("#vt-host-notice");
    expect(sheet.top).toBeGreaterThanOrEqual(47);
    expect(sheet.bottom).toBeLessThanOrEqual(844 - 34);
    await page.locator("#vt-host-notice-close").click();
    await page.evaluate(() => window.scrollTo(0, 800));
    await expect.poll(async () => (await box(".app-header")).top).toBe(47);
    await page.evaluate(() => window.VTApp.openExercise("s9-pitch-match"));
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    // Scrolled just far enough that the back row and the stage have both stuck (further down, the stage's
    // container ends and it scrolls away under them, as on the website)
    // Read once, the distance to scroll came out short whenever the page was still settling: the app scrolls
    // an opened exercise itself and the stage grows as it fits, and the <html> scrolls smoothly, so a scrollTo
    // was still under way when the next line measured (IJA14 failed so at four workers). So: scroll down by
    // what each row still lacks, instantly, until a reading finds both stuck with nothing left to scroll.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const lack = [".exercise-header-compact", ".highway-stage"].map((q) => {
            const el = document.querySelector(q);
            return Math.round(el.getBoundingClientRect().top - parseFloat(getComputedStyle(el).top));
          });
          if (Math.max(...lack) > 0) window.scrollBy({ top: Math.max(...lack) + 1, behavior: "instant" });
          return lack;
        })
      )
      .toEqual([0, 0]);
    const header = await box(".app-header");
    const back = await box(".exercise-header-compact");
    const stage = await box(".highway-stage");
    // Stuck where the insets put them: the header under the status bar, each row under the one above
    expect(header.top).toBe(47);
    expect(back.top).toBeGreaterThanOrEqual(header.bottom - 1);
    expect(stage.top).toBeGreaterThanOrEqual(back.bottom - 1);
    expect(await page.evaluate(() => [".exercise-header-compact", ".highway-stage"].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top - parseFloat(getComputedStyle(document.querySelector(q)).top))))).toEqual([0, 0]);
    expect(stage.bottom).toBeLessThanOrEqual(844 - 34);
    expect((await box("#btn-practice-start")).bottom).toBeLessThanOrEqual(844 - 34);
  });

  test("IJA14b a routine's banner: in place over the Back row in portrait, and below the status bar where it sticks in landscape", async ({ page }) => {
    await serve(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34, left: 0, right: 0 } });
    await page.goto(`${FRAME}/`);
    await page.waitForFunction(() => !!window.VTApp && !!window.VTHost);
    await page.evaluate(() => window.VTApp.startStructured("basic"));
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await expect(page.locator("#session-banner")).toHaveClass(/visible/);
    const banner = () =>
      page.evaluate(() => {
        const rect = (q) => document.querySelector(q).getBoundingClientRect();
        const strip = rect("#session-banner");
        const back = rect(".exercise-header-compact");
        const end = rect("#btn-session-end");
        const hit = document.elementFromPoint(end.left + end.width / 2, end.top + end.height / 2);
        return { top: Math.round(end.top), clear: strip.bottom <= back.top + 1, tappable: !!hit?.closest("#btn-session-end") };
      });
    // Portrait: the banner is a box in the page's flow; an offset by the inset drew it under the sticky Back row
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    const portrait = await banner();
    expect(portrait.clear, "the banner ends above the Back row").toBe(true);
    expect(portrait.tappable, "Terminar is the element under its own centre").toBe(true);
    // Landscape on an Android phone (status bar on top): the banner sticks, and stays below the bar
    await page.setViewportSize({ width: 915, height: 412 });
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 24, bottom: 0, left: 0, right: 0 } });
    await page.evaluate(() => window.scrollTo({ top: 600, behavior: "instant" }));
    await expect.poll(async () => (await banner()).top).toBeGreaterThanOrEqual(24);
    // Control: it is stuck (the page scrolled under it), not resting lower in the page
    expect((await banner()).top).toBeLessThan(24 + 48);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector("#session-banner")).position)).toBe("sticky");
  });

  test("IJA13 phone width: the first open's sheet fits whole, nothing scrolls sideways, and the footer's way back to it fits", async ({ page }) => {
    const { frame, f } = await open(page, "/", { firstOpen: true });
    await expect(frame.locator("#vt-host-notice")).toBeVisible();
    // Control: the frame is the phone's size, not a 980 px desktop layout scaled down
    expect(await f.evaluate(() => [innerWidth, innerHeight])).toEqual([390, 844]);
    const fit = await f.evaluate(() => {
      const d = document.querySelector("#vt-host-notice");
      const r = d.getBoundingClientRect();
      return {
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        // Read without scrolling inside the sheet at 390 x 844
        whole: d.scrollHeight <= d.clientHeight,
        taps: [...d.querySelectorAll("button:not([hidden]), a")].every((b) => b.getBoundingClientRect().height >= 44)
      };
    });
    expect(fit).toEqual({ over: 0, inside: true, whole: true, taps: true });
    await frame.locator("#vt-host-notice-close").click();
    const foot = await f.evaluate(() => {
      const b = document.querySelector("#vt-host-notice-open").getBoundingClientRect();
      return { over: document.documentElement.scrollWidth - document.documentElement.clientWidth, right: b.right <= innerWidth, tall: b.height >= 44 };
    });
    expect(foot).toEqual({ over: 0, right: true, tall: true });
  });
});
