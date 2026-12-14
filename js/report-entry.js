/**
 * The report dialog's way in (js/reports.js is the dialog behind it).
 *
 * Few visits open the dialog, and its 8 KB of gzip were the first load's,
 * which runs on a slow line at about 7 ms a KB (docs/71, "The budget"). So it
 * ships as a bundle of its own (the "reports" bundle of qa/bundles.json, named
 * in <template id="vt-lazy-reports">), fetched by js/runtime-loader.js
 * (VTReportsBundle): after the exercise runtime once the app is ready, unless
 * the visitor asked to save data, and at once when a [data-vt-report] control
 * is pressed before then.
 *
 * Until it has run, a press here waits for it (js/app.js whenRuntime: the
 * page says so after 300 ms, the last open asked for wins, a failure and a
 * bundle of another build are told) and then presses the control again,
 * which js/reports.js has bound by then, so the dialog opens as it would have:
 * with the control's kind, area and language. After it has run, a press
 * still drops an exercise or the finder waiting for the runtime
 * (VTApp.cancelPendingOpen), which would otherwise open over the form.
 *
 * The footer's control is styled by css/styles.css from the first paint, as
 * js/reports.js styles it on the pages that load it whole.
 */
(function (global) {
  "use strict";

  const doc = global.document;

  /** What the page says while the dialog is on its way, and when it cannot come (js/i18n.js). */
  const WAIT = { loading: "toast.reportLoading", failed: "toast.reportFailed", updated: "toast.reportUpdated" };

  function bundle() {
    return global.VTReportsBundle;
  }

  function onPress(e) {
    const node = e.target.closest && e.target.closest("[data-vt-report]");
    if (!node) return;
    const app = global.VTApp;
    // Once the dialog has run, the control's own listener (js/reports.js wire)
    // opens it; it is still the last open asked for, so an exercise or the
    // finder still waiting for the runtime is dropped, not opened over it later
    if (global.VTReports) return app?.cancelPendingOpen?.();
    if (!bundle() || !app?.whenRuntime) return;
    e.preventDefault();
    app.whenRuntime(() => node.isConnected && node.click(), WAIT, bundle());
  }

  /**
   * Fetch the dialog when the browser is idle, after the exercise runtime: an
   * exercise opened now waits for the runtime, so the dialog never shares the
   * line with it. A visitor saving data gets it only on a press (prefetch).
   */
  function prefetch() {
    const B = bundle();
    if (!B || global.VTReports) return;
    const R = global.VTRuntime;
    const later = typeof global.requestIdleCallback === "function" ? (f) => global.requestIdleCallback(f, { timeout: 2000 }) : (f) => setTimeout(f, 400);
    later(() => (R ? R.settled() : Promise.resolve()).then(() => B.prefetch()));
  }

  doc.addEventListener("click", onPress);

  global.VTReportEntry = { prefetch, WAIT };
})(window);
