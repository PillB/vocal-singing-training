/**
 * Account, entitlement and progress routes.
 *
 * The webhook and license routes in `index.js` are unchanged and still work
 * with no account at all — somebody can pay, come back with a checkout id and
 * be Pro in that browser, exactly as before. Everything here is the layer above
 * that: an identity to hang a subscription on, progress that survives a new
 * phone, and the grants an operator hands out by hand.
 *
 * Every route answers with a `reason` code rather than a sentence, so the site
 * can translate it. Nothing here logs an email address, a code or a token.
 */

"use strict";

import {
  LOGIN_CODE_TTL_SECONDS,
  adminEmails,
  checkLoginCode,
  createSession,
  ensureAccount,
  getAccountByEmail,
  getAccountById,
  getAccountByIdentity,
  identitySubjects,
  isAdmin,
  isDisabled,
  issueLoginCode,
  recordIdentity,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  startSessionWithCode,
  toPublicAccount
} from "./accounts.js";
import { callerIp, ensureSchema, hitRateLimit, normalizeEmail, nowSec, peekRateLimit, releaseRateLimits, reserveRateLimits, sweepExpired } from "./db.js";
import { emailConfigured, sendLoginCode } from "./email.js";
import {
  MAX_GRANT_DAYS,
  TRIAL_ARMS,
  countGrants,
  createGiftCode,
  prepareGrant,
  linkLicense,
  listAllGrants,
  redeemGiftCode,
  resolveEntitlement,
  revokeGiftCode,
  revokeGrant,
  safePlan,
  startTrial,
  toPublicGrant,
  trialArmFromSource,
  trialExperimentOn,
  trialPlanFor,
  trialSeconds
} from "./grants.js";
import { googleConfigured, verifyGoogleIdToken } from "./google.js";
import {
  ADMIN_RATE_LIMIT,
  adminGate,
  audit,
  auditStatement,
  grantForRequest,
  hasSignedIn,
  longestPendingDays,
  onSignIn,
  undoFirstSignInIfItFails,
  readReason,
  readRequestId,
  recordSessionMethod
} from "./admin-safety.js";
import {
  handleAdminAudit,
  handleAdminDisableAccount,
  handleAdminEnableAccount,
  handleAdminLookupAccount
} from "./admin-api.js";
import { buildTokenPayload, isLicenseIdShape, signPayload } from "./license.js";
import { claimAsPayer, payerEmailHmac, payerProofFor } from "./payers.js";
import { CLAIMABLE_PROVIDERS, MP_CLAIM_DEPLOYMENT_LIMIT, MP_CLAIM_IP_LIMIT } from "./limits.js";
import { addressBlockKey, ipKeyConfigured } from "./events.js";
import { deleteProgress, getProgress, listProgress, putProgress } from "./progress.js";
import { eraseAccount, erasureRefusal } from "./erasure.js";
import { getEntitlement, getLicenseIdForClaim } from "./store.js";
import { ledgerReader } from "./ledger.js";

/** Largest JSON body any account route accepts (progress documents dominate). */
export const MAX_API_BODY_BYTES = 1048576;

/** Rate limits: `[limit, windowSeconds]` per bucket. */
export const RATE_LIMITS = {
  loginStartPerIp: [10, 3600],
  loginStartPerEmail: [5, 3600],
  loginVerifyPerIp: [30, 3600],
  googlePerIp: [30, 3600],
  redeemPerAccount: [20, 3600],
  progressPerAccount: [600, 3600]
};

/**
 * Read and parse a JSON body with a size cap.
 * @param {Request} request Incoming request.
 * @returns {Promise<{ok: boolean, reason?: string, body?: Object}>} Parsed body.
 */
export async function readJsonBody(request) {
  const declared = Number.parseInt(request.headers.get("content-length") || "", 10);
  if (Number.isFinite(declared) && declared > MAX_API_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }
  let buffer;
  try {
    buffer = await request.arrayBuffer();
  } catch {
    return { ok: false, reason: "bad_request" };
  }
  if (buffer.byteLength > MAX_API_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }
  if (!buffer.byteLength) {
    return { ok: true, body: {} };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(buffer));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, reason: "bad_request" };
    }
    return { ok: true, body: parsed };
  } catch {
    return { ok: false, reason: "bad_request" };
  }
}

/**
 * Pull the bearer token out of the Authorization header.
 * @param {Request} request Incoming request.
 * @returns {string} Token, or "".
 */
