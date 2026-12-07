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
  NOW, call, completedCheckout, creemFake, deliver, freshEnv, googleSignIn, link, linkedLicences, logout, me, openCheckout,
  portal, req, rows, signIn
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

/** Open a checkout as `token` and have Creem's signed event say `email` paid it; the licence id. */
async function paidCheckout(env, creem, token, email, now) {
  assert.equal((await openCheckout(env, creem, token, { plan: "pro_monthly" }, now)).status, 200);
  const sent = creem.creates().at(-1);
  assert.equal(await deliver(env, `evt_${sent.checkoutId}`, "checkout.completed",
    completedCheckout({ checkoutId: sent.checkoutId, requestId: sent.body.request_id, n: 3, email, customerId: "cust_buyer", now: now + 10 }),
    now + 10), 200);
  const [row] = await rows(env, "SELECT license_id FROM checkout_refs WHERE checkout_id = ?1", sent.checkoutId);
  assert.ok(row && row.license_id, "precondition: the webhook bound the checkout");
  return { licenseId: row.license_id, checkoutId: sent.checkoutId };
}

test("BA3 the account that opened a checkout someone else paid gets Pro, not the payer's portal; the payer manages it without taking it back", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const child = await signIn(env, creem, "child@example.test", NOW);
  const { checkoutId } = await paidCheckout(env, creem, child, "parent@example.test", NOW + 5);
  assert.equal((await me(env, child, NOW + 30)).body.entitlement.pro, true, "the gift is Pro for the account it was bought for");
  // The child's page links on return, by the checkout's own id: still no billing authority.
  assert.equal((await link(env, child, { provider: "creem", sessionId: checkoutId }, NOW + 31)).status, 200);
  const refused = await portal(env, creem, child, NOW + 40);
  assert.deepEqual([refused.status, refused.body.reason, refused.body.recovery], [403, "payer_unverified", "creem_login"]);
  assert.equal(creem.portals().length, 0, "the parent's card and invoices were never asked for");

  const parent = await signIn(env, creem, "parent@example.test", NOW + 50);
  const managed = await portal(env, creem, parent, NOW + 60);
  assert.equal(managed.status, 200, JSON.stringify(managed.body));
  assert.deepEqual(creem.portals().map((c) => c.body), [{ customer_id: "cust_buyer" }]);
  // Even when the parent's own page links the checkout, the gift stays given.
  assert.equal((await link(env, parent, { provider: "creem", sessionId: checkoutId }, NOW + 70)).status, 200);
  assert.equal((await me(env, child, NOW + 80)).body.entitlement.pro, true, "the child keeps Pro");
  assert.equal((await rows(env, "SELECT id FROM license_link_audit")).length, 0, "nothing was moved");
});

test("BA4 a buyer who paid with no account signs in with the address they paid with and manages it, with no licence id, leaving Pro where they gave it", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const friend = await signIn(env, creem, "friend@example.test", NOW + 20);
  assert.equal((await link(env, friend, { licenseId }, NOW + 30)).status, 200, "given away by its id");

  const payer = await signIn(env, creem, "payer@example.test", NOW + 40);
  const managed = await portal(env, creem, payer, NOW + 50);
  assert.equal(managed.status, 200, JSON.stringify(managed.body));
  assert.deepEqual(creem.portals().map((c) => c.body), [{ customer_id: "cust_payer" }]);
  assert.deepEqual(await linkedLicences(env, friend, NOW + 60), [licenseId], "the friend keeps the gift");
  assert.deepEqual(await rows(env, "SELECT proof FROM license_payers"), [{ proof: "payer_email" }]);
});

test("BA5 already linked: a second holder is refused, the payer is never moved by a holder, and the payer's claim is idempotent", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const first = await signIn(env, creem, "first@example.test", NOW + 20);
  const second = await signIn(env, creem, "second@example.test", NOW + 22);
  assert.equal((await link(env, first, { licenseId }, NOW + 30)).status, 200);
  const blocked = await link(env, second, { licenseId }, NOW + 31);
  assert.deepEqual([blocked.status, blocked.body.reason], [409, "already_linked"], "a holder does not move a holder");

  const payer = await signIn(env, creem, "payer@example.test", NOW + 40);
  for (const at of [NOW + 50, NOW + 51]) {
    assert.equal((await link(env, payer, { licenseId }, at)).status, 200);
  }
  assert.equal((await rows(env, "SELECT id FROM license_link_audit")).length, 1, "one move, recorded once");
  const retake = await link(env, first, { licenseId }, NOW + 60);
  assert.deepEqual([retake.status, retake.body.reason], [409, "already_linked"], "nor does a holder move the payer");
  assert.deepEqual(await linkedLicences(env, payer, NOW + 70), [licenseId]);
});

