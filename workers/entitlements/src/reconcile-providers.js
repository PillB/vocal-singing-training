/**
 * The provider reads the daily reconciliation makes (reconcile.js), and
 * nothing else: list endpoints only, GET only, with the worker's own
 * credentials, so a run costs one request per page rather than one per
 * subscriber.
 *
 * Every endpoint was read in the providers' API references on 1 December
 * 2026:
 * - Creem `GET /v1/subscriptions/search` and `GET /v1/transactions/search`,
 *   `page_number` / `page_size`, answering `{items, pagination: {next_page}}`
 *   (docs.creem.io/api-reference/endpoint/search-subscriptions and
 *   get-transactions). The transaction search takes `product_id` and no date
 *   or status filter, so the whole list of each of our products is read.
 * - Mercado Pago `GET /preapproval/search` (`offset`, `limit`, `sort`) and
 *   `GET /v1/payments/search` (`sort`, `criteria`, `range`, `begin_date`,
 *   `end_date`, at most twelve months back), answering
 *   `{results, paging: {total, offset, limit}}`.
 *
 * A run is bounded twice: by `RECONCILE_MAX_REQUESTS` provider requests
 * (the Workers Free plan allows 50 external subrequests an invocation; Paid
 * allows 10,000) and by a page cap per list. A list longer than its cap is
 * reported as not covered, never as clean.
 */

"use strict";

import { creemApiBase } from "./checkout.js";
import { deadlineMs } from "./deadline.js";
import { MP_API_BASE } from "./mercadopago.js";

/** Provider requests one run may make: under the Free plan's 50 external subrequests, with room to spare. */
export const RECONCILE_MAX_REQUESTS = 40;

/** Pages read per list per run. Four lists of eight is 32, inside `RECONCILE_MAX_REQUESTS`. */
export const RECONCILE_MAX_PAGES = 8;

/** Items asked for per page. Creem's default is 10 and it states no maximum; Mercado Pago's example answers 30. */
export const RECONCILE_PAGE_SIZE = 50;

/** Deadline for one provider read. A cron has 15 minutes of wall time; a hung read must not use them. */
export const RECONCILE_TIMEOUT_MS = 10000;

/**
 * GET one JSON document, counting it against the run's budget. Never throws.
 * @param {Object} ctx Run context: `{budget: {left}, options: {fetchImpl?, timeoutMs?}}`.
 * @param {string} url Absolute URL.
 * @param {Object} headers Request headers.
 * @returns {Promise<{ok: boolean, status: number, body?: Object, reason?: string}>} Answer.
 */
export async function getJson(ctx, url, headers) {
  if (!(ctx.budget.left > 0)) {
    return { ok: false, status: 0, reason: "budget_exhausted" };
  }
  ctx.budget.left -= 1;
  ctx.budget.used = (ctx.budget.used || 0) + 1;
  const doFetch = (ctx.options && ctx.options.fetchImpl) || fetch;
  let response;
  try {
    response = await doFetch(url, {
      method: "GET",
      headers: { accept: "application/json", ...headers },
      signal: AbortSignal.timeout(deadlineMs(ctx.options, RECONCILE_TIMEOUT_MS))
    });
  } catch (error) {
    return { ok: false, status: 0, reason: error && error.name === "TimeoutError" ? "provider_timeout" : "provider_unreachable" };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, reason: response.status === 401 || response.status === 403 ? "provider_refused" : "provider_error" };
  }
  try {
    const body = await response.json();
    return body && typeof body === "object" ? { ok: true, status: response.status, body } : { ok: false, status: response.status, reason: "provider_bad_json" };
  } catch {
    return { ok: false, status: response.status, reason: "provider_bad_json" };
  }
}

/**
 * Read a paged list until it ends, the page cap, or a failure.
 * @param {Object} ctx Run context.
 * @param {function(number): string} urlFor URL of page n (from 0).
 * @param {Object} headers Request headers.
 * @param {function(Object, number): {items: Object[], more: boolean}} readPage Items of a page and whether another follows.
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>} What was read.
 */
export async function readPages(ctx, urlFor, headers, readPage) {
  const items = [];
  for (let page = 0; page < RECONCILE_MAX_PAGES; page += 1) {
    const answer = await getJson(ctx, urlFor(page), headers);
    if (!answer.ok) {
      return { items, complete: false, error: answer.reason };
    }
    const { items: got, more } = readPage(answer.body, page);
    items.push(...got);
    if (!more) {
      return { items, complete: true, error: null };
    }
  }
  return { items, complete: false, error: "page_cap" };
}

