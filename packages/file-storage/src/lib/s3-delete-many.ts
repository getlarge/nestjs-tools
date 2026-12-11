import type { DeleteObjectsCommandOutput } from '@aws-sdk/client-s3';

import type { DeleteManyItem } from './delete-many';
import type { FileStorageDeleteManyResult } from './file-storage.types';

export function s3DeleteManyResult(
  items: DeleteManyItem[],
  response: DeleteObjectsCommandOutput,
): FileStorageDeleteManyResult {
  const deleted = new Set(response.Deleted?.map(({ Key }) => Key));
  const errors = new Map(response.Errors?.map((error) => [error.Key, error]));
  const result: FileStorageDeleteManyResult = { deleted: [], failed: [] };
  for (const { filePath, key } of items) {
    const error = errors.get(key);
    if (error) {
      result.failed.push({ filePath, scope: 'file', error: { ...error, $metadata: response.$metadata } });
    } else if (deleted.has(key)) {
      result.deleted.push(filePath);
    } else {
      result.failed.push({
        filePath,
        scope: 'batch',
        error: Object.assign(new Error('S3 delete response omitted this key'), { $metadata: response.$metadata }),
      });
    }
  }
  return result;
}
