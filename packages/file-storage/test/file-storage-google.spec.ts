import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const runNode = promisify(execFile);

// Run every live-cloud case under node:test, where Gaxios can import its ESM
// transport. The child inherits CI's workload-identity credentials and prefix.
describe('file-storage-GC live contract', () => {
  it('passes the live Google Cloud Storage cases', async () => {
    const { stdout } = await runNode(
      process.execPath,
      ['--test', '--test-reporter=tap', resolve(__dirname, 'fixtures/google-cloud.cjs')],
      {
        timeout: 120_000,
        maxBuffer: 1024 * 1024,
      },
    );
    expect(stdout).toContain('# fail 0');
    expect(stdout).toMatch(/# pass 13\b/);
  }, 125_000);
});