test("BA6 the address must be the buyer's exactly: case and spaces are the same address, a dot or a +tag is somebody else", async () => {
  const env = freshEnv();
  const creem = creemFake();
  await anonymousPurchase(env, creem, "  Payer.Name@Example.TEST ");
  for (const [i, alias] of ["payername@example.test", "payer.name+app@example.test", "payer.name@example.test.evil"].entries()) {
    const token = await signIn(env, creem, alias, NOW + 20 + i * 5);
    const answer = await portal(env, creem, token, NOW + 40 + i);
    assert.equal(answer.status, 404, `${alias}: ${JSON.stringify(answer.body)}`);
  }
  assert.equal(creem.portals().length, 0, "no alias reached the buyer's portal");
  const exact = await signIn(env, creem, "payer.name@example.test", NOW + 60);
  assert.equal((await portal(env, creem, exact, NOW + 70)).status, 200, "control: the same address, normalized");
});

test("BA7 a Google sign-in proves a Gmail address, not another domain; one emailed code proves that one", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const gmailLicence = await anonymousPurchase(env, creem, "singer@gmail.com");
  const gmail = await googleSignIn(env, "sub-gmail", "singer@gmail.com", NOW + 20);
  assert.equal((await portal(env, creem, gmail, NOW + 30)).status, 200, "Google is the authority for Gmail");
  void gmailLicence;

  const env2 = freshEnv();
  const creem2 = creemFake();
  const licenseId = await anonymousPurchase(env2, creem2, "singer@company.example");
  const google = await googleSignIn(env2, "sub-work", "singer@company.example", NOW + 20);
  assert.equal((await link(env2, google, { licenseId }, NOW + 25)).status, 200, "Pro for whoever holds it");
  const refused = await portal(env2, creem2, google, NOW + 30);
  assert.deepEqual([refused.status, refused.body.reason], [403, "payer_unverified"],
    "Google is not the authority for this address, so it proves nothing about the mailbox");
  assert.equal(creem2.portals().length, 0);
  const coded = await signIn(env2, creem2, "singer@company.example", NOW + 40);
  assert.equal((await portal(env2, creem2, coded, NOW + 50)).status, 200, "a code emailed there proves it");
  assert.equal((await portal(env2, creem2, google, NOW + 60)).status, 200, "for the account, on every sign-in");
});

test("BA8 a payer and a holder claiming at the same moment end the same way in either order", async () => {
  for (const order of [["payer", "holder"], ["holder", "payer"]]) {
    const env = freshEnv();
    const creem = creemFake();
    const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
    const tokens = {
      payer: await signIn(env, creem, "payer@example.test", NOW + 20),
      holder: await signIn(env, creem, "holder@example.test", NOW + 22)
    };
    const answers = await Promise.all(order.map((who) => link(env, tokens[who], { licenseId }, NOW + 30)));
    const byWho = Object.fromEntries(order.map((who, i) => [who, answers[i]]));
    assert.equal(byWho.payer.status, 200, `${order}: ${JSON.stringify(byWho.payer.body)}`);
    assert.deepEqual(await linkedLicences(env, tokens.payer, NOW + 40), [licenseId], order.join(" then "));
    assert.deepEqual(await linkedLicences(env, tokens.holder, NOW + 40), [], order.join(" then "));
    assert.equal((await portal(env, creem, tokens.holder, NOW + 50)).status, 404, "the holder holds nothing now");
    assert.equal((await portal(env, creem, tokens.payer, NOW + 51)).status, 200);
  }
});

