/**
 * D1 access helpers: schema bootstrap, id minting, hashing and rate limiting.
 *
 * Everything takes the D1 binding as its first argument (never a global), the
 * same rule `store.js` follows for KV, so the whole module is testable against
 * a small `node:sqlite` adapter.
 */

"use strict";

import { bytesToBase64Url } from "./license.js";
import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "./schema.js";

/** Isolate-local memo so a warm worker does not re-check the schema per request. */
let schemaReady = new WeakSet();

/**
 * Usage events, exposures and ingest counters older than this are deleted by
 * `sweepExpired` (180 days). privacy.html and the guide promise this number.
 */
export const EVENT_RETENTION_SECONDS = 180 * 86400;

/** How long a checkout the worker opened is remembered (checkout.js); the sweep removes older rows. */
export const CHECKOUT_REF_TTL_SECONDS = 30 * 86400;

/**
 * A report we are done with — fixed, declined or a duplicate — is deleted by
 * `sweepExpired` this long after it was last touched (180 days, the same
 * number privacy.html gives for everything else here). An open report is kept
 * for as long as it is open: losing a bug nobody has fixed yet would be worse
 * than keeping it, and the reporter's own words are the whole value of it.
 */
export const CLOSED_REPORT_RETENTION_SECONDS = 180 * 86400;

/** How long a reconciliation run's row is kept: past a year, so a year can be compared with the last. */
export const RECONCILE_RUN_RETENTION_SECONDS = 400 * 86400;

/**
 * How long a Hoja de Reclamación is kept after the later of filing and
 * answer: two years (DS 011-2011-PCM art. 12) and ninety days. See sweepTargets.
 */
/** How long admin audit rows and idempotency keys are kept (admin-safety.js). */
export const ADMIN_AUDIT_RETENTION_SECONDS = 400 * 86400;

export const COMPLAINT_RETENTION_SECONDS = (2 * 365 + 1 + 90) * 86400;

/**
 * Current time in unix seconds.
 * @param {number} [nowSeconds] Injected clock, for tests.
 * @returns {number} Unix seconds.
 */
export function nowSec(nowSeconds) {
  return Number.isFinite(nowSeconds) ? Math.floor(nowSeconds) : Math.floor(Date.now() / 1000);
}

/**
 * Mint a random, URL-safe id with a readable prefix.
 * @param {string} prefix Short prefix, e.g. "acct".
 * @param {number} [bytes] Entropy in bytes (default 16 = 128 bits).
 * @returns {string} `prefix_<base64url>`.
 */
export function mintId(prefix, bytes) {
  const size = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 16;
  const raw = new Uint8Array(size);
  crypto.getRandomValues(raw);
  return `${prefix}_${bytesToBase64Url(raw)}`;
}

/**
 * Mint an opaque bearer token: 32 random bytes as base64url.
 * Shown to the browser once; only its hash is stored.
 * @returns {string} 43-character token.
 */
export function mintToken() {
  const raw = new Uint8Array(32);
  crypto.getRandomValues(raw);
  return bytesToBase64Url(raw);
}

/**
 * SHA-256 a string into lowercase hex.
 * Used for session tokens and login codes so the database never holds the
 * value a caller could replay.
 * @param {string} value Text to hash.
 * @returns {Promise<string>} Lowercase hex digest.
 */
export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * HMAC-SHA256 a string under a secret key, as lowercase hex. Unlike a salted
 * hash with the salt in this repo, nobody can reverse it by trying every
 * input without also holding the key.
 * @param {string} key Secret key.
 * @param {string} value Text to authenticate.
 * @returns {Promise<string>} Lowercase hex digest.
 */
export async function hmacSha256Hex(key, value) {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(key)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(String(value))));
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Create every table and index if they are missing.
 *
 * Cheap to call: after the first success in this isolate it is a no-op, and
 * a cold call reads one row and stops there unless this exact schema was never
 * created here, when it runs the `IF NOT EXISTS` statements in one batch.
 *
 * @param {Object} db D1 database binding.
 * @returns {Promise<void>} Resolves once the schema exists.
 */
export async function ensureSchema(db) {
  if (!db || typeof db.prepare !== "function") {
    throw new Error("D1 binding DB is not configured");
  }
  if (schemaReady.has(db)) {
    return;
  }
  if (await schemaIsCurrent(db)) {
    schemaReady.add(db);
    return;
  }
  const statements = SCHEMA_STATEMENTS.map((sql) => db.prepare(sql));
  statements.push(
    db.prepare("INSERT INTO schema_meta (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO NOTHING").bind(SCHEMA_KEY, String(SCHEMA_VERSION)),
    // The number is for people reading the database. Only ever raised: while
    // a deploy rolls out, an isolate on the older code must not mark the
    // newer schema as old.
    db
      .prepare(
        `INSERT INTO schema_meta (key, value) VALUES ('version', ?1)
         ON CONFLICT(key) DO UPDATE SET value = ?1 WHERE CAST(schema_meta.value AS INTEGER) < CAST(?1 AS INTEGER)`
      )
      .bind(String(SCHEMA_VERSION))
  );
  await db.batch(statements);
  schemaReady.add(db);
}

