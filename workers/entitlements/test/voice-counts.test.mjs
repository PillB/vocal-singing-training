/**
 * The voice-type finder's anonymous counts (src/voice-counts.js and the
 * /v1/voice-type/counts route in src/events.js, docs/66 §22).
 *
 * Each test names the wrong behaviour it would catch. Every expected share is
 * worked out by hand in the comment beside it from the counts the test makes,
 * never by the code under test. `node qa/mutate.mjs voicetype` plants each
 * defect (VTY109 on) and expects a test here to fail.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { handleRequest } from "../src/index.js";
import { ensureSchema, hitRateLimit, resetSchemaMemo } from "../src/db.js";
import { clearGoogleJwksCache } from "../src/google.js";
import { resetCalibrationMemo } from "../src/voice-calibration.js";
import {
  addVoiceCount,
  COUNT_TYPES,
  COUNTS_PER_BLOCK,
  COUNTS_PER_DAY,
  MIN_RESULTS,
  resetSharesMemo,
  SHARES_MEMO_SECONDS,
  SPAN_MAX,
  SPAN_MIN,
  sharesBody,
  tally
} from "../src/voice-counts.js";
import { createAccountEnv, TEST_ORIGIN } from "./fixtures.mjs";

const BASE = "https://entitlements.test";
const URL_COUNTS = `${BASE}/v1/voice-type/counts`;
const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36";
// 2027-01-15T08:00:00Z.
const NOW = 1800000000;
const DAY = 86400;

function freshEnv(overrides) {
  resetSchemaMemo();
  clearGoogleJwksCache();
  resetCalibrationMemo();
  resetSharesMemo();
  return createAccountEnv(overrides);
}

async function call(request, env, when = NOW) {
  const response = await handleRequest(request, env, { now: when });
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body, headers: response.headers };
}

let address = 0;
/** POST one count as the page sends it, from a new address unless `ip` is given. */
function postCount(env, body, { ip, headers = {}, when = NOW, raw } = {}) {
  address += 1;
  return call(
    new Request(URL_COUNTS, {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        "user-agent": UA,
        Origin: TEST_ORIGIN,
        "cf-connecting-ip": ip || `10.9.${(address >> 8) & 255}.${address & 255}`,
        ...headers
      },
      body: raw !== undefined ? raw : JSON.stringify(body)
    }),
    env,
    when
  );
}

async function getShares(env, when = NOW, forget = true) {
  if (forget) resetSharesMemo();
  const res = await call(new Request(URL_COUNTS, { method: "GET", headers: { Origin: TEST_ORIGIN } }), env, when);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res;
}

async function rows(env, sql, ...bind) {
  const r = await env.DB.prepare(sql).bind(...bind).all();
  return r.results || [];
}

/** Every count row. A refused request never reaches the schema, so the table is made here first. */
async function counts(env) {
  await ensureSchema(env.DB);
  return rows(env, "SELECT month, type, span, n FROM voice_counts ORDER BY month, type, span");
}

/** Seed the table directly, as months of earlier counts would have left it. */
async function seed(env, list) {
  await getShares(env); // ensures the schema
  for (const [month, type, span, n] of list) {
    await env.DB.prepare("INSERT INTO voice_counts (month, type, span, n) VALUES (?1, ?2, ?3, ?4)").bind(month, type, span, n).run();
  }
}

const TENOR = { v: 1, type: "tenor", span: 20 };

// ------------------------------------------------------------- what is kept

