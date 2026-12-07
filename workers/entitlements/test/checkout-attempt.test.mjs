/**
 * issue60: two checkouts started together for one account must not become
 * two recurring charges.
 *
 * The defect (reproduced on b791748 and on main 1421c88): `/v1/me/checkout`
 * read "no open subscription", minted a fresh reference and called Creem, per
 * request, before writing anything. Two requests that overlap both passed the
 * read, Creem opened two payable checkouts, and both webhooks linked a
 * subscription: two monthly charges for one purchase intention. The 409
 * `subscription_open` that follows a webhook is a nearby positive control, not
 * protection for that window.
 *
 * The oracle is what leaves the worker and what the account ends up with:
 * how many checkouts Creem was asked to create, which request ids it was
 * sent, and how many subscriptions are linked after every webhook. The race
 * is forced, not hoped for: the first request is parked inside its call to
 * Creem (checkout-attempt-kit.mjs `hold`) while the second runs from start to
 * finish, which is the interleaving two tabs or two isolates produce.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { CHECKOUT_REF_PATTERN } from "../src/checkout.js";
import {
  DAY, NOW, completedCheckout, creemFake, deliver, freshEnv, linkedLicences, openCheckout, signIn
} from "./checkout-attempt-kit.mjs";

const MONTHLY = { plan: "pro_monthly", returnPath: "/" };

test("CA1 two overlapping checkouts for one account ask Creem for one checkout; the second is told to wait", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);

  const parked = creem.hold();
  const first = openCheckout(env, creem, token, MONTHLY, NOW + 5);
  await parked.entered;
  const second = await openCheckout(env, creem, token, MONTHLY, NOW + 6);
  parked.release();
  const firstAnswer = await first;

  assert.equal(firstAnswer.status, 200, JSON.stringify(firstAnswer.body));
  assert.equal(creem.creates().length, 1, "Creem was asked for one checkout, not one per request");
  assert.deepEqual([second.status, second.body.reason], [409, "checkout_pending"], JSON.stringify(second.body));
  assert.ok(second.body.retryAfter >= 1, "the page is told when to ask again");
  assert.equal(second.body.url, undefined, "no second payable page is handed out");
});

test("CA2 after both overlapping requests and every webhook, the account holds one subscription", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);

  const parked = creem.hold();
  const first = openCheckout(env, creem, token, MONTHLY, NOW + 5);
  await parked.entered;
  const second = await openCheckout(env, creem, token, MONTHLY, NOW + 6);
  parked.release();
  await first;
  // Precondition: the second request has finished, so it had its chance to
  // open a checkout of its own.
  assert.notEqual(second.status, 0);

  // Every checkout Creem created is paid, each with its own subscription, as
  // the issue's reproduction did.
  for (const [i, sent] of creem.creates().entries()) {
    const checkoutId = `ch_${i + 1}`;
    assert.equal(await deliver(env, `evt_${i + 1}`, "checkout.completed",
      completedCheckout({ checkoutId, requestId: sent.body.request_id, n: i + 1, now: NOW + 20 }), NOW + 20), 200);
  }
  assert.equal((await linkedLicences(env, token, NOW + 30)).length, 1, "one purchase intention, one subscription");
});

test("CA3 a positive control: two different accounts checking out at once are not held back by each other", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const a = await signIn(env, creem, "a@example.test", NOW);
  const b = await signIn(env, creem, "b@example.test", NOW + 2);

  const parked = creem.hold();
  const first = openCheckout(env, creem, a, MONTHLY, NOW + 5);
  await parked.entered;
  const second = await openCheckout(env, creem, b, MONTHLY, NOW + 6);
  parked.release();
  const firstAnswer = await first;
  assert.deepEqual([firstAnswer.status, second.status], [200, 200]);
  const refs = creem.creates().map((c) => c.body.request_id);
  assert.equal(new Set(refs).size, 2, "each account has its own attempt");
  refs.forEach((ref) => assert.match(ref, CHECKOUT_REF_PATTERN));
});

test("CA4 a press repeated after the first answered gets the same checkout back, not a second one", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  const first = await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  const again = await openCheckout(env, creem, token, MONTHLY, NOW + 65);
  assert.equal(first.status, 200);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.url, first.body.url, "the same payable page");
  assert.equal(creem.creates().length, 1, "and no second checkout at Creem");
  assert.equal(again.body.resumed, true);
  // The worker asked Creem whether that checkout is still open before handing it back.
  assert.deepEqual(creem.lookups().map((c) => c.query.checkout_id), ["ch_1"]);
  void DAY;
});
