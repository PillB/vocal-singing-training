/**
 * Server-checked entitlement licenses.
 *
 * The site is static (GitHub Pages), so it cannot hold payment secrets. Payment
 * providers notify a small worker (workers/entitlements/) instead; the worker is
 * the only place that decides who is paid, and it hands the browser a short-lived
 * token signed with an ECDSA P-256 key (ES256, compact JWS-like encoding).
 *
 * What this buys us:
 * - A "paid" entitlement can no longer be invented by editing localStorage: the
 *   token carries a signature we verify against the public key in billing-config.
 * - Tokens expire (72h by default) and are re-fetched with the license id, so a
 *   cancellation or a failed renewal stops Pro on the next refresh.
 * - A token copied to another browser stops working when it expires, and the
 *   license id it came from can be revoked server-side.
 *
 * What it cannot buy on a static site: every Pro feature here is computed in the
 * browser, so someone editing the page in devtools can still reach them. This
 * closes forgery and sharing, not devtools. See docs/10-SUBSCRIPTIONS.md.
 */
(function (global) {
  "use strict";

  const LS_KEY = "vt_license_v1";
  // Captured at load: a console line that later swaps SubtleCrypto.prototype.verify cannot reach these,
  // and neither can one that swaps Function.prototype.call/apply (they are invoked through APPLY, not as methods).
  // The prototype's methods where the browser has them (a swap on the instance cannot reach those);
  // the instance's own where a runtime offers only that (the test harness's stand-in, an older engine).
  const SUBTLE = global.crypto && global.crypto.subtle;
  const SUBTLE_PROTO = global.SubtleCrypto && global.SubtleCrypto.prototype;
  const VERIFY = (SUBTLE_PROTO && SUBTLE_PROTO.verify) || (SUBTLE && SUBTLE.verify);
  const IMPORT_KEY = (SUBTLE_PROTO && SUBTLE_PROTO.importKey) || (SUBTLE && SUBTLE.importKey);
  const APPLY = Reflect.apply;
  const ISSUER = "vocal-studio-entitlements";
  const CLOCK_SKEW_S = 300;
  const DEFAULT_REVALIDATE_HOURS = 24;
  /**
   * Statuses the worker is willing to sign. A cancelled subscription keeps the
   * period it paid for (the worker caps `exp` at `periodEnd`); a past_due one
   * keeps access while the provider retries, until the provider cancels it.
   */
  const ENTITLED_STATUSES = new Set(["active", "past_due", "canceled"]);
  const CLAIM_RETRY_DELAYS_MS = [1500, 3000, 5000, 8000];
  /**
   * Paid licences this browser holds besides the one in use (VG-110): a
   * purchase claimed while another licence was held, or the one a claim took
   * the place of. Only ids are kept, newest first: none of them grants
   * anything until the worker answers for it with a fresh signed token.
   */
  const HELD_KEY = "vt_license_held_v1";
  const HELD_MAX = 4;
  /** A licence id as the worker mints it (workers/entitlements/src/license.js); it answers 404 to any other. */
  const LICENSE_ID_SHAPE = /^[A-Za-z0-9_-]{43}$/;
  /** The rails a paid licence comes from; an account's trial or gift names none of them. */
  const PAID_PROVIDERS = new Set(["creem", "stripe", "mercadopago"]);
  /** Answers to /v1/license after which a licence id can never give a token again. */
  const LICENSE_GONE_STATUSES = new Set([403, 404, 410]);
  /** Bumped by cancelClaims(): a claim started under an older value stops and adopts nothing. */
  let claimGeneration = 0;

  /** In-memory result of the last signature check — billing reads this synchronously. */
  let verified = null;
  /** @type {"idle"|"checking"|"ok"|"invalid"|"none"} */
  let state = "idle";
  let refreshing = false;
  /**
   * The stored token this tab's state speaks for: the one it checked, is
   * checking or stored itself; null when it holds none. Another tab writing
   * the same token again says nothing new (XT-5).
   */
  let heldToken = null;
  /**
   * Bumped by every check and every change this tab makes or follows, so an
   * answer for a licence no longer stored is dropped: a signature check
   * (init) and a refresh asked before storage moved on (XT-6).
   */
  let checks = 0;
  /**
   * When this tab last asked the worker because its licence was old
   * (Date.now()), and the least time between two such asks. Every ask ends
   * in a write the other tabs hear, so an ask that a write can set off loops
   * between tabs (XT-2: a clock a day ahead found every fresh token old).
   */
  let staleAskedAt = -Infinity;
  const STALE_ASK_GAP_MS = 60000;
  /**
   * When an account is signed in, its session — not a bare license id — is what
   * a fresh token is fetched with, so a revoked gift or a cancelled plan stops
   * Pro on the next re-check. `js/account.js` installs this.
   * @type {null | (() => Promise<{ok: boolean, reason?: string}>)}
   */
  let refresher = null;
  let publicKeyPromise = null;
  let publicKeyJwkSource = null;

  const listeners = new Set();

  function cfg() {
    const c = global.VT_BILLING_CONFIG || {};
    return c.verification || {};
  }

  function apiBase() {
    const raw = String(cfg().apiBaseUrl || "").trim();
    if (!raw) return "";
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1") {
        return "";
      }
      return raw.replace(/\/+$/, "");
    } catch {
      return "";
    }
  }

  /** True when an operator has wired both halves (worker URL + public key). */
  function isConfigured() {
    return !!apiBase() && !!cfg().publicKeyJwk;
  }

  function read() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function write(rec) {
    try {
      if (!rec) localStorage.removeItem(LS_KEY);
      else localStorage.setItem(LS_KEY, JSON.stringify(rec));
    } catch {
      /* private mode */
    }
  }

  /** The held licence ids, newest first; anything malformed or repeated is left out. */
  function readHeld() {
    let list = null;
    try {
      list = JSON.parse(localStorage.getItem(HELD_KEY) || "[]");
    } catch {
      return [];
    }
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const entry of list) {
      const id = entry && entry.licenseId;
      if (typeof id !== "string" || !LICENSE_ID_SHAPE.test(id) || seen.has(id)) continue;
      seen.add(id);
      out.push({ licenseId: id, at: typeof entry.at === "string" ? entry.at : null });
    }
    return out.slice(0, HELD_MAX);
  }

  function writeHeld(list) {
    try {
      if (list.length) localStorage.setItem(HELD_KEY, JSON.stringify(list.slice(0, HELD_MAX)));
      else localStorage.removeItem(HELD_KEY);
    } catch {
      /* private mode */
    }
  }

  /** Keep a licence id beside the one in use, newest first; past HELD_MAX the oldest goes. */
  function keepAside(licenseId) {
    if (typeof licenseId !== "string" || !LICENSE_ID_SHAPE.test(licenseId)) return;
    const rest = readHeld().filter((e) => e.licenseId !== licenseId);
    writeHeld([{ licenseId, at: new Date().toISOString() }, ...rest]);
  }

  function dropHeld(licenseId) {
    const list = readHeld();
    const rest = list.filter((e) => e.licenseId !== licenseId);
    if (rest.length !== list.length) writeHeld(rest);
  }

  function emit() {
    listeners.forEach((fn) => {
      try {
        fn(getStatus());
      } catch (err) {
        console.warn(err);
      }
    });
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function base64UrlToBytes(str) {
    const pad = "=".repeat((4 - (String(str).length % 4)) % 4);
    const b64 = String(str).replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function base64UrlToJson(str) {
    const bytes = base64UrlToBytes(str);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function publicKey() {
    const jwk = cfg().publicKeyJwk;
    if (!jwk) return Promise.resolve(null);
    const fingerprint = JSON.stringify(jwk);
    if (publicKeyPromise && publicKeyJwkSource === fingerprint) return publicKeyPromise;
    publicKeyJwkSource = fingerprint;
    publicKeyPromise = (async () => {
      try {
        return await APPLY(IMPORT_KEY, SUBTLE, [
          "jwk",
          jwk,
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["verify"]
        ]);
      } catch (err) {
        console.warn("[VTLicense] public key rejected:", err?.message || err);
        return null;
      }
    })();
    return publicKeyPromise;
  }

  /** Origin this site is allowed to present tokens for (matches the worker's SITE_ORIGIN). */
  function expectedAudience() {
    const aud = String(cfg().audience || "").trim();
    if (aud) return aud;
    try {
      return global.location.origin;
    } catch {
      return "";
    }
  }

  /** The header, claims and signature bytes of a compact token, or null when it is not an ES256 token with an object payload. */
  function decodeToken(parts) {
    try {
      const header = base64UrlToJson(parts[0]);
      const claims = base64UrlToJson(parts[1]);
      const signature = base64UrlToBytes(parts[2]);
      if (!header || header.alg !== "ES256") return null;
      if (!claims || typeof claims !== "object") return null;
      return { claims, signature };
    } catch {
      return null;
    }
  }

  /** Whether `signature` is the issuer's over `header.payload`. Uses the intrinsics captured at load. */
  async function signatureHolds(key, parts, signature) {
    try {
      return !!(await APPLY(VERIFY, SUBTLE, [
        { name: "ECDSA", hash: "SHA-256" },
        key,
        signature,
        new TextEncoder().encode(parts[0] + "." + parts[1])
      ]));
    } catch {
      return false;
    }
  }

  /** Issuer, audience, validity window, status and plan of a signed payload. */
  function claimsAcceptable(claims) {
    const now = Math.floor(Date.now() / 1000);
    if (claims.iss !== ISSUER) return false;
    const aud = expectedAudience();
    if (aud && claims.aud && claims.aud !== aud) return false;
    if (typeof claims.exp !== "number" || claims.exp + CLOCK_SKEW_S < now) return false;
    if (typeof claims.iat === "number" && claims.iat - CLOCK_SKEW_S > now) return false;
    if (!ENTITLED_STATUSES.has(claims.status)) return false;
    return claims.plan === "pro_monthly" || claims.plan === "pro_yearly";
  }

  /**
   * Verify a license token's signature and claims.
   * @param {string} token compact `header.payload.signature`
   * @returns {Promise<object|null>} claims when valid, null otherwise
   */
  async function verifyToken(token) {
    const parts = String(token || "").trim().split(".");
    if (parts.length !== 3) return null;
    const key = await publicKey();
    if (!key) return null;
    const decoded = decodeToken(parts);
    if (!decoded) return null;
    if (!(await signatureHolds(key, parts, decoded.signature))) return null;
    return claimsAcceptable(decoded.claims) ? decoded.claims : null;
  }

  /** True when the stored token is old enough that we should ask the worker again. */
  function needsRefresh(claims) {
    if (!claims) return true;
    const hours = Number(cfg().revalidateHours);
    const window = (Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_REVALIDATE_HOURS) * 3600;
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.iat !== "number") return true;
    return now - claims.iat >= window;
  }

  async function postJson(path, body) {
    const base = apiBase();
    if (!base) return { ok: false, status: 0, data: null };
    let res;
    try {
      res = await fetch(base + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store"
      });
    } catch {
      return { ok: false, status: 0, data: null, offline: true };
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }

  async function adopt(token, licenseId) {
    return keep(token, licenseId, await verifyToken(token));
  }

  /**
   * Store a token the worker answered with, once checked (`claims`, or null
   * when the check failed), and tell the listeners.
   * @returns {object|null} The claims kept, or null.
   */
  function keep(token, licenseId, claims) {
    if (!claims) {
      state = "invalid";
      verified = null;
      // What is stored was not replaced: the next reload checks it again.
      heldToken = null;
      emit();
      return null;
    }
    // An id the account names now is the account's to hold: in use, and no longer held aside (VG-110).
    return useLicence(token, licenseId || claims.sub || null, claims);
  }

  /** The payload of a stored token, read without trusting it, or null. */
  function unverifiedClaims(token) {
    const decoded = decodeToken(String(token || "").split("."));
    return decoded ? decoded.claims : null;
  }

  /** True for a paid licence that belongs to no account: bought signed out, or claimed from a checkout. */
  function isOwnPaidLicence(claims) {
    return !!claims && !claims.accountId && PAID_PROVIDERS.has(claims.provider);
  }

  /**
   * Whether licence `a` gives access for at least as long as `b`, judged by
   * what both tokens are signed to say: one that renews (status "active")
   * outlasts one that only runs to its date (cancelled, or past due while the
   * provider retries); between two of a kind, the later end wins.
   */
  function outlasts(a, b) {
    const renews = (c) => (c.status === "active" ? 1 : 0);
    if (renews(a) !== renews(b)) return renews(a) > renews(b);
    const end = (c) => (Number.isFinite(c.periodEnd) ? c.periodEnd : Number(c.exp) || 0);
    return end(a) > end(b);
  }

  /**
   * Make `token` the licence in use (its claims already verified), and stop
   * keeping its id aside. A check or refresh still out is not for it (XT-6).
   */
  function useLicence(token, licenseId, claims) {
    checks += 1;
    verified = claims;
    state = "ok";
    heldToken = String(token);
    write({ licenseId, token: String(token), storedAt: new Date().toISOString() });
    dropHeld(licenseId);
    emit();
    return claims;
  }

  /**
   * Store a licence a checkout claim returned without losing the one already
   * held (VG-110). A licence that belongs to an account (a trial, a gift, the
   * account's own token) is replaced, as before: the account names it, and
   * js/account.js links the purchase to it. A paid licence of the browser's
   * own is kept: the one that lasts longer is used, and the other one's id is
   * kept aside, to be asked about when the one in use ends (refresh()).
   * Keeping only the longer one would still lose the other: a cancelled year
   * kept over a renewing month runs out while the month is still being paid.
   * @param {string} token Token the worker signed for the claimed licence.
   * @param {string|null} licenseId Its licence id.
   * @param {number} generation claimGeneration when the claim began.
   * @returns {Promise<{ok: boolean, reason?: string, claims?: object}>} The
   *   claimed licence's claims, or why nothing was stored.
   */
  async function adoptClaimed(token, licenseId, generation) {
    const claims = await verifyToken(token);
    const rec = claims ? read() : null;
    const inUse = rec && rec.token ? await verifyToken(rec.token) : null;
    // Signed out while this ran, here (js/billing.js forgetPendingClaim) or
    // in another tab, which dropped the checkout (js/billing.js
    // followDroppedClaim): the licence is not this browser's to keep any
    // more. Checked after the signature checks, the last waits, so a sign-out
    // made during one is not followed by a stored licence (RT3-XT-1).
    if (claimGeneration !== generation) return { ok: false, reason: "cancelled" };
    if (!claims) {
      // A token that does not verify takes nothing away from a licence that does.
      if (!verified) {
        state = "invalid";
        emit();
      }
      return { ok: false, reason: "bad_signature" };
    }
    // Another tab changed the licence while this one was being checked: what
    // it stored is kept aside rather than ranked on a check that is now stale.
    const now = read();
    const stable = !!now && !!rec && now.token === rec.token;
    placeClaimed(token, licenseId || claims.sub || null, claims, now, stable ? inUse : null);
    return { ok: true, claims };
  }

  /** The decision of adoptClaimed(), once both licences are known. */
  function placeClaimed(token, id, claims, rec, inUse) {
    const heldId = rec && rec.licenseId;
    if (!heldId || heldId === id) {
      useLicence(token, id, claims);
      return;
    }
    if (isOwnPaidLicence(inUse) && outlasts(inUse, claims)) {
      keepAside(id);
      state = "ok";
      emit();
      return;
    }
    // Replaced. Kept aside unless it is an account's: the account holds that one.
    const outgoing = inUse || unverifiedClaims(rec.token);
    if (outgoing && !outgoing.accountId) keepAside(heldId);
    useLicence(token, id, claims);
  }

  /**
   * Exchange a provider checkout id for a license. The worker only answers once
   * the matching webhook has landed, so a short retry covers the usual race.
   * @param {{provider: string, sessionId: string}} input
   * @returns {Promise<{ok: boolean, reason?: string, claims?: object}>}
   */
  async function claim(input) {
    if (!isConfigured()) return { ok: false, reason: "unconfigured" };
    const body = claimBody(input);
    if (!body) return { ok: false, reason: "invalid_input" };

    state = "checking";
    emit();
    const generation = claimGeneration;
    for (let attempt = 0; attempt <= CLAIM_RETRY_DELAYS_MS.length; attempt++) {
      const out = await claimOutcome(await postJson("/v1/claim", body), generation);
      if (out) return out;
      if (attempt < CLAIM_RETRY_DELAYS_MS.length) {
        await new Promise((r) => setTimeout(r, CLAIM_RETRY_DELAYS_MS[attempt]));
      }
    }
    state = "checking";
    emit();
    return { ok: false, reason: "pending" };
  }

  /** The `/v1/claim` body, or null when the provider or the checkout id is missing. */
  function claimBody(input) {
    const provider = String(input?.provider || "").trim();
    const sessionId = String(input?.sessionId || "").trim();
    return provider && sessionId ? { provider, sessionId } : null;
  }

  /**
   * What one `/v1/claim` answer settles: the outcome to return, or null to
   * ask again (pending, or no answer).
   */
  async function claimOutcome(res, generation) {
    const token = res.ok ? res.data?.token : null;
    // A licence: checked, then placed beside the one held (adoptClaimed()).
    if (token) return adoptClaimed(token, res.data.licenseId, generation);
    // Signed out while this ran: see adoptClaimed().
    if (generation !== claimGeneration) return { ok: false, reason: "cancelled" };
    if (res.status === 202 || res.status === 0) return null;
    // Refused: the licence held, if any, is still the one in use.
    state = verified ? "ok" : "none";
    emit();
    // Only the worker's own word is final. An answer without one (a proxy's
    // 503 page, a body that is not JSON) is a failure to ask again about, not
    // "not_found", which js/billing.js reads as "this checkout will never be a
    // licence" and stops retrying.
    return { ok: false, reason: res.data?.reason || "error" };
  }

  /** Stop every claim running in this page: an answer still to come is neither kept nor stored; see claim(). */
  function cancelClaims() {
    claimGeneration += 1;
  }

  /**
   * Ask the worker for a fresh token for the stored license id. Revocation,
   * cancellation and failed renewals surface here.
   * @returns {Promise<{ok: boolean, reason?: string, claims?: object}>}
   */
  async function refresh() {
    if (refreshing) return { ok: false, reason: "busy" };
    if (!isConfigured()) return { ok: false, reason: "unconfigured" };
    if (refresher) {
      refreshing = true;
      try {
        return await refresher();
      } catch {
        return { ok: false, reason: "error" };
      } finally {
        refreshing = false;
      }
    }
    refreshing = true;
    try {
      return await refreshStored();
    } finally {
      refreshing = false;
    }
  }

  /** refresh() without an account: the licence in use, by its id, or a held one when none is. */
  async function refreshStored() {
    const rec = read();
    if (!rec?.licenseId) return (await useHeld()) || { ok: false, reason: "no_license" };
    const gen = checks;
    const res = await postJson("/v1/license", { licenseId: rec.licenseId });
    const claims = res.ok && res.data?.token ? await verifyToken(res.data.token) : null;
    // Asked before storage moved on: another tab cleared or replaced the
    // licence meanwhile, so this answer is not to be kept, stored or acted
    // on (XT-6). Checked after the last wait, so nothing slips in after it.
    if (gen !== checks) return { ok: false, reason: "stale" };
    return settleRefresh(res, rec, claims);
  }

  /** What one `/v1/license` answer settles, its token already checked. */
  function settleRefresh(res, rec, claims) {
    if (res.ok && res.data?.token) {
      return keep(res.data.token, rec.licenseId, claims) ? { ok: true, claims } : { ok: false, reason: "bad_signature" };
    }
    if (res.status === 0) {
      // Offline: keep whatever is still within its expiry.
      return { ok: false, reason: "offline" };
    }
    if (LICENSE_GONE_STATUSES.has(res.status)) return licenceGone(res);
    return { ok: false, reason: res.data?.reason || "error" };
  }

  /**
   * The licence in use was revoked (404/410), or its subscription cancelled
   * or past its period end (403): stop claiming Pro on it now, and go on with
   * a licence held beside it, if the worker still answers for one (VG-110).
   * The listeners are told once, so a held licence never reads as free meanwhile.
   */
  async function licenceGone(res) {
    const reason = res.status === 403 ? res.data?.reason || "inactive" : "revoked";
    write(null);
    drop({ quiet: true });
    const next = await useHeld();
    if (!next) emit();
    return next || { ok: false, reason };
  }

  /**
   * Ask the worker about each held licence id in turn, newest first, and use
   * the first one it gives a token for. An id it will never answer for again
   * is dropped; on any other failure (offline, a 5xx, a token that does not
   * verify) the rest are kept for the next check. Another tab that stored or
   * cleared a licence meanwhile, or signed out (which forgets the held ids),
   * has the last word: nothing is stored over it (XT-6, VG-110).
   * @returns {Promise<{ok: true, claims: object}|null>}
   */
  async function useHeld() {
    for (const { licenseId } of readHeld()) {
      const gen = checks;
      const res = await postJson("/v1/license", { licenseId });
      const claims = res.ok && res.data?.token ? await verifyToken(res.data.token) : null;
      if (gen !== checks || !readHeld().some((e) => e.licenseId === licenseId)) return null;
      if (claims) return { ok: true, claims: useLicence(res.data.token, licenseId, claims) };
      if (!LICENSE_GONE_STATUSES.has(res.status)) return null;
      dropHeld(licenseId);
    }
    return null;
  }

  /**
   * Forget the licence in use and, unless `keepHeld`, the ids held beside it
   * (a sign-out, a reset). An account that answers "entitled to nothing" only
   * ends the one in use: a held id grants nothing, and it is being linked to
   * that account (js/account.js linkLicencesHeldAside).
   * @param {{keepHeld?: boolean}} [options]
   */
  function clear(options) {
    write(null);
    if (!(options && options.keepHeld)) writeHeld([]);
    drop();
  }

  /**
   * Nothing stored, so nothing verified: and a check or refresh still out is
   * not for this. `quiet` leaves telling the listeners to the caller.
   * @param {{quiet?: boolean}} [options]
   */
  function drop(options) {
    checks += 1;
    heldToken = null;
    verified = null;
    state = "none";
    if (!options?.quiet) emit();
  }

  /** The held licence ids, for js/account.js to link at sign-in before a sign-out forgets them. */
  function heldLicenceIds() {
    return readHeld().map((e) => e.licenseId);
  }

  /** Stop holding a licence id: the account it was linked to holds it now (js/account.js). */
  function forgetHeld(licenseId) {
    dropHeld(licenseId);
  }

  /** Verified claims, or null. Synchronous: reflects the last completed check. */
  function getClaims() {
    if (!verified) return null;
    const now = Math.floor(Date.now() / 1000);
    if (typeof verified.exp === "number" && verified.exp + CLOCK_SKEW_S < now) {
      verified = null;
      state = "invalid";
      return null;
    }
    return verified;
  }

  function hasStoredLicense() {
    return !!read()?.token;
  }

  /**
   * @returns {{configured: boolean, state: string, pro: boolean, plan: string|null,
   *            expiresAt: string|null, hasToken: boolean}}
   */
  function getStatus() {
    const claims = getClaims();
    return {
      configured: isConfigured(),
      state,
      pro: !!claims,
      plan: claims?.plan || null,
      licenseStatus: claims?.status || null,
      provider: claims?.provider || null,
      expiresAt: claims?.exp ? new Date(claims.exp * 1000).toISOString() : null,
      periodEndsAt: claims?.periodEnd ? new Date(claims.periodEnd * 1000).toISOString() : null,
      licenseId: read()?.licenseId || null,
      hasToken: hasStoredLicense()
    };
  }

  /**
   * Follow the licence storage holds now. Another tab signed someone else
   * in, or adopted or cleared a licence: what this tab verified may be the
   * last account's (QA-76). Memory only, so it never deletes a licence the
   * other tab has just stored, and it never asks the worker: the tab that
   * stored a licence has just had it from the worker, and an ask here ends
   * in a write the other tabs hear, which loops (XT-2).
   *   - The token this tab holds: nothing changed, nothing to tell (XT-5).
   *   - Nothing stored: the claims go now, and the listeners are told.
   *   - Another token: checked first, then it replaces the claims in one
   *     change, so a refreshed licence never reads as free meanwhile (XT-5).
   * @returns {Promise<object>} Status after the check.
   */
  function reload() {
    const token = read()?.token || null;
    if (token === heldToken) return Promise.resolve(getStatus());
    if (!token) {
      drop();
      return Promise.resolve(getStatus());
    }
    return init({ ask: false }).catch(() => {
      verified = null;
      state = "invalid";
      return getStatus();
    });
  }

  /**
   * Verify what is in storage, then, when it is old, ask the worker for a
   * fresh one in the background (not when `options.ask` is false).
   * @param {{ask?: boolean}} [options] Whether an old licence may be asked about.
   * @returns {Promise<object>} Status after the check.
   */
  async function init(options) {
    // Every check, even one that finds nothing stored, outdates the ones still out.
    const gen = ++checks;
    const rec = read();
    heldToken = rec?.token || null;
    if (!heldToken) return noneInUse();
    if (!isConfigured()) {
      // No public key to check against — a stored token proves nothing.
      state = "invalid";
      verified = null;
      return getStatus();
    }
    state = "checking";
    const claims = await verifyToken(heldToken);
    // A later check (storage changed meanwhile) speaks for what is stored now.
    if (gen !== checks) return getStatus();
    verified = claims || null;
    state = claims ? "ok" : "invalid";
    emit();
    if (options?.ask !== false && (!claims || needsRefresh(claims))) askWhenOld();
    return getStatus();
  }

  /**
   * init() with nothing stored. A licence held beside one that ended (an
   * older page cleared it, or the worker could not be asked then) is asked
   * about as an old licence is, at most once a minute (XT-2). reload() never
   * gets here: it drops the claims itself when nothing is stored.
   */
  function noneInUse() {
    verified = null;
    state = "none";
    if (readHeld().length && isConfigured()) askWhenOld();
    return getStatus();
  }

  /** Ask the worker about an old licence, at most once a minute in this tab (XT-2). */
  function askWhenOld() {
    const now = Date.now();
    // Either way round: a clock set back is not a reason to stop asking.
    if (Math.abs(now - staleAskedAt) < STALE_ASK_GAP_MS) return;
    staleAskedAt = now;
    refresh().catch(() => {});
  }

  /**
   * Install (or clear) the account-aware refresher.
   * @param {null | (() => Promise<object>)} fn Refresher, or null to restore
   *   the plain license-id path.
   * @returns {void}
   */
  function setRefresher(fn) {
    refresher = typeof fn === "function" ? fn : null;
  }

  global.VTLicense = {
    isConfigured,
    verifyToken,
    adopt,
    setRefresher,
    claim,
    cancelClaims,
    refresh,
    clear,
    heldLicenceIds,
    forgetHeld,
    reload,
    getClaims,
    getStatus,
    hasStoredLicense,
    needsRefresh,
    onChange,
    init,
    LS_KEY
  };
  // QA-05: `VTLicense.getClaims = () => ({ plan: "pro_yearly" })` must not unlock Pro

  // Another tab adopted or cleared the licence: this tab follows what is
  // stored (reload: only a token it does not hold already, and never asking
  // the worker about it).
  if (typeof document !== "undefined") {
    global.addEventListener?.("storage", (e) => {
      if (e.storageArea && e.storageArea !== global.localStorage) return;
      if (e.key === LS_KEY || e.key === null) reload();
    });
  }

  // Fail closed until the signature check finishes.
  if (read()?.token) state = "checking";
  // The account may get its first answer before WebCrypto finishes. Expose
  // the single initial check, not another verification or an unverified token.
  global.VTLicense.ready = init().catch(() => {
    state = "invalid";
  });
  Object.defineProperty(global, "VTLicense", { value: Object.freeze(global.VTLicense), writable: false, configurable: false, enumerable: true });
})(window);
