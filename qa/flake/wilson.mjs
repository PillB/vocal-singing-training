/**
 * The Wilson score interval for a binomial proportion (Wilson 1927, JASA 22:209).
 *
 * Why this one and not p ± z·sqrt(p(1-p)/n) (the Wald interval): with the
 * counts a nightly gives (0 of 30 failures, 13 of 14 green nights) the Wald
 * interval collapses to [0, 0] or runs past 1, and it under-covers badly for
 * small n or p near 0 or 1. Brown, Cai and DasGupta (2001, Statistical Science
 * 16:101) recommend Wilson for exactly these cases. A run of 30 passes is then
 * read for what it is: a failure rate below about 11 %, not "never fails".
 *
 * @param {number} k Successes (or failures: whatever is being counted).
 * @param {number} n Trials. Zero trials give no interval.
 * @param {number} [z] Normal quantile; 1.959963984540054 for 95 %.
 * @returns {{p: number, low: number, high: number} | null}
 */
export function wilson(k, n, z = 1.959963984540054) {
  if (!Number.isInteger(n) || n <= 0 || !Number.isInteger(k) || k < 0 || k > n) return null;
  const p = k / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z / (1 + z2 / n)) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  // The endpoints are exact at k = 0 and k = n; floating point must not push them past [0, 1].
  return { p, low: k === 0 ? 0 : Math.max(0, centre - half), high: k === n ? 1 : Math.min(1, centre + half) };
}

/** "3.3 % (0.6–16.7 %)": a rate and its 95 % interval, for a report a person reads. */
export function formatRate(k, n) {
  const w = wilson(k, n);
  if (!w) return "no runs";
  const pct = (x) => `${(100 * x).toFixed(1)} %`;
  return `${k}/${n} = ${pct(w.p)} (95 % CI ${pct(w.low)}–${pct(w.high)})`;
}
