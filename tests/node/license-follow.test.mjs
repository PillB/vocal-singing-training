// A tab follows the licence the browser stores (QA-76, red-team round 1 of PR #59). Two tabs share the stored
// licence and each holds what it verified in memory. After Bruno signed in in tab B (whose sign-in clears Ana's
// stored licence), tab A followed his session but kept Ana's verified claims, so it was Pro on her plan under his
// name until /v1/me answered, and for the page's life if that failed. This runs the real js/license.js in two vm
// tabs over one storage, with a licence signed by a fresh key.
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

/** One tab: the real license.js over `store`, offline to the worker, with the storage listener it registers. */
function tab(store, publicKeyJwk) {
  const heard = [];
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const win = {
    VT_BILLING_CONFIG: { verification: { apiBaseUrl: "https://entitlements.invalid", publicKeyJwk } },
    location: { origin: ORIGIN, hostname: "pillb.github.io" },
    // license.js pins the page's own SubtleCrypto at load (QA-05).
    crypto: webcrypto,
    SubtleCrypto: webcrypto.subtle.constructor,
    addEventListener: (type, fn) => type === "storage" && heard.push(fn)
  };
  win.window = win;
  const fetch = async () => {
    throw new TypeError("offline");
  };
  runInNewContext(SRC, { window: win, document: {}, localStorage, fetch, crypto: webcrypto, atob, btoa, TextDecoder, TextEncoder, URL, console, setTimeout, clearTimeout }, { filename: "license.js" });
  return { L: win.VTLicense, storageEvent: (key) => heard.forEach((fn) => fn({ key, storageArea: undefined })) };
}

const turns = async () => {
  for (let i = 0; i < 50; i += 1) await new Promise((r) => setImmediate(r));
};

async function anaIsPro() {
  const lic = await mintLicense({ origin: ORIGIN, plan: "pro_monthly" });
  const store = new Map([[KEY, JSON.stringify({ licenseId: "lic_ana", token: lic.token, storedAt: new Date().toISOString() })]]);
  const a = tab(store, lic.publicKeyJwk);
  await a.L.init();
  assert.equal(a.L.getClaims()?.plan, "pro_monthly", "control: tab A verified Ana's licence");
  return { store, a, lic };
}

test("another tab clears the stored licence: this tab drops the claims it verified", async () => {
  const { store, a } = await anaIsPro();
  // Tab B: Bruno signs in, and his sign-in clears Ana's licence from storage.
  store.delete(KEY);
  a.storageEvent(KEY);
  await turns();
  assert.equal(a.L.getClaims(), null, "Bruno's session is not Pro on Ana's licence");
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
  store.set(KEY, JSON.stringify({ licenseId: "lic_bruno", token: bruno, storedAt: new Date().toISOString() }));
  a.storageEvent(KEY);
  // Then cleared again before that check ends: the answer for Bruno's licence is no longer what is stored.
  store.delete(KEY);
  a.storageEvent(KEY);
  await turns();
  assert.equal(a.L.getClaims(), null, "the late check does not restore a licence that is gone");
  store.set(KEY, JSON.stringify({ licenseId: "lic_bruno", token: bruno, storedAt: new Date().toISOString() }));
  a.storageEvent(KEY);
  await turns();
  assert.equal(a.L.getClaims()?.plan, "pro_yearly", "Bruno's stored licence is verified here too");
});

test("control: with nothing changed in storage, the verified licence stays", async () => {
  const { a } = await anaIsPro();
  a.storageEvent("vt_unrelated_v1");
  await turns();
  assert.equal(a.L.getClaims()?.plan, "pro_monthly");
});
