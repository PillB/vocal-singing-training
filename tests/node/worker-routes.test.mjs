/**
 * The scheduled check that every /v1 route the site calls exists on the live worker.
 *
 * Goal: a worker behind main is reported, by name of the route it lacks, from the
 * scheduled health ping, and asking costs the worker no write. Wrong behaviour,
 * as seen on 2026-12-01: production answered /v1/health 200 and the ping would
 * have stayed green while /v1/events, /v1/reports/mine and /v1/geo answered 404.
 *
 * Each claim is checked against both models: main's own router (must pass, and
 * write nothing) and the same router with a route taken away (must fail, naming it).
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { missingRoutes, routesIn, siteRoutes, siteScripts } from "../../qa/worker-routes.mjs";
import { shippedScripts } from "../../qa/promise-scan.mjs";
import { handleRequest } from "../../workers/entitlements/src/index.js";
import { createAccountEnv } from "../../workers/entitlements/test/fixtures.mjs";

const ROOT = ".";
const run = promisify(execFile);

/** Main's worker with production's policy vars, counting every write it makes. */
function mainWorker({ without = [] } = {}) {
  const env = createAccountEnv({ EVENTS_ENABLED: "true", REPORTS_ENABLED: "true", TRIAL_DAYS: "7", SITE_ORIGIN: "https://pillb.github.io" });
  const writes = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = (sql) => {
    if (/^\s*(insert|update|delete|replace)\b/i.test(sql)) writes.push(sql.trim().slice(0, 80));
    return prepare(sql);
  };
  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    if (without.includes(pathname)) return new Response('{"ok":false,"reason":"not_found"}', { status: 404 });
    return handleRequest(new Request(url, { method: init.method || "GET" }), env);
  };
  return { env, writes, fetchImpl };
}

test("the scanner reads the same scripts the site ships as the promise scan does", () => {
  const mine = siteScripts(ROOT);
  const theirs = shippedScripts(ROOT);
  // The promise scan also keeps speculation rules (JSON, never fetched from): the only files it may have over this one.
  const extra = Object.keys(theirs).filter((f) => !(f in mine) && !theirs[f].startsWith('"'));
  assert.deepEqual(Object.keys(mine).filter((f) => !(f in theirs)), []);
  assert.deepEqual(extra, []);
  assert.ok(Object.keys(mine).length > 40, "control: the scripts are found");
});

test("a route is read from a string, a template after its base, and not from a comment or a path built at run time", () => {
  const source = [
    'fetch(base + "/v1/me/trial", { method: "POST" });',
    "const res = await fetch(`${base}/v1/geo`);",
    "// GET /v1/only-in-a-comment answers from the edge",
    "fetch(`${api}/v1/admin/${name}`);",
    "fetch('/v1/claim?x=1');"
  ].join("\n");
  assert.deepEqual(routesIn(source).sort(), ["/v1/claim", "/v1/geo", "/v1/me/trial"]);
});

test("the site's routes include the ones production lacked on 2026-12-01, and checkout", () => {
  const routes = siteRoutes(ROOT);
  for (const r of ["/v1/events", "/v1/reports/mine", "/v1/geo", "/v1/me/checkout", "/v1/me", "/v1/health"]) assert.ok(routes.includes(r), `${r} is not among ${routes.join(" ")}`);
  assert.ok(routes.every((r) => /^\/v1\/[\w./-]*[\w]$/.test(r)), routes.join(" "));
});

test("main's worker answers every route the site calls, anonymously, and writes nothing for it", async () => {
  const worker = mainWorker();
  const routes = siteRoutes(ROOT);
  // Production's database has its schema: ensureSchema() writes it once per database and schema, on whatever
  // request comes first. Made here by a first request, so what is counted below is the probe's own writing.
  await handleRequest(new Request("https://w.test/v1/me"), worker.env);
  assert.ok(worker.writes.length > 0, "control: the write counter sees the schema being written");
  worker.writes.length = 0;
  worker.env.ENTITLEMENTS.writes = 0;
  assert.deepEqual(await missingRoutes("https://w.test", routes, { fetchImpl: worker.fetchImpl }), []);
  assert.deepEqual(worker.writes, [], "an anonymous GET wrote to D1: the probe would spend the worker's write budget");
  assert.equal(worker.env.ENTITLEMENTS.writes, 0, "an anonymous GET wrote to KV, whose free plan allows 1,000 writes a day");
});

