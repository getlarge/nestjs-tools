import { abortable } from './cancellation';
import type { FileStorageDeleteMany, FileStorageDeleteManyResult } from './file-storage.types';

export interface DeleteManyItem {
  filePath: string;
  key: string;
}

/** Resolve and send one bounded batch at a time; cancellation always rejects. */
export async function deleteManyInBatches(
  args: FileStorageDeleteMany,
  batchSize: number,
  transform: (filePath: string) => string | Promise<string>,
  deleteBatch: (items: DeleteManyItem[]) => Promise<FileStorageDeleteManyResult>,
): Promise<FileStorageDeleteManyResult> {
  args.signal?.throwIfAborted();
  const paths = [...new Set(args.filePaths)];
  const result: FileStorageDeleteManyResult = { deleted: [], failed: [] };
  for (let offset = 0; offset < paths.length; offset += batchSize) {
    const items: DeleteManyItem[] = [];
    for (const filePath of paths.slice(offset, offset + batchSize)) {
      try {
        const key = await abortable(args.signal, () => transform(filePath));
        items.push({ filePath, key });
      } catch (error) {
        args.signal?.throwIfAborted();
        result.failed.push({ filePath, scope: 'file', error });
      }
    }
    if (!items.length) continue;
    try {
      const batch = await abortable(args.signal, () => deleteBatch(items));
      result.deleted.push(...batch.deleted);
      result.failed.push(...batch.failed);
    } catch (error) {
      args.signal?.throwIfAborted();
      result.failed.push(...items.map(({ filePath }) => ({ filePath, scope: 'batch' as const, error })));
    }
  }
  return result;
}
