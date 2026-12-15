# Agent instructions

Canonical project instructions: [`AGENTS.md`](./AGENTS.md) at the repository
root (`vocal-singing-training/AGENTS.md`). Read and follow that file before
making changes. Audit status: `docs/40-PRODUCTION-AUDIT-2026-11-01.md`.

Per task and round: follow the falsifiable-test and preexecution/source-drift
contracts in `AGENTS.md`; run `npm run lint` (modified complexity <=15),
`npm run test:core`, focused browser tests and defect mutations.
Tautological tests are harmful: preserve the wrong-behavior counterexample.
Learner-facing text follows the "Learner copy" section of `AGENTS.md` (plain whole
sentences, no contrast frames or staccato runs); `node qa/check-copy-style.mjs` gates it.

Deployment ownership/recovery contract: `docs/53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md`.
Keep ignored private ownership records current after account or deployment changes.


## BreathFlow: investigación, demostraciones y anti-tautologías

**Documento revisable:** [docs/56-BREATHFLOW-EVIDENCE-BASED-DESIGN.md](./docs/56-BREATHFLOW-EVIDENCE-BASED-DESIGN.md). Matriz de fuentes/funciones/estados: [data/breathflow-evidence-design.v1.json](./data/breathflow-evidence-design.v1.json). Ningún método se llamará clínicamente validado por una ilustración, pitch/RMS o checklist.

En **cada tarea y cada ronda**: (1) comparar al menos dos rutas y el ideal de un docente/foniatra/UX experto; (2) escribir resultado correcto, contraejemplo y medida observable; (3) exponer **todos** los trade-offs; (4) probar el caso positivo y un mutante/estado corrupto que deba fallar; (5) revisar regresiones de plan, semana/mes, audio, perfiles, mobile/AT y origen desplegado; (6) apuntar pruebas no ejecutadas como **no verificadas**; y (7) red-team cinco dominios con evidencia (ciencia, recursos/races, accesibilidad, motivación y drift/integración).

Comandos por tarea/ronda (ejecutar o registrar bloqueo, nunca simular resultados):

    npm run lint
    npm run test:core
    node --test tests/node/breathflow-evidence-design.test.mjs
    # En rama donde BreathFlow sí existe:
    node qa/mutate-breathflow.mjs
    npx playwright test tests/breathflow.spec.js --project=chromium

**chore(lint):** el gate existente en qa/lint-complexity.mjs exige McCabe modified <=15 para cada función nueva/modificada; no ampliar la baseline. El gate fuente y mutantes deben rechazar que una función/propuesta en PR se anuncie en main y errores de oracle que conviertan tests rotos en éxitos. La regla canónica y más extensa sigue en [AGENTS.md](./AGENTS.md).

Skill-focus implementation handoff: [docs/57-SKILL-FOCUSED-SETS.md](./docs/57-SKILL-FOCUSED-SETS.md).
Every task and round: source fault + correct observable case; no tautologies; npm run lint (chore(lint) modified CC <=15), npm run test:core, node --test tests/node/skill-sets.test.mjs, and browser skill flows. Red-team science, race/ledger, accessibility/mobile, gamification/privacy and catalog drift. Unrun physical/device checks remain unverified.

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

## Post-merge release preflight

Follow the canonical post-merge generated-asset preflight in [AGENTS.md](./AGENTS.md). After **every** merge/rebase or bundle-member change, reconcile source first; use the pinned build (`npm run assets:bump`) rather than manual generated edits. Check both bundles, every direct consumer including nested pages, and the manifest, then prove a second build is byte-identical. Run `npm run lint` (modified cyclomatic complexity ceiling 15), the combined drift regression in `tests/node/build-bundles.test.mjs`, full core and affected browser/mutation suites; preserve failure traces and report unverified gates. Verify current PR head and base before publishing and require new CI for the repaired SHA.

## CI completion and independent diagnostics

Never skip, disable, quarantine, or count an unexplained cancelled/failed test as a pass to get green CI. A required check that is skipped can be treated as successful by GitHub; see https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks . Independent suites must run without another suite's success as a prerequisite; each mutation set must first establish its own unmutated baseline. The `ci-completion` job checks every mandatory PR job family's result even after failures. A draft PR runs contracts, integration-focus and perf-budget only; the other families wait for ready for review (`ready_for_review`), and ci-completion stays red on a draft, saying so. Never make ci-completion skip drafts: a skipped required check reads as success until the ready run's verdict exists (tests/node/quality-tiers.test.mjs). Require this check in branch protection (verify administratively; do not assume a workflow alone configures protection), and inspect every matrix child on the final SHA. Nightly/manual sweeps, wide mutations and preview remain separate release evidence. Run `node --test tests/node/ci-completion.test.mjs`, lint and full core, and plant a skipped dependency or missing gate. Any unexpected skip, cancellation, missing job, infrastructure failure or stale SHA remains a release blocker. Group similar failures and preserve logs before rerunning. Trade-off: failed PRs consume more runner minutes but surface independent defects in one round.

## Hosted runner setup versus execution (PR #84)

Classify cancellations by step duration and logs. Keep mutation execution bounded at 25 minutes and reserve separate setup/cleanup budgets; retain every mutant and its original command across partitions. Never add arbitrary mirrors or disable signature checks. Use actual start, ledger and focus oracles for elapsed-practice tests; retain frame replay for animation/DSP tests. Run `node --test tests/node/ci-apt-mirrors.test.mjs tests/node/mutation-matrix.test.mjs`, lint, full core and affected browser tests. Simulate missing mirrors, hostile URLs, dropped mutation rows and missing budgets. Do not equate fixture validation with hosted execution. Sources: https://github.com/actions/runner-images/issues/14594 ; https://github.com/openclaw/openclaw/pull/200992 ; https://playwright.dev/docs/api/class-clock .
