# Railway

`railway.ts` is the Railway project `gratos` as [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code):
one service, `docs` (the documentation site, `apps/docs`), built from the root `Dockerfile`, in
two environments, `preview` and `production`. Railway does not read this directory during a
deploy; the Railway CLI applies it, with the token of the environment it applies to, and
`ctx.isEnvironment("production")` gives production its own settings.

`preview` has a second service, `docs-vessel`: the same site on Vessel (`apps/docs-vessel`), built
from its own Dockerfile with the same settings. `production` never has it, and a plan for one
environment says nothing of the other's services.

| Setting           | Both environments                                                              | Production only                                                                                                |
| ----------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Healthcheck       | `/healthz` (the server build loads), 60 s                                      |                                                                                                                |
| `overlapSeconds`  | 20: the new instance serves, the old one keeps serving 20 s, then gets SIGTERM |                                                                                                                |
| `drainingSeconds` | 30: SIGTERM to SIGKILL; the host exits well before (15 s at most)              |                                                                                                                |
| Domain            | the generated `*.up.railway.app` one (preview, by `railway domain`)            | `gratos.dev`, routed to port 8080, attached in the dashboard                                                   |
| Variables         | none declared                                                                  | `PORT=8080`; `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` kept as set by hand (`preserve()`) |

## How it is applied

**Preview.** `.github/workflows/docs-preview.yml` runs on every push to `main` and every pull
request from this repository that touches the site, with the secret `RAILWAY_TOKEN_PREVIEW` (a
project token for `preview`) as `RAILWAY_TOKEN`:

1. `railway config apply --yes` creates the `docs` service on the first run and keeps its
   settings in line with this file after that. It refuses a plan that would delete anything
   (no `--confirm-destructive`).
2. `railway up --service docs --ci` uploads the checkout and builds the Dockerfile.
3. `railway domain --service docs --json` generates the service's `*.up.railway.app` domain on
   the first run, and prints the existing one after that. Generated domains are not part of
   Railway's IaC.
4. It waits, up to 15 minutes, until the domain's `/healthz` reports the uploaded commit and
   this run's deploy id, and `/docs/relay` answers (as production does, below).

`.github/workflows/docs-vessel-preview.yml` does the same for `docs-vessel`. Both apply
`railway.ts`, so they share one queue, the concurrency group `docs-preview`, with `queue: max`
(below). A branch from before `docs-vessel` was added would delete it: its plan is refused, and its
preview fails until it takes in `main`. A revert that takes `docs-vessel` out of `railway.ts` is
refused the same way, and holds up the site's own preview too: delete the service in Railway's
`preview` first.

**Production.** `.github/workflows/docs-production.yml` runs once the `ci` workflow has passed
on a push to `main` (a `workflow_run`), never for a pull request, and only for `main`'s head:
its first job checks that the commit is still `main`'s head, and a late ci run for an older
commit stops there. Deploys are serialized: every run of the workflow waits in one shared
concurrency group, `docs-production`, with `queue: max` and `cancel-in-progress: false`, so one
runs at a time and none is cancelled or replaced (GitHub keeps up to 100 runs waiting, first in,
first out, though it does not guarantee the order; without `queue`, a group holds one pending
run and a newer one cancels it). Once 100 runs are pending, GitHub cancels each new arrival, and
that can be the run for `main`'s head: then nothing deploys the head until its run is re-run
(`gh run rerun <run id>`) once the queue has room. The deploy job checks its commit again once
its run has left the queue, right after the plan, immediately before the apply, and immediately
before the upload, and a commit that is no longer `main`'s head stops there, before it changes
Railway; the run for the new head deploys. A run that starts first finishes, apply and upload
included, before the newer run starts and replaces it, so `main` moving during a run's plan,
apply or upload is harmless, and no older upload can reach Railway after a newer deploy. There
is no manual trigger, so every deploy follows a passing ci run of its exact commit; to deploy
again, re-run the `docs-production` run of `main`'s head (`gh run rerun <run id>`: a re-run
keeps its event and its group, so the same checks apply). It uses the secret
`RAILWAY_TOKEN_PRODUCTION` (a project token for `production`), a secret of the GitHub
environment `production` that only the deploy job names (see "The production token" below):

