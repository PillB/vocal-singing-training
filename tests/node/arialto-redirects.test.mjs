// The app's other addresses forward to arialto.com (qa/arialto-redirects.mjs, docs/55 "After the move").
// Goal behaviour: www.arialto.com, arialto.app and www.arialto.app answer 301 to the same path and
// query on https://arialto.com; a host that already has a DNS record keeps it; every other redirect
// rule in a zone stays as it was; a second run changes nothing; a zone in another account, or not
// active yet, stops everything before the first write. The wrong behaviours modelled: a redirect to
// the home that drops the path, a temporary (302) move, a rule that replaces the zone's other rules,
// a duplicate record or rule on a second run, and a write into a zone the deploy was not meant for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REDIRECTS, SITE, redirectRule, mergeRules, plannedRecords, zoneProblem, setUp, verify } from "../../qa/arialto-redirects.mjs";

const ACCOUNT = "a".repeat(32);

/** An in-memory Cloudflare: zones, DNS records and redirect entrypoints, with a log of every write. */
function fakeCloudflare({ zones, records = {}, rules = {} }) {
  const writes = [];
  const reply = (status, result) => ({ ok: status < 300, status, json: async () => (status < 300 ? { success: true, result } : { success: false, errors: [{ message: "nope" }] }) });
  const impl = async (url, init) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.replace("/client/v4", "");
    const method = init.method;
    assert.match(init.headers.Authorization, /^Bearer t0ken$/);
    if (method === "GET" && path === "/zones") return reply(200, zones.filter((z) => z.name === searchParams.get("name")));
    const m = path.match(/^\/zones\/([^/]+)\/(dns_records|rulesets\/phases\/http_request_dynamic_redirect\/entrypoint)$/);
    if (!m) return reply(404, null);
    const [, zid, what] = m;
    if (what === "dns_records" && method === "GET") return reply(200, (records[zid] || []).filter((r) => r.name === searchParams.get("name")));
    if (what === "dns_records" && method === "POST") { const body = JSON.parse(init.body); (records[zid] ||= []).push(body); writes.push(["record", zid, body.name]); return reply(200, body); }
    if (method === "GET") return rules[zid] ? reply(200, { id: "rs", version: "3", rules: rules[zid] }) : reply(404, null);
    if (method === "PUT") { const body = JSON.parse(init.body); rules[zid] = body.rules.map((r, i) => ({ ...r, id: `r${i}`, version: "1", last_updated: "now" })); writes.push(["rules", zid, body.rules.length]); return reply(200, { rules: rules[zid] }); }
    return reply(405, null);
  };
  return { impl, writes, records, rules };
}

const ZONES = [
  { id: "z-com", name: "arialto.com", status: "active", account: { id: ACCOUNT } },
  { id: "z-app", name: "arialto.app", status: "active", account: { id: ACCOUNT } }
];

test("each other address forwards permanently to the same path on the site, query kept", () => {
  const rule = redirectRule(["arialto.app", "www.arialto.app"], "arialto_app_to_site");
  assert.equal(rule.expression, '(http.host in {"arialto.app" "www.arialto.app"})');
  assert.equal(rule.action, "redirect");
  assert.deepEqual(rule.action_parameters.from_value, { status_code: 301, preserve_query_string: true, target_url: { expression: `concat("${SITE}", http.request.uri.path)` } });
  assert.deepEqual(REDIRECTS.flatMap((r) => r.hosts).sort(), ["arialto.app", "www.arialto.app", "www.arialto.com"], "the apex arialto.com is the site and api.arialto.com the server: neither is redirected");
  assert.deepEqual(REDIRECTS.map((r) => r.zone), ["arialto.com", "arialto.app"]);
});

test("the zone's other rules stay as they were; ours replaces only itself", () => {
  const other = { id: "x1", version: "2", last_updated: "t", ref: "someone_else", expression: "true", action: "redirect", action_parameters: { a: 1 }, enabled: false };
  const stale = { id: "x2", ref: "arialto_www_to_site", expression: "old", action: "redirect" };
  const ours = redirectRule(["www.arialto.com"], "arialto_www_to_site");
  const merged = mergeRules([other, stale], ours);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], { ref: "someone_else", expression: "true", action: "redirect", action_parameters: { a: 1 }, enabled: false }, "kept, without the fields Cloudflare refuses on a write");
  assert.deepEqual(merged[1], ours);
  assert.deepEqual(mergeRules(undefined, ours), [ours]);
});

