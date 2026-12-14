/**
 * The pitch check's door, in the page's first load: Historial's card line,
 * and every button that opens the check (data-pitch-check-open).
 *
 * The check's dialog (js/pitch-check-ui.js) runs in the exercise runtime
 * (qa/bundles.json "practice"), fetched once the app is ready (js/runtime-loader.js).
 * The first load carries only this file and the record (js/pitch-check.js):
 * the card's line is the record's to write, and a tap that comes before the
 * runtime asks for it and opens the check once it has run (docs/74 section 7;
 * docs/71 for the budget it keeps).
 *
 * window.VTPitchCheckEntry:
 *   paint()          Historial's line: the last result, or what the check is for
 *   changeWords(ch)  the change between the last two checks, in a few words
 *   open(button)     the check's dialog, now or once the runtime has run
 *                    (the app's one wait: js/app.js whenRuntime)
 */
(function (global) {
  "use strict";
  const PC = global.VTPitchCheck;
  if (!PC || typeof document === "undefined") return;

  function isEs() {
    if (global.VTI18n && global.VTI18n.lang) return global.VTI18n.lang === "es";
    return (document.documentElement.lang || "es").startsWith("es");
  }
  function L(es, en) {
    return isEs() ? es : en;
  }
  function fmt(n) {
    const s = Number(n).toFixed(0);
    return isEs() ? s.replace(".", ",") : s;
  }

  /** The change between the last two checks, in a few words, or "". */
  function changeWords(ch) {
    if (!ch) return "";
    if (ch.change === "better") return L("↑ mejoró más que el margen de medida", "↑ better by more than the measurement margin");
    if (ch.change === "worse") return L("↓ empeoró más que el margen de medida", "↓ worse by more than the measurement margin");
    return L("→ sin cambio medible", "→ no measurable change");
  }

  /** Historial's card: the last result, or what the check is for. */
  function paint() {
    const line = document.getElementById("pc-entry-line");
    if (!line) return;
    const o = PC.outcome();
    if (!o.latest) {
      line.textContent = L("3 minutos sin ayuda en pantalla: mide cómo afinas hoy para compararlo dentro de unas semanas.", "3 minutes with no help on screen: measures how you sing in tune today, to compare in a few weeks.");
      return;
    }
    const s = o.latest.summary;
    const head = L(`Último: ${fmt(s.meanAbs)}¢ de error medio, ${s.pctWithin} % de notas a menos de 50¢`, `Last: ${fmt(s.meanAbs)}¢ mean error, ${s.pctWithin}% of notes within 50¢`);
    const ch = changeWords(o.change);
    line.textContent = ch ? `${head} · ${ch}.` : `${head}.`;
  }

  /** What the wait says (js/i18n.js), told by the app's one wait for the runtime (js/app.js whenRuntime). */
  const WAIT = { loading: "toast.checkLoading", failed: "toast.checkFailed", updated: "toast.checkUpdated" };

  /** The dialog, or why it did not open: a runtime that came without it (a member that failed to load). */
  function show(btn) {
    const UI = global.VTPitchCheckUI;
    if (UI) return UI.open(btn);
    if (typeof global.VTToast === "function" && typeof global.t === "function") global.VTToast(global.t(WAIT.failed), { kept: true });
    return false;
  }

  /**
   * Open the check from a button: at once when the runtime has run, else once
   * it comes, through the app's one wait (js/app.js whenRuntime: the last
   * open asked for wins, going to another page cancels it, the wait and a
   * failed or stale fetch are told). The button is marked busy meanwhile.
   * @param {Element} [btn] The button tapped; focus goes back to it.
   * @returns {boolean|Promise<boolean>} Whether it opened (a promise through the app).
   */
  function open(btn) {
    const app = global.VTApp;
    if (!app || typeof app.whenRuntime !== "function") return show(btn);
    if (btn) btn.setAttribute("aria-busy", "true");
    const idle = (opened) => {
      if (btn) btn.removeAttribute("aria-busy");
      return opened === true;
    };
    return app.whenRuntime(() => show(btn), WAIT).then(idle, idle);
  }

  function bind() {
    paint();
    // The interface language changed: the card speaks the new one
    new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    // Any button that opens it, those drawn later too (the score card's)
    document.addEventListener("click", (e) => {
      const b = e.target && e.target.closest ? e.target.closest("[data-pitch-check-open]") : null;
      if (b) open(b);
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();

  global.VTPitchCheckEntry = { paint, changeWords, open };
})(window);
