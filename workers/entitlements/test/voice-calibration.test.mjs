/**
 * The voice-type finder's live calibration (src/voice-calibration.js,
 * GET /v1/voice-type/calibration, the finder_label event).
 *
 * Each test names the wrong behaviour it would catch. Every expected anchor
 * is worked out by hand in the comment beside it from the labels the test
 * sends, never by the code under test. `node qa/mutate.mjs calibration`
 * plants each defect in the module and expects a test here to fail.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { handleRequest } from "../src/index.js";
import { ensureSchema, resetSchemaMemo, sweepExpired } from "../src/db.js";
import { clearGoogleJwksCache } from "../src/google.js";
import { EVENT_NAMES } from "../src/events.js";
import {
  calibrate,
  handleVoiceCalibration,
  hadTake,
  labelProblems,
  LABELS_PER_BLOCK,
  MEMO_SECONDS,
  movedAnchor,
  needsRecompute,
  ORDER,
  PLAUSIBLE_ST,
  PRIOR_ANCHORS,
  RECOMPUTE_SECONDS,
  REFRESH_LOOK_SECONDS,
  resetCalibrationMemo,
  TAKE_WINDOW_S,
  TRUST_ST,
  weightedMedian
} from "../src/voice-calibration.js";
import { createAccountEnv, TEST_ORIGIN } from "./fixtures.mjs";

const BASE = "https://entitlements.test";
const UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36";
const NOW = 1800000000;
const DAY = 86400;
const root = (file) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");

/**
 * A tenor's take as the finder measures it, said by a teacher before the
 * result: low 46 (anchor 48), high 67 (69), centre 55 (56). Every gate passes.
 */
const TENOR = { type: "tenor", src: "teacher", when: "before", low: 46, high: 67, center: 55, speak: 46, brk: 64, sung: 30, ms: 60000, pick: 4000 };
/** A baritone's: low 44 (45), high 64 (65), centre 52 (53). */
const BARITONE = { ...TENOR, type: "baritone", low: 44, high: 64, center: 52, speak: 45, brk: 62 };

function freshEnv() {
  resetSchemaMemo();
  clearGoogleJwksCache();
  resetCalibrationMemo();
  return createAccountEnv();
}

async function call(request, env, deps) {
  const response = await handleRequest(request, env, deps);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body, headers: response.headers };
}

const cid = (i) => `v${String(i).padStart(15, "0")}`;
const ev = (name, id, props) => ({ name, cid: id, props: props || {}, day: "2027-01-15", tz: -300 });

