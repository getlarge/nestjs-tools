# Storage integration tests

From the repository root, with Node 22 or 24, npm and Docker Compose v2:

```sh
npm ci
docker compose -f packages/file-storage/compose.yaml up -d --wait --wait-timeout 120
npm run test:storage:emulators
# Also runs the contract through Jest alongside the unit/HTTP failure fixtures:
NX_NO_CLOUD=true npx nx test nestjs-tools-file-storage --skip-nx-cache
# Clean up containers, anonymous data volumes, and the local network:
docker compose -f packages/file-storage/compose.yaml down -v
```

Compose binds only loopback ports **18333** (S3) and **19000** (GCS). The
SeaweedFS 4.53 and Google Storage Testbench v0.59.0 images are pinned by digest;
update their tags and digests together and rerun the contract on Node 22 and 24.
Testbench's image is amd64 only; Docker Desktop on ARM runs it under emulation.

The runner waits for API readiness, creates fixed disposable test buckets, then
checks bucket readiness. Provisioning is idempotent and fails after a bounded
wait. To troubleshoot startup:

```sh
docker compose -f packages/file-storage/compose.yaml ps
docker compose -f packages/file-storage/compose.yaml logs --no-color
```

No `.env.test`, cloud account, AWS profile or application-default credentials
are needed. The emulator runner replaces ambient cloud variables with fixed
loopback endpoints, fake S3 credentials, a fake project and test bucket names.
S3 uses path-style requests. GCS uses an explicit credential-free
`PassThroughClient`; SDK v9's custom-endpoint flag alone does not prevent ADC
lookup. Every run uses a random prefix and only removes its own objects.

`test/fixtures/provider-contract.ts` is the single behavioural contract for S3
and GCS. Adapters only configure providers and normalize metadata size. The
contract covers buffered and multi-chunk streaming upload/download, existence,
move, metadata, listing and deletion. It runs under native `node:test` because
Google SDK v9's ESM HTTP transport cannot run faithfully inside Jest's CommonJS
VM. Jest launches the native contract; the local HTTP fixtures still cover
failure and cancellation paths separately.

Provider differences stay explicit:

- GCS `readDir` returns recursive relative file names, without synthesizing
  folder entries; it does not yet match S3/FS immediate-child listing.
- SeaweedFS's ListObjects v1 can retain empty folder `CommonPrefixes` after
  object deletion. The delete contract verifies every uploaded object is gone,
  the deleted leaf is empty, and a sibling survives, rather than equating a
  physical folder prefix with a stored object.

## Fork PR CI

`setup-and-test (22.x)` and `setup-and-test (24.x)` retain their existing names.
Every PR (including drafts, docs-only changes and changes outside file-storage)
runs the emulator contract directly, outside Nx affected selection and cache.
The normal merge ref is checked out without persistent credentials. The PR job
has read-only contents, pull-request and Actions access; it has no protected
environment, secrets, cloud authentication or OIDC. Nx Cloud is disabled there.

The metadata-only `Storage live smoke gate` uses `pull_request_target` without
checkout or execution of PR code. Storage source/tests, storage tooling and
storage/CI workflow changes require `storage-live-smoke`. For root manifests and
lockfiles it compares the declared SDK dependencies and resolved transitive SDK
closure without installing code. Unrelated dependency and source changes pass
immediately; truncated/unreadable diffs fail closed. New head SHAs get pending
statuses until the protected live run passes.

## Maintainer-approved real-cloud smoke

Review the exact PR head, including install scripts, test code and workflows,
before approving it: this job intentionally executes that SHA with dedicated
cloud-bucket credentials. Emulator tests do not prove cloud IAM or every service
behaviour. Never use production buckets or broad cloud roles.

1. Dispatch **Storage live smoke** from **main**, with an open PR number targeting
   main and its full lowercase 40-character head SHA. For example:

   ```sh
   gh workflow run storage-live-smoke.yml --ref main -f pr_number=125 -f head_sha=<exact-head-sha>
   ```

2. Approve the **premerge-storage** environment after checking the exact SHA.
   Validation runs before approval and again afterward. The job checks out that
   SHA without persistent Git credentials, obtains dedicated AWS/GCP identities
   through OIDC and executes the same provider contract. It never creates cloud
   buckets. Keys live below `pr-<number>/<sha>/<run-id>-<attempt>/<uuid>/` and cleanup
   stays inside that prefix. Configure a lifecycle expiry as a backstop for
   interrupted jobs.
3. The trusted **Report storage live smoke** workflow reads GitHub run metadata
   and job conclusions, without checkout or artifacts. It reports only to the
   exact tested SHA while the PR remains open at that SHA. Failed/cancelled runs
   fail the gate; older dispatches cannot overwrite a newer dispatch's result.
   New commits need a fresh dispatch and approval.

### Repository rollout (administrator)

These workflows must be on main before the metadata gate/reporter can run.
Contributors should update their branches with main afterward: reruns retain the
original SHA/ref and do not pick up the new workflow.

Before enabling the live workflow, create `premerge-storage` with required
maintainer reviewers, prevent self-review and administrator bypass, and allow
deployment only from the protected `main` branch. Set environment variables:

| Variable                              | Dedicated resource                             |
| ------------------------------------- | ---------------------------------------------- |
| `STORAGE_SMOKE_AWS_ROLE_ARN`          | OIDC role limited to the S3 test bucket        |
| `STORAGE_SMOKE_S3_REGION`             | S3 test bucket region                          |
| `STORAGE_SMOKE_S3_BUCKET`             | Existing S3 test bucket                        |
| `STORAGE_SMOKE_GC_PROJECT_ID`         | GCP test project                               |
| `STORAGE_SMOKE_GC_BUCKET`             | Existing GCS test bucket                       |
| `STORAGE_SMOKE_GCP_IDENTITY_PROVIDER` | Workload identity provider                     |
| `STORAGE_SMOKE_GCP_SERVICE_ACCOUNT`   | Service account limited to the GCS test bucket |

Scope AWS trust to the repository's `environment:premerge-storage` OIDC subject;
apply the equivalent repository/environment restrictions to GCP. Grant only the
bucket list/object CRUD operations used by this contract, without bucket
creation, administration or access to other buckets. Do not copy the existing
CI-wide cloud role into this environment without narrowing it.

In **Settings → Actions → General → Workflow permissions**, select **Read
repository contents and packages permissions** and disable **Allow GitHub Actions
to create and approve pull requests**. Explicitly privileged metadata/reporting
workflows request only status-writing in addition to their read access.

Update the existing main ruleset, preserving its other rules and bypass actors,
to require all three checks:

- `setup-and-test (22.x)`
- `setup-and-test (24.x)`
- `storage-live-smoke`

Require the expected GitHub Actions app as the status source. Add the smoke
requirement only after these workflows are available on main, so existing PRs
are not left waiting for a status no workflow can produce. Validate the rollout
with one unrelated PR, one storage PR from a fork and an exact-SHA live dispatch;
then push a new commit and confirm the smoke gate returns to pending.
