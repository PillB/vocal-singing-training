# Release ledger — 2026-11-26

## Pitch check: a dropout keeps its time in the vibrato fit — 2026-12-15

Branch `claude/project-thread-ujyu0f` (PR #120), on `eb60b57`. Found by
Codex's review of the group-7 tip (PR #123, comment 4925189928). Design
record: [docs/74](74-PITCH-CHECK.md) section 3, section 6, section 8 (15) and
section 11 (round 7). Not deployed; re-merged into group 7's tip.

| Field | Entry |
| --- | --- |
| Screen / mode | The pitch check's notes; s9, the scale steps and hum targets (`pzNoteFeed`, the same `measureNote`). No screen changes. |
| Evidence | The review's trace reproduced: 527 ms, 30 c sharp, ±100 c at 5.5 Hz, seven 17 ms frames unvoiced (8, 9, 18–20, 26, 28) read 57.7 c on `eb60b57`, 41.6 c on main. |
| Impact | A short note with dropouts could be stored tens of cents off by the round-6 fit (p95 25 c, up to 65 c on 527 ms notes with a ±100 c vibrato and seven dropouts), enough to flip the 50 c criterion. |
| Root cause | The fit timed each reading by summing only the voiced readings' frame times, so a dropout was cut out of the time axis. A pattern's cut (`runsOf`) and s9's feed set the unvoiced frames aside before `measureNote`, so the time was lost there too. |
| Fix | `voicedOf` times each reading at its end on the note's clock, unvoiced frames included, without counting them as voiced; `scoreTrial` stamps a pattern's samples (`stampTimes`) before the cut; `pzNoteFeed` keeps a pitchless frame once the note began. The voiced-time floors and the taper's two cycles count voiced time only; the taper keeps its voiced-time window. |
| Rejected routes | Real time in `measureNote` only (patterns and s9 lose the time before it); unvoiced samples kept inside a pattern's runs (the step finder and merge read every sample's pitch); the taper at clock times (p95 19.5 against 18.8 c with 30 of 90 frames dropped). |
| Failed hypotheses | None this round: the review's mechanism held on the first check. |
| Tests | `tests/node/pitch-check-short-notes.test.mjs` 4 new (8 in all): the review's trace at 30 c and 200 dropout placements within 0.5 c; 100 patterns with dropouts, every note within 0.5 c; 238 ms sung across 374 ms too short, a 408 ms central half stretched to 680 ms still fitted; s9's feed stores the review's trace at 30 c. `npm run test:core` 3477 pass, 0 fail; lint pass. |
| Negative controls | PK36 (dropout time cut out), PK37 (a pattern timed after its cut: 352 of 400 notes over 0.5 c), PK38 (dropout time counted as voiced), PK39 (the taper's two cycles on the stretched span: 4–16 c off), PK40 (s9's feed drops a dropout's frames), PK41 (a pattern's stamps ignored): killed; set `pitchcheck` 38 of 38 killed. |
| Trade-offs | None measured on notes without dropouts (identical readings); a long single note with many dropouts keeps main's taper error (p95 11.5 c at 15 of 90 frames dropped with a ±100 c vibrato). |
| Remaining gate | Long notes with dropouts could move to the fit, but a real vibrato drifts over two or more cycles: a follow-up with its own evidence. Validity still needs Pablo's pilot. |

## Pitch check: a pattern note's vibrato fitted out — 2026-12-15

Branch `claude/project-thread-ujyu0f`, from main `4b3ed34`. Found by group 6's
gate (run 49461408840, browser (5)); group 6 does not touch the check. Design
record: [docs/74](74-PITCH-CHECK.md) section 3, section 8 (14) and section 11
(round 6). Not deployed; the PR joins the merge train after #110.

| Field | Entry |
| --- | --- |
| Screen / mode | The pitch check's pattern notes; s9, the scale steps and hum targets (the same `measureNote`). No screen changes. |
| Evidence | `tests/pitch-check.spec.js`: a note sung 60 c off stored at 63.3 c (3 c bound). The trace's record: frames 26 ms on average, `slowShare` 0, 522 ms voiced, 5 c spread. |
| Impact | On a busy or janky device a pattern note's stored cents carried up to 5 c of vibrato phase error at ±10 c, and up to 22 c at ±100 c on any device. |
| Root cause | A pattern note's centre was the plain mean of its central half, about 1.4 cycles of a 5.5 Hz vibrato: off by up to A·\|sin(πfT)\|/(πfT) by phase, more when uneven frames bunch the readings at one phase. |
| Fix | `shortCentre` in `js/pitch-check.js`: the least-squares centre of a sinusoid fitted through the readings at their frame times, for the best rate in 3.5–9 Hz; the plain mean when the best rate is at an edge of that range or there are under 6 readings. |
| Rejected routes | Loosening the test to 5 c or requiring 60 frames a second in its precondition (the product would keep the error); weighting readings by frame time (12 % → 7 % of draws over 3 c); the central half by time (no better on vibrato). |
| Failed hypotheses | The next note's onset leaking into the note under CI load: the record's full 522 ms voiced and 5 c spread rule it out. |
| Tests | `tests/node/pitch-check-short-notes.test.mjs` (4; red on main: 54 of 1200 notes over 3 c, a ±100 c vibrato 22 c off). The spec's 3 c test under two CPU burners and four workers, alternating: main over 3 c in 3 of 19 verified runs, the fix in 0 of 33. `npm run test:core` 3473 pass, 0 fail; lint pass; pitch-check and pitch-notes specs 10 of 10. |
| Negative controls | PK32 (the plain mean), PK33 (a fit at the edge of the range taken), PK34 (a fit on 4 readings), PK35 (readings timed at the middle of their frame): killed; set `pitchcheck` 32 of 32 killed. |
| Trade-offs | Noise with no vibrato: the centre's random error 1–3 % larger; the synthetic retest's MDC95 17.5 → 17.6 c (the app keeps 18). A check stored before and one after are compared as they are (up to about 3 c of mean error for a ±50 c vibrato, under the MDC). |
| Remaining gate | A note whose pitch drifts across it, read on uneven frames, can still be 4 c off (the central half is chosen by count). Validity still needs Pablo's pilot. |

## Unaided pitch check and uncensored pitch notes — 2026-12-07

Branch `claude/project-thread-ujyu0f` (thread 7 of the 2026-12-07 plan), from
main `1421c88`, merged with `a0510fe` and with `eb55f1a` (2026-12-14: #76's
bundles, the new detector). Design record: [docs/74](74-PITCH-CHECK.md). Not
deployed; the PR joins the merge train (group 5).

