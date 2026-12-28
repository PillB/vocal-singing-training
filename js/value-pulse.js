/**
 * Value pulse — aggregate practice proof for home + pricing + Pro insights.
 * Competence / investment signals (SDT + ethical “show progress before ask”).
 */
(function (global) {
  "use strict";

  /**
   * Local calendar day. This used to be the UTC date, which in Lima turns over
   * at 19:00 — evening practice landed on "tomorrow" and broke real streaks.
   */
  function dayKey(iso) {
    try {
      const d = new Date(iso);
      if (!Number.isFinite(d.getTime())) return null;
      if (global.VTDays?.dayKey) return global.VTDays.dayKey(d);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    } catch {
      return null;
    }
  }

  /**
   * The local day a saved take belongs to. Takes saved since the day was
   * written down (js/storage.js) carry it; older ones are placed by their time
   * in the zone the page is in now. Working it out from the time alone moved a
   * take rated after midnight, or sung before a change of time zone, to the
   * wrong day.
   */
  function takeDay(h) {
    if (h && typeof h.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.day)) return h.day;
    return h && h.at ? dayKey(h.at) : null;
  }

  /**
   * Days practised in the plan's current week. They used to be logged by hand
   * ("Registro del día"); the Plan now counts them from the practice-day
   * ledger, and a hand-logged week keeps what it logged.
   */
  function planDays(plan) {
    const logged = (plan?.checkIns || []).length;
    const D = global.VTDays;
    const start = plan && plan.status !== "idle" && plan.startedAt ? dayKey(plan.startedAt) : null;
    if (!start || !D?.countDays) return logged;
    return Math.max(logged, D.countDays(start, D.addDays(start, 6)));
  }

  /**
   * When practice was last seen. Practice the ledger saw but progress did not
   * (an unrated guided step from before this fix, a held note): noon of that
   * day is close enough for "when did you last practise".
   */
  function ledgerLastAt(ledger, lastAt) {
    if (ledger.lastDay && (!lastAt || dayKey(lastAt) < ledger.lastDay)) {
      const d = global.VTDays.parseDay(ledger.lastDay);
      if (d) return d.toISOString();
    }
    return lastAt;
  }

  /** Seconds of practice the day ledger holds, every day of it; 0 without a ledger. */
  function ledgerSeconds(ledger) {
    let ledgerSec = 0;
    if (ledger) {
      Object.values(global.VTDays.read().days || {}).forEach((row) => {
        ledgerSec += Number(row?.sec) || 0;
      });
    }
    return ledgerSec;
  }

  /** 28-day sparkline buckets (sessions per day), oldest first. */
  function sparkline(progress) {
    const spark = [];
    const dayCounts = {};
    Object.keys(progress).forEach((exId) => {
      (progress[exId].history || []).forEach((h) => {
        const d = takeDay(h);
        if (d) dayCounts[d] = (dayCounts[d] || 0) + 1;
      });
    });
    for (let i = 27; i >= 0; i--) {
      const at = new Date();
      at.setHours(12, 0, 0, 0);
      at.setDate(at.getDate() - i);
      spark.push(dayCounts[dayKey(at)] || 0);
    }
    return spark;
  }

  /** The weekly sessions goal: 1 to 14, 3 when none is set. */
  function weeklyTarget() {
    const goals = global.VTStorage?.getGoals?.() || { weeklySessionsTarget: 3 };
    return Math.max(1, Math.min(14, Number(goals.weeklySessionsTarget) || 3));
  }

  /** The 12-week plan's part of the stats. */
  function planFields(plan) {
    return {
      planElement: plan?.element || null,
      planWeek: plan?.weekNumber || null,
      planStatus: plan?.status || "idle",
      checkIns: planDays(plan),
      completedElements: (plan?.completedElements || []).length
    };
  }

  /**
   * What the weakest-skill tip needs before it names a skill: three ratings of
   * it, sung on two different days. One bad day (a cold, a late night) is not
   * a weak skill, and a single take is mostly noise on a 1–5 scale.
   */
  const WEAKEST_MIN_TAKES = 3;
  const WEAKEST_MIN_DAYS = 2;

  /**
   * Whether the catalogue defines a metric as a 1–5 rating. A count (notes in
   * tune, held entries, fillers), a time or the learner's own answer is not
   * one, though its value can fall between 1 and 5: read as a rating, one
   * filler or one harmony note was named "your weakest skill". A learner's own
   * answer (selfReport: effort felt) is not a skill either: a low effort is
   * good news. A metric the catalogue no longer has is not counted.
   */
  function isRating(def) {
    if (!def || def.type !== "scale" || def.selfReport) return false;
    return Number(def.min ?? 1) === 1 && Number(def.max ?? 5) === 5;
  }

  /**
   * Who gave a saved 1–5 rating (js/app.js takeRatedBy, kept by js/storage.js):
   * "self" when the learner set that slider, "mode", "game" or "picture" when
   * one of the microphone's estimators wrote it, "tap" when a one-tap answer
   * did. Null for a slider left at the form's 3, and for every rating of a take
   * saved before the source was kept.
   */
  function ratedBy(h, id) {
    const by = h.ratedBy;
    if (!by || typeof by !== "object" || Array.isArray(by)) return null;
    return Object.prototype.hasOwnProperty.call(by, id) && typeof by[id] === "string" ? by[id] : null;
  }

  /** The microphone's estimators: a mode's own measure, the pitch game's time in the band, the pitch picture's cents. */
  const MIC_ESTIMATORS = ["mode", "game", "picture"];

  /**
   * The measure a rating belongs to: "self" for the learner's own rating of
   * that skill, "mic" for an estimate, null for a value that rates no skill. A
   * one-tap answer says how the whole take felt, and on takes saved before it
   * stopped writing the sliders (gap 6) it is on every slider alike, so it
   * ranks exercises, not skills; a slider left at the form's 3 was
   * never rated; a take saved before the source was kept can hold either, or
   * an estimate proven false since (docs/63, "Rating source").
   */
  function ratingFamily(by) {
    if (by === "self") return "self";
    return MIC_ESTIMATORS.includes(by) ? "mic" : null;
  }

  /** A saved value as a 1–5 rating: a number or the form's text of one; null for anything else. */
  function ratingValue(raw) {
    if (typeof raw !== "number" && typeof raw !== "string") return null;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 1 && v <= 5 ? v : null;
  }

  /**
   * One take's 1–5 ratings, each added to the group of its metric and of who
   * gave it. Each estimator is a measure of its own: the pitch game's share in
   * the band (2–5) is not the pitch match's cents at each locked note (1–5).
   */
  function addRatings(groups, h, isRatingId) {
    const day = h ? takeDay(h) : null;
    const m = h && h.metrics;
    if (!day || !m || typeof m !== "object") return;
    Object.keys(m).forEach((id) => {
      const v = ratingValue(m[id]);
      const by = ratedBy(h, id);
      const family = ratingFamily(by);
      if (v == null || !family || !isRatingId(id)) return;
      const key = `${id} ${by}`;
      if (!groups.has(key)) groups.set(key, { id, family, by, sum: 0, n: 0, days: new Set() });
      const g = groups.get(key);
      g.sum += v;
      g.n += 1;
      g.days.add(day);
    });
  }

  /** Two averages closer than this are the same average (floating-point sums of the same ratings). */
  const WEAKEST_TIE = 1e-9;

  /**
   * The skill with the lowest average among `groups` (one measure's), with what
   * it rests on: null when no group rests on WEAKEST_MIN_TAKES ratings on
   * WEAKEST_MIN_DAYS days, or when two skills share the lowest, as the tie used
   * to name whichever was read first: an order, not a weaker skill. Two
   * estimators tied on one skill leave no such choice, and it is named.
   */
  function lowestOf(groups) {
    let low = [];
    groups.forEach((g) => {
      if (g.n < WEAKEST_MIN_TAKES || g.days.size < WEAKEST_MIN_DAYS) return;
      const d = low.length ? g.sum / g.n - low[0].sum / low[0].n : -Infinity;
      if (d < -WEAKEST_TIE) low = [g];
      else if (d <= WEAKEST_TIE) low.push(g);
    });
    if (!low.length || low.some((g) => g.id !== low[0].id)) return null;
    const days = new Set();
    let sum = 0;
    let n = 0;
    low.forEach((g) => {
      sum += g.sum;
      n += g.n;
      g.days.forEach((d) => days.add(d));
    });
    return { metric: low[0].id, avg: sum / n, takes: n, days: days.size, by: low.map((g) => g.by).sort() };
  }

  /**
   * The weakest-skill tip over each exercise's last eight takes: the lowest of
   * the learner's own 1–5 ratings (weakestSelf) and the lowest of the
   * microphone's estimates (weakestMic). The two are different measures and
   * are never averaged together nor ranked against each other: the estimates
   * are bands of cents, some floored at 2, and self-ratings of pitch track
   * measured pitch poorly (Pfordresher & Brown 2007, Music Perception 25(2)).
   * Each is null before WEAKEST_MIN_TAKES ratings on WEAKEST_MIN_DAYS days,
   * and on a tie.
   */
  function weakestOf(progress) {
    const known = new Map();
    const isRatingId = (id) => {
      if (!known.has(id)) known.set(id, isRating(metricDef(id)));
      return known.get(id);
    };
    const groups = new Map();
    Object.keys(progress).forEach((exId) => {
      (progress[exId]?.history || []).slice(0, 8).forEach((h) => addRatings(groups, h, isRatingId));
    });
    const all = [...groups.values()];
    return {
      weakestSelf: lowestOf(all.filter((g) => g.family === "self")),
      weakestMic: lowestOf(all.filter((g) => g.family === "mic"))
    };
  }

  function compute() {
    const progress = global.VTStorage?.getProgress?.() || {};
    const holds = global.VTStorage?.getHoldLogs?.() || [];
    const plan = global.VTStorage?.getWeekPlan?.() || null;

    let sessions = 0;
    let totalSec = 0;
    let exercisesTouched = 0;
    let lastScoreSum = 0;
    let lastScoreN = 0;
    const days = new Set();
    let lastAt = null;

    Object.keys(progress).forEach((exId) => {
      const row = progress[exId];
      if (!row) return;
      const count = Number(row.completedCount) || (row.history || []).length || 0;
      if (count > 0) exercisesTouched += 1;
      sessions += count;
      (row.history || []).forEach((h) => {
        totalSec += Number(h.durationSec) || 0;
        if (h.at) {
          const d = takeDay(h);
          if (d) days.add(d);
          if (!lastAt || h.at > lastAt) lastAt = h.at;
        }
        if (h.score != null && Number.isFinite(Number(h.score))) {
          lastScoreSum += Number(h.score);
          lastScoreN += 1;
        }
      });
      if (row.lastAt && (!lastAt || row.lastAt > lastAt)) lastAt = row.lastAt;
    });

    let bestHold = 0;
    holds.forEach((h) => {
      const s = Number(h.seconds) || 0;
      if (s > bestHold) bestHold = s;
      if (h.at) {
        const d = dayKey(h.at);
        if (d) days.add(d);
      }
    });

    // Streak, practice days and rest days come from the local-day ledger
    // (js/practice-days.js), which also counts guided steps that were never
    // rated and is not capped at 50 takes per exercise.
    let streak = 0;
    let bestStreak = 0;
    let practiceDays = days.size;
    let restBank = 0;
    let daysAway = null;
    let todayDone = false;
    const ledger = global.VTDays?.summary?.();
    if (ledger) {
      streak = ledger.streak;
      bestStreak = ledger.best;
      practiceDays = ledger.practiceDays;
      restBank = ledger.rest.bank;
      daysAway = ledger.daysAway;
      todayDone = ledger.todayDone;
      lastAt = ledgerLastAt(ledger, lastAt);
    }

    // Practice time comes from the day ledger, which is not capped. The history
    // keeps the newest 50 takes of each exercise, so past that its sum stops
    // growing while Sesiones (completedCount) goes on. The history still sets a
    // floor for a record whose ledger has not caught up with it.
    totalSec = Math.max(totalSec, ledgerSeconds(ledger));
    const minutes = Math.round(totalSec / 60);
    const avgScore = lastScoreN ? lastScoreSum / lastScoreN : null;

    // The weakest-skill tip: the lowest self-rating and the lowest mic estimate, and what each rests on
    const weakest = weakestOf(progress);

    // 28-day sparkline buckets (sessions per day)
    const spark = sparkline(progress);

    const holdTrend = holds
      .slice(0, 5)
      .map((h) => Number(h.seconds) || 0)
      .reverse();

    // Sessions this week, from local Monday 00:00
    const now = new Date();
    const day = (now.getDay() + 6) % 7; // Mon=0
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - day, 0, 0, 0, 0);
    const weekKey = dayKey(weekStart);
    let sessionsThisWeek = 0;
    Object.keys(progress).forEach((exId) => {
      (progress[exId].history || []).forEach((h) => {
        const d = takeDay(h);
        if (d && d >= weekKey) sessionsThisWeek += 1;
      });
    });

    const weekly = weeklyTarget();

    return {
      sessions,
      minutes,
      totalSec,
      exercisesTouched,
      bestHoldSec: bestHold,
      activeDays: practiceDays,
      practiceDays,
      streak,
      bestStreak,
      restBank,
      daysAway,
      todayDone,
      lastAt,
      avgScore,
      ...planFields(plan),
      spark,
      holdTrend,
      ...weakest,
      sessionsThisWeek,
      weeklyTarget: weekly,
      weekKey,
      goalMet: sessionsThisWeek >= weekly
    };
  }

  /** "Pace / rate control" -> "pace-rate-control", as the plan.el.* keys spell it. */
  function slug(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  }

  /**
   * A plan focus in the interface language. The plan stores the English name so
   * plans saved earlier keep working; the words shown come from plan.el.*.
   */
  function elementName(el) {
    const key = `plan.el.${slug(el)}`;
    const out = global.VTI18n?.t?.(key);
    return out && out !== key ? out : String(el || "");
  }

  /**
   * The page's own way of naming a metric (js/app.js: metricLabel), handed over
   * once it exists. Its Spanish names live in that file, and a second copy here
   * would drift.
   */
  let metricLabeler = null;
  function setMetricLabeler(fn) {
    metricLabeler = typeof fn === "function" ? fn : null;
  }

  /** The catalogue's definition of a metric id, as the exercises declare it. */
  function metricDef(id) {
    const catalog = global.VT_EXERCISES || {};
    for (const track of Object.keys(catalog)) {
      for (const ex of catalog[track] || []) {
        const def = (ex.metrics || []).find((m) => m && m.id === id);
        if (def) return def;
      }
    }
    // Not in the catalogue any more: "pitchComfort" reads "Pitch comfort".
    const words = String(id).replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    return { id, label: words.charAt(0).toUpperCase() + words.slice(1) };
  }

  /** A metric id as a learner reads it, in the interface language. */
  function metricName(id) {
    const def = metricDef(id);
    try {
      const named = metricLabeler && metricLabeler(def);
      if (named) return named;
    } catch {
      /* fall back to the catalogue's own label */
    }
    return def.label || String(id);
  }

  /** Saved takes of exercises scored on singing in tune (js/pitch-check.js PITCH_MODES). */
  function pitchTakes() {
    const modes = new Set(global.VTPitchCheck?.PITCH_MODES || []);
    const progress = global.VTStorage?.getProgress?.() || {};
    let n = 0;
    Object.values(global.VT_EXERCISES || {}).forEach((list) => {
      (Array.isArray(list) ? list : []).forEach((ex) => {
        if (ex && modes.has(ex.practice?.mode)) n += (progress[ex.id]?.history || []).length;
      });
    });
    return n;
  }

  /**
   * The Pro tip's pitch line, from the unaided pitch check alone
   * (VTPitchCheck.advice): the only number in the app that may say someone
   * sings more, or less, in tune. Null when it has nothing to add: under 3
   * pitch takes, or a check too recent to repeat with nothing to compare.
   */
  function checkFocus(isEs) {
    const PC = global.VTPitchCheck;
    if (!PC || typeof PC.advice !== "function" || pitchTakes() < 3) return null;
    const a = PC.advice();
    const ch = a.outcome.change;
    const c = (x) => `${Math.round(x)}¢`;
    if (a.kind === "first") {
      return isEs
        ? "Foco: haz el Chequeo de afinación (Historial, 3 min sin ayudas en pantalla): es tu punto de partida para saber si afinas mejor."
        : "Focus: take the pitch check (History, 3 min with no help on screen): your starting point to tell whether you sing more in tune.";
    }
    if (a.kind === "repeat") {
      const err = c(a.outcome.latest.summary.meanAbs);
      return isEs
        ? `Foco: repite el Chequeo de afinación; el último fue hace ${a.days} días (${err} de error medio).`
        : `Focus: take the pitch check again; the last one was ${a.days} days ago (${err} mean error).`;
    }
    if (a.kind !== "result") return null;
    if (ch.change === "better") {
      return isEs
        ? `Afinación sin ayudas: ${c(ch.from)} → ${c(ch.to)} de error medio, una mejora mayor que el margen de medida (${c(ch.bar)}). Sigue con notas sueltas y escalas.`
        : `Singing in tune with no help: ${c(ch.from)} → ${c(ch.to)} mean error, better by more than the measurement margin (${c(ch.bar)}). Keep going with single notes and scales.`;
    }
    if (ch.change === "worse") {
      return isEs
        ? `Afinación sin ayudas: ${c(ch.from)} → ${c(ch.to)} de error medio, más que el margen de medida (${c(ch.bar)}). Un mal día también cuenta: repítelo otro día antes de cambiar nada.`
        : `Singing in tune with no help: ${c(ch.from)} → ${c(ch.to)} mean error, worse by more than the measurement margin (${c(ch.bar)}). A bad day counts too: take it again another day before changing anything.`;
    }
    return isEs
      ? `Afinación sin ayudas: sin cambio medible (${c(ch.from)} → ${c(ch.to)}, margen ${c(ch.bar)}). Sigue practicando y repítelo dentro de dos semanas.`
      : `Singing in tune with no help: no measurable change (${c(ch.from)} → ${c(ch.to)}, margin ${c(ch.bar)}). Keep practising and take it again in two weeks.`;
  }

  /** Where a weakest rating came from, [es, en]: the tip never passes an estimate off as the learner's word, or the reverse. */
  const SOURCE_WORDS = {
    self: ["tu autoevaluación", "self-rated"],
    mic: ["estimación del micrófono", "mic estimate"]
  };

  /**
   * A metric's name without the "(self)" / "(autoevaluación)" its label may
   * end in: the tip says where the rating came from, and the first label of
   * "accuracy" (s3's "Note accuracy (self)") named a mic estimate "(self)".
   */
  function withoutSourceTag(name) {
    return String(name).replace(/\s*\((?:self|autoevaluación)\)\s*$/i, "");
  }

  /** One reading in the tip: "~2.0/5, mic estimate, 3 takes over 2 days". */
  function readingText(w, family, isEs) {
    const avg = Number(w.avg).toFixed(1);
    const words = SOURCE_WORDS[family];
    return isEs ? `~${avg}/5, ${words[0]}, ${w.takes} tomas en ${w.days} días` : `~${avg}/5, ${words[1]}, ${w.takes} takes over ${w.days} days`;
  }

  /**
   * The weakest-skill tip: the learner's lowest self-rating and the
   * microphone's lowest estimate, each with its source and the takes and days
   * it rests on. One skill lowest by both measures is named once, with both.
   */
  function weakestFocus(s, isEs) {
    const named = [];
    [["self", s.weakestSelf], ["mic", s.weakestMic]].forEach(([family, w]) => {
      if (!w) return;
      const same = named.find((x) => x.metric === w.metric);
      if (same) same.readings.push(readingText(w, family, isEs));
      else named.push({ metric: w.metric, readings: [readingText(w, family, isEs)] });
    });
    const items = named.map((x) => {
      const name = withoutSourceTag(metricName(x.metric));
      return isEs ? `«${name}» (${x.readings.join("; ")})` : `“${name}” (${x.readings.join("; ")})`;
    });
    if (items.length > 1) {
      return isEs
        ? `Foco: tu métrica más baja reciente en cada medida: ${items[0]} y ${items[1]}. Repite esos ejercicios con calma.`
        : `Focus: your lowest recent metric by each measure: ${items[0]} and ${items[1]}. Revisit those drills calmly.`;
    }
    return isEs
      ? `Foco: tu métrica más baja reciente es ${items[0]}. Repite ese ejercicio con calma.`
      : `Focus: your lowest recent metric is ${items[0]}. Revisit that drill calmly.`;
  }

  function coachFocus(stats, isEs) {
    const s = stats || compute();
    if (s.sessions === 0) {
      return isEs
        ? "Empieza con un ejercicio básico y guarda la sesión para construir tu línea base."
        : "Start a basic exercise and save the session to build your baseline.";
    }
    if (s.streak < 2) {
      return isEs
        ? "Foco: practica 2 días seguidos — la consistencia supera la intensidad."
        : "Focus: practice 2 days in a row — consistency beats intensity.";
    }
    // Whether you sing more in tune is the pitch check's to say, not a take's score
    const pitch = checkFocus(isEs);
    if (pitch) return pitch;
    // No focus on seconds held (gap 6): the engine's holds count fry and gaps
    // it bridged, and a longer hold is not a better voice. A goal of seconds
    // invites pushing on to the end of the breath, the max-duration chase the
    // breath exercises already refuse (tests/node/technical-coaching.test.mjs).
    if (s.weakestSelf || s.weakestMic) return weakestFocus(s, isEs);
    if (!s.goalMet) {
      return isEs
        ? `Foco: ${s.sessionsThisWeek}/${s.weeklyTarget} sesiones esta semana — completa el objetivo.`
        : `Focus: ${s.sessionsThisWeek}/${s.weeklyTarget} sessions this week — finish the goal.`;
    }
    return isEs
      ? "Buen ritmo. Exporta el pack coach o sube un peldaño (arpegio / progresión Pro)."
      : "Solid pace. Export the coach pack or step up (arpeggio / Pro progression).";
  }

  /**
   * Achievements for the coach export: the logros of Tu camino
   * (js/voice-path.js), earned ones only, as they never go back. The list
   * below is the old badge grid, kept for a page without that file.
   * @returns {{ id: string, unlocked: boolean, title?: string, group?: string }[]}
   */
  function achievements(stats) {
    const path = global.VTPath;
    if (path) return path.earned().map((id) => ({ id, unlocked: true, title: path.logroText(id).title, group: path.logroText(id).group }));
    const s = stats || compute();
    const flags = global.VTStorage?.getAchievementFlags?.() || {};
    const list = [
      { id: "first_save", unlocked: s.sessions >= 1 },
      { id: "sessions_5", unlocked: s.sessions >= 5 },
      { id: "streak_3", unlocked: s.streak >= 3 },
      { id: "hold_5", unlocked: s.bestHoldSec >= 5 },
      { id: "hold_10", unlocked: s.bestHoldSec >= 10 },
      { id: "exercises_5", unlocked: s.exercisesTouched >= 5 },
      { id: "plan_checkin", unlocked: s.checkIns >= 1 },
      { id: "goal_week", unlocked: !!s.goalMet },
      { id: "export_once", unlocked: !!flags.exported }
    ];
    return list;
  }

  /**
   * GitHub-style year heatmap: last 52 weeks × 7 days of practice intensity.
   * @returns {{ cells: { date: string, count: number }[], weeks: number, max: number }}
   */
  function heatmap(weeks = 26) {
    const counts = {};
    // The day ledger is the record of which days were practised, written in the
    // zone each take was sung in; Historial's calendar and counter read it alone.
    // The map reads it alone as well. Placing takes by their time in whatever
    // zone the page is in now added days the calendar did not have.
    const ledgerDays = global.VTDays?.read?.()?.days;
    if (ledgerDays) {
      Object.keys(ledgerDays).forEach((k) => {
        if (global.VTDays.counts(ledgerDays[k])) counts[k] = Math.max(1, Number(ledgerDays[k].n) || 1);
      });
    } else {
      const progress = global.VTStorage?.getProgress?.() || {};
      const holds = global.VTStorage?.getHoldLogs?.() || [];
      Object.keys(progress).forEach((exId) => {
        (progress[exId].history || []).forEach((h) => {
          const d = takeDay(h);
          if (d) counts[d] = (counts[d] || 0) + 1;
        });
      });
      holds.forEach((h) => {
        const d = dayKey(h.at);
        if (d) counts[d] = (counts[d] || 0) + 1;
      });
    }

    const cells = [];
    const nDays = Math.max(7, Math.min(52, weeks) * 7);
    // Local weeks, Monday first, ending on the Sunday of this week
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const dow = (today.getDay() + 6) % 7;
    const start = new Date(today);
    start.setDate(start.getDate() - (nDays - 1 - (6 - dow)));
    const todayKey = dayKey(today);

    let max = 0;
    for (let i = 0; i < nDays; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      const key = dayKey(d);
      const c = counts[key] || 0;
      if (c > max) max = c;
      cells.push({ date: key, count: c, dow: (d.getDay() + 6) % 7, future: key > todayKey });
    }
    return { cells, weeks: Math.ceil(nDays / 7), max: Math.max(1, max) };
  }

  /** The Spanish narrative's sentences, for stats with something saved. */
  function narrativeEs(s) {
    const parts = [];
    parts.push(
      `Has completado ${s.sessions} ${s.sessions === 1 ? "sesión" : "sesiones"} en ${s.exercisesTouched} ejercicio${s.exercisesTouched === 1 ? "" : "s"}` +
        (s.minutes ? ` (~${s.minutes} min de práctica registrada)` : "") +
        "."
    );
    if (s.streak > 1) parts.push(`Racha activa: ${s.streak} días seguidos.`);
    else if (s.activeDays > 0) parts.push(`Días con práctica: ${s.activeDays}.`);
    if (s.bestHoldSec >= 2) {
      parts.push(`Sonido seguido más largo: ${s.bestHoldSec.toFixed(1)}s.`);
    }
    if (s.avgScore != null) {
      parts.push(`Puntaje medio reciente: ${s.avgScore.toFixed(1)}/10.`);
    }
    if (s.planElement) {
      parts.push(
        `Plan 12 semanas: semana ${s.planWeek || "—"}, foco «${elementName(s.planElement)}» (${s.checkIns} ${s.checkIns === 1 ? "registro" : "registros"}).`
      );
    }
    parts.push(
      "Siguiente paso de coach: exporta este progreso o usa varios perfiles si entrenas a más de una voz."
    );
    return parts;
  }

  /** The English narrative's sentences, for stats with something saved. */
  function narrativeEn(s) {
    const parts = [];
    parts.push(
      `You've completed ${s.sessions} session${s.sessions === 1 ? "" : "s"} across ${s.exercisesTouched} exercise${s.exercisesTouched === 1 ? "" : "s"}` +
        (s.minutes ? ` (~${s.minutes} min logged)` : "") +
        "."
    );
    if (s.streak > 1) parts.push(`Active streak: ${s.streak} days.`);
    else if (s.activeDays > 0) parts.push(`Days with practice: ${s.activeDays}.`);
    if (s.bestHoldSec >= 2) parts.push(`Longest unbroken sound: ${s.bestHoldSec.toFixed(1)}s.`);
    if (s.avgScore != null) parts.push(`Recent avg score: ${s.avgScore.toFixed(1)}/10.`);
    if (s.planElement) {
      parts.push(
        `12-week plan: week ${s.planWeek || "—"}, focus “${elementName(s.planElement)}” (${s.checkIns} ${s.checkIns === 1 ? "check-in" : "check-ins"}).`
      );
    }
    parts.push(
      "Coach next step: export this progress or use multi-profile if you train more than one voice."
    );
    return parts;
  }

  /** Human narrative for Pro Insights / export (ES|EN via isEs flag). */
  function narrative(stats, isEs) {
    const s = stats || compute();
    if (!s.sessions && !s.bestHoldSec) {
      return isEs
        ? "Aún no hay sesiones guardadas. Completa un ejercicio y guarda métricas para ver tu progreso."
        : "No saved sessions yet. Finish an exercise and save metrics to see your progress.";
    }
    const parts = isEs ? narrativeEs(s) : narrativeEn(s);
    return parts.join(" ");
  }

  /**
   * Soft upgrade moment type after meaningful success.
   * Returns null if no prompt or already Pro / recently dismissed.
   */
  function suggestUpgradeMoment(stats, entitlement) {
    if (entitlement?.pro && entitlement?.source !== "trial") return null;
    const s = stats || compute();
    let trialDaysLeft = null;
    if (entitlement?.status === "trial" && entitlement.expiresAt) {
      trialDaysLeft = Math.max(
        0,
        Math.ceil((Date.parse(entitlement.expiresAt) - Date.now()) / 86400000)
      );
    }
    if (trialDaysLeft != null && trialDaysLeft <= 2) {
      return { id: "trial_ending", priority: 10, trialDaysLeft };
    }
    if (s.sessions >= 3 && s.sessions < 20) {
      return { id: "sessions_3", priority: 5, sessions: s.sessions };
    }
    // No "new record" moment for seconds held: see coachFocus.
    if (s.checkIns >= 2) {
      return { id: "plan_active", priority: 3 };
    }
    if (s.sessions === 1) {
      return { id: "first_save", priority: 2 };
    }
    return null;
  }

  function dismissedKey(id) {
    return `vt_value_prompt_${id}`;
  }

  function isDismissed(id) {
    try {
      return sessionStorage.getItem(dismissedKey(id)) === "1";
    } catch {
      return false;
    }
  }

  function dismiss(id) {
    try {
      sessionStorage.setItem(dismissedKey(id), "1");
    } catch {
      /* ignore */
    }
  }

  global.VTValuePulse = {
    compute,
    narrative,
    coachFocus,
    achievements,
    heatmap,
    suggestUpgradeMoment,
    isDismissed,
    dismiss,
    setMetricLabeler
  };
})(window);
