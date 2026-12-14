/**
 * A small seeded property checker with shrinking, for tests/node/sync-join-laws.test.mjs. Not a test itself.
 *
 * Why in-house and not fast-check (docs/state-machines/research.md recommended fast-check): the repository keeps
 * five devDependencies (playwright, @playwright/test, eslint, eslint-scope, espree) and CI installs them on every
 * job; a property library would be a sixth, with its own updates to review, for one test file and about a hundred
 * lines of code. What this gives up, stated: fast-check's integrated shrinking (it shrinks
 * the random choices, so every candidate is still a value the generator could make; here candidates are made from
 * the value itself, so the builders must accept any smaller shape), its arbitraries for dates, Unicode and
 * recursive data, replay paths, and years of bug fixes. What it keeps: a fixed seed by default, a seed from the
 * environment to reproduce or widen a run (JOIN_LAWS_SEED, JOIN_LAWS_RUNS), and a printed minimal counterexample.
 */

/** mulberry32: a 32-bit seeded PRNG, uniform in [0, 1). Good enough to draw test data; not for anything secret. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A whole number from the environment, or `fallback` when it is unset or not one. */
export function envInt(name, fallback) {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** Drawing helpers over one seeded stream. */
export function makeRandom(seed) {
  const next = mulberry32(seed);
  const r = {
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    bool: (p = 0.5) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    array: (lo, hi, gen) => Array.from({ length: r.int(lo, hi) }, () => gen(r)),
    shuffle: (list) => {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
  };
  return r;
}

function* smallerArrays(a) {
  if (!a.length) return;
  yield [];
  if (a.length > 1) {
    yield a.slice(0, a.length >> 1);
    yield a.slice(a.length >> 1);
  }
  for (let i = 0; i < a.length; i += 1) yield [...a.slice(0, i), ...a.slice(i + 1)];
  for (let i = 0; i < a.length; i += 1) {
    for (const c of smaller(a[i])) yield Object.assign(a.slice(), { [i]: c });
  }
}

function* smallerObjects(o) {
  for (const k of Object.keys(o)) {
    const rest = { ...o };
    delete rest[k];
    yield rest;
  }
  for (const k of Object.keys(o)) {
    for (const c of smaller(o[k])) yield { ...o, [k]: c };
  }
}

function* smallerNumbers(n) {
  if (n === 0) return;
  yield 0;
  const half = Math.trunc(n / 2);
  if (half !== 0) yield half;
  if (Math.abs(n) > 2) yield n - Math.sign(n);
}

/** Candidates smaller than a JSON value: arrays halved and thinned, keys dropped, numbers lowered, true to false. */
export function* smaller(value) {
  if (Array.isArray(value)) yield* smallerArrays(value);
  else if (value && typeof value === "object") yield* smallerObjects(value);
  else if (typeof value === "number") yield* smallerNumbers(value);
  else if (value === true) yield false;
}

/** The law's verdict on a value: true, or a description of how it failed (a throw is a failure too). */
function verdict(law, value) {
  try {
    return law(value);
  } catch (err) {
    return `threw ${err && err.stack ? err.stack.split("\n").slice(0, 3).join(" | ") : err}`;
  }
}

/** Greedy shrink: keep the first smaller candidate that still fails, until none does or the budget is spent. */
export function shrink(value, law, budget = 3000) {
  let best = value;
  let tries = 0;
  for (let moved = true; moved && tries < budget; ) {
    moved = false;
    for (const c of smaller(best)) {
      tries += 1;
      if (verdict(law, c) !== true) {
        best = c;
        moved = true;
        break;
      }
      if (tries >= budget) break;
    }
  }
  return best;
}

/**
 * Check `law` on every value (drawn beforehand from `seed`). Returns how many passed before the first failure, and
 * that failure shrunk: { seed, index, minimal, detail }.
 */
export function forAll(values, law, seed) {
  for (let i = 0; i < values.length; i += 1) {
    if (verdict(law, values[i]) === true) continue;
    const minimal = shrink(values[i], law);
    return { passed: i, runs: values.length, failure: { seed, index: i, minimal, detail: verdict(law, minimal) } };
  }
  return { passed: values.length, runs: values.length, failure: null };
}
