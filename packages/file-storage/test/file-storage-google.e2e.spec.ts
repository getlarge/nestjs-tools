import { Storage } from '@google-cloud/storage';
import { once } from 'node:events';
import { createServer, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { FileStorageGoogle } from '../src/lib/file-storage-google.class';

// Real Google SDK, local HTTP endpoint, no cloud credentials.
// eslint-disable-next-line max-lines-per-function
describe('Google stream cancellation over HTTP', () => {
  let server: Server;
  let storage: FileStorageGoogle;
  let received: Promise<void>;
  let closed: Promise<unknown>;

  beforeEach(async () => {
    let onRequest: () => void;
    received = new Promise((resolve) => {
      onRequest = resolve;
    });
    server = createServer((request, response) => {
      closed = once(response, 'close');
      request.resume();
      if (request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        response.write('partial');
        onRequest();
      } else {
        request.on('end', onRequest);
      }
      // Intentionally do not finish either response.
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const client = new Storage({
      projectId: 'test',
      apiEndpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      useAuthWithCustomEndpoint: false,
      retryOptions: { autoRetry: false },
    });
    storage = new FileStorageGoogle({ bucketName: 'test', maxPayloadSize: 1 }, () => ({
      bucket: 'test',
      storage: client,
    }));
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('rejects a stalled upload on cancellation', async () => {
    const controller = new AbortController();
    const stream = await storage.uploadStream({
      filePath: 'stalled',
      signal: controller.signal,
      options: { resumable: false, validation: false },
    });
    const result = pipeline(Readable.from(['hello']), stream);
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await received;
    controller.abort();
    await rejected;
    await expect(stream.completion).rejects.toMatchObject({ name: 'AbortError' });
    // This SDK does not guarantee transport cancellation. Close the test
    // connection explicitly after verifying the public operation settles.
    server.closeAllConnections();
    await closed;
  });

  it('rejects a stalled buffered download even before SDK response setup finishes', async () => {
    const controller = new AbortController();
    const result = storage.downloadFile({
      filePath: 'stalled',
      signal: controller.signal,
      options: { validation: false },
    });
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await received;
    controller.abort();
    await rejected;
    // This SDK does not guarantee transport cancellation. Close the test
    // connection explicitly after verifying the public operation settles.
    server.closeAllConnections();
    await closed;
  });
});
