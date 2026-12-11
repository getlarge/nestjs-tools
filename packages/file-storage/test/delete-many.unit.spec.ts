/* eslint-disable max-lines-per-function */
import type { S3 } from '@aws-sdk/client-s3';
import { getEventListeners } from 'node:events';
import fs, { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FileStorageLocal, FileStorageS3, FileStorageService, MethodTypes, StorageType } from '../src';
import { deleteManyInBatches } from '../src/lib/delete-many';

describe('S3 deleteMany', () => {
  const deleteObjects = jest.fn();
  const filePath = jest.fn(({ fileName }: { fileName: string }) => `prefix/${fileName}`);
  let storage: FileStorageS3;

  beforeEach(() => {
    deleteObjects.mockReset().mockImplementation(async ({ Delete }) => ({ Deleted: Delete.Objects }));
    filePath.mockClear();
    storage = new FileStorageS3({ bucket: 'test', region: 'us-east-1', maxPayloadSize: 1 }, () => ({
      bucket: 'test',
      s3: { deleteObjects } as unknown as S3,
      filePath,
    }));
  });

  it.each([0, 1, 1000, 1001, 2500])('sends the minimum number of batches for %i paths', async (count) => {
    const filePaths = Array.from({ length: count }, (_, index) => `file-${index}`);
    expect(await storage.deleteMany({ filePaths })).toEqual({ deleted: filePaths, failed: [] });
    expect(deleteObjects).toHaveBeenCalledTimes(Math.ceil(count / 1000));
    for (const [input] of deleteObjects.mock.calls) {
      expect(input.Delete.Objects.length).toBeLessThanOrEqual(1000);
      expect(input.Delete.Quiet).toBe(false);
    }
  });

  it('deduplicates input and forwards request context, options and signal', async () => {
    const request = {};
    const signal = new AbortController().signal;
    const options = { RequestPayer: 'requester' as const };
    const result = await storage.deleteMany({ filePaths: ['a', 'a', 'b'], request, signal, options });
    expect(result).toEqual({ deleted: ['a', 'b'], failed: [] });
    expect(filePath).toHaveBeenCalledTimes(2);
    expect(filePath).toHaveBeenCalledWith({ fileName: 'a', methodType: MethodTypes.DELETE, request, ...options });
    expect(deleteObjects).toHaveBeenCalledWith(
      {
        Bucket: 'test',
        RequestPayer: 'requester',
        Delete: { Objects: [{ Key: 'prefix/a' }, { Key: 'prefix/b' }], Quiet: false },
      },
      { abortSignal: signal },
    );
  });

  it('reports per-key failures and omitted outcomes against original paths', async () => {
    const error = { Key: 'prefix/b', Code: 'AccessDenied', Message: 'Denied' };
    const $metadata = { requestId: 'request-id', extendedRequestId: 'extended-id', httpStatusCode: 200 };
    deleteObjects.mockResolvedValue({ Deleted: [{ Key: 'prefix/a' }], Errors: [error], $metadata });
    const result = await storage.deleteMany({ filePaths: ['a', 'b', 'c'] });
    expect(result.deleted).toEqual(['a']);
    expect(result.failed).toEqual([
      { filePath: 'b', scope: 'file', error: { ...error, $metadata } },
      { filePath: 'c', scope: 'batch', error: expect.objectContaining({ $metadata }) },
    ]);
  });

  it('marks a failed request as uncertain and continues with subsequent batches', async () => {
    const error = new Error('connection lost');
    deleteObjects.mockRejectedValueOnce(error);
    const filePaths = Array.from({ length: 1001 }, (_, index) => String(index));
    const result = await storage.deleteMany({ filePaths });
    expect(result.deleted).toEqual(['1000']);
    expect(result.failed).toHaveLength(1000);
    expect(result.failed[0]).toEqual({ filePath: '0', scope: 'batch', error });
  });

  it('maps paths resolving to the same S3 key without sending duplicate keys', async () => {
    storage.transformFilePath = () => 'same';
    expect(await storage.deleteMany({ filePaths: ['a', 'b'] })).toEqual({ deleted: ['a', 'b'], failed: [] });
    expect(deleteObjects.mock.calls[0][0].Delete.Objects).toEqual([{ Key: 'same' }]);
  });

  it('delegates through the typed public service', async () => {
    const service = new FileStorageService<StorageType.S3>(storage);
    expect(await service.deleteMany({ filePaths: ['a'] })).toEqual({ deleted: ['a'], failed: [] });
  });
});

describe('filesystem deleteMany', () => {
  let directory: string;
  let storage: FileStorageLocal;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'delete-many-'));
    storage = new FileStorageLocal({ storagePath: directory, maxPayloadSize: 1 });
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('deletes files, accepts missing files, deduplicates and reports directories as failures', async () => {
    await writeFile(join(directory, 'a'), 'hello');
    await mkdir(join(directory, 'dir'));
    const result = await storage.deleteMany({ filePaths: ['a', 'a', 'absent', 'dir'] });
    expect(result.deleted).toEqual(['a', 'absent']);
    expect(result.failed).toEqual([
      { filePath: 'dir', scope: 'file', error: expect.objectContaining({ code: expect.any(String) }) },
    ]);
    expect(await storage.fileExists({ filePath: 'a' })).toBe(false);
  });

  it('limits concurrent filesystem operations while processing a larger input', async () => {
    let active = 0;
    let peak = 0;
    const remove = jest.spyOn(fs, 'unlink').mockImplementation(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
    });
    const filePaths = Array.from({ length: 40 }, (_, index) => String(index));
    try {
      expect(await storage.deleteMany({ filePaths })).toEqual({ deleted: filePaths, failed: [] });
      expect(peak).toBe(16);
      expect(remove).toHaveBeenCalledTimes(40);
    } finally {
      remove.mockRestore();
    }
  });

  it('stops resolving paths when cancelled', async () => {
    const controller = new AbortController();
    const resolver = jest.fn(async () => {
      controller.abort(new Error('stop'));
      return join(directory, 'absent');
    });
    storage.transformFilePath = resolver;
    await expect(storage.deleteMany({ filePaths: ['a', 'b'], signal: controller.signal })).rejects.toThrow('stop');
    expect(resolver).toHaveBeenCalledTimes(1);
  });
});

describe('deleteMany batch contract', () => {
  it('isolates path resolver failures before sending the rest of the batch', async () => {
    const error = new Error('invalid path');
    const result = await deleteManyInBatches(
      { filePaths: ['bad', 'good'] },
      100,
      (path) => {
        if (path === 'bad') throw error;
        return path;
      },
      async (items) => {
        const deleted: string[] = [];
        for (const { filePath } of items) deleted.push(filePath);
        return { deleted, failed: [] };
      },
    );
    expect(result).toEqual({ deleted: ['good'], failed: [{ filePath: 'bad', scope: 'file', error }] });
  });

  it('aborts pending work promptly and does not schedule another batch', async () => {
    const controller = new AbortController();
    const error = new Error('cancelled');
    const remove = jest.fn(() => new Promise<never>(() => undefined));
    const work = deleteManyInBatches({ filePaths: ['a', 'b'], signal: controller.signal }, 1, (p) => p, remove);
    // Let the first batch enter its pending operation.
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort(error);
    await expect(work).rejects.toBe(error);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  });
});
