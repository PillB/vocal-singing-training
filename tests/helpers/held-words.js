/**
 * A class lesson's step words, held back to land on a chosen moment (docs/issues/nightly-flakes-2026-12.md
 * section 25).
 *
 * A step change empties the cue line (js/modes/class-kit.js goStage) and the mode writes the step's words on its
 * next paint, up to some 100 ms later; its phases rewrite them while the step runs. A press sent in that gap meets
 * the words landing between press and release. These hooks make that order certain: after a step change the
 * mode's words wait until the next press on Next (whose pointerdown lands them), or until `holdMs` passes
 * (null: only a press). Every press on Next is recorded: how far Next moved as the held words landed, the words,
 * and whether the release was still on Next.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} panel the lesson panel's selector, e.g. "#mode-hud"
 * @param {{ holdMs?: number|null }} [opts]
 */
async function holdStepWords(page, panel, { holdMs = null } = {}) {
  await page.evaluate(([sel, ms]) => {
    const cue = document.querySelector(`${sel} [data-cls-cue]`);
    const nextOf = () => document.querySelector(`${sel} [data-cls-next]`);
    const text = Object.getOwnPropertyDescriptor(Node.prototype, "textContent");
    const hold = { on: false, words: null, timer: 0, ms };
    const release = () => {
      clearTimeout(hold.timer);
      hold.on = false;
      if (hold.words != null) text.set.call(cue, hold.words);
      hold.words = null;
    };
    Object.defineProperty(cue, "textContent", {
      configurable: true,
      get: () => text.get.call(cue),
      set: (v) => {
        if (v !== "") {
          if (hold.on) hold.words = v;
          else text.set.call(cue, v);
          return;
        }
        // The kit's empty line at a step change: hold what the mode writes next
        text.set.call(cue, "");
        hold.on = true;
        clearTimeout(hold.timer);
        if (hold.ms != null) hold.timer = setTimeout(release, hold.ms);
      }
    });
    // Box of Next in the page (not the window), so a scroll of the page is not a move
    const at = () => { const r = nextOf().getBoundingClientRect(); return { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY) }; };
    window.__heldWords = {
      held: () => hold.words != null,
      setHoldMs: (v) => { hold.ms = v; },
      press: null
    };
    addEventListener("pointerdown", (e) => {
      if (!e.target.closest(`${sel} [data-cls-next]`)) return;
      const before = at();
      const words = hold.words;
      release();
      const after = at();
      window.__heldWords.press = { words, movedX: after.x - before.x, movedY: after.y - before.y, upOnNext: null };
    }, true);
    addEventListener("pointerup", (e) => {
      const p = window.__heldWords.press;
      if (p && p.upOnNext === null) p.upOnNext = !!e.target.closest(`${sel} [data-cls-next]`);
    }, true);
  }, [panel, holdMs]);
  return {
    /** Wait until the mode has written the opened step's words and they are held. */
    wordsHeld: (timeout = 5000) => page.waitForFunction(() => window.__heldWords.held(), null, { timeout }),
    /** Change how long words are held from the next step change on (null: until a press on Next). */
    setHoldMs: (ms) => page.evaluate((v) => window.__heldWords.setHoldMs(v), ms),
    /** The last press on Next, as recorded at its pointerdown and pointerup. */
    lastPress: () => page.evaluate(() => window.__heldWords.press)
  };
}

module.exports = { holdStepWords };
