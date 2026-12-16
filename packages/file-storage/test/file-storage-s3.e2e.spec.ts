import { Test, TestingModule } from '@nestjs/testing';
import { once } from 'node:events';
import { createServer, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { FileStorageModule, FileStorageService, StorageType } from '../src';
import { FileStorageS3 } from '../src/lib/file-storage-s3.class';

// The real AWS SDK talks to a local endpoint, including stalled multipart requests.
// eslint-disable-next-line max-lines-per-function
describe('S3 uploadStream failure paths over HTTP (#222)', () => {
  let server: Server;
  let module: TestingModule;
  let storage: FileStorageService<StorageType.S3>;
  let strategy: FileStorageS3;
  let rejectUploads: boolean;
  let stallParts: boolean;
  let stallSmall: boolean;
  let failOnePart: boolean;
  let failedPart: ServerResponse | undefined;
  let partStarted: Promise<void>;
  let onPartStarted: () => void;
  let closedParts: Promise<unknown>[];
  let requests: string[];
  let contentType: string | undefined;
  let cleanup: Promise<void>;
  let onCleanup: () => void;

  async function waitForCleanup() {
    await cleanup;
    expect(requests.some((request) => request.startsWith('DELETE ') && request.includes('uploadId='))).toBe(true);
  }

  // eslint-disable-next-line max-lines-per-function
  beforeEach(async () => {
    rejectUploads = false;
    stallParts = false;
    stallSmall = false;
    failOnePart = false;
    failedPart = undefined;
    closedParts = [];
    partStarted = new Promise((resolve) => {
      onPartStarted = resolve;
    });
    requests = [];
    cleanup = new Promise((resolve) => {
      onCleanup = resolve;
    });
    server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      requests.push(`${request.method} ${url.pathname}${url.search}`);
      contentType = request.headers['content-type'];
      request.resume();
      // eslint-disable-next-line max-nested-callbacks
      request.on('end', () => {
        response.setHeader('Content-Type', 'application/xml');
        if (request.method === 'POST' && url.searchParams.has('uploads')) {
          response.end(
            '<InitiateMultipartUploadResult><UploadId>test-upload</UploadId></InitiateMultipartUploadResult>',
          );
        } else if (request.method === 'POST' && url.searchParams.has('uploadId')) {
          response.end('<CompleteMultipartUploadResult><ETag>"test-etag"</ETag></CompleteMultipartUploadResult>');
        } else if (request.method === 'PUT' && ((url.searchParams.has('partNumber') && stallParts) || stallSmall)) {
          closedParts.push(once(response, 'close'));
          if (failOnePart && !failedPart) {
            failedPart = response;
          } else {
            if (failOnePart && failedPart && !failedPart.writableEnded) {
              failedPart.writeHead(403).end('<Error><Code>AccessDenied</Code><Message>Upload denied</Message></Error>');
            }
            onPartStarted();
          }
        } else if (request.method === 'DELETE') {
          response.writeHead(204).end();
          onCleanup();
        } else if (rejectUploads) {
          response.writeHead(403).end('<Error><Code>AccessDenied</Code><Message>Upload denied</Message></Error>');
        } else {
          response.setHeader('ETag', '"test-etag"');
          response.end();
        }
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    module = await Test.createTestingModule({
      imports: [
        FileStorageModule.forRoot(StorageType.S3, {
          [StorageType.S3]: {
            setup: {
              bucket: 'test-bucket',
              region: 'us-east-1',
              endpoint,
              forcePathStyle: true,
              maxPayloadSize: 128,
              credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
            },
            factory: (setup) => {
              strategy = new FileStorageS3(setup);
              return strategy.config;
            },
          },
        }),
      ],
    }).compile();
    storage = module.get(FileStorageService);
  });

  afterEach(async () => {
    strategy?.config.s3.destroy();
    await module?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('uploads a small stream and forwards per-upload S3 options', async () => {
    const stream = await storage.uploadStream({ filePath: 'small.txt', options: { ContentType: 'text/plain' } });
    const done = new Promise<Error | undefined>((resolve) => stream.once('done', resolve));
    await pipeline(Readable.from([Buffer.alloc(1024)]), stream, { signal: AbortSignal.timeout(3000) });
    expect(await done).toBeUndefined();
    expect(requests).toEqual(['PUT /test-bucket/public/small.txt?x-id=PutObject']);
    expect(contentType).toBe('text/plain');
  });

  it('rejects a small-stream pipeline with the original S3 failure', async () => {
    rejectUploads = true;
    const stream = await storage.uploadStream({ filePath: 'denied.txt' });
    const errors: Error[] = [];
    stream.on('error', (error) => errors.push(error));
    const done = new Promise<Error | undefined>((resolve) => stream.once('done', resolve));
    await expect(
      pipeline(Readable.from([Buffer.alloc(1024)]), stream, {
        signal: AbortSignal.timeout(3000),
      }),
    ).rejects.toMatchObject({ name: 'AccessDenied', message: 'Upload denied' });
    expect(await done).toMatchObject({ name: 'AccessDenied', message: 'Upload denied' });
    expect(errors).toEqual([expect.objectContaining({ name: 'AccessDenied' })]);
    await expect(stream.completion).rejects.toMatchObject({ name: 'AccessDenied' });
  });

  it('settles a large-stream pipeline when an UploadPart request fails', async () => {
    rejectUploads = true;
    const stream = await storage.uploadStream({ filePath: 'multipart.bin' });
    const done = new Promise<Error | undefined>((resolve) => stream.once('done', resolve));
    const source = Readable.from(
      (function* () {
        for (let i = 0; i < 1024; i++) yield Buffer.alloc(64 * 1024);
      })(),
      { objectMode: false },
    );
    // The timeout is a watchdog, not the expected cause of rejection.
    const controller = new AbortController();
    const watchdog = setTimeout(() => controller.abort(), 3000);
    try {
      await expect(pipeline(source, stream, { signal: controller.signal })).rejects.toThrow();
      expect(controller.signal.aborted).toBe(false);
      expect(await done).toMatchObject({ name: 'AccessDenied', message: 'Upload denied' });
      expect(requests.some((request) => request.startsWith('PUT ') && request.includes('partNumber='))).toBe(true);
      await waitForCleanup();
    } finally {
      clearTimeout(watchdog);
    }
  });

  function largeSource() {
    return Readable.from(
      (function* () {
        for (let i = 0; i < 1024; i++) yield Buffer.alloc(64 * 1024);
      })(),
      { objectMode: false },
    );
  }

  it('cancels stalled sibling requests when one multipart part fails', async () => {
    stallParts = true;
    failOnePart = true;
    const stream = await storage.uploadStream({ filePath: 'mixed.bin' });
    const controller = new AbortController();
    const watchdog = setTimeout(() => controller.abort(), 1500);
    try {
      await expect(pipeline(largeSource(), stream, { signal: controller.signal })).rejects.toMatchObject({
        name: 'AccessDenied',
      });
      expect(controller.signal.aborted).toBe(false);
      await expect(stream.completion).rejects.toMatchObject({ name: 'AccessDenied' });
      await Promise.all(closedParts);
      await waitForCleanup();
    } finally {
      clearTimeout(watchdog);
    }
  });

  it('aborts stalled multipart HTTP requests when the caller cancels', async () => {
    stallParts = true;
    const controller = new AbortController();
    const stream = await storage.uploadStream({ filePath: 'stalled.bin', signal: controller.signal });
    const work = pipeline(largeSource(), stream);
    const rejected = expect(work).rejects.toMatchObject({ name: 'AbortError' });
    await partStarted;
    controller.abort();
    await rejected;
    await expect(stream.completion).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.all(closedParts);
    await waitForCleanup();
  });

  it('accepts a caller timeout signal for a stalled upload', async () => {
    stallParts = true;
    const signal = AbortSignal.timeout(300);
    const stream = await storage.uploadStream({ filePath: 'timeout.bin', signal });
    await expect(pipeline(largeSource(), stream)).rejects.toMatchObject({ name: 'AbortError' });
    expect(signal.reason.name).toBe('TimeoutError');
    await Promise.all(closedParts);
    await waitForCleanup();
  });

  it('does not finish a small pipeline while its PutObject response is stalled', async () => {
    stallSmall = true;
    const controller = new AbortController();
    const stream = await storage.uploadStream({ filePath: 'small-stalled', signal: controller.signal });
    let settled = false;
    const work = pipeline(Readable.from(['hello']), stream).finally(() => {
      settled = true;
    });
    const rejected = expect(work).rejects.toMatchObject({ name: 'AbortError' });
    await partStarted;
    expect(settled).toBe(false);
    controller.abort();
    await rejected;
    await Promise.all(closedParts);
  });

  it('completes a successful multipart upload', async () => {
    const stream = await storage.uploadStream({ filePath: 'multipart-success' });
    await pipeline(Readable.from([Buffer.alloc(6 * 1024 * 1024)]), stream);
    await stream.completion;
    expect(requests.filter((request) => request.startsWith('PUT ') && request.includes('partNumber='))).toHaveLength(2);
    expect(requests.some((request) => request.startsWith('POST ') && request.includes('uploadId='))).toBe(true);
    expect(requests.some((request) => request.startsWith('DELETE '))).toBe(false);
  });

  it('cancels a buffered upload HTTP request', async () => {
    stallSmall = true;
    const controller = new AbortController();
    const result = storage.uploadFile({ filePath: 'buffered', content: 'hello', signal: controller.signal });
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    await partStarted;
    controller.abort();
    await rejected;
    await Promise.all(closedParts);
  });

  it('preserves a source error and rejects upload completion', async () => {
    const stream = await storage.uploadStream({ filePath: 'source-error' });
    const failure = new Error('source failed');
    const source = Readable.from(
      (async function* () {
        yield Buffer.alloc(1024);
        throw failure;
      })(),
    );
    await expect(pipeline(source, stream)).rejects.toBe(failure);
    await expect(stream.completion).rejects.toBe(failure);
  });
});
