// A body sent without Content-Length (chunked transfer) must be refused once it
// passes the route's cap, without the worker reading the rest of it.
//
// Red-team round, 2026-12-17. Attack: POST a chunked body of tens of megabytes
// to an anonymous route (/v1/events, /v1/reports, /v1/complaints, /v1/claim, a
// webhook). Every reader checked the Content-Length header, then called
// request.arrayBuffer(), which buffers the whole stream before the size is
// compared. A chunked body has no Content-Length, so the header check never
// fired and the worker held the full body in memory (128 MB per isolate on
// Cloudflare, shared by the requests it is serving) before refusing it.
//
// Oracle: (a) correct: the answer is 413 body_too_large and the worker pulled
// at most the cap plus two chunks (one read ahead) from the stream, then cancelled it;
// (b) wrong: the stream is drained to its end (every chunk pulled) before the
// refusal, which is what request.arrayBuffer() does; (c) observable: the
// number of bytes the request's ReadableStream handed out, and whether its
// cancel() was called. A small streamed body on the same route is the
// positive control: it must not be refused as too large, so a reader that
// refused every stream would fail here too.

import assert from "node:assert/strict";
import test from "node:test";

import { handleRequest, readRawBody } from "../src/index.js";
import { readJsonBody, MAX_API_BODY_BYTES } from "../src/api.js";
import { readCappedBytes } from "../src/body.js";
import { MAX_BODY_BYTES } from "../src/limits.js";
import { MAX_EVENTS_BODY_BYTES } from "../src/events.js";
import { MAX_REPORT_BODY_BYTES } from "../src/reports.js";
import { MAX_COMPLAINT_BODY_BYTES } from "../src/complaints.js";
import { MAX_COUNT_BODY_BYTES } from "../src/voice-counts.js";
import { resetSchemaMemo } from "../src/db.js";
import { createAccountEnv, TEST_ORIGIN } from "./fixtures.mjs";

const BASE = "https://worker.example.test";
const CHUNK = 16 * 1024;
const NOW = 1_800_000_000;
/** Complaints are off without a sealing key and a provider; these are test values. */
const COMPLAINT_ENV = {
  COMPLAINTS_KEY: Buffer.alloc(32, 7).toString("base64"),
  LIBRO_PROVIDER_NAME: "Persona Natural de Prueba",
  LIBRO_PROVIDER_RUC: "10456789012",
  LIBRO_PROVIDER_ADDRESS: "Av. Ejemplo 123, Lima"
};

/**
 * A body stream of `total` bytes in CHUNK pieces that records what it handed out.
 * Pull-based, so a reader that stops early really does leave the rest unmade.
 */
function meteredStream(total, fill) {
  const meter = { pulled: 0, cancelled: false, total };
  const byte = (fill || "x").charCodeAt(0);
  const stream = new ReadableStream({
    pull(controller) {
      const left = total - meter.pulled;
      if (left <= 0) {
        controller.close();
        return;
      }
      const size = Math.min(CHUNK, left);
      meter.pulled += size;
      controller.enqueue(new Uint8Array(size).fill(byte));
    },
    cancel() {
      meter.cancelled = true;
    }
  });
  return { stream, meter };
}

/** A stream that hands out exactly these bytes, as two chunks. */
function streamOf(text) {
  const bytes = new TextEncoder().encode(text);
  const half = Math.floor(bytes.length / 2);
  const parts = [bytes.slice(0, half), bytes.slice(half)];
  return new ReadableStream({
    pull(controller) {
      const next = parts.shift();
      if (next) controller.enqueue(next);
      else controller.close();
    }
  });
}

/** POST with a streamed body: no Content-Length, as a chunked upload arrives. */
function streamed(path, body, headers) {
  const request = new Request(`${BASE}${path}`, {
    method: "POST",
    headers: {
      "content-type": "text/plain",
      Origin: TEST_ORIGIN,
      // A browser's agent: an empty one is refused as automated before the body is read.
      "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15",
      ...(headers || {})
    },
    body,
    duplex: "half"
  });
  assert.equal(request.headers.get("content-length"), null, "precondition: a streamed body carries no Content-Length");
  return request;
}

/** Eight times the cap, at least 2 MiB: far enough past it that a drained stream is unmistakable. */
function attackSize(cap) {
  return Math.max(cap * 8, 2 * 1024 * 1024);
}

/**
 * Streams read ahead: the Request wrapper queues one chunk past the one the
 * reader asked for, so the bound is the cap plus two chunks. A drained stream
 * is at least eight times the cap, so the margin cannot hide one.
 */
