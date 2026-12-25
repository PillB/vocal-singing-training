/**
 * The admin safeguards brought over from PyArcana (src/admin-safety.js,
 * src/admin-api.js): who may do admin work, how much of it, what is written
 * down, and what "give Pro" and "take Pro away" do to a grant.
 *
 * Every test here names the wrong behaviour it rules out and carries a
 * control that the same check passes when the behaviour is right, so a test
 * that cannot fail is caught by its own control. qa/mutate.mjs plants each of
 * the wrong behaviours in turn and requires this file to go red.
 */

"use strict";

import assert from "node:assert/strict";
import test from "node:test";
import { webcrypto } from "node:crypto";

import { handleRequest } from "../src/index.js";
import { resetSchemaMemo } from "../src/db.js";
import { clearGoogleJwksCache } from "../src/google.js";
import { ADMIN_RATE_LIMIT, ADMIN_SESSION_SECONDS } from "../src/admin-safety.js";
import { createAccountEnv, markGoogleSession } from "./fixtures.mjs";

const BASE = "https://entitlements.test";
const NOW = 1800000000;
const DAY = 86400;

function req(method, path, options) {
  const opts = options || {};
  return new Request(`${BASE}${path}`, {
    method,
    headers: {
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {})
    },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) })
  });
}

async function call(request, env, deps) {
  const response = await handleRequest(request, env, deps);
  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return { status: response.status, body };
}

function freshEnv(overrides) {
  resetSchemaMemo();
  clearGoogleJwksCache();
  return createAccountEnv(overrides);
}

/** Sign in by emailed code. Nothing marks the session as Google's. */
async function byEmail(env, email, now) {
  let code = null;
  const fetchImpl = async (url, init) => {
    code = (/\b(\d{6})\b/.exec(JSON.parse(init.body).text || "") || [])[1];
    return { ok: true, status: 200 };
  };
  await call(req("POST", "/v1/auth/email/start", { body: { email } }), env, { now, fetchImpl });
  const verified = await call(req("POST", "/v1/auth/email/verify", { body: { email, code } }), env, { now: now + 1 });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  return { token: verified.body.sessionToken, account: verified.body.account };
}

const b64 = (v) => Buffer.from(v).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let signingKey = null;

/** Sign in through the real Google route with a token signed by a test key. */
async function byGoogle(env, email, now, sub) {
  if (!signingKey) {
    signingKey = await webcrypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"]
    );
  }
  const publicJwk = await webcrypto.subtle.exportKey("jwk", signingKey.publicKey);
  const jwks = { keys: [{ kty: "RSA", n: publicJwk.n, e: publicJwk.e, alg: "RS256", use: "sig", kid: "k" }] };
  const header = b64(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k" }));
  const payload = b64(
    JSON.stringify({
      iss: "https://accounts.google.com",
      aud: env.GOOGLE_CLIENT_ID,
      sub: sub || `sub-${email}`,
      email,
      email_verified: true,
      iat: now - 10,
      exp: now + 3600
    })
  );
  const signature = await webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey.privateKey, Buffer.from(`${header}.${payload}`));
  const signed = await call(req("POST", "/v1/auth/google", { body: { idToken: `${header}.${payload}.${b64(new Uint8Array(signature))}` } }), env, {
    now,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => jwks })
  });
  assert.equal(signed.status, 200, JSON.stringify(signed.body));
  return { token: signed.body.sessionToken, account: signed.body.account };
}

/** An admin signed in by emailed code whose session is then marked Google's. */
async function admin(env, now, email) {
  const session = await byEmail(env, email || "admin@example.test", now);
  await markGoogleSession(env, session.token);
  return session;
}

async function auditRows(env, where, ...binds) {
  const res = await env.DB.prepare(`SELECT * FROM admin_audit ${where || ""} ORDER BY created_at, rowid`).bind(...binds).all();
  return res.results;
}

const give = (env, token, body, now) => call(req("POST", "/v1/admin/grants", { token, body }), env, { now });
const lookup = (env, token, body, now) => call(req("POST", "/v1/admin/account", { token, body }), env, { now });

// ------------------------------------------------------------- who may do it

