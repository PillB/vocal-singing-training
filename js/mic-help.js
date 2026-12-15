/**
 * Where a refused microphone is allowed again, for the browser in hand.
 *
 * Each browser keeps the control somewhere else, and the microphone notice
 * (js/app.js showMicBlocked) used to send everyone to "the padlock in the
 * address bar". Chrome 117 replaced that padlock with a button showing two
 * sliders, labelled "View site information" (Chrome 117 release notes), and
 * Safari on an iPhone has no padlock in its address field at all: its site
 * settings are behind the Page Menu button. So the words name the control by
 * where it is and what it is called, never by an icon's shape, which is what
 * changes from one version to the next (gap 17).
 *
 * family() reads the user agent; js/i18n.js holds the words, one key a family:
 * mic.unblock.<family>. Families whose exact labels are not verified on a
 * device (Samsung Internet, Firefox on Android, installed apps) get the
 * general Android or installed-app words rather than a guess at a label.
 * tests/node/mic-unblock.test.mjs reads real user agents of each browser.
 */
(function (global) {
  "use strict";

  /** Chrome's major version (Chrome, or Chrome on iOS), 0 when the agent is not Chrome's. */
  function chromeMajor(ua) {
    const m = /\b(?:Chrome|CriOS)\/(\d+)/.exec(ua);
    return m ? Number(m[1]) : 0;
  }

  /** An iPhone, an iPod, or an iPad, including an iPad that asks for desktop sites (a Mac's agent, with touch). */
  function isIos(ua, touchPoints) {
    return /\b(?:iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && touchPoints > 1);
  }

  /** A browser inside another app (Facebook, Instagram, an Android WebView): it has no address bar of its own. */
  function isInApp(ua) {
    return /\bFBA[NV]\/|\bFB_IAB\b|\bInstagram\b|; wv\)/.test(ua);
  }

  /** The family of a browser on iOS, where every browser is WebKit but only Safari has Safari's menus. */
  function iosFamily(ua) {
    return /\b(?:CriOS|FxiOS|EdgiOS|OPiOS)\//.test(ua) ? "iosOther" : "safariIos";
  }

  /** The family of a browser that is not on iOS and not inside another app. */
  function otherFamily(ua) {
    if (/\bFirefox\//.test(ua)) return /\bAndroid\b/.test(ua) ? "android" : "firefox";
    if (/\bEdgA?\//.test(ua)) return /\bAndroid\b/.test(ua) ? "android" : "edge";
    if (/\bSamsungBrowser\//.test(ua) || /\bOPR\//.test(ua)) return /\bAndroid\b/.test(ua) ? "android" : "generic";
    if (chromeMajor(ua)) return /\bAndroid\b/.test(ua) ? "chromeAndroid" : "chrome";
    if (/\bMacintosh\b/.test(ua) && /\bVersion\/[\d.]+.*\bSafari\//.test(ua)) return "safariMac";
    return /\bAndroid\b/.test(ua) ? "android" : "generic";
  }

  /**
   * Which words a browser gets.
   * @param {string} ua the user agent
   * @param {number} [touchPoints] navigator.maxTouchPoints (tells an iPad from a Mac)
   * @param {boolean} [installed] the page runs as an installed app (no address bar)
   * @returns {string} a key under mic.unblock.*
   */
  function family(ua, touchPoints = 0, installed = false) {
    const agent = String(ua || "");
    if (isInApp(agent)) return "inApp";
    if (installed) return isIos(agent, touchPoints) ? "iosApp" : "installed";
    if (isIos(agent, touchPoints)) return iosFamily(agent);
    return otherFamily(agent);
  }

  /** This page, as an installed app opened from the Home Screen or the app list (no address bar to point at). */
  function runsInstalled() {
    try {
      if (global.navigator && global.navigator.standalone === true) return true;
      return !!global.matchMedia && global.matchMedia("(display-mode: standalone)").matches;
    } catch {
      return false;
    }
  }

  /** The family of the browser this page runs in. */
  function current() {
    const nav = global.navigator || {};
    return family(nav.userAgent || "", nav.maxTouchPoints || 0, runsInstalled());
  }

  global.VTMicHelp = Object.freeze({ family, current, runsInstalled });
})(typeof window !== "undefined" ? window : globalThis);
