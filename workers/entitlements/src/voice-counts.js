/**
 * How often the voice-type finder named each type first, and how wide the
 * ranges it measured were, from counts that carry nothing that ties them to
 * a person (docs/66 §22).
 *
 * The finder sends one body for each singer's first quiet measured test
 * (js/voice-type.js countOf), and only while its statistics are on:
 *
 *   POST /v1/voice-type/counts  {v: 1, type, span[, consent]}
 *     type  the name the finder gave first (one of ORDER), or "unclear" when
 *           it gave none
 *     span  the comfortable range in whole semitones (the rounded top note
 *           minus the rounded bottom one), SPAN_MIN to SPAN_MAX
 *
 * and the worker adds one to that month's count for that type and span. A
 * body with anything else in it (a browser id, a day, a note) is refused, so
 * no page can make the worker keep more than this. No browser id, address,
 * account, day or time is kept: a row is a month, a type, a span and how many.
 *
 * GET /v1/voice-type/counts answers the shares once MIN_RESULTS results stand
 * behind them, and nulls before that:
 *
 *   {v: 1, min, n, types: {bass: 6.1, ..., unclear: 12.4}, spans: {from, below, at}}
 *     n      the results behind the shares, rounded down to ten
 *     types  each type's share of them, in percent to one decimal
 *     below  for each span from SPAN_MIN up, the percent of results with a
 *            narrower span; at, the percent with that span. Worked out here,
 *            from the exact counts, so a page that adds rounded shares up
 *            does not pile up their rounding.
 *
 * Who may add, in order: the ingest's own gates (events.js routeVoiceCounts:
 * the kill switch, Global Privacy Control, automation, the site's origin, the
 * visitor's yes where it is asked first), then COUNTS_PER_BLOCK a day from one
 * block of addresses, then COUNTS_PER_DAY a day in all. The GET reads and
 * never writes, so no anonymous request spends the write budget.
 */

import { ensureSchema, hitRateLimit, peekRateLimit } from "./db.js";
import { BAND_MAX_ST, BAND_MIN_ST, ORDER } from "./voice-calibration.js";

/** What a count may name: a type, or that the finder gave no name. */
export const COUNT_TYPES = [...ORDER, "unclear"];
/** The spans a count may carry: the calibration's own limits on a measured band (6 to 36 semitones). */
export const SPAN_MIN = BAND_MIN_ST;
export const SPAN_MAX = BAND_MAX_ST;
/** The only fields a body may have. */
export const BODY_KEYS = ["v", "type", "span", "consent"];
/** No share is shown on fewer results than this (the decision of 14 December 2026, docs/66 §22). */
export const MIN_RESULTS = 1000;
/**
 * Counts one block of addresses (an IPv4 address or an IPv6 /56) may add in a
 * day: a class taking the test together on one school network fits.
 */
export const COUNTS_PER_BLOCK = [30, 86400];
/** Counts the worker adds in a day in all, so a flood from many blocks moves the shares by at most this much a day. */
export const COUNTS_PER_DAY = [2000, 86400];
/** A body is a few dozen bytes; anything past this is not one. */
export const MAX_COUNT_BODY_BYTES = 256;
/** One worker instance answers the GET from memory for this long. */
export const SHARES_MEMO_SECONDS = 60;

/**
 * Read a body: `{body}` parsed, or `{reason}` for one too long or not JSON.
 * The page posts text/plain (no preflight), so the type is not checked.
 * @param {Request} request Incoming request.
 * @returns {Promise<{body?: unknown, reason?: string}>} Parsed body or why not.
 */
export async function readCountBody(request) {
  const declared = Number.parseInt(request.headers.get("content-length") || "", 10);
  if (Number.isFinite(declared) && declared > MAX_COUNT_BODY_BYTES) return { reason: "body_too_large" };
  let buffer;
  try {
    buffer = await request.arrayBuffer();
  } catch {
    return { reason: "bad_request" };
  }
  // Bytes, not characters: a body of accented or emoji text is longer on the wire than its length says.
  if (buffer.byteLength > MAX_COUNT_BODY_BYTES) return { reason: "body_too_large" };
  try {
    return { body: JSON.parse(new TextDecoder().decode(buffer)) };
  } catch {
    return { reason: "bad_request" };
  }
}

/**
 * Why a parsed body is not a count, or "" when it is one. A field outside
 * BODY_KEYS refuses the whole body: the promise is that nothing else is sent,
 * and a worker that dropped the extra quietly would let a page break it unseen.
 * @param {unknown} body Parsed body.
 * @returns {string} Reason code, or "".
 */
export function countProblem(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "not_an_object";
  if (Object.keys(body).some((k) => !BODY_KEYS.includes(k))) return "unknown_field";
  if (body.v !== 1) return "version";
  if (!COUNT_TYPES.includes(body.type)) return "type";
  if (!Number.isInteger(body.span) || body.span < SPAN_MIN || body.span > SPAN_MAX) return "span";
  if (body.consent !== undefined && body.consent !== "granted") return "consent";
  return "";
}

