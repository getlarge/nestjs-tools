import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

// Always execute the emulator contract, even if a shell has live credentials.
// The dedicated live workflow invokes the same contract directly, outside Jest.
describe('storage provider emulator contract', () => {
  it('passes the shared S3 and GCS contract', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [resolve(__dirname, '../../../tools/storage/run-emulators.cjs')],
      { timeout: 180_000, maxBuffer: 1024 * 1024 },
    );
    expect(stdout).toContain('# fail 0');
    expect(stdout).toMatch(/# pass 22\b/);
  }, 185_000);
});