test("an admin signed in with Google works; the same admin by emailed code is asked to sign in with Google", async () => {
  // Wrong behaviour: any session of an address on ADMIN_EMAILS is an admin,
  // so a 90-day token from an emailed code, copied off a shared laptop, hands
  // out Pro for three months.
  const env = freshEnv();
  const google = await byGoogle(env, "admin@example.test", NOW);
  const allowed = await call(req("GET", "/v1/admin/grants", { token: google.token }), env, { now: NOW + 60 });
  assert.equal(allowed.status, 200, `control: the Google session is let in ${JSON.stringify(allowed.body)}`);

  const emailed = await byEmail(env, "admin@example.test", NOW + 100);
  const refused = await call(req("GET", "/v1/admin/grants", { token: emailed.token }), env, { now: NOW + 160 });
  assert.deepEqual([refused.status, refused.body.reason], [401, "reauth_required"]);
  const wrote = await give(env, emailed.token, { email: "friend@example.test", days: 30 }, NOW + 170);
  assert.equal(wrote.status, 401, "nor may it give Pro");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM grants").first()).n, 0, "and no grant was written");

  // Both decisions are in the log, with the route and never a body or query.
  const rows = await auditRows(env, "WHERE action = 'GET /v1/admin/grants'");
  assert.deepEqual(rows.map((r) => r.status), ["allowed", "reauth_required"]);
  assert.ok(rows.every((r) => r.actor_id === google.account.id));
});

test("a Google admin session is good for twelve hours and not a second longer", async () => {
  // Wrong behaviour: the window is counted from the last request, or not at
  // all, so a session left open on a borrowed computer never stops being admin.
  const env = freshEnv();
  const google = await byGoogle(env, "admin@example.test", NOW);
  const just = await call(req("GET", "/v1/admin/gift-codes", { token: google.token }), env, { now: NOW + ADMIN_SESSION_SECONDS - 1 });
  assert.equal(just.status, 200, "control: one second inside the window");
  const over = await call(req("GET", "/v1/admin/gift-codes", { token: google.token }), env, { now: NOW + ADMIN_SESSION_SECONDS });
  assert.deepEqual([over.status, over.body.reason], [401, "reauth_required"]);
  // A member route with the same session still works: only admin work needs the fresh sign-in.
  const me = await call(req("GET", "/v1/me", { token: google.token }), env, { now: NOW + ADMIN_SESSION_SECONDS + 5 });
  assert.equal(me.status, 200);
  // And signing in with Google again opens it again.
  const again = await byGoogle(env, "admin@example.test", NOW + ADMIN_SESSION_SECONDS + 10);
  const back = await call(req("GET", "/v1/admin/gift-codes", { token: again.token }), env, { now: NOW + ADMIN_SESSION_SECONDS + 20 });
  assert.equal(back.status, 200);
});

test("a member signed in with Google is refused, and the refusal is logged without the query string", async () => {
  // Wrong behaviour: the Google check stands in for the admin list, so every
  // Google user is an admin; or the log keeps an email from the URL.
  const env = freshEnv();
  const member = await byGoogle(env, "member@example.test", NOW);
  const res = await call(req("GET", "/v1/admin/audit?target=someone%40example.test", { token: member.token }), env, { now: NOW + 10 });
  assert.deepEqual([res.status, res.body.reason], [403, "forbidden"]);
  const [row] = await auditRows(env);
  assert.deepEqual([row.actor_id, row.action, row.status], [member.account.id, "GET /v1/admin/audit", "forbidden"]);
  assert.equal(JSON.stringify(row).includes("someone"), false, "the query string is never logged");
});

test("admin requests are limited to 120 an hour per account, refusals included, and the 121st is not logged", async () => {
  // Wrong behaviour: no limit, so a stolen session lists every grant and mints
  // codes as fast as it can ask; or a member's refusals are free, so one
  // account can fill the log with "forbidden" rows.
  const [limit, window] = ADMIN_RATE_LIMIT;
  assert.deepEqual([limit, window], [120, 3600], "PyArcana's 120 an hour");
  for (const [email, expected] of [["admin@example.test", 200], ["member@example.test", 403]]) {
    const env = freshEnv();
    const session = email.startsWith("admin") ? await admin(env, NOW) : await byEmail(env, email, NOW);
    for (let i = 0; i < limit; i += 1) {
      const res = await call(req("GET", "/v1/admin/gift-codes", { token: session.token }), env, { now: NOW + 10 + i });
      assert.equal(res.status, expected, `${email} request ${i + 1}`);
    }
    const over = await call(req("GET", "/v1/admin/gift-codes", { token: session.token }), env, { now: NOW + 200 });
    assert.deepEqual([over.status, over.body.reason], [429, "rate_limited"], `${email}: the 121st`);
    assert.equal((await auditRows(env)).length, limit, `${email}: one row per request let through to a decision, none for the 429`);
    const nextHour = await call(req("GET", "/v1/admin/gift-codes", { token: session.token }), env, { now: NOW + window + 20 });
    assert.notEqual(nextHour.status, 429, `${email}: the next hour starts again`);
  }
});

