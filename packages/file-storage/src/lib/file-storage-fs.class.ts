import {
  BigIntStats,
  createReadStream,
  createWriteStream,
  Dirent,
  ObjectEncodingOptions,
  stat,
  Stats,
  unlink,
} from 'node:fs';
import {
  access,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat as statPromise,
  unlink as unlinkPromise,
  writeFile,
} from 'node:fs/promises';
import { dirname, normalize, resolve as resolvePath, sep } from 'node:path';
import { Readable } from 'node:stream';

import { abortable, cancellableStream, uploadCompletion } from './cancellation';
import { deleteManyInBatches } from './delete-many';
import type { FileStorage } from './file-storage.class';
import type {
  FileStorageBaseArgs,
  FileStorageConfig,
  FileStorageConfigFactory,
  FileStorageDeleteManyResult,
} from './file-storage.types';
import type {
  FileStorageLocalDeleteDir,
  FileStorageLocalDeleteMany,
  FileStorageLocalDownloadFile,
  FileStorageLocalDownloadStream,
  FileStorageLocalFileExists,
  FileStorageLocalGetFileMeta,
  FileStorageLocalReadDir,
  FileStorageLocalSetup,
  FileStorageLocalUploadFile,
  FileStorageLocalUploadStream,
  ReadDirOutput,
} from './file-storage-fs.types';
import { FileStorageWritable, MethodTypes, Request } from './types';

function config(setup: FileStorageLocalSetup) {
  const { maxPayloadSize, storagePath } = setup;
  const filePath = async (options: { req?: Request; methodType: MethodTypes; fileName: string }): Promise<string> => {
    const { fileName, methodType } = options;
    // Normalize and resolve the path to prevent path traversal
    const safeFileName = normalize(fileName).replace(/^(\.\.(\/|\\|$))+/, '');
    const fullPath = resolvePath(storagePath, safeFileName);
    // Ensure the resolved path starts with the intended storagePath to prevent path traversal
    if (!fullPath.startsWith(resolvePath(storagePath + sep))) {
      throw new Error('Invalid file path');
    }

    if (methodType === MethodTypes.WRITE) {
      const storageDir = dirname(fullPath);
      const storageExists = await access(storageDir)
        .then(() => true)
        .catch(() => false);
      if (!storageExists) {
        await mkdir(storageDir, { recursive: true });
      }
    }
    return Promise.resolve(fullPath);
  };
  const limits = { fileSize: maxPayloadSize * 1024 * 1024 };
  return { filePath, limits };
}

// TODO: control filesize limit
export class FileStorageLocal implements FileStorage {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly config: FileStorageConfig & Record<string, any>;

  constructor(
    setup: FileStorageLocalSetup,
    factory?: FileStorageConfigFactory<FileStorageConfig, FileStorageLocalSetup>,
  ) {
    this.config = typeof factory === 'function' ? factory(setup) : config(setup);
  }

  transformFilePath(
    fileName: string,
    methodType: MethodTypes,
    request?: Request,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    options: any = {},
  ): string | Promise<string> {
    return typeof this.config.filePath === 'function'
      ? this.config.filePath({ fileName, request, methodType, ...options })
      : fileName;
  }

