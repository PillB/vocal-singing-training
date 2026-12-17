# Engineering and research contract — Vocal & Singing Training

This file is the canonical agent-facing contract for this repository. Read it
before changing the exercise catalog, scoring, DSP, visuals, payments, privacy,
or deployment. `agent.md` and `CLAUDE.md` point here.

## Decision rule: challenge the expert

For **every feature and meaningful design/implementation decision**:

1. State the intended behavior, relevant population, risk and measurable
   benchmark, including what incorrect behavior looks like.
2. Review primary evidence: W3C/WHATWG/MDN and platform specifications for
   browser behavior; peer-reviewed voice-science or signal-processing studies
   for vocal claims; WCAG and tested assistive-technology behavior for access;
   established security guidance for identity, storage and payments.
3. Ask: **What would the best expert in this field reject about our first
   choice, and why?** If you can name a valid evidence-backed objection,
   revise the choice before merging. Compare with the feasible evidence-based
   ideal, not the cheapest way to meet a task's minimum wording.
   Give particular weight to **methodological and scientific correctness**
   (is the measurement valid for this voice, this microphone, this room? is
   the pedagogy supported by voice-science evidence or only by tradition?),
   to current state-of-the-art techniques, and to the **usability and
   intuitiveness of the user flow**: a learner who has never seen the app
   must know what to do next, what the screen is measuring, and why a take
   did or did not count. Quality-of-life features (resume, undo, clear
   errors, keyboard paths, sensible defaults) are part of "correct".
4. Explicitly record *every* trade-off (performance, false positives vs
   abstention, device support, privacy, accessibility, scope, pedagogy,
   maintenance) in the change summary and issue ledger. Never silently absorb
   one. Never describe a heuristic as a medical diagnosis or a ground-truth
   assessment of vocal skill.
5. After **one failed fix hypothesis**, stop repeating the same guess; search
   current online documentation/issue reports for how others solved a
   similar error, cite the authoritative evidence, refine the root cause, then
   retest both failure and success paths. Record the failed hypothesis and the
   source that corrected it in the ledger row, so the next agent does not try
   it again.

## Before execution and after each round

Maintain the durable handoff: `docs/54-RELEASE-LEDGER-2026-11-26.md`, the
versioned wiki under `docs/wiki/`, and issue context under `docs/issues/`.
Record the exact source SHA, evidence date/method, diagnosis, rejected route,
trade-offs, negative control and remaining gate. Mark issue/wiki drafts as
unpublished until read back from the remote service. Refresh PR heads and
checks before merging; a green separate branch does not verify its integration
with newer main. Preserve newer contributors' work and private ownership data.

Compare at least two plausible implementation routes against the existing
storage, session, localization, accessibility and deployment contracts. Record
what an expert would reject about each, the selected route, and its explicit
trade-offs before editing. After the round, compare predicted failures with
observed failures and update the shared-path regression matrix.

When changing an implicit state owner, update
[`docs/63-STATE-MACHINE-ATLAS.md`](docs/63-STATE-MACHINE-ATLAS.md): identify
its authoritative storage, independent axes, transitions, side effects and
invalid combinations. Keep diagrams aligned with real enums and distinguish
practice-day evidence from routine cursor progress, account identity from
verified access, and entitlement period from token verification expiry.
Exercise duplicate events, stale callbacks, malformed persisted cursors and
cross-page/other-tab projections with an independent expected outcome.

Simulate future source drift: removed catalogue IDs, stale cached assets,
unknown/renamed skill tags, malformed persisted state, and older/newer clients
merging the same data. Fail with a useful diagnostic at the authoring/CI gate;
keep runtime fallback safe. Do not silently turn missing research provenance
into an efficacy claim. Test both valid input and each representative drift.
Research links and historical editions need periodic rechecking; a broken
external score link is not permission to substitute a copyrighted arrangement.

