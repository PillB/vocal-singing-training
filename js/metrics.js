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

  function scoreScale(m, val) {
    const mMax = m.max || 5;
    const v = val == null ? 0 : clamp(val, m.min || 1, mMax);
    return { points: v, mMax, detail: val == null ? tt("metrics.notRated") : `${v} / ${mMax}` };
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

  function summaryFor(pct) {
    if (pct >= 85) return tt("metrics.sum.strong");
    if (pct >= 65) return tt("metrics.sum.solid");
    if (pct >= 40) return tt("metrics.sum.start");
    return tt("metrics.sum.low");
  }

  const Metrics = {
    /** Practice time in minutes (duration, minutes with the straw): scored from the clock. */
    isTimeMetric,

    /**
     * @param {Array} metricDefs from exercise
     * @param {Object} values user-entered values
     * @param {{ timeSec?: number, targetSec?: number }} [opts]
     *   timeSec: how long the take ran, used for a time metric left blank;
     *   targetSec: the length it was asked for (a guided step's own timer),
     *   which replaces the catalog's minutes. A 1:30 step used to be scored
     *   against 5 minutes and came out 2/5.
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

      let total = 0;
      let max = 0;
      const breakdown = [];

      for (const m of metricDefs) {
        const raw = values[m.id];
        const val = raw === "" || raw == null ? null : Number(raw);
        const r = scoreMetric(m, val, opts);
        if (r.skipped) {
          r.points = 0;
          r.mMax = 0;
          r.detail = r.detail || tt("metrics.notCounted");
        }
        total += r.points;
        max += r.mMax;
        breakdown.push({
          id: m.id,
          label: m.label,
          points: Math.round(r.points * 10) / 10,
          max: r.mMax,
          detail: r.detail,
          skipped: !!r.skipped,
          ...(m.selfReport ? { selfReport: true } : {})
        });
      }

      const pct = max > 0 ? Math.round((total / max) * 100) : 0;
      const score = Math.round((total / (max || 1)) * 100) / 10; // 0–10 style

      return {
        score: clamp(score, 0, 10),
        // Nothing scored (every count left blank) reads "—", not 0 / 10.
        max: max > 0 ? 10 : 0,
        pct,
        breakdown,
        summary: summaryFor(pct),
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
