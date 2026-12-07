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
   * `times`: the times the learner chose, field 1 then field 2. For `lastNotifiedDay`, three sets of minutes of the
   * day, none owed again that day: `toldMins`, the times a reminder was given for (markNotified, and nothing else);
   * `movedMins`, the times a told reminder was moved to; `skipMins`, the times set, or switched on, after they had
   * passed. One set held both tells and "not owed", and a later move read a "not owed" as a tell (red team round 3,
   * RT3-REM-4). `pending2`: the old form's 09:00, kept aside and asked about. `timesV` 2, which getConfig sets on
   * every record it reads: its times are read as chosen (see upgradeTimes).
   */
  function defaultReminders() {
    return {
      enabled: false,
      times: ["18:00"],
      days: [0, 1, 2, 3, 4, 5, 6], // 0=Sun
      lastNotifiedDay: null,
      toldMins: [],
      movedMins: [],
      skipMins: [],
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
   * of it. Nobody is told twice on the day this ships. A `toldMins` of the round before the three sets (which held
   * "not owed" marks too) is read as told, for the same reason.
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
      toldMins: Array.isArray(c.toldMins) ? c.toldMins : legacyTold(c, up.times),
      movedMins: Array.isArray(c.movedMins) ? c.movedMins : [],
      skipMins: Array.isArray(c.skipMins) ? c.skipMins : []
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
   * The fields that remind, by place: the learner's first, and their second on a plan that allows it (a trial
   * that ended kept it stored, and a free learner was told twice a day by a field the dialog hides). `times` holds
   * only chosen times (see upgradeTimes), and keeps the second on any plan, so it comes back with Pro (QA-80, red
   * team rounds 1 and 2).
   */
  function activeFields(times, extra = allowsSecondTime()) {
    const t = Array.isArray(times) ? times : [];
    return extra ? t.slice(0, 2) : t.slice(0, 1);
  }

  /** The times that remind, in the order of the day and each once. */
  function activeTimes(cfg, extra = allowsSecondTime()) {
    return dayOrder(activeFields(cfg?.times, extra));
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

  /** The minutes of the times that remind and have passed today; `extra` as activeTimes takes it (the plan's, if left out). */
  function passedMins(cfg, now, extra) {
    const nowMin = nowMinutes(now);
    return activeTimes(cfg, extra).map(timeToMinutes).filter((m) => m <= nowMin);
  }

  /** The minutes told today: the stored set belongs to the day it was written. */
  function toldToday(cfg, now = new Date()) {
    if (cfg?.lastNotifiedDay !== dayKey(now)) return new Set();
    return new Set(Array.isArray(cfg.toldMins) ? cfg.toldMins : legacyTold(cfg, cfg.times || []));
  }

  /** Today's three sets (see defaultReminders): told, moved to, and set after they passed. */
  function dayMarks(cfg, now = new Date()) {
    const today = cfg?.lastNotifiedDay === dayKey(now);
    const set = (v) => new Set(today && Array.isArray(v) ? v : []);
    return { told: toldToday(cfg, now), moved: set(cfg?.movedMins), skip: set(cfg?.skipMins) };
  }

  /** The minutes that remind, have passed today, and are owed: in none of today's sets. */
  function dueMins(cfg, now, extra) {
    const k = dayMarks(cfg, now);
    return passedMins(cfg, now, extra).filter((m) => !k.told.has(m) && !k.moved.has(m) && !k.skip.has(m));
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
    return dueMins(cfg, now).length > 0;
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

  /** The record with today's three sets. */
  function withMarks(c, k, now) {
    const sorted = (set) => [...set].sort((a, b) => a - b);
    return { ...c, lastNotifiedDay: dayKey(now), toldMins: sorted(k.told), movedMins: sorted(k.moved), skipMins: sorted(k.skip) };
  }

  /**
   * Whether the plan may still turn out to allow a second time: a licence stored but not verified yet (its signature
   * being checked, or an old or lapsed token being renewed), or an account signed in that the worker has not answered
   * yet. Wrong either way, nothing is unlocked by this: it only says the plan read now may not be the plan.
   */
  function planSettling() {
    try {
      const lic = global.VTLicense?.getStatus?.();
      const acct = global.VTAccount?.getState?.();
      return !!(lic?.state === "checking" || (lic?.hasToken && !lic.pro) || (acct?.signedIn && !acct.account));
    } catch {
      return false;
    }
  }

  /**
   * A reminder was given, for every time owed so far today. The one writer of `toldMins`. While the plan is still
   * settling it covers the times owed on either plan: a Pro learner back after the 72-hour licence lapsed was told at
   * 18:00 alone while the renewal was out, and again for 21:00 a moment later, once it came back (red team round 4,
   * RT4-W-2). Only the times owed on the plan read now are told (isDue), so a paused time is never told by this.
   */
  function markNotified(now = new Date()) {
    const c = getConfig();
    const k = dayMarks(c, now);
    dueMins(c, now, allowsSecondTime() || planSettling()).forEach((m) => k.told.add(m));
    write(LS_KEY, withMarks(c, k, now));
  }

  /**
   * Whether a time became a reminder only after it had passed: `at`, the moment it did, is today and at or after
   * the time. A time set on another day (a dialog left open across midnight) was set before any of today's passed.
   */
  function setLate(at, m, now) {
    return !!at && dayKey(at) === dayKey(now) && nowMinutes(at) >= m;
  }

  /**
   * The moment each time new to the reminders entered the fields of this opening, kept in the edit (beginEdit). It
   * is not the moment of whatever save comes later: judged at each save, a time set at 17:58 for 18:00 was "set
   * after it passed" by the notice box ticked at 18:00:30, and never reminded that day (red team round 4,
   * RT4-REM-1). A time leaves the map when it leaves the fields, so a time typed again later is set again then. One
   * that another tab put in the record before this save first saw it is not set late by this tab's clock: its mark,
   * if any, is the stored one (see carryMarks).
   */
  function noteEntries(edit, stored, fields, fresh, now) {
    const since = edit?.since || new Map();
    const inFields = fields.map(timeToMinutes);
    since.forEach((_, m) => inFields.includes(m) || since.delete(m));
    const record = activeTimes(stored).map(timeToMinutes);
    fresh.filter((m) => !since.has(m)).forEach((m) => since.set(m, record.includes(m) ? null : now));
    return since;
  }

  /**
   * Which passed times are not owed because the reminder was switched on after them: those up to the moment this
   * opening switched it on (`edit.onAt`). A save switches it on when it finds the stored record off and leaves it on;
   * a later save of the opening switches nothing (RT4-REM-1). A record found on was switched on before, here, as the
   * dialog opened, or in another tab, whose save wrote its own marks (seenSkips): judged against the opening, a
   * reminder switched on in another tab at 17:00 for 18:00 was switched on again by this dialog's save at 19:00, and
   * 18:00 never came; one switched off there at 17:30 and on here at 19:00 was taken as on all along, and 18:00 told
   * at once (the review of red team round 4, RV4-REM-2). Off and on in one opening is as if it had stayed on: switched
   * on again while the record is still off as this opening left it (`edit.offHere`), the moment stays.
   */
  function switchOnLate(edit, stored, enabled, now) {
    if (!edit) return () => !!enabled && !stored.enabled;
    const resumed = !stored.enabled && edit.offHere;
    if (enabled && !stored.enabled && !resumed) edit.onAt = now;
    edit.offHere = !enabled && (!!stored.enabled || resumed);
    return (m) => setLate(edit.onAt, m, now);
  }

  /**
   * Today's "not owed" marks as this opening has seen them stored, whichever tab wrote them. The record keeps a mark
   * only for a time in the fields, and only while the reminder is on, so in one opening a time taken out and put back,
   * or the reminder switched off and on, dropped the mark another tab wrote when it switched the reminder on after
   * that time, and the time was told at once (RV4-REM-2). A mark is for a time already passed: it holds for the day.
   */
  function seenSkips(edit, held, now) {
    if (!edit) return held.skip;
    const day = dayKey(now);
    if (edit.seen?.day !== day) edit.seen = { day, mins: new Set() };
    held.skip.forEach((m) => edit.seen.mins.add(m));
    return edit.seen.mins;
  }

  /**
   * Today's sets after the learner set the fields, judged against `before`, the record as the dialog opened
   * (beginEdit). A time that reminded when the dialog opened keeps its own marks, in whichever field it ends:
   * matched by place, a field that came to hold another field's time took over the old time's status, so dropping
   * a told first time silenced the evening one kept, and a free learner's paused second time, made the first,
   * was told at once (red team round 3, RT3-REM-2, RT3-REM-3). Each time told today (or itself a told time moved)
   * that the learner took out moves to one time new to the reminders, the earliest in the day first: it is not told
   * again (red team round 1), also after a second move in another opening. Which field holds which time decides
   * nothing: paired by the field's place, the same two times reminded twice or three times that day as the learner
   * had arranged them (the review of red team round 3, RV3-REM-1). A new time already past takes a move first, as
   * it is not owed anyway: a later new time is silenced only when a told time is left for it, one for one. Else, a
   * time is not owed today when it became a reminder after it had passed: a new time set then (noteEntries), or any
   * time when the reminder was switched on after it (switchOnLate), the first being tomorrow's. Judged at the moment
   * it happened, not at this save (RT4-REM-1). A time only "not owed" is no tell: moved on to a later time, it is
   * owed (RT3-REM-4). `held` is today's marks as `stored` now, from any tab: a time told while the dialog is open stays
   * told, and no save writes a tell, so another tab's save is never heard as one (RT3-REM-5). A time in the fields
   * keeps the "not owed" mark this opening has seen stored for it (seenSkips), as another tab that switched the
   * reminder on after it wrote it: rebuilt from this opening alone, it was dropped, and the time told at once
   * (RT4-REM-2). Marks of times not owed are written only while the reminder is on, and only for times in the fields.
   */
  function carryMarks(before, fields, now, edit, stored, enabled) {
    const was = dayMarks(before, now);
    const held = dayMarks(stored, now);
    const nowMin = nowMinutes(now);
    const opened = activeTimes(before).map(timeToMinutes);
    const kept = activeTimes({ times: fields }).map(timeToMinutes);
    const left = opened.filter((m) => !kept.includes(m) && (held.told.has(m) || was.moved.has(m))).length;
    const fresh = kept.filter((m) => !opened.includes(m));
    const since = noteEntries(edit, stored, fields, fresh, now);
    const seen = seenSkips(edit, held, now);
    const switchedLate = switchOnLate(edit, stored, enabled, now);
    const late = (m) => seen.has(m) || switchedLate(m) || (opened.includes(m) ? was.skip.has(m) : setLate(since.get(m), m, now));
    const k = { told: held.told, moved: new Set(fresh.slice(0, left)), skip: new Set() };
    for (const m of kept) {
      if (opened.includes(m) && was.moved.has(m)) k.moved.add(m);
      else if (enabled && !k.moved.has(m) && m <= nowMin && late(m)) k.skip.add(m);
    }
    return k;
  }

  /**
   * The dialog opened: what its saves are judged against (the review of red team round 2, RV-REM-1). A time
   * field fires `change` at each keystroke that makes a time, in Chromium as in Firefox, and the dialog saves on
   * each, so judged against the last save the told status followed the in-between values: 21:00 retyped as 22:00
   * at 19:00 passes through 13:00, which had passed and was marked told, and 22:00 took that over; a field
   * emptied on the way dropped its own. Against the opening record, any path to the same fields ends the same.
   * `since` and `onAt` keep when its new times were set and when it switched the reminder on (RT4-REM-1); `offHere`,
   * whether the reminder is off as this opening switched it off, and `seen`, today's stored "not owed" marks it has
   * seen (RV4-REM-2).
   */
  function beginEdit() {
    return { base: getConfig(), since: new Map(), onAt: null, offHere: false, seen: null };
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
    const fields = fieldsOf(times, stored);
    const next = { ...stored, enabled: !!enabled, times: fields, browserNotify: !!browserNotify };
    const marks = carryMarks(before, fields, now, edit, stored, next.enabled);
    write(LS_KEY, withMarks(next, marks, now));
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
