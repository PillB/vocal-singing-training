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
 *   open(button)     the check's dialog, now or once the runtime has run;
 *                    a later tap, or a failed fetch, cancels a waiting one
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

  let waiting = 0;
  let waitingFor = null;

  function toast(text, opts) {
    if (typeof global.VTToast === "function") global.VTToast(text, opts);
  }

  const loadingText = () => L("Cargando el chequeo…", "Loading the check…");

  /** The "Cargando" line taken back once the check has opened: it would sit over the dialog for 8 s. */
  function loaded() {
    const box = document.getElementById("toast");
    if (box && box.textContent === loadingText() && global.VTToast && typeof global.VTToast.hide === "function") global.VTToast.hide();
  }

  /** Why the check did not open: a deploy since the page was opened, or no dialog came. */
  function failed(err) {
    const skew = err && err.code === "skew";
    toast(skew ? L("La app se actualizó. Recarga la página para hacer el chequeo.", "The app has been updated. Reload the page to take the check.") : L("No se pudo cargar el chequeo. Revisa tu conexión y vuelve a intentarlo.", "The check could not load. Check your connection and try again."), { kept: true });
    return false;
  }

  function settle(btn) {
    if (btn) btn.removeAttribute("aria-busy");
    waitingFor = null;
  }

  /**
   * Open the check from a button: at once when the dialog has run; else ask
   * for the runtime, mark the button busy, and open once it has run, unless
   * another tap came since. A failed fetch, or a runtime without the dialog,
   * says so and opens nothing.
   * @param {Element} [btn] The button tapped; focus goes back to it.
   * @returns {boolean|Promise<boolean>} Whether it opened (a promise while the runtime is on its way).
   */
  function open(btn) {
    const UI = global.VTPitchCheckUI;
    if (UI) return UI.open(btn);
    const R = global.VTRuntime;
    if (!R || typeof R.load !== "function") return false;
    if (waitingFor && waitingFor !== btn) settle(waitingFor);
    const token = ++waiting;
    waitingFor = btn || null;
    if (btn) btn.setAttribute("aria-busy", "true");
    const slow = setTimeout(() => token === waiting && toast(loadingText(), { durationMs: 8000 }), 300);
    return R.load().then(
      () => {
        clearTimeout(slow);
        if (token !== waiting) return false;
        settle(btn);
        const UI = global.VTPitchCheckUI;
        if (!UI) return failed(null);
        loaded();
        return UI.open(btn);
      },
      (err) => {
        clearTimeout(slow);
        if (token !== waiting) return false;
        settle(btn);
        return failed(err);
      }
    );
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
