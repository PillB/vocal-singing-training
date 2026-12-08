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

import { CHECKOUT_LEASE_SECONDS, CHECKOUT_REF_PATTERN, CHECKOUT_UNBOUND_FLAG, CHECKOUT_UNBOUND_FLAG_SECONDS } from "../src/checkout.js";
import {
  DAY, NOW, beforeStatement, completedCheckout, creemFake, deliver, freshEnv, link, linkedLicences, openCheckout, rows, signIn,
  subscriptionObject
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
});

const YEARLY = { plan: "pro_yearly", returnPath: "/" };

/** A Creem that answers each checkout creation from `script` in turn, then normally. */
function scriptedCreem(script) {
  let i = 0;
  return creemFake({
    answers: {
      "POST /v1/checkouts": (entry) => {
        const next = script[i];
        i += 1;
        if (next instanceof Error || (next && next.status)) {
          return next;
        }
        return { status: 200, body: { id: entry.checkoutId, checkout_url: `https://checkout.creem.io/${entry.checkoutId}` } };
      }
    }
  });
}

test("CA5 a press after an answer that never came is the same attempt: the same request_id and the very same body", async () => {
  const env = freshEnv();
  const creem = scriptedCreem([new Error("connection reset")]);
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  const lost = await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  assert.deepEqual([lost.status, lost.body.reason], [502, "provider_unreachable"]);
  const again = await openCheckout(env, creem, token, MONTHLY, NOW + 9);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  const [first, second] = creem.creates();
  assert.deepEqual(second.body, first.body, "Creem sees one attempt sent twice, not two attempts");
  assert.match(first.body.request_id, CHECKOUT_REF_PATTERN);
  const [attempt] = await rows(env, "SELECT tries, state FROM checkout_attempts");
  assert.deepEqual([Number(attempt.tries), attempt.state], [2, "open"]);
});

test("CA6 a reference is never reused for another purchase, nor after Creem refused the call outright", async () => {
  // Another plan after a lost answer: a new reference with the new product.
  const env = freshEnv();
  const creem = scriptedCreem([new Error("connection reset")]);
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env, creem, token, MONTHLY, NOW + 5)).status, 502);
  assert.equal((await openCheckout(env, creem, token, YEARLY, NOW + 9)).status, 200);
  const [lost, changed] = creem.creates();
  assert.notEqual(changed.body.request_id, lost.body.request_id, "a changed purchase cannot reuse the attempt");
  assert.deepEqual([lost.body.product_id, changed.body.product_id], ["prod_monthly", "prod_yearly"]);
  // Another currency, same plan: also another purchase.
  const env2 = freshEnv();
  const creem2 = scriptedCreem([new Error("connection reset")]);
  const token2 = await signIn(env2, creem2, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env2, creem2, token2, MONTHLY, NOW + 5)).status, 502);
  assert.equal((await openCheckout(env2, creem2, token2, { ...MONTHLY, currency: "EUR" }, NOW + 9)).status, 200);
  const [usd, eur] = creem2.creates();
  assert.notEqual(eur.body.request_id, usd.body.request_id);
  assert.equal(eur.body.product_id, "prod_monthly_eur");
  // A 4xx: Creem answered and refused, so nothing is in flight; the retry is new.
  const env3 = freshEnv();
  const creem3 = scriptedCreem([{ status: 400, body: { message: "bad request" } }]);
  const token3 = await signIn(env3, creem3, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env3, creem3, token3, MONTHLY, NOW + 5)).status, 502);
  assert.equal((await openCheckout(env3, creem3, token3, MONTHLY, NOW + 9)).status, 200);
  const [refused, retried] = creem3.creates();
  assert.notEqual(retried.body.request_id, refused.body.request_id);
  // Control: a 5xx is an outcome nobody knows, so the same attempt is retried.
  const env4 = freshEnv();
  const creem4 = scriptedCreem([{ status: 503, body: { message: "unavailable" } }]);
  const token4 = await signIn(env4, creem4, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env4, creem4, token4, MONTHLY, NOW + 5)).status, 502);
  assert.equal((await openCheckout(env4, creem4, token4, MONTHLY, NOW + 9)).status, 200);
  const [unknown, same] = creem4.creates();
  assert.equal(same.body.request_id, unknown.body.request_id);
});

test("CA7 a holder that died inside its call is taken over once its lease lapses, under the same reference; its late answer is handed to nobody", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  const parked = creem.hold();
  const dying = openCheckout(env, creem, token, MONTHLY, NOW + 5);
  await parked.entered;
  const early = await openCheckout(env, creem, token, MONTHLY, NOW + 5 + CHECKOUT_LEASE_SECONDS - 1);
  assert.deepEqual([early.status, early.body.reason], [409, "checkout_pending"], "the lease still holds");
  const late = await openCheckout(env, creem, token, MONTHLY, NOW + 5 + CHECKOUT_LEASE_SECONDS);
  assert.equal(late.status, 200, JSON.stringify(late.body));
  parked.release();
  const dead = await dying;
  assert.equal(dead.body.url, undefined, "the overtaken request hands out no page");
  const [first, second] = creem.creates();
  assert.equal(second.body.request_id, first.body.request_id, "the same attempt at Creem");
  const [attempt] = await rows(env, "SELECT checkout_id, checkout_url FROM checkout_attempts");
  assert.equal(attempt.checkout_url, late.body.url, "the attempt records the page that was handed out");
  assert.equal((await rows(env, "SELECT ref FROM checkout_refs")).length, 1, "one reference can bind");
});

