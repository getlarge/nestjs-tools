import type { File, GetFilesResponse } from '@google-cloud/storage';
import { Injectable } from '@nestjs/common';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { abortable, cancellableStream, uploadCompletion } from './cancellation';
import type { FileStorage } from './file-storage.class';
import type { FileStorageConfig, FileStorageConfigFactory } from './file-storage.types';
import type {
  FileStorageGoogleConfig,
  FileStorageGoogleDeleteDir,
  FileStorageGoogleDeleteFile,
  FileStorageGoogleDownloadFile,
  FileStorageGoogleDownloadStream,
  FileStorageGoogleFileExists,
  FileStorageGoogleGetFileMeta,
  FileStorageGoogleGetFileMetaOutput,
  FileStorageGoogleMoveFile,
  FileStorageGoogleReadDir,
  FileStorageGoogleSetup,
  FileStorageGoogleUploadFile,
  FileStorageGoogleUploadStream,
} from './file-storage-google.types';
import { loadPackage } from './helpers';
import { FileStorageWritable, MethodTypes } from './types';

function downloadWithSignal(source: Readable, signal?: AbortSignal): Readable {
  if (!signal) return source;
  // The Google SDK installs its response pipeline after emitting 'response'.
  // Destroying it before then causes a late response to pipe into a destroyed
  // stream. Cancel our public stream immediately, and tear down the SDK reader
  // once its response handler has finished setting up.
  const output = new PassThrough();
  let responseReceived = false;
  source.once('response', (response) => {
    responseReceived = true;
    output.emit('response', response);
    if (output.destroyed) queueMicrotask(() => source.destroy());
  });
  source.on('error', (error) => output.destroy(error));
  output.once('close', () => {
    source.unpipe(output);
    if (responseReceived) queueMicrotask(() => source.destroy());
  });
  source.pipe(output);
  return cancellableStream(output, signal);
}

function config(setup: FileStorageGoogleSetup) {
  const { bucketName, keyFilename, maxPayloadSize, projectId } = setup;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaderFn = (): { Storage: typeof import('@google-cloud/storage').Storage } => require('@google-cloud/storage');
  const { Storage } = loadPackage('@google-cloud/storage', FileStorageGoogle.name, loaderFn);
  const storage = new Storage({
    ...(projectId ? { projectId } : {}),
    ...(keyFilename ? { keyFilename } : {}),
  });

  const filePath = (options: { request?: Request; fileName: string }): string => {
    return options.fileName;
  };
  const limits = { fileSize: maxPayloadSize * 1024 * 1024 };
  return {
    storage,
    bucket: bucketName,
    filePath,
    limits,
  };
}

@Injectable()
export class FileStorageGoogle implements FileStorage {
  readonly config: FileStorageConfig & FileStorageGoogleConfig;

  constructor(
    setup: FileStorageGoogleSetup,
    factory?: FileStorageConfigFactory<FileStorageGoogleConfig, FileStorageGoogleSetup>,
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
      ? this.config.filePath({ fileName, methodType, request, ...options })
      : fileName;
  }

  async fileExists(args: FileStorageGoogleFileExists): Promise<boolean> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.READ, request, options),
    );
    const [exists] = await abortable(args.signal, () => storage.bucket(bucket).file(filePath, options).exists(options));
    return exists;
  }

  async moveFile(args: FileStorageGoogleMoveFile): Promise<void> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const oldFilePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.READ, request, options),
    );
    const newFilePath = await abortable(args.signal, () =>
      this.transformFilePath(args.newFilePath, MethodTypes.WRITE, request, options),
    );
    await abortable(args.signal, () => storage.bucket(bucket).file(oldFilePath).move(newFilePath, options));
  }

  async uploadFile(args: FileStorageGoogleUploadFile): Promise<void> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.WRITE, request, options),
    );
    const file = storage.bucket(bucket).file(filePath, options);
    if (!args.signal) {
      await file.save(args.content, options);
      return;
    }
    args.signal.throwIfAborted();
    const stream = file.createWriteStream(options);
    if (options.onUploadProgress) stream.on('progress', options.onUploadProgress);
    await pipeline(Readable.from([args.content]), stream, { signal: args.signal });
  }

  async uploadStream(args: FileStorageGoogleUploadStream): Promise<FileStorageWritable> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.WRITE, request, options),
    );
    const file = storage.bucket(bucket).file(filePath, options);
    const writeStream = file.createWriteStream(options);
    return uploadCompletion(writeStream, args.signal);
  }

  async downloadFile(args: FileStorageGoogleDownloadFile): Promise<Buffer> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.READ, request, options),
    );
    const stream = downloadWithSignal(storage.bucket(bucket).file(filePath).createReadStream(options), args.signal);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  async downloadStream(args: FileStorageGoogleDownloadStream): Promise<Readable> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.READ, request, options),
    );
    const readStream = storage.bucket(bucket).file(filePath, options).createReadStream(options);
    return downloadWithSignal(readStream, args.signal);
  }

  async deleteFile(args: FileStorageGoogleDeleteFile): Promise<boolean> {
    args.signal?.throwIfAborted();
    try {
      const { storage, bucket } = this.config;
      const { options = {}, request } = args;
      const filePath = await abortable(args.signal, () =>
        this.transformFilePath(args.filePath, MethodTypes.DELETE, request, options),
      );
      await abortable(args.signal, () => storage.bucket(bucket).file(filePath).delete(options));
      return true;
    } catch {
      args.signal?.throwIfAborted();
      return false;
    }
  }

  async getFileMeta(args: FileStorageGoogleGetFileMeta): Promise<FileStorageGoogleGetFileMetaOutput> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const filePath = await abortable(args.signal, () =>
      this.transformFilePath(args.filePath, MethodTypes.READ, request, options),
    );
    const [metadata] = await abortable(args.signal, () => storage.bucket(bucket).file(filePath).getMetadata(options));
    return metadata;
  }

  async deleteDir(args: FileStorageGoogleDeleteDir): Promise<void> {
    args.signal?.throwIfAborted();
    const { storage, bucket } = this.config;
    const { options = {}, request } = args;
    const prefix = await abortable(args.signal, () =>
      this.transformFilePath(args.dirPath, MethodTypes.DELETE, request, options),
    );
    await abortable(args.signal, () => storage.bucket(bucket).deleteFiles({ ...options, prefix }));
  }

  // TODO: make default serializer compliant with the other readDir implementations
  async readDir<R = string[]>(args: FileStorageGoogleReadDir<R>): Promise<R> {
    args.signal?.throwIfAborted();
    const defaultSerializer = (res: GetFilesResponse) => {
      return res[0].map((file: File) => (prefix ? file.name.replace(`${prefix}/`, '') : file.name)) as R;
    };
    const { storage, bucket } = this.config;
    const { dirPath, request, serializer = defaultSerializer, options = {} } = args;
    const prefix = await abortable(args.signal, () =>
      this.transformFilePath(dirPath, MethodTypes.READ, request, options),
    );
    const response = await abortable(args.signal, () =>
      storage
        .bucket(bucket)
        .getFiles({ includeTrailingDelimiter: false, includeFoldersAsPrefixes: false, ...options, prefix }),
    );
    return serializer(response) as R;
  }
}
