/**
 * Voice use: how long the microphone has heard this learner's voice, and a
 * suggestion to rest after a long stretch of it.
 *
 * Why it exists. The app rewards practice (streaks, sets, "5 more minutes"),
 * and before this nothing in it noticed how much voice a learner had used.
 * Voice science measures that as the time dose: the seconds the vocal folds
 * actually vibrate (Titze, Švec & Popolo 2003, J Speech Lang Hear Res 46:919;
 * the dosimeter counts voiced time, not time on the clock). In singers, large
 * doses went with worse next-day effort ratings, and two heavy days a day
 * apart left them raised (Carroll et al. 2006, Otolaryngol Head Neck Surg
 * 135:595, seven singers); that study cites an estimated limit of about 17
 * minutes of continuous phonation. Real voice use comes in short bursts with
 * short gaps (Titze, Hunter & Švec 2007, JASA 121:469), so the counter adds
 * only the voiced time and keeps counting through short gaps.
 *
 * What it does. It adds up the voiced time the practice engine hears (a
 * periodic voice over the level floor, never noise or air; the pitch picture
 * runs on the same engine frames, so it is not counted again),
 * per local day and per stretch: a stretch ends after REST_GAP_MS with no
 * voice heard, the five quiet minutes of the cooldown study (Peng et al. 2026)
 * and the app's own cooldown. When a stretch reaches NUDGE_SEC of voice, the
 * learner is told once, at the next pause, how long it has been, that quiet
 * helps the voice recover, and to stop for the day if it feels tired.
 *
 * What it is not. No study sets a safe daily dose for singing students, so
 * the threshold is a prompt to rest, under the 17-minute estimate, and the
 * copy names no limit and makes no medical claim. It never stops a take. It
 * hears only what the microphone hears in this app: unmuted practice without
 * the mic, other singing and talking are not in it. It is kept per profile in
 * this browser, never synced and never sent anywhere.
 */
