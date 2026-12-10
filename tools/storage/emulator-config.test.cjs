const assert = require('node:assert/strict');
const { test } = require('node:test');
const { localEnv, emulatorEnv } = require('../../packages/file-storage/test/fixtures/emulator-config.cjs');

test('local configuration discards ambient cloud settings and credentials', () => {
  const clean = localEnv({
    AWS_PROFILE: 'real',
    AWS_SECRET_ACCESS_KEY: 'secret',
    S3_ENDPOINT: 'https://aws.example',
    STORAGE_EMULATOR_HOST: 'https://google.example',
    GOOGLE_APPLICATION_CREDENTIALS: '/real/key.json',
    PREFIX: 'real',
    PATH: '/bin',
  });
  assert.deepEqual(clean, { PATH: '/bin', ...emulatorEnv });
});
