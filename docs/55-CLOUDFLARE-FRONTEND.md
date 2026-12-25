# Cloudflare frontend — PyArcana deployment adaptation

Evidence date: 2026-11-26 (America/Lima). The new
[Cloudflare frontend](https://vocal-studio.pablo-illescas-buendia.workers.dev/)
is an explicitly labeled **local-practice preview**. Existing accounts,
purchases and sync remain on the [current app](https://pillb.github.io/vocal-singing-training/).
This does not migrate users, licenses, recordings, local storage or Google
OAuth authorization to another origin.

## Reference and route selection

The user's [PyArcana web route](https://pyarcana.dev/#ruta-web) was inspected
through its actual deployed JavaScript, including `despliegue.cloudflare`.
Its relevant model is a static asset directory published by Wrangler to a
Worker, with server-dependent work kept separate. Do not infer that the course
itself uses the same hosting architecture merely because it teaches this.

Alternatives reviewed before execution:

| Route | Decision / expert objection | Trade-off |
| --- | --- | --- |
| Serve the complete repository as static assets | Reject: private operator records, server files, tests and tools can become public | Build an explicit public package from committed files only. New asset types need deliberate authoring changes. |
| Add frontend files to the existing entitlements Worker | Reject for this release: mixes frontend publishing with unresolved account/data/key continuity | A separate static Worker has an independent version and does not touch D1/KV/secrets. Two services need separate deployment records. |
| Point the new origin at the old backend immediately | Reject: CORS, token audience, OAuth origins, browser storage and payer continuity are not established | Preview closes account/API configuration and tightens outgoing CSP; existing users keep the current URL. |
| Static Worker preview, with clear local-only scope | Selected: minimal runtime and no new server handler, database or account migration | Full account/sync/admin sign-in is unavailable in this preview until the recovery/origin gates pass. |

## Reproducible release package

`qa/build-cloudflare-site.mjs` reads an exact commit with `git show`, not the
operator's working tree. It permits the six public HTML pages, manifest-listed
JS/CSS assets and the explicitly required curriculum JSON. It rejects symlinks,
path traversal, server paths, stale asset hashes and unexpected backend config.
Dirty/untracked files cannot enter. An existing output directory is refused.

The preview empties the API base without disabling signature verification or
turning on demo Pro. It updates that script's hash/version and every page's
reference, adds the ES/EN local-practice notice, noindex and security headers,
and emits `release.json`. Response CSP blocks off-origin APIs and identity
frames; local microphone, audio and recordings remain permitted. Missing
assets return404 rather than an HTML fallback that could hide broken scripts.
HTML uses Cloudflare's automatic trailing-slash handling; `.html` links can
redirect to their equivalent clean paths.

The output has **88 public files, including77 versioned assets**. Neither
`.git`, `.env`, `workers/`, private inventory nor repository-root contents are
uploaded wholesale. The generated auth filename contains multiple dots; an
initial validator wrongly rejected it. The corrected rule accepts dotted
basenames while rejecting dot-segment/traversal paths, with a positive fixture
and actual-main packaging regression.

Example preparation from a reviewed checkout containing the packager:

```sh
git fetch https://github.com/PillB/vocal-singing-training.git refs/heads/main
git rev-parse FETCH_HEAD
# Supply that full verified SHA and a new empty/nonexistent output path:
node qa/build-cloudflare-site.mjs <exact-main-sha> <new-output-directory>
npx wrangler@4.144.0 deploy --dry-run --config <new-output-directory>/wrangler.json
```

Before a real deploy, verify the selected login/account, actual subdomain and
existing Worker/version; record the rollback target and source. Use the
account from the private inventory, not an inferred email/author association.
The first creation verified that `vocal-studio` did not exist. An update must
record and check its current version instead of reusing an empty-target claim.
Do not auto-retry an uncertain deployment.

## Deployment and validation evidence

- Source main: `8c87acc4627b0308bd19c5145fdce37ef1cd4e9c`.
- Static Worker: `vocal-studio`, selected account subdomain
  `pablo-illescas-buendia`; verified identity and absent target before creation.
- Deployed version: `29b171b5-afc0-495d-a9b7-5f64d520a4b8`.
- Wrangler4.144.0 dry-run passed; no server bindings were present.
- Independent QA packaged real main and verified all166 local HTML
  src/href references. The billing config evaluates to API empty, required
  signatures true, demo unlock false.
- Independent HTTPS verification matched index and all77 asset hashes.
  Index SHA256: `61e83138cc37f58f4a2c1c5c8a4686913e64bf5a743b4cc1deb9b24e0afca865`.
- Response CSP/noindex checked; `.env`, `.git/config`, Worker TOML,
  a missing JS asset and `_headers` each returned404.
- Packager fixtures pass; OP10–OP12 mutations are killed (backend left on,
  forbidden server path admitted, outgoing CSP widened). OP11's first control
  was reordered so it fails on an actual attempted server-file publication,
  not merely a changed error message.

Hosted Chromium **9/9 passed** on the actual preview, including disabled
sign-in and no off-origin requests: [run45936989152, job140302364504](https://github.com/PillB/vocal-singing-training/actions/runs/45936989152/job/140302364504).
That job also rebuilt the declared source and verified deployed bytes.
The existing GitHub Pages site independently matched current main's HTML and
all77 assets. Actual iOS, acoustic audio, mobile/zoom/assistive-technology
inspection and authenticated migration remain unverified.

`Deployed Pages verification` now has
a `cloudflare-preview` target and exact `source_sha` input. It rebuilds that
ancestor commit, checks deployed bytes, and runs the live Playwright suite.
The configuration test requires the local-practice notice, disabled sign-in
state and no external request; current Pages instead requires the original
API config. A matching static package is not proof of microphone acoustics or
physical iOS behavior.

## Production on the app's own domain

Added 2026-12-24 for the move to `arialto.com` (the plan is the project doc
"Moving the app to arialto.com"). `--production` packages the same files
as GitHub Pages serves, plus the two landing pages (`voz/`, `voice/`) and
their preview pictures, which the preview left out:

```sh
node qa/build-cloudflare-site.mjs --production --site https://arialto.com \
  --api https://api.arialto.com <exact-main-sha> <new-output-directory>
```

Unlike the preview it rewrites nothing. A commit is refused unless its
`js/billing-config.js` already names `--api`, every page's own content
security policy lets it reach `--api`, and every canonical, language and
preview link a page gives about itself is on `--site`. What was reviewed and
tested is then byte for byte what is served. It adds only:

- `_headers`: HSTS (one year, subdomains), `frame-ancestors 'none'` and
  `X-Frame-Options: DENY` (a `<meta>` policy cannot forbid framing),
  `Cross-Origin-Opener-Policy: same-origin-allow-popups` (Google's sign-in
  popup and the practice carry-over popup both need their opener), a
  microphone permission for this site only, and `noindex` on `/admin*` and
  `/qa/*`. Each page's `<meta>` policy still governs scripts and connections;
  the header policy only adds what a `<meta>` cannot say, so the two never
  disagree.
- `robots.txt`, `release.json` (source commit, site, server) and
  `wrangler.json`: Worker `arialto-site`, a custom domain on the site's host,
  `workers_dev` off so no second public copy exists.

`--rehearsal` builds a commit whose pages still name the old addresses (main
before the cutover PR), for a check on the real domain before the switch. It
then sends `noindex` on every response and a `robots.txt` that disallows all,
so the rehearsal is never indexed as a duplicate.

Tests: `tests/node/cloudflare-site.test.mjs` packages fixtures and main's own
commit; for main it checks that every local `src` and `href` in every
published page, the lazily loaded bundles included, is served (120 on
`4c7c9a2`). Mutants OP33–OP39 (ops set) plant a commit that calls another
server, a page whose policy cannot reach it, a page that names another
address as its own (a look-alike host included), preview links left
unchecked, the landing pages left out, framing allowed and an indexed
rehearsal; all seven are killed. Self-links are read per tag, so `href`
before `rel` or single quotes do not slip past.

Not yet verified: a real deploy. It needs the domain in the vocal-studio
account, and a token with zone permissions for custom domains.

## Carrying saved practice across

Added 2026-12-24 (`js/origin-move.js`, `move.html`, `js/move-bridge.js`).
A browser keeps practice per address, so on `arialto.com` every visitor starts
empty although `pillb.github.io` still holds their takes. The app at the new
address shows a notice, "¿Practicabas en la dirección anterior?", to a browser
that arrived from the old one (`?from=old`) or has no practice yet. Its button
opens `move.html` on the old address in a popup, which posts this browser's
practice to the new address and closes.

| Travels | Stays at the old address |
| --- | --- |
| Every profile's sync bag (takes, plan, reviews, hold logs, goals, achievements, days, loop, pitch checks) and the profiles' names | Sign-in, licence, plan and billing: never read, refused if named, and deleted once the move is kept |
| Learner settings (language, microphone, octave, reminders, tours, analytics opt-out, sync owner) | Browser id, A/B arms and the EU consent answer: the new address asks again |
| | Recordings (IndexedDB, megabytes each) |

Why this way: a cross-site iframe reads a partitioned, empty storage in
Chrome, Firefox and Safari, so the old address must be a top-level window.
`postMessage` lets the browser attest the sender's origin; the old page posts
only to the configured new origin, and the new page keeps only an answer from
the old origin, from the popup it opened, with its one-time nonce. The payload
is checked against an allow-list at every level and a 4 M-character cap, then
merged with `VTSync.mergeBag` (never an overwrite; with no merge function it
keeps nothing). A browser with no practice at the new address takes the old
settings over the defaults the app wrote on arrival; one that already
practised there keeps its own. The import tells the sync, so a signed-in
learner's account gets the practice too.

Kept means stored. When this browser's storage is full or switched off, a
write is held in page memory only (QA-47) and would be gone on the next load.
Then the import keeps nothing, takes no settings, sends no acknowledgement
and says why ("move.fail.full"); the old address keeps its sign-in and its
practice, so the learner can free space and tap again. After a kept move the
page reloads once, so the open views and the settings the app had already
applied (the microphone's sensitivity, the language) are read from what
arrived; the result line is shown after that reload, once (a flag in this
tab's sessionStorage). A signed-in learner's sync runs on that load: its
cycle merges the stored practice with the account, so the reload loses no
push.

Opening `move.html` directly signs nobody out: credentials are deleted only
after the new address acknowledges a kept move. `move.html` is on GitHub
Pages from the merge on, inert until the new site opens it.

Tests: `tests/origin-move.spec.js` (MV1–MV9) runs the shipped `move.html` and
app on two real origins of the test server (127.0.0.1 and localhost, two
sites, two storages); `tests/node/origin-move.test.mjs` checks each refusal
against the real exporter's payload and a storage that refuses writes.
Mutants OM1–OM22 (syncing set) are all killed.

Known limits: a popup blocker stops it (the notice says how to allow it);
practice made at the old address after the move needs another tap; the
staff session lives in a tab's sessionStorage, which the popup cannot reach.

## After the move

The cutover change is held until `arialto.com` and `arialto.app` are in the
vocal-studio Cloudflare account. What it changes:

| Where | Before | After |
| --- | --- | --- |
| Every page: CSP `connect-src`, canonical, hreflang, `og:url`, `og:image` | `vocal-studio-entitlements.vocal-studio.workers.dev`, `pillb.github.io/vocal-singing-training/` | `api.arialto.com`, `arialto.com/` |
| `js/billing-config.js` `apiBaseUrl` | the workers.dev address | `https://api.arialto.com` |
| Worker `wrangler.toml` | `SITE_ORIGIN` and `LIBRO_PROVIDER_SITE` on GitHub | `https://arialto.com`; route `api.arialto.com` as a custom domain; workers.dev kept |
| `deploy.yml`, after Quality passes on `main` | Pages publishes the whole tested tree | job `site` deploys the tested commit's production package to `arialto.com` and checks its bytes; only then Pages publishes the forwarding site, `qa/build-moved-site.mjs` |
| Live check (`live-pages.yml`) | the app at the old address | `pages`: the forwarding site and `tests/moved-site.spec.js`; `production`: the package on `arialto.com` and `tests/live-pages.spec.js` |

**The old address.** GitHub Pages cannot answer with a 301, so each page the
app had there becomes a page that forwards to the same page on the new
address, the way `jekyll-redirect-from` does it: `js/moved.js` keeps the path,
the query (a payment that started before the move returns there with its
session) and the anchor; a `<meta http-equiv="refresh" content="0">` forwards
a browser without scripts; a canonical link names the new page for search
engines, which read an instant refresh as a permanent move. Any other path
lands on `404.html` and forwards the same way. The home forwards with
`?from=old`, which is what makes the new site offer to bring the practice.
`move.html` and the three scripts it runs stay byte for byte. Nothing of the
app stays: an app left there would call a server whose CORS and licence
audience now name only `https://arialto.com`. The new address is read from
`js/origin-move.js` at build time, so the forwarders and the bridge cannot
name different sites.

**Order, and what is done by hand.** Done in Cloudflare on 2026-12-24: the
two domains moved into the vocal-studio account and active there;
`api.arialto.com` a custom domain of `vocal-studio-entitlements` (so its
certificate exists before anyone is sent there); the three redirects below;
`soporte@arialto.com` forwarded by Email Routing; and an empty Worker
`arialto-site` with workers.dev and preview addresses off. Creating a Worker
takes the Workers Admin role, deploying an existing one only Editor
([Workers authorization](https://developers.cloudflare.com/workers/authorization/workers/)),
so the empty Worker lets the deploy token be limited to it. Still by hand
before the merge: `https://arialto.com` added to the Google client's
authorized JavaScript origins; the repository secrets `CLOUDFLARE_ACCOUNT_ID`
and `CLOUDFLARE_API_TOKEN`, an account token of vocal-studio with Editor on
the Worker `arialto-site` (scope Specified Workers) and Workers Routes Edit
plus Zone Read on arialto.com (scope Specified Domains), no expiry; Pages
source set to GitHub Actions. That token cannot change or delete the server.
Then merge. When Quality passes, `deploy.yml` puts the app on
`arialto.com`, checks it, and only then turns the old address into
forwarders; without the secrets the `site` job fails and the old address
keeps serving the app. Last, `vt-redeploy.sh` deploys the server from that
`main`, which flips `SITE_ORIGIN` to `https://arialto.com`. Between the
forwarding going live and that redeploy, practice works on `arialto.com` but
sign-in and Pro checks do not, so run it right away. `www.arialto.com` and
`arialto.app` redirect to `https://arialto.com` with the path and query kept
(Single Redirects, status 301; proxied placeholder records).

**The server's address.** `deploy-main.mjs` accepts one route only: a custom
domain that is a bare host under `SITE_ORIGIN`'s domain. A pattern such as
`arialto.com/*` would put the API in front of the site. The workers.dev
address stays on: the deploy scripts probe there, independent of DNS, and a
rollback to a version from before the move still answers. `redeploy.sh` stops
when the live `siteOrigin` differs from `wrangler.toml`.

**What a learner sees.** Licences are signed for `SITE_ORIGIN`, so after the
move everyone signs in once on `arialto.com`; the account restores Pro and
synced progress. Practice saved only in the browser comes across with
"Traer mi práctica" (previous section).

The `site` job keeps the token in its deploy step only, after the build ran
without it, and pins Wrangler. The token is long-lived, unlike the operator's
day tokens: it is scoped to one account and one zone, and rotating it is a
secret update.

Tests: `tests/node/moved-site.test.mjs` (the build, every forwarder, the
mapping, refusals) and `tests/moved-site.spec.js` MF1–MF6 (the built site at
the real old URL through request interception: query and anchor kept, the
home's `?from=old`, `404.html`, no scripts, the bridge stays, no policy
error); `tests/node/pages-deploy.test.mjs` for the `site` job and the order.
Mutants OA1–OA12 (syncing set) and OP40–OP50 (ops set: the Pages upload, the
live check, the route guard, the redeploy's site check, the noise filter's
look-alike label, the `site` job's order, token guard, byte check, commit and
checkout) are all killed.

Rollback: revert the cutover merge on `main` (Pages publishes the app at the
old address again once Quality passes) and `wrangler rollback` the Worker to
the version the cutover receipt names. The custom domain can stay attached.

## Remaining gates and maintenance

Keep the preview distinct until source ownership/backup recovery, explicit
data/license strategy, Worker origin/audience, Google authorized origin,
authenticated admin/progress tests and real-device audio pass. Browser-local
data on GitHub Pages does not appear on `workers.dev` automatically. Payments
stay off while the documented PR54 authorization/concurrency blockers remain.

Update the public inventory, private receipt, ledger and wiki after each
deploy. Private identity/resource details and the full deployment output are
under ignored `.deployment-local/`; they are not encrypted external backups.
Record a real restore drill before claiming recovery readiness.

Primary platform references rechecked this round:
[static assets](https://developers.cloudflare.com/workers/static-assets/),
[asset directory and ignores](https://developers.cloudflare.com/workers/static-assets/binding/),
[HTML routing](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/),
[response headers](https://developers.cloudflare.com/workers/static-assets/headers/),
[URI path segments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Path).