1. `railway config plan` (read-only, for the log), then the head check, then
   `railway config apply --yes`, as above. In production the file also sets `PORT=8080`, the
   port `gratos.dev` routes to (the domain itself is attached in the dashboard: "The domain and
   its DNS" below). Applying it again changes nothing. A plan that would delete something (a variable set on
   the service by hand and not declared here, say) is refused, and the run fails before it
   deploys. The apply and the upload are two steps, not one transaction: a run that fails
   after the apply (in the upload, or in the wait) leaves the applied settings in place, and
   the next run of `main`'s head (a new commit, or a re-run) applies them again, which changes
   nothing, and deploys.
2. The head check again, then `railway up --service docs --ci`, which uploads the commit with
   `apps/docs/deploy.json` written into it,
   `{ "commit": "<sha>", "deploy": "<run id>-<run attempt>" }` (in the upload only, never
   committed; no ignore file drops it, and the Dockerfile copies it into the image); Railway
   builds it, waits for `/healthz`, moves traffic to it, and stops the old instance (SIGTERM
   after `overlapSeconds`).
3. The run polls `https://gratos.dev/healthz`, every 10 s for up to 15 minutes, until it reports
   that commit and this run's deploy id, and `/docs/relay` answers, and fails otherwise, naming
   what gratos.dev still serves. The CLI's exit is not enough: 5.74.1 exits 0 in CI mode when
   its status stream ends before the deployment's verdict (`src/commands/up.rs`), which would
   end the run, and release the queue, while the new deployment still builds, with the site
   still serving the previous one. Nor is the commit alone: on a re-run of the commit already
   live, the old instance reports that commit at once, while the new upload still builds. The
   deploy id (`github.run_id`-`github.run_attempt`) is new on every run and every re-run, so
   only the new instance reports it. Only this check ends a successful run.

`/healthz` reports `"unknown"` for both wherever no deploy wrote the file (or either value is
invalid): `pnpm dev`, the tests, and CI's image (`docs-e2e` checks it). The preview writes the
commit it checked out and its run's deploy id the same way and waits for both too: `main`'s
commit on a push, and on a pull request the merge commit `actions/checkout` builds (the head
merged into the base), so its `/healthz` reports that merge commit, not the pull request's
head.