let address = 0;
/** POST one batch to /v1/events from a new address, or from `ip` when given. */
async function post(env, events, when, ip) {
  address += 1;
  const res = await call(
    new Request(`${BASE}/v1/events`, {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        "user-agent": UA,
        Origin: TEST_ORIGIN,
        "cf-connecting-ip": ip || `10.7.${(address >> 8) & 255}.${address & 255}`
      },
      body: JSON.stringify({ v: 1, events })
    }),
    env,
    { now: when }
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

/** One browser finishing a take and saying its type in the same batch, as the page sends them. */
const takeAndLabel = (env, i, props, when, ip) => post(env, [ev("finder_done", cid(i)), ev("finder_label", cid(i), props)], when, ip);

let visitor = 5000;
/** Another visitor's statistics with no label in them: the batch that works in a quiet spell's last label. */
const settle = (env, when) => post(env, [ev("app_open", cid((visitor += 1)))], when);

async function getCalibration(env, when, forget = true) {
  if (forget) resetCalibrationMemo();
  const res = await call(new Request(`${BASE}/v1/voice-type/calibration`, { method: "GET", headers: { Origin: TEST_ORIGIN } }), env, { now: when });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
}

async function rows(env, sql, ...bind) {
  const r = await env.DB.prepare(sql).bind(...bind).all();
  return r.results || [];
}

const tally = async (env, reason) => {
  const r = await rows(env, "SELECT SUM(n) AS n FROM ingest_daily WHERE reason = ?1", reason);
  return Number(r[0] && r[0].n) || 0;
};

// ---------------------------------------------------------------- the prior

test("the worker's prior is the finder's own anchors and the reference file's, type for type", () => {
  // Wrong behaviour: the client's anchors edited and the worker's not, so the
  // trust region is measured from a different place than the finder starts
  // from and a served calibration the client checks against its own anchors
  // is refused, or the plausibility gate judges a type by stale notes.
  const win = {};
  win.window = win;
  runInNewContext(root("js/voice-type.js"), win);
  const client = JSON.parse(JSON.stringify(win.VTVoiceType));
  assert.deepEqual(ORDER, client.ORDER);
  assert.deepEqual(PRIOR_ANCHORS, client.ANCHORS);
  const ref = JSON.parse(root("data/voice-type-reference.v1.json")).classifier;
  assert.deepEqual(ref.order, ORDER);
  for (const k of Object.keys(PRIOR_ANCHORS)) assert.deepEqual(ref.anchors[k].midi, PRIOR_ANCHORS[k], k);
  // The gate is the finder's own three-sigma rule, so a type it refuses here
  // is one the finder would never name for that voice.
  for (const k of Object.keys(PLAUSIBLE_ST)) assert.equal(PLAUSIBLE_ST[k], client.AGREE_SIGMA * client.SIGMA[k], k);
  // And the client refuses a served set past the same trust region the worker bounds it by.
  assert.equal(client.CALIBRATION_TRUST_ST, TRUST_ST);
});

test("finder_label is on the ingest allowlist, so a real browser's label is stored", () => {
  // Wrong behaviour: dropped as unknown_event, and the anchors never move.
  assert.ok(EVENT_NAMES.has("finder_label"));
});

// ---------------------------------------------------------------- the gates

test("a label every gate passes is not refused", () => {
  // Wrong behaviour: a gate that refuses a real tenor's honest label.
  assert.deepEqual(labelProblems(TENOR), []);
  assert.deepEqual(labelProblems(BARITONE), []);
  assert.deepEqual(labelProblems({ ...TENOR, src: "self", when: "after" }), []);
  // Optional cues may be missing (a take with no song or no siren).
  const { center, brk, speak, ...bare } = TENOR;
  assert.deepEqual(labelProblems(bare), [], `${center}${brk}${speak}`);
});

test("a type the measured range rules out is refused, by the finder's own three-sigma distance", () => {
  // Wrong behaviour: a bass who says "soprano" moves the soprano anchors.
  // Bass-like take: low 41, centre 50, high 62. Soprano anchors 57, 64, 79:
  // 16 > 9, 14 > 9 and 17 > 12 semitones away.
  const bass = { ...TENOR, type: "soprano", low: 41, center: 50, high: 62, brk: 60, speak: 44 };
  assert.deepEqual(labelProblems(bass), ["low_far_from_type", "center_far_from_type", "high_far_from_type"]);
  // The same take said as a bass passes: the gate is about the claim, not the voice.
  assert.deepEqual(labelProblems({ ...bass, type: "bass" }), []);
  // The edges: tenor low anchor 48, nine semitones is the most; high anchor
  // 69, twelve is the most.
  assert.deepEqual(labelProblems({ ...TENOR, low: 39, center: 50 }), []);
  assert.deepEqual(labelProblems({ ...TENOR, low: 38.5, center: 50 }), ["low_far_from_type"]);
  assert.deepEqual(labelProblems({ ...TENOR, high: 81, center: 60 }), []);
  assert.deepEqual(labelProblems({ ...TENOR, high: 81.5, center: 60 }), ["high_far_from_type"]);
});

test("each impossible take, unknown word or too-quick answer is refused with its own reason", () => {
  // Wrong behaviour: any one of these let through. Each case changes one
  // field of a label that otherwise passes.
  const cases = [
    [{ type: "alto" }, ["type"]],
    [{ type: undefined }, ["type"]],
    [{ src: "friend" }, ["src"]],
    [{ when: "later" }, ["when"]],
    [{ src: "constructor" }, ["src"]],
    [{ src: "__proto__" }, ["src"]],
    [{ src: "toString" }, ["src"]],
    [{ when: "constructor" }, ["when"]],
    [{ when: "__proto__" }, ["when"]],
    [{ when: "toString" }, ["when"]],
    [{ low: undefined }, ["no_range"]],
    [{ high: "67" }, ["no_range"]],
    // Band of 4 semitones: no singing range is that narrow on this test.
    [{ low: 47, high: 51, center: 49, brk: 52 }, ["band_width", "high_far_from_type"]],
    // Band of 37: wider than any untrained voice holds.
    [{ low: 40, high: 77, center: 56 }, ["band_width"]],
    // Below E1: always also far from every type, so this is the belt to that brace.
    [{ low: 27, high: 50, center: 40, brk: 48 }, ["beyond_voice", "low_far_from_type", "center_far_from_type", "high_far_from_type"]],
    [{ center: 72 }, ["center_outside_band", "center_far_from_type"]],
    [{ brk: 75 }, ["brk_outside_band"]],
    [{ speak: 20 }, ["speak"]],
    [{ ms: 14999 }, ["too_fast"]],
    [{ ms: undefined }, ["too_fast"]],
    [{ pick: 1499 }, ["too_fast_pick"]],
    [{ pick: undefined }, ["too_fast_pick"]]
  ];
  for (const [change, why] of cases) {
    assert.deepEqual(labelProblems({ ...TENOR, ...change }), why, JSON.stringify(change));
  }
  // The other side of each timing edge.
  assert.deepEqual(labelProblems({ ...TENOR, ms: 15000, pick: 1500 }), []);
  assert.deepEqual(labelProblems(null), ["type"]);
});

test("a take counts only from the six hours before the label, never after it", () => {
  // Wrong behaviour: a label with no measured take, or one from a day ago, or
  // from a later take, accepted.
  const at = NOW;
  assert.equal(hadTake(at, at), true);
  assert.equal(hadTake(at - TAKE_WINDOW_S, at), true);
  assert.equal(hadTake(at - TAKE_WINDOW_S - 1, at), false);
  assert.equal(hadTake(at + 1, at), false);
  assert.equal(hadTake(null, at), false);
  assert.equal(TAKE_WINDOW_S, 6 * 3600);
});

// ---------------------------------------------------------- the aggregation

test("the weighted median is the value half the weight sits at or below", () => {
  // Wrong behaviour: a mean (one wild value moves it), or the weights ignored.
  assert.equal(weightedMedian([]), null);
  assert.equal(weightedMedian([[50, 1]]), 50);
  assert.equal(weightedMedian([[40, 1], [50, 1], [90, 1]]), 50, "the 90 does not pull it");
  // Weights 1, 1, 3: half of 5 is reached only at the third value.
  assert.equal(weightedMedian([[40, 1], [50, 1], [60, 3]]), 60);
  assert.equal(weightedMedian([[60, 3], [40, 1], [50, 1]]), 60, "order of arrival does not matter");
  assert.equal(weightedMedian([[40, 0], [50, 1]]), 50, "a zero weight counts for nothing");
});

test("an anchor stays at the literature until three labels' weight agree, then moves part way", () => {
  // Wrong behaviour: one label moving an anchor, or labels replacing the
  // literature outright.
  assert.equal(movedAnchor(48, [[46, 1], [46, 1]]), 48, "two labels' weight is below MIN_SUPPORT");
  // Self-said after the result weighs 0.25: twelve of them are three.
  assert.equal(movedAnchor(48, Array(11).fill([46, 0.25])), 48);
  // (25 x 48 + 3 x 46) / 28 = 1338 / 28 = 47.785... -> 47.79
  assert.equal(movedAnchor(48, Array(12).fill([46, 0.25])), 47.79);
  // (25 x 48 + 25 x 46) / 50 = 47: as many labels as the prior is worth move it halfway.
  assert.equal(movedAnchor(48, Array(25).fill([46, 1])), 47);
});

test("a flood of agreeing labels moves an anchor no more than three semitones", () => {
  // Wrong behaviour: no trust region, so ten thousand made-up labels that all
  // pass the gates (low 39 is the tenor's edge) carry the anchor to them:
  // (25 x 48 + 10000 x 39) / 10025 = 39.02.
  const flood = Array.from({ length: 10000 }, () => ({ type: "tenor", weight: 1, cues: { low: 39, center: 50, high: 60 } }));
  const { anchors, weight } = calibrate(flood);
  assert.equal(anchors.low[2], 48 - TRUST_ST);
  assert.equal(anchors.center[2], 56 - TRUST_ST);
  assert.equal(anchors.high[2], 69 - TRUST_ST);
  assert.equal(weight.tenor, 10000);
  // The other types are where the literature puts them.
  assert.deepEqual(anchors.low.filter((_, i) => i !== 2), [41, 45, 53, 55, 57]);
  assert.deepEqual(anchors.speak, PRIOR_ANCHORS.speak, "a cue no label carried");
});

test("labels just short of half the weight cannot move the median toward them", () => {
  // Wrong behaviour: a mean. 49 attackers at 39 and 51 tenors at 47:
  // median 47 -> (25 x 48 + 100 x 47) / 125 = 47.2. A mean would be 43.08 ->
  // (1200 + 4308) / 125 = 44.06.
  const labels = [
    ...Array.from({ length: 49 }, () => ({ type: "tenor", weight: 1, cues: { low: 39 } })),
    ...Array.from({ length: 51 }, () => ({ type: "tenor", weight: 1, cues: { low: 47 } }))
  ];
  assert.equal(calibrate(labels).anchors.low[2], 47.2);
});

test("a teacher's label before the result outweighs a guess after it", () => {
  // Wrong behaviour: every label weighing the same. Four teacher-before
  // labels at 46 (weight 4) and twelve self-after labels at 50 (weight 3):
  // the median sits at 46 -> (25 x 48 + 7 x 46) / 32 = 47.5625 -> 47.56. With
  // equal weights the twelve would win: (25 x 48 + 16 x 50) / 41 = 48.78.
  const labels = [
    ...Array.from({ length: 4 }, () => ({ type: "tenor", weight: 1, cues: { low: 46 } })),
    ...Array.from({ length: 12 }, () => ({ type: "tenor", weight: 0.25, cues: { low: 50 } }))
  ];
  assert.equal(calibrate(labels).anchors.low[2], 47.56);
});

// ------------------------------------------------------------ through ingest

test("a stored label weighs who said it times when: a teacher before the result 1, a guess after it a quarter", async () => {
  // Wrong behaviour: every label stored at weight 1, so the case above never
  // happens in production however calibrate() weighs what it is given.
  const env = freshEnv();
  const said = [["teacher", "before", 1], ["teacher", "after", 0.5], ["self", "before", 0.5], ["self", "after", 0.25]];
  for (const [i, [src, when]] of said.entries()) await takeAndLabel(env, i, { ...TENOR, src, when }, NOW);
  const kept = await rows(env, "SELECT cid, weight FROM voice_labels ORDER BY cid");
  assert.deepEqual(kept.map((r) => r.weight), said.map(([, , w]) => w));
});

test("thirty teachers' tenors move the tenor anchors, and nothing else, once the ingest works them out", async () => {
  // Wrong behaviour: labels stored and never read, read but not served, or
  // spilling into another type's anchors. Thirty labels of weight 1:
  // low (25 x 48 + 30 x 46) / 55 = 46.909 -> 46.91
  // high (25 x 69 + 30 x 67) / 55 = 67.909 -> 67.91
  // centre (25 x 56 + 30 x 55) / 55 = 55.4545 -> 55.45
  const env = freshEnv();
  for (let i = 0; i < 30; i += 1) await takeAndLabel(env, i, TENOR, NOW);
  await settle(env, NOW + RECOMPUTE_SECONDS);
  const body = await getCalibration(env, NOW + RECOMPUTE_SECONDS + 1);
  assert.equal(body.labels, 30);
  assert.equal(body.anchors.low[2], 46.91);
  assert.equal(body.anchors.high[2], 67.91);
  assert.equal(body.anchors.center[2], 55.45);
  assert.equal(body.weight.tenor, 30);
  assert.equal(body.weight.baritone, 0);
  assert.deepEqual(body.anchors.low.filter((_, i) => i !== 2), [41, 45, 53, 55, 57]);
  assert.equal(await tally(env, "label_kept"), 30);
});

test("a label with no measured take from that browser is refused, and so is one after a take seven hours old", async () => {
  // Wrong behaviour: anybody posting finder_label without ever singing moves the anchors.
  const env = freshEnv();
  for (let i = 0; i < 5; i += 1) await post(env, [ev("finder_label", cid(i), TENOR)], NOW);
  await post(env, [ev("finder_done", cid(9))], NOW - 7 * 3600);
  await post(env, [ev("finder_label", cid(9), TENOR)], NOW);
  // Control: another browser's take does not count for this one.
  await post(env, [ev("finder_done", cid(20)), ev("finder_label", cid(21), TENOR)], NOW);
  assert.equal((await rows(env, "SELECT cid FROM voice_labels")).length, 0);
  assert.equal(await tally(env, "label_no_take"), 7);
  // And the take from the hour before does count.
  await post(env, [ev("finder_done", cid(30))], NOW - 3600);
  await post(env, [ev("finder_label", cid(30), TENOR)], NOW);
  assert.deepEqual((await rows(env, "SELECT cid FROM voice_labels")).map((r) => r.cid), [cid(30)]);
});

test("only a browser's latest label counts, and a refused one takes the earlier one with it", async () => {
  // Wrong behaviour: one browser saying "tenor" fifty times counts fifty
  // times, or a browser's corrected answer leaves its first one standing.
  const env = freshEnv();
  for (let n = 0; n < 5; n += 1) await takeAndLabel(env, 1, TENOR, NOW + n);
  await takeAndLabel(env, 1, BARITONE, NOW + 10);
  let kept = await rows(env, "SELECT cid, type, weight FROM voice_labels");
  assert.deepEqual(kept.map((r) => ({ ...r })), [{ cid: cid(1), type: "baritone", weight: 1 }]);
  await takeAndLabel(env, 1, { ...BARITONE, ms: 2000 }, NOW + 20);
  kept = await rows(env, "SELECT cid FROM voice_labels");
  assert.equal(kept.length, 0, "the latest word was refused, so this browser counts for nothing");
  assert.equal(await tally(env, "label_too_fast"), 1);
});

test("one network adds at most twenty labels a day, however many browser ids it makes up", async () => {
  // Wrong behaviour: a script minting a fresh browser id per label from one
  // address fills the table.
  const env = freshEnv();
  for (let i = 0; i < LABELS_PER_BLOCK[0] + 5; i += 1) await takeAndLabel(env, i, TENOR, NOW + i, "203.0.113.9");
  assert.equal((await rows(env, "SELECT cid FROM voice_labels")).length, LABELS_PER_BLOCK[0]);
  assert.equal(await tally(env, "label_block_cap"), 5);
  // Control: another address the same day is not held back by the first one's.
  await takeAndLabel(env, 900, TENOR, NOW + 100, "198.51.100.7");
  assert.equal((await rows(env, "SELECT cid FROM voice_labels")).length, LABELS_PER_BLOCK[0] + 1);
  // And the next day the first address may add again.
  await takeAndLabel(env, 901, TENOR, NOW + DAY + 100, "203.0.113.9");
  assert.equal((await rows(env, "SELECT cid FROM voice_labels")).length, LABELS_PER_BLOCK[0] + 2);
});

test("the beacon is still answered and its events kept when the label step fails", async () => {
  // Wrong behaviour: a failure in the label path refuses the whole batch, so
  // the take itself is lost from the statistics.
  const env = freshEnv();
  await ensureSchema(env.DB);
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (/voice_labels|voice_calibration/.test(sql)) throw new Error("D1_ERROR: planted");
    return prepare(sql);
  };
  const res = await takeAndLabel(env, 1, TENOR, NOW);
  assert.equal(res.accepted, 2);
  env.DB.prepare = prepare;
  assert.equal((await rows(env, "SELECT name FROM events WHERE cid = ?1", cid(1))).length, 2);
  assert.equal(await tally(env, "label_error"), 1);
});

