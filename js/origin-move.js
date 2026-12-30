/**
 * The move to the app's own domain: carry this browser's practice from the
 * old address (https://pillb.github.io) to the new one (https://arialto.com),
 * and nothing else. The plan is docs/55, "Carrying saved practice across".
 *
 * Why it is needed: localStorage belongs to an origin, so the same learner on
 * the new address starts with an empty record although the old one still
 * holds every take. A signed-in account brings the main profile back through
 * js/sync.js; nothing brings back an anonymous learner's practice, a second or
 * third profile, or the settings.
 *
 * How, and why not another way:
 * - A popup, not an iframe. Chrome, Firefox and Safari partition storage in a
 *   cross-site iframe: an old-address iframe inside the new site reads an
 *   empty partition. A popup is a top-level window and reads the old
 *   origin's own storage.
 * - postMessage, not a URL. The browser attests `event.origin`, and the old
 *   page posts to the new origin only (a constant, never a value from the URL
 *   or the opener), so a third site that opens the bridge receives nothing.
 * - Only practice-shaped data travels. The old origin is shared with every
 *   other GitHub Pages project of the account, so the receiver trusts nothing
 *   but the shape: an allow-list at every level, a size cap, a one-time nonce,
 *   the popup it opened as the only sender, and a merge (VTSync.mergeBag),
 *   never an overwrite.
 * - Sign-in, licence, billing and the staff session never travel. The
 *   exporter never reads them and the importer refuses a payload that names
 *   them. Once the new site has kept the practice, the bridge deletes them
 *   from the old origin; it does not delete them before, so opening the
 *   bridge by mistake signs nobody out.
 * - Recordings stay: they live in IndexedDB and run to megabytes each.
 *
 * The new address offers the move (`offer`, the #move-offer notice) only to a
 * browser that came from the old one (`?from=old`) or holds no practice yet,
 * and never again once it moved or the learner said not now.
 */