test("a count adds one to its month, type and span, and the table has no column that could say who sent it", async () => {
  // Wrong: a browser id, an address, a day or a time kept beside the count, or
  // each count kept as its own row (a row per visit can be joined to the
  // visit's events by when it arrived).
  const env = freshEnv();
  const first = await postCount(env, TENOR);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body, { ok: true, added: 1 });
  await postCount(env, TENOR);
  await postCount(env, { v: 1, type: "unclear", span: 11 });
  assert.deepEqual(await counts(env), [
    { month: "2027-01", type: "tenor", span: 20, n: 2 },
    { month: "2027-01", type: "unclear", span: 11, n: 1 }
  ]);
  const columns = (await rows(env, "PRAGMA table_info(voice_counts)")).map((c) => c.name);
  assert.deepEqual(columns, ["month", "type", "span", "n"]);
  // Nothing by day either: the ingest's daily counters would date the visit.
  assert.deepEqual(await rows(env, "SELECT reason, n FROM ingest_daily"), []);
  assert.deepEqual(await rows(env, "SELECT COUNT(*) AS n FROM events"), [{ n: 0 }]);
  // A count in another month is a row of its own (2027-02-14).
  await postCount(env, TENOR, { when: NOW + 30 * DAY });
  assert.deepEqual((await counts(env)).map((r) => [r.month, r.n]), [["2027-01", 2], ["2027-01", 1], ["2027-02", 1]]);
});

test("the address limit's key cannot be joined to the events' key for the same address", async () => {
  // Wrong: the counts' rate-limit bucket made under the events' scope, so the
  // two rows of one address on one day carry the same pseudonym and a count
  // can be tied to that browser's events.
  const env = freshEnv();
  const ip = "10.20.30.40";
  await postCount(env, TENOR, { ip });
  const batch = await call(
    new Request(`${BASE}/v1/events`, {
      method: "POST",
      headers: { "content-type": "text/plain", "user-agent": UA, Origin: TEST_ORIGIN, "cf-connecting-ip": ip },
      body: JSON.stringify({ v: 1, events: [{ name: "app_open", cid: "c000000000000001", props: {}, day: "2027-01-15", tz: 0 }] })
    }),
    env
  );
  assert.equal(batch.status, 200, JSON.stringify(batch.body));
  const buckets = (await rows(env, "SELECT bucket FROM rate_limits")).map((r) => r.bucket);
  const ev = buckets.filter((b) => b.startsWith("ev:")).map((b) => b.slice(3));
  const vtc = buckets.filter((b) => b.startsWith("vtc:") && b !== "vtc:all").map((b) => b.slice(4));
  assert.equal(ev.length, 1, buckets.join(" "));
  assert.equal(vtc.length, 1, buckets.join(" "));
  assert.match(vtc[0], /^[0-9a-f]{24}$/, "control: the bucket is a keyed pseudonym");
  assert.notEqual(vtc[0], ev[0]);
});

// ------------------------------------------------------------ what is taken

test("a body with anything else in it is refused whole and keeps nothing", async () => {
  // Wrong: the extra field dropped quietly and the rest counted, so a page
  // that starts sending a browser id or a day breaks the promise unseen.
  const env = freshEnv();
  for (const extra of [{ cid: "c000000000000001" }, { day: "2027-01-15" }, { low: 48 }, { tz: -300 }]) {
    const res = await postCount(env, { ...TENOR, ...extra });
    assert.equal(res.status, 400, JSON.stringify(extra));
    assert.equal(res.body.reason, "unknown_field");
  }
  assert.deepEqual(await counts(env), []);
  // Control: the same body with nothing extra, and with the consent marker, is counted.
  assert.equal((await postCount(env, TENOR)).status, 200);
  assert.equal((await postCount(env, { ...TENOR, consent: "granted" })).status, 200);
  assert.deepEqual((await counts(env)).map((r) => r.n), [2]);
});

test("a type or a span the finder never sends is refused; the edges it does send are counted", async () => {
  // Wrong: a made-up type or an impossible range moves the shares, or the
  // limits are off by one at the edges the finder sends (6 and 36).
  const env = freshEnv();
  const refused = [
    [{ v: 1, type: "alto", span: 20 }, "type"],
    [{ v: 1, type: "toString", span: 20 }, "type"],
    [{ v: 1, type: "developing", span: 20 }, "type"],
    [{ v: 1, type: "tenor", span: SPAN_MIN - 1 }, "span"],
    [{ v: 1, type: "tenor", span: SPAN_MAX + 1 }, "span"],
    [{ v: 1, type: "tenor", span: 20.5 }, "span"],
    [{ v: 1, type: "tenor", span: "20" }, "span"],
    [{ v: 2, type: "tenor", span: 20 }, "version"],
    [{ ...TENOR, consent: "denied" }, "consent"],
    [[TENOR], "not_an_object"]
  ];
  for (const [body, reason] of refused) {
    const res = await postCount(env, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.reason, reason, JSON.stringify(body));
  }
  assert.deepEqual(await counts(env), []);
  for (const span of [SPAN_MIN, SPAN_MAX]) assert.equal((await postCount(env, { v: 1, type: "bass", span })).status, 200);
  assert.deepEqual((await counts(env)).map((r) => r.span), [SPAN_MIN, SPAN_MAX]);
});

