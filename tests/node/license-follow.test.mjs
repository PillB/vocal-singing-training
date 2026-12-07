// A tab follows the licence the browser stores (QA-76, red-team round 1 of PR #59). Two tabs share the stored
// licence and each holds what it verified in memory. After Bruno signed in in tab B (whose sign-in clears Ana's
// stored licence), tab A followed his session but kept Ana's verified claims, so it was Pro on her plan under his
// name until /v1/me answered, and for the page's life if that failed. This runs the real js/license.js in vm tabs
// over one storage, with a licence signed by a fresh key.
//
// Red-team round 2 (QA-88). Following the stored licence went too far: every write of it, the same token again
// included, dropped the claims and told the listeners "free" before checking again (XT-5); a reload a write set off
// asked the worker again when its clock found the token old, and that answer was a write the other tab heard, so two
// tabs on a clock a day ahead asked the worker hundreds of times a second (XT-2); and a refresh asked before another
// tab cleared the licence wrote it back when its answer came (XT-6).
import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { webcrypto } from "node:crypto";

const require = createRequire(import.meta.url);
const { mintLicense } = require("../helpers/billing.js");
const SRC = readFileSync(new URL("../../js/license.js", import.meta.url), "utf8");
const ORIGIN = "https://pillb.github.io";
const KEY = "vt_license_v1";
const HOUR_S = 3600;

/** A Date whose now is `clock.skewMs` ahead of the machine's, as a device clock set wrong is. */
function skewedDate(clock) {
  const Real = Date;
  return class extends Real {
    constructor(...args) {
      if (args.length) super(...args);
      else super(Real.now() + clock.skewMs);
    }
    static now() {
      return Real.now() + clock.skewMs;
    }
  };
}

/**
 * One tab: the real license.js over `store`, with the storage listener it registers.
 * @param {Map} store Storage shared by the tabs.
 * @param {object} publicKeyJwk The key the licence is checked with.
 * @param {{bus?: Set, fetch?: Function, clock?: {skewMs: number}, verify?: Function}} [opts] `bus`: the tabs on it
 *   hear each other's writes as a browser's storage event (never the writer's own, in a task of their own). `fetch`:
 *   the worker (offline when not given). `clock`: this tab's clock, ahead of the machine's by `skewMs`. `verify`: the
 *   page's SubtleCrypto.prototype.verify (the real one when not given), so a test can hold a signature check.
 */
function tab(store, publicKeyJwk, opts = {}) {
  const heard = [];
  const deliver = (key) => heard.forEach((fn) => fn({ key, storageArea: undefined }));
  const tell = (key) => {
    for (const other of opts.bus || []) if (other !== deliver) setImmediate(() => other(key));
  };
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem(k, v) {
      const was = store.has(k) ? store.get(k) : null;
      store.set(k, String(v));
      if (was !== String(v)) tell(k);
    },
    removeItem(k) {
      if (store.delete(k)) tell(k);
    }
  };
  opts.bus?.add(deliver);
  const win = {
    VT_BILLING_CONFIG: { verification: { apiBaseUrl: "https://entitlements.invalid", publicKeyJwk } },
    location: { origin: ORIGIN, hostname: "pillb.github.io" },
    // license.js pins the page's own SubtleCrypto at load (QA-05).
    crypto: webcrypto,
    SubtleCrypto: opts.verify ? { prototype: { verify: opts.verify, importKey: webcrypto.subtle.importKey } } : webcrypto.subtle.constructor,
    addEventListener: (type, fn) => type === "storage" && heard.push(fn)
  };
  win.window = win;
  const fetch =
    opts.fetch ||
    (async () => {
      throw new TypeError("offline");
    });
  const clockGlobals = opts.clock ? { Date: skewedDate(opts.clock) } : {};
  runInNewContext(
    SRC,
    { window: win, document: {}, localStorage, fetch, Response, crypto: webcrypto, atob, btoa, TextDecoder, TextEncoder, URL, console, setTimeout, clearTimeout, ...clockGlobals },
    { filename: "license.js" }
  );
  const L = win.VTLicense;
  // What this tab's listeners (billing, the header) are told: the plan, or null for free.
  const told = [];
  L.onChange((st) => told.push(st.plan));
  return { L, told, storageEvent: deliver };
}