test("forgetting a browser removes its label, and the anchors no longer count it", async () => {
  // Wrong behaviour: the privacy switch deletes the events but the label
  // keeps moving the anchors for 180 days.
  const env = freshEnv();
  for (let i = 0; i < 30; i += 1) await takeAndLabel(env, i, TENOR, NOW);
  await settle(env, NOW + RECOMPUTE_SECONDS);
  assert.equal((await getCalibration(env, NOW + RECOMPUTE_SECONDS)).labels, 30);
  const res = await call(
    new Request(`${BASE}/v1/events/forget`, {
      method: "POST",
      headers: { "content-type": "text/plain;charset=UTF-8", "user-agent": UA, Origin: TEST_ORIGIN, "cf-connecting-ip": "10.8.0.1" },
      body: JSON.stringify({ cid: cid(0) })
    }),
    env,
    { now: NOW + RECOMPUTE_SECONDS + 1 }
  );
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal((await rows(env, "SELECT cid FROM voice_labels WHERE cid = ?1", cid(0))).length, 0);
  await settle(env, NOW + 2 * RECOMPUTE_SECONDS);
  assert.equal((await getCalibration(env, NOW + 2 * RECOMPUTE_SECONDS)).labels, 29);
});

test("labels older than the events' 180 days are swept with them", async () => {
  // Wrong behaviour: the label table kept for ever, past what the privacy page says.
  const env = freshEnv();
  await ensureSchema(env.DB);
  const put = (id, at) =>
    env.DB.prepare("INSERT INTO voice_labels (cid, at, type, weight, cues) VALUES (?1, ?2, 'tenor', 1, '{}')").bind(id, at).run();
  await put(cid(1), NOW - 181 * DAY);
  await put(cid(2), NOW - 179 * DAY);
  const report = await sweepExpired(env.DB, NOW);
  assert.equal(report.deleted.voice_labels, 1);
  assert.deepEqual((await rows(env, "SELECT cid FROM voice_labels")).map((r) => r.cid), [cid(2)]);
});

