/**
 * Lightweight local analytics (no third-party by default).
 * Events support retention measurement: practice_start, session_save, reminder_enable, etc.
 *
 * Every event is kept in this browser (`vt_analytics_v1`). When
 * `window.VT_ANALYTICS_ENDPOINT` is set (js/experiments-config.js), events are
 * also sent, batched, to the entitlements worker's `/v1/events` route so the
 * funnel can be read — unless the visitor has said no: Global Privacy Control,
 * or the switch in the guide's privacy section (`vt_analytics_optout_v1`).
 * Automated browsers never send.
 *
 * In the countries whose law requires being asked first (js/region-gate.js: the
 * EEA) nothing is kept or sent until the visitor says yes. Events raised in the
 * meantime wait in memory — not in `localStorage`, because writing to the device
 * is the very thing being asked about — and are written and sent together when
 * the answer is yes, or thrown away when it is no. Everywhere else that gate is
 * a single synchronous `false` and nothing about this file changes.
 *
 * Do Not Track was honoured until 2026-09-24 and is not any more. No law
 * anywhere requires it, the W3C discontinued the specification in 2019, and
 * Safari removed the header that year because sending it narrowed a browser's
 * fingerprint rather than protecting anybody. GPC stays: it is a deliberate
 * opt-out with legal force in several US states, it is what Brave and
 * DuckDuckGo actually send, and the switch below is the same choice made by
 * hand.
 *
 * What is sent is exactly what the guide and privacy.html list: the event
 * name, its flat props, the random browser id, the local day and the time
 * zone. The worker adds the time it arrived. tests/ab-events.spec.js holds the
 * two to each other.
 */
