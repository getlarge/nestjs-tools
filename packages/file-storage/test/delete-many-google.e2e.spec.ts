import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const runNode = promisify(execFile);
const fixture = resolve(__dirname, 'fixtures/google-delete-many.cjs');

describe('Google deleteMany over HTTP', () => {
  it.each([
    ['chunk', { batches: [100, 100, 1], deleted: 201, failed: 0 }],
    ['empty', { batches: [], deleted: 0, failed: 0 }],
    ['mixed', { batches: [4], deleted: 2, failed: 2 }],
    ['request-failure', { batches: [4], deleted: 0, failed: 4 }],
    ['cancel', { cancelled: true, batches: 1 }],
  ])('handles %s through the configured, authenticated SDK transport', async (scenario, expected) => {
    const { stdout } = await runNode(process.execPath, [fixture, scenario as string], { timeout: 8000 });
    expect(JSON.parse(stdout)).toEqual(expected);
  });
});