// -------------------------------------------------------------- the route

test("the route answers GET only, and the literature when there is no database", async () => {
  // Wrong behaviour: a POST that does something, or a worker without D1 that
  // throws instead of letting the finder fall back.
  const env = freshEnv();
  const posted = await call(new Request(`${BASE}/v1/voice-type/calibration`, { method: "POST", body: "{}" }), env, { now: NOW });
  assert.equal(posted.status, 405);
  assert.equal(posted.headers.get("allow"), "GET");
  const deps = { json: (body, status, headers) => new Response(JSON.stringify(body), { status, headers }), cors: {} };
  resetCalibrationMemo();
  const res = await handleVoiceCalibration(new Request(`${BASE}/v1/voice-type/calibration`), {}, deps, NOW);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.deepEqual(body.anchors, PRIOR_ANCHORS);
  assert.equal(body.labels, 0);
  assert.equal(res.headers.get("cache-control"), "public, max-age=300");
});

test("a new label shows within five minutes, worked out on a POST, never by the public GET", async () => {
  // Wrong behaviours: every batch reading every label (a bill that grows with
  // use); labels that wait for the daily run, or for the next label; the
  // public GET writing, so that an anonymous request spends the write budget.
  const env = freshEnv();
  assert.equal((await getCalibration(env, NOW)).labels, 0);
  assert.deepEqual(await rows(env, "SELECT id FROM voice_calibration"), [], "the GET answered the literature and wrote nothing");
  await takeAndLabel(env, 0, TENOR, NOW + 10);
  assert.equal((await getCalibration(env, NOW + 11)).labels, 1, "nothing was worked out yet, so the first label's own batch does it");
  for (let i = 1; i < 30; i += 1) await takeAndLabel(env, i, TENOR, NOW + 20);
  assert.equal((await getCalibration(env, NOW + 21)).labels, 1, "worked out at NOW + 10; next due at NOW + 310");
  await settle(env, NOW + 250);
  assert.equal((await getCalibration(env, NOW + 251)).labels, 1, "a visitor's batch looked, and it was not due yet");
  await settle(env, NOW + 250 + REFRESH_LOOK_SECONDS);
  const later = await getCalibration(env, NOW + 251 + REFRESH_LOOK_SECONDS);
  assert.equal(later.labels, 30, "the quiet spell's last labels, worked in by a batch with none");
  assert.equal(later.anchors.low[2], 46.91);
  // Nothing new arrived: the stored answer stands for a day.
  assert.equal(needsRecompute({ computed_at: NOW, changed_at: NOW - 5, body: "{}" }, NOW + 3600), false);
  assert.equal(needsRecompute({ computed_at: NOW, changed_at: NOW - 5, body: "{}" }, NOW + DAY), true);
  assert.equal(needsRecompute({ computed_at: NOW, changed_at: NOW, body: "{}" }, NOW + RECOMPUTE_SECONDS), true, "a label in the same second as the read is not lost");
  assert.equal(needsRecompute({ computed_at: NOW, changed_at: 0, body: "" }, NOW + 1), true, "an unreadable body is worked out again");
  assert.equal(needsRecompute(null, NOW), true);
});

