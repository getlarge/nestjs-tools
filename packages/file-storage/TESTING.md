# Storage integration tests

From the repository root, with Node 22 or 24, npm and Docker Compose v2:

```sh
npm ci
docker compose -f packages/file-storage/compose.yaml up -d --wait --wait-timeout 120
npm run test:storage:emulators
# Also runs the contract through Jest alongside the unit/HTTP failure fixtures:
npx nx test nestjs-tools-file-storage --skip-nx-cache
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

`test/fixtures/provider-contract.ts` is the shared emulator contract for S3 and
GCS. Adapters only configure providers and normalize metadata size. The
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

## CI

The existing Node 22.x/24.x job starts this same Compose stack and runs
`npm run test:storage:emulators` directly before `nx affected`. That contract
always executes, even when file-storage is unaffected or cached. The remaining
checks keep the repository's existing Nx Cloud token and protected-main
configuration. Forks receive no repository secrets; the storage suite needs
only the local emulators.

Pushes to `main` additionally run the authenticated cloud suites after the
local checks succeed. This single-version job uses the project Node version,
the existing `protected` environment, AWS profile role and Google WIF setup,
and existing test-bucket variables. It enables `RUN_CLOUD_STORAGE_TESTS=true`
and runs only the cloud suites without cache reuse. Authentication coverage is
post-merge; PR jobs use emulators and do not authenticate to AWS or GCP. The
suites create no buckets and clean up only their generated UUID prefixes.

Maintainers can also run the cloud suites on demand for an open PR from this
repository, using **Actions → NestJS Tools CI → Run workflow** on `main` and
entering the PR number, or:

```sh
gh workflow run node.yml --repo getlarge/nestjs-tools --ref main -f pull_request=231
```

The manual run executes only the existing cloud job. It resolves the PR's
current head to an exact commit SHA, records that SHA in the job summary, and
checks out that commit while keeping the workflow and `protected` environment
on `main`. Dispatch only PR code you trust with the test-bucket credentials;
fork and closed PRs are rejected. This run does not replace the required PR
checks. Manual runs have their own concurrency group and do not cancel main CI.
The dispatch change must first land on `main` before this command is available.

## Optional authenticated cloud tests

The original S3 and Google cloud suites are skipped unless
`RUN_CLOUD_STORAGE_TESTS` is exactly `true`. To run only those suites without
starting emulators, configure dedicated existing test buckets and run:

```sh
RUN_CLOUD_STORAGE_TESTS=true \
  S3_BUCKET=<dedicated-s3-test-bucket> S3_REGION=<aws-region> \
  GC_BUCKET=<dedicated-gcs-test-bucket> GC_PROJECT_ID=<gcp-project> \
  npx nx test nestjs-tools-file-storage --skip-nx-cache --runInBand --collectCoverage=false \
  --testPathPatterns='file-storage-(s3|google)\.spec\.ts$'
```

`--collectCoverage=false` avoids applying whole-package coverage thresholds to
these selected integration suites. `--skip-nx-cache` forces a fresh authenticated
run. The flag is also included in the storage test hash so an ordinary cached run with skipped cloud cases cannot
be reused when the flag changes.

S3 uses the normal AWS credential chain (including profiles); Google uses ADC.
Each selected suite requires only its own bucket configuration and rejects
emulator endpoint overrides. No buckets are created. Every suite generates a
unique object prefix and confines cleanup to that prefix. The opt-in suites
exercise authenticated cloud behavior; the default contract remains local and
never uses ambient cloud credentials. PR CI keeps the default behavior.

Both cloud suites exercise `deleteMany` with 101 uploaded objects (crossing the
Google batch limit), special-character names, duplicate and missing paths. They
verify every target is absent and an unrelated sibling's content is preserved.