/**
 * Fifty turns of the event loop: room for something that should not happen (an ask, a call) to show, after what it
 * would follow has been seen. Never a wait for a signature check: webcrypto runs those off the event loop, so a
 * count of turns is not enough on a busy machine (RT3-TM-1); until() waits for one.
 */
const turns = async () => {
  for (let i = 0; i < 50; i += 1) await new Promise((r) => setImmediate(r));
};

/** Wait, a real millisecond at a time, until `cond()` holds; fails after `ms`. */
async function until(cond, ms, what) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 1));
  }
}

/** A stored licence record, as adopt() writes it. */
const record = (token, licenseId = "lic_ana") => JSON.stringify({ licenseId, token, storedAt: new Date().toISOString() });

async function anaIsPro() {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const store = new Map([[KEY, record(lic.token)]]);
  const a = tab(store, lic.publicKeyJwk);
  await a.L.init();
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "control: tab A verified Ana's licence");
  a.told.length = 0;
  return { store, a, lic };
}

test("another tab clears the stored licence: this tab drops the claims it verified, and tells its listeners", async () => {
  const { store, a } = await anaIsPro();
  // Tab B: Bruno signs in, and his sign-in clears Ana's licence from storage.
  store.delete(KEY);
  a.storageEvent(KEY);
  await turns();
  assert.equal(a.L.getClaims(), null, "Bruno's session is not Pro on Ana's licence");
  assert.deepEqual(a.told, [null], "billing and the header are told the licence went");
});

test("following a sign-in, the tab reads the licence again: storage's, not the one it verified", async () => {
  const { store, a } = await anaIsPro();
  // The storage event for the licence is missed (a page in the back-forward cache); the session follow asks.
  store.delete(KEY);
  await a.L.reload();
  assert.equal(a.L.getClaims(), null);
});

test("a licence another tab stored is taken up, and a check that ends late does not bring the old one back", async () => {
  const { store, a, lic } = await anaIsPro();
  const bruno = await lic.sign({ ...lic.claims, sub: "lic_bruno", plan: "pro_yearly" });
  store.set(KEY, record(bruno, "lic_bruno"));
  // The session follow reads it (account.js followLicence), and its check of Bruno's licence is under way.
  const late = a.L.reload();
  // Then cleared again before that check ends: the answer for Bruno's licence is no longer what is stored.
  store.delete(KEY);
  a.storageEvent(KEY);
  await late;
  assert.equal(a.L.getClaims(), null, "the late check does not restore a licence that is gone");
  store.set(KEY, record(bruno, "lic_bruno"));
  a.storageEvent(KEY);
  // Its signature check runs off the event loop (webcrypto): waited for, not counted in turns (RT3-TM-1).
  await until(() => a.L.getClaims()?.plan === "pro_yearly", 2000, "Bruno's stored licence to be verified here too");
});

test("control: a write of another key, or the same licence written again, changes nothing here and tells nobody", async () => {
  const { store, a, lic } = await anaIsPro();
  a.storageEvent("vt_unrelated_v1");
  // Read at once: a reload that drops the claims and checks again ends on the same plan, so only now tells.
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "another key leaves the claims in place");
  // Another tab writes the same token again (adopt() stamps a new storedAt each time).
  store.set(KEY, JSON.stringify({ licenseId: "lic_ana", token: lic.token, storedAt: "2026-11-30T12:00:00.000Z" }));
  a.storageEvent(KEY);
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "the same licence written again leaves the claims in place");
  // The follow run to its end, as the session follow runs it: whatever it was going to tell, it has told.
  await a.L.reload();
  assert.equal(a.L.getClaims()?.plan, "pro_monthly");
  assert.deepEqual(a.told, [], "and nobody is told anything: the header does not repaint");
});

test("a licence another tab refreshed replaces this tab's in one change: Pro never reads as free meanwhile (XT-5)", async () => {
  const { store, a, lic } = await anaIsPro();
  // Tab B's /v1/me answered: the same licence, a new token (a new iat), written over Ana's.
  const fresh = await lic.sign({ ...lic.claims, iat: lic.claims.iat - 60 });
  store.set(KEY, record(fresh));
  a.storageEvent(KEY);
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "while the new token is checked, the verified claims stand");
  // Read at once above, before the check can end; the swap itself is waited for, not counted in turns (RT3-TM-1).
  await until(() => a.L.getClaims()?.iat === lic.claims.iat - 60, 2000, "the new token to be the one verified (control)");
  assert.ok(a.told.length > 0, "control: the listeners heard of the new token");
  assert.ok(!a.told.includes(null), `the listeners never heard "free" (${JSON.stringify(a.told)})`);
});

