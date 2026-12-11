// Exercise multipart batching through the real v9 SDK and its native ESM HTTP transport.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { resolve } = require('node:path');
const root = resolve(__dirname, '../../../..');
const repoRequire = createRequire(resolve(root, 'package.json'));
require('./register.cjs');
const { FileStorageGoogle } = repoRequire('./packages/file-storage/src/lib/file-storage-google.class.ts');
const sdkRequire = createRequire(repoRequire.resolve('@google-cloud/storage'));
const { OAuth2Client } = sdkRequire('google-auth-library');

async function run(scenario) {
  const batches = [];
  const count = scenario === 'chunk' ? 201 : scenario === 'empty' ? 0 : scenario === 'cancel' ? 101 : 4;
  const filePaths = Array.from({ length: count }, (_, index) => `${index} space?#%/ü`);
  let notifyStarted;
  const started = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/batch/storage/v1');
    assert.equal(request.headers.authorization, 'Bearer fake-token');
    assert.equal(request.headers['x-test-client'], 'forwarded');
    assert.match(request.headers['content-type'], /^multipart\/mixed; boundary=/);
    const boundary = request.headers['content-type'].match(/boundary="([^"]+)"/)[1];
    const parts = body.split(`--${boundary}`);
    assert.equal(parts.shift(), '');
    assert.equal(parts.pop(), '--\r\n');
    const deletes = parts.map((part) => {
      assert.ok(part.startsWith('\r\n') && part.endsWith('\r\n'));
      // Remove the MIME delimiter's CRLF before parsing the complete inner HTTP request.
      const payload = part.slice(2, -2);
      const http = payload.slice(payload.indexOf('\r\n\r\n') + 4);
      const match = /^DELETE (\S+) HTTP\/1.1\r\n\r\n$/.exec(http);
      assert.ok(match, 'Each MIME part must contain a complete HTTP request');
      return match[1];
    });
    assert.ok(deletes.length > 0 && deletes.length <= 100);
    assert.ok(Buffer.byteLength(body) < 10_000_000);
    const offset = batches.flat().length;
    assert.deepEqual(
      deletes,
      filePaths
        .slice(offset, offset + 100)
        .map(
          (path) =>
            `/storage/v1/b/test/o/${encodeURIComponent(`prefix/${path}`)}?userProject=billing&ifGenerationMatch=7`,
        ),
    );
    batches.push(deletes);
    notifyStarted();
    if (scenario === 'cancel') return;
    if (scenario === 'request-failure') {
      response.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":{"message":"Unavailable"}}');
      return;
    }
    const responseParts = deletes.map((path, index) => {
      const status = scenario === 'mixed' ? [204, 404, 403, 412][index] : 204;
      const error = status >= 400 ? JSON.stringify({ error: { code: status, message: 'Test failure' } }) : '';
      return `--response_boundary\r\nContent-Type: application/http\r\nContent-ID: <response-delete-${index}>\r\n\r\nHTTP/1.1 ${status} Status\r\nContent-Type: application/json\r\n\r\n${error}\r\n`;
    });
    // IDs, rather than response ordering, must determine which input failed.
    response.writeHead(200, { 'Content-Type': 'multipart/mixed; boundary="response_boundary"' });
    response.end(`${responseParts.reverse().join('')}--response_boundary--\r\n`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const authClient = new OAuth2Client();
  authClient.setCredentials({ access_token: 'fake-token', expiry_date: Date.now() + 3600000 });
  const storage = new FileStorageGoogle({
    bucketName: 'test',
    projectId: 'test-project',
    maxPayloadSize: 1,
    clientOptions: {
      apiEndpoint: `http://127.0.0.1:${server.address().port}`,
      authClient,
      useAuthWithCustomEndpoint: true,
      interceptors_: [
        {
          resolved: (options) => {
            options.headers.set('x-test-client', 'forwarded');
            return options;
          },
        },
      ],
    },
  });
  storage.transformFilePath = (path) => `prefix/${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
    server.closeAllConnections();
  }, 5000);
  try {
    const work = storage.deleteMany({
      filePaths,
      signal: controller.signal,
      options: { userProject: 'billing', ifGenerationMatch: 7 },
    });
    if (scenario === 'cancel') {
      const errorResult = work.catch((error) => error);
      await started;
      controller.abort();
      assert.equal((await errorResult).name, 'AbortError');
      assert.equal(batches.length, 1);
      return { cancelled: true, batches: batches.length };
    }
    const result = await work;
    if (scenario === 'mixed') {
      assert.deepEqual(result.deleted, filePaths.slice(0, 2));
      assert.deepEqual(
        result.failed.map(({ filePath, scope, error }) => [filePath, scope, error.code]),
        [
          [filePaths[2], 'file', 403],
          [filePaths[3], 'file', 412],
        ],
      );
    } else if (scenario === 'request-failure') {
      assert.equal(batches.length, 1); // No whole-batch retry, even with SDK retries enabled by default.
      assert.equal(result.deleted.length, 0);
      assert.equal(result.failed.length, 4);
      assert.ok(result.failed.every(({ scope }) => scope === 'batch'));
    } else {
      assert.deepEqual(result, { deleted: filePaths, failed: [] });
    }
    return {
      batches: batches.map((batch) => batch.length),
      deleted: result.deleted.length,
      failed: result.failed.length,
    };
  } finally {
    clearTimeout(timeout);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
run(process.argv[2]).then(
  (result) => process.stdout.write(JSON.stringify(result)),
  (error) => {
    console.error(error.stack ?? error.message);
    process.exitCode = 1;
  },
);