test("BA9 a signed-out session reaches no portal and claims nothing, and Creem is not asked", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const payer = await signIn(env, creem, "payer@example.test", NOW + 20);
  assert.equal((await logout(env, payer, NOW + 30)).status, 200);
  assert.equal((await portal(env, creem, payer, NOW + 40)).status, 401);
  assert.equal((await link(env, payer, { licenseId }, NOW + 41)).status, 401);
  assert.equal(creem.portals().length, 0);
  assert.equal((await rows(env, "SELECT license_id FROM license_payers")).length, 0, "no billing authority was written");
});

test("BA10 the browser names no customer, address or account: what it sends is ignored", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "payer@example.test");
  const other = await signIn(env, creem, "other@example.test", NOW + 20);
  const asked = { customer_id: "cust_payer", customerId: "cust_payer", email: "payer@example.test", accountId: "acct_x" };
  const linked = await link(env, other, { licenseId, ...asked }, NOW + 30);
  assert.equal(linked.status, 200);
  const answer = await call(req("POST", "/v1/me/billing-portal", { token: other, body: asked }), env, { now: NOW + 40, fetchImpl: creem.fetchImpl });
  assert.deepEqual([answer.status, answer.body.reason], [403, "payer_unverified"]);
  assert.equal(creem.portals().length, 0);
  assert.equal((await rows(env, "SELECT license_id FROM license_payers")).length, 0);
});

test("BA11 control: the account that opened and paid its own checkout is its payer, by checkout, and manages it", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const buyer = await signIn(env, creem, "buyer@example.test", NOW);
  const { licenseId } = await paidCheckout(env, creem, buyer, "buyer@example.test", NOW + 5);
  assert.deepEqual(await rows(env, "SELECT license_id, proof FROM license_payers"), [{ license_id: licenseId, proof: "checkout" }]);
  const managed = await portal(env, creem, buyer, NOW + 30);
  assert.equal(managed.status, 200, JSON.stringify(managed.body));
  assert.deepEqual(creem.portals().map((c) => c.body), [{ customer_id: "cust_buyer" }]);
});

test("BA12 naming its own checkout beside another licence borrows no checkout proof: unproven it is a bearer link, proven it is payer_email", async () => {
  const env = freshEnv();
  const creem = creemFake();
  // A Google account on an address Google is not the authority for, which a
  // real buyer of that address once paid with (an old work address, say).
  const licenseId = await anonymousPurchase(env, creem, "singer@company.example");
  const google = await googleSignIn(env, "sub-stale", "singer@company.example", NOW + 20);
  assert.equal((await openCheckout(env, creem, google, { plan: "pro_monthly" }, NOW + 25)).status, 200);
  const ownCheckout = creem.creates()[0].checkoutId;
  const linked = await link(env, google, { licenseId, provider: "creem", sessionId: ownCheckout }, NOW + 30);
  assert.equal(linked.status, 200, "Pro for whoever holds it");
  assert.deepEqual(await rows(env, "SELECT license_id FROM license_payers"), [], "no billing authority from someone else's checkout id");
  assert.equal((await portal(env, creem, google, NOW + 40)).status, 403);
  assert.equal(creem.portals().length, 0);

  // The same request from a proved address pays on the buyer's address, and
  // the record says so: its own checkout id is no proof that it opened the
  // checkout of this licence, so the audit trail must not claim it did.
  const env2 = freshEnv();
  const creem2 = creemFake();
  const other = await anonymousPurchase(env2, creem2, "singer@example.test");
  const coded = await signIn(env2, creem2, "singer@example.test", NOW + 20);
  assert.equal((await openCheckout(env2, creem2, coded, { plan: "pro_monthly" }, NOW + 25)).status, 200);
  const itsOwn = creem2.creates()[0].checkoutId;
  assert.equal((await link(env2, coded, { licenseId: other, provider: "creem", sessionId: itsOwn }, NOW + 30)).status, 200);
  assert.deepEqual(await rows(env2, "SELECT license_id, proof FROM license_payers"), [{ license_id: other, proof: "payer_email" }]);
});