/**
 * The `schema_meta` key that records this code's schema as created: a hash of
 * its statements. Keyed by content rather than by SCHEMA_VERSION, because
 * once the batch is skipped on a match the match has to be exact: two
 * branches that each raised the version to the same number, or a statement
 * added without raising it, would otherwise skip a table that was never
 * created, and the first payment to need it would fail. One row per schema
 * ever deployed, so an older and a newer isolate during a rollout each find
 * their own and neither reruns the batch. (FNV-1a, 32 bits: this guards
 * against accident, not an adversary.)
 * @param {string[]} statements Schema statements.
 * @returns {string} Key.
 */
export function schemaFingerprint(statements) {
  const text = statements.join("\n");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  }
  return `schema:${statements.length}:${hash.toString(16).padStart(8, "0")}`;
}

const SCHEMA_KEY = schemaFingerprint(SCHEMA_STATEMENTS);

/**
 * Whether this code's schema has already been created here, so the batch can
 * be skipped: one row read on a cold isolate, where it used to be the
 * 35-statement batch with a row written every time (audit SC-1).
 * @param {Object} db D1 database binding.
 * @returns {Promise<boolean>} True when nothing needs creating.
 */
async function schemaIsCurrent(db) {
  try {
    const row = await db.prepare("SELECT 1 AS ok FROM schema_meta WHERE key = ?1").bind(SCHEMA_KEY).first();
    return Boolean(row);
  } catch {
    // No schema_meta yet, a fresh database: the batch creates it. A database
    // that is down fails the batch too, and that error is the one reported.
    return false;
  }
}

/**
 * Forget the isolate-local "schema is ready" memo. Test-only helper.
 * @returns {void}
 */
export function resetSchemaMemo() {
  schemaReady = new WeakSet();
}

/**
 * Normalize an email for lookup and uniqueness.
 *
 * Lowercased and trimmed only. Deliberately does NOT strip dots or `+tags`:
 * treating `a.b@gmail.com` and `ab@gmail.com` as one account is a Gmail-only
 * rule that quietly breaks every other provider.
 *
 * @param {unknown} value Raw email.
 * @returns {string} Normalized email, or "" when unusable.
 */
export function normalizeEmail(value) {
  const raw = String(value === undefined || value === null ? "" : value).trim().toLowerCase();
  if (!raw || raw.length > 254) {
    return "";
  }
  // Deliberately permissive: one @, something either side, a dot in the domain,
  // no whitespace. Real validation is "the code we emailed arrived".
  if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(raw)) {
    return "";
  }
  return raw;
}

/**
 * How many rows a write actually changed.
 *
 * A guarded write — one carrying the condition the caller is really asking
 * about in its WHERE clause — is the only atomic way to ask "is this still
 * true?", and this reads its answer. An unreadable count is 0, which refuses
 * rather than allows: the safe direction when the database will not say.
 * @param {Object} result The result of a D1 `run()`.
 * @returns {number} Rows changed.
 */