test("if the gate cannot write its log row, the admin route refuses instead of running unlogged", async () => {
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const failing = {
    ...env,
    DB: {
      prepare: (sql) => {
        if (/^\s*INSERT INTO admin_audit/.test(sql)) {
          throw new Error("D1 write refused");
        }
        return env.DB.prepare(sql);
      },
      batch: (list) => env.DB.batch(list),
      exec: (sql) => env.DB.exec(sql)
    }
  };
  // The worker throws, which Cloudflare answers with a 500; either way the
  // grant list is not served.
  const res = await call(req("GET", "/v1/admin/grants", { token: boss.token }), failing, { now: NOW + 10 }).catch((error) => ({
    status: 500,
    body: { thrown: error.message }
  }));
  assert.equal(res.status >= 500, true, `refused, not answered: ${res.status}`);
  assert.equal(res.body && res.body.grants, undefined, "and no list in the answer");
  const control = await call(req("GET", "/v1/admin/grants", { token: boss.token }), env, { now: NOW + 20 });
  assert.equal(control.status, 200, "control: the same request with a working log");
});

// ------------------------------------------------------------ taking Pro back

test("taking Pro back needs a reason, which is logged under the person with any address blanked", async () => {
  // Wrong behaviour: a revoke with no reason, so nobody can later say why a
  // friend lost Pro; or the reason keeps a third person's address for a year;
  // or the row is filed under the grant id, so the person's lookup misses it.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const granted = await give(env, boss.token, { email: "friend@example.test", days: 30 }, NOW + 10);
  const grantId = granted.body.grant.id;

  // "  ab  " is six characters before the trim and two after; "\u{1F600}a" is
  // two characters a person sees and three UTF-16 units. Both are too short.
  for (const reason of [undefined, "", "  ", "no", "  ab  ", "\u{1F600}a"]) {
    const res = await call(req("POST", "/v1/admin/grants/revoke", { token: boss.token, body: { grantId, reason } }), env, { now: NOW + 20 });
    assert.deepEqual([res.status, res.body.reason], [400, "reason_required"], `reason ${JSON.stringify(reason)}`);
  }
  const still = await env.DB.prepare("SELECT revoked_at FROM grants WHERE id = ?1").bind(grantId).first();
  assert.equal(still.revoked_at, null, "a refused revoke leaves the grant live");

  const done = await call(
    req("POST", "/v1/admin/grants/revoke", { token: boss.token, body: { grantId, reason: "  asked by ana@example.com to stop  " } }),
    env,
    { now: NOW + 30 }
  );
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.grant.status, "revoked");

  const looked = await lookup(env, boss.token, { email: "friend@example.test" }, NOW + 40);
  const entry = looked.body.audit.find((e) => e.action === "grant.revoke");
  assert.ok(entry, `the revoke shows in the person's lookup: ${JSON.stringify(looked.body.audit)}`);
  assert.equal(entry.detail, "asked by [email] to stop");
  assert.equal(entry.actor, "admin@example.test");
  const [stored] = await auditRows(env, "WHERE action = 'grant.revoke'");
  assert.equal(stored.ref, grantId);
  assert.equal(stored.target, looked.body.account.id);
  assert.equal(JSON.stringify(await auditRows(env)).includes("ana@"), false, "her address is nowhere in the log");
});

// -------------------------------------------------------- when a gift starts