/** A worker that answers /v1/license with a fresh token, minted on the machine's clock, as the deployed one does. */
function licenceWorker(lic, clock, onAnswer = () => {}) {
  const asked = [];
  const fetch = async () => {
    asked.push(Date.now());
    const now = Math.floor(Date.now() / 1000);
    const token = await lic.sign({ ...lic.claims, iat: now, exp: now + 72 * HOUR_S });
    onAnswer(clock);
    return new Response(JSON.stringify({ ok: true, token }), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, asked };
}

test("a tab that takes up a licence another tab stored does not ask the worker about it, even when its clock finds it old (XT-2)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const clock = { skewMs: 30 * HOUR_S * 1000 };
  const worker = licenceWorker(lic, clock);
  const store = new Map();
  const b = tab(store, lic.publicKeyJwk, { fetch: worker.fetch, clock });
  await turns();
  assert.equal(b.L.getStatus().state, "none", "control: nothing stored when tab B opened");
  // Tab A, a moment ago: the worker answered with a token issued now, 30 h ago by tab B's clock.
  store.set(KEY, record(lic.token, "lic_guest"));
  b.storageEvent(KEY);
  await until(() => b.L.getClaims(), 2000, "tab B to verify the stored licence");
  assert.equal(b.L.needsRefresh(b.L.getClaims()), true, "control: by tab B's clock the licence is old");
  await turns();
  assert.deepEqual(worker.asked, [], "tab A has just had it from the worker: tab B does not ask again");
});

test("two tabs on a clock 30 h ahead of the worker's do not ask it in a loop (XT-2)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const clock = { skewMs: 30 * HOUR_S * 1000 };
  const old = await lic.sign({ ...lic.claims, iat: lic.claims.iat - 26 * HOUR_S });
  const store = new Map([[KEY, record(old, "lic_guest")]]);
  // A loop is cut off after 60 asks, so the test ends whatever the code does.
  let release = null;
  const capped = new Promise((r) => (release = r));
  const worker = licenceWorker(lic, clock);
  const fetch = async (...args) => {
    if (worker.asked.length >= 60) {
      release();
      return new Promise(() => {});
    }
    return worker.fetch(...args);
  };
  const bus = new Set();
  const a = tab(store, lic.publicKeyJwk, { bus, fetch, clock });
  const b = tab(store, lic.publicKeyJwk, { bus, fetch, clock });
  await until(() => worker.asked.length >= 2 && a.L.getClaims() && b.L.getClaims(), 3000, "each tab's ask at load");
  // Ten simulated minutes, a second of them per real millisecond: past the once-a-minute limit many times over.
  const start = worker.asked.length;
  for (let ms = 0; ms < 600; ms += 1) {
    clock.skewMs += 1000;
    await Promise.race([new Promise((r) => setTimeout(r, 1)), capped]);
  }
  assert.equal(start, 2, "control: each tab asked once as it opened, its licence being old");
  assert.equal(worker.asked.length, 2, `no tab asked again: ${worker.asked.length} asks`);
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "control: both tabs are Pro");
  assert.equal(b.L.getClaims()?.plan, "pro_monthly");
});

test("an old licence is asked about at most once a minute in one tab, however often it is checked (XT-2)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const clock = { skewMs: 0 };
  const old = await lic.sign({ ...lic.claims, iat: lic.claims.iat - 30 * HOUR_S });
  const store = new Map([[KEY, record(old, "lic_guest")]]);
  const asked = [];
  const fetch = async () => {
    asked.push(Date.now());
    throw new TypeError("offline");
  };
  const a = tab(store, lic.publicKeyJwk, { fetch, clock });
  await until(() => a.L.getClaims() && asked.length === 1, 2000, "the ask at load");
  for (let i = 0; i < 3; i += 1) {
    await a.L.init();
    await turns();
  }
  assert.equal(asked.length, 1, "checked three more times within the minute: asked once");
  clock.skewMs += 61000;
  await a.L.init();
  await turns();
  assert.equal(asked.length, 2, "control: a minute later it asks again");
  clock.skewMs -= 2 * HOUR_S * 1000;
  await a.L.init();
  await turns();
  assert.equal(asked.length, 3, "a clock set back does not stop the asking");
});

