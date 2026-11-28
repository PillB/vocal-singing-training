# State-machine integration context

Evidence 2026-11-28 UTC. Publication: **local issue context draft**, related
to existing [release issue29](https://github.com/PillB/vocal-singing-training/issues/29)
and [PR63](https://github.com/PillB/vocal-singing-training/pull/63).

The source inventory, diagrams, alternatives, research and five adversarial
passes are in [docs/63](../63-STATE-MACHINE-ATLAS.md). Use the final deployment
receipt for source truth; this document does not assert a new feature is live.

Reproduced and corrected locally:

- Invalid session cursors (negative/fractional/out-of-range and terminal/status
  contradiction) could expose undefined steps or misleading progress. Read
  validation rejects them without destroying raw recovery data. SM1/SM3.
- Duplicate completion advanced an already completed routine and rewrote its
  cursor. Terminal completion is idempotent. SM2.
- Signed account trial plan is `pro_monthly`, so plan-only detection called it
  Pro and hid its trial nature. Detect verified signed source and keep trial
  period separate from the shorter verification horizon. SK9/expired-token
  negative control and signed browser flow.
- Header overflow at200% CSS scale is measured at1286px in a1280px viewport.
  Allow controls to shrink/wrap; preserve overflow and pointer checks. LF29.

Exact-head failed run46104870868 also exposes fixture prerequisites: the
weekly day-goal panel is deliberately absent until practice, and Safari's
instance-only mic hold misses prototype dispatch. Corrected without changing
the production first-use or microphone contracts.

Unresolved measurement risk: an unseeded100Hz fan generated early speech in
one full-browser run. The original waveform was not saved. Three fixed seeds
now preserve reproducible engine cases with unchanged strict outcomes; keep
the deterministic VAD floor and whisper/voice counterexamples. Do not claim
this alone proves the false positive impossible. Capture frames, spectrum,
sample rate and seed if a new failure occurs before changing thresholds.

Acceptance: lint/new-function complexity<=15; full core with known TODOs
explicit; every planted session/access defect killed; focused Chromium and
WebKit/phone interaction tests; month usage and cross-tab consistency; exact
merged tree, deployed bytes and live Playwright journeys. Physical iOS audio,
teacher/novice and assistive-technology checks remain distinct release gates.

Completed head0ec20ea:37CI checks passed,3reviewed skips,2mutation failures.
LF9's duplicate mode finalization no longer changes foreground duration, so
the test must also observe exactly one real finalizer call across Stop,
reflection and navigation. C14's old bad-index fixtures also had invalid
statuses, so the status validator masked index-guard removal; six new cases
corrupt only the index of a valid session. Both original mutants remain.
The new head requires fresh baseline/mutation CI before merge. The release
watcher stopped without merging. See the dated ledger for primary evidence,
negative controls and the distinction between local and hosted verification.
