/**
 * Keep what the learner saved (gap 15).
 *
 * 1. Ask the browser to keep this site's storage (navigator.storage.persist())
 *    once there is something to keep: on the first save of a visit, a rated
 *    take or a kept recording, never on page load. By default a site's storage
 *    is "best effort": the browser may clear it under storage pressure, and
 *    Safari clears it after seven days of Safari use without a visit. Chrome
 *    answers on its own engagement signals, silently; Firefox asks the visitor
 *    in a prompt; web.dev's advice is to ask when the user has saved something
 *    they would not want to lose. One request per visit, none while the browser
 *    already keeps the storage or the visitor refused it, and none within a
 *    week of the last, so a Firefox visitor who closed the prompt is not asked
 *    on every visit.
 *
 * 2. Tell a Safari learner (iPhone, iPad or Mac) with saved practice and no
 *    account about the seven-day rule
 *    (WebKit, "Full Third-Party Cookie Blocking and More", 2020; "Updates to
 *    Storage Policy", 2023), and offer what keeps it: an account (history, days
 *    and plan; recordings stay on the device) or the Home Screen / Dock web
 *    app, which keeps its own storage and day count. "Not now" hides it for 30
 *    days. Other iOS browsers (Chrome, Firefox) and in-app browsers are left
 *    out: WebKit documents the rule for Safari only.
 *
 * Saves reach this file as the `vt:saved` event (js/storage.js).
 */
(function (global) {
  "use strict";

  const ASKED_KEY = "vt_persist_asked_v1";
  const LATER_KEY = "vt_keep_notice_later_v1";
  const DAY_MS = 864e5;
  const ASK_AGAIN_MS = 7 * DAY_MS;
  const LATER_MS = 30 * DAY_MS;

  let askedThisPage = false;
  let rendering = 0;

  const doc = () => global.document;
  const byId = (id) => doc().getElementById(id);

  function storageApi() {
    const s = global.navigator && global.navigator.storage;
    return s && typeof s.persist === "function" && typeof s.persisted === "function" ? s : null;
  }

  /** Never throws: a browser that blocks storage or permissions answers `fallback`. */
  async function settle(fn, fallback) {
    try {
      return await fn();
    } catch {
      return fallback;
    }
  }

  function readStamp(key) {
    try {
      const n = Number(global.localStorage.getItem(key));
      return Number.isFinite(n) ? n : 0;
    } catch {
      return 0;
    }
  }

  function writeStamp(key) {
    try {
      global.localStorage.setItem(key, String(Date.now()));
    } catch {
      /* storage blocked: nothing would be kept anyway */
    }
  }

  /** A stamp less than `ms` old. One from the future (a clock set wrong, then put right) counts as none, not as for ever. */
  function within(key, ms) {
    const age = Date.now() - readStamp(key);
    return age >= 0 && age < ms;
  }

  /** True when the browser already keeps this site's storage (persistent mode). */
  function isKept() {
    const s = storageApi();
    return s ? settle(() => s.persisted(), false) : Promise.resolve(false);
  }

  async function refusedBefore() {
    const p = global.navigator && global.navigator.permissions;
    if (!p || typeof p.query !== "function") return false;
    const status = await settle(() => p.query({ name: "persistent-storage" }), null);
    return !!status && status.state === "denied";
  }

  /**
   * The request itself, on the first save of the visit.
   * @returns {Promise<string>} what happened, for tests and the console
   */
  async function askToKeep() {
    if (askedThisPage) return "asked";
    askedThisPage = true;
    const s = storageApi();
    if (!s) return "unsupported";
    if (await isKept()) return "kept";
    if (within(ASKED_KEY, ASK_AGAIN_MS)) return "recent";
    if (await refusedBefore()) return "refused";
    writeStamp(ASKED_KEY);
    const granted = await settle(() => s.persist(), false);
    return granted ? "granted" : "not-granted";
  }

  /** "ios" or "mac" for Safari in its own window, null for every other browser and for the Home Screen app. */
  function safariPlatform() {
    const help = global.VTMicHelp;
    const fam = help && typeof help.current === "function" ? help.current() : "";
    if (fam === "safariIos") return "ios";
    if (fam === "safariMac") return "mac";
    return null;
  }

  function signedIn() {
    const acc = global.VTAccount;
    return !!(acc && typeof acc.getState === "function" && acc.getState().signedIn);
  }

  function accountsOn() {
    const acc = global.VTAccount;
    return !!(acc && typeof acc.isConfigured === "function" && acc.isConfigured());
  }

  /** A take in the history, or a kept recording (js/storage.js answers; this file reads no take). */
  function hasSaved() {
    const st = global.VTStorage;
    return st && typeof st.hasSavedPractice === "function" ? settle(() => st.hasSavedPractice(), false) : Promise.resolve(false);
  }

  /**
   * Whether the notice is for this learner now: Safari, not signed in, not snoozed, something saved. Storage the
   * browser keeps (persisted() true) does not hide it: WebKit documents persistent mode against eviction under
   * storage pressure ("Updates to Storage Policy", 2023), not against the seven-day rule, so a kept Safari tab is
   * warned too. Safari grants it mostly to Home Screen apps, which get no notice anyway.
   */
  async function noticeFor() {
    const platform = safariPlatform();
    if (!platform || signedIn() || within(LATER_KEY, LATER_MS)) return null;
    if (!(await hasSaved())) return null;
    return platform;
  }

  function showPlatform(box, platform) {
    box.querySelectorAll("[data-keep-on]").forEach((el) => {
      el.hidden = el.getAttribute("data-keep-on") !== platform;
    });
    const accounts = accountsOn();
    box.querySelectorAll("[data-keep-account]").forEach((el) => {
      el.hidden = !accounts;
    });
  }

  /** Draw or hide the notice. Checks are asynchronous; only the latest call writes. */
  async function render() {
    const box = byId("keep-progress");
    if (!box) return;
    const mine = ++rendering;
    const platform = await noticeFor();
    if (mine !== rendering) return;
    if (platform) showPlatform(box, platform);
    box.hidden = !platform;
  }

  function toggleSteps() {
    const btn = byId("btn-keep-home");
    const steps = byId("keep-progress-home");
    if (!btn || !steps) return;
    const open = btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", String(open));
    steps.hidden = !open;
  }

  function later() {
    writeStamp(LATER_KEY);
    const box = byId("keep-progress");
    if (!box) return;
    // Focus would be lost with the notice: hand it to the next thing on the page, the home view's start
    const hadFocus = box.contains(doc().activeElement);
    box.hidden = true;
    if (hadFocus) byId("start-title")?.focus({ preventScroll: true });
  }

  function openAccount() {
    const app = global.VTApp;
    if (app && typeof app.openAccount === "function") app.openAccount();
  }

  function bind() {
    byId("btn-keep-home")?.addEventListener("click", toggleSteps);
    byId("btn-keep-later")?.addEventListener("click", later);
    byId("btn-keep-account")?.addEventListener("click", openAccount);
    global.addEventListener("vt:saved", () => {
      askToKeep();
      render();
    });
    global.VTAccount?.onChange?.(() => render());
    render();
  }

  if (doc()) {
    if (doc().readyState === "loading") doc().addEventListener("DOMContentLoaded", bind, { once: true });
    else bind();
  }

  global.VTKeepProgress = Object.freeze({ askToKeep, render, safariPlatform });
})(typeof window !== "undefined" ? window : globalThis);
