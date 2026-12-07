# Release ledger — 2026-11-26

## 2026-12-07 — The pitch detector on real singing (Vocadito)

Source: main `1421c88`; detector files unchanged. Evidence: a world-class-bar
audit of the whole product found that no measurement the app shows had ever
been checked against a real voice. Every detector constant was tuned and
tested on `tests/helpers/pitch-sim.js`, a synthetic set that now passes at
100 % and can no longer show a regression or an improvement.

What changed: `qa/eval/` runs the shipped detector, through the engine's own
gate, on Vocadito (40 recordings, 29 singers, 7 languages, hand-corrected F0;
CC BY 4.0) with mir_eval's metrics and a bootstrap over recordings, plus a
live-alignment run, a white/pink noise sweep, textbook YIN, nine paired stage
ablations, a voicing-threshold sweep and a false-alarm error analysis.
`qa/eval/baselines.py` scores pYIN and CREPE tiny/full on the same grid and
checks our metric code against mir_eval (largest difference 0.0 over 40
recordings). Results and limits: `docs/eval/PITCH-DETECTOR-MODEL-CARD.md`.
Headline: RPA 97.5 % (96.4-98.3), OA 90.4 %, median error 2.8 cents. pYIN
is 0.8 points better on RPA (paired interval 0.4 to 1.5) and CREPE full about
as much; CREPE tiny is level. When right, this detector is finer (2.8 cents
against 4.1 for pYIN and 4.9-5.5 for CREPE decoded as in the paper). Its OA
lead at default thresholds is a threshold choice: at each tracker's best
threshold OA is 92.6 % here, 90.8 % pYIN, 91.7 % CREPE tiny, 92.8-93.0 %
CREPE full.

Findings handed on, not fixed here: the odd-harmonic octave-down rule costs
0.4 points of octave-down errors on real singing (paired interval -0.8 to
-0.1); at 0 dB SNR the detector names a wrong note on 13-16 % of the frames it
answers instead of abstaining; the frame shown live trails the voice by half
a frame (RPA 81.9 % live against 97.5 % centred); no data at or above 640 Hz,
one Spanish recording, no child. The data does not look like the app's
learners; a consented learner set is the next step.

Routes compared: (1) more synthetic cases: rejected, the set is saturated and
shares its author's assumptions; (2) commit the dataset: rejected, 58 MB and
a licence to carry; downloaded with a pinned SHA-256 and Zenodo's MD5
instead; (3) mir_eval in CI through Python: rejected for the PR gate (a
Python toolchain per run); the JS metrics are checked against mir_eval once
per report instead, and the agreement is stored in it. Trade-offs: the PR
gate downloads 58 MB (cached) and runs about two minutes, only when the
detector, the engine or the benchmark change; the gate compares point values
(the run is deterministic), and its tolerances (1 point RPA/RCA/OA, 2 VFA,
0.5 octave, 2 cents) are judgement, not derived.

Negative controls: `tests/node/pitch-benchmark.test.mjs` (16 tests: a
hand-worked metric set, the 50-cent edge, the recording-level interval, the
paired interval, the gate both ways, a 150 ms label shift on synthetic
singing, an octave-off detector, live against centred frames, WAV decoding,
the SNR, the false-alarm bins, ablation anchors, and the committed report
against this card). `node qa/mutate.mjs pitch`: 41 of 41 killed, including
PE1-PE13 for the benchmark itself. `npm run lint` passes (complexity <= 15).
Red-team passes: malformed input (non-WAV, missing chunk, stereo 24-bit,
moved ablation anchor), interruption/state (deterministic seeds, paired
order check), accessibility (no UI change), numerical (mir_eval oracle,
frame vs recording bootstrap, strict tolerance; torchcrepe's default
Viterbi decoder adds up to 20 cents of random dither, which first made CREPE
look 7.5 cents coarse and this detector finer than it is: CREPE is now also
decoded as in the paper, without dither, and seeded), integration/CI (workflow
permissions read-only, no expression in run bodies, checksum before unzip,
runs only on detector paths). No page, script or stylesheet the site loads
changed, so no aesthetic pass applies. Remaining gates: the first hosted
workflow run, and real learner recordings.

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

## 2026-12-01 — Voice-type finder, voice plans and the exercise review

See [round 66](66-VOICE-TYPE-FINDER.md) for the routes compared, expert
objections, every rule with its evidence grade, the state machine, the
exercise review and the trade-offs. A four-minute, five-step mic test gives
two or three adjacent classical voice types the voice *resembles*, the band
lit on a keyboard, and a plan of existing exercises fitted to the band, not
the label. No name under 16, while changing, or on a hoarse day; sex and
gender are never read; nothing heard is kept. The share card is drawn in the
page and sent as a file, text or download; nothing is uploaded. All 52
exercises reviewed: 2 moderate, 22 limited, 28 traditional; 14 claims
softened (18 English and 14 Spanish lines) and 2 neutralised (gendered
ranges). Six proposed exercises recorded with what each needs to ship.