/**
 * A reader's answer reduced to its verdict. Under a mutant a refusal can come back as an accepted body of
 * megabytes, and node:assert/strict's diff of a large Uint8Array or string takes gigabytes (group 11's gate:
 * BC1 killed the runner, not the assertion). Comparing the verdict and the size keeps the failure readable
 * and the memory bounded.
 */
function verdict(result) {
  const size = result.bytes ? result.bytes.byteLength : typeof result.text === "string" ? result.text.length : undefined;
  return { ok: result.ok, reason: result.reason, ...(size === undefined ? {} : { size }) };
}

function assertStoppedEarly(meter, cap, label) {
  const bound = cap + 2 * CHUNK;
  assert.ok(
    meter.pulled <= bound,
    `${label}: pulled ${meter.pulled} of ${meter.total} bytes for a cap of ${cap}; expected at most cap + two chunks (${bound}). The reader drained the stream before refusing it.`
  );
  assert.equal(meter.cancelled, true, `${label}: the stream was not cancelled after the cap, so the client may keep sending`);
}

test("BS1 readCappedBytes stops at the cap and cancels; under the cap it returns the exact bytes", async () => {
  const { stream, meter } = meteredStream(attackSize(1000));
  const over = await readCappedBytes(streamed("/x", stream), 1000);
  assert.deepEqual(verdict(over), { ok: false, reason: "body_too_large" });
  assertStoppedEarly(meter, 1000, "readCappedBytes");

  // Boundary: exactly the cap is accepted, one byte more is not.
  const exact = await readCappedBytes(streamed("/x", meteredStream(1000).stream), 1000);
  assert.equal(exact.ok, true);
  assert.equal(exact.bytes.byteLength, 1000);
  const oneMore = await readCappedBytes(streamed("/x", meteredStream(1001).stream), 1000);
  assert.deepEqual(verdict(oneMore), { ok: false, reason: "body_too_large" });

  // Multi-byte text split across chunks comes back intact.
  const text = '{"nombre":"Ñandú 🎤"}';
  const small = await readCappedBytes(streamed("/x", streamOf(text)), 1000);
  assert.equal(small.ok, true);
  assert.equal(new TextDecoder().decode(small.bytes), text);

  // A declared length over the cap is still refused before any read.
  const declared = new Request(`${BASE}/x`, { method: "POST", body: "{}", headers: { "content-length": "5000" } });
  assert.deepEqual(verdict(await readCappedBytes(declared, 1000)), { ok: false, reason: "body_too_large" });

  // No body at all is an empty body.
  const empty = await readCappedBytes(new Request(`${BASE}/x`, { method: "POST" }), 1000);
  assert.equal(empty.ok, true);
  assert.equal(empty.bytes.byteLength, 0);
});

test("BS2 a stream that errors midway is bad_request, never a thrown 500", async () => {
  let sent = 0;
  const broken = new ReadableStream({
    pull(controller) {
      if (sent++ === 0) controller.enqueue(new Uint8Array(10));
      else controller.error(new Error("client went away"));
    }
  });
  assert.deepEqual(verdict(await readCappedBytes(streamed("/x", broken), 1000)), { ok: false, reason: "bad_request" });
});

test("BS3 readRawBody (webhooks, /v1/claim) and readJsonBody (account routes) stop a chunked body at their cap", async () => {
  const raw = meteredStream(attackSize(MAX_BODY_BYTES));
  assert.deepEqual(verdict(await readRawBody(streamed("/v1/claim", raw.stream))), { ok: false, reason: "body_too_large" });
  assertStoppedEarly(raw.meter, MAX_BODY_BYTES, "readRawBody");

  const api = meteredStream(attackSize(MAX_API_BODY_BYTES));
  assert.deepEqual(verdict(await readJsonBody(streamed("/v1/me", api.stream))), { ok: false, reason: "body_too_large" });
  assertStoppedEarly(api.meter, MAX_API_BODY_BYTES, "readJsonBody");

  // Positive controls: the same readers take a small streamed body whole.
  const okRaw = await readRawBody(streamed("/v1/claim", streamOf('{"a":1}')));
  assert.deepEqual(okRaw, { ok: true, text: '{"a":1}' });
  const okApi = await readJsonBody(streamed("/v1/me", streamOf('{"a":"é"}')));
  assert.deepEqual(okApi, { ok: true, body: { a: "é" } });
});

