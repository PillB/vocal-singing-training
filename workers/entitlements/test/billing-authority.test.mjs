/**
 * issue61: holding a licence is Pro access, not the authority to manage the
 * payer's subscription.
 *
 * The defect (reproduced on b791748 and on main 1421c88): `/v1/me/link`
 * linked a bare licence id (a bearer secret that can be copied, shared or
 * leaked) to whichever signed-in account sent it first, and
 * `/v1/me/billing-portal` then asked Creem for the portal of the customer
 * behind ANY linked licence. A different verified account holding a copied
 * licence got the payer's billing portal (cancel, change card, invoices,
 * customer data), and the payer, linking later, was refused 409.
 *
 * The oracle is what leaves the worker (whether Creem's portal endpoint is
 * called at all, and for which customer) and who ends up holding the licence.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  NOW, call, completedCheckout, creemFake, deliver, freshEnv, link, linkedLicences, me, portal, req, signIn
} from "./checkout-attempt-kit.mjs";

/** A payment-link purchase (no account, no request_id), and the licence the payer's browser claims for it. */
async function anonymousPurchase(env, creem, email) {
  assert.equal(await deliver(env, "evt_anon", "checkout.completed",
    completedCheckout({ checkoutId: "ch_link", requestId: null, n: 7, email, customerId: "cust_payer", now: NOW + 10 }), NOW + 10), 200);
  const claimed = await call(req("POST", "/v1/claim", { body: { provider: "creem", sessionId: "ch_link" } }), env, { now: NOW + 12 });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  assert.ok(claimed.body.licenseId, "the payer's browser holds the licence");
  return claimed.body.licenseId;
}

test("BA1 a different verified account holding the payer's licence gets no billing portal, and Creem is never asked", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const other = await signIn(env, creem, "other@example.test", NOW + 20);

  const linked = await link(env, other, { licenseId }, NOW + 30);
  assert.equal(linked.status, 200, "holding the licence still gives Pro access");
  const opened = await portal(env, creem, other, NOW + 40);
  assert.deepEqual([opened.status, opened.body.reason], [403, "payer_unverified"], JSON.stringify(opened.body));
  assert.equal(opened.body.url, undefined);
  assert.equal(creem.portals().length, 0, "no portal was requested for the payer's customer");
});

test("BA2 the payer, signed in with the address they paid with, takes the licence back and reaches their own portal", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const other = await signIn(env, creem, "other@example.test", NOW + 20);
  assert.equal((await link(env, other, { licenseId }, NOW + 30)).status, 200);

  const payer = await signIn(env, creem, "payer@example.test", NOW + 50);
  const claimed = await link(env, payer, { licenseId }, NOW + 60);
  assert.equal(claimed.status, 200, `the payer is not locked out: ${JSON.stringify(claimed.body)}`);
  assert.deepEqual(await linkedLicences(env, payer, NOW + 70), [licenseId]);
  assert.deepEqual(await linkedLicences(env, other, NOW + 70), [], "the copy no longer holds the payer's licence");

  const opened = await portal(env, creem, payer, NOW + 80);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.deepEqual(creem.portals().map((c) => c.body), [{ customer_id: "cust_payer" }]);
  assert.equal((await me(env, payer, NOW + 90)).body.entitlement.pro, true);
});
