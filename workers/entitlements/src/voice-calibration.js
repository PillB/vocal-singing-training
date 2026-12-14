/**
 * The voice-type finder's live calibration: what people who know their voice
 * type say, turned into the anchors the finder scores a voice against.
 *
 * The finder (js/voice-type.js) places a voice by five cues, each with an
 * anchor per type: the lowest and highest note held, the centre of a song,
 * the register shift and the speaking pitch. Its anchors come from the
 * literature (data/voice-type-reference.v1.json), for trained voices. This
 * module moves them toward what the finder's own users measure, from one
 * event the page sends when somebody says what type they are:
 *
 *   finder_label {type, src, when, low, high, center, speak, brk, ms, pick}
 *     type   the type they say they are (one of ORDER)
 *     src    "teacher" (a teacher or choir director told them) or "self"
 *     when   "before": they said it before the test measured them (they
 *            picked "I already know my type", then took the test);
 *            "after": said on the result screen, having seen the result
 *     low..brk  what the test measured, as MIDI notes rounded to 0.5
 *            (center only when a song was sung: a band's midpoint is not one)
 *     ms     milliseconds from opening the test to sending; pick: from
 *            opening the question to answering it
 *
 * Every label is a claim, not a fact, and some will be wrong, careless or
 * made up. What stands between a label and the anchors, in order:
 *
 * 1. The ingest's own gates (events.js): the site's origin, no automation
 *    flag, a limit per address, per browser and per day.
 * 2. labelProblems(): a type the measured range rules out (the finder's own
 *    three-sigma rule, against the literature's anchors, which never move), a
 *    range no voice has, an answer faster than a person reads.
 * 3. A measured take (finder_done) from the same browser in the hours before.
 * 4. At most LABELS_PER_BLOCK labels a day from one block of addresses.
 * 5. Only a browser's latest label counts; a refused one removes the earlier.
 * 6. The anchors move by a weighted median (half the weight would have to
 *    agree to move it), shrunk toward the literature by N0 labels' worth of
 *    weight, and never more than TRUST_ST semitones from it.
 *
 * Accepted labels live in voice_labels, one row per browser, and the anchors
 * they give in one voice_calibration row, worked out again by the ingest path
 * at most every RECOMPUTE_SECONDS once a label has arrived. The public route
 * reads that row and nothing else and writes nothing, so no request can make
 * the database read every label, and no anonymous GET spends a write.
 * docs/66 §17 gives the sources and the trade-offs.
 */

import { ensureSchema, hitRateLimit } from "./db.js";

/** Low to high, as js/voice-type.js ORDER. */
export const ORDER = ["bass", "baritone", "tenor", "contralto", "mezzo", "soprano"];
export const CUES = ["low", "center", "high", "brk", "speak"];

/**
 * The literature's anchors, as MIDI notes in ORDER: js/voice-type.js ANCHORS
 * (workers/entitlements/test/voice-calibration.test.mjs keeps the two equal).
 */
export const PRIOR_ANCHORS = {
  low: [41, 45, 48, 53, 55, 57],
  center: [50, 53, 56, 58, 61, 64],
  high: [62, 65, 69, 72, 76, 79],
  brk: [61, 64, 67, 68, 64, 63],
  speak: [44, 46, 47, 54, 55, 56]
};

/**
 * How far a measured cue may sit from the claimed type's anchor before the
 * label is refused: three of the finder's own sigmas (js/voice-type.js
 * SIGMA x AGREE_SIGMA), the distance past which the finder itself will not
 * name that type. A bass who says "soprano" is refused by the same rule that
 * keeps the finder from calling him one. Always against PRIOR_ANCHORS: a gate
 * that followed the moved anchors could be walked, a little each day, by the
 * labels it lets in.
 */
export const PLAUSIBLE_ST = { low: 9, center: 9, high: 12 };

/** The notes a voice can reach at all (E1 to C7), and how wide a measured band may be. */
export const MIDI_MIN = 28;
export const MIDI_MAX = 96;
export const BAND_MIN_ST = 6;
export const BAND_MAX_ST = 36;

/** Faster than this from opening the test, or from opening the question, is not a person reading it. */
export const MIN_TEST_MS = 15000;
export const MIN_PICK_MS = 1500;

/** A label counts only after a measured take (finder_done) from the same browser within this long before it. */
export const TAKE_WINDOW_S = 6 * 3600;

