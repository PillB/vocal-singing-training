/**
 * The click helper the flaky specs now use (tests/helpers/e2e.js `clickAtRest`), on a page built to
 * show the fault: `html { scroll-behavior: smooth }` as css/styles.css has it, a 320×568 window, and
 * a button whose lower edge is below the fold, as Start is at 320×568
 * (docs/issues/nightly-flakes-2026-12.md, sections 2 and 3).
 *
 * The first case is the control: Playwright's own click still presses while its scroll glides, so
 * the others prove something about the helper, not about a page that never moves. Its twin presses
 * the same page with the helper. The control reads nothing off the engine's frames, which race the
 * press (WebKit glides 1 ms a pixel, at most 200 ms) and which a busy main thread on macOS may never
 * see: the page tells a smooth scroll from an instant one by how it was asked for, carries a smooth
 * one for 3 s, and the control asserts that Playwright's scroll was smooth and that its press came
 * before the page came to rest (docs/issues/nightly-flakes-2026-12.md, section 12).
 */
const { test, expect } = require("@playwright/test");
const { clickAtRest } = require("./helpers/e2e");

const PAGE = (extra = "") => `<!doctype html><html><head><style>
  html { scroll-behavior: smooth; }
  body { margin: 0; font: 16px sans-serif; }
  #pad { height: 540px; }
  #go { display: block; width: 200px; height: 48px; margin: 0; }
  #tail { height: 1200px; }
  ${extra}
</style></head><body><div id="pad"></div><button id="go">Go</button><div id="tail"></div><script>
  window.seen = [];
  addEventListener("pointerdown", (e) => seen.push({ at: "press", y: scrollY, on: e.target.id, t: performance.now() }), true);
  addEventListener("scroll", () => seen.push({ at: "scroll", y: scrollY }), true);
  document.getElementById("go").addEventListener("click", () => seen.push({ at: "click", y: scrollY }));
</script></body></html>`;

/** Where the press found the page, where the page came to rest, and what scrolling the page has after. */
async function outcome(page) {
  await page.waitForTimeout(1200); // a glide is some 400 ms; let it end
  return page.evaluate(() => {
    const press = window.seen.find((s) => s.at === "press");
    const go = document.getElementById("go").getBoundingClientRect();
    return {
      press: press && Math.round(press.y),
      pressAt: press && press.y,
      pressT: press && press.t,
      on: press && press.on,
      clicked: window.seen.some((s) => s.at === "click"),
      rest: Math.round(scrollY),
      goBottom: Math.round(go.bottom),
      behaviour: getComputedStyle(document.documentElement).scrollBehavior,
      inline: document.documentElement.getAttribute("style") || ""
    };
  });
}

/** Every place the page was scrolled to before the press, in order, each once. */
function scrollsBeforePress(page) {
  return page.evaluate(() => {
    const i = window.seen.findIndex((s) => s.at === "press");
    return [...new Set(window.seen.slice(0, i).filter((s) => s.at === "scroll").map((s) => Math.round(s.y)))];
  });
}

test.use({ viewport: { width: 320, height: 568 } });

// A control that slides 160 px up over 600 ms as the page opens, as Start did after an exercise opened
const SETTLING = "#pad { height: 700px; } #pad.settle { height: 540px; transition: height 0.6s linear; }";

async function settling(page, css = SETTLING) {
  await page.setContent(PAGE(css));
  await page.evaluate(() => document.getElementById("pad").classList.add("settle"));
}

// The control's page: a button 260 px tall that settles with its lower edge 200 px below the fold, so it stays on
// screen however far the page has scrolled toward it, and a press read anywhere on the way lands on it
const FAR = "#go { height: 260px; } #pad { height: 668px; } #pad.settle { height: 508px; transition: height 0.6s linear; }";
const CARRY_MS = 3000;

/**
 * Marks the page's first scroll smooth or instant by how it was asked for, never by the frames it shows: a scroll
 * the page's script asked for has the behaviour it named, or the stylesheet's; one it did not ask for (Playwright's
 * own, sent by the browser's protocol) has the stylesheet's. A smooth one is carried for 3 s in instant steps from
 * where it got to, ending where the button rests, with a 10 px dip on the way so the page moves even when the
 * engine's glide was already over. `window.glide` keeps the kind, the first step, the end and when the page
 * came to rest.
 */
