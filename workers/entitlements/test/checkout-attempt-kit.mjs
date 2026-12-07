/**
 * Harness for the checkout-attempt and billing-authority suites (issue60,
 * issue61): the real router, the real D1 fake and the real Creem signature
 * check, with only Creem's API and the sign-in email faked.
 *
 * The Creem fake records every call that left the worker, so a test can say
 * that a refusal cost Creem nothing, and it can hold the first checkout
 * creation open until the test lets it go. That hold is what makes two
 * requests truly overlap inside the worker: the first is parked inside its
 * provider call while the second runs from start to finish, which is the
 * interleaving issue60 reported (two tabs, two isolates, one account).
 *
 * No `test()` in here: it is a helper, not a suite.
 */

import assert from "node:assert/strict";
import { createHmac, webcrypto } from "node:crypto";

import { handleRequest } from "../src/index.js";
import { resetSchemaMemo } from "../src/db.js";
import { clearGoogleJwksCache } from "../src/google.js";
import { createAccountEnv } from "./fixtures.mjs";

export const BASE = "https://entitlements.test";
export const NOW = 1800000000;
export const DAY = 86400;

/** ISO 8601 for unix seconds, as Creem writes dates. */
export const iso = (seconds) => new Date(seconds * 1000).toISOString();

/** Build a request against the worker. */
export function req(method, path, options) {
  const opts = options || {};
  const headers = {
    ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
    ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {})
  };
  return new Request(`${BASE}${path}`, {
    method,
    headers,
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) })
  });
}

/** Call the worker and return status plus parsed body. */
export async function call(request, env, deps) {
  const response = await handleRequest(request, env, deps);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

/**
 * A fake Creem. `answers` may replace what a path answers: a function
 * `(call) => {status, body} | Error` (an Error is thrown, as fetch throws on a
 * network failure or a timeout). `checkoutStatus` is what
 * GET /v1/checkouts?checkout_id= reports for a checkout id (default
 * "pending"). `hold()` parks the next checkout creation until `release()`.
 * @param {{answers?: Object<string, function>, checkoutStatus?: Object<string, string>}} [options]
 */
export function creemFake(options) {
  const opts = options || {};
  const calls = [];
  const statuses = { ...(opts.checkoutStatus || {}) };
  let lastCode = null;
  let created = 0;
  let parked = null;
  /** The sign-in email's code, read off the email the worker sent. */
  function readCode(init) {
    const match = /\b(\d{6})\b/.exec(JSON.parse(init.body).text || "");
    lastCode = match && match[1];
    return { ok: true, status: 200, json: async () => ({}) };
  }
  /** One call that reached Creem, recorded; a creation is numbered as it arrives, so a parked first call is ch_1. */
  function record(u, init) {
    const method = (init && init.method) || "GET";
    const body = init && init.body ? JSON.parse(init.body) : null;
    const entry = { method, path: u.pathname, query: Object.fromEntries(u.searchParams), body, headers: init && init.headers };
    calls.push(entry);
    entry.creates = method === "POST" && u.pathname === "/v1/checkouts";
    if (entry.creates) {
      created += 1;
      entry.checkoutId = `ch_${created}`;
    }
    return entry;
  }
  const fetchImpl = async (url, init) => {
    const u = new URL(String(url));
    if (!u.hostname.endsWith("creem.io")) {
      return readCode(init);
    }
    const entry = record(u, init);
    if (entry.creates && parked && !parked.entered) {
      parked.entered = true;
      parked.onEnter();
      await parked.gate;
    }
    const custom = opts.answers && opts.answers[`${entry.method} ${entry.path}`];
    const answer = custom ? custom(entry, calls) : defaultAnswer(entry);
    if (answer instanceof Error) {
      throw answer;
    }
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body };
  };
  function defaultAnswer(entry) {
    if (entry.method === "POST" && entry.path === "/v1/checkouts") {
      const id = entry.checkoutId;
      return { status: 200, body: { id, status: "pending", checkout_url: `https://checkout.creem.io/${id}`, request_id: entry.body.request_id } };
    }
    if (entry.method === "GET" && entry.path === "/v1/checkouts") {
      const id = entry.query.checkout_id;
      return { status: 200, body: { id, status: statuses[id] || "pending" } };
    }
    return { status: 200, body: { customer_portal_link: `https://creem.io/my-orders/login/${entry.body && entry.body.customer_id}` } };
  }
  return {
    fetchImpl,
    calls,
    code: () => lastCode,
    setStatus(id, status) {
      statuses[id] = status;
    },
    creates: () => calls.filter((c) => c.method === "POST" && c.path === "/v1/checkouts"),
    lookups: () => calls.filter((c) => c.method === "GET" && c.path === "/v1/checkouts"),
    portals: () => calls.filter((c) => c.path === "/v1/customers/billing"),
    /**
     * Park the next checkout creation. Resolves `entered` once a request is
     * inside its call to Creem; `release()` lets it answer.
     */
    hold() {
      let release;
      let onEnter;
      const entered = new Promise((resolve) => {
        onEnter = resolve;
      });
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      parked = { entered: false, onEnter, gate };
      return { entered, release };
    }
  };
}

