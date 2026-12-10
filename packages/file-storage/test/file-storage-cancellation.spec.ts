import type { Storage } from '@google-cloud/storage';
import { getEventListeners, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import type { FileStorage } from '../src/lib/file-storage.class';
import { FileStorageLocal } from '../src/lib/file-storage-fs.class';
import { FileStorageGoogle } from '../src/lib/file-storage-google.class';
import { FileStorageS3 } from '../src/lib/file-storage-s3.class';

const cancelled = new Error('caller cancelled');

// eslint-disable-next-line max-lines-per-function
describe.each(['FS', 'S3', 'Google'])('%s cancellation contract', (backend) => {
  let storage: FileStorage;
  const filePath = jest.fn(() => 'unused');

  beforeEach(() => {
    filePath.mockClear();
    if (backend === 'FS') {
      storage = new FileStorageLocal({ storagePath: 'unused', maxPayloadSize: 1 }, () => ({ filePath }));
    } else if (backend === 'S3') {
      storage = new FileStorageS3({ bucket: 'unused', region: 'us-east-1', maxPayloadSize: 1 }, () => ({
        bucket: 'unused',
        s3: {} as never,
        filePath,
      }));
    } else {
      storage = new FileStorageGoogle({ bucketName: 'unused', maxPayloadSize: 1 }, () => ({
        bucket: 'unused',
        storage: {} as Storage,
        filePath,
      }));
    }
  });

  it.each([
    'fileExists',
    'moveFile',
    'uploadFile',
    'uploadStream',
    'downloadFile',
    'downloadStream',
    'deleteFile',
    'deleteMany',
    'getFileMeta',
    'deleteDir',
    'readDir',
  ] as const)('%s rejects an already aborted signal before doing work', async (method) => {
    await expect(
      storage[method]({
        filePath: 'unused',
        filePaths: ['unused'],
        dirPath: 'unused',
        newFilePath: 'unused2',
        content: Buffer.alloc(1),
        signal: AbortSignal.abort(cancelled),
      }),
    ).rejects.toBe(cancelled);
    expect(filePath).not.toHaveBeenCalled();
  });

  it('cancels a pending custom path resolver and removes its abort listener', async () => {
    const controller = new AbortController();
    let started: () => void;
    const resolving = new Promise<void>((resolve) => {
      started = resolve;
    });
    if (!storage.config) throw new Error('test configuration missing');
    storage.config.filePath = () => {
      started();
      return new Promise<string>(() => undefined);
    };
    const result = storage.deleteFile({ filePath: 'unused', signal: controller.signal });
    const rejected = expect(result).rejects.toBe(cancelled);
    await resolving;
    controller.abort(cancelled);
    await rejected;
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });
});

describe('filesystem streams', () => {
  let directory: string;
  let storage: FileStorageLocal;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'file-storage-cancel-'));
    storage = new FileStorageLocal({ storagePath: directory, maxPayloadSize: 1 });
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('exposes upload completion and removes signal listeners after success', async () => {
    const controller = new AbortController();
    const stream = await storage.uploadStream({ filePath: 'success.txt', signal: controller.signal });
    await pipeline(Readable.from(['hello']), stream);
    await stream.completion;
    expect(await readFile(join(directory, 'success.txt'), 'utf8')).toBe('hello');
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });

  it('destroys an upload and rejects both pipeline and completion on cancellation', async () => {
    const controller = new AbortController();
    const stream = await storage.uploadStream({ filePath: 'cancel.txt', signal: controller.signal });
    const source = new PassThrough();
    const result = pipeline(source, stream);
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    source.write('partial');
    controller.abort();
    await rejected;
    await expect(stream.completion).rejects.toMatchObject({ name: 'AbortError' });
    expect(stream.destroyed).toBe(true);
    expect(source.destroyed).toBe(true);
  });

  it('destroys a returned download stream when its caller cancels', async () => {
    await storage.uploadFile({ filePath: 'read.txt', content: 'hello' });
    const controller = new AbortController();
    const stream = await storage.downloadStream({ filePath: 'read.txt', signal: controller.signal });
    const error = once(stream, 'error');
    controller.abort();
    expect((await error)[0]).toMatchObject({ name: 'AbortError' });
    expect(stream.destroyed).toBe(true);
  });
});

// eslint-disable-next-line max-lines-per-function
describe('Google cancellation with SDK stream boundaries', () => {
  let stream: PassThrough;
  let storage: FileStorageGoogle;
  let metadataStarted: () => void;
  let started: Promise<void>;

  beforeEach(() => {
    stream = new PassThrough();
    started = new Promise((resolve) => {
      metadataStarted = resolve;
    });
    const file = {
      createReadStream: () => stream,
      createWriteStream: () =>
        new Writable({
          write: (_chunk, _encoding, callback) => callback(),
          final: () => undefined,
          destroy: (error, callback) => {
            stream.destroy();
            callback(error);
          },
        }),
      getMetadata: () => {
        metadataStarted();
        return new Promise(() => undefined);
      },
      delete: () => {
        metadataStarted();
        return new Promise(() => undefined);
      },
    };
    storage = new FileStorageGoogle({ bucketName: 'test', maxPayloadSize: 1 }, () => ({
      bucket: 'test',
      storage: { bucket: () => ({ file: () => file }) } as unknown as Storage,
    }));
  });

  it.each(['getFileMeta', 'deleteFile'] as const)(
    '%s rejects cancellation rather than swallowing it',
    async (method) => {
      const controller = new AbortController();
      const result = storage[method]({ filePath: 'pending', signal: controller.signal });
      const rejected = expect(result).rejects.toBe(cancelled);
      await started;
      controller.abort(cancelled);
      await rejected;
      expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    },
  );

  it('cancels a buffered download by destroying its SDK stream', async () => {
    const controller = new AbortController();
    const result = storage.downloadFile({ filePath: 'pending', signal: controller.signal });
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    // Let path resolution finish and the reader attach to the SDK stream.
    await new Promise<void>((resolve) => setImmediate(resolve));
    stream.emit('response', {});
    controller.abort();
    await rejected;
    expect(stream.destroyed).toBe(true);
  });

  it('cancels a returned upload and rejects its completion', async () => {
    const controller = new AbortController();
    const upload = await storage.uploadStream({ filePath: 'pending', signal: controller.signal });
    const result = pipeline(Readable.from(['hello']), upload);
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    await expect(upload.completion).rejects.toMatchObject({ name: 'AbortError' });
    expect(upload.destroyed).toBe(true);
  });
});