Root cause found under load: a fixed 0.12 s phrase gap read a busy page's
missing frames as a breath and split held notes (2 of 8 loaded runs of the
under-16 flow read "insufficient"). A frame-less gap up to 0.4 s now
continues a phrase; heard silence still ends it. Mutants VTY1–24 (Node,
contracts step, provisional CI rate) and VF1–12 (browser matrix) are
killed locally. Not deployed: deployment waits for the Cloudflare account
question. Hosted CI, real phones and a teacher-placed validation remain
open.

Review round (26 findings) and audit round (2026-12-07): a share-image
`toBlob` that never answered on a busy page (now encoded at once after
1.5 s), a double tap that downloaded under the open share sheet, a sync
handover that erased the results, and the changing voice's plan octave,
each fixed and pinned. The audit found that an added medium-voice prior
outweighed thin evidence (a bass sung lower read baritone): the prior is
now multiplied in, held by a property test over every cue combination. A
voice near no type now gets no name (`unclear`, best fit under 0.25). The
result and the share image say accuracy is not measured; docs/66 §15 is the
validation plan with its targets, §16 the comprehension check. Analytics
counts `finder_open`, `finder_done` and `finder_share` (with how) and
nothing about the result. The review's rows carry GRADE-style domains
(design from the sources, indirectness, bias "not assessed" from
abstracts).

