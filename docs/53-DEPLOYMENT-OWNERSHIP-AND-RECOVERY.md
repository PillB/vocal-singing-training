# Deployment, accounts and recovery map

Last evidence review: **2026-11-26**. Recheck after every deployment, account
change, key rotation, domain change or provider activation. A configured client
ID, repository author or reachable URL does not identify a service's owner.

## Where the project runs

```mermaid
flowchart LR
  GitHub[GitHub PillB/vocal-singing-training] -->|main / Pages build| Pages[pillb.github.io/vocal-singing-training]
  GitHub -->|separate explicit Wrangler deployment| Worker[Cloudflare entitlements Worker]
  Pages -->|API / signed license / optional progress sync| Worker
  Worker --> KV[ENTITLEMENTS KV: paid state and webhook indexes]
  Worker --> D1[DB D1: accounts, grants, progress, reports, events]
  Google[Google Identity Services / OAuth project] -->|ID token verified by Worker| Pages
  Pages --> Local[Browser localStorage and IndexedDB recordings]
  Rails[Payment providers: not activated in source] -. signed webhooks .-> Worker
```

**These are separate deployments.** A successful Pages build does not update
the Worker. A Cloudflare Workers & Pages screen has Workers and Pages projects;
the current backend replica needs a Worker, KV and D1. A future frontend
migration is a separate release, tracked by subscription PR54.