test("BA13 a licence an account only holds is not its own money: paying its own checkout after is no second subscription to refund", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const licenseId = await anonymousPurchase(env, creem, "friend@example.test");
  const buyer = await signIn(env, creem, "buyer@example.test", NOW + 20);
  assert.equal((await openCheckout(env, creem, buyer, { plan: "pro_monthly" }, NOW + 25)).status, 200);
  // A friend's licence linked while the buyer's own checkout is still open.
  assert.equal((await link(env, buyer, { licenseId }, NOW + 30)).status, 200);
  const sent = creem.creates()[0];
  assert.equal(await deliver(env, "evt_own", "checkout.completed", completedCheckout({
    checkoutId: sent.checkoutId, requestId: sent.body.request_id, n: 4, email: "buyer@example.test", now: NOW + 40
  }), NOW + 40), 200);
  assert.equal((await linkedLicences(env, buyer, NOW + 50)).length, 2);
  assert.deepEqual(await rows(env, "SELECT ref FROM checkout_reviews"), [], "nothing for the operator to refund");
});

test("BA14 an opener whose address is not yet proved gets Pro from its own paid checkout, and the billing once it proves the address", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const google = await googleSignIn(env, "sub-work", "singer@company.example", NOW);
  const { licenseId } = await paidCheckout(env, creem, google, "singer@company.example", NOW + 5);
  assert.equal((await me(env, google, NOW + 30)).body.entitlement.pro, true, "Pro from its own checkout");
  assert.deepEqual(await rows(env, "SELECT license_id FROM license_payers"), [],
    "Creem may keep one customer per address, so an unproved address reaches no portal");
  const refused = await portal(env, creem, google, NOW + 40);
  // Wrong: "paid from another address", which tells the buyer somebody else
  // paid for their own purchase; the way in is one emailed code.
  assert.deepEqual([refused.status, refused.body.reason, refused.body.recovery], [403, "payer_unverified", "email_code"]);
  assert.equal(creem.portals().length, 0);
  const coded = await signIn(env, creem, "singer@company.example", NOW + 50);
  assert.equal((await portal(env, creem, coded, NOW + 60)).status, 200, "one emailed code proves it");
  assert.deepEqual(await rows(env, "SELECT license_id FROM license_payers"), [{ license_id: licenseId }]);
});

test("BA15 drift: Creem's event names no buyer address (the customer sent as a bare id): Pro for the opener, no billing authority for anyone here, and the operator is told", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const buyer = await signIn(env, creem, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env, creem, buyer, { plan: "pro_monthly" }, NOW + 5)).status, 200);
  const sent = creem.creates()[0];
  const paid = completedCheckout({ checkoutId: sent.checkoutId, requestId: sent.body.request_id, n: 5, email: "buyer@example.test", now: NOW + 10 });
  paid.customer = "cust_5";
  assert.equal(await deliver(env, "evt_drift", "checkout.completed", paid, NOW + 10), 200, "the payment is kept whatever the shape");
  assert.equal((await me(env, buyer, NOW + 20)).body.entitlement.pro, true);
  // Wrong: a portal opened on a guess, or a 500 that Creem retries forever.
  assert.deepEqual(await rows(env, "SELECT license_id FROM license_payers"), []);
  const refused = await portal(env, creem, buyer, NOW + 30);
  assert.deepEqual([refused.status, refused.body.reason, refused.body.recovery], [403, "payer_unverified", "creem_login"]);
  assert.equal(creem.portals().length, 0);
  assert.deepEqual((await rows(env, "SELECT name FROM health_flags")).map((r) => r.name), ["payer_evidence_missing"]);
});

test("BA16 where this worker cannot email a sign-in code, an unproved buyer is sent to Creem's own sign-in with that address, not to a code that never comes", async () => {
  const env = freshEnv({ RESEND_API_KEY: "" });
  const creem = creemFake();
  assert.equal((await call(req("GET", "/v1/auth/methods"), env, { now: NOW })).body.email, false, "precondition: email sign-in is off");
  const google = await googleSignIn(env, "sub-work", "singer@company.example", NOW);
  await paidCheckout(env, creem, google, "singer@company.example", NOW + 5);
  const refused = await portal(env, creem, google, NOW + 40);
  assert.deepEqual([refused.status, refused.body.reason, refused.body.recovery], [403, "payer_unverified", "creem_own"]);
  assert.equal(creem.portals().length, 0);
});
