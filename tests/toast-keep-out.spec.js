/**
 * One overlap rule for every toast: it never stands over a visible
 * role="alert" region or over a control the learner can focus.
 *
 * Wrong behaviour rejected (cross-area review, 7 Dec 2026, gap 17; reproduced
 * on 1421c88): on a first run with the microphone refused, Start raised
 * "Piano en marcha · permite el micrófono para escuchar tu voz" just under the
 * exercise row, which is where the microphone notice (role="alert") opens.
 * The toast covered 71% (390 px) to 75% (360 px) of its own area over the
 * notice's first lines, the sentence that says how to get the microphone back,
 * and its ✕. A toast has pointer-events: none, so a tap still went through,
 * but what the learner needed to read and press was hidden.
 *
 * Measured, not asserted from code: every toast the page shows while the
 * notice is up is recorded as it is placed (a MutationObserver on the toast),
 * and every 6 px of its box is looked through (the toast has pointer-events:
 * none, so elementFromPoint returns what it covers): a point over the notice
 * or over a focusable control is a hit. The toast must also really show (opacity and size):
 * a "fix" that hides every toast would make the overlap zero vacuously.
 */
const { test, expect } = require("@playwright/test");
const { boot } = require("./helpers/e2e");

const PHONES = [
  { width: 360, height: 740 },
  { width: 390, height: 844 }
];

/** Record every placement of a shown toast: its box, and what it covers at that moment. */
async function watchToasts(page) {
  await page.evaluate(() => {
    window.__toastHits = [];
    const t = document.getElementById("toast");
    const FOCUSABLE =
      'a[href], button, input:not([type="hidden"]), select, textarea, summary, audio[controls], video[controls], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
    const name = (el) => el.id || el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 24) || el.tagName;
    // What the toast hides is what the page shows under it: every 6 px of its box, the element on top
    // there once the toast is set aside (it has pointer-events: none, so elementFromPoint looks through
    // it). A notice scrolled under the sticky header is hidden by the header, not by the toast.
    const under = (tr) => {
      const alerts = new Map();
      const controls = new Set();
      let points = 0;
      for (let y = tr.top + 1; y < tr.bottom - 1; y += 6) {
        for (let x = tr.left + 1; x < tr.right - 1; x += 6) {
          points++;
          const el = document.elementFromPoint(x, y);
          if (!el || t.contains(el)) continue;
          const al = el.closest('[role="alert"]');
          if (al) alerts.set(al, (alerts.get(al) || 0) + 1);
          const c = el.closest(FOCUSABLE);
          if (c && !c.disabled && !c.closest("[inert]")) controls.add(c);
        }
      }
      return { alerts, controls, points };
    };
    const snap = () => {
      if (!t.classList.contains("show")) return;
      // The fade-in is a transition: read the settled box
      t.getAnimations().forEach((a) => a.finish());
      const tr = t.getBoundingClientRect();
      const { alerts, controls, points } = under(tr);
      const covered = [];
      alerts.forEach((n, al) => covered.push(`alert #${al.id}: ${Math.round((100 * n) / points)}% of the toast`));
      controls.forEach((c) => covered.push(`control ${name(c)}`));
      const cs = getComputedStyle(t);
      window.__toastHits.push({
        text: t.textContent,
        box: [tr.left, tr.top, tr.width, tr.height].map(Math.round),
        shown: Number(cs.opacity) > 0.5 && cs.visibility !== "hidden" && tr.width > 20 && tr.height > 10 && tr.top >= 0 && tr.bottom <= innerHeight,
        covered
      });
    };
    new MutationObserver(snap).observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
  });
}

for (const vp of PHONES) {
  test(`${vp.width}x${vp.height}: with the microphone refused and toasts on, no toast covers the microphone notice or a control`, async ({ page }) => {
    await page.setViewportSize(vp);
    await boot(page, { mic: "deny" });
    // Toasts on: the e2e flag mutes them
    await page.evaluate(() => sessionStorage.removeItem("vt_e2e"));
    await page.locator("#btn-next-step").click();
    await expect(page.locator("#view-exercise")).toHaveClass(/active/);
    await watchToasts(page);
    await page.locator("#btn-practice-start").click();
    const alertBox = page.locator("#mic-blocked");
    await expect(alertBox, "precondition: the microphone notice opened").toBeVisible();
    await expect(alertBox).toHaveAttribute("role", "alert");
    // A message raised while the notice is up, by a control on the stage ("A mi voz"), and a long one
    // that two lines in the row would cut, so it has to stand somewhere under the row.
    await page.locator("#chk-range-auto").click();
    await page.waitForTimeout(300);
    await page.evaluate(() =>
      window.VTToast("Un mensaje largo que no cabe en dos líneas en la fila del ejercicio, así que tiene que ir debajo de ella", { durationMs: 8000 })
    );
    await page.waitForTimeout(300);
    const hits = await page.evaluate(() => window.__toastHits);
    expect(hits.length, "control: toasts were raised while the notice was up").toBeGreaterThan(0);
    const long = hits.filter((h) => h.text.startsWith("Un mensaje largo"));
    expect(long.length, "control: the long message was placed").toBeGreaterThan(0);
    expect(long.every((h) => h.shown), `the long message is on screen, not hidden to dodge the rule: ${JSON.stringify(long)}`).toBe(true);
    const bad = hits.filter((h) => h.covered.length);
    expect(bad, `toasts over the notice or a control: ${JSON.stringify(bad, null, 1)}`).toEqual([]);
  });
}