**The production token.** The deploy job runs in the GitHub environment `production`
(`environment: { name: production, url: https://gratos.dev }`; the `eligible` job does not), so
the token can live in that environment, out of reach of any other run. A pull request from this
repository can change a workflow, and its run reads every repository secret; it cannot read an
environment's secret when the environment's deployment branches are `main` only, because the
rule is matched against the run's `GITHUB_REF`, which is `refs/pull/<n>/merge` for a pull
request and the branch for a push elsewhere. The production run passes: a `workflow_run` run's
`GITHUB_REF` is the default branch, `main` (GitHub's docs:
[Deployment branches and tags](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#deployment-branches-and-tags),
"matched against the `GITHUB_REF` of the workflow run", and
[`workflow_run`](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run),
`GITHUB_REF`: "Default branch"). It was set up on 2026-12-02 (docs/plan.html, "Clean-up after
0.4.0", O1): the environment's rule, then its secret, proved by a production deploy of `main`'s
head that `/healthz` reported, then the repository secret deleted and a second deploy proved.
The maintainer does this, and an agent never changes repo settings; that time was a one-time
exception, done by an agent at the maintainer's explicit request. The workflow works before,
during and after the steps, since a job reads an environment's secret first and the repository's
otherwise. To set it up again in this repository (after the environment was deleted, say):

1. In **Settings → Environments**, create the environment `production` (or keep the one the
   first run created; a run creates a missing environment with no rules).
2. Under **Deployment branches and tags**, choose **Selected branches and tags**, and add the
   branch rule `main`. Nothing else.
3. Under **Environment secrets**, add `RAILWAY_TOKEN_PRODUCTION` with the production project
   token.
4. In **Settings → Secrets and variables → Actions**, delete the repository secret
   `RAILWAY_TOKEN_PRODUCTION`.

Check it with `gh api repos/sync/gratos/environments/production --jq '.deployment_branch_policy'`
(`{"protected_branches":false,"custom_branch_policies":true}`),
`gh api repos/sync/gratos/environments/production/deployment-branch-policies --jq '.branch_policies[].name'`
(`main`), and `gh secret list` (no `RAILWAY_TOKEN_PRODUCTION`; `gh secret list --env production`
has it). A run whose commit main has left records a deployment in the environment too, though its
steps skip the apply and the upload.

The preview's token stays a repository secret: the preview deploys every pull request from this
repository, whose `GITHUB_REF` is `refs/pull/<n>/merge`, so an environment for it would have to
allow pull requests' refs, and then a modified workflow in a pull request could name it just as
well. Its token reaches only the `preview` environment of the Railway project, which serves
nothing users rely on.

`queue` is newer than the workflow linters: actionlint 1.7.12 (`unexpected key "queue" for
"concurrency" section. expected one of "cancel-in-progress", "group"`) and action-validator 0.6.0
(`Additional property 'queue' is not allowed` at `/concurrency`) reject it, and accept the rest of
the file. GitHub's docs are the authority
([Control the concurrency of workflows and jobs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency));
CI does not run either linter. `apps/docs/test/productionWorkflow.test.ts` checks the group and
the order of the steps.

**The domain and its DNS.** `gratos.dev` was bought through Railway, whose DNS for the domains it
sells is managed by Railway: attaching the domain to the service is the whole setup, with no
record to add by hand, and Railway issues the TLS certificate. Railway's configuration cannot
attach it: a `domains` entry for it fails the plan with "Custom-domain registration is not
supported by Railway configuration. Add gratos.dev in the dashboard". So it is attached once, by
hand:

1. A service belongs to the whole project, and exists in an environment once it has been
   deployed or configured there. The first production run's apply adds `docs` to `production`
   (never create a second service: its name must be unique in the project).
2. In the dashboard, with the environment set to `production`, open `docs`, then **Settings →
   Networking → Custom Domain**, and add `gratos.dev` with the port 8080. Do it while that first
   run waits for gratos.dev (its last step waits 15 minutes), or after: a run that timed out
   passes once re-run, since a re-run uploads again.
3. Check that the domain shows its certificate as issued (it can take a few minutes).

If `gratos.dev` is attached anywhere else (the preview's `docs` service, or another project),
detach it there first: a domain is attached to one service only.

The traces' variables are set on the production `docs` service by hand, never in this file or in
GitHub: `OTEL_EXPORTER_OTLP_ENDPOINT=https://api.honeycomb.io` and
`OTEL_EXPORTER_OTLP_HEADERS=x-honeycomb-team=<key>`. Set them before the first production apply:
the file keeps them as they are (`preserve()`). Without them the site exports nothing. A
malformed header list (an entry that is not `key=value`, or a value with a line break once
percent-decoded) is logged at startup by the entry's position, never its value, and the site then
runs without exporting; so is a header list with an endpoint that is not `https` (the headers
would travel in the clear). An `http` endpoint without headers (a local collector) exports.

By hand, from the repository root, with an environment's token or after `railway login` and
`railway link` (project `gratos`, environment `preview` or `production`):

```sh
pnpm install --frozen-lockfile   # the `railway` SDK, which evaluates railway.ts
railway config plan              # read-only: what apply would change
railway config apply             # asks before it changes anything
```

The CLI is pinned in both workflows (`@railway/cli`), and the SDK in the catalog (`railway`).

## Rolling back

A deploy that fails its wait, or a release that turns out faulty after it, is not undone by the
workflow: re-running it deploys the same commit again. To return to a known-good release:

1. In Railway, open the production `docs` service's **Deployments**, and choose **Rollback** on
   the last good deployment (its message says `main at <sha>`). Railway redeploys that
   deployment's image, and `/healthz` reports its commit and deploy id again.
2. Revert the faulty commit on `main` through a pull request, and make it the next merge to
   `main`: every merge deploys `main`'s head, so a merge that still contains the faulty commit
   would replace the rolled-back release. The revert's merge deploys as usual.

Railway offers Rollback only for a deployment still inside the plan's image retention. Past it,
skip step 1: the revert in step 2 restores the site on its own, once its deploy finishes.

## Checking production

From `apps/docs`, against the live site:

```sh
DOCS_URL=https://gratos.dev pnpm test:lighthouse    # Lighthouse, as in docs-e2e (90+, median of 3)
DOCS_URL=https://gratos.dev pnpm test:axe           # axe on every route, light and dark, 390 and 1440 px
DOCS_URL=https://gratos.dev pnpm deploy:check       # during a deploy: pages and subscriptions, 10 min
```

`deploy:check` (`scripts/deploy-check.ts`) loads a page every 500 ms and runs search
subscriptions back to back while a deploy happens, prints each change of build, and fails on a
page that does not load or a subscription that fails (a status other than 200, or a `next`
event with GraphQL errors, even one followed by `event: complete`). A subscription that ends without
`event: complete`, or gets a 503 `SERVER_SHUTTING_DOWN`, is what a deploy is meant to cause: it
is counted, and the client subscribes again. Run it from a checkout of the commit being deployed
(its persisted documentIds must be the deployed build's).