test("CA8 while a checkout can still be paid, another plan or currency is refused naming it; once Creem says it expired, a new one opens", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  const monthly = await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  const yearly = await openCheckout(env, creem, token, YEARLY, NOW + 60);
  assert.equal(yearly.status, 409, JSON.stringify(yearly.body));
  assert.deepEqual(yearly.body, { ok: false, reason: "checkout_open", plan: "pro_monthly", currency: "USD", url: monthly.body.url });
  const euro = await openCheckout(env, creem, token, { ...MONTHLY, currency: "EUR" }, NOW + 70);
  assert.deepEqual([euro.status, euro.body.reason], [409, "checkout_open"]);
  assert.equal(creem.creates().length, 1, "no second payable checkout while the first can be paid");

  creem.setStatus("ch_1", "expired");
  const after = await openCheckout(env, creem, token, YEARLY, NOW + 80);
  assert.equal(after.status, 200, JSON.stringify(after.body));
  const [first, second] = creem.creates();
  assert.notEqual(second.body.request_id, first.body.request_id);
  assert.equal(second.body.product_id, "prod_yearly");
  // Abandoned, same plan: once expired, the same plan opens anew too.
  creem.setStatus("ch_2", "expired");
  const again = await openCheckout(env, creem, token, YEARLY, NOW + 90);
  assert.deepEqual([again.status, again.body.resumed], [200, undefined]);
  assert.equal(creem.creates().length, 3);
});

test("CA9 a checkout Creem calls paid opens nothing until its webhook binds it; an hour without one raises a health flag", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  const ref = creem.creates()[0].body.request_id;
  for (const status of ["processing", "completed"]) {
    creem.setStatus("ch_1", status);
    const waiting = await openCheckout(env, creem, token, YEARLY, NOW + 60);
    assert.deepEqual([waiting.status, waiting.body.reason, waiting.body.plan], [409, "checkout_completing", "pro_monthly"], status);
  }
  assert.equal((await rows(env, "SELECT name FROM health_flags WHERE name = ?1", CHECKOUT_UNBOUND_FLAG)).length, 0, "not yet");
  const stuck = await openCheckout(env, creem, token, MONTHLY, NOW + 5 + CHECKOUT_UNBOUND_FLAG_SECONDS);
  assert.equal(stuck.body.reason, "checkout_completing");
  assert.equal((await rows(env, "SELECT name FROM health_flags WHERE name = ?1", CHECKOUT_UNBOUND_FLAG)).length, 1, "the operator is told");
  assert.equal(creem.creates().length, 1);

  assert.equal(await deliver(env, "evt_1", "checkout.completed",
    completedCheckout({ checkoutId: "ch_1", requestId: ref, now: NOW + 4000 }), NOW + 4000), 200);
  const subscribed = await openCheckout(env, creem, token, MONTHLY, NOW + 4010);
  assert.deepEqual([subscribed.status, subscribed.body.reason], [409, "subscription_open"]);
  assert.equal(creem.creates().length, 1);
});

test("CA10 a webhook that lands between the open-subscription check and the hold opens no second checkout", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  const ref = creem.creates()[0].body.request_id;
  // The buyer pays and presses again before the page has heard; the webhook
  // lands after that press passed its first check and before it holds the attempt.
  const between = beforeStatement(env, "INSERT INTO checkout_attempts", async () => {
    assert.equal(await deliver(env, "evt_1", "checkout.completed",
      completedCheckout({ checkoutId: "ch_1", requestId: ref, now: NOW + 50 }), NOW + 50), 200);
  });
  const press = await openCheckout(env, creem, token, MONTHLY, NOW + 50);
  assert.ok(between.fired(), "precondition: the webhook ran in that window");
  assert.deepEqual([press.status, press.body.reason], [409, "subscription_open"], JSON.stringify(press.body));
  assert.equal(creem.creates().length, 1, "no second payable checkout");
  // Cancelled later, the account may subscribe again, under a new reference.
  assert.equal(await deliver(env, "evt_2", "subscription.canceled",
    subscriptionObject({ status: "canceled", periodStart: NOW + 50, canceledAt: NOW + 2 * DAY }), NOW + 2 * DAY), 200);
  const resubscribe = await openCheckout(env, creem, token, MONTHLY, NOW + 40 * DAY);
  assert.equal(resubscribe.status, 200, JSON.stringify(resubscribe.body));
  assert.notEqual(creem.creates()[1].body.request_id, ref);
});

