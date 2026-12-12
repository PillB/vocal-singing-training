/**
 * The internal test accounts' password policy (qa/password-policy.mjs, used
 * by qa/generate-test-accounts.mjs). Replaces a browser test that checked an
 * inline copy of the generator, which had no class rule, so about one run in
 * 700 drew twenty letters and failed (seen on PR #89's CI, 2026-12-11), and a
 * change to the real script could never fail it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ALPHABET, CLASSES, generateStrongPassword } from "../../qa/password-policy.mjs";

/** A random source that hands out these bytes in order, then zeros. */
function scripted(bytes) {
  let i = 0;
  return (n) => Uint8Array.from({ length: n }, () => (i < bytes.length ? bytes[i++] : 0));
}
const letterIndex = (ch) => ALPHABET.indexOf(ch);
const classesOf = (s) => CLASSES.map((re) => re.test(s));

test("every password has twenty characters from the alphabet and all four classes, and none repeats", () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const p = generateStrongPassword();
    assert.equal(p.length, 20);
    assert.ok([...p].every((c) => ALPHABET.includes(c)), p);
    assert.deepEqual(classesOf(p), [true, true, true, true], p);
    seen.add(p);
  }
  assert.equal(seen.size, 2000);
});

test("a draw of twenty letters is thrown away and drawn again, not patched", () => {
  const letters = Array.from({ length: 40 }, (_, i) => letterIndex("ABCDEFGHabcdefgh"[i % 16]));
  const mixed = [..."Ab3!Cd4@Ef5#Gh6$Jk7%"].map(letterIndex);
  const p = generateStrongPassword(20, scripted([...letters, ...mixed, ...mixed]));
  assert.equal(p, "Ab3!Cd4@Ef5#Gh6$Jk7%", "the second, complete draw is the password");
  // Wrong: the old inline generator, one draw and no class rule, returns the twenty letters (the flaky failure).
  const old = (random) => [...random(20)].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  assert.deepEqual(classesOf(old(scripted(letters))), [true, true, false, false]);
});

test("a byte past the largest multiple of the alphabet's size is skipped, so no character is likelier than another", () => {
  // 256 % 68 = 52: bytes 204-255 would make the first 52 characters likelier by a third.
  const bytes = [210, ...[..."Ab3!Cd4@Ef5#Gh6$Jk7%"].map(letterIndex)];
  assert.equal(generateStrongPassword(20, scripted(bytes)), "Ab3!Cd4@Ef5#Gh6$Jk7%");
  // Wrong: reducing 210 modulo 68 would start the password with "G".
  assert.equal(ALPHABET[210 % ALPHABET.length], "G");
});

test("a broken random source fails loudly instead of looping", () => {
  assert.throws(() => generateStrongPassword(20, (n) => new Uint8Array(n)), /random source is broken/);
});