/** An account env with Creem's checkout API configured, in dollars and euros. */
export function freshEnv(overrides) {
  resetSchemaMemo();
  clearGoogleJwksCache();
  return createAccountEnv({
    CREEM_API_KEY: "creem_live_unit_key",
    CREEM_PRODUCT_PRO_MONTHLY: "prod_monthly",
    CREEM_PRODUCT_PRO_YEARLY: "prod_yearly",
    CREEM_PRODUCT_PRO_MONTHLY_EUR: "prod_monthly_eur",
    CREEM_PRODUCT_PRO_YEARLY_EUR: "prod_yearly_eur",
    ...(overrides || {})
  });
}

/** Sign in by emailed code; the session token. */
export async function signIn(env, creem, email, now) {
  const started = await call(req("POST", "/v1/auth/email/start", { body: { email } }), env, { now, fetchImpl: creem.fetchImpl });
  assert.equal(started.status, 200);
  const verified = await call(req("POST", "/v1/auth/email/verify", { body: { email, code: creem.code() } }), env, { now: now + 1 });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return verified.body.sessionToken;
}

/** POST /v1/me/checkout as the page does. */
export function openCheckout(env, creem, token, body, now) {
  return call(req("POST", "/v1/me/checkout", { token, body }), env, { now, fetchImpl: creem.fetchImpl });
}

/** POST /v1/me/billing-portal. */
export function portal(env, creem, token, now) {
  return call(req("POST", "/v1/me/billing-portal", { token }), env, { now, fetchImpl: creem.fetchImpl });
}

/** POST /v1/me/link with a body. */
export function link(env, token, body, now) {
  return call(req("POST", "/v1/me/link", { token, body }), env, { now });
}

/** GET /v1/me as another device would. */
export function me(env, token, now) {
  return call(req("GET", "/v1/me", { token }), env, { now });
}

/** Deliver one signed Creem event; the worker's status code. */
export async function deliver(env, id, eventType, object, now) {
  const raw = JSON.stringify({ id, eventType, created_at: now * 1000, object });
  const signature = createHmac("sha256", env.CREEM_WEBHOOK_SECRET).update(raw).digest("hex");
  const response = await handleRequest(new Request(`${BASE}/v1/webhooks/creem`, {
    method: "POST",
    body: raw,
    headers: { "creem-signature": signature }
  }), env, { now });
  return response.status;
}

/**
 * A completed monthly checkout as Creem sends it. `n` keeps each checkout's
 * subscription, order, transaction and customer apart.
 * @param {{checkoutId: string, requestId?: string|null, n?: number, email?: string, customerId?: string, now: number}} input
 */
export function completedCheckout(input) {
  const n = input.n || 1;
  return {
    id: input.checkoutId,
    object: "checkout",
    status: "completed",
    mode: "prod",
    request_id: input.requestId === undefined ? null : input.requestId,
    order: { id: `ord_${n}`, amount: 799, currency: "USD", status: "paid", type: "recurring", transaction: `tran_${n}` },
    product: { id: "prod_monthly", billing_type: "recurring", billing_period: "every-month" },
    customer: { id: input.customerId || `cust_${n}`, email: input.email || "buyer@example.test" },
    subscription: { id: `sub_${n}`, object: "subscription", status: "active", current_period_end_date: iso(input.now + 30 * DAY) },
    metadata: {}
  };
}

