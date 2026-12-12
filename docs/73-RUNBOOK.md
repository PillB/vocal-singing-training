# Runbook: deploy and check Vocal Studio

Last checked against main: 2026-12-12. The details, the failure modes and the rollback
receipts are in [docs/53](53-DEPLOYMENT-OWNERSHIP-AND-RECOVERY.md); this page is the short
path with commands to paste. `tests/node/runbook.test.mjs` fails when a name, a pin, a flag
or an address below stops matching the code.

Vocal Studio has two parts that deploy separately. Deploying one never updates the other.

| Part | Where it runs | How it deploys |
| --- | --- | --- |
| Website | GitHub Pages, https://pillb.github.io/vocal-singing-training/ | By itself: workflow "Deploy to GitHub Pages" after "Quality and production regressions" passes on main |
| Backend | Cloudflare Worker `vocal-studio-entitlements` with D1 and KV | By hand from the owner's computer: `./wrangler.sh --deploy` |

## 1. Website

### One-time switch (owner, about 2 minutes)

The workflow publishes only once the repository's Pages source is GitHub Actions. Until then
GitHub's own branch build keeps publishing every push to main, tested or not, and each
"Deploy to GitHub Pages" run fails at its preflight with that instruction.

1. Open https://github.com/PillB/vocal-singing-training/settings/pages
2. Under Build and deployment, set Source to **GitHub Actions**.
3. Re-run the newest "Deploy to GitHub Pages" run (Actions tab, open the run, Re-run all jobs),
   or paste this if the GitHub CLI is installed:

```bash
gh run rerun "$(gh run list -R PillB/vocal-singing-training -w "Deploy to GitHub Pages" -L 1 --json databaseId -q '.[0].databaseId')" -R PillB/vocal-singing-training
```

A re-run deploys only if the commit it tested is still main's tip; otherwise the next green
Quality run on main deploys the newer commit by itself.

### Every release after that

Nothing to type: merge to main, and the site updates once that commit's Quality run is green.
"Deployed Pages verification" then checks the live page and every versioned file against the
commit and runs a live browser smoke test.

### Check from the owner's computer which commit is live

Runs in a subshell, so a failed step stops the block without closing the terminal. It uses a
separate folder (`../vocal-singing-training-main`) so the owner's working checkout, which holds
private resource ids, is never switched or pulled.

```bash
(
  set -euo pipefail
  cd ~/Documents/GitHub/vocal-singing-training
  git fetch origin main
  if [ -d ../vocal-singing-training-main ]; then
    git -C ../vocal-singing-training-main checkout --quiet --detach origin/main
  else
    git worktree add --quiet --detach ../vocal-singing-training-main origin/main
  fi
  cd ../vocal-singing-training-main
  git log -1 --format='main is %h, %s'
  node tests/helpers/live-release.mjs
)
```

"Live release verified" means the live site is that commit. A hash mismatch right after a merge
usually means the deploy is still running (Actions tab).

### Roll back the website

Revert the bad commit on main (a PR, or `git revert <sha>` and push). The revert goes through
the same tests and deploys like any other commit; there is no deploy that skips them.

## 2. Backend

### What blocks a production deploy today

The site calls the Worker at `https://vocal-studio-entitlements.vocalstudio-pe.workers.dev`
(`js/billing-config.js`). The Cloudflare account that owns it is unknown, so nobody can deploy
to it. The owner's own account holds a replica (`...pablo-illescas-buendia.workers.dev`) that no
site uses. Deploying the replica changes nothing learners see.

Production moves only after the owner decides, in this order:

1. Find the account that owns `vocalstudio-pe` (search email for at most 30 minutes), or decide
   to move production to the owner's own account.
2. If moving: decide what happens to licences signed with the old key (they will not verify
   against the new one), then an agent opens one PR that points `apiBaseUrl` and every page's
   Content Security Policy at the new Worker and bumps the asset versions.
3. Deploy the Worker below, then merge that PR.

### Deploy the Worker (owner's computer, about 10 minutes)

Needs Node 22 or newer, Python 3.11 or newer, git, and `.deployment-local/cloudflare.json` filled
from the private inventory (docs/53). The wrapper fetches main from GitHub itself and deploys
exactly that commit, so local edits never ship. `git pull --ff-only` refuses rather than merging
if the checkout has local changes to a file main changed; then clone afresh and copy
`.deployment-local/` across.

```bash
(
  set -euo pipefail
  cd ~/Documents/GitHub/vocal-singing-training
  test -f .deployment-local/cloudflare.json
  git fetch origin main
  git switch main
  git pull --ff-only origin main
  npx --yes wrangler@4.144.0 whoami
  ./wrangler.sh --plan
)
```

Read the plan's output: the commit, the account, the bindings, the signing key and a D1 restore
point must all pass. Then deploy:

```bash
(cd ~/Documents/GitHub/vocal-singing-training && ./wrangler.sh --deploy)
```

It ends with "Deployment verified; analytics off. Receipt: ..." and has checked that
`/v1/health` names the deployed commit. Keep the receipt: it holds the version to roll back to
and the D1 restore point. `--enable-events` turns analytics on and is a separate decision
(privacy, docs/34).

### Roll back the Worker

```bash
CLOUDFLARE_ACCOUNT_ID=<account id from the receipt> npx --yes wrangler@4.144.0 rollback <previousVersion from the receipt> --name vocal-studio-entitlements
```

A rollback restores code, not data. Restoring D1 to the receipt's `d1Bookmark` throws away every
sign-in, trial and progress written since; docs/53 says when that is worth it.

## 3. Alarms

The scheduled health check (`.github/workflows/health-ping.yml`) runs only when the repository
variable `HEALTH_PING` is `on`, and probes `ENTITLEMENTS_BASE`. Neither is set, so every
scheduled run is skipped. Set both under Settings > Secrets and variables > Actions >
Variables. It opens an issue when the backend fails its probe, which it will today against the
stale production Worker; that red is correct.

## What this page cannot promise

- That the Worker deploy works on the owner's computer: it needs the private config and a
  Cloudflare login that no agent has. It was last run successfully on 2026-11-25 against the
  replica (docs/53).
- That the live backend is healthy: no agent can reach it, and the alarm is off.
- Payments: no provider is configured on any backend.