/** The UTC month of a time, "2027-01": the finest time a count keeps. */
export function monthOf(at) {
  return new Date(at * 1000).toISOString().slice(0, 7);
}

/**
 * Add one count, after the block's and the day's limits. A day already full is
 * refused on a read, before the block's bucket is written, so a flood from
 * fresh networks past the cap writes nothing (as the events' shedPastDailyCap).
 * Then the block is asked, so one network past its share is refused without
 * using up the day, and the day is spent with a write, because two requests
 * can both see room in the read and only one may take it.
 * @param {Object} db D1 binding, schema ensured.
 * @param {{type: string, span: number}} body A body countProblem passed.
 * @param {number} at Unix seconds.
 * @param {() => Promise<string>} blockKey The block's keyed, per-day pseudonym.
 * @returns {Promise<{ok: boolean, reason?: string, retryAfter?: number}>} Whether it was added.
 */
export async function addVoiceCount(db, body, at, blockKey) {
  const room = await peekRateLimit(db, "vtc:all", COUNTS_PER_DAY[0], COUNTS_PER_DAY[1], at);
  if (!room.ok) return { ok: false, reason: "daily_cap", retryAfter: room.retryAfter };
  const block = await hitRateLimit(db, `vtc:${await blockKey()}`, COUNTS_PER_BLOCK[0], COUNTS_PER_BLOCK[1], at);
  if (!block.ok) return { ok: false, reason: "rate_limited", retryAfter: block.retryAfter };
  const day = await hitRateLimit(db, "vtc:all", COUNTS_PER_DAY[0], COUNTS_PER_DAY[1], at);
  if (!day.ok) return { ok: false, reason: "daily_cap", retryAfter: day.retryAfter };
  await db
    .prepare(
      `INSERT INTO voice_counts (month, type, span, n) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(month, type, span) DO UPDATE SET n = n + 1`
    )
    .bind(monthOf(at), body.type, body.span)
    .run();
  return { ok: true };
}

/**
 * k of n in percent, to one decimal, rounded by `round` but never across an
 * edge the exact counts did not cross: some of them is at least 0.1 and short
 * of all of them at most 99.9, so 1,999 of 2,000 never reads as every test.
 */
export function pct(k, n, round = Math.round) {
  if (k <= 0) return 0;
  if (k >= n) return 100;
  return Math.min(99.9, Math.max(0.1, round((k * 1000) / n) / 10));
}

/** The stored rows summed by type and by span; a row naming anything else is left out. */
export function tally(rows) {
  const types = Object.fromEntries(COUNT_TYPES.map((t) => [t, 0]));
  const spans = new Array(SPAN_MAX - SPAN_MIN + 1).fill(0);
  let total = 0;
  for (const r of rows || []) {
    const n = Number(r.n);
    const i = Number(r.span) - SPAN_MIN;
    if (!Object.hasOwn(types, r.type) || !Number.isInteger(i) || i < 0 || i >= spans.length || !(n > 0)) continue;
    types[r.type] += n;
    spans[i] += n;
    total += n;
  }
  return { total, types, spans };
}

/**
 * For each span, the percent narrower and the percent at it, from the exact
 * counts. Narrower is rounded down, so "wider than" never says more than the
 * counts do.
 */
function spanShares(spans, total) {
  const below = [];
  const at = [];
  let narrower = 0;
  for (const k of spans) {
    below.push(pct(narrower, total, Math.floor));
    at.push(pct(k, total));
    narrower += k;
  }
  return { from: SPAN_MIN, below, at };
}

/**
 * The GET's answer from the stored rows: nulls on fewer than MIN_RESULTS
 * results, the shares from then on.
 * @param {Object[]} rows `{type, span, n}` sums.
 * @returns {Object} The body.
 */
export function sharesBody(rows) {
  const { total, types, spans } = tally(rows);
  if (total < MIN_RESULTS) return { v: 1, min: MIN_RESULTS, n: null, types: null, spans: null };
  const shares = Object.fromEntries(COUNT_TYPES.map((t) => [t, pct(types[t], total)]));
  return { v: 1, min: MIN_RESULTS, n: Math.floor(total / 10) * 10, types: shares, spans: spanShares(spans, total) };
}

let memo = null;

/** Forget the remembered answer (tests). */
export function resetSharesMemo() {
  memo = null;
}

/**
 * The shares now: from memory, else summed from the counts. Reads only; with
 * no database, the answer before any count.
 */
export async function currentShares(env, now) {
  if (memo && now - memo.at < SHARES_MEMO_SECONDS) return memo.body;
  let rows = [];
  if (env.DB) {
    await ensureSchema(env.DB);
    const result = await env.DB.prepare("SELECT type, span, SUM(n) AS n FROM voice_counts GROUP BY type, span").all();
    rows = result.results || [];
  }
  const body = sharesBody(rows);
  memo = { at: now, body };
  return body;
}
