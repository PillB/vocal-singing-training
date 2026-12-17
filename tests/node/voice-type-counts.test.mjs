/**
 * The finder's half of the anonymous counts (docs/66 §22): which test adds a
 * count and what it carries (js/voice-type.js countOf, js/voice-finder.js
 * sendCount), and what the result says once the worker's counts rest on 1,000
 * results (shares, rangeStanding, typeShare). The worker's half is in
 * workers/entitlements/test/voice-counts.test.mjs.
 *
 * Each test names the wrong behaviour it would catch; every expected share is
 * worked out by hand from the served numbers in the test. `node qa/mutate.mjs
 * voicetype` plants each defect (VTY109 on).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { COUNT_TYPES, MIN_RESULTS, SPAN_MAX, SPAN_MIN } from "../../workers/entitlements/src/voice-counts.js";

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const FINDER = read("js/voice-finder.js");

function load() {
  const win = {};
  win.window = win;
  runInNewContext(read("js/voice-type.js"), win);
  return win.VTVoiceType;
}
const plain = (x) => JSON.parse(JSON.stringify(x));

/** A quiet adult result as the finder makes it: a baritone or tenor from 45 to 65 (20 semitones). */
const BARITONE = { status: "labelled", candidates: ["baritone", "tenor"], confidence: "low", band: { low: 45.2, high: 64.8 }, center: 53, noisy: false };
const UNCLEAR = { status: "unclear", candidates: [], band: { low: 50, high: 61 }, center: 55, noisy: false };

// ------------------------------------------------------------ what counts

test("a quiet first test counts its first type and its span; a test that named none counts as unclear", () => {
  const T = load();
  // 64.8 rounds to 65 and 45.2 to 45: 20 semitones, as the result's own fact says.
  assert.deepEqual(plain(T.countOf(BARITONE, [])), { type: "baritone", span: 20 });
  assert.deepEqual(plain(T.countOf(UNCLEAR, [])), { type: "unclear", span: 11 });
  assert.deepEqual(plain(T.countOf(BARITONE, undefined)), { type: "baritone", span: 20 }, "no history at all is a first test");
});

test("a noisy test, a changing voice, a hand pick, a rest day or too little heard adds nothing", () => {
  // Wrong: a take the room may have moved counted; a "developing" result sent, which says under 16 or on
  // hormones; a hand pick counted as a measurement.
  const T = load();
  assert.equal(T.countOf({ ...BARITONE, noisy: true }, []), null);
  assert.equal(T.countOf({ ...BARITONE, status: "developing", candidates: [] }, []), null);
  assert.equal(T.countOf({ status: "manual", candidates: ["tenor"], confidence: "self", band: { low: 48, high: 69 } }, []), null);
  assert.equal(T.countOf({ status: "insufficient", band: { low: 52, high: 55 } }, []), null);
  assert.equal(T.countOf({ status: "rest" }, []), null);
  assert.equal(T.countOf(null, []), null);
  // A labelled result whose first name is not a type the counts take.
  assert.equal(T.countOf({ ...BARITONE, candidates: ["alto"] }, []), null);
});

test("a span the worker would refuse is not sent: the edges 6 and 36 are, 5 and 37 are not", () => {
  // Wrong: a count the worker answers 400 to, posted anyway; or the edges off by one against the worker's.
  const T = load();
  const span = (low, high) => T.countOf({ ...UNCLEAR, band: { low, high } }, []);
  assert.equal(plain(span(50, 56)).span, 6);
  assert.equal(plain(span(40, 76)).span, 36);
  assert.equal(span(50, 55), null);
  assert.equal(span(40, 77), null);
});

