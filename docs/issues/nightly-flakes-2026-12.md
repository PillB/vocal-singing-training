# Main's nightly: green and binding (December 2026)

Unpublished issue context; the thread "Make the nightly green and binding" owns it. Brief:
`plans/new-threads-2026-12-07.md`, thread 3, approved by Pablo on 2026-12-07.

## Evidence, 2026-12-07

Six scheduled runs of `.github/workflows/quality.yml` on one SHA (1421c88): 1 green, 4 red, 1 cancelled.

| Night | Run | Red job | What failed | Kind |
| --- | --- | --- | --- | --- |
| 2026-11-30 | 46492016361 | browser (1) | `tests/admin.spec.js:550` cancelling a code…: rows 2, expected 1 | assertion |
| 2026-11-30 | 46492016361 | mutation (controls) | baseline red: `tests/safari-mobile-recovery.spec.js:905` banner covers `btn-toggle-piano` at 320×568 | assertion |
| 2026-11-30 | 46492016361 | safari-layout (1) | shard ran out of its 600 s global timeout | time |
| 2026-12-02 | 46794680326 | safari-audio | cancelled at the job's 25 min limit | time |
| 2026-12-03 | 47056339379 | browser (2) | `tests/marketing-claims.spec.js:1331` guest data a month on: recordings 0, expected 1 | assertion |
| 2026-12-04 | 47357818592 | safari-layout (1) | `tests/session-sets.spec.js:183` picker stays hidden after a click; then the 600 s timeout | assertion + time |
| 2026-12-05 | 47537123344 | — | green | — |
| 2026-12-06 | 47668118387 | safari-layout (1) | 600 s global timeout, 57 passed, 22 did not run | time |

`safari-layout (2)` finished in about a minute each night while shard 1 ran out at ten: the two
shards are cut by count, not by time.

## Root causes (observed, not guessed)

Method: the failing run's own trace (artifacts kept by the job), then a reproduction here, then
`qa/flake/targets.json` run 50 times on the runner the nightly used (`.github/workflows/flake-repeat.yml`).

### 1. admin.spec.js:550 — the test read the list while the page was still reading it

`revokeCode` (js/admin.js) says "Código … anulado" and *then* reads the codes list again. The test
waited for the words only, made a code as another admin, and expected the page to still show one
row. When the page's own reading reached the worker after that code was made, the page listed it
without a Refresh: 2 rows. Product behaviour is right; the test's premise was wrong.

- Fix: wait for the row to show the code cancelled (only the reading after the cancel draws that)
  before another admin makes a code.
- Reproduction (in the test, every run): the reading after the cancel is held until another admin
  has made a code (or 1.5 s pass). Old sequence: 10 of 10 red, "Expected: 1, Received: 2", the
  nightly's own error. Fixed: 10 of 10 green here, and 50 of 50 on ubuntu-24.04 (flake repeat run
  47877597258, 7b2d997): a failure rate below 7.1 % (Wilson 95 %). Target removed.
- New mutant SP17 (splits): the cancel no longer reads the list again. The old test let it survive;
  the new one kills it.

### 2 and 3. One cause: Playwright's scroll before a click glides, and its retries pick where

Playwright 1.61's click (`_performPointerAction`, node_modules/playwright-core/lib/coreBundle.js)
waits for the element to hold still, scrolls it into view, reads the point to press and sends the
press, with no wait for the scroll to end. When the element was still moving, each retry scrolls
it with `element.scrollIntoView` aligned in turn to the window's end, centre and start (retry n
takes `[if needed, end, centre, start][n % 4]`). The page's `html { scroll-behavior: smooth }`
(css/styles.css) turns both scrolls into a glide of some 400 ms. So the press goes to a page that
is still moving, and how far it moves depends on how many retries the element's settling cost.

**session-sets.spec.js:183 (macOS WebKit).** The trace of night 47357818592: the click went to
(542, 451), the button's centre at scroll 0; the page's scroll was 0 at that input and 91 px just
after (91 = the button's centre moved to the window's centre), so mouseup and click fell on what
had slid under the pointer and the picker stayed closed. A probe on macos-15 (flake
repeat run 47877597258): in 7 of 20 runs the page slid 0 → 91 starting 3 ms after the press; in one
it was already sliding (24 px) when the press landed on `start-alt`, which Playwright's hit-target
check caught and pressed again. Linux WebKit (WPE) never missed in 48 runs here. Whose slide it is,
on macos-15 (flake repeat run 47907418806, 20 presses each way): after Playwright's own click the page
slid in 5 of 20 (3 to 91 px, 2 to 429 px); after `clickAtRest`, 0 of 20; after a bare mouse press at
the button's centre, with no scroll of Playwright's at all, 0 of 20. The slide is Playwright's scroll,
not the page's.

**safari-mobile-recovery.spec.js:905 (320×568).** Start's lower edge is 28 px below the fold, and
Start moves for some 150 ms after the exercise opens ("element is not stable" four times in
Playwright's log). The three places the page rested after Start on CI are those three alignments,
measured here: Start aligned to the end 27 px, to the centre 226 px, to the start 425 px (the page's
end; `probe-sound-banner`, 40 runs: 226 in 32, 27 in 8). At 425 the stage's top rails were under the
sticky header and the visible stage, 266 px, held four rows of controls with no gap the 56 px banner
fits; `placeSound` took its documented fallback, the place that covers the fewest controls (the
piano toggle, never Stop). Here, with smooth scrolling, the press found the page at 0 and the page
glided on to 226 or 418 after it.

- Fix: `clickAtRest` (tests/helpers/e2e.js) presses the way a learner taps. It waits for the control
  to hold still (read from Node, so a spec that holds the page's clock with `page.clock` still
  works), scrolls it on screen the least amount at once (scroll-padding keeps it clear of the
  sticky header), then clicks with the page's smooth scrolling off until the press, so any scroll
  Playwright still adds is a jump. From the press on the page scrolls smoothly again, so what it does
  in reply is what a learner sees. Used by both specs' clicks (Start in `startWithMic`; "Otras formas"
  and "Rutinas por objetivo" in session-sets). With it, Start leaves the page at 42 px, 3 runs of 3.
- Test: tests/click-at-rest.spec.js, on a page built to show the fault (smooth scrolling, a 320×568
  window, a button that settles 160 px up over 600 ms with its lower edge below the fold). Its
  control is the defect: Playwright's own click presses at 0 and the page glides on to 20, 8 runs of
  8 (Chromium) and 3 of 3 (Linux WebKit). Since section 12 the control has its own page, which carries the glide for
  3 s, so it no longer races the engine. With the helper: one jump to 20, the press at 20, nothing
  after it. Runs on Chromium (PR gate) and in the webkit-layout project, so on macOS too.
- Mutants CL1–CL6 (stage set: no instant scroll for Playwright, no wait before the scroll, smooth
  scrolling back only after the click, none back when the click throws, a centred scroll, a gliding
  scroll): each killed, 4 runs of 4.
- Regressions checked: session-sets 71 of 71 (Chromium and WebKit), safari-mobile-recovery 148 of
  148 (Chromium, Pixel 7, WebKit, iPhone 14), here.
- On CI with the fix (flake repeat run 47907418806, bc21514): the banner case 50 of 50 (ubuntu-24.04),
  the picker case 50 of 50 (macos-15), each a failure rate below 7.1 % (Wilson 95 %). Both targets and
  both probes removed.

### 4. marketing-claims.spec.js:1331 — a recording missing after a "restart a month on"

