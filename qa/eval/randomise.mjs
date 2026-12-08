#!/usr/bin/env node
/**
 * Allocation sequence for the pilot (docs/69-PILOT-PROTOCOL.md, section 6):
 * 1:1 to "app" or "waitlist", permuted blocks of 2 and 4, a separate sequence
 * per stratum (baseline error at or under 50 cents: "accurate"; over:
 * "inaccurate").
 *
 * Commit-reveal: the seed is drawn once, before the first screening call, by
 * someone other than the session lead if at all possible; only its SHA-256 is
 * committed to the repository. Allocations are revealed one at a time after
 * each participant's day-1 check; the seed is published with the results, so
 * anyone can rebuild the sequence and check that nobody chose an arm by hand.
 * Knowing the seed early would let the session lead foresee the next arm and
 * pick whom to enrol: that is why a third person should hold it.
 *
 * The generator is SHA-256 in counter mode, so the same seed gives the same
 * sequence on every machine and Node version.
 *
 *   node qa/eval/randomise.mjs --new-seed              a fresh 256-bit seed (keep it secret)
 *   node qa/eval/randomise.mjs --commit SEED           the SHA-256 to commit before enrolment
 *   node qa/eval/randomise.mjs --seed SEED --stratum accurate --index 3
 *                                                      the arm of the 3rd participant in that stratum
 *   node qa/eval/randomise.mjs --seed SEED --list 15   both strata's first 15 allocations
 */
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ARMS = ["app", "waitlist"];
export const STRATA = ["accurate", "inaccurate"];

/** A seed is at least 128 bits of hex. */
export function checkSeed(seed) {
  return typeof seed === "string" && /^[0-9a-f]{32,}$/i.test(seed) ? null : "the seed must be at least 32 hex characters (128 bits)";
}

export function seedCommitment(seed) {
  return createHash("sha256").update(`vocal-studio-pilot-1:${seed.toLowerCase()}`).digest("hex");
}

/** Uniform numbers in [0, 1) from SHA-256(seed, stratum, counter). */
function stream(seed, stratum) {
  let counter = 0;
  return () => {
    const h = createHash("sha256").update(`${seed.toLowerCase()}:${stratum}:${counter++}`).digest();
    return h.readUInt32BE(0) / 2 ** 32;
  };
}

function block(next) {
  const size = next() < 0.5 ? 2 : 4;
  const arms = [];
  for (let i = 0; i < size; i++) arms.push(ARMS[i % 2]);
  for (let i = size - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [arms[i], arms[j]] = [arms[j], arms[i]];
  }
  return arms;
}

/** The first n allocations of a stratum, with the block each belongs to. */
export function sequence(seed, stratum, n) {
  const bad = checkSeed(seed) || (STRATA.includes(stratum) ? null : `stratum must be one of ${STRATA.join(", ")}`);
  if (bad) throw new Error(bad);
  const next = stream(seed, stratum);
  const out = [];
  let b = 0;
  while (out.length < n) {
    const arms = block(next);
    for (const arm of arms) out.push({ arm, block: b, blockSize: arms.length });
    b++;
  }
  return out.slice(0, n);
}

/** The arm of the index-th participant (1-based) in a stratum. */
export function allocate(seed, stratum, index) {
  if (!Number.isInteger(index) || index < 1) throw new Error("index is the participant's 1-based position in the stratum");
  return sequence(seed, stratum, index)[index - 1].arm;
}

function arg(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function cli(args) {
  if (args.includes("--new-seed")) return console.log(randomBytes(32).toString("hex"));
  const commit = arg(args, "--commit");
  if (commit) {
    const bad = checkSeed(commit);
    return console.log(bad || seedCommitment(commit));
  }
  const seed = arg(args, "--seed");
  const bad = checkSeed(seed);
  if (bad) {
    console.error(bad);
    process.exitCode = 2;
    return;
  }
  const list = arg(args, "--list");
  if (list) {
    for (const s of STRATA) console.log(`${s}: ${sequence(seed, s, Number(list)).map((a) => a.arm).join(" ")}`);
    return;
  }
  console.log(allocate(seed, arg(args, "--stratum"), Number(arg(args, "--index"))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(process.argv.slice(2));
