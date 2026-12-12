/**
 * Why a Start or a Stop did not take: the state a take's buttons and its
 * start-up depend on, in one line for a failure message. Four tests failed
 * on 2026-12-11 with only "live: false" or "practiceLive: true" (PRs #91,
 * #93, #94, #99), each passing on other heads and on re-run, and none could
 * say whether a Start was still on its way (practiceStarting), waiting on
 * the piano's AudioContext.resume() (RESUME_WAIT_MS, js/piano.js), held by a
 * rest card, or never pressed at all.
 *
 *   .catch(async (e) => { throw new Error(`${e.message}\n${await takeState(page)}`); })
 */

/** The fields, read in the page. Pure over `w` so a node test can feed it a fake window. */
function readTakeState(w) {
  const s = w.VTApp?.getState?.() || {};
  const ctx = w.VTPiano?.ctx;
  const now = w.performance?.now?.() ?? 0;
  // The piano's pending resume, counted only when it belongs to the context in use now
  const waitLeft = () => {
    const wait = w.VTPiano?._resumeWait;
    return wait && wait.ctx === ctx ? Math.round(wait.until - now) : null;
  };
  const btn = (id) => {
    const el = w.document?.getElementById?.(id);
    if (!el) return "none";
    return `${el.hidden ? "hidden" : "shown"}${el.disabled ? ",disabled" : ""}`;
  };
  return {
    exercise: s.exercise?.id || null,
    practiceLive: !!s.practiceLive,
    practiceStarting: !!s.practiceStarting,
    practiceGen: s.practiceGen ?? null,
    restStop: !!s.restStop,
    pianoCtx: ctx ? ctx.state : "none",
    resumeWaitMsLeft: waitLeft(),
    pageHidden: !!w.document?.hidden,
    start: btn("btn-practice-start"),
    stop: btn("btn-practice-stop"),
    pageMs: Math.round(now)
  };
}

/** The take's state as a line, or why it could not be read. */
async function takeState(page) {
  try {
    const st = await page.evaluate(`(${readTakeState.toString()})(window)`);
    return `take state: ${JSON.stringify(st)}`;
  } catch (e) {
    return `take state: unreadable (${String(e?.message || e).split("\n")[0]})`;
  }
}

module.exports = { readTakeState, takeState };
