# Release ledger — 2026-11-26

## Feature completion follow-up — 2026-11-27

The subsequent [recent-PR red-team round](60-FEATURE-COMPLETION-2026-11-27.md)
integrates PR58 phone fit and PR59 session/active-time/reminder fixes with
main03f59bc. It additionally corrects late-hidden permission credit, rate
ladder wall-time scoring, and a reproduced cross-tab account-pull data loss.
Weekly days and sessions are labeled separately and existing custom targets
are preserved. That branch has its own CI/served-release gate; the completed
deployment below verifies03f59bc, not these newer features. Payment security
completion is isolated on a different branch and payments remain disabled.

## Post-merge verification — 2026-11-27

This entry supersedes the earlier pending/blocked release status below while
preserving those observations as history. [PR55](https://github.com/PillB/vocal-singing-training/pull/55)
merged as `03f59bc0aa854ac1d54a4255cc9312995f4f3568` after its exact head
`54307b81b4b1a7b3714f9ab5f7a74074eb30c7bb` had 37 successful checks and
three intentional manual/nightly skips. The local checkout was brought onto
that main commit after preserving operator documentation as commit `2beaa81`;
ignored identity/configuration files retained their byte hashes. No private
binding file in the historical Documents checkout was changed.

| Target / oracle | Observed result and evidence |
| --- | --- |
| Pages publishing at merged main | [Deployment46001538365](https://github.com/PillB/vocal-singing-training/actions/runs/46001538365) succeeded at `03f59bc`. |
| Production bytes | Independent HTTPS check and hosted verification both matched index.html and all77 versioned assets. An index mismatch, stale same-version asset or HTTP404 fails the existing negative controls. |
| Production live browser | [Job140516303208](https://github.com/PillB/vocal-singing-training/actions/runs/46002164387/job/140516303208), manually dispatched on merged main: Chromium9/9 passed in9.9s. The workflow's automatic post-deployment trigger was not observed this round; manual dispatch is verified. |
| Cloudflare preview | Its separately packaged index/all77 assets were freshly rechecked; its earlier hosted Chromium9/9 remains the browser evidence. Source8c87acc and active version29b171b5 are unchanged. This is local practice only, with accounts/payments/sync off. |
| Deployment regression controls | [Post-merge ops job](https://github.com/PillB/vocal-singing-training/actions/runs/46001539676/job/140516591692) killed all12 mutants, measured0.40s each. The earlier60s allowance remains a conservative scheduling policy, not this measurement. |
| Broader post-merge CI | [Run46001539676](https://github.com/PillB/vocal-singing-training/actions/runs/46001539676) was still running when this entry was saved; contracts/core, integration-focus and ops had passed. Do not label the whole run complete from those jobs alone. |

The round selected independent live-byte checks plus hosted Chromium over
repeating the known broken local macOS browser launch. This checks the deployed
release and avoids relabeling synthetic UI as physical audio evidence. No app
code changed in this documentation round; fresh `npm run lint` passed,
including all14 lint-gate controls. Exact-head core/browser gates are recorded
above rather than rerun against unchanged code. Existing mutation
and malformed-release controls establish the wrong-behavior oracle.

Remaining gates: PR54's checkout/portal issues60/61, original backend
ownership/key/data recovery issue62, authenticated origin migration, actual
iOS/acoustic audio and human accessibility checks. The earlier local latency
failure and four billing TODOs remain recorded. GitHub wiki publication and
health-alarm activation are not claimed. Public documentation excludes private
operator IDs; the ignored receipts are not an encrypted external backup.

## Subsequent deployment round: PyArcana web-route reference

The earlier approval-review limitation below was temporary. On the user's
deployment follow-up, remote reads and deployment became available again;
main/PR heads were refreshed and matched the saved snapshot. The original
round's blocked results are preserved as history, not current final status.

Implemented [Cloudflare static frontend deployment](55-CLOUDFLARE-FRONTEND.md)
using the actual PyArcana deployment lesson and primary Cloudflare docs.
Exact-main8c87acc preview is live, separate from the entitlements Workers.
HTML/all77 asset bytes, headers and private/missing404 controls passed.
The first path validator rejected a legitimate generated filename; independent
QA found it, the rule and a positive regression were fixed before upload.
The first OP11 mutant control depended on diagnostic wording; reorder to test
actual committed-server-file publication first. OP10–OP12 all killed.

The isolated frontend explicitly keeps API/accounts/payments/sync off pending
origin, Google authorization and account/data continuity. That limitation is
visible in both languages, not absorbed as a silent trade-off. Response CSP
blocks off-origin requests while retaining local microphone/audio capability.

The full core suite can now bind its localhost contracts. Initial expanded
tree result:1494 tests,1490 passed,0 failed,4 existing billing TODOs. The two
additional TODOs are VG-100's Stripe/Creem past-due cancellation ordering,
alongside QA-W03 and QA-W07; they are unresolved payment gates, not successes.
Final source checks and hosted live-browser evidence must be recorded against
their actual commit. See docs55 for deployment version and current gates.

A subsequent full-core run reported1497 tests:1492 passed,1 failed,4 TODOs.
The failure was the unchanged five-year milestone performance test:76.9ms
against its60ms budget during parallel execution. Running that exact test in
isolation passed; both its source and the runtime module match main8c87acc.
This suggests load sensitivity but does not prove the exact cause. The failed
run is retained; no threshold, retry policy or runtime algorithm was relaxed.
Require exact-head hosted CI and track this latency failure separately from
the deployment packager's passing functional controls. [Node's execution model](https://nodejs.org/docs/latest-v24.x/api/test.html#test-runner-execution-model)
documents parallel file processes; a single isolated pass does not erase the
parallel failure.

Final deployed-site evidence: Cloudflare live Chromium9/9 passed in
[job140302364504](https://github.com/PillB/vocal-singing-training/actions/runs/45936989152/job/140302364504),
including local-only configuration and no external requests. Both the
Cloudflare package and existing Pages index/all77 assets matched their
respective expected bytes. Issue contexts were published as
[60](https://github.com/PillB/vocal-singing-training/issues/60),
[61](https://github.com/PillB/vocal-singing-training/issues/61) and
[62](https://github.com/PillB/vocal-singing-training/issues/62); issue29 has
the linked deployment update. PR55 carries the implementation; require its
exact-head CI before merge. The GitHub wiki itself is still unpublished;
versioned wiki content is preserved with the code. Physical/mobile/zoom and
authenticated cutover gates are not closed by desktop Chromium.

This is an evidence snapshot, not a claim that all features are production ready.
Public topology: [deployment and recovery](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md).
Research: [learning routes](wiki/Research-and-learning-routes.md).
Publishable issue context: [issue drafts](issues/README.md).
The existing GitHub tracking issue is [#29](https://github.com/PillB/vocal-singing-training/issues/29).

## Baseline, freshness and publication

The last successful GitHub snapshot on this date identified main
`8c87acc4627b0308bd19c5145fdce37ef1cd4e9c`. Remote state can change; re-read
heads and checks before any merge. Saved checks are evidence for their exact
commit, never for an eventual merge commit.

| PR | Last verified head / state | Decision and remaining gate |
| --- | --- | --- |
| [52](https://github.com/PillB/vocal-singing-training/pull/52) | `4c819cffb2b3fc2c3622e2f3595004a0c9a4a794`; merged | Skill routines, historical song tasks and integration fixes are in main. Do not republish its old branch over newer main. |
| [53](https://github.com/PillB/vocal-singing-training/pull/53) | `e9d3a3e143b7f135be6cec57843fd9d8751a9be7`; open, 26 successful / 2 skipped checks | Base is the BreathFlow feature branch. Merge only into that branch after a fresh check; keep PR51 draft pending its physical, human and integration gates. |
| [54](https://github.com/PillB/vocal-singing-training/pull/54) | `48fb14bed099e3f4139c892ebb31b66a0f58fd9e`; open, 41 successful / 1 cancelled / 2 skipped checks | Hold payment release: duplicate-checkout and portal-authorization findings below. The latest saved cancellation is `browser (2)`, not an inferred billing failure. Earlier billing cancellation is historical evidence only. |
| [55](https://github.com/PillB/vocal-singing-training/pull/55) | `d0f2b339592e93a051aba9bb7a759de61ee18f03`; open, 34 successful / 2 skipped checks | Deployment code matches the reviewed implementation. Integrating with newer main exposes the CI omission fixed in this round. Require CI on the combined tree before merging. |

This round's local integration merges that main and PR55 without resetting
either tree. GitHub refresh/merges, issue posting and wiki publishing were
**not executed**: automatic approval review could not complete because of the
session usage limit. No alternate remote write path was attempted. The files
under `docs/wiki/` and `docs/issues/` are saved content, not published pages or
created issue numbers. Remote operations require a fresh snapshot when review
becomes available.

## Root causes, fixes and shared paths

| ID / screen or mode | Actual vs expected; root cause | Fix / evidence / scope |
| --- | --- | --- |
| OPS-01 · service ownership | Existing public Worker was mistaken for a service in the selected login. A hostname, OAuth client ID and git author identify different things. | Complete successful destination inventory was empty before replication. Original Worker exists in another unresolved account. Private inventory preserves verified login/binding evidence; public map marks unknown ownership. No migration claimed. |
| OPS-02 · setup / signing | Failed or malformed secret listing could follow the same branch as a genuinely empty list and generate a new key. | Require command success and a complete top-level JSON array; nested error `result: []` is invalid. Positive existing-key and empty-account cases plus malformed/error controls; OP5 mutation. Shared path: all setup invocations. |
| OPS-03 · deploy / rollback | Local branch name and a separately chosen probe URL could validate the wrong source or account. | `wrangler.sh` archives fresh remote main; verifies identity, actual subdomain, real KV/D1 membership, unchanged JWK, source annotation and before/after versions. OP1–OP4, OP8–OP9 mutations. Concurrency is optimistic; another operator is not atomically locked out. |
| OPS-04 · release assets | PR tests alone cannot detect cached HTML paired with stale stamped scripts. | New release checker compares deployed index and every versioned asset; stale HTML, stale same-version asset and HTTP404 controls. OP6–OP7. Live workflow follows Pages deployment, then runs Playwright. This round's post-merge run is still unverified. |
| INT-01 · CI source drift | Newer main explicitly names Node mutation sets; PR55 adds `ops` only to local defaults. Combined tree silently omitted all nine ops mutants from CI. | Existing matrix oracle reproduced `missing: ['ops']`. Add isolated `ops` job; update L64/L65 anchors and add L67 removal mutant. Green matrix plus L64–L67 all killed and restored. Shared path: every future set addition, not only ops. |
| CUR-01 · skill routine / sync | False pending milestone flags were dropped by true-only merge; plausible unknown stage keys could create phantom milestones. | PR52 uses distinct true earned/seen keys with migration and exact memberships; real merge in both orders and malformed keys. Practice counts remain participation, not competence. |
| CUR-02 · song / onset | Breath length, sex-based keys and acoustic traces were overstated as safety/physiology measures. | PR52 adds rest/short phrases/comfortable key and gentle starts; eight bilingual desk reviews, source-linked score tasks, no recording/modern arrangement copied. Teacher/device validation is separate. |
| BF-01 · save / resume | Retrying after quota failure could count a round twice or overwrite a newer tab's day bag. | PR53 caches the round receipt, merges retry data through real `VTDays.merge`; BF-M15/M16. Same-day max semantics are preserved, not silently changed to additive totals. |
| BF-02 · guide / microphone | Guide audio could remain running when requesting the mic; shared viewport fitter could jump to the stage top. | PR53 stops the real guide context before `getUserMedia`; removes fitter scroll. BF-M14/M18. Earlier smooth-scroll test failure came from probing before navigation settled; retain meaningful scrolled baseline and <=2px oracle. Browser context state does not prove physical speaker sound. |
| PAY-01 · PR54 checkout | Concurrent authenticated requests return two checkout URLs with different request IDs; both paid signed events can bind separate subscriptions. Checking only already-linked subscriptions leaves a pre-webhook window. | Reproduced on `b791748`; latest saved head has identical checkout source. Full outputs: [checkout context](issues/checkout-concurrency.md). Atomic pending reservation plus stable provider attempt identity is required; no fix claimed here. |
| PAY-02 · PR54 portal | A different verified account can link an unbound payer's bearer license, request that payer's portal, and block the actual payer from linking. License access was reused as billing-management authority. | Reproduced on `b791748`; latest saved head has identical checkout/accounts source. [Authorization context](issues/portal-authorization.md). Require authoritative payer/account binding or disable this portal route until established; no real account exploited. |

## Pre-execution alternatives and trade-offs

1. Deploy from an operator's mutable checkout vs an isolated exact-main
   snapshot: retain the latter. It excludes unpublished local changes and needs
   network/disk, but preserves policy and private binding separation.
2. Restore bare `node qa/mutate.mjs` in one job vs add `ops` to the isolated
   matrix: use the matrix. The former recreates QA-75's timeout. Another job
   costs runner setup but makes this gate visible and contains runtime growth.
3. Pretend an unobserved timing is measured vs explicitly budget it: reserve
   **60 seconds per ops mutant**, 9 minutes in a 25-minute job, until hosted
   samples exist. This is a provisional scheduling allowance, not a measured
   performance claim. Capture its `TIME [ops]` line and replace the allowance
   with a conservative hosted rate; keep the half-time-limit gate.
4. Cut over to a new empty Worker vs preserve production while preparing a
   replica: preserve production. The replica has a new signing identity and
   empty user state. No seamless migration exists without source data and
   key/identity continuity or an explicit recovery/re-enrollment design.
5. Copy another course's progress engine vs adapt its learning-flow ideas to
   existing session sets: retain current storage/recorder/engine authorities.
   No new UI or voice-efficacy claim is introduced by the research notes.

## Validation and adversarial rounds

| Round | Attack → defense → observable result |
| --- | --- |
| 1 · malformed / missing | Missing CI set → exact matrix/default parity. Original combined tree fails naming `ops`; revised tree passes eight matrix tests. |
| 2 · race / interruption | Reintroduce monolithic job, omit guards, remove timeout, omit ops → budget/parity oracles. L64–L67 are all killed, files restored. Checkout and portal races remain open, with controlled original outputs saved in issue context. |
| 3 · accessibility / occlusion | No product UI/pose changed in this round. Prior desktop/narrow/zoom/keyboard evidence is linked in docs52; it is not relabeled as a fresh device test. Physical hit testing remains a gate. |
| 4 · scientific / numerical | Challenge participation=mastery and one SOVT fits everyone → retain practice labels, uncertainty, comfortable self-selected key and transfer tasks. [Primary evidence and limits](wiki/Research-and-learning-routes.md); no diagnostic algorithm or exercise dose changed. |
| 5 · integration / privacy / CI | New main plus a separately green PR → reproduce actual missing-set failure before editing. Keep public topology separate from ignored private identities and binding IDs. Preserve exact checked heads and pending-publication status. |

Four aesthetic/legibility passes (desktop, narrow mobile, zoom/keyboard,
color/locale) and anatomical pose audits are **not newly executed**: this
round changes CI/operator documents only. Prior browser evidence cannot
substitute for a physical-device release gate. Do not invent screenshots or
human reviews.

Current validation: lint passes (complexity <=15; 272 unchanged legacy
exceptions), 12 matrix/mutant-ID tests, 26 deployment/setup tests and 79
curriculum/session-set/voice-path tests pass (117 focused tests in total).
All 67 lint mutants are killed and restored, including L64–L67. Independent QA repeated the eight matrix
tests and four mutant-ID tests, checked L64/L65/L67 in isolated copies and
approved the scoped CI fix with no blocker. The unchanged live-release HTTP
test and full ops mutation set were not rerun under the port restriction.
`npm run test:core` passed lint and the 52-exercise catalog check, then stopped
at `qa/check-redeploy.mjs`: sandbox `listen EPERM 127.0.0.1`. The current full
suite is **blocked, not passed**. Prior ops release recorded 1359 passed,
0 failed and 2 existing billing TODOs on its own tree; those counts are not
reused as proof for this new integration. Local Chromium's previously
reproduced macOS launch failure also remains unresolved; use hosted Chromium
and WebKit plus actual iOS/audio signoff when available.

## Resume order and acceptance gates

1. Refresh main, all PR heads/bases and completed checks; inspect drift.
2. Publish this integration fix over the latest compatible branch without
   force-overwriting other work. Require exact-head core/browser/mutation CI,
   including `node-mutation (ops)` and its timing artifact/log.
3. Recheck and merge PR53 into its feature base only. Keep PR51 draft.
4. Merge the deployment integration only after combined CI is green. Verify
   Pages build SHA, deployed HTML/all assets and live Playwright. Arm the
   health alarm only with verified private recipient/secret references and
   an alert drill. The last variables listing had zero configured variables.
5. Post the existing issue29 update; search for duplicate payment/recovery
   issues before creating new ones. Publish the saved wiki pages only after
   reconciling any existing wiki. GitHub's wiki is a separate Git repository;
   an initial page may need creation before clone. No wiki initialization or
   credential failure is inferred from an unauthenticated Git prompt alone.
6. Keep payments off and PR54 held until both payment issues pass adversarial
   tests on the exact new head. Retest historical QA-W03/W07 TODOs too.
7. Verify original account ownership, source backup/key recovery, Google/admin
   login, data continuity and actual-device audio before any frontend cutover.

Update this ledger, the issue context, wiki and private inventory after each
verified change; record its SHA, method, observed result and what remains
unverified. Temporary files are evidence staging, never the sole handoff.

Platform research rechecked this round:
[GitHub job timeout/matrix semantics](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax),
[Playwright observable assertions](https://playwright.dev/docs/test-assertions),
[CSSOM scrolling specification, working draft](https://www.w3.org/TR/cssom-view-1/).
The half-limit budget is a project policy derived from observed runner variance,
not a guarantee offered by GitHub. Observable assertion polling is distinct
from retrying an entire failing test. The scroll specification is a draft;
actual browser behavior still needs its regression suite.

## 2026-11-27 — PR65 discovery, trial policy and actual transfer

See [round61](61-SKILL-DISCOVERY-AND-ACCESS.md) for alternatives, primary
research, actual CI failures, fixes and negative controls. First tab session
hides skills; returning tab session reveals a finite reduced-motion-aware glow.
All10 skill sets tagged Pro with explicit free launch preview, truthful opt-in
trial expiry, preserved ongoing practice/history and free individual exercises.
Teaching persists during actual sessions; applicable sequences end on a new
phrase and optional pitch feedback quieting preserves piano/Stop. Stale saved
orders fall back to original exercise guidance. No efficacy or conversion
claim is inferred from curriculum integrity tests.

Core1532/0fail/4existing payment TODO and29/29set mutants passed locally;
final changed-head hosted browser, merge and live checks pending. PR53 merged
only to its feature base (ca2292f); PR51 remains draft. Updated AGENTS.md and
CLAUDE.md references preserve the existing per-round falsifiability and<=15
complexity contract. Versioned wiki is updated locally; remote wiki unpublished.

## 2026-11-28 — State-machine inventory and failed-run follow-up

[State-machine atlas](63-STATE-MACHINE-ATLAS.md) documents module owners,
orthogonal states, diagrams, CAS/outbox/pooling decisions, five adversarial
lenses and precise residual gates. Source baseline main5d740f3; integrated
PR63 df9bb413 run46104870868 had34successful/5failed/3intentional skipped
jobs. The merge watcher stopped without writing main. Both Safari layout
shards passed; remaining failures are recorded with actual snapshots/logs.

Header controls extended6px beyond1280 at200% CSS scale: permit wide-row
shrink/wrapping, retaining actual hit/overflow assertions (LF29). Returning
weekly-goal fixture now earns a first day before reading that intentionally
hidden first-use surface. Safari delayed-permission hook now intercepts
instance and prototype: the trace showed practice already live while its
old instance-only hook reported no request. No production mic behavior was
changed for that fixture. An unseeded low-fan VAD early-speech failure is
retained as a limitation; three reproducible waveform seeds replace the
unreconstructable input without weakening the detector assertions.

State audit found fractional/contradictory persisted session cursors and
repeated advancement after completion. Validate order/index/status at read
and make terminal advancement a no-op; retain raw malformed storage for
recovery. Signed account trials now use verified source for copy and separate
actual trial end from token refresh/verification expiry. No later period end
can authorize an expired token, and no unsigned account label grants access.

Local integrated core1536tests/1532pass/0fail/4existing payment TODO. New
session/policy tests and negative mutations protect invalid cursor, terminal
idempotency and signed trial semantics. Final hosted browser/merge/deployment
verification still pending. The month simulation is added to early CI;
its strengthened flow walks both tabs' Home/Plan/History after every guided
step, then continues through the actual Home CTA. This update needs hosted
verification. No claim
of exhaustive physical/device/admin interaction coverage. Remote wiki remains
unpublished; this repository's versioned wiki is maintained.

Follow-up source adds the PR54-derived early all-mutant anchor audit/resolver,
reanchors the two existing session-corruption mutants and disambiguates LF29
in the payment integration. The anchor controls pass; all37set/session mutants
are killed. Simultaneous local final core runs hit the unchanged five-year
history wall-time limit (78.3ms primary /89.8ms payment versus60ms). Retain
these failures and serialize reruns; no threshold, retry or assertion relaxed.
The earlier single core and1552-test BreathFlow integration passed; they do not
substitute for the final modified-tree check. PR63 head9b893c7's focused hosted
browser suite passed; stronger per-step usage and early-anchor additions still
need their new exact-head checks. Fresh production byte verification on
2026-11-28T12:53:43Z matches main5d740f3, index+all77versioned assets.

Serialized final primary run:1538tests,1534pass,0fail,4existing payment TODO;
the unchanged five-year performance oracle passes. All37set/session/access
mutants are killed after the shared resolver extraction. The52-exercise /
41-mode mapping is documented in the atlas. Final stronger usage/anchor head
still requires fresh hosted CI and post-merge live verification.

Head9b893c7's learner job140984535124 then exposed the next weekly-fixture
precondition: `enableQaPro` allows the QA switch but does not activate access.
The14-session synced value rendered correctly; editing was correctly disabled
for Free. The fixture now proves disabled Free behavior, explicitly activates
QA Pro, proves `studio_goals` and enabled state, then edits/reloads. Production
gating remains intact. The learner mutation gate again refused its red
baseline instead of reporting false kills. Stronger usage head5c6bb1c was
published before this later log arrived; this fixture correction needs a new
exact-head browser result.

Final0ec20ea focused journeys passed, including per-step/two-tab month use and
Free/Pro weekly goals. Learner job140988484042 then killed28of29mutants; LF9
survived. Diagnosis: the new foreground-duration calculation independently
prevents the old7-minute inflation even when a stopped mode is finalized again.
The old metric-only oracle therefore no longer proves the finalizer's
exactly-once callback contract. Preserve the mutant and real metric assertions;
observe/delegate the real mode callback and assert one invocation before and
after reflection/navigation. No production code changed for this correction.
All other learner mutations, including cross-tab month coherence, hidden
permission, graph quieting, enlarged sheet/header and Stop size, were killed.
The gate correctly stopped merge; the strengthened callback oracle needs its
new exact-head baseline/mutation/browser result.

Callback-oracle rationale: [MDN Reflect.apply](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Reflect/apply)
preserves the real receiver, arguments and return value; the observer counts
invocations without replacing the mode's calculation. Reject checking only
duration (LF9 survived that oracle) or substituting a canned mode result (would
hide integration defects). The trade-off is deliberate callback-protocol
coupling alongside the existing user-visible duration/summary assertions.

The completed0ec20ea CI has37successful checks,3reviewed skips and2failures.
Regress job140988484025 killed54of55mutants: C14 survived because every old
bad-index fixture also lacked a valid status. The new status guard rejected
these fixtures independently, masking removal of the index guard. Reject
weakening either production guard or dropping the mutation. Add browser cases
that keep the complete valid session and corrupt only its index (missing,
null, numeric string, negative, fractional and beyond the order). The existing
valid cursor and step-completion controls remain. Trade-off: six extra browser
boots in exchange for isolating the persisted-cursor boundary. Hosted mutation
verification is still pending. The first local core attempt in this resumed
round was blocked by sandbox EPERM on the harness's127.0.0.1 listener; rerun
with the existing authorized test-server permission, not a code workaround.

Research: [Stryker's survivor definition](https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/)
requires a discriminating test, not deleting the survivor;
[MDN Number.isInteger](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/isInteger)
confirms that numeric strings, null and fractions are distinct invalid inputs.
Five review lenses for this test-only round: malformed input (isolate each
bad cursor against otherwise valid fields); interruptions (observe the real
finalizer across Stop/reflection/navigation); accessibility (no UI changes,
prior viewport/keyboard CI remains historical evidence); numerical validity
(keep duration/summary and valid-cursor controls); integration/privacy/CI
(preserve both mutations and release gate, no secrets or production changes).
Four visual passes are unchanged-source historical evidence, not fresh human
or device signoff. The independent QA thread resumed and approved both test
corrections after source review and separate execution of the real session
reader against all six C14 inputs and valid/terminal controls. This is reader-
and source-level review; it did not run fresh hosted browsers. LF9 directly
covers the rate-ladder Stop/reflection/leave-save protocol, not every mode,
permission cancellation or physical-device callback.

Resumed default-concurrency core:1538tests,1533pass,1fail,4known payment
TODO. The failure is the existing five-year-history wall-time oracle:84.3ms
against the unchanged60ms ceiling. A concurrent GitHub inventory fan-out was
also running on this host; that is a plausible scheduling contributor, not
proof of the cause. Retain the failure log and run the same full assertions
with Node test-file concurrency1. Do not increase the limit, retry browser
assertions or call a serial result equivalent to a parallel performance proof.
All six isolated C14 inputs were independently checked through JSON
persistence against the real reader and exact retained mutation: correct
rejects, mutant accepts; hosted integrated browser proof remains required.

## Protect first run and saved progress — 2026-12-07 (gaps 15 and 17)

Brief: thread 6 of the 2026-12-07 quality audit plan. Branch `claude/project-thread-c0wh8q`; lands after #66 and
#76 (bundles), rebased and with the bundles rebuilt.

| ID / screen | Actual vs expected; observed root cause | Fix / falsifiable evidence / shared path |
| --- | --- | --- |
| FR-01 · any save | No `navigator.storage.persist()` anywhere in `js/` (main and every open PR head): practice stayed "best effort", evictable under storage pressure and by Safari's 7-day rule. | `js/storage.js` sends `vt:saved` after a take or a recording is stored; `js/keep-progress.js` asks once per visit, never on load, not while `persisted()` is true, not after a denied permission, not within 7 days of the last request (a future-dated stamp counts as none). KS1–KS7 (spy on `StorageManager.prototype.persist` that records how many takes were stored at each call); FR1–FR6, FR3b. |
| FR-02 · home, Safari | An iPhone learner with no account lost every take after 7 days of Safari use without a visit, unwarned. | `#keep-progress`: Safari on iPhone, iPad (also with a Mac agent and touch) and Mac only; not signed in, something saved (kept storage does not hide it: WebKit documents persistent mode against storage pressure, not the 7-day rule); account button (history, days, plan; recordings stay on the device), Home Screen or Dock steps (the app starts empty), "Not now" for 30 days. KP1–KP7 in iPhone WebKit and Chromium; a 15-test agent matrix in Chromium; FR7–FR16. |
| FR-03 · install | No web app manifest: nothing to install on Android, and a Home Screen icon on an iPhone opened a Safari tab. | `manifest.webmanifest` (`id`/`start_url`/`scope` `./`, standalone, 192/512/maskable), `apple-touch-icon` 180 RGB, `apple-mobile-web-app-title`; icons rendered from `icons/icon.svg` by `qa/build-icons.mjs` (the header's ♪ brand mark). Node test reads the PNGs' real sizes and the maskable safe zone; Chromium's own manifest parser must ignore nothing (control: a broken manifest is reported). The Cloudflare preview build now ships the manifest and icons byte for byte. FR24–FR25. |
| FR-04 · toasts | A toast stood over the microphone notice (67–75 % of its area) and over its ✕, Retry and Skip; at 360 px over the home view's page-view select. | One rule in `placeToast`: never over a visible `role=alert` or a focusable control (sampled with `elementFromPoint`, so hidden parts do not count); under its usual place it moves to the first clear band, else stays announced (`role=status`) but undrawn. The redundant "allow the microphone" toast is not raised while the notice says it. `tests/helpers/toast-room.js` is an independent oracle used by five older toast specs, which now read "just under, or just under the first control there". FR17–FR19; A14, A18, A20, A28 still killed. |
| FR-05 · exercise open | Enter on Empezar opened the exercise and left focus on `<body>` (WCAG 2.4.3). | `#ex-title` takes focus (tabindex −1, ring only on `:focus-visible`), unless a modal is open. FR20. |
| FR-06 · microphone refused | The notice sent everyone to "the padlock", which Chrome replaced in 117 and Safari on iPhone never had. | `js/mic-help.js` names 12 browser families; the words name the control by place and label. Node fixture over real agents (fails on "candado"/"padlock"), browser copy spec; guide.html lists each browser. FR21–FR22. |
| FR-07 · axe | No automated WCAG 2.2 A/AA scan. Found and fixed on main: the Help button's name did not contain its visible label (2.5.3), and the page-view select under the open phone menu was a 24 px target overlapped by the menu (2.5.8). | `tests/a11y-axe.spec.js` (axe-core 4.14.1): 13 states × 2 viewports × 2 languages, plus the phone "Más" menu; runs in the Chromium gate. FR23 (a nameless button) turns it red. |

Alternatives and trade-offs, stated:

- Persist on load (simplest) was rejected: web.dev asks for it when the user has saved something, and Firefox shows a
  prompt that would come before the visitor knows the site. A 7-day gap between requests spares a Firefox visitor
  who closed the prompt; in Chrome, which decides silently, it can delay a grant that later engagement would earn.
- The notice is for Safari only. WebKit documents the 7-day rule for Safari; Chrome and Firefox on iOS and in-app
  browsers may or may not apply it, and their menus differ, so they get no notice rather than wrong steps.
- Export is not offered in the notice: it is Pro-only and its JSON cannot be loaded back, so it is a record, not a
  backup. Recordings are not kept by an account (sync excludes them); the notice says so.
- When no band is clear the toast is announced but not drawn (quiet), rather than drawn over a control. A sighted
  learner may miss a message in that rare case; the alternative hides what they are about to press.
- Device labels for Safari's Page Menu, iOS 26's ··· menu and Firefox's crossed-out microphone come from vendor
  documentation, not from a physical device in this round.
- `short_name` "Voz y canto" (11 characters) is a new short label; the full name stays "Entrenamiento vocal y de canto".

Five red-team passes: (1) malformed stamps (text, future dates) → `within()` treats a future stamp as none, KS5 −365
days; (2) races: two saves in one task, account changes during the asynchronous checks → one request (KS7, FR2), only
the latest render writes; (3) accessibility: the notice's steps button reports `aria-expanded`, "Not now" hands focus
to the start heading, axe passes the notice state, the toast's quiet fallback stays `role=status`; (4) platforms:
iPadOS with a Mac agent, Playwright's WebKit with no `StorageManager`, permissions that throw → all settle;
(5) integration and privacy: the notice reads no take itself (`VTStorage.hasSavedPractice`), sends nothing off the
device, and is written down in the promise guards (account and plan registries, voice files).

Four aesthetic passes: the notice's account note moved above its buttons so the steps open right under the button
that opened them; Spanish step 3 names "la práctica" instead of an ambiguous "Ábrela"; the app icon became the
header's ♪ mark (one identity on the Home Screen and in the page) with a soft shadow for the note's edge on the light
blue; the toast's moved place on the home view was checked at 360 px (under the select, over the start panel's
kicker text, which is not a control).

Shared-path regressions found by the existing suites, and fixed in this round:

- Desktop WebKit lost the second ▶ Start after Stop (tests/safari-mobile-recovery.spec.js "says nothing on the next
  take": 3 runs in 4 on this branch, 0 in 5 on main). Root cause: the toast was placed again on every `focusin`, so
  the mouse press on Start re-placed it between press and release and WebKit dropped the click. Now only keyboard
  focus (`:focus-visible`) on an element under the toast re-places it. New tests: a mouse press leaves the toast where
  it is; keyboard focus on a control drawn under it moves it. FR18b and FR18c.
- Placement cost: sampling every control on the page took 23 ms a placement on the home view at 1280 px (208
  controls); sampling only the toast's column down to the window's bottom takes 11 ms there and 3.5 ms in an exercise.
- The older toast specs pinned "within 12 px under the row", which the rule now breaks where the exercise's Start
  button or the home view's select stands there; they now ask for the first clear place under the row
  (tests/helpers/toast-room.js), and V3–V5 use a short message, since the long one's home and exercise places
  coincided at every phone width and their control could no longer tell following from staying.
- Toast mutant TB2 (a toast that leaves the row keeps the row's `top`) survived once the rule existed: at 360 and 390
  px the stale top covered the home view's select and was moved to the reference's place. tests/toast-leaves-row.spec.js
  now also runs at 1280 px, where nothing stands under the header in the toast's column; TB1 and TB2 are killed.
  Re-run sets: a11y 33 of 33, toast 12 of 12 (with TB2), firstrun 28 of 28 killed.
- Two existing mutant anchors moved with the code (MK50 in promises-account-ads, PG4 in guards), and A14's was kept
  by ordering placeToast's first lines; every anchor resolves (tests/node/mutant-anchors.test.mjs).

Runs on this branch before the rebase: core 1,683 tests (4 known payment TODOs); full Chromium 2,525 passed, 14
skipped by design, 2 failed: the sound-paused banner at 320×568 (fails on main too) and KS5, edited while the run
was going, which passes on its own. WebKit and iPhone WebKit list (the safari-audio job, now with
tests/keep-progress.spec.js): 155 of 156; the one failure, the iPhone landscape recovery control, passed 16 of 16
when repeated on this branch and on main, so it is recorded as load, not as fixed. Source drift to simulate at the
rebase: #76 loads scripts from bundles, so js/mic-help.js and js/keep-progress.js must join qa/bundles.json or they
never run; #66 edits docs/63 and the toast specs. #76 also registers mutants PS1 and PS2 (perf server), which the persist tests
used as titles; tests/node/mutant-ids.test.mjs would have failed after #76 merged, so those tests are KS1 to KS7.

After #66 merged (main 7e42cc9), merged into this branch. Stamps were re-derived with `npm run assets:bump`, not
taken from either side. #66's atlas test found the two new keys owned by no state machine, so the storage request and
the Safari notice are now `docs/state-machines/shell.md` SH15, in `inventory.json` and in `FLOORS`. Its research notes
also label "a granted persist() spares a site Safari's 7-day rule" a hypothesis, which this branch had built in: the
notice hid itself when `persisted()` was true. Root cause: an assumption taken for a documented rule. WebKit's
"Updates to Storage Policy" (2023) describes persistent mode only against eviction under storage pressure and grants it
mostly to Home Screen apps, so the notice now shows whether or not storage is kept (KP7, the agent matrix's "already
kept" case; FR12 now plants the old rule, FR11 removes the "something saved" check). Runs on the merged branch: lint;
core 1,806 tests, 1,802 passed and 4 known TODOs; 120 first-run, notice, manifest, focus, mic-copy and toast specs in
Chromium; WebKit and iPhone WebKit list 212 of 212; firstrun mutants 28 of 28 killed.
