/* eslint-disable max-lines-per-function */
import { once } from 'node:events';
import { createServer, Server } from 'node:http';

function extractKey(match: RegExpMatchArray): string {
  return match[1];
}

import type { AddressInfo } from 'node:net';

import { FileStorageS3 } from '../src';

describe('S3 deleteMany over HTTP', () => {
  let server: Server;
  let storage: FileStorageS3;
  let batches: string[][];
  let partialFailure: boolean;
  let stall: boolean;
  let notifyStarted: () => void;
  let started: Promise<void>;

  function deleteResult(key: string, index: number): string {
    return partialFailure && index === 1
      ? `<Error><Key>${key}</Key><Code>AccessDenied</Code><Message>Denied</Message></Error>`
      : `<Deleted><Key>${key}</Key></Deleted>`;
  }

  beforeEach(async () => {
    batches = [];
    partialFailure = false;
    stall = false;
    started = new Promise((resolve) => {
      notifyStarted = resolve;
    });
    server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      expect(request.method).toBe('POST');
      expect(request.url).toBe('/test/?delete=');
      expect(body).toContain('<Quiet>false</Quiet>');
      const keys = [...body.matchAll(/<Key>(.*?)<\/Key>/g)].map(extractKey);
      batches.push(keys);
      notifyStarted();
      if (stall) return;
      const results = keys.map(deleteResult);
      response.writeHead(200, {
        'Content-Type': 'application/xml',
        'x-amz-request-id': 'test-request-id',
        'x-amz-id-2': 'test-extended-id',
      });
      response.end(`<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${results.join('')}</DeleteResult>`);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    storage = new FileStorageS3({
      bucket: 'test',
      region: 'us-east-1',
      maxPayloadSize: 1,
      endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      forcePathStyle: true,
      credentials: { accessKeyId: 'fake', secretAccessKey: 'fake' },
      clientOptions: { maxAttempts: 1 },
    });
  });

  afterEach(async () => {
    storage.config.s3.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('deletes 2,500 paths in three requests with no listing', async () => {
    const filePaths = Array.from({ length: 2500 }, (_, index) => String(index));
    expect(await storage.deleteMany({ filePaths })).toEqual({ deleted: filePaths, failed: [] });
    expect(batches.map((keys) => keys.length)).toEqual([1000, 1000, 500]);
    expect(batches[0][0]).toBe('public/0');
  });

  it('retains per-object errors returned with HTTP 200', async () => {
    partialFailure = true;
    const result = await storage.deleteMany({ filePaths: ['a', 'b', 'c'] });
    expect(result.deleted).toEqual(['a', 'c']);
    expect(result.failed).toEqual([
      {
        filePath: 'b',
        scope: 'file',
        error: {
          Key: 'public/b',
          Code: 'AccessDenied',
          Message: 'Denied',
          $metadata: expect.objectContaining({ requestId: 'test-request-id', extendedRequestId: 'test-extended-id' }),
        },
      },
    ]);
  });

  it('aborts a stalled batch and never sends the next batch', async () => {
    stall = true;
    const controller = new AbortController();
    const work = storage.deleteMany({
      filePaths: Array.from({ length: 1001 }, (_, index) => String(index)),
      signal: controller.signal,
    });
    const rejected = expect(work).rejects.toMatchObject({ name: 'AbortError' });
    await started;
    controller.abort();
    await rejected;
    expect(batches).toHaveLength(1);
  });
});
