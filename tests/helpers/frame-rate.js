/**
 * A page that draws `fps` frames a second: a busy phone, or a CI runner with
 * every core taken. Every requestAnimationFrame callback waits 1000 / fps ms
 * on a timer. The practice engine analyses one microphone frame per
 * animation frame (js/practice-engine.js, _loop), so this is its frame rate
 * too, and the frames it sends carry the real time between them (wallDtMs)
 * beside the 50 ms-capped dtMs. Call before goto().
 *
 *   await useFrameRate(page, 5);
 *   … open an exercise, Start …
 *   const seen = await frameRateSeen(page); // check it took
 */
async function useFrameRate(page, fps) {
  await page.addInitScript((ms) => {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), ms);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  }, 1000 / fps);
}

/**
 * The frames the running mode received over `sec` seconds: how many, and
 * the median of their wallDtMs. A spec asserts on it before it trusts a
 * low-frame-rate result (a throttle that did not take proves nothing).
 */
async function frameRateSeen(page, sec = 1) {
  return page.evaluate(async (s) => {
    const m = window.VTApp.getState().modeInstance;
    const own = Object.prototype.hasOwnProperty.call(m, "onFrame");
    const orig = m.onFrame;
    const gaps = [];
    m.onFrame = function (frame) {
      if (frame && Number.isFinite(frame.wallDtMs)) gaps.push(frame.wallDtMs);
      return orig.apply(this, arguments);
    };
    await new Promise((r) => setTimeout(r, s * 1000));
    if (own) m.onFrame = orig;
    else delete m.onFrame;
    gaps.sort((a, b) => a - b);
    return { frames: gaps.length, medianWallMs: gaps.length ? gaps[gaps.length >> 1] : null };
  }, sec);
}

module.exports = { useFrameRate, frameRateSeen };