export function changedRows(result) {
  const n = Number(result && result.meta && result.meta.changes);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Whether a bucket has room, without writing anything.
 *
 * Reads are cheap and writes are the scarce thing (D1's free plan allows
 * 100,000 rows written a day and 5,000,000 read), so a caller that wants to
 * refuse a flood for free asks this first. It is also the first half of
 * `hitRateLimit` below.
 *
 * @param {Object} db D1 database binding.
 * @param {string} bucket Caller-scoped key, e.g. `login:ip:1.2.3.4`.
 * @param {number} limit Maximum hits per window.
 * @param {number} windowSeconds Window length.
 * @param {number} [now] Injected clock.
 * @param {number} [cost] How many hits the caller means to spend (default 1).
 * @returns {Promise<{ok: boolean, count: number, retryAfter: number, windowStart: number}>}
 *   Whether there is room, the count already stored, when the window turns
 *   over, and which window that is.
 */
export async function peekRateLimit(db, bucket, limit, windowSeconds, now, cost) {
  const at = nowSec(now);
  const step = Number.isFinite(cost) && cost >= 1 ? Math.floor(cost) : 1;
  const window = Math.max(1, Math.floor(windowSeconds));
  const windowStart = at - (at % window);
  const retryAfter = windowStart + window - at;
  if (step > limit) {
    return { ok: false, count: 0, retryAfter, windowStart };
  }
  const row = await db
    .prepare("SELECT count, window_start FROM rate_limits WHERE bucket = ?1")
    .bind(bucket)
    .first();
  // A caller can read a clock that is OLDER than the window already stored:
  // its request began before the boundary and reached this write after it,
  // while another request had already opened the new window. Such a caller
  // belongs to the window it finds, not to the one it would have opened —
  // counting it in its own older window would hand it an empty bucket, which
  // is a full fresh allowance every time the hour or the day turns over
  // (QA round 5 re-attack). So the stored window wins whenever it is newer,
  // and this function reports it as the window the caller is in.
  const stored = row ? Number(row.window_start) : Number.NaN;
  const effective = Number.isFinite(stored) && stored > windowStart ? stored : windowStart;
  const current = Number.isFinite(stored) && stored === effective ? Number(row.count) : 0;
  const held = Number.isFinite(current) ? current : 0;
  return {
    ok: held + step <= limit,
    count: held,
    retryAfter: effective === windowStart ? retryAfter : effective + window - at,
    windowStart: effective
  };
}

/**
 * Fixed-window rate limit backed by the `rate_limits` table.
 *
 * Fixed windows can let through up to 2x the limit across a window boundary.
 * That is fine for every limit here: they exist to stop email-bombing, code
 * guessing and a flood of reports, not to meter a paid API.
 *
 * What is NOT fine, and was the bug, is a lost update. This read the count,
 * decided, and wrote the new count back, so a hundred requests arriving
 * together each read 0 and each wrote 1, and all hundred passed a limit of ten
 * (QA round 5, QA-39). The deciding write is now a single guarded statement
 * that carries both the window and the limit in its WHERE clause, so the
 * database does the comparison and only one of two racing callers can take the
 * last slot. The read that comes first is no longer the decision: it is there
 * to refuse an already-full bucket without writing at all, and to report the
 * count.
 *
 * A refused call writes nothing. That matters beyond tidiness: the report
 * route's ceiling exists to stop a public POST spending the day's writes, and
 * a ceiling that itself wrote a row per refusal would be no ceiling.
 *
 * @param {Object} db D1 database binding.
 * @param {string} bucket Caller-scoped key, e.g. `login:ip:1.2.3.4`.
 * @param {number} limit Maximum hits per window.
 * @param {number} windowSeconds Window length.
 * @param {number} [now] Injected clock.
 * @param {number} [cost] How many hits this call spends (default 1); a call
 *   that would take the count past the limit spends nothing and is refused.
 * @returns {Promise<{ok: boolean, count: number, retryAfter: number}>} Decision.
 *   `count` is what this call believes the bucket reached; with callers racing,
 *   the stored count may be higher. Nothing decides anything on it.
 */
export async function hitRateLimit(db, bucket, limit, windowSeconds, now, cost) {
  const step = Number.isFinite(cost) && cost >= 1 ? Math.floor(cost) : 1;
  const room = await peekRateLimit(db, bucket, limit, windowSeconds, now, cost);
  if (!room.ok) {
    return { ok: false, count: room.count, retryAfter: room.retryAfter };
  }
  // A window that has turned over (or a bucket never seen) starts again at this
  // call's cost. The WHERE makes it a no-op for a row already in this window,
  // so two callers cannot both "start" it and lose each other's count.
  //
  // `<` and not `<>`, so a bucket can only ever move forward in time. This is
  // belt and braces rather than the fix: the peek above adopts a newer stored
  // window, so `room.windowStart` is never behind the row by the time we get
  // here, and a mutation of this line alone fails no test. It is written as
  // the invariant anyway, because with `<>` the bug came back the moment the
  // peek was wrong — a caller reading an older clock reset the count AND
  // dragged `window_start` backwards, so the next caller with a current clock
  // saw a mismatch again and reset it once more, and one such request per
  // boundary reopened the whole allowance. With `<`, the same mistake refuses
  // the straggler instead of reopening the bucket: still wrong, but wrong in
  // the direction that costs a request rather than the write budget.
  const started = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start) VALUES (?1, ?3, ?2)
       ON CONFLICT(bucket) DO UPDATE SET count = ?3, window_start = ?2
       WHERE rate_limits.window_start < ?2`
    )
    .bind(bucket, room.windowStart, step)
    .run();
  if (changedRows(started) > 0) {
    return { ok: true, count: step, retryAfter: 0, windowStart: room.windowStart };
  }
  // Already in this window: the increment carries the limit, so the row moves
  // only while there is room for this call's cost.
  const counted = await db
    .prepare(
      `UPDATE rate_limits SET count = count + ?3
       WHERE bucket = ?1 AND window_start = ?2 AND count + ?3 <= ?4`
    )
    .bind(bucket, room.windowStart, step, limit)
    .run();
  if (changedRows(counted) < 1) {
    // Somebody else took the room between the read above and this write.
    return { ok: false, count: limit, retryAfter: room.retryAfter };
  }
  return { ok: true, count: room.count + step, retryAfter: 0, windowStart: room.windowStart };
}

/**
 * Take one hit from each of several limits, all or none: `[bucket, limit,
 * windowSeconds]` in order, every bucket a different one. Every limit is read
 * first, so a caller already held back by one writes nothing (QA-40), and
 * then all are taken by ONE guarded statement: it writes every row or none,
 * so a caller that loses a race for a budget's last try writes nothing either.
 * Taking them one by one and giving back the ones taken when a later one was
 * lost wrote two rows for every loser, and a burst from many address blocks
 * at the deployment's ceiling wrote thousands an hour (fifth review of the
 * Mercado Pago claim throttle, 18 November 2026).
 *
 * The guard is a NOT EXISTS over the rows as they stand before the statement
 * writes any (SQLite reads the SELECT that feeds an INSERT to the end before
 * inserting, because it reads the table written; an uncorrelated EXISTS is
 * evaluated once besides). It refuses a bucket that is full in its window,
 * or whose stored window is newer than the one read: a straggler is refused
 * rather than allowed to drag a bucket back to an older window.
 *
 * For a check that must be counted BEFORE the work it guards and may be given
 * back after it: the work cannot run more often than the limits allow, however
 * many requests arrive together, because each one holds its hit while it works.
 * A peek, the work, and then a hit only for some outcomes let every request
 * that peeked before the first hit landed do the work (review of the Mercado
 * Pago claim throttle, 18 November 2026).
 * @param {Object} db D1 binding.
 * @param {Array<[string, number, number]>} limits Buckets and their limits.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: boolean, held: Array<[string, number]>, retryAfter?: number, refusedAt?: number}>}
 *   Whether every hit was taken, the hits held (bucket and window) to hand to
 *   releaseRateLimits, and when to retry if not; `refusedAt` is the index of
 *   the limit that was found full, when one was.
 */
export async function reserveRateLimits(db, limits, at) {
  for (let attempt = 0; ; attempt += 1) {
    const read = await readRooms(db, limits, at);
    if (!read.ok) {
      return read;
    }
    if (await takeEvery(db, limits, read.windows)) {
      return { ok: true, held: limits.map(([bucket], i) => [bucket, read.windows[i]]) };
    }
    // Lost to a racing caller. Read again: a budget that is now full refuses
    // with its own wait, and a window that turned under this caller (another
    // request opened the next hour between the read and the write) is adopted
    // and taken once more, so the turn of the hour refuses nobody with room.
    if (attempt >= 1) {
      return { ok: false, held: [], retryAfter: 1 };
    }
  }
}

/**
 * Read every limit's room: the windows to take them in, or the first one that
 * refuses, with its wait and its index in `limits`.
 * @param {Object} db D1 binding.
 * @param {Array<[string, number, number]>} limits Buckets and their limits.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: true, windows: number[]}|{ok: false, held: [], retryAfter: number, refusedAt: number}>}
 *   The windows, or the refusal.
 */
async function readRooms(db, limits, at) {
  const windows = [];
  for (const [i, [bucket, limit, windowSeconds]] of limits.entries()) {
    const room = await peekRateLimit(db, bucket, limit, windowSeconds, at);
    if (!room.ok) {
      return { ok: false, held: [], retryAfter: room.retryAfter, refusedAt: i };
    }
    windows.push(room.windowStart);
  }
  return { ok: true, windows };
}

/**
 * Take one hit from every limit in its window with one statement, all or
 * none (see reserveRateLimits).
 * @param {Object} db D1 binding.
 * @param {Array<[string, number, number]>} limits Buckets and their limits.
 * @param {number[]} windows Each bucket's window, as read.
 * @returns {Promise<boolean>} Whether every hit was taken.
 */
async function takeEvery(db, limits, windows) {
  const rows = limits.map((_, i) => `(?${3 * i + 1}, ?${3 * i + 2}, ?${3 * i + 3})`).join(", ");
  const full = limits.map((_, i) =>
    `(bucket = ?${3 * i + 1} AND (window_start > ?${3 * i + 2} OR (window_start = ?${3 * i + 2} AND count >= ?${3 * i + 3})))`
  ).join(" OR ");
  const taken = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, window_start)
       SELECT column1, 1, column2 FROM (VALUES ${rows})
       WHERE NOT EXISTS (SELECT 1 FROM rate_limits WHERE ${full})
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.count + 1 ELSE 1 END,
         window_start = excluded.window_start`
    )
    .bind(...limits.flatMap(([bucket, limit], i) => [bucket, windows[i], limit]))
    .run();
  return changedRows(taken) === limits.length;
}

