# Releasing

All packages in `packages/*` are versioned independently with [Nx Release](https://nx.dev/features/manage-releases) and published to npm from the [Release workflow](.github/workflows/release.yml). Nothing is published from a laptop.

## How a release runs

1. Merge to `main` and wait for the **NestJS Tools CI** run on that commit to pass.
2. Run the **Release** workflow manually (Actions → Release → Run workflow):
   - `dry_run: true` (default) previews version bumps and changelogs.
   - `dry_run: false` bumps versions from conventional commits, writes changelogs, commits and tags (`<project>@<version>`), pushes to `main`, creates GitHub releases and publishes to npm.
   - `publish_only: true` re-publishes the versions already tagged on `main` (for example after a failed publish).
   - `specifier` (default `conventional-commits`) forces the same bump (`patch`, `minor` or `major`) on every package instead of deriving it from commits.

> [!NOTE]
> The history merged from `nestjs-ory-integration` is not an ancestor of the older `nestjs-tools` tags, so until every package has been released once after the merge, Nx sees its `feat:` commits (which touched root files) as changes to all packages. Run that first release with `specifier: patch` so no package gets an unwarranted minor bump.

## npm trusted publishing (OIDC)

The workflow authenticates to npm with [trusted publishing](https://docs.npmjs.com/trusted-publishers): GitHub issues an OIDC token to the `publish` job (`id-token: write`), and npm (>= 11.5.1, bundled with the Node version set in `.tool-versions`) exchanges it for a short-lived publish token. There is no `NPM_TOKEN` secret, and provenance attestations are generated automatically.

Every public package must declare this workflow as its trusted publisher (repository `getlarge/nestjs-tools`, workflow `release.yml`, environment `npm-publish`). Register them all at once, logged in to npm as an owner of the packages:

```sh
npm login
tools/scripts/npm-trust.sh --dry-run [packages...]   # check only, change nothing
tools/scripts/npm-trust.sh [packages...]             # configure what is missing
```

Without package names, every public package is processed. For each package the script reads the existing trusted publishers (`npm trust list`) and only creates one (`npm trust github`, npm >= 11.10) when none trusts `getlarge/nestjs-tools` / `release.yml`. npm may ask you to confirm in the browser (2FA) for each call. The same settings can be edited by hand on npmjs.com under **Settings → Trusted publishing**.

Once a package has published successfully through the workflow, set **Settings → Publishing access** to _Require two-factor authentication and disallow tokens_ so only the workflow can publish it.

npm only accepts a trusted publisher for a package that already exists: publish the first version of a new package by hand, then run the script.

## Private `base-client-wrapper`

`@getlarge/base-client-wrapper` is private and never published. The Hydra, Keto and Kratos client wrappers list it as a dev dependency and ship a copy of it: their `bundle-base-client-wrapper` target (run before `nx-release-publish`) copies its build into `dist/vendor/base-client-wrapper` and rewrites the imports to relative paths. Nx counts commits to the base package as changes to the wrappers, so they are released when it changes.