(function (global) {
  "use strict";

  const MSG = "vt-move";
  const ACK = "vt-move-ack";
  const VERSION = 1;
  /**
   * Largest payload accepted, in UTF-16 units of JSON text. A whole origin's
   * localStorage is about 5 M units in Chrome, shared with the other project
   * pages; 4 M is above anything real and below a payload meant to fill the
   * new origin.
   */
  const MAX_PAYLOAD_CHARS = 4000000;
  const MAX_PROFILES = 3;
  const MAX_PREF_CHARS = 4096;
  const NONCE_RE = /^[A-Za-z0-9_-]{22,64}$/;
  const PROFILE_ID_RE = /^(default|p_[A-Za-z0-9_-]{1,36})$/;
  /** The sections of one profile's sync bag (VTStorage.readSyncBag). */
  const BAG_KEYS = new Set(["v", "profileId", "savedAt", "progress", "weekPlan", "reviews", "holdLogs",
    "goals", "achievements", "days", "loop", "pitchChecks"]);
  const BAG_OBJECTS = ["progress", "achievements"];
  const BAG_OBJECT_OR_NULL = ["weekPlan", "goals", "days", "loop"];
  const BAG_LISTS = ["reviews", "holdLogs", "pitchChecks"];
  const TOP_KEYS = new Set(["v", "kind", "exportedAt", "activeId", "profiles", "bags", "prefs"]);
  /**
   * Settings worth keeping, each a learner's own choice and none an identity.
   * The analytics opt-out travels because losing it would start counting
   * somebody who said no; the browser id, the A/B arms and the consent answer
   * do not, so the new address asks again rather than assume.
   */
  const PREF_KEYS = new Set(["vt_settings_v1", "vt_lang", "vt_mic_sens", "vt_octave_shift", "vt_range_auto",
    "vt_reminders_v1", "vt_tour_v1", "vt_ui_tour_seen_v1", "vt_ui_tour_off_v1",
    "vt_tour_auto_v1", "vt_mic_primed_v1", "vt_analytics_optout_v1", "vt_sync_owner_v1"]);
  /** What the old origin stops holding once the move is kept: bearer credentials and what they unlock. */
  const CREDENTIAL_KEYS = ["vt_account_session_v1", "vt_license_v1", "vt_license_held_v1", "vt_account_plan_v1", "vt_billing_v1"];
  const LS_MOVED = "vt_moved_v1";
  const LS_OFFER_OFF = "vt_move_offer_off_v1";
  /** Production addresses; a test page sets window.VT_MOVE_CONFIG before this file to use its own. */
  const DEFAULTS = Object.freeze({
    oldOrigin: "https://pillb.github.io",
    newOrigin: "https://arialto.com",
    bridgeUrl: "https://pillb.github.io/vocal-singing-training/move.html"
  });

  function cfg() {
    return { ...DEFAULTS, ...(global.VT_MOVE_CONFIG || {}) };
  }

  function obj(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  }

  function lsGet(key) {
    try {
      return global.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function lsSet(key, value) {
    try {
      global.localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------- old origin

  /**
   * Delete the sign-in, licence and billing from this (old) origin. The staff session is not here: it lives in
   * sessionStorage, which belongs to the tab that signed in and ends with it, so this popup cannot reach it.
   */
  function scrubCredentials() {
    CREDENTIAL_KEYS.forEach((k) => {
      try {
        global.localStorage.removeItem(k);
      } catch {
        /* storage off: nothing stored */
      }
    });
  }

  /** The allow-listed settings this browser holds, as their stored text. */
  function readPrefs() {
    const prefs = {};
    PREF_KEYS.forEach((k) => {
      const v = lsGet(k);
      if (typeof v === "string" && v.length <= MAX_PREF_CHARS) prefs[k] = v;
    });
    return prefs;
  }

  /**
   * Everything that moves, as JSON text: every profile's sync bag, the
   * profiles' names, and the allow-listed settings. Read through VTStorage,
   * which never reads a credential key.
   * @returns {string} Payload.
   */
  function buildPayload() {
    const S = global.VTStorage;
    const { activeId, list } = S.getProfiles();
    const profiles = list.slice(0, MAX_PROFILES).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt }));
    const bags = {};
    profiles.forEach((p) => {
      bags[p.id] = S.readSyncBag(p.id);
    });
    return JSON.stringify({ v: VERSION, kind: MSG, exportedAt: new Date().toISOString(), activeId, profiles, bags, prefs: readPrefs() });
  }

  /** The nonce the new origin put in this popup's fragment, or null. */
  function nonceFromHash(hash) {
    const m = /(?:^#|&)n=([^&]+)/.exec(String(hash || ""));
    return m && NONCE_RE.test(m[1]) ? m[1] : null;
  }

  /** The new site says it kept the practice: delete the credentials here, remember the move, and close. */
  function onAck(event, nonce, target) {
    const d = obj(event.data);
    if (event.origin !== target || !d || d.type !== ACK || d.nonce !== nonce) return;
    scrubCredentials();
    lsSet(LS_MOVED, JSON.stringify({ at: new Date().toISOString(), to: target }));
    try {
      global.close();
    } catch {
      /* a window the script did not open stays */
    }
  }

  /**
   * Run the bridge on the old origin. When the new site opened this window,
   * send it the payload, to the new origin only.
   * @returns {{mode: "popup"|"visit"|"no_nonce", sent?: boolean}} What it did.
   */
  function serveBridge() {
    const target = cfg().newOrigin;
    const opener = global.opener;
    if (!opener) return { mode: "visit" };
    const nonce = nonceFromHash(global.location.hash);
    if (!nonce || !target) return { mode: "no_nonce" };
    global.addEventListener("message", (event) => onAck(event, nonce, target));
    opener.postMessage({ type: MSG, v: VERSION, nonce, payload: buildPayload() }, target);
    return { mode: "popup", sent: true };
  }

  // ---------------------------------------------------------------- new origin

  function refuse(reason) {
    return { ok: false, reason };
  }

  function checkProfiles(profiles) {
    if (!Array.isArray(profiles) || profiles.length < 1 || profiles.length > MAX_PROFILES) return "bad_profiles";
    const ids = new Set();
    for (const p of profiles) {
      const e = obj(p);
      if (!e || typeof e.id !== "string" || !PROFILE_ID_RE.test(e.id) || ids.has(e.id)) return "bad_profiles";
      if (typeof e.name !== "string" || e.name.length > 64) return "bad_profiles";
      ids.add(e.id);
    }
    return ids.has("default") ? null : "bad_profiles";
  }

  /** One bag's sections, each of the kind VTStorage keeps, or why not. */
  function checkBag(bag) {
    const b = obj(bag);
    if (!b) return "bad_bag";
    if (Object.keys(b).some((k) => !BAG_KEYS.has(k))) return "unexpected_key";
    if (BAG_OBJECTS.some((k) => k in b && !obj(b[k]))) return "bad_bag";
    if (BAG_OBJECT_OR_NULL.some((k) => k in b && b[k] !== null && !obj(b[k]))) return "bad_bag";
    if (BAG_LISTS.some((k) => k in b && !Array.isArray(b[k]))) return "bad_bag";
    return null;
  }

  function checkBags(bags, profiles) {
    const b = obj(bags);
    if (!b) return "bad_bag";
    const ids = new Set(profiles.map((p) => p.id));
    for (const [id, bag] of Object.entries(b)) {
      if (!ids.has(id)) return "unexpected_key";
      const why = checkBag(bag);
      if (why) return why;
    }
    return null;
  }

  function checkPrefs(prefs) {
    const p = obj(prefs);
    if (!p) return "bad_prefs";
    for (const [k, v] of Object.entries(p)) {
      if (!PREF_KEYS.has(k)) return "unexpected_key";
      if (typeof v !== "string" || v.length > MAX_PREF_CHARS) return "bad_prefs";
    }
    return null;
  }

  /**
   * Read a payload that arrived from the old origin, or say why not.
   * @param {unknown} text What the message carried.
   * @returns {{ok: true, data: object}|{ok: false, reason: string}} Result.
   */
  function parsePayload(text) {
    if (typeof text !== "string") return refuse("not_text");
    if (text.length > MAX_PAYLOAD_CHARS) return refuse("too_large");
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return refuse("not_json");
    }
    if (!obj(data) || data.v !== VERSION || data.kind !== MSG) return refuse("bad_version");
    if (Object.keys(data).some((k) => !TOP_KEYS.has(k))) return refuse("unexpected_key");
    const why = checkProfiles(data.profiles) || checkBags(data.bags, data.profiles) || checkPrefs(data.prefs);
    return why ? refuse(why) : { ok: true, data };
  }

  /** A nonce: 128 random bits, base64url. */
  function makeNonce() {
    const bytes = new Uint8Array(16);
    global.crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /** Whether a message is the answer this request waits for: right origin, right window, right nonce. */
  function isAnswer(event, popup, nonce) {
    if (event.origin !== cfg().oldOrigin || event.source !== popup) return false;
    const d = obj(event.data);
    return !!d && d.type === MSG && d.nonce === nonce;
  }

  /**
   * Ask the old origin for this browser's practice: open the bridge in a popup
   * (from a tap, or the popup is blocked) and wait for its one answer.
   * Messages that are not that answer are ignored, not treated as failures,
   * so a stray message cannot cancel a real move. The bridge is told the move
   * worked only after `apply` kept it, so it never deletes anything for a move
   * that failed.
   * @param {{timeoutMs?: number, apply?: function(object): object}} [opts] Options.
   * @returns {Promise<{ok: boolean, reason?: string}>} What `apply` returned, or why nothing was kept.
   */
  function request(opts = {}) {
    const { bridgeUrl, oldOrigin } = cfg();
    const nonce = makeNonce();
    const popup = bridgeUrl ? global.open(`${bridgeUrl}#n=${nonce}`, "vt-move", "popup,width=480,height=640") : null;
    if (!popup) return Promise.resolve(refuse(bridgeUrl ? "popup_blocked" : "unconfigured"));
    return new Promise((resolve) => {
      const done = (result) => {
        global.removeEventListener("message", onMessage);
        clearTimeout(timer);
        clearInterval(watch);
        resolve(result);
      };
      const onMessage = (event) => {
        if (!isAnswer(event, popup, nonce)) return;
        const parsed = parsePayload(event.data.payload);
        const kept = parsed.ok ? (opts.apply || applyImport)(parsed.data) : parsed;
        if (kept.ok) popup.postMessage({ type: ACK, nonce }, oldOrigin);
        done(kept);
      };
      const timer = setTimeout(() => done(refuse("timeout")), opts.timeoutMs || 30000);
      // Closed before it answered: the learner closed it, or a Cross-Origin-Opener-Policy severed it
      // (the new site sends same-origin-allow-popups, qa/build-cloudflare-site.mjs). Say so now, not in 30 s.
      const watch = setInterval(() => {
        if (popup.closed) done(refuse("popup_closed"));
      }, 250);
      global.addEventListener("message", onMessage);
    });
  }

  /** Add the incoming profiles this browser does not have, up to the cap; the names it already has stay. */
  function adoptProfiles(profiles) {
    const S = global.VTStorage;
    S.getProfiles(); // makes sure the record exists
    const bag = JSON.parse(lsGet("vt_profiles_v1") || "null") || { activeId: "default", profiles: {} };
    const skipped = [];
    profiles.forEach((p) => {
      if (bag.profiles[p.id]) return;
      if (Object.keys(bag.profiles).length >= MAX_PROFILES) {
        skipped.push(p.id);
        return;
      }
      const name = S.cleanProfileName(p.name) || p.id;
      bag.profiles[p.id] = { id: p.id, name, createdAt: String(p.createdAt || new Date().toISOString()) };
    });
    return { skipped, saved: lsSet("vt_profiles_v1", JSON.stringify(bag)) };
  }

  /**
   * The old origin's settings. A browser with no practice here yet is new to this address, and what it holds are
   * the defaults the app wrote on its first visit (the microphone's sensitivity among them), so the learner's
   * settings from the old address replace them. One that already practised here keeps its own and takes only the
   * settings it has none of.
   */
  function adoptPrefs(prefs, fresh) {
    Object.entries(prefs).forEach(([k, v]) => {
      if (fresh || lsGet(k) === null) lsSet(k, v);
    });
  }

  function takesIn(bag) {
    return Object.values((bag && bag.progress) || {}).reduce((n, r) => n + ((r && r.history) || []).length, 0);
  }

  /**
   * Keep a checked payload: union each profile's practice with what this
   * browser already holds (VTSync.mergeBag, which reads both sides through its
   * own shapes), never replace it. The write tells the sync, so a signed-in
   * learner's account gets the practice too.
   *
   * Kept means stored: when this browser's storage is full or off, a write is held in page memory only (QA-47) and
   * would be gone on the next load. Then nothing is reported as kept, so no acknowledgement goes back and the old
   * address keeps its sign-in; its practice was never touched, so the learner can free space and try again.
   * @param {object} data What parsePayload() returned as `data`.
   * @returns {{ok: true, profiles: string[], skipped: string[], takes: number}|{ok: false, reason: string}} Summary.
   */
  function applyImport(data) {
    const S = global.VTStorage;
    const merge = global.VTSync && global.VTSync.mergeBag;
    // Without the merge, keeping would overwrite this browser's own practice: keep nothing instead
    if (typeof merge !== "function") return refuse("unavailable");
    const fresh = !hasPractice();
    const { skipped, saved } = adoptProfiles(data.profiles);
    if (!saved) return refuse("not_saved");
    const kept = [];
    let takes = 0;
    let stored = true;
    Object.entries(data.bags).forEach(([id, incoming]) => {
      if (skipped.includes(id)) return;
      const merged = merge(S.readSyncBag(id), incoming);
      stored = S.writeSyncBag(merged, id, { notify: true }).saved !== false && stored;
      takes += takesIn(merged);
      kept.push(id);
    });
    if (!stored) return refuse("not_saved");
    adoptPrefs(data.prefs, fresh);
    lsSet(LS_MOVED, JSON.stringify({ at: new Date().toISOString(), from: cfg().oldOrigin }));
    global.dispatchEvent(new CustomEvent("vt:move-imported", { detail: { profiles: kept } }));
    return { ok: true, profiles: kept, skipped, takes };
  }

  // ---------------------------------------------------------------- the offer, on the new origin

  const doc = () => global.document;
  const byId = (id) => doc().getElementById(id);
  const tr = (key, vars) => (global.VTI18n ? global.VTI18n.t(key, vars) : key);

  function hasPractice() {
    const S = global.VTStorage;
    return S.getProfiles().list.some((p) => takesIn(S.readSyncBag(p.id)) > 0);
  }

  function cameFromOld() {
    return new URLSearchParams(global.location.search).get("from") === "old";
  }

  /** Offer the move here: on the new origin only, once, to a browser that came from the old one or has no practice. */
  function shouldOffer() {
    if (global.location.origin !== cfg().newOrigin || !global.VTStorage) return false;
    if (lsGet(LS_MOVED) !== null || lsGet(LS_OFFER_OFF) !== null) return false;
    return cameFromOld() || !hasPractice();
  }

  /** What the learner can do about each failure; the rest (a payload that is not practice) is one message. */
  const FAIL_KEYS = { popup_blocked: "move.fail.blocked", popup_closed: "move.fail.none", timeout: "move.fail.none", not_saved: "move.fail.full" };
  /** The result of a kept move, read once after the reload that shows it (sessionStorage: this tab only). */
  const SS_DONE = "vt_move_done_v1";

  function ssGet(key) {
    try {
      return global.sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function ssSet(key, value) {
    try {
      global.sessionStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  function say(key, vars) {
    const out = byId("move-offer-status");
    if (!out) return;
    out.textContent = tr(key, vars);
    out.hidden = false;
  }

  async function bring() {
    const btn = byId("btn-move-bring");
    if (btn) btn.disabled = true;
    say("move.waiting");
    const result = await request();
    if (btn) btn.disabled = false;
    if (result.ok) {
      // The open views and the settings already applied (the microphone's sensitivity) were read before the
      // import; a reload reads them all from what was just stored, and shows the result after it.
      if (ssSet(SS_DONE, JSON.stringify({ takes: result.takes, profiles: result.profiles.length }))) {
        global.location.reload();
        return result;
      }
      showDone({ takes: result.takes, profiles: result.profiles.length });
      return result;
    }
    say(FAIL_KEYS[result.reason] || "move.fail.bad");
    return result;
  }

  function showDone(counts) {
    const box = byId("move-offer");
    if (box) box.hidden = false;
    say("move.done", counts);
    byId("btn-move-bring")?.setAttribute("hidden", "");
    byId("btn-move-later")?.setAttribute("hidden", "");
  }

  /** After the reload a kept move asked for: its result, once. */
  function doneAfterReload() {
    const raw = ssGet(SS_DONE);
    if (raw === null) return false;
    try {
      global.sessionStorage.removeItem(SS_DONE);
    } catch {
      /* read once is enough */
    }
    let counts = null;
    try {
      counts = JSON.parse(raw);
    } catch {
      return false;
    }
    if (!counts || !Number.isFinite(counts.takes) || !Number.isFinite(counts.profiles)) return false;
    showDone({ takes: counts.takes, profiles: counts.profiles });
    return true;
  }

  function later() {
    lsSet(LS_OFFER_OFF, String(Date.now()));
    const box = byId("move-offer");
    if (box) box.hidden = true;
  }

  function offer() {
    const box = byId("move-offer");
    if (!box || !shouldOffer()) return false;
    // Nothing says this browser was at the old address (the forwarder does): one line and its buttons, no claim
    box.classList.toggle("is-guess", !cameFromOld());
    box.hidden = false;
    return true;
  }

  function bind() {
    byId("btn-move-bring")?.addEventListener("click", bring);
    byId("btn-move-later")?.addEventListener("click", later);
    if (!doneAfterReload()) offer();
  }

  if (doc() && byId) {
    if (doc().readyState === "loading") doc().addEventListener("DOMContentLoaded", bind, { once: true });
    else bind();
  }

  global.VTMove = Object.freeze({
    MAX_PAYLOAD_CHARS,
    config: cfg,
    buildPayload,
    scrubCredentials,
    serveBridge,
    parsePayload,
    request,
    applyImport,
    shouldOffer,
    bring
  });
})(typeof window !== "undefined" ? window : globalThis);