/**
 * Give back hits reserveRateLimits took. Each goes back to the window it was
 * taken in and never below zero, so a window that has since turned over is
 * left alone rather than handed an extra try.
 * @param {Object} db D1 binding.
 * @param {Array<[string, number]>} held Buckets and the windows their hits were taken in.
 * @returns {Promise<void>} Resolves when written.
 */
export async function releaseRateLimits(db, held) {
  for (const [bucket, windowStart] of held) {
    await db
      .prepare("UPDATE rate_limits SET count = count - 1 WHERE bucket = ?1 AND window_start = ?2 AND count > 0")
      .bind(bucket, windowStart)
      .run();
  }
}

/**
 * Best-effort caller identity for rate limiting.
 * Cloudflare sets `cf-connecting-ip` itself, so it cannot be spoofed by the
 * client the way `x-forwarded-for` can.
 * @param {Request} request Incoming request.
 * @returns {string} An ip-ish string, or "unknown".
 */
export function callerIp(request) {
  try {
    return request.headers.get("cf-connecting-ip") || "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * The block of addresses one caller can be expected to hold, for a limit that
 * a caller must not reset by moving to the next address: an IPv4 address is
 * itself, an IPv6 address is its /56.
 *
 * One IPv6 subscriber holds a whole prefix, a /64 at the least, and RFC 6177
 * has ISPs hand a home a /56 or a /48, so a per-address bucket gives one
 * attacker 2^64 fresh allowances (review of the WH-1 throttle, 18 November
 * 2026). /56 is express-rate-limit's default (`ipv6Subnet`). An IPv4-mapped
 * address (`::ffff:192.0.2.1`) is the IPv4 address it maps and never a /56,
 * because every such address shares one /56 and masking them put every IPv4
 * client in a single bucket (express-rate-limit, CVE-2026-30827).
 * Anything that does not parse as IPv6 is kept whole.
 * @param {string} ip An address as `callerIp` returns it.
 * @returns {string} The address, or its block.
 */
export function addressBlock(ip) {
  const groups = ipv6Groups(ip);
  if (!groups) {
    return ip;
  }
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
  }
  const hex = (g) => g.toString(16);
  return `${hex(groups[0])}:${hex(groups[1])}:${hex(groups[2])}:${hex(groups[3] & 0xff00)}::/56`;
}

/**
 * An IPv6 address as its eight 16-bit groups, or null when it is not one.
 * Takes the compressed (`::`) form, either case, a zone (`%eth0`, dropped)
 * and a dotted IPv4 tail.
 * @param {unknown} ip Candidate address.
 * @returns {number[]|null} Eight groups, or null.
 */
function ipv6Groups(ip) {
  if (typeof ip !== "string" || !ip.includes(":")) {
    return null;
  }
  const text = dottedTailToHex(ip.trim().toLowerCase().split("%")[0]);
  const halves = text === null ? [] : text.split("::");
  if (halves.length < 1 || halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) {
    return null;
  }
  const groups = [...head, ...new Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  return groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => parseInt(g, 16)) : null;
}

/**
 * An IPv6 address's dotted IPv4 tail (`::ffff:192.0.2.1`) as its two hex
 * groups, so the rest of the parse sees groups only.
 * @param {string} text Lowercased address.
 * @returns {string|null} The address with a hex tail, or null for a bad octet.
 */
function dottedTailToHex(text) {
  const dotted = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!dotted) {
    return text;
  }
  const octets = dotted.slice(1).map(Number);
  if (octets.some((o) => o > 255)) {
    return null;
  }
  const pair = (a, b) => ((a << 8) | b).toString(16);
  return `${text.slice(0, dotted.index)}${pair(octets[0], octets[1])}:${pair(octets[2], octets[3])}`;
}

