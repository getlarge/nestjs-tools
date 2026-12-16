import type {
  DeleteObjectsCommandInput,
  ListObjectsCommandInput,
  ListObjectsCommandOutput,
  S3,
} from '@aws-sdk/client-s3';
import type { Options as UploadOptions } from '@aws-sdk/lib-storage';
import { PassThrough, Readable, Writable } from 'node:stream';

import { abortable, cancellableStream, uploadCompletion } from './cancellation';
import { deleteManyInBatches } from './delete-many';
import type { FileStorage } from './file-storage.class';
import type { FileStorageConfig, FileStorageConfigFactory, FileStorageDeleteManyResult } from './file-storage.types';
import type {
  FileStorageS3Config,
  FileStorageS3DeleteDir,
  FileStorageS3DeleteFile,
  FileStorageS3DeleteMany,
  FileStorageS3DownloadFile,
  FileStorageS3DownloadStream,
  FileStorageS3FileExists,
  FileStorageS3GetFileMeta,
  FileStorageS3GetFileMetaOutput,
  FileStorageS3MoveFile,
  FileStorageS3ReadDir,
  FileStorageS3Setup,
  FileStorageS3UploadFile,
  FileStorageS3UploadStream,
} from './file-storage-s3.types';
import { loadPackage } from './helpers';
import { s3DeleteManyResult } from './s3-delete-many';
import { FileStorageWritable, MethodTypes, Request } from './types';