test("only the first countable test of a profile counts: an earlier quiet result means this one is not first", () => {
  // Wrong: every retake counted, so a singer who tests ten times is ten results; or an earlier noisy take or
  // hand pick, which never counted, stopping the first real one.
  const T = load();
  assert.equal(T.countOf(BARITONE, [UNCLEAR]), null);
  assert.equal(T.countOf(UNCLEAR, [{ ...BARITONE, at: 1 }]), null, "a kept result from before the counts existed still was a first test");
  assert.deepEqual(plain(T.countOf(BARITONE, [{ ...UNCLEAR, noisy: true }])), { type: "baritone", span: 20 });
  assert.deepEqual(plain(T.countOf(BARITONE, [{ status: "manual", candidates: ["tenor"], confidence: "self", band: { low: 48, high: 69 } }])), { type: "baritone", span: 20 });
  assert.deepEqual(plain(T.countOf(BARITONE, [{ ...BARITONE, status: "developing", candidates: [] }])), { type: "baritone", span: 20 });
  // Earlier results are read as kept, through sanitize: junk in storage is no result.
  assert.deepEqual(plain(T.countOf(BARITONE, [{ status: "labelled", candidates: [] }, "x", null])), { type: "baritone", span: 20 });
});

test("the finder and the worker take the same types, spans and threshold", () => {
  // Wrong: one side edited and not the other, so the page sends counts the worker refuses or shows shares the
  // worker never promised.
  const T = load();
  assert.deepEqual([...T.ORDER, "unclear"], COUNT_TYPES);
  assert.deepEqual(plain(T.COUNT_SPAN), [SPAN_MIN, SPAN_MAX]);
  assert.equal(T.OWN_MIN_RESULTS, MIN_RESULTS);
});

// ------------------------------------------------------- what is sent

/** The object literal sendCount posts, and where finish() calls it. */
function sendCountSource() {
  const fn = /function sendCount\(result, earlier\) \{[\s\S]*?\n {2}\}/.exec(FINDER);
  assert.ok(fn, "js/voice-finder.js has sendCount");
  return fn[0];
}

test("the count's body is the version, the type and the span, with the consent marker only where it is needed", () => {
  // Wrong: the browser id, the day, the time zone or a note added to the body; the count sent as an event,
  // which carries the browser id; sent with statistics off or from a browser nobody sits at.
  const src = sendCountSource();
  const body = /const body = \{([^}]*)\};/.exec(src);
  assert.ok(body, "the body is one object literal");
  assert.deepEqual([...body[1].matchAll(/(\w+):/g)].map((m) => m[1]), ["v", "type", "span"]);
  assert.match(src, /body\.consent = "granted"/);
  assert.equal((src.match(/body\.\w+ =/g) || []).length, 1, "nothing else is added to the body");
  assert.match(src, /remoteState\?\.\(\)\?\.sending/);
  assert.match(src, /quietAutomation\(\)/);
  assert.match(src, /credentials: "omit"/);
  assert.doesNotMatch(src, /track\(|cid|tz|day/);
});

test("finish() sets the count against the results kept before this one", () => {
  // Wrong: the history read after finishWith keeps the new result, so every first test finds itself and none counts.
  const finish = /function finish\(\) \{[\s\S]*?\n {2}\}/.exec(FINDER)[0];
  const send = finish.indexOf("sendCount(result, history())");
  assert.ok(send > 0, finish);
  assert.ok(send < finish.indexOf("finishWith(result, true)"));
});

// ------------------------------------------------------- what is shown

/** Counts as the worker serves them: 1,200 results, a fifth tenors, spans spread by hand. */
function served(overrides = {}) {
  const below = new Array(31).fill(0);
  const at = new Array(31).fill(0);
  // 10 % at 12 semitones (index 6), 50 % at 20 (index 14), 40 % at 24 (index 18).
  at[6] = 10;
  at[14] = 50;
  at[18] = 40;
  for (let i = 7; i < 31; i += 1) below[i] = below[i - 1] + at[i - 1];
  return {
    v: 1,
    min: 1000,
    n: 1200,
    types: { bass: 5, baritone: 30, tenor: 20, contralto: 10, mezzo: 20, soprano: 10.4, unclear: 4.6 },
    spans: { from: 6, below, at },
    ...overrides
  };
}