/** Rows one sweep statement deletes at most. */
export const SWEEP_CHUNK_ROWS = 5000;

/**
 * Statements one table gets per sweep. Three of 5,000 rows is 15,000 a day,
 * above the events table's 10,000-a-day intake cap (events.js
 * EVENTS_DAILY_CAP), so the daily cron keeps up with the busiest table. At
 * most fifty: they go in one batch (sweepTable).
 */
export const SWEEP_MAX_CHUNKS = 3;

/**
 * Queries one table costs a sweep against D1's 50 an invocation: its first
 * chunk, and one batch for the rest (sweepTable). Fourteen tables are 28,
 * plus the cron's one or the admin route's three of its own, which leaves
 * room for nine more tables.
 */
export const SWEEP_QUERIES_PER_TABLE = 2;

/** The flag a sweep sets when a table could not be swept. */
export const SWEEP_FAILED_FLAG = "sweep_failed";

/**
 * What the sweep deletes, table by table: the condition and its one value.
 * @param {number} at Unix seconds.
 * @returns {Array<[string, string, number|string]>} [table, condition, ?1].
 */
function sweepTargets(at) {
  return [
    ["login_codes", "expires_at < ?1 OR consumed_at IS NOT NULL", at - 3600],
    ["sessions", "expires_at < ?1", at - 86400],
    // A session's sign-in method goes once its session has been swept.
    ["session_methods", "created_at < ?1 AND session_id NOT IN (SELECT id FROM sessions)", at - 86400],
    ["admin_audit", "created_at < ?1", at - ADMIN_AUDIT_RETENTION_SECONDS],
    ["rate_limits", "window_start < ?1", at - 86400],
    // Everything the statistics keep goes at the same age, exposures too:
    // the privacy page says 180 days, and an exposure holds the browser id.
    ["events", "received_at < ?1", at - EVENT_RETENTION_SECONDS],
    ["exposures", "first_at < ?1", at - EVENT_RETENTION_SECONDS],
    // A voice-type label holds the browser id and what its test measured.
    ["voice_labels", "at < ?1", at - EVENT_RETENTION_SECONDS],
    ["ingest_daily", "day < ?1", new Date((at - EVENT_RETENTION_SECONDS) * 1000).toISOString().slice(0, 10)],
    // Closed reports only, by `updated_at`: the clock starts when we finished
    // with it, not when it arrived, so a bug that took four months to fix is
    // not deleted two months later.
    ["reports", "status IN ('fixed', 'wontfix', 'duplicate') AND updated_at < ?1", at - CLOSED_REPORT_RETENTION_SECONDS],
    // Payment-ledger keys past their time to live (event markers, claim and
    // payment indexes); reads already treat them as gone. Tombstones and
    // license records have no expiry and are never swept. A KV copy of the
    // same key, from before the ledger moved, was written earlier with the
    // same TTL, so it has expired too and cannot show through.
    ["ledger_kv", "expires_at IS NOT NULL AND expires_at <= ?1", at],
    // Checkouts the worker opened (checkout.js): 30 days, bound or not, except
    // the one an account's attempt still holds open. A bound one's link lives
    // on in license_links; an unbound one is a checkout nobody paid for.
    ["checkout_refs",
      "created_at < ?1 AND ref NOT IN (SELECT ref FROM checkout_attempts WHERE state = 'open')",
      at - CHECKOUT_REF_TTL_SECONDS],
    // An account's checkout attempt (issue60), untouched as long as its
    // reference, unless its checkout is still open: Creem's API has no call
    // to expire a checkout, so the row that keeps a second payable one from
    // being opened stays until the account's next press asks Creem what
    // became of it (one row per account at most).
    ["checkout_attempts", "state <> 'open' AND updated_at < ?1", at - CHECKOUT_REF_TTL_SECONDS],
    // Hojas de Reclamación: kept at least two years from filing (DS
    // 011-2011-PCM art. 12), counted here from the LATER of filing and answer,
    // plus 90 days, so the proof of a timely answer outlives the two years in
    // which that answer can be questioned. Then deleted: personal data kept
    // past its purpose is a breach of its own (Ley 29733 art. 8). The year
    // counters are never swept: a number must not be issued twice.
    ["complaints", "COALESCE(answered_at, created_at) < ?1", at - COMPLAINT_RETENTION_SECONDS],
    // The reconciliation's own records (reconcile.js): a run's counts after
    // 400 days, a finding 180 days after it was resolved. An open finding is
    // never swept, and neither is `revenue_events`: those are accounting
    // records, append-only by trigger (revenue.js).
    ["reconcile_runs", "started_at < ?1", at - RECONCILE_RUN_RETENTION_SECONDS],
    ["reconcile_findings", "resolved_at IS NOT NULL AND resolved_at < ?1", at - EVENT_RETENTION_SECONDS]
  ];
}