test("a body too long or not JSON is refused before it is read as a count", async () => {
  const env = freshEnv();
  const long = await postCount(env, null, { raw: JSON.stringify({ ...TENOR, pad: "x".repeat(300) }) });
  assert.equal(long.status, 413);
  // 120 two-byte letters: the body is 161 characters but 281 bytes, past the 256-byte cap.
  const accented = await postCount(env, null, { raw: JSON.stringify({ ...TENOR, pad: "é".repeat(120) }) });
  assert.equal(accented.status, 413, "the cap counts bytes, not characters");
  const junk = await postCount(env, null, { raw: "tenor,20" });
  assert.equal(junk.status, 400);
  assert.equal(junk.body.reason, "bad_request");
  assert.deepEqual(await counts(env), []);
});

// ---------------------------------------------------------- who may add one

test("Global Privacy Control, automation, the kill switch and another site's page keep nothing", async () => {
  // Wrong: the counts skip the gates every other statistic passes, so a
  // visitor who said no, a crawler or a page elsewhere still moves the shares.
  const env = freshEnv();
  const cases = [
    [{ headers: { "sec-gpc": "1" } }, 202, "opted_out"],
    [{ headers: { "user-agent": "Mozilla/5.0 HeadlessChrome/129.0" } }, 202, "automated"],
    [{ headers: { "user-agent": "" } }, 202, "automated"],
    [{ headers: { Origin: "https://elsewhere.test" } }, 403, "origin_not_allowed"]
  ];
  for (const [opts, status, reason] of cases) {
    const res = await postCount(env, TENOR, opts);
    assert.equal(res.status, status, JSON.stringify(opts));
    assert.equal(res.body.reason, reason);
  }
  const off = freshEnv({ EVENTS_ENABLED: "false" });
  assert.equal((await postCount(off, TENOR)).body.reason, "events_disabled");
  assert.deepEqual(await counts(env), []);
  assert.deepEqual(await counts(off), []);
  // Control: the same count with none of those is kept.
  assert.equal((await postCount(env, TENOR)).status, 200);
  assert.equal((await counts(env)).length, 1);
});

test("where the visitor is asked first, a count without their yes keeps nothing", async () => {
  // Wrong: an EEA visitor's count kept before they answered the statistics question.
  const env = freshEnv();
  const no = await postCount(env, TENOR, { headers: { "cf-ipcountry": "ES" } });
  assert.equal(no.status, 202);
  assert.equal(no.body.reason, "eu_no_consent");
  // A body that is not a count is not ours to read there either: the same 202, not a 400 that reads it.
  assert.equal((await postCount(env, null, { raw: "junk", headers: { "cf-ipcountry": "FR" } })).status, 202);
  assert.deepEqual(await counts(env), []);
  // Control: with their yes in the body, it is counted.
  const yes = await postCount(env, { ...TENOR, consent: "granted" }, { headers: { "cf-ipcountry": "ES" } });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.equal((await counts(env)).length, 1);
});

test("a deployment with no key to pseudonymise addresses refuses rather than limit by the address itself", async () => {
  const env = freshEnv({ LICENSE_PRIVATE_KEY_PKCS8_B64: "", EVENTS_IP_KEY: "" });
  const res = await postCount(env, TENOR);
  assert.equal(res.status, 503);
  assert.deepEqual(await counts(env), []);
});