(function (global) {
  "use strict";

  const LS_KEY = "vt_analytics_v1";
  const OPTOUT_KEY = "vt_analytics_optout_v1";
  const MAX = 500;
  /** The worker accepts at most this many events per request. */
  const BATCH = 25;
  /** Wait this long for more events before sending a batch. */
  const FLUSH_MS = 4000;

  /**
   * Events raised while a visitor in an ask-first country has not answered yet.
   * Memory only, and capped: holding them on the device would be the very
   * storage the answer is about, and the first events are the ones a funnel
   * needs, so an overflow drops the newest rather than the oldest.
   */
  let held = [];
  const MAX_HELD = 50;
  /** Region reasons that mean "not yet", as opposed to "no". */
  const HELD_REASONS = ["eu_pending", "eu_unanswered"];

  /**
   * What the worker keeps of an event, applied here before it leaves (workers/entitlements/src/events.js,
   * EVENT_NAMES and sanitizeProps): a name it knows, and at most WIRE_MAX_PROPS flat, short, id-like props.
   * The worker drops everything else on arrival, so dropping it here loses nothing the funnel can read; what
   * it adds is that nothing else can leave with an event at all, not a take, not a pitch contour, not free
   * text a later change might put in props. One event carries notes a take measured: finder_label, five
   * notes to half a semitone with a voice type, sent only when the person presses Send under a result
   * (js/voice-finder.js sendTeach, docs/66 §17). The log kept on the device is not filtered.
   * tests/node/analytics-wire.test.mjs holds these rules to the worker's, case by case.
   */
  const WIRE_NAMES = new Set([
    "account_panel_open", "ad_click", "ad_dismiss", "ad_impression", "ad_suppressed_practice", "ad_suppressed_pro",
    "ad_unfilled", "app_open", "audio_compare", "basics_complete", "basics_incomplete", "basics_start", "comeback",
    "experiment_expose", "experiment_forced_view", "finder_done", "finder_label", "finder_open", "finder_share", "first_track_pick", "first_win", "first_win_micro",
    "layout_session", "layout_switch", "layout_time", "lesson_complete", "lesson_start", "loop_cards_open",
    "loop_goal_set", "loop_remind_click",
    "loop_tier_pick", "mic_blocked", "mic_primer_accept", "mic_primer_decline", "mic_primer_dismiss",
    "mic_primer_show", "milestone", "path_hide", "path_new", "path_open", "path_share", "practice_day", "practice_recorded", "practice_start", "pro_paid_first",
    "remind_due_shown", "reminder_enable", "rest_used", "session_save", "set_complete", "set_start", "sets_open",
    "signin_fail", "signin_start", "signin_success", "step_done_choice", "step_done_shown", "surprise_shown",
    "tour_complete", "tour_dismiss", "tour_guide_open", "tour_invite_accept", "tour_invite_dismiss", "tour_skip",
    "tour_start", "tour_step", "trial_click", "trial_cta_view", "trial_first_practice", "trial_result",
    "trial_started"
  ]);
  const WIRE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
  const WIRE_STRING = /^[A-Za-z0-9_.:-]{0,64}$/;
  const WIRE_MAX_PROPS = 12;
  /**
   * Events whose props are fixed by name, not only filtered (the worker's ID_ONLY_EVENTS): the class lessons'
   * start and finish (js/modes/class-kit.js) keep the exercise id and nothing else, and only an id shaped as
   * js/exercises-data.js writes them. Their code reads the microphone's frames and the effort answer, and a
   * number or a short dotted list passes the generic rules, so a score, an effort or a contour cannot ride out
   * on them even if a later change raised one.
   */
  const WIRE_ID_ONLY = new Map([
    ["lesson_complete", "exerciseId"],
    ["lesson_start", "exerciseId"]
  ]);
  const WIRE_EXERCISE_ID = /^[a-z]+[0-9]+(?:-[a-z0-9]+)+$/;
  /**
   * The keys each event may carry, space-separated (the worker's EVENT_PROPS): what the site sends with it and
   * nothing else. A flag, a number or a short dotted list passes the generic rules whatever it means, so an
   * effort answer or a contour put on an event the site already sends would leave by them; by this list a key
   * nobody planned does not. app_open may also carry `x_<experiment>` keys, the arms it re-asserts
   * (WIRE_REASSERT, the worker's REASSERT_RE). tests/node/event-props.test.mjs holds the list to the call sites.
   */
  const WIRE_PROPS = {
    account_panel_open: "state",
    ad_click: "slot id mode",
    ad_dismiss: "slot id",
    ad_impression: "slot id mode",
    ad_suppressed_practice: "slot",
    ad_suppressed_pro: "slot",
    ad_unfilled: "slot mode status",
    app_open: "day loop",
    audio_compare: "",
    basics_complete: "tier track first practiced steps practiceDays comeback surprise",
    basics_incomplete: "tier track practiced steps",
    basics_start: "tier track steps sec",
    comeback: "daysAway restBank",
    experiment_expose: "experiment variant forced enabled",
    experiment_forced_view: "experiment variant enabled",
    finder_done: "via",
    finder_label: "type src when low high center speak brk ms pick",
    finder_open: "via",
    finder_share: "how via",
    first_track_pick: "track",
    first_win: "exerciseId",
    first_win_micro: "",
    layout_session: "ver src n",
    layout_switch: "from to via sec",
    layout_time: "ver sec",
    lesson_complete: "exerciseId",
    lesson_start: "exerciseId",
    loop_cards_open: "n",
    loop_goal_set: "goal",
    loop_remind_click: "",
    loop_tier_pick: "tier",
    mic_blocked: "exerciseId canRun",
    mic_primer_accept: "",
    mic_primer_decline: "",
    mic_primer_dismiss: "",
    mic_primer_show: "",
    milestone: "n",
    path_hide: "off",
    path_new: "id",
    path_open: "from",
    path_share: "how",
    practice_day: "n source structured",
    practice_recorded: "exerciseId source durationSec structured micro firstOfDay",
    practice_start: "exerciseId mode micro",
    pro_paid_first: "",
    remind_due_shown: "",
    reminder_enable: "enabled",
    rest_used: "days",
    session_save: "exerciseId score durationSec firstWin feel",
    set_complete: "set track practiced steps",
    set_start: "set track steps sec",
    sets_open: "track n",
    signin_fail: "method reason",
    signin_start: "method",
    signin_success: "method",
    step_done_choice: "exerciseId choice",
    step_done_shown: "exerciseId mic",
    surprise_shown: "kind id reason",
    tour_complete: "pack lastStepId n total",
    tour_dismiss: "pack lastStepId n total",
    tour_guide_open: "stepId pack",
    tour_invite_accept: "",
    tour_invite_dismiss: "",
    tour_skip: "pack lastStepId n total",
    tour_start: "pack steps authored fromButton variant",
    tour_step: "pack stepId n total",
    trial_click: "where",
    trial_cta_view: "where",
    trial_first_practice: "kind",
    trial_result: "outcome where kind",
    trial_started: "where kind"
  };
  const WIRE_REASSERT = /^x_([a-z0-9_]{3,30})$/;

  /** A value as it arrives through JSON, or null when it cannot be sent at all. */
  function viaJson(v) {
    try {
      return JSON.parse(JSON.stringify(v ?? null));
    } catch {
      return null;
    }
  }

  /** An id-only event's props (as read through JSON) cut to its exercise id (none when that is not one); any other event's as they are. */
  function wireIdOnly(name, raw) {
    const key = WIRE_ID_ONLY.get(name);
    if (!key) return raw;
    const v = raw && typeof raw === "object" && !Array.isArray(raw) ? raw[key] : undefined;
    return typeof v === "string" && WIRE_EXERCISE_ID.test(v) ? { [key]: v } : {};
  }

  /** The props (as read through JSON) cut to the keys WIRE_PROPS lists for the event, in the order raised (the worker's listedProps). */
  function wireListed(name, raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
    const keys = Object.prototype.hasOwnProperty.call(WIRE_PROPS, name) ? WIRE_PROPS[name].split(" ").filter(Boolean) : [];
    const out = {};
    for (const key of Object.keys(raw)) {
      if (keys.includes(key) || (name === "app_open" && WIRE_REASSERT.test(key))) out[key] = raw[key];
    }
    return out;
  }

  /**
   * A prop's value as the worker keeps it, or undefined when it does not. A number is finite here: the props
   * have been through JSON, which sends NaN and Infinity as null.
   */
  function wireValue(v) {
    if (v === null || typeof v === "boolean") return v;
    if (typeof v === "number") return Math.round(v * 1000) / 1000;
    if (typeof v === "string" && WIRE_STRING.test(v)) return v;
    return undefined;
  }

  /** The props (as read through JSON) as the worker keeps them, in the same order and with the same count. */
  function wireProps(raw) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    let kept = 0;
    for (const key of Object.keys(raw)) {
      if (kept >= WIRE_MAX_PROPS) break;
      if (!WIRE_KEY.test(key)) continue;
      const v = wireValue(raw[key]);
      if (v === undefined) continue;
      out[key] = v;
      kept += 1;
    }
    return out;
  }

  /**
   * The event as it may leave this browser, or null when the worker would not keep it.
   * @returns {{name: string, props: Object} | null}
   */
  function wireEvent(name, props) {
    // Read through JSON once, as the worker reads the body, so a date, a NaN or a value with its own toJSON is
    // judged as what would arrive. Then an id-only event is cut to its id, then to its listed keys, then judged
    // like any other: the worker's order (sanitizeEvent). One reading, not one per step: a second hid the first
    // from every test (mutant PW7 survived once phase 2 added the list).
    props = viaJson(props);
    props = wireListed(name, wireIdOnly(name, props));
    return WIRE_NAMES.has(name) ? { name, props: wireProps(props) } : null;
  }

  /** Queue an event to send, as wireEvent() lets it leave. */
  function queueWire(name, props, cid, day, tz) {
    const e = wireEvent(name, props);
    if (e) queue.push({ name: e.name, props: e.props, cid, day, tz });
  }

  let queue = [];
  let timer = null;
  let bound = false;
  let regionBound = false;

  function read() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      const bag = raw ? JSON.parse(raw) : null;
      // Valid JSON of another kind (null, a number, an array, events that are not a list) is a fresh bag (QA-35)
      if (bag && typeof bag === "object" && Array.isArray(bag.events)) return bag;
    } catch {
      /* corrupt JSON */
    }
    return { events: [] };
  }

  function write(bag) {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(bag));
    } catch {
      /* ignore */
    }
  }

  function endpoint() {
    const ep = global.VT_ANALYTICS_ENDPOINT;
    return typeof ep === "string" && /^https:\/\//.test(ep.trim()) ? ep.trim() : "";
  }

  /**
   * Why this browser does not send events, or "" when it does. The two reasons
   * in HELD_REASONS mean an answer is still outstanding, so events are kept
   * rather than dropped; every other reason means they are dropped.
   * @returns {"" | "no_endpoint" | "gpc" | "opted_out" | "automated" | "eu_pending"
   *           | "eu_unanswered" | "eu_refused"}
   */
  function remoteBlockedReason() {
    if (!endpoint()) return "no_endpoint";
    const nav = global.navigator || {};
    if (nav.globalPrivacyControl === true) return "gpc";
    try {
      if (localStorage.getItem(OPTOUT_KEY) === "1") return "opted_out";
    } catch {
      /* storage blocked: fall through */
    }
    if (nav.webdriver) return "automated";
    try {
      if (sessionStorage.getItem("vt_e2e") === "1") return "automated";
    } catch {
      /* ignore */
    }
    // Last, because a browser that sends nothing for any of the reasons above
    // needs no consent bar and no question asked. The order matters: an
    // automated browser is answered by "automated" here rather than by the
    // region, which settles one as out of scope so the suite runs the ordinary
    // path. Moving the region read above these would change that.
    return regionReason();
  }

  /**
   * What the region gate says, or "" when it has nothing to say.
   *
   * Read separately from remoteBlockedReason() because this one governs the
   * write to the device, which Global Privacy Control, the opt-out switch in the
   * app's footer and in the guide, and automation do not: those three stop events
   * leaving, not being kept here. Where the visitor said yes to the region bar,
   * js/privacy-switch.js turns that yes into a no when the switch is pressed, so
   * there the switch stops the keeping too, through this reason.
   * @returns {"" | "eu_pending" | "eu_unanswered" | "eu_refused" | "no_region_gate"} Reason.
   */
  function regionReason() {
    if (global.VT_REGION_REQUIRED && typeof global.VTRegion?.blockedReason !== "function") {
      // The page says the gate belongs here and it is not: js/region-gate.js
      // 404ed, was blocked, or failed to parse. Keep nothing and send nothing.
      // An absent gate must never read as permission, and a funnel that falls
      // to zero is a failure somebody notices.
      return "no_region_gate";
    }
    return global.VTRegion?.blockedReason?.() || "";
  }

  /**
   * The one field the worker needs to accept a batch from an ask-first country.
   * Null everywhere else, which is what the worker sees today.
   * @returns {"granted" | null} Marker.
   */
  function consentMarker() {
    return global.VTRegion?.consent?.() === "granted" ? "granted" : null;
  }

  /**
   * Send what is queued. `unloading` prefers sendBeacon, which the browser
   * finishes even as the page goes away.
   * @param {boolean} [unloading]
   */
  function flush(unloading) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const ep = endpoint();
    const reason = remoteBlockedReason();
    if (!ep || reason) {
      // Checked once, before the loop. Inside it, a queue emptied on the way
      // out of a tab threw away events that were only waiting for an answer.
      if (!HELD_REASONS.includes(reason)) queue = [];
      return;
    }
    while (queue.length) {
      const batch = queue.splice(0, BATCH);
      // text/plain is the only body a cross-site beacon may carry without a
      // preflight; the worker parses it as JSON regardless. The consent marker
      // is added only where it is needed, so a batch from anywhere else is the
      // same bytes it has always been.
      const payload = { v: 1, events: batch };
      const marker = consentMarker();
      if (marker) payload.consent = marker;
      const body = JSON.stringify(payload);
      try {
        if (unloading && typeof global.navigator?.sendBeacon === "function") {
          if (global.navigator.sendBeacon(ep, body)) continue;
        }
        if (typeof fetch === "function") {
          fetch(ep, {
            method: "POST",
            headers: { "content-type": "text/plain" },
            body,
            keepalive: true,
            mode: "no-cors",
            credentials: "omit"
          }).catch(() => {});
        }
      } catch {
        /* never let analytics break the page */
      }
    }
  }

  function bindFlushOnHide() {
    if (bound) return;
    bound = true;
    try {
      global.addEventListener?.("pagehide", () => flush(true));
      global.document?.addEventListener?.("visibilitychange", () => {
        if (global.document.visibilityState === "hidden") flush(true);
      });
    } catch {
      /* ignore */
    }
  }

  /**
   * Keep an event until the visitor answers. No id is minted here: minting one
   * writes to the device, which is the thing being asked about, so the id is
   * stamped on at replay.
   */
  function hold(name, props, now) {
    watchRegion();
    if (held.length >= MAX_HELD) return;
    held.push({
      name,
      props,
      // The clock time the local log would have kept, so the answer "yes" can
      // write the session down as it actually happened rather than as one
      // instant. It is not sent: the worker records when a batch arrives.
      t: now.toISOString(),
      day: global.VTDays?.dayKey?.(now) || null,
      tz: -now.getTimezoneOffset()
    });
  }

  /**
   * Send or drop what was held, once the region gate settles or the visitor
   * answers. Bound once; the gate calls it on every change.
   */
  function watchRegion() {
    if (regionBound || typeof global.VTRegion?.onChange !== "function") return;
    regionBound = true;
    global.VTRegion.onChange(() => {
      const reason = remoteBlockedReason();
      if (HELD_REASONS.includes(reason)) return;
      if (reason) {
        held = [];
        return;
      }
      if (!held.length) return;
      const waiting = held;
      held = [];
      // The device first, because that is what was being asked about.
      const bag = read();
      bag.events = bag.events || [];
      waiting.forEach((e) => bag.events.push({ name: e.name, props: e.props, t: e.t }));
      if (bag.events.length > MAX) bag.events = bag.events.slice(-MAX);
      write(bag);
      // Then the worker, with the id minted only now.
      const cid = global.VTExperiments?.clientId?.() || null;
      waiting.forEach((e) => queueWire(e.name, e.props, cid, e.day, e.tz));
      bindFlushOnHide();
      flush(false);
    });
  }

  function enqueue(name, props, now) {
    const reason = remoteBlockedReason();
    if (HELD_REASONS.includes(reason)) {
      hold(name, props, now);
      return;
    }
    if (reason) return;
    bindFlushOnHide();
    // An event nobody can tie to a browser, an arm or a local day cannot
    // answer an A/B question, so each one carries all three. The id is the
    // random one js/experiments.js already keeps; nothing personal. The clock
    // time is not sent: the worker records when the event arrived.
    queueWire(name, props, global.VTExperiments?.clientId?.() || null, global.VTDays?.dayKey?.(now) || null, -now.getTimezoneOffset());
    if (queue.length >= BATCH) flush(false);
    else if (!timer) timer = setTimeout(() => flush(false), FLUSH_MS);
  }

  /**
   * @param {string} name
   * @param {Record<string, unknown>} [props]
   * @returns {"recorded" | "held" | ""} What became of it: written down, waiting
   *   for an answer to the region bar, or refused. A caller that writes its own
   *   "already reported" mark to the device must write it only on "recorded" —
   *   see the trial_first_practice mark in js/app.js. "held" is not a promise:
   *   a refusal throws held events away.
   */
  function track(name, props) {
    if (!name) return "";
    const now = new Date();
    const region = regionReason();
    // Where the law wants the visitor asked first, keeping the event on the
    // device is the thing being asked about, so it waits in memory with
    // everything else. Nothing in the product reads this log — the streaks, the
    // heatmap and the history all come from VTStorage and VTDays under their own
    // keys — so holding it costs the visitor nothing.
    if (HELD_REASONS.includes(region)) {
      hold(String(name), props || {}, now);
      return "held";
    }
    // A refusal, or a gate that should be on this page and is not.
    if (region) return "";
    const bag = read();
    bag.events = bag.events || [];
    bag.events.push({
      name: String(name),
      props: props || {},
      t: now.toISOString()
    });
    if (bag.events.length > MAX) bag.events = bag.events.slice(-MAX);
    write(bag);

    // Optional remote (never blocks UI)
    try {
      enqueue(String(name), props || {}, now);
    } catch {
      /* ignore */
    }
    return "recorded";
  }

  function summary() {
    const bag = read();
    // Held events are part of this session even though nothing has been written
    // down yet, so the console report shows them rather than an empty log.
    const events = (bag.events || []).concat(
      held.map((e) => ({ name: e.name, props: e.props, t: e.t, held: true }))
    );
    const counts = {};
    events.forEach((e) => {
      counts[e.name] = (counts[e.name] || 0) + 1;
    });
    return { total: events.length, counts, recent: events.slice(-20) };
  }

  /**
   * Remove the log from the device, and anything waiting to be written to it.
   * Removed rather than emptied, because an empty log is still something kept,
   * and js/privacy-switch.js calls this when a yes to the region bar is taken
   * back.
   */
  function clear() {
    held = [];
    try {
      localStorage.removeItem(LS_KEY);
    } catch {
      /* ignore */
    }
  }

  /**
   * Stop (or resume) sending from this browser. Local events are unaffected:
   * they never leave the device either way.
   * @param {boolean} out
   */
  function setOptOut(out) {
    try {
      if (out) localStorage.setItem(OPTOUT_KEY, "1");
      else localStorage.removeItem(OPTOUT_KEY);
    } catch {
      /* ignore */
    }
    if (out) {
      queue = [];
      held = [];
    }
  }

  /**
   * Ask the worker to delete everything it holds for this browser id
   * (POST /v1/events/forget). Sent whenever there is an endpoint, whatever the
   * privacy signals say: deleting is always allowed.
   * @param {string} cid the browser id to forget
   * @returns {boolean} whether a request went out
   */
  function forget(cid) {
    const ep = endpoint();
    if (!ep || typeof cid !== "string" || !cid) return false;
    try {
      if (typeof fetch !== "function") return false;
      fetch(`${ep.replace(/\/+$/, "")}/forget`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ cid }),
        keepalive: true,
        mode: "no-cors",
        credentials: "omit"
      }).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  /** For the privacy section: is anything being sent, and if not, why not. */
  function remoteState() {
    const reason = remoteBlockedReason();
    let optedOut = false;
    try {
      optedOut = localStorage.getItem(OPTOUT_KEY) === "1";
    } catch {
      /* ignore */
    }
    return { sending: !reason, reason: reason || null, optedOut };
  }

  global.VTAnalytics = { track, summary, clear, setOptOut, remoteState, flush, forget, wireEvent };

  // So an answer given before any event is raised still releases the hold.
  watchRegion();
})(window);
