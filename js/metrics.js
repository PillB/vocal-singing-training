/**
 * Exercise scoring from rubrics — transparent & non-judgmental
 */
(function (global) {
  "use strict";

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
  }

  /** Score card copy in the interface language (js/i18n.js "metrics.*"). */
  function tt(key, vars) {
    return global.VTI18n?.t?.(key, vars) ?? key;
  }

  /** 90 → "1:30" */
  function clock(sec) {
    sec = Math.max(0, Math.round(sec));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  }

  function isTimeMetric(m) {
    return !!m && m.type === "number" && m.unit === "min";
  }

  /** Practice time, scored from the clock when the field was left blank. */
  function scoreTime(m, val, opts) {
    const typed = val == null || Number.isNaN(val) ? null : val * 60;
    const sec = typed > 0 ? typed : opts.timeSec > 0 ? opts.timeSec : typed;
    const goal = opts.targetSec > 0 ? opts.targetSec : (m.target != null ? Number(m.target) : 1) * 60;
    if (sec == null) return { skipped: true };
    return {
      points: clamp((sec / goal) * 5, 0, 5),
      mMax: 5,
      detail: tt("metrics.timeOf", { done: clock(sec), total: clock(goal) }) + (sec >= goal - 1 ? " ✓" : "")
    };
  }

  /**
   * A 1–5 rating. Not rated is not a rating: the slider's starting 3 used to be
   * saved as one (6.0 / 10 for a form nobody touched), and a blank one counted
   * 0 of 5 (gap 6).
   */
  function scoreScale(m, val) {
    if (val == null || Number.isNaN(val)) return { skipped: true };
    const mMax = m.max || 5;
    const v = clamp(val, m.min || 1, mMax);
    return { points: v, mMax, detail: `${v} / ${mMax}` };
  }

  function scoreNumber(m, val) {
    const target = m.target != null ? Number(m.target) : 1;
    // A count left blank was not counted, so it is not scored as a
    // zero: one tap on "Fácil" used to come out 5/10.
    if (val == null || Number.isNaN(val)) return { skipped: true };
    const unit = m.unit ? " " + m.unit : "";
    // e.g. filler count: lower is better
    if (target <= 0) return { points: clamp(5 - Math.min(5, val / 2), 0, 5), mMax: 5, detail: tt("metrics.lowerBetter", { val: `${val}${unit}` }) };
    // already scale-like if mis-typed
    if (m.id === "breathiness") return { points: clamp(val, 0, 5), mMax: 5, detail: `${val}` };
    const ratio = clamp(val / target, 0, 1.2);
    return { points: clamp(ratio * 5, 0, 5), mMax: 5, detail: tt("metrics.vsTarget", { val: `${val}${unit}`, target: `${target}${unit}` }) };
  }

  /**
   * An answer only the learner can give (effort felt, 0–10). It is kept with
   * the take and shown, but it never adds to or takes from the score: a high
   * effort is a reason to rest, not a bad mark, and a low one is not a prize.
   */
  function scoreSelfReport(m, val) {
    const answered = val != null && !Number.isNaN(val);
    const detail = answered
      ? tt("metrics.selfReport", { val: `${clamp(val, m.min || 0, m.max || 10)}/${m.max || 10}` })
      : tt("metrics.selfReportBlank");
    return { skipped: true, detail };
  }

  function scoreMetric(m, val, opts) {
    if (m.selfReport) return scoreSelfReport(m, val);
    if (isTimeMetric(m)) return scoreTime(m, val, opts);
    if (m.type === "scale") return scoreScale(m, val);
    if (m.type === "number") return scoreNumber(m, val);
    return { points: 0, mMax: 5, detail: "" };
  }

  /**
   * One metric's row of the breakdown (its points to a tenth, out of its max:
   * 0 of 0 when nothing was entered, and where the number came from when that
   * is known) and its unrounded points.
   */
  function metricRow(m, raw, opts) {
    const val = raw === "" || raw == null ? null : Number(raw);
    const r = scoreMetric(m, val, opts);
    if (r.skipped) {
      const detail = r.detail || tt(m.type === "scale" ? "metrics.notRatedCounted" : "metrics.notCounted");
      const row = { id: m.id, label: m.label, points: 0, max: 0, detail, skipped: true, ...(m.selfReport ? { selfReport: true } : {}) };
      return { row, points: 0 };
    }
    const source = (opts.sources || {})[m.id] || null;
    const row = {
      id: m.id,
      label: m.label,
      points: Math.round(r.points * 10) / 10,
      max: r.mMax,
      detail: withSource(r.detail, source),
      skipped: false,
      ...(source ? { source } : {})
    };
    return { row, points: r.points };
  }

  function summaryFor(pct) {
    if (pct >= 85) return tt("metrics.sum.strong");
    if (pct >= 65) return tt("metrics.sum.solid");
    if (pct >= 40) return tt("metrics.sum.start");
    return tt("metrics.sum.low");
  }

  /**
   * The one-tap answers to "¿Cómo te fue?" as points on the 1–5 scale. A tap is
   * one answer about the whole take: it is scored once, as its own row, and is
   * never copied into the sliders the learner left unrated (gap 6: a "Fácil"
   * used to write 5 into every self-rating, and those 5s read as ratings of
   * each skill in "your weakest skill").
   */
  const FEEL = Object.freeze({ easy: 5, ok: 3, hard: 2 });

  /**
   * The smallest score change shown as a change (↑ / ↓), on the 0–10 score.
   * There is no measured minimal detectable change (MDC95 = 1.96 · √2 · SEM)
   * for this score yet: it needs test-retest data from real learners. Until
   * then a whole point is the floor. It is the score's own grain (one step on
   * one of two sliders), and still below the 2 points held as a meaningful
   * change on an 11-point self-rating (Farrar et al. 2001, PMID 11690728).
   * Main drew an arrow for 0.05.
   */
  const MIN_REAL_CHANGE = 1;

  /** Where a stored value came from, as the breakdown names it. */
  const SOURCES = ["measured", "self", "tap"];

  /** A row's detail with where its number came from, when that is known. */
  function withSource(detail, source) {
    return SOURCES.includes(source) ? `${detail} · ${tt(`metrics.src.${source}`)}` : detail;
  }

  /** The one-tap answer as a row of the score, or null when there is none. */
  function feelRow(feel) {
    if (!Object.prototype.hasOwnProperty.call(FEEL, feel)) return null;
    return {
      id: "feel",
      label: tt("rate.feelLabel"),
      points: FEEL[feel],
      max: 5,
      detail: withSource(tt(`rate.${feel}`), "tap"),
      skipped: false,
      source: "tap"
    };
  }

  const Metrics = {
    FEEL,
    MIN_REAL_CHANGE,

    /**
     * Last score against this one: "up", "down", "same" for a change under
     * MIN_REAL_CHANGE, or null when either is not a number. Compared in
     * tenths, as the score is shown: 8.2 - 7.2 is 0.999… in floating point.
     */
    change(prev, next) {
      if (prev == null || next == null || prev === "" || next === "") return null;
      const a = Number(prev);
      const b = Number(next);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      const tenths = Math.round((b - a) * 10);
      if (Math.abs(tenths) < MIN_REAL_CHANGE * 10) return "same";
      return tenths > 0 ? "up" : "down";
    },

    /** Practice time in minutes (duration, minutes with the straw): scored from the clock. */
    isTimeMetric,

    /**
     * @param {Array} metricDefs from exercise
     * @param {Object} values user-entered values
     * @param {{ timeSec?: number, targetSec?: number, feel?: string, sources?: Object<string, string> }} [opts]
     *   timeSec: how long the take ran, used for a time metric left blank;
     *   targetSec: the length it was asked for (a guided step's own timer),
     *   which replaces the catalog's minutes. A 1:30 step used to be scored
     *   against 5 minutes and came out 2/5. feel: the one-tap answer (FEEL),
     *   scored as one row of its own. sources: where each value came from
     *   ("measured" or "self"), named in its row.
     * @returns {{ score: number, max: number, pct: number, breakdown: Array, summary: string }}
     */
    compute(metricDefs, values, opts = {}) {
      if (!metricDefs || !metricDefs.length) {
        return {
          score: 0,
          max: 0,
          pct: 0,
          breakdown: [],
          summary: tt("metrics.none")
        };
      }

      // Points are added unrounded; each row shows them to a tenth.
      const scored = metricDefs.map((m) => metricRow(m, values[m.id], opts));
      const tap = feelRow(opts.feel);
      if (tap) scored.push({ row: tap, points: tap.points });
      const breakdown = scored.map((x) => x.row);
      let total = 0;
      let max = 0;
      for (const x of scored) {
        total += x.points;
        max += x.row.max;
      }

      const pct = max > 0 ? Math.round((total / max) * 100) : 0;
      const score = Math.round((total / (max || 1)) * 100) / 10; // 0–10 style

      return {
        score: clamp(score, 0, 10),
        // Nothing scored (every count left blank) reads "—", not 0 / 10.
        max: max > 0 ? 10 : 0,
        pct,
        breakdown,
        summary: max === 0 ? tt("metrics.sum.unrated") : summaryFor(pct),
        how: tt("metrics.how")
      };
    },

    clock,

    formatScore(result) {
      if (!result || result.max === 0) return "—";
      return `${result.score.toFixed(1)} / 10`;
    }
  };

  global.VTMetrics = Metrics;
})(window);