test("one block of addresses adds at most its share a day, whichever address of the block it uses", async () => {
  // Wrong: no limit by address, or a limit by single IPv6 address that the
  // next address of the same /56 resets, so one machine fills the shares.
  const env = freshEnv();
  const [limit] = COUNTS_PER_BLOCK;
  for (let i = 0; i < limit; i += 1) {
    const res = await postCount(env, TENOR, { ip: `2001:db8:0:1::${(i + 1).toString(16)}` });
    assert.equal(res.status, 200, `count ${i + 1}: ${JSON.stringify(res.body)}`);
  }
  const over = await postCount(env, TENOR, { ip: "2001:db8:0:2::1" });
  assert.equal(over.status, 429, "the same /56, another address");
  assert.equal(over.body.reason, "rate_limited");
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  // The refused count did not use up the day's room: the day holds only the counts kept.
  const day = await rows(env, "SELECT count FROM rate_limits WHERE bucket = 'vtc:all'");
  assert.deepEqual(day.map((r) => r.count), [limit]);
  // Control: another /56 is another block, and the next day the block may count again.
  assert.equal((await postCount(env, TENOR, { ip: "2001:db8:0:100::1" })).status, 200);
  assert.equal((await postCount(env, TENOR, { ip: "2001:db8:0:1::1", when: NOW + DAY })).status, 200);
  assert.deepEqual((await counts(env)).map((r) => r.n), [limit + 2]);
});

test("the day adds at most its cap in all, however many blocks send", async () => {
  // Wrong: no cap past the blocks', so a flood from many networks moves the shares without bound in a day.
  const env = freshEnv();
  await getShares(env);
  const [cap, window] = COUNTS_PER_DAY;
  assert.ok((await hitRateLimit(env.DB, "vtc:all", cap, window, NOW, cap - 1)).ok, "control: the day is filled to one short of its cap");
  assert.equal((await postCount(env, TENOR)).status, 200);
  const over = await postCount(env, TENOR);
  assert.equal(over.status, 429);
  assert.equal(over.body.reason, "daily_cap");
  assert.deepEqual((await counts(env)).map((r) => r.n), [1]);
});

/** The rate-limit buckets of single blocks of addresses, not the day's. */
async function blockBuckets(env) {
  return (await rows(env, "SELECT bucket FROM rate_limits")).map((r) => r.bucket).filter((b) => b.startsWith("vtc:") && b !== "vtc:all");
}

test("once the day is full, a request from a new network is refused on a read and writes no bucket", async () => {
  // Wrong: the block's bucket written before the day is looked at, so a flood
  // from fresh networks past the cap still costs a database write each.
  const env = freshEnv();
  await getShares(env);
  const [cap, window] = COUNTS_PER_DAY;
  assert.ok((await hitRateLimit(env.DB, "vtc:all", cap, window, NOW, cap - 1)).ok);
  // Control: with room left, a new network's request writes its bucket and is counted.
  assert.equal((await postCount(env, TENOR, { ip: "10.40.0.1" })).status, 200);
  assert.equal((await blockBuckets(env)).length, 1);
  // The day is full now: three more networks are refused and leave no bucket behind.
  for (const ip of ["10.40.0.2", "10.40.0.3", "2001:db8:40::1"]) {
    const res = await postCount(env, TENOR, { ip });
    assert.equal(res.status, 429, ip);
    assert.equal(res.body.reason, "daily_cap");
    assert.ok(Number(res.headers.get("retry-after")) > 0);
  }
  assert.equal((await blockBuckets(env)).length, 1);
  assert.deepEqual((await counts(env)).map((r) => r.n), [1]);
});

test("two counts that both saw the day's last room: only one is kept", async () => {
  // Wrong: the read before the block taken as the day's limit, with no write
  // after it, so every request that read room in the same moment is counted.
  // The other request takes the last room between this one's read and its
  // write, modelled by doing it while this one asks for its block's key.
  const env = freshEnv();
  await getShares(env);
  const [cap, window] = COUNTS_PER_DAY;
  assert.ok((await hitRateLimit(env.DB, "vtc:all", cap, window, NOW, cap - 1)).ok);
  const other = async () => {
    assert.ok((await hitRateLimit(env.DB, "vtc:all", cap, window, NOW)).ok, "the other request takes the last room");
    return "0123456789abcdef01234567";
  };
  const out = await addVoiceCount(env.DB, TENOR, NOW, other);
  assert.equal(out.ok, false);
  assert.equal(out.reason, "daily_cap");
  assert.deepEqual(await counts(env), []);
});

