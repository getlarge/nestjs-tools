import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const runNode = promisify(execFile);
const fixture = resolve(__dirname, 'fixtures/google-http.cjs');

// Native Node loads Gaxios's ESM transport without Jest VM or fetch mocks.
describe('Google SDK v9 over HTTP', () => {
  it.each([
    ['upload', 'POST'],
    ['download', 'GET'],
  ])('cancels a stalled %s through the public operation', async (scenario, method) => {
    const { stdout } = await runNode(process.execPath, [fixture, scenario], { timeout: 5000 });
    expect(JSON.parse(stdout)).toEqual({ errorName: 'AbortError', method, customHeader: 'forwarded' });
  });

  it('forwards client options and gives explicit setup fields precedence', async () => {
    const { stdout } = await runNode(process.execPath, [fixture, 'success'], { timeout: 5000 });
    expect(JSON.parse(stdout)).toEqual({
      metadata: 'hello.txt',
      customHeader: 'forwarded',
      projectId: 'explicit-project',
    });
  });

  it('uploads buffered content through the v9 transport', async () => {
    const { stdout } = await runNode(process.execPath, [fixture, 'upload-success'], { timeout: 5000 });
    expect(JSON.parse(stdout)).toEqual({ uploaded: true, method: 'POST', customHeader: 'forwarded' });
  });

  it('propagates native Gaxios errors from failed requests', async () => {
    const { stdout } = await runNode(process.execPath, [fixture, 'failure'], { timeout: 5000 });
    expect(JSON.parse(stdout)).toEqual({ errorType: 'GaxiosError', status: 403 });
  });
});