(function (global) {
  "use strict";

  /** Voiced seconds in one stretch before the rest suggestion (under the ~17 min estimate). */
  const NUDGE_SEC = 15 * 60;
  /** Quiet that ends a stretch: five minutes with no voice heard. */
  const REST_GAP_MS = 5 * 60 * 1000;
  /** Most time one frame may add: a stalled or hidden tab must not credit the gap. */
  const MAX_FRAME_MS = 100;
  /** The suggestion waits for a pause this long, so it never lands mid-phrase. */
  const PAUSE_MS = 1500;
  /** How often the running totals are written while the voice is heard. */
  const SAVE_EVERY_MS = 5000;

  const state = { bag: null, owner: null, coveredUntil: 0, pending: false, savedAt: 0 };

  function now() {
    return Date.now();
  }

  function today(at) {
    return global.VTDays && typeof global.VTDays.dayKey === "function" ? global.VTDays.dayKey(new Date(at)) : null;
  }

  function fresh(day) {
    return { v: 1, day, daySec: 0, blockSec: 0, lastVoiceAt: 0, nudged: false };
  }

  const finite = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;

  /**
   * A stored bag made safe: anything malformed starts over, a new day starts
   * the day's total over and keeps the stretch (a stretch can cross midnight).
   */
  function sanitize(raw, day) {
    if (!raw || typeof raw !== "object" || raw.v !== 1) return fresh(day);
    const bag = fresh(day);
    if (finite(raw.blockSec)) bag.blockSec = raw.blockSec;
    if (finite(raw.lastVoiceAt)) bag.lastVoiceAt = raw.lastVoiceAt;
    bag.nudged = raw.nudged === true;
    if (raw.day === day && finite(raw.daySec)) bag.daySec = raw.daySec;
    return bag;
  }

  function profileId() {
    const S = global.VTStorage;
    return S && typeof S.getActiveProfileId === "function" ? S.getActiveProfileId() || "default" : "default";
  }

  /**
   * The active profile's bag. Storage is the record: the copy in memory lives only until the next save, so a take
   * in another tab of the same profile (which saves its own totals and its own "told") is read before this tab
   * adds to it, and a profile switch reads the new profile's bag. A note waiting for a pause belongs to the
   * profile that earned it and is dropped on a switch.
   */
  function load(at) {
    const day = today(at);
    const owner = profileId();
    if (!state.bag || state.owner !== owner) {
      if (state.owner !== owner) state.pending = false;
      const S = global.VTStorage;
      state.bag = sanitize(S && typeof S.getVoiceUse === "function" ? S.getVoiceUse(owner) : null, day);
      state.owner = owner;
    } else if (state.bag.day !== day) {
      state.bag = sanitize(state.bag, day);
    }
    return state.bag;
  }

  /** Write the bag under the profile it was read for (never the one active now), then let go of the copy. */
  function save(at) {
    state.savedAt = at;
    const S = global.VTStorage;
    if (S && typeof S.setVoiceUse === "function" && state.bag) S.setVoiceUse(state.bag, state.owner);
    state.bag = null;
  }

  /** The suggestion, in the page's language, with the stretch and the day in whole minutes. */
  function message(bag) {
    const t = global.VTI18n && typeof global.VTI18n.t === "function" ? global.VTI18n.t.bind(global.VTI18n) : null;
    const vars = { n: Math.round(bag.blockSec / 60), day: Math.round(bag.daySec / 60) };
    return t ? t("voiceUse.rest", vars) : "";
  }

  function emit(at) {
    const bag = load(at);
    state.pending = false;
    bag.nudged = true;
    const text = message(bag);
    save(at);
    // Toast first: the page keeps the same words on the take's card (js/app.js, #rate-rest) when it hears the event.
    if (text && typeof global.VTToast === "function") global.VTToast(text, { durationMs: 12000 });
    const detail = { blockMin: Math.round(bag.blockSec / 60), dayMin: Math.round(bag.daySec / 60), text };
    try {
      global.dispatchEvent(new CustomEvent("vt:voice-rest", { detail }));
    } catch {
      /* no window events */
    }
  }

  /**
   * Voiced time heard by one source. Only time past what was already counted
   * is added, so a frame relayed twice or a second listener on the same take
   * (the voice finder, if it is ever counted) never counts the same moment twice.
   * @param {number} dtMs The frame's length (capped at MAX_FRAME_MS).
   * @param {number} [at] Wall time of the frame's end, ms since the epoch.
   */
  function addVoiced(dtMs, at = now()) {
    const dt = Math.min(MAX_FRAME_MS, Math.max(0, Number(dtMs) || 0));
    if (!dt || !finite(at)) return;
    const bag = load(at);
    const from = Math.max(at - dt, state.coveredUntil);
    state.coveredUntil = Math.max(state.coveredUntil, at);
    if (at <= from) return;
    if (bag.lastVoiceAt && at - bag.lastVoiceAt > REST_GAP_MS) {
      bag.blockSec = 0;
      bag.nudged = false;
    }
    const sec = (at - from) / 1000;
    bag.blockSec += sec;
    bag.daySec += sec;
    bag.lastVoiceAt = at;
    if (bag.blockSec >= NUDGE_SEC && !bag.nudged) state.pending = true;
    if (at - state.savedAt >= SAVE_EVERY_MS) save(at);
  }

  /** A frame with no voice: the moment to give a waiting suggestion, once the pause is long enough. */
  function quiet(at = now()) {
    if (!state.pending) return;
    const bag = load(at);
    if (bag.nudged) state.pending = false; // another tab of this profile told the learner
    else if (at - bag.lastVoiceAt >= PAUSE_MS) emit(at);
  }

  /**
   * One practice-engine frame. Voice is a periodic reading over the level
   * floor (`sounding` with a `rawFreq`): air, hiss and a fan are not.
   */
  function frame(f, at = now()) {
    if (!f) return;
    if (f.sounding && f.rawFreq != null) addVoiced(f.wallDtMs != null ? f.wallDtMs : f.dtMs, at);
    else quiet(at);
  }

  /** The take stopped: write the totals and give a waiting suggestion now. */
  function flush(at = now()) {
    if (state.pending && !load(at).nudged) return emit(at);
    state.pending = false;
    if (state.bag) save(at);
  }

  /** Today's voiced minutes and the current stretch's, for a summary line. */
  function summary(at = now()) {
    const cached = state.bag;
    const bag = load(at);
    if (!cached) state.bag = null; // a look is not a take: the next take reads storage again
    const live = bag.lastVoiceAt && at - bag.lastVoiceAt <= REST_GAP_MS;
    return { dayMin: Math.round(bag.daySec / 60), blockMin: live ? Math.round(bag.blockSec / 60) : 0 };
  }

  /** Forget what is in memory (a profile switch, a test). The stored bag is read again on the next frame. */
  function reset() {
    state.bag = null;
    state.owner = null;
    state.coveredUntil = 0;
    state.pending = false;
    state.savedAt = 0;
  }

  global.VTVoiceUse = { NUDGE_SEC, REST_GAP_MS, PAUSE_MS, MAX_FRAME_MS, addVoiced, frame, quiet, flush, summary, reset, sanitize };
})(window);