Second review round (2026-12-07, 22 findings checked by adversarial
readers): an untrained high voice read "tenor or contralto" (now the best
other type comes first, and the threshold reads the first name's own fit);
one note heard an octave away named a far type (now no name when a held note
or the song is over 3 sigmas from the named type's anchor); a fresh result
with no name threw while its share image was made; a result from another day
said "today" in its honest box; a voice plan's per-step events named its
steps, and its track said the speaking plan ran (both now silent). The two
moderate rows of the exercise review were read again by two independent
readers each and are now limited (0 moderate, 24 limited, 28 traditional);
two more readers then failed their app wording (it read within-group change
as a win over placebo and carried gains from maximal holds onto the app's
easy holds), and two fresh readers failed the rewrite (it gave both 2025
trials a variable only one tested), so both drills and the two goal cards
were rewritten until fresh readers passed them (seven rounds in all). The
evidence gate now reads "2025a" as its own paper, a trial of two versions of a
method never counts as a control for it, and the label before every drill's
research text says "Why this exercise", not "Why this helps". CI's browser jobs failed because a Node
test imported another test file, which Playwright refuses; the shared rules
moved to tests/node/evidence-gate.mjs and a new test refuses such imports.
Mutants VTY1–50, GS1–28 and, on the final finder code, VF24, VF31,
VF32 and VF36–46 killed locally (the other VF mutants in the previous round,
on code not touched since).
In merge group 2 the finder became R10 of #66's state-machine atlas, its
storage pattern became one the atlas test can expand, and VF47 now guards
the cross-tab redraw a kept result needs (docs/66 §13, merge round).

## 2026-12-07 — Pitch detector: noise, octave down and the live lag

Base PR71 `262af63` (Vocadito benchmark; main `1421c88` underneath), branch
`claude/project-thread-2az50u`, measured detector `b58a072` (blob ids in the
report's `detector.sources`; later commits change its comments only). Full
run on all 40 recordings, the [model card](eval/PITCH-DETECTOR-MODEL-CARD.md)
regenerated from it, mir_eval 0.8.2 agrees with our counting to 0.0.

Observed root causes, each from the benchmark, not a hypothesis:
(1) at 0 dB SNR broadband noise lowers every NSDF key maximum alike, so
`APER_CAP` (an absolute bar for fast pitch, from 250 Hz) refused the true
period while its octave below, under 250 Hz, had no cap and was named: 15.6 %
(white) and 13.5 % (pink) of answered frames a wrong note; (2) the
odd-harmonic octave-down rule read period-to-period alternation (jitter,
shimmer, onset creak) as odd harmonics: 181 sung frames taken down, 6 the
right way, their subharmonic-to-harmonic ratios 0.10 median against
0.26-0.31; (3) the reading described the frame's middle, 23 ms before the
moment shown: live RPA 81.9 % against 97.5 % centred.

Fixes: refuse a pick whose half or third is as periodic (`AMBIG_C` 1.25)
unless that part is flat over its own multiples (`FLAT_TOL` 0.3, noise adds
1:1:1 by lag, a moving pitch 1:4:9), then take the part; SHR (Sun 2002)
>= 0.25 under 320 Hz before the odd-harmonic octave down; read the lag again
over the newest four periods (direct NSDF, +-8 %, clarity >= 0.7) and report
its age (`ageSec`, the engine frame's `pitchAgeMs`). Results: clean RPA
97.5 -> 97.9 %, octave down 0.9 -> 0.5 %, median error 2.8 -> 2.3 c, live RPA
81.9 -> 90.0 %, reading age 23 -> 9.5 ms median, 0 dB wrong notes 15.6/13.5 ->
1.3/4.9 % with 0 dB RPA 20.9/35.2 -> 24.0/37.2 %. VR 99.6 -> 99.4 %.
The pitch game's verdict (mean of the last 200 ms of live readings within
15 c of the annotated voice's, the window restarting after a frame with no
reading, a moment with none a miss), asked for by the audit thread, now runs
with the live condition and is gated (a 1-point drop fails): 66.7 % of
58162 sung moments on main, 84.9 % (80.4 to 88.6) now. Merged PR71's
73e2190 (pYIN-seeded labels, the game's verdict as a limit) into the
regenerated card, its numbers updated to the re-paired results.
Baselines re-run paired with the new estimates (the trackers' own numbers
are unchanged): pYIN is now +0.5 RPA (+0.2 to +0.9) over this detector, was
+0.8; CREPE full +0.5 (-0.4 to +1.5); CREPE tiny -0.4 (-1.9 to +0.9). In the
local venv torchaudio was replaced by a stub: its binary did not match torch
2.15, torchcrepe imports it only for file loading, and baselines.py reads
audio with soundfile.

Rejected routes: abstaining alone at 0 dB (wrong notes fell but sung frames
read right fell too; the flat-over-multiples test gives them back); dropping
the odd-harmonic rule (it is still needed for a low-cut baritone; with SHR it
now gains 0.1 RPA, removing SHR costs 0.4); a frame-middle oracle for the new
reading (it scored a fresher reading as glide error: the benchmark and the
Node and browser tests now judge each reading at the moment it reports, and a
separate live condition, which uses no reported age, is gated too); a
clarity floor of 0.9 on the newest periods (finer under 5 dB noise, 4.0
against 4.9 c, but live RPA 67.4 against 70.1 %); a CI time gate for CPU
(needs a timed hosted runner first).

Shared-path regressions checked: core 1699 pass, 0 fail (4 known payment
TODO); browser pitch-range 17/17 after its oracle was moved to the reading's
own moment (15 vibrato cases had failed against the window mean, a judging
change, not a detector one); 158/158 of the other Chromium specs that read
pitches; `node qa/mutate.mjs pitch` 64/64 killed (PD23 survived once: the
newest-period reading has its own sub-sample step, so a bass test at a
half-sample lag now holds the whole frame's). Simulated source drift: the
piano bench reads playNote's partials from source and a test pins the
envelope lines it copies; ablation anchors throw when moved.

Negative controls: a whole-frame reading is judged exactly at its
annotation; the same readings judged at the frame's middle lose over 30
points on glides; the gate fails on a 5-point live drop, a lost live
condition, 15.6 % wrong at 0 dB, nothing answered at 0 dB, or 0 dB RPA 19
points under the baseline; the piano bench must hear the note as loud as the
voice (scoringPitch on 33-35 % of its frames).

Not shown here, device-bound (docs/eval/PITCH-DEVICE-PLAN.md): the piano's
level at a real phone's mic, mic-to-screen p50/p95 on a low-end Android and
an iPhone, and per-frame time on them. Bench only: the trill's own note 20 dB
under the voice is credited on 0 % of frames (4-5 % without its 250 ms
blank); 6x-throttled Chromium p95 4.2 ms per frame against an 8.3 ms
proposed budget (3.2 ms before). Noise remains synthetic; no data at or above
640 Hz.

Five review lenses: malformed input (no out argument returns the same
number; silence gives a null age; where four periods do not fit, the whole
frame's reading and its middle as the age); numerical validity (own-moment judging can only lose on a wrong
age claim, and live, which ignores it, is gated); interruptions and state
(the age is reset on every call and only carried on frames with a pitch);
integration and CI (full run 41 min under contention, workflow limit 45 ->
60 min); privacy (no recordings committed, the device snippets log level and
pitch only on the learner's own device). Aesthetic passes: no layout or copy
change; the trace follows vibrato 13 ms sooner and is slightly more jittery
in heavy noise, which only a device check can judge by eye.
