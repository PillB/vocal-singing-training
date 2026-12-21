# First load: bundled scripts, a lazy exercise runtime and a CI budget

2026-12-07. Branch `claude/project-thread-llgtnk`. The asset manifest this
round writes is the one PR #70 (`qa/build-artifact.mjs`) would read; #70 is
shelved for now, and if it returns it inlines the lazy runtime after
`core.js` itself (its build refuses a script held in a `<template>`).

## The problem, measured

`index.html` ran 57 parser-blocking scripts: one request, one parse and one
evaluation each, before the app could draw anything. Measured the way the
gate now measures it (below), `main` at 1421c88 was ready after **8.9 s**,
first paint at **2.42 s**, with **983 KB** of gzip JavaScript asked for before
ready. The task's budget: ready within **3.5 s**, at most **600 KB** (the
time budget is 3.7 s since group 3, below).

| | main 1421c88 | this branch on its own | with group 3 merged | budget |
|---|---|---|---|---|
| app ready (median of 5) | 8.9 s | 3.25 s (3.20-3.27) | 3.60 s (3.51-3.69) | 3.7 s (3.5 s asked) |
| first contentful paint | 2.42 s | 1.72 s | 1.75 s | (not gated) |
| first-load JavaScript, gzip | 983 KB | 300.9 KB | 349.4 KB | 600 KB |
| scripts the parser waits for | 57 | 4 (`boot-head`, `site-version`, `billing-config`, `core`) | 4 | |

## The budget

The task asked for ready within 3.5 s, and this branch on its own met it with
about 250 ms (7 %) to spare. Group 3 of the merge train of 2026-12-07 (every
PR through #75: the voice-type finder, the class-2 lessons, the payment and
Libro work) adds 48.5 KB of gzip to what the page runs before it is ready,
and the same measure then reads **3.60 s**: about 7 ms per KB on this line.
The finder alone is 26.7 KB (`js/voice-finder.js` 16.7, `js/voice-type.js`
7.9, `js/voice-share.js` 2.1); its button sits in the hero, so it stays in
the core bundle. The seven lesson modes went to the lazy runtime, with the
other modes.

Pablo chose to land the group with the time budget at **3.7 s** rather than
hold back a first load 60 % faster than `main`'s; the gate still failed any
further regression, and the target stayed 3.5 s.

### Back to 3.5 s (2026-12-14)

By 2026-12-14 `main` (eb55f1a) read **3.61 s** on CI, 86 ms under the 3.7 s
budget, and the finder had grown (its teacher question, the served anchors).
Three things no first visit draws left the first load:

- **The finder's dialog** (`js/voice-finder.js`, `js/voice-share.js`) went
  to the exercise runtime. Its button stayed in the hero: `js/voice-entry.js`
  draws it in both languages from the result kept, and a press, or the
  `#tipo-de-voz` address, waits for the runtime the way an exercise does.
  One wait at a time (`js/app.js` `whenRuntime`): an exercise or a finder
  asked for while another waits takes its place, and another page cancels
  it.