test("a method other than GET or POST is refused", async () => {
  const env = freshEnv();
  const res = await call(new Request(URL_COUNTS, { method: "PUT", headers: { Origin: TEST_ORIGIN } }), env);
  assert.equal(res.status, 405);
  assert.equal(res.headers.get("allow"), "GET, POST");
});

// ---------------------------------------------------------------- the shares

test("no share is answered on 999 results; on 1,000 every share is the hand-worked one", async () => {
  // Wrong: shares answered before they rest on the promised number, or worked out wrong.
  const env = freshEnv();
  assert.equal(MIN_RESULTS, 1000);
  // Two months: 599 tenors spanning 20, 400 baritones spanning 14 (999 in all).
  await seed(env, [["2026-12", "tenor", 20, 300], ["2027-01", "tenor", 20, 299], ["2027-01", "baritone", 14, 400]]);
  const before = await getShares(env);
  assert.deepEqual(before.body, { v: 1, min: 1000, n: null, types: null, spans: null });
  // The thousandth, a tenor spanning 20: 600 tenors and 400 baritones.
  assert.equal((await postCount(env, TENOR)).status, 200);
  const res = await getShares(env);
  assert.equal(res.headers.get("cache-control"), "public, max-age=300");
  const b = res.body;
  assert.equal(b.n, 1000);
  // 600/1000 = 60.0 %, 400/1000 = 40.0 %, every other type 0.
  assert.deepEqual(b.types, { bass: 0, baritone: 40, tenor: 60, contralto: 0, mezzo: 0, soprano: 0, unclear: 0 });
  assert.equal(b.spans.from, 6);
  assert.equal(b.spans.below.length, 31);
  assert.equal(b.spans.at.length, 31);
  // Span 14 is index 8: nothing narrower, 40 % at it. Spans 15 to 20 (9 to 14): 40 % narrower.
  // Span 20 holds 60 %. From span 21 (index 15) on, all 100 % are narrower.
  assert.equal(b.spans.below[8], 0);
  assert.equal(b.spans.at[8], 40);
  assert.deepEqual(b.spans.below.slice(9, 15), [40, 40, 40, 40, 40, 40]);
  assert.equal(b.spans.at[14], 60);
  assert.ok(b.spans.below.slice(15).every((v) => v === 100), JSON.stringify(b.spans.below));
  assert.ok(b.spans.below.slice(0, 9).every((v) => v === 0));
});

test("the number of results is rounded down to ten, and the shares come from the exact counts", async () => {
  // Wrong: the exact number answered (a count's arrival shows as n going up by
  // one), or the shares worked out from the rounded number.
  const env = freshEnv();
  // 1,009 results: 1 bass spanning 6, 1,008 sopranos spanning 30.
  await seed(env, [["2027-01", "bass", 6, 1], ["2027-01", "soprano", 30, 1008]]);
  const b = (await getShares(env)).body;
  assert.equal(b.n, 1000);
  // 1/1009 = 0.0991 % -> 0.1; 1008/1009 = 99.90 % -> 99.9. From the rounded 1,000 it would be 0.1 and 100.8.
  assert.equal(b.types.bass, 0.1);
  assert.equal(b.types.soprano, 99.9);
  // Span 30 (index 24): 0.1 % narrower, 99.9 % at it.
  assert.equal(b.spans.below[24], 0.1);
  assert.equal(b.spans.at[24], 99.9);
});

