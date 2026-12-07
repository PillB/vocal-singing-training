// Temporary CI probe (removed once the flakes are explained): records every way a page can
// scroll, with the caller's stack, so a run on the CI runner says who moved the page.
module.exports.scrollLog = () => {
  const log = (window.__scrollLog = []);
  const t0 = performance.now();
  const stack = () => (new Error().stack || "").split("\n").slice(3, 7).map((s) => s.trim().replace(/https?:\/\/[^/]+/, "")).join(" < ");
  const note = (kind, extra) => {
    if (log.length < 400) log.push({ t: Math.round(performance.now() - t0), kind, y: Math.round(scrollY), ...extra, at: stack() });
  };
  const wrap = (obj, name, describe) => {
    const orig = obj[name];
    if (typeof orig !== "function") return;
    obj[name] = function (...args) {
      note(name, { args: JSON.stringify(args).slice(0, 120), el: describe ? describe(this) : undefined });
      return orig.apply(this, args);
    };
  };
  const who = (el) => (el && (el.id || el.className || el.tagName)) ? String(el.id || el.className || el.tagName).slice(0, 40) : "?";
  wrap(window, "scrollTo");
  wrap(window, "scrollBy");
  wrap(window, "scroll");
  wrap(Element.prototype, "scrollIntoView", who);
  wrap(Element.prototype, "scrollTo", who);
  wrap(Element.prototype, "scrollBy", who);
  wrap(HTMLElement.prototype, "focus", who);
  addEventListener("scroll", () => note("event", {}), { passive: true, capture: true });
  for (const type of ["pointerdown", "mousedown", "mouseup", "click", "focusin", "keydown"]) {
    addEventListener(type, (e) => note(type, { el: who(e.target), x: e.clientX, cy: e.clientY }), { capture: true });
  }
};
