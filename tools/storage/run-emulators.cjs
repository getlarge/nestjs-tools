const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { localEnv } = require('../../packages/file-storage/test/fixtures/emulator-config.cjs');

const env = localEnv();
const setup = spawnSync(process.execPath, [resolve(__dirname, 'setup-emulators.cjs')], { env, stdio: 'inherit' });
if (setup.status !== 0) process.exit(setup.status ?? 1);
const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=tap',
    resolve(__dirname, '../../packages/file-storage/test/fixtures/provider-contract.cjs'),
  ],
  { env, stdio: 'inherit' },
);
process.exit(result.status ?? 1);
