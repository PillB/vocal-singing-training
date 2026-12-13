/**
 * The short-lived cache in front of `/v1/health?probe=1`.
 *
 * The route is public, so without this every call spent three D1 statements and
 * one KV read; with it a caller hammering one isolate spends them at most once
 * per window. The scheduled pinger (.github/workflows/health-ping.yml) probes
 * every 20 minutes, so an answer up to 30 seconds old cannot delay its alarm by
 * a run. The cost is stated, not hidden: a binding that breaks or recovers
 * inside the window is reported up to 30 seconds late, and the answer says how
 * old it is (`probeAgeSeconds`). It is per isolate, so it bounds one caller's
 * repeat calls, not a flood spread across many isolates; the Workers request
 * limit is still what bounds that (see the comment in `handleHealth`).
 */

export const PROBE_CACHE_SECONDS = 30;

/** One cached probe per `env` object, which the runtime reuses within an isolate. */
const probeCache = new WeakMap();

/**
 * The probe's checks, reused while they are younger than PROBE_CACHE_SECONDS.
 * An entry stamped in the future (a clock that went backwards, or a test's
 * injected clock) is never reused, so a stale answer cannot outlive its window.
 * @param {Object} env The worker's env, the cache key.
 * @param {number} now Seconds since the epoch.
 * @param {() => Promise<Object>} run Runs the probe itself.
 * @returns {Promise<{checks: Object, age: number}>} The checks and their age in seconds.
 */
export async function cachedProbe(env, now, run) {
  const hit = probeCache.get(env);
  const age = hit ? now - hit.at : -1;
  if (hit && age >= 0 && age < PROBE_CACHE_SECONDS) {
    return { checks: { ...hit.checks }, age };
  }
  const checks = await run();
  probeCache.set(env, { at: now, checks: { ...checks } });
  return { checks, age: 0 };
}