| Field | Entry |
| --- | --- |
| Screen / mode | Historial card and dialog "Chequeo de afinación" (new); s9 pitchMatch, s10/s16 scaleSteps, s7 humTargets; score card of pitch exercises; Pro tip. |
| Evidence | s9/s10 with a synthetic singer 45–100 c off: on main no note locked, the take stored no pitch number and s9 waited on note 3 for ever (browser test red on main for that reason, mutant PU4). |
| Impact | The app could not show that anyone sings more in tune (critic gap 9); the learners most off pitch were invisible in their own data. |
| Root cause | The only stored pitch number was the gate's in-band median, which exists only for notes that lock inside ±35–40 c; every learning claim came from take scores sung with feedback on screen. Shared path: every mode on `NoteGate` + "advance on lock". |
| Fix | A 3-minute SSAP-style check with no feedback (5 voice-model + 5 piano single pitches, 6 four-note patterns), target-blind per-note measurement, abstention, MDC-gated comparison, packed records (about 2 KB, 12 + baseline). s9/scales: a 5 s time-out from the first sung frame and every note stored as raw cents. The check alone drives the pitch score card's arrow and the Pro tip. After main's bundles: the record and its door (`js/pitch-check-entry.js`) in the first load, the dialog in the exercise runtime, fetched on a tap that comes before it through the app's one wait for the runtime (`whenRuntime`), with its own words (first load +6.4 KB gzip; on the merge of #108 and score integrity e9ea0c7, 3374–3384 ms ready against the tip's 3333–3358 ms on one machine, budget 3500). |
| Rejected routes | (a) Widen the gates to ±100 c: still a gate, still the target as a prior, and practice locks would mean nothing. (b) Score learning from take scores with a threshold: those takes are sung with help on screen. (c) Store traces: 40× the size for no outcome gain. |
| Failed hypotheses | Median of the central half (the SSAP's): up to 4.5 c vibrato bias on synthetic voices; replaced by the trimmed mean (1.7 c). Time split of patterns for three notes sung as four: shifted notes; now only segments long enough for two notes split. A check test failed under load ("short, 238 ms voiced"); raising the core's per-sample cap (100 → 200 ms) did not reach it, because the engine's `dtMs` already stops at 50 ms; the wall time (`wallDtMs`) did. Red-team: a 100 ms scoop into each note became a note of its own (one note stored 273 c off); glides under 250 ms now join the note they lead into. A ±50–100 c vibrato split notes on the raw line (up to 607 c off); steps are now found on a 180 ms running median, and three rules that changed no result were removed. On main's detector: a ±100 c vibrato read 6.3 c off a single note against a 6 c bound that had passed by phase (a plain mean leaks up to 9 c), fixed with a Hann-tapered mean (1.3 c at 8 phases); a note held half on each of two pitches was stored 6000 c off, fixed; the long-scoop test no longer reached the rule PK29 guards (the detector reads into the gaps between notes), given the trial that does. |
| Tests | tests/node/pitch-check.test.mjs (17), tests/node/pitch-check-robust.test.mjs (5: slow phones, scoops, vibrato at four phases), tests/node/pitch-check-focus.test.mjs (3), tests/pitch-check.spec.js (8, two with the device slowed to 14 and 7 frames a second, one with the runtime held, refused and served without the dialog), tests/pitch-notes.spec.js (2), the state-machine atlas (P14, M7): Chromium 1243 headless (Playwright 1.61.1), Node 22. `npm run test:core` 3450 pass, 0 fail on the merge of #108 and score integrity; first-load budget pass. |
| Negative controls | 28 Node mutants (PK1–PK31; PK23, PK24 and PK28 retired with the rules they guarded) and 20 browser mutants (PU1–PU20) in `qa/mutants/pitch-check.mjs`, all killed locally on main eb55f1a merged and again on the merge of #108 and score integrity e9ea0c7; sets `pitchcheck` (node-mutation job) and `pitchcheckui` (mutation matrix). |
| Trade-offs | docs/74 section 8: shortened SSAP, synthetic voice model, synthetic (provisional) MDC95 18 c (retest 17.5 c on main's detector), mean instead of median and tapered on single notes, abstention over imputation, processed input recorded not refused, bleed flagged not cleaned, 5 s time-out, retest familiarity, slow devices (under 11 readings a second) abstain, the dialog off the first load (an early tap waits for the runtime). |
| Remaining gate | Validity and the real MDC need Pablo's pilot (docs/74 section 10). Real microphones, phones and rooms untested; known limits stated in docs/74 section 3: scoops of 250–300 ms and a fast ±100 c vibrato over a one-semitone step can move a pattern note to a neighbour's target. The CI rate for `pitchcheck` is a local estimate until its first job is timed. |

## 2026-12-07 — The voice-type finder learns from people a teacher placed

Source: branch `claude/project-thread-nai3o7` on merge group 3's tip (`82d3807`,
after #68 merged in group 2).
Request: "use them [the open voice datasets] to have a first autodetection and
later when users correct or give feedback ... readjust/retrain/improve the
system automatically in real time", with "antibot techniques like invisible
fields" and "sanity checks before including a correction"; Pablo chose
"Everyone, retune in real time".

What changed: under a result the test has just measured, an adult whose
voice is not changing and whose statistics leave is asked which type a
teacher gave them. `finder_label` carries the type, who said it, before or
after the result, five notes at half a semitone and two durations. The
worker (`workers/entitlements/src/voice-calibration.js`, schema 11) keeps one
label per browser once it passes the gates of docs/66 §17, and moves each type's anchors by a
weighted median shrunk toward the literature, never more than three
semitones. The ingest's POST works them out at most every five minutes; the
public `GET /v1/voice-type/calibration` reads one row and writes nothing; the
page takes served anchors only inside the same three semitones. VocalSet
(CC BY 4.0) replays through the real detector by range requests on the 6 GB
archive: 17 of 19 typed singers listed, 11 first, both basses missed because
the sheet's lowest male note is about C3. Long form: docs/66 §17.

Routes compared: (1) batch retraining with human review: rejected by the
request; its safety is kept by bounding any batch in advance; (2) a model
over cue weights: rejected until labels per type allow a held-out set; (3)
working the anchors out on the public GET: built, then refused by the route
probe's no-write rule and moved to the ingest. Trade-offs: about twelve
minutes from a label to a page; a population more than three semitones from
the literature is learned only up to three; the honeypot stops only
form-filling scripts; a family device holds only its latest person's label.

Negative controls: worker 22 tests and VTY51 to VTY88 (all killed; VTY84 to
VTY88 cover the POST-side working-out); page 11 tests in the teacher block,
VF48 to VF65 (all killed; VF49, VF50, VF54 and VF62 pair guards that back
each other up, each single one being equivalent); client calibrate VTY76 to
VTY83; `tests/node/voice-label-privacy.test.mjs` fails a sent field the
privacy page does not name. Red-team: malformed labels (table of reasons),
state (a language switch dropped the chosen type; fixed, VF63), accessibility
(labelled select and group, described error that clears once fixed (VF64),
focused thanks, a hidden field out of tab order and tree), numerical (stored
weights, median breakdown, trust bound), integration (route probe, atlas,
tracking plan, sweep, forget). The rebase found a shared-path cost: with
`voice_labels`, fourteen backlogged tables cost 43 of D1's 50 queries a run
(45 from the admin's route); a table's later chunks now go in one batch, which
D1 counts as one query, so 29 and 31 (HK29, HK30; DA18 and HK15 re-planted).
CI's contracts step went over half its time with the new mutants; `voicetype`
now runs as its own `node-mutation` entry.
Not deployed: the live worker drops the label
and 404s the route until the redeploy, and the page keeps the literature.
## 2026-12-07 — Study and consent kit (no product code)

Source: main `1421c88`. Gap: no learner, teacher or phone has measured the app
(critic gap 4); no consent, retention or labelling rule existed for the
recordings a pilot needs. Added [docs/study/](study/README.md) (wave 0
protocol and sheet, consent form es/en, Gebru datasheet, teacher rubric,
labelling guide, subgroup list), the pilot protocol
[docs/69](69-PILOT-PROTOCOL.md) (68 is taken by PR #73) with a validator, and
`qa/eval/` agreement statistics, randomisation and checkers. Oracles are
external: Shrout & Fleiss 1979 (ICC(2,1) .29, interval [.019, .76]),
statsmodels/pingouin/scipy fixtures, Bland & Altman 1986, printed F/t tables.
First outside check of a scorer ([PESnQ](study/pesnq-check.md), pre-registered
before the run): the app's in-zone share against 5 judges' mean overall rating
is r = -0.01 (95 % CI -0.45 to 0.43) while the judges agree at mean pairwise
r = 0.82, the paper's figure: below one judge. Root cause, found after the
run: the singers sang unaccompanied in their own key (16 of 20 more than a
semitone from the reference), which an absolute target scores as wrong. Post
hoc only, with each singer's key removed: r = 0.86 (0.67 to 0.94), a
hypothesis for the pilot's labelled clips, not a result.
Consent: Pablo approved the form on 7 Dec and asked to leave it inactive while
testing; one switch (`consent.status` in the wave 0 protocol) now governs it,
wave 0 sheets take a spoken OK and stay anonymous until it is on, and a test
keeps the switch and the form's status line in step.
Mutation set `study` (ST1-ST56, `qa/eval/mutate-study.mjs`) runs inside
`test:core` on temporary copies. Found and fixed in the harness itself: a
nested `node --test` inherits `NODE_TEST_CONTEXT` and exits 0, so every
mutant "survived" until the child's environment dropped it; a self-check
test now plants a red child run. Red-team record (five passes, four legibility passes, root causes, drift):
[docs/study/red-team-2026-12-07.md](study/red-team-2026-12-07.md). Found and
fixed there: singer codes leaking through the result file's paths, unsupported
"Singaporean"/"studio" wording, no read-aloud or take-home offer on the consent
form, *tú* in the wave 0 script. Trade-offs and remaining human gates
(counsel, Pablo's sessions, teachers, the pitch check of thread 7) are in
[docs/study/README.md](study/README.md). Shared paths touched: this ledger only.

## Libro de Reclamaciones — 2026-12-07

Branch `claude/project-thread-xiyh5p` adds the virtual complaints book Peru
requires of a provider that sells online ([docs/70](70-LIBRO-DE-RECLAMACIONES.md)).
It is built and off: filing needs the provider's details, the
`COMPLAINTS_KEY` secret and an email provider, which only the owner can give.

| Target / oracle | Observed result and evidence |
| --- | --- |
| Worker contract | `complaints.test.mjs` LR1–LR23 green on a real SQLite through the router; whole worker and Node suites green (`npm run test:core`). |
| Mutation | 23 worker mutants (ledger set, under 0.7 s each) and 17 page/admin mutants (`libro` set) killed, plus UL61 in `lang`. The first print mutant survived because the form is already hidden on the result step (an equivalent mutant); it was replaced by one the print test can see. |
| Browser | `tests/libro.spec.js` LRP1–LRP10 green against the worker's own `handleRequest`; the specs touched by the footer, Pro window, privacy, terms, guide and admin changes rerun. |
| Observed root causes found while building | An emailed answer sealed after sending could reach the consumer and never be recorded (fixed, LR22); a second answer by email was sent before being refused (fixed, LR16); the English form left half a sentence in Spanish (fixed, LRP7); the document line printed "Pasaporte / CE"; the form could mail any stranger's inbox a copy of every Hoja filed with it (capped at three a day, LR23). |
| Shared-path regressions | The privacy page's "named above/below" pointer check read only the first link to the recipient list; it now checks every one, and the new paragraph is held to it. The "English" link lookup on side pages was made exact. |
| Simulated source drift | The page's provider block against the worker's vars, and the page's legends against the worker's (`libro-config.test.mjs`, LC2, LC3). |

## 2026-12-07 — Payment reconciliation and revenue from the server

Source: main `1421c88`. Evidence: the November quality audit's asks 4 and 5.
Nothing pulled from Creem or Mercado Pago, so a dropped webhook was invisible
by construction, and the only revenue signal was the browser's own
`pro_paid_first` event.

What changed: a second cron (09:47 UTC) reads both providers' subscriptions
and transactions, replays them through the webhook's own mapping on an
in-memory copy, and writes a finding where the customer's answer or the
subscription's state would change; a day later it turns the health probe
503 and the health-ping issue names the remedy. The same read writes one
append-only `revenue_events` row per charge, refund and chargeback, and
`GET /v1/admin/revenue` reports money, refund rate, trial-to-paid cohorts
and churn with their intervals. Design, routes rejected and trade-offs:
[docs/68](68-PAYMENT-RECONCILIATION-AND-REVENUE.md). VG-150 and VG-151
closed, VG-152 (no admin panel for either) opened.

Verified here: the worker suite, the health-ping suite, lint, and 27 new
mutants killed (REC1–REC17, REV1–REV8, HP1, HP2). Not verified: any call to the
live provider APIs. Gate before payments open: deploy, run
`POST /v1/admin/reconcile` once with real keys and read its `errors`
([docs/53](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md)).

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

## 2026-11-30 — Clase 2: six lessons on one four-step frame

Design record: [docs/65](65-CLASS-2-INTERMEDIATE.md). Six lesson modes (scale
on M and M to MA, melody memory, your note in the chord, harmony line, I to
A, twang with Ney and Hey) share `js/modes/class-kit.js`: listen, together,
on your own, how was it. Only step 3 is measured; the effort answer is asked
in step 4 and never scored. No copy claims closure, subglottal pressure,
epilaryngeal narrowing or the soft palate.

Alternatives compared before execution: one generic "lesson" mode driven by
data (rejected: the six measures differ in kind, pitch intervals against
spectral balance against formants, and a data-driven mode would hide each
measure's controls); one mode per exercise with no shared frame (rejected:
the four steps, Stop, language and bleed rules would drift six ways, which
is what the review then found); a shared controller with each lesson's pure
logic exposed for node tests (chosen).

Root causes observed this round, each with a test and a mutant:
- A cut demo read "done" once its planned end passed, so every lesson could
  move on over a demo never heard. Six modes had grown six local latches;
  the kit's `planState` now keeps a cut and the local copies were removed
  (their mutants survived as equivalent once the kit latched, so the
  defect is now planted in the kit and killed by each lesson's own test).
- Stop left Next and Replay live under the review (the lesson stays live
  to draw it). `selfRatePatch`, which every lesson calls at Stop, now stops
  the lesson.
- The app's own tuning readouts kept showing cents and "go up" in the
  measured step, and through a speaker named the piano as the learner. A
  panel class hides them in step 3 only.
- The effort advice is written on a tap outside any recording, so no
  language switch, live or at Stop, could relabel it.
- On a phone on its side the strip took three rows and the visualiser's
  120 px floor letterboxed the lanes; result rows left them about 30 px.
- Test-harness root causes, not app defects: an orphaned http.server on a
  reused port served a deleted mutation copy, so every browser mutant
  "survived" (fresh ports per run); a Playwright click scrolls the page, so
  desktop screenshots showed the strip under the sticky header while a tap
  does not; a language test raced the first result repaint (it now waits for
  the result key).

A fifth red-team round (five lenses over the frame and the six lessons, 19
findings, 16 confirmed, each fix reviewed by a second agent) found:
- Twang's vowel check missed a spread /i/ from C4 up: its F1 sits under the
  1.8·F0 line and is never read. The first fix, an F2-rise line, passed its
  test only on ideal formant numbers; through the app's own LPC, which reads
  formants near a harmonic at C4 (a step of about 11 %), twang's /e/ read a
  bigger F2 rise than the /i/. Root cause of the miss: a test that fed the
  rule numbers instead of running the reader. The rule is now an F1 line
  (most of the take's F1 under 1.8·F0 after a neutral over it), and the
  node test runs `resonanceKit.formants` on synthesised audio.
- I to A credited an opening read only from the spectral balance while
  automatic gain evened the level, so an I that only faded could pass. Such a
  breath is now "not readable", neither credited nor a miss.
- Chord hold, harmony and I to A recorded mixed-language pairs (a piece in
  the page's language inside the English half), so a switch after Stop left
  "notas 1 y 2" in English. Every text is now built whole per language.
- A cut guide in chord hold's step 2 stalled with no word; the cue and the
  header now say so, and so do they when the piano never sounded.
- At 568x320 the strip ran under the two-row Detener rail; it is now capped
  above the rail (`--coach-max`), scrolls as one, and has no list scrolling
  inside it.

CI on the pull request then found two things the local runs could not:
- Root cause, font: the 568x320 twang test measured the title at 65 px here
  and 33 px in CI. Local `system-ui` is Inter; the Ubuntu runner draws it in
  DejaVu Sans, which is wider. Reproduced here with a fontconfig file that
  maps `system-ui` to DejaVu Sans (32 px, a bare "T..."). The strip under
  640 px wide on its side now leaves the name to the top bar (CB32), and the
  landscape suites were run in both fonts.
- Root cause, time: Safari layout shard 1 holds phone-fit's catalogue-wide
  tests, which open every exercise. It ran 9.9 of its 10-minute guard on
  main and 47 s in shard 2, so six more lessons took it over (49 of 79 done
  at the guard). The guard is now 15 minutes, inside the job's 20; the shards
  stay unbalanced, which is a follow-up.

CI on ba0571e stopped the lessonsui mutation job at its baseline: the I to A
lesson's "Another pass" button measured 43.999996 px against a strict
`< 44`. Root cause, measurement: CSS gives it 44 px; the hover lift
(`.btn:hover`, translateY) left on it by the pointer is read back through a
float32 transform, the noise `tests/helpers/tap-floor.js` already documents
(CI red on be702cf). The M scales and I to A specs, and melody memory's
rate check, now compare against that helper's floor, whose own tests fail a
real 43 or 43.5 px control.

CI on ba0571e then stopped browser shard 2 at its 35-minute guard, with
135 tests not run and one failure:
- Root cause, time: Playwright splits shards by test count, and the
  audio-timed specs (exercise-viz*, the class lessons, marketing-claims) sit
  together. Shard 2 of 4 already ran 30 of its 35 minutes on main. From
  that run's logs, six shards put the heaviest at about 26 minutes of tests
  and the rest at 8 to 19, so the gate now runs six.
- Root cause, frame rate: melody memory's early turn timed the singing
  under the starting note with the engine's `dtMs`, which it caps at 50 ms a
  frame for the signal features. On a busy runner, or a slow phone, at 5
  frames a second that is a quarter of the time the note sounds, and a
  learner who came in early was judged. The lessons now time singing
  against the reference on the frames' wall time (`frameSec`, at most
  0.25 s a frame; LK16, LK17), with a test at 5 frames a second (MMB11). The
  synthetic early singer now comes in on the audio clock, not when a frame
  notices the starting note. Measuring this found that step 1's "just
  listen" hint cannot show in practice (docs/65, trade-off 14).

CI on 9143909 failed once in browser shard 1, at
`tests/checkout-link-owner.spec.js` ("a session refused (401) ... Ana's
purchase reaches her"): the owner stayed null.
- Root cause, checkout race: on a load, billing's stored claim (`/v1/claim`)
  and the account's `/v1/me` run side by side, and only `/v1/me`'s answer
  looked for a paid licence to link (`adopt()`). A claim that answered second
  left the purchase off the account until another load. Proven on main with
  the claim held 0.4 s: 4 runs of 4. CI met it by chance, about one run in
  eight. Fix: `js/account.js` hears every licence that lands
  (`watchLandedLicence`, later replaced by #69's `watchLandedLicences`, see
  below) and links it once the account has answered for the session (B322,
  B323). When the account's own checkout reference is still
  pending (VG-83), that reference goes first, so one purchase is one
  request (B324).
- Round three, a review of that fix (three reviewers, each finding retried by
  a skeptic), confirmed two gaps and refuted one:
  - A pending reference of another purchase of Ana's kept the licence that
    landed from being linked (B325). The licence is now linked by id once her
    references have been retried.
  - A sign-out in another tab did not stop this tab's claim. Its return page
    kept retrying for about 17 s, stored the buyer's licence, and linked it to
    whoever this tab followed next; the race fix made that link immediate.
    `js/billing.js` now hears the stored claim being dropped in another tab
    and stops its own (B326). A refused session drops nothing, so its claim
    goes on (VG-88, control, B327).

CI on 58506d4 failed the account mutation set: B129 (the return page's
"the claim landed, link again now" removed) survived.
- Root cause: two places now link at once when a claim lands, the return
  page from the claim's promise and `js/account.js` from the licence landing,
  and B129 ran against `tests/checkout-bound.spec.js` alone, where the
  account's path covers it. Removing the return page's ask was tried and
  failed `tests/checkout-link-retry.spec.js` ("with every write refused"):
  with storage refused no licence lands for the account to hear, so the
  return page's ask is the only one at once. Both stay; B129 now runs
  against that test and B129b against the load path (no return page) in
  `tests/checkout-link-owner.spec.js`, and each is killed.

PR #69 (deploy safety) reached main first with its own fix for the same
race: `js/account.js` hears each licence billing stores
(`watchLandedLicences`, through `VTBilling.onChange`), retries the
account's pending references, then links the licence by id once, after the
account has answered. Merging main into this branch kept #69's version, the
one already on main, and dropped this branch's `watchLandedLicence`: two
listeners would link one purchase twice. #69's B129 (the same test as here),
B322, B323 and B324 replace this branch's rows of those numbers, and B129b
is gone with the code it pointed at. What #69 did not have stays: the
other-tab sign-out stop in `js/billing.js` (B326, control B327), and the
round-three tests in `tests/checkout-link-owner.spec.js`, which now run on
#69's code; B325 (the licence linked by id after the references are
retried) is re-anchored on #69's line. The test file keeps both branches'
cases: #69's two (a licence that lands after the account answered; one the
account already names), this branch's refused-session control and its three
round-three cases.

A review of 58506d4 (RV58, two reviewers, each finding retried by a
skeptic) confirmed that the new 5 frames a second test failed on about half
its runs: half of the level-1 phrases come back to their first note, and
the rushed singer was then off the starting note for one frame only. The
singer now holds its second note, so it is off the starting note from 0.3
to 0.9 s on every phrase (10 of 10 runs). It also confirmed that the scored
counts are still frame-rate bound (docs/65, trade-off 15).
  - Refuted: a second link per purchase on the return page. It reproduced
    only on the first version, and the test that caught it now checks the
    whole outcome (no link by id), not the last request.
- Known gaps, not changed here:
  - A claim that lands before a `/v1/me` that refuses the session (401):
    `forget()` clears the anonymous licence, and nothing re-claims it. This
    was already so on main. The fix belongs in `forget()`/`refused()`, which
    PR #66 rewrites, so it follows that merge.
  - With PR #66's licence storage listener, each signed-in tab sends its own
    link for a licence one tab claimed: redundant requests, the worker
    answers them idempotently.

CI on 2c6ab6e failed browser shard 3 (DejaVu Sans): on a 375x629 phone
chord hold's lesson strip grew from 127 to 316 px at Empezar and Detener ended
0.3 px under the page.
- Root cause: the stage's relief during a take gives way by hiding the cue
  (`#mode-cue`), and class lessons hide that cue and keep their own strip, so
  the relief had nothing to give.
- Fix: `relieveLessonStrip` caps a class lesson's strip by Detener's
  overhang (never under 96 px) and the strip scrolls inside itself
  (docs/58). Tests grow the strip by 300 px at Empezar in six lessons, so
  they fail in any font, with a tall-page control; PH22 to PH25 are killed,
  and PH5 and PH6 were re-anchored on the new `stopOverhang`.
- Shared path: `applyStageRelief` and the rail observer's
  `reliefDueMidTake` run for every pitch exercise; the cue's relief is
  unchanged and is still tried first.

CI on 016fd1b cancelled the lessonsui mutation job at its 30 minutes (it
had been cancelled the same way on 2c6ab6e, read then as superseded).
- Root cause: 118 browser mutants judged by 73 distinct commands; the green
  baselines alone took 21.6 minutes and 45 mutants were judged. The repo's
  own rule for a set that outgrows its job (a11y, boot, billing's six) is to
  split it.
- Fix: three sets by lesson file (the kit 41, scale with melody memory and
  chord hold 34, harmony with I to A and twang 43), each estimated at 13 to
  16 of its 30 minutes from that run's rates. A new test in
  `tests/node/mutation-matrix.test.mjs` estimates each class-lesson set and
  fails one over 25 minutes; L74 (the new sets left out of the matrix) and
  L75 (three lessons back in the kit's set) are killed.
- Also found while merging main (#69): `tests/checkout-link-retry.spec.js`
  "signing in with Google links it at once" read `linked` the moment the
  link arrived, before its answer was signed, and failed 1 run in 5 on a
  busy machine. It now waits for it (24 of 24 under load). The test is
  older than this PR; nothing in the app changed.

Shared-path regressions checked: the catalog-wide suites (all flows, exercise
features, language red-team, phone fit, full journey, usage calendar,
catalog design and regression, daily loop, skill discovery) and the Clase 2
month journey, which walks Inicio, Plan, Historial and Tu camino after each
of the 27 lesson steps and reads a second tab that was never reloaded.

Simulated source drift: each lesson's thresholds were moved by their mutants
(LK, CS, CR, CB, CJ and the per-lesson rows in docs/65 §10); a drifted
constant or a dropped guard turns its test red. Five red-team lenses per
lesson (science and method, state machine, tests and mutants, UX at 360×740,
740×360 and 1280×800, integration) and four aesthetic passes (phone, phone
on its side, desktop, both languages) were run by independent reviewers.

Unverified: real microphones, rooms, phones and voices (every threshold was
checked with synthetic singers and a simulated speaker); WebKit; Bluetooth
latency beyond the node model. The worker was not changed or redeployed.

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

## 2026-12-07 — VG-110: a purchase claimed while a paid licence is held

Source baseline: main 1421c88 (unchanged since 2026-12-01). Evidence method:
browser cases in `tests/late-claim-held-licence.spec.js` against a stand-in
worker at the shipped host (real CSP, tokens signed with a throwaway key),
run on main first: 20 of the first 24 red, the 4 green being controls
(malformed held storage, and a record past its claim window left alone).

Diagnosis. `resumePendingClaim` wrote a waiting checkout "superseded" whenever
any licence verified, so a buyer with no account who held a cancelled or older
licence never got the new purchase once the webhook missed the return page's
17 s (always, on Mercado Pago). The mirror was live on main as well: a claim
that landed on the return page replaced the paid licence held.

Rejected routes. Deleting the shortcut alone (the held licence is lost
instead). The registry's first rule, keep whichever outlasts (one slot still
loses one: a cancelled year kept over a renewing month runs out while the
month is paid). Chosen: keep every claimed paid licence, one in use and the
others' ids held aside, asked about when the one in use ends. Expert check:
the shape of StoreKit 2's `currentEntitlements` and of server-side account
resolution here (`resolveEntitlement` already reports the longest access
across linked records): an entitlement is the union of purchases, not the
latest one.

Trade-offs: held ids are bearer keys stored beside the one in use (never
exported); up to four extra `/v1/license` calls when the licence in use ends;
a fifth held licence drops the oldest; offline at that moment means no Pro
until the worker answers for a held one; a waiting Mercado Pago one-off
checkout beside a held licence spends the claim budget on each visit for its
7 days, as a pending one always did. Not done: telling a buyer who paid twice
that they did (VG-112).

Red team, five passes. Malformed input: non-list, non-JSON, wrong-shape,
repeated and over-long held lists; a claim answer signed by another key no
longer drops the licence in use (it did on main). Races: a sign-out during
the claimed licence's signature check stored it on main; a licence another
tab stored during that check was overwritten on main; both now tested with
the checks held at a gate. Accessibility: no screen or copy changed; the
claim toasts and status lines were re-run (claim-final-answer, pricing
specs). Numerical: ranking with a missing `periodEnd` falls back to `exp`;
ties go to the newer claim. Integration and privacy: promise-guard registries
name the new key and reader; the account links held ids when it answers,
stops holding one once it has linked it, keeps them when it answers
"nothing" (that ends only the licence in use), and a sign-out forgets them;
held ids stay out of the progress export.

Results: 26 of 26 cases, 104 of 104 over four repeats; mutants B340 to B361,
a browser set of their own (`held`, in the CI matrix: in `checkout` they would
have taken that job from about 18 of its 30 minutes to about 24), all killed
by `node qa/mutate.mjs held` at 6.6 s each (three first survived because their tests passed for another
reason: a poll that read the log before the last request, and two account
cases where the page took the held licence up itself; each test was
tightened, not the mutant dropped; the one equivalent mutant found, a session
guard adopt() can never reach, was removed with its dead check); 46 billing
and account spec files, 694 passed with the 2 reviewed skips (an earlier run
had one pricing-dialog case fail once under three workers; it passed 10 of 10
alone and in this run, and involves no licence); `npm run test:core` 1675
tests, 0 failed, the four known payment TODOs. Unverified: hosted CI on the PR head, a real webhook
from Creem or Mercado Pago, and physical devices.

Round two, after merging main (#69, which links a paid licence that lands
after the account has answered). Shared-path regression the merge exposed:
#69 links the licence in use as it lands, but a late claim that is held aside
(the licence in use outlasts it) was linked only when the account next
answered, so a sign-out before the next load forgot it unlinked. Now every
change the page hears, once the account has answered, sends the ids held aside
to be linked, each once per page (the pending-link list asks again on its own
steps). The new cases also found a second gap: `VTLicense.adopt()` (the
account's own token, or a refreshed one) wrote the licence in use without
dropping that id from the held list, so a licence the account names stayed
held aside as well; adopt() now goes through the same `useLicence()` as a
claim. Rejected: linking from js/license.js when it holds a claim aside (the
licence module would then need the session; account.js already owns links);
skipping ids whose link is in flight (`linkCheckout()` already shares one
request between identical bodies, and a test of that race could only count
requests that #69's retry also sends, so it would have been brittle).
Trade-off: an id held aside is sent at most once per page by this path, and
then rides the pending-link retries; a page that stays open past all of them
waits for the next load. Simulated drift: a checkout claimed on load while the
account's answer is held back (the account's answer cannot tidy up what the
claim did), and an account that names a longer licence of its own while
linking the purchase. Results: 29 of 29 cases; B362 to B365 added, and B357,
B360 and B364 first survived (the new adopt() step tidied up B357 and B360
before their tests looked, and B364 as first written threw inside the change
listener, which billing swallows, so it changed nothing): each test now looks
before the account answers or covers an account that names another licence,
and B364 was rewritten to send; 26 of 26 killed by `node qa/mutate.mjs held`
at 6.2 s each; node suite 711 passed; the 46 billing and account spec files,
712 passed with the 2 reviewed skips. Not passed, and not counted: 42 cases of
skill-discovery-access.spec.js that run under WebKit and Firefox, which this
container does not have (blocked, so unverified here; CI runs them), and one
SP13 case in account-pro-states.spec.js that failed once under load and passed
35 of 35 after. Its root cause is on main, not in this diff (js/app.js is
untouched): the Pro dialog paints its status line once, and "your trial
ended" needs the account's sign-in methods, which are asked for only once the
page is idle. Opened before they answer, the dialog says "Plan gratis" and is
not repainted when they do: holding /v1/auth/methods back by 2 s fails SP13
every time. Left for its own change.

Round three, merging #66 (tabs that follow each other: QA-88, XT-1, XT-6,
RT4-XT-1) for the group 2 merge. Both behaviours kept, one licence module:
#66's `keep()` stores a checked token and VG-110's `useLicence()` makes it the
one in use and drops its id from the held list, so `useLicence()` now also
bumps #66's `checks` and sets `heldToken`, and `keep()` goes through it.
`clear(options)` is #66's `write(null)` and `drop()` plus VG-110's held list;
`licenceGone()` drops quietly and tells the listeners once, after any held
licence is taken up. A claim is placed after both signature checks and one
sign-out check (RT3-XT-1 and VG-110's own race). Shared-path regressions the
merge would have made, each now tested and each with a mutant: a sign-out on
a page without js/license.js (#66 removes the licence key there) left the
held ids for the next person (B368); a session the worker refused (#66 keeps
an unlinked purchase in use, RT4-XT-1) wiped the held ids, purchases too
(B369); a tab taking up a held licence stored it over the licence another tab
stored meanwhile (B366, XT-6) or after another tab signed out (B367, XT-1).
Rejected: a storage listener for the held key (held ids are read from storage
each time, so there is nothing in memory to follow); asking about held ids on
a reload another tab set off (the check was unreachable, since reload() never
reaches init() with nothing stored, so it was removed rather than kept as a
dead branch). Trade-off: a held licence a tab was taking up when another tab
changed the licence waits for the next re-check. #66's mutants re-anchored on
the merged code: B202, SY75, SY83, SY86, SY87, SY91, SY102, SY103 and SY104,
all killed (the syncing set, 117 of 117; B202 by checkout-link-owner, 3
cases red). Results on the rehearsal: 34 of 34 VG-110 cases, 68 of 68 over two
repeats; held mutants 30 of 30; #66's admin-follow, checkout-link-owner,
plan-follow and sync-shared-browser specs 70 of 70 with this spec; node suite
and lint pass.

Round four, from the group 2 tip's full CI: mutant B200 (the pricing set)
survived. Root cause: since round one a claim answered with a licence goes to
`adoptClaimed()`, which checks the sign-out itself after the signature checks
(B358), so the check B200 removes in `claimOutcome()` now guards only an
answer without a licence. Its test, from QA-91, watched only a licence that
lands after the sign-out, which the newer check stops. The line is not dead:
without it a claim answered 202 after a sign-out went on asking the worker
about the buyer's checkout for about 17 s and ended by showing the purchase as
still being checked. Two cases added to tests/checkout-link-owner.spec.js: the
claim held at the worker while Ana signs out asks nothing more once its 202
comes (red on B200: 2 asks, not 1), and a control that, with nobody signing
out, the same wait sees the claim ask again, so the first case cannot pass on
a claim that never retries. B200 renamed for what it now guards. Process miss
recorded: the local runs before the push covered the held and syncing sets
but not pricing, the other set that mutates js/license.js, and no earlier CI
run on the branch had finished it. Rejected: deleting the line as redundant
(the retry loop and the "checking" state above), and a cancellation check
before every ask (one more ask about a dropped checkout after a sign-out made
during the wait carries no session and changes nothing; left as is to keep
the group 2 change small).

## 2026-12-07 — Clase 2 audit round: five asks closed, one declined

An outside audit (docs/65 section 12) asked six things of the lessons. Pablo
kept one pull request with a review map (ask 6). The five others were built
each in its own copy and read by an independent skeptic who tried to refute
them.

Root causes found:
- The coach's weakest skill averaged every value from 1 to 5 as a rating, so
  a count (one filler word) could be named the weakest skill, and the
  learner's own ratings were averaged with the microphone's estimates.
  `weakestOf` now ranks only 1–5 scales, after 3 takes on 2 local days, and
  ranks the learner's and the microphone's apart, each named with its source.
- The formant reader behind I to A and twang had only been checked on
  synthetic voices. On the Hillenbrand et al. (1995) corpus the I to A fall
  holds, the 300 Hz gate holds, and the twang F1 line from C4 up stays
  unverified on real voices (docs/72).
- Three files escalated hoarseness three ways (three weeks, "a few weeks",
  "if it persists"). All now read four weeks (AAO-HNS, Stachler et al. 2018),
  and `tests/node/hoarseness-escalation.test.mjs` reads every file.
- A pain or hoarse tick in step 4 left the routine's next button live. The
  routine now stops on a rest card (docs/63).
- Step 3 had no read-aloud on purpose (a screen reader through the speaker is
  measured as the voice); a learner on headphones can now switch one on.
- The lessons sent no event of their own. `lesson_start` and
  `lesson_complete` now leave with the exercise id only.

Found while joining the four copies (WK11): a second take in the same open
was saved with the first take's count and effort answer. `clearTakeRatings`
put the sliders back to 3 but left the number fields and the effort answer,
and a mode's count only ever rises (`applyMetricPatches` keeps the larger),
so a silent take 2 of the harmony line was saved with take 1's 6 notes. The
counts and the answer are now cleared too; the new test in
`tests/finish-rating.spec.js` models both takes, and WK11 is killed.

Found by my own screenshots of the rest card, since the pain-stop ask's
skeptic never reported:
- At 360x740 its kicker and title could sit under the sticky header. Root
  cause: focus scrolled only to the button, and a few frames after the take
  stopped the stage grew from 557 to 748 px, so the page's scroll anchoring
  moved the page 191 px down and carried the card up. The card is now shown
  whole between the header and the screen's bottom, and the stage is watched
  while the card is up (`keepRestCardShown`).
- At 568x320 "I ticked it by mistake" fell under the stage. On a stage that
  short the card drops its repeat line.
- Tests: three sizes, each checking that the point on every part of the card
  hits that part (not the header, not outside the stage). LK70 to LK72 are
  killed; LK65 to LK69 cover the other ways on the card refuses and its ways
  out.
- Also: the strip-relief test's 300 px growth stopped working, because the
  read-aloud button's float now uses the same `::before` with a stronger
  selector. Its own premise check turned red, so no relief test passed
  silently; the growth now wins with `!important`, and PH22 to PH25 are killed
  again.

Shared paths: `clearTakeRatings` runs on every exercise's second take, not
only the lessons; the daily card c17 and the rest set's fallback changed
words; the analytics wire and the worker's allowlist gained two names. The
suites that read those paths are listed in docs/65 section 0, rows 13 to 16.

Deploy order: the worker before, or with, the site. Until the worker is
redeployed it drops both events as `unknown_event`, counted in the admin
page's "dropped" row. This pull request deploys nothing; the worker belongs
to another thread.

Merged with #68's head (05a5144: main, #66, #71, #77, #78 and the voice
finder) as group 2 of the tested merge plan. Root causes observed in the
merge, each with its test: a rating read the live game after #71 kept the
rated take's (the snapshot now carries `heardMs`; LK32); #68's exercise
review needed a row per lesson (s29 to s36, `trad`); the voice finder still
said three weeks of hoarseness (hoarseness-escalation); the contracts step
went over half its time with `voicetype` and `lessons` together (lessons
moved to node-mutation, L76). Shared-path regressions checked: the finder's
analytics names and the lessons' in one wire list; #66's B327 and B202
anchors; six shards kept with #66's reasons. Simulated source drift: a
rehearsal on #68's previous head found these four, plus two mutant anchors
#66 moved (B327, LK32) and an atlas key with no owner (`vt_cls_say_v1`), so
the fixes were written once and replayed here (docs/65 section 13).

## 2026-12-07 — issue60 (checkout race) and issue61 (portal authorisation)

Branch `claude/project-thread-omb5up`, base `main` `1421c88`. Both payment
release blockers reproduced red on that base before any fix, with independent
oracles (what leaves the worker for Creem, and who ends up holding what):

```text
CA1 two overlapping presses, one account: Creem asked 2 times (main) -> 1 (fix)
CA2 both checkouts paid: 2 subscriptions linked (main) -> 1 (fix)
CA3 two accounts at once: 2 checkouts on both (positive control, green on both)
BA1 another verified account holding a copied licence: portal 200, Creem asked (main) -> 403 payer_unverified, 0 calls (fix)
BA2 the payer linking afterwards: 409 (main) -> 200, Pro moved back with an audit row (fix)
```

Root causes. issue60: the checkout handler read "no open subscription" and
then asked Creem, with nothing held in between, so two requests both passed
the read; a per-account row taken atomically before the call (`INSERT ...
ON CONFLICT(account_id) DO NOTHING` on `checkout_attempts`, primary key on
the account) is the hold. issue61: one table answered two questions, who may
use Pro (a bearer licence, first come) and who may manage the payer's card
and invoices; billing authority is now its own table (`license_payers`),
written only from the provider-signed buyer address (kept as an HMAC,
`payer_evidence`) matched exactly to the account's own address, and only once
the account has proved that address (an emailed code, or Google on Gmail).

Routes compared before execution and rejected, with the reason an expert
would give: a Durable Object lock (a new binding and cost for what D1's single
writer and a primary key already give); a KV lock (eventually consistent, not
atomic); a browser-only debounce (another tab or device still races);
superseding a payable checkout (Creem has no API to expire one, so the first
page stays payable); trusting the checkout's opener as payer (a forwarded page
is paid by someone else, whose card the portal would show); folding address
aliases (dots and `+tags` are not the same mailbox everywhere); a Google
`email_verified` alone off Gmail (Google says it is not authoritative there);
an operator setting payers by hand (no proof, and it does not scale).

Trade-offs stated: one payable checkout per account, so a buyer who wants the
other plan or currency waits until Creem expires the first (VG-143; the owner
chose this over a second page and a refund on 2026-12-07); a gift keeps Pro with the account whose checkout was paid
and billing with the payer, who has no Manage button yet (VG-140); a Google
sign-in off Gmail needs one emailed code before billing (VG-142); aliases and
other addresses use Creem's own sign-in; the address fingerprint key derives
from the signing key until `LICENSE_ID_KEY` is set (VG-141); a request that
dies after taking the hold blocks that account's checkout for at most the
30-second lease (`checkout_pending`); a retry after a lost answer sends the
same `request_id` and body, but Creem does not document deduplication, so it
may keep an unreachable second page that nobody was ever given.

Shared paths checked: the webhook bind (`bindCheckoutRef`, CK3, CK4, CK12),
the currency checks (CK40, CK41), the sweep (open attempts and their
references are kept while payable, CK12d), housekeeping, the promise guards,
and twenty browser specs on the pricing, checkout, portal, console and
session paths.

Simulated source drift. SQL text of the hold changed: CA10 goes red with its
own diagnostic ("precondition: the webhook ran in that window") and CA11 red,
instead of passing without exercising the window. Creem sending the customer
as a bare id (no buyer address): the payment and Pro are kept, billing goes to
no one, the portal refuses with no call, and the new `payer_evidence_missing`
health flag tells the operator (BA15). A page older than the worker meets the
new 409 reasons as its generic "could not open" toast, never a navigation; a
page newer than the worker, or an unknown `recovery`, falls back to Creem's
sign-in wording.

Five red-team passes (attack, defence, retest). Malformed and adversarial
input: the browser naming a customer, an address or an account is ignored
(BA10); a bearer naming its own checkout beside another licence borrows no
proof (BA12). State and race: overlapping presses, a webhook inside the window
(CA10), an overtaken request's late answer (CA7), duplicate, inverted and late
events (CA12, CA13, CK4), concurrent claims (BA8). Accessibility and
occlusion: a refused keyboard press dropped the focus to the page; fixed, the
button gets it back (B337). Numerical and scientific: the lease (30 s) is over
three times Creem's 8-second timeout; Google's authority rule taken from
Google's own documentation, not from `email_verified`. Integration, privacy
and CI: only a keyed HMAC of the buyer address is stored (the privacy page
says so, es and en); a portal refusal never calls Creem; the portal told a
buyer whose own address was unproved that somebody else paid, fixed with
`recovery: email_code` (BA14, B336, B336b); a pre-existing account-join gap
found on the way is logged, not widened (VG-144).

Four aesthetic passes on the two longest new messages, screenshots at
1280x800, 375x667 and 640x400 CSS px (the 1280 layout at 200 % zoom), es and
en: the toast is 420 px wide on desktop and zoom, 337 px on the phone, at most
163 px tall, with no horizontal scroll, and the pressed button stays in view.
Keyboard: Enter on the focused button; focus kept (B337). Reading time: the
toasts are up to about 225 characters, so they stay 11 s and 12 s, the
toast's own rate of 1,5 s plus 50 ms a character, which its 8 s default
would cut. Colour and animation are the existing toast's, unchanged.

Results on the final tree: `npm run lint` passes (no new function over
complexity 15). `npm run test:core`: 1,703 tests, 1,698 pass, 4 existing
payment TODOs, 1 fail: the mutant-anchor audit, because the portal refusal
was split out of `openBillingPortal` under B161's anchor; B161 was re-anchored,
the audit rerun green and B161 still kills. The worker suite: 980 tests, 976
pass, 4 TODOs. Twenty browser specs on the pricing, checkout, portal, console
and session paths: 482 passed on Chromium. Mutants: 34 worker and 9 page
mutants for this change, all killed. Not verified here: exact-head hosted CI,
WebKit and Firefox, the Creem sandbox, and a live deployment; checkout stays
off until those pass.

Hosted CI on `c82f3c3` (`contracts`, run 47848072864): core 1,703 tests, 0
fail; the ledger mutant set had one survivor, CK26 (the open-subscription
check before the hold removed). Root cause: the new check after the hold
refuses a fresh request the same way, so the old oracle no longer told them
apart; but the first check also guards the account's still-payable checkout,
which is handed back (`resumed`) before any hold. A subscriber who linked a
payment-link purchase meanwhile was handed that payable page again under the
mutant. New test CA14 asserts 409 `subscription_open` and no page; CK26 now
names it and is killed. My earlier local subset (CA, BA, CK3, CK4, CK12,
CK33) missed it; the full ledger set (256 mutants) is now run locally and all
are killed. The sweep mutant was renamed CK12d, after the test it turns red
(CK12b was taken: the id audit `tests/node/mutant-ids.test.mjs` caught it).

Merged `main` `a0510fe` (#69) into the branch. The only conflicts were asset
versions, which were taken from this branch and then bumped again from content.
#69 had taken B322 to B324, which the id audit caught, so this branch's page
mutants are now B330 to B337 and B336b. On the merged tree: lint passes, the
worker suite has 982 tests with 978 passing, the ledger set (256 mutants), the
nine page mutants and #69's B322 to B324 and B161 are all killed, and five
checkout and portal browser specs pass (59 tests).

Against the worker deployed now (the site deploys on merge, the worker only
on Pablo's redeploy). Live `/v1/health`, 7 December, 19:00 UTC: Google sign-in
on, email sign-in off, no Stripe or Mercado Pago, and no Creem checkout fields
at all (that worker predates main's Creem routes). The page ships
`apiCheckout: false` with empty Creem links (`js/billing-config.js`), so on
the live site no press reaches `/v1/me/checkout`, the new 409 answers are
never shown, and Manage is drawn only for an account holding a Creem licence,
of which none exists. Nothing on the live page breaks before the redeploy; the
keyboard-focus fix needs no worker. The privacy page describes a fingerprint
the redeployed worker keeps; the deployed one has no Creem buyer to keep.
Found on the way: with email sign-in off, the `email_code` answer would have
told an unproved buyer to sign in by a code that never comes. The worker now
answers `creem_own` there (Creem's sign-in with that same address), with its
own toast (BA16, B338). Trade-off: until email sign-in is configured, only
Gmail accounts manage billing from the app; everyone else uses Creem's sign-in.

Group 3 start (7 December, the grouped merge Pablo chose): merged group 2's
tip, #72 `344b655`, into this branch. Conflicts were asset versions (taken
from #72, then bumped again from content), the ledger, the atlas and the
gap-registry changelog (both sides kept), and B161 and B162: B161 keeps this
branch's `portalRefusal` anchor and B162 takes #72's `forget({ refused: true })`.
On the merged tree: lint passes; `npm run test:core` 2,179 tests, 2,175 pass,
0 fail, 4 TODO; the worker suite 984 tests, 980 pass; the ledger set (257
mutants), B161, B162, B330 to B338 and B336b are all killed; eight checkout,
portal and session specs pass 126 on Chromium.

## 2026-12-07 — First load: bundles, a lazy exercise runtime, a CI budget

See [docs/71](71-FIRST-LOAD-BUNDLES.md) for the measurements, the design and
every trade-off. Base main 1421c88.

Observed root cause: index.html ran 57 parser-blocking scripts, each a
request, a parse and an evaluation before the first draw. On Lighthouse's
slow 4G as DevTools applies it with a 4x slower CPU (h2 + gzip, median of
five cold loads after a warm-up) main was ready after 8.9 s with 983 KB of
gzip JavaScript asked for before ready. Built into a core bundle, a
stylesheet bundle and an exercise runtime fetched after ready, the same
measure reads 3.25 s (3.20-3.27) and 300.9 KB (budget 3.5 s, 600 KB). Measured routes
rejected: one bundle with the runtime (5.77 s), stylesheets left as 13
files (3.54 s), `defer` (DOM ready unchanged at 3.24 s, and the cover let go
0.2 s before the app had run).

Shared-path regressions found and fixed in this round: an English visitor's
hold let go when billing-config.js failed before the strings' bundle had
run (boot-head now waits for the parser); boot-head.js queued behind the
core bundle on HTTP/2 (preloaded first; HTTP/2 and HTTP/3 send scripts of
one priority in request order); a literal `<body>` in a head comment ended
the trickling test server's head; the admin stylesheet test and nine browser
routes still aimed at member addresses that no longer fire (a static guard,
tests/node/bundle-routes.test.mjs, now refuses one); tests that read the
runtime's globals before it arrived; and a tab opened before a deploy that
would have run the new runtime against the old app (every script bundle
now records its build; the runtime runs only on its own, and asks for a
reload otherwise).

A race the final full run surfaced: checkout-link-owner's "a session
refused (401) ..." case failed 2 of 9 repeats here (0 of 9 on main in this
container). Traces showed /v1/me and /v1/claim leaving together on the next
load; when the claim answered second, the licence it stored was never
linked, because the held licence was linked only while the account's
answer was adopted. A real network delivers the two in either order. Main
fixed the same race independently in PR #69 (js/account.js
watchLandedLicences, tests that hold the claim, mutants B322-B324), which
also saw it in CI on main. This branch's own fix was dropped in the merge
of main in favour of that one; the 401 case and #69's tests pass on the
merged tree.

A shared-path regression CI found after the merge: the macOS WebKit job's
"native select regression must be detected" step (qa/check-safari-selector.sh)
plants SL1 in css/site-version.css and expects the device test to fail. That
stylesheet is now a member of css/bundles/app.css, so the planted rule never
reached the page: all 79 layout tests passed, SL1 "survived" and the job
read red for a defect it never saw. The check now plants through
qa/mutate.mjs plantMutant (the edit, then the bundles rebuilt, as tryMutant
does for a browser mutant) and builds them back when it puts the source
back. Locally the planted rule is in the rebuilt bundle and the tree comes
back clean; tests/node/mutant-rebuild.test.mjs holds it with the control
that a member written alone leaves the bundle unchanged, and MR3 (lint set)
is killed. The WebKit run itself is CI's: this container has no WebKit.

Group 3 of the merge train (#75's 26ed0f6 merged in, which holds main with
#66 and every code PR through #75): the scripts and stylesheets those PRs
added to index.html became bundle members (`js/voice-type.js`,
`js/voice-share.js` and `js/voice-finder.js` in core, before boot-ready as
they ran; the seven `js/modes/*` lessons in the lazy runtime after
practice-modes; `css/voice-finder.css` and `css/scenes/class.css` in the
stylesheet bundle), and the bundles were rebuilt once. The same gate then
read 3.60 s (3.51-3.69) and 349.4 KB, over the 3.5 s asked: 48.5 KB more to
run before ready, about 7 ms per KB. The finder alone moved off the first
load measured 3.45 s, too thin, and its button is in the hero. Pablo chose
to land the group with the time budget at 3.7 s and win the 0.1 s back
next (docs/71 "The budget"); tests/node/perf-budget.test.mjs holds the new
number with a control at the budget.

Group 3's tip run (#81 at 82d3807) was red on the boot mutation set: its
baseline found no tests, because this branch renamed "the guard holds when
a script late in the page cannot be fetched" to "... a script before the
strings ..." and D72 still asked for the old name. With the name fixed, D72
survived: since js/boot-head.js waits for the parser before letting go
(D98, killed by the same test), js/i18n-early.js has ended the hold by
then, and the element check D72 deleted changed nothing a test could see.
With Pablo's approval the check is gone and D72 is retired (qa/mutate.mjs
says why). Every mutant name filter on the boot, runtime-gate and
catalog-regression specs was listed against its spec (40 pairs, each finds
a test), and the boot set ran whole on the fixed tree: 74 of 74 killed.

Simulated source drift: a member edited without a rebuild fails
`npm run lint` (`qa/build-bundles.mjs --check`) by name, on a tree of its
own in tests/node/build-bundles.test.mjs; a browser mutant on a member is
judged on a bundle rebuilt from it and the tree is rebuilt after
(qa/mutate.mjs needsRebuild, tests/node/mutant-rebuild.test.mjs).

Mutants (all killed): BB1-BB12, RL1-RL7, PB1-PB4, PS1-PS2, BH1-BH5,
MR1-MR3 (lint set) and D89-D99 (boot set), with D34, D55, D56, D79-D82
re-anchored on the bundled page. Full Chromium suite before the last fixes: 2,406 passed, 25 failed. Twenty-four were tests that read the exercise runtime before it arrived, a deep link under a held clock, and the egress control's choice of file; fixed, their 13 files rerun: 251 of 253 pass, and runtime-gate 6 of 6. Of the two left, the toast placement case passes alone (its file was edited mid-run), and the sound-paused banner at 320x568 fails the same way on main 1421c88 in this container (pre-existing, environment-dependent geometry; not touched here). s14 staccato failed once under full-suite load and passed on rerun. The full run on 9056f4d: 2,431 passed, 2 failed, the banner case above and the claim race below.

Red-team passes: (1) failure paths: a member that throws, a bundle that
fails, a runtime that fails, is slow, or is of another build; (2) ordering:
CSP before preloads, preload order against h2 priorities, the last open
wins, navigation cancels; (3) tests that could pass holding nothing: member
routes, holds served whole, a mutant judged on a stale bundle; (4) privacy
and data: Save-Data skips the prefetch, nothing new leaves the page;
(5) measurement validity: the drawn guard, the median of five, Kbps against
bytes, a CPU index per runner. Aesthetic passes: the loading word's timing
(300 ms, so a cached runtime never shows it), its wording in both
languages, the boot cover held over an exercise address so the home never
flashes, and the tour kept off an exercise the address asked for. These
are browser-test and reading passes, not device or human sign-off.

Sources: [pmeenan/http2priorities](https://github.com/pmeenan/http2priorities),
[HTTP/3 prioritization (perfplanet)](https://calendar.perfplanet.com/2022/http-3-prioritization-demystified/),
Lighthouse `core/config/constants.js` (throttling), [MDN reportError](https://developer.mozilla.org/en-US/docs/Web/API/reportError).

## 2026-12-07 — Offer and launch pack, phase 1 (docs/launch)

Source: main at 1421c88. Screen: none (docs, data, scripts and Node tests; no
page, script or stylesheet a page loads was edited). Evidence date and method:
read on 7 Dec 2026 from the repository, the project's 22 Sep money report and
the pending-fixes report; prices and fees re-read from the vendors' pages
(sources in docs/launch/04).

| Item | Actual before | Expected | Root cause | Shared paths |
|---|---|---|---|---|
| Trial length tied to the terms | `freeTrialDays: 14` passed every Node test (only the asset-stamp check saw the file change); `DEFAULT_TRIAL_DAYS = 14` caught only by literal 7s in the worker's own tests | Any trial length that differs from the terms (es, en, description), privacy (es, en), the config, the worker default or `wrangler.toml` fails | Four owners of one number, no test reading the promise | billing-config, grants.js, wrangler.toml, terms, privacy |
| Refund window | 14 in each language, tied to nothing | Terms es = en = offer guarantee = outreach messages | Same | terms, outreach copy |
| Break-even | 22 in a report with no script; 17 in the gap register | Recomputed from `js/billing-config.js`; a planted price moves it to the report's own figure | Number held in prose | billing-config prices |
| Outreach bar | None | Committed before the first message, read only at planned looks | Not yet designed | none |

Rejected routes: copying the prices into the money model's JSON (refused by
`modelErrors`: a copy goes stale); asserting the trial length against a literal
7 (the worker's tests already do, and a deliberate change edits them too);
deciding the outreach whenever the interval clears the bar (peeking inflates
false go); a git-only pre-commit check (squash merges rewrite dates, so the bar
also carries `committedAt`, and the docs say to merge before the first
message).

Trade-offs: the bar (5% yes at price, looks at 100 and 200, 97.5% Wilson) is a
judgement, stated as one; Bonferroni over two looks is conservative. The model
keeps the September exchange rate (3.378) to reproduce that report; 3.446 is
one flag away. Cost-sheet lines marked "assumption" are unverified. The
Hormozi 2x client-financed rule is recalled from the book, so both 1x and 2x
are printed. The outreach phone/email screen can refuse a song title with a
long run of digits.

Negative controls and mutants: 30 new Node tests, each red-path control
written beside its green case; OF1 to OF17 in the claims set of
`qa/mutate.mjs`, all killed (39 mutants, 0.15 s each). Red-team passes:
malformed input (empty, BOM, wrong header, 2026-02-30 accepted by Date.parse:
fixed, OF17), state and order (yes before reply, paid without yes, duplicate
ids, bar dated or changed after the first send), accessibility (docs only:
tables with headers, no colour), numbers (every figure in the memo and the
money doc regenerated from the script; the doc block fails when stale), and
integration and privacy (no names, phones or emails in the public log;
`*.private.csv` ignored; no secret, account id or production change).
Aesthetic passes: markdown read on desktop and narrow width (the option table
scrolls on a phone), Spanish accents and «» quotes checked, no locale mix in
the messages.

Run: `npm run lint` pass; `npm run test:core` 1,705 tests, 1,701 pass, 0 fail,
4 known payment TODOs; `node qa/mutate.mjs claims` 39 of 39 killed. Not run:
browser suites (nothing a page loads changed). Remaining gates: Pablo's dated
row in docs/41, the outreach itself, counsel's answers, and phase 2 (erasure,
records of processing, event allowlist, age 14, incident runbook) after PRs
#72 to #75.

### 2026-12-07, addendum — the founding price decided and given a validation bar

Source: the same branch, after Pablo answered the price card in words ("use a
price that is profitable", then "research and validate"). Screen: none. Evidence
date and method: read on 7 Dec 2026 from the September money workbook (project
files, private), docs/35, docs/48 and `qa/customer-research/`, plus Adapty's
and RevenueCat's 2026 reports, Spotify Peru and El Peruano (sources in
docs/launch/01).

| Item | Actual before | Expected | Root cause | Shared paths |
|---|---|---|---|---|
| Founding price | Option B (S/ 14.90) recommended by docs/41's one-month rule | Option A's config prices, recorded in docs/41 and `offer.v1.json`; the messages, the bar and the counsel clause follow the config | The rule measured a feature deadline, not profit | billing-config prices, outreach copy |
| Price scan | A constant-elasticity scan that the workbook never used | The workbook's own straight-line demand, eight of its cells checked | Built before reading the workbook | money model |
| Validating the price | Nothing could move the founding price | `lower_price_share`: S/ 14.90 only if over 26.78% of yeses come only at S/ 14.90, recomputed from the config | No step-down measure | outreach bar, log, report |
| Decision record | Header with no row | Pablo's dated row, tied by a test to the offer file | Decision pending | docs/41 |

Rejected routes: keeping the constant-elasticity scan (it disagreed with the
workbook Pablo already reads, 1.08 against 1.46; both thresholds are now
printed, the line first); a step-down bar on elasticity (it needs a demand
shape; the share of new buyers needs none); asking S/ 14.90 of everyone (it
would teach people who said yes that a lower price exists, and it is an
offer in all but name); a symmetric price-check rule (lowering is cheap and
raising breaks the founding promise, so ties keep S/ 19.90).

Trade-offs: the check is read on stated intent at 10 and 20 yeses, so it
catches only a large miss; hearing S/ 19.90 first inflates yeses at S/ 14.90,
which biases toward the cut that the rule already resists; docs/41's critique
of Pro as a convenience bundle is unanswered, and a failed first bar may mean
the bundle rather than the price; the Peru-only figure (26.78%) ignores the
yearly plan, which moves it to about 26.5%. RevenueCat's price-tier conversion
compares different apps and is cited as context, not as this product's
elasticity.

Negative controls and mutants: 10 new or rewritten Node tests (workbook
cells, both thresholds where the scan's totals cross, the bar recomputed from
the config with a planted S/ 24.90, price-check looks at 10 and 20 with
Python-computed boundaries, the impossible answers, the founding price
following the recorded option, the step-down question saying it is not an
offer, docs/41's row against the offer file); OF18 to OF25 added, 47 of 47
killed (0.13 s each). Red-team passes: method (yearly mix, monotone demand,
anchoring), law and ethics (the step-down question is not an offer; the
lower-price promise added to counsel's draft clause), market (Adapty's
Latin-America overcharging warning stated), numbers (every figure regenerated
from the script), privacy (the new column holds a date only). Aesthetic
passes: the memo read top to bottom for the decision first, the Spanish
message read aloud for length, tables checked at narrow width, «» quotes.

Run: `npm run lint` pass; `npm run test:core` 1,713 tests, 1,709 pass, 0 fail,
4 known payment TODOs; `node qa/mutate.mjs claims` 47 of 47 killed. Not run:
browser suites (nothing a page loads changed).

## 2026-12-07 — Slow phones: twang on wall seconds

Follow-up to the class lessons (docs/65 section 14). Alternatives compared:
one kit-wide change of every lesson's frame counts at once (rejected: the
six lessons count different things, notes, openings, locks and formants,
and the reviews found a different failure in each); one pull request per
lesson, each after two independent reviews (chosen). Root causes observed
in twang: a frame counted 0.1 s at most, so at 5 fps a 1.6 s Ney counted
0.8 s and the neutral was never learned; at sparse rates an unread vowel
let a spread /i/ count as brighter; one clipped or glitched frame of two
decided a verdict. Shared paths: the kit's `stepSec`, unchanged, and the
mutation set `lessonsui-3` (two browser rows more, inside its budget).
Simulated drift: irregular frame timing, vibrato near the frame rate and
LPC misses on 25–75 % of frames, each in the node sweeps.

## 2026-12-08 — PR #84 integration and CI retrospective

Original job 147095941632: landscape lesson Next hover instability; fixed in 9e15913, verified in run 47967294189. Checkout RT3-XT-1: retry timer raced the UI sign-out; fixed by a held response in 46c5e49, verified in 47989069106. The latter run's held suite (147222015274) observed BOUGHT before HELD: the independent requests need an eventual exact-set assertion, not a synchronous assertion after only one request. The trace does not establish that the in-use licence would ever have linked: a possible account response versus stored-token signature-verification race remains a release gate if the exact-set oracle fails. Preserve the auth and sign-out assertions and do not gate the fixture on verification merely to hide a production race. Both main's PR #83 mutation partitions and PR #84's stronger cross-tab storage-event oracle are retained by merge 5e9b74d. Original bundle hashes were verified and unchanged prebuilt members reconciled; the normal esbuild byte-for-byte check is mandatory. No production license logic changed.

New malformed-label counterexample: inherited object names accepted by `in` can yield non-finite weights; require own enum keys (VTY89/VTY90). Scientific trade-offs and release criteria: docs/66. Sources: https://playwright.dev/docs/test-assertions ; https://playwright.dev/docs/best-practices ; https://developers.cloudflare.com/d1/platform/limits/ ; https://zenodo.org/records/1203819 . Exact async request-set polling removes the order dependency but retains a bounded 10 s failure deadline. No blanket retries. Local GitHub and npm DNS unavailable; full lint, replay, mutations, and physical-device checks are unverified and remain release gates.

Follow-up root cause: reproduced both source modules in a deterministic isolated JavaScript harness with a delayed verifier and fast /me. Before the fix, the account linked BOUGHT only and cleared the unverified in-use token; after release, the generation guard correctly refused to resurrect the deleted token. Fix: expose the one initial verification promise on the frozen licence API, await it only on successful /me, then recheck session identity before adoption. Simulated slow/fast valid checks, invalid signature and sign-out during verification; no invalid or post-logout entitlement retained. The two new browser cases hold real WebCrypto and observe the real account body read; B370 removes the wait. Trade-off: successful account adoption now waits for local signature verification, while refusals still proceed immediately. The source simulation does not establish browser or full esbuild correctness; the reconstructed generated members and new content hashes require the existing CI build check.

## 2026-12-08 — PR #84 actual compiler regeneration and mixed-consumer drift

Observed source SHA 7bfe99cfdeb53b61a128db21dbc4477b198c98db, base 339cad73481f46449470f5e6e24c1d27fb8f6e18; mergeable, base ancestor. Contracts run 48087073833 job 147550535191 failed on core/practice/manifest/index build drift after account/license synchronization. Reproduced the four errors with actual pinned npm dependencies in a full checkout. Rejected manual minified edits, disabling the gate, and retrying the stale commit; selected source-first `npm run assets:bump`. It regenerated both bundles, manifest, index, and standalone account consumers admin.html, guide.html and qa/index.html. All seven Git blob hashes independently matched compiler output before atomic commit 00992a94715e4821144074a04f36c69ae3064e56. `npm run lint` passed: 262 unchanged legacy exceptions, 345 wait-contract files, 28 versioned assets, 293 historical manifests, 14/14 lint tests. Trade-off: changing core also invalidates the lazy-runtime cache, intentionally enforcing coherent build IDs. No application-source changes in this build repair.

Regression: `tests/node/build-bundles.test.mjs` post-merge source drift fixture, targeted test passed 1/1; source-only drift reports four stale build files and direct-consumer error, bundle-only regeneration still fails asset check, full restamp succeeds for root/nested consumers, repeat build is byte-identical. This is an independent negative/positive control, not a mocked build. Remaining gates: full core/mutation and browser checks on final SHA, independent review (Codex quota), physical devices and deployment; do not claim production-ready. npm audit in the sandbox reported 1 critical transitive cross-spawn and 3 moderate development-dependency advisories; triage exact advisory/version and patch in an isolated dependency round rather than blindly changing pinned build/test tools. Scientific gates: evaluate held-out singers and prospective learner cohort; self/teacher-reported labels are not verified teacher assessments, same-browser event is not proof of a real recording, and small per-class support can amplify selection bias. Retain fixed prior and bounds pending evidence; assess concurrent recompute, deletion/expiry propagation and poisoning independently. References: https://playwright.dev/docs/actionability ; https://zenodo.org/records/1442513 .

## 2026-12-08 — PR #84 CI cascade and completeness (VP challenge)

Observed f13a279e2980b2fe552739e04975b647ceeb8d9b, base 339cad73481f46449470f5e6e24c1d27fb8f6e18. Historical run 48087073833: contracts failed bundle drift and six dependent job families skipped; one Safari shard cancelled when superseded. Latest run 48091787016: core and baseline ratchet passed, remaining suites incomplete at inspection. RCA: unrelated independent suites gated on combined contracts or browser-contracts; GitHub may report a skipped required check as successful. Rejected disabling jobs, blanket retries, or relying on skipped statuses. Decouple scheduling; retain per-set baseline in mutation runner; add fail-closed PR aggregate and actual CLI fixtures with unsuccessful/missing/malformed dependency results, plus L80–L82 negative controls. Trade-off: more runner minutes on failed branches; no new dependencies or token permissions. Scheduled/manual release jobs unchanged. Local isolated CLI positive/negative cases passed; full source-tree lint/core, mutation anchors and hosted workflow are unverified until the new SHA runs. Branch protection read blocked; require ci-completion administratively and inspect each matrix child. No claim of production readiness. Sources: https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-jobs ; https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks .

## 2026-12-08 — PR #84 hosted runner mirror and home focus timing

Source 13a5ee8783d1562b15378d8a400ee78fa7c03277; CI 48093950955: 58 success, 2 failure, 3 cancelled, 3 intentional release-only skips. Completion correctly rejected mutation/browser. Billing/learner/lessonsui install took 810/698/833 seconds; 110/116, 70/105, 57/64 mutants killed before 30m runner cancellation. EC2 Ubuntu mirror repeatedly stalled; browser download took seconds. Select existing HTTPS official archive when available, retain signature checks, reserve independent 18m install and 25m execution in 50m runner, partition three sets without dropping rows. Trade-offs: extra runner allocations and repeated baselines; official archive may be slower on healthy AWS. Docker alternative deferred pending browser/Node/font qualification. Artifact 16184086263 proves both home-15 tests executed focus assertions but each 40s virtual replay cost 21–34s wall time. Short startup replay plus fastForward, live-start and real ledger checks, retain both exits. This focus test no longer exercises every rendering frame; other DSP/animation suites retained. Tests: exact partition inventory, budget drift, mirror CLI, hostile URL, L83–L85. Full local checkout blocked by DNS; hosted checks and scientific/physical validation unverified. Sources: https://github.com/openclaw/openclaw/pull/200992 ; https://github.com/actions/runner-images/issues/14594 ; https://playwright.dev/docs/api/class-clock .

## 2026-12-11 — Voice finder: no microphone is not a refused permission

Screen: "¿Cuál es tu tipo de voz?" (js/voice-finder.js), Start the test, on
the live site (https://pillb.github.io/vocal-singing-training/, main
cdfb6a9) in a cloud Chromium that has no audio input. Observed: "We can't use
the microphone. The browser won't let us hear you. Allow the microphone for
this page (the padlock…)". Expected: say no microphone was found and point
to connecting one or choosing another input, as the exercise screen already
does (`mic.missing.*`, js/app.js `isMicMissing`). Root cause: `startMic`
mapped every capture failure to `micFailed("denied")`; the engine's
`lastCaptureError` name was never read. Fix: `captureNote()` reads the
rejection (or the engine's last capture error) and maps `NotFoundError` and
`OverconstrainedError` to a "missing" screen, everything else unchanged.
Shared path: the exercise notice already distinguished the two; the finder
was the one consumer that did not. Rejected route: reuse the exercise
notice's i18n keys, since the finder keeps its own copy table and the
exercise text speaks of "this exercise" and the piano. Test:
tests/voice-finder.spec.js "no microphone at all…" (es and en) asserts the
missing title and the absence of the padlock advice, and that Try again asks
the browser again; mutant VF66 restores the old mapping. Unverified here:
Playwright browsers cannot be downloaded in this session, so the browser
test and VF66 run only in CI on this PR; physical devices with an unplugged
USB microphone are not tested.

## 2026-12-11 — Speaking catalogue rows read as plain summaries

**Seen on the live site.** Six speaking lessons showed the teacher's shorthand as their row in the catalogue:
"Grab book, rote-read same page.", "Metaphors book.", "Find out who they are.", "Prepare a persona: motivador…".
The row is cut from the lesson's `original`, which for these six is a note to the teacher, not a line a learner can act on.

**Change.** A lesson may carry a `summary` (in `js/exercises-data.js`, Spanish in `js/exercises-locale-es.js`);
the row reads it whole where present and falls back to the clipped `original` otherwise (`summarySource` in `js/app.js`).
The six summaries are written from each lesson's own steps. `original` is untouched, so the lesson page, the catalogue
snapshot and every other reader of it are unchanged. Splitting the source out of `exerciseSummary` drops its
complexity exemption (`qa/complexity-baseline.json`).

**Tests.** `tests/catalog-design.spec.js` "a plain summary replaces the teacher's shorthand on the row, whole (es/en)":
exact row text for four lessons, the row differs from the original, "Metaphors book" never shows, and a lesson
without a summary still shows a prefix of its original. Mutant DS28 (row goes back to the original) is in the
`designs` set. Browser spec and mutant run in CI only (no Playwright browser in the authoring sandbox).
`npm run test:core` and `node qa/check-catalog.mjs` pass locally.

## 2026-12-11 — CI failures on PRs 88 to 98: causes and guards

Read every failed job of the latest run of PRs 88 to 98 and of 18 runs on main
(30 November to 11 December), with logs and annotations. Grouped by cause:

- Real defects in two PRs, fixed on their branches: PR #92's new test clicked
  `#btn-lang` at 390 px, where it sits in the closed "Más" menu (browser (4),
  mutation (toast)); PR #93's empty-row rule (0,3,0) came before
  scenes/pitch.css's `.mode-panel.pz .pz-row {display:flex}` (0,3,0) in the
  bundle and never applied (browser (4)).
- apt: `playwright install --with-deps` failed with exit code 100 because
  `packages.microsoft.com` answered 403 to its InRelease (PR #96, mutation
  (pricing)). Playwright installs Ubuntu packages only. Change:
  `qa/ci-apt-mirrors.sh` sets aside every source in
  /etc/apt/sources.list.d that names a URI outside the Ubuntu archive or the
  runner's mirror list, before apt-get update runs. Rejected: retrying the
  install step (repeats a 403 at full cost and hides other install failures;
  this ledger already rejected blanket retries on 2026-12-08).
- Voice finder, "a type picked by hand before the take…" (main 4607df7 and
  PR #93, browser (6)): failed at two different lines waiting for the teacher
  question. The question is asked only for a "labelled" or "unclear" result,
  and the take's notes are played in real time, so on a busy runner they can
  come out too short to measure. Change: the test now states the take's status
  and band at once instead of waiting 60 s. This is a diagnosis, not a fix: a
  lasting fix feeds the take's frames deterministically, which is a larger
  change to the suite's audio harness.
- "laptop: open panels and the scroll position stay" (main 0e54ab2,
  integration-focus): the page read 43 px after one scroll 300 ms after the
  panels opened. Change: the setup scroll repeats until it holds past 300 px
  (expect.poll, 10 s). That was the wrong fix, and so was the next one.
  PR #100's run on 27b3b38 then failed the check itself (421 px before the
  switch, 188 after), which I first read as an app defect: three fixed
  restores ending at 250 ms, clamped on a rebuilt page still short. a98fac6
  moved the restore to `restoreY` and failed the same way (384 -> 97). A scroll
  trace added to the test (a509adf, 75b7d7b: every scroll change with the call
  behind it and its stack) named the real cause. The piano panel, opened from
  its button, scrolls itself into view with a smooth `scrollBy` once its
  opening transition ends (afterPanelOpens, up to 400 ms after the click).
  That reveal began 250 ms after the setup's own scroll and was still moving
  the page through the switch, so "before" was read mid-animation, and the
  switch put the page back exactly where the animation had reached (172 px;
  the restore's own `scrollTo` is in the trace). The app kept the reader's
  place; the test measured a moving page. Change: the setup waits for the
  piano's `is-settled` and for the page to stop moving (settledScroll), then
  scrolls and lets it settle again before reading "before". The trace stays
  in the test and prints on failure, so a scroll check names its cause.
  Kept as hardening, with its trade-off stated: the switch's restore now uses
  `restoreY` (each frame until the page holds the place, 2 s at most, giving
  way to the learner's wheel, touch, key or pointer press), because panels the
  switch reopens grow through their transitions and a fixed 250 ms can miss
  that. Cost: for up to 2 s after a switch the page is held at the reader's
  place unless they scroll. Test: "a page that regains its height after the
  switch is put back where the learner was" drops a block below the exercise
  right after the app has read the position (a mutation observer on
  `<html lang>`) and returns it 1.2 s later, with a control that the page was
  too short just after the switch. Its first version (a509adf) dropped the
  block in a capture-phase click listener, before the app read the position,
  so the app correctly restored to the clamp and the test was red on correct
  code. Mutant DS29 (designs set; regress-ui is at its time budget) plants a
  single restore at 250 ms. Browser-only, so judged in CI.
- WebKit, not fixed: `session-sets.spec.js:193` Escape then reopen
  (safari-layout (1), PR #94 and main 1421c88) and
  `practice-hidden-time.spec.js:969` Stop not taken while the page clock is
  paused (safari-audio, PR #97). Neither PR touches that code; the mechanism
  needs the Playwright traces, which this session cannot download.
- Infrastructure, no code change: macOS arm64 jobs "not acquired by Runner of
  type hosted" (4 main runs; ci-completion already names it and the remedy is a
  re-run), and queue starvation: eleven PRs pushed within minutes, about 70
  jobs each, against the free plan's 20 concurrent jobs, left jobs queued for
  up to 4.5 hours. Pushing PR updates in smaller batches avoids it; gating the
  mutation sets behind contracts would also save runners but reverses the
  2026-12-08 decision to keep suites independent, so it is left to the owner.

Tests: tests/node/ci-apt-mirrors.test.mjs (deb and deb822 sources, a
lookalike host, a mixed file, the real CLI on a temp directory, and
qa/ci-apt-mirrors.sh itself run on temp paths with a stub `sudo`: the
Microsoft source is renamed with no mirror list present, a crashing CLI fails
the script before anything is renamed, and the mirror list is rewritten);
mutants APT1 to APT7, all killed locally. The script reads its two paths from
APT_SOURCES_DIR and APT_MIRROR_FILE, defaulting to the runner's, so the test
can point it at temp files. The two browser changes run only in CI
(Playwright browsers cannot be downloaded in this session).

Review fixes (Codex on dd65f4b): the first version checked the script's text
only, which AGENTS.md forbids, and a rename wrapped in a dead branch would
have passed; the test now runs it. The first voice-finder diagnostic required
"labelled" or "unclear" inside the shared take helper, which would have failed
the "never asked: under 16" and "a voice still changing" tests every time,
since those takes are "developing" by design. The helper now fails only on an
unmeasured take ("insufficient" or none), and the teacher-question test alone
also requires "labelled" or "unclear".

CI follow-up (node-mutation (ops) on 51b5866): APT6 survived on the runner
and was killed here. Its planted condition read /etc/apt/apt-mirrors.txt,
which every GitHub runner has and this sandbox does not, so on the runner the
mutant changed nothing. The mutant now reads the same overridable path the
script does. Checked by writing a mirror file at the default path here: the
old mutant survives, the new one and APT1 to APT7 are killed.

Start and Stop failures that said nothing (PR #100, 2026-12-11). Four
browser checks failed once each that day and passed on other heads and on
re-run: safari-mobile-recovery's replacing Start never went live (webkit,
PR #99), marketing-claims' step-done rating stayed hidden (PR #91),
skill-teaching's Stop left `practiceLive` true (webkit, PR #93), and
marketing-claims' "Start again" stayed at `live: false` (PR #94, whose two
parents both pass that set). Each failure said only which value was wrong.
`tests/helpers/take-state.js` reads what a Start or Stop depends on (still
starting, the generation, a rest card, the piano context's state and the
time left on its resume wait, `RESUME_WAIT_MS` in js/piano.js, and whether
Start and Stop are shown), and the three polls that failed now print it.
Not a fix. The leading hypothesis, unconfirmed, is a piano
`AudioContext.resume()` that stays pending, so Start waits out the 8 s
resume limit against the tests' 10 to 15 s polls; the next failure will say
whether that is right. Trade-off: the helper reads `VTPiano._resumeWait`, a
private field, so renaming it turns that one field to null rather than
failing a test. Tests: tests/node/take-state.test.mjs (a Start held on a
resume, a wait left by an earlier context, a live take against an idle one,
and the line built in a page from the function's source, with a page that
cannot answer). Mutants TST1 to TST3 (ops set) are killed here.
The next failure said (group 14's gate, 2026-12-17): the replacing Start
never ran. No resume was pending; Start's press was released off it while the
page glided to the rating card. Root cause, fix and lint rule in
docs/issues/nightly-flakes-2026-12.md section 26.

A finder take that came out "insufficient" on a busy runner (PR #100,
2026-12-11). On efbe012, browser (6) failed voice-finder.spec.js's under-16
test with "insufficient" where it expects "developing", the same failure
main 4607df7 and PR #93 met before. The test plays its notes in real time and
the finder analyses them frame by frame, so on a loaded runner the two held
notes can come out too short to measure a band, and the finder says it needs
to hear more. That is the finder telling the truth about what it heard.
The test now takes it once more when, and only when, the first take is
"insufficient", as a learner told to repeat it would, and notes the retake
on the run. Trade-off: one first take that measured too little on a busy
runner no longer fails the test, so a finder that measures less reliably
under load would show only as retake notes on the run, not as a red check.
A finder that never measures still fails: VF69 (VF67 until PR #95 took that
number) empties the held notes before
they are measured, both takes come out "insufficient", and the test stays
red. VF36 still fails with the retake, because the expected events count
every finished take.

## 2026-12-11 — Pages publishes only what the tests passed

Observed: GitHub Pages published from the main branch ("Deploy from a
branch", Pages API build_type legacy, docs/53). GitHub's own build ran on
every push to main beside "Quality and production regressions", so a commit
with failing tests was live within about a minute. Owner asked (2026-12-11)
for the PyArcana arrangement: deploy only after the tests pass.

Change: `.github/workflows/deploy.yml`, copied in design from PyArcana's
deploy.yml. It runs on `workflow_run` of the Quality workflow and builds only
when that run succeeded, was a push, ran on main and came from this
repository. It checks out `workflow_run.head_sha` (under workflow_run
`github.sha` is main's current tip, which the tests may not have seen) and
skips a tested commit that is no longer main's tip. The committed tree is the
site, as before: bundles are built and versioned in the commit and
`.nojekyll` already kept the branch build from changing anything. The deploy
job never cancels a deployment in progress. A preflight fails with the
setting's name while Pages still publishes from the branch. The live check
(live-pages.yml) is called after the deploy, because GitHub's dynamic "pages
build and deployment" workflow does not run for an Actions-published site and
a deployment made with the workflow token starts no other workflow.

Routes compared: (a) keep branch publishing and add a required status check
on main, rejected because it gates merging, not publishing, and a direct push
or an admin merge still goes live untested; (b) a curated build directory,
rejected for now because one missing file breaks the live site and parity
with what is served today is the safer first step; (c) workflow_run after the
whole Quality run, chosen, as in PyArcana.

Trade-offs: (1) a merge goes live only after the whole Quality run on main,
which today means 30 to 60 minutes and, while many PR runs queue on the free
plan's 20 concurrent jobs, several hours; (2) a flaky or unacquired job
(the macOS shards) on main blocks the deploy until its failed jobs are
re-run; the re-run's green completion deploys; (3) there is no manual deploy
button, so an emergency rollback is a revert on main and waits for the tests;
(4) the live check runs right after deploy-pages reports success, and only
waits for the CDN once PR #89's LIVE_RELEASE_WAIT_SECONDS lands.

One-time step for the owner, after merging: Settings > Pages > Build and
deployment > Source: "GitHub Actions", then re-run the newest "Deploy to
GitHub Pages" run (or push to main). Until then the branch build keeps
publishing and every deploy run fails at the preflight with that instruction.

Test: tests/node/pages-deploy.test.mjs evaluates the build condition against
eight refused events and the accepted one, runs the tip step against a real
git repository where a newer commit lands from another clone, runs the
preflight against a fake `gh` (Actions, branch, unreadable), and holds the
checkout ref, concurrency and live-check order. Mutants DEP1 to DEP10 (ops
set) remove each condition, key the checkout on github.sha, force the tip
check true, drop the fetch, rename the listened workflow, pass a branch site,
cancel deployments, and run the live check before the deploy; all ten killed
locally. Unverified: the workflow itself runs only once merged to main and
the Pages source is switched; the first run after the switch is the real
check.

## 2026-12-11 — The password generator's test checked a copy, and failed by chance

Screen: PR #89's CI, browser (1), tests/auth.spec.js "password generator
script produces strong unique passwords": received "GWMKuJQXLcHMWsDegbSq",
no digit or symbol. Root cause: the test drew from an inline copy of the
generator that left out the script's class rule, so about one run in 700
drew twenty letters; and because it never ran the script, a change to the
real generator could not fail it. The script's own class rule patched fixed
positions, so placing a digit could overwrite the only symbol. Fix:
qa/password-policy.mjs, used by qa/generate-test-accounts.mjs, draws each
character by rejection (no modulo bias: 256 is not a multiple of 68) and
throws a whole draw away when it misses a class, with a random source a
test can script. tests/node/password-policy.test.mjs replaces the browser
test: 2000 real draws, a scripted twenty-letter draw that must be redrawn
(the old inline generator shown to fail it), a byte past the last multiple
that must be skipped, a broken source that must throw. Mutants OP24-OP26.
Shared path: none; the generated accounts file is unchanged until someone
re-runs the script.

## 2026-12-11 — Pitch detector: devices and rooms

Request: degrade recordings on purpose, as audio-robustness work does, to
see how the detector holds up on cheap phones and in real rooms. Built:
qa/eval/degrade.cjs, a fixed suite (telephone band, 8 kHz mu-law call,
clipping at 1/2 and 1/5 of the peak, rooms at RT60 0.3 and 0.8 s, automatic
gain, 5 % packet loss), each checked against the property it is named for
and each check run against a stand-in that lacks it. On four synthetic sung
lines the device-side corruptions change readings by at most 3 points and
wrong notes by at most 2. Rooms are the weakness: a hard room gives up to
37 % wrong notes (octave down after a leap) and reads two thirds of silent
frames as a note. Root cause, observed: the previous note's reverberant tail
is periodic at a multiple of the new note's period, and the voicing gate has
no notion of a decaying tail. Not fixed here; the room rows are ceilings that
can only fall. Shared path: the benchmark's runCondition takes the same
corruptions (`report.device`, `--devices`), reported and not gated until a
nightly run measures real singing; the recordings can't be downloaded in this
session. Tests: tests/node/pitch-degrade.test.mjs, a --devices case in
tests/node/pitch-benchmark.test.mjs; mutants DEV1-DEV9, all killed.

## 2026-12-11 — A routine step's own time above its steps

Found testing the live site: in the Voz Mínimo routine, diction runs on a 1:45 clock while its steps say "read the same page for 5 minutes" and "about 1 minute each" rate. The rate ladder already scales its rungs to the step (js/practice-modes.js), so only the words disagreed. Root cause: prepared routines give each step a short timer (renderExercise reads the routine's `sec` map), while the steps are the catalogue's text for the full exercise, and nothing told the two apart. Every exercise whose steps name a length has the same gap inside a routine. Fix: the stage guide's heading reads "Qué vas a hacer en 1:45" / "What you will do in 1:45" when a structured step's clock is shorter than the exercise's own length, and stays "Qué vas a hacer" otherwise. Trade-off stated: the steps keep their full-length wording; rewriting each step per routine would fork the catalogue copy for every routine length. The heading can be trimmed away on a very short screen (trimIdleGuide), where the clock beside it still shows the time. Tests: `tests/daily-loop.spec.js`, the diction step in the Voz Mínimo (1:45, heading, language switch) and diction opened alone as the control; mutants RST1–3 in the designs set. Judged in CI (no browser download in this sandbox).

## 2026-12-11 — The voice finder's page to share (voz/, voice/)

Asked for by Pablo: a shareable page for the voice-type finder that leads people into the app. Root cause of the gap: a shared result linked the app's deep link (`/#tipo-de-voz`), and a chat draws a link from the page's static tags, so every share showed the app's general preview, not the test. Fix: two static pages, `voz/index.html` (es) and `voice/index.html` (en), with their own Open Graph tags and a 1200 x 630 picture (`qa/landing-og.py`), one button above the fold that opens the finder in the app (`../?lang=es&src=voz#tipo-de-voz`), no script and nothing from another site. The finder's share sentence now links the page in the singer's language, and `finder_open`, `finder_done` and `finder_share` carry `via` ("landing" or "app", nothing else from the address). Routes compared and trade-offs in docs/66 §18: one more tap for a friend in exchange for a preview about the test; the page itself is not counted. Shared-path regressions checked: the CSP and asset-version gates read every page git tracks, so both pages are held to the app's policy; the finder's existing event assertions now expect `via: "app"` (the control for "landing"). Simulated drift: a finder whose title, minutes, device promise or age rule changes fails `tests/node/voice-landing.test.mjs` until the page says the same (LND6). Tests: tests/node/voice-landing.test.mjs, tests/voice-landing.spec.js; mutants LND1–LND6 (voicetype set, all killed locally, 96/96) and VF67–VF68 (browser, CI only).

## 2026-12-11 — The voice finder compares a measured range with other people's tests

Request: show users how their range compares with others, and how rare their
voice type is, from published data (docs/66 §19). Found: one published spread
of comfortable phone ranges (Perfect Pitch app, 8,867 tests, 2026, five bins)
and no count of voice types anywhere. Built: `rangeStanding()` in
js/voice-type.js places a measured span in its bin and returns the share of
tests in lower bins, rounded down, so the result can say "wider than at least
X%"; under an octave it says which quarter the user shares instead. Not shown:
voice-type prevalence (no data), lab range norms (a different measure), and any
line for a hand-picked or developing voice. Also: the anchor comment no longer
calls the lows "narrowed"; the textbook case for moving the mezzo and soprano
lows is written down and left to the §17 calibration. Tests:
tests/node/voice-type.test.mjs (bins, bounds, rounding, who is compared,
through the real classifier) and tests/node/voice-range-standing.test.mjs (the
words in both languages, never "people" or "population"); mutants VTY91–VTY97.
tests/voice-finder.spec.js checks the rendered line for a labelled, an unclear
and a hand-picked result; it runs only in CI here.

## 2026-12-11 — The practice pill says when the mic is not listening

Testing the live site with the microphone refused: the exercise kept running on its clock and piano (VG-40) while the status pill read "En vivo" with a green pulse, which reads as "listening". A take that asked for the microphone and runs without it now reads "Sin micrófono" / "No mic" with a still amber dot (`practicePillText`, `state.liveWithoutMic`, `.status-pill.live.no-mic`), through a language switch, until it stops. The notice over the stage is unchanged: it is dismissible by design (VG-40). Trade-off: "Sin micrófono" is longer than "En vivo"; the phone-fit drift test already proves a longer status word moves the picture over rather than under it. Tests: redteam-exercise-take "microphone notice" (mic none and deny, language switch, stop) and a working-mic control. Mutants NM1–NM3 in regress-ui. Browser tests and mutants run in CI only (no Playwright here).

## 2026-12-11 — Stray marks on a phone's stage

Found on the live site at 500px (s9 pitch match, before Empezar). The chord badge in the stage corner showed its placeholder "—" in amber beside "Tiempo 08:00", and the coach strip's cue opened a line of its own with a dangling " · ". Root causes: the badge has no empty state, so the placeholder text was the only way to say "no chord yet"; and pitch match's `.pz-row` is a `<div>`, the one block box in a strip whose other parts are inline, so even with its only button hidden it broke the line before the cue's separator. Fix: `setChordNow` is now the one writer of the badge and marks the placeholder `is-empty` (hidden with `visibility`, so it keeps its space and the first chord does not move the corner; the octave label still shows); the top-left corner with nothing else in it hides as it already did for speech drills. In the strip a `.pz-row` floats right like `.controls-row` and takes no room while every child is hidden. Trade-off stated: the badge text stays "—" because three existing cases read it, so the fix is a class, not new text. Test: `tests/redteam-exercise-take.spec.js` "no stray marks on a phone's stage" at 390 and 500px; mutants STR1–4 (designs set, which takes a spec and a title). Browsers cannot be downloaded in this sandbox, so the test and the mutants are judged in CI.

CI follow-up (mutation (designs) on a7837fa and 72c98d5): STR3 survived twice. Its target, `.stage-coach .pz-row {display:inline-flex}`, never applied: every `.pz-row` is a direct child of `.mode-panel.pz`, and scenes/pitch.css's `.mode-panel.pz .pz-row {display:flex}` is 0,3,0 against 0,2,0 and later in the bundle, so the mutant changed nothing (the same specificity cause as STR5). The float is what keeps a shown row on the strip's line, and the test only checked the row's `display`, which a float leaves at `flex`. Change: the dead selector is removed, the test now also measures, with "Otra ronda" shown at 500px, that the cue still starts on the count's line, and STR3 now removes the `.pz-row` float.

## 2026-12-11 — The deployed-site check runs after each deploy; macOS WebKit stays on every run

**Observed.** `live-pages.yml` ("Deployed Pages verification") listened only to `workflow_run` on "pages build and
deployment". That is GitHub's own dynamic Pages workflow, and the trigger never fired on it: from 28 November to
11 December every run of the file was a manual dispatch while main kept deploying (API: workflow runs by event).
Separately, `safari-layout` on main's push runs 48082865499 and 48193747915 was cancelled with no step run; the check
run's annotation reads "The job was not acquired by Runner of type hosted even after multiple attempts" (macOS arm64
capacity). The same pattern shows on several PR runs of 8 December.

**Routes compared.** (a) A schedule only: simple, but a broken deploy waits up to a day. (b) `page_build` plus
`deployment_status` with a bounded wait for the bytes to be served: checks each deploy within minutes. Chosen: (b),
keeping the old trigger in case it starts firing. For Safari: (a) retry until a runner comes: GitHub offers no queue
retry and a re-run is manual. (b) A Linux WebKit stand-in: does not exercise the macOS native select the job exists
for. (c) Skip the job on a push to main only. A first version of this change chose (c); Codex review on #89 pointed
to AGENTS.md ("never skip … to get green CI"; an infrastructure failure stays a release blocker), and (c) was
reverted. Chosen: (a), a manual re-run of the shard that got no runner.

**Change.** `live-pages.yml` triggers on `page_build` (status built) and `deployment_status` (success, environment
github-pages); concurrency moved to the job so the deployment's waiting/queued/in_progress reports, whose runs skip the
job, cannot cancel a check in flight; the byte check polls up to 10 minutes on an event (none on a manual dispatch),
and on failure lists every attempt's reason (`waitForLiveRelease` in `tests/helpers/live-release.mjs`). Job timeout
12 → 25 minutes to hold the wait. `quality.yml` `safari-layout` keeps running on every event, a push to main included.
AGENTS.md gains the preamble/retrospective, front-run, fail-verbose and quality-of-life rule.

**Trade-offs.** A deploy that never matches costs up to 10 minutes of runner time before failing. While GitHub's macOS
pool is short, main can go red with no defect found until someone re-runs the shard. Whether `page_build` and
`deployment_status` fire for this repository's dynamic Pages deploy is unverified until the next deploy of main:
the evidence is GitHub's documentation and the deployment records (created by the owner, not by `GITHUB_TOKEN`).

**Tests.** `tests/node/ci-triggers.test.mjs` evaluates each job condition against event payloads (a small evaluator
for the expression subset used, which throws on anything else), plus the job-level concurrency and the timeout/wait
budget. `tests/node/live-release.test.mjs` "live release wait": two stale reads then the release; a release that
never comes fails naming each attempt; safari-layout has no condition that is false on any event. Mutants OP27–OP30
(ops set; OP30 plants the push-only skip): all killed locally; the workflow files were
also reverted to main as a negative control (3 of 4 new tests red).

## 2026-12-11 — Worker write budgets, capped cohorts, cached probe (audit of 2026-12-08)

Verified three claims of the Workers/D1 audit against the code. All three held. (1) The housekeeping sweep counted rows deleted, not rows written: D1 bills index writes too (`meta.rows_written`), and every backlogged table took three 5,000-row chunks a night, so a backlog on all tables could spend most of the free plan's 100,000 daily writes. The sweep now stops at a 50,000-row write budget (`SWEEP_WRITE_BUDGET`, counted from `meta.rows_written`), runs every table's first chunk before any table's second, and reports skipped tables, `budgetCut`, `rowsWritten` and why it stopped. (2) The revenue report's trial cohort query had no cap beside the capped money query; it is now capped at 50,000 grants (`MAX_COHORT_ROWS`), and a capped report drops the ISO week the cap cut through and every later week rather than show a partial week's conversion as whole. (3) The public `?probe=1` spent three D1 statements and a KV read per call; one answer is now reused for 30 seconds per isolate (src/probe-cache.js) and reports `probeAgeSeconds`. Trade-offs: chunk size and chunk count are unchanged, so a large backlog drains over more nights; the cache reports a failure or recovery up to 30 seconds late (the pinger runs every 20 minutes) and bounds one caller, not a flood across isolates, which the Workers request limit still bounds; the probe stays unauthenticated because the pinger reads it publicly. Tests: housekeeping-edges (budget counts index writes, skipped tables keep their rows, a backlog does not starve later tables), revenue (capped cohorts), probe-cache (window, boundary, future stamp, per env). Mutants DA16/HK15/HK29/HK30 updated, HK31–HK34, REV9–REV10, PRB1–PRB4 added; all killed.

## 2026-12-11 — Learner copy style gate

Pablo asked that learner copy follow the writing rules and avoid AI-writing giveaways (staccato runs, "not X but Y"). AGENTS.md gains a "Learner copy" section (agent.md points to it), and `qa/check-copy-style.mjs` parses the copy files with espree and flags the contrast frame (EN and ES), "it's not about" and runs of three or more sentences of at most three words. The 97 existing hits are listed in `qa/copy-style-baseline.json`, which only shrinks. Trade-offs: pattern matching misses the rule-of-three list, intensifiers and headline wording, which the AGENTS.md rule leaves to review; "X, no Y" in Spanish is flagged only with an article after "no", so "sin tarjeta, no hace falta cuenta" (absence) is not taken for a contrast; a legitimate contrast in new copy has to be reworded. Tests: `tests/node/copy-style.test.mjs` (each shape and its near miss, staccato boundary, parser skips comments, repository against baseline, planted and fixed controls). Mutants COPY1–COPY4 killed.

## 2026-12-12 — Admin safeguards copied from PyArcana, for inviting testers, friends and family

Asked for by Pablo: the admin module working to invite and give access to testers, friends and family, copying PyArcana's admin. Root cause of the gap: the admin routes trusted any session of an `ADMIN_EMAILS` address, however old or however opened; a take-back needed no reason and left no record; a gift made twice on a lost answer; a gift started when the admin typed it, so an invitation opened a month later was worth nothing; and there was no way to switch an account off from the page. Built (docs/76): a Google sign-in under 12 hours for admin work, decided and logged in one D1 statement that fails closed (`adminGate`); 120 admin requests an hour per account; a reason of 3 to 300 characters for revokes and the account switch, logged with addresses blanked; `requestId` idempotency under a unique index; gifts and tester grants to someone who never signed in start at the first sign-in with their length kept, and the page says how many days that will be; account switch off and on, ending sessions; the account view's log and `GET /v1/admin/audit`; the lookup moved to `POST` so addresses stay out of URLs, with a `GET` fallback for the old worker. Routes compared: a separate `admin_requests` table was built first and merged into `admin_audit`, because the sweep's own D1 budget (50 queries per invocation, housekeeping-edges.test.mjs) had no room for a fourth table pair. Shared-path regressions checked: every worker test that used an emailed-code admin or an admin session older than 12 hours was moved to a fresh Google session (`markGoogleSession`), the sandbox worker records Google sessions, and the state-machine inventory names the new routes and handlers. On rebasing onto main (2026-12-14), reconcile.test.mjs's admin run, added meanwhile, signed in a day before the run and got `reauth_required`; it now signs in an hour before, which is the safeguard working as designed. Validation (docs/76 §8): 8 blind agents caught 7 of 7 planted claims with no false alarms; their findings added AS25–AS29 (one-batch switch-off, trimmed reason, reasons counted in code points, emailed-code first sign-in, malformed `requestId` refused with `bad_request_id`), all killed; worker tests 1,080 pass. Simulated drift: an admin session from before the deploy has no recorded method, so it gets `reauth_required` once, which docs/76 §6 tells the operator. Trade-offs stated in docs/76 §7. Tests: workers/entitlements/test/admin-safety.test.mjs (14), the updated worker suites (1,069 pass), tests/admin.spec.js "Admin safeguards" (7, judged in CI: no browser download in this sandbox); mutants AS1–AS24 (ledger set, 24/24 killed locally), AP1–AP12 (adminpage browser set, CI). Code review (Codex, 2026-12-14): a first sign-in whose session failed to open had already started its waiting gifts, now undone with the identity row (AS30); and the page's retry of a lost gift would save two against the old worker during the site-first deploy, now gated on the listing's `grantKeys: true` (AS31, AP13, AP14). AS1–AS31 killed locally; worker tests 1,082 pass. CI on that commit then found two shared-path regressions I had not run locally: three older admin browser tests (give Pro, the holders list, the old-worker holders notice) gave Pro to someone who had never signed in and expected an end date, which the deferral now rightly withholds; the first now expects the waiting message and the other two sign the person in first. And GE7 and GE11 mutated `createGrant`, which no route calls since the admin route writes its grant in a batch through `prepareGrant`, so both survived; they now plant the same defects on the live path (the unawaited batch in api.js, the uncut note in `prepareGrant`), 17 of 17 GE killed locally. Lesson kept: run every mutant set whose files a change touches, not only the new ones. Merging main on 2026-12-15 (groups 3 to 5, #101 to #112) brought the records of processing (data/privacy/ropa.v1.json, ropa.test.mjs), which found that `session_methods` and `admin_audit` held a person's data with no record and were not emptied by `DELETE /v1/me`. Both are now erased with the account (DP24–DP26, killed; erasure.test.mjs plants rows in both and its whole-database scan finds none after), recorded, and named on the privacy page. Main had also taken docs number 74 (pitch check), so this strategy moved to docs/76. Other conflicts were generated files and lists (bundles, manifest, the mutation sets, the atlas floors), resolved by taking main's and adding this branch's entries.

## 2026-12-07 — Honest microphone scoring in a real room

[docs/75](75-MIC-HONESTY-IN-NOISE.md) has the root causes, the routes
compared, the measurements and the five red-team passes. Root cause: no
part of the take could tell the app's own piano, heard through the
speaker, from the learner. In the chord loop (s2) a learner who sang
nothing had 31.9 % of frames credited and 5 of 6 notes landed and saved,
with the piano 20 dB under a −30 dBFS voice (red on main, green here). A
second cause: loudness scores were read from input that the browser had
processed (`echoCancellation: "all"`, Safari's `true`, `voiceIsolation`,
the bare `{ audio: true }` fallback). A third: the 8 kHz Bluetooth path
reaches the page at 48 kHz and passed the old `sr < 16000` guard.

Fix: a 1 s check at session volume before any loop under a live mic. Every
loop plays in turns until that check passes, and the piano's frames are
taken out of the mode, the highway and the hold history. The engine says
which request the browser answered and whether the input is processed;
loudness modes then drop their level scores, and pitch and timing are kept.
A narrowband probe (4.5–7 vs 2–3.4 kHz over the frames with sound under
the call edge, plus a band-edge notch) replaces the guard. It separates all
40 Vocadito excerpts with 3.8–28.8 dB margins; the result is committed and
held by a CI test. The change also adds the
'Prepara tu espacio' guide, the iPhone "can you hear the piano?" card, and
a copy test against "sube el volumen".

Shared-path regressions found and fixed on the way:
- The cockpit's chord layout ignored the turns. It is now laid out with
  them, and the chord sounding as the loop goes into turns is picked up
  again (node `chord-turns`; both browser mutants for this had survived,
  because a voice that follows the app's target lands whatever the layout
  says).
- An s2 assertion read a longest-hold field that s2 does not have, so the
  test could not fail. It now reads the hold history, with a wired control.
- The wired-earphone share bound sat at its own ceiling: 1 s held of each
  3 s chord is about 30 %, and one run read 29.9 %. The bound is now 15 %,
  still seven times the silent bound.
- Seven older mutants (M110, L64, PX2, MK72, MK76–78) anchored on code this
  change refactored. They are re-anchored, and each was run again and
  killed.
- Six focused browser tests that pass on main failed here, each for a
  reason in this change: a loop now starts after the check. The voice helper
  now sings once the take is live, and the hot-apply test waits for the
  loop. Options chosen during the check were dropped; the loop now reads
  them after it (NGU6). The resonance voice fixture was darker than an 8 kHz
  call; it gets aspiration inside the 40 singers' range, and the test checks
  the band. The guide under the stage pushed the rating off screen and was
  focusable under the sticky stage; it moved into "Pasos y consejos" (NGU7).

Source drift, observed: #67 (class lessons) merged first. Merging it
turned 13 of its 95 browser tests and two formant-validation tests red,
all from this change; all pass on main:
- The formant reader's text is hashed by docs/72's validation. This branch
  had split it into helpers to take the band. The validated text is back,
  byte for byte, behind a band wrapper (NG13 re-anchored).
- The lessons' sung demo moved the piano's soundingUntil by hand, which
  isSounding here no longer reads alone. The piano has markSounding now,
  and the kit uses it (NG29).
- The probe took the lessons' M hum and a speaker's steady tone for a call
  microphone: measured against the whole voice, a dark sound's empty top
  looks cut. It now reads only frames with sound under the edge and
  measures the top against that band. Re-measured on Vocadito, all 40
  still separate (NG30, NG31). The vowel lesson's fixture shares the
  resonance voice's breath noise.
Then #76 (bundles) and later main: noise-guard.js is in the core bundle
after practice-engine.js, and the noise mutants have their own CI job (in
the contracts step they took its estimate to 12.8 of 25 minutes). One
twang test failed 3 runs in 13 here and none in 24 on main: four lessons
stop the piano on Next only while isSounding says it plays, and the
note-by-note answer this branch had given it said "silent" in a gap of a
demo, so the rest played into the next step. isSounding is main's again;
the bleed check asks a new soundsNow (NG32, NG33). Fixed, 16 of 16.
Then the score-integrity thread merged #108 and ab-events' "first_win is
sent at all" failed. Observed root cause: Start awaited the loop's sound,
which now awaited the 1.7 s check, so the take went live only after it.
Tests that time a take from Start on the page's clock jumped the clock
during the check, or never saw the take go live. Front-run before the fix:
42 more tests in 6 specs failed the same way, all passing on fdb367a. My
focused set had not run those specs, which is how it reached a merge. The
take goes live at Start again; the check runs inside it (its frames were
already taken out), and the loop, a loop hot-applied then, or a ▶ pass
waits for it (NGU11 to NGU13; NGU6, MK79 and MK83 re-anchored). The
iPhone question, asked as the take goes live, would have opened over the
check's "silence" note; it waits for the check now (NGU14). Codex, on
#111, found the pitch picture still scored the piano: frames handed to it
with no pitch made it ask the engine for its own reading (7.7 s of 16
voiced on s2 with nobody singing). The take now tells it which frames it
took out (NGU15, NGU16). Asked by the merge train: a voice sung through
the check in a noisy room holds nothing as the verdict lands (the picture
0 ms voiced; 1613 ms with NGU17, the check's frames let through).
#104's CI found the room's note over the sound-paused banner, its text over
"Restore sound" (three safari-mobile-recovery tests that pass on main); the
note and the iPhone card now wait under the banner (NGU18).
marketing-claims' fake microphone now keeps the check's silence, and its
`hears` waits for the check before it asserts the loop.
The full Chromium run on that fix (668c490): 2850 passed, 14 skipped, 9
failed. Three were the banner. One (rt2-p2-privacy-recipients:105) fails
the same way on fdb367a and passes with #82's 9b91ec79 merged in. Five
were this change, where the check runs inside a live take: an option
changed during the check took Start's early answer and reported
"applied" 1.7 s before its loop sounded (only Start takes it now, NGU19);
the Start's loop and the newer hot-applied one both played after the
check, the older last (only the newest request plays now, NGU20); and a
piano Stop during the check was followed by the loop anyway, with the
room judged on the cut note, whose silence reads as clear (the loop
yields to the Stop, NGU21, and a cut check goes back to unchecked, NG34).
The safari test at :354 counted the drill's piano waits only while Start
was starting; the fourth now comes in the live take, so it counts until
the loop plays. NGU6 is retired: its code is gone, and NGU12 and NGU20
cover its promise.
The full run on the round 2 fix (c225a1b): 2859 passed, 14 skipped, 1
failed (class-safety:86, not reproduced in 70 runs on the fix and 70 on
fdb367a; it failed while 4 more of my browsers ran beside the suite).
Two new tests pressed ▶ and Stop piano too late under that load (2 in
12); the page now presses on its own timer inside the check. The merge
train's slow boot was round 1's Start waiting for the check:
phone-fit:474 took 24.2 and 24.3 s on b1bbf67, 19.1 and 18.5 s on the
fix, 18.9 and 18.5 s on fdb367a.
#104's gate then found SB1 and MC7 surviving on this branch (both killed
on #82's 2acf158e). SB1: the room's note giving way to the banner resized
a rail, and the rail watch placed the banner a frame later, so the tests
never saw the show's own placement; they now read the banner as it shows.
MC7: its reported kill at 2766c90 came from three orphan tests that fail
there without it too; since round 2 the orphan tests' next take runs no
practice engine, so a stale request stopped harmlessly after the room's
check. A new test lets it go during a looping take's check, where it took
that take's loop. Both killed.
Group 6's WebKit run then lost safari's "a piano option changed, then a
Start replaced…" once: the hold it waits for comes after the room's check
here (1565 to 1728 ms on Chromium, 30 runs; 14 to 73 ms on 2acf158e). The
wait is the product's: a loop inside the 1.7 s check would sound over the
note it judges. It happens only then; a new test pins that a later option
change sounds within 800 ms with no new check (NGU22). The test and its
twin wait for the verdict before their 5 s wait for the hold. WebKit is
not installed here, so that repeat is the merge train's.
With 4 workers on 4 CPUs both tests then failed on WebKit. Reproduced on
Chromium at CPU ×16 and ×30: the check got too few frames and ended
unsure, the loop played in turns, and the option test's one-read fake
"suspended" was spent by the loop's frames before the recovery looked.
The fake now stays suspended until a resume, and the stale-Start test
waits for the check's end, not a clear verdict. 8 of 8 at ×16 and ×30.
Main's push run 49429291440 on 4b3ed34 then lost "one card at a time"
(740×360, "Restore sound is on top"). The test raised the sound banner by
hand over a running context; a Start click asks the piano for its state
2 s later and a running context takes the banner down. Since the room's
check went inside the take, the hand-raised banner came 1952 to 2029 ms
after Start, either side of that ask; judged after it, the old test
failed 4 of 4. The test now pauses the sound as an interruption does,
waits for the app's banner past Start's ask, then lets the sound back and
needs the banner gone and the note back (NGU23: the banner stays). 20 of
20 here; this spec and safari-mobile-recovery 112 of 112 at 4 workers.
Then mobile-safari lost "a piano option changed just before Stop…" twice
(main's run 49475868475 on 15ca726e; group 7's gate 49483884969): played
["chords prog1"]. From the trace: the click on Stop waited 1.7 s for a
stable button, the room's check ended in that wait, and the take's own
loop started 0.4 s before the Stop landed. The test had marked "after the
Stop" a step before the click. Nothing sounded after the Stop. Held back
2 s on Chromium, the old test gave CI's result 3 of 3. The test now marks
the Stop at its click and runs twice: with the loop playing, and with an
option and Stop pressed from the page during the room's check. MC10 turns
both red; new MC18 (both guards of the loop that waits for the check
gone) turns the during-check one red, with the loop sounding after Stop.

Aesthetic passes found two more problems, both now fixed and tested. On a
phone, the iPhone question covered Stop and opened together with the note;
now one card shows at a time and neither reaches the bottom rail. The folded
note covered the chord menu; it now sits under the top rail.

Local results:
- Core, after merging main at eb55f1a: 2580 tests, 2576 pass, 0 fail, 4
  existing payment TODO.
- 12 focused browser spec files after that merge (noise, resonance, audio
  regression, every class lesson): 152 pass, 0 fail, 0 skipped; earlier,
  28 files: 353 pass.
- Set `noise`: 34/34 mutants killed (1.75 s each).
- Set `noiseui`: 22/22 mutants killed (12 s each), NGU22 and NGU23 included.
- Set `controls`, its orphan rows MC5 to MC18: 14/14 killed, MC18 new (the set is 48).
- Set `promises-time-2`: 15/15 killed, with MK79 and MK83 re-anchored.
- Set `lint`: 146/146 killed, L88 (the noise job) included.
- Lint and complexity pass, and the baseline shrank.

Unverified gates: the level at the ear and real bleed on Pablo's phones
with a meter; a real Bluetooth HFP microphone; an iPhone on an affected
iOS version; a real hum into a phone's own microphone.

## 2026-12-14 — Launch phase 2: account erasure, records of processing, event-property list, age 14, incident runbook

**Preamble.** Brief section 2, phase 2 (docs/launch/README.md). Routes compared: for erasure, (a) a cascade of
foreign keys, rejected because D1 tables here carry no `ON DELETE CASCADE` and the payment tables must keep the licence
id by law; (b) one `db.batch` of explicit statements per table, chosen, checked by an oracle that reads every table
SQLite holds. For event props, (a) a global key list, rejected because one event's key (an effort, a score) would be
allowed on every event; (b) a list per event at the worker only, rejected because the browser would still send what the
worker drops, which the third red team showed is how a contour leaves; (c) the same list per event at the worker and on
the wire, chosen, held to the call sites by an AST scan. Expected to fail: tests that encoded "DELETE /v1/me is
refused" and wire tests that compared the browser with the generic rules alone.

**Change.** `DELETE /v1/me` (workers/entitlements/src/erasure.js) erases every row that names the account in one batch,
and the browser's events, exposures and voice label when it sends its id; it refuses without the email typed back,
for an operator, and while a subscription renews. `data/privacy/ropa.v1.json` records all 32 tables and 8 recipients;
`privacy.html` now names the sign-in email sender (es, en). Terms ask for 14 years in both languages.
`EVENT_PROPS` (worker) and `WIRE_PROPS` (js/analytics.js) keep, per event, only the keys js/ sends.
`docs/launch/07-INCIDENT-RUNBOOK.md` gives the DS 016-2024-JUS art. 34 to 36 clocks, the first hour, a rotation row
per secret and a row per processor.

**Retrospective: what failed and why.** (1) Three worker tests and two mutants still encoded the old routes and age
(`DELETE /v1/me` refused, "13 años"): the phase 2 commit 8b92140 had been run against its own tests only. Fixed by
re-anchoring, and `erasure.test.mjs` was not imported by `test/index.mjs`, which config.test caught. (2) Merging
main eb55f1a: the voice finder had added `finder_label` (ten keys) and `via` on three events. The event-props test
turned red at once; without it every voice label would have been dropped at the worker and refused by the calibration
as `type`/`no_range`. The same merge added `voice_labels` and `voice_calibration`, which the records test caught.
Shared cause: lists typed by hand that describe code elsewhere. Every such list in this change now has a test reading
its source (schema.js, the send calls, wrangler.toml, the ROPA recipients). Simulated drift: a key planted at a call
site, a listed key nothing sends, a new table, a new secret, a new processor, a 72-hour clock; each turns its test red.

**Trade-offs.** A new key reaches the table only once the worker is deployed with it, as a new event name already
does; the page is published first, so for that window the key is dropped and not counted (no ingest counter yet). Values
are still judged by the generic rules per key: an `exerciseId` slot on `practice_start` would keep a short dotted list.
The runbook takes the cautious reading of art. 34.1 until counsel answers question 11, and names two possible ANPD
channels because their status is unclear (El Peruano, 27 March 2026). The account panel has no delete button yet.

**Tests.** erasure (7), ropa (6), minimum-age (4), event-props (6), analytics-wire (8, four rewritten), incident-runbook
(5), worker events (2 updated), api and split-routes (`PUT /v1/me` now the refused method). Mutants DP1 to DP17 and
RB1 to RB3 (claims set), LE1, LE3, B47 and WRT2 re-anchored: claims 67 of 67, lessons 211 of 211 killed. The page does
not call `DELETE /v1/me` yet, so the deployed worker serves the live page unchanged; the browser's new list sends a
subset of what it sent, which the deployed worker accepts.

## 2026-12-14 — Slow phones: harmony on wall seconds

Second lesson of the slow-phone follow-up (docs/65 section 15), after twang
(#83). Alternatives compared for a vibrato read near the frame rate: judge
on the 0.2 s median as at 60 fps (rejected: at 5 frames a second it aliases
into a drift that can rest in the band while its centre is outside it);
withhold any take with one frame across the band's edge (rejected by the
second review: one glitch vetoed a whole take and a learner who was heard
was told nothing useful); withhold only on two such frames, and only where
judging could add a note in tune, with the device named and the phrase
moved on after two (chosen). Root causes observed: a note's time counted
frames, not seconds; a one-frame swing could veto a take; a miss with its
median in the band was called "off". Shared paths: the mutation sets
(vowel bridge moved to `lessonsui-5`, a CI job of its own, since harmony
and vowel together were estimated at 25.2 of 25 minutes). Simulated drift:
even and ±15–30 % jittered clocks, vibrato at and near the frame rate,
glitch frames and notes found 80 ms early, in the node sweeps.

## 2026-12-14 — Slow phones: melody memory segmented frame by frame

Third lesson of the slow-phone follow-up (docs/65 section 16), after twang
(#83) and harmony (#103). Alternatives compared under about 13 frames a
second: keep the kit's ±0.12 s smoothing (rejected by the second review:
it holds one or two frames there, and the median of two is their mean, a
note between two real ones; at 8 frames a second on an uneven clock 454 of
1,580 takes sung right read as a miss); demand three frames a note
(rejected: at 10 a second it drops detached notes a fast phone keeps);
segment frame by frame, a note on two frames, one gap frame or an octave
slip mended (chosen). Root causes observed: counts ran on the engine's
capped step, not wall time; smoothing averaged two frames into a third
pitch; a note ending in a silence was timed a frame short, so the same two
frames counted at 7 a second and not at 10. Shared paths: none outside
melody-memory.js, its tests, voices and mutants. Simulated drift: even and
±10–20 % jittered clocks, held-up frames (5–15 % for 0.15–0.7 s), detector
octave slips and a learner a fifth faster than the demo, in the node
sweeps; 20 frames a second and up change no verdict.

## 2026-12-14 — Slow phones: chord hold, doubt is never "held"

Fourth lesson of the slow-phone follow-up (docs/65 section 17). Alternatives
compared for a stay timed across a long frame: cap its first frame at a
fixed 0.25 s (the reviewed patch; rejected by the second review: at 60
frames a second a 0.1 s long task cut a wrong singer's 0.4 s lock under
0.3 s, and the entry read "held" at every phase); give the first frame its
whole time (rejected: a 0.25 s touch after a stall became a pull); time the
stay both ways, capped at 1.5 typical gaps and whole, and call a stay that
is a lock only the second way "not heard" (chosen: doubt counts neither
way). Root causes observed: counts ran on the engine's capped step; one
cap served both "the least it lasted" and "the most"; a page drawing in
pairs counted twice the looks it had. Shared paths: none outside
chord-hold.js, its tests and mutants. Simulated drift: steady 20–144
frames a second, ±30 % jitter, dropped frames, one long task a second of
0.05–0.25 s, frames in pairs and uneven 150/280 ms frames, in the node
sweeps; 0 of 9,000 steady and jittered rounds differ from before.

## 2026-12-14 — Slow phones: I to A, stalls and short vowels are the device's

Fifth lesson of the slow-phone follow-up (docs/65 section 18). Alternatives
compared for a stall at a breath's start or end: read the frames seen
after it as the breath (rejected: the I may lie in the gap, and right
singers read "didn't open" on 51–84 of 84 takes at 5–60 frames a second);
widen every window to the stall (rejected: an uneven clock's ordinary
long steps, 0.53 s at 4 a second, would leave most breaths unjudged); call
a breath whose onset ends a stall over 0.6 s, or whose voice was last heard
before one, not judged (chosen: an I of 0.7 s and more stays safe; a skewed
clock's tail passes the line on 1–4 % of onsets at 4–5 a second). Root
causes observed: counts ran on the engine's capped step; a thin run near a
breath's end fell back to "too short", a measured miss; an end too thin to
fill read "unread", whose words blame the microphone; a locked vibrato
was claimed never to read clean. Shared paths: none outside
vowel-bridge.js, its tests, voices and mutants. Simulated drift: even,
skewed and long-tailed clocks at 4–60 frames a second, 21,504 stalled
takes, short As and Is, vibrato at and near the frame rate, sags inside
one long step, in the node sweeps; 20 frames a second and up change no
verdict.

## 2026-12-14 — Slow phones: M scales, a count the frames chose is not the learner's

Sixth lesson of the slow-phone follow-up (docs/65 section 19). Alternatives
compared for an s30 pass whose openings a slow phone could not all read:
write the openings read (rejected: a right singer at the guide's tempo
wrote 1–7 of 9 at 4–8 frames a second); withhold at two unread (the
review's proposal; rejected: at 9–10 frames a second a pass with one
opening missed wrote 8); withhold at one unread when the frames are over
55 ms apart (chosen: a right singer writes 9 or nothing at 2–60 frames a
second with up to 1 dB of balance noise; with 2 dB, 10–13 passes of 20 at
5–12 a second write nothing). For s29 under 3 frames a second: state it
(rejected: a right singer landed 0.3–3.75 notes at 2–2.7 and Stop wrote
them); withhold over a mean frame step of 0.32 s (chosen: 9 from 3.2 a
second up, nothing under 3.1). That mean first left out every step of a
second or more, meant for a reference sounding mid-pass; code review on
#128 found that frames 1–1.5 s apart then wrote the 1 or 9 notes they
landed. Now every step between fed frames counts and only the time a
reference sounds is left out (soloStep). For a note's start when the M may be one
frame: the darker of three (rejected: a thump before a real opening left
it unjudged); the darker frame that is no louder, with both other frames
open against it (chosen: a right singer's 2–8 "not heard" at 4–5 frames a
second become unjudged, and two noisy frames of one M stay read). Root
causes observed: the gate counted pooled verdicts, not frames, so a median
of two counted one frame twice; measured() took any read opening as a
measurement; the panel's "too short: open sooner" blamed the learner for
the frame rate; the step was a median of single steps, which vsync pairs
pull to 17 ms; two noisy frames over a hum opened it; the brighter of two
head frames set the bar when the first held the last note's A; a gap frame
aged the pool at any rate. A dead guard (a late frame nearer the last note
than this one) was removed: no verdict changed in 3,500 simulated passes.
Shared paths: none outside class-scale.js, its tests, voices and mutants;
class-kit.js unchanged. Simulated drift: even, jittered (±10–20 %) and
vsync-paired clocks at 2–60 frames a second, balance noise 0–2 dB, pitch
noise, level noise, thumps, plosives, a last note's A in the first frame,
late notes, detector dropouts, vibrato ±20–50 cents, jolts of 50–80 cents,
pushed hums. At 60 frames a second every verdict is the one read before,
but for a dropout next to an opening, now read (7–9 passes of 150).

## 2026-12-14 — The held English page is judged by its states, not by a frame count

Source: main at eb55f1a. Main's push run on f939e26 (47933256330, 7 Dec)
failed integration-focus on `tests/browser-language.spec.js`, "the tab's title
is English while the page is held", while the same test passed on every group
tip run. Screen: none (one Playwright spec; no page, script or stylesheet
changed). Evidence date and method: from the job log and the failing test's
Playwright trace (the run's `integration-focus-failures` artifact), then the
failure reproduced locally by injecting the fault.

| Item | Actual before | Expected | Root cause | Shared paths |
|---|---|---|---|---|
| "the tab's title is English while the page is held" | The control asked for more than 10 animation frames while the page was held. CI drew 6, over a hold of about 1.4 s (`js/i18n-early.js` answered after 976 ms) | Every state of the held page is judged, however few frames are drawn | The control counted frames, which measures the runner and Chromium's frame scheduling, not the page | The two "no frame shows the Spanish page" tests had the same "more than 10" control |

The same run's other failure, the exact claim count in
`tests/checkout-link-owner.spec.js` (RT3-XT-1), was fixed on main in #84
(46c5e49c, the retry held at the stand-in worker), so this round leaves it.

Failed hypothesis, recorded so it is not tried again: CPU load slows
requestAnimationFrame. With Chrome DevTools CPU throttling at 4x and 8x, and
on a saturated 4-core box (12 busy loops, 4 workers), the held page still drew
about 60 frames a second, so load alone does not reproduce it. The sources that
corrected it: HTML lets a browser throttle rendering opportunities
([rendering opportunity](https://html.spec.whatwg.org/multipage/webappapis.html#rendering-opportunity)),
and Chromium tested halving the frame rate after four frames with no pixel
change, which is the held page, hidden
([blink-dev, 7 Feb 2025](https://groups.google.com/a/chromium.org/g/blink-dev/c/xodJxrzjv30)).
Neither promises a frame rate, so a frame count cannot be a control.

Selected route:
- The title test watches the held page with a MutationObserver on the class
  and the title. That covers every state, with no frames involved. Its
  controls ask that the page was seen held and seen let go.
- The Spanish-frame tests keep sampling frames, because what is painted is
  their property. Their control asks that the frames sampled span at least
  half of the strings' 900 ms delay (`STRINGS_LATE_MS`).

Rejected routes:
- Lowering the threshold: "more than 2 frames" still measures the runner.
- Playwright retries: they hide a real flake, and a retried pass is unverified
  here.

Trade-offs: the observer records the state that script leaves at each
microtask checkpoint, which is what the tab strip can show; it does not prove a
frame was painted with that title (the title is not painted in the page). The
span control assumes the strings stay 900 ms late; one named constant now ties
the delay to the control.

Negative controls and mutants:
- With frames starved to about 4 a second (requestAnimationFrame wrapped in a
  220 ms timeout), the old controls failed with CI's own messages ("Expected:
  > 10, Received: 6", and 4 for the title), and the new tests passed.
- UL10, UL11, UL40 and UL55 (`lang`) are killed. UL55 fails the title
  property itself (the held titles read the Spanish one), and UL10 fails the
  Spanish-frame count (59 frames), with every control passing, so the new
  controls do not stand in for the property.

Red-team passes:
1. Vacuity: a page never held leaves no held state, and the title control
   fails.
2. Defect sensitivity: the mutants above.
3. Timing, both ways: the injected fault above, and the unchanged run.
4. Shared paths: no other branch edits this spec.
5. CI wiring: no test was renamed, so every `-g` filter in `qa/mutate.mjs`
   still finds its test.

Aesthetic passes: no screen changed; comments and messages were read for plain
words.

Remaining gates:
- CI on the PR.
- The same frame-count pattern remains in `tests/redteam-boot-a11y-privacy.spec.js`
  (more than 20 frames after the hold) and `tests/class-scale.spec.js` (more
  than 200). Neither has failed. They are left for a later round.

## 2026-12-14 — One number, one document under docs/

Source: main at eb55f1a. Screen: none (a Node check, its test, four mutants
and an AGENTS.md rule). Evidence date and method: 14 Dec 2026, from the docs/
listing on main and the compatibility plan of the 7 Dec merge train
(`plans/pr-compatibility-2026-12-07.md` in the project files).

| Item | Actual before | Expected | Root cause | Shared paths |
|---|---|---|---|---|
| Docs numbers | Nothing stopped two documents taking one number. On 7 Dec the voice finder and the score-integrity write-up both took docs/66, and three more branches renumbered by hand. Main already holds four such pairs: docs/40, 41, 48 and 58 | A second document on a taken number fails CI; the four old pairs are exempt, and the exemption only shrinks | Parallel threads each take "the next free number" from their own copy of main | Every branch that adds a numbered doc; the check reads only `docs/` |

Selected route: `qa/check-docs-numbers.mjs` reads the entries directly under
`docs/` (a numbered folder counts), compares numbers as numbers, and fails on
a duplicate that `LEGACY` does not name, or on a `LEGACY` entry whose files are
no longer all there. `tests/node/docs-numbers.test.mjs` runs it in the
contracts job and pins `LEGACY` to the four original pairs.

Rejected routes:
- Renaming the old pairs: it breaks every link and ledger row that names them,
  for no reader's benefit.
- A baseline file compared against the base branch, as the copy gate does: it
  takes a new workflow step in `quality.yml`, which four open branches also
  edit. Four fixed pairs pinned in the test give the same shrink-only
  guarantee.
- A reservation file for numbers: threads would still race on it.

Trade-offs: the check cannot see two open branches that take the same number.
It fails on whichever merge brings the second one in, which is the group tip's
run under the merge train. The four old pairs stay ambiguous to readers until
someone renames them on purpose.

Negative controls and mutants:
- Each rule has a planted listing it must fail and a near miss it must pass
  (seven tests).
- DN1 (numbers compared as text), DN2 (two documents on a number pass), DN3
  (a legacy number taken as a free slot) and DN4 (a fixed legacy pair never
  reported) are all killed. DN4 dies only on a partial fix (one of docs/48's
  three renamed), which is why that case is in the test.

Red-team passes:
1. Folders: `docs/eval` and other unnumbered folders are ignored; a numbered
   folder would count.
2. Leading zeros: 07 and 7 collide.
3. Growth: adding to `LEGACY` fails the pin.
4. Staleness: renaming a legacy file fails until the entry shrinks.
5. Shared paths: no other test reads `docs/` this way.

Aesthetic passes: no screen changed; messages and comments were read for plain
words.

The checker runs in `test:core` beside the copy gate, as `qa/check-tiers.test.mjs`
requires of every `qa/check-*.mjs` (the first CI run caught it unregistered).

Run: `npm run test:core` 2,543 tests, 2,539 pass, 0 fail, 4 known TODOs.
Remaining gates: CI on the PR.

## 2026-12-14 — First load back under 3.5 s: two dialogs and the Spanish guides off it

**Root cause.** Group 3 landed with the time budget at 3.7 s (Pablo's choice of 2026-12-07) because the voice finder,
the lessons and the payment work added 48.5 KB of gzip before ready, at about 7 ms per KB on the gate's slow 4G line.
By main eb55f1a the finder had grown again and CI read 3614 ms, 86 ms under 3.7 s. The time is bytes: the core bundle
arrives about 250 ms before ready, so only taking code off the first load moves it.

**Change.** (1) The finder's dialog (`js/voice-finder.js`, `js/voice-share.js`) went to the exercise runtime; its hero
button moved to a new core module, `js/voice-entry.js`, which draws it in both languages from the result kept and opens
the dialog through `VTApp.whenRuntime`. (2) `js/app.js`: one wait for a lazy bundle at a time (`afterRuntime`), shared
by an exercise, the finder and the report dialog: the last asked for wins, another page cancels it, a failure or a
bundle of another build is said in the opener's own words. (3) The report dialog became a lazy bundle of its own
(`js/bundles/reports.js`, `<template id="vt-lazy-reports">`): `js/runtime-loader.js` now makes a loader per lazy bundle
(`VTRuntime`, `VTReportsBundle`, each with `settled()`), and `js/report-entry.js` fetches it after the runtime, or on a
press, which it then replays. The footer control's rules moved into `css/styles.css` too. (4) The Spanish guides'
steps, tips, mistakes and research went to the runtime with the whole of `js/exercises-locale-es.js`; the first load
keeps each exercise's catalog line in `js/exercises-catalog-es.js`, written from that file by
`qa/build-exercise-catalog.mjs` (`npm run assets:bump` writes it, `npm run lint` checks it). (5) `BUDGET.readyMs` 3700 →
3500.

| | ready (median of 5) | first-load JS (gzip) |
|---|---|---|
| main eb55f1a, CI | 3614 ms | 353.2 KB |
| main eb55f1a, this machine (CPU index 23 483) | 3740 ms | 353.2 KB |
| this branch, this machine (CPU index 23 870) | 3351 ms | 304.7 KB |
| this branch, CI (group 3's run 49318185391, ab67db0, CPU index 24 971) | 3327 ms | 304.7 KB |
| main after groups 3 to 5, CI (run 49421056385, a7a1c1e, CPU index 34 278) | 3321 ms | 322.3 KB |

**Trade-offs.** A press on the finder or the report control in the first seconds after ready on a slow line waits
for its bundle, and the finder now needs the runtime to open at all, as an exercise does (said, and asked again on the
next press, when it fails). A visitor saving data gets the report dialog only on a press. The Spanish catalog lines
ship twice (about 1.5 KB of gzip) to keep one source. Not taken: the practice engine, piano and recorder (11.7 KB;
`js/app.js` reaches them bare from about 60 places, some from the home) and one language's strings (a second blocking
file for English visitors).

**Shared-path regressions found and fixed.** The plan scanner in `tests/node/promise-guards.test.mjs` resolves calls
by name, and a helper first called `settled` in `afterRuntime` joined the billing code's `settled`, so the practice
path seemed to open the sale: renamed `stillWanted`. The state-machine atlas (R10) named `js/voice-finder.js` for the
storage key and listener that moved to `js/voice-entry.js`: re-pointed, the finder's diagram gained the waiting state,
and the floor rose. Nine mutant anchors moved with the code (VF28, VF30, VF47, D92, D94, D95, D99, RL2, RL4).

**Simulated source drift.** An edit to the locale file alone fails `tests/node/exercise-catalog.test.mjs` and the lint
check; a rule changed in one copy of the report control's style fails `tests/node/report-entry.test.mjs`; a runtime or
report bundle of another build is told apart from a failed line (browser tests with the stamp rewritten).

**Red-team passes.** (1) A Spanish page before the runtime reads guide text only on an exercise's page, which waits
for the runtime, so no English steps show in a Spanish catalog (`exerciseCopy` is called from the open alone; the
catalog row reads `summary`, else `original`, both in the first load). (2) There is no service worker, so no precache
list had to learn the new bundle; `qa/asset-manifest.json` lists it. (3) Two presses, or a press while an exercise
waits: the last asked for opens and the first is dropped, never both. (4) Save-Data: neither lazy bundle is fetched
before a press. (5) A lazy bundle of another build runs none of its members and says to reload, instead of opening a
dialog the page cannot drive.

**Aesthetic passes.** (1) The report control looks the same before and after its dialog arrives (one set of rules,
held equal by test). (2) The loading toast shows only after 300 ms, so a quick open does not flash it. (3) The
finder's button is drawn in the visitor's language with the result kept from the first paint, so nothing moves when
the runtime comes. (4) Each wait, failure and reload message names what was asked for ("Abriendo el formulario de
reporte…"), not a generic loading line.

**Tests.** Browser (`tests/runtime-gate.spec.js`, 10 new, one from the review below): the finder's button before the runtime with the kept result
in both languages, its wait, failure and skew words, one wait shared with an exercise and cancelled by another page,
the `#tipo-de-voz` address with no tour over it; the report control drawn whole, its wait, failure, skew, its fetch after
the runtime and never for Save-Data before a press; Spanish catalog lines before the runtime and Spanish steps after.
Node: `tests/node/report-entry.test.mjs`, `tests/node/exercise-catalog.test.mjs`, two in
`tests/node/runtime-loader.test.mjs`, the budget's cases at 3500. Mutants D100–D121, RL8–RL10 and EC1–EC3: all killed
locally, and the moved ones killed again.

**Review finding (Codex, P2, fixed).** A report press once the dialog had come returned before the shared wait, so it
did not drop an open still waiting: a visitor who had opened the form once while the runtime was on its way, then
pressed the finder and then the form, got the finder over the form when the runtime came. `js/report-entry.js` now drops
the waiting open (`VTApp.cancelPendingOpen`) on that press too. Test: "a report dialog already here is still the last
open asked for" (with a control that the finder opens when asked again); mutants D120 (the drop removed) and D121 (the
export removed) killed; D110 re-anchored and killed again.

**Test race found by the full suite (fixed).** "The classic arm, forced" in `tests/daily-loop.spec.js` read the open
exercise 400 ms of the page's fake clock after the reminder's press, but since #76 that open waits for the exercise
runtime, which comes over the real network; with the runtime now larger it lost the race once under four workers. It now
waits for `#view-exercise` to be active, as its sibling tests do, and so does the tour-stop helper (`tourStopAndStart`)
with the same shape. The assertions are unchanged; mutant D122 (the classic arm starts the Mínimo) killed.

**Tests that read the Spanish guide from the home (fixed).** The full suite also failed eight cases of
`tests/redteam-content-specs.spec.js` and IJ21 of `tests/redteam-client.spec.js`: they read or planted the Spanish
steps, tips and research through `VTI18n.exField` on the home, where since this change only the catalog lines are
(the first case read English steps; IJ21's planted strings were replaced by the whole guide the runtime brought). Both
now load the runtime first (`VTRuntime.load()`), as the exercise's page does; no learner sees the difference, since
those fields are drawn only on that page. Mutant D123 (the Spanish filler list loses "este" in the runtime's guide)
killed, and IJ21 killed again. One more failure in that run, "the sound-paused banner covers no control at
320×568" (`tests/safari-mobile-recovery.spec.js`), passed 24 of 24 repeats under four workers on its own; it reads
the banner's place in a single frame while `js/audio-recovery.js` re-places it a frame after a rail resizes, and
neither file is touched here, so it is left to its owner with this note.

**Two boot mutants that survived on the group's head, and a retry that missed (fixed).** The first-run thread found
D96 and D116 surviving `tryMutant` on #103's head ab67db0. D96 (bindTour starts the tour with an open still waiting)
was masked by this change's own second guard: `js/tour.js` refuses while `data-runtime-loading` is set, so bindTour's
`!openPending` matters only when the runtime comes inside the tour's 600 ms wait. A new browser test stills the page's
clock (Playwright `page.clock`), lets the runtime come and draw the exercise, then moves the clock: no tour; its control,
on the home with the same clock, opens the tour. D116 (`settled()` at once) passed because the test let the runtime in
before the page loaded, so it had come before the idle callback ran; the test now holds the runtime past that callback
and finds no report request until it comes. While checking these, "a runtime that fails to arrive … the next open asks
again" missed 4 of 96 repeats on the group's head (0 of 48 on main and on this branch alone). Root cause, from the
requests and console: the runtime's prefetch, still waiting for an idle moment, fired after the failed open and asked
again on the failing line; the next open joined that request and failed with it. `js/runtime-loader.js` now skips a
prefetch once any load has started (the open brought the bundle, or failed and said so, and the next open asks again);
96 of 96 after. Tests: a browser test that runs the page's idle callbacks by hand after the failed open, and two Node
tests (the late prefetch asks for nothing; control: a prefetch with no open before it still fetches). Mutants D124 and
RL11 (the guard removed) killed; D96 and D116 killed; the boot set run on the group's head with these changes.

## 2026-12-14 — Score integrity: the numbers a learner sees (gap 6)

Screen: score card, details form ("Más detalles"), History, coach focus and
upgrade moments. Exercises: every one with a 1–5 slider (52; 47 rated only by
the learner), s9 and s3 (pitch game), s1 (hold), s11 (swell). Source: red
tests on main `1421c88` (`243b424`), fixed on `claude/project-thread-xeaew4`,
then merged with main `eb55f1a` (no rebase), which already carried #67's
rating sources. Detail, routes, evidence and trade-offs:
[docs/73](73-SCORE-INTEGRITY.md).

Actual vs expected on `eb55f1a`: one "Fácil" still wrote 5 into every slider
nobody else rated (as `tap`), so v5 read 10.0 / 10 from three copies of one
answer; an untouched form saved 6.0 / 10; 6.9 → 7.0 drew ↑; s1 saved and
logged the engine's 12 s of fry and bridged gaps where the mode measured
2.9 s of clear /A/; an 8 s hold earned "Nuevo récord" and under 5 s set the
focus "sostenidos ≥5s"; one swell peak rated pitch stability 5 / 5; History's
day rebuild read a rated take with no score as an automatic credit. #67 had
already fixed s9's game-over-measure, s3's 2 of 5 from silence and the
weakest-skill rule; this round keeps those and widens the first to any
slider a mode measured. Root cause shared by all: a value's origin was not
kept or not honoured, so a default, a copy of a tap, a game that heard
nothing and a measurement looked the same. Shared paths: `setMicRating`,
`applyMetricPatches`, `rateFeel`, `collectMetrics`, `VTMetrics.compute`,
`storage.takeEntry`, value-pulse focus and moments, `sync.daysOf`.

Routes: #67's `data-rated-by` with a visible "not rated" state and the tap
as one row (chosen); #67 as shipped, tap copied into sliders (rejected: one
answer scored three times); the default 3 as an answer (rejected: a slider's
start draws answers to itself, Liu & Conrad doi:10.1177/0894439319879132);
counting script events as the learner's (rejected for #67's `isTrusted`);
rescoring old takes (rejected: no provenance, AGENTS.md); an MDC-based arrow
(no test-retest data yet: a 1.0 floor, under Farrar et al. 2001's 2 points,
PMID 11690728).

Trade-offs, all in docs/73: a tap weighs one row (s4 "Normal" 7.0 → 8.0); old
takes keep their scores; the arrow still compares takes rated differently;
the 1.0 floor is a convention; the game floor is #67's 1 s; only trusted
events rate; the mode overwrites a slider at Stop; s1 logs one hold per take;
`hold_5`/`hold_10` and s1's "+1–2 seconds" copy left for the curriculum owner.

Negative controls and mutants: `tests/node/score-integrity.test.mjs` (7),
`tests/node/score-integrity-sync.test.mjs` (2), `tests/score-integrity.spec.js`
(13), each with the wrong behaviour and a valid neighbour; #67's
`finish-rating.spec.js` expectations moved from tap-written sliders to
unrated ones. Mutants in `qa/mutants/score-integrity.mjs`: SCN1–6 and
SCN11–17 ride `coaching`, SCB1 and SCB4–12 ride `scoring`; SCN7–10 and
SCB2–3 retired (#67's LK21–34 and WK1–8 guard the same defects); LK29, LK33,
WK7 and WK8 re-anchored to the merged code. Survivors found and fixed in the
first round: a "float trap" fixture that was exact in IEEE 754 (8.2 − 7.2 is
the real one), untested row-source text, a dead keydown handler.

Runs (local, Chromium 1.61.1, 2026-12-14): on the main merge, `npm run
lint` green, `npm run test:core` 2,541 of 2,545 pass, 0 fail, 4 existing
payment TODOs; 52 browser specs that read the form, the score card, holds
or the coach, 1,016 of 1,017 (#67's class-lessons tap test changed, then
green); `coaching` 18 of 18 and `lessons` 229 of 229 killed. After merging
mic honesty (`551ab41`): lint green, `test:core` 2,585 of 2,589, 0 fail;
the seven specs both PRs touch 113 of 113; `scoring` 13 of 13 killed. Found
and fixed on the way: "Saved, not rated" (copy gate), SCB1's stale test
title (red baseline), SCB12 surviving (new second-take test). On `eb55f1a`
the new tests fail 8 of 9 (Node) and 10 of 12 (browser); the rest are
controls. On the merge with #108's `b1bbf67` (`e9ea0c7`): lint green,
`test:core` 3,425 of 3,475, 0 fail, 50 TODOs; `coaching` 18/18, `noise`
33/33, `scoring` 13/13, `noiseui` 10/10; 58 browser specs 1,040 of 1,082,
the 41 real failures also failing on `b1bbf67` alone and passing on
`fdb367a` (a Start that never goes live under the test clock, reported to
mic honesty). `lessonsui` 32/32 and `lessonsui-kit-tail` 40/41 on
`4f15506`: #67's LK31 survived behind the wider `setMicRating` guard, and
a new s9 second-take case (the mode measured nothing, the game heard
1.5 s) turns it red. After merging #108's fix `7b2e9da`: lint green,
`test:core` 3,432 of 3,482, 0 fail; `coaching` 18/18, `noise` 34/34,
`scoring` 13/13, `noiseui` 20/20, `lessonsui-kit-tail` 41/41 (LK31 among them); the ten
specs that held the 42 failures plus this round's three, 179 of 179.
Hosted CI not yet run on the merged head.

Red team (five lenses, docs/73): malformed stored kinds and feel keys;
re-rate, refused-tap and second-take interruptions; an unrated slider showed
a thumb at 3 (attack) → bare track, accent-pixel test and SCB11 (defense) →
green with the mutant killed (retest); float, sample-size and
counted-three-times errors; no new data leaves the device. Aesthetic (four
passes): 1280, 360, 640 at 2× and es/en; no overflow; forced colours fall
back to the system slider. Chromium only, not a human, Safari or device
sign-off.

Remaining gates: hosted CI on the merged head; an MDC for this score.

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

After #76 and the later groups (main eb55f1a, 2026-12-14), merged again. #76 runs the page from bundles, so
js/mic-help.js (after js/i18n.js) and js/keep-progress.js (after js/account.js) are members of the core bundle in
qa/bundles.json, and the bundles were rebuilt with `npm run assets:bump`; the head's manifest and touch-icon tags
stay. Main had moved the refused-microphone branch of runLiveTake (it now marks the take "Sin micrófono"); its text is
kept word for word in `paintMicNotice`, so mutants NM2 and NM3 still find it, and the toast's return reads the
notice's state after it (`micNoticeShown`, FR19 re-anchored). Runs: lint (runLiveTake back under 15); core 2,548
tests, 2,544 passed and 4 known TODOs; 207 Chromium specs (first run, notice, manifest, focus, mic copy, toasts, axe,
the take red team); WebKit and iPhone WebKit list 216 of 216; firstrun mutants 28 of 28 killed with the bundles
rebuilt around each one.

As group 5's tip (2026-12-14), the pitch check's head 85dded2 (groups 3 and 4, mic honesty, score integrity, the pitch
check, main eb55f1a) was merged in, no rebase. Generated files (the bundles, the asset manifest, the pages' stamps)
were rebuilt from the merged sources with `npm run assets:bump`, not taken from either side. The mutation set list
and the usage line are unions (`firstrun` kept in the browser matrix; #80's Node matrix untouched); the atlas floors
take the larger of each pair, plus SH15. Runs on the merge: lint and `npm run test:core` (3,512 tests, 3,462
passed, 50 known TODOs); `qa/check-copy-style.mjs` against main, none new; 174 Chromium specs (first run, notice,
manifest, focus, mic copy, toasts, axe); tests/keep-progress.spec.js in WebKit and iPhone WebKit, 8 of 8; firstrun
mutants 28 of 28 killed.

Group 5's tip was re-merged on 2026-12-14 after the fixes landed upstream: the pitch check's head 881307d (b6f5ea5
with score integrity 175f166, which holds #108's 7b2e9da on top of #82's 2acf158 and group 3's ab53b90), no rebase.
The only conflicts were the generated files and the bundle stamps in index.html; both were rebuilt with
`npm run assets:bump` (css/styles.css bumped, since the merged sheet is neither side's). Runs on the merge: lint and
`npm run test:core` (3,519 tests, 3,469 passed, 50 known TODOs); `qa/check-copy-style.mjs` against main, none new;
firstrun mutants 28 of 28 killed; 258 Chromium specs (this branch's 14, the five group 5 changed, and the five that
were red on the last gate run: usage-calendar, class2-journey, full-journey, exercise-features, sound-all-exercises);
tests/keep-progress.spec.js and tests/safari-mobile-recovery.spec.js in WebKit and iPhone WebKit, 82 of 82.

Group 5's gate run on d65e235 was green apart from two survivors in `mutation (controls)` and the macOS runners
GitHub never assigned to safari-layout. Both survivors came from mic honesty's commits: SB1 from 2766c90 and MC7
from e3d31db, found by running `tryMutant` on a worktree of each link. #108's 159769a adds tests that see them
again. It changes only tests and docs, so it was merged in directly, ahead of the chain catching up. No loaded
file changed, so no bump was needed. Runs on the merge: lint and `npm run test:core` (3,519 tests, 3,469 passed,
50 known TODOs); the controls set, 47 of 47 killed; tests/safari-mobile-recovery.spec.js in Chromium, WebKit and
mobile-safari, 114 of 114.

#108's afc7114 was merged in the same way (tests and docs only, on top of 159769a). It gives the WebKit option and
replaced-Start tests a wait for the room's verdict, and adds NGU22. Runs on the merge: lint and `npm run test:core`
(3,519 tests, 3,469 passed, 50 known TODOs). noise-bleed and safari-mobile-recovery ran in Chromium, WebKit and
mobile-safari at four workers: 130 passed, 2 failed (safari-mobile-recovery 584 in WebKit and 416 in mobile-safari).
Repeated three times each at CI's two workers, both passed 12 of 12, which points to CPU load on timing-bound
WebKit tests rather than this merge.

## 2026-12-14 — Real noise, rooms and the app's piano: benchmark, bands and arms

Base `main` at `eb55f1a` (PR71's benchmark and PR77's detector merged),
branch `claude/project-thread-9z9g2m`, no product code: the detector,
engine and modes are measured as shipped. Plan pre-registered before any
result ([NOISE-BENCHMARK-PLAN.md](eval/NOISE-BENCHMARK-PLAN.md), sections
1-10), amended five times before the runs that each amendment touches
(11-15). Full run: 195 conditions on both singer folds (15 calibration, 14
test singers), 57 min on 4 cores; arms on the test fold, then Chrome NS
captured on an idle machine. The [model card](eval/PITCH-DETECTOR-MODEL-CARD.md)
section and [noise-bands.v1.json](eval/noise-bands.v1.json) are written
from [noise-benchmark.json](eval/noise-benchmark.json) by
`qa/eval/noise-card.mjs`; a test fails when they disagree.

Corpus: 138 clips pinned by SHA-256 in `qa/eval/corpus/noise-corpus.v1.json`
(DEMAND living, kitchen, traffic, bus; FSD50K CC0 and CC BY home and street
events; MUSAN speech, babble from four talkers, music with and without
singing; eight BUT ReverbDB responses; VocalSet's female singers), fetched
from the original archives by byte range and checked member by member; no
audio committed. A pinned Python environment re-runs pYIN to the committed
RPA exactly (98.392 %, tolerance 0.1 point).

Results (test fold, notes within 45 c, 95 % singer intervals): clean 98.9 %
(97.8 to 99.6). At 10 dB every real family keeps 92-98 %; at 0 dB they fall
to 42-83 %, music worst (41.6 % with singing, 44.3 % instrumental), babble
52.7 %, and wrong notes rise to 6-52 % of the notes measured. A second
singer at 0 dB: 50.3 %, the detector on the other voice 30.9 % of its
answers. The app's piano: unison and an octave above are harmless from 0 dB
(97.0 % and 94.9 %); an octave below wrecks it (10.9 % at 0 dB, 54.4 % with
the voice 10 dB louder), 2 semitones above takes it to 43.5 % at 0 dB, the
chord loop to 40.9 %. Phone bands cost under 1.3 points; the BUT rooms
(RT60 1.0-1.65 s) 7-28 points. High voices (VocalSet, silver labels) 99.4 %
clean, 19.0 % under babble at 0 dB. Provisional bands: calibration amber
under 12.6 dB, red under 13.9 dB; test 9.0 (8.6 to 9.4) and 9.1 (8.4 to 9.9)
dB, red set by wrong notes passing 5 % in both folds, so there is no amber
band: the pre-registered rules give one line, not two.

Arms (paired against the shipped detector on the same mixtures, test fold):
RNNoise 0.2 **go** in front of the detector (noisy notes +10.7 points, +9.7
to +11.8; wrong notes -7.5; clean +0.1; high voices -0.6, -1.9 to +0.0,
against a -2 bar; 20 ms; 0.045 of real time in Node). SwiftF0 **go as a
second opinion after each note** (wrong share of measured notes in noise
-11.7, clean notes still measured -0.9), no-go live (176 ms look-ahead
against 40). GTCRN no-go on high voices (-3.2, -6.6 to +0.0); Speex no-go
(no noise benefit, -2.0 on the clean verdict, high voices -3.8); AEC3 no-go
(lock onto the piano down 39 % against 50 %, and in unison at +10 dB it
removes the voice: -24.8 notes); PESTO no-go (clean -2.7, high voices -43.7,
more lock onto a second voice or the piano); Chrome's noise suppression
**no-go**, captured in Chromium in real time (784 takes, 177 retaken, four
recordings of the longest singer left out on both sides after ten takes;
unsuppressed takes matched their files at r 0.979 or more): noisy notes
+6.8 points (+5.4 to +7.9) and wrong notes -3.4, but clean notes (low end
-1.1 against -1), the clean verdict (-2.5 against -2) and high voices (-2.6
against -2) are not shown harmless; 3 ms. A go is not a ship: none of
them is in the app, and a test refuses one that reaches it without a go.

Observed root causes this round, each from a run, not a hypothesis:
(1) PESTO's confidence is a classifier on the input's energy
(`pesto/model.py`), so its 0.5 bar dropped 96 % of a quiet singer's frames
it pitched right: both trackers now hear the mixture at -26 dBov (amendment
13). (2) Chromium's fake capture dropped a 10 ms buffer under CPU load and
once started 16 ms into the file, past a lag search that only looked
forward: both scored readings at the wrong moments, and the quick run's
7.5-point loss on clean singing came with them; captures are now aligned
from 100 ms early, matched second by second, and taken again when two
seconds in a row sit whole buffers (128 or 480 samples) off; a recording
that slips on all five takes is set aside on both sides of the pairing and
counted (amendment 14). Two looser rules came first and each refused good
takes: suppression moves a held note's phase by a pitch period (seen: 243
samples for several seconds, every take alike), which is no buffer size. (3) BUT
names every response file alike, so five room rows pooled two or three
positions each: rows now carry the member path. (4) Arms kept state from a
worker's earlier recordings, and AEC3 and RNNoise made a wasm module per
recording that was never freed (a process listener each, memory climbing
about 90 MB a minute): one module per thread, a
fresh state per recording. (5) The singer bootstrap sorted every pooled
cents array on each of 2000 draws, 21 s per row and fold, over two hours in
all and past the nightly job's limit: arrays are merged once and medians
read by a weighted walk, the same numbers 120 times faster. (6) Two mutant
anchors (NB28, NA18) had gone stale with the code they pointed at; the
anchor test caught both. (7) The first full Chrome NS run failed its own
validity check (a suppression-off take matched its clean file at r 0.03,
a suppressed one its mixture at 0.01): a take that matches nowhere has no
second at a whole-buffer offset, so the slip check passed it and it was
scored. Its no-go is not reported. A take must now match its mixture in a
quarter of its sounding seconds; real 0 dB takes matched 54-100 %, measured
before the rerun (amendment 15). Shared cause checked: the slip test's own
noise had a DC offset (a centred generator centred again), which let any
offset correlate; fixed with the new test. (8) Red-team: the capture
check read the lowest unsuppressed match with Math.min, which is Infinity
when every take was set aside, so an arm with no verified capture path
would have been judged; lowest() now gives null and a take that never held
counts against the check. (9) Main's minified bundles write false as !1,
which the shipped-app scan read as processing switched on; it now reads
!1 as false and !0 as true. (10) Drift caught by the anchor test: NB17 still pointed at the bootstrap from before the pooler, and
five lint mutants at the CI lines this branch moved.

Rejected routes: committing the audio subset (25 GB of sources, licences
that need attribution per clip; a hashed manifest and fetcher instead);
judging PESTO at Vocadito's raw levels (rejects it for its singers'
recording level, not its pitch); a per-level PESTO bar (needs the level
the gain stage would fix anyway); capturing every Chrome NS recording twice
as its own baseline (doubles an hour of real-time capture; the slip check
and the suppression-off match on clean recordings, `offMinR`, show the
capture path without suppression is the file itself); dropping the
medians' intervals to save time (D1 reads one); running the worklets in
Chromium's OfflineAudioContext for every recording (the Node host is
sample-identical, `worklet-parity.mjs`, and needs no browser per job).

Trade-offs, stated: the shipped-app guard lets any arm with a go into the
app whatever use it passed, so SwiftF0 (a go only as a second opinion after
each note; its 176 ms look-ahead fails the live bar) needs its own review
before any live use. Chrome NS's delay is the median difference of capture
lags from separate browser sessions, whose start offsets differ by up to
about 20 ms (one recording 95 ms): 3 ms is far under the 40 ms bar, but not
a precise figure. Four Chrome NS rows lack the longest test recording
(38.7 s), which slipped on all ten takes; both sides of the pairing drop it.

Shared-path regressions checked: `npm run test:core` 2,596 pass, 4 TODOs
(the payment holes already marked on main) and one fail, the mutation
budget (the contracts step at 13.7 of its 25 minutes with the new mutants),
fixed by running pitch as its own node-mutation job and re-run alone (16 of
16); `node
qa/mutate.mjs pitch` 188 of 188 killed (0.88 s each), NA29-NA50 and NB58-NB67
new (NA45-NA50 re-run after the last change); `node qa/mutate.mjs lint` 138
of 138, after re-anchoring the five mutants (L64, L65, L67, L76, L79) that
read the CI lines pitch's move changed, with L89 for the move itself; lint complexity <= 15 on every new or edited function. Simulated
source drift: the clarity and bleed controls patch the shipped files by
exact anchors that throw when moved; the mixtures pin every clip's hash;
the arms pin each package's npm integrity; the gate and its guard are read
from the base branch in CI, so a pull request cannot loosen what judges it;
main moved 257 files while this branch waited, none of them the detector,
and three rows rerun on the merge were byte-identical to the committed ones.

Negative controls: the three planted defects moved beyond the shipped
intervals on both folds (December 6's white and pink RPA reproduced to the
fifth decimal; MIN_CLARITY 0.55 to 0.3 raised babble's false answers at 0, 5
and 10 dB, test VFA 48.5 to 76.3 % at 10 dB; removing the trill's 250 ms
piano blank doubled the piano's credit, 13.2 to 27.2 % at -10 dB); the
nightly gate fails a row 1 point worse than committed; the guard refuses a
change to the detector and its gate together; every verdict is recomputed
from the report.

Five review lenses: malformed input (a tampered member, a cut tar stream, a
missing VocalSet, a capture that slips, starts late or matches nowhere, an
arm that throws: each refused, resumed, skipped with the reason, retaken, or
freed);
numerical validity (P.56 on both sides, singer-clustered intervals,
Bonferroni 99.3 % for benefit claims, a single singer gives a zero-width
interval, never a wide one); state (fresh detector per condition, fresh arm
state per recording, the resample cache keyed by hash, span and rate);
integration and CI (nightly noise job with the corpus cached by the
manifest's hash, weekly pYIN reproduction, the arms on demand, the mutation
budget test still under half its limit); privacy and licences (no recording
of a person committed, every clip's licence and attribution in the
manifest, PESTO's LGPL conditions on the card). Aesthetic passes: the card
names every condition in words (rooms by kind, mic distance and RT60, the
piano by mode and interval), shows lock only where the interferer has a
pitch, says when red starts before amber, says which use an arm passes, and
says how a browser arm's captures held (takes, retakes, recordings left
out, the unsuppressed match).

Merge group 6, link 2: merged with #109's head `ef347d3` (group 5's tip
and the sync round). The chain changed the detector's files (the piano's
turn in `pushFrame`, the engine and the modes); clean, babble at 0 dB and
the bleed control rerun on the merge are byte-identical to the committed
rows. The workflows here now pin their runners and read Node from .nvmrc
as the chain requires, and the node-mutation matrix is [audio, guards,
ops, lessons, voicetype, ledger, noise, pitchcheck, pitch] with L64-L89
anchored on it. On the merge: `npm run test:core` 3,624 pass, 0 fail, 50
known TODOs; `node qa/mutate.mjs pitch` 190, `lint` 148 and `noise` 34,
every mutant killed.

Not shown here: Lombard singing, a phone's own processing, the piano
through a real speaker, learners in Lima homes, children, a phone's CPU.
The bands wait for Pablo's phones and 3-5 consented homes.

## 2026-12-14 — The voice finder on rough recordings, and famous singers' recordings

Requests (Pablo, 2026-12-09): "consider adding artifacts and degrading the recordings on purpose following best practices of signal robustness and ml on audio and low quality devices ... to improve the reliability", and "validate the proposed ranges from famous historical singers of the different types". Long form: docs/66 §20 and §21; round record in §13.

Built: `qa/eval/voice-type-degraded.mjs` replays the 19 typed VocalSet singers through phone chains, rooms, clipping, automatic gain, packet loss, pink noise and four-talker babble at 20/10/5 dB (ITU-T P.56 active level), mains hum, low-cut filters, and each interferer alone as a negative control, paired against the same recordings clean, with `--seed` for fresh draws. Found: phone chains change nothing; damage mostly fails safe (a right answer the noise cost usually turns "unclear"; over three noise draws four turned wrong, all at 5 dB and all warned); babble at 10 dB and hum 20 dB under the voice are the real risks. Root causes: the replay had given every pitched frame 0.7 confidence where the page uses the detector's clarity (fixed; clean now 17 listed, 10 first); hum and a soft note share a long period that the detector reads as a note near 61–65 Hz (not fixed, documented). Shipped: a per-step room check (`voiceOverRoom`, median voice level over the 20th percentile of the gaps; under 15 dB the step says so and puts Redo first, the result carries a caution, its confidence stays low, a noisy take never counts as the retest that agrees, and it never asks the teacher question). Takes moved in 6 % at 15 dB and over and 57 % under (6–7 % and 55–60 % in each half of the singers and in each of three noise draws); no clean take reads under 20 dB; the check warned 76 of the 77 answers noise changed over three draws. The level stays on the device; the privacy page now says the teacher question is not asked over loud background sound.

`qa/eval/historical-singers.mjs` measures 12 public-domain recordings (1903–1924, two singers per type whose type reference works agree on, pinned by SHA-256, not committed) with the shipped detector. Men are in order (11 of 12 pairs, exact p = 0.033), women less clearly (9 of 12, p = 0.167); the step between types is 3.0 and 2.8 semitones against the anchors' 3.0. The middles sit a uniform 6 and 8 semitones above the untrained anchors, as trained performers in arias should. No anchor moved; the repertoire confound and the transfers' speed error are stated.

Trade-offs: a warning, not a refusal; a noisy result can still be shared without the caution; the check misses hum and reverberation, which move notes without lowering the level; the threshold comes from 19 trained singers with synthetic mixing, checked by singer halves and three noise draws, not by real phones in real homes (open gate). Tests: tests/node/voice-type.test.mjs, voice-type-replay, voice-type-degraded, historical-singers, voice-room-copy, tests/voice-finder.spec.js ("over a loud fan", "too short to estimate"). Mutants VTY98–VTY108, VTR1–VTR3, VTD1–VTD7, VTH1–VTH3 (voicetype set) and VF70–VF76 (voicefinder-tail): all killed locally.

## 2026-12-15 — The axe scan reads a page at rest

**Observed root cause.** `tests/a11y-axe.spec.js` "es 360x740: microphone refused (the notice)" failed in 2 runs of
3 on main 4b3ed349 (`target-size` on `#btn-mic-close`, obscured by `#btn-account` and `#btn-more`). The state
pressed Start with `locator.click()`. Playwright's own scroll to Start ran as a 159 px glide under
`html { scroll-behavior: smooth }` and went on after the press (scroll events from 50 to 240 ms after the click),
while axe was already reading the page. Part of the scan saw the notice's ✕ under the header's buttons, part of it
did not. A script click and a raw mouse press at the button's centre moved nothing, so the glide is the test's, not
the app's. The same mechanism was found by the nightly thread for WebKit (`clickAtRest`, tests/helpers/e2e.js).

**Fix.** The three states that press a control (exercise live, microphone refused, rating card) press through
`clickAtRest`. Every state waits for the page to hold still (`holdsStill` on the root) before the scan, and a
control asserts that the scroll position and the root box are the same after the scan as before it.

**Counterexample tests.** FR26 (firstrun set) keeps the page jumping between 0 and 40 px after a refused Start. The
new spec kills it; the old spec passed it 8 of 8 (es/en, 360/1280, twice). FR23 still killed. The three click
states passed 96 of 96 (`--repeat-each=8`), against 3 of 3, 4 of 6 and 3 of 4 failing on main.

**Shared-path regressions.** None: only this spec and one mutant changed; `startPractice` in tests/helpers/e2e.js is
untouched, so no other spec's timing moved. Lint passes; `npm run test:core` 3,519 tests, 3,469 passed, 50 known
TODOs.

**Simulated source drift.** If `clickAtRest` stops making Playwright's scroll instant, or a state's own reveal
scroll is smooth, `holdsStill` waits it out (5 s cap, then the run fails with where the page kept moving), and the
control catches any motion that starts after the wait.

**Trade-offs.** The scan now reads the page where it rests after the press. With `clickAtRest` that is 159 px down
at 360x740, the same place Playwright's own scroll ends; a learner who taps Start without scrolling sees the page at
0. At 159 px the notice's top and its ✕ sit under the sticky header, and axe at rest does not flag it (the ✕ is
partly above the viewport). That is a product question the scan does not settle, and it predates this round (main
eb55f1a rests in the same place). It is filed for the first-run thread, not fixed here.

**Round 2 (group 7's gate, run 49508097833).** FR26 survived in `mutation (firstrun)` on CI while it was killed
locally 3 of 3, once with the CPU saturated. Root cause, in the control: FR26 moves the page between 0 and 40 px
every 30 ms, a 60 ms cycle. `holdsStill` reads 20 ms apart plus each read's round trip, and on a loaded runner its
reads can fall on the same phase every time, so it reported a still page. The check after the scan compared only
where the page ended, and a page that moves back and forth ends where it began about half the time. With
`holdsStill` bypassed and FR26 planted (es 360x740, 12 runs), the end position matched in 8 of 12 runs, and the page
scrolled 21 to 32 times during every scan. The control now counts every scroll event during the scan (window,
capture phase, read two frames after the scan) and requires none, as well as the same end position. That catches
motion that returns to its start, whatever the sampling rate. The 54 axe runs pass with it, so axe itself doesn't
scroll the page. FR26 was killed 3 of 3 locally.

## 2026-12-15 — Voice use and the rest note; the pitch benchmark's held-out limit

Source `eb55f1a`, branch `claude/project-thread-gxsd77`. Asked: review the app as the leading labs in each field would, and fix the gaps ([docs/78-TOP-LAB-REVIEW.md](78-TOP-LAB-REVIEW.md)). Screen: any exercise with the microphone, the take's card. Actual before: the app counted no voiced time, so nothing ever suggested rest, however long a learner sang. Expected: after 15 voiced minutes in one stretch (five quiet minutes end a stretch), one rest note at the next pause or at Stop, kept on the card. Root cause: no owner for voice load (Titze, Švec & Popolo 2003 time dose; Carroll et al. 2006). Fix: `js/voice-use.js` (P15 in the atlas), `vt_voice_use_v1` per profile, local only. Rejected routes: a daily cap (no evidence for a safe dose; a medical claim), a wall-clock timer (counts silence). Trade-offs: heuristic threshold, only the practice engine's microphone counted, time dose only (no SPL), one note a stretch, the Stop toast replaces the note's toast (the card keeps it). Negative controls: 13 node tests, 3 Chromium tests, mutants VOU1–VOU6 and two browser mutations each red. Shared paths: the pitch picture runs on the engine's frames and is not counted twice; profile deletion removes the key; sync does not carry it. Also: the pitch model card now says its December gains were measured on the data they were tuned on. Not verified: real microphones and singing, WebKit/Safari, learners' response to the note, a held-out pitch run.

## 2026-12-15 — Group 7's gate: B93 was killed by chance, not by a test that forces its path

**Observed root cause.** Gate run 49533342750 (group 7's tip 8424f250, which changed nothing under `workers/`)
reported `mutation (billing-tail)` "B93 SURVIVED". B93 makes `takeTries` (workers/entitlements/src/api.js) refuse a
number whenever a budget after the number's record refuses, even when its twin request has just recorded that
number. Two tests kill it: a payer's link and claim sent together, for a paid number (10 runs) and for a late
webhook (5 runs). Both reach the second read of the record only in one order: one request reads the record before
the other's all-or-none INSERT, and reads the block after it. `remoteDatabase`'s 1 ms ticks did not force that
order, and `crypto.subtle` work finishing on the thread pool moved it from run to run. With a log line on that path
and correct code, the order came up in 4 to 7 of the 15 runs. The previous gate and five local runs killed B93,
and this gate's 15 runs all missed the order. The gap had been on main since d9ffb613. Group 7 didn't cause it.

**Fix (the payments thread, b3d7b2c, group 8).** `twinsMeetAtTheBlock` is a barrier, not a sleep, wrapped after
`remoteDatabase`. It holds the twin's INSERT until both requests have read the record, holds the second read of the
block until the INSERT has run, and holds the hit's give-back until that read is done. The test asserts that the
path was taken (both records read before the INSERT, then the spent block, then the record) for a paid number and
for a late webhook. A control puts the twin's first record read after the INSERT instead. In that order the twin is
refused at the record and B93 passes, which is the way it survived.

**Counterexample tests.** On this tip, with six busy loops on four cores, B93 was killed 3 of 3 through
`qa/mutate.mjs`. With B93 planted, the new test alone was red 5 of 5 and the control stayed green. The payments
thread measured 10 of 10 killed, the new test red 10 of 10 with B93, and 5 of 10 with the barrier reverted to a
pass-through. The whole file passes 49 of 49 on correct code. The two repeated-run tests are unchanged and still
check arrival order.

**Shared-path regressions.** None. Only one test file and one registry row changed, and no worker code. Group 7
was landed after the job's one allowed rerun, which passed, and that rerun is noted on PR 123.

**Simulated source drift.** If `takeTries` stops reading the record a second time, or reads its budgets in another
order, a hold is not met. It gives up after 2 s, the give-up is counted, and the path check fails rather than
hanging.

**Trade-offs.** The barrier matches statements by their SQL text (`INSERT INTO rate_limits`, the give-back
`UPDATE`, reads by bucket prefix). A rewrite of those statements fails the path check loudly, and the test has to
follow the rewrite.

**Round 2 (group 8's gate, run 49563402407).** `mutation (lessonsui-2)` timed out at its step's 25 minutes after
killing 42 of its 45 mutants (CHB18 to CHB20 were never judged). Root cause: lessonsui-2 held three lessons
(scale, melody memory and chord hold). #125's slow-phone rows for chord hold brought it to 45 rows and 31 distinct
commands, and on CI these took 21.8 s a baseline and 19.9 s a mutant. The budget test still planned lessonsui-2 at
the kit's 18 s and 10.5 s, which put it at 17.2 minutes, so it stayed green while the job overran. The slow rates
that lessons 3 to 5 are planned at (30 s and 25 s) put it at 34.3 minutes. Fix: each lesson is a set of its own, as
lessonsui-3 to 5 already are. Scale stays in lessonsui-2, melody memory is lessonsui-6, and chord hold is
lessonsui-7. All three are planned at the slow rates (4.5, 15.4 and 14.3 minutes), and a control requires the three
lessons together not to fit. Counterexamples: L90 puts the three lessons back into lessonsui-2, and L91 plans
lessonsui-2 at the kit's rates. Both are killed, and L74, L75 and L86 are still killed. Shared paths: only the
mutation matrix, the harness's usage line and the budget test changed. Every row runs, with the same command, in
one more job. Trade-off: one more runner job of setup (about four minutes), in exchange for headroom. #128's scale
rows will now land in a set that holds scale alone.

**Round 3 (group 8's gate, run 49572380962).** `browser (3)` failed once:
`tests/skill-discovery-access.spec.js` "returning discovery ... at mobile" read the skill sheet's 44 px close button
at 43.99999237060547. Nothing this group changed touches that spec, the sheet's CSS or js/session-sets.js. Root
cause: on a phone the sheet rises (`sets-rise`, translateY 24 px to none, ease-out, 0.22 s). Playwright's stability
check passes once the box holds still for two frames, and the end of an ease-out does that while it is still moving
by less than a float32 step. The spec then compared float32 geometry with a strict 44, where every other tap-floor
spec goes through `tests/helpers/tap-floor.js`. A press also leaves the pointer over the next card's button, whose
hover lift and colours start as transitions after the sheet stops (seen at 320x640). Fix: `hittable` waits for every
finite animation on the control or an ancestor to end, again until none is left, reads in the same task, and
requires none to be running. Its floor is `tapFloorLimit(44)`. Counterexamples: one test freezes a 44 px button 2.7 px
into a rise (Chromium reads exactly 44 - 2^-14, which must pass, while 43.5 px and 40 px must fail). Another moves the
real sheet in two held steps of 0.75 s, which Playwright's stability check takes as still while the sheet is 24 px
short of its place. LF27b (strict 44), LF27c (a 43.5 px control passes) and LF27d (no wait) are killed. LF27, LF23
and LF24 are still killed. The spec passes 48 of 48 runs (three of each test). Shared paths: none outside the spec,
its three mutants and the partition inventory.

**Round 3, Flake repeat (group 9, PR 130).** The test is registered as `skill-sheet-close-mid-rise` in
`qa/flake/targets.json`. Flake repeat run 49591960602 on 04cd1f20 (`only=skill-sheet-close-mid-rise`, Chromium,
ubuntu-24.04) passed 50 of 50: failure rate 0/50, 95 % Wilson interval 0.0 % to 7.1 %. The failure rate before the
fix was low (one red in the gates seen), so 50 runs bound the rate but cannot tell the fixed spec from the old one.
The deterministic counterexamples (LF27b to LF27d) are what show the fix. The target stays until a green run of at
least 30 is recorded in docs/issues/nightly-flakes-2026-12.md, as that file requires.

## 2026-12-15 — How often each voice type and range came up here, from anonymous counts

Request (Pablo, 2026-12-09): "a distribution ... about how many people are each type, how many people have n-semitones ... so we can show how rare or what % of population shares their characteristics or they have more semitones than". No survey counts voice types, so he chose (14 December) "Yes, anonymous counts". Long form: docs/66 §22.

Built: a singer's first quiet measured test on a profile, while statistics leave, posts `{v: 1, type, span}` to `POST /v1/voice-type/counts` with no browser id, day, time zone or note (`js/voice-type.js countOf`, `js/voice-finder.js sendCount`). The worker (`voice-counts.js`, schema 12) passes the batch gates, refuses any other field, allows 30 a day per block of addresses and 2,000 a day in all, and keeps only `(month, type, span, n)`. `GET /v1/voice-type/counts` answers nulls below 1,000 results and then shares to 0.1 % with `n` rounded down to ten, writing nothing. From 1,000 the result says how often its first type came first among "first tests taken here" and sets the range against them instead of the other app's tests; the honest note and the privacy page (both languages) say what is sent, that it is not the population, and that a count can't be deleted on its own.

Routes compared: the outcome on `finder_done` (ties it to the browser id; rejected), local differential privacy (about eight times the results for the same precision; rejected for now), the teacher labels (biased; rejected). Trade-offs: only the page stops duplicates; a forged script is bounded, not stopped; the totals outlive the 180-day statistics. Tests: worker 15, page 10 plus 3 on the words and 4 on the privacy page, 6 in the browser; mutants VTY109–VTY139 and VF77–VF81, all killed locally.

Rebuilt on main `15ca726` (group 6, with #110) by cherry-picking the one commit made on #110's head, then
`npm run assets:bump`. Conflicts: the generated files (main's, rebuilt), this ledger (both sections kept), R10's
files in the state-machine inventory (both sides' files) and its floor, raised to 9 keys, 16 events and 35 handlers.
Main's records of processing (`tests/node/ropa.test.mjs`, from launch phase 2) caught `voice_counts` missing from
`data/privacy/ropa.v1.json`. It is recorded as holding no personal data, with the note that one test's count cannot
be deleted on its own, and docs/launch/06 is regenerated from it. The schema version stays 12 (main is at 11).

Codex's review of #122 (two P2 findings, both reproduced before fixing): a full day still wrote each fresh
network's rate-limit bucket before refusing it, and 1,999 of 2,000 was served as 100.0 %, so the page's "never 100 %
short of all tests" and its floored "wider than" could not hold. The day is now read first (the events'
`shedPastDailyCap` pattern) and still spent with a write after the block; shares never cross 0.1 or 99.9 unless the
counts do, and the share narrower is rounded down. Four worker tests (the full day without a write, the race for the
last room, the edges, rounding down) and VTY136–VTY139; the 17 worker mutants on voice-counts.js all killed.

## 2026-12-17 — Red team: the worker's request bodies, CI's supply chain and token scope

Source: main 2411e43 (group 9), then merged with main 03beeaf9 (group 10). Group 10 added a sixth body reader
(`readCountBody` in `voice-counts.js`, #122): on 03beeaf9's own copy BS4 and BS5 fail for it; it now reads through
body.js too (mutant BC8).

**Preamble.** Asked to try to break the site and the release process. Routes compared: (1) probe the deployed site
and worker as an outsider, then read the code behind anything that answered oddly; (2) run a workflow linter
(zizmor 1.x, offline) and read every trigger, token and checkout by hand. Expected to fail: anything earlier rounds
(qa/round4, QA-01 to QA-75) did not reach, so neither CORS nor admin auth, which they covered in depth.

**Held (attack, observed answer, 2026-12-17 03:00 UTC, production worker):**

| Attack | Observed |
| --- | --- |
| Admin routes with no session, `//`, upper case, `%72` encoding, trailing slash | 401 `no_session` or 404; no path reached a handler unauthenticated |
| CORS from `evil.com`, `null`, `pillb.github.io.evil.com`, `evilpillb.github.io`, `http://` | No `Access-Control-Allow-Origin`; only the site's exact origin is echoed |
| Webhooks with no signature | 400 `secret_not_configured` (rails off in production) |
| Secrets in all 1,416 commits (`sk_live_`, `whsec_`, private keys, a JWK `d`, `APP_USR-`, `ghp_`, `AIza`) | None; the only hits are the repo's own detectors |
| Workflow expression injection (`${{ github.event.* }}` in `run:`) | None: every untrusted value goes through `env:` |
| `workflow_run` workflows checking out a fork's code | None: deploy and live-pages gate on `head_repository`, the others run main's script |

**Found and fixed:**

1. *Chunked bodies were buffered whole before the cap.* All five body readers (`readRawBody`, `readJsonBody`,
   `readEventsBody`, `readReportBody`, the complaints `readBody`) refused a declared Content-Length over the cap, then
   called `request.arrayBuffer()` and compared after. A chunked upload has no Content-Length, so an anonymous POST to
   `/v1/events`, `/v1/reports`, `/v1/complaints`, `/v1/claim` or a webhook made the isolate hold the whole body
   (Cloudflare allows 100 MB on the free plan; an isolate has 128 MB shared by its requests) before answering 413.
   Fix: `workers/entitlements/src/body.js` reads chunk by chunk and cancels the stream once past the cap; every reader
   goes through it. Oracle `test/body-stream-cap.test.mjs`: a metered pull stream of 8x the cap must be refused with at
   most the cap plus two chunks pulled (one is read ahead by the Request wrapper) and must be cancelled; a small
   streamed body on the same route is the positive control; exact-cap and cap+1 are the boundary; a stream that errors
   midway is 400. On main, 7 of the 9 tests fail (each route pulled 2 MiB or 8 MiB to the end). BS5 refuses any new
   direct `request.arrayBuffer/text/json/formData/blob()` in `src/`, with controls on planted lines. Mutants BC1 to
   BC7 (`ops`) are killed.
2. *CI actions ran by movable tags.* 80 `uses:` lines named `@v3/@v4/@v5`. A retagged action runs with the job's token
   (tj-actions/changed-files, CVE-2025-30066). Each is now the commit its tag named on 2026-12-17 (read with
   `git ls-remote --tags`), with the release as a comment; the code that runs is unchanged.
   `.github/dependabot.yml` updates them monthly in one grouped PR.
3. *Every checkout left GITHUB_TOKEN in `.git/config`.* No workflow pushes, so all 29 set `persist-credentials: false`
   (deploy's and pitch-benchmark's `git fetch` read a public repository and need no token).
4. *deploy.yml gave `pages: write` and `id-token: write` to every job*, including `build`, which checks out and runs the
   tested tree. Both now sit on the `deploy` job alone, which runs no repository code; `build` has `contents: read` and
   `pages: read` for its preflight.
   Oracle `tests/node/actions-hardening.test.mjs` (AH1 to AH5): on main AH2, AH4 and AH5 fail; AH1 and AH3 are the
   checks' own controls. Mutants AHM1 to AHM4 (`ops`) are killed.
5. *Dev dependencies:* `npm audit` reported cross-spawn (critical, Windows-only argument injection) and minimatch
   (moderate, ReDoS) through eslint. `npm audit fix` moved eslint 10.14.0 to 10.17.0 inside the existing `^10.14.0`
   range; 0 advisories after. Production code has no npm dependencies.

**Trade-offs.** A stream error on a webhook now answers 413 with reason `bad_request` (the webhook handlers map any
read failure to 413) where it threw a 500 before; nobody reads that answer, since the client has gone. Commit pins
stop silent upgrades, security fixes included, until the monthly Dependabot PR lands. Dependabot adds up to one PR a
month to the train. `persist-credentials: false` means a future step that pushes must ask for the token on purpose.

**Not fixed, needs the owner:**

- *main has no branch protection and no ruleset* (`GET /branches/main`: `protected: false`; `GET /rulesets`: `[]`).
  Anyone with write access, any agent included, can push to main directly or merge a PR whose ci-completion is red.
  Already listed as "Ruleset canary" in docs/issues/nightly-flakes-2026-12.md. **Owner's decision, 2026-12-17 04:24
  UTC: leave main unprotected.** The risk is accepted, not closed; the merge train's single gate per group is the
  control. *Correction, 11:05 UTC:* the decision card said deploy.yml still refuses to publish an untested commit.
  That was false. Pages still publishes from the branch (`build_type=legacy`; deploy run 49612516545 failed its own
  preflight on it), so every push to main goes live through "pages build and deployment" whatever its tests say.
  Group 11's 7bc12bd7 went live at 09:35 although main's Quality run on it ended red. Pablo was told and asked to
  switch Pages to GitHub Actions or reopen the protection question. deploy.yml's narrowed permissions (#135) stay
  unverified until its first real deploy.
- *The production worker is behind main* (17 of 36 site routes 404 by `qa/worker-routes.mjs`). Known; the redeploy
  thread owns it. No open "Health probe failing" issue exists, which suggests `HEALTH_PING` is not on (the variable
  cannot be read through this session's proxy): unverified.

**Unverified.** The body cap ran in Node 22's undici, not workerd; workerd's `Request.body` is the same WHATWG stream,
but a real chunked upload to a deployed worker was not sent (it would be an attack on production). The CI changes
run for the first time on this PR's own CI.

**Group 11's gate (2026-12-17, job 154106607140).** node-mutation (ops) lost its runner at BC1. Under BC1 the reader
accepts the 2 MiB body, and BS1's `assert.deepEqual` on the whole result made node:assert/strict build a diff of the
Uint8Array (16 KB takes 2.2 GB RSS; 2 MiB exhausts the machine). Locally BC1 counted as killed only because the process
was OOM-killed, so the kill was a crash, not a red assertion: the mutation check did not catch it, because any non-zero
exit reads as killed. Fix: every refusal check compares `verdict(result)`, which is `{ok, reason, size}`, never the bytes.
Re-measured each BC and AHM mutant alone: all fail with an AssertionError (BC5 with the stream's own error), and the
peak RSS of any run is 90 MB. Shared path: any deepEqual whose actual value can become a large buffer under a mutant.
None of the other worker tests compares bodies of more than a few KB.

**Group 11's gate, second round (run 50000455291).** Two more of the same cause: moving the reads into body.js made
older mutants equivalent. (1) `mutation (splits)` WR1 turned off the declared-length check in reports.js, but body.js
made the same check right after it, so nothing changed. The duplicate checks in reports.js and complaints-api.js are
gone, size is judged in body.js alone, WR1 is re-anchored there (split-reports' WR1 test kills it), and BS6 sends each of
the seven routes a small body declaring cap + 1 bytes (BC3 now runs BS1 and BS6). (2) `mutation (billing)` B53 and B54
wrap a whole webhook handler in the alarm recorder; their killer fed a broken stream, which threw before #135 and is a
400 now, so nothing threw before the signature. New test in payment-rails-redteam: the signature header cannot be read
(a Headers whose get throws, built in the test, with no hook in src), on all three rails. The correct code throws
without an alarm, and under B53 and B54 the alarm flag is written; both are killed. Trade-off: the oracle stands for
"any failure before the signature", which is now a header read rather than the stream; BC5 holds the stream case.
Not run here: the browser half of the billing and splits sets (this container's Playwright build does not match its
browser), which the gate runs.

**Retrospective.** Root cause of 1: each reader was written to the same "check the header, then buffer" shape,
copied five times (six with #122), and the earlier oversized-body tests all sent a Content-Length. Root cause of 2 to 4:
workflow defaults (tags, persisted tokens, workflow-level permissions) were never questioned because no test read
them. Shared paths re-run: full `npm run test:core` (3,778 pass, 0 fail, 50 todo), `node qa/mutate.mjs lint` (150
killed). Simulated drift: a seventh reader added with `request.text()` (BS5 names its file and line); a Dependabot
bump that drops the version comment (AH2 names the line); a new workflow with a bare checkout (AH4).

## 2026-12-17 — Dependabot's first run batched eight major action releases (#138)

Source: main 7bc12bd7. #135's `.github/dependabot.yml` grouped every action update into one monthly PR with no limit
on the version step, so its first run (#138, 09:36 UTC) moved all eight actions up by a major: checkout 4.4.0 to
7.0.1, setup-node to 7.2.0, upload-artifact to 7.0.2, download-artifact to 8.0.2, cache to 6.1.0, setup-python to
7.1.0, upload-pages-artifact to 5.0.0, deploy-pages to 5.0.1. Each new commit is the one its tag names (checked with
`git ls-remote --tags`), so the pins are honest. The risk is in the breaking changes. upload-pages-artifact v4 stopped
packing dotfiles (the site's only one is `.nojekyll`, which an Actions deploy does not need), and the other majors were
not reviewed. Root cause: my config. Expected was one small PR a month; observed was eight majors at once, spending
runners while two gates queued. Fix: an ignore rule for `version-update:semver-major` and a group limited to minor and
patch. Test AH6 in tests/node/actions-hardening.test.mjs (red on 7bc12bd7's config, with controls for no rule, a patch
rule and another ecosystem's rule); mutant AHM5. Trade-off: the rule may also hold back a security update that exists
only in a new major. The advisory still shows in Dependabot alerts, and a major upgrade becomes a reviewed PR of its
own. #138 should be closed, not merged. That is left to Pablo.

## 2026-12-14 — A first win that names the exercise and its score; an honest 5-minute button

Source SHA: main `eb55f1a`. Screen: the score card after the first rated take outside a routine (`#first-win-card`, js/app.js `paintScore`). Evidence: code reading and the live page of 2026-12-14 (same hero copy as main); no browser was available in the authoring environment. Pablo asked for Rory Sutherland's "optimize for surprise" and Alex Hormozi's offer ideas across his projects; the plan is outside the repo (growth plan of 2026-12-14).

**Observed.** (1) The first-win card said the same words to everybody ("Guardaste tu primera sesión. La constancia gana a la intensidad: vuelve mañana, aunque sea 5 minutos."), directly under the score card's own "Practicaste con intención. La constancia gana a la intensidad.", so the first win repeated a slogan and named neither the exercise nor the score just earned. (2) Its button "▶ 5 min mañana" / "▶ 5 min tomorrow" opens the same exercise now with a 5-minute timer (`state.pendingMicro`, js/app.js `openExerciseNow`): the label promised tomorrow and the button acted today.

**Routes compared.** (a) Copy only, one new line for every learner: still generic, and it would leave the duplicate slogan. (b) A line built from the take: the exercise's localized title and, when the take was scored (`result.max > 0`), its score, called the starting point, with the promise that the next save of this exercise shows whether it went up. The score card already shows that comparison ("Progreso: a → b", from `lastScore`), so the promise is one the app keeps. A take with nothing scored gets a variant with no number. Chosen: (b). For the button, (a) make it schedule tomorrow, which needs new reminder plumbing; (b) say what it does. Chosen: (b), first "▶ Otros 5 min ahora" / "▶ Another 5 min now", relabelled after review (below).

**Change.** `paintScore` (legacy complexity 28, in the baseline) is split into `scoreCompareHtml`, `scoreBreakdownHtml`, `routineNextHtml`, `firstWinBodyText`, `afterTakeHtml` and `bindScoreActions`, each at most 15, with the same markup, ids and listeners; its baseline exemption is pruned. `retain.firstWinBody` is replaced by `retain.firstWinBodyScore` and `retain.firstWinBodyNamed` in both languages; `retain.firstWinMicro` is relabelled. The body is now escaped before it goes into the card.

**Trade-offs.** A low first score is now named on the first-win card, which a learner could read as a verdict; the line calls it a starting point, and the score was already shown in large type above it. The score is a heuristic from the learner's own ratings and the clock, never a measure of vocal skill (AGENTS.md product limits), and the copy makes no claim beyond "whether it went up". The first win no longer says "come back tomorrow"; the reminder button beside it still offers that. The bundle is not rebuilt in this change (see below).

**Tests.** `tests/insights-first-win.spec.js`: "the first win names the exercise and its score, and the next save shows the comparison it promised" (the card holds "Trinos de labios" and the score History kept, not the old slogan; no comparison on the first take; after "Repetir este" and a second take, no first-win card and "Progreso: <first score>") and "the 5-minute button says now, and opens the exercise now as a 5-minute session" (`microSession` true after the press). Mutants LF106–LF109 (learner-tail): the generic card, a score other than History's, the comparison dropped, the old "mañana" label. Offline, each of LF106–LF108 was planted and the two helpers were run against the real strings: the output lacks the exercise name, shows "65 / 10", or has no comparison line, which the spec's assertions reject. Run here: `qa/check-copy-style.mjs` PASS (97 baselined, none new); `qa/lint-complexity.mjs --baseline-ref origin/main` PASS (260 exceptions); `qa/lint-playwright-waits.mjs` PASS; `qa/asset-versions.mjs` PASS; `node --test "tests/node/*.test.mjs"` 1391 of 1404, the same 13 failing on main here for want of `esbuild` and `@playwright/test`.

**Unverified gates.** The core bundle (`js/bundles/core.js`) still holds the old members: `npm ci --ignore-scripts && npm run assets:bump` installs the pinned esbuild and was not run, so until it is, `npm run lint` fails on `build-bundles --check` and the browser suites run the old card. The new Playwright tests and LF106–LF109 have not run in a browser. The complexity lint ran on eslint 10.1.0, below the pinned ^10.14.

**After review (blind review of PR 114).** (1) Spanish titles are phrases, so "{name}" bare after "de" read wrong for many exercises ("de El poder de la pausa", "de De la pajita a la frase"): the name is now set off as a title, «{name}» in Spanish and “{name}” in English, in both first-win lines. (2) "aquí verás si subió" / "whether it went up" had no subject but "tu punto de partida": it now says "si tu puntaje subió" / "whether your score went up". (3) The button was verbless and "Otros"/"Another" implied 5 minutes already done after what may be a 15-second take: it is now "▶ Practicar 5 min ahora" / "▶ Practise 5 min now" (the English locale spells the verb "practise", as in `rate.practiceMore`); mutant LF109 anchors on the new label. (4) A take with nothing scored (`result.max === 0`) still saves `lastScore` 0, so the next save of that exercise shows "Progreso: 0.0 ↑ x" against a number the learner never saw: `retain.firstWinBodyNamed` no longer promises a comparison ("Guardaste tu primera sesión de «{name}». Queda en tu Historial." / "You saved your first session of “{name}”. It stays in your History."). Storing null for such a take was the other route; it changes what History and the score comparison keep for every unscored take, so the copy change, the smaller one, was chosen, and the 0.0 comparison itself is left as it was on main. Tests: the Spanish flow asserts "de «Trinos de labios» con un <score>" and "tu puntaje subió" and the exact button text; a new English flow asserts “Lip Trills (Warm-up)”, "whether your score went up" and "▶ Practise 5 min now"; a new string test renders both lines for "El poder de la pausa" / "Power of the Pause" in both languages and rejects any comparison promise in the unscored line. Run here, with the machine's tool modules linked in for the run and removed after: `qa/check-copy-style.mjs` PASS (97 baselined, none new); `qa/lint-complexity.mjs --baseline-ref origin/main` PASS (260); `qa/lint-playwright-waits.mjs` PASS; `qa/asset-versions.mjs` PASS; `node --test "tests/node/*.test.mjs"` 1391 of 1404, the same 13 failing for want of `esbuild` and `@playwright/test`. The three browser tests above have not run: CI runs them on the stale bundle until it is rebuilt.

**Required checks not done.** AGENTS.md (task protocol, steps 2 and 5) asks for each task: `npm run lint` and `npm run test:core` green (not met: `build-bundles --check` fails until the bundle is rebuilt, see above); focused browser suites with browser and version logged (not run: no browser here); five recorded red-team passes (malformed input, state/race interruptions, accessibility/occlusion, numerical errors, integration/privacy/CI) — none recorded for this change; four aesthetic/legibility passes (desktop, narrow mobile, high zoom/keyboard, color/animation/locale) — none done, in particular the wrap of the longer first-win body on a narrow phone and its repaint on an ES/EN switch are unchecked. This row stays **unverified** until the bundle is rebuilt (`npm ci --ignore-scripts && npm run assets:bump`), LF106–LF109 and the new tests run in a browser, and these passes are recorded.

**After merging main (2026-12-15).** Main split `paintScore` on its own (`pitchCheckLine`, `scoreCompareHtml` on `VTMetrics.change`, `scoreFeelHtml`, `breakdownRowHtml`, `scoreNextHtml`), so this PR's split was dropped in favour of main's. What is left of this PR in `js/app.js` is `firstWinBodyText` and its call in `scoreNextHtml`, which now takes the exercise. Under main's 1-point `MIN_REAL_CHANGE` a second take can read "Más o menos igual que la última vez (…)" in place of "Progreso: …", so the test checks for the first score in either line. LF108 now cuts main's `if (!change) return "";` guard.

## 2026-12-25 — The improvement loop's first two rounds: focus kept in dialogs, a double press on Stop, held-out pitch

Branch `claude/project-thread-opu9si`, from main `31c59541`. Full record: [docs/79](79-IMPROVEMENT-LOOP.md). Not deployed.

| Field | Entry |
| --- | --- |
| Screen / mode | Every dialog that uses `VTFocusTrap` (plans, account, report, tour); every exercise with Start, Stop and a recording. |
| Evidence | `qa/explore/run.mjs`: 67 of 200 random visits to main ended in an app defect; 1 of the next 200. |
| Actual / expected | Focus fell on the page behind an open dialog: it stays in the dialog. A double click on Stop began a new take and let go of the one just sung: it ends the take and nothing else; a double click on Start ended the take as it began: it runs. A take left halfway left `practice.recUrl` on a released address: it is forgotten with it. |
| Root cause | Browsers drop focus without a `focusin` when a control goes away or a press lands on nothing, and the trap listened to `focusin` alone. Start takes Stop's place under the pointer. Release and forget were two owners. |
| Fix | `js/focus-trap.js` `keepFocus` (a mutation observer and `focusout`); `js/app.js` `onStartStopPress`, `holdStartStop`; `js/practice-engine.js` `dropRecording`. |
| Rejected routes | Focus on the first control (it is Close: the next Enter shuts the dialog). Half a second of dead Start after every Stop, mouse included: it also swallowed a deliberate quick Start, which a dozen existing tests do; a mouse says itself which press is the second. |
| Trade-offs | A deliberate Start or Stop within half a second of the other by finger, or of the clock running out, is ignored with no message. Focus on the dialog itself shows a ring round it for keyboard users. |
| Tests | `tests/explorer-round1.spec.js` (10), `tests/node/explorer.test.mjs`, `tests/node/calibration.test.mjs`. |
| Caught in review | CI (checkout-retry, pricing): a refused checkout gives the pressed plan button its focus back only when focus is on the page, and the trap had now put it on the dialog. `js/app.js` counts either as lost: focus is on what holds the button. |
| Negative controls | LF110 to LF116, XP1 to XP6 (the explorer's own checks), ICAL1 to ICAL5 (the calibration arithmetic), 11 planted defects in the explorer's self-test. |
| Red team | Done: hostile input order and state races (400 random visits), accessibility of focus, calibration arithmetic, privacy (no request leaves the machine). Not done as separate passes: a fresh reviewer, WebKit by hand. |
| Aesthetic passes | The focus ring on a dialog was measured, not judged by eye in every theme. The other three passes were not done: no layout, colour or copy changed. |
| Not verified | Safari and Firefox here (CI runs WebKit), real phones, sign-in and payment, real voices. |

## 2026-12-25 — Using the live app by hand: covered clocks, a question off the screen, a blank error page

Branch `claude/project-thread-opu9si`, on top of the row above. Full record: [docs/80](80-UX-WALKTHROUGH.md). Not deployed.

| Field | Entry |
| --- | --- |
| Screen / mode | Every looped exercise in turns; every pictured exercise after Stop; lanes on a 360 x 640 phone; layout menu; Historial; account dialog; the old-address card; unknown addresses. |
| Evidence | Live site at main `31c59541`, three screen sizes, a real tenor's recording as the microphone, a picture of all 60 exercises running. |
| Actual / expected, root cause | docs/80 section 2, one row per cause. |
| Rejected routes | Bringing the answers up over the review after Stop (the review is what they are answered from, and tests hold it whole). `Cache-Control: no-transform` against the injected analytics script (it also turns off compression at the edge). Naming notes inside `updatePitchStatsLabel` (a legacy function over the complexity ceiling: the names are changed before they reach it). |
| Trade-offs | docs/80 section 3. |
| Tests | `tests/ux-walkthrough.spec.js`, `tests/node/ux-walkthrough.test.mjs`, one more in `noise-bleed.spec.js`; MV7, the readout tests and the production package test extended. |
| Negative controls | WALK1 to WALK13 (`qa/mutants/walkthrough.mjs`, a CI set of its own), OP60. |
| Red team | Hostile input (damaged and refused storage), state and races (reload, Back, two tabs, offline, lost microphone; random visits, docs/79 round 3), keyboard and occlusion. Not done as separate passes: numbers, a fresh reviewer. |
| Aesthetic passes | Looked at: desktop, phone, small phone, both languages. High zoom only as 200 % text on one exercise. |
| Not verified | Real phones, Safari by hand, everything after Google sign-in, payment. |

**2026-12-28, round 4 of the loop.** "Longest note" timed any unbroken sound; the label now says so (docs/79 section 4, item 7). Guard: `tests/node/marketing-copy.test.mjs` with its control. Not deployed.

**2026-12-30, two planted defects that this branch hid.** CI's `mutation (phones)` (run 52326359697, attempt 2, `098d33f8`) let PH20 live: Detener judged where the scroll has put it. Root cause: the cue now also yields under 100 px of lanes, and where Detener is under the page the stage is at its floor, 60 px of lanes, so in a pitch exercise both rules give the same answer and the song test cannot tell which one spoke. The app is right on both; the test had lost its negative control. Expected 25 of 25 killed, observed 24. Rejected: dropping PH20 (the rule still decides alone for the six class lessons, which have no fixed sentence), and a song page with 100 px of lanes and Detener under it (the floor makes that impossible). Now a class lesson started with the page scrolled a little carries PH20. Shared path checked by reading: PH1 to PH6, PH19 and PH21 to PH25 were killed in the same run. Not run on this machine, which has no browser: CI decides.

The same run let NGU10 live in `mutation (noiseui)`: an open card with no height limit reaches the bottom rail, where Stop is. Root cause: the room's note now starts folded, and the test looked at Stop with the note folded only. Expected 22 of 22 killed, observed 21. The test now looks at Stop folded and open. Shared cause of both: a change of what a screen shows first leaves older tests passing without the state they were written for. Searched for others: every test that waits for `#bleed-note` and then judges the open card; "the note says the loop is in turns" and "Comprobar de nuevo" had been changed with the branch, this one had not.

The first version of the PH20 test was red on the correct code (run 52846659633, `708e340b`: the page read at 2 px, expected 0). Its strip had given way as expected. Root cause: the app scrolls smoothly, and the test read the page before the scroll had ended. The song test beside it had the same race and had not lost it yet; both now scroll at once (`scrollPage`).