test("360x740: the redundant 'allow the microphone' toast is not raised while the notice already says it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await boot(page, { mic: "deny" });
  await page.evaluate(() => sessionStorage.removeItem("vt_e2e"));
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await watchToasts(page);
  await page.locator("#btn-practice-start").click();
  await expect(page.locator("#mic-blocked")).toBeVisible();
  await page.waitForTimeout(600);
  const texts = await page.evaluate(() => window.__toastHits.map((h) => h.text));
  expect(texts.filter((t) => /permite el micrófono|allow the mic/i.test(t)), "the notice is the one place that says it").toEqual([]);
  // Control: the notice itself says what still runs and how to allow the microphone
  await expect(page.locator("#mic-blocked-text")).toContainText(/piano/i);
});

test("1280x800 control: with nothing in its way a toast keeps its place in the exercise row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await page.evaluate(() => sessionStorage.removeItem("vt_e2e"));
  await watchToasts(page);
  await page.evaluate(() => window.VTToast("Guardado", { durationMs: 5000 }));
  await page.waitForTimeout(300);
  const hits = await page.evaluate(() => window.__toastHits);
  expect(hits.length).toBeGreaterThan(0);
  const last = hits[hits.length - 1];
  const row = await page.locator(".exercise-header-compact").boundingBox();
  expect(last.shown).toBe(true);
  expect(last.box[1], "in the row, as before the rule").toBeGreaterThanOrEqual(Math.floor(row.y) - 1);
  expect(last.box[1] + last.box[3]).toBeLessThanOrEqual(Math.ceil(row.y + row.height) + 1);
  expect(last.covered).toEqual([]);
});

test("1280x800: a control in the row's middle sends even the row's own message under the row", async ({ page }) => {
  // The row holds no control between ← Back and Help today; this puts one there (a chip, say, that a later change adds
  // beside the title) to check that the row's placement keeps the rule too, not only the place under it
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await page.evaluate(() => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.id = "row-chip";
    chip.className = "btn btn-ghost btn-sm";
    chip.textContent = "Nivel 2";
    chip.style.cssText = "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)";
    const row = document.querySelector(".exercise-header-compact");
    row.style.position = "relative";
    row.appendChild(chip);
    sessionStorage.removeItem("vt_e2e");
  });
  await watchToasts(page);
  await page.evaluate(() => window.VTToast("Guardado", { durationMs: 5000 }));
  await page.waitForTimeout(300);
  const hits = await page.evaluate(() => window.__toastHits);
  const last = hits[hits.length - 1];
  expect(last.shown, "control: the toast showed").toBe(true);
  expect(last.covered, `the toast ${last.box} covers ${JSON.stringify(last.covered)}`).toEqual([]);
  const chip = await page.locator("#row-chip").boundingBox();
  expect(chip.width, "control: the chip is drawn").toBeGreaterThan(0);
});

test("1280x800: keyboard focus on a control drawn under the toast after it stood moves the toast off it (WCAG 2.4.11)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await page.evaluate(() => sessionStorage.removeItem("vt_e2e"));
  await watchToasts(page);
  await page.evaluate(() => window.VTToast("Guardado", { durationMs: 20000 }));
  await page.waitForTimeout(300);
  // A control appears where the toast already stands (as a menu or a chip would), after the toast was placed
  await page.evaluate(() => {
    const r = document.getElementById("toast").getBoundingClientRect();
    const b = document.createElement("button");
    b.type = "button";
    b.id = "late-control";
    b.textContent = "Nuevo";
    b.style.cssText = `position:fixed;left:${r.left + 4}px;top:${r.top + 2}px;width:${Math.max(40, r.width - 8)}px;height:${Math.max(24, r.height - 4)}px;z-index:5`;
    document.body.appendChild(b);
  });
  const before = await page.evaluate(() => window.__toastHits.length);
  // From the keyboard: its ring shows (:focus-visible), which is when the person needs to see it
  await page.keyboard.press("Shift");
  await page.locator("#late-control").focus();
  expect(await page.locator("#late-control").evaluate((b) => b.matches(":focus-visible")), "control: focus came as keyboard focus").toBe(true);
  await page.waitForTimeout(300);
  const hits = await page.evaluate(() => window.__toastHits);
  expect(hits.length, "the toast was placed again").toBeGreaterThan(before);
  const last = hits[hits.length - 1];
  expect(last.covered, `the toast ${last.box} still covers ${JSON.stringify(last.covered)}`).toEqual([]);
});

test("1280x800: a mouse press on a control leaves the toast where it stands", async ({ page }) => {
  // Re-placed on every focus, the toast moved between the press on ▶ Start and its release in WebKit, and the click
  // never reached Start (tests/safari-mobile-recovery.spec.js "says nothing on the next take", 3 runs in 4)
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page);
  await page.locator("#btn-next-step").click();
  await expect(page.locator("#view-exercise")).toHaveClass(/active/);
  await page.evaluate(() => {
    sessionStorage.removeItem("vt_e2e");
    const b = document.createElement("button");
    b.type = "button";
    b.id = "plain-control";
    b.textContent = "Nada";
    b.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:5";
    document.body.appendChild(b);
  });
  await watchToasts(page);
  await page.evaluate(() => window.VTToast("Guardado", { durationMs: 20000 }));
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => window.__toastHits.length);
  expect(before, "control: the toast was placed").toBeGreaterThan(0);
  await page.locator("#plain-control").click();
  await expect(page.locator("#plain-control"), "control: the press gave it focus").toBeFocused();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__toastHits.length), "no placement between press and release").toBe(before);
});
