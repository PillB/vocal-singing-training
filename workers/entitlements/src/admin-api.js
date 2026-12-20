/**
 * Admin routes added with the PyArcana safeguards (admin-safety.js): the
 * account lookup by POST, switching an account off and on, and the audit log.
 *
 * Every handler starts with `requireAdmin`, which checks the admin list, the
 * rate limit and a Google sign-in under twelve hours old, and writes the
 * request's own audit row. Handlers that change something write a second row
 * that says what changed and why.
 */

"use strict";

import { getAccountByEmail, getAccountById, isDisabled } from "./accounts.js";
import { audit, disableAccount, enableAccount, listAudit, readReason } from "./admin-safety.js";
import { publicAccountFor, readJsonBody, requireAdmin, signInSummary } from "./api.js";
import { nowSec } from "./db.js";
import { listGrants, resolveEntitlement, toPublicGrant } from "./grants.js";
import { ledgerReader } from "./ledger.js";

/**
 * Find the account a body names, by `accountId` or by `email`.
 * @param {Object} db D1 binding.
 * @param {Object} body Parsed body.
 * @returns {Promise<Object|null>} Account row, or null.
 */
async function accountFromBody(db, body) {
  if (typeof body.accountId === "string" && body.accountId) {
    return getAccountById(db, body.accountId.slice(0, 80));
  }
  return getAccountByEmail(db, body.email);
}

/**
 * Check the caller is an admin and read the JSON body, or explain why not.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {number} at Unix seconds.
 * @returns {Promise<{ok: boolean, status?: number, reason?: string, admin?: Object, body?: Object}>} Result.
 */
async function adminWithBody(request, env, at) {
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return { ok: false, status: admin.status, reason: admin.reason };
  }
  const parsed = await readJsonBody(request);
  if (!parsed.ok) {
    return { ok: false, status: 400, reason: parsed.reason };
  }
  return { ok: true, admin: admin.account, body: parsed.body };
}

/**
 * POST /v1/admin/account — look somebody up, by `email` or `accountId` in the
 * body, and see everything they hold, how they sign in and what admins have
 * done to the account lately.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminLookupAccount(request, env, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const gate = await adminWithBody(request, env, at);
  if (!gate.ok) {
    return json({ ok: false, reason: gate.reason }, gate.status, cors);
  }
  const account = await accountFromBody(env.DB, gate.body);
  if (!account) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  const resolution = await resolveEntitlement(env.DB, ledgerReader(env), account.id, at);
  const grants = await listGrants(env.DB, account.id, { includeRevoked: true, limit: 200 });
  const signIns = await signInSummary(env.DB, account.id, at);
  return json(
    {
      ok: true,
      account: { ...publicAccountFor(account, env), id: account.id, disabled: isDisabled(account) },
      entitlement: {
        pro: resolution.pro,
        plan: resolution.plan,
        status: resolution.status,
        source: resolution.source,
        periodEnd: resolution.periodEnd
      },
      grants: grants.map((row) => toPublicGrant(row, at)),
      paid: resolution.paid,
      signIns,
      // Nobody has signed in yet: gifts wait and start at the first sign-in.
      pendingActivation: signIns.methods.length === 0,
      audit: await listAudit(env.DB, { target: account.id, limit: 20 })
    },
    200,
    cors
  );
}

/**
 * Shared body of disable and enable: the gate, the reason, the account, the
 * change and its audit row.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @param {"disable"|"enable"} which Direction.
 * @returns {Promise<Response>} Response.
 */
async function switchAccount(request, env, deps, which) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const gate = await adminWithBody(request, env, at);
  if (!gate.ok) {
    return json({ ok: false, reason: gate.reason }, gate.status, cors);
  }
  const why = readReason(gate.body.reason);
  if (!why.ok) {
    return json({ ok: false, reason: "reason_required" }, 400, cors);
  }
  const account = await accountFromBody(env.DB, gate.body);
  if (!account) {
    return json({ ok: false, reason: "not_found" }, 404, cors);
  }
  if (which === "disable" && account.id === gate.admin.id) {
    // An admin who locks themselves out cannot undo it from the page.
    return json({ ok: false, reason: "cannot_disable_self" }, 400, cors);
  }
  const result = which === "disable" ? await disableAccount(env.DB, account.id, at) : await enableAccount(env.DB, account.id, at);
  const status = result.changed ? "ok" : which === "disable" ? "already_disabled" : "already_enabled";
  await audit(env.DB, { actor: gate.admin.id, action: `account.${which}`, target: account.id, status, detail: why.reason }, at);
  return json({ ok: true, changed: result.changed, disabled: which === "disable" }, 200, cors);
}

/**
 * POST /v1/admin/accounts/disable — switch an account off and end its sessions.
 * Needs `reason`; an admin cannot switch off their own account.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export function handleAdminDisableAccount(request, env, deps) {
  return switchAccount(request, env, deps, "disable");
}

/**
 * POST /v1/admin/accounts/enable — switch an account back on. Needs `reason`.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export function handleAdminEnableAccount(request, env, deps) {
  return switchAccount(request, env, deps, "enable");
}

/**
 * GET /v1/admin/audit?target=&before= — the newest admin actions.
 * @param {Request} request Incoming request.
 * @param {Object} env Worker env bindings.
 * @param {URL} url Parsed URL.
 * @param {Object} deps Injectables.
 * @returns {Promise<Response>} Response.
 */
export async function handleAdminAudit(request, env, url, deps) {
  const { json, cors } = deps;
  const at = nowSec(deps.now);
  const admin = await requireAdmin(env, request, at);
  if (!admin.ok) {
    return json({ ok: false, reason: admin.reason }, admin.status, cors);
  }
  const entries = await listAudit(env.DB, {
    target: url.searchParams.get("target") || "",
    before: url.searchParams.get("before"),
    limit: url.searchParams.get("limit")
  });
  return json({ ok: true, entries }, 200, cors);
}