test("a host that already has a record keeps it; only a bare host gets the proxied placeholder", () => {
  const planned = plannedRecords(["arialto.app", "www.arialto.app"], { "arialto.app": [{ type: "A", content: "192.0.2.1" }] });
  assert.deepEqual(planned.map((r) => [r.name, r.type, r.content, r.proxied]), [["www.arialto.app", "AAAA", "100::", true]]);
});

test("a zone that is missing, in another account or not active yet stops it", () => {
  assert.equal(zoneProblem(ZONES, "arialto.com", ACCOUNT), "");
  assert.match(zoneProblem(ZONES, "arialto.net", ACCOUNT), /not a zone this token can read/);
  assert.match(zoneProblem([{ ...ZONES[0], account: { id: "b".repeat(32) } }], "arialto.com", ACCOUNT), /another Cloudflare account/);
  assert.match(zoneProblem([{ ...ZONES[0], status: "pending" }], "arialto.com", ACCOUNT), /pending, not active yet/);
});

test("set up from nothing, then again: the second run writes the same rules and no new record", async () => {
  const cf = fakeCloudflare({ zones: ZONES, rules: { "z-com": [{ id: "k", ref: "keep_me", expression: "true", action: "block" }] } });
  const first = await setUp({ token: "t0ken", accountId: ACCOUNT, fetchImpl: cf.impl });
  assert.deepEqual(first.map((z) => [z.zone, z.created, z.rules]), [["arialto.com", ["www.arialto.com"], 2], ["arialto.app", ["arialto.app", "www.arialto.app"], 1]]);
  assert.deepEqual(cf.rules["z-com"].map((r) => r.ref), ["keep_me", "arialto_www_to_site"]);
  const second = await setUp({ token: "t0ken", accountId: ACCOUNT, fetchImpl: cf.impl });
  assert.deepEqual(second.map((z) => [z.created, z.rules]), [[[], 2], [[], 1]]);
  assert.equal(cf.records["z-app"].length, 2, "no duplicate record");
  assert.equal(cf.writes.filter((w) => w[0] === "record").length, 3);
});

test("nothing is written when any zone is unusable, even if the first one is fine", async () => {
  const cf = fakeCloudflare({ zones: [ZONES[0], { ...ZONES[1], status: "pending" }] });
  await assert.rejects(setUp({ token: "t0ken", accountId: ACCOUNT, fetchImpl: cf.impl }), /arialto\.app is pending/);
  assert.deepEqual(cf.writes, []);
  await assert.rejects(setUp({ token: "", accountId: ACCOUNT, fetchImpl: cf.impl }), /CLOUDFLARE_API_TOKEN/);
  await assert.rejects(setUp({ token: "t0ken", accountId: "nope", fetchImpl: cf.impl }), /CLOUDFLARE_ACCOUNT_ID/);
});

test("the check passes only on a 301 to the same path and query on the site", async () => {
  const answer = (status, location) => async () => ({ status, headers: { get: (h) => (h === "location" ? location : null) } });
  const same = async (url) => ({ status: 301, headers: { get: () => `${SITE}${new URL(url).pathname}${new URL(url).search}` } });
  assert.ok((await verify({ fetchImpl: same })).every((c) => c.ok));
  for (const [label, impl] of [
    ["temporary", async (url) => ({ ...(await same(url)), status: 302 })],
    ["to the home", answer(301, `${SITE}/`)],
    ["query dropped", async (url) => ({ status: 301, headers: { get: () => `${SITE}${new URL(url).pathname}` } })],
    ["no answer", async () => { throw new Error("getaddrinfo ENOTFOUND"); }]
  ]) assert.ok((await verify({ fetchImpl: impl })).every((c) => !c.ok), label);
});