test("a gift to someone who has never signed in starts at their first sign-in and keeps its length", async () => {
  // Wrong behaviour: the month starts when the admin types it, so a friend who
  // opens the invitation three weeks later gets one week, and one who opens it
  // after a month gets nothing.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const gift = await give(env, boss.token, { email: "late@example.test", days: 30 }, NOW + 10);
  assert.equal(gift.body.pendingActivation, true, "the answer says the clock is waiting");
  const comp = await give(env, boss.token, { email: "late@example.test", days: 3650, kind: "comp" }, NOW + 11);
  const taken = await give(env, boss.token, { email: "late@example.test", days: 30 }, NOW + 12);
  await call(req("POST", "/v1/admin/grants/revoke", { token: boss.token, body: { grantId: taken.body.grant.id, reason: "typed twice" } }), env, { now: NOW + 13 });

  const firstAt = NOW + 40 * DAY;
  const friend = await byGoogle(env, "late@example.test", firstAt);
  const rows = await env.DB.prepare("SELECT id, starts_at, ends_at, revoked_at FROM grants ORDER BY created_at").all();
  const byId = Object.fromEntries(rows.results.map((r) => [r.id, r]));
  assert.deepEqual([byId[gift.body.grant.id].starts_at, byId[gift.body.grant.id].ends_at], [firstAt, firstAt + 30 * DAY]);
  assert.deepEqual([byId[comp.body.grant.id].starts_at, byId[comp.body.grant.id].ends_at], [firstAt, firstAt + 3650 * DAY]);
  assert.deepEqual(
    [byId[taken.body.grant.id].starts_at, byId[taken.body.grant.id].ends_at],
    [NOW + 12, NOW + 12 + 30 * DAY],
    "a revoked grant is left exactly as it was"
  );
  const me = await call(req("GET", "/v1/me", { token: friend.token }), env, { now: firstAt + 20 * DAY });
  assert.equal(me.body.entitlement.pro, true, "Pro, three weeks after a first sign-in that came forty days after the gift");

  // A second sign-in moves nothing.
  await byEmail(env, "late@example.test", firstAt + 5 * DAY);
  const after = await env.DB.prepare("SELECT starts_at FROM grants WHERE id = ?1").bind(gift.body.grant.id).first();
  assert.equal(after.starts_at, firstAt);
  const looked = await lookup(env, (await admin(env, firstAt + 6 * DAY)).token, { email: "late@example.test" }, firstAt + 6 * DAY + 5);
  assert.equal(looked.body.pendingActivation, false);
});

test("before a first sign-in, the answer says how many days they will get: the longest waiting gift, whatever its end date", async () => {
  // Wrong behaviour: the days are read from the end dates, which move at the
  // first sign-in. A 90-day invitation given 80 days ago ends in 10 days on
  // paper, so a new 30-day gift looked like the longer one, and the page told
  // the admin "30 days" for someone who will get 90.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const first = await give(env, boss.token, { email: "slow@example.test", days: 90 }, NOW + 10);
  assert.equal(first.body.pendingDays, 90);
  const later = NOW + 80 * DAY;
  const boss2 = await admin(env, later);
  const second = await give(env, boss2.token, { email: "slow@example.test", days: 30 }, later + 10);
  assert.equal(second.body.pendingActivation, true);
  assert.equal(second.body.pendingDays, 90, "the 90-day gift restarts at the first sign-in, so 90 it is");
  // Control: a longer gift is the new longest.
  const third = await give(env, boss2.token, { email: "slow@example.test", days: 120 }, later + 20);
  assert.equal(third.body.pendingDays, 120);
  // A revoked one no longer counts.
  await call(req("POST", "/v1/admin/grants/revoke", { token: boss2.token, body: { grantId: third.body.grant.id, reason: "too long" } }), env, { now: later + 30 });
  const fourth = await give(env, boss2.token, { email: "slow@example.test", days: 7 }, later + 40);
  assert.equal(fourth.body.pendingDays, 90);
  // Someone who has signed in gets no such count.
  await byEmail(env, "member@example.test", later);
  const member = await give(env, boss2.token, { email: "member@example.test", days: 30 }, later + 50);
  assert.deepEqual([member.body.pendingActivation, member.body.pendingDays], [false, 0]);
});

