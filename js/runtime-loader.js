/**
 * The exercise runtime: the practice modes, their scenes and the pitch
 * visualizer (the "practice" bundle of qa/bundles.json, about half the app's
 * JavaScript). The home, the plan, the history and every dialog run without
 * it, so the first load does not wait for it: it is fetched once the app is
 * ready (js/boot-ready.js asks), and at once when an exercise is opened before
 * then (js/app.js forceOpenExercise waits for it, so Start is never shown
 * before the runtime that answers it has run).
 *
 * index.html names the runtime's address inside <template id="vt-lazy-practice">,
 * which the parser never runs, so the address carries its ?v= like every
 * other script (qa/build-bundles.mjs writes it, qa/asset-versions.mjs checks it).
 *
 * window.VTRuntime:
 *   ready()    true once the runtime has run (or a page loaded its files itself)
 *   load()     a promise that settles when it has run; a failed fetch rejects
 *              and the next call tries again; a runtime of another build than
 *              the page (a deploy since the page was opened) rejects with
 *              code "skew", and every call after it, since only a reload
 *              brings the page of its build
 *   prefetch() load() when the browser is idle, unless the visitor asked to
 *              save data (navigator.connection.saveData): then only on open
 */
(function (global) {
  "use strict";
  var doc = global.document;
  var pending = null;
  var skew = null;
  var TEMPLATE_ID = "vt-lazy-practice";

  /** Whether the runtime has run: it defines VTPracticeModes, the last of its members. */
  function ready() {
    return !!global.VTPracticeModes;
  }

  /**
   * Whether the runtime that came is of another build than the page that ran
   * (qa/build-bundles.mjs stamps both): it ran none of its members.
   */
  function skewed() {
    var b = global.VTBuild;
    return !!b && !!b.practice && b.practice !== b.core;
  }

  /** The runtime's address, from the page's template; null on a page that has none. */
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
        if (!skewed()) return fail("the exercise runtime ran without defining VTPracticeModes: " + src);
        skew = new Error("the exercise runtime is of build " + global.VTBuild.practice + ", the page of build " + global.VTBuild.core + ": reload the page");
        skew.code = "skew";
        pending = null;
        reject(skew);
      };
      s.onerror = function () {
        fail("the exercise runtime did not load: " + src);
      };
      (doc.head || doc.documentElement).appendChild(s);
    });
  }

  function load() {
    if (ready()) return Promise.resolve();
    if (skew) return Promise.reject(skew);
    if (pending) return pending;
    var src = address();
    if (!src) return Promise.reject(new Error("this page names no exercise runtime (#" + TEMPLATE_ID + ")"));
    pending = fetchRuntime(src);
    return pending;
  }

  /** Whether the visitor asked the browser to save data: then nothing is fetched before it is needed. */
  function savingData() {
    try {
      return !!(global.navigator.connection && global.navigator.connection.saveData);
    } catch (e) {
      return false;
    }
  }

  function prefetch() {
    if (ready() || pending || skew || savingData()) return;
    var go = function () {
      load().catch(function () {
        /* fetched again when an exercise is opened, which says so if it fails */
      });
    };
    if (typeof global.requestIdleCallback === "function") global.requestIdleCallback(go, { timeout: 1000 });
    else setTimeout(go, 200);
  }

  global.VTRuntime = Object.freeze({ ready: ready, load: load, prefetch: prefetch });
})(window);
