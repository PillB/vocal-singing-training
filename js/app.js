/**
 * Arialto — app shell
 */
(function () {
  "use strict";

  const state = {
    tab: "vocal",
    tierFilter: "all", // all | basic | advanced
    view: "home", // home | exercise | history | plan
    exercise: null,
    // Where the open exercise came from: { view, catalog, track, id, y }
    exOrigin: null,
    structured: false,
    // { exerciseId, flag: "pain" | "hoarse" } while a lesson's discomfort answer holds the routine (onClassRest)
    restStop: null,
    timer: {
      remaining: 0,
      total: 0,
      running: false,
      handle: null,
      startedAt: null,
      pausedAccum: 0
    },
    recorder: new VTRecorder(),
    practice: new VTPracticeEngine(),
    practiceLive: false,
    /** Bumped on Stop/leave/open to abort in-flight Start after awaits */
    practiceGen: 0,
    practiceStarting: false,
    pendingLeave: null,
    selectedProg: "prog1",
    holdSeconds: 0,
    holdTimer: null,
    holdRunning: false,
    reviewChecks: { auditory: false, visual: false, transcription: false },
    pitchViz: null,
    pitchRunning: false,
    pitchGame: null,
    modeInstance: null,
    guideOpen: true,
    pianoOpen: false,
    /** The learner's own ⏺ Grabarme tick while an always-recording exercise shows it forced */
    recordChoice: false,
    /** Whole-octave material shift for singer range (−2…+2) */
    octaveShift: 0,
    rangeAuto: true,
    rangeAdapter: null,
    /** Per-open exercise practice clock (for leave save/discard prompt) */
    sessionPractice: {
      everStarted: false,
      liveSince: null,
      accumulatedMs: 0,
      saved: false,
      // The history entry this open already wrote, so a later record or Save
      // updates one take instead of adding a second (see recordPracticeIfDue).
      entryId: null,
      // Seconds of this open already credited to today's practice-day row.
      creditedSec: 0,
      // Every note this open's takes sang, as History keeps them (js/pitch-check.js packNotes)
      pitchNotes: []
    },
    leavePromptOpen: false,
    /** 5-minute micro-session mode (retention research) */
    microSession: false,
    /** Set by a "5 min" button; applies to the next exercise opened, only. */
    pendingMicro: false,
    /** The reminder shown today, kept until dismissed (renderRetentionChrome). */
    remindDue: null,
    /** The reminder dialog's opening, which each of its saves is judged against (VTReminders.beginEdit). */
    reminderEdit: null,
    /** The guided step on the step-done card was listening when its clock ran out. */
    stepDoneMic: false,
    /**
     * The rating card for this open: the one-tap answer, the saved result, why
     * it opened (the clock ran out), and the first save's comparison and
     * first-win flag, which a changed answer keeps. The score card is written
     * from these, with what the score was worked out from and the way on.
     */
    rate: { feel: null, result: null, end: null, prevScore: null, firstWin: false, scored: null, nextId: null, summary: null },
    /** The open exercise's steps when the stage shows them (no pitch canvas). */
    stageSteps: []
  };

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  function tt(key, vars) {
    return typeof globalThis.t === "function" ? globalThis.t(key, vars) : key;
  }

  /** Date locale for the interface language, so dates read like the rest of the page. */
  function locale() {
    return window.VTI18n?.lang === "en" ? "en-US" : "es-PE";
  }

  /**
   * Behaviour for every scroll this file starts: smooth, except for visitors
   * who asked for reduced motion (styles.css drops the CSS smooth scroll for
   * them too, so "auto" jumps).
   */
  function scrollBehavior() {
    try {
      return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
    } catch {
      return "smooth";
    }
  }

  /** An exercise's name in the interface language. */
  function exName(ex) {
    return window.VTI18n ? VTI18n.exTitle(ex) : ex.title;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg, opts = {}) {
    const el = $("#toast");
    if (!el) return;
    const text = String(msg || "");
    // Debounce identical / hot-apply spam (rapid option flips)
    const now = performance.now();
    if (
      opts.debounceMs &&
      toast._lastText === text &&
      now - (toast._lastAt || 0) < opts.debounceMs
    ) {
      return;
    }
    toast._lastText = text;
    toast._lastAt = now;
    // Quiet toast UI during e2e (still logs); avoids covering Start/Stop on small viewports
    if (sessionStorage.getItem("vt_e2e") === "1" && sessionStorage.getItem("vt_debug") !== "1") {
      return;
    }
    el.textContent = text;
    el.classList.toggle("toast-kept", !!opts.kept);
    // Shown before it is placed, so it is measured where it will stand (.toast.show sets its top)
    el.classList.add("show");
    clearTimeout(toast._t);
    placeToast(el);
    // Long enough to read: ~20 characters a second after the first glance
    const readMs = Math.min(8000, Math.max(2800, 1500 + text.length * 50));
    toast._t = setTimeout(hideToast, opts.durationMs || readMs);
  }

  function hideToast() {
    clearTimeout(toast._t);
    $("#toast")?.classList.remove("show");
    $(".exercise-header-compact")?.classList.remove("toast-over");
    // A faded toast is still in the accessibility tree: a screen reader browsing
    // the page would find the old message. The region stays, emptied once the
    // fade (0,25 s) is over, so the next message is still announced. A message
    // raised in that window keeps its text: the timer only empties a hidden toast.
    clearTimeout(toast._clear);
    toast._clear = setTimeout(() => {
      const el = $("#toast");
      if (el && !el.classList.contains("show")) el.textContent = "";
    }, 400);
  }

  /** Narrowest span between ← Back and Help in which the toast still reads (px). */
  const TOAST_MIN_ROOM = 120;

  /**
   * The free span of the exercise row between ← Back and Help, or null when no
   * row is on screen (home, a dialog over it, the landscape layout's hidden row).
   */
  function toastRowSpan() {
    const row = document.body.classList.contains("view-exercise") ? $(".exercise-header-compact") : null;
    const back = row && $("#btn-back-home");
    const acts = row && row.querySelector(".ex-header-actions");
    const r = row && row.getBoundingClientRect();
    if (!back || !acts || !r || r.height < 1) return null;
    return { row, r, left: back.getBoundingClientRect().right + 6, right: acts.getBoundingClientRect().left - 6 };
  }

  /**
   * In an exercise the row under the header holds ← Back, the title and Help.
   * Centred under the header, a phone-width toast covered the way back (and
   * Help) for its whole life, the moment after Stop when leaving is likeliest.
   * There it takes the title's place instead, between the two buttons, in
   * two lines at most. Two lines cut a message, so only the take's summary
   * (opts.kept: it stays whole in the rating card) may be cut there; any other
   * message that needs more than two lines stands just under the row instead,
   * as one that finds the row too narrow does: where those buttons leave under
   * 120 px (a 280 px phone, or text at 125% on a 320 px one) it stands over the
   * stage's strip and not over Help. Elsewhere it keeps its place under the header.
   */
  function placeToast(el) {
    el.classList.remove("toast-quiet");
    watchToastPlace();
    const span = toastRowSpan();
    if (span && span.right - span.left >= TOAST_MIN_ROOM && placeInRow(el, span) && !toastCoversAny(el)) return;
    placeUnderRow(el, span);
    keepToastClear(el);
  }

  /**
   * The one overlap rule (gap 17): a toast never stands over a visible
   * role="alert" region or a control the learner can focus. On a first run with the
   * microphone refused, "Piano en marcha · permite el micrófono" stood over the
   * microphone notice's first lines and its ✕, and a long message over its
   * Retry and Skip. A control that has keyboard focus is a control, so the rule
   * also keeps focus in sight (WCAG 2.4.11). Where the usual place is taken the toast moves down to the
   * first band that is clear; where none is (a screen full of controls) it is
   * not drawn at all and is only read out, since role="status" still announces
   * it. Its pointer-events: none was never enough: a tap went through, but
   * what the learner had to read and press was hidden.
   */
  const TOAST_KEEP_OUT =
    '[role="alert"], a[href], button, input:not([type="hidden"]), select, textarea, summary, audio[controls], video[controls], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
  /** What an open dialog says: also kept in sight while there is somewhere else to stand ("Entra o crea tu cuenta" lay on the line it was about). */
  const DIALOG_TEXT = '[role="dialog"] :is(h1, h2, h3, p, li)';
  /** Sampling step (px) for what is on top: smaller than the smallest target the page has (24 px). */
  const TOAST_PROBE_STEP = 8;

  /** The toast's box once its entrance has ended: its transform is a translation, and it ends known. */
  function settledToastBox(el) {
    const r = el.getBoundingClientRect();
    const t = getComputedStyle(el).transform;
    const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : new DOMMatrixReadOnly();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const inRow = el.classList.contains("in-row");
    const left = r.left - m.e - (inRow ? 0 : w / 2);
    const top = r.top - m.f - (inRow ? h / 2 : 0);
    return { left, top, right: left + w, bottom: top + h };
  }

  /** The part of `el` that is on top, sampled every few px (elementFromPoint looks through the toast), or null. */
  function visiblePart(el, r = el.getBoundingClientRect()) {
    const x0 = Math.max(0, r.left + 1);
    const x1 = Math.min(innerWidth, r.right - 1);
    const y0 = Math.max(0, r.top + 1);
    const y1 = Math.min(innerHeight, r.bottom - 1);
    if (x1 <= x0 || y1 <= y0) return null;
    let box = null;
    for (let y = y0; y <= y1; y += Math.min(TOAST_PROBE_STEP, y1 - y0 || 1)) {
      for (let x = x0; x <= x1; x += Math.min(TOAST_PROBE_STEP, x1 - x0 || 1)) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || (hit !== el && !el.contains(hit))) continue;
        box = box
          ? { left: Math.min(box.left, x), top: Math.min(box.top, y), right: Math.max(box.right, x), bottom: Math.max(box.bottom, y) }
          : { left: x, top: y, right: x, bottom: y };
      }
    }
    // A sample marks a point; the part it stands for reaches a step further, up to the element's own edge
    const reach = TOAST_PROBE_STEP;
    return (
      box && {
        left: Math.max(r.left, box.left - reach),
        top: Math.max(r.top, box.top - reach),
        right: Math.min(r.right, box.right + reach),
        bottom: Math.min(r.bottom, box.bottom + reach)
      }
    );
  }

  /**
   * Where a toast may not stand: what is on top of every alert and control.
   * A heading given focus when its screen opens (#ex-title, tabindex -1) is not
   * a control: a short message may take its place in the row for its few
   * seconds, as before, and a screen reader has already read the heading.
   *
   * Only what could meet the toast where it stands or lower is sampled: the
   * column under its box, down to the window's bottom. Sampling every control
   * of the page took 23 ms a placement on the home view at 1280 px (a page of
   * 208 controls), and a toast is placed again on every animationend.
   */
  function toastKeepOut(el, box, what = TOAST_KEEP_OUT) {
    const boxes = [];
    for (const k of document.querySelectorAll(what)) {
      if (el.contains(k) || k.disabled) continue;
      const r = k.getBoundingClientRect();
      if (r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= innerHeight) continue;
      const part = visiblePart(k, r);
      if (part) boxes.push(part);
    }
    return boxes;
  }

  const boxesMeet = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  /** Focus from the keyboard (its ring shows) on an element the toast stands over. */
  function focusUnderToast(el, target) {
    if (!(target instanceof Element) || el.contains(target)) return false;
    let keyboard = false;
    try {
      keyboard = target.matches(":focus-visible");
    } catch {
      /* a browser without :focus-visible: every focus counts */
      keyboard = true;
    }
    return keyboard && boxesMeet(settledToastBox(el), target.getBoundingClientRect());
  }

  function toastCoversAny(el) {
    const box = settledToastBox(el);
    return toastKeepOut(el, box).some((b) => boxesMeet(box, b));
  }

  /** Under its usual place, the toast moves down to the first clear band, or is only read out. */
  function keepToastClear(el) {
    const box = settledToastBox(el);
    const boxes = toastKeepOut(el, box);
    const words = toastKeepOut(el, box, DIALOG_TEXT);
    // A dialog that fills the screen leaves no band clear of its words: then only its controls count
    if (words.length && moveToClearBand(el, box, [...boxes, ...words])) return;
    if (moveToClearBand(el, box, boxes)) return;
    // Nowhere clear: announced (role="status"), not drawn over what the learner needs. It keeps the place
    // placeUnderRow just gave it (moveToClearBand writes `top` only where it finds a clear band).
    el.classList.add("toast-quiet");
  }

  /** Stand the toast in the first band from `box` down that meets none of `boxes`; false when there is none. */
  function moveToClearBand(el, box, boxes) {
    if (!boxes.some((b) => boxesMeet(box, b))) return true;
    const h = box.bottom - box.top;
    for (let top = Math.ceil(box.top); top + h <= innerHeight - 4; top += 4) {
      const at = { left: box.left, right: box.right, top, bottom: top + h };
      if (boxes.some((b) => boxesMeet(at, b))) continue;
      el.style.top = `${top}px`;
      return true;
    }
    return false;
  }

  /** Just under the row (or under the header when no row is on screen): the whole message, wrapped as long as it needs. */
  function placeUnderRow(el, span) {
    $(".exercise-header-compact")?.classList.remove("toast-over");
    el.classList.remove("in-row");
    el.style.removeProperty("left");
    el.style.removeProperty("max-width");
    if (span) el.style.top = `${Math.round(span.r.bottom + 4)}px`;
    else el.style.removeProperty("top");
  }

  /** In the title's place; false (and left to placeUnderRow) when two lines would cut a message that is not the kept summary. */
  function placeInRow(el, span) {
    el.classList.add("in-row");
    // In the title's own place (from its left edge, up to 560 px) and centred
    // on the row, so it covers the title instead of leaving letters beside it
    el.style.left = `${Math.round(span.left)}px`;
    el.style.top = `${Math.round(span.r.top + span.r.height / 2)}px`;
    el.style.maxWidth = `${Math.round(Math.min(560, span.right - span.left))}px`;
    const cut = el.scrollHeight > el.clientHeight + 1;
    if (cut && !el.classList.contains("toast-kept")) return false;
    // The title steps back while the toast holds its place (still read out)
    span.row.classList.add("toast-over");
    return true;
  }

  /**
   * A toast that is up follows the page: the view changing under it ("leave
   * without rating" raises one as it navigates home), the window turning, the
   * language changing or the entrance animation settling must not leave it at
   * the exercise row's old coordinates. Installed once, with the first toast.
   */
  function watchToastPlace() {
    if (watchToastPlace._on) return;
    watchToastPlace._on = true;
    const again = () => {
      const el = $("#toast");
      if (el && el.classList.contains("show")) placeToast(el);
    };
    window.addEventListener("resize", again);
    // Keyboard focus landing on a control under it (one drawn after it was placed: WCAG 2.4.11). Only then: placed
    // again on every focus, a mouse press on Start moved the toast between press and release in WebKit, and the
    // click never reached Start (tests/safari-mobile-recovery.spec.js "says nothing on the next take", 3 runs in 4).
    document.addEventListener("focusin", (e) => {
      const el = $("#toast");
      if (el && el.classList.contains("show") && focusUnderToast(el, e.target)) placeToast(el);
    });
    // The page scrolling under it: placed again once the scroll rests
    let rest = 0;
    window.addEventListener(
      "scroll",
      () => {
        clearTimeout(rest);
        rest = setTimeout(again, 150);
      },
      { passive: true }
    );
    window.addEventListener("orientationchange", () => setTimeout(again, 150));
    // A view's entrance animation moves the row a few px after the toast was placed
    document.addEventListener("animationend", again, true);
    // The view changing, and the language: Help is wider or narrower in the other one, and the
    // switch rewrites the body's class as it re-renders (tests/toast-and-h1-gaps.spec.js "C" pins it)
    new MutationObserver(again).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }

  /** Global error surfacing — fail visibly (vibe-code silent-failure defense). */
  function installGlobalErrorHandlers() {
    if (installGlobalErrorHandlers._done) return;
    installGlobalErrorHandlers._done = true;
    let lastKey = "";
    let lastAt = 0;
    const report = (kind, detail) => {
      // Chrome reports "ResizeObserver loop completed with undelivered
      // notifications" as a window error when a layout settles over two
      // frames. Nothing failed, so it is not the learner's "Algo falló".
      if (/ResizeObserver loop/.test(String(detail?.message ?? detail))) return;
      console.error("[VT]", kind, detail);
      // Quiet during automated e2e unless explicitly debugging
      if (sessionStorage.getItem("vt_e2e") === "1" && sessionStorage.getItem("vt_debug") !== "1") {
        return;
      }
      const key = kind + ":" + String(detail).slice(0, 80);
      const now = Date.now();
      if (key === lastKey && now - lastAt < 5000) return;
      lastKey = key;
      lastAt = now;
      const es =
        (window.VTI18n && VTI18n.lang === "es") ||
        (document.documentElement.lang || "").startsWith("es");
      toast(tt("toast.genericFail"), { debounceMs: 5000 });
    };
    window.addEventListener("error", (ev) => {
      report("error", ev?.error || ev?.message || ev);
    });
    window.addEventListener("unhandledrejection", (ev) => {
      report("unhandledrejection", ev?.reason || ev);
    });
  }
  // modes can toast / set pitch target
  window.VTToast = toast;
  window.VTSetPracticeTarget = function (freq, name) {
    if (freq) state.practice.setTargetFreq(freq);
    // Move target only — highway Y-range stays locked for the current option
    if (state.pitchViz && freq) {
      state.pitchViz.setTargetFreq(freq);
    }
    if (name) setChordNow(name);
  };

  /**
   * Write the chord badge in the stage corner. Before any chord sounds it holds
   * the placeholder "—", which the is-empty class keeps out of sight (and out
   * of the accessibility tree) while it still holds the badge's space, so the
   * first chord does not shift the corner.
   */
  function setChordNow(text) {
    const cn = $("#chord-now");
    if (!cn) return;
    const value = text || "—";
    cn.textContent = value;
    cn.classList.toggle("is-empty", value === "—");
  }

  function ensureRangeAdapter() {
    if (state.rangeAdapter) return state.rangeAdapter;
    if (typeof VTRangeAdapter !== "function") return null;
    let savedShift = 0;
    let savedAuto = true;
    try {
      const s = localStorage.getItem("vt_octave_shift");
      if (s != null && s !== "") savedShift = Math.max(-2, Math.min(2, parseInt(s, 10) || 0));
      const a = localStorage.getItem("vt_range_auto");
      if (a === "0") savedAuto = false;
      if (a === "1") savedAuto = true;
    } catch {
      /* private mode */
    }
    state.octaveShift = savedShift;
    state.rangeAuto = savedAuto;
    state.rangeAdapter = new VTRangeAdapter({
      auto: savedAuto,
      octaveShift: savedShift,
      onShift: (dec) => {
        shiftOctave(dec.shift, { source: "auto", decision: dec });
      }
    });
    return state.rangeAdapter;
  }

  function persistRangePrefs() {
    try {
      localStorage.setItem("vt_octave_shift", String(state.octaveShift));
      localStorage.setItem("vt_range_auto", state.rangeAuto ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  function formatOctLabel(shift) {
    const n = Math.round(Number(shift) || 0);
    if (n === 0) return "0";
    return n > 0 ? `+${n}` : String(n);
  }

  function updateOctaveUI() {
    const lab = $("#oct-label");
    if (lab) {
      // Octave −2 stays marked (and explained) however it was reached: a
      // range restored from the last visit shows no toast.
      const low = state.octaveShift === -2;
      lab.textContent = formatOctLabel(state.octaveShift);
      lab.classList.toggle("oct-caution", low);
      lab.title = low
        ? tt("range.lowOctaveHint")
        : state.octaveShift === 0
          ? tt("range.octZero")
          : tt("range.octValue", { n: formatOctLabel(state.octaveShift) });
    }
    const chk = $("#chk-range-auto");
    if (chk) chk.checked = !!state.rangeAuto;
    const down = $("#btn-oct-down");
    const up = $("#btn-oct-up");
    if (down) down.disabled = state.octaveShift <= -2;
    if (up) up.disabled = state.octaveShift >= 2;
    // Reflect shift on chord badge lightly
    const cn = $("#chord-now");
    if (cn && state.octaveShift !== 0) {
      cn.dataset.oct = formatOctLabel(state.octaveShift);
    } else if (cn) {
      delete cn.dataset.oct;
    }
  }

  /**
   * Apply whole-octave material shift. Re-locks highway + retargets + hot-applies piano.
   * @param {number} newShift
   * @param {{ source?: string, decision?: object, silent?: boolean }} opts
   */
  function applyOctaveShift(newShift, opts = {}) {
    const next = Math.max(-2, Math.min(2, Math.round(Number(newShift) || 0)));
    const prev = state.octaveShift;
    if (next === prev) {
      // still refresh adapter + UI (e.g. re-sync after external notify)
      ensureRangeAdapter()?.notifyShifted(next);
      updateOctaveUI();
      return false;
    }
    state.octaveShift = next;
    ensureRangeAdapter()?.notifyShifted(next);
    persistRangePrefs();
    updateOctaveUI();

    // Re-lock highway / targets for current exercise context
    const ex = state.exercise;
    const profile = ex ? getProfile(ex) : null;
    if (ex && (profile?.showPitch || ex.audio?.pitchViz)) {
      if (
        ex.progressions?.length ||
        ex.songs?.length ||
        ex.audio?.progressions ||
        profile?.mode === "pitchChord" ||
        profile?.mode === "pitchSong"
      ) {
        lockHighwayForProgression(state.selectedProg);
      } else if (state.pitchGame?.challengeMode && state.pitchGame.challengeNotes?.length) {
        lockHighwayForNotes(state.pitchGame.challengeNotes);
        const ch = state.pitchGame.currentChallengeNote?.();
        if (ch) {
          const nm = window.VTShiftNoteName ? VTShiftNoteName(ch, next) : ch;
          if (VT_NOTE_FREQ?.[nm]) {
            state.practice.setTargetFreq(VT_NOTE_FREQ[nm]);
            state.pitchViz?.setTargetFreq(VT_NOTE_FREQ[nm]);
          }
        }
      } else if (!(profile?.ownsTarget && state.practiceLive)) {
        // During a take, a mode that owns its target moves its own note, lanes
        // and range on its next frame: the generic refPitch is not its note.
        const ref = profile?.refPitch || ex.audio?.refPitch;
        if (ref) {
          const nm = window.VTShiftNoteName ? VTShiftNoteName(ref, next) : ref;
          if (VT_NOTE_FREQ?.[nm] && state.pitchViz) {
            state.pitchViz.lockWindowAroundFreq(VT_NOTE_FREQ[nm], 6);
            state.practice.setTargetFreq(VT_NOTE_FREQ[nm]);
            state.pitchViz.setTargetFreq(VT_NOTE_FREQ[nm]);
          }
        }
      }
    }

    // Restart piano loop / progression so audio matches highway
    if (state.practiceLive && ex) {
      applyPianoOptionsHot("oct:" + formatOctLabel(next));
    }

    if (!opts.silent) {
      const side = opts.decision?.side;
      if (opts.source === "auto" && side === "high") {
        toast(tt("range.shiftedDown"), { durationMs: 3200 });
      } else if (opts.source === "auto" && side === "low") {
        toast(tt("range.shiftedUp"), { durationMs: 3200 });
      } else {
        toast(tt("range.shiftedManual", { n: formatOctLabel(next) }), {
          durationMs: 2200,
          debounceMs: 400
        });
      }
    }
    return true;
  }

  function nudgeOctave(delta) {
    shiftOctave(state.octaveShift + delta, { source: "manual" });
  }

  /**
   * Every octave move (buttons, auto range, test hook) goes through here.
   * Octave −2 puts the bass at 16–31 Hz: below what phone speakers play and
   * below the pitch detector's floor, so it says so instead of the usual
   * shift toast (PR #24's P0-02 follow-up).
   */
  function shiftOctave(next, opts = {}) {
    const moved = applyOctaveShift(next, opts);
    if (moved && !opts.silent && state.octaveShift === -2) cautionLowOctave();
    return moved;
  }

  /**
   * During a take the move restarts the piano, and its "applied" toast comes
   * when the restart settles: the caution waits for it, or it would be
   * replaced within milliseconds. The label keeps the full explanation.
   */
  function cautionLowOctave() {
    const say = () => {
      if (state.octaveShift === -2) toast(tt("range.lowOctaveCaution"));
    };
    if (state.practiceLive && state._hotApplyPromise) state._hotApplyPromise.then(say, say);
    else say();
  }

  function setRangeAuto(on) {
    state.rangeAuto = !!on;
    ensureRangeAdapter()?.setAuto(state.rangeAuto);
    persistRangePrefs();
    updateOctaveUI();
    toast(
      state.rangeAuto ? tt("range.autoOn") : tt("range.autoOff"),
      { durationMs: 1800, debounceMs: 300 }
    );
  }

  /**
   * Lock pitch highway to the max range of a progression/option.
   * Range stays fixed while chords/notes inside that option change.
   * Applies current octaveShift so material sits in the singer's range.
   */
  function lockHighwayForProgression(progId) {
    if (!state.pitchViz) ensurePitchViz();
    const id = progId || state.selectedProg;
    const base = (window.VT_PROGRESSIONS || VTPiano?.getProgressions?.() || {})[id];
    if (!base || !state.pitchViz) return false;
    const prog =
      typeof VTTransposeProgression === "function"
        ? VTTransposeProgression(base, state.octaveShift)
        : base;
    state.pitchViz.setProgressionRange(prog);
    if (prog.chords?.[0]) state.pitchViz.setTargetFromChord(prog.chords[0]);
    try {
      state.pitchViz._draw?.();
    } catch {
      /* ignore */
    }
    return true;
  }

  /** Lock highway for a flat list of note names (scales, challenges, hum steps). */
  function lockHighwayForNotes(noteNames, opts) {
    if (!state.pitchViz) ensurePitchViz();
    if (!state.pitchViz || !noteNames?.length) return false;
    const shifted =
      state.octaveShift && typeof VTShiftNoteNames === "function"
        ? VTShiftNoteNames(noteNames, state.octaveShift)
        : noteNames;
    state.pitchViz.lockRangeFromNoteNames(shifted, window.VT_NOTE_FREQ, opts);
    const first = shifted[0];
    if (first && VT_NOTE_FREQ?.[first]) state.pitchViz.setTargetNoteName(first, VT_NOTE_FREQ);
    try {
      state.pitchViz._draw?.();
    } catch {
      /* ignore */
    }
    return true;
  }

  window.VTLockHighwayNotes = lockHighwayForNotes;
  window.VTLockHighwayProg = lockHighwayForProgression;
  window.VTApplyOctaveShift = shiftOctave;
  window.VTGetRangeAdapter = () => ensureRangeAdapter();
  window.VTGetOctaveShift = () => state.octaveShift;

  /** Note name after current octave shift (for ref/challenge/target). */
  function effectiveNoteName(name) {
    if (!name) return name;
    if (!state.octaveShift || typeof VTShiftNoteName !== "function") return name;
    return VTShiftNoteName(name, state.octaveShift);
  }

  function getProfile(ex) {
    return (
      ex?.practice || {
        mode: "recordOnly",
        showPitch: !!ex?.audio?.pitchViz,
        showHold: !!ex?.holdLogger,
        showLevel: true,
        pitchChallenge: false,
        autoPiano: !!ex?.audio?.piano,
        autoRecord: false,
        cue: "Start practice to begin."
      }
    );
  }

  /**
   * Who gave a 1–5 slider its value in this take, in data-rated-by: "self"
   * (the learner's own hand or keys), or the microphone's estimators, "mode"
   * (a mode's own measure), "game" (the pitch game's time in the band) and
   * "picture" (the pitch picture's cents). "tap" is only on takes saved before
   * a one-tap answer stopped writing the sliders (rateFeel, gap 6). A slider
   * nobody rated has none, and saves no value. It goes with the saved take
   * (takeRatedBy), so the coach ranks the learner's ratings and the estimates
   * apart and leaves out the rest (js/value-pulse.js weakestOf).
   *
   * An estimate never writes over the learner's own rating of the take: their
   * correction stands (false, nothing written). Nor over the mode's own
   * measurement of it: s9's measured accuracy 5 was replaced at the save by
   * the game's 4 (gap 6). It is only written from at least MIN_VOICED_MS of
   * voice heard (gameEstimates, fillVizRatings).
   */
  function setMicRating(input, v, by) {
    const was = input.dataset.ratedBy;
    if (was === "self" || (was === "mode" && by !== "mode")) return false;
    input.value = String(v);
    input.dataset.ratedBy = by;
    input.dispatchEvent(new Event("input"));
    return true;
  }

  /**
   * A details-form field as its rating stands: a 1–5 slider nobody rated shows
   * "—", no thumb (css: :not([data-rated-by])) and says "Sin calificar" to a
   * screen reader; a rated one shows its number (gap 6). Its starting 3 used
   * to read, and be saved, as a rating: 6.0 / 10 for a form nobody touched.
   */
  function paintRatingField(input) {
    if (input.type !== "range") return;
    const span = $(`.scale-val[data-for="${input.name}"]`, input.form || document);
    const rated = !!input.dataset.ratedBy;
    if (span) span.textContent = rated ? input.value : "—";
    if (rated) input.removeAttribute("aria-valuetext");
    else input.setAttribute("aria-valuetext", tt("metrics.notRated"));
  }

  /** The least voiced pitch an estimator must hear in a take before its reading is kept as an estimate. */
  const MIN_VOICED_MS = 1000;

  /**
   * Who gave each 1–5 slider, and each count the mode measured or the learner
   * typed, its value, for the saved take: { id: "self" | "tap" | "mode" |
   * "game" | "picture" }.
   */
  function takeRatedBy() {
    const out = {};
    $$('#metrics-form input[type="range"], #metrics-form input[type="number"]').forEach((input) => {
      if (input.dataset.ratedBy) out[input.name] = input.dataset.ratedBy;
    });
    return out;
  }

  /**
   * A new take in the same open: every 1–5 slider goes back to the form's 3,
   * rated by no one. The last take's estimates and answers do not describe
   * it: a silent second take was saved with the first's estimate, as an
   * estimate, and counted again toward the coach's three takes.
   */
  function clearTakeRatings() {
    $$('#metrics-form input[type="range"]').forEach((input) => {
      delete input.dataset.ratedBy;
      delete input.dataset.measured;
      input.value = input.defaultValue;
      input.dispatchEvent(new Event("input"));
    });
    // A count and the effort answer are the take's too. A mode's count only ever rises (applyMetricPatches keeps
    // the larger), so a silent second take was saved with the first take's count, e.g. 6 harmony notes heard.
    $$('#metrics-form input[type="number"], #metrics-form select[data-self-report]').forEach((el) => {
      el.value = el.tagName === "SELECT" ? "" : el.defaultValue;
      delete el.dataset.ratedBy;
    });
  }

  /** The exercise's mode measures `id` itself (its profile's metricHints), so nothing else writes it. */
  function modeMeasures(ex, id) {
    return !!getProfile(ex)?.metricHints?.[id];
  }

  function applyMetricPatches(patches) {
    if (!patches) return;
    Object.entries(patches).forEach(([k, v]) => {
      const input = $(`#metrics-form [name="${k}"]`);
      if (!input || v == null) return;
      if (input.type === "range") {
        // Measured by the mode: a one-tap rating leaves it alone.
        if (setMicRating(input, v, "mode")) input.dataset.measured = "1";
      } else if (input.dataset.selfReport === "1") {
        // The learner's own answer, given inside the lesson: the latest one stands.
        input.value = String(v);
      } else {
        // A count keeps the best of this open's takes, or what the learner typed.
        const cur = Number(input.value);
        if (!input.value || Number.isNaN(cur) || v > cur) {
          input.value = v;
          input.dataset.ratedBy = "mode";
        }
      }
    });
  }

  function findExercise(id) {
    const all = [...VT_EXERCISES.vocal, ...VT_EXERCISES.singing];
    return all.find((e) => e.id === id) || null;
  }

  function progressFor(id) {
    return VTStorage.getProgress()[id] || null;
  }

  /** A row's saved sessions as a whole number >= 0; 0 for a count that is not a finite number ("<b>", "1e400"). */
  function sessionCount(row) {
    const n = Number(row?.completedCount);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  /**
   * A catalogue card's sessions badge, or nothing before the first session.
   * The count is made a number whatever the stored row holds: the row can come
   * from the account's document, which anyone holding the session can write,
   * and the badge is HTML (red team CXSS-1).
   */
  function sessionsBadge(row) {
    const n = sessionCount(row);
    if (!n) return "";
    return `<span class="badge done">${tt(n === 1 ? "card.sessions" : "card.sessions_plural", { n })}</span>`;
  }

  /** What a catalogue card says the exercise uses: the piano, the pitch line, a recording or plain practice. */
  function cardTools(ex) {
    return (
      (ex.audio.piano ? tt("card.piano") : "") +
      (ex.audio.pitchViz || ex.practice?.showPitch ? tt("card.pitch") : "") +
      (ex.audio.record ? tt("card.record") : tt("card.practice"))
    );
  }

  function formatTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  /** Keep sticky highway under real header + exercise chrome (Back row). */
  function syncHeaderHeightVar() {
    // Set on body as well as the root: body.view-exercise carries fallback
    // values that otherwise shadowed these, so on a phone the stage stuck
    // under a header row that was taller than the fallback said.
    const setVar = (name, value) => {
      document.documentElement.style.setProperty(name, value);
      document.body?.style.setProperty(name, value);
    };
    try {
      const h = document.querySelector("header.app-header");
      if (h) {
        // A rotated phone takes the header out of the layout while an exercise is
        // open (design: landscape: absolute, its h1 kept for screen readers); the
        // sticky rows below it then start at the very top.
        const cs = getComputedStyle(h);
        const hh = cs.display === "none" || cs.position === "absolute" ? 0 : Math.max(40, Math.ceil(h.getBoundingClientRect().height));
        setVar("--header-h", `${hh}px`);
      }
      // Sticky ← Atrás row height — stage must stick below it so hits never land on stage/header
      const ex = document.querySelector(".exercise-header-compact");
      if (ex && !ex.hidden && getComputedStyle(ex).display !== "none") {
        const eh = Math.max(36, Math.ceil(ex.getBoundingClientRect().height));
        setVar("--ex-chrome-h", `${eh}px`);
      } else {
        setVar("--ex-chrome-h", "0px");
      }
    } catch {
      /* ignore */
    }
  }

  /**
   * Visual / layout viewport height (mobile chrome + fullscreen robust).
   * Prefer visualViewport when present (MDN: layout vs visual viewport).
   */
  function getViewportMetrics() {
    const vv = window.visualViewport;
    const ih = window.innerHeight || document.documentElement.clientHeight || 600;
    const iw = window.innerWidth || document.documentElement.clientWidth || 360;
    // visualViewport.height is the *visible* area; offsetTop when address bar shifts
    const vh = vv && vv.height > 0 ? vv.height : ih;
    const offsetTop = vv && typeof vv.offsetTop === "number" ? vv.offsetTop : 0;
    // Safe-area (notch / home indicator) — CSS also pads; include in measure gap
    let safeBottom = 0;
    try {
      const probe = getComputedStyle(document.documentElement).getPropertyValue(
        "--safe-bottom"
      );
      const n = parseFloat(probe);
      if (Number.isFinite(n)) safeBottom = n;
    } catch {
      /* ignore */
    }
    return { vh, iw, offsetTop, safeBottom, layoutVh: ih };
  }

  /**
   * Fit #highway-stage to remaining viewport below its current top (title+header).
   * CSS max-height alone cannot know layout Y; explicit geometry avoids bottom overflow.
   * Multi-format: visualViewport + safe-area + multi-pass clamp so Start stays clickable.
   */
  function clearStageFit(stage) {
    stage.style.height = "";
    stage.style.maxHeight = "";
    stage.style.minHeight = "";
  }

  function setStageHeight(stage, h, maxH = h) {
    stage.style.maxHeight = `${maxH}px`;
    stage.style.height = `${h}px`;
  }

  /**
   * The lowest the stage sits at rest. It is sticky, so a page scrolled by a
   * few pixels lifts it to its sticky offset; measured then, the stage came
   * out that much too tall once the page was back at the top (VG-30: 400px
   * against a 390px landscape phone). When the stage starts high enough that
   * the top of the page is where it rests, size it for that position.
   */
  function stageRestTop(stage, vh) {
    let top = Math.max(0, stage.getBoundingClientRect().top);
    const cock = document.getElementById("practice-cockpit");
    if (cock && stage.parentElement === cock) {
      const cs = getComputedStyle(cock);
      const restTop =
        cock.getBoundingClientRect().top +
        window.scrollY +
        (parseFloat(cs.borderTopWidth) || 0) +
        (parseFloat(cs.paddingTop) || 0);
      if (restTop <= vh * 0.35) top = Math.max(top, restTop);
    }
    return top;
  }

  /** Prefer tall for low vision, but never past the visual bottom. */
  function preferredStageHeight(vh, maxH) {
    const share = vh < 500 ? 0.9 : vh < 700 ? 0.8 : 0.76;
    const cap = vh < 500 ? 360 : vh < 700 ? 460 : 720;
    return Math.max(120, Math.min(maxH, Math.round(vh * share), cap));
  }

  /** Multi-pass: borders, subpixels and sticky can push the bottom past the screen. */
  function clampStageToScreen(stage, visualBottom) {
    for (let pass = 0; pass < 3; pass++) {
      const rb = stage.getBoundingClientRect();
      if (rb.bottom <= visualBottom - 1) return;
      setStageHeight(stage, Math.max(100, Math.floor(visualBottom - rb.top - (6 + pass * 4))));
    }
  }

  /** Start must sit fully inside the visual viewport (critical for short + landscape). */
  function keepStartOnScreen(stage, visualBottom) {
    const start = document.getElementById("btn-practice-start");
    if (!start || start.hidden) return;
    const sb = start.getBoundingClientRect();
    if (sb.bottom <= visualBottom - 2 && sb.height >= 1) return;
    const over = sb.bottom - (visualBottom - 4);
    if (over > 0) {
      setStageHeight(stage, Math.max(100, Math.floor(stage.getBoundingClientRect().height - over - 4)));
    }
  }

  /** Resize the pitch canvas to the new stage box; redraw idle when not live. */
  function redrawPitchForStage() {
    const viz = state.pitchViz;
    if (!viz) return;
    if (!state.practiceLive && typeof viz.redrawIdle === "function") viz.redrawIdle();
    else if (typeof viz._resize === "function") viz._resize();
  }

  /** What pitch lanes need between the rails to read a note at all. */
  const MIN_LANES_PX = 180;

  /**
   * The shortest the stage can be and still show what sits between its rails:
   * the mode panel whole, or a usable band of pitch lanes. The rails wrap to
   * two or three rows on a phone, so a share of the screen is not a floor: at
   * 45% of a 390x844 screen pitch match kept 64px of lanes under its rails.
   * Reads the rails syncStageInsets() has just measured.
   */
  function stageFloor(stage) {
    const railT = parseFloat(stage.style.getPropertyValue("--rail-t")) || 0;
    const railH = parseFloat(stage.style.getPropertyValue("--rail-h")) || 0;
    const panel = document.getElementById("mode-focus-panel");
    const shown = panel && !panel.hidden && panel.getBoundingClientRect().height > 0;
    return Math.max(260, Math.ceil(railT + railH + Math.max(MIN_LANES_PX, shown ? panel.scrollHeight : 0)));
  }

  /** Gaps revealBelowStickyRows() leaves above and below what it reveals. */
  const REVEAL_GAP_TOP = 4;
  const REVEAL_GAP_BOTTOM = 8;

  /** Height of the rows that stay stuck above the stage: header and Back row. */
  function stickyChromeHeight() {
    const root = getComputedStyle(document.documentElement);
    return (
      (parseFloat(root.getPropertyValue("--header-h")) || 0) +
      (parseFloat(root.getPropertyValue("--ex-chrome-h")) || 0)
    );
  }

  /**
   * An open piano panel sits in the stage's card, under the sticky stage.
   * Left alone, the stage paints over the very buttons the learner just
   * opened (WCAG 2.2 SC 2.4.11, focus not obscured). Once stuck, the stage
   * covers the chrome plus its own height, and whatever lies between it and
   * the panel can slide under it; so where the panel fits below a stuck stage
   * no shorter than stageFloor(), the stage shrinks to that and stays sticky
   * (VG-30). Where it does not (phones, whose rails wrap; the long song list),
   * the card gets .piano-unstick and the stage scrolls away while the panel
   * is open.
   * Returns the height cap for the stage (Infinity when no piano is open).
   */
  function fitStageBesidePiano(stage, visualBottom, safeBottom) {
    const cock = document.getElementById("practice-cockpit");
    const piano = document.getElementById("piano-block");
    const open = !!(state.pianoOpen && piano && !piano.hidden);
    let room = Infinity;
    if (open) {
      const panel =
        piano.getBoundingClientRect().height + (parseFloat(getComputedStyle(piano).marginTop) || 0);
      const band =
        visualBottom - REVEAL_GAP_BOTTOM - Math.max(0, safeBottom) - stickyChromeHeight() - REVEAL_GAP_TOP;
      room = Math.floor(band - panel);
    }
    const unstick = open && room < stageFloor(stage);
    cock?.classList.toggle("piano-unstick", unstick);
    return unstick ? Infinity : room;
  }

  /**
   * The least scroll that shows a box (top, height h) between coverBottom and
   * visualBottom. Negative scrolls up. A box taller than the band keeps its top.
   */
  function scrollDeltaToShow(top, h, coverBottom, visualBottom) {
    const slack = top - coverBottom;
    if (slack < 0) return slack;
    return Math.max(0, Math.min(top + h - visualBottom, slack));
  }

  /**
   * Scroll so `el` sits below everything stuck above it: the header rows and,
   * while it is sticky, the stage. The browser cannot do this for us. A box
   * the stage paints over still counts as inside the viewport, so neither
   * scrollIntoView("nearest") nor moving focus scrolls (WCAG 2.2 SC 2.4.11).
   * Scrolling the page never lifts content above chrome + stage height
   * without first sticking the stage there, so that line is the cover.
   */
  function revealBelowStickyRows(el, behavior = "instant") {
    const stage = document.getElementById("highway-stage");
    if (!el?.getBoundingClientRect || !stage) return;
    const { vh, offsetTop, safeBottom } = getViewportMetrics();
    const sticky = getComputedStyle(stage).position === "sticky";
    const cover =
      stickyChromeHeight() + (sticky ? stage.getBoundingClientRect().height : 0) + REVEAL_GAP_TOP;
    const r = el.getBoundingClientRect();
    const bottom = offsetTop + vh - REVEAL_GAP_BOTTOM - Math.max(0, safeBottom);
    const dy = scrollDeltaToShow(r.top, r.height, cover, bottom);
    if (Math.abs(dy) > 1) window.scrollBy({ top: dy, behavior });
  }

  /** Run `fn` once the panel's opening transition ends (or 400 ms, if none runs). */
  function afterPanelOpens(panel, fn) {
    let done = false;
    const onEnd = (e) => {
      if (e.target === panel && e.propertyName === "max-height") finish();
    };
    function finish() {
      if (done) return;
      done = true;
      panel.removeEventListener("transitionend", onEnd);
      fn();
    }
    panel.addEventListener("transitionend", onEnd);
    setTimeout(finish, 400);
  }

  /**
   * Visual bottom of the usable screen in viewport px (visualViewport may be
   * offset), above the statistics question when the EEA bar is up
   * (region-gate.js sets --region-consent-h on <html> while it is).
   */
  function stageVisualBottom() {
    const { vh, offsetTop } = getViewportMetrics();
    return offsetTop + vh - consentBarHeight();
  }

  /** Px the statistics question takes from the bottom of the screen while it is up. */
  function consentBarHeight() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--region-consent-h")) || 0;
  }

  /**
   * One fit of the stage to the screen, from scratch.
   * @param {HTMLElement} stage #highway-stage.
   */
  function fitStageOnce(stage) {
    // A refit measures layout; only explicit navigation may move the reader.
    syncStageInsets();
    const { vh, safeBottom } = getViewportMetrics();
    // Gap: short/landscape + safe-area (home indicator)
    const gap = (vh < 500 ? 12 : 8) + Math.max(0, safeBottom);
    const visualBottom = stageVisualBottom();
    const top = stageRestTop(stage, vh);
    const maxH = Math.max(120, Math.floor(visualBottom - top - gap));
    const pianoCap = fitStageBesidePiano(stage, visualBottom, safeBottom);
    const h = Math.min(preferredStageHeight(vh, maxH), pianoCap);
    stage.style.minHeight = "0";
    setStageHeight(stage, h, Math.min(maxH, pianoCap));
    clampStageToScreen(stage, visualBottom);
    // Rails re-measured at the fitted height, so mode-focus and the lanes
    // never run under Start/Mic (hit-target safety) or the top controls.
    syncStageInsets();
    fitStageGuide();
    keepStartOnScreen(stage, visualBottom);
    // Fitting the screen came first; the stage is never shorter than what is
    // on it, so a very small screen scrolls instead of losing its lanes.
    syncStageInsets();
  }

  /* —— Design: stage-relief ——
     What the stage gives up so that Detener stays on the page during a take.
     The stage is never shorter than its rails plus the lanes
     (growStageForContent), so when a rail gains a row at Empezar ("En vivo" is
     10 px wider than "Tiempo", and the tuning readout wraps under it) the
     stage grows past the page and takes Detener with it: 33 px under a
     375x629 iPhone mini in the song exercise. keepStartOnScreen cannot help:
     it looks at Empezar, and what it shrinks the content floor grows back.
     The one thing on the stage that is neither a control nor live is the
     coach strip's cue, the exercise's fixed sentence, on screen since the
     exercise opened: it yields (css [data-relief~="cue"], hidden to the eye,
     kept for screen readers) and comes back at the next fit that has room,
     which is at the latest the one after Detener. A rail also grows in the
     middle of a take (the tuning readout and the chord change width as one
     sings), so the rail observer asks the same question (reliefDueMidTake);
     once given up in a take the cue stays down, so it cannot flicker with
     the readout. docs/58-PHONE-FIT.md. */

  /** Every fit starts with all of the stage's content shown. */
  function clearStageRelief(stage) {
    stage.removeAttribute("data-relief");
  }

  /**
   * The screen Detener is judged against: its height and bottom edge in px, as
   * they are unzoomed. A reader who pinch-zooms sees a part of the page no
   * layout can serve (at twice the size, half of it), and the sentence they
   * zoomed in on must not be taken away for it.
   */
  function restScreen() {
    const { vh, offsetTop } = getViewportMetrics();
    const vv = window.visualViewport;
    const zoom = vv && vv.scale > 1.01 ? vv.scale : 1;
    return { vh: vh * zoom, bottom: (zoom > 1 ? vh * zoom : offsetTop + vh) - consentBarHeight() };
  }

  /**
   * True while a take's Detener ends under the screen. Judged where the stage
   * rests, which is the position it is sized for (stageRestTop): someone who
   * had scrolled a little when they pressed Empezar has Detener in view just
   * then, and at the top of the page it is under it for the rest of the take.
   * @param {HTMLElement} stage #highway-stage.
   */
  function stopUnderPage(stage) {
    return stopOverhang(stage) > 0;
  }

  /** Px by which a take's Detener ends under the screen at rest (2 px of margin included); 0 when it is on it. */
  function stopOverhang(stage) {
    const stop = document.getElementById("btn-practice-stop");
    if (!stop || stop.hidden) return 0;
    const b = stop.getBoundingClientRect();
    if (b.height < 1) return 0;
    const screen = restScreen();
    const restBottom = stageRestTop(stage, screen.vh) + (b.bottom - stage.getBoundingClientRect().top);
    return Math.max(0, restBottom - (screen.bottom - 2));
  }

  /**
   * Hide the coach strip's cue when Detener would otherwise be under the page;
   * a class lesson's strip, whose cue is the lesson's live instruction and not
   * a fixed sentence, scrolls inside the room that leaves Detener on it instead.
   * @param {HTMLElement} stage #highway-stage, just fitted.
   * @returns {boolean} True when something was given up, so the stage must be fitted again.
   */
  function applyStageRelief(stage) {
    if (!stopUnderPage(stage)) return relieveLanes(stage);
    if (cueOnStage()) {
      stage.setAttribute("data-relief", "cue");
      return true;
    }
    return relieveLessonStrip(stage);
  }

  /**
   * Under this many px between the rails the lanes are a stripe: two notes apart look like one. Not higher: at
   * 390x844 the top rail gains a row 6 s into a song and leaves 114, and the sentence must not go mid-song there.
   */
  const LANES_READABLE = 100;

  /** During a take, true when the note lanes show less than LANES_READABLE between the coach strip and the bottom rail. */
  function lanesSqueezed(stage) {
    // Zoomed in, a reader chose the part they see: nothing is taken from it (restScreen)
    if ((window.visualViewport?.scale || 1) > 1.01) return false;
    const stop = document.getElementById("btn-practice-stop");
    const lanes = document.getElementById("pitch-block");
    const rail = document.getElementById("hud-bottom-rail");
    if (!stop || stop.hidden || !rail || !lanes || lanes.hidden || !stage.contains(lanes)) return false;
    const top = lanes.getBoundingClientRect().top;
    const seen = rail.getBoundingClientRect().top - top;
    return lanes.getClientRects().length > 0 && seen < LANES_READABLE;
  }

  /** Detener is on the page but the lanes are squeezed: the fixed sentence, read before Empezar, gives them its lines. */
  function relieveLanes(stage) {
    if (!cueOnStage() || !lanesSqueezed(stage)) return false;
    stage.setAttribute("data-relief", "cue");
    return true;
  }

  /** The least a class lesson's strip keeps when it gives way: its title, step chips and a line of its cue. */
  const STRIP_RELIEF_MIN = 96;

  /**
   * A class lesson's strip (css/scenes/class.css, data-relief "strip") given a
   * height that ends Detener on the page: what it is over by, and no more. Its
   * steps change the strip's height during the take (step 1's demo line, step
   * 4's effort chips): at 375x629 in DejaVu Sans chord hold's strip grew from
   * 127 to 316 px at Empezar and Detener ended 0.3 px under the page (CI,
   * 2c6ab6e). Under STRIP_RELIEF_MIN the page scrolls instead, as a very small
   * screen does for its lanes.
   */
  function relieveLessonStrip(stage) {
    const coach = lessonStrip();
    if (!coach) return false;
    const cap = Math.floor(coach.getBoundingClientRect().height - stopOverhang(stage) - 1);
    if (cap < STRIP_RELIEF_MIN) return false;
    stage.style.setProperty("--coach-relief", `${cap}px`);
    stage.setAttribute("data-relief", "strip");
    return true;
  }

  /** The coach strip while it holds a class lesson's panel, else null. */
  function lessonStrip() {
    const coach = document.getElementById("stage-coach");
    return coach && !coach.hidden && coach.querySelector(".cls-panel") ? coach : null;
  }

  /** True while the coach strip's cue is on the stage, so there is something to give up. */
  function cueOnStage() {
    const cue = document.getElementById("mode-cue");
    return !!cue && !cue.hidden && cue.getBoundingClientRect().height >= 1;
  }

  /**
   * True when a rail that grew in the middle of a take has taken Detener under
   * the page and the cue has not been given up for it yet: time for a fit.
   * Where there is no cue (a picture's stage) a fit would change nothing, so
   * the observer goes on as it always has.
   */
  function reliefDueMidTake() {
    const stage = document.getElementById("highway-stage");
    if (!stage || stage.hasAttribute("data-relief") || !(cueOnStage() || lessonStrip())) return false;
    return stopUnderPage(stage) || (cueOnStage() && lanesSqueezed(stage));
  }

  function fitHighwayToViewport() {
    try {
      syncHeaderHeightVar();
      const stage = document.getElementById("highway-stage");
      if (!stage) return;
      clearStageRelief(stage);
      if (!document.body.classList.contains("view-exercise")) {
        clearStageFit(stage);
        return;
      }
      fitStageOnce(stage);
      if (applyStageRelief(stage)) fitStageOnce(stage);
      redrawPitchForStage();
    } catch {
      /* ignore */
    }
  }

  /** Fewest px of lanes a pitch stage keeps between its two rails. */
  const STAGE_MIN_LANES = 60;

  /**
   * Px a mode panel lacks to show what it holds whole. Only a box that clips (a
   * picture's panel) can lack any: a long step list's wrapper scrolls, by design.
   * @param {HTMLElement|null} wrap #mode-focus-panel.
   */
  function panelShortfall(wrap) {
    const cutOff = (el) =>
      el && /^(hidden|clip)$/.test(getComputedStyle(el).overflowY) ? el.scrollHeight - el.clientHeight : 0;
    return Math.max(cutOff(wrap), cutOff(wrap?.querySelector(".mode-panel")));
  }

  /**
   * Px the idle stage guide can hand back to the mode panel above it: its steps
   * and words, down to its "Ver todos los pasos" button, which stays (the guide
   * shows whole steps or just its button). Only a panel that grows into freed
   * room (a picture's, css: flex 1 1 0) takes them; a words-only panel keeps its
   * own height. While practising the guide holds the step the clock is on.
   * @param {HTMLElement|null} wrap #mode-focus-panel.
   */
  function guideYield(wrap) {
    const guide = $("#stage-guide");
    if (!guide || guide.hidden || guide.classList.contains("is-now") || !wrap) return 0;
    if (!(parseFloat(getComputedStyle(wrap).flexGrow) > 0)) return 0;
    const cs = getComputedStyle(guide);
    const bare =
      ($("#btn-stage-guide-more")?.offsetHeight || 0) +
      (parseFloat(cs.borderTopWidth) || 0) +
      (parseFloat(cs.borderBottomWidth) || 0);
    return Math.max(0, guide.offsetHeight - bare);
  }

  /**
   * The stage is sized to the screen, but never to less than it holds: its top
   * rail, its bottom rail and, between them, either lanes of STAGE_MIN_LANES or
   * a speaking exercise's mode panel with its words whole. On the smallest
   * phones (320x568) the rails alone take most of the screen, so the stage
   * grows past it and the page scrolls; anywhere the content fits, nothing
   * changes and the whole stage stays on one screen.
   * @param {HTMLElement} stage #highway-stage.
   * @param {number} railTop Px from the stage's top to the top rail's bottom.
   * @param {number} railBottom Px the bottom rail and its gap take from the stage's bottom.
   * @returns {boolean} True when the stage was made taller.
   */
  function growStageForContent(stage, railTop, railBottom) {
    // A screen on its side (500px or less high) keeps the stage on one screen:
    // growing it would push Start below the fold, and its rails fold and wrap
    // to fit (see the short-landscape rules in css).
    try {
      if (window.matchMedia("(max-height: 500px)").matches) return false;
    } catch {
      /* ignore */
    }
    const h = stage.getBoundingClientRect().height;
    let need = railTop + railBottom + STAGE_MIN_LANES;
    // A mode panel that is cut off with no way to scroll to the rest (a picture's
    // panel clips) gets the rows it lacks, once the stage guide under it has
    // given back all it can: the guide drops its steps, its words, then itself
    // (fitStageGuide) before the stage grows past the screen. At 1280x560 the
    // diction ladder's picture lacked 15 px while the guide held a step, and the
    // stage ran 3-7 px under the window's bottom edge.
    const focus = $("#mode-focus");
    if (focus && !focus.hidden) {
      const wrap = $("#mode-focus-panel");
      const over = panelShortfall(wrap) - guideYield(wrap);
      // A few px of padding or rounding is not a row of words cut off.
      if (over > 8) need = Math.max(need, h + over);
    }
    if (h >= need - 0.5) return false;
    const px = `${Math.ceil(need)}px`;
    stage.style.maxHeight = px;
    stage.style.height = px;
    return true;
  }

  /* —— Design: landscape-beside ——
     A phone on its side has a stage of about 230 px, 124 of them a two-row
     bottom rail (UIB-03), and the stage does not grow there: a picture under
     the status row got 55 px at 802x293 where its own minimum is 84, and was
     cut by 9 to 47 px in 15 exercises. The status row is a pill and a clock
     with ~590 px empty beside them, so css (exercise-viz.css, same name)
     starts a picture at the stage's top, beside the status corner. The
     breakpoint lives in the css alone; this says whether the corner is alone
     in its rail and where it ends. */

  /** Px between the status corner and a picture beside it. */
  const BESIDE_GAP = 6;

  /**
   * Where a picture may start beside the status corner: data-beside on the
   * stage, with --pic-t and --pic-l in px from its padding edge. Set only while
   * the corner is the one thing showing in the top rail; with anything else
   * there (or nothing) all three are removed and the stage is laid out as it
   * always was, the picture under the rail (--rail-t).
   * @param {HTMLElement} stage #highway-stage.
   * @param {DOMRect} sr The stage's box.
   * @param {{ el: Element, b: DOMRect }[]} shown The top rail's children that have a box.
   */
  function syncPictureInset(stage, sr, shown) {
    const alone = shown.length === 1 && shown[0].el.classList.contains("hud-tl");
    stage.toggleAttribute("data-beside", alone);
    if (!alone) {
      stage.style.removeProperty("--pic-t");
      stage.style.removeProperty("--pic-l");
      return;
    }
    // Measured after the attribute: with it the css may stack the corner, which narrows it.
    const corner = shown[0].el.getBoundingClientRect();
    const cs = getComputedStyle(stage);
    const top = corner.top - sr.top - (parseFloat(cs.borderTopWidth) || 0);
    const left = corner.right - sr.left - (parseFloat(cs.borderLeftWidth) || 0);
    stage.style.setProperty("--pic-t", `${Math.max(0, Math.round(top))}px`);
    stage.style.setProperty("--pic-l", `${Math.ceil(left) + BESIDE_GAP}px`);
  }

  /**
   * Place what sits between the stage's two rails from their measured edges.
   * The top rail (status, chords, score and, on a pitch exercise, the coach
   * strip) and the bottom rail (Start, mic, piano) change height as they wrap;
   * at a fixed 10% the top rail's second row covered the mode panel's title on
   * a phone, and the lanes ran under both rails.
   * Sets --rail-t (top rail's bottom edge) and --rail-h (bottom rail plus a gap)
   * on the stage. Returns true when either moved.
   */
  /**
   * The room between the coach strip's top and the bottom rail, for a strip
   * that scrolls inside (a class lesson on a phone on its side,
   * css/scenes/class.css --coach-max). A share of the height alone (52vh) ran
   * under the two-row rail at 568x320 and left the effort boxes under Detener.
   */
  function capCoachAboveRail(stage, rail) {
    const coach = document.getElementById("stage-coach");
    if (!coach || coach.hidden || !rail) return;
    const room = Math.floor(rail.getBoundingClientRect().top - coach.getBoundingClientRect().top - 6);
    const v = `${Math.max(80, room)}px`;
    if (stage.style.getPropertyValue("--coach-max") !== v) stage.style.setProperty("--coach-max", v);
  }

  function syncStageInsets() {
    try {
      const stage = document.getElementById("highway-stage");
      if (!stage || !document.body.classList.contains("view-exercise")) return false;
      const sr = stage.getBoundingClientRect();
      if (sr.height < 1) return false;
      let railBottom = 0;
      const shown = [];
      [...(document.getElementById("hud-top-rail")?.children || [])].forEach((el) => {
        const b = el.getBoundingClientRect();
        if (!b.height) return;
        railBottom = Math.max(railBottom, b.bottom - sr.top);
        shown.push({ el, b });
      });
      syncPictureInset(stage, sr, shown);
      const rail = document.getElementById("hud-bottom-rail");
      capCoachAboveRail(stage, rail);
      const rh = Math.ceil(rail?.getBoundingClientRect().height || 0);
      // +12px gap so mode-focus bottom stays above rail top
      const clear = Math.max(72, rh + 12 + Math.min(12, getViewportMetrics().safeBottom));
      const t = `${Math.ceil(railBottom) + 4}px`;
      const b = `${clear}px`;
      const moved =
        stage.style.getPropertyValue("--rail-t") !== t || stage.style.getPropertyValue("--rail-h") !== b;
      stage.style.setProperty("--rail-t", t);
      stage.style.setProperty("--rail-h", b);
      const grew = growStageForContent(stage, Math.ceil(railBottom) + 4, clear);
      return moved || grew;
    } catch {
      return false;
    }
  }

  /**
   * Show as many of the guide's steps as fit under the mode panel, whole: a
   * clipped box cut a step through the middle of a line, and below ~90px the
   * box used to vanish and leave an empty band. When no step fits, the button
   * to all the steps still does. While practising it holds one step, so it
   * only needs room for that.
   */
  function fitStageGuide() {
    const guide = $("#stage-guide");
    // dataset.on, not .hidden: a rotate back into portrait must be able to
    // bring the guide back after a short viewport hid it.
    if (!guide || guide.dataset.on !== "1") return;
    const focus = $("#mode-focus");
    if (!focus || focus.hidden) return;
    const live = guide.classList.contains("is-now");
    const head = $("#stage-guide-k");
    const list = $("#stage-guide-steps");
    const items = $$("#stage-guide-steps li", guide);
    items.forEach((li) => (li.hidden = false));
    if (head) head.hidden = live;
    if (list) list.hidden = live;
    guide.classList.remove("is-bare");
    guide.hidden = false;
    const room = guideRooms(focus, $("#mode-focus-panel"));
    const fits = (px) => guide.scrollHeight <= px + 1;
    if (!live) trimIdleGuide(guide, items, () => fits(room.whole));
    // Its button stays wherever it fits beside the picture as it is; the stage
    // grows for the rest of the picture where the screen allows
    // (growStageForContent).
    guide.hidden = !fits(room.left);
  }

  /**
   * Px the stage guide may take under the mode panel: `left`, beside the panel
   * as it is, and `whole`, beside the panel with what it needs to show whole.
   * Steps are kept only within `whole`: a picture's panel shrinks beside a
   * guide that holds steps, so measured against `left` the guide always
   * "fitted" and the picture was the one cut.
   * @param {HTMLElement} focus #mode-focus.
   * @param {HTMLElement|null} panel #mode-focus-panel.
   * @returns {{ left: number, whole: number }}
   */
  function guideRooms(focus, panel) {
    const cs = getComputedStyle(focus);
    const px = (v) => parseFloat(v) || 0;
    const shown = !!(panel && panel.offsetHeight);
    const box = focus.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
    const left = Math.floor(box - (shown ? panel.offsetHeight + px(cs.rowGap) : 0));
    return { left, whole: left - (shown ? panelShortfall(panel) : 0) };
  }

  /** Idle: drop steps from the end, then the words; "Ver todos los pasos" still opens the rest. */
  function trimIdleGuide(guide, items, fits) {
    for (let i = items.length - 1; i > 0 && !fits(); i--) items[i].hidden = true;
    const head = $("#stage-guide-k");
    const list = $("#stage-guide-steps");
    if (!fits() && head && list) {
      head.hidden = true;
      list.hidden = true;
      guide.classList.add("is-bare");
    }
  }


  /**
   * The guide's heading. A prepared routine can give a step less time than its
   * own steps describe (diction's "the same page for 5 minutes" in a 1:45
   * step), so there the heading says the time this routine gives it, which is
   * the time on the clock beside it.
   */
  function stageGuideLabel() {
    const total = state.timer.total;
    const short = state.structured && !state.microSession && total > 0 && total < getExerciseTargetSec(state.exercise);
    if (!short) return tt("ex.stageGuideLabel");
    return tt("ex.stageGuideRoutine", { time: formatTime(total).replace(/^0(\d:)/, "$1") });
  }

  /**
   * The stage guide while practising: the step the clock has reached, "Ahora ·
   * paso 2 de 5", moving on as the time runs. The steps used to disappear at
   * Start and leave the middle of the stage empty. Idle, it lists the first
   * steps again. Cheap enough for every timer tick: it redraws on a change.
   * @param {boolean} [force] redraw even if the step is the same (new exercise, language)
   */
  function syncStageNow(force) {
    const wrap = $("#stage-guide");
    if (!wrap || wrap.dataset.on !== "1") return;
    const steps = state.stageSteps || [];
    const t = state.timer;
    const live = !!state.practiceLive && t.total > 0 && steps.length > 0;
    const idx = live
      ? Math.min(steps.length - 1, Math.floor(Math.max(0, t.total - t.remaining) / (t.total / steps.length)))
      : -1;
    const key = live ? String(idx) : "idle";
    if (!force && wrap.dataset.now === key) return;
    wrap.dataset.now = key;
    wrap.classList.toggle("is-now", live);
    // The step lives in its own polite live region, number and text together;
    // the idle list around it stays silent while it is refitted.
    const now = $("#stage-guide-now");
    if (now) {
      now.hidden = !live;
      $("#stage-now-k").textContent = live ? tt("ex.stageNow", { n: idx + 1, total: steps.length }) : "";
      $("#stage-now-t").textContent = live ? steps[idx] : "";
    }
    $("#stage-guide-k").textContent = stageGuideLabel();
    $("#btn-stage-guide-more").hidden = live;
    // Heading and list: fitStageGuide shows them idle, as room allows
    fitStageGuide();
  }

  /** Re-place the lanes and the guide whenever a rail changes height (wrap, live HUD, cue). */
  function watchStageRails() {
    if (typeof ResizeObserver !== "function") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const moved = syncStageInsets();
        fitStageGuide();
        if (!moved) return;
        // Design: stage-relief. The fit redraws the lanes itself.
        if (reliefDueMidTake()) {
          fitHighwayToViewport();
          return;
        }
        try {
          if (state.pitchViz && !$("#pitch-block")?.hidden) {
            if (!state.practiceLive && typeof state.pitchViz.redrawIdle === "function") {
              state.pitchViz.redrawIdle();
            } else {
              state.pitchViz._resize?.();
            }
          }
        } catch {
          /* ignore */
        }
      });
    });
    ["hud-top-rail", "hud-bottom-rail", "mode-focus-panel"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) ro.observe(el);
    });
    // A picture that sits beside the status corner follows it when its word
    // changes width (design: landscape-beside); the rail's own box does not move.
    const corner = $("#hud-top-rail > .hud-tl");
    if (corner) ro.observe(corner);
    // "🎹 Piano ▾" drops its word when it would take a row of its own.
    // Measured a frame later, as the header's title is: dropping the word
    // resizes the very box this observer reports on, which Chrome flags as a
    // "ResizeObserver loop" when done inside the callback.
    const opts = $("#piano-mini-opts");
    if (opts) {
      let lastW = 0;
      let optsRaf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(optsRaf);
        optsRaf = requestAnimationFrame(() => {
          const w = Math.round(opts.getBoundingClientRect().width);
          if (w === lastW) return;
          lastW = w;
          fitPianoWord();
        });
      }).observe(opts);
    }
    // On a phone on its side the banner's Pausar and Terminar sit in the
    // exercise header's row, which keeps their width free (design: landscape).
    const ctl = $("#session-banner .controls-row");
    if (ctl) {
      let ctlRaf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(ctlRaf);
        ctlRaf = requestAnimationFrame(() => {
          const w = Math.ceil(ctl.getBoundingClientRect().width);
          if (w) document.body.style.setProperty("--session-ctl-w", `${w}px`);
        });
      }).observe(ctl);
    }
  }

  /**
   * Where an exercise's mode panel mounts; both places are on the stage. A
   * pitch exercise's mode rides with its cue in the strip under the top
   * controls (#stage-coach, design: coach-strip); any other exercise's sits in
   * the middle of the stage, above the guide. A mode empties what it mounts
   * into, hence the inner panel.
   */
  function modeMountTarget(profile) {
    if (profile.showPitch) return $("#mode-hud");
    return $("#mode-focus-panel") || $("#mode-focus");
  }

  /** Debounced fit for resize / visualViewport / orientation / fullscreen */
  let _fitHighwayTimer = null;
  function scheduleFitHighway() {
    if (_fitHighwayTimer) clearTimeout(_fitHighwayTimer);
    _fitHighwayTimer = setTimeout(() => {
      _fitHighwayTimer = null;
      fitHighwayToViewport();
    }, 50);
  }

  /* —— Design: phone-header ——
     On a phone the header is one row: the sections, then "Más", which opens
     Pro, Cuenta, idioma and Tour. They are the same buttons with the same
     handlers; below 640px CSS turns their row into this menu. */

  function headerMenuOpen() {
    return $("#btn-more")?.getAttribute("aria-expanded") === "true";
  }

  function setHeaderMenu(open, opts = {}) {
    const btn = $("#btn-more");
    const menu = $("#header-utils");
    if (!btn || !menu) return;
    btn.setAttribute("aria-expanded", String(open));
    menu.classList.toggle("is-open", open);
    if (!open && opts.focus) btn.focus();
  }

  function bindHeaderMenu() {
    const btn = $("#btn-more");
    const menu = $("#header-utils");
    if (!btn || !menu) return;
    btn.addEventListener("click", () => setHeaderMenu(!headerMenuOpen()));
    // Choosing an item closes the menu and its own handler still runs. Focus
    // moves to "Más" first (capture phase, before that handler), so a dialog
    // the item opens hands focus back to a button that is still on screen.
    menu.addEventListener(
      "click",
      (e) => {
        if (!headerMenuOpen() || !e.target.closest("button, a")) return;
        btn.focus({ preventScroll: true });
        setHeaderMenu(false);
      },
      true
    );
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !headerMenuOpen()) return;
      e.preventDefault();
      setHeaderMenu(false, { focus: true });
    });
    document.addEventListener("click", (e) => {
      if (headerMenuOpen() && !btn.contains(e.target) && !menu.contains(e.target)) setHeaderMenu(false);
    });
    // Tabbing out of the menu leaves it closed rather than open behind the page.
    menu.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== btn) setHeaderMenu(false);
    });
    // Wider than a phone the items are a plain row again; nothing is "open".
    window.matchMedia?.("(max-width: 640px)")?.addEventListener?.("change", () => setHeaderMenu(false));
    bindHelpMenu();
  }

  /* On a laptop the tour and the guide fold into "Ayuda ▾" (css: one-header). */
  function setHelpMenu(open, opts = {}) {
    const btn = $("#btn-help");
    const items = $("#header-help-items");
    if (!btn || !items) return;
    btn.setAttribute("aria-expanded", String(open));
    items.classList.toggle("is-open", open);
    if (!open && opts.focus) btn.focus();
  }

  function bindHelpMenu() {
    const btn = $("#btn-help");
    const items = $("#header-help-items");
    if (!btn || !items) return;
    const isOpen = () => btn.getAttribute("aria-expanded") === "true";
    btn.addEventListener("click", () => setHelpMenu(!isOpen()));
    items.addEventListener(
      "click",
      (e) => {
        if (!isOpen() || !e.target.closest("button, a")) return;
        btn.focus({ preventScroll: true });
        setHelpMenu(false);
      },
      true
    );
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !isOpen()) return;
      e.preventDefault();
      setHelpMenu(false, { focus: true });
    });
    document.addEventListener("click", (e) => {
      if (isOpen() && !btn.contains(e.target) && !items.contains(e.target)) setHelpMenu(false);
    });
    items.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !items.contains(e.relatedTarget) && e.relatedTarget !== btn) setHelpMenu(false);
    });
    window.matchMedia?.("(min-width: 641px) and (max-width: 1099px)")?.addEventListener?.("change", () => setHelpMenu(false));
    // The title's size moves with everything in the row (a name, the plan, the
    // language), so it is the one thing to watch. Measured a frame later, so
    // folding never resizes what the observer is reporting on.
    const title = $("#brand-title");
    if (title && window.ResizeObserver) {
      let queued = false;
      new ResizeObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          fitHeaderHelp();
        });
      }).observe(title);
    }
  }

  /*
   * Wider than a laptop the tour and the guide sit in the header's row. A long
   * name beside "Pro · termina en 10 días" left the title three lines tall
   * there, so the row folds them into "Ayuda ▾" as a laptop does (css:
   * help-fold). Measured unfolded each time, so a shorter row unfolds again.
   */
  function fitHeaderHelp() {
    const header = $("header.app-header");
    const title = $("#brand-title");
    if (!header || !title) return;
    const was = header.classList.contains("help-fold");
    // Unfolded before measuring, always. Deleting this line survives the suite
    // on purpose: measuring while folded only disagrees with measuring unfolded
    // for titles in the narrow band where the room the two links vacate decides
    // the wrap, and the width of that band is a property of the browser's text
    // metrics rather than of this code. A case pinned to it would pass on one
    // machine and fail on another, which is the exact fault that got the test
    // above rewritten, so the redundancy is left unasserted and recorded here.
    header.classList.remove("help-fold");
    let fold = false;
    if (window.matchMedia?.("(min-width: 1100px)")?.matches) {
      const range = document.createRange();
      range.selectNodeContents(title);
      const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.bottom)));
      fold = lines.size > 2;
    }
    header.classList.toggle("help-fold", fold);
    if (was && !fold) setHelpMenu(false);
  }

  /** Paint the header nav so the current section is always identifiable. */
  function syncHeaderNav(name) {
    const current = name === "exercise" ? "home" : name;
    $$("#header-nav .nav-link").forEach((link) => {
      const on = link.dataset.view === current;
      link.classList.toggle("active", on);
      if (on) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  /* —— Addresses: every view has one, so Back, reload and a shared link work ——
     #plan, #historial and #ejercicio/<id>; Practicar is the bare address. The
     browser's Back runs the same code as the buttons (onRoute), so leaving a
     started exercise still asks first. Leaving an exercise for the place it
     was opened from steps the history back instead of adding an entry, so the
     phone's Back from Practicar still leaves the site rather than reopening
     the exercise. */
  const route = {
    ready: false,
    silent: 0,
    backTo: null,
    pendingBack: false,
    pendingTimer: 0,
    leftY: 0,
    reopening: false,
    restoring: false
  };

  /** Ends the restore in progress, if any (see restoreY). */
  let stopRestore = null;

  /**
   * Put a page back at y once it is long enough to be there. Historial reads
   * its list first and Practicar draws its lower sections over the next
   * frames, so one scroll right after the render was clamped to the short
   * page and then left behind by what arrived. Scrolls on each frame until the
   * page is within 2px of y or 2 seconds have passed, and gives way at the
   * learner's first wheel, touch, key or pointer press: a page that fights
   * the person reading it is worse than one that never restored.
   */
  function restoreY(y, drawn) {
    if (stopRestore) stopRestore();
    if (!(y > 0)) return;
    const quit = new AbortController();
    let over = false;
    const finish = () => {
      if (over) return;
      over = true;
      quit.abort();
      if (stopRestore === finish) {
        stopRestore = null;
        route.restoring = false;
      }
    };
    stopRestore = finish;
    route.restoring = true;
    ["wheel", "touchstart", "keydown", "pointerdown"].forEach((ev) =>
      window.addEventListener(ev, finish, { once: true, passive: true, signal: quit.signal })
    );
    Promise.resolve(drawn)
      .catch(() => {})
      .then(() => {
        if (over) return;
        const t0 = performance.now();
        const step = () => {
          if (over) return;
          window.scrollTo({ top: y, behavior: "instant" });
          if (Math.abs(window.scrollY - y) <= 2 || performance.now() - t0 > 2000) finish();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
  }

  /**
   * Keyboard focus the browser scrolled to the top edge of the page lands
   * under the sticky header (Shift+Tab put catalogue cards and "Ver otros 11"
   * there, hidden). One frame after a keyboard focus, move the page down by
   * what the header covers. The header's own controls, dialogs, the tour and
   * the exercise view (its stage is sized to the screen) are left alone, so
   * focus returning to the header never scrolls the page. A root
   * scroll-padding was tried first and rejected: it scrolled the page whenever
   * focus went back to the header's tour button.
   */
  function keepFocusClearOfHeader() {
    document.addEventListener("focusin", (e) => {
      const el = e.target;
      if (!(el instanceof Element) || document.body.classList.contains("view-exercise")) return;
      if (el.closest(".app-header, #tour-root, .modal-overlay, [role='dialog'], .region-consent")) return;
      let keyboard = true;
      try {
        keyboard = el.matches(":focus-visible");
      } catch {
        /* an old browser: treat it as the keyboard */
      }
      if (!keyboard) return;
      requestAnimationFrame(() => {
        if (document.activeElement !== el) return;
        const hdr = document.querySelector(".app-header")?.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        if (!hdr || !hdr.height || !r.height) return;
        if (r.top < hdr.bottom && r.bottom > 0) {
          window.scrollBy({ top: r.top - hdr.bottom - 8, behavior: "instant" });
        }
      });
    });
  }

  function hashFor(name) {
    if (name === "plan") return "#plan";
    if (name === "history") return "#historial";
    if (name === "exercise" && state.exercise) return `#ejercicio/${state.exercise.id}`;
    return "";
  }

  /** What an address asks for, or null for the bare page and any hash this file does not own (#staff). */
  function parseRoute(hash) {
    const m = /^#(plan|historial|ejercicio\/([\w-]+))$/.exec(hash || "");
    if (!m) return null;
    if (m[1] === "plan") return { type: "plan" };
    if (m[1] === "historial") return { type: "history" };
    return { type: "exercise", id: m[2] };
  }

  /**
   * A view's history entry. An exercise's says whether it was open as a step
   * of the guided session, which its address alone does not (guidedStep).
   */
  function routeEntry(name) {
    return name === "exercise" ? { vt: name, guided: !!state.structured } : { vt: name };
  }

  /**
   * An exercise's entry also keeps where it was opened from: the address
   * (`from`) and the card or page to land on (`origin`). They live in memory
   * too, but a reload drops the memory, and without them the way back from
   * the reloaded exercise had nowhere to go.
   */
  function exerciseEntry(backTo) {
    return { ...routeEntry("exercise"), from: backTo ?? null, origin: state.exOrigin || null };
  }

  /**
   * Whether an exercise an address reopens (a reload, Forward) is the guided
   * session's current step. Reopened as a single exercise it had no
   * "Siguiente", the catalog's timer, and finishing it did not move the
   * routine on. One opened from the catalog says so in its entry and stays
   * single.
   */
  function guidedStep(id) {
    if (history.state?.guided === false) return false;
    const s = VTSession.get();
    return !!(s && s.status !== "completed" && s.order?.length && VTSession.currentExerciseId() === id);
  }

  /** Where the way back from an exercise leads. After a reload only the exercise's own entry still knows the way back. */
  function exerciseBackTo() {
    const entryFrom = history.state?.vt === "exercise" && typeof history.state.from === "string" ? history.state.from : null;
    return route.backTo ?? entryFrom;
  }

  /**
   * The history step for a move from `prev` to `name`: back one entry, one
   * entry replaced, or one added. Throws where addresses cannot be written
   * (writeRoute catches it).
   */
  function stepRouteHistory(name, prev, want, url, backTo) {
    if (prev === "exercise" && name !== "exercise" && backTo === want) {
      // Back to where the exercise was opened from: the entry is already
      // there, one step back. The URL follows when popstate arrives.
      route.backTo = null;
      route.pendingBack = true;
      clearTimeout(route.pendingTimer);
      route.pendingTimer = setTimeout(() => {
        route.pendingBack = false;
      }, 1500);
      history.back();
    } else if (prev === "exercise") {
      // One exercise to the next, or out to somewhere else: one entry.
      history.replaceState(name === "exercise" ? exerciseEntry(backTo) : routeEntry(name), "", url);
      if (name !== "exercise") route.backTo = null;
    } else {
      if (name === "exercise") route.backTo = hashFor(prev);
      history.pushState(name === "exercise" ? exerciseEntry(route.backTo) : routeEntry(name), "", url);
    }
  }

  function writeRoute(name, prev) {
    if (!route.ready || route.silent || route.pendingBack) return;
    const want = hashFor(name);
    if ((location.hash || "") === want || (!want && !parseRoute(location.hash))) return;
    const url = want || location.pathname + location.search;
    const backTo = exerciseBackTo();
    try {
      // The page you leave keeps its scroll position, for when Back returns to it.
      if (prev && prev !== "exercise") history.replaceState({ ...(history.state || {}), y: route.leftY }, "");
      stepRouteHistory(name, prev, want, url, backTo);
    } catch {
      /* file:// or a sandboxed frame: the views still work without addresses */
    }
  }

  function routeMatchesView(t) {
    if (!t) return state.view === "home";
    if (t.type === "exercise") return state.view === "exercise" && state.exercise?.id === t.id;
    return state.view === t.type;
  }

  /**
   * The address of the page that is showing, in place of one that names
   * nothing (an exercise that does not exist): Back and a reload then agree
   * with the screen. The entry keeps its scroll.
   */
  function showShownAddress() {
    try {
      history.replaceState(
        { ...(state.view === "exercise" ? exerciseEntry(route.backTo) : routeEntry(state.view)), y: history.state?.y },
        "",
        hashFor(state.view) || location.pathname + location.search
      );
    } catch {
      /* file:// or a sandboxed frame */
    }
  }

  /**
   * Our own history.back(): the view already changed. Anything opened
   * while it was on its way gets its address now. The entry it landed on
   * still holds the place the page had before it was left, and the page may
   * be somewhere else now ("← Practicar" from a routine shows Practicar at its
   * top): it is told where the page is, or the next reload jumps to the old
   * place. A scroll still on its way (back to the card) writes its own end.
   */
  function settleOwnBack() {
    route.pendingBack = false;
    clearTimeout(route.pendingTimer);
    if (!routeMatchesView(parseRoute(location.hash))) writeRoute(state.view, null);
    else if (state.view !== "exercise" && !route.restoring) {
      try {
        history.replaceState({ ...(history.state || {}), y: Math.round(window.scrollY) }, "");
      } catch {
        /* file:// or a sandboxed frame */
      }
    }
  }

  /**
   * Back or Forward with the leave question open answers it "Seguir
   * practicando", as Escape does: the exercise and its take stay, and so
   * does its address. When the question came from an earlier Back, that
   * Back's own "Seguir aquí" (keepStayedExerciseAddress) sees the address
   * back and adds none.
   */
  function answerLeavePromptStay() {
    $("#leave-cancel")?.click();
    if (!routeMatchesView(parseRoute(location.hash))) {
      try {
        history.pushState(exerciseEntry(route.backTo), "", hashFor("exercise"));
      } catch {
        /* ignore */
      }
    }
  }

  /** What is open over the page closes before the page under it changes. */
  function closeOverPageForRoute() {
    setHeaderMenu(false);
    if ($("#pricing-modal") && !$("#pricing-modal").hidden) closePricing();
    if ($("#account-modal") && !$("#account-modal").hidden) closeAccount();
    // The page under them is changing: the other dialogs close unanswered, as
    // their own "Ahora no" does, so none is left holding the keyboard over a
    // page it was not opened on.
    window.VTTour?.closeMicPrimer?.();
    closeReminders();
    window.VTLoop?.closeDialogs?.();
    // A check left by Back keeps nothing (js/pitch-check-ui.js)
    window.VTPitchCheckUI?.close?.();
  }

  /** Forward into the exercise you just left: same way back as before. */
  function reopenRoutedExercise(id) {
    route.reopening = true;
    try {
      if (findExercise(id)) openExercise(id, guidedStep(id));
      else showShownAddress();
    } finally {
      route.reopening = false;
    }
  }

  /** Where an address other than an exercise's leads: Practicar from a catalog card goes back to that card. */
  function routeDestination(t, fromExercise) {
    return t ? { type: t.type } : { type: "home", restore: fromExercise && state.exOrigin?.catalog ? state.exOrigin : null };
  }

  /** "Seguir aquí": the exercise stays, so its address comes back, once. */
  function keepStayedExerciseAddress(left) {
    if (!left && state.view === "exercise" && !routeMatchesView(parseRoute(location.hash))) {
      route.silent -= 1;
      try {
        history.pushState(exerciseEntry(route.backTo), "", hashFor("exercise"));
      } catch {
        /* ignore */
      }
      route.silent += 1;
    }
  }

  function showRoutedPage(dest) {
    const drawn = navigateDestination(dest);
    // Back to a page you scrolled: the same place on it, and again once it
    // is drawn (Historial reads its list first).
    const y = history.state?.y;
    if (y) {
      window.scrollTo({ top: y, behavior: "instant" });
      restoreY(y, drawn);
    }
  }

  async function onRoute() {
    if (route.pendingBack) {
      settleOwnBack();
      return;
    }
    if (state.leavePromptOpen && state.view === "exercise") {
      answerLeavePromptStay();
      return;
    }
    const t = parseRoute(location.hash);
    // The tour shows pages without addresses of their own, so Back can land on
    // the very page it is showing: close it first, then compare (ending it
    // puts the page it opened on back).
    if (window.VTTour?.isActive?.()) window.VTTour.end?.(false);
    if (routeMatchesView(t)) return;
    closeOverPageForRoute();
    route.silent += 1;
    try {
      if (t?.type === "exercise") {
        reopenRoutedExercise(t.id);
        return;
      }
      const fromExercise = state.view === "exercise";
      const dest = routeDestination(t, fromExercise);
      if (fromExercise) {
        const left = await leaveExercise(dest);
        keepStayedExerciseAddress(left);
      } else {
        showRoutedPage(dest);
      }
    } finally {
      route.silent -= 1;
    }
  }

  /** Open whatever the address names, once, when the page loads. */
  function applyInitialRoute() {
    try {
      // The views scroll themselves (setView, returnToCatalog, onRoute); the
      // browser's own restoring fought them.
      history.scrollRestoration = "manual";
    } catch {
      /* ignore */
    }
    let t = parseRoute(location.hash);
    // An address for no exercise opens Practicar, so it says Practicar.
    if (t?.type === "exercise" && !findExercise(t.id)) {
      showShownAddress();
      t = null;
    }
    let drawn = null;
    if (t?.type === "plan") renderPlan();
    else if (t?.type === "history") drawn = renderHistory();
    else if (t?.type === "exercise") forceOpenExercise(t.id, guidedStep(t.id));
    // A reload (or the way back from another page) comes back where it was.
    if (t?.type !== "exercise") restoreY(history.state?.y, drawn);
    route.ready = true;
    window.addEventListener("popstate", () => {
      onRoute();
    });
    // The place on a page is kept in its history entry as the learner scrolls
    // and as the page is left, so a reload or a Back from another page has it.
    const keepY = () => {
      try {
        if (state.view === "exercise" || route.restoring || route.pendingBack || window.VTTour?.isActive?.()) return;
        history.replaceState({ ...(history.state || {}), y: Math.round(window.scrollY) }, "");
      } catch {
        /* file:// or a sandboxed frame */
      }
    };
    let keepTimer = 0;
    window.addEventListener(
      "scroll",
      () => {
        clearTimeout(keepTimer);
        keepTimer = setTimeout(keepY, 250);
      },
      { passive: true }
    );
    window.addEventListener("pagehide", keepY);
    keepFocusClearOfHeader();
  }

  /**
   * Whether a click on a footer language link is the language button's choice:
   * a plain press of the main button, with the strings there to switch to. A
   * click for a new tab or window (Ctrl or Cmd, Shift, Alt to download, any
   * other button) is the browser's.
   */
  function switchesInPlace(e) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    return typeof window.VTI18n?.setLang === "function";
  }

  /**
   * On an exercise the header's guide opens beside it, as the exercise's own
   * guide link does: leaving the tab mid-take dropped the take and its
   * rating without the app's own question.
   */
  function syncHeaderGuideTarget(name) {
    const guide = $("#link-guide");
    if (guide && name === "exercise") {
      guide.target = "_blank";
      guide.rel = "noopener";
    } else if (guide) {
      guide.removeAttribute("target");
      guide.removeAttribute("rel");
    }
  }

  function renderViewAd(slot) {
    try {
      window.VTAds?.renderSlot?.(slot);
    } catch {
      /* ignore */
    }
  }

  function clearViewAds() {
    try {
      window.VTAds?.clearSlot?.(document.getElementById("ad-slot-home"));
      window.VTAds?.clearSlot?.(document.getElementById("ad-slot-history"));
    } catch {
      /* ignore */
    }
  }

  function setView(name) {
    const prev = state.view;
    if (name !== "exercise") cancelPendingOpen();
    route.leftY = window.scrollY;
    // A restore belongs to the page it was started for.
    if (prev !== name && stopRestore) stopRestore();
    state.view = name;
    $$(".view").forEach((v) => v.classList.remove("active"));
    const map = {
      home: "#view-home",
      exercise: "#view-exercise",
      history: "#view-history",
      plan: "#view-plan"
    };
    const target = $(map[name]);
    if (target) target.classList.add("active");
    document.body.classList.toggle("view-exercise", name === "exercise");
    syncHeaderGuideTarget(name);
    syncHeaderNav(name);
    setHeaderMenu(false);
    setHelpMenu(false);
    writeRoute(name, prev);
    // A new page starts at its top; the exercise scrolls itself, and a return
    // to the catalog puts you back at your card (returnToCatalog).
    if (prev !== name && name !== "exercise") window.scrollTo({ top: 0, behavior: "instant" });
    if (name !== "exercise") {
      document.body.classList.remove("practice-live");
      hideStepDone();
      clearRestStop();
    }
    syncHeaderHeightVar();
    updateSessionBanner();
    if (name === "exercise") {
      requestAnimationFrame(() => fitHighwayToViewport());
      setTimeout(fitHighwayToViewport, 80);
    } else {
      fitHighwayToViewport(); // clears inline sizes off exercise
    }
    if (name === "home") {
      renderValuePulse();
      renderRetentionChrome();
      renderNextStepCard();
      renderViewAd("home");
    }
    if (name === "history") renderViewAd("history");
    if (name === "exercise") {
      // Never show home/history ads on exercise; clear post-session until complete
      clearViewAds();
    }
  }

  function setTab(tab) {
    state.tab = tab;
    $$(".tab").forEach((t) => {
      t.classList.toggle("active", t.dataset.tab === tab);
      t.setAttribute("aria-selected", String(t.dataset.tab === tab));
    });
    const settings = VTStorage.getSettings();
    settings.lastTab = tab;
    VTStorage.setSettings(settings);
    renderExerciseList();
    setView("home");
  }

  /** Total saved sessions across all exercises (for first-win loop). */
  function totalSessionsSaved() {
    const prog = VTStorage.getProgress() || {};
    return Object.values(prog).reduce((n, row) => n + (Number(row?.completedCount) || 0), 0);
  }

  /** Rated takes (not the ones kept automatically), counted up to 2. */
  function ratedSessionsSaved() {
    const prog = VTStorage.getProgress() || {};
    let n = 0;
    for (const row of Object.values(prog)) {
      for (const h of row?.history || []) {
        if (h && !h.auto) n += 1;
        if (n > 1) return n;
      }
    }
    return n;
  }

  /**
   * Next best exercise for habit path (UI research: small next action).
   * Prefer structured current → incomplete basic → first list item.
   */
  function suggestNextExercise(opts = {}) {
    const excludeId = opts.excludeId || null;
    const s = VTSession.get();
    if (s && s.status !== "completed" && s.order?.length) {
      const cur = VTSession.currentExerciseId();
      if (cur && cur !== excludeId) {
        const ex = findExercise(cur);
        if (ex) return { ex, reason: "structured" };
      }
    }
    if (shouldSuggestDaily()) {
      const d = dailySession();
      const first = findExercise(d.order[0]);
      if (first && first.id !== excludeId) return { ex: first, reason: "daily" };
    }
    const progress = VTStorage.getProgress() || {};
    const list = VT_EXERCISES[state.tab] || [];
    const basic = list.filter((e) => (e.tier || "basic") === "basic");
    const pick =
      basic.find((e) => e.id !== excludeId && !(progress[e.id]?.completedCount)) ||
      list.find((e) => e.id !== excludeId && !(progress[e.id]?.completedCount)) ||
      basic.find((e) => e.id !== excludeId) ||
      list.find((e) => e.id !== excludeId) ||
      list[0];
    if (!pick) return null;
    return { ex: pick, reason: progress[pick.id]?.completedCount ? "repeat" : "new" };
  }

  /* —— Prepared daily session (class sequence, one press) —— */

  /** The daily session definition, or null when the catalog has none. */
  function dailySession() {
    const d = window.VT_DAILY_SESSION;
    const order = d && window.VT_STRUCTURED?.[d.id];
    return d && order?.length ? { def: d, order } : null;
  }

  /**
   * The daily session is the recommendation on the singing track whenever no
   * guided session is already open: the whole point of it is that the user
   * never has to browse and pick. Vocal keeps the per-exercise suggestion.
   */
  function shouldSuggestDaily() {
    if (state.tab !== "singing") return false;
    const s = VTSession.get();
    if (s && s.status !== "completed" && s.order?.length) return false;
    return !!dailySession();
  }

  /** Start the daily class session from step one (switches to Canto if needed). */
  function startDaily() {
    const d = dailySession();
    if (!d) return null;
    if (state.tab !== d.def.track) setTab(d.def.track);
    return startStructured("daily");
  }

  function findExercise(id) {
    for (const track of ["vocal", "singing"]) {
      const hit = (VT_EXERCISES[track] || []).find((e) => e.id === id);
      if (hit) return hit;
    }
    return null;
  }

  function renderNextStepCard() {
    const card = $("#next-step-card");
    const titleEl = $("#next-step-title");
    const whyEl = $("#next-step-why");
    const btn = $("#btn-next-step");
    if (!card || !titleEl || !btn) return;
    // Hide on empty catalog
    const sug = suggestNextExercise();
    // Once there is a day sung, today's basics are the recommendation: the
    // loop writes the panel (js/daily-loop.js). An open guided session keeps
    // its own copy below.
    if (window.VTLoop?.renderHome?.()) {
      renderTourInvite();
      return;
    }
    if (!sug?.ex) {
      card.hidden = true;
      delete card.dataset.loop;
      return;
    }
    card.hidden = false;
    // The loop may have left the CTA quiet ("done for today"); this panel has one primary.
    btn.classList.add("btn-practice");
    btn.classList.remove("btn-ghost");
    card.classList.remove("is-done");
    delete card.dataset.loop;
    const daily = sug.reason === "daily";
    const d = daily ? dailySession() : null;
    if (daily && d) {
      // The card names the session, not its first exercise: the user is choosing
      // the whole prepared run, which is the point of it.
      titleEl.textContent = tt("daily.cardTitle", {
        n: String(d.order.length),
        min: String(d.def.totalMin)
      });
      if (whyEl) whyEl.textContent = tt("daily.why");
    } else {
      const name = window.VTI18n ? VTI18n.exTitle(sug.ex) : sug.ex.title;
      titleEl.textContent = name;
      if (whyEl)
        whyEl.textContent = tt(
          sug.reason === "structured" ? "home.nextStepWhyGuided" : "home.nextStepWhy"
        );
    }
    // A structured suggestion resumes the guided session: continuePractice un-pauses
    // it and opens with fromStructured, so completing the exercise advances the
    // session instead of suggesting the same one again.
    const structured = sug.reason === "structured";
    btn.onclick = () => {
      if (daily) startDaily();
      else if (structured) continuePractice();
      else openExercise(sug.ex.id, false);
    };
    renderStartPanel(sug);
  }

  /**
   * Start panel copy. One decision point on home: a first visit is told what the
   * site is and what a session looks like; a returning visitor is told what to
   * resume. The CTA is the same button either way, so there is only one primary.
   */
  /**
   * First visit only: offer the tour instead of launching it unasked. A tour
   * that opens itself is the trigger people abandon most, and the written
   * guide is the better answer for anyone who wants detail rather than a
   * walkthrough. Lives in .start-main, deliberately not inside .start-steps,
   * which is removed once a session has been saved.
   */
  function renderTourInvite() {
    const main = $("#start-panel .start-main");
    if (!main) return;
    const existing = $("#home-tour-invite");
    if (window.VTTour?.isDone?.()) {
      existing?.remove();
      return;
    }
    // Rebuilt on every render rather than left alone once it exists. The row is
    // written in JS, so `if (existing) return` froze it in whatever language the
    // page first loaded in — and since the site defaults to Spanish, that meant
    // four Spanish phrases under an English hero for every English speaker, who
    // can only get an English site by switching.
    existing?.remove();
    const p = document.createElement("p");
    p.className = "start-invite";
    p.id = "home-tour-invite";
    p.innerHTML = `
      <span class="muted" data-i18n="home.tourInvite"></span>
      <button type="button" class="btn btn-ghost btn-sm" data-i18n="home.tourInviteGo" data-tour-invite-start></button>
      <a class="btn btn-ghost btn-sm" href="guide.html" data-i18n="home.tourInviteGuide" data-tour-invite-guide></a>
      <button type="button" class="btn btn-ghost btn-sm" data-i18n="home.tourInviteDismiss" data-tour-invite-dismiss></button>
    `;
    p.querySelector("[data-i18n='home.tourInvite']").textContent = tt("home.tourInvite");
    p.querySelector("[data-tour-invite-start]").textContent = tt("home.tourInviteGo");
    const guideLink = p.querySelector("[data-tour-invite-guide]");
    guideLink.textContent = tt("home.tourInviteGuide");
    guideLink.href = window.VTTour?.guideHref?.() || "guide.html";
    p.querySelector("[data-tour-invite-dismiss]").textContent = tt("home.tourInviteDismiss");
    main.appendChild(p);
    window.VTTour?.bindInvite?.();
  }

  /**
   * guide.html holds both languages in one file, so a bare `guide.html` link
   * always lands an English reader on the Spanish half. Point every static
   * guide link at the right anchor for the current language. A link that
   * names its section (data-guide-anchor) keeps it, in either language. The
   * privacy page is the same, so its links are pointed here too.
   */
  function syncGuideLinks() {
    const href = window.VTTour?.guideHref?.() || "guide.html";
    // The Spanish half starts the document, so `#que-es` points at the top of
    // a page that already opens there. Keep the plain link in Spanish and add
    // the anchor only when it does some work — and set it either way, so
    // switching back to Spanish takes the anchor off again.
    const clean = href === "guide.html#que-es" ? "guide.html" : href;
    $$('a[href^="guide.html"]').forEach((a) => {
      const anchor = a.getAttribute("data-guide-anchor");
      a.href = anchor ? window.VTTour?.guideHref?.(anchor) || `guide.html#${anchor}` : clean;
    });
    // privacy.html, terms.html and the Libro de Reclamaciones hold both
    // languages in one file as well: an English reader opens the English half,
    // and switching back takes the anchor off again.
    const english = window.VTI18n?.lang === "en";
    for (const page of ["privacy.html", "terms.html", "libro-de-reclamaciones.html"]) {
      $$(`a[href^="${page}"]`).forEach((a) => a.setAttribute("href", english ? `${page}#en` : page));
    }
    // The footer's two language links: the one for the language on screen is
    // marked as the current one. Pressing it changes nothing on screen; it
    // keeps that language as the visitor's choice, as the button would.
    $$("a[data-lang-link]").forEach((a) => {
      if (a.getAttribute("hreflang") === window.VTI18n?.lang) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    });
  }

  function renderStartPanel(sug) {
    renderTourInvite();
    const kicker = $("#start-kicker");
    const title = $("#start-title");
    const sub = $("#start-sub");
    const label = $("#next-step-label");
    const cta = $("#btn-next-step");
    if (!kicker || !title || !sub) return;
    const saved = totalSessionsSaved();
    const guided = sug?.reason === "structured";
    const daily = sug?.reason === "daily";
    // The first-visit explainer opens with "pick an exercise", which contradicts a
    // prepared session whose whole pitch is that there is nothing to pick.
    const step1 = $("#start-steps li:first-child strong");
    const step1sub = $("#start-steps li:first-child .muted");
    if (step1) step1.textContent = tt(daily ? "daily.step1" : "start.step1");
    if (step1sub) step1sub.textContent = tt(daily ? "daily.step1sub" : "start.step1sub");
    if (daily) {
      const d = dailySession();
      kicker.textContent = tt("daily.kicker");
      title.textContent = tt("daily.title", { min: String(d?.def.totalMin ?? 30) });
      sub.textContent = tt("daily.sub");
      if (label) label.textContent = tt("daily.label");
      if (cta) cta.textContent = tt("daily.cta");
      return;
    }
    const returning = saved > 0 || guided;
    const key = guided ? "Guided" : returning ? "Back" : "New";
    // In the loop's arm an open guided session keeps this copy, so the loop's
    // welcome back and a rest day just spent are said here, at the top, where
    // someone coming back looks; the one button still resumes the session.
    const note = guided ? window.VTLoop?.guidedNote?.() : null;
    kicker.textContent = note?.kicker || tt("start.kicker" + key);
    // A routine left half-way is named by where it stands: "Llevas 0 sesiones
    // guardadas" greeted someone who had just stepped out of step 1.
    const s = guided ? VTSession.get() : null;
    title.textContent = s?.order?.length
      ? tt("start.titleGuided", { n: Math.min(s.index + 1, s.order.length), total: s.order.length })
      : returning
        ? tt(saved === 1 ? "start.titleBack1" : "start.titleBack", { n: saved })
        : tt("start.titleNew");
    sub.textContent = note?.sub || tt("start.sub" + key);
    if (label) label.textContent = tt(guided ? "home.nextStepLabelGuided" : "home.nextStepLabel");
    if (cta) cta.textContent = tt("start.cta" + key);
  }

  /** Continue: resume structured session or open first incomplete basic exercise */
  function continuePractice() {
    const s = VTSession.get();
    if (s && s.status !== "completed" && s.order?.length) {
      if (s.status === "paused") VTSession.resume();
      const id = VTSession.currentExerciseId();
      if (id) {
        openExercise(id, true);
        updateSessionBanner();
        return;
      }
    }
    const progress = VTStorage.getProgress();
    const list = VT_EXERCISES[state.tab] || [];
    const basic = list.filter((e) => (e.tier || "basic") === "basic");
    const next =
      basic.find((e) => !progress[e.id]?.completedCount) ||
      list.find((e) => !progress[e.id]?.completedCount) ||
      basic[0] ||
      list[0];
    if (next) openExercise(next.id, false);
    else toast(tt("toast.noExercises"));
  }

  /** The step "¿Terminar la rutina?" was asked on; another step drops the question. */
  let endAsking = null;

  /** The routine's name on the banner: a goal set's own, the class, today's basics, or the catalog route. */
  function sessionName(s) {
    const set = window.VTSets?.bannerName(s);
    if (set) return set;
    if (s.path === "daily") return tt("daily.banner");
    if (s.path === "basics") return tt("loop.banner", { tier: tt("loop.tier." + (s.tier || "min")) });
    return tt("session.bannerTitle", { track: tt(s.track === "vocal" ? "tab.vocalShort" : "tab.singingShort") });
  }

  /** The catalog route's name for the banner line, or "" when it has no name of its own there. */
  function sessionRouteName(s) {
    // The basics and the daily class say their own name in the title.
    const routeKey = `home.path.${s.path}`;
    const route = s.path && s.path !== "daily" && s.path !== "basics" ? pathName(s.path, s.track) : "";
    return route && route !== routeKey ? route : "";
  }

  function updateSessionBanner() {
    const banner = $("#session-banner");
    const s = VTSession.get();
    // The step trail under the line (js/session-sets.js) follows every routine.
    window.VTSets?.syncTrail(s);
    if (!s || s.status === "completed") {
      endAsking = null;
      banner.classList.remove("visible");
      syncEndAsk(false);
      syncStructuredProgress();
      return;
    }
    if (endAsking != null && endAsking !== s.index) endAsking = null;
    banner.classList.add("visible");
    const status = tt(s.status === "paused" ? "session.statusPaused" : "session.statusActive");
    const name = sessionName(s);
    // One line (design: session-chrome): where you are first and never cut,
    // then "En pausa" only when it is, the route's name and the routine's
    // name, which a narrow phone cuts with "…". The title keeps the whole line
    // for a pointer. The route used to ride in the position, which cannot
    // shrink, and ran on under Pausar and Terminar.
    const total = s.order.length;
    const pos = document.createElement("span");
    pos.className = "session-banner-pos";
    pos.textContent = tt("session.progress", { n: Math.min(s.index + 1, total), total });
    const rest = document.createElement("span");
    rest.className = "session-banner-rest";
    const route = sessionRouteName(s);
    // A no-break space: a flex item drops its leading space ("2· Básicos")
    const restParts = [s.status === "paused" ? status : "", route, name].filter(Boolean);
    rest.textContent = restParts.length ? "\u00a0· " + restParts.join(" · ") : "";
    const text = $("#session-banner-text");
    if (endAsking != null) {
      pos.textContent = tt("session.endAsk");
      rest.textContent = "\u00a0" + tt("session.endAskRest", { n: Math.min(s.index + 1, s.order.length), total: s.order.length });
    }
    text.replaceChildren(pos, rest);
    text.title = text.textContent;
    $("#btn-session-resume").hidden = endAsking != null || s.status !== "paused";
    $("#btn-session-pause").hidden = endAsking != null || s.status !== "active";
    syncEndAsk(endAsking != null);
    syncStructuredProgress();
  }

  function syncEndAsk(asking) {
    $("#session-banner").classList.toggle("asking", asking);
    $("#btn-session-end").hidden = asking;
    $("#btn-session-end-yes").hidden = !asking;
    $("#btn-session-end-no").hidden = !asking;
  }

  /**
   * Terminar ends the routine, and a new one starts again at its first step.
   * Past the first step it asks first (design review: Terminar threw the
   * place away without a word); on the first there is no place to lose.
   */
  function askEndStructured() {
    const s = VTSession.get();
    if (!s || s.status === "completed" || !(s.index > 0)) {
      endStructured();
      return;
    }
    endAsking = s.index;
    updateSessionBanner();
    $("#btn-session-end-no")?.focus();
  }

  function cancelEndAsk() {
    if (endAsking == null) return;
    endAsking = null;
    updateSessionBanner();
    $("#btn-session-end")?.focus();
  }

  /**
   * The exercise header's routine line, "Ejercicio 1 de 3" and "En pausa"
   * while it is. The banner says it wherever it has a row of its own; on a
   * phone on its side the banner's buttons join the header's row and this
   * line stands in for the banner's (design: landscape).
   */
  function syncStructuredProgress() {
    const sp = $("#structured-progress");
    if (!sp) return;
    if (!state.structured) {
      sp.hidden = true;
      sp.textContent = "";
      return;
    }
    sp.hidden = false;
    // On a phone on its side this line stands in for the banner's, question included.
    if (endAsking != null) {
      sp.textContent = tt("session.endAsk");
      return;
    }
    const paused = VTSession.get()?.status === "paused" ? tt("session.statusPaused") : "";
    sp.textContent = [VTSession.progressLabel(), paused].filter(Boolean).join(" · ");
  }

  function filteredExercises() {
    const all = VT_EXERCISES[state.tab] || [];
    if (state.tierFilter === "all") return all;
    return all.filter((ex) => (ex.tier || "basic") === state.tierFilter);
  }

  /**
   * The catalog's reading order. On Cantar the warm-ups and technique come
   * first, and the class group runs from the shortest exercise to the songs,
   * so the list starts where a practice starts. The data keeps its order (and
   * its numbers): guided routes and "Continuar" walk it as written.
   */
  function catalogOrder(list) {
    if (state.tab !== "singing") return list;
    const group = (t) => list.filter((ex) => (ex.tier || "basic") === t);
    const byLength = (a, b) => (a.durationMin || 0) - (b.durationMin || 0);
    return [...group("advanced"), ...group("basic").slice().sort(byLength)];
  }

  /**
   * A group's short name on its track, for the filter chips, the card badge
   * and the counts line. The groups are named for what they hold (Clase,
   * Técnica, Expresión), not for a level: "Básico" read as "my daily basics",
   * and today's basics draw on both groups.
   */
  function tierLabel(tier, track = state.tab) {
    const t = track === "singing" ? "singing" : "vocal";
    return tt(`tier.${t}.${tier === "advanced" ? "advanced" : "basic"}`);
  }

  /** Longest row description: two lines at 360px wide (see css "Design: catalog"). */
  const SUMMARY_MAX = 64;
  /** Small words: never a meaningful lead-in, and never the last word before "…". */
  const SMALL_WORDS = new Set(
    (
      "de del la las el los lo un una unos unas y e o u a al con sin por para en que se su sus tu tus " +
      "no ni como mas más the a an and or of on for with to in at by from into your you so that than as more"
    ).split(" ")
  );

  /** Words that carry meaning, accent-free, cut to a five-letter stem. */
  function stems(s) {
    return String(s)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !SMALL_WORDS.has(w))
      .map((w) => w.slice(0, 5));
  }

  /** No bracket or quote left open, so a cut never ends inside "(…" or «…». */
  function balanced(s) {
    const unmatched = (a, b) => s.split(a).length !== s.split(b).length;
    // A straight quote between two letters is an apostrophe (don't), not a quote.
    const quotes = (s.match(/(^|[^\p{L}])'|'(?=[^\p{L}]|$)/gu) || []).length;
    return (
      !unmatched("(", ")") && !unmatched("«", "»") && !unmatched("\u201c", "\u201d") && quotes % 2 === 0
    );
  }

  /**
   * One plain line for a catalog row: what you do. It comes from the
   * exercise's "in short" line (exField "original", both languages). A lead-in
   * that only repeats the title ("Trinos de labios (SOVT): …") is dropped, and
   * a line too long for two phone lines ends at a sentence, a clause or a
   * word, never inside a word, a bracket or on a small word like "con".
   */
  /**
   * The row's source line: an exercise's own `summary` when it has one, else
   * the teacher's "in short" line. Some of those are notes to oneself
   * ("Metaphors book.", "find out who they are") that tell a newcomer
   * nothing, so those exercises carry a plain summary in both languages.
   */
  function summarySource(ex) {
    const I = window.VTI18n;
    const field = (name) => (I?.exField ? I.exField(ex, name) : ex[name]) || "";
    return String(field("summary") || field("original"));
  }

  function exerciseSummary(ex) {
    let s = summarySource(ex)
      .replace(/\s+/g, " ")
      .trim();
    const lead = s.match(/^([^:.!?…]{2,48}):\s+(\S.*)$/);
    if (lead) {
      const title = new Set(stems(exName(ex)));
      const words = [...new Set(stems(lead[1]))];
      const hits = words.filter((w) => title.has(w)).length;
      if (words.length && hits * 2 > words.length) {
        s = lead[2].charAt(0).toUpperCase() + lead[2].slice(1);
      }
    }
    if (s.length <= SUMMARY_MAX) return s;
    const sentence = s.match(/^.{20,}?[.!?](?=\s)/);
    if (sentence && sentence[0].length <= SUMMARY_MAX) return sentence[0];
    // Room for the ellipsis: what is kept is at most SUMMARY_MAX - 1 long.
    const head = s.slice(0, SUMMARY_MAX);
    // A clause break that keeps most of the line reads best...
    let cut = -1;
    for (const m of head.matchAll(/[,;:](?=\s)|\s[—–](?=\s)/g)) {
      if (m.index >= SUMMARY_MAX * 0.6 && balanced(s.slice(0, m.index))) cut = m.index;
    }
    if (cut > 0) return `${s.slice(0, cut)}…`;
    // ...otherwise the last whole word that leaves no small word dangling.
    const words = head.slice(0, head.lastIndexOf(" ")).split(" ");
    const tail = () => words[words.length - 1].toLowerCase().replace(/[^\p{L}]/gu, "");
    while (words.length > 3 && (SMALL_WORDS.has(tail()) || !balanced(words.join(" ")))) words.pop();
    return `${words.join(" ").replace(/[\s,;:—–-]+$/, "")}…`;
  }

  function renderExerciseList() {
    const list = $("#exercise-list");
    const exercises = catalogOrder(filteredExercises());
    const grouped = state.tierFilter === "all";
    list.innerHTML = "";
    list.className = `grid track-${state.tab}`;

    // The filter chips read in the list's order (on Cantar, Técnica first).
    const chipRow = $(".tier-filters");
    if (chipRow) {
      const order = state.tab === "singing" ? ["all", "advanced", "basic"] : ["all", "basic", "advanced"];
      const now = [...chipRow.querySelectorAll(".tier-chip")].map((c) => c.dataset.tier).join();
      // Moved only when the order changes: moving a chip would drop its focus.
      if (now !== order.join()) {
        order.forEach((t) => {
          const chip = chipRow.querySelector(`.tier-chip[data-tier="${t}"]`);
          if (chip) chipRow.appendChild(chip);
        });
      }
    }
    $$(".tier-chip").forEach((c) => {
      const on = c.dataset.tier === state.tierFilter;
      c.classList.toggle("selected", on);
      // Picked says so in its state and with a tick, not by colour alone.
      c.setAttribute("aria-pressed", on ? "true" : "false");
      if (c.dataset.tier !== "all") c.textContent = tierLabel(c.dataset.tier);
    });

    const basicCount = (VT_EXERCISES[state.tab] || []).filter((e) => (e.tier || "basic") === "basic")
      .length;
    const advCount = (VT_EXERCISES[state.tab] || []).filter((e) => e.tier === "advanced").length;
    const countEl = $("#tier-counts");
    if (countEl) {
      // With level group headers carrying their own counts, the summary line is
      // noise on the unfiltered view — it only earns its place once filtered.
      countEl.textContent = grouped
        ? ""
        : tt("tier.counts", {
            basic: tierLabel("basic"),
            nb: basicCount,
            advanced: tierLabel("advanced"),
            na: advCount,
            showing: exercises.length
          });
    }

    // Group by tier when nothing is filtered: 20+ identical cards in one run are
    // unscannable, two labelled groups are. Headers span the grid, so the
    // "#exercise-list .card-ex" contract used across the suite is unchanged.
    let lastTier = null;
    exercises.forEach((ex) => {
      const prog = progressFor(ex.id);
      const tier = ex.tier || "basic";
      const track = ex.track || state.tab || "vocal";
      if (grouped && tier !== lastTier) {
        lastTier = tier;
        const head = document.createElement("h4");
        head.className = `grid-group-head tier-${tier}`;
        const n = (VT_EXERCISES[state.tab] || []).filter((e) => (e.tier || "basic") === tier).length;
        const name = tt(`group.${state.tab === "singing" ? "singing" : "vocal"}.${tier}`);
        head.innerHTML = `<span>${name}</span><span class="grid-group-n">${tt("group.count", { n })}</span>`;
        list.appendChild(head);
      }
      const tools = cardTools(ex);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `card card-ex track-${track}`;
      btn.dataset.track = track;
      btn.dataset.id = ex.id;
      // The class number stays in the data, not on screen: in reading order the
      // numbers ran 4…14, then 1, 2, 3, 15…27, and looked like missing items.
      btn.dataset.num = String(ex.number);
      // A row: name, what you do, then minutes and tools. The sessions badge
      // (top right) only shows once there is a session to count, and the group
      // badge only once filtered (grouped, the head names the group).
      btn.innerHTML = `
        <span class="card-ex-body">
          ${sessionsBadge(prog)}
          <h3>${exName(ex)}</h3>
          <p class="card-ex-desc">${escapeHtml(exerciseSummary(ex))}</p>
          <p class="meta">${tt("card.meta", { min: ex.durationMin, tools })}</p>
          <span class="card-ex-tags">${
            grouped ? "" : `<span class="badge tier-${tier}">${tierLabel(tier, track)}</span>`
          }</span>
        </span>
      `;
      btn.addEventListener("click", () => {
        openingFromCatalog = true;
        openExercise(ex.id, false);
      });
      list.appendChild(btn);
    });
    renderTodayBasics();

    syncSessionPathOptions();
    $("#home-track-title").textContent = tt(
      state.tab === "vocal" ? "home.vocalTitle" : "home.singingTitle"
    );
    $("#home-track-sub").textContent = tt(
      state.tab === "vocal" ? "home.vocalSub" : "home.singingSub"
    );
    // Sync track switcher a11y + active paint
    $$(".tab[data-tab], .track-tab[data-tab]").forEach((t) => {
      const on = t.dataset.tab === state.tab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
    });
    updateHomeZeroClass();
    renderNextStepCard();
  }

  /* —— Today's basics in the catalog ——
   * The loop's routine for this track, findable without scrolling: a line above
   * the list names each exercise as a shortcut, and their rows carry a "Hoy en
   * tus básicos" tag. Nothing shows until the loop is on (VTLoop.todayBasics),
   * so a first visit is not told about basics it has not met. */
  const TODAY_SHOWN = 4; // the Mínimo shows whole; longer routines fold after 3
  let todayExpanded = false;

  function renderTodayBasics() {
    const today = window.VTLoop?.todayBasics?.(state.tab) || null;
    const ids = new Set(today?.order || []);
    $$("#exercise-list .card-ex").forEach((c) => {
      const tags = c.querySelector(".card-ex-tags");
      let tag = tags?.querySelector(".card-ex-today");
      if (!ids.has(c.dataset.id)) {
        tag?.remove();
        return;
      }
      if (!tags) return;
      if (!tag) {
        tag = document.createElement("span");
        tag.className = "card-ex-today";
        tags.appendChild(tag);
      }
      tag.textContent = tt("catalog.today");
    });

    const box = $("#today-basics");
    if (!box) return;
    box.hidden = !today;
    if (!today) {
      box.innerHTML = "";
      return;
    }
    const fold = today.order.length > TODAY_SHOWN;
    const shown = fold && !todayExpanded ? today.order.slice(0, TODAY_SHOWN - 1) : today.order;
    const name = (id) => {
      const s = String(window.VTLoop.short?.(id) || id);
      return s.charAt(0).toUpperCase() + s.slice(1);
    };
    const label = tt("catalog.todayLabel", { tier: tt("loop.tier." + today.tier) });
    box.innerHTML =
      `<span class="today-basics-label" id="today-basics-label">${escapeHtml(label)}</span>` +
      shown
        .map(
          (id) =>
            `<button type="button" class="today-basics-ex" data-id="${escapeHtml(id)}">${escapeHtml(name(id))}</button>`
        )
        .join("") +
      (fold
        ? `<button type="button" class="today-basics-more" aria-expanded="${todayExpanded}">${escapeHtml(
            todayExpanded
              ? tt("catalog.todayLess")
              : tt("catalog.todayMore", { n: today.order.length - shown.length })
          )}</button>`
        : "");
  }

  /**
   * A guided route's name on a track. Routes are named for the catalog groups
   * they walk (the class homework, then Técnica or Expresión), so the second
   * group's name depends on the track. Stored values stay basic | advanced |
   * full | daily.
   */
  function pathName(path, track = state.tab) {
    const own = `home.path.${track}.${path}`;
    const s = tt(own);
    return s && s !== own ? s : tt(`home.path.${path}`);
  }

  /**
   * The route picker, written for the track on screen. The daily route only
   * exists for the track its sequence was written for, and once the daily loop
   * owns the start panel the class is its Clase size: offering it here as well
   * gave the same class two names. So the option is left out rather than
   * hidden (a hidden option still shows in iOS's picker).
   */
  function syncSessionPathOptions() {
    const sel = $("#session-path");
    if (!sel) return;
    const d = dailySession();
    const daily = !!d && state.tab === d.def.track && !window.VTLoop?.isOn?.();
    const paths = ["basic", "advanced", "full", ...(daily ? ["daily"] : [])];
    const keep = paths.includes(sel.value) ? sel.value : "basic";
    // Each name says how many exercises the route covers: "Tareas y técnica"
    // on Canto is 16 of its 27, the class exercises outside the homework live
    // in the daily class.
    sel.replaceChildren(
      ...paths.map((p) => {
        const o = document.createElement("option");
        o.value = p;
        const seq = window.VT_STRUCTURED?.[`${state.tab}_${p}`];
        const n = Array.isArray(seq) ? seq.length : 0;
        o.textContent = n ? tt("home.path.count", { name: pathName(p), n }) : pathName(p);
        return o;
      })
    );
    sel.value = keep;
  }

  /** Progressive disclosure: zero sessions → collapse empty studio chrome */
  function updateHomeZeroClass() {
    try {
      const sessions = Number($("#vp-sessions")?.textContent || 0) || 0;
      const zero =
        sessions === 0 &&
        !(window.VTStorage?.getSessions?.() || []).length;
      document.body.classList.toggle("home-zero", zero);
    } catch {
      document.body.classList.remove("home-zero");
    }
  }

  /**
   * Fill the dead middle of the stage with the exercise's own first steps when
   * no pitch canvas occupies it. The stage has to stay tall enough to hold the
   * HUD rails in the first viewport, so the choice is guidance or empty space.
   */
  function renderStageGuide(steps, enabled) {
    const wrap = $("#stage-guide");
    const list = $("#stage-guide-steps");
    if (!wrap || !list) return;
    // Every step, for "Ahora · paso n de N" while practising; the idle list
    // shows the first three.
    state.stageSteps = enabled ? (steps || []).filter(Boolean) : [];
    const items = state.stageSteps.slice(0, 3);
    if (!items.length) {
      wrap.hidden = true;
      delete wrap.dataset.on;
      list.innerHTML = "";
      return;
    }
    list.innerHTML = items.map((step) => `<li>${escapeHtml(step)}</li>`).join("");
    const more = $("#btn-stage-guide-more");
    if (more) more.textContent = tt("ex.stageGuideMore");
    wrap.dataset.on = "1";
    wrap.hidden = false;
    syncStageNow(true);
  }

  /**
   * "🎹 Piano ▾": the word is its own span, which a narrow phone drops so
   * the octave, "A mi voz" and the piano share one row (css).
   */
  function setPianoToggleLabel(btn, open) {
    btn.innerHTML = `<span aria-hidden="true">🎹</span> <span class="piano-word">${escapeHtml(
      tt("piano.word")
    )}</span> <span aria-hidden="true">${open ? "▴" : "▾"}</span>`;
    fitPianoWord();
  }

  /** Measured with the word shown; only the folded row (options closed) counts. */
  function fitPianoWord() {
    const btn = $("#btn-toggle-piano");
    const oct = $("#oct-controls");
    const opts = $("#piano-mini-opts");
    if (!btn || !oct || !opts) return;
    btn.classList.remove("piano-word-off");
    if (btn.hidden || opts.classList.contains("piano-opts-expanded") || !oct.offsetParent) return;
    if (btn.getBoundingClientRect().top > oct.getBoundingClientRect().bottom - 4) {
      btn.classList.add("piano-word-off");
    }
  }

  /**
   * The track of the basics routine (js/daily-loop.js) this exercise is open
   * as a step of, or null. The Vocal basics borrow Canto's lip trills, whose
   * own labels ("Canto · avanzado", breadcrumb Canto) told a speaking learner
   * their warm-up was advanced singing.
   */
  function basicsRoutineTrack(ex) {
    // A goal set (js/session-sets.js) borrows across tracks the same way.
    if (!state.structured || !ex) return null;
    const s = VTSession.get();
    return s && BORROWING_PATHS.includes(s.path) && s.order?.includes(ex.id) ? s.track || null : null;
  }

  /** Routines built from both tracks' exercises: today's basics and the goal sets. */
  const BORROWING_PATHS = ["basics", "set"];

  /** Set by a catalog card's click, read by the open that follows it. */
  let openingFromCatalog = false;

  /** The exercise's way back says where it goes: the catalog, Practicar, Plan or Historial. */
  function syncExerciseBack() {
    const btn = $("#btn-back-home");
    if (!btn) return;
    const o = state.exOrigin || { view: "home" };
    const key =
      o.view === "plan"
        ? "ex.backPlan"
        : o.view === "history"
          ? "ex.backHistory"
          : o.catalog && !state.structured
            ? "ex.backCatalog"
            : "ex.backPractice";
    btn.textContent = tt(key);
    btn.setAttribute("aria-label", tt(key + "Aria"));
  }

  /** The exercise's own way back: to where it was opened from, at the same place. */
  function leaveExerciseBack() {
    const o = state.exOrigin || { view: "home" };
    if (o.view === "plan" || o.view === "history") return leaveExercise({ type: o.view });
    return leaveExercise({ type: "home", restore: o.catalog && !state.structured ? o : null });
  }

  /**
   * Back on Practicar after an exercise opened from the catalog: the same
   * track, the list where it was, and the card you opened outlined for a
   * moment so the eye finds it.
   */
  function returnToCatalog(o) {
    if (o.track && o.track !== state.tab) setTab(o.track);
    // Design "b" folds catalogue groups: open the one this card is in.
    window.VTSiteLayout?.reveal?.(o.id);
    const card = $(`#exercise-list .card-ex[data-id="${o.id}"]`);
    window.scrollTo({ top: o.y || 0, behavior: "instant" });
    if (!card) return;
    const r = card.getBoundingClientRect();
    const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h")) || 60;
    if (r.top < hh || r.bottom > window.innerHeight) {
      window.scrollTo({ top: window.scrollY + r.top - hh - 16, behavior: "instant" });
    }
    card.focus({ preventScroll: true });
    card.classList.add("is-returned");
    setTimeout(() => card.classList.remove("is-returned"), 2000);
  }

  function resetSessionPractice() {
    state.sessionPractice = {
      everStarted: false,
      liveSince: null,
      accumulatedMs: 0,
      // Time a live take spent with the page hidden (QA-77): the step's timer
      // runs on through it, the practice clock does not.
      hiddenMs: 0,
      hiddenSince: null,
      saved: false,
      entryId: null,
      creditedSec: 0,
      // The take's notes as sung (s9, the scales): kept for History when the take stops (keepPitchNotes)
      pitchNotes: [],
      // Seconds "30 s más" asked the next take to run, until the Start it made goes live or is stopped (a Start
      // the microphone refused keeps it for Reintentar); and the length this open's clock was asked for when that
      // take began a new open after a Save, until the clock is the step's again (red team round 2 of QA-86)
      askedSec: 0,
      lengthSec: 0
    };
  }

  /**
   * A take's notes as sung (s9, the scales, hum targets), added to this
   * open's: the open is one History entry, so its takes' notes go together.
   */
  function keepPitchNotes(modeResult) {
    const rows = modeResult?.pitchNotes;
    const sp = state.sessionPractice;
    if (!Array.isArray(rows) || !rows.length || !sp) return;
    sp.pitchNotes = (sp.pitchNotes || []).concat(rows).slice(0, 256);
  }

  /** Seconds a live take of this open spent hidden, the span still open included. */
  function hiddenSec() {
    const sp = state.sessionPractice;
    const open = sp.hiddenSince != null ? performance.now() - sp.hiddenSince : 0;
    return ((sp.hiddenMs || 0) + open) / 1000;
  }

  function getExerciseTargetSec(ex) {
    if (!ex) return 300;
    if (ex.timerDefaultSec > 0) return ex.timerDefaultSec;
    if (ex.durationMin > 0) return Math.round(ex.durationMin * 60);
    return 300;
  }

  function flushPracticeClock() {
    if (state.sessionPractice.liveSince != null) {
      state.sessionPractice.accumulatedMs +=
        performance.now() - state.sessionPractice.liveSince;
      state.sessionPractice.liveSince = null;
    }
  }

  function getPracticedSec() {
    let ms = state.sessionPractice.accumulatedMs || 0;
    if (state.sessionPractice.liveSince != null) {
      ms += performance.now() - state.sessionPractice.liveSince;
    }
    return ms / 1000;
  }

  function formatDurationShort(sec) {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m <= 0) return `${s}s`;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  /**
   * The length this open was actually asked for: the running timer (a daily or
   * basics step, a 5-minute micro-session) before the exercise's own default.
   * Measuring a 1:45 guided step against a 20-minute default made the leave
   * prompt say "14s of 20:00".
   */
  function stepTargetSec(ex = state.exercise) {
    const asked = openTimerSec();
    if (asked > 0) return asked;
    return getExerciseTargetSec(ex);
  }

  /**
   * The length this open's clock was asked for: the step's timer, or the 30 s that "30 s más" asked for after a
   * Save, which start a take of their own (red team round 2 of QA-86). 0 when the exercise has no timer.
   */
  function openTimerSec() {
    if (!(state.timer?.total > 0)) return 0;
    return state.sessionPractice?.lengthSec || state.timer.total;
  }

  /**
   * Live seconds after which an unrated run counts as practice: a third of the
   * step, never less than 15 s and never more than 45 s. Pressing Start and
   * then Next is not practice; a real minute of lip trills is.
   */
  function practiceCreditSec(ex = state.exercise) {
    const target = stepTargetSec(ex);
    return Math.min(45, Math.max(15, Math.round(target * 0.3)));
  }

  /** True once this open holds practice worth keeping and nothing is saved yet. */
  function shouldPromptOnLeave() {
    if (state.leavePromptOpen) return false;
    if (!state.exercise || state.view !== "exercise") return false;
    if (state.sessionPractice.saved) return false;
    if (!state.sessionPractice.everStarted) return false;
    return getPracticedSec() >= practiceCreditSec();
  }

  /**
   * Record this open as practice, if it was practice (VG-27).
   *
   * Every way out of an exercise used to lose the work unless the learner
   * pressed Save: Next in a guided session, "Descartar", "Terminar", opening
   * another exercise, closing the tab. A whole daily class could finish with
   * `vt_progress_v1` still null and no streak day. This is the one choke point
   * all of those now pass through.
   *
   * Idempotent per open: the first call inserts an unrated take and credits
   * today's practice-day row; later calls update that same take and credit only
   * the new seconds. A rated Save afterwards replaces it (completeExercise).
   *
   * @param {string} source what ended or interrupted the run, for analytics
   * @returns {object|null} the history entry, or null when nothing was due
   */
  function recordPracticeIfDue(source) {
    const ex = state.exercise;
    const sp = state.sessionPractice;
    if (!ex || !sp || sp.saved || !sp.everStarted) return null;
    const sec = Math.round(getPracticedSec());
    if (sec < practiceCreditSec(ex)) return null;
    if (sp.entryId && sec <= (sp.creditedSec || 0)) return null;
    const entry = savePracticeEntry(ex, sp, sec);
    if (!entry) return null;
    const inserted = !sp.entryId;
    const delta = Math.max(0, sec - (sp.creditedSec || 0));
    sp.entryId = entry.id;
    sp.creditedSec = sec;
    notePractice(ex, source, sec, delta, inserted);
    return entry;
  }

  /** The practised seconds told to the day, the analytics (a new entry only) and the daily loop. */
  function notePractice(ex, source, sec, delta, inserted) {
    const day = window.VTDays?.record?.({ exerciseId: ex.id, sec: delta, bump: inserted, source });
    if (inserted) trackPracticeRecorded(ex, source, sec, day);
    window.VTLoop?.onPractice?.({ exerciseId: ex.id, source, day, structured: !!state.structured });
  }

  /** The automatic practice entry for this take, new or grown; null when storage refuses it. */
  function savePracticeEntry(ex, sp, sec) {
    try {
      return VTStorage.saveExerciseResult(ex.id, {
        replaceId: sp.entryId,
        metrics: {},
        score: null,
        notes: "",
        durationSec: sec,
        auto: true,
        // The take's notes as sung (s9, the scales), for History (js/storage.js pitch)
        pitchNotes: sp.pitchNotes
      });
    } catch (e) {
      console.warn("[VT] practice record", e);
      return null;
    }
  }

  /** A practised step, counted once; never a voice-type plan's step (inVoicePlan). */
  function trackPracticeRecorded(ex, source, sec, day) {
    if (inVoicePlan()) return;
    try {
      window.VTAnalytics?.track?.("practice_recorded", {
        exerciseId: ex.id,
        source,
        durationSec: sec,
        structured: !!state.structured,
        micro: !!state.microSession,
        firstOfDay: !!day?.becameDay
      });
    } catch {
      /* ignore */
    }
  }

  /**
   * Ask save / discard / stay. Resolves:
   *  "save" | "discard" | "stay"
   */
  function promptLeaveExercise() {
    const opener = document.activeElement;
    return new Promise((resolve) => {
      const modal = $("#leave-modal");
      if (!modal) {
        resolve("discard");
        return;
      }
      state.leavePromptOpen = true;
      const practiced = getPracticedSec();
      const target = stepTargetSec();
      const pct = Math.min(100, Math.round((practiced / target) * 100));
      const stats = $("#leave-modal-stats");
      if (stats) {
        stats.textContent = tt("leave.stats", {
          done: formatDurationShort(practiced),
          total: formatDurationShort(target),
          pct: String(pct)
        });
      }
      // The modal's own strings are set below. It used to run VTI18n.applyDom()
      // here, which reset every data-i18n element on the page to its default —
      // the session banner read "Sesión guiada" from then on.
      const title = $("#leave-modal-title");
      const body = $("#leave-modal-body");
      const btnSave = $("#leave-save");
      const btnDiscard = $("#leave-discard");
      const btnStay = $("#leave-cancel");
      if (title) title.textContent = tt("leave.title");
      if (body) body.textContent = tt("leave.body");
      if (btnSave) btnSave.textContent = tt("leave.save");
      if (btnDiscard) btnDiscard.textContent = tt("leave.discard");
      if (btnStay) btnStay.textContent = tt("leave.stay");

      modal.hidden = false;
      // Clear any test/tooling inline display:none so modal paints + receives hits
      modal.style.display = "";
      modal.style.visibility = "";
      window.VTFocusTrap?.activate(modal, { initialFocus: btnSave, returnFocus: opener });

      const finish = (choice) => {
        modal.hidden = true;
        window.VTFocusTrap?.release(modal);
        state.leavePromptOpen = false;
        btnSave?.removeEventListener("click", onSave);
        btnDiscard?.removeEventListener("click", onDiscard);
        btnStay?.removeEventListener("click", onStay);
        modal.removeEventListener("keydown", onKey);
        resolve(choice);
      };
      const onSave = () => finish("save");
      const onDiscard = () => finish("discard");
      const onStay = () => finish("stay");
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish("stay");
        }
      };
      btnSave?.addEventListener("click", onSave);
      btnDiscard?.addEventListener("click", onDiscard);
      btnStay?.addEventListener("click", onStay);
      modal.addEventListener("keydown", onKey);
    });
  }

  async function leaveExercise(destination) {
    // destination: { type: "home"|"exercise"|"history"|"plan"|"next", id? }
    // The question is already on screen: whoever asked it acts on the answer.
    // A second way out meanwhile (the browser's Back) used to skip the
    // question and tear the take down under it.
    if (state.leavePromptOpen) return false;
    if (shouldPromptOnLeave()) {
      const choice = await promptLeaveExercise();
      if (choice === "stay" || choice === "save") state.pendingMicro = false;
      if (choice === "stay") return false;
      if (choice === "save") {
        // Stop audio, keep user on exercise to complete metrics
        stopPractice(true);
        VTPiano.stopAll();
        // The silent stop skips the metrics reveal a normal stop does, so the
        // button below could be inside a collapsed card (VG-28). One tap on
        // the rating card saves and then goes where the learner was headed.
        openMetricsPanel(true, { focus: true, cardFirst: true });
        toast(tt("leave.scrollSave"));
        // Stash intended destination after save
        state.pendingLeave = destination;
        return false;
      }
      // "Leave without rating": the practice still happened, so it still
      // counts. Only the rating and the take are dropped.
      recordPracticeIfDue("leave");
      stopPractice(true);
      VTPiano.stopAll();
      stopTimer(false);
      stopHold();
      stopPitchViz();
      state.recorder.clear();
      resetSessionPractice();
      toast(tt("leave.discarded"));
    } else {
      recordPracticeIfDue("leave");
      stopPractice(true);
      VTPiano.stopAll();
      stopTimer(false);
      stopHold();
      stopPitchViz();
      state.recorder.clear();
    }

    if (destination?.type === "next") {
      // handled by caller after return true
    } else {
      navigateDestination(destination);
    }
    return true;
  }

  function navigateDestination(destination) {
    if (!destination) return;
    if (destination.type === "home") {
      setView("home");
      renderExerciseList();
      if (destination.restore) returnToCatalog(destination.restore);
    } else if (destination.type === "history") {
      // Resolves once the list is drawn, for restoreY.
      return renderHistory();
    } else if (destination.type === "plan") {
      renderPlan();
    } else if (destination.type === "exercise" && destination.id) {
      forceOpenExercise(destination.id, destination.fromStructured);
    }
  }

  /**
   * Opened by its address (a reload, Forward), the exercise's own entry still
   * says where it was opened from. That origin, when it names a page an
   * exercise is opened from; otherwise null.
   */
  function originInEntry() {
    const kept = history.state?.vt === "exercise" && (route.reopening || !route.ready) ? history.state.origin : null;
    const keptOk = !!kept && typeof kept === "object" && ["home", "plan", "history"].includes(kept.view);
    return keptOk ? kept : null;
  }

  /**
   * The exercise runtime (js/runtime-loader.js: the modes, their scenes, the
   * pitch visualizer) is not part of the first load. An exercise opened before
   * it has arrived opens once it has: the open is taken down as it was asked
   * for (which page it came from, a 5-minute micro session, a tour stop or an
   * address that must not be written), the page says it is loading, and the
   * last open asked for wins. Going to another page meanwhile cancels it.
   * Start is never on screen before the runtime that answers it.
   */
  let openToken = 0;
  let openPending = null;

  /** The open's context as it was when it was asked for, taken from the shared flags. */
  function captureOpen() {
    const ctx = { reopening: route.reopening, ready: route.ready, silent: route.silent > 0, catalog: openingFromCatalog, micro: state.pendingMicro };
    openingFromCatalog = false;
    state.pendingMicro = false;
    return ctx;
  }

  /** Run `fn` with the flags an open reads put back as they were when it was asked for. */
  function withOpenContext(ctx, fn) {
    const was = { reopening: route.reopening, ready: route.ready };
    route.reopening = ctx.reopening;
    route.ready = ctx.ready;
    if (ctx.silent) route.silent += 1;
    openingFromCatalog = ctx.catalog;
    state.pendingMicro = ctx.micro;
    try {
      fn();
    } finally {
      route.reopening = was.reopening;
      route.ready = was.ready;
      if (ctx.silent) route.silent -= 1;
    }
  }

  /**
   * The page says what is on its way (an exercise, or `key`'s), after a moment
   * (a cached runtime never shows it); taking it down takes down those words.
   */
  function runtimeLoading(on, key = "toast.runtimeLoading") {
    clearTimeout(runtimeLoading._t);
    document.body.toggleAttribute("data-runtime-loading", on);
    if (on) {
      runtimeLoading.key = key;
      runtimeLoading._t = setTimeout(() => toast(tt(key), { durationMs: 8000 }), 300);
    } else if (runtimeLoading.key && $("#toast")?.textContent === tt(runtimeLoading.key)) hideToast();
  }

  /** What an exercise's wait says (js/i18n.js); the voice-type finder brings its own (js/voice-entry.js). */
  const EXERCISE_WAIT = { loading: "toast.runtimeLoading", failed: "toast.runtimeFailed", updated: "toast.runtimeUpdated" };

  /** Forget an open still waiting for the runtime: another page, or another open, was asked for. */
  function cancelPendingOpen() {
    if (!openPending) return;
    openToken += 1;
    openPending = null;
    runtimeLoading(false);
  }

  /**
   * Run `open` once the lazy bundle `R` (js/runtime-loader.js: the exercise
   * runtime, or the report dialog's) has come, saying so meanwhile with
   * `words`. One open waits at a time, an exercise's, the finder's or the
   * report dialog's: the last
   * asked for wins, and going to another page cancels it (setView). A runtime
   * that fails is told with `words.failed`; one of another build (a deploy
   * since the page was opened, where a reload brings the runtime of its build)
   * with `words.updated`.
   */
  function afterRuntime(open, words, R) {
    const token = ++openToken;
    runtimeLoading(true, words.loading);
    const stillWanted = () => {
      if (token !== openToken) return false;
      openPending = null;
      runtimeLoading(false);
      return true;
    };
    openPending = R.load().then(
      () => stillWanted() && open(),
      (err) => {
        if (!stillWanted()) return;
        console.warn("[VT] lazy bundle", err);
        toast(tt(err?.code === "skew" ? words.updated : words.failed), { kept: true });
      }
    );
    return openPending;
  }

  /**
   * Run `open` at once when the exercise runtime has run (or the page has
   * none), else once it comes (afterRuntime). For what ships in the runtime
   * but is opened from the home: the voice-type finder (js/voice-entry.js).
   * `bundle` is another lazy bundle's loader to wait for instead: the report
   * dialog's (js/report-entry.js).
   */
  function whenRuntime(open, words, bundle) {
    const R = bundle || window.VTRuntime;
    if (R && !R.ready()) return afterRuntime(open, words, R);
    // An older open still waiting would land after this one (the runtime has
    // run, its load event is a task away): this one is the last asked for.
    cancelPendingOpen();
    return Promise.resolve(open());
  }

  function forceOpenExercise(id, fromStructured) {
    const R = window.VTRuntime;
    if (!findExercise(id) || !R || R.ready()) {
      // As in whenRuntime: an older open still waiting is the one dropped.
      cancelPendingOpen();
      return openExerciseNow(id, fromStructured);
    }
    const ctx = captureOpen();
    return afterRuntime(() => withOpenContext(ctx, () => openExerciseNow(id, fromStructured)), EXERCISE_WAIT, R);
  }

  function openExerciseNow(id, fromStructured) {
    const ex = findExercise(id);
    if (!ex) return;
    // Whatever was running is kept before it is torn down.
    recordPracticeIfDue("switch");
    // A 5-minute micro-session applies to the open that asked for it, not to
    // every exercise after it: the flag used to stick until the next Save and
    // gave each later daily step a 5:00 timer.
    state.microSession = !!state.pendingMicro;
    state.pendingMicro = false;
    stopPractice(true);
    hideStepDone();
    clearRestStop();
    setExerciseEnded(false);
    state.pitchHeard = false;
    // Where this exercise was opened from, so the way back can name it and
    // land there: a catalog card brings you back to that card.
    const kept = originInEntry();
    if (state.view !== "exercise" && kept) {
      state.exOrigin = kept;
    } else if (state.view !== "exercise" && !(route.reopening && state.exOrigin?.id === id)) {
      state.exOrigin = {
        view: state.view === "plan" || state.view === "history" ? state.view : "home",
        catalog: state.view === "home" && openingFromCatalog,
        track: state.tab,
        id,
        y: window.scrollY
      };
    }
    openingFromCatalog = false;
    state.exercise = ex;
    state.structured = !!fromStructured;
    state.reviewChecks = { auditory: false, visual: false, transcription: false };
    state.pendingLeave = null;
    stopTimer(false);
    stopHold();
    stopPitchViz();
    state.recorder.clear();
    clearPostSessionAd();
    VTPiano.stopAll();
    // Another loop, another level and register: its first Start checks the room again
    bleedGuard()?.reset("exercise");
    // Folded from the start: open, it stood over the clock, the steps and the picture of a first take until ✕
    state.bleedNoteClosed = true;
    state.bleedSaid = false;
    resetSessionPractice();
    renderExerciseAfresh();
    setView("exercise");
    focusExerciseHeading();
    // Instant jump to top so game stage is the first viewport (no smooth lag).
    // "instant", not (0, 0): html has scroll-behavior: smooth, so that glided
    // for a third of a second from wherever the list was scrolled.
    window.scrollTo({ top: 0, behavior: "instant" });
    requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: "instant" });
      fitStageBelowContent();
    });
    // After layout paints: size cue strip + first-time UI tour for this layout family
    setTimeout(() => {
      fitStageBelowContent();
      const profile = getProfile(ex);
      if (window.VTTour?.maybeExerciseTour) VTTour.maybeExerciseTour(profile);
    }, 80);
  }

  /**
   * An exercise is a new screen, so keyboard focus moves to its name (#ex-title,
   * tabindex -1). The control that opened it ("Empezar", a catalog card, a
   * routine's "Siguiente") is in the view that was just hidden, and a hidden
   * element loses focus to <body>: a screen reader then said nothing about the
   * new screen and the next Tab started again at the top of the header (gap 17).
   * A dialog that is open keeps the focus it has; the exercise tour, which opens
   * after this, takes it as a dialog does.
   */
  function focusExerciseHeading() {
    const heading = $("#ex-title");
    if (!heading || document.querySelector('[aria-modal="true"]:not([hidden])')) return;
    try {
      heading.focus({ preventScroll: true });
    } catch {
      /* an element that cannot take focus leaves it where it was */
    }
  }

  /**
   * Whether the daily loop drew the start panel (it marks it), which is not
   * the same as the loop being on: with a guided session open the panel's
   * button resumes the session, loop or not. The tour asks this too.
   */
  function loopDrewPanel() {
    return !!$("#next-step-card")?.dataset.loop;
  }

  /**
   * The exercise the site tour shows: the screen "Empezar" on Practicar leads
   * to. When the loop drew the start panel (it marks it) that is the first of
   * today's basics for the open track; otherwise the panel's button opens the
   * suggestion: the guided session's current step, the daily class or the next
   * exercise. Asking whether the loop is on showed the Mínimo in the classic
   * arm, and with a guided session open, while the button started another.
   */
  function tourExerciseId() {
    // The loop's files load in both arms, but its Mínimo is not where the classic arm's Empezar leads.
    if (!loopArm()) return suggestNextExercise()?.ex?.id || null;
    const track = state.tab === "vocal" ? "vocal" : "singing";
    const L = window.VTLoop;
    if (loopDrewPanel()) {
      const id = L?.todayBasics?.(track)?.order?.[0] || L?.routine?.(track, "min")?.order?.[0];
      if (id && findExercise(id)) return id;
    }
    return suggestNextExercise()?.ex?.id || null;
  }

  /**
   * One stop of the site tour: show a page as it is, without an address of
   * its own, so Back after the tour goes where it went before. Resolves once
   * the page has laid out (Historial reads its list first).
   */
  function tourShow(name) {
    route.silent += 1;
    let done = null;
    try {
      if (name === "plan") {
        if (state.view !== "plan") renderPlan();
      } else if (name === "history") {
        if (state.view !== "history") done = renderHistory();
      } else if (name === "exercise") {
        const id = tourExerciseId();
        if (id && !(state.view === "exercise" && state.exercise?.id === id)) {
          // Opened at once, or once the exercise runtime has arrived. Then the
          // stage sizes itself over the next frames (fitStageBelowContent at 80ms).
          done = Promise.resolve(forceOpenExercise(id, false)).then(() => new Promise((r) => setTimeout(r, 160)));
        }
      } else if (state.view !== "home") {
        setView("home");
      }
    } finally {
      route.silent -= 1;
    }
    return Promise.resolve(done).catch(() => {});
  }

  function keysHaveProg(ex) {
    try {
      return progressionKeysFor(ex).length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Size .stage-below so mode cue / HUD / pitch-stats fit without internal Y-scroll.
   * Measures rendered text + window width (wrap changes height).
   */
  function fitStageBelowContent() {
    const below = document.querySelector(".stage-below");
    if (!below || !document.body.classList.contains("view-exercise")) return;
    // The mode and its cue moved onto the stage (#stage-coach, design:
    // coach-strip); only the stats are left to fit here.
    const stats = $("#pitch-stats");

    // Clear previous locks so we can remeasure
    [below, stats].forEach((el) => {
      if (!el) return;
      el.style.maxHeight = "";
      el.style.height = "";
      el.style.minHeight = "";
      el.style.overflow = "";
    });

    if (stats && stats.childElementCount) {
      stats.style.maxHeight = "none";
      stats.style.overflow = "visible";
      void stats.offsetHeight;
      const needS = Math.ceil(stats.scrollHeight);
      if (needS > 0) stats.style.minHeight = `${needS}px`;
    }

    // Sum visible children heights + vertical margins for container min-height
    let total = 0;
    [...below.children].forEach((ch) => {
      if (ch.hidden) return;
      const st = getComputedStyle(ch);
      if (st.display === "none" || st.visibility === "hidden") return;
      const r = ch.getBoundingClientRect();
      if (r.height < 1) return;
      const mt = parseFloat(st.marginTop) || 0;
      const mb = parseFloat(st.marginBottom) || 0;
      total += r.height + mt + mb;
    });
    // Small padding so last line isn't flush against next card
    const pad = 12;
    if (total > 0) {
      below.style.minHeight = `${Math.ceil(total + pad)}px`;
      below.classList.add("is-fitted");
    } else {
      below.style.minHeight = "";
      below.classList.remove("is-fitted");
    }
  }

  // Recalc when wrap width changes
  let _fitBelowRaf = 0;
  window.addEventListener(
    "resize",
    () => {
      if (!document.body.classList.contains("view-exercise")) return;
      cancelAnimationFrame(_fitBelowRaf);
      _fitBelowRaf = requestAnimationFrame(() => fitStageBelowContent());
    },
    { passive: true }
  );

  function openExercise(id, fromStructured) {
    // Switching away from current exercise with meaningful practice
    if (
      state.view === "exercise" &&
      state.exercise &&
      state.exercise.id !== id &&
      shouldPromptOnLeave()
    ) {
      leaveExercise({ type: "exercise", id, fromStructured: !!fromStructured });
      return;
    }
    forceOpenExercise(id, fromStructured);
  }

  /** The exercise's catalog copy in the language showing, or the catalog's own without VTI18n. */
  function exerciseCopy(ex) {
    const I = window.VTI18n;
    return {
      original: I?.exField ? I.exField(ex, "original") : ex.original,
      research: I?.exField ? I.exField(ex, "research") : ex.research,
      steps: I?.exField ? I.exField(ex, "steps") : ex.steps || [],
      tips: I?.exField ? I.exField(ex, "tips") : ex.tips || [],
      mistakes: I?.exField ? I.exField(ex, "mistakes") : ex.mistakes || []
    };
  }

  /**
   * The open exercise's own words: its name, badge, way back, original,
   * research, steps, tips and mistakes. Written on every open, and again on a
   * language switch (relabelExercise).
   * @returns {string[]} the steps, for the stage's guide
   */
  function renderExerciseText(ex) {
    const name = window.VTI18n ? VTI18n.exTitle(ex) : ex.title;
    const titleEl = $("#ex-title");
    titleEl.textContent = name;
    // The one-row header cuts a long name on a phone; the full one stays on hover and long press
    titleEl.title = name;
    const tier = ex.tier || "basic";
    // Inside today's basics every step is a warm-up of the routine's track,
    // whatever catalog track and tier the exercise has on its own.
    const routineTrack = basicsRoutineTrack(ex);
    const kind = $("#ex-track-badge");
    kind.textContent = routineTrack
      ? tt("badge.basics")
      : `${tt(ex.track === "vocal" ? "badge.vocal" : "badge.singing")} · ${tierLabel(tier, ex.track)}`;
    kind.dataset.track = routineTrack || ex.track;
    syncExerciseBack();
    const { original, research, steps, tips, mistakes } = exerciseCopy(ex);
    const origEl = $("#ex-original");
    if (origEl) {
      const label = tt("ex.original");
      origEl.textContent = original ? `${label}: ${original}` : "";
      origEl.hidden = !original;
    }
    const researchEl = $("#ex-research");
    if (researchEl) {
      researchEl.textContent = research ? `${tt("ex.research")}${research}` : "";
      researchEl.hidden = !research;
    }
    // Escape catalog strings (trusted, but never treat as raw HTML — red-team F2)
    $("#ex-steps").innerHTML = (steps || [])
      .map((s) => `<li>${escapeHtml(s)}</li>`)
      .join("");
    $("#ex-tips").innerHTML = (tips || [])
      .map((t) => `<li>${escapeHtml(t)}</li>`)
      .join("");
    $("#ex-mistakes").innerHTML = (mistakes || [])
      .map((m) => `<li>${escapeHtml(m)}</li>`)
      .join("");
    return steps;
  }

  /**
   * The open exercise drawn afresh (renderExercise), clear of what the last
   * one left: every open and every rebuild goes through here. The two resets
   * live outside renderExercise so that its text stays the one its
   * qa/complexity-baseline.json exemption was hashed from.
   */
  function renderExerciseAfresh() {
    if (state.exercise) {
      // The last exercise's chord or note is not this one's
      setChordNow("—");
      // A microphone notice put away on the last visit shows again on this one
      state.micBlockedClosed = false;
    }
    renderExercise();
    renderSkillTeaching();
    paintSpaceGuide();
    iosHearStep("");
    keepOpenLength();
    paintIdleReadout();
  }

  /** The readout before any voice, its reference note named in the page's language (renderExercise writes it in letters). */
  function paintIdleReadout() {
    const profile = getProfile(state.exercise);
    if (!profile?.showPitch) return;
    const ref = effectiveNoteName(profile.refPitch || state.exercise.audio?.refPitch);
    updatePitchStatsLabel(
      namedInPage({ targetName: ref || "C3", voiceName: "—", accuracyCents: 0, precisionCents: 0, nearest: !!profile.freeRange })
    );
  }

  /**
   * "Prepara tu espacio" (in "Pasos y consejos") of an exercise that listens:
   * its earphone and piano-volume lines only where a piano plays.
   */
  function paintSpaceGuide() {
    const guide = $("#space-guide");
    const ex = state.exercise;
    if (!guide || !ex) return;
    const profile = getProfile(ex);
    guide.hidden = !(profile.showPitch || profile.showLevel !== false || profile.showHold);
    const piano = exerciseWantsSound(ex, profile);
    guide.querySelectorAll("[data-piano]").forEach((li) => (li.hidden = !piano));
  }

  /**
   * renderExercise fills the clock with the step's length. An open of its own length ("30 s más" after a Save, its
   * Start stopped or refused on its way) is rebuilt only by a language switch (a new open has none): its clock is
   * that length again, as it read before the switch. Left at the step's 1:30, Empezar ran 1:30 while the card, the
   * leave question and the practice credit measured it against 0:30: "0:45 de 0:30 ✓" (red team round 4).
   */
  function keepOpenLength() {
    const len = state.sessionPractice?.lengthSec;
    if (len > 0 && state.timer.total > 0) timeTakeAsAsked(len);
  }

  function renderExercise() {
    const ex = state.exercise;
    if (!ex) return;
    hideMicBlocked();

    const steps = renderExerciseText(ex);

    // Timer (integrated into cockpit — always show display when timer exists)
    // Micro-session: 5 min soft cap for comeback practice
    let timerSec = state.microSession ? 5 * 60 : ex.timerDefaultSec || 0;
    // Prepared routines (the daily class, today's basics) run short per-step
    // timers so the whole sequence fits one sitting instead of summing every
    // exercise's own default. A routine carries its own map; the daily class
    // still falls back to the catalog's.
    if (!state.microSession && state.structured) {
      const ds = VTSession.get();
      const step =
        Number(ds?.sec?.[ex.id]) ||
        (ds?.path === "daily" ? Number(window.VT_DAILY_SESSION?.sec?.[ex.id]) : 0);
      if (ds && step > 0) timerSec = step;
    }
    state.timer.total = timerSec;
    state.timer.remaining = timerSec;
    $("#timer-display").textContent = timerSec ? formatTime(timerSec) : "—";
    $("#timer-display").style.opacity = timerSec ? "1" : "0.45";
    // No clock for this exercise (its picture keeps its own time): no lone
    // dash beside "En vivo"
    $("#timer-display").hidden = !timerSec;

    $("#playback-area").innerHTML = "";
    $("#level-fill").style.width = "0%";
    setPracticeUI(false);

    // Exercise-specific practice profile
    const profile = getProfile(ex);
    if (state.modeInstance) {
      try {
        state.modeInstance.unmount();
      } catch {
        /* ignore */
      }
      state.modeInstance = null;
    }
    const modeHud = $("#mode-hud");
    const modeFocus = $("#mode-focus");
    if (modeHud) modeHud.innerHTML = "";
    if ($("#mode-focus-panel")) $("#mode-focus-panel").innerHTML = "";
    const mountTarget = modeMountTarget(profile);
    // The pitch exercise's strip shows only with its canvas
    if ($("#stage-coach")) $("#stage-coach").hidden = !profile.showPitch;
    if (modeFocus) {
      if (!profile.showPitch) {
        modeFocus.hidden = false;
        modeFocus.setAttribute("aria-hidden", "false");
        modeFocus.classList.add("mode-focus-live");
      } else {
        modeFocus.hidden = true;
        modeFocus.setAttribute("aria-hidden", "true");
        modeFocus.classList.remove("mode-focus-live");
      }
    }
    if (window.VTPracticeModes && mountTarget) {
      state.modeInstance = VTPracticeModes.get(profile.mode);
      state.modeInstance.mount(mountTarget, profile);
    }
    if ($("#mode-cue")) {
      const es =
        (window.VTI18n && VTI18n.lang === "es") ||
        (document.documentElement.lang || "").startsWith("es");
      $("#mode-cue").textContent =
        (es && profile.cueEs) || profile.cue || tt("practice.hint");
      // Cue already lives in the mode panel for speech; the strip is pitch-only
      $("#mode-cue").hidden = !profile.showPitch;
    }
    if (modeHud) modeHud.hidden = !profile.showPitch;

    // Pitch visualizer only when profile asks
    const pitchBlock = $("#pitch-block");
    pitchBlock.hidden = !profile.showPitch;
    renderStageGuide(steps, !profile.showPitch);
    if (state.pitchViz) {
      // Prevent multi-lane leak across exercises
      if (typeof state.pitchViz.resetLanes === "function") state.pitchViz.resetLanes();
      else state.pitchViz.clearChordLanes?.();
    }
    if (profile.showPitch) {
      ensurePitchViz();
      ensureRangeAdapter();
      updateOctaveUI();
      if (state.pitchViz && typeof state.pitchViz.resetLanes === "function") {
        state.pitchViz.resetLanes();
      }
      const ref = profile.refPitch || ex.audio.refPitch;
      const refS = effectiveNoteName(ref);
      if (refS && window.VT_NOTE_FREQ?.[refS]) {
        state.pitchViz.setTargetNoteName(refS, VT_NOTE_FREQ);
        state.practice.setTargetFreq(VT_NOTE_FREQ[refS]);
      }
      // Prefer full progression span when exercise has chords; else fixed window on ref
      const wantsProg =
        !profile.noProgression &&
        !!(ex.progressions?.length ||
          ex.songs?.length ||
          ex.audio?.progressions ||
          profile.mode === "pitchChord" ||
          profile.mode === "pitchSong");
      if (wantsProg) {
        lockHighwayForProgression(state.selectedProg || "prog1");
      } else if (refS && VT_NOTE_FREQ?.[refS]) {
        state.pitchViz.lockWindowAroundFreq(VT_NOTE_FREQ[refS], 6);
      }
      updatePitchStatsLabel({
        targetName: refS || ref || "C3",
        voiceName: "—",
        accuracyCents: 0,
        precisionCents: 0,
        // A siren has no note to hit: "Nota", as once it runs
        nearest: !!profile.freeRange
      });
    }
    // Challenge only for pitchMatch-style (row lives below highway)
    const ch = $("#chk-pitch-challenge");
    const chRow = $("#pitch-challenge-row");
    if (ch) ch.checked = !!profile.pitchChallenge;
    if (chRow) chRow.hidden = !profile.pitchChallenge;

    // Pitch corner: always on for pitch (cents/quality); full score only for challenge
    const gameHud = $("#pitch-game-hud");
    const showPitchHud = !!profile.showPitch;
    if (gameHud) {
      gameHud.style.display = showPitchHud ? "" : "none";
      gameHud.style.opacity = "1";
      const scored = !!profile.pitchChallenge && !profile.noGameScore;
      gameHud.classList.toggle("hud-challenge", scored);
      gameHud.classList.toggle("hud-cents-only", showPitchHud && !scored);
    }
    const tr = $(".hud-tr");
    if (tr) tr.style.display = showPitchHud ? "" : "none";
    // U12: clear pitch-stats footer when leaving pitch exercises
    const pitchStats = $("#pitch-stats");
    if (pitchStats) {
      if (!showPitchHud) {
        pitchStats.innerHTML = "";
        pitchStats.hidden = true;
      } else {
        pitchStats.hidden = false;
      }
    }

    // Hold strip
    const showHold = !!profile.showHold;
    $("#hold-block").hidden = !showHold;
    $("#hold-display").hidden = !showHold;
    $("#hold-display").textContent = tt("practice.hold", { s: "0.0" });
    renderHoldHistory();

    // Level meter
    const lvl = $("#level-meter-wrap");
    if (lvl) lvl.style.display = profile.showLevel === false ? "none" : "";

    // Piano: mini opts in HUD; full panel collapsed/hidden by default
    const pianoBlock = $("#piano-block");
    const pianoMini = $("#piano-mini-opts");
    const pianoToggleRow = $("#piano-toggle-row");
    const showPiano = !!(ex.audio.piano || profile.autoPiano);
    state.pianoOpen = false;
    if (pianoBlock) {
      pianoBlock.classList.remove("is-open");
      pianoBlock.hidden = true; // closed until toggle
      if (showPiano && (ex.audio.piano || ex.progressions || ex.songs)) {
        renderPianoControls(ex);
      } else {
        const bar = $("#hud-prog-bar");
        if (bar) bar.hidden = true;
      }
      // Default play mode: 1-nota (easiest). Profile autoArpeggio can override.
      if (profile.autoArpeggio) {
        setPlayMode("arpeggio", { silent: true });
      } else if (showPiano && (ex.audio.piano || ex.progressions || ex.songs || keysHaveProg(ex))) {
        setPlayMode("oneNote", { silent: true });
      }
      // Auto piano follows profile.autoPiano (explicit pedagogy), not merely "can make sound".
      // e.g. v12 melodic speech has piano available but Auto off — variety, not note drills.
      if ($("#chk-auto-piano")) {
        $("#chk-auto-piano").checked = !!profile.autoPiano;
      }
      if ($("#chk-sustain")) $("#chk-sustain").checked = true; // sustain on by default
      syncSustainSecLabel();
      syncPlayModeSelect();
    }
    // Lip trills, straws and the rate ladder keep the default chord and play
    // mode; their two menus only crowded a phone's stage and covered the
    // exercise's name (design: start-floor). Staccato/legato and the placement
    // A/B draw their own picture there, and the menus sat on top of it.
    const noChordMenus = ["sovtFlow", "rateLadder", "staccatoLegato", "placementAB"];
    // A mode that walks its own notes (profile.noProgression) has no chord loop to pick
    if ((noChordMenus.includes(profile.mode) || profile.noProgression) && $("#hud-prog-bar")) {
      $("#hud-prog-bar").hidden = true;
    }
    if (pianoMini) {
      pianoMini.style.display = showPiano || exerciseWantsSound(ex, profile) ? "" : "none";
      // U8 progressive disclosure: secondary piano opts collapsed until 🎹+
      pianoMini.classList.toggle("piano-opts-compact", !!showPiano);
      pianoMini.classList.toggle("piano-opts-expanded", false);
    }
    // Piano more button lives in BR HUD (no extra row = less scroll)
    if (pianoToggleRow) pianoToggleRow.hidden = true;
    const tbtn = $("#btn-toggle-piano");
    if (tbtn) {
      tbtn.hidden = !showPiano;
      tbtn.setAttribute("aria-expanded", "false");
      setPianoToggleLabel(tbtn, false);
      tbtn.title = tt("piano.showPanel");
      // "🎹+" alone is read out as an emoji; the button says what it opens
      tbtn.setAttribute("aria-label", tbtn.title);
    }

    // Practice hint stays hidden in stage (hint is in tour / guide)
    const hint = $("#practice-hint");
    if (hint) {
      hint.hidden = true;
      hint.textContent = tt("practice.hint");
    }

    // Fit cue / mode strip under highway to full text height (no inner scroll)
    requestAnimationFrame(() => {
      fitStageBelowContent();
      fitHighwayToViewport();
    });
    setTimeout(fitHighwayToViewport, 100);

    // Review workflow
    const reviewBlock = $("#review-block");
    reviewBlock.hidden = !ex.audio.reviewWorkflow;
    if (ex.reviewSteps) {
      const esRev =
        (window.VTI18n && VTI18n.lang === "es") ||
        (document.documentElement.lang || "").startsWith("es");
      reviewBlock.innerHTML = `
        <h3>${esRev ? "Revisión en 3 pasos (espera 1 día completo tras grabar)" : "3-step review (wait 1 full day after recording)"}</h3>
        <p class="muted">${esRev ? "Marca cada paso al terminarlo. Sé amable: anota 3 fortalezas y 3 puntos de crecimiento primero." : "Mark each step as you complete it. Be kind — note 3 strengths and 3 growth points first."}</p>
        ${ex.reviewSteps
          .map(
            (step) => `
          <div class="review-step">
            <h4>${step.titleEs && esRev ? step.titleEs : step.title}</h4>
            <ul>${step.prompts.map((p) => `<li>${typeof p === "object" ? (esRev && p.es) || p.en || p : p}</li>`).join("")}</ul>
            <label style="display:flex;gap:0.4rem;align-items:center;margin-top:0.55rem;font-size:0.9rem;">
              <input type="checkbox" data-review="${step.id}" /> ${esRev ? "Paso listo" : "Step complete"}
            </label>
          </div>`
          )
          .join("")}
      `;
      $$("[data-review]", reviewBlock).forEach((cb) => {
        cb.addEventListener("change", () => {
          state.reviewChecks[cb.dataset.review] = cb.checked;
          if (cb.dataset.review === "transcription" || true) {
            const stepsDone = Object.values(state.reviewChecks).filter(Boolean).length;
            const input = $('#metrics-form [name="stepsDone"]');
            if (input) input.value = stepsDone;
          }
        });
      });
    }

    // Week plan deep link
    if (ex.isWeekPlan) {
      $("#week-plan-cta").hidden = false;
    } else {
      $("#week-plan-cta").hidden = true;
    }

    // Metrics form, under the rating card's one-tap answers
    renderMetricsForm(ex);
    resetRating();

    // Structured nav
    $("#structured-nav").hidden = !state.structured;
    syncStructuredProgress();

    $("#score-result").hidden = true;

    // Doing > reading: collapse coach notes + metrics by default (less scroll)
    state.guideOpen = false;
    document.querySelector(".guide-card")?.classList.add("collapsed");
    const guideBtn = $("#btn-toggle-guide");
    if (guideBtn) {
      guideBtn.textContent = tt("ex.showGuide");
      guideBtn.setAttribute("aria-label", tt("ex.showGuideAria"));
      guideBtn.setAttribute("aria-expanded", "false");
    }
    state.metricsOpen = false;
    document.querySelector("#metrics-card")?.classList.add("collapsed");
    const metricsBtn = $("#btn-toggle-metrics");
    if (metricsBtn) {
      metricsBtn.textContent = tt("metrics.show");
      metricsBtn.setAttribute("aria-expanded", "false");
    }

    // Record opt only when exercise supports record
    const recOpt = $("#opt-auto-record");
    if (recOpt) recOpt.style.display = ex.audio.record ? "" : "none";
    // Some exercises record every take whatever the box says (profile.autoRecord:
    // their mode compares or reviews the take). There the box shows it, ticked
    // and fixed; the learner's own tick is kept and comes back on the next
    // exercise, so a forced tick never records one that did not ask for it.
    const recChk = $("#chk-auto-record");
    if (recOpt && recChk) {
      const always = !!(profile.autoRecord && ex.audio.record);
      if (always && !recChk.disabled) state.recordChoice = recChk.checked;
      else if (!always && recChk.disabled) recChk.checked = state.recordChoice;
      if (always) recChk.checked = true;
      recChk.disabled = always;
      // A title shows only to a mouse: a screen reader hears the same words
      // from the hidden note, or the box is just "checked, unavailable"
      if (always) {
        recOpt.dataset.i18nTitle = "practice.recordAlways";
        recOpt.title = tt("practice.recordAlways");
        recChk.setAttribute("aria-describedby", "record-always-note");
      } else {
        delete recOpt.dataset.i18nTitle;
        recOpt.removeAttribute("title");
        recChk.removeAttribute("aria-describedby");
      }
    }
  }

  /**
   * Whether this open holds something a fresh render would throw away: a take
   * started or stopped, its recording, a rating.
   */
  function exerciseUnderWay() {
    return !!(
      state.practiceLive ||
      state.practiceStarting ||
      state.sessionPractice?.everStarted ||
      $("#playback-area")?.childElementCount ||
      state.rate?.feel ||
      state.rate?.result
    );
  }

  /** The exercise's status pill, Start and panel toggles, saying what is true now (relabelExercise). */
  function relabelExerciseToggles() {
    const pill = $("#practice-status");
    if (pill) pill.textContent = practicePillText();
    const start = $("#btn-practice-start");
    if (start) start.textContent = tt(document.body.classList.contains("ex-ended") ? "practice.again" : "practice.start");
    const guideBtn = $("#btn-toggle-guide");
    if (guideBtn) {
      guideBtn.textContent = tt(state.guideOpen ? "ex.hideGuide" : "ex.showGuide");
      guideBtn.setAttribute("aria-label", tt(state.guideOpen ? "ex.hideGuideAria" : "ex.showGuideAria"));
    }
    const metricsBtn = $("#btn-toggle-metrics");
    if (metricsBtn) metricsBtn.textContent = tt(state.metricsOpen ? "metrics.hide" : "metrics.show");
    const piano = $("#btn-toggle-piano");
    if (piano && !piano.hidden) {
      setPianoToggleLabel(piano, !!state.pianoOpen);
      piano.title = tt(state.pianoOpen ? "piano.hidePanel" : "piano.showPanel");
      piano.setAttribute("aria-label", piano.title);
    }
  }

  /** The rating card's take row, saying what is true now (relabelExercise). */
  function relabelTakeButtons() {
    // The take's words, not its recording.
    const takeK = $("#rate-take-k");
    if (takeK) takeK.textContent = tt("rate.take");
    const save = $("#btn-save-rec");
    if (save) save.textContent = tt(save.disabled ? "rate.takeSaved" : "rate.takeSave");
    const discard = $("#btn-discard-rec");
    if (discard) discard.textContent = tt("rate.takeDiscard");
    paintTakeKeepNote();
  }

  /**
   * A language switch on an exercise under way: the same screen, in the other
   * language. Rendering it again opened it fresh, which mid-take put Empezar
   * over a live microphone and a running clock (the time sung after it was
   * not counted), and after Stop removed the take's recording and its Save.
   * The mode's own panel and the details form are not rebuilt (that would
   * lose what they hold): the panel's words are swapped in place when the take
   * stops (stopPractice), or at once when none is running (onChange).
   */
  function renderSkillTeaching() {
    const ex = state.exercise;
    if (!ex) return;
    const teaching = window.VTSets?.renderTeaching(state.structured ? VTSession.get() : null, ex.id);
    if (!teaching) return;
    const profile = getProfile(ex);
    const cue = $("#mode-cue");
    if (cue) cue.textContent = teaching.task;
    renderStageGuide([teaching.task, teaching.fallback], !profile.showPitch);
  }

  function relabelExercise() {
    const ex = state.exercise;
    if (!ex) return;
    const profile = getProfile(ex);
    renderStageGuide(renderExerciseText(ex), !profile.showPitch);
    relabelPianoPanel(ex);
    updateOctaveUI();
    const cue = $("#mode-cue");
    if (cue) cue.textContent = (window.VTI18n?.lang === "es" && profile.cueEs) || profile.cue || tt("practice.hint");
    // The switch put these back to their defaults (data-i18n); say what is true now.
    renderSkillTeaching();
    relabelExerciseToggles();
    relabelTakeButtons();
    paintRating();
    renderRestStop();
    // A saved take's score card: the same numbers, worked out again for their words.
    const r = state.rate;
    if (r.result && r.scored && !$("#score-result")?.hidden) {
      const { values, timeSec, targetSec, feel, sources } = r.scored;
      r.result = VTMetrics.compute(ex.metrics, values, { timeSec, targetSec, feel, sources });
      paintScore(ex);
    }
    syncStructuredProgress();
  }

  /** Progression keys available for the open exercise */
  function progressionKeysFor(ex) {
    if (!ex) return [];
    let keys = [];
    if (ex.progressions) keys = ex.progressions.slice();
    else if (ex.songs)
      keys = [...new Set(ex.songs.map((s) => s.prog).concat(["prog1", "progJump1", "progJump2"]))];
    else if (ex.audio?.refPitch) keys = [];
    else keys = ["prog1", "prog2", "prog3", "prog4", "prog5", "progJump1", "progJump2", "progJump3"];
    if (ex.audio?.progressions || ex.practice?.mode === "pitchChord" || ex.practice?.mode === "pitchSong") {
      ["progJump1", "progJump2", "progJump3", "progJump4", "progPro1", "progPro2"].forEach((k) => {
        if (!keys.includes(k)) keys.push(k);
      });
    }
    const progs = VTPiano?.getProgressions?.() || VT_PROGRESSIONS || {};
    const canProProg = window.VTBilling?.can?.("pro_progressions");
    return keys.filter((id) => {
      const p = progs[id];
      if (!p) return false;
      if (p.proOnly && !canProProg) return false;
      return true;
    });
  }

  function currentPlayMode() {
    if ($("#chk-one-note")?.checked) return "oneNote";
    if ($("#chk-arpeggio")?.checked) return "arpeggio";
    return "chords";
  }

  function setPlayMode(mode, { silent } = {}) {
    const one = $("#chk-one-note");
    const arp = $("#chk-arpeggio");
    const sel = $("#sel-play-mode");
    if (mode === "oneNote") {
      if (one) one.checked = true;
      if (arp) arp.checked = false;
    } else if (mode === "arpeggio") {
      if (one) one.checked = false;
      if (arp) arp.checked = true;
    } else {
      if (one) one.checked = false;
      if (arp) arp.checked = false;
    }
    if (sel && sel.value !== mode) sel.value = mode;
    syncSustainSecLabel();
    if (!silent) applyPianoOptionsHot(mode);
  }

  function syncPlayModeSelect() {
    const sel = $("#sel-play-mode");
    if (!sel) return;
    const mode = currentPlayMode();
    if (sel.value !== mode) sel.value = mode;
  }

  /** A progression's name and description in the page language (the data carries both). */
  function progName(p, id) {
    return (isEsLang() && p.nameEs) || p.name || id || "";
  }
  function progDesc(p) {
    return (isEsLang() && p.descriptionEs) || p.description || "";
  }

  /**
   * The line under the chips: the selected progression and, after ▶ or Bucle,
   * how it plays (state.chordPlayHint). Written again by a language switch.
   */
  function paintChordDesc() {
    const el = $("#chord-desc");
    if (!el) return;
    const p = (VTPiano?.getProgressions?.() || VT_PROGRESSIONS || {})[state.selectedProg];
    if (!p) return;
    const text = progDesc(p) || progName(p, state.selectedProg);
    el.textContent = text + (state.chordPlayHint ? progressionHint(state.chordPlayHint) : "");
  }

  /** Song cards of a song exercise (s3), in the page language. */
  function renderSongCards(ex) {
    const row = $("#songs-row");
    if (!row) return;
    row.hidden = !ex?.songs;
    if (!ex?.songs) return;
    const keys = { feel: "piano.songFeel", better: "piano.songBetter" };
    row.innerHTML = ex.songs
      .map(
        (s) => `
        <div class="card" style="padding:0.75rem;">
          <strong>${escapeHtml(keys[s.id] ? tt(keys[s.id]) : s.title)}</strong>
          <p class="muted" style="margin:0.25rem 0 0.5rem;font-size:0.85rem;">${escapeHtml(tt("piano.songKey"))} · ${escapeHtml(tt("piano.songTip"))}</p>
          <button type="button" class="btn btn-sm btn-singing" data-song-prog="${escapeHtml(s.prog)}">${escapeHtml(tt("piano.songPlay"))}</button>
        </div>`
      )
      .join("");
    if (globalThis.VTSongLibrary) row.insertAdjacentHTML("beforeend", globalThis.VTSongLibrary.html(VTI18n.lang));
    $$("[data-song-prog]", row).forEach((btn) => {
      btn.addEventListener("click", async () => {
        selectProgression(btn.dataset.songProg);
      });
    });
  }

  /**
   * A language switch on the piano panel: the chips, the select's options, the
   * song cards and the description say it in the new language. Option text and
   * chip text change; values, the choice and the playing piano do not.
   */
  function relabelPianoPanel(ex) {
    const progs = VTPiano?.getProgressions?.() || VT_PROGRESSIONS || {};
    $$("#sel-progression option").forEach((o) => {
      const p = progs[o.value];
      if (!p) return;
      o.textContent = progName(p, o.value);
      o.title = progDesc(p);
    });
    $$("#prog-buttons .prog-btn").forEach((b) => {
      const p = progs[b.dataset.progId];
      if (!p) return;
      b.textContent = progName(p, b.dataset.progId);
      b.title = progDesc(p);
    });
    renderSongCards(ex);
    paintChordDesc();
    syncSustainSecLabel();
  }

  function fillProgressionSelect(keys) {
    const sel = $("#sel-progression");
    const bar = $("#hud-prog-bar");
    const progs = VTPiano?.getProgressions?.() || VT_PROGRESSIONS || {};
    if (!sel || !bar) return;
    if (!keys.length) {
      bar.hidden = true;
      sel.innerHTML = "";
      return;
    }
    bar.hidden = false;
    const cur = keys.includes(state.selectedProg) ? state.selectedProg : keys[0];
    state.selectedProg = cur;
    sel.innerHTML = keys
      .map((id) => {
        const p = progs[id];
        if (!p) return "";
        const label = progName(p, id);
        return `<option value="${id}" title="${progDesc(p).replace(/"/g, "&quot;")}">${label}</option>`;
      })
      .join("");
    sel.value = cur;
  }

  /** Whether the open exercise draws a pitch highway the progression locks (truthy) or not. */
  function highwayFollowsProgression() {
    return (
      (state.exercise?.audio?.pitchViz || state.exercise?.practice?.showPitch) &&
      !(state.exercise && getProfile(state.exercise)?.noProgression)
    );
  }

  function selectProgression(id, { silent, fromUi } = {}) {
    const progs = VTPiano?.getProgressions?.() || VT_PROGRESSIONS || {};
    const p = progs[id];
    if (!p) return;
    state.selectedProg = id;
    const sel = $("#sel-progression");
    if (sel && sel.value !== id) sel.value = id;
    $$(".prog-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.progId === id);
    });
    state.chordPlayHint = null;
    paintChordDesc();
    if (highwayFollowsProgression()) {
      lockHighwayForProgression(id);
    }
    if (!silent) applyPianoOptionsHot("prog:" + progName(p, id));
  }

  /**
   * Hot-apply piano / highway options while practice is running.
   * Always updates range lock; restarts loop when Auto piano is on.
   * Returns a Promise (also stored on VTApp._hotApplyPromise) so tests can await settle.
   */
  /** "Applied: one note at a time": the name of what the learner just changed. */
  function hotAppliedLabel(what) {
    const w = String(what);
    if (w.startsWith("prog:")) return w.slice(5);
    // Every option the toast can name, in the learner's language (the raw
    // "oct:+1", "sustain" or "12s" never reaches the screen)
    if (w.startsWith("oct:")) return tt("range.shiftedManual", { n: w.slice(4) });
    if (/^\d+s$/.test(w)) return tt("piano.secsLabel", { n: parseInt(w, 10) });
    const named = {
      oneNote: "piano.modeOneNote",
      arpeggio: "piano.modeArpeggio",
      chords: "piano.modeChords",
      sustain: "piano.sustain",
      auto: "piano.auto"
    };
    return Object.hasOwn(named, w) ? tt(named[w]) : w;
  }

  /**
   * Highway range + ghost lanes follow the selected progression immediately.
   * Not for a mode that owns its target: it plays no progression, and the
   * default one's lanes and chord would replace the mode's own, so the
   * readout would score the learner against that chord's notes.
   */
  function relockHighwayForOptions(ex, profile) {
    if ((profile?.showPitch || ex.audio?.pitchViz) && !profile?.noProgression && !profile?.ownsTarget) {
      if (state.selectedProg) lockHighwayForProgression(state.selectedProg);
    }
  }

  function applyPianoOptionsHot(what) {
    const run = async () => {
      const ex = state.exercise;
      if (!ex) return false;
      const profile = getProfile(ex);
      syncSustainSecLabel();
      syncPlayModeSelect();
      relockHighwayForOptions(ex, profile);

      if (!state.practiceLive) return false;
      if (!autoPianoChecked()) return false;
      if (!exerciseWantsSound(ex, profile)) return false;

      // This live take: a Stop while a held session resumes leaves the stopped page silent
      const current = soundTicket(ex);
      try {
        await VTPiano.resume?.();
        await VTPiano.ensure?.();
        const ok = await startExerciseSound(ex, profile, current);
        if (ok && what) toast(tt("piano.hotApplied", { what: hotAppliedLabel(what) }), { debounceMs: 450 });
        return !!ok;
      } catch (e) {
        console.warn("Hot-apply piano options failed", e);
        return false;
      }
    };
    // Serialize rapid option flips so stopAll/play don't race
    const prev = state._hotApplyPromise || Promise.resolve();
    const next = prev.catch(() => {}).then(run);
    state._hotApplyPromise = next;
    return next;
  }

  function renderPianoControls(ex) {
    const progWrap = $("#prog-buttons");
    progWrap.innerHTML = "";
    const progs = VTPiano.getProgressions();
    const keys = progressionKeysFor(ex);

    keys.forEach((id) => {
      const p = progs[id];
      if (!p) return;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "prog-btn" + (state.selectedProg === id ? " active" : "");
      b.dataset.progId = id;
      b.textContent = progName(p, id);
      b.title = progDesc(p);
      b.addEventListener("click", () => selectProgression(id));
      progWrap.appendChild(b);
    });

    fillProgressionSelect(keys);
    syncPlayModeSelect();

    if (keys[0]) {
      state.selectedProg = keys.includes(state.selectedProg) ? state.selectedProg : keys[0];
      selectProgression(state.selectedProg, { silent: true });
    } else {
      const bar = $("#hud-prog-bar");
      if (bar) bar.hidden = true;
    }

    const refBtn = $("#btn-ref-pitch");
    const inhaleBtn = $("#btn-inhale-ticks");
    if (refBtn) refBtn.hidden = !ex.audio.refPitch;
    if (inhaleBtn) inhaleBtn.hidden = !ex.audio.refPitch;
    // A mode that walks its own notes plays no progression: the default one
    // would replace its lanes, chord and target for the rest of the take. The
    // chips and their description go too, or they list chords nothing plays
    const profile = getProfile(ex);
    const ownNotes = !!(profile.ownsTarget || profile.noProgression);
    ["#btn-play-prog", "#btn-loop-prog", "#prog-buttons", "#chord-desc"].forEach((s) => {
      const b = $(s);
      if (b) b.hidden = ownNotes;
    });
    renderSongCards(ex);
  }

  function pianoOptions() {
    const sustain = $("#chk-sustain")?.checked;
    const sustainSec = Number($("#sustain-sec")?.value || 4);
    const oneNote = !!$("#chk-one-note")?.checked;
    // 3s/4s/5s combobox: per chord when stacked; per individual note when "1 nota"
    const holdSec = sustain || oneNote ? sustainSec : 2.2;
    return {
      arpeggio: $("#chk-arpeggio")?.checked,
      oneNote,
      sustain: !!sustain,
      sustainSec: holdSec,
      chordSec: holdSec
    };
  }

  /** Keep sustain-sec label honest for one-note vs chord hold */
  function syncSustainSecLabel() {
    const sel = $("#sustain-sec");
    if (!sel) return;
    const one = !!$("#chk-one-note")?.checked;
    const es =
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es");
    sel.title = one
      ? es
        ? "Duración de cada nota (1 nota a la vez)"
        : "Hold duration for each note (one at a time)"
      : es
        ? "Duración de cada acorde / sostenido"
        : "Hold duration per chord / sustain";
    sel.setAttribute(
      "aria-label",
      one
        ? es
          ? "Segundos por nota"
          : "Seconds per note"
        : es
          ? "Segundos de sostenido"
          : "Sustain seconds"
    );
  }

  function dualNoteLabel(noteName) {
    if (window.VTPitchUtils?.noteNameToDual) return VTPitchUtils.noteNameToDual(noteName);
    return noteName || "";
  }

  /**
   * Who a sound request is for: the take (or the Start) live when it was made. A
   * request whose take has since been stopped or replaced (a held iPhone session
   * can make one piano call wait for seconds) asks the piano for nothing more,
   * and its answer changes nothing on the page. So does one made before the
   * learner stopped the piano ("Stop piano", Auto piano off): Play once, Loop and
   * an option changed during a take used to play after that Stop.
   */
  function soundTicket(ex = state.exercise) {
    const gen = state.practiceGen;
    const pianoStop = window.VTPiano?._stopGen;
    return () => gen === state.practiceGen && state.exercise === ex && pianoStop === window.VTPiano?._stopGen;
  }

  /** One-note mode: the chord line, the highway and the engine follow the piano's chord, or its single note. */
  function followChords(opts) {
    return (ch, idx, prog, meta) => {
      const one = !!(meta?.oneNote || opts.oneNote || ch?.oneNote);
      const noteName = meta?.noteName || ch?.notes?.[0];
      showChordNow(ch, one, noteName);
      if (state.exercise?.audio?.pitchViz || state.exercise?.practice?.showPitch) aimAtChord(ch, one, noteName);
    };
  }

  function showChordNow(ch, one, noteName) {
    if (one && noteName) {
      setChordNow(`${ch.name || ""} · ${dualNoteLabel(noteName)}`.replace(/^ · /, ""));
    } else {
      setChordNow(ch.name || "—");
    }
  }

  function aimAtChord(ch, one, noteName) {
    if (state.pitchViz) {
      state.pitchViz.setTargetFromChord(ch, {
        oneNote: one,
        noteName: one ? noteName : undefined
      });
    }
    const map = VT_NOTE_FREQ || {};
    const pick = one ? noteName || ch.notes?.[1] || ch.notes?.[0] : singableChordNote(ch, noteName, map);
    if (map[pick]) state.practice.setTargetFreq(map[pick]);
  }

  /**
   * The engine's target in a chord: its first note in the comfortable
   * 120–280 Hz band, else its 2nd (or 1st) note. The band moves with the
   * material: the octave control has already shifted the chord's notes, so at
   * +2 the tone to sing is C5, not the chord's bass note C4.
   */
  function singableChordNote(ch, noteName, map) {
    const reg = Math.pow(2, state.octaveShift || 0);
    for (const n of ch.notes || []) {
      const f = map[n];
      if (f && f >= 120 * reg && f <= 280 * reg) return n;
    }
    return noteName || ch.notes?.[1] || ch.notes?.[0];
  }

  /** "· one note at a time · 4s per note": how the progression plays, after its description. */
  function progressionHint(opts) {
    const es = isEsLang();
    const modeHint = opts.oneNote
      ? es
        ? " · 1 nota a la vez"
        : " · one note at a time"
      : opts.arpeggio
        ? es
          ? " · arpegio"
          : " · arpeggio"
        : es
          ? " · acordes"
          : " · chords";
    const holdHint = opts.oneNote
      ? es
        ? ` · ${opts.sustainSec}s por nota`
        : ` · ${opts.sustainSec}s per note`
      : opts.sustain
        ? es
          ? ` · sostenido ${opts.sustainSec}s`
          : ` · sustain ${opts.sustainSec}s`
        : "";
    return modeHint + holdHint;
  }

  function progressionToast(loop, opts) {
    // The room's note is folded to whose turn it is: the first loop in turns of an exercise says what turns are
    if (loop && window.VTPiano?.turns && !state.bleedSaid) {
      state.bleedSaid = true;
      return tt("noise.turnsShort");
    }
    const sec = String(opts.sustainSec);
    if (opts.oneNote) return tt(loop ? "toast.loopOneNote" : "toast.playOneNote", { sec });
    if (opts.sustain) return tt(loop ? "toast.loopSustain" : "toast.playSustain", { sec });
    return tt(loop ? "toast.loopProg" : "toast.playOnce");
  }

  /* —— The room: the piano in the microphone, and the microphone itself (js/noise-guard.js, docs/75) —— */

  /** The bleed check's state, or null without js/noise-guard.js. */
  function bleedGuard() {
    return window.VTNoiseGuard?.bleed || null;
  }

  /**
   * Before a loop under a live microphone: whether the microphone hears the
   * piano (checked once per exercise, while the learner is silent), and so
   * whether the loop plays in turns. Every loop plays in turns until a check
   * passes; a loop with no microphone, or with no guard, never does.
   */
  async function loopTurns(loop, opts, onCheck) {
    const G = bleedGuard();
    if (!G || !state.practice?.running) return false;
    const stopped = pianoStoppedSince();
    // Only the newest request plays once the check is over, as a newer one replaces an older loop at once without
    // a check: a Start's loop yields to the option hot-applied during its check
    const mine = (state.loopAsks = (state.loopAsks || 0) + 1);
    const outrun = () => stopped() || mine !== state.loopAsks;
    // A pass asked for during the check waits for it: its silence would cut the check's note, and its chord be heard as the room
    if (!loop) {
      await bleedCheckOver(G);
      return outrun() ? null : false;
    }
    if (G.status === "unchecked") startBleedCheck(G, opts, stopped);
    // The take goes live as the check's note is scheduled (onCheck); this loop,
    // or a hot-applied one, starts once the room was heard
    if (G.status === "checking") {
      onCheck?.();
      await bleedCheckOver(G);
    }
    // The piano stopped during the check (Stop piano, Auto unticked), or a newer request came: not this one (null)
    return outrun() ? null : G.wantsTurns();
  }

  /** Whether the piano was stopped (VTPiano.stopAll) since this was asked. */
  function pianoStoppedSince() {
    const at = VTPiano._stopGen;
    return () => VTPiano._stopGen !== at;
  }

  /** The check before the loop: the loop's first chord, as hard as it plays; a note cut by a Stop is not judged (`cut`). */
  function startBleedCheck(G, opts, cut) {
    const probe = bleedProbeNotes(opts);
    // A check that failed leaves the room unknown: in turns, never a loop waiting on it for ever
    G.check({ piano: VTPiano, freqs: probe.freqs, velocity: probe.velocity, gain: state.practice.gainFor?.() ?? null, cut }).catch((e) => {
      console.warn("[VT] room check failed", e);
      G.reset("unsure");
    });
  }

  /** Resolves once no check is under way: its verdict, a Stop or another microphone ended it. */
  function bleedCheckOver(G) {
    if (G.status !== "checking") return Promise.resolve();
    return new Promise((resolve) => {
      const off = G.on((status) => {
        if (status === "checking") return;
        off();
        resolve();
      });
    });
  }

  /** The loop's first note, or its first chord, as the loop will play it: what the check plays, and how hard. */
  function bleedProbeNotes(opts) {
    const base = window.VT_PROGRESSIONS?.[state.selectedProg];
    const prog = base && typeof window.VTTransposeProgression === "function" ? window.VTTransposeProgression(base, state.octaveShift || 0) : base;
    const F = window.VT_NOTE_FREQ || {};
    if (!prog?.chords?.length) return { freqs: [], velocity: 0.42 };
    if (opts.oneNote) {
      const first = window.VTMelodicEvents?.(prog)?.[0];
      return { freqs: first ? [F[first.note]] : [], velocity: 0.55 };
    }
    return { freqs: prog.chords[0].notes.map((n) => F[n]), velocity: 0.42 };
  }

  /**
   * The frame as the take may score it. While a loop's piano (or the check's
   * note) can be in the microphone and no check has passed, its pitch and its
   * sound are taken out: the mode, the highway and its game see silence, and
   * the hold readout shows none. A frame of the learner's own turn, a frame
   * after a passed check, and a reference note's frames (no loop: its modes
   * wait for the piano themselves) go on unchanged.
   */
  function heardFrame(frame) {
    const NG = window.VTNoiseGuard;
    if (!NG) return frame;
    NG.bleed.feed(frame);
    const heard = pianoTakenOut(frame, NG.bleed);
    noteInputBand(heard, NG);
    paintTurn(NG.bleed);
    return heard;
  }

  function pianoTakenOut(frame, G) {
    const P = window.VTPiano;
    if (G.creditable(P) || !(P?.loopActive || G.status === "checking")) return frame;
    if (frame.sounding) state.bleedVoicedAt = performance.now();
    return { ...frame, rawFreq: null, voiceFreq: null, voiced: false, sounding: false, holdSec: 0, holdSolid: false, holdGrace: false, pianoTurn: true };
  }

  /** A hold the engine logged that the piano sounded into (within it, or its end's silence) is not the learner's. */
  function holdHadPiano(sec) {
    const at = state.bleedVoicedAt;
    return !!at && performance.now() - at < sec * 1000 + (window.VT_SILENCE_END_MS || 1500) + 500;
  }

  /**
   * A call microphone (a Bluetooth headset's 8 kHz band) reaches the page at
   * the context's rate; the probe hears its missing top band over the
   * learner's voice. The frame says so (inputBand) for the resonance
   * readings, its loudness is processed input, and the learner is told once
   * a visit. The verdict is kept across takes on one microphone.
   */
  function noteInputBand(frame, NG) {
    const probe = bandProbeFor(NG);
    probe.feed(frame);
    const band = probe.verdict;
    frame.inputBand = band;
    NG.input.band = band;
    if (band !== "narrow") return;
    frame.processedInput = true;
    if (state.narrowSaid) return;
    state.narrowSaid = true;
    toast(tt("noise.narrow"), { kept: true });
  }

  function bandProbeFor(NG) {
    const stream = state.practice?.stream || null;
    if (!state.bandProbe || stream !== state.bandStream) {
      const label = stream?.getAudioTracks?.()[0]?.label || "";
      if (!state.bandProbe || label !== state.bandLabel) state.bandProbe = new NG.NarrowbandProbe();
      state.bandStream = stream;
      state.bandLabel = label;
    }
    return state.bandProbe;
  }

  /** Which note the room is in now: nothing, a check, or a loop in turns (and whose turn it is). */
  function bleedNoteKind(G) {
    if (!G || state.view !== "exercise" || $("#ios-hear")?.hidden === false) return "";
    if (G.status === "checking") return "checking";
    if (!state.practice?.running || !window.VTPiano?.loopActive || !window.VTPiano.turns) return "";
    if (G.status === "bleed") return "bleed";
    return G.reason === "unsure" ? "unsure" : "unchecked";
  }

  function paintBleedNote() {
    const note = $("#bleed-note");
    if (!note) return;
    const kind = bleedNoteKind(bleedGuard());
    note.hidden = !kind;
    note.dataset.kind = kind;
    note.classList.toggle("is-compact", !!kind && kind !== "checking" && !!state.bleedNoteClosed);
    if (!kind) return;
    const text = $("#bleed-text");
    if (text) text.textContent = tt(`noise.${kind}`);
    const actions = $("#bleed-actions");
    if (actions) actions.hidden = kind === "checking";
    const close = $("#btn-bleed-close");
    if (close) close.hidden = kind === "checking" || !!state.bleedNoteClosed;
    paintTurn(bleedGuard());
  }

  /** In turns: "Escucha" while the piano's note (or its tail) sounds, "Tu turno" in its silence. */
  function paintTurn(G) {
    const el = document.getElementById("bleed-turn");
    if (!el) return;
    const P = window.VTPiano;
    const on = !!(P?.loopActive && P.turns && state.practice?.running);
    const word = on ? tt(G.creditable(P) ? "noise.turnYou" : "noise.turnListen") : "";
    if (el.textContent !== word) el.textContent = word;
    if (el.hidden === on) el.hidden = !on;
    el.classList.toggle("is-you", on && G.creditable(P));
  }

  /** Check again now (earphones plugged in, the volume turned down): the loop stops, the room is heard, the loop starts again. */
  async function retryBleedCheck() {
    const G = bleedGuard();
    if (!G || G.status === "checking" || !state.practice?.running) return;
    VTPiano.stopAll();
    G.reset("retry");
    await playSelectedProgression(true, soundTicket());
  }

  /**
   * A passed check stopped holding (another audio device, more MIC gain)
   * while its loop plays along with the learner: that loop would earn
   * nothing from here on, so it stops and the room is checked again.
   */
  async function recheckLiveLoop() {
    if (!state.practice?.running || !VTPiano.loopActive || VTPiano.turns) return;
    VTPiano.stopAll();
    await playSelectedProgression(true, soundTicket());
  }

  /** Open "Prepara tu espacio" (the first section of "Pasos y consejos", unfolded too) and take the learner to it. */
  function openSpaceGuide() {
    const guide = $("#space-guide");
    if (!guide) return;
    if (!state.guideOpen) $("#btn-toggle-guide")?.click();
    guide.open = true;
    guide.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    guide.querySelector("summary")?.focus({ preventScroll: true });
  }

  function bindNoiseGuard() {
    const G = bleedGuard();
    if (!G) return;
    G.on((status, g) => {
      // Another microphone: its band is heard again too
      if (g.reason === "device") state.bandProbe = null;
      paintBleedNote();
      if (status === "unchecked" && (g.reason === "device" || g.reason === "gain")) recheckLiveLoop();
    });
    $("#btn-bleed-retry")?.addEventListener("click", () => retryBleedCheck());
    $("#btn-bleed-setup")?.addEventListener("click", openSpaceGuide);
    const closeNote = (closed) => {
      state.bleedNoteClosed = closed;
      paintBleedNote();
      // The button pressed is gone: its counterpart takes the focus
      $(closed ? "#btn-bleed-more" : "#btn-bleed-retry")?.focus({ preventScroll: true });
    };
    $("#btn-bleed-close")?.addEventListener("click", () => closeNote(true));
    $("#btn-bleed-more")?.addEventListener("click", () => closeNote(false));
    $("#btn-ios-yes")?.addEventListener("click", () => iosHearStep(""));
    $("#btn-ios-no")?.addEventListener("click", () => {
      iosHearStep("help");
      $("#btn-ios-ok")?.focus({ preventScroll: true });
    });
    $("#btn-ios-ok")?.addEventListener("click", () => iosHearStep(""));
  }

  /**
   * `onCheck`: called when this loop has to wait for the room's check, with
   * the check's note already scheduled (playLoopAndSee goes live then).
   */
  async function playSelectedProgression(loop, current = soundTicket(), onCheck = null) {
    try {
      await VTPiano.ensure();
      await VTPiano.resume?.();
      if (!current()) return;
      if (!state.selectedProg || !VT_PROGRESSIONS?.[state.selectedProg]) {
        state.selectedProg = "prog1";
      }
      // A loop under a live microphone: does it hear the piano? (checked once per exercise)
      const turns = await loopTurns(loop, pianoOptions(), onCheck);
      if (!current() || turns === null) return;
      // Read once the check is over: an option changed during it (its
      // hot-apply waited for the check too) is this loop's own
      const opts = pianoOptions();
      // Sustain default ON for practice loops (helps newbies home in)
      if (opts.sustain == null) opts.sustain = true;
      VTPiano.onChordChange = followChords(opts);
      // Full progression max range — locked for this option (chords must not re-scale)
      lockHighwayForProgression(state.selectedProg);
      const prog = await VTPiano.playProgression(state.selectedProg, {
        loop: !!loop,
        chordSec: opts.chordSec,
        arpeggio: opts.arpeggio,
        oneNote: opts.oneNote,
        sustain: opts.sustain,
        sustainSec: opts.sustainSec,
        octaveShift: state.octaveShift || 0,
        turns
      });
      paintBleedNote();
      // null: a Stop, or a newer progression, came while the piano waited for its context
      if (!prog) return;
      // Re-apply same lock (same option) — never shrink to current chord
      // prog is already transposed by playProgression
      if (state.pitchViz) state.pitchViz.setProgressionRange(prog);
      // Kept so a language switch can write the line again (paintChordDesc)
      state.chordPlayHint = {
        oneNote: !!opts.oneNote,
        arpeggio: !!opts.arpeggio,
        sustain: !!opts.sustain,
        sustainSec: opts.sustainSec
      };
      paintChordDesc();
      toast(progressionToast(loop, opts));
    } catch (e) {
      toast(tt("toast.audioStartFail"));
      console.error(e);
    }
  }

  function ensurePitchViz() {
    const canvas = $("#pitch-canvas");
    if (!canvas) return null;
    if (!state.pitchViz) {
      state.pitchViz = new VTPitchVisualizer(canvas);
      state.pitchViz.onStats = (stats) => updatePitchStatsLabel(namedInPage(stats));
    }
    if (!state.pitchGame) {
      state.pitchGame = new VTPitchGame();
      state.pitchGame.onUpdate = updateGameHud;
      state.pitchGame.onLock = onChallengeNoteLocked;
    }
    state.pitchViz.attachGame(state.pitchGame);
    // Paint after layout: double rAF so clientWidth reflects fitted stage
    if (!state.practiceLive) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          try {
            state.pitchViz?.redrawIdle?.();
          } catch {
            /* ignore */
          }
        });
      });
    }
    return state.pitchViz;
  }
  // Modes may resolve nearest multi-lane tone via this hook
  window.VTGetPitchViz = () => state.pitchViz;

  function updateGameHud(snap) {
    if (!snap) return;
    const score = $("#hud-score");
    const combo = $("#hud-combo");
    const acc = $("#hud-acc");
    const q = $("#hud-quality");
    if (score) score.textContent = String(snap.score);
    if (combo) combo.textContent = `×${snap.combo}`;
    if (acc) acc.textContent = `${snap.accuracyPct}%`;
    if (q) {
      const es =
        (window.VTI18n && VTI18n.lang === "es") ||
        (document.documentElement.lang || "").startsWith("es");
      const labels = es
        ? { perfect: "PERFECTO", good: "BIEN", close: "CERCA", off: "BÚSCALA", "—": "—" }
        : { perfect: "PERFECT", good: "GOOD", close: "CLOSE", off: "FIND IT", "—": "—" };
      q.textContent = labels[snap.quality] || snap.quality;
      q.className = "hud-quality " + (snap.quality === "—" ? "" : snap.quality);
    }
  }

  /** The toast for a challenge note that is over: locked, or (info.timedOut) its time ran out. */
  function challengeToast(prevNote, nextNote, info) {
    // A note whose time ran out was not locked: the toast only names the next one
    const key = info && info.timedOut ? (nextNote ? "toast.timedNext" : "toast.timedDone") : nextNote ? "toast.lockedNext" : "toast.lockedDone";
    toast(tt(key, { prev: prevNote, next: nextNote }));
  }

  async function onChallengeNoteLocked(prevNote, nextNote, info) {
    challengeToast(prevNote, nextNote, info);
    // Only retarget — highway range already locked to full challenge pool
    const nextS = effectiveNoteName(nextNote);
    if (nextS && VT_NOTE_FREQ[nextS]) {
      state.practice.setTargetFreq(VT_NOTE_FREQ[nextS]);
      if (state.pitchViz) state.pitchViz.setTargetNoteName(nextS, VT_NOTE_FREQ);
      try {
        const sec = $("#chk-sustain")?.checked ? Number($("#sustain-sec")?.value || 4) : 2.5;
        await VTPiano.playRefPitch(nextS, sec, true);
      } catch {
        /* piano optional */
      }
    }
    fillGameAccuracy();
  }

  /** The challenge's hit rate on the accuracy slider, as the microphone's estimate (2–5), once the game has heard enough. */
  function fillGameAccuracy() {
    const accInput = $('#metrics-form [name="accuracy"]');
    if (!accInput || accInput.type !== "range" || !gameEstimates()) return;
    setMicRating(accInput, floorRating(state.pitchGame.accuracyPct(), [80, 60, 40]), "game");
  }

  /**
   * Whether the pitch game's readings may be kept as estimates: it heard at
   * least MIN_VOICED_MS of voice this take, and the mode does not measure
   * pitch itself. A silent or refused microphone was saved as 2/5, and a note
   * locks after 0.8 s in the band.
   * @param {number} [heardMs] the take's voice heard: the live game's, or at save the rated take's (state.rate.pitch)
   */
  function gameEstimates(heardMs = state.pitchGame?.totalMs) {
    if (!state.pitchGame || modeMeasuresPitch()) return false;
    return heardMs >= MIN_VOICED_MS;
  }

  /** The pitch game's share or run on 2–5: 5 at or past the first floor, one less under each, 2 under the last. */
  function floorRating(x, floors) {
    const i = floors.findIndex((floor) => x >= floor);
    return i < 0 ? 2 : 5 - i;
  }

  /** Human label for practice mode ids (toasts / chips — never show camelCase). */
  /**
   * Mode names for the "live" toast, [es, en]. A mode not listed reads as its
   * id split into words.
   */
  const MODE_NAMES = {
    rateLadder: ["Escalera de ritmo", "Rate ladder"],
    volumeSteady: ["Volumen estable", "Steady volume"],
    volumeLadder: ["Escalera de volumen", "Volume ladder"],
    shAirLadder: ["Escalera de aire SH", "SH air ladder"],
    breathS: ["Soporte de aire", "Breath support"],
    pitchHold: ["Sostén de tono", "Pitch hold"],
    pitchMatch: ["Afinar nota", "Pitch match"],
    pitchChord: ["Acordes / solfeo", "Chords / solfege"],
    pitchSong: ["Canción", "Song stanzas"],
    scaleSteps: ["Escala", "Scale steps"],
    sirenRange: ["Sirenas", "Sirens"],
    sovtFlow: ["Flujo SOVT", "SOVT flow"],
    humTargets: ["Tarareo", "Hum targets"],
    onsetReps: ["Ataques suaves", "Easy onset"],
    staccatoLegato: ["Staccato / legato", "Staccato / legato"],
    dynamicSwell: ["Dinámica", "Dynamics"],
    pitchContour: ["Contorno", "Pitch contour"],
    weekPlan: ["Plan 12 semanas", "12-week plan"],
    recordOnly: ["Grabar y revisar", "Record & review"],
    pauseDetect: ["Pausas", "Pauses"],
    fillerDetect: ["Muletillas", "Fillers"],
    voiceDrill: ["Práctica guiada", "Guided practice"],
    countPace: ["Cuenta a ritmo", "Paced counting"],
    articulationContrast: ["Contraste con bolígrafo", "Pen contrast"],
    speechEnergy: ["Conversación", "Conversation"],
    reviewSession: ["Grabar y revisar", "Record & review"],
    metronomeSpeech: ["Fluidez con metáforas", "Metaphor fluency"],
    keyPointPace: ["Ritmo y punto clave", "Pace and key point"],
    gestureReps: ["Gestos con intención", "Purposeful gestures"],
    facePhases: ["Expresión facial", "Facial expression"],
    concisionGate: ["Puerta de concisión", "Concision gate"],
    storyTimer: ["Historia con pico", "Story with a peak"],
    authorityLand: ["Cierre con autoridad", "Authority close"],
    energyMatch: ["Ajustar la energía", "Energy match"],
    releaseFlow: ["Soltar mandíbula y cuello", "Jaw & neck release"],
    breathCycle: ["Respiración costo-abdominal", "Low rib & belly breath"],
    openSpace: ["Espacio interno", "Inner space"],
    vowelLadder: ["Cinco vocales", "Five vowels"],
    resonanceZone: ["Zonas de resonancia", "Resonance zones"],
    placementAB: ["Comparar colocaciones", "Placement compare"],
    trillSolfege: ["Solfeo en trino de labios", "Lip-trill solfège"],
    classScale: ["Escalas con M", "M scales"],
    melodyMemory: ["Memoria melódica", "Melody memory"],
    chordHold: ["Mantener la nota en el acorde", "Hold your note in the chord"],
    harmonyLine: ["Armonizar la frase", "Harmonise the phrase"],
    vowelBridge: ["De I a A", "I to A"],
    twangCompare: ["Twang con ney y hey", "Twang on ney and hey"]
  };

  function modeDisplayName(modeId) {
    const es =
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es");
    const names = MODE_NAMES[modeId];
    // A mode with no name here is called plain "practice": its id never reaches the learner
    return names ? names[es ? 0 : 1] : es ? "práctica" : "practice";
  }

  function setPracticeUI(live) {
    const wasLive = !!state.practiceLive;
    state.practiceLive = live;
    // Set again by runLiveTake when this take goes on without the microphone it asked for.
    state.liveWithoutMic = false;
    syncPracticeBodyState(live);
    if (live) {
      state.practiceStarting = false;
      // A new take: the last one's numbers no longer describe what is on the card
      clearTakeSummary();
    }
    paintPracticeControls(live);
    syncStageNow();
    if (live) enterLivePractice();
    else {
      flushPracticeClock();
      if (wasLive) leaveLivePractice();
    }
    // The rating card describes the take as it now stands: a Start on its way, a take live, a take over. It was
    // drawn only when a take was reset or rated, so it told a live take, or one whose clock had run out under the
    // step's "¡Listo!", "Primero pulsa Empezar" (red team round 3 of QA-86).
    paintRating();
  }

  /** The body class for the compact pitch strip, and the manual-sound state a stopped take must not keep. */
  function syncPracticeBodyState(live) {
    // U7: body class drives compact vs expanded pitch score strip
    try {
      document.body.classList.toggle("practice-live", !!live);
    } catch {
      /* ignore */
    }
    if (!live) {
      try {
        state.practice?.setManualSound?.(false, null, { forceClear: true });
        state._spaceDown = false;
        $("#mic-sens-hud")?.classList.remove("is-manual", "is-manual-grace");
      } catch {
        /* ignore */
      }
    }
    try {
      state._updateManualHintVisibility?.();
    } catch {
      /* ignore */
    }
  }

  /**
   * The status pill's word. A take that asked for the microphone and runs
   * without it (refused or missing: the clock or the piano go on, VG-40) said
   * "En vivo", which reads as "listening"; it says "Sin micrófono" instead.
   */
  function practicePillText() {
    if (!state.practiceLive) return tt("practice.ready");
    return tt(state.liveWithoutMic ? "practice.liveNoMic" : "practice.live");
  }

  /** Start and Stop, and the status pill, for a take that is or is not running. */
  function paintPracticeControls(live) {
    const start = $("#btn-practice-start");
    const stop = $("#btn-practice-stop");
    if (start) {
      start.hidden = live || state.practiceStarting;
      start.disabled = !!(live || state.practiceStarting);
      start.setAttribute("aria-busy", state.practiceStarting ? "true" : "false");
    }
    if (stop) stop.hidden = !live;
    const pill = $("#practice-status");
    if (pill) {
      pill.textContent = practicePillText();
      pill.classList.toggle("live", live);
      pill.classList.toggle("no-mic", live && !!state.liveWithoutMic);
      // "Tiempo" labels the clock: an exercise with no clock has nothing to label
      pill.hidden = !live && !(state.timer.total > 0);
    }
  }

  /**
   * A take is over: the stage is fitted again, on the next frame, once Detener
   * has given its place back to Empezar. Only a take that ran to the end of its
   * clock got a fit (setExerciseEnded); one stopped early kept the height its
   * rails had grown it to, and would keep what it gave up for the take (design:
   * stage-relief), the cue, hidden.
   */
  function leaveLivePractice() {
    requestAnimationFrame(fitHighwayToViewport);
  }

  /** A take is running: the practice clock for the leave prompt (>=10% of the exercise), focus off the buttons, layout re-fitted. */
  function enterLivePractice() {
    state.sessionPractice.everStarted = true;
    if (state.sessionPractice.liveSince == null && !document.hidden) {
      state.sessionPractice.liveSince = performance.now();
    }
    // Permission can resolve after visibilitychange: the timer must exclude
    // that initial hidden interval too, even though no live clock ran yet.
    if (document.hidden && state.sessionPractice.hiddenSince == null) {
      state.sessionPractice.hiddenSince = performance.now();
    }
    // Blur Start/Stop so Space is not consumed as button activation (browser default)
    try {
      $("#btn-practice-start")?.blur?.();
      $("#btn-practice-stop")?.blur?.();
      const stage = document.getElementById("highway-stage");
      if (stage) {
        if (!stage.hasAttribute("tabindex")) stage.setAttribute("tabindex", "-1");
        stage.focus({ preventScroll: true });
      } else {
        document.body?.focus?.({ preventScroll: true });
      }
    } catch {
      /* ignore */
    }
    // Remeasure bottom rail after live layout (mode panel may reflow)
    requestAnimationFrame(() => {
      fitHighwayToViewport();
      setTimeout(fitHighwayToViewport, 60);
    });
  }

  /** Exercises that use piano/ref pitch should play sound by default on Start */
  function exerciseWantsSound(ex, profile) {
    if (!ex) return false;
    return !!(
      profile?.autoPiano ||
      ex.audio?.piano ||
      profile?.refPitch ||
      ex.audio?.refPitch ||
      ex.progressions ||
      ex.audio?.progressions ||
      ex.songs
    );
  }

  function autoPianoChecked() {
    const el = $("#chk-auto-piano");
    // Default ON when checkbox missing or when it is checked
    return !el || el.checked !== false;
  }

  /**
   * Modes that open on silent steps and sound their own reference note at the
   * first step that needs one: s19 (openSpace) and the guided voice drills.
   */
  // The class-2 lessons (js/modes/) play their own demo, step by step.
  const OWN_REFERENCE_MODES = ["openSpace", "voiceDrill", "classScale", "melodyMemory", "chordHold", "harmonyLine", "vowelBridge", "twangCompare"];

  /**
   * Whether Empezar itself starts the piano: an exercise that wants sound,
   * unless its mode sounds its own reference when a step asks for it.
   */
  function soundsOnStart(ex, profile) {
    return exerciseWantsSound(ex, profile) && !OWN_REFERENCE_MODES.includes(profile?.mode);
  }

  /** Seconds each reference or chord is held: the sustain box, or 2.5 s with sustain off (a learner's "off" is kept). */
  function soundSeconds() {
    const sustainOn = $("#chk-sustain")?.checked !== false; // sustain default ON
    return sustainOn ? Number($("#sustain-sec")?.value || 4) : 2.5;
  }

  /** profile.noProgression: the mode walks its own notes; no chord loop under it. */
  function exerciseHasProgression(ex, profile) {
    return !profile.noProgression && !!(ex.progressions?.length || ex.songs?.length || ex.audio?.progressions);
  }

  /** A progression is selected before looping. */
  function selectDefaultProgression(ex) {
    if (state.selectedProg) return;
    if (ex.progressions?.length) state.selectedProg = ex.progressions[0];
    else if (ex.songs?.length) state.selectedProg = ex.songs[0].prog || "prog1";
    else state.selectedProg = "prog1";
  }

  /** What startExerciseSound plays: the hold length, and whether it is a challenge note, a loop or a reference. */
  function soundPlan(ex, profile) {
    if (profile.autoArpeggio && $("#chk-arpeggio")) {
      $("#chk-arpeggio").checked = true;
    }
    const sec = soundSeconds();
    const inChallenge = !!(profile.pitchChallenge && state.pitchGame?.challengeMode);
    const hasProg = exerciseHasProgression(ex, profile);
    if (hasProg) selectDefaultProgression(ex);
    // A mode that owns its targets (profile.ownsTarget) already chose the first
    // note in onStart(). Sound that one, not the generic refPitch: otherwise the
    // reference the user hears — and the target this sets — is a different note
    // from the one the mode is waiting for, so no hold can ever be credited.
    const owned = profile.ownsTarget ? state.modeInstance?.state?.wantName : null;
    // An owning mode sounds each target itself (about 1.5 s): a 4 s replay
    // on top kept the piano ringing, and a hold waits for the piano to stop
    return { sec, inChallenge, hasProg, owned, refSec: owned ? Math.min(sec, 1.5) : sec };
  }

  /**
   * The loop, and whether it is now sounding. When the room is checked first,
   * the answer comes as the check's note is scheduled: the take goes live
   * then, as Start always did, its frames taken out until the room was
   * heard (pianoTakenOut), and the loop follows the check on its own.
   */
  async function playLoopAndSee(current) {
    // Only a Start takes the early answer, to go live; an option hot-applied
    // (or the keep-alive) answers once its loop sounds, so "applied" means heard
    const early = !!state.practiceStarting;
    let checking;
    const asked = new Promise((resolve) => {
      checking = resolve;
    });
    const loop = playSelectedProgression(true, current, early ? () => checking(true) : null);
    loop.then(
      () => checking(false),
      () => checking(false)
    );
    if (!(await asked)) await loop;
    return !!(VTPiano.loopActive || (VTPiano.playing && VTPiano.playing.length));
  }

  /** The pitch challenge's current note: true once it was asked for. */
  async function playChallengeNote(ex, profile, plan) {
    const note = effectiveNoteName(
      state.pitchGame?.currentChallengeNote?.() || profile.refPitch || ex.audio?.refPitch
    );
    if (note) await VTPiano.playRefPitch(note, plan.sec, true);
    return !!note;
  }

  /** The exercise's reference note, which is also the take's target. */
  async function playExerciseRef(note, plan) {
    const f = await VTPiano.playRefPitch(note, plan.refSec, true);
    if (f) {
      state.practice.setTargetFreq(f);
      if (state.pitchViz) state.pitchViz.setTargetFreq(f);
    }
    return true;
  }

  /** The exercise's own sound: true once it was asked for. */
  async function playPlannedSound(ex, profile, plan, current) {
    if (plan.inChallenge) return playChallengeNote(ex, profile, plan);
    if (plan.hasProg && ex.audio?.piano !== false) return playLoopAndSee(current);
    const note = effectiveNoteName(plan.owned || profile.refPitch || ex.audio?.refPitch);
    if (note) return playExerciseRef(note, plan);
    if (!ex.audio?.piano) return false;
    // Piano flagged without specific ref — still play default mid progression
    if (!state.selectedProg) state.selectedProg = "prog1";
    return playLoopAndSee(current);
  }

  /** Safety net: the profile wants sound but nothing was scheduled (a misconfigured exercise). */
  async function playFallbackRef(ex, profile, plan) {
    try {
      const fallback = effectiveNoteName(profile.refPitch || ex.audio?.refPitch || "C3");
      await VTPiano.playRefPitch(fallback, plan.sec, true);
      const started = !!(VTPiano.playing && VTPiano.playing.length);
      if (started) {
        console.warn("[VT] startExerciseSound fallback ref", fallback, ex.id);
      }
      return started;
    } catch (e) {
      console.warn("Piano fallback failed", e);
      return false;
    }
  }

  /** Still silent or suspended: recreate the graph and play the same sound once more. */
  async function recoverPlannedSound(ex, profile, plan, current) {
    try {
      await VTPiano.unlock?.();
      await VTPiano.resume?.();
      if (!current()) return;
      if (plan.hasProg) await playSelectedProgression(true, current);
      else if (plan.owned || profile.refPitch || ex.audio?.refPitch) {
        // The same note, and length, as the first try
        await VTPiano.playRefPitch(effectiveNoteName(plan.owned || profile.refPitch || ex.audio.refPitch), plan.refSec, true);
      }
    } catch (e) {
      console.warn("Piano recover failed", e);
    }
  }

  function pianoSounding(started) {
    return !!(
      started &&
      VTPiano.ctx &&
      VTPiano.ctx.state !== "closed" &&
      (VTPiano.isLive?.() || (VTPiano.playing && VTPiano.playing.length > 0) || VTPiano.loopActive)
    );
  }

  /**
   * The exercise's piano, or its reference note, with one recovery if it came up
   * silent. `current` is the take that asked (soundTicket): once Stop or a newer
   * Start replaced it, no further sound is asked for, and a request the piano
   * dropped at the Stop is not taken for silence to retry.
   */
  async function startExerciseSound(ex, profile, current = soundTicket(ex)) {
    if (!ex || !window.VTPiano) return false;
    if (!autoPianoChecked() || !soundsOnStart(ex, profile)) return false;
    await readyPianoForSound();
    if (!current()) return false;

    const plan = soundPlan(ex, profile);
    let started = await playPlannedSound(ex, profile, plan, current);
    // A loop the piano dropped at a Stop is not silence: no fallback note for a replaced take
    if (!current()) return false;
    if (!started && exerciseWantsSound(ex, profile)) started = await playFallbackRef(ex, profile, plan);
    if (started && pianoNotRunning()) await recoverPlannedSound(ex, profile, plan, current);
    // Replaced while the fallback or the recovery waited: the piano sounding now is the next take's
    if (!current()) return false;
    return pianoSounding(started);
  }

  /** Unlock Web Audio (recreates the context if a prior mic stop closed it). */
  async function readyPianoForSound() {
    await VTPiano.ensure();
    await VTPiano.resume?.();
    if (VTPiano.ctx?.state !== "running") await VTPiano.unlock?.();
  }

  function pianoNotRunning() {
    return !!VTPiano.ctx && VTPiano.ctx.state !== "running";
  }

  /**
   * "↻ Otra vez" after a rated take starts a new take: its own practice
   * clock, its own history entry and an unanswered card. The saved flag
   * used to carry over, so the second take was never recorded and leaving
   * it did not ask.
   */
  /**
   * The end-of-task card belongs to the task that just ended. A new take, a new exercise or a routine takes it
   * away, so it never rides into practice ("nunca durante la práctica", terms.html). It used to stay in the
   * rating card through the next take, and visible between a later routine's steps (docs/48 section 11).
   */
  function clearPostSessionAd() {
    try {
      window.VTAds?.clearSlot?.(document.getElementById("ad-slot-post-session"));
    } catch {
      /* ignore */
    }
  }

  /**
   * After a Save the next take begins a new open, with the step's clock and an unanswered card.
   * @returns {boolean} a new open was begun
   */
  function startNewTakeAfterSave() {
    const asked = state.sessionPractice.askedSec;
    if (state.sessionPractice.saved) {
      resetSessionPractice();
      // "Otra vez" is a new take, with the step's whole clock. The timer belonged to the open and ran on from the
      // saved take, so the new take's card read that take's time, and its time away (red team round 1 of QA-77).
      resetTimer();
      // "30 s más" asked for a length of its own, and the reset ran the step's whole 1:30 (red team round 2).
      if (asked > 0) timeTakeAsAsked(asked);
      // The saved take's answer goes with it. Both callers draw the card again once their take's state is set
      // (setPracticeUI), so the order of this paint against the clock no longer decides what the card says.
      resetRating();
      const scored = $("#score-result");
      if (scored) scored.hidden = true;
      clearTakeRatings();
      return true;
    }
    return false;
  }

  /** The new take runs the length "30 s más" asked for, and its card and leave question measure it against that. */
  function timeTakeAsAsked(sec) {
    state.timer.remaining = sec;
    state.sessionPractice.lengthSec = sec;
    $("#timer-display").textContent = formatTime(sec);
  }

  /**
   * Start on a paused routine's own step resumes the routine: the visitor is practising it again. Left paused,
   * its steps were taken one after another while History drew an ad between them, because a paused routine is
   * not practice to the ad gate (js/ads.js routineUnderWay; docs/48 section 11, third red team).
   */
  function resumeRoutineOnStart() {
    if (!state.structured || VTSession.get()?.status !== "paused") return;
    if (VTSession.currentExerciseId() !== state.exercise?.id) return;
    VTSession.resume();
    updateSessionBanner();
  }

  /**
   * A recorded take left playing (the rating card's, or History's) would play
   * on through the next take: the microphone, without echo cancellation, hears
   * it as the learner, the hold log keeps its holds and the new recording holds
   * it (QA-79). Start stops every take player; a mode's own sounds are its own.
   */
  function pauseTakePlayers() {
    document.querySelectorAll("audio.audio-player").forEach((a) => {
      try {
        if (!a.paused) a.pause();
      } catch {
        /* a player that cannot pause is not playing */
      }
    });
  }

  /**
   * Pausing at Start was not enough: the last take's player stays in the open rating card, and ▶, a media key
   * or the system's Now Playing control played it into the live microphone (red team round 1 of QA-79). While
   * a take is live or starting, a take player that starts is stopped again and the learner is told why.
   */
  function bindTakePlayerGuard() {
    document.addEventListener(
      "play",
      (e) => {
        const a = e.target;
        if (!(a instanceof HTMLMediaElement) || !a.classList.contains("audio-player")) return;
        if (!state.practiceLive && !state.practiceStarting) return;
        a.pause();
        toast(tt(stoppedPlayerToast(a)));
      },
      true
    );
  }

  /**
   * What a take player stopped mid-take is told, by what is true now (red team round 3 of QA-79). The rating
   * card's recording is replaced by this take's own when a take that records stops: not yet in Historial, the
   * way to keep it is its Save, on the same card; already there, Historial is where it can be heard, since the
   * card will no longer hold it (and its Save is disabled). Anything else can be heard once the take is over. A
   * Start still opening the microphone is not singing yet. History's players are never told to save to Historial.
   * @param {HTMLMediaElement} a the player that was stopped
   * @returns {string} the toast's key
   */
  function stoppedPlayerToast(a) {
    const save = $("#btn-save-rec");
    const cardTake = !!a.closest("#playback-area") && !!save;
    if (cardTake && takeUnderWayRecords()) return save.disabled ? "toast.playerInHistory" : "toast.playerReplaced";
    return state.practiceLive ? "toast.playerMidTake" : "toast.playerStarting";
  }

  /** The take live or on its way records: the recorder runs, or the Start asked for it and the microphone is opening. */
  function takeUnderWayRecords() {
    if (state.practiceLive) return !!state.practice.recording;
    const ex = state.exercise;
    return !!ex && startPlan(ex, getProfile(ex)).wantRecord;
  }

  /** The two halves of a double press, by the usual system setting. */
  const DOUBLE_PRESS_MS = 500;

  /** Start and Stop take no press for a moment: each comes up where the other was, under the hand. */
  function holdStartStop() {
    state.startStopHeldUntil = performance.now() + DOUBLE_PRESS_MS;
  }

  /**
   * Start or Stop as the learner presses it. The second half of a double press
   * lands on the button that took the first one's place: on Stop it began a new
   * take at once, which let go of the recording of the one just sung, and on
   * Start it ended the take as it began (docs/79, round 2). A mouse says which
   * press is the second; a finger does not in every browser, so there both wait.
   */
  function onStartStopPress(event, act) {
    if (event.detail > 1 || performance.now() < (state.startStopHeldUntil || 0)) return;
    const finger = event.pointerType ? event.pointerType === "touch" : matchMedia("(pointer: coarse)").matches;
    if (finger) holdStartStop();
    act();
  }

  async function startPractice() {
    const ex = state.exercise;
    if (!ex || state.practiceLive || state.practiceStarting) return;
    // A Start would resume the paused routine on a voice that hurts (resumeRoutineOnStart)
    if (state.restStop) return showRestStop();
    hideStepDone();
    setExerciseEnded(false);
    pauseTakePlayers();
    const profile = getProfile(ex);
    // Generation token: Stop / leave / exercise switch aborts in-flight Start
    const gen = ++state.practiceGen;
    const stillThisStart = () => gen === state.practiceGen && state.exercise === ex;
    const pianoStop = VTPiano._stopGen;

    try {
      if (startsElsewhere(ex, profile)) return;

      // A take started after "Puntuar ahora" answers the leave question as "Seguir practicando" does: the way out
      // it kept belonged to the take it asked about, and a later rating took it (SM-PRA-06, red team round 4).
      state.pendingLeave = null;
      startNewTakeAfterSave();
      clearPostSessionAd();
      resumeRoutineOnStart();
      state.practiceStarting = true;
      setPracticeUI(false); // hides/disables Start while bootstrapping
      trackPracticeStart(ex, profile);

      const plan = startPlan(ex, profile);
      // Unlock audio on the Start click (user gesture) — required by browsers.
      // Must happen before any await that yields (getUserMedia breaks the gesture).
      if (plan.wantPiano) await unlockPianoForStart();
      if (!stillThisStart()) return;

      mountModeForStart(ex, profile);
      const take = wireEngineForTake(ex, profile);
      if (profile.showPitch) preparePitchForTake(ex, profile);

      // Mic first: getUserMedia dialog often suspends AudioContext if piano
      // already started — then solfege/ref sound goes silent for the whole session.
      // No await when the take needs no microphone: such a Start goes live in the same task, as before the split
      const micOk = plan.needsMic || plan.wantRecord ? await startMicForTake(plan) : true;
      if (!stillThisStart()) return abandonReplacedStart(pianoStop);

      // Resume + start piano AFTER mic so context is running again
      const soundOk = plan.wantPiano ? await startSoundForTake(ex, profile, stillThisStart) : false;
      if (!stillThisStart()) return abandonReplacedStart(pianoStop);

      goLive(ex, profile, plan, { micOk, soundOk }, take);
    } catch (e) {
      console.error(e);
      state.practiceStarting = false;
      setPracticeUI(false);
      toast(tt("toast.mic"));
    }
  }

  /**
   * A Start that leads somewhere else: the week plan opens its dashboard, and
   * a first microphone exercise first says what the browser is about to ask.
   * True when this Start ends here.
   */
  function startsElsewhere(ex, profile) {
    // weekPlan: open dashboard instead of forcing mic
    if (profile.mode === "weekPlan") {
      state.modeInstance?.onStart?.();
      document.getElementById("btn-plan")?.click();
      toast(tt("toast.planOpened"));
      return true;
    }

    // Say what the browser is about to ask, once per browser, before it
    // asks. A denial is only undoable in browser settings, and on a pitch
    // exercise it currently reads as success — the piano plays and the
    // highway moves with only the voice line missing. This sits before
    // setPracticeUI(false) so #btn-practice-start is still focusable for
    // the focus trap to return to.
    const wantsMic = profile.showPitch || profile.showLevel || profile.showHold;
    if (!wantsMic || !window.VTTour?.needsMicPrimer?.()) return false;
    // The primer used to say the same thing on every exercise — that the
    // piano keeps playing and only the pitch readout is lost. Roughly half
    // the exercises that show it have no piano and no pitch readout at all,
    // including the one the home page's own first-practice button opens.
    window.VTTour.showMicPrimer(() => {
      // Only for the exercise it was asked on, still on screen: a late
      // answer must not open the mic behind another page.
      if (state.view === "exercise" && state.exercise === ex) startPractice();
    }, {
      piano: exerciseWantsSound(ex, profile),
      // A paced exercise runs on its clock with the microphone refused
      pacer: !!profile.timeDriven,
      onDecline: () => toast(tt("tour.mic.declined"))
    });
    return true;
  }

  /**
   * True while a step of a voice-type plan is open (docs/66 §8). The plan's steps, their timers and their number
   * would each say which plan ran, so which band the test measured, and the changing voice's plan that the singer
   * is under 16 or on hormone treatment: its per-step events are not sent, and a once-only event (the first win, a
   * blocked microphone) says "voice-plan" instead of the step.
   */
  function inVoicePlan() {
    if (!state.structured) return false;
    const id = VTSession.get()?.set;
    return !!id && window.VTSets?.resolve?.(id)?.kind === "voice";
  }

  /** The practice_start event, and the trial's first practice once per browser. */
  function trackPracticeStart(ex, profile) {
    try {
      if (!inVoicePlan()) {
        window.VTAnalytics?.track?.("practice_start", {
          exerciseId: ex.id,
          mode: profile.mode,
          micro: !!state.microSession
        });
      }
      trackTrialFirstPractice();
    } catch {
      /* ignore */
    }
  }

  function trackTrialFirstPractice() {
    // The last step of the funnel, and the only one that says the trial was
    // worth giving: somebody who holds one and then actually practises. Once
    // per browser, marked in storage rather than in memory so pressing the
    // trial button and practising straight away counts once, and so does
    // coming back the next day. The mark is never cleared, so a second trial
    // does not re-fire it and clearing site data does; both are acceptable
    // for a step whose question is "did the trial lead to any practice at
    // all", and neither can inflate the count for one browser.
    const held = headerPlanState().kind;
    if (held !== "trialAccount" && held !== "trialLocal") return;
    try {
      // The mark goes down only once the event is actually kept, which is
      // what track() now reports. Writing it first was wrong twice over:
      // in a country that asks before anything is stored it put the mark
      // on the device before the visitor had answered — the very thing
      // being asked about — and on a refusal the event was dropped while
      // the mark stayed, silencing this step for that browser for good,
      // because the mark is never cleared.
      // "held" gets no mark either: the answer may never come. If it does
      // come the held event is sent, and this fires once more on a later
      // visit, which costs one beacon and cannot double-count — the funnel
      // groups by browser (GROUP BY cid in handleFunnel), not by event.
      if (state.trialFirstPracticeTried || localStorage.getItem("vt_trial_first_practice_v1") === "1") return;
      // Once per page load whatever the answer is, so two exercises
      // started before the bar is answered do not hold two copies.
      state.trialFirstPracticeTried = true;
      const kept = window.VTAnalytics?.track?.("trial_first_practice", {
        kind: held === "trialAccount" ? "account" : "local"
      });
      if (kept === "recorded") localStorage.setItem("vt_trial_first_practice_v1", "1");
    } catch {
      /* private mode: the event is simply not sent */
    }
  }

  /** What this Start asks for: a recording, the piano, the microphone. */
  function startPlan(ex, profile) {
    const wantRecord = !!(
      profile.autoRecord ||
      (ex.audio.record && $("#chk-auto-record")?.checked)
    );
    // Sound on by default for any piano/ref exercise (checkbox defaults checked)
    const wantPiano = exerciseWantsSound(ex, profile) && autoPianoChecked();
    // Needs mic?
    const needsMic =
      profile.showLevel !== false ||
      profile.showPitch ||
      profile.showHold ||
      wantRecord ||
      ["pauseDetect", "volumeSteady", "volumeLadder", "speechEnergy", "breathS", "shAirLadder", "sovtFlow", "sirenRange", "onsetReps", "concisionGate", "authorityLand", "pitchContour"].includes(
        profile.mode
      );
    return { wantRecord, wantPiano, needsMic };
  }

  async function unlockPianoForStart() {
    try {
      await VTPiano.unlock?.();
      await VTPiano.ensure();
    } catch (e) {
      console.warn("Piano unlock failed", e);
    }
  }

  /** Fresh mode instance every Start (reviews: restart must reset phases/reps) */
  function mountModeForStart(ex, profile) {
    if (state.modeInstance) {
      try {
        state.modeInstance.unmount();
      } catch {
        /* ignore */
      }
    }
    const mountTarget = modeMountTarget(profile);
    if (mountTarget && window.VTPracticeModes) {
      state.modeInstance = VTPracticeModes.get(profile.mode);
      // The exercise's id, for the class lessons' own start and finish events (js/modes/class-kit.js)
      state.modeInstance.mount(mountTarget, profile, ex.id);
      state.modeInstance.onStart();
    }
  }

  /** What the engine's frames, logged holds and finished recording do in this take. */
  function wireEngineForTake(ex, profile) {
    const showHold = !!profile.showHold;
    state.bleedVoicedAt = 0;
    state.practice.onFrame = (raw) => {
      // The level meter reads the microphone; everything that scores reads what the take may count
      paintLevelAndChip(raw, profile);
      const frame = heardFrame(raw);
      if (showHold) paintHoldReadout(frame);
      feedPitchFrame(frame, profile);
      try {
        state.modeInstance?.onFrame?.(frame);
      } catch (err) {
        console.warn(err);
      }
    };
    // A mode that measures the hold itself (s1: clear /A/, the fry before it
    // not counted) logs its own on Stop (logModeHold). The engine's hold is any
    // voicing, fry and the gaps it bridges included: 12 s where s1 measured
    // 2.9 s of clear tone (gap 6).
    const modeHolds = modeMeasures(ex, "maxHold");
    state.practice.onHoldLogged = (sec) => {
      // Counting aloud is not a held note: the engine logs any voicing of
      // 2 s or more, so a speaking drill (no hold readout) logs nothing.
      // Every singing exercise still logs its holds, trills and sirens
      // included. A hold the piano sounded into is not the learner's.
      if (modeHolds || (!showHold && ex.track !== "singing") || holdHadPiano(sec)) return;
      if (window.VTStorage) VTStorage.addHoldLog(sec);
      renderHoldHistory();
      const input = $('#metrics-form [name="maxHold"]');
      if (input) {
        const prev = Number(input.value) || 0;
        if (sec > prev) input.value = sec;
      }
      // No "new record" for seconds held (gap 6): a longer hold is not a
      // better voice, and the engine's count includes fry and bridged gaps.
      toast(tt("toast.hold", { s: sec }));
    };
    // The final MediaRecorder chunk arrives asynchronously after Stop.
    // If the learner has already opened another exercise, never attach the
    // old take to that exercise's player (and release the stale object URL).
    // The take's open is the one it goes live in, which goLive may begin after this wiring (`take.open`).
    const recordingExerciseId = ex.id;
    const take = { open: state.sessionPractice };
    const engine = state.practice;
    engine.onRecordingReady = (result) => {
      if (!result) return;
      if (state.view !== "exercise" ||
          state.exercise?.id !== recordingExerciseId ||
          state.sessionPractice !== take.open) {
        engine.dropRecording(result.url);
        return;
      }
      showPlayback(result);
    };
    return take;
  }

  function paintLevelAndChip(frame, profile) {
    if (profile.showLevel !== false) {
      // Scale meter with sensitivity so soft voices still fill the bar
      // (retuned with ~3× max sens — slightly lower boost at top to avoid always-full bar)
      const sens = state.practice.getSensitivity?.() || 7;
      const boost = 2.4 + (sens - 5) * 0.22;
      $("#level-fill").style.width = `${Math.round(Math.min(1, frame.rms * boost) * 100)}%`;
    }
    // Manual assist (+ grace): border on mic chip; grace = softer ring
    const micChip = $("#mic-sens-hud");
    if (micChip) {
      micChip.classList.toggle("is-manual", !!frame.manualSound && !frame.manualGrace);
      micChip.classList.toggle("is-manual-grace", !!frame.manualGrace);
    }
  }

  function paintHoldReadout(frame) {
    const holdEl = $("#hold-display");
    if (!holdEl) return;
    holdEl.textContent = tt("practice.hold", {
      s: frame.holdSec.toFixed(1)
    });
    holdEl.classList.toggle("is-grace", !!frame.holdGrace && !frame.holdSolid);
    // Solid green when energy/pitch solid; amber during grace bridge
    if (frame.holdSec >= 0.3 && (frame.holdSolid || frame.voiced || frame.holdGrace)) {
      holdEl.style.color = frame.holdGrace && !frame.holdSolid ? "#e0a84a" : "#8ee0b5";
    } else {
      holdEl.style.color = "";
    }
  }

  function feedPitchFrame(frame, profile) {
    if (profile.showPitch && state.pitchViz) {
      // A frame the take took out scores nothing on the picture (heardFrame)
      state.pitchViz.pushFrame(frame.voiceFreq, frame.targetFreq, { pianoTurn: !!frame.pianoTurn });
    }
    // Adaptive range: detect plateau short of target while trying (not silence)
    if (profile.showPitch && state.rangeAuto && !profile.freeRange) {
      const adapter = ensureRangeAdapter();
      if (adapter) {
        try {
          adapter.feed(frame);
        } catch (err) {
          console.warn("[range]", err);
        }
      }
    }
  }

  /** The highway, the game and the first target, before the first frame. */
  function preparePitchForTake(ex, profile) {
    ensurePitchViz();
    ensureRangeAdapter()?.resetSession();
    updateOctaveUI();
    state.pitchGame.reset();
    updateGameHud(state.pitchGame.snapshot());
    const wantChallenge =
      profile.pitchChallenge && $("#chk-pitch-challenge")?.checked !== false;
    let challengeNote = null;
    if (wantChallenge) challengeNote = state.pitchGame.startChallenge(8);
    state.pitchViz.startExternal();
    state.pitchRunning = true;
    state.pitchHeard = false;
    lockHighwayForTake(ex, profile, wantChallenge);
    aimFirstTarget(ex, profile, challengeNote);
  }

  /** `nm` in the octave the learner chose. */
  function shiftedNote(nm) {
    return nm && state.octaveShift && typeof VTShiftNoteName === "function"
      ? VTShiftNoteName(nm, state.octaveShift)
      : nm;
  }

  function lockHighwayForTake(ex, profile, wantChallenge) {
    const ref = profile.refPitch || ex.audio.refPitch;
    if (wantChallenge && state.pitchGame.challengeNotes?.length) {
      // Lock once to full challenge set so notes don't jump the Y-axis
      lockHighwayForNotes(state.pitchGame.challengeNotes);
    } else if (followsProgression(ex, profile)) {
      lockHighwayForProgression(state.selectedProg);
    } else if (ref && !profile.ownsTarget) {
      const refS = shiftedNote(ref);
      if (refS && VT_NOTE_FREQ[refS]) {
        state.pitchViz.lockWindowAroundFreq(VT_NOTE_FREQ[refS], 6);
      }
    }
  }

  /** A take whose highway spans the selected progression (or song). */
  function followsProgression(ex, profile) {
    return (
      !profile.noProgression &&
      !!(ex.progressions?.length ||
        ex.songs?.length ||
        ex.audio?.progressions ||
        profile.mode === "pitchChord" ||
        profile.mode === "pitchSong")
    );
  }

  function aimFirstTarget(ex, profile, challengeNote) {
    const ref = profile.refPitch || ex.audio.refPitch;
    // profile.ownsTarget: the mode walks its own note list and has already
    // set the first one in onStart(). The generic refPitch bootstrap runs
    // after that, so without this guard it would point the highway and the
    // engine at a different note than the one the mode is waiting for.
    const note = challengeNote ? shiftedNote(challengeNote) : ref && !profile.ownsTarget ? shiftedNote(ref) : null;
    if (note && VT_NOTE_FREQ[note]) {
      state.practice.setTargetFreq(VT_NOTE_FREQ[note]);
      state.pitchViz.setTargetFreq(VT_NOTE_FREQ[note]);
    }
  }

  /** The microphone (and recorder) for a take that wants them; true when they started. */
  async function startMicForTake({ wantRecord }) {
    try {
      await state.practice.start({ record: wantRecord });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  /**
   * The exercise's piano or reference sound, recovered and replayed once if it
   * came up silent. `current` is this Start (stillThisStart): a Start that Stop
   * or a newer Start replaced while a held iPhone session resumed asks for no
   * sound from then on (startExerciseSound and playSelectedProgression check it
   * after their waits).
   */
  async function startSoundForTake(ex, profile, current) {
    try {
      await VTPiano.resume?.();
      await VTPiano.ensure();
      if (VTPiano.ctx?.state !== "running") await VTPiano.unlock?.();
      // A mode that sounds its own reference at its own step (OWN_REFERENCE_MODES)
      // plays nothing now by design: the piano is ready when its output runs.
      // It used to fall through to the silent-start recovery and say "the piano
      // could not start" on every Start of s19, s28 and the class lessons.
      if (!soundsOnStart(ex, profile)) return VTPiano.ctx?.state === "running";
      const soundOk = await startExerciseSound(ex, profile, current);
      // If still silent (suspended/closed/no voices), recover + replay
      return soundStillSilent(soundOk) ? await replaySound(ex, profile, current) : soundOk;
    } catch (e) {
      console.error("Piano start failed", e);
      return false;
    }
  }

  function soundStillSilent(soundOk) {
    return (
      !soundOk ||
      (VTPiano.ctx && VTPiano.ctx.state !== "running") ||
      (VTPiano.playing && VTPiano.playing.length === 0 && !VTPiano.loopActive)
    );
  }

  async function replaySound(ex, profile, current) {
    await VTPiano.resume?.();
    if (VTPiano.ctx?.state === "closed" || !VTPiano.ctx) {
      // Force new graph
      VTPiano.ctx = null;
    }
    await VTPiano.ensure();
    await VTPiano.unlock?.();
    return startExerciseSound(ex, profile, current);
  }

  /**
   * A Start that Stop, a leave or a newer Start replaced while it waited on
   * the microphone or the piano. With nothing newer under way it leaves no
   * microphone or piano on behind a stopped page. A newer Start that is
   * still starting, or live, owns the engine, the piano and the buttons, and
   * this one touches none of them: an older permission prompt answered after
   * the newer take went live used to end that take with no word, and one
   * answered while the newer prompt was up brought Start back under it (QA
   * round 6, F2). Nothing of this Start's is left to stop: Stop bumped the
   * engine's start number, so its microphone was released, and the piano
   * dropped what it asked for before the Stop; after the Stop it asked for
   * nothing (soundTicket). So the piano is stopped here only when no Stop came
   * since this Start began (`pianoStop`): after one, what plays is what the
   * learner asked for on the next page (a Loop, a reference note), and this
   * late answer used to cut it.
   */
  function abandonReplacedStart(pianoStop) {
    if (state.practiceStarting || state.practiceLive) return;
    // Aborted mid-start — ensure we don't leave mic running without UI
    try {
      if (state.practice.running) state.practice.stop();
    } catch {
      /* ignore */
    }
    if (pianoStop === VTPiano._stopGen) VTPiano.stopAll();
    state.practiceStarting = false;
    setPracticeUI(false);
  }

  /**
   * The take is live: or, with neither microphone nor sound, it says why not.
   * @param {{ open: object }} take this Start's take, as wireEngineForTake bound its recording
   */
  function goLive(ex, profile, plan, { micOk, soundOk }, take) {
    // A time-driven mode (paced breathing, guided release) advances on the
    // clock alone, so a refused mic must not make the exercise unusable.
    if (!micOk && !soundOk && !profile.timeDriven) {
      state.practiceStarting = false;
      setPracticeUI(false);
      showMicBlocked(false);
      return;
    }

    // The last take was rated while this Start waited on the microphone. The rating stands for that take, and this
    // is a take of its own, as after "Otra vez": it went live in the saved open, whose time nothing recorded and
    // whose leave asked nothing (red team round 2 of QA-86). Any length its Start asked for is kept.
    const lastTakeKept = startNewTakeAfterSave();
    state.sessionPractice.askedSec = 0;
    // Its recording belongs to that open. Bound to the saved one at wiring, it was taken for an older take's and
    // thrown away, and the card kept the last take's player, "Guardada en historial ✓", as this take's (round 3).
    take.open = state.sessionPractice;
    setPracticeUI(true);
    // The card the learner was just answering is this take's now: say where the last take's answer went, so a
    // tap meant to correct it is not taken for this take's in silence (round 3, UX3-1).
    if (lastTakeKept) $("#rate-note").textContent = tt("rate.lastKept");
    runLiveTake(ex, profile, plan, { micOk, soundOk });
    askIosHearing(micOk && soundOk);
  }

  /**
   * iPhone only, once a visit, at the first take with both the piano and the
   * microphone on: can the piano be heard? Some iOS versions send it to the
   * call earpiece while the microphone is open, where it is barely audible.
   */
  function askIosHearing(both) {
    const card = $("#ios-hear");
    if (!both || !card || state.iosHearAsked || !isIOS()) return;
    // Asked once the room was heard: the take is live through the check, and
    // the question would cover the note that asks for silence, inviting an
    // answer over the check's note; with the loop playing it can be answered
    const G = bleedGuard();
    (G ? bleedCheckOver(G) : Promise.resolve()).then(() => {
      if (!state.practiceLive || state.iosHearAsked) return;
      state.iosHearAsked = true;
      iosHearStep("ask");
    });
  }

  function isIOS() {
    const nav = window.navigator || {};
    return /iPhone|iPad|iPod/i.test(nav.userAgent || "") || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
  }

  /** The card's step: "ask", "help" (it cannot be heard: what to do), or "" (put away). */
  function iosHearStep(step) {
    const card = $("#ios-hear");
    if (!card) return;
    card.hidden = !step;
    // One card on the stage at a time: the room's note waits for the answer
    paintBleedNote();
    if (!step) return;
    $("#ios-hear-text").textContent = tt(step === "help" ? "noise.iosHelp" : "noise.iosAsk");
    $("#btn-ios-yes").hidden = step !== "ask";
    $("#btn-ios-no").hidden = step !== "ask";
    $("#btn-ios-ok").hidden = step !== "help";
  }

  /** The clocks, the microphone notice, the piano's keep-alive and the first toast of a live take. */
  function runLiveTake(ex, profile, plan, { micOk, soundOk }) {
    const { needsMic, wantRecord, wantPiano } = plan;
    // Frames come from the practice engine, which only runs when the mic or the
    // recorder was wanted AND actually started. Whenever it did not, drive a
    // time-driven mode ourselves so its phases and timer still advance.
    const engineLive = (needsMic || wantRecord) && micOk;
    if (!engineLive && (profile.timeDriven || (!needsMic && !wantRecord))) startModeTicker();

    // The step clock runs whenever the step is live. It used to wait for the
    // mic, so with the mic refused and the piano playing the timer sat still
    // and a guided step could never end (VG-40).
    const clockRuns = !!(ex.audio.timer && state.timer.total > 0);
    if (clockRuns) startTimer();
    paintMicNotice(needsMic, wantRecord, micOk, { piano: soundOk, clock: clockRuns });

    // Keep piano awake while practicing (tab blur / OS audio policies)
    if (wantPiano && soundOk) keepPianoAwake(ex, profile);
    // The microphone notice already says the piano plays on and how to allow the
    // microphone: the same words as a toast only stood over it (gap 17)
    if (soundOk && micNoticeShown()) return;
    toast(liveToast(profile, { micOk, soundOk, wantPiano, wantRecord }));
  }

  /** A take that wanted the microphone and has none: the notice says so, and so does the pill (Sin micrófono). */
  function paintMicNotice(needsMic, wantRecord, micOk, why) {
    if ((needsMic || wantRecord) && !micOk) {
      state.liveWithoutMic = true;
      paintPracticeControls(true);
      showMicBlocked(true, why);
    } else hideMicBlocked();
  }

  /** Whether the refused-microphone notice is on screen now (shown, and not put away). */
  function micNoticeShown() {
    const box = $("#mic-blocked");
    return !!box && !box.hidden;
  }

  function keepPianoAwake(ex, profile) {
    state._pianoKeepAlive = setInterval(() => {
      if (!state.practiceLive) return;
      if (window.VTPiano?.ctx?.state === "suspended") {
        const current = soundTicket(ex);
        VTPiano.resume?.()
          .then(() => {
            if (!VTPiano.loopActive && exerciseWantsSound(ex, profile)) {
              startExerciseSound(ex, profile, current).catch((err) =>
                console.warn("[VT] keepAlive sound", err)
              );
            }
          })
          .catch((err) => console.warn("[VT] keepAlive resume", err));
      }
    }, 2000);
  }

  function liveToast(profile, { micOk, soundOk, wantPiano, wantRecord }) {
    // "Allow the mic" cannot help when there is no microphone
    if (!micOk && soundOk) return tt(isMicMissing(micFailure().name) ? "mic.missing.toast" : "toast.pianoOnly");
    if (wantPiano && !soundOk) return tt("toast.pianoFail");
    // "grabando" only when a stream is open to record from
    return wantRecord && micOk
      ? tt("toast.liveRec", { mode: modeDisplayName(profile.mode) })
      : tt("toast.live", { mode: modeDisplayName(profile.mode) });
  }

  /**
   * Silent, time-driven modes (guided release phases) ask for no microphone, so
   * the practice engine never starts and never delivers frames — their phase
   * runner would sit frozen on its first paint. Drive those from a frame loop of
   * our own, with a zeroed frame so nothing reads it as detected sound.
   */
  function startModeTicker() {
    stopModeTicker();
    let last = performance.now();
    const tick = () => {
      if (!state.practiceLive || !state.modeInstance) {
        state._modeTicker = null;
        return;
      }
      const now = performance.now();
      const dtMs = now - last;
      last = now;
      try {
        // noMic: these frames carry the clock and nothing else. A mode that measures silence
        // must not read "no sound in the frame" as "silence heard".
        state.modeInstance.onFrame({ dtMs, rms: 0, voiced: false, voiceFreq: 0, holdSec: 0, noMic: true });
      } catch (err) {
        console.warn(err);
      }
      state._modeTicker = requestAnimationFrame(tick);
    };
    state._modeTicker = requestAnimationFrame(tick);
  }

  /** getUserMedia found no device (or none that fits): there is nothing to allow. */
  function isMicMissing(reason) {
    return reason === "NotFoundError" || reason === "OverconstrainedError";
  }

  /** The microphone failure behind a notice: `reason`, else the engine's last capture error. */
  function micFailure(reason) {
    const failure = reason || state.practice.lastCaptureError;
    return typeof failure === "string" ? { name: failure, message: "" } : { name: failure?.name, message: failure?.message || "" };
  }

  function micBlockMessageKey(canRun, reason) {
    const { name, message } = micFailure(reason);
    const generic = canRun ? "partial" : "none";
    if (["interrupted", "AudioResumeTimeout"].includes(name)) return "mic.blocked.interrupted";
    if (["NotReadableError", "AbortError"].includes(name)) return "mic.blocked.busy";
    // No device at all: "allow it" cannot help, plugging one in can
    if (isMicMissing(name)) return `mic.missing.${generic}`;
    if (name === "TimeoutError") return "mic.blocked.pending";
    if (/no live audio track|AudioContext|MediaStreamSource|ended while Start built/i.test(message)) {
      return "mic.blocked.disconnected";
    }
    return `mic.blocked.${generic}`;
  }

  /**
   * The failure itself rather than what keeps running: a name ("interrupted",
   * from audio-recovery.js) or an error ({ name, message }, as main's callers
   * and tests/safari-mobile-recovery.spec.js pass it).
   */
  function isMicFailure(why) {
    return typeof why === "string" || (!!why && typeof why === "object" && ("name" in why || "message" in why));
  }

  /** What still runs without the microphone, for the notice's {runs}. */
  function micRunsKey(why) {
    if (why.piano && why.clock) return "mic.runs.both";
    if (why.piano) return "mic.runs.piano";
    return why.clock ? "mic.runs.clock" : "mic.runs.steps";
  }

  /**
   * A refused, missing or interrupted microphone, said where the learner is
   * looking and kept there: what still runs, how to get the mic back, a retry,
   * and — inside a guided routine — a way on. When the exercise runs without
   * the mic the notice can be put away (✕ or Escape) for this visit, since it
   * sits over the stage's controls (VG-40 keeps it where it is).
   * @param {boolean} canRun true when the piano or the clock still runs
   * @param {string|{name?: string, message?: string}|{reason?: string|Object|null, piano?: boolean, clock?: boolean}} [why]
   *   the failure (its name, as audio-recovery.js passes "interrupted", or the
   *   error), or that failure as `reason` and what keeps going
   */
  function showMicBlocked(canRun, why = {}) {
    const w = isMicFailure(why) ? { reason: why } : why || {};
    const box = $("#mic-blocked");
    if (!box) {
      toast(tt("toast.mic"));
      return;
    }
    // Put away (✕ or Escape) while the exercise runs without it: not again this visit
    if (canRun && state.micBlockedClosed) return;
    // Kept so a language switch can say it again (relabelMicBlocked)
    state.micBlockedText = { key: micBlockMessageKey(canRun, w.reason), runs: micRunsKey(w) };
    paintMicBlockedText();
    const retry = $("#btn-mic-retry");
    const skip = $("#btn-mic-skip");
    const close = $("#btn-mic-close");
    if (retry) {
      retry.textContent = tt("mic.blocked.retry");
      retry.onclick = () => {
        hideMicBlocked();
        stopPractice(true);
        startPractice();
      };
    }
    if (skip) {
      skip.textContent = tt("mic.blocked.skip");
      skip.hidden = !state.structured;
      skip.onclick = () => advanceStructured("skip");
    }
    // Only when the exercise goes on without the mic: otherwise the notice is
    // the only way on.
    if (close) {
      close.hidden = !canRun;
      close.setAttribute("aria-label", tt("a11y.close"));
      close.onclick = closeMicBlocked;
    }
    box.onkeydown = (e) => {
      if (e.key === "Escape" && canRun) {
        e.preventDefault();
        e.stopPropagation();
        closeMicBlocked();
      }
    };
    box.hidden = false;
    try {
      window.VTAnalytics?.track?.("mic_blocked", { exerciseId: inVoicePlan() ? "voice-plan" : state.exercise?.id, canRun: !!canRun });
    } catch {
      /* ignore */
    }
  }

  /** Put the notice away for this visit and hand focus to the stage's own controls. */
  function closeMicBlocked() {
    const box = $("#mic-blocked");
    const hadFocus = !!box && box.contains(document.activeElement);
    state.micBlockedClosed = true;
    hideMicBlocked();
    if (!hadFocus && document.activeElement && document.activeElement !== document.body) return;
    const next = ["#btn-practice-start", "#btn-practice-stop"]
      .map((sel) => $(sel))
      .find((el) => el && !el.hidden && !el.disabled && el.getBoundingClientRect().width > 0);
    const stage = $("#highway-stage");
    try {
      if (next) next.focus({ preventScroll: true });
      else if (stage) {
        if (!stage.hasAttribute("tabindex")) stage.setAttribute("tabindex", "-1");
        stage.focus({ preventScroll: true });
      }
    } catch {
      /* ignore */
    }
  }

  function hideMicBlocked() {
    const box = $("#mic-blocked");
    if (box) box.hidden = true;
  }

  function stopModeTicker() {
    if (state._modeTicker) cancelAnimationFrame(state._modeTicker);
    state._modeTicker = null;
  }

  function stopPractice(silent) {
    // A take to end: live, or a Start still on its way. Every other way out
    // (Puntuar ahora, a view switch, leaving) stops too, and asking the mode to
    // end a take a second time measured it again: the rate ladder's minutes ran
    // on to that second call, and the larger number was saved and scored (QA-78).
    const wasLive = !!state.practiceLive;
    const hadTake = wasLive || !!state.practiceStarting;
    invalidateStart(hadTake);
    stopModeTicker();
    if (state._pianoKeepAlive) {
      clearInterval(state._pianoKeepAlive);
      state._pianoKeepAlive = null;
    }
    // A Start still opening the microphone has a fresh mode that heard nothing: it is settled, and its empty
    // answer does not replace the last take's numbers on the card (red team round 1).
    const modeResult = hadTake ? takeModeResult() : null;
    const answer = wasLive ? modeResult : null;
    haltTake();
    if (answer?.patches) applyMetricPatches(answer.patches);
    // The take's notes as sung (s9, the scales) join this open's, for History: a live take's only
    if (wasLive) keepPitchNotes(answer);
    logModeHold(answer);
    // This take's own words, kept whether or not the Stop is announced: a timer
    // that ends the take must not leave the previous take's numbers on the card,
    // and a stop with no take must not take them off it. Kept before the card is
    // drawn for the stopped take (setPracticeUI), which a silent stop does not draw again.
    if (wasLive) state.rate.summary = answer?.summary || null;
    setPracticeUI(false);
    $("#level-fill").style.width = "0%";
    // The take's pitch game, which its rating reads: a Start resets the game before it knows its take will go
    // live, so one abandoned on its way scored the last take from a game nobody sang (red team round 2 of QA-86).
    if (wasLive) state.rate.pitch = state.pitchGame?.snapshot() || null;
    if (!silent) announceStop(answer);
  }

  /**
   * No Start is on its way any more: one in flight is invalidated. The length "30 s más" asked for goes with the
   * Start that asked: stopped on its way, it ran the next Empezar after a Save for 30 s instead of the step's whole
   * clock (review of QA-89). A Start the microphone refused ended without a stop, and Reintentar, whose stop finds
   * no take, still runs what was asked.
   * @param {boolean} hadTake a take was live or its Start on its way
   */
  function invalidateStart(hadTake) {
    state.practiceGen = (state.practiceGen || 0) + 1;
    state.practiceStarting = false;
    if (hadTake) state.sessionPractice.askedSec = 0;
  }

  /**
   * The take's longest hold, as the mode that measures it said on Stop, into
   * the hold log the best-hold stat and the Pro trend read: one per take, in
   * place of the engine's (wireEngineForTake).
   */
  function logModeHold(modeResult) {
    const sec = Number(modeResult?.patches?.maxHold);
    if (!(sec > 0) || !modeMeasures(state.exercise, "maxHold") || !window.VTStorage) return;
    VTStorage.addHoldLog(sec);
    renderHoldHistory();
  }

  /** The mode's own end of the take: its patches and summary, or null. */
  function takeModeResult() {
    // Snapshot pitch game BEFORE mode onStop (architecture review critical fix)
    if (state.pitchGame) {
      window.VTAppPitchGameSnap = state.pitchGame.snapshot();
    }
    let result = null;
    try {
      if (state.modeInstance) {
        result = state.modeInstance.onStop({
          pitchGame: window.VTAppPitchGameSnap || null,
          practicedSec: getPracticedSec()
        });
        // The language was switched during the take: the panel (built in the
        // old one) and its review text now read in the new one
        if (state.langChangedMidTake) state.modeInstance.relabel?.();
      }
    } catch (e) {
      console.warn(e);
    }
    state.langChangedMidTake = false;
    return result;
  }

  /** Stop the engine, the clock, the piano and the pitch picture. */
  function haltTake() {
    // A Start still waiting on the permission prompt is stopped too, so the
    // microphone it gets later is released instead of going live (PR #24).
    if (state.practiceLive || state.practice.running || state.practice.starting) {
      try {
        state.practice.setManualSound?.(false, null, { forceClear: true });
        state._spaceDown = false;
        $("#mic-sens-hud")?.classList.remove("is-manual", "is-manual-grace");
      } catch {
        /* ignore */
      }
      state.practice.stop();
    }
    pauseTimer();
    // A check cut short heard a note that was stopped: it says nothing
    if (bleedGuard()?.status === "checking") bleedGuard().reset("stopped");
    VTPiano.stopAll();
    paintBleedNote();
    if (state.pitchViz && state.pitchRunning) {
      state.pitchViz.stop();
      state.pitchRunning = false;
      if (getProfile(state.exercise).showPitch) ensurePitchViz();
    }
  }

  /** After a real Stop: say what was measured, keep it, and ask how it went. */
  function announceStop(modeResult) {
    const summary = modeResult?.summary || null;
    toast(summary ? `⏹ ${summary}` : tt("toast.stopped"), { kept: !!summary });
    // The toast goes in seconds; what was measured stays beside the question
    // (stopPractice has already kept it in state.rate.summary)
    // Musk-mode UX: after a real stop, open reflect/save so metrics aren't hidden.
    // Detener hides itself; its focus goes to the question, not the page top.
    const a = document.activeElement;
    const lost = !a || a === document.body || a.id === "btn-practice-stop";
    openMetricsPanel(true, { focus: lost && !rateQuiet() });
  }


  /**
   * Expand or collapse the rating card (#metrics-card)
   * @param {boolean} open
   * @param {{ reveal?: boolean, focus?: boolean, end?: "mic"|"time", cardFirst?: boolean }} [opts]
   *   reveal (unless false): bring the card into view (revealRating); focus: move focus
   *   to its question (the learner asked to rate, or the exercise just ended);
   *   end: the clock ran out, and whether the mic was on; cardFirst: the learner
   *   asked for the rating itself, so it comes up even over a picture's review
   */
  function openMetricsPanel(open, opts = {}) {
    state.metricsOpen = !!open;
    const card = document.querySelector("#metrics-card");
    card?.classList.toggle("collapsed", !state.metricsOpen);
    const btn = $("#btn-toggle-metrics");
    if (btn) {
      btn.textContent = state.metricsOpen
        ? tt("metrics.hide")
        : tt("metrics.show");
      btn.setAttribute("aria-expanded", String(!!state.metricsOpen));
    }
    syncRoutineNav();
    if (!state.metricsOpen) setExerciseEnded(false);
    if (!state.metricsOpen || !card) return;
    state.rate.end = opts.end || null;
    paintRating();
    if (opts.focus) $("#rate-q")?.focus({ preventScroll: true });
    // When the time is up the answers come first: the stage fills the screen,
    // so keeping the whole review in view left them below the fold.
    if (opts.reveal !== false) revealRating(!!opts.cardFirst || !!opts.end);
    syncRateJump();
  }

  /**
   * After Stop a picture's review keeps the screen, and the question it is there to answer waited below the fold with
   * nothing pointing at it: "¿Cómo te fue? ↓" shows while the answers are under the screen (css .rate-jump also asks
   * for a review, an open card and no answer yet). Read once scrolling has rested.
   */
  function syncRateJump() {
    clearTimeout(syncRateJump._t);
    syncRateJump._t = setTimeout(() => {
      const row = $("#rate .rate-row")?.getBoundingClientRect();
      $("#btn-rate-jump")?.classList.toggle("is-due", !!row && row.height > 0 && row.bottom > window.innerHeight);
    }, 200);
  }

  function bindRateJump() {
    window.addEventListener("scroll", syncRateJump, { passive: true });
    window.addEventListener("resize", syncRateJump);
    $("#btn-rate-jump")?.addEventListener("click", () => openMetricsPanel(true, { focus: true, cardFirst: true }));
  }

  /* —— Rating: one tap after a take —— */
  /** The one-tap answers and their points on the 1–5 scale (js/metrics.js). */
  const FEEL = VTMetrics.FEEL;
  // An explicit rated Save is an intentional learner report, unlike passive
  // auto-credit on navigation. Fifteen real seconds is a credible minimum for
  // a short take; the stricter 15–45 s rule remains for automatic credit.
  const RATED_MIN_TAKE_SEC = 15;

  /**
   * What a take short of the 15 s needs (FLOW-10): "press Start" only to someone who has not, else how many
   * more seconds, in the singular for one ("1 more seconds" read wrong, and so did "Primero pulsa Empezar"
   * after Empezar was pressed).
   */
  function shortTakeHint() {
    const s = Math.max(1, Math.ceil(RATED_MIN_TAKE_SEC - getPracticedSec()));
    // A Start on its way was pressed: "Primero pulsa Empezar" while Empezar waits on the microphone (round 3)
    if (!state.sessionPractice.everStarted && !state.practiceStarting) return tt("rate.practiceFirst", { s });
    return tt(s === 1 ? "rate.practiceMore_one" : "rate.practiceMore", { s });
  }

  /** One invariant shared by one-tap, detailed Save, and automatic practice.
   * Rating an unopened or negligible run is not evidence of a completed take.
   */
  function canSaveRatedTake() {
    const practiced = getPracticedSec();
    const required = RATED_MIN_TAKE_SEC;
    if (state.sessionPractice.everStarted && practiced >= required) return true;
    const message = shortTakeHint();
    const note = $("#rate-note");
    if (note) note.textContent = message;
    // Said once: where the card is open its own line says it, and a toast with the same words lay on the question
    if (!note?.getClientRects().length) toast(message);
    return false;
  }

  /**
   * Muted under automation like the step-done card: the single-exercise ending
   * stays a toast, "Más detalles" starts open so specs that fill the form and
   * press #btn-complete still reach them, and a routine keeps its "Siguiente
   * ejercicio" in view. Specs that test it opt in (vt_rate_e2e).
   */
  function rateQuiet() {
    try {
      return sessionStorage.getItem("vt_e2e") === "1" && sessionStorage.getItem("vt_rate_e2e") !== "1";
    } catch {
      return false;
    }
  }

  /**
   * How long this take ran, and the length it was asked for: a guided step's
   * own timer (1:30 of a 1:30 step), a single exercise's timer, or none. The
   * timer and the practice clock agree while it runs; the clock also holds
   * time sung after 00:00 ("30 s más", Empezar again).
   * @returns {{ done: number, total: number }} seconds
   */
  function takeTimes() {
    // After a Save, "30 s más" is a take of 30 s, measured from where its clock started (red team round 2).
    const total = openTimerSec();
    // The timer runs on while the page is hidden; that time was not sung (QA-77).
    const ran = total ? Math.max(0, Math.min(total, total - state.timer.remaining - hiddenSec())) : 0;
    return { done: Math.round(Math.max(ran, getPracticedSec())), total };
  }

  /** A new exercise starts with nothing chosen. */
  function resetRating() {
    state.rate = { feel: null, result: null, end: null, prevScore: null, firstWin: false, scored: null, nextId: null, summary: null, pitch: null };
    const more = $("#rate-more");
    if (more) more.open = rateQuiet();
    paintRating();
  }

  /**
   * A new take goes live: the last take's words no longer describe what is on the card. Its numbers go, and so
   * does the step's "¡Listo! Se acabó el tiempo", which stood above the live take's note while the microphone was
   * on again (review of QA-92). A Start still waiting leaves both: the card is still that take's (QA-89).
   */
  function clearTakeSummary() {
    if (state.rate) {
      state.rate.summary = null;
      state.rate.end = null;
    }
    paintTakeSummary(null);
    paintRestNote("");
  }

  /**
   * The rest suggestion after a long stretch of voice (js/voice-use.js), kept on the card: its toast can come at
   * the Stop, where the take's own summary toast replaces it within the same moment. A new take clears it.
   */
  function paintRestNote(text) {
    const el = $("#rate-rest");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || "";
  }

  /** The take's measured summary under the time, in the language it was measured in. */
  function paintTakeSummary(summary) {
    const el = $("#rate-sum");
    if (!el) return;
    el.hidden = !summary;
    el.textContent = summary ? `${tt("rate.takeSum")} ${summary}` : "";
  }

  /** Write the card's state: the time, the answer chosen, the note, the way out. */
  function paintRating() {
    const r = state.rate;
    const { done, total } = takeTimes();
    const time = $("#rate-time");
    if (time) {
      // A live take's time is the stage's clock: drawn once here, it stood still while the take ran on.
      time.hidden = done < 1 || !!state.practiceLive;
      const strong = document.createElement("strong");
      strong.textContent = total
        ? tt("metrics.timeOf", { done: VTMetrics.clock(done), total: VTMetrics.clock(total) }) +
          (done >= total - 1 ? " ✓" : "")
        : VTMetrics.clock(done);
      time.replaceChildren(document.createTextNode(`${tt("rate.time")} `), strong);
    }
    paintTakeSummary(r.summary);
    // A timed take fills the minutes itself; the field is there for practice
    // the clock never saw.
    $$("#metrics-form .field-time").forEach((f) => {
      f.hidden = done >= 1;
    });
    $$(".rate-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.feel === r.feel)));
    const note = $("#rate-note");
    if (note) note.textContent = rateNote(r);
    const kicker = $("#rate-done");
    if (kicker) {
      kicker.hidden = !r.end;
      kicker.textContent = r.end
        ? `${tt("stepDone.title")} ${tt(r.end === "mic" ? "stepDone.micOff" : "stepDone.timeUp")}`
        : "";
    }
    const skip = $("#btn-rate-skip");
    if (skip) {
      skip.hidden = !!state.sessionPractice.saved;
      skip.textContent = tt(state.structured ? "rate.skipNext" : "rate.skip");
    }
    paintTakeKeepNote();
  }

  /**
   * While a take that records is live, or its Start that will record waits on the microphone, the card's recording
   * not yet in Historial is replaced by that take's when it stops. The way to keep it, its Save, is said on the card
   * under it, for as long as that is true. Said only in the toast of a player stopped mid-take, it was replaced by
   * "Sostenido registrado" as soon as the learner stopped singing to read it (red team round 4, UX4-1).
   */
  function paintTakeKeepNote() {
    const line = $("#rate-take-warn");
    const save = $("#btn-save-rec");
    if (!line || !save) return;
    const show = (state.practiceLive || state.practiceStarting) && !save.disabled && takeUnderWayRecords();
    line.hidden = !show;
    line.textContent = show ? tt("rate.takeReplaced") : "";
    if (show) save.setAttribute("aria-describedby", "rate-take-warn");
    else save.removeAttribute("aria-describedby");
  }

  /**
   * What a tap on the card does now. A live take, or a Start waiting on the microphone in an open with nothing
   * stopped yet, is rated when it ends: a count drawn at its start ran stale as it went on, and "Primero pulsa
   * Empezar" stood beside Detener (red team round 3 of QA-86). A Start on its way in an open with a stopped take
   * leaves the card that take's, answerable (QA-89).
   * @param {object} r state.rate
   */
  function rateNote(r) {
    if (r.result) return r.result.max > 0 ? tt("rate.saved", { score: VTMetrics.formatScore(r.result) }) : tt("rate.savedUnrated");
    const sp = state.sessionPractice;
    if (state.practiceLive || (state.practiceStarting && !sp.everStarted)) return tt("rate.live");
    return !sp.everStarted || getPracticedSec() < RATED_MIN_TAKE_SEC ? shortTakeHint() : tt("rate.hint");
  }

  /**
   * Inside a routine the rating card carries the way on (Seguir sin puntuar,
   * then the score card's next step); the big "Siguiente ejercicio" under it
   * outshone the answers and read as a second way out. Other specs still
   * find it under automation.
   */
  function syncRoutineNav() {
    const nav = $("#structured-nav");
    // The step-done card over the stage names the next step itself; a second
    // "Siguiente ejercicio" at the foot of the page read as another way on.
    const doneShowing = $("#step-done") ? !$("#step-done").hidden : false;
    // Nor while the rest card stands: the routine is paused, there is no next exercise to offer
    if (nav) nav.hidden = !state.structured || doneShowing || !!state.restStop || (!!state.metricsOpen && !rateQuiet());
  }

  /**
   * Bring the rating card into view, its top no lower than 45% of the screen
   * and never under the sticky header: the whole card when it fits, else down
   * to the take and its save, else the question and its answers (a phone on
   * its side). An open "Más detalles" form is never measured; it may run past
   * the fold.
   */
  function revealRating(cardFirst) {
    requestAnimationFrame(() => {
      const card = $("#metrics-card");
      if (!card || card.classList.contains("collapsed")) return;
      const root = getComputedStyle(document.documentElement);
      const top =
        (parseFloat(root.getPropertyValue("--header-h")) || 0) +
        (parseFloat(root.getPropertyValue("--ex-chrome-h")) || 0) +
        8;
      const vh = window.innerHeight || 600;
      const r = card.getBoundingClientRect();
      const take = $("#playback-area");
      const ends = [
        $("#rate-more")?.open ? null : $("#rate"),
        take?.childElementCount ? take : null,
        $("#rate-note")
      ].filter(Boolean);
      let want = top;
      for (const el of ends) {
        want = Math.min(vh * 0.45, vh - (el.getBoundingClientRect().bottom - r.top) - 24);
        if (want >= top) break;
      }
      let delta = r.top - Math.max(top, want);
      // A pictured exercise's review is what "¿Cómo te fue?" is answered from:
      // keep it whole on screen, and let the card show below it as room allows
      // (unless the learner asked for the rating itself: "Calificar"). It may
      // come up to the card's own 8px under the sticky header: on a 1280x800
      // laptop those pixels are what puts the question on screen.
      const review = document.querySelector(
        "#mode-focus .mode-panel.has-viz.is-replay, #mode-hud .mode-panel.has-viz.is-replay"
      );
      if (review && !cardFirst) delta = Math.min(delta, review.getBoundingClientRect().top - top);
      if (Math.abs(delta) > 12) window.scrollBy({ top: delta, behavior: scrollBehavior() });
    });
  }

  /** After a save, scroll just far enough that the score itself (and a routine's way on) is in view. */
  function revealScore() {
    requestAnimationFrame(() => {
      // In a routine, down to its next-step button, which follows the score.
      const big = $("#score-result #ps-routine-next") || $("#score-result .score-big");
      if (!big) return;
      const vh = window.innerHeight || 600;
      const b = big.getBoundingClientRect();
      const over = b.bottom + 56 - vh;
      if (over > 0) window.scrollBy({ top: over, behavior: scrollBehavior() });
    });
  }

  /**
   * One tap: the answer to "¿Cómo te fue?", saved through the same path as the
   * form and scored as one row of its own (VTMetrics.FEEL). It answers no
   * slider: the tap says how the whole take felt, not how each skill went.
   * Copied into every slider nobody else rated, one "Fácil" read as 5 of 5 for
   * each skill and counted once per slider in the score (gap 6). Tapping
   * another answer later re-rates the same take.
   * @param {"easy"|"ok"|"hard"} feel
   */
  function rateFeel(feel) {
    if (!Object.prototype.hasOwnProperty.call(FEEL, feel) || !state.exercise) return;
    // A tap the take cannot be saved for saves nothing (canSaveRatedTake shows why).
    if (!canSaveRatedTake()) return;
    completeExercise({ feel });
  }

  /**
   * "Salir sin puntuar": the practice is kept (VG-27), only the rating is
   * skipped. In a routine it goes on to the next step.
   */
  function leaveUnrated() {
    if (state.structured) {
      advanceStructured("next");
      return;
    }
    const pending = state.pendingLeave;
    const dest = pending?.type && pending.type !== "next" ? pending : { type: "home" };
    state.pendingLeave = null;
    recordPracticeIfDue("leave");
    resetSessionPractice();
    leaveExercise(dest);
  }

  /**
   * A single exercise's clock reached 00:00: the practice is recorded and the
   * mic is off (tickTimer); say so and ask how it went. It used to keep
   * listening, "En vivo", with nothing on screen.
   * @param {boolean} micWasOn
   * @returns {boolean} true when the card is showing
   */
  function showExerciseEnd(micWasOn) {
    if (rateQuiet()) return false;
    setExerciseEnded(true);
    openMetricsPanel(true, { focus: true, end: micWasOn ? "mic" : "time" });
    return true;
  }

  /**
   * After a single exercise's time is up the rating is the next step: the
   * steps, the guide and (on phones) the settings rows step aside so "¿Cómo te
   * fue?" sits under the stage, and Empezar becomes a quiet "Otra vez". It was
   * the loudest thing on screen, with the rating a screen further down.
   */
  function setExerciseEnded(on) {
    const was = document.body.classList.contains("ex-ended");
    if (was === !!on) return;
    document.body.classList.toggle("ex-ended", !!on);
    const start = $("#btn-practice-start");
    if (start) start.textContent = tt(on ? "practice.again" : "practice.start");
    fitHighwayToViewport();
  }

  /**
   * Chrome writes a recording's WebM with no length in it, so the player reports
   * Infinity: no total time, and a bar that cannot be dragged until the take has
   * played through. Asking for a time far past the end makes the browser read to
   * the end and learn the length; once it reports one, the player goes back to
   * the start. A player that was about to play, or already was, plays on from
   * there: the seek itself ends the clip.
   * @param {HTMLAudioElement|null} audio The player for a recording.
   */
  function fixUnknownDuration(audio) {
    if (!audio) return;
    const fix = () => {
      if (audio.duration !== Infinity) return;
      const resume = audio.autoplay || !audio.paused;
      audio.autoplay = false;
      const learned = () => {
        if (!Number.isFinite(audio.duration)) return;
        audio.removeEventListener("durationchange", learned);
        audio.addEventListener(
          "seeked",
          () => {
            if (resume) audio.play().catch(() => {});
          },
          { once: true }
        );
        audio.currentTime = 0;
      };
      audio.addEventListener("durationchange", learned);
      audio.currentTime = 1e7;
    };
    if (audio.readyState >= 1) fix();
    else audio.addEventListener("loadedmetadata", fix, { once: true });
  }

  /**
   * The take's recording, in the rating card: the stage-below strip it used to
   * sit in is covered by the sticky stage, so its player and Save could not be
   * reached. A recording means a take just ended, so the card opens (quietly:
   * the stop that made it decides whether to scroll).
   */
  function showPlayback(result) {
    const area = $("#playback-area");
    if (!area || !result) return;
    area.innerHTML = `
      <p class="rate-take-k" id="rate-take-k">${escapeHtml(tt("rate.take"))}</p>
      <audio class="audio-player" controls aria-labelledby="rate-take-k" src="${result.url}"></audio>
      <p class="rate-take-warn" id="rate-take-warn" hidden></p>
      <div class="controls-row rate-take-actions">
        <button type="button" class="btn btn-sm btn-success" id="btn-save-rec">${escapeHtml(tt("rate.takeSave"))}</button>
        <button type="button" class="btn btn-sm btn-ghost" id="btn-discard-rec">${escapeHtml(tt("rate.takeDiscard"))}</button>
      </div>
    `;
    fixUnknownDuration(area.querySelector("audio"));
    const save = $("#btn-save-rec");
    save?.addEventListener("click", async () => {
      try {
        await VTStorage.saveRecording({
          exerciseId: state.exercise.id,
          blob: result.blob,
          // In the page's own language, as the rows in Historial are drawn.
          label: `${exName(state.exercise)} · ${new Date().toLocaleString(locale())}`,
          meta: { durationMs: result.durationMs }
        });
        save.textContent = tt("rate.takeSaved");
        save.disabled = true;
        paintTakeKeepNote();
        toast(tt("toast.recordingSaved"));
      } catch (e) {
        console.error(e);
        toast(tt("toast.recordingFail"));
      }
    });
    $("#btn-discard-rec")?.addEventListener("click", () => {
      state.recorder.clear();
      area.innerHTML = "";
    });
    if (!state.metricsOpen) openMetricsPanel(true, { reveal: false });
  }

  /** The readout's figures with their notes named as the page names them: Do4 in Spanish, C4 in English. */
  function namedInPage(stats) {
    if (!stats || document.documentElement.lang === "en") return stats;
    const name = (n) => VTPitchUtils.noteNameIn(n, true);
    return { ...stats, targetName: name(stats.targetName), voiceName: name(stats.voiceName) };
  }

  function updatePitchStatsLabel(stats) {
    const el = $("#pitch-stats");
    if (!el) return;
    // U12: never show residual pitch footer on non-pitch exercises
    const pitchProfile = state.exercise ? getProfile(state.exercise) : null;
    if (!pitchProfile?.showPitch && !state.exercise?.audio?.pitchViz) {
      el.innerHTML = "";
      el.hidden = true;
      return;
    }
    el.hidden = false;
    if (!stats) return;
    const es =
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es");
    // Nothing heard yet: say so, instead of "0¢ · en el tono · preciso".
    // Once a voice is heard in this take, a short breath keeps its reading.
    if (stats.voiceName && stats.voiceName !== "—") state.pitchHeard = true;
    const voiced = !!state.pitchHeard && stats.accuracyCents != null;
    const acc = voiced ? Math.round(stats.accuracyCents) : 0;
    const prec = voiced && stats.precisionCents != null ? Math.round(stats.precisionCents) : 0;
    const off = Math.abs(acc);
    // Short HUD words (long phrases overflow the TR corner)
    const accWord = !voiced
      ? "—"
      : es
        ? off <= 25
          ? "tono"
          : acc > 0
            ? "↑ agudo"
            : "↓ grave"
        : off <= 25
          ? "in"
          : acc > 0
            ? "↑ sharp"
            : "↓ flat";
    // Bands that match the size of the miss: 2 semitones off is not "a bit".
    const accWordLong = !voiced
      ? es
        ? "canta para medir"
        : "sing to measure"
      : es
        ? off <= 25
          ? "afinado"
          : off <= 60
            ? acc > 0
              ? "un poco agudo"
              : "un poco grave"
            : off <= 150
              ? acc > 0
                ? "agudo · baja"
                : "grave · sube"
              : acc > 0
                ? "otra nota · baja"
                : "otra nota · sube"
        : off <= 25
          ? "on pitch"
          : off <= 60
            ? acc > 0
              ? "a bit sharp"
              : "a bit flat"
            : off <= 150
              ? acc > 0
                ? "sharp · go down"
                : "flat · go up"
              : acc > 0
                ? "another note · go down"
                : "another note · go up";
    const precWord = !voiced
      ? "—"
      : es
        ? prec <= 30
          ? "voz firme"
          : prec <= 60
            ? "ajustando"
            : "variable"
        : prec <= 30
          ? "steady"
          : prec <= 60
            ? "settling"
            : "wavering";
    const g = stats.game;
    const profile0 = pitchProfile;
    // Free singing (a siren): no target, so the readout names the nearest note
    // and says where you sit in it, without "sharp"/"flat"
    const near = !!stats.nearest;
    const centreWord = es
      ? Math.abs(acc) <= 25
        ? "centrado"
        : acc > 0
          ? "arriba del centro"
          : "abajo del centro"
      : Math.abs(acc) <= 25
        ? "centred"
        : acc > 0
          ? "above centre"
          : "below centre";
    const targetLabel = near ? (es ? "Nota" : "Note") : es ? "Objetivo" : "Target";
    // A challenge draws its first note on Start, and a mode that owns its
    // targets picks its own then: before that, the exercise's reference note
    // is not the target, so none is named. A siren names the note you are on,
    // so until a voice is heard there is none (its G2 reference is not one).
    const target =
      ((pitchProfile?.pitchChallenge || pitchProfile?.ownsTarget) && !state.pitchRunning) ||
      (pitchProfile?.freeRange && !state.pitchHeard)
        ? "—"
        : stats.targetName || "—";
    const cents = `${acc > 0 ? "+" : ""}${acc}¢`;
    el.innerHTML = `
      <span><strong>${targetLabel}</strong> ${target}</span>
      <span><strong>${es ? "Tú" : "You"}</strong> ${stats.voiceName || "—"}</span>
      <span><strong>${es ? "Afinación" : "Tuning"}</strong> ${
        voiced ? `${near ? centreWord : accWordLong} (${cents})` : accWordLong
      }</span>
      <span><strong>${es ? "Estabilidad" : "Steadiness"}</strong> ${voiced ? `${precWord} (±${prec}¢)` : "—"}</span>
      ${g && !profile0?.noGameScore ? `<span><strong>${es ? "Juego" : "Game"}</strong> ${g.score} pts · ${g.accuracyPct}%</span>` : ""}
    `;
    // Live cents in TR corner for non-challenge pitch modes
    const profile = state.exercise ? getProfile(state.exercise) : null;
    if (profile?.showPitch && (!profile?.pitchChallenge || profile?.noGameScore)) {
      const q = $("#hud-quality");
      const accEl = $("#hud-acc");
      if (q) {
        // Before any voice the box names what it will show, instead of a lone dash.
        q.textContent = voiced ? `${acc > 0 ? "+" : ""}${acc}¢` : es ? "Afinación —" : "Tuning —";
        q.className =
          "hud-quality " +
          (!voiced
            ? ""
            : Math.abs(acc) <= 15
              ? "perfect"
              : Math.abs(acc) <= 35
                ? "good"
                : Math.abs(acc) <= 60
                  ? "close"
                  : "off");
      }
      if (accEl) accEl.textContent = near ? (Math.abs(acc) <= 25 ? centreWord : acc > 0 ? "↑" : "↓") : accWord;
      const score = $("#hud-score");
      const combo = $("#hud-combo");
      // Prefer short letter form in the tight TR strip
      if (score) {
        const t = stats.targetName || "—";
        score.textContent = String(t).split(" ")[0] || t;
        score.title = t;
      }
      if (combo) {
        const v = stats.voiceName || "—";
        combo.textContent = String(v).split(" ")[0] || v;
        combo.title = v;
      }
    }
    if (g && !profile?.noGameScore) updateGameHud(g);
  }

  async function startPitchViz() {
    // Legacy path → unified practice
    return startPractice();
  }

  function stopPitchViz() {
    if (state.pitchViz && state.pitchRunning) {
      const snap = state.pitchViz.getSnapshotMetrics?.();
      if (snap) fillVizRatings(snap);
      state.pitchViz.stop();
    }
    state.pitchRunning = false;
  }

  /**
   * Whether the open exercise's mode measures accuracy and precision itself
   * (ownsMetrics: the pitch match's cents at each locked note). The picture's
   * and the game's estimates are then never written on those sliders: the game's
   * time in the band replaced the mode's measure at every save.
   */
  function modeMeasuresPitch() {
    return !!getProfile(state.exercise)?.ownsMetrics;
  }

  /** 5 at or under the first band's top, one less for each band above it, 1 past the last. */
  function centsRating(cents, tops) {
    const i = tops.findIndex((top) => cents <= top);
    return i < 0 ? 1 : 5 - i;
  }

  /**
   * The pitch picture's mean offset and spread on the accuracy and precision
   * sliders: the microphone's estimate (1–5). Not where the mode measures those
   * itself (modeMeasuresPitch), and not from under MIN_VOICED_MS of voice in
   * this take, the game's floor: its idle 0 cents read as 5/5, and one voiced
   * frame's spread (8 cents) as 5/5 too. The reading is of its last 48 voiced
   * frames (js/pitch-visualizer.js), not of the whole take.
   */
  function fillVizRatings(snap) {
    if (!(snap.voicedMs >= MIN_VOICED_MS) || modeMeasuresPitch()) return;
    const accInput = $('#metrics-form [name="accuracy"]');
    const precInput = $('#metrics-form [name="precision"]');
    if (accInput && accInput.type === "range") setMicRating(accInput, centsRating(Math.abs(snap.accuracyCents || 0), [20, 40, 70, 100]), "picture");
    if (precInput && precInput.type === "range") setMicRating(precInput, centsRating(snap.precisionCents || 50, [25, 45, 70, 100]), "picture");
  }

  function metricLabel(m) {
    const es =
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es");
    if (es && m.labelEs) return m.labelEs;
    // Common id fallbacks (clear LatAm Spanish)
    const byId = {
      duration: "Minutos practicados",
      clarity: "Claridad (autoevaluación)",
      rateControl: "Control del ritmo",
      cycles: "Ciclos 1–10 completos",
      consistency: "Consistencia de volumen",
      countReached: "Conteo más alto",
      openness: "Apertura de resonancia",
      comfort: "Comodidad",
      clarityPen: "Claridad con bolígrafo",
      clarityAfter: "Claridad sin bolígrafo",
      personaReady: "Listo con la persona",
      storyStructure: "Estructura de la historia",
      confidence: "Confianza al entregar",
      questionQuality: "Calidad de la pregunta",
      presence: "Presencia al escuchar",
      fillerCount: "Palabras de relleno",
      stepsDone: "Revisión en 3 pasos (0–3)",
      metaphorCount: "Metáforas dichas",
      vividness: "Viveza",
      daysPracticed: "Días practicados esta semana",
      improvement: "Mejora percibida",
      pauseCount: "Pausas intencionales",
      fillerReduction: "Control de rellenos",
      authority: "Autoridad percibida",
      awareness: "Conciencia de rellenos",
      replacement: "Éxito al pausar en su lugar",
      variety: "Variedad de tono",
      naturalness: "¿Sigue natural?",
      engagement: "Sensación de interés",
      ladderReps: "Repeticiones de escalera",
      control: "Control dinámico",
      ease: "Facilidad / sin tensión",
      keySlowdowns: "Bajadas de ritmo clave",
      maxHold: "Mejor sostenido (s)",
      maxS: "S pareja más larga (s)",
      maxSH: "SH pareja más larga (s)",
      rungs: "Peldaños de escalera superados",
      evenness: "Uniformidad del aire",
      roots: "Tónicas completadas",
      intonation: "Afinación",
      closure: "Comodidad y facilidad (autoevaluación)",
      air: "Dosificación de aire",
      breathiness: "Claridad del tono (5 = limpio)",
      reps: "Repeticiones",
      repsFeel: "Intentos de frase corta de la canción A (autoevaluación)",
      repsBetter: "Intentos de frase corta de la canción B (autoevaluación)",
      phraseBreath: "Pausas para respirar elegidas (autoevaluación)",
      pitchComfort: "Comodidad de tono",
      accuracy: "Exactitud",
      precision: "Precisión (estabilidad)",
      progressions: "Progresiones",
      sirens: "Sirenas",
      smoothness: "Suavidad",
      questions: "Preguntas practicadas",
      pauseBefore: "Pausa antes de responder",
      landed: "Aterrizajes limpios",
      transfer: "Paso a vocal /A/",
      transferA: "Paso a /A/",
      targets: "Notas tarareadas",
      buzz: "Zumbido adelante",
      matches: "Emparejamientos sólidos",
      minutes: "Minutos con pajita",
      steadiness: "Estabilidad del aire",
      swells: "Crescendos hechos",
      dynamicControl: "Control dinámico",
      easyOnsets: "Ataques suaves",
      balance: "Equilibrio del ataque",
      staccatoEase: "Facilidad staccato",
      legatoLine: "Línea legato",
      pitchStable: "Estabilidad de tono",
      intervalAccuracy: "Precisión de intervalos",
      rounds: "Rondas de contraste",
      animation: "Animación facial",
      authenticity: "Autenticidad",
      calibration: "Calibración",
      congruence: "Congruencia cuerpo-palabra",
      concision: "Concisión",
      flexibility: "Flexibilidad de energía",
      impact: "Impacto",
      noTag: "Sin coletillas (¿sabes?)",
      purposeful: "Gestos con propósito",
      stillness: "Calma entre gestos",
      structure: "Estructura (inicio-pico-cierre)",
      peakClarity: "Claridad en el pico",
      paceCraft: "Oficio del ritmo",
      warmth: "Calidez"
    };
    if (es && byId[m.id]) return byId[m.id];
    return m.label;
  }

  function renderMetricsForm(ex) {
    const form = $("#metrics-form");
    form.innerHTML = "";
    const es =
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es");
    (ex.metrics || []).forEach((m) => {
      const field = document.createElement("div");
      field.className = "field";
      const lab = metricLabel(m);
      if (m.selfReport) {
        selfReportField(field, m, lab);
      } else if (m.type === "scale") {
        field.innerHTML = `
          <label for="m-${m.id}">${lab} (1–${m.max || 5})</label>
          <input type="range" id="m-${m.id}" name="${m.id}" min="${m.min || 1}" max="${m.max || 5}" value="3" aria-valuetext="${escapeHtml(tt("metrics.notRated"))}" />
          <span class="muted scale-val" data-for="${m.id}">—</span>
        `;
      } else {
        const tgt =
          m.target != null
            ? es
              ? ` · meta ${m.target}`
              : ` · target ${m.target}`
            : "";
        field.innerHTML = `
          <label for="m-${m.id}">${lab}${m.unit ? ` (${m.unit})` : ""}${tgt}</label>
          <input type="number" id="m-${m.id}" name="${m.id}" min="0" step="1" placeholder="0" />
        `;
        // Filled from the clock when the take was timed (paintRating).
        if (VTMetrics.isTimeMetric(m)) field.classList.add("field-time");
      }
      form.appendChild(field);
    });

    const notes = document.createElement("div");
    notes.className = "field";
    const notesLab = document.createElement("label");
    notesLab.htmlFor = "m-notes";
    notesLab.textContent = tt("metrics.notes");
    const notesTa = document.createElement("textarea");
    notesTa.id = "m-notes";
    notesTa.name = "notes";
    notesTa.placeholder = tt("metrics.notesPh");
    notes.appendChild(notesLab);
    notes.appendChild(notesTa);
    form.appendChild(notes);

    $$('input[type="range"], input[type="number"]', form).forEach(bindRatingField);
  }

  /**
   * A details-form field: moved or typed by the learner's own hand or keys,
   * it is their rating of this take, which no estimate writes over. A click on
   * an unrated slider is an answer even where it leaves it at its 3 (the
   * middle of the track), which no input event reports; a click that leaves a
   * rated value as it was leaves its rater. Every key that sets a 1–5 slider
   * moves it off its starting 3, so the input event covers the keyboard.
   */
  function bindRatingField(input) {
    input.addEventListener("input", (e) => {
      if (e.isTrusted) input.dataset.ratedBy = "self";
      paintRatingField(input);
    });
    if (input.type !== "range") return;
    input.addEventListener("click", (e) => {
      if (!e.isTrusted || input.dataset.ratedBy) return;
      input.dataset.ratedBy = "self";
      paintRatingField(input);
    });
  }

  /**
   * An answer only the learner gives (effort felt, 0–10): a list that starts
   * unanswered, so a one-tap rating (rateFeel moves range sliders only) never
   * answers it for them, and the score never counts it (VTMetrics).
   */
  function selfReportField(field, m, lab) {
    const min = m.min == null ? 0 : m.min;
    const max = m.max == null ? 10 : m.max;
    const opts = [`<option value="">${escapeHtml(tt("metrics.selfReportPick"))}</option>`];
    for (let v = min; v <= max; v++) opts.push(`<option value="${v}">${v}</option>`);
    field.classList.add("field-self");
    field.innerHTML = `
      <label for="m-${m.id}">${lab}</label>
      <select id="m-${m.id}" name="${m.id}" data-self-report="1">${opts.join("")}</select>
    `;
  }

  /** The details form's values. A slider nobody rated is "" (not rated), not its starting 3 (gap 6). */
  function collectMetrics() {
    const values = {};
    $$("#metrics-form [name]").forEach((el) => {
      if (el.name === "notes") return;
      values[el.name] = el.type === "range" && !el.dataset.ratedBy ? "" : el.value;
    });
    const notes = $("#m-notes")?.value || "";
    return { values, notes };
  }

  /** Prefer best auto-hold into metrics, unless the mode measures the hold itself (s1) */
  function fillBestHold() {
    if (modeMeasures(state.exercise, "maxHold")) return;
    const best = state.practice.bestHold?.() || 0;
    if (best > 0) {
      const input = $('#metrics-form [name="maxHold"]');
      if (input && !(Number(input.value) > best)) input.value = best;
    }
  }

  /**
   * The pitch game's time in the band and its longest run on the accuracy and
   * precision sliders, at save: the microphone's estimate (2–5), from the rated
   * take's own game as its Stop kept it (the live game is the next Start's,
   * reset before it knew its take would go live: red team round 2 of QA-86).
   * Only once it has heard enough, where the mode does not measure pitch itself
   * (gameEstimates), and never over the learner's own rating (setMicRating).
   */
  function fillPitchGameScores() {
    const snap = state.rate.pitch;
    if (!snap || !state.exercise?.audio?.pitchViz || !gameEstimates(snap.heardMs)) return;
    const accInput = $('#metrics-form [name="accuracy"]');
    const precInput = $('#metrics-form [name="precision"]');
    if (accInput && accInput.type === "range") setMicRating(accInput, floorRating(snap.accuracyPct, [80, 60, 40]), "game");
    if (precInput && precInput.type === "range") setMicRating(precInput, floorRating(snap.maxCombo, [40, 20, 10]), "game");
  }

  /**
   * The rated take's numbers, read off the details form: the values to keep,
   * the score worked out from them and the time the take took.
   */
  function rateTake(ex, feel) {
    const { values, notes } = collectMetrics();
    const ratedBy = takeRatedBy();
    const sources = sourcesOf(ratedBy);
    if (ex.audio.reviewWorkflow) {
      values.stepsDone = Object.values(state.reviewChecks).filter(Boolean).length;
    }
    // Prefer actual practice clock over timer-only elapsed
    const practicedSec = Math.round(getPracticedSec());
    // Minutes left blank are scored from the take's own time, against the
    // step's own length when it had a timer: a 1:30 guided step used to be
    // measured against the catalog's 5 minutes.
    const take = takeTimes();
    // What the score was worked out from, before the minutes below are filled
    // in: a language switch works it out again in its words (relabelExercise).
    const scored = { values: { ...values }, timeSec: take.done, targetSec: take.total, feel, sources };
    const result = VTMetrics.compute(ex.metrics, values, { timeSec: take.done, targetSec: take.total, feel, sources });
    // Stored as whole minutes, as before, so History and the Plan read it unchanged.
    (ex.metrics || []).filter((m) => VTMetrics.isTimeMetric(m)).forEach((m) => {
      if (!(Number(values[m.id]) > 0) && take.done > 0) {
        values[m.id] = String(Math.max(1, Math.round(take.done / 60)));
      }
    });
    const elapsed =
      practicedSec > 0
        ? practicedSec
        : state.timer.total > 0
          ? state.timer.total - state.timer.remaining
          : 0;
    return { values, notes, scored, result, elapsed, ratedBy, feel };
  }

  /** Who gave each value, as the score card names it: measured (the mode or the microphone), the learner, or one tap. */
  const SOURCE_OF = { self: "self", tap: "tap", mode: "measured", game: "measured", picture: "measured" };
  function sourcesOf(ratedBy) {
    const out = {};
    Object.keys(ratedBy).forEach((id) => {
      if (SOURCE_OF[ratedBy[id]]) out[id] = SOURCE_OF[ratedBy[id]];
    });
    return out;
  }

  /** A take's score to keep and compare: none (null, "—") when nothing was rated or measured. */
  function scoreOf(result) {
    return result && result.max > 0 ? result.score : null;
  }

  /**
   * Keeps the rated take in History and on its day, and says what it was
   * before: whether this open had saved it already, the score to compare
   * with, the day's record and whether it is the first rated take.
   */
  function storeRatedTake(ex, { values, notes, result, elapsed, ratedBy, feel }) {
    // A take this open already recorded automatically is the same take: rate
    // it in place rather than adding a second one.
    const sp = state.sessionPractice;
    const wasSaved = !!sp.saved;
    // Progress compare (before/after emotion — r/singing "same song later").
    // A changed answer compares with the score before this take, not with itself.
    const prevScore = wasSaved ? state.rate.prevScore : VTStorage.getProgress()?.[ex.id]?.lastScore;
    const insertedNow = !sp.entryId;
    const savedEntry = VTStorage.saveExerciseResult(ex.id, {
      replaceId: sp.entryId,
      metrics: values,
      // Who gave each 1–5 rating: the learner, a one-tap answer or the microphone
      ratedBy,
      // Nothing rated or measured is no score: "—", never a 0 that reads as one
      score: scoreOf(result),
      rated: true,
      feel,
      notes,
      durationSec: elapsed,
      pitchNotes: sp.pitchNotes
    });
    const elapsedSec = Math.max(0, Math.round(Number(elapsed) || 0));
    const dayRec = window.VTDays?.record?.({
      exerciseId: ex.id,
      sec: Math.max(0, elapsedSec - (sp.creditedSec || 0)),
      saved: true,
      bump: insertedNow,
      source: "save",
      // The day the take was sung: a rating given after midnight is still for it.
      day: savedEntry.day
    });
    sp.entryId = savedEntry.id;
    sp.creditedSec = Math.max(sp.creditedSec || 0, elapsedSec);
    const sessionsAfter = totalSessionsSaved();
    // First *rated* take: automatically kept steps are practice, but the
    // first-win card is about the first time somebody reviewed their own work.
    // A changed answer keeps the card its first save showed.
    const isFirstWin = wasSaved ? state.rate.firstWin : ratedSessionsSaved() === 1;
    return { wasSaved, prevScore, dayRec, isFirstWin };
  }

  /** The saved take told to the daily loop, the analytics and the value pulse, and its soft moment. */
  function announceRatedTake(ex, opts, { result, elapsed }, { wasSaved, dayRec, isFirstWin }) {
    window.VTLoop?.onPractice?.({
      exerciseId: ex.id,
      source: "save",
      day: dayRec,
      structured: !!state.structured
    });
    // One take is one save: a changed answer re-rates it without counting it again.
    if (!wasSaved) trackRatedTake(ex, opts, result, elapsed, isFirstWin);
    renderValuePulse();
    // Success → soft moment (first_win prioritized via sessions===1). Never in
    // the middle of a guided routine: the reward there is the next step.
    if (!state.structured && !wasSaved) {
      setTimeout(() => showValueMoment(isFirstWin ? "first_save" : undefined), 600);
    }
  }

  /** A first save of a take, and the first win; a voice-type plan's step is not named (inVoicePlan). */
  function trackRatedTake(ex, opts, result, elapsed, isFirstWin) {
    const plan = inVoicePlan();
    try {
      if (!plan) {
        window.VTAnalytics?.track?.("session_save", {
          exerciseId: ex.id,
          score: scoreOf(result),
          durationSec: elapsed,
          firstWin: isFirstWin,
          feel: opts.feel || "details"
        });
      }
      if (isFirstWin) window.VTAnalytics?.track?.("first_win", { exerciseId: plan ? "voice-plan" : ex.id });
    } catch {
      /* ignore */
    }
  }

  /**
   * A class lesson's effort answer as the saved rating holds it, for its
   * lesson_complete (js/modes/class-kit.js formRated sends it once per take,
   * and only for a take that reached step 4): the answer carried from the
   * lesson's chips, or one first given in the form after Stop. An unanswered
   * list ("") is no answer, never a 0.
   */
  function reportLessonRated(ex, values) {
    const m = (ex.metrics || []).find((x) => x.selfReport);
    const raw = m ? values[m.id] : "";
    if (raw === "" || raw == null) return;
    try {
      window.VTClassKit?.formRated?.(state.modeInstance, ex.id, Number(raw));
    } catch {
      /* analytics must never stop a save */
    }
  }

  /**
   * Inside a guided routine the next thing is the routine's next step; the
   * generic suggestion used to hijack it with an unrelated exercise opened
   * outside the session (no Next button, the wrong timer).
   */
  function nextAfterRatedTake(ex) {
    const sessionNow = state.structured ? VTSession.get() : null;
    const routineNextId =
      sessionNow && VTSession.currentExerciseId() === ex.id
        ? sessionNow.order[sessionNow.index + 1] || null
        : sessionNow
          ? VTSession.currentExerciseId()
          : null;
    return state.structured
      ? (routineNextId && findExercise(routineNextId)) || null
      : suggestNextExercise({ excludeId: ex.id })?.ex || null;
  }

  /** After the score card: the end-of-task ad, the routine's step done, and the way out the leave question asked for. */
  function followRatedTake(ex, wasSaved, pending) {
    // Post-session native tip (free only; never mid-practice) — research: end-of-task ads only.
    // Inside a guided routine the task ends with its last step: a card between steps is an ad
    // during the practice the learner started (terms: "nunca durante la práctica"; docs/48 §11).
    const routineGoesOn = state.structured && !!nextAfterRatedTake(ex);
    if (!wasSaved && !routineGoesOn) {
      try {
        setTimeout(() => window.VTAds?.onPostSession?.(), 700);
      } catch {
        /* ignore */
      }
    }

    // Advance past this step once — a second Save used to skip the next step
    // without it ever being opened.
    if (state.structured && !wasSaved && VTSession.currentExerciseId() === ex.id) {
      VTSession.markCurrentComplete();
      updateSessionBanner();
    }

    // Honor leave destination stashed when user chose Save on the leave modal
    if (pending && pending.type && pending.type !== "next") {
      const rated = state.sessionPractice;
      setTimeout(() => {
        // The way out belongs to the open just rated. A take started in these 400 ms (Empezar right after the
        // rating) began an open of its own and answers the leave question as "Seguir practicando" does, as one
        // started before the rating does (startPractice), whether its Start waits, went live or was refused. The
        // way out stops nothing: it carried that take behind another page, where it went live and was credited as
        // a take nobody sang, or took the learner away from the notice of a refused microphone (red team round 4).
        if (state.sessionPractice === rated) navigateDestination(pending);
      }, 400);
    }
  }

  /**
   * Save this take with its rating and show the score.
   * @param {{ feel?: "easy"|"ok"|"hard" }} [opts] feel: the one-tap answer
   *   (rateFeel), shown on the score card; absent for "Guardar con estos detalles"
   */
  function completeExercise(opts = {}) {
    const ex = state.exercise;
    if (!ex) return;
    // A take that hurt is not scored: the rest card stands instead (onClassRest)
    if (state.restStop) {
      toast(tt("rest.noScore"));
      return showRestStop();
    }
    // A self-rating describes a real attempt; merely opening this screen must
    // never create a completed session, perfect score, streak day or first-win.
    // The same threshold already guards the unrated auto-save path. Checking
    // before stopPractice means an accidental early tap won't end the take.
    if (!canSaveRatedTake()) return;
    if (state.practiceLive) stopPractice(true);
    // A Start on its way keeps its highway: the rating is the last take's, and this take still goes live.
    else if (state.pitchRunning && !state.practiceStarting) stopPitchViz();
    flushPracticeClock();
    fillBestHold();
    fillPitchGameScores();
    // A details save after a tap keeps the tap: it is still the answer on the card.
    const feel = opts.feel || (state.sessionPractice.saved ? state.rate.feel : null) || null;
    const rating = rateTake(ex, feel);
    const kept = storeRatedTake(ex, rating);
    announceRatedTake(ex, opts, rating, kept);
    reportLessonRated(ex, rating.values);

    state.sessionPractice.saved = true;
    state.microSession = false;
    const pending = state.pendingLeave;
    state.pendingLeave = null;

    const nextEx = nextAfterRatedTake(ex);

    // The rating card says "Guardado" itself; a toast on top covered the
    // exercise's back and Ayuda buttons.
    if (!state.metricsOpen || rateQuiet()) toast(tt("toast.sessionSaved"));
    Object.assign(state.rate, {
      feel,
      result: rating.result,
      prevScore: kept.prevScore,
      firstWin: kept.isFirstWin,
      scored: rating.scored,
      nextId: nextEx?.id || null
    });
    paintScore(ex);
    paintRating();
    revealScore();

    followRatedTake(ex, kept.wasSaved, pending);
  }

  /**
   * Under a pitch exercise's score: what the unaided pitch check says about
   * singing in tune (js/pitch-check-ui.js scoreLine). A take's score is sung
   * with help on screen, so its arrow does not say that; the check's does.
   */
  function pitchCheckLine(ex) {
    const UI = window.VTPitchCheckUI;
    return UI && typeof UI.scoreLine === "function" ? UI.scoreLine(getProfile(ex)?.mode) : "";
  }

  /**
   * Last score against this one. A change under VTMetrics.MIN_REAL_CHANGE reads
   * "about the same", with no arrow: 6.9 to 7.0 used to read ↑ (gap 6). No line
   * when either is not a score (a take saved unrated). A pitch exercise's take
   * gets no up or down arrow (`pitchCheck`): its score is sung with help on
   * screen, and the arrow about singing in tune is the pitch check's.
   */
  function scoreCompareHtml(prevScore, result, pitchCheck) {
    const change = VTMetrics.change(prevScore, scoreOf(result));
    if (!change) return "";
    const nums = { prev: Number(prevScore).toFixed(1), next: Number(result.score).toFixed(1) };
    if (pitchCheck && change !== "same") return `<p class="score-compare">${escapeHtml(tt("retain.compare", { ...nums, arrow: "→" }))}</p>`;
    const line =
      change === "same" ? tt("retain.compareSame", nums) : tt("retain.compare", { ...nums, arrow: change === "up" ? "↑" : "↓" });
    return `<p class="score-compare">${escapeHtml(line)}</p>`;
  }

  /** The one-tap answer under the score, or nothing. */
  function scoreFeelHtml(feel) {
    if (!Object.prototype.hasOwnProperty.call(FEEL, feel)) return "";
    return `<p class="score-feel">${escapeHtml(tt("rate.feel", { feel: tt(`rate.${feel}`) }))}</p>`;
  }

  /** One row of the score's breakdown, in the form's own words. */
  function breakdownRowHtml(ex, b) {
    // The same localized label the form used; b.label is the English one (and
    // the one-tap row's own, already in the interface language).
    const def = (ex.metrics || []).find((m) => m.id === b.id) || b;
    // A count left blank, or a slider nobody rated, is not scored: "—", not 0/5.
    const pts = b.skipped ? "—" : `${b.points}/${b.max}`;
    return `<li><span>${metricLabel(def)}<br><small class="muted">${b.detail}</small></span><strong>${pts}</strong></li>`;
  }

  /**
   * The first win's words name what was just saved. A scored take gives the
   * number the next save of this exercise is compared with (scoreCompareHtml);
   * a take with nothing scored says only where it is kept and promises no
   * comparison: it still saves lastScore 0, which the next save would set
   * beside a number the learner never saw.
   */
  function firstWinBodyText(ex, result) {
    const name = window.VTI18n ? VTI18n.exTitle(ex) : ex.title;
    if (result.max > 0) return tt("retain.firstWinBodyScore", { name, score: VTMetrics.formatScore(result) });
    return tt("retain.firstWinBodyNamed", { name });
  }

  /**
   * The way on under a saved take: in a routine its next step, else the first
   * win's choices or the suggested next exercise.
   */
  function scoreNextHtml(ex, r, nextEx) {
    const nextName = nextEx ? (window.VTI18n ? VTI18n.exTitle(nextEx) : nextEx.title) : "";
    const routineHtml = state.structured
      ? `<div class="first-win-card" id="post-session-next">
          ${nextEx ? "" : `<h4>${escapeHtml(tt("loop.routineLastTitle"))}</h4>`}
          <div class="first-win-actions">
            <button type="button" class="btn btn-primary" id="ps-routine-next">${escapeHtml(
              nextEx ? tt("stepDone.next", { name: nextName }) : tt("loop.routineFinish")
            )}</button>
          </div>
        </div>`
      : "";
    const firstWinHtml = state.structured
      ? routineHtml
      : r.firstWin
      ? `<div class="first-win-card" id="first-win-card">
          <h4>${tt("retain.firstWinTitle")}</h4>
          <p>${escapeHtml(firstWinBodyText(ex, r.result))}</p>
          <div class="first-win-actions">
            <button type="button" class="btn btn-primary btn-sm" id="fw-micro">${tt("retain.firstWinMicro")}</button>
            <button type="button" class="btn btn-sm" id="fw-remind">${tt("retain.firstWinRemind")}</button>
            <button type="button" class="btn btn-sm" id="fw-same">${tt("retain.firstWinSame")}</button>
            ${
              nextEx
                ? `<button type="button" class="btn btn-ghost btn-sm" id="fw-next">${tt("retain.firstWinNext")}: ${nextName}</button>`
                : ""
            }
          </div>
        </div>`
      : nextEx
        ? `<div class="first-win-card" id="post-session-next">
            <h4>${tt("home.nextStepLabel")}</h4>
            <p class="muted">${tt("home.nextStepWhy")}</p>
            <div class="first-win-actions">
              <button type="button" class="btn btn-primary btn-sm" id="ps-next">${tt("home.nextStepCta")}: ${nextName}</button>
              <button type="button" class="btn btn-sm" id="ps-same">${tt("retain.firstWinSame")}</button>
            </div>
          </div>`
        : "";
    return { routineHtml, firstWinHtml };
  }

  /**
   * The score card under a saved take, written from what the save kept in
   * state.rate. A language switch writes it again (relabelExercise): its words
   * were the save's language, under a screen in the other one.
   * @param {object} ex the open exercise
   */
  function paintScore(ex) {
    const r = state.rate;
    const result = r.result;
    const box = $("#score-result");
    if (!box || !result) return;
    box.hidden = false;
    // A pitch exercise's progress arrow is the pitch check's, on its own line
    const checkHtml = pitchCheckLine(ex);
    const compareHtml = scoreCompareHtml(r.prevScore, result, !!checkHtml);
    const nextEx = r.nextId ? findExercise(r.nextId) : null;
    const { routineHtml, firstWinHtml } = scoreNextHtml(ex, r, nextEx);
    const feelHtml = scoreFeelHtml(r.feel);
    // In a routine the way on comes straight after the score: under the
    // breakdown it sat a screen and a half below the answer that saved it.
    box.innerHTML = `
      <div class="score-big">${VTMetrics.formatScore(result)}</div>
      ${feelHtml}
      ${compareHtml}
      ${checkHtml}
      ${state.structured ? routineHtml : ""}
      <p>${result.summary}</p>
      <p class="muted" style="font-size:0.85rem;">${result.how}</p>
      <ul class="breakdown">
        ${result.breakdown.map((b) => breakdownRowHtml(ex, b)).join("")}
      </ul>
      <div class="encourage">${tt("toast.sessionEncourage")}</div>
      ${state.structured ? "" : firstWinHtml}
    `;

    // Wire first-win / next-step CTAs (habit loop — kind only)
    $("#fw-micro")?.addEventListener("click", () => {
      try {
        window.VTAnalytics?.track?.("first_win_micro");
      } catch {
        /* ignore */
      }
      state.pendingMicro = true;
      openExercise(ex.id, false);
    });
    $("#fw-remind")?.addEventListener("click", () => {
      const chk = $("#chk-reminders");
      if (chk && !chk.checked) {
        chk.checked = true;
        chk.dispatchEvent(new Event("change", { bubbles: true }));
      }
      openReminders();
    });
    $("#fw-same")?.addEventListener("click", () => openExercise(ex.id, false));
    $("#fw-next")?.addEventListener("click", () => {
      if (nextEx) openExercise(nextEx.id, false);
    });
    $("#ps-next")?.addEventListener("click", () => {
      if (nextEx) openExercise(nextEx.id, false);
    });
    $("#ps-same")?.addEventListener("click", () => openExercise(ex.id, false));
    $("#ps-routine-next")?.addEventListener("click", () => advanceStructured("next"));
  }

  /* —— Timer —— */
  function startTimer() {
    if (state.timer.running) return;
    if (state.timer.remaining <= 0) refillStepClock();
    state.timer.running = true;
    // Wall-clock: remaining anchored to now so interval drift doesn't steal seconds
    state.timer.startedAt = performance.now();
    state.timer.endAt = performance.now() + state.timer.remaining * 1000;
    tickTimer();
    state.timer.handle = setInterval(tickTimer, 100);
  }

  function tickTimer() {
    if (!state.timer.running) return;
    const left = Math.max(0, (state.timer.endAt - performance.now()) / 1000);
    state.timer.remaining = left;
    $("#timer-display").textContent = formatTime(left);
    syncStageNow();
    if (left <= 0) {
      stopTimer(true);
      // The clearest "done" there is: the step ran its full length.
      recordPracticeIfDue("timer_done");
      // The time is up, so stop listening: at 00:00 it used to stay "En vivo"
      // with the mic open and nothing on screen changed (PR-1).
      const micWasOn = !!state.practice?.running;
      stopPractice(true);
      holdStartStop();
      // A guided step says so on the stage; a single exercise asks how it went.
      if (state.structured ? showStepDone(micWasOn) : showExerciseEnd(micWasOn)) return;
      toast(tt("toast.timerDone"));
    }
  }

  /* —— Step done (guided sessions) —— */
  const STEP_MORE_SEC = 30;

  /** Muted under automation like the loop's done card; specs that test it opt in. */
  function stepDoneQuiet() {
    try {
      return sessionStorage.getItem("vt_e2e") === "1" && sessionStorage.getItem("vt_stepdone_e2e") !== "1";
    } catch {
      return false;
    }
  }

  /** Fill the card for the open step. False when there is no guided step to finish. */
  function renderStepDone() {
    const s = state.structured ? VTSession.get() : null;
    const ex = state.exercise;
    if (!s || !ex || !s.order?.length) return false;
    // A Save already moved the session past this step; the next one is then
    // the current one (as in the score card's routine button).
    const open = VTSession.currentExerciseId() === ex.id;
    const n = Math.max(1, Math.min(open ? s.index + 1 : s.index, s.order.length));
    const nextId = open ? s.order[s.index + 1] || null : VTSession.currentExerciseId();
    const nextEx = nextId ? findExercise(nextId) : null;
    $("#step-done-step").textContent = tt("session.progress", { n, total: s.order.length });
    $("#step-done-sub").textContent = tt(state.stepDoneMic ? "stepDone.micOff" : "stepDone.timeUp");
    $("#btn-step-done-next").textContent = nextEx
      ? tt("stepDone.next", { name: window.VTI18n ? VTI18n.exTitle(nextEx) : nextEx.title })
      : tt("loop.routineFinish");
    $("#btn-step-done-more").textContent = tt("stepDone.more", { n: STEP_MORE_SEC });
    return true;
  }

  /**
   * Cover the stage with "done" and the way on: one button that does what
   * #btn-next-structured does, plus more time and the rating form.
   * @param {boolean} micWasOn the step was listening when its clock ran out
   * @returns {boolean} true when the card is showing
   */
  function showStepDone(micWasOn) {
    const box = $("#step-done");
    if (!box || stepDoneQuiet()) return false;
    state.stepDoneMic = !!micWasOn;
    if (!renderStepDone()) return false;
    hideMicBlocked();
    // On a short landscape screen the sticky title row can cover the top of
    // the stage; centre the card in the part still in view.
    const chrome = document.querySelector(".exercise-header-compact") || document.querySelector("header.app-header");
    const sr = $("#highway-stage").getBoundingClientRect();
    const covered = Math.min(sr.height / 2, chrome ? chrome.getBoundingClientRect().bottom - sr.top : 0);
    box.style.paddingTop = covered > 2 ? `calc(1rem + ${Math.round(covered)}px)` : "";
    box.hidden = false;
    syncRoutineNav();
    // Focus the way on, unless the learner is typing (a note in the rating form).
    const a = document.activeElement;
    if (!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) $("#btn-step-done-next")?.focus();
    try {
      if (!inVoicePlan()) window.VTAnalytics?.track?.("step_done_shown", { exerciseId: state.exercise?.id, mic: !!micWasOn });
    } catch {
      /* ignore */
    }
    return true;
  }

  /** @param {boolean} [returnFocus] put focus back on Start (Escape) */
  function hideStepDone(returnFocus) {
    const box = $("#step-done");
    if (!box || box.hidden) return;
    const hadFocus = box.contains(document.activeElement);
    box.hidden = true;
    syncRoutineNav();
    if (returnFocus && hadFocus) $("#btn-practice-start")?.focus();
  }

  function stepDoneChoice(choice) {
    try {
      if (!inVoicePlan()) window.VTAnalytics?.track?.("step_done_choice", { exerciseId: state.exercise?.id, choice });
    } catch {
      /* ignore */
    }
  }

  /* —— Rest stop: a class lesson's pain or hoarse box ends the routine here ——
   * The lesson's step 4 asks about discomfort (js/modes/class-kit.js); a tick
   * says "vt:class-rest". Inside a routine the next exercise must not open on
   * a voice that hurts (NIDCD voice care; AAO-HNS hoarseness guideline): the
   * take stops, the routine is paused in storage (a reload does not move it
   * on), and the stage says why and what to do. The take is not scored;
   * the minutes sung before it are kept, as every way out of a step keeps
   * them (recordPracticeIfDue). Outside a routine the lesson's own advice
   * line says to stop, and nothing else changes (docs/65 section 4).
   */
  function onClassRest(e) {
    const flag = e?.detail?.flag;
    if (flag !== "pain" && flag !== "hoarse") return;
    const ex = state.exercise;
    if (!state.structured || !ex || state.restStop) return;
    if (VTSession.currentExerciseId() !== ex.id) return;
    recordPracticeIfDue("guided_end");
    stopPractice(true);
    VTPiano.stopAll();
    hideStepDone();
    VTSession.pause();
    state.restStop = { exerciseId: ex.id, flag };
    updateSessionBanner();
    showRestStop();
  }

  /** Watches the stage while the rest card is up (keepRestCardShown). */
  let restStageWatch = null;

  /** The rest card over the stage, made once (it shares the step-done card's frame). */
  function restStopBox() {
    let box = $("#rest-stop");
    if (box) return box;
    const stage = $("#highway-stage");
    if (!stage) return null;
    box = document.createElement("div");
    box.id = "rest-stop";
    box.className = "step-done rest-stop";
    box.setAttribute("role", "group");
    box.setAttribute("aria-labelledby", "rest-stop-t");
    box.hidden = true;
    box.innerHTML = `<div class="step-done-card">
        <p class="step-done-k" id="rest-stop-k"></p>
        <p class="step-done-t" id="rest-stop-t"></p>
        <p class="rest-stop-why" id="rest-stop-why"></p>
        <p class="step-done-sub" id="rest-stop-sub"></p>
        <button type="button" class="btn btn-practice step-done-next" id="btn-rest-end" aria-describedby="rest-stop-why"></button>
        <div class="step-done-row"><button type="button" class="btn btn-ghost" id="btn-rest-undo"></button></div>
      </div>`;
    stage.appendChild(box);
    box.querySelector("#btn-rest-end").addEventListener("click", endForRest);
    box.querySelector("#btn-rest-undo").addEventListener("click", undoRestStop);
    return box;
  }

  /** Write the rest card in the page's language now (a language switch calls it again). */
  function renderRestStop() {
    const r = state.restStop;
    const box = $("#rest-stop");
    if (!r || !box) return;
    const s = VTSession.get();
    const n = s ? Math.min(s.index + 1, s.order.length) : 1;
    const progress = tt("session.progress", { n, total: s ? s.order.length : 1 });
    $("#rest-stop-k").textContent = tt("rest.kicker", { progress });
    $("#rest-stop-t").textContent = tt(`rest.title.${r.flag}`);
    // The lesson's own advice, one text for the panel and this card
    $("#rest-stop-why").textContent = window.VTClassKit?.adviceText?.(r.flag) || "";
    $("#rest-stop-sub").textContent = tt("rest.sub");
    $("#btn-rest-end").textContent = tt("rest.end");
    $("#btn-rest-undo").textContent = tt("rest.undo");
  }

  function showRestStop() {
    const box = restStopBox();
    if (!box) return;
    renderRestStop();
    box.hidden = false;
    syncRoutineNav();
    $("#btn-rest-end")?.focus({ preventScroll: true });
    keepRestCardShown(box);
  }

  /**
   * The whole rest card on screen when it appears and while the stage settles. After the take a phone's page can
   * sit anywhere, and the card is centred in a stage taller than the screen: focus alone showed its button with the
   * title and the advice above it under the header (360x740, page scrolled 470 px). Shown once is not enough: the
   * take's teardown grows the stage a few frames later (557 to 748 px), and the page's scroll anchoring then carried
   * the card 191 px up, under the header again. So the stage is watched until the card is taken down.
   */
  function keepRestCardShown(box) {
    const card = box.querySelector(".step-done-card");
    const stage = $("#highway-stage");
    if (!stage || typeof ResizeObserver !== "function") return revealRestCard(card);
    restStageWatch?.disconnect();
    // Its first answer comes before the next paint, so this also shows the card now
    restStageWatch = new ResizeObserver(() => {
      if (state.restStop && !box.hidden) revealRestCard(card);
    });
    restStageWatch.observe(stage);
  }

  /** Scroll the page the least that puts the card between the sticky header rows and the screen's bottom. */
  function revealRestCard(card) {
    if (!card) return;
    const { vh, offsetTop, safeBottom } = getViewportMetrics();
    const r = card.getBoundingClientRect();
    const bottom = offsetTop + vh - REVEAL_GAP_BOTTOM - Math.max(0, safeBottom);
    const dy = scrollDeltaToShow(r.top, r.height, stickyChromeHeight() + REVEAL_GAP_TOP, bottom);
    if (Math.abs(dy) > 1) window.scrollBy({ top: dy, behavior: "instant" });
  }

  /** Take the card down; the routine stays as it is in storage (paused, or ended by the caller). */
  function clearRestStop() {
    state.restStop = null;
    restStageWatch?.disconnect();
    restStageWatch = null;
    const box = $("#rest-stop");
    if (box) box.hidden = true;
    syncRoutineNav();
  }

  /** "Terminar la rutina por hoy": the routine ends without its finishing card (no "Listo por hoy" for a day that hurt). */
  function endForRest() {
    clearRestStop();
    endStructured("rest.ended");
  }

  /** "Lo marqué sin querer": the routine is the learner's again, where it stood, and nothing moves on by itself. */
  function undoRestStop() {
    clearRestStop();
    VTSession.resume();
    updateSessionBanner();
    $("#btn-next-structured")?.focus();
  }

  function pauseTimer() {
    if (state.timer.running && state.timer.endAt) {
      state.timer.remaining = Math.max(0, (state.timer.endAt - performance.now()) / 1000);
    }
    state.timer.running = false;
    if (state.timer.handle) clearInterval(state.timer.handle);
    state.timer.handle = null;
  }

  function stopTimer(keepDisplay) {
    pauseTimer();
    if (!keepDisplay && state.exercise) {
      refillStepClock();
      $("#timer-display").textContent = formatTime(state.timer.remaining);
    }
  }

  /**
   * The clock is the step's again, its whole length, and so is the open's: the 30 s that "30 s más" asked for
   * after a Save end with their clock. Kept past it, Empezar ran the step's 1:30 while the card, the leave
   * question and the practice credit measured that 1:30 against 0:30 (review of QA-89).
   */
  function refillStepClock() {
    state.timer.remaining = state.timer.total;
    if (state.sessionPractice) state.sessionPractice.lengthSec = 0;
  }

  function resetTimer() {
    stopTimer(false);
  }

  /* —— Hold logger —— */
  function startHold() {
    if (state.holdRunning) return;
    state.holdRunning = true;
    state.holdSeconds = 0;
    const t0 = performance.now();
    state.holdTimer = setInterval(() => {
      state.holdSeconds = (performance.now() - t0) / 1000;
      $("#hold-display").textContent = state.holdSeconds.toFixed(1) + "s";
    }, 50);
  }

  function stopHold() {
    if (!state.holdRunning) {
      if (state.holdTimer) clearInterval(state.holdTimer);
      state.holdTimer = null;
      return;
    }
    state.holdRunning = false;
    clearInterval(state.holdTimer);
    state.holdTimer = null;
    const sec = Math.round(state.holdSeconds * 10) / 10;
    if (sec > 0.3) {
      VTStorage.addHoldLog(sec);
      const input = $('#metrics-form [name="maxHold"]');
      if (input) {
        const prev = Number(input.value) || 0;
        if (sec > prev) input.value = sec;
      }
      renderHoldHistory();
      toast(tt("toast.holdLogged", { s: String(sec) }));
    }
  }

  /**
   * A hold's length in seconds, or null when the entry holds no usable number.
   * The stored log is synced from the account, so an entry can carry anything
   * (red team CXSS-1: markup in `seconds` reached the pills' innerHTML).
   */
  function holdSeconds(entry) {
    const s = Number(entry?.seconds);
    return Number.isFinite(s) && s > 0 ? Math.round(s * 10) / 10 : null;
  }

  function renderHoldHistory() {
    const el = $("#hold-history");
    if (!el) return;
    const fromEngine = state.practice?.getHolds?.() || [];
    const logs = (fromEngine.length ? fromEngine : VTStorage.getHoldLogs())
      .map(holdSeconds)
      .filter((s) => s !== null)
      .slice(0, 8);
    el.innerHTML = logs.length
      ? logs.map((s) => `<span class="pill">${s}s</span>`).join("")
      : `<span class="muted">${escapeHtml(tt("ex.holdsEmpty"))}</span>`;
  }

  /* —— Recording —— */
  async function startRecording() {
    try {
      state.recorder.onLevel = (lvl) => {
        $("#level-fill").style.width = `${Math.round(lvl * 100)}%`;
      };
      // Reuse an active practice stream. A second getUserMedia on iOS may
      // interrupt playback or mute the first stream, and is not needed.
      await state.recorder.start({
        stream: state.practice.running ? state.practice.stream : null
      });
      $("#btn-rec-start").disabled = true;
      $("#btn-rec-stop").disabled = false;
      toast(tt("toast.recording"));
    } catch (e) {
      console.error(e);
      toast(tt("toast.micRecordNeed"));
    }
  }

  async function stopRecording() {
    const result = await state.recorder.stop();
    $("#btn-rec-start").disabled = false;
    $("#btn-rec-stop").disabled = true;
    $("#level-fill").style.width = "0%";
    if (!result) return;
    showPlayback(result);
    openMetricsPanel(true);
  }

  /* —— History —— */

  /** The track History and the Plan speak to: the one picked on home. */
  function pageTrack() {
    return state.tab === "vocal" ? "vocal" : "singing";
  }

  /** Loop copy for a track ("días cantados" / "días de práctica"), see js/daily-loop.js. */
  function trackText(key, vars, track) {
    return window.VTLoop?.tl ? VTLoop.tl(key, vars, track) : tt(key, vars);
  }

  /** How long ago, in words: "hoy", "ayer", "hace 3 días", then a date. */
  /**
   * "hoy", "ayer", "hace 3 días" or a date, for a moment. `day` is the local day
   * the take was saved on, when it says: counted from that day, "ayer" agrees
   * with the calendar above it whatever zone the page is in now.
   */
  function relativeDay(iso, day) {
    const D = window.VTDays;
    const d = day && D?.parseDay?.(day) ? D.parseDay(day) : new Date(iso);
    if (!D || !Number.isFinite(d.getTime())) return "";
    const n = Math.max(0, D.diffDays(D.dayKey(d), D.dayKey()));
    if (n < 7 && typeof Intl.RelativeTimeFormat === "function") {
      return new Intl.RelativeTimeFormat(locale(), { numeric: "auto" }).format(-n, "day");
    }
    const opts = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString(locale(), opts);
  }

  /** The months a span of days covers, as a caption: "agosto–setiembre de 2026". */
  function monthRangeLabel(a, b) {
    try {
      const f = new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric" });
      return typeof f.formatRange === "function" ? f.formatRange(a, b) : `${f.format(a)} – ${f.format(b)}`;
    } catch {
      return "";
    }
  }

  /**
   * A row that opens an exercise: the Plan's exercises and History's recent
   * list. The whole row is the button; "Abrir →" says what it does (a ▶ read
   * as "play a recording").
   */
  function openRowHtml(ex, meta, cls = "") {
    // Each part of the meta stays on one line ("3 veces" never splits). The dot
    // travels with the part after it, so a wrapped line never ends in "·"; a
    // part given as { line } starts a line of its own, with no dot (a wrapped
    // "· último puntaje 7/10" read as a stray separator).
    let first = true;
    const parts = meta
      .filter(Boolean)
      .map((m) => {
        if (typeof m === "object") return `<span class="meta-line">${escapeHtml(m.line)}</span>`;
        const html = `<span>${first ? "" : "· "}${escapeHtml(m)}</span>`;
        first = false;
        return html;
      })
      .join(" ");
    return `<button type="button" class="open-row${cls ? " " + cls : ""}" data-open-ex="${escapeHtml(ex.id)}">
        <span class="open-row-text"><strong>${escapeHtml(exName(ex))}</strong><span class="meta">${parts}</span></span>
        <span class="open-row-go" aria-hidden="true">${escapeHtml(tt("history.open"))} →</span>
      </button>`;
  }

  /** One day of Historial's calendar: its date, its mark, and what a screen reader hears. */
  function historyDayCellHtml(d, track) {
    if (!d || d.state === "future") return `<td class="is-future"></td>`;
    // Practised and rest days carry a mark as well as a colour.
    const mark = d.state === "done" ? "✓" : d.state === "rest" ? "☾" : "";
    const said = d.state === "missed" || d.state === "before" ? "" : trackText("loop.dayState." + d.state, null, track);
    // Today is outlined; a screen reader hears it as well.
    // Today is named once: an open day's own words already start with "hoy".
    const label = d.isToday && d.state !== "today" ? [tt("history.today"), said].filter(Boolean).join(", ") : said;
    return `<td class="is-${d.state}${d.isToday ? " is-today" : ""}">${Number(d.key.slice(8))}${
      mark ? `<span class="hist-mark" aria-hidden="true">${mark}</span>` : ""
    }${label ? `<span class="sr-only">: ${escapeHtml(label)}</span>` : ""}</td>`;
  }

  /**
   * The days practised: how many in the last five weeks, and those weeks as a
   * Monday-first calendar with today outlined. Empty until there is a day.
   */
  function historyDaysHtml(track) {
    const D = window.VTDays;
    if (!D?.span) return "";
    const sum = D.summary();
    if (!sum.practiceDays) return "";
    const monday = D.weekStart(sum.today);
    const from = D.addDays(monday, -28);
    const days = D.span(from, D.addDays(monday, 6));
    const n = days.filter((d) => d.state === "done").length;
    const names = tt("loop.weekdayFull").split(",");
    const head = tt("loop.weekLetters")
      .split(",")
      .map(
        (l, i) =>
          `<th scope="col"><span aria-hidden="true">${escapeHtml(l.trim())}</span><span class="sr-only">${escapeHtml((names[i] || "").trim())}</span></th>`
      )
      .join("");
    let rows = "";
    for (let w = 0; w < 5; w += 1) {
      rows += "<tr>";
      for (let i = 0; i < 7; i += 1) {
        rows += historyDayCellHtml(days[w * 7 + i], track);
      }
      rows += "</tr>";
    }
    const first = sum.firstDay ? D.parseDay(sum.firstDay) : null;
    const firstLabel = first
      ? first.toLocaleDateString(locale(), {
          day: "numeric",
          month: "long",
          ...(first.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {})
        })
      : "";
    const total =
      sum.practiceDays > n && firstLabel
        ? `<p class="muted hist-total">${escapeHtml(tt("history.daysTotal", { n: sum.practiceDays, date: firstLabel }))}</p>`
        : "";
    // Today is told by an outline alone in the grid; the key names it (round
    // 5 judges: a low-vision reader could not tell which day was today).
    const keyParts = [`✓ ${escapeHtml(trackText("loop.day1", null, track))}`];
    if (days.some((d) => d.state === "rest")) keyParts.push(`☾ ${escapeHtml(tt("loop.dayState.rest"))}`);
    keyParts.push(`<span class="hist-key-today" aria-hidden="true"></span>${escapeHtml(tt("history.today"))}`);
    const legend = `<p class="muted hist-legend">${keyParts.join(" · ")}</p>`;
    return `<section class="hist-days" aria-labelledby="hist-days-count">
        <h3 class="hist-count" id="hist-days-count"><strong>${n}</strong> ${escapeHtml(
          n === 1 ? trackText("loop.day1", null, track) : trackText("loop.days", null, track)
        )} <span class="hist-period">${escapeHtml(tt("history.daysPeriod"))}</span></h3>
        ${total}
        <table class="hist-cal">
          <caption>${escapeHtml(monthRangeLabel(D.parseDay(from), D.parseDay(sum.today)))}</caption>
          <thead><tr>${head}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
        ${legend}
      </section>`;
  }

  /** ["hoy", "3 veces", { line: "Último puntaje: 7/10" }] */
  function historyRowMeta(p) {
    const n = Number(p.completedCount) || 0;
    // The newest take says which day it was sung on; older records do not.
    const last = p.lastAt ? (p.history || []).find((h) => h && h.at === p.lastAt) : null;
    const parts = [p.lastAt ? relativeDay(p.lastAt, last?.day) : ""];
    if (n) parts.push(n === 1 ? tt("history.times1") : tt("history.timesN", { n }));
    if (p.lastScore != null && Number.isFinite(Number(p.lastScore))) {
      const score = Number(p.lastScore).toLocaleString(locale(), { maximumFractionDigits: 1 });
      parts.push({ line: tt("history.lastScore", { score: `${score}/10` }) });
    }
    return parts;
  }

  /** Historial's top: the days and the exercises practised, or, before any, a way to start. */
  function historyTopHtml(daysHtml, recent) {
    if (!daysHtml && !recent.length) {
      return `<p class="muted">${tt("history.noSessions")}</p>
          <p><button type="button" class="btn btn-practice btn-sm" id="history-empty-cta">${tt("history.emptyCta")}</button></p>`;
    }
    let html = `<div class="hist-top">${daysHtml}`;
    if (recent.length) {
      html += `<section class="hist-recent" aria-labelledby="hist-recent-h">
            <h3 id="hist-recent-h">${tt("history.recent")}</h3>
            <div class="history-list">${recent.map((r) => openRowHtml(r.ex, historyRowMeta(r.p), "history-item")).join("")}</div>
          </section>`;
    }
    html += `</div>`;
    return html;
  }

  /** The takes kept on this device, then a before-and-after pair for each exercise sung twice or more. */
  function historyRecordingsHtml(recs) {
    let html = `<h3 style="margin-top:1.5rem;">${tt("history.recordings")}</h3>`;
    // Group by exercise for A/B compare (progress proof users love)
    const byEx = {};
    recs.forEach((r) => {
      if (!byEx[r.exerciseId]) byEx[r.exerciseId] = [];
      byEx[r.exerciseId].push(r);
    });
    html += `<div class="history-list">`;
    for (const r of recs) {
      const ex = findExercise(r.exerciseId);
      // The name is drawn now, in the page's language: the label stored with
      // the take is the language it was saved in (older ones, the English
      // catalogue title). It is only shown for a take whose exercise has left
      // the catalogue, and as text. The date and size are the meta line's.
      html += `
            <div class="history-item" data-id="${escapeHtml(r.id)}">
              <div>
                <strong>${escapeHtml(ex ? exName(ex) : r.label)}</strong>
                <div class="meta">${escapeHtml(new Date(r.createdAt).toLocaleString(locale()))} · ${Math.round((r.size || 0) / 1024)} KB</div>
              </div>
              <div class="controls-row">
                <button type="button" class="btn btn-sm" data-play="${escapeHtml(r.id)}">${tt("history.play")}</button>
                <button type="button" class="btn btn-sm btn-danger" data-del="${escapeHtml(r.id)}">${tt("history.delete")}</button>
              </div>
            </div>`;
    }
    html += `</div>`;
    // A/B compare blocks
    const pairs = Object.entries(byEx).filter(([, arr]) => arr.length >= 2);
    if (pairs.length) {
      html += `<h3 style="margin-top:1.25rem;">${tt("retain.audioCompare")}</h3><div class="history-list">`;
      pairs.forEach(([exId, arr]) => {
        const sorted = arr.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
        const newer = sorted[0];
        const older = sorted[1];
        const ex = findExercise(exId);
        html += `<div class="history-item">
              <div><strong>${escapeHtml(ex ? exName(ex) : exId)}</strong>
              <div class="meta">${tt("retain.audioCompareMeta")}</div></div>
              <div class="controls-row">
                <button type="button" class="btn btn-sm" data-ab-old="${escapeHtml(older.id)}" data-ab-new="${escapeHtml(newer.id)}">${tt("retain.audioCompareBtn")}</button>
              </div>
            </div>`;
      });
      html += `</div>`;
    }
    html += `<div id="history-player"></div>`;
    return html;
  }

  /** Historial's buttons: open an exercise, play, delete or compare takes, and the empty page's start. */
  function bindHistoryList(list) {
    $$("[data-open-ex]", list).forEach((btn) => {
      btn.addEventListener("click", () => openExercise(btn.dataset.openEx));
    });

    $$("[data-play]", list).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const blob = await VTStorage.getRecordingBlob(btn.dataset.play);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const player = $("#history-player");
        // Under the row that was tapped: at the foot of the list it played
        // off screen on a phone.
        btn.closest(".history-item")?.after(player);
        // Object URL only — escape if ever concatenated with user text
        player.replaceChildren();
        const audio = document.createElement("audio");
        audio.className = "audio-player";
        audio.controls = true;
        audio.autoplay = true;
        audio.src = url;
        fixUnknownDuration(audio);
        player.appendChild(audio);
      });
    });
    $("#history-empty-cta", list)?.addEventListener("click", () => {
      setView("home");
      continuePractice();
    });
    $$("[data-del]", list).forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm(tt("history.confirmDelete"))) return;
        await VTStorage.deleteRecording(btn.dataset.del);
        renderHistory();
        toast(tt("toast.deleted"));
      });
    });
    $$("[data-ab-old]", list).forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oldId = btn.dataset.abOld;
        const newId = btn.dataset.abNew;
        const [bOld, bNew] = await Promise.all([
          VTStorage.getRecordingBlob(oldId),
          VTStorage.getRecordingBlob(newId)
        ]);
        if (!bOld || !bNew) {
          toast(tt("retain.audioCompareFail"));
          return;
        }
        const uOld = URL.createObjectURL(bOld);
        const uNew = URL.createObjectURL(bNew);
        const player = $("#history-player");
        btn.closest(".history-item")?.after(player);
        player.innerHTML = `
            <div class="ab-player">
              <div><span class="muted">${tt("retain.audioOlder")}</span>
                <audio class="audio-player" controls src="${uOld}"></audio></div>
              <div><span class="muted">${tt("retain.audioNewer")}</span>
                <audio class="audio-player" controls src="${uNew}"></audio></div>
            </div>`;
        $$("audio", player).forEach(fixUnknownDuration);
        try {
          window.VTAnalytics?.track?.("audio_compare", {});
        } catch {
          /* ignore */
        }
      });
    });
  }

  async function renderHistory() {
    setView("history");
    const list = $("#history-list");
    const loading = document.createElement("p");
    loading.className = "muted";
    loading.textContent = tt("history.loading");
    list.replaceChildren(loading);
    try {
      // The recordings are the only part of this page kept in IndexedDB. If they
      // cannot be read, the days, the last practice and the progress still show.
      const recs = await VTStorage.listRecordings().catch((e) => {
        console.warn("[VT] recordings unavailable", e);
        return [];
      });
      const progress = VTStorage.getProgress();
      const reviews = VTStorage.getReviews();
      const track = pageTrack();

      // Most recent first. An exercise that has left the catalogue cannot be
      // opened again, and its id is not a name, so it is left out.
      const recent = Object.entries(progress)
        .map(([id, p]) => ({ ex: findExercise(id), p }))
        .filter((r) => r.ex && r.p)
        .sort((a, b) => String(b.p.lastAt || "").localeCompare(String(a.p.lastAt || "")));
      const daysHtml = historyDaysHtml(track);

      let html = historyTopHtml(daysHtml, recent);

      if (recs.length) {
        html += historyRecordingsHtml(recs);
      }

      if (reviews.length) {
        html += `<h3 style="margin-top:1.5rem;">${tt("history.reviews")}</h3>
          <div class="history-list">${reviews.slice(0, 12).map(planReviewRow).join("")}</div>`;
      }

      // No recordings: one quiet line at the end, not an empty block on top.
      if (!recs.length && (daysHtml || recent.length)) {
        html += `<p class="muted hist-rec-empty">${tt("history.noRecordings")}</p>`;
      }

      list.innerHTML = html;

      // "Tu progreso" follows the record it adds up; with nothing practised it
      // would only show zeros and a locked offer.
      const progressCard = $("#value-pulse");
      if (progressCard) progressCard.hidden = !daysHtml && !recent.length;
      renderValuePulse();
      // The card sits under the list now, where it stays: the home button's scroll can land.
      window.VTPath?.historyDrawn?.();
      // Gentle trial and progress prompts live here, never during practice.
      setTimeout(() => showValueMoment(), 400);

      bindHistoryList(list);
    } catch (e) {
      console.error(e);
      list.innerHTML = `<p class="muted">${tt("history.loadError")}</p>`;
    }
  }

  /* —— 12-week plan —— */

  /**
   * Display label for a week element. The stored value stays the English key so
   * plans saved before this change keep working; only the label is localized.
   */
  /** One plain line on what a week element trains; "" when none is written. */
  function weekElementDesc(el) {
    const slug = String(el || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const key = `plan.desc.${slug}`;
    const out = tt(key);
    return out === key ? "" : out;
  }

  function weekElementLabel(el) {
    if (!el) return "—";
    const slug = String(el)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const key = `plan.el.${slug}`;
    const out = tt(key);
    return out === key ? el : out;
  }

  /** A review's stored verdict ("improved" / "continue"), in the interface language. */
  function planVerdictLabel(verdict) {
    const key = `plan.verdict.${verdict}`;
    const out = tt(key);
    return out === key ? String(verdict || "") : out;
  }

  /** One saved week review, on the Plan and in History. */
  function planReviewRow(r) {
    const when = r.at ? new Date(r.at).toLocaleDateString(locale()) : "";
    const meta = [planVerdictLabel(r.verdict), when, r.notes].filter(Boolean).join(" · ");
    return `<div class="history-item"><div><strong>${escapeHtml(tt("plan.weekN", { n: r.week ?? r.weekNumber ?? "" }))}: ${escapeHtml(
      weekElementLabel(r.element)
    )}</strong><div class="meta">${escapeHtml(meta)}</div></div></div>`;
  }

  /** "Ver otros" stays open across the re-render a pick causes. */
  let planShowAllElements = false;

  /** The exercises that train an element: this track's, or the other's when it has none. */
  function planExercisesFor(el, track) {
    const m = window.VT_WEEK_ELEMENT_EXERCISES?.[el];
    if (!m) return [];
    const ids = m[track]?.length ? m[track] : m[track === "vocal" ? "singing" : "vocal"] || [];
    return ids.map(findExercise).filter(Boolean);
  }

  /** Local day the plan's week started, or null before it has. */
  function planStartDay(plan) {
    if (plan.status === "idle" || !plan.startedAt) return null;
    return window.VTDays?.dayKey?.(new Date(plan.startedAt)) || null;
  }

  /** Days practised in the plan's week, counted from the practice-day ledger. */
  function planWeekDays(plan) {
    const D = window.VTDays;
    const start = planStartDay(plan);
    if (!start || !D?.countDays) return 0;
    return D.countDays(start, D.addDays(start, 6));
  }

  /**
   * A week is over seven days after it started, reviewed or not: the review
   * below opens then, and the lines above it stop saying "this week".
   */
  function planWeekOver(plan, idle) {
    const start = planStartDay(plan);
    return !idle && !!start && (window.VTDays?.dayKey?.() || "") >= window.VTDays?.addDays?.(start, 7);
  }

  function renderPlan() {
    setView("plan");
    const plan = VTStorage.getWeekPlan();
    const track = pageTrack();
    const idle = plan.status === "idle";
    const weekOver = planWeekOver(plan, idle);
    renderPlanWeekRail(plan);
    $("#plan-week-num").textContent = tt("plan.weekN", { n: plan.weekNumber });
    // Before the week starts, "Elige el elemento" and the start button say it all.
    const status = $("#plan-status");
    status.hidden = idle;
    status.textContent = idle
      ? ""
      : plan.status === "active" && !weekOver
        ? tt("plan.statusActive", { element: weekElementLabel(plan.element) })
        : tt("plan.statusReview", { element: weekElementLabel(plan.element) });

    renderPlanChips(plan, track);

    // The picked focus in one plain line, and the start button names it.
    const desc = $("#plan-el-desc");
    const descText = plan.element ? weekElementDesc(plan.element) : "";
    desc.hidden = !descText;
    // After a colon the line runs on in lower case: "Afinación: cantar justo…"
    desc.innerHTML = descText
      ? `<strong>${escapeHtml(weekElementLabel(plan.element))}:</strong> ${escapeHtml(
          descText.charAt(0).toLowerCase() + descText.slice(1)
        )}`
      : "";
    const startBtn = $("#btn-plan-start");
    startBtn.textContent = plan.element
      ? tt("plan.startWith", { n: plan.weekNumber, element: weekElementLabel(plan.element) })
      : tt("plan.chooseFocus");
    $("#plan-start-hint").hidden = !!plan.element;

    const exs = plan.element ? planExercisesFor(plan.element, track) : [];
    const exList = $("#plan-exercise-list");
    $("#plan-exercises").hidden = !exs.length;
    exList.innerHTML = exs
      .map((ex) => {
        // An exercise from the other track says which one it is.
        const other = ex.track !== track ? tt(ex.track === "vocal" ? "badge.vocal" : "badge.singing") : "";
        return openRowHtml(ex, [other, tt("plan.exMeta", { min: ex.durationMin })]);
      })
      .join("");
    $$("[data-open-ex]", exList).forEach((btn) => {
      btn.addEventListener("click", () => openPlanExercise(btn.dataset.openEx));
    });

    // Days are counted from practice, not logged by hand.
    const days = $("#plan-days");
    days.hidden = idle;
    days.textContent = idle ? "" : tt(weekOver ? "plan.daysPast" : "plan.days", { n: planWeekDays(plan) });
    // Once the week is under way its exercises are the next step, not this button.
    $("#plan-start-row").hidden = !idle;

    renderPlanReview(plan);
  }

  /**
   * Focus chips: the current track's first, the rest behind "Ver otros N".
   * The picked chip says so with a check mark and aria-pressed, not colour.
   */
  function renderPlanChips(plan, track) {
    const first = (window.VT_WEEK_ELEMENTS_FIRST?.[track] || []).filter((el) => VT_WEEK_ELEMENTS.includes(el));
    const rest = VT_WEEK_ELEMENTS.filter((el) => !first.includes(el));
    const box = $("#element-chips");
    box.innerHTML = "";
    [...first, ...rest].forEach((el) => {
      const on = plan.element === el;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip" + (on ? " selected" : "");
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.textContent = weekElementLabel(el);
      b.hidden = !planShowAllElements && !on && !first.includes(el);
      b.addEventListener("click", () => pickPlanElement(el));
      box.appendChild(b);
    });
    const more = $("#plan-focus-more");
    const extra = rest.filter((el) => el !== plan.element).length;
    more.hidden = !extra;
    more.setAttribute("aria-expanded", planShowAllElements ? "true" : "false");
    more.textContent = planShowAllElements ? tt("plan.less") : tt("plan.more", { n: extra });
  }

  function pickPlanElement(el) {
    const p = VTStorage.getWeekPlan();
    if (p.status !== "idle" && p.element && el !== p.element) {
      // A week under way trains one thing and is reviewed seven days on. A tap
      // used to switch it silently, and "Mejoró" then filed the review under a
      // focus never trained. Another focus starts the week again, asked first.
      if (!confirm(tt("plan.changeConfirm", { element: weekElementLabel(el) }))) return;
      p.element = el;
      p.startedAt = null;
      p.checkIns = [];
      beginPlanWeek(p);
    } else {
      p.element = el;
      VTStorage.setWeekPlan(p);
    }
    renderPlan();
    // The chips were rebuilt: keep keyboard focus on the one just picked.
    $("#element-chips .chip.selected")?.focus();
  }

  function togglePlanElements() {
    planShowAllElements = !planShowAllElements;
    renderPlanChips(VTStorage.getWeekPlan(), pageTrack());
  }

  /**
   * The review opens seven days after the week starts; until then the card
   * says when, instead of showing a form that cannot be used yet.
   */
  function renderPlanReview(plan) {
    const D = window.VTDays;
    const start = planStartDay(plan);
    const opensOn = start && D?.addDays ? D.addDays(start, 7) : null;
    const open =
      plan.status === "review" || (plan.status === "active" && (!opensOn || (D?.dayKey?.() || "") >= opensOn));
    const when = $("#plan-review-when");
    when.hidden = open;
    when.textContent = open
      ? ""
      : opensOn
        ? tt("plan.reviewOpensOn", {
            date: D.parseDay(opensOn).toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" })
          })
        : tt("plan.reviewWaiting");
    $("#plan-review-body").hidden = !open;

    const improved = plan.completedElements || [];
    $("#plan-completed-wrap").hidden = !improved.length;
    $("#plan-completed-elements").innerHTML = improved
      .map((e) => `<span class="pill pill-word">${escapeHtml(weekElementLabel(e))}</span>`)
      .join(" ");

    const reviews = (plan.reviews || []).slice(0, 12);
    $("#plan-reviews-card").hidden = !reviews.length;
    $("#plan-reviews").innerHTML = reviews.map(planReviewRow).join("");
  }

  /**
   * Twelve-week rail: a progress strip (done, this week, still to come), drawn
   * so it does not read as twelve buttons and never wraps a lone week.
   */
  function renderPlanWeekRail(plan) {
    const rail = $("#plan-week-rail");
    if (!rail) return;
    const current = Number(plan.weekNumber) || 1;
    const done = (plan.reviews || []).length;
    rail.innerHTML = "";
    for (let w = 1; w <= 12; w += 1) {
      const li = document.createElement("li");
      const stateCls = w < current || w <= done ? "done" : w === current ? "current" : "todo";
      li.className = `plan-week-dot ${stateCls}`;
      li.textContent = String(w);
      rail.appendChild(li);
    }
  }

  /** Start the plan's week (status and start date); the element is already picked. */
  function beginPlanWeek(plan) {
    plan.status = "active";
    plan.startedAt = plan.startedAt || new Date().toISOString();
    VTStorage.setWeekPlan(plan);
    toast(tt("toast.weekStarted", { n: String(plan.weekNumber), element: weekElementLabel(plan.element) }));
  }

  function startWeekPlan() {
    const plan = VTStorage.getWeekPlan();
    if (!plan.element) {
      toast(tt("toast.pickElement"));
      // Straight to the choice the button is waiting on.
      $("#element-chips .chip:not([hidden])")?.focus();
      return;
    }
    beginPlanWeek(plan);
    renderPlan();
    // The start button is gone now; the week's first exercise is the next step.
    $("#plan-exercise-list [data-open-ex]")?.focus();
  }

  /** Opening one of the week's exercises starts the week if it has not started. */
  function openPlanExercise(id) {
    const plan = VTStorage.getWeekPlan();
    if (plan.status === "idle" && plan.element) beginPlanWeek(plan);
    openExercise(id);
  }

  function submitWeekReview(improved) {
    const plan = VTStorage.getWeekPlan();
    if (!plan.element) {
      toast(tt("toast.pickElement"));
      return;
    }
    // Reviewing a week that never started would advance weekNumber for nothing
    if (plan.status === "idle") {
      toast(tt("toast.startWeekFirst"));
      return;
    }
    const notes = $("#plan-review-notes")?.value || "";
    const review = {
      week: plan.weekNumber,
      element: plan.element,
      verdict: improved ? "improved" : "continue",
      notes,
      at: new Date().toISOString(),
      // Days practised that week: hand-logged check-ins before, the ledger now.
      checkInCount: Math.max((plan.checkIns || []).length, planWeekDays(plan))
    };
    plan.reviews = plan.reviews || [];
    plan.reviews.unshift(review);
    VTStorage.saveReview(review);

    if (improved) {
      plan.completedElements = plan.completedElements || [];
      if (!plan.completedElements.includes(plan.element)) {
        plan.completedElements.push(plan.element);
      }
      plan.weekNumber += 1;
      plan.element = null;
      plan.status = "idle";
      plan.checkIns = [];
      plan.startedAt = null;
      toast(tt("toast.elementImproved"));
    } else {
      plan.weekNumber += 1;
      plan.status = "active";
      plan.checkIns = [];
      plan.startedAt = new Date().toISOString();
      toast(tt("toast.elementContinue"));
    }
    VTStorage.setWeekPlan(plan);
    if ($("#plan-review-notes")) $("#plan-review-notes").value = "";
    renderPlan();
  }

  /* —— Structured session —— */
  /**
   * @param {string} [path] basic | advanced | full | daily | basics | set
   * @param {{ order?: string[], sec?: Object<string, number>, tier?: string, label?: string, set?: string, toast?: string }} [routine]
   *   a prepared sequence (today's basics, a goal set) instead of a catalog
   *   route; `toast` replaces the basics' start line
   */
  function startStructured(path, routine) {
    const p = path || $("#session-path")?.value || "basic";
    const session = VTSession.start(state.tab, p, routine);
    updateSessionBanner();
    const id = VTSession.currentExerciseId();
    if (id) openExercise(id, true);
    if (routine?.order) {
      toast(routine.toast || tt("loop.startToast", { tier: routine.label || "", n: String(session.order.length) }));
      return session;
    }
    toast(
      tt("toast.structuredStart", {
        track: tt(state.tab === "vocal" ? "track.vocalShort" : "track.singingShort"),
        path: pathName(["advanced", "full", "daily"].includes(p) ? p : "basic"),
        n: String(session.order.length)
      })
    );
    return session;
  }

  function resumeStructured() {
    const s = VTSession.resume();
    updateSessionBanner();
    if (!s) return;
    if (s.status === "completed") {
      toast(tt("toast.sessionAlreadyDone"));
      return;
    }
    const id = VTSession.currentExerciseId();
    if (id) openExercise(id, true);
    else toast(tt("toast.noCurrentEx"));
  }

  function pauseStructured() {
    VTSession.pause();
    stopPractice(true);
    hideStepDone();
    pauseTimer();
    VTPiano.stopAll();
    updateSessionBanner();
    toast(tt("toast.sessionPaused"));
  }

  /**
   * Finish the current guided step and open the next one.
   *
   * Practice is kept automatically now (recordPracticeIfDue), so there is no
   * save-or-discard question between steps: rating stays available through
   * Save before Next, and a 17-step class no longer costs three presses a step.
   * The last step stops everything — it used to leave the mic, the piano loop
   * and the timer running on the home page.
   */
  function advanceStructured(source) {
    if (!state.structured || !state.exercise) return;
    // Pain or hoarseness was reported on this step: no way on opens the next exercise (onClassRest)
    if (state.restStop) return showRestStop();
    const s = VTSession.get();
    if (!s) return;
    recordPracticeIfDue(source === "skip" ? "guided_skip" : "guided_next");
    stopPractice(true);
    VTPiano.stopAll();
    stopTimer(false);
    stopHold();
    stopPitchViz();
    state.recorder.clear();
    // Advance only past the step that is actually open: Save followed by Next
    // must move one step, not two.
    if (VTSession.currentExerciseId() === state.exercise.id) VTSession.markCurrentComplete();
    updateSessionBanner();
    const nid = VTSession.currentExerciseId();
    if (nid) {
      forceOpenExercise(nid, true);
      return;
    }
    resetSessionPractice();
    const done = VTSession.get();
    setView("home");
    renderExerciseList();
    // A goal set ends on its own card; basics and the class on the loop's.
    if (window.VTSets?.onComplete(done)) return;
    if (window.VTLoop?.onRoutineComplete?.(done)) return;
    toast(tt("toast.structuredDone"));
  }

  /** @param {string} [toastKey] what the toast says (a rest stop says to rest, not only that the routine was left) */
  function endStructured(toastKey) {
    // Keep what was practised on this step, then kill live audio/mic —
    // previously left piano/mic running on home
    recordPracticeIfDue("guided_end");
    stopPractice(true);
    VTPiano.stopAll();
    stopTimer(false);
    stopHold();
    stopPitchViz();
    state.recorder.clear();
    resetSessionPractice();
    VTSession.clear();
    updateSessionBanner();
    setView("home");
    renderExerciseList();
    toast(tt(toastKey || "toast.sessionCleared"));
  }

  /* —— Bindings —— */
  /** Tabs, catalog chips, top nav and the guided-session banner. */
  function bindNavigation() {
    $$(".tab").forEach((t) => t.addEventListener("click", () => setTab(t.dataset.tab)));

    $$(".tier-chip").forEach((c) => {
      c.addEventListener("click", () => {
        state.tierFilter = c.dataset.tier;
        renderExerciseList();
      });
    });

    $("#today-basics")?.addEventListener("click", (e) => {
      const b = e.target.closest?.("button");
      if (!b) return;
      if (b.dataset.id) {
        openExercise(b.dataset.id, false);
        return;
      }
      todayExpanded = !todayExpanded;
      renderTodayBasics();
      $("#today-basics .today-basics-more")?.focus();
    });

    $("#btn-structured").addEventListener("click", () => startStructured());
    $("#btn-history").addEventListener("click", () => {
      if (state.view === "exercise") leaveExercise({ type: "history" });
      else renderHistory();
    });
    $("#btn-plan").addEventListener("click", () => {
      if (state.view === "exercise") leaveExercise({ type: "plan" });
      else renderPlan();
    });
    // Practicar from anywhere is the top of Practicar; the exercise's own
    // "← Ejercicios" is the way back to your place in the catalog.
    $("#btn-nav-home")?.addEventListener("click", () => {
      if (state.view === "exercise") leaveExercise({ type: "home" });
      else if (state.view !== "home") setView("home");
      else window.scrollTo({ top: 0, behavior: scrollBehavior() });
    });
    $("#btn-session-pause").addEventListener("click", pauseStructured);
    $("#btn-session-resume").addEventListener("click", resumeStructured);
    $("#btn-session-end").addEventListener("click", askEndStructured);
    $("#btn-session-end-yes")?.addEventListener("click", () => {
      endAsking = null;
      endStructured();
    });
    $("#btn-session-end-no")?.addEventListener("click", cancelEndAsk);
    $("#session-banner")?.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && endAsking != null) {
        e.stopPropagation();
        cancelEndAsk();
      }
    });

    $("#btn-back-home").addEventListener("click", () => {
      leaveExerciseBack();
    });
  }

  /** Start, Stop, Continue and the jump to the exercise list. */
  function bindPracticeButtons() {
    $("#btn-practice-start")?.addEventListener("click", (e) => onStartStopPress(e, startPractice));
    $("#btn-practice-stop")?.addEventListener("click", (e) => onStartStopPress(e, () => stopPractice(false)));
    $("#btn-continue")?.addEventListener("click", continuePractice);
    // The list is the one way in "Otras formas" did not offer: jump to it and
    // put focus on its heading, so a keyboard or screen reader lands there too.
    $("#btn-pick-exercise")?.addEventListener("click", () => {
      $("#catalog-panel")?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
      $("#catalog-heading")?.focus({ preventScroll: true });
    });
  }

  function bindMicSensitivity() {
    // Mic sensitivity (1–10) — persists + applies live while practicing
    // Level 10 ≈ 3× more sensitive than legacy max (soft SH/air)
    const micRange = $("#mic-sensitivity");
    const micVal = $("#mic-sens-val");
    const applyMicSens = (raw) => {
      const n = state.practice.setSensitivity?.(raw) ?? Number(raw);
      // More gain than a passed check had room for: the piano may now be loud enough to be named
      bleedGuard()?.gainChanged(state.practice.gainFor?.(n));
      if (micVal) micVal.textContent = String(n);
      if (micRange) {
        micRange.value = String(n);
        micRange.setAttribute("aria-valuenow", String(n));
        micRange.title = tt("mic.sensHint");
      }
      try {
        localStorage.setItem("vt_mic_sens", String(n));
      } catch {
        /* ignore */
      }
    };
    if (micRange) {
      let saved = 7;
      try {
        saved = Number(localStorage.getItem("vt_mic_sens")) || window.VT_DEFAULT_MIC_SENS || 7;
      } catch {
        saved = window.VT_DEFAULT_MIC_SENS || 7;
      }
      applyMicSens(saved);
      micRange.addEventListener("input", () => applyMicSens(micRange.value));
    }
  }

  function bindManualSpace() {
    // Hold Space to supplement sound autodetection (non-highway exercises only)
    const isTypingTarget = (el) => {
      if (!el || !el.tagName) return false;
      const tag = el.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return true;
      if (el.isContentEditable) return true;
      return false;
    };
    const manualSoundAllowed = () => {
      if (!state.practiceLive || !state.practice?.running) return false;
      const profile = state.exercise ? getProfile(state.exercise) : null;
      if (!profile) return false;
      if (profile.allowManualSound === false) return false;
      // Air a11y modes (SH ladder, breath S→A) need Space even when pitch canvas is on
      // for the voiced /A/ phase. Blocking all showPitch broke s8 breath support Space.
      const mode = profile.mode || "";
      if (
        profile.manualSoundKind === "air" ||
        mode === "shAirLadder" ||
        mode === "breathS"
      ) {
        return true;
      }
      // Pure pitch-highway games: no Space-as-sound (would fake pitch locks)
      if (profile.showPitch) return false;
      return true;
    };
    const manualKindForProfile = (profile) => {
      if (profile?.manualSoundKind === "air" || profile?.manualSoundKind === "voice") {
        return profile.manualSoundKind;
      }
      const mode = profile?.mode || "";
      // Unvoiced air modes (SH ladder, similar)
      if (mode === "shAirLadder" || mode === "breathS") return "air";
      return "voice";
    };
    const updateManualHintVisibility = () => {
      const chip = $("#mic-sens-hud");
      const range = $("#mic-sensitivity");
      const mh = $("#mic-manual-hint");
      if (mh) mh.hidden = true; // layout never shows multi-line hint
      const ok = manualSoundAllowed();
      if (range) {
        range.title = ok
          ? tt("mic.manualHint") + " · " + tt("mic.sensHint")
          : tt("mic.sensHint");
      }
      if (chip && !ok) chip.classList.remove("is-manual");
    };
    /**
     * Space hold state + a11y grace (engine keeps inject ~550ms after keyup;
     * re-press within grace continues the same count — Filter Keys / tremor).
     */
    const setManualFromKey = (down, opts) => {
      const chip = $("#mic-sens-hud");
      if (!manualSoundAllowed()) {
        state.practice?.setManualSound?.(false, null, { forceClear: true });
        state._spaceDown = false;
        chip?.classList.remove("is-manual", "is-manual-grace");
        return;
      }
      const profile = getProfile(state.exercise);
      const kind = manualKindForProfile(profile);
      if (down) {
        state._spaceDown = true;
        // refresh timestamp even on key-repeat (OS key repeat = still held)
        state.practice?.setManualSound?.(true, kind);
      } else if (opts && opts.forceClear) {
        state._spaceDown = false;
        state.practice?.setManualSound?.(false, kind, { forceClear: true });
      } else {
        // keyup → grace (do not forceClear)
        state._spaceDown = false;
        state.practice?.setManualSound?.(false, kind);
      }
      const st = state.practice?.getManualSound?.() || {};
      if (chip) {
        chip.classList.toggle("is-manual", !!st.active && !st.grace);
        chip.classList.toggle("is-manual-grace", !!st.grace);
      }
      const range = $("#mic-sensitivity");
      if (range) {
        range.title = st.active
          ? st.grace
            ? tt("mic.manualActive") + "…"
            : tt("mic.manualActive")
          : tt("mic.manualHint") + " · " + tt("mic.sensHint");
      }
    };
    /**
     * Capture-phase Space: while practice is live, block browser default
     * (Space activates focused <button> = Start/Stop) and drive manual assist.
     * See MDN/a11y: Space on button fires click — must preventDefault early.
     */
    const isSpaceKey = (e) => e.code === "Space" || e.key === " ";
    document.addEventListener(
      "keydown",
      (e) => {
        if (!isSpaceKey(e)) return;
        if (isTypingTarget(e.target)) return;
        // Live practice: always claim Space (assist + don't toggle Stop/Start)
        if (state.practiceLive || manualSoundAllowed()) {
          e.preventDefault();
          e.stopPropagation();
          if (!manualSoundAllowed()) return;
          setManualFromKey(true);
          return;
        }
        // Not live: if focus is Start, let click happen (user starting with Space is OK)
      },
      true
    );
    document.addEventListener(
      "keyup",
      (e) => {
        if (!isSpaceKey(e)) return;
        if (isTypingTarget(e.target)) return;
        if (state.practiceLive || state._spaceDown || manualSoundAllowed()) {
          e.preventDefault();
          e.stopPropagation();
          setManualFromKey(false);
        }
      },
      true
    );
    window.addEventListener("blur", () => setManualFromKey(false, { forceClear: true }));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) setManualFromKey(false, { forceClear: true });
    });
    // Expose for practice start/stop
    state._updateManualHintVisibility = updateManualHintVisibility;
  }

  /** The exercise guide card and the stage's link into it. */
  function bindGuideToggles() {
    $("#btn-stage-guide-more")?.addEventListener("click", () => {
      const btn = $("#btn-toggle-guide");
      if (!btn) return;
      if (!state.guideOpen) btn.click();
      document.querySelector(".guide-card")?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
    });
    $("#btn-toggle-guide")?.addEventListener("click", () => {
      state.guideOpen = !state.guideOpen;
      const card = document.querySelector(".guide-card");
      card?.classList.toggle("collapsed", !state.guideOpen);
      const btn = $("#btn-toggle-guide");
      if (btn) {
        btn.textContent = state.guideOpen ? tt("ex.hideGuide") : tt("ex.showGuide");
        btn.setAttribute("aria-label", tt(state.guideOpen ? "ex.hideGuideAria" : "ex.showGuideAria"));
        btn.setAttribute("aria-expanded", String(state.guideOpen));
      }
    });
  }

  /**
   * Open or close the piano panel under the stage. Opened from its button, the
   * panel is scrolled into view once it has opened; `reveal: false` opens it
   * where it is, for a panel put back rather than asked for (a language switch
   * rebuilding the screen, renderExerciseInPlace), whose page stays put.
   */
  function togglePianoPanel({ reveal = true } = {}) {
    state.pianoOpen = !state.pianoOpen;
    const block = $("#piano-block");
    const mini = $("#piano-mini-opts");
    if (block) {
      if (state.pianoOpen) {
        block.hidden = false;
        // next frame so max-height transition can run
        requestAnimationFrame(() => block.classList.add("is-open"));
        // Opened, size the stage beside the panel and bring the panel into
        // view below whatever stays stuck over it (only when user asked).
        afterPanelOpens(block, () => {
          if (!state.pianoOpen) return;
          block.classList.add("is-settled");
          fitHighwayToViewport();
          if (!reveal) return;
          revealBelowStickyRows(block, scrollBehavior());
        });
      } else {
        // Back under the cap first, so closing animates from a height.
        block.classList.remove("is-settled");
        void block.offsetHeight;
        block.classList.remove("is-open");
        setTimeout(() => {
          if (state.pianoOpen) return;
          block.hidden = true;
          fitHighwayToViewport();
        }, 220);
      }
    }
    // Expand secondary BR opts when piano panel open (progressive disclosure)
    if (mini) {
      mini.classList.toggle("piano-opts-expanded", !!state.pianoOpen);
      mini.classList.toggle("piano-opts-compact", !state.pianoOpen);
    }
    const btn = $("#btn-toggle-piano");
    if (btn) {
      setPianoToggleLabel(btn, !!state.pianoOpen);
      btn.title = state.pianoOpen ? tt("piano.hidePanel") : tt("piano.showPanel");
      btn.setAttribute("aria-label", btn.title);
      btn.setAttribute("aria-expanded", String(!!state.pianoOpen));
    }
  }

  function bindPianoPanel() {
    $("#piano-block")?.addEventListener("focusin", (e) => revealBelowStickyRows(e.target));
    // Not the bare function: the click event would arrive as its options
    $("#btn-toggle-piano")?.addEventListener("click", () => togglePianoPanel());
  }

  /** Metrics form, timer and recorder. */
  function bindTakeTools() {
    // Enter in a field must not submit (and reload) the page. This was an
    // inline onsubmit, which the Content Security Policy does not run.
    $("#metrics-form")?.addEventListener("submit", (e) => e.preventDefault());
    bindRateJump();
    $("#btn-toggle-metrics")?.addEventListener("click", () => {
      openMetricsPanel(!state.metricsOpen);
    });

    $("#btn-timer-start")?.addEventListener("click", startTimer);
    $("#btn-timer-pause")?.addEventListener("click", pauseTimer);
    $("#btn-timer-reset")?.addEventListener("click", resetTimer);

    $("#btn-rec-start")?.addEventListener("click", startRecording);
    $("#btn-rec-stop")?.addEventListener("click", stopRecording);
  }

  /** Progressions, play modes, sustain, auto piano and the vocal-range octave. */
  function bindPianoOptions() {
    $("#btn-play-prog")?.addEventListener("click", () => playSelectedProgression(false));
    $("#btn-loop-prog")?.addEventListener("click", () => playSelectedProgression(true));
    $("#sel-progression")?.addEventListener("change", (e) => {
      selectProgression(e.target.value);
    });
    $("#sel-play-mode")?.addEventListener("change", (e) => {
      setPlayMode(e.target.value);
    });
    $("#chk-one-note")?.addEventListener("change", () => {
      // Mutual exclusivity with arpeggio when enabling 1-nota
      if ($("#chk-one-note")?.checked && $("#chk-arpeggio")) {
        $("#chk-arpeggio").checked = false;
      }
      syncPlayModeSelect();
      syncSustainSecLabel();
      applyPianoOptionsHot(currentPlayMode());
    });
    $("#chk-arpeggio")?.addEventListener("change", () => {
      if ($("#chk-arpeggio")?.checked && $("#chk-one-note")) {
        $("#chk-one-note").checked = false;
      }
      syncPlayModeSelect();
      applyPianoOptionsHot(currentPlayMode());
    });
    $("#chk-sustain")?.addEventListener("change", () => applyPianoOptionsHot("sustain"));
    $("#sustain-sec")?.addEventListener("change", () => applyPianoOptionsHot($("#sustain-sec")?.value + "s"));
    $("#chk-auto-piano")?.addEventListener("change", () => {
      if ($("#chk-auto-piano")?.checked) applyPianoOptionsHot("auto");
      else if (state.practiceLive) {
        VTPiano.stopAll();
        toast(tt("piano.stop"));
      }
    });
    syncSustainSecLabel();
    syncPlayModeSelect();
    $("#btn-stop-piano")?.addEventListener("click", () => {
      VTPiano.stopAll();
      setChordNow("—");
      toast(tt("toast.pianoStopped"));
    });
    // Vocal range octave controls (− / + / Auto)
    $("#btn-oct-down")?.addEventListener("click", () => nudgeOctave(-1));
    $("#btn-oct-up")?.addEventListener("click", () => nudgeOctave(1));
    $("#chk-range-auto")?.addEventListener("change", (e) => {
      setRangeAuto(!!e.target.checked);
    });
  }

  /**
   * The reference button's note. While a mode that owns its targets runs, the
   * reference is the note it is waiting for, not the exercise's generic
   * refPitch, and the target stays the mode's. Kept short like the mode's own
   * cue (see soundPlan): a long note at the right pitch would be heard by the
   * mic as the singer.
   */
  function refCue() {
    const owns = state.practiceLive && !!state.exercise && getProfile(state.exercise).ownsTarget;
    const owned = owns ? state.modeInstance?.state?.wantName : null;
    const note = effectiveNoteName(owned || state.exercise?.audio?.refPitch || "A2");
    const sustain = $("#chk-sustain")?.checked;
    const full = sustain ? Number($("#sustain-sec")?.value || 4) : 2.5;
    return { owns, note, sec: owned ? Math.min(full, 1.5) : full };
  }

  /** Reference pitch, inhale ticks and the legacy start/stop stubs. */
  function bindReferenceCues() {
    $("#btn-ref-pitch")?.addEventListener("click", async () => {
      const { owns, note, sec } = refCue();
      const f = await VTPiano.playRefPitch(note, sec, true);
      if (!f) return; // a Stop while a held session resumed: nothing sounded, so nothing to announce
      if (!owns) {
        state.practice.setTargetFreq(f);
        if (state.pitchViz) state.pitchViz.setTargetFreq(f);
      }
      toast(tt("toast.refPitch", { note, sec: String(sec) }));
    });
    $("#btn-inhale-ticks")?.addEventListener("click", async () => {
      if (await VTPiano.playInhaleTicks(3)) toast(tt("toast.inhaleTicks"));
    });
    // Legacy stub buttons (if present in DOM) — only unified practice path
    $("#btn-pitch-start")?.addEventListener("click", startPractice);
    $("#btn-pitch-stop")?.addEventListener("click", () => stopPractice(false));
    $("#btn-hold-start")?.addEventListener("click", startPractice);
    $("#btn-hold-stop")?.addEventListener("click", () => stopPractice(false));
  }

  /** Save, one-tap rating and the guided step's done card. */
  function bindRating() {
    $("#btn-complete").addEventListener("click", () => completeExercise());
    $$(".rate-btn").forEach((b) => b.addEventListener("click", () => rateFeel(b.dataset.feel)));
    $("#btn-rate-skip")?.addEventListener("click", leaveUnrated);
    $("#btn-next-structured").addEventListener("click", () => advanceStructured("next"));
    $("#btn-step-done-next")?.addEventListener("click", () => {
      stepDoneChoice("next");
      advanceStructured("next");
    });
    $("#btn-step-done-more")?.addEventListener("click", () => {
      stepDoneChoice("more");
      hideStepDone();
      // Kept for the take it asks for, past a rating given before that take goes live (startNewTakeAfterSave)
      state.sessionPractice.askedSec = STEP_MORE_SEC;
      state.timer.remaining = STEP_MORE_SEC;
      $("#timer-display").textContent = formatTime(STEP_MORE_SEC);
      startPractice();
    });
    $("#btn-step-done-rate")?.addEventListener("click", () => {
      stepDoneChoice("rate");
      hideStepDone();
      openMetricsPanel(true, { focus: true, cardFirst: true });
    });
    $("#step-done")?.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      stepDoneChoice("close");
      hideStepDone(true);
    });
  }

  /** The week plan view. */
  function bindPlanButtons() {
    $("#btn-open-plan").addEventListener("click", renderPlan);
    $("#btn-plan-start").addEventListener("click", startWeekPlan);
    $("#plan-focus-more").addEventListener("click", togglePlanElements);
    $("#btn-plan-improved").addEventListener("click", () => submitWeekReview(true));
    $("#btn-plan-continue").addEventListener("click", () => submitWeekReview(false));
  }

  function bindPageLifecycle() {
    // Warn on tab close if meaningful unsaved practice
    window.addEventListener("beforeunload", (e) => {
      if (shouldPromptOnLeave()) {
        e.preventDefault();
        e.returnValue = "";
      }
    });
    // A phone that locks, or a tab that closes, keeps what was practised.
    // localStorage writes are synchronous, so this lands before the page goes.
    // The account copy would otherwise wait on an 8 s timer that dies with the
    // page, so whatever is waiting (this take, or a save a moment ago) is sent
    // now. After the record, so the take is part of it.
    window.addEventListener("pagehide", () => {
      if (state.view === "exercise") recordPracticeIfDue("pagehide");
      window.VTSync?.flush?.({ unloading: true });
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "hidden") {
        resumePracticeClock();
        return;
      }
      if (state.view === "exercise") recordPracticeIfDue("hidden");
      pausePracticeClock();
      window.VTSync?.flush?.();
    });
  }

  /**
   * Hidden in the middle of a take. Time nobody could hear is not practice:
   * the engine already counts none of it, but the take's clock ran on, so
   * half an hour in another app read "31:00 de 5:00 ✓" and went on the day
   * (QA-77). The step's timer keeps running, so the microphone still closes
   * when the step ends; only the credit stops.
   */
  function pausePracticeClock() {
    const sp = state.sessionPractice;
    if (sp.liveSince == null) return;
    flushPracticeClock();
    sp.hiddenSince = performance.now();
  }

  /** Shown again: a take still live runs its clock from now, not from when the page was hidden. */
  function resumePracticeClock() {
    const sp = state.sessionPractice;
    if (sp.hiddenSince != null) {
      sp.hiddenMs = (sp.hiddenMs || 0) + performance.now() - sp.hiddenSince;
      sp.hiddenSince = null;
    }
    if (state.practiceLive && sp.liveSince == null) sp.liveSince = performance.now();
  }

  function bind() {
    bindNavigation();
    bindPracticeButtons();
    bindMicSensitivity();
    bindNoiseGuard();
    bindManualSpace();
    bindGuideToggles();
    bindPianoPanel();
    bindTakeTools();
    bindTakePlayerGuard();
    bindPianoOptions();
    bindReferenceCues();
    bindRating();
    bindPlanButtons();
    bindPageLifecycle();
  }

  // ── Billing / pricing overlay (Stripe + Mercado Pago) ──
  let pricingRail = null;

  function isEsLang() {
    return (
      (window.VTI18n && VTI18n.lang === "es") ||
      (document.documentElement.lang || "").startsWith("es")
    );
  }

  /**
   * Pre-launch: checkout cannot take money yet and no QA unlock stands in for
   * it. The pricing dialog then offers nothing that only answers with a toast:
   * the plan buttons say "not available yet" and the trial leads instead.
   */
  function isCheckoutPrelaunch() {
    const B = window.VTBilling;
    try {
      const h = B?.getBillingHealth?.();
      return !!h && !h.ok && !B.cfg?.()?.demoUnlockEnabled;
    } catch {
      return false;
    }
  }

  /**
   * One reading of what this person holds, for the whole header.
   *
   * The chrome used to read `VTBilling` alone, which knows a licence is valid
   * but not what bought it. So an account trial arrived wearing the paid
   * colour, a gifted month was indistinguishable from a subscription, and the
   * header could say Pro while the account panel on the same screen said
   * "Plan gratis". The account layer knows the difference, so it answers first
   * whenever somebody is signed in; `VTBilling` answers for the browser-local
   * trial and for a licence held without an account. One object, so the two
   * surfaces cannot disagree.
   *
   * "lapsed" is a subscription still open while Pro is off: a renewal being
   * retried after the paid period, a refunded period, or a pause. It is not
   * "free": that person already has a subscription, so nothing here offers
   * them a second one or a free trial, and every surface says "on hold"
   * (Google Play's word for exactly this state, "account hold").
   *
   * @returns {{kind: "free"|"trialLocal"|"trialAccount"|"gift"|"paid"|"canceled"|"lapsed",
   *            days: number|null, until: string, pastDue?: boolean, rail?: string}} What to
   *            show, and days left where that is known. `pastDue`: a "paid" access whose
   *            last payment did not go through. `rail`: where a lapsed subscription is open.
   */
  function headerPlanState() {
    const ent = window.VTBilling?.getEntitlement?.() || { pro: false, status: "free" };
    const acct = window.VTAccount?.getState?.() || null;
    const held = acct && acct.signedIn ? heldAccountPlan(ent, acct) : null;
    if (held) return accountPlanState(held);
    const lapsed = ent.pro ? null : openRailAside(ent);
    return lapsed ? { kind: "lapsed", days: null, until: "", rail: lapsed } : browserPlanState(ent);
  }

  /**
   * Whole days from now until `when`, unix seconds (the account layer) or an
   * ISO string (VTBilling), because the two halves of the header's answer are
   * stored differently. Null when unknown or already past.
   */
  function planDaysLeft(when) {
    const t = typeof when === "number" && Number.isFinite(when) ? when * 1000 : Date.parse(when || "");
    if (!Number.isFinite(t)) return null;
    const d = Math.ceil((t - Date.now()) / 86400000);
    return d >= 0 ? d : null;
  }

  /**
   * What a signed-in person holds, or null. The worker's reading counts only
   * while the signed license backs it (`acct.pro`): its JSON alone is not proof
   * (QA-25). Reload a signed-in browser and `entitlement` only arrives when the
   * worker answers, never if the browser is offline; the license token survives
   * that gap but cannot say which kind of access it is (the trial grant issues
   * plan "pro_monthly" exactly like a payment), so without the remembered kind a
   * free trial reads as a paid subscription on every load. The remembered kind
   * is used only while the license still verifies, so a revoked gift does not
   * keep its label.
   */
  function heldAccountPlan(ent, acct) {
    if (acct.pro && acct.entitlement && acct.entitlement.pro) return acct.entitlement;
    return ent.pro && acct.lastPlan && acct.lastPlan.pro ? acct.lastPlan : null;
  }

  /** The account layer's reading of what is held; `periodEnd` is unix seconds, which accountDate() reads. */
  function accountPlanState(held) {
    const until = accountDate(held.periodEnd);
    if (held.status === "canceled") return { kind: "canceled", days: planDaysLeft(held.periodEnd), until };
    if (held.source === "trial") return { kind: "trialAccount", days: planDaysLeft(held.periodEnd), until };
    if (held.source === "gift" || held.source === "comp") return { kind: "gift", days: planDaysLeft(held.periodEnd), until };
    // A payment that failed still holds Pro until the period it paid for
    // ends, and is the same "paid" access, but it is not "renewing": the
    // label says so (planLabel), and promises nothing about what comes next.
    return { kind: "paid", days: null, until, pastDue: held.status === "past_due" };
  }

  /** Signed out, or signed in with nothing: the browser's own view. Its dates are ISO strings rather than unix seconds. */
  function browserPlanState(ent) {
    const t = Date.parse(ent.expiresAt || "");
    const until = Number.isFinite(t) ? accountDate(t / 1000) : "";
    if (ent.status === "trial") return { kind: "trialLocal", days: planDaysLeft(ent.expiresAt), until };
    if (ent.pro) return { kind: "paid", days: null, until, pastDue: ent.licenseStatus === "past_due" };
    return { kind: "free", days: null, until: "" };
  }

  /**
   * Whether this person has already spent their one free trial. Read from the
   * account when accounts are on, because that is where the worker records it
   * and it has to hold across browsers; from this browser's own trial mark
   * otherwise. Shared by the Pro dialog's two lines so they cannot disagree.
   * @returns {boolean} True when the free trial is gone.
   */
  function trialSpent() {
    const B = window.VTBilling;
    const acct = window.VTAccount?.getState?.() || null;
    if (accountSignIn().offered) {
      return !!(acct && acct.signedIn && acct.account && acct.account.trialUsed);
    }
    return !!B?.trialStartedAt?.();
  }

  /**
   * What the header's one Pro element says for a plan state, and how it looks.
   * Shared by the header button and anything that must say the same thing.
   * @param {{kind: string, days: number|null, pastDue?: boolean}} plan From headerPlanState().
   * @returns {{text: string, title: string, cls: string}}
   */
  function planLabel(plan) {
    const days = (n) => tt(n === 1 ? "nav.day" : "nav.days", { n: String(n) });
    switch (plan.kind) {
      case "trialAccount":
      case "trialLocal":
        return {
          text: plan.days === null ? tt("nav.planTrial") : tt("nav.planTrialDays", { d: days(plan.days) }),
          title: tt("nav.subscriptionTitle"),
          cls: "plan-trial"
        };
      case "gift":
        return {
          text: plan.days === null ? tt("nav.planGift") : tt("nav.planGiftDays", { d: days(plan.days) }),
          title: tt("nav.subscriptionTitle"),
          cls: "plan-gift"
        };
      case "canceled":
        // When it ends is the whole news here, so it is said, not left to
        // the panel.
        return {
          text: plan.days === null ? tt("nav.planEnding") : tt("nav.planEndingDays", { d: days(plan.days) }),
          title: tt("nav.subscriptionTitle"),
          cls: "plan-ending"
        };
      case "paid":
        if (plan.pastDue) {
          return { text: tt("nav.planPastDue"), title: tt("nav.subscriptionTitle"), cls: "plan-ending" };
        }
        return { text: tt("nav.planPaid"), title: tt("nav.subscriptionTitle"), cls: "plan-paid" };
      case "lapsed":
        // A subscription is open and Pro is off. Never the offer ("Probar
        // Pro"), which would sell a second subscription; a calm colour of its
        // own, because the cause may be a refund or a pause, not a failure.
        return { text: tt("nav.planLapsed"), title: tt("nav.subscriptionTitle"), cls: "plan-hold" };
      default:
        // The offer. "Probar" while a free trial is still on the table, "Ver"
        // once it has been spent, so the word never promises what is gone.
        return {
          text: trialSpent() ? tt("nav.proSee") : tt("nav.proTry"),
          title: tt("nav.proOffer"),
          cls: "btn-pro"
        };
    }
  }

  function updateBillingChrome() {
    const B = window.VTBilling;
    if (!B) return;
    const ent = B.getEntitlement();
    const cfg = B.cfg?.() || {};
    const prelaunch = isCheckoutPrelaunch();
    const btn = $("#btn-pricing");
    const plan = headerPlanState();
    if (btn) paintPlanButton(btn, plan);
    paintPlanSideButtons(B, ent, cfg, plan);
    paintRecheckButton(B, ent);
    // Free trial is opt-in. Once accounts exist the trial belongs to the
    // account, not the browser — one per person rather than one per cleared
    // localStorage — so the button leads to sign-in when nobody is signed in.
    const trialBtn = $("#btn-start-trial");
    if (trialBtn) paintPricingTrial(trialBtn, B, ent, cfg, prelaunch);
    paintPayNote(prelaunch, trialBtn);
    paintCancelNote(ent, B, cfg);
    paintManageBilling(B, ent, cfg);
    // Ads: Pro suppresses; free may refresh home slot
    try {
      window.VTAds?.refreshAllSafe?.();
    } catch {
      /* ignore */
    }
    const healthNote = paintHealthNote(B, !!(prelaunch && trialBtn && !trialBtn.hidden));
    paintPrelaunchStanding(ent, prelaunch, healthNote, trialBtn);
  }

  /** The header's one Pro element: the offer while nothing is held, the plan held once something is. */
  function paintPlanButton(btn, plan) {
    // One element about Pro, never two. It used to be a status pill beside a
    // button (on main, a "Pro" button beside a "PRO" badge; after that, a
    // "Prueba · 5 d" pill beside "Suscripción"): two things about one plan,
    // side by side, one pressable and one not, and on a phone the pair pushed
    // "Historial" off the row. Now the button is the plan. With nothing held
    // it is the offer, in words that say it is one; with something held its
    // label is what you hold, and pressing it opens that plan, which is also
    // where cancelling lives. Four kinds of access, four different words, so
    // colour is never the only thing that tells them apart.
    const label = planLabel(plan);
    // Inside an exercise on a phone the header row has room for "Pro" but
    // not "Probar Pro", so the verb sits in its own span that the stylesheet
    // drops there. Everywhere else the button reads, and is named, in full.
    const cut = plan.kind === "free" ? label.text.lastIndexOf("Pro") : -1;
    if (cut > 0) {
      const verb = document.createElement("span");
      verb.className = "pro-verb";
      verb.textContent = label.text.slice(0, cut);
      btn.replaceChildren(verb, label.text.slice(cut));
    } else {
      btn.textContent = label.text;
    }
    btn.title = label.title;
    // The accessible name is the visible label; the title says what opens.
    btn.removeAttribute("aria-label");
    btn.classList.remove("btn-pro", "btn-ghost", "plan-trial", "plan-gift", "plan-paid", "plan-ending", "plan-hold");
    btn.classList.add(label.cls);
    btn.dataset.plan = plan.kind;
  }

  /** The account panel's Pro link, the progress export and the demo unlock, for the plan held. */
  function paintPlanSideButtons(B, ent, cfg, plan) {
    const acctPricing = $("#btn-account-pricing");
    if (acctPricing) {
      acctPricing.textContent = plan.kind === "free" ? tt("nav.proSee") : tt("nav.planOpen");
    }
    const exp = $("#btn-export-progress");
    if (exp) exp.hidden = !B.can("export_progress");
    const demo = $("#btn-demo-pro");
    if (demo) {
      demo.hidden = !cfg.demoUnlockEnabled || ent.source === "demo" || (ent.pro && ent.source === "paid");
    }
  }

  /** "Ya pagué": shown only while a checkout's licence is awaited and the worker can verify it. */
  function paintRecheckButton(B, ent) {
    // Recovery for a checkout whose license never arrived.
    const recheck = $("#btn-recheck-payment");
    if (recheck) {
      recheck.hidden = !(
        !ent.pro &&
        !!B.hasPendingClaim?.() &&
        !!B.verificationConfigured?.()
      );
    }
  }

  /** The Pro dialog's trial button: whether it is offered, where it sits and the length it names. */
  function paintPricingTrial(trialBtn, B, ent, cfg, prelaunch) {
    const acct = window.VTAccount?.getState?.() || null;
    // A worker URL is not enough: the button has to name the length of the
    // trial the press will actually start, and the press only goes to the
    // account layer once the worker has said it can sign somebody in. Anything
    // short of that — still asking, unreachable, no method wired up — is the
    // browser-local trial, so the button says the browser-local length.
    const accounts = accountSignIn().offered;
    // A subscriber whose subscription is still open (Pro off: lapsed) is not a
    // new customer: a trial would hide the open subscription, not end it.
    const canTrial = !openRailAside(ent) && (accounts
      ? !ent.pro && !(acct.signedIn && acct.account?.trialUsed)
      : !!B.canStartTrial?.() && !ent.pro);
    trialBtn.hidden = !canTrial;
    placePricingTrial(trialBtn, prelaunch);
    // Once per load, not once per render: this sits in a path that re-runs on
    // every entitlement change and every language switch. The dialog's own
    // visibility is the gate — see noteTrialCtaView.
    noteTrialCtaView("pricing");
    if (canTrial) {
      const days = pricingTrialDays(accounts, acct, cfg);
      trialBtn.textContent = tt(prelaunch ? "pricing.startTrialFree" : "pricing.startTrial", {
        n: String(days)
      });
    }
  }

  /** Where the Pro dialog's trial button sits: the primary beside the payments note pre-launch, a secondary in the foot after. */
  function placePricingTrial(trialBtn, prelaunch) {
    // Pre-launch the trial is the one thing this dialog can really do, so it
    // moves up beside the payments note as the primary; once checkout is live
    // it goes back to the foot. One element, so its id and listener stay.
    const slot = prelaunch ? $("#pricing-launch") : $("#pricing-modal .pricing-foot");
    if (slot && trialBtn.parentElement !== slot) {
      // Once checkout is live the plan cards carry the primary action, so this
      // goes back to being a secondary — but first in its row, not fourth
      // behind export, manage and recheck. "Visual or language steering toward
      // subscriptions" was the most common finding in the EU's 2023 sweep of
      // 399 shops (54 shops, more than fake countdowns), and a trial buried
      // under three controls that only Pro users ever see is that shape.
      slot.insertBefore(trialBtn, prelaunch ? null : slot.firstElementChild);
    }
    trialBtn.classList.toggle("btn-primary", prelaunch);
    trialBtn.classList.toggle("btn-sm", !prelaunch);
  }

  /** How many days the Pro dialog's trial button promises: the account's own length, else this browser's. */
  function pricingTrialDays(accounts, acct, cfg) {
    return accounts
      // This account's own length: TRIAL_DAYS normally, its arm's length
      // while the trial-length test runs. Seven is the fallback for a
      // worker that has not answered yet, and is also the default it would
      // have given.
      ? Number(acct.trialDays || 7)
      : Number(cfg.freeTrialDays || 0);
  }

  /** The Pro dialog's foot note: how paying works, or pre-launch what the trial costs, and only while it is offered. */
  function paintPayNote(prelaunch, trialBtn) {
    // The foot promised secure checkout and cancelling "the same way you
    // subscribed" while nobody can subscribe. Pre-launch it answers the
    // question the trial raises instead, and only while the trial is offered.
    const payNote = $("#pricing-pay-note");
    if (payNote) {
      const key = prelaunch ? "pricing.notePrelaunch" : "pricing.note";
      payNote.setAttribute("data-i18n", key);
      payNote.textContent = tt(key);
      payNote.hidden = prelaunch && (!trialBtn || trialBtn.hidden);
      placePayNote(payNote, prelaunch);
    }
  }

  /**
   * Pre-launch, "no card, nothing is charged when it ends" sits right under
   * the trial button it is about, not at the foot below every plan: every
   * one of nine simulated visitors asked exactly that before pressing it, and
   * the older ones said they leave at any card prompt. Back in the foot once
   * checkout is live, where it is the note about paying.
   */
  function placePayNote(payNote, prelaunch) {
    const launch = $("#pricing-launch");
    const foot = $("#pricing-modal .pricing-foot");
    const slot = prelaunch ? launch : foot;
    if (!slot || payNote.parentElement === slot) return;
    if (prelaunch) slot.appendChild(payNote);
    else slot.insertBefore(payNote, $("#pricing-cancel-note"));
  }

  /** How to cancel, for the rail this person actually paid on; no line for a trial or a gift. */
  function paintCancelNote(ent, B, cfg) {
    // How to cancel, for the rail this person actually paid on.
    //
    // `pricing.note` used to end "Cancela cuando quieras desde el mismo sitio
    // donde te suscribiste", which reads as a promise that this page can take
    // you there. It cannot, on either rail that will ever be live: the only
    // self-service control here is the Stripe Customer Portal button, and
    // `isPortalUrl` accepts Stripe hosts only — on a product whose own
    // conclusion (VG-19) is that a Peru-registered seller cannot be a Stripe
    // merchant at all. Creem's portal link is generated per customer and
    // emailed after each payment, so no single URL could be configured here,
    // and Mercado Pago's recurring payments are managed inside the payer's own
    // Mercado Pago account. Three rails, three different routes, and only one
    // of them a button.
    //
    // So the page names the route instead of implying one. A trial or a gift
    // gets no line at all, because there is nothing to cancel. (Since VG-86
    // the Creem and Mercado Pago routes are a button too, "Gestionar o
    // cancelar suscripción", and the line says where it goes.)
    const cancelNote = $("#pricing-cancel-note");
    if (cancelNote) {
      paintKeyedNote(cancelNote, cancelNoteKey(ent, B, cfg));
      paintAlsoOpenNote(ent, cancelNote);
    }
  }

  /** A line whose words are one i18n key, kept on the element so a change of language keeps them; "" hides it. */
  function paintKeyedNote(el, key) {
    if (key) {
      el.setAttribute("data-i18n", key);
      el.textContent = tt(key);
      el.hidden = false;
    } else {
      el.removeAttribute("data-i18n");
      el.textContent = "";
      el.hidden = true;
    }
  }

  /**
   * A subscription still open on a rail other than the one the Manage button
   * manages (a Creem renewal still retried after moving to Mercado Pago, say)
   * can still renew, so it is named, with its own route. One Manage button
   * stays one: the line gives the route that needs no button here, Creem's
   * emailed link or the payer's own Mercado Pago account. Drawn under the
   * cancel line, and only once there is something to say.
   */
  function paintAlsoOpenNote(ent, cancelNote) {
    // Inside the function, not a module constant: this can run at boot,
    // before the line declaring such a constant has been reached.
    const keys = { creem: "pricing.cancel.alsoOpenCreem", mercadopago: "pricing.cancel.alsoOpenMp" };
    const key = keys[otherOpenRail(ent)] || "";
    let note = $("#pricing-also-open");
    if (!note && key) {
      note = document.createElement("p");
      note.id = "pricing-also-open";
      note.className = "muted pricing-note";
      cancelNote.after(note);
    }
    if (note) paintKeyedNote(note, key);
  }

  /** A rail with a subscription still open that the Manage button does not manage, or null. */
  function otherOpenRail(ent) {
    const managed = billingRailFor(ent);
    const listed = window.VTAccount?.getState?.()?.billingRails || [];
    return ["creem", "mercadopago"].find((r) => r !== managed && listed.includes(r)) || null;
  }

  /**
   * Which cancel line to show, or "" for none. The button is named only where
   * it is drawn, on every rail: a Creem subscriber who is signed out, or on a
   * worker that cannot open the portal, is pointed at Creem's emailed link
   * instead of at a button that is not there; a Stripe payer with no portal
   * configured gets no line, because Stripe emails no such link.
   */
  function cancelNoteKey(ent, B, cfg) {
    const rail = billingRailFor(ent);
    if (!isPaidRail(rail)) return "";
    const drawn = manageRoute(B, ent, cfg) === rail;
    // A subscription still open that is not what gives Pro now: Pro is off
    // (a renewal being retried, a refunded period, a pause), or Pro comes
    // from a gift or a trial over it.
    if (openRailAside(ent)) return asideNoteKey(ent, rail, drawn);
    if (drawn) return "pricing.cancel." + rail;
    return rail === "creem" ? "pricing.cancel.creemEmail" : "";
  }

  /** The line for a subscription open beside Pro, or under no Pro: what it is, and where to manage it. */
  function asideNoteKey(ent, rail, drawn) {
    const key = ent.pro ? "pricing.cancel.aside" : "pricing.cancel.lapsed";
    if (drawn) return key;
    // No button to name: Creem's emailed link is the way, never nothing.
    return rail === "creem" ? key + "Email" : "";
  }

  /**
   * The "Manage or cancel" button: for whoever pays, on the rail they pay on.
   * Creem requires cancelling to be possible from inside the product, and
   * Peru's consumer code wants it as easy as subscribing (VG-86): on Creem it
   * opens the subscriber's own billing portal through the worker; on Mercado
   * Pago, the payer's subscriptions page; on Stripe, the configured portal.
   */
  function paintManageBilling(B, ent, cfg) {
    const manage = $("#btn-manage-billing");
    if (manage) manage.hidden = !manageRoute(B, ent, cfg);
  }

  /** Which way "Manage or cancel" goes for this entitlement, or null for none (a trial, a gift, free). */
  function manageRoute(B, ent, cfg) {
    const rail = billingRailFor(ent);
    if (rail === null) return null;
    if (rail === "creem") return creemPortalOffered() ? "creem" : null;
    if (rail === "mercadopago") return "mercadopago";
    // A worker trial or a gift is a licence too, naming no paid rail
    // ("trial", "grant"): nothing to cancel. The QA demo, and a licence older
    // than the rail field, keep the Stripe portal they always had.
    return ["stripe", "demo", ""].includes(rail) && stripePortalConfigured(B, cfg) ? "stripe" : null;
  }

  /** Whether a payment is taken on this rail. Anything else a licence names (a gift, a comp, a trial, a grant, the QA demo) charges nobody. */
  function isPaidRail(rail) {
    return rail === "stripe" || rail === "creem" || rail === "mercadopago";
  }

  /**
   * The rail whose subscription the button manages: the one Pro is paid on;
   * else one this account still has a subscription on that is not over,
   * whatever gives Pro meanwhile. A renewal Creem is still retrying after the
   * paid period ends leaves no Pro and a card still being charged, and that
   * subscriber needs the button most; so does one whose gift month covers the
   * gap while the card fails, whose licence names the gift, not the rail.
   * @returns {string|null} Rail id ("" for a licence older than the field), or null.
   */
  function billingRailFor(ent) {
    const own = String(ent?.provider || "").toLowerCase();
    if (ent?.pro && isPaidRail(own)) return own;
    const open = openSubscriptionRail();
    if (open) return open;
    // The QA demo and a licence older than the rail field keep the Stripe
    // portal they always had; manageRoute turns a gift or a grant into none.
    return ent?.pro && ent.source !== "trial" ? own : null;
  }

  /** The rail this account still has a subscription open on, as /v1/me's billingRails lists them, or null. */
  function openSubscriptionRail() {
    const rails = window.VTAccount?.getState?.()?.billingRails || [];
    return ["creem", "mercadopago"].find((r) => rails.includes(r)) || null;
  }

  /**
   * A subscription still open that is not what gives Pro now, or null: Pro is
   * off (a renewal being retried, a refunded period, a pause), or Pro comes
   * from a gift or a trial over it. That subscriber is sent to manage the
   * subscription they have, never sold a second one: two would both charge.
   * Pro paid on a rail is that subscription itself, and so is a licence older
   * than the rail field: neither is "beside" one.
   * @returns {string|null} The rail it is open on.
   */
  function openRailAside(ent) {
    const open = openSubscriptionRail();
    if (!open || !ent?.pro) return open;
    const own = String(ent.provider || "").toLowerCase();
    const paidHere = ent.source !== "trial" && (isPaidRail(own) || own === "");
    return paidHere ? null : open;
  }

  /** A Creem portal needs somebody signed in (it is their customer the worker asks for) and a worker that has not said no. */
  function creemPortalOffered() {
    const acct = window.VTAccount?.getState?.();
    const rails = window.VTAccount?.knownRails?.();
    return !!acct?.signedIn && rails?.creemPortal !== false;
  }

  /** Whether a Stripe customer-portal link is configured and is one. */
  function stripePortalConfigured(B, cfg) {
    const portalRaw = String(cfg?.customerPortalUrl || "").trim();
    return !!portalRaw && !!B.isPortalUrl?.(portalRaw);
  }

  /**
   * The Pro dialog's checkout-health line, for free users only; returns the element so the launch box can read it.
   * @param {Object} B VTBilling.
   * @param {boolean} trialOffered Pre-launch with the trial button showing: the line leads into it.
   */
  function paintHealthNote(B, trialOffered) {
    // Soft note for free users when checkout not live (no developer/issue jargon).
    // Only for free users: "Sigue practicando gratis; Pro se activará cuando
    // estén listos" was also told to people already holding Pro.
    const healthNote = $("#pricing-health-note");
    if (healthNote && B.getBillingHealth) {
      try {
        const h = B.getBillingHealth();
        if (headerPlanState().kind !== "free") {
          healthNote.hidden = true;
          healthNote.textContent = "";
        } else if (h && !h.ok && h.links && h.verificationRequired && !h.verificationConfigured) {
          // Links are live but entitlements cannot be verified — checkout is held.
          healthNote.hidden = false;
          healthNote.textContent = tt("pricing.verifyUnavailable");
        } else if (h && !h.ok) {
          // "Pro se activará cuando estén listos" right above "Probar Pro 7
          // días gratis" read as "can I or can't I?" to seven of nine simulated
          // visitors; with the trial on offer the line leads into it instead.
          healthNote.hidden = false;
          healthNote.textContent = tt(trialOffered ? "pricing.prelaunchLead" : "pricing.toast.unconfigured");
        } else {
          healthNote.hidden = true;
          healthNote.textContent = "";
        }
      } catch {
        healthNote.hidden = true;
      }
    }
    return healthNote;
  }

  /** Pre-launch, the line for somebody whose trial is spent, and the launch box hidden once it holds nothing. */
  function paintPrelaunchStanding(ent, prelaunch, healthNote, trialBtn) {
    // Somebody who has already spent their free trial while checkout is still
    // closed is the most interested person in the product, and the dialog used
    // to show them nothing at all: no plan they could buy, no explanation and
    // no way on. Say where they stand instead.
    const spent = $("#pricing-spent");
    if (spent) {
      // Free, not merely without Pro: a lapsed subscriber (Pro off, a
      // subscription still open) is not told they can subscribe later.
      const show = prelaunch && headerPlanState().kind === "free" && trialSpent();
      spent.hidden = !show;
      spent.textContent = show ? tt("pricing.trialSpent") : "";
    }
    const launch = $("#pricing-launch");
    if (launch) {
      launch.hidden = !!(
        (!healthNote || healthNote.hidden) &&
        (!spent || spent.hidden) &&
        (!trialBtn || trialBtn.hidden || trialBtn.parentElement !== launch)
      );
    }
  }

  /** Historial's pitch-check card: it reads the same profile's records (js/pitch-check-entry.js). */
  function paintPitchCheckEntry() {
    const E = window.VTPitchCheckEntry;
    if (E && typeof E.paint === "function") E.paint();
  }

  function renderValuePulse() {
    paintPitchCheckEntry();
    const pulse = window.VTValuePulse?.compute?.() || {
      sessions: 0,
      minutes: 0,
      streak: 0,
      bestHoldSec: 0,
      exercisesTouched: 0,
      sessionsThisWeek: 0,
      weeklyTarget: 3,
      spark: []
    };
    paintValueStats(pulse);

    const B = window.VTBilling;
    const ent = B?.getEntitlement?.() || { pro: false, status: "free" };
    // The tag on the home card and the pill in the header are the same claim in
    // two places, so they read the same source. Before this they did not: this
    // one tested `ent.status === "trial"`, which is only ever the browser's own
    // opt-in trial, so a worker-granted trial month fell through to "Pro" — the
    // header's old mistake, still on the page a visitor sees first.
    const plan = headerPlanState();
    // A lapsed subscription holds no Pro: it is on hold, and its analysis stays locked.
    const isProUser = !!(ent.pro || ent.status === "trial" || (plan.kind !== "free" && plan.kind !== "lapsed"));
    const tag = $("#value-pulse-tag");
    if (tag) {
      tag.hidden = false;
      paintValueTag(tag, plan, B);
    }
    paintValueInsights(pulse, isProUser);

    // "Pro: exportar y coach" and its price anchor are an offer. They stayed on
    // this card for people already holding Pro: a second "Pro" button asking
    // them to buy what the tag beside the title says they have.
    // One offer at a time: while a moment banner speaks for Pro just above,
    // the card's own button waits.
    const cta = $("#value-pulse-cta");
    if (cta) cta.hidden = plan.kind !== "free" || !$("#value-banner")?.hidden;

    renderProStudio(pulse, isProUser);
  }

  /** The home card's numbers: sessions, minutes, streak, best held note and exercises touched. */
  function paintValueStats(pulse) {
    const set = (id, v) => {
      const el = $(id);
      if (el) el.textContent = v;
    };
    set("#vp-sessions", String(pulse.sessions || 0));
    set("#vp-minutes", String(pulse.minutes || 0));
    set("#vp-streak", String(pulse.streak || 0));
    set(
      "#vp-hold",
      pulse.bestHoldSec >= 0.5 ? `${Number(pulse.bestHoldSec).toFixed(1)}s` : "—"
    );
    // A tile with only a dash reads as missing data: it waits for a held note.
    const holdStat = $("#vp-hold-stat");
    if (holdStat) holdStat.hidden = !(pulse.bestHoldSec >= 0.5);
    set("#vp-ex", String(pulse.exercisesTouched || 0));
  }

  /**
   * Paints the home card's plan tag in the header's words. Each class is written
   * out whole, so the promise scanner (qa/promise-scan.mjs) reads it as a mark.
   * @param {HTMLElement} tag #value-pulse-tag.
   * @param {{kind: string, days: number|null}} plan From headerPlanState().
   * @param {object} B VTBilling.
   */
  function paintValueTag(tag, plan, B) {
    switch (plan.kind) {
      case "trialAccount":
      case "trialLocal": {
        const n = plan.days === null ? (B?.trialDaysLeft?.() ?? 0) : plan.days;
        tag.textContent = tt("value.tagTrial", { n: String(n) });
        tag.className = "value-pulse-tag is-trial";
        return;
      }
      case "gift":
        tag.textContent = tt("value.tagGift");
        tag.className = "value-pulse-tag is-gift";
        return;
      case "canceled":
        tag.textContent = plan.days === null ? tt("value.tagEnding") : tt("value.tagEndingDays", { n: String(plan.days) });
        tag.className = "value-pulse-tag is-ending";
        return;
      case "paid":
        tag.textContent = tt("value.tagPro");
        tag.className = "value-pulse-tag is-pro";
        return;
      case "lapsed":
        tag.textContent = tt("value.tagLapsed");
        tag.className = "value-pulse-tag is-hold";
        return;
      default:
        tag.textContent = tt("value.tagFree");
        tag.className = "value-pulse-tag is-free";
    }
  }


  /** The home card's Pro insight line: shown to whoever holds Pro, and left to the Análisis Pro teaser otherwise. */
  function paintValueInsights(pulse, isProUser) {
    const insights = $("#value-insights");
    if (insights && window.VTValuePulse?.narrative) {
      if (isProUser) {
        insights.hidden = false;
        insights.textContent =
          tt("value.insightsPro") + " · " + VTValuePulse.narrative(pulse, isEsLang());
      } else {
        // Locked, the Análisis Pro teaser below says the same thing once.
        insights.hidden = true;
        insights.textContent = "";
      }
    }
  }

  /**
   * How a profile reads in the picker and in the rename prompt. The first one
   * is stored as "Default" and reads as the main one; a name that is empty
   * (stored so before names were checked) reads "Perfil 2", "Perfil 3", never
   * as a second "Principal".
   * @param {{id: string, name?: string}} p Profile.
   * @param {number} index Its place in the list.
   * @returns {string} What to show.
   */
  function profileLabel(p, index) {
    if (p.name && !(p.id === "default" && p.name === "Default")) return p.name;
    return p.id === "default" ? tt("pro.profileMain") : `${tt("pro.profile")} ${index + 1}`;
  }

  /** The profile picker: every profile on this device, the active one chosen. */
  function renderProProfiles() {
    const sel = $("#sel-profile");
    if (sel && window.VTStorage?.getProfiles) {
      const { activeId, list } = VTStorage.getProfiles();
      sel.innerHTML = list
        .map(
          (p, i) =>
            `<option value="${escapeHtml(p.id)}"${p.id === activeId ? " selected" : ""}>${escapeHtml(
              profileLabel(p, i)
            )}</option>`
        )
        .join("");
      // The picker shows the profile that is active, always. It used to put
      // the previous choice back when that profile still existed, so after
      // "+ Perfil" it kept saying "Principal" while the new one was in use and
      // "Renombrar" renamed the one nobody could see.
      sel.value = activeId;
    }
  }

  /** The weekly goal's picker: the goal set, and whether this plan may change it. */
  function renderProGoalPicker(isProUser) {
    const goalSel = $("#sel-week-goal");
    if (goalSel) {
      const g = VTStorage?.getGoals?.() || { weeklySessionsTarget: 3 };
      const t = String(Math.max(1, Math.min(14, Math.floor(Number(g.weeklySessionsTarget)) || 3)));
      goalSel.querySelector("[data-custom-goal]")?.remove();
      if (!["3", "5", "7"].includes(t)) {
        const option = document.createElement("option");
        option.value = t;
        option.textContent = t;
        option.dataset.customGoal = "true";
        goalSel.add(option);
      }
      goalSel.value = t;
      goalSel.disabled = !isProUser && !window.VTBilling?.can?.("studio_goals");
      // Free can see default goal progress but not change
      if (!window.VTBilling?.can?.("studio_goals")) goalSel.disabled = true;
    }
  }

  /** The week's sessions against the goal, marked once it is met. */
  function renderProGoalProgress(pulse) {
    const gp = $("#pro-goal-progress");
    if (gp) {
      gp.textContent = tt("pro.goalProgress", {
        n: String(pulse.sessionsThisWeek || 0),
        t: String(pulse.weeklyTarget || 3)
      });
      gp.classList.toggle("is-met", !!pulse.goalMet);
    }
  }

  /** The insights panel's lock and its coach line: Pro's own reading, or the teaser. */
  function renderProInsights(pulse, isProUser, es) {
    const lock = $("#pro-insights-lock");
    const panel = $("#pro-insights-panel");
    if (lock) lock.hidden = isProUser;
    if (panel) {
      panel.classList.toggle("is-locked", !isProUser);
      // One Pro offer at a time: a moment banner speaks for Pro already.
      panel.hidden = !isProUser && !$("#value-banner")?.hidden;
    }
    const focus = $("#pro-coach-focus");
    if (focus) {
      focus.textContent = isProUser
        ? VTValuePulse?.coachFocus?.(pulse, es) || ""
        : tt("pro.insightsTeaser");
    }
  }

  /** The sessions sparkline, shown to Pro only. */
  function renderProSpark(pulse, isProUser) {
    const spark = $("#pro-spark");
    if (spark) {
      const arr = pulse.spark || [];
      const max = Math.max(1, ...arr);
      spark.innerHTML = arr
        .map((n) => {
          const h = Math.max(2, Math.round((n / max) * 28));
          return `<span class="pro-spark-bar" style="height:${h}px" title="${n}"></span>`;
        })
        .join("");
      spark.classList.toggle("is-dim", !isProUser);
      // Locked, faint bars read as an empty chart of your own data: the
      // teaser text says what the chart would show instead.
      spark.hidden = !isProUser;
    }
  }

  /** The hold's trend, Pro only; what unlocks it, otherwise. */
  function renderProHoldTrend(pulse, isProUser) {
    const ht = $("#pro-hold-trend");
    if (ht) {
      if (isProUser && pulse.holdTrend?.length) {
        ht.textContent =
          tt("pro.holdTrend") +
          ": " +
          pulse.holdTrend.map((s) => s.toFixed(1) + "s").join(" → ");
      } else {
        ht.textContent = isProUser ? "" : tt("pro.unlockInsights");
      }
    }
  }

  /**
   * Tu camino (js/voice-path.js) in Historial: areas counted in days and the
   * logros earned. It replaced the badge grid, whose streak and weekly badges
   * went dark again and whose locked ones were a list of what was missing.
   */
  function renderPathCard() {
    if (window.VTPath) window.VTPath.renderCard();
  }

  /** The card's buttons, and the home button that opens Historial on it. */
  function bindPath() {
    if (!window.VTPath) return;
    window.VTPath.bind({
      getTab: () => state.tab,
      // Design "b" keeps the card on the Estadísticas tab; "a" has one Historial.
      showHistory: () => {
        if (window.VTSiteLayout) window.VTSiteLayout.openProgress("stats");
        else $("#btn-history").click();
      }
    });
  }

  /** Days practised over 26 weeks, once they go back further than Historial's calendar. */
  function renderPracticeHeatmap() {
    const hm = $("#practice-heatmap");
    if (hm && VTValuePulse?.heatmap) {
      const data = VTValuePulse.heatmap(26);
      hm.innerHTML = data.cells
        .map((c) => {
          const level =
            c.count === 0 ? 0 : c.count === 1 ? 1 : c.count <= 3 ? 2 : c.count <= 6 ? 3 : 4;
          return `<span class="hm-cell l${level}" title="${escapeHtml(c.date)} · ${c.count}" data-date="${escapeHtml(c.date)}"></span>`;
        })
        .join("");
      // role="img" hides the cells, so the label has to say what the map shows.
      const practised = data.cells.filter((c) => c.count > 0).length;
      hm.setAttribute(
        "aria-label",
        tt(practised === 1 ? "retain.heatmapAria1" : "retain.heatmapAria", { n: practised, w: data.weeks })
      );
      // Historial's calendar already shows the last five weeks. Until practice
      // goes back further than that, the 26-week map only repeated it, mostly
      // as empty squares, so it waits until it has something to add.
      const wrap = $("#practice-heatmap-wrap");
      const D = window.VTDays;
      const sum = D?.summary?.();
      const calFrom = sum?.practiceDays && D.weekStart ? D.addDays(D.weekStart(sum.today), -28) : null;
      const firstCell = data.cells.find((c) => c.count > 0);
      if (wrap) wrap.hidden = !!calFrom && (!firstCell || String(firstCell.date) >= calFrom);
    }
  }

  function renderProStudio(pulse, isProUser) {
    const es = isEsLang();
    // Profiles
    renderProProfiles();
    renderProGoalPicker(isProUser);
    renderProGoalProgress(pulse);

    // Insights panel
    renderProInsights(pulse, isProUser, es);
    renderProSpark(pulse, isProUser);
    renderProHoldTrend(pulse, isProUser);

    // Tu camino: a card of its own, beside this one
    renderPathCard();

    // Practice heatmap (26 weeks)
    renderPracticeHeatmap();
    updateHomeZeroClass();
  }

  function startMicroSession(exerciseId) {
    // Picked up by forceOpenExercise for this one open only.
    state.pendingMicro = true;
    const id =
      exerciseId ||
      state.exercise?.id ||
      "s15-sh-air-ladder";
    openExercise(id);
    toast(tt("retain.microStarted"), { durationMs: 2200 });
  }

  /**
   * The daily loop's arm of loop_home_2026_10 is served. Its files load in
   * both arms, so asking whether they loaded put the classic arm on the loop's
   * reminder and hid its welcome back and rest-day notice.
   */
  function loopArm() {
    return !!window.VTDays && !!window.VTLoop?.enabled?.();
  }

  /**
   * What to say after an answer to whose the practice is. Answered already in
   * another window, this press changed nothing, so it is not confirmed as if it
   * had: the first answer may have been the other choice.
   */
  function ownerDoneKey(res, done) {
    return res.reason === "answered" ? "auth.ownerAnsweredElsewhere" : done;
  }

  /** The reminder dialog's settings as stored: on or off, the times, and browser notifications. */
  function renderReminderSettings(cfg, isPro) {
    const chk = $("#chk-reminders");
    if (chk) chk.checked = !!cfg.enabled;
    const t1 = $("#rem-time-1");
    if (t1 && cfg.times[0]) t1.value = cfg.times[0];
    const wrap2 = $("#rem-time-2-wrap");
    const t2 = $("#rem-time-2");
    if (wrap2) wrap2.hidden = !isPro;
    // Empty unless chosen: a pre-filled 09:00 was saved as if picked, and spent the day's reminder (QA-80). While the
    // dialog is open, written only when the record says something else: a time field half typed reads "", and ""
    // written over it clears the parts typed so far, so a second time retyped "08" over 9:00 p.m. saved "" on the way
    // and the redraw erased the hour under the learner's keys (red team round 3, RT3-REM-1). Closed, nobody types in
    // it, and it opens on the record: kept, a field left half typed came back with its parts while the record had no
    // second time, and minutes typed then made a time of them (RV3-REM-2). The first field is never written "".
    const second = cfg.times[1] || "";
    const typing = $("#reminder-modal")?.hidden === false;
    if (t2 && (!typing || t2.value !== second)) t2.value = second;
    renderSecondTimeAsk(cfg, isPro);
    renderSecondTimePaused(cfg, isPro);
    const bn = $("#chk-browser-notify");
    if (bn) bn.checked = !!cfg.browserNotify;
    // A browser without notifications (an iPhone outside the home screen) has
    // nothing to tick: the row would only ever answer "permission not granted".
    const notifyRow = bn?.closest(".retain-check");
    if (notifyRow) notifyRow.hidden = !("Notification" in window);
  }

  /**
   * The old form's 09:00, kept aside and not told: a note under the second field names it and asks, with its two
   * answers beside it (red team round 2: it could not be declined, and any other change threw it away). The
   * field is described by the note while it shows, so a screen reader says it on reaching the empty field; a
   * live region filled before the dialog opens said nothing. The note ends with its question, and labels the
   * group of its two answers (index.html), so each answer is heard with it (red team round 3, UX3-4).
   */
  function renderSecondTimeAsk(cfg, isPro) {
    const box = $("#rem-time-2-ask");
    const note = $("#rem-time-2-note");
    if (!box || !note) return;
    const pending = VTReminders.unconfirmedSecondTime(cfg);
    box.hidden = !(isPro && pending);
    note.textContent = box.hidden ? "" : tt("retain.time2Unconfirmed", { time: clockTime(pending) });
    const t2 = $("#rem-time-2");
    if (box.hidden) t2?.removeAttribute("aria-describedby");
    else t2?.setAttribute("aria-describedby", "rem-time-2-note");
  }

  /**
   * A second time chosen with Pro, on a plan without it: kept and silent, and said so in one line, so it does
   * not stop without a word (red team round 2). The line sells nothing: the reminder is no way to the plans. The
   * first field, the one time field shown then, is described by it while it shows, as the note describes the
   * second: a paragraph no control points to is never reached by Tab (red team round 3, UX3-5).
   */
  function renderSecondTimePaused(cfg, isPro) {
    const line = $("#rem-time-2-paused");
    if (!line) return;
    // A second field equal to the first is no time of its own: 6:00 p.m. "paused" while it rings as the first.
    const kept = VTReminders.secondTime(cfg);
    line.hidden = isPro || !kept;
    line.textContent = line.hidden ? "" : tt("retain.time2Paused", { time: clockTime(kept) });
    const t1 = $("#rem-time-1");
    if (line.hidden) t1?.removeAttribute("aria-describedby");
    else t1?.setAttribute("aria-describedby", "rem-time-2-paused");
  }

  /**
   * Rest days (the old "freeze"): the ledger spends them on real misses; this
   * only reports one it has just spent, once. The week card already shows
   * the days left, so the reminder dialog does not repeat them.
   */
  function reportRestDaysSpent(loopOn) {
    const fr = VTReminders.tryApplyFreeze();
    if (fr.applied) {
      // Rest days are the ledger's in both arms, and so is their event. In the
      // loop's arm the start panel says so in its own words, a guided
      // session's copy included; the classic arm keeps the toast.
      window.VTLoop?.noteRest?.(fr);
      if (!loopOn) {
        const used = fr.days?.length || 1;
        toast(
          used > 1
            ? tt("retain.freezeUsedN", { d: String(used), n: String(fr.left) })
            : tt("retain.freezeUsed", { n: String(fr.left) }),
          { durationMs: 3200 }
        );
      }
    }
  }

  /**
   * The times that remind as one phrase ("8:00 a. m. y 8:00 p. m."): a second time was never named (QA-80). In
   * the order of the day and each once, and only those that are told: a free learner's stored second time is not.
   */
  function reminderTimes(cfg) {
    const said = VTReminders.activeTimes(cfg).map(clockTime);
    try {
      return new Intl.ListFormat(locale(), { type: "conjunction" }).format(said);
    } catch {
      return said.join(" · ");
    }
  }

  /** The week card's way in to the reminder says whether one is set. */
  function renderReminderWayIn(cfg, loopOn) {
    const remText =
      cfg.enabled && cfg.times[0] ? tt("retain.openOn", { time: reminderTimes(cfg) }) : tt("retain.open");
    const remLabel = $("#btn-reminder-label");
    if (remLabel) remLabel.textContent = remText;
    // The classic arm has no week card: its way in sits in the start panel.
    const classicLabel = $("#btn-reminder-classic-label");
    if (classicLabel) classicLabel.textContent = remText;
    const classicRemind = $("#start-remind");
    if (classicRemind) classicRemind.hidden = loopOn;
  }

  /**
   * Welcome back after ≥2 days. With the daily loop the start panel itself
   * becomes the comeback screen, so this card would only repeat it lower
   * down, and its "▶ 5 min" would compete with the panel's one button. A
   * guided session left open keeps the panel's copy, so its kicker says it.
   * A gap the rest days covered is rest, not a lapse: the ledger says which.
   */
  function renderWelcomeBack(loopOn) {
    const days = VTReminders.daysSinceLastPractice();
    const sumDays = window.VTDays?.summary?.();
    const away = sumDays ? !sumDays.todayDone && sumDays.comeback : days != null && days >= 2;
    const wb = $("#welcome-back");
    if (wb) {
      const dismissed =
        sessionStorage.getItem("vt_wb_dismiss") === dayKeyLocal();
      const show = !loopOn && away && days != null && !dismissed;
      wb.hidden = !show;
      if (show) {
        const body = $("#welcome-back-body");
        if (body) body.textContent = tt("retain.welcomeBodyDays", { n: String(days) });
      }
    }
  }

  /** The due reminder's banner, kept for today: its sentence, its button, and one analytics event. */
  function showRemindDue(isEs, loopOn, mins) {
    const tx = $("#remind-due-text");
    if (tx) tx.textContent = VTReminders.messageAt(state.remindDue.messageIndex, isEs, mins);
    // The label names what the button starts (see #rd-start's click).
    const go = $("#rd-start");
    if (go) go.textContent = tt(loopOn ? "loop.remindCta" : "retain.micro5", { min: String(mins) });
    try {
      if (!state.remindDue.tracked) {
        state.remindDue.tracked = true;
        window.VTAnalytics?.track?.("remind_due_shown", {});
      }
    } catch {
      /* ignore */
    }
  }

  /**
   * Due reminder banner. Evaluating marks the day as notified, so the second
   * render during page load used to hide the banner the first had just shown:
   * it was never visible. What was shown today stays until dismissed or until
   * practice makes it moot.
   */
  function renderRemindDue(cfg, isEs, loopOn) {
    const mins = minimoMinutes();
    const ev = VTReminders.evaluate(isEs, mins);
    const rd = $("#remind-due");
    if (rd) {
      const today = dayKeyLocal();
      if (ev.due && cfg.enabled) {
        // The choice of sentence is kept, not its words: they follow the language.
        state.remindDue = { day: today, messageIndex: ev.messageIndex };
        VTReminders.markNotified();
      }
      const keep =
        cfg.enabled &&
        state.remindDue &&
        state.remindDue.day === today &&
        !VTReminders.practicedToday();
      rd.hidden = !keep;
      if (keep) showRemindDue(isEs, loopOn, mins);
    }
  }

  function renderRetentionChrome() {
    if (!window.VTReminders) return;
    const isEs = isEsLang();
    const cfg = VTReminders.getConfig();
    renderReminderSettings(cfg, VTReminders.allowsSecondTime());

    const loopOn = loopArm();

    reportRestDaysSpent(loopOn);
    renderReminderWayIn(cfg, loopOn);
    renderWelcomeBack(loopOn);
    renderRemindDue(cfg, isEs, loopOn);
  }

  /** Minutes the reminder's button starts: the Mínimo of the track on screen in the loop, else 5. */
  function minimoMinutes() {
    return VTReminders.practiceMinutes(state.tab === "vocal" ? "vocal" : "singing");
  }

  /**
   * Hand focus to home's next step (or its heading) before a card that holds
   * it is hidden: a hidden control leaves focus on the page body, where Tab
   * starts again from wherever the card was.
   */
  function moveFocusOutOf(box) {
    const a = document.activeElement;
    if (!box || !a || a === document.body || !box.contains(a)) return;
    const cta = $("#btn-next-step");
    const to = cta && cta.getClientRects().length && !cta.closest("[hidden]") ? cta : $("#start-title");
    try {
      to?.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
  }

  function dayKeyLocal() {
    // Named "local" from the start but was the UTC date until the loop fixed it.
    return window.VTDays?.dayKey?.() || new Date().toISOString().slice(0, 10);
  }

  /**
   * The daily reminder is a setting, so it lives in a small dialog opened from
   * the week card (and from the finishing card), not as a panel at the bottom
   * of Practicar six screens down.
   */
  /**
   * "18:30" as the time field shows it: the browser's own 12- or 24-hour clock,
   * so the week card and the dialog read the same.
   */
  function clockTime(hhmm) {
    const [h, m] = String(hhmm || "").split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hhmm || "");
    try {
      return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    } catch {
      return String(hhmm);
    }
  }

  /**
   * While the reminder is off, the dialog's main button turns it on: a person
   * who picks a time and taps the big button expects a reminder, not a closed
   * dialog with the box still unticked. "Ahora no" closes without one.
   */
  function syncReminderActions() {
    const on = !!$("#chk-reminders")?.checked;
    // Off, the main button is the one way to turn it on; on, the ticked box is
    // the way to turn it off. A box and a button for the same thing read as
    // two steps.
    const toggle = $("#chk-reminders")?.closest(".retain-toggle");
    if (toggle) {
      // Unticking hides the row that holds focus: the button that replaces it
      // takes focus first, or the dialog's Escape stops hearing the keyboard.
      if (!on && toggle.contains(document.activeElement)) $("#reminder-done")?.focus();
      toggle.hidden = !on;
    }
    const done = $("#reminder-done");
    if (done) done.textContent = tt(on ? "retain.done" : "retain.turnOn");
    const cancel = $("#reminder-cancel");
    if (cancel) cancel.hidden = on;
  }

  /** "Ahora no": close the reminder dialog without turning anything on. Back uses it too. */
  function closeReminders() {
    const modal = $("#reminder-modal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    window.VTFocusTrap?.release?.(modal);
    modal.onkeydown = null;
    modal.onclick = null;
    // The fields as the learner left them settle the old 09:00, not a value typed on the way (RV-REM-1).
    state.reminderEdit = null;
    VTReminders.settleSecondTime();
    renderRetentionChrome();
  }

  function openReminders() {
    const modal = $("#reminder-modal");
    if (!modal || !modal.hidden) return;
    renderRetentionChrome();
    syncReminderActions();
    // After the redraw, which may tell a time that has passed: the dialog's saves are judged against this.
    state.reminderEdit = VTReminders.beginEdit();
    modal.hidden = false;
    const on = !!$("#chk-reminders")?.checked;
    window.VTFocusTrap?.activate?.(modal, { initialFocus: $(on ? "#chk-reminders" : "#rem-time-1") });
    $("#reminder-done").onclick = () => {
      const chk = $("#chk-reminders");
      if (chk && !chk.checked) {
        chk.checked = true;
        chk.dispatchEvent(new Event("change", { bubbles: true }));
      }
      closeReminders();
    };
    $("#reminder-cancel").onclick = closeReminders;
    modal.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeReminders();
      }
    };
    modal.onclick = (e) => {
      if (e.target === modal) closeReminders();
    };
  }

  /**
   * The note's answers about the old form's 09:00: keep it as the second reminder, or not. The note that held
   * focus is hidden, so the field it was about takes it (or the first, on a plan without a second).
   */
  function answerSecondTime(keep) {
    VTReminders.answerSecondTime(keep, new Date(), state.reminderEdit);
    const second = VTReminders.allowsSecondTime();
    renderReminderSettings(VTReminders.getConfig(), second);
    $(second ? "#rem-time-2" : "#rem-time-1")?.focus();
  }

  /** The note's two buttons. */
  function bindSecondTimeAsk() {
    $("#rem-time-2-keep")?.addEventListener("click", () => answerSecondTime(true));
    $("#rem-time-2-drop")?.addEventListener("click", () => answerSecondTime(false));
  }

  function bindRetention() {
    $("#btn-reminder")?.addEventListener("click", openReminders);
    $("#btn-reminder-classic")?.addEventListener("click", openReminders);
    const saveTimes = () => {
      // An emptied first field keeps the stored time (the module's rule), never "18:00".
      const times = [$("#rem-time-1")?.value || ""];
      // On a plan without a second time the dialog hides its field, and the stored one is kept, silent, for a
      // return to Pro: building the times from the visible fields alone erased it (red team round 2).
      const second = VTReminders.allowsSecondTime() ? $("#rem-time-2")?.value : VTReminders.getConfig().times[1];
      if (second) times.push(second);
      // The module judges the save against the dialog's opening: a time that reminded then keeps its own marks for
      // today, a time moved from a told one is not told again, and a time already past is not owed.
      VTReminders.saveTimes(
        { enabled: !!$("#chk-reminders")?.checked, times, browserNotify: !!$("#chk-browser-notify")?.checked },
        new Date(),
        state.reminderEdit
      );
      renderReminderSettings(VTReminders.getConfig(), VTReminders.allowsSecondTime());
    };
    $("#chk-reminders")?.addEventListener("change", async (e) => {
      if (e.target.checked) {
        // Kind copy only — never guilt
        toast(tt("retain.enabledToast"), { durationMs: 2200 });
        try {
          window.VTAnalytics?.track?.("reminder_enable", { enabled: true });
        } catch {
          /* ignore */
        }
      } else {
        try {
          window.VTAnalytics?.track?.("reminder_enable", { enabled: false });
        } catch {
          /* ignore */
        }
      }
      saveTimes();
      renderRetentionChrome();
      syncReminderActions();
    });
    // A time field fires `change` at each keystroke that makes a time, and with "" when one is erased: an empty
    // first field is one being typed, so it is neither saved nor drawn over with the stored time (RV-REM-1).
    $("#rem-time-1")?.addEventListener("change", (e) => {
      if (e.target.value) saveTimes();
    });
    bindSecondTimeAsk();
    $("#rem-time-2")?.addEventListener("change", () => {
      if (!VTReminders.allowsSecondTime()) {
        toast(tt("retain.proTime"));
        openPricing();
        return;
      }
      saveTimes();
    });
    // The browser's answer decides the box it asked for, unless the learner changed the box again while it waited. Read
    // back after the prompt, the box was whatever a redraw left (another tab's save, a plan change): unticked by one,
    // a learner who allowed notices got none (the review of red team round 4, RV4-REM-1).
    let notifyAsk = 0;
    $("#chk-browser-notify")?.addEventListener("change", async (e) => {
      const ask = ++notifyAsk;
      if (e.target.checked) {
        const perm = await VTReminders.requestBrowserPermission();
        if (ask !== notifyAsk) return;
        e.target.checked = perm === "granted";
        // No Notification in this browser is not a refusal (the row is hidden then).
        if (perm !== "granted" && perm !== "unsupported") toast(tt("retain.notifyDenied"));
      }
      saveTimes();
    });
    $("#btn-ics-daily")?.addEventListener("click", () => {
      VTReminders.downloadIcs({ freq: "DAILY", time: $("#rem-time-1")?.value, isEs: isEsLang(), min: minimoMinutes() });
      toast(tt("retain.icsDownloaded"));
    });
    $("#btn-ics-weekly")?.addEventListener("click", () => {
      VTReminders.downloadIcs({ freq: "WEEKLY", time: $("#rem-time-1")?.value, isEs: isEsLang(), min: minimoMinutes() });
      toast(tt("retain.icsDownloaded"));
    });
    $("#wb-micro")?.addEventListener("click", () => startMicroSession("s15-sh-air-ladder"));
    $("#wb-last")?.addEventListener("click", () => {
      const prog = VTStorage.getProgress() || {};
      let lastId = null;
      let lastAt = "";
      Object.keys(prog).forEach((id) => {
        if (prog[id].lastAt && prog[id].lastAt > lastAt) {
          lastAt = prog[id].lastAt;
          lastId = id;
        }
      });
      startMicroSession(lastId || "v2-volume");
    });
    $("#wb-dismiss")?.addEventListener("click", () => {
      sessionStorage.setItem("vt_wb_dismiss", dayKeyLocal());
      const wb = $("#welcome-back");
      moveFocusOutOf(wb);
      if (wb) wb.hidden = true;
    });
    // The reminder's button starts today's Mínimo in the loop's arm; the old
    // one opened the Canto air ladder for everybody, Vocal users included, and
    // the classic arm keeps it, so the loop never leaks into the comparison.
    $("#rd-start")?.addEventListener("click", () => {
      state.remindDue = null;
      if (loopArm()) window.VTLoop.startTier("min");
      else startMicroSession("s15-sh-air-ladder");
    });
    $("#rd-dismiss")?.addEventListener("click", () => {
      state.remindDue = null;
      const rd = $("#remind-due");
      moveFocusOutOf(rd);
      if (rd) rd.hidden = true;
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.view === "home") {
        // A tab left open overnight wakes up on a new day: redraw all of home,
        // not only the reminders, or "done for today" would still say today.
        renderValuePulse();
        renderRetentionChrome();
        renderNextStepCard();
      }
    });
  }

  /**
   * Another profile is another record. The selector sits in Historial, so the
   * list beside it is redrawn from the new profile, and so are Practicar's
   * cards (their done marks); home redraws the rest when it is next shown.
   */
  function showActiveProfile() {
    renderValuePulse();
    renderExerciseList();
    if (state.view === "history") renderHistory();
  }

  /**
   * A sync brought in another device's practice. Redraw what shows the record
   * on whatever view is open, or Historial went on saying nothing was saved
   * until the learner left it and came back. Only the open view: renderHistory
   * and renderPlan switch to their own view as they draw, which must never
   * happen under somebody mid-exercise.
   */
  function showSyncedRecord() {
    renderValuePulse();
    renderExerciseList();
    if (state.view === "history") renderHistory();
    else if (state.view === "plan") renderPlan();
    else if (state.view === "home") {
      // As a tab coming back does: the classic arm's welcome-back card counts
      // days away from the same record the start panel reads.
      renderRetentionChrome();
      renderNextStepCard();
    }
  }

  /**
   * A page left open does not hear about what happens outside it. Three ways
   * it went stale, and what answers each:
   *
   *   another tab wrote   the browser says so ("storage"); redraw what shows
   *                       the record, so a profile switched or a take saved in
   *                       tab A is in tab B without a reload.
   *   it is shown again   a sync (a read and a write, so at most once a
   *                       minute), and /v1/me if it never answered, so a
   *                       browser left open picks up another device's practice
   *                       and the account panel stops saying "Plan gratis".
   *   a new day began     Plan and Historial work out "today" when they draw,
   *                       so the open one is drawn again on the new day. Home
   *                       has its own redraw (bindRetention).
   */
  function watchOutsideChanges() {
    // Keys that hold the learner's record, plan, settings or account. Counters
    // and queues the app writes all the time (analytics, the mic slider) would
    // redraw every other tab for nothing.
    const RECORD_KEY = /(^|_)(profiles|progress|session|week_plan|reviews|hold_logs|goals|achievements|days|loop|reminders|streak_freeze|settings)_v1$/;
    const PULL_EVERY_MS = 60 * 1000;
    let redrawTimer = null;
    let lastPull = 0;
    let shownDay = window.VTDays?.dayKey?.() || "";

    window.addEventListener("storage", (e) => {
      if (e.storageArea && e.storageArea !== window.localStorage) return;
      if (e.key && !RECORD_KEY.test(e.key)) return;
      // A write is often several keys in a row; draw once.
      clearTimeout(redrawTimer);
      redrawTimer = setTimeout(() => showSyncedRecord(), 120);
    });

    // Shown again, signed in: /v1/me if it never answered, and a sync at most once a minute.
    function catchUpAccount() {
      const acct = window.VTAccount?.getState?.();
      if (acct && acct.signedIn) {
        // The first /v1/me may have been missed; the panel and the door both
        // read the answer.
        if (!acct.account) {
          Promise.resolve(window.VTAccount.refresh?.())
            .then(() => refreshAccountUI())
            .catch(() => {});
        }
        if (Date.now() - lastPull >= PULL_EVERY_MS) {
          lastPull = Date.now();
          window.VTSync?.schedule?.(0);
        }
      }
    }

    // Shown again on a new day: the open Plan or Historial is drawn for it.
    function catchUpDay() {
      const today = window.VTDays?.dayKey?.() || "";
      if (today && today !== shownDay) {
        shownDay = today;
        if (state.view === "plan") renderPlan();
        else if (state.view === "history") renderHistory();
      }
    }

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      catchUpAccount();
      catchUpDay();
    });
  }

  function bindProStudio() {
    $("#sel-profile")?.addEventListener("change", (e) => {
      const id = e.target.value;
      VTStorage?.setActiveProfile?.(id);
      showActiveProfile();
      toast(tt("pro.profileSwitched"), { durationMs: 1600, debounceMs: 200 });
    });
    $("#btn-profile-add")?.addEventListener("click", () => {
      const can = window.VTBilling?.can?.("multi_profile");
      const bag = VTStorage?.getProfiles?.();
      const count = bag?.list?.length || 1;
      const max = can ? VTStorage.MAX_PROFILES_PRO : VTStorage.MAX_PROFILES_FREE;
      if (!can && count >= 1) {
        toast(tt("pro.profileNeedPro"));
        openPricing();
        return;
      }
      if (count >= max) {
        toast(tt("pro.profileLimit", { n: String(max) }));
        return;
      }
      const name = window.prompt(tt("pro.profileNamePrompt"), tt("pro.profileDefaultName"));
      if (name == null) return;
      const res = VTStorage.createProfile(name, { maxSlots: max });
      if (!res.ok) {
        // A blank name is not a full house, and the limit message said so.
        toast(res.reason === "blank" ? tt("pro.profileBlank") : tt("pro.profileLimit", { n: String(max) }));
        return;
      }
      showActiveProfile();
      toast(tt("pro.profileCreated"));
    });
    $("#btn-profile-rename")?.addEventListener("click", () => {
      const p = VTStorage?.getActiveProfile?.();
      if (!p) return;
      const list = VTStorage?.getProfiles?.()?.list || [];
      const shown = profileLabel(p, Math.max(0, list.findIndex((x) => x.id === p.id)));
      const name = window.prompt(tt("pro.profileNamePrompt"), shown);
      if (name == null) return;
      const res = VTStorage.renameProfile(p.id, name);
      // The old name stays when nothing is left of the new one.
      if (res && res.reason === "blank") toast(tt("pro.profileBlank"));
      renderValuePulse();
    });
    $("#sel-week-goal")?.addEventListener("change", (e) => {
      if (!window.VTBilling?.can?.("studio_goals")) {
        toast(tt("pro.goalsNeedPro"));
        openPricing();
        e.target.value = String(VTStorage?.getGoals?.()?.weeklySessionsTarget || 3);
        return;
      }
      const n = Number(e.target.value) || 3;
      const g = VTStorage.getGoals() || {};
      g.weeklySessionsTarget = n;
      VTStorage.setGoals(g);
      renderValuePulse();
      toast(tt("pro.goalSet", { n: String(n) }), { durationMs: 1500 });
    });
    watchOutsideChanges();
  }

  /**
   * Put the banner away. Its buttons go with it, and when one of them had focus
   * it would drop to the page: the next Tab would start again at the logo, and
   * Pro's dialog, opened from "Ver Pro", would have no control to give focus
   * back to. Focus moves to the nearest control that stays, the profile card's
   * just above the banner.
   */
  function putAwayValueBanner(banner) {
    const hadFocus = banner.contains(document.activeElement);
    banner.hidden = true;
    renderValuePulse();
    if (!hadFocus) return;
    ["#btn-profile-rename", "#btn-profile-add", "#sel-profile", "#btn-value-pro"]
      .map((sel) => $(sel))
      .find((el) => el && !el.disabled && el.offsetParent !== null)
      ?.focus({ preventScroll: true });
  }

  /** True while an end-to-end run or a guided tour is on screen. */
  function valueMomentPaused() {
    try {
      if (sessionStorage.getItem("vt_e2e") === "1") return true;
      if (document.body.classList.contains("tour-active")) return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  /** The plan as it stands and the moment worth a banner: the one asked for by name, or the pulse's pick. */
  function valueMomentFor(forceId, VP, B) {
    const ent = B?.getEntitlement?.() || { pro: false };
    const stats = VP.compute();
    const moment = forceId
      ? { id: forceId, priority: 99, sessions: stats.sessions, bestHoldSec: stats.bestHoldSec, trialDaysLeft: B?.trialDaysLeft?.() }
      : VP.suggestUpgradeMoment(stats, ent);
    return { ent, moment };
  }

  /**
   * The line for a moment. One day left reads "1 día", not "1 días": the
   * singular has its own line, in the first drawing and in the relabel after a
   * language switch alike (the relabel once missed it and read "1 días").
   */
  function valueMomentKey(id, n) {
    return "value.moment." + id + (id === "trial_ending" && n === "1" ? "_one" : "");
  }

  /** Put the moment's line up, and step the other Pro offers aside for it. */
  function showValueBanner(banner, text, moment) {
    const vars = {
      // The trial's own line counts days; the others count sessions. A moment
      // asked for by name carries both figures.
      n: String((moment.id === "trial_ending" ? moment.trialDaysLeft : moment.sessions) ?? 0),
      s: moment.bestHoldSec != null ? Number(moment.bestHoldSec).toFixed(1) : "0"
    };
    text.textContent = tt(valueMomentKey(moment.id, vars.n), vars);
    banner.hidden = false;
    banner.dataset.momentId = moment.id;
    const cta = $("#value-pulse-cta");
    if (cta) cta.hidden = true;
    const teaser = $("#pro-insights-panel");
    if (teaser && teaser.classList.contains("is-locked")) teaser.hidden = true;
  }

  function showValueMoment(forceId) {
    const B = window.VTBilling;
    const VP = window.VTValuePulse;
    if (!VP?.suggestUpgradeMoment) return;
    // Don't interrupt e2e / tours
    if (valueMomentPaused()) return;
    const banner = $("#value-banner");
    const text = $("#value-banner-text");
    if (!banner || !text) return;
    const { ent, moment } = valueMomentFor(forceId, VP, B);
    // Nothing to say for the record now open (another profile, a dismissed
    // moment, Pro bought meanwhile): a banner left over from the last one is not
    // true. It is put away without being dismissed, so it can come back for the
    // record it was written for.
    const nothingToSay = () => {
      if (!banner.hidden) putAwayValueBanner(banner);
    };
    if (!moment || VP.isDismissed(moment.id)) return nothingToSay();
    // If already full pro (paid/demo), skip soft upsells except trial ending.
    // A subscription on hold (Pro off, one still open) is not sold Pro either:
    // the header already says where it stands, and "Con Pro..." beside it
    // would be the offer of a second subscription.
    const held = (ent.pro && ent.source !== "trial") || headerPlanState().kind === "lapsed";
    if (held && moment.id !== "trial_ending") return nothingToSay();

    showValueBanner(banner, text, moment);
  }

  /** Keep an already visible upgrade message in the selected language.
   * Do not choose a new moment: doing so would alter dismissal/experiment state.
   */
  function relabelValueBanner() {
    const banner = $("#value-banner");
    const text = $("#value-banner-text");
    const id = banner?.dataset.momentId;
    if (!banner || banner.hidden || !text || !id) return;
    const stats = window.VTValuePulse?.compute?.() || {};
    const trialDays = window.VTBilling?.trialDaysLeft?.();
    const vars = {
      n: String(id === "trial_ending" ? (trialDays ?? 0) : (stats.sessions ?? 0)),
      s: Number(stats.bestHoldSec || 0).toFixed(1)
    };
    text.textContent = tt(valueMomentKey(id, vars.n), vars);
  }

  function hideValueBanner() {
    const banner = $("#value-banner");
    if (!banner) return;
    const id = banner.dataset.momentId;
    if (id && window.VTValuePulse?.dismiss) VTValuePulse.dismiss(id);
    putAwayValueBanner(banner);
  }

  // The coach summary (Análisis Pro, the downloaded .txt) names a weak metric by
  // the label this page shows it under, not by its id.
  window.VTValuePulse?.setMetricLabeler?.(metricLabel);

  function renderPricingModal() {
    const B = window.VTBilling;
    if (!B) return;
    const es = isEsLang();
    const region = B.detectRegion();
    const market = B.marketFor(region);
    const rails = B.checkoutRails(region);
    pricingRail = choosePricingRail(rails);
    const priceRegion = priceRegionFor(B, region);
    const cfg = B.cfg() || {};
    const prelaunch = isCheckoutPrelaunch();
    paintPricingRegion(B, cfg.plans || [], market, priceRegion);
    const status = $("#pricing-status");
    if (status) {
      const ent = B.getEntitlement();
      const plan = headerPlanState();
      // This line used to read "Pro activo · pro_monthly": an internal plan id
      // shown to a reader, and a free trial described as a monthly
      // subscription. It now says which kind of access this is, in words, and it
      // reads the same source as the header so the two cannot disagree.
      status.textContent = pricingStatusLine(plan, ent, B, prelaunch);
    }
    paintPricingPersonal();
    paintPricingRails(cfg, es, prelaunch, rails);
    const grid = $("#pricing-grid");
    if (grid) {
      const plans = cfg.plans || [];
      const ent = B.getEntitlement();
      // Which card is "Plan actual" follows the same reading as the header. The
      // licence alone cannot tell a trial or a gift from a payment (both carry
      // plan "pro_monthly"), so trial and gift holders were told the paid
      // monthly card was their current plan, while the free card said so too.
      const held = headerPlanState().kind;
      // Computed from the two prices on the cards, so the badge can never
      // disagree with the numbers printed next to it.
      const savingPct = B.annualSavingPct(plans, priceRegion);
      const ctx = { B, es, held, ent, prelaunch, savingPct, priceRegion };
      grid.innerHTML = plans.map((p) => planCardHtml(p, ctx)).join("");
      wirePlanButtons(grid, B);
    }
    paintMorNote(prelaunch);
    updateBillingChrome();
  }

  /**
   * The Pro dialog's region line: where the prices are for, and the currency
   * of the price on the cards, in words. "PEN" meant nothing to 5 of 9
   * think-aloud readers who know it as soles or S/, and the market's own code
   * claimed pesos above prices charged in dollars. Written only when it
   * changes, so a repaint that changes nothing is not a change to anyone.
   * @param {object} B VTBilling.
   * @param {object[]} plans The config's plans.
   * @param {{code: string, name: string}} market The visitor's market.
   * @param {string} priceRegion The region the cards are priced for.
   */
  function paintPricingRegion(B, plans, market, priceRegion) {
    const regionEl = $("#pricing-region-label");
    if (!regionEl) return;
    const paid = plans.find((p) => p.interval) || {};
    const cur = B.formatPrice(paid, priceRegion).currency;
    const line = `${tt("pricing.region")}: ${regionLabel(market, isEsLang())} · ${tt("pricing.currency." + cur)}`;
    if (regionEl.textContent !== line) regionEl.textContent = line;
  }

  /**
   * The cards' prices, the yearly saving and the region line, painted again
   * in place: what /v1/health can change in the open dialog, since whether
   * Creem can charge euros is in that answer (VG-85). In place rather than
   * drawn again, because a rebuild of the cards took the keyboard, and a
   * screen reader's reading position, off whatever it was on and closed an
   * open "N more" fold, on the first opening after every load, for every
   * visitor, the American whose prices it never changed included.
   */
  function repaintPricingPrices() {
    const B = window.VTBilling;
    const grid = $("#pricing-grid");
    if (!B || !grid) return;
    const region = B.detectRegion();
    const priceRegion = priceRegionFor(B, region);
    const plans = B.cfg()?.plans || [];
    const savingPct = B.annualSavingPct(plans, priceRegion);
    paintPricingRegion(B, plans, B.marketFor(region), priceRegion);
    for (const p of plans) {
      const card = grid.querySelector(`.plan-card[data-plan="${p.id}"]`);
      if (card) repaintPlanPrice(card, B.formatPrice(p, priceRegion).text, planBadgeHtml(p, savingPct));
    }
  }

  /**
   * One card's price and badge, changed only where they differ from what is
   * drawn, so the nodes the reader is on stay where they are.
   * @param {Element} card The plan's card.
   * @param {string} text Its price, without the interval.
   * @param {string} badgeHtml Its badge, as planBadgeHtml writes it, or "".
   */
  function repaintPlanPrice(card, text, badgeHtml) {
    const shown = card.querySelector(".plan-price")?.firstChild;
    if (shown?.nodeType === Node.TEXT_NODE && shown.data !== text) shown.data = text;
    const badge = card.querySelector(":scope > .plan-badge");
    if ((badge ? badge.outerHTML : "") === badgeHtml) return;
    badge?.remove();
    if (badgeHtml) card.insertAdjacentHTML("afterbegin", badgeHtml);
  }

  /**
   * A market's name in the page's language ("Polonia" on the Spanish page,
   * "Poland" on the English one), from the browser's own country names, and
   * "resto del mundo" for the markets priced at the worldwide dollar price;
   * the config's name where the browser has none.
   * @param {{code: string, name: string}} market From VTBilling.marketFor.
   * @param {boolean} es Whether the page is in Spanish.
   * @returns {string}
   */
  function regionLabel(market, es) {
    if (market.code === "WW") return tt("pricing.regionElsewhere");
    try {
      const named = new Intl.DisplayNames([es ? "es" : "en"], { type: "region", fallback: "none" }).of(market.code);
      return named || market.name;
    } catch {
      return market.name;
    }
  }

  /**
   * The plan buttons' presses. The worker opening a checkout bound to this
   * account (VG-83) is a round trip, so the press shows it is working and no
   * press opens a second checkout meanwhile, including on buttons drawn again
   * under it: any redraw (the load's /v1/me answer, a licence change) used to
   * replace the busy button with a fresh one that a second press got through.
   */
  function wirePlanButtons(grid, B) {
    const buttons = $$(".plan-cta", grid);
    buttons.forEach((btn) => {
      btn.addEventListener("click", () => {
        // A subscription is already open: this plan goes to managing it, the
        // same route as "Manage or cancel subscription", and opens no checkout.
        if (btn.dataset.route === "manage") return openBillingPortal();
        const planId = btn.dataset.plan;
        if (!planId || planId === "free" || B.checkoutOpening?.()) return;
        const res = B.startCheckout(planId, pricingRail);
        if (res.mode === "opening" && res.done) {
          // Answered unless it navigated away, or came back after the person
          // who pressed signed out: nothing is said to whoever is here now
          // about a press they did not make (authz-2).
          followOpening(btn, res.done).then((out) => {
            if (out.mode !== "redirect" && out.mode !== "signed_out") answerCheckout(out);
          });
          return;
        }
        answerCheckout(res);
      });
    });
    const opening = B.checkoutOpening?.();
    const busy = opening && buttons.find((b) => b.dataset.plan === opening.plan);
    // Drawn again mid-request: busy again, and silent, because the press that
    // started it answers once (the redraw only holds and lets go).
    if (busy) followOpening(busy, opening.done);
  }

  /**
   * Busy while the worker opens the checkout, with the other plans and the
   * payment rails held; all back if it does not navigate away. Resolves with
   * the outcome, for the press that started it to answer: the answer is the
   * press's, so a redraw that follows the same opening never reaches the
   * sign-in the answer may open (tests/node/promise-guards). A redirect that
   * never happens (Stop, a cancelled leave) and a return through the
   * back/forward cache are js/billing.js's to see: it tells the page, which
   * draws the dialog again with every button idle.
   */
  function followOpening(btn, done) {
    const held = holdOtherChoices(btn);
    setPlanButtonBusy(btn, true);
    return done.then((out) => {
      if (out?.mode === "redirect") return out; // navigating away
      setPlanButtonBusy(btn, false);
      held.forEach((b) => holdChoice(b, false));
      return out || { mode: "checkout_failed" };
    });
  }

  /**
   * While one plan's checkout opens, every other plan button and rail button
   * in the dialog is drawn disabled: the other plan used to look pressable
   * and do nothing, which reads as a broken page (red team states-6). Only
   * controls that were enabled are held, so a "Current plan" stays as it was.
   * @param {HTMLButtonElement} btn The button pressed.
   * @returns {HTMLButtonElement[]} The controls held, to give back.
   */
  function holdOtherChoices(btn) {
    const dialog = btn.closest("#pricing-modal") || document;
    const others = $$(".plan-cta, .rail-btn", dialog).filter((b) => b !== btn && !b.disabled);
    others.forEach((b) => holdChoice(b, true));
    return others;
  }

  /**
   * Hold a control of the Pro dialog, or give it back. The plan buttons are
   * .btn, which the stylesheet dims when disabled; the rail buttons are not,
   * so they are dimmed here, or a held rail would look pressable.
   * @param {HTMLButtonElement} b The control.
   * @param {boolean} held Whether to hold it.
   */
  function holdChoice(b, held) {
    b.disabled = held;
    if (held) b.setAttribute("aria-disabled", "true");
    else b.removeAttribute("aria-disabled");
    b.style.opacity = held ? "0.5" : "";
    b.style.cursor = held ? "not-allowed" : "";
  }

  /**
   * A plan button while the worker opens its checkout: disabled, marked busy
   * for assistive technology, and saying what it is doing; then back.
   * @param {HTMLButtonElement} btn The plan's button.
   * @param {boolean} busy Whether it is waiting.
   */
  function setPlanButtonBusy(btn, busy) {
    if (busy) {
      btn.dataset.label = btn.textContent;
      // Disabling the focused button drops the focus to the page itself, so a
      // keyboard press that is refused (checkout_pending, checkout_open...)
      // would leave the person at the top of the page: given back below.
      btn.dataset.refocus = document.activeElement === btn ? "1" : "";
      btn.textContent = tt("pricing.opening");
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");
      return;
    }
    if (btn.dataset.label) btn.textContent = btn.dataset.label;
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    // Only when nothing else took it meanwhile (the sign-in panel, a dialog).
    // Lost, it is on what holds the button: the page, or the dialog whose focus trap caught it.
    const at = document.activeElement;
    const lost = !at || at.contains(btn);
    if (btn.dataset.refocus === "1" && lost && btn.isConnected) btn.focus();
    delete btn.dataset.refocus;
  }

  /**
   * What a press of a plan's button tells the person, by the outcome
   * startCheckout gave. A mode not listed here says nothing on purpose:
   * "signed_out" (the session ended while the worker answered) is answered by
   * the account panel, not by a toast. "rate_limited", "subscription_open",
   * "checkout_open" and "checkout_completing" have answers of their own in
   * answerCheckout.
   */
  const CHECKOUT_TOASTS = {
    // Another tab or device of this account is opening a checkout this
    // moment (issue60); pressed again, this one gets the same checkout.
    checkout_pending: ["pricing.toast.checkoutPending", 8000],
    provider_unavailable: ["pricing.toast.railUnavailable", 6000],
    verification_unavailable: ["pricing.toast.verifyUnavailable", 5200],
    unconfigured: ["pricing.toast.unconfigured", 3200],
    checkout_failed: ["pricing.toast.checkoutFailed", 6000]
  };

  /** The plan a "sign in first" press was for, while the account panel it opened is up. */
  let payAfterSignIn = null;

  /** Answer a checkout outcome that did not navigate away. */
  function answerCheckout(res) {
    if (res.mode === "demo") {
      toast(tt("pricing.toast.demo"));
      updateBillingChrome();
      renderPricingModal();
      return;
    }
    if (res.mode === "signin_required") {
      // Same handling as the trial's needs_account branch below: the press
      // worked, and it sent them one step back rather than nowhere. The plan
      // is remembered: if this browser then turns out unable to sign in, the
      // account panel offers to go on and pay (VG-88).
      // With the money the card showed, so the offer never pays in another.
      const rail = res.provider || pricingRail;
      payAfterSignIn = { plan: res.plan, rail, currency: window.VTBilling?.checkoutCurrency?.(res.plan, rail) };
      toast(tt("pricing.checkoutNeedsAccount"), { durationMs: 4600 });
      closePricing();
      openAccount();
      return;
    }
    if (res.mode === "subscription_open") {
      answerOpenSubscription(res.openProvider);
      return;
    }
    if (res.mode === "rate_limited") {
      toast(rateLimitedText(res.retryAfter), { durationMs: 5200 });
      return;
    }
    if (res.mode === "checkout_open") {
      // Up to ~225 characters: 12 s keeps toast()'s own reading rate
      // (1,5 s + 50 ms a character), which its 8 s default would cut.
      toast(tt(checkoutOpenKey(res)), { durationMs: 12000 });
      return;
    }
    if (res.mode === "checkout_completing") {
      // Paid, the webhook not here yet: nothing more to pay, and the account
      // is asked again so Pro shows as soon as it lands.
      toast(tt("pricing.toast.checkoutCompleting"), { durationMs: 8000 });
      window.VTAccount?.refresh?.();
      return;
    }
    // provider_unavailable: the worker said it cannot honour this rail, so the
    // press stops here rather than sending them to pay for something we could
    // not then switch on. A redirect navigates away and says nothing.
    const said = CHECKOUT_TOASTS[res.mode];
    if (said) toast(tt(said[0]), { durationMs: said[1] });
  }

  /**
   * What to say when a checkout for another purchase can still be paid, and
   * Creem cannot close it, so a second is not opened (issue60). Another plan:
   * pressing that plan goes back to it. The same plan in other money (the
   * card now shows another currency): pressing it again would only be refused
   * again, so they are told it is the money, not sent round in a loop, and
   * never sent to pay in a currency the card does not show (VG-85).
   * @param {{plan: string, openPlan?: string}} res The refused outcome.
   * @returns {string} i18n key.
   */
  function checkoutOpenKey(res) {
    if (res.openPlan && res.openPlan === res.plan) return "pricing.toast.checkoutOpenCurrency";
    return res.openPlan === "pro_yearly" ? "pricing.toast.checkoutOpenYearly" : "pricing.toast.checkoutOpenMonthly";
  }

  /**
   * The worker refused a checkout because this account already has a
   * subscription open (paid, or a renewal being retried): a second one would
   * charge twice. Say so, and take them to manage the one they have on its
   * own rail, which is what Stripe Checkout's "one subscription per customer"
   * setting does (it sends them to the customer portal instead). Same tab,
   * because the answer comes after the press and a window opened then is a
   * pop-up most browsers block.
   * @param {string} [openProvider] The rail the worker named, else this page's own reading.
   */
  function answerOpenSubscription(openProvider) {
    const ent = window.VTBilling?.getEntitlement?.();
    const rail = String(openProvider || "").toLowerCase() || billingRailFor(ent);
    if (rail === "creem" && creemPortalOffered()) return openCreemPortal("pricing.toast.subscriptionOpenCreem");
    if (rail === "mercadopago") {
      toast(tt("pricing.toast.subscriptionOpenMp"), { durationMs: 8000 });
      window.location.assign(MP_SUBSCRIPTIONS_URL);
      return;
    }
    // No route here (a worker without the portal, or a rail with none): say
    // where to go, and learn the open subscription so the dialog's plan
    // buttons stop offering a second one.
    toast(tt(rail === "creem" ? "pricing.toast.subscriptionOpenEmail" : "pricing.toast.subscriptionOpen"), { durationMs: 9000 });
    window.VTAccount?.refresh?.();
  }

  /**
   * A refused checkout for too many tries: in minutes when the worker said
   * how long is left (its window is a clock hour, so up to 60), rounded up so
   * it never says to come back too soon; "an hour at most" when it did not.
   * @param {number} [retryAfter] Seconds, from the worker's 429.
   * @returns {string}
   */
  function rateLimitedText(retryAfter) {
    const s = Number(retryAfter);
    if (!Number.isFinite(s) || s <= 0) return tt("pricing.toast.checkoutBusy");
    const n = Math.max(1, Math.ceil(s / 60));
    return tt(n === 1 ? "pricing.toast.checkoutBusyOne" : "pricing.toast.checkoutBusyMin", { n: String(n) });
  }

  /**
   * Who sells the subscription, said before the buyer pays: Creem is the
   * merchant of record on the card rail, and its merchant terms (3.7) require
   * buyers to be told so before the transaction, with its Buyer Terms beside
   * ours. Shown only while that rail is the one chosen and something is on sale.
   * @param {boolean} prelaunch Whether nothing is on sale yet.
   */
  function paintMorNote(prelaunch) {
    const note = $("#pricing-mor-note");
    if (!note) return;
    const show = !prelaunch && pricingRail === "creem";
    note.hidden = !show;
    if (!show) {
      note.replaceChildren();
      return;
    }
    const link = document.createElement("a");
    link.href = "https://www.creem.io/buyer-terms";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = tt("pricing.morTerms");
    note.replaceChildren(document.createTextNode(tt("pricing.morNote") + " "), link);
  }

  /**
   * One plan card of the Pro dialog, as HTML. Split out of renderPricingModal's
   * map callback (complexity 29) when its price started following the rail.
   * @param {object} p A plan from the billing config.
   * @param {{B: object, es: boolean, held: string, ent: object, prelaunch: boolean, savingPct: number, priceRegion: string}} ctx
   * @returns {string}
   */
  function planCardHtml(p, ctx) {
    const price = ctx.B.formatPrice(p, ctx.priceRegion);
    const interval =
      p.interval === "month" ? tt("pricing.month") : p.interval === "year" ? tt("pricing.year") : "";
    const name = ctx.es ? p.nameEs || p.name : p.name;
    const { feats, moreFeats } = planFeaturesHtml(p);
    const cta = planCta(p, ctx);
    const ctaClass = p.id === "free" ? "btn-ghost" : cta.notYet ? "btn-ghost plan-cta-not-yet" : "btn-primary";
    const hero = p.hero || p.id === "pro_yearly" ? " is-hero" : "";
    return `
            <article class="plan-card${p.popular ? " is-popular" : ""}${hero}" data-plan="${p.id}">
              ${planBadgeHtml(p, ctx.savingPct)}
              <h4>${name}</h4>
              <div class="plan-price">${price.text}<span>${interval}</span></div>
              <ul class="plan-features">${feats}</ul>
              ${moreFeats}
              <button type="button" class="btn ${ctaClass} btn-sm plan-cta" data-plan="${p.id}"${cta.manage ? ' data-route="manage"' : ""} ${cta.disabled ? 'disabled aria-disabled="true"' : ""}>
                ${cta.label}
              </button>
            </article>`;
  }

  /** A plan card's feature bullets: the first five, and the rest behind a disclosure. */
  function planFeaturesHtml(p) {
    // Eleven bullets pushed every plan's button off the modal. Show the
    // five that decide the purchase, keep the rest one click away.
    // "No ads" sells the absence of something a free user never sees while
    // ads are off (js/ads-config.js ships them off): a misleading omission, so
    // the bullet waits until there are ads for Pro to take away. Read through
    // js/ads.js, the one file that reads the ad config (tests/node/promise-guards).
    const adsOn = window.VTAds?.cfg?.().adsEnabled === true;
    const featList = (p.features || []).filter((f) => f !== "ad_free" || adsOn);
    const FEAT_MAX = 5;
    const item = (f) => `<li>${tt("pricing.feat." + f)}</li>`;
    const feats = featList.slice(0, FEAT_MAX).map(item).join("");
    const restFeats = featList.slice(FEAT_MAX).map(item).join("");
    const moreFeats = restFeats
      ? `<details class="plan-more"><summary>${tt("pricing.moreFeatures", { n: featList.length - FEAT_MAX })}</summary><ul class="plan-features">${restFeats}</ul></details>`
      : "";
    return { feats, moreFeats };
  }

  /** A plan card's badge: the annual saving where the plan claims one, a star on the popular plan. */
  function planBadgeHtml(p, savingPct) {
    if (p.badge === "saveAnnual" && savingPct) {
      return `<span class="plan-badge">${tt("pricing.savePct", { n: String(savingPct) })}</span>`;
    }
    return p.popular ? `<span class="plan-badge">★</span>` : "";
  }

  /** A plan card's button: what it says, whether it can be pressed, whether that is only for now, and whether it goes to Manage. */
  function planCta(p, ctx) {
    const own = heldPlanCta(p, ctx.held, ctx.ent);
    // A subscription is still open (Pro off, Pro from a gift or a trial over
    // it, or Pro paid on it): a paid plan that would be an offer is a second
    // subscription, which the worker refuses, and which would charge twice.
    // Changing plan is done on the provider's own pages, so it goes there.
    if (p.id !== "free" && !own.disabled && openSubscriptionRail()) return openSubscriptionCta(ctx);
    // A Subscribe button that can only answer with a toast is a dead end;
    // say it on the button instead, and keep it out of the Tab order.
    if (ctx.prelaunch && !own.disabled) return { label: tt("pricing.notYet"), disabled: true, notYet: true };
    return { label: own.label, disabled: own.disabled, notYet: false };
  }

  /**
   * A paid plan's button while a subscription is still open (Pro off, Pro
   * from a gift or a trial over it, or the other plan of the one paid for).
   * A second checkout would charge twice, so the plan goes to the
   * subscription they have, on its own rail: the "Manage or cancel" route,
   * which sells nothing, so pre-launch does not hold it back. Where this page has no route there
   * (a worker that cannot open the Creem portal), a button could only answer
   * with a toast, so it says why it cannot be pressed, and the cancel line
   * beside it says where Creem's link is.
   */
  function openSubscriptionCta(ctx) {
    if (manageRoute(ctx.B, ctx.ent, ctx.B.cfg?.() || {})) {
      return { label: tt("pricing.manageOpen"), disabled: false, notYet: false, manage: true };
    }
    return { label: tt("pricing.subscriptionOpen"), disabled: true, notYet: true };
  }

  /** A plan card's button as the plan held makes it, before pre-launch is considered. */
  function heldPlanCta(p, held, ent) {
    if (p.id === "free") {
      return { label: held === "free" ? tt("pricing.current") : tt("pricing.freeAlways"), disabled: true };
    }
    const offer = { label: tt("pricing.subscribe"), disabled: false };
    // Pro is held, but not by buying this card: leave it as an offer.
    if (held === "trialAccount" || held === "gift") return offer;
    const holdsThis = ent.pro && (ent.plan === p.id || ent.plan === "trial");
    if (!holdsThis || !(ent.plan === p.id || ent.source === "demo")) return offer;
    return { label: tt("pricing.current"), disabled: ent.plan === p.id || ent.source === "paid" };
  }

  /** "1 día" and "7 días": the line used to say "día(s)" for both. */
  function trialDaysLeftText(n) {
    return tt(n === 1 ? "pricing.trialLeftOne" : "pricing.trialLeft", { n: String(n) });
  }

  /** The Pro dialog's status line for a plan held, in words; anything else falls to unheldPricingStatus. */
  function pricingStatusLine(plan, ent, B, prelaunch) {
    switch (plan.kind) {
      case "trialAccount":
        return plan.days === null
          ? tt("pricing.statusTrial")
          : `${tt("pricing.statusTrial")} · ${trialDaysLeftText(plan.days)}`;
      case "trialLocal": {
        const left = plan.days === null ? (B.trialDaysLeft?.() ?? 0) : plan.days;
        return `${tt("pricing.trial")} · ${trialDaysLeftText(left)}`;
      }
      case "gift":
        return plan.until
          ? tt("pricing.statusGiftUntil", { date: plan.until })
          : tt("pricing.statusGift");
      case "canceled":
        return plan.until
          ? tt("pricing.statusCanceled", { date: plan.until })
          : tt("pricing.statusCanceledNoDate");
      case "lapsed":
        return tt("pricing.statusLapsed");
      case "paid": {
        // A renewal that failed: still Pro, but say so rather than "active".
        if (plan.pastDue) return tt("pricing.statusPastDue");
        const demo = ent.source === "demo" ? ` (${tt("pricing.statusDemo")})` : "";
        return (plan.until
          ? tt("pricing.statusPaidUntil", { date: plan.until })
          : tt("pricing.proActive")) + demo;
      }
      default:
        return unheldPricingStatus(ent, prelaunch);
    }
  }

  /** The Pro dialog's status line for somebody holding no plan: verifying, unverified, ended or free. */
  function unheldPricingStatus(ent, prelaunch) {
    if (ent.status === "pending") return tt("pricing.verifying");
    // The provider has answered, finally: "aún sin confirmar" said it had not (F14).
    const refusal = window.VTBilling?.claimRefusal?.();
    if (refusal) return tt(refusal === "inactive" ? "pricing.claimInactive" : "pricing.claimNotFound");
    if (ent.status === "unverified") return tt("pricing.unverified");
    if (ent.status === "expired" || (!prelaunch && trialSpent())) {
      // A month that has run out is not the same state as never having had
      // one, and "Plan gratis" told those two people the same thing.
      return tt("pricing.statusEnded");
    }
    return tt("pricing.free");
  }

  /** The Pro dialog's personal proof line: what this learner has already put in. */
  function paintPricingPersonal() {
    // Personal proof line (Hormozi likelihood × investment)
    const personal = $("#pricing-personal");
    if (personal && window.VTValuePulse?.compute) {
      const p = VTValuePulse.compute();
      personal.hidden = false;
      if (!p.sessions && p.bestHoldSec < 0.5) {
        personal.textContent = tt("pricing.personalEmpty");
      } else {
        personal.textContent = tt("pricing.personalHave", {
          sessions: String(p.sessions || 0),
          minutes: String(p.minutes || 0),
          streak: String(p.streak || 0),
          hold: p.bestHoldSec >= 0.5 ? Number(p.bestHoldSec).toFixed(1) : "0"
        });
      }
    }
  }

  /**
   * The region whose prices the cards show for the rail chosen. The money
   * follows the rail (VTBilling.priceRegion says how), and the checkout asks
   * for that same money, read from the same function (VG-85).
   */
  function priceRegionFor(B, region) {
    return B.priceRegion(pricingRail, region);
  }

  /**
   * The rail the dialog sells on: the one the buyer chose while it can sell,
   * else the region's own when it can, else the first that can. With nothing
   * sellable yet (pre-launch) it stays on the region's own.
   * @param {{rail: string, sellable: boolean}[]} rails From VTBilling.checkoutRails, region's own first.
   * @returns {string} Provider id.
   */
  function choosePricingRail(rails) {
    const sellable = rails.filter((r) => r.sellable).map((r) => r.rail);
    if (pricingRail && (sellable.includes(pricingRail) || !sellable.length)) return pricingRail;
    return sellable[0] || rails[0].rail;
  }

  /**
   * The Pro dialog's choice of payment rail: one button per rail a market sells
   * on that has a checkout link, the one in use marked; pressing one redraws
   * the dialog for it. Before any rail can sell, every market rail is drawn and
   * the row is hidden: choosing how to pay means nothing while nobody can pay.
   */
  function paintPricingRails(cfg, es, prelaunch, rails) {
    const row = $("#pricing-rails");
    if (!row) return;
    row.hidden = prelaunch;
    const live = rails.filter((r) => r.sellable);
    row.replaceChildren(...(live.length ? live : rails).map(({ rail }) => railButton(cfg, es, rail)));
  }

  /** One rail's button in the Pro dialog. */
  function railButton(cfg, es, rail) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rail-btn" + (rail === pricingRail ? " active" : "");
    b.dataset.rail = rail;
    b.setAttribute("aria-pressed", rail === pricingRail ? "true" : "false");
    b.textContent = railLabel(cfg, es, rail, rail === "mercadopago" ? "pricing.railMp" : "pricing.railStripe");
    b.addEventListener("click", () => {
      pricingRail = rail;
      renderPricingModal();
    });
    return b;
  }

  /** A payment rail's button label: the operator's own wording from the config, else ours. */
  function railLabel(cfg, es, rail, fallbackKey) {
    return es
      ? (cfg.providers?.[rail]?.labelEs || tt(fallbackKey))
      : (cfg.providers?.[rail]?.label || tt(fallbackKey));
  }

  function openPricing() {
    const modal = $("#pricing-modal");
    if (!modal) return;
    // The trial's length is the worker's to name, not this file's. Asking here
    // means the card is right by the time anyone reads it, and — as with the
    // account panel — only because somebody opened the panel.
    window.VTAccount?.ensureMethods?.();
    // And which rails it can honour, for the same reason: asked when the panel
    // opens, so the answer is there by the time a plan is pressed, and never
    // asked of somebody who never looks at the prices. The dialog is drawn
    // before that answer lands, so it is painted again when it does: a worker
    // that cannot open the portal used to leave the Manage button, and the
    // line naming it, on the first opening of every tab.
    // The prices too: whether Creem can charge euros is in the same answer, so
    // a European's cards turn from US$ to € when it says so (VG-85). For most
    // Europeans it has landed before this (prefetchRailsForPrices).
    window.VTAccount?.ensureRails?.()?.then?.(() => {
      if (modal.hidden) return;
      // A subscription still open: its paid plans were drawn as "Manage my
      // subscription" before the worker said whether it can open the portal,
      // so they are drawn again with the line, not left pointing at a route
      // that is not there. Everybody else keeps the plan buttons (and the
      // focus on one) and has only the prices and the chrome painted again.
      if (openSubscriptionRail()) renderPricingModal();
      else repaintPricingOnHealth();
    }).catch(() => {});
    // Remember the trigger before renderPricingModal() rebuilds the card.
    const opener = document.activeElement;
    renderPricingModal();
    modal.hidden = false;
    // renderPricingModal() ran while the dialog was still hidden, so the CTA
    // view is counted here, once it is on screen.
    noteTrialCtaView("pricing");
    document.body.classList.add("pricing-open");
    window.VTFocusTrap?.activate(modal, { initialFocus: "#pricing-close", returnFocus: opener });
  }

  /**
   * The open dialog once /v1/health has answered: its prices in place
   * (repaintPricingPrices), and the chrome, whose portal button and note
   * read the same answer.
   */
  function repaintPricingOnHealth() {
    repaintPricingPrices();
    updateBillingChrome();
  }

  /**
   * Ask /v1/health early, once the page is idle, for a visitor whose prices
   * wait on it (VTBilling.pricesWaitOnRails: somebody in the European Union
   * while Creem is sold through the worker, VG-85), so the Pro dialog opens
   * on the money a press will charge instead of showing US$ and turning to €
   * a round trip later. Nobody else is asked before they open the dialog.
   */
  function prefetchRailsForPrices() {
    if (!window.VTBilling?.pricesWaitOnRails?.()) return;
    const ask = () => window.VTAccount?.ensureRails?.()?.catch?.(() => {});
    if (window.requestIdleCallback) window.requestIdleCallback(ask, { timeout: 2000 });
    else setTimeout(ask, 200);
  }

  function closePricing() {
    const modal = $("#pricing-modal");
    if (modal) {
      modal.hidden = true;
      window.VTFocusTrap?.release(modal);
    }
    document.body.classList.remove("pricing-open");
  }

  /** Map a worker `reason` code onto a translated line. */
  /**
   * The account, sign-in and trial funnel, as events.
   *
   * Until this existed the funnel was unmeasurable at any traffic: all 44 names
   * in the worker's EVENT_NAMES were practice, tour, daily loop and ads, and
   * js/app.js made no track() call for accounts at all. So "how many people who
   * opened the account panel got a trial" had no answer, and no A/B test at any
   * sample size would have given one — at a 2% baseline a 20% relative lift
   * needs about 21,000 browsers per arm, which this site will not see. Each step
   * is read as one proportion with a Wilson bound instead, which finds a broken
   * step with about thirty visitors.
   *
   * None of these is an arm event for any experiment in EXPERIMENT_PRESETS: they
   * fire from this code in every arm, which is the condition a metric has to
   * meet. Props stay flat ids so the worker's PROP_STRING_RE accepts them.
   */
  const FUNNEL_SEEN = new Set();

  /**
   * @param {string} name Event name; must be in the worker's EVENT_NAMES.
   * @param {Record<string, string>} [props] Flat id props.
   * @param {string} [onceKey] When given, the event fires at most once per page
   *   load for this key — for anything that sits in a render path.
   */
  function trackFunnel(name, props, onceKey) {
    if (onceKey) {
      if (FUNNEL_SEEN.has(onceKey)) return;
      FUNNEL_SEEN.add(onceKey);
    }
    try {
      window.VTAnalytics?.track?.(name, props || {});
    } catch {
      /* analytics never breaks the page */
    }
  }

  /** A reason from the worker or the account layer, as a prop the worker accepts. */
  function funnelReason(reason) {
    return String(reason || "error").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 64);
  }

  /**
   * Which of the account panel's states a visitor is actually looking at. These
   * are accountSignIn()'s own answers, which is the point: it turns "an
   * extension blocked Google's script" from a hypothesis into a count, and that
   * is something no A/B test would ever report.
   * @returns {string} One flat id.
   */
  function accountPanelState() {
    const acct = window.VTAccount?.getState?.() || null;
    if (acct && acct.signedIn) return "signed_in";
    const offer = accountSignIn();
    if (!offer.configured) return "not_configured";
    if (offer.checking) return "checking";
    if (offer.unreachable) return "unreachable";
    if (offer.blocked) return "blocked";
    if (offer.offered) return "offered";
    return "no_method";
  }

  /** Which dialog each trial CTA lives in, and the button that is the CTA. */
  const TRIAL_CTA = {
    pricing: { modal: "#pricing-modal", btn: "#btn-start-trial" },
    panel: { modal: "#account-modal", btn: "#btn-account-trial" }
  };

  /**
   * Count a trial offer as seen only when it is genuinely on screen.
   *
   * Both CTAs are drawn by functions that run at boot — `updateBillingChrome()`
   * from `bindBilling()`, `refreshAccountUI()` from `bindAuth()` — while their
   * dialogs still carry `hidden` from the markup. A bare event in either one
   * therefore counts a view for every browser that merely loaded the page, and
   * because `trial_cta_view` sits downstream of signing in
   * (workers/entitlements/src/events.js FUNNEL_STEPS), that would pin the step
   * near 100% and make it report nothing. Reading both the dialog's and the
   * button's own `hidden` means the event and the pixel cannot disagree.
   * @param {"pricing"|"panel"} where Which surface.
   */
  function noteTrialCtaView(where) {
    const sel = TRIAL_CTA[where];
    if (!sel) return;
    const modal = $(sel.modal);
    const btn = $(sel.btn);
    if (!modal || modal.hidden || !btn || btn.hidden) return;
    trackFunnel("trial_cta_view", { where }, `cta:${where}`);
    noteTrialArmExposure();
  }

  /** The trial-length test. Same key in the worker and in js/experiments-config.js. */
  const TRIAL_LEN_EXPERIMENT = "trial_len_2026_11";

  /**
   * Where the trial-length test is exposed: the offer now on screen names the
   * number of free days, so this is the moment the treatment is applied.
   *
   * Not when the trial starts, which would be the easier hook. Starting is
   * something the treatment itself can move — a longer offer may well be taken
   * up more often — so counting only the people who went on to start would
   * compare two groups the test had already sorted, and a difference in paid
   * conversion could be that sorting rather than the length. Everybody shown an
   * offer belongs to the arm they were shown.
   *
   * The arm is the worker's, because it decides how much Pro is given away, and
   * it is null while the test is off; this does nothing at all until then.
   */
  function noteTrialArmExposure() {
    const acct = window.VTAccount?.getState?.() || null;
    if (!acct || !acct.signedIn) return;
    const arm = typeof acct.trialArm === "string" ? acct.trialArm : "";
    if (!arm) return;
    try {
      window.VTExperiments?.exposeServerArm?.(TRIAL_LEN_EXPERIMENT, arm);
    } catch {
      /* analytics never breaks the page */
    }
  }

  const ACCOUNT_ERROR_KEYS = {
    bad_email: "auth.err.email",
    bad_code: "auth.err.code",
    // The fifth wrong try burns the code (workers/entitlements/src/accounts.js):
    // waiting does not bring it back, and even the right digits get "no_code"
    // after that. Both say so, and the code step offers a new one.
    no_code: "auth.err.codeBurned",
    expired: "auth.err.code",
    too_many_attempts: "auth.err.codeBurned",
    rate_limited: "auth.err.rate",
    offline: "auth.err.offline",
    not_found: "auth.err.giftNotFound",
    already_redeemed: "auth.err.giftUsed",
    exhausted: "auth.err.giftExhausted",
    revoked: "auth.err.giftRevoked",
    trial_used: "auth.err.trialUsed",
    email_not_configured: "auth.err.emailUnavailable",
    // What every /v1/auth route answers on a deploy with no database, which the
    // operator runbook explicitly allows. Without this it read as a bug.
    accounts_not_configured: "auth.err.accountsOff",
    // Both sign-in routes refuse a switched-off account before any session
    // exists, and Google sign-in refuses a second Google account that claims
    // an address another Google account already holds here (red team AUTHN-1/2).
    // The emailed code still proves the inbox, so that is the way in it names.
    disabled: "auth.err.disabled",
    identity_conflict: "auth.err.identityConflict",
    // Admin routes want a Google sign-in from the last 12 hours
    // (workers/entitlements/src/admin-safety.js); an older or emailed-code
    // session is still a good session for everything else.
    reauth_required: "auth.err.reauth"
  };

  function accountError(message) {
    const el = $("#account-error");
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function accountErrorFor(reason) {
    accountError(tt(accountErrorKey(reason)));
  }

  /**
   * The message for a refusal. An identity conflict names the way in that
   * this deploy offers: the emailed code where there is one, and otherwise a
   * report, since the operator then unlinks the old Google account by hand
   * (docs/ADMIN-GUIDE.md 8.6). Pointing at a code nobody can ask for is a
   * dead end.
   */
  function accountErrorKey(reason) {
    if (reason === "identity_conflict" && !accountSignIn().canEmail) return "auth.err.identityConflictNoEmail";
    return ACCOUNT_ERROR_KEYS[reason] || "auth.err.generic";
  }

  /** Format a unix-seconds period end the way the rest of the UI writes dates. */
  function accountDate(unixSeconds) {
    if (!Number.isFinite(unixSeconds)) return "";
    try {
      return new Date(unixSeconds * 1000).toLocaleDateString(
        window.VTI18n?.lang === "en" ? "en" : "es",
        { day: "numeric", month: "long" }
      );
    } catch {
      return "";
    }
  }

  /**
   * One line describing what the account currently holds. The wording follows
   * where the access came from, because "your friend gave you this until the
   * 20th" and "this renews on the 20th" are different facts to a reader.
   */
  function accountPlanLine(entitlement) {
    // A gift that was revoked, or a grant that ran out, reports pro:false — and
    // the worker's resolution keeps only the access that is still live, so from
    // here "your month was taken back" and "you never had one" are the same
    // answer. These two branches are here for when the worker does say which:
    // resolveEntitlement() in workers/entitlements/src/grants.js would have to
    // report the most recent ended grant. Until it does, the line below is the
    // honest one, and the PR says so rather than guessing from local state.
    if (entitlement && !entitlement.pro && entitlement.status === "revoked") {
      return tt("auth.planRevoked");
    }
    if (entitlement && !entitlement.pro && entitlement.status === "expired") {
      return tt("auth.planExpired");
    }
    if (!entitlement || !entitlement.pro) return tt("auth.planFree");
    return planLineFor(entitlement.status, entitlement.source, accountDate(entitlement.periodEnd));
  }

  /**
   * The line for access that is held: where it came from, and how it stands.
   * @param {string} status "active", "canceled" or "past_due".
   * @param {string} source "trial", "gift", "comp" or a payment.
   * @param {string} date When it ends, already written out; "" when unknown.
   * @returns {string} The line.
   */
  function planLineFor(status, source, date) {
    // A payment that failed is not renewing, and nothing is promised about
    // what happens next: the licence simply runs to the end of the period paid.
    if (status === "past_due") return tt("auth.planPastDue");
    if (status === "canceled" && date) return tt("auth.planCanceled", { date });
    if (source === "trial") return date ? tt("auth.planTrial", { date }) : tt("nav.planTrial");
    if (source === "gift" || source === "comp") {
      return date ? tt("auth.planGift", { date }) : tt("nav.planGift");
    }
    return date ? tt("auth.planPaid", { date }) : tt("auth.planPaidOpen");
  }

  /**
   * The plan line for the signed-in account. The worker's entitlement is the
   * authority. Until it has answered (a /v1/me that failed or is still out)
   * the header's own reading stands in, so this panel cannot say "Plan gratis"
   * under a header that says Pro.
   * @param {object|null} account VTAccount.getState().
   * @returns {string} The line.
   */
  function accountPlanLineFor(account) {
    // Pro off with a subscription still open is not "Plan gratis": it is on hold.
    const plan = headerPlanState();
    if (plan.kind === "lapsed") return tt("auth.planLapsed");
    if (account.entitlement) return accountPlanLine(account.entitlement);
    if (plan.kind === "free") return accountPlanLine(null);
    const source =
      plan.kind === "trialAccount" || plan.kind === "trialLocal" ? "trial" : plan.kind === "gift" ? "gift" : "paid";
    const status = plan.kind === "canceled" ? "canceled" : plan.pastDue ? "past_due" : "active";
    return planLineFor(status, source, plan.until || "");
  }

  function accountSyncLine() {
    const status = window.VTSync?.getStatus?.();
    if (!status || !status.available) return "";
    // Just signed in and the account's copy is on its way: "Aún no guardado"
    // over an empty record told a returning learner their account was empty.
    if (status.fetching) return tt("auth.syncFetching");
    if (status.syncing) return tt("auth.syncing");
    if (status.lastError === "refused") {
      // Turned down for what it is, and the same write would be turned down
      // again, so no line here may promise another try.
      return tt(status.refusedReason === "profile_limit" ? "auth.syncRefused" : "auth.syncRefusedOther");
    }
    if (status.lastError) return tt("auth.syncError");
    // Something written here is still waiting out the quiet period (or was
    // never taken): "saved" would be about the copy before it.
    if (status.pending) return tt("auth.syncPending");
    // "Aún no guardado" is only true of a device that has never synced. After a
    // reload `lastSyncedAt` starts empty, but a revision on file means this
    // device's progress has been in the account before.
    return status.lastSyncedAt || status.rev > 0 ? tt("auth.syncOk") : tt("auth.syncNever");
  }

  /**
   * What sign-in this deploy actually offers.
   *
   * A configured worker URL is not the same as a usable sign-in: the worker
   * reports separately, at /v1/auth/methods, which methods its operator has
   * wired up, and it can be none. Four states, not two, because guessing at
   * the middle one is what showed a form that could never send a code:
   *
   *   !configured   no worker URL at all — the site is practice-only.
   *   checking      a worker URL, but it has not said yet.
   *   unreachable   it was asked and could not be reached.
   *   blocked       it offers only Google, and Google's script will not load
   *                 in this browser — an extension, a blocker or the network.
   *   offered       it answered with at least one method this browser can run.
   *
   * The last one is the trap: what the worker offers and what a browser can
   * actually run are different facts, and on a Google-only deploy the
   * difference is the entire sign-in.
   *
   * @returns {{configured: boolean, checking: boolean, unreachable: boolean,
   *            blocked: boolean, canEmail: boolean, offered: boolean}} What the
   *            panel may draw.
   */
  function accountSignIn() {
    const account = window.VTAccount?.getState?.() || null;
    const configured = !!(account && account.configured);
    const m = (account && account.methods) || null;
    const answered = !!m && m.ok !== false;
    const canEmail = answered && !!m.email;
    // Unknown counts as usable: the script is only attempted when the panel
    // opens, and until then the worker's word is the best answer there is.
    // A client id is part of the offer, not a detail of it: Google's script
    // needs the id to draw its button, so google:true without one leaves a
    // panel with a title, a promise and nothing to press. That is a deploy
    // with no method, and it says so.
    const hasGoogle = answered && !!m.google && !!m.googleClientId;
    const canGoogle = hasGoogle && account.googleReady !== false;
    return {
      configured,
      checking: configured && !m,
      unreachable: configured && !!m && m.ok === false,
      blocked: hasGoogle && account.googleReady === false && !canEmail,
      canEmail,
      canGoogle,
      offered: configured && (canEmail || canGoogle)
    };
  }

  /**
   * Where focus lands when the account panel opens. It has to name a control
   * that is actually on screen in each of the states above, or the focus trap
   * activates with focus on the body.
   * @param {boolean} signedIn Whether somebody is signed in.
   * @returns {string} A selector.
   */
  function accountInitialFocus(signedIn) {
    if (signedIn) return "#account-close";
    const offer = accountSignIn();
    // Nothing to lead with yet, and the QA disclosure is closed in this state,
    // so the close button is the only honest target.
    if (offer.checking) return "#account-close";
    // Every other state that offers nothing opens the disclosure, so the trap
    // has a real control to land on; the fall-through below picks it up.
    const form = $("#account-signin");
    if (form && !form.hidden) {
      // Google draws its button in its own iframe, which is no use as a target.
      return offer.canEmail ? "#account-email" : "#account-close";
    }
    // Nothing public to sign in with: the retry control is the real one, and
    // focus must not land in the staff form, which is what used to happen.
    const retry = $("#account-retry-row");
    if (retry && !retry.hidden) return "#account-retry";
    return "#account-close";
  }

  function refreshAccountUI() {
    const A = window.VTAuth;
    const account = window.VTAccount?.getState?.() || null;
    const session = A?.current?.() || null;
    const signedIn = !!(account && account.signedIn) || !!session;
    const out = $("#account-logged-out");
    const inn = $("#account-logged-in");
    paintAccountLedes(signedIn);
    const admin = $("#admin-panel");
    const who = $("#account-who");
    const btnAcc = $("#btn-account");

    if (btnAcc) paintAccountDoor(btnAcc, account, session);
    if (!out || !inn) return;

    // Signed out: offer real sign-in when an operator has wired the worker up,
    // and say so plainly when they have not, rather than showing a form that
    // cannot work.
    const offer = accountSignIn();
    paintSignInStates(offer);
    paintSignInControls(offer);
    paintAccountOffer(account, offer, signedIn);
    paintStaffLogin(offer);

    if (!signedIn) {
      showSignedOutPanel(out, inn, admin);
      return;
    }

    out.hidden = true;
    inn.hidden = false;
    paintAccountWho(who, account, session);
    paintAccountPlanAndSync(account);
    paintOwnerQuestion(account);
    paintAccountTrial(account);
    paintAccountTools(account);
    paintStaffAdmin(A, session, admin);
  }

  /** The account panel's lede and title, Start's step 3 and Historial's lede, each worded for signed in or out. */
  function paintAccountLedes(signedIn) {
    // "Entra para guardar tu progreso" stayed on screen after signing in, so the
    // panel asked for something already done.
    const sub = $("#account-sub");
    // Signed out with a sign-in on offer, the heading already says "Guarda tu
    // progreso" and the offer line says what the account costs, so the lede
    // only adds what neither says: practising never needs one.
    if (sub) {
      sub.textContent = signedIn
        ? tt("auth.subSignedIn")
        : accountSignIn().offered
          ? tt("auth.subOffered")
          : tt("auth.sub");
    }
    // Two places told a signed-in person their progress stays in this browser,
    // which stopped being true the moment they signed in.
    const step3 = $("#start-step3-sub");
    if (step3) {
      step3.textContent = signedIn
        ? tt("start.step3subSignedIn")
        : accountSignIn().offered
          ? tt("start.step3subOffer")
          : tt("start.step3sub");
    }
    const histSub = $("#history-sub");
    if (histSub) histSub.textContent = signedIn ? tt("history.subSignedIn") : tt("history.sub");
    // The heading said "Cuenta" — the same defect the header button had, one
    // layer down: a room, not a reason. Signed out it names what you get.
    const title = $("#account-title");
    if (title) title.textContent = signedIn ? tt("auth.title") : tt("auth.titleOut");
  }

  /** The header's account button: "Entrar" signed out; signed in, your initial in a circle and your name. */
  function paintAccountDoor(btnAcc, account, session) {
    // Signed out, this is the only door into accounts, so it is named for the
    // act and not for the room: "Cuenta" is a destination nobody who has no
    // account has a reason to press. Signed in it becomes who you are, which
    // is what tells you at a glance that you are.
    //
    // Signed in, a bare name read as a label rather than a button, and it
    // could be any length ("pablo.illescas.buendia") on a phone row that has
    // none to spare. So it is drawn as an account button everywhere: your
    // initial in a circle, the name beside it where there is room (CSS hides
    // the name on phones). The accessible name starts with the name.
    const who = accountDoorName(account, session);
    btnAcc.classList.toggle("is-signed-in", !!(who || (account && account.signedIn)));
    if (who || (account && account.signedIn) || session) {
      const name = who || tt("nav.account");
      const initial = (name.trim()[0] || "?").toLocaleUpperCase();
      btnAcc.replaceChildren();
      const dot = document.createElement("span");
      dot.className = "door-avatar";
      dot.setAttribute("aria-hidden", "true");
      dot.textContent = initial;
      const label = document.createElement("span");
      label.className = "door-name";
      label.textContent = name;
      btnAcc.append(dot, label);
      btnAcc.title = tt("nav.accountTitle");
      btnAcc.setAttribute("aria-label", tt("nav.accountNamed", { name }));
    } else {
      btnAcc.textContent = tt("nav.signIn");
      btnAcc.title = tt("nav.signInTitle");
      // The visible word leads the accessible name (WCAG 2.5.3).
      btnAcc.setAttribute("aria-label", btnAcc.title);
    }
  }

  /** The name the account button shows: the given name, else the address's local part, else the staff username. */
  function accountDoorName(account, session) {
    // A Google name is a full name ("Maria Fernanda de la Torre"); the
    // header only needs the given name. Without one, the address's local part.
    const acc = account && account.signedIn && account.account ? account.account : null;
    return acc
      ? ((acc.displayName || "").trim().split(/\s+/)[0] || (acc.email || "").split("@")[0])
      : session
        ? session.username.split(".")[0]
        : "";
  }

  /** Which signed-out state the account panel draws: the sign-in, checking, offline, blocked or switched off. */
  function paintSignInStates(offer) {
    const signIn = $("#account-signin");
    const unconfigured = $("#account-unconfigured");
    // Exactly one of the four states is drawn, and which one is the whole point
    // of accountSignIn(): a deploy with neither an email provider nor a Google
    // client can take nobody's sign-in, and showing the form anyway means
    // typing an address and being told afterwards that it cannot be sent.
    const hasRealSignIn = offer.offered;
    if (signIn) signIn.hidden = !hasRealSignIn;
    const checking = $("#account-checking");
    if (checking) checking.hidden = !offer.checking;
    const offline = $("#account-offline");
    if (offline) offline.hidden = !offer.unreachable;
    const blocked = $("#account-signin-blocked");
    if (blocked) blocked.hidden = !offer.blocked;
    paintPayAnyway(offer);
    if (unconfigured) {
      unconfigured.hidden =
        hasRealSignIn || offer.checking || offer.unreachable || offer.blocked;
    }
  }

  /**
   * VG-88 in the real order of events: whether this browser can sign in is
   * only learned when this panel tries Google's script, so the first press
   * always lands here. Where it then cannot (Google refused, no emailed
   * codes) and the plan has a link, the panel says the payment can go ahead
   * in this browser and offers it, instead of ending at "could not load".
   */
  function paintPayAnyway(offer) {
    const box = $("#account-pay-anyway");
    if (!box) return;
    const want = payAfterSignIn;
    const show = !!(want && offer.blocked && window.VTBilling?.checkoutUrl?.(want.plan, want.rail));
    // The "sign in first" toast that sent them here says the opposite of this
    // offer, and sat over the panel's first lines: gone once the offer shows.
    if (show && box.hidden) hideToast();
    box.hidden = !show;
    // Without an account the panel's Manage button is never theirs, so the
    // offer says, before they pay, how to cancel on the rail the link pays on.
    // The key goes on the element, so a change of language keeps these words.
    const said = box.querySelector("p");
    if (show && said) {
      const B = window.VTBilling;
      // The rail the link pays on is the one checkoutUrl read it from: the
      // press's own, else the region's.
      const key = payAnywayKey(String(want.rail || B.preferredRail?.(B.detectRegion?.()) || ""));
      said.setAttribute("data-i18n", key);
      said.textContent = tt(key);
    }
  }

  /**
   * The pay-without-account offer for the rail the link pays on: with how to
   * cancel on Creem or on Mercado Pago. By rail, not by the link's host,
   * because a rail has more hosts than one: Mercado Pago's short links
   * (mpago.la) and its other countries' sites are its links too.
   */
  function payAnywayKey(rail) {
    if (rail === "creem") return "auth.payWithoutAccountCreem";
    if (rail === "mercadopago") return "auth.payWithoutAccountMp";
    return "auth.payWithoutAccount";
  }

  /** Go on to the checkout the "sign in first" press was for. */
  function payAnyway() {
    const want = payAfterSignIn;
    if (!want) return;
    closeAccount();
    // The link is read now, in the money the card would show now. A European
    // who pressed a US$ card before the worker said € can be charged would be
    // sent to the euro link under a price they never saw: the dialog opens
    // again on the price this press would charge instead (VG-85, VG-88).
    if (want.currency && window.VTBilling?.checkoutCurrency?.(want.plan, want.rail) !== want.currency) {
      openPricing();
      toast(tt("pricing.toast.priceCurrencyChanged"), { durationMs: 5200 });
      return;
    }
    const res = window.VTBilling?.startCheckout?.(want.plan, want.rail);
    if (res && res.mode !== "redirect") answerCheckout(res);
  }

  /** The sign-in controls: the email form, the "or" divider between two methods and the retry row. */
  function paintSignInControls(offer) {
    const emailForm = $("#account-email-form");
    if (emailForm) emailForm.hidden = !offer.canEmail;
    // The divider only separates two things. On a Google-only deploy — which is
    // every deploy today — it used to sit under Google's button with nothing
    // beneath it, reading as "or ... " and then stopping.
    const orEl = $("#account-or");
    if (orEl) orEl.hidden = !(offer.canEmail && offer.canGoogle);
    // Asking again is the honest control for every state that cannot offer a
    // sign-in yet: the worker was unreachable, or Google's script was blocked
    // and the visitor has just turned their blocker off. With no worker URL at
    // all there is nothing to ask, so it stays hidden there.
    const retryRow = $("#account-retry-row");
    if (retryRow) {
      retryRow.hidden = !offer.configured || offer.offered || offer.checking;
    }
  }

  /** What the account is for, above the button that makes one, with the trial length the worker names. */
  function paintAccountOffer(account, offer, signedIn) {
    // What the account is for, above the button that makes one. Only where a
    // sign-in can really be performed: promising a free trial beside a notice
    // saying sign-in is off would be the worst of both.
    const offerLine = $("#account-offer");
    if (offerLine) {
      offerLine.hidden = !offer.offered || signedIn;
      if (!offerLine.hidden) {
        const days = Number(account && account.trialDays);
        offerLine.textContent = days > 0
          ? tt("auth.offer", { n: String(days) })
          : tt("auth.offerNoTrial");
      }
    }
  }

  /** The internal staff login: never opened for anybody, and on a deploy with accounts shown only to staff who ask. */
  function paintStaffLogin(offer) {
    // The internal staff login is never opened for anybody. It used to expand
    // itself whenever no public sign-in could be offered, on the reasoning that
    // it was then the only way in — but it is not a way in for the person
    // looking at it. Three of the five signed-out states put an ordinary
    // visitor in front of a Usuario/Contraseña form, with focus inside it, as
    // the single thing on the panel they could touch. It stays shut, and those
    // states get the retry control above instead.
    const internal = document.querySelector(".account-internal");
    if (internal && internal.dataset.autoOpen === "1") {
      internal.open = false;
      internal.dataset.autoOpen = "";
    }
    // Closed was not enough. On the live site, which has a real sign-in, a
    // visitor still saw "Acceso interno" under the Google button: a second way
    // in, whose form's button says "Entrar" like the header's door. It is a
    // staff tool, so on a deploy with accounts it only appears for staff who
    // ask for it (index.html?staff or #staff). A deploy with no worker at all
    // keeps it, because there it is the only way QA gets in.
    if (internal) {
      let staffAsked = false;
      try {
        staffAsked = new URLSearchParams(location.search).has("staff") || location.hash === "#staff";
      } catch {
        /* ignore */
      }
      internal.hidden = offer.configured && !staffAsked;
    }
  }

  /** Signed out: the sign-in half of the panel, with both admin tools hidden. */
  function showSignedOutPanel(out, inn, admin) {
    out.hidden = false;
    inn.hidden = true;
    if (admin) admin.hidden = true;
    const serverAdmin = $("#account-admin");
    if (serverAdmin) serverAdmin.hidden = true;
  }

  /** Who is signed in: the account's address, or the staff session's name and role. */
  function paintAccountWho(who, account, session) {
    if (who) {
      if (account && account.signedIn && account.account) {
        who.textContent = tt("auth.signedInAs", { email: account.account.email });
      } else if (session) {
        who.textContent = tt("auth.welcome", {
          name: session.displayName || session.username,
          role: session.role
        });
      } else {
        // Signed in, but /v1/me has not said who: no line rather than the
        // previous person's.
        who.textContent = "";
      }
      who.hidden = !who.textContent;
    }
  }

  /** The signed-in account's plan line and the line saying when its progress last synced. */
  function paintAccountPlanAndSync(account) {
    const planEl = $("#account-plan");
    if (planEl) {
      planEl.hidden = !(account && account.signedIn);
      if (account && account.signedIn) planEl.textContent = accountPlanLineFor(account);
    }

    const syncEl = $("#account-sync");
    if (syncEl) {
      const line = accountSyncLine();
      syncEl.hidden = !line;
      syncEl.textContent = line;
    }
  }

  /**
   * This browser holds practice another account saved here: one question,
   * asked before anything is merged or sent (VTSync decides, see ownerState).
   */
  function paintOwnerQuestion(account) {
    const ownerBox = $("#account-other-owner");
    if (ownerBox) {
      const status = window.VTSync?.getStatus?.();
      ownerBox.hidden = !(account && account.signedIn && status && status.otherOwner);
    }
  }

  /** The panel's trial button: only for an account that has never used it, naming the length the worker will give. */
  function paintAccountTrial(account) {
    // The trial is offered only to a signed-in account that has never used it,
    // and never to one whose subscription is still open while Pro is off: a
    // trial would hide that subscription, not end it.
    const trialBtn = $("#btn-account-trial");
    if (trialBtn) {
      trialBtn.hidden = !(
        account &&
        account.signedIn &&
        account.account &&
        !account.account.trialUsed &&
        !(account.entitlement && account.entitlement.pro) &&
        headerPlanState().kind !== "lapsed"
      );
      // Name the length the press will actually give, read from the worker, the
      // same way the Pro dialog's button does. The neutral label is the fallback
      // for a worker that has not said yet; no label may name a month, because
      // the trial is seven days.
      //
      // `account.trialDays` and not `account.methods.trialDays`: the public
      // route answers before anybody signs in and can only report the
      // configured default, while the trial-length test gives this account
      // either seven days or fourteen. The button is where the number is
      // promised, so the promise has to be the one that will be kept.
      const trialDays = Number(account && account.trialDays);
      noteTrialCtaView("panel");
      if (trialDays > 0) {
        // The generic [data-i18n] applier calls t(key) with no params, so a key
        // holding {n} would render the placeholder literally on a language
        // switch. Drop the attribute and own the label here; VTI18n.onChange
        // calls refreshAccountUI(), which is what re-translates it.
        trialBtn.removeAttribute("data-i18n");
        trialBtn.textContent = tt("auth.startTrialDays", { n: String(trialDays) });
      } else {
        trialBtn.setAttribute("data-i18n", "auth.startTrial");
        trialBtn.textContent = tt("auth.startTrial");
      }
    }
  }

  /** The redeem form and sync button for a signed-in account, and the studio's gifting tools for one the worker calls an admin. */
  function paintAccountTools(account) {
    const redeemForm = $("#account-redeem-form");
    if (redeemForm) redeemForm.hidden = !(account && account.signedIn);
    const syncBtn = $("#btn-account-sync");
    if (syncBtn) syncBtn.hidden = !(account && account.signedIn);

    // Studio gifting tools, for an account the worker itself calls an admin.
    const serverAdmin = $("#account-admin");
    if (serverAdmin) {
      serverAdmin.hidden = !(account && account.account && account.account.role === "admin");
    }
  }

  /** The staff admin panel and its user list, for a staff session with the admin role. */
  function paintStaffAdmin(A, session, admin) {
    if (admin) {
      admin.hidden = !session || session.role !== "admin";
      if (session && session.role === "admin") {
        const list = $("#admin-user-list");
        if (list && A.listPublicUsers) {
          list.innerHTML = A.listPublicUsers()
            .map(
              (u) =>
                `<li><code>${A.escapeHtml(u.username)}</code> · ${A.escapeHtml(u.role)} · ${A.escapeHtml(u.displayName || "")}</li>`
            )
            .join("");
        }
      }
    }
  }

  /**
   * Draw Google's sign-in button into the panel, if this deploy has one to draw.
   *
   * Called on every open, and again after signing out: the button lives in
   * Google's own iframe and signing out tears it down, so a panel that was only
   * ever mounted on open was left with no way back in — the person had to close
   * the modal and reopen it. Drawing happens here and not on page load because
   * loading Google's script is an off-origin request, and a visitor who only
   * practises must never make one.
   */
  function mountGoogleButton() {
    const slot = $("#account-google");
    if (!slot) return;
    if (!window.VTAccount?.isConfigured?.() || window.VTAccount.getState().signedIn) return;
    window.VTAccount.renderGoogleButton(slot, {
      onResult: (res) => {
        // Google's rendered button gives no press callback, so the earliest
        // moment we can see is the credential coming back. For Google, therefore,
        // signin_start means "returned from Google", not "pressed it", and the
        // start-to-outcome ratio is always 1. The press-but-never-return case is
        // invisible here; what covers the common cause of it is
        // account_panel_open with state "blocked", which counts the browsers
        // where Google's script would not load at all.
        trackFunnel("signin_start", { method: "google" });
        if (res && res.ok) {
          trackFunnel("signin_success", { method: "google" });
          toast(tt("auth.toast.in"));
          refreshAccountUI();
          updateBillingChrome();
        } else if (res) {
          trackFunnel("signin_fail", { method: "google", reason: funnelReason(res.reason) });
          accountErrorFor(res.reason);
        }
      }
    }).then(() => {
      // Whether the divider belongs on screen is a question about which methods
      // exist, not about whether Google's button drew, so one place decides it.
      refreshAccountUI();
    });
  }

  /**
   * Signed in but never told who: the /v1/me at load was missed (offline, a
   * restart). Ask again now that somebody is looking, or this panel keeps
   * saying nothing about who is signed in, and "Plan gratis" under a header
   * that says Pro.
   */
  function askWhoIsSignedIn() {
    const acctNow = window.VTAccount?.getState?.();
    if (acctNow && acctNow.signedIn && !acctNow.account) {
      Promise.resolve(window.VTAccount.refresh?.())
        .then(() => refreshAccountUI())
        .catch(() => {});
    }
  }

  function openAccount() {
    const modal = $("#account-modal");
    if (!modal) return;
    const opener = document.activeElement;
    refreshAccountUI();
    const err = $("#login-error");
    if (err) {
      err.hidden = true;
      err.textContent = "";
    }
    accountError(null);
    // Opening this panel is the deliberate act that lets us ask the worker what
    // it offers; nothing is asked on page load, so a visitor who only practises
    // never touches it. The answer redraws the panel through onChange.
    const asking = window.VTAccount?.ensureMethods?.();
    mountGoogleButton();
    askWhoIsSignedIn();
    // What the visitor ends up looking at is the state worth counting, and on
    // the first open of a page load that is not knowable yet: nothing probes
    // /v1/auth/methods before this, so accountPanelState() would read "checking"
    // for nearly every first open and "offered" would barely appear. Waiting on
    // the same answer the panel waits on is what makes the histogram mean
    // something. `panel:open` keeps it one reading per load, so the states
    // cannot outnumber the browsers that opened the panel.
    const noteOpen = () =>
      trackFunnel("account_panel_open", { state: accountPanelState() }, "panel:open");
    Promise.resolve(asking).catch(() => null).then(noteOpen);
    // A floor, in case that answer never comes: `panel:open` means whichever of
    // the two lands first is the only one counted, so a worker that hangs leaves
    // a "checking" record rather than no record at all.
    setTimeout(noteOpen, 1500);
    modal.hidden = false;
    // Same reason as the Pro dialog: refreshAccountUI() has already run with the
    // panel hidden.
    noteTrialCtaView("panel");
    document.body.classList.add("account-open");
    const signedIn = !!window.VTAuth?.isLoggedIn?.() || !!window.VTAccount?.getState?.().signedIn;
    window.VTFocusTrap?.activate(modal, {
      initialFocus: accountInitialFocus(signedIn),
      returnFocus: opener
    });
  }

  function closeAccount() {
    payAfterSignIn = null;
    const modal = $("#account-modal");
    if (modal) {
      modal.hidden = true;
      window.VTFocusTrap?.release(modal);
    }
    document.body.classList.remove("account-open");
  }

  function bindAuth() {
    $("#btn-account")?.addEventListener("click", openAccount);
    $("#account-close")?.addEventListener("click", closeAccount);
    $("#account-pay-anyway-btn")?.addEventListener("click", payAnyway);
    $("#account-modal")?.addEventListener("click", (e) => {
      if (e.target === $("#account-modal")) closeAccount();
    });
    $("#btn-logout")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      // The practice saved a moment ago may still be waiting out the quiet
      // period before it is sent. It belongs to the account that is leaving,
      // so it goes there first, for a few seconds at most; after that this
      // browser holds it, and the next account to sign in is asked about it.
      btn.disabled = true;
      try {
        await Promise.race([
          Promise.resolve(window.VTSync?.flush?.()).catch(() => null),
          new Promise((resolve) => setTimeout(resolve, 3000))
        ]);
      } finally {
        btn.disabled = false;
      }
      // One button, both layers: an internal QA session and a real account can
      // both be live, and "Salir" has to mean signed out of everything.
      window.VTAuth?.logout?.();
      await window.VTAccount?.signOut?.();
      accountError(null);
      toast(tt("auth.toast.out"));
      refreshAccountUI();
      updateBillingChrome();
      // Signing out destroys Google's iframe, so without this the panel the
      // person is still looking at has no way back in.
      mountGoogleButton();
    });
    $("#account-retry")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = tt("auth.retryChecking");
      accountError(null);
      try {
        await window.VTAccount?.refreshMethods?.();
        // The worker may now offer Google, and its script may now load, so the
        // button has to be given another chance to draw.
        mountGoogleButton();
      } finally {
        btn.disabled = false;
        btn.textContent = label;
        refreshAccountUI();
        // Disabling the pressed button dropped focus to the page; put it back on
        // whatever the panel now leads with.
        const next = $(accountInitialFocus(false));
        if (next && next.offsetParent !== null) next.focus({ preventScroll: true });
        else if (btn.offsetParent !== null) btn.focus({ preventScroll: true });
      }
    });
    $("#btn-account-pricing")?.addEventListener("click", () => {
      closeAccount();
      openPricing();
    });
    $("#login-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $("#login-error");
      const user = $("#login-username")?.value || "";
      const pass = $("#login-password")?.value || "";
      if (!window.VTAuth) return;
      const res = await VTAuth.login(user, pass);
      if (!res.ok) {
        if (err) {
          err.hidden = false;
          const map = {
            empty: "auth.err.empty",
            credentials: "auth.err.credentials",
            locked: "auth.err.locked",
            invalid: "auth.err.invalid"
          };
          err.textContent = tt(map[res.error] || "auth.err.credentials");
        }
        return;
      }
      if ($("#login-password")) $("#login-password").value = "";
      toast(tt("auth.toast.in"));
      refreshAccountUI();
      updateBillingChrome();
    });
    $("#admin-force-pro")?.addEventListener("click", () => {
      if (!window.VTAuth?.isAdmin?.()) return;
      window.VTBilling?.activateDemo?.("pro_monthly");
      toast(tt("pricing.toast.demo"));
      updateBillingChrome();
    });
    $("#admin-clear-billing")?.addEventListener("click", () => {
      if (!window.VTAuth?.isAdmin?.()) return;
      if (!window.confirm(tt("auth.confirmClearBilling"))) return;
      window.VTBilling?.clearEntitlement?.();
      updateBillingChrome();
    });
    $("#admin-clear-progress")?.addEventListener("click", () => {
      if (!window.VTAuth?.isAdmin?.()) return;
      // The active profile's record, whole: it used to remove the main
      // profile's three keys whoever was active, and nothing else.
      if (!window.confirm(tt("auth.confirmClearProgress"))) return;
      const done = window.VTStorage?.clearProfileData?.(window.VTStorage.getActiveProfileId?.());
      if (done && !done.ok) return;
      toast(tt("auth.toast.cleared"));
      renderValuePulse();
      renderExerciseList();
      if (state.view === "history") renderHistory();
    });
    window.VTAuth?.onChange?.(() => {
      refreshAccountUI();
      updateBillingChrome();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("#account-modal") && !$("#account-modal").hidden) {
        closeAccount();
      }
    });
    bindAccount();
    refreshAccountUI();
  }

  /** Everything in the account panel that talks to the entitlements worker. */
  function bindAccount() {
    /** Swap between the "enter your email" and "enter the code" steps. */
    function showCodeStep(email) {
      const emailForm = $("#account-email-form");
      const codeForm = $("#account-code-form");
      if (emailForm) emailForm.hidden = true;
      if (codeForm) {
        codeForm.hidden = false;
        codeForm.dataset.email = email;
      }
      accountError(null);
      const resend = $("#account-code-resend");
      if (resend) resend.hidden = true;
      const sent = $("#account-or");
      if (sent) sent.hidden = true;
      const google = $("#account-google");
      if (google) google.hidden = true;
      toast(tt("auth.codeSent", { email }));
      $("#account-code")?.focus();
    }

    function showEmailStep() {
      const emailForm = $("#account-email-form");
      const codeForm = $("#account-code-form");
      if (emailForm) emailForm.hidden = false;
      if (codeForm) codeForm.hidden = true;
      const resend = $("#account-code-resend");
      if (resend) resend.hidden = true;
      const google = $("#account-google");
      if (google) google.hidden = false;
      accountError(null);
    }

    $("#account-email-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = ($("#account-email")?.value || "").trim();
      accountError(null);
      trackFunnel("signin_start", { method: "email" });
      const res = await window.VTAccount?.startEmailSignIn?.(email);
      if (res && res.ok) showCodeStep(email);
      else {
        trackFunnel("signin_fail", { method: "email", reason: funnelReason(res && res.reason) });
        accountErrorFor(res && res.reason);
      }
    });

    $("#account-code-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = $("#account-code-form")?.dataset.email || "";
      const code = ($("#account-code")?.value || "").trim();
      accountError(null);
      const res = await window.VTAccount?.verifyEmailCode?.(email, code);
      if (res && res.ok) {
        trackFunnel("signin_success", { method: "email" });
        if ($("#account-code")) $("#account-code").value = "";
        showEmailStep();
        toast(tt("auth.toast.in"));
        refreshAccountUI();
        updateBillingChrome();
      } else {
        trackFunnel("signin_fail", { method: "email", reason: funnelReason(res && res.reason) });
        accountErrorFor(res && res.reason);
        // A burned code stays burned: the only way on is a new one, so the
        // step offers it where the message is.
        const resend = $("#account-code-resend");
        if (resend) resend.hidden = !(res && (res.reason === "too_many_attempts" || res.reason === "no_code"));
      }
    });

    $("#account-code-back")?.addEventListener("click", showEmailStep);

    $("#account-code-resend")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const email = $("#account-code-form")?.dataset.email || "";
      btn.disabled = true;
      try {
        const res = await window.VTAccount?.startEmailSignIn?.(email);
        if (res && res.ok) {
          if ($("#account-code")) $("#account-code").value = "";
          showCodeStep(email);
        } else {
          accountErrorFor(res && res.reason);
        }
      } finally {
        btn.disabled = false;
      }
    });

    // This browser holds practice another account saved here. Neither choice
    // sends anything before it is made (see ownerState in sync.js).
    $("#btn-owner-add")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      accountError(null);
      try {
        const res = await window.VTSync?.addDeviceToAccount?.();
        if (res && res.ok) toast(tt(ownerDoneKey(res, "auth.ownerAdded")));
        else if (res) accountErrorFor(res.reason);
      } finally {
        btn.disabled = false;
        refreshAccountUI();
      }
    });
    $("#btn-owner-mine")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      accountError(null);
      try {
        const res = await window.VTSync?.useAccountOnly?.();
        if (res && res.ok) toast(tt(ownerDoneKey(res, "auth.ownerMineDone")));
        else if (res) accountErrorFor(res.reason);
      } finally {
        btn.disabled = false;
        refreshAccountUI();
        showSyncedRecord();
      }
    });

    $("#btn-account-trial")?.addEventListener("click", async () => {
      trackFunnel("trial_click", { where: "panel" });
      const res = await window.VTAccount?.startTrial?.();
      if (res && res.ok) {
        trackFunnel("trial_result", { outcome: "started", where: "panel", kind: "account" });
        // `trial_result` fires on every outcome and a metric counts an event
        // rather than reading its props, so "started" needs an event of its
        // own to be measurable. It is a guardrail of the trial-length test.
        trackFunnel("trial_started", { where: "panel", kind: "account" });
        toast(tt("pricing.toast.trialStarted", { n: res.days ?? "" }));
        refreshAccountUI();
        updateBillingChrome();
      } else {
        trackFunnel("trial_result", {
        outcome: funnelReason(res && res.reason),
        where: "panel",
        kind: "account"
      });
        accountErrorFor(res && res.reason);
      }
    });

    $("#account-redeem-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = ($("#account-redeem-code")?.value || "").trim();
      accountError(null);
      const res = await window.VTAccount?.redeem?.(code);
      if (res && res.ok) {
        if ($("#account-redeem-code")) $("#account-redeem-code").value = "";
        toast(tt("auth.redeemed", { days: res.days ?? "" }));
        refreshAccountUI();
        updateBillingChrome();
      } else {
        accountErrorFor(res && res.reason);
      }
    });

    $("#btn-account-sync")?.addEventListener("click", async () => {
      const res = await window.VTSync?.syncNow?.();
      refreshAccountUI();
      // Waiting for the answer to the question above is not a failure.
      if (res && !res.ok && res.reason !== "other_owner") accountErrorFor(res.reason);
    });

    function giftResult(text) {
      const el = $("#gift-result");
      if (!el) return;
      el.hidden = !text;
      el.textContent = text || "";
    }

    $("#gift-grant-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = ($("#gift-grant-email")?.value || "").trim();
      const days = Number($("#gift-grant-days")?.value || 30);
      const note = ($("#gift-grant-note")?.value || "").trim();
      const res = await window.VTAccount?.request?.("POST", "/v1/admin/grants", { email, days, note });
      if (res && res.ok) {
        giftResult(tt("auth.giftGranted", { days, email }));
        if ($("#gift-grant-email")) $("#gift-grant-email").value = "";
        if ($("#gift-grant-note")) $("#gift-grant-note").value = "";
      } else {
        giftResult(tt(ACCOUNT_ERROR_KEYS[res?.data?.reason] || "auth.err.generic"));
      }
    });

    $("#gift-code-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const days = Number($("#gift-code-days")?.value || 30);
      const maxRedemptions = Number($("#gift-code-uses")?.value || 1);
      const res = await window.VTAccount?.request?.("POST", "/v1/admin/gift-codes", {
        days,
        maxRedemptions
      });
      if (res && res.ok && res.data?.giftCode) {
        giftResult(tt("auth.giftMinted", { code: res.data.giftCode.code }));
        renderGiftCodes();
      } else {
        giftResult(tt(ACCOUNT_ERROR_KEYS[res?.data?.reason] || "auth.err.generic"));
      }
    });

    /** List the codes an admin has minted, newest first. */
    async function renderGiftCodes() {
      const list = $("#gift-list");
      if (!list) return;
      const res = await window.VTAccount?.request?.("GET", "/v1/admin/gift-codes", null);
      if (!res || !res.ok) return;
      const esc = window.VTAuth?.escapeHtml || ((v) => String(v ?? ""));
      list.innerHTML = (res.data?.giftCodes || [])
        .map((g) => {
          const state = g.revokedAt
            ? tt("auth.giftRevoked")
            : `${g.redeemedCount}/${g.maxRedemptions}`;
          return `<li><code>${esc(g.code)}</code> · ${esc(String(g.days))}d · ${esc(state)}</li>`;
        })
        .join("");
    }

    $("#ab-results-load")?.addEventListener("click", renderAbResults);
    $("#funnel-load")?.addEventListener("click", renderFunnel);

    /**
     * The account and trial funnel for an admin: one proportion per step with
     * its 95% Wilson interval, conditional on the step before it, plus what
     * people actually saw when the account panel opened.
     *
     * Deliberately not a comparison between arms. At a 2% baseline a 20%
     * relative lift needs about 21,000 browsers per arm, which this site will
     * not see; a single proportion finds a step nobody gets through with about
     * thirty visitors. The margin is shown on every row so a small count reads
     * as a small count, and the note under the table says what the method
     * cannot do. Every number comes from the worker.
     */
    async function renderFunnel() {
      const box = $("#funnel-results");
      if (!box) return;
      const esc = window.VTAuth?.escapeHtml || ((v) => String(v ?? ""));
      box.hidden = false;
      box.textContent = tt("funnel.loading");
      const res = await window.VTAccount?.request?.("GET", "/v1/admin/funnel", null);
      if (!res || !res.ok || !res.data) {
        box.textContent = tt("funnel.error");
        return;
      }
      const data = res.data;
      const locale = window.VTI18n?.lang === "en" ? "en-GB" : "es-PE";
      const count = (v) => Number(v || 0).toLocaleString(locale);
      const pct = (v) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(1)} %`);
      if (!data.browsers) {
        box.innerHTML = `<p class="muted">${esc(tt("funnel.empty"))}</p>`;
        return;
      }
      const label = (step) => {
        const key = `funnel.step.${step.step}`;
        const translated = tt(key);
        // The worker sends an English label; use it only where no translation
        // exists, rather than showing a raw key.
        return translated === key ? step.label || step.step : translated;
      };
      const rows = (data.steps || [])
        .map((st) => {
          const range = st.rate === null ? "–" : `${pct(st.lo)} – ${pct(st.hi)}`;
          return `<tr><td>${esc(label(st))}</td><td>${count(st.browsers)}</td><td>${st.of === null ? "–" : count(st.of)}</td><td>${esc(pct(st.rate))}</td><td class="muted">${esc(range)}</td></tr>`;
        })
        .join("");
      const states = Object.entries(data.panelStates || {})
        .filter(([, n]) => Number(n) > 0)
        .map(([key, n]) => {
          const cap = key.charAt(0).toUpperCase() + key.slice(1);
          return `<li>${esc(tt(`funnel.state${cap}`))}: <strong>${count(n)}</strong></li>`;
        })
        .join("");
      // Every branch of both trial buttons ends in a trial_result, so the step's
      // rate says nothing and this list is where the leak shows: "we asked them
      // to sign in first" is a press that worked and still did not start a trial.
      const outcomes = (data.trialOutcomes || [])
        .filter((o) => Number(o.browsers) > 0)
        .map((o) => {
          const key = `funnel.outcome.${o.outcome}`;
          const name = tt(key) === key ? o.outcome : tt(key);
          return `<li>${esc(name)}: <strong>${count(o.browsers)}</strong></li>`;
        })
        .join("");
      box.innerHTML = `
        <p class="muted">${esc(tt("funnel.window", { n: String(data.window?.days ?? ""), browsers: count(data.browsers) }))}</p>
        <div class="ab-table-wrap">
          <table class="ab-table">
            <thead><tr>
              <th>${esc(tt("funnel.stepHead"))}</th>
              <th>${esc(tt("funnel.nHead"))}</th>
              <th>${esc(tt("funnel.ofHead"))}</th>
              <th>${esc(tt("funnel.rateHead"))}</th>
              <th>${esc(tt("funnel.rangeHead"))}</th>
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        ${states ? `<p class="muted">${esc(tt("funnel.states"))}</p><ul class="admin-user-list">${states}</ul>` : ""}
        ${outcomes ? `<p class="muted">${esc(tt("funnel.outcomes"))}</p><ul class="admin-user-list">${outcomes}</ul>` : ""}
        <p class="muted">${esc(tt("funnel.note"))}</p>
      `;
    }

    /**
     * A/B results for an admin: how events are arriving, exposures per arm,
     * where each test stands against its plan, the preset metrics with 95%
     * intervals, and the warnings that mean "do not read this yet". The
     * numbers and verdicts come from the worker; nothing is computed here.
     * Differences and p-values appear only once the worker says the plan is
     * met (horizon.reached): until then the arms' own counts, and the date.
     */
    async function renderAbResults() {
      const box = $("#ab-results");
      if (!box) return;
      const esc = window.VTAuth?.escapeHtml || ((v) => String(v ?? ""));
      box.hidden = false;
      box.textContent = tt("ab.loading");
      const list = await window.VTAccount?.request?.("GET", "/v1/admin/experiments", null);
      if (!list || !list.ok) {
        box.textContent = tt("ab.error");
        return;
      }
      const locale = window.VTI18n?.lang === "en" ? "en-GB" : "es-PE";
      const count = (v) => Number(v || 0).toLocaleString(locale);
      const date = (sec) => new Date(sec * 1000).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
      const pct = (v) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(1)} %`);
      const num = (v) => (v === null || v === undefined ? "–" : v.toFixed(2));
      const pval = (p) => (p === null || p === undefined ? "p = –" : p < 0.001 ? "p < 0.001" : `p = ${p.toFixed(3)}`);
      const parts = [ingestHtml(list.data?.ingest, { esc, count, date })];
      const all = list.data?.experiments || [];
      const live = all.filter((x) => (x.arms || []).length);
      if (!live.length) {
        parts.push(`<p class="muted">${esc(tt("ab.none"))}</p>`);
        box.innerHTML = parts.join("");
        return;
      }
      for (const x of live) {
        const res = await window.VTAccount.request(
          "GET",
          `/v1/admin/experiments/results?experiment=${encodeURIComponent(x.experiment)}`,
          null
        );
        const d = res && res.ok ? res.data : null;
        let html = `<section class="ab-exp"><h5><code>${esc(x.experiment)}</code></h5>`;
        if (!d) {
          parts.push(`${html}<p class="muted">${esc(tt("ab.error"))}</p></section>`);
          continue;
        }
        // An older worker sends no horizon; treat it as open, as it was.
        const h = d.horizon || { reached: true };
        if (h.nPerArm) html += `<p class="muted">${esc(tt("ab.plan", { n: count(h.nPerArm), days: h.minDays }))}</p>`;
        if (h.reached) {
          if (h.readyAt) html += `<p class="ab-plan">${esc(tt("ab.ready", { date: date(h.readyAt) }))}</p>`;
        } else {
          const when = !h.readyAt
            ? tt("ab.readyUnknown")
            : tt(h.estimated ? "ab.readyAround" : "ab.readyOn", { date: date(h.readyAt) });
          html += `<p class="ab-plan">${esc(tt("ab.tooEarly", { have: count(h.counted), n: count(h.nPerArm) }))} ${esc(when)}</p>`;
        }
        // The split check is shown every time, flagged or not.
        if (d.srm?.flagged) html += `<p class="ab-warn">${esc(tt("ab.srm", { p: pval(d.srm.p) }))}</p>`;
        else if (d.srm && d.srm.p !== null && d.srm.p !== undefined) html += `<p class="muted">${esc(tt("ab.srmOk", { p: pval(d.srm.p) }))}</p>`;
        for (const e of d.eventMix?.events || []) {
          if (!e.flagged) continue;
          html += `<p class="ab-warn">${esc(tt(e.reason === "missing" ? "ab.mixMissing" : "ab.mixDiffers", { event: e.event, p: pval(e.p) }))}</p>`;
        }
        if (h.reached && d.readMe === "small_sample") html += `<p class="muted">${esc(tt("ab.small"))}</p>`;
        for (const m of d.metrics || []) {
          const share = m.kind === "share";
          const role = tt(m.role === "primary" ? "ab.primary" : "ab.guardrail");
          html += `<p class="ab-metric">${esc(tt(share ? "ab.metric.share" : "ab.metric.days", { role, event: m.event, from: m.from, to: m.to }))}</p>`;
          if (!(m.arms || []).length) {
            html += `<p class="muted">${esc(tt("ab.immature", { to: m.to }))}</p>`;
            continue;
          }
          const exposed = Object.fromEntries((d.exposed || []).map((a) => [a.variant, a.n]));
          const rows = m.arms
            .map((a) => {
              const val = share ? pct(a.rate) : num(a.mean);
              const ci = share ? `${pct(a.lo)}–${pct(a.hi)}` : `${num(a.lo)}–${num(a.hi)}`;
              return `<tr><td><code>${esc(a.variant)}</code></td><td>${esc(count(exposed[a.variant] ?? a.n))} · ${esc(count(a.n))}</td><td>${esc(val)} <span class="ab-ci">(${esc(ci)})</span></td></tr>`;
            })
            .join("");
          html += `<div class="ab-table-wrap"><table class="ab-table"><thead><tr><th>${esc(tt("ab.arm"))}</th><th>${esc(tt("ab.exposed"))}</th><th>${esc(tt("ab.value"))}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
          for (const c of m.comparisons || []) {
            const fmt = (v) => (v === null || v === undefined ? "–" : share ? `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)} pts` : `${v >= 0 ? "+" : ""}${v.toFixed(2)}`);
            html += `<p class="ab-diff">${esc(tt("ab.diff", { variant: c.variant, vs: c.vs, diff: fmt(c.diff), lo: fmt(c.lo), hi: fmt(c.hi), p: pval(c.p) }))}</p>`;
          }
        }
        parts.push(`${html}</section>`);
      }
      box.innerHTML = parts.join("");
    }

    /**
     * One line on how events are arriving: the client posts no-cors and never
     * sees a refusal, so a wrong origin or a stuck limit shows up here or
     * nowhere.
     */
    function ingestHtml(ingest, { esc, count, date }) {
      if (!ingest) return "";
      const t = ingest.totals || {};
      const sum = (keys) => keys.reduce((n, k) => n + (Number(t[k]) || 0), 0);
      const dropped = sum(["unknown_event", "bad_cid", "not_an_object"]);
      // `daily_capped` is an event-level reason too, and it is deliberately NOT
      // in that sum: those three are events this worker could not read, and a
      // capped one is an event it could read and chose not to store because the
      // day's D1 write allowance was nearly gone. Summing them would put the
      // one condition an operator has to act on inside a number labelled "mal
      // formados", which sends them hunting a client bug. It is counted and
      // named on its own below, and it colours the line.
      const capped = Number(t.daily_capped) || 0;
      // Every request-level reason the worker counts (INGEST_REASONS.request in
      // workers/entitlements/src/events.js) except "forget", which is a deletion
      // asked for rather than a batch turned away. eu_no_consent was missing
      // here, so batches refused for want of an EEA answer vanished from the
      // readout: accepted did not move, refused did not move, and the numbers
      // simply did not add up to what was posted. tests/accounts.spec.js checks
      // this list and the other two here against the worker's.
      const refusedKeys = [
        "origin_not_allowed",
        "rate_limited",
        "opted_out",
        "automated",
        "body_too_large",
        "bad_request",
        "eu_no_consent"
      ];
      const refused = sum(refusedKeys);
      if (!t.accepted && !dropped && !refused && !capped) return `<p class="muted ab-ingest">${esc(tt("ab.ingestNone"))}</p>`;
      let line = tt("ab.ingest", { accepted: count(t.accepted), dropped: count(dropped), refused: count(refused) });
      const reasons = refusedKeys.filter((k) => t[k]).map((k) => `${k} ${count(t[k])}`);
      if (reasons.length) line += ` ${tt("ab.ingestReasons", { list: reasons.join(", ") })}`;
      // What became of the exposures among the events kept
      // (INGEST_REASONS.exposure), so they are in neither sum above. Without them
      // the panel showed fewer exposed browsers than arrived and nothing said why.
      const exposures = ["exposure_new", "exposure_recovered", "exposure_unregistered", "exposure_capped"]
        .filter((k) => t[k])
        .map((k) => `${k} ${count(t[k])}`);
      if (exposures.length) line += ` ${tt("ab.ingestExposures", { list: exposures.join(", ") })}`;
      if (capped) line += ` ${tt("ab.ingestCapped", { n: count(capped) })}`;
      if (ingest.lastAcceptedAt) line += ` ${tt("ab.ingestLast", { when: date(ingest.lastAcceptedAt) })}`;
      // A wrong origin or a stuck limit is a broken pipeline; opted-out,
      // automated and eu_no_consent refusals are the system working, so they are
      // named above but must not colour the line — a site with EEA visitors who
      // have not answered would otherwise read as broken for ever. A capped
      // exposure (one address over its daily allowance: a school, an office) is
      // only recorded if that browser comes back another day, so it can skew
      // who is counted. An unregistered one is forged traffic or a site and
      // worker deployed out of step, the registry doing its job, so it is named
      // but not coloured. A capped *event* does colour it: unlike the others it
      // is data already lost, and the remedy is Pablo's (raise EVENTS_DAILY_CAP
      // on the paid plan, or send fewer events), so a quiet readout would be a
      // decision taken by silence.
      const broken = sum(["origin_not_allowed", "rate_limited", "exposure_capped"]) > 0 || capped > 0;
      return `<p class="${broken ? "ab-warn" : "muted"} ab-ingest">${esc(line)}</p>`;
    }

    watchAccountChanges();
  }

  /** Redraw the panel, the header and the home card whenever the account or its synced record changes. */
  function watchAccountChanges() {
    window.VTAccount?.onChange?.(() => {
      refreshAccountUI();
      updateBillingChrome();
      // Signing in is the moment the plan becomes known, and the home card
      // carries the same claim as the header. Without this it kept whatever it
      // said before the visitor signed in, which was "Gratis".
      renderValuePulse();
    });
    window.VTSync?.onChange?.(() => refreshAccountUI());
    // Whatever started the sync: signing in, a save, the panel's sync button.
    window.VTSync?.onDataChange?.(() => showSyncedRecord());
  }

  /**
   * What to say when a claim comes back. A Mercado Pago subscription still
   * waiting is the normal case for about an hour: the worker signs only once
   * the first charge has gone through (VG-84), and Mercado Pago takes it
   * "approximately one hour" after the card is authorised. "We can't confirm
   * the payment; if you were charged, contact support" would alarm a buyer
   * who has nothing wrong, so that rail says how long to expect instead. One
   * whose charge Mercado Pago turned down (the worker's 402 "declined") is
   * told so, and to check the card, not to wait. Both are long, so they stay
   * up for the toast's own reading rate (about 20 characters a second).
   *
   * A final answer (js/billing.js claimLicense marks it `terminal`) was told
   * "Seguimos reintentando", the opposite of what had happened (F14): a
   * payment the provider calls inactive is said to be so, with the two ways
   * on; one the worker cannot find asks for the receipt and not for a second
   * payment, since the purchase may be real. A subscription the provider
   * holds (402 "suspended") is told it is on hold; anything else is told
   * what the page will actually do, and until when.
   */
  function claimToast(res, mp) {
    const reason = res?.reason;
    if (res?.ok) return ["pricing.toast.verifyOk", 3600];
    if (claimStoppedForGood(res)) return ["pricing.toast.verifyStopped", 12000];
    if (mp && reason === "pending") return ["pricing.toast.verifyPendingMp", 9000];
    if (mp && reason === "declined") return ["pricing.toast.verifyDeclinedMp", 12000];
    if (res?.terminal) {
      return reason === "inactive" ? ["pricing.toast.verifyInactive", 12000] : ["pricing.toast.verifyNotFound", 9000];
    }
    if (reason === "suspended") return ["pricing.toast.verifySuspended", 12000];
    return ["pricing.toast.verifyFailed", 12000];
  }

  /**
   * Whether a claim was stopped by a sign-out, here or in a tab this one
   * followed, and the purchase record went with it: no load and no
   * «Comprobar mi pago» will ask again, so "lo volvemos a comprobar" is not
   * true (CR-XT1-TOAST). A refused session (401), here or in another tab,
   * stops no claim and drops no record (VG-88).
   * @param {{reason?: string}|null} res The claim's answer.
   * @returns {boolean} Answer.
   */
  function claimStoppedForGood(res) {
    return res?.reason === "cancelled" && !window.VTBilling?.hasPendingClaim?.();
  }

  function claimResultToast(res, provider) {
    const [key, durationMs] = claimToast(res, provider === "mercadopago");
    toast(tt(key), { durationMs });
  }

  /** "Ya pagué": ask the worker again for the payment the browser is waiting on. */
  function recheckPayment() {
    const provider = window.VTBilling?.getEntitlement?.()?.raw?.provider || null;
    const claiming = window.VTBilling?.resumePendingClaim?.({ force: true });
    if (!claiming) {
      toast(tt("pricing.toast.verifyFailed"), { durationMs: 12000 });
      return;
    }
    toast(tt("pricing.toast.verifyPending"), { durationMs: 3600 });
    claiming.then((res) => {
      claimResultToast(res, provider);
      updateBillingChrome();
      renderPricingModal();
    });
  }

  /** Start the free trial from the pricing dialog: the account's when this deploy can sign someone in, else the browser's. */
  async function startTrialFromPricing() {
    trackFunnel("trial_click", { where: "pricing" });
    // Which trial this is belongs to the worker, so ask before choosing:
    // guessing "local" hands out a browser trial that a later server trial
    // then duplicates, and guessing "server" sends someone to a panel that
    // may have no way in. openPricing() has usually already asked, so this
    // returns at once — but a click must never hang on the network, so a
    // worker that has not answered by now counts as no worker.
    await Promise.race([
      window.VTAccount?.ensureMethods?.() || Promise.resolve(null),
      new Promise((resolve) => setTimeout(resolve, 1200))
    ]);
    const acct = window.VTAccount?.getState?.() || null;
    // Only hand the trial to the account layer once this deploy can actually
    // sign someone in. A worker with no sign-in method would otherwise send
    // them to a panel saying accounts are switched off, with the local trial
    // they could have had now unreachable — the free trial would dead-end.
    if (accountSignIn().offered) await startAccountTrial(acct);
    else startLocalTrial();
  }

  /** The trial that belongs to an account; someone not signed in is sent to the panel first. */
  async function startAccountTrial(acct) {
    // Not signed in: send them to the panel rather than starting a trial
    // this browser would forget and the next one would hand out again.
    if (!acct?.signedIn) {
      // Not a failure: the press worked and sent them to sign in. It is the
      // step where the funnel most plausibly leaks, so it gets its own id
      // rather than being folded into an error.
      trackFunnel("trial_result", { outcome: "needs_account", where: "pricing", kind: "account" });
      toast(tt("pricing.trialNeedsAccount"), { durationMs: 4200 });
      closePricing();
      openAccount();
      return;
    }
    const res = await window.VTAccount.startTrial();
    if (res && res.ok) {
      trackFunnel("trial_result", { outcome: "started", where: "pricing", kind: "account" });
      trackFunnel("trial_started", { where: "pricing", kind: "account" });
      toast(tt("pricing.toast.trialStarted", { n: String(res.days ?? "") }));
    } else {
      trackFunnel("trial_result", { outcome: funnelReason(res && res.reason), where: "pricing", kind: "account" });
      toast(tt("pricing.toast.trialUsed"), { durationMs: 4200 });
    }
    updateBillingChrome();
    renderPricingModal();
  }

  /** The browser's own trial, for a deploy with no sign-in. */
  function startLocalTrial() {
    if (!window.VTBilling?.startTrial) return;
    const res = VTBilling.startTrial();
    if (!res.ok) {
      trackFunnel("trial_result", { outcome: funnelReason(res.reason), where: "pricing", kind: "local" });
      toast(tt("pricing.toast.trialUsed"), { durationMs: 4200 });
    } else {
      trackFunnel("trial_result", { outcome: "started", where: "pricing", kind: "local" });
      trackFunnel("trial_started", { where: "pricing", kind: "local" });
      toast(tt("pricing.toast.trialStarted", { n: String(VTBilling.trialDaysLeft?.() ?? 0) }));
    }
    updateBillingChrome();
    renderPricingModal();
  }

  /** Where a Mercado Pago payer's own subscriptions live (their account, not ours). */
  const MP_SUBSCRIPTIONS_URL = "https://www.mercadopago.com.pe/subscriptions";

  function openBillingPortal() {
    const B = window.VTBilling;
    if (!B) return;
    const ent = B.getEntitlement?.();
    const cfg = B.cfg?.() || {};
    const route = manageRoute(B, ent, cfg);
    if (route === "creem") return openCreemPortal();
    if (route === "mercadopago") {
      window.open(MP_SUBSCRIPTIONS_URL, "_blank", "noopener,noreferrer");
      return;
    }
    // A Creem payer whose button went stale (the worker has since said it
    // cannot open the portal), or a lapsed subscriber's plan button on such a
    // worker: Creem's emailed link, not Stripe's "billing isn't available
    // yet", which is false for somebody already paying. The words are the
    // cancel line's own, so the press and the line say the same.
    if (billingRailFor(ent) === "creem") {
      toast(tt(cancelNoteKey(ent, B, cfg) || "pricing.cancel.creemEmail"), { durationMs: 6000 });
      updateBillingChrome();
      return;
    }
    if (!B.openCustomerPortal) return;
    const res = B.openCustomerPortal();
    if (!res?.ok) {
      toast(res?.message || tt("pricing.toast.portalUnconfigured"), { durationMs: 4200 });
      return;
    }
    toast(tt("pricing.toast.portalOpened"));
  }

  /**
   * A Creem subscriber's portal: the worker asks Creem for a link to this
   * account's own customer and the page goes there. Same tab, because the
   * answer arrives after the press and a new window opened then is a pop-up
   * most browsers block.
   * @param {string} [saidKey] What to say while it opens, when the press was
   *   not a Manage press (a refused checkout); "Opening your portal" else.
   */
  function openCreemPortal(saidKey) {
    const btn = $("#btn-manage-billing");
    if (btn?.getAttribute("aria-busy") === "true") return;
    btn?.setAttribute("aria-busy", "true");
    if (saidKey) toast(tt(saidKey), { durationMs: 8000 });
    else toast(tt("pricing.toast.portalOpened"));
    const asker = window.VTAccount.getSessionToken?.() || null;
    window.VTAccount.openBillingPortal()
      .then((res) => {
        btn?.removeAttribute("aria-busy");
        // Answered after the person who pressed signed out: their portal is
        // not opened for whoever is here now, and nothing is said (authz-2).
        // A refusal keeps its reason: a 401 has just signed them out here.
        const moved = res?.ok && (window.VTAccount.getSessionToken?.() || null) !== asker;
        if (moved || res?.reason === "signed_out") return;
        const target = res?.ok ? window.VTBilling.validateCreemPageUrl(res.url) : null;
        if (target?.ok) {
          window.location.assign(target.url);
          return;
        }
        answerPortalRefusal(res?.reason, res?.recovery);
      })
      .catch(() => {
        btn?.removeAttribute("aria-busy");
        toast(tt("pricing.toast.portalFailed"), { durationMs: 6000 });
      });
  }

  /** A refused payer's way in (worker `portalRecovery`), by the toast that says it. */
  const PAYER_RECOVERY_TOASTS = {
    email_code: "pricing.toast.payerUnproven",
    creem_own: "pricing.toast.payerUnprovenCreem"
  };

  /**
   * Say why the worker opened no portal, by its reason.
   * @param {string} [reason] The worker's reason.
   * @param {string} [recovery] For `payer_unverified`: `email_code` or `creem_login`.
   */
  function answerPortalRefusal(reason, recovery) {
    if (reason === "no_session") {
      // The session ended elsewhere and the account layer has forgotten
      // it: the way on is signing in again, as for a Subscribe press.
      closePricing();
      openAccount();
      toast(tt("pricing.portalNeedsAccount"), { durationMs: 4600 });
      return;
    }
    if (reason === "payer_unverified") {
      // This account holds the subscription without proof it paid for it
      // (issue61). Either it was paid from its own address, which a Google
      // sign-in off Gmail does not prove (one emailed code does), or from
      // another (a gift, a shared licence), whose card and invoices are the
      // payer's. Said, never navigated.
      const key = PAYER_RECOVERY_TOASTS[recovery] || "pricing.toast.payerUnverified";
      // Up to ~180 characters: toast()'s reading rate asks for 10,5 s.
      toast(tt(key), { durationMs: 11000 });
      return;
    }
    toast(tt("pricing.toast.portalFailed"), { durationMs: 6000 });
  }

  /** The progress pack (JSON) and the coach summary (text), named for the learner's own day. */
  function exportProgress() {
    if (!window.VTBilling?.can("export_progress")) {
      toast(tt("pricing.toast.exportNeedPro"));
      openPricing();
      return;
    }
    const json = VTBilling.exportProgressJson();
    if (!json) return;
    const day = dayKeyLocal(); // the learner's day: UTC named tomorrow's date after 19:00 in Lima (QA-36)
    // JSON pack
    const blob = new Blob([json], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `vocal-studio-progress-${day}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    // Human coach summary (.txt) — “coach pack” that is actually delivered
    try {
      const pulse = window.VTValuePulse?.compute?.();
      const summary =
        (window.VTValuePulse?.narrative?.(pulse, isEsLang()) || "") +
        "\n\n---\n" +
        (isEsLang()
          ? "Exportado desde Arialto Pro · comparte este resumen con tu coach."
          : "Exported from Arialto Pro · share this summary with your coach.");
      const tb = new Blob([summary], { type: "text/plain;charset=utf-8" });
      const at = document.createElement("a");
      at.href = URL.createObjectURL(tb);
      at.download = `vocal-studio-coach-summary-${day}.txt`;
      at.click();
      URL.revokeObjectURL(at.href);
    } catch {
      /* ignore */
    }
    toast(tt("pricing.toast.exported"));
  }

  /** What happens when the page learns the billing answer changed, and on coming back from a checkout. */
  function bindBillingEvents() {
    VTBilling.onChange(() => {
      updateBillingChrome();
      renderValuePulse();
      if ($("#pricing-modal") && !$("#pricing-modal").hidden) renderPricingModal();
      // The plan decides which times remind, so Inicio's reminder follows it: the way in, the due card, the dialog.
      // Drawn once under a licence still being renewed, the way in named 6:00 p. m. alone until Inicio was drawn
      // again, and the card came back for 9:00 p. m. on the next visit; after Salir, a sign-in or a trial started,
      // it kept the plan it was drawn under (red team round 4, RT4-W-2). Another view draws it as it opens.
      if (state.view === "home") renderRetentionChrome();
    });
    prefetchRailsForPrices();
    const ret = VTBilling.handleReturnFromCheckout();
    linkReturnedCheckout(ret);
    announceCheckoutReturn(ret);
    // Operator console health (not shown to casual users)
    try {
      const h = VTBilling.getBillingHealth?.();
      if (h && !h.ok) console.info("[VTBilling] health:", h);
    } catch {
      /* ignore */
    }
  }

  /**
   * Somebody who was signed in when they paid should own the subscription,
   * not just the browser they happened to pay in. Attaching it here is what
   * makes it show up on their phone afterwards.
   */
  function linkReturnedCheckout(ret) {
    if (!(ret?.event === "success" && ret.sessionId && ret.provider)) return;
    const acct = window.VTAccount;
    if (!acct?.linkCheckout || !acct.getState?.()?.signedIn) return;
    const settled = (res) => {
      if (res?.ok) {
        updateBillingChrome();
        refreshAccountUI();
      }
    };
    // Kept and retried until the worker answers for it (VG-83): the webhook
    // is often later than the buyer, and a 202 here used to be the end of it.
    acct.linkCheckout({ provider: ret.provider, sessionId: ret.sessionId }, { persist: true })
      .then(settled)
      .catch(() => {
        /* the anonymous claim path still grants Pro in this browser */
      });
    // The claim landing means the webhook has: link again now rather than at
    // the next scheduled retry, so the account shows Pro while they look.
    // js/account.js does the same when the licence lands (one request shared);
    // this one still asks when storage refused the licence and none landed.
    ret.claiming?.then((res) => {
      if (res?.ok) acct.retryPendingLink?.()?.then(settled).catch(() => {});
    });
  }

  /** What the person is told on coming back from the checkout page. */
  function announceCheckoutReturn(ret) {
    if (ret?.event === "success" && ret.pendingVerification) {
      // Payment recorded; Pro waits on the entitlement worker's signed license.
      toast(tt("pricing.toast.verifyPending"), { durationMs: 4600 });
      ret.claiming?.then((res) => {
        claimResultToast(res, ret.provider);
        updateBillingChrome();
        if ($("#pricing-modal") && !$("#pricing-modal").hidden) renderPricingModal();
      });
    } else if (ret?.event === "success") {
      toast(tt("pricing.toast.success"));
    }
    if (ret?.event === "cancel") toast(tt("pricing.toast.cancel"));
    if (ret?.event === "error") {
      toast(ret.message || tt("pricing.toast.checkoutError"), { durationMs: 4200 });
    }
  }

  function bindBilling() {
    $("#btn-pricing")?.addEventListener("click", openPricing);
    $("#btn-value-pro")?.addEventListener("click", openPricing);
    bindProStudio();
    bindRetention();
    $("#value-banner-cta")?.addEventListener("click", () => {
      hideValueBanner();
      openPricing();
    });
    $("#value-banner-dismiss")?.addEventListener("click", hideValueBanner);
    $("#pricing-close")?.addEventListener("click", closePricing);
    $("#pricing-modal")?.addEventListener("click", (e) => {
      if (e.target === $("#pricing-modal")) closePricing();
    });
    $("#btn-recheck-payment")?.addEventListener("click", recheckPayment);
    $("#btn-start-trial")?.addEventListener("click", startTrialFromPricing);
    $("#btn-demo-pro")?.addEventListener("click", () => {
      if (!window.VTBilling) return;
      VTBilling.activateDemo("pro_monthly");
      toast(tt("pricing.toast.demo"));
      updateBillingChrome();
      renderPricingModal();
    });
    $("#btn-manage-billing")?.addEventListener("click", openBillingPortal);
    $("#btn-export-progress")?.addEventListener("click", exportProgress);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("#pricing-modal") && !$("#pricing-modal").hidden) {
        closePricing();
      }
    });
    if (window.VTBilling) bindBillingEvents();
    updateBillingChrome();
    renderValuePulse();
    renderRetentionChrome();
  }

  // Test / debug helpers
  window.VTApp = {
    getOctaveShift: () => state.octaveShift,
    applyOctaveShift,
    getRangeSnapshot: () => ensureRangeAdapter()?.getSnapshot?.() || null,
    getProfile,
    fitStageBelowContent,
    fitHighwayToViewport,
    syncHeaderHeightVar,
    renderValuePulse,
    showValueMoment,
    startMicroSession,
    openReminders,
    applyPianoOptionsHot,
    get _hotApplyPromise() {
      return state._hotApplyPromise;
    },
    getState: () => state,
    /**
     * Settles once no exercise is waiting for the runtime: an address that
     * opens one (#ejercicio/<id>) keeps the page held until it is drawn
     * (js/boot-ready.js), instead of showing the home for a moment.
     */
    settled: function settled() {
      return openPending ? openPending.then(settled) : Promise.resolve();
    },
    // Small integration surface for platform audio interruption recovery.
    // Status listeners may end an interrupted take without fabricating credit.
    stopPractice,
    showMicBlocked,
    startExerciseSound,
    /** True if current (or given) exercise should start piano/ref on Empezar when Auto is on. */
    wantsSound: (ex) => {
      const e = ex || state.exercise;
      return soundsOnStart(e, e ? getProfile(e) : null);
    },
    shouldPromptOnLeave,
    getPracticedSec,
    getExerciseTargetSec,
    promptLeaveExercise,
    leaveExercise,
    resetSessionPractice,
    openExercise: forceOpenExercise,
    whenRuntime,
    cancelPendingOpen,
    setView,
    tourShow,
    loopDrewPanel,
    setTab,
    refreshStartPanel: renderNextStepCard,
    startDaily,
    startStructured,
    recordPracticeIfDue,
    advanceStructured,
    dailySession,
    openPricing,
    closePricing,
    openAccount,
    closeAccount,
    /** Practicar, from wherever you are; leaving a started exercise still asks first. */
    goHome: () => (state.view === "exercise" ? leaveExercise({ type: "home" }) : setView("home"))
  };

  /**
   * A language switch on an exercise that has not started: rebuilt in the new
   * language like a fresh open, but the panels the learner had open (steps and
   * tips, the rating card, the piano), the microphone notice and the scroll
   * position stay where they were.
   */
  function renderExerciseInPlace() {
    const keep = {
      guide: !!state.guideOpen,
      metrics: !!state.metricsOpen,
      piano: !!state.pianoOpen,
      mic: !!$("#mic-blocked") && !$("#mic-blocked").hidden,
      y: window.scrollY
    };
    renderExerciseAfresh();
    if (keep.guide) $("#btn-toggle-guide")?.click();
    if (keep.metrics) openMetricsPanel(true, { reveal: false });
    // Put back, not asked for: opened from its button the panel scrolls into
    // view once it has opened (after the page is put back below), so the
    // switch would end at the piano instead of where the learner was
    if (keep.piano && !$("#btn-toggle-piano")?.hidden) togglePianoPanel({ reveal: false });
    if (keep.mic) {
      relabelMicBlocked();
      const box = $("#mic-blocked");
      if (box) box.hidden = false;
    }
    // Put the page back. The rebuilt screen can be shorter for a while than the
    // one it replaced (the panels reopened above grow through their opening
    // transitions), so a scroll in the first frames can be clamped, and three
    // fixed tries ending at 250 ms could miss the page regaining its height.
    // restoreY tries each frame until the page holds keep.y (2 s at most) and
    // gives way to the learner's own scroll.
    if (keep.y > 0) restoreY(keep.y);
    else requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
  }

  /**
   * The microphone notice's sentence in the page language: its cause and what
   * still runs, as showMicBlocked chose them, so a language switch says the
   * same thing in the new language (every cause, the Safari ones included).
   */
  function paintMicBlockedText() {
    const textEl = $("#mic-blocked-text");
    const said = state.micBlockedText;
    if (textEl && said) textEl.textContent = tt(said.key, { runs: tt(said.runs), how: tt(micUnblockKey()) });
  }

  /** This browser's words for allowing the microphone again (js/mic-help.js; the general ones without it). */
  function micUnblockKey() {
    return `mic.unblock.${window.VTMicHelp?.current?.() || "generic"}`;
  }

  function relabelMicBlocked() {
    paintMicBlockedText();
    const retry = $("#btn-mic-retry");
    if (retry) retry.textContent = tt("mic.blocked.retry");
    const skip = $("#btn-mic-skip");
    if (skip) skip.textContent = tt("mic.blocked.skip");
    const close = $("#btn-mic-close");
    if (close) close.setAttribute("aria-label", tt("a11y.close"));
  }

  /** A language switch on the open exercise: relabelled in place once under way, rebuilt otherwise. */
  function switchExerciseLanguage() {
    if (exerciseUnderWay()) {
      relabelExercise();
      // A take is running: its panel changes when it stops. Otherwise now.
      if (state.practiceLive || state.practiceStarting) state.langChangedMidTake = true;
      else {
        try {
          state.modeInstance?.relabel?.();
        } catch (err) {
          console.warn("[VT] relabel", err);
        }
      }
      if (!$("#mic-blocked")?.hidden) relabelMicBlocked();
    } else {
      state.langChangedMidTake = false;
      renderExerciseInPlace();
    }
  }

  /**
   * The intro tour's buttons, and the tour itself on a first visit. It is a
   * tour of Practicar: an address that opened another view, or an exercise
   * still waiting for its runtime (forceOpenExercise), skips it; so does the
   * voice-type finder an address opens a task later, through the tour's own
   * check for a wait (js/tour.js somethingIsAsking).
   */
  function bindTour() {
    if (!window.VTTour) return;
    VTTour.bindReplayButton();
    VTTour.bindUiHelpButton?.();
    if (state.view === "home" && !openPending) VTTour.maybeAutoStart();
  }

  function init() {
    ensureRangeAdapter();
    installGlobalErrorHandlers();
    if (window.VTI18n) {
      VTI18n.init();
      VTI18n.onChange = () => {
        renderExerciseList();
        updateOctaveUI();
        if (state.view === "exercise" && state.exercise) switchExerciseLanguage();
        if ($("#step-done") && !$("#step-done").hidden) renderStepDone();
        // Plan and history build their copy at render time, so a language
        // switch has to re-render them or they stay in the old language.
        if (state.view === "plan") renderPlan();
        if (state.view === "history") renderHistory();
        updateSessionBanner();
        // Refresh tour button label
        const tb = $("#btn-tour");
        if (tb) tb.textContent = tt("nav.tour");
        // Anything whose copy is written once at render time has to be redone
        // here or it keeps the language the page loaded in. The start panel
        // carries the tour invitation; the reminders panel carries the streak
        // line; the footer's guide link has to point at the right half of
        // guide.html.
        renderNextStepCard();
        renderRetentionChrome();
        syncGuideLinks();
        // The tour card is built in JS and its copy resolved once per step, so
        // without this an open tour stays in the language it opened in.
        if (window.VTTour?.isActive?.()) window.VTTour.rerender();
        updateBillingChrome();
        refreshAccountUI();
        renderValuePulse();
        relabelValueBanner();
        if ($("#pricing-modal") && !$("#pricing-modal").hidden) renderPricingModal();
      };
    }
    updateOctaveUI();
    syncGuideLinks();
    const settings = VTStorage.getSettings();
    state.tab = settings.lastTab || "vocal";
    // The daily loop draws into home and starts routines through these.
    window.VTLoop?.bind?.({
      getTab: () => state.tab,
      setTab,
      findExercise,
      startRoutine: (r) => startStructured(r.path || "basics", r),
      startDaily,
      toast: (msg, opts) => toast(msg, opts),
      hideToast,
      refresh: () => {
        renderNextStepCard();
        renderTodayBasics();
      },
      focusReminders: () => openReminders()
    });
    bindPath();
    // Goal sets (js/session-sets.js) start through the same guided engine.
    window.VTSets?.bind({
      getTab: () => state.tab,
      setTab,
      findExercise,
      startSet: (r) => startStructured("set", r),
      openPricing,
      hideToast,
      refresh: () => {
        renderNextStepCard();
        renderTodayBasics();
      }
    });
    bind();
    bindHeaderMenu();
    bindBilling();
    bindAuth();
    setTab(state.tab);
    updateSessionBanner();

    $("#btn-lang")?.addEventListener("click", () => {
      const next = (window.VTI18n?.lang || "es") === "es" ? "en" : "es";
      VTI18n.setLang(next);
    });
    // The footer's language links are real links (./?lang=en): a crawler
    // finds each language's address, a new tab or a copied address opens in
    // that language, and without js/i18n.js the link still loads the address
    // (js/boot-head.js reads it). With the app running, a plain click is the
    // language button's choice, kept like it, without a reload.
    $$("a[data-lang-link]").forEach((a) => {
      a.addEventListener("click", (e) => {
        if (!switchesInPlace(e)) return;
        e.preventDefault();
        window.VTI18n.setLang(a.getAttribute("hreflang"));
      });
    });

    const s = VTSession.get();
    if (s && s.status === "paused") {
      toast(tt("toast.pausedSession"));
    }

    // An address (#plan, #historial, #ejercicio/<id>) opens its view.
    applyInitialRoute();

    // Interactive intro tour (first visit or header Tour button).
    bindTour();
    // Ensure default 1-nota is reflected in select even before first exercise
    setPlayMode("oneNote", { silent: true });
    syncHeaderHeightVar();
    fitHighwayToViewport();
    watchStageRails();
    // The exercise view slides up 6 px as it opens (css fadeIn, 0.22 s). The fits made on the
    // way measure the stage that much too low and leave it up to 5 px too short until the next
    // fit, which was Empezar: on a 293 px page those are the px a picture lacks. Once more at rest.
    $("#view-exercise")?.addEventListener("animationend", (e) => {
      if (e.target === e.currentTarget) fitHighwayToViewport();
    });
    window.addEventListener("resize", () => {
      syncHeaderHeightVar();
      scheduleFitHighway();
    });
    window.addEventListener("orientationchange", () => {
      setTimeout(() => {
        syncHeaderHeightVar();
        fitHighwayToViewport();
      }, 120);
    });
    // Mobile browser chrome show/hide + pinch-zoom visual viewport
    try {
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", scheduleFitHighway);
        window.visualViewport.addEventListener("scroll", scheduleFitHighway);
      }
    } catch {
      /* ignore */
    }
    document.addEventListener("fullscreenchange", () => {
      scheduleFitHighway();
    });
  }

  /**
   * QA-47: when the browser refuses a save the page still works from memory (js/storage.js), but nothing
   * survives a reload. Say so once, whether the refusal came before this ran (the first read writes the
   * default profile) or comes later.
   */
  function bindStorageNotice() {
    const say = () => toast(tt("toast.storageUnsaved"));
    window.addEventListener("vt:storage-unsaved", say);
    if (window.VTStorage?.isUnsaved?.()) say();
    window.addEventListener("vt:class-rest", onClassRest);
    window.addEventListener("vt:voice-rest", (e) => paintRestNote(e.detail?.text || ""));
  }

  document.addEventListener("DOMContentLoaded", init);
  document.addEventListener("DOMContentLoaded", bindStorageNotice);
})();