test("a gift to someone who has already signed in starts now", async () => {
  // Wrong behaviour: every gift is deferred, so a member who is using the app
  // today waits for a "first sign-in" that already happened.
  const env = freshEnv();
  const member = await byEmail(env, "member@example.test", NOW);
  const boss = await admin(env, NOW + 100);
  const gift = await give(env, boss.token, { email: "member@example.test", days: 30 }, NOW + 200);
  assert.equal(gift.body.pendingActivation, false);
  assert.equal(gift.body.grant.startsAt, NOW + 200);
  await byGoogle(env, "member@example.test", NOW + 5 * DAY);
  const row = await env.DB.prepare("SELECT starts_at FROM grants WHERE id = ?1").bind(gift.body.grant.id).first();
  assert.equal(row.starts_at, NOW + 200, "a later sign-in leaves it alone");
  const me = await call(req("GET", "/v1/me", { token: member.token }), env, { now: NOW + 300 });
  assert.equal(me.body.entitlement.pro, true);
});

// ------------------------------------------------------- giving Pro, once

test("the same requestId gives one grant, and a retry is answered with it", async () => {
  // Wrong behaviour: the page retries "give Pro" after a lost answer and the
  // friend ends up with two grants, two months, and two rows to revoke.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const body = { email: "friend@example.test", days: 30, requestId: "click-0001-abcd" };
  const first = await give(env, boss.token, body, NOW + 10);
  const retry = await give(env, boss.token, body, NOW + 11);
  assert.equal(first.body.repeated, false);
  assert.equal(retry.body.repeated, true);
  assert.equal(retry.body.grant.id, first.body.grant.id);
  const other = await give(env, boss.token, { ...body, requestId: "click-0002-abcd" }, NOW + 12);
  assert.notEqual(other.body.grant.id, first.body.grant.id, "control: a new click is a new grant");
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM grants").first()).n, 2);
  assert.equal((await auditRows(env, "WHERE action = 'grant.create'")).length, 2, "one log row per grant made");
});

test("the gift-codes listing tells the admin page it may ask a lost gift again", async () => {
  // js/admin.js asks a lost gift again only when the listing says grantKeys.
  // Wrong behaviour: the flag is missing, and the page never retries; or it
  // is there on a worker that ignores the key (the old one), which the
  // browser test "before the safeguards" covers from the page's side.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const listed = await call(req("GET", "/v1/admin/gift-codes", { token: boss.token }), env, { now: NOW + 5 });
  assert.equal(listed.status, 200);
  assert.equal(listed.body.grantKeys, true);
  const body = { email: "friend@example.test", days: 30, requestId: "click-flag-0001" };
  const first = await give(env, boss.token, body, NOW + 10);
  const retry = await give(env, boss.token, body, NOW + 11);
  assert.equal(retry.body.grant.id, first.body.grant.id, "the promise the flag makes holds");
});

test("two identical requests that race both see one grant", async () => {
  // The read-before-write misses the other request's key, so only the unique
  // index on (admin, requestId) stops the second grant. Planted: an index that
  // is not unique, or a batch that writes the grant apart from its log row.
  const env = freshEnv({ ADMIN_EMAILS: "admin@example.test,boss@example.test" });
  const boss = await admin(env, NOW);
  const body = { email: "friend@example.test", days: 30, requestId: "click-race-0001" };
  const first = await give(env, boss.token, body, NOW + 10);
  let blinded = false;
  const racing = {
    ...env,
    DB: {
      prepare: (sql) => {
        const statement = env.DB.prepare(sql);
        if (!blinded && /FROM admin_audit l JOIN grants g/.test(sql)) {
          blinded = true;
          const blind = { bind: () => blind, first: async () => null };
          return blind;
        }
        return statement;
      },
      batch: (list) => env.DB.batch(list),
      exec: (sql) => env.DB.exec(sql)
    }
  };
  const second = await give(racing, boss.token, body, NOW + 11);
  assert.equal(blinded, true, "control: the second request did not see the first one's key");
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.deepEqual([second.body.grant.id, second.body.repeated], [first.body.grant.id, true]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM grants").first()).n, 1, "one grant");

  // A second admin who happens to send the same key makes their own grant.
  const other = await admin(env, NOW + 20, "boss@example.test");
  const theirs = await give(env, other.token, body, NOW + 30);
  assert.equal(theirs.body.repeated, false);
  assert.notEqual(theirs.body.grant.id, first.body.grant.id);
});

test("a requestId that is present but malformed is refused, so it cannot pass for a missing one", async () => {
  // Wrong behaviour: a key the worker cannot use is quietly dropped, so the
  // retry it was sent to stop makes a second grant. A missing key (an older
  // page) still works.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  for (const requestId of ["abc", "x".repeat(81), "has space 123", 12345678]) {
    const res = await give(env, boss.token, { email: "friend@example.test", days: 30, requestId }, NOW + 10);
    assert.deepEqual([res.status, res.body.reason], [400, "bad_request_id"], `requestId ${JSON.stringify(requestId)}`);
  }
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM grants").first()).n, 0, "no grant from a refused key");
  const none = await give(env, boss.token, { email: "friend@example.test", days: 30 }, NOW + 20);
  assert.equal(none.status, 200, `control: no key at all still gives Pro: ${JSON.stringify(none.body)}`);
  const page = await give(env, boss.token, { email: "friend@example.test", days: 30, requestId: "r-mbx2k9-a1b2c3d4e5" }, NOW + 30);
  assert.equal(page.status, 200, "control: the page's fallback key is accepted");
});

