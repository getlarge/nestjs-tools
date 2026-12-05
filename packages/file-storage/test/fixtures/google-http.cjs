// Run the real SDK in Node: Jest's CommonJS VM cannot faithfully load Gaxios's
// ESM node-fetch transport. No SDK or HTTP transport is mocked here.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { resolve } = require('node:path');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const root = resolve(__dirname, '../../../..');
const repoRequire = createRequire(resolve(root, 'package.json'));
repoRequire('ts-node').register({
  project: resolve(root, 'tsconfig.base.json'),
  transpileOnly: true,
  compilerOptions: { rootDir: root, ignoreDeprecations: '6.0' },
});
const { FileStorageGoogle } = repoRequire('./packages/file-storage/src/lib/file-storage-google.class.ts');
const sdkRequire = createRequire(repoRequire.resolve('@google-cloud/storage'));
const { PassThroughClient } = sdkRequire('google-auth-library');

async function run(scenario) {
  let requestStarted;
  const received = new Promise((resolve) => {
    requestStarted = resolve;
  });
  let closed;
  let method;
  let customHeader;
  const server = createServer((request, response) => {
    closed = once(response, 'close');
    method = request.method;
    customHeader = request.headers['x-test-client'];
    request.resume();
    if (scenario === 'failure') {
      response.writeHead(403, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'Access denied' } }));
      requestStarted();
    } else if (scenario === 'upload-success') {
      request.on('end', () => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ name: 'hello.txt', size: '5' }));
        requestStarted();
      });
    } else if (scenario === 'success') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ name: 'hello.txt', size: '5' }));
      requestStarted();
    } else if (request.method === 'GET') {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      response.write('partial');
      requestStarted();
    } else {
      request.on('end', requestStarted);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const controller = new AbortController();
  const storage = new FileStorageGoogle({
    bucketName: 'test',
    maxPayloadSize: 1,
    projectId: 'explicit-project',
    clientOptions: {
      projectId: 'client-project',
      authClient: new PassThroughClient(),
      apiEndpoint: `http://127.0.0.1:${server.address().port}`,
      useAuthWithCustomEndpoint: false,
      retryOptions: { autoRetry: false },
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
  const watchdog = setTimeout(() => {
    controller.abort();
    server.closeAllConnections();
  }, 3000);
  try {
    if (scenario === 'upload-success') {
      await storage.uploadFile({
        filePath: 'hello.txt',
        content: 'hello',
        options: { resumable: false, validation: false },
      });
      assert.equal(method, 'POST');
      assert.equal(customHeader, 'forwarded');
      return { uploaded: true, method, customHeader };
    }
    if (scenario === 'failure') {
      const error = await storage.getFileMeta({ filePath: 'denied' }).then(
        () => undefined,
        (error) => error,
      );
      assert.ok(error instanceof repoRequire('@google-cloud/storage').GaxiosError);
      assert.equal(error?.status, 403);
      return { errorType: error.constructor.name, status: error.status };
    }
    if (scenario === 'success') {
      const metadata = await storage.getFileMeta({ filePath: 'hello.txt' });
      assert.equal(metadata.name, 'hello.txt');
      assert.equal(customHeader, 'forwarded');
      assert.equal(storage.config.storage.projectId, 'explicit-project');
      return { metadata: metadata.name, customHeader, projectId: storage.config.storage.projectId };
    }
    let completion;
    const result =
      scenario === 'upload'
        ? storage
            .uploadStream({
              filePath: 'stalled',
              signal: controller.signal,
              options: { resumable: false, validation: false },
            })
            .then((stream) => {
              completion = stream.completion;
              return pipeline(Readable.from(['hello']), stream);
            })
        : storage.downloadFile({ filePath: 'stalled', signal: controller.signal, options: { validation: false } });
    const errorResult = result.then(
      () => undefined,
      (error) => error,
    );
    await received;
    controller.abort();
    const error = await errorResult;
    assert.equal(error?.name, 'AbortError');
    if (completion) await assert.rejects(completion, { name: 'AbortError' });
    // Stream destruction still does not guarantee transport closure in v9.
    server.closeAllConnections();
    await closed;
    return { errorName: error.name, method, customHeader };
  } finally {
    clearTimeout(watchdog);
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