test("from 1,000 results the range is set against this site's first tests, floored, never more than the counts say", () => {
  const T = load();
  assert.equal(T.shares(served()), true);
  // 20 semitones (index 14): 10 % narrower (the 12s). 24 (index 18): 60 % narrower.
  assert.deepEqual(plain(T.rangeStanding(BARITONE)), { n: 20, below: 10, share: 50, tests: 1200, own: true });
  assert.equal(plain(T.rangeStanding({ ...BARITONE, band: { low: 45, high: 69 } })).below, 60);
  // 12 semitones: nothing narrower.
  assert.equal(plain(T.rangeStanding(UNCLEAR)).below, 0);
  // A span past the counts' widest (40) is set against the widest, 36: 100 % narrower, still true of 40.
  assert.equal(plain(T.rangeStanding({ ...BARITONE, band: { low: 40, high: 80 } })).below, 100);
  // A share of 59.96 narrower is "wider than 59 %", not 60: 49.96 % at 20 semitones and 40.04 % at 24.
  const close = served();
  close.spans.at[14] = 49.96;
  close.spans.at[18] = 40.04;
  for (let i = 15; i < 31; i += 1) close.spans.below[i] = Math.round((close.spans.below[i - 1] + close.spans.at[i - 1]) * 100) / 100;
  assert.equal(close.spans.below[18], 59.96, "control: the narrower share is the one meant");
  assert.equal(T.shares(close), true);
  assert.equal(plain(T.rangeStanding({ ...BARITONE, band: { low: 45, high: 69 } })).below, 59);
  // No comparison where there was none before either.
  assert.equal(T.rangeStanding({ ...BARITONE, status: "developing" }), null);
});

test("before 1,000 results, or with counts that do not add up, the reference tests stay and no type's share shows", () => {
  // Wrong: shares shown on 999 results, or on a body a proxy or an older worker garbled.
  const T = load();
  const bad = [
    served({ n: 999 }),
    served({ n: null, types: null, spans: null }),
    served({ v: 2 }),
    served({ n: 1200.5 }),
    served({ types: { ...served().types, unclear: 40 } }),
    served({ types: { ...served().types, soprano: -1 } }),
    served({ types: { bass: 50, baritone: 50 } }),
    served({ spans: { ...served().spans, from: 5 } }),
    served({ spans: { ...served().spans, below: served().spans.below.slice(1) } }),
    served({ spans: { ...served().spans, below: served().spans.below.map((v, i) => (i === 20 ? 5 : v)) } }),
    null,
    "1200"
  ];
  for (const body of bad) {
    assert.equal(T.shares(body), false, JSON.stringify(body));
    assert.equal(plain(T.rangeStanding(BARITONE)).own, undefined, "the reference tests stay");
    assert.equal(plain(T.rangeStanding(BARITONE)).tests, 8867);
    assert.equal(T.typeShare(BARITONE), null);
  }
  // Control: the same counts on 1,000 results are taken.
  assert.equal(T.shares(served({ n: 1000 })), true);
  // And a refused answer after a good one puts the reference back.
  T.shares(served({ n: 999 }));
  assert.equal(plain(T.rangeStanding(BARITONE)).tests, 8867);
});

test("a named result shows how often its first type came first; a result with no name, a hand pick or a changing voice shows none", () => {
  const T = load();
  T.shares(served());
  assert.deepEqual(plain(T.typeShare(BARITONE)), { type: "baritone", share: 30, tests: 1200 });
  assert.deepEqual(plain(T.typeShare({ ...BARITONE, candidates: ["soprano"] })), { type: "soprano", share: 10.4, tests: 1200 });
  assert.equal(T.typeShare(UNCLEAR), null);
  assert.equal(T.typeShare({ status: "manual", candidates: ["tenor"], band: { low: 48, high: 69 } }), null);
  assert.equal(T.typeShare({ ...BARITONE, status: "developing" }), null);
});