/** A teacher's word counts fully; the singer's own guess, half (self-reports of voice type are unreliable). */
export const SOURCE_WEIGHT = { teacher: 1, self: 0.5 };
/** Said before the result was shown, fully; after seeing it, half (people lean toward what they were told). */
export const WHEN_WEIGHT = { before: 1, after: 0.5 };

/** Labels one block of addresses (an IPv4 address or an IPv6 /56) may add in a day: a choir on one network fits. */
export const LABELS_PER_BLOCK = [20, 86400];

/** The literature counts as this many labels; less than MIN_SUPPORT labels' weight moves nothing. */
export const N0 = 25;
export const MIN_SUPPORT = 3;
/** No anchor moves more than this many semitones from the literature, however many agree. */
export const TRUST_ST = 3;

/** How far back labels count (the events table keeps 180 days) and how many at most. */
export const WINDOW_DAYS = 180;
export const MAX_LABELS = 5000;
/** The anchors are worked out again at most this often after a label arrives, and at least daily. */
export const RECOMPUTE_SECONDS = 300;
export const RECOMPUTE_MAX_AGE = 86400;
/** One worker instance answers from memory for this long. */
export const MEMO_SECONDS = 60;
/** A batch with no label looks whether the anchors are due at most this often, per instance. */
export const REFRESH_LOOK_SECONDS = 60;

/** The event this module reads. events.js adds it to the allowlist. */
export const VOICE_LABEL_EVENT = "finder_label";
export const VOICE_CALIBRATION_EVENTS = [VOICE_LABEL_EVENT];

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const half = (v) => Math.round(v * 2) / 2;
const within = (v, lo, hi) => finite(v) && v >= lo && v <= hi;

/** Why a label is refused, as short reasons; [] when it may count. */
export function labelProblems(props, anchors = PRIOR_ANCHORS) {
  const p = props || {};
  const i = ORDER.indexOf(p.type);
  if (i < 0) return ["type"];
  const out = [];
  if (!Object.hasOwn(SOURCE_WEIGHT, p.src)) out.push("src");
  if (!Object.hasOwn(WHEN_WEIGHT, p.when)) out.push("when");
  out.push(...rangeProblems(p), ...timingProblems(p));
  for (const k of Object.keys(PLAUSIBLE_ST)) {
    if (finite(p[k]) && Math.abs(p[k] - anchors[k][i]) > PLAUSIBLE_ST[k]) out.push(`${k}_far_from_type`);
  }
  return out;
}

function rangeProblems(p) {
  if (!finite(p.low) || !finite(p.high)) return ["no_range"];
  const out = [];
  if (!within(p.low, MIDI_MIN, MIDI_MAX) || !within(p.high, MIDI_MIN, MIDI_MAX)) out.push("beyond_voice");
  if (!within(p.high - p.low, BAND_MIN_ST, BAND_MAX_ST)) out.push("band_width");
  return out.concat(optionalCueProblems(p));
}

/** The cues a take may lack: when present, each must sit where a voice with this band can put it. */
function optionalCueProblems(p) {
  const out = [];
  if (p.center !== undefined && !within(p.center, p.low - 3, p.high + 3)) out.push("center_outside_band");
  if (p.speak !== undefined && !within(p.speak, MIDI_MIN, MIDI_MAX)) out.push("speak");
  // The siren goes past the highest note held, so the shift may sit above it.
  if (p.brk !== undefined && !within(p.brk, p.low - 3, p.high + 7)) out.push("brk_outside_band");
  return out;
}

function timingProblems(p) {
  const out = [];
  if (!finite(p.ms) || p.ms < MIN_TEST_MS) out.push("too_fast");
  if (!finite(p.pick) || p.pick < MIN_PICK_MS) out.push("too_fast_pick");
  return out;
}

/** Whether the browser's last measured take, at `takeAt`, came within TAKE_WINDOW_S before `at`. */
export function hadTake(takeAt, at) {
  return finite(takeAt) && takeAt <= at && at - takeAt <= TAKE_WINDOW_S;
}

/** The weight a label that passed carries: who said it, times when. */
export function labelWeight(props) {
  return SOURCE_WEIGHT[props.src] * WHEN_WEIGHT[props.when];
}

/** The cues a label measured, each to half a semitone. */
export function cuesOf(props) {
  const out = {};
  for (const k of CUES) if (finite(props[k])) out[k] = half(props[k]);
  return out;
}

/** The last label each browser sent in this batch, as [cid, props]. */
export function latestInBatch(clean) {
  const last = new Map();
  for (const e of clean || []) if (e.name === VOICE_LABEL_EVENT) last.set(e.cid, e.props || {});
  return [...last];
}

