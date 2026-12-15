/**
 * Famous singers measured (qa/eval/historical-singers.mjs, its manifest qa/eval/historical-singers.v1.json;
 * docs/66 §21). The recordings are not committed, so this holds what the comparison rests on: the manifest names
 * two singers of each type with a source for the type, a public-domain basis and a pinned file; the order test
 * counts and weighs what it claims; a recording's description is the finder's own frame rules. Each test names
 * the wrong behaviour it would let through; oracles are worked by hand.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { GROUPS, describe, insideWritten, jonckheere, orderTest, summarize } from "../../qa/eval/historical-singers.mjs";
import { loadVoiceType } from "../../qa/eval/voice-type-replay.mjs";

const MANIFEST = JSON.parse(readFileSync(new URL("../../qa/eval/historical-singers.v1.json", import.meta.url), "utf8"));
const VT = loadVoiceType();
const V = createRequire(import.meta.url)("../helpers/voice-type-voices.cjs");

test("the manifest: two singers a type, each type sourced, each file pinned, each recording public domain in the US", () => {
  // Wrong behaviour: a type with one singer (the order test would weigh it as two), a type with no source, an
  // unpinned file, a recording issued after 1924 (still protected in the US), or a host other than the two
  // archives whose rights we read.
  const typed = MANIFEST.recordings.filter((r) => r.type);
  for (const t of VT.ORDER) assert.equal(typed.filter((r) => r.type === t).length, 2, `${t}: two singers`);
  for (const r of MANIFEST.recordings) {
    assert.match(r.sha256, /^[0-9a-f]{64}$/, r.id);
    assert.ok(r.type ? r.typeSource.length > 10 : r.disputed.length > 10, `${r.id}: the type's source, or why it is disputed`);
    assert.match(r.publicDomain, /17 U\.S\.C\. 1401/, `${r.id}: the public-domain basis`);
    const year = Number(String(r.recorded).match(/\d{4}/)[0]);
    assert.ok(year <= 1924, `${r.id}: recorded ${year}`);
    assert.match(new URL(r.url).hostname, /(^|\.)loc\.gov$|(^|\.)archive\.org$/, r.id);
    assert.ok(r.transfer.length > 10, `${r.id}: how the transfer's speed was set`);
  }
  assert.equal(new Set(MANIFEST.recordings.map((r) => r.id)).size, MANIFEST.recordings.length, "ids are unique");
  assert.deepEqual([...GROUPS.men, ...GROUPS.women].sort(), [...VT.ORDER].sort(), "the groups are the finder's six types");
});

test("Jonckheere's J counts every pair of values in order across every pair of groups, ties as half", () => {
  // Wrong behaviour: counting only neighbouring groups (bass against tenor would not count), or ties as order.
  assert.deepEqual(jonckheere([[1, 2], [3, 4], [5, 6]]), { j: 12, max: 12 });
  assert.deepEqual(jonckheere([[54.4, 57.8], [57.4, 61.4], [61.8, 62.5]]), { j: 11, max: 12 }, "the men as measured: 57.8 over 57.4 is the one pair out");
  assert.deepEqual(jonckheere([[1, 3], [3, 2]]), { j: 2.5, max: 4 }, "1<3, 1<2, 3=3 half, 3>2 none");
});

test("the order test's p is the share of every deal of the same values whose J is as large", () => {
  // Wrong behaviour: a p from a normal approximation (wrong at two singers a type), or from deals of other sizes.
  const perfect = orderTest([[1, 2], [3, 4], [5, 6]]);
  assert.equal(perfect.deals, 90, "6! / (2! 2! 2!)");
  // Only one deal of six values into three ordered pairs has all 12 pairs in order.
  assert.equal(perfect.p, 1 / 90);
  const none = orderTest([[5, 6], [3, 4], [1, 2]]);
  assert.equal(none.j, 0);
  assert.equal(none.p, 1, "every deal has J of 0 or more");
});

test("a recording is described by the finder's own frame rules: voiced pitch percentiles and notes held a second", () => {
  // Wrong behaviour: counting frames the finder drops (low periodicity), or a held note the finder would not
  // hold, so the measured middle would not be the finder's.
  const p = V.SINGERS.tenor;
  const frames = V.frames(V.song(p)).map((f) => Object.assign({}, f, { rms: f.hz ? 0.1 : 0.001 }));
  const d = describe(frames, VT);
  assert.ok(Math.abs(d.p50 - p.center) <= 1, `the song's middle ${d.p50} near its key's ${p.center}`);
  assert.ok(d.p10 < d.p50 && d.p50 < d.p90);
  const held = describe(V.frames(V.low(p)), VT);
  assert.ok(Math.abs(held.heldLow - p.low) < 0.5, "the held low note");
  assert.equal(held.room, null, "frames without levels have no room");
  const creak = describe(V.frames(V.low(p)).map((f) => Object.assign({}, f, { conf: 0.4 })), VT);
  assert.equal(creak.p50, null, "frames under the finder's clarity are not voice");
});

test("inside the written range means the middle 80 % within it, give or take the transfer's half semitone", () => {
  const part = { low: 50, high: 69 };
  assert.equal(insideWritten({ p10: 49.6, p90: 69.4 }, part), true, "within the speed error");
  assert.equal(insideWritten({ p10: 47, p90: 68 }, part), false, "a low tail a minor third under the part: the orchestra");
  assert.equal(insideWritten({ p10: 50, p90: 69.6 }, part), false);
  assert.equal(insideWritten({ p10: 50, p90: 60 }, null), null, "no written range, no verdict");
});

test("the summary sets each group's middles against the finder's centre anchors, type by type", () => {
  // Wrong behaviour: a step measured across the sexes, or the offset taken against another type's anchor.
  const rows = [
    ["bass", 54], ["bass", 56], ["baritone", 57], ["baritone", 59], ["tenor", 60], ["tenor", 62],
    ["contralto", 65], ["contralto", 67], ["mezzo", 68], ["mezzo", 70], ["soprano", 71], ["soprano", 73]
  ].map(([type, p50]) => ({ type, p50 }));
  const s = summarize(rows, VT);
  assert.deepEqual(s.men.means, [55, 58, 61]);
  assert.equal(s.men.step, 3);
  assert.equal(s.men.anchorStep, (VT.ANCHORS.center[2] - VT.ANCHORS.center[0]) / 2);
  assert.deepEqual(s.men.aboveAnchors, [55 - VT.ANCHORS.center[0], 58 - VT.ANCHORS.center[1], 61 - VT.ANCHORS.center[2]]);
  assert.deepEqual(s.women.aboveAnchors, [66 - VT.ANCHORS.center[3], 69 - VT.ANCHORS.center[4], 72 - VT.ANCHORS.center[5]]);
  assert.equal(s.men.j, 12);
  assert.equal(s.women.j, 12);
});
