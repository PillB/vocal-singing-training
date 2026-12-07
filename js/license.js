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
    checks += 1;
    verified = claims;
    state = "ok";
    heldToken = String(token);
    write({
      licenseId: licenseId || claims.sub || null,
      token: String(token),
      storedAt: new Date().toISOString()
    });
    emit();
    return claims;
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
    const claims = token ? await verifyToken(token) : null;
    // Signed out while this ran, here (js/billing.js forgetPendingClaim) or
    // in another tab, which dropped the checkout (js/billing.js
    // followDroppedClaim): the licence is not this browser's to keep any
    // more. Checked after the signature check, the last wait, so a sign-out
    // made during it is not followed by a stored licence (RT3-XT-1).
    if (generation !== claimGeneration) return { ok: false, reason: "cancelled" };
    if (token) return keep(token, res.data.licenseId, claims) ? { ok: true, claims } : { ok: false, reason: "bad_signature" };
    if (res.status === 202 || res.status === 0) return null;
    state = "none";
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
    const rec = read();
    if (!rec?.licenseId) return { ok: false, reason: "no_license" };
    refreshing = true;
    const gen = checks;
    try {
      const res = await postJson("/v1/license", { licenseId: rec.licenseId });
      const claims = res.ok && res.data?.token ? await verifyToken(res.data.token) : null;
      // Asked before storage moved on: another tab cleared or replaced the
      // licence meanwhile, so this answer is not to be kept, stored or acted
      // on (XT-6). Checked after the last wait, so nothing slips in after it.
      if (gen !== checks) return { ok: false, reason: "stale" };
      return settleRefresh(res, rec, claims);
    } finally {
      refreshing = false;
    }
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
    if (res.status === 404 || res.status === 410) {
      clear();
      return { ok: false, reason: "revoked" };
    }
    if (res.status === 403) {
      // Subscription cancelled or past its period end — stop claiming Pro now.
      clear();
      return { ok: false, reason: res.data?.reason || "inactive" };
    }
    return { ok: false, reason: res.data?.reason || "error" };
  }

  function clear() {
    write(null);
    drop();
  }

  /** Nothing stored, so nothing verified: and a check or refresh still out is not for this. */
  function drop() {
    checks += 1;
    heldToken = null;
    verified = null;
    state = "none";
    emit();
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
    if (!heldToken) {
      verified = null;
      state = "none";
      return getStatus();
    }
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
  Object.defineProperty(global, "VTLicense", { value: Object.freeze(global.VTLicense), writable: false, configurable: false, enumerable: true });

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
  init().catch(() => {
    state = "invalid";
  });
})(window);