16 of 16 green here. The restart carries IndexedDB through Playwright's `storageState({ indexedDB:
true })`. It now checks, before the app runs, that the saved state and the restarted browser hold
every record the old page had, so a loss in carrying fails as the harness's and a loss in the app
fails as the app's (the nightly read "recordings: 0" with no way to tell). Planted control: emptying
the carried records turns that check red by name. 50 of 50 green on ubuntu-24.04 (run 47877597258):
it does not fail alone, so the cause is in the load of a full shard, not found yet. The target stays
until the check names a carrying loss or the app's, on a red night.

### 5. Shard time: shards cut by count, not by time

Job wall time over the last 14 completed quality runs (median / p90 / max, minutes):

| Job | Median | p90 | Max |
| --- | --- | --- | --- |
| safari-layout (1) | 9 | 10 | 11 |
| safari-layout (2) | 3 | 4 | 5 |
| browser (1) | 12 | 14 | 15 |
| browser (2) | 34 | 35 | 35 |
| browser (3) | 19 | 22 | 25 |
| browser (4) | 14 | 17 | 17 |
| safari-audio | 7 | 9 | 11 |

Playwright's `--shard` cuts by count, so one shard holds the slow specs: WebKit layout shard 1 hit
its 600 s budget on 3 of 6 nights while shard 2 took a minute or so, and Chromium shard 2 is the PR
gate's long pole at 34 minutes. `qa/flake/shards.mjs` deals tests longest first to the lightest
shard by measured p90 (LPT: within 4/3 - 1/(3k) of the best possible cut; tested against a brute-
force optimum on 300 random suites and Graham's tight instance) into `--test-list` files, and checks
that Playwright picks exactly each file's tests (a title that changes between listing and running
would otherwise drop a test from every shard). `.github/workflows/shard-timing.yml` measures the
p90s on each suite's own runner; quality.yml switches to the cut with its next change (it waits for
the website PRs that edit that file).

Measured by shard-timing.yml (run 47881770451, on 2d47056; `qa/flake/timing/*.json`): Chromium
2,429 tests once in six parts, webkit-layout 157 and safari-audio 148 three times each, each on its
own runner. The 19 tests not measured are the skipped live-site and secrets-file cases and the five
click-helper tests added since; they weigh the median. Minutes of test time per shard, before the
two workers share them (the count cut is the list cut in equal runs of tests, as `--shard` does):

| Suite | Count cut | Cut by measured p90 |
| --- | --- | --- |
| Chromium, 4 shards | 19.9 / 65.8 / 39.1 / 28.7 | 38.4 each |
| webkit-layout, 2 shards | 13.6 / 4.7 | 9.2 / 9.1 |

The count cut reproduces what the jobs show (browser (2) the long pole at 34 minutes, safari-layout
(1) three times shard 2); cut by time the PR gate's longest Chromium shard should fall to about 19
minutes. To be read on the first runs after quality.yml switches.

### 6. 2026-12-02 safari-audio: 23.5 of its 25 minutes installing Linux packages

Job log of run 46794680326: `npx playwright install --with-deps webkit` ran from 02:30:28 to
02:53:53 (apt mirror), the first test started at 02:54:05, and the job's 25-minute limit cancelled
it at 02:55:20 with 44 tests passed. Its usual length is 7 minutes. The job limit's annotation, not
the log, names the cause, so the nightly issue reads annotations too. Not fixed in this round:
the robust fix is the Playwright container image for the browser jobs (no apt at run time), which
changes every browser job; one night of 14 lost to it.

### 7. The Chromium gate ran the whole Node suite before every run and list

Playwright's default `testMatch` takes `tests/node/*.test.mjs`, and loading a `node:test` file runs
it: `playwright test --list --project=chromium` took 45.7 s, 45 of them the Node suite, whose TAP
filled each browser job's log. The project now collects `*.spec.js` only: 1.6 s, the same 2,443
tests (compared key by key). Mutant PJ1.

### 8. The deployed-site check never ran after a deploy

`live-pages.yml` listened for `workflow_run` of "pages build and deployment", a dynamic workflow
that never raises it: all 30 of its runs were manual. This PR first added `deployed-after-push.yml`
(on each push to main, wait for that commit's `github-pages` deployment through the deployments API,
then call live-pages.yml). While #80 waited, main fixed the same cause its own way (2026-12-11,
docs/54): live-pages.yml now starts on `page_build` and on the `github-pages` deployment's
`deployment_status` success, and waits for the release bytes. That has run on its own for main's
last two deploys, each on the deployed commit: run 49148517796 (deployment_status, 19f6801) and run
49151791356 (deployment_status, eb55f1a), both green. The Dec 14 merge drops this PR's copy: two
checks of one deploy cost twice the minutes and can disagree. Kept from it: Node from `.nvmrc`.

### 9. Observed, not changed

- skill-teaching.spec.js's Stop click (red once on WebKit, PR #77's old head, safari-audio): 40 of 40
  green on the safari-audio runner (run 47907418806, both languages; failure rate below 8.8 %, Wilson
  95 %). Not reproduced; target removed. If it comes back, `clickAtRest` is the first thing to try.
- Scheduled runs start hours late under load: cron 06:17 UTC, nights started between 02:23 (a
  day late) and 15:38. A push to main shared the nightly's concurrency group and would cancel it;
  each event now has its own group (section 11).
- On 2026-12-07 the Actions queue held 15 PR runs, the oldest 2.5 hours old: every draft PR ran
  the full matrix (now 67 jobs). Drafts now run four (contracts, integration-focus, perf-budget and
  ci-completion), and the rest when a PR is marked ready (section 11).

### 10. macOS jobs no runner took

Raised by the audit thread on 2026-12-07: GitHub's macOS arm64 pool was short of runners. Of the
safari-layout jobs of the last 100 quality.yml runs (all events and attempts, 196 jobs), 119 should
have run (the rest were cancelled by a newer push or by hand before a runner took them). 11 of those
119 never got a runner (9.2 %, Wilson 95 % 5.2 to 15.8 %): conclusion cancelled, no runner, no step,
and the annotation "The job was not acquired by Runner of type hosted even after multiple attempts".
Ten of the eleven fell on 2026-12-07 between 14:05 and 16:39 UTC, the other on the night of
2026-11-30 (46492016361, shard 2): an incident, not a steady rate. One re-run inside the incident
(47844934301, attempt 2) was not taken either.

- Chosen: `unstarted-rerun.yml` (qa/flake/unstarted.mjs) re-runs a run's failed jobs when every red
  job of it (the gate aside) is one no runner took: at once the first time, after 10 minutes the
  second, never a third. A job that ran is never re-run; nor is one a newer push or a person
  cancelled (their annotations differ: "Canceling since a higher priority waiting request ...", "The
  run was canceled by @..."). The nightly issue waits for that re-run and judges the next attempt as
  if it were the first; the weekly rate counts such a night green. After three attempts with no runner
  the night is red, named as such.
- "Re-run failed jobs" does take cancelled jobs, though GitHub's docs say "failed jobs": main's run
  47869072058 ended with one job no runner took (safari-layout (2), cancelled); its re-run (attempt 2)
  queued exactly that job and carried the other 47 over. The script still checks the new attempt
  holds each such job and fails naming them if not.
- Rejected for now: moving safari-layout to `macos-15-intel`. Its pool was not short in this incident
  by the reports, but Intel macOS ends with the macOS 15 image in fall 2027 (GitHub changelog
  2025-09-19), the layout tests would move off the Apple silicon the learners' Macs have, and its
  speed against the shard limit is unmeasured. A measured run on it (shard-timing with an Intel
  suite) is the next step if the arm64 pool stays short.
- Tests: tests/node/flake-unstarted.test.mjs (GitHub's annotation texts, the four ways a job ends with
  no runner, the attempt bound and wait, a re-run that leaves the jobs out, a re-run started by
  someone else, the nightly issue end to end). Mutants UR1-UR10 (ops set), each killed.

## Trade-offs recorded

- The admin reproduction holds one request up to 1.5 s, every run: the test is 1.5 s slower and in
  exchange meets the worst order on every run instead of one night in six.
- The restart check reads IndexedDB on a blank same-origin page before the app boots; it adds one
  navigation (about 50 ms) per restart.
- Flake targets run 50 times by default: 0 of 50 bounds the failure rate below 7.1 % (Wilson 95 %),
  not at zero. 30 of 30 bounds it below 11.4 %.
- Shard timing is a committed file, refreshed by hand (shard-timing.yml), not read from last
  night's artifacts: reviewable and deterministic, but it ages. A test it has not measured weighs
  the median, so new tests are spread, never dealt as weightless to one shard. Chromium is measured
  once (6 parts), the WebKit suites three times.
- Node is pinned to 24.22.3 (`.nvmrc`, `engines`), the version the red nights ran (setup-node's
  cache), not 24.23.0 (2026-11-30, not a security release). A bump is now a reviewed change.
- Main's event-driven deploy check (section 8) says nothing when a Pages deployment fails: no
  success event comes, so no check runs. GitHub's own "pages build and deployment" run is red then,
  and this PR's polling copy, which named a failed deployment, is gone with the duplicate.
- A nightly whose re-run passes stays red in the issue: the first attempt decides. A night that was
  cancelled or timed out is red: it checked nothing.
- `clickAtRest` is used where a click flaked, not for every click: any other click on a control
  partly off screen, on this page's smooth scrolling, can still press mid-glide. Each use costs
  some 100 ms (three still reads 20 ms apart, and two round trips), and Playwright's pre-click scroll
  in those specs is a jump where it was a glide (the page's own scrolls are unchanged).
- At 320×568, a learner who scrolls to the very end of an exercise before Start gets the
  sound-paused banner over the piano toggle (`placeSound`'s documented fallback, never Stop). The
  tests now press Start where a learner reaching it would; that end-of-page case is a product
  question for the banner's placement, not changed here.
- Drafts get contracts, integration-focus and perf-budget only, plus ci-completion: 4 jobs instead
  of 67, a shorter queue for everyone (the macOS pool above most of all), at the cost of finding a
  browser, WebKit or mutation failure only once the PR is marked ready. ci-completion is red on
  every draft, by design: it reads "draft PR, so only contracts, integration-focus, perf-budget ran".
- The required jobs other than the draft tier now carry one condition, the draft one. Pablo's
  ci-completion test refused any condition on them; it now accepts exactly that one and still
  refuses any other (its own control). Skipping on a draft can never turn ci-completion green.

## Rejected routes

- `html { scroll-behavior: auto }` for every spec: twelve specs wait for the page's glides on purpose
  (focus-not-obscured measures a control mid-glide under the header), so it would change what they
  test. `force: true` clicks: they skip the checks that a control is enabled, still and uncovered.
  A fixed wait before each click: as slow as the slowest night, and still a guess.
- Retries (`retries: 1`): hides exactly these races and doubles the cost of a timeout
  (playwright.config.js already explains why it is 0).
- Raising the banner test's expectations to "covers at most one control": would accept a learner-
  visible overlap the product promises not to make when the page rests where Start puts it.
- Reduced motion for the WebKit layout project: it would change what every layout spec tests.
- A ruleset naming every job: a job a condition skips would leave a PR waiting forever, and each
  new job would need a ruleset edit. One aggregating job instead: this PR's `quality-gate` until
  main's `ci-completion` (2026-12-11) did the same; the duplicate was dropped on Dec 14.
- ci-completion skipped on drafts: GitHub reads a skipped required check as success, and the draft
  run's skipped verdict would stand on the commit when the PR is marked ready, until the ready run
  creates its own ci-completion (that job waits on every other job, some 40 minutes).
- Closing the nightly issue on any green run: a re-run that passes is the flake the issue tracks.

## Round log: the click helper (2026-12-07)

- Root cause observed: section 2 and 3 above (Playwright's source, its retry log, the three
  alignments measured against the three CI rest points).
- Shared paths: `startWithMic` is used by every test of safari-mobile-recovery.spec.js and
  `openSheet` by most of session-sets.spec.js; both files whole, on every project that runs them
  here, are green (counts above). `clickAtRest` leaves no style on `<html>`, also when the click
  throws (CL4).
- Source drift, simulated: if Playwright waits for its own scroll, or stops aligning on retries, the
  helper spec's control turns red and says the helper can go (the first, mutant CL8, since section 12). If css/styles.css drops smooth
  scrolling, the helper spec keeps its own and the specs lose nothing. A spec that holds the page's
  clock (session-sets) is still served, because the stillness is read from Node.
- Red team, five passes: a locator matching two elements (fails as `click` does, strict mode); a
  control in a scrolled container (`scrollIntoView` moves each ancestor, at once; no container here
  declares smooth scrolling); a click that navigates (the restore's own failure is caught); a
  control that never holds still (fails in 5 s naming where it was, where `click` would wait out the
  test); the app writing `--header-h` on `<html>` meanwhile (the helper touches `scroll-behavior`
  only).
- Aesthetic passes, four: names say what a learner does (`clickAtRest`, `holdsStill`); each comment
  says why, with the night it comes from; the spec reads as fault, then fix, then what stays the
  same; the ledger keeps one section for the one cause instead of two half-answers.

### 11. Merging main on 2026-12-12 and 2026-12-14

Main gained, while #80 waited for its turn: `ci-completion` (one required aggregate, red on any job
family that did not succeed), Chromium in 6 shards, `perf-budget`, the event-driven deploy check
(section 8) and `qa/ci-apt-mirrors.sh` (#100, the apt half of section 6). quality.yml now:

- `pull_request` types add `ready_for_review`. A draft runs contracts, integration-focus and
  perf-budget; every other required job has `if: github.event.pull_request.draft != true`, which
  holds on push, schedule, dispatch and a ready PR (tests/node/ci-triggers.test.mjs evaluates it for
  safari-layout on each event). ci-completion is unchanged in when it runs and says why a draft is red.
- Concurrency per event: `quality-<workflow>-<event>-<ref>`.
- `macos-15` and `node-version-file: .nvmrc` in every job; ubuntu-latest pinned to 24.04 in
  health-ping and pitch-benchmark, which also reads `.nvmrc` now.
- safari-layout (2) and browser (6) cut by measured time: a step writes the shard's `--test-list`
  (qa/flake/shards.mjs, from qa/flake/timing/). On the merged tree the six Chromium lists weigh 27.4
  test-minutes each by p90 and the two WebKit lists 9.2 each; 400 of 2,827 Chromium tests and 7 of
  164 WebKit ones are newer than the timing and weigh the median (1.7 s and 3.4 s) until
  shard-timing.yml measures again.
- Test: tests/node/quality-tiers.test.mjs (tiers, ready_for_review, ci-completion on a draft, pins,
  `.nvmrc` against `engines`, one list per shard job, cut before the run, suites.json agreeing with
  the job). Mutants QT1 to QT10 (ops set), each killed.

### 12. The click spec's control raced WebKit's glide (click-at-rest.spec.js:63, macOS)

Round 1, raised by the audit thread from group 6's run on aa61e49 (run 49411918945, safari-layout (1)): the
control found the press at 20 and the page at rest at 20, where it expects the press inside the glide.

- Root cause, observed: WebKit's smooth scroll runs 1 ms a pixel, at most 200 ms (`ScrollAnimationSmooth.cpp`:
  `animationSpeed` 1000, `maxAnimationDuration` 200 ms). The control's glide was 20 px, so some 20 ms. The run's
  trace has Playwright "scrolling into view" at 6299.2 ms, "done scrolling" at 6312.9 and "performing click
  action" at 6336.7: the press came 37 ms after the scroll began, when the glide was over. Here both engines
  press before the glide's first frame (the press at 0; the first scroll at 7 to 9 px on WebKit, 3 on Chromium).
  The same trace has the evaluate that starts the settle taking 830 ms: the runner stalls.
- Round 1 fix: a 200 px glide (WebKit's longest), carried on for 3 s by the page when its first scroll event
  stopped short, and the control asserted that first step short of 200. It left one condition, written down
  then: a frame painted inside the 200 ms glide.

Round 2, the same control red in group 6's gate on 16421c5 (run 49435653407, safari-layout (2), job
152203191228), the only failure of 83: "its first step stopped short", 200 received.

- Root cause, observed: the first scroll event the page saw already read 200. Playwright's scroll ran from
  5706.4 to 5768.9 ms (62 ms), and the trace's next screencast frame, at 5795.6, shows the page at 200, 89 ms
  in: the end, not a glide in progress. The 830 ms stall shows again (between "locator resolved" and "attempting
  click action"). Whether macOS WebKit glided faster than its source says, jumped, or the main thread missed the
  frames, the trace cannot tell; either way a reading on the main thread cannot prove a glide there. Reproduced
  here on both engines by stalling the main thread 250 ms in every 280 (the old control red 6 of 6, first step
  200, the gate's error; Chromium scrolls on its compositor, as macOS WebKit does on its scrolling thread).
- Fix: the control reads nothing off frames. The page marks its first scroll by how it was asked for: a scroll
  its script asked for has the behaviour it named, or the stylesheet's; one it did not ask for (Playwright's,
  sent through the browser's protocol) has the stylesheet's. A smooth one is carried for 3 s from wherever it got
  to, ending at 200, with a 10 px dip on the way, so the page still moves when the engine's glide was already
  over. The control asserts Playwright's scroll was smooth, and that the press came before the page came to rest
  (press time before the carry's end). The twin asserts the helper's scroll was instant and the page at rest
  before its press. With the stalled main thread: 6 of 6 green.
- Checked here: the control-side cases 12 times on both engines with all four cores held busy, 96 of 96; the spec
  twice on both engines, 24 of 24.
- Mutants, the control alone (`--grep`): CL7 takes smooth scrolling off the page and the control reads an
  instant scroll; CL8 has Playwright wait for its scroll (a hover, then the carry's end, then the click) and the
  press comes after the rest. CL6 (the helper's scroll without "instant") turns the twin red: a smooth scroll.
  CL1 to CL8 killed.
- What the control no longer shows: that the engine glides. That is the engine's, seen here on Linux (first steps
  of 3 to 9 px) and in sections 2 and 3 on macOS; the control shows the scroll is asked for smooth and that
  Playwright does not wait for the page to come to rest, the two facts the helper answers.
- Trade-off: the 3 s carry is the page's pace, not the engine's; the control proves the mechanism, not that a
  given runner is slow enough to be hit by it. The page wraps `scrollIntoView`, `scrollTo`, `scroll` and
  `scrollBy` to know what was asked: a helper that scrolled some other way (`scrollTop =`) would read as the
  stylesheet's. The control costs about 4 s a run.
- Shared paths: the helper and the 20 px page of its own cases are unchanged; the press entry gains its time
  (`pressT`), which the other cases do not read.
- Source drift, simulated: Playwright waiting for its scroll (CL8) turns the control red and says the helper can
  go; smooth scrolling gone from the page (CL7) turns it red too; a main thread stalled through the glide (the
  probe above) no longer does.
- Red team, five passes: a press before the page saw any scroll (Chromium under the stall: press 2,334 ms, carry
  from 2,348 ms; still before the rest, and still a press that did not wait); the button leaving the point
  mid-carry (260 px tall, at most 10 px of dip, and on Linux the carry from the first step on); the helper
  punished for a carry it did not start (its scroll is asked for instant, the twin); a retry's own scroll (made
  in Playwright's world, unwrapped, read as the stylesheet's, and only the first scroll is judged); a stalled
  runner (the carry is timed by the clock, and the spec waits for its end up to 8 s).
- Aesthetic passes, four: names say what the page does (`carryGlides`, `carried`, `FAR`); one comment for each
  step that is not plain; each assertion message says what it shows; the spec's header points here.

### 13. Measuring runs queued by every merge of main

Seen on 2026-12-15, half an hour after #104 put #80 on main: Flake repeat and Shard timing queued on
claude/surprise-first-win, claude/admin-safeguards-v2 and claude/project-thread-gxsd77, eight jobs a branch with
one on macOS, beside the merge train's gates (runs 49429586821, 49429586834, 49433433350 and others).

- Root cause, observed: both workflows also started on a branch push whose range touched qa/flake/targets.json,
  suites.json, shards.mjs or the workflow. They were meant to start on that branch's own change only, but a push
  filter reads the pushed range, and a merge of main brings main's changes to those files into it. Every open branch
  that merged main after #80 queued both. Until #80 landed this was the only way to start them on a branch
  (`workflow_dispatch` needs the file on the default branch); now it is on main, a run by hand starts on any branch.
- Fix: both start only by hand (`workflow_dispatch`); each header gives the one command, with `ref` for the branch.
- Test: tests/node/ci-triggers.test.mjs reads each file's `on:` block and accepts only `workflow_dispatch`.
  Controls: the push filter #80 shipped, and a schedule or pull_request trigger, are named. Mutants MW1 and MW2
  put the push filter back on each workflow; both killed.
- Trade-off: a branch that adds a flake target or changes a suite must start the run itself (one command). An
  automatic start that tells a branch's own change from main's would need the merge base read in a job that
  already holds a runner, which is the cost being removed.
- Who runs it (raised by the merge-train thread): whoever adds a target starts Flake repeat on that branch with
  `only=<id>` before asking for review, and the PR and this ledger carry the run id and its Wilson 95 % bound. A
  target with no run proves nothing. AGENTS.md, "CI completion and independent diagnostics", says so too.
- Shared paths: no other workflow calls these two, and no test or gate waits for them; ci-completion does not
  need them.
- Source drift, simulated: if GitHub filtered pushes by the branch's own commits, the push trigger would be safe
  again; nothing here depends on that, and MW1 and MW2 keep it from coming back unseen.
- Runs already queued on other branches were left to their owners and the merge-train thread.
### 14. WebKit: a Stop that did not stop the take (practice-hidden-time.spec.js:618), and a glide that stalls

Raised by the audit thread from PR #101's run 49307902158 (safari-audio, 69994f3): "Empezar instead of a
rating, the take sung and stopped, then rated" stayed live after `stopTake`. Its trace: after
`page.clock.fastForward(20000)` the app glides the page to the rating card (`revealRating`, a smooth
`scrollBy`); Playwright's click on Stop logged "element is not stable", retried, read the button still
and pressed at (181, 288). The input snapshot has the page at scrollTop 359, its maximum, and the
screencast (800×450 frames of the 1280×720 page, scale 0.625) shows Stop at y ≈ 288 in page pixels and
nothing moving from 150 ms before the press to 25 ms after it. So the trace shows a press on Stop at
rest that never stopped the take (`stopPractice` has no early return). **Why is not explained yet.**

Separately, a race in the same steps is shown. A probe on WebKit (scrollY and Stop's top read from Node
every 15 ms after the fast-forward) saw the glide go 0, 128, 313, 313, 313, 350, 353 px: it held 313 for
some 55 ms, three equal reads, and went on. A stillness check (Playwright's two frames, or
`holdsStill`'s three reads 20 ms apart) can pass inside such a stall and the page move before the
press. Not reproduced as a failure here (60 of 60 green under load).

- `clickAtRest` now ends any smooth scroll still in flight once the page reads still: an instant scroll
  of the document to where it is. CSSOM View has a new scroll abort the box's smooth scroll first;
  checked on both engines here (a glide to 3000 stopped at 71 on Chromium and at 1414 on WebKit, and
  ran to 3000 without it). On a page at rest it moves nothing.
- `stopTake` in practice-hidden-time.spec.js presses Stop with `clickAtRest`: hardening against the
  shown stall, not a claimed fix of run 49307902158.
- tests/click-at-rest.spec.js starts a glide inside the helper's last read, with the button on screen
  before and after it: stopped short of 400, pressed where the page rests (red without the abort on
  both engines, 4 of 4); its control lets the same glide run to 400. Mutant CL9.
- Target `stop-after-fast-forward-webkit` in qa/flake/targets.json, 50 runs on safari-audio's runner,
  first on the old `stopTake` as the control. If the control does not reproduce the miss, 50 green runs
  with the change say nothing about it, and the miss stays open here.
- Result (2026-12-15): the control on the old `stopTake`, run 49477083429 attempt 2 on 658ff89, passed 50 of
  50; the change, run 49477119941 on 5f89a18, passed 50 of 50. Each failure rate is 0 of 50, below 7.1 % at 95 %
  (Wilson). The miss did not reproduce, so the change stands as hardening against the stall the probe showed, and
  run 49307902158's miss stays open here. (Attempt 1 of the control was cancelled by the change's run, section 15.)
- Trade-off: the helper leaves the page where a stalled glide stood, not where the app was taking it
  (313, not 353, in the probe). A learner presses what they see; a later assertion on the scroll
  position after such a click would read the stopped place.

### 15. A measuring run cancelled by the next one on its branch

Seen on 2026-12-15 with #121: Flake repeat dispatched twice on claude/project-thread-b6wihb for
stop-after-fast-forward-webkit, the control on 658ff89 (the old `stopTake`) and then the change on 5f89a18. The
control (run 49477083429) was cancelled at 06:11 before it had a runner.

- Root cause, observed: both measuring workflows had `group: <name>-${{ github.ref }}` with
  `cancel-in-progress: true`, kept from when a push started them. With dispatch only (section 13), every run is
  one someone asked for, and the group per branch let a run on the next commit drop the one before it.
- Fix: one group per commit and inputs (`github.sha`, and `only` and `repeat`, or `repeat`), never cancelled.
- Test: tests/node/ci-triggers.test.mjs reads each `concurrency:` block and wants the commit and every input in
  the group and no cancel. Control: the shipped group is named on all four counts. Mutants MW3 (the shipped
  group back on Flake repeat) and MW4 (Shard timing's group without its input) are killed.
- Trade-off: a run dispatched twice on one commit with the same inputs now waits for the first instead of
  replacing it, and a third waiting one replaces the second (GitHub keeps one pending run a group). A repeat
  started by mistake costs its runner time; one cancelled by mistake cost the control.
- The control run was re-run once on its own commit (a re-run keeps the commit and inputs), after the change's
  run ended, so the shared group could not cancel either.

### 16. A cancelled run's gate held the next run for half an hour

Raised by the merge-train thread on 2026-12-15: group 7's gate waited 30 minutes behind a superseded run of its
own, run 49478407743, whose ci-completion sat queued for a runner from 06:59 until it was force-cancelled at
07:30.

- Root cause, observed: Quality's concurrency is per workflow, so a new run waits until the old run has finished.
  ci-completion was `if: always()`, so in a cancelled run it still queued for a runner, and with some 165 jobs
  queued that took half an hour.
- The fix that is usual elsewhere, `!cancelled()`, was safe only if a waiting job in a cancelled run ends
  "cancelled", not "skipped": GitHub accepts a required check that is successful, skipped or neutral (About
  protected branches), so a skip after a manual cancel would read as green. The docs say how running jobs are
  re-judged on a cancel, not jobs waiting on `needs`. Probe run 49543810055 (a throwaway workflow on this
  branch, deleted in the next commit) cancelled a run while two jobs waited on a running one. The `!cancelled()`
  job ended "cancelled" at once, with no runner and no steps, and its check run reads "cancelled". The `always()`
  job queued for a runner until force-cancelled.
- Fix: ci-completion runs on `if: ${{ !cancelled() && github.event_name == 'pull_request' }}`. After any failure
  it still runs, since only a cancelled run makes `cancelled()` true, and a job that times out does not. A
  cancelled run ends it at once, and the check blocks.
- Test: tests/node/ci-completion.test.mjs wants exactly that condition. Controls: no status function (skipped
  after a failure) and `always()` (waits for a runner) are named. Mutants: L80 and QT4 re-anchored, and MW5 (back
  to `always()`), all killed. AGENTS.md says so in "CI completion and independent diagnostics".
- Trade-off: a cancelled run leaves a "cancelled" ci-completion on its commit, not a red "failure" with the
  missing jobs listed. On a superseded commit nobody reads it; on a PR's head it still blocks the merge, and the
  next run's verdict replaces it.
- Shared paths: no other job needs ci-completion, and it runs only on pull_request, so a night (a schedule run)
  never has it and the nightly issue reads nothing new.
- Source drift, simulated: if GitHub ever reported such a job as "skipped", the gate would read as success after a
  manual cancel. The probe's workflow is kept in this commit's history to run again.
- Result, on group 8's gate: run 49563402407 (80c69af) was superseded by run 49572380962 (6ef9511), created at
  15:10:46 UTC. Its ci-completion ended "cancelled" at 15:11:03 with no runner and no steps, and the run ended at
  15:11:04: the new run waited 18 s, not half an hour.

### 17. Shard timing measured again on main (2026-12-15)

Shard timing run 49543724839 on main e2a13f9: every job green, and no test failed or was flaky in it. Chromium's
3,016 of 3,030 tests ran once in six parts; webkit-layout's 168 and safari-audio's 216 ran three times each, each
suite on its own runner. The 14 not measured are skipped there (12 live-pages, 2 auth) and weigh the median, 1.6 s.

- Root cause of the drift, observed: since the timing of 2026-12-07 (run 47881770451 on 2d47056) Chromium gained
  591 tests (3,453 s), safari-audio 70 (334 s) and webkit-layout 11 (199 s). Of the webkit-layout tests measured
  both times, the total went from 1,081 s to 1,494 s; phone-fit.spec.js accounts for 316 s of that, because its
  "every pitch exercise" tests walk the catalogue, which grew.
- Seconds of test time per shard, judged by today's p90s, before the two workers share them:

| Suite | Count cut | Cut by the old timing | Cut by the new timing |
| --- | --- | --- | --- |
| Chromium, 6 shards | 1,038 / 2,807 / 3,369 / 1,972 / 1,163 / 1,715 | 1,916 / 1,935 / 2,190 / 1,899 / 2,156 / 1,969 | 2,011 each |
| webkit-layout, 2 shards | 1,356 / 337 | 805 / 888 | 846 each |

- The longest Chromium shard falls by 179 s of test time (8%, about a minute and a half with two workers), and
  the longer webkit-layout shard by 42 s (5%). The old cut stayed within 9% of even because new tests weigh the
  median (section 5). On main's push run 49543527201, under the old cut, the browser jobs took 15 to 20 minutes and
  safari-layout took 7 and 8. To be read again on the first gate after this lands.
- Headroom, observed, not changed: in their slowest run four tests used 73 to 76% of their own timeout. These are
  tour-behaviour "every anchor lands clear of the sticky header" (45.9 of 60 s), voice-finder "after a measured take,
  the teacher's type goes with the take's notes…" (45.5 of 60 s), marketing-claims "your voice stays on your device…"
  (113 of 150 s), and phone-fit "every pitch exercise, Spanish, iPhone mini" on macOS (141, 168 and 174 s of 240 over
  its three runs). The last grows with every pitch exercise added. None has failed. A budget is its spec owner's call.
- Test: tests/node/flake-shards.test.mjs "each committed timing file is its own suite's…" checks every file with
  `timingProblems` (qa/flake/shards.mjs). The file must name its suite and join every part's report: the measure
  job runs after a failed part, so its artifact can hold five of six. It must hold only projects the suite runs,
  each test timed at least the suite's `repeat` times, and a p90 in seconds. Controls: both of a suite's projects,
  a test timed more often (a dispatch may ask for more runs), all six parts, and a p90 of 0. Mutants SH8 to SH11
  and SH13 (each check off) and SH12 (the committed Chromium file joining five reports) are killed.
- Trade-off: the check reads what a file says of itself, not the reports it came from, so a hand-edited file that
  lies consistently would pass. Checking it against the run's artifacts would fail once they expire after 90 days.
- Shared paths: the files are read only by `shards.mjs split`, in quality.yml's safari-layout and browser jobs and
  in the nightly's run of the same jobs. safari-audio runs as one shard, so its file changes nothing.
- Source drift, simulated: a test renamed after this measurement is unmeasured and weighs the median; a title that
  changes between listing and running fails the split (`selects`, section 5). If Playwright's JSON report renamed
  `results[].duration`, every p90 would be NaN, written as null, and the new check fails the file (SH13).

### 18. A re-run that worked, reported as failed

Raised by the merge-train thread on 2026-12-15. On group 9's gate (run 49601729797), no macOS runner took
safari-layout (1). "Re-run jobs no runner took" asked GitHub to re-run it at 19:05:15 UTC and the re-run happened,
but its own job went red (run 49622807096, job 152822421804): `HTTP 404 for GET .../attempts/2/jobs`.

- Root cause, observed: GitHub answers the re-run before it makes the new attempt. The script read attempt 2
  0.7 s after the answer. GitHub dates attempt 2 at 19:05:18, and its 79 jobs were created from 19:05:19 to
  19:05:29. A second fault was waiting behind the first: while attempt 2 ran, every read of 80 or 100 of its jobs
  a page answered 502 "Server Error", GitHub's limit for a request that takes over 10 s, while 60 or fewer a page
  answered 200, and attempt 1's 100 a page answered too. GitHub advises fewer items a page for that error
  (docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api).
- Seen again, after the report: the re-run workflow's next run for the same gate, 49626044550 (19:20 UTC, after
  attempt 2's Mac job also went without a runner), failed on its first read, `HTTP 502 for GET
  .../attempts/2/jobs?per_page=100`, so it never asked for attempt 3. Group 9's gate stayed red until it was
  re-run by hand at 02:24 UTC on 2026-12-17, 31 hours later. Run 49623097707 failed the same way on run
  49591228427's attempt 3, and run 49608230153 (17:54) failed on a 404 like the first.
- Fix: after the re-run, `awaitRequeued` (qa/flake/unstarted.mjs) looks at the new attempt after 5, 10, 20, 40 and
  60 s, until each job no runner took is listed and not finished. A 404 or a 5xx means "not yet"; any other error,
  such as a 403, is thrown at once. If the attempt is never listed, the job fails, saying so. `allJobs`
  (qa/flake/actions.mjs) reads 30 jobs a page, GitHub's own default, and an error carries its HTTP status.
- Rejected: taking a 404 right after the re-run as "started". It says nothing about the re-run, and checking that
  the cancelled jobs were queued again is the point of the check, because GitHub documents re-running "failed
  jobs" and these jobs end cancelled.
- Test: tests/node/flake-unstarted.test.mjs gives the fake GitHub what the run showed: a 404, then a 502, then an
  attempt holding only the jobs it copied. That re-run is found queued at the fourth look. The controls are an
  attempt listed at the first look, an attempt never listed (red after every wait), and a 403 (red at once). The
  workflow's 20-minute limit must hold the ten-minute wait, the 135 s of looks and five minutes more.
  tests/node/flake-actions.test.mjs gives a fake that answers 502 to pages over 60 jobs, as GitHub did, and checks
  a re-run's 80 jobs are each read once. Mutants RQ1 to RQ5, AC3 to AC5 and AC2 (re-anchored) killed.
- Trade-off: when a re-run has failed, the job takes up to 135 s longer to say so, and a night's job list takes
  three requests, not one.
- Shared paths: `allJobs` also reads the nights for the nightly issue and the weekly report (qa/flake/nightly.mjs).
  Only the page size changed there. Their tests pass, and a run that answered 502 at 100 a page now reads.
  An error's status is a new property; no caller read the message for it.
- Source drift, simulated: if GitHub made the attempt before answering, the first look finds it. If it took longer
  than 135 s, the job is red and says to check the run by hand. If 30 a page also timed out, every read would be
  red as before; the page size is one constant.

### 19. A red night over apt, not over a test (2026-12-16)

The night run 49856063654 on a515c8f (issue #131) had two red jobs, and no test failed in either.

- safari-audio, cancelled at its 25-minute limit. `npx playwright install --with-deps webkit` ran from 17:12:56
  to 17:31:48 UTC. It fetched 220 MB (181 new packages, and 46 upgrades that include the gcc 14 toolchain) at
  204 kB/s from archive.ubuntu.com. The tests started at 17:31:56 and were cut off about 170 tests into 224.
- mutation (links). apt-get update read security.ubuntu.com's noble-security Packages.xz at a size its Release file
  (made at 15:19 UTC) did not list: "File has unexpected size (1312668 != 1312512). Mirror sync in progress?".
  Playwright's install exited 100, before any mutant ran. This is a race in the archive's own layout (Launchpad bug
  972077).
- How often, observed: 748 install steps in 74 quality runs from 2026-12-13 to 12-17. The Chromium jobs had a median
  of about 30 s and a p90 of about 55 s; 7 took over 5 minutes, and none lost its job. safari-audio had a median of
  52 s, a p90 of 243 s and a maximum of 1,132 s. 5 of its 68 took over 5 minutes, and 3 cancelled the job (runs
  49309968143, 49591228427 and this night). Section 6 is the same on 2026-12-02. WebKit's Linux libraries are many
  times Chromium's, so a slow mirror costs safari-audio its job and the Chromium jobs a few minutes.
- Fix 1: safari-audio runs in Playwright's own image, `mcr.microsoft.com/playwright:v1.61.1-noble`, with
  `--ipc=host --init` as playwright.dev/docs/docker advises. The image holds WebKit's libraries, xvfb-run and git,
  so nothing comes from apt at run time. Pulled here in 23 s (3.4 GB unpacked). Run inside it here, the job's own
  command passed 228 of 228 in 7.8 minutes.
- Fix 2: every other apt install goes through `qa/ci-install-browser.mjs`: quality.yml, live-pages, noise-arms,
  shard-timing and flake-repeat. It tries again only on apt's words for a mirror mid-sync ("Mirror sync in
  progress?", "Hash Sum mismatch"), after one minute and then after two more. Any other failure fails at once, as
  before. No test runs in that step, so trying it again hides no result.
- Rejected: the image for every browser job. The Chromium layout tests were measured with the runner's fonts
  (DejaVu Sans among them; the image has none), and their installs have a median of 30 s. Caching apt packages:
  Playwright's CI page says Linux dependencies are not cacheable, and apt-get update still reads the mirror.
  Re-running the job after the run: a night green only on a re-run is not green (NI6), so the night stays red.
  Trying any failure again: a 403 or a missing package is no race, and would be hidden for three minutes.
- Test: tests/node/ci-install-browser.test.mjs.
  - The wrapper is checked with apt's lines from this night's log next to four other apt failures that must fail
    at once.
  - A mid-sync then green takes two tries and waits a minute. Three mid-syncs are red, with apt's exit status.
  - The CLI passes npx's output and exit status through.
  - No workflow calls `npx playwright install --with-deps` directly; macOS installs WebKit alone.
  - safari-audio's image must be the Playwright that package-lock.json installs, on noble, with both options, and
    with no install step.
  - The image is pinned by its digest as well as its tag, as every action is pinned to a commit (#135): a tag can
    be pushed again. The digest is the one `docker pull` printed here and the registry lists for the tag.
  - Mutants IB1 to IB9 are killed; IB8 is a Playwright bump without the image, IB9 the tag alone. L85 is
    re-anchored and killed.
- Trade-offs:
  - safari-audio's WebKit runs with the image's libraries (the set Playwright tested), not the runner's latest
    Ubuntu updates.
  - A Playwright bump must also change the image tag (IB8 makes that red).
  - A Chromium install caught mid-sync takes up to three minutes longer before it goes red.
- Observed on CI after the move: in group 11's gate runs 50000455291 and 50011051703, safari-audio took 31 and 32 s
  from the start of its job to its first test (19 and 26 s to start the image, 10 and 5 s for checkout, setup-node
  and `npm ci`), against the median of 52 s and the p90 of 243 s that the install alone took on the runner.
- Shared paths: shard-timing.yml and flake-repeat.yml still run safari-audio on the runner, not in the image. Its one
  shard is not cut by time. A flake target in it would be repeated on the host. Observed, not changed: the
  safari-audio job runs tests/keep-progress.spec.js, which qa/flake/suites.json's safari-audio args do not list.
- Source drift, simulated: Playwright bumped without the image (IB8, red). If apt changed its wording, the wrapper
  would fail at once, as before this change. If the tag left the registry, the pull would fail and the job would be
  red with the registry's own words.

### 20. A banner test that timed the runner, not the page (2026-12-17)

Group 11's third gate (run 50011051703, head 39f623b, job 154160675088) had one red test in safari-audio, the first
run of that job in Playwright's image to fail: [mobile-safari] safari-mobile-recovery.spec.js:1145, "the
sound-paused banner never sits under the sticky header when the stage has scrolled under it". The banner's top read
93.84 against at least 113.5 for the whole 2 s poll: exactly where it stood before the scroll, 20 px under the chrome.

- What the trace shows: the test step took 13.5 minutes, against 8.8 in the gate before (run 50000455291) and 7.8
  here, so the runner was slow. The last screencast frame is at 8.77 s. The scroll ran at 9.33 s, and the poll
  looked at 9.46, 9.62, 9.92 and 10.45 s, each answered in 20 to 47 ms. No frame was drawn after the scroll.
  The page's script ran; the page did not draw.
- Root cause, observed: the banner follows a scroll in frames. The scroll event is sent when a frame is drawn, and
  its handler (`followSound`, js/audio-recovery.js) asks for an animation frame callback, which places the banner. A
  WebKit starved of CPU drew no frame for over a second, so neither ran before the 2 s poll gave up. A phone that
  draws no frame shows the learner no change either; once a frame is drawn, the event and the placing run in it
  (the event loop runs scroll events before animation frame callbacks).
- Reproduced here (4 cores), the test alone with `--repeat-each=40 --workers=2` and `CI=1` (a trace kept, as on
  CI), the old test then the new one:

  | Where | Load | Old test failed | New test failed |
  | --- | --- | --- | --- |
  | Playwright's image | none | 0 of 40 | |
  | Playwright's image | 2 busy loops outside the container | 15 of 40 (Wilson 95 %: 24 to 53 %) | 0 of 40 (0 to 8.8 %) |
  | Playwright's image | 2 busy loops inside it | 1 of 40 | |
  | Playwright's image | 4 busy loops inside it | | 0 of 40 |
  | The runner's own WebKit | 2 busy loops | 0 of 40 | |
  | The runner's own WebKit | 4 busy loops | 2 of 40 | 0 of 40 |

  Every failure read 93.84, the gate's error. Under the same load the old test failed 15 of 40 and the new one 0
  of 40 (Fisher's exact test, p = 0.00001). The new one is 0 of 120 over the three loads (Wilson 95 %: 0 to 3.1 %).
- Not the image, and how that was nearly misread: loops outside the container starved it more than the same loops
  starved the runner's own processes, because Docker gives the container its own CPU group (cgroup v1, one share
  against each loop). With the load inside the container the image failed 1 of 40, and the runner's own WebKit 2 of
  40 under a heavier load. So the image is not the cause, and the test was already able to fail on the runner.
- Fix: the test judges the banner in frames, as the rail test beside it does since run 44863358369. After the
  scroll it looks once at once and then in each animation frame's callbacks, until the banner's top is below the
  chrome or 12 frames have passed. It asserts the top, then that this came within four frames. Under load the banner
  was placed in frame 0 (5 of 80), 1 (38) or 2 (37). A page that draws nothing for 10 s answers with what it shows
  and says "the page stopped drawing", so a stall is still red, and says so, instead of being timed out.
- Test: the same test, with `bannerView` taking `{ frames, top }` beside its number of frames. Mutant SB7 (no scroll
  listener) is killed by it on Chromium and iPhone Safari: "looked at in frame 12", 93.84. A mutant here must be
  judged with the bundles rebuilt (qa/build-bundles.mjs): planted in the member file alone, the page still ran the
  old bundle and SB7 passed. qa/mutate.mjs rebuilds them.
- Trade-offs: the test bounds frames, not the time a learner waits; a phone that draws slowly places the banner as
  slowly as it draws everything else. A starved run can take up to 10 s longer to go red.
- Shared paths: `bannerView` with a number (the rail test) is unchanged; the 15 banner tests pass on Chromium, WebKit
  and iPhone Safari. The app is unchanged.
- Source drift, simulated: if WebKit sent the scroll event at once rather than in a frame, the banner would be placed
  in the next frame, still within four. If frames were held to 30 a second (Low Power Mode), the test counts frames,
  not milliseconds. A scroll listener lost (SB7) stays red.
- Red team, five passes: a page that never draws again (red, "the page stopped drawing"); a slower path that places
  the banner later (the four-frame bound); a pass at frame 0 where nothing moved (the scroll is sized so an unmoved
  banner sits 20 px under the chrome, and its control asserts the page scrolled the whole way); a mutant planted
  without rebuilding the bundles (checked, as above); the rail test's use of the helper (unchanged, green).
- Aesthetic passes, four: the assertion says which frame it looked in and whether the page stopped drawing; the
  comment says why frames and points here; the helper's comment names both forms; the table above keeps old and new
  results apart.

### 21. Three more reds on a loaded runner: a speed budget, a fan's swell, a slow phone's vibrato (2026-12-17)

Reported by the merge-train thread from main's own Quality runs, red since a515c8f, so no deploy ran, and from
group 11's gate.

**The five-years speed test (tests/node/voice-path.test.mjs).** contracts on 03beeaf (run 49986626852, job
154080122937): "one evaluation of 1825 days took 60.9 ms" against 60 ms, the mean of 5 timed by the wall clock.

- Root cause, observed: the code is not slow; the mean was. Here one evaluation takes 6 to 9 ms alone, and single
  evaluations ran from 6 to 20 ms with four busy loops. The contracts job runs many test files at once, so a mean of
  5 carries whatever else held the CPU, and a collection.
- Fix: the fastest of 9 evaluations, against the same 60 ms. Other work only adds time, so the minimum is the code's
  own cost. Python's timeit says the same: higher values are "typically not caused by variability" in the code but
  "by other processes interfering", so the minimum is the number to read. The message lists all 9.
- Test: mutant VP81 copies and sorts each area's days again for every day added. It gives the same days, and its
  fastest of 9 is 105 ms here: killed. A cheaper quadratic, such as an `includes` scan of the days, costs under 60 ms
  at 1825 days and was never in this budget's reach, before or after.
- Trade-off: a slowdown that shows only under contention (one that allocates and pays in collections) reads at its
  best case. VP81 clears the budget by 1.75 times on this machine, so the mutant holds on a runner as fast as this one.

**The fan's rumble before the first word (tests/exercise-viz.spec.js, power pause, seed 3).** browser (1) on 2411e43
(run 49961676779, job 153998211479): "nothing said before the voice", segments "s1.30 p1.35 s2.15 p5.34 s6.49
p9.67 s10.80".

- Reproduced here with four busy loops: 3 of 36 (s1.26 p1.32, s1.24 p1.30, s1.30 p1.35); idle, none.
- Root cause, observed: the Vad logged frame by frame. In every run the 100 Hz rumble swells to −26.8 to −27.1 dB
  about 1.3 s in. Speech needs more than the floor plus 8 dB for 40 ms, and the floor is the 10th percentile of the
  quiet steps since the room was learned at 0.6 s. Which frames those steps fall on moves it from −34.0 to −35.5 dB.
  Idle, the floor read −34.4, so the swell stayed 0.4 dB short. In the failing runs it read −35.0 and −35.5, so two
  frames (61 and 46 ms) cleared it by up to 0.7 dB and opened "speech". The silence until the voice then closed as
  a 1.1 s pause, inside the drill's 0.8 to 3 s band, so the learner was credited "Pausa de 1,1 s ✓" before a word.
  The load does not make the swell; it moves a floor that sat 0.4 dB from the margin. The simulator shows the same
  without any load: seed 29 of the wobbling rumble at 60 frames a second opened 20 ms of "speech" at Start, then a
  2 s pause.
- Fix (js/voice-features.js): a first speech run shorter than 0.1 s, with nothing said before it, is taken back to
  nothing said, as a fan read as speech already is (`_roomFound`), and whoever drew it is told (`onTakeBack`). No
  syllable is that short. Silero VAD drops speech under 250 ms by default; 0.1 s keeps a quick "sí".
- Test: tests/vad-floor.spec.js, "a fan's swell or a click before the first word is not a word". Seed 29 at 60
  frames a second has no pause before the voice and one take-back. Seeds 1 to 8 at 30 and 20 frames a second have
  no pause before the voice. Controls: a 0.25 s "sí" over the rumble is kept, with its pause reported, at 60 and 20
  frames a second (it measures 0.15 s over the fan). So is a 0.12 s word in a quiet room. Mutants FW1 (the rule
  gone: "the swell at Start") and FW2 (the limit at 1 s: the "sí" over the rumble lost) are killed.
- Checked: vad-floor.spec.js 38 of 38. exercise-viz.spec.js 36 of 36 at CI's two workers (at four on four cores, 5
  power-pause timings missed, talk 0.03 to 0.5 s short and one pause 0.3 s late, and passed again at two). The seed-3 case with four busy loops:
  0 of 36, against 3 of 36 before. At these counts that alone is not significant (Fisher's p = 0.24); the simulator
  case is the deterministic proof.
- Trade-offs: a first word that measures under 0.1 s is not talk. Over a loud fan a 0.12 s word measures 0.10 s and
  is dropped with its pause. Only the first word is judged this way. A blip inside a later pause still splits it;
  that was not seen here, and taking it back would mean holding every pause's end until the next word proves itself.
- Shared paths: every drill on the Vad (power pause, kill fillers, guided, speech scenes) gets the take-back through
  `onTakeBack`, as for a fan; a drill without it just never sees the blip. The bundles are rebuilt.
- Source drift, simulated: a floor read another way (the 5th percentile, say) moves the swell's distance from the
  margin, and the rule does not depend on it. Frames slower than 50 ms (the engine's cap) make two loud frames
  measure 100 ms, which is kept: the rule's edge.

**The slow phone's vibrato (tests/class-scale.spec.js, s30 at 5 frames a second, ±30¢).** mutation (lessonsui-2),
its baseline, in group 11's third gate (run 50011051703, job 154160676336): every opening judged, 9 jumps of 41 to
55¢, and the pass not flagged as wavering. It passed on that gate's re-run and on the three gates before.

- Not reproduced: 12 of 12 with four busy loops (Wilson 95 % upper bound 24 %).
- In the unit model (tests/node/class-scale.test.mjs `framesAt`), regular frames at 4, 4.5 and 5 a second never
  judge the vibrato (0 of 20 passes each). At 3.5 a second 2 of 20 passes judge one or two openings; frames ±30 %
  irregular, 5 of 20 at 5 a second and 16 of 20 at 4. None reads 9 jumps, so the gate's reading is not explained.
  Irregular frames on a phone at 4 a second are an open question for the lesson (a steady voice was not read 9
  smooth either, 4 of 4).
- Not changed. Flake targets power-pause-fan-rumble-seed3 (the fix, 50 runs) and s30-vibrato-slow-phone (50 runs,
  with traces) are added; their runs go here.
- Runs on CI at 25f4ce4c (Flake repeat 50045188264, two workers each): power-pause-fan-rumble-seed3 50 of 50
  (job 154289212232, 5.8 min), s30-vibrato-slow-phone 50 of 50 (job 154289212110, 8.6 min). With no failure in
  50, the 95 % Wilson interval puts the failure rate between 0 and 7.1 % for each. For the fan that is the fix
  holding on CI's runner. For s30, which was not changed, it says the gate's red comes at most about 1 run in 14 when
  the runner has only this test (two workers). It does not say it is gone: that red came beside a full shard, so the
  target stays and the nights carry on.

### 22. The pitch check unverified on a slow runner (2026-12-17)

browser (3) of main's run on 7bc12bd (run 50021937523, job 154197352148) stopped tests/pitch-check.spec.js:164 on
its precondition: "9 % of the check in frames under 11 a second … unverified, not a pass", against 5 %. The same
precondition stopped it at 6 % in group 11's second gate (run 50000455291, job 154125339041).

- Root cause, observed: the runner, not the shard. Shard 3's test step took 1,119 and 1,143 s in those two runs, and
  914 to 1,036 s in the four other completed runs of the day: the two slowest are the two trips. Beside it ran
  pitch-range.spec.js (detectPitch on synthetic voices); here the check beside those tests read 0 % slow in 3 of 3.
  Alone with two workers: 0 to 1 % (docs/74 says the same). With two cores held busy: 0 to 5 % (one of those 12 runs
  failed on another line, its message not kept, and 6 more did not repeat it); with four, 1 to 9 % (5 of 18 over 5 %). The page draws about 34 frames a second even idle: a median frame of 16.7 ms, with about one
  in seven 33 to 50 ms late and no long task behind them. Its frame callbacks cost 0.7 ms (the test's own watcher
  included), so a busy machine stretches those late frames past 91 ms.
- The limit is right where it is: with six busy loops, runs at 2 to 6 % slow kept every note within 3 c (2.6 c the
  worst), and the run at 12 % missed two notes by 3.7 and 4.2 c.
- Fix: such a run is measured again rather than judged (`steadyCheck`), up to three runs, and the last is the one
  judged. A run on a busy machine says nothing about the app; one that met the precondition is judged as before.
  Three busy runs in a row still stop on it, red, with each run's share in the message. The two tests with a
  cents bound use it; "one record a run" is asserted.
- Test: two cases of the helper make a run busy by drawing frames 100 ms apart. Busy on run 1: two runs, the first
  over 5 %, the second steady and judged (note "ok"). Busy on runs 1 to 3 (the control): three runs, the last
  returned over 5 %, so the precondition stays red. PU21 (the first run judged: "runs: 1") and PU22 (no limit on
  runs: "runs: 1,1,1,0.02") turn them red. The 3 c and 14-frames tests pass with it.
- Rejected: raising the limit (the 12 % run above); `test.skip` on a busy machine (a blocked test is unverified,
  never passed); Playwright's retries (they would re-run a real miss too, and the config has none); a job of its own
  at one worker (CI's slowness came from the runner, which a job of its own shares).
- Trade-offs: a busy run costs about 25 s more, up to 50 s. A slowdown the app made itself, intermittent enough that
  one of three runs comes in steady, would be judged on the steady run; a steady slowdown still stops on all three
  (PU22's case), and the slowed-device tests cover slow frames on purpose.
- Shared paths: only the two tests with a cents bound; the 7-frames-a-second test still asserts its 90 % slow share
  on one run.
- Still open: with two cores held busy, the 3 c test with this change passed 10 of 12, and the 2 reds were steady
  runs that missed 3 c (a note at 96.9 c sung 100, one at 56.6 c sung 60). This is what docs/74's round 6 saw:
  uneven frames bunch a short note's readings at one phase of the singer's vibrato. Its vibrato fit made that rare,
  and here it is 2 of 12 again under load. The re-measure takes away the unverified reds, not these. Whether 3 c is
  the bound for a jittery device, or the fit can do better, is the pitch check's own question (docs/74, section 8).
- Seen again 2026-12-24: browser (2) of PR #154's run 51495181037 (job 159140291237) stopped the same test on "note 4:
  stored 103.3 c, sung 100 c". The PR changed one line of docs/53.
- Root cause, observed: the 3 c bound is the vibrato fit's, and the fit needs 6 readings in a pattern note's 260 ms
  central half, about 23 a second; the precondition counted only frames under 11 a second. Reproduced here with the
  page's frames jittered and four cores held busy: one note read 9 times in 494 ms (frames 37 to 101 ms), its central
  half 5 readings, so the fit was skipped and the plain mean kept 2.7 c of the singer's ±10 c vibrato (the same
  readings fitted at 5.5 Hz: 0.0 c). The run's share under 11 a second stayed under 5 %, so it was judged. The audio
  clock was ruled out first: the frames' wall times and the audio clock differed by 2.95 ms (SD), and the error was the
  same on either. CI's own readings are not logged; its 103.3 c has this signature, not a proof.
- Fix: such a note says so. `measureNote` reports how it found the centre, the note keeps `sparse`, and the record
  keeps it (flag 8). The 3 c test holds each note to the bound of how it was measured: 3 c fitted or tapered, the
  slow-device test's 5 c sparse. The busy re-measure is unchanged.
- First fix, dropped on its own CI run: a run with a sparse note measured again, as a busy run is. On browser (6) of
  run 51508105094 (job 159182672092) its own control failed: after a deliberately thin run, the two runs at the page's
  own rate (frames 30 ms on average, 2 % under 11 a second) read 3 and 4 of 4 pattern notes sparse.
  A loaded runner reads sparse in run after run, so the re-measure would have stopped the 3 c test unverified there.
  Headless Chromium draws fewer frames under load, and the app reads the pitch once a frame; the bound has to follow
  the readings, not ask for faster ones.
- Tests: the slow-device test (14 frames a second) now checks the flag end to end: its four pattern notes are
  `sparse` and its two single notes not. PU23 (the stored check drops flag 8) turns it red. A Node test pins the label
  at its edge (a central half of 5 is `sparse`, of 6 `fit`, at 6 phases; a long note `taper`, a flat one `mean`) and
  the record's round trip: PK42 and PK43 turn it red. PU21 and PU22 still turn the busy cases red.
- Rejected, measured on simulated pattern notes (docs/74, section 3): seven ways to do better with 4 or 5 readings.
  Those inside the central half did not help; those that borrow the rest of the note fixed the vibrato (p99 22 to 2-7 c
  at ±50 c) but took a scoop or a drift for one, up to 330 c off where the plain mean was 44 c. Raising every note's
  bound to 5 c would let a fitted note drift to 5 c unseen; Playwright's retries would re-run a real miss.
- Trade-offs: a sparse note in the 3 c test may be off by up to 5 c, the slow-device test's bound. The sweep's worst
  plain mean at ±10 c, on frames 35 to 100 ms apart, was 6.8 c (p99 4.6 c), so a runner that jittery could still stop
  it. A note on a learner's slow phone is measured as before; only the record
  now tells it apart. Records stored before Dec 24 have no flag 8.
- Follow-up, from the audit's review of the merge (#154): the 3 c test took its bound from the app's own flag, so a
  note the app wrongly called sparse got 5 c and nothing turned red. PK42, PK43 and PU23 covered a lost flag, none a
  false one: a fit asking for 20 readings would call every pattern note sparse at a normal rate. The test now counts the
  engine's readings itself (VTVoiceUse.frame, on its own clock, each sung note from its start to 80 ms after its end)
  and requires the flag to agree where the count can tell (7 or more in the central half fitted, 4 or fewer sparse).
  PU24 (that fit) turns it red on "note 2: 16 readings in the 525 ms it was sung, about 8 in its central half", and
  PK44 turns the Node tests red. Frames drawn while the audio clock stalled carry no reading, so drawn frames were not
  counted. With four cores held busy the test passed 8 of 8.
- Shared paths: the 3 c and 14-frames tests read the flag; `measureNote` gained a field and the note a flag, which no
  screen reads, and the stored check note grows by nothing (flag 8 sits in the same number). Simulated source drift:
  a change to FIT_MIN_READINGS moves the label with it (one constant), and PK34 still goes red.
- Still open: the central half is taken by count, so a burst of slow frames moves it off the note's middle in time;
  with a scoop that left notes up to 47 to 86 c off in the sweep (docs/74, section 3, known limit). Reading the pitch
  at a fixed hop in an AudioWorklet, not once a drawn frame, would end sparse notes at the source.

### 23. Phone-fit loops that outran one budget on a slow Mac (2026-12-17)

safari-layout (1) of group 12's gate (run 50023689995, job 154203339677, macos-15) stopped both Spanish runs of
tests/phone-fit.spec.js:474, "every pitch exercise" (iPhone mini and iPhone 11 Pro), at their 240 s test timeout: one
in `open`, one in `newContext`. Neither was stuck, and the other 82 tests of the shard passed.

- Root cause, observed: one budget for a serial loop of pages, on a slower runner. The test opens a fresh page for
  each of the 17 pitch exercises. On main's run of 7bc12bd, shard 1 (job 154252118480) ran the two side by side in
  175 and 180 s: about 10 s an exercise. On the red runner the server had logged 35 of the two tests' 36 page loads
  when both ran out: about 14 s an exercise, 40 % slower. docs/75 saw the same test end at 239.5 s of 240 s in #104's
  run, when a slower Start was the cause.
- The same loop on main's shard 2 (job 154252140231) is closer still. The English run took about 232 s, from its
  start to the next test's, and the class lesson test beside it, six lessons in one loop, about 223 s of its 240 s.
  In that window the server logged no page for 24 s, and later for 25 s, so one exercise took that long at least
  once. The stored p90s (qa/flake/timing, 2026-12-15, three runs) were 137 to 174 s for the pitch loops and 151 s
  for the lessons.
- Fix, pitch loop: each exercise runs as a step of its own with 60 s, 2.4 times the slowest exercise seen (25 s),
  and the test has 60 s plus 30 s for each pitch exercise in the catalogue, twice the slowest average (14 s). The
  budget grows when exercises are added, and a runner slow throughout still stops inside the job's 28 min, with the
  test's own message. A hang is reported under the step's name, the exercise's id. Before, a timeout named no
  exercise.
- Fix, class lessons: one test a lesson, each with 120 s. The list is fixed, so the framework's own way applies:
  each lesson has its own budget, its own title in the flake report, and its own place in the shards. All six are
  now judged even when the first fails.
- Tests, simulated here on WebKit (Spanish, iPhone mini) by a copy of the spec with a wait after `open`:
  - Every exercise 13 s slower, more than either runner: the old version ran out at 240 s on both tests; the new
    one passed in 4.2 min. That run had 30 s a step; the test's 570 s is the same now.
  - One exercise (s9-pitch-match) held 90 s: the final version stopped on "Step timeout of 60000ms exceeded" in
    step s9-pitch-match. Held 60 s, a 45 s step stopped the same way. Held 40 s with the rest 13 s slower, a 30 s
    step stopped the same way at 134 s, and the old version ran out at 240 s and named no exercise.
  - What the loop is for still turns it red. With a row added to the top rail in every take
    (`railGainsARowAtEmpezar`), it passes with the relief and fails without it (PH1's change, bundles rebuilt):
    "s27-lip-trill-solfege: Detener 588..636 on a 629 px page". PH1 alone leaves this test green here, as before the
    change, because on this machine's fonts no pitch exercise's rail gains a row by itself.
  - PH22 (the strip never gives way) turns all six lesson tests red on Chromium, each naming its lesson, and they pass
    without it. Before, the loop stopped at the first.
  - The final version: the three pitch runs and the six lessons pass on webkit-layout (28.6 to 32.3 s a pitch run
    and 3.2 to 4.1 s a lesson here), and the six lessons on Chromium.
- Rejected: a bigger fixed budget (it runs out again as the catalogue grows, and still names nothing); one test per
  pitch exercise (that list comes from the page's profiles, so it is not known when tests are declared, and a copy
  of that logic at collection could drift from it); retries (the config has none, and they would re-run a real loss
  too); a shard of its own (the slowness was the runner's, which that shard would share).
- Trade-offs: a runner slower in every exercise now passes where it ran out. That also removes an alarm this test
  gave by accident: it is how round 1's 30 % slower Start was found (docs/75). The perf-budget gate (ready in 3.5 s on
  slow 4G, median of five) covers the first load, not Start, so Start has no budget of its own now. That belongs in
  the perf gate, timed as a median, not in a layout test's timeout. A real hang takes up to 60 s to report. The six
  lesson tests are new titles: the shards weigh them at the median, 4 s each, until shard-timing.yml measures them,
  against the 151 s p90 of the loop they replace, so one shard can run about 2.5 min longer until then.
- Shared paths: phone-fit only. `freshPage`, `ready`, `open`, `facts`, `settle` and `wheelToCue` are unchanged.
  The landscape loops keep their 300 s (p90 112 and 116 s, the most headroom of the long tests). PH22, PH23 and
  PH25 grep "class lesson's strip that grows", which every lesson's title keeps.
- Simulated drift: with 25 pitch exercises the old budget would run out on main's own runner (25 × 10 s = 250 s);
  this one gives 60 + 25 × 30 = 810 s, with 60 s for any one.

### 24. The voice finder's high note split by a fan (2026-12-17)

browser (3) of main's run on 54ebe66 (run 50060834364, job 154330902403) failed tests/voice-finder.spec.js:1076,
"over a loud fan a step says so…", in its precondition: status "insufficient", band {low 45.0, high null}. The
take's high note was never measured, so the result had no band to ask the teacher question under. The other 507
tests of the shard passed, and its neighbours at the time were light (voice-path, manifest, weekly goal).

- Root cause, observed: the test's fan sat at the edge of what a held note survives. The high step sings a slide
  and then a held note of 1.5 s. The finder counts a note held for 1 s or more within 1.5 semitones in one phrase
  (`heldNotes`), and a frame read as unvoiced between two voiced frames more than 0.12 s apart ends the phrase
  (`MAX_GAP`). Frames come about 45 ms apart here, idle or loaded, so two unvoiced frames in a row, or one next to a
  late frame, split the note. With the fan 5 dB under the voice, 1 to 9 of the note's 23 to 43 frames read as
  unvoiced (conf under 0.6). Over 28 runs here, idle and under four busy loops, the longest piece left was 1.11 to
  1.78 s: never under the 1 s, but as close as 0.11 s, and a split in the middle of the note leaves two pieces
  under it. CI drew that once.
- Measured by fan level, under four busy loops (a probe of the same test that kept the high step's frames):
  5 dB: the step read 7.8 to 8.5 dB, the shortest note 1.11 s (16 runs). 8 dB: 10.3 to 11.5 dB, the shortest 1.39 s
  (40 runs). 10 dB: 12.1 to 13.4 dB (mean 12.9, sd 0.24), the shortest 1.50 s and the next 1.88 s, at most 2
  unvoiced frames (40 runs, all whole).
- Fix: the test's fan plays 10 dB under the voice. That is docs/66 §20's 10 dB row, where the room check warned on
  every take and pink noise changed no answer: the condition this test means, a room loud enough to warn on and a
  take still measured. At 5 dB the same replay made 5 answers "unclear" and changed 8 in pink noise, so a 5 dB take
  that must always measure asked more of the finder than the finder claims.
- Test: VF70 to VF75 (the teacher asked, Next first, no word of the room, focus on Next, no level kept, no caution
  in the result) all turn it red at 10 dB. The quiet low step is still the control. The teacher-question tests pass
  26 of 26 (13 tests twice). Flake target voice-finder-loud-fan (50 runs, two workers) is added: 50 of 50 on CI at
  4286ddb (Flake repeat 50090401749, job 154434857198, 5.6 min), a failure rate between 0 and 7.1 % (Wilson, 95 %).
- The harder cases, pinned rather than dropped (asked in review). The take is one helper now (`takeOverFan`), and
  every step is checked as before at each level:
  - 5 dB, where the note may split: whichever result comes, it is warned, the teacher is never asked, and a type
    named is the singer's (a split shortens the note, it does not move it). Too short to estimate: the room's own
    line, no estimate promised, nothing kept. Measured: the caution, kept with it. Here it came out "labelled"
    (baritone, tenor) in 8 of 8, so the too-short branch is not met by this test in practice.
  - 0 dB, a fan as loud as the voice: always too short to estimate (22 of 22 here, 8 of them under four busy loops),
    the high note unmeasured, the room named, no type, nothing kept. This is VF76's case live, where before only a
    stored result reached it.
  - VF70 to VF75 turn both the 10 and the 5 dB tests red. VF76 turns both the stored and the 0 dB test red. The
    three pass 12 of 12 idle; under four busy loops the 10 and 5 dB pass 16 of 16.
- Rejected: changing the finder's phrase rule so one or two unvoiced frames don't end a held note. That may be right
  for a phone drawing frames slowly in a noisy room, but it moves results that docs/66's replay pinned (4,191 takes
  through a phone chain), so it needs that replay run again, not a test fix. A longer held note for this test only
  (the singer model is shared with every finder test). Holding the fan at 8 dB (both margins about even: 4 dB under
  the 15 dB line, 0.39 s over the 1 s minimum). The 10 dB point has the smaller margin on the measure that does not
  split (the room level, 9 sd) and the larger one on the measure that does (the note).
- Trade-offs: the browser test no longer shows a 5 dB fan measuring. docs/66's replay table still reports 5 dB, and
  the node tests check its mixing and scoring. The step's 12 to 13.4 dB is 1.6 dB under the line at worst. A change
  that raised the room estimate by 2 dB would turn this test red. By the same numbers VTY99 (the line at 12 dB)
  would too, though it was not run here: the node tests judge it.
- Still open, for the finder, not the nightly (docs/66's questions):
  - On a device drawing frames 0.12 s or more apart, one unvoiced frame ends a phrase. Voicing hangover, bridging
    one or two unvoiced frames inside a note as pYIN's voicing smoothing does, would answer it, but it would move
    the replay's results.
  - With the fan 5 dB louder than the voice, the high step says "No oímos una nota sostenida un segundo. Repite y
    sostenla sin forzar." It does not name the room: with under 10 voiced frames the room is not measured (null,
    "unknown, never quiet"), and the advice reads as the singer's fault. Seen in 6 of 6 runs here at −5 dB.
- Shared paths: the teacher-question block only. `__room` and the singers are unchanged, and no other test plays a
  fan. The two new tests add about 30 s to the Chromium shard that runs them.
- Simulated drift: if frames came twice as far apart (a slower runner), at 10 dB the 0 to 2 unvoiced frames would
  split the note only where they sit together in its middle. At 5 dB, with up to 9, that is the failure CI saw.

### 25. A Next lost to the step's own words, and a glide shorter than the runner's pause (2026-12-17)

Group 13's gate (PR 143 at 96e353f, run 50096653962) had two reds, one in each of two jobs. The other tests in
both jobs passed.

**A. browser (3), job 154457011616: tests/class-chord-hold.spec.js "English on a 360 px phone…"**

The test presses Next three times in a row and expects step 4 within 3 s. The step stayed at 3.

- Root cause, observed in the trace (artifact 17137723120): Playwright pressed while the step's words were
  still being written.
  - The screencast has a frame every ~16 ms, and every action returned quickly. The page was drawing at 60 fps,
    so this was not a starved page.
  - The three clicks went to y 315.6, 296.6 and 256.2. Clicks 1 and 2 moved the lesson to steps 2 and 3. Click 3
    changed nothing. The page sat at scrollTop 58 throughout.
  - In step 3 the cue line was empty, and it filled ("Now on your own…") just after click 3's press. That moved
    the buttons 40 px down.
  - Mechanism. A step change empties the cue (class-kit.js `goStage` calls `setStage(mode, stage, "")`). The mode
    writes the cue on its next paint, which chord-hold throttles to 100 ms. Playwright checks what is under the
    pointer only at the press: `setupHitTargetInterceptor` judges the first event and keeps that verdict. So the
    release and the click fell on the cue line, the panel's handler found no Next, and the press was lost.
  - 30 runs here under four busy loops did not reproduce it. The gap is about 100 ms per step change, and
    Playwright's own checks spend part of it.
- An app defect as well as a test one (raised in review). Measured on Chromium with a script tap: Next's place
  in the page, every 10 ms for 3 s, after each tap on Next, in all six lessons. Sizes 360x740, 320x568 and
  1280x800, Spanish and English: 72 step changes.
  - Every one moved Next: up 20 to 41 px with the tap (the empty cue), then back down 10 to 110 ms later (the
    words).
  - The lessons' phases rewrite the cue during a step, and moved Next again by about 19 to 35 px at 0.2 to 2.4 s.
  - A learner who taps Next twice, or taps as a phase changes, meets the same shift Playwright did. A finger's
    tap is resolved where it lifts.
- Fix (app): the Replay / Next row now comes right after the step pills, before the who-line, the cue and the
  read-aloud line (js/modes/class-kit.js `stagesHtml`). The lines whose words change sit under the buttons.
  - On a screen on its side the buttons already share the first row with the steps, so that layout does not
    change.
  - Visual order and DOM order still agree. Focus order is unchanged: the moved lines hold no controls.
  - The row's bottom margin is 0.25rem (was 0.1rem), so the words below it don't crowd it.
  - Measured again: 69 of the 72 step changes leave Next still. The other 3 are at 320x568 (see "still open").
- Fix (tests): `nextStep(panel)` in tests/helpers/e2e.js presses Next the way a learner does.
  - It presses once the step on screen has its words, then waits until a different step is current and has its
    words. It polls on Node's clock every 50 ms, never on the page's frames.
  - It does not wait for Next to stop moving. It records Next's place in the page at pointerdown and at
    pointerup, and fails ("Next moved under the press in step N…") on any shift between them or on a release off
    Next. One press, never retried.
  - A move before the press is not judged: Playwright aims at Next where it is when it presses. The first full run
    judged that too, and 8 of 364 tests failed on it. Next moved −21 to +53 px between the helper's read and the
    press, never under the press, in landscape at 740x360 and 568x320 and at 360x740 with the page scrolled 470 px
    down. That belongs to the open item below.
  - All 90 bare Playwright clicks on Next in 9 specs now use it. A third rule in qa/lint-playwright-waits.mjs
    (`npm run lint`) rejects a bare `.click()` on `[data-cls-next]`, whether called directly or through a const
    bound to it, unless it carries `// next-click-ok: <reason>`.
- Tests:
  - class-lessons.spec.js "Next stays where a finger left it while a step's words arrive": 6 lessons at 360x740
    (English) and 1280x800 (Spanish). tests/helpers/held-words.js holds each step's words until the next press on
    Next, so they always land between press and release. Each test presses twice as the words land and requires
    Next to move 0 px, the release on Next and the lesson moved on.
    - Today's order (buttons under the cue): 12 of 12 red.
    - The fix: 12 of 12 green.
    - Mutant LK74 (buttons back under the cue, set lessonsui-kit-tail): killed, 12 failed.
  - class-chord-hold.spec.js "nextStep presses once the step's words are written…" pins the helper (words held
    1.5 s). Three shifts make it throw:
    - Next pushed 10 px between press and release (the press still lands).
    - Pushed 40 px (the release falls off Next).
    - Covered at the press (it does not move, but the release lands on the cover).
    - It also returns only once the opened step has words, and presses only once they are there.
    - Planted defects, each red: no shift check, no release check, no wait before the press, and a return before
      the words.
  - qa/lint-gate.test.mjs, for the lint rule:
    - It flags the three shapes the specs used, and a template-literal selector.
    - It passes the helper, other controls (one bound to a name like `next` included), assertions, and a press
      with a stated reason. An empty reason is still flagged.
    - Planted rule defects, each red: bindings ignored, an empty reason accepted, template selectors not read.
  - Runs on Chromium:
    - Before the app change, the 9 class specs passed 153 of 153, after one fix in the vowel-bridge call site
      (`nextStep(page)`; the helper now throws a TypeError naming the panel it needs).
    - After it, the 16 specs that touch the lesson panel or the click helper ran 364 tests and 356 passed. The 8
      reds were the first version of the shift check (above). With the press-only check those pass, 15 of 15
      with their twins.
    - phone-fit, stage-design, ui-tour, the red-team specs and class2-journey passed unchanged.
- Rejected:
  - Interval polling for the stage, as first suggested in review. The page was not starved, and a wait that ends
    at the stage change still sends the next press into the gap.
  - A helper that waits for Next to hold still. It makes every test pass and hides the shift a learner meets; this
    round's first draft did that, and review rejected it.
  - Reserving the cue line's height (min-height). Cues run 1 to 3 lines at 320 to 360 px. Two reserved lines would
    leave a three-line cue moving Next, and would add an empty line over the lanes on desktop.
  - Writing the cue in the same task as the step change, in each of the six modes. It removes the gap after a tap
    but not the phases' rewrites during a step.
  - A click retry, script clicks, `force`.
- Trade-offs:
  - Upright and on desktop, the buttons now come before the step's who-line and cue. A sighted learner sees the
    action above the instruction. A screen reader reads the buttons first, and the cue is still announced on
    change (aria-live polite).
  - Each press waits for the step's words: one paint, about 100 ms (an engine frame of 200 to 330 ms in the
    slowed tests).
- Still open, for the app: at 320x568 the strip moves Next in 3 of the 24 step changes measured (rAF sampling,
  clean runs).
  - Twang (step 2) and harmony line (step 3), in Spanish: −51 px as the words land, with the strip's own height
    change. Relief stays "strip" and its cap (173 px) is unchanged.
  - Melody memory, in English, step 2: −35 then +35 px at about 1.8 and 2.4 s, with no change to the strip.
    Something above it moves on the lesson's timeline.
  - A pin of these (each move one of the day's, in any order) passed 24 of 24 idle and failed 12 of 12 on the old
    order. Under four busy loops, though, melody memory moved four times in 1 of 36 runs, so it is recorded here
    and not pinned. The new test leaves 320x568 out for this reason.
  - Before a press, the strip also moved Next −21 to +53 px in 8 test runs (see the helper above): at 740x360 and
    568x320 on its side, and at 360x740 with the page scrolled 470 px down. No press was lost to it; a finger
    on its way to Next would meet it.
  - The next step for the app: settle the strip's relief and height before a step's words are drawn, or leave
    them alone while a step runs. Then a test can pin "Next does not move after a tap" at every size.
- Shared paths:
  - js/modes/class-kit.js `stagesHtml` (all six lessons), the bundles and their stamps.
  - tests/helpers/e2e.js gains `drawnStep`, `untilDrawn` and `nextStep`. `holdsStill` and `clickAtRest` are
    unchanged.
  - The lint scans the same files as before. Nine class specs changed, and every changed line is a Next press.
    Where a `next` binding was left unused, it became `hud` (the lesson's `#mode-hud`) or `panel` (the mode's own
    hud).
- Simulated drift:
  - A new spec with a bare Next click fails `npm run lint`.
  - A layout that puts a changing line above the buttons again turns the new 12 tests red (LK74).
  - A mode that one day leaves a step's cue empty makes `nextStep` fail with "Next pressed in step N opened no
    drawn step" instead of passing silently. Today all six modes write a cue at every step.

**B. safari-layout (1), job 154457011676: tests/click-at-rest.spec.js:197, "a glide that goes on after the page
read still is stopped…"**

It failed with out.rest 400: "the glide to 400 was stopped".

- Root cause, observed by reproducing it: the test assumed a glide still under way on a runner whose timing it does
  not control.
  - The test starts the glide inside `holdsStill`'s fourth read of the button. It expects the glide to still be
    running two protocol calls later, when `clickAtRest` stops it.
  - WebKit glides 1 ms a pixel, at most 200 ms (section 12). The busy macOS runner took longer than that to reach
    the stop, so the glide had already ended at 400.
  - Reproduced here: a 400 ms pause inserted between `holdsStill` and the stop gives the same "Received: 400" on
    both webkit-layout and Chromium. Without the pause, the old test passes.
- Fix: the page carries the glide for 3 s in instant steps, as the control's `carryGlides` already does (section
  12). A scroll of the window asked for while the glide is under way ends it, as CSSOM View says a new scroll
  aborts a smooth one in flight. The button stays on screen throughout, so the helper's `scrollIntoView` moves
  nothing and does not end the glide by the way. The test asserts four things:
  - a window scroll ended the glide;
  - it did so before the press;
  - nothing moved the page from the press on;
  - the page rests where the glide was stopped, under 400.
- Tests:
  - The new version passes with and without the 400 ms pause, on webkit-layout and on Chromium.
  - With the helper's stop removed, or its whole first evaluate removed, it turns red on both engines, with and
    without the pause: 8 of 8.
  - The whole spec passes 16 of 16 on the two projects.
- Rejected:
  - A farther glide. WebKit still caps it at 200 ms, and a target past 500 px takes the button off screen. The
    helper's `scrollIntoView` would then end the glide by the way, and a helper without its stop would pass.
  - Asserting only when the glide happened to be caught in flight. That passes, unverified, on exactly the runners
    that miss it.
  - A retry.
- Trade-off: this test no longer runs the engine's own glide. That engines abort a glide on a new scroll is taken
  from CSSOM View, and it is what the helper's own comment relies on. The premise tests (sections 2, 3 and 12)
  still use the engine's glide.
- Shared paths: this one test only. `clickAtRest` and `holdsStill` are unchanged.
- Simulated drift: a runner that pauses up to about 3 s between the helper's last read and its stop still finds the
  glide under way.

### 26. Start pressed in the page's glide after Stop (2026-12-17)

Group 14's gate (PR 145 at 0b96b46, run 50124429498) had one red, in safari-audio (job 154554889174):
tests/safari-mobile-recovery.spec.js:643, "a piano option changed, then a Start replaced while its recovery waited,
says nothing on the next take". It failed with "the replacing Start did not go live", with the take neither live
nor starting, Start shown, practiceGen 3. This is the failure docs/54 left open on Dec 11 (PR #99's webkit run).

- Root cause, observed: the replacing Start never ran. Its press was released off the button.
  - Reproduced here on Linux WebKit: 1 of 6 runs at 3 workers with the spec as it was, and 3 of 60 and 2 of 40 at
    4 to 5 workers with a copy that logs the page's events, scrolls and calls.
  - In every failure no `click` reached Start. The Stop counted practiceGen to 3, and nothing counted it to 4. There
    was no console error, no exception and no call into the piano. The Dec 11 hypothesis (a resume left pending)
    is ruled out: no resume was waiting, and the context was running.
  - Stop glides the page to the rating card. The page asks for one scroll, `window.scrollBy({ top: 550, behavior:
    "smooth" })`, and Start, in the sticky stage, goes from y 607 to 181.
  - The CI trace shows Playwright's first try finding Start "not stable" (that glide). Its retry scrolls the control
    with `scrollIntoView({ block: "end", inline: "end" })` (playwright-core `_retryPointerAction`). The page's
    `html { scroll-behavior: smooth }` turns that into a glide too. Playwright logs "done scrolling" at once and
    presses where Start was.
  - Measured: that call from 550 leaves the page at 550 right after it, and at 56 800 ms later, with Start at 594.
    Every failing run ended at that place (56, Start at 595), with no scroll asked for by the page.
  - In the failures the press went down on Start at 545 to 549 and came up 10 to 20 ms later at 501 to 521, on
    `.hud-corner` or the pitch canvas. The click went to an ancestor (`#highway-stage`, `#view-exercise`).
    Playwright judges only the first event, so it reported the click done. In the runs that passed, the release
    came 1 to 2 ms after the press, before the glide had moved.
  - A second form, seen with a slower press: the page's own glide was still under way while Start, held by its
    sticky stage, read still. It was pressed at 63 and released at 182.
- The same class as sections 2 and 3 (night 47357818592's goal picker, the banner test's Start): Playwright's
  scroll and the page's glide, not a lost tap. What is new is where it happens: the press right after Stop, which always meets the
  glide to the rating card.
- Measured on the app with a press as long as a finger's (80 ms between press and release) right after Stop:
  Playwright's own click missed Start in 6 of 8 runs on WebKit and 5 of 8 on Chromium. `clickAtRest` started the
  take in 8 of 8 on each.
- Fix (tests):
  - The 13 presses that come right after a press on Stop now use `clickAtRest`: Start in safari-mobile-recovery
    and noise-bleed, the rating buttons in csp, finish-rating (6), production-contracts (2) and score-integrity, and
    "Completar" in validation.
  - A fourth lint rule, `findPressesAfterStop` (qa/lint-playwright-waits.mjs). It fails `npm run lint` on a bare
    `.click()` or `page.click()` in the statement right after one that presses Stop. Stop counts as pressed through
    a locator, a name bound to one, `page.click`, `querySelector` or `getElementById` in a page function, or
    `clickAtRest`. The way out is `// after-stop-ok: <reason>`. One such reason stands: safari-mobile-recovery's
    room-check case sets its Stop to fire later, inside the take its Start opens.
  - A flake target, `start-after-stop-webkit`: 50 runs on webkit at 2 workers, the job's own settings.
- Tests:
  - The fixed test passed 120 of 120 at 5 workers on WebKit (two runs of 60). Before, 3 of 60 failed at the same
    settings. 0 of 120 bounds the rate below 3.1 % (Wilson 95 %).
  - The six changed Chromium specs: 108 of 108. safari-mobile-recovery: 156 of 156 on webkit, mobile-safari,
    chromium and mobile-chrome. Firefox is not installed here, so it is unverified locally; CI's firefox job runs it.
  - The rule's own test in qa/lint-gate.test.mjs: eight wrong shapes red, six right shapes and a reasoned exception
    green, an empty reason red. A second new test runs the gate from the command line on one finding of each of its
    four rules and expects each to fail it, naming the rule.
  - Nine defects planted in the rule, all caught: no bare press seen, bindings ignored, `clickAtRest` on Stop
    ignored, `page.click` on Stop ignored, the reason ignored, any earlier Stop counted instead of the one right
    before, a Stop inside a page function missed, the Next rule unwired, this rule unwired.
  - `npm run lint` passes (417 files).
- Rejected:
  - Fixing only the line that failed. The same glide meets the 12 other presses after Stop, and this is the third
    round of "where it flaked" for the same cause (sections 2 and 3, 14 and this one).
  - `clickAtRest` for every click (114 bare Start presses alone): about 100 ms each, and the reasons under
    "Trade-offs recorded" stand.
  - `html { scroll-behavior: auto }` for every spec, `force: true`, a fixed wait, a retry: the reasons under
    "Rejected routes" stand.
  - A slow-press test of the real app in the suite. Its control, Playwright's own click, misses in 5 or 6 runs of
    8, not in every run, so its mutant could not be killed every time. tests/click-at-rest.spec.js already pins the
    helper on a page built to fail every run.
  - Teaching the rule which page functions run later (timers, listeners). That would be a static guess, and a
    reasoned comment is visible in review.
- Trade-offs:
  - About 100 ms for each changed press, 13 presses: about 1.3 s across the suites.
  - The rule reads only the next statement. It does not flag a press after a statement that does not wait out the
    glide (an `evaluate`), or a press after a helper that presses Stop inside it. The helper guards those, not the
    lint.
  - In the specs that hold the page's clock, the glide may not start until the clock runs. `clickAtRest` costs the
    same there, and keeps those presses right if the clock or the scroll changes.
- Still open, an interaction question for the app (the same family as section 25's Next), raised in review:
  - Stop moves Start some 420 px up over about 400 ms as the page glides to the rating card. A learner who taps
    Start again at once meets that move, and the tap is lost the way Playwright's press was (the second form above).
  - Not changed in this round: a lost tap here is harmless, and rating the take is the expected next step.
  - Candidates. A jump instead of the glide: the page already jumps for learners who ask for reduced motion
    (`scrollBehavior()` in js/app.js, and styles.css drops the CSS glide for them), so the question is whether
    everyone should get it, at the cost of the glide's sense of where the card is. Or keep Start out of the region
    that glides.
- Shared paths: tests/helpers/e2e.js is unchanged. Seven specs change, and each changed line is a press after Stop.
  The lint scans the same files.
- Simulated drift:
  - A new spec that presses anything bare right after Stop fails `npm run lint`.
  - If Playwright one day waits for its own scroll to end, or presses and releases in one frame, these presses are
    safe without the helper, which then only costs time.

### 27. A mutant that the test's take did not always reach (2026-12-17)

Main's run for group 14 (bb52969d, run 50136730561) went red on mutation (lessonsui-3), job 154598173285: HLB15
survived ("the swing rule is gone: at 5 frames a second a singer 50 cents sharp with a ±30-cent vibrato is counted in
tune…"). The other 18 mutants were killed, and the baseline was green. PR 145's gate had killed HLB15 in the same set.

- Root cause, measured: the test's take did not always exercise the rule it guards.
  - The test (tests/class-harmony-line.spec.js, "…is never counted in tune…") plays a singer 50 cents sharp with a
    ±30-cent vibrato, set 0.4 Hz faster than the frames come (5 a second). The frames read it as a slow drift in
    and out of the ±40-cent band. The rule (`swings()` and `withheld()` in js/modes/harmony-line.js) withholds a
    take in which the frames read a note in tune while the voice crosses the band's edge.
  - Without the rule, the take is judged, and the notes the frames read in tune are counted: the test's red. That
    needs at least one note read in tune. A take with none is judged alike with the rule and without it: the singer
    is sharp throughout and hears the arrow. Then the mutant passes.
  - At 0.4 Hz the drift rests in the band about 1 s of each 2.5 s (|50 + 30 sin| <= 40 for 39 % of a cycle). That
    is about one note's window, and the frames' timing decides whether a whole window falls inside it. With the
    mutant planted, 9 of 80 takes read no note in tune.
- Not the Next change (8724f866), which the review suspected. With the mutant planted, it survived 4 of 20 at 2
  workers and 1 of 20 at 4 before the change (646ed626), and 4 of 20 and 0 of 20 after it (bb52969d). Step 3 may
  now start at another point of the drift, but that point was never fixed.
- Fix (test only):
  - The drift is 0.25 Hz. It rests in the band about 1.6 s of 4 s. That is longer than a note's 0.8 s plus its
    0.65 s window (1.45 s), so a whole window falls inside it. Step 3's 6.4 s of notes hold a whole cycle and a rest
    (5.6 s), so this happens on every take.
  - The test now requires that its take tests the rule (the frames read at least one note in tune). It asserts the
    take is not judged ("unheard", "sparse") and that Stop writes nothing. Before, it accepted "not judged, or judged
    off".
  - qa/flake/timing/chromium.json renames the test's key to its new title, keeping its p90.
- Tests, Chromium, at 2 and 4 workers:
  - Right code: 100 of 100 takes not judged, each with 1 to 4 notes read in tune (80 in a logging copy, 20 of the
    test itself).
  - HLB15 planted: killed 100 of 100 (80 and 20 the same way). Before, it survived 9 of 80.
  - The lessonsui-3 set as CI runs it (`node qa/mutate.mjs lessonsui-3`): baseline green, 19 of 19 killed.
- Rejected:
  - Taking more takes until one reads a note in tune. It brings the lesson's flow (the next phrase and its steps)
    into the test, and each take that reads none still tests nothing.
  - A voice whose pitch is set each frame. That is deterministic, but it models the frames, not a singer: the rule
    exists for a real vibrato read by slow frames.
  - Keeping the old precondition alone (two frames in the band, two out). The two frames in the band can fall in
    two notes, and then no note reads in tune.
- Trade-offs:
  - A slower drift crosses the band's edge fewer times in a take. This test now checks the clause that withholds a
    take with a note in tune and two fifths of its pitches out of the band (`swingOut`). The crossing count is
    covered in Node (HL38 to HL42, HL49).
  - The drift's rate is set from the frames measured just before step 3. A runner that slows by a fifth during
    the take changes it. If the frames then read no note in tune, the precondition fails and says so (unverified,
    red); it does not pass.
- Shared paths: one test, its title, and its timing key. The app is unchanged.
- Simulated drift: a change that leaves this take with no note read in tune (a narrower band, a gentler vibrato)
  fails "the take tests the rule" instead of letting the rule's removal pass.

### 28. A 20 px reply glide that fits inside one frame (2026-12-17)

Main after group 15 (run 50154519199) went red in safari-layout (1), job 154660740798:
tests/click-at-rest.spec.js:180, "clickAtRest leaves the page's own reply to the press smooth". It failed with "the
page glided from 20 to 0: [0]": no scroll event between 20 and 0. This is the same family as section 25 B (line 197).
Its re-run (attempt 2, job 154702066161, a second macos-15-arm64 runner) failed the same test the same way, with
the other 87 tests of the shard green: the failure is not one runner's.

- Root cause, reproduced: the test told a glide from a jump by the scroll events between them, and this glide is
  too short to be sure of seeing one.
  - The press finds the page at 20, and the page's reply, `scrollTo({ top: 0 })` with the stylesheet's smooth
    scrolling, glides 20 px. WebKit glides 1 ms a pixel (section 12), so the whole glide lasts about 20 ms: one
    frame at 60 a second, and less than one on a slow runner.
  - Measured on Linux WebKit: idle, 12 of 12 runs saw exactly two scroll positions (one on the way, then 0), with no
    margin. Under six busy loops, 2 of 12 saw only 0, the failure on CI.
  - Chromium glides on its compositor and saw positions on the way even at CPU x20 (8 of 8 at x1, x6 and x20).
- Fix (test only): it reads the reply in the call that asks for it. A smooth scroll is done over time (CSSOM View),
  so when the call returns the page is still where the press found it (20). An instant one is already at 0. The
  test also reads the behaviour in force at that moment ("smooth"), and that the page comes to rest at 0.
- Tests:
  - The new check: 10 of 10 on chromium and webkit-layout. With six busy loops on WebKit, 12 of 12, where the old
    check failed 2 of 12.
  - CL3 (smooth scrolling given back only after the click): the test is red 8 of 8 on both engines (the reply at 0
    in the call). All of CL1 to CL9 are killed. The whole spec: 16 of 16 on the two projects.
- Rejected:
  - A longer glide (a reply from further down), the route the review offered. On WebKit it is still capped at
    200 ms and still counted in frames, so a slow enough runner still sees only its end.
  - A page-carried glide, as section 25 B uses. This test is about the engine's own smooth scrolling coming back,
    which a carried glide would replace.
- Trade-off: the test relies on the CSSOM View rule that a smooth scroll does not move the page within the call.
  Both engines follow it here, and it is what tells smooth from instant by definition. It no longer watches the
  glide's frames.
- Shared paths: this one test. `clickAtRest` is unchanged.
- Simulated drift: a runner of any speed reads the same two numbers in the call. An engine that one day moves the
  page within a smooth scroll's call would turn this test red, saying "in the call", not pass.

### 29. The admin page's own reads, logged after the test's mark (2026-12-17)

Group 16's gate (run 50170428948, PR #147 at 4e51a2b4) went red in mutation (syncing), job 154716863496, on the
baseline before any mutant: tests/admin-follow.spec.js:191 (UX-2), "nothing is asked again as Bruno", expected
`GET /v1/auth/methods?sentinel=1`, received `GET /v1/admin/grants?limit=25&state=active`. The PR touches neither
the spec nor js/admin.js.

- Root cause, read from the job's trace (artifact mutation-failures-syncing), not guessed:
  - The test waits until the admin page has followed Bruno, marks where "after" begins, releases Ana's held
    clean-up (401) and sends a request of its own. The first admin request logged after the mark must be that one.
  - Its wait before the mark read the route's log: "no request logged and still unanswered". A request the page has
    sent but the route has not seen yet is not in the log, so the wait passed over it.
  - In the trace, Bruno's boot drew his gate and sent its reads at once (health twice, reports, grants, layouts,
    complaints, all started between 1379 and 1386 ms). Health and reports reached the route by 1424 ms; grants,
    layouts and complaints only at about 1601 ms, after the mark (about 1462 ms) and the 401 (1472 ms), and before
    the test's own request (1706 ms). The page was not drawn again (the gates list stayed empty) and nothing on the
    401 path reads the holders: the reads were the follow's own, late.
  - Locally they reached the route 36 to 250 ms before the mark (60 runs, idle and under six busy loops): one more
    slow step on the runner was enough.
- Fix (test only; js/admin.js is unchanged):
  - The page keeps its own list of the requests it has sent to the worker and not had answered (`window.__asking`,
    an init script around `fetch`). A request is on it from the moment the page sends it. The test waits until that
    list holds nothing but the held clean-up before it marks.
  - After its own request, it waits until the list is empty again, and then asserts that everything the admin page
    sent after the mark is that one request, not only that it came first. A sign-out or a read sent after the
    sentinel would have passed the old check.
  - Every run now meets the order the runner met by chance: what the page asks as Bruno after the two reads that
    draw his gate reaches the route only once the test has marked, or 600 ms late if the test waits for it
    (`LATE_MS`). This costs up to 600 ms per test, as section "Trade-offs recorded" accepts for the admin
    reproduction's held request.
- Tests:
  - The fixed spec: 90 of 90 idle and 90 of 90 under six busy loops (9 tests, 10 repeats, 4 workers).
  - The old wait put back, with the late arrival: UX-2 red 8 of 8, received the four late reads (reports, layouts,
    grants, complaints). The not-an-admin test stays green: Bruno draws no tools there, so nothing reads late.
  - New mutant SY202, a 401 for the last admin's request that reads the holders list again: killed, both 401
    tests red 8 of 8 with the grants read in the list. A wait that took the follow's reads as settled by time or by
    counting the log could also take this one for part of the follow; this one cannot.
  - Every syncing mutant judged by this spec (SY72, SY73, SY84, SY86, SY107, SY108, SY109, SY202): killed.
  - Lint (complexity, waits) and the Node tests (1976 of 1976) pass.
- Rejected:
  - Waiting for the boot's known reads by name (grants, reports and so on). It names today's loaders; a section
    added to the page tomorrow brings the race back, and the page's own list needs no names.
  - Waiting for a quiet log (no new request for some ms). A guess at a runner's speed, which is what failed here.
  - Playwright's `request` event. With routing on, Playwright 1.61 emits it only once Chromium has paused the request
    for the route (it pairs `requestWillBeSent` with `Fetch.requestPaused`), so it is as late as the log.
  - A re-run. The job checked nothing on this PR; a re-run would only hide the race.
- Trade-off: the page's list sees requests made through `fetch` only. Every request this page makes to the worker
  goes through `VTAccount.request`, which uses `fetch`; the route's log still catches any other kind after the mark.
  A load the page started on a timer after its gate would not be on the list yet when the test marks.
- Shared paths: tests/admin-follow.spec.js (the two 401 tests share the helpers; the other tests' routes gain a
  hook they do not use and the list they do not read) and the syncing set in qa/mutate.mjs.
- Simulated drift: a slower runner moves the late reads further from the mark; the test still waits for them,
  because it reads the page and not the clock. A new loader on the admin page is on the page's list as soon as it is
  sent, with no change to the test.

### 30. A page stall that cut the finder's low note in two (2026-12-20)

browser (3) of main's run after #114 (run 50426688260, main 9b9c85e5, job 155589887360) failed
tests/voice-finder.spec.js:1134, "over a loud fan a step says so…", in its precondition: status "insufficient",
band {low null, high 65.0}. This time the quiet low note was the one not measured, not the high note under the fan
(section 24). The other 510 tests of the shard passed, and main's next run (060194ee) was green.

- Root cause, read from the job's trace and reproduced:
  - The low step listened its full 15 s and ended with "No oímos una nota sostenida un segundo": the finder never
    found a note held for 1 s.
  - The trace's screenshots show the take's line in the step's graph. The slide comes down to La2 and the note is
    held, but with a hole of about 0.4 to 0.45 s in its middle (16 to 18 px at 41 px a second), which leaves two
    pieces of about 0.5 s. The screencast also has its only gap over 0.3 s, 513 ms, at that point.
  - The finder ends a phrase where the page drew no frame for more than 0.4 s (`MAX_DROP` in js/voice-type.js:
    "past it nothing is known"). The helper's singer holds the note 1.5 s, so a stall just over 0.4 s in its
    middle leaves no piece of a second.
  - Reproduced by blocking the page's main thread once in the middle of the held low note: 300 and 380 ms were
    bridged, 3 of 3 each, and the note measured whole. At 450 and 600 ms the test failed 3 of 3 each, with CI's own
    message (band low null, high 65). Without a forced stall, 28 runs here (two and four workers, eight busy loops,
    tracing on) measured the note whole, at 1.26 to 1.74 s, with no frame gap over 0.32 s.
- Fix (test only; the finder is unchanged):
  - The singer helper's low and high notes take an optional length (`low(p, { hold })`, `high(p, { hold })`). The
    default stays 1.5 s, and the Node tests all use it.
  - Browser takes that must be measured (`runSteps`, so every measured take, and the 10 dB fan test) hold their
    notes 3 s (`HELD_SEC`). A stall of up to about 1 s anywhere in the note leaves a second whole.
  - The 5 dB and 0 dB fan tests keep 1.5 s: there a split is the subject.
- Tests:
  - With the same forced stalls in the 3 s note: 450 ms at two places, 900 ms and 1,100 ms in its middle, all pass,
    3 of 3 each.
  - The whole spec: 52 of 52. All 81 finder mutants (VF1 to VF81, both sets) are killed, VF69 included (the
    finder never measures the held notes).
  - The 10 dB step still warns. It read 11.8 to 12.9 dB over 16 runs, idle and under six busy loops (12.1 to 13.4
    with the 1.5 s note), with the high note whole at 3.06 to 3.18 s.
  - Lint and the Node tests (1976 of 1976) pass.
- Rejected:
  - Raising `MAX_DROP`, or counting only the heard time across a longer frame-less gap. That is a product rule for
    slow phones as much as for runners, and it is the finder's question, not the nightly's (below).
  - Re-singing the step when the take comes out unmeasured, as `runStepsMeasured` already does once for some takes.
    That is a retry: a finder that misses one take in two would pass. This fix makes the take measurable, not
    luckier. `runStepsMeasured` now rarely fires; whether to drop it is left to a separate review, because some
    tests still lean on it.
  - Running the finder tests on fewer workers. That slows every shard and only makes a stall less likely.
  - Feeding the finder recorded frames instead of sound. The finder stamps each frame with the page's clock when it
    arrives, so a stall moves replayed frames too; only a fake clock would help, and it would no longer match the
    audio.
- Trade-offs:
  - The browser tests no longer show that a note held only 1.5 s is measured in a page. The Node tests still do, on
    the same singer at a fixed frame rate, and the 5 and 0 dB browser tests still sing 1.5 s.
  - A browser-only fault that cut a note's measured length by less than about 2 s would pass the measured takes.
  - Each measured take is about 3 s longer, which adds about a minute across the finder's browser tests. The shard
    timings (qa/flake/timing/chromium.json) still hold the old times until the next shard-timing run.
- Still open, for the finder (docs/66), not the nightly: on a phone that stalls for half a second in the middle of
  a held note, the finder tells the singer it heard no held note, though nothing was heard to stop. Bridging a
  frame-less gap of any length when the note on both sides is the same, counting only the heard time towards the
  second, would answer it. docs/66's replay has no frame-less gaps, so its pinned results would not move, but it is
  a product rule and needs the finder's review.
  - Answered on 2026-12-25 (Pablo's go-ahead): the finder carries a held note across a stall of up to 1 s, not of
    any length, and counts only the time heard; a held note a stall left unmeasured says the device paused. docs/66
    §6 and §13 ("Slow-phone round"), release ledger 2026-12-25.
- Shared paths: tests/helpers/voice-type-voices.cjs (default unchanged) and tests/voice-finder.spec.js.
- Simulated drift: a runner that stalls for up to about 1 s in a held note now changes nothing. A longer stall
  still splits the note, and the test still fails naming "insufficient", not passing. The flake target
  voice-finder-loud-fan (50 runs) is re-run on this branch: Flake repeat run 50576142920 at 83aa6017 (#149)
  passed 50 of 50 in 6.5 minutes, a Wilson 95 % lower bound of 92.9 %.

### 31. A page stall over the last three notes of a harmony phrase (2026-12-20)

The mutation job lessonsui-3 of #134's gate (run 50569910008, job 156039182170, 0c3e488) failed its unmutated
baseline, so none of its mutants were judged. The failing test was tests/class-harmony-line.spec.js:252, "a singer
who joins the melody alone…", at line 272: `r.last.melody` was 5, and the test wanted 7 or more. #134 does not
touch the lesson or its test.

- Root cause, read from the job's trace and reproduced:
  - The result on screen said "A la melodía: notas 1, 2, 3, 4 y 5" and "Sin oírte: notas 6, 7 y 8". So the last
    three notes were judged "quiet" (under 0.25 s of voice in their windows), not sung on the right line.
  - The screencast drew a frame every 0.22 s through step 3, then none for 2,821 ms, right over notes 6 to 8
    (3 × 0.8 s). The frames on both sides show the same pitch trace, and the clock shows 02:46 and 02:45, then
    02:42 a fifth of a second later. So the page's main thread stopped for about 2.8 s and then caught up.
  - The lesson reads one microphone frame per drawn frame. A stall sends no frame, and a gap longer than
    `FRAME_MAX_SEC` (0.25 s) counts as 0.25 s at most. Notes with no frame have no voice, so they are "quiet".
    The singer's line is scheduled on the audio clock, which kept running, so the singer did sing them.
  - Reproduced by blocking the page's main thread for 2.8 s from the start of note 6's window. The old test failed
    3 of 3, with CI's own message ("Expected: >= 7, Received: 5").
- Fix (test only; the lesson is unchanged):
  - `watchFrames` records, outside the mode, the audio-clock time of every frame the mode receives, and the note
    windows of each take it judges. `notesRead` marks a note as read when no gap between two frames longer than
    `FRAME_MAX_SEC` touches its window.
  - Every note the page read but one must be a slip, and no note it read may be "quiet". With all 8 read, that is
    the old rule (7 or more). A note in a stall is left out.
  - A page that read fewer than 4 notes (half the phrase) proves nothing, and the test fails on that precondition.
    It does not pass. Any left-out note is written into the test's annotations, with the stalls' times.
  - The phone-size checks count one more row when some note is "quiet": the row that says which notes were not
    heard.
- Tests:
  - Under the same 2.8 s stall from note 6: 5 of 5 pass, with notes 6 to 8 left out. Under 2.8 s from note 3:
    2 of 2 pass, with notes 3 to 6 left out. With no stall, 2 of 2 pass, all 8 read.
  - A 4.5 s stall from note 4 leaves 3 notes read. The test fails 2 of 2 on its precondition, naming the stall.
  - The whole spec passes, 17 of 17.
  - Two new browser mutants are judged by this test in lessonsui-3. HLB20 drops the melody verdict, so every slip
    reads as off pitch. HLB21 stops the lesson listening after note 5, which gives CI's result (5 slips, 3 "Sin
    oírte") with no stall. Both are killed, and so is HLB1. Planted by hand, HLB21 fails on CI's numbers, with all 8
    notes read and no stall.
  - Lint and the mutation-matrix budget test pass.
- Rejected:
  - Lowering the count to 5. That would pass a lesson that stops listening after note 5 (HLB21).
  - Waiting for another phrase when the first one had a stall. That is a retry, and the phrase the learner sees is
    the first one.
  - Feeding the lesson recorded frames. Its windows and its frames share the audio clock, and the singer is
    scheduled on it, so a replay would need a fake audio clock as well. The Node tests already judge recorded frames
    (tests/node/class-harmony-line.test.mjs).
- Trade-offs:
  - In a run with a stall, the slip rule is checked on fewer notes, 4 at the least.
  - A defect that stops the engine from sending frames would look like a stall. The test would then fail only once
    fewer than 4 notes were read. Other tests cover a mode that gets no frames.
  - `watchFrames` replaces the mode's `onFrame` for the test, as `frameRateSeen` does for a second. The wrapper
    records times and calls the original unchanged.
- Still open, for the lesson (docs/65), not the nightly: on a phone that stalls for 2.8 s, the lesson tells the
  learner "Sin oírte: notas 6, 7 y 8" and counts them against the phrase ("5 de 8"), though it heard nothing at all.
  Chord hold already says "no pude seguirte" (the device) for a stretch with too few frames. Marking a note with no
  frame the same way, and leaving it out of the count, would answer it. It changes learner copy and the count Stop
  writes, so it needs the lesson's review.
- Shared paths: the other counting tests in the spec (`ok` ≥ 7, 6 and 4 by phrase, 17 of 20, the octave and the
  5-frames-a-second tests) are just as exposed to a stall of several seconds. None of them has failed in the
  ledger's runs, so they keep their counts, and `notesRead` can serve them if one does.
- Simulated drift: a runner that stalls over up to half a phrase now changes nothing. A longer stall fails on the
  precondition and names the stall, not passing. The flake target harmony-line-melody-slip (50 runs) is added in
  qa/flake/targets.json and run on this branch: Flake repeat run 50576142920 at 83aa6017 (#149) passed 50 of 50
  in 9.2 minutes, a Wilson 95 % lower bound of 92.9 %. #149 merged as main 7423448d.

### 32. The first-load budget read over 3.5 s on a slower runner (2026-12-20)

The perf-budget job of the gate on main 7423448d failed at 3,526 ms against the 3,500 ms budget. Its re-run passed at
3,351 ms. Nothing in the page changed between the two runs.

- Root cause: the runners' CPUs differ, and the gate's 4x slowdown is relative to the machine it runs on.
  - The failing runner's unthrottled CPU index was 18,967. The re-run's was 35,344.
  - Over 42 CI runs of unchanged code, ready ≈ 3,184 ms + 6.55 × 10⁶ / index, with a residual SD of 24 ms. On a slow
    runner the page reads about 180 ms slower than on a fast one.
  - #114 and #105, which landed just before, add nothing measurable: −2.7 ± 9.7 ms, and 0.3 KB.
  - Lighthouse sets 4x for a host with a benchmark index of 1,500 to 2,000 (docs/throttling.md). This script reports
    ten times Lighthouse's scale (core/lib/page-functions.js divides by 10, checked in lighthouse 13.9.1), so 15,000
    to 20,000. On a host inside that range the page read 3.53 to 3.56 s: over the budget, on Lighthouse's own phone.
- Pablo's decision: measure on Lighthouse's phone, and make the page faster to fit 3.5 s there. The budget is not
  loosened.
- Hypothesis 1, falsified: set the slowdown from each runner's index (4 × index / 17,500), so that every runner acts
  as the reference host.
  - Pre-registered: the spread across 8 runners at most 60 ms, and below that of the plain 4x.
  - Probe run 50645094242, 8 runners, each reading calibrated, 4x, calibrated: calibrated median 3,629 ms (3,565 to
    3,836, SD 94); 4x median 3,371 ms (3,346 to 3,445, SD 35). The fastest runners (index 40,000 to 43,000, slowed
    9.4 to 9.85x) read 3.80 to 3.84 s.
  - So the slowdown does not scale the load time in proportion: the network and the parser's fixed costs do not
    shrink with a faster CPU. DebugBear's notes on CPU throttling say the same: it is relative, with no claim of
    equivalence at other multipliers. Reverted.
- Fix: the gate keeps 4x and says where the runner sits (`hostClass`: inside, slower or faster than Lighthouse's
  hosts; PB5 to PB8). The page is made to fit on a runner as slow as those hosts. Two things no first visit draws
  left the first load (docs/71, "Lighthouse's phone on every runner"):
  - The finder's measurement, `js/voice-type.js`. The home keeps the type names, a note's name, sanitize and the
    plans, copied into `js/voice-kept.js` by `qa/build-voice-kept.mjs` (4.8 KB of gzip net).
  - The English guides' steps, tips, mistakes and research. `qa/build-exercise-guides.mjs` writes the first load's
    `js/exercises-catalog.js` and the runtime's `js/exercises-guides.js` from `js/exercises-data.js`, which stays the
    one source; the guides go on the same exercise objects (22.3 KB).
  - First-load JS gzip: 314,322 to 287,179 bytes (−27.1 KB).
- Measured, head against base at 4x:
  - This machine, 9 interleaved pairs: −212 ms median (−83 to −311).
  - Probe run 50650785290 (7e4d0e9c), 8 runners requested, each reading head, base, head, base from its own tree.
    The 7 that finished (runner 1 hung installing the browser): −143 ms median, −126 to −148. Head read 3.16 to
    3.33 s at indexes 23,700 to 45,900.
  - Fitted on those 28 readings: base ≈ 3,174 + 7.0 × 10⁶ / index, head ≈ 3,024 + 7.0 × 10⁶ / index (residual SD
    20 and 21 ms). Head at Lighthouse's hosts: 3.39 s at 20,000, 3.44 s at 17,500, 3.51 s at 15,000 (extrapolated:
    no runner that slow has been seen, the slowest in about 100 runs being 18,967, where head reads 3.39 s).
  - The gate on 7e4d0e9c: 3,202 ms at index 37,530.
- Found on the way, and fixed: with the finder's measurement gone from the first load, a voice plan still running
  was called "Rutina por objetivo" on its banner until the runtime came (`js/session-sets.js` resolve read
  `VT_VOICE_SETS`). The plans are now kept with the rest (VK1, D127).
- Tests:
  - `tests/node/exercise-guides.test.mjs` (8): the two files are what the source writes; run in order they give back
    the source's globals; the guides keep the objects the home holds; the build refuses a lost field, a guide left
    in the first load, guides on new objects and a property sharing a line; nothing in the first load reads a guide
    field but the exercise's page (an AST scan of every core member); the first load carries no field only the page
    reads.
  - `tests/node/voice-kept.test.mjs` (4): the kept file is what the source writes; names, all 128 notes in both
    languages, 258 kept results (good, damaged and foreign) and the plans read the same as the finder's own; a
    piece the source no longer declares fails the build.
  - `tests/runtime-gate.spec.js`, two new tests: an English exercise's page shows its steps, tips, mistakes and
    research once the runtime has come, on the object the home held, with its practice profile; a voice plan still
    running is named on its banner before the runtime. The whole spec passes, 20 of 20.
  - Mutants, all killed: EG1 to EG6 and VK1 to VK3 (Node), D125 to D128 (browser, boot), MR4 to MR6 (the mutant
    runner). D118 and D119 still killed.
  - The Node suite: 3,910 pass, 0 fail, 51 todo. Browser specs that read the catalog, the guides or the plans
    (catalog-regression, i18n-copy, exercise-viz-guided, daily-session, session-sets, skill-sets, voice-finder,
    and the boot holds): 215 of 216. The one was voice-finder "after a measured take, the teacher's type goes…",
    which ran out its 60 s with four workers on four cores, then passed 6 of 6 alone. Section 17 already
    found it at 73 to 76 % of its budget on CI; this change does not touch the finder's flow.
- The mutant runner, fixed on the way: a member written from another file is now listed in `qa/bundles.json`
  ("derived"). A browser mutant on its source or its script writes it again before the build (`needsRebuild`,
  `buildBundles`). Before, a defect planted in `js/exercises-locale-es.js` reached the runtime but not
  `js/exercises-catalog-es.js` in the first load; no mutant planted one there, so none survived unseen. A mutant
  planted in a derived member itself (D119) stays planted.
- Rejected:
  - The calibrated slowdown (above).
  - A budget per runner (3.5 s scaled by its index): it changes what the budget means, which is Pablo's call, and he
    chose Lighthouse's phone.
  - Moving `js/session-sets.js` (18 KB), `js/daily-loop.js` (12 KB) or `js/tour.js` (6 KB): the home draws them, or
    the boot waits on them.
  - Keeping `js/voice-type.js` whole in the first load for the plans (8.3 KB) instead of copying the pieces (4.8).
- Trade-offs:
  - The runtime is 22 KB of gzip bigger, fetched after ready. The exercise's page already waited for the runtime,
    and a runtime that fails says so, as before, so no page opens without its guide.
  - 4.8 KB of `js/voice-type.js` is sent twice: once in the first load, once with the runtime.
  - At the slow end of Lighthouse's range (index 15,000) the page would read about 3.51 s. The summary marks a run on
    a slower runner, so such a red is read as the machine, not the page.
  - A pass on a runner faster than Lighthouse's hosts (most of them) says less than one inside; the summary says so.
- Shared paths: `qa/bundles.json` (every bundle's build id changes), the mutant runner's rebuild (every browser
  mutant on a bundle member), the exercise page's guide (`exerciseCopy`, `exField`), the hero's finder button and
  the set banner.
- Simulated drift:
  - A new reader of a guide field in the first load turns the AST scan red (EG6), so it is moved with the guides or
    the field is kept.
  - A new field on the exercise page that the first load does not read turns "the first load carries no field that
    only the exercise's page reads" red until it is moved or listed.
  - An edit to `js/exercises-data.js` or `js/voice-type.js` alone fails `npm run lint` until `npm run assets:bump`.
  - A piece renamed in `js/voice-type.js` fails the build by name (VK3).
  - A slower runner pool: the gate reads red with "slower than the hosts Lighthouse sets 4x for", and section 32's fit
    says how much of it is the machine.
- #150 merged as main 9c04b1eb (gate run 50651791361, attempt 2: one job re-run after a slow package mirror stopped
  it before any test ran).

### 33. Two frame-rate lesson tests red on main's first run after #150 (2026-12-21)

Main's first run after #150 (run 50713320991, 9c04b1eb) failed two browser tests. Both passed on their one re-run,
and main went green (76 jobs).

- browser (6): tests/class-melody-memory.spec.js:478, "at 5 frames a second (a busy phone), a level-3 phrase sung
  back right but faster than the demo is never a miss". The take was `{"outcome":"unheard","slow":false,"n":6,
  "kept":1,"voiced":7,"span":1.65}`: not judged, and not marked as the device's fault.
- browser (5): tests/class-harmony-line.spec.js:736, "at 10 frames a second, a singer 50 cents sharp with a natural
  vibrato is judged and told it is sharp". Verdicts miss,miss,short,miss,short,short,miss,miss: 5 off, and the test
  wanted 6 or more.

- Was it #150? No, for either.
  - #150 adds no work per frame. The guides and the finder's code run once, when the runtime loads, before an
    exercise opens. The traces show no gap between screencast frames over 400 ms.
  - Flake repeat on CI, 50 runs of each test, 4 workers. After #150 (8d5addf9, run 50721100676): harmony 47 of 50,
    melody 50 of 50. Before #150 (838d1d2d, main 7423448d's app tree, run 50721181912): harmony 49 of 50, melody
    50 of 50.
  - Harmony: Fisher's exact p = 0.62; after minus before +4 points, Newcombe 95 % −5.4 to +14.3. Red without #150
    too: 4 of 100 pooled, Wilson 95 % 1.6 to 9.8 %. More repeats would not settle a difference of a few points, and
    the fix below removes the question.
  - Melody: 0 of 100 (Wilson upper bound 3.7 %). Not #150; the cause is below.

- Harmony, root cause (the test). About 10 frames a second each note is read by a median of about two frames. A
  note is "off" when that median sits outside the ±40-cent band, or "in tune, too briefly" (`short`, by design)
  when its frames rested in the band for 125 ms. Which notes are which depends on where the frames fall in the
  vibrato and on the clock's jitter. Simulated with the lesson's own code (50 cents sharp ±30, 5.5 Hz, 9.6 frames a
  second): 5 or fewer off of 8 on 0 % of takes on an even clock, 1.5 % at ±10 % jitter, 8 % at ±20 %, 14 % at
  ±30 %. CI's 4 % sits near ±15 %. On some phases (a 5 Hz vibrato read 10 times a second) a take can have none off.
  "6 of 8 off" was a claim about one take of a count that depends on the phase.
- Harmony, fix (tests only; the lesson is unchanged):
  - The browser test asserts what holds at every phase, from the cents the take kept for each note: judged, no note
    in tune, every note off or briefly in tune (never quiet or the melody); the "Desafinadas" row lists each note off
    with "↑" exactly when its frames' centre is above the band, and none with "↓"; the "por poco tiempo" row lists
    the short ones; at least one "↑". New preconditions: the frames read the take sharp overall and on every note,
    the condition under which the lesson must judge it (`offOneSide`). A take the lesson may withhold by design (a
    note read in tune, or frames reading the take in the band overall) is followed by the next take, as one with a
    note in tune already was. A note a page stall sent no frame for is left out (`notesRead`, section 31, now able
    to read the last take), and fewer than 4 notes read fails.
  - Simulated false reds of the new rules (20,000 takes each, with the retry; the old precondition on the frame
    rate aside): 0 at ±10 % and ±20 % jitter, 8 at ±30 %. The old rule: 1.5 %, 8 % and 14 %.
  - The share moves to Node, on seeded clocks (tests/node/class-harmony-line.test.mjs, "about 10 frames a second
    (9–11)…"): vibratos 50 cents sharp ±30, 50 flat ±30 and 45 sharp ±20, at 5, 5.5 and 6 Hz, at 9, 9.6, 10 and
    11 frames a second, eight phases on an even clock and four jittered clocks each (4,320 takes). Never the other
    arrow; never in tune on an even clock, and at most 1 % of notes on the jittered ones (0.6 % at most); judged on
    80 % of takes or more (87 % at the least); told its side on two thirds of the notes or more (71 % at the least).
- Melody, hypothesis 1, falsified as CI's cause: a stall. Each frame counts at most 0.25 s (`FRAME_MAX_SEC`), so
  one 0.8 s stall in a phrase sung whole at 5 frames a second leaves it counted about 1.35 s of the 1.5 s needed;
  the capture times out "unheard", and since the frames' median gap was under half a note (`resolvable`), the take
  was not marked `slow`. Reproduced in Node with the lesson's code (one stall of 0.3 to 1 s in the singing, 0.2 to
  0.22 s a frame, 20 phases: 4,322 of 15,840 takes "unheard" without `slow`), and fixed in 49f7a23c. But that
  head's Flake repeat (run 50725429533) was red on 2 of 50, and the new failure message carried the frames: no
  stall (unseen 0), frames 0.21 s apart throughout. The audit thread read the same frames the same way.
- Melody, root cause (the lesson). The frames: `[0.43, 60.1], [0.65, null], [0.87, 53.1] … [1.71, 57.1], [1.93,
  null], [2.15, 50]`. One frame with no pitch on each of two leaps, inside a phrase sung whole a fifth faster than
  the demo (1.89 s). Each such frame costs its 0.21 s of counted sound at 5 frames a second (17 ms at 60), so 7
  frames with a pitch counted 1.48 and 1.49 s of the 1.5 s needed: "unheard", not `slow`, and the learner heard
  "No te oí lo bastante". The segmenter already bridges exactly that frame (`bridged`, MM44); the count did not.
  Reproduced in Node: a hand-made singer whose notes are voiced 85 % of the way, at 4.5 to 6 frames a second, was
  "unheard" without `slow` on 455 of 1,800 takes; none at 30 or 60 frames a second. CI's two takes, fed back as
  recorded, give CI's result.
- Melody, fix (the lesson, `slowUnheard`): a take heard too little is `slow` when its frames were too far apart (as
  before), or when the seconds counted plus what the frames may have missed (`unseenSec`) reach a quarter second a
  note. Missed: each stall with a pitch on a frame at either end, less what was counted (`stallSec`); and each
  frame the segmenter bridges, for the stretch it stands for (`dropSec`). The learner hears the device's cue ("El
  dispositivo iba demasiado lento…"). Neither result counts, so the level is unchanged; only the words change.
  After: 0 of 1,800 dropout takes and 0 of 15,840 stall takes "unheard" without `slow`; CI's two takes `slow`.
  docs/65 section 16 says so. The browser test's assertion is unchanged; its message carries the take's frames and
  the seconds counted, needed and unseen.
- Melody, a learner who sang only part of the phrase (asked by the audit thread), at 4.75 to 6 frames a second,
  150 takes a case, main against this fix:
  - 2, 3 or 4 notes of 6 at 0.7 of the demo's pace: "not heard" on every take, before and after.
  - 4 notes at the demo's pace, voiced 85 % (1.53 s sung, judged a miss at 60 frames a second): 61 takes "not
    heard" before, "too slow" after; the rest a miss, as before.
  - 5 notes at 0.7 of the pace, voiced 85 % (1.34 s sung, "not heard" at 60): 119 "not heard" before, 65 after,
    and 54 "too slow". There the frames cannot tell 1.34 s from 1.6 s.
  - At 30 and 60 frames a second nothing changes: a breath between notes is not bridged.
- Tests:
  - Node, melody: "a take heard too little because the frames missed part of the singing…": CI's two takes as
    recorded (preconditions: counted too little, frames close enough to tell the notes apart), `slow`; the
    hand-made singer with dropouts at 4.75 and 5 frames a second on ten phases, never "not heard" (precondition:
    some takes do time out); a quick phrase with a stall from 1.1 to 1.9 s at 60 and at 5, `slow`. Controls: with
    no stall the take is heard enough to judge; at 60 frames a second a singer with a breath between notes who sang
    1.3 s, "not heard"; two notes and a 0.5 s stall in them, two notes and a 1.6 s stall in the silence after, and
    silence with the stall, none `slow`.
  - Mutants, all killed by the new tests (HL59 and MM46 to MM49 by them alone): HL59 ("off" with no evidence ignores
    the band; Node, harmony), HLB22 (the off row drops its arrows; browser, 2 of 2), MM46 (nothing missed is
    looked for), MM47 (anything missed is "too slow"), MM48 (a stall between silent frames counts), MM49 (a dropout
    counts as silence: CI's takes), MM50 (every frame with no pitch counts: the breath and the silence after). HLB19 is still killed by the rewritten browser test (4 of 4).
    MM35 is re-anchored on the new line and killed by both "too slow" tests.
  - Node suite 1,997 of 1,997; both lesson specs 39 of 39 in the browser (melody 22 of 22 after the second fix, its
    quick test 12 of 12 alone); the vibrato test 8 of 8 alone; lint and the complexity gate pass.
  - Flake repeat at 49f7a23c (the stall fix alone), run 50725429533: harmony 50 of 50 (Wilson 95 % lower bound
    92.9 %); melody 48 of 50, the two reds the dropouts above.
  - Flake repeat at 360e4aee (both fixes), run 50727705802: melody 50 of 50 and harmony 50 of 50 (Wilson 95 %
    lower bound 92.9 % each).
- Rejected:
  - Lowering the harmony count to 4 or 5: still a claim about one take, and some phases give none.
  - A drift-free frame clock in `useFrameRate`: it removes the drift, not the runner's timer jitter, which drives
    the count; and the test's own precondition needs the browser's 9.6, not 10.
  - Copying the lesson's per-note credit (time in the band against time off) into the browser test: it would copy
    the code under test.
  - For melody, crediting a bridged frame or a stall into the count itself (`captureFeed`), or letting "need" allow a
    frame: the take would then be judged, pass or miss, on frames that could not tell, and a miss drops the level of
    a learner who may have sung it right; crediting a dropout also needs the frame after it, which the count, made
    frame by frame, does not have. Here only the words change. Retrying the take: the take the learner sees is the
    first.
- Trade-offs:
  - The browser test no longer checks how many of 8 are off. Node checks the share on the lesson's code, not on
    the page's frame path; in the browser, a page-path defect that made every note "short" would still fail on "at
    least one ↑".
  - A learner on a slow phone who sang only part of a phrase may hear that the device was slow, where the frames
    cannot tell (above: 54 of 150 takes of 5 notes sung short). The take counts in neither case, and of the two
    wrong words "too slow, close other apps" costs a retry, while "I didn't hear enough" tells a learner who sang to
    sing louder. The lesson's own sound (an AudioWorklet reading pitch on the audio thread, as MDN describes for
    processing that must not wait on the page) would remove the guess; that is a larger change than this fix.
  - Seen, and left for the lesson's review (docs/65): about 10 frames a second, a note whose frames' centre reads
    41 to 77 cents sharp can still be "in tune, too briefly" when two frames in a row rested in the band (simulated:
    6 of 2,554 short notes at ±10 % jitter, 994 of 5,343 at ±30 %). Changing that changes what the learner reads.
- Shared paths: `notesRead` (the slip test keeps its first scored take); the melody capture's verdict for every
  take heard too little; the `slow` flag feeds only the cue.
- Simulated drift:
  - A runner with more jitter: more notes "short", and the browser test still holds; the share stays pinned in Node.
  - A longer or second stall in a melody take: more unseen seconds, still `slow`; a stall in silence: nothing.
  - A change to the "short" rule or to `unproven` that turns sharp notes "short" fails the Node share (HL59), not
    a browser test on one take.

### 34. The phone's header drawn taller in the hero's first frame (2026-12-21)

PR #151's gate (run 50727713049, 360e4aee) failed the boot mutation set's baseline on one test:
tests/redteam-boot-a11y-privacy.spec.js, "es 390px, reduced motion, this browser's first load: the hero does not blink
out as the app starts". Frame 0 of 66, held: the title's top at 176.3 where it stays at 168.8. The same 176.3 was
recorded on dc87dc9 (f8d031b0, 2026-11-18) and not reproduced then in 110 runs. #151 changes nothing on the first
paint (only `?v=` stamps and the core bundle's build id). Its failed job gets its one re-run; the fix is group 22.

- The trace (artifact mutation-failures-boot): at 2016 ms the screencast shows the header half read, the site's name
  showing and the sections wrapping, with no Más yet; at 2090 ms the hero's first frame, the header 7.5 px taller
  than at 2140 ms, where it stays.
- Root cause. The phone's one-row header was keyed on its Más button (`.app-header:has(#btn-more)`), and Más is
  parsed after the brand and the sections.
  - A page cut by the network inside the header was drawn with the wide header (95.5 px at 390, the site's name
    showing) until Más arrived. That is any visitor whose page arrives in parts, with or without reduced motion.
  - Under reduced motion, `*, *::before, *::after { transition-duration: 0.01ms !important }` makes every change of
    every property a transition (the initial `transition-property` is `all`), and a transition is drawn at its start
    in its first frame. When Más arrived, the change to the phone's row was drawn once at the wide values: the
    header 70.3 px, the title at 176.3. The hero is parsed with Más, so that was its first frame.
- Reproduced: the page served in two parts, cut before Más, 400 to 600 ms apart, at 390 px, Spanish. Under reduced
  motion the first frame with the hero has the header at 70.3 px and the title at 176.3, then 62.8 and 168.8: CI's
  numbers. In that frame 16 transitions run (gap, padding and flex of `.header-inner`, `.brand` and
  `.header-nav`). Without reduced motion there is no such frame, but the frames before Más show the 95.5 px header.
- Ruled out:
  - A `:has()` invalidation fault: a minimal page with the same rule and the same cut is restyled in the frame Más
    arrives. In the real page, `matches(":has(#btn-more)")` is true in the stale frame.
  - Fonts: the page loads none.
  - The English hold (`vt-i18n-pending`): only an English visitor's page gets it, and its body is hidden then.
- Fix: the header carries `id="studio-header"` in its first tag (index.html), and its 38 rules are keyed on
  `.app-header#studio-header` instead of `:has(#btn-more)` and `:has(#header-nav)`.
  - The specificity is the same (a class and an id). The pages are the same: both buttons are only on index.html,
    and the guide, privacy, terms, admin and complaints pages match neither.
  - Checked: every element's computed display, position, size, padding, margin, gap, flex, font size, visibility,
    overflow and box position (1,170 to 1,199 elements) is the same before and after. That holds at 320, 360, 390,
    420, 640, 641, 700, 1000, 1100 and 1280 px, on the home, with the menu open, and on Plan.
  - Cut before the door or before Más, the header is 62.8 px from its first frame at 320 and 390, with and without
    reduced motion.
- Tests:
  - New, browser (4): a first load at 390 px whose page arrives cut before the door (Entrar) or before Más, with and
    without reduced motion. From the first frame with the sections, the header's height, the brand's box and the
    hero title's top equal the last frame's. Controls: a frame drawn with the sections before Más; the page whole,
    its hero shown.
  - On 360e4aee's code all 4 are red.
  - Mutants: D129 (the row's `.header-inner` keyed on Más again: the header 111.6 px until Más) and D130 (the hidden
    site name keyed on Más: the brand 248 px wide, the height unchanged, so the test also reads the brand's box) are
    killed. A1 is re-anchored on the new selector and still killed.
  - Node suite 1,997 of 1,997; lint and the complexity gate pass.
- Rejected:
  - Moving Más before the sections in the markup: it changes the tab order, and a cut can still fall before it.
  - A class instead of the id: one class less than `:has(#btn-more)`, so rules that won by that weight could lose.
  - Changing the global reduced-motion rule here. It still makes any style change a one-frame step under reduced
    motion, wherever an element changes. But replacing it touches every element, and js/app.js waits for a
    `transitionend` that a 0.01 ms transition still fires and `transition: none` does not. It is left for a change
    of its own.
- Sweep (asked by the audit thread): every other rule that looks ahead in the page, and every cut point above the
  fold.
  - The page's other 51 selectors with `:has()` (css/styles.css, exercise-viz.css, scenes/guided.css and
    scenes/class.css) do not change the first paint. Most style the exercise view, which is not drawn on a first
    load. The rest follow a class or a state the app sets once running (`body.view-exercise`, `body.tour-active`,
    `#session-banner.visible`, the menu's `.is-open`, the mic and bleed notes). The loop tiers' rules read
    `[hidden]` on tiers that are hidden in the markup (`#loop-tiers hidden`) until the app fills them. No other
    selector can look ahead: only `:has()` matches on what comes later.
  - Measured: the page cut before each of 14 points (the header's sections, door and Más; the hero's kicker, title,
    sub-line, question, next step, tiers, other ways, steps, today; the account offer; the catalog), 500 ms apart,
    at 390 px with and without reduced motion, and 8 of them at 320, 700 and 1280 px. The header's and the brand's
    boxes and the hero's kicker and title were recorded every frame from the first they are shown in. The hero never
    moves. The header changes only in the three cases below, all before anything under it is parsed. None is keyed
    on a later element: each is the header's own row filling as its buttons arrive, and keying cannot move it.
- Trade-offs and what is left:
  - Cut between the brand and the sections (the two opening tags there, about 150 bytes), the phone's header is
    drawn shorter until the first section arrives: 49 px at 390, where the mark then drops 6.9 px to the row's
    centre, and 13 px at 320, where the mark is not drawn. Reserving the row's height would copy the sections'
    padding into a number for each width band. The shift counts for about 0.00004 of layout shift.
  - At 641 to 1099 px the header wraps to two rows, 116 px, once its utilities arrive, after one row of 60 px. The
    wrap follows the buttons' words (the language, a signed-in name), so no height can be kept for it. This
    predates this change.
  - At 1280 px the brand's box narrows as the buttons beside it arrive (the title is left-aligned and its height
    stays 46.3 px). After the app starts it narrows 3.3 px more, when the app writes the header's buttons.
  - A rule written again on `:has(#btn-more)` is caught when it changes the header's height or the brand's box. One
    that moves only the sections or the door is not, because those move by design as later buttons arrive (the row
    ends flush right).
- Shared paths: every rule of the studio's header (phone row, the laptop's Ayuda menu, the wide row); `tour.js`
  reads Más's visibility, unchanged.
- Simulated drift: a slower network or a cut at another point inside the header's actions gives the same frames
  (the row is laid out from its first tag). A server that sends the page whole never cuts it.

### 35. The live smoke red for seven nights: the worker behind the site (2026-12-17 to 12-23)

sweeps (fullscreen), step "Live GitHub Pages smoke", was red every night from 12-17 to 12-23 (jobs 154323081166,
155142993551, 155774448017, 156206108818, 156879497985, 157707379703, 158633580044). Each time one test failed,
tests/live-pages.spec.js:102: "2 of the 37 routes the site calls are missing on this worker:
/v1/voice-type/calibration (404), /v1/voice-type/counts (404)". The other 11 live tests passed.

- Root cause: a real outage, not a flake. The production worker ran 11de208f (2026-12-08), which has neither route.
  The site has called calibration since 01c39f9b and counts since cacb7c28, so the voice finder's calls got 404s in
  production. The route check, the switch to the vocal-studio worker and its key came in one commit (3dec9f29,
  through group 10, 03beeaf9, 12-17), which said to merge only after a redeploy. PR #133 merged it with that
  trade-off written down, and the redeploy came on 2026-12-24 at 02:49 UTC. So the nightly went red on the day the
  check arrived, not the day the outage began.
- Proof: Deployed Pages verification run 50747431354 ran the same spec on the same commit (a037b3d) twice. Attempt 1
  (12-21) failed with the same message; attempt 2 (12-24, 02:50 UTC, a minute after the redeploy) passed 12 of 12.
  Locally after the redeploy: the live spec 12 of 12, `node qa/worker-routes.mjs` 37 of 37.
- Fix: none in code. The check caught a production outage; weakening it would have hidden it.
- Why it ran a week: the dedicated alarm (health-ping.yml) was never armed. Its repository variables are unset, so
  all 120 runs since 11-13 were skipped, and the red was one more daily comment on issue #131 beside other groups.
  Owner action: set ENTITLEMENTS_BASE to the workers.dev URL and HEALTH_PING to `on`. GitHub starts that schedule 1
  to 6 times a day, so it detects in hours, not 20 minutes.
- Process: a PR whose site calls a new worker route deploys the worker first, or right after merging (docs/53).
- Simulated drift: the next route added to js/ without a redeploy turns this step and Deployed Pages verification
  red again, by design. A stub worker that answers 404 to the two routes reproduces CI's message word for word.

### 36. The geometry sweep outgrew its hour (2026-12-17, 21, 22, 23)

sweeps (geometry) failed four nights out of fifteen since 12-08 (jobs 154323081179, 156879498139, 157707379563,
158633580294) with "Test timeout of 3600000ms exceeded" at tests/exercise-ui-forensics.spec.js:348, then a 60 s
teardown overrun while a 515 to 559 MB trace was written. On every red night the report swept all 60 exercises
with no issue: only the time ran out, by 10 to 40 s.

- Root cause: one test sweeps every exercise serially under a 60-minute `test.setTimeout`, set when there were 36.
  PR #72 (f939e26b, 12-07) took the catalog from 52 to 60, and the loop from about 50 min to 57 to 61 min. Runner
  speed decides the rest: every exercise ran about 4 s slower on the red nights than on the fast 12-20 night (57:12),
  evenly, on 7bc12bd7 as on a037b3d6. It is not the live worker (the sweep serves 127.0.0.1) and not the image.
- Fix: one job per track (`geometry-vocal`, 24 exercises, about 21 min; `geometry-singing`, 36, about 40 min). The
  step takes the track's ids from js/exercises-catalog.js through qa/forensics-ids.mjs, and afterwards checks that
  the report swept exactly that track: with FORENSICS_IDS set the spec asks only for one exercise, so this puts back
  its "at least 36", stricter. The id list is assigned, then exported: `export X=$(cmd)` hides a failure under
  bash -e.
- Tests: tests/node/nightly-sweep-contract.test.mjs, 4 of 17 red on the old workflow, 17 of 17 after, with negative
  controls (a track dropped, doubled or misspelt; a masked id list; a report not checked; the list after the run).
  Mutants L92 to L96 killed.
- Rejected: a longer timeout only moves the cliff (about a minute per exercise, with the 80-minute suite and
  90-minute job next), and editing the test body voids its complexity-baseline entry. One test per exercise scales
  best, but needs the 83-complexity body split first: a change of its own.
- Trade-offs: one more runner a night; two artifacts instead of one. The singing job still grows with the catalog
  (about 54 exercises fit at 66 s each); a split by count (`--shard`) would then be next.
- Not proven until the next nightly: that the two jobs take about 21 and 40 min on CI.
- Shared paths: the fullscreen and formats sweeps keep their matrix entries; `partitionFaults` now reads a track
  split as it reads a format split.

### 37. Two test budgets narrower than the rule they test (2026-12-22, 12-23)

- browser (5), 12-22 (job 157707379750): tests/pitch-check.spec.js:226, "busy on run 1": "runs: 1,0.12,0, Expected
  2, Received 3". The test slows only run 1 and asserted exactly two runs. Run 2, not slowed, came in at 12 % on a
  runner shared with phone-fit's take, and steadyCheck measured it again, as it promises. The test now checks the
  rule itself: every busy run is measured again, the first steady run (or the third) is the last, and a run with no
  steady run in three is unverified, red, with each run's share in the message.
  - Red before, green after, deterministically: with run 2 also slowed (CI's case replayed), the old assertion fails
    "runs: 1,1,0, Expected 2, Received 3" and the new one passes. PU21 and PU22 still killed; PU25 (a steady run
    measured again anyway; PU23 when it was written, renumbered on merging beside #154's PU23) is new and killed.
  - Trade-off: PU25 is caught only where run 2 comes in steady; a run needing three takes costs about 7 s.
- browser (1), 12-23 (job 158633579932): tests/voice-finder.spec.js:1199 timed out at 60 s. The test plays the whole
  five-step take in real time, and its steps' own limits add up to 94 s (15 + 24 + 15 + 15 + 25); "through the five
  steps" gives the same take 150 s. On CI it takes 46 to 49 s; on 12-23 one step ran long while its neighbours ran at
  normal speed. It now has 150 s. A stuck step still goes red at its own 15 or 45 s wait, which names it.
  - Red before, green after: with the speak and song steps hearing the voice 8 and 11 s late (both still within their
    limits, every assertion unchanged), the 60 s budget times out and 150 s passes in 1.1 min.
  - Trade-off: a real hang there costs up to 150 s of shard time instead of 60.
- Open, not fixed here: PR #154's browser (2), tests/pitch-check.spec.js:194, "note 4: stored 103.3 c, sung 100 c"
  (bound 3 c), after the slow-frame precondition passed. A simulation with the repo's own detector and singer gives
  notes over 3 c only when frames of 50 to 90 ms are common, which the precondition (frames over 91 ms) does not see.
  The failing run's frame data (artifact 17731708172) is unread. Two routes, the owner's call (docs/74, 8): make 3 c
  hold on uneven frames, or keep 3 c for steady frames and measure again on jitter. Until then this gate goes red
  about once in eight runs on a busy runner.

### 38. A renderer that drew no frame, and a header without its brand yet (mutation, 2026-12-22)

Three mutation sets went red on their unmutated baselines the same night (run 51075678598), the first three browser
mutation jobs to start; none judged a mutant, and none failed on 12-21 or 12-23.

- stage (job 157707380496): click-at-rest.spec.js:147, "[356] where [200]". `holdsStill` (tests/helpers/e2e.js)
  took three equal reads 20 ms apart for "at rest". A transition holds its start value until the renderer draws a
  frame, so a renderer that drew none read as still: the helper scrolled for the pad's start (360; 356 with one frame
  drawn) and Playwright scrolled again after the press. On a loaded Mac the unchanged twin failed 59 of 60 runs.
  - Fix: while an animation runs, a read counts only if the page's animation clock moved since the read before; a
    read with no new frame neither counts nor starts the count again.
  - Test: "a renderer that draws no frame" holds the animation clock through Chromium's DevTools protocol, then
    lets it go: red with the old rule ("nothing scrolled while the clock stood": 360), green with the new. Tagged
    `@cdp`; webkit-layout leaves it out (grepInvert), as WebKit has no such protocol, so it is never a skip.
    CL10 (the old rule) is killed; CL1, CL2 and CL9 still are.
  - Dropped from the first draft: a "pending" clause that no test could kill.
  - Proven on Chromium only. An independent review read the pad every 20 ms mid-transition: in WebKit 4 of 145 read
    pairs had the clock move with the box still (never two in a row), in Chromium 0 of 151. Three in a row are
    needed, so the risk on WebKit is small, and webkit-layout's click-at-rest and WebKit's practice-hidden-time and
    safari-mobile-recovery pass (8 and 77 here). Firefox, which runs practice-hidden-time, was not run here.
- boot (job 157707380499): the header watch (tests/redteam-boot-a11y-privacy.spec.js) read `.brand` on every frame
  with a header. A frame drawn between `<header>` and the brand's tag threw a TypeError, ended the watch, and the
  test waited out its 60 s. Reproduced on the real page cut before Más at 20x CPU throttle (1 load in 15).
  - Fix: that frame is recorded with no brand; unsteadyHeader judges frames from the sections' first, which come
    after the brand.
  - Test: the page cut right before `<div class="brand">` for 600 ms: no page error, the watch ends, a frame with no
    brand is seen (control), the last frame whole. D131 (the guard removed) is killed.
- account (job 157707380481): pricing-prelaunch.spec.js:211 ran out of its 60 s inside a Tab loop. Not explained,
  not reproduced (20 of 20 alone; 111 of 111 with 4 workers at load 46). The trace (artifact 17554421779) is unread.
  The test also reaches the live worker (/v1/auth/methods, /v1/health), with 6 s timeouts: worth routing, not shown
  to be the cause.
- Shared paths: the 13 specs that use clickAtRest, 315 of 320 green on this Mac at load average about 100. Of the 5
  red, three noise-bleed tests saw too few frames under that load ("frames the mode saw": 271, at least 300 wanted)
  and pass with either helper at lower load; noise-bleed :296 and safari-mobile-recovery :851 fail with the old
  helper too, on this Mac.
- Simulated drift: a page whose spinner runs for ever still settles (the clock moves); a page with no animation is
  read as before.

### 39. Chromium installs lost to a slow mirror (2026-12-22, 12-23): section 19 revised

mutation (promises) on 12-22 (job 157707381007) and (lessonsui-5) on 12-23 (job 158633581440) were cancelled at the
18-minute install, apt fetching from azure.archive.ubuntu.com at 18 to 24 kB/s, with no apt error. Each night 1 to 4
of the 54 installs ran past 4 minutes; the rest took about 45 s. Section 19's "none lost its job" no longer holds.

- Root cause: runner networking to the image's default mirror (qa/ci-apt-mirrors.sh rewrites the list only on EC2
  runners). Chromium's 22.7 MB of packages are mostly fonts the layout tests were measured with.
- Fix: the mutation job keeps the .deb files in the Actions cache, keyed on the runner image and the Playwright
  version. A later job hands them to apt before the install. apt still reads the signed index and fetches any
  package whose kept file is not the index's version and size; a kept file of the right size it takes without
  hashing it. So the files are trusted as the cache is: only this repository's runs write it, and a PR's own saves
  stay in that PR. A job saves only after a miss, and only when apt left packages behind.
- Why section 19's rejection no longer stands: Playwright's note is about installed OS state, not .deb files, and
  the index (apt-get update) took 48 to 88 s on the slow runners seen; the packages took the rest.
- Test: tests/node/mutation-apt-cache.test.mjs (order, key, hand-over, save rules, with negative controls), red on the
  old workflow; L97 to L99 killed.
- Not proven until a hosted run: that a hit's install says "Need to get 0 B" or close, and that apt leaves its
  packages on the runner. The step logs how many it kept, so the first nights show it.
- Trade-offs: about 23 MB of the repository's cache; the first night after each image update still uses the
  mirror, and parallel misses race to save (the losers warn). Only the mutation job (54 installs a night) has it.
- Rejected: a longer install ceiling (a slower mirror still fails); archive.ubuntu.com first (no faster on average,
  section 19); dropping the fonts (layout baselines); killing and retrying apt (a held dpkg lock).

### 40. A reload that Linux WebKit failed internally (skill-discovery-access.spec.js:139, 2026-12-23)

- Observed: nightly 51347305437 (a037b3d6), safari-audio, [mobile-safari] "a second new tab with the same
  storage...": `page.reload: WebKit encountered an internal error` at :139, after the checks at :131 to :138 passed.
  The server answered the reload's `GET /` (200); the document then asked for nothing more. The [webkit] project
  passed the same test that night, and both passed on 12-21, 12-22 and 12-24 (228 of 228).
- Rate: 1 red in at least 94 runs of this test (at least 47 completed safari-audio jobs times two projects, 12-15 to
  12-24; 24 run lookups returned HTTP 502 and are not counted), Wilson 95 % 0.19 to 5.8 %.
- Cause: the engine's internal error after the request was sent; the server log fits a lost network process. A
  failed IPC, a web-process crash and a cancellation are excluded. Not the app, the test or the live worker (this
  spec runs offline).
- Fix: none to the app or the test, and no retry. Target `second-tab-reload-webkit-internal` in qa/flake/targets.json
  (mobile-safari, 240 repeats). 0 of 240 bounds only the isolated loop; a red with the same text at the reload
  confirms the cause. Owner: dispatch flake-repeat.yml with that target, and read trace.zip in artifact 17668204180
  before changing any test.

## Proofs on main after #80 landed (2026-12-15)

| Proof | Evidence | State |
| --- | --- | --- |
| A red night opens the issue | Nightly issue run 49429990536 (dispatched on main 4b3ed34) judged red night 47668118387 and opened #118 | done |
| A green night closes it | Run 49433911818 judged green night 47537123344, commented "Green night, closing" and closed #118 (02:08 UTC) | done |
| Live check on the deployed SHA, from a non-manual event | deployment_status runs 49148517796 (19f6801) and 49151791356 (eb55f1a), each on its deployed commit | done |
| Ruleset canary | No ruleset or required check on main: open PRs with a red ci-completion read "unstable", which is mergeable. Asked Pablo when to add one | open |
| 13 of 14 green nights on one SHA | The first scheduled night with #80 on main is 2026-12-15 | open |

A dispatch judges the run it is given by that run's own event, so an old scheduled night is judged as a night;
the dispatch itself is not one.

## Round log: merging main and binding the tiers (2026-12-14)

- Root cause observed: #80's quality-gate and deploy check duplicated what main added on Dec 11;
  three conflicts (live-pages.yml, qa/mutate.mjs, and on Dec 12 the safari-mobile-recovery import).
  #100's changes (apt sources, voice-finder status, panel scroll) touch nothing of #80's.
- Shared paths: Pablo's ci-completion test (its no-condition rule, widened by exactly the draft
  condition, with a new control); tests/node/ci-triggers.test.mjs (safari-layout on every event:
  still green, the condition evaluates true without a draft); tests/node/mutation-matrix.test.mjs
  (the macOS-only check now wants a pinned macOS image, with a control for `macos-latest`); mutant
  anchors L64 and OP30 follow the draft line and the pinned runner. Node suite 1,493 of 1,493,
  test:core 2,580 of 2,584 with the 4 known TODOs, lint clean, actionlint clean.
- Source drift, simulated: main changes the Chromium shard count (the transform reads it; QT8 and the
  shard test refuse a split that does not match the matrix); a new required job without the draft
  condition (the tier test names it); a Node bump in one file only (the pin test reads `.nvmrc`
  against `engines`); a runner image that floats again (QT6).
- Red team, five passes: a draft's skip read as success (ci-completion runs on drafts, QT4); marking
  ready without a push (QT1); a PR opened ready (`opened`, not a draft: everything runs); a push to
  main or the night (the draft field is empty, every job runs, own concurrency group, QT2); a list
  that leaves a test out (shards.mjs checks each list selects exactly its tests, SH6, and the job
  count matches the lists, QT8).
- Aesthetic passes, four: the draft's red says what to do ("Mark it ready for review"); quality.yml's
  header says what a draft runs and why ci-completion is red there; comments in the matrix say where
  the shard weights come from; the ledger keeps the deploy check's history in one section.

- Codex on #80 (026784c), both verified and fixed: (1) GitHub answers "re-run failed jobs" with 201
  and no body, and the shared client decoded every answer as JSON, so the runner-less re-run threw
  after asking and never checked the new attempt (now: an empty answer is `null`; tested against a
  real HTTP server; AC1). (2) The weekly report read each run's latest attempt, so a night red on its
  first attempt and green on a person's re-run counted red with no failure named; it now reads the
  first attempt, unless no runner took that attempt's red jobs (NI15, NI16 with a red re-run as the
  control). Job lists are read page by page (AC2): a night runs about 75 jobs against GitHub's 100 a
  page.
