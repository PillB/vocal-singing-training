/**
 * The internal test accounts' password policy (qa/generate-test-accounts.mjs):
 * 20 characters from an alphabet without look-alikes (no I, O, l, 0, 1), with
 * at least one upper-case letter, one lower-case letter, one digit and one
 * symbol.
 *
 * Each character is drawn by rejection (bytes at or past the largest multiple
 * of the alphabet's size are thrown away), so every character is equally
 * likely; a draw that misses a class is thrown away whole and drawn again,
 * rather than patched, so no position is more predictable than another. The
 * random source is a parameter so a test can feed it bytes that would break
 * the policy.
 */
import crypto from "node:crypto";

export const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*-_=+";
export const CLASSES = [/[A-Z]/, /[a-z]/, /[0-9]/, /[!@#$%&*\-_=+]/];
/** A 20-character draw misses a class about 1 time in 9 (most often no digit); 50 misses in a row means the source is broken. */
const MAX_TRIES = 50;

/** One character per byte that falls under the largest multiple of the alphabet's size; null when the bytes ran out. */
function draw(length, random) {
  const limit = 256 - (256 % ALPHABET.length);
  let out = "";
  while (out.length < length) {
    const bytes = random(length * 2);
    for (const b of bytes) {
      if (b < limit) out += ALPHABET[b % ALPHABET.length];
      if (out.length === length) break;
    }
  }
  return out;
}

export function generateStrongPassword(length = 20, random = crypto.randomBytes) {
  for (let i = 0; i < MAX_TRIES; i++) {
    const out = draw(length, random);
    if (CLASSES.every((re) => re.test(out))) return out;
  }
  throw new Error(`password-policy: ${MAX_TRIES} draws missed a character class; the random source is broken`);
}