Open each round with a short preamble (what you will change, which routes you
compared, what you expect to fail) and close it with a retrospective (what did
fail, the root cause, and which similar code shares that cause). Front-run
issues: before editing, search the tree for other copies of the defect and fix
or list them together in one change. Every script, check and CI step you add
must fail verbose: name the input, the expected and the observed value, and
the next step, so a red run is diagnosable from its log alone (example:
`tests/helpers/live-release.mjs` lists every attempt's reason when the deployed
site never matches). Weigh quality-of-life in the user flow as an expert UX
reviewer would: copy a learner can act on, no step that asks for what the app
does not provide, and timings that match what the screen counts.

## Falsifiable test contract — every task and every round

Before writing a fix, define a test oracle with **(a) expected correct behavior,
(b) a specific wrong behavior that the test would fail on, and (c) the
observable browser, storage, callback, network, animation or DSP outcome**.
Use test inputs that plausibly trigger the original defect. A test that merely
asserts the code is present, calls a mocked implementation of itself, or checks
that nothing threw is insufficient. Preserve the original regression as a
negative test and a nearby valid positive case. Include boundaries, resets,
interruptions, rapid clicks, denied/late permissions, keyboard, mobile,
localization, offline mode and realistic noisy input when applicable.

### Tautological tests considered harmful

A test is only worth having if it can fail. Before writing one, write down
the goal of the correct behaviour **and** the specific wrong behaviour, and
model both: the test must pass on the correct code and turn red if the
defect comes back. Rejected patterns (each has shipped in this repo before):

- asserting that a mock returns what the mock was told to return, or that a
  function exists / a string appears in a file;
- an oracle computed by the code under test (re-deriving the expected score
  with the same formula);
- "nothing threw" as the only assertion;
- a wait or probe whose failure is swallowed (`waitFor*().catch(() => {})`)
  so the test carries on against a page that never reached the state — now
  a lint error unless a `// wait-may-fail: <reason>` comment names what
  checks the outcome instead (`qa/lint-playwright-waits.mjs`);
- a flow test that can pass without the flow happening (e.g. Start never
  became visible, so the Start/Stop block was skipped). Assert the
  precondition explicitly (see `openedIssues()` in
  `tests/all-flows-robust.spec.js`).

Prove falsifiability with a mutation: plant the defect, watch the test go
red, restore. `node qa/mutate.mjs` does this for the audio and lint
contracts and fails CI when any planted defect survives; add a mutant there
for every new contract you write.

Every task and every numbered round must:

1. Register a dated ledger row with screen, exercise/mode/pose, evidence,
   impact, actual-vs-expected behavior, root cause and suspected shared paths.
2. Run `npm run lint` and `npm run test:core`; run focused browser suites for
   affected flows and log browser/device/version. If blocked, say so and keep
   the issue **unverified**, not passed.
3. Prove the test would turn red on the wrong behavior (an explicit negative
   fixture, reverted-code mutation or controlled bad input), not only green on
   the revised code. Preserve output and/or the failing assertion.
4. Revisit counterpart exercises using the same mode/scene/scoring mechanic;
   use a regression matrix rather than treating an isolated fix as complete.
5. Complete five recorded **red-team passes** (malformed and adversarial input,
   state/race interruptions, accessibility/occlusion, numerical/scientific
   errors, integration/privacy/CI), with attack -> defense -> retest for each
   serious finding. Complete four **aesthetic/legibility passes** (desktop,
   narrow mobile, high zoom/keyboard, color/animation/locale) and a full pose
   compliance audit for each affected pose, including anatomical, mathematical,
   geometrical, instructional and safety claims. A "pose" may be a microphone/
   jaw/neck/breath-body posture or a game scene/state; record which meaning
   applies. Repeat rounds on sibling poses whenever a root cause is shared.
6. Do not mark production-ready until actual deployment, platform CI, live
   human-browser hit tests, real microphone/audio tests and the applicable
   security/privacy checks are verified. A blocked test stays a release gate.