test("a gift starts at a first sign-in by emailed code too", async () => {
  // Wrong behaviour: only the Google route starts waiting gifts, so a friend
  // who signs in by code keeps a gift whose month began when it was typed.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const gift = await give(env, boss.token, { email: "bycode@example.test", days: 30 }, NOW + 10);
  const firstAt = NOW + 40 * DAY;
  await byEmail(env, "bycode@example.test", firstAt);
  const row = await env.DB.prepare("SELECT starts_at, ends_at FROM grants WHERE id = ?1").bind(gift.body.grant.id).first();
  // The code is verified one second after it is asked for (byEmail).
  assert.deepEqual([row.starts_at, row.ends_at], [firstAt + 1, firstAt + 1 + 30 * DAY]);
});

/** The database, with every write of a new session failing (D1 refusing it). */
function sessionsRefused(env) {
  return {
    ...env,
    DB: {
      prepare: (sql) => {
        if (/^\s*INSERT INTO sessions/.test(sql)) {
          const broken = { bind: () => broken, run: async () => { throw new Error("D1 write error"); } };
          return broken;
        }
        return env.DB.prepare(sql);
      },
      batch: (list) => env.DB.batch(list),
      exec: (sql) => env.DB.exec(sql)
    }
  };
}

async function settles(promise) {
  try {
    return { value: await promise };
  } catch (error) {
    return { error };
  }
}

test("a first sign-in that fails to open its session does not start the gift; the next one does", async () => {
  // Wrong behaviour (Codex review of PR 105): the gift moves and the identity
  // is stored, then opening the session fails. The person is not signed in,
  // but their next try finds the identity, moves nothing, and a 2-day gift
  // is already over when they get in five days later.
  for (const route of ["email", "google"]) {
    const env = freshEnv();
    const boss = await admin(env, NOW);
    const email = `${route}-retry@example.test`;
    const gift = await give(env, boss.token, { email, days: 2 }, NOW + 10);
    const triedAt = NOW + DAY;
    let failed;
    if (route === "email") {
      let code = null;
      const fetchImpl = async (url, init) => {
        code = (/\b(\d{6})\b/.exec(JSON.parse(init.body).text || "") || [])[1];
        return { ok: true, status: 200 };
      };
      await call(req("POST", "/v1/auth/email/start", { body: { email } }), env, { now: triedAt, fetchImpl });
      failed = await settles(call(req("POST", "/v1/auth/email/verify", { body: { email, code } }), sessionsRefused(env), { now: triedAt + 1 }));
    } else {
      failed = await settles(byGoogle(sessionsRefused(env), email, triedAt));
    }
    assert.ok(failed.error || (failed.value && failed.value.status >= 500), `${route}: the failed try is not a sign-in`);
    assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.email = ?1").bind(email).first()).n, 0);

    const inAt = triedAt + 5 * DAY;
    const person = route === "email" ? await byEmail(env, email, inAt) : await byGoogle(env, email, inAt);
    const startedAt = route === "email" ? inAt + 1 : inAt;
    const row = await env.DB.prepare("SELECT starts_at, ends_at FROM grants WHERE id = ?1").bind(gift.body.grant.id).first();
    assert.deepEqual([row.starts_at, row.ends_at], [startedAt, startedAt + 2 * DAY], `${route}: the gift starts at the sign-in that worked`);
    const me = await call(req("GET", "/v1/me", { token: person.token }), env, { now: startedAt + DAY });
    assert.equal(me.body.entitlement.pro, true, `${route}: Pro the day after getting in`);
  }
});

