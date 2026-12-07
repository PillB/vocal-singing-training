/**
 * The pilot's allocation sequence (qa/eval/randomise.mjs).
 *
 * Correct: the same seed gives the same sequence anywhere; every completed
 * block is half app, half waitlist, so the arms never drift apart by more
 * than 2 within a stratum; blocks are 2 or 4 long (so the next arm cannot be
 * guessed from the count); strata are independent; the commitment is the
 * SHA-256 a third person can check. Wrong: a sequence that ignores its seed,
 * that favours one arm, uses one block size, or that reads the same in both
 * strata; a short seed accepted.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sequence, allocate, seedCommitment, checkSeed, ARMS } from "../../qa/eval/randomise.mjs";

const SEED = "5f2c1a9e0b7d4c3e8a6f1b2d9c0e7a4b3f6d8e1c2a5b7d9e0f1a3c5e7b9d1f2a";
const OTHER = "0000000000000000000000000000000000000000000000000000000000000001";

test("the same seed gives the same sequence; another seed another", () => {
  const a = sequence(SEED, "accurate", 30).map((x) => x.arm).join();
  assert.equal(sequence(SEED, "accurate", 30).map((x) => x.arm).join(), a);
  assert.notEqual(sequence(OTHER, "accurate", 30).map((x) => x.arm).join(), a);
  assert.notEqual(sequence(SEED, "inaccurate", 30).map((x) => x.arm).join(), a, "strata are independent");
  assert.equal(allocate(SEED, "accurate", 7), sequence(SEED, "accurate", 7)[6].arm);
});

test("every completed block is balanced, and the arms never differ by more than 2", () => {
  for (const seed of [SEED, OTHER]) {
    for (const stratum of ["accurate", "inaccurate"]) {
      const seq = sequence(seed, stratum, 200);
      let diff = 0;
      const blocks = new Map();
      for (const s of seq) {
        diff += s.arm === "app" ? 1 : -1;
        assert.ok(Math.abs(diff) <= 2, `imbalance ${diff}`);
        assert.ok([2, 4].includes(s.blockSize));
        blocks.set(s.block, [...(blocks.get(s.block) || []), s.arm]);
      }
      const complete = [...blocks.values()].slice(0, -1);
      for (const b of complete) assert.equal(b.filter((x) => x === "app").length * 2, b.length);
      const sizes = new Set(seq.map((s) => s.blockSize));
      assert.deepEqual([...sizes].sort(), [2, 4], "both block sizes occur");
    }
  }
  assert.deepEqual(ARMS, ["app", "waitlist"]);
});

test("over many seeds the arms come out about equally often in each position", () => {
  let app = 0;
  const N = 400;
  for (let i = 0; i < N; i++) {
    const seed = createHash("sha256").update(String(i)).digest("hex");
    if (allocate(seed, "accurate", 1) === "app") app++;
  }
  // Binomial(400, 0.5): 99.9% of draws within 200 +/- 33
  assert.ok(Math.abs(app - N / 2) < 33, `${app} of ${N} first allocations were app`);
});

test("the commitment is the SHA-256 of the labelled seed, and short seeds are refused", () => {
  assert.equal(seedCommitment(SEED), createHash("sha256").update(`vocal-studio-pilot-1:${SEED}`).digest("hex"));
  assert.equal(seedCommitment(SEED.toUpperCase()), seedCommitment(SEED));
  assert.match(checkSeed("abc123"), /32 hex/);
  assert.equal(checkSeed(SEED), null);
  assert.throws(() => sequence("abc", "accurate", 4), /32 hex/);
  assert.throws(() => sequence(SEED, "middle", 4), /stratum/);
  assert.throws(() => allocate(SEED, "accurate", 0), /1-based/);
});