/** When the browser last finished a measured take, at or before `at`, within TAKE_WINDOW_S; null for none. */
async function lastTake(db, cid, at) {
  const row = await db
    .prepare(
      `SELECT MAX(received_at) AS t FROM events
       WHERE cid = ?1 AND name = 'finder_done' AND received_at <= ?2 AND received_at >= ?3`
    )
    .bind(cid, at, at - TAKE_WINDOW_S)
    .first();
  return row && finite(row.t) ? row.t : null;
}

/** Every reason one label is refused; the checks that cost a query run only once the free ones pass. */
async function judgeLabel(db, cid, props, at, blockKey) {
  const problems = labelProblems(props);
  if (problems.length) return problems;
  if (!hadTake(await lastTake(db, cid, at), at)) return ["no_take"];
  const gate = await hitRateLimit(db, `vl:${await blockKey()}`, LABELS_PER_BLOCK[0], LABELS_PER_BLOCK[1], at);
  return gate.ok ? [] : ["block_cap"];
}

/** The statement that says a label arrived or left, so the next read works the anchors out again. */
export function markChanged(db, at) {
  return db
    .prepare(
      `INSERT INTO voice_calibration (id, computed_at, changed_at, body) VALUES (1, 0, ?1, '')
       ON CONFLICT(id) DO UPDATE SET changed_at = ?1`
    )
    .bind(at);
}

/**
 * Keep or drop each browser's label from a stored batch, after events.js has
 * written the batch (so a take sent with the label counts). Never throws: the
 * events are already kept, and the beacon is not to be refused over this.
 * @param {Object} db D1 binding.
 * @param {Object[]} clean The batch's sanitized events.
 * @param {number} at Unix seconds the batch arrived.
 * @param {Function} blockKey Resolves the pseudonymous key of the caller's address block.
 * @returns {Promise<Object<string, number>>} Counts for the ingest tally: label_kept, label_<reason>.
 */
export async function recordVoiceLabels(db, clean, at, blockKey) {
  const labels = latestInBatch(clean);
  const tally = {};
  if (!labels.length) return tally;
  try {
    const statements = [];
    for (const [cid, props] of labels) {
      const problems = await judgeLabel(db, cid, props, at, blockKey);
      for (const why of problems.length ? problems : ["kept"]) tally[`label_${why}`] = (tally[`label_${why}`] || 0) + 1;
      statements.push(problems.length ? forgetLabel(db, cid) : keepLabel(db, cid, props, at));
    }
    statements.push(markChanged(db, at));
    await db.batch(statements);
  } catch (error) {
    console.error("voice label", error && error.message);
    tally.label_error = 1;
  }
  return tally;
}

function keepLabel(db, cid, props, at) {
  return db
    .prepare(
      `INSERT INTO voice_labels (cid, at, type, weight, cues) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(cid) DO UPDATE SET at = ?2, type = ?3, weight = ?4, cues = ?5`
    )
    .bind(cid, at, props.type, labelWeight(props), JSON.stringify(cuesOf(props)));
}

/** The statement that removes a browser's label. Also run by /v1/events/forget. */
export function forgetLabel(db, cid) {
  return db.prepare("DELETE FROM voice_labels WHERE cid = ?1").bind(cid);
}

/** The value with half the weight at or below it; null for no values. */
export function weightedMedian(pairs) {
  const s = pairs.filter(([v, w]) => finite(v) && w > 0).sort((a, b) => a[0] - b[0]);
  const total = s.reduce((n, [, w]) => n + w, 0);
  if (!total) return null;
  let run = 0;
  for (const [v, w] of s) {
    run += w;
    if (run >= total / 2) return v;
  }
  return s[s.length - 1][0];
}

/** One anchor from the labels' values: the literature below MIN_SUPPORT, then shrunk toward it and bounded. */
export function movedAnchor(prior, pairs) {
  const support = pairs.reduce((n, [, w]) => n + w, 0);
  const m = weightedMedian(pairs);
  if (m === null || support < MIN_SUPPORT) return prior;
  const shrunk = (N0 * prior + support * m) / (N0 + support);
  const bounded = Math.max(prior - TRUST_ST, Math.min(prior + TRUST_ST, shrunk));
  return Math.round(bounded * 100) / 100;
}