For **mobile audio/Safari** tasks, separately test output unlock on the actual
tap (before any permission `await`), a denied/late/busy microphone, single
stream ownership while recording, asynchronous MP4/AAC or WebM finalization,
temporary track `mute`/`unmute`, sustained mute, track `ended`, Web Audio
`interrupted`/`suspended`, AudioSession interruption and foreground restore,
lock/call/AirPods/wired-headset routing, replay after Stop, and 360×740 / 390×844
/ 844×390 visible hit targets. CI WebKit emulation is not physical iOS Safari;
require actual-device acoustic playback and permission-cycle signoff. Never
infer speaker audibility merely from an oscillator having been scheduled.

For a six-iteration exercise deep dive, vary one dimension per iteration:
default, alternative controls, boundary values, interruptions, responsive /
keyboard, and return/reset/replay. Capture a left-to-right Z reading-order
inventory of visible and folded content plus bounding boxes, stacking context,
hit-test element, clipping/overlap, focus path, state transitions and timed
animation frames. All 60 current exercises must appear in the coverage matrix;
avoid claiming 36-exercise reports cover later additions.

## Learner copy

Everything a learner reads (UI strings in `js/i18n.js`, exercise text in `js/exercises-data.js` and
`js/exercises-locale-es.js`, mode cues, the voice-type finder, error and empty states) follows
`docs/21-COPY-INVENTORY.md` (its meta-language ban list included) and these rules, in Spanish and English:

- Write whole sentences in plain words, the way a teacher would say them. Short lines are fine. A run of
  three or more clipped sentences ("Breathe in. Hold it. Let go.") reads as machine-written, and so does a
  verbless fragment where a sentence fits.
- Avoid the shapes that read as machine-written: the contrast frame ("not X, but Y", "X isn't A, it's B",
  "X, not Y.", "no es X, sino Y", "X, no un Y."), "it's not about", the rule-of-three list used for rhythm
  ("Ask, listen, reflect"), stacked intensifiers, and headline wording. Say what to do and why, once.
