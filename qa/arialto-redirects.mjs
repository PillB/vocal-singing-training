/**
 * The app's other addresses forward to https://arialto.com (docs/55, "After the move"):
 * www.arialto.com, arialto.app and www.arialto.app answer 301 to the same path and query there.
 *
 * Cloudflare's Single Redirects run only on proxied traffic, so each of those hosts needs a DNS
 * record, and the documented placeholder is a proxied AAAA to 100:: (the discard prefix). A host
 * that already has a record keeps it: this never edits or deletes a record. The rule is one entry of
 * the zone's http_request_dynamic_redirect entrypoint, found by its `ref`; every other rule there is
 * kept as it was, so a second run changes nothing.
 *
 * Run from the operator's Mac with a day token in the environment (vt-arialto-cutover.sh):
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node qa/arialto-redirects.mjs [--check]
 * Token: Zone Read, DNS Edit and Single Redirect Edit on arialto.com and arialto.app.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SITE = "https://arialto.com";
export const PHASE = "http_request_dynamic_redirect";
export const REDIRECTS = Object.freeze([
  { zone: "arialto.com", hosts: ["www.arialto.com"], ref: "arialto_www_to_site" },
  { zone: "arialto.app", hosts: ["arialto.app", "www.arialto.app"], ref: "arialto_app_to_site" }
]);
const API = "https://api.cloudflare.com/client/v4";
const RULE_FIELDS = ["ref", "description", "expression", "action", "action_parameters", "enabled", "logging"];

/** The rule sending `hosts` to the same path on the site, query kept, as a permanent move. */
export function redirectRule(hosts, ref) {
  const set = hosts.map((h) => `"${h}"`).join(" ");
  return {
    ref,
    description: `Forward ${hosts.join(", ")} to ${SITE} (docs/55)`,
    expression: `(http.host in {${set}})`,
    action: "redirect",
    action_parameters: { from_value: { status_code: 301, preserve_query_string: true, target_url: { expression: `concat("${SITE}", http.request.uri.path)` } } },
    enabled: true
  };
}

/** The entrypoint's rules with ours in place of any rule with its ref; the others as they were. */
export function mergeRules(existing, ours) {
  const keep = (existing || []).filter((r) => r.ref !== ours.ref).map((r) => Object.fromEntries(RULE_FIELDS.filter((k) => k in r).map((k) => [k, r[k]])));
  return [...keep, ours];
}

/** The placeholder records to create: one per host that has no record of any type yet. */
export function plannedRecords(hosts, existingByHost) {
  return hosts.filter((h) => !(existingByHost[h] || []).length).map((name) => ({ type: "AAAA", name, content: "100::", proxied: true, ttl: 1, comment: `placeholder: redirected to ${SITE} (docs/55)` }));
}

/** Why a zone cannot be used: not found, in another account, or not active yet. */
export function zoneProblem(zones, name, accountId) {
  const zone = (zones || []).find((z) => z.name === name);
  if (!zone) return `${name} is not a zone this token can read`;
  if (zone.account?.id !== accountId) return `${name} is in another Cloudflare account`;
  if (zone.status !== "active") return `${name} is ${zone.status}, not active yet`;
  return "";
}

function client(token, fetchImpl) {
  return async (method, path, body) => {
    const response = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(20000)
    });
    const json = await response.json().catch(() => null);
    if (method === "GET" && response.status === 404) return null;
    if (!response.ok || json?.success !== true) throw new Error(`Cloudflare answered ${response.status} to ${method} ${path.split("?")[0]}: ${(json?.errors || []).map((e) => e.message).join("; ") || "no detail"}`);
    return json.result;
  };
}

async function zoneId(api, name, accountId) {
  const zones = await api("GET", `/zones?name=${encodeURIComponent(name)}`);
  const problem = zoneProblem(zones, name, accountId);
  if (problem) throw new Error(problem);
  return zones.find((z) => z.name === name).id;
}

async function ensureRecords(api, zid, hosts) {
  const existing = {};
  for (const host of hosts) existing[host] = (await api("GET", `/zones/${zid}/dns_records?name=${encodeURIComponent(host)}`)) || [];
  const planned = plannedRecords(hosts, existing);
  for (const record of planned) await api("POST", `/zones/${zid}/dns_records`, record);
  return { created: planned.map((r) => r.name), kept: hosts.filter((h) => !planned.some((r) => r.name === h)) };
}

async function ensureRule(api, zid, entry) {
  const current = await api("GET", `/zones/${zid}/rulesets/phases/${PHASE}/entrypoint`);
  const ours = redirectRule(entry.hosts, entry.ref);
  const rules = mergeRules(current?.rules, ours);
  await api("PUT", `/zones/${zid}/rulesets/phases/${PHASE}/entrypoint`, { rules });
  return rules.length;
}

/** Sets up every redirect; returns what it did per zone. Throws before any write if a zone is unusable. */
export async function setUp({ token, accountId, fetchImpl = fetch }) {
  if (!token || !/^[0-9a-f]{32}$/.test(accountId || "")) throw new Error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.");
  const api = client(token, fetchImpl);
  const ids = [];
  for (const entry of REDIRECTS) ids.push(await zoneId(api, entry.zone, accountId));
  const done = [];
  for (const [i, entry] of REDIRECTS.entries()) {
    const records = await ensureRecords(api, ids[i], entry.hosts);
    const rules = await ensureRule(api, ids[i], entry);
    done.push({ zone: entry.zone, ...records, rules });
  }
  return done;
}

/** Where each host answers for a sample path: [{host, status, location, ok}]. */
export async function verify({ fetchImpl = fetch } = {}) {
  const out = [];
  for (const host of REDIRECTS.flatMap((e) => e.hosts)) {
    const want = `${SITE}/moved/check?from=${encodeURIComponent(host)}`;
    let status = 0, location = "";
    try {
      const r = await fetchImpl(`https://${host}/moved/check?from=${encodeURIComponent(host)}`, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(20000) });
      status = r.status;
      location = r.headers.get("location") || "";
    } catch (error) {
      location = `no answer (${error.cause?.code || error.message})`;
    }
    out.push({ host, status, location, ok: status === 301 && location === want });
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const checkOnly = process.argv.includes("--check");
  try {
    if (!checkOnly) for (const z of await setUp({ token: process.env.CLOUDFLARE_API_TOKEN, accountId: process.env.CLOUDFLARE_ACCOUNT_ID })) {
      console.log(`${z.zone}: records created ${z.created.join(", ") || "none"}; kept ${z.kept.join(", ") || "none"}; ${z.rules} redirect rule(s) in the zone`);
    }
    const checks = await verify();
    for (const c of checks) console.log(`${c.ok ? "ok  " : "??  "} https://${c.host}/… -> ${c.status || "-"} ${c.location}`);
    if (!checks.every((c) => c.ok)) {
      console.log("Not every address forwards yet. A new zone's certificate can take up to 15 minutes; run this again then.");
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