test("no request makes the database scan a table, and a served answer reads one row", async () => {
  // Wrong behaviour: the public route or the label path scanning `events` or
  // `voice_labels` (D1 bills every row scanned). Same check as cost.test.mjs.
  const env = freshEnv();
  await ensureSchema(env.DB);
  const scans = [];
  let statements = 0;
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    statements += 1;
    try {
      for (const row of env.DB.db.prepare(`EXPLAIN QUERY PLAN ${sql.replace(/\?\d+/g, "?")}`).all()) {
        const hit = /^SCAN (\S+)/.exec(String(row.detail || ""));
        if (hit && hit[1] !== "CONSTANT" && !hit[1].startsWith("(")) scans.push(`${row.detail} :: ${sql.replace(/\s+/g, " ").slice(0, 90)}`);
      }
    } catch {
      // DDL has no plan.
    }
    return prepare(sql);
  };
  for (let i = 0; i < 4; i += 1) await takeAndLabel(env, i, TENOR, NOW);
  await settle(env, NOW + RECOMPUTE_SECONDS);
  await getCalibration(env, NOW + 1);
  assert.deepEqual(scans, []);
  statements = 0;
  await getCalibration(env, NOW + 2);
  assert.equal(statements, 1, "a stored, current answer is one SELECT of one row");
  statements = 0;
  await getCalibration(env, NOW + 3, false);
  assert.equal(statements, 0, "and inside a minute the instance answers from memory");
  statements = 0;
  await getCalibration(env, NOW + 2 + MEMO_SECONDS, false);
  assert.equal(statements, 1, "but not past it: a label from another instance would never reach this one");
  // A batch with no label looks at the stored row at most once a minute per instance.
  const looks = [];
  env.DB.prepare = (sql) => {
    if (/voice_calibration|voice_labels/.test(sql)) looks.push(sql.replace(/\s+/g, " ").slice(0, 40));
    return prepare(sql);
  };
  await settle(env, NOW + 3 * RECOMPUTE_SECONDS);
  assert.equal(looks.length, 1, `the first batch in a minute reads the row once: ${looks.join(" | ")}`);
  await settle(env, NOW + 3 * RECOMPUTE_SECONDS + REFRESH_LOOK_SECONDS - 1);
  assert.equal(looks.length, 1, "the next inside the minute does not touch it");
});