- **The report dialog** (`js/reports.js`) became a bundle of its own
  (`js/bundles/reports.js`), fetched when the browser is idle after the
  runtime has come, or at once on a press (`js/report-entry.js`). A press
  before then waits and then opens it as the control would have. The
  footer's control is styled by `css/styles.css` from the first paint
  (`tests/node/report-entry.test.mjs` keeps its rules the same as the
  dialog's own).
- **The Spanish guides' steps, tips, mistakes and research**, nine tenths of
  `js/exercises-locale-es.js`, which show only on an exercise's page, went to
  the runtime with the whole file. The catalog's line (summary, else the
  teacher's line) stays in the first load in `js/exercises-catalog-es.js`,
  written from the same file by `qa/build-exercise-catalog.mjs` (run by
  `npm run assets:bump`, checked by `npm run lint`), so the locale file is
  still the one source.

| | ready (median of 5) | first-load JS (gzip) |
|---|---|---|
| `main` eb55f1a, CI | 3.61 s | 353.2 KB |
| `main` eb55f1a, this machine (CPU index 23 483) | 3.74 s | 353.2 KB |
| + finder dialog lazy, this machine | 3.59 s | 334.3 KB |
| + report dialog and Spanish guides lazy, this machine | **3.35 s** | **304.7 KB** |
| the same, CI (group 3's run, ab67db0) | **3.33 s** | **304.7 KB** |
| `main` after groups 3 to 5 landed, CI (a7a1c1e) | 3.32 s | 322.3 KB |

That is 48.5 KB and about 390 ms off on the same machine, 287 ms off on CI,
and the budget is 3.5 s again. Groups 4 and 5 then added 17.6 KB of their
own to the first load and landed at 3.32 s, 178 ms under it.

Weighed and not taken:

- **The piano, practice engine, recorder and range adapter**: 11.7 KB
  together. `js/app.js` builds the engine and the recorder as it loads and
  calls `VTPiano` bare from about 60 places, some of them reachable from the
  home (ending a paused session from its banner); each needs a guard or a
  build on first use, and the three moves above took four times the bytes
  with no such reach.
- **One language's strings**: `js/i18n.js` carries both languages (about
  46 KB), but the strings must be there before the first draw, and a second
  blocking file for English visitors would cost them a round trip.

### Lighthouse's phone on every runner (2026-12-20)

On 2026-12-20 the gate on `main` 7423448d read 3.53 s on one runner and 3.35 s
on its re-run, with no change to the page. The 4x slowdown is relative to the
machine it runs on: a runner whose CPU index is 35 000 reads about 180 ms
faster than one at 19 000. Lighthouse sets 4x for a host of index 1 500 to
2 000 on its own scale, 15 000 to 20 000 on this script's (ten times
Lighthouse's). 42 CI runs of unchanged code fit ready ≈ 3 184 ms +
6.55 × 10⁶ / index (residual 24 ms). On a host inside Lighthouse's range the
page read 3.53 to 3.56 s, over the budget. Pablo chose to measure on
Lighthouse's phone and make the page faster, not to loosen 3.5 s.

Setting the slowdown from each runner's index, so that every runner acts as
the reference host, was tried on 8 runners and read worse: 3.57 to 3.84 s
(SD 94 ms), against 3.35 to 3.45 s (SD 35 ms) at a plain 4x. The gate keeps
4x, and its summary says whether the runner was inside, slower or faster than
Lighthouse's hosts (`hostClass`); a pass on a faster runner says less.

Two more things no first visit draws left the first load:

- **The finder's measurement** (`js/voice-type.js`). The hero's button needs
  only the type names, a note's name and the kept result made safe, and the
  banner of a voice plan still running needs the plans: `js/voice-kept.js`
  copies those pieces character for character, written by
  `qa/build-voice-kept.mjs`.
- **The English guides' steps, tips, mistakes and research**, two thirds of
  `js/exercises-data.js`. `qa/build-exercise-guides.mjs` writes the first
  load's `js/exercises-catalog.js` (the source with those four properties
  cut) and the runtime's `js/exercises-guides.js`, which puts them on the
  same exercise objects. Only the exercise's page reads them, and it opens
  once the runtime has run.

Both sources stay the one source: `npm run assets:bump` writes the derived
files, `npm run lint` fails on a stale one, and `qa/bundles.json` lists them
under `derived` so a mutant planted in a source is judged on the page built
from it (`qa/mutate.mjs` `needsRebuild`).

| | ready (median of 5) | first-load JS (gzip) |
|---|---|---|
| `main` 7423448d, CI runner at index 18 967 | 3.53 s | 314.3 KB |
| `main` 7423448d, this machine (index 18 100 to 19 500) | 3.76 s | 314.3 KB |
| + both moves, this machine (9 interleaved pairs: −212 ms, −83 to −311) | **3.51 s** | **287.2 KB** |

This machine reads slower than a CI runner of the same index, so its
absolute times are not the gate's; the difference is. CI's head-against-base
reading on 8 runners is in docs/issues/nightly-flakes-2026-12.md, section 32.

## How it is measured (`npm run perf:budget`, `qa/perf-budget.mjs`)

- **The line**: Lighthouse's "slow 4G" as Chrome DevTools applies it
  (562.5 ms latency, 1474.56 Kbps down, 675 Kbps up) and a 4x slower CPU,
  on a 412 x 823 phone. 4x is relative to the runner; the summary names
  where the runner sits against the hosts Lighthouse sets 4x for. These are Lighthouse's own constants
  (`core/config/constants.js`), checked in `tests/node/perf-budget.test.mjs`.
- **The server**: `qa/perf-server.mjs`, HTTP/2 with gzip for text only and
  ten minutes' cache, as GitHub Pages serves (a server without gzip would
  count every byte three times over).
- **Ready**: the moment `<html>` first carries `vt-boot-ready`, and only if
  the catalog had been drawn by then (a run marked ready before anything was
  drawn fails the gate instead of passing with a time that measures nothing).
- **Runs**: a warm-up, then the median of five cold loads; every run must be
  ready and within the byte budget. One slow run of five does not fail it;
  three do.
