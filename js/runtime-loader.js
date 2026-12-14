/**
 * The exercise runtime: the practice modes, their scenes and the pitch
 * visualizer (the "practice" bundle of qa/bundles.json, about half the app's
 * JavaScript). The home, the plan, the history and every dialog but the
 * voice-type finder's (which ships in it: js/voice-entry.js opens it) run
 * without it, so the first load does not wait for it: it is fetched once the app is
 * ready (js/boot-ready.js asks), and at once when an exercise is opened before
 * then (js/app.js forceOpenExercise waits for it, so Start is never shown
 * before the runtime that answers it has run).
 *
 * index.html names the runtime's address inside <template id="vt-lazy-practice">,
 * which the parser never runs, so the address carries its ?v= like every
 * other script (qa/build-bundles.mjs writes it, qa/asset-versions.mjs checks it).
 *
 * The report dialog (js/reports.js, the "reports" bundle) is fetched the same
 * way, by its own loader, window.VTReportsBundle (js/report-entry.js asks).
 *
 * window.VTRuntime, and window.VTReportsBundle alike:
 *   ready()    true once the runtime has run (or a page loaded its files itself)
 *   load()     a promise that settles when it has run; a failed fetch rejects
 *              and the next call tries again; a runtime of another build than
 *              the page (a deploy since the page was opened) rejects with
 *              code "skew", and every call after it, since only a reload
 *              brings the page of its build
 *   prefetch() load() when the browser is idle, unless the visitor asked to
 *              save data (navigator.connection.saveData): then only on open
 *   settled()  a promise that settles once no request is on its way
 */
(function (global) {
  "use strict";
  var doc = global.document;

  /** Whether the visitor asked the browser to save data: then nothing is fetched before it is needed. */
  function savingData() {
    try {
      return !!(global.navigator.connection && global.navigator.connection.saveData);
    } catch (e) {
      return false;
    }
  }

  /**
   * One lazy bundle of qa/bundles.json: `name` its name, named in the page's
   * <template id="vt-lazy-<name>">; `mark` the global its last member defines,
   * so that it has run; `what` how its errors name it.
   */
  function lazyBundle(name, mark, what) {
    var pending = null;
    var skew = null;
    // A load has started: a prefetch still waiting for an idle moment is moot then
    var asked = false;
    var TEMPLATE_ID = "vt-lazy-" + name;

    /** Whether the bundle has run: it defines its mark, the last of its members. */
    function ready() {
      return !!global[mark];
    }

    /**
     * Whether the bundle that came is of another build than the page that ran
     * (qa/build-bundles.mjs stamps both): it ran none of its members.
     */
    function skewed() {
      var b = global.VTBuild;
      return !!b && !!b[name] && b[name] !== b.core;
    }

    /** The bundle's address, from the page's template; null on a page that has none. */
    function address() {
      var tpl = doc.getElementById(TEMPLATE_ID);
      var tag = tpl && tpl.content ? tpl.content.querySelector("script[src]") : null;
      return tag ? tag.getAttribute("src") : null;
    }

    function fetchRuntime(src) {
      return new Promise(function (resolve, reject) {
        var s = doc.createElement("script");
        var fail = function (why) {
          pending = null;
          if (s.parentNode) s.parentNode.removeChild(s);
          reject(new Error(why));
        };
        s.src = src;
        s.onload = function () {
          if (ready()) return resolve();
          if (!skewed()) return fail("the " + what + " ran without defining " + mark + ": " + src);
          skew = new Error("the " + what + " is of build " + global.VTBuild[name] + ", the page of build " + global.VTBuild.core + ": reload the page");
          skew.code = "skew";
          pending = null;
          reject(skew);
        };
        s.onerror = function () {
          fail("the " + what + " did not load: " + src);
        };
        (doc.head || doc.documentElement).appendChild(s);
      });
    }

    function load() {
      if (ready()) return Promise.resolve();
      if (skew) return Promise.reject(skew);
      if (pending) return pending;
      var src = address();
      if (!src) return Promise.reject(new Error("this page names no " + what + " (#" + TEMPLATE_ID + ")"));
      asked = true;
      pending = fetchRuntime(src);
      return pending;
    }

    function prefetch() {
      if (ready() || pending || skew || savingData()) return;
      var go = function () {
        // An open asked first: it brought the bundle, or failed and said so, and the
        // next open asks again. A request started now, on the line that just failed,
        // would be the one that next open joins, and fails with.
        if (asked) return;
        load().catch(function () {
          /* fetched again when it is opened, which says so if it fails */
        });
      };
      if (typeof global.requestIdleCallback === "function") global.requestIdleCallback(go, { timeout: 1000 });
      else setTimeout(go, 200);
    }

    /** A promise that settles once no request for the bundle is on its way (at once when none is). */
    function settled() {
      var none = function () {};
      return pending ? pending.then(none, none) : Promise.resolve();
    }

    return Object.freeze({ ready: ready, load: load, prefetch: prefetch, settled: settled });
  }

  global.VTRuntime = lazyBundle("practice", "VTPracticeModes", "exercise runtime");
  // The report dialog (js/reports.js), opened by few visits: js/report-entry.js asks for it
  global.VTReportsBundle = lazyBundle("reports", "VTReports", "report dialog");
})(window);