function config(setup: FileStorageS3Setup) {
  const { bucket, maxPayloadSize, credentials, endpoint, forcePathStyle, logger, clientOptions } = setup;
  const region = setup.region ?? FileStorageS3.extractRegionFromEndpoint(endpoint ?? '');
  if (!region) {
    throw new Error(
      'AWS region is missing: pass `region` explicitly or use an endpoint whose region can be auto-extracted',
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaderFn = (): { S3: typeof import('@aws-sdk/client-s3').S3 } => require('@aws-sdk/client-s3');
  const { S3 } = loadPackage('@aws-sdk/client-s3', FileStorageS3.name, loaderFn);
  const s3 = new S3({
    ...clientOptions,
    /**
     * We cannot really make calls without credentials unless we use a workaround
     * @see https://github.com/aws/aws-sdk-js-v3/issues/2321
     */
    ...(credentials ? { credentials } : {}),
    region,
    ...(endpoint ? { endpoint } : {}),
    ...(forcePathStyle !== undefined ? { forcePathStyle } : {}),
    ...(logger ? { logger } : {}),
  });

  const filePath = (options: { request?: Request; fileName: string }): string => {
    const { fileName } = options;
    return `public/${fileName}`;
  };
  const limits = { fileSize: maxPayloadSize * 1024 * 1024 };
  return {
    s3,
    bucket,
    filePath,
    limits,
  };
}

function removeTrailingForwardSlash(x?: string) {
  return x?.endsWith('/') ? x?.slice(0, -1) : x;
}

function addTrailingForwardSlash(x: string) {
  return x.endsWith('/') ? x : `${x}/`;
}

// TODO: control filesize limit
export class FileStorageS3 implements FileStorage {
  readonly config: FileStorageConfig & FileStorageS3Config;

  constructor(setup: FileStorageS3Setup, factory?: FileStorageConfigFactory<FileStorageS3Config, FileStorageS3Setup>) {
    this.config = typeof factory === 'function' ? factory(setup) : config(setup);
  }

  /**
   * Auto-extracts the region from well-known S3-compatible endpoint shapes.
   *
   * Supported providers:
   * - AWS S3: `s3.<region>.amazonaws.com` and `<bucket>.s3.<region>.amazonaws.com`
   * - OVH Object Storage: `s3.<region>.cloud.ovh.net` and `s3.<region>.perf.cloud.ovh.net`
   * - DigitalOcean Spaces: `<region>.digitaloceanspaces.com`
   *
   * Returns `null` if the endpoint does not match any known shape — in that case
   * callers must pass `region` explicitly alongside `endpoint`.
   */
  static extractRegionFromEndpoint(endpoint: string): string | null {
    if (!endpoint) return null;
    // Parse with URL when a scheme is present; fall back to the raw string
    // (treated as a host) otherwise. Avoids regex-based stripping that
    // CodeQL flags as a polynomial ReDoS risk.
    let host: string;
    try {
      host = new URL(endpoint.includes('://') ? endpoint : `https://${endpoint}`).hostname;
    } catch {
      return null;
    }
    // OVH: s3.<region>.(perf.)?cloud.ovh.net
    const ovh = host.match(/^s3\.([^.]+)\.(?:perf\.)?cloud\.ovh\.net$/);
    if (ovh) return ovh[1];
    // DigitalOcean Spaces: <region>.digitaloceanspaces.com
    const doSpaces = host.match(/^([^.]+)\.digitaloceanspaces\.com$/);
    if (doSpaces) return doSpaces[1];
    // AWS: last dotted segment before `.amazonaws.com` across all variants
    // (s3, s3-fips, s3.dualstack, s3-control, s3-accesspoint, virtual-hosted, etc.)
    const aws = host.match(/(?<=\.)[^.]+(?=\.amazonaws\.com$)/);
    return aws?.length ? aws[0] : null;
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

  async fileExists(args: FileStorageS3FileExists): Promise<boolean> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const { s3, bucket: Bucket } = this.config;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    try {
      await abortable(args.signal, () => s3.headObject({ ...options, Key, Bucket }, { abortSignal: args.signal }));
      return true;
    } catch {
      args.signal?.throwIfAborted();
      return false;
    }
  }

  async moveFile(args: FileStorageS3MoveFile): Promise<void> {
    args.signal?.throwIfAborted();
    const { filePath, newFilePath, options = {}, request } = args;
    const { s3, bucket: Bucket } = this.config;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    const newKey = await abortable(args.signal, () =>
      this.transformFilePath(newFilePath, MethodTypes.WRITE, request, options),
    );
    await abortable(args.signal, () =>
      s3.copyObject({ ...options, Bucket, CopySource: `${Bucket}/${Key}`, Key: newKey }, { abortSignal: args.signal }),
    );
    await abortable(args.signal, () => s3.deleteObject({ ...options, Key, Bucket }, { abortSignal: args.signal }));
  }

  private async upload(options: UploadOptions['params'], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { s3, bucket: Bucket } = this.config;
    const { Upload } = await loadPackage(
      '@aws-sdk/lib-storage',
      FileStorageS3.name,
      () => import('@aws-sdk/lib-storage'),
    );
    const { AbortMultipartUploadCommand } = await loadPackage(
      '@aws-sdk/client-s3',
      FileStorageS3.name,
      () => import('@aws-sdk/client-s3'),
    );
    signal?.throwIfAborted();
    const controller = new AbortController();
    let failure: unknown;
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    // Upload does not forward its abortController to in-flight SDK requests.
    // Cancel sibling parts on the first failure, while permitting remote cleanup.
    const client = Object.create(s3) as S3;
    client.send = ((command: Parameters<S3['send']>[0]) => {
      if (command instanceof AbortMultipartUploadCommand) return s3.send(command);
      return s3.send(command, { abortSignal: controller.signal }).catch((error) => {
        if (!controller.signal.aborted) {
          failure = error;
          controller.abort(error);
        }
        throw error;
      });
    }) as S3['send'];
    try {
      return await abortable(signal, () =>
        new Upload({
          client,
          abortController: controller,
          params: { ...options, Bucket },
        }).done(),
      );
    } catch (error) {
      throw failure ?? error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async uploadFile(args: FileStorageS3UploadFile): Promise<void> {
    args.signal?.throwIfAborted();
    const { filePath, content, options = {}, request } = args;
    const { bucket: Bucket } = this.config;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.WRITE, request, options),
    );
    await this.upload({ ...options, Bucket, Key, Body: content }, args.signal);
  }

  async uploadStream(args: FileStorageS3UploadStream): Promise<FileStorageWritable> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.WRITE, request, options),
    );
    const { bucket: Bucket } = this.config;
    const body = new PassThrough();
    const controller = new AbortController();
    // The returned writable waits for S3 acknowledgement in _final. A small
    // pipeline cannot report success before the remote upload finishes.
    const stream = new Writable({
      write: (chunk, encoding, callback) => {
        body.write(chunk, encoding, callback);
      },
      final: (callback) => {
        body.end();
        void upload.then(() => callback(), callback);
      },
      destroy: (error, callback) => {
        controller.abort(error ?? undefined);
        body.destroy(error ?? undefined);
        callback(error);
      },
    });
    // An abort can precede the SDK starting to consume the body.
    body.on('error', () => undefined);
    const result = uploadCompletion(stream, args.signal);
    const upload = this.upload({ ...options, Bucket, Key, Body: body }, controller.signal);
    void upload.catch((error) => stream.destroy(error));
    return result;
  }

  async downloadFile(args: FileStorageS3DownloadFile): Promise<Buffer> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    const { s3, bucket: Bucket } = this.config;
    const object = await abortable(args.signal, () =>
      s3.getObject({ ...options, Bucket, Key }, { abortSignal: args.signal }),
    );
    const readable = cancellableStream(object.Body as Readable, args.signal);
    const chunks: Buffer[] = [];
    for await (const chunk of readable) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async downloadStream(args: FileStorageS3DownloadStream): Promise<Readable> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    const { s3, bucket: Bucket } = this.config;
    const object = await abortable(args.signal, () =>
      s3.getObject({ ...options, Bucket, Key }, { abortSignal: args.signal }),
    );
    // from https://github.com/aws/aws-sdk-js-v3/issues/1877#issuecomment-755446927
    return cancellableStream(object.Body as Readable, args.signal);
  }

  async deleteFile(args: FileStorageS3DeleteFile): Promise<boolean> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.DELETE, request, options),
    );
    const { s3, bucket: Bucket } = this.config;
    await abortable(args.signal, () => s3.deleteObject({ ...options, Bucket, Key }, { abortSignal: args.signal }));
    return true;
  }

  deleteMany(args: FileStorageS3DeleteMany): Promise<FileStorageDeleteManyResult> {
    const { s3, bucket: Bucket } = this.config;
    return deleteManyInBatches(
      args,
      1000,
      (path) => this.transformFilePath(path, MethodTypes.DELETE, args.request, args.options),
      async (items) => {
        const response = await s3.deleteObjects(
          {
            ...args.options,
            Bucket,
            Delete: { Objects: [...new Set(items.map(({ key }) => key))].map((Key) => ({ Key })), Quiet: false },
          },
          { abortSignal: args.signal },
        );
        return s3DeleteManyResult(items, response);
      },
    );
  }

  async getFileMeta(args: FileStorageS3GetFileMeta): Promise<FileStorageS3GetFileMetaOutput> {
    args.signal?.throwIfAborted();
    const { filePath, options = {}, request } = args;
    const Key = await abortable(args.signal, () =>
      this.transformFilePath(filePath, MethodTypes.READ, request, options),
    );
    const { s3, bucket: Bucket } = this.config;
    return abortable(args.signal, () => s3.headObject({ ...options, Bucket, Key }, { abortSignal: args.signal }));
  }

  async deleteDir(args: FileStorageS3DeleteDir): Promise<void> {
    args.signal?.throwIfAborted();
    const { dirPath, options = {}, request } = args;
    const { s3, bucket: Bucket } = this.config;
    const listKey = await abortable(args.signal, () => this.transformFilePath(dirPath, MethodTypes.DELETE, request));
    const listParams: ListObjectsCommandInput = {
      Bucket,
      Prefix: listKey,
    };
    // get list of objects in a dir, limited to 1000 items
    const listedObjects = await abortable(args.signal, () => s3.listObjects(listParams, { abortSignal: args.signal }));
    if (!listedObjects.Contents?.length) {
      return;
    }

    const deleteParams = {
      Bucket,
      Delete: {
        Objects: listedObjects.Contents.map(({ Key }) => ({
          Key,
        })),
      },
      ...options,
    } satisfies DeleteObjectsCommandInput;
    await abortable(args.signal, () => s3.deleteObjects(deleteParams, { abortSignal: args.signal }));

    if (listedObjects.IsTruncated) {
      await this.deleteDir({ ...args, dirPath });
    }
  }

  async readDir<R = string[]>(args: FileStorageS3ReadDir<R>): Promise<R> {
    args.signal?.throwIfAborted();
    const defaultSerializer = (list: ListObjectsCommandOutput) => {
      const { CommonPrefixes, Contents, Prefix } = list;
      const filesAndFilders: string[] = [];
      //  add nested folders, CommonPrefixes contains <prefix>/<next nested dir>
      if (CommonPrefixes?.length) {
        const folders = CommonPrefixes.map((prefixObject) => {
          const prefix = removeTrailingForwardSlash(prefixObject.Prefix) ?? '';
          const key = listParams['Prefix'];
          // If key exists, we are looking for a nested folder
          return (key ? prefix.slice(key.length) : prefix) as string;
        });
        filesAndFilders.push(...folders);
      }

      // adds filenames
      if (Contents?.length && Prefix) {
        const files = Contents.filter((file) => !!file.Key).map((file) => file.Key?.replace(Prefix, '') as string);
        filesAndFilders.push(...files);
      }
      return filesAndFilders;
    };

    const { dirPath, request, serializer = defaultSerializer, options = {} } = args;
    const { s3, bucket: Bucket } = this.config;
    const Key = await abortable(args.signal, () => this.transformFilePath(dirPath, MethodTypes.READ, request));
    const listParams: ListObjectsCommandInput = {
      ...options,
      Bucket,
      Delimiter: '/',
    };
    // Passing in / as Key breaks the folder matching
    if (Key !== '/' && Key !== '') {
      listParams.Prefix = addTrailingForwardSlash(Key);
    }
    const listedObjects = await abortable(args.signal, () => s3.listObjects(listParams, { abortSignal: args.signal }));
    return serializer(listedObjects) as R;
  }
}