/** The anonymous routes, driven through the router as an attacker would reach them. */
const ROUTES = [
  { label: "/v1/events", path: "/v1/events", cap: MAX_EVENTS_BODY_BYTES, small: '{"events":[]}' },
  { label: "/v1/reports", path: "/v1/reports", cap: MAX_REPORT_BODY_BYTES, small: '{"kind":"bug","summary":"el piano no suena"}' },
  { label: "/v1/complaints", path: "/v1/complaints", cap: MAX_COMPLAINT_BODY_BYTES, small: '{"kind":"queja"}' },
  { label: "/v1/voice-type/counts", path: "/v1/voice-type/counts", cap: MAX_COUNT_BODY_BYTES, small: '{"type":"tenor"}' },
  { label: "/v1/claim", path: "/v1/claim", cap: MAX_BODY_BYTES, small: '{"sessionId":"cs_test"}' },
  {
    label: "/v1/webhooks/stripe",
    path: "/v1/webhooks/stripe",
    cap: MAX_BODY_BYTES,
    small: "{}",
    headers: { "Stripe-Signature": "t=1,v1=aa" }
  }
];

for (const route of ROUTES) {
  test(`BS4 ${route.label}: a chunked body past the cap is 413 and the stream is left unread`, async () => {
    resetSchemaMemo();
    const env = createAccountEnv({ SITE_ORIGIN: TEST_ORIGIN, ...COMPLAINT_ENV });
    const { stream, meter } = meteredStream(attackSize(route.cap));
    const response = await handleRequest(streamed(route.path, stream, route.headers), env, { now: NOW });
    const body = await response.json();
    assert.equal(response.status, 413, `${route.label}: expected 413, got ${response.status} ${JSON.stringify(body)}`);
    assert.equal(body.reason, "body_too_large");
    assertStoppedEarly(meter, route.cap, route.label);

    // Positive control: a small streamed body is read and judged on its content, not refused for size.
    resetSchemaMemo();
    const fresh = createAccountEnv({ SITE_ORIGIN: TEST_ORIGIN, ...COMPLAINT_ENV });
    const small = await handleRequest(streamed(route.path, streamOf(route.small), route.headers), fresh, { now: NOW });
    const smallBody = await small.json();
    assert.notEqual(small.status, 413, `${route.label}: a ${route.small.length}-byte body was refused as too large: ${JSON.stringify(smallBody)}`);
    assert.notEqual(smallBody.reason, "body_too_large");
  });
}

/**
 * Lines of `source` that read a request body directly instead of through
 * body.js. Comments are skipped: the webhook docs say "request.text()" to
 * name the exact bytes, and that is not a read.
 */
function directBodyReads(source) {
  const read = /\b(?:request|req)\s*\.\s*(?:arrayBuffer|text|json|formData|blob)\s*\(/;
  return source
    .split("\n")
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter(({ line }) => !line.startsWith("*") && !line.startsWith("//") && !line.startsWith("/*"))
    .filter(({ line }) => read.test(line));
}

test("BS5 no route reads a body around the cap: every request body goes through body.js", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  // Controls for the scanner itself: it must see a planted read and skip a comment that names one.
  assert.equal(directBodyReads("  const buffer = await request.arrayBuffer();").length, 1);
  assert.equal(directBodyReads("  const t = await request . text ();").length, 1);
  assert.equal(directBodyReads(" * The body must be the exact bytes Stripe sent (request.text()), never").length, 0);
  assert.equal(directBodyReads("  const r = await reader.read();").length, 0);

  const dir = new URL("../src/", import.meta.url);
  const offenders = [];
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".js") && f !== "body.js")) {
    for (const hit of directBodyReads(await readFile(new URL(name, dir), "utf8"))) {
      offenders.push(`src/${name}:${hit.n}: ${hit.line}`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `These read a request body without the streaming cap; use readCappedBytes or readCappedJson from src/body.js:\n${offenders.join("\n")}`
  );
});

for (const route of ROUTES) {
  test(`BS6 ${route.label}: a small body that declares a Content-Length over the cap is refused before it is read`, async () => {
    resetSchemaMemo();
    const env = createAccountEnv({ SITE_ORIGIN: TEST_ORIGIN, ...COMPLAINT_ENV });
    const body = new TextEncoder().encode(route.small);
    const lying = new Request(`${BASE}${route.path}`, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        "content-length": String(route.cap + 1),
        Origin: TEST_ORIGIN,
        "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15",
        ...(route.headers || {})
      },
      body
    });
    assert.equal(lying.headers.get("content-length"), String(route.cap + 1), "precondition: the declared length is the one sent");
    const response = await handleRequest(lying, env, { now: NOW });
    const answer = await response.json();
    assert.equal(response.status, 413, `${route.label}: a declared ${route.cap + 1} bytes should be refused unread; got ${response.status} ${JSON.stringify(answer)}`);
    assert.equal(answer.reason, "body_too_large");
  });
}