test("a refresh asked before another tab cleared the licence does not write it back when it answers (XT-6)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  // A guest licence issued 30 h ago: the tab asks for a fresh one as it opens.
  const now = Math.floor(Date.now() / 1000);
  const stale = await lic.sign({ ...lic.claims, iat: now - 30 * HOUR_S, exp: now + 40 * HOUR_S });
  const fresh = await lic.sign({ ...lic.claims, iat: now, exp: now + 72 * HOUR_S });
  const store = new Map([[KEY, record(stale, "lic_guest")]]);
  let answer;
  const held = new Promise((r) => (answer = r));
  let asked = 0;
  const fetch = async () => {
    asked += 1;
    if (asked > 1) throw new TypeError("offline");
    await held;
    return new Response(JSON.stringify({ ok: true, token: fresh }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const a = tab(store, lic.publicKeyJwk, { fetch });
  await until(() => asked === 1, 2000, "the refresh to go out");
  // Another tab: an account entitled to nothing signs in, and its answer clears the stored licence.
  store.delete(KEY);
  a.storageEvent(KEY);
  await turns();
  assert.equal(a.L.getClaims(), null, "control: this tab followed the clear");
  answer();
  // Until the refresh asked at load has ended: a second ask is "busy" while it is out. (A later ask finds nothing
  // stored, or, had the late answer been written back, asks once more and is told the worker is offline.)
  const end = Date.now() + 2000;
  while ((await a.L.refresh()).reason === "busy") {
    assert.ok(Date.now() < end, "the refresh asked at load ends");
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal(store.has(KEY), false, "the late answer does not write back the licence another tab cleared");
  assert.equal(asked, 1, "control: only the refresh asked at load reached the worker");
  assert.equal(a.L.getClaims(), null, "nor is it this tab's Pro");
});

test("control: a refresh nobody overtook keeps and stores its answer", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const now = Math.floor(Date.now() / 1000);
  const stale = await lic.sign({ ...lic.claims, iat: now - 30 * HOUR_S, exp: now + 40 * HOUR_S });
  const fresh = await lic.sign({ ...lic.claims, iat: now, exp: now + 72 * HOUR_S });
  const store = new Map([[KEY, record(stale, "lic_guest")]]);
  const fetch = async () => new Response(JSON.stringify({ ok: true, token: fresh }), { status: 200, headers: { "content-type": "application/json" } });
  const a = tab(store, lic.publicKeyJwk, { fetch });
  await until(() => a.L.getClaims()?.iat === now, 2000, "the fresh token to be kept");
  assert.equal(JSON.parse(store.get(KEY)).token, fresh, "and stored");
});

test("Salir while the stored licence is still being checked at load leaves the page free: the check's answer is dropped (QA-88, SM-ACC-08)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const store = new Map([[KEY, record(lic.token)]]);
  // The signature check the page starts as it loads is held until the learner has pressed Salir.
  let release;
  const held = new Promise((r) => (release = r));
  let answered = 0;
  const verify = async (...args) => {
    await held;
    const ok = await webcrypto.subtle.verify(...args);
    answered += 1;
    return ok;
  };
  const a = tab(store, lic.publicKeyJwk, { verify });
  assert.equal(a.L.getStatus().state, "checking", "control: the check started at load is still out");
  // Salir: account.js forget() clears the licence through VTLicense.clear().
  a.L.clear();
  assert.deepEqual(a.told, [null], "control: Salir tells billing and the header the licence went");
  release();
  // The check has answered. What is left of it runs in the same turn (no network, no timer), before this poll's next one.
  await until(() => answered === 1, 2000, "the check started at load to answer");
  assert.equal(a.L.getClaims(), null, "its answer does not make the signed-out page Pro on the licence Salir removed");
  assert.equal(a.L.getStatus().state, "none");
  assert.deepEqual(a.told, [null], "and nobody is told Pro again");
});

/*
 * Red-team round 3 (QA-91). keep() moves the generation counter too, so a refresh of the old licence answered after
 * a purchase was kept in the same tab is dropped (RT3-TM-2: no test held that half of XT-6's fix). And a purchase
 * claim stopped while the licence it was answered with is being checked keeps nothing (RT3-XT-1: the sign-out was
 * checked only before that check).
 */

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

test("a licence kept while the old one's refresh is out stays: the refresh's late answer does not replace it (RT3-TM-2)", async () => {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const now = Math.floor(Date.now() / 1000);
  // A guest's licence issued 30 h ago: the tab asks the worker for a fresh one as it opens.
  const old = await lic.sign({ ...lic.claims, sub: "lic_old", iat: now - 30 * HOUR_S, exp: now + 40 * HOUR_S });
  const bought = await lic.sign({ ...lic.claims, sub: "lic_bought", plan: "pro_yearly", iat: now, exp: now + 72 * HOUR_S });
  const store = new Map([[KEY, record(old, "lic_old")]]);
  let answer;
  const held = new Promise((r) => (answer = r));
  const asked = [];
  // The worker answers each licence id with that licence's own fresh token, once the test lets it.
  const fetch = async (url, init) => {
    const { licenseId } = JSON.parse(init.body);
    asked.push(licenseId);
    await held;
    return json({ ok: true, token: await lic.sign({ ...lic.claims, sub: licenseId, iat: now, exp: now + 72 * HOUR_S }) });
  };
  let checked = 0;
  const verify = async (...args) => {
    const ok = await webcrypto.subtle.verify(...args);
    checked += 1;
    return ok;
  };
  const a = tab(store, lic.publicKeyJwk, { fetch, verify });
  await until(() => asked.length === 1, 2000, "the old licence's refresh to go out");
  assert.deepEqual(asked, ["lic_old"], "control: the refresh asks about the old licence");
  // Meanwhile the checkout's claim answers, and the purchase is kept (VTLicense.claim and VTAccount.adopt keep it so).
  assert.equal((await a.L.adopt(bought, "lic_bought"))?.plan, "pro_yearly", "control: the purchase is kept");
  const seen = checked;
  answer();
  // The refresh's answer has been checked; what is left of it runs before this poll's next turn (no network, no timer).
  await until(() => checked === seen + 1, 2000, "the old licence's fresh token to be checked");
  assert.equal(JSON.parse(store.get(KEY)).licenseId, "lic_bought", "the old licence's answer is not stored over the purchase");
  assert.equal(a.L.getClaims()?.plan, "pro_yearly", "nor does it replace the purchase's claims here");
  assert.deepEqual(asked, ["lic_old"], "control: only the refresh asked at load reached the worker");
});

for (const stopped of [true, false]) {
  test(
    stopped
      ? "a purchase claim stopped while its answer's licence is being checked keeps nothing (RT3-XT-1)"
      : "control: a purchase claim nobody stops keeps and stores the licence it was answered with",
    async () => {
      const lic = await mintLicense({ origin: ORIGIN, plan: "pro_yearly", provider: "creem" });
      const store = new Map();
      let release;
      const held = new Promise((r) => (release = r));
      let reached;
      const checking = new Promise((r) => (reached = r));
      // The licence the claim is answered with is checked; that check is held until the test lets it end.
      const verify = async (...args) => {
        reached();
        await held;
        return webcrypto.subtle.verify(...args);
      };
      const fetch = async () => json({ ok: true, token: lic.token, licenseId: "lic_bought" });
      const a = tab(store, lic.publicKeyJwk, { fetch, verify });
      const claiming = a.L.claim({ provider: "creem", sessionId: "ch_rt3" });
      await checking;
      // The learner signs out in another tab, which drops the purchase record; this tab hears it go and stops its
      // claims (js/billing.js followDroppedClaim).
      if (stopped) a.L.cancelClaims();
      release();
      const res = await claiming;
      if (stopped) {
        assert.equal(res.ok, false, "the claim reports no licence, so billing records no purchase");
        assert.equal(store.has(KEY), false, "no licence is stored for whoever uses the browser next");
        assert.equal(a.L.getClaims(), null, "nor is this signed-out tab Pro");
      } else {
        assert.equal(res.ok, true);
        assert.equal(JSON.parse(store.get(KEY) || "null")?.licenseId, "lic_bought");
        assert.equal(a.L.getClaims()?.plan, "pro_yearly");
      }
    }
  );
}