/** The account id behind a session, from /v1/me. */
export async function accountId(env, token, now) {
  const answer = await me(env, token, now);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.account.id;
}

/** The licences linked to an account (license_links), newest first. */
export async function linkedLicences(env, token, now) {
  const id = await accountId(env, token, now);
  return (await rows(env, "SELECT license_id FROM license_links WHERE account_id = ?1 ORDER BY created_at DESC", id)).map((r) => r.license_id);
}

/** Every row of a table, for assertions on what was written. */
export async function rows(env, sql, ...binds) {
  const res = await env.DB.prepare(sql).bind(...binds).all();
  return res.results || [];
}

/** POST /v1/auth/logout: this session only. */
export function logout(env, token, now) {
  return call(req("POST", "/v1/auth/logout", { token, body: {} }), env, { now });
}

const CLIENT_ID = "test-client-id.apps.googleusercontent.com";
const b64 = (v) => Buffer.from(v).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const googlePair = await webcrypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
  true,
  ["sign", "verify"]
);
const googleJwk = await webcrypto.subtle.exportKey("jwk", googlePair.publicKey);
const googleKeys = async () => ({
  ok: true,
  status: 200,
  json: async () => ({ keys: [{ kty: "RSA", n: googleJwk.n, e: googleJwk.e, alg: "RS256", use: "sig", kid: "k" }] })
});

/**
 * Sign in with Google, `email_verified: true`, as the fixture's client id;
 * the session token.
 */
export async function googleSignIn(env, sub, email, now) {
  const header = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k" }));
  const payload = b64(JSON.stringify({
    iss: "https://accounts.google.com", aud: CLIENT_ID, sub, email, email_verified: true, iat: now, exp: now + 3600
  }));
  const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", googlePair.privateKey, Buffer.from(`${header}.${payload}`));
  const idToken = `${header}.${payload}.${b64(new Uint8Array(signature))}`;
  const answer = await call(req("POST", "/v1/auth/google", { body: { idToken } }), env, { now, fetchImpl: googleKeys });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return answer.body.sessionToken;
}

/**
 * Run `fn` just before the first statement whose SQL contains `fragment`
 * executes (its run, first or all), once. This is how a test puts another
 * request, a webhook say, exactly between two of the worker's own reads and
 * writes: the interleaving another isolate produces, forced instead of hoped
 * for. `fn` may itself use the database; the hook is spent before it runs.
 * @param {Object} env Env whose `DB` is the fake.
 * @param {string} fragment Part of the statement's SQL.
 * @param {function(): Promise<void>} fn What happens in between.
 * @returns {{fired: function(): boolean}}
 */
export function beforeStatement(env, fragment, fn) {
  const db = env.DB;
  const prepare = db.prepare.bind(db);
  let fired = false;
  db.prepare = (sql) => {
    const statement = prepare(sql);
    if (!String(sql).includes(fragment)) {
      return statement;
    }
    const bind = statement.bind.bind(statement);
    statement.bind = (...values) => {
      const bound = bind(...values);
      for (const method of ["run", "first", "all"]) {
        const original = bound[method].bind(bound);
        bound[method] = async (...args) => {
          if (!fired) {
            fired = true;
            await fn();
          }
          return original(...args);
        };
      }
      return bound;
    };
    return statement;
  };
  return { fired: () => fired };
}

/** A Creem subscription event's object for checkout `n`'s subscription (completedCheckout). */
export function subscriptionObject(input) {
  const n = input.n || 1;
  return {
    id: `sub_${n}`,
    object: "subscription",
    status: input.status,
    mode: "prod",
    product: { id: "prod_monthly", billing_period: "every-month" },
    customer: { id: input.customerId || `cust_${n}` },
    last_transaction_id: `tran_${n}`,
    current_period_start_date: iso(input.periodStart),
    current_period_end_date: iso(input.periodStart + 30 * DAY),
    ...(input.status === "canceled" ? { canceled_at: iso(input.canceledAt || input.periodStart) } : {})
  };
}