function carryGlides(page) {
  return page.evaluate((ms) => {
    const glide = (window.glide = { kind: null, first: null, to: null, end: null, done: false });
    const root = document.documentElement;
    const smoothNow = () => getComputedStyle(root).scrollBehavior === "smooth";
    let asked = null;
    const jump = window.scrollTo.bind(window);
    for (const [owner, name] of [[Element.prototype, "scrollIntoView"], [window, "scrollTo"], [window, "scroll"], [window, "scrollBy"]]) {
      const original = owner[name];
      owner[name] = function (...args) {
        const named = args[0] && typeof args[0] === "object" ? args[0].behavior : undefined;
        asked = named && named !== "auto" ? named : smoothNow() ? "smooth" : "instant";
        return original.apply(this, args);
      };
    }
    const rest = () => Object.assign(glide, { end: performance.now(), done: true });
    addEventListener("scroll", function first() {
      removeEventListener("scroll", first, true);
      const from = scrollY;
      const to = Math.round(document.getElementById("go").getBoundingClientRect().bottom + scrollY - innerHeight);
      Object.assign(glide, { kind: asked ?? (smoothNow() ? "smooth" : "instant"), first: Math.round(from), to });
      if (glide.kind !== "smooth") return void rest();
      const t0 = performance.now();
      (function step() {
        const k = Math.min(1, (performance.now() - t0) / ms);
        jump({ top: from + (to - from) * k - 10 * Math.sin(Math.PI * k), behavior: "instant" });
        if (k < 1) requestAnimationFrame(step);
        else rest();
      })();
    }, true);
  }, CARRY_MS);
}

/** The glide as `carryGlides` saw it, once the page is at rest, with where and when the press found the page. */
async function carried(page) {
  await page.waitForFunction(() => window.glide.done, null, { timeout: CARRY_MS + 5000 });
  return { ...(await page.evaluate(() => window.glide)), ...(await outcome(page)) };
}

test("control: Playwright's own click on a settling control presses while the page still glides", async ({ page }) => {
  await settling(page, FAR);
  await carryGlides(page);
  await page.locator("#go").click();
  const out = await carried(page);
  expect(out.on).toBe("go");
  expect(out.clicked).toBe(true);
  expect(out.to, "the button settled 200 px below the fold").toBe(200);
  // Playwright's scroll goes by the stylesheet (css: smooth); were it asked for at once, it would be instant
  expect(out.kind, "Playwright's own scroll is a smooth one").toBe("smooth");
  expect(out.rest).toBe(200);
  // Playwright reads the point and presses with no wait for its scroll to end: the press comes before the rest
  expect(out.pressT, "the press came before the page came to rest").toBeLessThan(out.end);
});

test("control's twin: the helper on the same page jumps once, so there is no glide, and presses at rest", async ({ page }) => {
  await settling(page, FAR);
  await carryGlides(page);
  await clickAtRest(page.locator("#go"));
  const out = await carried(page);
  expect(out.on).toBe("go");
  expect(out.kind, "the helper asked for its scroll at once").toBe("instant");
  expect(out.end, "the page was at rest before the press").toBeLessThan(out.pressT);
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  expect(out.rest).toBe(200);
  expect(await scrollsBeforePress(page)).toEqual([200]);
});

// The renderer of a loaded runner draws no frame for a while: the transition holds its start value, and three equal
// reads said "still" (nightly 51075678598, mutation (stage): [356] where 200 was meant). Chromium's DevTools protocol
// holds the page's animation clock the same way, deterministically. Tagged @cdp: webkit-layout leaves it out
// (playwright.config.js), as it has no such protocol; it is not skipped anywhere it runs.
test("a renderer that draws no frame: the helper waits for the clock to move, then presses at rest", { tag: "@cdp" }, async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 });
  await settling(page, FAR);
  await carryGlides(page);
  const pressed = clickAtRest(page.locator("#go"));
  await page.waitForTimeout(400);
  const early = await page.evaluate(() => scrollY);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await pressed;
  const out = await carried(page);
  expect(early, "nothing scrolled while the clock stood").toBe(0);
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  expect(await scrollsBeforePress(page)).toEqual([200]);
});

test("clickAtRest waits for the control to settle, scrolls the least a learner would, then presses a still page", async ({ page }) => {
  await settling(page);
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  expect(out.on).toBe("go");
  expect(out.clicked).toBe(true);
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  expect(out.rest, "scrolled for where the control settled: its lower edge on the window's, 588 − 568").toBe(20);
  expect(out.goBottom).toBe(568);
  // One jump, straight there: not a scroll for where the control was passing, not a glide, and
  // nothing added by Playwright after it
  expect(await scrollsBeforePress(page)).toEqual([20]);
  expect(out.behaviour, "the page scrolls smoothly again").toBe("smooth");
  expect(out.inline, "and the helper left nothing on <html>").toBe("");
});

test("clickAtRest keeps the scrolls Playwright adds for a covered control instant", async ({ page }) => {
  // Where the least scroll leaves it, a fixed bar covers the button: Playwright tries again, and
  // aligns it to the end, then the centre, of the window
  await page.setContent(PAGE("#bar { position: fixed; left: 0; right: 0; bottom: 0; height: 40px; background: #ccc; }"));
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div id="bar"></div>'));
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  expect(out.on).toBe("go");
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  const before = await scrollsBeforePress(page);
  // The least scroll, then at most one place per alignment Playwright tries; a glide passes through many
  expect(before.length, `jumps, not glides: ${JSON.stringify(before)}`).toBeLessThanOrEqual(4);
});

