# Releasing

All packages in `packages/*` are versioned independently with [Nx Release](https://nx.dev/features/manage-releases) and published to npm from the [Release workflow](.github/workflows/release.yml). Nothing is published from a laptop.

## How a release runs

1. Merge to `main` and wait for the **NestJS Tools CI** run on that commit to pass.
2. Run the **Release** workflow manually (Actions → Release → Run workflow):
   - `dry_run: true` (default) previews version bumps and changelogs.
   - `dry_run: false` bumps versions from conventional commits, writes changelogs, commits and tags (`<project>@<version>`), pushes to `main`, creates GitHub releases and publishes to npm.
   - `publish_only: true` re-publishes the versions already tagged on `main` (for example after a failed publish).

## npm trusted publishing (OIDC)

The workflow authenticates to npm with [trusted publishing](https://docs.npmjs.com/trusted-publishers): GitHub issues an OIDC token to the `publish` job (`id-token: write`), and npm (>= 11.5.1) exchanges it for a short-lived publish token. There is no `NPM_TOKEN` secret, and provenance attestations are generated automatically.

Every package must declare this workflow as its trusted publisher. On npmjs.com, for each package: **Settings → Trusted publishing → GitHub Actions**, then fill in:

| Field                | Value          |
| -------------------- | -------------- |
| Organization or user | `getlarge`     |
| Repository           | `nestjs-tools` |
| Workflow filename    | `release.yml`  |
| Environment name     | `npm-publish`  |

Packages:

- `@getlarge/nestjs-tools-amqp-transport`
- `@getlarge/nestjs-tools-async-local-storage`
- `@getlarge/nestjs-tools-cluster`
- `@getlarge/eslint-plugin-nestjs-tools`
- `@getlarge/nestjs-tools-fastify-upload`
- `@getlarge/nestjs-tools-file-storage`
- `@getlarge/nestjs-tools-lock`
- `@getlarge/typed-event-emitter`
- `@getlarge/base-client-wrapper`
- `@getlarge/hydra-client-wrapper`
- `@getlarge/keto-cli`
- `@getlarge/keto-client-wrapper`
- `@getlarge/keto-relations-parser`
- `@getlarge/kratos-cli`
- `@getlarge/kratos-client-wrapper`

The Ory packages (the last seven) were previously published from `getlarge/nestjs-ory-integration`; their trusted publisher must point to **this** repository.

Once a package has published successfully through the workflow, set **Settings → Publishing access** to _Require two-factor authentication and disallow tokens_ so only the workflow can publish it.

### Adding a new package

npm only lets you configure a trusted publisher on a package that already exists. For a package that has never been published (this is the case for `@getlarge/base-client-wrapper`, which used to be bundled into the Ory client wrappers), publish its current version once by hand, then configure trusted publishing as above:

```sh
npx nx build base-client-wrapper
cd packages/base-client-wrapper
npm publish --access public
```
