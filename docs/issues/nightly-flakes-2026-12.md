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
  nightly's own error. Fixed: 10 of 10 green here.
- New mutant SP17 (splits): the cancel no longer reads the list again. The old test let it survive;
  the new one kills it.

### 2. session-sets.spec.js:183 (macOS WebKit) — the click landed where the button had been

The trace of night 47357818592: the click went to (542, 451), the button's centre at scroll 0; the
page's scroll was 0 at that input and 91 px just after (91 = the button's centre moved to the
window's centre). The click hit what had scrolled under that point, so the picker stayed closed.
Playwright scrolls an element into view before it clicks; WebKit centres it, and the page's
`html { scroll-behavior: smooth }` (css/styles.css) animates that scroll, so the point the click
is sent to is read before the scroll has moved the button. Linux WebKit (WPE) did not miss in 48
runs here, with or without a forced scroll; macOS runs it on its scrolling thread. To be confirmed
on macOS by `probe-sets-picker` (pending).

### 3. safari-mobile-recovery.spec.js:905 — where the page rests after Start

The trace: the page scrolled 2 → 12 → 33 → 425 px after Start (its end), so the stage's top rails
were under the sticky header and the visible stage, 266 px, held four rows of controls with no gap
the 56 px banner fits. `placeSound` then took its documented fallback, the place that covers the
fewest controls (the piano toggle, never Stop). Here the page rests at 27 px every time (48 runs,
CPU throttled 1×, 4× and 8×). Who scrolls it on the CI runner: `probe-sound-banner` (pending).

### 4. marketing-claims.spec.js:1331 — a recording missing after a "restart a month on"

16 of 16 green here. The restart carries IndexedDB through Playwright's `storageState({ indexedDB:
true })`. It now checks, before the app runs, that the saved state and the restarted browser hold
every record the old page had, so a loss in carrying fails as the harness's and a loss in the app
fails as the app's (the nightly read "recordings: 0" with no way to tell). Planted control: emptying
the carried records turns that check red by name. CI runs pending.

### 5. Shard time

Pending: per-spec p90 duration from the last nights' logs, then shards cut by time.

## Trade-offs recorded

- The admin reproduction holds one request up to 1.5 s, every run: the test is 1.5 s slower and in
  exchange meets the worst order on every run instead of one night in six.
- The restart check reads IndexedDB on a blank same-origin page before the app boots; it adds one
  navigation (about 50 ms) per restart.
- Flake targets run 50 times by default: 0 of 50 bounds the failure rate below 7.1 % (Wilson 95 %),
  not at zero. 30 of 30 bounds it below 11.4 %.

## Rejected routes

- Retries (`retries: 1`): hides exactly these races and doubles the cost of a timeout
  (playwright.config.js already explains why it is 0).
- Raising the banner test's expectations to "covers at most one control": would accept a learner-
  visible overlap the product promises not to make when the page rests where Start puts it.
- Reduced motion for the WebKit layout project: it would change what every layout spec tests.