test("a share short of all tests never reads 100, and a share of some never reads 0", async () => {
  // Wrong: shares rounded across an edge the counts did not cross, so the page
  // says a type came first in every test, or that a range is wider than all.
  const env = freshEnv();
  // 3,000 results: 2,999 tenors spanning 20, 1 baritone spanning 14.
  await seed(env, [["2027-01", "tenor", 20, 2999], ["2027-01", "baritone", 14, 1]]);
  const b = (await getShares(env)).body;
  // 2999/3000 = 99.97 % rounds to 100.0, but one test was not a tenor: 99.9.
  assert.equal(b.types.tenor, 99.9);
  // 1/3000 = 0.03 % rounds to 0.0, but one test was a baritone: 0.1.
  assert.equal(b.types.baritone, 0.1);
  // Control: a type no test had stays 0.
  assert.equal(b.types.bass, 0);
  // Span 14 (index 8): 0.1 % at it. Span 20 (index 14): one narrower, 0.1; 99.9 at it.
  assert.equal(b.spans.at[8], 0.1);
  assert.equal(b.spans.below[14], 0.1);
  assert.equal(b.spans.at[14], 99.9);
  // Control: from span 21 (index 15) every test is narrower, and that is 100.
  assert.equal(b.spans.below[15], 100);
});

test("the share narrower is rounded down, never up", async () => {
  // Wrong: narrower rounded to the nearest tenth, so "wider than" can say more than the counts.
  const env = freshEnv();
  // 3,000 results: 1,999 baritones spanning 14, 1 mezzo spanning 16, 998 tenors spanning 20, 2 basses spanning 30.
  await seed(env, [["2027-01", "baritone", 14, 1999], ["2027-01", "mezzo", 16, 1], ["2027-01", "tenor", 20, 998], ["2027-01", "bass", 30, 2]]);
  const b = (await getShares(env)).body;
  // Narrower than 20 (index 14): 2,000 of 3,000 = 66.67 %: down to 66.6, where rounding gives 66.7.
  assert.equal(b.spans.below[14], 66.6);
  // Narrower than 30 (index 24): 2,998 of 3,000 = 99.93 %: 99.9.
  assert.equal(b.spans.below[24], 99.9);
  // Control: the type shares still round to the nearest: 998/3,000 = 33.27 % -> 33.3 (down would be 33.2).
  assert.equal(b.types.tenor, 33.3);
});

test("the GET writes nothing, answers from memory for a minute, then reads the counts again", async () => {
  // Wrong: an anonymous GET spends a write, or one instance answers from memory for ever.
  const env = freshEnv();
  await seed(env, [["2027-01", "mezzo", 18, 1000]]);
  const writes = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (/^\s*(insert|update|delete|replace)\b/i.test(sql)) writes.push(sql.trim().slice(0, 60));
    return prepare(sql);
  };
  assert.equal((await getShares(env, NOW)).body.n, 1000);
  assert.deepEqual(writes, []);
  // 500 sopranos more, straight into the table: the instance has not read them yet.
  await prepare("INSERT INTO voice_counts (month, type, span, n) VALUES ('2027-01', 'soprano', 24, 500)").run();
  assert.equal((await getShares(env, NOW + SHARES_MEMO_SECONDS - 1, false)).body.n, 1000);
  assert.equal((await getShares(env, NOW + SHARES_MEMO_SECONDS, false)).body.n, 1500);
  assert.deepEqual(writes.filter((w) => !/voice_counts/.test(w)), []);
});

test("rows naming a type or a span the counts never take are left out of the shares", () => {
  // Wrong: a row written by hand or by an older build (an "alto", a span of 40) counted.
  const t = tally([
    { type: "tenor", span: 20, n: 990 },
    { type: "alto", span: 20, n: 50 },
    { type: "tenor", span: 40, n: 50 },
    { type: "tenor", span: 5, n: 50 },
    { type: "bass", span: 10, n: 10 }
  ]);
  assert.equal(t.total, 1000);
  assert.equal(t.types.tenor, 990);
  assert.equal(sharesBody([{ type: "tenor", span: 20, n: 999 }, { type: "alto", span: 20, n: 5 }]).n, null);
  assert.deepEqual(COUNT_TYPES, ["bass", "baritone", "tenor", "contralto", "mezzo", "soprano", "unclear"]);
});