- Name things the learner can see or do, and leave out internal ids, tool names and developer voice.
- A line with a length limit (the catalogue row's 64 characters, a pill, a button) still gets a sentence:
  shorten the idea and keep the grammar.

`node qa/check-copy-style.mjs` (run by `tests/node/copy-style.test.mjs` in `npm run test:core`) fails on new
copy in the contrast, "not about" and staccato shapes. Copy written before the gate is listed in
`qa/copy-style-baseline.json`; the baseline only shrinks (`--prune-baseline` drops fixed copy and adds none).
The gate matches patterns and misses the rest of the list above, so every review of copy also reads it
against these rules. Mutants COPY1–COPY4 (`ops` set) keep the gate honest.

## Automated gates

### chore(lint): cyclomatic-complexity ceiling (code)

`eslint.config.mjs` — the rule itself:

```js
export default [
  {
    files: ["**/*.{js,mjs,cjs}"],
    ignores: ["node_modules/**", "tests/fixtures/**", "qa/design-test/site-review/**"],
    languageOptions: { ecmaVersion: "latest" },
    rules: { complexity: ["error", { max: 15, variant: "modified" }] }
  }
];
```

`qa/lint-complexity.mjs` runs it over `js/ qa/ tests/ workers/` and root
modules, and compares each over-ceiling function by source hash against
`qa/complexity-baseline.json` (legacy debt only):

- every **new or edited** function must be <= 15; editing an exempt function
  drops its exemption;
- exclusions are exact paths (`qa/fixtures`, `tests/fixtures`, …), never a
  folder name; `.cjs` is scanned; a `.ts`/`.jsx` file fails the gate
  because it cannot be parsed;
- the baseline **may only shrink**: `npm run lint:prune` removes exemptions
  for code that was fixed and never adds one; CI runs
  `node qa/lint-complexity.mjs --baseline-ref origin/<base>` and fails if the
  baseline gained an entry. There is deliberately no flag that blesses new
  debt — split the function.

What the measure is, stated as a trade-off (QA-11, QA-12):

- It is ESLint's **modified** cyclomatic complexity: a whole `switch` counts
  as one decision, not one per `case`. A 40-case dispatch therefore passes,
  where classic McCabe would fail it. Measured on the merged tree (after #20),
  classic flags the same functions as modified and only reports larger numbers
  for the ones with a `switch` (`mapStripeEvent` in the account worker: 16
  modified, 23 classic, and it is in the legacy baseline either way). So the
  gap is not one known function: it is any *new* long `switch`, which the
  ceiling does not see. Review one by eye.
- The gate parses `.js/.mjs/.cjs` only, so logic in an inline `<script>`
  inside an HTML page escapes it. The CSP alone does not close that (QA-15):
  a contributor can add the script and its hash. What does is
  `tests/node/inline-script-pin.test.mjs`, which pins the inline scripts to
  one list (today only the one-line region flag), so a new or longer one
  needs that list edited on purpose (mutant L16); `tests/node/csp.test.mjs`
  (mutant L13) separately fails an inline script whose hash is not listed.

Console errors the flow test and the audit ledger may ignore are the two
lines of the account worker refusing the test server's origin and an offline
third party, nothing else (`qa/env-noise.cjs`, QA-14; mutants L14, L15, AU6).

Per task / per round, the lint test is part of the round's evidence:

```sh
npm run lint            # complexity + Playwright-wait lint + asset versions + qa/lint-gate.test.mjs
node qa/mutate.mjs lint # every planted loophole in the gate must be caught
```

`qa/lint-gate.test.mjs` holds positive and negative controls for each rule
(15 passes / 16 fails, edited exemption, new debt, prune never adds, folder
names, `.cjs`, `.ts`, baseline growth against a git ref, an unresolvable or
empty ref, a pasted copy of an exempt function, misbound and swallowed waits).

Edited a script or stylesheet a page loads? Run `npm run assets:bump`: it
rebuilds the bundles (`qa/build-bundles.mjs`, members listed in
`qa/bundles.json`), gives each changed file a new `?v=` in every page and
records its hash in `qa/asset-manifest.json`. `npm run lint` fails on a
bundle that is not what its members build to, and on a file whose content
changed under the same version (GitHub Pages caches for ten minutes, so a
visitor would run new HTML against an old script). index.html runs
`js/bundles/core.js`, not `js/app.js`: a browser test that holds, breaks or
drops one script routes its bundle with `tests/helpers/bundles.js`
(`routeMembers`), since a route on the member's own address never fires
(`tests/node/bundle-routes.test.mjs` refuses one). The exercise runtime
(`js/bundles/practice.js`) arrives after the app is ready: a test that reads
its globals (`VTPracticeModes`, `VTViz`, ...) before opening an exercise
waits for it with `runtimeReady(page)` from the same helper. See
[docs/71](./docs/71-FIRST-LOAD-BUNDLES.md) for the first-load budget.

Every page carries the same Content Security Policy meta. An inline
`<script>` needs its sha256 in `script-src` (`tests/node/csp.test.mjs` says
which one is missing); inline `on*=` handlers never run under it, so bind
events in JS. A new third-party host (ads, a font CDN) must be added to the
policy, and `tests/csp.spec.js` fails on any violation during a visit.

### Billing config is frozen (QA-05)

`VT_BILLING_CONFIG`, `VTBilling` and `VTLicense` are frozen and their window
bindings locked once each script has run, so a console line cannot turn on
the QA unlock, loosen the license check or replace an answer
(`tests/console-unlock.spec.js`, mutation set `billing`). A test that needs
a different config patches it as the page loads, with `patchBillingConfig`
or `enableQaPro` from `tests/helpers/billing.js` (they compose); assigning to
the config from `page.evaluate` silently does nothing. This raises the bar
and no more: a script that runs before the page's own, or an edited copy of
the files, can still unlock the client-side Pro features. **It is deterrence
against the one-line console snippet, not Pro protection** (QA round 4,
QA-32): nothing Pro-only is computed on the server, so the signature guards a
toggle in the page. Round 4 closed the routes a snippet could still take
(`tests/trust-console-gaps.spec.js`, mutants B6 to B11): the license key is
frozen to full depth, the window bindings cannot be swapped, the signature
check is captured when the script loads (a later `SubtleCrypto.prototype.verify`
stub does nothing, nor one of `Function.prototype.call`: the calls go through
a `Reflect.apply` captured at load too), a trial dated in the future is not a
trial, and the plan chip and insights follow the verified license, not the
worker's unsigned JSON. Even so the check resists stubbing crypto, not a user
who rewrites the rest of the runtime (`TextEncoder`, `Date.now`) or edits the
files: do not test, or claim, more than that.
What stays open and is a product decision, not a bug: the local 7-day trial is
a mark in `localStorage` (clearing site data renews it); a license token is the
bearer of its subscription, so a leaked token works until the subscription
ends (QA-28); `VTStorage.createProfile` defaults to the Pro cap (QA-30).

### One number, one document under docs/

A new document takes the next number free on main, and is renumbered if
another branch takes it first. `tests/node/docs-numbers.test.mjs` fails when
two entries under `docs/` start with the same number (07 and 7 count as one).
Only the four pairs that were on main when the check came in are exempt
(`LEGACY` in `qa/check-docs-numbers.mjs`, docs/40, 41, 48 and 58). The list
only shrinks, and the test pins it. Mutants DN1–DN4 (`ops` set) keep the check
honest.

### Test layers

- `npm run test:core` — lint, catalog regression, Node/Worker unit and
  contract tests (`tests/node/*.test.mjs`, `workers/entitlements/test`).
- `node qa/mutate.mjs` — mutation check of every Node set (`DEFAULT_SETS`);
  CI runs it on every PR, the light sets in the contracts job and audio and
  guards as `node-mutation`, one job each. Each Node job's estimate (mutants
  times CI's measured seconds per mutant, printed as `TIME` per set) must stay
  under half its time limit (`tests/node/mutation-matrix.test.mjs`, QA-75). `node qa/mutate.mjs stage a11y flows regress billing audit`
  runs the browser sets (sticky stage and piano, one h1 and the language of
  each half on every page, the per-exercise flow test, the console routes to
  Pro, the forensic audit's own probes, and `regress`: storage of the wrong
  kind or refused, the learner's day, small phones, the consent bar); CI runs each set in its own job
  (`mutation`, a matrix) beside the production contracts, because the browser sets
  together outlived a single 30-minute job (QA-45). Each set first proves its
  tests green on the unmutated code. An a11y mutant is judged by the one spec
  written to catch it (`A11Y_KILLER` in `qa/mutate.mjs`; a mutant with no
  entry is a build error); `MUTATE_WIDE=1 node qa/mutate.mjs a11y` (or
  `--wide`) judges it by all six specs at once and runs nightly, so a spec
  that stopped killing its mutant while another still does shows up there.
  Tu camino (docs/48) has a Node set, `path`, among the defaults, and a
  browser set, `pathui`, in the matrix.
- `npx playwright test --project=chromium` — the **PR gate**: headless,
  deterministic, one generated test per exercise where a suite walks the
  catalog, so shards balance by test count (not by time: the audio-timed
  specs make some shards much longer) and a failure names the exercise. No retries
  (a retry hides flakiness); traces are kept on failure.
  **A skipped test fails the run** (QA-57): Playwright reports a skip as a
  success, so `qa/no-skips-reporter.cjs` (registered in `playwright.config.js`)
  fails the run on any skip outside its reviewed list (the live-pages suite,
  and the two auth tests that need a generated secrets file). Do not write
  `if (!API) test.skip()` for a page API the test drives: assert it
  (`expect(api).toBeTruthy()`), so the test fails by name when it goes missing.
- **The test browser speaks Spanish.** The app opens in the browser's
  language when the visitor has chosen none (`js/boot-head.js`,
  `window.VTLangPref`), and Playwright's own default is en-US, so
  `playwright.config.js` sets `locale: "es-US"` for every spec: Spanish, and
  nothing else a spec checks moves (`js/billing.js` prices es-US like en-US,
  es-PE is Peru, in soles; the reminder clock stays 12-hour, 6:00 p.m.). A
  spec that means another visitor names its locale;
  `tests/browser-language.spec.js` holds the English path, the address
  (`?lang=`) and the tab that keeps it, the stored choice, the footer's
  language links and the learner carry-over (mutation set `lang`),
  `tests/node/hreflang.test.mjs` the hreflang set and the links' addresses,
  and `tests/node/language-disclosure.test.mjs` what the privacy page says
  about it, against what the code keeps and the worker reads.
- `npm run test:sweep` (`--project=sweep`) — headed watch sweeps with a real
  pointer, slowMo, screenshots and reports. Nightly and on manual dispatch,
  never on the PR gate. `tests/node/playwright-projects.test.mjs` fails if a
  spec that forces `headless: false` is not in the sweep list.
- `npm run test:live` — the deployed GitHub Pages site (nightly).

CI (`.github/workflows/quality.yml`) runs contracts → browser contracts → 6
gate shards on every PR, and the sweeps + live check nightly. A blocked or
un-run test is **unverified**, not passed.

Avoid committing `.env`, account secrets or recordings; never auto-correct
historical scores without a trustworthy provenance signal and learner consent.

Deployment/account changes must update `docs/53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md`
and the ignored `docs/SERVICE-ACCOUNTS.local.md` / `.deployment-local/` records.
Record the verified login, account/resource ownership, exact main source SHA,
live version, rollback target and backup reference; unknown ownership stays
unknown. A successful listing with zero rows differs from an API failure.
Use `wrangler.sh` for existing-worker updates; never run setup or rotate a
signing key merely because authentication, inventory or DNS failed. Private
records need a durable encrypted backup outside git; do not invent one.

## QA / red-team thread protocol

A separate QA thread checks other threads' work. It works in two modes:

1. **Structured checks, in order** — for each change: reproduce the original
   defect on the base commit, confirm the fix on the head commit, run the
   positive control (a planted defect the check must catch), then re-test
   sibling exercises that share the mechanic. Record each in the QA ledger
   with commit SHAs.
2. **Surprise spot-checks** informed by published failure modes of
   AI-generated ("vibe-coded") apps: authorization enforced only in the
   client (CVE-2025-48757 class); paywalled content shipped in public static
   files; secrets or admin hashes in the bundle; missing security headers /
   CSP with `innerHTML` sinks; tests with high coverage but low mutation
   score; swallowed errors and waits; race conditions across async callbacks
   (late MediaRecorder chunks, double clicks, permission prompts);
   hallucinated APIs or wrong call signatures (the misbound
   `waitForFunction` options); copy that claims what the code does not do
   (privacy, medical or scoring claims); and layout that only works at the
   developer's viewport (360 px Android, 200 % zoom, landscape phones).

Findings go to the owning thread with a red-today test; the owner states the
trade-off of the fix to the user.

## Research anchors and non-negotiable product limits

- YIN, de Cheveigné & Kawahara, *JASA* (2002), PMID 12002874: noisy pitch
  requires voiced/unvoiced uncertainty and validation against labeled voices.
- Titze, semi-occluded vocal tract exercises (2006), PMID 16671856: SOVT is a
  useful intervention, not proof of uniform outcomes or guaranteed range gains.
- W3C MediaStream Recording: `dataavailable` precedes `stop`; callbacks and
  stream ownership must be bound to the originating take.
- MDN/WebKit AudioContext interruption and WebKit AudioSession routing bugs:
  retain explicit user-gesture recovery, avoid an untested universal output
  route override, and prove audio with physical hardware before release.
- W3C WCAG 2.2 2.4.11: focused controls must not disappear beneath sticky
  content. Inspect actual hit-test targets, not screenshots alone.
- NIDCD voice-care guidance: any report of pain, strain or ongoing hoarseness
  should lead to stopping and appropriate clinical evaluation; exercises are
  education, not medical treatment.

See `docs/40-PRODUCTION-AUDIT-2026-11-01.md` for the current evidence, debt,
trade-offs, and explicit outstanding release gates.


## BreathFlow scientific design and source-status gate (2026-11-27)

Before editing or shipping BreathFlow exercises, read
[docs/56-BREATHFLOW-EVIDENCE-BASED-DESIGN.md](docs/56-BREATHFLOW-EVIDENCE-BASED-DESIGN.md)
and its versioned [evidence registry](data/breathflow-evidence-design.v1.json).
The design document distinguishes shipped-main functionality from draft PR #51
and #53 fixes, as well as future animations, SOVT, human examples and opt-in
gamification. Its teaching cues are hypotheses requiring qualified observations,
not anatomy measured through a microphone.

Per task and red-team round, run the existing chore(lint) complexity ceiling
(McCabe modified <=15) and test:core, plus this independent positive/negative
documentation drift check:

    node --test tests/node/breathflow-evidence-design.test.mjs

A future PR merging BreathFlow into main MUST update registry status and retest
before merging: a known draft path appearing in main is an intentional red
flag to review which features are truly live. Never claim the evidence-audit
test proves clinical effects; it proves traceability, status and counterexamples.

## Skill discovery and paid curriculum

Read `docs/61-SKILL-DISCOVERY-AND-ACCESS.md` before changing discovery, trials
or skill sequences. Keep the first tab session simple; returning-tab discovery
must not open a modal, move focus or silently start a trial. Honor reduced
motion. All skill definitions carry `accessTier: "pro"`; launch preview is an
explicit configuration policy, separate from the Pro capability. A paid rollout
must retain individual free practice and history, recheck actual expiry at new
starts, and preserve ongoing recordings. No resetting urgency counter or claim
that a drill score proves retained singing skill. Test old persisted sequences
against newer curriculum before overlaying teaching cues. Falsifiable tests,
independent QA and the complexity ceiling above apply to every round.

## Expert review, falsifiability and three-round escalation

For every feature and meaningful decision, ask whether it is production-ready and what the best relevant expert would reject about the choice, based on current primary sources or the preponderance of evidence. Research online, identify the feasible evidence-based benchmark, compare alternatives, and reject avoidable inferior choices. Prioritize scientific and methodological validity, state-of-the-art techniques, intuitive flows, accessibility and quality-of-life features. State every trade-off and every unverified gate to the user; never silently absorb one.

After three failed fix rounds, stop the current approach: refresh the source SHA and evidence, reconsider the architecture and competing hypotheses, group similar bugs by shared cause, and choose a revised route before another patch. Subsequent reviews focus on newly modified code and affected interfaces, retaining full regression gates. Never equate a green retry or a small benchmark with production readiness.

For every task and every round, define a positive oracle and specific wrong-behavior counterexample; tautological tests are harmful. Execute and record:

```sh
npm run lint                 # chore(lint): modified cyclomatic complexity <= 15
npm run test:core
node qa/mutate.mjs lint
# Run affected Playwright specs and corresponding mutation sets.
```

Classify CI failures as baseline failure, mutant survival, anchor drift, infrastructure failure or deadline exhaustion. Record exact command, SHA, test and browser version, expected versus observed outcome, timings, and traces. Wait for observable async conditions rather than assumed callback order; control network responses for race tests. Before merging, reconcile both parents' source changes, rebuild content-addressed assets, verify mutation inventory and budget, simulate missing/renamed inputs, stale caches and mixed-version clients. Never force a click, skip a required test, enlarge complexity debt, or silently weaken a security assertion to obtain green CI.

## Post-merge generated-asset preflight (PR #84)

When a source file, bundle configuration, pinned compiler, or base branch changes, reconcile source code first and discard stale generated output; never hand-edit or cherry-pick minified bundle fragments as the final build. With a full-history checkout of the exact integrated source SHA, run `npm ci --ignore-scripts`, then `npm run assets:bump`. Inspect **all** resulting pages (including standalone consumers and nested pages), bundle stamps, and the asset manifest. Run the bump again and confirm no additional byte changes; run `npm run lint`, `node --test tests/node/build-bundles.test.mjs tests/node/asset-versions.test.mjs`, `npm run test:core`, the affected browser suites and corresponding mutation sets. Record the exact SHA and exit status. A passing branch check does not transfer to a newer synthetic merge commit. Preserve and investigate the first failing output; do not rerun stale commits as a substitute for new CI. A build-only repair must prove the stale-source negative control and regenerated positive control, not just matching hand-written hashes.

## CI completion and independent diagnostics

Never skip, disable, quarantine, or count an unexplained cancelled/failed test as a pass to get green CI. A required check that is skipped can be treated as successful by GitHub; see https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks . Independent suites must run without another suite's success as a prerequisite; each mutation set must first establish its own unmutated baseline. The `ci-completion` job checks every mandatory PR job family's result even after failures. It runs on `if: !cancelled()`: after any failure it still runs, and when its run is cancelled it ends "cancelled" at once, with no runner, and a required check does not accept "cancelled" (only successful, skipped or neutral). Never `always()`, whose gate in a cancelled run waits for a runner and holds the next run's concurrency group, and never no status function, whose gate is skipped after a failure, and the skip reads as success (tests/node/ci-completion.test.mjs; docs/issues/nightly-flakes-2026-12.md, section 16). A draft PR runs contracts, integration-focus and perf-budget only; the other families wait for ready for review (`ready_for_review`), and ci-completion stays red on a draft, saying so. Never make ci-completion skip drafts: a skipped required check reads as success until the ready run's verdict exists (tests/node/quality-tiers.test.mjs). Require this check in branch protection (verify administratively; do not assume a workflow alone configures protection), and inspect every matrix child on the final SHA. Nightly/manual sweeps, wide mutations and preview remain separate release evidence. Run `node --test tests/node/ci-completion.test.mjs`, lint and full core, and plant a skipped dependency or missing gate. Any unexpected skip, cancellation, missing job, infrastructure failure or stale SHA remains a release blocker. Group similar failures and preserve logs before rerunning. Trade-off: failed PRs consume more runner minutes but surface independent defects in one round. A flake gets a target in `qa/flake/targets.json`, and whoever adds it starts Flake repeat on that branch (`flake-repeat.yml`, dispatch only, `only=<id>`) before asking for review, then puts the run id and its Wilson 95 % bound in the PR and the ledger. A target with no run proves nothing, and no push starts one (docs/issues/nightly-flakes-2026-12.md, section 13).

## Hosted runner setup versus execution (PR #84)

Classify cancellations by step duration and logs. Keep mutation execution bounded at 25 minutes and reserve separate setup/cleanup budgets; retain every mutant and its original command across partitions. Never add arbitrary mirrors or disable signature checks. A browser's Linux libraries come from Playwright's own image, pinned to the version package-lock.json installs (safari-audio, whose WebKit libraries are 220 MB of apt), or through `node qa/ci-install-browser.mjs <browser>`, which tries again only on apt's words for a mirror caught mid-sync, at most twice. Never call `npx playwright install --with-deps` directly in a workflow (tests/node/ci-install-browser.test.mjs). Use actual start, ledger and focus oracles for elapsed-practice tests; retain frame replay for animation/DSP tests. Run `node --test tests/node/ci-apt-mirrors.test.mjs tests/node/mutation-matrix.test.mjs`, lint, full core and affected browser tests. Simulate missing mirrors, hostile URLs, dropped mutation rows and missing budgets. Do not equate fixture validation with hosted execution. Sources: https://github.com/actions/runner-images/issues/14594 ; https://github.com/openclaw/openclaw/pull/200992 ; https://playwright.dev/docs/api/class-clock .
