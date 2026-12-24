/**
 * Progress (localStorage) + recordings (IndexedDB)
 * Multi-profile: free = 1 slot; Pro = up to 3 (enforced in app via billing.can).
 */
(function (global) {
  "use strict";

  const LS = {
    progress: "vt_progress_v1",
    session: "vt_session_v1",
    weekPlan: "vt_week_plan_v1",
    settings: "vt_settings_v1",
    reviews: "vt_reviews_v1",
    holdLogs: "vt_hold_logs_v1",
    profiles: "vt_profiles_v1",
    goals: "vt_goals_v1",
    achievements: "vt_achievements_v1",
    // Daily loop: the local-day practice ledger (js/practice-days.js) and the
    // loop's own memory — surprises found, milestones marked (js/daily-loop.js).
    days: "vt_days_v1",
    loop: "vt_loop_v1",
    // The unaided pitch check's own records (js/pitch-check.js): the one
    // learning outcome, kept apart from the practice takes.
    pitchChecks: "vt_pitch_checks_v1",
    // "Descubre tu voz" (js/voice-finder.js): the last five provisional
    // results, kept on this device only, never synced.
    voiceType: "vt_voice_type_v1",
    // How long the microphone heard this profile's voice today and in the
    // current stretch (js/voice-use.js). Local only, never synced.
    voiceUse: "vt_voice_use_v1"
  };

  const MAX_PROFILES_FREE = 1;
  const MAX_PROFILES_PRO = 3;

  const DB_NAME = "vt_recordings_db";
  const DB_STORE = "recordings";
  const DB_VERSION = 1;

  /** "null" and "array" are kinds of their own: typeof says "object" for both. */
  function kindOf(value) {
    if (value === null) return "null";
    return Array.isArray(value) ? "array" : typeof value;
  }

  /**
   * A stored value, or `fallback` when it is missing, is not JSON, or is JSON of
   * another kind than the fallback: null, a number or an array where an object
   * belongs (an import, a sync write, another build's schema, an extension) is as
   * unusable as invalid JSON, and used to stop the app booting until the site's
   * data was cleared (QA-35). A null fallback stands for "an object or nothing".
   * The kind is checked, not the fields inside.
   */
  function read(key, fallback) {
    try {
      const raw = unsaved.has(key) ? unsaved.get(key) : localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return kindOf(value) === kindOf(fallback === null ? {} : fallback) ? value : fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * QA-47. localStorage can refuse a write: the site's quota is full (pillb.github.io is one origin for every
   * project page of the account, so 5 MB is shared), storage is switched off, an old Safari private window.
   * The throw used to escape ensureProfiles() on the first read and the app never booted. A refused value is
   * kept here for the life of the page and read before localStorage, so the page works; nothing survives a
   * reload, which the learner is told once (`vt:storage-unsaved`, js/app.js). Only what goes through this
   * file is held: modules that keep their own keys (days ledger, analytics) manage their own failure.
   */
  const unsaved = new Map();
  let unsavedAnnounced = false;

  function noteUnsaved() {
    try {
      global.document.documentElement.dataset.storage = "memory";
    } catch {
      /* no document */
    }
    if (unsavedAnnounced) return;
    unsavedAnnounced = true;
    try {
      global.dispatchEvent(new CustomEvent("vt:storage-unsaved"));
    } catch {
      /* no events */
    }
  }

  /**
   * Something the learner would not want to lose was just stored: js/keep-progress.js asks the browser to keep
   * the site's storage on the first one of a visit (navigator.storage.persist()), never on load.
   */
  function noteSaved(kind) {
    try {
      global.dispatchEvent(new CustomEvent("vt:saved", { detail: { kind } }));
    } catch {
      /* no events */
    }
  }

  /** @returns {boolean} Whether the value reached localStorage (false: it is held in page memory only). */
  function write(key, value) {
    const raw = JSON.stringify(value);
    try {
      localStorage.setItem(key, raw);
      unsaved.delete(key);
      return true;
    } catch {
      unsaved.set(key, raw);
      noteUnsaved();
      return false;
    }
  }

  function remove(key) {
    unsaved.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      /* storage is off: there is nothing stored to remove */
    }
  }

  function defaultProfiles() {
    return {
      activeId: "default",
      profiles: {
        default: { id: "default", name: "Default", createdAt: new Date().toISOString() }
      }
    };
  }

  function ensureProfiles() {
    let bag = read(LS.profiles, null);
    if (!bag || !bag.profiles || !bag.profiles.default) {
      bag = defaultProfiles();
      // One-time: legacy data already on unscoped keys = default profile
      write(LS.profiles, bag);
    }
    if (!bag.profiles[bag.activeId]) bag.activeId = "default";
    return bag;
  }

  /**
   * Scoped key: default uses legacy keys (backward compatible).
   * @param {string} base Unscoped key.
   * @param {string} [profileId] Whose key; the active profile when omitted.
   */
  function scopedKey(base, profileId) {
    const id = profileId || ensureProfiles().activeId || "default";
    if (id === "default") return base;
    return `vt_prof_${id}_${base}`;
  }

  // Told whenever something a sync carries is written (js/sync.js listens), so
  // no caller has to remember to ask for a sync after saving. writeSyncBag
  // writes what a sync brought back and deliberately does not tell them.
  const syncedListeners = new Set();

  function tellSynced(id) {
    syncedListeners.forEach((fn) => {
      try {
        fn(id);
      } catch (err) {
        console.warn(err);
      }
    });
  }

  function writeSynced(base, value) {
    const id = ensureProfiles().activeId || "default";
    write(scopedKey(base, id), value);
    tellSynced(id);
  }

  function defaultWeekPlan() {
    return {
      weekNumber: 1,
      element: null,
      status: "idle", // idle | active | review
      startedAt: null,
      checkIns: [],
      reviews: [],
      completedElements: []
    };
  }

  /** The local calendar day of a moment, as the day ledger names it; null for a time that is not one. */
  function takeDayOf(when) {
    const d = new Date(when);
    if (!Number.isFinite(d.getTime())) return null;
    return (
      global.VTDays?.dayKey?.(d) ||
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
    );
  }

  /** Who gave each rating, as a take keeps it: string ids to the sources js/value-pulse.js knows, nothing else. */
  const RATED_BY = ["self", "tap", "mode", "game", "picture"];
  function ratedByOf(by) {
    const out = {};
    Object.keys(by).forEach((id) => {
      if (RATED_BY.includes(by[id])) out[id] = by[id];
    });
    return out;
  }

  /**
   * One take as Storage.saveExerciseResult() keeps it: a new one, or `prev`
   * rated again, which keeps its id, its time and its day.
   */
  function takeEntry(prev, result, now) {
    const entry = {
      id: prev ? prev.id : crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      at: prev ? prev.at : now,
      day: prev ? prev.day || takeDayOf(prev.at) : takeDayOf(now),
      metrics: result.metrics || {},
      score: result.score ?? null,
      notes: result.notes || "",
      durationSec: result.durationSec || 0
    };
    if (prev) entry.updatedAt = now;
    if (result.auto) entry.auto = true;
    keepPitch(entry, result.pitchNotes, prev);
    // A rated take says who gave each 1–5 rating (js/app.js takeRatedBy): the
    // learner, a one-tap answer or one of the microphone's estimators. A
    // slider left at the form's 3 is not listed; a take without the field was
    // saved before it was kept, and the coach does not rank it.
    if (result.ratedBy && typeof result.ratedBy === "object") entry.ratedBy = ratedByOf(result.ratedBy);
    return Object.assign(entry, ratingFields(result, entry.score));
  }

  /** History keeps the notes of this many of an exercise's newest takes (about 1 KB each). */
  const PITCH_TAKES = 10;

  /**
   * A pitch take's notes as sung, kept with the take: n notes in all, the
   * first 64 of them as [target MIDI, raw cents | null, flags]
   * (js/pitch-check.js packNotes, unpackNotes), or null when none.
   */
  function pitchOf(rows) {
    if (!Array.isArray(rows) || !rows.length) return null;
    return { v: 1, n: rows.length, notes: rows.slice(0, 64) };
  }

  /** A pitch take keeps its notes as sung; an edit of the take keeps the ones it had. */
  function keepPitch(entry, rows, prev) {
    const pitch = pitchOf(rows) || (prev && prev.pitch);
    if (pitch) entry.pitch = pitch;
  }

  /**
   * What a synced bag writes, in this order: its field, its key and, for a
   * list, how many entries it keeps (an object field has no limit).
   */
  const SYNC_FIELDS = [
    ["progress", LS.progress],
    ["weekPlan", LS.weekPlan],
    ["reviews", LS.reviews, 40],
    ["holdLogs", LS.holdLogs, 100],
    ["goals", LS.goals],
    ["achievements", LS.achievements],
    ["days", LS.days],
    ["loop", LS.loop],
    ["pitchChecks", LS.pitchChecks, 24]
  ];

  /** A bag field as it is written: a list cut to `max`, an object as it is, anything else undefined (not written). */
  function syncValue(v, max) {
    if (max) return Array.isArray(v) ? v.slice(0, max) : undefined;
    return v && typeof v === "object" ? v : undefined;
  }

  /**
   * What a rated take keeps about its rating besides who gave each value
   * (gap 6): the one-tap answer, scored as a row of its own, and `rated` for a
   * take the learner rated with nothing scored ("—"), which is not an
   * automatic credit, the other take with no score (sync's day rebuild reads it).
   */
  function ratingFields(result, score) {
    const out = {};
    if (!result.auto && score === null && result.rated) out.rated = true;
    if (ONE_TAP.includes(result.feel)) out.feel = result.feel;
    return out;
  }

  /** The one-tap answers a take can keep. */
  const ONE_TAP = ["easy", "ok", "hard"];

  const Storage = {
    MAX_PROFILES_FREE,
    MAX_PROFILES_PRO,

    /** Whether the browser has refused a save, so some of this page's data lives only until it is closed. */
    isUnsaved() {
      return unsaved.size > 0;
    },

    getProfiles() {
      const bag = ensureProfiles();
      return {
        activeId: bag.activeId,
        list: Object.values(bag.profiles).sort((a, b) =>
          a.id === "default" ? -1 : b.id === "default" ? 1 : (a.createdAt || "").localeCompare(b.createdAt || "")
        )
      };
    },

    getActiveProfileId() {
      return ensureProfiles().activeId || "default";
    },

    getActiveProfile() {
      const bag = ensureProfiles();
      return bag.profiles[bag.activeId] || bag.profiles.default;
    },

    /**
     * @param {string} id
     * @returns {{ ok: boolean, reason?: string }}
     */
    setActiveProfile(id) {
      const bag = ensureProfiles();
      if (!bag.profiles[id]) return { ok: false, reason: "missing" };
      bag.activeId = id;
      write(LS.profiles, bag);
      return { ok: true };
    },

    /**
     * Create profile. The caller says how many slots the plan allows; left
     * unsaid it is the free allowance, not the Pro one.
     *
     * This default used to be `MAX_PROFILES_PRO`, so a caller that forgot to
     * ask what the plan allows handed a free browser the Pro allowance. Only
     * one call site ever existed and it did ask, so nothing gave anything away
     * — but a gate whose default is open is how an accidental giveaway happens,
     * and the fix costs a word. (The limit that actually holds is the worker's
     * `MAX_PROFILES`, which is 3 for everybody: this one is a product
     * convention in a browser the reader owns, not a boundary.)
     * @param {string} name
     * @param {{ maxSlots?: number }} opts
     */
    createProfile(name, opts = {}) {
      const bag = ensureProfiles();
      const max = opts.maxSlots != null ? opts.maxSlots : MAX_PROFILES_FREE;
      const count = Object.keys(bag.profiles).length;
      if (count >= max) return { ok: false, reason: "limit", count, max };
      // A blank name is refused rather than replaced: the fallback used to be
      // the English word "Profile", on the Spanish site too.
      const label = Storage.cleanProfileName(name);
      if (!label) return { ok: false, reason: "blank" };
      const id =
        "p_" +
        (crypto.randomUUID
          ? crypto.randomUUID().slice(0, 8)
          : String(Date.now()).slice(-8));
      bag.profiles[id] = { id, name: label, createdAt: new Date().toISOString() };
      bag.activeId = id;
      write(LS.profiles, bag);
      // Empty scoped stores start empty (read fallbacks)
      return { ok: true, id, profile: bag.profiles[id] };
    },

    /**
     * Rename a profile. A name that is blank once cleaned keeps the old one:
     * it used to be stored as "", which the picker then showed as a second
     * "Principal".
     */
    renameProfile(id, name) {
      const bag = ensureProfiles();
      if (!bag.profiles[id]) return { ok: false, reason: "missing" };
      const label = Storage.cleanProfileName(name);
      if (!label) return { ok: false, reason: "blank", profile: bag.profiles[id] };
      bag.profiles[id].name = label;
      write(LS.profiles, bag);
      return { ok: true, profile: bag.profiles[id] };
    },

    /** Cannot delete default. */
    deleteProfile(id) {
      if (id === "default") return { ok: false, reason: "default" };
      const bag = ensureProfiles();
      if (!bag.profiles[id]) return { ok: false, reason: "missing" };
      delete bag.profiles[id];
      if (bag.activeId === id) bag.activeId = "default";
      write(LS.profiles, bag);
      try {
        remove(`vt_prof_${id}_${LS.progress}`);
        remove(`vt_prof_${id}_${LS.holdLogs}`);
        remove(`vt_prof_${id}_${LS.weekPlan}`);
        remove(`vt_prof_${id}_${LS.reviews}`);
        remove(`vt_prof_${id}_${LS.goals}`);
        remove(`vt_prof_${id}_${LS.achievements}`);
        remove(`vt_prof_${id}_${LS.days}`);
        remove(`vt_prof_${id}_${LS.loop}`);
        remove(`vt_prof_${id}_${LS.pitchChecks}`);
        remove(`vt_prof_${id}_${LS.voiceType}`);
        remove(`vt_prof_${id}_${LS.voiceUse}`);
      } catch {
        /* ignore */
      }
      return { ok: true };
    },

    /**
     * A profile name as it is kept: trimmed, at most 32 characters, and never
     * cut through the middle of one (an emoji is two UTF-16 units, and a flag
     * or a family emoji is several code points). "" when nothing is left.
     * @param {unknown} name What was typed.
     * @returns {string} The name to store, or "".
     */
    cleanProfileName(name) {
      const text = String(name ?? "").trim();
      const chars = Array.from(text);
      if (chars.length <= 32) return text;
      // Cut between whole characters as a person sees them (a flag or a family
      // emoji is several code points) when the browser can say where they end.
      if (typeof Intl !== "undefined" && Intl.Segmenter) {
        let out = "";
        let count = 0;
        for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
          const n = Array.from(part.segment).length;
          if (count + n > 32) break;
          out += part.segment;
          count += n;
        }
        return out.trim();
      }
      return chars.slice(0, 32).join("").trim();
    },

    /**
     * Forget one profile's practice on this browser and keep the profile:
     * the practice keys deleteProfile() removes, for any profile, the main one
     * included (its keys are the unscoped ones). Writes nothing a sync would
     * hear about. Voice-type results stay: they are device-only and never
     * synced, so a sync handover that clears practice to put it aside could
     * not put them back (docs/66 §8); deleteProfile() still removes them.
     * @param {string} [profileId] Whose record; the active profile when omitted.
     * @returns {{ ok: boolean }} Result.
     */
    clearProfileData(profileId) {
      const id = profileId || this.getActiveProfileId();
      try {
        [LS.progress, LS.holdLogs, LS.weekPlan, LS.reviews, LS.goals, LS.achievements, LS.days, LS.loop, LS.pitchChecks].forEach(
          (base) => localStorage.removeItem(scopedKey(base, id))
        );
      } catch {
        return { ok: false };
      }
      return { ok: true };
    },

    getProgress() {
      return read(scopedKey(LS.progress), {});
    },
    /**
     * Save one take.
     *
     * `replaceId` updates an entry in place instead of adding one: practice that
     * was recorded automatically (a guided step, a finished timer) and is then
     * rated with Save is the same take, not a second one. The day it happened
     * never moves; `updatedAt` lets a sync pick the newer copy of one id.
     *
     * `auto: true` marks a take that was recorded without a rating. It has no
     * score, so it must not overwrite the last real score.
     *
     * `day` is the local calendar day the take happened on, written once when
     * it is inserted and kept when it is rated again. Working it out again from
     * `at` whenever it is read put a take rated after midnight on the next day,
     * and moved practice to another day for anyone who changed time zone.
     */
    saveExerciseResult(exerciseId, result) {
      const all = this.getProgress();
      if (!all[exerciseId]) {
        all[exerciseId] = { completedCount: 0, history: [], lastScore: null, lastAt: null };
      }
      const row = all[exerciseId];
      const now = new Date().toISOString();
      const i = result.replaceId ? row.history.findIndex((h) => h && h.id === result.replaceId) : -1;
      const prev = i >= 0 ? row.history[i] : null;
      const entry = takeEntry(prev, result, now);
      if (prev) row.history[i] = entry;
      else {
        row.history.unshift(entry);
        row.completedCount += 1;
      }
      row.history = row.history.slice(0, 50);
      // Older takes keep their score and minutes; their notes go, so a profile stays small to sync
      row.history.slice(PITCH_TAKES).forEach((h) => {
        if (h && h.pitch) delete h.pitch;
      });
      if (entry.score != null) row.lastScore = entry.score;
      // A take re-rated to "not scored" is not the last score any more
      else if (prev && row.lastScore === prev.score) row.lastScore = row.history.find((h) => h && h.score != null)?.score ?? null;
      if (!row.lastAt || entry.at > row.lastAt) row.lastAt = entry.at;
      writeSynced(LS.progress, all);
      noteSaved("take");
      return entry;
    },
    getSession() {
      return read(LS.session, null);
    },
    setSession(session) {
      if (!session) remove(LS.session);
      else write(LS.session, session);
    },
    getWeekPlan() {
      return read(scopedKey(LS.weekPlan), defaultWeekPlan());
    },
    /**
     * `updatedAt` is when the plan last changed: between two copies at the same
     * point of the plan, a sync keeps the one changed last (js/sync.js).
     */
    setWeekPlan(plan) {
      writeSynced(LS.weekPlan, { ...(plan || {}), updatedAt: new Date().toISOString() });
    },
    getSettings() {
      return read(LS.settings, { lastTab: "vocal", maleRange: true });
    },
    setSettings(s) {
      write(LS.settings, s);
    },
    getReviews() {
      return read(scopedKey(LS.reviews), []);
    },
    saveReview(review) {
      const all = this.getReviews();
      all.unshift(review);
      writeSynced(LS.reviews, all.slice(0, 40));
    },
    getHoldLogs() {
      return read(scopedKey(LS.holdLogs), []);
    },
    addHoldLog(seconds) {
      const all = this.getHoldLogs();
      all.unshift({ at: new Date().toISOString(), seconds });
      writeSynced(LS.holdLogs, all.slice(0, 100));
      return all;
    },

    getGoals() {
      return read(scopedKey(LS.goals), {
        weeklySessionsTarget: 3,
        weekKey: null
      });
    },
    /**
     * Goals are one value with nothing to union, so a sync keeps the one chosen
     * last; `updatedAt` is when it was chosen. The default above has none, so
     * it never wins over a goal somebody actually set.
     */
    setGoals(g) {
      writeSynced(LS.goals, { ...(g || {}), updatedAt: new Date().toISOString() });
    },

    /** Local-day practice ledger; shape owned by js/practice-days.js. */
    getDays() {
      return read(scopedKey(LS.days), null);
    },
    setDays(bag) {
      writeSynced(LS.days, bag);
    },

    /** The pitch check's records, newest first; shape owned by js/pitch-check.js. */
    getPitchChecks() {
      const list = read(scopedKey(LS.pitchChecks), []);
      return Array.isArray(list) ? list : [];
    },
    setPitchChecks(list) {
      writeSynced(LS.pitchChecks, Array.isArray(list) ? list : []);
    },

    /** Daily-loop memory; shape owned by js/daily-loop.js. */
    getLoop() {
      return read(scopedKey(LS.loop), null);
    },
    setLoop(bag) {
      writeSynced(LS.loop, bag);
    },

    /**
     * The voice finder's results, newest first; shape owned by
     * js/voice-type.js (sanitize, pushHistory). Local only: a voice estimate
     * is not practice a sync should carry to another device.
     */
    getVoiceType() {
      return read(scopedKey(LS.voiceType), []);
    },
    setVoiceType(list) {
      write(scopedKey(LS.voiceType), Array.isArray(list) ? list.slice(0, 5) : []);
    },

    /** Voiced time today and in the current stretch; shape owned by js/voice-use.js (sanitize). Local only. */
    getVoiceUse(profileId) {
      return read(scopedKey(LS.voiceUse, profileId), null);
    },
    /** @param {string} [profileId] Whose bag; the active profile when omitted (a bag is written under the profile it was read for). */
    setVoiceUse(bag, profileId) {
      write(scopedKey(LS.voiceUse, profileId), bag && typeof bag === "object" ? bag : null);
    },

    getAchievementFlags() {
      return read(scopedKey(LS.achievements), {});
    },
    setAchievementFlags(f) {
      writeSynced(LS.achievements, f || {});
    },

    /**
     * Subscribe to writes of anything a sync carries.
     * @param {function(string): void} fn Called with the profile id written to.
     * @returns {function} Unsubscribe.
     */
    onSyncedChange(fn) {
      syncedListeners.add(fn);
      return () => syncedListeners.delete(fn);
    },

    /**
     * Everything about one profile that is worth carrying to another device,
     * as one plain object.
     *
     * A sync names its profile rather than following the active one, because
     * the learner can switch profile while a sync is waiting on the network.
     *
     * Goals and the week plan are left out until somebody sets them: the
     * default is not a choice, and must not travel as one.
     *
     * Recordings are deliberately left out: they live in IndexedDB, run to
     * megabytes each, and belong to a storage tier this sync is not.
     *
     * @param {string} [profileId] Whose bag; the active profile when omitted.
     * @returns {object} Sync bag for that profile.
     */
    readSyncBag(profileId) {
      const id = profileId || this.getActiveProfileId();
      const key = (base) => scopedKey(base, id);
      return {
        v: 1,
        profileId: id,
        progress: read(key(LS.progress), {}),
        weekPlan: read(key(LS.weekPlan), null),
        reviews: read(key(LS.reviews), []),
        holdLogs: read(key(LS.holdLogs), []),
        goals: read(key(LS.goals), null),
        achievements: read(key(LS.achievements), {}),
        days: read(key(LS.days), null),
        loop: read(key(LS.loop), null),
        pitchChecks: read(key(LS.pitchChecks), [])
      };
    },

    /**
     * Write a sync bag back over one profile.
     *
     * Each section is written only when the bag actually carries it, so a bag
     * from an older build cannot blank out a section it never knew about.
     *
     * A sync writes back what it read and must not hear about it again; an
     * import from the old address (js/origin-move.js) is new practice here and
     * asks, with `notify`, to be sent to the account like any other change.
     *
     * @param {object} bag Sync bag, as produced by readSyncBag.
     * @param {string} [profileId] Whose bag; the active profile when omitted.
     * @param {{notify?: boolean}} [opts] Whether a sync should hear about it.
     * @returns {{ ok: boolean, saved?: boolean }} Result; `saved` is false when any section is held in page memory
     *   only (storage full or off, QA-47), so it will not survive a reload.
     */
    writeSyncBag(bag, profileId, opts = {}) {
      if (!bag || typeof bag !== "object") return { ok: false };
      const id = profileId || this.getActiveProfileId();
      let saved = true;
      SYNC_FIELDS.forEach(([field, base, max]) => {
        const v = syncValue(bag[field], max);
        if (v !== undefined) saved = write(scopedKey(base, id), v) && saved;
      });
      if (opts.notify === true) tellSynced(id);
      return { ok: true, saved };
    },

    openDb() {
      return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            const store = db.createObjectStore(DB_STORE, { keyPath: "id" });
            store.createIndex("exerciseId", "exerciseId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    },

    /**
     * Keep a take. Recordings live in one IndexedDB store for the whole browser,
     * so each carries the profile it was made in: "Cada perfil guarda su propio
     * historial" has to hold for the audio too.
     */
    async saveRecording({ exerciseId, blob, label, meta }) {
      const db = await this.openDb();
      const id = crypto.randomUUID ? crypto.randomUUID() : `rec_${Date.now()}`;
      const buffer = await blob.arrayBuffer();
      const record = {
        id,
        exerciseId,
        profileId: this.getActiveProfileId(),
        label: label || "Practice take",
        mimeType: blob.type || "audio/webm",
        createdAt: new Date().toISOString(),
        size: blob.size,
        meta: meta || {},
        data: buffer
      };
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(record);
        tx.oncomplete = () => {
          noteSaved("recording");
          resolve({ id, createdAt: record.createdAt, size: record.size, exerciseId, label: record.label, profileId: record.profileId });
        };
        tx.onerror = () => reject(tx.error);
      });
    },

    /**
     * Whether the active profile has anything saved: a take in its history, or a kept recording. Read by
     * js/keep-progress.js (Safari's 7-day notice is for a learner with something to lose), which so never
     * reads a take itself.
     * @returns {Promise<boolean>}
     */
    async hasSavedPractice() {
      const rows = Object.values(this.getProgress() || {});
      if (rows.some((r) => r && Array.isArray(r.history) && r.history.length)) return true;
      return (await this.listRecordings()).length > 0;
    },

    /**
     * The active profile's takes, newest first. A take saved before recordings
     * knew about profiles has no profileId and belongs to the main one, where it
     * was made. With site data blocked the database never opens: there is
     * nothing to list, and Historial still has its record to show.
     */
    async listRecordings(exerciseId = null) {
      let db;
      try {
        db = await this.openDb();
      } catch {
        return [];
      }
      const active = this.getActiveProfileId();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const store = tx.objectStore(DB_STORE);
        const req = store.getAll();
        req.onsuccess = () => {
          let rows = (req.result || []).filter((r) => shown(r, active));
          rows = rows
            .map((r) => ({
              id: r.id,
              exerciseId: r.exerciseId,
              label: r.label,
              mimeType: r.mimeType,
              createdAt: r.createdAt,
              size: r.size,
              meta: r.meta
            }))
            .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
          if (exerciseId) rows = rows.filter((r) => r.exerciseId === exerciseId);
          resolve(rows);
        };
        req.onerror = () => reject(req.error);
      });
    },

    /** One take's audio, or null for an id that is not the active profile's. */
    async getRecordingBlob(id) {
      const db = await this.openDb();
      const active = this.getActiveProfileId();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(id);
        req.onsuccess = () => {
          const r = req.result;
          if (!shown(r, active)) return resolve(null);
          resolve(new Blob([r.data], { type: r.mimeType || "audio/webm" }));
        };
        req.onerror = () => reject(req.error);
      });
    },

    /**
     * Delete one take. An id from another profile is left where it is.
     * @returns {Promise<boolean>} Whether a take was deleted.
     */
    async deleteRecording(id) {
      const db = await this.openDb();
      const active = this.getActiveProfileId();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(DB_STORE, "readwrite");
        const store = tx.objectStore(DB_STORE);
        let removed = false;
        const req = store.get(id);
        req.onsuccess = () => {
          if (shown(req.result, active)) {
            store.delete(id);
            removed = true;
          }
        };
        tx.oncomplete = () => resolve(removed);
        tx.onerror = () => reject(tx.error);
      });
    },

    /**
     * Set this browser's recorded takes aside for an account, with the rest of
     * its practice (js/sync.js putAside): they stay here, unlisted and
     * unplayable, until restoreRecordings() gives them back. Only takes made
     * in [from, to) when those are given (ms); takes already aside stay with
     * whoever they are aside for.
     * @param {string} owner The account they are set aside for.
     * @param {{from?: number, to?: number}} [range] When they were made.
     * @returns {Promise<number>} How many were set aside.
     */
    setRecordingsAside(owner, range = {}) {
      return changeRecordings((r) => {
        const at = Date.parse(r.createdAt) || 0;
        if (r.asideFor || (range.from && at < range.from) || (range.to && at >= range.to)) return null;
        return { ...r, asideFor: owner };
      });
    },

    /**
     * Give back the takes set aside for an account.
     * @param {string} owner The account signed in.
     * @returns {Promise<number>} How many came back.
     */
    restoreRecordings(owner) {
      return changeRecordings((r) => {
        if (r.asideFor !== owner) return null;
        const back = { ...r };
        delete back.asideFor;
        return back;
      });
    }
  };

  /** The profile a stored take belongs to: the main one when it predates profiles. */
  function recordingProfile(record) {
    return (record && record.profileId) || "default";
  }

  /** Whether a stored take is the active profile's to list, play and delete: not one set aside. */
  function shown(record, active) {
    return !!record && recordingProfile(record) === active && !record.asideFor;
  }

  /**
   * Rewrite every stored take `change` returns a new copy of, in one
   * transaction. With site data blocked there is nothing stored to change.
   * @param {(record: object) => object|null} change The new copy, or null to leave it.
   * @returns {Promise<number>} How many were rewritten.
   */
  async function changeRecordings(change) {
    let db;
    try {
      db = await Storage.openDb();
    } catch {
      return 0;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      let changed = 0;
      const req = tx.objectStore(DB_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const next = change(cursor.value);
        if (next) {
          cursor.update(next);
          changed += 1;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(changed);
      tx.onerror = () => reject(tx.error);
    });
  }

  global.VTStorage = Storage;
})(window);