- **Reported**: the terminal table, `test-results/perf-budget.json` kept as a
  CI artifact whatever the result, and the same table on the job's summary
  page (`GITHUB_STEP_SUMMARY`), with the runner's unthrottled CPU index so a
  slow machine can be told from a slow page.

## What changed

**Bundles** (`qa/build-bundles.mjs`, configured in `qa/bundles.json`). Each
member is minified on its own by esbuild (pinned exactly) and joined in the
order the page loaded it. Each runs inside its own `try/catch` that reports
a throw as the uncaught error it was (`reportError`, or a timer's throw on
Safari before 15.4), so the members after a failing one still run, as the
scripts after a failing script did. A marker comment names each member, so a
test can hold, replace or drop one (`tests/helpers/bundles.js`) and a stack
trace can be traced to its file.

| bundle | loads | members | gzip |
|---|---|---|---|
| `css/bundles/app.css` | in the head | 16 stylesheets | 32 KB |
| `js/bundles/core.js` | where the scripts ran | 46 scripts | 330 KB |
| `js/bundles/practice.js` | after ready, or when an exercise or the pitch check opens | 25 scripts (modes and lessons, scenes, pitch visualizer, the voice-type finder and its share, the pitch check's dialog) | 308 KB |

(Sizes with group 3 merged; this branch on its own built 29, 282 and 254 KB. The pitch check, 2026-12-14 on main eb55f1a, took core from 341 to 348 KB with its record and the door that opens it (`js/pitch-check.js`, `js/pitch-check-entry.js`), and the runtime from 315 to 323 KB with its dialog, which a tap before the runtime fetches: docs/74 section 7, ready 3635 ms against main's 3585 ms on one machine; on the merge of #108 and score integrity, 3374–3384 ms against the tip's 3333–3358 ms, budget 3500.)

**The version is the content.** Each bundle is served at a stable path with
`?v=` = the first 16 hex of its sha256, recorded in `qa/asset-manifest.json`
(pruned to the assets the pages reference). `npm run assets:bump` builds;
`npm run lint` runs `qa/build-bundles.mjs --check` and fails on a source
edited without a rebuild, by name.

**The exercise runtime is lazy** (`js/runtime-loader.js`). Its address sits
in `<template id="vt-lazy-practice">`, which the parser never runs, so it
still carries a checked `?v=`. It is fetched when the browser is idle after
ready (never for a visitor with Save-Data on), or at once when an exercise
is opened. An open that comes first waits for it (`js/app.js`
`forceOpenExercise`): the page says "Cargando el ejercicio…" after 300 ms,
the last open asked for wins, going to another page cancels it, and a
failed fetch says so and is asked for again on the next open. An address
that opens an exercise (`#ejercicio/<id>`) holds the boot cover until the
exercise is drawn, and the intro tour does not start over it.

**One build at a time.** Pages ignores `?v=`, so a tab opened before a
deploy that fetches the runtime after it would get the new runtime to run
against the old app. Every script bundle records its build
(`window.VTBuild`), and the runtime runs its members only on a page of its
own build; otherwise the loader rejects with code `skew` and the page asks
for a reload ("La app se actualizó. Recarga la página para abrir el
ejercicio."). It is not reloaded for the visitor: while the CDN still serves
some old files a reload could meet the same mismatch, and an automatic
reload would then loop.

**The head** keeps its order: the CSP meta first (Chromium's preload scanner
does not look past it), then the stylesheet bundle and preloads for every
script the parser will wait for, `boot-head.js` first. On HTTP/2 and HTTP/3
scripts of one priority are sent in request order, so `boot-head.js` (8 KB)
queued behind the 282 KB core bundle would wait for all of it.

## Trade-offs, stated

- **Generated code is committed** (`js/bundles/`, `css/bundles/`), because
  Pages serves the tree as it is. A merge that touches a member conflicts in
  the bundle too; the resolution is always "take either, run
  `npm run assets:bump`", and `npm run lint` refuses a stale bundle.
- **One version per bundle**: a one-line fix re-downloads the whole core
  bundle (282 KB) rather than one file. With the build id, a change to any
  script bundle re-versions both. Accepted: a returning visitor pays it at
  most once per deploy, and a first visitor never.
- **The runtime is evaluated after ready**: a long task of its own shortly
  after the first draw, after the moment the gate measures. A tap in that
  window waits for it.
- **The window's load event waits for the runtime** when the prefetch
  starts before it (a script inserted before load delays it). Nothing in
  the app keys on it but the boot cover's last fallback, which the app's
  own ready has released by then.
- **The first exercise on a slow line waits** for the runtime if it is opened
  before the prefetch finishes; it says so instead of showing a Start that
  does nothing. Once an open has asked, the prefetch asks for nothing more:
  after a failed open on a bad line, the runtime comes only when the next
  open asks, which says so if it fails again.
- **The finder's dialog and the report dialog wait for their bundles**: a
  press in the first seconds after ready on a slow line waits for them (the
  page says so after 300 ms). The finder now needs the runtime to open at
  all, as an exercise does: a runtime that fails, or is of another build,
  is said, and the next press asks again. The report dialog is fetched for
  every visitor but one saving data, so a visitor who goes offline later can
  still open it and copy the report.
- **The Spanish catalog lines ship twice**, about 1.5 KB of gzip: in the
  first load, and again inside the whole locale file the runtime brings,
  which keeps one source for the copy.
- **No source maps** are shipped; a stack trace points into a minified
  bundle, and the marker comments name the member.
- **The boot watchdog** (`js/boot-head.js`, 8 s without a script finishing)
  now watches one large script; on a line slower than about 340 Kbps it
  releases the cover before the core bundle arrives, as it did before with
  the slowest of the separate scripts.

## Routes rejected (each measured on the gate's line unless said)

| route | ready (median) | why not |
|---|---|---|
| `main`: 57 separate scripts | 8.9 s | the problem |
| one bundle, runtime included | 5.77 s | about 535 KB gzip parsed and run before the first draw |
| core bundle, stylesheets still 13 files | 3.54 s | over budget: 13 stylesheet requests ahead of the scripts |
| core bundle with `defer` | DOM ready 3.24 s, the same as blocking | nothing gained on one file, and `js/boot-ready.js` let go of the cover 0.2 s before the app had run (the reason the gate now requires the catalog drawn) |
| **core bundle + stylesheet bundle, runtime lazy** | **3.25 s (3.20-3.27)** | this branch |

Not measured, rejected on their face:

- **Hashed file names** (`core.3f2a….js`): a new file per build in a tree
  that Pages serves as committed, stale files to prune, and the CSP and
  manifest tooling rewritten, for nothing `?v=` does not give.
- **Building on GitHub Actions and deploying the output**: the right end
  state, but it changes how the site is deployed (Pages from a branch) and
  the Cloudflare preview at once; out of scope for a budget gate.
- **Brotli**: Pages serves gzip; measuring brotli would measure a server we
  do not have.

## How it is held true

- `tests/node/build-bundles.test.mjs`: order, isolation of a throwing member
  (with the control that the plain join stops), determinism, the version as
  the content, drift found on a tree of its own, the build id and the skew
  block (with the control that an unstamped runtime runs).
- `tests/node/runtime-loader.test.mjs`, `tests/runtime-gate.spec.js`: one
  request shared by every open, retry after failure, the last open wins,
  cancel on navigation, no Start before the runtime, the boot hold on an
  exercise address, no tour over it, Save-Data, skew told apart from a
  failed line.
- `tests/node/boot-preload.test.mjs`: every script the parser waits for is
  preloaded, in order, after the CSP; the lazy runtime is neither run nor
  preloaded.
- `tests/node/bundle-routes.test.mjs`: no browser test routes a member's own
  address (which never fires now and would pass holding nothing).
- `tests/node/perf-budget.test.mjs`: the line's constants, the median, what
  counts as first-load JavaScript, the gate's verdicts, the job summary, the
  server.
- `tests/runtime-gate.spec.js` also holds the finder's button before the
  runtime, its wait, its failure and skew words, the one wait shared with an
  exercise, the `#tipo-de-voz` address without a tour over it; the report
  control drawn whole, its wait, failure and skew, its fetch after the
  runtime and never for Save-Data before a press, and a press once it has
  come still dropping a finder that waits; the Spanish catalog lines
  before the runtime and the Spanish steps after it.
  `tests/node/exercise-catalog.test.mjs` holds the catalog file to the locale
  file, and `tests/node/report-entry.test.mjs` the control's rules to the
  dialog's.
- Mutants in `qa/mutate.mjs` (sets `lint` and `boot`): BB1-BB12, RL1-RL11,
  EC1-EC3, PB1-PB4, PS1-PS2, BH1-BH5, MR1-MR3, D89-D124. A browser mutant that edits a
  bundle member rebuilds the bundles before its tests and after (`needsRebuild`),
  and so does the macOS WebKit check that runs SL1 on its own
  (`qa/check-safari-selector.sh`, through `plantMutant`).
- CI: the `perf-budget` job in `.github/workflows/quality.yml`.