  async fileExists(args: FileStorageLocalFileExists): Promise<boolean> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const fileName = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    return abortable(
      args.signal,
      () => new Promise<boolean>((resolve) => stat(fileName, (err) => (err ? resolve(false) : resolve(true)))),
    );
  }

  async moveFile(args: FileStorageBaseArgs & { newFilePath: string }): Promise<void> {
    args.signal?.throwIfAborted();
    const { filePath, newFilePath, request } = args;
    const oldFileName = await abortable(args.signal, () => this.transformFilePath(filePath, MethodTypes.READ, request));
    const newFileName = await abortable(args.signal, () =>
      this.transformFilePath(newFilePath, MethodTypes.WRITE, request),
    );
    await abortable(args.signal, () => rename(oldFileName, newFileName));
  }

  async uploadFile(args: FileStorageLocalUploadFile): Promise<void> {
    args.signal?.throwIfAborted();
    const { filePath, content, options, request } = args;
    const fileName = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.WRITE, request, options),
    );
    return abortable(args.signal, () =>
      writeFile(fileName, content, {
        ...(typeof options === 'string' ? { encoding: options } : options),
        ...(args.signal ? { signal: args.signal } : {}),
      }),
    );
  }

  async uploadStream(args: FileStorageLocalUploadStream): Promise<FileStorageWritable> {
    args.signal?.throwIfAborted();
    const { filePath, options, request } = args;
    const fileName = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.WRITE, request, options),
    );
    const writeStream = createWriteStream(fileName, options);
    return uploadCompletion(writeStream, args.signal);
  }

  downloadFile(args: {
    filePath: string;
    options: { encoding?: null; flag?: string };
    request?: Request;
    signal?: AbortSignal;
  }): Promise<Buffer>;
  downloadFile(args: {
    filePath: string;
    options: { encoding: BufferEncoding; flag?: string } | BufferEncoding;
    request?: Request;
    signal?: AbortSignal;
  }): Promise<string>;
  downloadFile(args: {
    filePath: string;
    options: (ObjectEncodingOptions & { flag?: string }) | BufferEncoding | undefined | null;
    request?: Request;
    signal?: AbortSignal;
  }): Promise<string | Buffer>;
  downloadFile(args: FileStorageBaseArgs): Promise<Buffer>;
  async downloadFile(args: FileStorageLocalDownloadFile): Promise<string | Buffer> {
    args.signal?.throwIfAborted();
    const { filePath, options, request } = args;
    const fileName = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    return abortable(args.signal, () =>
      readFile(fileName, {
        ...(typeof options === 'string' ? { encoding: options } : options),
        ...(args.signal ? { signal: args.signal } : {}),
      }),
    );
  }

  async downloadStream(args: FileStorageLocalDownloadStream): Promise<Readable> {
    args.signal?.throwIfAborted();
    const { filePath, options, request } = args;
    const fileName = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    return cancellableStream(createReadStream(fileName, options), args.signal);
  }

  async deleteFile(args: FileStorageBaseArgs): Promise<boolean> {
    args.signal?.throwIfAborted();
    const { filePath, request } = args;
    const fileName = await abortable(args.signal, () => this.transformFilePath(filePath, MethodTypes.DELETE, request));
    return abortable(
      args.signal,
      () =>
        new Promise<boolean>((resolve, reject) =>
          unlink(fileName, (err) => (err && err.code !== 'ENOENT' ? reject(err) : resolve(true))),
        ),
    );
  }

  deleteMany(args: FileStorageLocalDeleteMany): Promise<FileStorageDeleteManyResult> {
    return deleteManyInBatches(
      args,
      16,
      (path) => this.transformFilePath(path, MethodTypes.DELETE, args.request),
      async (items) => {
        const outcomes = await Promise.all(
          items.map(async ({ filePath, key }) => {
            try {
              await abortable(args.signal, () => unlinkPromise(key));
              return { deleted: [filePath], failed: [] };
            } catch (error) {
              args.signal?.throwIfAborted();
              if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { deleted: [filePath], failed: [] };
              return { deleted: [], failed: [{ filePath, scope: 'file' as const, error }] };
            }
          }),
        );
        return {
          deleted: outcomes.flatMap((outcome) => outcome.deleted),
          failed: outcomes.flatMap((outcome) => outcome.failed),
        };
      },
    );
  }

  async getFileMeta(
    args: FileStorageLocalGetFileMeta & {
      options: { bigint: false | undefined };
    },
  ): Promise<Stats>;
  async getFileMeta(
    args: FileStorageLocalGetFileMeta & {
      options: { bigint: true };
    },
  ): Promise<BigIntStats>;
  async getFileMeta(args: FileStorageLocalGetFileMeta): Promise<Stats | BigIntStats> {
    args.signal?.throwIfAborted();
    const { filePath, options, request } = args;
    const fileName = await abortable(args.signal, () => this.transformFilePath(filePath, MethodTypes.READ, request));
    return abortable(args.signal, () => statPromise(fileName, options));
  }

  async deleteDir(args: FileStorageLocalDeleteDir): Promise<void> {
    args.signal?.throwIfAborted();
    const { options = { recursive: true, force: true }, dirPath, request } = args;
    const dirName = await abortable(args.signal, () => this.transformFilePath(dirPath, MethodTypes.DELETE, request));
    return abortable(args.signal, () => rm(dirName, options));
  }

  async readDir<R = string[]>(args: FileStorageLocalReadDir<R>): Promise<R> {
    args.signal?.throwIfAborted();
    const defaultSerializer = (v: ReadDirOutput) =>
      v.map((val) => {
        if (val instanceof Buffer) {
          return val.toString();
        } else if (val instanceof Dirent) {
          return val.name;
        }
        return val;
      });
    const { dirPath, request, serializer = defaultSerializer, options = {} } = args;
    try {
      const transformedDirPath = await abortable(args.signal, () =>
        this.transformFilePath(dirPath, MethodTypes.READ, request),
      );
      const result = await abortable(args.signal, () => readdir(transformedDirPath, options));
      return serializer(result) as R;
    } catch (err) {
      args.signal?.throwIfAborted();
      if (err && typeof err === 'object' && 'code' in err && err['code'] === 'ENOENT') {
        // ? return undefined or null?
        return [] as R;
      }
      throw err;
    }
  }
}