// -------------------------------------------------- switching accounts off

test("switching an account off is one batch: if ending the sessions fails, the account stays on", async () => {
  // Wrong behaviour: the stamp and the session ends are written apart, so a
  // failure between them leaves an account marked off whose sessions still
  // work, and the page reports it switched off.
  const env = freshEnv();
  const member = await byEmail(env, "member@example.test", NOW);
  const boss = await admin(env, NOW + 10);
  let faulted = false;
  const failing = {
    ...env,
    DB: {
      prepare: (sql) => {
        if (/^UPDATE sessions SET revoked_at = \?2 WHERE account_id = \?1/.test(sql)) {
          const broken = { bind: () => broken, run: async () => { faulted = true; throw new Error("D1 fault"); } };
          return broken;
        }
        return env.DB.prepare(sql);
      },
      batch: (list) => env.DB.batch(list),
      exec: (sql) => env.DB.exec(sql)
    }
  };
  let status = 0;
  try {
    status = (await call(req("POST", "/v1/admin/accounts/disable", { token: boss.token, body: { email: "member@example.test", reason: "shared their login" } }), failing, { now: NOW + 20 })).status;
  } catch {
    status = 500;
  }
  assert.equal(faulted, true, "control: the session statement ran and failed");
  assert.notEqual(status, 200, "a half-done switch is not reported as done");
  const account = await env.DB.prepare("SELECT disabled_at FROM accounts WHERE email = ?1").bind("member@example.test").first();
  assert.equal(account.disabled_at, null, "the stamp rolled back with the failed session update");
  assert.equal((await call(req("GET", "/v1/me", { token: member.token }), env, { now: NOW + 30 })).status, 200);
});

test("switching an account off ends its sessions; an admin cannot switch off their own; switching on lets them back", async () => {
  // Wrong behaviour: "disable" stamps the account but leaves its sessions, so
  // the person keeps using the app until the token runs out; or an admin locks
  // themselves out with nobody left to undo it.
  const env = freshEnv();
  const member = await byEmail(env, "member@example.test", NOW);
  const boss = await admin(env, NOW + 10);
  const disable = (body, at) => call(req("POST", "/v1/admin/accounts/disable", { token: boss.token, body }), env, { now: at });

  assert.deepEqual((await disable({ email: "member@example.test" }, NOW + 20)).body.reason, "reason_required");
  assert.equal((await call(req("GET", "/v1/me", { token: member.token }), env, { now: NOW + 25 })).status, 200, "control: still in");

  const self = await disable({ email: "admin@example.test", reason: "testing the button" }, NOW + 30);
  assert.deepEqual([self.status, self.body.reason], [400, "cannot_disable_self"]);

  const off = await disable({ email: "member@example.test", reason: "shared their login" }, NOW + 40);
  assert.deepEqual([off.status, off.body.changed], [200, true]);
  const shut = await call(req("GET", "/v1/me", { token: member.token }), env, { now: NOW + 50 });
  assert.equal(shut.status, 401, "the open session is gone");
  const twice = await disable({ email: "member@example.test", reason: "shared their login" }, NOW + 60);
  assert.equal(twice.body.changed, false);

  const on = await call(
    req("POST", "/v1/admin/accounts/enable", { token: boss.token, body: { email: "member@example.test", reason: "talked it through" } }),
    env,
    { now: NOW + 70 }
  );
  assert.deepEqual([on.status, on.body.changed], [200, true]);
  assert.equal((await call(req("GET", "/v1/me", { token: member.token }), env, { now: NOW + 80 })).status, 401, "old sessions stay ended");
  const fresh = await byEmail(env, "member@example.test", NOW + 90);
  assert.equal((await call(req("GET", "/v1/me", { token: fresh.token }), env, { now: NOW + 95 })).status, 200, "a new sign-in works");

  const log = (await auditRows(env, "WHERE action LIKE 'account.%'")).map((r) => [r.action, r.status, r.detail]);
  assert.deepEqual(log, [
    ["account.disable", "ok", "shared their login"],
    ["account.disable", "already_disabled", "shared their login"],
    ["account.enable", "ok", "talked it through"]
  ]);
});

