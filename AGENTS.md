# Gratos agent guide

Gratos is an Effect-native reimplementation of [Grats](https://github.com/captbaritone/grats)
(vendored from its last TypeScript release, v0.0.36) plus a small GraphQL server core,
a plugin system and an Effect layer. The approved plan is `docs/plan.html`; it is the
source of truth for scope, milestones and acceptance criteria.

## Packages

- `gratos` (`packages/gratos`): the Effect-aware compiler, vendored from Grats. Its CLI binary is `gratos` (never `grats`). The dev boot step is the lazy `gratos/dev` entry (types from `src/devApi.ts`, so consumers never typecheck the engine).
- `gratos-server` (`packages/gratos-server`): the GraphQL server core and plugins, with the Effect layer at `gratos-server/effect`.
- `examples/orders`: the example app. `pnpm dev` there is the live-reload loop (`gratos dev`: a save regenerates the schema and reloads the app in the same process); its Gratos config is `src/tsconfig.json`.
- `apps/docs`: the documentation site, which is also the demo (docs/plan.html, "Documentation site plan"): a Gratos schema served by gratos-server, and a React Router app on Relay, in one Node process (`src/host.ts`). `pnpm dev` there serves Vite, the pages and `/graphql` on one port; `pnpm build` then `pnpm start` runs the production build. Its Gratos config is `src/schema/tsconfig.json`; `relay-compiler` (the `relay` task, after `codegen`) writes `src/generated/relay/`. `pnpm test` is browserless; `pnpm test:e2e` runs Playwright against a running server (`DOCS_URL`, the production container in CI).

`gratos` and `gratos-server` are publishable (public npm, docs/plan.html F7);
`examples/orders`, `apps/docs` and the root stay `private: true`. The two packages' peers are literal caret ranges, never
`catalog:` (pnpm would pack the catalog's exact version), with the same packages as `catalog:`
devDependencies.

## Toolchain

- Node 26 (`.node-version`). Packages run from source through Node's type stripping; there is no build step in the workspace.
  The tarballs are built only by each package's `prepack` (`tsconfig.build*.json` into the gitignored `dist/`), and
  `publishConfig` points `exports`, `bin` and `imports` at `dist/`. `node scripts/install-test.ts <dir> --peers min|newest|core`
  installs the tarballs that `pnpm --filter "./packages/*" pack --pack-destination <dir>` writes into a project outside the
  workspace and runs them there (CI's `pack-check` jobs; not part of `pnpm check`). Given a `changeset pack` output instead,
  it tests the tarballs that output's `publish-plan.json` publishes ("Releasing" below).
- pnpm 12 (`packageManager`). Node 26 has no corepack: install with `npm i -g pnpm@12.26.0`. In CI, `pnpm/action-setup`.
- Turborepo: `pnpm check` runs everything (`turbo run check`). Read `node_modules/turbo/docs` before changing `turbo.json`.
- TypeScript 7 (`tsc --noEmit` per package). The compiler talks to TypeScript only through `packages/gratos/src/ts/`.
- oxfmt (`pnpm fmt`) and oxlint with `@cloudflare/oxlint-config` and Effect's rules (`@effect/tsgo`'s `recommended`
  preset). `pnpm lint` is `effect-tsgo oxlint . --deny-warnings`: stock `oxlint` cannot load the `effecttsgo`
  plugin, so an editor starts Oxlint's language server as `effect-tsgo oxlint --lsp`. The tsconfigs load the Effect
  language service (`@effect/language-service`) with its diagnostics off, since Oxlint reports them; stock
  TypeScript 7 ignores it, so an editor starts its TypeScript server as `effect-tsgo tsc --lsp --stdio`.
  That runs the installed `typescript` when the pinned `@effect/tsgo` supports it, and otherwise its newest
  supported build (`effect-tsgo tsc --version` names it), so while the pinned `@effect/tsgo` doesn't list the pinned
  `typescript`, the editor's diagnostics can differ from `tsc --noEmit`, which is the one that counts.
- vitest with `@effect/vitest` (`it.effect`).

## Rules

- Never edit generated files (`**/src/generated/*`). Run `pnpm codegen` and commit the result.
- All TypeScript compiler API access goes through `packages/gratos/src/ts/`.
- The engine imports TypeScript as `#typescript`: the TypeScript 7 facade in `src/ts/`, at runtime and
  for typechecking (its types are in `src/ts/types.ts`). `typecheck` also checks the engine against
  TypeScript 5.9.2's declarations (`tsconfig.ts5.json`), as the docs site runs it on 5.9.2.
  `src/compileSource.ts` is the exception to the rule above: it runs only on TypeScript 5.9.2, and
  imports it as `typescript-baseline`.
  The package's `test` script runs the fixture suites twice, at the same time, as two Vitest projects:
  on TypeScript 7, and on TypeScript 5.9.2 through `vitest.parity.config.ts` (parity bar (b)). Both
  must stay green with the same snapshots. One project alone: `vitest run --project ts7` or `--project ts5`.
- `gratos-server` runs on gqqql (https://github.com/kitten/gqqql): the `@gqqql/*` packages, which pin each other exactly and share
  private state, so the catalog moves them together. We carry no fork: what gqqql does on purpose, Gratos does too.
  The compiler checks a schema with it too. Only `packages/gratos-server/src/engine/` and `packages/gratos/src/graphql/`
  import it (a lint rule); everything else, the docs site included, uses `gratos-server/graphql`. `test/comparison/` runs the same operations on graphql-js and must stay green: a difference is
  either fixed in the engine folder or listed there and in `server.md`. `GRATOS_COMPARE=<count>` and
  `GRATOS_COMPARE_FROM=<seed>` run more generated operations. `test/hostile.test.ts` runs hostile requests in 256 MB.
- The compiler's GraphQL nodes, printer and docblock syntax are its own, in `packages/gratos/src/graphql/`. gqqql decides whether
  a schema is valid, and `src/compiler/validations/validateSpec.ts` finds the TypeScript behind each error and words it.
  `packages/gratos/test/comparison/` checks both against graphql-js, a devDependency for tests only, with the same two variables.
- Never use `--preserve-symlinks`, injected dependencies or `pnpm deploy`: they break type stripping of workspace packages.
- Only erasable TypeScript syntax (`erasableSyntaxOnly`): no enums, namespaces or parameter properties.
- Gratos' own docs live under `packages/gratos/llm-docs/gratos/`: `effect.md` (Effect resolvers, the server's Effect layer and its contracts — read it before writing an Effect resolver), `differences.md` (what Gratos removed or renamed from Grats: the `gratos` binary, the `gratos` import, no `--watch`, `--fix` or `locate`), and `server.md` (`createServer` and its options, the hooks in call order, the HTTP matrix, the plugins and their order).
- Code blocks in the docs tagged `file=<path>` must match that file (`examples/orders/test/docs.test.ts`): change both together.
- `skills/gratos/SKILL.md` is the agent skill users install with `npx skills add sync/gratos --skill gratos` (skills.sh). It maps the API and points at `llm-docs/gratos/`; when a change makes it wrong, update it in the same PR. Its `file=` blocks are checked like the docs'.
- Parts of the compiler under `packages/gratos/src/compiler/` and the original fixtures originate from Grats v0.0.36 (MIT; see `packages/gratos/NOTICE`), and are maintained as ordinary code in this repo.

## Upgrading a pinned dependency

Every version is pinned exactly in `pnpm-workspace.yaml`'s `catalog:`. The weekly canary (`.github/workflows/canary.yml`) shows which newer release breaks `pnpm check`. An upgrade is its own PR:

1. Bump the `catalog:` entry, with the `@effect/*` packages at the same version as `effect`, then run `pnpm install` (a release younger than `minimumReleaseAge` needs `minimumReleaseAgeExclude` lines).
   `@effect/tsgo` has its own versions: each release supports exact `typescript`, `oxlint` and `tsrs` versions (the table at the top of its README), so moving one of those may need a newer `@effect/tsgo` in the same PR.
2. Run both parity runs with `pnpm --filter gratos test` (TypeScript 7 and 5.9.2, same snapshots), then `npx turbo run check --force`.
3. Run the bench: `pnpm --filter gratos bench` and `pnpm --filter orders-example bench:compiler`. If the file count changes, `test/filesLoaded.test.ts` fails: record it with `bench --record`.
4. For the `@gqqql/*` packages, moved together, run `pnpm --filter gratos-server test`: `test/upstreamFacts.test.ts` fails when a workaround of the engine
   folder is no longer needed (the failure names it), and the comparison when an answer changed. Soak it once with
   `GRATOS_COMPARE=20000`, run `pnpm --filter gratos test` for the compiler's comparison, and run `pnpm --filter gratos-server bench:server`, which bounds each variant against graphql-js.

The workflows' actions are pinned too, each to a commit with its version in a comment (`uses: actions/checkout@<sha> # v7.0.1`; a test checks it), because a tag can be moved to other code. Dependabot (`.github/dependabot.yml`) opens one PR a week for them. It gets no secrets, so its PRs have no preview deploy.

## Releasing

Changesets versions and publishes the two packages (`.changeset/config.json`). They are `fixed`: they always share one version. `examples/orders` and the root are private and never versioned.

- **From Sources to npm.** The release workflow runs on GitHub, so `main` goes there from Sources ("Delivery" below). Publishing
  from Sources and merging on GitHub are the owner's: an agent merges a pull request on GitHub only when the owner asks for that one, in
  that thread. Tell the owner when a step is due.

  GitHub allows only merge commits on this repository: a squash or a rebase gives the commits new ids, and the two `main` branches part.
  Merge there with `gh pr merge <number> --merge --match-head-commit <sha>`.

  1. Changesets land on Sources' `main`, each with the change it belongs to.
  2. The owner publishes `main` from Sources' **Publish** tab to a new branch on GitHub, and opens a pull request there: GitHub's
     `main` requires the `ci` check.
  3. The owner merges that pull request.
  4. The workflow opens or updates the Version Packages PR (`changeset-release/main`). The owner approves its CI (below).
     Merging it publishes to npm, so it needs the owner's explicit word.
  5. Run `sources sync`, then `git fetch origin`, and check that `origin/main` has the version commit before anything else merges on Sources:
     until then it has the used changesets and the old versions. If `sources sync` opens a pull request instead, the owner merges that
     one on Sources, which gives it a merge commit by itself.

  If the two `main` branches have parted all the same, force-push nothing. Run `sources sync`: the pull request it opens joins
  them. Tell the owner.

- **Adding a changeset.** A PR that changes what a user of either package sees adds one: run `pnpm changeset`, pick the bump, and write a short user-facing summary. It lands as a file in `.changeset/`, committed with the change. A PR that changes nothing a user sees (tests, CI, docs in this repo) needs none.
- **The scripts.** `pnpm run release` (`scripts/release.ts`) does everything before the publish, for a release by hand: it writes the publish plan (`changeset publish-plan`, the versions the registry lacks) and stops there when the plan publishes nothing; otherwise it runs the gate (`release:gate`: `pnpm check`), packs that same plan (`changeset pack --from-publish-plan … --out-dir .pack`), and runs the install test on exactly those tarballs for `min`, `newest` and `core` (`release:test`, reading `.pack/publish-plan.json`). `pnpm run release:pack` (`release.ts --pack-only`) is the plan and the pack only, for the workflow, which gates and tests the uploaded pack in a later job. `pnpm run release:publish` (`changeset publish --from-pack-dir .pack`) publishes those same tarballs (no lifecycle script runs) and tags them on the current commit. `node scripts/verify-pack.ts .pack --plan-sha256 <hex>` checks a pack output: the plan's sha256, then each planned tarball (a regular `.tgz` file inside `.pack`, never a symlink, with the plan's integrity, package and version), and that `.pack` holds nothing else.
- **The release workflow** (`.github/workflows/release.yml`) runs on every push to GitHub's `main`, in four jobs (`release`, `test`, `install-test`, `publish`). The `release` job (`contents` and `pull-requests: write`, no `id-token`) runs `changesets/action/select-mode`. While changesets are pending, it opens or updates the Version Packages PR (`changeset-release/main`, titled `chore(release): version packages`) with `changesets/action/version`. Its version step is `pnpm run release:version`: `changeset version`, then `pnpm --filter docs run content`, so the PR's `apps/docs/src/generated/content.json` renders the new changelogs and `content:check` passes. Once that PR is merged, the registry lacks the new versions, and only if the repo variable `GRATOS_PUBLISH` is exactly `true`, it runs `pnpm run release:pack`, records the plan's sha256 right after the pack, and uploads `.pack` as an artifact before any test runs; the artifact's id and the sha256 are its outputs. The `test` matrix (`contents: read` only) runs the full gate (`pnpm check`) sharded across four parallel turbo legs (`checks`, `gratos`, `orders`, `docs`; verified against `turbo run check --dry=json` by `apps/docs/test/releaseWorkflow.test.ts`), and in parallel the `install-test` matrix (`contents: read` only; `min`, `newest`, `core`) downloads that artifact by id, checks it with `scripts/verify-pack.ts` against the recorded sha256, and runs `scripts/install-test.ts` on it. The `publish` job (`id-token` and `contents: write`, nothing else; only once both `test` and `install-test` passed) downloads the same artifact by id, checks it again, and runs `pnpm run release:publish` through `changesets/action/publish`, over npm trusted publishing with provenance; the action pushes the tags, and the next step creates the GitHub releases, each only once its tag on the remote names the published commit (the action's own release creation is off, because it would tag `main` as it is by then after a failed tag push). An `actions/upload-artifact` artifact (v4 and later; the workflow uses v7) is immutable, `actions/download-artifact` v8 downloads it by id only and checks its digest, and a deleted one cannot come back under its id, so neither `test` nor `install-test` can change what `publish` publishes: the bytes published are the bytes packed before the tests and tested. While `GRATOS_PUBLISH` is unset, nothing is gated, packed or published.
- **A partial release.** If npm accepts one package and not the other, the next plan holds only the one still missing. The install test then installs its tarball beside the other package at its exact version, from the registry, and the publish publishes the missing one only. Re-run the workflow (or the failed `publish` job) once the cause is fixed.
- **A missing GitHub release.** If npm accepted the packages and the tags were pushed, but creating a GitHub release failed, a rerun does not create it: the new plan sees the versions on npm and publishes nothing, and the action creates releases only for what it has just published. Recreate each missing release by hand from its existing tag, with that version's section of the package's `CHANGELOG.md` as its notes, once per package (`gh release view "<tag>"` says whether one exists). From a checkout of `main` at or after the release, for version `0.2.0`:

  ```sh
  version=0.2.0
  for package in gratos gratos-server; do
    tag="$package@$version"
    # The section under "## $version", up to the next version's heading.
    notes=$(awk -v v="$version" '/^## /{ if (found) exit; found = ($2 == v); next } found' "packages/$package/CHANGELOG.md")
    gh release create "$tag" --verify-tag --title "$tag" --notes "$notes"
  done
  ```

  When only one release is missing, loop over its package only. `--verify-tag` makes `gh` stop when the tag is not on GitHub, instead of creating one on the default branch's head.

- **CI on the Version Packages PR.** The workflow opens and updates that PR with `GITHUB_TOKEN`, so GitHub creates its `ci` runs in an approval-required state instead of starting them. After each update, open the PR and select **Approve workflows to run** in the merge box; those `pull_request` runs report the required `ci` check. A `workflow_dispatch` run would not: GitHub never counts a check from one toward a PR's required checks. If the button is missing, closing and reopening the PR yourself starts the runs too.

## Delivery

`origin` is Sources, the owner's private code host. Pull requests are opened, reviewed and merged there; the
`sources` skill (`.agents/skills/sources`) explains how. `upstream` is GitHub, the public copy: agents never push, open a
pull request or release there, and merge there only when the owner asks for that one pull request ("From Sources to
npm" above). This replaces the review and merge steps of the delivery workflow in `docs/plan.html`.

One pull request per milestone: prove the change, run `pnpm check`, open it with `sources pr create`, and handle the
council's review. Once nothing blocks it, `sources pr merge <number> --web` leaves the merge to the owner. When a change is
uncertain, stop and ask.

- **The checks.** `.sources/checks.json` says what has to pass before a merge. Sources reads it from `main`, and runs it in
  a macOS sandbox without the internet (`FORCE_NO_WATCHMAN` keeps the Relay compiler from Watchman, and `GRATOS_TEST_WITHOUT_PS` skips three tests: neither Watchman nor `ps` works there).
  The benchmarks, the install tests, the browser tests and the deployments run only on GitHub (`.github/workflows/`), once the
  owner publishes there. When a change could break one of them, run it yourself where you can, and say in the pull request
  which ones have not run.
- **What needs GitHub.** The release workflow, the Version Packages PR, Dependabot's PRs and the docs site's deployments
  are all on GitHub. When one of them needs something, tell the owner what to publish or merge. What is merged
  there comes back with `sources sync`. For a release, follow "From Sources to npm" above.

# Learning more about Effect

This repository uses the Effect Typescript library.

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

If you need to learn more about particular Effect apis and concepts that the
guide doesn't cover, search through the source code in `node_modules/effect/src`.