test("clickAtRest leaves the page's own reply to the press smooth", async ({ page }) => {
  await page.setContent(PAGE());
  // The page answers the click with a scroll of its own that names no behaviour, so the stylesheet's applies. A
  // smooth scroll is done over time (CSSOM View): the page has not moved when the call returns, where an instant
  // one is already there. Read in the call, that tells them apart on any runner. The scroll events cannot: the
  // reply glides 20 px, which WebKit does in about 20 ms, within one frame of a slow macOS runner, so it showed only
  // its end (main after group 15, run 50154519199; docs/issues/nightly-flakes-2026-12.md section 28)
  await page.evaluate(() =>
    document.getElementById("go").addEventListener("click", () => {
      const from = Math.round(scrollY);
      const behaviour = getComputedStyle(document.documentElement).scrollBehavior;
      window.scrollTo({ top: 0 });
      window.reply = { from, behaviour, inTheCall: Math.round(scrollY) };
    })
  );
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  const reply = await page.evaluate(() => window.reply);
  // Wrong (smooth scrolling given back only after the click): the reply jumps, at 0 as the call returns
  expect(reply, "the reply to the press glides: in the call the page is still where the press found it").toEqual({ from: 20, behaviour: "smooth", inTheCall: 20 });
  expect(out.press).toBe(20);
  expect(out.rest, "and the glide ends at the top").toBe(0);
});

/** The button whole on screen: 500 to 548 of the window's 568. */
const ON_SCREEN = "#pad { height: 500px; }";

test("a glide that goes on after the page read still is stopped where the page is, before the press", async ({ page }) => {
  // The stall WebKit showed (practice-hidden-time.spec.js:618): the page holds still long enough for the helper's
  // reads, then glides on. Here the glide starts inside the helper's last read of the button, which is on screen
  // (500 to 548 of 568) before and after it. WebKit's own glide lasts at most 200 ms, less than the two calls
  // between that read and the helper's stop on a busy macOS runner, so the page carries it for 3 s in instant steps
  // (as the control's carryGlides does), and a scroll of the window asked for while it is under way ends it, as
  // CSSOM View says a new scroll aborts a smooth one in flight. The button stays on screen, so the helper's
  // scrollIntoView moves nothing and is not that scroll (group 13's gate, docs/issues/nightly-flakes-2026-12.md 25).
  await page.setContent(PAGE(ON_SCREEN));
  await page.evaluate((ms) => {
    const go = document.getElementById("go");
    const read = go.getBoundingClientRect.bind(go);
    const jump = window.scrollTo.bind(window);
    const glide = (window.glide = { on: false, startT: null, stopT: null, stoppedAt: null, by: null });
    for (const name of ["scrollTo", "scroll", "scrollBy"]) {
      const original = window[name];
      window[name] = function (...args) {
        if (glide.on) Object.assign(glide, { on: false, stopT: performance.now(), stoppedAt: Math.round(scrollY), by: name });
        return original.apply(this, args);
      };
    }
    let reads = 0;
    go.getBoundingClientRect = () => {
      const r = read();
      // The first read and three equal ones: the glide to 400 starts as the helper decides the page is still
      if (++reads === 4) {
        Object.assign(glide, { on: true, startT: performance.now() });
        (function step() {
          if (!glide.on) return;
          const k = Math.min(1, (performance.now() - glide.startT) / ms);
          jump({ top: 400 * k, behavior: "instant" });
          if (k < 1) requestAnimationFrame(step);
          else glide.on = false;
        })();
      }
      return r;
    };
  }, CARRY_MS);
  await clickAtRest(page.locator("#go"));
  const out = await outcome(page);
  const glide = await page.evaluate(() => window.glide);
  expect(out.on).toBe("go");
  // Wrong: a helper that presses without asking for a scroll leaves the glide running under the press
  expect(glide.stopT, `a scroll of the helper's ended the glide (${JSON.stringify(glide)})`).not.toBeNull();
  expect(glide.stopT, "it was ended before the press").toBeLessThan(out.pressT);
  expect(out.press, "nothing moved the page from the press on").toBe(out.rest);
  expect(out.rest, "the glide to 400 was stopped where it was").toBe(glide.stoppedAt);
  expect(out.rest).toBeLessThan(400);
});

test("control: the same glide, left alone, carries the page to 400 and the button stays on screen", async ({ page }) => {
  await page.setContent(PAGE(ON_SCREEN));
  await page.evaluate(() => window.scrollTo({ top: 400 }));
  const out = await outcome(page);
  expect(out.rest).toBe(400);
  expect(out.goBottom, "548 − 400: Playwright would wait for the glide and press there").toBe(148);
});

test("clickAtRest gives smooth scrolling back when the click throws", async ({ page }) => {
  await page.setContent(PAGE());
  await page.evaluate(() => { document.getElementById("go").disabled = true; });
  await expect(clickAtRest(page.locator("#go"), { timeout: 500 })).rejects.toThrow();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("smooth");
  expect(await page.evaluate(() => document.documentElement.getAttribute("style") || "")).toBe("");
});