// ------------------------------------------------------------------ lookup

test("the lookup is a POST with the address in the body; a GET with it in the URL is refused", async () => {
  // Wrong behaviour: the address rides in the URL, where Cloudflare's request
  // logs and the browser history keep it.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  await give(env, boss.token, { email: "friend@example.test", days: 30 }, NOW + 10);
  const asGet = await call(req("GET", "/v1/admin/account?email=friend%40example.test", { token: boss.token }), env, { now: NOW + 20 });
  assert.equal(asGet.status, 405);
  const byAddress = await lookup(env, boss.token, { email: "Friend@Example.test" }, NOW + 30);
  assert.equal(byAddress.status, 200);
  const byId = await lookup(env, boss.token, { accountId: byAddress.body.account.id }, NOW + 40);
  assert.equal(byId.body.account.email, "friend@example.test");
  assert.equal(byId.body.pendingActivation, true);
  assert.equal(byId.body.account.disabled, false);
  assert.deepEqual(byId.body.audit.map((e) => e.action), ["grant.create"]);
});

test("actions in the same second are listed in the order they happened, the last one first", async () => {
  // Wrong behaviour: rows of one second are ordered by their random ids, so a revoke made in the same second as the
  // gift it takes back can be listed under it, and the person's lookup reads as if Pro were given after it was
  // taken (tests/admin.spec.js, browser (3) on PR #158). Twelve gifts in one second leave one order in 12! to chance.
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const emails = Array.from({ length: 12 }, (_, i) => `same-second-${i}@example.test`);
  for (const email of emails) assert.equal((await give(env, boss.token, { email, days: 30 }, NOW + 10)).status, 200, email);
  const all = await call(req("GET", "/v1/admin/audit?limit=200", { token: boss.token }), env, { now: NOW + 20 });
  const ids = new Map();
  for (const email of emails) ids.set((await lookup(env, boss.token, { email }, NOW + 30)).body.account.id, email);
  const listed = all.body.entries.filter((e) => e.action === "grant.create").map((e) => ids.get(e.target));
  assert.deepEqual(listed, [...emails].reverse(), "the last gift first, then each one before it");
  // Control: different seconds still sort by time first, whatever order they were written in.
  const env2 = freshEnv();
  const boss2 = await admin(env2, NOW);
  await give(env2, boss2.token, { email: "later@example.test", days: 30 }, NOW + 50);
  await give(env2, boss2.token, { email: "earlier@example.test", days: 30 }, NOW + 40);
  const two = await call(req("GET", "/v1/admin/audit?limit=200", { token: boss2.token }), env2, { now: NOW + 60 });
  assert.deepEqual(two.body.entries.filter((e) => e.action === "grant.create").map((e) => e.at), [NOW + 50, NOW + 40]);
});

test("the audit list is newest first, can be narrowed to one person, and is for admins only", async () => {
  const env = freshEnv();
  const boss = await admin(env, NOW);
  const a = await give(env, boss.token, { email: "a@example.test", days: 30 }, NOW + 10);
  await give(env, boss.token, { email: "b@example.test", days: 30 }, NOW + 20);
  const all = await call(req("GET", "/v1/admin/audit?limit=200", { token: boss.token }), env, { now: NOW + 30 });
  assert.equal(all.status, 200);
  const times = all.body.entries.map((e) => e.at);
  assert.deepEqual(times, [...times].sort((x, y) => y - x), "newest first");
  const one = await call(req("GET", `/v1/admin/audit?target=${a.body.account.id}`, { token: boss.token }), env, { now: NOW + 40 });
  assert.deepEqual(one.body.entries.map((e) => [e.action, e.target]), [["grant.create", a.body.account.id]]);
  const member = await byEmail(env, "member@example.test", NOW + 50);
  const refused = await call(req("GET", "/v1/admin/audit", { token: member.token }), env, { now: NOW + 60 });
  assert.equal(refused.status, 403);
});
