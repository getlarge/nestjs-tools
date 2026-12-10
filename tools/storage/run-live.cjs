const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

// Live mode must be deliberate. Never create buckets or use emulator defaults.
for (const key of ['S3_BUCKET', 'S3_REGION', 'GC_BUCKET', 'GC_PROJECT_ID', 'STORAGE_LIVE_PREFIX']) {
  assert.ok(process.env[key], `Missing ${key}`);
}
assert.match(process.env.STORAGE_LIVE_PREFIX, /^pr-\d+\/[a-f0-9]{40}\/[\w-]+$/);
for (const key of ['S3_ENDPOINT', 'STORAGE_EMULATOR_HOST', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3']) {
  assert.ok(!process.env[key], `Remove ${key} before running live smoke`);
}
const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=tap',
    resolve(__dirname, '../../packages/file-storage/test/fixtures/provider-contract.cjs'),
  ],
  { env: { ...process.env, STORAGE_TEST_MODE: 'live' }, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