/**
 * Rows one sweep run may write, indexes included: half of D1's free plan of
 * 100,000 a day (D1 limits, "Rows written per day"), so a backlogged run
 * leaves the other half for the day's intake (events.js caps it at 10,000
 * events, about 30,000 rows with their indexes) and for every learner's
 * writes. Before this budget the bound was per table only: fourteen tables
 * each at three chunks of 5,000 could delete 210,000 rows in one run and close
 * the database, checkout included, until midnight UTC (Workers/D1 audit of
 * 2026-12-08, P1). The run stops once the budget is spent and the next day's
 * run carries on; at most one statement or batch goes past it, and a batch is
 * sized from what that table's first chunk really wrote.
 */
export const SWEEP_WRITE_BUDGET = 50000;

/**
 * Rows a statement wrote, as D1 bills them: `meta.rows_written` counts the
 * index entries too (D1 pricing, "rows written"). A fake or older binding
 * without it falls back to the rows changed, which undercounts and never
 * overcounts.
 * @param {Object} result D1 result.
 * @returns {number} Rows written.
 */
export function writtenRows(result) {
  const billed = Number(result && result.meta && result.meta.rows_written);
  return Number.isFinite(billed) && billed > 0 ? Math.max(billed, changedRows(result)) : changedRows(result);
}

