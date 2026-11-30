/**
 * Gentle practice reminders + calendar ICS + streak freeze helpers.
 * Research: users want consistency tools but hate guilt/shame notifications
 * (r/duolingo). Tone is always supportive. No forced social nudges.
 *
 * SPA limits: true closed-tab push needs a push server. We offer:
 * - In-app due banners when the site is opened
 * - Optional browser Notification when permission granted (on due check)
 * - ICS export into the OS calendar (most reliable offline habit)
 */
(function (global) {
  "use strict";

  const LS_KEY = "vt_reminders_v1";
  const FREEZE_KEY = "vt_streak_freeze_v1";

  // {min} is the practice the button starts: the loop's Mínimo, or 5 minutes in
  // the classic arm. A number written here would disagree with the button.
  const GENTLE_MESSAGES_ES = [
    "Unos minutos de voz te esperan cuando quieras.",
    "Hoy también cuenta: {min} minutos bastan para mantener el hábito.",
    "Tu estudio está listo. Sin presión — solo un rato de práctica."
  ];
  const GENTLE_MESSAGES_EN = [
    "A few minutes of voice when you’re ready.",
    "Today counts too: {min} minutes is enough to keep the habit.",
    "Your studio is ready. No pressure — just a short practice."
  ];

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }

  /**
   * `times`: the times the learner chose, field 1 then field 2. `lastNotifiedDay` and `toldMins`: the minutes of
   * the times told on that day. `pending2`: the old form's 09:00, kept aside and asked about. `timesV` 2, which
   * getConfig sets on every record it reads: its times are read as chosen (see upgradeTimes).
   */
  function defaultReminders() {
    return {
      enabled: false,
      times: ["18:00"],
      days: [0, 1, 2, 3, 4, 5, 6], // 0=Sun
      lastNotifiedDay: null,
      toldMins: [],
      browserNotify: false
    };
  }

  /** The one second time the old form could save with no choice: its field came filled with 09:00. */
  const OLD_PREFILL = "09:00";

  function timeToMinutes(hhmm) {
    const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  /** Two times of the same minute of the day. */
  function sameMinute(a, b) {
    const m = timeToMinutes(a);
    return m != null && m === timeToMinutes(b);
  }

  /**
   * A record from before `timesV` 2, read as chosen or not (red team round 2). Every revision of the old form
   * came with the second field filled at 09:00 and none with any other time, so a second 09:00 is the only time
   * it could have saved unchosen: it is kept aside (`pending2`), never told, and the dialog asks about it. A
   * second time equal to the first adds nothing and goes. Any other second time was typed by the learner and
   * stays a reminder, as it was.
   */
  function upgradeTimes(c, times) {
    if (c.timesV >= 2 || times.length < 2) return { times };
    if (sameMinute(times[1], times[0])) return { times: [times[0]] };
    if (sameMinute(times[1], OLD_PREFILL)) return { times: [times[0]], pending2: OLD_PREFILL };
    return { times };
  }

  /**
   * The minutes told on `lastNotifiedDay`, from a record that kept them another way: one threshold
   * (`lastNotifiedSlot`, QA-80), every time up to it told; or, before that, only the day, which counted for all
   * of it. Nobody is told twice on the day this ships.
   */
  function legacyTold(c, times) {
    if (!c.lastNotifiedDay) return [];
    const upTo = Number.isFinite(c.lastNotifiedSlot) ? c.lastNotifiedSlot : Infinity;
    return times.map(timeToMinutes).filter((m) => m != null && m <= upTo);
  }

  function getConfig() {
    const stored = read(LS_KEY, null);
    const c = stored && typeof stored === "object" ? stored : defaultReminders();
    const up = upgradeTimes(c, Array.isArray(c.times) && c.times.length ? c.times.slice(0, 2) : ["18:00"]);
    const cfg = {
      ...defaultReminders(),
      ...c,
      ...up,
      timesV: 2,
      days: Array.isArray(c.days) ? c.days : defaultReminders().days,
      toldMins: Array.isArray(c.toldMins) ? c.toldMins : legacyTold(c, up.times)
    };
    delete cfg.lastNotifiedSlot;
    return cfg;
  }

  function setConfig(partial) {
    const next = { ...getConfig(), ...partial };
    if (Array.isArray(next.times)) next.times = next.times.slice(0, 2);
    write(LS_KEY, next);
    return next;
  }

  /** Local calendar day. It was the UTC date, which in Lima turns over at 19:00. */
  function dayKey(d = new Date()) {
    if (global.VTDays?.dayKey) return global.VTDays.dayKey(d);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function practicedToday() {
    if (global.VTDays?.summary) return !!global.VTDays.summary().todayDone;
    const pulse = global.VTValuePulse?.compute?.();
    if (!pulse?.lastAt) return false;
    return dayKey(new Date(pulse.lastAt)) === dayKey();
  }

  /**
   * Calendar days since the last practice: 0 today, 1 yesterday. It used to
   * count elapsed 24-hour blocks, so a singer who practised at 20:00 and came
   * back at 19:00 the next evening was "0 days away".
   */
  function daysSinceLastPractice() {
    if (global.VTDays?.summary) {
      const s = global.VTDays.summary();
      if (s.todayDone) return 0;
      return s.daysAway;
    }
    const pulse = global.VTValuePulse?.compute?.();
    if (!pulse?.lastAt) return null;
    const t0 = Date.parse(pulse.lastAt);
    if (!Number.isFinite(t0)) return null;
    return Math.floor((Date.now() - t0) / 86400000);
  }

  function isDayEnabled(cfg, date = new Date()) {
    return (cfg.days || []).includes(date.getDay());
  }

  /** Whether the plan allows a second time a day: Pro, or the trial. */
  function allowsSecondTime() {
    try {
      const b = global.VTBilling;
      return !!(b?.can?.("extra_reminders") || b?.isPro?.());
    } catch {
      return false;
    }
  }

  /** "HH:MM" times, each once, in the order of the day. */
  function dayOrder(times) {
    const byMin = new Map();
    for (const t of times) {
      const m = timeToMinutes(t);
      if (m != null && !byMin.has(m)) byMin.set(m, t);
    }
    return [...byMin.keys()].sort((a, b) => a - b).map((m) => byMin.get(m));
  }

  /**
   * The times that remind, in the order of the day and each once: the learner's first, and their second on a
   * plan that allows it (a trial that ended kept it stored, and a free learner was told twice a day by a field
   * the dialog hides). `times` holds only chosen times (see upgradeTimes), and keeps the second on any plan, so
   * it comes back with Pro (QA-80, red team rounds 1 and 2).
   */
  function activeTimes(cfg, extra = allowsSecondTime()) {
    const t = Array.isArray(cfg?.times) ? cfg.times : [];
    return dayOrder(extra ? t.slice(0, 2) : t.slice(0, 1));
  }

  /**
   * The old form's 09:00 kept aside, while it is still a question: never told, the dialog asks about it. Once a
   * second time is chosen, or 09:00 is the first, there is nothing left to ask (red team round 2: the note said
   * a time "no longer rings" while it was the first reminder). Null otherwise.
   */
  function unconfirmedSecondTime(cfg) {
    const t = cfg?.pending2;
    const times = Array.isArray(cfg?.times) ? cfg.times : [];
    return timeToMinutes(t) != null && times.length < 2 && !sameMinute(t, times[0]) ? t : null;
  }

  function nowMinutes(now) {
    return now.getHours() * 60 + now.getMinutes();
  }

  /** The minutes of the times that remind and have passed today. */
  function passedMins(cfg, now) {
    const nowMin = nowMinutes(now);
    return activeTimes(cfg).map(timeToMinutes).filter((m) => m <= nowMin);
  }

  /** The minutes told today: the stored set belongs to the day it was written. */
  function toldToday(cfg, now = new Date()) {
    if (cfg?.lastNotifiedDay !== dayKey(now)) return new Set();
    return new Set(Array.isArray(cfg.toldMins) ? cfg.toldMins : legacyTold(cfg, cfg.times || []));
  }

  /**
   * True when a time has passed today that nobody was told about yet. Each time is told once: one flag for the
   * day let the earlier time spend it, so a Pro learner's second reminder never came (QA-80); and one threshold
   * for the day could not say "18:00 still owed, 20:00 not" after a time moved (red team round 2).
   */
  function isDue(cfg, now = new Date()) {
    if (!cfg?.enabled) return false;
    if (!isDayEnabled(cfg, now)) return false;
    if (practicedToday()) return false;
    const told = toldToday(cfg, now);
    return passedMins(cfg, now).some((m) => !told.has(m));
  }

  /**
   * Minutes of the practice a reminder asks for: the loop's Mínimo when the
   * loop is on (3, or 5 in the dormant five-minute arm), else the classic
   * micro-session's 5.
   */
  function practiceMinutes(track = "singing") {
    try {
      const loop = global.VTLoop;
      if (loop?.enabled?.() && loop.routine) {
        const r = loop.routine(track, "min");
        if (r && r.totalSec > 0) return Math.max(1, Math.round(r.totalSec / 60));
      }
    } catch {
      /* fall through to the classic 5 */
    }
    return 5;
  }

  /** Which of the gentle messages: an index, so the choice outlives a language switch. */
  function pickMessageIndex() {
    return Math.floor(Math.random() * GENTLE_MESSAGES_EN.length);
  }

  /** The message at `index` in a language, with its minutes. */
  function messageAt(index, isEs, min) {
    const list = isEs ? GENTLE_MESSAGES_ES : GENTLE_MESSAGES_EN;
    const i = Number.isInteger(index) && index >= 0 && index < list.length ? index : 0;
    const n = Number.isFinite(min) && min > 0 ? min : practiceMinutes();
    return list[i].replace("{min}", String(n));
  }

  function pickMessage(isEs, min) {
    return messageAt(pickMessageIndex(), isEs, min);
  }

  /** Today's reminder was given, for every time that has passed so far. */
  function markNotified(now = new Date()) {
    const c = getConfig();
    const told = toldToday(c, now);
    passedMins(c, now).forEach((m) => told.add(m));
    c.lastNotifiedDay = dayKey(now);
    c.toldMins = [...told].sort((a, b) => a - b);
    write(LS_KEY, c);
  }

  /**
   * Today's told minutes after the learner set the fields, field by field (field 1 is times[0], field 2 is
   * times[1], before the day's order), judged against `before`: the record as the dialog opened (beginEdit). An
   * untouched time keeps its own; a changed field's new time takes over the old one's, so a time moved after it
   * was told is not told again (red team round 1) and one moved before it was told is still owed; a cleared
   * field's goes. One count for the day spent an untouched time instead (red team round 2). A field told while
   * the dialog was open (`heard`, by place) keeps that too. A time put in after it has passed today, or every
   * time when the reminder is switched on then, is not owed at once: the first is tomorrow's. A changed field
   * that lands on an untouched time leaves it its own.
   */
  function carryTold(before, fields, now, switchedOn, heard) {
    const was = toldToday(before, now);
    const nowMin = nowMinutes(now);
    const prev = before.times;
    const untouched = new Set(fields.filter((t, i) => sameMinute(t, prev[i])).map(timeToMinutes));
    const told = new Set();
    fields.forEach((t, i) => {
      const m = timeToMinutes(t);
      const from = timeToMinutes(prev[i]);
      if (m == null || (m !== from && untouched.has(m))) return;
      if (was.has(from) || heard.has(i) || (m <= nowMin && (switchedOn || m !== from))) told.add(m);
    });
    return told;
  }

  /**
   * The dialog opened: what its saves are judged against (the review of red team round 2, RV-REM-1). A time
   * field fires `change` at each keystroke that makes a time, in Chromium as in Firefox, and the dialog saves on
   * each, so judged against the last save the told status followed the in-between values: 21:00 retyped as 22:00
   * at 19:00 passes through 13:00, which had passed and was marked told, and 22:00 took that over; a field
   * emptied on the way dropped its own. Against the opening record, any path to the same fields ends the same.
   * `wrote`: the told minutes the last save wrote, so a time told meanwhile (markNotified, here or in another
   * tab) is heard and kept by the field that held it.
   */
  function beginEdit() {
    const c = getConfig();
    return {
      base: c,
      wrote: { day: c.lastNotifiedDay, mins: new Set(c.toldMins) },
      heard: { day: null, at: new Set() }
    };
  }

  /** The fields (by place) told today since the edit's last save, as `stored` says, the edit's own saves aside. */
  function heardSince(edit, stored, now) {
    const day = dayKey(now);
    if (edit.heard.day !== day) edit.heard = { day, at: new Set() };
    const wrote = edit.wrote.day === day ? edit.wrote.mins : new Set();
    const told = toldToday(stored, now);
    stored.times.forEach((t, i) => {
      const m = timeToMinutes(t);
      if (told.has(m) && !wrote.has(m)) edit.heard.at.add(i);
    });
    return edit.heard.at;
  }

  /**
   * The fields to keep, as the learner set them: the first always a time (one emptied on the way to another keeps
   * the stored one, where it was "18:00"), the second when it is one. Two equal fields are kept as two (the review
   * of red team round 2, RV-REM-2): merged at save, a first field passing through the second's time on the way to
   * another emptied the second for good. Every reader names and tells each time once (dayOrder).
   */
  function fieldsOf(times, stored) {
    const f = (times || []).slice(0, 2);
    return [timeToMinutes(f[0]) != null ? f[0] : stored.times[0], f[1]].filter((t) => timeToMinutes(t) != null);
  }

  /**
   * The old form's 09:00 leaves the record once the learner's fields settle it (a second time chosen, or 09:00
   * the first): when the dialog closes, never on a save on the way (a first field passing through 09:00 dropped
   * the question for good). Until then unconfirmedSecondTime reads the fields as they are.
   */
  function settleSecondTime() {
    const c = getConfig();
    if (!c.pending2 || unconfirmedSecondTime(c)) return c;
    delete c.pending2;
    write(LS_KEY, c);
    return c;
  }

  /**
   * The dialog's answer: on or off, its times in the learner's order, browser notices. `edit` (beginEdit) is the
   * dialog's opening, which every save of it is judged against; without one this save is judged alone, and is
   * the dialog closing too. The old form's 09:00 stays a question until the learner answers it
   * (answerSecondTime), or the fields settle it when the dialog closes (settleSecondTime).
   */
  function saveTimes({ enabled, times, browserNotify }, now = new Date(), edit = null) {
    const stored = getConfig();
    const before = edit ? edit.base : stored;
    const heard = edit ? heardSince(edit, stored, now) : new Set();
    const fields = fieldsOf(times, stored);
    const next = setConfig({ enabled: !!enabled, times: fields, browserNotify: !!browserNotify });
    const told = carryTold(before, fields, now, next.enabled && !before.enabled, heard);
    next.lastNotifiedDay = dayKey(now);
    next.toldMins = [...told].sort((a, b) => a - b);
    write(LS_KEY, next);
    if (edit) edit.wrote = { day: next.lastNotifiedDay, mins: told };
    return edit ? getConfig() : settleSecondTime();
  }

  /**
   * The note's answer about the old form's 09:00 (red team round 2): kept as the second reminder, on a plan that
   * allows one, or let go. An answer is final, on the way or not.
   */
  function answerSecondTime(keep, now = new Date(), edit = null) {
    const c = getConfig();
    const t = unconfirmedSecondTime(c);
    if (!t || (keep && !allowsSecondTime())) return c;
    if (keep) saveTimes({ enabled: c.enabled, times: [c.times[0], t], browserNotify: c.browserNotify }, now, edit);
    const after = getConfig();
    delete after.pending2;
    write(LS_KEY, after);
    return after;
  }

  /** The second time, when it is one of its own: a second field equal to the first adds nothing. */
  function secondTime(cfg) {
    const t = Array.isArray(cfg?.times) ? cfg.times : [];
    return timeToMinutes(t[1]) != null && !sameMinute(t[1], t[0]) ? t[1] : null;
  }

  async function requestBrowserPermission() {
    if (!("Notification" in global)) return "unsupported";
    if (Notification.permission === "granted") return "granted";
    if (Notification.permission === "denied") return "denied";
    try {
      return await Notification.requestPermission();
    } catch {
      return "denied";
    }
  }

  function maybeBrowserNotify(title, body) {
    if (!("Notification" in global)) return false;
    if (Notification.permission !== "granted") return false;
    try {
      // eslint-disable-next-line no-new
      new Notification(title, { body, silent: false });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Evaluate due state; optionally fire browser notification once per day.
   * `messageIndex` names the sentence, so a caller that keeps it can say it
   * again in whatever language is on screen later.
   * @param {boolean} isEs
   * @param {number} [min] minutes the reminder's button starts (default: practiceMinutes())
   * @returns {{ due: boolean, message: string, messageIndex: number, daysAway: number|null }}
   */
  function evaluate(isEs, min) {
    const cfg = getConfig();
    const daysAway = daysSinceLastPractice();
    const due = isDue(cfg);
    const messageIndex = pickMessageIndex();
    const message = messageAt(messageIndex, !!isEs, min);
    if (due && cfg.browserNotify) {
      const title = isEs ? "Estudio de voz" : "Voice studio";
      maybeBrowserNotify(title, message);
      markNotified();
    } else if (due) {
      // In-app only still counts as notified so we don't re-spam each paint
      // Caller can choose not to mark — we mark when banner shown
    }
    return { due, message, messageIndex, daysAway, cfg };
  }

  // ——— Rest days (the old "streak freeze") ———
  //
  // The freeze used to live here, and it did not work: it spent itself when the
  // last practice was 24–48 hours old — the evening after any practice — and the
  // streak never read it, so "racha protegida" was shown over a streak of 0.
  // Rest days now live in the practice-day ledger (js/practice-days.js): earned
  // by practising, spent only on a day that was really missed. These wrappers
  // keep the old names working for callers and specs.

  function freezeAllowance(isPro) {
    return isPro ? 3 : 2;
  }

  function freezesLeft() {
    const s = global.VTDays?.summary?.();
    return s ? s.rest.bank : 0;
  }

  function getFreezeState() {
    const s = global.VTDays?.summary?.();
    return s ? { bank: s.rest.bank, cap: s.rest.cap, justUsed: s.rest.justUsed } : { bank: 0 };
  }

  /**
   * Report a rest day the ledger has just spent, once.
   * @returns {{ applied: boolean, left: number, days?: string[], messageKey?: string }}
   */
  function tryApplyFreeze() {
    const s = global.VTDays?.summary?.();
    if (!s) return { applied: false, left: 0 };
    const used = s.rest.justUsed;
    if (!used) return { applied: false, left: s.rest.bank };
    global.VTDays.ackRest();
    return { applied: true, left: s.rest.bank, days: used.days, messageKey: "retain.freezeUsed" };
  }

  // ——— ICS calendar ———

  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function toIcsDateLocal(d) {
    return (
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      "T" +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      "00"
    );
  }

  /** The first event: "HH:MM" today, or tomorrow once that time has passed. */
  function firstStart(time) {
    const [hh, mm] = time.split(":").map(Number);
    const start = new Date();
    // An hour of 0 is midnight, not "missing": `hh || 18` made 00:30 into 18:30.
    start.setHours(Number.isFinite(hh) ? hh : 18, Number.isFinite(mm) ? mm : 0, 0, 0);
    if (start < new Date()) start.setDate(start.getDate() + 1);
    return start;
  }

  /**
   * @param {{ time?: string, freq?: 'DAILY'|'WEEKLY', isEs?: boolean, min?: number }} opts
   *   min: minutes the event says (default: practiceMinutes())
   */
  function buildIcs(opts = {}) {
    const isEs = !!opts.isEs;
    const time = opts.time || getConfig().times[0] || "18:00";
    const start = firstStart(time);
    const end = new Date(start.getTime() + 15 * 60000);
    const freq = opts.freq === "WEEKLY" ? "WEEKLY" : "DAILY";
    const min = Number.isFinite(opts.min) && opts.min > 0 ? opts.min : practiceMinutes();
    const summary = isEs
      ? `Práctica de voz · Estudio Vocal (${min} min)`
      : `Voice practice · Vocal Studio (${min} min)`;
    const desc = isEs
      ? "Recordatorio amable: abre el estudio y haz una micro-sesión. Sin presión."
      : "Kind reminder: open the studio for a micro-session. No pressure.";
    // One UID per cadence, so importing the file again updates the event
    // instead of adding a second one.
    const uid = "vt-practice-" + freq.toLowerCase() + "@vocal-studio";
    const now = new Date();
    const stamp =
      now.getUTCFullYear() +
      pad(now.getUTCMonth() + 1) +
      pad(now.getUTCDate()) +
      "T" +
      pad(now.getUTCHours()) +
      pad(now.getUTCMinutes()) +
      pad(now.getUTCSeconds()) +
      "Z";
    const url = opts.url || (global.location ? global.location.origin + global.location.pathname : "");
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Vocal Studio//Practice//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      "UID:" + uid,
      "DTSTAMP:" + stamp,
      "DTSTART:" + toIcsDateLocal(start),
      "DTEND:" + toIcsDateLocal(end),
      "RRULE:FREQ=" + freq,
      "SUMMARY:" + summary,
      "DESCRIPTION:" + desc + (url ? " " + url : ""),
      ...(url ? ["URL:" + url] : []),
      // Many calendars stay silent without an alarm of their own.
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:" + summary,
      "TRIGGER:PT0M",
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR"
    ];
    return lines.join("\r\n");
  }

  function downloadIcs(opts) {
    const body = buildIcs(opts);
    const blob = new Blob([body], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "vocal-studio-practice.ics";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  global.VTReminders = {
    getConfig,
    setConfig,
    saveTimes,
    activeTimes,
    allowsSecondTime,
    unconfirmedSecondTime,
    answerSecondTime,
    beginEdit,
    settleSecondTime,
    secondTime,
    evaluate,
    markNotified,
    isDue,
    practicedToday,
    daysSinceLastPractice,
    requestBrowserPermission,
    maybeBrowserNotify,
    practiceMinutes,
    messageAt,
    getFreezeState,
    freezesLeft,
    freezeAllowance,
    tryApplyFreeze,
    buildIcs,
    downloadIcs,
    pickMessage
  };
})(window);