| Service / resource | Location and purpose | Evidence / current confidence | Operator record |
| --- | --- | --- | --- |
| GitHub repository | [PillB/vocal-singing-training](https://github.com/PillB/vocal-singing-training) | Verified repository; `main` is the deployment source. Author email is not proof of the account's current primary email. | Private inventory: GitHub owner, recovery and repository permissions. |
| GitHub Pages | [Old address](https://pillb.github.io/vocal-singing-training/): since the move, only pages that forward to arialto.com and the bridge that brings saved practice across (`qa/build-moved-site.mjs`, docs/55 *After the move*) | Pages API verified legacy deployment from `main:/`, built, HTTPS enforced and CNAME null. From 2026-12-11 `.github/workflows/deploy.yml` publishes only a main commit that passed Quality, once Source is set to GitHub Actions (docs/54, same date). Check deployment SHA separately from PR CI. | GitHub → Settings → Pages; successful build/deployment run URL and SHA. |
| Production Worker (vocal-studio account) | `api.arialto.com` | The server's own domain since the move to arialto.com ([docs/55](55-CLOUDFLARE-FRONTEND.md), *After the move*): a custom domain on this Worker, named in `js/billing-config.js` and every page's CSP; `SITE_ORIGIN` is `https://arialto.com`. Its workers.dev address, `vocal-studio-entitlements.vocal-studio.workers.dev`, stays on as the address the deploy scripts probe. Configured in `js/billing-config.js` and every page's CSP since PR #107. Provisioned 2026-12-07 in the vocal-studio Cloudflare account (owner: Pablo's Cloudflare login, named in the private record) with its own D1, KV and signing key (kid `k1`). Deploys use an Account API token scoped to that one account, never `wrangler login`. **Verified 2026-12-24:** redeployed from main `a037b3d` with `vt-setup-vocal-studio.sh` (token-only, restore point taken first). `/v1/health?probe=1` names `a037b3d`: db and KV ok, signing key set, events off. `/v1/jwks` still publishes `k1`, the key the site verifies with, and all 37 routes the site calls answer (`qa/worker-routes.mjs`). Before that it ran `11de208` from 2026-12-08, without `/v1/voice-type/calibration` and `/v1/voice-type/counts`. **Unverified:** no encrypted off-repository D1 export or restore drill yet (Time Travel is the only backup), and no health alert armed for this host. Accounts, licences and progress on the original Worker were not migrated: those users sign in again, and licences signed by the old key stop verifying. | `.deployment-local/vocal-studio.json` (private record) and `vocal-studio-receipts.txt`: account, source SHA, live version, rollback version, D1 bookmark and JWKS fingerprint for each deploy. |
| Original Worker (no longer called) | `vocal-studio-entitlements.vocalstudio-pe.workers.dev` | The site's backend until PR #107. It lacked 17 of the 36 routes the site called. Historical live health confirms service existence. **Source account owner is unresolved.** | Private inventory: source account ID, membership, versions, bindings and signing-key backup reference. |
| Earlier selected Cloudflare account (replica only, not production) | Authenticated login record is private | Production moved to the vocal-studio account (first row) with PR #107. Wrangler verified the selected login on 2026-11-25. Its subdomain is `pablo-illescas-buendia`. Successful complete API listings found **zero Workers, KV namespaces, D1 databases and Pages projects** before replication. This does not prove the source Worker is absent from other accounts. | `.deployment-local/cloudflare.json`; `docs/SERVICE-ACCOUNTS.local.md`. |
| Replica Worker | [Replica health](https://vocal-studio-entitlements.pablo-illescas-buendia.workers.dev/v1/health?probe=1) | Created from main `43374b7`; version `e05e4a17-53c0-430e-82d5-93d08a20d61d`. D1/KV/writes probes passed; fresh signing key, Google configured, trial7, reports on, events off, payment rails off. **Not called by the frontend:** it never served production, and since PR #107 the site uses the vocal-studio account's Worker. | Destination account/bindings, source SHA, version, health and JWKS fingerprint. |
| Cloudflare frontend preview | [vocal-studio static Worker](https://vocal-studio.pablo-illescas-buendia.workers.dev/) | Created2026-11-26 from main8c87acc, version29b171b5-afc0-495d-a9b7-5f64d520a4b8. HTML/all77 assets and security headers verified. Explicitly local practice; API/accounts/payments/sync off. Not a production account migration. | [Frontend release record](55-CLOUDFLARE-FRONTEND.md); ignored frontend inventory/deployment receipts. |
| Production site | `arialto.com`, Worker `arialto-site` in the vocal-studio account | `qa/build-cloudflare-site.mjs --production` since 2026-12-24 ([docs/55](55-CLOUDFLARE-FRONTEND.md), *Production on the app's own domain*), deployed by `deploy.yml` job `site` for every tested main commit (repository secrets `CLOUDFLARE_API_TOKEN`, an account token with Editor on this Worker only plus Workers Routes Edit and Zone Read on arialto.com, and `CLOUDFLARE_ACCOUNT_ID`). The Worker was created empty on 2026-12-24 so that token needs no Admin role. `www.arialto.com`, `arialto.app` and `www.arialto.app` redirect to it (301, Single Redirects on proxied placeholder records). `soporte@arialto.com` forwards to the owner's Gmail (Email Routing; catch-all drops). Check it with *Deployed Pages verification*, target `production`. | The cutover's deploy receipt. |
| KV `ENTITLEMENTS` | Worker binding, not a GitHub file | Paid entitlements, bearer-license indexes, webhook deduplication and health flags. Checked-in IDs are placeholders. Resource titles are not proof of ownership. | Exact namespace ID and preview ID in private deployment record; preview must differ. |
| D1 `DB` | `vocal-studio-accounts` database | Accounts, identities, hashed sessions, trials/grants, progress revisions, reports and anonymous events. Schema is in `workers/entitlements/src/schema.js`. | Exact database ID, account, backup/export reference and restore test. |
| Google Cloud OAuth | Project number prefix `636631700114`; public web client in `wrangler.toml` | Public client ID is configured; owner email/project ID are **not established** by the client ID. Verify IAM and OAuth Clients in Cloud Console. | Private inventory: project ID/number, owner members, consent support email and authorized origins. |
| Cloudflare secrets | Worker Settings → Variables and Secrets | Values cannot be recovered by listing secret names. Never rotate a signing key because a lookup failed. | Secret **names and password-manager item references**, never values. |
| Health alarm / CI | `.github/workflows/health-ping.yml`, `quality.yml`, `live-pages.yml` | Repository variables API returned **zero variables**, so the alarm is not armed. Release verification checks deployed HTML/all versioned assets, then live Playwright. These do not replace real microphone/device checks. | Variables, notification recipients and latest successful alert drill/run. |
| Browser storage | `pillb.github.io` origin | `vt_*` localStorage keys; profile-scoped progress/settings/days; `vt_account_session_v1` bearer session; IndexedDB `vt_recordings_db` / `recordings`. Recordings remain local. Other Pages projects on the same origin share storage quota. | Export user data before clearing storage or changing origin. Browser exports are not server backups. |
| Local configuration | This checkout and the historical Documents/GitHub checkout | Historical checkout has uncommitted resource IDs. Do not overwrite it with pull/autostash or publish its local TOML. Temporary `/tmp` artifacts are **not durable backups**. | Private inventory lists exact paths and their roles; use durable encrypted backup/password manager for recovery. |
| Claude / Codex / Composio | Development tools and historical sessions | Git authors `Claude` / `claude[bot]` identify tooling, not hosting ownership. Composio GitHub connection is deployment tooling, not the backend. | Login/recovery refs belong in private inventory, separate from production credentials. |

## Supported providers are not proof of existing accounts

| Integration | Code and source configuration | What is still unknown |
| --- | --- | --- |
| Creem | Intended international checkout rail; both checkout links and product IDs empty. | Merchant approval, owner email, products, webhook secret and payout account. |
| Mercado Pago Perú | Intended Peru/LATAM rail; links and plan IDs empty. | Merchant account, owner email, plan, webhook/access token and bank settlement. |
| Stripe | Worker supports signed events; retained fallback, no selected market or checkout links. | Whether any merchant account exists. Do not infer one from supported code. |
| Resend / Brevo / MailerSend | Supported alternatives; `EMAIL_PROVIDER` and `EMAIL_FROM` empty. | Account and verified sender/domain; no email provider is activated by source config. |
| Google AdSense / affiliates | `adsEnabled=false`; publisher/slot IDs and affiliate URLs empty. | Approved publisher or partner accounts; ads are not configured. |
| Polar / Paddle / Gumroad / Lemon Squeezy | Research alternatives in operator/payment docs. | No deployment/account evidence found. |
| Culqi / Openpay / Niubiz / Yape / Payoneer / banks / SUNAT / Indecopi | Business, regulatory or fallback discussion in the Peru runbook. | These mentions do not establish project accounts, contracts or registrations. |
| Historical-score archives | LOC, Rochester and Johns Hopkins links in the song library. | External references, not storage owned by this project; monitor edition links without substituting copyrighted arrangements. |

Pending [PR54](https://github.com/PillB/vocal-singing-training/pull/54) additionally
researches Shopify, Dodo, PayPal and Patreon and proposes Cloudflare Pages on
an owned domain for future subscriptions. Its87 changed files were checked for
account/email clues: checkout links/product IDs remain empty, API checkout is
off, and no new verified operator email was found. It proposes an application
to Paddle; that is not evidence of an approved merchant account. A Cloudflare
Pages project, domain registration and branded support mailbox remain
**unprovisioned/unverified**. GitHub's [Pages terms](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
restrict sites primarily facilitating commercial transactions/SaaS; keep
payment activation and any frontend migration behind that release's review.

## Email evidence and private record

The selected Gmail is verified by Wrangler identity. The historical login clue
`pillescasdies` now has a verified Gmail address on the **Composio development
account**, recorded privately; this does not prove Cloudflare ownership. The examples
`ana.perez@gmail.com`, `anaperez@gmail.com`, `first.admin@gmail.com`,
`second.admin@gmail.com`, `hola@tudominio.com` and the test-suite addresses are
documentation/fixture examples, not discovered operators. Bot noreply addresses
are author metadata. No verified support/refund mailbox was found.

The complete private address-to-service evidence list is
`docs/SERVICE-ACCOUNTS.local.md` (ignored by git), with binding IDs and deployment
targets under `.deployment-local/` (also ignored). It contains no passwords,
tokens, signing private keys or bearer licenses. **Ignored files are not shared
or backed up by git:** keep a durable encrypted backup, record its location in
the private inventory, and give a recovery operator access. Never claim a
password-manager backup exists until an actual item/reference has been saved.

Each private service entry needs: service and environment; login email;
account/project/resource ID; owner and recovery administrator; URL; data held;
credential-name → password-manager reference; last verified date/method;
deployment source SHA and live version; backup/restore reference; renewal or
billing responsibility; unresolved gaps. Unknown is a valid value; inference is
not verification.

## Deploy current main without overwriting private configuration

Use `./wrangler.sh --help`. The wrapper fetches **current remote main**, archives
that exact SHA into a temporary directory and combines its versioned policy
with **only** the private account/resource fields. It does not pull, autostash,
switch branches, copy an old full config over main or provision resources.
Python 3.11+ parses TOML; Node 22+, git, tar and pinned Wrangler 4.144.0 are needed.

1. Sign in with the login in the private record (`npx wrangler@4.144.0 login`).
2. Populate `.deployment-local/cloudflare.json` from the private inventory.
3. Run `./wrangler.sh --plan`: freshly fetched SHA, identity/account, actual
   account subdomain, namespace/database membership, signing-secret presence, matching JWKS,
   single 100% rollback version, Worker build and a D1 Time Travel bookmark
   must all pass.
4. Run `./wrangler.sh --deploy`. It repeats preflight, checks main did not move,
   records the D1 bookmark as its last read before the first write,
   deploys with anonymous events off and the commit stamped as `SOURCE_SHA`,
   then requires `/v1/health` to name that commit, real D1/KV read probes and
   unchanged signing identity. Failure stops with a private rollback receipt;
   it does not blindly repeat a write or automatically undo database changes.
5. Validate authenticated admin/progress/trial flows and physical-device audio
   separately. `--enable-events` is an explicit analytics opt-in, not a claim
   that a human inspected the admin page.
6. Update this map and the private record with the source SHA, before/after
   version, probe and browser run URLs. A new destination needs a separately
   reviewed frontend URL/JWK change and cache-version bump.

The tool may be started through a folder link: macOS's temp folder
`/var/folders` is one, to `/private/var/folders`, and the operator's
`vt-redeploy.sh` checks main out there. Until 2026-12-25 the tool, started that
way, exited at once with nothing printed and nothing deployed, because Node
names a module by its real path; it now compares real paths
(`tests/node/deploy-main.test.mjs`, mutants OP58 and OP59 in the ops set; an
import, such as the redeploy's token check, still never starts it).

The wrapper rejects inherited Wrangler environment/name/API overrides and new
unsupported main resource shapes. It records the before and actual after
version IDs and verifies the new version's source-SHA message annotation.
If another deployment changes the rollback target during preflight, it stops.
This is optimistic concurrency: Cloudflare does not provide an atomic lock
against a different operator deploying between the final check and the write.
Use one operator at a time and inspect version/receipt evidence on any mismatch.
An interrupted process can leave `.deployment-local/deploy.lock`; check live
versions and the receipt before removing a stale lock. For an explicit version
rollback, use the receipt's account ID and previous version with
`CLOUDFLARE_ACCOUNT_ID=<account> npx wrangler@4.144.0 rollback <version> --name vocal-studio-entitlements`
from the repository root. A rollback does not restore D1/KV state.

For the data, the receipt's `d1Bookmark` is the database as it was just
before the first write. D1 Time Travel keeps restore points for 30 days on
Workers Paid and 7 on Free. `npx wrangler@4.144.0 d1 time-travel restore
vocal-studio-accounts --bookmark=<d1Bookmark>` (with the same account ID)
puts every table back to that moment. That includes discarding sign-ins,
trials, progress and reports written since, so it is a last resort for a
deploy that damaged data, not an undo for a code fault; prefer the version
rollback and a forward fix. KV has no point-in-time restore, and the schema
only ever adds tables and indexes, so an older Worker keeps working on newer
data. The wrapper refuses to write when D1 reports no bookmark.

After Pages deploys, `Deployed Pages verification` checks the deployed index
and every stamped asset against the checked-out release, then runs live
Playwright. It can also be dispatched manually after a known successful Pages
deployment. Stale HTML, same-version changed assets and HTTP404 controls fail;
there is no automatic retry that could conceal an incorrect deployment.

### After a deploy that carries the payment reconciliation (docs/68)

The worker has two crons from this release: the sweep at 09:17 UTC and the
reconciliation against Creem and Mercado Pago at 09:47 UTC. The
reconciliation reads with the same `CREEM_API_KEY` and `MP_ACCESS_TOKEN` the
checkout uses, and is skipped (`probe.reconcile: "skipped"`) where neither is
set. Its endpoints and response shapes were read in the providers' API
references and faked in the tests, never called live, so on the first deploy
with either key set: sign in as an admin, call `POST /v1/admin/reconcile`,
and read `status`, `stats` and `errors`. `provider_bad_json`, an empty list
where subscriptions exist, or a wall of `unknown_at_provider` findings means
a shape differs from the reference; acknowledge nothing until that is
understood. The health probe turns 503 on a confirmed mismatch, a run that
could read nothing, or no run for 50 hours, and the health-ping issue names
which. On the Workers Free plan a cron has 10 ms of CPU, enough for a few
dozen subscriptions; past that the run is cut off and the probe goes
`stale`, which is the signal to move to the Paid plan.

## Retrospective: why ownership and release status were lost

Historical Claude output records a successful `vocalstudio-pe` redeploy on
2026-09-24 and reused storage/key, but no reliable account-owner record. Public
git author addresses, OAuth client IDs and Worker hostnames were subsequently
treated as ownership clues. Meanwhile Pages updated automatically and the
Worker stayed on old policy. The selected account's successful empty inventory
finally distinguished **wrong account** from **no existing service**.

The old setup pipeline also conflated failed secret listing with key absence;
it now requires successful, well-formed top-level array inventory. An error
object containing nested `[]` is rejected, not interpreted as an empty account.
The old redeploy helper checked a branch name rather than current remote main,
and could probe a URL different from its deployment target. The wrapper binds
the URL to the authenticated account, checks real bindings and exact source,
and preserves private ownership/version evidence on each run.

For first creation, inventory the destination first and use scoped resource
names. Provision explicitly; keep a replacement on its separate URL. Without
source access, **fresh accounts/storage/keys are a replacement, not a migration**.
Do not switch production or claim existing grants, licenses or progress moved.

## Decision record, regression and drift review

| Alternative / failure | Decision and measurable test | Trade-off |
| --- | --- | --- |
| Pull/autostash the operator checkout vs isolated fresh-main snapshot | Archive fetched SHA; newer main policy wins while private binding overrides remain local. Wrong/stale main and unknown override negative fixtures must fail. | Needs network and temporary disk; local unpublished changes are deliberately absent from the deployment. |
| Automatically recreate missing resources vs fail on ambiguous API failure | Authenticate and inventory first; list failure is not empty inventory. No key generation on secret-list failure. | First creation needs an explicit provisioning operation. |
| Enable all features after superficial health vs real binding reads | Require `?probe=1` DB/KV `ok`, correct origin/policy and same JWKS. Missing probe, HTTP503, changed key and wrong-account fixtures fail. | Reads cannot prove writes, payment correctness or real user/device behavior. |
| One public inventory vs split operational records | Public topology and gaps; private ownership/config and password-manager references. | Private records require their own backup and maintenance; no personal admin addresses in public git. |

Red-team rounds: malformed IDs/unknown overrides; stale-main and account races;
operator recovery and missing rollback; signing/trial/data continuity;
integration/privacy/credential leakage. No UI or scientific scoring changed;
aesthetic/pose review is not applicable to these operator documents. New remote
binding shapes, secret-list schema changes, removed services, expired login,
renamed resources and missing backups must stop or be marked **unverified**,
never silently treated as successful migration.

Primary references: [Wrangler configuration/source of truth](https://developers.cloudflare.com/workers/wrangler/configuration/),
[deployment and rollback commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/),
[identity commands](https://developers.cloudflare.com/workers/wrangler/commands/general/),
[secret preservation](https://developers.cloudflare.com/workers/configuration/secrets/),
[D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/).

## Verified implementation results

The guarded wrapper was exercised against the actual replica: it fetched main
`43374b7fb748cd56f6eb42356e635be596f94a4b`, preserved the signing key, deployed
version `80f192ee-58ca-4f72-9b32-281a77618c20`, verified its source annotation,
and passed D1/KV/JWKS checks with events off. The previous version and private
receipt were copied into the canonical workspace's ignored directory.

Final local core: **1359 passed,0 failed,2 existing billing TODOs**. All nine
ops mutants were killed and restored. Independent QA reproduced and then
retested wrong-account URL, environment overrides, secret-inventory errors,
changed/unchanged/concurrent versions and failed final analytics verification.
Hosted CI and the post-merge live Pages Playwright run remain separate evidence;
these results do not establish physical-device, payer, human-admin or migrated
data validation.