test("a worker without a route the site calls is reported by that route; one that does not answer, by every route", async () => {
  const behind = mainWorker({ without: ["/v1/events", "/v1/geo"] });
  assert.deepEqual(await missingRoutes("https://w.test", siteRoutes(ROOT), { fetchImpl: behind.fetchImpl }), [
    { route: "/v1/events", status: 404 },
    { route: "/v1/geo", status: 404 }
  ]);
  const down = await missingRoutes("https://w.test", ["/v1/me", "/v1/geo"], { fetchImpl: async () => { throw new TypeError("fetch failed"); } });
  assert.deepEqual(down.map((m) => m.route), ["/v1/me", "/v1/geo"]);
  assert.match(String(down[0].status), /no answer/);
});

/** The run block of the workflow step named `name`, as the runner would see it. */
function stepScript(name) {
  const text = readFileSync(".github/workflows/health-ping.yml", "utf8");
  const at = text.indexOf(`- name: ${name}`);
  assert.ok(at >= 0, `no step called ${name}`);
  const rest = text.slice(at + 1);
  const next = rest.search(/\n {6}- (?:name|uses): /);
  const body = next === -1 ? rest : rest.slice(0, next);
  const block = /\n {8}run: \|\n([\s\S]*)$/.exec(body);
  assert.ok(block, "the step has a run block");
  return block[1].split("\n").map((l) => l.replace(/^ {10}/, "")).join("\n");
}

/** Serve main's worker over HTTP (minus `without`), run the workflow's probe step against it, and read its outputs. */
async function probeStep(without, { health } = {}) {
  const worker = mainWorker({ without });
  const server = createServer(async (req, res) => {
    const answer = health && req.url.startsWith("/v1/health")
      ? new Response(JSON.stringify(health), { status: 200 })
      : await worker.fetchImpl(`http://w.test${req.url}`, { method: req.method });
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(await answer.text());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  // The step writes body.json and curl.err where it runs: a checkout of its own, as on the runner, here a
  // folder whose qa/ is this repository's (the check finds the site from its own real path).
  const work = mkdtempSync(join(tmpdir(), "routes-"));
  symlinkSync(resolve("qa"), join(work, "qa"));
  const out = join(work, "out");
  try {
    await run("bash", ["-c", stepScript("Probe /v1/health?probe=1")], {
      cwd: work, env: { ...process.env, BASE: `http://127.0.0.1:${server.address().port}`, GITHUB_OUTPUT: out }
    });
  } finally {
    server.close();
  }
  assert.ok(readdirSync(work).includes("body.json"), "control: the step ran where it was put");
  const text = readFileSync(out, "utf8");
  return { ok: /^ok=(\w+)$/m.exec(text)?.[1], detail: /detail<<PROBE_EOF\n([\s\S]*?)\nPROBE_EOF/.exec(text)?.[1] || "" };
}

test("the scheduled probe goes red, naming the route, for a worker behind the site, and stays green on main's", async () => {
  const behind = await probeStep(["/v1/reports/mine"]);
  assert.equal(behind.ok, "false", behind.detail);
  assert.match(behind.detail, /behind the site[\s\S]*\/v1\/reports\/mine \(404\)/);
  const current = await probeStep([]);
  assert.equal(current.ok, "true", current.detail);
  assert.match(current.detail, /db and kv both answered, writes: \w+, commit: not stamped\. All \d+ routes the site calls answered/);
});

// Production's own /v1/health body on 2026-12-01, verbatim: a worker so old it has no `?probe=1`, no sourceSha
// and no eventsEnabled. The step used to stop at "the body does not say everything is working" and never ask the
// routes, so the issue said nothing of the 12 the site was missing (found in review by the audit thread).
const PRODUCTION_HEALTH = { ok: true, stripeConfigured: false, mercadopagoConfigured: false, signingKeyConfigured: true, accountsConfigured: true, authMethods: { email: false, google: true, googleClientId: "636631700114-g30d6j9nu6khf0k0in0ei0jjct4ki6bc.apps.googleusercontent.com", trialDays: 30 }, siteOrigin: "https://pillb.github.io" };

test("a worker too old to probe still has its missing routes named in the alert", async () => {
  const old = await probeStep(["/v1/events", "/v1/geo", "/v1/reports/mine"], { health: PRODUCTION_HEALTH });
  assert.equal(old.ok, "false", old.detail);
  assert.match(old.detail, /does not say everything is working/, "the probe's own finding is still reported");
  assert.match(old.detail, /\/v1\/events \(404\)[\s\S]*\/v1\/geo \(404\)[\s\S]*\/v1\/reports\/mine \(404\)/, old.detail);
  // Control: the same old answer with every route present names no route.
  const routesThere = await probeStep([], { health: PRODUCTION_HEALTH });
  assert.equal(routesThere.ok, "false");
  assert.doesNotMatch(routesThere.detail, /\(404\)/, routesThere.detail);
});
