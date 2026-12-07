# PR54: bearer license linking grants another payer's billing portal

Status: fixed on branch `claude/project-thread-omb5up` (billing authority
kept in `license_payers`, apart from Pro access), pending review and merge.

Priority: high; payment-release blocker. Independently reproduced on
`b791748`; latest saved head `48fb14bed099e3f4139c892ebb31b66a0f58fd9e`
has identical checkout/accounts source. PR:
https://github.com/PillB/vocal-singing-training/pull/54

## Reproduction and observed behavior

In the isolated Worker/SQLite test harness, deliver a signed paid event for an
anonymous payer. Sign into a different verified email account. Link the still
unbound bearer license with `/v1/me/link`, request `/v1/me/billing-portal`, and
inspect the provider stub's customer ID. Finally try linking as the actual
payer. No real portal or production customer was accessed.

```text
signed anonymous paid event 200
different verified email can link bearer licence 200
different verified email gets portal 200
provider portal requested for payer customer true
actual payer later linking is refused 409
```

Expected: possession of an entitlement bearer alone cannot grant another
customer's billing-management authority or permanently displace the payer.
Positive control: the authenticated, authoritatively bound payer can reach
their own portal; a different account must be denied with **no provider portal
request**. Do not claim the current reproduction ran against the real provider.

## Root cause, alternatives and remedy

License possession was treated as sufficient account association, and portal
lookup reused that association as proof of payer ownership. Pro access and
the authority to manage invoices/subscriptions/customer data are different
permissions. A valid login proves control of that login, not the payer.

Prefer authenticated checkout bound to a durable account, with verified signed
provider events establishing customer ownership. Historical anonymous claims
need an explicit verified payer recovery/claim flow, not first-bearer-wins.
Email matching alone needs rules for changed addresses, aliases and provider
evidence; never trust an email or customer ID sent by the browser. Existing
incorrect links require auditable repair rather than silently transferring
ownership. Until authoritative ownership is available, deny this portal route
for bearer-only links and use the provider's verified buyer recovery channel.

Trade-off: some legitimate anonymous buyers need an extra recovery step.
That inconvenience is preferable to granting billing authority to another
verified user merely holding a copied token. [Creem's workflow](https://docs.creem.io/skills/creem-api/WORKFLOWS)
obtains the portal customer from the logged-in user's persisted subscription;
the local association must itself be trustworthy.

## Acceptance

- Different verified user plus unbound/stolen/shared bearer cannot request the
  payer's portal or make the payer unable to claim ownership.
- Signed, account-bound payer can manage their own subscription; the browser
  cannot choose an arbitrary customer ID or account association.
- Gift access, anonymous purchases, already-linked licenses, alias/address
  changes, concurrent claim attempts and revoked sessions have explicit tests.
- Provider calls are absent on authorization refusal. Preserve a red original
  regression and a mutation that replaces payer proof with bearer possession.
- Review existing link data and publish recovery guidance before activation.
  This is a billing authorization gate, not merely optional defense in depth.

## Fix (2026-12-07)

Billing authority is `license_payers`, written only from proof
(`workers/entitlements/src/payers.js`): the provider-signed buyer address,
kept as an HMAC, equals the account's address, and the account has proved
that address (emailed code, or Google on Gmail). Opening the checkout is not
proof on its own: an account made by Google on a non-Gmail address gets Pro
from its own paid checkout and the billing only after one emailed code (BA14).
Holding a licence is Pro, never the portal. Red on `1421c88`, green on
the fix:

```text
BA1 different verified account, copied licence: portal 200 + Creem asked (main) -> 403 payer_unverified, 0 calls (fix)
BA2 the payer linking later: 409 (main) -> 200, licence moved back with an audit row (fix)
```

Each acceptance line and its test: copied, shared or stolen bearer BA1, BA5,
BA8, BA10; payer manages their own BA2, BA4, BA11; browser cannot choose
BA10, BA12; gift BA3, BA4; anonymous purchase BA4; already linked BA5;
alias and address changes BA6, BA7, BA14; concurrent claims BA8; revoked
session BA9; no provider call on refusal BA1, BA3, BA7, BA9, BA10, BA12, BA14,
BA15; a provider event with no buyer address (source drift) BA15. Mutant BA1b
replaces payer proof with bearer possession and turns BA1 red; the mutants
BA1, BA3, BA4, BA6, BA7, BA11 to BA16 and their variants BA3b, BA3c, BA4b,
BA7b, BA7c, BA14b (in `qa/mutate.mjs`) each turn the test of their name red.
The page says which way in fits (`recovery`): an emailed code for a buyer
whose own address is not yet proved; Creem's sign-in with that address where
this worker cannot email a code (BA16); Creem's sign-in for anyone else
(browser mutants B334, B336, B336b, B338).

Existing links reviewed: no deployment has Creem products configured
(`wrangler.toml`), so no link was made under the old rule. The review queries
and the recovery guidance for buyers are in
`workers/entitlements/README.md`, "Billing authority: review and recovery".

Costs stated: a buyer who paid with an address they do not sign in with here,
or who signs in only with Google on a non-Gmail address, opens the portal
through Creem's email sign-in (or one emailed-code sign-in here) instead of
the app; a payer who gave Pro away keeps billing authority, and the account
they gave it to cannot manage it.
