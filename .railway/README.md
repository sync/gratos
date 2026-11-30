# Railway

`railway.ts` is the Railway project `gratos` as [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code):
one service, `docs` (the documentation site, `apps/docs`), built from the root `Dockerfile`.
Railway does not read this directory during a deploy; the Railway CLI applies it.

## How it is applied

The preview workflow (`.github/workflows/docs-preview.yml`) applies it on every run, before it
deploys, with the repository secret `RAILWAY_TOKEN_PREVIEW` (a project token for the `preview`
environment) as `RAILWAY_TOKEN`:

1. `railway config apply --yes` creates the `docs` service on the first run and keeps its
   settings in line with this file after that. It refuses a plan that would delete anything
   (no `--confirm-destructive`).
2. `railway up --service docs --ci` uploads the checkout and builds the Dockerfile.
3. `railway domain --service docs --json` generates the service's `*.up.railway.app` domain on
   the first run, and prints the existing one after that. Generated domains are not part of
   Railway's IaC.

By hand, from the repository root, with the same token or after `railway login` and
`railway link` (project `gratos`, environment `preview`):

```sh
pnpm install --frozen-lockfile   # the `railway` SDK, which evaluates railway.ts
railway config plan              # read-only: what apply would change
railway config apply             # asks before it changes anything
```

The CLI is pinned in the workflow (`@railway/cli`), and the SDK in the catalog (`railway`).
Production (its environment, domain and deploys from `main`) is D8's (`docs/plan.html`).