/** Every anchor from the accepted labels ({type, weight, cues}), with the weight behind each type. */
export function calibrate(labels, prior = PRIOR_ANCHORS) {
  const anchors = {};
  for (const k of CUES) {
    anchors[k] = ORDER.map((type, i) => {
      const pairs = labels.filter((l) => l.type === type && finite(l.cues[k])).map((l) => [l.cues[k], l.weight]);
      return movedAnchor(prior[k][i], pairs);
    });
  }
  const weight = {};
  for (const type of ORDER) {
    weight[type] = Math.round(labels.filter((l) => l.type === type).reduce((n, l) => n + l.weight, 0) * 100) / 100;
  }
  return { anchors, weight };
}

/** The public answer for a set of accepted labels. */
export function calibrationBody(labels, now) {
  const { anchors, weight } = calibrate(labels);
  return { ok: true, version: 1, anchors, weight, labels: labels.length, trustSt: TRUST_ST, n0: N0, minSupport: MIN_SUPPORT, computedAt: now };
}

function parseJson(text) {
  try {
    const v = JSON.parse(text || "null");
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Whether the stored answer is due to be worked out again. */
export function needsRecompute(row, now) {
  if (!row || !parseJson(row.body)) return true;
  if (now - row.computed_at >= RECOMPUTE_MAX_AGE) return true;
  return row.changed_at >= row.computed_at && now - row.computed_at >= RECOMPUTE_SECONDS;
}

async function recompute(db, now) {
  const rows = await db
    .prepare("SELECT type, weight, cues FROM voice_labels WHERE at >= ?1 ORDER BY at DESC LIMIT ?2")
    .bind(now - WINDOW_DAYS * 86400, MAX_LABELS)
    .all();
  const labels = (rows.results || [])
    .filter((r) => ORDER.includes(r.type) && finite(r.weight))
    .map((r) => ({ type: r.type, weight: r.weight, cues: parseJson(r.cues) || {} }));
  const body = calibrationBody(labels, now);
  await db
    .prepare(
      `INSERT INTO voice_calibration (id, computed_at, changed_at, body) VALUES (1, ?1, 0, ?2)
       ON CONFLICT(id) DO UPDATE SET computed_at = ?1, body = ?2`
    )
    .bind(now, JSON.stringify(body))
    .run();
  return body;
}

function storedRow(db) {
  return db.prepare("SELECT computed_at, changed_at, body FROM voice_calibration WHERE id = 1").first();
}

let memo = null;
let refreshLookedAt = -Infinity;

/** Forget the remembered answer and when this instance last looked (tests). */
export function resetCalibrationMemo() {
  memo = null;
  refreshLookedAt = -Infinity;
}

/**
 * Work the anchors out again when they are due (needsRecompute), from the
 * ingest path: a POST that writes anyway, so the public GET never has to and
 * no anonymous request spends the write budget (tests/node/worker-routes.test.mjs).
 * A batch that carried a label always looks; any other batch looks at most
 * once a REFRESH_LOOK_SECONDS per instance, so the last label of a quiet spell
 * is worked in by the next visitor's statistics, not left for the next label.
 * Never throws: the batch is already kept.
 * @returns {Promise<boolean>} Whether the anchors were worked out again.
 */
export async function refreshCalibration(db, now, carriedLabel) {
  if (!db || (!carriedLabel && now - refreshLookedAt < REFRESH_LOOK_SECONDS)) return false;
  refreshLookedAt = now;
  try {
    if (!needsRecompute(await storedRow(db), now)) return false;
    memo = { at: now, body: await recompute(db, now) };
    return true;
  } catch (error) {
    console.error("voice calibration", error && error.message);
    return false;
  }
}

/**
 * The current calibration: from memory, else the stored row, else the
 * literature (nothing worked out yet, or no database). Reads only.
 */
export async function currentCalibration(env, now) {
  if (memo && now - memo.at < MEMO_SECONDS) return memo.body;
  let body = null;
  if (env.DB) {
    await ensureSchema(env.DB);
    const row = await storedRow(env.DB);
    body = row && parseJson(row.body);
  }
  body = body || calibrationBody([], now);
  memo = { at: now, body };
  return body;
}

/**
 * GET /v1/voice-type/calibration: the anchors the finder should score with
 * now. Open, and reads one row at most: the ingest path works the anchors out
 * (refreshCalibration). Before it first has, or with no database, the
 * literature.
 */
export async function handleVoiceCalibration(request, env, deps, now) {
  const { json, cors } = deps;
  if (request.method !== "GET") return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow: "GET" });
  const body = await currentCalibration(env, now);
  return json(body, 200, { ...cors, "cache-control": "public, max-age=300" });
}