/** The Creem API key, trimmed, or "". */
export function creemKey(env) {
  return env && typeof env.CREEM_API_KEY === "string" ? env.CREEM_API_KEY.trim() : "";
}

/** The Mercado Pago access token, trimmed, or "". */
export function mercadoPagoToken(env) {
  return env && typeof env.MP_ACCESS_TOKEN === "string" ? env.MP_ACCESS_TOKEN.trim() : "";
}

/** A Creem page: its `items`, and whether `pagination.next_page` names another. */
function creemPage(body) {
  const items = Array.isArray(body && body.items) ? body.items.filter((x) => x && typeof x === "object") : [];
  const next = body && body.pagination ? body.pagination.next_page : null;
  return { items, more: next !== null && next !== undefined && items.length > 0 };
}

/** A Mercado Pago page: its `results`, and whether `paging.total` runs past it. */
function mercadoPagoPage(body, page) {
  const items = Array.isArray(body && body.results) ? body.results.filter((x) => x && typeof x === "object") : [];
  const total = Number(body && body.paging && body.paging.total);
  const seen = page * RECONCILE_PAGE_SIZE + items.length;
  return { items, more: items.length > 0 && Number.isFinite(total) && seen < total };
}

/**
 * Every Creem subscription the key can see.
 * @param {Object} ctx Run context (with `env`).
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>}
 */
export function listCreemSubscriptions(ctx) {
  const base = creemApiBase(ctx.env);
  return readPages(
    ctx,
    (page) => `${base}/v1/subscriptions/search?page_number=${page + 1}&page_size=${RECONCILE_PAGE_SIZE}`,
    { "x-api-key": creemKey(ctx.env) },
    creemPage
  );
}

/**
 * Every Creem transaction of one product, or of every product when none is named.
 * @param {Object} ctx Run context (with `env`).
 * @param {string|null} productId Creem product id.
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>}
 */
export function listCreemTransactions(ctx, productId) {
  const base = creemApiBase(ctx.env);
  const product = productId ? `&product_id=${encodeURIComponent(productId)}` : "";
  return readPages(
    ctx,
    (page) => `${base}/v1/transactions/search?page_number=${page + 1}&page_size=${RECONCILE_PAGE_SIZE}${product}`,
    { "x-api-key": creemKey(ctx.env) },
    creemPage
  );
}

/**
 * Every Mercado Pago subscription (preapproval) the token can see, oldest first.
 * @param {Object} ctx Run context (with `env`).
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>}
 */
export function listMercadoPagoPreapprovals(ctx) {
  return readPages(
    ctx,
    (page) => `${MP_API_BASE}/preapproval/search?sort=date_created:asc&limit=${RECONCILE_PAGE_SIZE}&offset=${page * RECONCILE_PAGE_SIZE}`,
    { authorization: `Bearer ${mercadoPagoToken(ctx.env)}` },
    mercadoPagoPage
  );
}

/**
 * Mercado Pago's date format for a search bound: ISO with milliseconds and an
 * explicit offset ("yyyy-MM-dd'T'HH:mm:ss.SSSZ" in its reference).
 * @param {number} seconds Unix seconds.
 * @returns {string} e.g. 2026-11-30T09:47:00.000-00:00.
 */
export function mercadoPagoDate(seconds) {
  return new Date(seconds * 1000).toISOString().replace("Z", "-00:00");
}

/**
 * Mercado Pago payments last updated since a moment, oldest update first, so
 * the run can carry on next time from the last one it read.
 * @param {Object} ctx Run context (with `env`, `now`).
 * @param {number} since Unix seconds.
 * @returns {Promise<{items: Object[], complete: boolean, error: string|null}>}
 */
export function listMercadoPagoPayments(ctx, since) {
  const range = `range=date_last_updated&begin_date=${encodeURIComponent(mercadoPagoDate(since))}&end_date=${encodeURIComponent(mercadoPagoDate(ctx.now))}`;
  return readPages(
    ctx,
    (page) => `${MP_API_BASE}/v1/payments/search?sort=date_last_updated&criteria=asc&${range}&limit=${RECONCILE_PAGE_SIZE}&offset=${page * RECONCILE_PAGE_SIZE}`,
    { authorization: `Bearer ${mercadoPagoToken(ctx.env)}` },
    mercadoPagoPage
  );
}