export function bearerToken(request) {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

/**
 * Resolve the caller's session, or explain why there is none.
 * @param {Object} env Worker env bindings.
 * @param {Request} request Incoming request.
 * @param {number} [now] Injected clock.
 * @returns {Promise<{ok: boolean, reason?: string, account?: Object, session?: Object}>} Result.
 */
export async function requireSession(env, request, now) {
  const token = bearerToken(request);
  if (!token) {
    return { ok: false, reason: "no_session" };
  }
  return resolveSession(env.DB, token, now);
}

/**
 * Client-safe view of an account, with `role` read from the current
 * `ADMIN_EMAILS` rather than from the row.
 *
 * The row's role is written once, at the account's first sign-in, but the
 * admin routes check `isAdmin` against today's list. Reporting the stored role
 * would show the gifting tools to someone removed from the list (every action
 * then fails with `forbidden`) and hide them from someone added after they
 * first signed in (who could use every route but never sees a button).
 *
 * @param {Object} account Account row.
 * @param {Object} env Worker env bindings.
 * @returns {Object} Public account.
 */
export function publicAccountFor(account, env) {
  return { ...toPublicAccount(account), role: isAdmin(account, env) ? "admin" : "member" };
}

/**
 * Turn a resolved entitlement into a signed license token the browser can
 * verify with the key it already has.
 *
 * `sub` is the linked license id when the access came from a subscription, so
 * the token is indistinguishable from one issued by `/v1/claim`. For a grant it
 * is the grant id instead, which never collides: license ids are 43-character
 * base64url and grant ids start with `grant_`.
 *
 * @param {Object} resolution Output of `resolveEntitlement`.
 * @param {Object} account Account row.
 * @param {Object} env Worker env bindings.
 * @param {number} now Unix seconds.
 * @returns {Promise<{token: string, payload: Object}|null>} Token, or null when not entitled.
 */
export async function licenseTokenForResolution(resolution, account, env, now) {
  if (!resolution || !resolution.pro) {
    return null;
  }
  const subject = resolution.licenseId || resolution.grantId;
  if (!subject) {
    return null;
  }
  // `resolveEntitlement` reports the access that lasts longest, and a grant row
  // carries no provider, so gifting two months to a monthly subscriber makes
  // the grant win and leaves `resolution.provider` null. The person is still
  // being charged on their own rail every month, though, and the `provider`
  // claim answers "who is charging you", not "what granted this token": the
  // browser's only reader of it is the pricing panel, which uses it to tell
  // them where to go to cancel. So when a grant wins, the rail from the paid
  // record underneath it is still the honest answer.
  const chargingRail = (resolution.paid || []).reduce(
    (found, record) => found || (record && record.provider) || null,
    null
  );
  const record = {
    licenseId: subject,
    plan: safePlan(resolution.plan),
    // Grants are unconditionally active while they run; a paid record keeps
    // whatever the provider last said, so "canceled but paid through March"
    // still reads as canceled in the token.
    status: resolution.status === "free" ? "active" : resolution.status,
    provider: resolution.provider || chargingRail || resolution.source || "grant",
    periodEnd: resolution.periodEnd
  };
  // Build the payload, add the two account claims, then sign once — so the
  // signature covers exactly the bytes we hand out. `accountId` and `source`
  // are additive: a client that predates them simply ignores them.
  const payload = buildTokenPayload(record, env, now);
  payload.accountId = account.id;
  payload.source = resolution.source || null;
  const token = await signPayload(payload, env);
  return { token, payload };
}

/**
 * The account-shaped answer every authenticated route returns, so the browser
 * only ever has to understand one payload.
 * @param {Object} env Worker env bindings.
 * @param {Object} account Account row.
 * @param {number} now Unix seconds.
 * @returns {Promise<Object>} `{account, entitlement, token, grants}`.
 */
export async function buildMePayload(env, account, now) {
  const resolution = await resolveEntitlement(env.DB, ledgerReader(env), account.id, now);
  const minted = await licenseTokenForResolution(resolution, account, env, now).catch(() => null);
  const trial = await trialViewFor(env, account, resolution);
  return {
    ok: true,
    account: publicAccountFor(account, env),
    entitlement: {
      pro: resolution.pro,
      plan: resolution.plan,
      status: resolution.status,
      source: resolution.source,
      periodEnd: resolution.periodEnd,
      provider: resolution.provider
    },
    grants: resolution.grants,
    paid: resolution.paid,
    billingRails: resolution.billingRails || [],
    trialDays: trial.days,
    trialArm: trial.arm,
    licenseId: minted ? minted.payload.sub : null,
    token: minted ? minted.token : null
  };
}

/**
 * The two trial facts a signed-in page needs: how long this account's trial is,
 * and which arm of the trial-length test it belongs to.
 *
 * `days` is what the offer should say. Before the trial it is what the account
 * would be given; afterwards it is the length of the trial it actually got, so
 * the number on the screen is never a number that was never true.
 *
 * `arm` is null unless there is an arm. An account that trialled before the
 * test was switched on has a trial row with no arm on it, and reporting the arm
 * a hash would give it now would put a seven-day trial in the fourteen-day
 * column. Before the trial starts the would-be arm is reported, because the
 * offer itself names the length and is therefore already the treatment: the
 * page records its exposure when it shows that offer, not when the trial
 * begins, so that the people who saw a longer offer and did not take it stay in
 * the arm they were offered.
 *
 * @param {Object} env Worker env bindings.
 * @param {Object} account Account row.
 * @param {Object} resolution Result of `resolveEntitlement`.
 * @returns {Promise<{days: number, arm: string|null}>} What the page may say.
 */
async function trialViewFor(env, account, resolution) {
  const plan = await trialPlanFor(env, account.id);
  const row = ((resolution && resolution.grants) || []).find((g) => g && g.kind === "trial") || null;
  if (!row) {
    return { days: plan.days, arm: plan.arm };
  }
  const length = Math.round((Number(row.endsAt) - Number(row.startsAt)) / 86400);
  return {
    days: Number.isFinite(length) && length > 0 ? length : plan.days,
    arm: trialArmFromSource(row.source)
  };
}

/**
 * Which sign-in methods this deployment can actually offer.
 *
 * `trialDays` rides along because the pricing panel has to name the length of
 * the free trial before anybody signs in, and this is the only public route
 * that answers before a session exists.
 *
 * @param {Object} env Worker env bindings.
 * @returns {{email: boolean, google: boolean, googleClientId: string|null,
 *            trialDays: number}} Availability.
 */
export function authMethods(env) {
  const ids = String((env && env.GOOGLE_CLIENT_ID) || "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    email: emailConfigured(env),
    google: googleConfigured(env),
    googleClientId: ids[0] || null,
    trialDays: publicTrialDays(env)
  };
}

/**
 * The trial length to name before anybody has signed in.
 *
 * With the length test off this is `TRIAL_DAYS`, which is what every account
 * gets. With it on, `TRIAL_DAYS` is ignored and the length follows the
 * account — which does not exist yet on this route — so the SHORTEST arm is
 * named and `/v1/me` corrects it upward once there is an account to key on.
 *
 * This used to report `TRIAL_DAYS` either way, which with the test running is
 * a number no arm gives (QA round 7). Naming the longest arm instead would
 * promise fourteen days to somebody who is then given seven, and a promise
 * broken at sign-up is worse than a pleasant surprise.
 * @param {Object} env Worker env bindings.
 * @returns {number} Days.
 */
function publicTrialDays(env) {
  const configured = Math.round(trialSeconds(env) / 86400);
  if (!trialExperimentOn(env)) {
    return configured;
  }
  return Math.min(...TRIAL_ARMS.map((arm) => arm.days));
}

/**
 * POST /v1/auth/email/start — email a sign-in code.
 *
 * Always answers 200 with the same shape whether or not the address has an
 * account, so this route cannot be used to find out who is registered.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables `{json, cors, now, fetchImpl}`.
 * @returns {Promise<Response>} Response.
 */
export async function handleEmailStart(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  if (!emailConfigured(env)) {
    return json({ ok: false, reason: "email_not_configured" }, 503, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, parsed.reason === "body_too_large" ? 413 : 400, cors);
  }
  const email = normalizeEmail(parsed.body.email);
  if (!email) {
    return json({ ok: false, reason: "bad_email" }, 400, cors);
  }

  const ip = callerIp(request);
  const byIp = await hitRateLimit(env.DB, `login:ip:${ip}`, ...RATE_LIMITS.loginStartPerIp, at);
  if (!byIp.ok) {
    return json({ ok: false, reason: "rate_limited", retryAfter: byIp.retryAfter }, 429, cors);
  }
  const byEmail = await hitRateLimit(env.DB, `login:email:${email}`, ...RATE_LIMITS.loginStartPerEmail, at);
  if (!byEmail.ok) {
    // Same 200 as the happy path: telling the caller this address is being
    // hammered would confirm the address exists.
    return json({ ok: true, sent: true, expiresInSeconds: LOGIN_CODE_TTL_SECONDS }, 200, cors);
  }

  const { code } = await issueLoginCode(env.DB, email, at);
  const sent = await sendLoginCode(env, email, code, Math.floor(LOGIN_CODE_TTL_SECONDS / 60), {
    fetchImpl: deps.fetchImpl
  });
  if (!sent.ok) {
    return json({ ok: false, reason: sent.reason }, 502, cors);
  }
  return json({ ok: true, sent: true, expiresInSeconds: LOGIN_CODE_TTL_SECONDS }, 200, cors);
}

/**
 * POST /v1/auth/email/verify — exchange a code for a session.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleEmailVerify(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, parsed.reason === "body_too_large" ? 413 : 400, cors);
  }
  const email = normalizeEmail(parsed.body.email);
  if (!email) {
    return json({ ok: false, reason: "bad_email" }, 400, cors);
  }
  const ip = callerIp(request);
  const limited = await hitRateLimit(env.DB, `verify:ip:${ip}`, ...RATE_LIMITS.loginVerifyPerIp, at);
  if (!limited.ok) {
    return json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, cors);
  }

  const checked = await checkLoginCode(env.DB, email, parsed.body.code, at);
  if (!checked.ok) {
    return json({ ok: false, reason: checked.reason }, 401, cors);
  }

  // Everything that can fail and is safe to repeat comes before the code is
  // spent: the account and identity writes are idempotent and the payload is
  // reads. The code is spent in the same transaction that opens the session,
  // so a failure anywhere leaves the person a code that still works.
  const { account } = await ensureAccount(
    env.DB,
    email,
    { locale: parsed.body.locale, adminEmails: adminEmails(env) },
    at
  );
  if (isDisabled(account)) {
    // Before the code is spent and before any session or licence exists: a
    // switched-off account gets nothing to hold on to (red team AUTHN-2).
    return json({ ok: false, reason: "disabled" }, 403, cors);
  }
  // Gifts handed to an address before anyone signed in start counting now.
  const signIn = await onSignIn(env.DB, account.id, at);
  await recordIdentity(env.DB, account.id, "email", email, at);
  const identity = { accountId: account.id, provider: "email", subject: email, at };
  const { payload, session } = await undoFirstSignInIfItFails(env.DB, signIn, identity, async () => {
    const built = await buildMePayload(env, account, at);
    const opened = await startSessionWithCode(env.DB, checked.codeId, account.id, at);
    return { payload: built, session: opened };
  });
  if (!session) {
    // Another request signed in with this code first: single use.
    return json({ ok: false, reason: "no_code" }, 401, cors);
  }
  return json({ ...payload, sessionToken: session.token, expiresAt: session.expiresAt }, 200, cors);
}

/**
 * The account a verified Google identity signs in to (red team AUTHN-1).
 *
 * Google's `sub` is the stable id of a Google account; its email can change
 * (and, for an address that is not Gmail or a Workspace domain, a second
 * Google account can hold the same verified address). So the account this
 * `sub` already opened wins, whatever the token's email says now: a renamed
 * Google account keeps its practice and its Pro. Only a `sub` seen for the
 * first time is matched by email, and it may not join an account that
 * already belongs to a different Google account. An account with no Google
 * identity yet (made by an emailed code, or by an admin's gift before the
 * person ever signed in) is joined by email, as before.
 *
 * Switched-off accounts are refused here, before any session or licence is
 * issued (red team AUTHN-2); before this they were refused only on the next
 * request, after a session and a signed licence had been handed out.
 * @param {Object} env Worker env bindings.
 * @param {{subject: string, email: string, name: ?string, locale: ?string}} identity Verified identity.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: true, account: Object}|{ok: false, status: number, reason: string}>} Result.
 */
async function googleAccount(env, identity, at) {
  let account = await getAccountByIdentity(env.DB, "google", identity.subject);
  if (!account) {
    ({ account } = await ensureAccount(
      env.DB,
      identity.email,
      { displayName: identity.name, locale: identity.locale, adminEmails: adminEmails(env) },
      at
    ));
    const known = await identitySubjects(env.DB, account.id, "google");
    if (known.length && !known.includes(identity.subject)) {
      return { ok: false, status: 409, reason: "identity_conflict" };
    }
  }
  if (isDisabled(account)) {
    return { ok: false, status: 403, reason: "disabled" };
  }
  const signIn = await onSignIn(env.DB, account.id, at);
  await recordIdentity(env.DB, account.id, "google", identity.subject, at);
  return { ok: true, account, signIn };
}

/**
 * POST /v1/auth/google — exchange a Google ID token for a session.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleGoogleSignIn(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  if (!googleConfigured(env)) {
    return json({ ok: false, reason: "google_not_configured" }, 503, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, parsed.reason === "body_too_large" ? 413 : 400, cors);
  }
  const ip = callerIp(request);
  const limited = await hitRateLimit(env.DB, `google:ip:${ip}`, ...RATE_LIMITS.googlePerIp, at);
  if (!limited.ok) {
    return json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, cors);
  }

  const verified = await verifyGoogleIdToken(parsed.body.idToken, env, {
    fetchImpl: deps.fetchImpl,
    now: at
  });
  if (!verified.ok) {
    return json({ ok: false, reason: verified.reason }, 401, cors);
  }
  const resolved = await googleAccount(env, verified.identity, at);
  if (!resolved.ok) {
    return json({ ok: false, reason: resolved.reason }, resolved.status, cors);
  }
  const { account, signIn } = resolved;
  const identity = { accountId: account.id, provider: "google", subject: verified.identity.subject, at };
  const { session, payload } = await undoFirstSignInIfItFails(env.DB, signIn, identity, async () => {
    const opened = await createSession(env.DB, account.id, at);
    // Only a fresh Google session can do admin work (admin-safety.js).
    await recordSessionMethod(env.DB, opened.sessionId, "google", at);
    return { session: opened, payload: await buildMePayload(env, account, at) };
  });
  return json({ ...payload, sessionToken: session.token, expiresAt: session.expiresAt }, 200, cors);
}

/**
 * POST /v1/auth/logout — end this session, or every session.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleLogout(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    // Already signed out is a success, not an error.
    return json({ ok: true }, 200, cors);
  }
  const parsed = await readJsonBody(request);
  const everywhere = parsed.ok && parsed.body.everywhere === true;
  if (everywhere) {
    await revokeAllSessions(env.DB, auth.account.id, at);
  } else {
    await revokeSession(env.DB, auth.session.id, at);
  }
  return json({ ok: true, everywhere }, 200, cors);
}

/**
 * GET/POST /v1/me — the account, what it is entitled to, and a fresh token.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleMe(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  return json(await buildMePayload(env, auth.account, at), 200, cors);
}

/**
 * Find the license a claim or link id names, holding a walk over Mercado Pago
 * payment numbers to MP_CLAIM_IP_LIMIT and MP_CLAIM_DEPLOYMENT_LIMIT.
 *
 * What is counted is distinct numbers looked up an hour: per block of
 * addresses, the numbers that name no payment, and per deployment, every
 * number. The rule:
 * - a number this block has not looked up this hour is looked up only after
 *   one statement has recorded it for the block and taken a try from each
 *   budget, all or none (takeTries), so no more new numbers are looked up
 *   than the budgets allow however many requests arrive at once, a request
 *   refused writes nothing, and a spent budget refuses whatever the number
 *   names, or a 429 would only mean "miss";
 * - a number the block has recorded this hour is looked up again for free,
 *   so a buyer polling their own number, before its webhook lands or while
 *   a cash voucher is unpaid, spends one try at most, and of the payer's link
 *   and claim sent together one pays and the other finds the record, at any
 *   latency;
 * - a hit gives the block's try back (giveBlockTryBack) and keeps the
 *   deployment's, so payers behind one shared address are not held back by
 *   each other, and every row the throttle writes belongs to one of
 *   MP_CLAIM_DEPLOYMENT_LIMIT's tries: at most eight as D1 bills them.
 * Writes refused before the lookup fail the request (500): the throttle never
 * steps aside. Six reviews of this throttle, 18 November 2026, each found a
 * way past an earlier version: counting requests (the payer's own polls
 * locked them out); checking, then spending after a miss (a burst looked up
 * every number); writing the record and the tries as separate statements (a
 * copy refused by the budgets left its twin a free lookup, and a request
 * stopped between them left its number free); waiting a fixed 200 ms for the
 * payer's twin (too short at the D1 latency a payer in Peru sees); giving
 * every try back on a hit while taking budgets one statement at a time
 * (copies of a paid number, and losers at the ceiling, wrote rows no budget
 * capped); and reading the link's clock before its body (held bodies picked
 * their hour).
 *
 * Any other id is looked up untouched: Stripe's and Creem's are random, and a
 * Mercado Pago subscription is claimed by its 32-hex preapproval id. Buckets
 * are keyed daily pseudonyms, never an address or a number (VG-87). Without
 * D1 (the KV-only mode) or a key to pseudonymise under there is nothing to
 * count with, and nothing is held back: the shipped worker has both, and a
 * deployment without the signing key cannot hand out a token.
 * @param {Object} env Worker env bindings.
 * @param {Request} request Incoming request.
 * @param {string} provider Provider the caller named.
 * @param {string} sessionId The id the caller is claiming by.
 * @param {number} at Unix seconds.
 * @returns {Promise<{licenseId: string|null, refused?: {retryAfter: number}}>}
 *   The license, null for none yet, or the budget that refused.
 */
export async function lookUpClaimId(env, request, provider, sessionId, at) {
  const number = await paymentNumber(env, request, provider, sessionId, at);
  const tries = number ? await takeTries(env.DB, number, at) : { held: [] };
  if (tries.refused) {
    return { licenseId: null, refused: tries.refused };
  }
  const licenseId = await getLicenseIdForClaim(ledgerReader(env), provider, sessionId);
  if (licenseId && tries.held.length) {
    await giveBlockTryBack(env.DB, number, tries.held);
  }
  return { licenseId };
}

/**
 * Record the number for the caller's block and take a try from each budget,
 * in one statement, all or none; or take nothing for a number the block has
 * already recorded this hour (the record is read first, so such a poll costs
 * one read). The record is read again after a budget refuses: the request
 * that took the block's last try may be this one's twin (the return page
 * sends a link and a claim together), and its record is written in the same
 * statement as that try, so whoever sees the try gone sees the record.
 * @param {Object} db D1 binding.
 * @param {{record: Array, block: Array, ceiling: Array}} number The number's buckets.
 * @param {number} at Unix seconds.
 * @returns {Promise<{held: Array<[string, number]>, refused?: Object}>}
 *   The rows taken, none for a recorded number, or the refusal.
 */
async function takeTries(db, number, at) {
  const tries = await reserveRateLimits(db, [number.record, number.block, number.ceiling], at);
  if (tries.ok) {
    return { held: tries.held };
  }
  if (tries.refusedAt === 0) {
    return { held: [] };
  }
  const recorded = await peekRateLimit(db, ...number.record, at);
  return recorded.ok ? { held: [], refused: tries } : { held: [] };
}

/**
 * After a hit, give back the block's try; the record and the deployment's try
 * stay. Best effort: the payment has been found, and a write that fails here
 * leaves one try spent, which costs the block a try and nobody a payment.
 * @param {Object} db D1 binding.
 * @param {{block: Array}} number The number's buckets.
 * @param {Array<[string, number]>} held The rows takeTries took.
 * @returns {Promise<void>} Resolves when written, or when the write failed.
 */
async function giveBlockTryBack(db, number, held) {
  try {
    await releaseRateLimits(db, held.filter(([bucket]) => bucket === number.block[0]));
  } catch (error) {
    console.error("claim throttle give-back failed", error && error.message);
  }
}

/**
 * A Mercado Pago payment number's buckets for the caller's block of
 * addresses, as `[bucket, limit, windowSeconds]`: its record (looked up by
 * this block this hour), the block's budget and the deployment's; or null
 * when the id is not a payment number, or there is nothing to count with.
 */
async function paymentNumber(env, request, provider, sessionId, at) {
  if (provider !== "mercadopago" || !/^\d+$/.test(sessionId) || !env.DB || !ipKeyConfigured(env)) {
    return null;
  }
  await ensureSchema(env.DB);
  const numberKey = await addressBlockKey(env, request, at, `mpclaimn:${sessionId}`);
  return {
    record: [`mpclaimn:${numberKey}`, 1, MP_CLAIM_IP_LIMIT[1]],
    block: [`mpclaim:${await addressBlockKey(env, request, at, "mpclaim")}`, ...MP_CLAIM_IP_LIMIT],
    ceiling: ["mpclaim:all", ...MP_CLAIM_DEPLOYMENT_LIMIT]
  };
}

/**
 * DELETE /v1/me — erase the signed-in account (erasure.js).
 *
 * The body must type the account's email back as `confirm`; it may carry the
 * browser's analytics id as `cid`, whose usage events are then forgotten too.
 * Refused for an operator and while a paid subscription is open.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleDeleteMe(request, env, deps) {
  const { json, cors } = deps;
  const auth = await requireSession(env, request, nowSec(deps.now));
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, parsed.reason === "body_too_large" ? 413 : 400, cors);
  }
  const refusal = await erasureRefusal(env, auth.account, parsed.body);
  if (refusal) {
    return json({ ok: false, ...refusal.body }, refusal.status, cors);
  }
  const evidence = await payerEmailHmac(env, auth.account.email_normalized);
  const deleted = await eraseAccount(env.DB, auth.account, { cid: parsed.body.cid, at: nowSec(deps.now), evidence });
  return json({ ok: true, deleted }, 200, cors);
}

/**
 * POST /v1/me/link — attach a completed checkout to the signed-in account.
 *
 * Accepts either the provider checkout id (same one `/v1/claim` takes) or a
 * license id the browser already holds from an anonymous purchase, so somebody
 * who paid before signing up keeps what they bought.
 *
 * Either one is a bearer secret, so it links the licence for Pro access and
 * nothing more. The billing portal needs proof of payment on top
 * (payers.js `payerProofFor`): the account's own worker-opened checkout, or
 * the provider's signed event naming this account's address as the buyer's.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleLink(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }

  let licenseId = null;
  const provider = parsed.body.provider;
  if (typeof parsed.body.licenseId === "string" && isLicenseIdShape(parsed.body.licenseId)) {
    licenseId = parsed.body.licenseId;
  } else if (typeof provider === "string" && CLAIMABLE_PROVIDERS.has(provider)
    && typeof parsed.body.sessionId === "string") {
    const sessionId = parsed.body.sessionId.trim();
    if (!sessionId || sessionId.length > 200) {
      return json({ ok: false, reason: "bad_request" }, 400, cors);
    }
    // The throttle's clock is read after the body, as /v1/claim's is: one
    // read before it let a request that held its body back pick an hour.
    const found = await lookUpClaimId(env, request, provider, sessionId, nowSec(deps.now));
    if (found.refused) {
      return json({ ok: false, reason: "rate_limited", retryAfter: found.refused.retryAfter }, 429, cors);
    }
    licenseId = found.licenseId;
    if (!licenseId) {
      // The webhook has not landed yet; the browser retries, same as /v1/claim.
      return json({ ok: false, reason: "pending" }, 202, cors);
    }
  } else {
    return json({ ok: false, reason: "bad_request" }, 400, cors);
  }

  const record = await getEntitlement(ledgerReader(env), licenseId);
  if (!record) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  // Holding the licence (its id, or the checkout id that names it) links it
  // for Pro, first come; proof of having paid for it makes this account its
  // payer, which also takes it back from an account that only held a copy
  // (payers.js, issue61).
  const proof = await payerProofFor(env, auth.account, licenseId, parsed.body);
  const linked = proof
    ? await claimAsPayer(env.DB, { accountId: auth.account.id, licenseId, provider: record.provider, proof, at })
    : await linkLicense(env.DB, auth.account.id, licenseId, record.provider, at);
  if (!linked.ok) {
    return json({ ok: false, reason: linked.reason }, 409, cors);
  }
  return json(await buildMePayload(env, auth.account, at), 200, cors);
}

/**
 * POST /v1/me/trial — start the one free trial this account gets.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleStartTrial(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const started = await startTrial(env.DB, auth.account, env, at);
  if (!started.ok) {
    return json({ ok: false, reason: started.reason }, 409, cors);
  }
  const fresh = await getAccountByEmail(env.DB, auth.account.email_normalized);
  return json(await buildMePayload(env, fresh || auth.account, at), 200, cors);
}

/**
 * POST /v1/me/redeem — redeem a gift code.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleRedeem(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const limited = await hitRateLimit(
    env.DB,
    `redeem:acct:${auth.account.id}`,
    ...RATE_LIMITS.redeemPerAccount,
    at
  );
  if (!limited.ok) {
    return json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const redeemed = await redeemGiftCode(env.DB, auth.account.id, parsed.body.code, at);
  if (!redeemed.ok) {
    return json({ ok: false, reason: redeemed.reason }, redeemed.reason === "not_found" ? 404 : 409, cors);
  }
  const payload = await buildMePayload(env, auth.account, at);
  return json({ ...payload, redeemedDays: redeemed.days }, 200, cors);
}

/**
 * GET /v1/me/progress — read saved progress (one profile, or the index).
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleGetProgress(request, env, url, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const profileId = url.searchParams.get("profileId");
  if (!profileId) {
    return json({ ok: true, profiles: await listProgress(env.DB, auth.account.id) }, 200, cors);
  }
  const stored = await getProgress(env.DB, auth.account.id, profileId);
  if (!stored) {
    return json({ ok: true, rev: 0, doc: null, updatedAt: null }, 200, cors);
  }
  return json({ ok: true, ...stored }, 200, cors);
}

/**
 * PUT /v1/me/progress — store progress, refusing a write that would clobber a
 * revision the caller has not seen.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handlePutProgress(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const limited = await hitRateLimit(
    env.DB,
    `progress:acct:${auth.account.id}`,
    ...RATE_LIMITS.progressPerAccount,
    at
  );
  if (!limited.ok) {
    return json({ ok: false, reason: "rate_limited", retryAfter: limited.retryAfter }, 429, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, parsed.reason === "body_too_large" ? 413 : 400, cors);
  }
  const result = await putProgress(
    env.DB,
    auth.account.id,
    parsed.body.profileId,
    parsed.body.doc,
    parsed.body.baseRev,
    at
  );
  if (!result.ok) {
    const status = result.reason === "conflict" ? 409 : result.reason === "too_large" ? 413 : 400;
    return json({ ok: false, ...result }, status, cors);
  }
  return json(result, 200, cors);
}

/**
 * DELETE /v1/me/progress — forget one profile's stored progress.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleDeleteProgress(request, env, url, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return json({ ok: false, reason: auth.reason }, 401, cors);
  }
  const profileId = url.searchParams.get("profileId");
  if (!profileId) {
    return json({ ok: false, reason: "bad_profile" }, 400, cors);
  }
  await deleteProgress(env.DB, auth.account.id, profileId);
  return json({ ok: true }, 200, cors);
}

/**
 * A whole number of days from a request body, or why it is not one.
 *
 * `undefined` means the caller did not say, and takes the default. Anything
 * else that is not a whole number of days inside the bounds is refused, not
 * rounded: `Number(x) || 30` turned a typed `0`, an empty field and the word
 * "many" into a month, which is the opposite of what the operator asked for in
 * all three cases. `createGrant` and `createGiftCode` still clamp, as the last
 * line rather than the first.
 *
 * @param {unknown} value Raw `days` from the body.
 * @param {number} fallback Days to use when the caller said nothing.
 * @returns {{ok: boolean, days?: number}} Result.
 */
export function readDays(value, fallback) {
  if (value === undefined) {
    return { ok: true, days: Math.floor(fallback) };
  }
  const days = typeof value === "number" || typeof value === "string" ? Math.floor(Number(value)) : NaN;
  if (!Number.isFinite(days) || days < 1 || days > MAX_GRANT_DAYS) {
    return { ok: false };
  }
  return { ok: true, days };
}

/**
 * Require an admin session.
 * @param {Object} env Worker env bindings.
 * @param {Request} request Incoming request.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: boolean, reason?: string, status?: number, account?: Object}>} Result.
 */
export async function requireAdmin(env, request, at) {
  const auth = await requireSession(env, request, at);
  if (!auth.ok) {
    return { ok: false, reason: auth.reason, status: 401 };
  }
  const action = adminAction(request);
  const actor = auth.account.id;
  // Counted first, for members too, so refusals use the budget: a member
  // knocking on admin routes writes at most 120 "forbidden" rows an hour, and
  // a stolen admin session cannot list or mint faster than that either. A
  // refusal for rate is not audited, or the log would be the flood.
  const limited = await hitRateLimit(env.DB, `admin:${actor}`, ...ADMIN_RATE_LIMIT, at);
  if (!limited.ok) {
    return { ok: false, reason: "rate_limited", status: 429 };
  }
  if (!isAdmin(auth.account, env)) {
    await audit(env.DB, { actor, action, status: "forbidden" }, at);
    return { ok: false, reason: "forbidden", status: 403 };
  }
  const problem = await adminGate(env.DB, { actor, action, sessionId: auth.session && auth.session.id }, at);
  if (problem) {
    return { ok: false, reason: problem, status: 401 };
  }
  return { ok: true, account: auth.account };
}

/**
 * "METHOD /path" for the audit log, never the query string (it can hold an email).
 * @param {Request} request Incoming request.
 * @returns {string} Action label.
 */
function adminAction(request) {
  let path = "";
  try {
    path = new URL(request.url).pathname;
  } catch {
    path = "?";
  }
  return `${request.method} ${path}`;
}

/**
 * POST /v1/admin/gift-codes — mint a code to hand out.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminCreateGiftCode(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const asked = readDays(parsed.body.days, Math.floor(trialSeconds(env) / 86400));
  if (!asked.ok) {
    return json({ ok: false, reason: "bad_days" }, 400, cors);
  }
  const created = await createGiftCode(
    env.DB,
    {
      plan: parsed.body.plan,
      days: asked.days,
      maxRedemptions: parsed.body.maxRedemptions,
      note: parsed.body.note,
      createdBy: admin.account.id,
      expiresAt: parsed.body.expiresAt
    },
    at
  );
  await audit(env.DB, { actor: admin.account.id, action: "gift_code.create", target: created.code, status: "ok", detail: `${asked.days}d x${created.maxRedemptions}` }, at);
  return json({ ok: true, giftCode: created }, 200, cors);
}

/**
 * POST /v1/admin/gift-codes/revoke — stop a code being redeemed again.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminRevokeGiftCode(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const revoked = await revokeGiftCode(env.DB, parsed.body.code, at);
  await audit(env.DB, { actor: admin.account.id, action: "gift_code.revoke", target: String(parsed.body.code || "").slice(0, 40), status: revoked.ok ? revoked.reason || "ok" : revoked.reason }, at);
  if (!revoked.ok) {
    return json({ ok: false, reason: revoked.reason }, revoked.reason === "not_found" ? 404 : 400, cors);
  }
  return json({ ok: true, reason: revoked.reason || null }, 200, cors);
}

/**
 * GET /v1/admin/gift-codes — list codes, newest first.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminListGiftCodes(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const res = await env.DB.prepare(
    `SELECT code_display, plan, days, max_redemptions, redeemed_count, note, expires_at, revoked_at, created_at
     FROM gift_codes ORDER BY created_at DESC LIMIT 100`
  ).all();
  return json(
    {
      ok: true,
      // Tells the admin page that POST /v1/admin/grants keeps one gift per
      // requestId, so a lost answer may be asked again (js/admin.js give).
      grantKeys: true,
      giftCodes: ((res && res.results) || []).map((row) => ({
        code: row.code_display,
        plan: row.plan,
        days: Number(row.days),
        maxRedemptions: Number(row.max_redemptions),
        redeemedCount: Number(row.redeemed_count),
        note: row.note || null,
        expiresAt: row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at),
        revokedAt: row.revoked_at === null || row.revoked_at === undefined ? null : Number(row.revoked_at),
        createdAt: Number(row.created_at)
      }))
    },
    200,
    cors
  );
}

/**
 * POST /v1/admin/grants — give a named person months directly, no code.
 *
 * Creates the account if the email has never signed in, so friends and family
 * can be set up before they ever open the site.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminCreateGrant(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const email = normalizeEmail(parsed.body.email);
  if (!email) {
    return json({ ok: false, reason: "bad_email" }, 400, cors);
  }
  const asked = readDays(parsed.body.days, 30);
  if (!asked.ok) {
    return json({ ok: false, reason: "bad_days" }, 400, cors);
  }
  const key = readRequestId(parsed.body.requestId);
  if (!key.ok) {
    return json({ ok: false, reason: "bad_request_id" }, 400, cors);
  }
  const requestId = key.id;
  const earlier = await grantForRequest(env.DB, admin.account.id, requestId);
  if (earlier) {
    return giveAnswer(env, deps, earlier, at, { repeated: true });
  }
  const { account } = await ensureAccount(env.DB, email, { adminEmails: adminEmails(env) }, at);
  const kind = parsed.body.kind === "comp" ? "comp" : "gift";
  const { row, statement } = prepareGrant(
    env.DB,
    { accountId: account.id, kind, plan: parsed.body.plan, days: asked.days, source: "admin", note: parsed.body.note, issuedBy: admin.account.id },
    at
  );
  // One batch, one transaction: the grant and its audit row land together or
  // not at all, and the audit row carries the request id whose unique index
  // turns a racing duplicate into a failed batch rather than a second grant.
  const logged = auditStatement(
    env.DB,
    { actor: admin.account.id, action: "grant.create", target: account.id, ref: row.id, requestId, status: "ok", detail: `${kind} ${asked.days}d` },
    at
  );
  try {
    await env.DB.batch([statement, logged]);
  } catch (error) {
    // The same key won a race with this request: answer with its grant.
    const raced = await grantForRequest(env.DB, admin.account.id, requestId);
    if (!raced) {
      throw error;
    }
    return giveAnswer(env, deps, raced, at, { repeated: true });
  }
  return giveAnswer(env, deps, row, at, { repeated: false, account });
}

/**
 * The answer to "give Pro": the grant, its account, whether the clock is
 * waiting for the person's first sign-in, and if so how many days they will
 * get then (the longest waiting grant, not this one).
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables `{json, cors}`.
 * @param {Object} row Grant row.
 * @param {number} at Unix seconds.
 * @param {{repeated: boolean, account?: Object}} extra Context.
 * @returns {Promise<Response>} Response.
 */
async function giveAnswer(env, deps, row, at, extra) {
  const account = extra.account || (await getAccountById(env.DB, row.account_id));
  const pendingActivation = !(await hasSignedIn(env.DB, row.account_id));
  const pendingDays = pendingActivation ? await longestPendingDays(env.DB, row.account_id) : 0;
  return deps.json(
    {
      ok: true,
      account: account ? publicAccountFor(account, env) : null,
      grant: toPublicGrant(row, at),
      pendingActivation,
      pendingDays,
      repeated: extra.repeated
    },
    200,
    deps.cors
  );
}

/**
 * GET /v1/admin/grants — who holds Pro we handed out, and which kind.
 *
 * The account lookup answers "what does this person hold". This answers the
 * question that had no answer: which testers are still comped, which gifts run
 * out this week, who did we give something to and forget about. Filterable by
 * kind and state, newest first, paged by key.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminListGrants(request, env, url, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const page = await listAllGrants(env.DB, {
    kind: url.searchParams.get("kind") || "",
    state: url.searchParams.get("state") || "",
    limit: url.searchParams.get("limit"),
    before: url.searchParams.get("before"),
    beforeId: url.searchParams.get("beforeId") || "",
    at
  });
  return json(
    {
      ok: true,
      // `createdAt` is the paging key, and `email` is the only part of this
      // list anybody can act on; neither belongs in the member-facing shape.
      grants: page.grants.map((row) => ({
        ...toPublicGrant(row, at),
        email: row.email,
        createdAt: Number(row.created_at)
      })),
      more: page.more,
      counts: await countGrants(env.DB, at)
    },
    200,
    cors
  );
}

/**
 * POST /v1/admin/grants/revoke — take a granted month back.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminRevokeGrant(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return json({ ok: false, reason: parsed.reason }, 400, cors);
  }
  const why = readReason(parsed.body.reason);
  if (!why.ok) {
    return json({ ok: false, reason: "reason_required" }, 400, cors);
  }
  const grantId = String(parsed.body.grantId || "").slice(0, 80);
  const revoked = await revokeGrant(env.DB, grantId, admin.account.id, at);
  const status = revoked.ok ? revoked.reason || "ok" : revoked.reason;
  // Filed under the person's account, so their lookup shows who took Pro away and why.
  const target = revoked.grant ? revoked.grant.account_id : null;
  await audit(env.DB, { actor: admin.account.id, action: "grant.revoke", target, ref: grantId, status, detail: why.reason }, at);
  if (!revoked.ok) {
    return json({ ok: false, reason: revoked.reason }, 404, cors);
  }
  return json({ ok: true, grant: toPublicGrant(revoked.grant, at) }, 200, cors);
}

/**
 * How, and how recently, an account has signed in — for the admin lookup.
 *
 * An admin can gift months to an address before its owner ever signs in, and
 * the most common support question after that is "I signed in and I don't see
 * Pro". Almost always the person signed in with a different address. An empty
 * `methods` list answers that at a glance: nobody has ever signed in as this
 * address.
 *
 * @param {Object} db D1 binding.
 * @param {string} accountId Account id.
 * @param {number} at Unix seconds.
 * @returns {Promise<{methods: string[], lastSeenAt: number|null, activeSessions: number}>} Summary.
 */
export async function signInSummary(db, accountId, at) {
  const identities = await db
    .prepare("SELECT DISTINCT provider FROM identities WHERE account_id = ?1 ORDER BY provider")
    .bind(accountId)
    .all();
  const sessions = await db
    .prepare(
      `SELECT MAX(last_seen_at) AS last_seen,
              SUM(CASE WHEN revoked_at IS NULL AND expires_at > ?2 THEN 1 ELSE 0 END) AS active
       FROM sessions WHERE account_id = ?1`
    )
    .bind(accountId, at)
    .first();
  const lastSeen = sessions && sessions.last_seen !== null && sessions.last_seen !== undefined
    ? Number(sessions.last_seen)
    : null;
  return {
    methods: ((identities && identities.results) || []).map((row) => row.provider),
    lastSeenAt: lastSeen,
    activeSessions: Number((sessions && sessions.active) || 0)
  };
}

/**
 * Refuse a method mismatch with the same shape everywhere.
 * @param {Object} deps Injectables `{json, cors}`.
 * @param {string} allow Allowed methods.
 * @returns {Response} 405.
 */
function notAllowed(deps, allow) {
  const { json, cors } = deps;
  return json({ ok: false, reason: "method_not_allowed" }, 405, { ...cors, allow });
}

/** GET /v1/auth/methods: the sign-in methods this deployment can offer. */
function handleAuthMethods(request, env, deps) {
  const { json, cors } = deps;
  return json({ ok: true, ...authMethods(env) }, 200, cors);
}

/** POST /v1/admin/sweep: an admin runs the expiry sweep now rather than waiting for the cron. */
async function handleAdminSweep(request, env, deps) {
  const { json, cors } = deps;
  const admin = await requireAdmin(env, request, nowSec(deps.now));
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const report = await sweepExpired(env.DB, nowSec(deps.now), env.ENTITLEMENTS);
  if (report.failed.length) {
    return json({ ok: false, reason: "sweep_failed", ...report }, 500, cors);
  }
  return json({ ok: true, ...report }, 200, cors);
}

/** Adapt a `(request, env, deps)` handler to the route table's `(request, env, url, deps)`. */
function withoutUrl(handler) {
  return (request, env, url, deps) => handler(request, env, deps);
}

/** One account route: its handlers by method, and the `allow` header a mismatch answers with. */
function accountRoute(allow, handlers) {
  return { allow, handlers: new Map(Object.entries(handlers)) };
}

/**
 * Every account-layer path, in the order the router has always listed them.
 * Paths are matched exactly, so at most one entry can answer a request and the
 * order only keeps the table readable next to its history. Maps rather than
 * object lookups, so a method or a path spelled like an `Object.prototype`
 * member ("constructor", "toString") finds no handler and gets the same 405 or
 * 404 as any other unknown one, instead of calling a builtin.
 */
const ACCOUNT_ROUTES = new Map([
  ["/v1/auth/methods", accountRoute("GET", { GET: withoutUrl(handleAuthMethods) })],
  ["/v1/auth/email/start", accountRoute("POST", { POST: withoutUrl(handleEmailStart) })],
  ["/v1/auth/email/verify", accountRoute("POST", { POST: withoutUrl(handleEmailVerify) })],
  ["/v1/auth/google", accountRoute("POST", { POST: withoutUrl(handleGoogleSignIn) })],
  ["/v1/auth/logout", accountRoute("POST", { POST: withoutUrl(handleLogout) })],
  ["/v1/me", accountRoute("GET, POST, DELETE", { GET: withoutUrl(handleMe), POST: withoutUrl(handleMe), DELETE: withoutUrl(handleDeleteMe) })],
  ["/v1/me/link", accountRoute("POST", { POST: withoutUrl(handleLink) })],
  ["/v1/me/trial", accountRoute("POST", { POST: withoutUrl(handleStartTrial) })],
  ["/v1/me/redeem", accountRoute("POST", { POST: withoutUrl(handleRedeem) })],
  // POST is accepted as a write too, but the 405 has only ever advertised PUT.
  [
    "/v1/me/progress",
    accountRoute("GET, PUT, DELETE", {
      GET: handleGetProgress,
      PUT: withoutUrl(handlePutProgress),
      POST: withoutUrl(handlePutProgress),
      DELETE: handleDeleteProgress
    })
  ],
  [
    "/v1/admin/gift-codes",
    accountRoute("GET, POST", {
      POST: withoutUrl(handleAdminCreateGiftCode),
      GET: withoutUrl(handleAdminListGiftCodes)
    })
  ],
  ["/v1/admin/gift-codes/revoke", accountRoute("POST", { POST: withoutUrl(handleAdminRevokeGiftCode) })],
  [
    "/v1/admin/grants",
    accountRoute("GET, POST", { POST: withoutUrl(handleAdminCreateGrant), GET: handleAdminListGrants })
  ],
  ["/v1/admin/grants/revoke", accountRoute("POST", { POST: withoutUrl(handleAdminRevokeGrant) })],
  // POST, so the address is in the body and never in a URL or a log line.
  ["/v1/admin/account", accountRoute("POST", { POST: withoutUrl(handleAdminLookupAccount) })],
  ["/v1/admin/accounts/disable", accountRoute("POST", { POST: withoutUrl(handleAdminDisableAccount) })],
  ["/v1/admin/accounts/enable", accountRoute("POST", { POST: withoutUrl(handleAdminEnableAccount) })],
  ["/v1/admin/audit", accountRoute("GET", { GET: handleAdminAudit })],
  ["/v1/admin/sweep", accountRoute("POST", { POST: withoutUrl(handleAdminSweep) })]
]);

/**
 * Route one account-layer request, or return null so the caller's own router
 * keeps handling the webhook and license paths untouched.
 *
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {string} path Normalized path.
 * @param {Object} deps Injectables `{json, cors, now, fetchImpl}`.
 * @returns {Promise<Response|null>} Response, or null when the path is not ours.
 */
export async function routeAccountApi(request, env, url, path, deps) {
  if (!path.startsWith("/v1/auth/") && !path.startsWith("/v1/me") && !path.startsWith("/v1/admin/")) {
    return null;
  }
  const { json, cors } = deps;
  if (!env.DB) {
    return json({ ok: false, reason: "accounts_not_configured" }, 503, cors);
  }
  await ensureSchema(env.DB);

  const route = ACCOUNT_ROUTES.get(path);
  if (!route) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  const handler = route.handlers.get(request.method);
  if (!handler) {
    return notAllowed(deps, route.allow);
  }
  return handler(request, env, url, deps);
}