/** One DELETE of at most SWEEP_CHUNK_ROWS of a table's expired rows. */
function sweepChunk(db, [table, where, bound]) {
  return db
    .prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${SWEEP_CHUNK_ROWS})`)
    .bind(bound);
}

/**
 * A table's first chunk. Full means a backlog: the run comes back to it with
 * a batch once every table has had its first chunk, so a backlog in one
 * table never keeps the others from being swept.
 * @returns {Promise<{deleted: number, written: number, done: boolean}>}
 */
async function sweepFirstChunk(db, target) {
  const result = await sweepChunk(db, target).run();
  const first = changedRows(result);
  if (first < SWEEP_CHUNK_ROWS) {
    return { deleted: first, written: writtenRows(result), done: true };
  }
  return { deleted: first, written: writtenRows(result), done: false };
}

/**
 * A backlogged table's later chunks, together in one batch.
 *
 * D1 counts a `db.batch()` as one query against its 50 an invocation on the
 * free plan, whatever it holds (D1 limits, "Batch limits"). A table therefore
 * costs at most SWEEP_QUERIES_PER_TABLE queries however many chunks it takes,
 * and a quiet table one statement; one at a time, each chunk was a query, and
 * fourteen backlogged tables at three each came to 43 of the 50 (45 from the
 * admin's route). A batch is one transaction, so a chunk that fails in it
 * undoes the other, but never another table's (audit SW-1).
 * @param {number} chunks Statements in the batch.
 * @returns {Promise<{deleted: number, written: number, done: boolean}>}
 */
async function sweepRestChunks(db, target, chunks) {
  const results = await db.batch(Array.from({ length: chunks }, () => sweepChunk(db, target)));
  const rest = results.map(changedRows);
  return {
    deleted: rest.reduce((sum, n) => sum + n, 0),
    written: results.reduce((sum, r) => sum + writtenRows(r), 0),
    done: rest.some((n) => n < SWEEP_CHUNK_ROWS)
  };
}

/**
 * How many more chunks a backlogged table gets: up to SWEEP_MAX_CHUNKS in
 * all, and no more than the budget left pays for at the cost its first chunk
 * showed.
 */
function chunksAffordable(left, firstWritten) {
  const perChunk = Math.max(1, firstWritten);
  return Math.max(0, Math.min(SWEEP_MAX_CHUNKS - 1, Math.floor(left / perChunk)));
}

/** Run one step of the sweep for a table, recording it; a failure is recorded, never thrown. */
async function sweepStep(report, table, step) {
  try {
    const { deleted, written, done } = await step();
    report.deleted[table] = (report.deleted[table] || 0) + deleted;
    report.rowsWritten += written;
    return done;
  } catch (error) {
    console.error("sweep failed", table, error && error.message);
    report.failed.push(table);
    return true;
  }
}

/** Why the run ended: the budget, a table's chunk cap, or nothing left. */
function sweepStopReason(report) {
  if (report.skipped.length || report.budgetCut.length) {
    return "budget";
  }
  return report.unfinished.length ? "chunks" : "done";
}

/**
 * Delete rows that have aged out: consumed or expired login codes, dead
 * sessions, stale rate-limit buckets, usage events, exposures and ingest
 * counters past their retention, reports we have closed and kept long
 * enough, and payment-ledger keys past their time to live.
 *
 * Each table is swept on its own, in chunks of `SWEEP_CHUNK_ROWS`. It used to
 * be one batch, which D1 runs as one transaction: one table that failed or ran
 * past the 30-second limit rolled every table back, every day, and the backlog
 * that caused it only grew (audit SW-1). A table that fails now leaves the
 * others swept and raises the `sweep_failed` health flag, and a backlog bigger
 * than one run's chunks is finished by the next runs.
 *
 * Two passes: every table's first chunk, then a batch for each table whose
 * first chunk was full, sized by what is left of `writeBudget`. A table the
 * budget never reached is listed in `skipped`, one it cut short in
 * `budgetCut`; both are swept by the next run.
 *
 * @param {Object} db D1 database binding.
 * @param {number} [now] Injected clock.
 * @param {Object} [kv] KV namespace, for the flag when D1 refuses it.
 * @param {{writeBudget?: number}} [options] Rows the run may write.
 * @returns {Promise<{deleted: Object<string, number>, failed: string[], unfinished: string[], skipped: string[], budgetCut: string[], rowsWritten: number, stopped: string}>}
 *   Rows deleted by table, the tables that failed, those with rows left, those
 *   the budget skipped or cut, the rows written, and why the run ended.
 */
export async function sweepExpired(db, now, kv, { writeBudget = SWEEP_WRITE_BUDGET } = {}) {
  const at = nowSec(now);
  const report = { deleted: {}, failed: [], unfinished: [], skipped: [], budgetCut: [], rowsWritten: 0, stopped: "done" };
  const backlogged = [];
  for (const target of sweepTargets(at)) {
    if (report.rowsWritten >= writeBudget) {
      report.skipped.push(target[0]);
      continue;
    }
    const before = report.rowsWritten;
    const done = await sweepStep(report, target[0], () => sweepFirstChunk(db, target));
    if (!done) {
      backlogged.push([target, report.rowsWritten - before]);
    }
  }
  for (const [target, firstWritten] of backlogged) {
    const chunks = chunksAffordable(writeBudget - report.rowsWritten, firstWritten);
    const done = chunks > 0 && (await sweepStep(report, target[0], () => sweepRestChunks(db, target, chunks)));
    if (!done) {
      report.unfinished.push(target[0]);
    }
    if (!done && chunks < SWEEP_MAX_CHUNKS - 1) {
      report.budgetCut.push(target[0]);
    }
  }
  report.stopped = sweepStopReason(report);
  if (report.failed.length) {
    await noteHealthFlag(db, SWEEP_FAILED_FLAG, report.failed.join(","), at, kv);
  }
  return report;
}

/**
 * How long a recorded failure is reported as current.
 *
 * Long enough that a pinger on a few-minute schedule sees it and opens its
 * issue, short enough that one transient failure does not hold the probe red
 * for a day — a probe that is always red teaches people to stop reading it.
 * The row itself is not deleted when the window passes; it is the operator's
 * record of when this last happened, and the 180-day sweep clears it.
 */
export const HEALTH_FLAG_WINDOW_SECONDS = 3600;

/** The flag a webhook sets when it could not finish. */
export const WEBHOOK_FAILED_FLAG = "webhook_failed";

/**
 * Write down that something that must not fail did.
 *
 * Never throws. It is called from a catch block on the path that is already
 * failing, so an error here would replace the real one with a worse one, and
 * the caller's own `throw` is what makes the provider retry. D1 may itself be
 * refusing — that is the case where the flag cannot be written and the probe
 * sees the D1 failure directly instead.
 *
 * @param {Object} db D1 database binding.
 * @param {string} name Flag name, a fixed string from the code.
 * @param {string} detail Short operator-facing note; never published.
 * @param {number} [now] Injected clock.
 * @param {Object} [kv] KV namespace, written instead when D1 refuses.
 * @returns {Promise<void>} Resolves whether or not it was recorded.
 */
export async function noteHealthFlag(db, name, detail, now, kv) {
  if (!name) {
    return;
  }
  const at = Number.isFinite(now) ? Math.floor(now) : Math.floor(Date.now() / 1000);
  if (db && (await writeFlagRow(db, name, detail, at))) {
    return;
  }
  // D1 itself refused, which is now the failure that matters most: the payment
  // ledger lives there, and D1's free plan refuses writes past 100,000 rows a
  // day while it keeps answering reads, so the probe's `SELECT 1` says "ok".
  // KV is a different service with a different budget, and the probe already
  // spends one KV read; the flag goes there instead, and the probe reads it.
  await writeFlagKey(kv, name, at);
}

/** KV key a health flag is kept under when D1 would not take it. */
export function healthFlagKey(name) {
  return `health:flag:${name}`;
}

/**
 * Write a flag row in D1. Never throws.
 * @returns {Promise<boolean>} Whether it was written.
 */
async function writeFlagRow(db, name, detail, at) {
  try {
    // The schema may never have been created: a deployment whose first webhook
    // is also its first use of D1 is exactly the deployment most likely to have
    // something misconfigured, so this is the last place to be fussy about the
    // cost of a CREATE TABLE IF NOT EXISTS batch. It runs only on a failure.
    await ensureSchema(db);
    await db
      .prepare(
        `INSERT INTO health_flags (name, at, detail) VALUES (?1, ?2, ?3)
         ON CONFLICT(name) DO UPDATE SET at = ?2, detail = ?3`
      )
      .bind(name, at, String(detail || "").slice(0, 200))
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * Write a flag's time in KV, for when D1 refused it. Never throws. A day's
 * TTL: the probe reports it for an hour, and the row is no record to keep.
 * @returns {Promise<void>} Resolves whether or not it was written.
 */
async function writeFlagKey(kv, name, at) {
  if (!kv || typeof kv.put !== "function") {
    return;
  }
  try {
    await kv.put(healthFlagKey(name), String(at), { expirationTtl: 86400 });
  } catch {
    // Both stores refusing: the probe sees D1 or KV failing directly instead.
  }
}

/**
 * Read a flag, and say whether it is recent enough to still mean something.
 *
 * This is the statement the health probe already spends proving D1 answers, so
 * it must behave like one: a missing table or a refusing database throws, and
 * the probe reports that as the D1 failure it is.
 *
 * @param {Object} db D1 database binding.
 * @param {string} name Flag name.
 * @param {number} [now] Injected clock.
 * @param {number} [windowSeconds] Override the window.
 * @returns {Promise<{current: boolean, at: number|null}>} Decision.
 */
export async function readHealthFlag(db, name, now, windowSeconds) {
  const at = Number.isFinite(now) ? Math.floor(now) : Math.floor(Date.now() / 1000);
  const window = Number.isFinite(windowSeconds) && windowSeconds > 0 ? windowSeconds : HEALTH_FLAG_WINDOW_SECONDS;
  const row = await db.prepare("SELECT at FROM health_flags WHERE name = ?1").bind(name).first();
  const stamp = row && Number.isFinite(Number(row.at)) ? Number(row.at) : null;
  return { current: stamp !== null && at - stamp < window, at: stamp };
}
