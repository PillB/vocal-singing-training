/**
 * The cache in front of the public `/v1/health?probe=1` (src/probe-cache.js).
 *
 * Pinned through the route, on one env object as the runtime reuses it, with the
 * bindings counted: a repeat call inside the window spends no D1 statement and
 * no KV read, a failure that starts inside the window is reported once the
 * window ends and not later, and an entry stamped in the future is never reused.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { PROBE_CACHE_SECONDS } from "../src/probe-cache.js";
import { NOW, call, freshEnv, req } from "./rt2-kit.mjs";

/** The env with its D1 statements and KV reads counted, and a switch that makes D1 refuse. */
function meteredEnv() {
  const env = freshEnv();
  const meter = { statements: 0, kvReads: 0, refuse: false };
  const db = env.DB;
  env.DB = {
    prepare(sql) {
      meter.statements += 1;
      if (meter.refuse) {
        throw new Error("D1_ERROR: daily limit exceeded");
      }
      return db.prepare(sql);
    },
    batch: (...args) => db.batch(...args)
  };
  const get = env.ENTITLEMENTS.get.bind(env.ENTITLEMENTS);
  env.ENTITLEMENTS.get = (...args) => {
    meter.kvReads += 1;
    return get(...args);
  };
  return { env, meter };
}

const probe = (env, now) => call(req("GET", "/v1/health?probe=1"), env, { now });

test("a repeat probe inside the window spends nothing and says how old it is", async () => {
  const { env, meter } = meteredEnv();
  const first = await probe(env, NOW);
  assert.equal(first.status, 200);
  assert.equal(first.body.probeAgeSeconds, 0);
  assert.ok(meter.statements > 0 && meter.kvReads > 0, "the first probe reads both bindings");

  meter.statements = 0;
  meter.kvReads = 0;
  const again = await probe(env, NOW + PROBE_CACHE_SECONDS - 1);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.probe, first.body.probe);
  assert.equal(again.body.probeAgeSeconds, PROBE_CACHE_SECONDS - 1);
  assert.equal(meter.statements, 0, "no D1 statement inside the window");
  assert.equal(meter.kvReads, 0, "no KV read inside the window");

  const plain = await call(req("GET", "/v1/health"), env, { now: NOW + 1 });
  assert.equal(plain.body.probeAgeSeconds, undefined, "the plain route reports no probe and no age");
});

test("a failure inside the window is reported when the window ends, and not a second later", async () => {
  const { env, meter } = meteredEnv();
  assert.equal((await probe(env, NOW)).status, 200);
  meter.refuse = true;
  const stale = await probe(env, NOW + PROBE_CACHE_SECONDS - 1);
  assert.equal(stale.status, 200, "the stated cost: up to the window late");
  const red = await probe(env, NOW + PROBE_CACHE_SECONDS);
  assert.equal(red.status, 503);
  assert.equal(red.body.probe.db, "error");
  assert.equal(red.body.probeAgeSeconds, 0);
});

test("an answer stamped in the future is never reused, and each env keeps its own", async () => {
  const { env, meter } = meteredEnv();
  await probe(env, NOW + 100);
  meter.statements = 0;
  await probe(env, NOW + 99);
  assert.ok(meter.statements > 0, "a clock that went back reads again rather than trusting a future entry");

  const other = meteredEnv();
  other.meter.refuse = true;
  const broken = await probe(other.env, NOW + 99);
  assert.equal(broken.status, 503, "another env's green answer is not this env's");
});
