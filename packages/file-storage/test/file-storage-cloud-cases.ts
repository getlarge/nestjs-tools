import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import { FileStorageService } from '../src';
export { createDummyFile } from './file-storage-cases';

export const cloudTestsEnabled = () => process.env['RUN_CLOUD_STORAGE_TESTS'] === 'true';

function requireCloudConfiguration(keys: string[], endpointKeys: string[]) {
  if (!cloudTestsEnabled()) throw new Error('Set RUN_CLOUD_STORAGE_TESTS=true to run authenticated cloud tests');
  const missing = keys.filter((key) => !process.env[key]?.trim());
  if (missing.length)
    throw new Error(`RUN_CLOUD_STORAGE_TESTS=true requires explicit test-bucket configuration: ${missing.join(', ')}`);
  const endpoints = endpointKeys.filter((key) => process.env[key]);
  if (endpoints.length) throw new Error(`Remove emulator/custom endpoints for cloud tests: ${endpoints.join(', ')}`);
}

export function s3CloudSetup() {
  requireCloudConfiguration(['S3_BUCKET', 'S3_REGION'], ['S3_ENDPOINT', 'AWS_ENDPOINT_URL', 'AWS_ENDPOINT_URL_S3']);
  return { maxPayloadSize: 1, bucket: process.env.S3_BUCKET, region: process.env.S3_REGION };
}

export function googleCloudSetup() {
  requireCloudConfiguration(['GC_BUCKET', 'GC_PROJECT_ID'], ['STORAGE_EMULATOR_HOST']);
  return { maxPayloadSize: 1, bucketName: process.env.GC_BUCKET, projectId: process.env.GC_PROJECT_ID };
}

// Always generate a new namespace; an ambient PREFIX must never widen cleanup.
export const createCloudPrefix = () => `cloud-contract/${randomUUID()}/`;
export const delay = (ms = 100) => setTimeout(ms);

/** Real-provider oracle: verify stored objects, not just the delete response. */
export async function cloudDeleteManyContract(storage: FileStorageService): Promise<void> {
  const filePaths = Array.from({ length: 101 }, (_, index) => `bulk/${index} space?#%/ü.txt`);
  const sibling = 'bulk/sibling.txt';
  const missing = 'bulk/missing.txt';
  await storage.uploadFile({ filePath: sibling, content: 'preserve me' });
  // Keep upload and existence checks bounded without adding a dependency.
  for (let offset = 0; offset < filePaths.length; offset += 8) {
    await Promise.all(
      filePaths.slice(offset, offset + 8).map((filePath) => storage.uploadFile({ filePath, content: filePath })),
    );
  }
  assert.deepEqual(await storage.deleteMany({ filePaths: [...filePaths, filePaths[0], missing] }), {
    deleted: [...filePaths, missing],
    failed: [],
  });
  for (let offset = 0; offset < filePaths.length; offset += 8) {
    const remaining = await Promise.all(
      filePaths.slice(offset, offset + 8).map((filePath) => storage.fileExists({ filePath })),
    );
    assert.ok(
      remaining.every((exists) => !exists),
      'Every requested object must be absent',
    );
  }
  assert.equal((await storage.downloadFile({ filePath: sibling })).toString(), 'preserve me');
  await storage.deleteFile({ filePath: sibling });
}

async function retry<T>(fn: () => Promise<T>, condition: (result: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await fn();
    if (condition(result)) return result;
    if (attempt < 2) await delay(200);
  }
  throw new Error('Cloud storage condition not met after 3 attempts');
}

export function fileExists(storage: FileStorageService, filePath: string, exists = true): Promise<boolean> {
  return retry(
    () => storage.fileExists({ filePath }),
    (result) => result === exists,
  );
}

export function readDir(storage: FileStorageService, dirPath: string, exists = true): Promise<string[]> {
  return retry(
    () => storage.readDir({ dirPath }),
    (result) => result.length > 0 === exists,
  );
}