test("CA11 storage failure: a refused reservation costs Creem nothing; a refused record after Creem answered is retried as the same attempt", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  beforeStatement(env, "INSERT INTO checkout_attempts", async () => {
    throw new Error("D1_ERROR: storage refused");
  });
  // The request throws; the worker's own `fetch` answers that 500
  // internal_error and logs the message (index.js).
  await assert.rejects(openCheckout(env, creem, token, MONTHLY, NOW + 5), /storage refused/);
  assert.equal(creem.creates().length, 0, "nothing was asked of Creem without a reservation");

  // D1 takes the reservation but refuses to record what Creem answered.
  const batch = env.DB.batch.bind(env.DB);
  let failed = false;
  env.DB.batch = async (statements) => {
    if (!failed && statements.some((s) => String(s.sql).includes("SET state = 'open'"))) {
      failed = true;
      throw new Error("D1_ERROR: storage refused");
    }
    return batch(statements);
  };
  await assert.rejects(openCheckout(env, creem, token, MONTHLY, NOW + 10), /storage refused/,
    "the page Creem made is handed to nobody");
  assert.equal(creem.creates().length, 1, "precondition: Creem did make one");
  const held = await openCheckout(env, creem, token, MONTHLY, NOW + 12);
  assert.equal(held.body.reason, "checkout_pending", "the lease still holds");
  const retried = await openCheckout(env, creem, token, MONTHLY, NOW + 10 + CHECKOUT_LEASE_SECONDS);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  const [first, second] = creem.creates();
  assert.deepEqual(second.body, first.body, "the same attempt at Creem");
});

test("CA12 duplicate, inverted and late events of the overlapping presses bind one subscription; a later press is told to manage it", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  const parked = creem.hold();
  const first = openCheckout(env, creem, token, MONTHLY, NOW + 5);
  await parked.entered;
  await openCheckout(env, creem, token, MONTHLY, NOW + 6);
  parked.release();
  await first;
  const ref = creem.creates()[0].body.request_id;
  // Inverted: the subscription's own event first, then the checkout, twice, and once more days later.
  assert.equal(await deliver(env, "evt_sub", "subscription.active",
    subscriptionObject({ status: "active", periodStart: NOW + 20 }), NOW + 20), 200);
  for (const [id, at] of [["evt_1", NOW + 21], ["evt_1", NOW + 22], ["evt_1b", NOW + 3 * DAY]]) {
    assert.equal(await deliver(env, id, "checkout.completed", completedCheckout({ checkoutId: "ch_1", requestId: ref, now: at }), at), 200);
  }
  assert.equal((await linkedLicences(env, token, NOW + 3 * DAY)).length, 1);
  assert.equal((await rows(env, "SELECT ref FROM checkout_reviews")).length, 0, "nothing for an operator to refund");
  const later = await openCheckout(env, creem, token, YEARLY, NOW + 3 * DAY + 10);
  assert.deepEqual([later.status, later.body.reason, later.body.provider], [409, "subscription_open", "creem"]);
});

test("CA13 a late payment of a checkout the account had moved on from is linked, never hidden, and kept for a refund", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  await openCheckout(env, creem, token, MONTHLY, NOW + 5);
  const oldRef = creem.creates()[0].body.request_id;
  creem.setStatus("ch_1", "expired");
  await openCheckout(env, creem, token, MONTHLY, NOW + 60);
  const newRef = creem.creates()[1].body.request_id;
  assert.equal(await deliver(env, "evt_2", "checkout.completed",
    completedCheckout({ checkoutId: "ch_2", requestId: newRef, n: 2, now: NOW + 70 }), NOW + 70), 200);
  // Creem said ch_1 expired, yet a payment for it arrives.
  assert.equal(await deliver(env, "evt_1", "checkout.completed",
    completedCheckout({ checkoutId: "ch_1", requestId: oldRef, n: 1, now: NOW + 80 }), NOW + 80), 200);
  assert.equal((await linkedLicences(env, token, NOW + 90)).length, 2, "money taken is never hidden");
  const reviews = await rows(env, "SELECT ref, kind FROM checkout_reviews");
  assert.deepEqual(reviews, [{ ref: oldRef, kind: "second_subscription" }], "and the operator has it to refund");
});

test("CA14 an account subscribed another way while its checkout can still be paid is not handed that checkout again", async () => {
  const env = freshEnv();
  const creem = creemFake();
  const token = await signIn(env, creem, "buyer@example.test", NOW);
  assert.equal((await openCheckout(env, creem, token, MONTHLY, NOW + 5)).status, 200);
  // Meanwhile the buyer subscribes through a payment link and links it here;
  // the first checkout is still payable at Creem.
  assert.equal(await deliver(env, "evt_link", "checkout.completed",
    completedCheckout({ checkoutId: "ch_link", requestId: null, n: 7, email: "buyer@example.test", now: NOW + 20 }), NOW + 20), 200);
  assert.equal((await link(env, token, { provider: "creem", sessionId: "ch_link" }, NOW + 25)).status, 200);
  const press = await openCheckout(env, creem, token, MONTHLY, NOW + 30);
  // Wrong: 200 {resumed: true} with the first page, which a second payment
  // turns into a second subscription beside the one just linked.
  assert.deepEqual([press.status, press.body.reason, press.body.url], [409, "subscription_open", undefined], JSON.stringify(press.body));
  assert.equal(creem.creates().length, 1);
});
